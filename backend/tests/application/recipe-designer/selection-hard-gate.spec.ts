import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';

function createService(session: any) {
  const service = Object.create(RecipeAgentService.prototype) as any;
  service.designer = { getDraft: jest.fn().mockResolvedValue({}) };
  service.prisma = {
    recipeDesignAgentSession: {
      findFirst: jest.fn().mockResolvedValue(session),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  service.logger = { warn: jest.fn() };
  service.active = new Set<string>();
  service.pendingStageStart = new Map<string, any>();
  service.start = jest.fn().mockResolvedValue({ sessionId: 's1' });
  return service as RecipeAgentService;
}

const actor = { userId: 'u1', role: 'ADMIN' };
const planConfirmedAt = new Date('2026-11-29T00:00:00.000Z');

function selectSession(selection: any, overrides: Record<string, any> = {}) {
  return {
    id: 's1',
    phase: 'SELECT',
    planConfirmedAt,
    selectionConfirmedAt: null,
    selection,
    ...overrides,
  };
}

describe('选材清单硬边界', () => {
  const missingSelection = {
    summary: 'x',
    items: [
      { kind: 'FOOD', name: '鲭鱼', reason: 'x', dataStatus: 'MISSING' },
      { kind: 'FOOD', name: '大米', reason: 'x', dataStatus: 'AVAILABLE' },
    ],
  };
  const availableSelection = {
    summary: 'x',
    items: [
      { kind: 'FOOD', name: '青花鱼', reason: 'x', dataStatus: 'AVAILABLE' },
      { kind: 'FOOD', name: '大米', reason: 'x', dataStatus: 'AVAILABLE' },
    ],
  };

  it('有未匹配项时不能保存选中清单', async () => {
    const service = createService(selectSession(missingSelection));

    await expect(
      service.updateSelectionItems('draft-1', actor, ['鲭鱼', '大米']),
    ).rejects.toThrow('不能保存选中清单');
  });

  it('全部可用时才能保存', async () => {
    const service = createService(selectSession(availableSelection));

    const result = await service.updateSelectionItems('draft-1', actor, [
      '青花鱼',
      '大米',
    ]);
    expect(result.items).toHaveLength(2);
    expect(
      (service as any).prisma.recipeDesignAgentSession.update,
    ).toHaveBeenCalled();
  });

  it('有未匹配项时不能确认进入 DESIGN', async () => {
    const service = createService(selectSession(missingSelection));

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE'),
    ).rejects.toThrow('不能进入配方编辑');
    expect((service as any).start).not.toHaveBeenCalled();
  });

  it('全部可用时才能确认进入 DESIGN', async () => {
    const service = createService(selectSession(availableSelection));

    const result = await service.confirmSelection(
      'draft-1',
      actor,
      'APPROVE',
    );
    expect(result.phase).toBe('DESIGN');
    expect((service as any).start).toHaveBeenCalled();
  });

  it('取消勾选未匹配项后可以一键确认，未勾选项不写入', async () => {
    const service = createService(selectSession(missingSelection));

    const result = await service.confirmSelection('draft-1', actor, 'APPROVE', [
      '大米',
    ]);

    expect(result.phase).toBe('DESIGN');
    expect(
      (service as any).prisma.recipeDesignAgentSession.updateMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 's1',
          phase: 'SELECT',
          selectionConfirmedAt: null,
        }),
        data: expect.objectContaining({
          phase: 'DESIGN',
          selection: expect.objectContaining({
            summary: '已确认 1 项食材',
            items: [expect.objectContaining({ name: '大米' })],
          }),
        }),
      }),
    );
  });

  it('一键确认传入空清单时拒绝', async () => {
    const service = createService(selectSession(availableSelection));

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE', []),
    ).rejects.toThrow('至少要保留一条选材');
    expect((service as any).start).not.toHaveBeenCalled();
  });

  it('不传勾选清单时也不能确认空清单', async () => {
    const service = createService(
      selectSession({ summary: 'x', items: [] }),
    );

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE'),
    ).rejects.toThrow('至少要保留一条选材');
    expect((service as any).start).not.toHaveBeenCalled();
  });

  it('部分食材名已不在清单里时拒绝，不能静默缩小清单', async () => {
    const service = createService(selectSession(availableSelection));

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE', [
        '青花鱼',
        '已经不存在',
      ]),
    ).rejects.toThrow('选材清单已更新');
    expect((service as any).start).not.toHaveBeenCalled();
  });

  it('全部食材名都不在清单里时拒绝', async () => {
    const service = createService(selectSession(availableSelection));

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE', ['不存在']),
    ).rejects.toThrow('选材清单已更新');
    expect((service as any).start).not.toHaveBeenCalled();
  });

  it('方案改过但没重新确认时不能确认选材', async () => {
    const service = createService(
      selectSession(availableSelection, { planConfirmedAt: null }),
    );

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE'),
    ).rejects.toThrow('请先重新确认营养方案');
    expect((service as any).start).not.toHaveBeenCalled();
  });

  it('AI 正在运行时不能确认选材', async () => {
    const service = createService(
      selectSession(availableSelection, { status: 'RUNNING' }),
    );
    (service as any).active.add('draft-1');

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE'),
    ).rejects.toThrow('AI 正在运行');
    expect((service as any).start).not.toHaveBeenCalled();
  });

  it('清单在确认瞬间被别的请求改过时拒绝，不覆盖新清单', async () => {
    const service = createService(selectSession(availableSelection));
    (service as any).prisma.recipeDesignAgentSession.updateMany.mockResolvedValue(
      { count: 0 },
    );

    await expect(
      service.confirmSelection('draft-1', actor, 'APPROVE', ['青花鱼', '大米']),
    ).rejects.toThrow('选材清单已更新');
    expect((service as any).start).not.toHaveBeenCalled();
  });
});
