jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1',
}));

import { ReplenishmentService } from '../replenishment.service';
import { PurchasingService } from '../purchasing.service';
import { PurchaseList } from '../../../domain/purchasing/purchase-list.entity';
import { PurchaseItem } from '../../../domain/purchasing/purchase-item.entity';
import {
  PurchaseListKind,
  PurchaseListStatus,
} from '../../../domain/purchasing/enums';

describe('Phase 3 unified purchasing — audit fixes', () => {
  const channelDictionary = [
    {
      code: '山姆会员店',
      label: '山姆会员店',
      enabled: true,
      extra: { aliases: ['山姆'] },
    },
    {
      code: '盒马鲜生',
      label: '盒马鲜生',
      enabled: true,
      extra: { aliases: ['盒马'] },
    },
    {
      code: '永辉',
      label: '永辉',
      enabled: true,
      extra: { aliases: ['永辉超市'] },
    },
    {
      code: '淘宝/天猫',
      label: '淘宝/天猫',
      enabled: true,
      extra: { aliases: ['淘宝', '天猫'] },
    },
    {
      code: 'iHerb',
      label: 'iHerb',
      enabled: true,
      extra: { aliases: ['iherb'] },
    },
  ];

  const buildReplenishmentService = (ingredient: any) => {
    const savedLists: any[] = [];
    const savedRecords: any[] = [];
    const inboundedBatches: any[] = [];

    const purchaseListRepository = {
      save: jest.fn(async (list: any) => {
        const idx = savedLists.findIndex((l) => l.id === list.id);
        if (idx >= 0) savedLists[idx] = list;
        else savedLists.push(list);
        return list;
      }),
      findById: jest.fn(async (id: string) => {
        return savedLists.find((l) => l.id === id) || null;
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
      platformOptionItem: {
        findMany: jest.fn(async () => channelDictionary),
      },
      purchaseItem: {
        create: jest.fn(async ({ data }: any) => ({ id: 'item-1', ...data })),
        findMany: jest.fn(async ({ where }: any) => {
          const list = savedLists.find((l) => l.id === where.purchaseListId);
          return list ? list.items : [];
        }),
        update: jest.fn(async ({ where, data }: any) => {
          for (const list of savedLists) {
            const item = list.items.find((i: any) => i.id === where.id);
            if (item) Object.assign(item, data);
          }
        }),
      },
      purchaseRecord: {
        findMany: jest.fn(async ({ where }: any) =>
          savedRecords.filter((r) => r.purchaseListId === where.purchaseListId),
        ),
        update: jest.fn(async ({ where, data }: any) => {
          const rec = savedRecords.find((r) => r.id === where.id);
          if (rec) Object.assign(rec, data);
        }),
      },
      procurementSku: {
        findUnique: jest.fn(async () => null),
      },
      purchaseList: {
        findMany: jest.fn(async () => [
          {
            id: 'rep-1',
            createdById: 'user-owner',
            channel: '淘宝/天猫',
            orderNo: null,
            orderPlacedAt: new Date(),
            expectedDeliveryAt: new Date(),
            arrivedAt: null,
            voidedAt: null,
            itemCount: 1,
            records: [{ id: 'r1', actualCost: 98 }],
            paidAmount: 98,
            personalAmount: 0,
            reimbursementAmount: 98,
            reimbursementId: null,
            reimbursement: null,
            createdAt: new Date(),
          },
        ]),
        count: jest.fn(async () => 1),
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

  it('auto-inbounds instant-channel stockup records and normalizes channel name', async () => {
    const { service, savedLists, savedRecords, inboundedBatches } =
      buildReplenishmentService({
        id: 'ing-duck',
        name: '鸭胸',
        type: 'FOOD',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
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
    expect(res.channel).toBe('山姆会员店');
    expect(res.inboundedCount).toBe(1);
    expect(res.expectedDeliveryAt).toBeNull();
    expect(savedLists[0].kind).toBe(PurchaseListKind.STOCK_REPLENISHMENT);
    expect(savedLists[0].status).toBe(PurchaseListStatus.COMPLETED);
    expect(savedLists[0].channel).toBe('山姆会员店');
    expect(savedLists[0].arrivedAt).toBeInstanceOf(Date);
    expect(savedLists[0].items[0].procurementSkuId).toBeUndefined();
    expect(savedRecords[0].actualBaseQuantity).toBe(1500);
    expect(savedRecords[0].actualPackageCount).toBe(1500);
    expect(savedRecords[0].actualPackageSize).toBe(1);
    expect(savedRecords[0].actualBaseUnit).toBe('G');
    expect(inboundedBatches).toHaveLength(1);
  });

  it('allows editing in-transit express stockup records cleanly without unit mismatch or factor inflation', async () => {
    const { service, savedLists, savedRecords, inboundedBatches } =
      buildReplenishmentService({
        id: 'ing-copper',
        name: '螯合铜片',
        type: 'SUPPLEMENT',
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
      });

    const created = await service.quickManualRecord(
      {
        ingredientId: 'ing-copper',
        quantity: 100,
        actualCost: 98,
        channel: '淘宝',
      },
      'user-1',
    );

    expect(created.arrived).toBe(false);
    expect(created.channel).toBe('淘宝/天猫');
    expect(created.inboundedCount).toBe(0);
    expect(savedRecords[0].actualPackageSize).toBe(1);
    expect(inboundedBatches).toHaveLength(0);

    // 事后修改数量（100 粒 -> 120 粒），不应报单位不匹配，也不应把 actualBaseQuantity 乘以 100
    const itemId = savedLists[0].items[0].id;
    await service.updateRecord(
      created.id,
      {
        items: [{ itemId, quantity: 120, unitPrice: 1, unit: '粒' }],
        paidAmount: 120,
      },
      'user-1',
      'STAFF',
    );

    expect(savedRecords[0].actualBaseQuantity).toBe(120);
    expect(savedRecords[0].actualCost).toBe(120);
  });

  it('exposes createdById on listRecords for arrival permission gating', async () => {
    const { service } = buildReplenishmentService({
      id: 'ing-1',
      name: '测试',
      type: 'FOOD',
      baseUnit: 'G',
    });
    const res = await service.listRecords({}, 'user-other', 'STAFF');
    expect(res.list).toHaveLength(1);
    expect(res.list[0].createdById).toBe('user-owner');
  });

  it('honors explicit purchaseChannel in addPurchaseRecord even when SKU has a different default channel', async () => {
    const savedRecords: any[] = [];
    const item = new PurchaseItem({
      id: 'pi-1',
      purchaseListId: 'pl-1',
      ingredientId: 'ing-chicken',
      procurementSkuId: 'sku-sam',
      procurementSkuName: '山姆鸡胸',
      ingredientName: '鸡胸',
      type: 'FOOD',
      quantityNeeded: 0.5,
      quantityUnit: 'kg',
      estimatedCost: 20,
      ingredient: {
        id: 'ing-chicken',
        baseUnit: 'G',
        purchaseToBaseRatio: 1,
        procurementSkus: [
          {
            id: 'sku-sam',
            ingredientId: 'ing-chicken',
            name: '山姆鸡胸',
            purchaseChannel: '山姆会员店',
            purchaseToBaseRatio: 500,
          },
        ],
      },
    });
    const list = new PurchaseList({
      id: 'pl-1',
      targetDate: new Date('2026-12-23T12:00:00Z'),
      kind: PurchaseListKind.ORDER_DEMAND,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 20,
      itemCount: 1,
      createdById: 'user-1',
      sourceOrderIds: ['order-1'],
      startedAt: new Date(),
      items: [item],
    });

    const service = new PurchasingService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        findById: jest.fn(async () => ({
          id: 'sku-sam',
          ingredientId: 'ing-chicken',
          name: '山姆鸡胸',
          purchaseChannel: '山姆会员店',
          purchaseToBaseRatio: 500,
        })),
      } as any,
      { findById: jest.fn(async () => list) } as any,
      {
        save: jest.fn(async (rec: any) => {
          savedRecords.push(rec);
          return rec;
        }),
      } as any,
      {
        listSetWithDisabled: jest.fn(async () => channelDictionary),
      } as any,
      {} as any,
    );

    await service.addPurchaseRecord('pl-1', {
      purchaseItemId: 'pi-1',
      procurementSkuId: 'sku-sam',
      purchaseChannel: '永辉',
      actualPackageCount: 1,
      actualPackageSize: 500,
      actualPackageUnit: 'g',
      actualCost: 18.5,
    });

    expect(savedRecords).toHaveLength(1);
    expect(savedRecords[0].purchaseChannel).toBe('永辉');
    expect(savedRecords[0].purchaseChannelName).toBe('永辉');
    expect(savedRecords[0].actualBaseQuantity).toBe(500);
  });

  it('computes Option A 4-column metrics identically on getPurchaseListDetail without hardcoding 1.07', async () => {
    const chickenItem = new PurchaseItem({
      id: 'pi-chicken',
      purchaseListId: 'pl-2',
      ingredientId: 'ing-chicken',
      ingredientName: '鸡胸',
      type: 'FOOD',
      quantityNeeded: 0.579,
      grossQuantityNeeded: 0.779,
      purchaseShortageQuantity: 0.579,
      quantityUnit: 'kg',
      estimatedCost: 12,
    });
    const potatoItem = new PurchaseItem({
      id: 'pi-potato',
      purchaseListId: 'pl-2',
      ingredientId: 'ing-potato',
      ingredientName: '土豆',
      type: 'FOOD',
      quantityNeeded: 0.656,
      grossQuantityNeeded: 0.656,
      purchaseShortageQuantity: 0.656,
      quantityUnit: 'kg',
      estimatedCost: 5,
    });
    const list = new PurchaseList({
      id: 'pl-2',
      targetDate: new Date('2026-12-23T12:00:00Z'),
      kind: PurchaseListKind.ORDER_DEMAND,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 17,
      itemCount: 2,
      createdById: 'user-1',
      sourceOrderIds: ['order-1'],
      items: [chickenItem, potatoItem],
    });

    const service = new PurchasingService(
      {} as any,
      {} as any,
      {
        findByIds: jest.fn(async () => [
          {
            id: 'ing-chicken',
            name: '鸡胸',
            type: 'FOOD',
            baseUnit: 'G',
            inventoryTracked: true,
            consumptionFactor: 1,
            calibrationCount: 0,
          },
          {
            id: 'ing-potato',
            name: '土豆',
            type: 'FOOD',
            baseUnit: 'G',
            inventoryTracked: true,
            consumptionFactor: 1.25,
            calibrationCount: 0,
          },
        ]),
      } as any,
      {} as any,
      {
        getAvailabilityByIngredientIds: jest.fn(
          async () =>
            new Map([
              [
                'ing-chicken',
                { onHandQuantityG: 200, allocatedQuantityG: 0, availableQuantityG: 200 },
              ],
              [
                'ing-potato',
                { onHandQuantityG: 0, allocatedQuantityG: 0, availableQuantityG: 0 },
              ],
            ]),
        ),
      } as any,
      {} as any,
      {
        findById: jest.fn(async () => list),
        findSourceOrderSummaries: jest.fn(async () => [
          {
            id: 'order-1',
            orderNo: 'SK20261223-001',
            dogName: '团团',
            recipeNames: ['鸡胸鲜食'],
            totalNetWeightG: 1200,
            status: 'PAID',
          },
        ]),
      } as any,
      {} as any,
      {} as any,
      {
        order: {
          findMany: jest.fn(async () => [
            {
              id: 'order-1',
              remakeFromOrderId: null,
              pricingBreakdownSnapshot: {
                ingredientDetails: [
                  {
                    ingredientId: 'ing-chicken',
                    name: '鸡胸',
                    type: 'FOOD',
                    unit: 'kg',
                    netAmount: 0.6679,
                    purchaseAmount: 0.7013,
                    amount: 0.7792,
                  },
                  {
                    ingredientId: 'ing-potato',
                    name: '土豆',
                    type: 'FOOD',
                    unit: 'kg',
                    netAmount: 0.5,
                    purchaseAmount: 0.525,
                    amount: 0.6563,
                  },
                ],
              },
              items: [
                {
                  recipeSnapshot: {
                    production_loss_rate: 1.05,
                    items: [
                      { ingredient_id: 'ing-chicken', ingredient_type: 'FOOD' },
                      { ingredient_id: 'ing-potato', ingredient_type: 'FOOD' },
                    ],
                  },
                },
              ],
            },
          ]),
        },
      } as any,
    );

    const detail = await service.getPurchaseListDetail('pl-2');
    const chicken: any = detail.items.find((i) => i.ingredientId === 'ing-chicken');
    const potato: any = detail.items.find((i) => i.ingredientId === 'ing-potato');

    // 鸡胸：真实订单净重 667.9g × 1.05 × 1.111 ≈ 779g（方案 A 透明展示有效系数，绝不写死 1.07）
    expect(chicken.netBaseQuantity).toBeCloseTo(667.9, 1);
    expect(chicken.productionLossRate).toBe(1.05);
    expect(chicken.consumptionFactor).toBeCloseTo(1.111, 2);
    expect(chicken.onHandBaseQuantity).toBe(200);

    // 土豆：已初始化系数 1.25，损耗率 1.05，纯净重 500g
    expect(potato.netBaseQuantity).toBe(500);
    expect(potato.productionLossRate).toBe(1.05);
    expect(potato.consumptionFactor).toBe(1.25);
  });

  it('computes accurate pendingShortfallCount and reimbursementStatus in PurchaseList.fromPrisma', () => {
    const pendingList = PurchaseList.fromPrisma({
      id: 'pl-3',
      targetDate: new Date('2026-12-23T12:00:00Z'),
      kind: PurchaseListKind.ORDER_DEMAND,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 50,
      itemCount: 4,
      createdById: 'user-1',
      sourceOrderIds: ['o-1'],
      records: [{ id: 'rec-1', purchaseItemId: 'i-recorded', actualCost: 20 }],
      items: [
        {
          id: 'i-pending',
          purchaseListId: 'pl-3',
          ingredientId: 'ing-1',
          ingredientName: '鸡胸',
          type: 'FOOD',
          quantityNeeded: 0.5,
          purchaseShortageQuantity: 0.5,
          quantityUnit: 'kg',
          estimatedCost: 15,
          noPurchaseNeeded: false,
        },
        {
          id: 'i-recorded',
          purchaseListId: 'pl-3',
          ingredientId: 'ing-2',
          ingredientName: '土豆',
          type: 'FOOD',
          quantityNeeded: 0.5,
          purchaseShortageQuantity: 0.5,
          quantityUnit: 'kg',
          estimatedCost: 5,
          noPurchaseNeeded: false,
        },
        {
          id: 'i-covered',
          purchaseListId: 'pl-3',
          ingredientId: 'ing-3',
          ingredientName: '胡萝卜',
          type: 'FOOD',
          quantityNeeded: 0,
          purchaseShortageQuantity: 0,
          quantityUnit: 'kg',
          estimatedCost: 0,
          noPurchaseNeeded: false,
        },
        {
          id: 'i-nopurchase',
          purchaseListId: 'pl-3',
          ingredientId: 'ing-4',
          ingredientName: '蛋壳粉',
          type: 'SUPPLEMENT',
          quantityNeeded: 2,
          purchaseShortageQuantity: 2,
          quantityUnit: 'g',
          estimatedCost: 2,
          noPurchaseNeeded: true,
        },
      ],
    });

    expect(pendingList.pendingShortfallCount).toBe(1);
    expect(pendingList.reimbursementStatus).toBeNull();

    const completedList = PurchaseList.fromPrisma({
      id: 'pl-4',
      targetDate: new Date('2026-12-23T12:00:00Z'),
      kind: PurchaseListKind.ORDER_DEMAND,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 20,
      itemCount: 1,
      createdById: 'user-1',
      sourceOrderIds: ['o-1'],
      reimbursementId: 'reimb-1',
      reimbursement: { id: 'reimb-1', status: 'PENDING_REVIEW' },
      records: [{ id: 'rec-2', purchaseItemId: 'i-done', actualCost: 20 }],
      items: [
        {
          id: 'i-done',
          purchaseListId: 'pl-4',
          ingredientId: 'ing-2',
          ingredientName: '土豆',
          type: 'FOOD',
          quantityNeeded: 0.5,
          purchaseShortageQuantity: 0.5,
          quantityUnit: 'kg',
          estimatedCost: 20,
          noPurchaseNeeded: false,
        },
      ],
    });

    expect(completedList.pendingShortfallCount).toBe(0);
    expect(completedList.reimbursementStatus).toBe('PENDING_REVIEW');
  });

  it('preserves snapshot onHandBaseQuantity in getPurchaseListDetail instead of overwriting with post-inbound live stock (P1-2)', async () => {
    const purchaseList = PurchaseList.fromPrisma({
      id: 'pl-snap',
      targetDate: new Date('2026-12-23T12:00:00Z'),
      kind: PurchaseListKind.ORDER_DEMAND,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: 30,
      itemCount: 1,
      createdById: 'user-1',
      sourceOrderIds: ['order-1'],
      items: [
        {
          id: 'item-chicken',
          purchaseListId: 'pl-snap',
          ingredientId: 'ing-chicken',
          ingredientName: '鸡胸',
          type: 'FOOD',
          quantityNeeded: 0.779,
          grossQuantityNeeded: 0.779,
          stockDeductedQuantity: 0,
          purchaseShortageQuantity: 0.779,
          onHandQuantity: 0, // 生成清单时库存为 0
          quantityUnit: 'kg',
          estimatedCost: 30,
        },
      ],
    });

    const purchaseListRepository: any = {
      findById: jest.fn(async () => purchaseList),
      findSourceOrderSummaries: jest.fn(async () => []),
    };
    const ingredientRepository: any = {
      findByIds: jest.fn(async () => [
        {
          id: 'ing-chicken',
          name: '鸡胸',
          type: 'FOOD',
          baseUnit: 'G',
          inventoryTracked: true,
          consumptionFactor: 1,
          calibrationCount: 0,
          properties: { edible_yield_rate: 0.9 },
        },
      ]),
    };
    const inventoryService: any = {
      // 模拟采购入库后实时库存涨到了 800g
      getAvailabilityByIngredientIds: jest.fn(async () =>
        new Map([
          [
            'ing-chicken',
            {
              ingredientId: 'ing-chicken',
              onHandQuantityG: 800,
              allocatedQuantityG: 0,
              availableQuantityG: 800,
              inTransitQuantityG: 0,
            },
          ],
        ]),
      ),
    };
    const prisma: any = {
      order: {
        findMany: jest.fn(async () => [
          {
            id: 'order-1',
            remakeFromOrderId: null,
            items: [
              {
                recipeSnapshot: {
                  production_loss_rate: 1.05,
                  items: [
                    {
                      ingredient_id: 'ing-chicken',
                      ingredient_type: 'FOOD',
                    },
                  ],
                },
              },
            ],
            pricingBreakdownSnapshot: {
              ingredientDetails: [
                {
                  ingredientId: 'ing-chicken',
                  name: '鸡胸',
                  type: 'FOOD',
                  netAmount: 0.6679,
                  purchaseAmount: 0.7013,
                  amount: 0.7792,
                  unit: 'kg',
                  cost: 30,
                },
              ],
            },
          },
        ]),
      },
    };

    const purchasingService = new PurchasingService(
      {} as any,
      {} as any,
      ingredientRepository,
      {} as any,
      inventoryService,
      {} as any,
      purchaseListRepository,
      {} as any,
      {} as any,
      prisma,
    );

    const detail = await purchasingService.getPurchaseListDetail('pl-snap');
    const item = detail.items[0] as any;
    expect(item.onHandBaseQuantity).toBe(0);
    expect(item.grossBaseQuantity).toBeCloseTo(779, 0);
    expect(item.shortageBaseQuantity).toBeCloseTo(779, 0);
  });

  it('extracts pure netQuantity and real recipe productionLossRate in calculatePurchaseRequirementsFromOrders (P1-1)', async () => {
    const ingredientRepository: any = {
      findByIds: jest.fn(async () => [
        {
          id: 'ing-chicken',
          name: '鸡胸',
          type: 'FOOD',
          baseUnit: 'G',
          inventoryTracked: true,
          consumptionFactor: 1,
          calibrationCount: 0,
          properties: { edible_yield_rate: 0.9 },
        },
      ]),
    };
    const inventoryService: any = {
      getAvailabilityByIngredientIds: jest.fn(async () =>
        new Map([
          [
            'ing-chicken',
            {
              ingredientId: 'ing-chicken',
              onHandQuantityG: 100,
              allocatedQuantityG: 0,
              availableQuantityG: 100,
              inTransitQuantityG: 500, // 在途不抵扣日采
            },
          ],
        ]),
      ),
    };
    const recommendedProductService: any = {
      batchFindActive: jest.fn(async () => ({})),
    };
    const procurementSkuService: any = {
      batchFindActive: jest.fn(async () => ({})),
    };

    const purchasingService = new PurchasingService(
      {} as any,
      {} as any,
      ingredientRepository,
      recommendedProductService,
      inventoryService,
      procurementSkuService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const reqs = await (
      purchasingService as any
    ).calculatePurchaseRequirementsFromOrders([
      {
        id: 'order-append-1',
        targetProductionDate: new Date('2026-12-23T12:00:00Z'),
        items: [
          {
            recipeSnapshot: {
              production_loss_rate: 1.07,
              items: [
                {
                  ingredient_id: 'ing-chicken',
                  ingredient_type: 'FOOD',
                  sort_order: 1,
                },
              ],
            },
          },
        ],
        pricingBreakdownSnapshot: {
          ingredientDetails: [
            {
              ingredientId: 'ing-chicken',
              name: '鸡胸',
              type: 'FOOD',
              netAmount: 1.0,
              purchaseAmount: 1.07, // net 1.00 kg * 1.07
              amount: 1.1889, // 1.07 / 0.90
              unit: 'kg',
              cost: 40,
            },
          ],
        },
      },
    ]);

    expect(reqs).toHaveLength(1);
    expect(reqs[0].productionLossRate).toBe(1.07);
    expect(reqs[0].netBaseQuantity).toBeCloseTo(1000, 1);
    expect(reqs[0].consumptionFactor).toBeCloseTo(1.1111, 3);
    // 1189g - 100g 现货 = 1089g（在途 500g 不抵扣）
    expect(reqs[0].inTransitDeductedBaseQuantity).toBe(0);
    expect(reqs[0].shortageBaseQuantity).toBeCloseTo(1089, 0);
  });
});
