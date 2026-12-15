import {
  addWeeks,
  buildPlanView,
  toDateText,
  toVaccineDecisionMap,
} from '../../../../src/domain/health/vaccine/engine';
import { VaccinePlanService } from '../../../../src/application/health/vaccine-plan.service';

describe('2026-12-15 疫苗核心逻辑深度审核回归（P0 / P1 / P2）', () => {
  const coreRec = (id: string, date: string) => ({
    id,
    vaccineName: '卫佳伍',
    vaccinationDate: date,
    components: ['cdv', 'cpv', 'cav', 'cpi'],
    kinds: ['core'],
    productVerified: true,
  });

  const rabiesRec = (id: string, date: string) => ({
    id,
    vaccineName: '瑞比克',
    vaccinationDate: date,
    components: ['rabies'],
    kinds: ['rabies'],
    productVerified: true,
  });

  const leptoRec = (id: string, date: string) => ({
    id,
    vaccineName: '宠必威乐必妥',
    vaccinationDate: date,
    components: ['lepto'],
    kinds: ['lepto'],
    productVerified: true,
  });

  describe('P1-1：钩端防死锁与防僵尸逾期复活', () => {
    it('首免只打 1 针、隔 6 个月又打 1 针 → 以最新一针衔接第 2 针，不再死锁在旧首针窗口', () => {
      const view = buildPlanView({
        dogId: 'dog-lepto-deadlock',
        birthday: '2025-01-01',
        records: [
          leptoRec('l1', '2026-06-01'),
          leptoRec('l2', '2026-12-15'),
        ],
        today: new Date('2026-12-16T00:00:00'),
      });

      const lepto = view.plan.find((s) => s.kind === 'lepto');
      expect(lepto).toBeDefined();
      expect(lepto!.key).toBe('lepto-primary-2');
      expect(lepto!.windowStart).toBe('2026-12-29');
      expect(lepto!.windowEnd).toBe('2027-01-12');
      expect(lepto!.status).toBe('UPCOMING');

      // 3 周后补完第 2 针 → 顺利进入每年一次
      const afterPair = buildPlanView({
        dogId: 'dog-lepto-deadlock',
        birthday: '2025-01-01',
        records: [
          leptoRec('l1', '2026-06-01'),
          leptoRec('l2', '2026-12-15'),
          leptoRec('l3', '2027-01-05'),
        ],
        today: new Date('2027-02-01T00:00:00'),
      });
      const nextLepto = afterPair.plan.find((s) => s.kind === 'lepto');
      expect(nextLepto!.key).toBe('lepto-repeat-1');
      expect(nextLepto!.label).toBe('每年一次');
      expect(nextLepto!.windowStart).toBe('2028-01-05');
      expect(nextLepto!.status).toBe('UPCOMING');
    });

    it('钩端重启完成 2 针、满 1 年后再打年针 → 旧的首免第 2 针绝不僵尸复活', () => {
      const view = buildPlanView({
        dogId: 'dog-lepto-zombie',
        birthday: '2020-01-01',
        records: [
          leptoRec('l1', '2022-06-01'), // 漏了当年第 2 针
          leptoRec('l2', '2024-06-01'), // 重启第 1 针
          leptoRec('l3', '2024-06-22'), // 重启第 2 针
          leptoRec('l4', '2025-06-22'), // 年度加强
        ],
        today: new Date('2025-07-01T00:00:00'),
      });

      const lepto = view.plan.find((s) => s.kind === 'lepto');
      expect(lepto!.key).toBe('lepto-repeat-1');
      expect(lepto!.label).toBe('每年一次');
      expect(lepto!.windowStart).toBe('2026-06-22');
      expect(lepto!.status).toBe('UPCOMING');
      expect(view.plan.some((s) => s.key === 'lepto-primary-2')).toBe(false);
    });

    it('P0-4：钩端 ≥18 个月重启第 1 针带稳定原逾期窗口，跨天锚点不漂移', () => {
      const day1 = buildPlanView({
        dogId: 'dog-lepto-stale',
        birthday: '2021-01-01',
        records: [leptoRec('l1', '2024-01-01'), leptoRec('l2', '2024-01-21')],
        today: new Date('2026-12-15T00:00:00'),
      });
      const day2 = buildPlanView({
        dogId: 'dog-lepto-stale',
        birthday: '2021-01-01',
        records: [leptoRec('l1', '2024-01-01'), leptoRec('l2', '2024-01-21')],
        today: new Date('2026-12-16T00:00:00'),
      });

      const s1 = day1.plan.find((s) => s.kind === 'lepto')!;
      const s2 = day2.plan.find((s) => s.kind === 'lepto')!;
      expect(s1.key).toBe('lepto-restart-1');
      expect(s1.missedWindowStart).toBe('2025-01-21');
      expect(s2.missedWindowStart).toBe('2025-01-21');
      expect(s1.missedWindowEnd).toBe('2025-02-20');
    });
  });

  describe('P0-2：核心抗体满 1 年前 60 天提前露面 + 当天 DUE + 过期 OVERDUE', () => {
    const buildAt = (todayText: string) =>
      buildPlanView({
        dogId: 'dog-titer-lifecycle',
        birthday: '2023-01-01',
        records: [coreRec('c1', '2025-08-01'), rabiesRec('r1', '2026-11-01')],
        decisions: { lepto: { decision: 'SKIP', reason: 'STOPPED' } },
        antibodyTests: [
          {
            id: 'ab-1',
            testedAt: '2025-12-20',
            targets: ['CORE'],
            result: 'PASS',
          },
        ],
        today: new Date(`${todayText}T00:00:00`),
      });

    it('距复查日 > 60 天 → DONE（这次不用打）', () => {
      const view = buildAt('2026-08-01');
      const core = view.plan.find((s) => s.kind === 'core')!;
      expect(core.status).toBe('DONE');
    });

    it('距复查日 30 天（≤60 天）→ UPCOMING（提前露进近期安排与下一针）', () => {
      const view = buildAt('2026-11-20');
      const core = view.plan.find((s) => s.kind === 'core')!;
      expect(core.status).toBe('UPCOMING');
      expect(core.statusLabel).toBe('建议复查');
      expect(core.titer?.nextReviewAt).toBe('2026-12-20');
      expect(view.next?.key).toBe('core-titer-review');
    });

    it('复查当天 → DUE；过期次日 → OVERDUE', () => {
      const onDay = buildAt('2026-12-20');
      expect(onDay.plan.find((s) => s.kind === 'core')!.status).toBe('DUE');

      const past = buildAt('2026-12-21');
      expect(past.plan.find((s) => s.kind === 'core')!.status).toBe('OVERDUE');
    });
  });

  describe('P1-2：抗体复查 / 抗体不合格步骤支持忽略且遵守 core 忽略决定', () => {
    it('core 设为 NOT_NOW / STOPPED 后，抗体复查与不合格补一针同样被隐藏并计入 ignored', () => {
      const view = buildPlanView({
        dogId: 'dog-titer-skip',
        birthday: '2023-01-01',
        records: [coreRec('c1', '2024-01-01')],
        decisions: { core: { decision: 'SKIP', reason: 'STOPPED' } },
        antibodyTests: [
          {
            id: 'ab-fail',
            testedAt: '2026-10-01',
            targets: ['CORE'],
            result: 'FAIL',
          },
        ],
        today: new Date('2026-12-15T00:00:00'),
      });

      expect(view.plan.some((s) => s.key === 'core-titer-fail-catchup')).toBe(
        false,
      );
      expect(view.ignored.count).toBeGreaterThanOrEqual(1);
    });

    it('VaccinePlanService.setDecision 接受 core-titer-review 和 core-titer-fail-catchup 并按 core 落库', async () => {
      const upsert = jest.fn().mockImplementation(({ create }) =>
        Promise.resolve({
          ...create,
        }),
      );
      const prisma = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dog-1',
            ownerId: 'cust-1',
            birthday: new Date('2023-01-01T00:00:00.000Z'),
          }),
        },
        vaccineRecord: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        antibodyTestRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ab-1',
              testedAt: new Date('2024-10-01T00:00:00.000Z'),
              targets: ['CORE'],
              result: 'PASS',
              nextReviewAt: null,
            },
          ]),
        },
        vaccineDecision: { upsert },
      } as any;

      const service = new VaccinePlanService(prisma);
      const res = await service.setDecision(
        'cust-1',
        'dog-1',
        'core-titer-review',
        'SKIP',
        'NOT_NOW',
      );
      expect(res.kind).toBe('core');
      expect(res.stepKey).toBe('core-titer-review');
      expect(upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('P1-3：幼犬 ≥16 周漏打首免最后一针时，不再同时亮出两针核心', () => {
    it('19 周幼犬（8/12 周打过核心）只亮第 3 针 + 26 周补强，不连亮第 4 针', () => {
      const birthday = new Date('2026-01-01T00:00:00');
      const today = addWeeks(birthday, 19);
      const view = buildPlanView({
        dogId: 'dog-puppy-19w',
        birthday: toDateText(birthday),
        records: [
          coreRec('c1', toDateText(addWeeks(birthday, 8))),
          coreRec('c2', toDateText(addWeeks(birthday, 12))),
        ],
        today,
      });

      const coreSteps = view.plan.filter((s) => s.kind === 'core');
      expect(coreSteps.map((s) => s.key)).toEqual(['core-puppy-3', 'core-26w']);
    });
  });

  describe('P1-4：顶部下一针排序「必打优先于按风险选打（钩端）」', () => {
    it('核心抗体不合格（必打）与钩端逾期（选打）同为逾期时，下一针必选核心', () => {
      const view = buildPlanView({
        dogId: 'dog-must-first',
        birthday: '2022-01-01',
        records: [
          coreRec('c1', '2025-01-01'),
          rabiesRec('r1', '2026-06-01'),
          leptoRec('l1', '2024-06-01'),
          leptoRec('l2', '2024-06-21'),
        ],
        antibodyTests: [
          {
            id: 'ab-fail',
            testedAt: '2026-12-01',
            targets: ['CORE'],
            result: 'FAIL',
          },
        ],
        today: new Date('2026-12-15T00:00:00'),
      });

      expect(view.next?.kind).toBe('core');
      expect(view.next?.key).toBe('core-titer-fail-catchup');
    });

    it('远期 UPCOMING 时仍按日期从近到远（5 天后的钩端排在 2 年后的核心前面）', () => {
      const view = buildPlanView({
        dogId: 'dog-upcoming-time',
        birthday: '2023-01-01',
        records: [
          coreRec('c1', '2026-06-01'),
          rabiesRec('r1', '2026-11-01'),
          leptoRec('l1', '2025-12-01'),
          leptoRec('l2', '2025-12-20'),
        ],
        today: new Date('2026-12-15T00:00:00'),
      });

      expect(view.next?.kind).toBe('lepto');
      expect(view.next?.windowStart).toBe('2026-12-20');
    });
  });

  describe('P2：历史抗体不误报冲突 & 未来日期抗体拦截', () => {
    it('抗体检测后按建议补打核心疫苗 → 老抗体报告不被误标红「离上一针不满 4 周」', () => {
      const view = buildPlanView({
        dogId: 'dog-titer-after-shot',
        birthday: '2023-01-01',
        records: [
          coreRec('c1', '2024-01-01'),
          coreRec('c2', '2026-06-05'), // 测出不合格 4 天后听从建议去补打核心
        ],
        antibodyTests: [
          {
            id: 'ab-fail',
            testedAt: '2026-06-01',
            targets: ['CORE'],
            result: 'FAIL',
          },
        ],
        today: new Date('2026-12-15T00:00:00'),
      });

      expect(view.conflicts.some((c) => c.recordId === 'ab-fail')).toBe(false);
    });

    it('未来日期的抗体检测不生效覆盖计划，且在 conflicts 里明确提示', () => {
      const view = buildPlanView({
        dogId: 'dog-future-titer',
        birthday: '2023-01-01',
        records: [coreRec('c1', '2023-06-01')],
        antibodyTests: [
          {
            id: 'ab-future',
            testedAt: '2027-06-01',
            targets: ['CORE'],
            result: 'PASS',
          },
        ],
        today: new Date('2026-12-15T00:00:00'),
      });

      expect(view.plan.some((s) => s.key === 'core-titer-review')).toBe(false);
      const conflict = view.conflicts.find((c) => c.recordId === 'ab-future');
      expect(conflict).toBeDefined();
      expect(conflict!.reason).toContain('还没到');
    });

    it('未来日期的狂犬抗体检测也会报冲突（不漏判）', () => {
      const view = buildPlanView({
        dogId: 'dog-future-rabies-titer',
        birthday: '2023-01-01',
        records: [rabiesRec('r1', '2026-06-01')],
        antibodyTests: [
          {
            id: 'ab-rabies-future',
            testedAt: '2027-06-01',
            targets: ['RABIES'],
            result: 'PASS',
          },
        ],
        today: new Date('2026-12-15T00:00:00'),
      });

      const conflict = view.conflicts.find(
        (c) => c.recordId === 'ab-rabies-future',
      );
      expect(conflict).toBeDefined();
      expect(conflict!.reason).toContain('还没到');
    });
  });

  describe('2026-12-15 独立审计收口补强（合打防污染 / 钩端断档乱打 / 16周半幼犬 / 决定映射）', () => {
    it('核心处于抗体复查期且与钩端窗口重叠时，钩端不推荐含核心成分的多联苗（只推钩端单苗）', () => {
      const view = buildPlanView({
        dogId: 'dog-titer-no-combo',
        birthday: '2023-01-01',
        records: [
          coreRec('c1', '2024-01-01'),
          rabiesRec('r1', '2026-06-01'),
          leptoRec('l1', '2025-11-20'),
          leptoRec('l2', '2025-12-10'),
        ],
        antibodyTests: [
          {
            id: 'ab-pass',
            testedAt: '2025-12-20',
            targets: ['CORE'],
            result: 'PASS',
          },
        ],
        today: new Date('2026-12-01T00:00:00'),
      });

      const core = view.plan.find((s) => s.kind === 'core')!;
      const lepto = view.plan.find((s) => s.kind === 'lepto')!;
      expect(core.key).toBe('core-titer-review');
      expect(core.status).toBe('UPCOMING');
      expect(lepto.combo).toBeNull();
      expect(lepto.products).toEqual(['宠必威乐必妥']);
    });

    it('钩端历史完成首免、断档 ≥18 个月后仅隔 9 天或隔 6 个月乱打 2 针 → 仍要求补重启第 2 针', () => {
      // 场景 A：断档 3 年后隔 6 个月打 2 针（非 2~8 周配对、也非年度规律）
      const view6m = buildPlanView({
        dogId: 'dog-lepto-bad-restart-6m',
        birthday: '2019-06-01',
        records: [
          leptoRec('l1', '2020-01-01'),
          leptoRec('l2', '2020-01-22'),
          leptoRec('l3', '2023-06-01'),
          leptoRec('l4', '2023-12-01'),
        ],
        today: new Date('2023-12-05T00:00:00'),
      });
      const lepto6m = view6m.plan.find((s) => s.kind === 'lepto')!;
      expect(lepto6m.key).toBe('lepto-restart-2');
      expect(lepto6m.windowStart).toBe('2023-12-15');

      // 场景 B：断档 3 年后仅隔 9 天打 2 针（短于最短 14 天间隔）
      const view9d = buildPlanView({
        dogId: 'dog-lepto-bad-restart-9d',
        birthday: '2019-06-01',
        records: [
          leptoRec('l1', '2020-01-01'),
          leptoRec('l2', '2020-01-22'),
          leptoRec('l3', '2023-06-01'),
          leptoRec('l4', '2023-06-10'),
        ],
        today: new Date('2023-06-15T00:00:00'),
      });
      const lepto9d = view9d.plan.find((s) => s.kind === 'lepto')!;
      expect(lepto9d.key).toBe('lepto-restart-2');
      expect(lepto9d.windowStart).toBe('2023-06-24');
    });

    it('幼犬 9/13 周打过核心、在 16 周半（第 3 针窗口内）查看 → 只亮第 3 针 + 26 周补强，不亮第 4 针', () => {
      const birthday = new Date('2026-01-01T00:00:00');
      const today = new Date(addWeeks(birthday, 16).getTime() + 3 * 86400000);
      const view = buildPlanView({
        dogId: 'dog-puppy-16w3d',
        birthday: toDateText(birthday),
        records: [
          coreRec('c1', toDateText(addWeeks(birthday, 9))),
          coreRec('c2', toDateText(addWeeks(birthday, 13))),
        ],
        today,
      });

      const coreSteps = view.plan.filter((s) => s.kind === 'core');
      expect(coreSteps.map((s) => s.key)).toEqual(['core-puppy-3', 'core-26w']);
    });

    it('VaccinePlanService 支持对 core-titer-fail-catchup 忽略及对 core-titer-review 一键恢复', async () => {
      const upsert = jest.fn().mockImplementation(({ create }) =>
        Promise.resolve({ ...create }),
      );
      const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
      const prisma = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dog-1',
            ownerId: 'cust-1',
            birthday: new Date('2023-01-01T00:00:00.000Z'),
          }),
        },
        vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
        antibodyTestRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ab-fail',
              testedAt: new Date('2026-10-01T00:00:00.000Z'),
              targets: ['CORE'],
              result: 'FAIL',
              nextReviewAt: null,
            },
          ]),
        },
        vaccineDecision: { upsert, deleteMany },
      } as any;

      const service = new VaccinePlanService(prisma);
      const saved = await service.setDecision(
        'cust-1',
        'dog-1',
        'core-titer-fail-catchup',
        'SKIP',
        'NOT_NOW',
      );
      expect(saved.kind).toBe('core');

      const cleared = await service.clearDecision(
        'cust-1',
        'dog-1',
        'core-titer-review',
      );
      expect(cleared.kind).toBe('core');
      expect(deleteMany).toHaveBeenCalledWith({
        where: { dogId: 'dog-1', kind: 'core' },
      });
    });

    it('toVaccineDecisionMap 兼容旧 stepKey 行与缺 snoozeUntil 的 NOT_NOW（自动按 updatedAt+30 天补齐）', () => {
      const map = toVaccineDecisionMap([
        {
          kind: null,
          stepKey: 'core-puppy-1',
          decision: 'SKIP',
          reason: 'NOT_NOW',
          snoozeUntil: null,
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ]);
      expect(map.core).toBeDefined();
      expect(map.core.reason).toBe('NOT_NOW');
      expect(map.core.snoozeUntil).toBe('2026-12-31');
    });
  });
});
