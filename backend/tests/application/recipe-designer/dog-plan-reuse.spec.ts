import {
  buildDogContextSnapshot,
  diffDogContextSnapshots,
  summarizeDesignContext,
} from '../../../src/application/recipe-designer/agent/design-context';

describe('dog history plan reuse snapshot diff (M1)', () => {
  it('detects no substantial change for unchanged returning dog', () => {
    const snapshotA = buildDogContextSnapshot({
      dog: { currentWeightKg: 10, bcsScore: 5, allergyFoods: ['牛肉'] } as any,
      order: {
        targetGoal: 'DAILY',
        needsHealthManagement: false,
        allergies: ['牛肉'],
        medicalConditions: [],
      } as any,
      medicalRecords: [{ id: 'med-1', visitDate: '2026-10-01' } as any],
      checkupRecords: [{ id: 'chk-1', checkupDate: '2026-10-01' } as any],
      allergyRecords: [],
    });
    const snapshotB = buildDogContextSnapshot({
      dog: { currentWeightKg: 10.5, bcsScore: 5, allergyFoods: ['牛肉'] } as any,
      order: {
        targetGoal: 'DAILY',
        needsHealthManagement: false,
        allergies: ['牛肉'],
        medicalConditions: [],
      } as any,
      medicalRecords: [{ id: 'med-1', visitDate: '2026-10-01' } as any],
      checkupRecords: [{ id: 'chk-1', checkupDate: '2026-10-01' } as any],
      allergyRecords: [],
    });

    const diff = diffDogContextSnapshots(snapshotA, snapshotB);
    expect(diff.hasSubstantialChange).toBe(false);
    expect(diff.changes).toEqual([]);
  });

  it('flags new medical record and >10% weight change', () => {
    const prev = buildDogContextSnapshot({
      dog: { currentWeightKg: 10, bcsScore: 5, allergyFoods: [] } as any,
      order: { targetGoal: 'DAILY', needsHealthManagement: false, allergies: [], medicalConditions: [] } as any,
      medicalRecords: [{ id: 'med-1', visitDate: '2026-10-01' } as any],
      checkupRecords: [],
      allergyRecords: [],
    });
    const curr = buildDogContextSnapshot({
      dog: { currentWeightKg: 12, bcsScore: 6, allergyFoods: ['鸡肉'] } as any,
      order: { targetGoal: 'WEIGHT_LOSS', needsHealthManagement: true, allergies: [], medicalConditions: ['胰腺炎'] } as any,
      medicalRecords: [{ id: 'med-2', visitDate: '2026-12-01' } as any],
      checkupRecords: [],
      allergyRecords: [],
    });

    const diff = diffDogContextSnapshots(prev, curr);
    expect(diff.hasSubstantialChange).toBe(true);
    expect(diff.changes.some((c) => c.includes('新增就诊记录'))).toBe(true);
    expect(diff.changes.some((c) => c.includes('体重变化超过 10%'))).toBe(true);
    expect(diff.changes.some((c) => c.includes('体况评分变化'))).toBe(true);
    expect(diff.changes.some((c) => c.includes('过敏/忌口清单有变化'))).toBe(true);
    expect(diff.changes.some((c) => c.includes('定制目标或健康管理要求有变化'))).toBe(true);
  });

  it('includes lastConfirmedOrderPlan summary in summarizeDesignContext', () => {
    const summary = summarizeDesignContext({
      mode: 'ORDER',
      order: { orderNo: 'ORD-002' } as any,
      dog: { name: '豆豆' } as any,
      medicalRecords: [],
      checkupRecords: [],
      allergyRecords: [],
      allergyReports: [],
      weightRecords: [],
      weightGoalPlan: null,
      dietPreferences: { liked: [], disliked: [] },
      attachments: [],
      counts: {
        medicalRecords: 0,
        checkupRecords: 0,
        allergyRecords: 0,
        allergyReports: 0,
        weightRecords: 0,
        attachments: 0,
        images: 0,
      },
      lastConfirmedOrderPlan: {
        sourceDraftId: 'd1',
        sourceOrderId: 'o1',
        sourceOrderNo: 'ORD-001',
        recipeName: '低脂鸡肉糙米饭',
        confirmedAt: '2026-11-01T00:00:00Z',
        plan: {},
        snapshot: null,
        hasSubstantialChange: false,
        changes: [],
      },
      missing: [],
      unavailableReason: null,
    });
    expect(summary).toContain('ORD-001');
    expect(summary).toContain('无实质变化');
  });
});
