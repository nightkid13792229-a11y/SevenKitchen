import { NotFoundException } from '@nestjs/common';
import { OrderService } from 'src/application/order/order.service';
import {
  ActivityLevel,
  Dog,
  DogGender,
  DogSizeCategory,
  LifeStageOverride,
  OrderType,
  RecipeStatus,
  TreatInputMode,
  TreatLevel,
  calculateDailyIntakeG,
  calculateDogEnergy,
} from 'src/domain';
import { PricingService } from 'src/domain/pricing/pricing.service';

describe('OrderService · 周期阶梯折扣快照与新客按体型估价', () => {
  function createAdultDog(weightKg = 12, mealsPerDay = 2, id = 'dog-1'): Dog {
    const birthday = new Date();
    birthday.setFullYear(birthday.getFullYear() - 3);
    return new Dog(
      id,
      'customer-1',
      '毛球',
      '00000000-0000-0000-0000-000000000000',
      null,
      birthday,
      DogGender.MALE,
      true,
      weightKg,
      5,
      ActivityLevel.NORMAL,
      LifeStageOverride.NONE,
      DogSizeCategory.MEDIUM,
      mealsPerDay,
      TreatInputMode.ESTIMATE_LEVEL,
      TreatLevel.NONE,
      null,
      null,
      null,
      null,
      0,
    );
  }

  function createRecipe(status: RecipeStatus = RecipeStatus.PUBLIC) {
    return {
      id: 'recipe-1',
      version: 1,
      name: '低脂鸡肉南瓜餐',
      status,
      energyDensityKcalPerKg: 1300,
      productionLossRate: 1.07,
      batchLaborHours: 2,
      seriesId: null,
      items: [],
    };
  }

  function buildHarness(options?: {
    dog?: Dog;
    recipe?: any;
    cycle15DiscountRate?: number;
    cycle30DiscountRate?: number;
    weightGoalPlanService?: any;
    existingOrder?: any;
  }) {
    const dog = options?.dog ?? createAdultDog();
    const recipe = options?.recipe ?? createRecipe();

    const dogRepository = {
      findById: jest.fn().mockResolvedValue(dog),
    };
    const recipeRepository = {
      findById: jest.fn().mockResolvedValue(recipe),
      findByIdAndVersion: jest.fn().mockResolvedValue(recipe),
    };
    const ingredientRepository = {
      findByIds: jest.fn().mockResolvedValue([]),
    };
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        laborHourlyRate: 30,
        minOrderWeightG: 1000,
        defaultBatchCapacityG: 5000,
        minPotWeightG: 2000,
        targetMargin: 0.4,
        overheadCostPerKg: 2,
        targetBatchUtilization: 0.8,
        supplementLossRate: 1.05,
        productionLossRate: 1.07,
        defaultProductLabelId: null,
        defaultIcePackId: null,
        defaultShippingTemplateId: null,
        packageExampleImageUrl: null,
        shippingCompanyLogoUrl: null,
        paymentTimeoutMinutes: 30,
        homeHeaderBgImageUrl: null,
        diySheetHeaderBgImageUrl: null,
        cycle15DiscountRate: options?.cycle15DiscountRate ?? 0.98,
        cycle30DiscountRate: options?.cycle30DiscountRate ?? 0.95,
      }),
    };

    const packagingResultMock = {
      cost: 5,
      weightG: 50,
      breakdown: {
        perPackConsumables: {
          vacuumBagName: '真空袋',
          vacuumBagSpec: '200g',
          labelName: '标签',
          labelSpec: '100',
          vacuumBagCostPerPack: 0.2,
          labelCostPerPack: 0.1,
          weightPerPack: 5,
        },
        shippingContainers: [],
      },
    };
    const packagingService = {
      calculatePackagingCost: jest.fn().mockResolvedValue(packagingResultMock),
      calculatePackagingCostForPlan: jest
        .fn()
        .mockResolvedValue(packagingResultMock),
    };

    const realPricingService = new PricingService(
      { findByIds: jest.fn().mockResolvedValue([]) } as any,
      packagingService as any,
    );

    const shippingService = {
      calculateShippingFeePreview: jest.fn().mockResolvedValue({
        amountShipping: 20,
        templateId: 'tpl-1',
      }),
    };

    let createdSnapshot: any = null;
    const pricingSnapshotRepository = {
      create: jest.fn().mockImplementation(async (data: any) => {
        createdSnapshot = {
          id: 'snap-created-1',
          ...data,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
          used: false,
          belongsToCustomer: (cid: string) => cid === data.customerId,
          canBeUsed: () => true,
        };
        return createdSnapshot;
      }),
      findById: jest.fn().mockImplementation(async () => createdSnapshot),
      markAsUsed: jest.fn(),
    };

    const orderRepository = {
      save: jest.fn().mockImplementation(async (order: any) => order),
      findById: jest.fn().mockResolvedValue(options?.existingOrder ?? null),
    };

    const prisma = {
      preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
      recipe: { findFirst: jest.fn().mockResolvedValue(null) },
      recipeSeries: { findUnique: jest.fn().mockResolvedValue(null) },
      recipeShareToken: { findFirst: jest.fn().mockResolvedValue(null) },
      dogBreed: { findUnique: jest.fn().mockResolvedValue(null) },
      orderStatusHistory: { create: jest.fn() },
    };

    const statusHistoryRepository = {
      append: jest.fn(),
    };

    const service = new OrderService(
      orderRepository as any,
      statusHistoryRepository as any,
      recipeRepository as any,
      ingredientRepository as any,
      dogRepository as any,
      realPricingService,
      globalConfigService as any,
      shippingService as any,
      { findById: jest.fn() } as any,
      pricingSnapshotRepository as any,
      prisma as any,
      undefined,
      undefined,
      undefined,
      undefined,
      options?.weightGoalPlanService,
    );

    return {
      service,
      dog,
      recipe,
      orderRepository,
      pricingSnapshotRepository,
      prisma,
    };
  }

  it('30天标准周期预览按包邮总价打折并生成防篡改快照且建单金额100%一致', async () => {
    const { service, dog, recipe, orderRepository } = buildHarness({
      cycle30DiscountRate: 0.9,
    });

    const dogCalc = calculateDogEnergy(dog, recipe.energyDensityKcalPerKg, null);
    const dailyIntakeG = calculateDailyIntakeG(
      dogCalc.finalFoodKcal,
      recipe.energyDensityKcalPerKg,
    );
    const packageSpecG = Math.max(30, Math.round(dailyIntakeG / dog.mealsPerDay));
    const packageCount = dog.mealsPerDay * 30;
    const quantityG = packageSpecG * packageCount;

    const preview = await service.previewPricing({
      customerId: 'customer-1',
      dogId: dog.id,
      type: OrderType.FRESH_FOOD,
      items: [
        {
          recipeId: recipe.id,
          quantityG,
          packageCount,
          packageSpecG,
          cycleDays: 30,
          dailyIntakeG,
        },
      ],
    });

    expect(preview.discountRate).toBe(0.9);
    expect(preview.discountTag).toBe('9折');
    expect(preview.originalAmountProduct).toBeGreaterThan(preview.amountProduct);
    expect(preview.originalAmountTotal).toBe(
      Math.round((preview.originalAmountProduct! + 20) * 100) / 100,
    );
    expect(preview.amountTotal).toBe(
      Math.round(preview.originalAmountTotal! * 0.9 * 100) / 100,
    );
    expect(preview.amountShipping).toBe(18);
    expect(preview.amountTotal).toBe(
      Math.round((preview.amountProduct + preview.amountShipping) * 100) / 100,
    );
    expect(preview.discountAmount).toBe(
      Math.round((preview.originalAmountTotal! - preview.amountTotal) * 100) /
        100,
    );

    await service.createOrderDraft({
      customerId: 'customer-1',
      type: OrderType.FRESH_FOOD,
      snapshotId: preview.snapshotId,
      targetProductionDate: new Date(Date.now() + 48 * 3600 * 1000),
    });

    const savedOrder = orderRepository.save.mock.calls[0][0];
    expect(savedOrder.amountProduct).toBe(preview.amountProduct);
    expect(savedOrder.amountShipping).toBe(preview.amountShipping);
    expect(savedOrder.amountTotal).toBe(preview.amountTotal);
    expect(savedOrder.pricingBreakdownSnapshot.discountRate).toBe(0.9);
    expect(savedOrder.pricingBreakdownSnapshot.originalProductPrice).toBe(
      preview.originalAmountProduct,
    );
    expect(savedOrder.pricingBreakdownSnapshot.discountAmount).toBe(
      preview.discountAmount,
    );
    expect(savedOrder.pricingBreakdownSnapshot.originalTotalPrice).toBe(
      preview.originalAmountTotal,
    );
  });

  it('自定义分装即使请求中伪造 cycleDays=30 也按 1.0 原价核算', async () => {
    const { service, dog, recipe } = buildHarness({
      cycle30DiscountRate: 0.85,
    });

    const preview = await service.previewPricing({
      customerId: 'customer-1',
      dogId: dog.id,
      type: OrderType.FRESH_FOOD,
      items: [
        {
          recipeId: recipe.id,
          packagePlan: [
            { packageSpecG: 100, packageCount: 6 },
            { packageSpecG: 200, packageCount: 2 },
          ],
          quantityG: 1000,
          packageCount: 8,
          packageSpecG: 100,
          cycleDays: 30,
          dailyIntakeG: 200,
        },
      ],
    });

    expect(preview.discountRate).toBe(1.0);
    expect(preview.discountAmount).toBe(0);
    expect(preview.amountProduct).toBe(preview.originalAmountProduct);
  });

  it('一次预览 7/15/30 天三档并支持超小型犬未满1000g一键补足方案', async () => {
    // 0.9kg 超小型犬：每日 1 餐，高能量密度食谱下每餐低于 30g（保底 30g/袋），30 天 = 900g 仍不足 1000g
    const tinyDog = createAdultDog(0.9, 1, 'dog-tiny');
    tinyDog.sizeClassOverride = DogSizeCategory.SMALL;
    const highEnergyRecipe = {
      ...createRecipe(),
      energyDensityKcalPerKg: 3500,
    };
    const { service } = buildHarness({ dog: tinyDog, recipe: highEnergyRecipe });

    const res = await service.previewStandardCycleTiers({
      customerId: 'customer-1',
      dogId: 'dog-tiny',
      recipeId: 'recipe-1',
    });

    expect(res.cycles).toHaveLength(3);
    expect(res.cycles.map((c) => c.totalGrams)).toEqual([210, 450, 900]);
    expect(res.cycles.every((c) => c.minOrderMet === false)).toBe(true);
    expect(res.boostPlan).not.toBeNull();
    expect(res.boostPlan!.packageSpecG).toBe(40);
    expect(res.boostPlan!.packageCount).toBe(25);
    expect(res.boostPlan!.totalGrams).toBe(1000);
    expect(res.boostPlan!.amountTotal).toBeGreaterThan(20);
  });

  it('未建档新客估价返回三档体型参考且不落库价格快照', async () => {
    const { service, pricingSnapshotRepository } = buildHarness();

    const estimate = await service.previewGuestEstimate({
      recipeId: 'recipe-1',
      sizeCategory: 'MEDIUM',
    });

    expect(pricingSnapshotRepository.create).not.toHaveBeenCalled();
    expect(estimate.activeSize).toBe('MEDIUM');
    expect(estimate.sizes.map((s) => s.sizeCategory)).toEqual([
      'SMALL',
      'MEDIUM',
      'LARGE',
    ]);
    const medium = estimate.sizes.find((s) => s.sizeCategory === 'MEDIUM')!;
    expect(medium.weightKg).toBe(12);
    expect(medium.mealsPerDay).toBe(2);
    expect(medium.cycles[1].days).toBe(15);
    expect(medium.cycles[1].discountTag).toBe('98折');
    expect(medium.cycles[2].days).toBe(30);
    expect(medium.cycles[2].discountTag).toBe('95折');
  });

  it('未发布食谱在无分享凭证时拒绝新客估价', async () => {
    const { service } = buildHarness({
      recipe: createRecipe(RecipeStatus.DRAFT),
    });

    await expect(
      service.previewGuestEstimate({ recipeId: 'recipe-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('撤回体重计划（useBaselineEnergy=true）时按原档案维持热量校验 15/30 天周期折扣（P1-2）', async () => {
    const dog = createAdultDog();
    const recipe = createRecipe();
    const dogCalc = calculateDogEnergy(dog, recipe.energyDensityKcalPerKg, null);
    const baselineDailyG = calculateDailyIntakeG(
      dogCalc.finalFoodKcal,
      recipe.energyDensityKcalPerKg,
    );
    const planDailyG = Math.round(baselineDailyG * 0.72);
    const weightGoalPlanService = {
      applyActivePlanOverride: jest.fn().mockResolvedValue({
        finalFoodKcal: Math.round(dogCalc.finalFoodKcal * 0.72),
        grossKcal: Math.round(dogCalc.finalFoodKcal * 0.72),
        source: 'PLAN',
        planKcal: Math.round(dogCalc.finalFoodKcal * 0.72),
        direction: 'LOSS',
        status: 'ACTIVE',
      }),
    };
    const { service } = buildHarness({
      dog,
      recipe,
      cycle15DiscountRate: 0.98,
      weightGoalPlanService,
    });

    const baselineSpecG = Math.max(30, Math.round(baselineDailyG / dog.mealsPerDay));
    const packageCount = dog.mealsPerDay * 15;

    // 未传 useBaselineEnergy 时仍按计划克重校验，克重不符会失去周期折扣
    const withoutBaseline = await service.previewPricing({
      customerId: 'customer-1',
      dogId: dog.id,
      type: OrderType.FRESH_FOOD,
      items: [
        {
          recipeId: recipe.id,
          quantityG: baselineSpecG * packageCount,
          packageCount,
          packageSpecG: baselineSpecG,
          cycleDays: 15,
          dailyIntakeG: baselineDailyG,
        },
      ],
    });
    expect(withoutBaseline.discountRate).toBe(1.0);
    expect(planDailyG).toBeLessThan(baselineDailyG);

    // 传入 useBaselineEnergy=true 时按原档案维持克重校验，恢复 15 天 98 折
    const withBaseline = await service.previewPricing({
      customerId: 'customer-1',
      dogId: dog.id,
      type: OrderType.FRESH_FOOD,
      useBaselineEnergy: true,
      items: [
        {
          recipeId: recipe.id,
          quantityG: baselineSpecG * packageCount,
          packageCount,
          packageSpecG: baselineSpecG,
          cycleDays: 15,
          dailyIntakeG: baselineDailyG,
        },
      ],
    });
    expect(withBaseline.discountRate).toBe(0.98);
    expect(withBaseline.discountTag).toBe('98折');
  });

  it('老客复购点「撤回上次」并携带本人 repurchaseOrderId 时，按上一单实际克重核算周期折扣并防越权（P1-2）', async () => {
    const dog = createAdultDog();
    const recipe = createRecipe();
    const prevDailyG = 640; // 与当前档案和体重计划都不同的上一单实际克重
    const prevSpecG = 320;
    const prevCount = 30; // 15天 × 2餐
    const existingOrder = {
      id: 'order-prev-1',
      customerId: 'customer-1',
      items: [
        {
          dogId: dog.id,
          recipeSnapshot: { id: recipe.id },
          dailyIntakeG: prevDailyG,
        },
      ],
    };
    const weightGoalPlanService = {
      applyActivePlanOverride: jest.fn().mockResolvedValue({
        finalFoodKcal: 530,
        grossKcal: 530,
        source: 'PLAN',
        planKcal: 530,
        direction: 'LOSS',
        status: 'ACTIVE',
      }),
    };
    const { service } = buildHarness({
      dog,
      recipe,
      cycle15DiscountRate: 0.98,
      weightGoalPlanService,
      existingOrder,
    });

    // 本人历史订单：按上一单克重享受 15 天 98 折
    const validRecall = await service.previewPricing({
      customerId: 'customer-1',
      dogId: dog.id,
      type: OrderType.FRESH_FOOD,
      useBaselineEnergy: true,
      repurchaseOrderId: 'order-prev-1',
      items: [
        {
          recipeId: recipe.id,
          quantityG: prevSpecG * prevCount,
          packageCount: prevCount,
          packageSpecG: prevSpecG,
          cycleDays: 15,
          dailyIntakeG: prevDailyG,
        },
      ],
    });
    expect(validRecall.discountRate).toBe(0.98);
    expect(validRecall.discountTag).toBe('98折');

    // 传入他人的订单 ID 时绝不采信对方克重
    const spoofedRecall = await service.previewPricing({
      customerId: 'other-customer',
      dogId: dog.id,
      type: OrderType.FRESH_FOOD,
      useBaselineEnergy: true,
      repurchaseOrderId: 'order-prev-1',
      items: [
        {
          recipeId: recipe.id,
          quantityG: prevSpecG * prevCount,
          packageCount: prevCount,
          packageSpecG: prevSpecG,
          cycleDays: 15,
          dailyIntakeG: prevDailyG,
        },
      ],
    });
    expect(spoofedRecall.discountRate).toBe(1.0);
  });
});
