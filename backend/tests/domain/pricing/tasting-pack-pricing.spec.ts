/**
 * 试吃装目标利润率定价测试
 *
 * 关键要证明的四件事：
 * 1. 多道菜的成本是加法关系（原料逐菜相加），人工按各道菜自己的 batchLaborHours 分摊
 * 2. 包材只算一次（整套合并计算冷链箱与冰袋）
 * 3. 售价严格遵循「试吃装目标利润率」公式：productPrice = totalProductCost / (1 - targetMargin)
 * 4. 向上取整后正确计算 unitProfit 与 actualMarginRate，且不产出 listPrice / tastingMultiplier
 */
import {
  PricingService,
  type GlobalConfig,
  type TastingPackRecipeInput,
} from '../../../src/domain/pricing/pricing.service';
import { TastingPackPricingService } from '../../../src/application/tasting-pack/tasting-pack-pricing.service';
import { PriceRoundingMode } from '../../../src/domain/pricing/price-rounding';
import { Ingredient } from '../../../src/domain/ingredient/ingredient.entity';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../src/domain/ingredient/enums';

const globalConfig: GlobalConfig = {
  laborHourlyRate: 30,
  minOrderWeightG: 1000,
  defaultBatchCapacityG: 5000,
  minPotWeightG: 2000,
  targetMargin: 0.4,
  overheadCostPerKg: 2,
  targetBatchUtilization: 0.8,
  supplementLossRate: 1.05,
  defaultProductLabelId: null,
  defaultIcePackId: null,
  defaultShippingTemplateId: null,
  packageExampleImageUrl: null,
  shippingCompanyLogoUrl: null,
  paymentTimeoutMinutes: 30,
  homeHeaderBgImageUrl: null,
  diySheetBgImageUrl: null as any,
};

function buildFoodIngredient(id: string, name: string, pricePerKg: number) {
  return new Ingredient(
    id,
    name,
    IngredientType.FOOD,
    IngredientProcurementStrategy.DAILY_PURCHASE,
    false,
    false,
    null,
    null,
    null,
    null,
    BaseUnit.G,
    'g',
    'kg',
    1000,
    pricePerKg,
    null,
    null,
    null,
    null,
    null,
    null,
    { edible_yield_rate: 1 } as any,
    null,
  );
}

function buildPackagingServiceMock(cost = 5, weightG = 20) {
  return {
    calculatePackagingCostForPlan: jest.fn().mockResolvedValue({
      cost,
      weightG,
      breakdown: {
        perPackConsumables: {
          vacuumBagName: '真空袋',
          vacuumBagSpec: '12x17cm',
          labelName: '产品标签',
          labelSpec: 'standard',
          vacuumBagCostPerPack: 0.4,
          labelCostPerPack: 0.3,
          vacuumBagTotalCost: 0.8,
          labelTotalCost: 0.6,
          totalCost: 1.4,
          weightPerPack: 2,
          vacuumBagsCount: 2,
          labelsCount: 2,
        },
        shippingContainers: [
          {
            boxName: '1号泡沫箱',
            boxSpec: '1号',
            thermalBagName: '铝箔保温袋',
            thermalBagSpec: '适配1号',
            icePacks: 3,
            cost: 3.6,
            weight: 600,
          },
        ],
      },
    }),
    calculatePackagingCost: jest.fn(),
  };
}

function buildTwoRecipes(): TastingPackRecipeInput[] {
  return [
    {
      recipe: {
        id: 'recipe-a',
        name: '菜A',
        productionLossRate: 1,
        batchLaborHours: 2,
        items: [
          {
            id: 'ri-a',
            ingredientId: 'ing-a',
            ingredient: buildFoodIngredient('ing-a', '鸡胸肉', 30),
            ratioPercent: 100,
          },
        ],
      },
      packageCount: 1,
      packageSpecG: 100,
    },
    {
      recipe: {
        id: 'recipe-b',
        name: '菜B',
        productionLossRate: 1,
        batchLaborHours: 4,
        items: [
          {
            id: 'ri-b',
            ingredientId: 'ing-b',
            ingredient: buildFoodIngredient('ing-b', '牛腩', 60),
            ratioPercent: 100,
          },
        ],
      },
      packageCount: 1,
      packageSpecG: 100,
    },
  ];
}

describe('PricingService.calculateTastingPackPrice (目标利润率)', () => {
  it('totalProductCost = 51、targetMargin = 0.25 时 productPrice = 68（51 / 0.75）', async () => {
    // 构造精确总成本 = 51：原料(3+6=9) + 人工(1.5+3=4.5) + 间接(0.4) + 包材(37.1) = 51
    const packagingService = buildPackagingServiceMock(37.1, 20);
    const service = new PricingService({} as any, packagingService as any);

    const result = await service.calculateTastingPackPrice({
      recipes: buildTwoRecipes(),
      targetMargin: 0.25,
      globalConfig,
    });

    expect(result.totalNetFoodWeightG).toBe(200);
    expect(result.totalPacks).toBe(2);
    expect(result.totalProductCost).toBeCloseTo(51, 6);
    expect(result.productPrice).toBeCloseTo(68, 6);
    expect((result as any).listPrice).toBeUndefined();
    expect(packagingService.calculatePackagingCostForPlan).toHaveBeenCalledTimes(
      1,
    );
    expect(
      packagingService.calculatePackagingCostForPlan,
    ).toHaveBeenCalledWith(
      [{ packageSpecG: 100, packageCount: 2 }],
      200,
      null,
      expect.objectContaining({
        mode: 'TASTING',
        tastingRecipeCount: 2,
      }),
    );
  });

  it('targetMargin = 0 时 productPrice 等于成本 51', async () => {
    const packagingService = buildPackagingServiceMock(37.1, 20);
    const service = new PricingService({} as any, packagingService as any);

    const result = await service.calculateTastingPackPrice({
      recipes: buildTwoRecipes(),
      targetMargin: 0,
      globalConfig,
    });

    expect(result.totalProductCost).toBeCloseTo(51, 6);
    expect(result.productPrice).toBeCloseTo(51, 6);
  });

  it('空组合与非法目标利润率必须报错', async () => {
    const service = new PricingService(
      {} as any,
      buildPackagingServiceMock() as any,
    );

    await expect(
      service.calculateTastingPackPrice({
        recipes: [],
        targetMargin: 0.25,
        globalConfig,
      }),
    ).rejects.toThrow('至少需要一道菜');

    await expect(
      service.calculateTastingPackPrice({
        recipes: buildTwoRecipes(),
        targetMargin: -0.01,
        globalConfig,
      }),
    ).rejects.toThrow('目标利润率');

    await expect(
      service.calculateTastingPackPrice({
        recipes: buildTwoRecipes(),
        targetMargin: 1,
        globalConfig,
      }),
    ).rejects.toThrow('目标利润率');
  });
});

describe('TastingPackPricingService.quote (目标利润率取整与毛利验算 · 包邮一口价方式A)', () => {
  it('totalProductCost=50.4、targetMargin=0.25、shipping=18、CEIL_TO_1 时 unitPrice=86、unitProfit=17.6、actualMarginRate≈0.2588、amountShipping=0', async () => {
    const pricingServiceMock = {
      calculateTastingPackPrice: jest.fn().mockResolvedValue({
        costIngredients: 28.4,
        costPackaging: 12,
        costLabor: 8,
        costOverhead: 2,
        totalProductCost: 50.4,
        productPrice: 67.2,
        totalNetFoodWeightG: 500,
        rawInputWeightKg: 0.6,
        totalPacks: 5,
        ingredientDetails: [],
        packagingDetails: undefined,
        weightPackagingG: 400,
        perRecipe: [
          {
            recipeId: 'r-1',
            recipeName: '食谱A',
            totalNetFoodWeightG: 100,
            costIngredients: 5.68,
            rawInputWeightKg: 0.12,
            packageCount: 1,
            packageSpecG: 100,
          },
        ],
      }),
    };
    const globalConfigServiceMock = {
      getGlobalConfig: jest.fn().mockResolvedValue(globalConfig),
    };
    const tastingPackConfigServiceMock = {
      getConfig: jest.fn().mockResolvedValue({
        enabled: true,
        targetMargin: 0.25,
        priceRoundingMode: PriceRoundingMode.CEIL_TO_1,
        dailyCutoffTime: '18:00',
        autoProduceBags: 40,
        shelfLifeMonths: 6,
        updatedAt: null,
      }),
    };
    const shippingServiceMock = {
      calculateShippingFeePreview: jest.fn().mockResolvedValue({
        amountShipping: 18,
      }),
    };
    const recipeRepoMock = {
      findLatestPublicById: jest.fn().mockResolvedValue({
        id: 'r-1',
        name: '食谱A',
        productionLossRate: 1.1,
        batchLaborHours: 2,
        items: [],
      }),
    };
    const ingredientRepoMock = {
      findByIds: jest.fn().mockResolvedValue([]),
    };

    const service = new TastingPackPricingService(
      pricingServiceMock as any,
      globalConfigServiceMock as any,
      tastingPackConfigServiceMock as any,
      shippingServiceMock as any,
      { preparationMethod: { findMany: jest.fn().mockResolvedValue([]) } } as any,
      recipeRepoMock as any,
      ingredientRepoMock as any,
    );

    const quote = await service.quote({
      specs: [{ recipeId: 'r-1', packageCount: 1, packageSpecG: 100 }],
      sets: 1,
    });

    expect(quote.unitCost).toBe(50.4);
    expect(quote.unitShippingCost).toBe(18);
    expect(quote.rawUnitPrice).toBeCloseTo(85.2, 2);
    expect(quote.unitPrice).toBe(86);
    expect(quote.unitProfit).toBe(17.6);
    expect(quote.actualMarginRate).toBeCloseTo(0.2588, 4);
    expect(quote.targetMargin).toBe(0.25);
    expect(quote.priceRoundingMode).toBe(PriceRoundingMode.CEIL_TO_1);
    expect(quote.amountProduct).toBe(86);
    expect(quote.amountShipping).toBe(0);
    expect(quote.amountTotal).toBe(86);
    expect((quote as any).unitListPrice).toBeUndefined();
    expect((quote as any).costBasis).toBeUndefined();
  });

  it('运费模板计算失败时必须抛错阻断报价，禁止按 0 元运费裸卖', async () => {
    const service = new TastingPackPricingService(
      {
        calculateTastingPackPrice: jest.fn().mockResolvedValue({
          costIngredients: 28.4,
          costPackaging: 12,
          costLabor: 8,
          costOverhead: 2,
          totalProductCost: 50.4,
          productPrice: 67.2,
          totalNetFoodWeightG: 500,
          rawInputWeightKg: 0.6,
          totalPacks: 5,
          ingredientDetails: [],
          weightPackagingG: 400,
          perRecipe: [],
        }),
      } as any,
      { getGlobalConfig: jest.fn().mockResolvedValue(globalConfig) } as any,
      {
        getConfig: jest.fn().mockResolvedValue({
          enabled: true,
          targetMargin: 0.25,
          priceRoundingMode: PriceRoundingMode.CEIL_TO_1,
          dailyCutoffTime: '18:00',
          autoProduceBags: 40,
          shelfLifeMonths: 6,
          updatedAt: null,
        }),
      } as any,
      {
        calculateShippingFeePreview: jest
          .fn()
          .mockRejectedValue(new Error('运费模板缺失')),
      } as any,
      { preparationMethod: { findMany: jest.fn().mockResolvedValue([]) } } as any,
      {
        findLatestPublicById: jest.fn().mockResolvedValue({
          id: 'r-1',
          name: '食谱A',
          productionLossRate: 1.1,
          batchLaborHours: 2,
          items: [],
        }),
      } as any,
      { findByIds: jest.fn().mockResolvedValue([]) } as any,
    );

    await expect(
      service.quote({
        specs: [{ recipeId: 'r-1', packageCount: 2, packageSpecG: 100 }],
        sets: 1,
      }),
    ).rejects.toThrow('冷链运费模板计算失败');
  });
});
