/**
 * Staff Production Application Service
 * Service for WeChat mini-program staff production management operations
 * Different from admin KitchenService - focuses on simplified staff workflow
 */

import {
  Injectable,
  Optional,
  Inject,
  BadRequestException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { ProductionService } from './production.service';
import {
  PurchasingService,
  TASTING_PACK_AUTO_PROD_PORT,
  type TastingPackAutoProductionPort,
} from '../purchasing/purchasing.service';
import type { ProductionBatchRepository } from '../../domain/production/production.repository';
import type { PurchaseListRepository } from '../../domain/purchasing/purchase-list.repository';
import type { OrderRepository } from '../../domain/order/order.repository';
import type { OrderStatusHistoryRepository } from '../../domain/order/order-status-history.repository';
import { ProductionBatch, PackagingUnit } from '../../domain/production';
import type { IngredientsUsageSnapshot } from '../../domain/production/packaging-unit.entity';
import { MAX_RAW_PHOTOS } from '../../domain/production/packaging-unit.entity';
import {
  PackagingUnitStatus,
  ProductionBatchStatus,
} from '../../domain/production/enums';
import { PurchaseListKind, PurchaseListStatus } from '../../domain/purchasing';
import { Order, OrderStatus } from '../../domain';
import { PRODUCTION_BATCH_REPOSITORY } from './production.service';
import { assertPurchaseListsCompleted } from './production-gate';
import { resolveSiblingPotPhotos } from './sibling-pot-photos';
import { PURCHASE_LIST_REPOSITORY } from '../purchasing/purchasing.service.tokens';
import {
  ORDER_REPOSITORY,
  ORDER_STATUS_HISTORY_REPOSITORY,
} from '../order/order.service';
import {
  AutoScheduleDto,
  CompleteProductionDto,
  PackagingUnitDetailDto,
  OrderPackagingInfoDto,
  GetPackagingUnitsDto,
  TodayStatisticsDto,
} from '../../interfaces/dto/production/kitchen.dto';
import type { PrintTaskDto } from '../../interfaces/dto/production/print-task.dto';
import { DateUtil } from '../../utils/date.util';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { PdfGeneratorService } from '../../infrastructure/services/pdf-generator.service';
import { InventoryService } from '../inventory/inventory.service';
import { GlobalConfigService } from '../config/global-config.service';
import { PackagingConsumptionService } from '../inventory/packaging-consumption.service';
import { TastingPackConfigService } from '../tasting-pack/tasting-pack-config.service';
import {
  attachRawPrepHints,
  calculateProductionUsage,
} from './production-ingredient-usage';
import { ProductionSupplementResolverService } from './production-supplement-resolver.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { collectAllergyKeywords } from '../../domain/dog/allergy-keywords';

export type InventoryDeductionStatus = 'DEDUCTED' | 'SKIPPED_OFF' | 'FAILED';
export interface InventoryDeductionResult {
  status: InventoryDeductionStatus;
  message?: string;
}

@Injectable()
export class StaffProductionService {
  private readonly logger = new Logger(StaffProductionService.name);

  constructor(
    private readonly productionService: ProductionService,
    private readonly purchasingService: PurchasingService,
    @Inject(PRODUCTION_BATCH_REPOSITORY)
    private readonly productionRepository: ProductionBatchRepository,
    @Inject(PURCHASE_LIST_REPOSITORY)
    private readonly purchaseListRepository: PurchaseListRepository,
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    private readonly cosService: TencentCosService,
    private readonly pdfGenerator: PdfGeneratorService,
    private readonly inventoryService: InventoryService,
    private readonly globalConfigService: GlobalConfigService,
    @Optional()
    private readonly packagingConsumption?: PackagingConsumptionService,
    @Optional()
    @Inject(TASTING_PACK_AUTO_PROD_PORT)
    private readonly tastingAutoProdPort?: TastingPackAutoProductionPort,
    @Optional()
    @Inject(ORDER_STATUS_HISTORY_REPOSITORY)
    private readonly statusHistoryRepository?: OrderStatusHistoryRepository,
    @Optional()
    private readonly tastingPackConfigService?: TastingPackConfigService,
    @Optional()
    private readonly supplementResolver?: ProductionSupplementResolverService,
    @Optional()
    private readonly prisma?: PrismaService,
  ) {}

  /**
   * Auto-schedule production for today
   * Follows the 07 document batch/pot algorithm (lines 823-926)
   */
  async autoScheduleToday(
    dto: AutoScheduleDto,
    actor?: { userId: string; role: string },
  ): Promise<ProductionBatch> {
    this.logger.log(
      `[AutoSchedule] Starting auto-schedule for ${dto.startDate}`,
    );

    // Step 1: Check if today's purchase list is completed
    // 使用统一的日期工具创建查询范围（中午12点避免时区问题）
    const { start: today, end: tomorrow } = DateUtil.createDateRange(
      dto.startDate,
    );

    this.logger.log(
      `[AutoSchedule] Query range: ${today.toISOString()} to ${tomorrow.toISOString()}`,
    );

    const { list: purchaseLists } = await this.purchaseListRepository.findMany({
      kind: PurchaseListKind.ORDER_DEMAND,
      startDate: today,
      endDate: tomorrow,
    });

    assertPurchaseListsCompleted(purchaseLists as any, dto.startDate);

    this.logger.log(
      `[AutoSchedule] Purchase list check passed for ${dto.startDate}`,
    );

    // Step 2: Use ProductionService.createProductionBatch() which already implements the algorithm
    // The algorithm follows 07 document lines 823-926:
    // - Groups by (recipe_id, version)
    // - Calculates total raw weight with loss rate
    // - Splits by capacity (default_batch_capacity_g)
    // - FIFO allocates orders to pots

    // Passing undefined includes all eligible PURCHASING orders for the date.
    const batch = await this.productionService.createProductionBatch(
      {
        productionDate: dto.startDate,
        orderIds: undefined, // Include all eligible PAID orders
      },
      actor,
    );

    this.logger.log(
      `[AutoSchedule] Created batch ${batch.id} with ${batch.packagingUnits.length} packaging units`,
    );

    return batch;
  }

  /**
   * 按配方算出这一锅的原料应投量。
   *
   * 口径与车间界面一致（详见 production-ingredient-usage.ts）：
   *   食材/包材 = 生料下锅总重（净产出 × 配方损耗率）× 配比%
   *   补剂     = 以本锅生料下锅总重为基数按营养素目标定量（不含补剂损耗率）
   *
   * 为什么不问车间要实际用量：车间端界面本来就不收集逐样实际重量
   * （只报"正常/超出/短缺"），所以这里按配方理论用量落账；
   * 锅级别的实际差异仍然记录在 surplusG / shortageG 上。
   */
  private async buildIngredientsUsageSnapshot(unit: PackagingUnit): Promise<{
    snapshot: IngredientsUsageSnapshot;
    skipped: Array<{ name: string; reason: string }>;
  } | null> {
    const recipeSnapshot = unit.recipeSnapshot as any;
    if (!recipeSnapshot?.items?.length) {
      this.logger.warn(
        `[KitchenService] 锅 ${unit.id} 的配方快照没有配料，无法生成用量快照`,
      );
      return null;
    }

    const usage = calculateProductionUsage({
      recipeSnapshot,
      totalProductionG: unit.totalProductionG,
    });

    const ingredientIds = usage.items.map((item) => item.ingredientId);
    const metaMap =
      typeof (this.inventoryService as any)?.getDeductionMetaMap === 'function'
        ? await this.inventoryService.getDeductionMetaMap(ingredientIds)
        : new Map<
            string,
            {
              consumptionFactor: number;
              baseUnit: string;
              densityGPerMl: number | null;
            }
          >();
    const fallbackFactorMap =
      metaMap.size === 0 &&
      typeof (this.inventoryService as any)?.getConsumptionFactorMap ===
        'function'
        ? await this.inventoryService.getConsumptionFactorMap(ingredientIds)
        : new Map<string, number>();

    const snapshot: IngredientsUsageSnapshot = {};
    for (const item of usage.items) {
      // 保留配方标准量 required_g 供后续盘点学习实耗系数；
      // 按 mL 管理的液体食材（如亚麻籽油）先按密度把克折算为 mL，确保入库、扣料、盘点与采购同单位不叠算密度；
      // 实际扣减量 actual_g = baseRequired × 实耗系数（默认 1.0）。
      const meta = metaMap.get(item.ingredientId);
      const baseRequired =
        item.type === 'FOOD' &&
        meta?.baseUnit === 'ML' &&
        meta.densityGPerMl &&
        meta.densityGPerMl > 0
          ? Number((item.requiredAmount / meta.densityGPerMl).toFixed(3))
          : item.requiredAmount;
      const rawFactor = Number(
        meta?.consumptionFactor ?? fallbackFactorMap.get(item.ingredientId) ?? 1,
      );
      const factor =
        Number.isFinite(rawFactor) && rawFactor > 0 ? rawFactor : 1;
      const existing = snapshot[item.ingredientId];
      // 同一原料在食谱快照中因不同切配/工艺分两行出现时必须累加，避免后行覆盖前行导致完工漏扣库存
      const mergedRequired = existing
        ? Number((existing.required_g + baseRequired).toFixed(3))
        : baseRequired;
      const actualAmount = Number((mergedRequired * factor).toFixed(3));
      snapshot[item.ingredientId] = {
        required_g: mergedRequired,
        actual_g: actualAmount > 0 ? actualAmount : mergedRequired,
        consumption_factor: factor,
      };
    }

    return { snapshot, skipped: usage.skipped };
  }

  /**
   * 按配方扣减原料库存。
   *
   * 由「全局配置 → 完工自动扣减原料库存」控制，**默认关闭**：
   * 开启前需要先盘点一次把账面对齐实际，否则第一次扣完数字对不上，
   * 会让人以为系统算错了。
   *
   * 快照无论开关是否打开都会生成 —— 这样后台的手工补扣随时可用。
   */
  private async deductInventoryIfEnabled(
    unitId: string,
  ): Promise<InventoryDeductionResult> {
    const config = await this.globalConfigService.getGlobalConfig();
    if (!config.autoDeductInventoryOnProduction) {
      this.logger.log(
        `[KitchenService] 锅 ${unitId} 已生成用量快照，但「完工自动扣减原料库存」未开启，暂不扣减`,
      );
      return { status: 'SKIPPED_OFF' };
    }

    try {
      await this.inventoryService.deductFromKitchenTask(unitId);
      await this.markDeductionState(unitId, {
        deductedAt: new Date(),
        error: null,
      });
      this.logger.log(`[KitchenService] 锅 ${unitId} 已按配方扣减原料库存`);
      return { status: 'DEDUCTED' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.markDeductionState(unitId, {
        deductedAt: null,
        error: message,
      });
      this.logger.error(
        `[KitchenService] 锅 ${unitId} 扣减原料库存失败，可在后台补扣：${message}`,
        error as any,
      );
      return { status: 'FAILED', message };
    }
  }

  private async markDeductionState(
    unitId: string,
    state: { deductedAt: Date | null; error: string | null },
  ): Promise<void> {
    const unit = await this.productionRepository.findPackagingUnitById(unitId);
    if (!unit) {
      this.logger.warn(
        `[KitchenService] 锅 ${unitId} 不存在，无法记录扣料状态`,
      );
      return;
    }
    unit.inventoryDeductedAt = state.deductedAt;
    unit.inventoryDeductionError = state.error;
    await this.productionRepository.updatePackagingUnit(unit);
  }

  /**
   * Get packaging units with filtering and pagination
   */
  async getPackagingUnits(query: GetPackagingUnitsDto): Promise<{
    list: PackagingUnitDetailDto[];
    total: number;
  }> {
    const {
      page = 1,
      pageSize = 20,
      status,
      targetDate,
      includeUnfinishedCarryover = false,
    } = query;
    const shouldIncludeUnfinishedCarryover =
      includeUnfinishedCarryover === true ||
      String(includeUnfinishedCarryover) === 'true';

    // Get all packaging units from all batches
    const batches = await this.productionRepository.findAll();
    const productionDateByBatchId = new Map<string, Date>();
    const batchSourceByBatchId = new Map<string, 'ORDER' | 'STOCK'>();
    const batchUnitsByBatchId = new Map<string, PackagingUnit[]>();
    let units: PackagingUnit[] = [];
    batches.forEach((batch) => {
      productionDateByBatchId.set(batch.id, batch.productionDate);
      batchSourceByBatchId.set(
        batch.id,
        (batch as any).source === 'STOCK' ? 'STOCK' : 'ORDER',
      );
      const batchUnits = batch.packagingUnits || [];
      batchUnitsByBatchId.set(batch.id, batchUnits);
      units = units.concat(batchUnits);
    });

    // Filter by target date (via production batch)
    if (targetDate) {
      units = units.filter((unit: PackagingUnit) => {
        const productionDate = productionDateByBatchId.get(unit.productionBatchId);
        const isSelectedDate =
          productionDate && DateUtil.formatDate(productionDate) === targetDate;
        const isUnfinishedCarryover =
          shouldIncludeUnfinishedCarryover &&
          unit.status !== PackagingUnitStatus.COMPLETED;

        return Boolean(isSelectedDate || isUnfinishedCarryover);
      });
    }

    // Filter by status after date/carryover selection.
    if (status) {
      units = units.filter((u: PackagingUnit) => u.status === status);
    }

    // Sort by creation time (newest first)
    units.sort(
      (a: PackagingUnit, b: PackagingUnit) =>
        b.createdAt.getTime() - a.createdAt.getTime(),
    );

    // 锅号与同单共用备餐图必须看「整批全部锅次」，不能只看 status 筛选后的子集：
    // 否则第 1 锅已完工传图、当前筛选「制作中」时，第 2 锅既会错算锅号，也看不到第 1 锅已传的图。
    const relevantBatchIds = new Set(units.map((u) => u.productionBatchId));
    const allUnitsInRelevantBatches: PackagingUnit[] = [];
    for (const batchId of relevantBatchIds) {
      const batchUnits = batchUnitsByBatchId.get(batchId) || [];
      allUnitsInRelevantBatches.push(...batchUnits);
    }

    const orderInfoMap = await this.getOrderPackagingInfoMap(
      allUnitsInRelevantBatches,
    );

    // Calculate pot numbers for each display group.
    // Group by batch, recipe and ingredient source plan so same-recipe orders
    // with different procurement strategies are not presented as one pot series.
    const potNumberMap = new Map<string, number>();
    const totalPotsMap = new Map<string, number>();

    for (const unit of allUnitsInRelevantBatches) {
      const key = this.buildPackagingUnitDisplayGroupKey(
        unit,
        orderInfoMap.get(unit.id) || [],
      );

      if (!totalPotsMap.has(key)) {
        const sameRecipeUnits = allUnitsInRelevantBatches.filter(
          (u: PackagingUnit) =>
            this.buildPackagingUnitDisplayGroupKey(
              u,
              orderInfoMap.get(u.id) || [],
            ) === key,
        );
        totalPotsMap.set(key, sameRecipeUnits.length);
        sameRecipeUnits
          .sort(
            (a: PackagingUnit, b: PackagingUnit) =>
              a.createdAt.getTime() - b.createdAt.getTime(),
          )
          .forEach((u: PackagingUnit, idx: number) => {
            potNumberMap.set(u.id, idx + 1);
          });
      }
    }

    // Calculate pagination
    const total = units.length;
    const startIndex = (page - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    const paginatedUnits = units.slice(startIndex, endIndex);
    const purchaseListsByDate =
      await this.getOrderDemandPurchaseListsByProductionDate(
        paginatedUnits,
        productionDateByBatchId,
      );

    // Convert to DTOs with order information
    const allIngredientIds = Array.from(
      new Set(
        paginatedUnits.flatMap((unit: PackagingUnit) => {
          const items = Array.isArray((unit.recipeSnapshot as any)?.items)
            ? (unit.recipeSnapshot as any).items
            : [];
          return items
            .map((item: any) => item?.ingredient_id || item?.ingredientId)
            .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);
        }),
      ),
    );
    const factorByIngredientId = new Map<string, number>();
    const ingredientPrintMetaById = new Map<
      string,
      {
        cfctClass?: string | null;
        physicalForm?: string | null;
        brand?: string | null;
        productModel?: string | null;
        unitConcentration?: string | null;
      }
    >();
    if (allIngredientIds.length > 0) {
      if (typeof (this.inventoryService as any)?.getDeductionMetaMap === 'function') {
        const metaMap =
          await this.inventoryService.getDeductionMetaMap(allIngredientIds);
        for (const [id, meta] of metaMap.entries()) {
          if (Number.isFinite(meta.consumptionFactor) && meta.consumptionFactor > 0) {
            factorByIngredientId.set(id, meta.consumptionFactor);
          }
          ingredientPrintMetaById.set(id, {
            cfctClass: meta.cfctClass ?? null,
            physicalForm: meta.physicalForm ?? null,
            brand: meta.brand ?? null,
            productModel: (meta as any).productModel ?? null,
            unitConcentration: (meta as any).unitConcentration ?? null,
          });
        }
      } else if (
        typeof (this.inventoryService as any)?.getConsumptionFactorMap === 'function'
      ) {
        const factorMap =
          await this.inventoryService.getConsumptionFactorMap(allIngredientIds);
        for (const [id, factor] of factorMap.entries()) {
          if (Number.isFinite(factor) && factor > 0) {
            factorByIngredientId.set(id, factor);
          }
        }
      }
    }
    const hasStockTask = paginatedUnits.some(
      (unit: PackagingUnit) =>
        batchSourceByBatchId.get(unit.productionBatchId) === 'STOCK',
    );
    let tastingShelfLifeMonths: number | undefined;
    if (hasStockTask && this.tastingPackConfigService) {
      try {
        const config = await this.tastingPackConfigService.getConfig();
        tastingShelfLifeMonths = config.shelfLifeMonths ?? 6;
      } catch {
        tastingShelfLifeMonths = 6;
      }
    }

    const list = await Promise.all(
      paginatedUnits.map(async (unit: PackagingUnit) => {
        const recipeSnapshot = unit.recipeSnapshot as any;

        // Get order items information
        const orderItems = orderInfoMap.get(unit.id) || [];
        const key = this.buildPackagingUnitDisplayGroupKey(unit, orderItems);

        // Convert times to local time
        const createdAt = this.toLocalTime(unit.createdAt);
        const completedAt = unit.completedAt
          ? this.toLocalTime(unit.completedAt)
          : undefined;
        const productionDate = DateUtil.formatDate(
          productionDateByBatchId.get(unit.productionBatchId) ||
            unit.createdAt,
        );
        const productionRecipeSnapshot =
          this.enrichRecipeSnapshotWithProcurementSku({
            recipeSnapshot,
            orderItems,
            purchaseLists: purchaseListsByDate.get(productionDate) || [],
            ingredientPrintMetaById,
          });

        const plannedUsage = calculateProductionUsage({
          recipeSnapshot: productionRecipeSnapshot,
          totalProductionG: unit.totalProductionG,
        });
        const plannedUsageItems = attachRawPrepHints(
          plannedUsage.items,
          factorByIngredientId,
        );

        const siblingPhotos = resolveSiblingPotPhotos({
          unit,
          sameBatchUnits: batchUnitsByBatchId.get(unit.productionBatchId) || [],
          potNumberMap,
        });
        const batchSource =
          batchSourceByBatchId.get(unit.productionBatchId) ?? 'ORDER';
        const isTastingPackTask = batchSource === 'STOCK';
        const isSelfUseOnlyTask =
          !isTastingPackTask &&
          orderItems.length > 0 &&
          orderItems.every((item) => item.isSelfUse === true);
        const requiresPrepPhotos = !isTastingPackTask && !isSelfUseOnlyTask;
        const stockPortionPlan =
          isTastingPackTask && (unit as any).stockPortionPlan
            ? ((unit as any).stockPortionPlan as {
                packageSpecG: number;
                packageCount: number;
              })
            : null;

        return {
          id: unit.id,
          productionBatchId: unit.productionBatchId, // 添加批次ID用于删除操作
          batchSource,
          isTastingPackTask,
          isSelfUseOnlyTask,
          stockPortionPlan,
          requiresPrepPhotos,
          ...(isTastingPackTask && tastingShelfLifeMonths !== undefined
            ? { tastingShelfLifeMonths }
            : {}),
          recipeName: recipeSnapshot.name,
          recipeVersion: recipeSnapshot.version,
          totalProductionG: unit.totalProductionG,
          status: unit.status,
          orderItems,
          currentPotNumber: potNumberMap.get(unit.id) || 1,
          totalPots: totalPotsMap.get(key) || 1,
          productionDate,
          createdAt,
          completedAt,
          resultStatus: unit.resultStatus || undefined,
          actualOutputG: unit.actualOutputG ?? undefined,
          surplusG: unit.surplusG,
          shortageG: unit.shortageG,
          resultPhotoUrls: unit.resultPhotoUrls || [],
          photosRaw: unit.photosRaw || [],
          sharedSiblingPhotos: siblingPhotos.sharedSiblingPhotos,
          sharedPhotoSourcePotNumbers:
            siblingPhotos.sharedPhotoSourcePotNumbers,
          photosSatisfiedBySibling: siblingPhotos.photosSatisfiedBySibling,
          ingredientsUsageSnapshot: unit.ingredientsUsageSnapshot,
          plannedIngredientsUsage: plannedUsageItems,
          plannedFoodInputWeightG: plannedUsage.foodInputWeightG,
          supplementSwitches: Array.isArray(
            (productionRecipeSnapshot as any)?._productionSupplementSwitches,
          )
            ? (productionRecipeSnapshot as any)._productionSupplementSwitches.map(
                (sw: any) => ({
                  fromName: String(sw?.fromName || ''),
                  toName: String(sw?.toName || ''),
                  ...(sw?.reason ? { reason: String(sw.reason) } : {}),
                }),
              )
            : undefined,
          recipeSnapshot: productionRecipeSnapshot, // 添加完整的食谱快照（包含原料列表和生产/采购SKU）
        } as PackagingUnitDetailDto;
      }),
    );

    return { list, total };
  }

  /**
   * Get order packaging information for a packaging unit
   */
  private async getOrderPackagingInfo(
    unit: PackagingUnit,
  ): Promise<OrderPackagingInfoDto[]> {
    const infoMap = await this.getOrderPackagingInfoMap([unit]);
    return infoMap.get(unit.id) || [];
  }

  private async getOrderPackagingInfoMap(
    units: PackagingUnit[],
  ): Promise<Map<string, OrderPackagingInfoDto[]>> {
    const result = new Map<string, OrderPackagingInfoDto[]>();
    const requestedOrderItemIds = new Set<string>();

    for (const unit of units) {
      result.set(unit.id, []);
      for (const orderItemId of unit.sourceOrderItemIds || []) {
        requestedOrderItemIds.add(orderItemId);
      }
    }

    if (requestedOrderItemIds.size === 0) {
      return result;
    }

    // Get all orders that could be associated with production tasks (all except CANCELLED and INIT)
    // Orders can transition through: PAID -> PURCHASING -> IN_PRODUCTION -> FREEZING -> SHIPPED -> COMPLETED/AFTERSALE
    const orderStatuses = [
      OrderStatus.PAID,
      OrderStatus.PURCHASING,
      OrderStatus.IN_PRODUCTION,
      OrderStatus.FREEZING,
      OrderStatus.SHIPPED,
      OrderStatus.COMPLETED,
      OrderStatus.AFTERSALE,
    ];

    // Fetch all orders in these statuses
    const allOrders = await Promise.all(
      orderStatuses.map((status) => this.orderRepository.findByStatus(status)),
    );

    // Flatten the array of arrays
    const orders = allOrders.flat();

    // P1-5：批量读取关联狗狗档案的有效过敏原（过滤 RULED_OUT 与占位词），让厨房看板不依赖备注也能亮过敏红标
    const dogAllergensByDogId = new Map<string, string[]>();
    const targetDogIds = Array.from(
      new Set(
        orders
          .filter((o) => o.items.some((it) => requestedOrderItemIds.has(it.id)))
          .map((o) => o.dogId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (
      targetDogIds.length > 0 &&
      typeof this.prisma?.dog?.findMany === 'function'
    ) {
      const dogRows = await this.prisma.dog.findMany({
        where: { id: { in: targetDogIds } },
        select: {
          id: true,
          allergyFoods: true,
          allergyRecords: {
            where: { certainty: { not: 'RULED_OUT' } },
            select: { allergen: true },
          },
        },
      });
      for (const dog of dogRows) {
        const terms = collectAllergyKeywords({
          allergyFoods: dog.allergyFoods,
          allergens: (dog.allergyRecords || []).map((r) => r.allergen),
        });
        if (terms.length > 0) {
          dogAllergensByDogId.set(dog.id, terms);
        }
      }
    }

    const infoByOrderItemId = new Map<string, OrderPackagingInfoDto>();

    for (const order of orders) {
      const dogAllergens = order.dogId
        ? dogAllergensByDogId.get(order.dogId)
        : undefined;
      for (const item of order.items) {
        if (requestedOrderItemIds.has(item.id)) {
          // 🔧 修复：从order.dog和order.address获取真实数据
          infoByOrderItemId.set(item.id, {
            orderId: order.id,
            orderItemId: item.id,
            orderNo: order.orderNo ?? undefined,
            dogName: order.dog?.name || '未知狗狗', // ✅ 使用真实狗狗名称
            packageSpecG: item.packageSpecG,
            packageCount: item.packageCount,
            packagePlan: item.packagePlan ?? null,
            recipientName: order.address?.recipientName, // ✅ 收货人姓名
            recipientCity: order.address?.region?.city, // ✅ 收货城市
            adminRemark: order.adminRemark ?? undefined,
            // 顾客自己填的备注：车间与打印版必须能看到，别只留在客服后台
            customerNote: item.customRequirements ?? undefined,
            completedAt: order.completedAt
              ? this.toLocalTime(order.completedAt)
              : undefined,
            isSelfUse: Boolean(order.isSelfUse),
            requiresSousVide: Boolean(order.requiresSousVide),
            ...(dogAllergens && dogAllergens.length > 0
              ? { dogAllergens }
              : {}),
          });
        }
      }
    }

    for (const unit of units) {
      const unitOrderItems: OrderPackagingInfoDto[] = [];
      for (const orderItemId of unit.sourceOrderItemIds || []) {
        const info = infoByOrderItemId.get(orderItemId);
        if (info) {
          unitOrderItems.push(info);
        }
      }
      result.set(unit.id, unitOrderItems);
    }

    return result;
  }

  private async getOrderDemandPurchaseListsByProductionDate(
    units: PackagingUnit[],
    productionDateByBatchId: Map<string, Date>,
  ): Promise<Map<string, any[]>> {
    const dateStrings = Array.from(
      new Set(
        units
          .map((unit) =>
            DateUtil.formatDate(
              productionDateByBatchId.get(unit.productionBatchId) ||
                unit.createdAt,
            ),
          )
          .filter(Boolean),
      ),
    );

    const entries = await Promise.all(
      dateStrings.map(async (dateString) => {
        const { start, end } = DateUtil.createDateRange(dateString);
        const { list } = await this.purchaseListRepository.findMany({
          kind: PurchaseListKind.ORDER_DEMAND,
          startDate: start,
          endDate: end,
        });
        return [dateString, list] as const;
      }),
    );

    return new Map(entries);
  }

  private enrichRecipeSnapshotWithProcurementSku(params: {
    recipeSnapshot: any;
    orderItems: OrderPackagingInfoDto[];
    purchaseLists: any[];
    ingredientPrintMetaById?: Map<
      string,
      {
        cfctClass?: string | null;
        physicalForm?: string | null;
        brand?: string | null;
        productModel?: string | null;
        unitConcentration?: string | null;
      }
    >;
  }): any {
    const items = Array.isArray(params.recipeSnapshot?.items)
      ? params.recipeSnapshot.items
      : [];

    if (items.length === 0) {
      return params.recipeSnapshot;
    }

    const orderIds = new Set(
      params.orderItems.map((item) => item.orderId).filter(Boolean),
    );
    const relevantPurchaseItems = params.purchaseLists
      .filter((list) => {
        const sourceOrderIds = Array.isArray(list.sourceOrderIds)
          ? list.sourceOrderIds
          : [];

        return (
          sourceOrderIds.length === 0 ||
          sourceOrderIds.some((orderId: string) => orderIds.has(orderId))
        );
      })
      .flatMap((list) =>
        (Array.isArray(list.items) ? list.items : []).map((item: any) => ({
          ...item,
          __listCreatedAt: list.createdAt,
        })),
      );

    return {
      ...params.recipeSnapshot,
      items: items.map((item: any) => {
        const ingredientId = item.ingredient_id || item.ingredientId;
        const printMeta = ingredientId
          ? params.ingredientPrintMetaById?.get(ingredientId)
          : undefined;
        const baseMetaPatch = {
          ...(printMeta?.cfctClass && !item.cfctClass && !item.cfct_class
            ? { cfctClass: printMeta.cfctClass }
            : {}),
          ...(printMeta?.physicalForm &&
          !item.physicalForm &&
          !item.physical_form
            ? { physicalForm: printMeta.physicalForm }
            : {}),
          ...(printMeta?.brand &&
          !item.procurementSkuBrand &&
          !item.procurement_sku_brand &&
          !item.brand
            ? { brand: printMeta.brand }
            : {}),
          ...(printMeta?.productModel &&
          !item.procurementSkuProductModel &&
          !item.procurement_sku_product_model &&
          !item.productModel
            ? { productModel: printMeta.productModel }
            : {}),
          ...(printMeta?.unitConcentration &&
          !item.unitConcentration &&
          !item.unit_concentration
            ? {
                unitConcentration: printMeta.unitConcentration,
                unit_concentration: printMeta.unitConcentration,
              }
            : {}),
          ...(item.auto_switched_from?.name && !item.autoSwitchedFromName
            ? { autoSwitchedFromName: item.auto_switched_from.name }
            : {}),
        };

        if (relevantPurchaseItems.length === 0) {
          return Object.keys(baseMetaPatch).length > 0
            ? { ...item, ...baseMetaPatch }
            : item;
        }

        const candidates = relevantPurchaseItems.filter(
          (purchaseItem: any) => purchaseItem.ingredientId === ingredientId,
        );
        const selectedPurchaseItem =
          this.selectPurchaseItemForProduction(candidates);

        const selectedSku =
          this.getPurchaseItemProcurementSku(selectedPurchaseItem);
        const procurementSkuName =
          this.getPurchaseItemProcurementSkuName(selectedPurchaseItem);

        if (!selectedPurchaseItem || !procurementSkuName) {
          return Object.keys(baseMetaPatch).length > 0
            ? { ...item, ...baseMetaPatch }
            : item;
        }

        const procurementSkuBrand =
          this.getFirstPrintablePurchaseMetadata(
            selectedPurchaseItem.brand,
            selectedSku?.brand,
            selectedPurchaseItem.ingredient?.brand,
            printMeta?.brand,
          ) || undefined;
        const procurementSkuPurchaseChannel =
          this.getFirstPrintablePurchaseMetadata(
            selectedPurchaseItem.purchaseChannel,
            selectedSku?.purchaseChannel,
            selectedPurchaseItem.ingredient?.purchaseChannel,
          ) || undefined;
        const procurementSkuProductModel =
          this.getFirstPrintablePurchaseMetadata(
            selectedPurchaseItem.productModel,
            selectedSku?.productModel,
            selectedPurchaseItem.ingredient?.productModel,
          ) || undefined;

        return {
          ...item,
          ...baseMetaPatch,
          standardIngredientName: item.standardIngredientName || item.name,
          procurementSkuId: selectedPurchaseItem.procurementSkuId || undefined,
          procurementSkuName,
          procurementSkuBrand,
          procurementSkuPurchaseChannel,
          procurementSkuProductModel,
          procurement_sku_id: selectedPurchaseItem.procurementSkuId || undefined,
          procurement_sku_name: procurementSkuName,
          procurement_sku_brand: procurementSkuBrand,
          procurement_sku_purchase_channel: procurementSkuPurchaseChannel,
          procurement_sku_product_model: procurementSkuProductModel,
        };
      }),
    };
  }

  /**
   * 从候选采购明细里挑一条用于打印/展示。
   * 口径：最近一次采购（同一制作日期下，后建的清单更晚），不再看来源等级。
   */
  private selectPurchaseItemForProduction(candidates: any[]): any | undefined {
    const validCandidates = candidates.filter((candidate) =>
      this.hasPrintablePurchaseMetadata(candidate),
    );

    if (validCandidates.length <= 1) {
      return validCandidates[0];
    }

    return [...validCandidates].sort((left, right) => {
      const leftTime = left.__listCreatedAt
        ? new Date(left.__listCreatedAt).getTime()
        : 0;
      const rightTime = right.__listCreatedAt
        ? new Date(right.__listCreatedAt).getTime()
        : 0;

      if (leftTime !== rightTime) {
        return rightTime - leftTime;
      }

      return this.getPurchaseItemProcurementSkuName(left).localeCompare(
        this.getPurchaseItemProcurementSkuName(right),
        'zh-Hans-CN',
      );
    })[0];
  }

  private getPurchaseItemProcurementSku(purchaseItem: any): any | null {
    const procurementSkus = purchaseItem?.ingredient?.procurementSkus || [];
    const exactMatch = procurementSkus.find(
      (item: any) => item.id === purchaseItem?.procurementSkuId,
    );

    if (exactMatch) {
      return exactMatch;
    }

    return procurementSkus.length === 1 ? procurementSkus[0] : null;
  }

  private getPurchaseItemProcurementSkuName(purchaseItem: any): string {
    return (
      this.getFirstPrintablePurchaseMetadata(
        purchaseItem?.procurementSkuName,
        this.getPurchaseItemProcurementSku(purchaseItem)?.name,
        purchaseItem?.ingredientName,
      ) || ''
    );
  }

  private hasPrintablePurchaseMetadata(purchaseItem: any): boolean {
    return Boolean(
      this.getPurchaseItemProcurementSkuName(purchaseItem) ||
        this.getFirstPrintablePurchaseMetadata(
          purchaseItem?.brand,
          purchaseItem?.purchaseChannel,
          purchaseItem?.productModel,
          purchaseItem?.ingredient?.brand,
          purchaseItem?.ingredient?.purchaseChannel,
          purchaseItem?.ingredient?.productModel,
        ),
    );
  }

  private getFirstPrintablePurchaseMetadata(...values: unknown[]): string {
    const value = values.find((item) => {
      const text = String(item || '').trim();
      return text.length > 0 && !this.isBlankPurchaseMetadata(text);
    });

    return typeof value === 'string' ? value.trim() : '';
  }

  private isBlankPurchaseMetadata(value: string): boolean {
    return ['无', '暂无', '-', '/', '／', 'null', 'undefined'].includes(
      value.trim(),
    );
  }

  private buildPackagingUnitDisplayGroupKey(
    unit: PackagingUnit,
    orderItems: OrderPackagingInfoDto[],
  ): string {
    const recipeId = (unit.recipeSnapshot as any).id || 'unknown-recipe';

    return `${unit.productionBatchId}-${recipeId}`;
  }

  /**
   * 校验一张订单下的【全部】OrderItem 对应的所有 PackagingUnit 锅次均已 COMPLETED。
   * 多食谱合并预定的鲜食单会拆成多道食谱锅次（甚至跨批次），必须所有锅全部做完才允许转 FREEZING，
   * 防止做完第 1 道食谱就提前进入待发货导致漏发。
   */
  private async areAllOrderItemsCompletedAcrossBatches(
    order: Order,
    currentBatch: ProductionBatch | null,
  ): Promise<boolean> {
    const orderItemIds = (order.items || []).map((item) => item.id);
    if (orderItemIds.length === 0) return false;
    const orderItemIdSet = new Set(orderItemIds);

    const collectUnits = (units: PackagingUnit[]) =>
      units.filter((packagingUnit) =>
        (packagingUnit.sourceOrderItemIds || []).some((orderItemId) =>
          orderItemIdSet.has(orderItemId),
        ),
      );

    let relatedUnits = currentBatch
      ? collectUnits(currentBatch.packagingUnits || [])
      : [];

    const coveredItemIds = new Set<string>();
    for (const u of relatedUnits) {
      for (const itemId of u.sourceOrderItemIds || []) {
        if (orderItemIdSet.has(itemId)) coveredItemIds.add(itemId);
      }
    }

    // 若当前批次未覆盖该订单的全部明细（如跨批次排产），兜底扫描全部批次
    if (
      coveredItemIds.size < orderItemIdSet.size &&
      typeof this.productionRepository.findAll === 'function'
    ) {
      const allBatches = await this.productionRepository.findAll();
      const allUnits = allBatches.flatMap((b) => b.packagingUnits || []);
      relatedUnits = collectUnits(allUnits);
      coveredItemIds.clear();
      for (const u of relatedUnits) {
        for (const itemId of u.sourceOrderItemIds || []) {
          if (orderItemIdSet.has(itemId)) coveredItemIds.add(itemId);
        }
      }
    }

    if (relatedUnits.length === 0) return false;
    if (coveredItemIds.size < orderItemIdSet.size) return false;

    return relatedUnits.every(
      (packagingUnit) =>
        packagingUnit.status === PackagingUnitStatus.COMPLETED,
    );
  }

  /**
   * Start production task
   */
  async startProductionTask(unitId: string): Promise<PackagingUnit> {
    const unit = await this.productionRepository.findPackagingUnitById(unitId);

    if (!unit) {
      throw new NotFoundException(`Production task not found: ${unitId}`);
    }

    if (unit.status !== PackagingUnitStatus.PENDING) {
      throw new BadRequestException(
        `Can only start PENDING tasks. Current status: ${unit.status}`,
      );
    }

    unit.transitionTo(PackagingUnitStatus.IN_PROGRESS);
    const updated = await this.productionRepository.updatePackagingUnit(unit);

    this.logger.log(`[KitchenService] Started production task ${unitId}`);
    return updated;
  }

  /**
   * Upload production photos (preparation photos only)
   * 支持累加模式：每次调用追加新照片到现有列表
   */
  async uploadProductionPhotos(
    unitId: string,
    photoUrls: string[],
  ): Promise<PackagingUnit> {
    const unit = await this.productionRepository.findPackagingUnitById(unitId);

    if (!unit) {
      throw new NotFoundException(`Production task not found: ${unitId}`);
    }

    if (unit.status !== PackagingUnitStatus.IN_PROGRESS) {
      throw new BadRequestException(
        `Can only upload photos to IN_PROGRESS tasks. Current status: ${unit.status}`,
      );
    }

    // Validate photo count per upload (支持 1-5 张照片的累加上传)
    if (photoUrls.length === 0 || photoUrls.length > MAX_RAW_PHOTOS) {
      throw new BadRequestException(
        `每次最多上传 ${MAX_RAW_PHOTOS} 张照片，本次 ${photoUrls.length} 张`,
      );
    }

    // Auto-cleanup: Check if existing photos in database are valid
    const existingPhotos = unit.photosRaw || [];
    if (existingPhotos.length > 0) {
      this.logger.log(
        `[KitchenService] Checking ${existingPhotos.length} existing photos for validity...`,
      );

      const validPhotos: string[] = [];
      const invalidPhotos: string[] = [];

      for (const photoUrl of existingPhotos) {
        const exists = await this.cosService.checkFileExists(photoUrl);
        if (exists) {
          validPhotos.push(photoUrl);
        } else {
          invalidPhotos.push(photoUrl);
        }
      }

      if (invalidPhotos.length > 0) {
        this.logger.log(
          `[KitchenService] Found ${invalidPhotos.length} invalid photos, removing from database...`,
        );
        this.logger.log(
          `[KitchenService] Invalid photos: ${invalidPhotos.join(', ')}`,
        );

        // Update unit with only valid photos
        unit.photosRaw = validPhotos;
        await this.productionRepository.updatePackagingUnit(unit);

        this.logger.log(
          `[KitchenService] Cleaned database. Valid photos: ${validPhotos.length}, Removed: ${invalidPhotos.length}`,
        );
      } else {
        this.logger.log(`[KitchenService] All existing photos are valid`);
      }
    }

    // 累计张数超限要在写库前拦住，并给出员工看得懂的中文提示。
    // 否则 domain 层会抛 ValidationError，被全局兜底成 500，
    // 员工端只能看到「上传失败: 500」，不知道是张数到了上限。
    const currentPhotoCount = (unit.photosRaw || []).length;
    if (currentPhotoCount + photoUrls.length > MAX_RAW_PHOTOS) {
      throw new BadRequestException(
        `备料照片最多 ${MAX_RAW_PHOTOS} 张，已经上传 ${currentPhotoCount} 张`,
      );
    }

    // Update photosRaw field using domain method (累加模式，触发状态转换)
    const shouldTrigger = unit.uploadPhotos(photoUrls);
    const updated = await this.productionRepository.updatePackagingUnit(unit);

    // Trigger order status transitions on first upload (only when ALL order items' pots are completed)
    if (shouldTrigger && unit.sourceOrderItemIds.length > 0) {
      const currentBatch = await this.productionRepository.findById(
        unit.productionBatchId,
      );
      // Get all affected orders from sourceOrderItemIds
      const orderItems = await this.productionRepository.findOrderItemsByIds(
        unit.sourceOrderItemIds,
      );
      const uniqueOrderIds = [
        ...new Set(orderItems.map((item) => item.orderId)),
      ];

      this.logger.log(
        `[KitchenService] Processing ${uniqueOrderIds.length} affected orders for unit ${unitId}`,
      );

      let transitionedCount = 0;
      let skippedCount = 0;

      for (const orderId of uniqueOrderIds) {
        try {
          const order = await this.orderRepository.findById(orderId);

          if (!order) {
            this.logger.warn(`[KitchenService] Order not found: ${orderId}`);
            skippedCount++;
            continue;
          }

          // Only transition IN_PRODUCTION orders to FREEZING when every order item pot is completed.
          // NOTE: NEVER auto-complete self-use orders here! Auto-complete MUST only happen in
          // completeProductionTask after full pot completion and inventory deduction.
          if (order.status === OrderStatus.IN_PRODUCTION) {
            const allDone = await this.areAllOrderItemsCompletedAcrossBatches(
              order,
              currentBatch,
            );
            if (!allDone) {
              skippedCount++;
              this.logger.log(
                `[KitchenService] Order ${orderId} skipped on photo upload (not all order items completed)`,
              );
              continue;
            }
            order.markAsFreezing();
            await this.orderRepository.save(order);
            if (this.packagingConsumption) {
              try {
                await this.packagingConsumption.consumeFreshInnerPackagingForOrder(
                  order.id,
                  null,
                );
              } catch (pkgErr) {
                this.logger.error(
                  `[KitchenService] 上传照片推进急冻后，鲜食订单 ${order.id} 扣内包装失败`,
                  pkgErr as any,
                );
              }
            }
            transitionedCount++;
            this.logger.log(
              `[KitchenService] Order ${orderId} transitioned to FREEZING`,
            );
          } else {
            skippedCount++;
            this.logger.log(
              `[KitchenService] Order ${orderId} skipped (status: ${order.status})`,
            );
          }
        } catch (error) {
          this.logger.error(
            `[KitchenService] Error processing order ${orderId}:`,
            error,
          );
          skippedCount++;
        }
      }

      this.logger.log(
        `[KitchenService] Uploaded ${photoUrls.length} photos for task ${unitId}: ` +
          `${transitionedCount} orders → FREEZING, ${skippedCount} orders skipped`,
      );
    } else {
      this.logger.log(
        `[KitchenService] Uploaded ${photoUrls.length} photos for task ${unitId} (no order transition needed)`,
      );
    }

    return updated;
  }

  /**
   * Complete production task
   */
  async completeProductionTask(
    unitId: string,
    dto: CompleteProductionDto = {},
    actorId?: string,
  ): Promise<{
    unit: PackagingUnit;
    deduction: InventoryDeductionResult;
  }> {
    const unit = await this.productionRepository.findPackagingUnitById(unitId);

    if (!unit) {
      throw new NotFoundException(`Production task not found: ${unitId}`);
    }

    if (unit.status !== PackagingUnitStatus.IN_PROGRESS) {
      throw new BadRequestException(
        `Can only complete IN_PROGRESS tasks. Current status: ${unit.status}`,
      );
    }

    // Check if photos are uploaded (optional based on requirements)
    // For now, we'll allow completion without photos

    unit.recordProductionResult({
      resultStatus: dto.resultStatus || 'NORMAL',
      surplusG: dto.surplusG,
      shortageG: dto.shortageG,
      resultPhotoUrls: dto.resultPhotoUrls,
    });

    // 生成「这一锅用了多少原料」的快照。
    //
    // 之前这条路**根本没有这一步**：车间在小程序里完工后，锅上没有用量快照，
    // 于是一不会扣原料库存、二连后台手工补扣都做不了（补扣要求快照存在）。
    // 现在按车间界面一致的口径算出来落库 —— 界面显示多少，系统就扣多少。
    const usage = await this.buildIngredientsUsageSnapshot(unit);
    if (usage) {
      unit.ingredientsUsageSnapshot = usage.snapshot;
      if (usage.skipped.length > 0) {
        this.logger.warn(
          `[KitchenService] 锅 ${unitId} 有 ${usage.skipped.length} 种原料算不出应投量，已跳过扣减：` +
            usage.skipped.map((item) => `${item.name}（${item.reason}）`).join('；'),
        );
      }
    }

    unit.completedBy = actorId ?? null;
    unit.transitionTo(PackagingUnitStatus.COMPLETED);
    const updated = await this.productionRepository.updatePackagingUnit(unit);

    this.logger.log(`[KitchenService] Completed production task ${unitId}`);

    // 备货锅（试吃装）分装完工时扣真空袋 + 产品标签（每袋 1 张）；优先按实际产出袋数扣，失败只记日志不阻断完工
    if (this.packagingConsumption) {
      const stockPlan = (updated as any).stockPortionPlan as
        | { packageSpecG?: number; packageCount?: number }
        | null
        | undefined;
      const specG = Number(stockPlan?.packageSpecG) || 100;
      const defaultBags =
        Number(stockPlan?.packageCount) ||
        Math.max(1, Math.round((updated.actualOutputG ?? updated.totalProductionG) / specG));
      const actualBags =
        typeof (dto as any).actualBags === 'number' &&
        Number.isFinite((dto as any).actualBags) &&
        (dto as any).actualBags >= 1
          ? Math.floor((dto as any).actualBags)
          : defaultBags;
      try {
        await this.packagingConsumption.consumeForPackagingUnit(
          updated,
          actorId,
          { actualBags },
        );
      } catch (error) {
        this.logger.error(
          `[KitchenService] 备货锅 ${updated.id} 扣包材失败`,
          error as any,
        );
      }
    }

    // 按配方扣减原料库存（默认关闭：开启前需先盘点，避免账面与实际不符时误判）
    const deduction = await this.deductInventoryIfEnabled(updated.id);
    if (deduction.status === 'DEDUCTED') {
      updated.inventoryDeductedAt = new Date();
      updated.inventoryDeductionError = null;
    } else if (deduction.status === 'FAILED') {
      updated.inventoryDeductedAt = null;
      updated.inventoryDeductionError = deduction.message ?? null;
    }

    const batch = await this.productionRepository.findById(
      unit.productionBatchId,
    );

    // 试吃装制作锅次（STOCK）：免除备料照片必填门禁，完工自动入库并唤醒排队订单推进至 FREEZING
    if (batch && (batch as any).source === 'STOCK' && this.tastingAutoProdPort) {
      const stockPlan = (unit as any).stockPortionPlan as
        | { packageSpecG?: number; packageCount?: number }
        | null
        | undefined;
      const specG = Number(stockPlan?.packageSpecG) || 100;
      const defaultBags =
        Number(stockPlan?.packageCount) ||
        Math.max(1, Math.round((unit.actualOutputG ?? unit.totalProductionG) / specG));
      const actualBags =
        typeof (dto as any).actualBags === 'number' &&
        Number.isFinite((dto as any).actualBags) &&
        (dto as any).actualBags >= 1
          ? Math.floor((dto as any).actualBags)
          : defaultBags;
      const recipeSnap = (unit.recipeSnapshot ?? {}) as Record<string, any>;
      const recipeId = String(recipeSnap.recipeId || recipeSnap.id || '');
      if (recipeId) {
        try {
          await this.tastingAutoProdPort.onStockUnitCompleted({
            productionBatchId: batch.id,
            productionUnitId: updated.id,
            recipeId,
            actualBags,
            productionPlanId: (batch as any).tastingPackProductionPlanId ?? null,
            operatorId: actorId ?? null,
          });
        } catch (error) {
          this.logger.error(
            `[KitchenService] 试吃装制作锅 ${updated.id} 完工自动入库失败: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    }

    // Update order status: IN_PRODUCTION → FREEZING (制作中 → 急冻中待发货)
    if (unit.sourceOrderItemIds.length > 0) {
      const orderItems = await this.productionRepository.findOrderItemsByIds(
        unit.sourceOrderItemIds,
      );
      const uniqueOrderIds = [
        ...new Set(orderItems.map((item) => item.orderId)),
      ];

      this.logger.log(
        `[KitchenService] Processing ${uniqueOrderIds.length} affected orders for unit ${unitId}`,
      );

      let transitionedCount = 0;
      let skippedCount = 0;

      for (const orderId of uniqueOrderIds) {
        try {
          const order = await this.orderRepository.findById(orderId);

          if (!order) {
            this.logger.warn(`[KitchenService] Order not found: ${orderId}`);
            skippedCount++;
            continue;
          }

          // Transition IN_PRODUCTION orders to FREEZING; self-use orders (whether IN_PRODUCTION
          // or already FREEZING from photo upload) auto-complete to COMPLETED ONLY when ALL
          // packaging units across batches for this order are completed (and after deduction).
          if (
            order.status === OrderStatus.IN_PRODUCTION ||
            (order.status === OrderStatus.FREEZING && order.isSelfUse)
          ) {
            const allDone = await this.areAllOrderItemsCompletedAcrossBatches(
              order,
              batch,
            );
            if (!allDone) {
              skippedCount++;
              this.logger.log(
                `[KitchenService] Order ${orderId} skipped (not all packaging units completed)`,
              );
              continue;
            }

            if (order.status === OrderStatus.IN_PRODUCTION) {
              order.markAsFreezing();
              if (this.statusHistoryRepository) {
                await this.statusHistoryRepository.append(
                  order.id,
                  OrderStatus.IN_PRODUCTION,
                  OrderStatus.FREEZING,
                  'system',
                  null,
                  {
                    triggeredBy: 'production_task_completed',
                    unitId: updated.id,
                    batchId: unit.productionBatchId,
                  },
                );
              }
            }

            if (order.isSelfUse && order.status === OrderStatus.FREEZING) {
              order.markAsNoShippingRequired();
              await this.orderRepository.save(order);
              if (this.statusHistoryRepository) {
                await this.statusHistoryRepository.append(
                  order.id,
                  OrderStatus.FREEZING,
                  OrderStatus.COMPLETED,
                  'system',
                  null,
                  {
                    triggeredBy: 'self_use_auto_complete',
                    unitId: updated.id,
                    batchId: unit.productionBatchId,
                  },
                );
              }
              if (this.packagingConsumption) {
                try {
                  await this.packagingConsumption.consumeFreshInnerPackagingForOrder(
                    order.id,
                    actorId ?? null,
                  );
                } catch (pkgErr) {
                  this.logger.error(
                    `[KitchenService] 鲜食自用订单 ${order.id} 完工扣内包装失败`,
                    pkgErr as any,
                  );
                }
              }
              transitionedCount++;
              this.logger.log(
                `[KitchenService] Self-use order ${orderId} auto-completed (FREEZING → COMPLETED)`,
              );
            } else {
              await this.orderRepository.save(order);
              if (this.packagingConsumption) {
                try {
                  await this.packagingConsumption.consumeFreshInnerPackagingForOrder(
                    order.id,
                    actorId ?? null,
                  );
                } catch (pkgErr) {
                  this.logger.error(
                    `[KitchenService] 鲜食订单 ${order.id} 完工扣内包装失败`,
                    pkgErr as any,
                  );
                }
              }
              transitionedCount++;
              this.logger.log(
                `[KitchenService] Order ${orderId} transitioned to FREEZING`,
              );
            }
          } else if (
            order.status === OrderStatus.FREEZING &&
            !order.isSelfUse &&
            this.packagingConsumption
          ) {
            // 兜底：若订单在上传照片或手工标记急冻时已进入 FREEZING，完工时幂等补扣内包装（唯一约束防重）
            const allDone = await this.areAllOrderItemsCompletedAcrossBatches(
              order,
              batch,
            );
            if (allDone) {
              try {
                await this.packagingConsumption.consumeFreshInnerPackagingForOrder(
                  order.id,
                  actorId ?? null,
                );
              } catch (pkgErr) {
                this.logger.error(
                  `[KitchenService] 鲜食订单 ${order.id} 完工兜底扣内包装失败`,
                  pkgErr as any,
                );
              }
            }
            skippedCount++;
          } else {
            skippedCount++;
            this.logger.log(
              `[KitchenService] Order ${orderId} skipped (status: ${order.status})`,
            );
          }
        } catch (error) {
          this.logger.error(
            `[KitchenService] Error processing order ${orderId}:`,
            error,
          );
          skippedCount++;
        }
      }

      this.logger.log(
        `[KitchenService] Completed task ${unitId}: ` +
          `${transitionedCount} orders → FREEZING, ${skippedCount} orders skipped`,
      );
    }

    // Check if all units in the batch are completed
    if (batch && batch.status === ProductionBatchStatus.IN_PRODUCTION) {
      await this.productionService.checkAndCompleteBatch(
        unit.productionBatchId,
      );
    }

    return { unit: updated, deduction };
  }

  /**
   * 补扣：已完工但扣料失败/未扣的锅，重跑一次扣料。
   */
  async retryInventoryDeduction(unitId: string): Promise<{
    unit: PackagingUnit;
    deduction: InventoryDeductionResult;
  }> {
    const unit = await this.productionRepository.findPackagingUnitById(unitId);
    if (!unit) {
      throw new NotFoundException(`Production task not found: ${unitId}`);
    }
    if (unit.status !== PackagingUnitStatus.COMPLETED) {
      throw new BadRequestException('只有已完工的锅可以补扣原料');
    }
    if (!unit.ingredientsUsageSnapshot) {
      throw new BadRequestException(
        '这口锅没有用量快照，无法补扣；请到后台用「库存扣减」处理',
      );
    }

    const deduction = await this.deductInventoryIfEnabled(unitId);
    const refreshed =
      (await this.productionRepository.findPackagingUnitById(unitId)) ?? unit;
    if (deduction.status === 'DEDUCTED') {
      refreshed.inventoryDeductedAt = refreshed.inventoryDeductedAt ?? new Date();
      refreshed.inventoryDeductionError = null;
      if (
        refreshed.productionBatchId &&
        typeof (this.productionService as any)
          ?.settleBatchAllocationsIfFullyDeducted === 'function'
      ) {
        try {
          await this.productionService.settleBatchAllocationsIfFullyDeducted(
            refreshed.productionBatchId,
          );
        } catch (error) {
          this.logger.warn(
            `[KitchenService] 锅 ${unitId} 补扣后尝试回收批次 ${refreshed.productionBatchId} 库存预占失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } else if (deduction.status === 'FAILED') {
      refreshed.inventoryDeductionError = deduction.message ?? null;
    }
    return { unit: refreshed, deduction };
  }

  /**
   * Get today's statistics
   */
  async getTodayStatistics(targetDate?: string): Promise<TodayStatisticsDto> {
    const productionDate = targetDate || DateUtil.formatDate(new Date());
    const { start: selectedDate } = DateUtil.createDateRange(productionDate);
    const queryStartDate = new Date(`${productionDate}T00:00:00`);
    const queryEndDate = new Date(`${productionDate}T23:59:59.999`);

    // Get production batches for the selected date
    const batches =
      await this.productionRepository.findByProductionDate(selectedDate);
    const { list: purchasingOrders } =
      await this.orderRepository.findByTargetProductionDateRange({
        status: OrderStatus.PURCHASING,
        startDate: queryStartDate,
        endDate: queryEndDate,
      });

    // Count all packaging units
    const allUnits = batches.flatMap((b) => b.packagingUnits);
    const pendingScheduleOrders = purchasingOrders.filter((order) =>
      order.items.some((item) => item.productionBatchId === null),
    ).length;

    const todayTasks = allUnits.length; // 统计制作单数量（每一锅为一个制作单）

    const inProgress = allUnits.filter(
      (u) => u.status === PackagingUnitStatus.IN_PROGRESS,
    ).length;

    const completed = allUnits.filter(
      (u) => u.status === PackagingUnitStatus.COMPLETED,
    ).length;

    return {
      todayOrders: todayTasks, // 保持字段名不变，只修改值
      pendingScheduleOrders,
      inProgress,
      completed,
    };
  }

  /**
   * Convert UTC DateTime to local time string
   */
  private toLocalTime(date: Date): string {
    // Simple format: YYYY-MM-DD HH:mm
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');

    return `${year}-${month}-${day} ${hours}:${minutes}`;
  }

  /**
   * Replace production photos (原料照片替换)
   * Deletes old photos from COS and uploads new ones
   */
  /**
   * Delete a single production photo
   * Removes photo from array and deletes from COS storage
   */
  async deleteProductionPhoto(
    unitId: string,
    photoUrl: string,
  ): Promise<PackagingUnit> {
    const unit = await this.productionRepository.findPackagingUnitById(unitId);

    if (!unit) {
      throw new NotFoundException(`Production task not found: ${unitId}`);
    }

    if (!unit.photosRaw || unit.photosRaw.length === 0) {
      throw new BadRequestException('No photos to delete');
    }

    // Check if the photo URL exists in the unit
    const photoIndex = unit.photosRaw.indexOf(photoUrl);
    if (photoIndex === -1) {
      throw new BadRequestException('Photo not found in this unit');
    }

    // Remove photo from array using domain method
    unit.removePhoto(photoUrl);
    const updated = await this.productionRepository.updatePackagingUnit(unit);

    // Delete from COS storage
    try {
      const key = this.extractKeyFromCosUrl(photoUrl);
      if (key) {
        await this.cosService.deleteImage(key);
        this.logger.log(`[KitchenService] Deleted photo from COS: ${key}`);
      }
    } catch (error) {
      // COS deletion failure should not block the main flow
      this.logger.warn(
        `[KitchenService] Failed to delete photo from COS: ${photoUrl}`,
        error,
      );
    }

    this.logger.log(
      `[KitchenService] Deleted photo for unit ${unitId}. Remaining: ${updated.photosRaw?.length || 0}`,
    );

    return updated;
  }

  async replaceProductionPhotos(
    unitId: string,
    photoUrls: string[],
  ): Promise<PackagingUnit> {
    const unit = await this.productionRepository.findPackagingUnitById(unitId);

    if (!unit) {
      throw new NotFoundException(`Production task not found: ${unitId}`);
    }

    // Save old photo URLs for deletion
    const oldPhotoUrls = unit.photosRaw || [];

    // Update photos using domain method
    unit.replacePhotos(photoUrls);
    const updated = await this.productionRepository.updatePackagingUnit(unit);

    // Delete old photos from COS
    let deletedCount = 0;
    for (const oldUrl of oldPhotoUrls) {
      try {
        const key = this.extractKeyFromCosUrl(oldUrl);
        if (key) {
          await this.cosService.deleteImage(key);
          deletedCount++;
          this.logger.log(`[KitchenService] Deleted old photo: ${key}`);
        }
      } catch (error) {
        // Deletion failure should not block the main flow
        this.logger.warn(
          `[KitchenService] Failed to delete old photo: ${oldUrl}`,
          error,
        );
      }
    }

    this.logger.log(
      `[KitchenService] Replaced photos for unit ${unitId}: ` +
        `${photoUrls.length} new photos, ${deletedCount}/${oldPhotoUrls.length} old photos deleted`,
    );

    return updated;
  }

  /**
   * Extract COS key from URL
   * URL format: https://bucket.cos.region.myqcloud.com/production/unitId/timestamp-random.ext
   * or: https://cdn.domain.com/production/unitId/timestamp-random.ext
   */
  private extractKeyFromCosUrl(url: string): string | null {
    try {
      const urlObj = new URL(url);
      // Extract path without leading /
      const key = urlObj.pathname.substring(1);
      return key;
    } catch {
      return null;
    }
  }

  /**
   * 车间现场一键切换补剂（待制作 / 制作中锅次适用）：
   * - 自动查找同批次、同食谱下所有未完工兄弟锅次，按合计总重原子校验并同步切换（避免拆锅后混用新老款）；
   * - 严格顺序：先完成换算与库存校验 → 持久化切换后的锅次快照 → 最后才执行老款清零与微量关停检查
   *   （切换失败时绝不误清老款库存）；
   * - 若同食谱已有部分兄弟锅提前完工，在返回提示中明确告知员工。
   */
  async switchUnitSupplements(
    unitId: string,
    options?: {
      excludeIngredientIds?: string[];
      markDepleted?: boolean;
    },
    operatorId?: string,
  ) {
    if (!this.supplementResolver) {
      throw new BadRequestException('补剂自动切换服务未就绪');
    }

    const unit = await this.productionRepository.findPackagingUnitById(unitId);
    if (!unit) {
      throw new NotFoundException(`未找到生产任务：${unitId}`);
    }
    if (unit.status === PackagingUnitStatus.COMPLETED) {
      throw new BadRequestException('已完工的锅次不支持再切换补剂');
    }

    const excludeList = Array.from(
      new Set((options?.excludeIngredientIds || []).filter(Boolean)),
    );

    // 1. 查找同批次、同食谱且当前补剂配方一致的所有兄弟锅次
    // （H-4 修复：仅同步拆锅大单的同配方兄弟锅，绝不把已按过敏拆开的不同补剂锅次重新合并覆盖！）
    const getSupplementSignature = (snapshot: any): string => {
      const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
      return items
        .filter(
          (row: any) =>
            String(row?.ingredient_type || row?.ingredientType || '').toUpperCase() ===
            'SUPPLEMENT',
        )
        .map((row: any) => String(row?.ingredient_id || row?.ingredientId || '').trim())
        .filter(Boolean)
        .sort()
        .join(',');
    };
    const targetRecipeId = (unit.recipeSnapshot as any)?.id ?? null;
    const targetRecipeVersion = (unit.recipeSnapshot as any)?.version ?? null;
    const targetSupplementSig = getSupplementSignature(unit.recipeSnapshot);
    let unfinishedTargets: PackagingUnit[] = [unit];
    let completedSiblingCount = 0;

    if (unit.productionBatchId && targetRecipeId) {
      const batch = await this.productionRepository.findById(
        unit.productionBatchId,
      );
      if (batch?.packagingUnits?.length) {
        const sameRecipeUnits = batch.packagingUnits.filter((candidate) => {
          const cid = (candidate.recipeSnapshot as any)?.id ?? null;
          const cver = (candidate.recipeSnapshot as any)?.version ?? null;
          return (
            cid === targetRecipeId &&
            cver === targetRecipeVersion &&
            getSupplementSignature(candidate.recipeSnapshot) === targetSupplementSig
          );
        });
        if (sameRecipeUnits.length > 0) {
          unfinishedTargets = sameRecipeUnits.filter(
            (candidate) => candidate.status !== PackagingUnitStatus.COMPLETED,
          );
          completedSiblingCount =
            sameRecipeUnits.length - unfinishedTargets.length;
          if (!unfinishedTargets.some((item) => item.id === unit.id)) {
            unfinishedTargets.unshift(unit);
          }
        }
      }
    }

    // 2. 收集全部待切换兄弟锅次涉及的狗狗 ID 与合计净重
    const combinedNetWeightG = unfinishedTargets.reduce(
      (sum, item) => sum + Number(item.totalProductionG || 0),
      0,
    );
    const allOrderItemIds = Array.from(
      new Set(
        unfinishedTargets.flatMap((item) => item.sourceOrderItemIds || []),
      ),
    );
    const dogIds: string[] = [];
    if (allOrderItemIds.length > 0) {
      const orderItems =
        await this.productionRepository.findOrderItemsByIds(allOrderItemIds);
      for (const oi of orderItems) {
        if ((oi as any).dogId) {
          dogIds.push((oi as any).dogId);
        } else if (oi.orderId) {
          const ord = await this.orderRepository.findById(oi.orderId);
          if (ord?.dogId) dogIds.push(ord.dogId);
        }
      }
    }

    // 3. 先执行换算与库存校验（若新款库存不足或过敏原冲突，此处直接抛错，绝不碰老款库存！）
    const resolved = await this.supplementResolver.resolveForSingleSnapshot({
      recipeSnapshot: unit.recipeSnapshot,
      totalNetWeightG: combinedNetWeightG,
      dogIds,
      excludeIngredientIds:
        excludeList.length > 0 ? new Set(excludeList) : undefined,
    });

    if (!resolved.hasSupplementSwitch) {
      return {
        unitId: unit.id,
        updatedUnitIds: [],
        completedSiblingCount,
        switchedCount: 0,
        switched: [],
        message: '本锅所有补剂当前均可用，无需切换',
      };
    }

    // 4. 持久化全部未完工兄弟锅次的新快照（保持同食谱所有未完工锅次一致）
    const updatedUnitIds: string[] = [];
    for (const targetUnit of unfinishedTargets) {
      (targetUnit as any).recipeSnapshot = resolved.recipeSnapshot;
      targetUnit.recipeSnapshotRefOrderItemId = null;
      await this.productionRepository.updatePackagingUnit(targetUnit);
      updatedUnitIds.push(targetUnit.id);
    }

    // 5. 切换成功后，再按需将现场确认空瓶的老款剩余账面正余额清零（自动触发微量退出排单）
    if (options?.markDepleted && excludeList.length > 0) {
      for (const ingId of excludeList) {
        try {
          const currentBalance =
            await this.inventoryService.getBalanceByIngredient(ingId);
          if (currentBalance > 1e-4) {
            await this.inventoryService.createManualAdjustment(
              {
                ingredientId: ingId,
                adjustmentMode: 'DELTA' as any,
                quantity: -Math.round(currentBalance * 10000) / 10000,
                reason: '车间现场确认补剂空瓶，自动切换同组新款并清零尾差',
                category: 'OTHER' as any,
                packagingUnitId: unit.id,
              },
              operatorId,
            );
          }
        } catch (err) {
          this.logger.warn(
            `[switchUnitSupplements] 清零老款 ${ingId} 尾差失败（切换已保存）: ${(err as Error).message}`,
          );
        }
      }
    }

    const potNote =
      updatedUnitIds.length > 1
        ? `（已同步更新同食谱全部 ${updatedUnitIds.length} 口未完工锅次）`
        : '';
    const completedWarn =
      completedSiblingCount > 0
        ? `；注意：另有 ${completedSiblingCount} 口同食谱锅次已提前完工未改动`
        : '';

    return {
      unitId: unit.id,
      updatedUnitIds,
      completedSiblingCount,
      switchedCount: resolved.switchedDetails.length,
      switched: resolved.switchedDetails,
      message: `已切换 ${resolved.switchedDetails.length} 种补剂${potNote}${completedWarn}`,
    };
  }

  /**
   * Generate PDF for production task and upload to COS
   */
  async printProductionTask(taskData: PrintTaskDto): Promise<{ pdfUrl: string }> {
    this.logger.log(`[PrintProductionTask] Generating PDF for task`);

    try {
      // Generate PDF
      const pdfBuffer =
        await this.pdfGenerator.generateProductionTaskPDF(taskData);

      // Upload to COS
      const uploadResult = await this.cosService.uploadFile(
        pdfBuffer,
        this.buildProductionTaskPdfFilename(taskData.taskId),
        'print-tasks',
      );

      this.logger.log(
        `[PrintProductionTask] PDF uploaded to ${uploadResult.url}`,
      );

      return {
        pdfUrl: uploadResult.url,
      };
    } catch (error) {
      this.logger.error(
        `[PrintProductionTask] Failed to generate/print PDF`,
        error,
      );
      throw new BadRequestException('生成PDF失败，请重试');
    }
  }

  private buildProductionTaskPdfFilename(taskId?: string): string {
    const normalizedTaskId =
      String(taskId || 'adhoc')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'adhoc';
    const nonce = randomBytes(4).toString('hex');

    return `task-${normalizedTaskId}-${Date.now()}-${nonce}.pdf`;
  }
}
