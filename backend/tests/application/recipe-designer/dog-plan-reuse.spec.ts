import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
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

  it('inheritHistoryPlan with confirm=false leaves planConfirmedAt=null in PLAN phase and writes full constraint details into assistant message', async () => {
    const updateMock = jest.fn().mockResolvedValue({});
    const appendMsgMock = jest.fn().mockResolvedValue({});
    const service = Object.create(RecipeAgentService.prototype) as any;
    service.active = new Map();
    service.accessFor = () => ({ userId: 'u1', role: 'ADMIN' });
    service.resolveOrderScope = jest.fn().mockResolvedValue({
      orderId: 'order-2',
      dogId: 'dog-1',
      status: 'EDITING',
    });
    service.isLockedStatus = () => false;
    service.appendMessage = appendMsgMock;
    service.designer = {
      getAgentDesignContext: jest.fn().mockResolvedValue({
        dog: { currentWeightKg: 10, bcsScore: 5, allergyFoods: [] },
        order: { targetGoal: 'DAILY', needsHealthManagement: false, allergies: [], medicalConditions: [] },
        medicalRecords: [],
        checkupRecords: [],
        allergyRecords: [],
        lastConfirmedOrderPlan: {
          sourceDraftId: 'draft-prev',
          sourceOrderId: 'order-1',
          sourceOrderNo: 'CR202611299031',
          recipeName: '财宝定制·牛肉三文鱼鲜食',
          confirmedAt: '2026-11-29T00:00:00Z',
          hasSubstantialChange: false,
          changes: [],
          plan: {
            summary: '低敏轻脂肾脏友好方案',
            rationale: '保持优质适度蛋白，限制磷摄入',
            constraints: [
              {
                key: 'minerals.phosphorus',
                label: '磷',
                min: 1.0,
                max: 1.4,
                unit: 'PER_1000_KCAL',
                nutrientUnit: 'g',
                basis: '1000kcal',
                source: 'NRC 2006 / 临床加严',
                hard: true,
              },
            ],
            nonNutrient: [
              {
                key: 'avoid_allergen',
                label: '严格规避过敏原',
                value: '禁用鸡肉、蛋奶',
                note: '仅选牛肉或深海鱼主蛋白',
                hard: true,
              },
            ],
          },
        },
      }),
    };
    service.prisma = {
      recipeDesignAgentSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'sess-1',
          phase: 'PLAN',
          plan: null,
        }),
        update: updateMock,
      },
    };

    const res = await service.inheritHistoryPlan(
      'draft-2',
      'draft-prev',
      { userId: 'u1', role: 'ADMIN' },
      false,
    );

    expect(res.phase).toBe('PLAN');
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          phase: 'PLAN',
          planConfirmedAt: null,
        }),
      }),
    );
    expect(appendMsgMock).toHaveBeenCalledTimes(1);
    const msgContent = appendMsgMock.mock.calls[0][2] as string;
    expect(msgContent).toContain('磷');
    expect(msgContent).toContain('1 ~ 1.4');
    expect(msgContent).toContain('严格规避过敏原');
    expect(msgContent).toContain('禁用鸡肉、蛋奶');
    expect(msgContent).toContain('确认方案');
  });
});
