import { AdminCustomRecipeController } from '../../src/interfaces/controllers/custom-recipe/admin-custom-recipe.controller';

function createController(overrides?: {
  order?: any;
  openAftersales?: any[];
  staffUser?: any;
  deliveries?: any[];
  deliveryBatches?: any[];
  staffUsers?: any[];
}) {
  const customRecipeService = {
    getOrderByOrderId: jest.fn().mockResolvedValue(overrides?.order ?? null),
    signOrderMedia: jest.fn().mockResolvedValue({}),
  };

  const aftersaleService = {
    listOpenForOrder: jest
      .fn()
      .mockResolvedValue(overrides?.openAftersales ?? []),
    hasOpenForOrder: jest.fn().mockResolvedValue(false),
  };

  const viewService = {
    buildStaffView: jest
      .fn()
      .mockImplementation(async (input) => ({
        status: { code: input.status, label: input.status, tone: 'neutral' },
        actions: [],
        _input: input,
      })),
  };

  const prisma = {
    customRecipeOrder: {
      findFirst: jest.fn().mockResolvedValue({ id: 'order-uuid-1' }),
    },
    customRecipeDelivery: {
      findMany: jest.fn().mockResolvedValue(overrides?.deliveries ?? []),
    },
    customRecipeDeliveryBatch: {
      findMany: jest.fn().mockResolvedValue(overrides?.deliveryBatches ?? []),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue(overrides?.staffUser ?? null),
      findMany: jest.fn().mockResolvedValue(overrides?.staffUsers ?? []),
    },
  };

  const controller = new AdminCustomRecipeController(
    customRecipeService as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    aftersaleService as any,
    viewService as any,
    prisma as any,
  );

  return { controller, prisma, aftersaleService, viewService };
}

describe('AdminCustomRecipeController · 订单详情与交付历史补齐', () => {
  it('多份交付订单返回最新批次的全部 deliveredRecipes，并附带 openAftersales 与线下退款操作人姓名', async () => {
    const order = {
      id: 'order-uuid-1',
      orderId: 'CR202612090001',
      status: 'DELIVERED',
      amount: '480.00',
      originalAmount: '540.00',
      discountAmount: '60.00',
      actualPaidAmount: '480.00',
      offlineRefundAmount: '200.00',
      offlineRefundByStaffId: 'staff-1',
      deliveries: [],
      deliveryBatches: [
        {
          id: 'batch-2',
          version: 2,
          items: [
            {
              id: 'item-1',
              recipeId: 'rec-1',
              recipeVersion: 2,
              sortOrder: 0,
              recipe: {
                id: 'rec-1',
                recipeId: 'CR001',
                name: '低脂兔肉餐',
                nutritionStandard: 'FEDIAF_2025',
                energyDensityKcalPerKg: 1250,
              },
            },
            {
              id: 'item-2',
              recipeId: 'rec-2',
              recipeVersion: 1,
              sortOrder: 1,
              recipe: {
                id: 'rec-2',
                recipeId: 'CR002',
                name: '低敏鹿肉餐',
                nutritionStandard: 'FEDIAF_2025',
                energyDensityKcalPerKg: 1180,
              },
            },
          ],
        },
      ],
    };

    const openAftersales = [
      {
        id: 'as-1',
        type: 'RECIPE_ADJUSTMENT',
        status: 'PROCESSING',
        statusLabel: '处理中',
        source: 'CUSTOMER',
        description: '第2份想把鹿肉换成火鸡胸',
        deliveryItemIds: ['item-2'],
        createdAt: '2026-12-09T00:00:00.000Z',
        hoursWaiting: 3,
      },
    ];

    const { controller, viewService } = createController({
      order,
      openAftersales,
      staffUser: { nickname: '张晓敏', phone: '13800001111' },
    });

    const res = await controller.getOrderDetail(
      { user: { role: 'ADMIN' } },
      'CR202612090001',
    );

    expect(res.data.amount).toBe(480);
    expect(res.data.originalAmount).toBe(540);
    expect(res.data.discountAmount).toBe(60);
    expect(res.data.offlineRefundByStaffName).toBe('张晓敏');
    expect(res.data.deliveredRecipes).toHaveLength(2);
    expect(res.data.deliveredRecipes[0]).toMatchObject({
      deliveryItemId: 'item-1',
      recipeId: 'rec-1',
      name: '低脂兔肉餐',
      version: 2,
    });
    expect(res.data.deliveredRecipes[1]).toMatchObject({
      deliveryItemId: 'item-2',
      recipeId: 'rec-2',
      name: '低敏鹿肉餐',
    });
    expect(res.data.openAftersales).toEqual(openAftersales);
    expect(viewService.buildStaffView).toHaveBeenCalledWith(
      expect.objectContaining({
        hasAnyDelivery: true,
        hasOpenAftersale: true,
      }),
    );
  });

  it('单份老订单无批次时自动回落 order.recipe 作为 deliveredRecipes', async () => {
    const order = {
      id: 'order-uuid-2',
      orderId: 'CR202610010002',
      status: 'COMPLETED',
      amount: '299.00',
      recipeId: 'rec-legacy',
      recipe: {
        id: 'rec-legacy',
        recipeId: 'CR-OLD',
        name: '老单鸡胸拌食',
        nutritionStandard: 'NRC',
        energyDensityKcalPerKg: 1300,
      },
      deliveries: [{ id: 'del-1', version: 1, recipeVersion: 3 }],
      deliveryBatches: [],
    };

    const { controller } = createController({ order });
    const res = await controller.getOrderDetail(
      { user: { role: 'ADMIN' } },
      'CR202610010002',
    );

    expect(res.data.deliveredRecipes).toEqual([
      {
        deliveryItemId: null,
        recipeId: 'rec-legacy',
        recipeBizId: 'CR-OLD',
        name: '老单鸡胸拌食',
        version: 3,
        nutritionStandard: 'NRC',
        energyDensityKcalPerKg: 1300,
      },
    ]);
  });

  it('getOrderDeliveries：多份订单无老单份交付记录时从批次表补齐并映射员工姓名', async () => {
    const { controller } = createController({
      deliveries: [],
      deliveryBatches: [
        {
          id: 'batch-2',
          version: 2,
          deliveredBy: 'staff-1',
          deliveredAt: new Date('2026-12-08T10:00:00.000Z'),
          notifyStatus: 'SENT',
          notifiedAt: new Date('2026-12-08T10:00:01.000Z'),
          confirmedAt: null,
          _count: { items: 2 },
        },
        {
          id: 'batch-1',
          version: 1,
          deliveredBy: 'staff-1',
          deliveredAt: new Date('2026-12-07T10:00:00.000Z'),
          notifyStatus: 'SENT',
          notifiedAt: new Date('2026-12-07T10:00:01.000Z'),
          confirmedAt: null,
          _count: { items: 2 },
        },
      ],
      staffUsers: [{ id: 'staff-1', nickname: '赵老师', phone: '13900002222' }],
    });

    const res = await controller.getOrderDeliveries('CR202612090001');
    expect(res.data.items).toHaveLength(2);
    expect(res.data.items[0]).toMatchObject({
      version: 2,
      isCurrent: true,
      recipeCount: 2,
      deliveredByName: '赵老师',
    });
    expect(res.data.items[1]).toMatchObject({
      version: 1,
      isCurrent: false,
      deliveredByName: '赵老师',
    });
  });
});
