import { RecipesController } from '../recipes.controller';
import { FavoritesController } from '../favorites.controller';
import { PrismaRecipeRepository } from '../../../infrastructure/repositories/prisma-recipe.repository';

function createDraftRecipeRow(overrides: Record<string, any> = {}) {
  return {
    id: 'row-uuid-1',
    recipeId: 'recipe-biz-1',
    version: 3,
    name: '糙米鸡蛋牛肉',
    status: 'DRAFT',
    energyDensityKcalPerKg: 1487,
    productionLossRate: 1.07,
    batchLaborHours: null,
    coverImageUrl: 'https://img.sevenkitchen.cloud/covers/beef.jpg',
    coverTitle: null,
    applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
    designSource: 'Animal Diet Formulator',
    nutritionStandard: 'FEDIAF_2025',
    nutritionDetailedData: null,
    description: '经典牛肉餐',
    sellingPoint: '牛肉糙米配方',
    viewCount: 10,
    favoriteCount: 9,
    diyGenCount: 40,
    seriesId: 'series-1',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    customerOwnerId: null,
    customerDogId: null,
    sourceDesignRecipeId: null,
    isCustomRecipe: false,
    productionSteps: '1. 牛肉蒸熟\n2. 糙米煮熟拌匀',
    productionStepsJson: null,
    items: [],
    healthTagAssignments: [],
    ...overrides,
  };
}

function createRecipesController(options: {
  recipeRow: Record<string, any>;
  diySheetRow?: Record<string, any> | null;
  pinnedVersionRow?: Record<string, any> | null;
}) {
  const prisma: any = {
    recipe: {
      findFirst: jest.fn().mockImplementation((args: any) => {
        if (args?.where?.status === 'PUBLIC') return Promise.resolve(null);
        return Promise.resolve(options.recipeRow);
      }),
      findUnique: jest.fn().mockImplementation((args: any) => {
        if (args?.where?.recipeId_version) {
          return Promise.resolve(options.pinnedVersionRow ?? options.recipeRow);
        }
        return Promise.resolve(options.recipeRow);
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    dIYSheet: {
      findFirst: jest.fn().mockImplementation((args: any) => {
        if (
          options.diySheetRow &&
          args?.where?.id === options.diySheetRow.id &&
          args?.where?.userId === options.diySheetRow.userId
        ) {
          return Promise.resolve(options.diySheetRow);
        }
        return Promise.resolve(null);
      }),
    },
    recipeSeriesCoverBadge: { findMany: jest.fn().mockResolvedValue([]) },
    recipeSeries: { findUnique: jest.fn().mockResolvedValue(null) },
    designRecipe: { findUnique: jest.fn().mockResolvedValue(null) },
    preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
  };

  const recipeRepository = new PrismaRecipeRepository(prisma);
  const jwtAuthService: any = { verifyToken: jest.fn().mockReturnValue(null) };

  const controller = new RecipesController(
    recipeRepository,
    {} as any,
    prisma,
    jwtAuthService,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );

  return { controller, prisma };
}

describe('已下架食谱的老顾客兼容（DIY 制作单与收藏夹）', () => {
  it('普通访客不带 diySheetId 访问已下架食谱时，依然返回 404', async () => {
    const { controller } = createRecipesController({
      recipeRow: createDraftRecipeRow(),
      diySheetRow: {
        id: 'sheet-1',
        userId: 'customer-1',
        recipeId: 'recipe-biz-1',
        recipeVersion: 2,
      },
    });

    const res = await controller.getRecipe(
      'recipe-biz-1',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { user: { userId: 'customer-1', customerId: 'customer-1', role: 'CUSTOMER' } },
    );

    expect(res.code).toBe(404);
  });

  it('他人携带不属于自己的 diySheetId 访问已下架食谱时，返回 404', async () => {
    const { controller } = createRecipesController({
      recipeRow: createDraftRecipeRow(),
      diySheetRow: {
        id: 'sheet-1',
        userId: 'customer-1',
        recipeId: 'recipe-biz-1',
        recipeVersion: 2,
      },
    });

    const res = await controller.getRecipe(
      'recipe-biz-1',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { user: { userId: 'customer-2', customerId: 'customer-2', role: 'CUSTOMER' } },
      'sheet-1',
    );

    expect(res.code).toBe(404);
  });

  it('本人携带已保存的 diySheetId 回看已下架食谱时，返回锚定版本并标记 isUnpublished=true 且禁止买成品', async () => {
    const pinnedV2 = createDraftRecipeRow({ version: 2, name: '糙米鸡蛋牛肉 v2' });
    const { controller } = createRecipesController({
      recipeRow: createDraftRecipeRow({ version: 3 }),
      pinnedVersionRow: pinnedV2,
      diySheetRow: {
        id: 'sheet-1',
        userId: 'customer-1',
        recipeId: 'recipe-biz-1',
        recipeVersion: 2,
      },
    });

    const res = await controller.getRecipe(
      'recipe-biz-1',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { user: { userId: 'customer-1', customerId: 'customer-1', role: 'CUSTOMER' } },
      'sheet-1',
    );

    expect(res.code).toBe(0);
    expect(res.data?.version).toBe(2);
    expect(res.data?.isUnpublished).toBe(true);
    expect(res.data?.canBuyFinishedFood).toBe(false);
  });

  it('收藏列表准确区分已下架、旧版有新版在售、以及定制食谱的 isUnpublished 状态', async () => {
    const prisma: any = {
      favoriteRecipe: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'fav-1', recipeId: 'row-unpub', createdAt: new Date('2026-12-01') },
          { id: 'fav-2', recipeId: 'row-old-v', createdAt: new Date('2026-12-02') },
          { id: 'fav-3', recipeId: 'row-custom', createdAt: new Date('2026-12-03') },
        ]),
        count: jest.fn().mockResolvedValue(3),
      },
      recipe: {
        findMany: jest
          .fn()
          // 第一次：按收藏里的行 ID 查食谱
          .mockResolvedValueOnce([
            {
              id: 'row-unpub',
              recipeId: 'biz-unpub',
              version: 2,
              status: 'DRAFT',
              isCustomRecipe: false,
              name: '已下架食谱',
              coverImageUrl: null,
              description: null,
              energyDensityKcalPerKg: 1200,
              applicableLifeStages: [],
              series: { status: 'ACTIVE', businessStatus: 'DRAFT', deletedAt: null },
            },
            {
              id: 'row-old-v',
              recipeId: 'biz-upgraded',
              version: 1,
              status: 'DRAFT',
              isCustomRecipe: false,
              name: '已升级食谱',
              coverImageUrl: null,
              description: null,
              energyDensityKcalPerKg: 1300,
              applicableLifeStages: [],
              series: { status: 'ACTIVE', businessStatus: 'PUBLIC', deletedAt: null },
            },
            {
              id: 'row-custom',
              recipeId: 'biz-custom',
              version: 1,
              status: 'PRIVATE_CUSTOM',
              isCustomRecipe: true,
              name: '定制食谱',
              coverImageUrl: null,
              description: null,
              energyDensityKcalPerKg: 1100,
              applicableLifeStages: [],
              series: null,
            },
          ])
          // 第二次：查同业务编号是否存在公开在售版本
          .mockResolvedValueOnce([{ recipeId: 'biz-upgraded' }]),
      },
    };

    const controller = new FavoritesController(prisma);
    const res = await controller.getFavorites(
      { customerId: 'customer-1', userId: 'customer-1', role: 'CUSTOMER' } as any,
      1,
      20,
    );

    expect(res.code).toBe(0);
    const list = (res.data as any).list;
    expect(list.map((item: any) => [item.id, item.isUnpublished, item.recipe?.isUnpublished])).toEqual([
      ['fav-1', true, true],
      ['fav-2', false, false],
      ['fav-3', false, false],
    ]);
  });
});
