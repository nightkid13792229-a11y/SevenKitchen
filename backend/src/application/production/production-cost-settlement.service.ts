import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  PurchaseListKind,
  PurchaseListStatus,
  type Prisma,
} from '@prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { PrismaService } from '../../infrastructure/prisma.service';

type OrderItemWithOrder = {
  id: string;
  orderId: string;
  quantityG: number;
  order: {
    id: string;
    amountTotal: unknown;
    pricingBreakdownSnapshot: unknown;
  };
};

type PackagingUnitForSettlement = {
  totalProductionG: number;
  actualOutputG: number | null;
  surplusG: number | null;
  shortageG: number | null;
  sourceOrderItemIds: string[];
};

export interface ProductionBatchSettlementResult {
  batchId: string;
  plannedOutputG: number;
  actualOutputG: number;
  surplusG: number;
  shortageG: number;
  purchaseCost: number;
  inventoryCost: number;
  lossCost: number;
  totalActualCost: number;
  suggestedRefundAmount: number;
  orderSettlementCount: number;
}

@Injectable()
export class ProductionCostSettlementService {
  private readonly logger = new Logger(ProductionCostSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
  ) {}

  async settleCompletedBatch(
    batchId: string,
  ): Promise<ProductionBatchSettlementResult> {
    const batch = await this.prisma.productionBatch.findUnique({
      where: { id: batchId },
      include: {
        packagingUnits: true,
        costSettlement: true,
      },
    });

    if (!batch) {
      throw new BadRequestException(`Production batch not found: ${batchId}`);
    }

    const units = (batch.packagingUnits || []) as PackagingUnitForSettlement[];
    if (units.length === 0) {
      throw new BadRequestException(
        `Production batch ${batchId} has no packaging units to settle`,
      );
    }

    const plannedOutputG = this.roundNumber(
      units.reduce((sum, unit) => sum + Number(unit.totalProductionG || 0), 0),
      3,
    );
    const surplusG = this.roundNumber(
      units.reduce((sum, unit) => sum + Number(unit.surplusG || 0), 0),
      3,
    );
    const shortageG = this.roundNumber(
      units.reduce((sum, unit) => sum + Number(unit.shortageG || 0), 0),
      3,
    );
    const actualOutputG = this.roundNumber(
      units.reduce(
        (sum, unit) =>
          sum +
          Number(
            unit.actualOutputG ??
              Number(unit.totalProductionG || 0) +
                Number(unit.surplusG || 0) -
                Number(unit.shortageG || 0),
          ),
        0,
      ),
      3,
    );

    const sourceOrderItemIds = Array.from(
      new Set(units.flatMap((unit) => unit.sourceOrderItemIds || [])),
    );
    const orderItems = await this.loadOrderItems(sourceOrderItemIds);
    const orders = this.groupOrderItemsByOrder(orderItems);
    const orderIds = Array.from(orders.keys());

    const inventoryResult =
      await this.inventoryService.consumeAllocationsForOrderIds(
        orderIds,
        batchId,
      );
    const inventoryCost = this.roundNumber(
      inventoryResult.totalInventoryCost,
      2,
    );
    const purchaseCost = await this.calculatePurchaseCost(orderIds, orders);
    const totalActualCost = this.roundNumber(purchaseCost + inventoryCost, 2);
    const revenue = this.roundNumber(
      Array.from(orders.values()).reduce(
        (sum, order) => sum + order.revenue,
        0,
      ),
      2,
    );
    const suggestedRefundAmount = this.calculateShortageAdjustment(
      revenue,
      shortageG,
      plannedOutputG,
    );
    const lossCost = this.roundNumber(
      plannedOutputG > 0 ? (totalActualCost * shortageG) / plannedOutputG : 0,
      2,
    );
    const inventoryAllocationSnapshot: Prisma.InputJsonObject = {
      consumedAllocationCount: inventoryResult.consumedAllocationCount,
      ledgerEntryCount: inventoryResult.ledgerEntryCount,
      totalConsumedQuantityG: inventoryResult.totalConsumedQuantityG,
      totalInventoryCost: inventoryResult.totalInventoryCost,
      deferredDueToUndeductedUnits: Boolean(
        inventoryResult.deferredDueToUndeductedUnits,
      ),
      undeductedUnitCount: inventoryResult.undeductedUnitCount ?? 0,
    };
    const snapshot: Prisma.InputJsonObject = {
      batchId,
      plannedOutputG,
      actualOutputG,
      surplusG,
      shortageG,
      purchaseCost,
      inventoryCost,
      totalActualCost,
      lossCost,
      suggestedRefundAmount,
      inventoryAllocation: inventoryAllocationSnapshot,
      settledAt: new Date().toISOString(),
    };

    const settlement = await this.prisma.productionBatchCostSettlement.upsert({
      where: { productionBatchId: batchId },
      create: {
        productionBatchId: batchId,
        plannedOutputG,
        actualOutputG,
        surplusG,
        shortageG,
        inventoryCost,
        purchaseCost,
        lossCost,
        totalActualCost,
        suggestedRefundAmount,
        snapshot,
      },
      update: {
        plannedOutputG,
        actualOutputG,
        surplusG,
        shortageG,
        inventoryCost,
        purchaseCost,
        lossCost,
        totalActualCost,
        suggestedRefundAmount,
        snapshot,
        settledAt: new Date(),
      },
    });

    const orderTotalWeightByOrderId = await this.loadOrderTotalWeights(orderIds);
    let orderSettlementCount = 0;
    for (const order of orders.values()) {
      const orderTotalWeightG = orderTotalWeightByOrderId.get(order.orderId) ?? 0;
      const batchFraction =
        orderTotalWeightG > 0 &&
        order.plannedOutputG > 0 &&
        order.plannedOutputG < orderTotalWeightG - 0.01
          ? Math.min(1, order.plannedOutputG / orderTotalWeightG)
          : 1;
      await this.upsertOrderSettlement({
        order,
        batchFraction,
        settlementId: settlement.id,
        totalPlannedOutputG: plannedOutputG,
        totalShortageG: shortageG,
        totalActualCost,
      });
      orderSettlementCount++;
    }

    await this.prisma.productionBatch.update({
      where: { id: batchId },
      data: {
        plannedOutputG,
        actualOutputG,
        surplusG,
        shortageG,
        actualCost: totalActualCost,
        costSettlementSnapshot: snapshot,
        completedAt: batch.completedAt ?? new Date(),
      },
    });

    this.logger.log(
      `Settled production batch ${batchId}: actualCost=${totalActualCost}, shortage=${shortageG}g`,
    );

    return {
      batchId,
      plannedOutputG,
      actualOutputG,
      surplusG,
      shortageG,
      purchaseCost,
      inventoryCost,
      lossCost,
      totalActualCost,
      suggestedRefundAmount,
      orderSettlementCount,
    };
  }

  private async loadOrderItems(
    sourceOrderItemIds: string[],
  ): Promise<OrderItemWithOrder[]> {
    if (sourceOrderItemIds.length === 0) {
      return [];
    }

    return this.prisma.orderItem.findMany({
      where: {
        id: {
          in: sourceOrderItemIds,
        },
      },
      include: {
        order: true,
      },
    }) as Promise<OrderItemWithOrder[]>;
  }

  private groupOrderItemsByOrder(orderItems: OrderItemWithOrder[]): Map<
    string,
    {
      orderId: string;
      plannedOutputG: number;
      estimatedCost: number;
      revenue: number;
      orderItemIds: string[];
    }
  > {
    const orders = new Map<
      string,
      {
        orderId: string;
        plannedOutputG: number;
        estimatedCost: number;
        revenue: number;
        orderItemIds: string[];
      }
    >();

    for (const item of orderItems) {
      const existing = orders.get(item.orderId);
      const plannedOutputG = Number(item.quantityG || 0);
      if (existing) {
        existing.plannedOutputG = this.roundNumber(
          existing.plannedOutputG + plannedOutputG,
          3,
        );
        existing.orderItemIds.push(item.id);
        continue;
      }

      orders.set(item.orderId, {
        orderId: item.orderId,
        plannedOutputG,
        estimatedCost: this.extractEstimatedCost(
          item.order.pricingBreakdownSnapshot,
        ),
        revenue: this.roundNumber(this.toNumber(item.order.amountTotal), 2),
        orderItemIds: [item.id],
      });
    }

    return orders;
  }

  private async calculatePurchaseCost(
    orderIds: string[],
    batchOrders?: Map<
      string,
      {
        orderId: string;
        plannedOutputG: number;
      }
    >,
  ): Promise<number> {
    if (orderIds.length === 0) {
      return 0;
    }

    const batchOrderIdSet = new Set(orderIds);
    const purchaseLists = await this.prisma.purchaseList.findMany({
      where: {
        kind: PurchaseListKind.ORDER_DEMAND,
        status: PurchaseListStatus.COMPLETED,
        sourceOrderIds: {
          hasSome: orderIds,
        },
      },
      include: {
        records: true,
      },
    });

    // 收集所有涉及订单（既包含跨批次共享采购单，也覆盖同一订单内多条 OrderItem 拆入不同批次的情况）
    const orderIdsToInspect = new Set<string>();
    for (const list of purchaseLists) {
      const allListOrderIds = Array.from(
        new Set(((list as any).sourceOrderIds || []).filter(Boolean)),
      ) as string[];
      for (const id of allListOrderIds) {
        orderIdsToInspect.add(id);
      }
    }

    const orderWeightMetrics = new Map<
      string,
      { costIngredients: number; totalProductCost: number; totalWeightG: number }
    >();
    if (
      orderIdsToInspect.size > 0 &&
      typeof (this.prisma as any)?.order?.findMany === 'function'
    ) {
      const inspectedOrders = await this.prisma.order.findMany({
        where: { id: { in: Array.from(orderIdsToInspect) } },
        select: {
          id: true,
          pricingBreakdownSnapshot: true,
          items: { select: { quantityG: true } },
        },
      });
      for (const order of inspectedOrders) {
        const snapshot = (order.pricingBreakdownSnapshot ?? {}) as Record<
          string,
          unknown
        >;
        const costIngredients = this.toNumber(snapshot.costIngredients);
        const totalProductCost = this.toNumber(snapshot.totalProductCost);
        const totalWeightG = (order.items || []).reduce(
          (sum, item) => sum + Number(item.quantityG || 0),
          0,
        );
        orderWeightMetrics.set(order.id, {
          costIngredients,
          totalProductCost,
          totalWeightG,
        });
      }
    }

    let totalAllocatedPurchaseCost = 0;
    for (const list of purchaseLists) {
      const listActualCost = (list.records || []).reduce(
        (recordSum, record) => recordSum + this.toNumber(record.actualCost),
        0,
      );
      if (listActualCost <= 0) continue;

      const allListOrderIds = Array.from(
        new Set(((list as any).sourceOrderIds || []).filter(Boolean)),
      ) as string[];
      const matchedOrderIds = allListOrderIds.filter((id) =>
        batchOrderIdSet.has(id),
      );

      // 兼容单测未填 sourceOrderIds：按 100% 计入
      if (allListOrderIds.length === 0) {
        totalAllocatedPurchaseCost += listActualCost;
        continue;
      }
      if (matchedOrderIds.length === 0) {
        continue;
      }

      // 计算每个订单在本批次中的占比（若单张订单被拆成两个批次，按本批克重 / 订单总克重折算，防重复计费）
      const batchFractionByOrderId = new Map<string, number>();
      let hasPartialOrderInBatch = false;
      for (const orderId of matchedOrderIds) {
        const metric = orderWeightMetrics.get(orderId);
        const batchPlannedG = Number(batchOrders?.get(orderId)?.plannedOutputG ?? 0);
        const orderTotalWeightG = Number(metric?.totalWeightG ?? 0);
        if (
          orderTotalWeightG > 0 &&
          batchPlannedG > 0 &&
          batchPlannedG < orderTotalWeightG - 0.01
        ) {
          batchFractionByOrderId.set(
            orderId,
            Math.min(1, batchPlannedG / orderTotalWeightG),
          );
          hasPartialOrderInBatch = true;
        } else {
          batchFractionByOrderId.set(orderId, 1);
        }
      }

      if (
        matchedOrderIds.length >= allListOrderIds.length &&
        !hasPartialOrderInBatch
      ) {
        totalAllocatedPurchaseCost += listActualCost;
        continue;
      }

      const shareRatio = this.resolvePurchaseListShareRatio(
        allListOrderIds,
        matchedOrderIds,
        orderWeightMetrics,
        batchFractionByOrderId,
      );
      totalAllocatedPurchaseCost += listActualCost * shareRatio;
    }

    return this.roundNumber(totalAllocatedPurchaseCost, 2);
  }

  private resolvePurchaseListShareRatio(
    allListOrderIds: string[],
    matchedOrderIds: string[],
    metrics: Map<
      string,
      { costIngredients: number; totalProductCost: number; totalWeightG: number }
    >,
    batchFractionByOrderId: Map<string, number>,
  ): number {
    const computeRatio = (
      selector: (m: {
        costIngredients: number;
        totalProductCost: number;
        totalWeightG: number;
      }) => number,
    ): number | null => {
      let total = 0;
      let matched = 0;
      const matchedSet = new Set(matchedOrderIds);
      for (const orderId of allListOrderIds) {
        const m = metrics.get(orderId);
        const value = m ? selector(m) : 0;
        if (!(value > 0)) {
          return null;
        }
        total += value;
        if (matchedSet.has(orderId)) {
          const fraction = batchFractionByOrderId.get(orderId) ?? 1;
          matched += value * fraction;
        }
      }
      return total > 0 ? Math.min(1, matched / total) : null;
    };

    const equalCountMatched = matchedOrderIds.reduce(
      (sum, orderId) => sum + (batchFractionByOrderId.get(orderId) ?? 1),
      0,
    );

    return (
      computeRatio((m) => m.costIngredients) ??
      computeRatio((m) => m.totalProductCost) ??
      computeRatio((m) => m.totalWeightG) ??
      Math.min(1, equalCountMatched / allListOrderIds.length)
    );
  }

  private async loadOrderTotalWeights(
    orderIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (
      orderIds.length === 0 ||
      typeof (this.prisma as any)?.order?.findMany !== 'function'
    ) {
      return map;
    }

    const rows = await this.prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: {
        id: true,
        items: { select: { quantityG: true } },
      },
    });
    for (const row of rows) {
      const totalWeightG = (row.items || []).reduce(
        (sum, item) => sum + Number(item.quantityG || 0),
        0,
      );
      if (totalWeightG > 0) {
        map.set(row.id, totalWeightG);
      }
    }
    return map;
  }

  private async upsertOrderSettlement(input: {
    order: {
      orderId: string;
      plannedOutputG: number;
      estimatedCost: number;
      revenue: number;
      orderItemIds: string[];
    };
    batchFraction: number;
    settlementId: string;
    totalPlannedOutputG: number;
    totalShortageG: number;
    totalActualCost: number;
  }): Promise<void> {
    const share =
      input.totalPlannedOutputG > 0
        ? input.order.plannedOutputG / input.totalPlannedOutputG
        : 0;
    const batchFraction =
      Number.isFinite(input.batchFraction) &&
      input.batchFraction > 0 &&
      input.batchFraction < 1
        ? input.batchFraction
        : 1;
    const allocatedRevenue = this.roundNumber(
      input.order.revenue * batchFraction,
      2,
    );
    const allocatedEstimatedCost = this.roundNumber(
      input.order.estimatedCost * batchFraction,
      2,
    );
    const shortageG = this.roundNumber(input.totalShortageG * share, 3);
    const actualOutputG = this.roundNumber(
      Math.max(input.order.plannedOutputG - shortageG, 0),
      3,
    );
    const actualCost = this.roundNumber(input.totalActualCost * share, 2);
    const actualMargin = this.roundNumber(allocatedRevenue - actualCost, 2);
    const suggestedAdjustmentAmount = -this.calculateShortageAdjustment(
      allocatedRevenue,
      shortageG,
      input.order.plannedOutputG,
    );
    const snapshot: Prisma.InputJsonObject = {
      orderId: input.order.orderId,
      orderItemIds: input.order.orderItemIds,
      share,
      batchFraction,
      orderTotalRevenue: input.order.revenue,
      plannedOutputG: input.order.plannedOutputG,
      actualOutputG,
      shortageG,
      estimatedCost: allocatedEstimatedCost,
      actualCost,
      revenue: allocatedRevenue,
      actualMargin,
      suggestedAdjustmentAmount,
    };

    const orderSettlement = await this.prisma.orderCostSettlement.upsert({
      where: {
        orderId_productionBatchSettlementId: {
          orderId: input.order.orderId,
          productionBatchSettlementId: input.settlementId,
        },
      },
      create: {
        orderId: input.order.orderId,
        productionBatchSettlementId: input.settlementId,
        plannedOutputG: input.order.plannedOutputG,
        actualOutputG,
        shortageG,
        estimatedCost: allocatedEstimatedCost,
        actualCost,
        revenue: allocatedRevenue,
        actualMargin,
        suggestedAdjustmentAmount,
        requiresCustomerPayment: suggestedAdjustmentAmount > 0,
        snapshot,
      },
      update: {
        plannedOutputG: input.order.plannedOutputG,
        actualOutputG,
        shortageG,
        estimatedCost: allocatedEstimatedCost,
        actualCost,
        revenue: allocatedRevenue,
        actualMargin,
        suggestedAdjustmentAmount,
        requiresCustomerPayment: suggestedAdjustmentAmount > 0,
        snapshot,
      },
    });

    await this.upsertSettlementAdjustment({
      order: input.order,
      orderSettlementId: orderSettlement.id,
      productionBatchSettlementId: input.settlementId,
      shortageG,
      actualOutputG,
      suggestedAdjustmentAmount,
    });
  }

  private async upsertSettlementAdjustment(input: {
    order: {
      orderId: string;
      plannedOutputG: number;
      orderItemIds: string[];
    };
    orderSettlementId: string;
    productionBatchSettlementId: string;
    shortageG: number;
    actualOutputG: number;
    suggestedAdjustmentAmount: number;
  }): Promise<void> {
    const amount = this.roundNumber(input.suggestedAdjustmentAmount, 2);
    const sourceType = 'PRODUCTION_SHORTAGE';
    const sourceId = input.orderSettlementId;

    if (amount === 0) {
      await this.prisma.orderSettlementAdjustment.updateMany({
        where: {
          orderId: input.order.orderId,
          sourceType,
          sourceId,
          status: 'PENDING',
        },
        data: {
          status: 'CANCELLED',
          metadata: {
            cancelledReason: 'production_settlement_adjustment_zeroed',
            productionBatchSettlementId: input.productionBatchSettlementId,
          },
        },
      });
      return;
    }

    const requiresCustomerPayment = amount > 0;
    const adjustmentType = requiresCustomerPayment ? 'EXTRA_PAYMENT' : 'REFUND';
    const reason = requiresCustomerPayment
      ? `生产结算需补收差价 ${Math.abs(amount).toFixed(2)} 元`
      : `生产成品缺口 ${input.shortageG}g，建议退差价`;
    const metadata: Prisma.InputJsonObject = {
      productionBatchSettlementId: input.productionBatchSettlementId,
      orderSettlementId: input.orderSettlementId,
      orderItemIds: input.order.orderItemIds,
      plannedOutputG: input.order.plannedOutputG,
      actualOutputG: input.actualOutputG,
      shortageG: input.shortageG,
      suggestedAdjustmentAmount: amount,
    };

    await this.prisma.orderSettlementAdjustment.upsert({
      where: {
        orderId_sourceType_sourceId: {
          orderId: input.order.orderId,
          sourceType,
          sourceId,
        },
      },
      create: {
        orderId: input.order.orderId,
        sourceType,
        sourceId,
        adjustmentType,
        amount,
        reason,
        status: 'PENDING',
        requiresCustomerPayment,
        visibleToCustomer: true,
        createdBy: 'system',
        metadata,
      },
      update: {
        adjustmentType,
        amount,
        reason,
        status: 'PENDING',
        requiresCustomerPayment,
        visibleToCustomer: true,
        metadata,
      },
    });
  }

  private extractEstimatedCost(snapshot: unknown): number {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      return 0;
    }

    const record = snapshot as Record<string, unknown>;
    const totalProductCost = this.toNumber(record.totalProductCost);
    if (totalProductCost > 0) {
      return this.roundNumber(totalProductCost, 2);
    }

    return this.roundNumber(
      this.toNumber(record.costIngredients) +
        this.toNumber(record.costPackaging) +
        this.toNumber(record.costLabor) +
        this.toNumber(record.costOverhead),
      2,
    );
  }

  private calculateShortageAdjustment(
    baseAmount: number,
    shortageG: number,
    plannedOutputG: number,
  ): number {
    if (baseAmount <= 0 || shortageG <= 0 || plannedOutputG <= 0) {
      return 0;
    }

    return this.roundNumber((baseAmount * shortageG) / plannedOutputG, 2);
  }

  private toNumber(value: unknown): number {
    if (value === null || value === undefined) {
      return 0;
    }

    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private roundNumber(value: number, digits: number): number {
    const factor = 10 ** digits;
    return Math.round((value + Number.EPSILON) * factor) / factor;
  }
}
