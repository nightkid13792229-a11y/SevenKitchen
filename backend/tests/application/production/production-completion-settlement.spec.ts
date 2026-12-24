jest.mock('uuid', () => ({
  v4: () => 'test-uuid',
}));

import { PackagingUnit } from 'src/domain/production';
import { PackagingUnitStatus } from 'src/domain/production/enums';
import type { RecipeSnapshot } from 'src/domain/recipe/types';
import { StaffProductionService } from 'src/application/production/kitchen.service';
import { ProductionCostSettlementService } from 'src/application/production/production-cost-settlement.service';

const recipeSnapshot: RecipeSnapshot = {
  id: 'recipe-1',
  version: 1,
  name: '牛肉鲜食',
  production_loss_rate: 1.07,
  energy_density_kcal_per_kg: 1450,
  nutrition_standard: 'FEDIAF_2021',
  items: [],
};

describe('production completion result', () => {
  it('records finished-product surplus without requiring ingredient actual usage', () => {
    const unit = new PackagingUnit(
      'unit-1',
      'batch-1',
      recipeSnapshot,
      5000,
      ['order-item-1'],
      new Date('2026-04-20T08:00:00.000Z'),
    );

    unit.recordProductionResult({
      resultStatus: 'SURPLUS',
      surplusG: 250,
      resultPhotoUrls: ['https://example.com/result.jpg'],
    });

    expect(unit.resultStatus).toBe('SURPLUS');
    expect(unit.surplusG).toBe(250);
    expect(unit.shortageG).toBe(0);
    expect(unit.actualOutputG).toBe(5250);
    expect(unit.resultPhotoUrls).toEqual(['https://example.com/result.jpg']);
    expect(unit.completedAt).toBeInstanceOf(Date);
    expect(unit.ingredientsUsageSnapshot).toBeNull();
  });

  it('completes a staff production task with a finished-product shortage result', async () => {
    const unit = new PackagingUnit(
      'unit-1',
      'batch-1',
      recipeSnapshot,
      5000,
      ['order-item-1'],
      new Date('2026-04-20T08:00:00.000Z'),
      PackagingUnitStatus.IN_PROGRESS,
    );
    const productionRepository = {
      findPackagingUnitById: jest.fn().mockResolvedValue(unit),
      updatePackagingUnit: jest.fn(async (updatedUnit) => updatedUnit),
      findOrderItemsByIds: jest.fn().mockResolvedValue([]),
      findById: jest.fn().mockResolvedValue(null),
    };
    const productionService = {
      checkAndCompleteBatch: jest.fn(),
    };
    const service = new StaffProductionService(
      productionService as any,
      {} as any,
      productionRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        deductFromKitchenTask: jest.fn(),
      } as any,
      {
        getGlobalConfig: jest.fn().mockResolvedValue({ autoDeductInventoryOnProduction: false, supplementLossRate: 1.02 }),
      } as any,
    );

    const { unit: result } = await (service as any).completeProductionTask(
      'unit-1',
      {
        resultStatus: 'SHORTAGE',
        shortageG: 300,
        resultPhotoUrls: ['https://example.com/shortage.jpg'],
      },
    );

    expect(result.status).toBe(PackagingUnitStatus.COMPLETED);
    expect(result.resultStatus).toBe('SHORTAGE');
    expect(result.shortageG).toBe(300);
    expect(result.surplusG).toBe(0);
    expect(result.actualOutputG).toBe(4700);
    expect(result.resultPhotoUrls).toEqual([
      'https://example.com/shortage.jpg',
    ]);
    expect(productionRepository.updatePackagingUnit).toHaveBeenCalledWith(
      expect.objectContaining({
        resultStatus: 'SHORTAGE',
        shortageG: 300,
        actualOutputG: 4700,
      }),
    );
  });

  it('settles a completed batch into batch and order cost snapshots', async () => {
    const prisma = {
      productionBatch: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'batch-1',
          packagingUnits: [
            {
              id: 'unit-1',
              totalProductionG: 5000,
              actualOutputG: 4700,
              surplusG: 0,
              shortageG: 300,
              sourceOrderItemIds: ['order-item-1'],
            },
          ],
        }),
        update: jest.fn(),
      },
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-item-1',
            orderId: 'order-1',
            quantityG: 5000,
            order: {
              id: 'order-1',
              amountTotal: 100,
              pricingBreakdownSnapshot: {
                totalProductCost: 60,
                costIngredients: 40,
                costPackaging: 10,
                costLabor: 5,
                costOverhead: 5,
              },
            },
          },
        ]),
      },
      purchaseList: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'purchase-list-1',
            records: [{ actualCost: 30 }],
          },
        ]),
      },
      productionBatchCostSettlement: {
        upsert: jest.fn().mockResolvedValue({ id: 'settlement-1' }),
      },
      orderCostSettlement: {
        upsert: jest.fn().mockResolvedValue({ id: 'order-settlement-1' }),
      },
      orderSettlementAdjustment: {
        upsert: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    const inventoryService = {
      consumeAllocationsForOrderIds: jest.fn().mockResolvedValue({
        consumedAllocationCount: 1,
        ledgerEntryCount: 1,
        totalConsumedQuantityG: 1200,
        totalInventoryCost: 20,
      }),
    };
    const service = new ProductionCostSettlementService(
      prisma as any,
      inventoryService as any,
    );

    const result = await service.settleCompletedBatch('batch-1');

    expect(inventoryService.consumeAllocationsForOrderIds).toHaveBeenCalledWith(
      ['order-1'],
      'batch-1',
    );
    expect(result).toEqual(
      expect.objectContaining({
        batchId: 'batch-1',
        plannedOutputG: 5000,
        actualOutputG: 4700,
        shortageG: 300,
        purchaseCost: 30,
        inventoryCost: 20,
        totalActualCost: 50,
        suggestedRefundAmount: 6,
      }),
    );
    expect(prisma.productionBatchCostSettlement.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productionBatchId: 'batch-1' },
      }),
    );
    expect(prisma.orderCostSettlement.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orderId_productionBatchSettlementId: {
            orderId: 'order-1',
            productionBatchSettlementId: 'settlement-1',
          },
        },
        create: expect.objectContaining({
          orderId: 'order-1',
          plannedOutputG: 5000,
          actualOutputG: 4700,
          actualCost: 50,
          revenue: 100,
          actualMargin: 50,
          suggestedAdjustmentAmount: -6,
        }),
      }),
    );
    expect(prisma.orderSettlementAdjustment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orderId_sourceType_sourceId: {
            orderId: 'order-1',
            sourceType: 'PRODUCTION_SHORTAGE',
            sourceId: 'order-settlement-1',
          },
        },
        create: expect.objectContaining({
          orderId: 'order-1',
          sourceType: 'PRODUCTION_SHORTAGE',
          sourceId: 'order-settlement-1',
          adjustmentType: 'REFUND',
          amount: -6,
          status: 'PENDING',
          requiresCustomerPayment: false,
          visibleToCustomer: true,
        }),
      }),
    );
  });

  it('allocates shared daily purchase list cost proportionally across split production batches', async () => {
    const sharedPurchaseList = {
      id: 'pl-shared',
      sourceOrderIds: ['order-1', 'order-2'],
      records: [{ actualCost: 2000 }],
    };
    const sharedOrders = [
      {
        id: 'order-1',
        pricingBreakdownSnapshot: { costIngredients: 600, totalProductCost: 800 },
        items: [{ quantityG: 3000 }],
      },
      {
        id: 'order-2',
        pricingBreakdownSnapshot: { costIngredients: 400, totalProductCost: 500 },
        items: [{ quantityG: 2000 }],
      },
    ];

    const buildBatchPrisma = (batchId: string, orderId: string, weightG: number) => ({
      productionBatch: {
        findUnique: jest.fn().mockResolvedValue({
          id: batchId,
          completedAt: new Date('2026-12-24T10:00:00.000Z'),
          packagingUnits: [
            {
              id: `unit-${batchId}`,
              totalProductionG: weightG,
              actualOutputG: weightG,
              surplusG: 0,
              shortageG: 0,
              sourceOrderItemIds: [`oi-${orderId}`],
            },
          ],
        }),
        update: jest.fn(),
      },
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: `oi-${orderId}`,
            orderId,
            quantityG: weightG,
            order: {
              id: orderId,
              amountTotal: 1500,
              pricingBreakdownSnapshot: {
                costIngredients: orderId === 'order-1' ? 600 : 400,
                totalProductCost: 800,
              },
            },
          },
        ]),
      },
      order: {
        findMany: jest.fn().mockResolvedValue(sharedOrders),
      },
      purchaseList: {
        findMany: jest.fn().mockResolvedValue([sharedPurchaseList]),
      },
      productionBatchCostSettlement: {
        upsert: jest.fn().mockResolvedValue({ id: `settlement-${batchId}` }),
      },
      orderCostSettlement: {
        upsert: jest.fn().mockResolvedValue({ id: `order-settlement-${orderId}` }),
      },
      orderSettlementAdjustment: {
        upsert: jest.fn(),
        updateMany: jest.fn(),
      },
    });

    const inventoryService = {
      consumeAllocationsForOrderIds: jest.fn().mockResolvedValue({
        consumedAllocationCount: 0,
        ledgerEntryCount: 0,
        totalConsumedQuantityG: 0,
        totalInventoryCost: 0,
      }),
    };

    const batchAResult = await new ProductionCostSettlementService(
      buildBatchPrisma('batch-A', 'order-1', 3000) as any,
      inventoryService as any,
    ).settleCompletedBatch('batch-A');
    const batchBResult = await new ProductionCostSettlementService(
      buildBatchPrisma('batch-B', 'order-2', 2000) as any,
      inventoryService as any,
    ).settleCompletedBatch('batch-B');

    // 共享采购单实付 ¥2000：按理论原料成本 600:400 分摊为 ¥1200 + ¥800 = ¥2000，绝不重复记成 ¥4000
    expect(batchAResult.purchaseCost).toBe(1200);
    expect(batchBResult.purchaseCost).toBe(800);
    expect(batchAResult.purchaseCost + batchBResult.purchaseCost).toBe(2000);
  });

  it('allocates purchase cost proportionally when a single order is split across two batches or lacks cost snapshot', async () => {
    const sharedPurchaseList = {
      id: 'pl-single-order',
      sourceOrderIds: ['order-split'],
      records: [{ actualCost: 1000 }],
    };
    const splitOrder = {
      id: 'order-split',
      pricingBreakdownSnapshot: { costIngredients: 0, totalProductCost: 0 }, // 模拟重做单缺成本快照
      items: [{ quantityG: 3000 }, { quantityG: 2000 }], // 总重 5000g
    };

    const buildSplitPrisma = (batchId: string, batchWeightG: number) => ({
      productionBatch: {
        findUnique: jest.fn().mockResolvedValue({
          id: batchId,
          completedAt: new Date('2026-12-24T10:00:00.000Z'),
          packagingUnits: [
            {
              id: `unit-${batchId}`,
              totalProductionG: batchWeightG,
              actualOutputG: batchWeightG,
              surplusG: 0,
              shortageG: 0,
              sourceOrderItemIds: [`oi-${batchId}`],
            },
          ],
        }),
        update: jest.fn(),
      },
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: `oi-${batchId}`,
            orderId: 'order-split',
            quantityG: batchWeightG,
            order: {
              id: 'order-split',
              amountTotal: 1200,
              pricingBreakdownSnapshot: { costIngredients: 0, totalProductCost: 0 },
            },
          },
        ]),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([splitOrder]),
      },
      purchaseList: {
        findMany: jest.fn().mockResolvedValue([sharedPurchaseList]),
      },
      productionBatchCostSettlement: {
        upsert: jest.fn().mockResolvedValue({ id: `settlement-${batchId}` }),
      },
      orderCostSettlement: {
        upsert: jest.fn().mockResolvedValue({ id: `order-settlement-${batchId}` }),
      },
      orderSettlementAdjustment: {
        upsert: jest.fn(),
        updateMany: jest.fn(),
      },
    });

    const inventoryService = {
      consumeAllocationsForOrderIds: jest.fn().mockResolvedValue({
        consumedAllocationCount: 0,
        ledgerEntryCount: 0,
        totalConsumedQuantityG: 0,
        totalInventoryCost: 0,
      }),
    };

    const prisma1 = buildSplitPrisma('batch-1', 3000);
    const prisma2 = buildSplitPrisma('batch-2', 2000);
    const batch1 = await new ProductionCostSettlementService(
      prisma1 as any,
      inventoryService as any,
    ).settleCompletedBatch('batch-1');
    const batch2 = await new ProductionCostSettlementService(
      prisma2 as any,
      inventoryService as any,
    ).settleCompletedBatch('batch-2');

    // 同一订单 5000g 拆成 3000g + 2000g 两个批次：按克重降级分摊为 ¥600 + ¥400 = ¥1000
    expect(batch1.purchaseCost).toBe(600);
    expect(batch2.purchaseCost).toBe(400);
    expect(batch1.purchaseCost + batch2.purchaseCost).toBe(1000);

    // 订单级结算也按 batchFraction（60% / 40%）折算收入与毛利，两批相加等于整单真实口径
    const orderSettle1 = prisma1.orderCostSettlement.upsert.mock.calls[0][0].create;
    const orderSettle2 = prisma2.orderCostSettlement.upsert.mock.calls[0][0].create;
    expect(orderSettle1.revenue).toBe(720);
    expect(orderSettle1.actualCost).toBe(600);
    expect(orderSettle1.actualMargin).toBe(120);
    expect(orderSettle2.revenue).toBe(480);
    expect(orderSettle2.actualCost).toBe(400);
    expect(orderSettle2.actualMargin).toBe(80);
    expect(orderSettle1.revenue + orderSettle2.revenue).toBe(1200);
    expect(orderSettle1.actualMargin + orderSettle2.actualMargin).toBe(200);
  });
});
