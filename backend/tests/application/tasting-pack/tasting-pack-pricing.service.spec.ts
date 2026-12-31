import { TastingPackPricingService } from '../../../src/application/tasting-pack/tasting-pack-pricing.service';
import { PriceRoundingMode } from '../../../src/domain/pricing/price-rounding';

describe('TastingPackPricingService · 含邮费包邮一口价（方式 A）', () => {
  function buildService(overrides?: {
    totalProductCost?: number;
    singleSetShipping?: number;
    targetMargin?: number;
    roundingMode?: PriceRoundingMode;
  }) {
    const totalProductCost = overrides?.totalProductCost ?? 55.74;
    const singleSetShipping = overrides?.singleSetShipping ?? 32.78;
    const targetMargin = overrides?.targetMargin ?? 0.25;
    const roundingMode = overrides?.roundingMode ?? PriceRoundingMode.CEIL_TO_1;

    const pricingService = {
      calculateTastingPackPrice: jest.fn().mockResolvedValue({
        costIngredients: 34.35,
        costPackaging: 6.16,
        costLabor: 13.13,
        costOverhead: 2.1,
        totalProductCost,
        productPrice: totalProductCost / (1 - targetMargin),
        totalNetFoodWeightG: 1000,
        weightPackagingG: 752,
        totalPacks: 10,
        perRecipe: [
          {
            recipeId: 'r1',
            recipeName: '测试食谱',
            packageCount: 2,
            packageSpecG: 100,
            totalNetFoodWeightG: 200,
            costIngredients: 6.87,
          },
        ],
      }),
    };
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({}),
    };
    const tastingPackConfigService = {
      getConfig: jest.fn().mockResolvedValue({
        enabled: true,
        targetMargin,
        priceRoundingMode: roundingMode,
        dailyCutoffTime: '18:00',
        autoProduceBags: 40,
        shelfLifeMonths: 6,
      }),
    };
    const shippingService = {
      calculateShippingFeePreview: jest.fn().mockResolvedValue({
        amountShipping: singleSetShipping,
      }),
    };
    const prisma = {
      preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const recipeRepository = {
      findLatestPublicById: jest.fn().mockResolvedValue({
        id: 'r1',
        recipeId: 'r1',
        name: '测试食谱',
        items: [],
      }),
    };
    const ingredientRepository = {
      findByIds: jest.fn().mockResolvedValue([]),
    };

    const service = new TastingPackPricingService(
      pricingService as any,
      globalConfigService as any,
      tastingPackConfigService as any,
      shippingService as any,
      prisma as any,
      recipeRepository as any,
      ingredientRepository as any,
    );

    return { service, shippingService };
  }

  it('方式 A：单套包邮价 = ceil(商品成本 / (1 - 25%) + 1套参考运费)，对外 amountShipping 恒为 0', async () => {
    const { service, shippingService } = buildService();
    const quote = await service.quote({
      specs: [{ recipeId: 'r1', packageCount: 2, packageSpecG: 100 }],
      sets: 1,
    });

    // 按 1 套总重 1752g 计算内含运费
    expect(shippingService.calculateShippingFeePreview).toHaveBeenCalledWith({
      totalWeightG: 1752,
      shippingTemplateId: null,
    });
    expect(quote.unitCost).toBe(55.74);
    expect(quote.unitShippingCost).toBe(32.78);
    // 55.74 / 0.75 + 32.78 = 74.32 + 32.78 = 107.1 -> ceil = 108
    expect(quote.rawUnitPrice).toBe(107.1);
    expect(quote.unitPrice).toBe(108);
    expect(quote.unitProfit).toBe(19.48);
    expect(quote.actualMarginRate).toBeCloseTo(19.48 / (108 - 32.78), 3);
    expect(quote.amountProduct).toBe(108);
    expect(quote.amountShipping).toBe(0);
    expect(quote.amountTotal).toBe(108);
  });

  it('多套购买（2 套 / 3 套）：实付为 单套包邮价 × 套数，且 amountShipping 仍为 0', async () => {
    const { service } = buildService();
    const q2 = await service.quote({
      specs: [{ recipeId: 'r1', packageCount: 2, packageSpecG: 100 }],
      sets: 2,
    });
    const q3 = await service.quote({
      specs: [{ recipeId: 'r1', packageCount: 2, packageSpecG: 100 }],
      sets: 3,
    });

    expect(q2.amountProduct).toBe(216);
    expect(q2.amountShipping).toBe(0);
    expect(q2.amountTotal).toBe(216);
    expect(q3.amountProduct).toBe(324);
    expect(q3.amountShipping).toBe(0);
    expect(q3.amountTotal).toBe(324);
  });

  it('手动定价覆盖时，毛利扣除商品成本与内含运费，amountShipping 仍为 0', async () => {
    const { service } = buildService();
    const quote = await service.quote({
      specs: [{ recipeId: 'r1', packageCount: 2, packageSpecG: 100 }],
      sets: 1,
      manualUnitPrice: 99,
    });

    expect(quote.isManualPrice).toBe(true);
    expect(quote.unitPrice).toBe(99);
    expect(quote.unitProfit).toBe(10.48);
    expect(quote.amountProduct).toBe(99);
    expect(quote.amountShipping).toBe(0);
    expect(quote.amountTotal).toBe(99);
  });
});
