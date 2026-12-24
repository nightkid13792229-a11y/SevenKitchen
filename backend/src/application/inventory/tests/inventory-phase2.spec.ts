jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));

import { InventoryService } from '../inventory.service';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { StaffProductionService } from '../../production/kitchen.service';
import { IngredientProcurementStrategy } from '../../../domain/ingredient/enums';

describe('Inventory Phase 2: quick internal use, factor calibration & per-ingredient net ordering', () => {
  describe('createInternalUseBatch idempotency & packagingUnit link', () => {
    it('records internal use once and skips duplicates on retry with same clientRequestId', async () => {
      const createdAdjustments: any[] = [];
      const createdLedgers: any[] = [];
      const storedByKey = new Map<string, any>();

      const prisma: any = {
        ingredient: {
          findMany: jest.fn(async () => [
            {
              id: 'ing-egg',
              name: '鸡蛋',
              baseUnit: 'PCS',
              unitDisplayLabel: '个',
              purchaseToBaseRatio: 1,
              currentPricePerPurchaseUnit: 1.5,
              inventoryTracked: true,
            },
          ]),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            inventoryAdjustment: {
              findUnique: jest.fn(async ({ where }: any) => {
                const k = `${where.clientRequestId_ingredientId.clientRequestId}:${where.clientRequestId_ingredientId.ingredientId}`;
                return storedByKey.get(k) ?? null;
              }),
              create: jest.fn(async ({ data }: any) => {
                const row = {
                  ...data,
                  ingredient: {
                    name: '鸡蛋',
                    baseUnit: 'PCS',
                    unitDisplayLabel: '个',
                  },
                };
                createdAdjustments.push(row);
                storedByKey.set(
                  `${data.clientRequestId}:${data.ingredientId}`,
                  row,
                );
                return row;
              }),
            },
            inventoryLedgerEntry: {
              aggregate: jest.fn(async () => ({ _sum: { deltaG: 10 } })),
              create: jest.fn(async ({ data }: any) => {
                createdLedgers.push(data);
                return data;
              }),
            },
          }),
        ),
      };

      const service = new InventoryService(
        {} as any,
        {} as any,
        prisma,
      );

      const first = await service.createInternalUseBatch(
        {
          clientRequestId: 'complete-unit-1-1000',
          packagingUnitId: 'unit-1',
          reason: '完工顺手自用',
          items: [{ ingredientId: 'ing-egg', quantity: 2 }],
        },
        'staff-1',
      );
      expect(first.createdCount).toBe(1);
      expect(first.duplicateCount).toBe(0);
      expect(first.items[0].deltaG).toBe(-2);
      expect(first.items[0].packagingUnitId).toBe('unit-1');
      expect(first.items[0].reviewStatus).toBe('NONE');
      expect(createdLedgers).toHaveLength(1);

      // 重试同一个 clientRequestId：不重复写账
      const retry = await service.createInternalUseBatch(
        {
          clientRequestId: 'complete-unit-1-1000',
          packagingUnitId: 'unit-1',
          reason: '完工顺手自用',
          items: [{ ingredientId: 'ing-egg', quantity: 2 }],
        },
        'staff-1',
      );
      expect(retry.createdCount).toBe(0);
      expect(retry.duplicateCount).toBe(1);
      expect(createdAdjustments).toHaveLength(1);
      expect(createdLedgers).toHaveLength(1);
    });

    it('supports DAMAGED/EXPIRED/OTHER categories over ¥50 with NONE reviewStatus (no approval required)', async () => {
      const createdAdjustments: any[] = [];
      const prisma: any = {
        ingredient: {
          findMany: jest.fn(async () => [
            {
              id: 'ing-salmon',
              name: '三文鱼',
              baseUnit: 'G',
              unitDisplayLabel: 'g',
              purchaseToBaseRatio: 1000,
              currentPricePerPurchaseUnit: 160,
              inventoryTracked: true,
            },
          ]),
        },
        user: {
          findMany: jest.fn(async () => [
            { id: 'staff-1', nickname: '小陈', phone: '13800000000' },
          ]),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            inventoryAdjustment: {
              findUnique: jest.fn(async () => null),
              create: jest.fn(async ({ data }: any) => {
                const row = {
                  ...data,
                  ingredient: {
                    name: '三文鱼',
                    baseUnit: 'G',
                    unitDisplayLabel: 'g',
                  },
                };
                createdAdjustments.push(row);
                return row;
              }),
            },
            inventoryLedgerEntry: {
              aggregate: jest.fn(async () => ({ _sum: { deltaG: 1000 } })),
              create: jest.fn(async ({ data }: any) => data),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const res = await service.createInternalUseBatch(
        {
          clientRequestId: 'wb-expired-1',
          category: 'EXPIRED' as any,
          items: [{ ingredientId: 'ing-salmon', quantity: 500, note: '临期处理' }],
        },
        'staff-1',
      );

      expect(res.items[0].category).toBe('EXPIRED');
      expect(res.items[0].reason).toBe('过期');
      expect(res.items[0].costAmount).toBe(80);
      expect(res.items[0].reviewStatus).toBe('NONE');
      expect(res.items[0].createdByName).toBe('小陈');
    });

    it('restores stock when undoing a same-day adjustment with tx lock and rejects duplicate undo', async () => {
      const createdReversals: any[] = [];
      const createdLedgers: any[] = [];
      const lockCalls: any[] = [];
      const now = new Date();
      let reversed = false;

      const prisma: any = {
        inventoryAdjustment: {
          findUnique: jest.fn(async () => ({
            id: 'adj-1',
            ingredientId: 'ing-salmon',
            procurementSkuId: null,
            deltaG: -200,
            reason: '废料',
            note: '掉地',
            category: 'DAMAGED',
            costAmount: 32,
            createdBy: 'staff-1',
            reversesAdjustmentId: null,
            createdAt: now,
            ingredient: {
              id: 'ing-salmon',
              name: '三文鱼',
              baseUnit: 'G',
              unitDisplayLabel: 'g',
              inventoryTracked: true,
            },
          })),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            $executeRawUnsafe: jest.fn(async (...args: any[]) => {
              lockCalls.push(args);
              return 1;
            }),
            inventoryLedgerEntry: {
              aggregate: jest.fn(async () => ({ _sum: { deltaG: 300 } })),
              create: jest.fn(async ({ data }: any) => {
                createdLedgers.push(data);
                return data;
              }),
            },
            inventoryAdjustment: {
              findFirst: jest.fn(async () =>
                reversed ? { id: 'rev-1' } : null,
              ),
              create: jest.fn(async ({ data }: any) => {
                reversed = true;
                createdReversals.push(data);
                return data;
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const undone = await service.undoAdjustment('adj-1', 'staff-1', false);

      expect(undone.restoredQuantity).toBe(200);
      expect(lockCalls).toHaveLength(1);
      expect(lockCalls[0][1]).toBe('undo_adj_adj-1');
      expect(createdReversals).toHaveLength(1);
      expect(createdReversals[0].reversesAdjustmentId).toBe('adj-1');
      expect(createdReversals[0].deltaG).toBe(200);
      expect(createdLedgers[0].deltaG).toBe(200);

      await expect(
        service.undoAdjustment('adj-1', 'staff-1', false),
      ).rejects.toThrow('已撤销');
    });

    it('excludes reversed adjustments from summary and packaging-unit self-use list', async () => {
      const prisma: any = {
        inventoryAdjustment: {
          findMany: jest
            .fn()
            // 1) getAdjustmentSummary main rows
            .mockResolvedValueOnce([
              { id: 'adj-ok', category: 'INTERNAL_USE', reviewStatus: 'NONE', costAmount: 10 },
              { id: 'adj-rev', category: 'DAMAGED', reviewStatus: 'NONE', costAmount: 80 },
            ])
            // 2) getAdjustmentSummary reversals
            .mockResolvedValueOnce([{ reversesAdjustmentId: 'adj-rev' }])
            // 3) listInternalUseByPackagingUnit main rows
            .mockResolvedValueOnce([
              {
                id: 'pot-1',
                ingredientId: 'ing-egg',
                adjustmentMode: 'DELTA',
                quantityBeforeG: 10,
                quantityAfterG: 8,
                deltaG: -2,
                reason: '完工顺手自用',
                note: null,
                category: 'INTERNAL_USE',
                reviewStatus: 'NONE',
                costAmount: 3,
                createdAt: new Date(),
                ingredient: { name: '鸡蛋', baseUnit: 'PCS', unitDisplayLabel: '个' },
              },
              {
                id: 'pot-2',
                ingredientId: 'ing-egg',
                adjustmentMode: 'DELTA',
                quantityBeforeG: 8,
                quantityAfterG: 6,
                deltaG: -2,
                reason: '完工顺手自用',
                note: null,
                category: 'INTERNAL_USE',
                reviewStatus: 'NONE',
                costAmount: 3,
                createdAt: new Date(),
                ingredient: { name: '鸡蛋', baseUnit: 'PCS', unitDisplayLabel: '个' },
              },
            ])
            // 4) listInternalUseByPackagingUnit reversals
            .mockResolvedValueOnce([{ reversesAdjustmentId: 'pot-2' }]),
        },
        inventoryStocktakeLine: {
          findMany: jest.fn(async () => []),
        },
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const summary = await service.getAdjustmentSummary({});
      expect(summary.internalUseCount).toBe(1);
      expect(summary.scrapCount).toBe(0);

      const potList = await service.listInternalUseByPackagingUnit('unit-1');
      expect(potList).toHaveLength(1);
      expect(potList[0].id).toBe('pot-1');
    });

    it('exempts manual adjustment scrap over ¥50 from pending review', async () => {
      const prisma: any = {
        ingredient: {
          findUnique: jest.fn(async () => ({
            id: 'ing-beef',
            name: '牛肉',
            baseUnit: 'G',
            unitDisplayLabel: 'g',
            purchaseToBaseRatio: 1000,
            currentPricePerPurchaseUnit: 120,
          })),
        },
        inventoryLedgerEntry: {
          aggregate: jest.fn(async () => ({ _sum: { deltaG: 2000 } })),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            inventoryAdjustment: { create: jest.fn(async ({ data }: any) => data) },
            inventoryLedgerEntry: { create: jest.fn(async ({ data }: any) => data) },
          }),
        ),
      };
      const inventoryRepo: any = {
        getCurrentBalanceByIngredient: jest.fn(async () => 2000),
      };
      const service = new InventoryService(inventoryRepo, {} as any, prisma);
      const result = await service.createManualAdjustment(
        {
          ingredientId: 'ing-beef',
          adjustmentMode: 'DELTA' as any,
          quantity: -600,
          reason: '过期',
          category: 'EXPIRED' as any,
        },
        'staff-1',
      );
      expect(result.costAmount).toBe(72);
      expect(result.reviewStatus).toBe('NONE');
    });
  });

  describe('stocktake calibration & confirmStocktakeLineFactor', () => {
    it('auto-applies small factor drift and enables netOrderingEnabled on 2nd calibration', async () => {
      const updatedIngredients: any[] = [];
      const updatedLines: any[] = [];
      const prevTime = new Date('2026-12-10T08:00:00Z');
      const countTime = new Date('2026-12-20T08:00:00Z');

      const prisma: any = {
        inventoryStocktake: {
          findUnique: jest.fn(async () => ({
            id: 'st-2',
            status: 'DRAFT',
            createdBy: 'admin-1',
            type: 'ROUTINE',
            note: null,
            createdAt: countTime,
            appliedAt: countTime,
            submittedAt: countTime,
            reviewedBy: null,
            reviewedAt: null,
            reviewNote: null,
            lines: [],
          })),
        },
        inventoryStocktakeLine: {
          findMany: jest.fn(async () => [
            {
              id: 'line-pumpkin',
              stocktakeId: 'st-2',
              ingredientId: 'ing-pumpkin',
              procurementSkuId: null,
              expectedQuantityG: 1000,
              countedQuantityG: 980, // delta = -20 (within tolerance 50g)
              countedAt: countTime,
              ingredient: {
                type: 'FOOD',
                baseUnit: 'G',
                inventoryTracked: true,
                consumptionFactor: 1.0,
                calibrationCount: 1, // 已经校准过 1 次，本次是第 2 次
                netOrderingEnabled: false,
              },
            },
          ]),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            inventoryStocktake: {
              updateMany: jest.fn(async () => ({ count: 1 })),
            },
            inventoryStocktakeLine: {
              update: jest.fn(async ({ where, data }: any) => {
                updatedLines.push({ id: where.id, data });
                return data;
              }),
              findFirst: jest.fn(async () => ({
                id: 'line-prev',
                countedAt: prevTime,
                stocktake: { appliedAt: prevTime, createdAt: prevTime },
              })),
            },
            inventoryLedgerEntry: {
              createMany: jest.fn(async () => ({ count: 1 })),
              findMany: jest.fn(async () => [
                { sourceId: 'unit-a', deltaG: -200 },
              ]),
            },
            packagingUnit: {
              findMany: jest.fn(async () => [
                {
                  id: 'unit-a',
                  ingredientsUsageSnapshot: {
                    'ing-pumpkin': { required_g: 200, actual_g: 200 },
                  },
                },
              ]),
            },
            ingredient: {
              update: jest.fn(async ({ where, data }: any) => {
                updatedIngredients.push({ id: where.id, data });
                return data;
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      jest
        .spyOn(service as any, 'getStocktakeById')
        .mockResolvedValue({ id: 'st-2', lines: [] });

      await service.submitStocktake('st-2', 'admin-1');

      // actual = 200 - (-20) = 220, required = 200 => observed = 1.10 (+10%, auto-applied)
      expect(updatedIngredients).toHaveLength(1);
      expect(updatedIngredients[0].id).toBe('ing-pumpkin');
      expect(updatedIngredients[0].data.consumptionFactor).toBe(1.1);
      expect(updatedIngredients[0].data.calibrationCount).toBe(2);
      expect(updatedIngredients[0].data.netOrderingEnabled).toBe(true);
      expect(
        updatedLines.some(
          (item) => item.data.factorChangeStatus === 'AUTO_APPLIED',
        ),
      ).toBe(true);
    });

    it('lets admin confirm a PENDING_CONFIRM factor (e.g. rice 0.4)', async () => {
      const ingredientUpdates: any[] = [];
      const lineUpdates: any[] = [];

      const prisma: any = {
        inventoryStocktakeLine: {
          findFirst: jest.fn(async () => ({
            id: 'line-rice',
            stocktakeId: 'st-3',
            ingredientId: 'ing-rice',
            factorChangeStatus: 'PENDING_CONFIRM',
            suggestedConsumptionFactor: 0.4,
            ingredient: {
              id: 'ing-rice',
              name: '大米',
              consumptionFactor: 1.0,
              calibrationCount: 1,
              netOrderingEnabled: false,
            },
          })),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            ingredient: {
              update: jest.fn(async ({ where, data }: any) => {
                ingredientUpdates.push({ id: where.id, data });
                return data;
              }),
            },
            inventoryStocktakeLine: {
              update: jest.fn(async ({ where, data }: any) => {
                lineUpdates.push({ id: where.id, data });
                return data;
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      jest
        .spyOn(service as any, 'getStocktakeById')
        .mockResolvedValue({ id: 'st-3', lines: [] });

      await service.confirmStocktakeLineFactor('st-3', 'line-rice', {
        action: 'APPLY',
      });

      expect(ingredientUpdates[0].data.consumptionFactor).toBe(0.4);
      expect(ingredientUpdates[0].data.calibrationCount).toBe(2);
      expect(ingredientUpdates[0].data.netOrderingEnabled).toBe(true);
      expect(lineUpdates[0].data.factorChangeStatus).toBe('CONFIRMED');
      expect(lineUpdates[0].data.appliedConsumptionFactor).toBe(0.4);
    });

    it('rolls back netOrderingEnabled (2->1) and dismisses PENDING_CONFIRM lines when stocktake is rejected', async () => {
      const ingredientUpdates: any[] = [];
      const lineUpdates: any[] = [];
      const lineUpdateManyCalls: any[] = [];

      const prisma: any = {
        inventoryStocktake: {
          findUnique: jest.fn(async () => ({
            id: 'st-rej',
            status: 'SUBMITTED',
            type: 'ROUTINE',
            createdAt: new Date(),
          })),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            inventoryStocktake: {
              updateMany: jest.fn(async () => ({ count: 1 })),
            },
            inventoryLedgerEntry: {
              findMany: jest.fn(async () => []),
              createMany: jest.fn(async () => ({ count: 0 })),
            },
            inventoryStocktakeLine: {
              findMany: jest.fn(async () => [
                {
                  id: 'line-auto',
                  ingredientId: 'ing-pumpkin',
                  previousConsumptionFactor: 1.0,
                },
              ]),
              update: jest.fn(async ({ where, data }: any) => {
                lineUpdates.push({ id: where.id, data });
                return data;
              }),
              updateMany: jest.fn(async (args: any) => {
                lineUpdateManyCalls.push(args);
                return { count: 1 };
              }),
            },
            ingredient: {
              findUnique: jest.fn(async () => ({
                calibrationCount: 2,
                netOrderingEnabled: true,
              })),
              update: jest.fn(async ({ where, data }: any) => {
                ingredientUpdates.push({ id: where.id, data });
                return data;
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      jest
        .spyOn(service as any, 'getStocktakeById')
        .mockResolvedValue({ id: 'st-rej', status: 'REJECTED', lines: [] });

      await service.reviewStocktake(
        'st-rej',
        { approve: false, note: '现场漏称整箱冻肉' },
        'admin-1',
      );

      expect(ingredientUpdates).toHaveLength(1);
      expect(ingredientUpdates[0].data.consumptionFactor).toBe(1);
      expect(ingredientUpdates[0].data.calibrationCount).toBe(1);
      expect(ingredientUpdates[0].data.netOrderingEnabled).toBe(false);
      expect(lineUpdateManyCalls).toHaveLength(1);
      expect(lineUpdateManyCalls[0].where).toEqual({
        stocktakeId: 'st-rej',
        factorChangeStatus: 'PENDING_CONFIRM',
      });
      expect(lineUpdateManyCalls[0].data.factorChangeStatus).toBe('DISMISSED');
    });

    it('rejects confirmStocktakeLineFactor when parent stocktake is REJECTED', async () => {
      const prisma: any = {
        inventoryStocktakeLine: {
          findFirst: jest.fn(async () => ({
            id: 'line-rice',
            stocktakeId: 'st-rej',
            ingredientId: 'ing-rice',
            factorChangeStatus: 'PENDING_CONFIRM',
            suggestedConsumptionFactor: 0.4,
            stocktake: { status: 'REJECTED' },
            ingredient: {
              id: 'ing-rice',
              name: '大米',
              consumptionFactor: 1.0,
              calibrationCount: 1,
              netOrderingEnabled: false,
            },
          })),
        },
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      await expect(
        service.confirmStocktakeLineFactor('st-rej', 'line-rice', {
          action: 'APPLY',
        }),
      ).rejects.toThrow('已驳回或尚未提交');
    });

    it('blocks starting a new stocktake while a SUBMITTED stocktake is still awaiting review', async () => {
      const prisma: any = {
        inventoryStocktake: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce(null) // no DRAFT
            .mockResolvedValueOnce({
              id: 'st-pending',
              createdAt: new Date(),
            }), // has SUBMITTED
        },
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      await expect(
        service.startStocktake({ userId: 'staff-1', type: 'ROUTINE' }),
      ).rejects.toThrow('尚待管理员复核');
    });

    it('skips factor calibration when the latest prior counted stocktake is still SUBMITTED', async () => {
      const updatedLines: any[] = [];
      const ingredientUpdates: any[] = [];
      const prevTime = new Date('2026-12-10T08:00:00Z');
      const countTime = new Date('2026-12-20T08:00:00Z');

      const prisma: any = {
        inventoryStocktake: {
          findUnique: jest.fn(async () => ({
            id: 'st-3',
            status: 'DRAFT',
            createdBy: 'admin-1',
            type: 'ROUTINE',
          })),
        },
        inventoryStocktakeLine: {
          findMany: jest.fn(async () => [
            {
              id: 'line-pumpkin',
              stocktakeId: 'st-3',
              ingredientId: 'ing-pumpkin',
              procurementSkuId: null,
              expectedQuantityG: 1000,
              countedQuantityG: 980,
              countedAt: countTime,
              ingredient: {
                type: 'FOOD',
                baseUnit: 'G',
                inventoryTracked: true,
                consumptionFactor: 1.0,
                calibrationCount: 1,
                netOrderingEnabled: false,
              },
            },
          ]),
        },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            inventoryStocktake: {
              updateMany: jest.fn(async () => ({ count: 1 })),
            },
            inventoryStocktakeLine: {
              update: jest.fn(async ({ where, data }: any) => {
                updatedLines.push({ id: where.id, data });
                return data;
              }),
              findFirst: jest.fn(async () => ({
                id: 'line-prev-submitted',
                countedAt: prevTime,
                stocktake: {
                  status: 'SUBMITTED',
                  appliedAt: null,
                  createdAt: prevTime,
                },
              })),
            },
            inventoryLedgerEntry: {
              createMany: jest.fn(async () => ({ count: 1 })),
              findMany: jest.fn(async () => []),
            },
            packagingUnit: {
              findMany: jest.fn(async () => []),
            },
            ingredient: {
              update: jest.fn(async (args: any) => {
                ingredientUpdates.push(args);
                return args;
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      jest
        .spyOn(service as any, 'getStocktakeById')
        .mockResolvedValue({ id: 'st-3', lines: [] });

      await service.submitStocktake('st-3', 'admin-1');

      expect(ingredientUpdates).toHaveLength(0);
      expect(
        updatedLines.some(
          (item) => item.data.factorChangeStatus === 'SKIPPED_INVALID',
        ),
      ).toBe(true);
    });
  });

  describe('PurchasingService unified stock deduction (Option A) & factor calibration', () => {
    it('does not double-count manual yieldRate once calibrated: uses purchaseAmount * factor instead of amount * factor', () => {
      const purchasingService = new PurchasingService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const detail = {
        ingredientId: 'ing-pumpkin',
        type: 'FOOD',
        amount: 1.338, // 含手填出成率 0.80: (1.0 / 0.80) * 1.07 = 1.3375
        purchaseAmount: 1.07, // 不含手填出成率: 1.0 * 1.07 = 1.07
      };

      // 未校准且系数为 1.00 时，沿用老口径 detail.amount
      const beforeCalib = (
        purchasingService as any
      ).resolveCalibratedPurchaseQuantity(detail, 'FOOD', {
        inventoryTracked: true,
        consumptionFactor: 1.0,
        calibrationCount: 0,
      });
      expect(beforeCalib).toBeCloseTo(1.338, 3);

      // 校准出实耗系数 1.25 后，改用 purchaseAmount * 1.25（绝不再除一次手填出成率！）
      const afterCalib = (
        purchasingService as any
      ).resolveCalibratedPurchaseQuantity(detail, 'FOOD', {
        inventoryTracked: true,
        consumptionFactor: 1.25,
        calibrationCount: 1,
      });
      expect(afterCalib).toBeCloseTo(1.338, 3); // 1.07 * 1.25 = 1.3375 => 1.338（而非 1.338 * 1.25 = 1.673）
    });

    it('recalculates gross/deducted/shortage in sync when removing orders from a purchase list', async () => {
      const savedLists: any[] = [];
      const deletedItemIds: any[] = [];
      const purchaseList: any = {
        id: 'pl-1',
        status: 'PENDING',
        targetDate: new Date('2026-12-22T00:00:00Z'),
        sourceOrderIds: ['order-1', 'order-2'],
        itemCount: 1,
        totalEstimatedCost: 48,
        items: [
          {
            id: 'item-pumpkin',
            ingredientId: 'ing-pumpkin',
            ingredientName: '南瓜',
            procurementSkuId: undefined,
            quantityNeeded: 1.9,
            grossQuantityNeeded: 2.4,
            stockDeductedQuantity: 0.5,
            purchaseShortageQuantity: 1.9,
            estimatedCost: 38,
          },
        ],
      };

      const orderRepo: any = {
        findById: jest.fn(async (id: string) => ({
          id,
          status: 'PURCHASING',
          items: [],
          transitionTo: jest.fn(),
        })),
        save: jest.fn(async (o: any) => o),
      };
      const purchaseListRepo: any = {
        findById: jest.fn(async () => purchaseList),
        save: jest.fn(async (pl: any) => {
          savedLists.push(pl);
          return pl;
        }),
      };
      const inventoryService: any = {
        releaseAllocationsForPurchaseList: jest.fn(async () => undefined),
        createAllocationForOrderDemand: jest.fn(async () => ({ id: 'alloc-2' })),
      };
      const prisma: any = {
        purchaseItem: {
          deleteMany: jest.fn(async (args: any) => {
            deletedItemIds.push(args);
            return { count: 0 };
          }),
        },
      };

      const purchasingService = new PurchasingService(
        orderRepo,
        {} as any,
        {} as any,
        {} as any,
        inventoryService,
        {} as any,
        purchaseListRepo,
        {} as any,
        {} as any,
        prisma,
      );
      jest
        .spyOn(purchasingService as any, 'calculatePurchaseRequirementsFromOrders')
        .mockResolvedValue([
          {
            ingredientId: 'ing-pumpkin',
            ingredientName: '南瓜',
            type: 'FOOD',
            quantityNeeded: 0.7,
            grossQuantityNeeded: 1.2,
            stockDeductedQuantity: 0.5,
            purchaseShortageQuantity: 0.7,
            onHandQuantity: 0.5,
            allocatedQuantity: 0,
            availableQuantity: 0.5,
            usesInventory: true,
            quantityUnit: 'kg',
            estimatedCost: 14,
          },
        ]);

      const res = await purchasingService.removeOrdersFromPurchaseList(
        'pl-1',
        ['order-1'],
        'admin-1',
      );

      expect(res.affectedItems).toHaveLength(1);
      expect(res.affectedItems[0].oldQuantity).toBeCloseTo(1.9, 3);
      expect(res.affectedItems[0].newQuantity).toBeCloseTo(0.7, 3);
      expect(purchaseList.items[0].id).toBe('item-pumpkin');
      expect(purchaseList.items[0].grossQuantityNeeded).toBeCloseTo(1.2, 3);
      expect(purchaseList.items[0].stockDeductedQuantity).toBeCloseTo(0.5, 3);
      expect(purchaseList.items[0].purchaseShortageQuantity).toBeCloseTo(0.7, 3);
      expect(purchaseList.items[0].quantityNeeded).toBeCloseTo(0.7, 3);
      expect(purchaseList.items[0].estimatedCost).toBeCloseTo(14, 2);
      expect(savedLists).toHaveLength(1);
      expect(deletedItemIds).toHaveLength(0);
    });

    it('deducts ONLY physical available stock (NOT undelivered replenishment in-transit) for tracked ingredients and skips inventoryTracked=false', async () => {
      const inventoryService: any = {
        getAvailabilityByIngredientIds: jest.fn(async () =>
          new Map([
            [
              'ing-tracked-daily',
              {
                ingredientId: 'ing-tracked-daily',
                onHandQuantityG: 500,
                allocatedQuantityG: 0,
                availableQuantityG: 500,
                inTransitQuantityG: 100,
              },
            ],
          ]),
        ),
      };

      const purchasingService = new PurchasingService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        inventoryService,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const ingredientLookup = new Map<string, any>([
        [
          'ing-tracked-daily',
          {
            id: 'ing-tracked-daily',
            name: '南瓜',
            baseUnit: 'G',
            inventoryTracked: true,
            procurementStrategy: IngredientProcurementStrategy.DAILY_PURCHASE,
            consumptionFactor: 1.0,
            calibrationCount: 0,
            netOrderingEnabled: false,
          },
        ],
        [
          'ing-untracked',
          {
            id: 'ing-untracked',
            name: '饮用水',
            baseUnit: 'ML',
            inventoryTracked: false,
            procurementStrategy: IngredientProcurementStrategy.DAILY_PURCHASE,
            consumptionFactor: 1.0,
            calibrationCount: 0,
            netOrderingEnabled: false,
          },
        ],
      ]);

      const result = await (purchasingService as any).applyInventoryAvailability(
        [
          {
            ingredientId: 'ing-tracked-daily',
            ingredientName: '南瓜',
            type: 'FOOD',
            quantityNeeded: 1000,
            quantityUnit: 'G',
            estimatedCost: 10,
          },
          {
            ingredientId: 'ing-untracked',
            ingredientName: '饮用水',
            type: 'FOOD',
            quantityNeeded: 500,
            quantityUnit: 'ML',
            estimatedCost: 1,
          },
        ],
        ingredientLookup,
      );

      // 需要入库的原料只扣厨房现货可用库存（500g），不把未到货的补货在途（100g）当现货抵扣 → 仍需买 500g
      expect(result[0].usesInventory).toBe(true);
      expect(result[0].stockDeductedQuantity).toBe(500);
      expect(result[0].inTransitQuantity).toBe(0);
      expect(result[0].inTransitDeductedBaseQuantity).toBe(0);
      expect(result[0].quantityNeeded).toBe(500);

      // 无需入库的原料不扣库存
      expect(result[1].usesInventory).toBe(false);
      expect(result[1].stockDeductedQuantity).toBe(0);
      expect(result[1].quantityNeeded).toBe(500);
    });
  });

  describe('KitchenService consumption-factor & ML liquid deduction snapshot', () => {
    it('converts ML liquid food ingredients from grams to mL using density and scales by consumptionFactor', async () => {
      const inventoryService: any = {
        getDeductionMetaMap: jest.fn(
          async () =>
            new Map([
              [
                'ing-pumpkin',
                { consumptionFactor: 1.2, baseUnit: 'G', densityGPerMl: null },
              ],
              [
                'ing-rice',
                { consumptionFactor: 0.4, baseUnit: 'G', densityGPerMl: null },
              ],
              [
                'ing-flax-oil',
                { consumptionFactor: 1.0, baseUnit: 'ML', densityGPerMl: 0.93 },
              ],
            ]),
        ),
      };
      const globalConfigService: any = {
        getGlobalConfig: jest.fn(async () => ({
          supplementLossRate: 0.05,
        })),
      };

      const kitchenService = new StaffProductionService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        inventoryService,
        globalConfigService,
      );

      const unit: any = {
        id: 'unit-1',
        totalProductionG: 1000,
        recipeSnapshot: {
          production_loss_rate: 1.0,
          items: [
            {
              ingredient_id: 'ing-pumpkin',
              name: '南瓜',
              ingredient_type: 'FOOD',
              ratio: 50,
            },
            {
              ingredient_id: 'ing-rice',
              name: '大米',
              ingredient_type: 'FOOD',
              ratio: 40.7,
            },
            {
              ingredient_id: 'ing-flax-oil',
              name: '亚麻籽油',
              ingredient_type: 'FOOD',
              ratio: 9.3, // 93g / 0.93 = 100 mL
            },
          ],
        },
      };

      const built = await (kitchenService as any).buildIngredientsUsageSnapshot(
        unit,
      );
      expect(built.snapshot['ing-pumpkin'].required_g).toBeCloseTo(500, 1);
      expect(built.snapshot['ing-pumpkin'].actual_g).toBeCloseTo(600, 1);
      expect(built.snapshot['ing-pumpkin'].consumption_factor).toBe(1.2);

      expect(built.snapshot['ing-rice'].required_g).toBeCloseTo(407, 1);
      expect(built.snapshot['ing-rice'].actual_g).toBeCloseTo(162.8, 1);
      expect(built.snapshot['ing-rice'].consumption_factor).toBe(0.4);

      // 亚麻籽油 93g 按密度 0.93 折算为 100 mL
      expect(built.snapshot['ing-flax-oil'].required_g).toBeCloseTo(100, 1);
      expect(built.snapshot['ing-flax-oil'].actual_g).toBeCloseTo(100, 1);
    });

    it('accumulates duplicate ingredient_id rows instead of overwriting in StaffProductionService.buildIngredientsUsageSnapshot', async () => {
      const mockInventoryService: any = {
        getDeductionMetaMap: jest.fn().mockResolvedValue(
          new Map([
            [
              'ing-chicken',
              {
                baseUnit: 'G',
                densityGPerMl: null,
                consumptionFactor: 1.1,
              },
            ],
          ]),
        ),
        getConsumptionFactorMap: jest.fn().mockResolvedValue(new Map()),
      };
      const mockGlobalConfigService: any = {
        getGlobalConfig: jest.fn(async () => ({
          supplementLossRate: 0.05,
        })),
      };
      const kitchenService = new StaffProductionService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockInventoryService,
        mockGlobalConfigService,
      );

      // 同一种鸡胸肉因不同切配工艺分两行（40% + 20% = 60%），应累加为 600g × 1.1 = 660g
      const unit: any = {
        id: 'unit-dup-1',
        totalProductionG: 1000,
        recipeSnapshot: {
          production_loss_rate: 1.0,
          items: [
            {
              ingredient_id: 'ing-chicken',
              name: '鸡胸肉（切丁）',
              ingredient_type: 'FOOD',
              ratio: 40,
            },
            {
              ingredient_id: 'ing-chicken',
              name: '鸡胸肉（打泥）',
              ingredient_type: 'FOOD',
              ratio: 20,
            },
          ],
        },
      };

      const built = await (kitchenService as any).buildIngredientsUsageSnapshot(
        unit,
      );
      expect(built.snapshot['ing-chicken'].required_g).toBeCloseTo(600, 3);
      expect(built.snapshot['ing-chicken'].actual_g).toBeCloseTo(660, 3);
      expect(built.snapshot['ing-chicken'].consumption_factor).toBe(1.1);
    });

    it('aligns uncalibrated FOOD deduction factor with Option A (1 / edible_yield_rate) via getDeductionMetaMap', async () => {
      const prisma: any = {
        ingredient: {
          findMany: jest.fn(async () => [
            {
              id: 'ing-chicken',
              type: 'FOOD',
              baseUnit: 'G',
              inventoryTracked: true,
              consumptionFactor: 1.0,
              calibrationCount: 0,
              properties: { edible_yield_rate: 0.9 },
            },
            {
              id: 'ing-mussel',
              type: 'FOOD',
              baseUnit: 'G',
              inventoryTracked: true,
              consumptionFactor: 1.8,
              calibrationCount: 0,
              properties: { edible_yield_rate: 0.75 },
            },
            {
              id: 'ing-banana',
              type: 'FOOD',
              baseUnit: 'G',
              inventoryTracked: false,
              consumptionFactor: 1.0,
              calibrationCount: 0,
              properties: { edible_yield_rate: 0.7 },
            },
            {
              id: 'ing-vit-e',
              type: 'SUPPLEMENT',
              baseUnit: 'PCS',
              inventoryTracked: true,
              consumptionFactor: 1.0,
              calibrationCount: 0,
              properties: { edible_yield_rate: 0.9 },
            },
          ]),
        },
      };

      const invService = new InventoryService({} as any, {} as any, prisma);
      const metaMap = await invService.getDeductionMetaMap([
        'ing-chicken',
        'ing-mussel',
        'ing-banana',
        'ing-vit-e',
      ]);

      // 未校准且系数 1.0 的入库食材鸡胸（出成率 0.90）：生效扣库系数 = 1/0.90 = 1.1111，与采购毛重完全对齐
      expect(metaMap.get('ing-chicken')?.consumptionFactor).toBeCloseTo(
        1.1111,
        4,
      );
      // 已初始化系数 1.80 的青口贝：直接使用 1.80，不叠加老出成率
      expect(metaMap.get('ing-mussel')?.consumptionFactor).toBe(1.8);
      // 无需入库的香蕉：固定 1
      expect(metaMap.get('ing-banana')?.consumptionFactor).toBe(1);
      // 补剂不适用 FOOD 老出成率
      expect(metaMap.get('ing-vit-e')?.consumptionFactor).toBe(1);
    });
  });

  describe('Cross-batch allocation protection', () => {
    it('keeps allocation ACTIVE if another order sharing the same allocation is still IN_PRODUCTION', async () => {
      const updateManyCalls: any[] = [];
      const prisma: any = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            inventoryAllocation: {
              findMany: jest.fn(async () => [
                {
                  id: 'alloc-shared',
                  sourceOrderIds: ['order-A', 'order-B'],
                  lines: [{ quantityG: 500 }],
                },
              ]),
              updateMany: jest.fn(async (args: any) => {
                updateManyCalls.push(args);
                return { count: 0 };
              }),
            },
            order: {
              findMany: jest.fn(async () => [
                { id: 'order-B', status: 'IN_PRODUCTION' },
              ]),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const res = await service.consumeAllocationsForOrderIds(
        ['order-A'],
        'batch-1',
      );

      expect(res.consumedAllocationCount).toBe(0);
      expect(updateManyCalls).toHaveLength(0);
    });

    it('批次仍有未完成账面扣料的锅次（且开关开启）时，暂不释放预占并标记 deferred', async () => {
      const updateManyCalls: any[] = [];
      const prisma: any = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            globalConfig: {
              findFirst: jest.fn(async () => ({
                autoDeductInventoryOnProduction: true,
              })),
            },
            packagingUnit: {
              findMany: jest.fn(async () => [
                {
                  id: 'unit-failed',
                  status: 'COMPLETED',
                  ingredientsUsageSnapshot: { ing1: { actual_g: 100 } },
                },
              ]),
            },
            inventoryAllocation: {
              findMany: jest.fn(async () => [
                {
                  id: 'alloc-1',
                  sourceOrderIds: ['order-A'],
                  lines: [{ quantityG: 500 }],
                },
              ]),
              updateMany: jest.fn(async (args: any) => {
                updateManyCalls.push(args);
                return { count: 1 };
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const res = await service.consumeAllocationsForOrderIds(
        ['order-A'],
        'batch-1',
      );

      expect(res.consumedAllocationCount).toBe(0);
      expect(res.deferredDueToUndeductedUnits).toBe(true);
      expect(res.undeductedUnitCount).toBe(1);
      expect(updateManyCalls).toHaveLength(0);
    });

    it('完工自动扣料开关关闭时，不阻塞释放预占单', async () => {
      const updateManyCalls: any[] = [];
      const prisma: any = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            globalConfig: {
              findFirst: jest.fn(async () => ({
                autoDeductInventoryOnProduction: false,
              })),
            },
            packagingUnit: {
              findMany: jest.fn(async () => [
                {
                  id: 'unit-off',
                  status: 'COMPLETED',
                  ingredientsUsageSnapshot: { ing1: { actual_g: 100 } },
                },
              ]),
            },
            inventoryAllocation: {
              findMany: jest.fn(async () => [
                {
                  id: 'alloc-1',
                  sourceOrderIds: ['order-A'],
                  lines: [{ quantityG: 500 }],
                },
              ]),
              updateMany: jest.fn(async (args: any) => {
                updateManyCalls.push(args);
                return { count: 1 };
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const res = await service.consumeAllocationsForOrderIds(
        ['order-A'],
        'batch-1',
      );

      expect(res.consumedAllocationCount).toBe(1);
      expect(res.deferredDueToUndeductedUnits).toBeUndefined();
      expect(updateManyCalls).toHaveLength(1);
    });

    it('全部锅次补扣完成后，再次调用可正常释放此前暂缓的预占单', async () => {
      const updateManyCalls: any[] = [];
      const prisma: any = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            globalConfig: {
              findFirst: jest.fn(async () => ({
                autoDeductInventoryOnProduction: true,
              })),
            },
            packagingUnit: {
              findMany: jest.fn(async () => []),
            },
            inventoryAllocation: {
              findMany: jest.fn(async () => [
                {
                  id: 'alloc-1',
                  sourceOrderIds: ['order-A'],
                  lines: [{ quantityG: 500 }],
                },
              ]),
              updateMany: jest.fn(async (args: any) => {
                updateManyCalls.push(args);
                return { count: 1 };
              }),
            },
          }),
        ),
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const res = await service.consumeAllocationsForOrderIds(
        ['order-A'],
        'batch-1',
      );

      expect(res.consumedAllocationCount).toBe(1);
      expect(res.totalConsumedQuantityG).toBe(500);
      expect(updateManyCalls).toHaveLength(1);
    });
  });

  describe('盘点实耗系数校准纳入补剂商城分装消耗（方案 A：商城 1:1 扣料，盘点仅校准鲜食系数）', () => {
    it('双渠道共用补剂且零盘差时，保持已校准的鲜食实耗系数不变（零漂移）', async () => {
      const stocktakeLineUpdates: any[] = [];
      const ingredientUpdates: any[] = [];
      const prevTime = new Date('2026-12-01T00:00:00.000Z');
      const now = new Date('2026-12-24T00:00:00.000Z');

      const tx: any = {
        inventoryStocktakeLine: {
          findFirst: jest.fn(async () => ({
            countedAt: prevTime,
            stocktake: { status: 'APPLIED', appliedAt: prevTime, createdAt: prevTime },
          })),
          update: jest.fn(async (args: any) => {
            stocktakeLineUpdates.push(args);
            return args;
          }),
        },
        inventoryLedgerEntry: {
          findMany: jest.fn(async () => [
            // 鲜食理论 100g，按 f=1.15 扣减 115g；补剂商城 1:1 扣减 200g
            { sourceType: 'KITCHEN_TASK', sourceId: 'unit-1', deltaG: -115 },
            {
              sourceType: 'SUPPLEMENT_PACK_CONSUMPTION',
              sourceId: 'sp-order-1',
              deltaG: -200,
            },
          ]),
        },
        packagingUnit: {
          findMany: jest.fn(async () => [
            {
              id: 'unit-1',
              ingredientsUsageSnapshot: {
                'supp-ca': { required_g: 100, actual_g: 115 },
              },
            },
          ]),
        },
        ingredient: {
          update: jest.fn(async (args: any) => {
            ingredientUpdates.push(args);
            return args;
          }),
        },
      };

      const service = new InventoryService({} as any, {} as any, {} as any);
      await (service as any).calibrateConsumptionFactorsInTx(tx, {
        stocktakeId: 'st-zero-diff',
        now,
        items: [
          {
            lineId: 'line-zero',
            ingredientId: 'supp-ca',
            deltaG: 0, // 零盘差
            countedAt: now,
            ingredient: {
              id: 'supp-ca',
              type: 'SUPPLEMENT',
              baseUnit: 'G',
              inventoryTracked: true,
              consumptionFactor: 1.15,
              calibrationCount: 2,
              netOrderingEnabled: true,
              properties: {},
            },
          },
        ],
      });

      const data = stocktakeLineUpdates[0].data;
      expect(data.periodRecipeUsageG).toBe(100);
      expect(data.periodDeductedG).toBe(115);
      expect(data.periodActualUsageG).toBe(115);
      expect(data.observedConsumptionFactor).toBeCloseTo(1.15, 4);
      expect(data.appliedConsumptionFactor).toBeCloseTo(1.15, 3);
      expect(ingredientUpdates).toHaveLength(1);
      expect(ingredientUpdates[0].data.consumptionFactor).toBeCloseTo(1.15, 3);
    });

    it('双渠道共用补剂发生盘亏时，按账面扣减占比把盘差分摊给鲜食渠道，不把商城损耗全摊给鲜食', async () => {
      const stocktakeLineUpdates: any[] = [];
      const ingredientUpdates: any[] = [];
      const prevTime = new Date('2026-12-01T00:00:00.000Z');
      const now = new Date('2026-12-24T00:00:00.000Z');

      const tx: any = {
        inventoryStocktakeLine: {
          findFirst: jest.fn(async () => ({
            countedAt: prevTime,
            stocktake: { status: 'APPLIED', appliedAt: prevTime, createdAt: prevTime },
          })),
          update: jest.fn(async (args: any) => {
            stocktakeLineUpdates.push(args);
            return args;
          }),
        },
        inventoryLedgerEntry: {
          findMany: jest.fn(async () => [
            { sourceType: 'KITCHEN_TASK', sourceId: 'unit-1', deltaG: -100 },
            {
              sourceType: 'SUPPLEMENT_PACK_CONSUMPTION',
              sourceId: 'sp-order-1',
              deltaG: -200,
            },
          ]),
        },
        packagingUnit: {
          findMany: jest.fn(async () => [
            {
              id: 'unit-1',
              ingredientsUsageSnapshot: {
                'supp-ca': { required_g: 100, actual_g: 100 },
              },
            },
          ]),
        },
        ingredient: {
          update: jest.fn(async (args: any) => {
            ingredientUpdates.push(args);
            return args;
          }),
        },
      };

      const service = new InventoryService({} as any, {} as any, {} as any);
      await (service as any).calibrateConsumptionFactorsInTx(tx, {
        stocktakeId: 'st-2',
        now,
        items: [
          {
            lineId: 'line-1',
            ingredientId: 'supp-ca',
            deltaG: -6, // 总盘亏 6g，鲜食占 100/(100+200)=1/3 → 分摊盘亏 -2g → 鲜食实耗 102g → 1.02
            countedAt: now,
            ingredient: {
              id: 'supp-ca',
              type: 'SUPPLEMENT',
              baseUnit: 'G',
              inventoryTracked: true,
              consumptionFactor: 1,
              calibrationCount: 0,
              netOrderingEnabled: false,
              properties: {},
            },
          },
        ],
      });

      expect(tx.inventoryLedgerEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            ingredientId: 'supp-ca',
            sourceType: {
              in: ['KITCHEN_TASK', 'SUPPLEMENT_PACK_CONSUMPTION'],
            },
          }),
        }),
      );
      expect(stocktakeLineUpdates).toHaveLength(1);
      const data = stocktakeLineUpdates[0].data;
      expect(data.periodDeductedG).toBe(100);
      expect(data.periodRecipeUsageG).toBe(100);
      expect(data.periodActualUsageG).toBe(102);
      expect(data.observedConsumptionFactor).toBeCloseTo(1.02, 4);
      expect(data.factorChangeNote).toContain('补剂商城分装消耗');
      expect(ingredientUpdates).toHaveLength(1);
    });

    it('仅发生补剂商城分装（0 条 KITCHEN_TASK）时跳过自动校准，不洗掉也不污染鲜食实耗系数', async () => {
      const stocktakeLineUpdates: any[] = [];
      const ingredientUpdates: any[] = [];
      const prevTime = new Date('2026-12-01T00:00:00.000Z');
      const now = new Date('2026-12-24T00:00:00.000Z');

      const tx: any = {
        inventoryStocktakeLine: {
          findFirst: jest.fn(async () => ({
            countedAt: prevTime,
            stocktake: { status: 'APPLIED', appliedAt: prevTime, createdAt: prevTime },
          })),
          update: jest.fn(async (args: any) => {
            stocktakeLineUpdates.push(args);
            return args;
          }),
        },
        inventoryLedgerEntry: {
          findMany: jest.fn(async () => [
            {
              sourceType: 'SUPPLEMENT_PACK_CONSUMPTION',
              sourceId: 'sp-order-2',
              deltaG: -200,
            },
          ]),
        },
        packagingUnit: {
          findMany: jest.fn(async () => []),
        },
        ingredient: {
          update: jest.fn(async (args: any) => {
            ingredientUpdates.push(args);
            return args;
          }),
        },
      };

      const service = new InventoryService({} as any, {} as any, {} as any);
      await (service as any).calibrateConsumptionFactorsInTx(tx, {
        stocktakeId: 'st-3',
        now,
        items: [
          {
            lineId: 'line-2',
            ingredientId: 'supp-ca',
            deltaG: -20, // 即使商城分装盘亏 20g，也不能写进鲜食实耗系数或递增校准次数
            countedAt: now,
            ingredient: {
              id: 'supp-ca',
              type: 'SUPPLEMENT',
              baseUnit: 'G',
              inventoryTracked: true,
              consumptionFactor: 1.15,
              calibrationCount: 1,
              netOrderingEnabled: false,
              properties: {},
            },
          },
        ],
      });

      expect(tx.packagingUnit.findMany).not.toHaveBeenCalled();
      expect(stocktakeLineUpdates[0].data.factorChangeStatus).toBe(
        'SKIPPED_LOW_USAGE',
      );
      expect(stocktakeLineUpdates[0].data.appliedConsumptionFactor).toBeNull();
      expect(stocktakeLineUpdates[0].data.factorChangeNote).toContain(
        '仅补剂商城分装消耗',
      );
      expect(ingredientUpdates).toHaveLength(0);
    });

    it('getAvailabilityByIngredientIds 传入 tx 时全部三个查询均走 tx，避免连接池死锁', async () => {
      const tx: any = {
        inventoryLedgerEntry: {
          groupBy: jest.fn(async () => [
            { ingredientId: 'ing-1', _sum: { deltaG: 500 } },
          ]),
        },
        inventoryAllocationLine: {
          groupBy: jest.fn(async () => [
            { ingredientId: 'ing-1', _sum: { quantityG: 120 } },
          ]),
        },
        purchaseRecord: {
          findMany: jest.fn(async () => [
            { ingredientId: 'ing-1', actualBaseQuantity: 80 },
          ]),
        },
      };
      const prisma: any = {
        inventoryAllocationLine: { groupBy: jest.fn() },
        purchaseRecord: { findMany: jest.fn() },
      };

      const service = new InventoryService({} as any, {} as any, prisma);
      const result = await service.getAvailabilityByIngredientIds(
        ['ing-1'],
        undefined,
        undefined,
        tx,
      );

      expect(result.get('ing-1')).toEqual({
        ingredientId: 'ing-1',
        onHandQuantityG: 500,
        allocatedQuantityG: 120,
        availableQuantityG: 380,
        inTransitQuantityG: 80,
      });
      expect(tx.inventoryLedgerEntry.groupBy).toHaveBeenCalledTimes(1);
      expect(tx.inventoryAllocationLine.groupBy).toHaveBeenCalledTimes(1);
      expect(tx.purchaseRecord.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.inventoryAllocationLine.groupBy).not.toHaveBeenCalled();
      expect(prisma.purchaseRecord.findMany).not.toHaveBeenCalled();
    });
  });
});
