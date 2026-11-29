import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';

/**
 * 同订单沿用两组约束（2026-11-29）。
 *
 * 一单同一只狗做多份时，第 2 份不必重新推方案：直接把已确认那份的
 * 数值约束与非数值约束搬过来，确认一次就进选材。
 */
describe('RecipeAgentService inherit plan constraints', () => {
  const sourcePlan = {
    summary: '低活动量成犬维持',
    rationale: '核心判断：维持期控能量。',
    constraints: [
      {
        key: 'sodium',
        label: '钠',
        min: null,
        max: 0.3,
        unit: 'PERCENT_DM',
        basis: '心脏友好',
        source: 'FEDIAF 2025',
        hard: true,
      },
    ],
    nonNutrient: [
      { key: 'allergy', label: '忌口', value: '无鸡肉过敏', hard: true },
    ],
  };

  function createService(options: {
    currentSession?: any;
    sibling?: any | null;
    siblingPlan?: typeof sourcePlan | null;
    /** 来源方案的确认时间；null = 没点过确认，靠“已定稿”进入可选范围。 */
    planConfirmedAt?: Date | null;
  }) {
    const service = Object.create(RecipeAgentService.prototype) as any;
    service.designer = {
      getDraft: jest.fn().mockResolvedValue({ series: { orderId: 'o1' } }),
    };
    const siblingDraftId = options.sibling?.designDraftId ?? 'draft-first';
    service.prisma = {
      orderRecipeDesign: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ orderId: 'o1', dogId: 'dog-1' }),
        findMany: jest
          .fn()
          .mockResolvedValue(options.sibling ? [options.sibling] : []),
      },
      recipeDesignAgentSession: {
        findMany: jest.fn().mockResolvedValue(
          options.siblingPlan
            ? [
                {
                  designRecipeId: siblingDraftId,
                  plan: options.siblingPlan,
                  planConfirmedAt:
                    options.planConfirmedAt === undefined
                      ? new Date('2026-11-29T06:30:00.000Z')
                      : options.planConfirmedAt,
                },
              ]
            : [],
        ),
        findFirst: jest.fn().mockResolvedValue(options.currentSession ?? null),
        create: jest.fn().mockResolvedValue({
          id: 'session-2',
          phase: 'PLAN',
          plan: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      recipeDesignAgentMessage: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    service.active = new Set<string>();
    return service as RecipeAgentService;
  }

  const actor = { userId: 'u1', role: 'ADMIN' as const };

  it('本份还没有会话时，建会话并只搬两组约束', async () => {
    const service = createService({
      sibling: {
        designDraftId: 'draft-first',
        designDraft: { name: '均衡营养 | 红薯鸡肉' },
      },
      siblingPlan: sourcePlan,
    });

    const result = await service.inheritPlanConstraints('draft-2', actor);

    expect(result.phase).toBe('PLAN');
    expect(result.plan.constraints).toEqual(sourcePlan.constraints);
    expect(result.plan.nonNutrient).toEqual(sourcePlan.nonNutrient);
    expect(result.plan.inheritedFrom).toMatchObject({
      draftId: 'draft-first',
      name: '均衡营养 | 红薯鸡肉',
    });
    expect(result.plan.summary).toContain('沿用');
    expect((service as any).prisma.recipeDesignAgentSession.create).toHaveBeenCalled();
    expect(
      (service as any).prisma.recipeDesignAgentMessage.create,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: 'ASSISTANT',
          content: expect.stringContaining('已沿用本单'),
        }),
      }),
    );
  });

  it('本份已有摘要/理由时保留它们，只换约束', async () => {
    const service = createService({
      currentSession: {
        id: 'session-2',
        phase: 'PLAN',
        planConfirmedAt: null,
        plan: {
          summary: '这一份换鱼',
          rationale: '核心判断：换白身鱼。',
          constraints: [],
          nonNutrient: [],
        },
      },
      sibling: {
        designDraftId: 'draft-first',
        designDraft: { name: '均衡营养 | 红薯鸡肉' },
      },
      siblingPlan: sourcePlan,
    });

    const result = await service.inheritPlanConstraints('draft-2', actor);

    expect(result.plan.summary).toBe('这一份换鱼');
    expect(result.plan.rationale).toContain('白身鱼');
    expect(result.plan.constraints.map((item) => item.key)).toEqual([
      'sodium',
    ]);
  });

  it('本份方案已确认时拒绝直接覆盖', async () => {
    const service = createService({
      currentSession: {
        id: 'session-2',
        phase: 'SELECT',
        planConfirmedAt: new Date('2026-11-29T07:00:00.000Z'),
        plan: sourcePlan,
      },
      sibling: {
        designDraftId: 'draft-first',
        designDraft: { name: '第 1 份' },
      },
      siblingPlan: sourcePlan,
    });

    await expect(
      service.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('已确认');
  });

  it('本单没有已确认方案时拒绝', async () => {
    const service = createService({ sibling: null, siblingPlan: null });

    await expect(
      service.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('没有其它已确认');
  });

  it('可沿用的视图只给名称与条数', async () => {
    const service = createService({
      sibling: {
        designDraftId: 'draft-first',
        designDraft: { name: '均衡营养 | 红薯鸡肉' },
      },
      siblingPlan: sourcePlan,
    });

    const view = await service.getInheritablePlan('draft-2', actor);

    expect(view).toMatchObject({
      draftId: 'draft-first',
      name: '均衡营养 | 红薯鸡肉',
      constraintCount: 1,
      nonNutrientCount: 1,
    });
    expect(view).not.toHaveProperty('plan');
  });
});

describe('RecipeAgentService inherit plan source eligibility', () => {
  const actor = { userId: 'u1', role: 'ADMIN' as const };

  function build(options: {
    status: string;
    planConfirmedAt: Date | null;
  }) {
    const service = Object.create(RecipeAgentService.prototype) as any;
    service.designer = {
      getDraft: jest.fn().mockResolvedValue({ series: { orderId: 'o1' } }),
    };
    service.prisma = {
      orderRecipeDesign: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ orderId: 'o1', dogId: 'dog-1' }),
        findMany: jest.fn().mockResolvedValue([
          {
            designDraftId: 'draft-first',
            status: options.status,
            updatedAt: new Date('2026-11-29T09:00:00.000Z'),
            designDraft: { name: '均衡营养 | 红薯鸡肉' },
          },
        ]),
      },
      recipeDesignAgentSession: {
        findMany: jest.fn().mockResolvedValue([
          {
            designRecipeId: 'draft-first',
            plan: {
              summary: '维持',
              constraints: [],
              nonNutrient: [{ key: 'a', label: '忌口', value: '无', hard: true }],
            },
            planConfirmedAt: options.planConfirmedAt,
          },
        ]),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 's2', phase: 'PLAN' }),
        update: jest.fn().mockResolvedValue({}),
      },
      recipeDesignAgentMessage: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    service.active = new Set<string>();
    return service as RecipeAgentService;
  }

  it('方案确认后被修订（planConfirmedAt 清空）、但这份已就绪 → 仍可作为来源', async () => {
    const service = build({ status: 'READY', planConfirmedAt: null });
    const view = await service.getInheritablePlan('draft-2', actor);
    expect(view).toMatchObject({
      draftId: 'draft-first',
      constraintCount: 0,
      nonNutrientCount: 1,
    });
    // 没点过确认时用定稿时间展示。
    expect(view?.confirmedAt).toBe('2026-11-29T09:00:00.000Z');
  });

  it('还在编辑、又没确认过的方案不能当来源', async () => {
    const service = build({ status: 'EDITING', planConfirmedAt: null });
    const view = await service.getInheritablePlan('draft-2', actor);
    expect(view).toBeNull();
  });

  it('还在编辑，但点过确认 → 可以作为来源', async () => {
    const service = build({
      status: 'EDITING',
      planConfirmedAt: new Date('2026-11-29T07:00:00.000Z'),
    });
    const view = await service.getInheritablePlan('draft-2', actor);
    expect(view?.draftId).toBe('draft-first');
    expect(view?.confirmedAt).toBe('2026-11-29T07:00:00.000Z');
  });
});
