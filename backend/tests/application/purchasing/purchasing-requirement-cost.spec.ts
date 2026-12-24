import { PurchasingService } from '../../../src/application/purchasing/purchasing.service';

jest.mock('uuid', () => ({
  v4: () => 'test-uuid',
}));
import { Ingredient } from '../../../src/domain/ingredient/ingredient.entity';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../src/domain/ingredient/enums';

/**
 * 采购预估成本口径（2026-11-04 小米事故后改）
 *
 * 旧口径直接读订单下单时的成本快照，价格一旦有历史错误就会一直带进采购单；
 * 新口径按原料档案的当前单价重算，只有取不到价格时才回退到快照。
 */
function buildService(): PurchasingService {
  return new PurchasingService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    undefined as any,
  );
}

function buildIngredient(overrides: {
  baseUnit?: BaseUnit;
  pricePerUnit: number;
  purchaseToBaseRatio?: number;
  properties?: Record<string, any>;
}): Ingredient {
  return new Ingredient(
    'ingredient-1',
    '测试原料',
    IngredientType.FOOD,
    IngredientProcurementStrategy.DAILY_PURCHASE,
    false,
    true,
    null,
    null,
    null,
    null,
    overrides.baseUnit ?? BaseUnit.G,
    'g',
    'g',
    overrides.purchaseToBaseRatio ?? 1,
    overrides.pricePerUnit,
    overrides.pricePerUnit,
    null,
    null,
    null,
    null,
    null,
    (overrides.properties ?? {}) as any,
  );
}

describe('PurchasingService · 采购预估成本按当前原料价', () => {
  it('按克计价的原料：500g × 0.015346 元/g = 7.67 元', () => {
    const service = buildService();

    const cost = (service as any).resolveRequirementCostFromCurrentPrice({
      ingredient: buildIngredient({ pricePerUnit: 0.015346 }),
      type: 'FOOD',
      quantity: 0.5,
      fallbackCost: 999,
    });

    expect(cost).toBeCloseTo(7.67, 2);
  });

  it('按毫升计价的原料按密度换算后再算成本', () => {
    const service = buildService();

    const cost = (service as any).resolveRequirementCostFromCurrentPrice({
      ingredient: buildIngredient({
        baseUnit: BaseUnit.ML,
        pricePerUnit: 0.01,
        properties: { density_g_per_ml: 1 },
      }),
      type: 'FOOD',
      quantity: 0.5,
      fallbackCost: 999,
    });

    expect(cost).toBeCloseTo(5, 2);
  });

  it('补剂按件数 × 单价算成本', () => {
    const service = buildService();

    const cost = (service as any).resolveRequirementCostFromCurrentPrice({
      ingredient: buildIngredient({
        baseUnit: BaseUnit.PCS,
        pricePerUnit: 0.5,
      }),
      type: 'SUPPLEMENT',
      quantity: 3,
      fallbackCost: 999,
    });

    expect(cost).toBeCloseTo(1.5, 2);
  });

  it('取不到原料或价格时回退到订单快照成本', () => {
    const service = buildService();

    const withoutIngredient = (
      service as any
    ).resolveRequirementCostFromCurrentPrice({
      ingredient: undefined,
      type: 'FOOD',
      quantity: 0.5,
      fallbackCost: 123.45,
    });
    const withoutPrice = (
      service as any
    ).resolveRequirementCostFromCurrentPrice({
      ingredient: buildIngredient({ pricePerUnit: 0 }),
      type: 'FOOD',
      quantity: 0.5,
      fallbackCost: 123.45,
    });

    expect(withoutIngredient).toBe(123.45);
    expect(withoutPrice).toBe(123.45);
  });
});

describe('PurchasingService · 补剂采购口径（车间生料基数 + 损耗余量 / 防校准双算）', () => {
  it('新订单快照（RAW_INPUT）：未校准按车间用量×补剂损耗采购，已校准按车间用量×实耗系数采购', () => {
    const service = buildService();
    const detail = {
      type: 'SUPPLEMENT',
      supplementBasis: 'RAW_INPUT',
      amount: 3.15, // 车间实际投料（1000g × 1.05 × 3g/kg）
      netAmount: 3.15,
      purchaseAmount: 3.213, // 3.15 × 1.02 备货余量
    };

    const uncalibrated = (service as any).resolveCalibratedPurchaseQuantity(
      detail,
      'SUPPLEMENT',
      { inventoryTracked: true, consumptionFactor: 1, calibrationCount: 0 },
      1.05,
    );
    expect(uncalibrated).toBeCloseTo(3.213, 4);

    const calibratedDefaultFactor = (
      service as any
    ).resolveCalibratedPurchaseQuantity(
      detail,
      'SUPPLEMENT',
      { inventoryTracked: true, consumptionFactor: 1, calibrationCount: 2 },
      1.05,
    );
    expect(calibratedDefaultFactor).toBeCloseTo(3.15, 4);

    const calibratedCustomFactor = (
      service as any
    ).resolveCalibratedPurchaseQuantity(
      detail,
      'SUPPLEMENT',
      { inventoryTracked: true, consumptionFactor: 1.04, calibrationCount: 2 },
      1.05,
    );
    expect(calibratedCustomFactor).toBeCloseTo(3.276, 3);
  });

  it('旧订单快照（无 RAW_INPUT 标记）：自动补乘配方生产损耗率，避免比车间少买', () => {
    const service = buildService();
    const legacyDetail = {
      type: 'SUPPLEMENT',
      amount: 3.06, // 旧口径：1000g × 3g/kg × 1.02（缺少 1.05 配方生产损耗率）
      netAmount: 3.0, // 旧口径：1000g × 3g/kg
      purchaseAmount: 3.06,
    };

    const uncalibrated = (service as any).resolveCalibratedPurchaseQuantity(
      legacyDetail,
      'SUPPLEMENT',
      { inventoryTracked: true, consumptionFactor: 1, calibrationCount: 0 },
      1.05,
    );
    // 3.06 × 1.05 = 3.213（与新口径完全一致）
    expect(uncalibrated).toBeCloseTo(3.213, 4);

    const calibrated = (service as any).resolveCalibratedPurchaseQuantity(
      legacyDetail,
      'SUPPLEMENT',
      { inventoryTracked: true, consumptionFactor: 1.04, calibrationCount: 1 },
      1.05,
    );
    // 3.0 × 1.05 × 1.04 = 3.276（与新口径完全一致）
    expect(calibrated).toBeCloseTo(3.276, 3);
  });
});
