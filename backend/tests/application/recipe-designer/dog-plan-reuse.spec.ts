import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import {
  buildDogContextSnapshot,
  diffDogContextSnapshots,
  summarizeDesignContext,
} from '../../../src/application/recipe-designer/agent/design-context';
import {
  clearPlanChangeReviewCache,
  reviewPlanChangeSemantics,
} from '../../../src/application/recipe-designer/agent/plan-change-review';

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

  it('inheritHistoryPlan with confirm=false leaves planConfirmedAt=null in PLAN phase, uses history order summary, and avoids duplicating constraints in assistant message', async () => {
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
                key: 'fat',
                label: '脂肪',
                min: null,
                max: 15,
                unit: 'PERCENT_DM',
                nutrientUnit: 'g',
                basis: '用户指定 ≤15% DM',
                source: 'SACN5',
                hard: true,
              },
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
    expect(res.plan.summary).toBe(
      '沿用历史订单 CR202611299031《财宝定制·牛肉三文鱼鲜食》营养方案的两组约束。',
    );
    expect(res.plan.summary).not.toContain('沿用本单');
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
    expect(msgContent).toContain('CR202611299031');
    expect(msgContent).toContain('数值约束 2 条、非数值约束 1 条');
    expect(msgContent).toContain('确认方案，开始配比');
    // 未确认时下方展示完整方案卡片，对话不再重复打印约束明细
    expect(msgContent).not.toContain('**数值约束**');
    expect(msgContent).not.toContain('**非数值约束**');
    expect(msgContent).not.toContain('禁用鸡肉、蛋奶');

    // confirm=true（无待确认卡片）时保留明细，并正确格式化 % 干物质 与 g/1000kcal 单位
    appendMsgMock.mockClear();
    const resConfirmed = await service.inheritHistoryPlan(
      'draft-2',
      'draft-prev',
      { userId: 'u1', role: 'ADMIN' },
      true,
    );
    expect(resConfirmed.phase).toBe('DESIGN');
    const confirmedMsg = appendMsgMock.mock.calls[0][2] as string;
    expect(confirmedMsg).toContain('≤ 15% 干物质');
    expect(confirmedMsg).not.toContain('≤ 15 g');
    expect(confirmedMsg).toContain('1 ~ 1.4 g/1000kcal');
    expect(confirmedMsg).toContain('禁用鸡肉、蛋奶');
  });

  it('catches expanded hard dimensions (lifeStage, neutered, stomachConditions, attachments) and legacy order fallback without snapshot', () => {
    const prev = buildDogContextSnapshot({
      dog: {
        currentWeightKg: 5,
        bcsScore: 5,
        lifeStage: '幼犬（14周以上）',
        neutered: false,
        allergyFoods: '牛肉、鸡肉',
      } as any,
      order: {
        targetGoal: 'MAINTAIN',
        needsHealthManagement: false,
        allergies: [],
        medicalConditions: [],
        stomachConditions: ['NORMAL'],
        notes: '去年有过胆泥淤积',
        attachments: ['https://cos.example.com/a.jpg'],
      } as any,
      medicalRecords: [],
      checkupRecords: [],
      allergyRecords: [],
    });
    const curr = buildDogContextSnapshot({
      dog: {
        currentWeightKg: 5.2,
        bcsScore: 5,
        lifeStage: '成年犬',
        neutered: true,
        allergyFoods: '鸡肉、牛肉',
      } as any,
      order: {
        targetGoal: 'MAINTAIN',
        needsHealthManagement: false,
        allergies: [],
        medicalConditions: [],
        stomachConditions: ['SOFT_STOOL'],
        notes: '去年有过胆泥淤积',
        attachments: ['https://cos.example.com/a.jpg', 'https://cos.example.com/b.jpg'],
      } as any,
      medicalRecords: [],
      checkupRecords: [],
      allergyRecords: [],
    });

    const diff = diffDogContextSnapshots(prev, curr);
    expect(diff.hasSubstantialChange).toBe(true);
    expect(diff.hardChanges).toEqual(
      expect.arrayContaining([
        expect.stringContaining('生命阶段变化'),
        expect.stringContaining('绝育状态变化'),
        '肠胃情况有变化',
        '顾客随单上传了新附件',
      ]),
    );
    expect(diff.semanticCandidates).toHaveLength(0);

    // 历史老单（无快照）跨单直接对照原始订单字段 + 确认后的新增过敏
    const legacyCurr = buildDogContextSnapshot({
      dog: { currentWeightKg: 2, bcsScore: 5, allergyFoods: null } as any,
      order: {
        targetGoal: 'MAINTAIN',
        needsHealthManagement: false,
        allergies: [],
        medicalConditions: [],
        stomachConditions: [],
        notes: '最近复查胆泥变多',
        attachments: [],
      } as any,
      medicalRecords: [],
      checkupRecords: [],
      allergyRecords: [{ id: 'al-1', allergen: '牛肉', createdAt: '2026-12-03T10:00:00Z' } as any],
    });
    const legacyDiff = diffDogContextSnapshots(
      null,
      legacyCurr,
      '2026-11-29T15:37:39.063Z',
      {
        targetGoal: 'MAINTAIN',
        needsHealthManagement: false,
        medicalConditions: [],
        allergies: [],
        allergyText: null,
        stomachConditions: [],
        stomachOther: null,
        additionalNotes: '去年有过胆泥淤积',
        attachmentUrls: [],
      },
    );
    expect(legacyDiff.hardChanges).toContain('新增过敏记录');
    expect(legacyDiff.semanticCandidates.map((c) => c.field)).toContain('additionalNotes');
  });

  it('two-layer semantic review: skips LLM on zero/hard changes, ignores typos with caching, flags real worsening, and falls back conservatively on error', async () => {
    clearPlanChangeReviewCache();
    const invokeModel = jest.fn();

    // 1) 无任何变化 → 0 模型调用
    const noChange = await reviewPlanChangeSemantics({
      sourceDraftId: 'd-1',
      planSummary: '低脂护胆',
      hardChanges: [],
      semanticCandidates: [],
      invokeModel,
    });
    expect(noChange.hasSubstantialChange).toBe(false);
    expect(invokeModel).not.toHaveBeenCalled();

    // 2) 命中硬变化 → 0 模型调用
    const hardRes = await reviewPlanChangeSemantics({
      sourceDraftId: 'd-1',
      planSummary: '低脂护胆',
      hardChanges: ['体重变化超过 10%（10kg → 12kg）'],
      semanticCandidates: [
        {
          field: 'additionalNotes',
          label: '顾客额外备注',
          before: '胆尼淤积',
          after: '胆泥淤积',
          defaultChangeText: '顾客额外备注有变化',
        },
      ],
      invokeModel,
    });
    expect(hardRes.hasSubstantialChange).toBe(true);
    expect(invokeModel).not.toHaveBeenCalled();

    // 3) 仅修正错别字 → 轻模型判无实质变化 + 命中缓存不重复调用
    invokeModel.mockResolvedValueOnce({
      hasSubstantialChange: false,
      reason: '备注仅修正错别字，营养需求未变',
      substantialItems: [],
    });
    const typoInput = {
      sourceDraftId: 'd-2',
      planSummary: '低脂护胆',
      hardChanges: [],
      semanticCandidates: [
        {
          field: 'additionalNotes' as const,
          label: '顾客额外备注',
          before: '去年有过胆尼淤积',
          after: '去年有过胆泥淤积',
          defaultChangeText: '顾客额外备注有变化',
        },
      ],
      invokeModel,
    };
    const typoRes1 = await reviewPlanChangeSemantics(typoInput);
    expect(typoRes1.hasSubstantialChange).toBe(false);
    expect(typoRes1.semanticReviewed).toBe(true);
    expect(typoRes1.reviewNote).toContain('已复核：备注仅修正错别字');

    const typoRes2 = await reviewPlanChangeSemantics(typoInput);
    expect(typoRes2).toEqual(typoRes1);
    expect(invokeModel).toHaveBeenCalledTimes(1);

    // 4) 实质加重 → 轻模型判有实质变化
    invokeModel.mockResolvedValueOnce({
      hasSubstantialChange: true,
      reason: '复查提示胆泥加重，需收紧脂肪',
      substantialItems: ['复查胆泥加重，医生建议进一步限脂'],
    });
    const realChange = await reviewPlanChangeSemantics({
      sourceDraftId: 'd-3',
      planSummary: '低脂护胆',
      hardChanges: [],
      semanticCandidates: [
        {
          field: 'additionalNotes',
          label: '顾客额外备注',
          before: '去年有过胆泥淤积',
          after: '上周复查胆泥加重，医生说要更低脂',
          defaultChangeText: '顾客额外备注有变化',
        },
      ],
      invokeModel,
    });
    expect(realChange.hasSubstantialChange).toBe(true);
    expect(realChange.changes).toEqual(['复查胆泥加重，医生建议进一步限脂']);

    // 5) 模型超时/报错 → 保守回退（不漏判、不缓存失败）
    invokeModel.mockRejectedValueOnce(new Error('timeout'));
    const fallbackRes = await reviewPlanChangeSemantics({
      sourceDraftId: 'd-4',
      planSummary: '低脂护胆',
      hardChanges: [],
      semanticCandidates: [
        {
          field: 'checkupRecord',
          label: '新增体检记录',
          before: null,
          after: '日期：2026-12-06；结论：胆红素偏高',
          defaultChangeText: '新增体检记录（2026-12-06）',
        },
      ],
      invokeModel,
    });
    expect(fallbackRes.hasSubstantialChange).toBe(true);
    expect(fallbackRes.semanticReviewed).toBe(false);
    expect(fallbackRes.changes).toEqual(['新增体检记录（2026-12-06）']);
  });
});
