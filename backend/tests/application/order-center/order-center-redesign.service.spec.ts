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
      expect.arrayContaining([
        {
          OR: [
            { customerId: { notIn: ['staff-1', 'admin-1'] } },
            { isSelfUse: true },
          ],
        },
      ]),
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
      paidOrderCount: 2,
      selfUseOrderCount: 0,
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

  it('Review Focus #5: hideInternal 豁免 isSelfUse=true，且 computeTodoCounts 中 foodToShip 不会覆盖 OR 状态条件', async () => {
    const prisma = createMockPrisma();
    prisma.user.findMany.mockResolvedValueOnce([
      { id: 'staff-1' },
      { id: 'admin-1' },
    ]);

    const service = new OrderCenterService(prisma as any);
    await service.list({ hideInternal: true }, { role: 'ADMIN' });

    // Check food list where clause exempts isSelfUse
    const foodFindCall = prisma.order.findMany.mock.calls[0][0];
    expect(JSON.stringify(foodFindCall.where)).toContain('"isSelfUse":true');
    expect(JSON.stringify(foodFindCall.where)).toContain('"notIn":["staff-1","admin-1"]');

    // Check computeTodoCounts foodToShip call preserves BOTH top-level OR (FREEZING/TASTING_PACK) AND AND:[{OR:[notIn, isSelfUse]}]
    const countCalls = prisma.order.count.mock.calls.map((c: any) => c[0]?.where);
    const toShipWhere = countCalls.find(
      (w: any) =>
        Array.isArray(w?.OR) &&
        w.OR.some((branch: any) => branch?.status === 'FREEZING'),
    );
    expect(toShipWhere).toBeDefined();
    expect(toShipWhere.OR).toEqual([
      { status: 'FREEZING' },
      { status: 'PAID', type: 'TASTING_PACK' },
    ]);
    expect(toShipWhere.AND).toEqual([
      {
        OR: [
          { customerId: { notIn: ['staff-1', 'admin-1'] } },
          { isSelfUse: true },
        ],
      },
    ]);
  });

  it('selfUseScope=SELF_USE_ONLY 与 PAID_ONLY 正交筛选，且 summary 拆分 paidOrderCount / selfUseOrderCount', async () => {
    const prisma = createMockPrisma();
    prisma.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);
    prisma.order.findMany.mockResolvedValueOnce([
      {
        id: 'food-self-1',
        orderNo: 'SK20261215-001',
        customerId: 'admin-1',
        status: 'PAID',
        aftersaleType: null,
        type: 'FRESH_FOOD',
        paymentMethod: 'SELF_USE',
        amountTotal: 0,
        isSelfUse: true,
        createdAt: new Date('2026-12-15T10:00:00Z'),
        paidAt: new Date('2026-12-15T10:00:00Z'),
        shippedAt: null,
        completedAt: null,
        targetProductionDate: new Date('2026-12-16'),
        shippingAddressSnapshot: null,
        dogId: 'dog-1',
        dog: { name: '七七' },
        items: [],
      },
    ]);
    prisma.order.count.mockResolvedValue(1);
    prisma.customRecipeOrder.findMany.mockResolvedValueOnce([
      {
        id: 'cr-self-1',
        orderId: 'CR202612150001',
        customerId: 'admin-1',
        status: 'COMPLETED',
        amount: 0,
        refundAmount: 0,
        refundStatus: null,
        offlineRefundAmount: 0,
        isSelfUse: true,
        createdAt: new Date('2026-12-15T09:00:00Z'),
        paymentConfirmedAt: new Date('2026-12-15T09:00:00Z'),
        deliveredAt: new Date('2026-12-15T11:00:00Z'),
        cancelledAt: null,
        scheduledDate: new Date('2026-12-16'),
        estimatedDeliveryDate: new Date('2026-12-18'),
        recipeQuantity: 1,
        orderSource: 'SELF',
        paymentChannel: 'SELF_USE',
        isGift: false,
        recipeId: null,
        recipe: null,
        dogId: 'dog-1',
        dog: { name: '七七' },
      },
    ]);
    prisma.customRecipeOrder.count.mockResolvedValue(1);

    const service = new OrderCenterService(prisma as any);
    const selfOnlyRes = await service.list(
      { hideInternal: true, selfUseScope: 'SELF_USE_ONLY' },
      { role: 'ADMIN' },
    );

    // Supplement orders are NOT queried for SELF_USE_ONLY
    expect(prisma.supplementOrder.findMany).not.toHaveBeenCalled();
    expect(selfOnlyRes.items).toHaveLength(2);
    expect(selfOnlyRes.items.every((it) => it.isSelfUse === true)).toBe(true);
    expect(selfOnlyRes.summary.selfUseOrderCount).toBe(2);
    expect(selfOnlyRes.summary.paidOrderCount).toBe(0);
    expect(selfOnlyRes.summary.grossAmount).toBe(0);

    // PAID_ONLY adds isSelfUse: false filter
    prisma.order.findMany.mockClear();
    prisma.customRecipeOrder.findMany.mockClear();
    await service.list({ selfUseScope: 'PAID_ONLY' }, { role: 'ADMIN' });
    expect(prisma.order.findMany.mock.calls[0][0].where.AND).toEqual(
      expect.arrayContaining([{ isSelfUse: false }]),
    );
    expect(prisma.customRecipeOrder.findMany.mock.calls[0][0].where.AND).toEqual(
      expect.arrayContaining([{ isSelfUse: false }]),
    );
  });

  it('todoCounts 拆分 foodRegular 与 tasting 的今日可发与售后计数', async () => {
    const prisma = createMockPrisma();
    prisma.order.count.mockImplementation(async (args?: any) => {
      const w = args?.where ?? {};
      if (w.status === 'AFTERSALE' && w.type === 'TASTING_PACK') return 2;
      if (w.status === 'AFTERSALE') return 5;
      return 0;
    });
    // First findMany = activeFoodRows (empty), second findMany = computeTodayReadyCounts candFood
    prisma.order.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'reg-ready-1',
          type: 'REGULAR',
          status: 'FREEZING',
          amountTotal: 320,
          isSelfUse: false,
          noShippingRequired: false,
          aftersaleType: null,
          targetProductionDate: new Date('2026-12-18'),
          promisedShippingDate: null,
          freezingSince: new Date('2026-12-19T10:00:00Z'),
        },
        {
          id: 'tasting-ready-1',
          type: 'TASTING_PACK',
          status: 'PAID',
          amountTotal: 89,
          isSelfUse: false,
          noShippingRequired: false,
          aftersaleType: null,
          targetProductionDate: null,
          promisedShippingDate: null,
          freezingSince: null,
        },
      ]);

    const service = new OrderCenterService(prisma as any);
    const res = await service.list({ type: 'FOOD' }, { role: 'ADMIN' });

    expect(res.todoCounts.food.aftersale).toBe(5);
    expect(res.todoCounts.foodRegular?.aftersale).toBe(3);
    expect(res.todoCounts.tasting?.aftersale).toBe(2);
    expect(res.todoCounts.food.todayReadyToShip).toBe(2);
    expect(res.todoCounts.foodRegular?.todayReadyToShip).toBe(1);
    expect(res.todoCounts.tasting?.todayReadyToShip).toBe(1);
  });
});
