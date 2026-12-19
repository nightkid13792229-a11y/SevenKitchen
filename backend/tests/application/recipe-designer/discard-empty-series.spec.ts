import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

describe('RecipeDesignerService.discardEmptySeries', () => {
  let service: RecipeDesignerService;

  const prisma = {
    user: {
      findMany: jest.fn(),
    },
    recipeSeries: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    designRecipe: {
      deleteMany: jest.fn(),
    },
    designRecipeItem: {
      count: jest.fn(),
    },
    recipeDesignAgentSession: {
      count: jest.fn(),
    },
    recipeSeriesTaxonomy: {
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const adminAccess = {
    userId: 'admin-1',
    role: 'ADMIN' as const,
  };

  const makeEmptySeries = (overrides: Record<string, unknown> = {}) => ({
    id: 'series-1',
    name: '未命名1210-2000',
    status: 'ACTIVE',
    businessStatus: 'DRAFT',
    deletedAt: null,
    designMode: 'CATALOG',
    createdBy: 'admin-1',
    customerDogId: null,
    releaseDraft: null,
    coverImageUrl: null,
    coverTitle: null,
    sellingPoint: null,
    targetHealthTags: [],
    recipes: [],
    designs: [
      {
        id: 'draft-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        notes: null,
        description: null,
        coverImageUrl: null,
        coverTitle: null,
        sellingPoint: null,
        productionStepsJson: null,
        targetHealthTags: [],
      },
    ],
    ...overrides,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => Promise<unknown>) =>
        callback(prisma),
    );
    prisma.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);
    prisma.designRecipeItem.count.mockResolvedValue(0);
    prisma.recipeDesignAgentSession.count.mockResolvedValue(0);
    prisma.designRecipe.deleteMany.mockResolvedValue({ count: 1 });
    prisma.recipeSeriesTaxonomy.deleteMany.mockResolvedValue({ count: 0 });
    prisma.recipeSeries.update.mockResolvedValue({ id: 'series-1' });

    service = new RecipeDesignerService(prisma as any, {} as any);
  });

  it('新建空白食谱（临时名 + 0 原料 + 无 AI 对话）退出时应自动清理并删掉归类关联', async () => {
    const empty = makeEmptySeries();
    prisma.recipeSeries.findUnique.mockResolvedValue(empty);

    const res = await service.discardEmptySeries(
      'series-1',
      { expectedInitialName: '未命名1210-2000' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: true });
    expect(prisma.designRecipe.deleteMany).toHaveBeenCalledWith({
      where: {
        seriesId: 'series-1',
        status: { not: 'PUBLISHED' },
        publishedRecipeId: null,
      },
    });
    expect(prisma.recipeSeriesTaxonomy.deleteMany).toHaveBeenCalledWith({
      where: { seriesId: 'series-1' },
    });
    expect(prisma.recipeSeries.update).toHaveBeenCalledWith({
      where: { id: 'series-1' },
      data: expect.objectContaining({
        status: 'DELETED',
        deletedBy: 'admin-1',
      }),
    });
  });

  it('分类全景快捷新建的「新食谱·...」空白食谱，未改名未加料未聊 AI 时也应自动清理', async () => {
    const empty = makeEmptySeries({ name: '新食谱·鳕鱼·日常主食' });
    prisma.recipeSeries.findUnique.mockResolvedValue(empty);

    const res = await service.discardEmptySeries(
      'series-1',
      { expectedInitialName: '新食谱·鳕鱼·日常主食' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: true });
    expect(prisma.recipeSeriesTaxonomy.deleteMany).toHaveBeenCalledWith({
      where: { seriesId: 'series-1' },
    });
  });

  it('任一生命阶段草稿只要添加了原料，就必须保留不删', async () => {
    prisma.recipeSeries.findUnique.mockResolvedValue(
      makeEmptySeries({
        designs: [
          {
            id: 'draft-adult',
            status: 'DRAFT',
            publishedRecipeId: null,
            notes: null,
            description: null,
            coverImageUrl: null,
            coverTitle: null,
            sellingPoint: null,
            productionStepsJson: null,
            targetHealthTags: [],
          },
          {
            id: 'draft-puppy',
            status: 'DRAFT',
            publishedRecipeId: null,
            notes: null,
            description: null,
            coverImageUrl: null,
            coverTitle: null,
            sellingPoint: null,
            productionStepsJson: null,
            targetHealthTags: [],
          },
        ],
      }),
    );
    prisma.designRecipeItem.count.mockResolvedValue(1);

    const res = await service.discardEmptySeries(
      'series-1',
      { expectedInitialName: '未命名1210-2000' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: false, reason: 'HAS_ITEMS' });
    expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
  });

  it('虽然 0 原料，但草稿已保存特殊营养目标（clinicalPlanJson），必须保留不删', async () => {
    prisma.recipeSeries.findUnique.mockResolvedValue(
      makeEmptySeries({
        designs: [
          {
            id: 'draft-1',
            status: 'DRAFT',
            publishedRecipeId: null,
            notes: null,
            description: null,
            coverImageUrl: null,
            coverTitle: null,
            sellingPoint: null,
            productionStepsJson: null,
            targetHealthTags: [],
            clinicalPlanJson: {
              summary: '慢性肾病限磷方案',
              constraints: [],
              nonNutrient: [],
            },
          },
        ],
      }),
    );

    const res = await service.discardEmptySeries(
      'series-1',
      { expectedInitialName: '未命名1210-2000' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: false, reason: 'HAS_CLINICAL_PLAN' });
    expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
  });

  it('虽然 0 原料，但已经修改了食谱名称，必须保留不删', async () => {
    prisma.recipeSeries.findUnique.mockResolvedValue(
      makeEmptySeries({ name: '低脂火鸡南瓜餐' }),
    );

    const res = await service.discardEmptySeries(
      'series-1',
      { expectedInitialName: '未命名1210-2000' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: false, reason: 'RENAMED' });
    expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
  });

  it('虽然 0 原料，但在发布抽屉改了发布草稿（如改名/封面），必须保留不删', async () => {
    prisma.recipeSeries.findUnique.mockResolvedValue(
      makeEmptySeries({
        releaseDraft: { name: '低脂火鸡餐', touched: ['name'] },
      }),
    );

    const res = await service.discardEmptySeries(
      'series-1',
      { expectedInitialName: '未命名1210-2000' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: false, reason: 'HAS_RELEASE_DRAFT' });
    expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
  });

  it('订单定制系列绝不自动丢弃', async () => {
    prisma.recipeSeries.findUnique.mockResolvedValue(
      makeEmptySeries({ designMode: 'ORDER' }),
    );

    const res = await service.discardEmptySeries(
      'series-1',
      { expectedInitialName: '未命名1210-2000' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: false, reason: 'ORDER_DESIGN' });
    expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
  });

  it('已删除或不存在的系列返回幂等结果而不报错', async () => {
    prisma.recipeSeries.findUnique.mockResolvedValue(null);

    const res = await service.discardEmptySeries(
      'series-missing',
      { expectedInitialName: '未命名1210-2000' },
      adminAccess,
    );

    expect(res).toEqual({ discarded: false, reason: 'NOT_FOUND' });
  });
});
