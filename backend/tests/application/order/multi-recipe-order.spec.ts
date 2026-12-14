/**
 * 多食谱合并预定鲜食 · 算价、建单与全锅完工状态机守卫测试（Task 6）
 */
jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));

import { BadRequestException } from '@nestjs/common';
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
import { Order } from '../../../src/domain/order/order.entity';
import { OrderItem } from '../../../src/domain/order/order-item.entity';
import { OrderStatus, OrderType } from '../../../src/domain/order/enums';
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

function buildPackagingMock() {
  return {
    calculatePackagingCostForPlan: jest.fn(async (plan: any[], netWeightG: number) => {
      const totalPacks = plan.reduce((sum, p) => sum + p.packageCount, 0);
      const perPackCost = totalPacks * 0.7; // 0.4 bag + 0.3 label
      const boxCost = netWeightG > 2500 ? 12 : 8;
      return {
        cost: perPackCost + boxCost,
        weightG: 500,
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
          shippingContainers: [
            {
              boxName: '冷链箱',
              boxSpec: '标准',
              thermalBagName: '保温袋',
              thermalBagSpec: '标准',
              icePacks: 3,
              cost: boxCost,
              weight: 500,
            },
          ],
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

describe('Task 6 · 多食谱合并算价（单菜独立周期折扣 + 合箱运费只省首重）', () => {
  it('2 道菜（A 15天 98折 2000g，B 7天原价 1000g）：合箱算一次包材、合重算一次运费、各自独立打折', async () => {
    const packaging = buildPackagingMock();
    const service = new PricingService({} as any, packaging as any);
    // 运费模板：首重 1kg 18元 + 续重每 kg 4元
    const shippingFn = jest.fn(async (totalWeightG: number) => {
      const kg = Math.ceil(totalWeightG / 1000);
      return 18 + Math.max(0, kg - 1) * 4;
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
    expect(result.totalNetFoodWeightG).toBe(3000);
    // 包材只合并调用 1 次（总重 3000g，总袋数 30 袋）
    expect(packaging.calculatePackagingCostForPlan).toHaveBeenCalledTimes(1);
    expect(packaging.calculatePackagingCostForPlan).toHaveBeenCalledWith(
      [{ packageSpecG: 100, packageCount: 30 }],
      3000,
      null,
    );
    // 运费按合并总毛重（3000 + 500 = 3500g → 4kg）只算 1 次：18 + 3*4 = 30
    expect(shippingFn).toHaveBeenCalledTimes(1);
    expect(shippingFn).toHaveBeenCalledWith(3500);
    expect(result.amountShipping).toBe(30);

    // A 享受 98 折，B 原价 1.0
    const itemA = result.items.find((i) => i.recipeId === 'r-a')!;
    const itemB = result.items.find((i) => i.recipeId === 'r-b')!;
    expect(itemA.discountRate).toBe(0.98);
    expect(itemA.discountAmount).toBeGreaterThan(0);
    expect(itemB.discountRate).toBe(1.0);
    expect(itemB.discountAmount).toBe(0);

    // 整单总优惠 = A 的优惠，实付总价 = 折前商品 + 运费 - 总优惠
    expect(result.totalDiscountAmount).toBeCloseTo(itemA.discountAmount, 2);
    expect(result.amountTotal).toBeCloseTo(
      result.originalAmountProduct + result.amountShipping - result.totalDiscountAmount,
      2,
    );
  });

  it('单道菜走多食谱合并算价，与单品 calculateOrderPrice + 周期折扣结果在 0.01 元内一致', async () => {
    const packaging1 = buildPackagingMock();
    const packaging2 = buildPackagingMock();
    const service1 = new PricingService({} as any, packaging1 as any);
    const service2 = new PricingService({} as any, packaging2 as any);

    const recipe = buildRecipe('r-a', '鸡胸餐', 30);
    const single = await service1.calculateOrderPrice({
      dog: { mealsPerDay: 2 } as any,
      recipe,
      totalNetFoodWeightG: 2000,
      packagePlan: [{ packageSpecG: 100, packageCount: 20 }],
      discountRate: 1.0,
      globalConfig,
    });
    const shippingFee = 22;
    const expectedTotalWithCycle98 = (single.productPrice + shippingFee) * 0.98;

    const multi = await service2.calculateMultiRecipeFreshFoodPrice({
      items: [
        {
          recipe,
          quantityG: 2000,
          packageCount: 20,
          packageSpecG: 100,
          discountRate: 0.98,
          discountTag: '98折',
        },
      ],
      globalConfig,
      calculateShippingFee: async () => shippingFee,
    });

    expect(multi.amountTotal).toBeCloseTo(expectedTotalWithCycle98, 2);
  });

  it('整单起订量按多菜合计净重校验：600g+600g=1200g 达标，400g+400g=800g 不达标', async () => {
    const service = new PricingService({} as any, buildPackagingMock() as any);

    const ok = await service.calculateMultiRecipeFreshFoodPrice({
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
    expect(ok.minOrderMet).toBe(true);

    const low = await service.calculateMultiRecipeFreshFoodPrice({
      items: [
        {
          recipe: buildRecipe('r-a', '鸡胸餐', 30),
          quantityG: 400,
          packageCount: 4,
          packageSpecG: 100,
          discountRate: 1,
        },
        {
          recipe: buildRecipe('r-b', '牛肉餐', 60),
          quantityG: 400,
          packageCount: 4,
          packageSpecG: 100,
          discountRate: 1,
        },
      ],
      globalConfig,
    });
    expect(low.minOrderMet).toBe(false);
  });
});

describe('Task 6 · 多食谱合并建单（1 张 Order 含多条 OrderItem）', () => {
  it('消费 MULTI_FRESH_FOOD 价格快照创建 1 张 FRESH_FOOD 订单与 2 条 OrderItem', async () => {
    const savedOrders: Order[] = [];
    const snapshot = {
      id: 'snap-multi-1',
      requestParams: {
        kind: 'MULTI_FRESH_FOOD',
        dogId: 'dog-1',
        addressId: null,
        minOrderMet: true,
        items: [
          {
            recipeId: 'r-a',
            quantityG: 600,
            packageCount: 6,
            packageSpecG: 100,
            dailyIntakeG: 200,
            packagePlan: [{ packageSpecG: 100, packageCount: 6 }],
          },
          {
            recipeId: 'r-b',
            quantityG: 600,
            packageCount: 6,
            packageSpecG: 100,
            dailyIntakeG: 180,
            packagePlan: [{ packageSpecG: 100, packageCount: 6 }],
          },
        ],
      },
      pricingResult: {
        amountProduct: 120,
        amountShipping: 18,
        amountTotal: 138,
        costBreakdown: {
          costIngredients: 50,
          costPackaging: 12,
          costLabor: 15,
          costOverhead: 3,
          totalProductCost: 80,
          ingredientDetails: [],
        },
        recipeSnapshots: {
          'r-a': { id: 'r-a', name: '鸡胸餐', version: 1, items: [] },
          'r-b': { id: 'r-b', name: '牛肉餐', version: 1, items: [] },
        },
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
    expect(order.items[0].quantityG).toBe(600);
    expect(order.items[1].quantityG).toBe(600);
    expect(order.amountTotal).toBe(138);
    expect(savedOrders).toHaveLength(1);
  });

  it('MULTI_FRESH_FOOD 快照未满起订量时拒绝创建订单', async () => {
    const snapshot = {
      id: 'snap-low',
      requestParams: {
        kind: 'MULTI_FRESH_FOOD',
        dogId: 'dog-1',
        minOrderMet: false,
        items: [],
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

describe('Task 6 · Review Focus #4：多食谱鲜食订单全锅完工才转 FREEZING', () => {
  function buildTwoPotOrderFixture() {
    const item1 = new OrderItem(
      'oi-1',
      'order-multi-1',
      'dog-1',
      { id: 'r-a', name: '鸡胸餐', items: [] } as any,
      600,
      6,
      100,
      null,
      200,
    );
    const item2 = new OrderItem(
      'oi-2',
      'order-multi-1',
      'dog-1',
      { id: 'r-b', name: '牛肉餐', items: [] } as any,
      600,
      6,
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
      totalProductionG: 600,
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
      totalProductionG: 600,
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
