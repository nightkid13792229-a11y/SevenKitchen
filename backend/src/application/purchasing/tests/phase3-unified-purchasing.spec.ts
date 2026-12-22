jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1',
}));

import { ReplenishmentService } from '../replenishment.service';
import { PurchaseListKind, PurchaseListStatus } from '../../../domain/purchasing/enums';

describe('Phase 3 unified purchasing — quickManualRecord', () => {
  const buildService = (ingredient: any) => {
    const savedLists: any[] = [];
    const savedRecords: any[] = [];
    const inboundedBatches: any[] = [];

    const purchaseListRepository = {
      save: jest.fn(async (list: any) => {
        savedLists.push(list);
        return list;
      }),
    };
    const purchaseRecordRepository = {
      save: jest.fn(async (record: any) => {
        savedRecords.push(record);
        return record;
      }),
    };
    const prisma = {
      ingredient: {
        findUnique: jest.fn(async () => ingredient),
      },
      purchaseItem: {
        create: jest.fn(async ({ data }: any) => ({ id: 'item-1', ...data })),
      },
    };
    const inventoryService = {
      inboundFromPurchaseRecords: jest.fn(async (records: any[]) => {
        inboundedBatches.push(records);
        return { createdCount: records.length, skippedCount: 0 };
      }),
    };

    const service = new ReplenishmentService(
      purchaseListRepository as any,
      purchaseRecordRepository as any,
      prisma as any,
      {} as any,
      inventoryService as any,
    );

    return { service, savedLists, savedRecords, inboundedBatches };
  };

  it('auto-inbounds instant-channel stockup records immediately', async () => {
    const { service, savedLists, savedRecords, inboundedBatches } = buildService({
      id: 'ing-duck',
      name: '鸭胸',
      type: 'FOOD',
      baseUnit: 'G',
      unitDisplayLabel: 'g',
      procurementSkus: [
        { id: 'sku-duck', name: '冰鲜鸭胸', isDefault: true, isActive: true },
      ],
    });

    const res = await service.quickManualRecord(
      {
        ingredientId: 'ing-duck',
        quantity: 1500,
        actualCost: 68.5,
        channel: '山姆',
      },
      'user-1',
    );

    expect(res.arrived).toBe(true);
    expect(res.inboundedCount).toBe(1);
    expect(res.expectedDeliveryAt).toBeNull();
    expect(savedLists).toHaveLength(1);
    expect(savedLists[0].kind).toBe(PurchaseListKind.STOCK_REPLENISHMENT);
    expect(savedLists[0].status).toBe(PurchaseListStatus.COMPLETED);
    expect(savedLists[0].arrivedAt).toBeInstanceOf(Date);
    expect(savedRecords).toHaveLength(1);
    expect(savedRecords[0].actualBaseQuantity).toBe(1500);
    expect(savedRecords[0].actualBaseUnit).toBe('G');
    expect(inboundedBatches).toHaveLength(1);
  });

  it('keeps express-channel stockup records in transit without immediate inbound', async () => {
    const { service, savedLists, savedRecords, inboundedBatches } = buildService({
      id: 'ing-copper',
      name: '螯合铜片',
      type: 'SUPPLEMENT',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      procurementSkus: [],
    });

    const res = await service.quickManualRecord(
      {
        ingredientId: 'ing-copper',
        quantity: 100,
        actualCost: 98,
        channel: 'iHerb',
      },
      'user-1',
    );

    expect(res.arrived).toBe(false);
    expect(res.inboundedCount).toBe(0);
    expect(res.expectedDeliveryAt).not.toBeNull();
    expect(savedLists).toHaveLength(1);
    expect(savedLists[0].arrivedAt).toBeNull();
    expect(savedRecords).toHaveLength(1);
    expect(savedRecords[0].actualBaseQuantity).toBe(100);
    expect(savedRecords[0].actualBaseUnit).toBe('PCS');
    expect(inboundedBatches).toHaveLength(0);
  });
});
