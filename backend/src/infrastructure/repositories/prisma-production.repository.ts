/**
 * Prisma Production Repository Implementation
 * Phase 8.10: Production & Packaging MVP
 */

import { Injectable, Logger } from '@nestjs/common';
import { ProductionBatchRepository } from '../../domain/production/production.repository';
import { ProductionBatch } from '../../domain/production/production-batch.entity';
import { PackagingUnit } from '../../domain/production/packaging-unit.entity';
import { ProductionBatchStatus } from '../../domain/production/enums';
import { OrderItem } from '../../domain/order/order-item.entity';
import type { RecipeSnapshot } from '../../domain/recipe/types';
import { PrismaService } from '../prisma.service';

@Injectable()
export class PrismaProductionRepository implements ProductionBatchRepository {
  private readonly logger = new Logger(PrismaProductionRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<ProductionBatch | null> {
    const record = await this.prisma.productionBatch.findUnique({
      where: { id },
      include: { packagingUnits: true },
    });
    if (!record) return null;
    const snapshotByRef = await this.loadSnapshotRefs(
      record.packagingUnits || [],
    );
    return this.mapToDomain(record, snapshotByRef);
  }

  async findByProductionDate(date: Date): Promise<ProductionBatch[]> {
    // Extract date part (YYYY-MM-DD) for comparison
    // 使用整天范围查询，兼容传入的任意时间点
    const dateStart = new Date(date);
    dateStart.setHours(0, 0, 0, 0);
    const dateEnd = new Date(date);
    dateEnd.setHours(23, 59, 59, 999);

    const records = await this.prisma.productionBatch.findMany({
      where: {
        productionDate: {
          gte: dateStart,
          lte: dateEnd,
        },
      },
      include: { packagingUnits: true },
      orderBy: { createdAt: 'desc' },
    });
    return this.mapRecords(records);
  }

  async findByStatus(status: string): Promise<ProductionBatch[]> {
    const records = await this.prisma.productionBatch.findMany({
      where: { status: status as any },
      include: { packagingUnits: true },
      orderBy: { createdAt: 'desc' },
    });
    return this.mapRecords(records);
  }

  async findAll(): Promise<ProductionBatch[]> {
    const records = await this.prisma.productionBatch.findMany({
      include: { packagingUnits: true },
      orderBy: { createdAt: 'desc' },
    });
    return this.mapRecords(records);
  }

  /**
   * Allocate OrderItems to a production batch (Phase 8.11)
   * Updates OrderItems with productionBatchId and allocatedAt atomically
   * Only updates items that are not yet allocated (productionBatchId is null)
   */
  async allocateOrderItems(
    orderItemIds: string[],
    productionBatchId: string,
  ): Promise<number> {
    if (orderItemIds.length === 0) {
      return 0;
    }

    // Use raw SQL to ensure atomic allocation and avoid Prisma type issues
    // Only update items that are not yet allocated (productionBatchId is null)
    const now = new Date();
    // Build parameterized query with proper escaping
    const placeholders = orderItemIds.map((_, i) => `$${i + 3}`).join(', ');

    const query = `
      UPDATE "order_item"
      SET "production_batch_id" = $1::text, "allocated_at" = $2::timestamp
      WHERE "id" IN (${placeholders})
      AND "production_batch_id" IS NULL
    `;

    try {
      const result = await this.prisma.$executeRawUnsafe(
        query,
        productionBatchId,
        now,
        ...orderItemIds,
      );

      const updatedCount = typeof result === 'number' ? result : 0;
      this.logger.debug(
        `Allocated ${updatedCount} of ${orderItemIds.length} OrderItems to batch ${productionBatchId}`,
      );

      return updatedCount;
    } catch (error) {
      this.logger.error(
        `[PrismaProductionRepository] Error allocating order items:`,
        error,
      );
      if (error instanceof Error) {
        this.logger.error(
          `[PrismaProductionRepository] Error stack:`,
          error.stack,
        );
        this.logger.error(
          `[PrismaProductionRepository] Error message:`,
          error.message,
        );
      }
      throw error;
    }
  }

  async save(batch: ProductionBatch): Promise<ProductionBatch> {
    const existing = await this.prisma.productionBatch.findUnique({
      where: { id: batch.id },
      select: { id: true },
    });

    if (!existing) {
      // Create new batch with packaging units in transaction
      await this.prisma.$transaction(async (tx: any) => {
        // Step 1: Create ProductionBatch
        await tx.productionBatch.create({
          data: {
            id: batch.id,
            productionDate: batch.productionDate,
            status: batch.status as any,
            plannedOutputG: batch.plannedOutputG,
            actualOutputG: batch.actualOutputG,
            surplusG: batch.surplusG,
            shortageG: batch.shortageG,
            actualCost: batch.actualCost,
            costSettlementSnapshot: batch.costSettlementSnapshot as any,
            completedAt: batch.completedAt,
            // 来源：订单履约 or 试吃装备货。备货批次没有顾客订单
            source: ((batch as any).source as any) ?? 'ORDER',
            tastingPackProductionPlanId:
              ((batch as any).tastingPackProductionPlanId as any) ?? null,
          },
        });

        // Step 2: Create PackagingUnits
        if (batch.packagingUnits.length > 0) {
          await tx.packagingUnit.createMany({
            data: batch.packagingUnits.map((unit) => ({
              id: unit.id,
              productionBatchId: batch.id, // Set the batchId here
              // 订单锅只存引用，配方从来源订单明细取；备货锅仍存整份
              recipeSnapshot: unit.recipeSnapshotRefOrderItemId
                ? null
                : (unit.recipeSnapshot as any),
              recipeSnapshotRefOrderItemId:
                unit.recipeSnapshotRefOrderItemId ?? null,
              totalProductionG: unit.totalProductionG,
              sourceOrderItemIds: unit.sourceOrderItemIds,
              // Phase 8.12: Kitchen task fields (defaults)
              status: (unit.status as any) || 'PENDING',
              ingredientsUsageSnapshot: unit.ingredientsUsageSnapshot
                ? (unit.ingredientsUsageSnapshot as any)
                : null,
              photosRaw: unit.photosRaw || [],
              photosCooked: unit.photosCooked || [],
              photosPortioned: unit.photosPortioned || [],
              resultStatus: unit.resultStatus,
              actualOutputG: unit.actualOutputG,
              surplusG: unit.surplusG,
              shortageG: unit.shortageG,
              resultPhotoUrls: unit.resultPhotoUrls || [],
              completedAt: unit.completedAt,
              completedBy: unit.completedBy,
              inventoryDeductedAt: unit.inventoryDeductedAt,
              inventoryDeductionError: unit.inventoryDeductionError,
              // 备货批次的分装计划（订单批次为空，看订单明细即可）
              stockPortionPlan:
                ((unit as any).stockPortionPlan as any) ?? undefined,
            })),
          });
          this.logger.debug(
            `Created ${batch.packagingUnits.length} packaging units for batch ${batch.id}`,
          );
        } else {
          this.logger.warn(
            `Batch ${batch.id} has no packaging units to create`,
          );
        }
      });
    } else {
      // Update: only status can be updated (immutability for productionDate and packagingUnits)
      await this.prisma.productionBatch.update({
        where: { id: batch.id },
        data: {
          status: batch.status as any,
          plannedOutputG: batch.plannedOutputG,
          actualOutputG: batch.actualOutputG,
          surplusG: batch.surplusG,
          shortageG: batch.shortageG,
          actualCost: batch.actualCost,
          costSettlementSnapshot: batch.costSettlementSnapshot as any,
          completedAt: batch.completedAt,
        },
      });
    }

    // Return fresh copy with packaging units included
    const saved = await this.prisma.productionBatch.findUnique({
      where: { id: batch.id },
      include: { packagingUnits: true },
    });
    if (!saved) {
      this.logger.error(`Failed to load batch after save: ${batch.id}`);
      return batch;
    }
    const snapshotByRef = await this.loadSnapshotRefs(
      saved.packagingUnits || [],
    );
    return this.mapToDomain(saved, snapshotByRef);
  }

  // Phase 8.12: Kitchen task operations
  async findPackagingUnitById(id: string): Promise<PackagingUnit | null> {
    const record = await (this.prisma as any).packagingUnit.findUnique({
      where: { id },
    });
    if (!record) return null;
    const snapshotByRef = await this.loadSnapshotRefs([record]);
    return this.mapPackagingUnitToDomain(record, snapshotByRef);
  }

  async updatePackagingUnit(unit: PackagingUnit): Promise<PackagingUnit> {
    await (this.prisma as any).packagingUnit.update({
      where: { id: unit.id },
      data: {
        status: unit.status as any,
        ...(unit.recipeSnapshotRefOrderItemId === null &&
        (unit.recipeSnapshot as any)?._productionSupplementResolved
          ? {
              recipeSnapshot: unit.recipeSnapshot as any,
              recipeSnapshotRefOrderItemId: null,
            }
          : {}),
        ingredientsUsageSnapshot: unit.ingredientsUsageSnapshot
          ? (unit.ingredientsUsageSnapshot as any)
          : null,
        photosRaw: unit.photosRaw,
        photosCooked: unit.photosCooked,
        photosPortioned: unit.photosPortioned,
        resultStatus: unit.resultStatus,
        actualOutputG: unit.actualOutputG,
        surplusG: unit.surplusG,
        shortageG: unit.shortageG,
        resultPhotoUrls: unit.resultPhotoUrls,
        completedAt: unit.completedAt,
        completedBy: unit.completedBy,
        inventoryDeductedAt: unit.inventoryDeductedAt,
        inventoryDeductionError: unit.inventoryDeductionError,
      },
    });

    const saved = await (this.prisma as any).packagingUnit.findUnique({
      where: { id: unit.id },
    });
    if (!saved) {
      this.logger.error(
        `Failed to load packaging unit after update: ${unit.id}`,
      );
      return unit;
    }
    const snapshotByRef = await this.loadSnapshotRefs([saved]);
    return this.mapPackagingUnitToDomain(saved, snapshotByRef);
  }

  async findBatchesByPackagingUnitStatus(
    status: string,
  ): Promise<ProductionBatch[]> {
    try {
      // Find all packaging units with the given status, then get their batches
      // Use raw query with proper enum casting for PostgreSQL
      const batchIds = await this.prisma.$queryRawUnsafe<
        Array<{ production_batch_id: string }>
      >(
        `SELECT DISTINCT production_batch_id 
         FROM packaging_unit 
         WHERE status = $1::"PackagingUnitStatus"`,
        status,
      );

      // Load batches by IDs
      const batchIdsList = batchIds.map((row) => row.production_batch_id);
      if (batchIdsList.length === 0) {
        return [];
      }

      const batches = await this.prisma.productionBatch.findMany({
        where: { id: { in: batchIdsList } },
        include: { packagingUnits: true },
      });

      return this.mapRecords(batches);
    } catch (error: any) {
      this.logger.error('Error in findBatchesByPackagingUnitStatus:', {
        message: error?.message,
        stack: error?.stack,
        status: status,
      });
      throw error;
    }
  }

  /**
   * Check if all packaging units in a batch are completed (database-based)
   * Phase 8.14: This method queries the database directly, not relying on domain object hydration
   * @param batchId Production batch ID
   * @returns true if all units are COMPLETED, false otherwise (or if batch has no units)
   */
  async areAllUnitsCompleted(batchId: string): Promise<boolean> {
    try {
      // Count total units for this batch
      const totalCount = await (this.prisma as any).packagingUnit.count({
        where: { productionBatchId: batchId },
      });

      if (totalCount === 0) {
        // Empty batch cannot be completed
        return false;
      }

      // Count incomplete units (status != COMPLETED)
      const incompleteCount = await (this.prisma as any).packagingUnit.count({
        where: {
          productionBatchId: batchId,
          status: { not: 'COMPLETED' },
        },
      });

      // All units are completed if incomplete count is 0
      return incompleteCount === 0;
    } catch (error: any) {
      this.logger.error('Error in areAllUnitsCompleted:', {
        message: error?.message,
        stack: error?.stack,
        batchId,
      });
      // On error, return false to be safe (don't auto-complete)
      return false;
    }
  }

  /**
   * Deallocate order items from a production batch
   * Sets productionBatchId to null for the specified order items
   */
  async deallocateOrderItems(orderItemIds: string[]): Promise<void> {
    if (orderItemIds.length === 0) {
      return;
    }

    await this.prisma.orderItem.updateMany({
      where: {
        id: { in: orderItemIds },
      },
      data: {
        productionBatchId: null,
        allocatedAt: null,
      },
    });

    this.logger.log(
      `Deallocated ${orderItemIds.length} order items from production batch`,
    );
  }

  /**
   * Delete a production batch
   * Cascades to delete all associated packaging units
   */
  async delete(batchId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // 1. Delete all packaging units (cascade)
      await tx.packagingUnit.deleteMany({
        where: { productionBatchId: batchId },
      });

      // 2. Delete the production batch
      await tx.productionBatch.delete({
        where: { id: batchId },
      });
    });

    this.logger.log(`Deleted production batch ${batchId}`);
  }

  /** 批量取「引用快照」：订单锅的配方从来源订单明细读，不复制 */
  private async loadSnapshotRefs(units: any[]): Promise<Map<string, any>> {
    const refs = Array.from(
      new Set(
        units
          .map((unit) => unit?.recipeSnapshotRefOrderItemId)
          .filter(
            (ref): ref is string =>
              typeof ref === 'string' && ref.length > 0,
          ),
      ),
    );
    if (refs.length === 0) return new Map();
    const items = await this.prisma.orderItem.findMany({
      where: { id: { in: refs } },
      select: { id: true, recipeSnapshot: true },
    });
    return new Map(items.map((item) => [item.id, item.recipeSnapshot]));
  }

  /** 批量映射；同一批锅只查一次引用，避免 N+1 */
  private async mapRecords(records: any[]): Promise<ProductionBatch[]> {
    const units = records.flatMap((record) => record.packagingUnits || []);
    const snapshotByRef = await this.loadSnapshotRefs(units);
    return records.map((record) => this.mapToDomain(record, snapshotByRef));
  }

  private mapPackagingUnitToDomain(
    pu: any,
    snapshotByRef?: Map<string, any>,
  ): PackagingUnit {
    // Ensure sourceOrderItemIds is always an array
    let sourceOrderItemIds: string[] = [];
    if (Array.isArray(pu.sourceOrderItemIds)) {
      sourceOrderItemIds = pu.sourceOrderItemIds;
    } else if (typeof pu.sourceOrderItemIds === 'string') {
      try {
        const parsed = JSON.parse(pu.sourceOrderItemIds);
        sourceOrderItemIds = Array.isArray(parsed) ? parsed : [];
      } catch {
        sourceOrderItemIds = pu.sourceOrderItemIds
          ? [pu.sourceOrderItemIds]
          : [];
      }
    }

    // Phase 8.12: Handle photos arrays
    const photosRaw = Array.isArray(pu.photosRaw) ? pu.photosRaw : [];
    const photosCooked = Array.isArray(pu.photosCooked) ? pu.photosCooked : [];
    const photosPortioned = Array.isArray(pu.photosPortioned)
      ? pu.photosPortioned
      : [];
    const resultPhotoUrls = Array.isArray(pu.resultPhotoUrls)
      ? pu.resultPhotoUrls
      : [];

    // Phase 8.12: Handle ingredients usage snapshot
    let ingredientsUsageSnapshot = null;
    if (pu.ingredientsUsageSnapshot) {
      try {
        ingredientsUsageSnapshot =
          typeof pu.ingredientsUsageSnapshot === 'string'
            ? JSON.parse(pu.ingredientsUsageSnapshot)
            : pu.ingredientsUsageSnapshot;
      } catch {
        ingredientsUsageSnapshot = null;
      }
    }

    /**
     * 订单锅：配方从来源订单明细取（引用），不读自己身上的副本。
     * 备货锅没有引用，仍读自己存的快照；两者都没有时给空对象，
     * 让调用方按「快照缺失」处理，而不是抛构造错误。
     */
    const recipeSnapshotRefOrderItemId =
      pu.recipeSnapshotRefOrderItemId ?? null;
    const recipeSnapshot = (pu.recipeSnapshot ??
      (recipeSnapshotRefOrderItemId
        ? snapshotByRef?.get(recipeSnapshotRefOrderItemId)
        : null)) as unknown as RecipeSnapshot;
    const unit = new PackagingUnit(
      pu.id,
      pu.productionBatchId,
      recipeSnapshot ?? ({} as RecipeSnapshot),
      pu.totalProductionG,
      sourceOrderItemIds,
      pu.createdAt,
      pu.status || 'PENDING',
      ingredientsUsageSnapshot,
      photosRaw,
      photosCooked,
      photosPortioned,
      pu.updatedAt ? new Date(pu.updatedAt) : new Date(),
      pu.resultStatus ?? null,
      pu.actualOutputG !== undefined && pu.actualOutputG !== null
        ? Number(pu.actualOutputG)
        : null,
      pu.surplusG !== undefined && pu.surplusG !== null
        ? Number(pu.surplusG)
        : 0,
      pu.shortageG !== undefined && pu.shortageG !== null
        ? Number(pu.shortageG)
        : 0,
      resultPhotoUrls,
      pu.completedAt ? new Date(pu.completedAt) : null,
      // 备货锅的分装计划（订单锅为 null）
      pu.stockPortionPlan ?? null,
      pu.completedBy ?? null,
      pu.inventoryDeductedAt ? new Date(pu.inventoryDeductedAt) : null,
      pu.inventoryDeductionError ?? null,
    );
    unit.recipeSnapshotRefOrderItemId = recipeSnapshotRefOrderItemId;
    return unit;
  }

  private mapToDomain(
    record: any,
    snapshotByRef?: Map<string, any>,
  ): ProductionBatch {
    const packagingUnits = (record.packagingUnits || []).map((pu: any) =>
      this.mapPackagingUnitToDomain(pu, snapshotByRef),
    );

    const batch = new ProductionBatch(
      record.id,
      record.productionDate,
      record.status as ProductionBatchStatus,
      packagingUnits,
      record.createdAt,
      record.plannedOutputG !== undefined && record.plannedOutputG !== null
        ? Number(record.plannedOutputG)
        : null,
      record.actualOutputG !== undefined && record.actualOutputG !== null
        ? Number(record.actualOutputG)
        : null,
      record.surplusG !== undefined && record.surplusG !== null
        ? Number(record.surplusG)
        : 0,
      record.shortageG !== undefined && record.shortageG !== null
        ? Number(record.shortageG)
        : 0,
      record.actualCost !== undefined && record.actualCost !== null
        ? Number(record.actualCost)
        : null,
      record.costSettlementSnapshot ?? null,
      record.completedAt ? new Date(record.completedAt) : null,
    );
    // 批次来源同样挂载到对象上，供排产/展示区分订单批次与备货批次
    (batch as any).source = record.source ?? 'ORDER';
    (batch as any).tastingPackProductionPlanId =
      record.tastingPackProductionPlanId ?? null;
    return batch;
  }

  /**
   * Find order items by IDs
   */
  async findOrderItemsByIds(orderItemIds: string[]): Promise<OrderItem[]> {
    const items = await this.prisma.orderItem.findMany({
      where: {
        id: { in: orderItemIds },
      },
    });

    // Map to OrderItem domain entities
    return items.map(
      (item) =>
        new OrderItem(
          item.id,
          item.orderId,
          item.dogId,
          item.recipeSnapshot as unknown as RecipeSnapshot,
          item.quantityG,
          item.packageCount,
          item.packageSpecG,
          item.customRequirements,
          item.dailyIntakeG ?? 0, // Provide default value if null
          item.vacuumBagSpec,
          item.productionBatchId,
          item.allocatedAt,
          (item as any).packagePlan ?? null,
        ),
    );
  }

  /**
   * Find first completed packaging unit for an order
   * Used to display production photos in order detail
   */
  async findFirstCompletedByOrderId(
    orderId: string,
  ): Promise<PackagingUnit | null> {
    // First, find order items for this order
    const orderItems = await this.prisma.orderItem.findMany({
      where: { orderId },
      select: { id: true },
    });

    if (orderItems.length === 0) {
      return null;
    }

    const orderItemIds = orderItems.map((item) => item.id);

    // Find packaging units that have these order items in their sourceOrderItemIds
    const packagingUnits = await (this.prisma as any).packagingUnit.findMany({
      where: {
        status: 'COMPLETED',
        sourceOrderItemIds: {
          hasSome: orderItemIds,
        },
      },
      orderBy: {
        updatedAt: 'asc',
      },
      take: 1,
    });

    if (packagingUnits.length === 0) {
      return null;
    }

    return this.mapPackagingUnitToDomain(packagingUnits[0]);
  }
}
