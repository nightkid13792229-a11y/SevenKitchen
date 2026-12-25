import {
  PricingService,
  type GlobalConfig,
} from '../../../src/domain/pricing/pricing.service';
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
  diySheetHeaderBgImageUrl: null,
};

function makeFood(params: {
  id: string;
  name: string;
  pricePerG: number;
  edibleYieldRate?: number;
  inventoryTracked?: boolean;
  consumptionFactor?: number;
  calibrationCount?: number;
}): Ingredient {
  return new Ingredient(
    params.id,
    params.name,
    IngredientType.FOOD,
    IngredientProcurementStrategy.DAILY_PURCHASE,
    false,
    true,
    null,
    null,
    null,
    null,
    BaseUnit.G,
    'g',
    'g',
    1,
    params.pricePerG,
    null,
    null,
    null,
    null,
    null,
    null,
    { edible_yield_rate: params.edibleYieldRate ?? 1.0 },
    null,
    false,
    null,
    params.inventoryTracked ?? true,
    params.consumptionFactor ?? 1,
    params.calibrationCount ?? 0,
  );
}

describe('PricingService food cost with consumptionFactor', () => {
  const pricingService = new PricingService({} as any, {} as any);

  it('applies dried-to-fresh consumptionFactor (0.2) to morel cost without distorting pot weight', () => {
    const morel = makeFood({
      id: 'ing-morel',
      name: '羊肚菌',
      pricePerG: 1.0, // 干货 ¥1/g（如 20g/袋 ¥20）
      edibleYieldRate: 0.95, // 老出成率应被实耗系数替代，不双算
      consumptionFactor: 0.2,
    });
    const chicken = makeFood({
      id: 'ing-chicken',
      name: '鸡胸肉',
      pricePerG: 0.03,
      edibleYieldRate: 0.9,
      consumptionFactor: 1.0,
      calibrationCount: 0,
    });

    const result = pricingService.calculateRecipeCost({
      recipe: {
        id: 'recipe-morel',
        name: '鸡肉羊肚菌餐',
        productionLossRate: 1.07,
        batchLaborHours: 2,
        items: [
          { id: 'ri-morel', ingredientId: morel.id, ingredient: morel, ratioPercent: 5 },
          { id: 'ri-chicken', ingredientId: chicken.id, ingredient: chicken, ratioPercent: 95 },
        ],
      },
      totalNetFoodWeightG: 1000,
      globalConfig,
    });

    // 整锅投料毛重仍按鲜重基数：1.0kg × 1.07 = 1.07kg
    expect(result.rawInputWeightKg).toBeCloseTo(1.07, 6);

    const morelDetail = result.ingredientDetails.find((d) => d.ingredientId === morel.id)!;
    // 鲜重净需求 0.05kg × 实耗系数 0.2 × 损耗 1.07 = 0.0107kg = 10.7g 干货 → ¥10.70
    expect(morelDetail.netAmount).toBeCloseTo(0.05, 6);
    expect(morelDetail.amount).toBeCloseTo(0.0107, 6);
    expect(morelDetail.cost).toBeCloseTo(10.7, 2);
    expect(morelDetail.calculation).toContain('× 实耗系数0.2');

    const chickenDetail = result.ingredientDetails.find((d) => d.ingredientId === chicken.id)!;
    // 未校准食材保持原出成率逻辑：0.95kg ÷ 0.9 × 1.07 = 1.129444kg
    expect(chickenDetail.amount).toBeCloseTo((0.95 / 0.9) * 1.07, 6);
    expect(chickenDetail.calculation).toContain('÷ 出成率0.9');
  });

  it('supports high rehydration ratio down to 0.1 (10x)', () => {
    const dried = makeFood({
      id: 'ing-kelp',
      name: '干海带',
      pricePerG: 0.5,
      consumptionFactor: 0.1,
    });

    const result = pricingService.calculateRecipeCost({
      recipe: {
        id: 'recipe-kelp',
        name: '海带餐',
        productionLossRate: 1.0,
        batchLaborHours: 2,
        items: [{ id: 'ri-kelp', ingredientId: dried.id, ingredient: dried, ratioPercent: 100 }],
      },
      totalNetFoodWeightG: 1000,
      globalConfig,
    });

    // 1000g 鲜重 × 0.1 = 100g 干重 × ¥0.5/g = ¥50
    expect(result.costIngredients).toBeCloseTo(50, 2);
  });
});
