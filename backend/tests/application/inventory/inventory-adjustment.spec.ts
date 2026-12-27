import { Test } from '@nestjs/testing';
import {
  INVENTORY_REPOSITORY,
  InventoryService,
} from 'src/application/inventory/inventory.service';
import { PRODUCTION_BATCH_REPOSITORY } from 'src/application/production/production.service';
import { PrismaService } from 'src/infrastructure/prisma.service';

describe('InventoryService scrap / internal use (C7)', () => {
  let service: InventoryService;
  let prisma: any;

  const inventoryRepository = {
    recordEntries: jest.fn(),
    existsBySourceAndIngredient: jest.fn(),
    existsBySourceVersionAndIngredient: jest.fn(),
    getCurrentBalanceByIngredient: jest.fn().mockResolvedValue(5000),
    findBySource: jest.fn(),
  };

  const ingredient = {
    id: 'i1',
    name: '冷冻三文鱼',
    baseUnit: 'G',
    unitDisplayLabel: '克',
    purchaseToBaseRatio: 1000,
    currentPricePerPurchaseUnit: 60,
  };

  const adjustmentRow = (overrides: Record<string, any> = {}) => ({
    id: 'a1',
    ingredientId: 'i1',
    procurementSkuId: null,
    adjustmentMode: 'DELTA',
    quantityBeforeG: 5000,
    quantityAfterG: 4000,
    deltaG: -1000,
    reason: '过期报废',
    note: null,
    category: 'EXPIRED',
    reviewStatus: 'PENDING',
    costAmount: 60,
    createdBy: 'u1',
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    reversesAdjustmentId: null,
    createdAt: new Date('2026-11-10T10:00:00.000Z'),
    ingredient: { name: '冷冻三文鱼', baseUnit: 'G', unitDisplayLabel: '克' },
    ...overrides,
  });

  beforeEach(async () => {
    prisma = {
      ingredient: { findUnique: jest.fn().mockResolvedValue(ingredient) },
      inventoryLedgerEntry: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 5000 } }),
        create: jest.fn(),
      },
      inventoryAdjustment: {
        create: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(adjustmentRow()),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn(async (callback: any) => callback(prisma)),
    };

    const module = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: INVENTORY_REPOSITORY, useValue: inventoryRepository },
        { provide: PRODUCTION_BATCH_REPOSITORY, useValue: {} },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(InventoryService);
  });

  it('内部领用免审批，直接入账并快照金额', async () => {
    const result = await service.createManualAdjustment(
      {
        ingredientId: 'i1',
        adjustmentMode: 'DELTA' as any,
        quantity: -300,
        reason: '内部领用',
        category: 'INTERNAL_USE' as any,
      },
      'u1',
    );

    expect(result.reviewStatus).toBe('NONE');
    expect(result.costAmount).toBe(18);
    expect(prisma.inventoryAdjustment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        category: 'INTERNAL_USE',
        reviewStatus: 'NONE',
        costAmount: 18,
        createdBy: 'u1',
      }),
    });
    expect(prisma.inventoryLedgerEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ deltaG: -300 }),
    });
  });

  it('报废超 50 元进待复核，但仍然先入账', async () => {
    const result = await service.createManualAdjustment({
      ingredientId: 'i1',
      adjustmentMode: 'DELTA' as any,
      quantity: -1000,
      reason: '过期报废',
      category: 'EXPIRED' as any,
    });

    expect(result.reviewStatus).toBe('PENDING');
    expect(result.costAmount).toBe(60);
    expect(prisma.inventoryLedgerEntry.create).toHaveBeenCalled();
  });

  it('缺价一律待复核', async () => {
    prisma.ingredient.findUnique.mockResolvedValueOnce({
      ...ingredient,
      currentPricePerPurchaseUnit: 0,
    });

    const result = await service.createManualAdjustment({
      ingredientId: 'i1',
      adjustmentMode: 'DELTA' as any,
      quantity: -100,
      reason: '破损污染',
      category: 'DAMAGED' as any,
    });

    expect(result.costAmount).toBeNull();
    expect(result.reviewStatus).toBe('PENDING');
  });

  it('驳回写一笔反向调整，把扣掉的加回来', async () => {
    await service.reviewAdjustment(
      'a1',
      { approve: false, note: '数量不对' },
      'admin-1',
    );

    expect(prisma.inventoryAdjustment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reviewStatus: 'REJECTED',
          reviewedBy: 'admin-1',
        }),
      }),
    );
    const reversal = prisma.inventoryAdjustment.create.mock.calls[0][0].data;
    expect(reversal).toEqual(
      expect.objectContaining({
        deltaG: 1000,
        reversesAdjustmentId: 'a1',
        reviewStatus: 'NONE',
      }),
    );
    expect(prisma.inventoryLedgerEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ deltaG: 1000, sourceId: reversal.id }),
    });
  });

  it('驳回必须填原因', async () => {
    await expect(
      service.reviewAdjustment('a1', { approve: false }, 'admin-1'),
    ).rejects.toThrow('驳回必须填写原因');
  });

  it('getQuickUseCatalog 返回 todayProducedFoods：仅含今日生产扣料且账面仍有余量的 FOOD 食材，今日买菜优先置顶', async () => {
    prisma.ingredient.findMany = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'food-pantry',
          name: '糙米',
          type: 'FOOD',
          baseUnit: 'G',
          unitDisplayLabel: 'g',
          brand: null,
          productModel: null,
          safetyStock: 500,
          procurementEnabled: true,
          supplementRetailEnabled: false,
          purchaseToBaseRatio: 1000,
          currentPricePerPurchaseUnit: 12,
        },
        {
          id: 'food-leftover',
          name: '白蘑菇',
          type: 'FOOD',
          baseUnit: 'G',
          unitDisplayLabel: '份',
          brand: null,
          productModel: null,
          safetyStock: 0,
          procurementEnabled: true,
          supplementRetailEnabled: false,
          purchaseToBaseRatio: 230,
          currentPricePerPurchaseUnit: 15.9,
        },
        {
          id: 'food-zero',
          name: '菠菜',
          type: 'FOOD',
          baseUnit: 'G',
          unitDisplayLabel: '袋',
          brand: null,
          productModel: null,
          safetyStock: 0,
          procurementEnabled: true,
          supplementRetailEnabled: false,
          purchaseToBaseRatio: 300,
          currentPricePerPurchaseUnit: 3.5,
        },
        {
          id: 'food-reverted',
          name: '胡萝卜',
          type: 'FOOD',
          baseUnit: 'G',
          unitDisplayLabel: '根',
          brand: null,
          productModel: null,
          safetyStock: 0,
          procurementEnabled: true,
          supplementRetailEnabled: false,
          purchaseToBaseRatio: 500,
          currentPricePerPurchaseUnit: 4,
        },
        {
          id: 'supp-used',
          name: '鱼油',
          type: 'SUPPLEMENT',
          baseUnit: 'PCS',
          unitDisplayLabel: '粒',
          brand: 'NOW',
          productModel: '200粒',
          safetyStock: 30,
          procurementEnabled: true,
          supplementRetailEnabled: true,
          purchaseToBaseRatio: 200,
          currentPricePerPurchaseUnit: 80,
        },
      ])
      .mockResolvedValueOnce([]);
    prisma.inventoryLedgerEntry.groupBy = jest
      .fn()
      .mockResolvedValueOnce([
        { ingredientId: 'food-pantry', _sum: { deltaG: 1000 } },
        { ingredientId: 'food-leftover', _sum: { deltaG: 197.668 } },
        { ingredientId: 'food-zero', _sum: { deltaG: 0 } },
        { ingredientId: 'food-reverted', _sum: { deltaG: 200 } },
        { ingredientId: 'supp-used', _sum: { deltaG: 150 } },
      ])
      .mockResolvedValueOnce([
        { ingredientId: 'food-pantry', _sum: { deltaG: -144.14 } },
        { ingredientId: 'food-leftover', _sum: { deltaG: -32.332 } },
        { ingredientId: 'food-zero', _sum: { deltaG: -65.054 } },
        { ingredientId: 'food-reverted', _sum: { deltaG: 0 } },
        { ingredientId: 'supp-used', _sum: { deltaG: -3 } },
      ])
      .mockResolvedValueOnce([
        { ingredientId: 'food-leftover', _sum: { deltaG: 230 } },
      ]);
    prisma.inventoryAdjustment.findMany = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const catalog = await service.getQuickUseCatalog();

    expect(catalog.todayProducedFoods).toHaveLength(2);
    expect(catalog.todayProducedFoods[0]).toEqual(
      expect.objectContaining({
        ingredientId: 'food-leftover',
        name: '白蘑菇',
        todayUsedQuantityG: 32.332,
        onHandQuantityG: 197.668,
        purchasedToday: true,
      }),
    );
    expect(catalog.todayProducedFoods[1]).toEqual(
      expect.objectContaining({
        ingredientId: 'food-pantry',
        name: '糙米',
        purchasedToday: false,
      }),
    );
  });
});
