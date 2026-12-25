jest.mock('../../../../src/application/health/pdf-page-renderer', () => ({
  renderPdfPages: jest.fn(),
}));

import { buildPlanView } from '../../../../src/domain/health/vaccine/engine';
import {
  buildVaccineCatalog,
  classifyRecordKinds,
  findProductByText,
  resolveCombinedComponentsFromText,
} from '../../../../src/domain/health/vaccine/products';
import { normalizeDrafts } from '../../../../src/application/health/health-report-extraction.service';
import { VaccinePlanService } from '../../../../src/application/health/vaccine-plan.service';

describe('2026-12-25 疫苗板块临床升级回归测试', () => {
  it('P0-1: 核心抗体 PARTIAL_OR_UNKNOWN 不得免除核心疫苗；老记录 coreOutcome=null 保持兼容', () => {
    const partial = buildPlanView({
      dogId: 'd1',
      birthday: '2024-01-01',
      records: [
        { id: 'v1', vaccineName: '卫佳伍', vaccinationDate: '2024-06-01' },
      ],
      antibodyTests: [
        {
          id: 't1',
          testedAt: '2026-06-01',
          targets: ['CORE'],
          result: 'PASS',
          coreOutcome: 'PARTIAL_OR_UNKNOWN',
        },
      ],
      today: new Date('2026-12-25T00:00:00'),
    });
    expect(partial.plan.find((s) => s.key === 'core-titer-review')).toBeUndefined();

    const legacy = buildPlanView({
      dogId: 'd1',
      birthday: '2024-01-01',
      records: [
        { id: 'v1', vaccineName: '卫佳伍', vaccinationDate: '2024-06-01' },
      ],
      antibodyTests: [
        {
          id: 't2',
          testedAt: '2026-06-01',
          targets: ['CORE'],
          result: 'PASS',
          coreOutcome: null,
        },
      ],
      today: new Date('2026-12-25T00:00:00'),
    });
    expect(legacy.plan.find((s) => s.key === 'core-titer-review')).toBeDefined();
  });

  it('P0-4: 核心抗体不合格补打后进入满 4 周复测；连续两次不合格（中间有补打）标出 titerNonResponder', () => {
    const recheck = buildPlanView({
      dogId: 'd2',
      birthday: '2022-01-01',
      records: [
        { id: 'v1', vaccineName: '卫佳伍', vaccinationDate: '2026-12-20' },
      ],
      antibodyTests: [
        {
          id: 't1',
          testedAt: '2026-11-28',
          targets: ['CORE'],
          result: 'FAIL',
          coreOutcome: 'ANY_FAIL',
        },
      ],
      today: new Date('2026-12-25T00:00:00'),
    });
    const recheckStep = recheck.plan.find((s) => s.key === 'core-titer-recheck-4w');
    expect(recheckStep).toBeDefined();
    expect(recheckStep?.titerRecheck?.recheckAfter).toBe('2027-01-17');

    // 暂不复测可独立跳过，回退常规周期
    const skipped = buildPlanView({
      dogId: 'd2',
      birthday: '2022-01-01',
      records: [
        { id: 'v1', vaccineName: '卫佳伍', vaccinationDate: '2026-12-20' },
      ],
      antibodyTests: [
        {
          id: 't1',
          testedAt: '2026-11-28',
          targets: ['CORE'],
          result: 'FAIL',
          coreOutcome: 'ANY_FAIL',
        },
      ],
      decisions: {
        core_titer_recheck: { decision: 'SKIP', reason: 'STOPPED' },
      },
      today: new Date('2026-12-25T00:00:00'),
    });
    expect(skipped.plan.find((s) => s.key === 'core-titer-recheck-4w')).toBeUndefined();
    expect(skipped.ignored.items.some((item) => item.key === 'core-titer-recheck-4w')).toBe(true);
    expect(skipped.ignored.count).toBeGreaterThanOrEqual(1);

    // 跳过 4 周复测不得把整个核心类别永久静音：后续拿到新的全合格抗体仍可替代核心
    const laterPass = buildPlanView({
      dogId: 'd2',
      birthday: '2022-01-01',
      records: [
        { id: 'v1', vaccineName: '卫佳伍', vaccinationDate: '2026-12-20' },
      ],
      antibodyTests: [
        {
          id: 't1',
          testedAt: '2026-11-28',
          targets: ['CORE'],
          result: 'FAIL',
          coreOutcome: 'ANY_FAIL',
        },
        {
          id: 't2',
          testedAt: '2027-02-01',
          targets: ['CORE'],
          result: 'PASS',
          coreOutcome: 'ALL_PASS',
        },
      ],
      decisions: {
        core_titer_recheck: { decision: 'SKIP', reason: 'STOPPED' },
      },
      today: new Date('2027-02-10T00:00:00'),
    });
    expect(laterPass.plan.find((s) => s.key === 'core-titer-review')).toBeDefined();

    // 两次规范检测（中间补打且满 4 周）仍不合格 -> 疑似无应答犬
    const nonResponder = buildPlanView({
      dogId: 'd3',
      birthday: '2022-01-01',
      records: [
        { id: 'v1', vaccineName: '卫佳伍', vaccinationDate: '2026-10-01' },
        { id: 'r1', vaccineName: '宠必威锐必威', vaccinationDate: '2026-08-01' },
      ],
      antibodyTests: [
        {
          id: 't1',
          testedAt: '2026-09-15',
          targets: ['CORE'],
          result: 'FAIL',
          coreOutcome: 'ANY_FAIL',
        },
        {
          id: 't2',
          testedAt: '2026-11-10',
          targets: ['CORE'],
          result: 'FAIL',
          coreOutcome: 'ANY_FAIL',
        },
      ],
      today: new Date('2026-12-25T00:00:00'),
    });
    expect(nonResponder.next?.titerNonResponder).toBeDefined();
  });

  it('P1-3: 英文原瓶贴纸识别与一行合记两支疫苗保留全部成分', () => {
    expect(findProductByText('Nobivac DHPPi')?.name).toBe('宠必威优免康');
    expect(findProductByText('Eurican DHPPi2-L')?.name).toBe('优乐康');
    expect(findProductByText('Defensor 1')?.name).toBe('迪安适');

    const comboKinds = classifyRecordKinds({ vaccineName: '优免康+乐必妥' });
    expect(comboKinds).toContain('core');
    expect(comboKinds).toContain('lepto');

    const comboCoreRabies = resolveCombinedComponentsFromText('卫佳伍+狂犬');
    expect(comboCoreRabies).toContain('cdv');
    expect(comboCoreRabies).toContain('rabies');
  });

  it('P1-5: 异常记录校验 4 补 1 修（狂犬 350 天不误报；核心/钩端 <14 天、钩端 <8 周、早于生日均提示）', () => {
    const view = buildPlanView({
      dogId: 'd4',
      birthday: '2025-05-01',
      records: [
        { id: 'rab1', vaccineName: '宠必威锐必威', vaccinationDate: '2025-08-10' },
        { id: 'rab2', vaccineName: '宠必威锐必威', vaccinationDate: '2026-07-26' }, // 350天 -> 不应报错
        { id: 'c1', vaccineName: '卫佳伍', vaccinationDate: '2025-07-01' },
        { id: 'c2', vaccineName: '卫佳伍', vaccinationDate: '2025-07-10' }, // 9天 -> 报冲突
        { id: 'l1', vaccineName: '宠必威乐必妥', vaccinationDate: '2025-06-12' }, // 6周 -> 报冲突
        { id: 'l2', vaccineName: '宠必威乐必妥', vaccinationDate: '2025-04-10' }, // 早于生日 -> 报冲突
      ],
      today: new Date('2026-12-25T00:00:00'),
    });
    expect(view.conflicts.some((c) => c.recordId === 'rab2')).toBe(false);
    expect(view.conflicts.some((c) => c.recordId === 'c2' && c.reason.includes('不满 2 周'))).toBe(true);
    expect(view.conflicts.some((c) => c.recordId === 'l1' && c.reason.includes('8 周龄之前'))).toBe(true);
    expect(view.conflicts.some((c) => c.recordId === 'l2' && c.reason.includes('比狗狗生日还早'))).toBe(true);
  });

  it('QA-1: 进口疫苗窄别名防误判（梅里亚狂犬、Eurican L、Eurican DHPPi2、Canigen DHPPi、Hipradog PV 不串类）', () => {
    expect(classifyRecordKinds({ vaccineName: '梅里亚狂犬' })).toEqual(['rabies']);
    expect(findProductByText('Eurican L')).toBeNull();
    expect(findProductByText('Eurican DHPPi2')).toBeNull();
    expect(findProductByText('Canigen DHPPi')).toBeNull();
    expect(findProductByText('Hipradog PV')).toBeNull();
    expect(findProductByText('Canigen DHPPi+L')?.name).toBe('维克犬四联加钩端');
    expect(findProductByText('Hipradog 7')?.name).toBe('海博莱犬四联加钩端');
  });

  it('QA-2: 抗体报告识别少于 3 项时绝不能判为 ALL_PASS', () => {
    const twoAntigens = normalizeDrafts('ANTIBODY_REPORT', {
      drafts: [
        {
          testedAt: '2026-12-01',
          targets: '犬瘟、细小',
          result: 'PASS',
          coreOutcome: 'ALL_PASS',
          antigenDetails: {
            cdv: { result: 'PASS', value: '1:160' },
            cpv: { result: 'PASS', value: '1:320' },
          },
        },
      ],
    });
    expect(twoAntigens).toHaveLength(1);
    expect(twoAntigens[0].coreOutcome).toBe('PARTIAL_OR_UNKNOWN');
    expect(twoAntigens[0].result).toBe('UNKNOWN');

    const oneAntigenTextOnly = normalizeDrafts('ANTIBODY_REPORT', {
      drafts: [
        {
          testedAt: '2026-12-01',
          targets: 'CPV',
          result: 'PASS',
          coreOutcome: 'ALL_PASS',
        },
      ],
    });
    expect(oneAntigenTextOnly[0].coreOutcome).toBe('PARTIAL_OR_UNKNOWN');
    expect(oneAntigenTextOnly[0].result).toBe('UNKNOWN');

    const allThreePass = normalizeDrafts('ANTIBODY_REPORT', {
      drafts: [
        {
          testedAt: '2026-12-01',
          targets: ['CORE'],
          result: 'PASS',
          coreOutcome: 'ALL_PASS',
          antigenDetails: {
            cdv: { result: 'PASS', value: 'S5' },
            cpv: { result: 'PASS', value: 'S5' },
            cav: { result: 'PASS', value: 'S4' },
          },
        },
      ],
    });
    expect(allThreePass[0].coreOutcome).toBe('ALL_PASS');
    expect(allThreePass[0].result).toBe('PASS');
  });

  it('QA-3: 长疗程用药（超过 45 天前就诊但疗程未完）仍触发病史轻联动，且查询放宽到 OR(180天就诊 / 未到期复诊)', async () => {
    const now = new Date();
    const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    const findManyMedical = jest.fn().mockResolvedValue([
      {
        id: 'm-chronic',
        visitDate: sixtyDaysAgo,
        diagnosis: '慢性皮肤病',
        status: 'TREATING',
        followUpDate: null,
        medicationItems: [{ name: '口服药', days: 90 }],
      },
    ]);
    const service = new VaccinePlanService({
      dog: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'd-med',
          ownerId: 'u1',
          birthday: new Date('2023-01-01T00:00:00'),
          currentWeightKg: 12,
        }),
      },
      vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
      vaccineDecision: { findMany: jest.fn().mockResolvedValue([]) },
      antibodyTestRecord: { findMany: jest.fn().mockResolvedValue([]) },
      medicalRecord: { findMany: findManyMedical },
    } as any);

    const plan = await service.getPlan('u1', 'd-med');
    expect(plan.safetyAlerts?.recentMedical?.recordId).toBe('m-chronic');
    expect(plan.safetyAlerts?.recentMedical?.hasActiveMedication).toBe(true);
    expect(findManyMedical).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          dogId: 'd-med',
          OR: expect.any(Array),
        }),
      }),
    );

    // 60 天前单纯标了 TREATING、无在用药物且无未到期复诊 -> 不误报
    findManyMedical.mockResolvedValueOnce([
      {
        id: 'm-stale',
        visitDate: sixtyDaysAgo,
        diagnosis: '旧病历',
        status: 'TREATING',
        followUpDate: null,
        medicationItems: [],
      },
    ]);
    const stalePlan = await service.getPlan('u1', 'd-med');
    expect(stalePlan.safetyAlerts?.recentMedical).toBeNull();
  });

  it('DOM-1: 国产苗标签准确（汪倍护三联、犬特威/汪幼保/金倍安二联）、不推荐口径不变、兜底分类补齐二联与犬窝咳', () => {
    const catalog = buildVaccineCatalog();
    const byName = new Map(catalog.products.map((p) => [p.name, p]));

    expect(byName.get('汪倍护')?.displayHint).toBe('犬瘟+细小+狂犬三联');
    expect(byName.get('汪倍护')?.recommendable).toBe(false);
    for (const dp of ['犬特威', '汪幼保', '金倍安']) {
      expect(byName.get(dp)?.displayHint).toBe('犬瘟+细小二联苗');
      expect(byName.get(dp)?.recommendable).toBe(false);
    }

    const presetIds = catalog.disambiguationPresets.map((p) => p.id);
    expect(presetIds).toContain('puppy-dp');
    expect(presetIds).toContain('bordetella-single');
    expect(presetIds).toHaveLength(6);
  });
});
