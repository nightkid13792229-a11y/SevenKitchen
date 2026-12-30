/**
 * 多食谱鲜食购物车 · 分箱首重、单菜起订量、折扣校准、尾差平摊与全锅完工守卫测试
 */
jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));

import { BadRequestException } from '@nestjs/common';
import {
  PricingService,
  type GlobalConfig,
} from '../../../src/domain/pricing/pricing.service';
import { ShippingFeeService } from '../../../src/domain/shipping/shipping-fee.service';
import { Ingredient } from '../../../src/domain/ingredient/ingredient.entity';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../src/domain/ingredient/enums';
import { Order } from '../../../src/domain/order/order.entity';
import { OrderItem } from '../../../src/domain/order/order-item.entity';
import { resolveOrderItemPricingMap } from '../../../src/domain/order/order-item-pricing.util';
import { OrderStatus, OrderType } from '../../../src/domain/order/enums';
import { RecipeStatus } from '../../../src/domain/recipe/enums';
import { OrderService } from '../../../src/application/order/order.service';
import { StaffProductionService } from '../../../src/application/production/kitchen.service';
import { PackagingUnitStatus } from '../../../src/domain/production/enums';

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

/**
 * 模拟按 4 号箱(2500g) / 3 号箱(5000g) 贪心装盒，并产出逐箱 parcelWeightsG
 */
function buildPackagingMock() {
  return {
    calculatePackagingCostForPlan: jest.fn(async (plan: any[], netWeightG: number) => {
      const totalPacks = plan.reduce((sum, p) => sum + p.packageCount, 0);
      const perPackCost = totalPacks * 0.7;
      const perPackWeight = totalPacks * 2;
      const containers: any[] = [];
      const parcelWeightsG: number[] = [];
      let remaining = netWeightG;
      let totalBoxCost = 0;
      let totalBoxWeight = 0;

      while (remaining > 0) {
        const isSmall = remaining <= 2500;
        const cap = isSmall ? 2500 : 5000;
        const allocated = Math.min(remaining, cap);
        const boxCost = isSmall ? 8 : 12;
        const boxWeight = isSmall ? 400 : 600;
        const innerShare = netWeightG > 0 ? perPackWeight * (allocated / netWeightG) : 0;
        const gross = Math.round((allocated + innerShare + boxWeight) * 100) / 100;
        totalBoxCost += boxCost;
        totalBoxWeight += boxWeight;
        parcelWeightsG.push(gross);
        containers.push({
          boxName: isSmall ? '4号泡沫箱' : '3号泡沫箱',
          boxSpec: isSmall ? '容量2.5kg' : '容量5.0kg',
          thermalBagName: '保温袋',
          thermalBagSpec: '标准',
          icePacks: isSmall ? 3 : 5,
          cost: boxCost,
          weight: boxWeight,
          allocatedFoodWeightG: allocated,
          parcelGrossWeightG: gross,
        });
        remaining -= allocated;
      }

      return {
        cost: perPackCost + totalBoxCost,
        weightG: perPackWeight + totalBoxWeight,
        parcelWeightsG,
        breakdown: {
          perPackConsumables: {
            vacuumBagName: '真空袋',
            vacuumBagSpec: '15x20cm',
            labelName: '标签',
            labelSpec: 'standard',
            vacuumBagCostPerPack: 0.4,
            labelCostPerPack: 0.3,
            vacuumBagTotalCost: totalPacks * 0.4,
            labelTotalCost: totalPacks * 0.3,
            totalCost: perPackCost,
            weightPerPack: 2,
            vacuumBagsCount: totalPacks,
            labelsCount: totalPacks,
          },
          shippingContainers: containers,
        },
      };
    }),
    calculatePackagingCost: jest.fn(),
  };
}

function buildRecipe(id: string, name: string, pricePerKg: number) {
  return {
    id,
    name,
    productionLossRate: 1,
    batchLaborHours: 2,
    items: [
      {
        id: `ri-${id}`,
        ingredientId: `ing-${id}`,
        ingredient: buildFoodIngredient(`ing-${id}`, `${name}-主肉`, pricePerKg),
        ratioPercent: 100,
      },
    ],
  };
}

describe('分箱首重运费计算（ShippingFeeService）', () => {
  const shippingFeeService = new ShippingFeeService();
  const template = {
    id: 'tpl-sf-cold',
    name: '顺丰冷链',
    baseWeightKg: 1,
    baseFee: 18,
    stepWeightKg: 1,
    stepFee: 4,
    vasFeePerOrder: 0,
    isActive: true,
  };

  it('1 个箱子：计 1 次首重 + 连续实重续重（无固定增值费）', () => {
    const res = shippingFeeService.calculateShippingFee(
      { totalWeightG: 2500, parcelWeightsG: [2500] },
      template,
    );
    // 18 + (2.5 - 1) * 4 = 24
    expect(res.amountShipping).toBe(24);
  });

  it('2 个泡沫箱（5.6kg + 2.4kg）：每箱各计 1 次首重 + 本箱续重，而非整单合并只算 1 次首重', () => {
    const res = shippingFeeService.calculateShippingFee(
      { totalWeightG: 8000, parcelWeightsG: [5600, 2400] },
      template,
    );
    // 箱1: 18 + 4.6 * 4 = 36.4
    // 箱2: 18 + 1.4 * 4 = 23.6
    // 合计: 60.0（若旧算法只算 1 次首重会少算 14 元）
    expect(res.amountShipping).toBe(60);
    expect(res.ruleAppliedDescription).toContain('共2箱');
  });
});

describe('多食谱鲜食购物车算价（单道起订量 + 分箱首重 + 含运费折扣 + 尾差平摊）', () => {
  it('2 道菜（A 15天 98折 2000g，B 7天原价 1000g）：每道独立满足 1000g、严格零分尾差、含运费折扣一致', async () => {
    const packaging = buildPackagingMock();
    const service = new PricingService({} as any, packaging as any);
    const shippingFeeService = new ShippingFeeService();
    const template = {
      id: 'tpl-1',
      name: '顺丰冷链',
      baseWeightKg: 1,
      baseFee: 18,
      stepWeightKg: 1,
      stepFee: 4,
      vasFeePerOrder: 0,
      isActive: true,
    };
    const shippingFn = jest.fn(async (totalWeightG: number, parcelWeightsG?: number[]) => {
      return shippingFeeService.calculateShippingFee(
        { totalWeightG, parcelWeightsG },
        template,
      ).amountShipping;
    });

    const result = await service.calculateMultiRecipeFreshFoodPrice({
      items: [
        {
          recipe: buildRecipe('r-a', '鸡胸餐', 30),
          quantityG: 2000,
          packageCount: 20,
          packageSpecG: 100,
          discountRate: 0.98,
          discountTag: '98折',
        },
        {
          recipe: buildRecipe('r-b', '牛肉餐', 60),
          quantityG: 1000,
          packageCount: 10,
          packageSpecG: 100,
          discountRate: 1.0,
          discountTag: '',
        },
      ],
      globalConfig,
      calculateShippingFee: shippingFn,
    });

    expect(result.minOrderMet).toBe(true);
    expect(result.parcelCount).toBe(1);
    expect(result.parcelLimitExceeded).toBe(false);
    expect(result.totalNetFoodWeightG).toBe(3000);
    expect(packaging.calculatePackagingCostForPlan).toHaveBeenCalledTimes(1);
    expect(shippingFn).toHaveBeenCalledTimes(1);

    const itemA = result.items.find((i) => i.recipeId === 'r-a')!;
    const itemB = result.items.find((i) => i.recipeId === 'r-b')!;
    expect(itemA.minOrderMet).toBe(true);
    expect(itemA.discountRate).toBe(0.98);
    expect(itemA.discountAmount).toBeGreaterThan(0);
    expect(itemB.discountRate).toBe(1.0);
    expect(itemB.discountAmount).toBe(0);

    // 严格会计恒等式（一分不差）
    const sumOriginal = Math.round(result.items.reduce((s, i) => s + i.itemOriginalTotal, 0) * 100) / 100;
    const sumDiscount = Math.round(result.items.reduce((s, i) => s + i.discountAmount, 0) * 100) / 100;
    const sumDisplay = Math.round(result.items.reduce((s, i) => s + i.itemDisplayTotal, 0) * 100) / 100;

    expect(sumOriginal).toBe(result.originalAmountTotal);
    expect(sumDiscount).toBe(result.totalDiscountAmount);
    expect(sumDisplay).toBe(result.amountTotal);
    expect(Math.round((result.amountProduct + result.amountShipping) * 100) / 100).toBe(result.amountTotal);
    expect(Math.round((result.originalAmountTotal - result.totalDiscountAmount) * 100) / 100).toBe(result.amountTotal);
    for (const it of result.items) {
      expect(Math.round((it.itemOriginalTotal - it.discountAmount) * 100) / 100).toBe(it.itemDisplayTotal);
    }
  });

  it('超过 5kg 拆为 2 个泡沫箱时，多食谱与单品均按 2 箱逐箱计首重且价格一分不差', async () => {
    const packaging1 = buildPackagingMock();
    const packaging2 = buildPackagingMock();
    const service1 = new PricingService({} as any, packaging1 as any);
    const service2 = new PricingService({} as any, packaging2 as any);
    const shippingFeeService = new ShippingFeeService();
    const template = {
      id: 'tpl-1',
      name: '顺丰冷链',
      baseWeightKg: 1,
      baseFee: 18,
      stepWeightKg: 1,
      stepFee: 4,
      vasFeePerOrder: 0,
      isActive: true,
    };

    const recipe = buildRecipe('r-a', '鸡胸餐', 30);
    // 7000g -> 1 个 3 号箱(5000g) + 1 个 4 号箱(2000g) = 2 箱
    const single = await service1.calculateOrderPrice({
      dog: { mealsPerDay: 2 } as any,
      recipe,
      totalNetFoodWeightG: 7000,
      packagePlan: [{ packageSpecG: 100, packageCount: 70 }],
      discountRate: 1.0,
      globalConfig,
    });
    expect(single.parcelCount).toBe(2);
    expect(single.parcelWeightsG).toHaveLength(2);
    const singleShipping = shippingFeeService.calculateShippingFee(
      {
        totalWeightG: 7000 + (single.weightPackagingG || 0),
        parcelWeightsG: single.parcelWeightsG,
      },
      template,
    ).amountShipping;
    const singleOriginalTotal =
      Math.round((Math.round(single.productPrice * 100) / 100 + singleShipping) * 100) / 100;
    const singleDiscountedTotal = Math.round(singleOriginalTotal * 0.95 * 100) / 100;

    const multi = await service2.calculateMultiRecipeFreshFoodPrice({
      items: [
        {
          recipe,
          quantityG: 7000,
          packageCount: 70,
          packageSpecG: 100,
          discountRate: 0.95,
          discountTag: '95折',
        },
      ],
      globalConfig,
      calculateShippingFee: async (totalWeightG, parcelWeightsG) =>
        shippingFeeService.calculateShippingFee(
          { totalWeightG, parcelWeightsG },
          template,
        ).amountShipping,
    });

    expect(multi.parcelCount).toBe(2);
    expect(multi.amountTotal).toBe(singleDiscountedTotal);
    expect(multi.items[0]!.itemDisplayTotal).toBe(singleDiscountedTotal);
  });

  it('单道起订量独立满 1000g：600g+600g=1200g 仍判定不达标，1000g+1000g 才达标', async () => {
    const service = new PricingService({} as any, buildPackagingMock() as any);

    const low = await service.calculateMultiRecipeFreshFoodPrice({
      items: [
        {
          recipe: buildRecipe('r-a', '鸡胸餐', 30),
          quantityG: 600,
          packageCount: 6,
          packageSpecG: 100,
          discountRate: 1,
        },
        {
          recipe: buildRecipe('r-b', '牛肉餐', 60),
          quantityG: 600,
          packageCount: 6,
          packageSpecG: 100,
          discountRate: 1,
        },
      ],
      globalConfig,
    });
    expect(low.minOrderMet).toBe(false);
    expect(low.items[0]!.minOrderMet).toBe(false);
    expect(low.items[0]!.shortfallG).toBe(400);

    const ok = await service.calculateMultiRecipeFreshFoodPrice({
      items: [
        {
          recipe: buildRecipe('r-a', '鸡胸餐', 30),
          quantityG: 1000,
          packageCount: 10,
          packageSpecG: 100,
          discountRate: 1,
        },
        {
          recipe: buildRecipe('r-b', '牛肉餐', 60),
          quantityG: 1000,
          packageCount: 10,
          packageSpecG: 100,
          discountRate: 1,
        },
      ],
      globalConfig,
    });
    expect(ok.minOrderMet).toBe(true);
    expect(ok.items.every((i) => i.minOrderMet)).toBe(true);
  });

  it('超大单超过 6 个冷链箱时标记 parcelLimitExceeded=true', async () => {
    const service = new PricingService({} as any, buildPackagingMock() as any);
    // 32000g -> 6 个 3 号箱(30000g) + 1 个 4 号箱(2000g) = 7 箱
    const res = await service.calculateMultiRecipeFreshFoodPrice({
      items: [
        {
          recipe: buildRecipe('r-a', '鸡胸餐', 30),
          quantityG: 32000,
          packageCount: 160,
          packageSpecG: 200,
          discountRate: 1,
        },
      ],
      globalConfig,
    });
    expect(res.parcelCount).toBe(7);
    expect(res.maxParcelCount).toBe(6);
    expect(res.parcelLimitExceeded).toBe(true);
  });
});

describe('多食谱报价下架容错与快照落库', () => {
  it('购物车含已下架食谱时不整单抛 404，返回 unavailableItems 且不生成可下单 snapshotId', async () => {
    const recipeA = {
      id: 'ver-a',
      recipeId: 'r-a',
      name: '鸡胸餐',
      productionLossRate: 1,
      batchLaborHours: 2,
      energyDensityKcalPerKg: 1200,
      items: [{ id: 'ri-1', ingredientId: 'ing-1', ratioPercent: 100 }],
    };
    const ing1 = buildFoodIngredient('ing-1', '鸡胸肉', 30);
    const pricingService = new PricingService({} as any, buildPackagingMock() as any);

    const orderService = new OrderService(
      { save: jest.fn(), findById: jest.fn() } as any,
      { append: jest.fn() } as any,
      {
        findLatestPublicById: jest.fn(async (id: string) =>
          id === 'r-a' ? recipeA : null,
        ),
        findById: jest.fn(async (id: string) =>
          id === 'r-offline' ? { id: 'r-offline', name: '已下架三文鱼餐' } : null,
        ),
      } as any,
      { findByIds: jest.fn().mockResolvedValue([ing1]) } as any,
      {
        findById: jest.fn().mockResolvedValue({
          id: 'dog-1',
          ownerId: 'customer-1',
          mealsPerDay: 2,
          currentWeightKg: 10,
          birthday: new Date('2023-01-01'),
          neuterStatus: 'NEUTERED',
          activityLevel: 'NORMAL',
          bcsScore: 5,
        }),
      } as any,
      pricingService,
      { getGlobalConfig: jest.fn().mockResolvedValue(globalConfig) } as any,
      {
        calculateShippingFeePreview: jest.fn().mockResolvedValue({
          amountShipping: 22,
          templateId: 'tpl-1',
          ruleAppliedDescription: '',
        }),
      } as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      { create: jest.fn(), findById: jest.fn(), markAsUsed: jest.fn() } as any,
      {} as any,
    );

    const res = await orderService.quoteMultiRecipeOrder('customer-1', {
      dogId: 'dog-1',
      items: [
        { recipeId: 'r-a', quantityG: 1400, packageCount: 14, packageSpecG: 100 },
        { recipeId: 'r-offline', quantityG: 1400, packageCount: 14, packageSpecG: 100 },
      ],
    });

    expect(res.snapshotId).toBeNull();
    expect(res.unavailableItems).toHaveLength(1);
    expect(res.unavailableItems[0]).toMatchObject({
      recipeId: 'r-offline',
      recipeName: '已下架三文鱼餐',
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]!.recipeId).toBe('r-a');
  });

  it('消费 MULTI_FRESH_FOOD 快照建单时完整落库折扣字段与每道菜实付成交价 itemPricingDetails', async () => {
    const savedOrders: Order[] = [];
    const snapshot = {
      id: 'snap-multi-1',
      requestParams: {
        kind: 'MULTI_FRESH_FOOD',
        dogId: 'dog-1',
        addressId: null,
        minOrderMet: true,
        minOrderWeightG: 1000,
        parcelCount: 1,
        parcelLimitExceeded: false,
        items: [
          {
            recipeId: 'r-a',
            quantityG: 1500,
            packageCount: 15,
            packageSpecG: 100,
            dailyIntakeG: 200,
            packagePlan: [{ packageSpecG: 100, packageCount: 15 }],
          },
          {
            recipeId: 'r-b',
            quantityG: 1000,
            packageCount: 10,
            packageSpecG: 100,
            dailyIntakeG: 180,
            packagePlan: [{ packageSpecG: 100, packageCount: 10 }],
          },
        ],
      },
      pricingResult: {
        originalAmountProduct: 180,
        originalAmountShipping: 20,
        originalAmountTotal: 200,
        amountProduct: 176.4,
        amountShipping: 19.6,
        amountTotal: 196,
        totalDiscountAmount: 4,
        costBreakdown: {
          costIngredients: 60,
          costPackaging: 12,
          costLabor: 15,
          costOverhead: 3,
          totalProductCost: 90,
          ingredientDetails: [],
        },
        recipeSnapshots: {
          'r-a': { id: 'r-a', recipeId: 'r-a', name: '鸡胸餐', version: 1, items: [] },
          'r-b': { id: 'r-b', recipeId: 'r-b', name: '牛肉餐', version: 1, items: [] },
        },
        items: [
          {
            recipeId: 'r-a',
            recipeName: '鸡胸餐',
            baseProductPrice: 108,
            shippingShare: 12,
            itemOriginalTotal: 120,
            discountRate: 0.98,
            discountTag: '98折',
            discountAmount: 2.4,
            itemDisplayTotal: 117.6,
          },
          {
            recipeId: 'r-b',
            recipeName: '牛肉餐',
            baseProductPrice: 72,
            shippingShare: 8,
            itemOriginalTotal: 80,
            discountRate: 0.98,
            discountTag: '98折',
            discountAmount: 1.6,
            itemDisplayTotal: 78.4,
          },
        ],
      },
      belongsToCustomer: () => true,
      canBeUsed: () => true,
      used: false,
      isExpired: () => false,
    };

    const orderService = new OrderService(
      {
        save: jest.fn(async (o: Order) => {
          savedOrders.push(o);
          return o;
        }),
        findById: jest.fn(),
      } as any,
      { append: jest.fn() } as any,
      {} as any,
      {} as any,
      { findById: jest.fn().mockResolvedValue({ id: 'dog-1', ownerId: 'customer-1' }) } as any,
      {} as any,
      { getGlobalConfig: jest.fn().mockResolvedValue(globalConfig) } as any,
      {} as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      {
        findById: jest.fn().mockResolvedValue(snapshot),
        markAsUsed: jest.fn(),
      } as any,
      {} as any,
    );

    const order = await orderService.createOrderDraft({
      customerId: 'customer-1',
      type: OrderType.FRESH_FOOD,
      snapshotId: 'snap-multi-1',
    } as any);

    expect(order.type).toBe(OrderType.FRESH_FOOD);
    expect(order.items).toHaveLength(2);
    expect(order.amountTotal).toBe(196);
    expect(order.pricingBreakdownSnapshot?.originalProductPrice).toBe(180);
    expect(order.pricingBreakdownSnapshot?.originalTotalPrice).toBe(200);
    expect(order.pricingBreakdownSnapshot?.discountAmount).toBe(4);
    expect(order.pricingBreakdownSnapshot?.discountRate).toBe(0.98);
    expect(order.pricingBreakdownSnapshot?.itemPricingDetails).toHaveLength(2);
    expect(order.pricingBreakdownSnapshot?.itemPricingDetails?.[0]?.itemDisplayTotal).toBe(117.6);
    expect(order.pricingBreakdownSnapshot?.itemPricingDetails?.[1]?.itemDisplayTotal).toBe(78.4);

    // resolveOrderItemPricingMap 能直接精准还原每道菜实付成交价
    const pricingMap = resolveOrderItemPricingMap(order);
    expect(pricingMap.get(order.items[0]!.id)?.itemDisplayTotal).toBe(117.6);
    expect(pricingMap.get(order.items[1]!.id)?.itemDisplayTotal).toBe(78.4);
    expect(savedOrders).toHaveLength(1);
  });

  it('MULTI_FRESH_FOOD 快照含未满 1000g 食谱时拒绝创建订单', async () => {
    const snapshot = {
      id: 'snap-low',
      requestParams: {
        kind: 'MULTI_FRESH_FOOD',
        dogId: 'dog-1',
        minOrderMet: true,
        minOrderWeightG: 1000,
        items: [
          { recipeId: 'r-a', quantityG: 600, packageCount: 6, packageSpecG: 100 },
          { recipeId: 'r-b', quantityG: 1000, packageCount: 10, packageSpecG: 100 },
        ],
      },
      pricingResult: {},
      belongsToCustomer: () => true,
      canBeUsed: () => true,
      used: false,
      isExpired: () => false,
    };

    const orderService = new OrderService(
      { save: jest.fn() } as any,
      { append: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { getGlobalConfig: jest.fn().mockResolvedValue(globalConfig) } as any,
      {} as any,
      {} as any,
      { findById: jest.fn().mockResolvedValue(snapshot), markAsUsed: jest.fn() } as any,
      {} as any,
    );

    await expect(
      orderService.createOrderDraft({
        customerId: 'customer-1',
        type: OrderType.FRESH_FOOD,
        snapshotId: 'snap-low',
      } as any),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('多食谱鲜食订单全锅完工才转 FREEZING', () => {
  function buildTwoPotOrderFixture() {
    const item1 = new OrderItem(
      'oi-1',
      'order-multi-1',
      'dog-1',
      { id: 'r-a', name: '鸡胸餐', items: [] } as any,
      1000,
      10,
      100,
      null,
      200,
    );
    const item2 = new OrderItem(
      'oi-2',
      'order-multi-1',
      'dog-1',
      { id: 'r-b', name: '牛肉餐', items: [] } as any,
      1000,
      10,
      100,
      null,
      200,
    );
    const order = new Order(
      'order-multi-1',
      'customer-1',
      OrderStatus.IN_PRODUCTION,
      OrderType.FRESH_FOOD,
      new Date(),
      new Date('2026-12-16T00:00:00.000Z'),
      null,
      120,
      18,
      138,
      [item1, item2],
    );

    const pot1: any = {
      id: 'unit-1',
      productionBatchId: 'batch-1',
      status: PackagingUnitStatus.IN_PROGRESS,
      totalProductionG: 1000,
      sourceOrderItemIds: ['oi-1'],
      photosRaw: [],
      recipeSnapshot: { id: 'r-a', name: '鸡胸餐', version: 1, items: [] },
      recordProductionResult: jest.fn(),
      uploadPhotos: jest.fn(function (this: any, urls: string[]) {
        this.photosRaw.push(...urls);
        return true;
      }),
      transitionTo: jest.fn(function (this: any, next: PackagingUnitStatus) {
        this.status = next;
      }),
    };
    const pot2: any = {
      id: 'unit-2',
      productionBatchId: 'batch-1',
      status: PackagingUnitStatus.IN_PROGRESS,
      totalProductionG: 1000,
      sourceOrderItemIds: ['oi-2'],
      photosRaw: [],
      recipeSnapshot: { id: 'r-b', name: '牛肉餐', version: 1, items: [] },
      recordProductionResult: jest.fn(),
      uploadPhotos: jest.fn(function (this: any, urls: string[]) {
        this.photosRaw.push(...urls);
        return true;
      }),
      transitionTo: jest.fn(function (this: any, next: PackagingUnitStatus) {
        this.status = next;
      }),
    };

    const batch = {
      id: 'batch-1',
      source: 'ORDER',
      packagingUnits: [pot1, pot2],
    };

    const productionRepo = {
      findPackagingUnitById: jest.fn(async (id: string) =>
        id === 'unit-1' ? pot1 : pot2,
      ),
      updatePackagingUnit: jest.fn(async (u: any) => u),
      findById: jest.fn().mockResolvedValue(batch),
      findAll: jest.fn().mockResolvedValue([batch]),
      findOrderItemsByIds: jest.fn(async (ids: string[]) =>
        ids.map((id) => ({ id, orderId: 'order-multi-1' })),
      ),
    };

    const orderRepo = {
      findById: jest.fn().mockResolvedValue(order),
      save: jest.fn(async (o: Order) => o),
    };

    const service = new StaffProductionService(
      {} as any,
      {} as any,
      productionRepo as any,
      {} as any,
      orderRepo as any,
      {} as any,
      {} as any,
      { deductForPackagingUnit: jest.fn().mockResolvedValue({ status: 'SKIPPED_OFF' }) } as any,
      { getGlobalConfig: jest.fn().mockResolvedValue({ supplementLossRate: 1.05 }) } as any,
    );

    return { service, order, pot1, pot2 };
  }

  it('只上传第 1 锅备料照片或只完工第 1 锅时，订单必须停留在 IN_PRODUCTION；第 2 锅完工后才流转为 FREEZING', async () => {
    const { service, order } = buildTwoPotOrderFixture();

    await service.uploadProductionPhotos('unit-1', ['https://cdn/p1.jpg']);
    expect(order.status).toBe(OrderStatus.IN_PRODUCTION);

    await service.completeProductionTask('unit-1', { resultStatus: 'NORMAL' }, 'chef-1');
    expect(order.status).toBe(OrderStatus.IN_PRODUCTION);

    await service.completeProductionTask('unit-2', { resultStatus: 'NORMAL' }, 'chef-1');
    expect(order.status).toBe(OrderStatus.FREEZING);
  });
});

describe('多食谱鲜食购物车 · 私密定制食谱准入与权限校验', () => {
  function buildCustomRecipeCartFixture(options: {
    customRecipeOwnerId: string;
    seriesCreatorRole?: 'ADMIN' | 'STAFF' | 'CUSTOMER';
    dogOwnerId: string;
  }) {
    const publicRecipe = {
      id: 'ver-public',
      recipeId: 'r-public',
      name: '红薯三文鱼鸡胸',
      status: RecipeStatus.PUBLIC,
      isCustomRecipe: false,
      productionLossRate: 1,
      batchLaborHours: 2,
      energyDensityKcalPerKg: 1200,
      items: [{ id: 'ri-1', ingredientId: 'ing-1', ratioPercent: 100 }],
    };
    const customRecipe = {
      id: 'ver-custom',
      recipeId: 'r-custom',
      name: '土豆三文鱼鸡胸',
      status: RecipeStatus.PRIVATE_CUSTOM,
      isCustomRecipe: true,
      customerOwnerId: options.customRecipeOwnerId,
      seriesId: 'series-custom-1',
      productionLossRate: 1,
      batchLaborHours: 2,
      energyDensityKcalPerKg: 1100,
      items: [{ id: 'ri-2', ingredientId: 'ing-1', ratioPercent: 100 }],
    };
    const ing1 = buildFoodIngredient('ing-1', '鸡胸肉', 30);
    const pricingService = new PricingService({} as any, buildPackagingMock() as any);
    const snapshotCreate = jest.fn(async () => ({ id: 'snap-custom-ok' }));

    const prismaMock: any = {
      recipe: {
        findFirst: jest.fn(async ({ where }: any) =>
          where?.recipeId === 'r-custom' && where?.status === RecipeStatus.PRIVATE_CUSTOM
            ? { version: 1 }
            : null,
        ),
      },
      recipeSeries: {
        findUnique: jest.fn(async () => ({
          createdBy: 'creator-1',
        })),
      },
      user: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where?.id === 'creator-1') {
            return { role: options.seriesCreatorRole ?? 'ADMIN' };
          }
          if (where?.id === 'admin-1') {
            return { role: 'ADMIN' };
          }
          return { role: 'CUSTOMER' };
        }),
      },
    };

    const orderService = new OrderService(
      { save: jest.fn(), findById: jest.fn() } as any,
      { append: jest.fn() } as any,
      {
        findLatestPublicById: jest.fn(async (id: string) =>
          id === 'r-public' ? publicRecipe : null,
        ),
        findById: jest.fn(async (id: string) =>
          id === 'r-custom' ? customRecipe : null,
        ),
        findByIdAndVersion: jest.fn(async (id: string) =>
          id === 'r-custom' ? customRecipe : null,
        ),
      } as any,
      { findByIds: jest.fn().mockResolvedValue([ing1]) } as any,
      {
        findById: jest.fn().mockResolvedValue({
          id: 'dog-1',
          ownerId: options.dogOwnerId,
          mealsPerDay: 2,
          currentWeightKg: 10,
          birthday: new Date('2023-01-01'),
          neuterStatus: 'NEUTERED',
          activityLevel: 'NORMAL',
          bcsScore: 5,
        }),
      } as any,
      pricingService,
      { getGlobalConfig: jest.fn().mockResolvedValue(globalConfig) } as any,
      {
        calculateShippingFeePreview: jest.fn().mockResolvedValue({
          amountShipping: 22,
          templateId: 'tpl-1',
          ruleAppliedDescription: '',
        }),
      } as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      { create: snapshotCreate, findById: jest.fn(), markAsUsed: jest.fn() } as any,
      prismaMock,
    );

    return { orderService, snapshotCreate };
  }

  it('归属顾客可将自己的私密定制食谱与公开食谱合箱报价并生成有效快照', async () => {
    const { orderService, snapshotCreate } = buildCustomRecipeCartFixture({
      customRecipeOwnerId: 'customer-owner',
      dogOwnerId: 'customer-owner',
    });

    const res = await orderService.quoteMultiRecipeOrder(
      'customer-owner',
      {
        dogId: 'dog-1',
        items: [
          { recipeId: 'r-custom', quantityG: 2100, packageCount: 14, packageSpecG: 150 },
          { recipeId: 'r-public', quantityG: 1400, packageCount: 14, packageSpecG: 100 },
        ],
      },
      'CUSTOMER',
    );

    expect(res.unavailableItems).toHaveLength(0);
    expect(res.snapshotId).toBe('snap-custom-ok');
    expect(res.items).toHaveLength(2);
    expect(res.items.map((i) => i.recipeId)).toEqual(['r-custom', 'r-public']);
    expect(res.amountTotal).toBeGreaterThan(0);
    expect(snapshotCreate).toHaveBeenCalledTimes(1);
  });

  it('管理员可在鲜食购物车中为任意私密定制食谱正常报价并生成快照', async () => {
    const { orderService } = buildCustomRecipeCartFixture({
      customRecipeOwnerId: 'other-customer',
      dogOwnerId: 'admin-1',
    });

    const res = await orderService.quoteMultiRecipeOrder(
      'admin-1',
      {
        dogId: 'dog-1',
        items: [
          { recipeId: 'r-custom', quantityG: 2100, packageCount: 14, packageSpecG: 150 },
        ],
      },
      'ADMIN',
    );

    expect(res.unavailableItems).toHaveLength(0);
    expect(res.snapshotId).toBe('snap-custom-ok');
    expect(res.items).toHaveLength(1);
    expect(res.items[0]!.recipeName).toBe('土豆三文鱼鸡胸');
    expect(res.amountTotal).toBeGreaterThan(0);
  });

  it('非归属普通顾客试图报价他人的私密定制食谱时被拦截且不泄露食谱名称', async () => {
    const { orderService } = buildCustomRecipeCartFixture({
      customRecipeOwnerId: 'customer-owner',
      dogOwnerId: 'stranger-1',
    });

    const res = await orderService.quoteMultiRecipeOrder(
      'stranger-1',
      {
        dogId: 'dog-1',
        items: [
          { recipeId: 'r-custom', quantityG: 2100, packageCount: 14, packageSpecG: 150 },
        ],
      },
      'CUSTOMER',
    );

    expect(res.snapshotId).toBeNull();
    expect(res.items).toHaveLength(0);
    expect(res.unavailableItems).toEqual([
      {
        recipeId: 'r-custom',
        recipeName: null,
        reason: '食谱已下架或暂不可售',
      },
    ]);
  });

  it('顾客自己 DIY 创建的私密食谱不允许在鲜食购物车走成品鲜食报价', async () => {
    const { orderService } = buildCustomRecipeCartFixture({
      customRecipeOwnerId: 'customer-owner',
      seriesCreatorRole: 'CUSTOMER',
      dogOwnerId: 'customer-owner',
    });

    const res = await orderService.quoteMultiRecipeOrder(
      'customer-owner',
      {
        dogId: 'dog-1',
        items: [
          { recipeId: 'r-custom', quantityG: 2100, packageCount: 14, packageSpecG: 150 },
        ],
      },
      'CUSTOMER',
    );

    expect(res.snapshotId).toBeNull();
    expect(res.items).toHaveLength(0);
    expect(res.unavailableItems).toEqual([
      {
        recipeId: 'r-custom',
        recipeName: '土豆三文鱼鸡胸',
        reason: '该食谱暂不支持成品鲜食下单',
      },
    ]);
  });
});
