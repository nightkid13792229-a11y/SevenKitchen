import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';

function createService(session: any) {
  const service = Object.create(RecipeAgentService.prototype) as any;
  service.designer = {
    getDraft: jest.fn().mockResolvedValue({ contentRevision: 5 }),
    addItem: jest.fn().mockResolvedValue({ id: 'item-new' }),
    addItems: jest.fn().mockResolvedValue([{ id: 'item-new' }]),
    restoreFromAgentSnapshot: jest
      .fn()
      .mockResolvedValue({ contentRevision: 6 }),
  };
  service.prisma = {
    recipeDesignAgentSession: {
      findFirst: jest.fn().mockResolvedValue(session),
      findUnique: jest.fn().mockResolvedValue(session),
      update: jest.fn().mockResolvedValue({}),
    },
    recipeDesignAgentSnapshot: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'snap-1',
        snapshot: {
          version: 1,
          runStartRevision: 4,
          runEndRevision: 5,
          draft: { id: 'draft-1', items: [] },
        },
      }),
      update: jest.fn(),
      create: jest.fn(),
    },
  };
  service.appendMessage = jest.fn().mockResolvedValue(undefined);
  service.logger = { warn: jest.fn() };
  // 运行锁字段：真实服务由构造函数初始化，这里按原型造对象要手动补。
  service.active = new Set<string>();
  service.stopped = new Set<string>();
  return service as RecipeAgentService;
}

const actor = { userId: 'u1', role: 'ADMIN' };

describe('RecipeAgentService 第三阶段动作', () => {
  it('选材卡逐项勾选只保留勾中的食材，空清单拒绝', async () => {
    const service = createService({
      id: 's1',
      phase: 'SELECT',
      selectionConfirmedAt: null,
      selection: {
        summary: '清单',
        items: [
          {
            kind: 'FOOD',
            name: '鸡胸肉',
            reason: '蛋白',
            dataStatus: 'AVAILABLE',
          },
          {
            kind: 'FOOD',
            name: '南瓜',
            reason: '纤维',
            dataStatus: 'AVAILABLE',
          },
        ],
      },
    });

    const result = await service.updateSelectionItems('draft-1', actor, [
      '鸡胸肉',
    ]);

    expect(result.items.map((item) => item.name)).toEqual(['鸡胸肉']);
    expect(result.confirmed).toBe(false);
    await expect(
      service.updateSelectionItems('draft-1', actor, []),
    ).rejects.toThrow('至少要保留一条选材');
  });

  it('补剂提案 ACCEPT 才写入配方；DECLINE 不写', async () => {
    const proposal = {
      items: [
        {
          nutritionFoodId: 'nf-zinc',
          name: '锌片',
          weightG: 1,
          fieldPath: 'minerals.zinc',
          unit: 'mg',
          reason: '评估缺口',
        },
      ],
    };
    const service = createService({
      id: 's1',
      phase: 'DESIGN',
      supplementProposal: proposal,
    });

    await service.decideSupplementProposal('draft-1', actor, 'ACCEPT');
    expect((service as any).designer.addItems).toHaveBeenCalledWith(
      'draft-1',
      [
        expect.objectContaining({
          nutritionFoodId: 'nf-zinc',
          supplementTargets: [{ fieldPath: 'minerals.zinc', unit: 'mg' }],
        }),
      ],
      expect.anything(),
    );
    const update =
      (service as any).prisma.recipeDesignAgentSession.update.mock.calls[0][0];
    expect(update.data.status).toBe('WAITING_USER');
    expect(update.data.supplementProposal).not.toEqual(proposal);
  });

  it('补剂提案 DECLINE 不调用 addItem', async () => {
    const service = createService({
      id: 's1',
      phase: 'DESIGN',
      supplementProposal: {
        items: [
          {
            nutritionFoodId: 'nf-zinc',
            name: '锌片',
            weightG: 1,
            fieldPath: 'minerals.zinc',
            reason: '评估缺口',
          },
        ],
      },
    });

    await service.decideSupplementProposal('draft-1', actor, 'DECLINE');
    expect((service as any).designer.addItems).not.toHaveBeenCalled();
  });

  it('补剂提案可逐条勾选：只把勾中的项交给批量写入', async () => {
    const items = [
      {
        nutritionFoodId: 'nf-zinc',
        name: '锌片',
        weightG: 1,
        fieldPath: 'minerals.zinc',
        reason: '锌缺口',
      },
      {
        nutritionFoodId: 'nf-iodine',
        name: '碘片',
        weightG: 0.5,
        fieldPath: 'minerals.iodine',
        reason: '碘缺口',
      },
    ];
    const service = createService({
      id: 's1',
      phase: 'DESIGN',
      supplementProposal: { items },
    });

    await service.decideSupplementProposal('draft-1', actor, 'ACCEPT', [1]);

    expect((service as any).designer.addItems).toHaveBeenCalledWith(
      'draft-1',
      [expect.objectContaining({ nutritionFoodId: 'nf-iodine' })],
      expect.anything(),
    );
  });

  it('一项都没勾时拒绝，不清掉提案', async () => {
    const service = createService({
      id: 's1',
      phase: 'DESIGN',
      supplementProposal: {
        items: [
          {
            nutritionFoodId: 'nf-zinc',
            name: '锌片',
            weightG: 1,
            fieldPath: 'minerals.zinc',
            reason: '锌缺口',
          },
        ],
      },
    });

    await expect(
      service.decideSupplementProposal('draft-1', actor, 'ACCEPT', []),
    ).rejects.toThrow('至少选择一项补剂');
    expect((service as any).prisma.recipeDesignAgentSession.update).not.toHaveBeenCalled();
    expect((service as any).designer.addItems).not.toHaveBeenCalled();
  });

  it('运行后没人工改过才能撤销；撤销走快照恢复', async () => {
    const service = createService({
      id: 's1',
      designRecipeId: 'draft-1',
      status: 'WAITING_USER',
    });

    const result = await service.revertRun('s1', actor);

    expect((service as any).designer.restoreFromAgentSnapshot).toHaveBeenCalledWith(
      'draft-1',
      expect.any(Object),
      expect.anything(),
    );
    expect(result).toEqual({ reverted: true, contentRevision: 6 });
  });
});
