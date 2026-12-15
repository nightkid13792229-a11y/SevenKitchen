jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

import { StaffProductionService } from '../../../src/application/production/kitchen.service';
import { ProductionService } from '../../../src/application/production/production.service';
import { OrderService } from '../../../src/application/order/order.service';
import { Order, OrderItem } from '../../../src/domain/order';
import { OrderStatus, OrderType } from '../../../src/domain/order/enums';
import {
  ProductionBatch,
  PackagingUnit,
  ProductionBatchStatus,
  PackagingUnitStatus,
} from '../../../src/domain/production';

function buildSelfUseOrder(
  id: string,
  status: OrderStatus,
  itemIds: string[],
): Order {
  const items = itemIds.map(
    (itemId) =>
      new OrderItem(
        itemId,
        id,
        'dog-1',
        {
          id: 'recipe-1',
          version: 1,
          name: '鸡肉南瓜鲜食',
          production_loss_rate: 1.05,
          energy_density_kcal_per_kg: 1200,
          nutrition_standard: 'FEDIAF_2025',
          items: [],
        } as any,
        1000,
        5,
        200,
        null,
        200,
      ),
  );
  const order = new Order(
    id,
    'admin-1',
    status,
    OrderType.FRESH_FOOD,
    new Date('2026-12-15T00:00:00Z'),
    new Date('2026-12-16T00:00:00Z'),
    new Date('2026-12-16T00:00:00Z'),
    0,
    0,
    0,
    items,
    0,
    undefined,
    'dog-1',
    undefined,
  );
  order.noShippingRequired = true;
  order.isSelfUse = true;
  order.paymentMethod = 'SELF_USE';
  order.paymentStatus = 'SUCCESS';
  order.paidAt = new Date('2026-12-15T00:00:00Z');
  return order;
}

function buildUnit(
  id: string,
  batchId: string,
  sourceOrderItemIds: string[],
  status: PackagingUnitStatus,
): PackagingUnit {
  return new PackagingUnit(
    id,
    batchId,
    {
      id: 'recipe-1',
      version: 1,
      name: '鸡肉南瓜鲜食',
      production_loss_rate: 1.05,
      energy_density_kcal_per_kg: 1200,
      nutrition_standard: 'FEDIAF_2025',
      items: [],
    } as any,
    1000,
    sourceOrderItemIds,
    new Date('2026-12-16T00:00:00Z'),
    status,
  );
}

describe('Fresh Food self-use production auto-complete & cost settlement', () => {
  it('Review Focus #1: uploadProductionPhotos NEVER auto-completes self-use order; multi-pot order stays FREEZING after pot 1 and auto-completes only when pot 2 finishes', async () => {
    const batchId = 'batch-multi-1';
    const order = buildSelfUseOrder('order-self-multi', OrderStatus.IN_PRODUCTION, [
      'item-1',
      'item-2',
    ]);

    const unit1 = buildUnit(
      'unit-1',
      batchId,
      ['item-1'],
      PackagingUnitStatus.IN_PROGRESS,
    );
    const unit2 = buildUnit(
      'unit-2',
      batchId,
      ['item-2'],
      PackagingUnitStatus.IN_PROGRESS,
    );

    const batch = new ProductionBatch(
      batchId,
      new Date('2026-12-16T00:00:00Z'),
      ProductionBatchStatus.IN_PRODUCTION,
      [unit1, unit2],
    );

    const unitsById: Record<string, PackagingUnit> = {
      'unit-1': unit1,
      'unit-2': unit2,
    };

    const productionRepository: any = {
      findPackagingUnitById: jest.fn(async (id: string) => unitsById[id] ?? null),
      updatePackagingUnit: jest.fn(async (u: PackagingUnit) => u),
      findById: jest.fn(async () => batch),
      findOrderItemsByIds: jest.fn(async (ids: string[]) =>
        ids.map((id) => ({ id, orderId: order.id })),
      ),
      findPackagingUnitsByOrderItemIds: jest.fn(async () => [unit1, unit2]),
    };

    const orderRepository: any = {
      findById: jest.fn(async () => order),
      save: jest.fn(async (o: Order) => o),
    };

    const statusHistoryRepository: any = {
      append: jest.fn(async () => ({})),
    };

    const productionServiceMock: any = {
      checkAndCompleteBatch: jest.fn(async () => true),
    };

    const globalConfigServiceMock: any = {
      getGlobalConfig: jest.fn(async () => ({
        inventoryDeductionEnabled: false,
      })),
    };

    const kitchenService = new StaffProductionService(
      productionServiceMock,
      {} as any,
      productionRepository,
      {} as any,
      orderRepository,
      {} as any,
      {} as any,
      { deductForPackagingUnit: jest.fn() } as any,
      globalConfigServiceMock,
      undefined,
      undefined,
      statusHistoryRepository,
    );

    // 1) Upload prep photos on pot 1 — must NOT auto-complete
    await kitchenService.uploadProductionPhotos('unit-1', [
      'https://example.com/raw-1.jpg',
    ]);
    expect(order.status).not.toBe(OrderStatus.COMPLETED);

    // Simulate order already in FREEZING (e.g. photo upload / manual freezing before pot 2 completes)
    order.markAsFreezing();
    expect(order.status).toBe(OrderStatus.FREEZING);

    // 2) Complete pot 1 while pot 2 is still IN_PROGRESS -> MUST stay FREEZING
    await kitchenService.completeProductionTask('unit-1', {}, 'staff-1');
    expect(unit1.status).toBe(PackagingUnitStatus.COMPLETED);
    expect(order.status).toBe(OrderStatus.FREEZING);
    expect(statusHistoryRepository.append).not.toHaveBeenCalledWith(
      order.id,
      OrderStatus.FREEZING,
      OrderStatus.COMPLETED,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );

    // 3) Complete pot 2 -> all units completed -> auto-completes FREEZING -> COMPLETED
    await kitchenService.completeProductionTask('unit-2', {}, 'staff-1');
    expect(unit2.status).toBe(PackagingUnitStatus.COMPLETED);
    expect(order.status).toBe(OrderStatus.COMPLETED);
    expect(order.noShippingRequired).toBe(true);
    expect(order.completedAt).toBeInstanceOf(Date);
    expect(statusHistoryRepository.append).toHaveBeenCalledWith(
      order.id,
      OrderStatus.FREEZING,
      OrderStatus.COMPLETED,
      'system',
      null,
      expect.objectContaining({
        triggeredBy: 'self_use_auto_complete',
        unitId: 'unit-2',
        batchId,
      }),
    );
  });

  it('single-pot self-use order still in IN_PRODUCTION transitions IN_PRODUCTION -> FREEZING -> COMPLETED on task completion', async () => {
    const batchId = 'batch-single-1';
    const order = buildSelfUseOrder('order-self-single', OrderStatus.IN_PRODUCTION, [
      'item-single-1',
    ]);
    const unit1 = buildUnit(
      'unit-single-1',
      batchId,
      ['item-single-1'],
      PackagingUnitStatus.IN_PROGRESS,
    );
    const batch = new ProductionBatch(
      batchId,
      new Date('2026-12-16T00:00:00Z'),
      ProductionBatchStatus.IN_PRODUCTION,
      [unit1],
    );

    const statusHistoryRepository: any = {
      append: jest.fn(async () => ({})),
    };

    const kitchenService = new StaffProductionService(
      { checkAndCompleteBatch: jest.fn(async () => true) } as any,
      {} as any,
      {
        findPackagingUnitById: jest.fn(async () => unit1),
        updatePackagingUnit: jest.fn(async (u: PackagingUnit) => u),
        findById: jest.fn(async () => batch),
        findOrderItemsByIds: jest.fn(async () => [
          { id: 'item-single-1', orderId: order.id },
        ]),
        findPackagingUnitsByOrderItemIds: jest.fn(async () => [unit1]),
      } as any,
      {} as any,
      {
        findById: jest.fn(async () => order),
        save: jest.fn(async (o: Order) => o),
      } as any,
      {} as any,
      {} as any,
      { deductForPackagingUnit: jest.fn() } as any,
      {
        getGlobalConfig: jest.fn(async () => ({
          inventoryDeductionEnabled: false,
        })),
      } as any,
      undefined,
      undefined,
      statusHistoryRepository,
    );

    await kitchenService.completeProductionTask('unit-single-1', {}, 'staff-1');

    expect(order.status).toBe(OrderStatus.COMPLETED);
    expect(order.freezingSince).toBeInstanceOf(Date);
    expect(order.completedAt).toBeInstanceOf(Date);
    expect(statusHistoryRepository.append).toHaveBeenCalledWith(
      order.id,
      OrderStatus.FREEZING,
      OrderStatus.COMPLETED,
      'system',
      null,
      expect.objectContaining({
        triggeredBy: 'self_use_auto_complete',
        unitId: 'unit-single-1',
        batchId,
      }),
    );
  });

  it('Review Focus #2: checkAndCompleteBatch on a self-use-only batch STILL settles costs when all orders already auto-completed to COMPLETED', async () => {
    const batchId = 'batch-self-only';
    const completedSelfUseOrder = buildSelfUseOrder(
      'order-self-done',
      OrderStatus.COMPLETED,
      ['item-done-1'],
    );
    const unit1 = buildUnit(
      'unit-done-1',
      batchId,
      ['item-done-1'],
      PackagingUnitStatus.COMPLETED,
    );
    const batch = new ProductionBatch(
      batchId,
      new Date('2026-12-16T00:00:00Z'),
      ProductionBatchStatus.IN_PRODUCTION,
      [unit1],
    );

    const productionRepository: any = {
      findById: jest.fn(async () => batch),
      save: jest.fn(async (b: ProductionBatch) => b),
      areAllUnitsCompleted: jest.fn(async () => true),
    };
    const orderRepository: any = {
      findByStatus: jest.fn(async (status: OrderStatus) =>
        status === OrderStatus.COMPLETED ? [completedSelfUseOrder] : [],
      ),
      findById: jest.fn(async () => completedSelfUseOrder),
      save: jest.fn(async (o: Order) => o),
    };
    const settleCompletedBatch = jest.fn(async () => ({
      actualCost: 68.5,
    }));

    const productionService = new ProductionService(
      productionRepository,
      orderRepository,
      { append: jest.fn() } as any,
      {} as any,
      {} as any,
      { settleCompletedBatch } as any,
    );

    const result = await productionService.checkAndCompleteBatch(batchId);
    expect(result).toBe(true);
    expect(orderRepository.findByStatus).not.toHaveBeenCalledWith(
      OrderStatus.COMPLETED,
    );
    expect(settleCompletedBatch).toHaveBeenCalledWith(batchId);
  });

  it('OrderService.markAsFreezing auto-completes self-use orders as fallback', async () => {
    const order = buildSelfUseOrder('order-manual-freeze', OrderStatus.IN_PRODUCTION, [
      'item-mf-1',
    ]);
    const statusHistoryRepository: any = {
      append: jest.fn(async () => ({})),
    };
    const orderRepository: any = {
      findById: jest.fn(async () => order),
      save: jest.fn(async (o: Order) => o),
    };
    const orderService = new OrderService(
      orderRepository,
      statusHistoryRepository,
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

    const result = await orderService.markAsFreezing(order.id, 'admin-1');
    expect(result.status).toBe(OrderStatus.COMPLETED);
    expect(result.noShippingRequired).toBe(true);
    expect(result.completedAt).toBeInstanceOf(Date);
    expect(statusHistoryRepository.append).toHaveBeenCalledWith(
      order.id,
      OrderStatus.FREEZING,
      OrderStatus.COMPLETED,
      'system',
      'admin-1',
      expect.objectContaining({ triggeredBy: 'self_use_auto_complete' }),
    );
  });
});
