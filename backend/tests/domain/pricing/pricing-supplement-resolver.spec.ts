import { PricingService } from '../../../src/domain/pricing/pricing.service';
import { Ingredient } from '../../../src/domain/ingredient';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../src/domain/ingredient/enums';

describe('PricingService supplement nutrition resolver integration', () => {
  const packagingService = {
    calculatePackagingCost: jest.fn().mockResolvedValue({
      cost: 0,
      weightG: 0,
      breakdown: {
        perPackConsumables: {
          vacuumBagName: '真空袋',
          vacuumBagSpec: '默认',
          labelName: '标签',
          labelSpec: '默认',
          vacuumBagCostPerPack: 0,
          labelCostPerPack: 0,
          weightPerPack: 0,
        },
        shippingContainers: [],
      },
    }),
  } as any;

  const ingredientRepo = {} as any;

  const service = new PricingService(ingredientRepo, packagingService);

  const baseGlobalConfig = {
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
    diySheetHeaderBgImageUrl: null,
  };

  it('uses nutrition_profile-derived supplement concentration before legacy active_nutrients fallback', async () => {
    const foodIngredient = new Ingredient(
      'food-1',
      '鸡胸肉',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      false,
      null,
      null,
      null,
      null,
      BaseUnit.G,
      '克',
      'kg',
      1000,
      20,
      20,
      null,
      null,
      null,
      null,
      null,
      {
        cfct_class: '禽肉类',
        edible_yield_rate: 1,
        main_nutrients_desc: '高蛋白',
      },
      null,
    );

    const supplementIngredient = new Ingredient(
      'supp-1',
      '维生素E-200',
      IngredientType.SUPPLEMENT,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      true,
      true,
      'NOW FOODS',
      '维生素E-200',
      '京东',
      null,
      BaseUnit.PCS,
      '粒',
      '瓶',
      100,
      50,
      50,
      null,
      null,
      null,
      null,
      null,
      {
        category_type: 'VITAMIN',
        add_timing: 'BEFORE_MEAL',
        production_loss_rate: 1,
        active_nutrients: {
          维生素E: { value: 100, unit: 'IU' },
        },
      },
      {
        meta: { rawBasisType: 'PER_SERVING' },
        macros: {},
        minerals: {},
        vitamins: {
          vitaminE: 200,
        },
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
    );

    const result = await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1,
        batchLaborHours: 0,
        items: [
          {
            id: 'recipe-item-food-1',
            ingredientId: foodIngredient.id,
            ingredient: foodIngredient,
            ratioPercent: 100,
          },
          {
            id: 'recipe-item-supp-1',
            ingredientId: supplementIngredient.id,
            ingredient: supplementIngredient,
            nutrientTargetKey: '维生素E',
            nutrientTargetValue: 1000,
            supplementTargets: [
              {
                fieldPath: 'vitamins.vitaminE',
                label: '维生素E',
                targetValuePerKg: 1000,
                unit: 'IU',
              },
            ],
          },
        ],
      },
      dailyG: 1000,
      days: 1,
      globalConfig: {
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
      },
      singlePackSpecG: 500,
    });

    const supplementDetail = result.ingredientDetails?.find(
      (item) => item.type === 'SUPPLEMENT',
    );

    expect(supplementDetail?.amount).toBeCloseTo(5, 6);
    expect(supplementDetail?.recipeItemId).toBe('recipe-item-supp-1');
    expect(supplementDetail?.unit).toBe('粒');
    expect(supplementDetail?.displayUnit).toBe('粒');
    expect(supplementDetail?.calculation).toContain('理论用量5.000粒');
    expect(supplementDetail?.calculation).toContain('200IU');
  });

  it('falls back to recipe proportion when a supplement has no nutrition target', async () => {
    const foodIngredient = new Ingredient(
      'food-1',
      '鸡胸肉',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      false,
      null,
      null,
      null,
      null,
      BaseUnit.G,
      '克',
      'kg',
      1000,
      20,
      20,
      null,
      null,
      null,
      null,
      null,
      {
        cfct_class: '禽肉类',
        edible_yield_rate: 1,
        main_nutrients_desc: '高蛋白',
      },
      null,
    );

    const psylliumIngredient = new Ingredient(
      'supp-psyllium',
      '洋车前子壳粉',
      IngredientType.SUPPLEMENT,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      true,
      true,
      'NOW FOODS',
      '340g/瓶',
      '京东',
      null,
      BaseUnit.G,
      'g',
      '瓶',
      340,
      68,
      68,
      null,
      null,
      null,
      null,
      null,
      {
        category_type: 'FUNCTIONAL',
        add_timing: 'AFTER_COOKING',
        production_loss_rate: 1.1,
      },
      {
        meta: { rawBasisType: 'PER_1_G' },
        macros: { fiber: 0.85 },
        minerals: {},
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
    );

    const result = await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1,
        batchLaborHours: 0,
        items: [
          {
            id: 'recipe-item-food-1',
            ingredientId: foodIngredient.id,
            ingredient: foodIngredient,
            ratioPercent: 100,
            exampleWeight: 100,
          },
          {
            id: 'recipe-item-supp-psyllium',
            ingredientId: psylliumIngredient.id,
            ingredient: psylliumIngredient,
            exampleWeight: 1,
            supplementTargets: [],
          },
        ],
      },
      dailyG: 1000,
      days: 1,
      globalConfig: baseGlobalConfig,
      singlePackSpecG: 500,
    });

    const supplementDetail = result.ingredientDetails?.find(
      (item) => item.type === 'SUPPLEMENT',
    );

    expect(supplementDetail).toEqual(
      expect.objectContaining({
        recipeItemId: 'recipe-item-supp-psyllium',
        amount: 10,
        netAmount: 10,
        purchaseAmount: 11,
        supplementBasis: 'RAW_INPUT',
        unit: 'g',
        displayUnit: 'g',
        supplementTargets: [],
      }),
    );
    expect(supplementDetail?.calculation).toContain('按配方比例1.000%');
  });

  it('copies procurement sku id/name into food ingredient cost details', async () => {
    const foodIngredient = new Ingredient(
      'food-1',
      '鸡胸肉',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      false,
      '批发品牌',
      '10kg/箱',
      '普通渠道',
      null,
      BaseUnit.G,
      '克',
      'kg',
      1000,
      42,
      42,
      null,
      null,
      null,
      null,
      null,
      {
        edible_yield_rate: 1,
        procurement_sku_id: 'sku-wholesale',
        procurement_sku_name: '批发鸡胸肉',
        procurement_sku_source_plan: 'WHOLESALE',
        procurement_sku_source_tier: 'WHOLESALE',
        procurement_sku_fallback_level: 0,
      },
      null,
    );

    const result = await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1,
        batchLaborHours: 0,
        items: [
          {
            id: 'recipe-item-food-1',
            ingredientId: foodIngredient.id,
            ingredient: foodIngredient,
            ratioPercent: 100,
          },
        ],
      },
      dailyG: 1000,
      days: 1,
      globalConfig: {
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
      },
      singlePackSpecG: 500,
    });

    const foodDetail = result.ingredientDetails?.find(
      (item) => item.type === 'FOOD',
    );

    expect(foodDetail).toEqual(
      expect.objectContaining({
        procurementSkuId: 'sku-wholesale',
        procurementSkuName: '批发鸡胸肉',
      }),
    );
  });

  it('uses maximum required amount for multi-target supplements', async () => {
    const foodIngredient = new Ingredient(
      'food-1',
      '鸡胸肉',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      false,
      null,
      null,
      null,
      null,
      BaseUnit.G,
      '克',
      'kg',
      1000,
      20,
      20,
      null,
      null,
      null,
      null,
      null,
      {
        cfct_class: '禽肉类',
        edible_yield_rate: 1,
        main_nutrients_desc: '高蛋白',
      },
      null,
    );

    const fishOilIngredient = new Ingredient(
      'supp-fish-oil',
      '鱼油胶囊',
      IngredientType.SUPPLEMENT,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      true,
      true,
      'NOW FOODS',
      '鱼油胶囊',
      '京东',
      null,
      BaseUnit.PCS,
      '粒',
      '瓶',
      100,
      50,
      50,
      null,
      null,
      null,
      null,
      null,
      {
        category_type: 'FATTY_ACID',
        add_timing: 'BEFORE_MEAL',
        production_loss_rate: 1,
      },
      {
        meta: { rawBasisType: 'PER_SERVING' },
        macros: {},
        minerals: {},
        vitamins: {},
        fattyAcids: {
          epa: 180,
          dha: 120,
        },
        aminoAcids: {},
        customItems: [],
      } as any,
    );

    const result = await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1,
        batchLaborHours: 0,
        items: [
          {
            id: 'recipe-item-food-1',
            ingredientId: foodIngredient.id,
            ingredient: foodIngredient,
            ratioPercent: 100,
          },
          {
            id: 'recipe-item-supp-1',
            ingredientId: fishOilIngredient.id,
            ingredient: fishOilIngredient,
            supplementTargets: [
              {
                fieldPath: 'fattyAcids.epa',
                label: 'EPA',
                targetValuePerKg: 360,
                unit: 'mg',
              },
              {
                fieldPath: 'fattyAcids.dha',
                label: 'DHA',
                targetValuePerKg: 360,
                unit: 'mg',
              },
            ],
          },
        ],
      },
      dailyG: 1000,
      days: 1,
      globalConfig: {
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
      },
      singlePackSpecG: 500,
    });

    const supplementDetail = result.ingredientDetails?.find(
      (item) => item.type === 'SUPPLEMENT',
    );

    expect(supplementDetail?.amount).toBeCloseTo(3, 6);
    expect(supplementDetail?.displayUnit).toBe('粒');
    expect(supplementDetail?.calculation).toContain('DHA');
  });

  it('prices supplement cost on raw input weight and reserves supplement loss in purchaseAmount (2026-12-24)', async () => {
    const foodIngredient = new Ingredient(
      'food-1',
      '鸡胸肉',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      false,
      null,
      null,
      null,
      null,
      BaseUnit.G,
      '克',
      'kg',
      1000,
      20,
      20,
      null,
      null,
      null,
      null,
      null,
      { edible_yield_rate: 1 },
      null,
    );

    const calciumIngredient = new Ingredient(
      'supp-ca',
      '碳酸钙粉',
      IngredientType.SUPPLEMENT,
      IngredientProcurementStrategy.SAFETY_STOCK,
      true,
      true,
      'NOW',
      '340g/瓶',
      '京东',
      null,
      BaseUnit.G,
      'g',
      '瓶',
      100,
      10, // 0.1 元/g
      10,
      null,
      null,
      null,
      null,
      null,
      {
        category_type: 'MINERAL',
        add_timing: 'AFTER_COOKING',
        production_loss_rate: 1.02,
      },
      {
        meta: { rawBasisType: 'PER_1_G' },
        macros: {},
        minerals: { calcium: 400 },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
    );

    const result = await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1.05,
        batchLaborHours: 0,
        items: [
          {
            id: 'recipe-item-food-1',
            ingredientId: foodIngredient.id,
            ingredient: foodIngredient,
            ratioPercent: 100,
          },
          {
            id: 'recipe-item-supp-ca',
            ingredientId: calciumIngredient.id,
            ingredient: calciumIngredient,
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                targetValuePerKg: 1200, // 3 g/kg
                unit: 'mg',
              },
            ],
          },
        ],
      },
      dailyG: 1000,
      days: 1,
      globalConfig: { ...baseGlobalConfig, supplementLossRate: 1.02 },
      singlePackSpecG: 500,
    });

    const supplementDetail = result.ingredientDetails?.find(
      (item) => item.type === 'SUPPLEMENT',
    );
    // 生料下锅总重 = 1000g × 1.05 = 1050g → 车间投料 = 1.05 × 3 = 3.15g
    // 采购备货（含 1.02 补剂损耗余量） = 3.15 × 1.02 = 3.213g
    // 报价补剂成本 = 3.15 × 0.1 = 0.315 元
    expect(supplementDetail?.amount).toBeCloseTo(3.15, 6);
    expect(supplementDetail?.netAmount).toBeCloseTo(3.15, 6);
    expect(supplementDetail?.purchaseAmount).toBeCloseTo(3.213, 6);
    expect(supplementDetail?.supplementBasis).toBe('RAW_INPUT');
    expect(supplementDetail?.cost).toBeCloseTo(0.315, 6);
  });

  it('displays unit as g when PER_SERVING supplement is tracked in grams', async () => {
    const foodIngredient = new Ingredient(
      'food-1',
      '鸡胸肉',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      false,
      null,
      null,
      null,
      null,
      BaseUnit.G,
      '克',
      'kg',
      1000,
      20,
      20,
      null,
      null,
      null,
      null,
      null,
      { edible_yield_rate: 1 },
      null,
    );
    const scoopPowder = new Ingredient(
      'supp-scoop',
      '按勺标示的钙粉',
      IngredientType.SUPPLEMENT,
      IngredientProcurementStrategy.SAFETY_STOCK,
      true,
      true,
      'NOW',
      '200g/罐',
      '京东',
      null,
      BaseUnit.G,
      '勺',
      '罐',
      200,
      40,
      40,
      null,
      null,
      null,
      null,
      null,
      { category_type: 'MINERAL', production_loss_rate: 1.02 },
      {
        meta: { rawBasisType: 'PER_SERVING', servingWeightG: 5 },
        macros: {},
        minerals: { calcium: 500 }, // 100 mg/g
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
    );

    const result = await service.calculateOrderPrice({
      dog: { mealsPerDay: 2 },
      recipe: {
        id: 'recipe-1',
        productionLossRate: 1.05,
        batchLaborHours: 0,
        items: [
          {
            id: 'recipe-item-food-1',
            ingredientId: foodIngredient.id,
            ingredient: foodIngredient,
            ratioPercent: 100,
          },
          {
            id: 'recipe-item-supp-scoop',
            ingredientId: scoopPowder.id,
            ingredient: scoopPowder,
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                targetValuePerKg: 1000,
                unit: 'mg',
              },
            ],
          },
        ],
      },
      dailyG: 1000,
      days: 1,
      globalConfig: baseGlobalConfig,
      singlePackSpecG: 500,
    });

    const supplementDetail = result.ingredientDetails?.find(
      (item) => item.type === 'SUPPLEMENT',
    );
    expect(supplementDetail?.amount).toBeCloseTo(10.5, 6);
    expect(supplementDetail?.unit).toBe('g');
    expect(supplementDetail?.displayUnit).toBe('g');
  });
});
