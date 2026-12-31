/**
 * Production Application Service
 * Phase 8.10: Production & Packaging MVP
 */

import {
  Injectable,
  Inject,
  BadRequestException,
  ForbiddenException,
  Logger,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { ProductionBatchRepository } from '../../domain/production/production.repository';
import type { OrderRepository } from '../../domain/order/order.repository';
import type { OrderStatusHistoryRepository } from '../../domain/order/order-status-history.repository';
import { ProductionBatch, PackagingUnit } from '../../domain/production';
import {
  ProductionBatchStatus,
  PackagingUnitStatus,
} from '../../domain/production/enums';
import { OrderStatus } from '../../domain';
import {
  ORDER_REPOSITORY,
  ORDER_STATUS_HISTORY_REPOSITORY,
} from '../order/order.service';
import { GlobalConfigService } from '../config/global-config.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { assertPurchaseListsCompleted } from './production-gate';
import { DateUtil } from '../../utils/date.util';
import {
  PRODUCTION_COST_SETTLEMENT_SERVICE,
  type ProductionCostSettlementRunner,
} from './production-cost-settlement.tokens';
import { ProductionSupplementResolverService } from './production-supplement-resolver.service';

/**
 * 分锅重量的比较容差（克）。
 *
 * 损耗率是小数（如 1.05），"除回净重再乘损耗率"的往返运算会留下 1e-13 量级的
 * 浮点尾差；厨房秤精度只有 0.1g，用 0.01g 容差吸收尾差，避免把尾差当成
 * "还有订单没装完"，从而多开一口 0g 的空锅。
 */
const WEIGHT_EPSILON_G = 0.01;

export const PRODUCTION_BATCH_REPOSITORY = Symbol('ProductionBatchRepository');

export interface CreateProductionBatchDto {
  productionDate: string; // YYYY-MM-DD format
  orderIds?: string[]; // Optional: specific orders to include; if not provided, includes all PURCHASING unassigned orders for the production date
  /** 管理员强制排产：跳过采购门禁，必须填原因 */
  force?: boolean;
  forceReason?: string;
}

export interface ProductionBatchSummaryDto {
  id: string;
  productionDate: string;
  status: string;
  packagingUnits: Array<{
    recipeSnapshotId: string;
    totalProductionG: number;
    orderItemCount: number;
    sourceOrderItemIds: string[]; // Traceability: contributing OrderItem IDs
  }>;
  totalProductionG: number;
  uniqueRecipeCount: number;
  orderItemCount: number; // Total count across all packagingUnits
}

@Injectable()
export class ProductionService {
  private readonly logger = new Logger(ProductionService.name);

  constructor(
    @Inject(PRODUCTION_BATCH_REPOSITORY)
    private readonly productionRepository: ProductionBatchRepository,
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(ORDER_STATUS_HISTORY_REPOSITORY)
    private readonly statusHistoryRepository: OrderStatusHistoryRepository,
    private readonly globalConfigService: GlobalConfigService,
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(PRODUCTION_COST_SETTLEMENT_SERVICE)
    private readonly productionCostSettlementService?: ProductionCostSettlementRunner,
    @Optional()
    private readonly supplementResolver?: ProductionSupplementResolverService,
  ) {}

  private buildRecipeSourceSignature(recipeSnapshot: any): string {
    const items = Array.isArray(recipeSnapshot?.items)
      ? recipeSnapshot.items
      : [];
    const signature = items
      .map((item: any) => {
        const properties = item?.properties || {};
        return [
          item?.ingredient_id || item?.ingredientId || '',
          properties.procurement_sku_id || '',
          properties.procurement_sku_source_tier || '',
          properties.procurement_sku_source_plan || '',
        ].join(':');
      })
      .sort()
      .join('|');

    return signature || 'no-source-signature';
  }

  private buildProductionGroupKey(params: {
    recipeSnapshotId: string;
    recipeSnapshot: any;
  }): string {
    return [
      params.recipeSnapshotId,
      this.buildRecipeSourceSignature(params.recipeSnapshot),
    ].join('::');
  }

  /**
   * Create production batch from PURCHASING orders
   * Groups OrderItems by recipeSnapshotId and aggregates dailyIntakeG
   */
  async createProductionBatch(
    dto: CreateProductionBatchDto,
    actor?: { userId: string; role: string },
  ): Promise<ProductionBatch> {
    // 使用统一的日期工具解析生产日期（中午12点避免时区问题）
    const productionDate = DateUtil.getStartOfDay(dto.productionDate);
    if (isNaN(productionDate.getTime())) {
      throw new BadRequestException(
        `Invalid production date format: ${dto.productionDate}. Expected YYYY-MM-DD`,
      );
    }

    // 采购门禁：与自动排单共用同一段判断（B3）
    const { start: gateStart, end: gateEnd } = DateUtil.createDateRange(
      dto.productionDate,
    );
    const purchaseLists = await this.prisma.purchaseList.findMany({
      where: {
        targetDate: { gte: gateStart, lte: gateEnd },
        kind: 'ORDER_DEMAND' as any,
        sourceTastingPackPlanId: null,
      },
      select: { id: true, status: true, sourceTastingPackPlanId: true },
    });

    if (dto.force) {
      if (actor?.role !== 'ADMIN') {
        throw new ForbiddenException('只有管理员可以强制排产');
      }
      if (!dto.forceReason?.trim()) {
        throw new BadRequestException('强制排产必须填写原因');
      }
      this.logger.warn(
        `[createProductionBatch] 强制排产 ${dto.productionDate}，原因：${dto.forceReason}，操作人：${actor?.userId ?? 'unknown'}`,
      );
    } else {
      assertPurchaseListsCompleted(purchaseLists, dto.productionDate);
    }

    // Load orders
    let orders;
    if (dto.orderIds && dto.orderIds.length > 0) {
      // Load specific orders
      orders = await Promise.all(
        dto.orderIds.map((id) => this.orderRepository.findById(id)),
      );
      // Filter out nulls
      orders = orders.filter((o): o is NonNullable<typeof o> => o !== null);
    } else {
      // Load orders for the specific production date with PURCHASING status
      // 使用午夜00:00:00创建查询范围（与订单存储格式保持一致）
      const queryStartDate = new Date(`${dto.productionDate}T00:00:00`);
      const queryEndDate = new Date(`${dto.productionDate}T23:59:59.999`);

      const { list: purchasingOrders } =
        await this.orderRepository.findByTargetProductionDateRange({
          status: OrderStatus.PURCHASING,
          startDate: queryStartDate,
          endDate: queryEndDate,
        });

      orders = purchasingOrders;
    }

    if (orders.length === 0) {
      throw new BadRequestException(
        `No PURCHASING orders found for production date ${dto.productionDate}`,
      );
    }

    // Validate all orders are PURCHASING
    const invalidOrders = orders.filter(
      (o) => o.status !== OrderStatus.PURCHASING,
    );
    if (invalidOrders.length > 0) {
      throw new BadRequestException(
        `Cannot include non-PURCHASING orders in production batch. Found: ${invalidOrders.map((o) => `${o.id}:${o.status}`).join(', ')}`,
      );
    }

    // Phase 8.11: Collect only unallocated OrderItems (productionBatchId is null)
    const orderItemsWithDailyIntake: Array<{
      orderItemId: string;
      orderId: string;
      dogId: string | null;
      recipeSnapshotId: string; // Use recipeSnapshot.id as unique identifier
      productionGroupKey: string;
      recipeSnapshot: any; // Full RecipeSnapshot for PackagingUnit
      dailyIntakeG: number;
      quantityG: number; // OrderItem total net weight (已考虑订购周期)
    }> = [];

    for (const order of orders) {
      for (const item of order.items) {
        // Phase 8.11: Skip already allocated items
        if (item.productionBatchId !== null) {
          // Item already allocated, skip
          continue;
        }

        // 订单排产遇到明细缺少日喂食量或订单克重时直接报错拦截，
        // 绝不允许静默跳过该明细却仍把整张订单推进为制作中（漏做一道菜）。
        const dailyIntakeG = item.dailyIntakeG;
        if (
          dailyIntakeG === null ||
          dailyIntakeG === undefined ||
          !Number.isFinite(dailyIntakeG) ||
          dailyIntakeG <= 0
        ) {
          throw new BadRequestException(
            `订单 ${order.id} 的菜品明细 ${item.id} 缺少有效的日喂食量（dailyIntakeG），无法排产，请先核实订单数据`,
          );
        }
        if (
          !Number.isFinite(Number(item.quantityG)) ||
          Number(item.quantityG) <= 0
        ) {
          throw new BadRequestException(
            `订单 ${order.id} 的菜品明细 ${item.id} 缺少有效的制作重量（quantityG），无法排产`,
          );
        }

        // Use recipeSnapshot.id as the grouping key
        const recipeSnapshotId = item.recipeSnapshot.id;
        const productionGroupKey = this.buildProductionGroupKey({
          recipeSnapshotId,
          recipeSnapshot: item.recipeSnapshot,
        });

        orderItemsWithDailyIntake.push({
          orderItemId: item.id,
          orderId: order.id,
          dogId: (item as any).dogId ?? order.dogId ?? null,
          recipeSnapshotId,
          productionGroupKey,
          recipeSnapshot: item.recipeSnapshot,
          dailyIntakeG,
          quantityG: item.quantityG,
        });
      }
    }

    if (orderItemsWithDailyIntake.length === 0) {
      throw new BadRequestException(
        'No eligible OrderItems found. All items may already be allocated to other batches.',
      );
    }

    // Get global config for batch capacity
    const globalConfig = await this.globalConfigService.getGlobalConfig();
    const maxCapacityG = globalConfig.defaultBatchCapacityG; // 单锅最大容量（净重）

    this.logger.log(
      `[createProductionBatch] Batch capacity: ${maxCapacityG}g, Processing ${orderItemsWithDailyIntake.length} order items`,
    );

    // ============================================================
    // Phase 1: 聚合阶段 (Aggregation Phase)
    // 按 (recipe_id, version) 聚合订单 -> 计算生肉总重
    // ============================================================

    type OrderItemWithRawWeight = {
      orderItemId: string;
      dailyIntakeG: number;
      quantityG: number; // OrderItem total net weight (已考虑订购周期)
      rawWeightNeededG: number; // 生肉重量 = 净重 × (1 + 损耗率)
    };

    type ProductionGroup = {
      recipeSnapshotId: string;
      recipeSnapshot: any;
      hasSupplementSwitch: boolean;
      totalRawWeightG: number; // 生肉总重（用于分锅）
      itemQueue: OrderItemWithRawWeight[]; // 待分配的订单队列（FIFO）
    };

    const productionGroups = new Map<string, ProductionGroup>();

    // Phase 1.5: 补剂自动切换与过敏原拆锅解析（合锅维度原子判定，不混用新老款）
    const resolvedInputGroups = this.supplementResolver
      ? (
          await this.supplementResolver.resolveForProductionItems({
            items: orderItemsWithDailyIntake,
            force: dto.force,
          })
        ).groups
      : null;

    if (resolvedInputGroups) {
      for (const resolvedGroup of resolvedInputGroups) {
        const lossRate =
          resolvedGroup.recipeSnapshot.production_loss_rate || 1.07;
        const group: ProductionGroup = {
          recipeSnapshotId: resolvedGroup.recipeSnapshotId,
          recipeSnapshot: resolvedGroup.recipeSnapshot,
          hasSupplementSwitch: resolvedGroup.hasSupplementSwitch,
          totalRawWeightG: 0,
          itemQueue: [],
        };
        for (const item of resolvedGroup.items) {
          const rawWeightNeededG = item.quantityG * lossRate;
          group.totalRawWeightG += rawWeightNeededG;
          group.itemQueue.push({
            orderItemId: item.orderItemId,
            dailyIntakeG: item.dailyIntakeG,
            quantityG: item.quantityG,
            rawWeightNeededG,
          });
        }
        productionGroups.set(resolvedGroup.productionGroupKey, group);
      }
    } else {
      for (const item of orderItemsWithDailyIntake) {
        const recipeSnapshotId = item.recipeSnapshotId;
        const productionGroupKey = item.productionGroupKey;
        const recipeSnapshot = item.recipeSnapshot;

        // 从recipe snapshot中读取损耗率
        // 注意：数据库中存储的是乘数（如 1.07），不是百分比（如 0.07）
        const lossRate = recipeSnapshot.production_loss_rate || 1.07; // 默认7%损耗

        // 计算生肉重量 = 净重 × 损耗率乘数
        const rawWeightNeededG = item.quantityG * lossRate;

        this.logger.debug(
          `Item ${item.orderItemId}: dailyIntake=${item.dailyIntakeG}g, lossRate=${lossRate}, rawWeight=${rawWeightNeededG}g`,
        );

        // 按食谱和采购来源快照分组，避免不同来源方案被合并生产
        if (!productionGroups.has(productionGroupKey)) {
          productionGroups.set(productionGroupKey, {
            recipeSnapshotId,
            recipeSnapshot,
            hasSupplementSwitch: false,
            totalRawWeightG: 0,
            itemQueue: [],
          });
        }

        const group = productionGroups.get(productionGroupKey)!;
        group.totalRawWeightG += rawWeightNeededG;
        group.itemQueue.push({
          orderItemId: item.orderItemId,
          dailyIntakeG: item.dailyIntakeG,
          quantityG: item.quantityG,
          rawWeightNeededG,
        });
      }
    }

    this.logger.log(
      `[createProductionBatch] Grouped into ${productionGroups.size} recipe group(s)`,
    );

    // ============================================================
    // Phase 2: 分锅阶段 (Pot Splitting Phase)
    // 对每个recipe组按单锅容量分锅，FIFO分配订单
    // ============================================================

    const batchId = randomUUID();
    const packagingUnits: PackagingUnit[] = [];
    const allOrderItemIds: string[] = [];

    for (const [productionGroupKey, group] of productionGroups.entries()) {
      this.logger.log(
        `[createProductionBatch] Processing recipe ${group.recipeSnapshotId}: totalRawWeight=${group.totalRawWeightG}g, capacity=${maxCapacityG}g`,
      );

      // 获取损耗率（所有订单的损耗率应该相同，因为都是同一个recipe）
      const lossRate = group.recipeSnapshot.production_loss_rate || 1.07;

      const overflowTolerance = 0.05; // 5% 溢出容差

      // 剩余量直接由队列重算：所有订单都装完时它精确归零，
      // 不会像"总重 - 锅重"那样在浮点减法里留下 1e-13 的尾巴
      const sumQueuedRawWeight = () =>
        group.itemQueue.reduce((sum, item) => sum + item.rawWeightNeededG, 0);

      let remainingRawWeight = sumQueuedRawWeight();
      let potNumber = 1; // 锅序号

      // 分锅循环：只要队列里还有有效重量，就继续创建锅
      while (
        remainingRawWeight > WEIGHT_EPSILON_G &&
        group.itemQueue.length > 0
      ) {
        // 本锅生肉上限 = 单锅净重上限 × 损耗率。
        // 直接从生肉口径取数，避免"先除回净重、再乘损耗率"的往返舍入误差
        const currentPotRawWeight = Math.min(
          maxCapacityG * (1 + overflowTolerance) * lossRate,
          remainingRawWeight,
        );

        // 本锅净重（用于显示）：固定 maxCapacityG（5000g），最多允许 5% 溢出
        const maxNetWeightForThisPot = Math.min(
          maxCapacityG * (1 + overflowTolerance),
          currentPotRawWeight / lossRate,
        );

        this.logger.debug(
          `[createProductionBatch] Creating pot #${potNumber}: net=${maxNetWeightForThisPot.toFixed(2)}g, raw=${currentPotRawWeight.toFixed(2)}g, remaining raw=${remainingRawWeight.toFixed(2)}g`,
        );

        // 追踪本锅的生肉重量分配：{ orderItemId: allocatedRawWeightG }
        const rawMaterialAllocations: { [orderItemId: string]: number } = {};
        let allocatedRawWeight = 0;

        // FIFO分配订单到本锅（允许订单拆分）
        while (
          group.itemQueue.length > 0 &&
          allocatedRawWeight < currentPotRawWeight - WEIGHT_EPSILON_G
        ) {
          const nextItem = group.itemQueue[0]; // 预读队列头部
          const remainingCapacity = currentPotRawWeight - allocatedRawWeight;

          if (
            nextItem.rawWeightNeededG <=
            remainingCapacity + WEIGHT_EPSILON_G
          ) {
            // 订单可以完全放入本锅
            group.itemQueue.shift();

            // 记录完整分配
            rawMaterialAllocations[nextItem.orderItemId] =
              nextItem.rawWeightNeededG;
            allocatedRawWeight += nextItem.rawWeightNeededG;

            this.logger.debug(
              `[createProductionBatch] Fully assigned item ${nextItem.orderItemId} to pot #${potNumber}: raw=${nextItem.rawWeightNeededG.toFixed(2)}g`,
            );
          } else {
            // 订单需要拆分：部分分配到本锅
            const partialRawWeight = remainingCapacity;

            // 剩余容量不足 0.01g 时不要再拆，否则会拆出一笔"0g 的订单"进下一锅
            if (partialRawWeight <= WEIGHT_EPSILON_G) {
              break;
            }

            // 记录部分分配
            rawMaterialAllocations[nextItem.orderItemId] = partialRawWeight;
            allocatedRawWeight += partialRawWeight;

            // 更新队列中该订单的剩余生肉重量
            nextItem.rawWeightNeededG -= partialRawWeight;
            if (nextItem.rawWeightNeededG <= WEIGHT_EPSILON_G) {
              // 尾差不足 0.01g，视为已装完，别把空订单带进下一锅
              group.itemQueue.shift();
              nextItem.rawWeightNeededG = 0;
            }
            nextItem.quantityG = nextItem.rawWeightNeededG / lossRate; // 同步更新净重

            this.logger.debug(
              `[createProductionBatch] Partially assigned item ${nextItem.orderItemId} to pot #${potNumber}: allocated=${partialRawWeight.toFixed(2)}g, remaining=${nextItem.rawWeightNeededG.toFixed(2)}g`,
            );

            // 停止分配（本锅已满）
            break;
          }
        }

        // 没分到有效重量就不开锅（旧实现会在这里开出一口 0g 空锅）
        if (allocatedRawWeight <= WEIGHT_EPSILON_G) {
          this.logger.warn(
            `[createProductionBatch] 食谱 ${group.recipeSnapshotId} 第 ${potNumber} 锅没有分到有效重量，跳过`,
          );
          break;
        }

        // 创建PackagingUnit
        const unitId = randomUUID();
        const sourceOrderItemIds = Object.keys(rawMaterialAllocations);

        const unit = new PackagingUnit(
          unitId,
          batchId,
          group.recipeSnapshot,
          maxNetWeightForThisPot, // 净重（用于显示）
          sourceOrderItemIds,
          new Date(),
        );

        /**
         * 未发生补剂切换的订单锅不复制整份配方：只记「配方从哪条订单明细取」。
         * 一旦发生了排产补剂自动切换，必须把切换后的实际投料快照直接持久化在锅次上
         * （不改写原订单/公开食谱，确保制作单、标签打印与完工扣库全部走新款）。
         */
        if (sourceOrderItemIds.length > 0 && !group.hasSupplementSwitch) {
          unit.recipeSnapshotRefOrderItemId = sourceOrderItemIds[0];
        } else {
          unit.recipeSnapshotRefOrderItemId = null;
        }

        // 将生肉重量分配信息附加到 unit 对象上（用于后续分装）
        (unit as any).rawMaterialAllocations = rawMaterialAllocations;
        (unit as any).productionGroupKey = productionGroupKey;

        packagingUnits.push(unit);
        allOrderItemIds.push(...sourceOrderItemIds);

        this.logger.log(
          `[createProductionBatch] Created pot #${potNumber}: ${maxNetWeightForThisPot.toFixed(2)}g net (${currentPotRawWeight.toFixed(2)}g raw), ${sourceOrderItemIds.length} order(s)`,
        );

        // 更新剩余生肉重量：直接由队列重算，装完即精确归零
        remainingRawWeight = sumQueuedRawWeight();
        potNumber++;
      }

      this.logger.log(
        `[createProductionBatch] Recipe ${group.recipeSnapshotId} split into ${potNumber - 1} pot(s)`,
      );
    }

    // ============================================================
    // Phase 2.5: 最小重量优化
    // ============================================================

    const minThresholdG = globalConfig.minPotWeightG || 2000;

    for (const [productionGroupKey, group] of productionGroups.entries()) {
      // 获取该食谱的所有锅次
      const recipeUnits = packagingUnits.filter(
        (unit) => (unit as any).productionGroupKey === productionGroupKey,
      );

      if (recipeUnits.length > 1) {
        // 获取损耗率（与分锅时使用的损耗率保持一致）
        const lossRate = group.recipeSnapshot.production_loss_rate || 1.07;

        this.logger.log(
          `[createProductionBatch] 优化食谱 ${group.recipeSnapshotId} 的锅次重量，最小阈值=${minThresholdG}g`,
        );
        this.optimizePotWeights(recipeUnits, minThresholdG, lossRate);
      }
    }

    // Phase 2.5.1: 校验每个食谱组的锅次生肉合计 = 订单生肉合计
    // 防止分锅/匀锅时因浮点误差悄悄丢重或多重（容差 0.01g）
    for (const [productionGroupKey, group] of productionGroups.entries()) {
      const recipeUnits = packagingUnits.filter(
        (unit) => (unit as any).productionGroupKey === productionGroupKey,
      );
      const actualRawWeightG = recipeUnits.reduce((sum, unit) => {
        const allocations = ((unit as any).rawMaterialAllocations ??
          {}) as Record<string, number>;
        return (
          sum +
          Object.values(allocations).reduce(
            (total, weight) => total + weight,
            0,
          )
        );
      }, 0);

      if (
        Math.abs(actualRawWeightG - group.totalRawWeightG) > WEIGHT_EPSILON_G
      ) {
        throw new Error(
          `分锅总重不一致（食谱 ${group.recipeSnapshotId}）：` +
            `锅次生肉合计=${actualRawWeightG.toFixed(2)}g，订单生肉合计=${group.totalRawWeightG.toFixed(2)}g`,
        );
      }
    }

    this.logger.log(
      `[createProductionBatch] Total packaging units created: ${packagingUnits.length}`,
    );

    // ============================================================
    // Phase 2.6: 数据完整性验证
    // ============================================================

    for (const unit of packagingUnits) {
      const allocations = (unit as any).rawMaterialAllocations as Record<
        string,
        number
      >;
      const totalRawWeight = Object.values(allocations).reduce(
        (sum: number, weight: number) => sum + weight,
        0,
      );
      // 获取损耗率进行验证
      const lossRate = unit.recipeSnapshot.production_loss_rate || 1.07;
      const expectedRawWeight = unit.totalProductionG * lossRate;

      if (Math.abs(totalRawWeight - expectedRawWeight) > WEIGHT_EPSILON_G) {
        this.logger.error(
          `[createProductionBatch] 数据完整性错误！锅 ${unit.id}: ` +
            `分配总和=${totalRawWeight.toFixed(2)}g, 预期=${expectedRawWeight.toFixed(2)}g`,
        );
        throw new Error(
          `Data integrity violation in packaging unit ${unit.id}: ` +
            `allocation sum mismatch`,
        );
      }
    }

    this.logger.log(
      `[createProductionBatch] 数据完整性验证通过，所有锅次分配正确`,
    );

    // Create ProductionBatch
    const batch = new ProductionBatch(
      batchId,
      productionDate,
      ProductionBatchStatus.PLANNED,
      packagingUnits,
      new Date(),
    );

    // Phase 8.11: Save batch and allocate OrderItems
    // The repository's save method will create the batch, then we allocate items
    try {
      this.logger.debug(
        `[ProductionService] Saving batch ${batchId} with ${batch.packagingUnits.length} packaging units`,
      );
      const savedBatch = await this.productionRepository.save(batch);
      this.logger.debug(
        `[ProductionService] Batch ${batchId} saved successfully`,
      );

      // Allocate OrderItems to this batch (atomic update)
      this.logger.debug(
        `[ProductionService] Allocating ${allOrderItemIds.length} order items to batch ${batchId}`,
      );
      const allocatedCount = await this.productionRepository.allocateOrderItems(
        allOrderItemIds,
        batchId,
      );
      this.logger.debug(
        `[ProductionService] Allocated ${allocatedCount} order items to batch ${batchId}`,
      );

      // Verify allocation succeeded (all items should be allocated)
      // Ensure allocatedCount is a number before comparison
      const allocatedCountNum =
        typeof allocatedCount === 'number' ? allocatedCount : 0;
      if (allocatedCountNum !== allOrderItemIds.length) {
        this.logger.warn(
          `Only ${allocatedCountNum} of ${allOrderItemIds.length} OrderItems were allocated. Possible concurrent allocation conflict.`,
        );
        // In a real system, we might want to rollback or retry, but for MVP we'll continue
        // The batch is created, but some items may have been allocated to another batch concurrently
      }

      // Phase 9: Transition orders from PAID → IN_PRODUCTION
      // Simplified flow aligned with e-commerce standards
      const uniqueOrderIds = new Set(orders.map((o) => o.id));
      let transitionedCount = 0;
      for (const orderId of uniqueOrderIds) {
        const order = await this.orderRepository.findById(orderId);
        if (!order) {
          continue;
        }

        try {
          // Phase 9: Direct transition PURCHASING → IN_PRODUCTION
          // Phase 8.18: Log status transitions to history
          if (order.status === OrderStatus.PURCHASING) {
            const fromStatus = order.status;
            order.transitionTo(OrderStatus.IN_PRODUCTION);
            const savedOrder = await this.orderRepository.save(order);
            transitionedCount++;
            // Log status transition
            try {
              await this.statusHistoryRepository.append(
                savedOrder.id,
                fromStatus,
                OrderStatus.IN_PRODUCTION,
                'system',
                null,
                { batchId, triggeredBy: 'batch_creation' },
              );
            } catch (error) {
              // Phase 8.18: Log errors at ERROR level and re-throw to prevent silent failures
              this.logger.error(
                `[History] ERROR: Failed to log status transition for order ${orderId}:`,
                error,
              );
              // Re-throw to fail fast and prevent silent failures
              throw error;
            }
            this.logger.log(
              `Order ${orderId} transitioned from ${fromStatus} to IN_PRODUCTION after batch ${batchId} creation`,
            );
          }
        } catch (error: any) {
          this.logger.warn(
            `Failed to transition order ${orderId} to IN_PRODUCTION: ${error}`,
          );
          // Continue with other orders
        }
      }

      if (transitionedCount > 0) {
        this.logger.log(
          `Batch ${batchId} creation: ${transitionedCount} orders transitioned to IN_PRODUCTION`,
        );
      }

      // Transition batch from PLANNED → IN_PRODUCTION when created
      // This indicates the batch is ready for production work
      if (savedBatch.status === ProductionBatchStatus.PLANNED) {
        savedBatch.transitionTo(ProductionBatchStatus.IN_PRODUCTION);
        const updatedBatch = await this.productionRepository.save(savedBatch);
        this.logger.log(
          `Batch ${batchId} transitioned from PLANNED to IN_PRODUCTION`,
        );
        return updatedBatch;
      }

      return savedBatch;
    } catch (error) {
      this.logger.error(
        `[ProductionService] Error saving batch ${batchId}:`,
        error,
      );
      if (error instanceof Error) {
        this.logger.error(`[ProductionService] Error stack:`, error.stack);
      }
      throw error;
    }
  }

  /**
   * 创建**备货**生产批次（试吃装）
   *
   * 与订单批次的区别：没有顾客订单、没有订单明细可分配，产量由"做几套"直接决定。
   * 因此单独一条通路，而不是把订单批次硬改造成"也能没有订单"——
   * 那样会把订单履约里的分组、分锅、订单分配逻辑全部搅浑。
   *
   * 分锅用**均分**而不是"装满一锅再装下一锅"：
   * 备货总量通常远小于产能，装满法会剩下一个小锅（几两肉单独开一口锅），
   * 均分则每锅重量接近、不浪费人工。
   */
  async createStockProductionBatch(params: {
    planId: string;
    productionDate: string | Date;
    dishes: Array<{
      recipeSnapshot: any;
      /** 这道菜这批要做多少净重（g） */
      netWeightG: number;
      packageSpecG: number;
      packageCount: number;
    }>;
    createdById?: string | null;
  }): Promise<ProductionBatch> {
    if (!Array.isArray(params.dishes) || params.dishes.length === 0) {
      throw new BadRequestException('备货批次至少要包含一道菜');
    }

    const productionDate =
      params.productionDate instanceof Date
        ? DateUtil.getStartOfDay(
            params.productionDate.toISOString().slice(0, 10),
          )
        : DateUtil.getStartOfDay(params.productionDate);
    if (isNaN(productionDate.getTime())) {
      throw new BadRequestException(
        `Invalid production date: ${String(params.productionDate)}`,
      );
    }

    const globalConfig = await this.globalConfigService.getGlobalConfig();
    const maxCapacityG = Number(globalConfig.defaultBatchCapacityG) || 5000;

    const batchId = randomUUID();
    const packagingUnits: PackagingUnit[] = [];
    let plannedOutputG = 0;

    for (const dish of params.dishes) {
      const lossRate = dish.recipeSnapshot?.production_loss_rate || 1.07;
      const netWeightG = Number(dish.netWeightG);
      if (!Number.isFinite(netWeightG) || netWeightG <= 0) {
        throw new BadRequestException(
          `备货产量必须大于 0：${dish.recipeSnapshot?.name ?? '未知食谱'}`,
        );
      }
      if (dish.packageCount <= 0) {
        throw new BadRequestException(
          `分装袋数必须大于 0：${dish.recipeSnapshot?.name ?? '未知食谱'}`,
        );
      }

      // 备货批次（试吃装）同样走排产补剂自动切换；
      // 老板拍板：试吃装现货备货禁止把无敏补剂自动切换成含常见过敏原的替代款（如鸡蛋壳粉、鱼油）
      const resolvedDishSnapshot = this.supplementResolver
        ? (
            await this.supplementResolver.resolveForSingleSnapshot({
              recipeSnapshot: dish.recipeSnapshot,
              totalNetWeightG: netWeightG,
              disallowAllergenicSwitch: true,
            })
          ).recipeSnapshot
        : dish.recipeSnapshot;

      const totalRawWeightG = netWeightG * lossRate;
      // 均分到几口锅：与普通鲜食排产保持同一口径，单锅生料容量上限 = 单锅净重上限 × 1.05 × 烹饪损耗率
      const potCapacityRawG = maxCapacityG * 1.05 * lossRate;
      const potCount = Math.max(
        1,
        Math.ceil(totalRawWeightG / potCapacityRawG),
      );
      const rawPerPot = totalRawWeightG / potCount;
      const netPerPot = rawPerPot / lossRate;

      // 袋数均分到各锅，余数归最后一锅 —— 保证总数与计划完全一致
      const basePackages = Math.floor(dish.packageCount / potCount);
      let remainingPackages = dish.packageCount;

      for (let potIndex = 0; potIndex < potCount; potIndex += 1) {
        const isLast = potIndex === potCount - 1;
        const packageCount = isLast
          ? remainingPackages
          : Math.min(remainingPackages, basePackages);
        remainingPackages -= packageCount;

        // 备货锅没有来源订单，分装计划直接交给实体 ——
        // 它同时也是这口锅"为谁做"的凭据（实体级校验要求两者至少有其一）
        const unit = new PackagingUnit(
          randomUUID(),
          batchId,
          resolvedDishSnapshot,
          netPerPot,
          [], // 备货批次没有来源订单明细
          new Date(),
          undefined, // status 用默认 PENDING
          null, // ingredientsUsageSnapshot
          [], // photosRaw
          [], // photosCooked
          [], // photosPortioned
          new Date(), // updatedAt
          null, // resultStatus
          null, // actualOutputG
          0, // surplusG
          0, // shortageG
          [], // resultPhotoUrls
          null, // completedAt
          { packageSpecG: dish.packageSpecG, packageCount },
        );
        packagingUnits.push(unit);
        plannedOutputG += netPerPot;
      }
    }

    const batch = new ProductionBatch(
      batchId,
      productionDate,
      ProductionBatchStatus.PLANNED,
      packagingUnits,
      new Date(),
      plannedOutputG,
    );
    (batch as any).source = 'STOCK';
    (batch as any).tastingPackProductionPlanId = params.planId;

    const savedBatch = await this.productionRepository.save(batch);
    this.logger.log(
      `[createStockProductionBatch] 备货批次 ${batchId}：${packagingUnits.length} 锅 / 计划净重 ${plannedOutputG.toFixed(0)}g（计划单 ${params.planId}）`,
    );
    return savedBatch;
  }

  /**
   * Get production batch by ID with full details
   */
  async getProductionBatchById(id: string): Promise<ProductionBatch | null> {
    return this.productionRepository.findById(id);
  }

  /**
   * Get all production batches
   */
  async getAllProductionBatches(): Promise<ProductionBatch[]> {
    return this.productionRepository.findAll();
  }

  /**
   * Get all batches for a specific recipe with their order items
   * Used for batch label printing: print all orders of a recipe across all batches
   */
  async getRecipeBatchesWithOrders(params: {
    recipeId: string;
    recipeVersion?: number;
    targetDate?: string; // YYYY-MM-DD format
  }): Promise<{
    batches: Array<{
      batchId: string;
      batchCode?: string;
      productionDate: string;
      isCurrentBatch: boolean;
      orderItems: Array<{
        orderItemId: string;
        orderId: string;
        dogName: string;
        recipeName: string;
        packageSpecG: number;
        packageCount: number;
        packagePlan: Array<{
          packageSpecG: number;
          packageCount: number;
        }> | null;
        recipeSnapshot: any;
        createdAt: string;
      }>;
    }>;
  }> {
    const { recipeId, recipeVersion, targetDate } = params;

    // Parse target date if provided
    let productionDateFilter: Date | undefined;
    if (targetDate) {
      productionDateFilter = DateUtil.getStartOfDay(targetDate);
      if (isNaN(productionDateFilter.getTime())) {
        throw new BadRequestException(
          `Invalid target date format: ${targetDate}. Expected YYYY-MM-DD`,
        );
      }
    }

    // Get all production batches that contain this recipe
    const allBatches = await this.productionRepository.findAll();

    // Filter batches that contain the recipe and match the date filter
    const matchingBatches: Array<{
      batchId: string;
      batchCode?: string;
      productionDate: string;
      isCurrentBatch: boolean;
      orderItems: Array<{
        orderItemId: string;
        orderId: string;
        dogName: string;
        recipeName: string;
        packageSpecG: number;
        packageCount: number;
        packagePlan: Array<{
          packageSpecG: number;
          packageCount: number;
        }> | null;
        recipeSnapshot: any;
        createdAt: string;
      }>;
    }> = [];

    for (const batch of allBatches) {
      // Filter by date if specified
      if (productionDateFilter) {
        const batchDate = DateUtil.getStartOfDay(
          batch.productionDate.toISOString().split('T')[0],
        );
        if (batchDate.getTime() !== productionDateFilter.getTime()) {
          continue;
        }
      }

      // Check if this batch contains the recipe
      const matchingUnits = batch.packagingUnits.filter((unit) => {
        const unitRecipeId = (unit.recipeSnapshot as any).id;
        const unitRecipeVersion = (unit.recipeSnapshot as any).version;

        // Match by recipeId
        if (unitRecipeId !== recipeId) {
          return false;
        }

        // Match by version if specified
        if (
          recipeVersion !== undefined &&
          unitRecipeVersion !== recipeVersion
        ) {
          return false;
        }

        return true;
      });

      if (matchingUnits.length === 0) {
        continue;
      }

      // Collect order items from all matching units
      const orderItems = [];
      for (const unit of matchingUnits) {
        const sourceOrderItemIds = unit.sourceOrderItemIds || [];
        for (const orderItemId of sourceOrderItemIds) {
          // Find the order item details
          const orderItem =
            await this.orderRepository.findOrderItemById(orderItemId);
          if (!orderItem) {
            this.logger.warn(`OrderItem ${orderItemId} not found`);
            continue;
          }

          // Get dog name
          let dogName = '未知';
          if (orderItem.dogId) {
            const order = await this.orderRepository.findById(
              orderItem.orderId,
            );
            if (order?.dogId) {
              const dog = await this.orderRepository.findDogById(order.dogId);
              if (dog) {
                dogName = dog.name;
              }
            }
          }

          orderItems.push({
            orderItemId: orderItem.id,
            orderId: orderItem.orderId,
            dogName,
            recipeName: (unit.recipeSnapshot as any).name || '未知食谱',
            packageSpecG: orderItem.packageSpecG,
            packageCount: orderItem.packageCount,
            packagePlan: orderItem.packagePlan ?? null,
            recipeSnapshot: unit.recipeSnapshot,
            createdAt: orderItem.createdAt.toISOString(),
          });
        }
      }

      if (orderItems.length > 0) {
        matchingBatches.push({
          batchId: batch.id,
          batchCode: this.generateBatchCode(
            matchingUnits[0],
            matchingBatches.length,
          ),
          productionDate: batch.productionDate.toISOString().split('T')[0],
          isCurrentBatch: false, // Will be determined by caller
          orderItems,
        });
      }
    }

    return {
      batches: matchingBatches,
    };
  }

  /**
   * Helper method to generate batch code
   */
  private generateBatchCode(unit: any, sequenceNumber: number): string {
    const recipeSnapshot = unit.recipeSnapshot;
    const recipeId = recipeSnapshot.id || recipeSnapshot.recipeId;
    const version = recipeSnapshot.version;
    const recipeShort = recipeId.substring(0, 4).toUpperCase();
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `${date}-${recipeShort}-V${version}-${String(sequenceNumber + 1).padStart(2, '0')}`;
  }

  /**
   * Get all packaging units for a specific date, grouped by recipe
   * Used for batch production guide printing
   */
  async getBatchProductionGuide(params: {
    targetDate: string; // YYYY-MM-DD format
  }): Promise<{
    productionDate: string;
    totalBatches: number;
    recipes: Array<{
      recipeId: string;
      recipeName: string;
      recipeVersion: number;
      totalProductionG: number;
      totalPots: number;
      packagingUnits: Array<{
        unitId: string;
        potNumber: number;
        totalPots: number;
        totalProductionG: number;
        orderItems: Array<{
          orderItemId: string;
          orderId: string;
          dogName: string;
          packageSpecG: number;
          packageCount: number;
        }>;
        ingredientsUsage: any;
      }>;
    }>;
  }> {
    const { targetDate } = params;

    // Parse target date
    const productionDate = DateUtil.getStartOfDay(targetDate);
    if (isNaN(productionDate.getTime())) {
      throw new BadRequestException(
        `Invalid target date format: ${targetDate}. Expected YYYY-MM-DD`,
      );
    }

    // Get all production batches for this date
    const batches =
      await this.productionRepository.findByProductionDate(productionDate);

    if (batches.length === 0) {
      return {
        productionDate: targetDate,
        totalBatches: 0,
        recipes: [],
      };
    }

    // Group by recipe
    const recipeGroups = new Map<string, any>();

    for (const batch of batches) {
      for (const unit of batch.packagingUnits) {
        const recipeSnapshot = unit.recipeSnapshot as any;
        const recipeId = recipeSnapshot.id;
        const recipeName = recipeSnapshot.name;
        const recipeVersion = recipeSnapshot.version;

        // Create recipe group if not exists
        if (!recipeGroups.has(recipeId)) {
          recipeGroups.set(recipeId, {
            recipeId,
            recipeName,
            recipeVersion,
            totalProductionG: 0,
            totalPots: 0,
            packagingUnits: [],
          });
        }

        const group = recipeGroups.get(recipeId);

        // Calculate pot numbers
        const unitsForThisRecipe = batch.packagingUnits.filter(
          (u) => (u.recipeSnapshot as any).id === recipeId,
        );
        const potNumber =
          unitsForThisRecipe.findIndex((u) => u.id === unit.id) + 1;
        const totalPots = unitsForThisRecipe.length;

        // Collect order items
        const orderItems = [];
        const sourceOrderItemIds = unit.sourceOrderItemIds || [];
        for (const orderItemId of sourceOrderItemIds) {
          const orderItem =
            await this.orderRepository.findOrderItemById(orderItemId);
          if (!orderItem) {
            continue;
          }

          // Get dog name
          let dogName = '未知';
          if (orderItem.dogId) {
            const dog = await this.orderRepository.findDogById(orderItem.dogId);
            if (dog) {
              dogName = dog.name;
            }
          }

          orderItems.push({
            orderItemId: orderItem.id,
            orderId: orderItem.orderId,
            dogName,
            packageSpecG: orderItem.packageSpecG,
            packageCount: orderItem.packageCount,
            packagePlan: orderItem.packagePlan ?? null,
          });
        }

        // Add to group
        group.totalProductionG += unit.totalProductionG;
        group.totalPots += 1;
        group.packagingUnits.push({
          unitId: unit.id,
          potNumber,
          totalPots,
          totalProductionG: unit.totalProductionG,
          orderItems,
          ingredientsUsage: unit.ingredientsUsageSnapshot,
        });
      }
    }

    // Convert map to array
    const recipes = Array.from(recipeGroups.values());

    return {
      productionDate: targetDate,
      totalBatches: batches.length,
      recipes,
    };
  }

  /**
   * List production batches by production date
   */
  async listProductionBatchesByDate(date: string): Promise<ProductionBatch[]> {
    // 使用中午12点避免时区转换导致日期变化
    const productionDate = new Date(`${date}T12:00:00`);
    if (isNaN(productionDate.getTime())) {
      throw new BadRequestException(
        `Invalid date format: ${date}. Expected YYYY-MM-DD`,
      );
    }
    // 设置为中午12点，避免时区问题
    productionDate.setHours(12, 0, 0, 0);
    return this.productionRepository.findByProductionDate(productionDate);
  }

  /**
   * Check and complete batch if all packaging units are completed
   * Phase 8.14: Auto-complete batch and transition orders to READY_FOR_SHIPMENT
   * @param batchId Production batch ID
   * @returns true if batch was completed, false otherwise
   */
  async checkAndCompleteBatch(batchId: string): Promise<boolean> {
    const batch = await this.productionRepository.findById(batchId);
    if (!batch) {
      throw new BadRequestException(`Production batch not found: ${batchId}`);
    }

    // Only check batches that are IN_PRODUCTION
    if (batch.status !== ProductionBatchStatus.IN_PRODUCTION) {
      return false;
    }

    // Phase 8.14: Check completion using database query, not domain object hydration
    // This ensures we check the actual database state, not relying on whether
    // packagingUnits array was properly hydrated in the domain object
    const allUnitsCompleted =
      await this.productionRepository.areAllUnitsCompleted(batchId);
    if (!allUnitsCompleted) {
      this.logger.debug(
        `Batch ${batchId} not ready for completion: not all units are COMPLETED (checked via database)`,
      );
      return false;
    }

    // Transition batch to COMPLETED
    batch.transitionTo(ProductionBatchStatus.COMPLETED);
    await this.productionRepository.save(batch);

    // Phase 8.14: Reload batch to get all packaging units (for orderItemIds extraction)
    // This ensures we have the complete list even if the original batch object wasn't fully hydrated
    const reloadedBatch = await this.productionRepository.findById(batchId);
    if (!reloadedBatch) {
      this.logger.error(
        `Failed to reload batch ${batchId} after completion transition`,
      );
      return false;
    }

    this.logger.log(
      `Batch ${batchId} auto-completed: all ${reloadedBatch.packagingUnits.length} packaging units are COMPLETED (verified via database)`,
    );

    // Find all orders with OrderItems in this batch
    const orderItemIds = reloadedBatch.packagingUnits.flatMap(
      (unit) => unit.sourceOrderItemIds || [],
    );

    if (orderItemIds.length === 0) {
      this.logger.warn(
        `Batch ${batchId} has no sourceOrderItemIds. Cannot find associated orders.`,
      );
      return true; // Batch is completed, but no orders to transition
    }

    this.logger.log(
      `Batch ${batchId} completion: searching for orders with item IDs: ${orderItemIds.join(', ')}`,
    );

    // Get unique order IDs from order items
    // Phase 8.14: Look for orders in IN_PRODUCTION/FREEZING, but also check PAID
    // as defensive fallback in case transitions didn't happen during batch creation.
    // Staff task completion moves orders to FREEZING before this batch check runs.
    // Root cause fix: Match orders by item ID from sourceOrderItemIds (primary key).
    // productionBatchId check is secondary validation but not required if item ID matches.
    const orderIds = new Set<string>();
    const statusesToCheck = [
      OrderStatus.IN_PRODUCTION,
      OrderStatus.FREEZING,
      OrderStatus.PAID,
    ];

    for (const status of statusesToCheck) {
      const orders = await this.orderRepository.findByStatus(status);
      this.logger.debug(
        `Found ${orders.length} orders with status ${status} to check for batch ${batchId}`,
      );

      for (const order of orders) {
        // Check if any of this order's items are in the batch
        // Primary match: item ID must be in sourceOrderItemIds
        // Secondary validation: productionBatchId should match (if set), but don't fail if null
        const matchingItems = order.items.filter((item) => {
          const itemIdMatches = orderItemIds.includes(item.id);
          if (!itemIdMatches) {
            return false;
          }
          // If productionBatchId is set, it must match batchId (safety check)
          // If productionBatchId is null, still match by item ID (allocation may not be persisted yet)
          return (
            item.productionBatchId === null ||
            item.productionBatchId === batchId
          );
        });

        if (matchingItems.length > 0) {
          orderIds.add(order.id);
          this.logger.log(
            `Found order ${order.id} (status: ${order.status}) linked to batch ${batchId} via ${matchingItems.length} item(s): ${matchingItems.map((i) => i.id).join(', ')}`,
          );
        } else {
          // Debug: log why order was not matched
          const orderItemIdsInOrder = order.items.map((i) => i.id);
          this.logger.debug(
            `Order ${order.id} not matched: order has items [${orderItemIdsInOrder.join(', ')}], batch expects [${orderItemIds.join(', ')}]`,
          );
        }
      }
    }

    if (orderIds.size === 0) {
      this.logger.warn(
        `No active orders found for batch ${batchId}. Searched for item IDs: ${orderItemIds.join(', ')}. Proceeding to batch cost settlement.`,
      );
      if (this.productionCostSettlementService) {
        await this.productionCostSettlementService.settleCompletedBatch(batchId);
      }
      return true;
    }

    this.logger.log(
      `Batch ${batchId} completion: found ${orderIds.size} order(s) to transition: ${Array.from(orderIds).join(', ')}`,
    );

    // Transition all related orders to READY_FOR_SHIPMENT
    // State machine: IN_PRODUCTION -> READY_FOR_PACKAGING -> READY_FOR_SHIPMENT
    let transitionedCount = 0;
    for (const orderId of orderIds) {
      const order = await this.orderRepository.findById(orderId);
      if (!order) {
        continue;
      }

      try {
        // Phase 9: Simplified flow - only PAID → IN_PRODUCTION
        // Orders stay in IN_PRODUCTION after batch completion (manual shipping required)
        if (order.status === OrderStatus.PAID) {
          const fromStatus = order.status;
          order.transitionTo(OrderStatus.IN_PRODUCTION);
          const savedOrder = await this.orderRepository.save(order);
          transitionedCount++;
          // Log status transition
          try {
            await this.statusHistoryRepository.append(
              savedOrder.id,
              fromStatus,
              OrderStatus.IN_PRODUCTION,
              'system',
              null,
              { batchId, triggeredBy: 'batch_completion' },
            );
          } catch (error) {
            // Phase 8.18: Log errors at ERROR level and re-throw to prevent silent failures
            this.logger.error(
              `[History] ERROR: Failed to log status transition for order ${orderId}:`,
              error,
            );
            // Re-throw to fail fast and prevent silent failures
            throw error;
          }
          this.logger.log(
            `Order ${orderId} transitioned from PAID to IN_PRODUCTION after batch ${batchId} completion`,
          );
        } else if (
          order.status === OrderStatus.IN_PRODUCTION ||
          order.status === OrderStatus.FREEZING ||
          order.status === OrderStatus.COMPLETED
        ) {
          // Already in the production/post-production/auto-completed flow (idempotent)
          transitionedCount++;
          this.logger.debug(
            `Order ${orderId} is already ${order.status}, staying in this state after batch ${batchId} completion`,
          );
        }
      } catch (error) {
        this.logger.warn(
          `Failed to transition order ${orderId} to IN_PRODUCTION: ${error}`,
        );
      }
    }

    this.logger.log(
      `Batch ${batchId} completion: ${transitionedCount} orders in IN_PRODUCTION status`,
    );

    if (this.productionCostSettlementService) {
      await this.productionCostSettlementService.settleCompletedBatch(batchId);
    }

    return true;
  }

  /**
   * 补扣成功后调用：如果该已完工批次内所有可扣料锅次均已完成账面扣减，
   * 重新跑一次幂等批次结算，回收此前暂缓释放的库存预占单并更新结算快照。
   */
  async settleBatchAllocationsIfFullyDeducted(
    batchId: string,
  ): Promise<boolean> {
    if (!batchId || !this.productionCostSettlementService) {
      return false;
    }

    const batch = await this.prisma.productionBatch.findUnique({
      where: { id: batchId },
      select: {
        id: true,
        status: true,
        packagingUnits: {
          select: {
            id: true,
            status: true,
            inventoryDeductedAt: true,
            ingredientsUsageSnapshot: true,
          },
        },
      },
    });
    if (!batch || batch.status !== ProductionBatchStatus.COMPLETED) {
      return false;
    }

    const units = batch.packagingUnits || [];
    if (units.length === 0) {
      return false;
    }

    const hasUndeducted = units.some(
      (u) =>
        !u.inventoryDeductedAt &&
        (u.status !== PackagingUnitStatus.COMPLETED ||
          u.ingredientsUsageSnapshot !== null),
    );
    if (hasUndeducted) {
      return false;
    }

    await this.productionCostSettlementService.settleCompletedBatch(batchId);
    return true;
  }

  /**
   * Delete production batch
   * Only allows deletion of IN_PRODUCTION status batches
   * Reverts order status to PURCHASING
   *
   * IMPORTANT: Cannot delete batch if any packaging unit is COMPLETED
   * to prevent accidental loss of production photos and data
   */
  async deleteProductionBatch(batchId: string): Promise<void> {
    // 1. Query batch
    const batch = await this.productionRepository.findById(batchId);
    if (!batch) {
      throw new BadRequestException('Production batch not found');
    }

    // 2. Validate batch status
    if (batch.status !== ProductionBatchStatus.IN_PRODUCTION) {
      throw new BadRequestException(
        `Cannot delete batch with status ${batch.status}. Only IN_PRODUCTION batches can be deleted.`,
      );
    }

    // 3. Check if any packaging unit is COMPLETED
    // This prevents accidental deletion of production photos
    const completedUnits = batch.packagingUnits.filter(
      (unit) => unit.status === PackagingUnitStatus.COMPLETED,
    );
    if (completedUnits.length > 0) {
      // Get the order IDs affected by completed units
      const completedOrderItemIds = completedUnits.flatMap(
        (unit) => unit.sourceOrderItemIds,
      );
      const affectedOrderIds = new Set<string>();
      for (const orderItemId of completedOrderItemIds) {
        const orderItem =
          await this.orderRepository.findOrderItemById(orderItemId);
        if (orderItem) {
          affectedOrderIds.add(orderItem.orderId);
        }
      }

      throw new BadRequestException(
        `Cannot delete batch: ${completedUnits.length} packaging unit(s) have been completed. ` +
          `Deleting would lose production photos and data. ` +
          `Affected order(s): ${Array.from(affectedOrderIds).join(', ')}. ` +
          `Please ship these orders first, or contact technical support.`,
      );
    }

    // 4. Get associated order item IDs from all packaging units
    const orderItemIds = batch.packagingUnits.flatMap(
      (unit) => unit.sourceOrderItemIds,
    );

    if (orderItemIds.length === 0) {
      this.logger.warn(`Batch ${batchId} has no associated order items`);
    }

    // 5. Query associated orders from order items
    const uniqueOrderIds = new Set<string>();
    for (const orderItemId of orderItemIds) {
      // Query order item to get orderId
      const orderItem =
        await this.orderRepository.findOrderItemById(orderItemId);
      if (orderItem) {
        uniqueOrderIds.add(orderItem.orderId);
      }
    }

    const orderIdsArray = Array.from(uniqueOrderIds);

    // 6. Check all orders can be safely reverted
    // Orders that are not IN_PRODUCTION cannot be reverted properly
    const nonRevertibleOrders: string[] = [];
    for (const orderId of orderIdsArray) {
      const order = await this.orderRepository.findById(orderId);
      if (order && order.status !== OrderStatus.IN_PRODUCTION) {
        nonRevertibleOrders.push(`${orderId.slice(-8)} (${order.status})`);
      }
    }

    if (nonRevertibleOrders.length > 0) {
      throw new BadRequestException(
        `Cannot delete batch: Some orders are not in IN_PRODUCTION status. ` +
          `Orders: ${nonRevertibleOrders.join(', ')}. ` +
          `Only batches where all orders are IN_PRODUCTION can be deleted.`,
      );
    }

    // 7. Revert order status IN_PRODUCTION → PURCHASING
    let revertedCount = 0;
    for (const orderId of orderIdsArray) {
      const order = await this.orderRepository.findById(orderId);
      if (order && order.status === OrderStatus.IN_PRODUCTION) {
        const fromStatus = order.status;
        order.transitionTo(OrderStatus.PURCHASING);
        await this.orderRepository.save(order);
        revertedCount++;

        // Log status transition
        try {
          await this.statusHistoryRepository.append(
            order.id,
            fromStatus,
            OrderStatus.PURCHASING,
            'staff',
            null,
            { batchId, triggeredBy: 'batch_deletion' },
          );
        } catch (error) {
          this.logger.error(
            `[History] ERROR: Failed to log status transition for order ${orderId}:`,
            error,
          );
          throw error;
        }
      }
    }

    // 8. Deallocate order items
    if (orderItemIds.length > 0) {
      await this.productionRepository.deallocateOrderItems(orderItemIds);
    }

    // 8.5. Capture linked tasting-pack plans before deleting STOCK batch
    const linkedTastingPlans =
      typeof this.prisma?.tastingPackProductionPlan?.findMany === 'function'
        ? await this.prisma.tastingPackProductionPlan.findMany({
            where: {
              productionBatchId: batchId,
              status: { notIn: ['CANCELLED', 'STOCKED'] as any },
            },
            select: { id: true },
          })
        : [];
    const linkedPlanIds = linkedTastingPlans.map((p) => p.id);

    // 9. Delete batch and packaging units
    await this.productionRepository.delete(batchId);

    // 9.5. Reset linked tasting-pack plans to PLANNED (prevents Hook 2 scheduler from silently
    // resurrecting a manually deleted batch while purchase list is still COMPLETED) & revert
    // attached IN_PRODUCTION orders back to PURCHASING.
    if (linkedPlanIds.length > 0) {
      await this.prisma.tastingPackProductionPlan.updateMany({
        where: { id: { in: linkedPlanIds } },
        data: {
          productionBatchId: null,
          status: 'PLANNED' as any,
        },
      });
      if (
        typeof this.prisma.tastingOrderBagAllocation?.findMany === 'function'
      ) {
        const linkedAllocs =
          await this.prisma.tastingOrderBagAllocation.findMany({
            where: {
              linkedProductionPlanId: { in: linkedPlanIds },
              pendingProductionBags: { gt: 0 },
            },
            select: { orderId: true },
          });
        const tastingOrderIds = Array.from(
          new Set(linkedAllocs.map((a) => a.orderId).filter(Boolean)),
        );
        if (tastingOrderIds.length > 0) {
          let ordersToRevert = tastingOrderIds;
          if (typeof this.prisma.order?.findMany === 'function') {
            const matchedOrders = await this.prisma.order.findMany({
              where: {
                id: { in: tastingOrderIds },
                type: 'TASTING_PACK' as any,
                status: 'IN_PRODUCTION' as any,
              },
              select: { id: true },
            });
            ordersToRevert = matchedOrders.map((o) => o.id);
          }
          if (
            ordersToRevert.length > 0 &&
            typeof this.prisma.order?.updateMany === 'function'
          ) {
            const updated = await this.prisma.order.updateMany({
              where: {
                id: { in: ordersToRevert },
                type: 'TASTING_PACK' as any,
                status: 'IN_PRODUCTION' as any,
              },
              data: { status: 'PURCHASING' as any },
            });
            revertedCount += Number(updated?.count ?? 0);
            for (const oid of ordersToRevert) {
              await this.statusHistoryRepository
                .append(
                  oid,
                  OrderStatus.IN_PRODUCTION,
                  OrderStatus.PURCHASING,
                  'staff',
                  null,
                  { batchId, triggeredBy: 'stock_batch_deletion' },
                )
                .catch((err) =>
                  this.logger.warn(
                    `[History] Failed to log tasting order revert ${oid}: ${err?.message ?? err}`,
                  ),
                );
            }
          }
        }
      }
    }

    this.logger.log(
      `Deleted production batch ${batchId}, reverted ${revertedCount} of ${orderIdsArray.length} orders to PURCHASING`,
    );
  }

  /**
   * 优化锅次重量，确保满足最小阈值
   * Phase 8.12.1: 最小锅重强制执行
   * @private
   */
  private optimizePotWeights(
    units: PackagingUnit[],
    minThresholdG: number,
    lossRate: number,
  ): void {
    // 1. 检查：是否需要优化？
    if (units.length < 2) {
      this.logger.warn(`[optimizePotWeights] 只有1锅，无法重新分配`);
      return;
    }

    const lastPot = units[units.length - 1];
    const currentWeight = lastPot.totalProductionG;

    if (currentWeight >= minThresholdG) {
      this.logger.debug(
        `[optimizePotWeights] 最后一锅已满足阈值 (${currentWeight}g >= ${minThresholdG}g)`,
      );
      return;
    }

    // 2. 计算：需要多少重量？
    const deficit = minThresholdG - currentWeight;

    this.logger.log(
      `[optimizePotWeights] 最后一锅缺口 ${deficit}g，开始从前序锅次匀出重量`,
    );

    // 3. 重新分配：从后向前遍历前序锅次
    let remainingDeficit = deficit;

    for (let i = units.length - 2; i >= 0; i--) {
      if (remainingDeficit <= 0) break;

      const sourcePot = units[i];
      const sourceWeight = sourcePot.totalProductionG;

      // 计算最大可转移量：不能让源锅低于最小阈值
      const maxTransferable = sourceWeight - minThresholdG;

      if (maxTransferable <= 0) {
        this.logger.debug(
          `[optimizePotWeights] 锅 ${i + 1} 已达到最小阈值，无法贡献重量`,
        );
        continue;
      }

      // 确定实际转移量
      const transferAmount = Math.min(maxTransferable, remainingDeficit);

      // 执行转移（返回真正转过去的净重，源锅分配不足时会小于 transferAmount）
      const actualTransferAmount = this.transferWeightBetweenPots(
        sourcePot,
        lastPot,
        transferAmount,
        lossRate,
      );

      remainingDeficit -= actualTransferAmount;

      this.logger.debug(
        `[optimizePotWeights] 从锅 ${i + 1} 转移 ${actualTransferAmount.toFixed(2)}g 到最后一锅，剩余缺口 ${remainingDeficit.toFixed(2)}g`,
      );
    }

    // 4. 验证：是否成功达到阈值？
    if (remainingDeficit > 0) {
      this.logger.warn(
        `[optimizePotWeights] 无法完全满足阈值。最后一锅仍缺 ${remainingDeficit}g。` +
          `建议增加批次大小或调整阈值。`,
      );
    } else {
      this.logger.log(
        `[optimizePotWeights] 优化完成。最后一锅重量: ${lastPot.totalProductionG}g (阈值: ${minThresholdG}g)`,
      );
    }
  }

  /**
   * 在两锅之间转移重量，保持 FIFO 分配完整性
   *
   * 注意：跨锅订单（尾部被拆到下一锅的那笔）在目标锅本来就已经有一份分配，
   * 因此转移时必须累加，不能覆盖，否则会凭空丢掉目标锅原有的那部分，
   * 触发"分配总和 ≠ 净重 × 损耗率"的数据完整性校验。
   *
   * @returns 实际转移的净重（分配不足时会小于请求的 transferNetWeightG）
   * @private
   */
  private transferWeightBetweenPots(
    sourcePot: PackagingUnit,
    targetPot: PackagingUnit,
    transferNetWeightG: number,
    lossRate: number,
  ): number {
    // 1. 记录原始净重（真正的赋值放到最后，按实际转移量结算）
    const sourceOriginalWeight = sourcePot.totalProductionG;
    const targetOriginalWeight = targetPot.totalProductionG;

    // 2. 更新生肉重量分配
    const sourceAllocations = (sourcePot as any)
      .rawMaterialAllocations as Record<string, number>;
    const targetAllocations = (targetPot as any)
      .rawMaterialAllocations as Record<string, number>;

    // 计算需要转移的生肉重量（净重 × 损耗率）
    const transferRawWeightG = transferNetWeightG * lossRate;

    // 从源锅转移订单分配到目标锅
    // 策略：从源锅分配的末尾开始转移（保持 FIFO 顺序）
    let transferredRawWeight = 0;
    const fullyTransferredItemIds: string[] = [];
    const targetOrderItemIds = [...targetPot.sourceOrderItemIds];

    const rememberTargetItem = (orderItemId: string) => {
      if (!targetOrderItemIds.includes(orderItemId)) {
        targetOrderItemIds.push(orderItemId);
      }
    };

    // 从后向前遍历源锅的订单项
    for (let i = sourcePot.sourceOrderItemIds.length - 1; i >= 0; i--) {
      if (transferredRawWeight >= transferRawWeightG) break;

      const orderItemId = sourcePot.sourceOrderItemIds[i];
      const rawWeight = sourceAllocations[orderItemId];

      if (rawWeight === undefined) {
        // 分配记录里没有这笔订单，跳过，避免把 NaN/undefined 传下去
        continue;
      }

      if (rawWeight <= transferRawWeightG - transferredRawWeight) {
        // 完全转移：整个订单项
        fullyTransferredItemIds.unshift(orderItemId);
        transferredRawWeight += rawWeight;

        // 目标锅可能已有这笔订单的前半段（跨锅订单），必须累加
        targetAllocations[orderItemId] =
          (targetAllocations[orderItemId] ?? 0) + rawWeight;
        delete sourceAllocations[orderItemId];
        rememberTargetItem(orderItemId);
      } else {
        // 部分转移：拆分订单项
        const partialRawWeight = transferRawWeightG - transferredRawWeight;

        // 减少源锅分配，增加目标锅分配（同样累加，不覆盖）
        sourceAllocations[orderItemId] = rawWeight - partialRawWeight;
        targetAllocations[orderItemId] =
          (targetAllocations[orderItemId] ?? 0) + partialRawWeight;
        rememberTargetItem(orderItemId);

        transferredRawWeight += partialRawWeight;
      }
    }

    // 3. 按实际转移的生肉重量折算净重，保证"分配总和 = 净重 × 损耗率"始终成立
    const actualTransferNetWeightG = transferredRawWeight / lossRate;
    if (Math.abs(actualTransferNetWeightG - transferNetWeightG) > 0.01) {
      this.logger.warn(
        `[transferWeightBetweenPots] 计划转移 ${transferNetWeightG.toFixed(2)}g，` +
          `实际只能转移 ${actualTransferNetWeightG.toFixed(2)}g（源锅分配不足）`,
      );
    }

    // 注意：totalProductionG 在构造函数中是 readonly
    // 但 TypeScript 运行时允许修改对象属性
    (sourcePot as any).totalProductionG =
      sourceOriginalWeight - actualTransferNetWeightG;
    (targetPot as any).totalProductionG =
      targetOriginalWeight + actualTransferNetWeightG;

    // 4. 更新 sourceOrderItemIds 数组
    // 从源锅移除完全转移的订单项
    (sourcePot as any).sourceOrderItemIds = sourcePot.sourceOrderItemIds.filter(
      (id) => !fullyTransferredItemIds.includes(id),
    );

    // 将订单项记到目标锅（去重，避免同一笔订单在锅里出现两次）
    (targetPot as any).sourceOrderItemIds = targetOrderItemIds;

    // 5. 日志记录
    this.logger.debug(
      `[transferWeightBetweenPots] ` +
        `转移 ${actualTransferNetWeightG.toFixed(2)}g 净重 (${transferredRawWeight.toFixed(2)}g 生肉) ` +
        `从锅（原 ${sourceOriginalWeight}g）到锅（原 ${targetOriginalWeight}g）`,
    );

    return actualTransferNetWeightG;
  }
}
