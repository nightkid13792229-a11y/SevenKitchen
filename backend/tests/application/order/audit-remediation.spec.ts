/**
 * 多食谱鲜食购物车与局部售后 · 全面审核问题回归测试集（TDD RED -> GREEN）
 */
jest.mock('uuid', () => {
  let seq = 0;
  return { v4: () => `audit-uuid-${++seq}` };
});

import { BadRequestException } from '@nestjs/common';
import { Order } from '../../../src/domain/order/order.entity';
import { OrderItem } from '../../../src/domain/order/order-item.entity';
import { PricingBreakdownSnapshot } from '../../../src/domain/order/pricing-breakdown-snapshot';
import {
  reconcileAmountsToTarget,
  resolveOrderItemPricingMap,
} from '../../../src/domain/order/order-item-pricing.util';
import {
  AftersaleType,
  OrderStatus,
  OrderType,
} from '../../../src/domain/order/enums';
import { ShippingFeeService } from '../../../src/domain/shipping/shipping-fee.service';
import { PackagingService } from '../../../src/domain/packaging/packaging.service';
import { PricingService } from '../../../src/domain/pricing/pricing.service';
import { OrderService } from '../../../src/application/order/order.service';
import { PurchasingService } from '../../../src/application/purchasing/purchasing.service';
import { WechatPaymentService } from '../../../src/application/payment/wechat-payment.service';
import { OrderCenterService } from '../../../src/application/order-center/order-center.service';
import { OrdersController } from '../../../src/interfaces/controllers/orders.controller';
import { AdminController } from '../../../src/interfaces/controllers/admin.controller';

function buildTwoDishOrderWithSharedIngredients(): Order {
  const itemA = new OrderItem(
    'oi-a',
    'ord-shared',
    'dog-1',
    {
      id: 'r-a-v1',
      recipeId: 'biz-r-a',
      name: '鸡胸南瓜餐',
      production_loss_rate: 1.05,
      items: [
        {
          id: 'ri-a-1',
          ingredient_id: 'ing-chicken',
          ingredient_name: '鸡胸肉',
          ingredient_type: 'FOOD',
          ratio_percent: 80,
        },
        {
          id: 'ri-a-2',
          ingredient_id: 'ing-pumpkin',
          ingredient_name: '南瓜',
          ingredient_type: 'FOOD',
          ratio_percent: 20,
        },
        {
          id: 'ri-a-3',
          ingredient_id: 'ing-calcium',
          ingredient_name: '碳酸钙',
          ingredient_type: 'SUPPLEMENT',
          amount_g: 5,
        },
      ],
    } as any,
    1000,
    10,
    100,
    null,
    200,
  );
  const itemB = new OrderItem(
    'oi-b',
    'ord-shared',
    'dog-1',
    {
      id: 'r-b-v1',
      recipeId: 'biz-r-b',
      name: '牛肉南瓜餐',
      production_loss_rate: 1.05,
      items: [
        {
          id: 'ri-b-1',
          ingredient_id: 'ing-beef',
          ingredient_name: '牛霖肉',
          ingredient_type: 'FOOD',
          ratio_percent: 80,
        },
        {
          id: 'ri-b-2',
          ingredient_id: 'ing-pumpkin',
          ingredient_name: '南瓜',
          ingredient_type: 'FOOD',
          ratio_percent: 20,
        },
        {
          id: 'ri-b-3',
          ingredient_id: 'ing-calcium',
          ingredient_name: '碳酸钙',
          ingredient_type: 'SUPPLEMENT',
          amount_g: 10,
        },
      ],
    } as any,
    2000,
    20,
    100,
    null,
    180,
  );

  // 模拟历史未打 orderItemId 标记的多食谱定价快照（含共用南瓜与碳酸钙）
  const snapshot = new PricingBreakdownSnapshot(
    120,
    15,
    20,
    5,
    160,
    270,
    30,
    300,
    null,
    'multiRecipeFreshFood_v2',
    new Date(),
    null,
    [
      {
        ingredientId: 'ing-chicken',
        name: '鸡胸肉',
        type: 'FOOD',
        amount: 0.84,
        netAmount: 0.8,
        purchaseAmount: 0.84,
        unit: 'kg',
        cost: 25,
      },
      {
        ingredientId: 'ing-pumpkin',
        name: '南瓜',
        type: 'FOOD',
        amount: 0.21,
        netAmount: 0.2,
        purchaseAmount: 0.21,
        unit: 'kg',
        cost: 3,
      },
      {
        ingredientId: 'ing-calcium',
        name: '碳酸钙',
        type: 'SUPPLEMENT',
        amount: 5.25,
        netAmount: 5,
        purchaseAmount: 5.25,
        supplementBasis: 'RAW_INPUT',
        unit: 'g',
        cost: 2,
      } as any,
      {
        ingredientId: 'ing-beef',
        name: '牛霖肉',
        type: 'FOOD',
        amount: 1.68,
        netAmount: 1.6,
        purchaseAmount: 1.68,
        unit: 'kg',
        cost: 80,
      },
      {
        ingredientId: 'ing-pumpkin',
        name: '南瓜',
        type: 'FOOD',
        amount: 0.42,
        netAmount: 0.4,
        purchaseAmount: 0.42,
        unit: 'kg',
        cost: 6,
      },
      {
        ingredientId: 'ing-calcium',
        name: '碳酸钙',
        type: 'SUPPLEMENT',
        amount: 10.5,
        netAmount: 10,
        purchaseAmount: 10.5,
        supplementBasis: 'RAW_INPUT',
        unit: 'g',
        cost: 4,
      } as any,
    ],
    270,
    1,
    0,
    300,
    [
      {
        orderItemId: 'oi-a',
        recipeId: 'biz-r-a',
        recipeName: '鸡胸南瓜餐',
        quantityG: 1000,
        packageCount: 10,
        packageSpecG: 100,
        baseProductPrice: 90,
        shippingShare: 10,
        itemOriginalTotal: 100,
        discountRate: 1,
        discountTag: '',
        discountAmount: 0,
        itemDisplayTotal: 100,
      },
      {
        orderItemId: 'oi-b',
        recipeId: 'biz-r-b',
        recipeName: '牛肉南瓜餐',
        quantityG: 2000,
        packageCount: 20,
        packageSpecG: 100,
        baseProductPrice: 180,
        shippingShare: 20,
        itemOriginalTotal: 200,
        discountRate: 1,
        discountTag: '',
        discountAmount: 0,
        itemDisplayTotal: 200,
      },
    ],
  );

  const order = new Order(
    'ord-shared',
    'cust-1',
    OrderStatus.COMPLETED,
    OrderType.FRESH_FOOD,
    new Date(),
    new Date(),
    new Date(),
    270,
    30,
    300,
    [itemA, itemB],
    300,
    snapshot,
    'dog-1',
    'addr-1',
  );
  order.completedAt = new Date();
  order.orderNo = 'SK20261227-100';
  order.requiresSousVide = true;
  order.paymentMethod = 'WECHAT_PAY';
  order.paymentStatus = 'SUCCESS';
  order.paidAt = new Date();
  return order;
}

describe('Backend Audit Remediation Regression Suite', () => {
  it('BC1 + BM1: 局部重做单继承低温慢煮标记，且采购清单只核算被重做食谱的原料（不把未重做食谱的共用南瓜/钙粉算入）', async () => {
    const original = buildTwoDishOrderWithSharedIngredients();
    original.applyForAftersale(AftersaleType.REMAKE, '鸡胸餐破袋', [], ['oi-a']);

    const savedOrders: Order[] = [];
    const orderRepository: any = {
      findById: jest.fn(async (id: string) => {
        if (id === original.id) return original;
        return savedOrders.find((o) => o.id === id) ?? null;
      }),
      save: jest.fn(async (ord: Order) => {
        const idx = savedOrders.findIndex((o) => o.id === ord.id);
        if (idx >= 0) savedOrders[idx] = ord;
        else savedOrders.push(ord);
        return ord;
      }),
    };

    const orderService = new OrderService(
      orderRepository,
      { append: jest.fn(), findByOrderId: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { order: { findMany: jest.fn().mockResolvedValue([]) } } as any,
    );

    const remakeOrder = await orderService.createRemakeOrderFrom(
      original.id,
      'admin-1',
      new Date('2026-12-28T00:00:00.000Z'),
      ['oi-a'],
    );

    expect(remakeOrder.requiresSousVide).toBe(true);

    // 即使走 PurchasingService 回退原单快照路径，也绝不能把牛肉餐的南瓜（0.42kg）和钙粉（10.5g）算进重做单
    const legacyRemakeWithoutOwnSnapshot = Object.assign(
      Object.create(Object.getPrototypeOf(remakeOrder)),
      remakeOrder,
      { pricingBreakdownSnapshot: null },
    );
    const purchasingService = new PurchasingService(
      orderRepository,
      { append: jest.fn() } as any,
      {
        findByIds: jest.fn().mockResolvedValue([
          { id: 'ing-chicken', name: '鸡胸肉', type: 'FOOD', baseUnit: 'G', getUnitCost: () => 0.03 },
          { id: 'ing-pumpkin', name: '南瓜', type: 'FOOD', baseUnit: 'G', getUnitCost: () => 0.01 },
          { id: 'ing-calcium', name: '碳酸钙', type: 'SUPPLEMENT', baseUnit: 'G', getUnitCost: () => 0.4 },
          { id: 'ing-beef', name: '牛霖肉', type: 'FOOD', baseUnit: 'G', getUnitCost: () => 0.05 },
        ]),
      } as any,
      { recommend: jest.fn(), batchFindActive: jest.fn().mockResolvedValue(new Map()) } as any,
      { getAvailabilityByIngredientIds: jest.fn().mockResolvedValue(new Map()) } as any,
      {
        batchFindActive: jest.fn().mockResolvedValue({}),
        batchListActiveByIngredientIds: jest.fn().mockResolvedValue(new Map()),
      } as any,
      { findMany: jest.fn() } as any,
      { create: jest.fn() } as any,
      {} as any,
      {
        procurementSku: { findMany: jest.fn().mockResolvedValue([]) },
        inventoryInTransit: { findMany: jest.fn().mockResolvedValue([]) },
      } as any,
    );

    const reqs = await (purchasingService as any).calculatePurchaseRequirementsFromOrders([
      legacyRemakeWithoutOwnSnapshot,
    ]);
    const pumpkinReq = reqs.find((r: any) => r.ingredientId === 'ing-pumpkin');
    const calciumReq = reqs.find((r: any) => r.ingredientId === 'ing-calcium');
    const beefReq = reqs.find((r: any) => r.ingredientId === 'ing-beef');

    expect(beefReq).toBeUndefined();
    expect(pumpkinReq?.grossQuantityNeeded ?? pumpkinReq?.quantityNeeded).toBeCloseTo(0.21, 3);
    expect(calciumReq?.grossQuantityNeeded ?? calciumReq?.quantityNeeded).toBeCloseTo(5.25, 3);
  });

  it('BC2 + Admin C3: 同轮售后连点幂等防重复打款；上一笔部分退款仍在 PROCESSING 时拒绝发起第二笔部分退款', async () => {
    const records: any[] = [];
    const prismaMock: any = {
      order: {
        findUnique: jest.fn(async () => ({
          id: 'ord-pay-1',
          orderNo: 'SK20261227-101',
          type: 'FRESH_FOOD',
          status: OrderStatus.AFTERSALE,
          amountTotal: 300,
          paymentStatus: 'SUCCESS',
          paidAt: new Date(),
          paymentMethod: 'WECHAT_PAY',
          transactionId: 'wx-tx-101',
        })),
      },
      orderRefundRecord: {
        findFirst: jest.fn(async ({ where }: any) => {
          const list = [...records].reverse();
          if (where?.aftersaleCycleKey) {
            return (
              list.find(
                (r) =>
                  r.orderId === where.orderId &&
                  r.aftersaleCycleKey === where.aftersaleCycleKey,
              ) ?? null
            );
          }
          if (where?.success === true) {
            return list.find((r) => r.orderId === where.orderId && r.success) ?? null;
          }
          return list.find((r) => r.orderId === where.orderId) ?? null;
        }),
        findMany: jest.fn(async () => [...records]),
        aggregate: jest.fn(async () => ({
          _sum: {
            amount: records
              .filter((r) => r.success)
              .reduce((s, r) => s + Number(r.amount), 0),
          },
        })),
        create: jest.fn(async ({ data }: any) => {
          const rec = { id: `rec-${records.length + 1}`, ...data };
          records.push(rec);
          return rec;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const found = records.find((r) => r.id === where.id);
          if (found) Object.assign(found, data);
          return found;
        }),
      },
      orderOfflineRefund: {
        aggregate: jest.fn(async () => ({ _sum: { amount: 0 } })),
      },
      orderSettlementAdjustment: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn(async ({ create }: any) => ({ id: 'adj-1', ...create })),
        create: jest.fn(async ({ data }: any) => ({ id: 'adj-1', ...data })),
        update: jest.fn(async ({ data }: any) => ({ id: 'adj-1', ...data })),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'admin-1', nickname: '老板' }),
      },
    };

    const paymentService = new WechatPaymentService(
      prismaMock,
      {} as any,
      {} as any,
      {} as any,
    );
    jest
      .spyOn(paymentService as any, 'getRuntimePaymentConfig')
      .mockResolvedValue({ allowRefund: true, mchId: 'mch' });
    jest.spyOn(paymentService as any, 'assertConfigReady').mockImplementation(() => {});
    const sendSpy = jest
      .spyOn(paymentService as any, 'callWechatPay')
      .mockResolvedValue({
        status: 'PROCESSING',
        refund_id: 'wx-ref-processing-1',
      });

    // 第 1 轮售后：发起 ¥100 部分退款，微信返回 PROCESSING
    const r1 = await paymentService.createRefund({
      orderId: 'ord-pay-1',
      amount: 100,
      reason: '第1道菜退款',
      adminId: 'admin-1',
      source: 'AFTERSALE_APPROVE',
      aftersaleCycleKey: 'ord-pay-1:2026-12-27T01:00:00.000Z',
      orderItemIds: ['oi-a'],
    } as any);
    expect(r1.reused).toBe(false);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // 同一轮售后网络超时连点重试：幂等复用第 1 笔记录，绝不二次调微信打款
    const r1Retry = await paymentService.createRefund({
      orderId: 'ord-pay-1',
      amount: 100,
      reason: '第1道菜退款',
      adminId: 'admin-1',
      source: 'AFTERSALE_APPROVE',
      aftersaleCycleKey: 'ord-pay-1:2026-12-27T01:00:00.000Z',
      orderItemIds: ['oi-a'],
    } as any);
    expect(r1Retry.reused).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // 第 2 轮新售后：此时第 1 笔仍在 PROCESSING，必须明确报错拦截，绝不能静默复用第 1 笔记录把第 2 轮售后关掉！
    await expect(
      paymentService.createRefund({
        orderId: 'ord-pay-1',
        amount: 200,
        reason: '第2道菜退款',
        adminId: 'admin-1',
        source: 'AFTERSALE_APPROVE',
        aftersaleCycleKey: 'ord-pay-1:2026-12-27T02:00:00.000Z',
        orderItemIds: ['oi-b'],
      } as any),
    ).rejects.toThrow(/处理中/);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('BC3 + BI3 + Admin I7: 首道菜重做排产期间允许顾客为同单另一道菜申请售后，禁止对已重做/已退款同菜重复申请，且全部重做单均完成后才将原单结案', async () => {
    const original = buildTwoDishOrderWithSharedIngredients();
    const savedOrders: Order[] = [original];
    const orderRepository: any = {
      findById: jest.fn(async (id: string) => savedOrders.find((o) => o.id === id) ?? null),
      save: jest.fn(async (ord: Order) => {
        const idx = savedOrders.findIndex((o) => o.id === ord.id);
        if (idx >= 0) savedOrders[idx] = ord;
        else savedOrders.push(ord);
        return ord;
      }),
    };
    const prismaMock: any = {
      order: {
        findMany: jest.fn(async ({ where }: any) => {
          if (where?.remakeFromOrderId) {
            return savedOrders
              .filter(
                (o) =>
                  o.remakeFromOrderId === where.remakeFromOrderId &&
                  o.status !== OrderStatus.CANCELLED,
              )
              .map((o) => ({
                id: o.id,
                orderNo: o.orderNo,
                status: o.status,
                remakeSourceOrderItemIds: o.remakeSourceOrderItemIds,
              }));
          }
          return [];
        }),
        count: jest.fn(async ({ where }: any) => {
          return savedOrders.filter(
            (o) =>
              o.remakeFromOrderId === where.remakeFromOrderId &&
              (!where.id?.not || o.id !== where.id.not) &&
              !where.status?.notIn?.includes(o.status),
          ).length;
        }),
      },
      orderRefundRecord: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const orderService = new OrderService(
      orderRepository,
      { append: jest.fn(), findByOrderId: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      prismaMock,
    );

    // 1. 顾客对 oi-a 申请重做，后台批准生成重做单 R1
    await orderService.applyForAftersale(
      original.id,
      original.customerId,
      AftersaleType.REMAKE,
      '鸡胸餐漏气',
      [],
      ['oi-a'],
    );
    const afterR1 = await orderService.resolveAftersale(
      original.id,
      'remade',
      'admin-1',
      '安排重做鸡胸餐',
      'ADMIN',
      new Date('2026-12-28T00:00:00.000Z'),
      undefined,
      { orderItemIds: ['oi-a'] },
    );
    const remake1: Order = (afterR1 as any).__remakeOrder;
    expect(remake1).toBeDefined();
    expect(original.status).toBe(OrderStatus.AFTERSALE);

    // 2. R1 仍在排产中，顾客尝试对已重做的 oi-a 再次提售后 → 必须拒绝
    await expect(
      orderService.applyForAftersale(
        original.id,
        original.customerId,
        AftersaleType.REFUND,
        '想再退一次鸡胸餐',
        [],
        ['oi-a'],
      ),
    ).rejects.toThrow();

    // 3. R1 仍在排产中，顾客对未补偿过的另一道菜 oi-b 提重做售后 → 必须放行！
    await orderService.applyForAftersale(
      original.id,
      original.customerId,
      AftersaleType.REMAKE,
      '牛肉餐也漏气',
      [],
      ['oi-b'],
    );
    const afterR2 = await orderService.resolveAftersale(
      original.id,
      'remade',
      'admin-1',
      '安排重做牛肉餐',
      'ADMIN',
      new Date('2026-12-29T00:00:00.000Z'),
      undefined,
      { orderItemIds: ['oi-b'] },
    );
    const remake2: Order = (afterR2 as any).__remakeOrder;
    expect(remake2).toBeDefined();

    // 4. R1 先送达完成，此时 R2 仍在 PAID/生产中 → 原单必须保持 AFTERSALE，不能提前关单！
    remake1.status = OrderStatus.SHIPPED;
    await orderService.completeOrder(remake1.id, 'system');
    expect(original.status).toBe(OrderStatus.AFTERSALE);

    // 5. R2 也送达完成后 → 原单才自动结案为 COMPLETED！
    remake2.status = OrderStatus.SHIPPED;
    await orderService.completeOrder(remake2.id, 'system');
    expect(original.status).toBe(OrderStatus.COMPLETED);
  });

  it('BI2 + BI4 + BM2: 运费计算彻底零固定增值费；人工改价/自用 0 元单自动按比例重算各菜 itemDisplayTotal；负尾差轮询平摊', () => {
    const shippingFeeService = new ShippingFeeService();
    const tpl = {
      id: 'tpl-1',
      name: '顺丰冷链',
      baseWeightKg: 3,
      baseFee: 18,
      stepWeightKg: 1,
      stepFee: 4,
      vasFeePerOrder: 3.0, // 即使历史模板残存 3 元增值费，也绝不再叠加
      isActive: true,
    };
    expect(
      shippingFeeService.calculateShippingFee({ totalWeightG: 2000 }, tpl).amountShipping,
    ).toBe(18);
    expect(
      shippingFeeService.calculateParcelizedShippingFee([2000, 2000], tpl).amountShipping,
    ).toBe(36);

    // 负尾差轮询扣减，不把 2 分钱全部扣在第 1 道菜上
    expect(reconcileAmountsToTarget([10.0, 10.0, 10.0], 29.98)).toEqual([
      9.99, 9.99, 10.0,
    ]);

    // 客服把 ¥300 的两菜订单人工改价为 ¥240 后，resolveOrderItemPricingMap 必须按比例重算为 ¥80 + ¥160 = ¥240
    const order = buildTwoDishOrderWithSharedIngredients();
    order.amountTotal = 240;
    const adjustedMap = resolveOrderItemPricingMap(order);
    expect(adjustedMap.get('oi-a')?.itemDisplayTotal).toBe(80);
    expect(adjustedMap.get('oi-b')?.itemDisplayTotal).toBe(160);

    // 内部自用 0 元单各菜显示 ¥0.00
    order.amountTotal = 0;
    const selfUseMap = resolveOrderItemPricingMap(order);
    expect(selfUseMap.get('oi-a')?.itemDisplayTotal).toBe(0);
    expect(selfUseMap.get('oi-b')?.itemDisplayTotal).toBe(0);
  });

  it('Admin C2 + I8 + I10: 局部退款回到 COMPLETED 后订单 DTO 仍保留退款汇总；第二笔失败不被第一笔成功遮盖；订单中心展示多食谱总袋数与售后重做标签', async () => {
    const order = buildTwoDishOrderWithSharedIngredients(); // status = COMPLETED, WECHAT_PAY
    const refundRecords = [
      {
        id: 'rec-2',
        orderId: order.id,
        outRefundNo: 'REF-2',
        amount: 200,
        status: 'ABNORMAL',
        statusText: '退款异常',
        success: false,
        orderItemIds: ['oi-b'],
        createdAt: new Date('2026-12-27T02:00:00Z'),
        updatedAt: new Date('2026-12-27T02:00:00Z'),
      },
      {
        id: 'rec-1',
        orderId: order.id,
        outRefundNo: 'REF-1',
        amount: 100,
        status: 'SUCCESS',
        statusText: '退款成功',
        success: true,
        orderItemIds: ['oi-a'],
        successTime: new Date('2026-12-27T01:05:00Z'),
        createdAt: new Date('2026-12-27T01:00:00Z'),
        updatedAt: new Date('2026-12-27T01:05:00Z'),
      },
    ];

    const orderService = new OrderService(
      { findById: jest.fn().mockResolvedValue(order) } as any,
      { append: jest.fn(), findByOrderId: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        order: { findMany: jest.fn().mockResolvedValue([]) },
        orderRefundRecord: { findMany: jest.fn().mockResolvedValue(refundRecords) },
        orderOfflineRefund: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
      } as any,
    );

    // I8: 最新第 2 笔退款异常时，refundStatus 必须暴露 ABNORMAL（success: false），不能被第 1 笔成功掩盖
    const refundStatus = await orderService.getOrderRefundStatus(order.id);
    expect(refundStatus?.success).toBe(false);
    expect(refundStatus?.status).toBe('ABNORMAL');

    // Admin C2: COMPLETED 状态下 OrdersController.mapOrderToDto 仍返回 totalRefunded = 100 和 refundedOrderItemIds = ['oi-a']
    const controller = new OrdersController(
      orderService,
      {} as any,
      {} as any,
      {
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'cust-1', nickname: '陈总', phone: '13800000000', avatarUrl: null }) },
        order: { findMany: jest.fn().mockResolvedValue([]) },
        orderOfflineRefund: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
      } as any,
      { findById: jest.fn().mockResolvedValue(order) } as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      { build: jest.fn().mockResolvedValue(null) } as any,
    );
    const dto: any = await (controller as any).mapOrderToDto(order);
    expect(dto.refundSummary.totalRefunded).toBe(100);
    expect(dto.refundRecords).toHaveLength(2);
    expect(dto.refundedOrderItemIds).toEqual(['oi-a']);

    // I10: OrderCenterService 查询鲜食明细不设 take: 1，并把重做单标为「售后重做」
    const ocPrisma: any = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'remake-ord-1',
            orderNo: 'SK-REMAKE-01',
            customerId: 'cust-1',
            status: 'PAID',
            type: 'FRESH_FOOD',
            amountTotal: 0,
            remakeFromOrderId: 'ord-shared',
            reshipFromOrderId: null,
            createdAt: new Date('2026-12-27T01:00:00Z'),
            paidAt: new Date('2026-12-27T01:00:00Z'),
            targetProductionDate: new Date('2026-12-28T00:00:00Z'),
            dogId: 'dog-1',
            dog: { name: '赛文' },
            items: [
              { id: 'i1', recipeSnapshot: { name: '鸡胸餐' }, packageCount: 10, packageSpecG: 100 },
              { id: 'i2', recipeSnapshot: { name: '牛肉餐' }, packageCount: 15, packageSpecG: 100 },
            ],
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
      customRecipeOrder: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      supplementOrder: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      aftersaleCase: { findMany: jest.fn().mockResolvedValue([]) },
      customRecipeAftersale: { findMany: jest.fn().mockResolvedValue([]) },
      orderRefundRecord: { findMany: jest.fn().mockResolvedValue([]) },
      orderOfflineRefund: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'cust-1', nickname: '陈总', phone: '13800000000' }]) },
    };
    const ocService = new OrderCenterService(ocPrisma);
    const ocList = await ocService.list({ pageSize: 20 });
    expect(ocPrisma.order.findMany.mock.calls[0][0].select.items.take).toBeUndefined();
    expect(ocList.items[0].recipeName).toBe('鸡胸餐 等2道');
    expect(ocList.items[0].packageCount).toBe(25);
    expect(ocList.items[0].subtypeLabel).toBe('售后重做');
  });

  it('BC4 + BI1 + BI5 + BI6 + Admin I5/I6: 多食谱改单菜分装保留其余菜品营收与原料、单品超6箱拦截、多食谱切配方式转文字、复购升级版不串用首菜食量、后台详情含价格快照', async () => {
    const packagingMock: any = {
      calculatePackagingCost: jest.fn(async (totalPacks: number, specG: number, netWeightG: number) =>
        packagingMock.calculatePackagingCostForPlan(
          [{ packageSpecG: specG, packageCount: totalPacks }],
          netWeightG,
        ),
      ),
      calculatePackagingCostForPlan: jest.fn(async (plan: any[], netWeightG: number) => {
        const totalPacks = plan.reduce((s, p) => s + p.packageCount, 0);
        const parcelWeightsG: number[] = [];
        let rem = netWeightG;
        while (rem > 0) {
          const alloc = Math.min(rem, 5000);
          parcelWeightsG.push(alloc + 600);
          rem -= alloc;
        }
        return {
          cost: totalPacks * 0.5 + parcelWeightsG.length * 10,
          weightG: parcelWeightsG.length * 600,
          parcelWeightsG,
          breakdown: {
            perPackConsumables: {
              vacuumBagName: '真空袋',
              vacuumBagSpec: '15x20cm',
              labelName: '标签',
              labelSpec: 'standard',
              vacuumBagCostPerPack: 0.3,
              labelCostPerPack: 0.2,
              vacuumBagTotalCost: totalPacks * 0.3,
              labelTotalCost: totalPacks * 0.2,
              totalCost: totalPacks * 0.5,
              weightPerPack: 2,
              vacuumBagsCount: totalPacks,
              labelsCount: totalPacks,
            },
            shippingContainers: parcelWeightsG.map((w) => ({
              boxName: '3号泡沫箱',
              boxSpec: '5kg',
              thermalBagName: '保温袋',
              thermalBagSpec: '标准',
              icePacks: 4,
              cost: 10,
              weight: 600,
              allocatedFoodWeightG: w - 600,
              parcelGrossWeightG: w,
            })),
          },
        };
      }),
    };
    const pricingService = new PricingService({} as any, packagingMock as any);
    const shippingFeeService = new ShippingFeeService();
    const tpl = {
      id: 'tpl-1',
      name: '顺丰冷链',
      baseWeightKg: 3,
      baseFee: 18,
      stepWeightKg: 1,
      stepFee: 4,
      vasFeePerOrder: 0,
      isActive: true,
    };

    const recipesById: Record<string, any> = {
      'r-a-v2': {
        id: 'r-a-v2',
        recipeId: 'biz-r-a',
        name: '鸡胸餐V2',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1400,
        productionLossRate: 1.05,
        batchLaborHours: 2,
        items: [
          {
            id: 'ri-a',
            ingredientId: 'ing-chicken',
            preparationMethod: '11111111-1111-1111-1111-111111111111',
            ratioPercent: 100,
          },
        ],
      },
      'r-b-v2': {
        id: 'r-b-v2',
        recipeId: 'biz-r-b',
        name: '牛肉餐V2',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 2000,
        productionLossRate: 1.05,
        batchLaborHours: 2,
        items: [
          {
            id: 'ri-b',
            ingredientId: 'ing-beef',
            preparationMethod: '22222222-2222-2222-2222-222222222222',
            ratioPercent: 100,
          },
        ],
      },
    };
    const ingredientsById: Record<string, any> = {
      'ing-chicken': {
        id: 'ing-chicken',
        name: '鸡胸肉',
        type: 'FOOD',
        baseUnit: 'G',
        properties: { edible_yield_rate: 1 },
        getEdibleYieldRate: () => 1,
        getUnitCost: () => 0.03,
      },
      'ing-beef': {
        id: 'ing-beef',
        name: '牛霖肉',
        type: 'FOOD',
        baseUnit: 'G',
        properties: { edible_yield_rate: 1 },
        getEdibleYieldRate: () => 1,
        getUnitCost: () => 0.06,
      },
    };

    const dog = {
      id: 'dog-1',
      ownerId: 'cust-1',
      mealsPerDay: 2,
      dailyEnergyKcal: 400,
      cachedTargetFoodKcal: 400,
      calculateDailyEnergy: () => 400,
    };

    // 历史原单：第 0 道菜是低热量鸡胸餐（dailyIntakeG = 350），第 1 道菜是牛肉餐 v1（dailyIntakeG = 200）
    const historicalOrder = new Order(
      'ord-hist-1',
      'cust-1',
      OrderStatus.COMPLETED,
      OrderType.FRESH_FOOD,
      new Date(),
      new Date(),
      new Date(),
      200,
      20,
      220,
      [
        new OrderItem(
          'hist-0',
          'ord-hist-1',
          'dog-1',
          { id: 'r-a-v1', recipeId: 'biz-r-a', name: '鸡胸餐V1', items: [] } as any,
          5250,
          30,
          175,
          null,
          350,
        ),
        new OrderItem(
          'hist-1',
          'ord-hist-1',
          'dog-1',
          { id: 'r-b-v1', recipeId: 'biz-r-b', name: '牛肉餐V1', items: [] } as any,
          3000,
          30,
          100,
          null,
          200,
        ),
      ],
      220,
      undefined,
      'dog-1',
      'addr-1',
    );

    const editableMultiOrder = buildTwoDishOrderWithSharedIngredients();
    editableMultiOrder.status = OrderStatus.PENDING_PAYMENT;
    editableMultiOrder.paymentStatus = null;
    editableMultiOrder.paidAt = null;
    (editableMultiOrder.items[0]!.recipeSnapshot as any).id = 'r-a-v2';
    (editableMultiOrder.items[1]!.recipeSnapshot as any).id = 'r-b-v2';

    let updatedOrderData: any = null;
    const prismaMock: any = {
      preparationMethod: {
        findMany: jest.fn().mockResolvedValue([
          { id: '11111111-1111-1111-1111-111111111111', name: '切丁' },
          { id: '22222222-2222-2222-2222-222222222222', name: '绞碎' },
        ]),
      },
      order: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id === editableMultiOrder.id) {
            return {
              ...editableMultiOrder,
              items: editableMultiOrder.items,
            };
          }
          return null;
        }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(async ({ data }: any) => {
          updatedOrderData = data;
          return { ...editableMultiOrder, ...data };
        }),
      },
      orderItem: {
        findUnique: jest.fn(async ({ where }: any) =>
          editableMultiOrder.items.find((it) => it.id === where.id) ?? null,
        ),
        findMany: jest.fn(async () => editableMultiOrder.items),
        update: jest.fn(async ({ where, data }: any) => ({
          ...editableMultiOrder.items.find((it) => it.id === where.id),
          ...data,
        })),
      },
    };

    let savedSnapshotArg: any = null;
    const orderService = new OrderService(
      {
        findById: jest.fn(async (id: string) => {
          if (id === 'ord-hist-1') return historicalOrder;
          if (id === editableMultiOrder.id) return editableMultiOrder;
          return null;
        }),
      } as any,
      { append: jest.fn(), findByOrderId: jest.fn().mockResolvedValue([]) } as any,
      {
        findById: jest.fn(async (id: string) => recipesById[id] ?? null),
        findLatestPublicById: jest.fn(async (id: string) => recipesById[id] ?? null),
      } as any,
      {
        findByIds: jest.fn(async (ids: string[]) =>
          ids.map((id) => ingredientsById[id]).filter(Boolean),
        ),
      } as any,
      { findById: jest.fn().mockResolvedValue(dog) } as any,
      pricingService,
      {
        getGlobalConfig: jest.fn().mockResolvedValue({
          laborHourlyRate: 30,
          overheadCostPerKg: 2,
          defaultBatchCapacityG: 10000,
          targetBatchUtilization: 0.8,
          targetMargin: 0.4,
          targetMarginPercent: 40,
          minOrderWeightG: 1000,
          defaultProductLabelId: null,
          defaultIcePackId: null,
          packagingDeductionConfig: null,
          cycleDiscount15Days: 0.98,
          cycleDiscount30Days: 0.95,
        }),
      } as any,
      {
        calculateShippingFeePreview: jest.fn(async (input: any) => {
          if (Array.isArray(input.parcelWeightsG) && input.parcelWeightsG.length > 0) {
            return shippingFeeService.calculateParcelizedShippingFee(
              input.parcelWeightsG,
              tpl,
            );
          }
          return shippingFeeService.calculateShippingFee(
            { totalWeightG: input.totalWeightG },
            tpl,
          );
        }),
      } as any,
      { findById: jest.fn().mockResolvedValue({ id: 'addr-1', userId: 'cust-1' }) } as any,
      {
        create: jest.fn(async (s: any) => {
          savedSnapshotArg = s;
          return { id: 'snap-1', ...s };
        }),
      } as any,
      prismaMock,
    );

    // BI5 + BI6: quoteMultiRecipeOrder 将切配方式转为「切丁/绞碎」，且牛肉餐升级到 v2 后仍按 biz-r-b 匹配历史 200g/天（拿到 15 天 98 折，不被首菜 350g/天吞掉折扣！）
    const multiQuote = await orderService.quoteMultiRecipeOrder('cust-1', {
      dogId: 'dog-1',
      useBaselineEnergy: true,
      repurchaseOrderId: 'ord-hist-1',
      items: [
        {
          recipeId: 'r-b-v2',
          quantityG: 3000,
          packageCount: 30,
          packageSpecG: 100,
          cycleDays: 15,
        },
      ],
    });
    expect(multiQuote.items[0]?.discountRate).toBe(0.98);
    expect(
      savedSnapshotArg?.pricingResult?.costBreakdown?.ingredientDetails?.[0]
        ?.preparationMethod,
    ).toBe('绞碎');

    // BI1: 单品鲜食超 6 个泡沫箱（36000g = 8 箱）时，下单快照报价必须拦截
    await expect(
      orderService.previewPricing({
        customerId: 'cust-1',
        dogId: 'dog-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'r-a-v2',
            quantityG: 36000,
            packageCount: 72,
            packageSpecG: 500,
          },
        ],
      } as any),
    ).rejects.toThrow(/6/);

    // BC4: 修改未付款两道菜订单中第 1 道菜的分装方案时，重算总价必须包含第 2 道牛肉餐（远大于单道鸡胸餐价格），且保留两道菜全部原料明细！
    const singleDishPreview = await orderService.previewPricing({
      customerId: 'cust-1',
      dogId: 'dog-1',
      type: OrderType.FRESH_FOOD,
      pricingPurpose: 'PREVIEW_ONLY' as any,
      items: [
        {
          recipeId: 'r-a-v2',
          quantityG: 1200,
          packageCount: 6,
          packageSpecG: 200,
          packagePlan: [{ packageSpecG: 200, packageCount: 6 }],
        },
      ],
    } as any);
    const updateRes = await orderService.updateOrderItemPackagePlan(
      editableMultiOrder.id,
      'oi-a',
      [{ packageSpecG: 200, packageCount: 6 }],
    );
    expect(updateRes.pricingEffect.recalculatedAmountTotal).toBeGreaterThan(
      singleDishPreview.amountTotal + 50,
    );
    const savedIngIds = (
      updatedOrderData?.pricingBreakdownSnapshot?.ingredientDetails ?? []
    ).map((d: any) => d.ingredientId);
    expect(savedIngIds).toEqual(expect.arrayContaining(['ing-chicken', 'ing-beef']));

    // Admin I5/I6: AdminController.mapOrderToAdminDto 返回 pricingBreakdownSnapshot 与 remakeFromOrderId
    const adminCtrl = new AdminController(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        getOrderRefundStatus: jest.fn().mockResolvedValue(null),
        getOrderRefundRecords: jest.fn().mockResolvedValue([]),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        user: { findUnique: jest.fn().mockResolvedValue(null) },
        dog: { findUnique: jest.fn().mockResolvedValue(null) },
        address: { findUnique: jest.fn().mockResolvedValue(null) },
        order: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
        orderOperationLog: { findMany: jest.fn().mockResolvedValue([]) },
        orderOfflineRefund: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    editableMultiOrder.remakeFromOrderId = 'ord-parent-99';
    const adminDto: any = await (adminCtrl as any).mapOrderToAdminDto(editableMultiOrder);
    expect(adminDto.pricingBreakdownSnapshot).toBeDefined();
    expect(adminDto.remakeFromOrderId).toBe('ord-parent-99');
  });
});

