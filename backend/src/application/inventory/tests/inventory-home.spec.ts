jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000001',
}));

import { InventoryHomeService } from '../inventory-home.service';

describe('InventoryHomeService', () => {
  it('includes untracked ingredients in home items while excluding them from alert and no-policy summaries', async () => {
    const prisma: any = {
      inventoryLedgerEntry: {
        groupBy: jest.fn().mockResolvedValue([
          { ingredientId: 'ing-beef', _sum: { deltaG: 100 } },
          { ingredientId: 'ing-zinc', _sum: { deltaG: 50 } },
        ]),
        findMany: jest.fn().mockResolvedValue([
          {
            ingredientId: 'ing-beef',
            createdAt: new Date('2026-12-22T08:00:00.000Z'),
            deltaG: -200,
            sourceType: 'KITCHEN_TASK',
          },
        ]),
      },
      inventoryStocktake: {
        findFirst: jest.fn().mockResolvedValue({
          createdAt: new Date('2026-12-21T10:00:00.000Z'),
          appliedAt: new Date('2026-12-21T11:00:00.000Z'),
          status: 'APPLIED',
        }),
      },
    };

    const purchasing: any = {
      getStockReplenishmentIngredients: jest.fn().mockResolvedValue([
        {
          id: 'ing-beef',
          name: '牛肉',
          type: 'FOOD',
          inventoryTracked: true,
          stockStatus: 'NEEDS_REPLENISHMENT',
          currentStock: 100,
          safetyStock: 500,
        },
        {
          id: 'ing-zinc',
          name: '锌片',
          type: 'SUPPLEMENT',
          inventoryTracked: true,
          stockStatus: 'NO_POLICY',
          currentStock: 50,
          safetyStock: null,
        },
        {
          id: 'ing-spinach',
          name: '菠菜',
          type: 'FOOD',
          inventoryTracked: false,
          stockStatus: 'NO_POLICY',
          currentStock: 0,
          safetyStock: null,
        },
      ]),
    };

    const service = new InventoryHomeService(prisma, purchasing);
    const home = await service.getHome();

    expect(purchasing.getStockReplenishmentIngredients).toHaveBeenCalledWith(
      expect.objectContaining({
        includeDaily: true,
        includeUntracked: true,
      }),
    );
    expect(home.summary).toEqual({
      needsReplenishment: 1,
      lowStock: 0,
      noPolicy: 1,
      untracked: 1,
      lastStocktakeAt: '2026-12-21T11:00:00.000Z',
    });
    expect(home.items).toHaveLength(3);
    expect(home.items[2].id).toBe('ing-spinach');
    expect(home.items[2].inventoryTracked).toBe(false);
  });
});
