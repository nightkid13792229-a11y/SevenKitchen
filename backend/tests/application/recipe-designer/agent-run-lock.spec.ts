import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';

/**
 * 2026-11-29 生产事故：一轮 AI 空转时把草稿锁住，状态却写成了"等你回答"，
 * 抽屉据此隐藏了"停止"按钮，用户连发 5 次都被 409 挡回。
 * 这里守住两件事：前端看得见"这轮还在跑"；用户处理补剂提案时先停旧的那轮。
 */
describe('RecipeAgentService 运行锁可见性', () => {
  const actor = { userId: 'u1', role: 'ADMIN' } as any;

  function createService(session: any) {
    const service = Object.create(RecipeAgentService.prototype) as any;
    service.designer = {
      getDraft: jest.fn().mockResolvedValue({ contentRevision: 36 }),
    };
    service.prisma = {
      recipeDesignAgentSession: {
        findFirst: jest.fn().mockResolvedValue(session),
        findUnique: jest.fn().mockResolvedValue(session),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      recipeDesignAgentMessage: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({}),
      },
      recipeDesignAgentSnapshot: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    service.active = new Set<string>();
    service.stopped = new Set<string>();
    service.pendingStageStart = new Map();
    return service as RecipeAgentService;
  }

  it('getSession 告诉前端这轮还在后台跑（即使状态已写成等你回答）', async () => {
    const service = createService({
      id: 's1',
      status: 'WAITING_USER',
      phase: 'DESIGN',
    });
    (service as any).active.add('draft-1');

    const result = await service.getSession('draft-1', actor);

    expect((result as any)?.runActive).toBe(true);
  });

  it('没有在跑时 runActive 为 false', async () => {
    const service = createService({
      id: 's1',
      status: 'WAITING_USER',
      phase: 'DESIGN',
    });

    const result = await service.getSession('draft-1', actor);

    expect((result as any)?.runActive).toBe(false);
  });

  it('用户点"不加"时，先停掉还在跑的那一轮', async () => {
    const service = createService({
      id: 's1',
      status: 'WAITING_USER',
      phase: 'DESIGN',
      supplementProposal: { items: [] },
    });
    (service as any).active.add('draft-1');

    await service.decideSupplementProposal('draft-1', actor, 'DECLINE');

    expect((service as any).stopped.has('s1')).toBe(true);
  });

  it('没有在跑时不留下停止标记（否则下一轮一开始就退出）', async () => {
    const service = createService({
      id: 's1',
      status: 'WAITING_USER',
      phase: 'DESIGN',
      supplementProposal: { items: [] },
    });

    await service.decideSupplementProposal('draft-1', actor, 'DECLINE');

    expect((service as any).stopped.has('s1')).toBe(false);
  });
});
