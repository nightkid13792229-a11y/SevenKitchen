/**
 * 试吃装订单 · 域层、智能发货下单、缺货自动排产与详情护栏测试
 */
import { BadRequestException } from '@nestjs/common';
import { Order } from '../../../src/domain/order/order.entity';
import {
  AftersaleType,
  OrderStatus,
  OrderType,
} from '../../../src/domain/order/enums';
import { OrderItem } from '../../../src/domain/order/order-item.entity';
import { OrderService } from '../../../src/application/order/order.service';
import { OrdersController } from '../../../src/interfaces/controllers/orders.controller';

function buildOrder(
  status: OrderStatus,
  type: OrderType,
  items: OrderItem[] = [{} as any],
): Order {
  const u = undefined;
  return new Order(
    'order-1',
    'customer-1',
    status,
    type,
    new Date(),
    null,
    null,
    0,
    0,
    0,
    items,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
    u,
  );
}

function buildPackItem(
  overrides: { dailyIntakeG?: number | null } = {},
): OrderItem {
  const dailyIntakeG =
    'dailyIntakeG' in overrides ? (overrides.dailyIntakeG as any) : null;
  return new OrderItem(
    'item-1',
    'order-1',
    null,
    { id: 'pack-1', name: '成犬经典5味试吃装', items: [] } as any,
    500,
    5,
    100,
    null,
    dailyIntakeG,
    null,
    null,
    null,
    [{ packageSpecG: 100, packageCount: 5 }],
    null,
    'pack-1',
  );
}

describe('试吃装订单 · 状态流转', () => {
  it('已付款全现货试吃装可以直接发货；缺货自动排产单完工后也可以从 FREEZING 发货', () => {
    const inStock = buildOrder(OrderStatus.PAID, OrderType.TASTING_PACK);
    inStock.markAsShipped('SF123', 'SF');
    expect(inStock.status).toBe(OrderStatus.SHIPPED);

    const produced = buildOrder(OrderStatus.PURCHASING, OrderType.TASTING_PACK);
    produced.transitionTo(OrderStatus.FREEZING);
    produced.markAsShipped('SF456', 'SF');
    expect(produced.status).toBe(OrderStatus.SHIPPED);
  });

  it('鲜食订单仍然必须先急冻才能发货', () => {
    const order = buildOrder(OrderStatus.PAID, OrderType.FRESH_FOOD);
    expect(() => order.markAsShipped('SF123', 'SF')).toThrow(
      'Cannot mark order as shipped',
    );
  });

  it('试吃装不支持重做，支持退款与投诉', () => {
    const order = buildOrder(OrderStatus.SHIPPED, OrderType.TASTING_PACK);
    expect(() =>
      order.applyForAftersale(AftersaleType.REMAKE, '想重做'),
    ).toThrow('不支持重做');
    expect(() =>
      order.applyForAftersale(AftersaleType.REFUND, '破损'),
    ).not.toThrow();
  });
});

describe('试吃装智能下单 · 全现货与缺货排产联动', () => {
  function buildOrderService(params: {
    hasShortfall?: boolean;
    estimatedShippingDate?: string;
    targetProductionDate?: Date | null;
    saveImpl?: () => Promise<any>;
    consumeError?: Error;
  } = {}) {
    const snapshot = {
      id: 'snap-1',
      requestParams: {
        kind: 'TASTING_PACK',
        tastingPackId: 'pack-1',
        sets: 2,
        addressId: null,
      },
      pricingResult: {
        amountProduct: 136,
        amountShipping: 18,
        amountTotal: 154,
        estimatedShippingDate: params.estimatedShippingDate ?? '2026-12-15',
        isShipsToday: !(params.hasShortfall ?? false),
        costBreakdown: {
          costIngredients: 60,
          costPackaging: 10,
          costLabor: 6,
          costOverhead: 2,
          totalProductCost: 78,
        },
      },
      belongsToCustomer: () => true,
      canBeUsed: () => true,
      used: false,
      isExpired: () => false,
    };

    const bagStockService = {
      computeSmartShippingEstimate: jest.fn().mockResolvedValue({
        estimatedShippingDate: params.estimatedShippingDate ?? '2026-12-15',
        isShipsToday: !(params.hasShortfall ?? false),
        hasStockShortfall: params.hasShortfall ?? false,
        targetProductionDate: params.targetProductionDate ?? null,
      }),
      reserveAndRecordShortfall: jest.fn().mockResolvedValue({
        hasShortfall: params.hasShortfall ?? false,
        shortfalls: params.hasShortfall
          ? [{ recipeId: 'r2', shortfallBags: 1 }]
          : [],
      }),
      releaseForOrder: jest.fn().mockResolvedValue({ releasedBags: 3 }),
      consumeOnShipment: params.consumeError
        ? jest.fn().mockRejectedValue(params.consumeError)
        : jest.fn().mockResolvedValue({ shippedBags: 4 }),
    };

    const autoProductionService = {
      onTastingOrderPaid: jest.fn().mockResolvedValue({
        mode: params.hasShortfall ? 'AUTO_PRODUCE' : 'IN_STOCK',
        planIds: params.hasShortfall ? ['plan-1'] : [],
      }),
    };

    const packService = {
      assertPurchasable: jest.fn().mockResolvedValue({
        pack: {
          id: 'pack-1',
          code: 'TPABC',
          name: '尝鲜装',
          bagsPerRecipe: 1,
          packSpecG: 100,
          items: [
            { recipeId: 'r1', recipeSnapshot: { name: '菜一', coverImageUrl: 'https://cdn/1.jpg' } },
            { recipeId: 'r2', recipeSnapshot: { name: '菜二', coverImageUrl: 'https://cdn/2.jpg' } },
          ],
        },
        maxSetsPerOrder: 10,
      }),
    };

    const savedOrders = new Map<string, Order>();
    const orderRepository = {
      save:
        params.saveImpl ??
        jest.fn(async (order: Order) => {
          savedOrders.set(order.id, order);
          return order;
        }),
      findById: jest.fn(async (id: string) => savedOrders.get(id) ?? null),
    };

    const prisma = {
      order: {
        update: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };

    const service = new OrderService(
      orderRepository as any,
      { append: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { calculateShippingFeePreview: jest.fn() } as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      {
        findById: jest.fn().mockResolvedValue(snapshot),
        markAsUsed: jest.fn().mockResolvedValue(undefined),
        create: jest.fn(),
        deleteExpired: jest.fn(),
      } as any,
      prisma as any,
      undefined,
      undefined,
      packService as any,
      undefined, // legacy tastingPackStockService
      undefined, // weightGoalPlanService
      undefined, // waybillReceiptGuard
      bagStockService as any,
      autoProductionService as any,
    );

    return {
      service,
      bagStockService,
      autoProductionService,
      orderRepository,
      savedOrders,
    };
  }

  it('全现货下单：锁定 2袋×100g 规格、写入 promisedShippingDate、targetProductionDate=null，付款后触发 onTastingOrderPaid', async () => {
    const { service, bagStockService, autoProductionService } =
      buildOrderService({
        hasShortfall: false,
        estimatedShippingDate: '2026-12-15',
        targetProductionDate: null,
      });

    const order = await service.createOrderDraft({
      customerId: 'customer-1',
      type: OrderType.TASTING_PACK,
      snapshotId: 'snap-1',
    } as any);

    expect(order.type).toBe(OrderType.TASTING_PACK);
    expect(order.targetProductionDate).toBeNull();
    expect(order.promisedShippingDate?.toISOString().slice(0, 10)).toBe(
      '2026-12-15',
    );
    // 2 道菜 × 2 袋 × 2 套 = 8 袋 × 100g = 800g
    expect(order.items[0].packageCount).toBe(8);
    expect(order.items[0].quantityG).toBe(800);
    expect(bagStockService.reserveAndRecordShortfall).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: order.id,
        recipeIds: ['r1', 'r2'],
        sets: 2,
        bagsPerRecipe: 2,
      }),
    );

    order.transitionTo(OrderStatus.PENDING_PAYMENT);
    await service.processPayment(order.id, 'WECHAT_PAY', 'system', null, 'TX-1');
    expect(autoProductionService.onTastingOrderPaid).toHaveBeenCalledWith(
      order.id,
    );
  });

  it('缺货下单：不抛 409 售罄，写入 targetProductionDate 与 promisedShippingDate；未完工时拒绝发货', async () => {
    const { service, bagStockService } = buildOrderService({
      hasShortfall: true,
      estimatedShippingDate: '2026-12-17',
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
      consumeError: new BadRequestException(
        '该试吃装订单仍有缺口食谱正在制作中，完工入库后方可发货',
      ),
    });

    const order = await service.createOrderDraft({
      customerId: 'customer-1',
      type: OrderType.TASTING_PACK,
      snapshotId: 'snap-1',
    } as any);

    expect(order.targetProductionDate?.toISOString().slice(0, 10)).toBe(
      '2026-12-16',
    );
    expect(order.promisedShippingDate?.toISOString().slice(0, 10)).toBe(
      '2026-12-17',
    );

    order.transitionTo(OrderStatus.PENDING_PAYMENT);
    await service.processPayment(order.id, 'WECHAT_PAY', 'system', null, 'TX-2');

    await expect(
      service.shipOrder(order.id, {
        trackingNumber: 'SF123',
        carrierCode: 'SF',
      }),
    ).rejects.toThrow('正在制作中');
    expect(bagStockService.consumeOnShipment).toHaveBeenCalled();
  });

  it('取消试吃装订单时退回已锁定现货袋数，且不撤回任何 40 袋备货任务', async () => {
    const { service, bagStockService } = buildOrderService({
      hasShortfall: true,
      estimatedShippingDate: '2026-12-17',
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
    });

    const order = await service.createOrderDraft({
      customerId: 'customer-1',
      type: OrderType.TASTING_PACK,
      snapshotId: 'snap-1',
    } as any);

    await service.cancelOrder(order.id, '用户主动取消', 'customer', 'customer-1');
    expect(bagStockService.releaseForOrder).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: order.id }),
    );
  });

  it('订单落库失败时自动释放已锁定的 100g 试吃袋', async () => {
    const { service, bagStockService } = buildOrderService({
      saveImpl: jest.fn().mockRejectedValue(new Error('DB write error')),
    });

    await expect(
      service.createOrderDraft({
        customerId: 'customer-1',
        type: OrderType.TASTING_PACK,
        snapshotId: 'snap-1',
      } as any),
    ).rejects.toThrow('DB write error');

    expect(bagStockService.releaseForOrder).toHaveBeenCalled();
  });
});

describe('试吃装与多食谱订单 · 摘要与详情接口透出', () => {
  function buildOrdersController(params: {
    tastingPackCover?: string | null;
    shelfLifeMonths?: number;
  } = {}) {
    const prisma = {
      recipe: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      tastingPack: {
        findUnique: jest.fn().mockResolvedValue(
          params.tastingPackCover !== undefined
            ? { coverImageUrl: params.tastingPackCover }
            : null,
        ),
      },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      dogBreed: { findUnique: jest.fn().mockResolvedValue(null) },
    };

    const configService = {
      getConfig: jest.fn().mockResolvedValue({
        shelfLifeMonths: params.shelfLifeMonths ?? 6,
      }),
    };

    const controller = new OrdersController(
      { getOrderRefundRecords: jest.fn().mockResolvedValue([]) } as any,
      {
        getPaymentWindowForOrder: jest.fn().mockResolvedValue({}),
        getRefundStatusForOrder: jest.fn().mockResolvedValue(null),
      } as any,
      {} as any,
      prisma as any,
      {} as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      {} as any,
      { buildForOrder: jest.fn().mockResolvedValue(null) } as any,
      undefined,
      configService as any,
    );

    return { controller, prisma, configService };
  }

  it('mapOrderToSummaryDto 正确计算 2 套 5 味试吃单的 tastingPackSets、tastingPackCode、totalPackageCount 与封面回退', async () => {
    const { controller } = buildOrdersController({
      tastingPackCover: 'http://cdn.example.com/tp-cover.jpg',
    });

    const item = new OrderItem(
      'item-tp',
      'order-tp',
      null,
      {
        id: 'pack-1',
        kind: 'TASTING_PACK',
        name: '成犬经典5味试吃装',
        tastingPackCode: 'TP5MIX',
        bagsPerRecipe: 1,
        packSpecG: 100,
        dishes: [
          { recipeId: 'r1', name: '菜1', coverImageUrl: 'http://cdn/1.jpg' },
          { recipeId: 'r2', name: '菜2', coverImageUrl: null },
          { recipeId: 'r3', name: '菜3', coverImageUrl: null },
          { recipeId: 'r4', name: '菜4', coverImageUrl: null },
          { recipeId: 'r5', name: '菜5', coverImageUrl: null },
        ],
        items: [],
      } as any,
      1000,
      10,
      100,
      null,
      null,
      null,
      null,
      null,
      [{ packageSpecG: 100, packageCount: 10 }],
      null,
      'pack-1',
    );
    const order = buildOrder(OrderStatus.PAID, OrderType.TASTING_PACK, [item]);

    const summary = await (controller as any).mapOrderToSummaryDto(order);

    expect(summary.tastingPackCode).toBe('TP5MIX');
    expect(summary.tastingPackSets).toBe(2);
    expect(summary.totalPackageCount).toBe(10);
    expect(summary.firstItem?.tastingPackId).toBe('pack-1');
    expect(summary.firstItem?.recipeSnapshot?.coverImageUrl).toBe(
      'https://cdn.example.com/tp-cover.jpg',
    );
  });

  it('mapOrderToSummaryDto 对多食谱鲜食单返回 totalPackageCount、multiRecipeCount 与去重 multiRecipeIds（兼容 recipeId / id）', async () => {
    const { controller } = buildOrdersController();

    const item1 = new OrderItem(
      'item-1',
      'order-multi',
      'dog-1',
      { id: 'pk-1', recipeId: 'r-1', name: '菜一', items: [] } as any,
      700,
      7,
      100,
      null,
      100,
      null,
      null,
      null,
      [{ packageSpecG: 100, packageCount: 7 }],
    );
    const item2 = new OrderItem(
      'item-2',
      'order-multi',
      'dog-1',
      { id: 'r-2', name: '菜二', items: [] } as any,
      600,
      4,
      150,
      null,
      100,
      null,
      null,
      null,
      [{ packageSpecG: 150, packageCount: 4 }],
    );
    const item3 = new OrderItem(
      'item-3',
      'order-multi',
      'dog-1',
      { id: 'pk-1b', recipeId: 'r-1', name: '菜一重复', items: [] } as any,
      300,
      3,
      100,
      null,
      100,
      null,
      null,
      null,
      [{ packageSpecG: 100, packageCount: 3 }],
    );
    const order = buildOrder(OrderStatus.PAID, OrderType.FRESH_FOOD, [
      item1,
      item2,
      item3,
    ]);

    const summary = await (controller as any).mapOrderToSummaryDto(order);

    expect(summary.totalPackageCount).toBe(14);
    expect(summary.multiRecipeCount).toBe(3);
    expect(summary.multiRecipeIds).toEqual(['r-1', 'r-2']);
  });

  it('mapOrderToDto 对试吃装订单透出配置的 tastingPackShelfLifeMonths', async () => {
    const { controller } = buildOrdersController({ shelfLifeMonths: 9 });
    const order = buildOrder(OrderStatus.PAID, OrderType.TASTING_PACK, [
      buildPackItem(),
    ]);

    const dto = await (controller as any).mapOrderToDto(order);

    expect(dto.tastingPackShelfLifeMonths).toBe(9);
  });
});
