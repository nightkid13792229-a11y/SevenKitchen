import { PricingService } from '../../../src/domain/pricing/pricing.service';

describe('PricingService package plan validation', () => {
  const globalConfig = {
    laborHourlyRate: 0,
    minOrderWeightG: 1,
    defaultBatchCapacityG: 1000,
    minPotWeightG: 0,
    targetMargin: 0,
    overheadCostPerKg: 0,
    targetBatchUtilization: 1,
    supplementLossRate: 1,
    defaultProductLabelId: null,
    defaultIcePackId: null,
    defaultShippingTemplateId: null,
    packageExampleImageUrl: null,
    shippingCompanyLogoUrl: null,
    paymentTimeoutMinutes: 30,
    homeHeaderBgImageUrl: null,
  };

  it('rejects totalNetFoodWeightG that differs from packagePlan total weight', async () => {
    const packagingService = {
      calculatePackagingCostForPlan: jest.fn(),
      calculatePackagingCost: jest.fn(),
    };
    const service = new PricingService({} as any, packagingService as any);

    await expect(
      service.calculateOrderPrice({
        dog: { mealsPerDay: 2 },
        recipe: {
          id: 'recipe-1',
          productionLossRate: 1,
          batchLaborHours: 0,
          items: [],
        },
        totalNetFoodWeightG: 1200,
        packagePlan: [
          { packageSpecG: 100, packageCount: 2 },
          { packageSpecG: 200, packageCount: 3 },
        ],
        globalConfig,
      }),
    ).rejects.toThrow('packagePlan total weight');

    expect(
      packagingService.calculatePackagingCostForPlan,
    ).not.toHaveBeenCalled();
    expect(packagingService.calculatePackagingCost).not.toHaveBeenCalled();
  });

  it('uses explicit legacy totalPacks for packaging when no packagePlan is supplied', async () => {
    const packagingService = {
      calculatePackagingCostForPlan: jest.fn(),
      calculatePackagingCost: jest.fn().mockResolvedValue({
        cost: 14,
        weightG: 40,
        breakdown: {
          perPackConsumables: {
            vacuumBagName: 'Small vacuum bag',
            vacuumBagSpec: '300g',
            labelName: 'Product label',
            labelSpec: 'standard',
            vacuumBagCostPerPack: 2,
            labelCostPerPack: 1,
            weightPerPack: 10,
          },
          shippingContainers: [],
        },
      }),
    };
    const service = new PricingService({} as any, packagingService as any);

    await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1,
        batchLaborHours: 0,
        items: [],
      },
      dailyG: 100,
      days: 10,
      totalNetFoodWeightG: 1000,
      totalPacks: 4,
      singlePackSpecG: 300,
      globalConfig,
    });

    expect(
      packagingService.calculatePackagingCostForPlan,
    ).not.toHaveBeenCalled();
    expect(packagingService.calculatePackagingCost).toHaveBeenCalledWith(
      4,
      300,
      1000,
      null,
      expect.objectContaining({ mode: 'FRESH' }),
    );
  });

  it('enforces minOrderWeightG by default but skips it for DIY sheet preview when skipMinOrderWeightCheck is true', async () => {
    const packagingService = {
      calculatePackagingCostForPlan: jest.fn().mockResolvedValue({
        cost: 10,
        weightG: 30,
        breakdown: {
          perPackConsumables: {
            vacuumBagName: 'Small vacuum bag',
            vacuumBagSpec: '100g',
            labelName: 'Product label',
            labelSpec: 'standard',
            vacuumBagCostPerPack: 1,
            labelCostPerPack: 0.5,
            weightPerPack: 5,
          },
          shippingContainers: [],
        },
      }),
      calculatePackagingCost: jest.fn(),
    };
    const service = new PricingService({} as any, packagingService as any);
    const configWithMin1000 = {
      ...globalConfig,
      minOrderWeightG: 1000,
      diySheetHeaderBgImageUrl: null,
    };

    // 成品下单默认仍严格拦截不足 1000g
    await expect(
      service.calculateOrderPrice({
        dog: { mealsPerDay: 2 },
        recipe: {
          id: 'recipe-1',
          productionLossRate: 1,
          batchLaborHours: 0,
          items: [],
        },
        totalNetFoodWeightG: 700,
        packagePlan: [{ packageSpecG: 100, packageCount: 7 }],
        globalConfig: configWithMin1000,
      }),
    ).rejects.toThrow('订单净重不足 1000g');

    // DIY 制作单放行不足 1000g
    const diyResult = await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1,
        batchLaborHours: 0,
        items: [],
      },
      totalNetFoodWeightG: 700,
      packagePlan: [{ packageSpecG: 100, packageCount: 7 }],
      globalConfig: configWithMin1000,
      skipMinOrderWeightCheck: true,
    });
    expect(diyResult).toBeDefined();

    // 即便豁免起订量，净重 <= 0 仍必须拦截
    await expect(
      service.calculateOrderPrice({
        dog: { mealsPerDay: 2 },
        recipe: {
          id: 'recipe-1',
          productionLossRate: 1,
          batchLaborHours: 0,
          items: [],
        },
        dailyG: 0,
        days: 7,
        totalNetFoodWeightG: 0,
        globalConfig: configWithMin1000,
        skipMinOrderWeightCheck: true,
      }),
    ).rejects.toThrow('制作净重必须大于 0g');
  });
});
