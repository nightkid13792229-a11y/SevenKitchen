import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';

/**
 * `finish` 前自动写设计思路（2026-11-29）。
 *
 * 这里只测「写不写 / 写回不覆盖 / 失败不挡 finish」这几个分支，
 * 具体的模型调用与校验在 recipe-design-rationale.service.spec.ts 覆盖。
 */

const actor = { userId: 'u1', role: 'ADMIN' as const };
const access = { userId: 'u1', role: 'ADMIN' as const };

function createService(options: {
  draft: Record<string, unknown>;
  /** 生成后再读一次草稿的返回值；不传则与首次相同 */
  recheckDraft?: Record<string, unknown>;
  blockers?: Array<{ scope?: string; code: string }>;
}) {
  const service = Object.create(RecipeAgentService.prototype) as any;
  const recheckDraft = options.recheckDraft ?? options.draft;
  service.accessFor = jest.fn().mockReturnValue(access);
  service.logger = { warn: jest.fn() };
  service.designer = {
    getDraft: jest
      .fn()
      .mockResolvedValueOnce(options.draft)
      .mockResolvedValueOnce(recheckDraft),
    getDraftLaunchReadiness: jest.fn().mockResolvedValue({
      blockers: options.blockers ?? [],
    }),
    updateDraftPresentation: jest.fn().mockResolvedValue({}),
  };
  service.designRationale = {
    generateForDraft: jest.fn().mockResolvedValue({
      designRationale: '生成的设计思路',
      provider: 'deepseek',
    }),
  };
  return service as any;
}

const ORDER_EMPTY_DRAFT = {
  id: 'draft-1',
  designRationale: null,
  series: { id: 'series-1', designMode: 'ORDER' },
};

describe('RecipeAgentService.ensureDesignRationale', () => {
  it('ORDER 草稿没有内容、只有展示项阻断时自动生成并保存', async () => {
    const service = createService({
      draft: ORDER_EMPTY_DRAFT,
      blockers: [
        { scope: 'PRESENTATION', code: 'COVER_IMAGE_REQUIRED' },
        { scope: 'PRESENTATION', code: 'COVER_TITLE_REQUIRED' },
      ],
    });

    await service.ensureDesignRationale('draft-1', actor, 'ORDER');

    expect(service.designRationale.generateForDraft).toHaveBeenCalledWith(
      'draft-1',
      access,
    );
    expect(service.designer.updateDraftPresentation).toHaveBeenCalledWith(
      'draft-1',
      { designRationale: '生成的设计思路' },
      access,
    );
  });

  it('已有设计思路时不覆盖，也不调用模型', async () => {
    const service = createService({
      draft: { ...ORDER_EMPTY_DRAFT, designRationale: '老板手改的版本' },
    });

    await service.ensureDesignRationale('draft-1', actor, 'ORDER');

    expect(service.designer.getDraftLaunchReadiness).not.toHaveBeenCalled();
    expect(service.designRationale.generateForDraft).not.toHaveBeenCalled();
    expect(service.designer.updateDraftPresentation).not.toHaveBeenCalled();
  });

  it('有配方相关（COMMON）阻断时不写，先把配方定稿', async () => {
    const service = createService({
      draft: ORDER_EMPTY_DRAFT,
      blockers: [{ scope: 'COMMON', code: 'MISSING_NUTRITION_DATA' }],
    });

    await service.ensureDesignRationale('draft-1', actor, 'ORDER');

    expect(service.designRationale.generateForDraft).not.toHaveBeenCalled();
    expect(service.designer.updateDraftPresentation).not.toHaveBeenCalled();
  });

  it('生成期间老板自己写了内容：写完重读发现非空就不再覆盖', async () => {
    const service = createService({
      draft: ORDER_EMPTY_DRAFT,
      recheckDraft: { ...ORDER_EMPTY_DRAFT, designRationale: '老板刚写的' },
    });

    await service.ensureDesignRationale('draft-1', actor, 'ORDER');

    expect(service.designRationale.generateForDraft).toHaveBeenCalled();
    expect(service.designer.updateDraftPresentation).not.toHaveBeenCalled();
  });

  it('生成失败只记日志，不把 finish 弄失败', async () => {
    const service = createService({ draft: ORDER_EMPTY_DRAFT });
    service.designRationale.generateForDraft.mockRejectedValue(
      new Error('模型超时'),
    );

    await expect(
      service.ensureDesignRationale('draft-1', actor, 'ORDER'),
    ).resolves.toBeUndefined();

    expect(service.designer.updateDraftPresentation).not.toHaveBeenCalled();
    expect(service.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('设计思路自动生成失败'),
    );
  });

  it('CATALOG 流程完全跳过（产品线不用设计思路）', async () => {
    const service = createService({ draft: ORDER_EMPTY_DRAFT });

    await service.ensureDesignRationale('draft-1', actor, 'CATALOG');

    expect(service.designer.getDraft).not.toHaveBeenCalled();
    expect(service.designRationale.generateForDraft).not.toHaveBeenCalled();
  });
});

describe('RecipeAgentService.createRunSnapshot', () => {
  it('运行快照带上设计思路，撤销运行才能恢复回运行前的版本', async () => {
    const service = Object.create(RecipeAgentService.prototype) as any;
    service.accessFor = jest.fn().mockReturnValue(access);
    service.logger = { warn: jest.fn() };
    service.designer = {
      getDraft: jest.fn().mockResolvedValue({
        id: 'draft-1',
        contentRevision: 7,
        designRationale: '运行前的设计思路',
        items: [],
      }),
    };
    service.prisma = {
      recipeDesignAgentSnapshot: {
        create: jest.fn().mockResolvedValue({ id: 'snap-1' }),
      },
    };

    await service.createRunSnapshot('session-1', 'draft-1', actor);

    const data =
      service.prisma.recipeDesignAgentSnapshot.create.mock.calls[0][0].data;
    expect(data).toEqual(
      expect.objectContaining({
        designRecipeId: 'draft-1',
        sessionId: 'session-1',
        contentRevision: 7,
      }),
    );
    // createRunSnapshot 存的是整份草稿；这里守住 designRationale 不被漏掉。
    expect(data.snapshot.draft.designRationale).toBe('运行前的设计思路');
  });
});
