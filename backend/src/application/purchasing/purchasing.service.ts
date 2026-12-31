/**
 * Purchasing Service
 * 采购管理服务
 * Phase 1: Purchasing Management Feature
 */

import {
  Injectable,
  Inject,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { OrderStatus, Order } from '../../domain';
import {
  ORDER_REPOSITORY,
  ORDER_STATUS_HISTORY_REPOSITORY,
} from '../order/order.service';
import type { OrderRepository } from '../../domain/order/order.repository';
import { resolveBaseUnitLabel } from '../../domain/ingredient/unit-label';
import type { OrderStatusHistoryRepository } from '../../domain/order/order-status-history.repository';
import { INGREDIENT_REPOSITORY } from '../ingredient/ingredient.service';
import type { IngredientRepository } from '../../domain/ingredient/ingredient.repository';
import {
  ProcurementSkuService,
  type ProcurementSkuSummary,
} from '../ingredient/procurement-sku.service';
import {
  PURCHASE_LIST_REPOSITORY,
  PURCHASE_RECORD_REPOSITORY,
} from './purchasing.service.tokens';
import { PlatformOptionsService } from '../platform-options/platform-options.service';
import { PURCHASE_CHANNEL_SET } from '../platform-options/option-sets.registry';
import {
  resolveChannelCode,
  toChannelOptions,
  type ChannelOption,
} from './channel-catalog';
import type { PurchaseListRepository } from '../../domain/purchasing/purchase-list.repository';
import type { PurchaseRecordRepository } from '../../domain/purchasing/purchase-record.repository';
import {
  PurchaseList,
  PurchaseListKind,
  PurchaseItem,
  PurchaseListStatus,
  PurchaseRecord,
  SourceOrderSummary,
} from '../../domain/purchasing';
import { DateUtil } from '../../utils/date.util';
import {
  BaseUnit,
  IngredientProcurementStrategy,
} from '../../domain/ingredient/enums';
import {
  RecommendedProductService,
  type RecommendedProductSummary,
} from '../ingredient/recommended-product.service';
import { InventoryService } from '../inventory/inventory.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { resolvePreparationMethodTokens } from '../recipe/preparation-method-text.util';
import { SearchGovernanceService } from '../search-governance/search-governance.service';
import {
  perBaseUnitCost,
  perBaseUnitCostOrInfinity,
} from '../../domain/ingredient/unit-price';
import { resolvePurchaseLineRatio } from '../../domain/purchasing/purchase-line-ratio';

const MAX_SEARCH_EXPANSION_TERMS = 8;

/**
 * 补剂是库存商品：日采清单里默认按「无需采购」处理，采购员不用逐条点。
 * 真要买的时候，先取消无需采购标记，再手动记录采购（2026-11-06）。
 * 例外：确认 AI 订单截图识别的结果时，生成采购记录会顺手清掉这个标记
 * （见 purchase-order-import.service.ts），因为钱已经花了，不该再有「无需采购」。
 */
const SUPPLEMENT_DEFAULT_NO_PURCHASE_REASON = '补剂默认无需采购';

export interface GeneratePurchaseListDto {
  startDate: string; // YYYY-MM-DD format
  endDate?: string; // YYYY-MM-DD format, optional (defaults to startDate)
}

export interface GeneratePurchaseListResult {
  purchaseList: PurchaseList | null;
  inventoryAllocation: {
    id: string;
    lineCount: number;
    totalAllocatedQuantityG: number;
  } | null;
  fullyCoveredByInventory: boolean;
}

export interface CreateStockPurchaseListDto {
  targetDate: string; // YYYY-MM-DD format
  items: Array<{
    ingredientId: string;
    plannedQuantity: number; // 按采购单位填写
    purchaseChannel?: string;
    productModel?: string;
    notes?: string;
  }>;
}

export interface CompletePurchaseDto {
  actualCosts?: Array<{ itemId: string; actualCost: number }>;
}

export interface MarkPurchaseItemNoPurchaseDto {
  reason?: string;
}

export interface AddPurchaseRecordDto {
  purchaseItemId: string;
  ingredientId?: string;
  ingredientName?: string;
  procurementSkuId?: string;
  procurementSkuName?: string;
  purchaseChannel: string;
  actualQuantity?: number;
  actualPackageCount?: number;
  actualPackageSize?: number;
  actualPackageUnit?: string;
  actualCost: number;
  productModel?: string;
  notes?: string;
}

export interface UpdatePurchaseRecordDto {
  procurementSkuId?: string;
  procurementSkuName?: string;
  purchaseChannel?: string;
  actualQuantity?: number;
  actualPackageCount?: number;
  actualPackageSize?: number;
  actualPackageUnit?: string;
  actualCost?: number;
  productModel?: string;
  notes?: string;
}

export interface PurchaseRequirement {
  ingredientId: string;
  ingredientName: string;
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  quantityNeeded: number; // 基于baseUnit
  quantityUnit: string; // G / ML / PCS
  estimatedCost: number; // 基于currentPricePerPurchaseUnit
  grossQuantityNeeded?: number;
  stockDeductedQuantity?: number;
  purchaseShortageQuantity?: number;
  onHandQuantity?: number;
  allocatedQuantity?: number;
  availableQuantity?: number;
  inTransitQuantity?: number;
  inTransitDeductedBaseQuantity?: number;
  /** 基准单位展示口径（供统一采购中心直接渲染四列：净用量 · 生产损耗率 · 实耗率 · 当前库存） */
  baseUnitLabel?: string;
  /** 聚合中的纯订单净需求（单位同 quantityUnit，用于推导 netBaseQuantity） */
  netQuantity?: number;
  netBaseQuantity?: number;
  productionLossRate?: number;
  consumptionFactor?: number;
  grossBaseQuantity?: number;
  onHandBaseQuantity?: number;
  shortageBaseQuantity?: number;
  usesInventory?: boolean;
  allocationRequired?: boolean;
  preparationMethods?: string[];
  purchaseChannel?: string;
  productModel?: string;
  displayUnit?: string; // 显示单位（补剂类的单位显示标签）
  ingredientBaseUnit?: string;
  foodDensityGPerMl?: number | null;
  procurementSkuId?: string;
  procurementSkuName?: string;
  suggestedProductId?: string;
  suggestedProductName?: string;
  minSortOrder?: number; // 最小排序值（用于多食谱合并）
}

export type StockLevelStatus =
  | 'NO_POLICY'
  | 'SUFFICIENT'
  | 'LOW_STOCK'
  | 'NEEDS_REPLENISHMENT';

export interface StockReplenishmentInsight {
  id: string;
  name: string;
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  procurementStrategy: IngredientProcurementStrategy;
  procurementEnabled: boolean;
  inventoryTracked: boolean;
  consumptionFactor?: number;
  calibrationCount?: number;
  netOrderingEnabled?: boolean;
  lastCalibratedAt?: string | null;
  baseUnit: BaseUnit;
  stockUnitLabel: string;
  purchaseUnit: string;
  purchaseToBaseRatio: number;
  unitDisplayLabel?: string | null;
  purchaseChannel?: string | null;
  productModel?: string | null;
  procurementSkuId?: string;
  procurementSkuName?: string;
  currentPricePerPurchaseUnit: number;
  /** 元 / 基准单位（食材是元/g、元/ml；补剂/包材是每个基准单位） */
  unitCost: number;
  effectivePricePerPurchaseUnit?: number | null;
  currentStock: number;
  safetyStock?: number | null;
  reorderPoint?: number | null;
  targetStock?: number | null;
  stockStatus: StockLevelStatus;
  suggestedBaseQuantity: number;
  suggestedPurchaseQuantity: number;
  suggestedEstimatedCost: number;
  /** 已下单未到货（基准单位 / 采购单位） */
  inTransitBaseQuantity: number;
  inTransitQuantity: number;
  /** 补货在途（已下单未到货，基准单位 / 采购单位）；与日采待买是两个口径 */
  replenishmentInTransitBaseQuantity: number;
  replenishmentInTransitQuantity: number;
  /** 在库 + 补货在途（基准单位 / 采购单位） */
  availableBaseQuantity: number;
  availableQuantity: number;
  /** 扣掉在途后真正还差的量 */
  netShortageBaseQuantity: number;
  netShortageQuantity: number;
  netShortageEstimatedCost: number;
  suggestedProductId?: string;
  suggestedProductName?: string;
}

interface NormalizedPurchaseRecordData {
  actualQuantity: number;
  actualPackageCount?: number;
  actualPackageSize?: number;
  actualPackageUnit?: string;
  actualBaseQuantity: number;
  actualBaseUnit: string;
}

interface ProcurementExecutionProfile {
  procurementSku?: ProcurementSkuSummary;
  /**
   * 这条原料还没有任何采购商品（2026-11-07）。
   * 此时单位退回基准单位，采购的人要去补一条商品 —— 不能拿档案的换算假装「买几袋」。
   */
  needsProcurementSku: boolean;
  purchaseUnit: string;
  purchaseToBaseRatio: number;
  displayUnit?: string | null;
  purchaseChannel?: string | null;
  productModel?: string | null;
  currentPricePerPurchaseUnit: number;
  effectivePricePerPurchaseUnit: number;
  safetyStock?: number | null;
  reorderPoint?: number | null;
  targetStock?: number | null;
}

type PurchaseRecordWithProcurementSkuStock = PurchaseRecord & {
  procurementSkuStockBaseQuantity?: number | null;
  procurementSkuStockBaseUnit?: string | null;
  procurementSkuHasStockLedger?: boolean;
};

export const TASTING_PACK_AUTO_PROD_PORT = 'TASTING_PACK_AUTO_PROD_PORT';

export interface TastingPackAutoProductionPort {
  onTastingPurchaseListCompleted(
    purchaseListId: string,
    operatorId?: string | null,
  ): Promise<{ batchId: string | null; batchIds?: string[] }>;
  onStockUnitCompleted(params: {
    productionBatchId: string;
    productionUnitId: string;
    recipeId: string;
    actualBags: number;
    productionPlanId?: string | null;
    operatorId?: string | null;
  }): Promise<{ stockedBags: number; readyOrderIds: string[] }>;
}

@Injectable()
export class PurchasingService {
  private readonly logger = new Logger(PurchasingService.name);

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(ORDER_STATUS_HISTORY_REPOSITORY)
    private readonly statusHistoryRepository: OrderStatusHistoryRepository,
    @Inject(INGREDIENT_REPOSITORY)
    private readonly ingredientRepository: IngredientRepository,
    private readonly recommendedProductService: RecommendedProductService,
    private readonly inventoryService: InventoryService,
    private readonly procurementSkuService: ProcurementSkuService,
    @Inject(PURCHASE_LIST_REPOSITORY)
    private readonly purchaseListRepository: PurchaseListRepository,
    @Inject(PURCHASE_RECORD_REPOSITORY)
    private readonly purchaseRecordRepository: PurchaseRecordRepository,
    private readonly platformOptions: PlatformOptionsService,
    private readonly prisma: PrismaService,
    @Optional()
    private readonly searchGovernanceService?: SearchGovernanceService,
    @Optional()
    @Inject(TASTING_PACK_AUTO_PROD_PORT)
    private readonly tastingAutoProdPort?: TastingPackAutoProductionPort,
  ) {}

  private async expandIngredientSearchTerms(keyword?: string) {
    const trimmed = keyword?.trim();
    if (!trimmed) {
      return [];
    }

    let expanded: string[] = [];
    try {
      expanded =
        (await this.searchGovernanceService?.expandQuery(
          'INGREDIENT',
          trimmed,
        )) ?? [];
    } catch {
      this.logger.warn(
        'Ingredient search governance expansion failed; falling back to original query',
      );
    }
    const terms = [trimmed, ...expanded];
    const seen = new Set<string>();

    return terms
      .map((term) => this.normalizeComparableText(term))
      .filter((term): term is string => {
        if (!term || seen.has(term)) {
          return false;
        }
        seen.add(term);
        return true;
      })
      .slice(0, MAX_SEARCH_EXPANSION_TERMS);
  }

  private async recordStockReplenishmentSearch(
    keyword: string | undefined,
    resultCount: number,
  ) {
    const rawQuery = keyword?.trim();
    if (!rawQuery) {
      return;
    }

    try {
      await this.searchGovernanceService?.recordSearchEvent({
        domain: 'INGREDIENT',
        source: 'PURCHASING_STOCK_REPLENISHMENT',
        rawQuery,
        resultCount,
      });
    } catch {
      this.logger.warn('Stock replenishment search logging failed');
    }
  }

  private async appendOrderStatusHistory(params: {
    orderId: string;
    fromStatus: OrderStatus;
    toStatus: OrderStatus;
    actorId: string;
    purchaseListId: string | null;
    triggeredBy: 'purchase_list_generation' | 'purchase_list_order_addition';
  }): Promise<void> {
    await this.statusHistoryRepository.append(
      params.orderId,
      params.fromStatus,
      params.toStatus,
      'staff',
      params.actorId,
      {
        purchaseListId: params.purchaseListId,
        triggeredBy: params.triggeredBy,
      },
    );
  }

  private buildPurchaseRequirementKey(
    ingredientId: string,
    procurementSkuId?: string | null,
  ): string {
    return procurementSkuId
      ? `${ingredientId}:${procurementSkuId}`
      : ingredientId;
  }

  private mergePreparationMethods(
    current: string[] | undefined,
    next: string[] | undefined,
  ): string[] | undefined {
    const merged = [...(current || []), ...(next || [])].filter(Boolean);
    const unique = merged.filter(
      (method, index) => merged.indexOf(method) === index,
    );
    return unique.length > 0 ? unique : undefined;
  }

  private getFiniteNumber(value: unknown, fallback = 0): number {
    const numeric = Number(value ?? fallback);
    return Number.isFinite(numeric) ? numeric : fallback;
  }

  private sumPurchaseQuantities(params: {
    existingValue?: number;
    existingFallback?: number;
    addedValue?: number;
    addedFallback?: number;
  }): number {
    return this.roundNumber(
      this.getFiniteNumber(params.existingValue, params.existingFallback ?? 0) +
        this.getFiniteNumber(params.addedValue, params.addedFallback ?? 0),
      3,
    );
  }

  private getSupplementNoPurchaseDefaults(type?: string): {
    noPurchaseNeeded?: boolean;
    noPurchaseReason?: string | null;
    noPurchaseMarkedAt?: Date | null;
  } {
    if (type !== 'SUPPLEMENT') {
      return {};
    }
    return {
      noPurchaseNeeded: true,
      noPurchaseReason: SUPPLEMENT_DEFAULT_NO_PURCHASE_REASON,
      noPurchaseMarkedAt: new Date(),
    };
  }

  private createPurchaseItemFromRequirement(
    purchaseListId: string,
    requirement: PurchaseRequirement,
  ): PurchaseItem {
    return new PurchaseItem({
      purchaseListId,
      ingredientId: requirement.ingredientId,
      procurementSkuId: requirement.procurementSkuId,
      procurementSkuName: requirement.procurementSkuName,
      suggestedProductId: requirement.suggestedProductId,
      suggestedProductName: requirement.suggestedProductName,
      ingredientName: requirement.ingredientName,
      type: requirement.type,
      quantityNeeded: requirement.quantityNeeded,
      quantityUnit: requirement.quantityUnit,
      estimatedCost: requirement.estimatedCost,
      grossQuantityNeeded: requirement.grossQuantityNeeded,
      stockDeductedQuantity: requirement.stockDeductedQuantity,
      purchaseShortageQuantity: requirement.purchaseShortageQuantity,
      onHandQuantity: requirement.onHandQuantity,
      allocatedQuantity: requirement.allocatedQuantity,
      availableQuantity: requirement.availableQuantity,
      usesInventory: requirement.usesInventory,
      purchaseChannel: requirement.purchaseChannel,
      productModel: requirement.productModel,
      displayUnit: requirement.displayUnit,
      ...this.getSupplementNoPurchaseDefaults(requirement.type),
    });
  }

  private mergePurchaseRequirementIntoItem(
    purchaseListId: string,
    existing: PurchaseItem,
    requirement: PurchaseRequirement,
  ): PurchaseItem {
    const addedShortageQuantity = this.getFiniteNumber(
      requirement.purchaseShortageQuantity,
      requirement.quantityNeeded,
    );
    const clearNoPurchaseMarker = addedShortageQuantity > 0;
    // 补剂默认无需采购在建单时已经写好，追加订单时保持原状态：
    // 已经点过「取消」的补剂不能被重新标回无需采购，否则刚买过的会变回无需采购。
    const keepNoPurchaseMarker =
      (existing.type || requirement.type) === 'SUPPLEMENT' ||
      !clearNoPurchaseMarker;

    return new PurchaseItem({
      id: existing.id,
      purchaseListId: existing.purchaseListId || purchaseListId,
      ingredientId: existing.ingredientId,
      procurementSkuId:
        existing.procurementSkuId ?? requirement.procurementSkuId,
      procurementSkuName:
        existing.procurementSkuName ?? requirement.procurementSkuName,
      suggestedProductId:
        existing.suggestedProductId ?? requirement.suggestedProductId,
      suggestedProductName:
        existing.suggestedProductName ?? requirement.suggestedProductName,
      ingredientName: existing.ingredientName || requirement.ingredientName,
      type: existing.type || requirement.type,
      quantityNeeded: this.sumPurchaseQuantities({
        existingValue: existing.quantityNeeded,
        addedValue: requirement.quantityNeeded,
      }),
      quantityUnit: existing.quantityUnit || requirement.quantityUnit,
      estimatedCost: this.roundNumber(
        this.getFiniteNumber(existing.estimatedCost) +
          this.getFiniteNumber(requirement.estimatedCost),
        2,
      ),
      grossQuantityNeeded: this.sumPurchaseQuantities({
        existingValue: existing.grossQuantityNeeded,
        existingFallback: existing.quantityNeeded,
        addedValue: requirement.grossQuantityNeeded,
        addedFallback: requirement.quantityNeeded,
      }),
      stockDeductedQuantity: this.sumPurchaseQuantities({
        existingValue: existing.stockDeductedQuantity,
        addedValue: requirement.stockDeductedQuantity,
      }),
      purchaseShortageQuantity: this.sumPurchaseQuantities({
        existingValue: existing.purchaseShortageQuantity,
        existingFallback: existing.quantityNeeded,
        addedValue: requirement.purchaseShortageQuantity,
        addedFallback: requirement.quantityNeeded,
      }),
      onHandQuantity: requirement.onHandQuantity ?? existing.onHandQuantity,
      allocatedQuantity:
        requirement.allocatedQuantity ?? existing.allocatedQuantity,
      availableQuantity:
        requirement.availableQuantity ?? existing.availableQuantity,
      usesInventory: existing.usesInventory || requirement.usesInventory,
      noPurchaseNeeded: keepNoPurchaseMarker
        ? existing.noPurchaseNeeded
        : false,
      noPurchaseReason: keepNoPurchaseMarker
        ? existing.noPurchaseReason
        : null,
      noPurchaseMarkedAt: keepNoPurchaseMarker
        ? existing.noPurchaseMarkedAt
        : null,
      noPurchaseMarkedById: keepNoPurchaseMarker
        ? existing.noPurchaseMarkedById
        : null,
      purchaseChannel: existing.purchaseChannel || requirement.purchaseChannel,
      productModel: existing.productModel || requirement.productModel,
      displayUnit: existing.displayUnit || requirement.displayUnit,
      notes: existing.notes,
      ingredient: existing.ingredient,
      createdAt: existing.createdAt,
    });
  }

  private normalizeComparableText(value?: string | null): string | undefined {
    if (!value) {
      return undefined;
    }

    const normalized = value.trim().toLowerCase();
    return normalized.length > 0 ? normalized : undefined;
  }

  private async buildIngredientLookup(
    ingredientIds: string[],
  ): Promise<Map<string, any>> {
    const uniqueIngredientIds = Array.from(new Set(ingredientIds));
    const ingredients =
      await this.ingredientRepository.findByIds(uniqueIngredientIds);

    return new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );
  }

  private selectSuggestedRecommendedProduct(
    products: RecommendedProductSummary[],
    preferredChannel?: string,
    preferredModel?: string,
  ): RecommendedProductSummary | undefined {
    if (!products.length) {
      return undefined;
    }

    const normalizedChannel = this.normalizeComparableText(preferredChannel);
    const normalizedModel = this.normalizeComparableText(preferredModel);

    const ranked = products
      .map((product, index) => {
        let score = 0;
        if (
          normalizedChannel &&
          this.normalizeComparableText(product.purchaseChannel) ===
            normalizedChannel
        ) {
          score += 1;
        }
        if (
          normalizedModel &&
          this.normalizeComparableText(product.productModel) === normalizedModel
        ) {
          score += 2;
        }

        return { product, index, score };
      })
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score;
        }

        return left.index - right.index;
      });

    return ranked[0]?.product;
  }

  private selectSuggestedProcurementSku(
    skus: ProcurementSkuSummary[],
    preferredChannel?: string,
    preferredModel?: string,
  ): ProcurementSkuSummary | undefined {
    if (!skus.length) {
      return undefined;
    }

    const normalizedChannel = this.normalizeComparableText(preferredChannel);
    const normalizedModel = this.normalizeComparableText(preferredModel);
    const hasExplicitPreference = Boolean(normalizedChannel || normalizedModel);

    const ranked = skus
      .map((sku, index) => {
        let score = 0;
        if (
          normalizedChannel &&
          this.normalizeComparableText(sku.purchaseChannel) ===
            normalizedChannel
        ) {
          score += 2;
        }
        if (
          normalizedModel &&
          this.normalizeComparableText(sku.productModel) === normalizedModel
        ) {
          score += 1;
        }

        return {
          sku,
          index,
          score,
          unitCost: this.getProcurementSkuUnitCost(sku),
        };
      })
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score;
        }

        if (left.unitCost !== right.unitCost) {
          return left.unitCost - right.unitCost;
        }

        const nameCompare = left.sku.name.localeCompare(
          right.sku.name,
          'zh-Hans-CN',
        );
        if (nameCompare !== 0) {
          return nameCompare;
        }

        return (
          left.sku.id.localeCompare(right.sku.id) || left.index - right.index
        );
      });

    return ranked[0]?.sku;
  }

  private getProcurementSkuUnitCost(sku: ProcurementSkuSummary): number {
    const price = this.getProcurementSkuPurchasePrice(sku);
    if (
      price === null ||
      price === undefined ||
      !Number.isFinite(price) ||
      price <= 0 ||
      sku.purchaseToBaseRatio === null ||
      sku.purchaseToBaseRatio === undefined ||
      !Number.isFinite(sku.purchaseToBaseRatio) ||
      sku.purchaseToBaseRatio <= 0
    ) {
      return Number.POSITIVE_INFINITY;
    }

    return perBaseUnitCostOrInfinity(price, sku.purchaseToBaseRatio);
  }

  private getProcurementSkuPurchasePrice(
    sku: ProcurementSkuSummary,
  ): number | null | undefined {
    return sku.currentPurchasePrice;
  }

  private resolveProcurementExecutionProfile(params: {
    ingredient: any;
    procurementSkus?: ProcurementSkuSummary[];
    preferredChannel?: string;
    preferredModel?: string;
  }): ProcurementExecutionProfile {
    const { ingredient } = params;
    const procurementSku = this.selectSuggestedProcurementSku(
      params.procurementSkus || [],
      params.preferredChannel || ingredient?.purchaseChannel,
      params.preferredModel || ingredient?.productModel,
    );
    // 2026-11-06：生效价与当前价合并，只有一个价格来源
    // 2026-12-19：无价 SKU 回退到原料档案价时，必须按两者的换算比折算
    // （避免把「每克价 0.028」直接当成「每公斤价 0.028」导致估价缩小 1000 倍）
    const ingredientBaseRatio =
      Number(ingredient?.purchaseToBaseRatio ?? 0) > 0
        ? Number(ingredient.purchaseToBaseRatio)
        : 1;
    const skuBaseRatio =
      Number(procurementSku?.purchaseToBaseRatio ?? 0) > 0
        ? Number(procurementSku!.purchaseToBaseRatio)
        : ingredientBaseRatio;
    const fallbackFromIngredient =
      ingredient?.currentPricePerPurchaseUnit !== null &&
      ingredient?.currentPricePerPurchaseUnit !== undefined
        ? Number(ingredient.currentPricePerPurchaseUnit) *
          (skuBaseRatio / ingredientBaseRatio)
        : 0;
    const currentPricePerPurchaseUnit =
      procurementSku?.currentPurchasePrice ?? fallbackFromIngredient;
    const effectivePricePerPurchaseUnit = currentPricePerPurchaseUnit;

    const needsProcurementSku = !procurementSku;

    return {
      procurementSku,
      needsProcurementSku,
      // 没有商品时只认基准单位：档案上的采购单位对食材已经退休，拿它显示「几袋」会骗人
      purchaseUnit: needsProcurementSku
        ? ingredient?.baseUnit
        : procurementSku?.purchaseUnit ||
          ingredient?.purchaseUnit ||
          ingredient?.baseUnit,
      purchaseToBaseRatio: needsProcurementSku
        ? 1
        : procurementSku?.purchaseToBaseRatio ??
          ingredient?.purchaseToBaseRatio ??
          1,
      displayUnit:
        procurementSku?.purchaseUnit ||
        ingredient?.unitDisplayLabel ||
        ingredient?.purchaseUnit ||
        ingredient?.baseUnit,
      purchaseChannel:
        procurementSku?.purchaseChannel ||
        params.preferredChannel ||
        ingredient?.purchaseChannel ||
        null,
      productModel:
        procurementSku?.productModel ||
        params.preferredModel ||
        ingredient?.productModel ||
        null,
      currentPricePerPurchaseUnit,
      effectivePricePerPurchaseUnit,
      safetyStock: ingredient?.safetyStock ?? null,
      reorderPoint: null,
      targetStock: null,
    };
  }

  private async enrichRequirementsWithRecommendedProducts(
    requirements: PurchaseRequirement[],
    ingredientLookup: Map<string, any>,
  ): Promise<PurchaseRequirement[]> {
    if (requirements.length === 0) {
      return requirements;
    }

    const recommendedProductsMap =
      await this.recommendedProductService.batchFindActive(
        requirements.map((requirement) => requirement.ingredientId),
      );

    return requirements.map((requirement) => {
      const ingredient = ingredientLookup.get(requirement.ingredientId);
      const preferredChannel =
        requirement.purchaseChannel || ingredient?.purchaseChannel;
      const preferredModel =
        requirement.productModel || ingredient?.productModel;
      const suggestedProduct = this.selectSuggestedRecommendedProduct(
        recommendedProductsMap[requirement.ingredientId] || [],
        preferredChannel,
        preferredModel,
      );

      return {
        ...requirement,
        purchaseChannel:
          requirement.purchaseChannel ||
          suggestedProduct?.purchaseChannel ||
          ingredient?.purchaseChannel ||
          undefined,
        productModel:
          requirement.productModel ||
          suggestedProduct?.productModel ||
          ingredient?.productModel ||
          undefined,
        displayUnit:
          requirement.displayUnit ||
          suggestedProduct?.displayUnit ||
          ingredient?.unitDisplayLabel ||
          ingredient?.purchaseUnit ||
          undefined,
        suggestedProductId:
          requirement.suggestedProductId || suggestedProduct?.id,
        suggestedProductName:
          requirement.suggestedProductName || suggestedProduct?.name,
      };
    });
  }

  private async enrichRequirementsWithProcurementSkus(
    requirements: PurchaseRequirement[],
    ingredientLookup: Map<string, any>,
  ): Promise<PurchaseRequirement[]> {
    if (requirements.length === 0) {
      return requirements;
    }

    const procurementSkuMap = await this.procurementSkuService.batchFindActive(
      requirements.map((requirement) => requirement.ingredientId),
    );

    return requirements.map((requirement) => {
      const ingredient = ingredientLookup.get(requirement.ingredientId);
      const selectedSku = this.selectSuggestedProcurementSku(
        procurementSkuMap[requirement.ingredientId] || [],
        requirement.purchaseChannel || ingredient?.purchaseChannel,
        requirement.productModel || ingredient?.productModel,
      );

      return {
        ...requirement,
        purchaseChannel:
          selectedSku?.purchaseChannel ||
          requirement.purchaseChannel ||
          ingredient?.purchaseChannel ||
          undefined,
        productModel:
          selectedSku?.productModel ||
          requirement.productModel ||
          ingredient?.productModel ||
          undefined,
        displayUnit:
          requirement.type === 'SUPPLEMENT'
            ? requirement.displayUnit ||
              ingredient?.unitDisplayLabel ||
              requirement.quantityUnit ||
              ingredient?.baseUnit ||
              undefined
            : selectedSku?.purchaseUnit ||
              requirement.displayUnit ||
              ingredient?.unitDisplayLabel ||
              ingredient?.purchaseUnit ||
              undefined,
        procurementSkuId: requirement.procurementSkuId || selectedSku?.id,
        procurementSkuName: requirement.procurementSkuName || selectedSku?.name,
      };
    });
  }

  private async enrichRequirementsWithCatalogData(
    requirements: PurchaseRequirement[],
    ingredientLookup: Map<string, any>,
  ): Promise<PurchaseRequirement[]> {
    const withRecommended =
      await this.enrichRequirementsWithRecommendedProducts(
        requirements,
        ingredientLookup,
      );

    return this.enrichRequirementsWithProcurementSkus(
      withRecommended,
      ingredientLookup,
    );
  }

  private roundNumber(value: number, decimals: number): number {
    return Number(value.toFixed(decimals));
  }

  private roundUpNumber(value: number, decimals: number): number {
    const factor = Math.pow(10, decimals);
    return Math.ceil((value - Number.EPSILON) * factor) / factor;
  }

  private usesInventoryForRequirement(ingredient: any): boolean {
    // 2026-12-22 统一规则（方案 A）：只要需要入库（inventoryTracked !== false）就参与库存抵扣，
    // 只有标记为「无需入库」的原料才不扣库存，不再受老三选一策略与多层开关干扰。
    return ingredient?.inventoryTracked !== false;
  }

  private applyInventoryOffset(params: {
    requirement: PurchaseRequirement;
    ingredient: any;
    availability?: {
      onHandQuantityG: number;
      allocatedQuantityG: number;
      availableQuantityG: number;
      inTransitQuantityG?: number;
    };
    usesInventoryOverride?: boolean;
    useInTransit?: boolean;
  }): PurchaseRequirement {
    const grossQuantity = this.roundNumber(
      params.requirement.grossQuantityNeeded ??
        params.requirement.quantityNeeded,
      3,
    );
    const grossBaseQuantity = this.convertRequirementQuantityToInventoryBase(
      params.requirement,
      params.ingredient,
      grossQuantity,
    );
    const usesInventory =
      params.ingredient?.inventoryTracked === false
        ? false
        : params.usesInventoryOverride ??
          this.usesInventoryForRequirement(params.ingredient);
    const unitCost =
      grossQuantity > 0
        ? Number(params.requirement.estimatedCost || 0) / grossQuantity
        : 0;
    const available = Math.max(
      Number(params.availability?.availableQuantityG ?? 0),
      0,
    );
    const inTransit =
      usesInventory && params.useInTransit
        ? Math.max(
            Number(params.availability?.inTransitQuantityG ?? 0),
            0,
          )
        : 0;
    const stockDeductedBaseQuantity = usesInventory
      ? this.roundNumber(Math.min(grossBaseQuantity, available), 3)
      : 0;
    // 在途只减"还差多少要买"，不减可用
    const inTransitDeductedBaseQuantity = this.roundNumber(
      Math.min(
        Math.max(grossBaseQuantity - stockDeductedBaseQuantity, 0),
        inTransit,
      ),
      3,
    );
    const shortageBaseQuantity = this.roundNumber(
      Math.max(
        grossBaseQuantity -
          stockDeductedBaseQuantity -
          inTransitDeductedBaseQuantity,
        0,
      ),
      3,
    );
    const stockDeductedQuantity =
      this.convertInventoryBaseQuantityToRequirementUnit(
        params.requirement,
        params.ingredient,
        stockDeductedBaseQuantity,
      );
    const shortage = this.convertInventoryBaseQuantityToRequirementUnit(
      params.requirement,
      params.ingredient,
      shortageBaseQuantity,
    );

    const baseUnitLabel = this.resolveCanonicalBaseUnitLabel(
      params.ingredient,
      params.requirement.type,
      params.requirement.displayUnit || params.requirement.quantityUnit,
    );
    const storedFactor =
      params.ingredient?.inventoryTracked === false
        ? 1
        : Number(params.ingredient?.consumptionFactor ?? 1) > 0
          ? Number(params.ingredient?.consumptionFactor ?? 1)
          : 1;
    const hasCustomFactor =
      params.ingredient?.inventoryTracked !== false &&
      (Number(params.ingredient?.calibrationCount ?? 0) > 0 ||
        Math.abs(storedFactor - 1) > 0.0005);
    const lossRate =
      Number(params.requirement.productionLossRate ?? 0) > 0
        ? Number(params.requirement.productionLossRate)
        : params.requirement.type === 'FOOD'
          ? 1.05
          : 1;
    const convertedNetFromReq =
      params.requirement.netQuantity !== undefined &&
      params.requirement.netQuantity > 0
        ? this.convertRequirementQuantityToInventoryBase(
            params.requirement,
            params.ingredient,
            params.requirement.netQuantity,
          )
        : 0;
    const netBaseQuantity =
      params.requirement.netBaseQuantity !== undefined &&
      params.requirement.netBaseQuantity > 0
        ? this.roundNumber(params.requirement.netBaseQuantity, 3)
        : convertedNetFromReq > 0
          ? this.roundNumber(convertedNetFromReq, 3)
          : this.roundNumber(
              grossBaseQuantity / Math.max(lossRate * storedFactor, 0.0001),
              3,
            );
    // 方案 A：未校准且未自定义系数的食材过渡期沿用老出成率时，界面上的「实耗率」如实展示当前生效系数（如 1/0.90 = 1.11），
    // 确保 净用量 × 生产损耗率 × 实耗率 = 采购毛需求 100% 透明对账。
    const factor =
      !hasCustomFactor &&
      params.requirement.type === 'FOOD' &&
      netBaseQuantity > 0 &&
      grossBaseQuantity > 0 &&
      lossRate > 0
        ? this.roundNumber(
            grossBaseQuantity / (netBaseQuantity * lossRate),
            4,
          )
        : this.roundNumber(storedFactor, 4);

    return {
      ...params.requirement,
      grossQuantityNeeded: grossQuantity,
      stockDeductedQuantity,
      purchaseShortageQuantity: shortage,
      quantityNeeded: shortage,
      estimatedCost: this.roundNumber(unitCost * shortage, 2),
      onHandQuantity: this.convertInventoryBaseQuantityToRequirementUnit(
        params.requirement,
        params.ingredient,
        params.availability?.onHandQuantityG ?? 0,
      ),
      allocatedQuantity: this.convertInventoryBaseQuantityToRequirementUnit(
        params.requirement,
        params.ingredient,
        params.availability?.allocatedQuantityG ?? 0,
      ),
      availableQuantity: this.convertInventoryBaseQuantityToRequirementUnit(
        params.requirement,
        params.ingredient,
        available,
      ),
      inTransitQuantity: this.convertInventoryBaseQuantityToRequirementUnit(
        params.requirement,
        params.ingredient,
        inTransit,
      ),
      inTransitDeductedBaseQuantity,
      baseUnitLabel,
      netBaseQuantity,
      productionLossRate: this.roundNumber(lossRate, 4),
      consumptionFactor: this.roundNumber(factor, 4),
      grossBaseQuantity: this.roundNumber(grossBaseQuantity, 3),
      onHandBaseQuantity: this.roundNumber(
        Number(params.availability?.onHandQuantityG ?? 0),
        3,
      ),
      shortageBaseQuantity: this.roundNumber(shortageBaseQuantity, 3),
      usesInventory,
      allocationRequired: stockDeductedBaseQuantity > 0,
    };
  }

  private async applyInventoryAvailability(
    requirements: PurchaseRequirement[],
    ingredientLookup: Map<string, any>,
    dateRange?: { start: Date; end: Date },
    excludePurchaseListId?: string,
    tx?: any,
  ): Promise<PurchaseRequirement[]> {
    const candidateIds = requirements
      .filter((requirement) =>
        this.usesInventoryForRequirement(
          ingredientLookup.get(requirement.ingredientId),
        ),
      )
      .map((requirement) => requirement.ingredientId);

    const availabilityMap =
      candidateIds.length > 0
        ? await this.inventoryService.getAvailabilityByIngredientIds(
            candidateIds,
            dateRange,
            excludePurchaseListId,
            tx,
          )
        : new Map();

    const remainingAvailableQuantityGByIngredient = new Map(
      Array.from(availabilityMap.entries()).map(
        ([ingredientId, availability]) => [
          ingredientId,
          availability.availableQuantityG,
        ],
      ),
    );
    const remainingInTransitQuantityGByIngredient = new Map(
      Array.from(availabilityMap.entries()).map(
        ([ingredientId, availability]) => [
          ingredientId,
          availability.inTransitQuantityG,
        ],
      ),
    );

    return requirements.map((requirement) => {
      const ingredient = ingredientLookup.get(requirement.ingredientId);
      const baseAvailability = availabilityMap.get(requirement.ingredientId);
      const availability = baseAvailability
        ? {
            ...baseAvailability,
            availableQuantityG: Math.max(
              remainingAvailableQuantityGByIngredient.get(
                requirement.ingredientId,
              ) ?? baseAvailability.availableQuantityG,
              0,
            ),
            inTransitQuantityG: Math.max(
              remainingInTransitQuantityGByIngredient.get(
                requirement.ingredientId,
              ) ?? baseAvailability.inTransitQuantityG,
              0,
            ),
          }
        : undefined;
      const usesInventory = this.usesInventoryForRequirement(ingredient);
      // 日常生产采购（ORDER_DEMAND）只扣减厨房现货可用库存，绝不把尚未到货的网购补货在途包裹当现货抵扣，
      // 避免今天要生产的订单因快递还在路上而漏买（补货在途仅用于「备货提醒」安全库存防重买）。
      const result = this.applyInventoryOffset({
        requirement,
        ingredient,
        availability,
        usesInventoryOverride: usesInventory,
        useInTransit: false,
      });

      const deductedBaseQuantity =
        this.convertRequirementQuantityToInventoryBase(
          result,
          ingredient,
          result.stockDeductedQuantity ?? 0,
        );
      if (deductedBaseQuantity > 0) {
        remainingAvailableQuantityGByIngredient.set(
          requirement.ingredientId,
          Math.max(
            (remainingAvailableQuantityGByIngredient.get(
              requirement.ingredientId,
            ) ?? 0) - deductedBaseQuantity,
            0,
          ),
        );
      }
      const usedInTransit = Number(
        result.inTransitDeductedBaseQuantity ?? 0,
      );
      if (usedInTransit > 0) {
        remainingInTransitQuantityGByIngredient.set(
          requirement.ingredientId,
          Math.max(
            (remainingInTransitQuantityGByIngredient.get(
              requirement.ingredientId,
            ) ?? 0) - usedInTransit,
            0,
          ),
        );
      }

      return result;
    });
  }

  private buildInventoryAllocationLines(requirements: PurchaseRequirement[]) {
    const lineMap = new Map<
      string,
      {
        ingredientId: string;
        procurementSkuId: string | null;
        quantityG: number;
      }
    >();

    for (const requirement of requirements) {
      if ((requirement.stockDeductedQuantity ?? 0) <= 0) {
        continue;
      }

      const quantityG = this.convertRequirementQuantityToInventoryBase(
        requirement,
        undefined,
        requirement.stockDeductedQuantity!,
      );
      if (quantityG <= 0) {
        continue;
      }

      const existing = lineMap.get(requirement.ingredientId);
      if (existing) {
        existing.quantityG = this.roundNumber(
          existing.quantityG + quantityG,
          3,
        );
        if (
          existing.procurementSkuId !== (requirement.procurementSkuId ?? null)
        ) {
          existing.procurementSkuId = null;
        }
        continue;
      }

      lineMap.set(requirement.ingredientId, {
        ingredientId: requirement.ingredientId,
        procurementSkuId: requirement.procurementSkuId ?? null,
        quantityG,
      });
    }

    return Array.from(lineMap.values());
  }

  private async createInventoryAllocationForRequirements(params: {
    requirements: PurchaseRequirement[];
    targetDate: Date;
    purchaseListId: string | null;
    sourceOrderIds: string[];
    createdById?: string | null;
  }): Promise<{ id: string } | null> {
    const allocationLines = this.buildInventoryAllocationLines(
      params.requirements,
    );

    if (allocationLines.length === 0) {
      return null;
    }

    return this.inventoryService.createAllocationForOrderDemand({
      targetDate: params.targetDate,
      purchaseListId: params.purchaseListId,
      sourceOrderIds: params.sourceOrderIds,
      createdById: params.createdById,
      lines: allocationLines,
    });
  }

  private getStockLevelStatus(params: {
    currentStock: number;
    safetyStock?: number | null;
    inTransitBaseQuantity?: number;
    reorderPoint?: number | null;
    targetStock?: number | null;
  }): StockLevelStatus {
    const { currentStock, safetyStock, inTransitBaseQuantity = 0 } = params;

    if (safetyStock === null || safetyStock === undefined) {
      return 'NO_POLICY';
    }

    // 2026-12-21：只保留「安全库存」单一阈值，且按「现存 + 在途 < 安全库存」判定备货提醒
    const effectiveStock = this.roundNumber(
      currentStock + Math.max(Number(inTransitBaseQuantity || 0), 0),
      3,
    );
    if (effectiveStock < safetyStock) {
      return 'NEEDS_REPLENISHMENT';
    }

    return 'SUFFICIENT';
  }

  private normalizeMeasurementUnit(unit?: string | null): string {
    const normalized = (unit || '').trim();
    const upper = normalized.toUpperCase();

    if (['G', 'GRAM', 'GRAMS', '克'].includes(upper) || normalized === '克') {
      return 'G';
    }
    if (
      ['KG', 'KGS', '公斤', '千克'].includes(upper) ||
      normalized === '公斤' ||
      normalized === '千克'
    ) {
      return 'KG';
    }
    if (normalized === '斤') {
      return 'JIN';
    }
    if (
      ['ML', 'MILLILITER', 'MILLILITERS', '毫升'].includes(upper) ||
      normalized === '毫升'
    ) {
      return 'ML';
    }
    if (['L', 'LITER', 'LITERS', '升'].includes(upper) || normalized === '升') {
      return 'L';
    }
    if (
      [
        'PCS',
        'PIECE',
        'PIECES',
        '个',
        '件',
        '只',
        '条',
        '块',
        '袋',
        '包',
        '盒',
        '瓶',
        '罐',
        '张',
        '片',
        '颗',
        '粒',
        '滴',
        '支',
        '桶',
        '箱',
        '卷',
        '勺',
        '平勺',
      ].includes(upper) ||
      [
        '个',
        '件',
        '只',
        '条',
        '块',
        '袋',
        '包',
        '盒',
        '瓶',
        '罐',
        '张',
        '片',
        '颗',
        '粒',
        '滴',
        '支',
        '桶',
        '箱',
        '卷',
        '勺',
        '平勺',
      ].includes(normalized)
    ) {
      return 'PCS';
    }

    return upper || normalized;
  }

  private resolveBaseUnit(purchaseItem: PurchaseItem): BaseUnit {
    const rawUnit =
      purchaseItem.ingredient?.baseUnit || purchaseItem.quantityUnit;
    const normalized = (rawUnit || '').toUpperCase();

    if (
      normalized === BaseUnit.G ||
      normalized === BaseUnit.ML ||
      normalized === BaseUnit.PCS
    ) {
      return normalized as BaseUnit;
    }

    throw new BadRequestException(
      `采购明细 ${purchaseItem.id} 缺少可识别的基础单位，无法折算实际采购量`,
    );
  }

  /**
   * 采购明细的换算（2026-11-07 成本口径归位 · Task 6）。
   *
   * 优先取**这一行选中的采购商品**的换算，没有商品才退回原料档案。
   * 原因：实际买的是某个商品，一件 400g 和一件 500g 是两回事；
   * 食材档案的换算现在固定为 1，退回它会把「2 袋」记成「2 克」。
   *
   * 商品被停用后不在预加载列表里，这里兜一次单查 —— 停用不影响历史采购怎么折算。
   */
  private async resolvePurchaseToBaseRatio(
    purchaseItem: PurchaseItem,
    /** 员工这一次实际选中的商品（可能和清单上预选的不同） */
    selectedProcurementSkuId?: string | null,
  ): Promise<number> {
    const effectiveSkuId =
      selectedProcurementSkuId || purchaseItem.procurementSkuId || null;
    const loadedSkus = purchaseItem.ingredient?.procurementSkus ?? [];

    let sku: { id: string; purchaseToBaseRatio?: number | null } | null =
      effectiveSkuId
        ? (loadedSkus.find((item) => item.id === effectiveSkuId) ?? null)
        : null;

    // 商品可能已被删除（采购记录只存 id，没有外键）：查不到当「没有商品」，
    // 退回原料换算，不能让一条历史采购记录因此改不动。
    if (effectiveSkuId && !sku) {
      sku = await this.procurementSkuService
        .findById(effectiveSkuId)
        .catch(() => null);
    }

    const resolution = resolvePurchaseLineRatio({
      skuExpected: Boolean(effectiveSkuId),
      sku,
      ingredientRatio: purchaseItem.ingredient?.purchaseToBaseRatio,
    });

    if ('problem' in resolution) {
      if (resolution.problem === 'SKU_RATIO_MISSING') {
        throw new BadRequestException(
          `采购商品「${purchaseItem.procurementSkuName || purchaseItem.ingredientName}」` +
            '没有填「一件多少克」，无法折算实际采购量。请先补商品的换算再记采购',
        );
      }
      throw new BadRequestException(
        `原料 ${purchaseItem.ingredientName} 缺少有效的采购换算系数，无法折算实际采购量`,
      );
    }

    return resolution.ratio;
  }

  private resolveDensity(purchaseItem: PurchaseItem): number | null {
    const density = Number(
      purchaseItem.ingredient?.properties?.density_g_per_ml ?? 0,
    );
    return Number.isFinite(density) && density > 0 ? density : null;
  }

  private convertAmountToBaseQuantity(params: {
    baseUnit: BaseUnit;
    inputUnit: string;
    amount: number;
    density: number | null;
    ingredientName: string;
  }): number {
    const { baseUnit, amount, density, ingredientName } = params;
    const inputUnit = this.normalizeMeasurementUnit(params.inputUnit);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('实际采购规格必须大于 0');
    }

    if (baseUnit === BaseUnit.G) {
      switch (inputUnit) {
        case 'G':
          return amount;
        case 'KG':
          return amount * 1000;
        case 'JIN':
          return amount * 500;
        case 'ML':
          if (!density) {
            throw new BadRequestException(
              `${ingredientName} 缺少密度信息，无法把毫升换算为克`,
            );
          }
          return amount * density;
        case 'L':
          if (!density) {
            throw new BadRequestException(
              `${ingredientName} 缺少密度信息，无法把升换算为克`,
            );
          }
          return amount * 1000 * density;
        default:
          throw new BadRequestException(
            `${ingredientName} 当前按重量管理，不支持规格单位 ${params.inputUnit}`,
          );
      }
    }

    if (baseUnit === BaseUnit.ML) {
      switch (inputUnit) {
        case 'ML':
          return amount;
        case 'L':
          return amount * 1000;
        case 'G':
          if (!density) {
            throw new BadRequestException(
              `${ingredientName} 缺少密度信息，无法把克换算为毫升`,
            );
          }
          return amount / density;
        case 'KG':
          if (!density) {
            throw new BadRequestException(
              `${ingredientName} 缺少密度信息，无法把千克换算为毫升`,
            );
          }
          return (amount * 1000) / density;
        case 'JIN':
          if (!density) {
            throw new BadRequestException(
              `${ingredientName} 缺少密度信息，无法把斤换算为毫升`,
            );
          }
          return (amount * 500) / density;
        default:
          throw new BadRequestException(
            `${ingredientName} 当前按体积管理，不支持规格单位 ${params.inputUnit}`,
          );
      }
    }

    if (baseUnit === BaseUnit.PCS) {
      if (inputUnit !== 'PCS') {
        throw new BadRequestException(
          `${ingredientName} 当前按件数管理，不支持规格单位 ${params.inputUnit}`,
        );
      }
      return amount;
    }

    throw new BadRequestException(
      `${ingredientName} 的基础单位 ${baseUnit} 暂不支持自动换算`,
    );
  }

  private resolveInventoryBaseUnit(
    requirement: PurchaseRequirement,
    ingredient?: any,
  ): BaseUnit {
    const rawUnit =
      ingredient?.baseUnit ||
      requirement.ingredientBaseUnit ||
      requirement.quantityUnit;
    const normalized = this.normalizeMeasurementUnit(rawUnit);

    if (
      normalized === BaseUnit.G ||
      normalized === 'KG' ||
      normalized === 'JIN'
    ) {
      return BaseUnit.G;
    }
    if (normalized === BaseUnit.ML || normalized === 'L') {
      return BaseUnit.ML;
    }
    if (normalized === BaseUnit.PCS) {
      return BaseUnit.PCS;
    }

    throw new BadRequestException(
      `原料 ${requirement.ingredientName} 缺少可识别的库存基础单位，无法计算库存抵扣`,
    );
  }

  private resolveRequirementDensity(
    requirement: PurchaseRequirement,
    ingredient?: any,
  ): number | null {
    const density = Number(
      ingredient?.properties?.density_g_per_ml ??
        requirement.foodDensityGPerMl ??
        0,
    );
    return Number.isFinite(density) && density > 0 ? density : null;
  }

  private convertRequirementQuantityToInventoryBase(
    requirement: PurchaseRequirement,
    ingredient: any | undefined,
    quantity: number,
  ): number {
    const amount = Number(quantity || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      return 0;
    }

    return this.roundNumber(
      this.convertAmountToBaseQuantity({
        baseUnit: this.resolveInventoryBaseUnit(requirement, ingredient),
        inputUnit: requirement.quantityUnit,
        amount,
        density: this.resolveRequirementDensity(requirement, ingredient),
        ingredientName: requirement.ingredientName,
      }),
      3,
    );
  }

  private convertInventoryBaseQuantityToRequirementUnit(
    requirement: PurchaseRequirement,
    ingredient: any | undefined,
    quantity: number,
  ): number {
    const baseQuantity = Number(quantity || 0);
    if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) {
      return 0;
    }

    const baseUnit = this.resolveInventoryBaseUnit(requirement, ingredient);
    const outputUnit = this.normalizeMeasurementUnit(requirement.quantityUnit);
    const density = this.resolveRequirementDensity(requirement, ingredient);
    let converted = baseQuantity;

    if (baseUnit === BaseUnit.G) {
      switch (outputUnit) {
        case 'G':
          converted = baseQuantity;
          break;
        case 'KG':
          converted = baseQuantity / 1000;
          break;
        case 'JIN':
          converted = baseQuantity / 500;
          break;
        case 'ML':
          if (!density) {
            throw new BadRequestException(
              `${requirement.ingredientName} 缺少密度信息，无法把克换算为毫升`,
            );
          }
          converted = baseQuantity / density;
          break;
        case 'L':
          if (!density) {
            throw new BadRequestException(
              `${requirement.ingredientName} 缺少密度信息，无法把克换算为升`,
            );
          }
          converted = baseQuantity / density / 1000;
          break;
        default:
          converted = baseQuantity;
      }
    } else if (baseUnit === BaseUnit.ML) {
      switch (outputUnit) {
        case 'ML':
          converted = baseQuantity;
          break;
        case 'L':
          converted = baseQuantity / 1000;
          break;
        case 'G':
          if (!density) {
            throw new BadRequestException(
              `${requirement.ingredientName} 缺少密度信息，无法把毫升换算为克`,
            );
          }
          converted = baseQuantity * density;
          break;
        case 'KG':
          if (!density) {
            throw new BadRequestException(
              `${requirement.ingredientName} 缺少密度信息，无法把毫升换算为千克`,
            );
          }
          converted = (baseQuantity * density) / 1000;
          break;
        case 'JIN':
          if (!density) {
            throw new BadRequestException(
              `${requirement.ingredientName} 缺少密度信息，无法把毫升换算为斤`,
            );
          }
          converted = (baseQuantity * density) / 500;
          break;
        default:
          converted = baseQuantity;
      }
    } else if (baseUnit === BaseUnit.PCS) {
      converted = baseQuantity;
    }

    return this.roundNumber(converted, 3);
  }

  private async buildNormalizedPurchaseRecordData(
    purchaseItem: PurchaseItem,
    dto: AddPurchaseRecordDto | UpdatePurchaseRecordDto,
    existingRecord?: PurchaseRecord,
  ): Promise<NormalizedPurchaseRecordData> {
    const purchaseToBaseRatio = await this.resolvePurchaseToBaseRatio(
      purchaseItem,
      (dto as { procurementSkuId?: string | null }).procurementSkuId ?? null,
    );
    const baseUnit = this.resolveBaseUnit(purchaseItem);
    const density = this.resolveDensity(purchaseItem);
    const rawFactsProvided =
      dto.actualPackageCount !== undefined ||
      dto.actualPackageSize !== undefined ||
      dto.actualPackageUnit !== undefined;

    if (rawFactsProvided) {
      const packageCount =
        dto.actualPackageCount ?? existingRecord?.actualPackageCount;
      const packageSize =
        dto.actualPackageSize ?? existingRecord?.actualPackageSize;
      const packageUnit =
        dto.actualPackageUnit ?? existingRecord?.actualPackageUnit;

      if (
        !Number.isFinite(packageCount) ||
        (packageCount || 0) <= 0 ||
        !Number.isFinite(packageSize) ||
        (packageSize || 0) <= 0 ||
        !packageUnit ||
        packageUnit.trim().length === 0
      ) {
        throw new BadRequestException(
          '请填写完整的实际采购事实：件数、单件规格和规格单位',
        );
      }

      const baseQuantity = this.convertAmountToBaseQuantity({
        baseUnit,
        inputUnit: packageUnit,
        amount: packageCount! * packageSize!,
        density,
        ingredientName: purchaseItem.ingredientName,
      });

      return {
        actualQuantity: this.roundNumber(baseQuantity / purchaseToBaseRatio, 6),
        actualPackageCount: this.roundNumber(packageCount!, 3),
        actualPackageSize: this.roundNumber(packageSize!, 3),
        actualPackageUnit: packageUnit.trim(),
        actualBaseQuantity: this.roundNumber(baseQuantity, 6),
        actualBaseUnit: baseUnit,
      };
    }

    if (dto.actualQuantity !== undefined) {
      if (!Number.isFinite(dto.actualQuantity) || dto.actualQuantity <= 0) {
        throw new BadRequestException('实际采购数量必须大于 0');
      }

      return {
        actualQuantity: this.roundNumber(dto.actualQuantity, 6),
        actualBaseQuantity: this.roundNumber(
          dto.actualQuantity * purchaseToBaseRatio,
          6,
        ),
        actualBaseUnit: baseUnit,
      };
    }

    if (existingRecord) {
      return {
        actualQuantity: existingRecord.actualQuantity,
        actualPackageCount: existingRecord.actualPackageCount,
        actualPackageSize: existingRecord.actualPackageSize,
        actualPackageUnit: existingRecord.actualPackageUnit,
        actualBaseQuantity:
          existingRecord.actualBaseQuantity ??
          this.roundNumber(
            existingRecord.actualQuantity * purchaseToBaseRatio,
            6,
          ),
        actualBaseUnit: existingRecord.actualBaseUnit || baseUnit,
      };
    }

    throw new BadRequestException(
      '请填写实际采购数量，或填写件数、单件规格和规格单位',
    );
  }

  private computeItemIngredientDemandWeight(
    orderItem: any,
    snapItem: any,
  ): number {
    const qtyG = Math.max(0, Number(orderItem?.quantityG) || 0);
    const lossRate =
      Number(orderItem?.recipeSnapshot?.production_loss_rate) > 0
        ? Number(orderItem.recipeSnapshot.production_loss_rate)
        : 1.05;
    const ingType = String(snapItem?.ingredient_type || 'FOOD').toUpperCase();
    const amountG = Number(snapItem?.amount_g ?? snapItem?.amountG ?? 0);
    const ratio = Number(snapItem?.ratio_percent ?? snapItem?.ratioPercent ?? 0);
    if (ingType === 'SUPPLEMENT') {
      if (Number.isFinite(amountG) && amountG > 0) {
        return amountG * lossRate;
      }
      if (Number.isFinite(ratio) && ratio > 0 && qtyG > 0) {
        return qtyG * (ratio / 100) * lossRate;
      }
      return qtyG > 0 ? qtyG * lossRate : 1;
    }
    if (Number.isFinite(ratio) && ratio > 0 && qtyG > 0) {
      return qtyG * (ratio / 100) * lossRate;
    }
    if (Number.isFinite(amountG) && amountG > 0) {
      return amountG * lossRate;
    }
    return qtyG > 0 ? qtyG * lossRate : 1;
  }

  private scopeRemakePricingBreakdown(
    remakeOrder: any,
    originalOrder: any | null,
    originalBreakdown: any,
  ): any {
    if (!originalBreakdown) return null;
    const sourceItemIds: string[] = Array.isArray(
      remakeOrder?.remakeSourceOrderItemIds,
    )
      ? remakeOrder.remakeSourceOrderItemIds
      : [];
    const remakeItems: any[] = Array.isArray(remakeOrder?.items)
      ? remakeOrder.items
      : [];
    const originalItems: any[] = Array.isArray(originalOrder?.items)
      ? originalOrder.items
      : [];

    const isPartialRemake =
      (sourceItemIds.length > 0 &&
        (originalItems.length === 0 ||
          sourceItemIds.length < originalItems.length)) ||
      (remakeItems.length > 0 &&
        originalItems.length > 0 &&
        remakeItems.length < originalItems.length);

    if (!isPartialRemake) {
      return originalBreakdown;
    }

    const rawDetails: any[] = Array.isArray(originalBreakdown.ingredientDetails)
      ? originalBreakdown.ingredientDetails
      : [];
    if (rawDetails.length === 0) {
      return originalBreakdown;
    }

    const sourceIdSet = new Set(sourceItemIds.map((id) => String(id)));
    if (
      sourceIdSet.size > 0 &&
      rawDetails.some((d) => typeof d?.orderItemId === 'string' && d.orderItemId)
    ) {
      return {
        ...originalBreakdown,
        ingredientDetails: rawDetails.filter(
          (d) => !d?.orderItemId || sourceIdSet.has(String(d.orderItemId)),
        ),
      };
    }

    // 兼容历史未打 orderItemId 标记的多食谱原单快照：按被重做菜品与原单总菜品的各原料配比权重精确缩放
    const remakeDemandByIng = new Map<string, number>();
    for (const rItem of remakeItems) {
      for (const sItem of rItem?.recipeSnapshot?.items || []) {
        const ingId = sItem?.ingredient_id || sItem?.ingredientId;
        if (!ingId) continue;
        remakeDemandByIng.set(
          ingId,
          (remakeDemandByIng.get(ingId) ?? 0) +
            this.computeItemIngredientDemandWeight(rItem, sItem),
        );
      }
    }

    const origDemandByIng = new Map<string, number>();
    for (const oItem of originalItems) {
      for (const sItem of oItem?.recipeSnapshot?.items || []) {
        const ingId = sItem?.ingredient_id || sItem?.ingredientId;
        if (!ingId) continue;
        origDemandByIng.set(
          ingId,
          (origDemandByIng.get(ingId) ?? 0) +
            this.computeItemIngredientDemandWeight(oItem, sItem),
        );
      }
    }

    const scopedDetails: any[] = [];
    for (const detail of rawDetails) {
      const ingId = detail?.ingredientId;
      if (!ingId) continue;
      const remakeDemand = remakeDemandByIng.get(ingId) ?? 0;
      if (remakeDemand <= 0) continue;
      const origDemand = origDemandByIng.get(ingId) ?? remakeDemand;
      const ratio =
        origDemand > 0 ? Math.min(1, remakeDemand / origDemand) : 1;
      scopedDetails.push({
        ...detail,
        amount: Number(detail.amount || 0) * ratio,
        ...(detail.netAmount !== undefined
          ? { netAmount: Number(detail.netAmount || 0) * ratio }
          : {}),
        ...(detail.purchaseAmount !== undefined
          ? { purchaseAmount: Number(detail.purchaseAmount || 0) * ratio }
          : {}),
        cost: Number(detail.cost || 0) * ratio,
      });
    }

    return {
      ...originalBreakdown,
      ingredientDetails: scopedDetails,
    };
  }

  /**
   * 取这张订单的原料口径。
   *
   * 重做单是 0 元单、没有自己的定价快照；它是「同样的东西再做一份」，
   * 整单重做直接复用原单原料明细，局部重做仅截取/折算被重做食谱对应的原料明细。
   */
  private async resolveOrderPricingBreakdown(order: Order): Promise<any | null> {
    if (order.pricingBreakdownSnapshot) {
      return order.pricingBreakdownSnapshot as any;
    }
    if (!order.remakeFromOrderId) {
      return null;
    }
    const original = await this.orderRepository.findById(
      order.remakeFromOrderId,
    );
    const originalBreakdown = original?.pricingBreakdownSnapshot as any;
    if (!originalBreakdown) {
      this.logger.warn(
        `重做单 ${order.id} 找不到原单 ${order.remakeFromOrderId} 的定价快照，采购将漏算它的原料`,
      );
      return null;
    }
    return this.scopeRemakePricingBreakdown(
      order,
      original,
      originalBreakdown,
    );
  }

  private async buildIngredientLookupFromOrders(
    orders: Order[],
  ): Promise<Map<string, any>> {
    const detailsByOrder = await Promise.all(
      orders.map(async (order) => {
        const breakdown = await this.resolveOrderPricingBreakdown(order);
        return ((breakdown as any)?.ingredientDetails || []) as any[];
      }),
    );
    const ingredientIds = Array.from(
      new Set(
        detailsByOrder
          .flat()
          .map((detail: any) => detail?.ingredientId)
          .filter(Boolean),
      ),
    );

    if (ingredientIds.length === 0) {
      return new Map();
    }

    const ingredients =
      await this.ingredientRepository.findByIds(ingredientIds);
    return new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );
  }

  /**
   * 计算单条订单原料的采购毛需求（避免损耗/出成率与盘点实耗系数双重叠加，同时确保覆盖车间实际投料）：
   * - 食材：
   *   - 未校准且系数为默认 1.00 时：沿用订单快照里的 detail.amount（含手填出成率 × 配方损耗率）；
   *   - 已校准或手调系数时：改用不含手填出成率的 detail.purchaseAmount（净需求 × 配方损耗率）× 实耗系数。
   * - 补剂（2026-12-24 口径）：
   *   - 车间以「生料下锅总重（净重 × 配方生产损耗率）」投料；
   *   - 新订单快照（supplementBasis === 'RAW_INPUT'）的 netAmount 已是车间理论用量、purchaseAmount 已是车间用量 × 补剂损耗率；
   *   - 旧订单快照尚未包含配方生产损耗率时，自动补乘 recipeLossRate 对齐口径；
   *   - 未校准时按「车间用量 × 补剂损耗率」采购（留称量/撒漏余量）；已校准时按「车间用量 × 实耗系数」采购，不叠算补剂损耗率。
   */
  private resolveCalibratedPurchaseQuantity(
    detail: any,
    ingredientType: string | undefined,
    ingredient: any,
    recipeLossRate?: number,
  ): number {
    const type = String(ingredientType || detail?.type || '').toUpperCase();
    const factor = Number(ingredient?.consumptionFactor ?? 1);
    const hasCustomFactor =
      ingredient?.inventoryTracked !== false &&
      (Number(ingredient?.calibrationCount ?? 0) > 0 ||
        (Number.isFinite(factor) &&
          factor > 0 &&
          Math.abs(factor - 1) > 0.0005));

    if (type === 'FOOD' && hasCustomFactor) {
      const purchaseAmount = Number(detail?.purchaseAmount || 0);
      const baseWithoutYield =
        Number.isFinite(purchaseAmount) && purchaseAmount > 0
          ? purchaseAmount
          : this.resolveSnapshotPurchaseQuantity(detail, type);
      return this.applyConsumptionFactorToPurchaseQuantity(
        baseWithoutYield,
        ingredient,
      );
    }

    if (type === 'SUPPLEMENT') {
      const isRawInputBasis = detail?.supplementBasis === 'RAW_INPUT';
      const normalizedRecipeLossRate = Number(recipeLossRate);
      const legacyRecipeLossMultiplier =
        !isRawInputBasis &&
        Number.isFinite(normalizedRecipeLossRate) &&
        normalizedRecipeLossRate > 0
          ? normalizedRecipeLossRate
          : 1;

      if (hasCustomFactor) {
        const netAmount = Number(detail?.netAmount || 0);
        const workshopBase =
          Number.isFinite(netAmount) && netAmount > 0
            ? netAmount * legacyRecipeLossMultiplier
            : this.resolveSnapshotPurchaseQuantity(detail, type) *
              legacyRecipeLossMultiplier;
        return this.applyConsumptionFactorToPurchaseQuantity(
          this.roundNumber(workshopBase, 4),
          ingredient,
        );
      }

      const snapshotPurchase = this.resolveSnapshotPurchaseQuantity(
        detail,
        type,
      );
      const baseWithBuffer =
        legacyRecipeLossMultiplier !== 1
          ? this.roundNumber(snapshotPurchase * legacyRecipeLossMultiplier, 4)
          : snapshotPurchase;
      return this.applyConsumptionFactorToPurchaseQuantity(
        baseWithBuffer,
        ingredient,
      );
    }

    const baseQuantity = this.resolveSnapshotPurchaseQuantity(detail, type);
    return this.applyConsumptionFactorToPurchaseQuantity(
      baseQuantity,
      ingredient,
    );
  }

  private applyConsumptionFactorToPurchaseQuantity(
    quantity: number,
    ingredient: any,
  ): number {
    if (ingredient?.inventoryTracked === false) {
      return quantity;
    }
    const factor = Number(ingredient?.consumptionFactor ?? 1);
    if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 0.0005) {
      return quantity;
    }
    return this.roundNumber(quantity * factor, 3);
  }

  private resolveSnapshotPurchaseQuantity(
    detail: any,
    ingredientType?: string,
  ): number {
    const type = String(ingredientType || detail?.type || '').toUpperCase();
    const amount = Number(detail?.amount || 0);
    const purchaseAmount = Number(detail?.purchaseAmount || 0);

    if (type === 'FOOD' && Number.isFinite(amount) && amount > 0) {
      return amount;
    }

    if (Number.isFinite(purchaseAmount) && purchaseAmount > 0) {
      return purchaseAmount;
    }

    return Number.isFinite(amount) && amount > 0 ? amount : 0;
  }

  /**
   * 采购预估成本：按原料档案的当前单价（元/g、元/ml、元/个）折算。
   *
   * 用量沿用订单快照（FOOD 为 kg、补剂为件），只把成本换成当前价；
   * 取不到价格时回退到快照里的历史成本。
   */
  private resolveRequirementCostFromCurrentPrice(params: {
    ingredient: any;
    type: string;
    quantity: number;
    fallbackCost: number;
  }): number {
    const { ingredient, type, quantity, fallbackCost } = params;
    const safeFallback = this.roundNumber(
      Number.isFinite(fallbackCost) ? fallbackCost : 0,
      2,
    );
    if (!ingredient || !Number.isFinite(quantity) || quantity <= 0) {
      return safeFallback;
    }

    const unitCost = Number(ingredient.getUnitCost?.() ?? 0);
    if (!Number.isFinite(unitCost) || unitCost <= 0) {
      return safeFallback;
    }

    let baseQuantity = quantity;
    if (type === 'FOOD') {
      const grams = quantity * 1000;
      if (ingredient.baseUnit === 'ML') {
        const density = Number(
          (ingredient.properties as any)?.density_g_per_ml,
        );
        if (!Number.isFinite(density) || density <= 0) {
          return safeFallback;
        }
        baseQuantity = grams / density;
      } else {
        baseQuantity = grams;
      }
    }

    return this.roundNumber(baseQuantity * unitCost, 2);
  }

  private async calculatePurchaseRequirementsFromOrders(
    orders: Order[],
    excludePurchaseListId?: string,
  ): Promise<PurchaseRequirement[]> {
    if (orders.length === 0) {
      return [];
    }

    const ingredientLookup = await this.buildIngredientLookupFromOrders(orders);
    const ingredientMap = new Map<string, PurchaseRequirement>();

    for (const order of orders) {
      const pricingBreakdown = await this.resolveOrderPricingBreakdown(order);
      if (!pricingBreakdown) {
        this.logger.warn(
          `Order ${order.id} has no pricing breakdown snapshot, skipping`,
        );
        continue;
      }

      const ingredientDetails = pricingBreakdown.ingredientDetails || [];

      const recipeSnapshotMap = new Map<string, any>();
      const recipeLossRateByIngredient = new Map<string, number>();
      for (const orderItem of order.items) {
        const orderLossRate = Number(
          orderItem.recipeSnapshot?.production_loss_rate ?? 0,
        );
        if (orderItem.recipeSnapshot?.items) {
          for (const item of orderItem.recipeSnapshot.items) {
            recipeSnapshotMap.set(item.ingredient_id, item);
            if (Number.isFinite(orderLossRate) && orderLossRate > 0) {
              recipeLossRateByIngredient.set(item.ingredient_id, orderLossRate);
            }
          }
        }
      }

      for (const detail of ingredientDetails) {
        const ingredientId = detail.ingredientId;
        const procurementSkuId = detail.procurementSkuId || undefined;
        const key = this.buildPurchaseRequirementKey(
          ingredientId,
          procurementSkuId,
        );
        const recipeItem = recipeSnapshotMap.get(ingredientId);
        if (!recipeItem) {
          this.logger.warn(
            `Ingredient ${ingredientId} (${detail.name}) not found in recipe snapshot, skipping`,
          );
          continue;
        }

        const type = recipeItem.ingredient_type || detail.type || 'FOOD';
        const ingredient = ingredientLookup.get(ingredientId);
        const purchaseQuantity = this.resolveCalibratedPurchaseQuantity(
          detail,
          type,
          ingredient,
          recipeLossRateByIngredient.get(ingredientId),
        );
        const itemLossRate =
          type === 'FOOD'
            ? recipeLossRateByIngredient.get(ingredientId) || 1.05
            : Number((recipeItem?.properties as any)?.production_loss_rate) || 1;
        const itemNetQuantity = this.extractOrderDetailNetQuantity(
          detail,
          type,
          itemLossRate,
        );
        if (purchaseQuantity <= 0) {
          this.logger.warn(
            `Skipping ingredient ${detail.name} due to non-positive quantity: ${purchaseQuantity}`,
          );
          continue;
        }

        // 采购预估按「当前原料价」重算，不再沿用订单下单时的成本快照：
        // 快照可能是几周前、甚至带着历史错误的价格（2026-11-04 小米事故）。
        const totalCost = this.resolveRequirementCostFromCurrentPrice({
          ingredient,
          type,
          quantity: purchaseQuantity,
          fallbackCost: Number(detail.cost) || 0,
        });
        const preparationMethods = resolvePreparationMethodTokens(
          (detail as any).preparationMethod,
          new Map(),
          { preserveUnresolvedLegacy: false },
        );

        if (ingredientMap.has(key)) {
          const existing = ingredientMap.get(key)!;
          const prevNet = existing.netQuantity ?? 0;
          existing.quantityNeeded += purchaseQuantity;
          existing.netQuantity = prevNet + itemNetQuantity;
          existing.estimatedCost += totalCost;
          if (prevNet + itemNetQuantity > 0) {
            existing.productionLossRate = this.roundNumber(
              ((existing.productionLossRate ?? itemLossRate) * prevNet +
                itemLossRate * itemNetQuantity) /
                (prevNet + itemNetQuantity),
              4,
            );
          }
          existing.preparationMethods = this.mergePreparationMethods(
            existing.preparationMethods,
            preparationMethods,
          );
          if (recipeItem.sort_order !== undefined) {
            existing.minSortOrder = Math.min(
              existing.minSortOrder ?? 99999,
              recipeItem.sort_order,
            );
          }
        } else {
          const ingredient = ingredientLookup.get(ingredientId);
          const demandUnit =
            type === 'SUPPLEMENT'
              ? ingredient?.unitDisplayLabel ||
                detail.displayUnit ||
                detail.unit ||
                'G'
              : detail.unit || 'G';
          const demandDisplayUnit =
            type === 'SUPPLEMENT'
              ? ingredient?.unitDisplayLabel || detail.displayUnit || demandUnit
              : detail.displayUnit;
          ingredientMap.set(key, {
            ingredientId,
            ingredientName: detail.name,
            type,
            quantityNeeded: purchaseQuantity,
            netQuantity: itemNetQuantity,
            quantityUnit: demandUnit,
            estimatedCost: totalCost,
            productionLossRate: itemLossRate,
            preparationMethods:
              preparationMethods.length > 0 ? preparationMethods : undefined,
            purchaseChannel: detail.purchaseChannel,
            productModel: detail.productModel,
            displayUnit: demandDisplayUnit,
            procurementSkuId,
            procurementSkuName: detail.procurementSkuName || undefined,
            ingredientBaseUnit: ingredient?.baseUnit,
            foodDensityGPerMl:
              ingredient?.baseUnit === 'ML'
                ? Number(
                    (ingredient.properties as any)?.density_g_per_ml ?? 0,
                  ) || null
                : null,
            minSortOrder: recipeItem.sort_order,
          });
        }
      }
    }

    const requirements = Array.from(ingredientMap.values()).sort((a, b) => {
      const typeOrder = { FOOD: 1, SUPPLEMENT: 2, PACKAGING: 3 };
      const typeDiff = typeOrder[a.type] - typeOrder[b.type];
      if (typeDiff !== 0) return typeDiff;

      return (a.minSortOrder ?? 99999) - (b.minSortOrder ?? 99999);
    });

    const enrichedRequirements = await this.enrichRequirementsWithCatalogData(
      requirements,
      ingredientLookup,
    );

    const targetDates = orders
      .map((order) => order.targetProductionDate)
      .filter(Boolean)
      .map((value) => new Date(value as any).getTime());
    let inTransitRange: { start: Date; end: Date } | undefined;
    if (targetDates.length > 0) {
      const min = new Date(Math.min(...targetDates));
      const max = new Date(Math.max(...targetDates));
      inTransitRange = {
        start: new Date(min.getFullYear(), min.getMonth(), min.getDate()),
        end: new Date(
          max.getFullYear(),
          max.getMonth(),
          max.getDate(),
          23,
          59,
          59,
          999,
        ),
      };
    }

    return this.applyInventoryAvailability(
      enrichedRequirements,
      ingredientLookup,
      inTransitRange,
      excludePurchaseListId,
    );
  }

  async getStockReplenishmentIngredients(params?: {
    keyword?: string;
    type?: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
    onlyNeedsReplenishment?: boolean;
    includeDaily?: boolean;
    includeUntracked?: boolean;
    /** 是否包含未开启用于采购/生产且非补剂商城在售的原料（默认不包含） */
    includeInactive?: boolean;
    /** 预取好的余额（员工端首页一次 groupBy），传了就不再逐个原料查 */
    balances?: Map<string, number>;
  }): Promise<StockReplenishmentInsight[]> {
    const keywordTerms = await this.expandIngredientSearchTerms(
      params?.keyword,
    );
    const ingredients = await this.ingredientRepository.findAll();
    const procurementSkuMap = await this.procurementSkuService.batchFindActive(
      ingredients.map((ingredient) => ingredient.id),
    );
    const filteredIngredients = ingredients
      .filter(
        (ingredient) =>
          params?.includeInactive === true ||
          ingredient.procurementEnabled === true ||
          (ingredient.type === 'SUPPLEMENT' &&
            ingredient.supplementRetailEnabled === true),
      )
      .filter(
        (ingredient) =>
          params?.includeUntracked === true ||
          ingredient.inventoryTracked !== false,
      )
      .filter(
        (ingredient) =>
          params?.includeDaily !== false ||
          ingredient.procurementStrategy !==
            IngredientProcurementStrategy.DAILY_PURCHASE,
      )
      .filter((ingredient) => !params?.type || ingredient.type === params.type)
      .filter((ingredient) => {
        if (!keywordTerms.length) {
          return true;
        }

        return [
          ingredient.name,
          ingredient.purchaseChannel,
          ingredient.productModel,
        ]
          .concat(
            (procurementSkuMap[ingredient.id] || []).flatMap((sku) => [
              sku.name,
              sku.purchaseChannel,
              sku.productModel,
            ]),
          )
          .filter(Boolean)
          .some((value) => {
            const normalizedValue = this.normalizeComparableText(value);
            return (
              !!normalizedValue &&
              keywordTerms.some((term) => normalizedValue.includes(term))
            );
          });
      });

    const currentStocks: Array<readonly [string, number]> = params?.balances
      ? filteredIngredients.map(
          (ingredient) =>
            [ingredient.id, params.balances!.get(ingredient.id) ?? 0] as const,
        )
      : await Promise.all(
          filteredIngredients.map(async (ingredient) => {
            const balance =
              await this.inventoryService.getBalanceByIngredient(ingredient.id);
            return [ingredient.id, balance] as const;
          }),
        );
    const currentStockMap = new Map(currentStocks);
    // 2026-12-21：安全库存与备货提醒只认「已下单未到货的补货记录」（replenishmentInTransit），
    // 不再把当天给顾客订单准备的待买日采清单（getInTransitByIngredientIds）算作库存补货在途，
    // 避免订单用料掩盖安全库存缺口。
    const replenishmentInTransitMap =
      typeof (this.inventoryService as any)
        .getReplenishmentInTransitByIngredientIds === 'function'
        ? await this.inventoryService.getReplenishmentInTransitByIngredientIds(
            filteredIngredients.map((ingredient) => ingredient.id),
          )
        : new Map<string, number>();
    const ingredientLookup = new Map(
      filteredIngredients.map((ingredient) => [ingredient.id, ingredient]),
    );

    let insights = filteredIngredients.map(
      (ingredient): StockReplenishmentInsight => {
        const profile = this.resolveProcurementExecutionProfile({
          ingredient,
          procurementSkus: procurementSkuMap[ingredient.id] || [],
        });
        const currentStock = this.roundNumber(
          currentStockMap.get(ingredient.id) ?? 0,
          3,
        );
        const replenishmentInTransitBaseQuantity = this.roundNumber(
          replenishmentInTransitMap.get(ingredient.id) ?? 0,
          3,
        );
        const availableBaseQuantity = this.roundNumber(
          currentStock + replenishmentInTransitBaseQuantity,
          3,
        );
        const baseRatio =
          profile.purchaseToBaseRatio > 0 ? profile.purchaseToBaseRatio : 0;
        const replenishmentInTransitQuantity =
          baseRatio > 0
            ? this.roundNumber(
                replenishmentInTransitBaseQuantity / baseRatio,
                3,
              )
            : 0;
        const availableQuantity =
          baseRatio > 0
            ? this.roundNumber(availableBaseQuantity / baseRatio, 3)
            : 0;
        const isTracked = ingredient.inventoryTracked !== false;
        const effectiveSafetyStock = isTracked
          ? (profile.safetyStock ?? null)
          : null;
        const inTransitBaseQuantity = 0;
        const stockStatus: StockLevelStatus = isTracked
          ? this.getStockLevelStatus({
              currentStock,
              safetyStock: effectiveSafetyStock,
              inTransitBaseQuantity: replenishmentInTransitBaseQuantity,
            })
          : 'NO_POLICY';
        const targetBaseQuantity = effectiveSafetyStock;
        const suggestedBaseQuantity =
          isTracked &&
          stockStatus === 'NEEDS_REPLENISHMENT' &&
          targetBaseQuantity !== null
            ? this.roundNumber(
                Math.max(targetBaseQuantity - availableBaseQuantity, 0),
                3,
              )
            : 0;
        const suggestedPurchaseQuantity =
          suggestedBaseQuantity > 0
            ? this.roundUpNumber(
                suggestedBaseQuantity / profile.purchaseToBaseRatio,
                3,
              )
            : 0;
        const netShortageBaseQuantity = suggestedBaseQuantity;
        const inTransitQuantity = 0;
        const netShortageQuantity =
          profile.purchaseToBaseRatio > 0
            ? this.roundNumber(
                netShortageBaseQuantity / profile.purchaseToBaseRatio,
                3,
              )
            : 0;
        // 每基准单位成本：食材的库存成本列必须用这个，不能直接拿
        // 「每个采购单位」的价（秋刀鱼 9.99/袋 ÷ 200g = 0.049950/g）。
        const unitCost = this.roundNumber(
          perBaseUnitCost(
            profile.currentPricePerPurchaseUnit,
            profile.purchaseToBaseRatio,
          ) ?? 0,
          6,
        );

        return {
          id: ingredient.id,
          name: ingredient.name,
          type: ingredient.type,
          procurementStrategy: ingredient.procurementStrategy,
          procurementEnabled: Boolean(ingredient.procurementEnabled),
          inventoryTracked: ingredient.inventoryTracked !== false,
          consumptionFactor: Number((ingredient as any).consumptionFactor ?? 1),
          calibrationCount: Number((ingredient as any).calibrationCount ?? 0),
          netOrderingEnabled: Boolean((ingredient as any).netOrderingEnabled),
          lastCalibratedAt: (ingredient as any).lastCalibratedAt
            ? new Date((ingredient as any).lastCalibratedAt).toISOString()
            : null,
          baseUnit: ingredient.baseUnit,
          stockUnitLabel:
            ingredient.unitDisplayLabel || resolveBaseUnitLabel(ingredient.baseUnit),
          purchaseUnit: profile.purchaseUnit,
          purchaseToBaseRatio: profile.purchaseToBaseRatio,
          unitDisplayLabel: profile.displayUnit || ingredient.unitDisplayLabel,
          purchaseChannel: profile.purchaseChannel,
          productModel: profile.productModel,
          procurementSkuId: profile.procurementSku?.id,
          procurementSkuName: profile.procurementSku?.name,
          currentPricePerPurchaseUnit: profile.currentPricePerPurchaseUnit,
          unitCost,
          effectivePricePerPurchaseUnit: profile.effectivePricePerPurchaseUnit,
          currentStock,
          safetyStock: effectiveSafetyStock,
          reorderPoint: profile.reorderPoint,
          targetStock: profile.targetStock,
          stockStatus,
          suggestedBaseQuantity,
          suggestedPurchaseQuantity,
          suggestedEstimatedCost: this.roundNumber(
            suggestedPurchaseQuantity * profile.effectivePricePerPurchaseUnit,
            2,
          ),
          inTransitBaseQuantity,
          inTransitQuantity,
          replenishmentInTransitBaseQuantity,
          replenishmentInTransitQuantity,
          availableBaseQuantity,
          availableQuantity,
          netShortageBaseQuantity,
          netShortageQuantity,
          netShortageEstimatedCost: this.roundNumber(
            netShortageQuantity * profile.effectivePricePerPurchaseUnit,
            2,
          ),
        };
      },
    );

    const replenishmentRequirements = insights
      .filter((item) => item.suggestedPurchaseQuantity > 0)
      .map(
        (item): PurchaseRequirement => ({
          ingredientId: item.id,
          ingredientName: item.name,
          type: item.type,
          quantityNeeded: item.suggestedPurchaseQuantity,
          quantityUnit: item.purchaseUnit,
          estimatedCost: item.suggestedEstimatedCost,
          purchaseChannel: item.purchaseChannel || undefined,
          productModel: item.productModel || undefined,
          displayUnit: item.unitDisplayLabel || item.purchaseUnit,
          procurementSkuId: item.procurementSkuId,
          procurementSkuName: item.procurementSkuName,
        }),
      );

    const enrichedRequirements = await this.enrichRequirementsWithCatalogData(
      replenishmentRequirements,
      ingredientLookup,
    );
    const enrichedRequirementMap = new Map(
      enrichedRequirements.map((requirement) => [
        requirement.ingredientId,
        requirement,
      ]),
    );

    insights = insights
      .map((item) => {
        const enriched = enrichedRequirementMap.get(item.id);
        if (!enriched) {
          return item;
        }
        return {
          ...item,
          purchaseChannel: enriched.purchaseChannel || item.purchaseChannel,
          productModel: enriched.productModel || item.productModel,
          suggestedProductId: enriched.suggestedProductId,
          suggestedProductName: enriched.suggestedProductName,
        };
      })
      .filter(
        (item) =>
          !params?.onlyNeedsReplenishment ||
          (item.inventoryTracked !== false &&
            item.stockStatus === 'NEEDS_REPLENISHMENT'),
      )
      .sort((left, right) => {
        const statusOrder: Record<StockLevelStatus, number> = {
          NEEDS_REPLENISHMENT: 1,
          LOW_STOCK: 2,
          SUFFICIENT: 3,
          NO_POLICY: 4,
        };
        const strategyOrder = {
          [IngredientProcurementStrategy.STOCK_REPLENISHMENT]: 1,
          [IngredientProcurementStrategy.HYBRID]: 2,
          [IngredientProcurementStrategy.DAILY_PURCHASE]: 3,
        };
        const leftRank =
          left.inventoryTracked === false ? 5 : statusOrder[left.stockStatus];
        const rightRank =
          right.inventoryTracked === false ? 5 : statusOrder[right.stockStatus];
        if (leftRank !== rightRank) {
          return leftRank - rightRank;
        }
        if (left.procurementStrategy !== right.procurementStrategy) {
          return (
            strategyOrder[left.procurementStrategy] -
            strategyOrder[right.procurementStrategy]
          );
        }
        if (left.type !== right.type) {
          const typeOrder = { FOOD: 1, SUPPLEMENT: 2, PACKAGING: 3 };
          return typeOrder[left.type] - typeOrder[right.type];
        }
        return left.name.localeCompare(right.name, 'zh-CN');
      });

    await this.recordStockReplenishmentSearch(params?.keyword, insights.length);

    return insights;
  }

  /**
   * 为**试吃装备货生产单**生成采购清单
   *
   * 与订单采购清单的区别只有一个来源：这里没有顾客订单，
   * 用料直接来自备货单建单时冻结的快照。
   * 除此之外**全部复用同一套逻辑** —— 原料库存抵扣、推荐 SKU、
   * 采购缺口计算、库存占用登记，一行都不另写：
   * 两套算法早晚会算出两个数，那才是最贵的坑。
   */
  async generatePurchaseListFromTastingPackPlan(params: {
    planId: string;
    ingredientDetails: Array<Record<string, any>>;
    targetDate: string;
    createdById: string;
  }): Promise<PurchaseList> {
    const details = params.ingredientDetails || [];
    if (details.length === 0) {
      throw new BadRequestException('备货单没有用料需求，无法生成采购清单');
    }

    const targetDate = new Date(`${params.targetDate}T12:00:00`);
    if (isNaN(targetDate.getTime())) {
      throw new BadRequestException(
        `日期格式无效。期望格式：YYYY-MM-DD，实际值：${params.targetDate}`,
      );
    }

    const ingredientIds = Array.from(
      new Set(details.map((detail) => detail.ingredientId).filter(Boolean)),
    );
    const ingredients = await this.ingredientRepository.findByIds(
      ingredientIds as string[],
    );
    const ingredientLookup = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );

    const requirements = this.buildRequirementsFromIngredientDetails(
      details,
      ingredientLookup,
    );
    if (requirements.length === 0) {
      throw new BadRequestException('备货单用料换算后没有任何有效需求');
    }

    const enriched = await this.enrichRequirementsWithCatalogData(
      requirements,
      ingredientLookup,
    );

    const buildSavedPurchaseList = (
      id: string,
      purchaseRequirements: PurchaseRequirement[],
    ) => {
      const totalEstimatedCost = purchaseRequirements.reduce(
        (sum, requirement) => sum + requirement.estimatedCost,
        0,
      );
      const items = purchaseRequirements.map(
        (req) =>
          new PurchaseItem({
            purchaseListId: id,
            ingredientId: req.ingredientId,
            procurementSkuId: req.procurementSkuId,
            procurementSkuName: req.procurementSkuName,
            suggestedProductId: req.suggestedProductId,
            suggestedProductName: req.suggestedProductName,
            ingredientName: req.ingredientName,
            type: req.type,
            quantityNeeded: req.quantityNeeded,
            quantityUnit: req.quantityUnit,
            estimatedCost: req.estimatedCost,
            grossQuantityNeeded: req.grossQuantityNeeded,
            stockDeductedQuantity: req.stockDeductedQuantity,
            purchaseShortageQuantity: req.purchaseShortageQuantity,
            onHandQuantity: req.onHandQuantity,
            allocatedQuantity: req.allocatedQuantity,
            availableQuantity: req.availableQuantity,
            usesInventory: req.usesInventory,
            purchaseChannel: req.purchaseChannel,
            productModel: req.productModel,
            displayUnit: req.displayUnit,
            ...this.getSupplementNoPurchaseDefaults(req.type),
          }),
      );
      return new PurchaseList({
        id,
        targetDate,
        kind: PurchaseListKind.ORDER_DEMAND,
        status: PurchaseListStatus.PENDING,
        totalEstimatedCost,
        itemCount: items.length,
        createdById: params.createdById,
        sourceOrderIds: [],
        sourceTastingPackPlanId: params.planId,
        orderDateSnapshot: {},
        items,
      });
    };

    let saved: PurchaseList;
    if (typeof (this.prisma as any)?.$transaction === 'function') {
      saved = await this.prisma.$transaction(async (tx) => {
        // 与自动试吃合并采购共用同一把按日期串行化的锁，防止手工与自动并发重复抵扣同一笔现货
        if (typeof (tx as any).$executeRaw === 'function') {
          await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tasting_purchase_list:${params.targetDate}`}))`;
        }

        const purchaseRequirements = await this.applyInventoryAvailability(
          enriched,
          ingredientLookup,
          undefined,
          undefined,
          tx,
        );
        const totalEstimatedCost = purchaseRequirements.reduce(
          (sum, requirement) => sum + requirement.estimatedCost,
          0,
        );

        const createdList = await tx.purchaseList.create({
          data: {
            targetDate,
            kind: PurchaseListKind.ORDER_DEMAND as any,
            status: PurchaseListStatus.PENDING as any,
            totalEstimatedCost,
            itemCount: purchaseRequirements.length,
            createdById: params.createdById,
            payerAccount: 'PERSONAL_WECHAT',
            sourceOrderIds: [],
            sourceTastingPackPlanId: params.planId,
            orderDateSnapshot: {},
            items: {
              create: purchaseRequirements.map((req) => ({
                ingredientId: req.ingredientId,
                procurementSkuId: req.procurementSkuId ?? null,
                procurementSkuName: req.procurementSkuName ?? null,
                suggestedProductId: req.suggestedProductId ?? null,
                suggestedProductName: req.suggestedProductName ?? null,
                ingredientName: req.ingredientName,
                type: req.type as any,
                quantityNeeded: req.quantityNeeded,
                quantityUnit: req.quantityUnit,
                estimatedCost: req.estimatedCost,
                grossQuantityNeeded:
                  req.grossQuantityNeeded ?? req.quantityNeeded,
                stockDeductedQuantity: req.stockDeductedQuantity ?? 0,
                purchaseShortageQuantity:
                  req.purchaseShortageQuantity ?? req.quantityNeeded,
                onHandQuantity: req.onHandQuantity ?? 0,
                allocatedQuantity: req.allocatedQuantity ?? 0,
                availableQuantity: req.availableQuantity ?? 0,
                usesInventory: req.usesInventory ?? false,
                purchaseChannel: req.purchaseChannel ?? null,
                productModel: req.productModel ?? null,
                displayUnit: req.displayUnit ?? null,
                ...this.getSupplementNoPurchaseDefaults(req.type),
              })),
            },
          },
          select: { id: true },
        });

        const allocationLines =
          this.buildInventoryAllocationLines(purchaseRequirements);
        if (allocationLines.length > 0) {
          await this.inventoryService.createAllocationForOrderDemand(
            {
              targetDate,
              purchaseListId: createdList.id,
              sourceOrderIds: [],
              createdById: params.createdById,
              lines: allocationLines,
            },
            tx,
          );
        }

        return buildSavedPurchaseList(createdList.id, purchaseRequirements);
      });
    } else {
      const purchaseRequirements = await this.applyInventoryAvailability(
        enriched,
        ingredientLookup,
      );
      const purchaseList = buildSavedPurchaseList('', purchaseRequirements);
      saved = await this.purchaseListRepository.save(purchaseList);
      const allocationLines =
        this.buildInventoryAllocationLines(purchaseRequirements);
      if (allocationLines.length > 0) {
        await this.inventoryService.createAllocationForOrderDemand({
          targetDate,
          purchaseListId: saved.id,
          sourceOrderIds: [],
          createdById: params.createdById,
          lines: allocationLines,
        });
      }
    }

    this.logger.log(
      `备货采购清单 ${saved.id} 已生成：${saved.items.length} 项，来自备货单 ${params.planId}`,
    );
    return saved;
  }

  /**
   * 同日缺货试吃采购自动合并为一张 PENDING「试吃装采购」清单；
   * 若当天已有未完成的试吃采购单则把原料需求累加进去，若已完成或不存在则新开一张。
   *
   * 关键并发保护：可用库存查询、采购项合并/建单与库存预占写入全部放在同一把按日期串行化的
   * advisory lock 事务内完成，防止同日多食谱并发缺货时重复抵扣同一笔现存库存。
   */
  async prepareTastingPurchaseListMerge(
    ingredientDetails: Array<Record<string, any>>,
  ): Promise<{
    ingredientLookup: Map<string, any>;
    enriched: any[];
  }> {
    const details = ingredientDetails || [];
    const ingredientIds = Array.from(
      new Set(details.map((d) => d.ingredientId).filter(Boolean)),
    );
    const ingredients =
      ingredientIds.length > 0
        ? await this.ingredientRepository.findByIds(ingredientIds as string[])
        : [];
    const ingredientLookup = new Map(ingredients.map((i) => [i.id, i]));
    const requirements = this.buildRequirementsFromIngredientDetails(
      details,
      ingredientLookup,
    );
    const enriched = await this.enrichRequirementsWithCatalogData(
      requirements,
      ingredientLookup,
    );
    return { ingredientLookup, enriched };
  }

  async mergeOrCreateTastingPurchaseList(params: {
    planId: string;
    ingredientDetails: Array<Record<string, any>>;
    targetDate: string;
    createdById: string;
    tx?: any;
    preparedMerge?: {
      ingredientLookup: Map<string, any>;
      enriched: any[];
    };
  }): Promise<{ id: string; merged: boolean }> {
    const startOfDay = new Date(`${params.targetDate}T00:00:00+08:00`);
    const endOfDay = new Date(`${params.targetDate}T23:59:59.999+08:00`);
    const targetDate = new Date(`${params.targetDate}T12:00:00`);
    if (isNaN(targetDate.getTime())) {
      throw new BadRequestException(
        `日期格式无效。期望格式：YYYY-MM-DD，实际值：${params.targetDate}`,
      );
    }

    const { ingredientLookup, enriched } =
      params.preparedMerge ??
      (await this.prepareTastingPurchaseListMerge(
        params.ingredientDetails || [],
      ));

    const runMerge = async (tx: any) => {
      // 同日试吃装采购清单按 targetDate 串行化：防并发多食谱缺货同时建出两张试吃装采购单、丢增量或重复抵扣现存库存
      if (typeof (tx as any).$executeRaw === 'function') {
        await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tasting_purchase_list:${params.targetDate}`}))`;
      }

      // 在事务锁内重查实时可用库存并抵扣，确保前一个事务刚写入的预占已生效
      const purchaseRequirements = await this.applyInventoryAvailability(
        enriched,
        ingredientLookup,
        undefined,
        undefined,
        tx,
      );
      if (purchaseRequirements.length === 0) {
        throw new BadRequestException('备货单用料换算后没有任何有效需求');
      }

      const existing = await (tx.purchaseList ?? this.prisma.purchaseList).findFirst({
        where: {
          kind: PurchaseListKind.ORDER_DEMAND as any,
          status: PurchaseListStatus.PENDING as any,
          voidedAt: null,
          sourceTastingPackPlanId: { not: null },
          targetDate: { gte: startOfDay, lte: endOfDay },
        },
        include: { items: true },
        orderBy: { createdAt: 'desc' },
      });

      if (!existing) {
        const totalEstimatedCost = purchaseRequirements.reduce(
          (sum, req) => sum + req.estimatedCost,
          0,
        );
        const createdList = await tx.purchaseList.create({
          data: {
            targetDate,
            kind: PurchaseListKind.ORDER_DEMAND as any,
            status: PurchaseListStatus.PENDING as any,
            totalEstimatedCost,
            itemCount: purchaseRequirements.length,
            createdById: params.createdById,
            payerAccount: 'PERSONAL_WECHAT',
            sourceOrderIds: [],
            sourceTastingPackPlanId: params.planId,
            orderDateSnapshot: {},
            items: {
              create: purchaseRequirements.map((req) => ({
                ingredientId: req.ingredientId,
                procurementSkuId: req.procurementSkuId ?? null,
                procurementSkuName: req.procurementSkuName ?? null,
                suggestedProductId: req.suggestedProductId ?? null,
                suggestedProductName: req.suggestedProductName ?? null,
                ingredientName: req.ingredientName,
                type: req.type as any,
                quantityNeeded: req.quantityNeeded,
                quantityUnit: req.quantityUnit,
                estimatedCost: req.estimatedCost,
                grossQuantityNeeded: req.grossQuantityNeeded ?? req.quantityNeeded,
                stockDeductedQuantity: req.stockDeductedQuantity ?? 0,
                purchaseShortageQuantity:
                  req.purchaseShortageQuantity ?? req.quantityNeeded,
                onHandQuantity: req.onHandQuantity ?? 0,
                allocatedQuantity: req.allocatedQuantity ?? 0,
                availableQuantity: req.availableQuantity ?? 0,
                usesInventory: req.usesInventory ?? false,
                purchaseChannel: req.purchaseChannel ?? null,
                productModel: req.productModel ?? null,
                displayUnit: req.displayUnit ?? null,
                ...this.getSupplementNoPurchaseDefaults(req.type),
              })),
            },
          },
          select: { id: true },
        });

        const allocationLines =
          this.buildInventoryAllocationLines(purchaseRequirements);
        if (allocationLines.length > 0) {
          await this.inventoryService.createAllocationForOrderDemand(
            {
              targetDate,
              purchaseListId: createdList.id,
              sourceOrderIds: [],
              createdById: params.createdById,
              lines: allocationLines,
            },
            tx,
          );
        }

        return { id: createdList.id, merged: false };
      }

      const existingByIngredient = new Map<string, any>(
        existing.items.map((item: any) => [item.ingredientId, item]),
      );
      let addedCost = 0;
      let addedCount = 0;

      for (const req of purchaseRequirements) {
        const match = existingByIngredient.get(req.ingredientId);
        addedCost += req.estimatedCost;
        if (match) {
          const priorDeducted = Number(match.stockDeductedQuantity ?? 0);
          // 合并口径对账：req.allocatedQuantity 包含了本清单上一次合并刚建的预占，
          // 必须扣除 priorDeducted 才代表“除本单外的其他占用”，确保页面展示 available >= stockDeducted；
          // 若本次 req.usesInventory=false，则保留原有库存快照不被 0 覆盖。
          const nextOnHand = req.usesInventory
            ? (req.onHandQuantity ?? 0)
            : Number(match.onHandQuantity ?? 0);
          const nextAllocated = req.usesInventory
            ? Math.max(0, (req.allocatedQuantity ?? 0) - priorDeducted)
            : Number(match.allocatedQuantity ?? 0);
          const nextAvailable = req.usesInventory
            ? Math.max(0, nextOnHand - nextAllocated)
            : Number(match.availableQuantity ?? 0);
          await tx.purchaseItem.update({
            where: { id: match.id },
            data: {
              quantityNeeded: Number(match.quantityNeeded) + req.quantityNeeded,
              estimatedCost: Number(match.estimatedCost) + req.estimatedCost,
              grossQuantityNeeded:
                Number(match.grossQuantityNeeded ?? 0) +
                (req.grossQuantityNeeded ?? req.quantityNeeded),
              stockDeductedQuantity:
                priorDeducted + (req.stockDeductedQuantity ?? 0),
              purchaseShortageQuantity:
                Number(match.purchaseShortageQuantity ?? 0) +
                (req.purchaseShortageQuantity ?? req.quantityNeeded),
              usesInventory:
                Boolean(match.usesInventory) || Boolean(req.usesInventory),
              onHandQuantity: nextOnHand,
              allocatedQuantity: nextAllocated,
              availableQuantity: nextAvailable,
            },
          });
        } else {
          await tx.purchaseItem.create({
            data: {
              purchaseListId: existing.id,
              ingredientId: req.ingredientId,
              procurementSkuId: req.procurementSkuId ?? null,
              procurementSkuName: req.procurementSkuName ?? null,
              suggestedProductId: req.suggestedProductId ?? null,
              suggestedProductName: req.suggestedProductName ?? null,
              ingredientName: req.ingredientName,
              type: req.type as any,
              quantityNeeded: req.quantityNeeded,
              quantityUnit: req.quantityUnit,
              estimatedCost: req.estimatedCost,
              grossQuantityNeeded: req.grossQuantityNeeded ?? req.quantityNeeded,
              stockDeductedQuantity: req.stockDeductedQuantity ?? 0,
              purchaseShortageQuantity:
                req.purchaseShortageQuantity ?? req.quantityNeeded,
              onHandQuantity: req.onHandQuantity ?? 0,
              allocatedQuantity: req.allocatedQuantity ?? 0,
              availableQuantity: req.availableQuantity ?? 0,
              usesInventory: req.usesInventory ?? false,
              purchaseChannel: req.purchaseChannel ?? null,
              productModel: req.productModel ?? null,
              displayUnit: req.displayUnit ?? null,
              ...this.getSupplementNoPurchaseDefaults(req.type),
            },
          });
          addedCount += 1;
        }
      }

      await tx.purchaseList.update({
        where: { id: existing.id },
        data: {
          itemCount: existing.itemCount + addedCount,
          totalEstimatedCost: Number(existing.totalEstimatedCost) + addedCost,
        },
      });

      // 预占写入留在同一锁事务内，保证下一个并发食谱拿锁后一定能看到刚锁定的库存
      const mergedAllocationLines =
        this.buildInventoryAllocationLines(purchaseRequirements);
      if (mergedAllocationLines.length > 0) {
        await this.inventoryService.createAllocationForOrderDemand(
          {
            targetDate,
            purchaseListId: existing.id,
            sourceOrderIds: [],
            createdById: params.createdById,
            lines: mergedAllocationLines,
          },
          tx,
        );
      }

      return { id: existing.id, merged: true };
    };

    const mergeResult = params.tx
      ? await runMerge(params.tx)
      : await this.prisma.$transaction((tx) => runMerge(tx));

    if (mergeResult.merged) {
      this.logger.log(
        `[TastingPackPlan] 备货单 ${params.planId} 合并进同日试吃装采购清单 ${mergeResult.id}`,
      );
    } else {
      this.logger.log(
        `[TastingPackPlan] 备货单 ${params.planId} 已新建同日试吃装采购清单 ${mergeResult.id}`,
      );
    }
    return mergeResult;
  }

  /**
   * 把「用料明细」换算成采购需求。
   *
   * 明细形状与订单的 pricing_breakdown_snapshot.ingredientDetails 完全一致，
   * 所以订单采购与备货采购用的是同一个换算口径。
   */
  private buildRequirementsFromIngredientDetails(
    details: Array<Record<string, any>>,
    ingredientLookup: Map<string, any>,
  ): PurchaseRequirement[] {
    const ingredientMap = new Map<string, PurchaseRequirement>();

    for (const detail of details) {
      const ingredientId = detail?.ingredientId;
      if (!ingredientId) continue;

      const type = String(
        detail.type || ingredientLookup.get(ingredientId)?.type || 'FOOD',
      ).toUpperCase() as PurchaseRequirement['type'];
      const ingredient = ingredientLookup.get(ingredientId);
      const purchaseQuantity = this.resolveCalibratedPurchaseQuantity(
        detail,
        type,
        ingredient,
      );
      if (purchaseQuantity <= 0) continue;

      const procurementSkuId = detail.procurementSkuId || undefined;
      const key = this.buildPurchaseRequirementKey(
        ingredientId,
        procurementSkuId,
      );
      const totalCost = this.resolveRequirementCostFromCurrentPrice({
        ingredient,
        type,
        quantity: purchaseQuantity,
        fallbackCost: Number(detail.cost) || 0,
      });

      if (ingredientMap.has(key)) {
        const existing = ingredientMap.get(key)!;
        existing.quantityNeeded += purchaseQuantity;
        existing.estimatedCost += totalCost;
        continue;
      }
      const demandUnit =
        type === 'SUPPLEMENT'
          ? ingredient?.unitDisplayLabel ||
            detail.displayUnit ||
            detail.unit ||
            'G'
          : detail.unit || 'G';

      ingredientMap.set(key, {
        ingredientId,
        ingredientName: detail.name,
        type,
        quantityNeeded: purchaseQuantity,
        quantityUnit: demandUnit,
        estimatedCost: totalCost,
        purchaseChannel: detail.purchaseChannel,
        productModel: detail.productModel,
        displayUnit:
          type === 'SUPPLEMENT'
            ? ingredient?.unitDisplayLabel || detail.displayUnit || demandUnit
            : detail.displayUnit,
        procurementSkuId,
        procurementSkuName: detail.procurementSkuName || undefined,
        ingredientBaseUnit: ingredient?.baseUnit,
        foodDensityGPerMl:
          ingredient?.baseUnit === 'ML'
            ? Number((ingredient.properties as any)?.density_g_per_ml ?? 0) ||
              null
            : null,
      });
    }

    return Array.from(ingredientMap.values()).sort((a, b) => {
      const typeOrder = { FOOD: 1, SUPPLEMENT: 2, PACKAGING: 3 };
      return typeOrder[a.type] - typeOrder[b.type];
    });
  }

  async createStockPurchaseList(
    dto: CreateStockPurchaseListDto,
    createdById: string,
  ): Promise<PurchaseList> {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('请至少选择一项补货原料');
    }

    const targetDate = new Date(`${dto.targetDate}T12:00:00`);
    if (isNaN(targetDate.getTime())) {
      throw new BadRequestException(
        `日期格式无效。期望格式：YYYY-MM-DD，实际值：${dto.targetDate}`,
      );
    }

    const { start: checkStart, end: checkEnd } = DateUtil.createDateRange(
      dto.targetDate,
    );
    const existingLists = await this.purchaseListRepository.findByDateRange(
      checkStart,
      checkEnd,
    );
    const pendingStockList = existingLists.find(
      (list) =>
        list.kind === PurchaseListKind.STOCK_REPLENISHMENT &&
        list.status === PurchaseListStatus.PENDING,
    );

    if (pendingStockList) {
      throw new ConflictException(
        `日期 ${dto.targetDate} 已存在待处理的补货采购单，请继续编辑该清单`,
      );
    }

    const mergedItems = new Map<
      string,
      {
        ingredientId: string;
        plannedQuantity: number;
        purchaseChannel?: string;
        productModel?: string;
        notes?: string;
      }
    >();

    for (const item of dto.items) {
      if (!item.ingredientId) {
        throw new BadRequestException('补货原料缺少 ingredientId');
      }
      if (!Number.isFinite(item.plannedQuantity) || item.plannedQuantity <= 0) {
        throw new BadRequestException('计划采购数量必须大于 0');
      }

      const existing = mergedItems.get(item.ingredientId);
      if (existing) {
        existing.plannedQuantity += item.plannedQuantity;
        existing.purchaseChannel =
          item.purchaseChannel || existing.purchaseChannel;
        existing.productModel = item.productModel || existing.productModel;
        existing.notes = item.notes || existing.notes;
      } else {
        mergedItems.set(item.ingredientId, {
          ingredientId: item.ingredientId,
          plannedQuantity: item.plannedQuantity,
          purchaseChannel: item.purchaseChannel,
          productModel: item.productModel,
          notes: item.notes,
        });
      }
    }

    const ingredientIds = Array.from(mergedItems.keys());
    const ingredients =
      await this.ingredientRepository.findByIds(ingredientIds);
    if (ingredients.length !== ingredientIds.length) {
      const foundIds = new Set(ingredients.map((ingredient) => ingredient.id));
      const missingIds = ingredientIds.filter((id) => !foundIds.has(id));
      throw new BadRequestException(
        `以下原料不存在，无法创建补货采购单：${missingIds.join(', ')}`,
      );
    }

    const ingredientLookup = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );
    const procurementSkuMap =
      await this.procurementSkuService.batchFindActive(ingredientIds);

    const requirements = await this.enrichRequirementsWithCatalogData(
      ingredientIds.map((ingredientId): PurchaseRequirement => {
        const ingredient = ingredientLookup.get(ingredientId)!;
        const input = mergedItems.get(ingredientId)!;
        const profile = this.resolveProcurementExecutionProfile({
          ingredient,
          procurementSkus: procurementSkuMap[ingredientId] || [],
          preferredChannel: input.purchaseChannel,
          preferredModel: input.productModel,
        });
        return {
          ingredientId,
          ingredientName: ingredient.name,
          type: ingredient.type,
          quantityNeeded: this.roundNumber(input.plannedQuantity, 3),
          quantityUnit: profile.purchaseUnit,
          estimatedCost: this.roundNumber(
            input.plannedQuantity * profile.effectivePricePerPurchaseUnit,
            2,
          ),
          purchaseChannel: profile.purchaseChannel || undefined,
          productModel: profile.productModel || undefined,
          displayUnit: profile.displayUnit || profile.purchaseUnit,
          procurementSkuId: profile.procurementSku?.id,
          procurementSkuName: profile.procurementSku?.name,
        };
      }),
      ingredientLookup,
    );

    const items = requirements.map((req) => {
      const input = mergedItems.get(req.ingredientId)!;
      return new PurchaseItem({
        purchaseListId: '',
        ingredientId: req.ingredientId,
        procurementSkuId: req.procurementSkuId,
        procurementSkuName: req.procurementSkuName,
        ingredientName: req.ingredientName,
        type: req.type,
        quantityNeeded: req.quantityNeeded,
        quantityUnit: req.quantityUnit,
        estimatedCost: req.estimatedCost,
        purchaseChannel: req.purchaseChannel,
        productModel: req.productModel,
        suggestedProductId: req.suggestedProductId,
        suggestedProductName: req.suggestedProductName,
        displayUnit: req.displayUnit,
        notes: input.notes,
      });
    });

    const totalEstimatedCost = items.reduce(
      (sum, item) => sum + Number(item.estimatedCost),
      0,
    );

    const purchaseList = new PurchaseList({
      targetDate,
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: this.roundNumber(totalEstimatedCost, 2),
      itemCount: items.length,
      createdById,
      sourceOrderIds: [],
      items,
    });

    const saved = await this.purchaseListRepository.save(purchaseList);

    this.logger.log(
      `Stock replenishment purchase list ${saved.id} created successfully with ${items.length} items`,
    );

    return saved;
  }
  /**
   * 过滤已全额退款、正在全额退款，或属于整单取消/售后退款的订单，
   * 避免顾客刚自助取消（微信退款处于 PROCESSING）或管理员刚整单退完款时仍被纳入采购；
   * 像退运费、退差价这类部分退款（累计退款未达整单金额且非取消类退款）仍应正常纳入采购。
   */
  private async filterOutRefundingOrders<
    T extends {
      id: string;
      amountTotal?: number | { toNumber?: () => number } | null;
      totalAmount?: number | { toNumber?: () => number } | null;
    },
  >(orders: T[], stage: string): Promise<T[]> {
    if (orders.length === 0) return orders;

    const orderIds = orders.map((order) => order.id);
    const [refundRecords, offlineRefunds] = await Promise.all([
      this.prisma?.orderRefundRecord?.findMany?.({
        where: {
          orderId: { in: orderIds },
          OR: [
            { success: true },
            { status: { in: ['PENDING', 'PROCESSING'] } },
          ],
        },
        select: {
          orderId: true,
          amount: true,
          totalAmount: true,
          source: true,
        },
      }) ?? [],
      this.prisma?.orderOfflineRefund?.findMany?.({
        where: {
          orderId: { in: orderIds },
          voidedAt: null,
        },
        select: {
          orderId: true,
          amount: true,
        },
      }) ?? [],
    ]);

    const parseOptionalMoney = (value: unknown): number | null => {
      if (value === null || value === undefined || value === '') return null;
      const numeric =
        typeof value === 'object' &&
        value !== null &&
        'toNumber' in value &&
        typeof (value as { toNumber?: unknown }).toNumber === 'function'
          ? (value as { toNumber: () => number }).toNumber()
          : Number(value);
      return Number.isFinite(numeric) ? Math.abs(numeric) : null;
    };

    const CANCEL_REFUND_SOURCES = new Set([
      'CUSTOMER_CANCEL',
      'ADMIN_CANCEL',
      'AFTERSALE_APPROVE',
    ]);

    const orderById = new Map(orders.map((order) => [order.id, order]));
    const refundedSumByOrderId = new Map<string, number>();
    const fallbackTotalByOrderId = new Map<string, number>();
    const excludedIds = new Set<string>();
    const unknownAmountOrderIds = new Set<string>();

    for (const record of refundRecords) {
      const orderId = record?.orderId;
      if (!orderId) continue;

      if (record.source && CANCEL_REFUND_SOURCES.has(String(record.source))) {
        excludedIds.add(orderId);
        continue;
      }

      const amount = parseOptionalMoney(record.amount);
      const recordTotal = parseOptionalMoney(record.totalAmount);
      if (recordTotal !== null && recordTotal > 0) {
        fallbackTotalByOrderId.set(orderId, recordTotal);
      }
      if (amount === null) {
        unknownAmountOrderIds.add(orderId);
      } else {
        refundedSumByOrderId.set(
          orderId,
          (refundedSumByOrderId.get(orderId) ?? 0) + amount,
        );
      }
    }

    for (const record of offlineRefunds) {
      const orderId = record?.orderId;
      if (!orderId) continue;

      const amount = parseOptionalMoney(record.amount);
      if (amount === null) {
        unknownAmountOrderIds.add(orderId);
      } else {
        refundedSumByOrderId.set(
          orderId,
          (refundedSumByOrderId.get(orderId) ?? 0) + amount,
        );
      }
    }

    const candidateOrderIds = new Set<string>([
      ...refundedSumByOrderId.keys(),
      ...unknownAmountOrderIds,
    ]);

    for (const orderId of candidateOrderIds) {
      if (excludedIds.has(orderId)) continue;

      const order = orderById.get(orderId);
      const orderTotal =
        parseOptionalMoney(order?.amountTotal) ??
        parseOptionalMoney(order?.totalAmount) ??
        fallbackTotalByOrderId.get(orderId) ??
        null;

      if (orderTotal === null || orderTotal <= 0) {
        if (unknownAmountOrderIds.has(orderId)) {
          excludedIds.add(orderId);
        }
        continue;
      }

      const refundedTotal = refundedSumByOrderId.get(orderId) ?? 0;
      if (refundedTotal + 0.005 >= orderTotal) {
        excludedIds.add(orderId);
      }
    }

    if (excludedIds.size === 0) return orders;

    this.logger.log(
      `[${stage}] Excluded ${excludedIds.size} PAID order(s) with full or cancellation refund records: ${Array.from(excludedIds).join(', ')}`,
    );
    return orders.filter((order) => !excludedIds.has(order.id));
  }

  /**
   * 计算指定日期范围的采购需求
   * 复用订单的 pricingBreakdownSnapshot 中的 ingredientDetails
   */
  async calculatePurchaseRequirements(
    startDate: string,
    endDate?: string,
  ): Promise<PurchaseRequirement[]> {
    const end = endDate || startDate;

    // 为targetProductionDate查询创建范围（使用午夜00:00:00，因为数据库中存储的是午夜时间）
    const start_date = new Date(`${startDate}T00:00:00`);
    const end_date = new Date(`${end}T23:59:59.999`);

    this.logger.log(
      `Calculating purchase requirements from ${startDate} to ${end}`,
    );
    this.logger.log(
      `Query range (local): ${start_date.toString()} to ${end_date.toString()}`,
    );
    this.logger.log(
      `Query range (UTC): ${start_date.toISOString()} to ${end_date.toISOString()}`,
    );

    // 查询制作日期范围内的待生产订单（PAID状态）
    // 使用 targetProductionDate 而不是 createdAt，因为采购需求基于制作日期
    const { list: rawOrders } =
      await this.orderRepository.findByTargetProductionDateRange({
        status: OrderStatus.PAID,
        startDate: start_date,
        endDate: end_date,
      });

    const orders = await this.filterOutRefundingOrders(
      rawOrders,
      'calculatePurchaseRequirements',
    );

    this.logger.log(`Found ${orders.length} PAID orders in query range`);

    if (orders.length === 0) {
      this.logger.warn(
        `No PAID orders found with target production date in range ${startDate} - ${end}`,
      );
      return [];
    }

    this.logger.log(
      `Found ${orders.length} PAID orders for purchase calculation`,
    );

    const ingredientLookup = await this.buildIngredientLookupFromOrders(orders);

    // 汇总所有订单的原料需求
    const ingredientMap = new Map<string, PurchaseRequirement>();

    for (const order of orders) {
      const pricingBreakdown = await this.resolveOrderPricingBreakdown(order);
      if (!pricingBreakdown) {
        this.logger.warn(
          `Order ${order.id} has no pricing breakdown snapshot, skipping`,
        );
        continue;
      }

      const ingredientDetails = pricingBreakdown.ingredientDetails || [];

      // 创建recipeSnapshot的映射，用于获取sort_order与食谱生产损耗率
      const recipeSnapshotMap = new Map<string, any>();
      const recipeLossRateByIngredient = new Map<string, number>();
      for (const orderItem of order.items) {
        const orderLossRate = Number(
          orderItem.recipeSnapshot?.production_loss_rate ?? 0,
        );
        if (orderItem.recipeSnapshot?.items) {
          for (const item of orderItem.recipeSnapshot.items) {
            recipeSnapshotMap.set(item.ingredient_id, item);
            if (Number.isFinite(orderLossRate) && orderLossRate > 0) {
              recipeLossRateByIngredient.set(item.ingredient_id, orderLossRate);
            }
          }
        }
      }

      // 遍历定价快照中的每个原料
      for (const detail of ingredientDetails) {
        const ingredientId = detail.ingredientId;
        const procurementSkuId = detail.procurementSkuId || undefined;
        const key = this.buildPurchaseRequirementKey(
          ingredientId,
          procurementSkuId,
        );

        // 从recipeSnapshot中获取原料信息（用于排序和类型）
        const recipeItem = recipeSnapshotMap.get(ingredientId);
        if (!recipeItem) {
          this.logger.warn(
            `Ingredient ${ingredientId} (${detail.name}) not found in recipe snapshot, skipping`,
          );
          continue;
        }

        const type = recipeItem.ingredient_type || detail.type || 'FOOD';
        const ingredientForCalc = ingredientLookup.get(ingredientId);
        const purchaseQuantity = this.resolveCalibratedPurchaseQuantity(
          detail,
          type,
          ingredientForCalc,
          recipeLossRateByIngredient.get(ingredientId),
        );
        const itemLossRate =
          type === 'FOOD'
            ? recipeLossRateByIngredient.get(ingredientId) || 1.05
            : Number((recipeItem?.properties as any)?.production_loss_rate) || 1;
        const itemNetQuantity = this.extractOrderDetailNetQuantity(
          detail,
          type,
          itemLossRate,
        );

        // 调试日志
        this.logger.debug(`Ingredient calculation: ${detail.name}`, {
          ingredientId,
          purchaseAmount: detail.purchaseAmount,
          amount: detail.amount,
          purchaseQuantity,
          type,
          sortOrder: recipeItem.sort_order,
        });

        // 如果采购量为0或负数，跳过该原料
        if (purchaseQuantity <= 0) {
          this.logger.warn(
            `Skipping ingredient ${detail.name} due to non-positive quantity: ${purchaseQuantity}`,
          );
          continue;
        }

        // 按实耗系数缩放后的需求量与当前单价重算预估成本，避免与订单快照脱节
        const totalCost = this.resolveRequirementCostFromCurrentPrice({
          ingredient: ingredientForCalc,
          type,
          quantity: purchaseQuantity,
          fallbackCost: Number(detail.cost) || 0,
        });
        const preparationMethods = resolvePreparationMethodTokens(
          (detail as any).preparationMethod,
          new Map(),
          { preserveUnresolvedLegacy: false },
        );

        if (ingredientMap.has(key)) {
          // 累加数量和成本
          const existing = ingredientMap.get(key)!;
          const prevNet = existing.netQuantity ?? 0;
          existing.quantityNeeded += purchaseQuantity;
          existing.netQuantity = prevNet + itemNetQuantity;
          existing.estimatedCost += totalCost;
          if (prevNet + itemNetQuantity > 0) {
            existing.productionLossRate = this.roundNumber(
              ((existing.productionLossRate ?? itemLossRate) * prevNet +
                itemLossRate * itemNetQuantity) /
                (prevNet + itemNetQuantity),
              4,
            );
          }
          existing.preparationMethods = this.mergePreparationMethods(
            existing.preparationMethods,
            preparationMethods,
          );
          // 更新最小sortOrder
          if (recipeItem.sort_order !== undefined) {
            existing.minSortOrder = Math.min(
              existing.minSortOrder ?? 99999,
              recipeItem.sort_order,
            );
          }
        } else {
          const ingredient = ingredientLookup.get(ingredientId);
          const demandUnit =
            type === 'SUPPLEMENT'
              ? ingredient?.unitDisplayLabel ||
                detail.displayUnit ||
                detail.unit ||
                'G'
              : detail.unit || 'G';
          const demandDisplayUnit =
            type === 'SUPPLEMENT'
              ? ingredient?.unitDisplayLabel || detail.displayUnit || demandUnit
              : detail.displayUnit;
          // 新增原料
          ingredientMap.set(key, {
            ingredientId,
            ingredientName: detail.name,
            type: type,
            quantityNeeded: purchaseQuantity,
            netQuantity: itemNetQuantity,
            quantityUnit: demandUnit,
            estimatedCost: totalCost,
            productionLossRate: itemLossRate,
            preparationMethods:
              preparationMethods.length > 0 ? preparationMethods : undefined,
            purchaseChannel: detail.purchaseChannel,
            productModel: detail.productModel,
            displayUnit: demandDisplayUnit,
            procurementSkuId,
            procurementSkuName: detail.procurementSkuName || undefined,
            ingredientBaseUnit: ingredient?.baseUnit,
            foodDensityGPerMl:
              ingredient?.baseUnit === 'ML'
                ? Number(
                    (ingredient.properties as any)?.density_g_per_ml ?? 0,
                  ) || null
                : null,
            minSortOrder: recipeItem.sort_order,
          });
        }
      }
    }

    // 转换为数组并排序：先按类型，再按sortOrder
    const requirements = Array.from(ingredientMap.values()).sort((a, b) => {
      // 1. 先按类型排序
      const typeOrder = { FOOD: 1, SUPPLEMENT: 2, PACKAGING: 3 };
      const typeDiff = typeOrder[a.type] - typeOrder[b.type];
      if (typeDiff !== 0) return typeDiff;

      // 2. 同类型内按sortOrder排序（取最小值）
      return (a.minSortOrder ?? 99999) - (b.minSortOrder ?? 99999);
    });

    this.logger.log(
      `Calculated ${requirements.length} unique ingredient requirements`,
    );

    const enrichedRequirements = await this.enrichRequirementsWithCatalogData(
      requirements,
      ingredientLookup,
    );

    return this.applyInventoryAvailability(
      enrichedRequirements,
      ingredientLookup,
    );
  }

  /**
   * 预览采购需求（不创建采购清单，不改变订单状态）
   */
  async previewPurchaseRequirements(
    startDate: string,
    endDate?: string,
  ): Promise<{
    targetDateRange: { start: string; end: string };
    itemCount: number;
    totalEstimatedCost: number;
    items: Array<{
      ingredientId: string;
      ingredientName: string;
      quantityNeeded: number;
      quantityUnit: string;
      estimatedCost: number;
      grossQuantityNeeded?: number;
      stockDeductedQuantity?: number;
      purchaseShortageQuantity?: number;
      onHandQuantity?: number;
      allocatedQuantity?: number;
      availableQuantity?: number;
      baseUnitLabel?: string;
      netBaseQuantity?: number;
      productionLossRate?: number;
      consumptionFactor?: number;
      grossBaseQuantity?: number;
      onHandBaseQuantity?: number;
      shortageBaseQuantity?: number;
      usesInventory?: boolean;
      allocationRequired?: boolean;
      type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
      displayUnit?: string;
      ingredientBaseUnit?: string;
      foodDensityGPerMl?: number | null;
      preparationMethods?: string[];
      purchaseChannel?: string;
      productModel?: string;
      procurementSkuId?: string;
      procurementSkuName?: string;
      suggestedProductId?: string;
      suggestedProductName?: string;
    }>;
    affectedOrders: Array<{
      orderId: string;
      targetProductionDate: string;
    }>;
    sourceOrders: SourceOrderSummary[];
  }> {
    const end = endDate || startDate;

    this.logger.log(
      `Previewing purchase requirements for ${startDate} - ${end}`,
    );

    // 1. 计算采购需求（复用现有逻辑）
    const requirements = await this.calculatePurchaseRequirements(
      startDate,
      end,
    );

    const enrichedRequirements = requirements;

    // 2. 查询影响的订单（用于预览）
    const start_date = new Date(`${startDate}T00:00:00`);
    const end_date = new Date(`${end}T23:59:59.999`);
    const { list: rawOrders } =
      await this.orderRepository.findByTargetProductionDateRange({
        status: OrderStatus.PAID,
        startDate: start_date,
        endDate: end_date,
      });
    const orders = await this.filterOutRefundingOrders(
      rawOrders,
      'previewPurchaseRequirements',
    );

    // 3. 组装订单信息（含关联订单摘要供「今日待买」直接查看）
    const affectedOrders = orders.map((order) => ({
      orderId: order.id,
      targetProductionDate:
        order.targetProductionDate?.toISOString().split('T')[0] || '',
    }));
    const sourceOrders =
      await this.purchaseListRepository.findSourceOrderSummaries(
        orders.map((order) => order.id),
      );

    // 4. 组装返回数据（只返回必要的信息）
    const items = enrichedRequirements.map((req) => ({
      ingredientId: req.ingredientId,
      ingredientName: req.ingredientName,
      quantityNeeded: req.quantityNeeded,
      quantityUnit: req.quantityUnit,
      estimatedCost: req.estimatedCost,
      grossQuantityNeeded: req.grossQuantityNeeded ?? req.quantityNeeded,
      stockDeductedQuantity: req.stockDeductedQuantity ?? 0,
      purchaseShortageQuantity:
        req.purchaseShortageQuantity ?? req.quantityNeeded,
      onHandQuantity: req.onHandQuantity ?? 0,
      allocatedQuantity: req.allocatedQuantity ?? 0,
      availableQuantity: req.availableQuantity ?? 0,
      baseUnitLabel: req.baseUnitLabel,
      netBaseQuantity: req.netBaseQuantity,
      productionLossRate: req.productionLossRate,
      consumptionFactor: req.consumptionFactor,
      grossBaseQuantity: req.grossBaseQuantity,
      onHandBaseQuantity: req.onHandBaseQuantity,
      shortageBaseQuantity: req.shortageBaseQuantity,
      usesInventory: req.usesInventory ?? false,
      allocationRequired: req.allocationRequired ?? false,
      type: req.type,
      displayUnit: req.displayUnit,
      ingredientBaseUnit: req.ingredientBaseUnit,
      foodDensityGPerMl: req.foodDensityGPerMl,
      preparationMethods: req.preparationMethods,
      purchaseChannel: req.purchaseChannel,
      productModel: req.productModel,
      procurementSkuId: req.procurementSkuId,
      procurementSkuName: req.procurementSkuName,
      suggestedProductId: req.suggestedProductId,
      suggestedProductName: req.suggestedProductName,
    }));

    const totalEstimatedCost = requirements.reduce(
      (sum, req) => sum + req.estimatedCost,
      0,
    );

    return {
      targetDateRange: { start: startDate, end },
      totalEstimatedCost,
      itemCount: enrichedRequirements.length,
      items,
      affectedOrders,
      sourceOrders,
    };
  }

  /**
   * 生成采购清单
   */
  async generatePurchaseList(
    dto: GeneratePurchaseListDto,
    createdById: string,
  ): Promise<GeneratePurchaseListResult> {
    const end = dto.endDate || dto.startDate;

    // 为targetProductionDate查询创建范围（使用午夜00:00:00，因为数据库中存储的是午夜时间）
    const queryStartDate = new Date(`${dto.startDate}T00:00:00`);
    const queryEndDate = new Date(`${end}T23:59:59.999`);

    // 为采购清单的targetDate创建中午12点时间（与其他模块保持一致）
    const targetDate = new Date(`${dto.startDate}T12:00:00`);

    // 验证日期格式
    if (isNaN(queryStartDate.getTime()) || isNaN(queryEndDate.getTime())) {
      throw new BadRequestException(
        `日期格式无效。期望格式：YYYY-MM-DD，实际值：${dto.startDate}`,
      );
    }

    // 验证日期范围
    if (queryEndDate < queryStartDate) {
      throw new BadRequestException('结束日期不能早于开始日期');
    }

    // 检查同日采购清单：
    // - 若存在待采购清单，则必须继续使用该清单，避免重复采购
    // - 若仅存在已完成清单，则允许新建一张独立的增量采购清单
    const { start: checkStart, end: checkEnd } = DateUtil.createDateRange(
      dto.startDate,
    );
    const existingLists = await this.purchaseListRepository.findByDateRange(
      checkStart,
      checkEnd,
    );
    const pendingList = existingLists.find(
      (list) => list.status === PurchaseListStatus.PENDING,
    );
    const hasCompletedLists = existingLists.some(
      (list) => list.status === PurchaseListStatus.COMPLETED,
    );

    if (pendingList) {
      throw new ConflictException(
        `日期 ${dto.startDate} 已存在待采购清单，请进入现有清单继续采购或合并新增订单`,
      );
    }

    this.logger.log(
      `${hasCompletedLists ? 'Generating supplemental purchase list' : 'Generating purchase list'} for ${dto.startDate} - ${end} by user ${createdById}`,
    );

    // 计算采购需求
    const requirements = await this.calculatePurchaseRequirements(
      dto.startDate,
      end,
    );

    if (requirements.length === 0) {
      throw new BadRequestException(
        hasCompletedLists
          ? `日期 ${dto.startDate} 当前没有新的待采购订单，无需生成增量采购清单`
          : `日期范围 ${dto.startDate} - ${end} 内没有找到采购需求，请确认有待生产的订单`,
      );
    }

    const enrichedRequirements = requirements;
    // 日采清单保留所有订单原料，包括已被库存完全抵扣的项，方便人工审核兜底。
    const purchaseRequirements = enrichedRequirements;
    const allocationLines =
      this.buildInventoryAllocationLines(enrichedRequirements);

    // 查询订单ID列表（使用制作日期查询）
    const { list: rawOrders } =
      await this.orderRepository.findByTargetProductionDateRange({
        status: OrderStatus.PAID,
        startDate: queryStartDate,
        endDate: queryEndDate,
      });
    const orders = await this.filterOutRefundingOrders(
      rawOrders,
      'generatePurchaseList',
    );
    const sourceOrderIds = orders.map((o) => o.id);

    // 创建采购明细：只采购库存抵扣后的缺口
    const totalEstimatedCost = purchaseRequirements.reduce(
      (sum, r) => sum + r.estimatedCost,
      0,
    );
    const items = purchaseRequirements.map(
      (req) =>
        new PurchaseItem({
          purchaseListId: '', // 会在创建PurchaseList时更新
          ingredientId: req.ingredientId,
          procurementSkuId: req.procurementSkuId,
          procurementSkuName: req.procurementSkuName,
          suggestedProductId: req.suggestedProductId,
          suggestedProductName: req.suggestedProductName,
          ingredientName: req.ingredientName, // ✅ 传入原料名称
          type: req.type, // ✅ 传入原料类型
          quantityNeeded: req.quantityNeeded,
          quantityUnit: req.quantityUnit,
          estimatedCost: req.estimatedCost,
          grossQuantityNeeded: req.grossQuantityNeeded,
          stockDeductedQuantity: req.stockDeductedQuantity,
          purchaseShortageQuantity: req.purchaseShortageQuantity,
          onHandQuantity: req.onHandQuantity,
          allocatedQuantity: req.allocatedQuantity,
          availableQuantity: req.availableQuantity,
          usesInventory: req.usesInventory,
          purchaseChannel: req.purchaseChannel,
          productModel: req.productModel,
          displayUnit: req.displayUnit, // ✅ 传入显示单位
          ...this.getSupplementNoPurchaseDefaults(req.type),
        }),
    );

    // 保存订单日期快照
    const orderDateSnapshot: Record<
      string,
      { originalDate: string; hasChanged: boolean }
    > = {};
    for (const order of orders) {
      orderDateSnapshot[order.id] = {
        originalDate:
          order.targetProductionDate?.toISOString().split('T')[0] || '',
        hasChanged: false,
      };
    }

    let saved: PurchaseList | null = null;

    if (items.length > 0) {
      // 创建采购清单（使用中午12点的targetDate）
      const purchaseList = new PurchaseList({
        targetDate: targetDate,
        kind: PurchaseListKind.ORDER_DEMAND,
        status: PurchaseListStatus.PENDING,
        totalEstimatedCost,
        itemCount: items.length,
        createdById,
        sourceOrderIds,
        orderDateSnapshot,
        items,
      });

      // 保存到数据库
      saved = await this.purchaseListRepository.save(purchaseList);

      this.logger.log(
        `Purchase list ${saved.id} created successfully with ${items.length} items`,
      );
    }

    const inventoryAllocation =
      allocationLines.length > 0
        ? await this.inventoryService.createAllocationForOrderDemand({
            targetDate,
            purchaseListId: saved?.id ?? null,
            sourceOrderIds,
            createdById,
            lines: allocationLines,
          })
        : null;

    // 转换订单状态：PAID → PURCHASING
    let transitionedCount = 0;
    for (const order of orders) {
      try {
        const fromStatus = order.status;
        order.transitionTo(OrderStatus.PURCHASING);
        await this.orderRepository.save(order);
        await this.appendOrderStatusHistory({
          orderId: order.id,
          fromStatus,
          toStatus: OrderStatus.PURCHASING,
          actorId: createdById,
          purchaseListId: saved?.id ?? null,
          triggeredBy: 'purchase_list_generation',
        });
        transitionedCount++;
        this.logger.log(
          `Order ${order.id} transitioned from PAID to PURCHASING`,
        );
      } catch (error) {
        this.logger.error(
          `Failed to transition order ${order.id} to PURCHASING: ${error}`,
        );
      }
    }
    this.logger.log(
      `Transitioned ${transitionedCount}/${orders.length} orders to PURCHASING status`,
    );

    return {
      purchaseList: saved,
      inventoryAllocation: inventoryAllocation
        ? {
            id: inventoryAllocation.id,
            lineCount: allocationLines.length,
            totalAllocatedQuantityG: this.roundNumber(
              allocationLines.reduce((sum, line) => sum + line.quantityG, 0),
              3,
            ),
          }
        : null,
      fullyCoveredByInventory:
        allocationLines.length > 0 && totalEstimatedCost === 0,
    };
  }

  /**
   * 追加订单到采购清单
   */
  async addOrdersToPurchaseList(
    purchaseListId: string,
    orderIds: string[],
    operatorId: string,
  ): Promise<{
    addedCount: number;
    newItems: PurchaseItem[];
    updatedItems: PurchaseItem[];
    purchaseList: PurchaseList;
  }> {
    this.logger.log(
      `Adding ${orderIds.length} orders to purchase list ${purchaseListId}`,
    );

    // 1. 验证采购清单状态
    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);
    if (!purchaseList) {
      throw new BadRequestException('采购清单不存在');
    }

    // 只有PENDING状态可以追加订单
    if (purchaseList.status !== PurchaseListStatus.PENDING) {
      throw new BadRequestException('只有待采购状态的清单可以追加订单');
    }

    // 2. 查询订单并验证状态
    const orderPromises = orderIds.map((id) =>
      this.orderRepository.findById(id),
    );
    const orderResults = await Promise.all(orderPromises);
    const orders = orderResults.filter((o) => o !== null);
    const paidOrders = orders.filter((o) => o.status === OrderStatus.PAID);
    const validOrders = await this.filterOutRefundingOrders(
      paidOrders,
      'addOrdersToPurchaseList',
    );

    if (validOrders.length === 0) {
      if (paidOrders.length > 0) {
        throw new BadRequestException(
          '选中订单正在全额退款或已全额退款，无法追加到采购清单',
        );
      }
      throw new BadRequestException('没有可追加的PAID状态订单');
    }

    this.logger.log(
      `Found ${validOrders.length}/${orders.length} valid PAID orders to add`,
    );

    // 3. 计算新增订单的原料需求，并按当前可用库存抵扣。
    // 已有采购单的库存分配仍保持 ACTIVE，因此这里的可用库存天然排除了已占用库存。
    const enrichedRequirements =
      await this.calculatePurchaseRequirementsFromOrders(
        validOrders,
        purchaseListId,
      );
    const purchaseRequirements = enrichedRequirements;

    // 4. 合并到现有采购清单
    const existingItemMap = new Map<
      string,
      { item: PurchaseItem; index: number }
    >();
    purchaseList.items.forEach((item, index) => {
      const key = this.buildPurchaseRequirementKey(
        item.ingredientId,
        item.procurementSkuId,
      );
      if (!existingItemMap.has(key)) {
        existingItemMap.set(key, { item, index });
      }
    });

    const newItems: PurchaseItem[] = [];
    const updatedItems: PurchaseItem[] = [];

    for (const requirement of purchaseRequirements) {
      const itemKey = this.buildPurchaseRequirementKey(
        requirement.ingredientId,
        requirement.procurementSkuId,
      );
      const existingEntry = existingItemMap.get(itemKey);
      if (existingEntry) {
        const mergedItem = this.mergePurchaseRequirementIntoItem(
          purchaseListId,
          existingEntry.item,
          requirement,
        );
        purchaseList.items[existingEntry.index] = mergedItem;
        existingItemMap.set(itemKey, {
          item: mergedItem,
          index: existingEntry.index,
        });
        updatedItems.push(mergedItem);
      } else {
        // 新增项
        const newItem = this.createPurchaseItemFromRequirement(
          purchaseListId,
          requirement,
        );
        purchaseList.items.push(newItem);
        existingItemMap.set(itemKey, {
          item: newItem,
          index: purchaseList.items.length - 1,
        });
        newItems.push(newItem);
      }
    }

    // 5. 更新采购清单汇总
    purchaseList.itemCount = purchaseList.items.length;
    purchaseList.totalEstimatedCost = purchaseList.items.reduce(
      (sum, item) => sum + Number(item.estimatedCost),
      0,
    );
    purchaseList.sourceOrderIds = [
      ...new Set([
        ...purchaseList.sourceOrderIds,
        ...validOrders.map((o) => o.id),
      ]),
    ];
    purchaseList.orderDateSnapshot = {
      ...(purchaseList.orderDateSnapshot || {}),
      ...Object.fromEntries(
        validOrders.map((order) => [
          order.id,
          {
            originalDate:
              order.targetProductionDate?.toISOString().split('T')[0] || '',
            hasChanged: false,
          },
        ]),
      ),
    };
    purchaseList.updatedAt = new Date();

    // 6. 转换订单状态
    let transitionedCount = 0;
    for (const order of validOrders) {
      try {
        const fromStatus = order.status;
        order.transitionTo(OrderStatus.PURCHASING);
        await this.orderRepository.save(order);
        await this.appendOrderStatusHistory({
          orderId: order.id,
          fromStatus,
          toStatus: OrderStatus.PURCHASING,
          actorId: operatorId,
          purchaseListId,
          triggeredBy: 'purchase_list_order_addition',
        });
        transitionedCount++;
        this.logger.log(
          `Order ${order.id} transitioned from PAID to PURCHASING`,
        );
      } catch (error) {
        this.logger.error(
          `Failed to transition order ${order.id} to PURCHASING: ${error}`,
        );
      }
    }

    // 7. 保存采购清单
    const saved = await this.purchaseListRepository.save(purchaseList);
    await this.createInventoryAllocationForRequirements({
      requirements: enrichedRequirements,
      targetDate: new Date(purchaseList.targetDate),
      purchaseListId,
      sourceOrderIds: validOrders.map((order) => order.id),
      createdById: operatorId,
    });

    this.logger.log(
      `Added ${validOrders.length} orders to purchase list ${purchaseListId}`,
    );

    return {
      addedCount: validOrders.length,
      newItems,
      updatedItems,
      purchaseList: saved,
    };
  }

  /**
   * 从采购清单剔除订单
   */
  async removeOrdersFromPurchaseList(
    purchaseListId: string,
    orderIds: string[],
    operatorId: string,
  ): Promise<{
    removedCount: number;
    affectedItems: Array<{
      ingredientId: string;
      ingredientName: string;
      oldQuantity: number;
      newQuantity: number;
    }>;
    purchaseList: PurchaseList;
  }> {
    this.logger.log(
      `Removing ${orderIds.length} orders from purchase list ${purchaseListId}`,
    );

    // 1. 验证采购清单
    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);
    if (!purchaseList) {
      throw new BadRequestException('采购清单不存在');
    }

    if (purchaseList.status !== PurchaseListStatus.PENDING) {
      throw new BadRequestException('只有待采购状态的清单可以剔除订单');
    }

    // 2. 验证订单是否在清单中
    const validOrderIds = orderIds.filter((id) =>
      purchaseList.sourceOrderIds.includes(id),
    );

    if (validOrderIds.length === 0) {
      throw new BadRequestException('这些订单不在当前采购清单中');
    }

    // 3. 查询被剔除的订单与剩余订单
    const removedOrders = (
      await Promise.all(
        validOrderIds.map((id) => this.orderRepository.findById(id)),
      )
    ).filter((o): o is Order => o !== null);

    const remainingOrderIds = purchaseList.sourceOrderIds.filter(
      (id) => !validOrderIds.includes(id),
    );
    const remainingOrders = (
      await Promise.all(
        remainingOrderIds.map((id) => this.orderRepository.findById(id)),
      )
    ).filter((o): o is Order => o !== null);

    // 4. 先释放旧预占，再对剩余订单完整重算需求与库存抵扣，
    // 确保 grossQuantityNeeded / stockDeductedQuantity / purchaseShortageQuantity / quantityNeeded 四项完全同步。
    await this.inventoryService.releaseAllocationsForPurchaseList(
      purchaseListId,
    );
    const remainingRequirements =
      remainingOrders.length > 0
        ? await this.calculatePurchaseRequirementsFromOrders(
            remainingOrders,
            purchaseListId,
          )
        : [];

    const existingItemByKey = new Map<string, PurchaseItem>();
    for (const item of purchaseList.items) {
      const key = this.buildPurchaseRequirementKey(
        item.ingredientId,
        item.procurementSkuId,
      );
      if (!existingItemByKey.has(key)) {
        existingItemByKey.set(key, item);
      }
    }

    const manualItems = purchaseList.items.filter(
      (item) => item.ingredientId && item.ingredientId.startsWith('manual-'),
    );
    const nextItemByKey = new Map<string, PurchaseItem>();

    for (const req of remainingRequirements) {
      const key = this.buildPurchaseRequirementKey(
        req.ingredientId,
        req.procurementSkuId,
      );
      const prev = existingItemByKey.get(key);
      if (prev) {
        const updatedItem = new PurchaseItem({
          id: prev.id,
          purchaseListId,
          ingredientId: req.ingredientId,
          procurementSkuId: req.procurementSkuId ?? prev.procurementSkuId,
          procurementSkuName: req.procurementSkuName ?? prev.procurementSkuName,
          suggestedProductId: req.suggestedProductId ?? prev.suggestedProductId,
          suggestedProductName:
            req.suggestedProductName ?? prev.suggestedProductName,
          ingredientName: req.ingredientName,
          type: req.type,
          quantityNeeded: req.quantityNeeded,
          quantityUnit: req.quantityUnit,
          estimatedCost: req.estimatedCost,
          grossQuantityNeeded: req.grossQuantityNeeded,
          stockDeductedQuantity: req.stockDeductedQuantity,
          purchaseShortageQuantity: req.purchaseShortageQuantity,
          onHandQuantity: req.onHandQuantity,
          allocatedQuantity: req.allocatedQuantity,
          availableQuantity: req.availableQuantity,
          usesInventory: req.usesInventory,
          noPurchaseNeeded: prev.noPurchaseNeeded,
          noPurchaseReason: prev.noPurchaseReason,
          noPurchaseMarkedAt: prev.noPurchaseMarkedAt,
          noPurchaseMarkedById: prev.noPurchaseMarkedById,
          purchaseChannel: req.purchaseChannel ?? prev.purchaseChannel,
          productModel: req.productModel ?? prev.productModel,
          displayUnit: req.displayUnit ?? prev.displayUnit,
          notes: prev.notes,
        });
        nextItemByKey.set(key, updatedItem);
      } else {
        nextItemByKey.set(
          key,
          this.createPurchaseItemFromRequirement(purchaseListId, req),
        );
      }
    }

    for (const manual of manualItems) {
      const key = this.buildPurchaseRequirementKey(
        manual.ingredientId,
        manual.procurementSkuId,
      );
      if (!nextItemByKey.has(key)) {
        nextItemByKey.set(key, manual);
      }
    }

    const itemsToKeep = Array.from(nextItemByKey.values());
    const keptIds = new Set(itemsToKeep.map((item) => item.id));
    const removedItemIds = purchaseList.items
      .filter((item) => !keptIds.has(item.id))
      .map((item) => item.id);

    const affectedItems: Array<{
      ingredientId: string;
      ingredientName: string;
      oldQuantity: number;
      newQuantity: number;
    }> = [];
    for (const prev of purchaseList.items) {
      const key = this.buildPurchaseRequirementKey(
        prev.ingredientId,
        prev.procurementSkuId,
      );
      const next = nextItemByKey.get(key);
      const oldQty = Number(
        prev.purchaseShortageQuantity ?? prev.quantityNeeded ?? 0,
      );
      const newQty = next
        ? Number(next.purchaseShortageQuantity ?? next.quantityNeeded ?? 0)
        : 0;
      if (Math.abs(oldQty - newQty) > 0.0005 || !next) {
        affectedItems.push({
          ingredientId: prev.ingredientId,
          ingredientName: prev.ingredientName,
          oldQuantity: oldQty,
          newQuantity: newQty,
        });
      }
    }

    purchaseList.items = itemsToKeep;
    purchaseList.itemCount = purchaseList.items.length;
    purchaseList.totalEstimatedCost = this.roundNumber(
      purchaseList.items.reduce(
        (sum, item) => sum + Number(item.estimatedCost || 0),
        0,
      ),
      2,
    );
    purchaseList.sourceOrderIds = remainingOrderIds;
    purchaseList.updatedAt = new Date();

    // 5. 回退被剔除订单状态（PURCHASING → PAID）
    let restoredCount = 0;
    for (const order of removedOrders) {
      if (order.status === OrderStatus.PURCHASING) {
        try {
          order.transitionTo(OrderStatus.PAID);
          await this.orderRepository.save(order);
          restoredCount++;
          this.logger.log(
            `Order ${order.id} transitioned from PURCHASING to PAID`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to restore order ${order.id} to PAID: ${error}`,
          );
        }
      }
    }

    // 6. 删除不再需要的明细行，保存清单并重建剩余订单的库存预占
    if (
      removedItemIds.length > 0 &&
      typeof this.prisma?.purchaseItem?.deleteMany === 'function'
    ) {
      await this.prisma.purchaseItem.deleteMany({
        where: {
          purchaseListId,
          id: { in: removedItemIds },
        },
      });
    }
    const saved = await this.purchaseListRepository.save(purchaseList);
    if (remainingRequirements.length > 0) {
      await this.createInventoryAllocationForRequirements({
        requirements: remainingRequirements,
        targetDate: new Date(purchaseList.targetDate),
        purchaseListId,
        sourceOrderIds: remainingOrderIds,
        createdById: operatorId,
      });
    }

    this.logger.log(
      `Removed ${removedOrders.length} orders from purchase list ${purchaseListId} (restored ${restoredCount})`,
    );

    return {
      removedCount: removedOrders.length,
      affectedItems,
      purchaseList: saved,
    };
  }

  /**
   * 添加原料到采购清单（人工添加）
   */
  async addManualItem(
    purchaseListId: string,
    dto: {
      ingredientId: string;
      ingredientName: string;
      type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
      quantityNeeded: number;
      quantityUnit: string;
      estimatedCost: number;
      purchaseChannel?: string;
      productModel?: string;
    },
    operatorId: string,
  ): Promise<PurchaseList> {
    this.logger.log(`Adding manual item to purchase list ${purchaseListId}`);

    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException('采购清单不存在');
    }

    if (purchaseList.status !== PurchaseListStatus.PENDING) {
      throw new BadRequestException('只有待采购状态的清单可以添加原料');
    }

    // 检查原料是否已存在
    const existingItem = purchaseList.items.find(
      (item) => item.ingredientId === dto.ingredientId,
    );

    if (existingItem) {
      throw new BadRequestException('该原料已在清单中，请使用追加订单功能');
    }

    // 创建新原料项
    const newItem = new PurchaseItem({
      purchaseListId,
      ingredientId: dto.ingredientId,
      ingredientName: dto.ingredientName,
      type: dto.type,
      quantityNeeded: dto.quantityNeeded,
      quantityUnit: dto.quantityUnit,
      estimatedCost: dto.estimatedCost,
      purchaseChannel: dto.purchaseChannel,
      productModel: dto.productModel,
    });

    purchaseList.items.push(newItem);
    purchaseList.itemCount = purchaseList.items.length;
    purchaseList.totalEstimatedCost =
      Number(purchaseList.totalEstimatedCost) + dto.estimatedCost;
    purchaseList.updatedAt = new Date();

    const saved = await this.purchaseListRepository.save(purchaseList);

    this.logger.log(
      `Added manual item ${dto.ingredientName} to purchase list ${purchaseListId}`,
    );

    return saved;
  }

  /**
   * 从采购清单删除原料
   */
  async removeItem(
    purchaseListId: string,
    itemId: string,
    operatorId: string,
  ): Promise<PurchaseList> {
    this.logger.log(
      `Removing item ${itemId} from purchase list ${purchaseListId}`,
    );

    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException('采购清单不存在');
    }

    if (purchaseList.status !== PurchaseListStatus.PENDING) {
      throw new BadRequestException('只有待采购状态的清单可以删除原料');
    }

    const itemIndex = purchaseList.items.findIndex(
      (item) => item.id === itemId,
    );

    if (itemIndex === -1) {
      throw new BadRequestException('原料项不存在');
    }

    const item = purchaseList.items[itemIndex];

    // 从items数组中移除
    const updatedItems = [...purchaseList.items];
    updatedItems.splice(itemIndex, 1);

    // 创建更新后的PurchaseList对象
    const updatedList = new PurchaseList({
      ...purchaseList,
      items: updatedItems,
      itemCount: updatedItems.length,
      totalEstimatedCost:
        Number(purchaseList.totalEstimatedCost) - Number(item.estimatedCost),
    });

    // 使用repository的原始Prisma访问直接删除原料项并更新清单
    const saved = await (
      this.purchaseListRepository as any
    ).deleteItemAndUpdate(purchaseListId, itemId, updatedList);

    return saved;
  }

  /**
   * 重新计算采购清单需求（恢复被删除的原料）
   */
  async recalculatePurchaseList(
    purchaseListId: string,
    operatorId: string,
  ): Promise<PurchaseList> {
    this.logger.log(`Recalculating purchase list ${purchaseListId}`);

    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException('采购清单不存在');
    }

    if (purchaseList.status !== PurchaseListStatus.PENDING) {
      throw new BadRequestException('只有待采购状态的清单可以重新计算需求');
    }

    const sourceOrderResults = await Promise.all(
      purchaseList.sourceOrderIds.map((id) =>
        this.orderRepository.findById(id),
      ),
    );
    const sourceOrders = sourceOrderResults.filter(
      (order): order is Order => order !== null,
    );

    if (sourceOrders.length === 0) {
      throw new BadRequestException('没有找到可以纳入的订单');
    }

    await this.inventoryService.releaseAllocationsForPurchaseList(
      purchaseListId,
    );

    const calculatedRequirements =
      await this.calculatePurchaseRequirementsFromOrders(
        sourceOrders,
        purchaseListId,
      );

    if (calculatedRequirements.length === 0) {
      throw new BadRequestException('没有找到可以纳入的订单');
    }

    const enrichedRequirements = calculatedRequirements;

    // 分离手动添加的原料和自动生成的原料
    const manualItems = purchaseList.items.filter(
      (item) => item.ingredientId && item.ingredientId.startsWith('manual-'),
    );

    // 合并手动添加的原料和重新计算的原料
    const mergedItemsMap = new Map<string, any>();

    // 先添加重新计算的原料
    for (const req of enrichedRequirements) {
      const itemKey = this.buildPurchaseRequirementKey(
        req.ingredientId,
        req.procurementSkuId,
      );
      mergedItemsMap.set(itemKey, {
        ingredientId: req.ingredientId,
        procurementSkuId: req.procurementSkuId,
        procurementSkuName: req.procurementSkuName,
        suggestedProductId: req.suggestedProductId,
        suggestedProductName: req.suggestedProductName,
        ingredientName: req.ingredientName,
        type: req.type,
        quantityNeeded: req.quantityNeeded,
        quantityUnit: req.quantityUnit,
        estimatedCost: req.estimatedCost,
        grossQuantityNeeded: req.grossQuantityNeeded,
        stockDeductedQuantity: req.stockDeductedQuantity,
        purchaseShortageQuantity: req.purchaseShortageQuantity,
        onHandQuantity: req.onHandQuantity,
        allocatedQuantity: req.allocatedQuantity,
        availableQuantity: req.availableQuantity,
        usesInventory: req.usesInventory,
        purchaseChannel: req.purchaseChannel,
        productModel: req.productModel,
        displayUnit: req.displayUnit,
      });
    }

    // 再添加手动添加的原料（避免覆盖，但需要合并数量）
    for (const manualItem of manualItems) {
      const itemKey = this.buildPurchaseRequirementKey(
        manualItem.ingredientId,
        manualItem.procurementSkuId,
      );
      const existing = mergedItemsMap.get(itemKey);
      if (existing) {
        // 如果该原料既在订单中又手动添加了，累加数量
        mergedItemsMap.set(itemKey, {
          ...existing,
          quantityNeeded: existing.quantityNeeded + manualItem.quantityNeeded,
          estimatedCost: existing.estimatedCost + manualItem.estimatedCost,
        });
      } else {
        // 仅手动添加的原料
        mergedItemsMap.set(itemKey, manualItem);
      }
    }

    // 转换为数组并计算总成本
    const mergedItems = Array.from(mergedItemsMap.values());
    const totalCost = mergedItems.reduce(
      (sum, item) => sum + Number(item.estimatedCost || 0),
      0,
    );

    // 创建更新后的采购清单
    const updatedList = new PurchaseList({
      ...purchaseList,
      items: mergedItems.map(
        (item) =>
          new PurchaseItem({
            id: `recalc-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`, // 生成新ID
            purchaseListId: purchaseList.id,
            ...item,
            ...this.getSupplementNoPurchaseDefaults(item.type),
          }),
      ),
      itemCount: mergedItems.length,
      totalEstimatedCost: totalCost,
    });

    // 保存到数据库
    const saved = await (this.purchaseListRepository as any).recalculateItems(
      purchaseListId,
      updatedList,
    );
    await this.createInventoryAllocationForRequirements({
      requirements: enrichedRequirements,
      targetDate: new Date(purchaseList.targetDate),
      purchaseListId,
      sourceOrderIds: purchaseList.sourceOrderIds,
      createdById: operatorId,
    });

    this.logger.log(
      `Recalculated purchase list ${purchaseListId}: ${mergedItems.length} items`,
    );

    return saved;
  }

  /**
   * 删除采购清单
   */
  async deletePurchaseList(
    purchaseListId: string,
    operatorId: string,
    operatorRole?: string,
  ): Promise<{
    deletedId: string;
    restoredOrdersCount: number;
  }> {
    this.logger.log(`Deleting purchase list ${purchaseListId}`);

    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException('采购清单不存在');
    }

    // 2026-11-25：清单改成团队共享之后，删单不再是谁都能做。
    // 别人可能正拿着这张单在超市里采购，删掉会把订单状态退回「已付款」、
    // 他手上那条采购记录就悬空了。所以只有创建人自己和管理员能删。
    if (
      operatorRole &&
      operatorRole !== 'ADMIN' &&
      purchaseList.createdById !== operatorId
    ) {
      throw new ForbiddenException(
        '只有创建这张清单的人或管理员可以删除，请找创建人处理',
      );
    }

    // 检查是否已关联报销单
    if (purchaseList.reimbursementId) {
      throw new BadRequestException('已关联报销单的采购清单不能删除');
    }

    // 检查状态
    if (purchaseList.status === PurchaseListStatus.COMPLETED) {
      throw new BadRequestException('已完成的采购清单不能删除');
    }

    // 回退订单状态（PURCHASING → PAID）
    const orderPromises = purchaseList.sourceOrderIds.map((id) =>
      this.orderRepository.findById(id),
    );
    const orderResults = await Promise.all(orderPromises);
    const orders = orderResults.filter((o) => o !== null);
    let restoredCount = 0;

    for (const order of orders) {
      if (order.status === OrderStatus.PURCHASING) {
        try {
          order.transitionTo(OrderStatus.PAID);
          await this.orderRepository.save(order);
          restoredCount++;
          this.logger.log(`Order ${order.id} restored to PAID`);
        } catch (error) {
          this.logger.error(`Failed to restore order ${order.id}: ${error}`);
        }
      }
    }

    // 删除采购清单时把“（试吃单先取同日 advisory lock）→ 释放预占 → 解绑回退试吃备货计划 → 删单”
    // 放进同一个事务，避免并发合并采购单时出现“已释放/解绑后又被挂入新预占再删单导致永久锁库存或计划卡死”。
    const runDeleteInClient = async (client: any, inTx: boolean) => {
      if (
        inTx &&
        purchaseList.sourceTastingPackPlanId &&
        purchaseList.targetDate instanceof Date &&
        !isNaN(purchaseList.targetDate.getTime()) &&
        typeof client?.$executeRaw === 'function'
      ) {
        const chinaDateKey = new Date(
          purchaseList.targetDate.getTime() + 8 * 60 * 60 * 1000,
        )
          .toISOString()
          .slice(0, 10);
        await client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tasting_purchase_list:${chinaDateKey}`}))`;
      }

      if (inTx && typeof client?.purchaseList?.findUnique === 'function') {
        const latest = await client.purchaseList.findUnique({
          where: { id: purchaseListId },
          select: { id: true, status: true, reimbursementId: true },
        });
        if (!latest) {
          throw new BadRequestException('采购清单不存在');
        }
        if (latest.reimbursementId) {
          throw new BadRequestException('已关联报销单的采购清单不能删除');
        }
        if (latest.status === PurchaseListStatus.COMPLETED) {
          throw new BadRequestException('已完成的采购清单不能删除');
        }
      }

      // 若关联了未完结的试吃装备货计划，在释放库存前拦截直接删单避免产生孤儿排产计划
      if (
        typeof client?.tastingPackProductionPlan?.count === 'function'
      ) {
        const activePlanCount = await client.tastingPackProductionPlan.count({
          where: {
            purchaseListId,
            status: { in: ['PLANNED', 'PURCHASING', 'SCHEDULED'] as any },
          },
        });
        if (activePlanCount > 0) {
          throw new BadRequestException(
            '该试吃装采购清单仍关联进行中的备货排产计划，不能直接删除；请先取消对应备货计划',
          );
        }
      }

      // 删除采购清单前先释放库存分配，避免分配记录因外键置空后仍保持占用
      await this.inventoryService.releaseAllocationsForPurchaseList(
        purchaseListId,
        inTx ? client : undefined,
      );
      // 兼容解绑历史已取消/已入库关联（如有）
      if (
        typeof client?.tastingPackProductionPlan?.updateMany === 'function'
      ) {
        await client.tastingPackProductionPlan.updateMany({
          where: { purchaseListId },
          data: { purchaseListId: null },
        });
      }

      if (inTx && typeof client?.purchaseList?.delete === 'function') {
        await client.purchaseList.delete({ where: { id: purchaseListId } });
      } else {
        await this.purchaseListRepository.delete(purchaseListId);
      }
    };

    if (typeof (this.prisma as any)?.$transaction === 'function') {
      await this.prisma.$transaction((tx) => runDeleteInClient(tx, true));
    } else {
      await runDeleteInClient(this.prisma, false);
    }

    this.logger.log(
      `Deleted purchase list ${purchaseListId}, restored ${restoredCount} orders`,
    );

    return {
      deletedId: purchaseListId,
      restoredOrdersCount: restoredCount,
    };
  }

  /**
   * 检查采购清单中订单的制作日期是否发生变更
   */
  async checkOrderDateChanges(purchaseListId: string): Promise<{
    hasChanges: boolean;
    changedOrders: Array<{
      orderId: string;
      originalDate: string;
      currentDate: string;
    }>;
  }> {
    this.logger.log(
      `Checking order date changes for purchase list ${purchaseListId}`,
    );

    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException('采购清单不存在');
    }

    // 从快照中获取原始日期（如果已保存）
    const dateSnapshot = (purchaseList.orderDateSnapshot as any) || {};

    // 查询当前订单
    const orderPromises = purchaseList.sourceOrderIds.map((id) =>
      this.orderRepository.findById(id),
    );
    const orderResults = await Promise.all(orderPromises);
    const orders = orderResults.filter((o) => o !== null);

    const changedOrders: Array<{
      orderId: string;
      originalDate: string;
      currentDate: string;
    }> = [];

    for (const order of orders) {
      const originalDate = dateSnapshot[order.id]?.originalDate;
      const currentDate =
        order.targetProductionDate?.toISOString().split('T')[0] || '';

      // 如果没有快照记录，首次检测
      if (!originalDate) {
        continue;
      }

      // 比较日期
      if (originalDate !== currentDate) {
        changedOrders.push({
          orderId: order.id,
          originalDate,
          currentDate,
        });
      }
    }

    this.logger.log(`Found ${changedOrders.length} orders with date changes`);

    return {
      hasChanges: changedOrders.length > 0,
      changedOrders,
    };
  }

  /**
   * 查询采购清单列表
   */
  async getPurchaseLists(params: {
    kind?: PurchaseListKind;
    status?: PurchaseListStatus;
    createdById?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    pageSize?: number;
    excludeReimbursed?: boolean;
  }): Promise<{ list: PurchaseList[]; total: number }> {
    const {
      kind,
      status,
      createdById,
      startDate,
      endDate,
      page = 1,
      pageSize = 20,
      excludeReimbursed,
    } = params;

    const query: any = { page, pageSize };
    if (kind) query.kind = kind;
    if (status) query.status = status;
    if (createdById) query.createdById = createdById;
    if (startDate) {
      query.startDate = DateUtil.createDateRange(startDate).start;
    }
    if (endDate) {
      query.endDate = DateUtil.createDateRange(endDate).end;
    }
    if (excludeReimbursed) query.excludeReimbursed = excludeReimbursed;

    return this.purchaseListRepository.findMany(query);
  }

  private extractOrderDetailNetQuantity(
    detail: any,
    type: string,
    itemLossRate: number,
  ): number {
    const rawNet = Number(detail?.netAmount ?? 0);
    if (Number.isFinite(rawNet) && rawNet > 0) {
      return rawNet;
    }
    const purchaseAmount = Number(detail?.purchaseAmount ?? 0);
    if (Number.isFinite(purchaseAmount) && purchaseAmount > 0) {
      return purchaseAmount / Math.max(itemLossRate, 0.0001);
    }
    return (
      this.resolveSnapshotPurchaseQuantity(detail, type) /
      Math.max(itemLossRate, 0.0001)
    );
  }

  private async extractSourceOrderNetMetrics(
    sourceOrderIds: string[],
    ingredientLookup: Map<string, any>,
  ): Promise<
    Map<string, { netBaseQty: number; weightedLossSum: number; netWeightForLoss: number }>
  > {
    const metricsByKey = new Map<
      string,
      { netBaseQty: number; weightedLossSum: number; netWeightForLoss: number }
    >();
    if (!sourceOrderIds || sourceOrderIds.length === 0) {
      return metricsByKey;
    }

    const orderDelegate = (this.prisma as any)?.order;
    if (!orderDelegate || typeof orderDelegate.findMany !== 'function') {
      return metricsByKey;
    }

    const orders = await orderDelegate.findMany({
      where: { id: { in: sourceOrderIds } },
      select: {
        id: true,
        remakeFromOrderId: true,
        remakeSourceOrderItemIds: true,
        pricingBreakdownSnapshot: true,
        items: { select: { id: true, quantityG: true, recipeSnapshot: true } },
      },
    });

    const missingRemakeIds = Array.from(
      new Set(
        orders
          .filter((o: any) => !o.pricingBreakdownSnapshot && o.remakeFromOrderId)
          .map((o: any) => String(o.remakeFromOrderId)),
      ),
    );
    const originalOrderMap = new Map<string, any>();
    if (missingRemakeIds.length > 0) {
      const originals = await orderDelegate.findMany({
        where: { id: { in: missingRemakeIds } },
        select: {
          id: true,
          pricingBreakdownSnapshot: true,
          items: { select: { id: true, quantityG: true, recipeSnapshot: true } },
        },
      });
      for (const orig of originals) {
        originalOrderMap.set(orig.id, orig);
      }
    }

    const accumulate = (key: string, netBaseQty: number, lossRate: number) => {
      const prev = metricsByKey.get(key);
      if (prev) {
        prev.netBaseQty += netBaseQty;
        prev.weightedLossSum += netBaseQty * lossRate;
        prev.netWeightForLoss += netBaseQty;
      } else {
        metricsByKey.set(key, {
          netBaseQty,
          weightedLossSum: netBaseQty * lossRate,
          netWeightForLoss: netBaseQty,
        });
      }
    };

    for (const order of orders) {
      const origOrder = order.remakeFromOrderId
        ? originalOrderMap.get(order.remakeFromOrderId) ?? null
        : null;
      const breakdown =
        (order.pricingBreakdownSnapshot as any) ||
        (origOrder?.pricingBreakdownSnapshot
          ? this.scopeRemakePricingBreakdown(
              order,
              origOrder,
              origOrder.pricingBreakdownSnapshot,
            )
          : null);
      const ingredientDetails = Array.isArray(breakdown?.ingredientDetails)
        ? breakdown.ingredientDetails
        : [];
      const recipeSnapshotMap = new Map<string, any>();
      const recipeLossRateByIngredient = new Map<string, number>();
      for (const orderItem of order.items || []) {
        const orderLossRate = Number(
          (orderItem.recipeSnapshot as any)?.production_loss_rate ?? 0,
        );
        const snapItems = (orderItem.recipeSnapshot as any)?.items || [];
        for (const snapItem of snapItems) {
          recipeSnapshotMap.set(snapItem.ingredient_id, snapItem);
          if (Number.isFinite(orderLossRate) && orderLossRate > 0) {
            recipeLossRateByIngredient.set(
              snapItem.ingredient_id,
              orderLossRate,
            );
          }
        }
      }

      for (const detail of ingredientDetails) {
        const ingredientId = detail?.ingredientId;
        if (!ingredientId) continue;
        const recipeItem = recipeSnapshotMap.get(ingredientId);
        if (!recipeItem) continue;
        const ingredient = ingredientLookup.get(ingredientId);
        const type = String(
          recipeItem?.ingredient_type || detail?.type || ingredient?.type || 'FOOD',
        ).toUpperCase();
        const lossRate =
          type === 'FOOD'
            ? recipeLossRateByIngredient.get(ingredientId) || 1.05
            : Number((recipeItem?.properties as any)?.production_loss_rate) || 1;
        const rawNetQty = this.extractOrderDetailNetQuantity(detail, type, lossRate);
        if (!Number.isFinite(rawNetQty) || rawNetQty <= 0) continue;

        const baseUnit = String(ingredient?.baseUnit || '').toUpperCase();
        const density = Number(
          (ingredient?.properties as any)?.density_g_per_ml ?? 0,
        );
        const detailUnit = String(detail?.unit || '').toLowerCase();
        let netBaseQty = rawNetQty;
        if (
          type === 'FOOD' &&
          (detailUnit === 'kg' || detailUnit === '千克' || detailUnit === '公斤')
        ) {
          const grams = rawNetQty * 1000;
          netBaseQty =
            baseUnit === 'ML' && Number.isFinite(density) && density > 0
              ? grams / density
              : grams;
        }
        const skuKey = this.buildPurchaseRequirementKey(
          ingredientId,
          detail?.procurementSkuId || undefined,
        );
        accumulate(skuKey, netBaseQty, lossRate);
        if (skuKey !== ingredientId) {
          accumulate(ingredientId, netBaseQty, lossRate);
        }
      }
    }

    return metricsByKey;
  }

  private resolveCanonicalBaseUnitLabel(
    ingredient: any,
    type: string,
    fallbackUnit?: string | null,
  ): string {
    const baseUnit = String(ingredient?.baseUnit || '').toUpperCase();
    if (type === 'FOOD') {
      if (baseUnit === 'ML') return 'ml';
      if (baseUnit === 'PCS') return ingredient?.unitDisplayLabel || '个';
      return 'g';
    }
    if (ingredient?.unitDisplayLabel) {
      return String(ingredient.unitDisplayLabel);
    }
    if (baseUnit === 'ML') return 'ml';
    if (baseUnit === 'G') return 'g';
    if (baseUnit === 'PCS') return '个';
    return fallbackUnit || 'g';
  }

  /**
   * 查询采购清单详情
   */
  async getPurchaseListDetail(
    id: string,
  ): Promise<PurchaseList & { sourceOrders: SourceOrderSummary[] }> {
    const purchaseList = await this.purchaseListRepository.findById(id);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${id}`);
    }

    // 详情页的关联订单要显示 订单号 / 狗狗 / 食谱，不能只给 ID
    const sourceOrders =
      await this.purchaseListRepository.findSourceOrderSummaries(
        purchaseList.sourceOrderIds || [],
      );

    // 为每条明细补齐基准单位四列口径（净用量 · 生产损耗率 · 实耗率 · 当前库存）
    const ingredientIds = Array.from(
      new Set(
        (purchaseList.items || [])
          .map((item) => item.ingredientId)
          .filter(Boolean),
      ),
    );
    const [ingredientsForDetail, availabilityMap] = await Promise.all([
      ingredientIds.length > 0
        ? this.ingredientRepository.findByIds(ingredientIds)
        : Promise.resolve([]),
      ingredientIds.length > 0
        ? this.inventoryService.getAvailabilityByIngredientIds(ingredientIds)
        : Promise.resolve(new Map()),
    ]);
    const ingredientLookup = new Map(
      ingredientsForDetail.map((ing) => [ing.id, ing]),
    );
    const sourceOrderMetrics = await this.extractSourceOrderNetMetrics(
      purchaseList.sourceOrderIds || [],
      ingredientLookup,
    );

    for (const item of purchaseList.items || []) {
      const ingredient = ingredientLookup.get(item.ingredientId);
      const availability = availabilityMap.get(item.ingredientId);
      const itemType = String(item.type || ingredient?.type || 'FOOD').toUpperCase();
      const baseUnit = String(ingredient?.baseUnit || '').toUpperCase();
      const density = Number((ingredient?.properties as any)?.density_g_per_ml ?? 0);
      const toBase = (qty: number) => {
        if (!Number.isFinite(qty) || qty <= 0) return 0;
        const unit = String(item.quantityUnit || '').toLowerCase();
        if (itemType === 'FOOD' && (unit === 'kg' || unit === '千克' || unit === '公斤')) {
          const grams = qty * 1000;
          if (baseUnit === 'ML' && Number.isFinite(density) && density > 0) {
            return this.roundNumber(grams / density, 3);
          }
          return this.roundNumber(grams, 3);
        }
        return this.roundNumber(qty, 3);
      };
      const grossQty = Number(item.grossQuantityNeeded ?? item.quantityNeeded ?? 0);
      const shortageQty = Number(item.purchaseShortageQuantity ?? item.quantityNeeded ?? 0);
      const grossBaseQuantity = toBase(grossQty);
      const shortageBaseQuantity = toBase(shortageQty);
      // 优先使用采购单生成/重算时锁定的库存快照（onHandQuantity），避免入库后再回看清单时
      // 被最新实时库存覆盖而导致「采购毛需求 - 当时库存 = 需买量」对不上账；仅历史老单缺快照时回退实时库存。
      const onHandBaseQuantity =
        item.onHandQuantity !== undefined && item.onHandQuantity !== null
          ? toBase(Number(item.onHandQuantity))
          : this.roundNumber(Number(availability?.onHandQuantityG ?? 0), 3);
      const storedFactor =
        ingredient?.inventoryTracked === false
          ? 1
          : Number(ingredient?.consumptionFactor ?? 1) > 0
            ? Number(ingredient?.consumptionFactor ?? 1)
            : 1;
      const hasCustomFactor =
        ingredient?.inventoryTracked !== false &&
        (Number(ingredient?.calibrationCount ?? 0) > 0 ||
          Math.abs(storedFactor - 1) > 0.0005);

      const metricKey = this.buildPurchaseRequirementKey(
        item.ingredientId,
        item.procurementSkuId || undefined,
      );
      const metric =
        sourceOrderMetrics.get(metricKey) ||
        sourceOrderMetrics.get(item.ingredientId);

      const productionLossRate =
        metric && metric.netWeightForLoss > 0
          ? this.roundNumber(metric.weightedLossSum / metric.netWeightForLoss, 4)
          : itemType === 'FOOD'
            ? 1.05
            : 1;
      const netBaseQuantity =
        metric && metric.netBaseQty > 0
          ? this.roundNumber(metric.netBaseQty, 3)
          : this.roundNumber(
              grossBaseQuantity /
                Math.max(productionLossRate * storedFactor, 0.0001),
              3,
            );
      const consumptionFactor =
        !hasCustomFactor &&
        itemType === 'FOOD' &&
        netBaseQuantity > 0 &&
        grossBaseQuantity > 0 &&
        productionLossRate > 0
          ? this.roundNumber(
              grossBaseQuantity / (netBaseQuantity * productionLossRate),
              4,
            )
          : this.roundNumber(storedFactor, 4);

      Object.assign(item as any, {
        baseUnitLabel: this.resolveCanonicalBaseUnitLabel(
          ingredient,
          itemType,
          item.displayUnit || item.quantityUnit,
        ),
        netBaseQuantity,
        productionLossRate,
        consumptionFactor,
        grossBaseQuantity,
        onHandBaseQuantity,
        shortageBaseQuantity,
      });
    }

    return Object.assign(purchaseList, { sourceOrders });
  }

  private getPurchaseItemRequiredQuantity(item: PurchaseItem): number {
    return Number(item.purchaseShortageQuantity ?? item.quantityNeeded ?? 0);
  }

  private assertCanManagePurchaseListExecution(
    purchaseList: PurchaseList,
    actionLabel: string,
  ): void {
    if (purchaseList.status !== PurchaseListStatus.PENDING) {
      throw new BadRequestException(
        `采购清单已完成，请先撤回完成后再${actionLabel}`,
      );
    }

    if (!purchaseList.startedAt) {
      throw new BadRequestException(`请先开始采购后再${actionLabel}`);
    }

    if (purchaseList.reimbursementId) {
      throw new BadRequestException(`已关联报销单的采购清单不能${actionLabel}`);
    }
  }

  /**
   * 确认采购完成
   * 状态转换: DRAFT/PENDING → COMPLETED
   */
  async completePurchase(
    id: string,
    dto: CompletePurchaseDto,
    actorId?: string,
  ): Promise<PurchaseList> {
    const purchaseList = await this.purchaseListRepository.findById(id);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${id}`);
    }

    if (
      purchaseList.kind === PurchaseListKind.STOCK_REPLENISHMENT &&
      (purchaseList.isDraft || purchaseList.reimbursementAmount != null)
    ) {
      throw new BadRequestException(
        '补货记录请用「已到货」确认入库，不要走采购清单的确认完成',
      );
    }

    // 如果提供了实际成本，更新采购明细
    if (dto.actualCosts && dto.actualCosts.length > 0) {
      for (const actualCost of dto.actualCosts) {
        const item = purchaseList.items.find((i) => i.id === actualCost.itemId);
        if (item) {
          // 注意：PurchaseItem的estimatedCost是readonly，这里需要创建新的PurchaseItem
          // 但为了简化，我们暂时只记录实际成本的差异，不修改entity
          this.logger.log(
            `Item ${actualCost.itemId}: estimated ${item.estimatedCost}, actual ${actualCost.actualCost}`,
          );
        }
      }
    }

    const purchaseRecords =
      await this.purchaseRecordRepository.findByPurchaseListId(id);
    const recordedItemIds = new Set(
      purchaseRecords.map((record) => record.purchaseItemId),
    );
    const missingRecordItems = purchaseList.items.filter((item) => {
      const requiredQuantity = Number(
        item.purchaseShortageQuantity ?? item.quantityNeeded ?? 0,
      );
      return (
        requiredQuantity > 0 &&
        !item.noPurchaseNeeded &&
        !recordedItemIds.has(item.id)
      );
    });

    if (missingRecordItems.length > 0) {
      const sampleNames = missingRecordItems
        .slice(0, 3)
        .map((item) => item.procurementSkuName || item.ingredientName)
        .join('、');
      const suffix =
        missingRecordItems.length > 3
          ? `等 ${missingRecordItems.length} 个原料`
          : `${missingRecordItems.length} 个原料`;
      throw new BadRequestException(
        `还有 ${suffix}未添加采购记录：${sampleNames}`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const transition = await tx.purchaseList.updateMany({
        where: { id, status: PurchaseListStatus.PENDING as any },
        data: {
          status: PurchaseListStatus.COMPLETED as any,
          completedAt: new Date(),
          completedById: actorId ?? null,
        },
      });

      if (transition.count === 0) {
        throw new BadRequestException(
          '采购清单已完成或状态不允许，请刷新后重试',
        );
      }

      const records = await tx.purchaseRecord.findMany({
        where: { purchaseListId: id },
      });

      if (records.length > 0) {
        const inboundResult =
          await this.inventoryService.inboundFromPurchaseRecords(records, tx);
        this.logger.log(
          `Purchase list ${id} inbounded ${inboundResult.createdCount} purchase records into inventory (${inboundResult.skippedCount} skipped)`,
        );
      } else {
        this.logger.warn(
          `Purchase list ${id} completed without purchase records, skipping inventory inbound`,
        );
      }
    });

    const saved = await this.purchaseListRepository.findById(id);
    if (!saved) {
      throw new BadRequestException(`未找到采购清单：${id}`);
    }

    this.logger.log(`Purchase list ${id} marked as completed`);

    // 试吃装采购清单完成时，自动触发对应 100g×40袋 厨房制作锅次排产
    if (saved.sourceTastingPackPlanId && this.tastingAutoProdPort) {
      try {
        await this.tastingAutoProdPort.onTastingPurchaseListCompleted(
          saved.id,
          actorId ?? null,
        );
      } catch (error) {
        this.logger.error(
          `[TastingPackPlan] 试吃采购单 ${saved.id} 完成后自动建锅失败: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return saved;
  }

  async markPurchaseItemNoPurchase(
    purchaseListId: string,
    itemId: string,
    dto: MarkPurchaseItemNoPurchaseDto,
    userId: string,
  ): Promise<PurchaseList> {
    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${purchaseListId}`);
    }

    this.assertCanManagePurchaseListExecution(purchaseList, '标记无需采购');

    const item = purchaseList.items.find(
      (candidate) => candidate.id === itemId,
    );
    if (!item) {
      throw new BadRequestException(`未找到采购明细：${itemId}`);
    }

    if (this.getPurchaseItemRequiredQuantity(item) <= 0) {
      throw new BadRequestException('该原料当前无需采购，不需要额外标记');
    }

    const existingRecords =
      await this.purchaseRecordRepository.findByPurchaseItemId(itemId);
    if (existingRecords.length > 0) {
      throw new BadRequestException('已有采购记录，不能标记无需采购');
    }

    item.markNoPurchaseNeeded(dto.reason, userId);
    purchaseList.updatedAt = new Date();

    const saved = await this.purchaseListRepository.save(purchaseList);
    this.logger.log(
      `Purchase item ${itemId} marked no purchase needed in list ${purchaseListId}`,
    );

    return saved;
  }

  async clearPurchaseItemNoPurchase(
    purchaseListId: string,
    itemId: string,
  ): Promise<PurchaseList> {
    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${purchaseListId}`);
    }

    this.assertCanManagePurchaseListExecution(purchaseList, '取消无需采购标记');

    const item = purchaseList.items.find(
      (candidate) => candidate.id === itemId,
    );
    if (!item) {
      throw new BadRequestException(`未找到采购明细：${itemId}`);
    }

    item.clearNoPurchaseNeeded();
    purchaseList.updatedAt = new Date();

    const saved = await this.purchaseListRepository.save(purchaseList);
    this.logger.log(
      `Purchase item ${itemId} no purchase marker cleared in list ${purchaseListId}`,
    );

    return saved;
  }

  /**
   * 其余待采项一键标为无需采购（2026-12-20 优化）：
   * 只买部分食材时，把清单中所有「仍需采购 > 0、尚无采购记录、未标无需采购」的原料
   * 一次性标为无需采购，免去逐条点十几次。
   */
  async batchMarkRemainingItemsNoPurchase(
    purchaseListId: string,
    dto: MarkPurchaseItemNoPurchaseDto,
    userId: string,
  ): Promise<{ purchaseList: PurchaseList; markedCount: number }> {
    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${purchaseListId}`);
    }

    if (purchaseList.status !== PurchaseListStatus.PENDING) {
      throw new BadRequestException(
        '采购清单已完成，请先撤回完成后再批量标记无需采购',
      );
    }

    if (!purchaseList.startedAt && !purchaseList.isDraft) {
      purchaseList.startedAt = new Date();
    }

    const existingRecords =
      await this.purchaseRecordRepository.findByPurchaseListId(purchaseListId);
    const recordedItemIds = new Set(
      existingRecords.map((record) => record.purchaseItemId),
    );

    const reason = dto?.reason?.trim() || '厨房实物库存充足，本次不采购';
    let markedCount = 0;

    for (const item of purchaseList.items) {
      if (
        this.getPurchaseItemRequiredQuantity(item) > 0 &&
        !item.noPurchaseNeeded &&
        !recordedItemIds.has(item.id)
      ) {
        item.markNoPurchaseNeeded(reason, userId);
        markedCount += 1;
      }
    }

    if (markedCount === 0) {
      return { purchaseList, markedCount: 0 };
    }

    purchaseList.updatedAt = new Date();
    const saved = await this.purchaseListRepository.save(purchaseList);
    this.logger.log(
      `Batch marked ${markedCount} remaining items as no purchase needed in list ${purchaseListId}`,
    );

    return { purchaseList: saved, markedCount };
  }

  async reopenPurchaseList(id: string, userId?: string): Promise<PurchaseList> {
    const purchaseList = await this.purchaseListRepository.findById(id);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${id}`);
    }

    if (purchaseList.status !== PurchaseListStatus.COMPLETED) {
      throw new BadRequestException('只有已完成的采购清单可以撤回完成');
    }

    if (purchaseList.reimbursementId) {
      throw new BadRequestException('已关联报销单的采购清单不能撤回完成');
    }

    // 补货改版的新记录有自己的「撤销到货」；不能走采购清单的撤回完成，
    // 否则会绕过「未消耗」检查，库存可能变负（2026-11-10 审核 C4）。
    if (
      purchaseList.kind === PurchaseListKind.STOCK_REPLENISHMENT &&
      purchaseList.reimbursementAmount != null
    ) {
      throw new BadRequestException(
        '补货记录请用「撤销到货」，不要走采购清单的撤回完成',
      );
    }

    // 试吃装采购单若已生成仍存在的厨房制作批次，不允许直接撤回采购完成（否则与在制锅次脱节）；
    // 若历史记录存在已删除批次的悬空 productionBatchId，则在下方事务内自动清空并退回 PURCHASING。
    let danglingBatchPlanIds: string[] = [];
    if (
      purchaseList.sourceTastingPackPlanId &&
      typeof this.prisma.tastingPackProductionPlan?.findMany === 'function'
    ) {
      const linkedPlans = await this.prisma.tastingPackProductionPlan.findMany({
        where: { purchaseListId: id },
        select: { id: true, status: true, productionBatchId: true },
      });
      const plansWithBatch = linkedPlans.filter(
        (p) => p.productionBatchId !== null && p.status !== 'CANCELLED',
      );
      if (plansWithBatch.length > 0) {
        const batchIds = Array.from(
          new Set(
            plansWithBatch
              .map((p) => p.productionBatchId)
              .filter((v): v is string => Boolean(v)),
          ),
        );
        const existingBatchCount =
          typeof this.prisma.productionBatch?.count === 'function'
            ? await this.prisma.productionBatch.count({
                where: { id: { in: batchIds } },
              })
            : batchIds.length;
        if (existingBatchCount > 0) {
          throw new BadRequestException(
            '该试吃采购单已生成厨房制作批次，请先撤销对应制作批次后再撤回采购完成',
          );
        }
        danglingBatchPlanIds = plansWithBatch.map((p) => p.id);
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const transition = await tx.purchaseList.updateMany({
        where: {
          id,
          status: PurchaseListStatus.COMPLETED as any,
        },
        data: {
          status: PurchaseListStatus.PENDING as any,
          completedAt: null,
          reopenedById: userId ?? null,
        },
      });

      if (transition.count === 0) {
        throw new BadRequestException('只有已完成的采购清单可以撤回完成');
      }

      if (
        purchaseList.sourceTastingPackPlanId &&
        typeof tx.tastingPackProductionPlan?.updateMany === 'function'
      ) {
        if (danglingBatchPlanIds.length > 0) {
          await tx.tastingPackProductionPlan.updateMany({
            where: {
              id: { in: danglingBatchPlanIds },
              status: { not: 'CANCELLED' as any },
            },
            data: { productionBatchId: null, status: 'PURCHASING' as any },
          });
          if (
            typeof tx.tastingOrderBagAllocation?.findMany === 'function' &&
            typeof tx.order?.updateMany === 'function'
          ) {
            const linkedAllocs = await tx.tastingOrderBagAllocation.findMany({
              where: {
                linkedProductionPlanId: { in: danglingBatchPlanIds },
                pendingProductionBags: { gt: 0 },
              },
              select: { orderId: true },
            });
            const tastingOrderIds = Array.from(
              new Set(linkedAllocs.map((a: any) => a.orderId).filter(Boolean)),
            );
            if (tastingOrderIds.length > 0) {
              await tx.order.updateMany({
                where: {
                  id: { in: tastingOrderIds },
                  type: 'TASTING_PACK' as any,
                  status: 'IN_PRODUCTION' as any,
                },
                data: { status: 'PURCHASING' as any },
              });
            }
          }
        }
        await tx.tastingPackProductionPlan.updateMany({
          where: {
            purchaseListId: id,
            productionBatchId: null,
            status: { in: ['PLANNED', 'SCHEDULED'] as any },
          },
          data: { status: 'PURCHASING' as any },
        });
      }

      const records = await tx.purchaseRecord.findMany({
        where: { purchaseListId: id },
      });

      const releaseResult =
        await this.inventoryService.reversePurchaseRecordInboundsForPurchaseList(
          records,
          tx,
        );

      this.logger.log(
        `Purchase list ${id} reopened by ${userId || 'unknown'}; reversed ${releaseResult.reversedCount} inbound inventory entries`,
      );
    });

    const saved = await this.purchaseListRepository.findById(id);
    if (!saved) {
      throw new BadRequestException(`未找到采购清单：${id}`);
    }

    return saved;
  }

  /**
   * 开始采购
   * 记录开始采购的时间
   */
  async startPurchase(id: string): Promise<PurchaseList> {
    const purchaseList = await this.purchaseListRepository.findById(id);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${id}`);
    }

    if (
      purchaseList.kind === PurchaseListKind.STOCK_REPLENISHMENT &&
      (purchaseList.isDraft || purchaseList.reimbursementAmount != null)
    ) {
      throw new BadRequestException('补货记录没有「开始采购」这一步');
    }

    // 开始采购
    purchaseList.start();

    // 保存到数据库
    const saved = await this.purchaseListRepository.save(purchaseList);

    this.logger.log(`Purchase list ${id} started`);

    return saved;
  }

  /**
   * 添加采购记录
   */
  async addPurchaseRecord(
    purchaseListId: string,
    dto: AddPurchaseRecordDto,
  ): Promise<PurchaseRecord> {
    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${purchaseListId}`);
    }

    const purchaseItem = purchaseList.items.find(
      (item) => item.id === dto.purchaseItemId,
    );
    if (!purchaseItem) {
      throw new BadRequestException(
        `未找到关联的采购明细：${dto.purchaseItemId}`,
      );
    }

    if (purchaseList.reimbursementId) {
      throw new BadRequestException('已关联报销单的采购记录不能新增');
    }

    if (purchaseList.status !== undefined) {
      this.assertCanManagePurchaseListExecution(purchaseList, '新增采购记录');
    }

    if (purchaseItem.noPurchaseNeeded) {
      throw new BadRequestException('该原料已标记无需采购，请先取消标记');
    }

    let selectedProcurementSku = dto.procurementSkuId?.trim()
      ? await this.procurementSkuService.findById(dto.procurementSkuId.trim())
      : undefined;
    let skuWasAutoResolved = false;

    if (!selectedProcurementSku && !dto.procurementSkuId?.trim()) {
      const candidateSkuId = purchaseItem.procurementSkuId?.trim();
      if (candidateSkuId) {
        selectedProcurementSku =
          await this.procurementSkuService.findById(candidateSkuId);
        skuWasAutoResolved = Boolean(selectedProcurementSku);
      }
      if (!selectedProcurementSku) {
        const activeSkuMap = await this.procurementSkuService.batchFindActive([
          purchaseItem.ingredientId,
        ]);
        const activeSkus = activeSkuMap[purchaseItem.ingredientId] || [];
        selectedProcurementSku =
          activeSkus.find((sku) => sku.isDefault) || activeSkus[0];
        skuWasAutoResolved = Boolean(selectedProcurementSku);
      }
    }

    const isSingleLayer =
      purchaseItem.type === 'SUPPLEMENT' || purchaseItem.type === 'PACKAGING';

    if (!selectedProcurementSku && !isSingleLayer) {
      throw new BadRequestException('请选择已配置的采购 SKU 后再记录采购');
    }

    if (
      selectedProcurementSku &&
      selectedProcurementSku.ingredientId !== purchaseItem.ingredientId
    ) {
      throw new BadRequestException('所选生产/采购SKU 与采购明细原料不匹配');
    }

    const resolvedDto = {
      ...dto,
      procurementSkuId: selectedProcurementSku?.id,
    };
    const normalizedRecordData = await this.buildNormalizedPurchaseRecordData(
      purchaseItem,
      resolvedDto,
    );

    // 只要员工在录入时显式选择了购买渠道，优先使用员工所选渠道；未显式填写时回退商品档案默认渠道
    const hasExplicitChannel = Boolean(
      dto.purchaseChannel && dto.purchaseChannel.trim().length > 0,
    );
    const recordChannel = await this.resolveRecordChannel({
      skuChannel: hasExplicitChannel
        ? undefined
        : selectedProcurementSku?.purchaseChannel,
      requested: dto.purchaseChannel || selectedProcurementSku?.purchaseChannel,
    });

    // 创建采购记录
    const purchaseRecord = new PurchaseRecord({
      purchaseListId,
      purchaseItemId: dto.purchaseItemId,
      ingredientId: purchaseItem.ingredientId,
      procurementSkuId: selectedProcurementSku?.id,
      procurementSkuName:
        selectedProcurementSku?.name || purchaseItem.ingredientName,
      ingredientName: purchaseItem.ingredientName,
      purchaseChannel: recordChannel.code,
      purchaseChannelName: recordChannel.name,
      actualQuantity: normalizedRecordData.actualQuantity,
      actualPackageCount: normalizedRecordData.actualPackageCount,
      actualPackageSize: normalizedRecordData.actualPackageSize,
      actualPackageUnit: normalizedRecordData.actualPackageUnit,
      actualBaseQuantity: normalizedRecordData.actualBaseQuantity,
      actualBaseUnit: normalizedRecordData.actualBaseUnit,
      actualCost: dto.actualCost,
      productModel: dto.productModel,
      notes: dto.notes,
    });

    // 保存到数据库
    const saved = await this.purchaseRecordRepository.save(purchaseRecord);

    this.logger.log(
      `Purchase record ${saved.id} added to purchase list ${purchaseListId}`,
    );

    return saved;
  }

  /**
   * 更新采购记录
   */
  async updatePurchaseRecord(
    id: string,
    dto: UpdatePurchaseRecordDto,
  ): Promise<PurchaseRecord> {
    const purchaseRecord = await this.purchaseRecordRepository.findById(id);

    if (!purchaseRecord) {
      throw new BadRequestException(`未找到采购记录：${id}`);
    }

    // 获取关联的采购清单
    const purchaseList = await this.purchaseListRepository.findById(
      purchaseRecord.purchaseListId,
    );

    if (!purchaseList) {
      throw new BadRequestException(
        `未找到关联的采购清单：${purchaseRecord.purchaseListId}`,
      );
    }

    // 检查是否已关联报销单（已关联则不能修改）
    if (purchaseList.reimbursementId) {
      throw new BadRequestException('已关联报销单的采购记录不能修改');
    }

    if (purchaseList.status !== undefined) {
      this.assertCanManagePurchaseListExecution(purchaseList, '更新采购记录');
    }

    const purchaseItem = purchaseList.items.find(
      (item) => item.id === purchaseRecord.purchaseItemId,
    );
    if (!purchaseItem) {
      throw new BadRequestException(
        `未找到关联的采购明细：${purchaseRecord.purchaseItemId}`,
      );
    }

    if (
      dto.procurementSkuName !== undefined &&
      dto.procurementSkuId === undefined
    ) {
      throw new BadRequestException('请选择已配置的采购 SKU 后再记录采购');
    }

    const normalizedRecordData = await this.buildNormalizedPurchaseRecordData(
      purchaseItem,
      dto,
      purchaseRecord,
    );
    const selectedProcurementSku =
      dto.procurementSkuId !== undefined &&
      dto.procurementSkuId.trim().length > 0
        ? await this.procurementSkuService.findById(dto.procurementSkuId)
        : undefined;

    if (dto.procurementSkuId !== undefined && !selectedProcurementSku) {
      throw new BadRequestException('所选生产/采购SKU 不存在');
    }

    if (
      selectedProcurementSku &&
      selectedProcurementSku.ingredientId !== purchaseItem.ingredientId
    ) {
      throw new BadRequestException('所选生产/采购SKU 与采购明细原料不匹配');
    }

    const shouldUpdateProcurementSku = dto.procurementSkuId !== undefined;
    const updateData: Parameters<PurchaseRecord['update']>[0] = {
      ...dto,
      actualQuantity: normalizedRecordData.actualQuantity,
      actualPackageCount: normalizedRecordData.actualPackageCount,
      actualPackageSize: normalizedRecordData.actualPackageSize,
      actualPackageUnit: normalizedRecordData.actualPackageUnit,
      actualBaseQuantity: normalizedRecordData.actualBaseQuantity,
      actualBaseUnit: normalizedRecordData.actualBaseUnit,
    };

    if (shouldUpdateProcurementSku) {
      updateData.procurementSkuId = selectedProcurementSku!.id;
      updateData.procurementSkuName = selectedProcurementSku!.name;
    }

    // 渠道同样以商品档案为准；换了商品就跟着换，没换就保持原值
    const nextChannel =
      shouldUpdateProcurementSku && selectedProcurementSku
        ? await this.resolveRecordChannel({
            skuChannel: selectedProcurementSku.purchaseChannel,
            requested: dto.purchaseChannel,
            fallback: purchaseRecord.purchaseChannel,
          })
        : await this.resolveRecordChannel({
            requested: dto.purchaseChannel,
            fallback: purchaseRecord.purchaseChannel,
          });
    updateData.purchaseChannel = nextChannel.code;
    // 只有渠道真的变了才重写快照；只改金额/备注时保留当时的名字（D10）
    if (nextChannel.code !== purchaseRecord.purchaseChannel) {
      updateData.purchaseChannelName = nextChannel.name;
    } else if (!purchaseRecord.purchaseChannelName) {
      updateData.purchaseChannelName = nextChannel.name;
    }

    // 更新采购记录
    purchaseRecord.update(updateData);

    // 保存到数据库
    const saved = await this.purchaseRecordRepository.save(purchaseRecord);

    this.logger.log(`Purchase record ${id} updated`);

    return saved;
  }

  /**
   * 删除采购记录
   */
  async deletePurchaseRecord(id: string): Promise<void> {
    const purchaseRecord = await this.purchaseRecordRepository.findById(id);

    if (!purchaseRecord) {
      throw new BadRequestException(`未找到采购记录：${id}`);
    }

    // 获取关联的采购清单
    const purchaseList = await this.purchaseListRepository.findById(
      purchaseRecord.purchaseListId,
    );

    if (!purchaseList) {
      throw new BadRequestException(
        `未找到关联的采购清单：${purchaseRecord.purchaseListId}`,
      );
    }

    // 检查是否已关联报销单（已关联则不能删除）
    if (purchaseList.reimbursementId) {
      throw new BadRequestException('已关联报销单的采购记录不能删除');
    }

    if (purchaseList.status !== undefined) {
      this.assertCanManagePurchaseListExecution(purchaseList, '删除采购记录');
    }

    // 删除采购记录
    await this.purchaseRecordRepository.delete(id);

    this.logger.log(`Purchase record ${id} deleted`);
  }

  /**
   * 查询采购记录列表
   */
  async getPurchaseRecords(
    purchaseListId: string,
  ): Promise<PurchaseRecordWithProcurementSkuStock[]> {
    const purchaseList =
      await this.purchaseListRepository.findById(purchaseListId);

    if (!purchaseList) {
      throw new BadRequestException(`未找到采购清单：${purchaseListId}`);
    }

    const records =
      await this.purchaseRecordRepository.findByPurchaseListId(purchaseListId);
    const procurementSkuIds = records
      .map((record) => record.procurementSkuId)
      .filter((id): id is string => Boolean(id));

    const stockMap =
      await this.inventoryService.getProcurementSkuInventoryBalances(
        procurementSkuIds,
      );

    return records.map((record) => {
      const stock = record.procurementSkuId
        ? stockMap.get(record.procurementSkuId)
        : undefined;

      return Object.assign(record, {
        procurementSkuStockBaseQuantity: stock?.currentStock ?? null,
        procurementSkuStockBaseUnit: record.actualBaseUnit || null,
        procurementSkuHasStockLedger: stock?.hasLedger ?? false,
      });
    });
  }

  /**
   * 获取所有采购渠道列表
   * 从原料数据库中提取所有不同的采购渠道
   */
  /**
   * 采购记录上的渠道（2026-11-05 第二步）：
   * 以**商品档案**为准；商品没填渠道时，才允许用这次传上来的值兜底（D7）。
   * 两种情况都必须能对上字典，人填的不合法直接拒绝。
   */
  private async resolveRecordChannel(input: {
    skuChannel?: string | null;
    requested?: string | null;
    fallback?: string | null;
  }): Promise<{ code: string; name: string }> {
    const items = await this.platformOptions.listSetWithDisabled(
      PURCHASE_CHANNEL_SET,
    );
    const enabled: ChannelOption[] = toChannelOptions(
      items.filter((item) => item.enabled),
    );
    const known = new Set(items.map((item) => item.code));

    const fromSku = input.skuChannel
      ? resolveChannelCode(input.skuChannel, enabled, known)
      : null;
    const requested = input.requested
      ? resolveChannelCode(input.requested, enabled, known)
      : null;
    const code =
      fromSku ||
      requested ||
      (input.fallback && known.has(input.fallback) ? input.fallback : null);

    if (!code) {
      throw new BadRequestException(
        '这件商品还没填渠道，请先选择渠道或补全商品档案',
      );
    }

    // 快照：写记录的那一刻字典里的名字；以后改名不回写历史（D4）
    const name = items.find((item) => item.code === code)?.label ?? code;
    return { code, name };
  }

  /**
   * 采购渠道清单（2026-11-05 起唯一来源 = 平台选项字典 `purchase_channel`）。
   *
   * 以前这里是「把各表里的 purchaseChannel 去重排序」—— 谁打错一次字，
   * 错字就变成一个新的“渠道”，而且和后台维护的清单各说各话。
   * 现在员工端、后台、AI 都只认字典，新增渠道在后台加一项即可。
   */
  async getPurchaseChannels(): Promise<string[]> {
    const items = await this.platformOptions.listSet(PURCHASE_CHANNEL_SET);
    return items.map((item) => item.code);
  }

  /**
   * 采购渠道选项（含对外展示名与别名），前端显示 label、提交与匹配仍用 code。
   */
  async getPurchaseChannelOptions(): Promise<
    Array<{ code: string; label: string; aliases: string[] }>
  > {
    const items = await this.platformOptions.listSet(PURCHASE_CHANNEL_SET);
    return items.map((item) => {
      const extra = (item.extra ?? {}) as Record<string, unknown>;
      const aliases = Array.isArray(extra.aliases)
        ? extra.aliases.map((a) => String(a))
        : [];
      return {
        code: item.code,
        label: item.label || item.code,
        aliases,
      };
    });
  }
}
