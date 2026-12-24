jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1',
}));

import { ReplenishmentService } from '../replenishment.service';
import { PurchaseList } from '../../../domain/purchasing/purchase-list.entity';
import { PurchaseItem } from '../../../domain/purchasing/purchase-item.entity';
import { PurchaseRecord } from '../../../domain/purchasing/purchase-record.entity';
import {
  PurchaseListKind,
  PurchaseListStatus,
} from '../../../domain/purchasing/enums';

describe('ReplenishmentService.confirmArrival auto price sync', () => {
  it('syncs ingredient currentPricePerPurchaseUnit and records history on arrival', async () => {
    const list = new PurchaseList({
      id: 'list-algae-1',
      targetDate: new Date('2026-12-19T04:00:00Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 266.22,
      itemCount: 1,
      items: [
        new PurchaseItem({
          id: 'item-algae-1',
          purchaseListId: 'list-algae-1',
          ingredientId: 'ing-algae',
          ingredientName: '藻油',
          type: 'SUPPLEMENT' as any,
          quantityNeeded: 1,
          quantityUnit: '瓶',
          estimatedCost: 266.22,
          purchaseChannel: 'iHerb',
        }),
      ],
      createdById: 'admin-1',
      sourceOrderIds: [],
      isDraft: false,
      arrivedAt: null,
    });
    const record = new PurchaseRecord({
      id: 'rec-algae-1',
      purchaseListId: 'list-algae-1',
      purchaseItemId: 'item-algae-1',
      ingredientId: 'ing-algae',
      ingredientName: '藻油',
      purchaseChannel: 'iHerb',
      actualQuantity: 1,
      actualBaseQuantity: 60,
      actualBaseUnit: 'PCS',
      actualCost: 266.22,
    });

    const purchaseListRepository: any = {
      findById: jest.fn().mockResolvedValue(list),
      save: jest.fn().mockResolvedValue(list),
    };
    const purchaseRecordRepository: any = {
      findByPurchaseListId: jest.fn().mockResolvedValue([record]),
    };
    const ingredientUpdate = jest.fn().mockResolvedValue({});
    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-algae',
            name: '藻油',
            type: 'SUPPLEMENT',
            purchaseUnit: '瓶',
            purchaseToBaseRatio: 60,
            currentPricePerPurchaseUnit: 299.82,
          },
        ]),
        update: ingredientUpdate,
      },
    };
    const inventoryService: any = {
      inboundFromPurchaseRecords: jest
        .fn()
        .mockResolvedValue({ createdCount: 1, skippedCount: 0 }),
    };
    const costHistory: any = {
      record: jest.fn().mockResolvedValue(undefined),
    };

    const service = new ReplenishmentService(
      purchaseListRepository,
      purchaseRecordRepository,
      prisma,
      {} as any,
      inventoryService,
      costHistory,
    );

    const result = await service.confirmArrival('list-algae-1', 'admin-1', 'ADMIN');

    expect(ingredientUpdate).toHaveBeenCalledWith({
      where: { id: 'ing-algae' },
      data: { currentPricePerPurchaseUnit: 266.22 },
    });
    expect(costHistory.record).toHaveBeenCalledWith(
      expect.objectContaining({
        ingredientId: 'ing-algae',
        oldCost: 299.82,
        newCost: 266.22,
        source: 'REIMBURSEMENT',
        purchaseRecordId: 'rec-algae-1',
        operatorId: 'admin-1',
      }),
    );
    expect(result.priceChanges).toEqual([
      {
        ingredientId: 'ing-algae',
        ingredientName: '藻油',
        purchaseUnit: '瓶',
        oldPrice: 299.82,
        newPrice: 266.22,
        changePct: -11.21,
        status: 'APPLIED',
      },
    ]);
  });

  it('prorates order-level coupon discount (paidAmount < actualCost) before syncing price', async () => {
    const list = new PurchaseList({
      id: 'list-discount-1',
      targetDate: new Date('2026-12-19T04:00:00Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 300.83,
      paidAmount: 266.22,
      shippingFee: 0,
      packagingFee: 0,
      personalAmount: 0,
      itemCount: 1,
      items: [
        new PurchaseItem({
          id: 'item-1',
          purchaseListId: 'list-discount-1',
          ingredientId: 'ing-algae',
          ingredientName: '藻油',
          type: 'SUPPLEMENT' as any,
          quantityNeeded: 1,
          quantityUnit: '瓶',
          estimatedCost: 300.83,
          purchaseChannel: 'iHerb',
        }),
      ],
      createdById: 'admin-1',
      sourceOrderIds: [],
      isDraft: false,
      arrivedAt: null,
    });
    const record = new PurchaseRecord({
      id: 'rec-discount-1',
      purchaseListId: 'list-discount-1',
      purchaseItemId: 'item-1',
      ingredientId: 'ing-algae',
      ingredientName: '藻油',
      purchaseChannel: 'iHerb',
      actualQuantity: 1,
      actualBaseQuantity: 60,
      actualBaseUnit: 'PCS',
      actualCost: 300.83,
    });

    const ingredientUpdate = jest.fn().mockResolvedValue({});
    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-algae',
            name: '藻油',
            type: 'SUPPLEMENT',
            purchaseUnit: '瓶',
            purchaseToBaseRatio: 60,
            currentPricePerPurchaseUnit: 299.82,
          },
        ]),
        update: ingredientUpdate,
      },
    };
    const service = new ReplenishmentService(
      { findById: jest.fn().mockResolvedValue(list), save: jest.fn().mockResolvedValue(list) } as any,
      { findByPurchaseListId: jest.fn().mockResolvedValue([record]) } as any,
      prisma,
      {} as any,
      { inboundFromPurchaseRecords: jest.fn().mockResolvedValue({ createdCount: 1, skippedCount: 0 }) } as any,
      { record: jest.fn().mockResolvedValue(undefined) } as any,
    );

    const result = await service.confirmArrival('list-discount-1', 'admin-1', 'ADMIN');
    expect(ingredientUpdate).toHaveBeenCalledWith({
      where: { id: 'ing-algae' },
      data: { currentPricePerPurchaseUnit: 266.22 },
    });
    expect(result.priceChanges[0]).toMatchObject({
      oldPrice: 299.82,
      newPrice: 266.22,
      status: 'APPLIED',
    });
  });

  it('blocks absurd (>5x) price jump caused by quantity/unit typo and does not overwrite live price', async () => {
    const list = new PurchaseList({
      id: 'list-typo-1',
      targetDate: new Date('2026-12-24T04:00:00Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 266.22,
      paidAmount: 266.22,
      itemCount: 1,
      items: [
        new PurchaseItem({
          id: 'item-1',
          purchaseListId: 'list-typo-1',
          ingredientId: 'ing-algae',
          ingredientName: '藻油',
          type: 'SUPPLEMENT' as any,
          quantityNeeded: 1,
          quantityUnit: '粒',
          estimatedCost: 266.22,
          purchaseChannel: 'iHerb',
        }),
      ],
      createdById: 'admin-1',
      sourceOrderIds: [],
      isDraft: false,
      arrivedAt: null,
    });
    // Typo: entered actualBaseQuantity=1 instead of 60 -> 60x price!
    const record = new PurchaseRecord({
      id: 'rec-typo-1',
      purchaseListId: 'list-typo-1',
      purchaseItemId: 'item-1',
      ingredientId: 'ing-algae',
      ingredientName: '藻油',
      purchaseChannel: 'iHerb',
      actualQuantity: 1,
      actualBaseQuantity: 1,
      actualBaseUnit: 'PCS',
      actualCost: 266.22,
    });

    const ingredientUpdate = jest.fn().mockResolvedValue({});
    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-algae',
            name: '藻油',
            type: 'SUPPLEMENT',
            purchaseUnit: '瓶',
            purchaseToBaseRatio: 60,
            currentPricePerPurchaseUnit: 266.22,
          },
        ]),
        update: ingredientUpdate,
      },
    };
    const service = new ReplenishmentService(
      { findById: jest.fn().mockResolvedValue(list), save: jest.fn().mockResolvedValue(list) } as any,
      { findByPurchaseListId: jest.fn().mockResolvedValue([record]) } as any,
      prisma,
      {} as any,
      { inboundFromPurchaseRecords: jest.fn().mockResolvedValue({ createdCount: 1, skippedCount: 0 }) } as any,
      { record: jest.fn().mockResolvedValue(undefined) } as any,
    );

    const result = await service.confirmArrival('list-typo-1', 'admin-1', 'ADMIN');
    expect(ingredientUpdate).not.toHaveBeenCalled();
    expect(result.priceChanges).toHaveLength(1);
    expect(result.priceChanges[0]).toMatchObject({
      ingredientId: 'ing-algae',
      status: 'BLOCKED',
    });
    expect(result.priceChanges[0].reason).toContain('60.00 倍');
  });

  it('preserves 4-decimal precision for low-unit-price per-gram ingredients', async () => {
    const list = new PurchaseList({
      id: 'list-gram-1',
      targetDate: new Date('2026-12-24T04:00:00Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 34,
      paidAmount: 34,
      itemCount: 1,
      items: [
        new PurchaseItem({
          id: 'item-1',
          purchaseListId: 'list-gram-1',
          ingredientId: 'ing-meat',
          ingredientName: '鸡胸肉',
          type: 'FOOD' as any,
          quantityNeeded: 1000,
          quantityUnit: 'g',
          estimatedCost: 34,
          purchaseChannel: '山姆',
        }),
      ],
      createdById: 'admin-1',
      sourceOrderIds: [],
      isDraft: false,
      arrivedAt: null,
    });
    const record = new PurchaseRecord({
      id: 'rec-gram-1',
      purchaseListId: 'list-gram-1',
      purchaseItemId: 'item-1',
      ingredientId: 'ing-meat',
      ingredientName: '鸡胸肉',
      purchaseChannel: '山姆',
      actualQuantity: 1000,
      actualBaseQuantity: 1000,
      actualBaseUnit: 'G',
      actualCost: 34,
    });

    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-meat',
            name: '鸡胸肉',
            type: 'FOOD',
            purchaseUnit: 'g',
            purchaseToBaseRatio: 1,
            currentPricePerPurchaseUnit: 0.029,
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const service = new ReplenishmentService(
      { findById: jest.fn().mockResolvedValue(list), save: jest.fn().mockResolvedValue(list) } as any,
      { findByPurchaseListId: jest.fn().mockResolvedValue([record]) } as any,
      prisma,
      {} as any,
      { inboundFromPurchaseRecords: jest.fn().mockResolvedValue({ createdCount: 1, skippedCount: 0 }) } as any,
      { record: jest.fn().mockResolvedValue(undefined) } as any,
    );

    const result = await service.confirmArrival('list-gram-1', 'admin-1', 'ADMIN');
    expect(result.priceChanges[0]).toMatchObject({
      oldPrice: 0.029,
      newPrice: 0.034,
      changePct: 17.24,
      status: 'APPLIED',
    });
  });

  it('revokeArrival rolls back ingredient price synced on arrival', async () => {
    const list = new PurchaseList({
      id: 'list-rev-1',
      targetDate: new Date('2026-12-24T04:00:00Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 266.22,
      paidAmount: 266.22,
      itemCount: 1,
      items: [
        new PurchaseItem({
          id: 'item-1',
          purchaseListId: 'list-rev-1',
          ingredientId: 'ing-algae',
          ingredientName: '藻油',
          type: 'SUPPLEMENT' as any,
          quantityNeeded: 1,
          quantityUnit: '瓶',
          estimatedCost: 266.22,
          purchaseChannel: 'iHerb',
        }),
      ],
      createdById: 'admin-1',
      sourceOrderIds: [],
      isDraft: false,
      arrivedAt: new Date('2026-12-24T10:00:00Z'),
    });
    const record = new PurchaseRecord({
      id: 'rec-rev-1',
      purchaseListId: 'list-rev-1',
      purchaseItemId: 'item-1',
      ingredientId: 'ing-algae',
      ingredientName: '藻油',
      purchaseChannel: 'iHerb',
      actualQuantity: 1,
      actualBaseQuantity: 60,
      actualBaseUnit: 'PCS',
      actualCost: 266.22,
    });
    const ingredientUpdate = jest.fn().mockResolvedValue({});
    const costRecord = jest.fn().mockResolvedValue(undefined);
    const prisma: any = {
      ingredientPriceHistory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'h-1',
            ingredientId: 'ing-algae',
            oldCostPerBaseUnit: 299.82,
            newCostPerBaseUnit: 266.22,
            purchaseRecordId: 'rec-rev-1',
            procurementSkuId: null,
          },
        ]),
      },
      ingredient: {
        findUnique: jest.fn().mockResolvedValue({ currentPricePerPurchaseUnit: 266.22 }),
        update: ingredientUpdate,
      },
    };
    const service = new ReplenishmentService(
      { findById: jest.fn().mockResolvedValue(list), save: jest.fn().mockResolvedValue(list) } as any,
      { findByPurchaseListId: jest.fn().mockResolvedValue([record]) } as any,
      prisma,
      {} as any,
      {
        getBalanceByIngredient: jest.fn().mockResolvedValue(60),
        reversePurchaseRecordInboundsForPurchaseList: jest.fn().mockResolvedValue(undefined),
      } as any,
      { record: costRecord } as any,
    );

    await service.revokeArrival('list-rev-1', 'admin-1', 'ADMIN');
    expect(ingredientUpdate).toHaveBeenCalledWith({
      where: { id: 'ing-algae' },
      data: { currentPricePerPurchaseUnit: 299.82 },
    });
    expect(costRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        ingredientId: 'ing-algae',
        oldCost: 266.22,
        newCost: 299.82,
        source: 'MANUAL',
      }),
    );
  });

  it('prorates discount evenly across company + personal goods when personalAmount > 0', async () => {
    // Company ¥100 + Personal ¥100, 20% off (-¥40) => paidAmount = 160 => company effective cost = ¥80 (NOT ¥60)
    const list = new PurchaseList({
      id: 'list-mixed-1',
      targetDate: new Date('2026-12-24T04:00:00Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 100,
      paidAmount: 160,
      personalAmount: 100,
      shippingFee: 0,
      packagingFee: 0,
      itemCount: 1,
      items: [
        new PurchaseItem({
          id: 'item-1',
          purchaseListId: 'list-mixed-1',
          ingredientId: 'ing-zn',
          ingredientName: '葡萄糖酸锌',
          type: 'SUPPLEMENT' as any,
          quantityNeeded: 1,
          quantityUnit: '瓶',
          estimatedCost: 100,
          purchaseChannel: '淘宝',
        }),
      ],
      createdById: 'admin-1',
      sourceOrderIds: [],
      isDraft: false,
      arrivedAt: null,
    });
    const record = new PurchaseRecord({
      id: 'rec-mixed-1',
      purchaseListId: 'list-mixed-1',
      purchaseItemId: 'item-1',
      ingredientId: 'ing-zn',
      ingredientName: '葡萄糖酸锌',
      purchaseChannel: '淘宝',
      actualQuantity: 1,
      actualBaseQuantity: 250,
      actualBaseUnit: 'PCS',
      actualCost: 100,
    });

    const ingredientUpdate = jest.fn().mockResolvedValue({});
    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-zn',
            name: '葡萄糖酸锌',
            type: 'SUPPLEMENT',
            purchaseUnit: '瓶',
            purchaseToBaseRatio: 250,
            currentPricePerPurchaseUnit: 95,
          },
        ]),
        update: ingredientUpdate,
      },
    };
    const service = new ReplenishmentService(
      { findById: jest.fn().mockResolvedValue(list), save: jest.fn().mockResolvedValue(list) } as any,
      { findByPurchaseListId: jest.fn().mockResolvedValue([record]) } as any,
      prisma,
      {} as any,
      { inboundFromPurchaseRecords: jest.fn().mockResolvedValue({ createdCount: 1, skippedCount: 0 }) } as any,
      { record: jest.fn().mockResolvedValue(undefined) } as any,
    );

    const result = await service.confirmArrival('list-mixed-1', 'admin-1', 'ADMIN');
    expect(ingredientUpdate).toHaveBeenCalledWith({
      where: { id: 'ing-zn' },
      data: { currentPricePerPurchaseUnit: 80 },
    });
    expect(result.priceChanges[0]).toMatchObject({
      oldPrice: 95,
      newPrice: 80,
      status: 'APPLIED',
    });
  });

  it('revokeArrival does NOT roll back when a newer price history record exists', async () => {
    const list = new PurchaseList({
      id: 'list-rev-stale',
      targetDate: new Date('2026-12-24T04:00:00Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 266.22,
      paidAmount: 266.22,
      itemCount: 1,
      items: [
        new PurchaseItem({
          id: 'item-1',
          purchaseListId: 'list-rev-stale',
          ingredientId: 'ing-algae',
          ingredientName: '藻油',
          type: 'SUPPLEMENT' as any,
          quantityNeeded: 1,
          quantityUnit: '瓶',
          estimatedCost: 266.22,
          purchaseChannel: 'iHerb',
        }),
      ],
      createdById: 'admin-1',
      sourceOrderIds: [],
      isDraft: false,
      arrivedAt: new Date('2026-12-24T10:00:00Z'),
    });
    const record = new PurchaseRecord({
      id: 'rec-rev-stale',
      purchaseListId: 'list-rev-stale',
      purchaseItemId: 'item-1',
      ingredientId: 'ing-algae',
      ingredientName: '藻油',
      purchaseChannel: 'iHerb',
      actualQuantity: 1,
      actualBaseQuantity: 60,
      actualBaseUnit: 'PCS',
      actualCost: 266.22,
    });
    const ingredientUpdate = jest.fn().mockResolvedValue({});
    const prisma: any = {
      ingredientPriceHistory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'h-old',
            ingredientId: 'ing-algae',
            oldCostPerBaseUnit: 299.82,
            newCostPerBaseUnit: 266.22,
            purchaseRecordId: 'rec-rev-stale',
            procurementSkuId: null,
          },
        ]),
        findFirst: jest.fn().mockResolvedValue({ id: 'h-newer-manual' }),
      },
      ingredient: {
        findUnique: jest.fn().mockResolvedValue({ currentPricePerPurchaseUnit: 266.22 }),
        update: ingredientUpdate,
      },
    };
    const service = new ReplenishmentService(
      { findById: jest.fn().mockResolvedValue(list), save: jest.fn().mockResolvedValue(list) } as any,
      { findByPurchaseListId: jest.fn().mockResolvedValue([record]) } as any,
      prisma,
      {} as any,
      {
        getBalanceByIngredient: jest.fn().mockResolvedValue(60),
        reversePurchaseRecordInboundsForPurchaseList: jest.fn().mockResolvedValue(undefined),
      } as any,
      { record: jest.fn().mockResolvedValue(undefined) } as any,
    );

    await service.revokeArrival('list-rev-stale', 'admin-1', 'ADMIN');
    expect(ingredientUpdate).not.toHaveBeenCalled();
  });
});
