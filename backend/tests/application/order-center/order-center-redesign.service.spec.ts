import { OrderCenterService } from '../../../src/application/order-center/order-center.service';

function createMockPrisma() {
  return {
    user: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    aftersaleCase: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    customRecipeAftersale: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    order: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    customRecipeOrder: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    supplementOrder: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    orderRefundRecord: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    orderOfflineRefund: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}

describe('OrderCenterService (2026-12-09 overhaul)', () => {
  it('选择单一类型时，counts 仍保留其余两类真实数量且 total 仅统计当前类型', async () => {
    const prisma = createMockPrisma();
    prisma.order.count.mockResolvedValue(18);
    prisma.customRecipeOrder.count.mockResolvedValue(45);
    prisma.supplementOrder.count.mockResolvedValue(11);

    const service = new OrderCenterService(prisma as any);
    const res = await service.list({ type: 'CUSTOM_RECIPE' }, { role: 'ADMIN' });

    expect(res.counts).toEqual({ FOOD: 18, CUSTOM_RECIPE: 45, SUPPLEMENT: 11 });
    expect(res.total).toBe(45);
    expect(res.todoCounts).toBeDefined();
    expect(res.summary.orderCount).toBe(45);
  });

  it('开启 hideInternal 时排除非 CUSTOMER 账号', async () => {
    const prisma = createMockPrisma();
    prisma.user.findMany.mockResolvedValueOnce([{ id: 'staff-1' }, { id: 'admin-1' }]);

    const service = new OrderCenterService(prisma as any);
    await service.list({ type: 'CUSTOM_RECIPE', hideInternal: true }, { role: 'ADMIN' });

    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { role: { not: 'CUSTOMER' } },
      select: { id: true },
    });
    const customFindCall = prisma.customRecipeOrder.findMany.mock.calls[0][0];
    expect(customFindCall.where.AND).toEqual(
      expect.arrayContaining([{ customerId: { notIn: ['staff-1', 'admin-1'] } }]),
    );
  });

  it('summary 剔除已取消单金额，且对 STAFF 脱敏金额为 null', async () => {
    const prisma = createMockPrisma();
    prisma.customRecipeOrder.findMany
      .mockResolvedValueOnce([]) // items
      .mockResolvedValueOnce([
        { status: 'PAID', amount: 300, refundAmount: 0, refundStatus: null, offlineRefundAmount: 0 },
        { status: 'DELIVERED', amount: 500, refundAmount: 100, refundStatus: 'SUCCESS', offlineRefundAmount: 0 },
        { status: 'CANCELLED', amount: 299, refundAmount: 0, refundStatus: null, offlineRefundAmount: 0 },
      ]);
    prisma.customRecipeOrder.count.mockResolvedValue(3);

    const service = new OrderCenterService(prisma as any);
    const adminRes = await service.list({ type: 'CUSTOM_RECIPE' }, { role: 'ADMIN' });
    expect(adminRes.summary).toEqual({
      orderCount: 3,
      validOrderCount: 2,
      cancelledCount: 1,
      grossAmount: 800,
      refundAmount: 100,
      netAmount: 700,
    });

    prisma.customRecipeOrder.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { status: 'PAID', amount: 300, refundAmount: 0, offlineRefundAmount: 0 },
      ]);
    const staffRes = await service.list({ type: 'CUSTOM_RECIPE' }, { role: 'STAFF' });
    expect(staffRes.summary.grossAmount).toBeNull();
    expect(staffRes.summary.refundAmount).toBeNull();
    expect(staffRes.summary.netAmount).toBeNull();
  });

  it('sortBy=schedule_asc 将有排期且未完结的急单排在最前', async () => {
    const prisma = createMockPrisma();
    prisma.customRecipeOrder.findMany
      .mockResolvedValueOnce([
        {
          id: 'c-done',
          orderId: 'CR001',
          customerId: 'u1',
          status: 'COMPLETED',
          amount: 299,
          refundAmount: 0,
          refundStatus: null,
          offlineRefundAmount: 0,
          createdAt: new Date('2026-12-09T10:00:00Z'),
          paymentConfirmedAt: null,
          deliveredAt: new Date('2026-12-09T11:00:00Z'),
          cancelledAt: null,
          scheduledDate: new Date('2026-12-01'),
          estimatedDeliveryDate: new Date('2026-12-01'),
          recipeQuantity: 1,
          orderSource: 'SELF',
          paymentChannel: 'WECHAT_ONLINE',
          isGift: false,
          recipeId: null,
          recipe: null,
          dogId: 'd1',
          dog: { name: '已完成狗' },
        },
        {
          id: 'c-later',
          orderId: 'CR002',
          customerId: 'u1',
          status: 'IN_PROGRESS',
          amount: 299,
          refundAmount: 0,
          refundStatus: null,
          offlineRefundAmount: 0,
          createdAt: new Date('2026-12-09T09:00:00Z'),
          paymentConfirmedAt: null,
          deliveredAt: null,
          cancelledAt: null,
          scheduledDate: new Date('2026-12-12'),
          estimatedDeliveryDate: new Date('2026-12-12'),
          recipeQuantity: 2,
          orderSource: 'ASSISTED',
          paymentChannel: 'OFFLINE_WECHAT',
          isGift: false,
          recipeId: null,
          recipe: null,
          dogId: 'd2',
          dog: { name: '较晚到期' },
        },
        {
          id: 'c-urgent',
          orderId: 'CR003',
          customerId: 'u1',
          status: 'IN_PROGRESS',
          amount: 299,
          refundAmount: 0,
          refundStatus: null,
          offlineRefundAmount: 0,
          createdAt: new Date('2026-12-08T09:00:00Z'),
          paymentConfirmedAt: null,
          deliveredAt: null,
          cancelledAt: null,
          scheduledDate: new Date('2026-12-08'),
          estimatedDeliveryDate: new Date('2026-12-08'),
          recipeQuantity: 1,
          orderSource: 'SELF',
          paymentChannel: 'WECHAT_ONLINE',
          isGift: false,
          recipeId: null,
          recipe: null,
          dogId: 'd3',
          dog: { name: '最急逾期' },
        },
      ])
      .mockResolvedValueOnce([]);
    prisma.customRecipeOrder.count.mockResolvedValue(3);

    const service = new OrderCenterService(prisma as any);
    const res = await service.list(
      { type: 'CUSTOM_RECIPE', sortBy: 'schedule_asc' },
      { role: 'ADMIN' },
    );

    expect(res.items.map((x) => x.orderNo)).toEqual(['CR003', 'CR002', 'CR001']);
    expect(res.items[0].estimatedDeliveryDate).toBe('2026-12-08');
    expect(res.items[1].recipeQuantity).toBe(2);
    expect(res.items[1].paymentChannel).toBe('OFFLINE_WECHAT');
  });
});
