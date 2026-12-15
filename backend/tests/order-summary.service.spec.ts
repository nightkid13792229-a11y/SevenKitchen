import { OrderSummaryService } from '../src/application/order/order-summary.service';

describe('OrderSummaryService', () => {
  const createPrismaMock = () => ({
    order: {
      groupBy: jest.fn(),
      findFirst: jest.fn(),
    },
    supplementOrder: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    aftersaleCase: {
      findMany: jest.fn(),
    },
    customRecipeOrder: {
      groupBy: jest.fn(),
      findFirst: jest.fn(),
    },
  });

  it('aggregates counts per type and skips spotlight queries when no active orders exist', async () => {
    const prisma = createPrismaMock();
    prisma.order.groupBy.mockResolvedValue([
      { status: 'COMPLETED', _count: { _all: 3 } },
      { status: 'CANCELLED', _count: { _all: 1 } },
    ]);
    prisma.supplementOrder.findMany.mockResolvedValue([
      { id: 's-1', status: 'COMPLETED', refundStatus: null },
      { id: 's-2', status: 'COMPLETED', refundStatus: null },
    ]);
    prisma.aftersaleCase.findMany.mockResolvedValue([]);
    prisma.customRecipeOrder.groupBy
      .mockResolvedValueOnce([{ status: 'COMPLETED', _count: { _all: 1 } }])
      .mockResolvedValueOnce([]);

    const service = new OrderSummaryService(prisma as any);
    const result = await service.getCustomerSummary('cust-1');

    expect(result.total).toBe(7);
    expect(result.completed).toBe(6);
    expect(result.pendingPayment).toBe(0);
    expect(result.inProgress).toBe(0);
    expect(result.waitReceive).toBe(0);
    expect(result.aftersale).toBe(0);

    expect(result.byType.food).toEqual({
      total: 4,
      pendingPayment: 0,
      inProgress: 0,
      waitReceive: 0,
      completed: 3,
      aftersale: 0,
    });
    expect(result.byType.supplement).toEqual({
      total: 2,
      pendingPayment: 0,
      inProgress: 0,
      waitReceive: 0,
      completed: 2,
      aftersale: 0,
    });
    expect(result.byType.custom).toEqual({
      total: 1,
      pendingPayment: 0,
      inProgress: 0,
      waitReceive: 0,
      completed: 1,
      aftersale: 0,
    });

    expect(result.spotlights).toEqual({
      all: null,
      food: null,
      supplement: null,
      custom: null,
    });
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
    expect(prisma.supplementOrder.findFirst).not.toHaveBeenCalled();
    expect(prisma.customRecipeOrder.findFirst).not.toHaveBeenCalled();
  });

  it('aligns supplement AftersaleCase and refunded-shipped orders with orders-list and targets top-priority spotlight', async () => {
    const prisma = createPrismaMock();
    prisma.order.groupBy.mockResolvedValue([
      { status: 'IN_PRODUCTION', _count: { _all: 1 } },
      { status: 'COMPLETED', _count: { _all: 2 } },
    ]);
    prisma.supplementOrder.findMany.mockResolvedValue([
      // 新售后流：status 仍为 SHIPPED，但有未结 AftersaleCase -> 计入 aftersale
      { id: 'supp-open-as', status: 'SHIPPED', refundStatus: null },
      // 已发货后退款成功 -> 计入 completed，不计入 waitReceive
      { id: 'supp-refunded', status: 'SHIPPED', refundStatus: 'SUCCESS' },
      // 正常分装中 -> 计入 inProgress
      { id: 'supp-packing', status: 'PACKING', refundStatus: null },
    ]);
    prisma.aftersaleCase.findMany
      .mockResolvedValueOnce([{ orderId: 'supp-open-as' }])
      .mockResolvedValueOnce([]);
    prisma.customRecipeOrder.groupBy
      .mockResolvedValueOnce([
        { status: 'DELIVERED', _count: { _all: 2 } },
        { status: 'COMPLETED', _count: { _all: 1 } },
      ])
      .mockResolvedValueOnce([{ status: 'DELIVERED', _count: { _all: 1 } }]);

    prisma.order.findFirst.mockResolvedValue({
      id: 'food-1',
      status: 'IN_PRODUCTION',
      createdAt: new Date('2026-12-09T08:00:00.000Z'),
      shippedAt: null,
      paidAt: new Date('2026-12-09T08:10:00.000Z'),
      aftersaleSince: null,
      items: [{ recipeSnapshot: { name: '牛肉南瓜鲜食' } }],
    });
    // 补剂最高活跃档是 AFTERSALE（优先级 2 > IN_PROGRESS 1）
    prisma.supplementOrder.findFirst.mockResolvedValue({
      id: 'supp-open-as',
      status: 'SHIPPED',
      recipeName: '基础营养',
      dogName: '赛文',
      updatedAt: new Date('2026-12-09T09:00:00.000Z'),
    });
    // 定制最高活跃档是 WAIT_RECEIVE（优先级 4）
    prisma.customRecipeOrder.findFirst.mockResolvedValue({
      orderId: 'CR-20261209-001',
      status: 'DELIVERED',
      updatedAt: new Date('2026-12-09T10:00:00.000Z'),
      dog: { name: '赛文' },
    });

    const service = new OrderSummaryService(prisma as any);
    const result = await service.getCustomerSummary('cust-2');

    expect(result.byType.supplement).toEqual({
      total: 3,
      pendingPayment: 0,
      inProgress: 1,
      waitReceive: 0,
      completed: 1,
      aftersale: 1,
    });
    expect(result.byType.custom).toEqual({
      total: 3,
      pendingPayment: 0,
      inProgress: 0,
      waitReceive: 1,
      completed: 1,
      aftersale: 1,
    });
    expect(result.inProgress).toBe(2);
    expect(result.waitReceive).toBe(1);
    expect(result.completed).toBe(4);
    expect(result.aftersale).toBe(2);

    expect(result.spotlights.food).toMatchObject({
      orderType: 'food',
      targetId: 'food-1',
      statusGroup: 'IN_PROGRESS',
    });
    expect(result.spotlights.supplement).toMatchObject({
      orderType: 'supplement',
      targetId: 'supp-open-as',
      text: '基础营养补剂 · 售后处理中',
      statusGroup: 'AFTERSALE',
    });
    expect(result.spotlights.custom).toMatchObject({
      orderType: 'custom',
      targetId: 'CR-20261209-001',
      text: '赛文的专属食谱已交付，请验收确认',
      statusGroup: 'WAIT_RECEIVE',
    });
    expect(result.spotlights.all?.targetId).toBe('CR-20261209-001');
  });

  it('uses 查单号 and resolved carrier name for shipped food and supplement spotlights', async () => {
    const prisma = createPrismaMock();
    prisma.order.groupBy.mockResolvedValue([
      { status: 'SHIPPED', _count: { _all: 1 } },
    ]);
    prisma.supplementOrder.findMany.mockResolvedValue([
      { id: 'supp-shipped', status: 'SHIPPED', refundStatus: null },
    ]);
    prisma.aftersaleCase.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    prisma.customRecipeOrder.groupBy
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    prisma.order.findFirst.mockResolvedValue({
      id: 'food-shipped',
      status: 'SHIPPED',
      carrierCode: 'SF',
      createdAt: new Date('2026-12-15T08:00:00.000Z'),
      shippedAt: new Date('2026-12-15T10:00:00.000Z'),
      paidAt: new Date('2026-12-15T08:10:00.000Z'),
      aftersaleSince: null,
      items: [{ recipeSnapshot: { name: '牛肉小米南瓜' } }],
    });
    prisma.supplementOrder.findFirst.mockResolvedValue({
      id: 'supp-shipped',
      status: 'SHIPPED',
      carrierCode: null,
      recipeName: '牛肉小米南瓜',
      dogName: '赛文',
      updatedAt: new Date('2026-12-15T09:00:00.000Z'),
    });

    const service = new OrderSummaryService(prisma as any);
    const result = await service.getCustomerSummary('cust-3');

    expect(result.spotlights.food).toMatchObject({
      orderType: 'food',
      targetId: 'food-shipped',
      text: '牛肉小米南瓜 · 顺丰速运已发出',
      actionLabel: '查单号',
      statusGroup: 'WAIT_RECEIVE',
    });
    expect(result.spotlights.supplement).toMatchObject({
      orderType: 'supplement',
      targetId: 'supp-shipped',
      text: '牛肉小米南瓜补剂 · 已发出，请注意查收',
      actionLabel: '查单号',
      statusGroup: 'WAIT_RECEIVE',
    });
    expect(result.spotlights.all?.targetId).toBe('food-shipped');
  });
});
