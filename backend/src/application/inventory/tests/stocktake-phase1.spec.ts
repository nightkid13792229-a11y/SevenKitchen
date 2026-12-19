import { BadRequestException } from '@nestjs/common';
import { InventoryService } from '../inventory.service';

function makeInventoryService(prismaOverrides: Record<string, any> = {}) {
  const tx = {
    inventoryLedgerEntry: {
      groupBy: jest.fn().mockResolvedValue([]),
      aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 0 } }),
    },
    inventoryStocktakePortion: {
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    inventoryStocktakeLine: {
      update: jest.fn().mockResolvedValue({}),
    },
    ...prismaOverrides.tx,
  };

  const prisma = {
    inventoryStocktake: {
      findUnique: jest.fn(),
    },
    inventoryStocktakeLine: {
      findMany: jest.fn(),
    },
    inventoryStocktakePortion: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    ingredient: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn().mockResolvedValue({}),
    },
    recipeItem: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    inventoryLedgerEntry: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 0 } }),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
    ...prismaOverrides,
  };

  const service = new InventoryService({} as any, {} as any, prisma as any);
  return { service, prisma, tx };
}

describe('InventoryService - Stage 1 stocktake enhancements', () => {
  describe('saveStocktakeLines live balance calibration', () => {
    it('refreshes expectedQuantityG to live ledger balance at countedAt to avoid double deduction', async () => {
      const { service, prisma, tx } = makeInventoryService();
      prisma.inventoryStocktake.findUnique.mockResolvedValue({
        id: 'st-1',
        status: 'DRAFT',
        createdBy: 'u-1',
      });
      prisma.inventoryStocktakeLine.findMany.mockResolvedValue([
        // Draft opened when balance was 1000
        { id: 'line-1', ingredientId: 'ing-beef', expectedQuantityG: 1000 },
      ]);
      // While draft was open, a pot completed and deducted 400 -> live balance is now 600
      tx.inventoryLedgerEntry.groupBy.mockResolvedValue([
        { ingredientId: 'ing-beef', _sum: { deltaG: 600 } },
      ]);
      jest
        .spyOn(service as any, 'getStocktakeById')
        .mockResolvedValue({
          id: 'st-1',
          type: 'ROUTINE',
          status: 'DRAFT',
          note: null,
          createdBy: 'u-1',
          createdAt: '2026-12-19T00:00:00.000Z',
          lineCount: 1,
          lines: [],
        });

      await service.saveStocktakeLines(
        'st-1',
        { lines: [{ ingredientId: 'ing-beef', countedQuantityG: 550 }] },
        'u-1',
      );

      expect(tx.inventoryLedgerEntry.groupBy).toHaveBeenCalledWith({
        by: ['ingredientId'],
        where: { ingredientId: { in: ['ing-beef'] } },
        _sum: { deltaG: true },
      });
      expect(tx.inventoryStocktakeLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-1' },
          data: expect.objectContaining({
            expectedQuantityG: 600,
            countedQuantityG: 550,
            deltaG: -50,
          }),
        }),
      );
    });

    it('recomputes portion-aggregated line against live balance', async () => {
      const { service, prisma, tx } = makeInventoryService();
      prisma.inventoryStocktake.findUnique.mockResolvedValue({
        id: 'st-2',
        status: 'DRAFT',
        createdBy: 'u-1',
      });
      prisma.inventoryStocktakeLine.findMany.mockResolvedValue([
        { id: 'line-p', ingredientId: 'ing-pumpkin', expectedQuantityG: 1200 },
      ]);
      prisma.inventoryStocktakePortion.findMany.mockResolvedValue([
        { id: 'p-1', lineId: 'line-p' },
      ]);
      tx.inventoryLedgerEntry.groupBy.mockResolvedValue([
        { ingredientId: 'ing-pumpkin', _sum: { deltaG: 800 } },
      ]);
      tx.inventoryStocktakePortion.findMany.mockResolvedValue([
        { countedQuantityG: 750 },
      ]);
      jest
        .spyOn(service as any, 'getStocktakeById')
        .mockResolvedValue({
          id: 'st-2',
          type: 'ROUTINE',
          status: 'DRAFT',
          note: null,
          createdBy: 'u-1',
          createdAt: '2026-12-19T00:00:00.000Z',
          lineCount: 1,
          lines: [],
        });

      await service.saveStocktakeLines(
        'st-2',
        { portions: [{ id: 'p-1', countedQuantityG: 750 }] },
        'u-1',
      );

      expect(tx.inventoryStocktakeLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-p' },
          data: expect.objectContaining({
            expectedQuantityG: 800,
            countedQuantityG: 750,
            deltaG: -50,
          }),
        }),
      );
    });
  });

  describe('toggleIngredientProcurementEnabled', () => {
    it('enables a FOOD ingredient directly', async () => {
      const { service, prisma } = makeInventoryService();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'ing-food',
        name: '牛里脊',
        type: 'FOOD',
        procurementEnabled: false,
        supplementRetailEnabled: false,
        purchaseUnit: 'g',
        purchaseToBaseRatio: 1,
        equivalenceGroupId: null,
        equivalenceGroup: null,
      });

      const res = await service.toggleIngredientProcurementEnabled('ing-food', {
        enabled: true,
      });

      expect(prisma.ingredient.update).toHaveBeenCalledWith({
        where: { id: 'ing-food' },
        data: { procurementEnabled: true },
      });
      expect(res).toEqual({
        updated: true,
        requiresConfirmation: false,
        ingredientId: 'ing-food',
        procurementEnabled: true,
        supplementRetailEnabled: false,
        missingPurchaseSpec: false,
      });
    });

    it('rejects enabling a 3rd SUPPLEMENT in the same equivalence group', async () => {
      const { service, prisma } = makeInventoryService();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'supp-3',
        name: '柠檬酸钙粉',
        type: 'SUPPLEMENT',
        procurementEnabled: false,
        supplementRetailEnabled: false,
        purchaseUnit: '瓶',
        purchaseToBaseRatio: 227,
        equivalenceGroupId: 'grp-ca',
        equivalenceGroup: { id: 'grp-ca', name: '钙补剂组' },
      });
      prisma.ingredient.findMany.mockResolvedValue([
        { name: '碳酸钙粉' },
        { name: '蛋壳钙粉' },
      ]);

      await expect(
        service.toggleIngredientProcurementEnabled('supp-3', { enabled: true }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.ingredient.update).not.toHaveBeenCalled();
    });

    it('flags missingPurchaseSpec when enabling a SUPPLEMENT without purchaseUnit/ratio', async () => {
      const { service, prisma } = makeInventoryService();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'supp-no-spec',
        name: '维生素E软胶囊',
        type: 'SUPPLEMENT',
        procurementEnabled: false,
        supplementRetailEnabled: false,
        purchaseUnit: '',
        purchaseToBaseRatio: 0,
        equivalenceGroupId: null,
        equivalenceGroup: null,
      });

      const res = await service.toggleIngredientProcurementEnabled(
        'supp-no-spec',
        { enabled: true },
      );

      expect(res.updated).toBe(true);
      expect(res.missingPurchaseSpec).toBe(true);
    });

    it('requires confirmation without leaking book balance number when disabling an ingredient with non-zero stock', async () => {
      const { service, prisma } = makeInventoryService();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'ing-1',
        name: '贝贝南瓜',
        type: 'FOOD',
        procurementEnabled: true,
        supplementRetailEnabled: false,
        purchaseUnit: 'g',
        purchaseToBaseRatio: 1,
        equivalenceGroupId: null,
        equivalenceGroup: null,
      });
      prisma.inventoryLedgerEntry.aggregate.mockResolvedValue({
        _sum: { deltaG: 500 },
      });

      const res = await service.toggleIngredientProcurementEnabled('ing-1', {
        enabled: false,
      });

      expect(prisma.ingredient.update).not.toHaveBeenCalled();
      expect(res.updated).toBe(false);
      expect(res.requiresConfirmation).toBe(true);
      expect(res.hasStockBalance).toBe(true);
      expect(Object.keys(res)).not.toContain('expectedQuantityG');
      expect(JSON.stringify(res)).not.toContain('500');
    });

    it('persists confirmedAt only when confirmed=true and clears it when confirmed=false', async () => {
      const { service, prisma, tx } = makeInventoryService();
      prisma.inventoryStocktake.findUnique.mockResolvedValue({
        id: 'st-c',
        status: 'DRAFT',
        createdBy: 'u-1',
      });
      prisma.inventoryStocktakeLine.findMany.mockResolvedValue([
        { id: 'line-c', ingredientId: 'ing-c', expectedQuantityG: 100 },
      ]);
      tx.inventoryLedgerEntry.groupBy.mockResolvedValue([
        { ingredientId: 'ing-c', _sum: { deltaG: 100 } },
      ]);
      jest
        .spyOn(service as any, 'getStocktakeById')
        .mockResolvedValue({
          id: 'st-c',
          type: 'ROUTINE',
          status: 'DRAFT',
          note: null,
          createdBy: 'u-1',
          createdAt: '2026-12-19T00:00:00.000Z',
          lineCount: 1,
          lines: [],
        });

      await service.saveStocktakeLines(
        'st-c',
        { lines: [{ ingredientId: 'ing-c', countedQuantityG: 120, confirmed: false }] },
        'u-1',
      );
      expect(tx.inventoryStocktakeLine.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'line-c' },
          data: expect.objectContaining({
            countedQuantityG: 120,
            confirmedAt: null,
          }),
        }),
      );

      await service.saveStocktakeLines(
        'st-c',
        { lines: [{ ingredientId: 'ing-c', countedQuantityG: 120, confirmed: true }] },
        'u-1',
      );
      expect(tx.inventoryStocktakeLine.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'line-c' },
          data: expect.objectContaining({
            countedQuantityG: 120,
            confirmedAt: expect.any(Date),
          }),
        }),
      );
    });

    it('requires confirmation when disabling the sole production supplement used by active recipes (primary or alternative), ignoring equivalence group peers, then succeeds with confirmForce', async () => {
      const { service, prisma } = makeInventoryService();
      prisma.ingredient.findUnique.mockResolvedValue({
        id: 'supp-sole',
        name: '海藻粉',
        type: 'SUPPLEMENT',
        procurementEnabled: true,
        supplementRetailEnabled: true,
        purchaseUnit: '瓶',
        purchaseToBaseRatio: 198,
        equivalenceGroupId: 'grp-iodine',
        equivalenceGroup: { id: 'grp-iodine', name: '碘补剂组' },
      });
      // Even if equivalence group has peers, recipes use supplementAlternatives explicitly!
      prisma.ingredient.count.mockResolvedValue(1);
      prisma.recipeItem.findMany.mockResolvedValue([
        {
          recipe: { recipeId: 'r-1', name: '牛里脊餐' },
          ingredient: { id: 'supp-sole', procurementEnabled: true },
          supplementAlternatives: [],
        },
        {
          recipe: { recipeId: 'r-2', name: '鸡胸肉餐' },
          // Referenced as active alternative, while primary is disabled
          ingredient: { id: 'supp-primary-off', procurementEnabled: false },
          supplementAlternatives: [
            { alternativeIngredient: { id: 'supp-sole', procurementEnabled: true } },
          ],
        },
        {
          recipe: { recipeId: 'r-3', name: '鸭胸肉餐' },
          // Still covered by another enabled alternative
          ingredient: { id: 'supp-sole', procurementEnabled: true },
          supplementAlternatives: [
            { alternativeIngredient: { id: 'supp-other-on', procurementEnabled: true } },
          ],
        },
      ]);
      prisma.inventoryLedgerEntry.aggregate.mockResolvedValue({
        _sum: { deltaG: 0 },
      });

      const first = await service.toggleIngredientProcurementEnabled(
        'supp-sole',
        { enabled: false },
      );
      expect(first.updated).toBe(false);
      expect(first.requiresConfirmation).toBe(true);
      expect(first.affectedRecipeCount).toBe(2);
      expect(first.affectedRecipeNames).toEqual(['牛里脊餐', '鸡胸肉餐']);

      const forced = await service.toggleIngredientProcurementEnabled(
        'supp-sole',
        { enabled: false, confirmForce: true },
      );
      expect(forced.updated).toBe(true);
      expect(forced.procurementEnabled).toBe(false);
      expect(forced.supplementRetailEnabled).toBe(true);
      expect(prisma.ingredient.update).toHaveBeenCalledWith({
        where: { id: 'supp-sole' },
        data: { procurementEnabled: false },
      });
    });
  });
});
