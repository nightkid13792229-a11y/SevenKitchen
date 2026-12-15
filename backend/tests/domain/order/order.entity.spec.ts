import { OrderStatus, OrderType } from '../../../src/domain/order/enums';
import { Order } from '../../../src/domain/order/order.entity';
import { OrderItem } from '../../../src/domain/order/order-item.entity';
import { PrismaOrderRepository } from '../../../src/infrastructure/repositories/prisma-order.repository';

describe('Order domain behaviors', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function createOrder(
    targetProductionDate: Date,
    options: { status?: OrderStatus; type?: OrderType } = {},
  ): Order {
    return new Order(
      'order-1',
      'customer-1',
      options.status ?? OrderStatus.PAID,
      options.type ?? OrderType.FRESH_FOOD,
      new Date('2026-03-30T00:00:00.000Z'),
      targetProductionDate,
      null,
      100,
      10,
      110,
      [
        new OrderItem(
          'item-1',
          'order-1',
          null,
          {} as any,
          1000,
          10,
          100,
          null,
          100,
        ),
      ],
    );
  }

  it('allows moving a future target production date back to today', () => {
    jest.setSystemTime(new Date('2026-03-31T17:00:00.000Z'));

    const originalDate = new Date('2026-04-02T00:00:00.000Z');
    const today = new Date('2026-04-01T00:00:00.000Z');
    const order = createOrder(originalDate);

    order.updateTargetProductionDate(today);

    expect(order.targetProductionDate).toBe(today);
    expect(order.originalTargetProductionDate?.toISOString()).toBe(
      originalDate.toISOString(),
    );
  });

  it('rejects moving the target production date into the past', () => {
    jest.setSystemTime(new Date('2026-03-31T17:00:00.000Z'));

    const order = createOrder(new Date('2026-04-02T00:00:00.000Z'));

    expect(() =>
      order.updateTargetProductionDate(new Date('2026-03-31T00:00:00.000Z')),
    ).toThrow('Target production date cannot be earlier than today');
  });

  it('rejects date changes after purchasing starts, including aftersale', () => {
    jest.setSystemTime(new Date('2026-03-31T17:00:00.000Z'));

    for (const status of [
      OrderStatus.PURCHASING,
      OrderStatus.IN_PRODUCTION,
      OrderStatus.AFTERSALE,
    ]) {
      const order = createOrder(new Date('2026-04-02T00:00:00.000Z'), {
        status,
      });

      expect(() =>
        order.updateTargetProductionDate(new Date('2026-04-01T00:00:00.000Z')),
      ).toThrow('Cannot update target production date');
    }
  });

  it('rejects date changes for tasting-pack orders', () => {
    jest.setSystemTime(new Date('2026-03-31T17:00:00.000Z'));

    const order = createOrder(new Date('2026-04-02T00:00:00.000Z'), {
      type: OrderType.TASTING_PACK,
    });

    expect(() =>
      order.updateTargetProductionDate(new Date('2026-04-01T00:00:00.000Z')),
    ).toThrow('试吃装是现货');
  });

  it('★ 试吃装是现货：付款（PAID）即可发货；普通鲜食仍要等急冻完成（2026-11-10）', () => {
    const tasting = createOrder(new Date('2026-04-02T00:00:00.000Z'), {
      type: OrderType.TASTING_PACK,
      status: OrderStatus.PAID,
    });
    expect(() => tasting.markAsShipped('SF123456', 'SF')).not.toThrow();

    const fresh = createOrder(new Date('2026-04-02T00:00:00.000Z'), {
      status: OrderStatus.PAID,
    });
    expect(() => fresh.markAsShipped('SF123456', 'SF')).toThrow(
      /Cannot mark order as shipped/,
    );
  });

  it('stores and clears admin remark for production notes', () => {
    const order = createOrder(new Date('2026-04-02T00:00:00.000Z'));

    order.updateAdminRemark('  请优先上午制作并单独打包  ');
    expect(order.adminRemark).toBe('请优先上午制作并单独打包');

    order.updateAdminRemark('   ');
    expect(order.adminRemark).toBeNull();
  });

  it('rejects admin cancelOrder in PURCHASING, IN_PRODUCTION, FREEZING; allows PENDING_PAYMENT, PAID, and AFTERSALE', () => {
    for (const lockedStatus of [
      OrderStatus.PURCHASING,
      OrderStatus.IN_PRODUCTION,
      OrderStatus.FREEZING,
    ]) {
      const order = createOrder(new Date('2026-04-02T00:00:00.000Z'), {
        status: lockedStatus,
      });
      expect(() => order.cancelOrder('管理员误操作测试', 'admin')).toThrow();
    }

    for (const allowedStatus of [
      OrderStatus.PENDING_PAYMENT,
      OrderStatus.PAID,
      OrderStatus.AFTERSALE,
    ]) {
      const order = createOrder(new Date('2026-04-02T00:00:00.000Z'), {
        status: allowedStatus,
      });
      expect(() => order.cancelOrder('合理取消原因', 'admin')).not.toThrow();
      expect(order.status).toBe(OrderStatus.CANCELLED);
    }
  });

  it('fromPrismaData preserves noShippingRequired=true and isSelfUse=true', () => {
    const order = Order.fromPrismaData(
      {
        id: 'order-self-1',
        customerId: 'admin-1',
        status: OrderStatus.FREEZING,
        type: OrderType.FRESH_FOOD,
        createdAt: new Date('2026-12-15T00:00:00.000Z'),
        targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
        originalTargetProductionDate: null,
        amountProduct: 0,
        amountShipping: 0,
        amountTotal: 0,
        totalAmount: 0,
        noShippingRequired: true,
        isSelfUse: true,
      },
      [
        new OrderItem(
          'item-1',
          'order-self-1',
          null,
          {} as any,
          1000,
          10,
          100,
          null,
          100,
        ),
      ],
    );

    expect(order.noShippingRequired).toBe(true);
    expect(order.isSelfUse).toBe(true);

    order.markAsNoShippingRequired();
    expect(order.status).toBe(OrderStatus.COMPLETED);
    expect(order.completedAt).toBeInstanceOf(Date);
  });

  it('PrismaOrderRepository hydrates noShippingRequired and isSelfUse on load and persists isSelfUse on save', async () => {
    const dbRecord = {
      id: 'order-self-2',
      orderNo: 'SK20261215-001',
      customerId: 'admin-1',
      dogId: 'dog-1',
      addressId: null,
      status: OrderStatus.FREEZING,
      type: OrderType.FRESH_FOOD,
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
      promisedShippingDate: null,
      originalTargetProductionDate: null,
      amountProduct: 0,
      amountShipping: 0,
      amountTotal: 0,
      totalAmount: 0,
      pricingBreakdownSnapshot: null,
      shippingAddressSnapshot: null,
      noShippingRequired: true,
      isSelfUse: true,
      paymentMethod: 'SELF_USE',
      paymentStatus: 'SUCCESS',
      paidAt: new Date('2026-12-15T00:00:00.000Z'),
      items: [
        {
          id: 'item-self-2',
          orderId: 'order-self-2',
          dogId: 'dog-1',
          recipeSnapshot: {},
          quantityG: 1000,
          packageCount: 10,
          packageSpecG: 100,
          customRequirements: null,
          dailyIntakeG: 100,
          vacuumBagSpec: null,
          productionBatchId: null,
          allocatedAt: null,
          packagePlan: null,
          cookingMethod: null,
          tastingPackId: null,
        },
      ],
      dog: { id: 'dog-1', name: '七七' },
      address: null,
    };

    const txCreate = jest.fn().mockResolvedValue(dbRecord);
    const txCreateMany = jest.fn().mockResolvedValue({ count: 1 });
    const txSeqUpsert = jest.fn().mockResolvedValue({ lastSeq: 1 });
    const orderUpdate = jest.fn().mockResolvedValue(dbRecord);
    const orderFindUnique = jest
      .fn()
      .mockResolvedValueOnce(null) // exists check -> create path
      .mockResolvedValueOnce(dbRecord) // reload after create
      .mockResolvedValueOnce({ id: 'order-self-2' }) // exists check -> update path
      .mockResolvedValueOnce(dbRecord) // reload after update
      .mockResolvedValueOnce(dbRecord); // findById

    const prismaMock: any = {
      order: {
        findUnique: orderFindUnique,
        update: orderUpdate,
      },
      $transaction: jest.fn(async (cb: any) =>
        cb({
          orderSequence: { upsert: txSeqUpsert },
          order: { create: txCreate },
          orderItem: { createMany: txCreateMany },
        }),
      ),
    };

    const repo = new PrismaOrderRepository(prismaMock);

    const newOrder = createOrder(new Date('2026-12-16T00:00:00.000Z'), {
      status: OrderStatus.FREEZING,
    });
    newOrder.id = 'order-self-2';
    newOrder.noShippingRequired = true;
    newOrder.isSelfUse = true;

    const created = await repo.save(newOrder);
    expect(txCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          noShippingRequired: true,
          isSelfUse: true,
        }),
      }),
    );
    expect(created.noShippingRequired).toBe(true);
    expect(created.isSelfUse).toBe(true);

    await repo.save(created);
    expect(orderUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          noShippingRequired: true,
          isSelfUse: true,
        }),
      }),
    );

    const reloaded = await repo.findById('order-self-2');
    expect(reloaded?.noShippingRequired).toBe(true);
    expect(reloaded?.isSelfUse).toBe(true);
    // Ensure FREEZING -> COMPLETED works on reloaded self-use order
    reloaded!.markAsNoShippingRequired();
    expect(reloaded!.status).toBe(OrderStatus.COMPLETED);
  });

  it('PrismaOrderRepository.getStats splits paidOrderCount vs selfUseOrderCount and todayPaidNew vs todaySelfUseNew while keeping full operational queue', async () => {
    const prismaMock: any = {
      order: {
        groupBy: jest.fn().mockResolvedValue([
          { status: OrderStatus.PAID, _count: { status: 3 } },
          { status: OrderStatus.COMPLETED, _count: { status: 7 } },
        ]),
        count: jest
          .fn()
          .mockResolvedValueOnce(10) // total
          .mockResolvedValueOnce(4) // todayNew
          .mockResolvedValueOnce(2) // selfUseOrderCount
          .mockResolvedValueOnce(1), // todaySelfUseNew
        aggregate: jest.fn().mockResolvedValue({
          _sum: { amountTotal: 2500 },
        }),
      },
    };
    const repo = new PrismaOrderRepository(prismaMock);
    const stats = await repo.getStats();

    expect(stats.total).toBe(10);
    expect(stats.paidOrderCount).toBe(8);
    expect(stats.selfUseOrderCount).toBe(2);
    expect(stats.paidOrderCount + stats.selfUseOrderCount).toBe(stats.total);
    expect(stats.todayNew).toBe(4);
    expect(stats.todayPaidNew).toBe(3);
    expect(stats.todaySelfUseNew).toBe(1);
    expect(stats.todayPaidNew + stats.todaySelfUseNew).toBe(stats.todayNew);
    expect(stats.paid).toBe(3);
    expect(stats.completed).toBe(7);
    expect(prismaMock.order.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isSelfUse: false }),
      }),
    );
  });
});

describe('OrderItem packagePlan validation', () => {
  function createOrderItem(
    packagePlan: Array<{ packageSpecG: number; packageCount: number }> | null,
    overrides: Partial<{
      quantityG: number;
      packageCount: number;
      packageSpecG: number;
    }> = {},
  ): OrderItem {
    return new OrderItem(
      'item-1',
      'order-1',
      null,
      {} as any,
      overrides.quantityG ?? 800,
      overrides.packageCount ?? 5,
      overrides.packageSpecG ?? 200,
      null,
      100,
      null,
      null,
      null,
      packagePlan,
      null,
    );
  }

  it('accepts a packagePlan matching quantity and package count', () => {
    const item = createOrderItem([
      { packageSpecG: 100, packageCount: 2 },
      { packageSpecG: 200, packageCount: 3 },
    ]);

    expect(item.packagePlan).toEqual([
      { packageSpecG: 100, packageCount: 2 },
      { packageSpecG: 200, packageCount: 3 },
    ]);
  });

  it('rejects a packagePlan whose total quantity differs from quantityG', () => {
    expect(() =>
      createOrderItem([{ packageSpecG: 200, packageCount: 5 }], {
        quantityG: 900,
      }),
    ).toThrow('Package plan total (1000) must equal quantityG (900)');
  });

  it('rejects a packagePlan whose package count differs from packageCount', () => {
    expect(() =>
      createOrderItem([{ packageSpecG: 200, packageCount: 4 }], {
        quantityG: 800,
        packageCount: 5,
      }),
    ).toThrow('Package plan count (4) must equal packageCount (5)');
  });

  it('rejects an explicitly empty packagePlan', () => {
    expect(() => createOrderItem([])).toThrow(
      'Package plan must contain at least one row when provided',
    );
  });

  it('accepts a null packagePlan for legacy order items', () => {
    const item = createOrderItem(null, {
      quantityG: 1350,
      packageSpecG: 100,
      packageCount: 14,
    });

    expect(item.packagePlan).toBeNull();
  });
});
