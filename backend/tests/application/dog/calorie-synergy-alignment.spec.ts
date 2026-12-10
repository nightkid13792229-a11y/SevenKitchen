import { CustomRecipeStatus } from '@prisma/client';
import { DogService } from 'src/application/dog/dog.service';
import { DogsController } from 'src/interfaces/controllers/dogs.controller';
import { CustomRecipeDeliveryService } from 'src/application/custom-recipe/custom-recipe-delivery.service';
import { DIYSheetStorageService } from 'src/application/diy-sheet/diy-sheet-storage.service';
import { Dog } from 'src/domain/dog/dog.entity';
import {
  ActivityLevel,
  DogGender,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
  WeightGoalDirection,
  WeightGoalPlanStatus,
} from 'src/domain';

describe('全站热量对齐 · Phase 1 (Task 1.4)', () => {
  function makeDog() {
    return new Dog(
      'dog-1',
      'customer-1',
      '团子',
      'breed-1',
      null,
      new Date('2021-01-01T00:00:00Z'),
      DogGender.MALE,
      true,
      20,
      7,
      ActivityLevel.NORMAL,
      LifeStageOverride.NONE,
      null,
      2,
      TreatInputMode.ESTIMATE_LEVEL,
      TreatLevel.LOW,
      null,
      null,
      null,
      null,
      0,
    );
  }

  const BREED = {
    id: 'breed-1',
    name: '拉布拉多',
    sizeCategory: 'LARGE',
    averageAdultWeightKg: 30,
  };

  const RECIPE = {
    id: 'recipe-1',
    name: '减重鸡肉碗',
    energyDensityKcalPerKg: 1000,
    productionLossRate: 1.07,
  };

  it('DogService.calcForRecipe 在计划生效时必须采用计划热量并返还原热量对照', async () => {
    const planService = {
      applyActivePlanOverride: jest.fn().mockResolvedValue({
        finalFoodKcal: 530,
        grossKcal: 560,
        source: 'PLAN',
        planKcal: 560,
        direction: WeightGoalDirection.LOSS,
        status: WeightGoalPlanStatus.ACTIVE,
      }),
    };

    const service = new DogService(
      { findById: jest.fn().mockResolvedValue(makeDog()) } as any,
      { findById: jest.fn().mockResolvedValue(BREED) } as any,
      { findById: jest.fn().mockResolvedValue(RECIPE) } as any,
      {} as any,
      planService as any,
    );

    const result = await service.calcForRecipe('dog-1', 'recipe-1');

    expect(planService.applyActivePlanOverride).toHaveBeenCalled();
    expect(result.energySource).toBe('PLAN');
    expect(result.planKcal).toBe(560);
    expect(result.finalFoodKcal).toBe(530);
    expect(result.dailyIntakeG).toBe(530); // 1000 kcal/kg
    expect(result.perMealIntakeG).toBe(265);
    expect(result.baselineFinalFoodKcal).toBeGreaterThan(530);
    expect(result.baselineDailyIntakeG).toBeGreaterThan(530);
  });

  it('DogsController.calcForRecipe 同样走计划热量覆盖并返回对照字段', async () => {
    const planService = {
      applyActivePlanOverride: jest.fn().mockResolvedValue({
        finalFoodKcal: 530,
        grossKcal: 560,
        source: 'PLAN',
        planKcal: 560,
        direction: WeightGoalDirection.LOSS,
        status: WeightGoalPlanStatus.ACTIVE,
      }),
    };

    const controller = new DogsController(
      { findById: jest.fn().mockResolvedValue(makeDog()) } as any,
      { findById: jest.fn().mockResolvedValue(BREED) } as any,
      { findById: jest.fn().mockResolvedValue(RECIPE) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      planService as any,
      {} as any,
      {} as any,
    );

    const res = await controller.calcForRecipe(
      'dog-1',
      { recipeId: 'recipe-1' },
      { customerId: 'customer-1' } as any,
    );

    expect(res.data.energySource).toBe('PLAN');
    expect(res.data.planKcal).toBe(560);
    expect(res.data.finalFoodKcal).toBe(530);
    expect(res.data.dailyIntakeG).toBe(530);
    expect(res.data.baselineFinalFoodKcal).toBeGreaterThan(530);
  });

  it('CustomRecipeDeliveryService 交付计算按生效中的体重计划覆盖喂食克数并写入快照', async () => {
    const prisma: any = {
      customRecipeOrder: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'order-1',
            orderId: 'CR202612100001',
            customerId: 'customer-1',
            dogId: 'dog-1',
            status: CustomRecipeStatus.IN_PROGRESS,
            recipeId: null,
            updatedAt: new Date(),
          })
          .mockResolvedValue(null),
      },
      recipe: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'recipe-pk-1',
          recipeId: 'CR1',
          version: 1,
          name: '专属减重餐',
          coverImageUrl: null,
          energyDensityKcalPerKg: 1000,
          productionLossRate: 1.07,
          nutritionStandard: 'FEDIAF_2025',
          isCustomRecipe: true,
          customerOwnerId: 'customer-1',
          customerDogId: 'dog-1',
          items: [
            {
              ratioPercent: 100,
              exampleWeight: 500,
              preparationMethod: '蒸熟',
              ingredient: { name: '鸡胸肉', type: 'FOOD' },
            },
          ],
        }),
      },
      preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
      dog: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'dog-1',
          ownerId: 'customer-1',
          name: '团子',
          breedId: 'breed-1',
          customBreedName: null,
          birthday: new Date('2021-01-01T00:00:00Z'),
          gender: DogGender.MALE,
          isNeutered: true,
          currentWeightKg: 20,
          bcsScore: 7,
          activityLevel: ActivityLevel.NORMAL,
          lifeStageOverride: LifeStageOverride.NONE,
          sizeClassOverride: null,
          mealsPerDay: 2,
          treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
          treatLevel: TreatLevel.LOW,
          manualTreatKcal: null,
          cachedTargetFoodKcal: 940,
        }),
      },
      dogBreed: {
        findUnique: jest.fn().mockResolvedValue(BREED),
      },
      customRecipeDelivery: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        updateMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'order-1' }]),
      $transaction: jest.fn(async (cb: any) =>
        cb({
          $queryRaw: jest.fn().mockResolvedValue([{ id: 'order-1' }]),
          customRecipeDelivery: {
            count: jest.fn().mockResolvedValue(0),
            create: jest.fn(async ({ data }: any) => ({ id: 'del-1', ...data })),
            updateMany: jest.fn(),
          },
          customRecipeOrder: { update: jest.fn() },
        }),
      ),
    };

    const deliveryCreate = jest.fn(async ({ data }: any) => ({
      id: 'del-1',
      ...data,
    }));

    prisma.$transaction = jest.fn(async (cb: any) =>
      cb({
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'order-1' }]),
        customRecipeDelivery: {
          count: jest.fn().mockResolvedValue(0),
          create: deliveryCreate,
          updateMany: jest.fn(),
        },
        customRecipeOrder: { update: jest.fn() },
      }),
    );

    const configService: any = {
      getConfig: jest.fn().mockResolvedValue({
        deliveryItemCodes: ['RECIPE'],
        aftersaleWindowDays: 3,
      }),
    };

    const weightGoalPlanService: any = {
      applyActivePlanOverride: jest.fn().mockResolvedValue({
        finalFoodKcal: 530,
        grossKcal: 560,
        source: 'PLAN',
        planKcal: 560,
        direction: WeightGoalDirection.LOSS,
        status: WeightGoalPlanStatus.ACTIVE,
      }),
    };

    const service = new CustomRecipeDeliveryService(
      prisma,
      configService,
      undefined,
      undefined,
      weightGoalPlanService,
    );

    await service.deliver({
      orderIdOrId: 'CR202612100001',
      recipeIdOrBizId: 'CR1',
      deliveredBy: 'admin-1',
    });

    const snapshot = deliveryCreate.mock.calls[0][0].data.contentSnapshot;
    expect(weightGoalPlanService.applyActivePlanOverride).toHaveBeenCalled();
    expect(snapshot.feeding.dailyIntakeG).toBe(530);
    expect(snapshot.feeding.energySource).toBe('PLAN');
    expect(snapshot.feeding.planKcal).toBe(560);
    expect(snapshot.feeding.baselineDailyIntakeG).toBeGreaterThan(530);
  });

  it('DIYSheetStorageService 保存并回传 planMeta 热量口径快照', async () => {
    const prisma: any = {
      recipe: {
        findFirst: jest.fn().mockResolvedValue({
          recipeId: '00000000-0000-0000-0000-000000000001',
          coverImageUrl: null,
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          dogs: [{ id: 'dog-1', name: '团子' }],
        }),
      },
      dIYSheet: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }: any) => ({
          id: 'sheet-1',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      },
    };

    const storage = new DIYSheetStorageService(prisma);
    const saved = await storage.create('user-1', {
      recipeId: '00000000-0000-0000-0000-000000000001',
      recipeName: '测试食谱',
      dogId: 'dog-1',
      perMealG: 200,
      dailyIntakeG: 400,
      purchaseList: [],
      planMeta: {
        energySource: 'PLAN',
        planKcal: 560,
        appliedDailyIntakeG: 400,
        baselineDailyIntakeG: 520,
      },
    });

    expect(saved.planMeta).toEqual({
      energySource: 'PLAN',
      planKcal: 560,
      appliedDailyIntakeG: 400,
      baselineDailyIntakeG: 520,
    });
  });
});
