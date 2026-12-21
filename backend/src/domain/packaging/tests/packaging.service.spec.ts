import { Ingredient } from '../../ingredient';
import { IngredientType } from '../../ingredient/enums';
import {
  DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
  ICE_PACK_INGREDIENT_ID,
  PackagingService,
} from '../packaging.service';
import { createDefaultPackagingDeductionConfig } from '../../../application/config/packaging-deduction-config';

function makePackagingIngredient(params: {
  id: string;
  name: string;
  productModel?: string;
  maxCapacityG?: number;
  weightG?: number;
  unitCost?: number;
}): Ingredient {
  return {
    id: params.id,
    name: params.name,
    type: IngredientType.PACKAGING,
    productModel: params.productModel,
    maxCapacityG: params.maxCapacityG,
    weightG: params.weightG ?? 10,
    getUnitCost: () => params.unitCost ?? 1,
  } as unknown as Ingredient;
}

describe('PackagingService.calculateShippingContainers', () => {
  const icePack = makePackagingIngredient({
    id: ICE_PACK_INGREDIENT_ID,
    name: '冰袋 200ml',
    productModel: '200ml生物冰袋深蓝色加厚',
    weightG: 200,
  });

  it('matches box number and thermal bag from name when productModel stores dimensions', async () => {
    const packagingItems: Ingredient[] = [
      makePackagingIngredient({
        id: 'box-3',
        name: '3号泡沫箱',
        productModel: '内尺寸长宽高36.5*26*15.5cm,壁厚2.4cm',
        maxCapacityG: 5000,
        weightG: 143,
      }),
      makePackagingIngredient({
        id: 'box-4',
        name: '4号泡沫箱',
        productModel: '内尺寸长宽高30*18*14.5cm,壁厚2cm',
        maxCapacityG: 2500,
        weightG: 83,
      }),
      makePackagingIngredient({
        id: 'box-6',
        name: '6号泡沫箱',
        productModel: '内尺寸长宽高21×11.5×13.5cm,壁厚1.5cm',
        maxCapacityG: 1000,
        weightG: 40,
      }),
      makePackagingIngredient({
        id: 'bag-3',
        name: '铝箔保温袋 适配3号箱',
        productModel: '长宽高34*24*33cm,厚2mm',
        weightG: 20,
      }),
      makePackagingIngredient({
        id: 'bag-4',
        name: '铝箔保温袋 适配4号箱',
        productModel: '长宽高30*17*26cm,厚2mm',
        weightG: 13,
      }),
      icePack,
    ];

    const ingredientRepo = {
      findByType: jest.fn().mockResolvedValue(packagingItems),
      findById: jest
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(packagingItems.find((i) => i.id === id) ?? null),
        ),
    } as any;

    const service = new PackagingService(ingredientRepo);

    // 1000g should select 4号泡沫箱 (excludes supplement-only 6号箱) + 适配4号箱保温袋 + 3个冰袋
    const smallOrder = await service.calculateShippingContainers(1000);
    expect(smallOrder).toHaveLength(1);
    expect(smallOrder[0].boxItem.id).toBe('box-4');
    expect(smallOrder[0].thermalItem.id).toBe('bag-4');
    expect(smallOrder[0].icePacks).toBe(3);

    // 3500g should select 3号泡沫箱 + 适配3号箱保温袋 + 5个冰袋
    const mediumOrder = await service.calculateShippingContainers(3500);
    expect(mediumOrder).toHaveLength(1);
    expect(mediumOrder[0].boxItem.id).toBe('box-3');
    expect(mediumOrder[0].thermalItem.id).toBe('bag-3');
    expect(mediumOrder[0].icePacks).toBe(5);

    // 6000g should split into 3号泡沫箱 (5000g) + 4号泡沫箱 (remaining 1000g)
    const largeOrder = await service.calculateShippingContainers(6000);
    expect(largeOrder).toHaveLength(2);
    expect(largeOrder[0].boxItem.id).toBe('box-3');
    expect(largeOrder[0].thermalItem.id).toBe('bag-3');
    expect(largeOrder[0].icePacks).toBe(5);
    expect(largeOrder[1].boxItem.id).toBe('box-4');
    expect(largeOrder[1].thermalItem.id).toBe('bag-4');
    expect(largeOrder[1].icePacks).toBe(3);
  });

  it('still works when box number and thermal bag hint are stored in productModel', async () => {
    const packagingItems: Ingredient[] = [
      makePackagingIngredient({
        id: 'box-4-legacy',
        name: '泡沫箱',
        productModel: '4号箱',
        maxCapacityG: 2500,
      }),
      makePackagingIngredient({
        id: 'bag-4-legacy',
        name: '铝箔保温袋',
        productModel: '适配4号箱',
      }),
      icePack,
    ];

    const ingredientRepo = {
      findByType: jest.fn().mockResolvedValue(packagingItems),
      findById: jest
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(packagingItems.find((i) => i.id === id) ?? null),
        ),
    } as any;

    const service = new PackagingService(ingredientRepo);
    const result = await service.calculateShippingContainers(1000);
    expect(result).toHaveLength(1);
    expect(result[0].boxItem.id).toBe('box-4-legacy');
    expect(result[0].thermalItem.id).toBe('bag-4-legacy');
    expect(result[0].icePacks).toBe(3);
  });
});

describe('PackagingService.calculatePackagingCostForPlan (2026-12-21 rules alignment)', () => {
  function buildFullCatalog() {
    return [
      makePackagingIngredient({
        id: 'vac-10x15',
        name: '食品真空袋10*15cm',
        productModel: '19丝,10*15cm纹路食品袋',
        weightG: 3,
        unitCost: 0.1436,
      }),
      makePackagingIngredient({
        id: 'vac-12x17',
        name: '食品真空袋 12*17cm',
        productModel: '19丝,12*17cm纹路食品袋',
        weightG: 5,
        unitCost: 0.144,
      }),
      makePackagingIngredient({
        id: 'vac-15x20',
        name: '食品真空袋15*20cm',
        productModel: '19丝,15*20cm纹路食品袋',
        weightG: 7,
        unitCost: 0.1995,
      }),
      makePackagingIngredient({
        id: 'vac-20x25',
        name: '食品真空袋20*25cm',
        productModel: '19丝,20*25cm纹路食品袋',
        weightG: 10,
        unitCost: 0.3067,
      }),
      makePackagingIngredient({
        id: 'zip-fresh',
        name: '自封袋(鲜食分装)',
        productModel: '厚12丝,20×30cm',
        weightG: 1,
        unitCost: 0.1418,
      }),
      makePackagingIngredient({
        id: DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
        name: '产品标签热敏纸70*100mm',
        productModel: '70*100mm',
        weightG: 0.1,
        unitCost: 0.0915,
      }),
      makePackagingIngredient({
        id: 'box-3',
        name: '3号泡沫箱',
        productModel: '内尺寸长宽高36.5*26*15.5cm,壁厚2.4cm',
        maxCapacityG: 5000,
        weightG: 143,
        unitCost: 4.9725,
      }),
      makePackagingIngredient({
        id: 'box-4',
        name: '4号泡沫箱',
        productModel: '内尺寸长宽高30*18*14.5cm,壁厚2cm',
        maxCapacityG: 2500,
        weightG: 83,
        unitCost: 2.4247,
      }),
      makePackagingIngredient({
        id: 'box-6',
        name: '6号泡沫箱',
        productModel: '内尺寸长宽高21×11.5×13.5cm,壁厚1.5cm',
        maxCapacityG: 1000,
        weightG: 40,
        unitCost: 1.7522,
      }),
      makePackagingIngredient({
        id: 'bag-3',
        name: '铝箔保温袋 适配3号箱',
        productModel: '长宽高34*24*33cm,厚2mm',
        weightG: 20,
        unitCost: 0.6718,
      }),
      makePackagingIngredient({
        id: 'bag-4',
        name: '铝箔保温袋 适配4号箱',
        productModel: '长宽高30*17*26cm,厚2mm',
        weightG: 13,
        unitCost: 0.4432,
      }),
      makePackagingIngredient({
        id: ICE_PACK_INGREDIENT_ID,
        name: '冰袋 200ml',
        productModel: '200ml生物冰袋深蓝色加厚',
        weightG: 200,
        unitCost: 0.1176,
      }),
    ];
  }

  function buildRuleConfig() {
    const cfg = createDefaultPackagingDeductionConfig();
    cfg.vacuumBagTiers[0].vacuumBagIngredientId = 'vac-10x15';
    cfg.vacuumBagTiers[1].vacuumBagIngredientId = 'vac-12x17';
    cfg.vacuumBagTiers[2].vacuumBagIngredientId = 'vac-15x20';
    cfg.vacuumBagTiers[3].vacuumBagIngredientId = 'vac-20x25';
    cfg.freshZipBagIngredientId = 'zip-fresh';
    cfg.freshLabelsPerZipBag = 1;
    cfg.boxPairings = [
      { boxIngredientId: 'box-3', thermalBagIngredientId: 'bag-3', icePacks: 5 },
      { boxIngredientId: 'box-4', thermalBagIngredientId: 'bag-4', icePacks: 3 },
      { boxIngredientId: 'box-6', thermalBagIngredientId: null, icePacks: 2 },
    ];
    return cfg;
  }

  function buildService(catalog = buildFullCatalog()) {
    const ingredientRepo = {
      findByType: jest.fn().mockResolvedValue(catalog),
      findById: jest
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(catalog.find((i) => i.id === id) ?? null),
        ),
    } as any;
    return new PackagingService(ingredientRepo);
  }

  it('fresh single-recipe order includes 20x30 zip bags and counts 70x100 labels per zip bag', async () => {
    const service = buildService();
    const ruleConfig = buildRuleConfig();

    // 20 袋 × 100g = 2000g
    // 内包装：20 个 12x17 真空袋 + ceil(20/10)=2 个鲜食自封袋 + 2 张 70x100 标签
    // 外包装：4 号泡沫箱 + 4 号保温袋 + 3 个冰袋
    const result = await service.calculatePackagingCostForPlan(
      [{ packageSpecG: 100, packageCount: 20 }],
      2000,
      DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
      { mode: 'FRESH', ruleConfig, icePackId: ICE_PACK_INGREDIENT_ID },
    );

    const perPack = result.breakdown.perPackConsumables;
    expect(perPack.vacuumBagsCount).toBe(20);
    expect(perPack.zipBagsCount).toBe(2);
    expect(perPack.labelsCount).toBe(2);

    const expectedInnerCost = 20 * 0.144 + 2 * 0.1418 + 2 * 0.0915;
    const expectedOuterCost = 2.4247 + 0.4432 + 3 * 0.1176;
    expect(perPack.totalCost).toBeCloseTo(expectedInnerCost, 6);
    expect(result.cost).toBeCloseTo(expectedInnerCost + expectedOuterCost, 6);

    const expectedWeight =
      20 * 5 + 2 * 1 + 2 * 0.1 + (83 + 13 + 3 * 200);
    expect(result.weightG).toBeCloseTo(expectedWeight, 6);
  });

  it('fresh multi-recipe order rounds zip bags & labels per dish and spec independently', async () => {
    const service = buildService();
    const ruleConfig = buildRuleConfig();

    // 菜 A：100g × 12 袋 → ceil(12/10) = 2 个自封袋 + 2 张标签
    // 菜 B：100g × 6 袋 + 220g × 4 袋 → ceil(6/10)=1 + ceil(4/3)=2 → 3 个自封袋 + 3 张标签
    // 合计：5 个自封袋 + 5 张标签（不是把 12+6=18 合并成 2 个）
    const result = await service.calculatePackagingCostForPlan(
      [
        { packageSpecG: 100, packageCount: 18 },
        { packageSpecG: 220, packageCount: 4 },
      ],
      2680,
      DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
      {
        mode: 'FRESH',
        ruleConfig,
        icePackId: ICE_PACK_INGREDIENT_ID,
        recipePackageGroups: [
          [{ packageSpecG: 100, packageCount: 12 }],
          [
            { packageSpecG: 100, packageCount: 6 },
            { packageSpecG: 220, packageCount: 4 },
          ],
        ],
      },
    );

    const perPack = result.breakdown.perPackConsumables;
    expect(perPack.vacuumBagsCount).toBe(22);
    expect(perPack.zipBagsCount).toBe(5);
    expect(perPack.labelsCount).toBe(5);
    expect(perPack.groupInnerCosts).toHaveLength(2);
    expect(perPack.groupInnerCosts![0]).toBeCloseTo(
      12 * 0.144 + 2 * 0.1418 + 2 * 0.0915,
      6,
    );
    expect(perPack.groupInnerCosts![1]).toBeCloseTo(
      6 * 0.144 + 4 * 0.3067 + 3 * 0.1418 + 3 * 0.0915,
      6,
    );
  });

  it('tasting pack counts 1 vacuum bag + 1 label per bag, 1 zip bag per recipe, and 4号箱 + 3 ice packs', async () => {
    const service = buildService();
    const ruleConfig = buildRuleConfig();

    // 4 道菜试吃装，每道 1 袋 × 100g = 400g
    // 内包装：4 个 12x17 真空袋 + 4 张 70x100 标签 + 4 个鲜食自封袋
    // 外包装：4 号泡沫箱 + 4 号保温袋 + 3 个冰袋（不用 6 号箱）
    const result = await service.calculatePackagingCostForPlan(
      [{ packageSpecG: 100, packageCount: 4 }],
      400,
      DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
      {
        mode: 'TASTING',
        ruleConfig,
        icePackId: ICE_PACK_INGREDIENT_ID,
        tastingRecipeCount: 4,
      },
    );

    const perPack = result.breakdown.perPackConsumables;
    expect(perPack.vacuumBagsCount).toBe(4);
    expect(perPack.labelsCount).toBe(4);
    expect(perPack.zipBagsCount).toBe(4);
    expect(result.breakdown.shippingContainers).toHaveLength(1);
    expect(result.breakdown.shippingContainers[0].boxName).toBe('4号泡沫箱');
    expect(result.breakdown.shippingContainers[0].icePacks).toBe(3);

    const expectedInnerCost = 4 * 0.144 + 4 * 0.0915 + 4 * 0.1418;
    const expectedOuterCost = 2.4247 + 0.4432 + 3 * 0.1176;
    expect(result.cost).toBeCloseTo(expectedInnerCost + expectedOuterCost, 6);
  });

  it('dynamically reflects custom boxPairings icePack count and freshLabelsPerZipBag from config', async () => {
    const service = buildService();
    const ruleConfig = buildRuleConfig();
    ruleConfig.freshLabelsPerZipBag = 2;
    ruleConfig.boxPairings = [
      { boxIngredientId: 'box-4', thermalBagIngredientId: 'bag-4', icePacks: 4 },
    ];

    const result = await service.calculatePackagingCostForPlan(
      [{ packageSpecG: 100, packageCount: 10 }],
      1000,
      DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
      { mode: 'FRESH', ruleConfig, icePackId: ICE_PACK_INGREDIENT_ID },
    );

    expect(result.breakdown.perPackConsumables.zipBagsCount).toBe(1);
    expect(result.breakdown.perPackConsumables.labelsCount).toBe(2);
    expect(result.breakdown.shippingContainers[0].icePacks).toBe(4);
  });
});
