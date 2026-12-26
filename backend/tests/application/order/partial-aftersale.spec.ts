/**
 * 多食谱鲜食「局部售后」与分次原路退款单元测试
 */
jest.mock('uuid', () => {
  let seq = 0;
  return { v4: () => `mock-uuid-${++seq}` };
});

import { BadRequestException } from '@nestjs/common';
import { Order } from '../../../src/domain/order/order.entity';
import { OrderItem } from '../../../src/domain/order/order-item.entity';
import { PricingBreakdownSnapshot } from '../../../src/domain/order/pricing-breakdown-snapshot';
import { AftersaleType, OrderStatus, OrderType } from '../../../src/domain/order/enums';
import { ValidationError } from '../../../src/domain/common/errors';
import { OrderService } from '../../../src/application/order/order.service';
import { WechatPaymentService } from '../../../src/application/payment/wechat-payment.service';

function buildMultiDishDeliveredOrder(): Order {
  const itemA = new OrderItem(
    'oi-a',
    'ord-1',
    'dog-1',
    { id: 'r-a', recipeId: 'r-a', name: '鸡胸餐', items: [] } as any,
    1500,
    15,
    100,
    null,
    200,
  );
  const itemB = new OrderItem(
    'oi-b',
    'ord-1',
    'dog-1',
    { id: 'r-b', recipeId: 'r-b', name: '牛肉餐', items: [] } as any,
    1000,
    10,
    100,
    null,
    180,
  );
  const snapshot = new PricingBreakdownSnapshot(
    60,
    12,
    15,
    3,
    90,
    180,
    20,
    200,
    null,
    'multiRecipeFreshFood_v2',
    new Date(),
    null,
    [],
    180,
    1,
    0,
    200,
    [
      {
        orderItemId: 'oi-a',
        recipeId: 'r-a',
        recipeName: '鸡胸餐',
        quantityG: 1500,
        packageCount: 15,
        packageSpecG: 100,
        baseProductPrice: 108,
        shippingShare: 12,
        itemOriginalTotal: 120,
        discountRate: 1,
        discountTag: '',
        discountAmount: 0,
        itemDisplayTotal: 120,
      },
      {
        orderItemId: 'oi-b',
        recipeId: 'r-b',
        recipeName: '牛肉餐',
        quantityG: 1000,
        packageCount: 10,
        packageSpecG: 100,
        baseProductPrice: 72,
        shippingShare: 8,
        itemOriginalTotal: 80,
        discountRate: 1,
        discountTag: '',
        discountAmount: 0,
        itemDisplayTotal: 80,
      },
    ],
  );
  const order = new Order(
    'ord-1',
    'cust-1',
    OrderStatus.COMPLETED,
    OrderType.FRESH_FOOD,
    new Date(),
    new Date(),
    new Date(),
    180,
    20,
    200,
    [itemA, itemB],
    200,
    snapshot,
    'dog-1',
    'addr-1',
  );
  order.completedAt = new Date();
  order.orderNo = 'SK20261227-001';
  return order;
}

describe('多食谱局部售后：申请、局部重做与局部退款结案', () => {
  it('顾客勾选单道问题食谱提交售后时记录 aftersaleOrderItemIds，传非法明细 ID 时拒绝', () => {
    const order = buildMultiDishDeliveredOrder();
    expect(() =>
      order.applyForAftersale(AftersaleType.REMAKE, '漏气', [], ['oi-not-exist']),
    ).toThrow(ValidationError);

    order.applyForAftersale(AftersaleType.REMAKE, '牛肉餐破袋', [], ['oi-b']);
    expect(order.status).toBe(OrderStatus.AFTERSALE);
    expect(order.aftersaleOrderItemIds).toEqual(['oi-b']);
  });

  it('局部免费重做仅复制勾选的问题食谱，禁止同菜重复重做，但允许对另一道未重做食谱再建重做单', async () => {
    const original = buildMultiDishDeliveredOrder();
    original.applyForAftersale(AftersaleType.REMAKE, '牛肉餐破袋', [], ['oi-b']);

    const savedOrders: Order[] = [];
    const existingRemakesInDb: Array<{
      id: string;
      orderNo: string;
      remakeSourceOrderItemIds: string[];
    }> = [];

    const orderService = new OrderService(
      {
        findById: jest.fn(async () => original),
        save: jest.fn(async (o: Order) => {
          savedOrders.push(o);
          if (o.remakeFromOrderId) {
            o.orderNo = `SK-REMAKE-${savedOrders.length}`;
            existingRemakesInDb.push({
              id: o.id,
              orderNo: o.orderNo,
              remakeSourceOrderItemIds: o.remakeSourceOrderItemIds,
            });
          }
          return o;
        }),
      } as any,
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
        order: {
          findMany: jest.fn(async () => existingRemakesInDb),
        },
      } as any,
    );

    // 1. 首次重做：只重做顾客勾选的 oi-b（牛肉餐）
    const remake1 = await orderService.createRemakeOrderFrom(
      'ord-1',
      'admin-1',
      new Date('2026-12-28T00:00:00Z'),
    );
    expect(remake1.amountTotal).toBe(0);
    expect(remake1.items).toHaveLength(1);
    expect(remake1.items[0]!.recipeSnapshot.name).toBe('牛肉餐');
    expect(remake1.remakeSourceOrderItemIds).toEqual(['oi-b']);
    expect(remake1.adminRemark).toContain('局部重做');

    // 2. 再次对 oi-b 重做：拦截
    await expect(
      orderService.createRemakeOrderFrom(
        'ord-1',
        'admin-1',
        new Date('2026-12-28T00:00:00Z'),
        ['oi-b'],
      ),
    ).rejects.toThrow(BadRequestException);

    // 3. 对另一道未重做的 oi-a（鸡胸餐）安排局部重做：放行！
    const remake2 = await orderService.createRemakeOrderFrom(
      'ord-1',
      'admin-1',
      new Date('2026-12-28T00:00:00Z'),
      ['oi-a'],
    );
    expect(remake2.items).toHaveLength(1);
    expect(remake2.items[0]!.recipeSnapshot.name).toBe('鸡胸餐');
    expect(remake2.remakeSourceOrderItemIds).toEqual(['oi-a']);
  });

  it('局部退款审核通过后原单恢复 COMPLETED 而非整单 CANCELLED，便于完好菜品保留履约与二次售后', async () => {
    const original = buildMultiDishDeliveredOrder();
    original.applyForAftersale(AftersaleType.REFUND, '牛肉餐破袋', [], ['oi-b']);

    const orderService = new OrderService(
      {
        findById: jest.fn(async () => original),
        save: jest.fn(async (o: Order) => o),
      } as any,
      {
        append: jest.fn(),
        findByOrderId: jest.fn().mockResolvedValue([
          {
            fromStatus: OrderStatus.COMPLETED,
            toStatus: OrderStatus.AFTERSALE,
          },
        ]),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const resolved = await orderService.resolveAftersale(
      'ord-1',
      'refunded',
      'admin-1',
      '退牛肉餐 80 元',
      'ADMIN',
      undefined,
      undefined,
      { orderItemIds: ['oi-b'], isPartialRefund: true, refundAmount: 80 },
    );

    expect(resolved.status).toBe(OrderStatus.COMPLETED);
    expect(resolved.aftersaleType).toBe(AftersaleType.RESOLVED);
  });
});

describe('多食谱订单支持分次微信原路部分退款', () => {
  it('同一笔订单先后退 ¥80、再退 ¥120 均放行；超额退款时拦截', async () => {
    const refundRows: any[] = [];
    const prisma: any = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-1',
          status: 'AFTERSALE',
          type: 'FRESH_FOOD',
          amountTotal: 200,
          paymentStatus: 'SUCCESS',
          paymentMethod: 'WECHAT_PAY',
          paidAt: new Date(),
        }),
      },
      orderRefundRecord: {
        findFirst: jest.fn(async ({ where }: any) => {
          const matches = refundRows.filter(
            (r) =>
              r.orderId === where.orderId &&
              (where.success === undefined || r.success === where.success),
          );
          return matches.length > 0 ? matches[matches.length - 1] : null;
        }),
        aggregate: jest.fn(async ({ where }: any) => {
          const sum = refundRows
            .filter((r) => r.orderId === where.orderId && r.success === true)
            .reduce((s, r) => s + r.amount, 0);
          return { _sum: { amount: sum } };
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `rr-${refundRows.length + 1}`, ...data, success: false };
          refundRows.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = refundRows.find((r) => r.id === where.id);
          Object.assign(row, data);
          return row;
        }),
      },
      orderSettlementAdjustment: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ id: 'adj-1' }),
      },
      orderOfflineRefund: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          nickname: '管理员',
          phone: '13800000000',
          role: 'ADMIN',
        }),
      },
    };

    const service = new WechatPaymentService(prisma, {} as any);
    jest.spyOn(service as any, 'getRuntimePaymentConfig').mockResolvedValue({
      allowRefund: true,
      refundNotifyUrl: 'https://example.com/notify',
    });
    jest.spyOn(service as any, 'assertConfigReady').mockImplementation(() => {});
    const wechatSpy = jest
      .spyOn(service as any, 'callWechatPay')
      .mockResolvedValue({ status: 'SUCCESS', refund_id: 'wx-rf-1' });

    // 第 1 笔局部退款：¥80
    const r1 = await service.createRefund({
      orderId: 'ord-1',
      amount: 80,
      reason: '牛肉餐部分退款',
      adminId: 'admin-1',
      source: 'AFTERSALE_APPROVE',
    });
    expect(r1.status).toBe('SUCCESS');
    expect(wechatSpy).toHaveBeenCalledTimes(1);

    // 尝试超额退 ¥130（剩余可退仅 ¥120）：拦截
    await expect(
      service.createRefund({
        orderId: 'ord-1',
        amount: 130,
        reason: '超额退款测试',
        adminId: 'admin-1',
        source: 'AFTERSALE_APPROVE',
      }),
    ).rejects.toThrow(/超过剩余可退金额/);

    // 第 2 笔局部退款：退完剩余 ¥120，放行！
    const r2 = await service.createRefund({
      orderId: 'ord-1',
      amount: 120,
      reason: '鸡胸餐部分退款',
      adminId: 'admin-1',
      source: 'AFTERSALE_APPROVE',
    });
    expect(r2.status).toBe('SUCCESS');
    expect(wechatSpy).toHaveBeenCalledTimes(2);

    // 累计已退满 ¥200，再次调用幂等返回，不再重复调用微信退款
    const r3 = await service.createRefund({
      orderId: 'ord-1',
      amount: 10,
      reason: '重复退款',
      adminId: 'admin-1',
      source: 'AFTERSALE_APPROVE',
    });
    expect(r3.reused).toBe(true);
    expect(wechatSpy).toHaveBeenCalledTimes(2);
  });
});
