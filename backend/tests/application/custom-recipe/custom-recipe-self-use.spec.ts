import { CustomRecipeStatus, TargetGoal } from '@prisma/client';
import { CustomRecipeService } from '../../../src/application/custom-recipe/custom-recipe.service';
import { CustomRecipePricingService } from '../../../src/application/custom-recipe/custom-recipe-pricing.service';

describe('CustomRecipeService · Internal Self-Use Order (Spec 2 + Spec 1 Cancel)', () => {
  const buildService = (prismaOverrides: Record<string, any> = {}) => {
    const prisma: any = {
      dog: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'dog-1',
          ownerId: 'admin-1',
          name: '七七',
        }),
        findFirst: jest.fn().mockResolvedValue({
          id: 'dog-1',
          ownerId: 'admin-1',
          name: '七七',
        }),
      },
      customRecipeOrder: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'cr-pk-1',
          orderId: data.orderId || 'CR202612150001',
          ...data,
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      customRecipeSchedule: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({
          date: new Date('2026-12-16T00:00:00.000Z'),
          capacity: 5,
          bookedCount: 0,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      customRecipeOfflineRefund: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
      ...prismaOverrides,
    };

    const configService: any = {
      getConfig: jest.fn().mockResolvedValue({
        feeAmount: 299,
        dailyCapacity: 5,
        deliveryWorkDays: 2,
        multiRecipeEnabled: true,
        maxRecipeQuantity: 5,
        dailyDesignMinutes: 480,
        minutesPerRecipe: 120,
        multiRecipeDiscounts: [
          { quantity: 2, discountRate: 0.05, label: '95折' },
          { quantity: 3, discountRate: 0.08, label: '92折' },
          { quantity: 4, discountRate: 0.1, label: '9折' },
          { quantity: 5, discountRate: 0.12, label: '88折' },
        ],
        weekdayRules: [
          { weekday: 1, capacity: 5, enabled: true },
          { weekday: 2, capacity: 5, enabled: true },
          { weekday: 3, capacity: 5, enabled: true },
          { weekday: 4, capacity: 5, enabled: true },
          { weekday: 5, capacity: 5, enabled: true },
          { weekday: 6, capacity: 5, enabled: true },
          { weekday: 0, capacity: 5, enabled: true },
        ],
      }),
    };

    const pricingService = new CustomRecipePricingService();
    const service = new CustomRecipeService(
      prisma,
      {} as any,
      configService,
      pricingService,
    );
    return { service, prisma };
  };

  it('creates 0-yuan PAID self-use order, occupies daily booking quota, preserves quote snapshot, and triggers syncPaidOrderToHealthProfile', async () => {
    const { service, prisma } = buildService();
    const slotSpy = jest
      .spyOn(service as any, 'createOrderAtNextAvailableSlot')
      .mockImplementation(async (_qty: any, _cfg: any, buildData: any) => {
        const data = buildData({
          scheduledDate: new Date('2026-12-16T00:00:00.000Z'),
          estimatedDeliveryDate: new Date('2026-12-18T00:00:00.000Z'),
        });
        return {
          id: 'cr-pk-self-1',
          orderId: 'CR202612150009',
          healthInfoSyncedAt: null,
          ...data,
        };
      });
    const syncSpy = jest
      .spyOn(service, 'syncPaidOrderToHealthProfile')
      .mockResolvedValue({ synced: true });

    const created = await service.createOrder({
      customerId: 'admin-1',
      dogId: 'dog-1',
      targetGoal: TargetGoal.MAINTAIN,
      allergies: [],
      allergyStatus: 'NO_ALLERGY',
      currentFoodMain: 'DRY_FOOD',
      changeReasons: ['HEALTH'],
      medicalConditions: [],
      preferredIngredients: [],
      dislikedIngredients: [],
      syncToHealthProfile: true,
      isSelfUse: true,
      createdByStaffId: 'admin-1',
    });

    expect(slotSpy).toHaveBeenCalledTimes(1);
    expect(created.status).toBe(CustomRecipeStatus.PAID);
    expect(created.isSelfUse).toBe(true);
    expect(created.isGift).toBe(false);
    expect(created.amount).toBe(0);
    expect(created.actualPaidAmount).toBe(0);
    expect(created.paymentChannel).toBe('SELF_USE');
    expect(created.paymentConfirmedAt).toBeInstanceOf(Date);
    expect(created.createdByStaffId).toBe('admin-1');
    expect(Number(created.originalAmount)).toBeGreaterThan(0);
    expect(syncSpy).toHaveBeenCalledWith('cr-pk-self-1');
    void prisma;
  });

  it('Spec 1 cancel integration: getAdminCancelPreview routes PAID self-use to NO_REFUND and blocks IN_PROGRESS / COMPLETED', async () => {
    const { service, prisma } = buildService();
    jest.spyOn(service, 'resolveOrderRef').mockResolvedValue({
      id: 'cr-pk-1',
      orderId: 'CR202612150001',
    } as any);

    prisma.customRecipeOrder.findUnique.mockResolvedValueOnce({
      id: 'cr-pk-1',
      orderId: 'CR202612150001',
      status: CustomRecipeStatus.PAID,
      isSelfUse: true,
      isGift: false,
      amount: 0,
      actualPaidAmount: 0,
      paymentChannel: 'SELF_USE',
      paymentConfirmedAt: new Date('2026-12-15T01:00:00Z'),
    });

    const paidPreview = await service.getAdminCancelPreview('CR202612150001');
    expect(paidPreview.cancellable).toBe(true);
    expect(paidPreview.scenario).toBe('NO_REFUND');
    expect(paidPreview.remainingRefundAmount).toBe(0);

    for (const lockedStatus of [
      CustomRecipeStatus.IN_PROGRESS,
      CustomRecipeStatus.COMPLETED,
    ]) {
      prisma.customRecipeOrder.findUnique.mockResolvedValueOnce({
        id: 'cr-pk-1',
        orderId: 'CR202612150001',
        status: lockedStatus,
        isSelfUse: true,
        isGift: false,
        amount: 0,
        actualPaidAmount: 0,
        paymentChannel: 'SELF_USE',
        paymentConfirmedAt: new Date('2026-12-15T01:00:00Z'),
      });
      const lockedPreview =
        await service.getAdminCancelPreview('CR202612150001');
      expect(lockedPreview.cancellable).toBe(false);
    }
  });

  it('cancelOrderByCustomer on PAID self-use cancels and releases schedule WITHOUT calling WeChat refund; rejects IN_PROGRESS self-use', async () => {
    const { service, prisma } = buildService();
    jest.spyOn(service, 'resolveOrderRef').mockResolvedValue({
      id: 'cr-pk-1',
      orderId: 'CR202612150001',
    } as any);
    const releaseSpy = jest
      .spyOn(service as any, 'releaseScheduleCapacity')
      .mockResolvedValue(undefined);
    const refundFn = jest.fn();

    prisma.customRecipeOrder.findUnique.mockResolvedValueOnce({
      id: 'cr-pk-1',
      orderId: 'CR202612150001',
      customerId: 'admin-1',
      status: CustomRecipeStatus.PAID,
      scheduledDate: new Date('2026-12-16T00:00:00.000Z'),
      recipeQuantity: 1,
      allergyReportDrafts: [],
      paymentChannel: 'SELF_USE',
      orderSource: 'SELF',
      paymentConfirmedAt: new Date('2026-12-15T01:00:00Z'),
      amount: 0,
      actualPaidAmount: 0,
      isSelfUse: true,
    });

    const result = await service.cancelOrderByCustomer(
      'CR202612150001',
      'admin-1',
      refundFn,
      '暂不需要',
    );
    expect(result).toEqual({ cancelled: true, refundStatus: null });
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(refundFn).not.toHaveBeenCalled();

    // IN_PROGRESS self-use -> blocked
    prisma.customRecipeOrder.findUnique.mockResolvedValueOnce({
      id: 'cr-pk-1',
      orderId: 'CR202612150001',
      customerId: 'admin-1',
      status: CustomRecipeStatus.IN_PROGRESS,
      scheduledDate: new Date('2026-12-16T00:00:00.000Z'),
      recipeQuantity: 1,
      allergyReportDrafts: [],
      paymentChannel: 'SELF_USE',
      orderSource: 'SELF',
      paymentConfirmedAt: new Date('2026-12-15T01:00:00Z'),
      amount: 0,
      actualPaidAmount: 0,
      isSelfUse: true,
    });
    await expect(
      service.cancelOrderByCustomer('CR202612150001', 'admin-1', refundFn),
    ).rejects.toThrow('已进入制作中');
  });
});
