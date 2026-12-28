import { SupplementInventoryService } from '../supplement-inventory.service';
import { SupplementPackagingService } from '../supplement-packaging.service';
import { SupplementNotificationService } from '../supplement-notification.service';
import { addMonths } from '../supplement-order.service';
import { createDefaultPackagingDeductionConfig } from '../../config/packaging-deduction-config';

describe('Supplement chain regression fixes (2026-12-24)', () => {
  const originalFlag = process.env.SUPPLEMENT_INVENTORY_RESERVATION_ENABLED;

  beforeEach(() => {
    process.env.SUPPLEMENT_INVENTORY_RESERVATION_ENABLED = 'true';
  });

  afterAll(() => {
    process.env.SUPPLEMENT_INVENTORY_RESERVATION_ENABLED = originalFlag;
  });

  it('consumeForOrder deducts from current order items instead of stale allocation lines', async () => {
    const createManyLedger = jest.fn().mockResolvedValue({ count: 2 });
    const updateAlloc = jest.fn().mockResolvedValue({});
    const tx: any = {
      inventoryAllocation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'alloc-1' }),
        update: updateAlloc,
      },
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-1',
          items: [
            {
              ingredientId: 'ing-algae',
              name: '藻油',
              unit: '粒',
              packedAmount: 15,
              bags: 3,
            },
            {
              ingredientId: 'ing-bone',
              name: '骨粉',
              unit: 'g',
              packedAmount: 13.4,
              bags: 3,
            },
          ],
        }),
      },
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'ing-algae', name: '藻油', baseUnit: 'PCS', unitDisplayLabel: '粒' },
          { id: 'ing-bone', name: '骨粉', baseUnit: 'G', unitDisplayLabel: 'g' },
        ]),
      },
      inventoryLedgerEntry: {
        createMany: createManyLedger,
      },
    };

    const service = new SupplementInventoryService({} as any);
    await service.consumeForOrder(tx, 'ord-1', { allowMissing: true });

    expect(createManyLedger).toHaveBeenCalledTimes(1);
    const ledgerRows = createManyLedger.mock.calls[0][0].data;
    expect(ledgerRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ingredientId: 'ing-algae',
          deltaG: -45,
          sourceType: 'SUPPLEMENT_PACK_CONSUMPTION',
          sourceId: 'ord-1',
        }),
        expect.objectContaining({
          ingredientId: 'ing-bone',
          deltaG: -40.2,
          sourceType: 'SUPPLEMENT_PACK_CONSUMPTION',
          sourceId: 'ord-1',
        }),
      ]),
    );
    expect(updateAlloc).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'alloc-1' },
        data: expect.objectContaining({ status: 'CONSUMED' }),
      }),
    );
  });

  it('syncReservationForOrder replaces ACTIVE allocation lines with latest order items', async () => {
    const deleteLines = jest.fn().mockResolvedValue({ count: 1 });
    const createLines = jest.fn().mockResolvedValue({ count: 1 });
    const tx: any = {
      inventoryAllocation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'alloc-active' }),
      },
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-split',
          items: [
            {
              ingredientId: 'ing-cod',
              name: '鱼肝油',
              unit: '粒',
              packedAmount: 5,
              bags: 3,
            },
          ],
        }),
      },
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'ing-cod', name: '鱼肝油', baseUnit: 'PCS', unitDisplayLabel: '粒' },
        ]),
      },
      inventoryAllocationLine: {
        deleteMany: deleteLines,
        createMany: createLines,
      },
    };

    const service = new SupplementInventoryService({} as any);
    await service.syncReservationForOrder(tx, 'ord-split');

    expect(deleteLines).toHaveBeenCalledWith({
      where: { allocationId: 'alloc-active' },
    });
    expect(createLines).toHaveBeenCalledWith({
      data: [
        {
          allocationId: 'alloc-active',
          ingredientId: 'ing-cod',
          quantityG: 15,
        },
      ],
    });
  });

  it('consumePackagingForOrder deducts 1 cover label per set in addition to 1 label per foil pouch', async () => {
    const cfg = createDefaultPackagingDeductionConfig();
    cfg.supplementPouchTiers = {
      small6x8IngredientId: 'pouch-6x8',
      medium8x11IngredientId: 'pouch-8x11',
      large10x15IngredientId: 'pouch-10x15',
    };
    cfg.supplementLabelIngredientId = 'lbl-40x60';
    cfg.supplementZipBagIngredientId = 'zip-10x20';
    cfg.supplementDesiccantIngredientId = 'desiccant-1';
    cfg.supplementBoxIngredientId = 'box-6';
    cfg.supplementIcePacksPerBox = 2;

    const createManyLedger = jest.fn().mockResolvedValue({ count: 7 });
    const tx: any = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-pack-1',
          bagCount: 18,
          portionMultiplier: 3,
          items: [
            {
              ingredientId: 'ing-1',
              name: '骨粉',
              unit: 'g',
              physicalForm: 'POWDER',
              packedAmount: 13.4,
              bags: 3,
            },
            {
              ingredientId: 'ing-2',
              name: '柠檬酸镁',
              unit: '粒',
              physicalForm: 'CAPSULE',
              packedAmount: 2,
              bags: 3,
            },
          ],
        }),
      },
      supplementPackagingRule: { findMany: jest.fn().mockResolvedValue([]) },
      ingredient: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryLedgerEntry: { createMany: createManyLedger },
    };

    const globalConfigService: any = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultIcePackId: 'ice-200ml',
        packagingDeductionConfig: cfg,
      }),
    };

    const service = new SupplementPackagingService(
      tx,
      {} as any,
      globalConfigService,
    );
    await service.consumePackagingForOrder(tx, 'ord-pack-1', {
      shippingType: 'NORMAL',
      boxCount: 1,
    });

    const rows = createManyLedger.mock.calls[0][0].data;
    const labelRow = rows.find((r: any) => r.ingredientId === 'lbl-40x60');
    // 6 foil pouches + 3 set cover labels = 9 labels
    expect(labelRow).toMatchObject({
      ingredientId: 'lbl-40x60',
      deltaG: -9,
      sourceType: 'PACKAGING_CONSUMPTION',
      sourceId: 'ord-pack-1:supplement',
    });
  });

  it('SupplementNotificationService formats SHIPPED subscription message with aligned template keys and Shanghai time', async () => {
    const sendSubscriptionMessage = jest
      .fn()
      .mockResolvedValue({ success: true, msgid: 'msg-1' });
    const prisma: any = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-ship-1',
          orderNo: 'SP20261224-001',
          userId: 'user-1',
          packingDate: new Date('2026-12-24T00:00:00.000Z'),
          trackingNumber: 'SF0207163395714',
          carrierCode: 'SF',
          shippedAt: new Date('2026-12-24T12:39:47.000Z'),
          paymentMethod: 'WECHAT_PAY',
          adjustedAt: null,
          adjustmentNote: null,
          priceDiffRefundAmount: null,
          priceDiffSubsidyAmount: null,
          priceDiffRefundStatus: null,
          items: [],
        }),
      },
      customerMessage: { create: jest.fn().mockResolvedValue({}) },
      supplementShopConfig: {
        findUnique: jest.fn().mockResolvedValue({
          wechatTemplateScheduled: 'tpl-sched',
          wechatTemplateShipped: 'tpl-ship',
          wechatTemplateDelay: 'tpl-delay',
          wechatTemplateAftersale: 'tpl-after',
        }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ wechatOpenid: 'openid-1' }),
      },
    };

    const service = new SupplementNotificationService(prisma, {
      sendSubscriptionMessage,
    } as any);
    await service.notify('ord-ship-1', 'SHIPPED');

    expect(sendSubscriptionMessage).toHaveBeenCalledWith({
      touser: 'openid-1',
      template_id: 'tpl-ship',
      page: 'pages/supplement-order-detail/index?orderId=ord-ship-1',
      data: {
        thing2: { value: 'Setar赛文的食堂补剂单' },
        thing5: { value: '顺丰速运' },
        character_string1: { value: 'SF0207163395714' },
        time4: { value: '2026-12-24 20:39:47' },
        thing6: { value: '点击查看补剂清单与物流' },
      },
    });
  });

  it('SupplementNotificationService COMPLETED writes in-app message only and skips WeChat shipping template', async () => {
    const sendSubscriptionMessage = jest.fn();
    const createMessage = jest.fn().mockResolvedValue({});
    const prisma: any = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-comp-1',
          orderNo: 'SP20261224-002',
          userId: 'user-1',
          packingDate: new Date('2026-12-24T00:00:00.000Z'),
          trackingNumber: 'SF0207163395714',
          carrierCode: 'SF',
          shippedAt: new Date('2026-12-24T12:39:47.000Z'),
          paymentMethod: 'WECHAT_PAY',
          adjustedAt: null,
          adjustmentNote: null,
          priceDiffRefundAmount: null,
          priceDiffSubsidyAmount: null,
          priceDiffRefundStatus: null,
          items: [],
        }),
      },
      customerMessage: { create: createMessage },
      supplementShopConfig: {
        findUnique: jest.fn().mockResolvedValue({
          wechatTemplateScheduled: 'tpl-sched',
          wechatTemplateShipped: 'tpl-ship',
          wechatTemplateDelay: 'tpl-delay',
          wechatTemplateAftersale: 'tpl-after',
        }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ wechatOpenid: 'openid-1' }),
      },
    };

    const service = new SupplementNotificationService(prisma, {
      sendSubscriptionMessage,
    } as any);
    await service.notify('ord-comp-1', 'COMPLETED');

    expect(createMessage).toHaveBeenCalledTimes(1);
    expect(createMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customerId: 'user-1',
          category: 'SHIPPING',
          title: '补剂订单已完成',
        }),
      }),
    );
    expect(sendSubscriptionMessage).not.toHaveBeenCalled();
  });

  it('reconciles ledger delta with next sourceVersion when a PACKED order is adjusted before shipping', async () => {
    const createManyLedger = jest.fn().mockResolvedValue({ count: 2 });
    const tx: any = {
      inventoryAllocation: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-packed-1',
          items: [
            {
              ingredientId: 'ing-algae',
              name: '藻油',
              unit: '粒',
              packedAmount: 15,
              bags: 3,
            },
          ],
        }),
      },
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'ing-algae', name: '藻油', baseUnit: 'PCS', unitDisplayLabel: '粒' },
        ]),
      },
      inventoryLedgerEntry: {
        findMany: jest.fn().mockResolvedValue([
          { ingredientId: 'ing-fish', deltaG: -75, sourceVersion: 1 },
        ]),
        createMany: createManyLedger,
      },
    };

    const service = new SupplementInventoryService({} as any);
    await service.consumeForOrder(tx, 'ord-packed-1', { allowMissing: true });

    expect(createManyLedger).toHaveBeenCalledTimes(1);
    const rows = createManyLedger.mock.calls[0][0].data;
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ingredientId: 'ing-fish',
          deltaG: 75,
          sourceVersion: 2,
          sourceType: 'SUPPLEMENT_PACK_CONSUMPTION',
        }),
        expect.objectContaining({
          ingredientId: 'ing-algae',
          deltaG: -45,
          sourceVersion: 2,
          sourceType: 'SUPPLEMENT_PACK_CONSUMPTION',
        }),
      ]),
    );
  });

  it('skips WeChat SHIPPED/COMPLETED subscription push when trackingNumber is empty (e.g. self-use order)', async () => {
    const sendSubscriptionMessage = jest.fn();
    const prisma: any = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-self-1',
          orderNo: 'SP20261224-002',
          userId: 'user-1',
          packingDate: new Date('2026-12-24T00:00:00.000Z'),
          trackingNumber: null,
          carrierCode: null,
          shippedAt: null,
          paymentMethod: 'WECHAT_PAY',
          adjustedAt: null,
          adjustmentNote: null,
          priceDiffRefundAmount: null,
          priceDiffSubsidyAmount: null,
          priceDiffRefundStatus: null,
          items: [],
        }),
      },
      customerMessage: { create: jest.fn().mockResolvedValue({}) },
      supplementShopConfig: {
        findUnique: jest.fn().mockResolvedValue({
          wechatTemplateScheduled: 'tpl-sched',
          wechatTemplateShipped: 'tpl-ship',
          wechatTemplateDelay: 'tpl-delay',
          wechatTemplateAftersale: 'tpl-after',
        }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ wechatOpenid: 'openid-1' }),
      },
    };

    const service = new SupplementNotificationService(prisma, {
      sendSubscriptionMessage,
    } as any);
    await service.notify('ord-self-1', 'COMPLETED');

    expect(sendSubscriptionMessage).not.toHaveBeenCalled();
  });

  it('addMonths uses Shanghai calendar day so 00:00~07:59 Beijing printing matches expiry date exactly', () => {
    // 2026-12-25 00:30:00+08:00 === 2026-12-24T16:30:00.000Z
    expect(
      addMonths(new Date('2026-12-24T16:30:00.000Z'), 6)
        .toISOString()
        .slice(0, 10),
    ).toBe('2027-06-25');
    // 2027-03-01 00:30:00+08:00 === 2027-02-28T16:30:00.000Z
    expect(
      addMonths(new Date('2027-02-28T16:30:00.000Z'), 6)
        .toISOString()
        .slice(0, 10),
    ).toBe('2027-09-01');
  });

  it('getShortages does not double-count required when no active allocation exists', async () => {
    const tx: any = {
      inventoryAllocation: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-short-1',
          items: [
            {
              ingredientId: 'ing-1',
              name: '藻油',
              unit: '粒',
              packedAmount: 10,
              bags: 1,
            },
          ],
        }),
      },
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'ing-1', name: '藻油', baseUnit: 'PCS', unitDisplayLabel: '粒' },
        ]),
      },
      inventoryLedgerEntry: {
        groupBy: jest.fn().mockResolvedValue([
          { ingredientId: 'ing-1', _sum: { deltaG: 10 } },
        ]),
      },
      inventoryAllocationLine: {
        groupBy: jest.fn().mockResolvedValue([]),
      },
    };

    const service = new SupplementInventoryService({} as any);
    const shortages = await service.getShortages(tx, 'ord-short-1');
    expect(shortages).toEqual([]);
  });
});
