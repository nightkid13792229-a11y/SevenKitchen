import { InventoryService } from '../inventory.service';
import {
  InventoryAdjustmentCategory,
  InventoryAdjustmentMode,
  InventoryAdjustmentReviewStatus,
  InventorySourceType,
} from '../../../domain/inventory/enums';
import { PackagingUnitStatus } from '../../../domain/production/enums';

function createMockHarness() {
  const tx = {
    ingredient: {
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    inventoryLedgerEntry: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 0 } }),
      create: jest.fn().mockResolvedValue({}),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    inventoryAdjustment: {
      create: jest.fn().mockResolvedValue({}),
    },
    inventoryStocktake: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    inventoryStocktakeLine: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    inventoryStocktakePortion: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    purchaseRecord: {
      update: jest.fn().mockResolvedValue({}),
    },
  };

  const prisma: any = {
    ingredient: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
    },
    inventoryLedgerEntry: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 0 } }),
      create: jest.fn().mockResolvedValue({}),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    inventoryStocktake: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    inventoryStocktakeLine: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    inventoryStocktakePortion: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    procurementSku: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };

  const inventoryRepo: any = {
    existsBySourceAndIngredient: jest.fn().mockResolvedValue(false),
    recordEntries: jest.fn().mockResolvedValue(undefined),
  };

  const productionRepo: any = {
    findPackagingUnitById: jest.fn(),
  };

  const service = new InventoryService(inventoryRepo, productionRepo, prisma);
  return { service, prisma, tx, inventoryRepo, productionRepo };
}

describe('InventoryService - non-stocked ingredients & merged food stocktake', () => {
  describe('toggleIngredientInventoryTracked', () => {
    it('auto-zeros positive residual stock and clears draft counts when marking as non-stocked', async () => {
      const { service, prisma, tx } = createMockHarness();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'ing-spinach',
        name: '菠菜',
        type: 'FOOD',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        inventoryTracked: true,
      });
      tx.inventoryLedgerEntry.aggregate.mockResolvedValue({
        _sum: { deltaG: 320 },
      });
      tx.inventoryStocktakeLine.findMany.mockResolvedValue([
        { id: 'draft-line-1' },
      ]);

      const res = await service.toggleIngredientInventoryTracked(
        'ing-spinach',
        { tracked: false },
        'admin-1',
      );

      expect(res).toEqual({
        updated: true,
        ingredientId: 'ing-spinach',
        inventoryTracked: false,
        clearedStockG: 320,
        stockUnitLabel: 'g',
      });
      expect(tx.ingredient.update).toHaveBeenCalledWith({
        where: { id: 'ing-spinach' },
        data: {
          inventoryTracked: false,
          safetyStock: null,
          reorderPoint: null,
          targetStock: null,
        },
      });
      expect(tx.inventoryAdjustment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          ingredientId: 'ing-spinach',
          adjustmentMode: InventoryAdjustmentMode.SET,
          quantityBeforeG: 320,
          quantityAfterG: 0,
          deltaG: -320,
          category: InventoryAdjustmentCategory.OTHER,
          reviewStatus: InventoryAdjustmentReviewStatus.NONE,
          createdBy: 'admin-1',
        }),
      });
      expect(tx.inventoryLedgerEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          ingredientId: 'ing-spinach',
          deltaG: -320,
          sourceType: InventorySourceType.MANUAL_ADJUSTMENT,
        }),
      });
      expect(tx.inventoryStocktakePortion.updateMany).toHaveBeenCalledWith({
        where: { lineId: { in: ['draft-line-1'] } },
        data: { countedQuantityG: null, countedAt: null, confirmedAt: null },
      });
      expect(tx.inventoryStocktakeLine.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['draft-line-1'] } },
        data: {
          countedQuantityG: null,
          deltaG: null,
          countedAt: null,
          confirmedAt: null,
        },
      });
    });

    it('restores inventoryTracked=true without creating ledger entries', async () => {
      const { service, prisma, tx } = createMockHarness();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'ing-spinach',
        name: '菠菜',
        type: 'FOOD',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        inventoryTracked: false,
      });

      const res = await service.toggleIngredientInventoryTracked(
        'ing-spinach',
        { tracked: true },
        'admin-1',
      );

      expect(res.inventoryTracked).toBe(true);
      expect(res.clearedStockG).toBe(0);
      expect(tx.inventoryAdjustment.create).not.toHaveBeenCalled();
      expect(tx.inventoryLedgerEntry.create).not.toHaveBeenCalled();
    });
  });

  describe('updateIngredientSafetyStock', () => {
    it('updates safetyStock (including 0) and clears legacy thresholds for tracked ingredients', async () => {
      const { service, prisma } = createMockHarness();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'ing-beef',
        name: '牛肉',
        type: 'FOOD',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        inventoryTracked: true,
      });
      prisma.ingredient.update = jest.fn().mockResolvedValue({});

      const res = await service.updateIngredientSafetyStock('ing-beef', {
        safetyStock: 500,
      });

      expect(res).toEqual({
        updated: true,
        ingredientId: 'ing-beef',
        safetyStock: 500,
        stockUnitLabel: 'g',
      });
      expect(prisma.ingredient.update).toHaveBeenCalledWith({
        where: { id: 'ing-beef' },
        data: {
          safetyStock: 500,
          reorderPoint: null,
          targetStock: null,
        },
      });

      const zeroRes = await service.updateIngredientSafetyStock('ing-beef', {
        safetyStock: 0,
      });
      expect(zeroRes.safetyStock).toBe(0);
    });

    it('rejects editing safetyStock on non-stocked ingredients or negative numbers', async () => {
      const { service, prisma } = createMockHarness();
      prisma.ingredient.findUnique.mockResolvedValueOnce({
        id: 'ing-spinach',
        name: '菠菜',
        type: 'FOOD',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        inventoryTracked: false,
      });

      await expect(
        service.updateIngredientSafetyStock('ing-spinach', { safetyStock: 100 }),
      ).rejects.toThrow('无需入库');

      prisma.ingredient.findUnique.mockResolvedValueOnce({
        id: 'ing-beef',
        name: '牛肉',
        type: 'FOOD',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        inventoryTracked: true,
      });

      await expect(
        service.updateIngredientSafetyStock('ing-beef', { safetyStock: -5 }),
      ).rejects.toThrow('大于或等于 0');
    });
  });

  describe('inbound & deduction skipping for non-stocked ingredients', () => {
    it('skips non-stocked ingredients on inboundFromPurchaseRecords', async () => {
      const { service, tx } = createMockHarness();
      tx.ingredient.findMany.mockResolvedValue([
        { id: 'ing-spinach', inventoryTracked: false },
      ]);
      tx.inventoryLedgerEntry.createMany.mockResolvedValue({ count: 1 });

      const result = await service.inboundFromPurchaseRecords([
        {
          id: 'pr-1',
          ingredientId: 'ing-spinach',
          actualBaseQuantity: 500,
          inboundVersion: 0,
        },
        {
          id: 'pr-2',
          ingredientId: 'ing-beef',
          actualBaseQuantity: 1000,
          inboundVersion: 0,
        },
      ]);

      expect(result).toEqual({ createdCount: 1, skippedCount: 1 });
      const createdRows = tx.inventoryLedgerEntry.createMany.mock.calls[0][0].data;
      expect(createdRows).toHaveLength(1);
      expect(createdRows[0].ingredientId).toBe('ing-beef');
    });

    it('skips non-stocked ingredients on deductFromKitchenTask', async () => {
      const { service, prisma, inventoryRepo, productionRepo } =
        createMockHarness();
      productionRepo.findPackagingUnitById.mockResolvedValue({
        id: 'unit-1',
        status: PackagingUnitStatus.COMPLETED,
        ingredientsUsageSnapshot: {
          'ing-spinach': { actual_g: 150 },
          'ing-beef': { actual_g: 500 },
        },
      });
      prisma.ingredient.findMany.mockResolvedValue([
        { id: 'ing-spinach', inventoryTracked: false },
      ]);

      await service.deductFromKitchenTask('unit-1');

      expect(inventoryRepo.recordEntries).toHaveBeenCalledTimes(1);
      const entries = inventoryRepo.recordEntries.mock.calls[0][0];
      expect(entries).toHaveLength(1);
      expect(entries[0].ingredientId).toBe('ing-beef');
      expect(entries[0].deltaG).toBe(-500);
    });
  });

  describe('legacy multi-channel FOOD draft normalization', () => {
    it('collapses uncounted channel-split FOOD portions into one clean portion and preserves counted ones', async () => {
      const { service, prisma, tx } = createMockHarness();
      prisma.inventoryStocktake.findFirst.mockResolvedValue({
        id: 'draft-1',
        createdBy: 'u-1',
      });
      prisma.inventoryStocktakeLine.findMany.mockResolvedValue([
        {
          id: 'line-uncounted',
          portions: [
            { id: 'p-a', procurementSkuId: 'sku-sam', countedQuantityG: null },
            { id: 'p-b', procurementSkuId: 'sku-hema', countedQuantityG: null },
          ],
        },
        {
          id: 'line-counted',
          portions: [
            { id: 'p-c', procurementSkuId: 'sku-sam', countedQuantityG: 400 },
            { id: 'p-d', procurementSkuId: 'sku-hema', countedQuantityG: null },
          ],
        },
      ]);
      jest.spyOn(service as any, 'getStocktakeById').mockResolvedValue({
        id: 'draft-1',
        type: 'ROUTINE',
        status: 'DRAFT',
        note: null,
        createdBy: 'u-1',
        createdAt: '2026-12-20T00:00:00.000Z',
        lineCount: 2,
        lines: [],
      });

      await service.getDraftStocktake('u-1');

      expect(tx.inventoryStocktakePortion.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['p-a'] } },
        data: { procurementSkuId: null },
      });
      expect(tx.inventoryStocktakePortion.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['p-b'] } },
      });
      expect(tx.inventoryStocktakePortion.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['p-c'] } },
        data: { procurementSkuId: null },
      });
      expect(tx.inventoryStocktakePortion.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['p-d'] } },
      });
    });
  });

  describe('previewStocktake & submitStocktake exclude non-stocked lines', () => {
    it('does not count non-stocked ingredients as skipped in previewStocktake', async () => {
      const { service, prisma } = createMockHarness();
      prisma.inventoryStocktake.findUnique.mockResolvedValue({
        id: 'st-1',
        status: 'DRAFT',
        createdBy: 'u-1',
        type: 'ROUTINE',
      });
      prisma.inventoryStocktakeLine.findMany.mockResolvedValue([
        {
          id: 'l1',
          ingredientId: 'ing-beef',
          expectedQuantityG: 1000,
          countedQuantityG: 1000,
          ingredient: {
            id: 'ing-beef',
            name: '牛里脊',
            type: 'FOOD',
            baseUnit: 'G',
            unitDisplayLabel: 'g',
            inventoryTracked: true,
          },
          portions: [],
        },
        {
          id: 'l2',
          ingredientId: 'ing-spinach',
          expectedQuantityG: 0,
          countedQuantityG: null,
          ingredient: {
            id: 'ing-spinach',
            name: '菠菜',
            type: 'FOOD',
            baseUnit: 'G',
            unitDisplayLabel: 'g',
            inventoryTracked: false,
          },
          portions: [],
        },
      ]);

      const preview = await service.previewStocktake('st-1', 'u-1', {
        confirmPartial: false,
      });

      expect(preview.skippedCount).toBe(0);
      expect(preview.countedCount).toBe(1);
      expect(preview.lines).toHaveLength(1);
      expect(preview.lines[0].ingredientId).toBe('ing-beef');
    });
  });

  describe('draft stocktake live currentStock', () => {
    it('returns live currentStock on draft lines refreshed from ledger balances', async () => {
      const { service, prisma } = createMockHarness();
      prisma.inventoryStocktake.findFirst.mockResolvedValue({
        id: 'draft-live-1',
        createdBy: 'u-1',
      });
      prisma.inventoryStocktakeLine.findMany.mockResolvedValue([]);
      prisma.inventoryLedgerEntry.groupBy.mockResolvedValue([
        { ingredientId: 'ing-beef', _sum: { deltaG: 750.5 } },
        { ingredientId: 'ing-egg', _sum: { deltaG: -20 } },
      ]);
      jest.spyOn(service as any, 'getStocktakeById').mockResolvedValue({
        id: 'draft-live-1',
        type: 'ROUTINE',
        status: 'DRAFT',
        note: null,
        createdBy: 'u-1',
        createdAt: '2026-12-20T00:00:00.000Z',
        lineCount: 2,
        lines: [
          {
            id: 'l1',
            ingredientId: 'ing-beef',
            ingredientName: '牛里脊',
            ingredientType: 'FOOD',
            stockUnitLabel: 'g',
            expectedQuantityG: 1000,
            countedQuantityG: null,
            deltaG: null,
            isCounted: false,
            countedAt: null,
            withinTolerance: null,
            portions: [],
          },
          {
            id: 'l2',
            ingredientId: 'ing-egg',
            ingredientName: '鸡蛋',
            ingredientType: 'FOOD',
            stockUnitLabel: 'g',
            expectedQuantityG: 100,
            countedQuantityG: null,
            deltaG: null,
            isCounted: false,
            countedAt: null,
            withinTolerance: null,
            portions: [],
          },
        ],
      });

      const draft: any = await service.getDraftStocktake('u-1');

      expect(draft.lines[0].currentStock).toBe(750.5);
      expect(draft.lines[1].currentStock).toBe(-20);
      expect(draft.lines[0]).not.toHaveProperty('deltaG');
    });
  });
});
