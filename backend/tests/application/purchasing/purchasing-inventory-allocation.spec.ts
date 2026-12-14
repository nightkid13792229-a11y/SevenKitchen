import { Test } from '@nestjs/testing';
import { ProcurementSkuService } from 'src/application/ingredient/procurement-sku.service';
import { RecommendedProductService } from 'src/application/ingredient/recommended-product.service';
import { INGREDIENT_REPOSITORY } from 'src/application/ingredient/ingredient.service';
import { InventoryService } from 'src/application/inventory/inventory.service';
import {
  ORDER_REPOSITORY,
  ORDER_STATUS_HISTORY_REPOSITORY,
} from 'src/application/order/order.service';
import { PlatformOptionsService } from '../../../src/application/platform-options/platform-options.service';
import { PurchasingService } from 'src/application/purchasing/purchasing.service';
import {
  PURCHASE_LIST_REPOSITORY,
  PURCHASE_RECORD_REPOSITORY,
} from 'src/application/purchasing/purchasing.service.tokens';
import { OrderStatus } from 'src/domain';
import {
  PurchaseItem,
  PurchaseList,
  PurchaseListStatus,
} from 'src/domain/purchasing';
import { PrismaService } from 'src/infrastructure/prisma.service';

jest.mock('uuid', () => ({
  v4: () => 'test-uuid',
}));

const makePaidOrder = (
  ingredientId: string,
  name: string,
  purchaseAmount: number,
  orderId = `order-${ingredientId}`,
  options?: {
    unit?: string;
    cost?: number;
    amountTotal?: number;
    procurementSkuId?: string;
    procurementSkuName?: string;
    type?: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  },
) => ({
  id: orderId,
  status: OrderStatus.PAID,
  amountTotal: options?.amountTotal ?? 200,
  targetProductionDate: new Date('2026-04-20T00:00:00.000Z'),
  pricingBreakdownSnapshot: {
    ingredientDetails: [
      {
        ingredientId,
        name,
        purchaseAmount,
        unit: options?.unit ?? 'G',
        cost: options?.cost ?? purchaseAmount / 100,
        type: options?.type ?? 'FOOD',
        procurementSkuId: options?.procurementSkuId,
        procurementSkuName: options?.procurementSkuName,
      },
    ],
  },
  items: [
    {
      recipeSnapshot: {
        items: [
          {
            ingredient_id: ingredientId,
            ingredient_type: options?.type ?? 'FOOD',
            sort_order: 1,
          },
        ],
      },
    },
  ],
  transitionTo: jest.fn(function transitionTo(this: any, status: OrderStatus) {
    this.status = status;
  }),
});

const beefIngredient = {
  id: 'beef',
  name: '牛肉',
  type: 'FOOD',
  procurementStrategy: 'HYBRID',
  baseUnit: 'G',
  purchaseUnit: 'G',
  purchaseToBaseRatio: 1,
  currentPricePerPurchaseUnit: 0.08,
};

const spinachIngredient = {
  id: 'spinach',
  name: '菠菜',
  type: 'FOOD',
  procurementStrategy: 'DAILY_PURCHASE',
  baseUnit: 'G',
  purchaseUnit: 'G',
  purchaseToBaseRatio: 1,
  currentPricePerPurchaseUnit: 0.03,
};

const fishOilIngredient = {
  id: 'fish-oil',
  name: '鱼油',
  type: 'SUPPLEMENT',
  procurementStrategy: 'DAILY_PURCHASE',
  baseUnit: 'G',
  purchaseUnit: '瓶',
  purchaseToBaseRatio: 100,
  currentPricePerPurchaseUnit: 100,
};

const makePendingPurchaseList = () =>
  new PurchaseList({
    id: 'purchase-list-1',
    targetDate: new Date('2026-04-20T12:00:00.000Z'),
    status: PurchaseListStatus.PENDING,
    totalEstimatedCost: 6,
    itemCount: 1,
    createdById: 'admin-1',
    sourceOrderIds: ['order-beef', 'order-spinach'],
    items: [
      new PurchaseItem({
        id: 'item-spinach',
        purchaseListId: 'purchase-list-1',
        ingredientId: 'spinach',
        ingredientName: '菠菜',
        type: 'FOOD',
        quantityNeeded: 600,
        quantityUnit: 'G',
        estimatedCost: 6,
      }),
    ],
  });

const prismaMock: any = {
  $transaction: jest.fn(async (callback: any) => callback(prismaMock)),
  purchaseList: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  globalConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  purchaseItem: { findMany: jest.fn().mockResolvedValue([]) },
  procurementSku: { findMany: jest.fn().mockResolvedValue([]) },
  purchaseRecord: { findMany: jest.fn().mockResolvedValue([]) },
};

describe('PurchasingService inventory allocation calculation', () => {
  async function createService(params?: {
    orders?: any[];
    availability?: Map<string, any>;
  }) {
    const orders = params?.orders ?? [
      makePaidOrder('beef', '牛肉', 3000),
      makePaidOrder('spinach', '菠菜', 600),
    ];
    const orderRepository = {
      findByTargetProductionDateRange: jest
        .fn()
        .mockResolvedValue({ list: orders }),
      findById: jest.fn(),
      save: jest.fn(),
    };
    const ingredientRepository = {
      findByIds: jest
        .fn()
        .mockImplementation(async (ids: string[]) =>
          [beefIngredient, spinachIngredient, fishOilIngredient].filter(
            (ingredient) => ids.includes(ingredient.id),
          ),
        ),
      findAll: jest.fn().mockResolvedValue([]),
    };
    const inventoryService = {
      getAvailabilityByIngredientIds: jest.fn().mockResolvedValue(
        params?.availability ??
          new Map([
            [
              'beef',
              {
                ingredientId: 'beef',
                onHandQuantityG: 5000,
                allocatedQuantityG: 1000,
                availableQuantityG: 4000,
              },
            ],
            [
              'spinach',
              {
                ingredientId: 'spinach',
                onHandQuantityG: 900,
                allocatedQuantityG: 0,
                availableQuantityG: 900,
              },
            ],
          ]),
      ),
      createAllocationForOrderDemand: jest
        .fn()
        .mockResolvedValue({ id: 'allocation-1' }),
      releaseAllocationsForPurchaseList: jest.fn(),
      inboundFromPurchaseRecords: jest.fn(),
    };
    const purchaseListRepository = {
      findByDateRange: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (list) => list),
      findById: jest.fn(),
      recalculateItems: jest.fn(async (_id, list) => list),
      delete: jest.fn(),
    };
    const statusHistoryRepository = {
      append: jest.fn(),
    };

    const module = await Test.createTestingModule({
      providers: [
        { provide: PrismaService, useValue: prismaMock },
        PurchasingService,
        { provide: ORDER_REPOSITORY, useValue: orderRepository },
        {
          provide: ORDER_STATUS_HISTORY_REPOSITORY,
          useValue: statusHistoryRepository,
        },
        { provide: INGREDIENT_REPOSITORY, useValue: ingredientRepository },
        { provide: InventoryService, useValue: inventoryService },
        {
          provide: ProcurementSkuService,
          useValue: { batchFindActive: jest.fn().mockResolvedValue({}) },
        },
        {
          provide: RecommendedProductService,
          useValue: { batchFindActive: jest.fn().mockResolvedValue({}) },
        },
        { provide: PURCHASE_LIST_REPOSITORY, useValue: purchaseListRepository },
        { provide: PURCHASE_RECORD_REPOSITORY, useValue: {} },
        {
          provide: PlatformOptionsService,
          useValue: { listSet: jest.fn().mockResolvedValue([]) },
        },
      ],
    }).compile();

    return {
      service: module.get(PurchasingService),
      inventoryService,
      orderRepository,
      purchaseListRepository,
      statusHistoryRepository,
    };
  }

  it('converts kilogram purchase demand before applying gram inventory availability', async () => {
    const { service, inventoryService } = await createService({
      orders: [
        makePaidOrder('beef', '牛肉', 3.703, 'order-beef-kg', {
          unit: 'kg',
          cost: 37.03,
        }),
      ],
      availability: new Map([
        [
          'beef',
          {
            ingredientId: 'beef',
            onHandQuantityG: 1000,
            allocatedQuantityG: 0,
            availableQuantityG: 1000,
          },
        ],
      ]),
    });

    const result: any = await service.generatePurchaseList(
      { startDate: '2026-04-20' },
      'admin-1',
    );

    expect(result.purchaseList?.items).toEqual([
      expect.objectContaining({
        ingredientId: 'beef',
        quantityUnit: 'kg',
        grossQuantityNeeded: 3.703,
        stockDeductedQuantity: 1,
        purchaseShortageQuantity: 2.703,
        quantityNeeded: 2.703,
        onHandQuantity: 1,
        availableQuantity: 1,
        estimatedCost: 27.03,
        usesInventory: true,
      }),
    ]);
    expect(
      inventoryService.createAllocationForOrderDemand,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({
            ingredientId: 'beef',
            quantityG: 1000,
          }),
        ],
      }),
    );
  });

  it('does not over-allocate shared inventory when one ingredient has multiple procurement SKUs', async () => {
    const { service, inventoryService } = await createService({
      orders: [
        makePaidOrder('beef', '牛肉', 0.6, 'order-beef-wholesale', {
          unit: 'kg',
          cost: 6,
          procurementSkuId: 'sku-wholesale',
          procurementSkuName: '批发牛肉',
        }),
        makePaidOrder('beef', '牛肉', 0.5, 'order-beef-premium', {
          unit: 'kg',
          cost: 5,
          procurementSkuId: 'sku-premium',
          procurementSkuName: '商超牛肉',
        }),
      ],
      availability: new Map([
        [
          'beef',
          {
            ingredientId: 'beef',
            onHandQuantityG: 1000,
            allocatedQuantityG: 0,
            availableQuantityG: 1000,
          },
        ],
      ]),
    });

    const result: any = await service.generatePurchaseList(
      { startDate: '2026-04-20' },
      'admin-1',
    );
    const beefItems = result.purchaseList?.items.filter(
      (item: PurchaseItem) => item.ingredientId === 'beef',
    );

    expect(beefItems).toHaveLength(2);
    expect(
      beefItems.reduce(
        (sum: number, item: PurchaseItem) =>
          sum + Number(item.stockDeductedQuantity || 0),
        0,
      ),
    ).toBe(1);
    expect(
      inventoryService.createAllocationForOrderDemand,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({
            ingredientId: 'beef',
            procurementSkuId: null,
            quantityG: 1000,
          }),
        ],
      }),
    );
  });

  it('offsets hybrid ingredients by available stock but leaves daily purchase ingredients untouched', async () => {
    const { service } = await createService();

    const result = await service.calculatePurchaseRequirements('2026-04-20');

    expect(result).toEqual([
      expect.objectContaining({
        ingredientId: 'beef',
        grossQuantityNeeded: 3000,
        stockDeductedQuantity: 3000,
        quantityNeeded: 0,
        purchaseShortageQuantity: 0,
        onHandQuantity: 5000,
        allocatedQuantity: 1000,
        availableQuantity: 4000,
        usesInventory: true,
      }),
      expect.objectContaining({
        ingredientId: 'spinach',
        grossQuantityNeeded: 600,
        stockDeductedQuantity: 0,
        quantityNeeded: 600,
        purchaseShortageQuantity: 600,
        usesInventory: false,
      }),
    ]);
  });

  it('creates a purchase list with stock-covered items for manual audit', async () => {
    const { service, inventoryService } = await createService();

    const result: any = await service.generatePurchaseList(
      { startDate: '2026-04-20' },
      'admin-1',
    );

    expect(result.purchaseList?.items).toHaveLength(2);
    expect(result.purchaseList?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ingredientId: 'beef',
          grossQuantityNeeded: 3000,
          stockDeductedQuantity: 3000,
          quantityNeeded: 0,
          purchaseShortageQuantity: 0,
          estimatedCost: 0,
          usesInventory: true,
        }),
        expect.objectContaining({
          ingredientId: 'spinach',
          quantityNeeded: 600,
        }),
      ]),
    );
    expect(
      result.purchaseList?.items.find(
        (item: PurchaseItem) => item.ingredientId === 'spinach',
      ),
    ).toEqual(
      expect.objectContaining({
        ingredientId: 'spinach',
        quantityNeeded: 600,
      }),
    );
    expect(result.inventoryAllocation).toEqual({
      id: 'allocation-1',
      lineCount: 1,
      totalAllocatedQuantityG: 3000,
    });
    expect(result.fullyCoveredByInventory).toBe(false);
    expect(
      inventoryService.createAllocationForOrderDemand,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseListId: expect.any(String),
        sourceOrderIds: ['order-beef', 'order-spinach'],
        createdById: 'admin-1',
        lines: [
          expect.objectContaining({
            ingredientId: 'beef',
            quantityG: 3000,
          }),
        ],
      }),
    );
  });

  it('records order status history when generated purchase lists move orders into purchasing', async () => {
    const { service, statusHistoryRepository } = await createService();

    const result: any = await service.generatePurchaseList(
      { startDate: '2026-04-20' },
      'admin-1',
    );

    expect(statusHistoryRepository.append).toHaveBeenCalledTimes(2);
    expect(statusHistoryRepository.append).toHaveBeenCalledWith(
      'order-beef',
      OrderStatus.PAID,
      OrderStatus.PURCHASING,
      'staff',
      'admin-1',
      expect.objectContaining({
        purchaseListId: result.purchaseList.id,
        triggeredBy: 'purchase_list_generation',
      }),
    );
    expect(statusHistoryRepository.append).toHaveBeenCalledWith(
      'order-spinach',
      OrderStatus.PAID,
      OrderStatus.PURCHASING,
      'staff',
      'admin-1',
      expect.objectContaining({
        purchaseListId: result.purchaseList.id,
        triggeredBy: 'purchase_list_generation',
      }),
    );
  });

  it('still creates a zero-shortage purchase list when all order demand is covered by stock', async () => {
    const { service, purchaseListRepository } = await createService({
      orders: [makePaidOrder('beef', '牛肉', 3000)],
      availability: new Map([
        [
          'beef',
          {
            ingredientId: 'beef',
            onHandQuantityG: 5000,
            allocatedQuantityG: 0,
            availableQuantityG: 5000,
          },
        ],
      ]),
    });

    const result: any = await service.generatePurchaseList(
      { startDate: '2026-04-20' },
      'admin-1',
    );

    expect(result.purchaseList).not.toBeNull();
    expect(result.purchaseList.items).toHaveLength(1);
    expect(result.purchaseList.items[0]).toEqual(
      expect.objectContaining({
        ingredientId: 'beef',
        quantityNeeded: 0,
        grossQuantityNeeded: 3000,
        stockDeductedQuantity: 3000,
        purchaseShortageQuantity: 0,
        estimatedCost: 0,
      }),
    );
    expect(result.inventoryAllocation).toEqual({
      id: 'allocation-1',
      lineCount: 1,
      totalAllocatedQuantityG: 3000,
    });
    expect(result.fullyCoveredByInventory).toBe(true);
    expect(purchaseListRepository.save).toHaveBeenCalledTimes(1);
  });

  it('returns stock offset fields in purchase preview responses', async () => {
    const { service } = await createService();

    const preview: any =
      await service.previewPurchaseRequirements('2026-04-20');

    expect(preview.totalEstimatedCost).toBe(6);
    expect(preview.items[0]).toEqual(
      expect.objectContaining({
        ingredientId: 'beef',
        grossQuantityNeeded: 3000,
        stockDeductedQuantity: 3000,
        purchaseShortageQuantity: 0,
        onHandQuantity: 5000,
        allocatedQuantity: 1000,
        availableQuantity: 4000,
        usesInventory: true,
        allocationRequired: true,
      }),
    );
  });

  it('releases active allocations before deleting a pending purchase list', async () => {
    const {
      service,
      inventoryService,
      orderRepository,
      purchaseListRepository,
    } = await createService();
    purchaseListRepository.findById.mockResolvedValue(
      makePendingPurchaseList(),
    );
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('beef', '牛肉', 3000),
    );
    purchaseListRepository.delete.mockResolvedValue(undefined);

    await service.deletePurchaseList('purchase-list-1', 'admin-1');

    expect(
      inventoryService.releaseAllocationsForPurchaseList,
    ).toHaveBeenCalledWith('purchase-list-1');
  });

  it('releases active allocations when removing orders from a pending purchase list', async () => {
    const {
      service,
      inventoryService,
      orderRepository,
      purchaseListRepository,
    } = await createService();
    purchaseListRepository.findById.mockResolvedValue(
      makePendingPurchaseList(),
    );
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('beef', '牛肉', 3000),
    );

    await service.removeOrdersFromPurchaseList(
      'purchase-list-1',
      ['order-beef'],
      'admin-1',
    );

    expect(
      inventoryService.releaseAllocationsForPurchaseList,
    ).toHaveBeenCalledWith('purchase-list-1');
  });

  it('recreates allocation for remaining order demand when removing orders from a pending purchase list', async () => {
    const {
      service,
      inventoryService,
      orderRepository,
      purchaseListRepository,
    } = await createService({
      availability: new Map([
        [
          'beef',
          {
            ingredientId: 'beef',
            onHandQuantityG: 1000,
            allocatedQuantityG: 0,
            availableQuantityG: 1000,
          },
        ],
      ]),
    });
    purchaseListRepository.findById.mockResolvedValue(
      makePendingPurchaseList(),
    );
    orderRepository.findById.mockImplementation(async (id: string) => {
      if (id === 'order-beef') {
        return makePaidOrder('beef', '牛肉', 3000);
      }
      if (id === 'order-spinach') {
        return makePaidOrder('spinach', '菠菜', 600);
      }
      return null;
    });

    await service.removeOrdersFromPurchaseList(
      'purchase-list-1',
      ['order-spinach'],
      'admin-1',
    );

    expect(
      inventoryService.releaseAllocationsForPurchaseList,
    ).toHaveBeenCalledWith('purchase-list-1');
    expect(
      inventoryService.createAllocationForOrderDemand,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseListId: 'purchase-list-1',
        sourceOrderIds: ['order-beef'],
        createdById: 'admin-1',
        lines: [
          expect.objectContaining({
            ingredientId: 'beef',
            quantityG: 1000,
          }),
        ],
      }),
    );
  });

  it('releases and recreates allocation when recalculating a pending purchase list', async () => {
    const {
      service,
      inventoryService,
      orderRepository,
      purchaseListRepository,
    } = await createService({
      availability: new Map([
        [
          'beef',
          {
            ingredientId: 'beef',
            onHandQuantityG: 1000,
            allocatedQuantityG: 0,
            availableQuantityG: 1000,
          },
        ],
      ]),
    });
    purchaseListRepository.findById.mockResolvedValue(
      makePendingPurchaseList(),
    );
    orderRepository.findById.mockImplementation(async (id: string) => {
      if (id === 'order-beef') {
        return makePaidOrder('beef', '牛肉', 3000);
      }
      if (id === 'order-spinach') {
        return makePaidOrder('spinach', '菠菜', 600);
      }
      return null;
    });

    await service.recalculatePurchaseList('purchase-list-1', 'admin-1');

    expect(
      inventoryService.releaseAllocationsForPurchaseList,
    ).toHaveBeenCalledWith('purchase-list-1');
    expect(purchaseListRepository.recalculateItems).toHaveBeenCalled();
    expect(
      inventoryService.createAllocationForOrderDemand,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseListId: 'purchase-list-1',
        sourceOrderIds: ['order-beef', 'order-spinach'],
        createdById: 'admin-1',
        lines: [
          expect.objectContaining({
            ingredientId: 'beef',
            quantityG: 1000,
          }),
        ],
      }),
    );
  });

  it('allocates available stock only for newly added orders before adding purchase shortages', async () => {
    const {
      service,
      inventoryService,
      orderRepository,
      purchaseListRepository,
    } = await createService({
      availability: new Map([
        [
          'beef',
          {
            ingredientId: 'beef',
            onHandQuantityG: 3600,
            allocatedQuantityG: 3000,
            availableQuantityG: 600,
          },
        ],
      ]),
    });
    purchaseListRepository.findById.mockResolvedValue(
      makePendingPurchaseList(),
    );
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('beef', '牛肉', 1000, 'order-beef-extra'),
    );

    const result = await service.addOrdersToPurchaseList(
      'purchase-list-1',
      ['order-beef-extra'],
      'admin-1',
    );

    expect(
      inventoryService.releaseAllocationsForPurchaseList,
    ).not.toHaveBeenCalled();
    expect(
      inventoryService.createAllocationForOrderDemand,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseListId: 'purchase-list-1',
        sourceOrderIds: ['order-beef-extra'],
        createdById: 'admin-1',
        lines: [
          expect.objectContaining({
            ingredientId: 'beef',
            quantityG: 600,
          }),
        ],
      }),
    );
    expect(result.newItems).toHaveLength(1);
    expect(result.newItems[0]).toEqual(
      expect.objectContaining({
        ingredientId: 'beef',
        grossQuantityNeeded: 1000,
        stockDeductedQuantity: 600,
        purchaseShortageQuantity: 400,
        quantityNeeded: 400,
        usesInventory: true,
      }),
    );
  });

  it('rolls up audit quantities when appended orders match an existing procurement sku item', async () => {
    const { service, orderRepository, purchaseListRepository } =
      await createService({
        availability: new Map([
          [
            'beef',
            {
              ingredientId: 'beef',
              onHandQuantityG: 3600,
              allocatedQuantityG: 3600,
              availableQuantityG: 0,
            },
          ],
        ]),
      });
    purchaseListRepository.findById.mockResolvedValue(
      new PurchaseList({
        id: 'purchase-list-1',
        targetDate: new Date('2026-04-20T12:00:00.000Z'),
        status: PurchaseListStatus.PENDING,
        totalEstimatedCost: 4,
        itemCount: 1,
        createdById: 'admin-1',
        sourceOrderIds: ['order-beef-original'],
        items: [
          new PurchaseItem({
            id: 'item-beef-premium',
            purchaseListId: 'purchase-list-1',
            ingredientId: 'beef',
            procurementSkuId: 'sku-premium',
            procurementSkuName: '商超牛肉',
            ingredientName: '牛肉',
            type: 'FOOD',
            quantityNeeded: 400,
            quantityUnit: 'G',
            estimatedCost: 4,
            grossQuantityNeeded: 1000,
            stockDeductedQuantity: 600,
            purchaseShortageQuantity: 400,
            onHandQuantity: 3600,
            allocatedQuantity: 3000,
            availableQuantity: 600,
            usesInventory: true,
          }),
        ],
      }),
    );
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('beef', '牛肉', 1000, 'order-beef-extra', {
        cost: 10,
        procurementSkuId: 'sku-premium',
        procurementSkuName: '商超牛肉',
      }),
    );

    const result = await service.addOrdersToPurchaseList(
      'purchase-list-1',
      ['order-beef-extra'],
      'admin-1',
    );

    expect(result.newItems).toHaveLength(0);
    expect(result.updatedItems).toHaveLength(1);
    expect(result.updatedItems[0]).toEqual(
      expect.objectContaining({
        id: 'item-beef-premium',
        ingredientId: 'beef',
        procurementSkuId: 'sku-premium',
        quantityNeeded: 1400,
        grossQuantityNeeded: 2000,
        stockDeductedQuantity: 600,
        purchaseShortageQuantity: 1400,
        estimatedCost: 14,
        usesInventory: true,
      }),
    );
    expect(result.purchaseList.items).toEqual([
      expect.objectContaining({
        id: 'item-beef-premium',
        quantityNeeded: 1400,
        grossQuantityNeeded: 2000,
        stockDeductedQuantity: 600,
        purchaseShortageQuantity: 1400,
      }),
    ]);
  });

  it('creates a separate appended item for the same ingredient with a different procurement sku', async () => {
    const { service, orderRepository, purchaseListRepository } =
      await createService({
        availability: new Map([
          [
            'beef',
            {
              ingredientId: 'beef',
              onHandQuantityG: 0,
              allocatedQuantityG: 0,
              availableQuantityG: 0,
            },
          ],
        ]),
      });
    purchaseListRepository.findById.mockResolvedValue(
      new PurchaseList({
        id: 'purchase-list-1',
        targetDate: new Date('2026-04-20T12:00:00.000Z'),
        status: PurchaseListStatus.PENDING,
        totalEstimatedCost: 4,
        itemCount: 1,
        createdById: 'admin-1',
        sourceOrderIds: ['order-beef-original'],
        items: [
          new PurchaseItem({
            id: 'item-beef-wholesale',
            purchaseListId: 'purchase-list-1',
            ingredientId: 'beef',
            procurementSkuId: 'sku-wholesale',
            procurementSkuName: '批发牛肉',
            ingredientName: '牛肉',
            type: 'FOOD',
            quantityNeeded: 400,
            quantityUnit: 'G',
            estimatedCost: 4,
            grossQuantityNeeded: 400,
            stockDeductedQuantity: 0,
            purchaseShortageQuantity: 400,
          }),
        ],
      }),
    );
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('beef', '牛肉', 1000, 'order-beef-extra', {
        cost: 10,
        procurementSkuId: 'sku-premium',
        procurementSkuName: '商超牛肉',
      }),
    );

    const result = await service.addOrdersToPurchaseList(
      'purchase-list-1',
      ['order-beef-extra'],
      'admin-1',
    );

    expect(result.updatedItems).toHaveLength(0);
    expect(result.newItems).toHaveLength(1);
    expect(result.purchaseList.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'item-beef-wholesale',
          procurementSkuId: 'sku-wholesale',
          quantityNeeded: 400,
        }),
        expect.objectContaining({
          ingredientId: 'beef',
          procurementSkuId: 'sku-premium',
          procurementSkuName: '商超牛肉',
          quantityNeeded: 1000,
          grossQuantityNeeded: 1000,
          purchaseShortageQuantity: 1000,
        }),
      ]),
    );
  });

  it('records order status history when adding orders to an existing purchase list', async () => {
    const {
      service,
      orderRepository,
      purchaseListRepository,
      statusHistoryRepository,
    } = await createService();
    purchaseListRepository.findById.mockResolvedValue(
      makePendingPurchaseList(),
    );
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('beef', '牛肉', 1000, 'order-beef-extra'),
    );

    await service.addOrdersToPurchaseList(
      'purchase-list-1',
      ['order-beef-extra'],
      'admin-1',
    );

    expect(statusHistoryRepository.append).toHaveBeenCalledWith(
      'order-beef-extra',
      OrderStatus.PAID,
      OrderStatus.PURCHASING,
      'staff',
      'admin-1',
      expect.objectContaining({
        purchaseListId: 'purchase-list-1',
        triggeredBy: 'purchase_list_order_addition',
      }),
    );
  });

  it('marks supplement items as no purchase by default in a generated order-demand list', async () => {
    const { service } = await createService({
      orders: [
        makePaidOrder('fish-oil', '鱼油', 30, 'order-fish-oil', {
          unit: 'G',
          cost: 30,
          type: 'SUPPLEMENT',
        }),
      ],
      availability: new Map(),
    });

    const result: any = await service.generatePurchaseList(
      { startDate: '2026-04-20' },
      'admin-1',
    );

    expect(result.purchaseList.items).toEqual([
      expect.objectContaining({
        ingredientId: 'fish-oil',
        type: 'SUPPLEMENT',
        noPurchaseNeeded: true,
        noPurchaseReason: '补剂默认无需采购',
      }),
    ]);
  });

  it('keeps food items as needing purchase in a generated order-demand list', async () => {
    const { service } = await createService({
      orders: [makePaidOrder('beef', '牛肉', 3000)],
    });

    const result: any = await service.generatePurchaseList(
      { startDate: '2026-04-20' },
      'admin-1',
    );

    expect(result.purchaseList.items).toEqual([
      expect.objectContaining({
        ingredientId: 'beef',
        type: 'FOOD',
        noPurchaseNeeded: false,
      }),
    ]);
  });

  it('keeps the supplement no-purchase default when merging new orders', async () => {
    const { service, orderRepository, purchaseListRepository } =
      await createService();
    const supplementList = new PurchaseList({
      id: 'purchase-list-1',
      targetDate: new Date('2026-04-20T12:00:00.000Z'),
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 30,
      itemCount: 1,
      createdById: 'admin-1',
      sourceOrderIds: ['order-fish-oil'],
      items: [
        new PurchaseItem({
          id: 'item-fish-oil',
          purchaseListId: 'purchase-list-1',
          ingredientId: 'fish-oil',
          ingredientName: '鱼油',
          type: 'SUPPLEMENT',
          quantityNeeded: 30,
          quantityUnit: 'G',
          estimatedCost: 30,
          noPurchaseNeeded: true,
          noPurchaseReason: '补剂默认无需采购',
        }),
      ],
    });
    purchaseListRepository.findById.mockResolvedValue(supplementList);
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('fish-oil', '鱼油', 20, 'order-fish-oil-extra', {
        unit: 'G',
        cost: 20,
        type: 'SUPPLEMENT',
      }),
    );

    const result = await service.addOrdersToPurchaseList(
      'purchase-list-1',
      ['order-fish-oil-extra'],
      'admin-1',
    );

    expect(result.updatedItems).toEqual([
      expect.objectContaining({
        ingredientId: 'fish-oil',
        noPurchaseNeeded: true,
        noPurchaseReason: '补剂默认无需采购',
      }),
    ]);
  });

  it('does not re-mark a supplement as no purchase after the buyer cancelled it', async () => {
    const { service, orderRepository, purchaseListRepository } =
      await createService();
    const cancelledSupplementList = new PurchaseList({
      id: 'purchase-list-1',
      targetDate: new Date('2026-04-20T12:00:00.000Z'),
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 30,
      itemCount: 1,
      createdById: 'admin-1',
      sourceOrderIds: ['order-fish-oil'],
      items: [
        new PurchaseItem({
          id: 'item-fish-oil',
          purchaseListId: 'purchase-list-1',
          ingredientId: 'fish-oil',
          ingredientName: '鱼油',
          type: 'SUPPLEMENT',
          quantityNeeded: 30,
          quantityUnit: 'G',
          estimatedCost: 30,
          noPurchaseNeeded: false,
        }),
      ],
    });
    purchaseListRepository.findById.mockResolvedValue(
      cancelledSupplementList,
    );
    orderRepository.findById.mockResolvedValue(
      makePaidOrder('fish-oil', '鱼油', 20, 'order-fish-oil-extra', {
        unit: 'G',
        cost: 20,
        type: 'SUPPLEMENT',
      }),
    );

    const result = await service.addOrdersToPurchaseList(
      'purchase-list-1',
      ['order-fish-oil-extra'],
      'admin-1',
    );

    expect(result.updatedItems).toEqual([
      expect.objectContaining({
        ingredientId: 'fish-oil',
        noPurchaseNeeded: false,
        noPurchaseReason: null,
      }),
    ]);
  });

  it('excludes PAID orders with full or cancellation refunds while keeping partially refunded orders', async () => {
    const activeOrder = makePaidOrder('beef', '牛肉', 2000, 'order-active', {
      amountTotal: 162.47,
    });
    const partialOnlineRefundOrder = makePaidOrder(
      'beef',
      '牛肉',
      1000,
      'order-partial-online',
      { amountTotal: 215.73 },
    );
    const partialOfflineRefundOrder = makePaidOrder(
      'beef',
      '牛肉',
      500,
      'order-partial-offline',
      { amountTotal: 177.77 },
    );
    const fullRefundOrder = makePaidOrder(
      'spinach',
      '菠菜',
      600,
      'order-full-refund',
      { amountTotal: 191.96 },
    );
    const customerCancelOrder = makePaidOrder(
      'spinach',
      '菠菜',
      400,
      'order-customer-cancel',
      { amountTotal: 180 },
    );
    const combinedFullRefundOrder = makePaidOrder(
      'spinach',
      '菠菜',
      300,
      'order-combined-full-refund',
      { amountTotal: 200 },
    );

    prismaMock.orderRefundRecord = {
      findMany: jest.fn().mockResolvedValue([
        {
          orderId: 'order-partial-online',
          amount: 23,
          totalAmount: 215.73,
          source: 'ADMIN_RETRY',
        },
        {
          orderId: 'order-full-refund',
          amount: 191.96,
          totalAmount: 191.96,
          source: 'ADMIN_RETRY',
        },
        {
          orderId: 'order-customer-cancel',
          amount: 180,
          totalAmount: 180,
          source: 'CUSTOMER_CANCEL',
        },
        {
          orderId: 'order-combined-full-refund',
          amount: 23,
          totalAmount: 200,
          source: 'ADMIN_RETRY',
        },
      ]),
    };
    prismaMock.orderOfflineRefund = {
      findMany: jest.fn().mockResolvedValue([
        { orderId: 'order-partial-offline', amount: 23 },
        { orderId: 'order-combined-full-refund', amount: 177 },
      ]),
    };

    const { service, purchaseListRepository } = await createService({
      orders: [
        activeOrder,
        partialOnlineRefundOrder,
        partialOfflineRefundOrder,
        fullRefundOrder,
        customerCancelOrder,
        combinedFullRefundOrder,
      ],
      availability: new Map([
        [
          'beef',
          {
            ingredientId: 'beef',
            onHandQuantityG: 0,
            allocatedQuantityG: 0,
            availableQuantityG: 0,
          },
        ],
      ]),
    });

    try {
      const result = await service.generatePurchaseList(
        { startDate: '2026-04-20' },
        'admin-1',
      );

      const savedList = purchaseListRepository.save.mock.calls[0][0];
      expect(savedList.sourceOrderIds).toEqual([
        'order-active',
        'order-partial-online',
        'order-partial-offline',
      ]);
      expect(result.purchaseList?.items).toEqual([
        expect.objectContaining({
          ingredientId: 'beef',
          quantityNeeded: 3500,
        }),
      ]);
      expect(activeOrder.transitionTo).toHaveBeenCalledWith(
        OrderStatus.PURCHASING,
      );
      expect(partialOnlineRefundOrder.transitionTo).toHaveBeenCalledWith(
        OrderStatus.PURCHASING,
      );
      expect(partialOfflineRefundOrder.transitionTo).toHaveBeenCalledWith(
        OrderStatus.PURCHASING,
      );
      expect(fullRefundOrder.transitionTo).not.toHaveBeenCalled();
      expect(customerCancelOrder.transitionTo).not.toHaveBeenCalled();
      expect(combinedFullRefundOrder.transitionTo).not.toHaveBeenCalled();
    } finally {
      delete prismaMock.orderRefundRecord;
      delete prismaMock.orderOfflineRefund;
    }
  });

  it('allows adding a partially refunded PAID order to a pending purchase list while blocking full-refund orders', async () => {
    const partialOrder = makePaidOrder('beef', '牛肉', 1000, 'order-partial', {
      amountTotal: 215.73,
    });
    const fullRefundOrder = makePaidOrder('spinach', '菠菜', 600, 'order-full', {
      amountTotal: 191.96,
    });
    prismaMock.orderRefundRecord = {
      findMany: jest.fn().mockImplementation(async ({ where }: any) => {
        const ids: string[] = where?.orderId?.in ?? [];
        const rows = [];
        if (ids.includes('order-partial')) {
          rows.push({
            orderId: 'order-partial',
            amount: 23,
            totalAmount: 215.73,
            source: 'ADMIN_RETRY',
          });
        }
        if (ids.includes('order-full')) {
          rows.push({
            orderId: 'order-full',
            amount: 191.96,
            totalAmount: 191.96,
            source: 'ADMIN_RETRY',
          });
        }
        return rows;
      }),
    };
    prismaMock.orderOfflineRefund = {
      findMany: jest.fn().mockResolvedValue([]),
    };

    const { service, orderRepository, purchaseListRepository } =
      await createService({
        availability: new Map([
          [
            'beef',
            {
              ingredientId: 'beef',
              onHandQuantityG: 0,
              allocatedQuantityG: 0,
              availableQuantityG: 0,
            },
          ],
        ]),
      });
    purchaseListRepository.findById.mockResolvedValue(
      makePendingPurchaseList(),
    );
    orderRepository.findById.mockImplementation(async (id: string) => {
      if (id === 'order-partial') return partialOrder;
      if (id === 'order-full') return fullRefundOrder;
      return null;
    });

    try {
      const added = await service.addOrdersToPurchaseList(
        'purchase-list-1',
        ['order-partial'],
        'admin-1',
      );
      expect(added.addedCount).toBe(1);
      expect(partialOrder.transitionTo).toHaveBeenCalledWith(
        OrderStatus.PURCHASING,
      );

      await expect(
        service.addOrdersToPurchaseList(
          'purchase-list-1',
          ['order-full'],
          'admin-1',
        ),
      ).rejects.toThrow('选中订单正在全额退款或已全额退款，无法追加到采购清单');
    } finally {
      delete prismaMock.orderRefundRecord;
      delete prismaMock.orderOfflineRefund;
    }
  });
  describe('D4 net ordering', () => {
    const netService: any = new PurchasingService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      prismaMock,
      undefined,
    );

    it('在途只减缺口：需求 5、现存 1、在途 3 → 还差 1', () => {
      const result = (netService as any).applyInventoryOffset({
        requirement: {
          ingredientId: 'i1',
          ingredientName: '冷冻三文鱼',
          type: 'FOOD',
          quantityNeeded: 5,
          quantityUnit: 'kg',
          estimatedCost: 0,
          ingredientBaseUnit: 'G',
        },
        ingredient: {
          procurementStrategy: 'DAILY_PURCHASE',
          purchaseToBaseRatio: 1000,
        },
        availability: {
          onHandQuantityG: 1000,
          allocatedQuantityG: 0,
          availableQuantityG: 1000,
          inTransitQuantityG: 3000,
        },
        usesInventoryOverride: true,
        useInTransit: true,
      });

      expect(result.purchaseShortageQuantity).toBe(1);
      expect(result.inTransitQuantity).toBe(3);
    });

    it('超额占用时可用按 0 算，在途只抵扣缺口：需求 5、现存 2、已占 2、在途 3 → 还差 2', () => {
      const result = (netService as any).applyInventoryOffset({
        requirement: {
          ingredientId: 'i1',
          ingredientName: '冷冻三文鱼',
          type: 'FOOD',
          quantityNeeded: 5,
          quantityUnit: 'kg',
          estimatedCost: 0,
          ingredientBaseUnit: 'G',
        },
        ingredient: {
          procurementStrategy: 'DAILY_PURCHASE',
          purchaseToBaseRatio: 1000,
        },
        availability: {
          onHandQuantityG: 2000,
          allocatedQuantityG: 2000,
          availableQuantityG: 0,
          inTransitQuantityG: 3000,
        },
        usesInventoryOverride: true,
        useInTransit: true,
      });

      expect(result.purchaseShortageQuantity).toBe(2);
    });

    it('重算时排除当前采购单，避免把自己当在途', async () => {
      prismaMock.purchaseItem.findMany.mockResolvedValue([]);
      prismaMock.procurementSku.findMany.mockResolvedValue([]);
      const inventoryService = new InventoryService(
        {
          getCurrentBalanceByIngredient: jest.fn().mockResolvedValue(0),
        } as any,
        {} as any,
        prismaMock,
      );

      await (inventoryService as any).getInTransitByIngredientIds(
        ['i1'],
        {
          start: new Date('2026-04-20T00:00:00.000Z'),
          end: new Date('2026-04-20T23:59:59.999Z'),
        },
        'list-1',
      );

      expect(prismaMock.purchaseItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            purchaseList: expect.objectContaining({
              id: { not: 'list-1' },
            }),
          }),
        }),
      );
    });

    it('补货单没有 shortage 时按 quantityNeeded 统计在途', async () => {
      prismaMock.purchaseItem.findMany.mockResolvedValue([
        {
          ingredientId: 'i1',
          procurementSkuId: 'sku-1',
          purchaseShortageQuantity: null,
          quantityNeeded: 2,
          ingredient: { purchaseToBaseRatio: 1000 },
        },
      ]);
      prismaMock.procurementSku.findMany.mockResolvedValue([
        { id: 'sku-1', purchaseToBaseRatio: 1000 },
      ]);
      const inventoryService = new InventoryService(
        {
          getCurrentBalanceByIngredient: jest.fn().mockResolvedValue(0),
        } as any,
        {} as any,
        prismaMock,
      );

      const map = await (inventoryService as any).getInTransitByIngredientIds(
        ['i1'],
        {
          start: new Date('2026-04-20T00:00:00.000Z'),
          end: new Date('2026-04-20T23:59:59.999Z'),
        },
        undefined,
        true,
      );

      expect(map.get('i1')).toBe(2000);
    });

    it('在途只认待处理的订单需求采购单', async () => {
      prismaMock.purchaseItem.findMany.mockResolvedValue([
        {
          ingredientId: 'i1',
          procurementSkuId: 'sku-1',
          purchaseShortageQuantity: 2,
          ingredient: { purchaseToBaseRatio: 1000 },
        },
      ]);
      prismaMock.procurementSku.findMany.mockResolvedValue([
        { id: 'sku-1', purchaseToBaseRatio: 1000 },
      ]);

      prismaMock.inventoryAllocationLine = {
        groupBy: jest.fn().mockResolvedValue([]),
      };
      const inventoryService = new InventoryService(
        {
          getCurrentBalanceByIngredient: jest.fn().mockResolvedValue(0),
        } as any,
        {} as any,
        prismaMock,
      );
      const map = await (inventoryService as any).getInTransitByIngredientIds(
        ['i1'],
        {
          start: new Date('2026-04-20T00:00:00.000Z'),
          end: new Date('2026-04-20T23:59:59.999Z'),
        },
      );

      expect(map.get('i1')).toBe(2000);
      expect(prismaMock.purchaseItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            purchaseList: expect.objectContaining({
              status: 'PENDING',
              kind: 'ORDER_DEMAND',
            }),
          }),
        }),
      );
    });
  });
});
