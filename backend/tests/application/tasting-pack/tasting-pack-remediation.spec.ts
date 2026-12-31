jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));
import { ConflictException } from '@nestjs/common';
import { Order } from '../../../src/domain/order/order.entity';
import { OrderStatus, OrderType } from '../../../src/domain/order/enums';
import { TastingRecipeBagStockService } from '../../../src/application/tasting-pack/tasting-recipe-bag-stock.service';
import { TastingPackAutoProductionService } from '../../../src/application/tasting-pack/tasting-pack-auto-production.service';
import { TastingPackService } from '../../../src/application/tasting-pack/tasting-pack.service';
import { AdminTastingPackController } from '../../../src/interfaces/controllers/tasting-pack.controller';
import { PackagingConsumptionService } from '../../../src/application/inventory/packaging-consumption.service';

function makeTastingOrder(overrides: Partial<any> = {}): Order {
  const order = Order.fromPrismaData({
    id: overrides.id ?? 'ord-tp-1',
    customerId: overrides.customerId ?? 'cust-1',
    status: overrides.status ?? OrderStatus.PAID,
    type: overrides.type ?? OrderType.TASTING_PACK,
    createdAt: overrides.createdAt ?? new Date('2027-01-01T02:00:00Z'),
    targetProductionDate: overrides.targetProductionDate ?? null,
    originalTargetProductionDate: overrides.originalTargetProductionDate ?? null,
    amountProduct: overrides.amountProduct ?? 86,
    amountShipping: overrides.amountShipping ?? 0,
    amountTotal: overrides.amountTotal ?? 86,
    totalAmount: overrides.amountTotal ?? 86,
    pricingBreakdownSnapshot: overrides.pricingBreakdownSnapshot ?? {},
    dogId: overrides.dogId ?? null,
    addressId: overrides.addressId ?? 'addr-1',
    shippedAt: overrides.shippedAt ?? null,
    paidAt: overrides.paidAt ?? null,
    paymentMethod: overrides.paymentMethod ?? null,
    noShippingRequired: overrides.noShippingRequired ?? false,
  }, overrides.items ?? []);
  return order;
}

describe('Tasting pack quality remediation (S01 + S02)', () => {
  describe('Order entity transitions (F-01 / F-02)', () => {
    it('allows PAID tasting pack to close via NOT_REQUIRED (markAsNoShippingRequired)', () => {
      const order = makeTastingOrder({ status: OrderStatus.PAID });
      order.markAsNoShippingRequired();
      expect(order.status).toBe(OrderStatus.COMPLETED);
      expect(order.noShippingRequired).toBe(true);
    });

    it('allows admin cancel of tasting pack in PURCHASING / IN_PRODUCTION / FREEZING while keeping SHIPPED locked', () => {
      for (const st of [
        OrderStatus.PURCHASING,
        OrderStatus.IN_PRODUCTION,
        OrderStatus.FREEZING,
      ]) {
        const order = makeTastingOrder({ status: st });
        order.cancelOrder('后台取消缺货未发货试吃单', 'admin');
        expect(order.status).toBe(OrderStatus.CANCELLED);
      }

      const shipped = makeTastingOrder({ status: OrderStatus.SHIPPED });
      expect(() => shipped.cancelOrder('已发不能取消', 'admin')).toThrow();

      // Fresh food remains strictly locked in PURCHASING
      const fresh = makeTastingOrder({
        type: OrderType.FRESH_FOOD,
        status: OrderStatus.PURCHASING,
      });
      expect(() => fresh.cancelOrder('普通鲜食不可取消', 'admin')).toThrow();
    });
  });

  describe('TastingRecipeBagStockService (F-02 / F-06 / F-05)', () => {
    it('listStocks excludes CANCELLED orders from pendingOrderBags', async () => {
      const findManyAllocs = jest.fn().mockResolvedValue([]);
      const prisma: any = {
        tastingPackItem: { findMany: jest.fn().mockResolvedValue([]) },
        tastingRecipeBagStock: { findMany: jest.fn().mockResolvedValue([]) },
        tastingPackProductionPlan: { findMany: jest.fn().mockResolvedValue([]) },
        tastingOrderBagAllocation: { findMany: findManyAllocs },
        recipe: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new TastingRecipeBagStockService(prisma, { getConfig: jest.fn() } as any);
      await service.listStocks();
      expect(findManyAllocs).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            pendingProductionBags: { gt: 0 },
            order: { status: { not: 'CANCELLED' } },
          },
        }),
      );
    });

    it('releaseForOrder marks unfrozen direct-fulfilled bags in current window so they cannot ship same-day', async () => {
      const createdAt = new Date('2027-01-01T01:00:00+08:00');
      const fulfilledAt = new Date('2027-01-01T11:00:00+08:00'); // after 06:00 window start
      const ledgerCreates: any[] = [];
      const prisma: any = {
        $transaction: (fn: any) => fn(prisma),
        tastingOrderBagAllocation: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'alloc-1',
              recipeId: 'r-1',
              reservedFromStockBags: 2,
              pendingProductionBags: 0,
              linkedProductionPlanId: 'plan-1',
              createdAt,
              fulfilledAt,
            },
          ]),
          update: jest.fn().mockResolvedValue({}),
        },
        tastingRecipeBagStock: {
          update: jest.fn().mockResolvedValue({}),
        },
        tastingRecipeBagLedger: {
          create: jest.fn().mockImplementation(async ({ data }: any) => {
            ledgerCreates.push(data);
            return data;
          }),
          findMany: jest.fn().mockImplementation(async () => ledgerCreates),
        },
      };
      jest.useFakeTimers().setSystemTime(new Date('2027-01-01T14:00:00+08:00'));
      try {
        const service = new TastingRecipeBagStockService(prisma, { getConfig: jest.fn() } as any);
        await service.releaseForOrder({ orderId: 'ord-1' });
        expect(ledgerCreates[0]).toMatchObject({
          reason: 'ORDER_RELEASE',
          delta: 2,
          availableDelta: 2,
        });
        const unfrozen = await service.getUnfrozenAvailableBagsMap(
          ['r-1'],
          new Date('2027-01-01T14:00:00+08:00'),
        );
        expect(unfrozen.get('r-1')).toBe(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('recalculateSpotShippingDateOnPaid postpones promisedShippingDate when paid after 18:00 cutoff', async () => {
      const orderUpdate = jest.fn().mockResolvedValue({});
      const prisma: any = {
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ord-1',
            type: 'TASTING_PACK',
            promisedShippingDate: new Date('2027-01-01T00:00:00.000Z'),
          }),
          update: orderUpdate,
        },
        tastingOrderBagAllocation: {
          findMany: jest.fn().mockResolvedValue([{ pendingProductionBags: 0 }]),
        },
      };
      const service = new TastingRecipeBagStockService(prisma, {
        getConfig: jest.fn().mockResolvedValue({ dailyCutoffTime: '18:00' }),
      } as any);
      const res = await service.recalculateSpotShippingDateOnPaid(
        'ord-1',
        new Date('2027-01-01T18:10:00+08:00'),
      );
      expect(res.updated).toBe(true);
      expect(res.promisedShippingDate).toBe('2027-01-02');
      expect(orderUpdate).toHaveBeenCalledTimes(1);
    });
  });

  describe('TastingPackService & AdminTastingPackController (F-03 / F-09)', () => {
    it('remove blocks deletion when orderItem or productionPlan references exist', async () => {
      const prisma: any = {
        tastingPackStockBatch: { count: jest.fn().mockResolvedValue(0) },
        orderItem: { count: jest.fn().mockResolvedValue(1) },
        tastingPackProductionPlan: { count: jest.fn().mockResolvedValue(0) },
        tastingPack: { delete: jest.fn() },
      };
      const service = new TastingPackService(
        prisma,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      await expect(service.remove('pack-1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.tastingPack.delete).not.toHaveBeenCalled();
    });

    it('listShelf skips broken pack when its recipe is unpublished without crashing healthy packs', async () => {
      const now = new Date('2027-01-01T02:00:00Z');
      const prisma: any = {
        tastingPack: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'p-bad', code: 'TP-BAD', name: 'Bad', createdAt: now, updatedAt: now, items: [{ recipeId: 'r-gone', recipeSnapshot: {} }] },
            { id: 'p-ok', code: 'TP-OK', name: 'OK', createdAt: now, updatedAt: now, items: [{ recipeId: 'r-ok', recipeSnapshot: {} }] },
          ]),
        },
        recipe: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const pricingService: any = {
        quote: jest.fn().mockImplementation(async ({ specs }: any) => {
          if (specs[0].recipeId === 'r-gone') throw new Error('食谱没有已公开的版本');
          return { unitPrice: 86 };
        }),
      };
      const configService: any = {
        getConfig: jest.fn().mockResolvedValue({ shelfLifeMonths: 6 }),
      };
      const service = new TastingPackService(
        prisma,
        configService,
        pricingService,
        {} as any,
        {} as any,
      );
      const shelf = await service.listShelf();
      expect(shelf).toHaveLength(1);
      expect(shelf[0].id).toBe('p-ok');
    });

    it('AdminTastingPackController.listPacks returns pricingAvailable=false instead of 404 when a recipe is unpublished', async () => {
      const packService: any = {
        listForAdmin: jest.fn().mockResolvedValue([
          { id: 'p-bad', code: 'TP-BAD', name: 'Bad', manualPrice: null },
          { id: 'p-ok', code: 'TP-OK', name: 'OK', manualPrice: null },
        ]),
        quoteForPack: jest.fn().mockImplementation(async (id: string) => {
          if (id === 'p-bad') throw new Error('食谱没有已公开的版本: r-gone');
          return {
            unitCost: 50,
            unitShippingCost: 18,
            rawUnitPrice: 84.6,
            unitPrice: 85,
            unitProfit: 17,
            actualMarginRate: 0.25,
            isManualPrice: false,
          };
        }),
      };
      const ctrl = new AdminTastingPackController(
        {} as any,
        {} as any,
        packService,
        {} as any,
        {} as any,
      );
      const res: any = await ctrl.listPacks();
      expect(res.data.items).toHaveLength(2);
      expect(res.data.items[0].pricingAvailable).toBe(false);
      expect(res.data.items[0].pricingError).toContain('r-gone');
      expect(res.data.items[1].pricingAvailable).toBe(true);
      expect(res.data.items[1].unitPrice).toBe(85);
    });
  });

  describe('TastingPackAutoProductionService (F-05)', () => {
    it('accumulates stockedSets across multiple pots (starting from null) and marks STOCKED only when last pot completes', async () => {
      let storedStockedSets: number | null = null;
      const planUpdate = jest.fn().mockImplementation(async ({ data }: any) => {
        storedStockedSets = data.stockedSets;
        return { id: 'plan-1', purchaseListId: 'pl-1', stockedSets: storedStockedSets };
      });
      const allocUpdateMany = jest.fn().mockResolvedValue({});
      let incompleteUnits = 1;
      const prisma: any = {
        order: { findUnique: jest.fn().mockResolvedValue(null) },
        packagingUnit: { count: jest.fn().mockImplementation(async () => incompleteUnits) },
        tastingPackProductionPlan: {
          findUnique: jest.fn().mockImplementation(async () => ({
            stockedSets: storedStockedSets,
            purchaseListId: 'pl-1',
          })),
          update: planUpdate,
          count: jest.fn().mockResolvedValue(0),
        },
        inventoryAllocation: { updateMany: allocUpdateMany },
      };
      const service = new TastingPackAutoProductionService(
        prisma,
        {} as any,
        {} as any,
        {
          stockInFromProduction: jest.fn().mockResolvedValue({
            stockedBags: 40,
            readyOrderIds: [],
          }),
        } as any,
        {} as any,
        {} as any,
      );

      // Pot 1 completes (1 pot left) -> stockedSets goes null -> 40 (NOT SQL NULL + 40!)
      await service.onStockUnitCompleted({
        productionBatchId: 'batch-1',
        productionUnitId: 'unit-1',
        recipeId: 'r-1',
        actualBags: 40,
        productionPlanId: 'plan-1',
      });
      expect(storedStockedSets).toBe(40);
      expect(allocUpdateMany).not.toHaveBeenCalled();

      // Pot 2 completes (0 pots left) -> stockedSets accumulates 40 + 40 = 80 and marks STOCKED
      incompleteUnits = 0;
      await service.onStockUnitCompleted({
        productionBatchId: 'batch-1',
        productionUnitId: 'unit-2',
        recipeId: 'r-1',
        actualBags: 40,
        productionPlanId: 'plan-1',
      });
      expect(storedStockedSets).toBe(80);
      expect(planUpdate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'STOCKED', stockedSets: 80 }),
        }),
      );
      expect(allocUpdateMany).toHaveBeenCalledTimes(1);
    });

    it('runs buildStockRequirement and prepareTastingPurchaseListMerge outside tx lock in attachOrCreateRecipePlan', async () => {
      let insideTx = false;
      const callOrder: string[] = [];
      const tx: any = {
        $executeRaw: jest.fn().mockResolvedValue(undefined),
        tastingOrderBagAllocation: {
          findUnique: jest.fn().mockResolvedValue({ id: 'alloc-1', linkedProductionPlanId: null }),
          update: jest.fn().mockResolvedValue({}),
        },
        tastingPackProductionPlan: {
          findMany: jest.fn().mockResolvedValue([]),
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(async () => {
            callOrder.push(`createPlan:tx=${insideTx}`);
            return { id: 'plan-new', planNo: 'TP-NEW' };
          }),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      const prisma: any = {
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ord-1',
            type: 'TASTING_PACK',
            status: 'PAID',
            customerId: 'cust-1',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        tastingOrderBagAllocation: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'alloc-1', recipeId: 'r-1', pendingProductionBags: 2, linkedProductionPlanId: null },
          ]),
        },
        $transaction: async (fn: any) => {
          insideTx = true;
          try {
            return await fn(tx);
          } finally {
            insideTx = false;
          }
        },
      };
      const pricingService: any = {
        buildStockRequirement: jest.fn().mockImplementation(async () => {
          callOrder.push(`buildReq:tx=${insideTx}`);
          return { ingredientDetails: [{ ingredientId: 'i1' }], perRecipe: [] };
        }),
      };
      const purchasingService: any = {
        prepareTastingPurchaseListMerge: jest.fn().mockImplementation(async () => {
          callOrder.push(`prepareMerge:tx=${insideTx}`);
          return { ingredientLookup: new Map(), enriched: [] };
        }),
        mergeOrCreateTastingPurchaseList: jest.fn().mockImplementation(async (args: any) => {
          callOrder.push(`mergeList:tx=${Boolean(args.tx)}:prepared=${Boolean(args.preparedMerge)}`);
          return { id: 'pl-new', merged: false };
        }),
      };
      const service = new TastingPackAutoProductionService(
        prisma,
        { getConfig: jest.fn().mockResolvedValue({ autoProduceBags: 40 }) } as any,
        pricingService,
        { claimAvailableStockForOrder: jest.fn().mockResolvedValue({ claimedBags: 0 }) } as any,
        {} as any,
        purchasingService,
      );
      await service.onTastingOrderPaid('ord-1');
      expect(callOrder).toEqual([
        'buildReq:tx=false',
        'prepareMerge:tx=false',
        'createPlan:tx=true',
        'mergeList:tx=true:prepared=true',
      ]);
    });

    it('keeps multi-shortfall order in PURCHASING when only 1 of 2 linked plans is scheduled', async () => {
      const orderUpdate = jest.fn().mockResolvedValue({});
      const prisma: any = {
        tastingPackProductionPlan: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where.purchaseListId === 'pl-1') {
              return [
                {
                  id: 'plan-1',
                  planNo: 'TP-1',
                  plannedDate: new Date('2027-01-01'),
                  dishPlanSnapshot: [{ recipeId: 'r-1', packageCount: 40, packageSpecG: 100, netWeightG: 4000 }],
                },
              ];
            }
            return [
              { id: 'plan-1', status: 'SCHEDULED' },
              { id: 'plan-2', status: 'PURCHASING' },
            ];
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        tastingOrderBagAllocation: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where.linkedProductionPlanId === 'plan-1') {
              return [{ orderId: 'ord-1' }];
            }
            return [
              { linkedProductionPlanId: 'plan-1' },
              { linkedProductionPlanId: 'plan-2' },
            ];
          }),
        },
        order: {
          findUnique: jest.fn().mockResolvedValue({ id: 'ord-1', status: 'PURCHASING' }),
          update: orderUpdate,
        },
      };
      const service = new TastingPackAutoProductionService(
        prisma,
        {} as any,
        {
          loadPackContext: jest.fn().mockResolvedValue([
            {
              spec: { recipeId: 'r-1', packageCount: 40, packageSpecG: 100 },
              recipe: { id: 'r-1', recipeId: 'r-1', name: 'R1', version: 1, items: [] },
              ingredientMap: new Map(),
              prepMethodMap: new Map(),
            },
          ]),
        } as any,
        {} as any,
        { createStockProductionBatch: jest.fn().mockResolvedValue({ id: 'batch-1' }) } as any,
        {} as any,
      );
      await service.onTastingPurchaseListCompleted('pl-1', 'admin-1');
      expect(orderUpdate).not.toHaveBeenCalled();
    });
  });

  describe('PackagingConsumptionService multi-set & multi-box (F-14)', () => {
    it('multiplies zip bags by sets and deducts all foam boxes for multi-box single-order shipment', async () => {
      const createdRows: any[] = [];
      const prisma: any = {
        $transaction: (fn: any) => fn(prisma),
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ord-multi',
            type: 'TASTING_PACK',
            items: [
              {
                tastingPackId: 'pack-1',
                quantityG: 6000,
                packageCount: 30, // 3 sets × 5 recipes × 2 bags
                packageSpecG: 100,
                packagePlan: [{ packageSpecG: 100, packageCount: 30 }],
                recipeSnapshot: {
                  bagsPerRecipe: 2,
                  dishes: [
                    { recipeId: 'r1' },
                    { recipeId: 'r2' },
                    { recipeId: 'r3' },
                    { recipeId: 'r4' },
                    { recipeId: 'r5' },
                  ],
                },
              },
            ],
          }),
        },
        orderItem: {
          findMany: jest.fn().mockResolvedValue([
            {
              tastingPackId: 'pack-1',
              packageCount: 30,
              recipeSnapshot: {
                bagsPerRecipe: 2,
                dishes: [
                  { recipeId: 'r1' },
                  { recipeId: 'r2' },
                  { recipeId: 'r3' },
                  { recipeId: 'r4' },
                  { recipeId: 'r5' },
                ],
              },
            },
          ]),
        },
        ingredient: {
          findUnique: jest.fn().mockResolvedValue({ id: 'zip-fresh', name: '鲜食自封袋 20*30' }),
        },
        inventoryLedgerEntry: {
          createMany: jest.fn().mockImplementation(async ({ data }: any) => {
            createdRows.push(...data);
            return { count: data.length };
          }),
        },
      };
      const packagingService: any = {
        calculateShippingContainers: jest.fn().mockResolvedValue([
          { boxItem: { id: 'box-4' }, thermalItem: { id: 'th-4' }, icePacks: 2 },
          { boxItem: { id: 'box-4' }, thermalItem: { id: 'th-4' }, icePacks: 2 },
        ]),
      };
      const globalConfigService: any = {
        getGlobalConfig: jest.fn().mockResolvedValue({
          packagingDeductionEnabled: true,
          defaultIcePackId: 'ice-1',
          packagingDeductionConfig: {
            freshShippingEnabled: true,
            freshZipBagIngredientId: 'zip-fresh',
            boxPairings: [],
          },
        }),
      };

      const svc = new PackagingConsumptionService(
        prisma,
        packagingService,
        globalConfigService,
      );
      await svc.consumeShippingPackagingForSingleOrder('ord-multi');
      const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
      expect(byIng.get('box-4')).toBe(-2);
      expect(byIng.get('th-4')).toBe(-2);
      expect(byIng.get('ice-1')).toBe(-4);
      expect(byIng.get('zip-fresh')).toBe(-15); // 5 recipes × 3 sets
    });
  });

  describe('OrderService customer cancel, reship guard, and aftersale stock release (F-01 / F-02 / F-07)', () => {
    it('prepareCustomerPaidOrderCancel allows spot PAID tasting pack and blocks shortfall tasting pack', async () => {
      const { OrderService } = require('../../../src/application/order/order.service');
      const spotOrder = makeTastingOrder({ status: OrderStatus.PAID, paymentMethod: 'WECHAT_PAY', amountTotal: 86 });
      const prismaSpot: any = {
        tastingOrderBagAllocation: { findFirst: jest.fn().mockResolvedValue(null) },
        orderRefundRecord: { findMany: jest.fn().mockResolvedValue([]) },
        orderOfflineRefund: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const svcSpot = Object.create(OrderService.prototype);
      svcSpot.orderRepository = { findById: jest.fn().mockResolvedValue(spotOrder) };
      svcSpot.prisma = prismaSpot;
      svcSpot.roundMoney = (n: number) => Math.round(n * 100) / 100;
      svcSpot.toNumber = (n: any) => Number(n ?? 0);
      await expect(svcSpot.prepareCustomerPaidOrderCancel('ord-tp-1', 'cust-1')).resolves.toBe(spotOrder);

      prismaSpot.tastingOrderBagAllocation.findFirst.mockResolvedValue({ id: 'alloc-short' });
      await expect(svcSpot.prepareCustomerPaidOrderCancel('ord-tp-1', 'cust-1')).rejects.toThrow('补库排产');
    });

    it('createReshipOrderFrom rejects unshipped tasting pack orders', async () => {
      const { OrderService } = require('../../../src/application/order/order.service');
      const unshipped = makeTastingOrder({ status: OrderStatus.PAID, shippedAt: null });
      const svc = Object.create(OrderService.prototype);
      svc.orderRepository = { findById: jest.fn().mockResolvedValue(unshipped) };
      await expect(svc.createReshipOrderFrom('ord-tp-1', 'admin-1')).rejects.toThrow('仅已发货');
    });

    it('shipOrder(NOT_REQUIRED) rejects invalid status BEFORE consuming stock and deducts stock on valid PAID', async () => {
      const { OrderService } = require('../../../src/application/order/order.service');
      const consumeOnShipment = jest.fn().mockResolvedValue({ shippedBags: 2 });
      const save = jest.fn().mockImplementation(async (o: any) => o);
      const svc = Object.create(OrderService.prototype);
      svc.tastingRecipeBagStockService = { consumeOnShipment };
      svc.orderRepository = {
        findById: jest.fn().mockResolvedValue(makeTastingOrder({ status: OrderStatus.PURCHASING })),
        save,
      };
      svc.assertNoPendingOrFullWechatRefund = jest.fn().mockResolvedValue(undefined);
      svc.logStatusTransition = jest.fn().mockResolvedValue(undefined);

      await expect(
        svc.shipOrder('ord-tp-1', { shippingType: 'NOT_REQUIRED' }, 'admin-1'),
      ).rejects.toThrow();
      expect(consumeOnShipment).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();

      svc.orderRepository.findById.mockResolvedValueOnce(
        makeTastingOrder({ status: OrderStatus.PAID }),
      );
      const res = await svc.shipOrder('ord-tp-1', { shippingType: 'NOT_REQUIRED' }, 'admin-1');
      expect(consumeOnShipment).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(OrderStatus.COMPLETED);
    });
  });

  describe('PurchasingService delete & reopen guards (F-04 / F-05)', () => {
    it('reopenPurchaseList blocks reopening when linked tasting plan already has an active kitchen batch', async () => {
      const { PurchasingService } = require('../../../src/application/purchasing/purchasing.service');
      const svc = Object.create(PurchasingService.prototype);
      svc.purchaseListRepository = {
        findById: jest.fn().mockResolvedValue({
          id: 'pl-1',
          status: 'COMPLETED',
          kind: 'ORDER_DEMAND',
          reimbursementId: null,
          sourceTastingPackPlanId: 'plan-1',
        }),
      };
      svc.prisma = {
        tastingPackProductionPlan: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'plan-1', status: 'SCHEDULED', productionBatchId: 'batch-1' },
          ]),
        },
      };
      await expect(svc.reopenPurchaseList('pl-1', 'admin-1')).rejects.toThrow('厨房制作批次');
    });

    it('reopenPurchaseList reverts unbatched SCHEDULED plan back to PURCHASING', async () => {
      const { PurchasingService } = require('../../../src/application/purchasing/purchasing.service');
      const planUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const svc = Object.create(PurchasingService.prototype);
      const listRow = {
        id: 'pl-1',
        status: 'COMPLETED',
        kind: 'ORDER_DEMAND',
        reimbursementId: null,
        sourceTastingPackPlanId: 'plan-1',
      };
      svc.purchaseListRepository = {
        findById: jest.fn().mockResolvedValue(listRow),
      };
      svc.inventoryService = {
        reversePurchaseRecordInboundsForPurchaseList: jest.fn().mockResolvedValue({ reversedCount: 0 }),
      };
      svc.logger = { log: jest.fn() };
      svc.prisma = {
        $transaction: (fn: any) => fn(svc.prisma),
        purchaseList: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        purchaseRecord: { findMany: jest.fn().mockResolvedValue([]) },
        tastingPackProductionPlan: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'plan-1', status: 'SCHEDULED', productionBatchId: null },
          ]),
          updateMany: planUpdateMany,
        },
      };
      await svc.reopenPurchaseList('pl-1', 'admin-1');
      expect(planUpdateMany).toHaveBeenCalledWith({
        where: {
          purchaseListId: 'pl-1',
          productionBatchId: null,
          status: { in: ['PLANNED', 'SCHEDULED'] },
        },
        data: { status: 'PURCHASING' },
      });
    });

    it('deletePurchaseList blocks active tasting plans BEFORE releasing allocations', async () => {
      const { PurchasingService } = require('../../../src/application/purchasing/purchasing.service');
      const releaseAlloc = jest.fn().mockResolvedValue(undefined);
      const svc = Object.create(PurchasingService.prototype);
      svc.purchaseListRepository = {
        findById: jest.fn().mockResolvedValue({
          id: 'pl-1',
          status: 'PENDING',
          reimbursementId: null,
          sourceOrderIds: [],
        }),
      };
      svc.inventoryService = { releaseAllocationsForPurchaseList: releaseAlloc };
      svc.logger = { log: jest.fn(), warn: jest.fn() };
      svc.prisma = {
        $transaction: (fn: any) => fn(svc.prisma),
        purchaseList: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'pl-1',
            status: 'PENDING',
            reimbursementId: null,
          }),
          delete: jest.fn(),
        },
        tastingPackProductionPlan: {
          count: jest.fn().mockResolvedValue(1),
        },
      };
      await expect(svc.deletePurchaseList('pl-1')).rejects.toThrow('进行中的备货排产计划');
      expect(releaseAlloc).not.toHaveBeenCalled();
    });
  });

  describe('Round 2 post-integration audit fixes (P0-1 / P1-1 / P1-3 / P2-1)', () => {
    it('P0-1: WechatPaymentService.createRefund allows ADMIN_CANCEL on unshipped TASTING_PACK while keeping FRESH_FOOD locked', async () => {
      const { WechatPaymentService } = require('../../../src/application/payment/wechat-payment.service');
      const baseOrder = {
        id: 'ord-wx-tp-1',
        type: 'TASTING_PACK',
        status: OrderStatus.PURCHASING,
        paymentStatus: 'SUCCESS',
        paidAt: new Date('2027-01-01T02:00:00Z'),
        paymentMethod: 'WECHAT_PAY',
        amountTotal: 86,
        cancellationReason: null,
      };
      const makeSvc = (orderRow: any) => {
        const svc = Object.create(WechatPaymentService.prototype);
        svc.prisma = {
          order: { findUnique: jest.fn().mockResolvedValue(orderRow) },
          orderRefundRecord: {
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
          },
          orderSettlementAdjustment: {
            findFirst: jest.fn().mockResolvedValue(null),
          },
          orderOfflineRefund: {
            findFirst: jest.fn().mockResolvedValue(null),
            aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
          },
          purchaseList: { findFirst: jest.fn().mockResolvedValue(null) },
          inventoryAllocation: { findFirst: jest.fn().mockResolvedValue(null) },
        };
        svc.toMoneyNumber = (v: any) => Number(v ?? 0);
        svc.getRuntimePaymentConfig = jest.fn().mockRejectedValue(new Error('REACHED_WECHAT_CONFIG'));
        return svc;
      };

      // Tasting pack in PURCHASING / IN_PRODUCTION / FREEZING passes status gate and reaches WeChat config
      for (const st of [OrderStatus.PURCHASING, OrderStatus.IN_PRODUCTION, OrderStatus.FREEZING]) {
        const svc = makeSvc({ ...baseOrder, status: st });
        await expect(
          svc.createRefund({
            orderId: 'ord-wx-tp-1',
            amount: 86,
            reason: '管理员取消未发货试吃装',
            adminId: 'admin-1',
            source: 'ADMIN_CANCEL',
            cancelOrder: true,
          }),
        ).rejects.toThrow('REACHED_WECHAT_CONFIG');
      }

      // Fresh food in PURCHASING remains strictly locked
      const freshSvc = makeSvc({ ...baseOrder, type: 'FRESH_FOOD', status: OrderStatus.PURCHASING });
      await expect(
        freshSvc.createRefund({
          orderId: 'ord-wx-ff-1',
          amount: 86,
          reason: '不允许取消鲜食',
          adminId: 'admin-1',
          source: 'ADMIN_CANCEL',
          cancelOrder: true,
        }),
      ).rejects.toThrow('进入采购后不可直接取消订单');
    });

    it('P0-1: OrderService.adminCancelOrder returns actual order status when outcome is REFUND_PROCESSING', async () => {
      const { OrderService } = require('../../../src/application/order/order.service');
      const svc = Object.create(OrderService.prototype);
      svc.logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
      svc.getAdminCancelPreview = jest.fn().mockResolvedValue({
        cancellable: true,
        scenario: 'WECHAT_REFUND',
        paidAmount: 86,
        refundedAmount: 0,
        remainingRefundAmount: 86,
      });
      svc.prisma = {
        orderOperationLog: { create: jest.fn().mockResolvedValue({}) },
        order: { findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.FREEZING }) },
      };
      const result = await svc.adminCancelOrder(
        'ord-tp-freeze',
        { reason: '客户要求取消未发试吃装' },
        'admin-1',
        {
          wechatRefundFn: jest.fn().mockResolvedValue({ status: 'PROCESSING', orderStopped: false }),
        },
      );
      expect(result.outcome).toBe('REFUND_PROCESSING');
      expect(result.status).toBe(OrderStatus.FREEZING);
    });

    it('P1-1: ProductionService.deleteProductionBatch clears dangling tasting plan batchId and reverts IN_PRODUCTION tasting orders', async () => {
      const { ProductionService } = require('../../../src/application/production/production.service');
      const planUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const orderUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const deleteBatch = jest.fn().mockResolvedValue(undefined);
      const svc = Object.create(ProductionService.prototype);
      svc.logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
      svc.productionRepository = {
        findById: jest.fn().mockResolvedValue({
          id: 'batch-stock-1',
          status: 'IN_PRODUCTION',
          packagingUnits: [{ id: 'u-1', status: 'PENDING', sourceOrderItemIds: [] }],
        }),
        deallocateOrderItems: jest.fn(),
        delete: deleteBatch,
      };
      svc.orderRepository = { findOrderItemById: jest.fn(), findById: jest.fn() };
      svc.statusHistoryRepository = { append: jest.fn().mockResolvedValue(undefined) };
      svc.prisma = {
        tastingPackProductionPlan: {
          findMany: jest.fn().mockResolvedValue([{ id: 'plan-1' }]),
          updateMany: planUpdateMany,
        },
        tastingOrderBagAllocation: {
          findMany: jest.fn().mockResolvedValue([{ orderId: 'ord-tp-1' }]),
        },
        order: {
          updateMany: orderUpdateMany,
        },
      };
      await svc.deleteProductionBatch('batch-stock-1');
      expect(deleteBatch).toHaveBeenCalledWith('batch-stock-1');
      expect(planUpdateMany).toHaveBeenCalledWith({
        where: { id: { in: ['plan-1'] } },
        data: { productionBatchId: null, status: 'PLANNED' },
      });
      expect(orderUpdateMany).toHaveBeenCalledWith({
        where: { id: { in: ['ord-tp-1'] }, type: 'TASTING_PACK', status: 'IN_PRODUCTION' },
        data: { status: 'PURCHASING' },
      });
    });

    it('P1-1: PurchasingService.reopenPurchaseList heals dangling productionBatchId when batch no longer exists', async () => {
      const { PurchasingService } = require('../../../src/application/purchasing/purchasing.service');
      const planUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const svc = Object.create(PurchasingService.prototype);
      svc.purchaseListRepository = {
        findById: jest.fn().mockResolvedValue({
          id: 'pl-1',
          status: 'COMPLETED',
          kind: 'ORDER_DEMAND',
          reimbursementId: null,
          sourceTastingPackPlanId: 'plan-1',
        }),
      };
      svc.inventoryService = {
        reversePurchaseRecordInboundsForPurchaseList: jest.fn().mockResolvedValue({ reversedCount: 0 }),
      };
      svc.logger = { log: jest.fn() };
      svc.prisma = {
        $transaction: (fn: any) => fn(svc.prisma),
        purchaseList: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        purchaseRecord: { findMany: jest.fn().mockResolvedValue([]) },
        productionBatch: { count: jest.fn().mockResolvedValue(0) },
        tastingPackProductionPlan: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'plan-1', status: 'SCHEDULED', productionBatchId: 'batch-deleted' },
          ]),
          updateMany: planUpdateMany,
        },
      };
      await svc.reopenPurchaseList('pl-1', 'admin-1');
      expect(planUpdateMany).toHaveBeenCalledWith({
        where: { id: { in: ['plan-1'] }, status: { not: 'CANCELLED' } },
        data: { productionBatchId: null, status: 'PURCHASING' },
      });
    });

    it('P1-3: stockInFromProduction is idempotent per productionUnitId and onStockUnitCompleted advances PAID orders to FREEZING', async () => {
      const stockUpdate = jest.fn();
      const ledgerCreate = jest.fn();
      const prisma: any = {
        $transaction: (fn: any) => fn(prisma),
        tastingRecipeBagLedger: {
          findFirst: jest.fn().mockResolvedValue({ delta: 40, availableDelta: 38 }),
          create: ledgerCreate,
        },
        tastingRecipeBagStock: { upsert: jest.fn().mockResolvedValue({}), update: stockUpdate },
      };
      const stockSvc = new TastingRecipeBagStockService(prisma, { getConfig: jest.fn() } as any);
      const dupRes = await stockSvc.stockInFromProduction({
        recipeId: 'r-1',
        bags: 40,
        productionUnitId: 'unit-already-done',
      });
      expect(dupRes.alreadyStocked).toBe(true);
      expect(stockUpdate).not.toHaveBeenCalled();
      expect(ledgerCreate).not.toHaveBeenCalled();

      const orderUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const autoPrisma: any = {
        order: {
          findUnique: jest.fn().mockResolvedValue({ id: 'ord-paid', type: 'TASTING_PACK', status: 'PAID' }),
          updateMany: orderUpdateMany,
        },
        tastingPackProductionPlan: {
          findUnique: jest.fn().mockResolvedValue({ stockedSets: 40, purchaseListId: null, status: 'STOCKED' }),
          update: jest.fn(),
        },
      };
      const autoSvc = new TastingPackAutoProductionService(
        autoPrisma,
        {} as any,
        {} as any,
        {
          stockInFromProduction: jest.fn().mockResolvedValue({
            stockedBags: 40,
            allocatedToOrders: 2,
            addedToAvailable: 38,
            readyOrderIds: ['ord-paid'],
          }),
        } as any,
        {} as any,
        {} as any,
      );
      await autoSvc.onStockUnitCompleted({
        productionBatchId: 'b-1',
        productionUnitId: 'u-1',
        recipeId: 'r-1',
        actualBags: 40,
      });
      expect(orderUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-paid', type: 'TASTING_PACK', status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION'] } },
          data: expect.objectContaining({ status: 'FREEZING' }),
        }),
      );
    });

    it('P1-3: retryStuckTastingPackFulfillment replays COMPLETED purchase lists and unstocked STOCK units', async () => {
      const oldDate = new Date(Date.now() - 10 * 60 * 1000);
      const prisma: any = {
        tastingPackProductionPlan: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where?.status === 'PURCHASING') return [{ purchaseListId: 'pl-stuck' }];
            if (where?.status === 'SCHEDULED') return [{ productionBatchId: 'b-stuck' }];
            return [];
          }),
        },
        purchaseList: {
          findMany: jest.fn().mockResolvedValue([{ id: 'pl-stuck' }]),
        },
        packagingUnit: {
          findMany: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where?.productionBatchId?.in) {
              return [
                {
                  id: 'u-stuck',
                  productionBatchId: 'b-stuck',
                  recipeSnapshot: { recipeId: 'r-1' },
                  stockPortionPlan: [{ packageCount: 40, packageSpecG: 100 }],
                  completedAt: oldDate,
                  productionBatch: { id: 'b-stuck', tastingPackProductionPlanId: 'plan-stuck' },
                },
              ];
            }
            return [];
          }),
        },
        tastingRecipeBagLedger: {
          // Even if PRODUCTION_IN ledger already committed, SCHEDULED plan unit MUST still replay to finish plan/order updates!
          findMany: jest.fn().mockResolvedValue([{ productionUnitId: 'u-stuck' }]),
        },
      };
      const svc = new TastingPackAutoProductionService(
        prisma,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const onPlSpy = jest.spyOn(svc, 'onTastingPurchaseListCompleted').mockResolvedValue({ batchId: 'b-new', batchIds: ['b-new'] });
      const onUnitSpy = jest.spyOn(svc, 'onStockUnitCompleted').mockResolvedValue({ stockedBags: 40, readyOrderIds: [] });

      const res = await svc.retryStuckTastingPackFulfillment();
      expect(res).toEqual({ retriedPurchaseLists: 1, retriedStockUnits: 1 });
      expect(onPlSpy).toHaveBeenCalledWith('pl-stuck', 'scheduler');
      expect(onUnitSpy).toHaveBeenCalledWith({
        productionBatchId: 'b-stuck',
        productionUnitId: 'u-stuck',
        recipeId: 'r-1',
        actualBags: 40,
        productionPlanId: 'plan-stuck',
        operatorId: 'scheduler',
      });
    });

    it('P2-1: releaseForOrder does not double-count availableDelta for bags reserved via ORDER_RESERVE / claimAvailableStockForOrder', async () => {
      const ledgerCreates: any[] = [];
      const prisma: any = {
        $transaction: (fn: any) => fn(prisma),
        tastingOrderBagAllocation: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'alloc-claimed',
              recipeId: 'r-1',
              reservedFromStockBags: 2,
              pendingProductionBags: 0,
              linkedProductionPlanId: null,
              createdAt: new Date('2027-01-01T09:00:00+08:00'),
              fulfilledAt: new Date('2027-01-01T10:05:00+08:00'),
            },
          ]),
          update: jest.fn().mockResolvedValue({}),
        },
        tastingRecipeBagStock: { update: jest.fn().mockResolvedValue({}) },
        tastingRecipeBagLedger: {
          findMany: jest.fn().mockResolvedValue([
            { orderId: 'ord-claimed', recipeId: 'r-1', reason: 'ORDER_RESERVE', delta: -2 },
          ]),
          create: jest.fn().mockImplementation(async ({ data }: any) => {
            ledgerCreates.push(data);
            return data;
          }),
        },
      };
      jest.useFakeTimers().setSystemTime(new Date('2027-01-01T11:00:00+08:00'));
      try {
        const svc = new TastingRecipeBagStockService(prisma, { getConfig: jest.fn() } as any);
        await svc.releaseForOrder({ orderId: 'ord-claimed' });
        expect(ledgerCreates[0]).toMatchObject({
          reason: 'ORDER_RELEASE',
          delta: 2,
          availableDelta: 0,
        });
      } finally {
        jest.useRealTimers();
      }
    });

    it('P2-1: recalculateSpotShippingDateOnPaid clears stale shortfall targetProductionDate when claimAvailableStockForOrder fulfills order', async () => {
      const orderUpdate = jest.fn().mockResolvedValue({});
      const prisma: any = {
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ord-conv',
            type: 'TASTING_PACK',
            promisedShippingDate: new Date('2027-01-03T00:00:00.000Z'),
            targetProductionDate: new Date('2027-01-02T00:00:00.000Z'),
          }),
          update: orderUpdate,
        },
        tastingOrderBagAllocation: {
          findMany: jest.fn().mockResolvedValue([{ pendingProductionBags: 0 }]),
        },
      };
      const svc = new TastingRecipeBagStockService(prisma, {
        getConfig: jest.fn().mockResolvedValue({ dailyCutoffTime: '18:00' }),
      } as any);
      const res = await svc.recalculateSpotShippingDateOnPaid(
        'ord-conv',
        new Date('2027-01-01T10:05:00+08:00'),
        { clearShortfallDate: true },
      );
      expect(res.updated).toBe(true);
      expect(res.promisedShippingDate).toBe('2027-01-01');
      expect(orderUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ targetProductionDate: null }),
        }),
      );
    });
  });
});
