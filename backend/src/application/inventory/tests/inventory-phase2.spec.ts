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
  });

  describe('PurchasingService per-ingredient net ordering & factor scaling', () => {
    it('deducts inventory for calibrated ingredient with netOrderingEnabled=true while keeping uncalibrated ingredient gross', async () => {
      const prisma: any = {
        globalConfig: {
          findUnique: jest.fn(async () => ({
            dailyNetOrderingEnabled: false,
            inventoryNetShadowEnabled: false,
          })),
        },
      };
      const inventoryService: any = {
        getAvailabilityByIngredientIds: jest.fn(async () =>
          new Map([
            [
              'ing-calibrated',
              {
                ingredientId: 'ing-calibrated',
                onHandQuantityG: 500,
                allocatedQuantityG: 0,
                availableQuantityG: 500,
                inTransitQuantityG: 0,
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
        prisma,
      );

      const ingredientLookup = new Map<string, any>([
        [
          'ing-calibrated',
          {
            id: 'ing-calibrated',
            name: '南瓜',
            baseUnit: 'G',
            inventoryTracked: true,
            procurementStrategy: IngredientProcurementStrategy.DAILY_PURCHASE,
            consumptionFactor: 1.2,
            calibrationCount: 2,
            netOrderingEnabled: true,
          },
        ],
        [
          'ing-uncalibrated',
          {
            id: 'ing-uncalibrated',
            name: '胡萝卜',
            baseUnit: 'G',
            inventoryTracked: true,
            procurementStrategy: IngredientProcurementStrategy.DAILY_PURCHASE,
            consumptionFactor: 1.0,
            calibrationCount: 0,
            netOrderingEnabled: false,
          },
        ],
      ]);

      // 验证毛需求乘实耗系数
      const scaledPumpkin = (
        purchasingService as any
      ).applyConsumptionFactorToPurchaseQuantity(
        1000,
        ingredientLookup.get('ing-calibrated'),
      );
      expect(scaledPumpkin).toBe(1200);

      // 验证逐原料净额下单：南瓜已校准扣掉 500g 剩 700g；胡萝卜未校准维持全量 800g
      const result = await (purchasingService as any).applyInventoryAvailability(
        [
          {
            ingredientId: 'ing-calibrated',
            ingredientName: '南瓜',
            type: 'FOOD',
            quantityNeeded: 1200,
            quantityUnit: 'G',
            estimatedCost: 12,
          },
          {
            ingredientId: 'ing-uncalibrated',
            ingredientName: '胡萝卜',
            type: 'FOOD',
            quantityNeeded: 800,
            quantityUnit: 'G',
            estimatedCost: 8,
          },
        ],
        ingredientLookup,
      );

      expect(result[0].usesInventory).toBe(true);
      expect(result[0].stockDeductedQuantity).toBe(500);
      expect(result[0].quantityNeeded).toBe(700);

      expect(result[1].usesInventory).toBe(false);
      expect(result[1].stockDeductedQuantity).toBe(0);
      expect(result[1].quantityNeeded).toBe(800);
    });
  });

  describe('KitchenService consumption-factor deduction snapshot', () => {
    it('keeps required_g as standard recipe weight while scaling actual_g by consumptionFactor', async () => {
      const inventoryService: any = {
        getConsumptionFactorMap: jest.fn(
          async () => new Map([['ing-pumpkin', 1.2], ['ing-rice', 0.4]]),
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
              ratio: 60,
            },
            {
              ingredient_id: 'ing-rice',
              name: '大米',
              ingredient_type: 'FOOD',
              ratio: 40,
            },
          ],
        },
      };

      const built = await (kitchenService as any).buildIngredientsUsageSnapshot(
        unit,
      );
      expect(built.snapshot['ing-pumpkin'].required_g).toBeCloseTo(600, 1);
      expect(built.snapshot['ing-pumpkin'].actual_g).toBeCloseTo(720, 1);
      expect(built.snapshot['ing-pumpkin'].consumption_factor).toBe(1.2);

      expect(built.snapshot['ing-rice'].required_g).toBeCloseTo(400, 1);
      expect(built.snapshot['ing-rice'].actual_g).toBeCloseTo(160, 1);
      expect(built.snapshot['ing-rice'].consumption_factor).toBe(0.4);
    });
  });
});
