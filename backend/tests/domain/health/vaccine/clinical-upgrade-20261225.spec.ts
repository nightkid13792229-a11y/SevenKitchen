import { buildPlanView } from '../../../../src/domain/health/vaccine/engine';
import {
  classifyRecordKinds,
  findProductByText,
  resolveCombinedComponentsFromText,
} from '../../../../src/domain/health/vaccine/products';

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
});
