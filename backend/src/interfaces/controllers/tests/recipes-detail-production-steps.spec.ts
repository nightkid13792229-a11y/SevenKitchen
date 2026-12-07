/**
 * 顾客端食谱详情返回制作步骤的守门人（2026-12-07）
 *
 * 事故：定制订单交付后，顾客从交付页进「DIY 制作单」看不到制作步骤。
 * 查因：2026-10-24 新增 productionStepsList 时只加到了后台详情（RecipeService），
 * 顾客端详情（RecipesController.getRecipe / buildRecipeDetail）以及
 * PrismaRecipeRepository.mapToDomain / mapPrismaRecipeToControllerRecipe 都漏掉了
 * 制作步骤字段，导致所有食谱在 DIY 制作单里拿不到步骤。
 */

import { RecipesController } from '../recipes.controller';
import { PrismaRecipeRepository } from '../../../infrastructure/repositories/prisma-recipe.repository';

function createPrismaRecipeRecord(overrides: Record<string, any> = {}) {
  return {
    id: 'row-uuid-1',
    recipeId: 'recipe-biz-1',
    version: 1,
    name: '牛肉小米南瓜',
    status: 'PRIVATE_CUSTOM',
    energyDensityKcalPerKg: 1250,
    productionLossRate: 1.07,
    batchLaborHours: null,
    coverImageUrl: null,
    coverTitle: null,
    applicableLifeStages: [],
    designSource: 'SEVEN_KITCHEN',
    nutritionStandard: 'FEDIAF_2025',
    nutritionDetailedData: null,
    description: null,
    sellingPoint: null,
    viewCount: 0,
    favoriteCount: 0,
    diyGenCount: 0,
    seriesId: null,
    seriesLifeStage: null,
    customerOwnerId: 'customer-1',
    customerDogId: 'dog-1',
    sourceDesignRecipeId: null,
    isCustomRecipe: true,
    productionSteps: '1. 将小米煮熟晾凉\n2. 牛肉蒸熟切碎',
    productionStepsJson: [
      {
        sortOrder: 1,
        instruction: '将小米淘洗干净煮熟晾凉',
        durationMinutes: 20,
        temperatureC: 100,
        equipment: '蒸锅',
      },
      {
        sortOrder: 2,
        instruction: '牛肉切块蒸熟拌匀',
        durationMinutes: null,
        temperatureC: null,
        equipment: null,
      },
    ],
    items: [],
    healthTagAssignments: [],
    ...overrides,
  };
}

function createController(options: {
  prismaRecord: Record<string, any>;
  seriesRecords?: Array<Record<string, any>>;
}) {
  const prisma: any = {
    recipe: {
      findUnique: jest.fn().mockResolvedValue(options.prismaRecord),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue(options.seriesRecords ?? []),
    },
    recipeSeriesCoverBadge: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    recipeSeries: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    designRecipe: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    preparationMethod: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };

  const recipeRepository = new PrismaRecipeRepository(prisma);
  const deliveryService: any = {
    resolveDeliveredRecipeVersion: jest.fn().mockResolvedValue({
      version: options.prismaRecord.version ?? 1,
    }),
  };
  const jwtAuthService: any = {
    verifyToken: jest.fn().mockReturnValue(null),
  };

  const controller = new RecipesController(
    recipeRepository,
    {} as any, // diySheetService
    prisma,
    jwtAuthService,
    {} as any, // orderService
    {} as any, // allergenVocabulary
    deliveryService,
    {} as any, // supplementPlanService
    {} as any, // recipeCoverImageService
    {} as any, // recipeService
  );

  return { controller, recipeRepository, prisma };
}

describe('顾客端食谱详情 · 制作步骤返回', () => {
  it('PrismaRecipeRepository.findByIdAndVersion 保留结构化与纯文本制作步骤', async () => {
    const record = createPrismaRecipeRecord();
    const { recipeRepository } = createController({ prismaRecord: record });

    const recipe = await recipeRepository.findByIdAndVersion('recipe-biz-1', 1);

    expect(recipe).not.toBeNull();
    expect(recipe?.productionSteps).toBe(record.productionSteps);
    expect(recipe?.productionStepsJson).toEqual(record.productionStepsJson);
  });

  it('带 orderId 查已交付定制食谱时，详情返回 productionStepsList 与 productionSteps', async () => {
    const record = createPrismaRecipeRecord();
    const { controller } = createController({ prismaRecord: record });

    const res = await controller.getRecipe(
      'recipe-biz-1',
      undefined,
      undefined,
      undefined,
      undefined,
      'CR202612062407',
      { user: { userId: 'customer-1', customerId: 'customer-1', role: 'CUSTOMER' } },
    );

    expect(res.code).toBe(0);
    expect(res.data?.productionSteps).toBe(record.productionSteps);
    expect(res.data?.productionStepsList).toEqual([
      {
        sortOrder: 1,
        instruction: '将小米淘洗干净煮熟晾凉',
        durationMinutes: 20,
        temperatureC: 100,
        equipment: '蒸锅',
      },
      {
        sortOrder: 2,
        instruction: '牛肉切块蒸熟拌匀',
        durationMinutes: null,
        temperatureC: null,
        equipment: null,
      },
    ]);
  });

  it('公开系列食谱走系列选择路径时，详情同样返回 productionStepsList 与 productionSteps', async () => {
    const publicSeriesRecord = createPrismaRecipeRecord({
      recipeId: 'recipe-public-1',
      status: 'PUBLIC',
      isCustomRecipe: false,
      seriesId: 'series-1',
      seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    });
    const { controller } = createController({
      prismaRecord: publicSeriesRecord,
      seriesRecords: [publicSeriesRecord],
    });

    const res = await controller.getRecipe('recipe-public-1');

    expect(res.code).toBe(0);
    expect(res.data?.productionSteps).toBe(publicSeriesRecord.productionSteps);
    expect(res.data?.productionStepsList).toHaveLength(2);
    expect(res.data?.productionStepsList?.[0].instruction).toBe(
      '将小米淘洗干净煮熟晾凉',
    );
  });

  it('老食谱仅有纯文本 productionSteps 时，返回 productionStepsList 为空数组且保留文本兜底', async () => {
    const legacyRecord = createPrismaRecipeRecord({
      productionSteps: '1. 肉类蒸熟\n2. 蔬菜切碎拌匀',
      productionStepsJson: null,
    });
    const { controller } = createController({ prismaRecord: legacyRecord });

    const res = await controller.getRecipe(
      'recipe-biz-1',
      undefined,
      undefined,
      undefined,
      undefined,
      'CR202612062407',
      { user: { userId: 'customer-1', customerId: 'customer-1', role: 'CUSTOMER' } },
    );

    expect(res.code).toBe(0);
    expect(res.data?.productionSteps).toBe('1. 肉类蒸熟\n2. 蔬菜切碎拌匀');
    expect(res.data?.productionStepsList).toEqual([]);
  });
});
