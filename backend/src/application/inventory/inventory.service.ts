/**
 * Inventory Service
 * Maintains inventory as an append-only ledger and exposes
 * operational workflows such as manual adjustments and stocktakes.
 */

import {
  Injectable,
  Inject,
  Optional,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import type { InventoryRepository } from '../../domain/inventory/inventory.repository';
import {
  InventoryAdjustment,
  InventoryAdjustmentCategory,
  InventoryAdjustmentMode,
  InventoryAdjustmentReviewStatus,
  InventoryLedgerEntry,
  InventorySourceType,
  InventoryStocktake,
  InventoryStocktakeLine,
  InventoryStocktakeStatus,
} from '../../domain/inventory';
import type { ProductionBatchRepository } from '../../domain/production/production.repository';
import { assertRejectNote, canEdit, isWithinTolerance } from './stocktake-rules';
import { AutoDisableTraceSupplementService } from './auto-disable-trace-supplement.service';
import { formatSupplementUnitConcentration } from '../production/supplement-concentration.util';
import {
  evaluateConsumptionFactorCalibration,
  MAX_CONSUMPTION_FACTOR,
  MIN_CONSUMPTION_FACTOR,
  NET_ORDERING_CALIBRATION_THRESHOLD,
  normalizeConsumptionFactor,
  resolveEffectiveConsumptionFactor,
  shouldEnableNetOrderingAfterCalibration,
  type FactorChangeStatus,
} from '../../domain/inventory/consumption-factor';
import { PackagingUnitStatus } from '../../domain/production/enums';
import { PRODUCTION_BATCH_REPOSITORY } from '../production/production.service';
import { resolveBaseUnitLabel } from '../../domain/ingredient/unit-label';
import {
  DEFAULT_SUPPLEMENT_STORAGE_CONDITION,
  evaluateSupplementIssues,
  resolveSupplementDisplayUnit,
  suggestSupplementOilBased,
  suggestSupplementPhysicalForm,
  suggestSupplementShelfLifeMonths,
  type SupplementIssuePhysicalForm,
} from '../supplement-shop/supplement-catalog-issues';
export interface PurchaseInboundRecord {
  id: string;
  ingredientId: string;
  actualBaseQuantity?: number | { toString(): string } | null;
  procurementSkuId?: string | null;
  inboundVersion?: number | null;
}

export const INVENTORY_REPOSITORY = Symbol('INVENTORY_REPOSITORY');

export interface InventoryLedgerQueryDto {
  ingredientId?: string;
  limit?: number;
}

export interface InventoryLedgerItemDto {
  id: string;
  ingredientId: string;
  ingredientName: string;
  procurementSkuId?: string | null;
  procurementSkuName?: string | null;
  deltaG: number;
  stockUnitLabel: string;
  sourceType: InventorySourceType;
  sourceId: string;
  sourceLabel: string;
  sourceDescription: string | null;
  quantityBeforeG: number | null;
  quantityAfterG: number | null;
  expectedQuantityG: number | null;
  countedQuantityG: number | null;
  createdAt: string;
}

export interface CreateInventoryAdjustmentDto {
  ingredientId: string;
  procurementSkuId?: string;
  adjustmentMode: InventoryAdjustmentMode;
  quantity: number;
  reason: string;
  note?: string | null;
  /** 报废/领用分类；不传 = 后台普通调整，不进复核 */
  category?: InventoryAdjustmentCategory;
  /** 关联的生产锅次 ID（完工顺手自用记录时写入） */
  packagingUnitId?: string | null;
  /** 客户端幂等键（同一次批量提交重试绝不重复记账） */
  clientRequestId?: string | null;
}

export interface InternalUseBatchItemInput {
  ingredientId: string;
  quantity: number;
  note?: string | null;
}

export interface CreateInternalUseBatchDto {
  clientRequestId: string;
  packagingUnitId?: string | null;
  category?: InventoryAdjustmentCategory | null;
  reason?: string | null;
  items: InternalUseBatchItemInput[];
}

export interface QuickUseCatalogItemDto {
  ingredientId: string;
  name: string;
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  baseUnit: string;
  stockUnitLabel: string;
  brand: string | null;
  productModel: string | null;
  onHandQuantityG: number;
  unitCostPerBase?: number | null;
  recentInternalUseCount: number;
}

export interface TodayProducedFoodLeftoverDto {
  ingredientId: string;
  name: string;
  baseUnit: string;
  stockUnitLabel: string;
  brand: string | null;
  productModel: string | null;
  /** 今日生产领用累计消耗量（正数） */
  todayUsedQuantityG: number;
  /** 当前账面剩余库存（仅返回 > 0 的项） */
  onHandQuantityG: number;
  /** 今日是否有商超/采购入库（用于前端把当日买菜鲜菜置顶并标「今日买菜」） */
  purchasedToday: boolean;
  unitCostPerBase?: number | null;
}

export interface QuickUseCatalogDto {
  items: QuickUseCatalogItemDto[];
  todayRecords: InventoryAdjustmentDto[];
  /** 标记为无需入库（inventoryTracked = false）的原料 ID，供完工页过滤饮用水等不跟踪库存的食材 */
  untrackedIngredientIds: string[];
  /** 今日生产实际用到的、且当前账面仍有余量的食材（供工作台一键勾选按废料清零） */
  todayProducedFoods: TodayProducedFoodLeftoverDto[];
}

export interface InventoryAdjustmentDto {
  id: string;
  ingredientId: string;
  ingredientName: string;
  procurementSkuId?: string | null;
  stockUnitLabel: string;
  adjustmentMode: InventoryAdjustmentMode;
  quantityBeforeG: number;
  quantityAfterG: number;
  deltaG: number;
  reason: string;
  note: string | null;
  category: InventoryAdjustmentCategory;
  reviewStatus: InventoryAdjustmentReviewStatus;
  costAmount: number | null;
  packagingUnitId?: string | null;
  clientRequestId?: string | null;
  createdBy?: string | null;
  createdByName?: string | null;
  reversed?: boolean;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  reversesAdjustmentId: string | null;
  createdAt: string;
}

export interface CreateInventoryStocktakeLineDto {
  ingredientId: string;
  procurementSkuId?: string;
  /** null / 省略 = 未盘，不生成流水 */
  countedQuantityG?: number | null;
}

export interface CreateInventoryStocktakeDto {
  note?: string | null;
  lines: CreateInventoryStocktakeLineDto[];
}

export interface InventoryStocktakePortionDto {
  id: string;
  lineId: string;
  procurementSkuId: string | null;
  procurementSkuName: string | null;
  /** 品牌：商品有则用商品的，没有则回退原料档案 */
  brand: string | null;
  /** 采购渠道：商品有则用商品的，没有则回退原料档案 */
  purchaseChannel: string | null;
  locationLabel: string | null;
  countedQuantityG: number | null;
  isCounted: boolean;
  confirmedAt?: string | null;
  isConfirmed?: boolean;
}

export interface InventoryStocktakeLineDto {
  id: string;
  ingredientId: string;
  procurementSkuId?: string | null;
  procurementSkuName?: string | null;
  ingredientName: string;
  ingredientType?: string | null;
  stockUnitLabel: string;
  /** 原料档案上的品牌/规格/渠道：补剂、包材没有商品层，靠它们描述 */
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  expectedQuantityG: number;
  countedQuantityG: number | null;
  deltaG: number | null;
  isCounted: boolean;
  countedAt: string | null;
  confirmedAt?: string | null;
  isConfirmed?: boolean;
  withinTolerance: boolean | null;
  /** 是否用于采购/生产 */
  procurementEnabled?: boolean;
  /** 是否需要入库/记库存（false = 当日采买即用即弃、无需入库） */
  inventoryTracked?: boolean;
  /** 补剂商城是否已上架（独立于生产池） */
  supplementRetailEnabled?: boolean;
  /** 补剂商城上架准备状态（仅补剂有值；非盲盘敏感字段） */
  retailReadyStatus?: 'ON' | 'READY' | 'MISSING_FIELDS' | 'UNSUPPORTED' | null;
  /** 补剂是否已补齐采购单位与换算倍数（非补剂恒为 true） */
  hasPurchaseSpec?: boolean;
  /** 所属补剂等价组（仅补剂可能有值） */
  equivalenceGroupId?: string | null;
  equivalenceGroupName?: string | null;
  /** 实耗系数学习与校准信息 */
  periodRecipeUsageG?: number | null;
  periodDeductedG?: number | null;
  periodActualUsageG?: number | null;
  previousConsumptionFactor?: number | null;
  observedConsumptionFactor?: number | null;
  suggestedConsumptionFactor?: number | null;
  appliedConsumptionFactor?: number | null;
  factorChangeStatus?: FactorChangeStatus | null;
  factorChangeNote?: string | null;
  currentConsumptionFactor?: number | null;
  calibrationCount?: number | null;
  netOrderingEnabled?: boolean;
  /** 明细点：食材按商品/位置拆开录入；汇总结果写回本行的 countedQuantityG */
  portions: InventoryStocktakePortionDto[];
}

export interface StocktakePortionDraft {
  /** 已有的点：传 id + 实盘；remove=true 表示删掉这个点 */
  id: string;
  countedQuantityG?: number | null;
  /** 位置/批次，可选；传了才更新 */
  locationLabel?: string | null;
  /** 显式确认标记：true = 已点确认，false = 改回待确认，不传则保留原状态 */
  confirmed?: boolean;
  remove?: boolean;
}

export interface StocktakeNewPortionDraft {
  lineId: string;
  procurementSkuId?: string | null;
  locationLabel?: string | null;
}

export interface InventoryStocktakeDto {
  id: string;
  type: 'OPENING' | 'ROUTINE';
  status: InventoryStocktakeStatus;
  createdBy: string | null;
  note: string | null;
  createdAt: string;
  appliedAt: string | null;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  lineCount: number;
  varianceCount: number;
  totalAbsDeltaG: number;
  pendingFactorConfirmCount?: number;
  autoCalibratedCount?: number;
  lines: InventoryStocktakeLineDto[];
}

export interface InventoryAvailabilitySnapshot {
  ingredientId: string;
  onHandQuantityG: number;
  allocatedQuantityG: number;
  /** 可用 = 现存 − 已占用；**不减在途** */
  availableQuantityG: number;
  /** 已下单未到货（只减"还差多少要买"，不减可用） */
  inTransitQuantityG: number;
}

export interface ProcurementSkuInventoryBalance {
  currentStock: number;
  hasLedger: boolean;
}

export interface CreateInventoryAllocationDto {
  targetDate: Date;
  purchaseListId?: string | null;
  sourceOrderIds: string[];
  createdById?: string | null;
  lines: Array<{
    ingredientId: string;
    procurementSkuId?: string | null;
    quantityG: number;
  }>;
}

export interface ConsumeInventoryAllocationResult {
  consumedAllocationCount: number;
  ledgerEntryCount: number;
  totalConsumedQuantityG: number;
  totalInventoryCost: number;
  /** 本次因仍有未完成账面扣料的锅次而暂缓释放预占 */
  deferredDueToUndeductedUnits?: boolean;
  undeductedUnitCount?: number;
}

export interface RecordProductionSurplusLineDto {
  ingredientId: string;
  procurementSkuId?: string | null;
  quantityG: number;
  costAmount?: number;
}

type IngredientStockMeta = {
  id: string;
  name: string;
  baseUnit: string;
  unitDisplayLabel: string | null;
};

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    @Inject(INVENTORY_REPOSITORY)
    private readonly inventoryRepository: InventoryRepository,
    @Inject(PRODUCTION_BATCH_REPOSITORY)
    private readonly productionRepository: ProductionBatchRepository,
    private readonly prisma: PrismaService,
    @Optional()
    private readonly autoDisableTraceSupplement?: AutoDisableTraceSupplementService,
  ) {}

  /**
   * Deduct inventory from a completed kitchen task.
   * Must be idempotent: same PackagingUnit cannot deduct twice.
   */
  async deductFromKitchenTask(packagingUnitId: string): Promise<void> {
    const unit =
      await this.productionRepository.findPackagingUnitById(packagingUnitId);
    if (!unit) {
      throw new BadRequestException(
        `PackagingUnit not found: ${packagingUnitId}`,
      );
    }

    if (unit.status !== PackagingUnitStatus.COMPLETED) {
      throw new BadRequestException(
        `Cannot deduct inventory: PackagingUnit status is ${unit.status}, must be COMPLETED`,
      );
    }

    if (!unit.ingredientsUsageSnapshot) {
      throw new BadRequestException(
        `Cannot deduct inventory: ingredientsUsageSnapshot is missing for PackagingUnit ${packagingUnitId}`,
      );
    }

    const snapshot = unit.ingredientsUsageSnapshot;
    const ingredientIds = Object.keys(snapshot);

    for (const ingredientId of ingredientIds) {
      const exists = await this.inventoryRepository.existsBySourceAndIngredient(
        InventorySourceType.KITCHEN_TASK,
        packagingUnitId,
        ingredientId,
      );

      if (exists) {
        this.logger.warn(
          `Inventory deduction already exists for PackagingUnit ${packagingUnitId}, ingredient ${ingredientId}. Skipping.`,
        );
        return;
      }
    }

    const untrackedIds = await this.loadUntrackedIngredientIds(ingredientIds);
    const ledgerEntries: InventoryLedgerEntry[] = [];

    for (const [ingredientId, usage] of Object.entries(snapshot)) {
      if (untrackedIds.has(ingredientId)) {
        this.logger.log(
          `Skipping ingredient ${ingredientId}: marked as non-stocked (inventoryTracked=false)`,
        );
        continue;
      }
      if (usage.actual_g <= 0) {
        this.logger.warn(
          `Skipping ingredient ${ingredientId}: actual_g is ${usage.actual_g} (must be positive)`,
        );
        continue;
      }

      ledgerEntries.push(
        new InventoryLedgerEntry(
          randomUUID(),
          ingredientId,
          -usage.actual_g,
          InventorySourceType.KITCHEN_TASK,
          packagingUnitId,
          new Date(),
        ),
      );
    }

    if (ledgerEntries.length === 0) {
      this.logger.warn(
        `No valid ledger entries to create for PackagingUnit ${packagingUnitId}`,
      );
      return;
    }

    try {
      await this.inventoryRepository.recordEntries(ledgerEntries);
      this.logger.log(
        `Successfully deducted inventory for PackagingUnit ${packagingUnitId}: ${ledgerEntries.length} entries`,
      );
      if (this.autoDisableTraceSupplement && ledgerEntries.length > 0) {
        await this.autoDisableTraceSupplement.checkAndDisableTraceSupplements({
          ingredientIds: ledgerEntries.map((entry) => entry.ingredientId),
          triggerReason: '生产完工自动扣库',
          getReplenishmentInTransit: (ids) =>
            this.getReplenishmentInTransitByIngredientIds(ids),
        });
      }
    } catch (error: any) {
      if (
        error.code === 'P2002' ||
        error.message?.includes('Unique constraint')
      ) {
        this.logger.warn(
          `Unique constraint violation for PackagingUnit ${packagingUnitId}. Deduction may already exist.`,
        );
        return;
      }
      throw error;
    }
  }

  /**
   * Inbound inventory from purchase records.
   * Uses actualBaseQuantity as the canonical warehouse delta.
   */
  async inboundFromPurchaseRecords(
    purchaseRecords: PurchaseInboundRecord[],
    tx?: Prisma.TransactionClient,
  ): Promise<{ createdCount: number; skippedCount: number }> {
    if (purchaseRecords.length === 0) {
      return { createdCount: 0, skippedCount: 0 };
    }

    const run = async (client: Prisma.TransactionClient) => {
      let skippedCount = 0;
      const rows: any[] = [];
      const versions: Array<{ id: string; version: number }> = [];
      const untrackedIds = await this.loadUntrackedIngredientIds(
        purchaseRecords.map((record) => record.ingredientId),
        client,
      );

      for (const record of purchaseRecords) {
        if (untrackedIds.has(record.ingredientId)) {
          this.logger.log(
            `Skipping purchase record ${record.id}: ingredient ${record.ingredientId} is marked as non-stocked (inventoryTracked=false)`,
          );
          skippedCount++;
          continue;
        }
        const baseQuantity = Number(record.actualBaseQuantity || 0);
        if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) {
          this.logger.warn(
            `Skipping purchase record ${record.id}: actualBaseQuantity is ${record.actualBaseQuantity}`,
          );
          skippedCount++;
          continue;
        }

        // 同一采购记录的第几次入库：撤回不递减，再完成时 +1。
        const version = Number(record.inboundVersion ?? 0) + 1;
        const exists = await client.inventoryLedgerEntry.count({
          where: {
            sourceType: InventorySourceType.PURCHASE_RECORD as any,
            sourceId: record.id,
            sourceVersion: version,
            ingredientId: record.ingredientId,
          },
        });

        if (exists > 0) {
          skippedCount++;
          continue;
        }

        rows.push({
          id: randomUUID(),
          ingredientId: record.ingredientId,
          deltaG: baseQuantity,
          procurementSkuId: record.procurementSkuId ?? null,
          sourceType: InventorySourceType.PURCHASE_RECORD as any,
          sourceId: record.id,
          sourceVersion: version,
          costAmount: null,
          createdAt: new Date(),
        });
        versions.push({ id: record.id, version });
      }

      const result = rows.length
        ? await client.inventoryLedgerEntry.createMany({
            data: rows,
            skipDuplicates: true,
          })
        : { count: 0 };

      for (const item of versions) {
        await client.purchaseRecord.update({
          where: { id: item.id },
          data: { inboundVersion: item.version },
        });
      }

      if (result.count > 0) {
        this.logger.log(
          `Successfully inbounded ${result.count} purchase records into inventory`,
        );
      }

      return { createdCount: result.count, skippedCount };
    };

    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  /**
   * 撤回采购完成：按"当前版本"的入库流水写等量负数冲红，不删历史。
   * 金额从原流水读，不能用采购记录上的当前数量（撤回后可能被改过）。
   */
  async reversePurchaseRecordInboundsForPurchaseList(
    purchaseRecords: PurchaseInboundRecord[],
    tx?: Prisma.TransactionClient,
  ): Promise<{ reversedCount: number }> {
    const run = async (client: Prisma.TransactionClient) => {
      let reversedCount = 0;

      for (const record of purchaseRecords) {
        const version = Number(record.inboundVersion ?? 0);
        if (!version) {
          continue;
        }

        const originals = await client.inventoryLedgerEntry.findMany({
          where: {
            sourceType: InventorySourceType.PURCHASE_RECORD as any,
            sourceId: record.id,
            sourceVersion: version,
          },
        });

        if (originals.length === 0) {
          this.logger.warn(
            `Cannot reverse purchase record ${record.id}: no inbound entries at version ${version}`,
          );
          continue;
        }

        const rows = originals.map((entry) => ({
          id: randomUUID(),
          ingredientId: entry.ingredientId,
          deltaG: -Math.abs(Number(entry.deltaG)),
          procurementSkuId: entry.procurementSkuId,
          sourceType: InventorySourceType.PURCHASE_RECORD_REVERSAL as any,
          sourceId: record.id,
          sourceVersion: version,
          costAmount:
            entry.costAmount === null
              ? null
              : -Math.abs(Number(entry.costAmount)),
          createdAt: new Date(),
        }));

        const result = await client.inventoryLedgerEntry.createMany({
          data: rows,
          skipDuplicates: true,
        });
        reversedCount += result.count;
      }

      return { reversedCount };
    };

    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  /**
   * 已完工但未成功扣料的锅次（B2）：给后台"补扣"用。
   */
  async listUndeductedUnits(params: { from?: Date; to?: Date } = {}) {
    const completedAt: Record<string, Date> = {};
    if (params.from) completedAt.gte = params.from;
    if (params.to) completedAt.lte = params.to;

    const rows = await this.prisma.packagingUnit.findMany({
      where: {
        status: 'COMPLETED' as any,
        inventoryDeductedAt: null,
        ...(Object.keys(completedAt).length > 0 ? { completedAt } : {}),
      },
      orderBy: { completedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        productionBatchId: true,
        completedAt: true,
        completedBy: true,
        inventoryDeductionError: true,
        totalProductionG: true,
        ingredientsUsageSnapshot: true,
      },
    });

    return rows
      .filter((row) => row.ingredientsUsageSnapshot !== null)
      .map(({ ingredientsUsageSnapshot, ...rest }) => rest);
  }

  /**
   * Get current inventory balance for an ingredient (SUM(delta_g)).
   */
  async getBalanceByIngredient(ingredientId: string): Promise<number> {
    return this.inventoryRepository.getCurrentBalanceByIngredient(ingredientId);
  }

  async getProcurementSkuInventoryBalances(
    procurementSkuIds: string[],
  ): Promise<Map<string, ProcurementSkuInventoryBalance>> {
    const uniqueIds = Array.from(new Set(procurementSkuIds.filter(Boolean)));
    const result = new Map<string, ProcurementSkuInventoryBalance>();

    for (const procurementSkuId of uniqueIds) {
      result.set(procurementSkuId, {
        currentStock: 0,
        hasLedger: false,
      });
    }

    if (uniqueIds.length === 0) {
      return result;
    }

    const grouped = await this.prisma.inventoryLedgerEntry.groupBy({
      by: ['procurementSkuId'],
      where: {
        procurementSkuId: {
          in: uniqueIds,
        },
      },
      _sum: {
        deltaG: true,
      },
      _count: {
        _all: true,
      },
    });

    for (const row of grouped) {
      if (!row.procurementSkuId) continue;

      result.set(row.procurementSkuId, {
        currentStock: row._sum.deltaG ?? 0,
        hasLedger: row._count._all > 0,
      });
    }

    return result;
  }

  /**
   * Get stock availability for purchase planning.
   * Physical stock comes from ledger balances; allocation is a logical claim
   * that keeps the same stock from being assigned to multiple orders.
   */
  async getAvailabilityByIngredientIds(
    ingredientIds: string[],
    dateRange?: { start: Date; end: Date },
    excludePurchaseListId?: string,
    tx?: any,
  ): Promise<Map<string, InventoryAvailabilitySnapshot>> {
    const uniqueIds = Array.from(new Set(ingredientIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      return new Map();
    }

    const client = tx ?? this.prisma;
    const loadBalances = async (): Promise<Array<readonly [string, number]>> => {
      if (tx && typeof tx?.inventoryLedgerEntry?.groupBy === 'function') {
        const grouped = await tx.inventoryLedgerEntry.groupBy({
          by: ['ingredientId'],
          where: {
            ingredientId: {
              in: uniqueIds,
            },
          },
          _sum: {
            deltaG: true,
          },
        });
        const groupedMap = new Map(
          grouped.map((row: any) => [
            row.ingredientId,
            Number(row._sum?.deltaG ?? 0),
          ]),
        );
        return uniqueIds.map(
          (ingredientId) =>
            [ingredientId, Number(groupedMap.get(ingredientId) ?? 0)] as const,
        );
      }
      return Promise.all(
        uniqueIds.map(
          async (ingredientId) =>
            [
              ingredientId,
              await this.getBalanceByIngredient(ingredientId),
            ] as const,
        ),
      );
    };

    const [balances, allocationLines, inTransitMap] = await Promise.all([
      loadBalances(),
      client.inventoryAllocationLine.groupBy({
        by: ['ingredientId'],
        where: {
          ingredientId: {
            in: uniqueIds,
          },
          allocation: {
            status: 'ACTIVE',
          },
        },
        _sum: {
          quantityG: true,
        },
      }),
      this.getReplenishmentInTransitByIngredientIds(uniqueIds, tx),
    ]);

    const balanceMap = new Map(balances);
    const allocatedMap = new Map(
      allocationLines.map((item: any) => [
        item.ingredientId,
        Number(item._sum.quantityG ?? 0),
      ]),
    );

    return new Map(
      uniqueIds.map((ingredientId) => {
        const onHandQuantityG = Number(balanceMap.get(ingredientId) ?? 0);
        const allocatedQuantityG = Number(allocatedMap.get(ingredientId) ?? 0);

        return [
          ingredientId,
          {
            ingredientId,
            onHandQuantityG,
            allocatedQuantityG,
            availableQuantityG: Math.max(
              onHandQuantityG - allocatedQuantityG,
              0,
            ),
            inTransitQuantityG: Number(inTransitMap.get(ingredientId) ?? 0),
          },
        ];
      }),
    );
  }

  /**
   * 在途 = 目标日期内、状态 PENDING 的订单需求采购单里"还没买到的部分"。
   * COMPLETED 不算（已经进 onHand）；作废单不算。
   */
  async getInTransitByIngredientIds(
    ingredientIds: string[],
    dateRange?: { start: Date; end: Date },
    excludePurchaseListId?: string,
    includeReplenishment = false,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (!dateRange || ingredientIds.length === 0) {
      return result;
    }

    const items = await this.prisma.purchaseItem.findMany({
      where: {
        ingredientId: { in: ingredientIds },
        purchaseList: {
          status: 'PENDING' as any,
          kind: includeReplenishment
            ? { in: ['ORDER_DEMAND', 'STOCK_REPLENISHMENT'] as any }
            : ('ORDER_DEMAND' as any),
          targetDate: { gte: dateRange.start, lte: dateRange.end },
          ...(excludePurchaseListId
            ? { id: { not: excludePurchaseListId } }
            : {}),
        },
      },
      select: {
        ingredientId: true,
        procurementSkuId: true,
        purchaseShortageQuantity: true,
        quantityNeeded: true,
        ingredient: { select: { purchaseToBaseRatio: true } },
      },
    });
    if (items.length === 0) return result;

    const skuIds = Array.from(
      new Set(
        items
          .map((item) => item.procurementSkuId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const skus = skuIds.length
      ? await this.prisma.procurementSku.findMany({
          where: { id: { in: skuIds } },
          select: { id: true, purchaseToBaseRatio: true },
        })
      : [];
    const skuMap = new Map(
      skus.map((sku) => [sku.id, Number(sku.purchaseToBaseRatio ?? 0)]),
    );

    for (const item of items) {
      // 订单需求单写 shortage；补货单不写 shortage，退回用 quantityNeeded。
      const pendingQuantity =
        item.purchaseShortageQuantity !== null &&
        item.purchaseShortageQuantity !== undefined
          ? Number(item.purchaseShortageQuantity)
          : Number(item.quantityNeeded ?? 0);
      if (!Number.isFinite(pendingQuantity) || pendingQuantity <= 0) continue;
      const ratio =
        skuMap.get(item.procurementSkuId ?? '') ??
        Number(item.ingredient?.purchaseToBaseRatio ?? 1);
      const baseQuantity = pendingQuantity * (ratio > 0 ? ratio : 1);
      result.set(
        item.ingredientId,
        (result.get(item.ingredientId) ?? 0) + baseQuantity,
      );
    }

    return result;
  }

  /**
   * 补货在途 = 已下单、还没确认到货的补货记录里，各原料的已购数量（基准单位）。
   * 和 getInTransitByIngredientIds（日采待买）是两个口径，不能相加。
   */
  async getReplenishmentInTransitByIngredientIds(
    ingredientIds: string[],
    tx?: any,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (ingredientIds.length === 0) {
      return result;
    }

    const client = tx ?? this.prisma;
    const rows = await client.purchaseRecord.findMany({
      where: {
        ingredientId: { in: ingredientIds },
        purchaseList: {
          kind: 'STOCK_REPLENISHMENT' as any,
          isDraft: false,
          arrivedAt: null,
          voidedAt: null,
        },
      },
      select: { ingredientId: true, actualBaseQuantity: true },
    });

    for (const row of rows) {
      const quantity = Number(row.actualBaseQuantity ?? 0);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        continue;
      }
      result.set(
        row.ingredientId,
        (result.get(row.ingredientId) ?? 0) + quantity,
      );
    }

    return result;
  }

  async createAllocationForOrderDemand(
    dto: CreateInventoryAllocationDto,
    tx?: any,
  ): Promise<{ id: string }> {
    if (Number.isNaN(dto.targetDate.getTime())) {
      throw new BadRequestException('targetDate must be valid');
    }

    const validLines = dto.lines
      .filter((line) => Number.isFinite(line.quantityG) && line.quantityG > 0)
      .map((line) => ({
        id: randomUUID(),
        ingredientId: line.ingredientId,
        procurementSkuId: line.procurementSkuId ?? null,
        quantityG: Number(line.quantityG.toFixed(3)),
        createdAt: new Date(),
      }));

    if (validLines.length === 0) {
      throw new BadRequestException('库存分配至少需要一条有效明细');
    }

    const run = async (client: any) => {
      const allocation = await client.inventoryAllocation.create({
        data: {
          targetDate: dto.targetDate,
          purchaseListId: dto.purchaseListId ?? null,
          sourceOrderIds: dto.sourceOrderIds,
          createdById: dto.createdById ?? null,
          status: 'ACTIVE',
        },
        select: {
          id: true,
        },
      });

      await client.inventoryAllocationLine.createMany({
        data: validLines.map((line) => ({
          ...line,
          allocationId: allocation.id,
        })),
      });

      return allocation;
    };

    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  async releaseAllocationsForPurchaseList(
    purchaseListId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.inventoryAllocation.updateMany({
      where: {
        purchaseListId,
        status: 'ACTIVE',
      },
      data: {
        status: 'RELEASED',
        releasedAt: new Date(),
      },
    });
  }

  async consumeAllocationsForOrderIds(
    orderIds: string[],
    _batchId: string,
  ): Promise<ConsumeInventoryAllocationResult> {
    const uniqueOrderIds = Array.from(new Set(orderIds.filter(Boolean)));
    if (uniqueOrderIds.length === 0) {
      return {
        consumedAllocationCount: 0,
        ledgerEntryCount: 0,
        totalConsumedQuantityG: 0,
        totalInventoryCost: 0,
      };
    }

    return this.prisma.$transaction(async (tx) => {
      // 防提前释放预占：仅在「完工自动扣减原料库存」开关开启时生效。
      // 若本批次仍有未完成账面扣料的锅次（排除无用量快照且已完工、无法补扣的空锅），
      // 保留库存预占单，待补扣成功后由批次结算回收预占，避免同一笔库存被重复抵扣。
      let autoDeductEnabled = true;
      if (typeof tx?.globalConfig?.findFirst === 'function') {
        const cfg = await tx.globalConfig.findFirst({
          select: { autoDeductInventoryOnProduction: true },
        });
        if (cfg && cfg.autoDeductInventoryOnProduction === false) {
          autoDeductEnabled = false;
        }
      }

      if (
        autoDeductEnabled &&
        _batchId &&
        typeof tx?.packagingUnit?.findMany === 'function'
      ) {
        const rawUndeductedUnits = await tx.packagingUnit.findMany({
          where: {
            productionBatchId: _batchId,
            inventoryDeductedAt: null,
          },
          select: {
            id: true,
            status: true,
            ingredientsUsageSnapshot: true,
          },
        });
        const undeductedUnits = rawUndeductedUnits.filter(
          (u: any) =>
            u?.status !== 'COMPLETED' || u?.ingredientsUsageSnapshot !== null,
        );
        if (undeductedUnits.length > 0) {
          this.logger.warn(
            `[consumeAllocationsForOrderIds] 批次 ${_batchId} 仍有 ${undeductedUnits.length} 锅未完成原料账面扣减，暂不释放库存预占单`,
          );
          return {
            consumedAllocationCount: 0,
            ledgerEntryCount: 0,
            totalConsumedQuantityG: 0,
            totalInventoryCost: 0,
            deferredDueToUndeductedUnits: true,
            undeductedUnitCount: undeductedUnits.length,
          };
        }
      }

      const allocations = await tx.inventoryAllocation.findMany({
        where: {
          status: 'ACTIVE',
          sourceOrderIds: {
            hasSome: uniqueOrderIds,
          },
        },
        include: {
          lines: true,
        },
      });

      const now = new Date();
      // 跨批次保护：若一张采购单里的多个订单被拆到不同生产批次，
      // 只有当该预占单下所有关联订单均已完工（或取消/退款）时才标为 CONSUMED，
      // 避免第一批完工就把另一批尚未生产的订单预占提前释放。
      const allReferencedOrderIds = Array.from(
        new Set(
          allocations
            .flatMap((allocation: any) => allocation.sourceOrderIds || [])
            .filter((id: string) => id && !uniqueOrderIds.includes(id)),
        ),
      );
      const stillPendingOrderIdSet = new Set<string>();
      if (
        allReferencedOrderIds.length > 0 &&
        typeof tx?.order?.findMany === 'function'
      ) {
        const otherOrders = await tx.order.findMany({
          where: { id: { in: allReferencedOrderIds } },
          select: { id: true, status: true },
        });
        for (const order of otherOrders) {
          if (
            order.status === 'PAID' ||
            order.status === 'PURCHASING' ||
            order.status === 'IN_PRODUCTION'
          ) {
            stillPendingOrderIdSet.add(order.id);
          }
        }
      }

      const readyAllocations = allocations.filter((allocation: any) => {
        const refs: string[] = Array.isArray(allocation.sourceOrderIds)
          ? allocation.sourceOrderIds
          : [];
        return !refs.some((id) => stillPendingOrderIdSet.has(id));
      });
      const allocationIds = readyAllocations.map(
        (allocation: any) => allocation.id,
      );

      if (allocationIds.length > 0) {
        await tx.inventoryAllocation.updateMany({
          where: {
            id: {
              in: allocationIds,
            },
            status: 'ACTIVE',
          },
          data: {
            status: 'CONSUMED',
            consumedAt: now,
          },
        });
      }

      // 预占只负责"占用"：消耗时只改状态，不再写第二笔扣减。
      // 汇总数仍按预占行算，供成本快照展示。
      const totalConsumedQuantityG = this.roundNumber(
        readyAllocations
          .flatMap((allocation: any) => allocation.lines || [])
          .reduce(
            (sum: number, line: any) =>
              sum + Math.abs(Number(line.quantityG || 0)),
            0,
          ),
        3,
      );

      return {
        consumedAllocationCount: allocationIds.length,
        ledgerEntryCount: 0,
        totalConsumedQuantityG,
        totalInventoryCost: 0,
      };
    });
  }

  async recordProductionSurplus(
    batchId: string,
    lines: RecordProductionSurplusLineDto[],
  ): Promise<{ ledgerEntryCount: number; totalSurplusQuantityG: number }> {
    const untrackedIds = await this.loadUntrackedIngredientIds(
      lines.map((line) => line.ingredientId),
    );
    const validLines = lines
      .filter(
        (line) =>
          !untrackedIds.has(line.ingredientId) &&
          Number.isFinite(line.quantityG) &&
          line.quantityG > 0,
      )
      .map((line) => ({
        id: randomUUID(),
        ingredientId: line.ingredientId,
        deltaG: this.roundNumber(line.quantityG, 3),
        procurementSkuId: line.procurementSkuId ?? null,
        sourceType: InventorySourceType.PRODUCTION_SURPLUS as any,
        sourceId: batchId,
        costAmount: this.roundNumber(Number(line.costAmount || 0), 2),
        createdAt: new Date(),
      }));

    if (validLines.length === 0) {
      return { ledgerEntryCount: 0, totalSurplusQuantityG: 0 };
    }

    await this.prisma.inventoryLedgerEntry.createMany({
      data: validLines,
      skipDuplicates: true,
    });

    return {
      ledgerEntryCount: validLines.length,
      totalSurplusQuantityG: this.roundNumber(
        validLines.reduce((sum, line) => sum + line.deltaG, 0),
        3,
      ),
    };
  }

  /**
   * Get all ledger entries for a PackagingUnit (for debugging/audit).
   */
  async getEntriesByPackagingUnit(
    packagingUnitId: string,
  ): Promise<InventoryLedgerEntry[]> {
    return this.inventoryRepository.findBySource(
      InventorySourceType.KITCHEN_TASK,
      packagingUnitId,
    );
  }

  /**
   * Query recent ledger entries for inventory audit.
   */
  async listLedgerEntries(
    query: InventoryLedgerQueryDto,
  ): Promise<InventoryLedgerItemDto[]> {
    const limit = this.normalizeLimit(query.limit);
    const entries = await this.prisma.inventoryLedgerEntry.findMany({
      where: query.ingredientId
        ? {
            ingredientId: query.ingredientId,
          }
        : undefined,
      orderBy: {
        createdAt: 'desc',
      },
      take: limit,
    });

    if (entries.length === 0) {
      return [];
    }

    const ingredientIds = Array.from(new Set(entries.map((entry) => entry.ingredientId)));
    const ingredients = await this.getIngredientMetaMap(ingredientIds);

    const manualSourceIds = Array.from(
      new Set(
        entries
          .filter(
            (entry) =>
              entry.sourceType === InventorySourceType.MANUAL_ADJUSTMENT,
          )
          .map((entry) => entry.sourceId),
      ),
    );
    const stocktakeSourceIds = Array.from(
      new Set(
        entries
          .filter((entry) => entry.sourceType === InventorySourceType.STOCKTAKE)
          .map((entry) => entry.sourceId),
      ),
    );
    const purchaseRecordSourceIds = Array.from(
      new Set(
        entries
          .filter(
            (entry) => entry.sourceType === InventorySourceType.PURCHASE_RECORD,
          )
          .map((entry) => entry.sourceId),
      ),
    );
    const procurementSkuIds = Array.from(
      new Set(
        entries
          .map((entry) => entry.procurementSkuId)
          .filter((value): value is string => Boolean(value)),
      ),
    );

    const [adjustments, stocktakeLines, purchaseRecords, procurementSkus] =
      await Promise.all([
      manualSourceIds.length > 0
        ? this.prisma.inventoryAdjustment.findMany({
            where: {
              id: {
                in: manualSourceIds,
              },
            },
          })
        : Promise.resolve([]),
      stocktakeSourceIds.length > 0
        ? this.prisma.inventoryStocktakeLine.findMany({
            where: {
              stocktakeId: {
                in: stocktakeSourceIds,
              },
              ingredientId: {
                in: ingredientIds,
              },
            },
            include: {
              stocktake: true,
            },
          })
        : Promise.resolve([]),
      purchaseRecordSourceIds.length > 0
        ? this.prisma.purchaseRecord.findMany({
            where: {
              id: {
                in: purchaseRecordSourceIds,
              },
            },
            select: {
              id: true,
              procurementSkuId: true,
              procurementSkuName: true,
              purchaseChannel: true,
              productModel: true,
            },
          })
        : Promise.resolve([]),
      procurementSkuIds.length > 0
        ? this.prisma.procurementSku.findMany({
            where: {
              id: {
                in: procurementSkuIds,
              },
            },
            select: {
              id: true,
              name: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const adjustmentMap = new Map(adjustments.map((item) => [item.id, item]));
    const stocktakeLineMap = new Map(
      stocktakeLines.map((item) => [
        `${item.stocktakeId}:${item.ingredientId}`,
        item,
      ]),
    );
    const purchaseRecordMap = new Map(
      purchaseRecords.map((item) => [item.id, item]),
    );
    const procurementSkuMap = new Map(
      procurementSkus.map((item) => [item.id, item]),
    );

    return entries.map((entry) => {
      const ingredient = ingredients.get(entry.ingredientId);
      const adjustment =
        entry.sourceType === InventorySourceType.MANUAL_ADJUSTMENT
          ? adjustmentMap.get(entry.sourceId)
          : null;
      const stocktakeLine =
        entry.sourceType === InventorySourceType.STOCKTAKE
          ? stocktakeLineMap.get(`${entry.sourceId}:${entry.ingredientId}`)
          : null;
      const purchaseRecord =
        entry.sourceType === InventorySourceType.PURCHASE_RECORD
          ? purchaseRecordMap.get(entry.sourceId)
          : null;

      return {
        id: entry.id,
        ingredientId: entry.ingredientId,
        ingredientName: ingredient?.name ?? entry.ingredientId,
        procurementSkuId:
          entry.procurementSkuId ??
          purchaseRecord?.procurementSkuId ??
          null,
        procurementSkuName:
          purchaseRecord?.procurementSkuName ??
          (entry.procurementSkuId
            ? procurementSkuMap.get(entry.procurementSkuId)?.name ?? null
            : null),
        deltaG: entry.deltaG,
        stockUnitLabel: this.resolveStockUnitLabel(ingredient),
        sourceType: entry.sourceType as InventorySourceType,
        sourceId: entry.sourceId,
        sourceLabel: this.resolveSourceLabel(entry.sourceType as InventorySourceType),
        sourceDescription: this.resolveSourceDescription(
          entry.sourceType as InventorySourceType,
          adjustment,
          stocktakeLine,
          purchaseRecord,
        ),
        quantityBeforeG: adjustment?.quantityBeforeG ?? null,
        quantityAfterG: adjustment?.quantityAfterG ?? null,
        expectedQuantityG: stocktakeLine?.expectedQuantityG ?? null,
        countedQuantityG: stocktakeLine?.countedQuantityG ?? null,
        createdAt: entry.createdAt.toISOString(),
      };
    });
  }

  /**
   * Create and apply a manual inventory adjustment.
   */
  async createManualAdjustment(
    dto: CreateInventoryAdjustmentDto,
    createdBy?: string,
  ): Promise<InventoryAdjustmentDto> {
    if (!dto.ingredientId?.trim()) {
      throw new BadRequestException('ingredientId is required');
    }
    if (!dto.reason?.trim()) {
      throw new BadRequestException('reason is required');
    }
    if (
      dto.adjustmentMode !== InventoryAdjustmentMode.DELTA &&
      dto.adjustmentMode !== InventoryAdjustmentMode.SET
    ) {
      throw new BadRequestException('invalid adjustmentMode');
    }

    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: dto.ingredientId },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseToBaseRatio: true,
        currentPricePerPurchaseUnit: true,
      },
    });
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${dto.ingredientId}`);
    }
    if (!Number.isFinite(dto.quantity)) {
      throw new BadRequestException('quantity must be a finite number');
    }

    const currentBalance = await this.getBalanceByIngredient(dto.ingredientId);
    const procurementSkuId = dto.procurementSkuId?.trim() || null;
    const reason = dto.reason.trim();
    const note = dto.note?.trim() || null;
    const deltaG =
      dto.adjustmentMode === InventoryAdjustmentMode.SET
        ? dto.quantity - currentBalance
        : dto.quantity;
    const quantityAfterG = currentBalance + deltaG;

    if (dto.quantity < 0 && dto.adjustmentMode === InventoryAdjustmentMode.SET) {
      throw new BadRequestException('quantity cannot be negative in SET mode');
    }

    // 报废/领用是物理已发生的事实：允许账面变负，首页会标红进"待核实"。
    const ratio = Number((ingredient as any).purchaseToBaseRatio ?? 0);
    const price = Number(
      (ingredient as any).currentPricePerPurchaseUnit ?? 0,
    );
    const category = dto.category ?? InventoryAdjustmentCategory.OTHER;
    const costAmount =
      deltaG < 0 && ratio > 0 && price > 0
        ? this.roundNumber((Math.abs(deltaG) / ratio) * price, 2)
        : null;
    // 2026-12-22 老板拍板：领用登记（自用/废料/过期/其它）一律直接扣减、免审批，不再沿用满 ¥50 复核规则
    const reviewStatus = InventoryAdjustmentReviewStatus.NONE;

    const adjustment = new InventoryAdjustment(
      randomUUID(),
      dto.ingredientId,
      procurementSkuId,
      dto.adjustmentMode,
      currentBalance,
      quantityAfterG,
      deltaG,
      reason,
      note,
      new Date(),
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.inventoryAdjustment.create({
        data: {
          id: adjustment.id,
          ingredientId: adjustment.ingredientId,
          procurementSkuId: adjustment.procurementSkuId,
          adjustmentMode: adjustment.adjustmentMode as any,
          quantityBeforeG: adjustment.quantityBeforeG,
          quantityAfterG: adjustment.quantityAfterG,
          deltaG: adjustment.deltaG,
          reason: adjustment.reason,
          note: adjustment.note,
          category: category as any,
          reviewStatus: reviewStatus as any,
          costAmount,
          packagingUnitId: dto.packagingUnitId?.trim() || null,
          clientRequestId: dto.clientRequestId?.trim() || null,
          createdBy: createdBy ?? null,
          createdAt: adjustment.createdAt,
        },
      });
      await tx.inventoryLedgerEntry.create({
        data: {
          id: randomUUID(),
          ingredientId: adjustment.ingredientId,
          procurementSkuId: adjustment.procurementSkuId,
          deltaG: adjustment.deltaG,
          sourceType: InventorySourceType.MANUAL_ADJUSTMENT as any,
          sourceId: adjustment.id,
          createdAt: adjustment.createdAt,
        },
      });
    });

    if (this.autoDisableTraceSupplement && adjustment.deltaG < 0) {
      await this.autoDisableTraceSupplement.checkAndDisableTraceSupplements({
        ingredientIds: [adjustment.ingredientId],
        triggerReason: '库存人工扣减/报损',
        getReplenishmentInTransit: (ids) =>
          this.getReplenishmentInTransitByIngredientIds(ids),
      });
    }

    return {
      id: adjustment.id,
      ingredientId: adjustment.ingredientId,
      ingredientName: ingredient.name,
      procurementSkuId: adjustment.procurementSkuId,
      stockUnitLabel: this.resolveStockUnitLabel(ingredient as any),
      adjustmentMode: adjustment.adjustmentMode,
      quantityBeforeG: adjustment.quantityBeforeG,
      quantityAfterG: adjustment.quantityAfterG,
      deltaG: adjustment.deltaG,
      reason: adjustment.reason,
      note: adjustment.note,
      category,
      reviewStatus,
      costAmount,
      packagingUnitId: dto.packagingUnitId?.trim() || null,
      clientRequestId: dto.clientRequestId?.trim() || null,
      createdBy: createdBy ?? null,
      createdByName: null,
      reversed: false,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      reversesAdjustmentId: null,
      createdAt: adjustment.createdAt.toISOString(),
    };
  }

  /**
   * 员工端「领用登记 / 完工顺手自用」可选原料目录与今日领用记录。
   * 只返回跟踪库存且在用（用于生产、商城在售或当前有库存）的原料，按近 30 天真实登记频次优先排序。
   */
  async getQuickUseCatalog(): Promise<QuickUseCatalogDto> {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const nowUtc8 = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const todayStartUtc = new Date(
      Date.UTC(
        nowUtc8.getUTCFullYear(),
        nowUtc8.getUTCMonth(),
        nowUtc8.getUTCDate(),
      ) -
        8 * 60 * 60 * 1000,
    );

    const [
      ingredients,
      untrackedRows,
      balanceGroups,
      todayKitchenUsageGroups,
      todayPurchaseGroups,
      recentUseRows,
      todayRows,
    ] = await Promise.all([
      this.prisma.ingredient.findMany({
        where: { inventoryTracked: true },
        select: {
          id: true,
          name: true,
          type: true,
          baseUnit: true,
          unitDisplayLabel: true,
          brand: true,
          productModel: true,
          safetyStock: true,
          procurementEnabled: true,
          supplementRetailEnabled: true,
          purchaseToBaseRatio: true,
          currentPricePerPurchaseUnit: true,
        },
        orderBy: [{ type: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.ingredient.findMany({
        where: { inventoryTracked: false },
        select: { id: true },
      }),
      this.prisma.inventoryLedgerEntry.groupBy({
        by: ['ingredientId'],
        _sum: { deltaG: true },
      }),
      this.prisma.inventoryLedgerEntry.groupBy({
        by: ['ingredientId'],
        where: {
          sourceType: InventorySourceType.KITCHEN_TASK,
          createdAt: { gte: todayStartUtc },
        },
        _sum: { deltaG: true },
      }),
      this.prisma.inventoryLedgerEntry.groupBy({
        by: ['ingredientId'],
        where: {
          sourceType: InventorySourceType.PURCHASE_RECORD,
          deltaG: { gt: 0 },
          createdAt: { gte: todayStartUtc },
        },
        _sum: { deltaG: true },
      }),
      this.prisma.inventoryAdjustment.findMany({
        where: {
          category: {
            in: [
              InventoryAdjustmentCategory.INTERNAL_USE,
              InventoryAdjustmentCategory.DAMAGED,
              InventoryAdjustmentCategory.EXPIRED,
              InventoryAdjustmentCategory.OTHER,
            ] as any,
          },
          deltaG: { lt: 0 },
          reversesAdjustmentId: null,
          NOT: { reason: { contains: '无需入库' } },
          createdAt: { gte: thirtyDaysAgo },
        },
        select: { id: true, ingredientId: true },
      }),
      this.prisma.inventoryAdjustment.findMany({
        where: {
          category: {
            in: [
              InventoryAdjustmentCategory.INTERNAL_USE,
              InventoryAdjustmentCategory.DAMAGED,
              InventoryAdjustmentCategory.EXPIRED,
              InventoryAdjustmentCategory.OTHER,
            ] as any,
          },
          deltaG: { lt: 0 },
          reversesAdjustmentId: null,
          NOT: { reason: { contains: '无需入库' } },
          createdAt: { gte: todayStartUtc },
        },
        include: {
          ingredient: {
            select: { name: true, baseUnit: true, unitDisplayLabel: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);

    // 仅按本次候选 ID 集合精准查撤销记录，避免全表扫描历史撤销表
    const candidateIds = Array.from(
      new Set([
        ...(recentUseRows || []).map((row: any) => row.id),
        ...(todayRows || []).map((row: any) => row.id),
      ].filter(Boolean)),
    );
    const reversalRows =
      candidateIds.length > 0
        ? await this.prisma.inventoryAdjustment.findMany({
            where: {
              reversesAdjustmentId: { in: candidateIds },
            },
            select: { reversesAdjustmentId: true },
          })
        : [];

    const reversedIdSet = new Set(
      (reversalRows || [])
        .map((row: any) => String(row.reversesAdjustmentId || '').trim())
        .filter(Boolean),
    );
    const activeTodayRows = (todayRows || []).filter(
      (row: any) => !reversedIdSet.has(row.id),
    );
    const operatorNameMap = await this.resolveOperatorNames(
      activeTodayRows.map((row: any) => row.createdBy),
    );

    const balanceMap = new Map(
      balanceGroups.map((row: any) => [
        row.ingredientId,
        this.roundNumber(Number(row._sum?.deltaG ?? 0), 3),
      ]),
    );
    const freqMap = new Map<string, number>();
    for (const row of recentUseRows || []) {
      if (reversedIdSet.has(row.id)) continue;
      freqMap.set(
        row.ingredientId,
        (freqMap.get(row.ingredientId) ?? 0) + 1,
      );
    }

    const items: QuickUseCatalogItemDto[] = ingredients
      .filter((ing: any) => {
        const onHand = balanceMap.get(ing.id) ?? 0;
        return (
          Boolean(ing.procurementEnabled) ||
          Boolean(ing.supplementRetailEnabled) ||
          onHand > 0.0001
        );
      })
      .map((ing: any) => {
        const ratio = Number(ing.purchaseToBaseRatio ?? 0);
        const price = Number(ing.currentPricePerPurchaseUnit ?? 0);
        return {
          ingredientId: ing.id,
          name: ing.name,
          type: ing.type,
          baseUnit: ing.baseUnit,
          stockUnitLabel: this.resolveStockUnitLabel(ing),
          brand: ing.brand ?? null,
          productModel: ing.productModel ?? null,
          onHandQuantityG: balanceMap.get(ing.id) ?? 0,
          unitCostPerBase:
            ratio > 0 && price > 0 ? this.roundNumber(price / ratio, 4) : null,
          recentInternalUseCount: freqMap.get(ing.id) ?? 0,
        };
      })
      .sort((a, b) => {
        if (b.recentInternalUseCount !== a.recentInternalUseCount) {
          return b.recentInternalUseCount - a.recentInternalUseCount;
        }
        const typeOrder: Record<string, number> = {
          FOOD: 1,
          SUPPLEMENT: 2,
          PACKAGING: 3,
        };
        const tDiff = (typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9);
        if (tDiff !== 0) return tDiff;
        return a.name.localeCompare(b.name, 'zh-CN');
      });

    const todayUsedMap = new Map<string, number>();
    for (const row of todayKitchenUsageGroups || []) {
      const netDelta = Number(row._sum?.deltaG ?? 0);
      if (netDelta < -0.0001) {
        todayUsedMap.set(
          row.ingredientId,
          this.roundNumber(Math.abs(netDelta), 3),
        );
      }
    }
    const purchasedTodaySet = new Set<string>();
    for (const row of todayPurchaseGroups || []) {
      if (Number(row._sum?.deltaG ?? 0) > 0.0001) {
        purchasedTodaySet.add(row.ingredientId);
      }
    }
    const safetyStockMap = new Map<string, number>(
      ingredients.map((ing: any) => [ing.id, Number(ing.safetyStock ?? 0)]),
    );

    const todayProducedFoods: TodayProducedFoodLeftoverDto[] = ingredients
      .filter((ing: any) => {
        if (ing.type !== 'FOOD') return false;
        const todayUsed = todayUsedMap.get(ing.id) ?? 0;
        const onHand = balanceMap.get(ing.id) ?? 0;
        return todayUsed > 0.0001 && onHand > 0.0001;
      })
      .map((ing: any) => {
        const ratio = Number(ing.purchaseToBaseRatio ?? 0);
        const price = Number(ing.currentPricePerPurchaseUnit ?? 0);
        return {
          ingredientId: ing.id,
          name: ing.name,
          baseUnit: ing.baseUnit,
          stockUnitLabel: this.resolveStockUnitLabel(ing),
          brand: ing.brand ?? null,
          productModel: ing.productModel ?? null,
          todayUsedQuantityG: todayUsedMap.get(ing.id) ?? 0,
          onHandQuantityG: balanceMap.get(ing.id) ?? 0,
          purchasedToday: purchasedTodaySet.has(ing.id),
          unitCostPerBase:
            ratio > 0 && price > 0 ? this.roundNumber(price / ratio, 4) : null,
        };
      })
      .sort((a, b) => {
        // 1. 当天刚采购入库的生鲜排最前（最可能需要当天用完即弃）
        if (a.purchasedToday !== b.purchasedToday) {
          return a.purchasedToday ? -1 : 1;
        }
        // 2. 非常备料（安全库存 = 0 的日采生鲜）排在常备肉/油/粮前面
        const aDailyFresh = (safetyStockMap.get(a.ingredientId) ?? 0) <= 0 ? 1 : 0;
        const bDailyFresh = (safetyStockMap.get(b.ingredientId) ?? 0) <= 0 ? 1 : 0;
        if (aDailyFresh !== bDailyFresh) {
          return bDailyFresh - aDailyFresh;
        }
        return a.name.localeCompare(b.name, 'zh-CN');
      });

    return {
      items,
      todayRecords: activeTodayRows.map((row: any) =>
        this.mapAdjustmentRow(row, operatorNameMap),
      ),
      untrackedIngredientIds: untrackedRows.map((row: any) => row.id),
      todayProducedFoods,
    };
  }

  /**
   * 批量记录领用登记（自用/废料/过期/其它，免审批、不计入顾客成本与实耗率、支持关联锅次与幂等防重）。
   */
  async createInternalUseBatch(
    dto: CreateInternalUseBatchDto,
    createdBy?: string,
  ): Promise<{
    items: InventoryAdjustmentDto[];
    createdCount: number;
    duplicateCount: number;
  }> {
    const clientRequestId = String(dto.clientRequestId || '').trim();
    if (!clientRequestId) {
      throw new BadRequestException('缺少防重请求号 clientRequestId');
    }
    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('至少填写一项领用原料');
    }

    // 同一请求内若出现相同 ingredientId，合并数量，避免自撞唯一约束
    const mergedMap = new Map<
      string,
      { ingredientId: string; quantity: number; note: string | null }
    >();
    for (const raw of dto.items) {
      const ingredientId = String(raw?.ingredientId || '').trim();
      const quantity = Math.abs(Number(raw?.quantity));
      if (!ingredientId) {
        throw new BadRequestException('原料 ID 不能为空');
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new BadRequestException('领用数量必须大于 0');
      }
      const prev = mergedMap.get(ingredientId);
      const cleanNote = raw?.note?.trim() || null;
      if (prev) {
        prev.quantity = this.roundNumber(prev.quantity + quantity, 3);
        if (!prev.note && cleanNote) prev.note = cleanNote;
      } else {
        mergedMap.set(ingredientId, {
          ingredientId,
          quantity: this.roundNumber(quantity, 3),
          note: cleanNote,
        });
      }
    }

    const mergedItems = Array.from(mergedMap.values());
    const ingredientIds = mergedItems.map((item) => item.ingredientId);
    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: { in: ingredientIds } },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseToBaseRatio: true,
        currentPricePerPurchaseUnit: true,
        inventoryTracked: true,
      },
    });
    const ingredientMap = new Map(ingredients.map((ing: any) => [ing.id, ing]));
    for (const item of mergedItems) {
      if (!ingredientMap.has(item.ingredientId)) {
        throw new NotFoundException(`原料不存在：${item.ingredientId}`);
      }
    }

    const allowedCategories: InventoryAdjustmentCategory[] = [
      InventoryAdjustmentCategory.INTERNAL_USE,
      InventoryAdjustmentCategory.DAMAGED,
      InventoryAdjustmentCategory.EXPIRED,
      InventoryAdjustmentCategory.OTHER,
    ];
    const category =
      dto.category && allowedCategories.includes(dto.category)
        ? dto.category
        : InventoryAdjustmentCategory.INTERNAL_USE;
    const defaultReasonByCategory: Record<InventoryAdjustmentCategory, string> =
      {
        [InventoryAdjustmentCategory.INTERNAL_USE]: '自用',
        [InventoryAdjustmentCategory.DAMAGED]: '废料',
        [InventoryAdjustmentCategory.EXPIRED]: '过期',
        [InventoryAdjustmentCategory.OTHER]: '其它',
      };
    const packagingUnitId = dto.packagingUnitId?.trim() || null;
    const reason =
      dto.reason?.trim() ||
      (packagingUnitId && category === InventoryAdjustmentCategory.INTERNAL_USE
        ? '完工顺手自用'
        : defaultReasonByCategory[category]);
    const operatorNameMap = await this.resolveOperatorNames([createdBy]);
    const results: InventoryAdjustmentDto[] = [];
    let createdCount = 0;
    let duplicateCount = 0;

    await this.prisma.$transaction(async (tx) => {
      for (const item of mergedItems) {
        const ingredient = ingredientMap.get(item.ingredientId)!;
        const existing = await tx.inventoryAdjustment.findUnique({
          where: {
            clientRequestId_ingredientId: {
              clientRequestId,
              ingredientId: item.ingredientId,
            },
          },
          include: {
            ingredient: {
              select: { name: true, baseUnit: true, unitDisplayLabel: true },
            },
          },
        });
        if (existing) {
          duplicateCount += 1;
          results.push(this.mapAdjustmentRow(existing, operatorNameMap));
          continue;
        }

        const balanceAgg = await tx.inventoryLedgerEntry.aggregate({
          where: { ingredientId: item.ingredientId },
          _sum: { deltaG: true },
        });
        const currentBalance = this.roundNumber(
          Number(balanceAgg._sum?.deltaG ?? 0),
          3,
        );
        const deltaG = -item.quantity;
        const quantityAfterG = this.roundNumber(currentBalance + deltaG, 3);
        const ratio = Number(ingredient.purchaseToBaseRatio ?? 0);
        const price = Number(ingredient.currentPricePerPurchaseUnit ?? 0);
        const costAmount =
          ratio > 0 && price > 0
            ? this.roundNumber((item.quantity / ratio) * price, 2)
            : null;
        const now = new Date();
        const adjustmentId = randomUUID();

        const created = await tx.inventoryAdjustment.create({
          data: {
            id: adjustmentId,
            ingredientId: item.ingredientId,
            procurementSkuId: null,
            adjustmentMode: InventoryAdjustmentMode.DELTA as any,
            quantityBeforeG: currentBalance,
            quantityAfterG,
            deltaG,
            reason,
            note: item.note,
            category: category as any,
            // 自用/废料/过期/其它一律免审批直接扣减
            reviewStatus: InventoryAdjustmentReviewStatus.NONE as any,
            costAmount,
            packagingUnitId,
            clientRequestId,
            createdBy: createdBy ?? null,
            createdAt: now,
          },
          include: {
            ingredient: {
              select: { name: true, baseUnit: true, unitDisplayLabel: true },
            },
          },
        });

        if (ingredient.inventoryTracked !== false) {
          await tx.inventoryLedgerEntry.create({
            data: {
              id: randomUUID(),
              ingredientId: item.ingredientId,
              procurementSkuId: null,
              deltaG,
              sourceType: InventorySourceType.MANUAL_ADJUSTMENT as any,
              sourceId: adjustmentId,
              createdAt: now,
            },
          });
        }

        createdCount += 1;
        results.push(this.mapAdjustmentRow(created, operatorNameMap));
      }
    });

    if (this.autoDisableTraceSupplement && createdCount > 0) {
      await this.autoDisableTraceSupplement.checkAndDisableTraceSupplements({
        ingredientIds: results.map((r) => r.ingredientId),
        triggerReason: '工作台领用登记扣减',
        getReplenishmentInTransit: (ids) =>
          this.getReplenishmentInTransitByIngredientIds(ids),
      });
    }

    return { items: results, createdCount, duplicateCount };
  }

  /**
   * 撤销当天的领用登记，写入反向调整单与库存流水并回补账面库存。
   */
  async undoAdjustment(
    id: string,
    operatorId: string,
    isAdmin = false,
  ): Promise<{
    reversedId: string;
    reversalId: string;
    ingredientId: string;
    ingredientName: string;
    restoredQuantity: number;
    stockUnitLabel: string;
  }> {
    const original = await this.prisma.inventoryAdjustment.findUnique({
      where: { id },
      include: {
        ingredient: {
          select: {
            id: true,
            name: true,
            baseUnit: true,
            unitDisplayLabel: true,
            inventoryTracked: true,
          },
        },
      },
    });
    if (!original) {
      throw new NotFoundException(`未找到对应的领用记录：${id}`);
    }
    if (original.reversesAdjustmentId) {
      throw new ConflictException('撤销记录本身不能再次撤销');
    }

    // 非管理员仅允许撤销本人当天的记录
    if (!isAdmin) {
      if (original.createdBy && original.createdBy !== operatorId) {
        throw new ConflictException('仅可撤销自己登记的记录，如需撤销请联系管理员');
      }
      const nowUtc8 = new Date(Date.now() + 8 * 60 * 60 * 1000);
      const todayStartUtc = new Date(
        Date.UTC(
          nowUtc8.getUTCFullYear(),
          nowUtc8.getUTCMonth(),
          nowUtc8.getUTCDate(),
        ) -
          8 * 60 * 60 * 1000,
      );
      if (original.createdAt < todayStartUtc) {
        throw new ConflictException('仅支持撤销当天登记的记录，如需调整请联系管理员');
      }
    }

    const deltaToRestore = this.roundNumber(-Number(original.deltaG), 3);
    const reversalId = randomUUID();
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      // 事务级互斥锁 + 事务内防重检查，彻底杜绝并发连点重复回补库存
      if (typeof (tx as any).$executeRawUnsafe === 'function') {
        await (tx as any).$executeRawUnsafe(
          'SELECT pg_advisory_xact_lock(hashtext($1))',
          `undo_adj_${id}`,
        );
      }

      const existingReversal = await tx.inventoryAdjustment.findFirst({
        where: { reversesAdjustmentId: id },
        select: { id: true },
      });
      if (existingReversal) {
        throw new ConflictException('该记录已撤销，请勿重复操作');
      }

      const balanceAgg = await tx.inventoryLedgerEntry.aggregate({
        where: { ingredientId: original.ingredientId },
        _sum: { deltaG: true },
      });
      const currentBalance = this.roundNumber(
        Number(balanceAgg._sum?.deltaG ?? 0),
        3,
      );
      const quantityAfterG = this.roundNumber(
        currentBalance + deltaToRestore,
        3,
      );

      await tx.inventoryAdjustment.create({
        data: {
          id: reversalId,
          ingredientId: original.ingredientId,
          procurementSkuId: original.procurementSkuId,
          adjustmentMode: InventoryAdjustmentMode.DELTA as any,
          quantityBeforeG: currentBalance,
          quantityAfterG,
          deltaG: deltaToRestore,
          reason: `撤销领用登记：${original.reason}`,
          note: original.note,
          category: original.category,
          reviewStatus: InventoryAdjustmentReviewStatus.NONE as any,
          costAmount:
            original.costAmount === null || original.costAmount === undefined
              ? null
              : -Math.abs(Number(original.costAmount)),
          createdBy: operatorId,
          reversesAdjustmentId: id,
          createdAt: now,
        },
      });

      if (original.ingredient?.inventoryTracked !== false) {
        await tx.inventoryLedgerEntry.create({
          data: {
            id: randomUUID(),
            ingredientId: original.ingredientId,
            procurementSkuId: original.procurementSkuId,
            deltaG: deltaToRestore,
            sourceType: InventorySourceType.MANUAL_ADJUSTMENT as any,
            sourceId: reversalId,
            createdAt: now,
          },
        });
      }
    });

    return {
      reversedId: id,
      reversalId,
      ingredientId: original.ingredientId,
      ingredientName: original.ingredient?.name ?? original.ingredientId,
      restoredQuantity: Math.abs(deltaToRestore),
      stockUnitLabel: this.resolveStockUnitLabel(original.ingredient),
    };
  }

  /**
   * 查询挂在某一锅上的内部领用记录（供生产详情页回显与追溯，自动剔除已撤销记录）。
   */
  async listInternalUseByPackagingUnit(
    packagingUnitId: string,
  ): Promise<InventoryAdjustmentDto[]> {
    const id = String(packagingUnitId || '').trim();
    if (!id) return [];
    const rows = await this.prisma.inventoryAdjustment.findMany({
      where: {
        packagingUnitId: id,
        category: InventoryAdjustmentCategory.INTERNAL_USE as any,
        reversesAdjustmentId: null,
      },
      include: {
        ingredient: {
          select: { name: true, baseUnit: true, unitDisplayLabel: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const ids = rows.map((row: any) => row.id);
    let reversedSet = new Set<string>();
    if (
      ids.length > 0 &&
      typeof this.prisma?.inventoryAdjustment?.findMany === 'function'
    ) {
      const reversals = await this.prisma.inventoryAdjustment.findMany({
        where: { reversesAdjustmentId: { in: ids } },
        select: { reversesAdjustmentId: true },
      });
      reversedSet = new Set(
        (reversals || [])
          .map((row: any) => String(row.reversesAdjustmentId || '').trim())
          .filter(Boolean),
      );
    }
    const activeRows = rows.filter((row: any) => !reversedSet.has(row.id));
    return activeRows.map((row: any) => this.mapAdjustmentRow(row));
  }

  /**
   * 报废复核：通过不动账；驳回写一笔反向调整，把已扣的加回来。
   */
  async reviewAdjustment(
    id: string,
    input: { approve: boolean; note?: string | null },
    reviewerId: string,
  ) {
    const adjustment = await this.prisma.inventoryAdjustment.findUnique({
      where: { id },
    });
    if (!adjustment) {
      throw new NotFoundException(`Adjustment not found: ${id}`);
    }
    if (adjustment.reviewStatus === 'APPROVED' && input.approve) {
      return this.getAdjustmentDto(id);
    }
    if (adjustment.reviewStatus !== 'PENDING') {
      throw new ConflictException('这条报废不在待复核状态');
    }
    if (!input.approve && !input.note?.trim()) {
      throw new BadRequestException('驳回必须填写原因');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const transition = await tx.inventoryAdjustment.updateMany({
        where: { id, reviewStatus: 'PENDING' as any },
        data: {
          reviewStatus: (input.approve ? 'APPROVED' : 'REJECTED') as any,
          reviewedBy: reviewerId,
          reviewedAt: now,
          reviewNote: input.note ?? null,
        },
      });
      if (transition.count === 0) {
        throw new ConflictException('这条报废已被处理，请刷新');
      }
      if (input.approve) return;

      const existing = await tx.inventoryAdjustment.findFirst({
        where: { reversesAdjustmentId: id },
        select: { id: true },
      });
      if (existing) return;

      const balance = await tx.inventoryLedgerEntry.aggregate({
        where: { ingredientId: adjustment.ingredientId },
        _sum: { deltaG: true },
      });
      const before = Number(balance._sum?.deltaG ?? 0);
      const delta = -Number(adjustment.deltaG);
      const reversalId = randomUUID();

      await tx.inventoryAdjustment.create({
        data: {
          id: reversalId,
          ingredientId: adjustment.ingredientId,
          procurementSkuId: adjustment.procurementSkuId,
          adjustmentMode: InventoryAdjustmentMode.DELTA as any,
          quantityBeforeG: before,
          quantityAfterG: before + delta,
          deltaG: delta,
          reason: '报废复核驳回',
          note: input.note ?? null,
          category: adjustment.category,
          reviewStatus: InventoryAdjustmentReviewStatus.NONE as any,
          costAmount:
            adjustment.costAmount === null
              ? null
              : -Math.abs(Number(adjustment.costAmount)),
          createdBy: reviewerId,
          reversesAdjustmentId: id,
          createdAt: now,
        },
      });
      await tx.inventoryLedgerEntry.create({
        data: {
          id: randomUUID(),
          ingredientId: adjustment.ingredientId,
          procurementSkuId: adjustment.procurementSkuId,
          deltaG: delta,
          sourceType: InventorySourceType.MANUAL_ADJUSTMENT as any,
          sourceId: reversalId,
          createdAt: now,
        },
      });
    });

    return this.getAdjustmentDto(id);
  }

  async listAdjustments(query: {
    from?: Date;
    to?: Date;
    category?: string;
    pending?: boolean;
    limit?: number;
    excludeReversed?: boolean;
  }) {
    const createdAt: Record<string, Date> = {};
    if (query.from) createdAt.gte = query.from;
    if (query.to) createdAt.lte = query.to;

    const limit = Math.min(Math.max(query.limit ?? 100, 1), 200);
    const fetchLimit = query.excludeReversed
      ? Math.min(limit * 2, 300)
      : limit;

    const rows = await this.prisma.inventoryAdjustment.findMany({
      where: {
        ...(Object.keys(createdAt).length ? { createdAt } : {}),
        ...(query.category ? { category: query.category as any } : {}),
        ...(query.pending ? { reviewStatus: 'PENDING' as any } : {}),
        ...(query.excludeReversed ? { reversesAdjustmentId: null } : {}),
        NOT: { reason: { contains: '无需入库' } },
      },
      include: {
        ingredient: {
          select: { name: true, baseUnit: true, unitDisplayLabel: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: fetchLimit,
    });

    const ids = rows.map((row: any) => row.id);
    let reversedSet = new Set<string>();
    if (
      ids.length > 0 &&
      typeof this.prisma?.inventoryAdjustment?.findMany === 'function'
    ) {
      const reversals = await this.prisma.inventoryAdjustment.findMany({
        where: { reversesAdjustmentId: { in: ids } },
        select: { reversesAdjustmentId: true },
      });
      reversedSet = new Set(
        (reversals || [])
          .map((row: any) => String(row.reversesAdjustmentId || '').trim())
          .filter(Boolean),
      );
    }

    const visibleRows = (
      query.excludeReversed
        ? rows.filter((row: any) => !reversedSet.has(row.id))
        : rows
    ).slice(0, limit);
    const operatorNameMap = await this.resolveOperatorNames(
      visibleRows.map((row: any) => row.createdBy),
    );

    return visibleRows.map((row: any) =>
      this.mapAdjustmentRow(row, operatorNameMap, reversedSet.has(row.id)),
    );
  }

  async getAdjustmentSummary(query: { from?: Date; to?: Date } = {}) {
    const createdAt: Record<string, Date> = {};
    if (query.from) createdAt.gte = query.from;
    if (query.to) createdAt.lte = query.to;

    const rows = await this.prisma.inventoryAdjustment.findMany({
      where: {
        ...(Object.keys(createdAt).length ? { createdAt } : {}),
        reversesAdjustmentId: null,
        NOT: { reason: { contains: '无需入库' } },
      },
      select: {
        id: true,
        category: true,
        reviewStatus: true,
        costAmount: true,
      },
    });

    // 剔除已被撤销的原记录，防止错账污染汇总笔数与金额
    const rowIds = rows.map((row: any) => row.id).filter(Boolean);
    let reversedSet = new Set<string>();
    if (rowIds.length > 0) {
      const reversals = await this.prisma.inventoryAdjustment.findMany({
        where: { reversesAdjustmentId: { in: rowIds } },
        select: { reversesAdjustmentId: true },
      });
      reversedSet = new Set(
        (reversals || [])
          .map((row: any) => String(row.reversesAdjustmentId || '').trim())
          .filter(Boolean),
      );
    }
    const activeRows = rows.filter((row: any) => !reversedSet.has(row.id));

    const internalUseCount = activeRows.filter(
      (row) => row.category === 'INTERNAL_USE',
    ).length;
    const scrapCount = activeRows.filter(
      (row) => row.category !== 'INTERNAL_USE',
    ).length;
    const pendingAmount = activeRows
      .filter((row) => row.reviewStatus === 'PENDING')
      .reduce((sum, row) => sum + Number(row.costAmount ?? 0), 0);

    const stocktakeLines = await this.prisma.inventoryStocktakeLine.findMany({
      where: {
        deltaG: { lt: 0 },
        stocktake: {
          status: 'APPLIED' as any,
          type: 'ROUTINE' as any,
          ...(Object.keys(createdAt).length ? { appliedAt: createdAt } : {}),
        },
      },
      select: { deltaG: true },
    });
    const stocktakeLoss = stocktakeLines.reduce(
      (sum, line) => sum + Math.abs(Number(line.deltaG ?? 0)),
      0,
    );

    return {
      internalUseCount,
      scrapCount,
      pendingAmount: this.roundNumber(pendingAmount, 2),
      stocktakeLoss: this.roundNumber(stocktakeLoss, 2),
    };
  }

  private async getAdjustmentDto(id: string) {
    const row = await this.prisma.inventoryAdjustment.findUnique({
      where: { id },
      include: {
        ingredient: {
          select: { name: true, baseUnit: true, unitDisplayLabel: true },
        },
      },
    });
    if (!row) throw new NotFoundException(`Adjustment not found: ${id}`);
    return this.mapAdjustmentRow(row);
  }

  private async resolveOperatorNames(
    userIds: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const ids = Array.from(
      new Set(userIds.map((id) => String(id || '').trim()).filter(Boolean)),
    );
    const map = new Map<string, string>();
    if (ids.length === 0 || typeof this.prisma?.user?.findMany !== 'function') {
      return map;
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, nickname: true, phone: true },
    });
    for (const user of users || []) {
      const label = user.nickname?.trim() || user.phone?.trim() || '员工';
      map.set(user.id, label);
    }
    return map;
  }

  private mapAdjustmentRow(
    row: any,
    operatorNameMap?: Map<string, string>,
    reversed = false,
  ) {
    const createdBy = row.createdBy ?? null;
    return {
      id: row.id,
      ingredientId: row.ingredientId,
      ingredientName: row.ingredient?.name ?? row.ingredientId,
      procurementSkuId: row.procurementSkuId ?? null,
      stockUnitLabel: this.resolveStockUnitLabel(row.ingredient),
      adjustmentMode: row.adjustmentMode as InventoryAdjustmentMode,
      quantityBeforeG: Number(row.quantityBeforeG),
      quantityAfterG: Number(row.quantityAfterG),
      deltaG: Number(row.deltaG),
      reason: row.reason,
      note: row.note ?? null,
      category: row.category as InventoryAdjustmentCategory,
      reviewStatus: row.reviewStatus as InventoryAdjustmentReviewStatus,
      costAmount:
        row.costAmount === null || row.costAmount === undefined
          ? null
          : Number(row.costAmount),
      packagingUnitId: row.packagingUnitId ?? null,
      clientRequestId: row.clientRequestId ?? null,
      createdBy,
      createdByName: createdBy ? (operatorNameMap?.get(createdBy) ?? null) : null,
      reversed,
      reviewedBy: row.reviewedBy ?? null,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewNote: row.reviewNote ?? null,
      reversesAdjustmentId: row.reversesAdjustmentId ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * Create a stocktake, optionally applying the variance immediately.
   */
  async createStocktake(
    dto: CreateInventoryStocktakeDto,
    createdBy?: string,
  ): Promise<InventoryStocktakeDto> {
    if (!Array.isArray(dto.lines) || dto.lines.length === 0) {
      throw new BadRequestException('盘点单至少需要一条原料明细');
    }

    const lineMap = new Map<string, CreateInventoryStocktakeLineDto>();
    for (const line of dto.lines) {
      if (!line?.ingredientId?.trim()) {
        throw new BadRequestException('ingredientId is required');
      }
      const countedQuantityG = line.countedQuantityG ?? null;
      if (
        countedQuantityG !== null &&
        (!Number.isFinite(countedQuantityG) || countedQuantityG < 0)
      ) {
        throw new BadRequestException(
          'countedQuantityG must be a non-negative number',
        );
      }
      if (lineMap.has(line.ingredientId)) {
        throw new BadRequestException(`盘点单中存在重复原料: ${line.ingredientId}`);
      }
      lineMap.set(line.ingredientId, line);
    }

    const ingredientIds = Array.from(lineMap.keys());
    const ingredients = await this.getIngredientMetaMap(ingredientIds);
    if (ingredients.size !== ingredientIds.length) {
      const missingId = ingredientIds.find((id) => !ingredients.has(id));
      throw new NotFoundException(`Ingredient not found: ${missingId}`);
    }

    const balances = await this.getBalancesByIngredientIds(ingredientIds);
    const now = new Date();
    const stocktakeId = randomUUID();
    // 创建永远是草稿；入账只走"提交 →（必要时）复核"。
    const status = InventoryStocktakeStatus.DRAFT;
    const lines = ingredientIds.map((ingredientId) => {
      const expectedQuantityG = balances.get(ingredientId) ?? 0;
      const sourceLine = lineMap.get(ingredientId)!;
      const countedQuantityG = sourceLine.countedQuantityG ?? null;
      return new InventoryStocktakeLine(
        randomUUID(),
        stocktakeId,
        ingredientId,
        sourceLine.procurementSkuId?.trim() || null,
        expectedQuantityG,
        countedQuantityG,
        countedQuantityG === null
          ? null
          : countedQuantityG - expectedQuantityG,
      );
    });

    const stocktake = new InventoryStocktake(
      stocktakeId,
      status,
      dto.note?.trim() || null,
      now,
      null,
      lines,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.inventoryStocktake.create({
        data: {
          id: stocktake.id,
          status: stocktake.status as any,
          note: stocktake.note,
          createdBy: createdBy ?? null,
          createdAt: stocktake.createdAt,
          appliedAt: stocktake.appliedAt,
        },
      });

      await tx.inventoryStocktakeLine.createMany({
        data: stocktake.lines.map((line) => ({
          id: line.id,
          stocktakeId: line.stocktakeId,
          ingredientId: line.ingredientId,
          procurementSkuId: line.procurementSkuId,
          expectedQuantityG: line.expectedQuantityG,
          countedQuantityG: line.countedQuantityG,
          deltaG: line.deltaG,
        })),
      });

    });

    return this.getStocktakeById(stocktake.id);
  }

  /**
   * Apply a draft stocktake into the inventory ledger.
   */
  async applyStocktake(stocktakeId: string): Promise<InventoryStocktakeDto> {
    const existing = await this.prisma.inventoryStocktake.findUnique({
      where: {
        id: stocktakeId,
      },
      include: {
        lines: true,
      },
    });

    if (!existing) {
      throw new NotFoundException(`Stocktake not found: ${stocktakeId}`);
    }

    if (existing.status === InventoryStocktakeStatus.APPLIED) {
      return this.getStocktakeById(stocktakeId);
    }

    const appliedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const ledgerEntries = existing.lines
        .filter(
          (line) =>
            line.deltaG !== null && Math.abs(line.deltaG) > 0.0001,
        )
        .map((line) => ({
          id: randomUUID(),
          ingredientId: line.ingredientId,
          procurementSkuId: line.procurementSkuId ?? null,
          deltaG: line.deltaG as number,
          sourceType: InventorySourceType.STOCKTAKE as any,
          sourceId: stocktakeId,
          createdAt: appliedAt,
        }));

      if (ledgerEntries.length > 0) {
        await tx.inventoryLedgerEntry.createMany({
          data: ledgerEntries,
          skipDuplicates: true,
        });
      }

      await tx.inventoryStocktake.update({
        where: {
          id: stocktakeId,
        },
        data: {
          status: InventoryStocktakeStatus.APPLIED as any,
          appliedAt,
        },
      });
    });

    return this.getStocktakeById(stocktakeId);
  }

  /**
   * List recent stocktakes with line-level variances.
   */
  /**
   * 开一张草稿盘点单：账面在开单时冻结（盲盘 DTO 不含账面/差异）。
   * 全局只允许一张 DRAFT；别人有草稿时 409。
   */
  async startStocktake(params: {
    userId: string;
    note?: string | null;
    /** OPENING = 期初盘点：不看容差，全部按实盘入账 */
    type?: 'OPENING' | 'ROUTINE';
  }) {
    const existing = await this.prisma.inventoryStocktake.findFirst({
      where: { status: 'DRAFT' as any },
      select: { id: true, createdBy: true, createdAt: true },
    });
    if (existing) {
      if (existing.createdBy === params.userId) {
        await this.normalizeFoodDraftPortions(existing.id);
        return this.toDraftStocktakeDto(
          await this.getStocktakeById(existing.id),
        );
      }
      throw new ConflictException(
        `已有未完成的盘点（${existing.createdBy ?? '未知'} / ${existing.createdAt.toLocaleString('zh-CN')}）`,
      );
    }

    const pendingReview = await this.prisma.inventoryStocktake.findFirst({
      where: { status: 'SUBMITTED' as any },
      select: { id: true, createdAt: true },
    });
    if (pendingReview) {
      throw new ConflictException(
        '上一张盘点单尚待管理员复核，请先在「盘点记录」中通过或驳回后再开始新盘点',
      );
    }

    const ingredients = await this.loadStocktakeScope();
    if (ingredients.length === 0) {
      throw new BadRequestException('没有需要盘点的原料');
    }

    const balances = await this.getBalancesByIngredientIds(
      ingredients.map((ingredient) => ingredient.id),
    );
    const stocktakeId = randomUUID();
    const now = new Date();
    const type = params.type === 'OPENING' ? 'OPENING' : 'ROUTINE';

    // 所有原料统一按原料本身生成一个基础存放点（不再按食材采购渠道拆分，
    // 粗加工分装后无法区分采购渠道，多位置盘点靠「+ 新增存放处」按需拆分）。
    const lineRows = ingredients.map((ingredient) => ({
      id: randomUUID(),
      stocktakeId,
      ingredientId: ingredient.id,
      procurementSkuId: null as string | null,
      expectedQuantityG: balances.get(ingredient.id) ?? 0,
      countedQuantityG: null as number | null,
      deltaG: null as number | null,
      countedAt: null as Date | null,
    }));
    const lineByIngredient = new Map(
      lineRows.map((line) => [line.ingredientId, line]),
    );
    const portionRows = ingredients.flatMap((ingredient) => {
      const line = lineByIngredient.get(ingredient.id);
      if (!line) return [];
      return [
        {
          id: randomUUID(),
          lineId: line.id,
          procurementSkuId: null as string | null,
          locationLabel: null as string | null,
          countedQuantityG: null as number | null,
          countedAt: null as Date | null,
        },
      ];
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.inventoryStocktake.create({
        data: {
          id: stocktakeId,
          type: type as any,
          status: 'DRAFT' as any,
          note: params.note ?? null,
          createdBy: params.userId,
          createdAt: now,
        },
      });
      await tx.inventoryStocktakeLine.createMany({ data: lineRows });
      await tx.inventoryStocktakePortion.createMany({ data: portionRows });
    });

    return this.toBlindStocktakeDto(
      await this.getStocktakeById(stocktakeId),
      balances,
    );
  }

  /** 当前草稿（只看自己的）。 */
  async getDraftStocktake(userId: string) {
    const draft = await this.prisma.inventoryStocktake.findFirst({
      where: { status: 'DRAFT' as any },
      select: { id: true, createdBy: true },
    });
    if (!draft || draft.createdBy !== userId) {
      return null;
    }
    await this.normalizeFoodDraftPortions(draft.id);
    return this.toDraftStocktakeDto(await this.getStocktakeById(draft.id));
  }

  /** 员工查看：草稿带实时当前库存（仅本人），提交后可见差异。 */
  async getStocktakeForStaff(id: string, userId: string) {
    const header = await this.prisma.inventoryStocktake.findUnique({
      where: { id },
      select: { id: true, status: true, createdBy: true },
    });
    if (!header) throw new NotFoundException(`Stocktake not found: ${id}`);
    if (
      header.status === ('DRAFT' as any) &&
      header.createdBy !== userId
    ) {
      throw new ForbiddenException('只能查看自己开的盘点草稿');
    }
    const dto = await this.getStocktakeById(id);
    return header.status === ('DRAFT' as any)
      ? this.toDraftStocktakeDto(dto)
      : dto;
  }

  /** 取消草稿：只允许自己的（管理员可取消任何人的）；草稿没有流水，可以删。 */
  async cancelStocktakeDraft(
    id: string,
    userId: string,
    isAdmin = false,
  ) {
    const header = await this.prisma.inventoryStocktake.findUnique({
      where: { id },
      select: { id: true, status: true, createdBy: true },
    });
    if (!header) throw new NotFoundException(`Stocktake not found: ${id}`);
    if (header.status !== ('DRAFT' as any)) {
      throw new ConflictException('只有草稿可以取消');
    }
    if (!isAdmin && header.createdBy !== userId) {
      throw new ForbiddenException('只能取消自己开的盘点单');
    }
    const ledgerCount = await this.prisma.inventoryLedgerEntry.count({
      where: { sourceId: id },
    });
    if (ledgerCount > 0) {
      throw new ConflictException('这张盘点单已经有流水，不能删除');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.inventoryStocktakeLine.deleteMany({ where: { stocktakeId: id } });
      await tx.inventoryStocktake.delete({ where: { id } });
    });
  }

  /**
   * 保存草稿：只改实盘和计数时刻，不动账面。
   * 新协议按"明细点"保存（食材按商品/位置），旧的按原料保存仍兼容。
   * 有明细点的行，实盘由服务端汇总，行级写入会被拒绝。
   */
  async saveStocktakeLines(
    id: string,
    input:
      | Array<{ ingredientId: string; countedQuantityG: number | null }>
      | {
          lines?: Array<{
            ingredientId: string;
            countedQuantityG: number | null;
            confirmed?: boolean;
          }>;
          portions?: StocktakePortionDraft[];
          newPortions?: StocktakeNewPortionDraft[];
        },
    userId: string,
  ) {
    const header = await this.prisma.inventoryStocktake.findUnique({
      where: { id },
      select: { id: true, status: true, createdBy: true },
    });
    if (!header) throw new NotFoundException(`Stocktake not found: ${id}`);
    if (!canEdit(header.status)) {
      throw new ConflictException('盘点已提交或已入账，不能再改');
    }
    if (header.createdBy !== userId) {
      throw new ForbiddenException('只能编辑自己开的盘点单');
    }

    const payload: {
      lines?: Array<{
        ingredientId: string;
        countedQuantityG: number | null;
        confirmed?: boolean;
      }>;
      portions?: StocktakePortionDraft[];
      newPortions?: StocktakeNewPortionDraft[];
    } = Array.isArray(input) ? { lines: input } : input ?? {};
    const lineUpdates = payload.lines ?? [];
    const portionUpdates = payload.portions ?? [];
    const newPortions = payload.newPortions ?? [];

    const existing = await this.prisma.inventoryStocktakeLine.findMany({
      where: { stocktakeId: id },
      select: { id: true, ingredientId: true, expectedQuantityG: true },
    });
    const lineById = new Map(existing.map((line) => [line.id, line]));
    const lineByIngredient = new Map(
      existing.map((line) => [line.ingredientId, line]),
    );

    const existingPortions =
      await this.prisma.inventoryStocktakePortion.findMany({
        where: { line: { stocktakeId: id } },
        select: { id: true, lineId: true, procurementSkuId: true },
      });
    const portionMap = new Map(
      existingPortions.map((portion) => [portion.id, portion]),
    );
    const portionGroupKey = (lineId: string, skuId?: string | null) =>
      `${lineId}::${skuId ?? ''}`;
    const portionGroupCounts = new Map<string, number>();
    for (const portion of existingPortions) {
      const key = portionGroupKey(portion.lineId, portion.procurementSkuId);
      portionGroupCounts.set(key, (portionGroupCounts.get(key) ?? 0) + 1);
    }
    for (const draft of newPortions) {
      const key = portionGroupKey(draft.lineId, draft.procurementSkuId ?? null);
      portionGroupCounts.set(key, (portionGroupCounts.get(key) ?? 0) + 1);
    }

    const normalizeCounted = (value: number | null | undefined) => {
      const counted = value ?? null;
      if (counted !== null && (!Number.isFinite(counted) || counted < 0)) {
        throw new BadRequestException(
          '实盘数量必须是非负数字，或留空表示未盘',
        );
      }
      return counted;
    };

    const now = new Date();
    const touchedLineIds = new Set<string>();
    const touchedIngredientIds = new Set<string>();
    for (const draft of portionUpdates) {
      const portion = portionMap.get(draft.id);
      const line = portion ? lineById.get(portion.lineId) : undefined;
      if (line) touchedIngredientIds.add(line.ingredientId);
    }
    for (const draft of newPortions) {
      const line = lineById.get(draft.lineId);
      if (line) touchedIngredientIds.add(line.ingredientId);
    }
    for (const update of lineUpdates) {
      touchedIngredientIds.add(update.ingredientId);
    }

    await this.prisma.$transaction(async (tx) => {
      // 按“清点那一刻”的实时账面余额校准 expectedQuantityG，避免盘点草稿打开期间有完工扣料/到货入库时重复扣减。
      const liveBalanceMap = new Map<string, number>();
      if (touchedIngredientIds.size > 0) {
        const grouped = await tx.inventoryLedgerEntry.groupBy({
          by: ['ingredientId'],
          where: { ingredientId: { in: Array.from(touchedIngredientIds) } },
          _sum: { deltaG: true },
        });
        for (const row of grouped) {
          liveBalanceMap.set(
            row.ingredientId,
            Number(Number(row._sum?.deltaG ?? 0).toFixed(3)),
          );
        }
      }
      for (const draft of portionUpdates) {
        const portion = portionMap.get(draft.id);
        if (!portion) {
          throw new BadRequestException(`盘点明细点不存在：${draft.id}`);
        }
        touchedLineIds.add(portion.lineId);
        if (draft.remove) {
          const key = portionGroupKey(portion.lineId, portion.procurementSkuId);
          const remaining = portionGroupCounts.get(key) ?? 0;
          if (remaining <= 1) {
            throw new BadRequestException('至少保留一处存放点，无法删除最后一项');
          }
          portionGroupCounts.set(key, remaining - 1);
          await tx.inventoryStocktakePortion.delete({
            where: { id: draft.id },
          });
          continue;
        }
        const counted = normalizeCounted(draft.countedQuantityG);
        const data: Record<string, any> = {
          countedQuantityG: counted,
          countedAt: counted === null ? null : now,
        };
        if (counted === null) {
          data.confirmedAt = null;
        } else if (draft.confirmed === true) {
          data.confirmedAt = now;
        } else if (draft.confirmed === false) {
          data.confirmedAt = null;
        }
        if (draft.locationLabel !== undefined) {
          data.locationLabel = draft.locationLabel?.trim() || null;
        }
        await tx.inventoryStocktakePortion.update({
          where: { id: draft.id },
          data,
        });
      }

      for (const draft of newPortions) {
        const line = lineById.get(draft.lineId);
        if (!line) {
          throw new BadRequestException(`盘点行不存在：${draft.lineId}`);
        }
        touchedLineIds.add(line.id);
        await tx.inventoryStocktakePortion.create({
          data: {
            id: randomUUID(),
            lineId: line.id,
            procurementSkuId: draft.procurementSkuId ?? null,
            locationLabel: draft.locationLabel?.trim() || null,
            countedQuantityG: null,
            countedAt: null,
          },
        });
      }

      for (const update of lineUpdates) {
        const line = lineByIngredient.get(update.ingredientId);
        if (!line) {
          throw new BadRequestException(
            `盘点单里没有原料 ${update.ingredientId}`,
          );
        }
        if ((existingPortions as any[]).some((p) => p.lineId === line.id)) {
          throw new BadRequestException(
            '该原料已按商品/位置拆分录入，请提交明细点而不是原料总数',
          );
        }
        const counted = normalizeCounted(update.countedQuantityG);
        touchedLineIds.add(line.id);
        const liveExpected = liveBalanceMap.get(line.ingredientId) ?? 0;
        const confirmedField: Record<string, any> = {};
        if (counted === null) {
          confirmedField.confirmedAt = null;
        } else if ('confirmed' in update && update.confirmed === true) {
          confirmedField.confirmedAt = now;
        } else if ('confirmed' in update && update.confirmed === false) {
          confirmedField.confirmedAt = null;
        }
        await tx.inventoryStocktakeLine.update({
          where: { id: line.id },
          data: {
            ...(counted === null
              ? {}
              : { expectedQuantityG: liveExpected }),
            countedQuantityG: counted,
            deltaG:
              counted === null
                ? null
                : Number((counted - liveExpected).toFixed(3)),
            countedAt: counted === null ? null : now,
            ...confirmedField,
          },
        });
      }

      // 明细点变动后，把行的实盘/差异重新汇总（行级永远等于各点之和）。
      for (const lineId of touchedLineIds) {
        const portions = await tx.inventoryStocktakePortion.findMany({
          where: { lineId },
          select: { countedQuantityG: true, confirmedAt: true },
        });
        if (portions.length === 0) continue;
        const line = lineById.get(lineId);
        if (!line) continue;
        const filled = portions.filter(
          (portion) => portion.countedQuantityG !== null,
        );
        const allConfirmed =
          filled.length > 0 &&
          filled.every((portion) => portion.confirmedAt != null);
        const counted =
          filled.length === 0
            ? null
            : Number(
                filled
                  .reduce(
                    (sum, portion) => sum + Number(portion.countedQuantityG),
                    0,
                  )
                  .toFixed(3),
              );
        const liveExpected = liveBalanceMap.get(line.ingredientId) ?? 0;
        await tx.inventoryStocktakeLine.update({
          where: { id: lineId },
          data: {
            ...(counted === null
              ? {}
              : { expectedQuantityG: liveExpected }),
            countedQuantityG: counted,
            deltaG:
              counted === null
                ? null
                : Number((counted - liveExpected).toFixed(3)),
            countedAt: counted === null ? null : now,
            confirmedAt: allConfirmed ? now : null,
          },
        });
      }
    });

    return this.toDraftStocktakeDto(await this.getStocktakeById(id));
  }

  /**
   * 完成录入后的差异预览：只算不写。
   * 有未盘行时必须显式 confirmPartial，防止录到一半偷看账面。
   */
  async previewStocktake(
    id: string,
    userId: string,
    opts: { confirmPartial?: boolean } = {},
  ) {
    const header = await this.prisma.inventoryStocktake.findUnique({
      where: { id },
      select: { id: true, status: true, createdBy: true, type: true },
    });
    if (!header) throw new NotFoundException(`Stocktake not found: ${id}`);
    if (header.status !== ('DRAFT' as any)) {
      throw new ConflictException('只有草稿可以预览');
    }
    if (header.createdBy !== userId) {
      throw new ForbiddenException('只能预览自己开的盘点单');
    }

    const lines = await this.prisma.inventoryStocktakeLine.findMany({
      where: { stocktakeId: id },
      include: {
        ingredient: {
          select: {
            id: true,
            name: true,
            type: true,
            baseUnit: true,
            unitDisplayLabel: true,
            brand: true,
            productModel: true,
            purchaseChannel: true,
            inventoryTracked: true,
          },
        },
        portions: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { ingredientId: 'asc' },
    });

    const trackedLines = lines.filter(
      (line) => line.ingredient?.inventoryTracked !== false,
    );
    const skipped = trackedLines.filter(
      (line) => line.countedQuantityG === null,
    ).length;
    if (skipped > 0 && !opts.confirmPartial) {
      throw new BadRequestException(
        `还有 ${skipped} 项未盘；确认按未盘处理后才能预览`,
      );
    }

    const skuNames = await this.loadProcurementSkuNames(
      trackedLines.flatMap((line) =>
        (line.portions || []).map((portion) => portion.procurementSkuId),
      ),
    );
    const previewLines = trackedLines.map((line) => {
      const counted = line.countedQuantityG;
      const delta =
        counted === null ? null : Number(counted) - Number(line.expectedQuantityG);
      return {
        ingredientId: line.ingredientId,
        ingredientName: line.ingredient?.name ?? line.ingredientId,
        ingredientType: line.ingredient?.type ?? null,
        stockUnitLabel:
          line.ingredient?.unitDisplayLabel ||
          resolveBaseUnitLabel(line.ingredient?.baseUnit),
        brand: line.ingredient?.brand ?? null,
        productModel: line.ingredient?.productModel ?? null,
        purchaseChannel: line.ingredient?.purchaseChannel ?? null,
        // 未盘的行不返回账面，避免用「预览一次再退出」绕过盲盘
        expectedQuantityG:
          counted === null ? null : Number(line.expectedQuantityG),
        countedQuantityG: counted === null ? null : Number(counted),
        deltaG: delta,
        isCounted: counted !== null,
        withinTolerance:
          delta === null
            ? null
            : isWithinTolerance(
                delta,
                Number(line.expectedQuantityG),
                line.ingredient?.baseUnit ?? 'G',
              ),
        portions: (line.portions || []).map((portion: any) => ({
          id: portion.id,
          lineId: line.id,
          procurementSkuId: portion.procurementSkuId ?? null,
          procurementSkuName: portion.procurementSkuId
            ? skuNames.get(portion.procurementSkuId)?.name ?? null
            : null,
          brand: portion.procurementSkuId
            ? skuNames.get(portion.procurementSkuId)?.brand ??
              line.ingredient?.brand ??
              null
            : line.ingredient?.brand ?? null,
          purchaseChannel: portion.procurementSkuId
            ? skuNames.get(portion.procurementSkuId)?.channel ??
              line.ingredient?.purchaseChannel ??
              null
            : line.ingredient?.purchaseChannel ?? null,
          locationLabel: portion.locationLabel ?? null,
          countedQuantityG:
            portion.countedQuantityG === null
              ? null
              : Number(portion.countedQuantityG),
          isCounted:
            portion.countedQuantityG !== null &&
            portion.countedQuantityG !== undefined,
        })),
      };
    });

    return {
      id,
      type: (header.type ?? 'ROUTINE') as 'OPENING' | 'ROUTINE',
      status: header.status,
      autoApplyAll: header.type === ('OPENING' as any),
      lines: previewLines,
      countedCount: previewLines.filter((line) => line.isCounted).length,
      skippedCount: skipped,
      withinCount: previewLines.filter((line) => line.withinTolerance === true)
        .length,
      overCount: previewLines.filter((line) => line.withinTolerance === false)
        .length,
    };
  }

  /**
   * 提交盘点：
   *  - 容差内的行立即入账；
   *  - 只要有一行超容差，整单进入 SUBMITTED 等复核（容差内的行照常入账）。
   */
  async submitStocktake(id: string, userId: string, note?: string | null) {
    const header = await this.prisma.inventoryStocktake.findUnique({
      where: { id },
      select: { id: true, status: true, createdBy: true, type: true },
    });
    if (!header) throw new NotFoundException(`Stocktake not found: ${id}`);
    if (header.status !== ('DRAFT' as any)) {
      throw new ConflictException('盘点已提交或已入账，不能重复提交');
    }
    if (header.createdBy !== userId) {
      throw new ForbiddenException('只能提交自己开的盘点单');
    }

    const lines = await this.prisma.inventoryStocktakeLine.findMany({
      where: { stocktakeId: id },
      include: {
        ingredient: {
          select: {
            type: true,
            baseUnit: true,
            inventoryTracked: true,
            consumptionFactor: true,
            calibrationCount: true,
            netOrderingEnabled: true,
            properties: true,
          },
        },
      },
    });
    const counted = lines.filter(
      (line) =>
        line.ingredient?.inventoryTracked !== false &&
        line.countedQuantityG !== null,
    );
    if (counted.length === 0) {
      throw new BadRequestException('至少盘一项才能提交');
    }

    const evaluated = counted.map((line) => {
      const countedQuantityG = Number(line.countedQuantityG);
      const expected = Number(line.expectedQuantityG);
      const delta = Number((countedQuantityG - expected).toFixed(3));
      return {
        line,
        countedQuantityG,
        delta,
        within: isWithinTolerance(
          delta,
          expected,
          line.ingredient?.baseUnit ?? 'G',
        ),
      };
    });
    // 期初盘点不看容差：全部按实盘入账，不进复核（否则期初会被卡在待复核）。
    const isOpening = header.type === ('OPENING' as any);
    const overs = evaluated.filter((item) => !item.within);
    const nextStatus = isOpening
      ? 'APPLIED'
      : overs.length > 0
        ? 'SUBMITTED'
        : 'APPLIED';
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const transition = await tx.inventoryStocktake.updateMany({
        where: {
          id,
          status: 'DRAFT' as any,
          createdBy: userId,
        },
        data: {
          status: nextStatus as any,
          submittedAt: now,
          appliedAt: nextStatus === 'APPLIED' ? now : null,
          note: note ?? undefined,
        },
      });
      if (transition.count === 0) {
        throw new ConflictException('盘点状态已变化，请刷新后重试');
      }

      for (const item of evaluated) {
        await tx.inventoryStocktakeLine.update({
          where: { id: item.line.id },
          data: { deltaG: item.delta },
        });
      }

      const ledgerRows = evaluated
        .filter(
          (item) => (isOpening || item.within) && Math.abs(item.delta) > 0.0001,
        )
        .map((item) => ({
          id: randomUUID(),
          ingredientId: item.line.ingredientId,
          procurementSkuId: item.line.procurementSkuId ?? null,
          deltaG: item.delta,
          sourceType: (isOpening
            ? InventorySourceType.OPENING_BALANCE
            : InventorySourceType.STOCKTAKE) as any,
          sourceId: id,
          sourceVersion: 1,
          costAmount: null,
          createdAt: now,
        }));

      if (ledgerRows.length > 0) {
        await tx.inventoryLedgerEntry.createMany({
          data: ledgerRows,
          skipDuplicates: true,
        });
      }

      // 日常盘点：对容差内立即入账的行学习并更新实耗系数（期初盘点作为基准起点，不学习系数）
      if (!isOpening) {
        const appliedItems = evaluated
          .filter((item) => item.within)
          .map((item) => ({
            lineId: item.line.id,
            ingredientId: item.line.ingredientId,
            deltaG: item.delta,
            countedAt: item.line.countedAt ?? now,
            ingredient: item.line.ingredient,
          }));
        await this.calibrateConsumptionFactorsInTx(tx, {
          stocktakeId: id,
          stocktakeCreatedAt: now,
          now,
          items: appliedItems,
        });
      }
    });

    if (this.autoDisableTraceSupplement) {
      const decreasedIds = evaluated
        .filter((item) => (isOpening || item.within) && item.delta < -0.0001)
        .map((item) => item.line.ingredientId);
      if (decreasedIds.length > 0) {
        await this.autoDisableTraceSupplement.checkAndDisableTraceSupplements({
          ingredientIds: decreasedIds,
          triggerReason: '周期盘点提交',
          getReplenishmentInTransit: (targetIds) =>
            this.getReplenishmentInTransitByIngredientIds(targetIds),
        });
      }
    }

    return this.getStocktakeById(id);
  }

  /**
   * 复核：通过补入超容差的行；驳回写原因、不写流水、终态。
   */
  async reviewStocktake(
    id: string,
    input: { approve: boolean; note?: string | null },
    reviewerId: string,
  ) {
    assertRejectNote(input.approve, input.note);

    const header = await this.prisma.inventoryStocktake.findUnique({
      where: { id },
      select: { id: true, status: true, type: true, createdAt: true },
    });
    if (!header) throw new NotFoundException(`Stocktake not found: ${id}`);
    if (header.status !== ('SUBMITTED' as any)) {
      throw new ConflictException('只有待复核的盘点可以复核');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const transition = await tx.inventoryStocktake.updateMany({
        where: { id, status: 'SUBMITTED' as any },
        data: {
          status: (input.approve ? 'APPLIED' : 'REJECTED') as any,
          reviewedBy: reviewerId,
          reviewedAt: now,
          reviewNote: input.note ?? null,
          appliedAt: input.approve ? now : null,
        },
      });
      if (transition.count === 0) {
        throw new ConflictException('盘点状态已变化，请刷新后重试');
      }

      if (!input.approve) {
        // 提交时容差内的行已经入账；驳回必须把已入账的冲回去，否则账上撤不回来。
        const appliedEntries = await tx.inventoryLedgerEntry.findMany({
          where: {
            sourceType: InventorySourceType.STOCKTAKE as any,
            sourceId: id,
          },
          select: {
            ingredientId: true,
            procurementSkuId: true,
            deltaG: true,
          },
        });
        const reversals = appliedEntries
          .filter((entry) => Math.abs(Number(entry.deltaG)) > 0.0001)
          .map((entry) => ({
            id: randomUUID(),
            ingredientId: entry.ingredientId,
            procurementSkuId: entry.procurementSkuId ?? null,
            deltaG: -Number(entry.deltaG),
            sourceType: InventorySourceType.STOCKTAKE as any,
            sourceId: `${id}:reject`,
            sourceVersion: 1,
            costAmount: null,
            createdAt: now,
          }));
        if (reversals.length > 0) {
          await tx.inventoryLedgerEntry.createMany({
            data: reversals,
            skipDuplicates: true,
          });
        }
        await this.rollbackConsumptionFactorsInTx(tx, id);
        return;
      }

      const lines = await tx.inventoryStocktakeLine.findMany({
        where: { stocktakeId: id, countedQuantityG: { not: null } },
        include: {
          ingredient: {
            select: {
              type: true,
              baseUnit: true,
              inventoryTracked: true,
              consumptionFactor: true,
              calibrationCount: true,
              netOrderingEnabled: true,
              properties: true,
            },
          },
        },
      });
      const ledgerRows = lines
        .filter(
          (line) =>
            line.deltaG !== null && Math.abs(Number(line.deltaG)) > 0.0001,
        )
        .map((line) => ({
          id: randomUUID(),
          ingredientId: line.ingredientId,
          procurementSkuId: line.procurementSkuId ?? null,
          deltaG: Number(line.deltaG),
          sourceType: InventorySourceType.STOCKTAKE as any,
          sourceId: id,
          sourceVersion: 1,
          costAmount: null,
          createdAt: now,
        }));
      if (ledgerRows.length > 0) {
        await tx.inventoryLedgerEntry.createMany({
          data: ledgerRows,
          skipDuplicates: true,
        });
      }

      // 对复核后新入账的超容差行（尚未做过系数评估的行）计算实耗系数
      if ((header as any).type !== 'OPENING') {
        const uncalibratedLines = lines
          .filter(
            (line: any) =>
              line.ingredient?.inventoryTracked !== false &&
              !line.factorChangeStatus,
          )
          .map((line: any) => ({
            lineId: line.id,
            ingredientId: line.ingredientId,
            deltaG: Number(line.deltaG ?? 0),
            countedAt: line.countedAt ?? now,
            ingredient: line.ingredient,
          }));
        await this.calibrateConsumptionFactorsInTx(tx, {
          stocktakeId: id,
          stocktakeCreatedAt: (header as any).createdAt ?? now,
          now,
          items: uncalibratedLines,
        });
      }
    });

    if (this.autoDisableTraceSupplement && input.approve) {
      const approvedDecreasedIds = await this.prisma.inventoryStocktakeLine.findMany({
        where: { stocktakeId: id, deltaG: { lt: -0.0001 } },
        select: { ingredientId: true },
      });
      const ids = approvedDecreasedIds.map((l) => l.ingredientId);
      if (ids.length > 0) {
        await this.autoDisableTraceSupplement.checkAndDisableTraceSupplements({
          ingredientIds: ids,
          triggerReason: '盘点复核通过',
          getReplenishmentInTransit: (targetIds) =>
            this.getReplenishmentInTransitByIngredientIds(targetIds),
        });
      }
    }

    return this.getStocktakeById(id);
  }

  /**
   * 在盘点入账事务内，按「(上次已入账盘点, 本次盘点]」区间内的生产标准用量与实际扣减量，
   * 计算并更新每项原料的实耗系数；大幅变动（> ±30%）留待盘点结果页人工确认。
   */
  private async calibrateConsumptionFactorsInTx(
    tx: any,
    params: {
      stocktakeId: string;
      stocktakeCreatedAt: Date;
      now: Date;
      items: Array<{
        lineId: string;
        ingredientId: string;
        deltaG: number;
        countedAt: Date;
        ingredient?: {
          type?: string;
          baseUnit?: string;
          inventoryTracked?: boolean;
          consumptionFactor?: number | null;
          calibrationCount?: number | null;
          netOrderingEnabled?: boolean | null;
          properties?: any;
        } | null;
      }>;
    },
  ): Promise<void> {
    if (
      params.items.length === 0 ||
      typeof tx?.inventoryStocktakeLine?.findFirst !== 'function' ||
      typeof tx?.inventoryLedgerEntry?.findMany !== 'function' ||
      typeof tx?.packagingUnit?.findMany !== 'function' ||
      typeof tx?.ingredient?.update !== 'function'
    ) {
      return;
    }

    for (const item of params.items) {
      const ing = item.ingredient;
      if (!ing || ing.inventoryTracked === false) {
        continue;
      }

      const prevLine = await tx.inventoryStocktakeLine.findFirst({
        where: {
          ingredientId: item.ingredientId,
          stocktakeId: { not: params.stocktakeId },
          countedQuantityG: { not: null },
          stocktake: {
            status: { in: ['APPLIED', 'SUBMITTED'] as any },
          },
        },
        include: {
          stocktake: {
            select: { status: true, appliedAt: true, createdAt: true },
          },
        },
        orderBy: [{ countedAt: 'desc' }, { stocktake: { createdAt: 'desc' } }],
      });

      if (!prevLine) {
        continue;
      }

      if (prevLine.stocktake?.status === 'SUBMITTED') {
        await tx.inventoryStocktakeLine.update({
          where: { id: item.lineId },
          data: {
            factorChangeStatus: 'SKIPPED_INVALID',
            factorChangeNote: '存在待复核的旧盘点单，暂跳过实耗系数自动校准',
          },
        });
        continue;
      }

      const periodStart: Date =
        prevLine.countedAt ??
        prevLine.stocktake?.appliedAt ??
        prevLine.stocktake?.createdAt;
      const periodEnd: Date = item.countedAt ?? params.now;
      if (!periodStart || periodEnd.getTime() <= periodStart.getTime()) {
        continue;
      }

      // 补剂类原料可能同时服务鲜食车间（KITCHEN_TASK，扣料乘实耗系数）与补剂商城分装
      // （SUPPLEMENT_PACK_CONSUMPTION，1:1 实数扣料，不乘实耗系数）。
      // 方案 A：保持补剂商城 1:1 扣料，盘点实耗系数仅校准鲜食车间口径：
      // 1) 纯补剂商城分装周期（本周期鲜食车间理论用量为 0）：跳过自动校准，不洗掉也不污染鲜食系数；
      // 2) 双渠道同期均有消耗：按账面扣减占比把盘点盈亏分摊给鲜食渠道，再只用鲜食数据算系数，
      //    保证零盘差时不向 1.0 漂移，且不把商城分装损耗全额放大到鲜食实耗系数上。
      const isSupplement =
        String(ing.type ?? '').toUpperCase() === 'SUPPLEMENT';
      const consumptionEntries = await tx.inventoryLedgerEntry.findMany({
        where: {
          ingredientId: item.ingredientId,
          sourceType: isSupplement
            ? {
                in: [
                  InventorySourceType.KITCHEN_TASK as any,
                  InventorySourceType.SUPPLEMENT_PACK_CONSUMPTION as any,
                ],
              }
            : (InventorySourceType.KITCHEN_TASK as any),
          createdAt: {
            gt: periodStart,
            lte: periodEnd,
          },
        },
        select: {
          sourceType: true,
          sourceId: true,
          deltaG: true,
        },
      });

      const kitchenEntries = consumptionEntries.filter(
        (entry: any) =>
          !entry.sourceType ||
          entry.sourceType === InventorySourceType.KITCHEN_TASK,
      );
      const supplementPackEntries = consumptionEntries.filter(
        (entry: any) =>
          entry.sourceType === InventorySourceType.SUPPLEMENT_PACK_CONSUMPTION,
      );

      const unitIds: string[] = Array.from(
        new Set(
          kitchenEntries
            .map((entry: any) => String(entry.sourceId || '').trim())
            .filter(Boolean),
        ),
      );

      let kitchenDeductedG = 0;
      for (const entry of kitchenEntries) {
        const consumed = -Number(entry.deltaG ?? 0);
        if (consumed > 0) {
          kitchenDeductedG += consumed;
        }
      }

      let supplementPackConsumedG = 0;
      for (const entry of supplementPackEntries) {
        const consumed = -Number(entry.deltaG ?? 0);
        if (consumed > 0) {
          supplementPackConsumedG += consumed;
        }
      }

      let kitchenRecipeUsageG = 0;
      if (unitIds.length > 0) {
        const units = await tx.packagingUnit.findMany({
          where: { id: { in: unitIds } },
          select: { id: true, ingredientsUsageSnapshot: true },
        });
        const unitMap = new Map(
          units.map((u: any) => [u.id, u.ingredientsUsageSnapshot]),
        );
        for (const entry of kitchenEntries) {
          const consumed = -Number(entry.deltaG ?? 0);
          if (consumed <= 0) continue;
          const snap = unitMap.get(entry.sourceId) as Record<
            string,
            { required_g?: number; actual_g?: number }
          > | null;
          const required = Number(snap?.[item.ingredientId]?.required_g ?? 0);
          kitchenRecipeUsageG += required > 0 ? required : consumed;
        }
      }

      const effectiveCurrentFactor = resolveEffectiveConsumptionFactor({
        ingredientType: ing.type ?? 'FOOD',
        inventoryTracked: ing.inventoryTracked,
        consumptionFactor: ing.consumptionFactor,
        calibrationCount: ing.calibrationCount,
        edibleYieldRate: (ing.properties as any)?.edible_yield_rate,
      });

      const isSupplementPackOnlyPeriod =
        isSupplement &&
        kitchenRecipeUsageG <= 0 &&
        supplementPackConsumedG > 0;

      const totalDeductedG = kitchenDeductedG + supplementPackConsumedG;
      const kitchenDeltaShare =
        isSupplement &&
        kitchenRecipeUsageG > 0 &&
        supplementPackConsumedG > 0 &&
        totalDeductedG > 0
          ? kitchenDeductedG / totalDeductedG
          : 1;
      const effectiveStocktakeDeltaG = isSupplementPackOnlyPeriod
        ? 0
        : item.deltaG * kitchenDeltaShare;

      const evaluation = evaluateConsumptionFactorCalibration({
        ingredientType: ing.type ?? 'FOOD',
        baseUnit: ing.baseUnit ?? 'G',
        currentFactor: effectiveCurrentFactor,
        periodRecipeUsageG: isSupplementPackOnlyPeriod ? 0 : kitchenRecipeUsageG,
        periodDeductedG: isSupplementPackOnlyPeriod ? 0 : kitchenDeductedG,
        stocktakeDeltaG: effectiveStocktakeDeltaG,
      });

      const roundedPackConsumed =
        Math.round(supplementPackConsumedG * 1000) / 1000;
      const factorChangeNote = isSupplementPackOnlyPeriod
        ? `本周期仅补剂商城分装消耗 ${roundedPackConsumed}（无鲜食车间消耗），跳过自动校准鲜食实耗系数`
        : isSupplement && supplementPackConsumedG > 0 && evaluation.note
          ? `${evaluation.note}（同期补剂商城分装消耗 ${roundedPackConsumed}，盘差已按扣减占比分摊）`
          : evaluation.note;

      await tx.inventoryStocktakeLine.update({
        where: { id: item.lineId },
        data: {
          periodRecipeUsageG: evaluation.periodRecipeUsageG,
          periodDeductedG: evaluation.periodDeductedG,
          periodActualUsageG: evaluation.periodActualUsageG,
          previousConsumptionFactor: evaluation.previousFactor,
          observedConsumptionFactor: evaluation.observedFactor,
          suggestedConsumptionFactor: evaluation.suggestedFactor,
          appliedConsumptionFactor: evaluation.appliedFactor,
          factorChangeStatus: evaluation.status,
          factorChangeNote,
        },
      });

      if (
        evaluation.status === 'AUTO_APPLIED' &&
        evaluation.appliedFactor !== null
      ) {
        const nextCalibrationCount = Number(ing.calibrationCount ?? 0) + 1;
        await tx.ingredient.update({
          where: { id: item.ingredientId },
          data: {
            consumptionFactor: evaluation.appliedFactor,
            calibrationCount: nextCalibrationCount,
            netOrderingEnabled: shouldEnableNetOrderingAfterCalibration(
              Boolean(ing.netOrderingEnabled),
              nextCalibrationCount,
            ),
            lastCalibratedAt: params.now,
          },
        });
      }
    }
  }

  /**
   * 盘点单被驳回时，回滚该盘点单已自动/确认生效的实耗系数，防止脏数据污染后续扣料。
   */
  private async rollbackConsumptionFactorsInTx(
    tx: any,
    stocktakeId: string,
  ): Promise<void> {
    if (
      typeof tx?.inventoryStocktakeLine?.findMany !== 'function' ||
      typeof tx?.ingredient?.findUnique !== 'function' ||
      typeof tx?.ingredient?.update !== 'function'
    ) {
      return;
    }
    const calibratedLines = await tx.inventoryStocktakeLine.findMany({
      where: {
        stocktakeId,
        factorChangeStatus: { in: ['AUTO_APPLIED', 'CONFIRMED'] },
      },
      select: {
        id: true,
        ingredientId: true,
        previousConsumptionFactor: true,
      },
    });
    for (const line of calibratedLines) {
      const ing = await tx.ingredient.findUnique({
        where: { id: line.ingredientId },
        select: { calibrationCount: true, netOrderingEnabled: true },
      });
      if (ing) {
        const prevCount = Number(ing.calibrationCount ?? 0);
        const nextCount = Math.max(prevCount - 1, 0);
        const shouldRevertNetOrdering =
          prevCount >= NET_ORDERING_CALIBRATION_THRESHOLD &&
          nextCount < NET_ORDERING_CALIBRATION_THRESHOLD;
        await tx.ingredient.update({
          where: { id: line.ingredientId },
          data: {
            consumptionFactor: normalizeConsumptionFactor(
              line.previousConsumptionFactor ?? 1,
            ),
            calibrationCount: nextCount,
            ...(shouldRevertNetOrdering ? { netOrderingEnabled: false } : {}),
          },
        });
      }
      await tx.inventoryStocktakeLine.update({
        where: { id: line.id },
        data: {
          appliedConsumptionFactor: null,
          factorChangeStatus: 'DISMISSED',
          factorChangeNote: '盘点单已驳回，已回滚本次实耗系数校准',
        },
      });
    }

    // 同步作废该盘点单下尚未确认的 PENDING_CONFIRM 建议，防止驳回后仍可误点采纳
    if (typeof tx?.inventoryStocktakeLine?.updateMany === 'function') {
      await tx.inventoryStocktakeLine.updateMany({
        where: {
          stocktakeId,
          factorChangeStatus: 'PENDING_CONFIRM',
        },
        data: {
          factorChangeStatus: 'DISMISSED',
          factorChangeNote: '盘点单已驳回，本次实耗系数建议已作废',
        },
      });
    }
  }

  /**
   * 管理员在盘点结果页确认或忽略「大幅变动（> ±30%）」的实耗系数建议。
   */
  async confirmStocktakeLineFactor(
    stocktakeId: string,
    lineId: string,
    input: { action: 'APPLY' | 'DISMISS'; factor?: number | null },
  ): Promise<InventoryStocktakeDto> {
    const line = await this.prisma.inventoryStocktakeLine.findFirst({
      where: { id: lineId, stocktakeId },
      include: {
        stocktake: {
          select: { status: true },
        },
        ingredient: {
          select: {
            id: true,
            name: true,
            consumptionFactor: true,
            calibrationCount: true,
            netOrderingEnabled: true,
          },
        },
      },
    });
    if (!line) {
      throw new NotFoundException('找不到对应的盘点明细行');
    }
    const parentStatus = (line as any).stocktake?.status;
    if (parentStatus === 'REJECTED' || parentStatus === 'DRAFT') {
      throw new ConflictException('该盘点单已驳回或尚未提交，无法确认实耗系数');
    }
    if ((line as any).factorChangeStatus !== 'PENDING_CONFIRM') {
      throw new ConflictException('该原料当前不在待确认系数状态');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (input.action === 'DISMISS') {
        await tx.inventoryStocktakeLine.update({
          where: { id: lineId },
          data: {
            factorChangeStatus: 'DISMISSED',
            factorChangeNote: '已忽略本次大幅变动，保持原实耗系数',
          },
        });
        return;
      }

      const rawFactor =
        input.factor !== undefined && input.factor !== null
          ? Number(input.factor)
          : Number((line as any).suggestedConsumptionFactor);
      if (!Number.isFinite(rawFactor) || rawFactor <= 0) {
        throw new BadRequestException('请输入有效的实耗系数');
      }
      const appliedFactor = normalizeConsumptionFactor(rawFactor);
      const nextCalibrationCount =
        Number((line.ingredient as any)?.calibrationCount ?? 0) + 1;

      await tx.ingredient.update({
        where: { id: line.ingredientId },
        data: {
          consumptionFactor: appliedFactor,
          calibrationCount: nextCalibrationCount,
          netOrderingEnabled: shouldEnableNetOrderingAfterCalibration(
            Boolean((line.ingredient as any)?.netOrderingEnabled),
            nextCalibrationCount,
          ),
          lastCalibratedAt: now,
        },
      });
      await tx.inventoryStocktakeLine.update({
        where: { id: lineId },
        data: {
          appliedConsumptionFactor: appliedFactor,
          factorChangeStatus: 'CONFIRMED',
          factorChangeNote: `已确认采纳新系数 ×${appliedFactor}`,
        },
      });
    });

    return this.getStocktakeById(stocktakeId);
  }

  /**
   * 批量读取原料当前生效的实耗系数（默认 1.0）。
   */
  async getConsumptionFactorMap(
    ingredientIds: string[],
  ): Promise<Map<string, number>> {
    const metaMap = await this.getDeductionMetaMap(ingredientIds);
    return new Map(
      Array.from(metaMap.entries()).map(([id, meta]) => [
        id,
        meta.consumptionFactor,
      ]),
    );
  }

  /**
   * 批量读取生产扣料所需的实耗系数、基准单位与密度（按 mL 管理的油类/液体食材需先按密度换算为 mL）。
   */
  async getDeductionMetaMap(ingredientIds: string[]): Promise<
    Map<
      string,
      {
        consumptionFactor: number;
        baseUnit: string;
        densityGPerMl: number | null;
        cfctClass?: string | null;
        physicalForm?: string | null;
        brand?: string | null;
        productModel?: string | null;
        unitConcentration?: string | null;
      }
    >
  > {
    const uniqueIds = Array.from(new Set(ingredientIds.filter(Boolean)));
    if (
      uniqueIds.length === 0 ||
      typeof this.prisma?.ingredient?.findMany !== 'function'
    ) {
      return new Map();
    }
    const rows = await this.prisma.ingredient.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        name: true,
        type: true,
        baseUnit: true,
        unitDisplayLabel: true,
        inventoryTracked: true,
        properties: true,
        physicalForm: true,
        brand: true,
        productModel: true,
        nutritionProfile: true,
        consumptionFactor: true,
        calibrationCount: true,
        equivalenceGroup: {
          select: {
            nutrientKey: true,
            nutrientLabel: true,
            nutrientUnit: true,
          },
        },
      },
    });
    return new Map(
      rows.map((row: any) => {
        const rawDensity = Number(row.properties?.density_g_per_ml ?? 0);
        const effectiveFactor = resolveEffectiveConsumptionFactor({
          ingredientType: row.type ?? 'FOOD',
          inventoryTracked: row.inventoryTracked,
          consumptionFactor: row.consumptionFactor,
          calibrationCount: row.calibrationCount,
          edibleYieldRate: row.properties?.edible_yield_rate,
        });
        const unitConcentration =
          String(row.type || '').toUpperCase() === 'SUPPLEMENT'
            ? formatSupplementUnitConcentration({
                name: row.name,
                type: row.type,
                baseUnit: row.baseUnit,
                unitDisplayLabel: row.unitDisplayLabel,
                physicalForm: row.physicalForm,
                productModel: row.productModel,
                properties:
                  row.properties && typeof row.properties === 'object'
                    ? row.properties
                    : null,
                nutritionProfile: row.nutritionProfile,
                equivalenceGroup: row.equivalenceGroup,
              }) || null
            : null;
        return [
          row.id,
          {
            consumptionFactor: effectiveFactor,
            baseUnit: String(row.baseUnit || 'G').toUpperCase(),
            densityGPerMl:
              Number.isFinite(rawDensity) && rawDensity > 0 ? rawDensity : null,
            cfctClass:
              typeof row.properties?.cfct_class === 'string'
                ? row.properties.cfct_class
                : null,
            physicalForm: row.physicalForm ?? null,
            brand: row.brand ?? null,
            productModel: row.productModel ?? null,
            unitConcentration,
          },
        ];
      }),
    );
  }

  /**
   * 管理员在后台直接微调原料的实耗系数或手动开关「净额下单」。
   */
  async updateIngredientCalibration(
    ingredientId: string,
    input: {
      consumptionFactor?: number;
      netOrderingEnabled?: boolean;
    },
  ) {
    const existing = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        inventoryTracked: true,
        consumptionFactor: true,
        calibrationCount: true,
        netOrderingEnabled: true,
        lastCalibratedAt: true,
      },
    });
    if (!existing) {
      throw new NotFoundException(`原料不存在：${ingredientId}`);
    }
    if (
      input.netOrderingEnabled === true &&
      existing.inventoryTracked === false
    ) {
      throw new BadRequestException('标记为无需入库的原料不支持开启净额下单');
    }

    const data: Record<string, any> = {};
    if (input.consumptionFactor !== undefined) {
      const raw = Number(input.consumptionFactor);
      if (
        !Number.isFinite(raw) ||
        raw < MIN_CONSUMPTION_FACTOR ||
        raw > MAX_CONSUMPTION_FACTOR
      ) {
        throw new BadRequestException(
          `实耗系数须在 ${MIN_CONSUMPTION_FACTOR} 至 ${MAX_CONSUMPTION_FACTOR} 之间`,
        );
      }
      data.consumptionFactor = normalizeConsumptionFactor(raw);
      data.lastCalibratedAt = new Date();
    }
    if (input.netOrderingEnabled !== undefined) {
      data.netOrderingEnabled = Boolean(input.netOrderingEnabled);
    }

    if (Object.keys(data).length === 0) {
      return existing;
    }

    return this.prisma.ingredient.update({
      where: { id: ingredientId },
      data,
      select: {
        id: true,
        name: true,
        inventoryTracked: true,
        consumptionFactor: true,
        calibrationCount: true,
        netOrderingEnabled: true,
        lastCalibratedAt: true,
      },
    });
  }

  private async toDraftStocktakeDto(dto: InventoryStocktakeDto) {
    let liveBalances: Map<string, number> | undefined;
    if (
      dto.lines.length > 0 &&
      typeof this.prisma?.inventoryLedgerEntry?.groupBy === 'function'
    ) {
      liveBalances = await this.getBalancesByIngredientIds(
        dto.lines.map((line) => line.ingredientId),
      );
    }
    return this.toBlindStocktakeDto(dto, liveBalances);
  }

  private toBlindStocktakeDto(
    dto: InventoryStocktakeDto,
    liveBalances?: Map<string, number>,
  ) {
    return {
      id: dto.id,
      type: dto.type,
      status: dto.status,
      note: dto.note,
      createdBy: dto.createdBy,
      createdAt: dto.createdAt,
      lineCount: dto.lineCount,
      countedCount: dto.lines.filter((line) => line.isCounted).length,
      lines: dto.lines.map((line) => ({
        id: line.id,
        ingredientId: line.ingredientId,
        ingredientName: line.ingredientName,
        ingredientType: line.ingredientType ?? null,
        stockUnitLabel: line.stockUnitLabel,
        brand: line.brand ?? null,
        productModel: line.productModel ?? null,
        purchaseChannel: line.purchaseChannel ?? null,
        procurementEnabled: Boolean(line.procurementEnabled),
        inventoryTracked: line.inventoryTracked !== false,
        supplementRetailEnabled: Boolean(line.supplementRetailEnabled),
        retailReadyStatus: line.retailReadyStatus ?? null,
        hasPurchaseSpec: line.hasPurchaseSpec ?? true,
        equivalenceGroupId: line.equivalenceGroupId ?? null,
        equivalenceGroupName: line.equivalenceGroupName ?? null,
        currentStock: this.roundNumber(
          liveBalances?.has(line.ingredientId)
            ? (liveBalances.get(line.ingredientId) ?? 0)
            : Number(line.expectedQuantityG ?? 0),
          3,
        ),
        countedQuantityG: line.countedQuantityG,
        isCounted: line.isCounted,
        countedAt: line.countedAt,
        confirmedAt: line.confirmedAt ?? null,
        isConfirmed: Boolean(line.isConfirmed),
        portions: line.portions.map((portion) => ({
          id: portion.id,
          lineId: portion.lineId,
          procurementSkuId: portion.procurementSkuId,
          procurementSkuName: portion.procurementSkuName,
          brand: portion.brand ?? null,
          purchaseChannel: portion.purchaseChannel ?? null,
          locationLabel: portion.locationLabel,
          countedQuantityG: portion.countedQuantityG,
          isCounted: portion.isCounted,
          confirmedAt: portion.confirmedAt ?? null,
          isConfirmed: Boolean(portion.isConfirmed),
        })),
      })),
    };
  }

  /**
   * 盘点范围：所有原料都参与（2026-11-11 起全部原料记库存，期初盘点必须是全量）。
   * 排序按上次盘点时间，从未盘过的排前面，其次按类型/名称。
   */
  private async loadStocktakeScope() {
    const [ingredients, counted] = await Promise.all([
      this.prisma.ingredient.findMany({
        select: {
          id: true,
          name: true,
          type: true,
          baseUnit: true,
          unitDisplayLabel: true,
        },
      }),
      this.prisma.inventoryStocktakeLine.groupBy({
        by: ['ingredientId'],
        where: { countedAt: { not: null } },
        _min: { countedAt: true },
      }),
    ]);

    const lastCounted = new Map(
      counted.map((row) => [
        row.ingredientId,
        row._min?.countedAt
          ? new Date(row._min.countedAt as any).getTime()
          : Number.POSITIVE_INFINITY,
      ]),
    );

    const typeRank: Record<string, number> = {
      FOOD: 0,
      SUPPLEMENT: 1,
      PACKAGING: 2,
    };

    return ingredients.sort((left, right) => {
      const leftCounted =
        lastCounted.get(left.id) ?? Number.POSITIVE_INFINITY;
      const rightCounted =
        lastCounted.get(right.id) ?? Number.POSITIVE_INFINITY;
      if (leftCounted !== rightCounted) {
        return leftCounted - rightCounted;
      }
      const rankDiff =
        (typeRank[left.type] ?? 9) - (typeRank[right.type] ?? 9);
      if (rankDiff !== 0) return rankDiff;
      return left.name.localeCompare(right.name, 'zh-CN');
    });
  }

  async listStocktakes(limit = 20): Promise<InventoryStocktakeDto[]> {
    const stocktakes = await this.prisma.inventoryStocktake.findMany({
      orderBy: {
        createdAt: 'desc',
      },
      take: this.normalizeLimit(limit, 1, 50),
      include: {
        lines: {
          orderBy: {
            ingredientId: 'asc',
          },
          include: {
            ingredient: {
              select: {
                id: true,
                name: true,
                type: true,
                baseUnit: true,
                unitDisplayLabel: true,
                productModel: true,
                purchaseChannel: true,
                procurementEnabled: true,
                inventoryTracked: true,
                consumptionFactor: true,
                calibrationCount: true,
                netOrderingEnabled: true,
                supplementRetailEnabled: true,
                purchaseUnit: true,
                purchaseToBaseRatio: true,
                currentPricePerPurchaseUnit: true,
                physicalForm: true,
                shelfLifeMonths: true,
                storageCondition: true,
                properties: true,
                equivalenceGroupId: true,
                equivalenceGroup: {
                  select: { name: true },
                },
              },
            },
          },
        },
      },
    });

    const enriched = await this.attachProcurementSkuNamesToStocktakes(stocktakes);
    return enriched.map((stocktake) => this.mapStocktake(stocktake));
  }

  /** 员工端列表：草稿带实时当前库存，提交后可见差异。 */
  async listStocktakesForStaff(limit = 20): Promise<any[]> {
    const rows = await this.listStocktakes(limit);
    return Promise.all(
      rows.map((row) =>
        row.status === 'DRAFT' ? this.toDraftStocktakeDto(row) : row,
      ),
    );
  }

  private async getStocktakeById(id: string): Promise<InventoryStocktakeDto> {
    const stocktake = await this.prisma.inventoryStocktake.findUnique({
      where: {
        id,
      },
      include: {
        lines: {
          orderBy: {
            ingredientId: 'asc',
          },
          include: {
            ingredient: {
              select: {
                id: true,
                name: true,
                type: true,
                baseUnit: true,
                unitDisplayLabel: true,
                brand: true,
                productModel: true,
                purchaseChannel: true,
                procurementEnabled: true,
                inventoryTracked: true,
                consumptionFactor: true,
                calibrationCount: true,
                netOrderingEnabled: true,
                supplementRetailEnabled: true,
                purchaseUnit: true,
                purchaseToBaseRatio: true,
                currentPricePerPurchaseUnit: true,
                physicalForm: true,
                shelfLifeMonths: true,
                storageCondition: true,
                properties: true,
                equivalenceGroupId: true,
                equivalenceGroup: {
                  select: { name: true },
                },
              },
            },
            portions: {
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });

    if (!stocktake) {
      throw new NotFoundException(`Stocktake not found: ${id}`);
    }

    const [enriched] = await this.attachProcurementSkuNamesToStocktakes([
      stocktake,
    ]);
    return this.mapStocktake(enriched);
  }

  private mapStocktake(stocktake: any): InventoryStocktakeDto {
    const lines: InventoryStocktakeLineDto[] = stocktake.lines.map((line: any) => ({
      id: line.id,
      ingredientId: line.ingredientId,
      procurementSkuId: line.procurementSkuId ?? null,
      procurementSkuName: line.procurementSkuName ?? null,
      ingredientName: line.ingredient?.name ?? line.ingredientId,
      ingredientType: line.ingredient?.type ?? null,
      stockUnitLabel: this.resolveStockUnitLabel(line.ingredient),
      brand: line.ingredient?.brand ?? null,
      productModel: line.ingredient?.productModel ?? null,
      purchaseChannel: line.ingredient?.purchaseChannel ?? null,
      procurementEnabled: Boolean(line.ingredient?.procurementEnabled),
      inventoryTracked: line.ingredient?.inventoryTracked !== false,
      supplementRetailEnabled: Boolean(
        line.ingredient?.supplementRetailEnabled,
      ),
      retailReadyStatus: this.resolveRetailReadyStatus(line.ingredient),
      hasPurchaseSpec:
        line.ingredient?.type !== 'SUPPLEMENT' ||
        (Boolean(String(line.ingredient?.purchaseUnit ?? '').trim()) &&
          Number(line.ingredient?.purchaseToBaseRatio) > 0),
      equivalenceGroupId: line.ingredient?.equivalenceGroupId ?? null,
      equivalenceGroupName: line.ingredient?.equivalenceGroup?.name ?? null,
      periodRecipeUsageG:
        line.periodRecipeUsageG !== undefined && line.periodRecipeUsageG !== null
          ? Number(line.periodRecipeUsageG)
          : null,
      periodDeductedG:
        line.periodDeductedG !== undefined && line.periodDeductedG !== null
          ? Number(line.periodDeductedG)
          : null,
      periodActualUsageG:
        line.periodActualUsageG !== undefined && line.periodActualUsageG !== null
          ? Number(line.periodActualUsageG)
          : null,
      previousConsumptionFactor:
        line.previousConsumptionFactor !== undefined &&
        line.previousConsumptionFactor !== null
          ? Number(line.previousConsumptionFactor)
          : null,
      observedConsumptionFactor:
        line.observedConsumptionFactor !== undefined &&
        line.observedConsumptionFactor !== null
          ? Number(line.observedConsumptionFactor)
          : null,
      suggestedConsumptionFactor:
        line.suggestedConsumptionFactor !== undefined &&
        line.suggestedConsumptionFactor !== null
          ? Number(line.suggestedConsumptionFactor)
          : null,
      appliedConsumptionFactor:
        line.appliedConsumptionFactor !== undefined &&
        line.appliedConsumptionFactor !== null
          ? Number(line.appliedConsumptionFactor)
          : null,
      factorChangeStatus: (line.factorChangeStatus ?? null) as FactorChangeStatus | null,
      factorChangeNote: line.factorChangeNote ?? null,
      currentConsumptionFactor:
        line.ingredient?.consumptionFactor !== undefined &&
        line.ingredient?.consumptionFactor !== null
          ? Number(line.ingredient.consumptionFactor)
          : 1,
      calibrationCount: Number(line.ingredient?.calibrationCount ?? 0),
      netOrderingEnabled: Boolean(line.ingredient?.netOrderingEnabled),
      expectedQuantityG: line.expectedQuantityG,
      countedQuantityG: line.countedQuantityG ?? null,
      deltaG: line.deltaG ?? null,
      isCounted:
        line.countedQuantityG !== null &&
        line.countedQuantityG !== undefined,
      countedAt: line.countedAt?.toISOString() ?? null,
      confirmedAt: line.confirmedAt?.toISOString() ?? null,
      isConfirmed: Boolean(line.confirmedAt),
      withinTolerance:
        line.countedQuantityG === null ||
        line.countedQuantityG === undefined
          ? null
          : isWithinTolerance(
              Number(line.deltaG ?? 0),
              Number(line.expectedQuantityG ?? 0),
              line.ingredient?.baseUnit ?? 'G',
            ),
      portions: (line.portions || []).map((portion: any) => ({
        id: portion.id,
        lineId: line.id,
        procurementSkuId: portion.procurementSkuId ?? null,
        procurementSkuName: portion.procurementSkuName ?? null,
        brand: portion.brand ?? null,
        purchaseChannel: portion.purchaseChannel ?? null,
        locationLabel: portion.locationLabel ?? null,
        countedQuantityG: portion.countedQuantityG ?? null,
        isCounted:
          portion.countedQuantityG !== null &&
          portion.countedQuantityG !== undefined,
        confirmedAt: portion.confirmedAt?.toISOString() ?? null,
        isConfirmed: Boolean(portion.confirmedAt),
      })),
    }));

    return {
      id: stocktake.id,
      type: (stocktake.type ?? 'ROUTINE') as 'OPENING' | 'ROUTINE',
      status: stocktake.status as InventoryStocktakeStatus,
      note: stocktake.note ?? null,
      createdBy: stocktake.createdBy ?? null,
      createdAt: stocktake.createdAt.toISOString(),
      appliedAt: stocktake.appliedAt?.toISOString() ?? null,
      submittedAt: stocktake.submittedAt?.toISOString() ?? null,
      reviewedBy: stocktake.reviewedBy ?? null,
      reviewedAt: stocktake.reviewedAt?.toISOString() ?? null,
      reviewNote: stocktake.reviewNote ?? null,
      lineCount: lines.length,
      varianceCount: lines.filter(
        (line) => line.isCounted && Math.abs(line.deltaG ?? 0) > 0.0001,
      ).length,
      totalAbsDeltaG: lines.reduce(
        (sum, line) => sum + Math.abs(line.deltaG ?? 0),
        0,
      ),
      pendingFactorConfirmCount: lines.filter(
        (line) => line.factorChangeStatus === 'PENDING_CONFIRM',
      ).length,
      autoCalibratedCount: lines.filter(
        (line) =>
          line.factorChangeStatus === 'AUTO_APPLIED' ||
          line.factorChangeStatus === 'CONFIRMED',
      ).length,
      lines,
    };
  }

  /**
   * 管理员在盘点页快捷切换原料「用于采购/生产」状态。
   * 含三道保护：
   *  1. 开启补剂时校验等价组最多 2 个同时用于生产；
   *  2. 关闭补剂时检查是否是某些食谱唯一可用的生产补剂（返回确认项）；
   *  3. 关闭任意原料时检查是否仍有非零库存余额（盲盘安全：只返回布尔值，不返回具体数量）。
   */
  async toggleIngredientProcurementEnabled(
    ingredientId: string,
    params: { enabled: boolean; confirmForce?: boolean },
  ): Promise<{
    updated: boolean;
    requiresConfirmation?: boolean;
    ingredientId: string;
    procurementEnabled: boolean;
    supplementRetailEnabled: boolean;
    missingPurchaseSpec?: boolean;
    hasStockBalance?: boolean;
    affectedRecipeCount?: number;
    affectedRecipeNames?: string[];
  }> {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        type: true,
        procurementEnabled: true,
        supplementRetailEnabled: true,
        purchaseUnit: true,
        purchaseToBaseRatio: true,
        equivalenceGroupId: true,
        equivalenceGroup: { select: { id: true, name: true } },
      },
    });
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${ingredientId}`);
    }

    if (params.enabled) {
      if (
        ingredient.type === 'SUPPLEMENT' &&
        ingredient.equivalenceGroupId &&
        !ingredient.procurementEnabled
      ) {
        const peers = await this.prisma.ingredient.findMany({
          where: {
            equivalenceGroupId: ingredient.equivalenceGroupId,
            id: { not: ingredient.id },
            procurementEnabled: true,
          },
          select: { name: true },
        });
        if (peers.length >= 2) {
          const groupLabel = ingredient.equivalenceGroup?.name
            ? `（${ingredient.equivalenceGroup.name}）`
            : '';
          throw new BadRequestException(
            `同一等价组${groupLabel}最多允许 2 个产品同时用于生产，请先关闭不用的一个：${peers
              .map((peer) => peer.name)
              .join('、')}`,
          );
        }
      }

      await this.prisma.ingredient.update({
        where: { id: ingredient.id },
        data: { procurementEnabled: true },
      });

      const missingPurchaseSpec =
        ingredient.type === 'SUPPLEMENT' &&
        (!String(ingredient.purchaseUnit ?? '').trim() ||
          !(Number(ingredient.purchaseToBaseRatio) > 0));

      return {
        updated: true,
        requiresConfirmation: false,
        ingredientId: ingredient.id,
        procurementEnabled: true,
        supplementRetailEnabled: Boolean(ingredient.supplementRetailEnabled),
        missingPurchaseSpec,
      };
    }

    let affectedRecipeCount = 0;
    let affectedRecipeNames: string[] = [];

    if (ingredient.type === 'SUPPLEMENT' && ingredient.procurementEnabled) {
      // 按生产实际用的「主补剂 + 可替代补剂」清单逐个食谱检查（包括作为替代品被引用的情况），
      // 不再用「同等价组有其它成员开着」的近似判断。
      const items = await this.prisma.recipeItem.findMany({
        where: {
          recipe: { status: { in: ['PUBLIC', 'PRIVATE_CUSTOM'] as any } },
          OR: [
            { ingredientId: ingredient.id },
            {
              supplementAlternatives: {
                some: {
                  alternativeIngredientId: ingredient.id,
                  isActive: true,
                },
              },
            },
          ],
        },
        select: {
          recipe: { select: { recipeId: true, name: true } },
          ingredient: {
            select: { id: true, procurementEnabled: true },
          },
          supplementAlternatives: {
            where: { isActive: true },
            select: {
              alternativeIngredient: {
                select: { id: true, procurementEnabled: true },
              },
            },
          },
        },
      });

      const affectedByRecipeId = new Map<string, string>();
      for (const item of items) {
        const primaryStillEnabled =
          item.ingredient?.id !== ingredient.id &&
          item.ingredient?.procurementEnabled === true;
        const alternativeStillEnabled = (
          item.supplementAlternatives || []
        ).some(
          (alt) =>
            alt.alternativeIngredient?.id !== ingredient.id &&
            alt.alternativeIngredient?.procurementEnabled === true,
        );
        if (
          !primaryStillEnabled &&
          !alternativeStillEnabled &&
          item.recipe?.recipeId
        ) {
          affectedByRecipeId.set(item.recipe.recipeId, item.recipe.name);
        }
      }
      affectedRecipeCount = affectedByRecipeId.size;
      affectedRecipeNames = Array.from(affectedByRecipeId.values()).slice(
        0,
        3,
      );
    }

    const balanceAgg = await this.prisma.inventoryLedgerEntry.aggregate({
      where: { ingredientId: ingredient.id },
      _sum: { deltaG: true },
    });
    const hasStockBalance = Math.abs(Number(balanceAgg._sum?.deltaG ?? 0)) > 0.001;

    if ((affectedRecipeCount > 0 || hasStockBalance) && !params.confirmForce) {
      return {
        updated: false,
        requiresConfirmation: true,
        ingredientId: ingredient.id,
        procurementEnabled: Boolean(ingredient.procurementEnabled),
        supplementRetailEnabled: Boolean(ingredient.supplementRetailEnabled),
        hasStockBalance,
        affectedRecipeCount,
        affectedRecipeNames,
      };
    }

    await this.prisma.ingredient.update({
      where: { id: ingredient.id },
      data: { procurementEnabled: false },
    });

    return {
      updated: true,
      requiresConfirmation: false,
      ingredientId: ingredient.id,
      procurementEnabled: false,
      supplementRetailEnabled: Boolean(ingredient.supplementRetailEnabled),
      missingPurchaseSpec: false,
      hasStockBalance,
      affectedRecipeCount,
      affectedRecipeNames,
    };
  }

  private resolveRetailReadyStatus(
    ingredient: any,
  ): 'ON' | 'READY' | 'MISSING_FIELDS' | 'UNSUPPORTED' | null {
    if (!ingredient || ingredient.type !== 'SUPPLEMENT') {
      return null;
    }
    if (ingredient.supplementRetailEnabled) {
      return 'ON';
    }
    const { displayUnit, propertiesDisplayUnit } =
      resolveSupplementDisplayUnit(ingredient);
    const physicalForm =
      ingredient.physicalForm === 'POWDER' ||
      ingredient.physicalForm === 'TABLET' ||
      ingredient.physicalForm === 'CAPSULE' ||
      ingredient.physicalForm === 'LIQUID'
        ? (ingredient.physicalForm as SupplementIssuePhysicalForm)
        : null;
    const issues = evaluateSupplementIssues({
      price: Number(ingredient.currentPricePerPurchaseUnit || 0),
      purchaseToBaseRatio: Number(ingredient.purchaseToBaseRatio || 0),
      physicalForm,
      baseUnit: ingredient.baseUnit || 'G',
      unitDisplayLabel: ingredient.unitDisplayLabel ?? null,
      displayUnit,
      propertiesDisplayUnit,
      shelfLifeMonths: ingredient.shelfLifeMonths ?? null,
      storageCondition: ingredient.storageCondition ?? null,
      sameNameCount: 1,
      equivalenceGroup: null,
      concentration: null,
    });
    const errors = issues.filter((issue) => issue.level === 'ERROR');
    if (
      errors.some(
        (issue) =>
          issue.code === 'LIQUID_UNSUPPORTED' ||
          issue.code === 'UNIT_INCOMPATIBLE',
      )
    ) {
      return 'UNSUPPORTED';
    }
    if (errors.length > 0) {
      return 'MISSING_FIELDS';
    }
    return 'READY';
  }

  /**
   * 管理员在盘点页快捷切换补剂「商城在售」状态。
   * 含三道保护：
   *  1. 仅支持补剂类原料；
   *  2. 开启时复用补剂商城体检规则：液体或单位不兼容直接阻断；缺进货价/形态/保质期则返回 missingFields 与参考建议，支持弹窗补齐后一次落库上架；
   *  3. 关闭时统一先返回二次确认信息（含是否同类最后一款在售补剂、以及盲盘安全的库存余额布尔值），确认后再下架。
   */
  async toggleIngredientRetailEnabled(
    ingredientId: string,
    params: {
      enabled: boolean;
      confirmForce?: boolean;
      pricePerPurchaseUnit?: number;
      physicalForm?: 'POWDER' | 'TABLET' | 'CAPSULE';
      shelfLifeMonths?: number;
    },
  ): Promise<{
    updated: boolean;
    requiresConfirmation?: boolean;
    requiresMissingFields?: boolean;
    ingredientId: string;
    procurementEnabled: boolean;
    supplementRetailEnabled: boolean;
    retailReadyStatus: 'ON' | 'READY' | 'MISSING_FIELDS' | 'UNSUPPORTED';
    hasStockBalance?: boolean;
    isLastRetailInGroup?: boolean;
    equivalenceGroupName?: string | null;
    missingFields?: {
      pricePerPurchaseUnit: boolean;
      physicalForm: boolean;
      shelfLifeMonths: boolean;
    };
    suggestions?: {
      purchaseUnit: string;
      physicalForm: 'POWDER' | 'TABLET' | 'CAPSULE' | null;
      shelfLifeMonths: number | null;
    };
    blockingMessages?: string[];
  }> {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        type: true,
        brand: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseUnit: true,
        purchaseToBaseRatio: true,
        currentPricePerPurchaseUnit: true,
        physicalForm: true,
        isOilBased: true,
        procurementEnabled: true,
        supplementRetailEnabled: true,
        shelfLifeMonths: true,
        storageCondition: true,
        properties: true,
        equivalenceGroupId: true,
        equivalenceGroup: { select: { id: true, name: true } },
      },
    });
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${ingredientId}`);
    }
    if (ingredient.type !== 'SUPPLEMENT') {
      throw new BadRequestException('只有补剂类原料支持切换商城在售状态');
    }

    if (params.enabled) {
      const { displayUnit, propertiesDisplayUnit } =
        resolveSupplementDisplayUnit(ingredient);
      const effectivePrice =
        params.pricePerPurchaseUnit !== undefined
          ? Number(params.pricePerPurchaseUnit)
          : Number(ingredient.currentPricePerPurchaseUnit || 0);
      const rawExistingForm =
        ingredient.physicalForm === 'POWDER' ||
        ingredient.physicalForm === 'TABLET' ||
        ingredient.physicalForm === 'CAPSULE' ||
        ingredient.physicalForm === 'LIQUID'
          ? (ingredient.physicalForm as SupplementIssuePhysicalForm)
          : null;
      const effectiveForm: SupplementIssuePhysicalForm | null =
        params.physicalForm !== undefined ? params.physicalForm : rawExistingForm;
      const effectiveShelfLife =
        params.shelfLifeMonths !== undefined
          ? Number(params.shelfLifeMonths)
          : ingredient.shelfLifeMonths ?? null;

      if (
        params.pricePerPurchaseUnit !== undefined &&
        (!Number.isFinite(effectivePrice) || effectivePrice <= 0)
      ) {
        throw new BadRequestException('进货价必须大于 0');
      }
      if (
        params.shelfLifeMonths !== undefined &&
        (!Number.isInteger(effectiveShelfLife) || (effectiveShelfLife ?? 0) <= 0)
      ) {
        throw new BadRequestException('原厂保质期（月）必须为正整数');
      }

      const issues = evaluateSupplementIssues({
        price: effectivePrice,
        purchaseToBaseRatio: Number(ingredient.purchaseToBaseRatio || 0),
        physicalForm: effectiveForm,
        baseUnit: ingredient.baseUnit || 'G',
        unitDisplayLabel: ingredient.unitDisplayLabel ?? null,
        displayUnit,
        propertiesDisplayUnit,
        shelfLifeMonths: effectiveShelfLife,
        storageCondition:
          ingredient.storageCondition || DEFAULT_SUPPLEMENT_STORAGE_CONDITION,
        sameNameCount: 1,
        equivalenceGroup: null,
        concentration: null,
      });

      const errors = issues.filter((issue) => issue.level === 'ERROR');
      const nonFillable = errors.filter(
        (issue) =>
          issue.code === 'LIQUID_UNSUPPORTED' ||
          issue.code === 'UNIT_INCOMPATIBLE',
      );
      if (nonFillable.length > 0) {
        throw new BadRequestException(
          nonFillable.map((issue) => issue.message).join('；'),
        );
      }

      if (errors.length > 0) {
        const errorCodes = new Set(errors.map((issue) => issue.code));
        const rawSuggestedForm = suggestSupplementPhysicalForm(
          ingredient.baseUnit || 'G',
          ingredient.unitDisplayLabel ?? null,
          displayUnit,
        );
        const suggestedForm =
          rawSuggestedForm === 'POWDER' ||
          rawSuggestedForm === 'TABLET' ||
          rawSuggestedForm === 'CAPSULE'
            ? rawSuggestedForm
            : null;
        return {
          updated: false,
          requiresConfirmation: false,
          requiresMissingFields: true,
          ingredientId: ingredient.id,
          procurementEnabled: Boolean(ingredient.procurementEnabled),
          supplementRetailEnabled: Boolean(ingredient.supplementRetailEnabled),
          retailReadyStatus: 'MISSING_FIELDS',
          missingFields: {
            pricePerPurchaseUnit: errorCodes.has('NO_PRICE'),
            physicalForm: errorCodes.has('FORM_MISSING'),
            shelfLifeMonths: errorCodes.has('SHELF_LIFE_MISSING'),
          },
          suggestions: {
            purchaseUnit: (ingredient.purchaseUnit || '').trim() || '瓶',
            physicalForm: suggestedForm,
            shelfLifeMonths: suggestSupplementShelfLifeMonths(
              ingredient.brand ?? null,
            ),
          },
          blockingMessages: errors.map((issue) => issue.message),
        };
      }

      const updateData: Record<string, any> = {
        supplementRetailEnabled: true,
      };
      if (params.pricePerPurchaseUnit !== undefined) {
        updateData.currentPricePerPurchaseUnit = new Prisma.Decimal(
          effectivePrice,
        );
      }
      if (params.physicalForm !== undefined) {
        updateData.physicalForm = params.physicalForm;
      }
      if (params.shelfLifeMonths !== undefined) {
        updateData.shelfLifeMonths = effectiveShelfLife;
      }
      if (!ingredient.storageCondition) {
        updateData.storageCondition = DEFAULT_SUPPLEMENT_STORAGE_CONDITION;
      }
      if (!ingredient.isOilBased && suggestSupplementOilBased(ingredient.name)) {
        updateData.isOilBased = true;
      }

      await this.prisma.ingredient.update({
        where: { id: ingredient.id },
        data: updateData,
      });

      return {
        updated: true,
        requiresConfirmation: false,
        requiresMissingFields: false,
        ingredientId: ingredient.id,
        procurementEnabled: Boolean(ingredient.procurementEnabled),
        supplementRetailEnabled: true,
        retailReadyStatus: 'ON',
      };
    }

    let isLastRetailInGroup = false;
    const equivalenceGroupName = ingredient.equivalenceGroup?.name ?? null;
    if (ingredient.supplementRetailEnabled && ingredient.equivalenceGroupId) {
      const otherRetailCount = await this.prisma.ingredient.count({
        where: {
          equivalenceGroupId: ingredient.equivalenceGroupId,
          id: { not: ingredient.id },
          supplementRetailEnabled: true,
        },
      });
      isLastRetailInGroup = otherRetailCount === 0;
    }

    const balanceAgg = await this.prisma.inventoryLedgerEntry.aggregate({
      where: { ingredientId: ingredient.id },
      _sum: { deltaG: true },
    });
    const hasStockBalance = Math.abs(Number(balanceAgg._sum?.deltaG ?? 0)) > 0.001;

    if (!params.confirmForce) {
      return {
        updated: false,
        requiresConfirmation: true,
        requiresMissingFields: false,
        ingredientId: ingredient.id,
        procurementEnabled: Boolean(ingredient.procurementEnabled),
        supplementRetailEnabled: Boolean(ingredient.supplementRetailEnabled),
        retailReadyStatus: ingredient.supplementRetailEnabled ? 'ON' : 'READY',
        hasStockBalance,
        isLastRetailInGroup,
        equivalenceGroupName,
      };
    }

    await this.prisma.ingredient.update({
      where: { id: ingredient.id },
      data: { supplementRetailEnabled: false },
    });

    const nextReadyStatus =
      this.resolveRetailReadyStatus({
        ...ingredient,
        supplementRetailEnabled: false,
      }) ?? 'READY';

    return {
      updated: true,
      requiresConfirmation: false,
      requiresMissingFields: false,
      ingredientId: ingredient.id,
      procurementEnabled: Boolean(ingredient.procurementEnabled),
      supplementRetailEnabled: false,
      retailReadyStatus: nextReadyStatus,
      hasStockBalance,
      isLastRetailInGroup,
      equivalenceGroupName,
    };
  }

  /**
   * 获取盘点页原料打印标签所需的最小信息（盲盘安全：不读取库存余额）。
   * 仅支持补剂（名称 + 类型 + 品牌 + 规格 + 到期日）和食材（仅名称）；包材不支持打印。
   */
  async getIngredientLabelPayload(
    ingredientId: string,
    expiryDate?: string,
  ): Promise<{
    ingredientId: string;
    ingredientName: string;
    ingredientType: 'SUPPLEMENT' | 'FOOD';
    brand: string | null;
    physicalForm: 'POWDER' | 'TABLET' | 'CAPSULE' | 'LIQUID' | null;
    specText: string | null;
    expiryDate: string | null;
  }> {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        type: true,
        brand: true,
        productModel: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseUnit: true,
        physicalForm: true,
        properties: true,
      },
    });
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${ingredientId}`);
    }
    if (ingredient.type !== 'SUPPLEMENT' && ingredient.type !== 'FOOD') {
      throw new BadRequestException('包材暂不支持打印标签');
    }

    if (ingredient.type === 'FOOD') {
      return {
        ingredientId: ingredient.id,
        ingredientName: ingredient.name,
        ingredientType: 'FOOD',
        brand: null,
        physicalForm: null,
        specText: null,
        expiryDate: null,
      };
    }

    const { displayUnit } = resolveSupplementDisplayUnit(ingredient);
    const rawForm =
      ingredient.physicalForm === 'POWDER' ||
      ingredient.physicalForm === 'TABLET' ||
      ingredient.physicalForm === 'CAPSULE' ||
      ingredient.physicalForm === 'LIQUID'
        ? (ingredient.physicalForm as 'POWDER' | 'TABLET' | 'CAPSULE' | 'LIQUID')
        : suggestSupplementPhysicalForm(
            ingredient.baseUnit || 'G',
            ingredient.unitDisplayLabel ?? null,
            displayUnit,
          );

    const brand = (ingredient.brand || '').trim() || null;
    const specText = (ingredient.productModel || '').trim() || null;
    const cleanedExpiry = (expiryDate || '').trim().slice(0, 30) || null;

    return {
      ingredientId: ingredient.id,
      ingredientName: ingredient.name,
      ingredientType: 'SUPPLEMENT',
      brand,
      physicalForm: rawForm ?? null,
      specText,
      expiryDate: cleanedExpiry,
    };
  }

  /**
   * 管理员在盘点页快捷切换原料「需入库 / 无需入库」状态。
   * 切换为「无需入库」时：
   *  1. 若账面仍有残留库存，自动写入手工调平记录并清零余额；
   *  2. 若有进行中的盘点草稿，清空该原料在草稿中已填的实盘数字，防止误提交入账；
   *  3. 后续采购入库、生产完工扣料、日采库存抵扣均自动跳过该原料。
   */
  async toggleIngredientInventoryTracked(
    ingredientId: string,
    params: { tracked: boolean },
    operatorId?: string | null,
  ): Promise<{
    updated: boolean;
    ingredientId: string;
    inventoryTracked: boolean;
    clearedStockG: number;
    stockUnitLabel: string;
  }> {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        type: true,
        baseUnit: true,
        unitDisplayLabel: true,
        inventoryTracked: true,
      },
    });
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${ingredientId}`);
    }

    const tracked = Boolean(params.tracked);
    let clearedStockG = 0;
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.ingredient.update({
        where: { id: ingredient.id },
        data: tracked
          ? { inventoryTracked: true }
          : {
              inventoryTracked: false,
              safetyStock: null,
              reorderPoint: null,
              targetStock: null,
            },
      });

      if (!tracked) {
        clearedStockG = await this.clearNonStockedResidualInTx(
          tx,
          ingredient.id,
          operatorId,
          now,
        );
      }
    });

    return {
      updated: true,
      ingredientId: ingredient.id,
      inventoryTracked: tracked,
      clearedStockG,
      stockUnitLabel: this.resolveStockUnitLabel(ingredient),
    };
  }

  /**
   * 管理员在库存首页快捷编辑原料安全库存（允许填 0；无需入库的原料不可设置）。
   */
  async updateIngredientSafetyStock(
    ingredientId: string,
    params: { safetyStock: number },
  ): Promise<{
    updated: boolean;
    ingredientId: string;
    safetyStock: number;
    stockUnitLabel: string;
  }> {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        type: true,
        baseUnit: true,
        unitDisplayLabel: true,
        inventoryTracked: true,
      },
    });
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${ingredientId}`);
    }
    if (ingredient.inventoryTracked === false) {
      throw new BadRequestException(
        '该原料当前为无需入库，请先改为需要入库后再设置安全库存',
      );
    }

    const numeric = Number(params.safetyStock);
    if (!Number.isFinite(numeric) || numeric < 0) {
      throw new BadRequestException('安全库存必须为大于或等于 0 的数字');
    }
    const normalized = this.roundNumber(numeric, 3);

    await this.prisma.ingredient.update({
      where: { id: ingredient.id },
      data: {
        safetyStock: normalized,
        reorderPoint: null,
        targetStock: null,
      },
    });

    return {
      updated: true,
      ingredientId: ingredient.id,
      safetyStock: normalized,
      stockUnitLabel: this.resolveStockUnitLabel(ingredient),
    };
  }

  /**
   * 在外部已有事务内执行「标记无需入库」的连带清理：
   *  1. 若账面仍有残留库存，写入手工调平记录并清零余额；
   *  2. 若有进行中的盘点草稿，清空该原料已录的实盘数与明细数。
   * 供盘点页快捷开关与后台标准原料表单保存共用，保证更新与清零同事务原子提交。
   */
  async clearNonStockedResidualInTx(
    tx: any,
    ingredientId: string,
    operatorId?: string | null,
    now: Date = new Date(),
  ): Promise<number> {
    let clearedStockG = 0;

    const balanceAgg = await tx.inventoryLedgerEntry.aggregate({
      where: { ingredientId },
      _sum: { deltaG: true },
    });
    const currentBalance = this.roundNumber(
      Number(balanceAgg._sum?.deltaG ?? 0),
      3,
    );
    if (Math.abs(currentBalance) > 0.0001) {
      const deltaG = this.roundNumber(-currentBalance, 3);
      const adjustmentId = randomUUID();
      await tx.inventoryAdjustment.create({
        data: {
          id: adjustmentId,
          ingredientId,
          procurementSkuId: null,
          adjustmentMode: InventoryAdjustmentMode.SET as any,
          quantityBeforeG: currentBalance,
          quantityAfterG: 0,
          deltaG,
          reason: '标记无需入库，自动清零残留库存',
          note: '当日采买用不完即弃，切换为无需入库时自动清零',
          category: InventoryAdjustmentCategory.OTHER as any,
          reviewStatus: InventoryAdjustmentReviewStatus.NONE as any,
          costAmount: null,
          createdBy: operatorId ?? null,
          createdAt: now,
        },
      });
      await tx.inventoryLedgerEntry.create({
        data: {
          id: randomUUID(),
          ingredientId,
          procurementSkuId: null,
          deltaG,
          sourceType: InventorySourceType.MANUAL_ADJUSTMENT as any,
          sourceId: adjustmentId,
          createdAt: now,
        },
      });
      clearedStockG = currentBalance;
    }

    // 清空进行中草稿里该原料已录的实盘数，避免误提交产生盘点流水
    if (typeof tx.inventoryStocktakeLine?.findMany === 'function') {
      const draftLines = await tx.inventoryStocktakeLine.findMany({
        where: {
          ingredientId,
          stocktake: { status: 'DRAFT' as any },
        },
        select: { id: true },
      });
      const draftLineIds = draftLines.map((row: any) => row.id);
      if (draftLineIds.length > 0) {
        if (typeof tx.inventoryStocktakePortion?.updateMany === 'function') {
          await tx.inventoryStocktakePortion.updateMany({
            where: { lineId: { in: draftLineIds } },
            data: {
              countedQuantityG: null,
              countedAt: null,
              confirmedAt: null,
            },
          });
        }
        if (typeof tx.inventoryStocktakeLine?.updateMany === 'function') {
          await tx.inventoryStocktakeLine.updateMany({
            where: { id: { in: draftLineIds } },
            data: {
              countedQuantityG: null,
              deltaG: null,
              countedAt: null,
              confirmedAt: null,
            },
          });
        }
      }
    }

    return clearedStockG;
  }

  /**
   * 兼容已打开的旧盘点草稿：把食材行上按采购渠道拆出的多个明细点合并为原料级明细点，
   * 保留所有已录入实盘数（零数据丢失），删掉未录入的多余渠道空行。
   */
  private async normalizeFoodDraftPortions(stocktakeId: string): Promise<void> {
    if (
      typeof this.prisma?.inventoryStocktakeLine?.findMany !== 'function' ||
      typeof this.prisma?.$transaction !== 'function'
    ) {
      return;
    }

    const legacyLines = await this.prisma.inventoryStocktakeLine.findMany({
      where: {
        stocktakeId,
        ingredient: { type: 'FOOD' as any },
        portions: { some: { procurementSkuId: { not: null } } },
      },
      select: {
        id: true,
        portions: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            procurementSkuId: true,
            countedQuantityG: true,
          },
        },
      },
    });
    if (legacyLines.length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      for (const line of legacyLines) {
        const portions = line.portions || [];
        if (portions.length === 0) continue;
        const counted = portions.filter(
          (p) => p.countedQuantityG !== null && p.countedQuantityG !== undefined,
        );
        const keepIds = new Set<string>(
          counted.length > 0 ? counted.map((p) => p.id) : [portions[0].id],
        );
        const removeIds = portions
          .filter((p) => !keepIds.has(p.id))
          .map((p) => p.id);
        const clearSkuIds = portions
          .filter((p) => keepIds.has(p.id) && p.procurementSkuId !== null)
          .map((p) => p.id);

        if (clearSkuIds.length > 0) {
          await tx.inventoryStocktakePortion.updateMany({
            where: { id: { in: clearSkuIds } },
            data: { procurementSkuId: null },
          });
        }
        if (removeIds.length > 0) {
          await tx.inventoryStocktakePortion.deleteMany({
            where: { id: { in: removeIds } },
          });
        }
      }
    });
  }

  private async loadUntrackedIngredientIds(
    ingredientIds: string[],
    client: any = this.prisma,
  ): Promise<Set<string>> {
    const uniqueIds = Array.from(new Set(ingredientIds.filter(Boolean)));
    if (
      uniqueIds.length === 0 ||
      typeof client?.ingredient?.findMany !== 'function'
    ) {
      return new Set();
    }
    const rows = await client.ingredient.findMany({
      where: {
        id: { in: uniqueIds },
        inventoryTracked: false,
      },
      select: { id: true, inventoryTracked: true },
    });
    return new Set(
      (Array.isArray(rows) ? rows : [])
        .filter((row: any) => row && row.inventoryTracked === false)
        .map((row: any) => row.id),
    );
  }

  /** 批量取采购商品名与采购渠道（明细点用）。 */
  private async loadProcurementSkuNames(
    ids: Array<string | null | undefined>,
  ): Promise<
    Map<string, { name: string; channel: string | null; brand: string | null }>
  > {
    const unique = Array.from(new Set(ids.filter(Boolean))) as string[];
    if (unique.length === 0) return new Map();
    const skus = await this.prisma.procurementSku.findMany({
      where: { id: { in: unique } },
      select: {
        id: true,
        name: true,
        brand: true,
        purchaseChannel: true,
      },
    });
    return new Map(
      skus.map((sku) => [
        sku.id,
        {
          name: sku.name,
          channel: sku.purchaseChannel ?? null,
          brand: sku.brand ?? null,
        },
      ]),
    );
  }

  private async attachProcurementSkuNamesToStocktakes(
    stocktakes: any[],
  ): Promise<any[]> {
    const procurementSkuIds = Array.from(
      new Set(
        stocktakes.flatMap((stocktake) =>
          (stocktake.lines || []).flatMap((line: any) =>
            [
              line.procurementSkuId,
              ...(line.portions || []).map(
                (portion: any) => portion.procurementSkuId,
              ),
            ].filter(Boolean),
          ),
        ),
      ),
    );

    if (procurementSkuIds.length === 0) {
      return stocktakes;
    }

    const procurementSkus = await this.prisma.procurementSku.findMany({
      where: {
        id: {
          in: procurementSkuIds,
        },
      },
      select: {
        id: true,
        name: true,
        brand: true,
        purchaseChannel: true,
      },
    });

    const procurementSkuMap = new Map(
      procurementSkus.map((sku) => [sku.id, sku]),
    );

    return stocktakes.map((stocktake) => ({
      ...stocktake,
      lines: (stocktake.lines || []).map((line: any) => ({
        ...line,
        procurementSkuName: line.procurementSkuId
          ? procurementSkuMap.get(line.procurementSkuId)?.name ?? null
          : null,
        portions: (line.portions || []).map((portion: any) => ({
          ...portion,
          procurementSkuName: portion.procurementSkuId
            ? procurementSkuMap.get(portion.procurementSkuId)?.name ?? null
            : null,
          brand: portion.procurementSkuId
            ? procurementSkuMap.get(portion.procurementSkuId)?.brand ??
              line.ingredient?.brand ??
              null
            : line.ingredient?.brand ?? null,
          purchaseChannel: portion.procurementSkuId
            ? procurementSkuMap.get(portion.procurementSkuId)?.purchaseChannel ??
              line.purchaseChannel ??
              null
            : line.purchaseChannel ?? null,
        })),
      })),
    }));
  }

  private async getIngredientMetaMap(
    ingredientIds: string[],
  ): Promise<Map<string, IngredientStockMeta>> {
    if (ingredientIds.length === 0) {
      return new Map();
    }

    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        id: {
          in: ingredientIds,
        },
      },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        unitDisplayLabel: true,
      },
    });

    return new Map(
      ingredients.map((ingredient) => [
        ingredient.id,
        {
          id: ingredient.id,
          name: ingredient.name,
          baseUnit: ingredient.baseUnit,
          unitDisplayLabel: ingredient.unitDisplayLabel,
        },
      ]),
    );
  }

  private async getBalancesByIngredientIds(
    ingredientIds: string[],
  ): Promise<Map<string, number>> {
    if (ingredientIds.length === 0) {
      return new Map();
    }

    const grouped = await this.prisma.inventoryLedgerEntry.groupBy({
      by: ['ingredientId'],
      where: {
        ingredientId: {
          in: ingredientIds,
        },
      },
      _sum: {
        deltaG: true,
      },
    });

    const result = new Map<string, number>();
    for (const ingredientId of ingredientIds) {
      result.set(ingredientId, 0);
    }

    for (const row of grouped) {
      result.set(row.ingredientId, row._sum.deltaG ?? 0);
    }

    return result;
  }

  private normalizeLimit(value?: number, min = 1, max = 200): number {
    const parsed = Number(value ?? 50);
    if (!Number.isFinite(parsed)) {
      return 50;
    }
    return Math.max(min, Math.min(max, Math.floor(parsed)));
  }

  private roundNumber(value: number, decimals: number): number {
    return Number(value.toFixed(decimals));
  }

  private resolveStockUnitLabel(
    ingredient?: IngredientStockMeta | null,
  ): string {
    return (
      ingredient?.unitDisplayLabel || resolveBaseUnitLabel(ingredient?.baseUnit)
    );
  }

  private resolveSourceLabel(sourceType: InventorySourceType): string {
    const labelMap: Record<InventorySourceType, string> = {
      [InventorySourceType.KITCHEN_TASK]: '厨房领用',
      [InventorySourceType.PURCHASE_RECORD]: '采购入库',
      [InventorySourceType.PURCHASE_RECORD_REVERSAL]: '采购撤回',
      [InventorySourceType.OPENING_BALANCE]: '期初结转',
      [InventorySourceType.PACKAGING_CONSUMPTION]: '包材扣减',
      [InventorySourceType.MANUAL_ADJUSTMENT]: '手工调整',
      [InventorySourceType.STOCKTAKE]: '盘点差异',
      [InventorySourceType.PRODUCTION_ALLOCATION_CONSUMPTION]: '生产领用',
      [InventorySourceType.SUPPLEMENT_PACK_CONSUMPTION]: '补剂分装扣减',
      [InventorySourceType.PRODUCTION_SURPLUS]: '生产余量入库',
    };
    return labelMap[sourceType];
  }

  private resolveSourceDescription(
    sourceType: InventorySourceType,
    adjustment: any,
    stocktakeLine: any,
    purchaseRecord?: {
      procurementSkuName?: string | null;
      purchaseChannel?: string | null;
      productModel?: string | null;
    } | null,
  ): string | null {
    if (sourceType === InventorySourceType.MANUAL_ADJUSTMENT && adjustment) {
      return adjustment.note
        ? `${adjustment.reason} / ${adjustment.note}`
        : adjustment.reason;
    }

    if (sourceType === InventorySourceType.STOCKTAKE && stocktakeLine) {
      return stocktakeLine.stocktake?.note || '盘点差异入账';
    }

    if (sourceType === InventorySourceType.PURCHASE_RECORD && purchaseRecord) {
      const parts = [
        purchaseRecord.procurementSkuName,
        purchaseRecord.purchaseChannel,
        purchaseRecord.productModel,
      ].filter(Boolean);

      return parts.length > 0 ? parts.join(' · ') : '采购入库';
    }

    if (sourceType === InventorySourceType.PRODUCTION_ALLOCATION_CONSUMPTION) {
      return '生产完成后消耗已分配库存';
    }

    if (sourceType === InventorySourceType.PRODUCTION_SURPLUS) {
      return '生产完成后可保存余量入库';
    }

    return null;
  }
}
