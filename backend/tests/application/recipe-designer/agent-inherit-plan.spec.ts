import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';

/**
 * 同订单沿用两组约束（2026-11-29）。
 *
 * 一单同一只狗做多份时，第 2 份不必重新推方案：直接把上一份的
 * 数值约束与非数值约束搬过来，确认一次就继续。
 */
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

const actor = { userId: 'u1', role: 'ADMIN' as const };

function createService(
  options: {
    currentSession?: any;
    currentSlot?: { status: string } | null;
    slots?: Array<{
      designDraftId: string;
      status: string;
      updatedAt?: Date;
      name?: string;
    }>;
    sessions?: Array<{
      designRecipeId: string;
      plan: any;
      planConfirmedAt: Date | null;
    }>;
    updateCount?: number;
    activeDrafts?: string[];
    orderId?: string | null;
  } = {},
) {
  const service = Object.create(RecipeAgentService.prototype) as any;
  const orderId = options.orderId === undefined ? 'o1' : options.orderId;
  const hasSlot = options.currentSlot !== null;
  const slots = options.slots ?? [
    {
      designDraftId: 'draft-first',
      status: 'READY',
      updatedAt: new Date('2026-11-29T09:00:00.000Z'),
      name: '均衡营养 | 红薯鸡肉',
    },
  ];
  const sessions = options.sessions ?? [
    {
      designRecipeId: 'draft-first',
      plan: sourcePlan,
      planConfirmedAt: null,
    },
  ];

  service.designer = {
    getDraft: jest
      .fn()
      .mockResolvedValue(orderId ? { series: { orderId } } : { series: {} }),
  };
  service.prisma = {
    orderRecipeDesign: {
      findFirst: jest.fn().mockResolvedValue(
        hasSlot
          ? {
              orderId: 'o1',
              dogId: 'dog-1',
              status: options.currentSlot?.status ?? 'EDITING',
            }
          : null,
      ),
      findMany: jest.fn().mockResolvedValue(
        slots.map((slot) => ({
          designDraftId: slot.designDraftId,
          status: slot.status,
          updatedAt: slot.updatedAt ?? new Date('2026-11-29T09:00:00.000Z'),
          designDraft: { name: slot.name ?? '未命名食谱' },
        })),
      ),
    },
    recipeDesignAgentSession: {
      findMany: jest.fn().mockResolvedValue(sessions),
      findFirst: jest.fn().mockResolvedValue(options.currentSession ?? null),
      create: jest.fn().mockResolvedValue({
        id: 'session-2',
        phase: 'PLAN',
        plan: null,
      }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest
        .fn()
        .mockResolvedValue({ count: options.updateCount ?? 1 }),
    },
    recipeDesignAgentMessage: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({}),
    },
  };
  service.active = new Set<string>(options.activeDrafts ?? []);
  return service as RecipeAgentService;
}

describe('RecipeAgentService inherit plan constraints', () => {
  it('本份还没有会话时，建会话并只搬两组约束', async () => {
    const service = createService();

    const result = await service.inheritPlanConstraints('draft-2', actor);

    expect(result.phase).toBe('PLAN');
    expect(result.plan.constraints).toEqual(sourcePlan.constraints);
    expect(result.plan.nonNutrient).toEqual(sourcePlan.nonNutrient);
    expect(result.plan.inheritedFrom).toMatchObject({
      draftId: 'draft-first',
      name: '均衡营养 | 红薯鸡肉',
    });
    expect(
      (service as any).prisma.recipeDesignAgentSession.create,
    ).toHaveBeenCalled();
  });

  it('写方案是带条件的更新，避免把刚确认的方案覆盖掉', async () => {
    const service = createService();

    await service.inheritPlanConstraints('draft-2', actor);

    const call = (service as any).prisma.recipeDesignAgentSession.updateMany;
    expect(call).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'session-2',
          planConfirmedAt: null,
          phase: { not: 'DESIGN' },
        }),
        data: expect.objectContaining({
          plan: expect.objectContaining({ inheritedFrom: expect.anything() }),
        }),
      }),
    );
  });

  it('条件更新落空（状态刚变）时提示刷新，不硬覆盖', async () => {
    const service = createService({ updateCount: 0 });

    await expect(
      service.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('状态刚刚变了');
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
    });

    await expect(
      service.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('已确认');
  });

  it('本份已进入配方编辑时拒绝直接覆盖', async () => {
    const service = createService({
      currentSession: {
        id: 'session-2',
        phase: 'DESIGN',
        planConfirmedAt: null,
        plan: sourcePlan,
      },
    });

    await expect(
      service.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('配方编辑');
  });

  it('AI 正在跑时不接受沿用', async () => {
    const service = createService({ activeDrafts: ['draft-2'] });

    await expect(
      service.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('AI 正在运行');
  });

  it('本份已加入待提交/已交付时，不再允许替换方案', async () => {
    const readService = createService({ currentSlot: { status: 'READY' } });
    expect(await readService.getInheritablePlan('draft-2', actor)).toBeNull();

    const writeService = createService({ currentSlot: { status: 'DELIVERED' } });
    await expect(
      writeService.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('已加入待提交、已交付或已移除');
  });

  it('本份已被移除时同样不允许替换', async () => {
    const readService = createService({ currentSlot: { status: 'REMOVED' } });
    expect(await readService.getInheritablePlan('draft-2', actor)).toBeNull();

    const writeService = createService({ currentSlot: { status: 'REMOVED' } });
    await expect(
      writeService.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('已移除');
  });

  it('不是订单定制设计时没有可沿用的方案', async () => {
    const readService = createService({ orderId: null, currentSlot: null });
    expect(await readService.getInheritablePlan('draft-2', actor)).toBeNull();

    const writeService = createService({ orderId: null, currentSlot: null });
    await expect(
      writeService.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('不是订单定制设计');
  });

  it('本单没有可沿用来源时拒绝', async () => {
    const service = createService({ slots: [], sessions: [] });

    await expect(
      service.inheritPlanConstraints('draft-2', actor),
    ).rejects.toThrow('还没有其它');
  });

  it('只按同订单、同犬只找来源，并排除当前草稿', async () => {
    const service = createService();

    await service.getInheritablePlan('draft-2', actor);

    const call = (service as any).prisma.orderRecipeDesign.findMany.mock
      .calls[0][0];
    expect(call.where).toMatchObject({
      orderId: 'o1',
      dogId: 'dog-1',
      designDraftId: { not: 'draft-2' },
      status: { not: 'REMOVED' },
    });
  });

  it('可沿用的视图只给名称、条数与指纹，不给整份方案', async () => {
    const service = createService();

    const view = await service.getInheritablePlan('draft-2', actor);

    expect(view).toMatchObject({
      draftId: 'draft-first',
      name: '均衡营养 | 红薯鸡肉',
      constraintCount: 1,
      nonNutrientCount: 1,
    });
    expect(view?.fingerprint).toMatch(/^[0-9a-f]{12}$/);
    expect(view).not.toHaveProperty('plan');
  });
});

describe('RecipeAgentService inherit plan source eligibility', () => {
  const plan = {
    summary: '维持',
    constraints: [],
    nonNutrient: [{ key: 'a', label: '忌口', value: '无', hard: true }],
  };

  function build(options: {
    status: string;
    planConfirmedAt: Date | null;
  }) {
    return createService({
      slots: [
        {
          designDraftId: 'draft-first',
          status: options.status,
          updatedAt: new Date('2026-11-29T09:00:00.000Z'),
          name: '均衡营养 | 红薯鸡肉',
        },
      ],
      sessions: [
        {
          designRecipeId: 'draft-first',
          plan,
          planConfirmedAt: options.planConfirmedAt,
        },
      ],
    });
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

  it('已交付的同样可以作为来源', async () => {
    const service = build({ status: 'DELIVERED', planConfirmedAt: null });
    const view = await service.getInheritablePlan('draft-2', actor);
    expect(view?.draftId).toBe('draft-first');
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

  it('多份时按槽位顺序取第一份可用的', async () => {
    const service = createService({
      slots: [
        {
          designDraftId: 'draft-a',
          status: 'EDITING',
          name: 'A',
        },
        {
          designDraftId: 'draft-b',
          status: 'READY',
          name: 'B',
        },
      ],
      sessions: [
        { designRecipeId: 'draft-a', plan, planConfirmedAt: null },
        { designRecipeId: 'draft-b', plan, planConfirmedAt: null },
      ],
    });

    const view = await service.getInheritablePlan('draft-2', actor);
    expect(view?.draftId).toBe('draft-b');
    expect(view?.name).toBe('B');
  });
});
