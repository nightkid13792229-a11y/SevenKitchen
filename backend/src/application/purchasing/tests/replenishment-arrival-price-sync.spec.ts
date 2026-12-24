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
      },
    ]);
  });
});
