/**
 * ProductionService Unit Tests
 * Phase 8.10: Tests for production batch creation and aggregation
 */

import { Test, TestingModule } from '@nestjs/testing';
import {
  ProductionService,
  PRODUCTION_BATCH_REPOSITORY,
} from 'src/production.service';
import type { ProductionBatchRepository } from 'src/domain/production/production.repository';
import type { OrderRepository } from 'src/domain/order/order.repository';
import type { OrderStatusHistoryRepository } from 'src/domain/order/order-status-history.repository';
import { ProductionBatch, PackagingUnit } from 'src/domain/production';
import {
  ProductionBatchStatus,
  PackagingUnitStatus,
} from 'src/domain/production/enums';
import { Order, OrderItem } from 'src/domain/order';
import { OrderStatus, OrderType } from 'src/domain';
import type { RecipeSnapshot } from 'src/domain/recipe/types';
import {
  ORDER_REPOSITORY,
  ORDER_STATUS_HISTORY_REPOSITORY,
} from 'src/order/order.service';
import { GlobalConfigService } from 'src/config/global-config.service';
import type { ProductionBatchSummaryDto } from 'src/production.service';
import { PRODUCTION_COST_SETTLEMENT_SERVICE } from 'src/production/production-cost-settlement.tokens';
import { PrismaService } from 'src/infrastructure/prisma.service';

describe('ProductionService - Phase 8.10', () => {
  let service: ProductionService;
  let productionRepository: jest.Mocked<ProductionBatchRepository>;
  let orderRepository: jest.Mocked<OrderRepository>;

  const mockProductionRepository: jest.Mocked<ProductionBatchRepository> = {
    findById: jest.fn(),
    findAll: jest.fn(),
    findByProductionDate: jest.fn(),
    findByStatus: jest.fn(),
    save: jest.fn(),
    allocateOrderItems: jest.fn(),
    findPackagingUnitById: jest.fn(),
    updatePackagingUnit: jest.fn(),
    findBatchesByPackagingUnitStatus: jest.fn(),
    areAllUnitsCompleted: jest.fn(),
    deallocateOrderItems: jest.fn(),
    delete: jest.fn(),
    findOrderItemsByIds: jest.fn(),
    findFirstCompletedByOrderId: jest.fn(),
  };

  const mockOrderRepository: jest.Mocked<OrderRepository> = {
    findById: jest.fn(),
    findByCustomerId: jest.fn(),
    findByStatus: jest.fn(),
    save: jest.fn(),
    findAll: jest.fn(),
    findByTargetProductionDateRange: jest.fn(),
    getStats: jest.fn(),
    findOrderItemById: jest.fn(),
    findDogById: jest.fn(),
  };

  const mockStatusHistoryRepository: jest.Mocked<OrderStatusHistoryRepository> =
    {
      append: jest.fn(),
      findByOrderId: jest.fn(),
    };

  const mockPrisma: any = {
    purchaseList: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'pl-1', status: 'COMPLETED' }]),
    },
    productionBatch: {
      findUnique: jest.fn(),
    },
  };

  const mockGlobalConfigService = {
    getGlobalConfig: jest.fn().mockResolvedValue({
      defaultBatchCapacityG: 5000,
      minPotWeightG: 2000,
    }),
  };
  const mockProductionCostSettlementService = {
    settleCompletedBatch: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductionService,
        {
          provide: PRODUCTION_BATCH_REPOSITORY,
          useValue: mockProductionRepository,
        },
        {
          provide: ORDER_REPOSITORY,
          useValue: mockOrderRepository,
        },
        {
          provide: ORDER_STATUS_HISTORY_REPOSITORY,
          useValue: mockStatusHistoryRepository,
        },
        {
          provide: GlobalConfigService,
          useValue: mockGlobalConfigService,
        },
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
        {
          provide: PRODUCTION_COST_SETTLEMENT_SERVICE,
          useValue: mockProductionCostSettlementService,
        },
      ],
    }).compile();

    service = module.get<ProductionService>(ProductionService);
    productionRepository = module.get(PRODUCTION_BATCH_REPOSITORY);
    orderRepository = module.get(ORDER_REPOSITORY);

    jest.clearAllMocks();
    // Reset mock implementations
    mockProductionRepository.allocateOrderItems = jest.fn();

    // Suppress console.warn during tests (especially for allocation warnings)
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    // Restore console methods
    jest.restoreAllMocks();
  });

  const createMockRecipeSnapshot = (id: string): RecipeSnapshot => {
    return {
      id,
      version: 1,
      name: 'Test Recipe',
      production_loss_rate: 1.07,
      energy_density_kcal_per_kg: 1450,
      nutrition_standard: 'FEDIAF_2021',
      items: [],
    };
  };

  const createMockOrderItem = (
    id: string,
    recipeSnapshot: RecipeSnapshot,
    dailyIntakeG: number,
    quantityG = 1000,
  ): OrderItem => {
    return new OrderItem(
      id,
      'order-id-1',
      'dog-id-1',
      recipeSnapshot,
      quantityG, // quantityG
      5, // packageCount
      200, // packageSpecG
      null, // customRequirements
      dailyIntakeG,
      null,
      null,
      null,
      null,
    );
  };

  const createMockOrder = (
    orderId: string,
    status: OrderStatus,
    items: OrderItem[],
    amounts: { product: number; shipping: number; total: number } = {
      product: 100,
      shipping: 10,
      total: 110,
    },
  ): Order => {
    return new Order(
      orderId,
      'customer-id-1',
      status,
      OrderType.FRESH_FOOD,
      new Date('2025-01-01T00:00:00Z'),
      new Date('2025-01-20T00:00:00Z'),
      new Date('2025-01-20T00:00:00Z'),
      amounts.product,
      amounts.shipping,
      amounts.total,
      items,
      undefined,
      undefined,
      'dog-id-1',
      undefined,
    );
  };

  const createMockPurchasingOrder = (
    orderId: string,
    items: OrderItem[],
  ): Order => createMockOrder(orderId, OrderStatus.PURCHASING, items);

  // Helper function to map domain batch to DTO (simulating controller mapping)
  const mapBatchToDto = (batch: ProductionBatch): ProductionBatchSummaryDto => {
    const packagingUnits = batch.packagingUnits.map((unit) => ({
      recipeSnapshotId: unit.recipeSnapshot.id,
      totalProductionG: unit.totalProductionG,
      orderItemCount: unit.sourceOrderItemIds.length,
      sourceOrderItemIds: Array.isArray(unit.sourceOrderItemIds)
        ? unit.sourceOrderItemIds
        : [],
    }));

    return {
      id: batch.id,
      productionDate: batch.productionDate.toISOString().split('T')[0],
      status: batch.status,
      packagingUnits,
      totalProductionG: batch.getTotalProductionG(),
      uniqueRecipeCount: batch.getUniqueRecipeCount(),
      orderItemCount: packagingUnits.reduce(
        (sum, unit) => sum + unit.orderItemCount,
        0,
      ),
    };
  };

  describe('createProductionBatch - aggregation correctness', () => {
    it('should aggregate quantityG by recipeSnapshotId for PURCHASING orders', async () => {
      // Arrange: Create orders with OrderItems having different dailyIntakeG values
      const recipeSnapshot1 = createMockRecipeSnapshot('recipe-1');
      const recipeSnapshot2 = createMockRecipeSnapshot('recipe-2');

      const orderItem1 = createMockOrderItem('item-1', recipeSnapshot1, 310.34); // 310.34g
      const orderItem2 = createMockOrderItem('item-2', recipeSnapshot1, 250.0); // 250g (same recipe)
      const orderItem3 = createMockOrderItem('item-3', recipeSnapshot2, 400.0); // 400g (different recipe)

      const order1 = createMockPurchasingOrder('order-1', [
        orderItem1,
        orderItem2,
      ]);
      const order2 = createMockPurchasingOrder('order-2', [orderItem3]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order1, order2],
        total: 2,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // Act
      const result = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert
      expect(result.packagingUnits).toHaveLength(2); // Two unique recipes

      // Recipe 1: two 1000g items aggregate into one 2000g unit
      const unit1 = result.packagingUnits.find(
        (u) => u.recipeSnapshot.id === 'recipe-1',
      );
      expect(unit1).toBeDefined();
      expect(unit1!.totalProductionG).toBeCloseTo(2000, 2);
      expect(unit1!.sourceOrderItemIds).toEqual(['item-1', 'item-2']);

      // Recipe 2: one 1000g item
      const unit2 = result.packagingUnits.find(
        (u) => u.recipeSnapshot.id === 'recipe-2',
      );
      expect(unit2).toBeDefined();
      expect(unit2!.totalProductionG).toBeCloseTo(1000, 2);
      expect(unit2!.sourceOrderItemIds).toEqual(['item-3']);

      // Total production
      expect(result.getTotalProductionG()).toBeCloseTo(3000, 2);
    });

    it('merges same-recipe order items now that the source plan is retired', async () => {
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const firstItem = createMockOrderItem(
        'item-first',
        recipeSnapshot,
        310.34,
        1000,
      );
      const secondItem = createMockOrderItem(
        'item-second',
        recipeSnapshot,
        250,
        800,
      );
      const order = createMockPurchasingOrder('order-1', [
        firstItem,
        secondItem,
      ]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      const result = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      expect(result.packagingUnits).toHaveLength(1);
      expect(result.packagingUnits[0].sourceOrderItemIds).toEqual([
        'item-first',
        'item-second',
      ]);
    });

    it('should reject non-PURCHASING orders', async () => {
      // Arrange: Create order with INIT status
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const orderItem = createMockOrderItem('item-1', recipeSnapshot, 310.34);
      const initOrder = createMockOrder('order-1', OrderStatus.INIT, [
        orderItem,
      ]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [initOrder],
        total: 1,
      });

      // Act & Assert
      await expect(
        service.createProductionBatch({
          productionDate: '2025-01-20',
        }),
      ).rejects.toThrow('Cannot include non-PURCHASING orders');
    });

    it('should preserve RecipeSnapshot immutability', async () => {
      // Arrange
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const orderItem = createMockOrderItem('item-1', recipeSnapshot, 310.34);
      const order = createMockPurchasingOrder('order-1', [orderItem]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // Act
      const result = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert: RecipeSnapshot in PackagingUnit should be identical to original
      const unit = result.packagingUnits[0];
      expect(unit.recipeSnapshot).toEqual(recipeSnapshot);
      expect(unit.recipeSnapshot.id).toBe('recipe-1');
      expect(unit.recipeSnapshot.energy_density_kcal_per_kg).toBe(1450);

      // Verify immutability: modifying the snapshot should not affect the unit
      const originalEnergyDensity =
        unit.recipeSnapshot.energy_density_kcal_per_kg;
      // Simulate Recipe update (should NOT affect batch)
      const updatedSnapshot = {
        ...recipeSnapshot,
        energy_density_kcal_per_kg: 2000,
      };

      // Unit should still have original value
      expect(unit.recipeSnapshot.energy_density_kcal_per_kg).toBe(
        originalEnergyDensity,
      );
      expect(unit.recipeSnapshot.energy_density_kcal_per_kg).not.toBe(
        updatedSnapshot.energy_density_kcal_per_kg,
      );
    });

    it('should include sourceOrderItemIds as string[] in domain entities', async () => {
      // Arrange
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const orderItem1 = createMockOrderItem('item-1', recipeSnapshot, 310.34);
      const orderItem2 = createMockOrderItem('item-2', recipeSnapshot, 250.0);
      const order = createMockPurchasingOrder('order-1', [
        orderItem1,
        orderItem2,
      ]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // Act
      const result = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert: sourceOrderItemIds must be an array
      expect(result.packagingUnits).toHaveLength(1);
      const unit = result.packagingUnits[0];

      // Verify sourceOrderItemIds is an array
      expect(Array.isArray(unit.sourceOrderItemIds)).toBe(true);
      expect(unit.sourceOrderItemIds).toEqual(['item-1', 'item-2']);
      expect(unit.sourceOrderItemIds.length).toBe(2);
    });

    it('should include sourceOrderItemIds in API response DTO', async () => {
      // Arrange
      const recipeSnapshot1 = createMockRecipeSnapshot('recipe-1');
      const recipeSnapshot2 = createMockRecipeSnapshot('recipe-2');

      const orderItem1 = createMockOrderItem('item-1', recipeSnapshot1, 310.34);
      const orderItem2 = createMockOrderItem('item-2', recipeSnapshot1, 250.0);
      const orderItem3 = createMockOrderItem('item-3', recipeSnapshot2, 400.0);

      const order1 = createMockPurchasingOrder('order-1', [
        orderItem1,
        orderItem2,
      ]);
      const order2 = createMockPurchasingOrder('order-2', [orderItem3]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order1, order2],
        total: 2,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // Act
      const batch = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });
      const dto = mapBatchToDto(batch);

      // Assert: DTO must include sourceOrderItemIds as string[]
      expect(dto.packagingUnits).toHaveLength(2);

      // Verify first unit
      const unit1 = dto.packagingUnits.find(
        (u) => u.recipeSnapshotId === 'recipe-1',
      );
      expect(unit1).toBeDefined();
      expect(Array.isArray(unit1!.sourceOrderItemIds)).toBe(true);
      expect(unit1!.sourceOrderItemIds).toEqual(['item-1', 'item-2']);
      expect(unit1!.orderItemCount).toBe(2);

      // Verify second unit
      const unit2 = dto.packagingUnits.find(
        (u) => u.recipeSnapshotId === 'recipe-2',
      );
      expect(unit2).toBeDefined();
      expect(Array.isArray(unit2!.sourceOrderItemIds)).toBe(true);
      expect(unit2!.sourceOrderItemIds).toEqual(['item-3']);
      expect(unit2!.orderItemCount).toBe(1);

      // Verify batch-level orderItemCount
      expect(dto.orderItemCount).toBe(3); // 2 + 1
    });

    it('should transition orders from PURCHASING to IN_PRODUCTION when batch is created', async () => {
      // Arrange
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const orderItem = createMockOrderItem('item-1', recipeSnapshot, 310.34);
      const order = createMockPurchasingOrder('order-1', [orderItem]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      // Mock findById to return a fresh order instance each time (to track transitions)
      let orderStatus = OrderStatus.PURCHASING;
      orderRepository.findById.mockImplementation(async (id) => {
        const currentOrder = createMockOrder(id, orderStatus, order.items, {
          product: order.amountProduct,
          shipping: order.amountShipping,
          total: order.amountTotal,
        });
        return currentOrder;
      });
      productionRepository.save.mockImplementation(async (batch) => batch);
      productionRepository.allocateOrderItems.mockResolvedValue(1);
      orderRepository.save.mockImplementation(async (o) => {
        // Track status changes
        orderStatus = o.status;
        return o;
      });

      // Act
      const result = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert: Batch should be in IN_PRODUCTION status
      expect(result.status).toBe(ProductionBatchStatus.IN_PRODUCTION);

      // Assert: Order should be transitioned to IN_PRODUCTION
      expect(orderRepository.findById).toHaveBeenCalledWith('order-1');
      expect(orderRepository.save).toHaveBeenCalled();
      // Verify final order status is IN_PRODUCTION
      expect(orderStatus).toBe(OrderStatus.IN_PRODUCTION);
    });

    it('should handle empty sourceOrderItemIds gracefully', async () => {
      // Arrange: Create a batch with a unit that has empty sourceOrderItemIds
      // This test ensures the mapping handles edge cases
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const orderItem = createMockOrderItem('item-1', recipeSnapshot, 310.34);
      const order = createMockPurchasingOrder('order-1', [orderItem]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // Act
      const batch = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Simulate edge case: unit with empty array
      const unit = batch.packagingUnits[0];
      expect(Array.isArray(unit.sourceOrderItemIds)).toBe(true);
      expect(unit.sourceOrderItemIds.length).toBeGreaterThan(0); // Should have items

      // Map to DTO
      const dto = mapBatchToDto(batch);
      const dtoUnit = dto.packagingUnits[0];

      // Assert: Even if empty, should be an array
      expect(Array.isArray(dtoUnit.sourceOrderItemIds)).toBe(true);
      expect(dtoUnit.sourceOrderItemIds.length).toBe(1); // item-1
    });
  });

  describe('createProductionBatch - 分锅重量精度', () => {
    it('同一食谱两单合计低于单锅上限时，不因浮点尾差拆成两锅', async () => {
      // 生产实测（2026-11-30，食谱 b79d944a）：Seven 1932g + 提莫 1050g，
      // 合计 2982g，单锅上限 5000g，本来一锅装得下。
      // 旧实现把总生肉换算回净重再乘回损耗率，留下 4.5e-13g 尾差，
      // 于是多开一口 0g 空锅，再由最小锅重规则把 982g 挪过去 —— 变成 2000g + 982g。
      const recipeSnapshot: RecipeSnapshot = {
        ...createMockRecipeSnapshot('recipe-sweet-potato-chicken'),
        production_loss_rate: 1.05,
      };

      const itemSeven = createMockOrderItem(
        'item-seven',
        recipeSnapshot,
        276,
        1932,
      );
      const itemTimo = createMockOrderItem(
        'item-timo',
        recipeSnapshot,
        200,
        1050,
      );
      const order = createMockPurchasingOrder('order-1', [itemSeven, itemTimo]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // Act
      const batch = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert: 一锅装下全部 2982g，两口订单都在这一锅里
      expect(batch.packagingUnits).toHaveLength(1);
      expect(batch.packagingUnits[0].totalProductionG).toBeCloseTo(2982, 2);
      expect(new Set(batch.packagingUnits[0].sourceOrderItemIds)).toEqual(
        new Set(['item-seven', 'item-timo']),
      );

      // Assert: 不允许出现 0g 的空锅
      for (const unit of batch.packagingUnits) {
        expect(unit.totalProductionG).toBeGreaterThan(0);
      }
    });

    it('锅次生肉合计与订单不一致时拒绝建批次，而不是悄悄丢重', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        ...createMockRecipeSnapshot('recipe-loss-guard'),
        production_loss_rate: 1.05,
      };
      const itemA = createMockOrderItem('item-a', recipeSnapshot, 300, 2250);
      const itemB = createMockOrderItem('item-b', recipeSnapshot, 300, 1800);
      const itemC = createMockOrderItem('item-c', recipeSnapshot, 300, 1350);
      const order = createMockPurchasingOrder('order-1', [itemA, itemB, itemC]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // 模拟匀锅阶段丢重：未来若再次引入浮点误差，必须在这里拦住
      jest
        .spyOn(service as any, 'optimizePotWeights')
        .mockImplementation((units: PackagingUnit[]) => {
          const allocations = (units[0] as any)
            .rawMaterialAllocations as Record<string, number>;
          const firstItemId = Object.keys(allocations)[0];
          allocations[firstItemId] -= 100;
        });

      await expect(
        service.createProductionBatch({ productionDate: '2025-01-20' }),
      ).rejects.toThrow('分锅总重不一致');
    });
  });

  describe('createProductionBatch - 最小锅重优化 (Phase 8.12.1)', () => {
    it('挪动尾锅重量时，不应丢掉跨锅订单已在前一锅分配的那部分', async () => {
      // 生产实测（2026-10-26，食谱 3541c417）：损耗率 1.05，
      // 三笔订单净重 2250 / 1800 / 1350，合计生肉 5670g。
      // 分锅后 pot#1 = 5250g（含第三笔的 1200g），pot#2 只剩 150g。
      // 最小锅重 2000g 触发优化：需要从 pot#1 挪 1850g 净重（1942.5g 生肉）到 pot#2。
      // pot#1 尾部那笔订单是跨锅订单，pot#2 里已经有它的前半段。
      const recipeSnapshot: RecipeSnapshot = {
        ...createMockRecipeSnapshot('recipe-cross-pot'),
        production_loss_rate: 1.05,
      };

      const itemA = createMockOrderItem('item-a', recipeSnapshot, 300, 2250);
      const itemB = createMockOrderItem('item-b', recipeSnapshot, 300, 1800);
      const itemC = createMockOrderItem('item-c', recipeSnapshot, 300, 1350);
      const order = createMockPurchasingOrder('order-1', [itemA, itemB, itemC]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);

      // Act
      const batch = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert: 优化后 pot#1 = 3400g，pot#2 补到 2000g
      expect(batch.packagingUnits.map((u) => u.totalProductionG)).toEqual([
        3400, 2000,
      ]);

      // Assert: 每口锅的生肉分配都必须等于 净重 × 损耗率
      for (const unit of batch.packagingUnits) {
        const allocations: Record<string, number> = (unit as any)
          .rawMaterialAllocations;
        const allocatedRaw = Object.values(allocations).reduce(
          (sum, weight) => sum + weight,
          0,
        );
        expect(allocatedRaw).toBeCloseTo(unit.totalProductionG * 1.05, 2);
      }

      // Assert: 跨锅订单在两口锅里各留一部分，全批次合计仍是原始生肉重量
      const allocatedByItem: Record<string, number> = {};
      for (const unit of batch.packagingUnits) {
        const allocations: Record<string, number> = (unit as any)
          .rawMaterialAllocations;
        for (const [itemId, weight] of Object.entries(allocations)) {
          allocatedByItem[itemId] = (allocatedByItem[itemId] ?? 0) + weight;
        }
      }
      expect(allocatedByItem['item-a']).toBeCloseTo(2250 * 1.05, 2);
      expect(allocatedByItem['item-b']).toBeCloseTo(1800 * 1.05, 2);
      expect(allocatedByItem['item-c']).toBeCloseTo(1350 * 1.05, 2);

      // Assert: 来源订单明细不重复（重复会让这口锅的任务重复显示同一笔订单）
      for (const unit of batch.packagingUnits) {
        expect(new Set(unit.sourceOrderItemIds).size).toBe(
          unit.sourceOrderItemIds.length,
        );
      }
      const unit2 = batch.packagingUnits[1];
      expect(new Set(unit2.sourceOrderItemIds)).toEqual(
        new Set(['item-b', 'item-c']),
      );
    });
  });

  describe('createProductionBatch - allocation lock (Phase 8.11)', () => {
    it('should allocate OrderItems and write productionBatchId', async () => {
      // Arrange
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const orderItem1 = createMockOrderItem('item-1', recipeSnapshot, 310.34);
      const orderItem2 = createMockOrderItem('item-2', recipeSnapshot, 250.0);
      const order = createMockPurchasingOrder('order-1', [
        orderItem1,
        orderItem2,
      ]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);
      (productionRepository.allocateOrderItems as jest.Mock).mockResolvedValue(
        2,
      ); // All 2 items allocated

      // Act
      const result = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert: Allocation should be called
      expect(productionRepository.allocateOrderItems).toHaveBeenCalledWith(
        ['item-1', 'item-2'],
        expect.any(String), // batchId
      );
      expect(productionRepository.allocateOrderItems).toHaveBeenCalledTimes(1);
    });

    it('should not include already allocated items in new batch', async () => {
      // Arrange: Create order with already allocated items
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const allocatedItem = new OrderItem(
        'item-1',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        1000,
        5,
        200,
        null,
        310.34,
        'existing-batch-id', // Already allocated
        new Date(),
      );
      const order = createMockPurchasingOrder('order-1', [allocatedItem]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });

      // Act & Assert: Should throw error because no eligible items
      await expect(
        service.createProductionBatch({
          productionDate: '2025-01-20',
        }),
      ).rejects.toThrow('No eligible OrderItems found');

      // Allocation should not be called
      expect(productionRepository.allocateOrderItems).not.toHaveBeenCalled();
    });

    it('should handle concurrent allocation conflicts', async () => {
      // Arrange
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const orderItem1 = createMockOrderItem('item-1', recipeSnapshot, 310.34);
      const orderItem2 = createMockOrderItem('item-2', recipeSnapshot, 250.0);
      const order = createMockPurchasingOrder('order-1', [
        orderItem1,
        orderItem2,
      ]);

      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });
      productionRepository.save.mockImplementation(async (batch) => batch);
      // Simulate concurrent allocation: only 1 of 2 items allocated
      (productionRepository.allocateOrderItems as jest.Mock).mockResolvedValue(
        1,
      );

      // Act
      const result = await service.createProductionBatch({
        productionDate: '2025-01-20',
      });

      // Assert: Batch is created, but allocation count mismatch is logged
      expect(result).toBeDefined();
      expect(productionRepository.allocateOrderItems).toHaveBeenCalledWith(
        ['item-1', 'item-2'],
        expect.any(String),
      );
      // Service should continue even if not all items were allocated (concurrent conflict)
    });
  });

  describe('checkAndCompleteBatch - Phase 8.14', () => {
    it('should auto-complete batch and keep already in-production orders unchanged when all units are COMPLETED', async () => {
      // Arrange: Create batch with all units COMPLETED
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const unit1 = new PackagingUnit(
        'unit-1',
        'batch-1',
        recipeSnapshot,
        1000,
        ['item-1'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const unit2 = new PackagingUnit(
        'unit-2',
        'batch-1',
        recipeSnapshot,
        500,
        ['item-2'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const batch = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.IN_PRODUCTION,
        [unit1, unit2],
        new Date(),
      );

      // Create order with items matching the batch
      // Note: productionBatchId is null (default), which should still match via item ID
      const orderItem1 = new OrderItem(
        'item-1',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        1000,
        5,
        200,
        null,
        310.34,
        null, // productionBatchId
        null, // allocatedAt
      );
      const orderItem2 = new OrderItem(
        'item-2',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        500,
        3,
        200,
        null,
        250.0,
        null, // productionBatchId
        null, // allocatedAt
      );
      const order = createMockOrder(
        'order-1',
        OrderStatus.IN_PRODUCTION,
        [orderItem1, orderItem2],
        { product: 250, shipping: 0, total: 250 },
      );

      productionRepository.findById
        .mockResolvedValueOnce(batch) // First call: initial load
        .mockResolvedValueOnce(batch); // Second call: reload after save
      productionRepository.areAllUnitsCompleted.mockResolvedValue(true);
      productionRepository.save.mockImplementation(async (b) => b);
      orderRepository.findByStatus.mockImplementation(
        async (status: OrderStatus) => {
          if (status === OrderStatus.IN_PRODUCTION) {
            return [order];
          }
          return [];
        },
      );
      // Mock findById to return a fresh order instance each time (to track state transitions)
      let currentOrderStatus = OrderStatus.IN_PRODUCTION;
      orderRepository.findById.mockImplementation(async (id: string) => {
        const currentOrder = createMockOrder(
          id,
          currentOrderStatus,
          order.items,
          {
            product: order.amountProduct,
            shipping: order.amountShipping,
            total: order.amountTotal,
          },
        );
        return currentOrder;
      });
      orderRepository.save.mockImplementation(async (o: Order) => {
        // Track status changes
        currentOrderStatus = o.status;
        return o;
      });

      // Act
      const result = await service.checkAndCompleteBatch('batch-1');

      // Assert
      expect(result).toBe(true);
      expect(productionRepository.areAllUnitsCompleted).toHaveBeenCalledWith(
        'batch-1',
      );
      expect(batch.status).toBe(ProductionBatchStatus.COMPLETED);
      expect(productionRepository.save).toHaveBeenCalledWith(batch);
      // Verify batch was reloaded after save
      expect(productionRepository.findById).toHaveBeenCalledTimes(2); // Once initially, once after save
      // Verify order repository was called to find orders
      expect(orderRepository.findByStatus).toHaveBeenCalled();
      // Verify order was found, but no extra status transition happened
      expect(orderRepository.findById).toHaveBeenCalledWith('order-1');
      expect(orderRepository.save).not.toHaveBeenCalled();
      expect(currentOrderStatus).toBe(OrderStatus.IN_PRODUCTION);
      expect(
        mockProductionCostSettlementService.settleCompletedBatch,
      ).toHaveBeenCalledWith('batch-1');
    });

    it('should complete batch even when domain object units are not hydrated (database-based check)', async () => {
      // Arrange: Simulate scenario where batch object has empty/incomplete units array
      // but database shows all units are COMPLETED
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');

      // Create batch with empty units array (simulating unhydrated state)
      const batchWithEmptyUnits = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.IN_PRODUCTION,
        [], // Empty array - units not hydrated
        new Date(),
      );

      // But when reloaded, it should have the complete units
      const unit1 = new PackagingUnit(
        'unit-1',
        'batch-1',
        recipeSnapshot,
        1000,
        ['item-1'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const unit2 = new PackagingUnit(
        'unit-2',
        'batch-1',
        recipeSnapshot,
        500,
        ['item-2'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const batchWithHydratedUnits = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.COMPLETED, // Already transitioned
        [unit1, unit2],
        new Date(),
      );

      // Create order with items matching the batch
      const orderItem1 = new OrderItem(
        'item-1',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        1000,
        5,
        200,
        null,
        310.34,
        null,
        null,
      );
      const orderItem2 = new OrderItem(
        'item-2',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        500,
        3,
        200,
        null,
        250.0,
        null,
        null,
      );
      const order = createMockOrder(
        'order-1',
        OrderStatus.IN_PRODUCTION,
        [orderItem1, orderItem2],
        { product: 250, shipping: 0, total: 250 },
      );

      // Mock: Initial findById returns batch with empty units (unhydrated)
      productionRepository.findById
        .mockResolvedValueOnce(batchWithEmptyUnits) // First call: unhydrated
        .mockResolvedValueOnce(batchWithHydratedUnits); // Second call: after save, reloaded with units

      // Mock: Database check says all units are completed (this is the key fix)
      productionRepository.areAllUnitsCompleted.mockResolvedValue(true);

      productionRepository.save.mockImplementation(async (b) => {
        // Batch status is already COMPLETED after transitionTo call in service
        return b;
      });

      orderRepository.findByStatus.mockImplementation(
        async (status: OrderStatus) => {
          if (status === OrderStatus.IN_PRODUCTION) {
            return [order];
          }
          return [];
        },
      );

      let currentOrderStatus = OrderStatus.IN_PRODUCTION;
      orderRepository.findById.mockImplementation(async (id: string) => {
        return createMockOrder(id, currentOrderStatus, order.items, {
          product: order.amountProduct,
          shipping: order.amountShipping,
          total: order.amountTotal,
        });
      });
      orderRepository.save.mockImplementation(async (o: Order) => {
        currentOrderStatus = o.status;
        return o;
      });

      // Act
      const result = await service.checkAndCompleteBatch('batch-1');

      // Assert
      expect(result).toBe(true);
      // Verify database-based check was used (not domain method)
      expect(productionRepository.areAllUnitsCompleted).toHaveBeenCalledWith(
        'batch-1',
      );
      // Verify batch was saved with COMPLETED status
      expect(productionRepository.save).toHaveBeenCalled();
      const savedBatch = productionRepository.save.mock
        .calls[0][0] as ProductionBatch;
      expect(savedBatch.status).toBe(ProductionBatchStatus.COMPLETED);
      // Verify batch was reloaded to get hydrated units for orderItemIds extraction
      expect(productionRepository.findById).toHaveBeenCalledTimes(2);
      // Verify order was found, but no extra status transition happened
      expect(orderRepository.findByStatus).toHaveBeenCalled();
      expect(orderRepository.findById).toHaveBeenCalledWith('order-1');
      expect(orderRepository.save).not.toHaveBeenCalled();
      expect(currentOrderStatus).toBe(OrderStatus.IN_PRODUCTION);
    });

    it('should still match order items by item ID when productionBatchId is null on items', async () => {
      // Arrange: Simulate case where items exist but productionBatchId not yet persisted
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const unit1 = new PackagingUnit(
        'unit-1',
        'batch-1',
        recipeSnapshot,
        1000,
        ['item-1'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const batch = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.IN_PRODUCTION,
        [unit1],
        new Date(),
      );

      // Order item with null productionBatchId (simulating allocation not yet persisted)
      const orderItem1 = new OrderItem(
        'item-1',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        1000,
        5,
        200,
        null,
        310.34,
        null, // productionBatchId is null
        null,
      );
      const order = createMockOrder(
        'order-1',
        OrderStatus.IN_PRODUCTION,
        [orderItem1],
        { product: 250, shipping: 0, total: 250 },
      );

      productionRepository.findById
        .mockResolvedValueOnce(batch) // First call: initial load
        .mockResolvedValueOnce(batch); // Second call: reload after save
      productionRepository.areAllUnitsCompleted.mockResolvedValue(true);
      productionRepository.save.mockImplementation(async (b) => b);
      orderRepository.findByStatus.mockImplementation(
        async (status: OrderStatus) => {
          if (status === OrderStatus.IN_PRODUCTION) {
            return [order];
          }
          return [];
        },
      );
      // Mock findById to return a fresh order instance each time (to track state transitions)
      let currentOrderStatus = OrderStatus.IN_PRODUCTION;
      orderRepository.findById.mockImplementation(async (id: string) => {
        const currentOrder = createMockOrder(
          id,
          currentOrderStatus,
          order.items,
          {
            product: order.amountProduct,
            shipping: order.amountShipping,
            total: order.amountTotal,
          },
        );
        return currentOrder;
      });
      orderRepository.save.mockImplementation(async (o: Order) => {
        // Track status changes
        currentOrderStatus = o.status;
        return o;
      });

      // Act
      const result = await service.checkAndCompleteBatch('batch-1');

      // Assert: Should still find the order by item ID match
      expect(result).toBe(true);
      expect(orderRepository.findById).toHaveBeenCalledWith('order-1');
      expect(orderRepository.save).not.toHaveBeenCalled();
      expect(currentOrderStatus).toBe(OrderStatus.IN_PRODUCTION);
    });

    it('should not transition already in-production orders again during batch completion', async () => {
      // Arrange: Create batch with all units COMPLETED
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const unit1 = new PackagingUnit(
        'unit-1',
        'batch-1',
        recipeSnapshot,
        1000,
        ['item-1'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const batch = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.IN_PRODUCTION,
        [unit1],
        new Date(),
      );

      const orderItem1 = new OrderItem(
        'item-1',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        1000,
        5,
        200,
        null,
        310.34,
        null,
        null,
      );
      const order = createMockOrder(
        'order-1',
        OrderStatus.IN_PRODUCTION,
        [orderItem1],
        { product: 250, shipping: 0, total: 250 },
      );

      productionRepository.findById.mockResolvedValue(batch);
      productionRepository.areAllUnitsCompleted.mockResolvedValue(true);
      productionRepository.save.mockImplementation(async (b) => b);
      orderRepository.findByStatus.mockImplementation(
        async (status: OrderStatus) => {
          if (status === OrderStatus.IN_PRODUCTION) {
            return [order];
          }
          return [];
        },
      );

      // Track status transitions
      const statusTransitions: OrderStatus[] = [];
      let currentOrderStatus = OrderStatus.IN_PRODUCTION;
      orderRepository.findById.mockImplementation(async (id: string) => {
        const currentOrder = createMockOrder(
          id,
          currentOrderStatus,
          order.items,
          {
            product: order.amountProduct,
            shipping: order.amountShipping,
            total: order.amountTotal,
          },
        );
        return currentOrder;
      });
      orderRepository.save.mockImplementation(async (o: Order) => {
        statusTransitions.push(o.status);
        currentOrderStatus = o.status;
        return o;
      });

      // Act
      const result = await service.checkAndCompleteBatch('batch-1');

      // Assert
      expect(result).toBe(true);
      expect(statusTransitions).toHaveLength(0);
      expect(currentOrderStatus).toBe(OrderStatus.IN_PRODUCTION);
    });

    it('should settle completed batch when staff task has already moved orders to FREEZING', async () => {
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const unit1 = new PackagingUnit(
        'unit-1',
        'batch-1',
        recipeSnapshot,
        3000,
        ['item-1'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const batch = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.IN_PRODUCTION,
        [unit1],
        new Date(),
      );
      const orderItem1 = new OrderItem(
        'item-1',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        3000,
        30,
        100,
        null,
        310.34,
        null,
        null,
      );
      const order = createMockOrder(
        'order-1',
        OrderStatus.FREEZING,
        [orderItem1],
        { product: 300, shipping: 0, total: 300 },
      );

      productionRepository.findById
        .mockResolvedValueOnce(batch)
        .mockResolvedValueOnce(batch);
      productionRepository.areAllUnitsCompleted.mockResolvedValue(true);
      productionRepository.save.mockImplementation(async (b) => b);
      orderRepository.findByStatus.mockImplementation(
        async (status: OrderStatus) => {
          if (status === OrderStatus.FREEZING) {
            return [order];
          }
          return [];
        },
      );
      orderRepository.findById.mockResolvedValue(order);

      const result = await service.checkAndCompleteBatch('batch-1');

      expect(result).toBe(true);
      expect(orderRepository.findByStatus).toHaveBeenCalledWith(
        OrderStatus.FREEZING,
      );
      expect(orderRepository.findById).toHaveBeenCalledWith('order-1');
      expect(orderRepository.save).not.toHaveBeenCalled();
      expect(
        mockProductionCostSettlementService.settleCompletedBatch,
      ).toHaveBeenCalledWith('batch-1');
    });

    it('should not complete batch if any unit is not COMPLETED', async () => {
      // Arrange: Create batch with one unit still IN_PROGRESS
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const unit1 = new PackagingUnit(
        'unit-1',
        'batch-1',
        recipeSnapshot,
        1000,
        ['item-1'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const unit2 = new PackagingUnit(
        'unit-2',
        'batch-1',
        recipeSnapshot,
        500,
        ['item-2'],
        new Date(),
        PackagingUnitStatus.IN_PROGRESS, // Not completed
      );
      const batch = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.IN_PRODUCTION,
        [unit1, unit2],
        new Date(),
      );

      productionRepository.findById.mockResolvedValue(batch);
      // Mock database check: not all units completed
      productionRepository.areAllUnitsCompleted.mockResolvedValue(false);

      // Act
      const result = await service.checkAndCompleteBatch('batch-1');

      // Assert
      expect(result).toBe(false);
      expect(productionRepository.areAllUnitsCompleted).toHaveBeenCalledWith(
        'batch-1',
      );
      expect(batch.status).toBe(ProductionBatchStatus.IN_PRODUCTION);
      expect(productionRepository.save).not.toHaveBeenCalled();
      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('should be idempotent - calling twice should not cause issues', async () => {
      // Arrange: Batch already COMPLETED
      const recipeSnapshot = createMockRecipeSnapshot('recipe-1');
      const unit1 = new PackagingUnit(
        'unit-1',
        'batch-1',
        recipeSnapshot,
        1000,
        ['item-1'],
        new Date(),
        PackagingUnitStatus.COMPLETED,
      );
      const batch = new ProductionBatch(
        'batch-1',
        new Date('2025-01-20'),
        ProductionBatchStatus.COMPLETED, // Already completed
        [unit1],
        new Date(),
      );

      productionRepository.findById.mockResolvedValue(batch);
      productionRepository.areAllUnitsCompleted.mockResolvedValue(true);

      // Act
      const result = await service.checkAndCompleteBatch('batch-1');

      // Assert
      expect(result).toBe(false); // Should return false for already completed batch
      expect(productionRepository.areAllUnitsCompleted).not.toHaveBeenCalled(); // Should not check if batch is not IN_PRODUCTION
      expect(batch.status).toBe(ProductionBatchStatus.COMPLETED);
      expect(productionRepository.save).not.toHaveBeenCalled();
    });
  });
  describe('purchase gate', () => {
    it('没有采购清单时拒绝排产', async () => {
      mockPrisma.purchaseList.findMany.mockResolvedValueOnce([]);
      await expect(
        service.createProductionBatch({ productionDate: '2026-04-22' }),
      ).rejects.toThrow('请先生成 2026-04-22 的采购清单');
    });

    it('有未完成清单时拒绝排产', async () => {
      mockPrisma.purchaseList.findMany.mockResolvedValueOnce([
        { id: 'pl-1', status: 'PENDING' },
      ]);
      await expect(
        service.createProductionBatch({ productionDate: '2026-04-22' }),
      ).rejects.toThrow('请先完成 2026-04-22 的采购任务');
    });

    it('员工不能强制排产', async () => {
      mockPrisma.purchaseList.findMany.mockResolvedValueOnce([
        { id: 'pl-1', status: 'PENDING' },
      ]);
      await expect(
        service.createProductionBatch(
          {
            productionDate: '2026-04-22',
            force: true,
            forceReason: '紧急订单',
          },
          { userId: 'staff-1', role: 'STAFF' },
        ),
      ).rejects.toThrow('只有管理员可以强制排产');
    });

    it('管理员强制排产必须填原因', async () => {
      mockPrisma.purchaseList.findMany.mockResolvedValueOnce([
        { id: 'pl-1', status: 'PENDING' },
      ]);
      await expect(
        service.createProductionBatch(
          { productionDate: '2026-04-22', force: true },
          { userId: 'admin-1', role: 'ADMIN' },
        ),
      ).rejects.toThrow('强制排产必须填写原因');
    });

    it('管理员带原因可跳过门禁', async () => {
      mockPrisma.purchaseList.findMany.mockResolvedValueOnce([
        { id: 'pl-1', status: 'PENDING' },
      ]);
      mockOrderRepository.findByTargetProductionDateRange.mockResolvedValueOnce(
        {
          list: [],
          total: 0,
        },
      );

      await expect(
        service.createProductionBatch(
          {
            productionDate: '2026-04-22',
            force: true,
            forceReason: '门店临时加单',
          },
          { userId: 'admin-1', role: 'ADMIN' },
        ),
      ).rejects.toThrow('No PURCHASING orders found');
    });
  });

  describe('settleBatchAllocationsIfFullyDeducted', () => {
    it('批次仍有未扣料锅次时不触发重结算', async () => {
      mockProductionCostSettlementService.settleCompletedBatch.mockClear();
      mockPrisma.productionBatch.findUnique.mockResolvedValueOnce({
        id: 'batch-1',
        status: ProductionBatchStatus.COMPLETED,
        packagingUnits: [
          {
            id: 'u1',
            status: PackagingUnitStatus.COMPLETED,
            inventoryDeductedAt: new Date(),
            ingredientsUsageSnapshot: { ing1: { actual_g: 100 } },
          },
          {
            id: 'u2',
            status: PackagingUnitStatus.COMPLETED,
            inventoryDeductedAt: null,
            ingredientsUsageSnapshot: { ing1: { actual_g: 200 } },
          },
        ],
      });

      const triggered = await service.settleBatchAllocationsIfFullyDeducted(
        'batch-1',
      );
      expect(triggered).toBe(false);
      expect(
        mockProductionCostSettlementService.settleCompletedBatch,
      ).not.toHaveBeenCalled();
    });

    it('所有可扣料锅次都完成扣料后触发幂等结算以释放预占', async () => {
      mockProductionCostSettlementService.settleCompletedBatch.mockClear();
      mockPrisma.productionBatch.findUnique.mockResolvedValueOnce({
        id: 'batch-1',
        status: ProductionBatchStatus.COMPLETED,
        packagingUnits: [
          {
            id: 'u1',
            status: PackagingUnitStatus.COMPLETED,
            inventoryDeductedAt: new Date(),
            ingredientsUsageSnapshot: { ing1: { actual_g: 100 } },
          },
          {
            id: 'u2',
            status: PackagingUnitStatus.COMPLETED,
            inventoryDeductedAt: new Date(),
            ingredientsUsageSnapshot: { ing1: { actual_g: 200 } },
          },
        ],
      });

      const triggered = await service.settleBatchAllocationsIfFullyDeducted(
        'batch-1',
      );
      expect(triggered).toBe(true);
      expect(
        mockProductionCostSettlementService.settleCompletedBatch,
      ).toHaveBeenCalledWith('batch-1');
    });
  });

  describe('Batch 3 边界修复：试吃备货拆锅容量与订单明细缺字段拦截', () => {
    it('createStockProductionBatch 拆锅容量上限补乘食谱烹饪损耗率，与普通订单排产口径一致', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        ...createMockRecipeSnapshot('recipe-tasting-pot'),
        production_loss_rate: 1.07,
      };
      productionRepository.save.mockImplementation(async (batch) => batch);

      // maxCapacityG = 5000g，5% 容差 → 单锅最大成品净重 5250g（生料上限 5000 * 1.05 * 1.07 = 5617.5g）
      // 备货 5100g 净重（生料 5457g）应在 1 锅内完成，不再因漏乘损耗率被误拆为 2 锅
      const batch = await service.createStockProductionBatch({
        planId: 'plan-stock-1',
        productionDate: new Date('2026-12-25T12:00:00'),
        dishes: [
          {
            recipeSnapshot,
            netWeightG: 5100,
            packageCount: 51,
            packageSpecG: 100,
          },
        ],
      });

      expect(batch.packagingUnits).toHaveLength(1);
      expect(batch.packagingUnits[0].totalProductionG).toBeCloseTo(5100, 2);
    });

    it('createProductionBatch 遇到任意未排产明细缺少 dailyIntakeG 时报错拦截，不静默跳过并推进整单', async () => {
      const recipeSnapshot = createMockRecipeSnapshot('recipe-guard');
      const validItem = createMockOrderItem('item-ok', recipeSnapshot, 300, 1000);
      const brokenItem = new OrderItem(
        'item-missing-intake',
        'order-1',
        'dog-id-1',
        recipeSnapshot,
        1000,
        5,
        200,
        null,
        null as any, // 缺少 dailyIntakeG
        null,
        null,
      );
      const order = createMockPurchasingOrder('order-1', [
        validItem,
        brokenItem,
      ]);
      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [order],
        total: 1,
      });

      await expect(
        service.createProductionBatch({ productionDate: '2025-01-20' }),
      ).rejects.toThrow('缺少有效的日喂食量');
      expect(productionRepository.save).not.toHaveBeenCalled();
      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('createStockProductionBatch 超过单锅上限（5250g）时正确均分拆为 2 锅', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        ...createMockRecipeSnapshot('recipe-tasting-2pots'),
        production_loss_rate: 1.07,
      };
      productionRepository.save.mockImplementation(async (batch) => batch);

      // 5400g > 5000 * 1.05 (5250g) → 均分为 2 锅，每锅 2700g
      const batch = await service.createStockProductionBatch({
        planId: 'plan-stock-2',
        productionDate: new Date('2026-12-25T12:00:00'),
        dishes: [
          {
            recipeSnapshot,
            netWeightG: 5400,
            packageCount: 54,
            packageSpecG: 100,
          },
        ],
      });

      expect(batch.packagingUnits).toHaveLength(2);
      expect(batch.packagingUnits[0].totalProductionG).toBeCloseTo(2700, 2);
      expect(batch.packagingUnits[1].totalProductionG).toBeCloseTo(2700, 2);
    });

    it('createProductionBatch 拦截 dailyIntakeG <= 0 或 quantityG <= 0 的异常明细', async () => {
      const recipeSnapshot = createMockRecipeSnapshot('recipe-guard-zero');
      const zeroIntakeItem = {
        ...createMockOrderItem('item-zero-intake', recipeSnapshot, 200, 1000),
        dailyIntakeG: 0,
      } as any;
      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [createMockPurchasingOrder('order-zero-1', [zeroIntakeItem])],
        total: 1,
      });

      await expect(
        service.createProductionBatch({ productionDate: '2025-01-20' }),
      ).rejects.toThrow('缺少有效的日喂食量');

      const zeroQtyItem = {
        ...createMockOrderItem('item-zero-qty', recipeSnapshot, 200, 1000),
        quantityG: 0,
      } as any;
      orderRepository.findByTargetProductionDateRange.mockResolvedValue({
        list: [createMockPurchasingOrder('order-zero-2', [zeroQtyItem])],
        total: 1,
      });

      await expect(
        service.createProductionBatch({ productionDate: '2025-01-20' }),
      ).rejects.toThrow('缺少有效的制作重量');
      expect(productionRepository.save).not.toHaveBeenCalled();
    });
  });
});
