/**
 * Order Application Service
 * Application layer service for Order domain operations
 */

import {
  Injectable,
  Inject,
  NotFoundException,
  BadRequestException,
  Optional,
  Logger,
  ForbiddenException,
} from '@nestjs/common';
import {
  Prisma,
  RecipeSeriesBusinessStatus,
  RecipeSeriesStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import type { OrderRepository } from '../../domain/order/order.repository';
import type {
  RecipeItem as RecipeDomainItem,
  RecipeRepository,
} from '../../domain/recipe/recipe.repository';
import type { IngredientRepository } from '../../domain/ingredient/ingredient.repository';
import { Ingredient } from '../../domain/ingredient/ingredient.entity';
import { IngredientType } from '../../domain/ingredient/enums';
import {
  Order,
  OrderItem,
  PricingBreakdownSnapshot,
  CookingMethod,
  normalizePackagePlan,
  summarizePackagePlan,
  type OrderItemPricingSnapshot,
} from '../../domain/order';
import type { OrderPackagePlanItem } from '../../domain/order';
import type { PriceExplanationDto } from '../../interfaces/dto/orders/pricing-preview.dto';
import {
  AftersaleType,
  OrderType,
  OrderStatus,
  RecipeStatus,
  calculateDogEnergy,
  calculateDailyIntakeG,
  Dog,
} from '../../domain';
import {
  GUEST_BENCHMARKS,
  computeGuestBenchmarkEnergy,
} from '../../domain/pricing/guest-estimate';
import {
  DEFAULT_CYCLE_15_DISCOUNT_RATE,
  DEFAULT_CYCLE_30_DISCOUNT_RATE,
  STANDARD_CYCLE_DAYS,
  formatCycleDiscountTag,
  normalizeCycleDiscountRate,
  resolveConfiguredCycleDiscountRate,
  resolveOrderCycleDiscount,
  type OrderCycleDiscountResolution,
} from '../../domain/pricing/cycle-discount';
import { DogBreed } from '../../domain/dog/dog-breed.entity';
import type { RecipeSnapshot } from '../../domain/recipe/types';
import { resolveMergedRecipeId } from '../../domain/recipe/merged-recipe-id-alias';
import { ORDER_REPOSITORY } from './order.service.tokens';
import { buildPortionPreview, type PortionPreview } from './assisted-portion';
import { INGREDIENT_REPOSITORY } from '../ingredient/ingredient.service';
import {
  MAX_FRESH_FOOD_PARCELS_PER_ORDER,
  PricingService,
  type RecipeItem as PricingRecipeItem,
} from '../../domain/pricing/pricing.service';
import { GlobalConfigService } from '../config/global-config.service';
import type { DogRepository } from '../../domain/dog/dog.repository';
import { DOG_REPOSITORY } from '../dog/dog.service';
import { ShippingService } from '../shipping/shipping.service';
import type { AddressRepository } from '../../domain/address/address.repository';
import { Address, AddressRegion } from '../../domain/address/address.entity';
import { ADDRESS_REPOSITORY } from '../address/address.service';
import type { OrderStatusHistoryRepository } from '../../domain/order/order-status-history.repository';
import { OrderStatusHistory } from '../../domain/order/order-status-history.entity';

import { enforceWaybillLock } from '../shipping/waybill-lock';
// ⚠️ 必须是**值导入**，不能写 `import type`：`@Optional()` 构造参数的类型要靠
// `design:paramtypes` 元数据暴露给 Nest，`import type` 编译期会被擦除，
// 容器解析不到就会注入 undefined，而 enforceWaybillLock 是 fail closed 的。
import { WaybillReceiptGuardService } from '../shipping/waybill-receipt-guard.service';
import { ORDER_STATUS_HISTORY_REPOSITORY } from './order.service.tokens';
import {
  InvalidStateTransitionError,
  ValidationError,
} from '../../domain/common/errors';
import {
  REFERENCE_PACK_SPEC_G,
  resolveReferencePackCount,
} from '../../domain/pricing/reference-packaging';
// import type { CartRepository } from '../../domain/cart';  // Cart功能已移除
import type { IOrderPricingSnapshotRepository } from '../../domain/order-pricing-snapshot/order-pricing-snapshot.repository.interface';
import { PrismaService } from '../../infrastructure/prisma.service';
import { SearchGovernanceService } from '../search-governance/search-governance.service';
import { normalizeSearchText } from '../../domain/search-governance/search-text';
import { TimezoneUtil } from '../../utils/timezone.util';
import {
  resolveDraftProductionDate,
  type ProductionDateActorRole,
} from './production-date';
import {
  extractLegacyPreparationMethodIds,
  resolvePreparationMethodText,
  resolvePreparationMethodTokens,
} from '../recipe/preparation-method-text.util';
import { buildProductionRecipeSnapshot } from '../recipe/production-recipe-snapshot';
import { ShippingNotificationService } from '../shipping/shipping-notification.service';
import { WechatShippingUploadService } from '../shipping/wechat-shipping-upload.service';
import { TastingPackService } from '../tasting-pack/tasting-pack.service';
import { TastingPackStockService } from '../tasting-pack/tasting-pack-stock.service';
import {
  buildTastingPackOrderSnapshot,
  TASTING_PACK_SNAPSHOT_KIND,
} from '../tasting-pack/tasting-pack-snapshot';
import {
  TASTING_PACK_BAGS_PER_RECIPE,
  TASTING_PACK_SPEC_G,
} from '../tasting-pack/tasting-pack-config.service';
import { TastingRecipeBagStockService } from '../tasting-pack/tasting-recipe-bag-stock.service';
import { TastingPackAutoProductionService } from '../tasting-pack/tasting-pack-auto-production.service';

// Re-export for convenience
export { ORDER_REPOSITORY, ORDER_STATUS_HISTORY_REPOSITORY };
import { RECIPE_REPOSITORY } from '../dog/dog.service';
import { WeightGoalPlanService } from '../weight-goal-plan/weight-goal-plan.service';
import {
  OFFLINE_PAYMENT_CHANNELS,
  ONLINE_PAYMENT_METHODS,
  isOfflinePaymentMethod,
  type OfflinePaymentChannel,
} from '../finance/finance-categories';
import {
  normalizeFinanceAccount,
  resolveFinanceAccount,
} from '../finance/finance-accounts';
import {
  OrderOfflineRefundService,
  type OfflineRefundMethod,
} from './order-offline-refund.service';
import { PackagingConsumptionService } from '../inventory/packaging-consumption.service';

const MAX_ORDER_SEARCH_EXPANSION_TERMS = 8;

/**
 * 归一化代客下单可选的线下收款渠道。
 *
 * 不传 / null / 空串一律按缺省的线下微信处理（历史前端只传 collected），
 * 其余值必须落在枚举内 —— 渠道要在**任何写入之前**校验，避免订单先落库、
 * 再因为渠道非法报 400，前端一重试就多建一张单。
 */
export function normalizeOfflinePaymentChannel(
  channel: unknown,
): OfflinePaymentChannel {
  if (channel === null || channel === undefined || channel === '') {
    return 'OFFLINE_WECHAT';
  }
  const normalized = String(channel).trim().toUpperCase();
  if (!(OFFLINE_PAYMENT_CHANNELS as readonly string[]).includes(normalized)) {
    throw new BadRequestException(`不支持的线下收款渠道: ${channel}`);
  }
  return normalized as OfflinePaymentChannel;
}

const ORDER_STATUS_SEARCH_LABELS: Record<OrderStatus, string[]> = {
  [OrderStatus.INIT]: ['INIT', '待确认'],
  [OrderStatus.PENDING_PAYMENT]: [
    'PENDING_PAYMENT',
    '待付款',
    '待支付',
  ],
  [OrderStatus.PAID]: ['PAID', '已支付'],
  [OrderStatus.PURCHASING]: ['PURCHASING', '采购中'],
  [OrderStatus.IN_PRODUCTION]: ['IN_PRODUCTION', '制作中', '生产中'],
  [OrderStatus.FREEZING]: ['FREEZING', '急冻中'],
  [OrderStatus.SHIPPED]: ['SHIPPED', '已发货'],
  [OrderStatus.COMPLETED]: ['COMPLETED', '已完成'],
  [OrderStatus.CANCELLED]: ['CANCELLED', '已取消'],
  [OrderStatus.AFTERSALE]: ['AFTERSALE', '售后中'],
};

export const MULTI_FRESH_FOOD_SNAPSHOT_KIND = 'MULTI_FRESH_FOOD';

export interface MultiRecipeQuoteItemInput {
  recipeId: string;
  cycleDays?: number | null;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  useBaselineEnergy?: boolean;
}

export interface MultiRecipeQuoteInput {
  dogId: string;
  addressId?: string | null;
  useBaselineEnergy?: boolean;
  repurchaseOrderId?: string;
  items: MultiRecipeQuoteItemInput[];
}

export interface CreateOrderDraftDto {
  customerId: string;
  dogId?: string;
  type: OrderType;
  pricingPurpose?: 'ORDER' | 'DIY_SHEET' | 'STAFF_PREVIEW';
  targetProductionDate?: Date | null;
  items?: CreateOrderItemDto[];
  cartItemIds?: string[];
  snapshotId?: string; // ✅ 新增：快照ID（立即购买）
  addressId?: string;
  /**
   * 下单人角色。顾客受「每天早上 6 点后下单最早次日制作」限制；
   * 客服 / 管理员代客下单可以把制作日期定在今天。
   * 不传时按 customer 处理，避免绕过顾客规则。
   */
  actorRole?: ProductionDateActorRole;
  /**
   * 顾客在确认订单页填的备注。
   *
   * 为什么放在订单层而不是靠快照：备注是在结算页才填的，
   * 而价格快照在进入结算页之前就生成好了，快照里根本不会有备注。
   * 所以必须在下单请求里单独带进来。
   */
  customerNote?: string | null;
  /** 是否暂按原档案维持热量试算（撤回本次体重计划覆盖 / 复购撤回上次） */
  useBaselineEnergy?: boolean;
  /** 复购来源订单 ID（用于「撤回上次」按原单克重核算周期折扣） */
  repurchaseOrderId?: string;
  /** 管理员内部自用单标识（仅 ADMIN + FRESH_FOOD 可开启） */
  isSelfUse?: boolean;
}

export interface CreateOrderItemDto {
  recipeId: string;
  quantityG?: number;
  packageCount?: number; // Optional - will be computed if missing
  packageSpecG?: number;
  packagePlan?: OrderPackagePlanItem[];
  cycleDays?: number; // Order cycle days
  dailyIntakeG?: number; // Daily food intake in grams
  customRequirements?: string | null;
  cookingMethod?: CookingMethod | null;
}

export interface OrderFinancialSummaryDto {
  orderId: string;
  isSelfUse?: boolean;
  amountTotal: number;
  revenue: number;
  netRevenue: number;
  estimatedCost: number;
  estimatedMargin: number | null;
  actualCost: number | null;
  actualMargin: number | null;
  shortageAdjustmentAmount: number;
  requiresCustomerPayment: boolean;
  refundStatus: OrderRefundStatusDto | null;
  adjustmentSummary: OrderSettlementAdjustmentSummaryDto;
  adjustments: OrderSettlementAdjustmentDto[];
  settlementStatus: 'PENDING' | 'SETTLED';
  latestSettlement: {
    id: string;
    productionBatchId: string;
    productionBatchSettlementId: string;
    plannedOutputG: number;
    actualOutputG: number;
    surplusG: number;
    shortageG: number;
    settledAt: string | null;
    createdAt: string | null;
  } | null;
}

export interface OrderRefundStatusDto {
  exists: boolean;
  success: boolean;
  status: string;
  statusText: string;
  amount: number;
  outRefundNo: string | null;
  refundId: string | null;
  successTime: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface OrderRefundRecordDto {
  id: string;
  orderId: string;
  outRefundNo: string;
  refundId: string | null;
  amount: number;
  totalAmount: number;
  reason: string;
  source: string;
  status: string;
  statusText: string;
  success: boolean;
  operatorId: string | null;
  operatorName: string | null;
  operatorPhone: string | null;
  operatorRole: string | null;
  adjustmentId: string | null;
  orderItemIds?: string[];
  errorMessage: string | null;
  requestedAt: string | null;
  notifiedAt: string | null;
  successTime: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface OrderSettlementAdjustmentDto {
  id: string;
  orderId: string;
  sourceType: string;
  sourceId: string | null;
  adjustmentType: string;
  amount: number;
  reason: string;
  status: 'PENDING' | 'SETTLED' | 'CANCELLED' | string;
  requiresCustomerPayment: boolean;
  visibleToCustomer: boolean;
  createdBy: string;
  createdById: string | null;
  metadata: unknown;
  settledAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface OrderSettlementAdjustmentSummaryDto {
  totalIncreaseAmount: number;
  totalDecreaseAmount: number;
  pendingExtraPaymentAmount: number;
  pendingRefundAmount: number;
  settledExtraPaymentAmount: number;
  settledRefundAmount: number;
  netAdjustmentAmount: number;
  netRevenue: number;
}

export interface CreateOrderSettlementAdjustmentInput {
  orderId: string;
  amount: number;
  reason: string;
  adjustmentType?: 'REFUND' | 'EXTRA_PAYMENT' | 'DISCOUNT' | 'MANUAL_CORRECTION';
  visibleToCustomer?: boolean;
  requiresCustomerPayment?: boolean;
  createdBy?: 'admin' | 'staff' | 'system';
  createdById?: string | null;
  /** 客户端幂等键：同一订单重复提交时返回同一条记录，不会重复记账。 */
  requestId?: string | null;
  metadata?: unknown;
}

export interface StaffOrderAddressInput {
  recipientName: string;
  phone: string;
  region: AddressRegion;
  detail: string;
  isDefault?: boolean;
}

export interface StaffOrderAddressResult {
  address: Address;
  order: Order;
}

export type StaffOrderAddressOption = Address & {
  usedByCurrentDog: boolean;
  dogAddressUsageCount: number;
  dogAddressLastUsedAt: string | null;
};

export interface StaffOrderDog {
  id: string;
  name: string;
  breedName: string | null;
  currentWeightKg: number;
  gender: string;
  mealsPerDay: number;
}

export interface StaffOrderPackagePlanUpdateResult {
  id: string;
  orderId: string;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  packagePlan: OrderPackagePlanItem[];
  pricingEffect: {
    amountUpdated: boolean;
    previousAmountTotal: number;
    recalculatedAmountTotal: number;
    chargedAmountTotal: number;
    suggestedRefundAmount: number;
    absorbedIncreaseAmount: number;
  };
}

interface ResolvedOrderItemPackageInput {
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  packagePlan?: OrderPackagePlanItem[];
  hasExplicitPackagePlan: boolean;
}

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(ORDER_STATUS_HISTORY_REPOSITORY)
    private readonly statusHistoryRepository: OrderStatusHistoryRepository,
    @Inject(RECIPE_REPOSITORY)
    private readonly recipeRepository: RecipeRepository,
    @Inject(INGREDIENT_REPOSITORY)
    private readonly ingredientRepository: IngredientRepository,
    @Inject(DOG_REPOSITORY)
    private readonly dogRepository: DogRepository,
    private readonly pricingService: PricingService,
    private readonly globalConfigService: GlobalConfigService,
    private readonly shippingService: ShippingService,
    @Inject(ADDRESS_REPOSITORY)
    private readonly addressRepository: AddressRepository,
    // @Inject('CartRepository')
    // private readonly cartRepository: CartRepository,  // Cart功能已移除
    @Inject('IOrderPricingSnapshotRepository')
    private readonly pricingSnapshotRepository: IOrderPricingSnapshotRepository,
    private readonly prisma: PrismaService,
    @Optional()
    private readonly searchGovernanceService?: SearchGovernanceService,
    @Optional()
    private readonly shippingNotificationService?: ShippingNotificationService,
    @Optional()
    private readonly tastingPackService?: TastingPackService,
    @Optional()
    private readonly tastingPackStockService?: TastingPackStockService,
    /**
     * 体重管理计划（阶段 D3）。
     *
     * 计划生效时，下单的每日克数要按**计划能量**换算，而不是算法默认维持量 ——
     * 否则顾客定了减重计划，收到的饭量还是按维持量配的，计划等于没生效。
     *
     * 用 @Optional 是为了不把主下单链路绑死在一个可选能力上（与上面几个依赖同一考虑）；
     * app.module 里始终会提供它，真缺失时会告警而不是静默按错误的热量配餐。
     */
    @Optional()
    private readonly weightGoalPlanService?: WeightGoalPlanService,
    /**
     * 发货硬锁（2026-11-10）：小程序来的发货请求要求"这单的运单号核对过"。
     * @Optional 是为了不把下单链路绑死在这些可选能力上；真缺失时
     * `enforceWaybillLock` 会**报错而不是放行**（fail closed）。
     */
    @Optional()
    private readonly waybillReceiptGuard?: WaybillReceiptGuardService,
    @Optional()
    private readonly tastingRecipeBagStockService?: TastingRecipeBagStockService,
    @Optional()
    private readonly tastingPackAutoProductionService?: TastingPackAutoProductionService,
    @Optional()
    private readonly orderOfflineRefundService?: OrderOfflineRefundService,
    @Optional()
    private readonly packagingConsumption?: PackagingConsumptionService,
    @Optional()
    private readonly wechatShippingUploadService?: WechatShippingUploadService,
  ) {}

  /**
   * 按计划能量换算每日净食物能量（阶段 D3）。
   *
   * 计划生效时换成计划值；没有计划（或服务缺失）时原样返回算法值。
   *
   * ⚠️ 口径：计划的 currentKcal 是**毛值**（与算法 gross 同一层），
   * 所以传进去的必须是毛值、零食照常扣减。两版算法都满足
   * `gross = finalFoodKcal + treatDeduction`。
   */
  private async resolvePlanAwareFinalKcal(
    dogId: string,
    dogCalcResult: { finalFoodKcal: number; treatDeduction: number },
    dog?: {
      treatInputMode?: any;
      treatLevel?: any;
      manualTreatKcal?: number | null;
    },
  ): Promise<number> {
    if (!this.weightGoalPlanService) {
      console.warn(
        '[OrderService] WeightGoalPlanService 未注入，本单按算法默认维持量配餐；' +
          '如果这只狗有进行中的体重管理计划，实际克数会偏离计划。请检查模块注册。',
      );
      return dogCalcResult.finalFoodKcal;
    }

    const treatSpec =
      dog && (dog.treatInputMode !== undefined || dog.treatLevel !== undefined)
        ? {
            treatInputMode: dog.treatInputMode,
            treatLevel: dog.treatLevel,
            manualTreatKcal: dog.manualTreatKcal,
          }
        : undefined;

    const override = await this.weightGoalPlanService.applyActivePlanOverride(
      dogId,
      dogCalcResult.finalFoodKcal + dogCalcResult.treatDeduction,
      dogCalcResult.treatDeduction,
      treatSpec,
    );
    return override.finalFoodKcal;
  }

  private async loadPreparationMethodNameMap(
    values: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const ids = extractLegacyPreparationMethodIds(values);
    if (ids.length === 0) {
      return new Map();
    }

    const methods = await this.prisma.preparationMethod.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });

    return new Map(
      methods.map((method: { id: string; name: string }) => [
        method.id,
        method.name,
      ]),
    );
  }

  private collectRecipeIngredientIds(
    recipeItems: RecipeDomainItem[],
    useSupplementProcurementAlternatives: boolean,
    pricedIngredientIdsByRecipeItemId?: Map<string, string>,
  ): string[] {
    const ids = new Set<string>();

    for (const item of recipeItems) {
      ids.add(item.ingredientId);

      const pricedIngredientId = pricedIngredientIdsByRecipeItemId?.get(item.id);
      if (pricedIngredientId) {
        ids.add(pricedIngredientId);
      }

      if (!useSupplementProcurementAlternatives) {
        continue;
      }

      for (const alternative of item.supplementAlternatives || []) {
        if ((alternative as any).isActive === false) {
          continue;
        }

        ids.add(alternative.ingredientId);
      }
    }

    return Array.from(ids);
  }

  private selectSupplementProcurementAlternative(
    item: RecipeDomainItem,
    ingredientMap: Map<string, Ingredient>,
  ): Ingredient | undefined {
    const primaryIngredient = ingredientMap.get(item.ingredientId);
    if (primaryIngredient?.type !== IngredientType.SUPPLEMENT) {
      return undefined;
    }

    for (const alternative of item.supplementAlternatives || []) {
      if ((alternative as any).isActive === false) {
        continue;
      }

      const candidate = ingredientMap.get(alternative.ingredientId);
      if (
        candidate?.type === IngredientType.SUPPLEMENT &&
        candidate.canUseForProcurement()
      ) {
        return candidate;
      }
    }

    return undefined;
  }

  private async resolveOrderRecipeIngredientMap(params: {
    recipeItems: RecipeDomainItem[];
    useSupplementProcurementAlternatives: boolean;
    pricedIngredientIdsByRecipeItemId?: Map<string, string>;
  }): Promise<Map<string, Ingredient>> {
    const ingredientIds = this.collectRecipeIngredientIds(
      params.recipeItems,
      params.useSupplementProcurementAlternatives,
      params.pricedIngredientIdsByRecipeItemId,
    );
    const ingredients = await this.ingredientRepository.findByIds(ingredientIds);
    const catalogIngredientMap = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );

    const selectedByRecipeIngredientId = new Map<string, Ingredient>();
    for (const item of params.recipeItems) {
      const pricedIngredientId = params.pricedIngredientIdsByRecipeItemId?.get(
        item.id,
      );
      const rawPricedIngredient = pricedIngredientId
        ? catalogIngredientMap.get(pricedIngredientId)
        : undefined;
      const primaryIngredient = catalogIngredientMap.get(item.ingredientId);
      const pricedIngredient =
        primaryIngredient?.type === IngredientType.SUPPLEMENT &&
        !params.useSupplementProcurementAlternatives &&
        rawPricedIngredient?.id !== primaryIngredient.id
          ? undefined
          : rawPricedIngredient;
      const selectedIngredient =
        pricedIngredient ||
        (params.useSupplementProcurementAlternatives
          ? this.selectSupplementProcurementAlternative(
              item,
              catalogIngredientMap,
            )
          : undefined) ||
        primaryIngredient;

      if (selectedIngredient) {
        selectedByRecipeIngredientId.set(item.ingredientId, selectedIngredient);
      }
    }

    // 算价口径（2026-11-06「单一来源」改造）：
    // 价格只在采购报销时写入原料档案，这里直接用档案价。
    // 不再在读时按「最近采购价 → 创建价 → 商品中位价 → 当前价」重新推导 ——
    // 那套推导和写入侧是同一套规则的第二个实现，两条实现必然会分叉。
    return new Map(selectedByRecipeIngredientId);
  }

  private getPricedIngredientIdsByRecipeItemId(
    pricingResult: any,
  ): Map<string, string> {
    const details =
      pricingResult?.pricingBreakdown?.ingredientDetails ||
      pricingResult?.ingredientDetails ||
      [];

    return new Map(
      details
        .map((detail: any) => [detail?.recipeItemId, detail?.ingredientId])
        .filter(
          (entry: unknown[]): entry is [string, string] =>
            typeof entry[0] === 'string' && typeof entry[1] === 'string',
        ),
    );
  }

  async getOrderFinancialSummary(
    orderId: string,
  ): Promise<OrderFinancialSummaryDto> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        costSettlements: {
          orderBy: { createdAt: 'desc' },
          include: {
            productionBatchSettlement: true,
          },
        },
        settlementAdjustments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const isSelfUse = Boolean((order as any).isSelfUse);
    const settlements = order.costSettlements ?? [];
    const latestSettlement = settlements[0] ?? null;
    const revenue = this.roundMoney(this.toNumber(order.amountTotal));
    const estimatedCost = this.extractEstimatedCost(
      order.pricingBreakdownSnapshot,
    );
    const actualCost =
      settlements.length > 0
        ? this.roundMoney(
            settlements.reduce(
              (sum, settlement) => sum + this.toNumber(settlement.actualCost),
              0,
            ),
          )
        : null;
    const rawActualMargin =
      settlements.length > 0
        ? this.roundMoney(
            settlements.reduce(
              (sum, settlement) => sum + this.toNumber(settlement.actualMargin),
              0,
            ),
          )
        : null;
    const estimatedMargin = isSelfUse
      ? null
      : this.roundMoney(revenue - estimatedCost);
    const actualMargin = isSelfUse ? null : rawActualMargin;
    const adjustments = (order as any).settlementAdjustments ?? [];
    const adjustmentSummary = this.summarizeSettlementAdjustments(
      adjustments,
      revenue,
    );
    const refundStatus = this.getWechatRefundStatus(adjustments);
    const orderSurplusG =
      settlements.length > 0
        ? Math.round(
            settlements.reduce((sum, settlement) => {
              const bs = settlement.productionBatchSettlement;
              const batchPlanned = this.toNumber(bs?.plannedOutputG);
              if (batchPlanned <= 0) return sum;
              return (
                sum +
                (this.toNumber(bs?.surplusG) *
                  this.toNumber(settlement.plannedOutputG)) /
                  batchPlanned
              );
            }, 0) * 1000,
          ) / 1000
        : 0;
    const totalPlannedOutputG =
      Math.round(
        settlements.reduce(
          (sum, settlement) => sum + this.toNumber(settlement.plannedOutputG),
          0,
        ) * 1000,
      ) / 1000;
    const totalActualOutputG =
      Math.round(
        settlements.reduce(
          (sum, settlement) => sum + this.toNumber(settlement.actualOutputG),
          0,
        ) * 1000,
      ) / 1000;
    const totalShortageG =
      Math.round(
        settlements.reduce(
          (sum, settlement) => sum + this.toNumber(settlement.shortageG),
          0,
        ) * 1000,
      ) / 1000;
    const shortageAdjustmentAmount =
      settlements.length > 0
        ? this.roundMoney(
            settlements.reduce(
              (sum, settlement) =>
                sum + this.toNumber(settlement.suggestedAdjustmentAmount),
              0,
            ),
          )
        : 0;

    return {
      orderId: order.id,
      isSelfUse,
      amountTotal: revenue,
      revenue,
      netRevenue: adjustmentSummary.netRevenue,
      estimatedCost,
      estimatedMargin,
      actualCost,
      actualMargin,
      shortageAdjustmentAmount,
      requiresCustomerPayment:
        settlements.some((settlement) =>
          Boolean(settlement.requiresCustomerPayment),
        ) || adjustmentSummary.pendingExtraPaymentAmount > 0,
      refundStatus,
      adjustmentSummary,
      adjustments: adjustments.map((adjustment: any) =>
        this.mapOrderSettlementAdjustment(adjustment),
      ),
      settlementStatus: latestSettlement ? 'SETTLED' : 'PENDING',
      latestSettlement: latestSettlement
        ? {
            id: latestSettlement.id,
            productionBatchId:
              latestSettlement.productionBatchSettlement.productionBatchId,
            productionBatchSettlementId:
              latestSettlement.productionBatchSettlementId,
            plannedOutputG: totalPlannedOutputG,
            actualOutputG: totalActualOutputG,
            surplusG: orderSurplusG,
            shortageG: totalShortageG,
            settledAt:
              latestSettlement.productionBatchSettlement.settledAt?.toISOString() ??
              null,
            createdAt: latestSettlement.createdAt?.toISOString() ?? null,
          }
        : null,
    };
  }

  async getOrderRefundStatus(
    orderId: string,
  ): Promise<OrderRefundStatusDto | null> {
    const records = await this.prisma.orderRefundRecord.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    });

    const recordStatus = this.getWechatRefundStatusFromRecords(records);
    if (recordStatus) {
      return recordStatus;
    }

    const adjustments = await this.prisma.orderSettlementAdjustment.findMany({
      where: {
        orderId,
        sourceType: 'WECHAT_REFUND',
        status: { not: 'CANCELLED' },
      },
      orderBy: { createdAt: 'desc' },
    });

    return this.getWechatRefundStatus(adjustments);
  }

  async getOrderRefundRecords(orderId: string): Promise<OrderRefundRecordDto[]> {
    const records = await this.prisma.orderRefundRecord.findMany({
      where: { orderId },
      include: {
        operator: {
          select: {
            nickname: true,
            phone: true,
            role: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((record) => this.mapOrderRefundRecord(record));
  }

  async createOrderSettlementAdjustment(
    input: CreateOrderSettlementAdjustmentInput,
  ): Promise<OrderSettlementAdjustmentDto> {
    const order = await this.prisma.order.findUnique({
      where: { id: input.orderId },
      select: { id: true, amountTotal: true },
    });

    if (!order) {
      throw new NotFoundException(`Order not found: ${input.orderId}`);
    }

    const amount = this.roundMoney(this.toNumber(input.amount));
    if (!Number.isFinite(amount) || amount === 0) {
      throw new BadRequestException('Adjustment amount must be non-zero');
    }

    const reason = input.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Adjustment reason is required');
    }

    const id = randomUUID();
    const adjustmentType =
      input.adjustmentType ?? (amount > 0 ? 'EXTRA_PAYMENT' : 'REFUND');
    const requiresCustomerPayment =
      input.requiresCustomerPayment ?? amount > 0;
    const requestId = input.requestId?.trim() || null;
    if (requestId && requestId.length > 80) {
      throw new BadRequestException('Adjustment requestId is too long');
    }
    // 手机工作台弱网下容易重复点提交：用客户端 requestId 当 sourceId，
    // 命中 (orderId, sourceType, sourceId) 唯一索引时直接返回原记录。
    const sourceId = requestId ?? id;
    if (requestId) {
      const existing = await this.prisma.orderSettlementAdjustment.findFirst({
        where: { orderId: input.orderId, sourceType: 'MANUAL', sourceId },
      });
      if (existing) {
        return this.mapOrderSettlementAdjustment(existing);
      }
    }

    try {
      const adjustment = await this.prisma.orderSettlementAdjustment.create({
        data: {
          id,
          orderId: input.orderId,
          sourceType: 'MANUAL',
          sourceId,
          adjustmentType,
          amount,
          reason,
          status: 'PENDING',
          requiresCustomerPayment,
          visibleToCustomer: input.visibleToCustomer ?? true,
          createdBy: input.createdBy ?? 'admin',
          createdById: input.createdById ?? null,
          metadata: (input.metadata ?? null) as any,
        },
      });

      return this.mapOrderSettlementAdjustment(adjustment);
    } catch (error) {
      if (
        requestId &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.orderSettlementAdjustment.findFirst({
          where: { orderId: input.orderId, sourceType: 'MANUAL', sourceId },
        });
        if (existing) {
          return this.mapOrderSettlementAdjustment(existing);
        }
      }
      throw error;
    }
  }

  async updateOrderSettlementAdjustmentStatus(
    orderId: string,
    adjustmentId: string,
    status: 'PENDING' | 'SETTLED' | 'CANCELLED',
  ): Promise<OrderSettlementAdjustmentDto> {
    const existing = await this.prisma.orderSettlementAdjustment.findFirst({
      where: { id: adjustmentId, orderId },
    });

    if (!existing) {
      throw new NotFoundException(
        `Settlement adjustment not found: ${adjustmentId}`,
      );
    }

    const adjustment = await this.prisma.orderSettlementAdjustment.update({
      where: { id: adjustmentId },
      data: {
        status,
        settledAt: status === 'SETTLED' ? new Date() : null,
      },
    });

    return this.mapOrderSettlementAdjustment(adjustment);
  }

  private summarizeSettlementAdjustments(
    adjustments: any[],
    baseRevenue: number,
  ): OrderSettlementAdjustmentSummaryDto {
    const activeAdjustments = adjustments.filter(
      (adjustment) => adjustment.status !== 'CANCELLED',
    );
    const amountOf = (adjustment: any) =>
      this.roundMoney(this.toNumber(adjustment.amount));
    const sum = (predicate: (adjustment: any, amount: number) => boolean) =>
      this.roundMoney(
        activeAdjustments.reduce((total, adjustment) => {
          const amount = amountOf(adjustment);
          return predicate(adjustment, amount) ? total + Math.abs(amount) : total;
        }, 0),
      );
    const netAdjustmentAmount = this.roundMoney(
      activeAdjustments.reduce(
        (total, adjustment) => total + amountOf(adjustment),
        0,
      ),
    );

    return {
      totalIncreaseAmount: sum((_, amount) => amount > 0),
      totalDecreaseAmount: sum((_, amount) => amount < 0),
      pendingExtraPaymentAmount: sum(
        (adjustment, amount) => adjustment.status === 'PENDING' && amount > 0,
      ),
      pendingRefundAmount: sum(
        (adjustment, amount) => adjustment.status === 'PENDING' && amount < 0,
      ),
      settledExtraPaymentAmount: sum(
        (adjustment, amount) => adjustment.status === 'SETTLED' && amount > 0,
      ),
      settledRefundAmount: sum(
        (adjustment, amount) => adjustment.status === 'SETTLED' && amount < 0,
      ),
      netAdjustmentAmount,
      netRevenue: this.roundMoney(baseRevenue + netAdjustmentAmount),
    };
  }

  private mapOrderSettlementAdjustment(
    adjustment: any,
  ): OrderSettlementAdjustmentDto {
    return {
      id: adjustment.id,
      orderId: adjustment.orderId,
      sourceType: adjustment.sourceType,
      sourceId: adjustment.sourceId ?? null,
      adjustmentType: adjustment.adjustmentType,
      amount: this.roundMoney(this.toNumber(adjustment.amount)),
      reason: adjustment.reason,
      status: adjustment.status,
      requiresCustomerPayment: Boolean(adjustment.requiresCustomerPayment),
      visibleToCustomer: Boolean(adjustment.visibleToCustomer),
      createdBy: adjustment.createdBy,
      createdById: adjustment.createdById ?? null,
      metadata: adjustment.metadata ?? null,
      settledAt: adjustment.settledAt?.toISOString() ?? null,
      createdAt: adjustment.createdAt?.toISOString() ?? null,
      updatedAt: adjustment.updatedAt?.toISOString() ?? null,
    };
  }

  private extractEstimatedCost(snapshot: unknown): number {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      return 0;
    }

    const record = snapshot as Record<string, unknown>;
    const totalProductCost = this.toNumber(record.totalProductCost);
    if (totalProductCost > 0) {
      return this.roundMoney(totalProductCost);
    }

    return this.roundMoney(
      this.toNumber(record.costIngredients) +
        this.toNumber(record.costPackaging) +
        this.toNumber(record.costLabor) +
        this.toNumber(record.costOverhead),
    );
  }

  private toNumber(value: unknown): number {
    if (value === null || value === undefined) {
      return 0;
    }

    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private roundMoney(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  /**
   * Log order status transition to history
   * Phase 8.18: Order Status History & Audit Trail
   */
  private async logStatusTransition(
    order: Order,
    fromStatus: OrderStatus,
    toStatus: OrderStatus,
    actor: 'customer' | 'staff' | 'admin' | 'system',
    actorId?: string | null,
    metadata?: Record<string, any> | null,
  ): Promise<void> {
    // Phase 8.18: Log status transition to history
    // Repository should always be available when Prisma is enabled
    if (!this.statusHistoryRepository) {
      console.error(
        `[CRITICAL] OrderStatusHistoryRepository not injected! Cannot log transition for order ${order.id}: ${fromStatus} -> ${toStatus}`,
      );
      // Don't throw - allow operation to continue, but log the issue
      return;
    }

    try {
      await this.statusHistoryRepository.append(
        order.id,
        fromStatus,
        toStatus,
        actor,
        actorId,
        metadata,
      );
    } catch (error) {
      // Phase 8.18: Log errors at ERROR level and re-throw to prevent silent failures
      console.error(
        `[History] ERROR: Failed to log status transition for order ${order.id} (${fromStatus} -> ${toStatus}):`,
        error,
      );
      // Log full error details
      if (error instanceof Error) {
        console.error('[History] Error message:', error.message);
        if (error.stack) {
          console.error('[History] Error stack:', error.stack);
        }
      }
      // Re-throw to fail fast and prevent silent failures
      // This ensures E2E tests catch history insertion failures
      throw error;
    }
  }

  /**
   * Normalize packageCount: compute if missing, validate inputs
   * Business logic: packageCount = ceil(quantityG / packageSpecG) when not provided
   * @throws BadRequestException if packageSpecG is invalid or packageCount cannot be computed
   */
  private normalizePackageCount(
    quantityG: number,
    packageCount: number | undefined,
    packageSpecG: number | undefined,
  ): number {
    // If packageCount is provided, validate and return it
    if (packageCount !== undefined && packageCount !== null) {
      const normalized = Math.floor(packageCount);
      if (normalized < 1) {
        throw new BadRequestException(
          `packageCount must be >= 1, got: ${packageCount}`,
        );
      }
      return normalized;
    }

    // If packageCount is missing, compute from quantityG and packageSpecG
    if (!packageSpecG || packageSpecG <= 0) {
      throw new BadRequestException(
        `packageSpecG is required and must be > 0 when packageCount is not provided. Got: ${packageSpecG}`,
      );
    }

    const computed = Math.ceil(quantityG / packageSpecG);
    if (computed < 1) {
      throw new BadRequestException(
        `Computed packageCount must be >= 1. quantityG=${quantityG}, packageSpecG=${packageSpecG}, computed=${computed}`,
      );
    }

    return computed;
  }

  private getWechatRefundStatus(adjustments: any[]): OrderRefundStatusDto | null {
    const adjustment = adjustments.find(
      (item) => item.sourceType === 'WECHAT_REFUND' && item.status !== 'CANCELLED',
    );
    if (!adjustment) return null;

    const metadata = (adjustment.metadata ?? {}) as Record<string, any>;
    const status = String(
      metadata.refundStatus || metadata.wechatStatus || adjustment.status || 'PENDING',
    );
    const success = adjustment.status === 'SETTLED' || status === 'SUCCESS';

    return {
      exists: true,
      success,
      status,
      statusText: this.getRefundStatusText(status, success),
      amount: Math.abs(this.roundMoney(this.toNumber(adjustment.amount))),
      outRefundNo: adjustment.sourceId ?? metadata.outRefundNo ?? null,
      refundId: metadata.refundId ?? null,
      successTime: metadata.successTime ?? adjustment.settledAt?.toISOString() ?? null,
      createdAt: adjustment.createdAt?.toISOString() ?? null,
      updatedAt: adjustment.updatedAt?.toISOString() ?? null,
    };
  }

  private isRefundRecordInFlight(status?: string | null): boolean {
    const normalized = String(status || '').toUpperCase();
    return normalized === 'PENDING' || normalized === 'PROCESSING';
  }

  private isRefundRecordFailed(status?: string | null): boolean {
    const normalized = String(status || '').toUpperCase();
    return (
      normalized === 'FAILED' ||
      normalized === 'ABNORMAL' ||
      normalized === 'CLOSED' ||
      normalized === 'REFUND_ABNORMAL'
    );
  }

  private getWechatRefundStatusFromRecords(records: any[]): OrderRefundStatusDto | null {
    if (records.length === 0) return null;

    // 1) 优先展示处理中的退款（确保第二笔部分退款进行中时发货锁和状态正常生效）
    const inFlight = records.find((item) =>
      this.isRefundRecordInFlight(item.status),
    );
    if (inFlight) {
      const status = String(inFlight.status || 'PROCESSING');
      return {
        exists: true,
        success: false,
        status,
        statusText:
          inFlight.statusText || this.getRefundStatusText(status, false),
        amount: Math.abs(this.roundMoney(this.toNumber(inFlight.amount))),
        outRefundNo: inFlight.outRefundNo ?? null,
        refundId: inFlight.refundId ?? null,
        successTime: inFlight.successTime?.toISOString?.() ?? null,
        createdAt: inFlight.createdAt?.toISOString?.() ?? null,
        updatedAt: inFlight.updatedAt?.toISOString?.() ?? null,
      };
    }

    // 2) 若最新一笔（records 按 createdAt desc 排序，records[0] 为最新）处于失败/异常，
    //    直接暴露该失败记录，避免被第一笔已成功的部分退款掩盖而无法重试
    const latest = records[0];
    if (
      latest &&
      !latest.success &&
      this.isRefundRecordFailed(latest.status)
    ) {
      const status = String(latest.status || 'FAILED');
      return {
        exists: true,
        success: false,
        status,
        statusText:
          latest.statusText || this.getRefundStatusText(status, false),
        amount: Math.abs(this.roundMoney(this.toNumber(latest.amount))),
        outRefundNo: latest.outRefundNo ?? null,
        refundId: latest.refundId ?? null,
        successTime: latest.successTime?.toISOString?.() ?? null,
        createdAt: latest.createdAt?.toISOString?.() ?? null,
        updatedAt: latest.updatedAt?.toISOString?.() ?? null,
      };
    }

    // 3) 全部已成功或无异常：汇总所有已成功记录的累计退款总额
    const succeededRecords = records.filter(
      (item) => item.success === true || String(item.status) === 'SUCCESS',
    );
    if (succeededRecords.length > 0) {
      const latestSuccess = succeededRecords[0]!;
      const totalSucceeded = this.roundMoney(
        succeededRecords.reduce(
          (sum, item) => sum + Math.abs(this.toNumber(item.amount)),
          0,
        ),
      );
      return {
        exists: true,
        success: true,
        status: 'SUCCESS',
        statusText:
          latestSuccess.statusText ||
          this.getRefundStatusText('SUCCESS', true),
        amount: totalSucceeded,
        outRefundNo: latestSuccess.outRefundNo ?? null,
        refundId: latestSuccess.refundId ?? null,
        successTime: latestSuccess.successTime?.toISOString?.() ?? null,
        createdAt: latestSuccess.createdAt?.toISOString?.() ?? null,
        updatedAt: latestSuccess.updatedAt?.toISOString?.() ?? null,
      };
    }

    const status = String(latest.status || 'PENDING');
    const success = latest.success === true || status === 'SUCCESS';
    return {
      exists: true,
      success,
      status,
      statusText: latest.statusText || this.getRefundStatusText(status, success),
      amount: Math.abs(this.roundMoney(this.toNumber(latest.amount))),
      outRefundNo: latest.outRefundNo ?? null,
      refundId: latest.refundId ?? null,
      successTime: latest.successTime?.toISOString?.() ?? null,
      createdAt: latest.createdAt?.toISOString?.() ?? null,
      updatedAt: latest.updatedAt?.toISOString?.() ?? null,
    };
  }

  private mapOrderRefundRecord(record: any): OrderRefundRecordDto {
    return {
      id: record.id,
      orderId: record.orderId,
      outRefundNo: record.outRefundNo,
      refundId: record.refundId ?? null,
      amount: Math.abs(this.roundMoney(this.toNumber(record.amount))),
      totalAmount: this.roundMoney(this.toNumber(record.totalAmount)),
      reason: record.reason,
      source: record.source,
      status: record.status,
      statusText:
        record.statusText ||
        this.getRefundStatusText(record.status, record.success === true),
      success: record.success === true,
      operatorId: record.operatorId ?? null,
      operatorName:
        record.operator?.nickname || record.operatorNameSnapshot || null,
      operatorPhone: record.operator?.phone ?? null,
      operatorRole: record.operator?.role ?? null,
      adjustmentId: record.adjustmentId ?? null,
      ...(Array.isArray(record.orderItemIds)
        ? { orderItemIds: record.orderItemIds }
        : {}),
      errorMessage: record.errorMessage ?? null,
      requestedAt: record.requestedAt?.toISOString?.() ?? null,
      notifiedAt: record.notifiedAt?.toISOString?.() ?? null,
      successTime: record.successTime?.toISOString?.() ?? null,
      createdAt: record.createdAt?.toISOString?.() ?? null,
      updatedAt: record.updatedAt?.toISOString?.() ?? null,
    };
  }

  private getRefundStatusText(status: string, success: boolean): string {
    if (success) return '退款成功，钱款已原路退回';
    const statusMap: Record<string, string> = {
      PENDING: '退款处理中，等待微信确认',
      PROCESSING: '退款处理中，等待微信确认',
      ABNORMAL: '退款异常，请管理员到微信商户平台核查',
      CLOSED: '退款已关闭，请管理员核查',
      FAILED: '退款发起失败，未确认钱款退回',
    };
    return statusMap[status] || `退款状态：${status}`;
  }

  private async findStatusBeforeLatestAftersale(
    orderId: string,
  ): Promise<OrderStatus | null> {
    try {
      const history = await this.statusHistoryRepository.findByOrderId(orderId);
      for (let index = history.length - 1; index >= 0; index--) {
        const record = history[index];
        if (record.toStatus === OrderStatus.AFTERSALE) {
          return record.fromStatus;
        }
      }
    } catch (error) {
      console.error(
        `[History] ERROR: Failed to find original aftersale status for order ${orderId}:`,
        error,
      );
      throw error;
    }

    return null;
  }

  private normalizeOrderNote(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const text =
      typeof value === 'string' ? value.trim() : JSON.stringify(value).trim();
    return text ? text.slice(0, 200) : null;
  }


  /**
   * W3：客户自己用设计器做的食谱**不能买成品** —— 想做成品必须走定制流程。
   *
   * 判定方式与后台、小程序一致：**该食谱所在的系列由 CUSTOMER 角色创建**。
   * 这里是服务端兜底：即使有人绕过界面直接调下单 / 报价接口，也会被挡住。
   */
  private async assertRecipeOrderableAsFinishedFood(
    recipe: { seriesId?: string | null },
  ): Promise<void> {
    if (!recipe.seriesId) {
      return; // 无系列的独立 / 历史食谱不受限
    }

    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: recipe.seriesId },
      select: { createdBy: true },
    });
    if (!series?.createdBy) {
      return;
    }

    const creator = await this.prisma.user.findUnique({
      where: { id: series.createdBy },
      select: { role: true },
    });
    if (creator?.role === 'CUSTOMER') {
      throw new BadRequestException(
        '这条食谱是你自己设计的，可以先做 DIY 制作单；想要成品鲜食，请走定制流程。',
      );
    }
  }

  private resolveOrderItemPackageInput(
    itemDto: CreateOrderItemDto,
  ): ResolvedOrderItemPackageInput {
    if (itemDto.packagePlan !== undefined && itemDto.packagePlan !== null) {
      const packagePlan = normalizePackagePlan(itemDto.packagePlan);
      const summary = summarizePackagePlan(packagePlan);

      if (
        itemDto.quantityG !== undefined &&
        itemDto.quantityG !== null &&
        itemDto.quantityG !== summary.totalQuantityG
      ) {
        throw new BadRequestException(
          `packagePlan does not match quantityG: expected ${summary.totalQuantityG}, got ${itemDto.quantityG}`,
        );
      }

      if (
        itemDto.packageCount !== undefined &&
        itemDto.packageCount !== null &&
        itemDto.packageCount !== summary.totalPackageCount
      ) {
        throw new BadRequestException(
          `packagePlan does not match packageCount: expected ${summary.totalPackageCount}, got ${itemDto.packageCount}`,
        );
      }

      if (
        itemDto.packageSpecG !== undefined &&
        itemDto.packageSpecG !== null &&
        itemDto.packageSpecG !== summary.primaryPackageSpecG
      ) {
        throw new BadRequestException(
          `packagePlan does not match packageSpecG: expected ${summary.primaryPackageSpecG}, got ${itemDto.packageSpecG}`,
        );
      }

      return {
        quantityG: summary.totalQuantityG,
        packageCount: summary.totalPackageCount,
        packageSpecG: summary.primaryPackageSpecG,
        packagePlan,
        hasExplicitPackagePlan: true,
      };
    }

    if (itemDto.quantityG === undefined || itemDto.quantityG === null) {
      throw new BadRequestException(
        'quantityG is required when packagePlan is not provided',
      );
    }

    if (itemDto.packageSpecG === undefined || itemDto.packageSpecG === null) {
      throw new BadRequestException(
        'packageSpecG is required when packagePlan is not provided',
      );
    }

    const packageCount = this.normalizePackageCount(
      itemDto.quantityG,
      itemDto.packageCount,
      itemDto.packageSpecG,
    );

    return {
      quantityG: itemDto.quantityG,
      packageCount,
      packageSpecG: itemDto.packageSpecG,
      packagePlan:
        itemDto.quantityG === itemDto.packageSpecG * packageCount
          ? normalizePackagePlan([
              {
                packageSpecG: itemDto.packageSpecG,
                packageCount,
              },
            ])
          : undefined,
      hasExplicitPackagePlan: false,
    };
  }

  /**
   * Create order draft
   * Creates order in INIT status with recipe snapshots and calculated pricing
   * Phase 5: Integrates ingredient costing and pricing calculation
   * Supports creating from cart items (when cartItemIds is provided)
   */
  async createOrderDraft(dto: CreateOrderDraftDto): Promise<Order> {
    const orderId = randomUUID();
    // 同一次下单只取一个“现在”，避免校验和默认值跨过 6 点边界后互相矛盾
    const now = new Date();
    const actorRole = dto.actorRole ?? 'customer';

    if (dto.isSelfUse && dto.type !== OrderType.FRESH_FOOD) {
      throw new BadRequestException('仅成品鲜食支持创建内部自用单');
    }

    // 试吃装是现货，没有制作日期；带日期一律拒绝，避免用它绕过顾客 6 点规则
    if (dto.type === OrderType.TASTING_PACK && dto.targetProductionDate) {
      throw new BadRequestException('试吃装是现货，不能指定制作日期');
    }

    // 只要带了制作日期，不分订单类型先统一校验（试吃装已在上面拒绝）
    let draft: CreateOrderDraftDto = dto;
    if (dto.targetProductionDate) {
      draft = {
        ...dto,
        targetProductionDate: resolveDraftProductionDate(
          dto.targetProductionDate,
          actorRole,
          now,
        ),
      };
    }

    // 顾客自己走 items 老路径却没带日期时，补上默认的最早可预约日；
    // 客服代客下单允许“不指定”，保持 null。
    if (
      draft.type === OrderType.FRESH_FOOD &&
      !draft.targetProductionDate &&
      actorRole === 'customer'
    ) {
      draft = {
        ...draft,
        targetProductionDate: resolveDraftProductionDate(
          TimezoneUtil.calculateProductionDate(now),
          actorRole,
          now,
        ),
      };
    }

    // ✅ Priority 1: 如果提供 snapshotId，从快照创建（立即购买）
    if (draft.snapshotId) {
      const snapshot = await this.pricingSnapshotRepository.findById(
        draft.snapshotId,
      );
      const snapshotKind = (snapshot?.requestParams as any)?.kind;

      // 试吃装是现货：下单只扣成品库存，不采购、不排产、不生产，
      // 与鲜食订单是两条完全不同的履约路径，因此在这里分流而不是塞进同一个方法
      if (snapshotKind === TASTING_PACK_SNAPSHOT_KIND) {
        if (draft.type !== OrderType.TASTING_PACK) {
          throw new BadRequestException('试吃装价格快照只能用于试吃装订单');
        }
        return this.createTastingPackOrderFromSnapshot(
          draft,
          draft.snapshotId,
          orderId,
        );
      }

      if (snapshotKind === MULTI_FRESH_FOOD_SNAPSHOT_KIND) {
        if (draft.type !== OrderType.FRESH_FOOD) {
          throw new BadRequestException('多食谱合并报价快照仅支持鲜食订单');
        }
        return this.createMultiRecipeOrderFromSnapshot(
          draft,
          draft.snapshotId,
          orderId,
          now,
        );
      }

      // 类型与快照必须一致，否则会造出“试吃装类型 + 鲜食日期”的脏单
      if (draft.type === OrderType.TASTING_PACK) {
        throw new BadRequestException('试吃装订单必须使用试吃装价格快照');
      }

      return this.createOrderFromSnapshot(
        draft,
        draft.snapshotId,
        orderId,
        now,
      );
    }

    // 试吃装只能走试吃装快照，不能从 items/购物车造出来
    if (draft.type === OrderType.TASTING_PACK) {
      throw new BadRequestException('试吃装订单必须使用试吃装价格快照');
    }

    // Priority 2: 如果提供 cartItemIds，从购物车创建
    if (draft.cartItemIds && draft.cartItemIds.length > 0) {
      return this.createOrderFromCart(draft, orderId);
    }

    // Priority 3: 从items参数创建（DEPRECATED - 仅用于向后兼容）
    return this.createOrderFromItems(draft, orderId);
  }

  /**
   * Create order from pricing snapshot (IMMEDIATE BUY - security enhancement)
   * Phase: Price tampering prevention
   */
  private async createOrderFromSnapshot(
    dto: CreateOrderDraftDto,
    snapshotId: string,
    orderId: string,
    now: Date,
  ): Promise<Order> {
    console.log('[CreateOrderFromSnapshot] Loading snapshot:', snapshotId);

    // 1. 验证快照
    const snapshot = await this.pricingSnapshotRepository.findById(snapshotId);

    if (!snapshot) {
      throw new NotFoundException('Pricing snapshot not found or expired');
    }

    if (!snapshot.belongsToCustomer(dto.customerId)) {
      throw new BadRequestException(
        'Pricing snapshot does not belong to this customer',
      );
    }

    if (!snapshot.canBeUsed()) {
      if (snapshot.used) {
        throw new BadRequestException('Pricing snapshot already used');
      }
      if (snapshot.isExpired()) {
        throw new BadRequestException('Pricing snapshot has expired');
      }
    }

    // 2. 处理制作日期
    // 用同一个“现在”再校验一次（防御性）：即使有人绕过 createOrderDraft
    // 直接走到这里，也不会把今天/过去/超 90 天的日期落库。
    const productionDate = resolveDraftProductionDate(
      dto.targetProductionDate ?? TimezoneUtil.calculateProductionDate(now),
      dto.actorRole ?? 'customer',
      now,
    )!;

    console.log(
      '[CreateOrderFromSnapshot] Production date validated:',
      productionDate.toISOString(),
    );

    // 3. 从快照获取数据
    const { requestParams, pricingResult } = snapshot;
    if (
      pricingResult?.parcelLimitExceeded === true ||
      Number(pricingResult?.parcelCount ?? 0) > MAX_FRESH_FOOD_PARCELS_PER_ORDER
    ) {
      throw new BadRequestException(
        `单笔订单最多支持 ${MAX_FRESH_FOOD_PARCELS_PER_ORDER} 个冷链包裹，请调小周期或拆分为两笔订单下单`,
      );
    }
    const itemParams = requestParams.items[0]; // MVP: 只支持单商品
    const isSelfUse = dto.isSelfUse === true;

    // ✅ 修复：从快照的requestParams中获取addressId（如果快照中有）；内部自用单免收货地址
    const addressId = isSelfUse
      ? undefined
      : requestParams.addressId || dto.addressId;

    console.log(
      '[CreateOrderFromSnapshot] Request params:',
      JSON.stringify(requestParams, null, 2),
    );
    console.log('[CreateOrderFromSnapshot] Using pricing from snapshot:', {
      amountProduct: pricingResult.amountProduct,
      amountShipping: pricingResult.amountShipping,
      amountTotal: pricingResult.amountTotal,
    });

    // 4. 加载必要的数据（recipe, dog, address）
    const recipe = await this.recipeRepository.findById(itemParams.recipeId);
    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${itemParams.recipeId}`);
    }
    await this.assertRecipeOrderableAsFinishedFood(recipe);

    console.log(
      '[CreateOrderFromSnapshot] Loading dog with ID:',
      requestParams.dogId,
    );
    const dog = await this.dogRepository.findById(requestParams.dogId);
    if (!dog) {
      throw new NotFoundException(`Dog not found: ${requestParams.dogId}`);
    }
    console.log('[CreateOrderFromSnapshot] Dog loaded:', dog.name);

    // 5. 验证狗狗所有权（确保狗狗属于当前用户）
    if (dog.ownerId !== dto.customerId) {
      throw new BadRequestException('Dog does not belong to this customer');
    }

    // 6. 验证地址（如果提供了addressId）
    if (addressId) {
      const address = await this.addressRepository.findById(addressId);
      if (!address) {
        throw new NotFoundException('Address not found');
      }
      // 验证地址所有权
      if (address.userId !== dto.customerId) {
        throw new BadRequestException(
          'Address does not belong to this customer',
        );
      }
      console.log(
        '[CreateOrderFromSnapshot] Address validated:',
        address.recipientName,
      );
    }

    // 7. 创建 RecipeSnapshot
    const recipeItems = recipe.items || [];
    const ingredientMap = await this.resolveOrderRecipeIngredientMap({
      recipeItems,
      useSupplementProcurementAlternatives: false,
      pricedIngredientIdsByRecipeItemId:
        this.getPricedIngredientIdsByRecipeItemId(pricingResult),
    });

    const prepMethodMap = await this.loadPreparationMethodNameMap(
      recipeItems.map((item) => item.preparationMethod),
    );
    // 快照构建抽到共享模块：订单生产与试吃装备货必须产出**同一种形状**，
    // 否则车间录入实际用量时会因为字段对不上而在现场报错
    const recipeSnapshot: RecipeSnapshot = buildProductionRecipeSnapshot({
      recipe,
      ingredientMap,
      prepMethodMap,
    });

    // 8. 优先使用快照中的 dailyIntakeG，避免用户改档案后订单明细漂移。
    // ⚠️ 必须把 breed 传进去（2026-10-01 修复）。
    //
    // dog.service 那几处一直有传 breed，只有下单这条链路漏了。
    //
    // 影响面（核实过，比"算错能量"要窄）：
    //   · 成年犬：**不受影响** —— 能量公式不读体型类别
    //   · 幼犬：生长曲线要用"预期成年体重"，这个值优先取犬种的
    //     averageAdultWeightKg，取不到才按体型档兜底。漏传 breed 时
    //     两个都没有，于是按中型档的代表体重算，幼犬的系数就偏了。
    const dogCalcResult = calculateDogEnergy(
      dog,
      recipe.energyDensityKcalPerKg,
      await this.loadDogBreed(dog.breedId),
    );
    // 计划生效时按计划能量换算（阶段 D3）
    const finalKcal = await this.resolvePlanAwareFinalKcal(
      dog.id,
      dogCalcResult,
      dog,
    );
    const dailyIntakeG =
      itemParams.dailyIntakeG ??
      calculateDailyIntakeG(finalKcal, recipe.energyDensityKcalPerKg);

    // 9. 创建 OrderItem
    console.log(
      '[CreateOrderFromSnapshot] Creating OrderItem with dogId:',
      requestParams.dogId,
    );

    // Extract vacuum bag spec from pricing result
    const vacuumBagSpec =
      pricingResult.pricingBreakdown?.packagingDetails?.perPackConsumables
        ?.vacuumBagSpec || null;

    const orderItem = new OrderItem(
      randomUUID(),
      orderId,
      requestParams.dogId,
      recipeSnapshot,
      itemParams.quantityG,
      itemParams.packageCount,
      itemParams.packageSpecG,
      // 顾客备注优先取结算页提交的那条（价格快照生成得早，里面不会有备注），
      // 再退回快照里的 customRequirements（兼容老数据与其它入口）
      this.normalizeOrderNote(dto.customerNote ?? itemParams.customRequirements),
      dailyIntakeG,
      vacuumBagSpec, // vacuum bag specification
      null,
      null,
      itemParams.packagePlan ?? null,
      itemParams.cookingMethod ?? null,
    );
    console.log(
      '[CreateOrderFromSnapshot] OrderItem created, dogId:',
      orderItem.dogId,
    );

    // 10. 创建 PricingBreakdownSnapshot
    const breakdown = pricingResult.pricingBreakdown || {};
    const snapshotDiscountRate = Number(
      pricingResult.discountRate ?? breakdown.discountRate ?? 1.0,
    );
    const snapshotOriginalProduct = Number(
      pricingResult.originalAmountProduct ??
        breakdown.originalProductPrice ??
        breakdown.productPrice ??
        pricingResult.amountProduct,
    );
    const snapshotOriginalTotal = Number(
      pricingResult.originalAmountTotal ??
        this.roundMoney(snapshotOriginalProduct + pricingResult.amountShipping),
    );
    const snapshotDiscountAmount = Number(
      pricingResult.discountAmount ??
        breakdown.discountAmount ??
        Math.max(0, this.roundMoney(snapshotOriginalTotal - pricingResult.amountTotal)),
    );
    const singleItemPricingDetail: OrderItemPricingSnapshot = {
      orderItemId: orderItem.id,
      recipeId: (recipe as any).recipeId ?? recipe.id,
      recipeName: recipe.name,
      quantityG: orderItem.quantityG,
      packageCount: orderItem.packageCount,
      packageSpecG: orderItem.packageSpecG,
      baseProductPrice: snapshotOriginalProduct,
      shippingShare: this.roundMoney(
        Math.max(0, snapshotOriginalTotal - snapshotOriginalProduct),
      ),
      itemOriginalTotal: snapshotOriginalTotal,
      discountRate: snapshotDiscountRate,
      discountTag: formatCycleDiscountTag(snapshotDiscountRate),
      discountAmount: snapshotDiscountAmount,
      itemDisplayTotal: this.roundMoney(pricingResult.amountTotal),
    };
    const pricingBreakdownSnapshot = new PricingBreakdownSnapshot(
      breakdown.costIngredients,
      breakdown.costPackaging,
      breakdown.costLabor,
      breakdown.costOverhead,
      breakdown.totalProductCost,
      breakdown.productPrice,
      pricingResult.amountShipping,
      pricingResult.amountTotal,
      null, // shippingTemplateId
      'targetMargin_40%', // marginStrategyName (简化)
      new Date(),
      null, // ingredientPriceVersionHash
      breakdown.ingredientDetails, // 保存原料详情，用于采购清单
      snapshotOriginalProduct,
      snapshotDiscountRate,
      snapshotDiscountAmount,
      snapshotOriginalTotal,
      [singleItemPricingDetail],
    );

    // 11. 创建订单（使用快照价格，不重新计算；自用单直接 0 元 PAID 免发货并保留成本快照）
    const order = new Order(
      orderId,
      dto.customerId,
      isSelfUse ? OrderStatus.PAID : OrderStatus.INIT,
      dto.type,
      now,
      productionDate, // ✅ 使用处理后的制作日期
      productionDate, // ✅ 原始制作日期（首次创建时与当前日期相同）
      isSelfUse ? 0 : pricingResult.amountProduct, // ✅ 使用快照价格（自用单为 0）
      isSelfUse ? 0 : pricingResult.amountShipping, // ✅ 使用快照运费（自用单为 0）
      isSelfUse ? 0 : pricingResult.amountTotal, // ✅ 使用快照总价（自用单为 0）
      [orderItem],
      undefined, // totalAmount (computed by constructor)
      pricingBreakdownSnapshot,
      requestParams.dogId, // ✅ 修复：dogId 和 addressId 位置交换
      addressId, // ✅ 修复：使用从快照中获取的addressId
    );
    if (isSelfUse) {
      this.applySelfUseOrderFields(order, now);
    }

    // 12. 保存订单
    await this.orderRepository.save(order);

    // 13. 标记快照已使用
    await this.pricingSnapshotRepository.markAsUsed(snapshotId);
    console.log(
      '[CreateOrderFromSnapshot] Snapshot marked as used:',
      snapshotId,
    );

    // 14. 记录状态转换与审计
    if (isSelfUse) {
      await this.recordSelfUseOrderAudit(
        order,
        dto.customerId,
        Number(pricingResult.amountTotal ?? 0),
        { source: 'self_use_checkout', snapshotId },
      );
    } else {
      await this.logStatusTransition(
        order,
        OrderStatus.INIT,
        OrderStatus.INIT,
        'customer',
        dto.customerId,
        { source: 'snapshot', snapshotId },
      );
    }

    return order;
  }

  /**
   * 从价格快照创建**试吃装（现货）**订单
   *
   * 与鲜食订单的区别：
   *   1. 不绑定狗狗、不选制作日期 —— 现货不排产
   *   2. 下单**先占成品库存**，占不到就不让下单（不超卖由数据库条件更新保证）
   *   3. 订单创建失败要把库存还回去，避免出现货被占了但订单不存在
   *   4. 订单类型是 TASTING_PACK —— 采购与排产会显式排除它
   */
  /**
   * 构造运费预览入参：
   * - 1 个泡沫箱时仅传 totalWeightG（与单箱历史调用及单测完全一致）；
   * - 2 个及以上泡沫箱时传入逐箱包裹毛重 parcelWeightsG，每箱计 1 次首重 + 本箱续重。
   */
  private buildShippingPreviewInput(
    totalWeightG: number,
    parcelWeightsG?: number[] | null,
    options?: {
      region?: AddressRegion;
      shippingTemplateId?: string | null;
    },
  ) {
    return {
      ...(options?.region ? { region: options.region } : {}),
      totalWeightG,
      ...(Array.isArray(parcelWeightsG) && parcelWeightsG.length > 1
        ? { parcelWeightsG }
        : {}),
      shippingTemplateId: options?.shippingTemplateId ?? null,
    };
  }

  /**
   * 多食谱合并预定鲜食报价（含 15 分钟防篡改价格快照）。
   * - 按狗狗每日所需热量与各食谱能量密度，逐道独立校验 15天/30天周期折扣（支持撤回控重计划 useBaselineEnergy）；
   * - 按实际泡沫箱个数逐箱计算首重与续重（单品与多食谱统一口径），单笔最多 6 箱；
   * - 每道食谱独立满 minOrderWeightG（默认 1000g）且无下架菜品、未超 6 箱时生成有效下单快照；
   * - 存在下架食谱时不整单抛 404，返回 unavailableItems 供购物车温和清理。
   */
  async quoteMultiRecipeOrder(
    customerId: string,
    dto: MultiRecipeQuoteInput,
    userRole?: string,
  ): Promise<{
    snapshotId: string | null;
    minOrderMet: boolean;
    minOrderWeightG: number;
    totalNetFoodWeightG: number;
    parcelCount: number;
    maxParcelCount: number;
    parcelLimitExceeded: boolean;
    originalAmountProduct: number;
    originalAmountShipping: number;
    originalAmountTotal: number;
    amountProduct: number;
    amountShipping: number;
    amountTotal: number;
    totalDiscountAmount: number;
    unavailableItems: Array<{
      recipeId: string;
      recipeName: string | null;
      reason: string;
    }>;
    items: Array<{
      recipeId: string;
      recipeName: string;
      coverImageUrl: string | null;
      quantityG: number;
      packageCount: number;
      packageSpecG: number;
      packagePlan: OrderPackagePlanItem[];
      dailyIntakeG: number;
      minOrderMet: boolean;
      shortfallG: number;
      itemOriginalTotal: number;
      discountRate: number;
      discountTag: string;
      discountAmount: number;
      itemDisplayTotal: number;
      itemSubtotal: number;
    }>;
  }> {
    if (!dto.dogId) {
      throw new BadRequestException('请先选择狗狗');
    }
    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('至少需要选择 1 道食谱');
    }
    if (dto.items.length > 12) {
      throw new BadRequestException('单次合并预定最多选择 12 道食谱');
    }

    const dog = await this.dogRepository.findById(dto.dogId);
    if (!dog) {
      throw new NotFoundException('狗狗档案不存在');
    }
    if (dog.ownerId !== customerId) {
      throw new BadRequestException('无权使用该狗狗档案');
    }

    const globalConfig = await this.globalConfigService.getGlobalConfig();
    const minOrderWeightG = Number(globalConfig.minOrderWeightG || 1000);
    const maxParcelCount = MAX_FRESH_FOOD_PARCELS_PER_ORDER;

    const loadedRecipes: Array<{
      input: MultiRecipeQuoteItemInput;
      normalizedQuantityG: number;
      normalizedPackageCount: number;
      normalizedPackageSpecG: number;
      normalizedPackagePlan: OrderPackagePlanItem[];
      recipe: any;
      dailyIntakeG: number;
      pricingRecipe: any;
      recipeSnapshot: Record<string, any>;
      discountRate: number;
      discountTag: string;
    }> = [];
    const unavailableItems: Array<{
      recipeId: string;
      recipeName: string | null;
      reason: string;
    }> = [];

    for (const itemInput of dto.items) {
      const resolved = await this.resolveOrderableRecipeForMultiQuote(
        itemInput.recipeId,
        customerId,
        userRole,
      );
      if (!resolved.ok) {
        unavailableItems.push({
          recipeId: itemInput.recipeId,
          recipeName: resolved.unavailableName,
          reason: resolved.unavailableReason,
        });
        continue;
      }
      const recipe = resolved.recipe;

      const explicitPlan =
        Array.isArray(itemInput.packagePlan) && itemInput.packagePlan.length > 0
          ? normalizePackagePlan(itemInput.packagePlan)
          : null;
      const planSummary = explicitPlan
        ? summarizePackagePlan(explicitPlan)
        : null;
      const normalizedQuantityG = planSummary
        ? planSummary.totalQuantityG
        : Math.round(Number(itemInput.quantityG));
      const normalizedPackageCount = planSummary
        ? planSummary.totalPackageCount
        : Math.round(Number(itemInput.packageCount));
      const normalizedPackageSpecG = planSummary
        ? planSummary.primaryPackageSpecG
        : Math.round(Number(itemInput.packageSpecG));
      const normalizedPackagePlan: OrderPackagePlanItem[] = explicitPlan ?? [
        {
          packageSpecG: normalizedPackageSpecG,
          packageCount: normalizedPackageCount,
        },
      ];

      const ingredientMap = await this.resolveOrderRecipeIngredientMap({
        recipeItems: (recipe.items ?? []) as any,
        useSupplementProcurementAlternatives: false,
      });
      for (const ri of recipe.items ?? []) {
        if (!ingredientMap.get(ri.ingredientId)) {
          throw new NotFoundException(
            `食谱「${recipe.name}」包含未找到的原料 ${ri.ingredientId}`,
          );
        }
      }
      const prepMethodMap = this.prisma
        ? await this.loadPreparationMethodNameMap(
            (recipe.items ?? []).map((ri: any) => ri.preparationMethod),
          )
        : new Map<string, string>();

      const useBaselineEnergy =
        itemInput.useBaselineEnergy ?? dto.useBaselineEnergy ?? false;

      const expectedDailyIntakeG =
        await this.resolveExpectedDailyIntakeForPricing(
          {
            customerId,
            dogId: dto.dogId,
            useBaselineEnergy,
            repurchaseOrderId: dto.repurchaseOrderId,
            items: [
              {
                recipeId: itemInput.recipeId,
                quantityG: normalizedQuantityG,
                packageCount: normalizedPackageCount,
                packageSpecG: normalizedPackageSpecG,
              },
            ],
          } as any,
          dog,
          recipe,
        );
      const fallbackDailyG = Math.max(
        30,
        Math.round(
          normalizedQuantityG / Math.max(1, Number(itemInput.cycleDays) || 7),
        ),
      );
      const effectiveDailyIntakeG =
        expectedDailyIntakeG && expectedDailyIntakeG > 0
          ? expectedDailyIntakeG
          : fallbackDailyG;

      const discountRes = resolveOrderCycleDiscount({
        cycleDays: itemInput.cycleDays ?? null,
        quantityG: normalizedQuantityG,
        packageCount: normalizedPackageCount,
        packageSpecG: normalizedPackageSpecG,
        packagePlan: normalizedPackagePlan,
        expectedMealsPerDay: dog.mealsPerDay || 2,
        expectedDailyIntakeG: effectiveDailyIntakeG,
        minOrderWeightG,
        globalConfig,
      });

      const pricingItems = (recipe.items ?? []).map((ri: any) => ({
        id: ri.id,
        ingredientId: ri.ingredientId,
        ingredient: ingredientMap.get(ri.ingredientId),
        preparationMethod:
          resolvePreparationMethodText(ri.preparationMethod, prepMethodMap, {
            preserveUnresolvedLegacy: false,
          }) ?? null,
        ratioPercent: ri.ratioPercent ?? null,
        exampleWeight: ri.exampleWeight ?? null,
        nutrientTargetKey: ri.nutrientTargetKey ?? null,
        nutrientTargetValue: ri.nutrientTargetValue ?? null,
        supplementTargets: ri.supplementTargets ?? null,
      }));

      const productionSnapshot = buildProductionRecipeSnapshot({
        recipe,
        ingredientMap,
        prepMethodMap,
      });

      loadedRecipes.push({
        input: itemInput,
        normalizedQuantityG,
        normalizedPackageCount,
        normalizedPackageSpecG,
        normalizedPackagePlan,
        recipe,
        dailyIntakeG: effectiveDailyIntakeG,
        pricingRecipe: {
          id: recipe.recipeId ?? recipe.id,
          name: recipe.name,
          productionLossRate: recipe.productionLossRate ?? 1.05,
          batchLaborHours: recipe.batchLaborHours ?? 2.0,
          items: pricingItems,
        },
        recipeSnapshot: {
          ...productionSnapshot,
          recipeId: (recipe as any).recipeId ?? recipe.id,
          coverImageUrl: recipe.coverImageUrl ?? null,
          cookingMethod: recipe.cookingMethod ?? null,
        },
        discountRate: discountRes.discountRate,
        discountTag: discountRes.discountTag,
      });
    }

    if (loadedRecipes.length === 0) {
      return {
        snapshotId: null,
        minOrderMet: false,
        minOrderWeightG,
        totalNetFoodWeightG: 0,
        parcelCount: 0,
        maxParcelCount,
        parcelLimitExceeded: false,
        originalAmountProduct: 0,
        originalAmountShipping: 0,
        originalAmountTotal: 0,
        amountProduct: 0,
        amountShipping: 0,
        amountTotal: 0,
        totalDiscountAmount: 0,
        unavailableItems,
        items: [],
      };
    }

    const pricing =
      await this.pricingService.calculateMultiRecipeFreshFoodPrice({
        items: loadedRecipes.map((entry) => ({
          recipe: entry.pricingRecipe,
          quantityG: entry.normalizedQuantityG,
          packageCount: entry.normalizedPackageCount,
          packageSpecG: entry.normalizedPackageSpecG,
          packagePlan: entry.normalizedPackagePlan,
          discountRate: entry.discountRate,
          discountTag: entry.discountTag,
        })),
        globalConfig,
        calculateShippingFee: async (
          totalWeightWithPackagingG,
          parcelWeightsG,
        ) => {
          const shippingRes =
            await this.shippingService.calculateShippingFeePreview(
              this.buildShippingPreviewInput(
                totalWeightWithPackagingG,
                parcelWeightsG,
                {
                  shippingTemplateId:
                    globalConfig.defaultShippingTemplateId ?? null,
                },
              ),
            );
          return shippingRes.amountShipping;
        },
      });

    const recipeSnapshots: Record<string, any> = {};
    for (const entry of loadedRecipes) {
      recipeSnapshots[entry.input.recipeId] = entry.recipeSnapshot;
    }

    const canCreateSnapshot =
      pricing.minOrderMet &&
      !pricing.parcelLimitExceeded &&
      unavailableItems.length === 0;

    let snapshotId: string | null = null;
    if (canCreateSnapshot) {
      const snapshot = await this.pricingSnapshotRepository.create({
        customerId,
        requestParams: {
          kind: MULTI_FRESH_FOOD_SNAPSHOT_KIND,
          dogId: dto.dogId,
          addressId: dto.addressId ?? null,
          minOrderMet: true,
          minOrderWeightG,
          parcelCount: pricing.parcelCount,
          parcelLimitExceeded: false,
          items: loadedRecipes.map((entry) => ({
            recipeId: entry.input.recipeId,
            cycleDays: entry.input.cycleDays ?? null,
            quantityG: entry.normalizedQuantityG,
            packageCount: entry.normalizedPackageCount,
            packageSpecG: entry.normalizedPackageSpecG,
            dailyIntakeG: entry.dailyIntakeG,
            packagePlan: entry.normalizedPackagePlan,
          })),
        },
        pricingResult: {
          originalAmountProduct: pricing.originalAmountProduct,
          originalAmountShipping: pricing.originalAmountShipping,
          originalAmountTotal: pricing.originalAmountTotal,
          amountProduct: pricing.amountProduct,
          amountShipping: pricing.amountShipping,
          amountTotal: pricing.amountTotal,
          totalDiscountAmount: pricing.totalDiscountAmount,
          parcelCount: pricing.parcelCount,
          costBreakdown: {
            costIngredients: pricing.costIngredients,
            costPackaging: pricing.costPackaging,
            costLabor: pricing.costLabor,
            costOverhead: pricing.costOverhead,
            totalProductCost: pricing.totalProductCost,
            ingredientDetails: pricing.ingredientDetails,
            packagingDetails: pricing.packagingDetails,
          },
          recipeSnapshots,
          items: pricing.items,
        },
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      });
      snapshotId = snapshot.id;
    }

    return {
      snapshotId,
      minOrderMet: pricing.minOrderMet,
      minOrderWeightG: pricing.minOrderWeightG,
      totalNetFoodWeightG: pricing.totalNetFoodWeightG,
      parcelCount: pricing.parcelCount,
      maxParcelCount: pricing.maxParcelCount,
      parcelLimitExceeded: pricing.parcelLimitExceeded,
      originalAmountProduct: pricing.originalAmountProduct,
      originalAmountShipping: pricing.originalAmountShipping,
      originalAmountTotal: pricing.originalAmountTotal,
      amountProduct: pricing.amountProduct,
      amountShipping: pricing.amountShipping,
      amountTotal: pricing.amountTotal,
      totalDiscountAmount: pricing.totalDiscountAmount,
      unavailableItems,
      items: pricing.items.map((item, idx) => ({
        recipeId: loadedRecipes[idx]?.input.recipeId ?? item.recipeId,
        recipeName: item.recipeName,
        coverImageUrl: loadedRecipes[idx]?.recipe?.coverImageUrl ?? null,
        quantityG: item.quantityG,
        packageCount: item.packageCount,
        packageSpecG: item.packageSpecG,
        packagePlan: loadedRecipes[idx]?.normalizedPackagePlan ?? [
          {
            packageSpecG: item.packageSpecG,
            packageCount: item.packageCount,
          },
        ],
        dailyIntakeG: loadedRecipes[idx]?.dailyIntakeG ?? 0,
        minOrderMet: item.minOrderMet,
        shortfallG: item.shortfallG,
        itemOriginalTotal: item.itemOriginalTotal,
        discountRate: item.discountRate,
        discountTag: item.discountTag,
        discountAmount: item.discountAmount,
        itemDisplayTotal: item.itemDisplayTotal,
        itemSubtotal: item.itemDisplayTotal,
      })),
    };
  }

  /**
   * 解析鲜食购物车单道食谱的准入与可用版本：
   * - 公开橱窗食谱：取最新 PUBLIC 非定制版本；
   * - 私密定制食谱（PRIVATE_CUSTOM）：仅允许归属顾客或管理员/员工购买，
   *   并排除顾客自己 DIY 设计的食谱；无权访问时不泄露食谱名称。
   */
  private async resolveOrderableRecipeForMultiQuote(
    rawRecipeId: string,
    customerId: string,
    userRole?: string,
  ): Promise<
    | { ok: true; recipe: any }
    | { ok: false; unavailableName: string | null; unavailableReason: string }
  > {
    const recipeId = resolveMergedRecipeId(rawRecipeId);

    // 1. 公开橱窗食谱（最新已公开版本，非定制食谱）
    const publicRecipe =
      await (this.recipeRepository as any).findLatestPublicById?.(recipeId);
    if (publicRecipe && !(publicRecipe as any).isCustomRecipe) {
      return { ok: true, recipe: publicRecipe };
    }

    // 2. 私密定制食谱（PRIVATE_CUSTOM）：仅允许归属顾客或管理员/员工合箱购买，
    //    且排除顾客自己 DIY 设计的食谱（与单道预定成品鲜食口径保持一致）
    let privateCandidate: any = null;
    if (
      typeof this.prisma?.recipe?.findFirst === 'function' &&
      typeof this.recipeRepository?.findByIdAndVersion === 'function'
    ) {
      try {
        const latestPrivate = await this.prisma.recipe.findFirst({
          where: {
            recipeId,
            status: RecipeStatus.PRIVATE_CUSTOM,
          },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        if (latestPrivate) {
          privateCandidate = await this.recipeRepository.findByIdAndVersion(
            recipeId,
            latestPrivate.version,
          );
        }
      } catch {
        privateCandidate = null;
      }
    }

    if (!privateCandidate) {
      let latestAny: any = null;
      try {
        latestAny = await this.recipeRepository.findById?.(recipeId);
      } catch {
        latestAny = null;
      }
      if (latestAny?.status === RecipeStatus.PRIVATE_CUSTOM) {
        privateCandidate = latestAny;
      } else {
        return {
          ok: false,
          unavailableName: latestAny?.name ?? null,
          unavailableReason: '食谱已下架或暂不可售',
        };
      }
    }

    const isOwner = Boolean(
      privateCandidate.customerOwnerId &&
        privateCandidate.customerOwnerId === customerId,
    );
    let effectiveRole = userRole;
    if (
      !isOwner &&
      !effectiveRole &&
      typeof this.prisma?.user?.findUnique === 'function'
    ) {
      const actor = await this.prisma.user.findUnique({
        where: { id: customerId },
        select: { role: true },
      });
      effectiveRole = actor?.role;
    }
    const isStaffOrAdmin =
      effectiveRole === 'ADMIN' || effectiveRole === 'STAFF';

    if (!isOwner && !isStaffOrAdmin) {
      return {
        ok: false,
        unavailableName: null,
        unavailableReason: '食谱已下架或暂不可售',
      };
    }

    if (typeof this.prisma?.recipeSeries?.findUnique === 'function') {
      try {
        await this.assertRecipeOrderableAsFinishedFood(privateCandidate);
      } catch (err) {
        if (err instanceof BadRequestException) {
          return {
            ok: false,
            unavailableName: privateCandidate.name ?? null,
            unavailableReason: '该食谱暂不支持成品鲜食下单',
          };
        }
        throw err;
      }
    }

    return { ok: true, recipe: privateCandidate };
  }

  /**
   * 消费 MULTI_FRESH_FOOD 报价快照，单事务创建 1 张 FRESH_FOOD 订单 + N 条 OrderItem。
   */
  private async createMultiRecipeOrderFromSnapshot(
    dto: CreateOrderDraftDto,
    snapshotId: string,
    orderId: string,
    now: Date,
  ): Promise<Order> {
    const snapshot = await this.pricingSnapshotRepository.findById(snapshotId);
    if (!snapshot) {
      throw new NotFoundException('Pricing snapshot not found or expired');
    }
    if (!snapshot.belongsToCustomer(dto.customerId)) {
      throw new BadRequestException(
        'Pricing snapshot does not belong to this customer',
      );
    }
    if (!snapshot.canBeUsed()) {
      throw new BadRequestException(
        snapshot.used ? 'Pricing snapshot already used' : 'Pricing snapshot has expired',
      );
    }

    const { requestParams, pricingResult } = snapshot as any;
    if (!requestParams?.minOrderMet) {
      throw new BadRequestException('存在未满起订量的食谱，无法下单');
    }
    if (requestParams?.parcelLimitExceeded) {
      throw new BadRequestException(
        `单笔订单最多支持 ${MAX_FRESH_FOOD_PARCELS_PER_ORDER} 个冷链箱，请分两笔下单`,
      );
    }
    const itemsParam: any[] = Array.isArray(requestParams?.items)
      ? requestParams.items
      : [];
    if (itemsParam.length === 0) {
      throw new BadRequestException('多食谱价格快照缺少食谱明细');
    }

    const globalConfig = await this.globalConfigService.getGlobalConfig();
    const minOrderWeightG = Number(
      requestParams?.minOrderWeightG ?? globalConfig.minOrderWeightG ?? 1000,
    );
    const underweightItem = itemsParam.find(
      (item) => Number(item.quantityG) < minOrderWeightG,
    );
    if (underweightItem) {
      throw new BadRequestException(
        `每道食谱需独立满 ${minOrderWeightG}g 起做，请调整分量后再下单`,
      );
    }

    const dogId = String(requestParams.dogId || '');
    const isSelfUse = dto.isSelfUse === true;
    const addressId: string | null = isSelfUse
      ? null
      : dto.addressId || requestParams.addressId || null;

    if (addressId) {
      const address = await this.addressRepository.findById(addressId);
      if (!address) {
        throw new NotFoundException('Address not found');
      }
      if (address.userId !== dto.customerId) {
        throw new BadRequestException(
          'Address does not belong to this customer',
        );
      }
    }

    const targetProductionDate =
      dto.targetProductionDate ?? TimezoneUtil.calculateProductionDate(now);
    const normalizedNote = this.normalizeOrderNote(dto.customerNote);
    const recipeSnapshots = (pricingResult?.recipeSnapshots ?? {}) as Record<
      string,
      any
    >;

    const pricingItems: any[] = Array.isArray(pricingResult?.items)
      ? pricingResult.items
      : [];

    const orderItems = itemsParam.map((item) => {
      const snap = recipeSnapshots[item.recipeId] ?? {
        id: item.recipeId,
        name: item.recipeId,
        items: [],
      };
      return new OrderItem(
        randomUUID(),
        orderId,
        dogId || null,
        snap,
        Number(item.quantityG),
        Number(item.packageCount),
        Number(item.packageSpecG),
        normalizedNote,
        Math.max(1, Number(item.dailyIntakeG) || 100),
        null,
        null,
        null,
        item.packagePlan ?? [
          {
            packageSpecG: Number(item.packageSpecG),
            packageCount: Number(item.packageCount),
          },
        ],
        snap.cookingMethod ?? null,
        null,
      );
    });

    const amountProduct = this.toNumberOrZero(pricingResult?.amountProduct);
    const amountShipping = this.toNumberOrZero(pricingResult?.amountShipping);
    const amountTotal = this.toNumberOrZero(pricingResult?.amountTotal);
    const originalAmountProduct = this.toNumberOrZero(
      pricingResult?.originalAmountProduct ?? amountProduct,
    );
    const originalAmountShipping = this.toNumberOrZero(
      pricingResult?.originalAmountShipping ?? amountShipping,
    );
    const originalAmountTotal = this.toNumberOrZero(
      pricingResult?.originalAmountTotal ??
        this.roundMoney(originalAmountProduct + originalAmountShipping),
    );
    const totalDiscountAmount = this.toNumberOrZero(
      pricingResult?.totalDiscountAmount ??
        Math.max(0, this.roundMoney(originalAmountTotal - amountTotal)),
    );
    const effectiveDiscountRate =
      originalAmountTotal > 0 && totalDiscountAmount > 0
        ? Math.round((amountTotal / originalAmountTotal) * 10000) / 10000
        : 1.0;

    const itemPricingDetails: OrderItemPricingSnapshot[] = orderItems.map(
      (orderItem, idx) => {
        const priced = pricingItems[idx] ?? {};
        const itemDisplayTotal = this.toNumberOrZero(
          priced.itemDisplayTotal ?? priced.itemSubtotal ?? 0,
        );
        const itemOriginalTotal = this.toNumberOrZero(
          priced.itemOriginalTotal ?? itemDisplayTotal,
        );
        return {
          orderItemId: orderItem.id,
          recipeId: String(
            itemsParam[idx]?.recipeId ??
              (orderItem.recipeSnapshot as any)?.recipeId ??
              orderItem.recipeSnapshot?.id ??
              '',
          ),
          recipeName: String(
            priced.recipeName ?? orderItem.recipeSnapshot?.name ?? '',
          ),
          quantityG: orderItem.quantityG,
          packageCount: orderItem.packageCount,
          packageSpecG: orderItem.packageSpecG,
          baseProductPrice: this.toNumberOrZero(priced.baseProductPrice),
          shippingShare: this.toNumberOrZero(priced.shippingShare),
          itemOriginalTotal,
          discountRate: Number(priced.discountRate ?? 1.0),
          discountTag: String(priced.discountTag ?? ''),
          discountAmount: this.toNumberOrZero(priced.discountAmount),
          itemDisplayTotal,
        };
      },
    );

    const costBreakdown = pricingResult?.costBreakdown ?? {};

    const taggedIngredientDetails = Array.isArray(
      costBreakdown.ingredientDetails,
    )
      ? costBreakdown.ingredientDetails.map((detail: any) => {
          const idx =
            typeof detail?.itemIndex === 'number' ? detail.itemIndex : -1;
          const matchedOrderItem =
            idx >= 0 && idx < orderItems.length ? orderItems[idx] : undefined;
          return matchedOrderItem && !detail?.orderItemId
            ? { ...detail, orderItemId: matchedOrderItem.id }
            : detail;
        })
      : [];

    const pricingBreakdownSnapshot = new PricingBreakdownSnapshot(
      this.toNumberOrZero(costBreakdown.costIngredients),
      this.toNumberOrZero(costBreakdown.costPackaging),
      this.toNumberOrZero(costBreakdown.costLabor),
      this.toNumberOrZero(costBreakdown.costOverhead),
      this.toNumberOrZero(costBreakdown.totalProductCost),
      amountProduct,
      amountShipping,
      amountTotal,
      null,
      'multiRecipeFreshFood_v2',
      now,
      null,
      taggedIngredientDetails,
      originalAmountProduct,
      effectiveDiscountRate,
      totalDiscountAmount,
      originalAmountTotal,
      itemPricingDetails,
    );

    const order = new Order(
      orderId,
      dto.customerId,
      isSelfUse ? OrderStatus.PAID : OrderStatus.INIT,
      OrderType.FRESH_FOOD,
      now,
      targetProductionDate,
      null,
      isSelfUse ? 0 : amountProduct,
      isSelfUse ? 0 : amountShipping,
      isSelfUse ? 0 : amountTotal,
      orderItems,
      undefined,
      pricingBreakdownSnapshot,
      dogId || undefined,
      addressId ?? undefined,
    );
    if (isSelfUse) {
      this.applySelfUseOrderFields(order, now);
    }

    await this.orderRepository.save(order);
    await this.pricingSnapshotRepository.markAsUsed(snapshotId);

    if (isSelfUse) {
      await this.recordSelfUseOrderAudit(order, dto.customerId, amountTotal, {
        source: 'self_use_checkout',
        snapshotKind: 'multiFreshFoodSnapshot',
        snapshotId,
        itemCount: orderItems.length,
      });
    } else {
      await this.logStatusTransition(
        order,
        OrderStatus.INIT,
        OrderStatus.INIT,
        'customer',
        dto.customerId,
        {
          source: 'multiFreshFoodSnapshot',
          snapshotId,
          itemCount: orderItems.length,
        },
      );
    }

    return order;
  }

  private applySelfUseOrderFields(order: Order, now: Date): void {
    order.status = OrderStatus.PAID;
    order.amountProduct = 0;
    order.amountShipping = 0;
    order.amountTotal = 0;
    order.totalAmount = 0;
    order.paidAt = now;
    order.paymentStatus = 'SUCCESS';
    order.paymentMethod = 'SELF_USE';
    order.noShippingRequired = true;
    order.isSelfUse = true;
    order.shippingAddressSnapshot = null;
  }

  private async recordSelfUseOrderAudit(
    order: Order,
    actorId: string,
    originalAmount: number,
    metadata: Record<string, any>,
  ): Promise<void> {
    await this.logStatusTransition(
      order,
      OrderStatus.INIT,
      OrderStatus.PAID,
      'admin',
      actorId,
      metadata,
    );
    await this.prisma?.orderOperationLog
      ?.create?.({
        data: {
          orderId: order.id,
          action: 'SELF_USE_CREATE',
          operatorId: actorId,
          reason: '管理员创建内部自用单',
          beforeAmount: originalAmount,
          afterAmount: 0,
        },
      })
      .catch((err) =>
        this.logger.warn(
          `[SelfUseCreate] Failed to write OrderOperationLog for ${order.id}: ${err?.message ?? err}`,
        ),
      );
  }

  private async createTastingPackOrderFromSnapshot(
    dto: CreateOrderDraftDto,
    snapshotId: string,
    orderId: string,
  ): Promise<Order> {
    if (
      !this.tastingPackService ||
      (!this.tastingRecipeBagStockService && !this.tastingPackStockService)
    ) {
      throw new BadRequestException('试吃装下单能力未启用');
    }

    const snapshot = await this.pricingSnapshotRepository.findById(snapshotId);
    if (!snapshot) {
      throw new NotFoundException('Pricing snapshot not found or expired');
    }
    if (!snapshot.belongsToCustomer(dto.customerId)) {
      throw new BadRequestException(
        'Pricing snapshot does not belong to this customer',
      );
    }
    if (!snapshot.canBeUsed()) {
      if (snapshot.used) {
        throw new BadRequestException('Pricing snapshot already used');
      }
      throw new BadRequestException('Pricing snapshot has expired');
    }

    const { requestParams, pricingResult } = snapshot as any;
    const tastingPackId = String(requestParams?.tastingPackId ?? '');
    const sets = Number(requestParams?.sets);
    const addressId: string | null =
      requestParams?.addressId || dto.addressId || null;

    if (!tastingPackId) {
      throw new BadRequestException('价格快照缺少试吃装商品');
    }
    if (!Number.isInteger(sets) || sets <= 0) {
      throw new BadRequestException('价格快照缺少购买套数');
    }

    if (addressId) {
      const address = await this.addressRepository.findById(addressId);
      if (!address) {
        throw new NotFoundException('Address not found');
      }
      if (address.userId !== dto.customerId) {
        throw new BadRequestException(
          'Address does not belong to this customer',
        );
      }
    }

    // 校验在架状态与内部 10 套上限（0 库存照常下单，不拦客）
    const { pack } = await this.tastingPackService.assertPurchasable({
      tastingPackId,
      sets,
    });

    const packItems = (pack as any).items ?? [];
    const recipeIds: string[] = packItems.map((item: any) => item.recipeId);
    let promisedShippingDate: Date | null = null;
    let targetProductionDate: Date | null = null;

    if (this.tastingRecipeBagStockService) {
      const estimate =
        await this.tastingRecipeBagStockService.computeSmartShippingEstimate({
          recipeIds,
          sets,
          bagsPerRecipe: TASTING_PACK_BAGS_PER_RECIPE,
        });
      promisedShippingDate = TimezoneUtil.parseDateOnly(
        estimate.estimatedShippingDate,
      );
      targetProductionDate = estimate.targetProductionDate;
    } else if (this.tastingPackStockService) {
      await this.tastingPackStockService.reserveForOrder({
        tastingPackId,
        sets,
        orderId,
        operatorId: dto.customerId,
      });
    }

    try {
      const bagsPerRecipe = TASTING_PACK_BAGS_PER_RECIPE;
      const packSpecG = TASTING_PACK_SPEC_G;
      const totalPacks = packItems.length * bagsPerRecipe * sets;
      const quantityG = totalPacks * packSpecG;

      const recipeSnapshot = buildTastingPackOrderSnapshot({
        id: tastingPackId,
        code: (pack as any).code,
        name: (pack as any).name,
        bagsPerRecipe,
        packSpecG,
        items: packItems,
      });

      const orderItem = new OrderItem(
        randomUUID(),
        orderId,
        null, // 试吃装不绑定狗狗
        recipeSnapshot as any,
        quantityG,
        totalPacks,
        packSpecG,
        this.normalizeOrderNote(dto.customerNote),
        null,
        null,
        null,
        null,
        [{ packageSpecG: packSpecG, packageCount: totalPacks }],
        null,
        tastingPackId,
      );

      const amountProduct = this.toNumberOrZero(pricingResult?.amountProduct);
      const amountShipping = this.toNumberOrZero(pricingResult?.amountShipping);
      const amountTotal = this.toNumberOrZero(pricingResult?.amountTotal);
      const costBreakdown = pricingResult?.costBreakdown ?? {};

      const pricingBreakdownSnapshot = new PricingBreakdownSnapshot(
        this.toNumberOrZero(costBreakdown.costIngredients),
        this.toNumberOrZero(costBreakdown.costPackaging),
        this.toNumberOrZero(costBreakdown.costLabor),
        this.toNumberOrZero(costBreakdown.costOverhead),
        this.toNumberOrZero(costBreakdown.totalProductCost),
        amountProduct,
        amountShipping,
        amountTotal,
        null,
        'tastingPack_targetMargin',
        new Date(),
        null,
        [],
      );

      const order = new Order(
        orderId,
        dto.customerId,
        OrderStatus.INIT,
        OrderType.TASTING_PACK,
        new Date(),
        targetProductionDate,
        null,
        amountProduct,
        amountShipping,
        amountTotal,
        [orderItem],
        undefined,
        pricingBreakdownSnapshot,
        undefined,
        addressId ?? undefined,
      );
      order.promisedShippingDate = promisedShippingDate;

      // 先落库 order 再写 tasting_order_bag_allocation（外键引用 "order"("id")），
      // 并根据加锁后真实的缺口结果校准 targetProductionDate / promisedShippingDate。
      await this.orderRepository.save(order);

      if (this.tastingRecipeBagStockService) {
        const reserveResult =
          await this.tastingRecipeBagStockService.reserveAndRecordShortfall({
            orderId,
            recipeIds,
            sets,
            bagsPerRecipe: TASTING_PACK_BAGS_PER_RECIPE,
            operatorId: dto.customerId,
          });
        if (reserveResult.hasShortfall && !order.targetProductionDate) {
          const fallbackProdDate = TimezoneUtil.calculateProductionDate(
            new Date(),
          );
          const fallbackShipDate = new Date(
            fallbackProdDate.getTime() + 86400 * 1000,
          );
          order.targetProductionDate = fallbackProdDate;
          order.promisedShippingDate = fallbackShipDate;
          await this.orderRepository.save(order);
        }
      }

      await this.pricingSnapshotRepository.markAsUsed(snapshotId);

      await this.logStatusTransition(
        order,
        OrderStatus.INIT,
        OrderStatus.INIT,
        'customer',
        dto.customerId,
        { source: 'tastingPackSnapshot', snapshotId, sets, tastingPackId },
      );

      this.logger.log(
        `[TastingPack] 订单 ${orderId} 创建成功，${sets} 套（promisedShippingDate=${promisedShippingDate?.toISOString().slice(0, 10) ?? 'null'}）`,
      );
      return order;
    } catch (error) {
      try {
        if (this.tastingRecipeBagStockService) {
          await this.tastingRecipeBagStockService.releaseForOrder({
            orderId,
            note: '订单创建失败，试吃袋库存退回',
            operatorId: 'system',
          });
        } else if (this.tastingPackStockService) {
          await this.tastingPackStockService.releaseForOrder({
            orderId,
            note: '订单创建失败，库存退回',
            operatorId: 'system',
          });
        }
      } catch (releaseError) {
        this.logger.error(
          `[TastingPack] 订单 ${orderId} 创建失败后释放库存也失败，需要人工核对`,
          releaseError as any,
        );
      }
      throw error;
    }
  }

  private toNumberOrZero(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }


  /**
   * Create order from cart items
   */
  private async createOrderFromCart(
    dto: CreateOrderDraftDto,
    orderId: string,
  ): Promise<Order> {
    if (!dto.cartItemIds || dto.cartItemIds.length === 0) {
      throw new BadRequestException('cartItemIds is required');
    }

    throw new BadRequestException('Cart functionality has been removed');
  }

  /**
   * Create order from provided items (original flow)
   */
  private async createOrderFromItems(
    dto: CreateOrderDraftDto,
    orderId: string,
  ): Promise<Order> {
    if (!dto.dogId) {
      throw new BadRequestException('dogId is required when not using cart');
    }

    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('items is required when not using cart');
    }

    // Load dog profile for pricing calculation
    const dog = await this.dogRepository.findById(dto.dogId);
    if (!dog) {
      throw new NotFoundException(`Dog not found: ${dto.dogId}`);
    }

    const items: OrderItem[] = [];
    let pricing: any = null;
    let shippingFee = 0;
    let shippingTemplateId: string | null = null;
    let appliedDiscountResolution: OrderCycleDiscountResolution = {
      discountRate: 1.0,
      discountTag: '',
      eligible: false,
    };

    // Calculate pricing for first item (MVP: assume single item orders)
    // In production, we'd calculate pricing per item and sum
    if (dto.items.length === 0) {
      throw new NotFoundException('Order must have at least one item');
    }

    {
      const itemDto = dto.items[0];
      const recipe = await this.recipeRepository.findById(itemDto.recipeId);
      if (!recipe) {
        throw new NotFoundException(`Recipe not found: ${itemDto.recipeId}`);
      }
      await this.assertRecipeOrderableAsFinishedFood(recipe);

      // Load ingredients for recipe items
      const recipeItems = recipe.items || [];
      const ingredientMap = await this.resolveOrderRecipeIngredientMap({
        recipeItems,
        useSupplementProcurementAlternatives: false,
      });

      const prepMethodMap = await this.loadPreparationMethodNameMap(
        recipeItems.map((item) => item.preparationMethod),
      );

      console.log('[OrderService] PreparationMethod IDs:', {
        totalItems: recipeItems.length,
        resolvedCount: prepMethodMap.size,
        resolvedIds: Array.from(prepMethodMap.keys()),
      });

      // Helper function to convert preparationMethod IDs to names
      // Build enriched recipe items with ingredient objects for pricing
      const pricingRecipeItems: PricingRecipeItem[] = recipeItems.map((ri) => {
        const ingredient = ingredientMap.get(ri.ingredientId);
        if (!ingredient) {
          throw new NotFoundException(
            `Ingredient not found: ${ri.ingredientId}`,
          );
        }

        // Convert preparationMethod ID(s) to name(s)
        const prepMethodText =
          resolvePreparationMethodText(ri.preparationMethod, prepMethodMap, {
            preserveUnresolvedLegacy: false,
          }) ?? null;

        console.log('[OrderService] RecipeItem preparationMethod:', {
          ingredientName: ingredient.name,
          originalIds: ri.preparationMethod,
          mappedNames: prepMethodText,
        });

        return {
          id: (ri as any).id,
          ingredientId: ingredient.id,
          ingredient,
          preparationMethod: prepMethodText,
          ratioPercent: ri.ratioPercent ?? null,
          exampleWeight: ri.exampleWeight ?? null,
          nutrientTargetKey: ri.nutrientTargetKey ?? null,
          nutrientTargetValue: ri.nutrientTargetValue ?? null,
          supplementTargets: ri.supplementTargets ?? null,
        };
      });

      // Calculate pricing
      // For MVP, derive days and dailyG from order item
      // Assumption: quantityG = total grams, packageCount = days, packageSpecG = grams per pack
      // dailyG = total / days = quantityG / packageCount
      const globalConfig = await this.globalConfigService.getGlobalConfig();
      const packageInput = this.resolveOrderItemPackageInput(itemDto);

      // Phase 8.9: Calculate dailyIntakeG from DogCalc + Recipe energy density
      // 同上：幼犬生长曲线要犬种的预期成年体重
      const dogCalcResult = calculateDogEnergy(
        dog,
        recipe.energyDensityKcalPerKg,
        await this.loadDogBreed(dog.breedId),
      );

      // 计划生效时按计划能量换算（阶段 D3）；撤回覆盖时按原算法维持能量
      const finalKcal = dto.useBaselineEnergy
        ? dogCalcResult.finalFoodKcal
        : await this.resolvePlanAwareFinalKcal(dog.id, dogCalcResult, dog);

      // Calculate dailyIntakeG = finalFoodKcal / (energyDensityKcalPerKg / 1000)
      // Formula: dailyIntakeG = (finalFoodKcal / energyDensityKcalPerKg) * 1000
      const dailyIntakeG = calculateDailyIntakeG(
        finalKcal,
        recipe.energyDensityKcalPerKg,
      );

      // Use frontend-provided cycleDays and dailyIntakeG if available
      const days = itemDto.cycleDays ?? packageInput.packageCount;
      const dailyG = itemDto.dailyIntakeG ?? packageInput.quantityG / days;
      const discountResolution = resolveOrderCycleDiscount({
        cycleDays: itemDto.cycleDays,
        quantityG: packageInput.quantityG,
        packageCount: packageInput.packageCount,
        packageSpecG: packageInput.packageSpecG,
        packagePlan: packageInput.packagePlan,
        expectedMealsPerDay: dog.mealsPerDay || 2,
        expectedDailyIntakeG: dailyIntakeG,
        minOrderWeightG: globalConfig.minOrderWeightG,
        globalConfig,
      });
      appliedDiscountResolution = discountResolution;

      pricing = await this.pricingService.calculateOrderPrice({
        dog: {
          mealsPerDay: dog.mealsPerDay || 2,
        },
        recipe: {
          id: recipe.id,
          productionLossRate: recipe.productionLossRate,
          batchLaborHours: recipe.batchLaborHours || 2.0,
          items: pricingRecipeItems,
        },
        dailyG,
        days,
        discountRate: discountResolution.discountRate,
        globalConfig,
        totalNetFoodWeightG: packageInput.quantityG,
        packagePlan: packageInput.hasExplicitPackagePlan
          ? packageInput.packagePlan
          : undefined,
        totalPacks: packageInput.packageCount,
        singlePackSpecG: packageInput.packageSpecG, // Use frontend-provided package spec
      });

      const singleParcelCount = Array.isArray(pricing.parcelWeightsG)
        ? pricing.parcelWeightsG.length
        : 1;
      if (singleParcelCount > MAX_FRESH_FOOD_PARCELS_PER_ORDER) {
        throw new BadRequestException(
          `单笔订单最多支持 ${MAX_FRESH_FOOD_PARCELS_PER_ORDER} 个冷链包裹，请调小周期或拆分为两笔订单下单`,
        );
      }

      // 运费：内部自用单免运费；其余场景即便暂未绑定收货地址也按默认运费模板计费（与 previewPricing / quoteMultiRecipeOrder 口径一致）
      if (dto.isSelfUse !== true) {
        const address = dto.addressId
          ? await this.addressRepository.findById(dto.addressId)
          : null;
        const totalWeightG =
          packageInput.quantityG + (pricing.weightPackagingG || 0);
        const shippingResult =
          await this.shippingService.calculateShippingFeePreview(
            this.buildShippingPreviewInput(
              totalWeightG,
              pricing.parcelWeightsG,
              {
                ...(address?.region ? { region: address.region } : {}),
                shippingTemplateId: null, // 后台配置的默认运费模板
              },
            ),
          );
        shippingFee = shippingResult.amountShipping;
        shippingTemplateId = shippingResult.templateId;
      }
      // 与快照创建走同一份构建器，避免两条下单路径产出不同形状的配方快照
      const recipeSnapshot: RecipeSnapshot = buildProductionRecipeSnapshot({
        recipe,
        ingredientMap,
        prepMethodMap,
      });

      const itemId = randomUUID();
      // Use normalized package input (already computed above)
      // Phase 8.9: Include calculated dailyIntakeG (immutable after order creation)

      // Extract vacuum bag spec from pricing result
      const vacuumBagSpec =
        pricing.pricingBreakdown?.packagingDetails?.perPackConsumables
          ?.vacuumBagSpec || null;

      const orderItem = new OrderItem(
        itemId,
        orderId,
        dto.dogId, // Save dogId to link order item with dog
        recipeSnapshot,
        packageInput.quantityG,
        packageInput.packageCount,
        packageInput.packageSpecG,
        typeof itemDto.customRequirements === 'string'
          ? itemDto.customRequirements
          : itemDto.customRequirements !== null &&
              itemDto.customRequirements !== undefined
            ? JSON.stringify(itemDto.customRequirements)
            : null,
        dailyIntakeG, // Calculated from DogCalc.finalFoodKcal ÷ Recipe.energyDensityKcalPerKg
        vacuumBagSpec, // vacuum bag specification
        null,
        null,
        packageInput.packagePlan ?? null,
        itemDto.cookingMethod ?? null,
      );

      items.push(orderItem);
    }

    if (!pricing) {
      throw new NotFoundException('Failed to calculate pricing');
    }

    const discountedResult = this.buildDiscountedPricingResult(
      pricing,
      shippingFee,
      appliedDiscountResolution,
    );
    const amountProduct = discountedResult.amountProduct;
    const amountShipping = discountedResult.amountShipping;
    const amountTotal = discountedResult.amountTotal;

    // Debug logging for pricing discrepancy
    console.log('[Create Order From Items] Pricing calculation:');
    console.log('  originalProductPrice:', discountedResult.originalAmountProduct);
    console.log('  originalShippingFee:', shippingFee);
    console.log('  discountRate:', discountedResult.discountRate);
    console.log('  discountAmount:', discountedResult.discountAmount);
    console.log('  amountProduct:', amountProduct);
    console.log('  amountShipping:', amountShipping);
    console.log('  amountTotal:', amountTotal);
    console.log('  Input params:', {
      quantityG: dto.items[0].quantityG,
      packageCount: dto.items[0].packageCount,
      packageSpecG: dto.items[0].packageSpecG,
      packagePlan: dto.items[0].packagePlan,
      cycleDays: dto.items[0].cycleDays,
      dailyIntakeG: dto.items[0].dailyIntakeG,
    });

    // Phase 7.1: Create pricing breakdown snapshot
    const globalConfig = await this.globalConfigService.getGlobalConfig();
    const marginStrategyName = `targetMargin_${(globalConfig.targetMargin * 100).toFixed(0)}%`;
    const singleItemPricingDetails: OrderItemPricingSnapshot[] =
      items.length === 1
        ? [
            {
              orderItemId: items[0]!.id,
              recipeId: String(
                (items[0]!.recipeSnapshot as any)?.recipeId ??
                  items[0]!.recipeSnapshot?.id ??
                  '',
              ),
              recipeName: String(items[0]!.recipeSnapshot?.name ?? ''),
              quantityG: items[0]!.quantityG,
              packageCount: items[0]!.packageCount,
              packageSpecG: items[0]!.packageSpecG,
              baseProductPrice: discountedResult.originalAmountProduct,
              shippingShare: this.roundMoney(shippingFee),
              itemOriginalTotal: discountedResult.originalAmountTotal,
              discountRate: discountedResult.discountRate,
              discountTag: discountedResult.discountTag,
              discountAmount: discountedResult.discountAmount,
              itemDisplayTotal: amountTotal,
            },
          ]
        : [];
    const pricingBreakdownSnapshot = new PricingBreakdownSnapshot(
      pricing.costIngredients,
      pricing.costPackaging,
      pricing.costLabor,
      pricing.costOverhead,
      pricing.totalProductCost,
      amountProduct,
      amountShipping,
      amountTotal,
      shippingTemplateId,
      marginStrategyName,
      new Date(),
      null, // ingredientPriceVersionHash - not available in in-memory repos
      pricing.ingredientDetails, // 保存原料详情，用于采购清单
      discountedResult.originalAmountProduct,
      discountedResult.discountRate,
      discountedResult.discountAmount,
      discountedResult.originalAmountTotal,
      singleItemPricingDetails.length > 0 ? singleItemPricingDetails : null,
    );

    const isSelfUse = dto.isSelfUse === true;
    const now = new Date();
    const order = new Order(
      orderId,
      dto.customerId,
      isSelfUse ? OrderStatus.PAID : OrderStatus.INIT,
      dto.type,
      now,
      dto.targetProductionDate ?? null,
      dto.targetProductionDate ?? null, // 原始制作日期
      isSelfUse ? 0 : amountProduct,
      isSelfUse ? 0 : amountShipping,
      isSelfUse ? 0 : amountTotal,
      items,
      undefined, // totalAmount (legacy)
      pricingBreakdownSnapshot,
      dto.dogId,
      isSelfUse ? undefined : dto.addressId,
    );
    if (isSelfUse) {
      this.applySelfUseOrderFields(order, now);
    }

    const saved = await this.orderRepository.save(order);
    if (isSelfUse) {
      await this.recordSelfUseOrderAudit(saved, dto.customerId, amountTotal, {
        source: 'self_use_checkout',
      });
    }
    return saved;
  }

  /**
   * Confirm order (submit for payment)
   * Transitions INIT → PENDING_PAYMENT
   */
  async confirmOrder(
    orderId: string,
    actor: 'customer' | 'staff' | 'admin' | 'system' = 'customer',
    actorId?: string | null,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const fromStatus = order.status;
    order.transitionTo(OrderStatus.PENDING_PAYMENT);
    const savedOrder = await this.orderRepository.save(order);

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.PENDING_PAYMENT,
      actor,
      actorId,
    );

    return savedOrder;
  }

  /**
   * Process payment (mock implementation)
   * Phase 8.17: Payment Transaction Tracking
   * Transitions PENDING_PAYMENT → PAID and records payment transaction
   * Phase 8.18: Logs status transition to history
   * @param orderId Order ID
   * @param paymentMethod Payment method (defaults to "WECHAT" if not provided)
   * @param actor Who is processing the payment (defaults to "customer")
   * @param actorId Actor ID (e.g., customerId)
   * @returns Updated order with payment tracking fields set
   */
  async processPayment(
    orderId: string,
    paymentMethod: string = 'WECHAT',
    actor: 'customer' | 'staff' | 'admin' | 'system' = 'customer',
    actorId?: string | null,
    transactionIdOverride?: string,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // Idempotency: if already paid, return existing order (no history log for idempotent calls)
    if (order.status === OrderStatus.PAID) {
      return order;
    }

    const fromStatus = order.status;

    // Online payment callbacks provide the payment platform transaction ID.
    // Legacy mock/manual calls keep the previous generated transaction format.
    const timestamp = Date.now();
    const random = Math.random().toString(36).substring(2, 9);
    const transactionId =
      transactionIdOverride || `MOCK_${timestamp}_${random}`;

    // Record payment (sets paymentStatus, paidAt, transactionId, paymentMethod, and transitions to PAID)
    order.recordPayment(paymentMethod, transactionId);

    const savedOrder = await this.orderRepository.save(order);

    // Log status transition with payment metadata
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.PAID,
      actor,
      actorId,
      {
        paymentMethod,
        transactionId,
      },
    );

    await this.onFoodOrderPaid(savedOrder);

    return savedOrder;
  }

  /**
   * 付款成功后的统一后置钩子：
   * 1) 试吃装若在待支付期间已有新货入库，先优先吃现货；
   * 2) 仍存在缺口则自动触发 40 袋备货排产与试吃装采购清单；
   * 3) 若为全现货单，按实际付款时刻重算 promisedShippingDate（防跨 18:00 截单误报逾期）。
   */
  async onFoodOrderPaid(order: Order): Promise<void> {
    if (order.type !== OrderType.TASTING_PACK) return;
    if (this.tastingPackAutoProductionService) {
      try {
        await this.tastingPackAutoProductionService.onTastingOrderPaid(
          order.id,
        );
      } catch (error) {
        this.logger.error(
          `[TastingPack] 付款后自动排产调度失败 order=${order.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      return;
    }
    if (
      this.tastingRecipeBagStockService &&
      typeof this.tastingRecipeBagStockService
        .recalculateSpotShippingDateOnPaid === 'function'
    ) {
      try {
        await this.tastingRecipeBagStockService.recalculateSpotShippingDateOnPaid(
          order.id,
          order.paidAt ?? new Date(),
        );
      } catch (error) {
        this.logger.warn(
          `[TastingPack] 付款后重算承诺发货日失败 order=${order.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  /**
   * 定时补偿：扫描已付款超过 2 分钟但仍停在 PAID 且存在未挂靠缺口计划的试吃装订单，幂等重放自动排产。
   */
  async retryStuckTastingPackAutoProduction(): Promise<{
    checked: number;
    retried: number;
  }> {
    if (
      !this.tastingPackAutoProductionService ||
      typeof this.prisma?.order?.findMany !== 'function'
    ) {
      return { checked: 0, retried: 0 };
    }
    const cutoff = new Date(Date.now() - 2 * 60 * 1000);
    const stuckOrders = await this.prisma.order.findMany({
      where: {
        type: 'TASTING_PACK' as any,
        status: 'PAID' as any,
        paidAt: { lt: cutoff },
        tastingBagAllocations: {
          some: {
            pendingProductionBags: { gt: 0 },
            linkedProductionPlanId: null,
          },
        },
      },
      select: { id: true },
      take: 20,
    });
    let retried = 0;
    for (const row of stuckOrders) {
      try {
        await this.tastingPackAutoProductionService.onTastingOrderPaid(row.id);
        retried += 1;
      } catch (error) {
        this.logger.error(
          `[TastingPack] 自动排产补偿重试失败 order=${row.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return { checked: stuckOrders.length, retried };
  }

  /**
   * 定时补偿：补齐试吃装「已完采未建锅」与「已完工未入库」两类瞬时失败任务。
   */
  async retryStuckTastingPackFulfillment(): Promise<{
    retriedPurchaseLists: number;
    retriedStockUnits: number;
  }> {
    if (
      !this.tastingPackAutoProductionService ||
      typeof this.tastingPackAutoProductionService
        .retryStuckTastingPackFulfillment !== 'function'
    ) {
      return { retriedPurchaseLists: 0, retriedStockUnits: 0 };
    }
    return this.tastingPackAutoProductionService.retryStuckTastingPackFulfillment();
  }

  /**
   * Get order by ID
   */
  async getOrderById(orderId: string): Promise<Order | null> {
    return this.orderRepository.findById(orderId);
  }

  /**
   * Get order item snapshot
   */
  async getOrderItemSnapshot(
    orderId: string,
    itemId: string,
  ): Promise<RecipeSnapshot | null> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      return null;
    }

    const item = order.items.find((i) => i.id === itemId);
    if (!item) {
      return null;
    }

    // Return immutable snapshot
    return item.recipeSnapshot;
  }

  /**
   * List orders by customer ID
   * Returns all orders for the given customer
   */
  async listOrdersByCustomerId(customerId: string): Promise<Order[]> {
    const orders = await this.orderRepository.findByCustomerId(customerId);
    // 售后「免费重做」会生成一张 0 元的内部重做单，顾客侧不展示：
    // 顾客关心的是"我那一单"（原单），重做进度由原单承载。
    return orders.filter((order) => !order.remakeFromOrderId);
  }

  /**
   * Preview pricing for an order (without creating it)
   * Phase 6: Pricing Preview API
   * Returns pricing breakdown including product amount, shipping amount, and total
   */
  /**
   * 代客下单用的饭量预览：给"顾客的狗 + 一条食谱"，算出每天吃多少克、
   * 每顿多少、以及"1 袋 = 1 顿"的分装建议。
   *
   * 与顾客端算饭量走同一条链路（体重计划、犬种生长曲线都算进去），
   * 不另写一套公式 —— 两套算法迟早会算出两个数。
   */
  async previewPortionForDog(
    dogId: string,
    recipeId: string,
    days = 7,
  ): Promise<PortionPreview> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }

    const recipe = await this.recipeRepository.findById(recipeId);
    if (!recipe) {
      throw new NotFoundException('Recipe not found');
    }

    const weight = Number((dog as any).currentWeightKg);
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new BadRequestException('狗狗档案缺少体重，无法计算饭量');
    }

    const energyDensity = Number(recipe.energyDensityKcalPerKg);
    if (!Number.isFinite(energyDensity) || energyDensity <= 0) {
      throw new BadRequestException('食谱缺少能量密度，无法计算饭量');
    }

    const dogCalcResult = calculateDogEnergy(
      dog,
      recipe.energyDensityKcalPerKg,
      await this.loadDogBreed(dog.breedId),
    );
    const finalKcal = await this.resolvePlanAwareFinalKcal(
      dog.id,
      dogCalcResult,
      dog,
    );
    const dailyIntakeG = calculateDailyIntakeG(
      finalKcal,
      recipe.energyDensityKcalPerKg,
    );

    return buildPortionPreview({
      dailyIntakeG,
      mealsPerDay: Number((dog as any).mealsPerDay) || 2,
      days,
    });
  }

  async previewPricing(dto: CreateOrderDraftDto): Promise<{
    amountProduct: number;
    originalAmountProduct?: number;
    amountShipping: number;
    amountTotal: number;
    originalAmountTotal?: number;
    discountRate?: number;
    discountAmount?: number;
    discountTag?: string;
    snapshotId?: string; // ✅ 新增：快照ID
    pricingBreakdown?: {
      costIngredients: number;
      costPackaging: number;
      costLabor: number;
      costOverhead: number;
      totalProductCost: number;
      productPrice: number;
      originalProductPrice?: number;
      discountRate?: number;
      discountAmount?: number;
      weightPackagingG?: number;
      ingredientDetails?: Array<{
        name: string;
        type: string;
        amount: number;
        unit: string;
        unitCost: number;
        cost: number;
        calculation: string;
      }>;
      packagingDetails?: {
        perPackConsumables: {
          vacuumBagName: string;
          vacuumBagSpec: string;
          labelName: string;
          labelSpec: string;
          vacuumBagCostPerPack: number;
          labelCostPerPack: number;
          vacuumBagTotalCost: number;
          labelTotalCost: number;
          totalCost: number;
          weightPerPack: number;
          calculation: string;
          vacuumBagsCount: number;
          labelsCount: number;
        };
        shippingContainers: Array<{
          boxName: string;
          boxSpec: string;
          thermalBagName: string;
          thermalBagSpec: string;
          icePacks: number;
          boxCost: number;
          thermalBagCost: number;
          icePackCost: number;
          totalCost: number;
          weight: number;
          boxesCount: number;
          thermalBagsCount: number;
          calculation: string;
        }>;
      };
      laborDetails?: {
        standardBatchOutputKg: number;
        standardLaborCostPerKg: number;
        rawInputWeightKg: number;
        totalCost: number;
        calculation: string;
      };
      overheadDetails?: {
        overheadCostPerKg: number;
        rawInputWeightKg: number;
        totalCost: number;
        calculation: string;
      };
    } | null;
  }> {
    // Load dog profile
    const dog = await this.dogRepository.findById(dto.dogId!);
    if (!dog) {
      throw new NotFoundException(`Dog not found: ${dto.dogId}`);
    }

    // Calculate pricing for first item (MVP: assume single item orders)
    if (!dto.items || dto.items.length === 0) {
      throw new NotFoundException('Order must have at least one item');
    }

    const isDiySheetPreview = dto.pricingPurpose === 'DIY_SHEET';
    // 员工代客下单的报价预览只给人看一眼，不生成可被拿来下单的防篡改快照
    const isNonPersistingPreview =
      isDiySheetPreview || dto.pricingPurpose === 'STAFF_PREVIEW';

    const itemDto = dto.items[0];
    const packageInput = this.resolveOrderItemPackageInput(itemDto);
    const recipe = await this.recipeRepository.findById(itemDto.recipeId);
    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${itemDto.recipeId}`);
    }
    await this.assertRecipeOrderableAsFinishedFood(recipe);

    // Load ingredients for recipe items
    const recipeItems = recipe.items || [];
    console.log('[PricingPreview] Recipe items loaded:', {
      recipeId: recipe.id,
      recipeName: recipe.name,
      itemsCount: recipeItems.length,
      items: recipeItems.map((ri) => ({
        ingredientId: ri.ingredientId,
        ratioPercent: ri.ratioPercent,
        nutrientTargetKey: ri.nutrientTargetKey,
        nutrientTargetValue: ri.nutrientTargetValue,
        supplementTargets: ri.supplementTargets,
      })),
    });

    const ingredientMap = await this.resolveOrderRecipeIngredientMap({
      recipeItems,
      useSupplementProcurementAlternatives: false,
    });

    const prepMethodMap = await this.loadPreparationMethodNameMap(
      recipeItems.map((item) => item.preparationMethod),
    );

    console.log('[PricingPreview] PreparationMethods loaded:', {
      found: prepMethodMap.size,
      methodIds: Array.from(prepMethodMap.keys()),
    });

    console.log('[PricingPreview] Ingredients loaded:', {
      requestedItems: recipeItems.length,
      found: ingredientMap.size,
      ingredientIds: Array.from(ingredientMap.values()).map(
        (ingredient) => ingredient.id,
      ),
    });

    // Helper function to convert preparationMethod IDs to names
    // Build enriched recipe items with ingredient objects for pricing
    const pricingRecipeItems: PricingRecipeItem[] = recipeItems.map((ri) => {
      const ingredient = ingredientMap.get(ri.ingredientId);
      if (!ingredient) {
        throw new NotFoundException(`Ingredient not found: ${ri.ingredientId}`);
      }

      // Convert preparationMethod ID(s) to name(s)
      const prepMethodText =
        resolvePreparationMethodText(ri.preparationMethod, prepMethodMap, {
          preserveUnresolvedLegacy: false,
        }) ?? null;

      return {
        id: (ri as any).id,
        ingredientId: ingredient.id,
        ingredient,
        preparationMethod: prepMethodText,
        ratioPercent: ri.ratioPercent ?? null,
        exampleWeight: ri.exampleWeight ?? null,
        nutrientTargetKey: ri.nutrientTargetKey ?? null,
        nutrientTargetValue: ri.nutrientTargetValue ?? null,
        supplementTargets: ri.supplementTargets ?? null,
      };
    });

    // Calculate product pricing
    const globalConfig = await this.globalConfigService.getGlobalConfig();

    // Use frontend-provided cycleDays and dailyIntakeG if available
    const days = itemDto.cycleDays ?? packageInput.packageCount;
    const dailyG = itemDto.dailyIntakeG ?? packageInput.quantityG / days;
    const expectedDailyIntakeG = await this.resolveExpectedDailyIntakeForPricing(
      dto,
      dog,
      recipe,
    );
    const discountResolution = resolveOrderCycleDiscount({
      cycleDays: itemDto.cycleDays,
      quantityG: packageInput.quantityG,
      packageCount: packageInput.packageCount,
      packageSpecG: packageInput.packageSpecG,
      packagePlan: packageInput.packagePlan,
      expectedMealsPerDay: dog.mealsPerDay || 2,
      expectedDailyIntakeG,
      minOrderWeightG: globalConfig.minOrderWeightG,
      globalConfig,
    });

    const pricing = await this.pricingService.calculateOrderPrice({
      dog: {
        mealsPerDay: dog.mealsPerDay || 2,
      },
      recipe: {
        id: recipe.id,
        productionLossRate: recipe.productionLossRate,
        batchLaborHours: recipe.batchLaborHours || 2.0,
        items: pricingRecipeItems,
      },
      dailyG,
      days,
      discountRate: discountResolution.discountRate,
      globalConfig,
      totalNetFoodWeightG: packageInput.quantityG,
      packagePlan: packageInput.hasExplicitPackagePlan
        ? packageInput.packagePlan
        : undefined,
      totalPacks: packageInput.packageCount,
      singlePackSpecG: packageInput.packageSpecG, // Use frontend-provided package spec
      // DIY 制作单不涉及成品下单，豁免 1000g 成品起订量校验，避免小型犬/小份制作单报错
      skipMinOrderWeightCheck: isDiySheetPreview,
    });

    const totalWeightG =
      packageInput.quantityG + (pricing.weightPackagingG || 0);
    const calculateShippingFee = async (): Promise<number> => {
      const shippingResult =
        await this.shippingService.calculateShippingFeePreview(
          this.buildShippingPreviewInput(totalWeightG, pricing.parcelWeightsG, {
            shippingTemplateId: null, // 后台配置的默认运费模板
          }),
        );
      return shippingResult.amountShipping;
    };

    // 运费必须算得出来：解析不到模板时**报错**，绝不能把运费当成 0 写进快照。
    // （2026-11-07：模板解析改为读后台默认模板后，"配置错"会走到这里，
    //   静默记 0 等于给顾客免运费，而且结算页只显示一个总额、看不出来。）
    // 例外：制作单（DIY_SHEET）不涉及收款，运费算不出来就记 0，
    // 不能让一张生产单因为运费配置而打不开。
    let shippingFee: number;
    if (isDiySheetPreview) {
      try {
        shippingFee = await calculateShippingFee();
      } catch (error) {
        console.warn('[DiySheet] Shipping unavailable, fall back to 0:', error);
        shippingFee = 0;
      }
    } else {
      shippingFee = await calculateShippingFee();
    }

    // Debug logging for pricing comparison
    console.log('[PreviewPricing] Pricing calculation:');
    console.log('  productPrice:', pricing.productPrice);
    console.log('  discountRate:', discountResolution.discountRate);
    console.log('  shippingFee:', shippingFee);
    console.log('  amountTotal:', pricing.productPrice + shippingFee);
    console.log('  Input params:', {
      quantityG: packageInput.quantityG,
      packageCount: packageInput.packageCount,
      packageSpecG: packageInput.packageSpecG,
      packagePlan: packageInput.packagePlan,
      cycleDays: itemDto.cycleDays,
      dailyIntakeG: itemDto.dailyIntakeG,
      pricingPurpose: dto.pricingPurpose ?? 'ORDER',
    });

    /**
     * 定制费抵扣成品货款已于 2026-10-20 整体取消：
     * 报价就是货款 + 运费，不再计算、记录或返回任何抵扣字段。
     */
    const pricingResult = this.buildDiscountedPricingResult(
      pricing,
      shippingFee,
      discountResolution,
    );

    if (isNonPersistingPreview) {
      return pricingResult;
    }

    if (!isDiySheetPreview && pricingResult.parcelLimitExceeded) {
      throw new BadRequestException(
        `单笔订单最多支持 ${MAX_FRESH_FOOD_PARCELS_PER_ORDER} 个冷链包裹，请调小周期或拆分为两笔订单下单`,
      );
    }

    // ✅ Save pricing snapshot to database
    const snapshot = await this.pricingSnapshotRepository.create({
      customerId: dto.customerId,
      requestParams: {
        dogId: dto.dogId,
        addressId: dto.addressId, // ✅ 修复：保存addressId到快照
        items: [
          {
            recipeId: itemDto.recipeId,
            quantityG: packageInput.quantityG,
            packageCount: packageInput.packageCount,
            packageSpecG: packageInput.packageSpecG,
            cookingMethod: itemDto.cookingMethod ?? null,
            ...(packageInput.packagePlan
              ? { packagePlan: packageInput.packagePlan }
              : {}),
            cycleDays: itemDto.cycleDays,
            dailyIntakeG: itemDto.dailyIntakeG,
          },
        ],
      },
      pricingResult,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000), // 15分钟过期
    });

    console.log('[PreviewPricing] Snapshot created:', snapshot.id);

    return {
      ...pricingResult,
      snapshotId: snapshot.id, // 返回快照ID
    };
  }

  /**
   * 一次算清 7天 / 15天 / 30天三档标准备餐周期报价（供小程序订购页展示与秒切，不生成下单快照）。
   */
  async previewStandardCycleTiers(dto: {
    customerId: string;
    dogId: string;
    recipeId: string;
    addressId?: string | null;
    useBaselineEnergy?: boolean;
  }) {
    const dog = await this.dogRepository.findById(dto.dogId);
    if (!dog) {
      throw new NotFoundException(`Dog not found: ${dto.dogId}`);
    }
    if (dog.ownerId && dto.customerId && dog.ownerId !== dto.customerId) {
      throw new NotFoundException(`Dog not found: ${dto.dogId}`);
    }

    const weightKg = Number((dog as any).currentWeightKg);
    if (!Number.isFinite(weightKg) || weightKg <= 0) {
      throw new BadRequestException('狗狗档案缺少体重，无法计算报价');
    }

    const { recipe, globalConfig, pricingRecipeItems } =
      await this.loadRecipePricingContext(dto.recipeId);
    const energyDensity = Number(recipe.energyDensityKcalPerKg);
    if (!Number.isFinite(energyDensity) || energyDensity <= 0) {
      throw new BadRequestException('食谱缺少能量密度，无法计算报价');
    }

    const intakeDetail = await this.computeDogDailyIntakeDetailForRecipe(
      dog,
      recipe,
      dto.useBaselineEnergy === true,
    );
    const dailyIntakeG = intakeDetail?.dailyIntakeG ?? null;
    if (!dailyIntakeG || dailyIntakeG <= 0) {
      throw new BadRequestException('无法计算狗狗每日喂食量，请检查狗狗档案');
    }

    const mealsPerDay = Math.max(1, Math.floor(Number(dog.mealsPerDay) || 2));
    const perMealG = Math.max(30, Math.round(dailyIntakeG / mealsPerDay));
    const baselinePerMealG =
      intakeDetail?.baselineDailyIntakeG && intakeDetail.baselineDailyIntakeG > 0
        ? Math.max(30, Math.round(intakeDetail.baselineDailyIntakeG / mealsPerDay))
        : perMealG;
    const minOrderWeightG = Number(globalConfig.minOrderWeightG || 1000);

    const cycles = await Promise.all(
      STANDARD_CYCLE_DAYS.map((days) =>
        this.evaluateStandardCycleTier({
          days,
          dailyIntakeG,
          mealsPerDay,
          perMealG,
          minOrderWeightG,
          recipe,
          pricingRecipeItems,
          globalConfig,
        }),
      ),
    );

    const hasAvailableTier = cycles.some((tier) => tier.minOrderMet);
    const boostPlan = !hasAvailableTier
      ? await this.evaluateBoostPlanForUltraSmallDog({
          dailyIntakeG,
          mealsPerDay,
          perMealG,
          minOrderWeightG,
          recipe,
          pricingRecipeItems,
          globalConfig,
        })
      : null;

    return {
      dogId: dog.id,
      recipeId: recipe.id,
      dailyIntakeG: perMealG * mealsPerDay,
      rawDailyIntakeG: dailyIntakeG,
      perMealG,
      baselineDailyIntakeG: baselinePerMealG * mealsPerDay,
      baselinePerMealG,
      finalFoodKcal: intakeDetail?.finalFoodKcal ?? null,
      baselineFinalFoodKcal: intakeDetail?.baselineFinalFoodKcal ?? null,
      energySource: intakeDetail?.energySource ?? 'ALGORITHM',
      planKcal: intakeDetail?.planKcal ?? null,
      planMode: intakeDetail?.planMode ?? 'STANDARD',
      planDirection: intakeDetail?.planDirection ?? null,
      planStatus: intakeDetail?.planStatus ?? null,
      mealsPerDay,
      minOrderWeightG,
      cycle15DiscountRate: normalizeCycleDiscountRate(
        globalConfig.cycle15DiscountRate,
        DEFAULT_CYCLE_15_DISCOUNT_RATE,
      ),
      cycle30DiscountRate: normalizeCycleDiscountRate(
        globalConfig.cycle30DiscountRate,
        DEFAULT_CYCLE_30_DISCOUNT_RATE,
      ),
      cycles,
      boostPlan,
    };
  }

  /**
   * 未建档新客体型估算报价（只展示参考，不生成可下单快照）。
   * 基准犬只：3 岁健康已绝育成年犬，BCS 5/9，正常活动量，不扣零食，每日 2 餐；
   * 体型分三档：小型犬 5kg / 中型犬 12kg / 大型犬 25kg。
   */
  async previewGuestEstimate(dto: {
    recipeId: string;
    sizeCategory?: 'SMALL' | 'MEDIUM' | 'LARGE';
    shareToken?: string | null;
  }) {
    const recipe = await this.resolveGuestVisibleRecipe(
      dto.recipeId,
      dto.shareToken,
    );
    await this.assertRecipeOrderableAsFinishedFood(recipe);

    const energyDensity = Number(recipe.energyDensityKcalPerKg);
    if (!Number.isFinite(energyDensity) || energyDensity <= 0) {
      throw new BadRequestException('食谱缺少能量密度，无法计算参考报价');
    }

    const { globalConfig, pricingRecipeItems } =
      await this.loadRecipePricingItemsOnly(recipe);
    const minOrderWeightG = Number(globalConfig.minOrderWeightG || 1000);
    const asOf = new Date();
    const benchmarkBirthday = new Date(asOf);
    benchmarkBirthday.setFullYear(benchmarkBirthday.getFullYear() - 3);

    const sizeEstimates = await Promise.all(
      GUEST_BENCHMARKS.map(async (benchmark) => {
        const { dailyIntakeG, mealsPerDay } = computeGuestBenchmarkEnergy(
          benchmark,
          energyDensity,
          benchmarkBirthday,
        );
        const perMealG = Math.max(30, Math.round(dailyIntakeG / mealsPerDay));

        const cycles = await Promise.all(
          STANDARD_CYCLE_DAYS.map((days) =>
            this.evaluateStandardCycleTier({
              days,
              dailyIntakeG,
              mealsPerDay,
              perMealG,
              minOrderWeightG,
              recipe,
              pricingRecipeItems,
              globalConfig,
              includeIngredientDetails: true,
            }),
          ),
        );

        return {
          sizeCategory: benchmark.sizeCategory,
          label: benchmark.label,
          approxWeightText: benchmark.approxWeightText,
          weightKg: benchmark.weightKg,
          mealsPerDay,
          dailyIntakeG: perMealG * mealsPerDay,
          rawDailyIntakeG: dailyIntakeG,
          perMealG,
          minOrderWeightG,
          cycles,
        };
      }),
    );

    const activeSize = dto.sizeCategory ?? 'SMALL';
    return {
      recipeId: recipe.id,
      activeSize,
      minOrderWeightG,
      energyDensityKcalPerKg: energyDensity,
      cycle15DiscountRate: normalizeCycleDiscountRate(
        globalConfig.cycle15DiscountRate,
        DEFAULT_CYCLE_15_DISCOUNT_RATE,
      ),
      cycle30DiscountRate: normalizeCycleDiscountRate(
        globalConfig.cycle30DiscountRate,
        DEFAULT_CYCLE_30_DISCOUNT_RATE,
      ),
      disclaimer:
        '按 3 岁健康已绝育成年犬（标准体况、正常活动量、每日 2 餐）估算参考，建档后按爱犬实际需求精准配餐。',
      sizes: sizeEstimates,
    };
  }

  private async resolveGuestVisibleRecipe(
    recipeId: string,
    shareToken?: string | null,
  ) {
    if (this.prisma?.recipe?.findFirst) {
      const latestPublished = await this.prisma.recipe.findFirst({
        where: {
          recipeId,
          status: RecipeStatus.PUBLIC,
          isCustomRecipe: false,
          AND: [
            {
              OR: [
                { seriesId: null },
                {
                  series: {
                    is: {
                      businessStatus: RecipeSeriesBusinessStatus.PUBLIC,
                      status: RecipeSeriesStatus.ACTIVE,
                      deletedAt: null,
                    },
                  },
                },
              ],
            },
          ],
        },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      if (latestPublished && this.recipeRepository.findByIdAndVersion) {
        const published = await this.recipeRepository.findByIdAndVersion(
          recipeId,
          latestPublished.version,
        );
        if (published) {
          return published;
        }
      }
    }

    const recipe = await this.recipeRepository.findById(recipeId);
    if (!recipe || (recipe as any).isCustomRecipe) {
      throw new NotFoundException(`Recipe not found: ${recipeId}`);
    }

    if (recipe.status && recipe.status !== RecipeStatus.PUBLIC) {
      if (!shareToken || !this.prisma?.recipeShareToken?.findFirst) {
        throw new NotFoundException(`Recipe not found: ${recipeId}`);
      }
      const tokenRecord = await this.prisma.recipeShareToken.findFirst({
        where: {
          recipe: { recipeId: recipe.id },
          token: shareToken,
          expiresAt: { gt: new Date() },
        },
      });
      if (!tokenRecord) {
        throw new NotFoundException(`Recipe not found: ${recipeId}`);
      }
    }

    return recipe;
  }

  private async loadRecipePricingContext(recipeId: string) {
    const recipe = await this.recipeRepository.findById(recipeId);
    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${recipeId}`);
    }
    await this.assertRecipeOrderableAsFinishedFood(recipe);
    const { globalConfig, pricingRecipeItems } =
      await this.loadRecipePricingItemsOnly(recipe);
    return { recipe, globalConfig, pricingRecipeItems };
  }

  private async loadRecipePricingItemsOnly(recipe: {
    id: string;
    items?: any[];
  }) {
    const recipeItems = recipe.items || [];
    const ingredientMap = await this.resolveOrderRecipeIngredientMap({
      recipeItems,
      useSupplementProcurementAlternatives: false,
    });
    const prepMethodMap = await this.loadPreparationMethodNameMap(
      recipeItems.map((item) => item.preparationMethod),
    );
    const pricingRecipeItems: PricingRecipeItem[] = recipeItems.map((ri) => {
      const ingredient = ingredientMap.get(ri.ingredientId);
      if (!ingredient) {
        throw new NotFoundException(`Ingredient not found: ${ri.ingredientId}`);
      }
      const prepMethodText =
        resolvePreparationMethodText(ri.preparationMethod, prepMethodMap, {
          preserveUnresolvedLegacy: false,
        }) ?? null;

      return {
        id: (ri as any).id,
        ingredientId: ingredient.id,
        ingredient,
        preparationMethod: prepMethodText,
        ratioPercent: ri.ratioPercent ?? null,
        exampleWeight: ri.exampleWeight ?? null,
        nutrientTargetKey: ri.nutrientTargetKey ?? null,
        nutrientTargetValue: ri.nutrientTargetValue ?? null,
        supplementTargets: ri.supplementTargets ?? null,
      };
    });
    const globalConfig = await this.globalConfigService.getGlobalConfig();
    return { globalConfig, pricingRecipeItems };
  }

  private async computeDogDailyIntakeDetailForRecipe(
    dog: Dog,
    recipe: { energyDensityKcalPerKg?: number | null },
    useBaselineEnergy = false,
  ): Promise<{
    dailyIntakeG: number;
    baselineDailyIntakeG: number;
    finalFoodKcal: number;
    baselineFinalFoodKcal: number;
    energySource: 'PLAN' | 'ALGORITHM';
    planKcal: number | null;
    planMode: string | null;
    planDirection: string | null;
    planStatus: string | null;
  } | null> {
    const weightKg = Number((dog as any)?.currentWeightKg);
    if (
      !dog ||
      !Number.isFinite(weightKg) ||
      weightKg <= 0 ||
      !dog.birthday ||
      typeof recipe?.energyDensityKcalPerKg !== 'number' ||
      !Number.isFinite(recipe.energyDensityKcalPerKg) ||
      recipe.energyDensityKcalPerKg <= 0
    ) {
      return null;
    }

    try {
      const dogCalcResult = calculateDogEnergy(
        dog,
        recipe.energyDensityKcalPerKg,
        await this.loadDogBreed(dog.breedId),
      );
      const baselineFinalFoodKcal = dogCalcResult.finalFoodKcal;
      const baselineDailyIntakeG = calculateDailyIntakeG(
        baselineFinalFoodKcal,
        recipe.energyDensityKcalPerKg,
      );

      if (!this.weightGoalPlanService) {
        return {
          dailyIntakeG: baselineDailyIntakeG,
          baselineDailyIntakeG,
          finalFoodKcal: Math.round(baselineFinalFoodKcal),
          baselineFinalFoodKcal: Math.round(baselineFinalFoodKcal),
          energySource: 'ALGORITHM',
          planKcal: null,
          planMode: null,
          planDirection: null,
          planStatus: null,
        };
      }

      const override = await this.weightGoalPlanService.applyActivePlanOverride(
        dog.id,
        baselineFinalFoodKcal + dogCalcResult.treatDeduction,
        dogCalcResult.treatDeduction,
        {
          treatInputMode: dog.treatInputMode,
          treatLevel: dog.treatLevel,
          manualTreatKcal: dog.manualTreatKcal,
        },
      );
      const activeFinalFoodKcal = useBaselineEnergy
        ? baselineFinalFoodKcal
        : override.finalFoodKcal;
      const dailyIntakeG = calculateDailyIntakeG(
        activeFinalFoodKcal,
        recipe.energyDensityKcalPerKg,
      );

      return {
        dailyIntakeG,
        baselineDailyIntakeG,
        finalFoodKcal: Math.round(activeFinalFoodKcal),
        baselineFinalFoodKcal: Math.round(baselineFinalFoodKcal),
        energySource: override.source,
        planKcal: override.planKcal,
        planMode: override.planMode ?? 'STANDARD',
        planDirection: override.direction ?? null,
        planStatus: override.status ?? null,
      };
    } catch {
      return null;
    }
  }

  private async resolveExpectedDailyIntakeForPricing(
    dto: CreateOrderDraftDto,
    dog: Dog,
    recipe: { id?: string; recipeId?: string; energyDensityKcalPerKg?: number | null },
  ): Promise<number | null> {
    if (dto.useBaselineEnergy === true && dto.repurchaseOrderId) {
      const sourceOrder = await this.orderRepository
        .findById(dto.repurchaseOrderId)
        .catch(() => null);
      if (sourceOrder && sourceOrder.customerId === dto.customerId) {
        const targetVersionId = recipe.id ? String(recipe.id) : '';
        const targetBusinessId = (recipe as any).recipeId
          ? String((recipe as any).recipeId)
          : '';
        const matchesRecipe = (item: OrderItem): boolean => {
          if (!targetVersionId && !targetBusinessId) return true;
          const snapId = item.recipeSnapshot?.id
            ? String(item.recipeSnapshot.id)
            : '';
          const snapBusinessId = (item.recipeSnapshot as any)?.recipeId
            ? String((item.recipeSnapshot as any).recipeId)
            : '';
          if (targetVersionId && snapId === targetVersionId) return true;
          if (
            targetBusinessId &&
            (snapBusinessId === targetBusinessId || snapId === targetBusinessId)
          ) {
            return true;
          }
          if (targetVersionId && snapBusinessId === targetVersionId) return true;
          return false;
        };

        const matchedItem =
          sourceOrder.items?.find(
            (item) => item.dogId === dog.id && matchesRecipe(item),
          ) ??
          sourceOrder.items?.find((item) => matchesRecipe(item)) ??
          (!targetVersionId &&
          !targetBusinessId &&
          (sourceOrder.items?.length ?? 0) === 1
            ? sourceOrder.items?.[0]
            : undefined);
        const prevDaily = Number(matchedItem?.dailyIntakeG);
        if (Number.isFinite(prevDaily) && prevDaily > 0) {
          return prevDaily;
        }
      }
    }
    return this.computeDogDailyIntakeForRecipe(
      dog,
      recipe,
      dto.useBaselineEnergy === true,
    );
  }

  private async computeDogDailyIntakeForRecipe(
    dog: Dog,
    recipe: { energyDensityKcalPerKg?: number | null },
    useBaselineEnergy = false,
  ): Promise<number | null> {
    const detail = await this.computeDogDailyIntakeDetailForRecipe(
      dog,
      recipe,
      useBaselineEnergy,
    );
    return detail ? detail.dailyIntakeG : null;
  }

  private buildDiscountedPricingResult(
    pricing: {
      costIngredients: number;
      costPackaging: number;
      costLabor: number;
      costOverhead: number;
      totalProductCost: number;
      productPrice: number;
      originalProductPrice?: number;
      weightPackagingG?: number;
      parcelWeightsG?: number[];
      parcelCount?: number;
      ingredientDetails?: any[];
      packagingDetails?: any;
      laborDetails?: any;
      overheadDetails?: any;
    },
    shippingFee: number,
    discountResolution: OrderCycleDiscountResolution,
  ) {
    const parcelCount =
      typeof pricing.parcelCount === 'number' && pricing.parcelCount > 0
        ? pricing.parcelCount
        : Array.isArray(pricing.parcelWeightsG) && pricing.parcelWeightsG.length > 0
          ? pricing.parcelWeightsG.length
          : 1;
    const maxParcelCount = MAX_FRESH_FOOD_PARCELS_PER_ORDER;
    const parcelLimitExceeded = parcelCount > maxParcelCount;
    const rate = Number(discountResolution.discountRate || 1.0);
    const originalProductRaw =
      pricing.originalProductPrice !== undefined
        ? pricing.originalProductPrice
        : rate > 0 && rate < 1
          ? pricing.productPrice / rate
          : pricing.productPrice;
    const originalAmountProduct = this.roundMoney(originalProductRaw);
    const originalAmountShipping = this.roundMoney(shippingFee);
    const originalAmountTotal = this.roundMoney(
      originalAmountProduct + originalAmountShipping,
    );
    // 周期折扣（15天/30天）作用于包邮总价（商品原价 + 运费）；
    // 为保证 Order 实体 amountProduct + amountShipping === amountTotal 不变量，
    // 运费按同折扣率折算，分位误差由 amountProduct 吸收。
    const amountTotal =
      rate < 1
        ? this.roundMoney(originalAmountTotal * rate)
        : originalAmountTotal;
    const amountShipping =
      rate < 1
        ? this.roundMoney(originalAmountShipping * rate)
        : originalAmountShipping;
    const amountProduct =
      rate < 1
        ? this.roundMoney(Math.max(0, amountTotal - amountShipping))
        : originalAmountProduct;
    const discountAmount = this.roundMoney(
      Math.max(0, originalAmountTotal - amountTotal),
    );

    return {
      amountProduct,
      originalAmountProduct,
      amountShipping,
      amountTotal,
      originalAmountTotal,
      discountRate: rate,
      discountAmount,
      discountTag: discountResolution.discountTag,
      parcelCount,
      maxParcelCount,
      parcelLimitExceeded,
      pricingBreakdown: {
        costIngredients: pricing.costIngredients,
        costPackaging: pricing.costPackaging,
        costLabor: pricing.costLabor,
        costOverhead: pricing.costOverhead,
        totalProductCost: pricing.totalProductCost,
        productPrice: amountProduct,
        originalProductPrice: originalAmountProduct,
        discountRate: rate,
        discountAmount,
        weightPackagingG: pricing.weightPackagingG,
        ingredientDetails: pricing.ingredientDetails,
        packagingDetails: pricing.packagingDetails,
        laborDetails: pricing.laborDetails,
        overheadDetails: pricing.overheadDetails,
      },
    };
  }

  private async evaluateStandardCycleTier(params: {
    days: number;
    dailyIntakeG: number;
    mealsPerDay: number;
    perMealG: number;
    minOrderWeightG: number;
    recipe: any;
    pricingRecipeItems: PricingRecipeItem[];
    globalConfig: any;
    includeIngredientDetails?: boolean;
  }) {
    const {
      days,
      dailyIntakeG,
      mealsPerDay,
      perMealG,
      minOrderWeightG,
      recipe,
      pricingRecipeItems,
      globalConfig,
      includeIngredientDetails = false,
    } = params;
    const packageSpecG = perMealG;
    const packageCount = mealsPerDay * days;
    const totalGrams = packageSpecG * packageCount;
    const discountRate = resolveConfiguredCycleDiscountRate(days, globalConfig);
    const discountTag = formatCycleDiscountTag(discountRate);
    const minOrderMet = totalGrams >= minOrderWeightG;

    if (!minOrderMet) {
      return {
        days,
        packageSpecG,
        packageCount,
        totalGrams,
        minOrderMet: false,
        shortfallG: Math.max(0, minOrderWeightG - totalGrams),
        discountRate,
        discountTag,
        originalAmountProduct: null,
        amountProduct: null,
        amountShipping: null,
        amountTotal: null,
        originalAmountTotal: null,
        discountAmount: 0,
        perBagPrice: null,
        ...(includeIngredientDetails ? { ingredientDetails: [] } : {}),
      };
    }

    const pricing = await this.pricingService.calculateOrderPrice({
      dog: { mealsPerDay },
      recipe: {
        id: recipe.id,
        productionLossRate: recipe.productionLossRate,
        batchLaborHours: recipe.batchLaborHours || 2.0,
        items: pricingRecipeItems,
      },
      dailyG: dailyIntakeG,
      days,
      discountRate,
      globalConfig,
      totalNetFoodWeightG: totalGrams,
      packagePlan: [{ packageSpecG, packageCount }],
      totalPacks: packageCount,
      singlePackSpecG: packageSpecG,
    });

    const shippingResult =
      await this.shippingService.calculateShippingFeePreview(
        this.buildShippingPreviewInput(
          totalGrams + (pricing.weightPackagingG || 0),
          pricing.parcelWeightsG,
          { shippingTemplateId: null },
        ),
      );

    const summary = this.buildDiscountedPricingResult(
      pricing,
      shippingResult.amountShipping,
      {
        discountRate,
        discountTag,
        eligible: discountRate < 1,
      },
    );

    return {
      days,
      packageSpecG,
      packageCount,
      totalGrams,
      minOrderMet: true,
      shortfallG: 0,
      parcelCount: summary.parcelCount,
      maxParcelCount: summary.maxParcelCount,
      parcelLimitExceeded: summary.parcelLimitExceeded,
      discountRate: summary.discountRate,
      discountTag: summary.discountTag,
      originalAmountProduct: summary.originalAmountProduct,
      amountProduct: summary.amountProduct,
      amountShipping: summary.amountShipping,
      amountTotal: summary.amountTotal,
      originalAmountTotal: summary.originalAmountTotal,
      discountAmount: summary.discountAmount,
      perBagPrice: this.roundMoney(summary.amountTotal / packageCount),
      ...(includeIngredientDetails
        ? { ingredientDetails: pricing.ingredientDetails || [] }
        : {}),
    };
  }

  private async evaluateBoostPlanForUltraSmallDog(params: {
    dailyIntakeG: number;
    mealsPerDay: number;
    perMealG: number;
    minOrderWeightG: number;
    recipe: any;
    pricingRecipeItems: PricingRecipeItem[];
    globalConfig: any;
  }) {
    const {
      dailyIntakeG,
      mealsPerDay,
      perMealG,
      minOrderWeightG,
      recipe,
      pricingRecipeItems,
      globalConfig,
    } = params;
    const minSpec = Math.max(40, perMealG);
    const maxSpec = Math.max(minSpec + 40, 100);
    let packageSpecG = minSpec;
    let packageCount = Math.ceil(minOrderWeightG / minSpec);

    for (let spec = minSpec; spec <= maxSpec; spec += 1) {
      if (minOrderWeightG % spec === 0 && minOrderWeightG / spec <= 35) {
        packageSpecG = spec;
        packageCount = minOrderWeightG / spec;
        break;
      }
    }

    const totalGrams = packageSpecG * packageCount;
    const pricing = await this.pricingService.calculateOrderPrice({
      dog: { mealsPerDay },
      recipe: {
        id: recipe.id,
        productionLossRate: recipe.productionLossRate,
        batchLaborHours: recipe.batchLaborHours || 2.0,
        items: pricingRecipeItems,
      },
      dailyG: dailyIntakeG,
      days: Math.max(1, Math.round(totalGrams / Math.max(1, dailyIntakeG))),
      discountRate: 1.0,
      globalConfig,
      totalNetFoodWeightG: totalGrams,
      packagePlan: [{ packageSpecG, packageCount }],
      totalPacks: packageCount,
      singlePackSpecG: packageSpecG,
    });
    const shippingResult =
      await this.shippingService.calculateShippingFeePreview(
        this.buildShippingPreviewInput(
          totalGrams + (pricing.weightPackagingG || 0),
          pricing.parcelWeightsG,
          { shippingTemplateId: null },
        ),
      );
    const summary = this.buildDiscountedPricingResult(
      pricing,
      shippingResult.amountShipping,
      { discountRate: 1.0, discountTag: '', eligible: false },
    );

    return {
      packageSpecG,
      packageCount,
      totalGrams,
      amountProduct: summary.amountProduct,
      amountShipping: summary.amountShipping,
      amountTotal: summary.amountTotal,
      perBagPrice: this.roundMoney(summary.amountTotal / packageCount),
    };
  }

  /**
   * Compute a recipe's reference price per 100g (shipping included).
   * Used for home showcase and recipe detail reference price display (P0-2).
   *
   * Caliber（2026-11-07 更新）：
   * - 价格来源：原料档案价（2026-11-06「单一来源」起，不再按最近采购价推导）。
   * - 参考量 = globalConfig.minOrderWeightG（起订量），按 **100g/袋标准分装**
   *   （1kg = 10 袋），运费按起订量分摊。真实订单仍按顾客自己的分装算钱。
   * - 只影响展示；参考价与实际首单实测差 <1%，更大的单会更便宜，文案统一用「约」。
   * - pricePer100g = (productPrice + shippingFee) * 100 / referenceWeightG.
   */
  async computeRecipeReferencePrice(
    recipeId: string,
    /**
     * 指定版本时**只**取这个版本（展示哪一条就按哪一条算）。
     * 不传时沿用旧行为：取该 recipeId 的最新版本。
     *
     * 为什么要传：findById 取的是"版本号最大"的行，不过滤状态 ——
     * 某道菜有草稿时，参考价会算到未发布的版本上（首页卡片却是已发布版）。
     */
    version?: number,
  ): Promise<{
    recipeId: string;
    pricePer100g: number;
    amountProduct: number;
    amountShipping: number;
  }> {
    const recipe =
      version !== undefined
        ? await this.recipeRepository.findByIdAndVersion(recipeId, version)
        : await this.recipeRepository.findById(recipeId);
    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${recipeId}`);
    }

    const recipeItems = recipe.items || [];
    const ingredientMap = await this.resolveOrderRecipeIngredientMap({
      recipeItems,
      useSupplementProcurementAlternatives: false,
    });

    const prepMethodMap = await this.loadPreparationMethodNameMap(
      recipeItems.map((item) => item.preparationMethod),
    );

    const pricingRecipeItems: PricingRecipeItem[] = recipeItems.map((ri) => {
      const ingredient = ingredientMap.get(ri.ingredientId);
      if (!ingredient) {
        throw new NotFoundException(`Ingredient not found: ${ri.ingredientId}`);
      }

      const prepMethodText =
        resolvePreparationMethodText(ri.preparationMethod, prepMethodMap, {
          preserveUnresolvedLegacy: false,
        }) ?? null;

      return {
        id: (ri as any).id,
        ingredientId: ingredient.id,
        ingredient,
        preparationMethod: prepMethodText,
        ratioPercent: ri.ratioPercent ?? null,
        exampleWeight: ri.exampleWeight ?? null,
        nutrientTargetKey: ri.nutrientTargetKey ?? null,
        nutrientTargetValue: ri.nutrientTargetValue ?? null,
        supplementTargets: ri.supplementTargets ?? null,
      };
    });

    const globalConfig = await this.globalConfigService.getGlobalConfig();
    const referenceWeightG = globalConfig.minOrderWeightG || 1000;
    const referencePackSpecG = REFERENCE_PACK_SPEC_G;
    const referencePackCount = resolveReferencePackCount(
      referenceWeightG,
      referencePackSpecG,
    );

    const pricing = await this.pricingService.calculateOrderPrice({
      dog: { mealsPerDay: 1 },
      recipe: {
        id: recipe.id,
        productionLossRate: recipe.productionLossRate,
        batchLaborHours: recipe.batchLaborHours || 2.0,
        items: pricingRecipeItems,
      },
      dailyG: referenceWeightG,
      days: 1,
      discountRate: 1.0,
      globalConfig,
      totalNetFoodWeightG: referenceWeightG,
      totalPacks: referencePackCount,
      singlePackSpecG: referencePackSpecG,
    });

    const totalWeightG = referenceWeightG + (pricing.weightPackagingG || 0);
    const shippingResult =
      await this.shippingService.calculateShippingFeePreview(
        this.buildShippingPreviewInput(totalWeightG, pricing.parcelWeightsG, {
          shippingTemplateId: null, // 后台配置的默认运费模板（2026-11-07 起固定走它）
        }),
      );

    const pricePer100g = this.roundMoney(
      ((pricing.productPrice + shippingResult.amountShipping) * 100) /
        referenceWeightG,
    );

    return {
      recipeId,
      pricePer100g,
      amountProduct: this.roundMoney(pricing.productPrice),
      amountShipping: this.roundMoney(shippingResult.amountShipping),
    };
  }

  /**
   * Map PricingBreakdownSnapshot to PriceExplanationDto (Phase 7.2)
   * Read-only presentation mapping - no recalculation, only simple subtraction for marginAmount
   * @param snapshot Pricing breakdown snapshot from order
   * @returns Price explanation DTO or null if snapshot is missing
   */
  mapToPriceExplanation(
    snapshot: PricingBreakdownSnapshot | undefined,
  ): PriceExplanationDto | null {
    if (!snapshot) {
      return null;
    }

    // Simple subtraction: marginAmount = productPrice - totalProductCost
    // No other calculations - all values come directly from snapshot
    const marginAmount = snapshot.productPrice - snapshot.totalProductCost;

    // Static explanation lines (human-readable, no formulas)
    const explanationLines = [
      'Ingredient cost covers fresh meat and vegetables',
      'Packaging includes vacuum bags and labels',
      'Labor covers preparation and cooking',
      'Platform service supports food safety, R&D, and operations',
    ];

    const appliedRate = Number(snapshot.discountRate ?? 1.0);
    const originalProductPrice =
      snapshot.originalProductPrice ?? snapshot.productPrice;
    const originalTotalPrice =
      snapshot.originalTotalPrice ??
      Math.round((originalProductPrice + snapshot.shippingFee) * 100) / 100;
    const discountAmount =
      snapshot.discountAmount ??
      Math.max(
        0,
        Math.round((originalTotalPrice - snapshot.totalPrice) * 100) / 100,
      );

    return {
      productPrice: snapshot.productPrice,
      ...(appliedRate < 1
        ? {
            originalProductPrice,
            discountRate: appliedRate,
            discountAmount,
            originalTotalPrice,
          }
        : {}),
      shippingFee: snapshot.shippingFee,
      totalPrice: snapshot.totalPrice,
      costIngredients: snapshot.costIngredients,
      costPackaging: snapshot.costPackaging,
      costLabor: snapshot.costLabor,
      costOverhead: snapshot.costOverhead,
      marginAmount,
      explanationLines,
    };
  }

  /**
   * Complete order
   * Phase 8.15: Order Completion & Delivery Closure MVP
   * Phase 8.18: Logs status transition to history
   * Transitions SHIPPED → COMPLETED
   * @param orderId Order ID
   * @param actor Who is completing the order (defaults to "admin")
   * @param actorId Actor ID (e.g., adminId)
   * @param metadata Optional metadata for status transition
   * @returns Updated order
   */
  async completeOrder(
    orderId: string,
    actor: 'customer' | 'staff' | 'admin' | 'system' = 'admin',
    actorId?: string | null,
    metadata?: Record<string, any> | null,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const fromStatus = order.status;
    order.markAsCompleted();
    const savedOrder = await this.orderRepository.save(order);

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.COMPLETED,
      actor,
      actorId,
      metadata,
    );

    // 如果本单是"售后重做单"，它的原单也应随之结案，
    // 否则顾客的订单列表里会永远挂着一张"售后中"。
    if (savedOrder.remakeFromOrderId) {
      await this.completeOriginalOrderOfDerivedOrder(
        savedOrder.remakeFromOrderId,
        actorId,
        savedOrder,
        'REMAKE_COMPLETED',
      );
    }

    // 免费补发单同理：补发送达后，顾客那张"售后中"的原单也该结案
    if (savedOrder.reshipFromOrderId) {
      await this.completeOriginalOrderOfDerivedOrder(
        savedOrder.reshipFromOrderId,
        actorId,
        savedOrder,
        'RESHIP_COMPLETED',
      );
    }

    return savedOrder;
  }

  /**
   * 重做单 / 补发单完成时，把对应原单结案。
   *
   * 原单在安排重做（或补发）后一直停留在 AFTERSALE（表示"售后处理中"），
   * 派生单送达并完成后，原单应当随之变成 COMPLETED。
   * 失败只记日志，不阻断派生单本身的完成流程。
   */
  private async completeOriginalOrderOfDerivedOrder(
    originalOrderId: string,
    actorId?: string | null,
    derivedOrder?: Order,
    source = 'REMAKE_COMPLETED',
  ): Promise<void> {
    const isReship = source === 'RESHIP_COMPLETED';
    const tag = isReship ? '[Reship]' : '[Remake]';
    try {
      const original = await this.orderRepository.findById(originalOrderId);
      if (!original) {
        this.logger.warn(
          `${tag} Original order ${originalOrderId} not found when completing ${derivedOrder?.orderNo}`,
        );
        return;
      }
      if (original.status !== OrderStatus.AFTERSALE) {
        // 已结案或已被取消，不重复处理
        return;
      }

      if (!isReship) {
        // 多食谱多笔重做单场景：必须等所有未取消的关联重做单均已完成，且原单当前没有尚未安排重做的新售后申请时，才将原单结案
        if (this.prisma?.order?.count) {
          const unfinishedSiblingCount = await this.prisma.order.count({
            where: {
              remakeFromOrderId: originalOrderId,
              ...(derivedOrder?.id ? { id: { not: derivedOrder.id } } : {}),
              status: {
                notIn: [OrderStatus.COMPLETED, OrderStatus.CANCELLED] as any,
              },
            },
          });
          if (unfinishedSiblingCount > 0) {
            this.logger.log(
              `${tag} Original order ${original.orderNo || original.id} stays AFTERSALE (${unfinishedSiblingCount} sibling remake order(s) still in progress)`,
            );
            return;
          }
        }

        if (
          original.aftersaleType &&
          original.aftersaleType !== AftersaleType.REMAKE
        ) {
          this.logger.log(
            `${tag} Original order ${original.orderNo || original.id} has open ${original.aftersaleType} aftersale, skipping auto-close`,
          );
          return;
        }

        if (
          Array.isArray(original.aftersaleOrderItemIds) &&
          original.aftersaleOrderItemIds.length > 0 &&
          this.prisma?.order?.findMany
        ) {
          const allRemakes = await this.prisma.order.findMany({
            where: {
              remakeFromOrderId: originalOrderId,
              status: { not: OrderStatus.CANCELLED },
            },
            select: { remakeSourceOrderItemIds: true },
          });
          const coveredIds = new Set<string>();
          let coversWholeOrder = false;
          for (const r of allRemakes) {
            const ids: string[] = Array.isArray((r as any).remakeSourceOrderItemIds)
              ? (r as any).remakeSourceOrderItemIds
              : [];
            if (ids.length === 0) {
              coversWholeOrder = true;
            } else {
              ids.forEach((id) => coveredIds.add(String(id)));
            }
          }
          if (!coversWholeOrder) {
            const hasUnhandledItem = original.aftersaleOrderItemIds.some(
              (id) => !coveredIds.has(String(id)),
            );
            if (hasUnhandledItem) {
              this.logger.log(
                `${tag} Original order ${original.orderNo || original.id} has unhandled aftersale items, skipping auto-close`,
              );
              return;
            }
          }
        }
      }

      const fromStatus = original.status;
      original.markAftersaleSettled();
      const savedOriginal = await this.orderRepository.save(original);

      await this.logStatusTransition(
        savedOriginal,
        fromStatus,
        OrderStatus.COMPLETED,
        'system',
        actorId ?? null,
        {
          source,
          ...(isReship
            ? {
                reshipOrderId: derivedOrder?.id,
                reshipOrderNo: derivedOrder?.orderNo,
              }
            : {
                remakeOrderId: derivedOrder?.id,
                remakeOrderNo: derivedOrder?.orderNo,
              }),
        },
      );

      this.logger.log(
        `${tag} Original order ${savedOriginal.orderNo} (${savedOriginal.id}) completed after ${derivedOrder?.orderNo} completed`,
      );
    } catch (error) {
      this.logger.error(
        `${tag} Failed to complete original order ${originalOrderId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Cancel order
   * Phase 8.16: Order Cancellation Workflow
   * Phase 8.18: Logs status transition to history
   * @param orderId Order ID
   * @param reason Cancellation reason
   * @param cancelledBy Who cancelled the order: "customer" | "admin" | "system"
   * @param actorId Actor ID (e.g., customerId, adminId)
   * @returns Updated order
   * @throws NotFoundException if order not found
   * @throws BadRequestException if cancellation is not allowed
   */
  async cancelOrder(
    orderId: string,
    reason: string,
    cancelledBy: 'customer' | 'admin' | 'system',
    actorId?: string | null,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const fromStatus = order.status;

    // Domain method handles all validation and state transitions
    order.cancelOrder(reason, cancelledBy);
    const savedOrder = await this.orderRepository.save(order);

    // Log status transition with cancellation metadata
    const actor: 'customer' | 'staff' | 'admin' | 'system' =
      cancelledBy === 'customer'
        ? 'customer'
        : cancelledBy === 'admin'
          ? 'admin'
          : 'system';

    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.CANCELLED,
      actor,
      actorId,
      {
        reason,
        cancelledBy,
      },
    );

    // 试吃装是现货：取消/超时要把占用的成品库存还回去，
    // 否则货被占着却没人买，库存会越用越少
    await this.releaseTastingPackStockIfNeeded(savedOrder, reason);

    // 兜底释放孤立的 ACTIVE 生产原料预占：若该订单被取消后，某条无采购单挂载的生产预占下
    // 已没有任何待生产/进行中订单，自动释放避免永久锁死可用库存。
    await this.releaseOrphanProductionAllocationsIfNeeded(savedOrder.id);

    return savedOrder;
  }

  private async releaseOrphanProductionAllocationsIfNeeded(
    cancelledOrderId: string,
  ): Promise<void> {
    if (
      typeof this.prisma?.inventoryAllocation?.findMany !== 'function' ||
      typeof this.prisma?.inventoryAllocation?.updateMany !== 'function'
    ) {
      return;
    }

    const allocations = await this.prisma.inventoryAllocation.findMany({
      where: {
        status: 'ACTIVE',
        sourceType: 'PRODUCTION',
        purchaseListId: null,
        sourceOrderIds: { has: cancelledOrderId },
      },
      select: {
        id: true,
        sourceOrderIds: true,
      },
    });

    if (!allocations.length) {
      return;
    }

    const otherOrderIds = Array.from(
      new Set(
        allocations
          .flatMap((allocation: any) => allocation.sourceOrderIds || [])
          .filter((id: string) => id && id !== cancelledOrderId),
      ),
    );
    const activeOtherOrderIds = new Set<string>();
    if (
      otherOrderIds.length > 0 &&
      typeof this.prisma?.order?.findMany === 'function'
    ) {
      const otherOrders = await this.prisma.order.findMany({
        where: {
          id: { in: otherOrderIds },
          status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION'] as any },
        },
        select: { id: true },
      });
      for (const item of otherOrders) {
        activeOtherOrderIds.add(item.id);
      }
    }

    const releasableIds = allocations
      .filter((allocation: any) => {
        const refs: string[] = Array.isArray(allocation.sourceOrderIds)
          ? allocation.sourceOrderIds
          : [];
        return !refs.some(
          (id) => id !== cancelledOrderId && activeOtherOrderIds.has(id),
        );
      })
      .map((allocation: any) => allocation.id);

    if (releasableIds.length > 0) {
      await this.prisma.inventoryAllocation.updateMany({
        where: {
          id: { in: releasableIds },
          status: 'ACTIVE',
        },
        data: {
          status: 'RELEASED',
          releasedAt: new Date(),
        },
      });
      this.logger.log(
        `[OrderService] 订单 ${cancelledOrderId} 取消后自动释放 ${releasableIds.length} 条孤立生产库存预占`,
      );
    }
  }

  /**
   * 校验客户本人对已付款（尚未进入采购）成品鲜食订单发起自助取消退全款的前置条件。
   * 既查订单状态，也查是否已进入采购汇总单（避免 PAID -> PURCHASING 时间差漏网）。
   */
  async prepareCustomerPaidOrderCancel(
    orderId: string,
    customerId: string,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.customerId !== customerId) {
      throw new NotFoundException('Order not found');
    }

    if (
      order.status === OrderStatus.PURCHASING ||
      order.status === OrderStatus.IN_PRODUCTION ||
      order.status === OrderStatus.FREEZING ||
      order.status === OrderStatus.SHIPPED ||
      order.status === OrderStatus.COMPLETED
    ) {
      throw new BadRequestException(
        '订单已开始采购，无法自助取消，请联系客服',
      );
    }

    if (order.status === OrderStatus.AFTERSALE) {
      throw new BadRequestException(
        '订单当前处于售后处理中，无法自助取消，请联系客服',
      );
    }

    if (order.status !== OrderStatus.PAID) {
      throw new InvalidStateTransitionError(
        `Customer cannot self-refund order in status: ${order.status}.`,
      );
    }

    if (
      order.type !== OrderType.FRESH_FOOD &&
      order.type !== OrderType.TASTING_PACK
    ) {
      throw new BadRequestException(
        '当前订单类型暂不支持自助取消，请联系客服处理',
      );
    }

    if (order.type === OrderType.FRESH_FOOD) {
      const { enteredPurchasing } =
        await this.checkFreshFoodEnteredPurchasing(orderId);
      if (enteredPurchasing) {
        throw new BadRequestException(
          '订单已开始采购，无法自助取消，请联系客服',
        );
      }
    } else if (
      typeof this.prisma?.tastingOrderBagAllocation?.findFirst === 'function'
    ) {
      const activeShortfall =
        await this.prisma.tastingOrderBagAllocation.findFirst({
          where: {
            orderId,
            OR: [
              { pendingProductionBags: { gt: 0 } },
              { linkedProductionPlanId: { not: null } },
            ],
          },
          select: { id: true },
        });
      if (activeShortfall) {
        throw new BadRequestException(
          '该试吃装订单已进入补库排产，无法自助取消，请联系客服处理',
        );
      }
    }
    const [refundRecords, offlineRefunds] = await Promise.all([
      this.prisma.orderRefundRecord?.findMany?.({
        where: { orderId },
        select: { success: true, status: true, amount: true },
      }),
      this.prisma.orderOfflineRefund?.findMany?.({
        where: { orderId, voidedAt: null },
        select: { amount: true },
      }),
    ]);

    const activeOfflineRefund = (offlineRefunds ?? []).reduce(
      (sum, item) => sum + Math.abs(this.toNumber(item?.amount)),
      0,
    );
    if (activeOfflineRefund > 0) {
      throw new BadRequestException(
        '该订单已有退款记录，无法自助取消，请联系客服处理',
      );
    }

    const settledOnlineRefund = (refundRecords ?? [])
      .filter((item) => item?.success === true)
      .reduce((sum, item) => sum + Math.abs(this.toNumber(item?.amount)), 0);
    const orderTotal = this.roundMoney(this.toNumber(order.amountTotal));
    if (
      settledOnlineRefund > 0 &&
      settledOnlineRefund + 0.005 < orderTotal
    ) {
      throw new BadRequestException(
        '该订单已有部分退款记录，无法自助取消，请联系客服处理',
      );
    }

    if (
      order.paymentMethod !== 'WECHAT_PAY' ||
      Number(order.amountTotal ?? 0) <= 0
    ) {
      throw new BadRequestException(
        '该订单为线下收款或非微信在线支付订单，无法自动原路退款，请联系客服处理',
      );
    }

    return order;
  }

  /**
   * 复核普通鲜食 PAID 订单是否已拉入采购单（ORDER_DEMAND）或活跃生产占货（PRODUCTION / ACTIVE）。
   */
  async checkFreshFoodEnteredPurchasing(
    orderId: string,
    tx?: Pick<PrismaService, 'purchaseList' | 'inventoryAllocation'>,
  ): Promise<{ enteredPurchasing: boolean }> {
    const db = tx ?? this.prisma;
    const [purchaseList, activeAllocation] = await Promise.all([
      db?.purchaseList?.findFirst?.({
        where: {
          kind: 'ORDER_DEMAND',
          sourceOrderIds: { has: orderId },
        },
        select: { id: true },
      }),
      db?.inventoryAllocation?.findFirst?.({
        where: {
          sourceType: 'PRODUCTION',
          status: 'ACTIVE',
          sourceOrderIds: { has: orderId },
        },
        select: { id: true },
      }),
    ]);
    return { enteredPurchasing: Boolean(purchaseList || activeAllocation) };
  }

  private resolveDefaultOfflineRefundMethod(
    paymentMethod?: string | null,
  ): OfflineRefundMethod {
    switch (paymentMethod) {
      case 'OFFLINE_ALIPAY':
        return 'ALIPAY';
      case 'OFFLINE_CASH':
        return 'CASH';
      case 'OFFLINE_BANK':
        return 'BANK';
      case 'OFFLINE_OTHER':
        return 'OTHER';
      default:
        return 'WECHAT';
    }
  }

  /**
   * 管理员取消订单预检（2026-12-15 统一订单状态机）：
   * 明确当前订单是否可取消、锁死原因、属于 4 种退款联动场景的哪一种及剩余应退金额。
   */
  async getAdminCancelPreview(orderId: string): Promise<{
    cancellable: boolean;
    lockReason: string | null;
    scenario:
      | 'NO_REFUND'
      | 'WECHAT_REFUND'
      | 'ALREADY_REFUNDED'
      | 'OFFLINE_REFUND'
      | 'BLOCKED';
    paidAmount: number;
    refundedAmount: number;
    remainingRefundAmount: number;
    hasPendingRefund: boolean;
    blockReason: string | null;
    defaultRefundMethod: OfflineRefundMethod | null;
    defaultPayerAccount: string | null;
  }> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const [orderMeta, refundRecords, offlineRefunds] = await Promise.all([
      this.prisma?.order?.findUnique?.({
        where: { id: orderId },
        select: { payerAccount: true },
      }),
      this.prisma?.orderRefundRecord?.findMany?.({
        where: { orderId },
        select: { success: true, status: true, amount: true },
      }) ?? [],
      this.prisma?.orderOfflineRefund?.findMany?.({
        where: { orderId, voidedAt: null },
        select: { amount: true },
      }) ?? [],
    ]);

    const isPaid =
      order.status !== OrderStatus.INIT &&
      order.status !== OrderStatus.PENDING_PAYMENT &&
      (Boolean(order.paidAt) ||
        order.paymentStatus === 'SUCCESS' ||
        order.status === OrderStatus.PAID);
    const paidAmount = isPaid
      ? this.roundMoney(this.toNumber(order.amountTotal))
      : 0;
    const settledOnline = refundRecords
      .filter((r) => r?.success === true)
      .reduce((sum, r) => sum + Math.abs(this.toNumber(r?.amount)), 0);
    const hasSuccessOnline = refundRecords.some((r) => r?.success === true);
    const hasPendingRefund = refundRecords.some((r) =>
      ['PENDING', 'PROCESSING'].includes(String(r?.status || '').toUpperCase()),
    );
    const settledOffline = offlineRefunds.reduce(
      (sum, r) => sum + Math.abs(this.toNumber(r?.amount)),
      0,
    );
    const refundedAmount = this.roundMoney(settledOnline + settledOffline);
    const remainingRefundAmount = this.roundMoney(
      Math.max(0, paidAmount - refundedAmount),
    );

    const buildBlocked = (lockReason: string | null, blockReason: string) => ({
      cancellable: false,
      lockReason,
      scenario: 'BLOCKED' as const,
      paidAmount,
      refundedAmount,
      remainingRefundAmount,
      hasPendingRefund,
      blockReason,
      defaultRefundMethod: null,
      defaultPayerAccount: null,
    });

    if (order.status === OrderStatus.CANCELLED) {
      return buildBlocked('订单已取消', '订单已取消，无需重复操作');
    }
    if (order.status === OrderStatus.AFTERSALE) {
      return buildBlocked(
        '订单当前处于售后处理中，请走售后审批流程收口',
        '订单当前处于售后处理中，请走售后审批流程收口',
      );
    }
    if (
      order.type !== OrderType.TASTING_PACK &&
      (order.status === OrderStatus.PURCHASING ||
        order.status === OrderStatus.IN_PRODUCTION ||
        order.status === OrderStatus.FREEZING)
    ) {
      const msg =
        '订单已进入采购/生产流程，不可直接取消；如需退差价请使用退款功能，整单全额退款停单请走售后审批';
      return buildBlocked(msg, msg);
    }
    if (
      order.status === OrderStatus.SHIPPED ||
      order.status === OrderStatus.COMPLETED
    ) {
      const msg =
        '订单已发货或已完成，不可直接取消；如需退款请走售后或底部退款登记';
      return buildBlocked(msg, msg);
    }

    if (
      order.status === OrderStatus.PAID &&
      order.type === OrderType.FRESH_FOOD
    ) {
      const { enteredPurchasing } =
        await this.checkFreshFoodEnteredPurchasing(orderId);
      if (enteredPurchasing) {
        const msg = '订单已拉入采购单或生产库存占用，不可直接取消';
        return buildBlocked(msg, msg);
      }
    }

    if (hasPendingRefund) {
      return buildBlocked(
        null,
        '该订单已有微信退款正在处理中，退款到账后系统将自动取消订单',
      );
    }

    if (
      order.status === OrderStatus.INIT ||
      order.status === OrderStatus.PENDING_PAYMENT ||
      paidAmount <= 0
    ) {
      return {
        cancellable: true,
        lockReason: null,
        scenario: 'NO_REFUND',
        paidAmount,
        refundedAmount,
        remainingRefundAmount: 0,
        hasPendingRefund: false,
        blockReason: null,
        defaultRefundMethod: null,
        defaultPayerAccount: null,
      };
    }

    if (remainingRefundAmount <= 0.005) {
      return {
        cancellable: true,
        lockReason: null,
        scenario: 'ALREADY_REFUNDED',
        paidAmount,
        refundedAmount,
        remainingRefundAmount: 0,
        hasPendingRefund: false,
        blockReason: null,
        defaultRefundMethod: null,
        defaultPayerAccount: null,
      };
    }

    const normalizedMethod = String(order.paymentMethod || '').toUpperCase();
    if (
      (ONLINE_PAYMENT_METHODS as readonly string[]).includes(normalizedMethod)
    ) {
      if (hasSuccessOnline) {
        return buildBlocked(
          null,
          `当前每单仅支持自动发起一次微信原路退款，请先到微信商户平台退完剩余 ¥${remainingRefundAmount.toFixed(2)} 后再处理`,
        );
      }
      return {
        cancellable: true,
        lockReason: null,
        scenario: 'WECHAT_REFUND',
        paidAmount,
        refundedAmount,
        remainingRefundAmount,
        hasPendingRefund: false,
        blockReason: null,
        defaultRefundMethod: null,
        defaultPayerAccount: null,
      };
    }

    if (!isOfflinePaymentMethod(order.paymentMethod)) {
      return buildBlocked(
        null,
        `订单支付方式（${order.paymentMethod || '未记录'}）不支持自动或线下退款，请人工核查处理`,
      );
    }

    if (!order.paidAt) {
      return buildBlocked(
        null,
        '该订单缺少付款时间记录，请先核实收款状态后再办理线下退款并取消',
      );
    }

    return {
      cancellable: true,
      lockReason: null,
      scenario: 'OFFLINE_REFUND',
      paidAmount,
      refundedAmount,
      remainingRefundAmount,
      hasPendingRefund: false,
      blockReason: null,
      defaultRefundMethod: this.resolveDefaultOfflineRefundMethod(
        order.paymentMethod,
      ),
      defaultPayerAccount: resolveFinanceAccount(
        orderMeta?.payerAccount ?? null,
      ),
    };
  }

  /**
   * 管理员统一取消订单（2026-12-15）：
   * 按支付方式与历史退款自动分流四场景，确保钱单一致、回调为准、操作人留痕。
   */
  async adminCancelOrder(
    orderId: string,
    dto: {
      reason: string;
      offlineRefundMethod?: OfflineRefundMethod;
      offlineRefundPayerAccount?: string;
    },
    actorId: string,
    options?: {
      wechatRefundFn?: (input: {
        orderId: string;
        amount: number;
        reason: string;
        adminId: string;
        source: 'ADMIN_CANCEL';
        cancelOrder: boolean;
      }) => Promise<{ status?: string; orderStopped?: boolean }>;
    },
  ): Promise<{
    orderId: string;
    outcome: 'CANCELLED' | 'REFUND_PROCESSING';
    status: OrderStatus;
    refundedAmount: number;
    message: string;
  }> {
    const cleanReason = String(dto?.reason ?? '').trim();
    if (!cleanReason) {
      throw new BadRequestException('请填写取消原因');
    }
    if (cleanReason.length > 200) {
      throw new BadRequestException('取消原因不能超过 200 字');
    }
    const cleanActorId = String(actorId ?? '').trim();
    if (!cleanActorId) {
      throw new BadRequestException('缺少管理员操作人信息');
    }

    const preview = await this.getAdminCancelPreview(orderId);
    if (!preview.cancellable) {
      throw new BadRequestException(
        preview.blockReason || preview.lockReason || '当前订单状态不可取消',
      );
    }

    if (
      preview.scenario === 'NO_REFUND' ||
      preview.scenario === 'ALREADY_REFUNDED'
    ) {
      await this.cancelOrder(orderId, cleanReason, 'admin', cleanActorId);
      await this.prisma?.orderOperationLog
        ?.create?.({
          data: {
            orderId,
            action: 'ADMIN_CANCEL',
            operatorId: cleanActorId,
            reason: cleanReason,
            beforeAmount: preview.paidAmount,
            afterAmount: Math.max(0, preview.paidAmount - preview.refundedAmount),
          },
        })
        .catch((err) =>
          this.logger.warn(
            `[AdminCancel] Failed to write OrderOperationLog for ${orderId}: ${err?.message ?? err}`,
          ),
        );
      return {
        orderId,
        outcome: 'CANCELLED',
        status: OrderStatus.CANCELLED,
        refundedAmount: 0,
        message:
          preview.scenario === 'ALREADY_REFUNDED'
            ? '该单款项已全额退回，已完成订单取消'
            : '订单已取消',
      };
    }

    if (preview.scenario === 'WECHAT_REFUND') {
      if (!options?.wechatRefundFn) {
        throw new BadRequestException('微信退款服务未就绪，请稍后重试');
      }
      const refundResult = await options.wechatRefundFn({
        orderId,
        amount: preview.remainingRefundAmount,
        reason: cleanReason,
        adminId: cleanActorId,
        source: 'ADMIN_CANCEL',
        cancelOrder: true,
      });

      await this.prisma?.orderOperationLog
        ?.create?.({
          data: {
            orderId,
            action: 'ADMIN_CANCEL',
            operatorId: cleanActorId,
            reason: cleanReason,
            beforeAmount: preview.paidAmount,
            afterAmount: 0,
          },
        })
        .catch((err) =>
          this.logger.warn(
            `[AdminCancel] Failed to write OrderOperationLog for ${orderId}: ${err?.message ?? err}`,
          ),
        );

      const isSuccess =
        String(refundResult?.status || '').toUpperCase() === 'SUCCESS' &&
        refundResult?.orderStopped === true;
      if (isSuccess) {
        return {
          orderId,
          outcome: 'CANCELLED',
          status: OrderStatus.CANCELLED,
          refundedAmount: preview.remainingRefundAmount,
          message: '微信原路退款成功，订单已取消',
        };
      }
      const currentOrderRow = await this.prisma?.order?.findUnique?.({
        where: { id: orderId },
        select: { status: true },
      });
      return {
        orderId,
        outcome: 'REFUND_PROCESSING',
        status: (currentOrderRow?.status as OrderStatus) ?? OrderStatus.PAID,
        refundedAmount: 0,
        message: '已提交微信退款，到账后订单将自动取消',
      };
    }

    // Scenario 4: OFFLINE_REFUND — single atomic transaction (3A: exact remaining balance)
    const method = dto.offlineRefundMethod;
    if (
      !method ||
      !['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'].includes(method)
    ) {
      throw new BadRequestException(
        '线下收款订单取消必须选择退款方式（微信转账 / 支付宝 / 银行卡 / 现金 / 其他）',
      );
    }
    const rawAccount = String(dto.offlineRefundPayerAccount ?? '').trim();
    const payerAccount = rawAccount
      ? normalizeFinanceAccount(rawAccount)
      : (preview.defaultPayerAccount ?? 'PERSONAL_WECHAT');

    const orderEntity = await this.orderRepository.findById(orderId);
    if (!orderEntity) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const refundedAtKey = TimezoneUtil.shanghaiDateKey(new Date());
    const allowedOfflineCancelStatuses: OrderStatus[] =
      orderEntity.type === OrderType.TASTING_PACK
        ? [
            OrderStatus.PAID,
            OrderStatus.PURCHASING,
            OrderStatus.IN_PRODUCTION,
            OrderStatus.FREEZING,
          ]
        : [OrderStatus.PAID];
    const fromStatusForCancel = orderEntity.status;
    const refundAmount = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claimed = await tx.order.updateMany({
        where: {
          id: orderId,
          status:
            orderEntity.type === OrderType.TASTING_PACK
              ? ({ in: allowedOfflineCancelStatuses } as any)
              : (OrderStatus.PAID as any),
        },
        data: {
          status: OrderStatus.CANCELLED,
          cancelledAt: now,
          cancellationReason: cleanReason,
          cancelledBy: 'admin',
        },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('订单状态已变更，当前不可取消');
      }

      const freshOrder = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          status: true,
          type: true,
          amountTotal: true,
          paidAt: true,
          paymentMethod: true,
          payerAccount: true,
        },
      });
      if (!freshOrder) {
        throw new BadRequestException('订单状态已变更，当前不可取消');
      }
      if (freshOrder.type === OrderType.FRESH_FOOD) {
        const { enteredPurchasing } =
          await this.checkFreshFoodEnteredPurchasing(orderId, tx as any);
        if (enteredPurchasing) {
          throw new BadRequestException(
            '订单已拉入采购单或生产库存占用，不可直接取消',
          );
        }
      }

      const agg = await tx.orderOfflineRefund.aggregate({
        where: { orderId, voidedAt: null },
        _sum: { amount: true },
      });
      const alreadyRefunded = Math.abs(this.toNumber(agg?._sum?.amount ?? 0));
      const orderTotal = this.roundMoney(this.toNumber(freshOrder.amountTotal));
      const remaining = this.roundMoney(
        Math.max(0, orderTotal - alreadyRefunded),
      );
      if (remaining <= 0.005) {
        throw new BadRequestException('该订单款项已退完，请刷新后重试');
      }

      const refundNote = `管理员取消订单并全额线下退款：${cleanReason}`.slice(
        0,
        200,
      );
      if (this.orderOfflineRefundService) {
        await this.orderOfflineRefundService.registerInTx(
          tx,
          cleanActorId,
          { ...freshOrder, status: OrderStatus.PAID },
          {
            amount: remaining,
            refundedAt: refundedAtKey,
            method,
            payerAccount,
            note: refundNote,
          },
          { allowFullForCancel: true },
        );
      } else {
        await tx.orderOfflineRefund.create({
          data: {
            orderId,
            amount: remaining,
            refundedAt: TimezoneUtil.parseDateOnly(refundedAtKey),
            method,
            payerAccount,
            note: refundNote,
            proofKeys: [],
            createdById: cleanActorId,
          },
        });
      }

      await tx.orderStatusHistory?.create?.({
        data: {
          orderId,
          fromStatus: fromStatusForCancel,
          toStatus: OrderStatus.CANCELLED,
          actor: 'admin',
          actorId: cleanActorId,
          metadata: {
            reason: cleanReason,
            cancelledBy: 'admin',
            offlineRefundAmount: remaining,
            offlineRefundMethod: method,
            offlineRefundPayerAccount: payerAccount,
          },
        },
      });

      await tx.orderOperationLog?.create?.({
        data: {
          orderId,
          action: 'ADMIN_CANCEL',
          operatorId: cleanActorId,
          reason: cleanReason,
          beforeAmount: orderTotal,
          afterAmount: 0,
        },
      });

      return remaining;
    });

    await this.releaseTastingPackStockIfNeeded(orderEntity, cleanReason);

    return {
      orderId,
      outcome: 'CANCELLED',
      status: OrderStatus.CANCELLED,
      refundedAmount: refundAmount,
      message: '已登记全额线下退款并取消订单',
    };
  }

  /**
   * 试吃装订单关闭后释放成品库存。
   *
   * 只对试吃装订单生效；释放本身是幂等的（按流水回放），
   * 因此重复调用（例如后台再点一次取消）不会多还库存。
   */
  private async releaseTastingPackStockIfNeeded(
    order: Order,
    reason: string,
  ): Promise<void> {
    if (order.type !== OrderType.TASTING_PACK) return;
    if (!this.tastingRecipeBagStockService && !this.tastingPackStockService) {
      return;
    }

    try {
      if (this.tastingRecipeBagStockService) {
        const result = await this.tastingRecipeBagStockService.releaseForOrder({
          orderId: order.id,
          note: `订单关闭，试吃袋库存退回（${reason}）`,
          operatorId: 'system',
        });
        if (result.releasedBags > 0) {
          this.logger.log(
            `[TastingPack] 订单 ${order.id} 关闭，退回试吃袋 ${result.releasedBags} 袋`,
          );
        }
        return;
      }

      const result = await this.tastingPackStockService!.releaseForOrder({
        orderId: order.id,
        note: `订单关闭，库存退回（${reason}）`,
        operatorId: 'system',
      });
      if (result.released > 0) {
        this.logger.log(
          `[TastingPack] 订单 ${order.id} 关闭，退回库存 ${result.released} 套`,
        );
      }
    } catch (error) {
      this.logger.error(
        `[TastingPack] 订单 ${order.id} 关闭后释放库存失败，需要人工核对库存`,
        error as any,
      );
    }
  }

  /**
   * Get order status history
   * Phase 8.18: Order Status History & Audit Trail
   */
  async getOrderStatusHistory(orderId: string): Promise<OrderStatusHistory[]> {
    return this.statusHistoryRepository.findByOrderId(orderId);
  }

  // ==========================================
  // Admin-only methods for order management
  // ==========================================

  private async expandOrderSearchTerms(keyword?: string): Promise<string[]> {
    const trimmed = keyword?.trim();
    if (!trimmed) {
      return [];
    }

    let expanded: string[] = [];
    try {
      expanded =
        (await this.searchGovernanceService?.expandQuery('ORDER', trimmed)) ??
        [];
    } catch {
      this.logger.warn(
        'Order search governance expansion failed; falling back to original query',
      );
    }

    const seen = new Set<string>();
    return [trimmed, ...expanded]
      .map((term) => term.trim())
      .filter((term) => {
        const normalized = normalizeSearchText(term);
        if (!normalized || seen.has(normalized)) {
          return false;
        }
        seen.add(normalized);
        return true;
      })
      .slice(0, MAX_ORDER_SEARCH_EXPANSION_TERMS);
  }

  private async recordAdminOrderListSearch(
    keyword: string | undefined,
    resultCount: number,
  ) {
    const rawQuery = keyword?.trim();
    if (!rawQuery) {
      return;
    }

    try {
      await this.searchGovernanceService?.recordSearchEvent({
        domain: 'ORDER',
        source: 'ADMIN_ORDER_LIST',
        rawQuery,
        resultCount,
      });
    } catch {
      this.logger.warn('Admin order list search logging failed');
    }
  }

  private getStatusMatchesForOrderSearchTerm(term: string): OrderStatus[] {
    const normalizedTerm = normalizeSearchText(term);
    if (!normalizedTerm) {
      return [];
    }

    return Object.entries(ORDER_STATUS_SEARCH_LABELS)
      .filter(([, labels]) =>
        labels.some((label) => normalizeSearchText(label) === normalizedTerm),
      )
      .map(([status]) => status as OrderStatus);
  }

  private buildOrderKeywordSearchClauses(keywordTerms: string[]) {
    return keywordTerms.flatMap((term) => {
      const clauses: any[] = [
        { id: { contains: term, mode: 'insensitive' } },
        {
          customer: {
            nickname: { contains: term, mode: 'insensitive' },
          },
        },
        {
          customer: {
            phone: { contains: term, mode: 'insensitive' },
          },
        },
        {
          dog: {
            name: { contains: term, mode: 'insensitive' },
          },
        },
      ];

      for (const status of this.getStatusMatchesForOrderSearchTerm(term)) {
        clauses.push({ status });
      }

      return clauses;
    });
  }

  /**
   * List all orders with filtering, pagination, and search
   * Admin-only method for cross-customer order management
   */
  async listAllOrders(params?: {
    customerId?: string;
    status?: OrderStatus | OrderStatus[];
    type?: OrderType;
    keyword?: string;
    startDate?: Date;
    endDate?: Date;
    endDateExclusive?: Date;
    page?: number;
    pageSize?: number;
  }): Promise<{ list: any[]; total: number }> {
    const page = params?.page ?? 1;
    const pageSize = params?.pageSize ?? 20;
    const skip = (page - 1) * pageSize;

    const where: any = {};

    if (params?.customerId) {
      where.customerId = params.customerId;
    }

    if (params?.status) {
      where.status = Array.isArray(params.status)
        ? { in: params.status }
        : params.status;
    }

    if (params?.type) {
      where.type = params.type;
    }

    if (params?.startDate || params?.endDate || params?.endDateExclusive) {
      where.createdAt = {};
      if (params.startDate) {
        where.createdAt.gte = params.startDate;
      }
      if (params.endDate) {
        where.createdAt.lte = params.endDate;
      }
      if (params.endDateExclusive) {
        where.createdAt.lt = params.endDateExclusive;
      }
    }

    const keywordTerms = await this.expandOrderSearchTerms(params?.keyword);
    const keywordClauses = this.buildOrderKeywordSearchClauses(keywordTerms);
    if (keywordClauses.length > 0) {
      where.OR = keywordClauses;
    }

    const [total, list] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        include: {
          items: true,
          customer: {
            select: {
              id: true,
              nickname: true,
              phone: true,
            },
          },
          address: true,
          dog: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: pageSize,
      }),
    ]);
    await this.recordAdminOrderListSearch(params?.keyword, total);

    return { list, total };
  }

  /**
   * Ship order with tracking information
   * Phase 9: Simplified shipping flow
   * Transitions IN_PRODUCTION → SHIPPED
   */
  /**
   * 发货（2026-10-31 改版）。
   *
   * 两种发货类型：
   *   · NORMAL        —— 正常寄快递：必须给快递公司、单号、实际运费
   *   · NOT_REQUIRED  —— 无需发货（自用/内部单）：直接结案，不产生物流信息，
   *                      也不给顾客发发货通知
   */
  /**
   * 发货前硬锁（2026-12-15）：
   * 只要存在 PENDING/PROCESSING 微信退款，或者订单已经全额退完，一律禁止发货（含无需发货结案）。
   */
  async assertNoPendingOrFullWechatRefund(
    orderId: string,
    amountTotal?: number | null,
  ): Promise<void> {
    const [refundRecords, offlineAgg] = await Promise.all([
      this.prisma?.orderRefundRecord?.findMany?.({
        where: {
          orderId,
          OR: [
            { status: { in: ['PENDING', 'PROCESSING'] } },
            { success: true },
          ],
        },
        select: { status: true, success: true, amount: true },
      }) ?? [],
      this.prisma?.orderOfflineRefund?.aggregate?.({
        where: { orderId, voidedAt: null },
        _sum: { amount: true },
      }),
    ]);

    const hasPending = refundRecords.some((rec) =>
      ['PENDING', 'PROCESSING'].includes(String(rec?.status || '').toUpperCase()),
    );
    if (hasPending) {
      throw new BadRequestException(
        '该订单有微信退款正在处理中，禁止发货；请等待退款结果确认',
      );
    }

    const orderTotal = this.toNumber(amountTotal);
    if (orderTotal > 0) {
      const settledOnline = refundRecords
        .filter((rec) => rec?.success === true)
        .reduce((sum, rec) => sum + Math.abs(this.toNumber(rec?.amount)), 0);
      const settledOffline = Math.abs(
        this.toNumber(offlineAgg?._sum?.amount ?? 0),
      );
      if (settledOnline + settledOffline + 0.005 >= orderTotal) {
        throw new BadRequestException('该订单已全额退款，禁止发货');
      }
    }
  }

  async shipOrder(
    orderId: string,
    options: {
      shippingType?: 'NORMAL' | 'NOT_REQUIRED';
      trackingNumber?: string;
      carrierCode?: string;
      actualShippingFee?: number | null;
      /** 发货人手选泡沫箱原料 ID；不传按总重自动推荐 */
      boxIngredientId?: string | null;
      /** 小程序发货要求先验存根（2026-11-10 硬锁） */
      enforceWaybillCheck?: boolean;
    },
    actorId?: string | null,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    await this.assertNoPendingOrFullWechatRefund(order.id, order.amountTotal);

    const fromStatus = order.status;
    const shippingType =
      options.shippingType === 'NOT_REQUIRED' ? 'NOT_REQUIRED' : 'NORMAL';

    if (shippingType === 'NOT_REQUIRED') {
      // 先校验订单状态合法性（防非法状态提前核销库存），再核销试吃袋并保存
      order.markAsNoShippingRequired();
      if (
        order.type === OrderType.TASTING_PACK &&
        this.tastingRecipeBagStockService
      ) {
        await this.tastingRecipeBagStockService.consumeOnShipment({
          orderId: order.id,
          operatorId: actorId ?? null,
        });
      }
      const savedOrder = await this.orderRepository.save(order);

      await this.logStatusTransition(
        savedOrder,
        fromStatus,
        OrderStatus.COMPLETED,
        'admin',
        actorId,
        { shippingType },
      );

      // 自用单不寄快递，自然也不该给顾客发「已发货」通知
      return savedOrder;
    }

    const trackingNumber = String(options.trackingNumber || '').trim();
    const carrierCode = String(options.carrierCode || '').trim();

    // 发货硬锁：验过存根才允许发（小程序来的请求才要求，后台网页不受影响）
    await enforceWaybillLock(this.waybillReceiptGuard, {
      enabled: options.enforceWaybillCheck === true,
      orderIds: [order.id],
      trackingNumber,
    });

    // 先校验订单状态及运单号/承运商合法性，再核销 100g 试吃袋（避免校验抛错时库存已永久扣减）
    order.markAsShipped(trackingNumber, carrierCode);
    if (
      order.type === OrderType.TASTING_PACK &&
      this.tastingRecipeBagStockService
    ) {
      await this.tastingRecipeBagStockService.consumeOnShipment({
        orderId: order.id,
        operatorId: actorId ?? null,
      });
    }
    const savedOrder = await this.orderRepository.save(order);

    const actualShippingFee = options.actualShippingFee;
    if (typeof actualShippingFee === 'number' && Number.isFinite(actualShippingFee)) {
      // 存成两位小数的字符串，避开浮点误差
      await this.prisma.order.update({
        where: { id: savedOrder.id },
        data: { actualShippingFee: actualShippingFee.toFixed(2) },
      });
    }

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.SHIPPED,
      'admin',
      actorId,
      {
        trackingNumber,
        carrierCode,
        ...(typeof actualShippingFee === 'number' ? { actualShippingFee } : {}),
      },
    );

    // 单笔发货同步扣减外包装（泡沫箱 + 保温袋 + 冰袋；试吃装另扣每食谱 1 个鲜食自封袋）
    if (this.packagingConsumption) {
      try {
        await this.packagingConsumption.consumeShippingPackagingForSingleOrder(
          savedOrder.id,
          {
            boxIngredientId: options.boxIngredientId ?? null,
            actorId: actorId ?? null,
          },
        );
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `[OrderService] 单笔发货 ${savedOrder.id} 扣外包装失败`,
          error as any,
        );
        (savedOrder as any).__packagingWarning = `已发货，但包材自动扣减失败：${msg}`;
      }
    }

    await this.sendShippingNotificationSafely(savedOrder.id);
    await this.uploadWechatShippingSafely(savedOrder.id, actorId);

    return savedOrder;
  }

  private async uploadWechatShippingSafely(
    orderId: string,
    actorId?: string | null,
  ): Promise<void> {
    if (!this.wechatShippingUploadService) return;
    let result: { success: boolean; skipped?: boolean; message: string };
    try {
      result = await this.wechatShippingUploadService.uploadForOrder(orderId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result = {
        success: false,
        skipped: false,
        message,
      };
      this.logger.error(
        `[OrderService] 微信发货信息上传失败 order=${orderId}: ${message}`,
      );
    }

    try {
      await this.statusHistoryRepository.append(
        orderId,
        OrderStatus.SHIPPED,
        OrderStatus.SHIPPED,
        'admin',
        actorId ?? null,
        {
          event: 'WECHAT_SHIPPING_UPLOAD',
          success: result.success,
          skipped: Boolean(result.skipped),
          message: result.message,
        },
      );
    } catch (historyError) {
      this.logger.warn(
        `[OrderService] 记录微信发货上传历史失败 order=${orderId}: ${
          historyError instanceof Error
            ? historyError.message
            : String(historyError)
        }`,
      );
    }
  }

  /**
   * 改实际运费（2026-11-07）。
   *
   * 只动 `actual_shipping_fee` 这一列：订单状态、顾客付款、发货通知、
   * 微信发货信息**都不碰**。发货那一刻填错了，就只有这一个救命入口 ——
   * 以前它只在发货那一下可写，发出去就再也改不了（老板 2026-11-07 提出）。
   *
   * 允许改的状态：已发货 / 已完成 / 售后中。未发货的单还没这一列，
   * 已取消的单也不该再改成本。
   */
  async updateActualShippingFee(
    orderId: string,
    actualShippingFee: number,
  ): Promise<{ orderId: string; actualShippingFee: number }> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const editableStatuses: OrderStatus[] = [
      OrderStatus.SHIPPED,
      OrderStatus.COMPLETED,
      OrderStatus.AFTERSALE,
    ];
    if (!editableStatuses.includes(order.status)) {
      throw new BadRequestException('只有已发货的订单才能改实际运费');
    }

    if (!Number.isFinite(actualShippingFee) || actualShippingFee < 0) {
      throw new BadRequestException('实际运费必须是不小于 0 的数字');
    }
    if (
      Math.abs(actualShippingFee - Number(actualShippingFee.toFixed(2))) > 1e-9
    ) {
      throw new BadRequestException('实际运费最多保留两位小数');
    }

    // 存两位小数的字符串，和 shipOrder 同一个口径，避开浮点误差
    const fixed = actualShippingFee.toFixed(2);
    await this.prisma.order.update({
      where: { id: orderId },
      data: { actualShippingFee: fixed },
    });

    this.logger.log(
      `[ActualShippingFee] order ${orderId}: updated to ${fixed}`,
    );

    return { orderId, actualShippingFee: Number(fixed) };
  }

  private async sendShippingNotificationSafely(orderId: string): Promise<void> {
    if (!this.shippingNotificationService) return;

    try {
      await this.shippingNotificationService.sendForOrder(orderId);
    } catch (error) {
      this.logger.error(
        `[ShippingNotification] Failed to send notification for order ${orderId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Confirm payment (admin manual confirmation)
   * Transitions PENDING_PAYMENT → PAID
   */
  async confirmPaymentAdmin(
    orderId: string,
    actorId?: string | null,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const fromStatus = order.status;
    const transactionId = `ADMIN-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    order.recordPayment('ADMIN', transactionId);
    const savedOrder = await this.orderRepository.save(order);

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.PAID,
      'admin',
      actorId,
      { paymentMethod: 'ADMIN', transactionId, confirmedBy: 'admin' },
    );

    await this.onFoodOrderPaid(savedOrder);

    return savedOrder;
  }

  /**
   * Admin confirm offline payment (线下收款确认)
   * 管理员确认用户已通过微信完成线下支付
   *
   * Transitions: PENDING_PAYMENT → PAID
   *
   * @param orderId Order ID
   * @param adminId Admin user ID
   * @param actualAmount Actual payment amount received (optional, for recording discrepancies)
   * @param channel Offline payment channel (defaults to OFFLINE_WECHAT)
   * @returns Updated order with payment tracking fields set
   */
  async confirmOfflinePayment(
    orderId: string,
    adminId: string,
    actualAmount?: number,
    channel: OfflinePaymentChannel = 'OFFLINE_WECHAT',
    account?: string | null,
  ): Promise<Order> {
    const paymentMethod = normalizeOfflinePaymentChannel(channel);
    // 账户和渠道一样，必须在任何写入之前校验：非法值报 400 时订单还没落库。
    const payerAccount = normalizeFinanceAccount(account);

    // 1. Load and validate order
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // 2. Validate order status (must be PENDING_PAYMENT)
    if (order.status !== OrderStatus.PENDING_PAYMENT) {
      throw new BadRequestException(
        `Only PENDING_PAYMENT orders can be confirmed. Current status: ${order.status}`,
      );
    }

    // 3. Generate transaction ID and note
    const transactionId = `OFFLINE_${Date.now()}_${adminId.substring(0, 8)}`;
    let note = '';
    if (actualAmount !== undefined) {
      const diff = actualAmount - order.amountTotal;
      if (Math.abs(diff) > 0.01) {
        note = `实际收款: ¥${actualAmount.toFixed(2)}, 订单金额: ¥${order.amountTotal.toFixed(2)}, 差额: ¥${diff.toFixed(2)}`;
      }
    }

    // 4. Record payment (sets paymentStatus, paidAt, transactionId, paymentMethod, and transitions to PAID)
    const fromStatus = order.status;
    order.recordPayment(paymentMethod, transactionId);
    order.payerAccount = payerAccount;
    const savedOrder = await this.orderRepository.save(order);

    // 5. Log status transition with payment metadata
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.PAID,
      'admin',
      adminId,
      {
        paymentMethod,
        transactionId,
        actualAmount,
        note,
      },
    );

    await this.onFoodOrderPaid(savedOrder);

    return savedOrder;
  }

  /**
   * Start production
   * Phase 9: Simplified production flow
   * Transitions PURCHASING → IN_PRODUCTION
   *
   * Note: This replaces the previous two-step process:
   * - Old: PAID → PURCHASING → IN_PRODUCTION
   * - New: PURCHASING → IN_PRODUCTION (after purchasing completed)
   */
  async startProduction(
    orderId: string,
    actorId?: string | null,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // 试吃装是现货，货已经在库里冻着，不存在"开始生产"这一步。
    // 拦住它是为了避免误操作把现货单拖进采购/生产流程。
    if (order.type === OrderType.TASTING_PACK) {
      throw new BadRequestException(
        '试吃装是现货商品，不需要开始生产；请直接发货',
      );
    }

    const fromStatus = order.status;
    order.transitionTo(OrderStatus.IN_PRODUCTION);
    const savedOrder = await this.orderRepository.save(order);

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.IN_PRODUCTION,
      'admin',
      actorId,
      null,
    );

    return savedOrder;
  }

  /**
   * Get order statistics grouped by status
   * Phase 9: Simplified statistics aligned with e-commerce standards
   */
  async getOrderStats(): Promise<{
    total: number;
    paidOrderCount: number;
    selfUseOrderCount: number;
    todayNew: number;
    todayPaidNew: number;
    todaySelfUseNew: number;
    paidRevenue: number;
    pendingPayment: number;
    paid: number;
    purchasing: number;
    inProduction: number;
    freezing: number;
    shipped: number;
    completed: number;
    cancelled: number;
    aftersale: number;
  }> {
    return this.orderRepository.getStats();
  }

  /**
   * Mark order as freezing (急冻中待发货)
   * Phase 9.1: Freezing status after production photos uploaded
   * @param orderId Order ID
   * @param actorId ID of the staff member performing the action
   */
  async markAsFreezing(
    orderId: string,
    actorId?: string | null,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    const fromStatus = order.status;
    order.markAsFreezing();
    let savedOrder = await this.orderRepository.save(order);

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.FREEZING,
      'staff',
      actorId,
      null,
    );

    if (savedOrder.isSelfUse) {
      savedOrder.markAsNoShippingRequired();
      savedOrder = await this.orderRepository.save(savedOrder);
      await this.logStatusTransition(
        savedOrder,
        OrderStatus.FREEZING,
        OrderStatus.COMPLETED,
        'system',
        actorId ?? null,
        { triggeredBy: 'self_use_auto_complete', source: 'mark_as_freezing' },
      );
    }

    // 手工标记急冻同样触发鲜食内包装扣减（按订单号幂等防重，试吃装内部自动跳过）
    if (this.packagingConsumption) {
      try {
        await this.packagingConsumption.consumeFreshInnerPackagingForOrder(
          savedOrder.id,
          actorId ?? null,
        );
      } catch (pkgErr) {
        this.logger.error(
          `[OrderService] 手工标记急冻 ${savedOrder.id} 扣内包装失败`,
          pkgErr as any,
        );
      }
    }

    return savedOrder;
  }

  /**
   * Apply for aftersale (申请售后)
   * Phase 9.1: Customer applies for aftersale
   * @param orderId Order ID
   * @param customerId Customer ID (for authorization)
   * @param type Type of aftersale (REFUND, REMAKE, COMPLAINT)
   * @param reason Customer reason for aftersale
   * @param photos Optional array of photo URLs
   */
  async getCompensatedOrderItemState(
    order: Pick<Order, 'id' | 'items' | 'amountTotal'>,
  ): Promise<{
    remadeItemIds: Set<string>;
    refundedItemIds: Set<string>;
    activeRemakeCount: number;
  }> {
    const remadeItemIds = new Set<string>();
    const refundedItemIds = new Set<string>();
    const allItemIds = (order.items ?? []).map((it) => it.id);
    let activeRemakeCount = 0;

    if (this.prisma?.order?.findMany) {
      const remakes = await this.prisma.order.findMany({
        where: {
          remakeFromOrderId: order.id,
          status: { not: OrderStatus.CANCELLED },
        },
        select: {
          id: true,
          status: true,
          remakeSourceOrderItemIds: true,
        },
      });
      for (const r of remakes) {
        if ((r as any).status !== OrderStatus.COMPLETED) {
          activeRemakeCount += 1;
        }
        const ids: string[] = Array.isArray((r as any).remakeSourceOrderItemIds)
          ? (r as any).remakeSourceOrderItemIds
          : [];
        if (ids.length === 0) {
          allItemIds.forEach((id) => remadeItemIds.add(id));
        } else {
          ids.forEach((id) => remadeItemIds.add(String(id)));
        }
      }
    }

    if (this.prisma?.orderRefundRecord?.findMany) {
      const refundRecords = await this.prisma.orderRefundRecord.findMany({
        where: { orderId: order.id },
        orderBy: { createdAt: 'desc' },
      });
      let activeSum = 0;
      for (const rec of refundRecords) {
        if (
          rec.success === true ||
          this.isRefundRecordInFlight(rec.status)
        ) {
          activeSum += Math.abs(this.toNumber(rec.amount));
          const ids: string[] = Array.isArray((rec as any).orderItemIds)
            ? (rec as any).orderItemIds
            : [];
          ids.forEach((id) => refundedItemIds.add(String(id)));
        }
      }
      if (
        Number(order.amountTotal ?? 0) > 0 &&
        activeSum + 0.005 >= Number(order.amountTotal)
      ) {
        allItemIds.forEach((id) => refundedItemIds.add(id));
      }
    }

    return { remadeItemIds, refundedItemIds, activeRemakeCount };
  }

  async applyForAftersale(
    orderId: string,
    customerId: string,
    type: any,
    reason: string,
    photos: string[] = [],
    orderItemIds?: string[],
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // Verify ownership
    if (order.customerId !== customerId) {
      throw new BadRequestException(
        'You can only apply for aftersale on your own orders',
      );
    }

    const compensated = await this.getCompensatedOrderItemState(order);
    let effectiveOrderItemIds = orderItemIds;

    if (type === AftersaleType.REMAKE || type === AftersaleType.REFUND) {
      const itemById = new Map((order.items ?? []).map((it) => [it.id, it]));
      if (Array.isArray(orderItemIds) && orderItemIds.length > 0) {
        for (const rawId of orderItemIds) {
          const itemId = String(rawId).trim();
          const dishName =
            itemById.get(itemId)?.recipeSnapshot?.name || itemId;
          if (compensated.remadeItemIds.has(itemId)) {
            throw new BadRequestException(
              `食谱「${dishName}」已安排过售后重做，无法重复申请退款或重做`,
            );
          }
          if (compensated.refundedItemIds.has(itemId)) {
            throw new BadRequestException(
              `食谱「${dishName}」已办理退款，无法重复申请退款或重做`,
            );
          }
        }
      } else if (
        (order.items?.length ?? 0) > 0 &&
        (compensated.remadeItemIds.size > 0 ||
          compensated.refundedItemIds.size > 0)
      ) {
        const remainingIds = (order.items ?? [])
          .map((it) => it.id)
          .filter(
            (id) =>
              !compensated.remadeItemIds.has(id) &&
              !compensated.refundedItemIds.has(id),
          );
        if (remainingIds.length === 0) {
          throw new BadRequestException(
            '该订单所有食谱均已完成售后重做或退款，无法重复提交申请',
          );
        }
        effectiveOrderItemIds = remainingIds;
      }
    }

    // 若原单处于 AFTERSALE，且上一轮局部重做已经在排产/配送中（即上一轮售后已被客服处理，不再是待审挂起态），
    // 允许顾客对本单其余尚未补偿的食谱发起新一轮局部售后
    let allowWhileActiveRemakeInFlight = false;
    if (order.status === OrderStatus.AFTERSALE) {
      const prevItems = Array.isArray(order.aftersaleOrderItemIds)
        ? order.aftersaleOrderItemIds
        : [];
      const prevAlreadyHandledByRemake =
        order.aftersaleType === AftersaleType.REMAKE &&
        compensated.remadeItemIds.size > 0 &&
        (prevItems.length === 0 ||
          prevItems.every((id) => compensated.remadeItemIds.has(id)));
      allowWhileActiveRemakeInFlight = prevAlreadyHandledByRemake;
    }

    const fromStatus = order.status;
    order.applyForAftersale(type, reason, photos, effectiveOrderItemIds, {
      allowWhileActiveRemakeInFlight,
    });
    const savedOrder = await this.orderRepository.save(order);

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      OrderStatus.AFTERSALE,
      'customer',
      customerId,
      {
        type,
        reason,
        photoCount: photos.length,
        orderItemIds: savedOrder.aftersaleOrderItemIds ?? [],
      },
    );

    return savedOrder;
  }

  /**
   * Resolve aftersale (解决售后)
   * Phase 9.1: Admin/staff resolves aftersale request
   * @param orderId Order ID
   * @param resolutionType Type of resolution (refunded, remade, resolved)
   * @param actorId ID of the admin/staff performing the action
   * @param adminNote Optional admin note
   */
  /**
   * 售后「免费重做」：为原单创建一张 0 元重做单。
   *
   * 为什么必须新建一张单，而不是把原单状态改回可生产的状态：
   *   1) 采购清单只收 PAID 订单（purchasing.service.ts）；
   *   2) 生产排产只收 PURCHASING 订单（production.service.ts）；
   *   3) 排产只分配 production_batch_id 为空的条目，而原单条目还挂在上一批上。
   *   → 原地改状态只会停在"生产中"，永远不产出（静默失败）。
   *
   * 新建 0 元单以后，它就是一张普通的 PAID 订单，采购 → 排产 → 发货全流程自动接手；
   * 同时原单的批次、成本、结算历史完整保留，重做率也能直接统计。
   */
  async createRemakeOrderFrom(
    originalOrderId: string,
    actorId: string,
    targetProductionDate: Date,
    orderItemIds?: string[],
  ): Promise<Order> {
    const original = await this.orderRepository.findById(originalOrderId);
    if (!original) {
      throw new NotFoundException(`Order not found: ${originalOrderId}`);
    }
    if (original.status !== OrderStatus.AFTERSALE) {
      throw new BadRequestException('只有售后中的订单可以安排重做');
    }
    if (original.aftersaleType !== AftersaleType.REMAKE) {
      throw new BadRequestException(
        '该售后申请的类型不是「重做」，请选择对应的处理方式',
      );
    }
    if (!original.items || original.items.length === 0) {
      throw new BadRequestException('原订单没有可复制的条目，无法安排重做');
    }

    // 确定本次要重做的食谱明细：
    // 优先级：客服本次指定 orderItemIds → 顾客申请售后勾选的 aftersaleOrderItemIds → 整单全部食谱
    const requestedItemIds =
      Array.isArray(orderItemIds) && orderItemIds.length > 0
        ? Array.from(new Set(orderItemIds.map((id) => String(id).trim()).filter(Boolean)))
        : Array.isArray(original.aftersaleOrderItemIds) &&
            original.aftersaleOrderItemIds.length > 0
          ? Array.from(new Set(original.aftersaleOrderItemIds))
          : original.items.map((it) => it.id);

    const itemById = new Map(original.items.map((it) => [it.id, it]));
    const targetItems: OrderItem[] = [];
    for (const itemId of requestedItemIds) {
      const found = itemById.get(itemId);
      if (!found) {
        throw new BadRequestException('所选重做食谱不属于当前原单，请刷新重试');
      }
      targetItems.push(found);
    }
    if (targetItems.length === 0) {
      throw new BadRequestException('请至少选择 1 道需要重做的食谱');
    }

    // 事务级咨询锁（PostgreSQL 生产环境防并发双击创建两张同菜 0 元重做单；单测无 $queryRaw 时安全跳过）
    if (typeof (this.prisma as any)?.$queryRaw === 'function') {
      try {
        await (this.prisma as any).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${originalOrderId}))`;
      } catch {
        // 非事务上下文或单测环境安全降级
      }
    }

    // 跨方式防呆：已退款（或退款处理中）的食谱严禁再安排免费重做
    const compensated = await this.getCompensatedOrderItemState(original);
    const refundedConflict = targetItems.find((it) =>
      compensated.refundedItemIds.has(it.id),
    );
    if (refundedConflict) {
      const recipeName =
        refundedConflict.recipeSnapshot?.name || refundedConflict.id;
      throw new BadRequestException(
        `食谱「${recipeName}」已办理退款，不可再安排免费重做`,
      );
    }

    // 按食谱维度防重复重做：
    // 允许同一笔多食谱原单针对不同问题食谱分别安排重做，但禁止对已重做过的同一道食谱重复下重做单
    const existingRemakes = this.prisma?.order?.findMany
      ? await this.prisma.order.findMany({
          where: {
            remakeFromOrderId: originalOrderId,
            status: { not: OrderStatus.CANCELLED },
          },
          select: {
            id: true,
            orderNo: true,
            remakeSourceOrderItemIds: true,
          },
        })
      : await (async () => {
          const single = await this.prisma?.order?.findFirst?.({
            where: { remakeFromOrderId: originalOrderId },
            select: { id: true, orderNo: true },
          });
          return single ? [{ ...single, remakeSourceOrderItemIds: [] }] : [];
        })();

    for (const existing of existingRemakes) {
      const coveredIds: string[] = Array.isArray(
        (existing as any).remakeSourceOrderItemIds,
      )
        ? (existing as any).remakeSourceOrderItemIds
        : [];
      // 历史整单重做单（remakeSourceOrderItemIds 为空）覆盖原单所有明细
      if (coveredIds.length === 0) {
        throw new BadRequestException(
          `该订单已安排过重做（重做单 ${existing.orderNo || existing.id}），请勿重复操作`,
        );
      }
      const coveredSet = new Set(coveredIds);
      const duplicateItem = targetItems.find((it) => coveredSet.has(it.id));
      if (duplicateItem) {
        const recipeName = duplicateItem.recipeSnapshot?.name || duplicateItem.id;
        throw new BadRequestException(
          `食谱「${recipeName}」已安排过重做（重做单 ${existing.orderNo || existing.id}），请勿重复操作`,
        );
      }
    }

    const now = new Date();
    const remakeOrderId = randomUUID();
    const isPartialRemake = targetItems.length < original.items.length;

    // 仅复制勾选的问题食谱条目：新条目的 productionBatchId 天然为空，可被正常分配到新批次。
    // recipeSnapshot 一并复制 —— 重做的语义是"同样的东西再做一份"，
    // 即使食谱此后改过版本，也要还原原单当时的那一版。
    const remakeItems = targetItems.map(
      (item) =>
        new OrderItem(
          randomUUID(),
          remakeOrderId,
          item.dogId ?? null,
          item.recipeSnapshot,
          item.quantityG,
          item.packageCount,
          item.packageSpecG,
          item.customRequirements ?? null,
          item.dailyIntakeG,
          item.vacuumBagSpec ?? null,
          null, // productionBatchId：新条目，可被分配
          null, // allocatedAt
          item.packagePlan ?? null,
          item.cookingMethod ?? null,
        ),
    );

    // 为重做单生成仅包含被重做食谱的专属 0 元定价/原料快照，彻底杜绝日采清单把未重做菜品的共用食材和补剂算进来
    let remakePricingSnapshot: PricingBreakdownSnapshot | undefined = undefined;
    if (original.pricingBreakdownSnapshot) {
      const origSnap = original.pricingBreakdownSnapshot;
      const origDetails = Array.isArray(origSnap.ingredientDetails)
        ? origSnap.ingredientDetails
        : [];
      let scopedDetails = origDetails;
      if (isPartialRemake && origDetails.length > 0) {
        const targetIdSet = new Set(targetItems.map((it) => it.id));
        if (
          origDetails.some(
            (d: any) => typeof d?.orderItemId === 'string' && d.orderItemId,
          )
        ) {
          scopedDetails = origDetails.filter(
            (d: any) =>
              !d?.orderItemId || targetIdSet.has(String(d.orderItemId)),
          );
        } else {
          const calcWeight = (oItem: any, sItem: any): number => {
            const qtyG = Math.max(0, Number(oItem?.quantityG) || 0);
            const loss =
              Number(oItem?.recipeSnapshot?.production_loss_rate) > 0
                ? Number(oItem.recipeSnapshot.production_loss_rate)
                : 1.05;
            const t = String(sItem?.ingredient_type || 'FOOD').toUpperCase();
            const amtG = Number(sItem?.amount_g ?? sItem?.amountG ?? 0);
            const ratio = Number(
              sItem?.ratio_percent ?? sItem?.ratioPercent ?? 0,
            );
            if (t === 'SUPPLEMENT') {
              if (Number.isFinite(amtG) && amtG > 0) return amtG * loss;
              if (Number.isFinite(ratio) && ratio > 0 && qtyG > 0)
                return qtyG * (ratio / 100) * loss;
              return qtyG > 0 ? qtyG * loss : 1;
            }
            if (Number.isFinite(ratio) && ratio > 0 && qtyG > 0)
              return qtyG * (ratio / 100) * loss;
            if (Number.isFinite(amtG) && amtG > 0) return amtG * loss;
            return qtyG > 0 ? qtyG * loss : 1;
          };
          const targetDemand = new Map<string, number>();
          for (const tItem of targetItems) {
            for (const sItem of (tItem.recipeSnapshot as any)?.items || []) {
              const ingId = sItem?.ingredient_id || sItem?.ingredientId;
              if (!ingId) continue;
              targetDemand.set(
                ingId,
                (targetDemand.get(ingId) ?? 0) + calcWeight(tItem, sItem),
              );
            }
          }
          const origDemand = new Map<string, number>();
          for (const oItem of original.items) {
            for (const sItem of (oItem.recipeSnapshot as any)?.items || []) {
              const ingId = sItem?.ingredient_id || sItem?.ingredientId;
              if (!ingId) continue;
              origDemand.set(
                ingId,
                (origDemand.get(ingId) ?? 0) + calcWeight(oItem, sItem),
              );
            }
          }
          scopedDetails = [];
          for (const d of origDetails) {
            const ingId = d?.ingredientId;
            if (!ingId) continue;
            const remW = targetDemand.get(ingId) ?? 0;
            if (remW <= 0) continue;
            const totW = origDemand.get(ingId) ?? remW;
            const share = totW > 0 ? Math.min(1, remW / totW) : 1;
            scopedDetails.push({
              ...d,
              amount: Number(d.amount || 0) * share,
              ...(d.netAmount !== undefined
                ? { netAmount: Number(d.netAmount || 0) * share }
                : {}),
              ...(d.purchaseAmount !== undefined
                ? { purchaseAmount: Number(d.purchaseAmount || 0) * share }
                : {}),
              cost: Number(d.cost || 0) * share,
            });
          }
        }
      }
      const origTotalWeightG = (original.items ?? []).reduce(
        (s, it) => s + Number(it.quantityG || 0),
        0,
      );
      const weightShare =
        origTotalWeightG > 0
          ? Math.min(
              1,
              targetItems.reduce((s, it) => s + Number(it.quantityG || 0), 0) /
                origTotalWeightG,
            )
          : 1;
      remakePricingSnapshot = new PricingBreakdownSnapshot(
        this.roundMoney(Number(origSnap.costIngredients || 0) * weightShare),
        this.roundMoney(Number(origSnap.costPackaging || 0) * weightShare),
        this.roundMoney(Number(origSnap.costLabor || 0) * weightShare),
        this.roundMoney(Number(origSnap.costOverhead || 0) * weightShare),
        this.roundMoney(Number(origSnap.totalProductCost || 0) * weightShare),
        0,
        0,
        0,
        origSnap.shippingTemplateId ?? null,
        'aftersaleRemake_v2',
        now,
        origSnap.ingredientPriceVersionHash ?? null,
        scopedDetails,
        0,
        1,
        0,
        0,
        remakeItems.map((ri) => ({
          orderItemId: ri.id,
          recipeId: String(
            (ri.recipeSnapshot as any)?.recipeId ?? ri.recipeSnapshot?.id ?? '',
          ),
          recipeName: String(ri.recipeSnapshot?.name ?? ''),
          quantityG: ri.quantityG,
          packageCount: ri.packageCount,
          packageSpecG: ri.packageSpecG,
          baseProductPrice: 0,
          shippingShare: 0,
          itemOriginalTotal: 0,
          discountRate: 1,
          discountTag: '',
          discountAmount: 0,
          itemDisplayTotal: 0,
        })),
      );
    }

    const remakeOrder = new Order(
      remakeOrderId,
      original.customerId,
      OrderStatus.PAID, // 从 PAID 进入，才会被采购清单接手
      original.type,
      now,
      targetProductionDate,
      targetProductionDate,
      0, // amountProduct
      0, // amountShipping
      0, // amountTotal
      remakeItems,
      undefined, // totalAmount
      remakePricingSnapshot,
      original.dogId,
      original.addressId,
    );

    // 0 元单：状态要与 PAID 自洽，但不产生真实支付流水
    remakeOrder.paymentStatus = 'SUCCESS';
    remakeOrder.paidAt = now;
    remakeOrder.paymentMethod = null;
    remakeOrder.requiresSousVide = Boolean(original.requiresSousVide);
    remakeOrder.shippingAddressSnapshot =
      original.shippingAddressSnapshot ?? null;
    remakeOrder.remakeFromOrderId = original.id;
    remakeOrder.remakeSourceOrderItemIds = targetItems.map((it) => it.id);
    const dishNames = targetItems
      .map((it) => it.recipeSnapshot?.name)
      .filter(Boolean)
      .join('、');
    remakeOrder.adminRemark = isPartialRemake
      ? `售后局部重做单（原单 ${original.orderNo || original.id}，重做 ${targetItems.length}/${original.items.length} 道：${dishNames}）`
      : `售后重做单（原单 ${original.orderNo || original.id}）`;

    await this.orderRepository.save(remakeOrder);

    await this.logStatusTransition(
      remakeOrder,
      OrderStatus.PAID,
      OrderStatus.PAID,
      'admin',
      actorId,
      {
        source: isPartialRemake ? 'AFTERSALE_PARTIAL_REMAKE' : 'AFTERSALE_REMAKE',
        originalOrderId: original.id,
        originalOrderNo: original.orderNo,
        remakeSourceOrderItemIds: remakeOrder.remakeSourceOrderItemIds,
      },
    );

    this.logger.log(
      `[Remake] Created remake order ${remakeOrder.orderNo} (${remakeOrder.id}) for original ${original.orderNo} (${original.id}), items=${remakeItems.length}/${original.items.length}, targetProductionDate=${targetProductionDate.toISOString()}`,
    );

    return remakeOrder;
  }

  /** 管理员未指定制作日时的兜底：次日 */
  private resolveDefaultRemakeProductionDate(): Date {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const y = tomorrow.getFullYear();
    const m = String(tomorrow.getMonth() + 1).padStart(2, '0');
    const d = String(tomorrow.getDate()).padStart(2, '0');
    return new Date(`${y}-${m}-${d}T00:00:00`);
  }

  /**
   * 售后「免费补发」：为原单创建一张 0 元的现货补发单。
   *
   * 为什么必须新建一张单，而不是把原单重新发一次货：
   *   1) 原单的快递单号、发货时间、结算记录是履约历史，改掉就没法对账；
   *   2) 仓库需要一张"待发货"的单据才能拣货、打单、填快递单号；
   *   3) 补发是一次独立的实物出库，必须单独占用/扣减成品库存。
   *
   * 与「重做」的区别：重做单从 PAID 进采购 → 排产 → 生产；
   * 补发单是现货，直接从试吃装成品库存再取 N 套，所以这里要显式扣库存。
   *
   * 库存不够时**直接失败**：宁可让客服先去备货，也不能让账面上的货变成负数，
   * 否则之后每次盘库都会对不上，而且分不清是哪一次超卖造成的。
   *
   * @param options.sets   补发套数，默认与原单相同；允许只补一部分（1..原单套数）
   * @param options.reason 补发原因，记在补发单备注与原单售后说明上
   */
  async createReshipOrderFrom(
    originalOrderId: string,
    actorId: string,
    options: { sets?: number; reason?: string } = {},
  ): Promise<Order> {
    const original = await this.orderRepository.findById(originalOrderId);
    if (!original) {
      throw new NotFoundException(`Order not found: ${originalOrderId}`);
    }
    if (original.type !== OrderType.TASTING_PACK) {
      throw new BadRequestException(
        '免费补发只适用于试吃装（现货）订单；鲜食订单请使用「安排重做」',
      );
    }
    if (original.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('已取消的订单不能补发');
    }
    if (
      !original.shippedAt ||
      ![
        OrderStatus.SHIPPED,
        OrderStatus.COMPLETED,
        OrderStatus.AFTERSALE,
      ].includes(original.status)
    ) {
      throw new BadRequestException('仅已发货的试吃装订单支持创建免费补发单');
    }
    if (!original.items || original.items.length === 0) {
      throw new BadRequestException('原订单没有可补发的条目');
    }

    const sourceItem = original.items.find(
      (item) => !!item.tastingPackId,
    ) as OrderItem | undefined;
    if (!sourceItem || !sourceItem.tastingPackId) {
      throw new BadRequestException(
        '原订单上找不到试吃装商品，无法补发（请检查订单数据）',
      );
    }

    const snapshot = (sourceItem.recipeSnapshot ?? {}) as any;
    const dishCount = Array.isArray(snapshot.dishes) ? snapshot.dishes.length : 0;
    const bagsPerRecipe = Number(snapshot.bagsPerRecipe);
    const packSpecG = Number(snapshot.packSpecG);
    if (
      dishCount <= 0 ||
      !Number.isFinite(bagsPerRecipe) ||
      bagsPerRecipe <= 0 ||
      !Number.isFinite(packSpecG) ||
      packSpecG <= 0
    ) {
      throw new BadRequestException(
        '原订单的试吃装快照不完整，无法推算补发数量（请检查订单数据）',
      );
    }

    const packsPerSet = dishCount * bagsPerRecipe;
    const originalSets = Math.round(sourceItem.packageCount / packsPerSet);
    if (!Number.isInteger(originalSets) || originalSets <= 0) {
      throw new BadRequestException(
        '原订单的试吃装数量异常，无法推算补发套数（请检查订单数据）',
      );
    }

    const sets = options.sets === undefined ? originalSets : Number(options.sets);
    if (!Number.isInteger(sets) || sets <= 0) {
      throw new BadRequestException('补发套数必须是大于 0 的整数');
    }
    if (sets > originalSets) {
      throw new BadRequestException(
        `补发套数不能超过原单套数（原单 ${originalSets} 套，本次填写 ${sets} 套）`,
      );
    }

    // 防重复：数据库的部分唯一索引之外，先给出可读的错误提示。
    // 只看"还有效"的补发单 —— 取消掉的补发单没寄出去，不该挡着重新补发。
    const existingReship = await this.prisma.order.findFirst({
      where: {
        reshipFromOrderId: originalOrderId,
        status: { not: OrderStatus.CANCELLED },
      },
      select: { id: true, orderNo: true },
    });
    if (existingReship) {
      throw new BadRequestException(
        `该订单已补发过（补发单 ${
          existingReship.orderNo || existingReship.id
        }），请勿重复操作`,
      );
    }

    if (!this.tastingRecipeBagStockService && !this.tastingPackStockService) {
      throw new BadRequestException('试吃装库存服务不可用，暂时无法补发');
    }

    const reasonText = (options.reason ?? '').trim() || '免费补发';
    const now = new Date();
    const reshipOrderId = randomUUID();
    const snapDishes = Array.isArray((sourceItem.recipeSnapshot as any)?.dishes)
      ? ((sourceItem.recipeSnapshot as any).dishes as Array<{ recipeId: string }>)
      : [];
    const dishRecipeIds = snapDishes.map((d) => d.recipeId).filter(Boolean);

    let promisedShippingDate: Date | null = null;
    let targetProductionDate: Date | null = null;
    let weightedUnitCost: number | null = null;

    if (this.tastingRecipeBagStockService && dishRecipeIds.length > 0) {
      const estimate =
        await this.tastingRecipeBagStockService.computeSmartShippingEstimate({
          recipeIds: dishRecipeIds,
          sets,
          bagsPerRecipe,
        });
      promisedShippingDate = TimezoneUtil.parseDateOnly(
        estimate.estimatedShippingDate,
      );
      targetProductionDate = estimate.targetProductionDate;
    } else if (this.tastingPackStockService) {
      const reservation = await this.tastingPackStockService.reserveForOrder({
        tastingPackId: sourceItem.tastingPackId,
        sets,
        orderId: reshipOrderId,
        operatorId: actorId,
      });
      weightedUnitCost = reservation.weightedUnitCost;
    }

    try {
      const totalPacks = packsPerSet * sets;
      const quantityG = totalPacks * packSpecG;

      const reshipItem = new OrderItem(
        randomUUID(),
        reshipOrderId,
        sourceItem.dogId ?? null,
        sourceItem.recipeSnapshot,
        quantityG,
        totalPacks,
        packSpecG,
        sourceItem.customRequirements ?? null,
        null,
        sourceItem.vacuumBagSpec ?? null,
        null,
        null,
        [{ packageSpecG: packSpecG, packageCount: totalPacks }],
        null,
        sourceItem.tastingPackId,
      );

      const reshipOrder = new Order(
        reshipOrderId,
        original.customerId,
        OrderStatus.PAID,
        OrderType.TASTING_PACK,
        now,
        targetProductionDate,
        null,
        0,
        0,
        0,
        [reshipItem],
        undefined,
        undefined,
        original.dogId,
        original.addressId,
      );
      reshipOrder.promisedShippingDate = promisedShippingDate;

      // 0 元单：状态要与 PAID 自洽，但不产生真实支付流水
      reshipOrder.paymentStatus = 'SUCCESS';
      reshipOrder.paidAt = now;
      reshipOrder.paymentMethod = 'RESHIP';
      reshipOrder.shippingAddressSnapshot =
        original.shippingAddressSnapshot ?? null;
      reshipOrder.reshipFromOrderId = original.id;
      reshipOrder.adminRemark = `试吃装补发单（原单 ${
        original.orderNo || original.id
      }）：${reasonText}`;

      try {
        await this.orderRepository.save(reshipOrder);
      } catch (saveError) {
        // 两个客服同时点补发时，上面那次"查有没有补发过"可能都读到空，
        // 最终由数据库的部分唯一索引兜住。这里把它翻译成能看懂的话，
        // 而不是把一个 Prisma 报错抛到后台页面上。
        if (
          saveError instanceof Prisma.PrismaClientKnownRequestError &&
          saveError.code === 'P2002'
        ) {
          throw new BadRequestException(
            '该订单刚刚已被补发过（可能是另一位同事同时操作），请刷新后查看补发单',
          );
        }
        throw saveError;
      }

      // 先落库 reshipOrder 再写 tasting_order_bag_allocation（外键约束），并根据加锁结果校准 ETA
      if (this.tastingRecipeBagStockService && dishRecipeIds.length > 0) {
        const reserveResult =
          await this.tastingRecipeBagStockService.reserveAndRecordShortfall({
            orderId: reshipOrderId,
            recipeIds: dishRecipeIds,
            sets,
            bagsPerRecipe,
            reason: 'RESHIP_RESERVE',
            operatorId: actorId,
          });
        if (reserveResult.hasShortfall && !reshipOrder.targetProductionDate) {
          const fallbackProdDate = TimezoneUtil.calculateProductionDate(now);
          reshipOrder.targetProductionDate = fallbackProdDate;
          reshipOrder.promisedShippingDate = new Date(
            fallbackProdDate.getTime() + 86400 * 1000,
          );
          await this.orderRepository.save(reshipOrder);
        }
      }

      // 原单还在售后中（顾客申请过售后）时，这次补发就是它的处理结果：
      // 记录处理方式，并让原单继续停在 AFTERSALE，等补发单送达后自动结案。
      // 原单已经结束（客服主动补发）时不动原单状态，只留补发关系。
      if (original.status === OrderStatus.AFTERSALE) {
        const fromStatus = original.status;
        original.aftersaleType = AftersaleType.RESHIP;
        original.aftersaleReason = reasonText;
        await this.orderRepository.save(original);
        await this.logStatusTransition(
          original,
          fromStatus,
          fromStatus,
          'admin',
          actorId,
          {
            source: 'AFTERSALE_RESHIP',
            reshipOrderId: reshipOrder.id,
            reshipOrderNo: reshipOrder.orderNo,
            reshipSets: sets,
          },
        );
      }

      await this.logStatusTransition(
        reshipOrder,
        OrderStatus.PAID,
        OrderStatus.PAID,
        'admin',
        actorId,
        {
          source: 'AFTERSALE_RESHIP',
          originalOrderId: original.id,
          originalOrderNo: original.orderNo,
          sets,
          reason: reasonText,
        },
      );

      await this.onFoodOrderPaid(reshipOrder);

      this.logger.log(
        `[Reship] Created tasting-pack reship order ${reshipOrder.orderNo} (${reshipOrder.id}) for original ${original.orderNo} (${original.id}), sets=${sets}, weightedUnitCost=${weightedUnitCost}`,
      );

      return reshipOrder;
    } catch (error) {
      // 补发单没落库就把库存还回去，否则货被占住了、单子却不存在
      try {
        if (this.tastingRecipeBagStockService && dishRecipeIds.length > 0) {
          await this.tastingRecipeBagStockService.releaseForOrder({
            orderId: reshipOrderId,
            note: '补发单创建失败，试吃袋库存退回',
            operatorId: 'system',
          });
        } else if (this.tastingPackStockService) {
          await this.tastingPackStockService.releaseForOrder({
            orderId: reshipOrderId,
            note: '补发单创建失败，库存退回',
            operatorId: 'system',
          });
        }
      } catch (releaseError) {
        this.logger.error(
          `[Reship] 补发单 ${reshipOrderId} 创建失败后释放库存也失败，需要人工核对`,
          releaseError as any,
        );
      }
      throw error;
    }
  }

  async resolveAftersale(
    orderId: string,
    resolutionType: 'refunded' | 'remade' | 'reshipped' | 'resolved',
    actorId: string,
    adminNote?: string,
    actorRole?: string,
    targetProductionDate?: Date,
    reshipSets?: number,
    options?: {
      orderItemIds?: string[];
      isPartialRefund?: boolean;
      refundAmount?: number;
    },
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    if (order.aftersaleType === AftersaleType.REFUND && actorRole !== 'ADMIN') {
      throw new ForbiddenException('退款申请仅管理员可以审核');
    }

    // 「重做」不走"改原单状态"这条路，而是新建一张 0 元重做单（支持仅重做勾选的问题食谱）。
    // 原单保持 AFTERSALE（顾客在那里看到"重做进行中"），
    // 待重做单送达并完成后由 completeOrder 自动把原单结案。
    if (resolutionType === 'remade') {
      const remakeOrder = await this.createRemakeOrderFrom(
        orderId,
        actorId,
        targetProductionDate ?? this.resolveDefaultRemakeProductionDate(),
        options?.orderItemIds,
      );

      await this.logStatusTransition(
        order,
        order.status,
        order.status,
        'admin',
        actorId,
        {
          resolutionType,
          adminNote,
          remakeOrderId: remakeOrder.id,
          remakeOrderNo: remakeOrder.orderNo,
          remakeSourceOrderItemIds: remakeOrder.remakeSourceOrderItemIds,
        },
      );

      // 把重做单挂到原单上，便于接口层把单号回传给后台
      (order as any).__remakeOrder = remakeOrder;
      return order;
    }

    // 「免费补发」同理：新建一张 0 元现货补发单，并从成品库存扣掉对应套数。
    // 与重做的差别只在于补发单是现货，不需要采购与排产。
    if (resolutionType === 'reshipped') {
      const reshipOrder = await this.createReshipOrderFrom(orderId, actorId, {
        sets: reshipSets,
        reason: adminNote,
      });

      // createReshipOrderFrom 会把售后中的原单标记成「免费补发」，
      // 但它读写的是自己从库里取的那份实体副本，手上这份还是处理前的样子。
      // 不同步过来，接口就会把「申请退款」这种旧类型回给后台，客服会以为没生效。
      const refreshed = await this.orderRepository.findById(orderId);
      if (refreshed) {
        order.aftersaleType = refreshed.aftersaleType;
        order.aftersaleReason = refreshed.aftersaleReason;
      }

      await this.logStatusTransition(
        order,
        order.status,
        order.status,
        'admin',
        actorId,
        {
          resolutionType,
          adminNote,
          reshipOrderId: reshipOrder.id,
          reshipOrderNo: reshipOrder.orderNo,
        },
      );

      // 把补发单挂到原单上，便于接口层把单号回传给后台
      (order as any).__reshipOrder = reshipOrder;
      return order;
    }

    // 局部退款（未退满整单）：原单恢复为售后前的履约状态（如 SHIPPED / COMPLETED），
    // 不把整单置为 CANCELLED，保留完好菜品的履约记录并允许后续对其他菜品再次发起售后。
    const effectiveEntityResolution: 'refunded' | 'remade' | 'resolved' =
      resolutionType === 'refunded' && options?.isPartialRefund
        ? 'resolved'
        : resolutionType;

    let targetStatus: OrderStatus;
    switch (effectiveEntityResolution) {
      case 'refunded':
        targetStatus = OrderStatus.CANCELLED;
        break;
      case 'resolved':
        targetStatus =
          (await this.findStatusBeforeLatestAftersale(orderId)) ??
          OrderStatus.COMPLETED;
        break;
    }

    const fromStatus = order.status;
    order.resolveAftersale(effectiveEntityResolution, targetStatus);
    const savedOrder = await this.orderRepository.save(order);

    // 未发货试吃装通过售后全额退款关单时，释放已锁定的 100g 试吃袋与待产额
    if (targetStatus === OrderStatus.CANCELLED && !order.shippedAt) {
      await this.releaseTastingPackStockIfNeeded(
        savedOrder,
        adminNote || '售后退款取消',
      );
    }

    const effectiveItemIds =
      options?.orderItemIds && options.orderItemIds.length > 0
        ? options.orderItemIds
        : order.aftersaleOrderItemIds && order.aftersaleOrderItemIds.length > 0
          ? order.aftersaleOrderItemIds
          : undefined;

    // Log status transition
    await this.logStatusTransition(
      savedOrder,
      fromStatus,
      targetStatus,
      'admin',
      actorId,
      {
        resolutionType,
        adminNote,
        ...(options?.isPartialRefund ? { isPartialRefund: true } : {}),
        ...(options?.refundAmount !== undefined
          ? { refundAmount: options.refundAmount }
          : {}),
        ...(effectiveItemIds ? { orderItemIds: effectiveItemIds } : {}),
      },
    );

    return savedOrder;
  }

  /**
   * Update order total amount
   * Admin/staff can manually adjust the order amount
   */
  async updateOrderAmount(orderId: string, newAmount: number): Promise<Order> {
    // Check if order exists (using Prisma directly to avoid entity validation)
    const existingOrder = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!existingOrder) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // Update both totalAmount and amountTotal for consistency
    // Use Prisma directly to bypass Order entity validation (which requires amountTotal = amountProduct + amountShipping)
    // Admin should be able to manually adjust order amount for discounts, etc.
    await this.prisma.order.update({
      where: { id: orderId },
      data: {
        totalAmount: newAmount,
        amountTotal: newAmount,
      },
    });

    console.log(
      `Order ${orderId} amount updated to ${newAmount} (both totalAmount and amountTotal)`,
    );

    // Fetch the updated order data
    const updatedOrderData = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!updatedOrderData) {
      throw new NotFoundException(`Order not found after update: ${orderId}`);
    }

    // Use static factory method to create Order without validation
    const updatedOrder = Order.fromPrismaData(updatedOrderData, []);

    return updatedOrder;
  }

  /**
   * Update internal admin remark for production staff.
   */
  async updateAdminRemark(
    orderId: string,
    adminRemark: string | null | undefined,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    try {
      order.updateAdminRemark(adminRemark);
    } catch (error) {
      if (error instanceof ValidationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    return this.orderRepository.save(order);
  }

  /**
   * Update whether an order requires sous-vide cooking (admin per-order override).
   */
  async updateRequiresSousVide(
    orderId: string,
    requiresSousVide: boolean,
  ): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    order.requiresSousVide = Boolean(requiresSousVide);
    return this.orderRepository.save(order);
  }

  /**
   * Get pending aftersale orders
   * Phase 9.1: Admin/staff view list of orders in AFTERSALE status
   */
  async getPendingAftersales(): Promise<Order[]> {
    return this.orderRepository.findByStatus(OrderStatus.AFTERSALE);
  }

  async getRefundAftersaleRecords(): Promise<Order[]> {
    const pending = (await this.orderRepository.findByStatus(OrderStatus.AFTERSALE)).filter(
      (order) => order.aftersaleType === AftersaleType.REFUND,
    );

    const refundedRecords = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.CANCELLED,
        cancellationReason: {
          contains: '售后退款',
        },
      },
      select: { id: true },
      orderBy: [{ cancelledAt: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });

    const refundRecordOrders = await this.prisma.orderRefundRecord.findMany({
      select: { orderId: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const refunded = (
      await Promise.all(
        [...refundedRecords.map((record) => record.id), ...refundRecordOrders.map((record) => record.orderId)]
          .map((orderId) => this.orderRepository.findById(orderId)),
      )
    ).filter((order): order is Order => Boolean(order));

    const byId = new Map<string, Order>();
    [...pending, ...refunded].forEach((order) => byId.set(order.id, order));
    return Array.from(byId.values()).sort((a, b) => {
      const aTime = (a.aftersaleSince || a.createdAt).getTime();
      const bTime = (b.aftersaleSince || b.createdAt).getTime();
      return bTime - aTime;
    });
  }

  async listOrderCustomerAddresses(
    orderId: string,
  ): Promise<StaffOrderAddressOption[]> {
    const order = await this.getOrderForStaffAddress(orderId);
    const addresses = await this.addressRepository.findByUserId(
      order.customerId,
    );
    if (addresses.length === 0) {
      return [];
    }

    const originalIndexById = new Map(
      addresses.map((address, index) => [address.id, index]),
    );
    const dogAddressUsage = await this.loadCurrentDogAddressUsage(
      order,
      addresses.map((address) => address.id),
    );

    return addresses
      .map((address) => {
        const usage = dogAddressUsage.get(address.id);
        return Object.assign(address, {
          usedByCurrentDog: Boolean(usage),
          dogAddressUsageCount: usage?.count ?? 0,
          dogAddressLastUsedAt: usage?.lastUsedAt.toISOString() ?? null,
        });
      })
      .sort((a, b) => {
        if (a.usedByCurrentDog !== b.usedByCurrentDog) {
          return a.usedByCurrentDog ? -1 : 1;
        }
        if (a.usedByCurrentDog && b.usedByCurrentDog) {
          const aTime = a.dogAddressLastUsedAt
            ? Date.parse(a.dogAddressLastUsedAt)
            : 0;
          const bTime = b.dogAddressLastUsedAt
            ? Date.parse(b.dogAddressLastUsedAt)
            : 0;
          if (aTime !== bTime) {
            return bTime - aTime;
          }
        }
        if (a.isDefault !== b.isDefault) {
          return a.isDefault ? -1 : 1;
        }
        return (
          (originalIndexById.get(a.id) ?? 0) -
          (originalIndexById.get(b.id) ?? 0)
        );
      });
  }

  async createOrderCustomerAddress(
    orderId: string,
    dto: StaffOrderAddressInput,
  ): Promise<StaffOrderAddressResult> {
    const order = await this.getOrderForStaffAddress(orderId);
    this.assertOrderAddressEditable(order);

    if (dto.isDefault) {
      await this.unsetOtherDefaultAddresses(order.customerId);
    }

    const address = new Address(
      randomUUID(),
      order.customerId,
      dto.recipientName,
      dto.phone,
      dto.region,
      dto.detail,
      dto.isDefault ?? false,
    );

    const savedAddress = await this.addressRepository.save(address);
    const savedOrder = await this.bindAddressToOrder(order, savedAddress);

    return {
      address: savedAddress,
      order: savedOrder,
    };
  }

  async bindOrderCustomerAddress(
    orderId: string,
    addressId: string,
  ): Promise<Order> {
    const order = await this.getOrderForStaffAddress(orderId);
    this.assertOrderAddressEditable(order);
    const address = await this.getAddressForOrderCustomer(addressId, order);

    return this.bindAddressToOrder(order, address);
  }

  async updateOrderCustomerAddress(
    orderId: string,
    addressId: string,
    dto: StaffOrderAddressInput,
  ): Promise<StaffOrderAddressResult> {
    const order = await this.getOrderForStaffAddress(orderId);
    this.assertOrderAddressEditable(order);
    const address = await this.getAddressForOrderCustomer(addressId, order);

    address.update({
      recipientName: dto.recipientName,
      phone: dto.phone,
      region: dto.region,
      detail: dto.detail,
    });

    if (dto.isDefault === true) {
      await this.unsetOtherDefaultAddresses(address.userId, address.id);
      address.setAsDefault();
    } else if (dto.isDefault === false) {
      address.unsetAsDefault();
    }

    const savedAddress = await this.addressRepository.save(address);
    const savedOrder = await this.bindAddressToOrder(order, savedAddress);

    return {
      address: savedAddress,
      order: savedOrder,
    };
  }

  async listOrderCustomerDogs(orderId: string): Promise<StaffOrderDog[]> {
    const order = await this.getOrderForStaffAddress(orderId);
    const dogs = await this.prisma.dog.findMany({
      where: { ownerId: order.customerId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        breedId: true,
        customBreedName: true,
        currentWeightKg: true,
        gender: true,
        mealsPerDay: true,
      },
    });

    const breedIds = Array.from(new Set(dogs.map((dog) => dog.breedId)));
    const breeds = breedIds.length
      ? await this.prisma.dogBreed.findMany({
          where: { id: { in: breedIds } },
          select: { id: true, name: true },
        })
      : [];
    const breedMap = new Map(breeds.map((breed) => [breed.id, breed.name]));

    return dogs.map((dog) => ({
      id: dog.id,
      name: dog.name,
      breedName: dog.customBreedName || breedMap.get(dog.breedId) || null,
      currentWeightKg: dog.currentWeightKg,
      gender: dog.gender,
      mealsPerDay: dog.mealsPerDay,
    }));
  }

  async listDogFinishedFoodHistory(
    dogId: string,
    customerId?: string,
  ): Promise<
    Array<{
      orderId: string;
      orderItemId: string;
      orderStatus: string;
      orderedAt: string;
      targetProductionDate: string | null;
      recipeId: string | null;
      recipeName: string;
      recipeCoverImageUrl: string | null;
      quantityG: number;
      packageCount: number;
      packageSpecG: number;
      packageSummary: string;
      amountTotal: number;
      paymentMethod: string | null;
    }>
  > {
    const rows = await this.prisma.orderItem.findMany({
      where: {
        dogId,
        order: {
          type: OrderType.FRESH_FOOD,
          status: { not: OrderStatus.CANCELLED },
          ...(customerId ? { customerId } : {}),
        },
      },
      include: {
        order: {
          select: {
            id: true,
            status: true,
            createdAt: true,
            targetProductionDate: true,
            amountTotal: true,
            totalAmount: true,
            paymentMethod: true,
          },
        },
      },
      orderBy: {
        order: { createdAt: 'desc' },
      },
      take: 100,
    });

    return rows.map((item) => {
      const snapshot = item.recipeSnapshot as Record<string, any>;
      const packagePlan = Array.isArray(item.packagePlan)
        ? (item.packagePlan as Array<{
            packageSpecG?: number;
            packageCount?: number;
          }>)
        : [];
      const packageSummary = packagePlan.length
        ? packagePlan
            .map((row) => `${Number(row.packageSpecG || 0)}g x ${Number(row.packageCount || 0)}包`)
            .join('，')
        : `${item.packageSpecG}g x ${item.packageCount}包`;

      return {
        orderId: item.order.id,
        orderItemId: item.id,
        orderStatus: item.order.status,
        orderedAt: item.order.createdAt.toISOString(),
        targetProductionDate: item.order.targetProductionDate
          ? item.order.targetProductionDate.toISOString()
          : null,
        recipeId: typeof snapshot?.id === 'string' ? snapshot.id : null,
        recipeName:
          typeof snapshot?.name === 'string' ? snapshot.name : '成品鲜食',
        recipeCoverImageUrl:
          typeof snapshot?.coverImageUrl === 'string'
            ? snapshot.coverImageUrl
            : typeof snapshot?.cover_image_url === 'string'
              ? snapshot.cover_image_url
              : null,
        quantityG: item.quantityG,
        packageCount: item.packageCount,
        packageSpecG: item.packageSpecG,
        packageSummary,
        amountTotal: this.roundMoney(
          this.toNumber(item.order.totalAmount ?? item.order.amountTotal),
        ),
        paymentMethod: item.order.paymentMethod,
      };
    });
  }

  async switchOrderDog(orderId: string, dogId: string): Promise<Order> {
    const order = await this.getOrderForStaffAddress(orderId);
    this.assertOrderAddressEditable(order);

    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: { id: true, ownerId: true },
    });
    if (!dog) {
      throw new NotFoundException(`Dog ${dogId} not found`);
    }
    if (dog.ownerId !== order.customerId) {
      throw new BadRequestException(
        'Dog does not belong to the order customer',
      );
    }

    await this.prisma.$transaction([
      this.prisma.order.update({
        where: { id: orderId },
        data: { dogId },
      }),
      this.prisma.orderItem.updateMany({
        where: { orderId },
        data: { dogId },
      }),
    ]);

    const updatedOrder = await this.orderRepository.findById(orderId);
    if (!updatedOrder) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }
    return updatedOrder;
  }

  async updateOrderItemPackagePlan(
    orderId: string,
    orderItemId: string,
    packagePlanInput: OrderPackagePlanItem[],
  ): Promise<StaffOrderPackagePlanUpdateResult> {
    const order = await this.getOrderForStaffAddress(orderId);
    this.assertOrderPackageEditable(order);

    const orderItem = await this.prisma.orderItem.findUnique({
      where: { id: orderItemId },
      select: {
        id: true,
        orderId: true,
        dogId: true,
        recipeSnapshot: true,
        quantityG: true,
        dailyIntakeG: true,
        cookingMethod: true,
        customRequirements: true,
        productionBatchId: true,
      },
    });
    if (!orderItem) {
      throw new NotFoundException(`Order item ${orderItemId} not found`);
    }
    if (orderItem.orderId !== orderId) {
      throw new BadRequestException(
        'Order item does not belong to the order',
      );
    }

    const packagePlan = normalizePackagePlan(packagePlanInput);
    const summary = summarizePackagePlan(packagePlan);
    if (orderItem.productionBatchId) {
      throw new BadRequestException(
        'Cannot update package plan after production has been scheduled',
      );
    }

    const recipeSnapshot = orderItem.recipeSnapshot as Partial<RecipeSnapshot> | null;
    const recipeId =
      recipeSnapshot && typeof recipeSnapshot.id === 'string'
        ? recipeSnapshot.id
        : '';
    if (!recipeId) {
      throw new BadRequestException(
        'Order item recipe snapshot is missing recipe id',
      );
    }

    const dogId = orderItem.dogId ?? order.dogId;
    if (!dogId) {
      throw new BadRequestException('Order item is missing dog id');
    }

    const siblingItems = this.prisma?.orderItem?.findMany
      ? await this.prisma.orderItem.findMany({
          where: { orderId },
          orderBy: { id: 'asc' },
        })
      : (order as any).items ?? [orderItem];

    let recalculatedPricing: {
      amountProduct: number;
      amountShipping: number;
      amountTotal: number;
      pricingBreakdown?: any;
    };

    if (Array.isArray(siblingItems) && siblingItems.length > 1) {
      const globalConfig = await this.globalConfigService.getGlobalConfig();
      const minOrderWeightG = Number(globalConfig.minOrderWeightG || 1000);
      if (summary.totalQuantityG < minOrderWeightG) {
        throw new BadRequestException(
          `每道食谱需独立满 ${minOrderWeightG}g 起做，请调整分装方案`,
        );
      }
      const dog = await this.dogRepository.findById(dogId);
      if (!dog) {
        throw new NotFoundException(`Dog not found: ${dogId}`);
      }

      const multiPricingEntries: Array<{
        orderItemId: string;
        recipe: any;
        quantityG: number;
        packageCount: number;
        packageSpecG: number;
        packagePlan: OrderPackagePlanItem[];
        discountRate: number;
        discountTag: string;
      }> = [];

      for (const sib of siblingItems) {
        const isEdited = sib.id === orderItemId;
        const sibSnap = (sib.recipeSnapshot ?? {}) as Partial<RecipeSnapshot>;
        const sibRecipeId =
          typeof sibSnap.id === 'string' && sibSnap.id
            ? sibSnap.id
            : String((sibSnap as any).recipeId || '');
        const sibRecipe = sibRecipeId
          ? await this.recipeRepository.findById(sibRecipeId)
          : null;
        if (!sibRecipe) {
          throw new NotFoundException(
            `Recipe not found for order item ${sib.id}: ${sibRecipeId}`,
          );
        }
        const sibPlan = isEdited
          ? packagePlan
          : Array.isArray(sib.packagePlan) && sib.packagePlan.length > 0
            ? normalizePackagePlan(sib.packagePlan as any)
            : [
                {
                  packageSpecG: Number(sib.packageSpecG),
                  packageCount: Number(sib.packageCount),
                },
              ];
        const sibSummary = summarizePackagePlan(sibPlan);
        const ingMap = await this.resolveOrderRecipeIngredientMap({
          recipeItems: (sibRecipe.items ?? []) as any,
          useSupplementProcurementAlternatives: false,
        });
        const prepMap = this.prisma
          ? await this.loadPreparationMethodNameMap(
              (sibRecipe.items ?? []).map((ri: any) => ri.preparationMethod),
            )
          : new Map<string, string>();
        const pricingItems = (sibRecipe.items ?? []).map((ri: any) => ({
          id: ri.id,
          ingredientId: ri.ingredientId,
          ingredient: ingMap.get(ri.ingredientId),
          preparationMethod:
            resolvePreparationMethodText(ri.preparationMethod, prepMap, {
              preserveUnresolvedLegacy: false,
            }) ?? null,
          ratioPercent: ri.ratioPercent ?? null,
          exampleWeight: ri.exampleWeight ?? null,
          nutrientTargetKey: ri.nutrientTargetKey ?? null,
          nutrientTargetValue: ri.nutrientTargetValue ?? null,
          supplementTargets: ri.supplementTargets ?? null,
        }));

        // 保留该菜原有周期折扣档位（若修改后仍符合标准 15/30 天档或原快照记录了折扣）
        const existingDetail = Array.isArray(
          (order as any).pricingBreakdownSnapshot?.itemPricingDetails,
        )
          ? (order as any).pricingBreakdownSnapshot.itemPricingDetails.find(
              (d: any) => d?.orderItemId === sib.id,
            )
          : null;
        const effectiveDailyG =
          Number(sib.dailyIntakeG) > 0 ? Number(sib.dailyIntakeG) : 150;
        const inferredDays = Math.round(
          sibSummary.totalQuantityG / effectiveDailyG,
        );
        const candidateCycleDays =
          Math.abs(inferredDays - 30) <= 2
            ? 30
            : Math.abs(inferredDays - 15) <= 1
              ? 15
              : null;
        const discRes = candidateCycleDays
          ? resolveOrderCycleDiscount({
              cycleDays: candidateCycleDays,
              quantityG: sibSummary.totalQuantityG,
              packageCount: sibSummary.totalPackageCount,
              packageSpecG: sibSummary.primaryPackageSpecG,
              packagePlan: sibPlan,
              expectedMealsPerDay: dog.mealsPerDay || 2,
              expectedDailyIntakeG: effectiveDailyG,
              minOrderWeightG,
              globalConfig,
            })
          : {
              discountRate: !isEdited
                ? Number(existingDetail?.discountRate ?? 1.0)
                : 1.0,
              discountTag: !isEdited
                ? String(existingDetail?.discountTag ?? '')
                : '',
            };

        multiPricingEntries.push({
          orderItemId: sib.id,
          recipe: {
            id: (sibRecipe as any).recipeId ?? sibRecipe.id,
            name: sibRecipe.name,
            productionLossRate: sibRecipe.productionLossRate ?? 1.05,
            batchLaborHours: sibRecipe.batchLaborHours ?? 2.0,
            items: pricingItems,
          },
          quantityG: sibSummary.totalQuantityG,
          packageCount: sibSummary.totalPackageCount,
          packageSpecG: sibSummary.primaryPackageSpecG,
          packagePlan: sibPlan,
          discountRate: discRes.discountRate,
          discountTag: discRes.discountTag,
        });
      }

      const multiPriced =
        await this.pricingService.calculateMultiRecipeFreshFoodPrice({
          items: multiPricingEntries.map((entry) => ({
            recipe: entry.recipe,
            quantityG: entry.quantityG,
            packageCount: entry.packageCount,
            packageSpecG: entry.packageSpecG,
            packagePlan: entry.packagePlan,
            discountRate: entry.discountRate,
            discountTag: entry.discountTag,
          })),
          globalConfig,
          calculateShippingFee: async (
            totalWeightWithPackagingG,
            parcelWeightsG,
          ) => {
            const shippingRes =
              await this.shippingService.calculateShippingFeePreview(
                this.buildShippingPreviewInput(
                  totalWeightWithPackagingG,
                  parcelWeightsG,
                  {
                    shippingTemplateId:
                      globalConfig.defaultShippingTemplateId ?? null,
                  },
                ),
              );
            return shippingRes.amountShipping;
          },
        });

      if (multiPriced.parcelLimitExceeded) {
        throw new BadRequestException(
          `单笔订单最多支持 ${MAX_FRESH_FOOD_PARCELS_PER_ORDER} 个冷链包裹，请调小分量`,
        );
      }

      const taggedDetails = multiPriced.ingredientDetails.map((detail: any) => {
        const idx =
          typeof detail?.itemIndex === 'number' ? detail.itemIndex : -1;
        const entry =
          idx >= 0 && idx < multiPricingEntries.length
            ? multiPricingEntries[idx]
            : undefined;
        return entry ? { ...detail, orderItemId: entry.orderItemId } : detail;
      });
      const itemPricingDetails: OrderItemPricingSnapshot[] =
        multiPriced.items.map((pItem, idx) => ({
          orderItemId: multiPricingEntries[idx]?.orderItemId,
          recipeId: pItem.recipeId,
          recipeName: pItem.recipeName,
          quantityG: pItem.quantityG,
          packageCount: pItem.packageCount,
          packageSpecG: pItem.packageSpecG,
          baseProductPrice: pItem.baseProductPrice,
          shippingShare: pItem.shippingShare,
          itemOriginalTotal: pItem.itemOriginalTotal,
          discountRate: pItem.discountRate,
          discountTag: pItem.discountTag,
          discountAmount: pItem.discountAmount,
          itemDisplayTotal: pItem.itemDisplayTotal,
        }));

      recalculatedPricing = {
        amountProduct: multiPriced.amountProduct,
        amountShipping: multiPriced.amountShipping,
        amountTotal: multiPriced.amountTotal,
        pricingBreakdown: new PricingBreakdownSnapshot(
          multiPriced.costIngredients,
          multiPriced.costPackaging,
          multiPriced.costLabor,
          multiPriced.costOverhead,
          multiPriced.totalProductCost,
          multiPriced.amountProduct,
          multiPriced.amountShipping,
          multiPriced.amountTotal,
          null,
          'multiRecipeFreshFood_v2',
          new Date(),
          null,
          taggedDetails,
          multiPriced.originalAmountProduct,
          multiPriced.originalAmountTotal > 0 &&
            multiPriced.totalDiscountAmount > 0
            ? Math.round(
                (multiPriced.amountTotal / multiPriced.originalAmountTotal) *
                  10000,
              ) / 10000
            : 1.0,
          multiPriced.totalDiscountAmount,
          multiPriced.originalAmountTotal,
          itemPricingDetails,
        ),
      };
    } else {
      recalculatedPricing = await this.previewPricing({
        customerId: order.customerId,
        dogId,
        type: order.type,
        pricingPurpose: 'ORDER',
        targetProductionDate: order.targetProductionDate,
        addressId: order.addressId,
        items: [
          {
            recipeId,
            quantityG: summary.totalQuantityG,
            packageCount: summary.totalPackageCount,
            packageSpecG: summary.primaryPackageSpecG,
            packagePlan,
            dailyIntakeG: orderItem.dailyIntakeG ?? undefined,
            cookingMethod: orderItem.cookingMethod as CookingMethod | null,
            customRequirements: orderItem.customRequirements ?? null,
          },
        ],
      });
    }

    const roundMoney = (amount: number): number =>
      Math.round(Number(amount || 0) * 100) / 100;
    const previousAmountTotal = roundMoney(
      Number(order.amountTotal ?? order.totalAmount ?? 0),
    );
    const recalculatedAmountTotal = roundMoney(
      recalculatedPricing.amountTotal,
    );
    const isPaid =
      order.paymentStatus === 'SUCCESS' ||
      Boolean(order.paidAt) ||
      order.status === OrderStatus.PAID;
    const pricingBreakdownSnapshot =
      recalculatedPricing.pricingBreakdown == null
        ? Prisma.JsonNull
        : (recalculatedPricing.pricingBreakdown as unknown as Prisma.InputJsonValue);

    const updatedOrderItem = await this.prisma.orderItem.update({
      where: { id: orderItemId },
      data: {
        quantityG: summary.totalQuantityG,
        packagePlan: packagePlan as unknown as Prisma.InputJsonValue,
        packageCount: summary.totalPackageCount,
        packageSpecG: summary.primaryPackageSpecG,
      },
      select: {
        id: true,
        orderId: true,
        quantityG: true,
        packageCount: true,
        packageSpecG: true,
      },
    });

    if (isPaid) {
      await this.prisma.order.update({
        where: { id: orderId },
        data: {
          pricingBreakdownSnapshot,
        },
      });
    } else {
      await this.prisma.order.update({
        where: { id: orderId },
        data: {
          amountProduct: recalculatedPricing.amountProduct,
          amountShipping: recalculatedPricing.amountShipping,
          amountTotal: recalculatedPricing.amountTotal,
          totalAmount: recalculatedPricing.amountTotal,
          pricingBreakdownSnapshot,
        },
      });
    }

    return {
      ...updatedOrderItem,
      packagePlan,
      pricingEffect: {
        amountUpdated: !isPaid,
        previousAmountTotal,
        recalculatedAmountTotal,
        chargedAmountTotal: isPaid
          ? previousAmountTotal
          : recalculatedAmountTotal,
        suggestedRefundAmount:
          isPaid && recalculatedAmountTotal < previousAmountTotal
            ? roundMoney(previousAmountTotal - recalculatedAmountTotal)
            : 0,
        absorbedIncreaseAmount:
          isPaid && recalculatedAmountTotal > previousAmountTotal
            ? roundMoney(recalculatedAmountTotal - previousAmountTotal)
            : 0,
      },
    };
  }

  private async getOrderForStaffAddress(orderId: string): Promise<Order> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }
    return order;
  }

  private async loadCurrentDogAddressUsage(
    order: Order,
    addressIds: string[],
  ): Promise<Map<string, { count: number; lastUsedAt: Date }>> {
    const currentDogId =
      order.dogId ?? order.items.find((item) => item.dogId)?.dogId ?? null;
    if (
      !currentDogId ||
      addressIds.length === 0 ||
      !this.prisma?.order?.findMany
    ) {
      return new Map();
    }

    const rows = await this.prisma.order.findMany({
      where: {
        customerId: order.customerId,
        addressId: { in: addressIds },
        status: { not: OrderStatus.CANCELLED },
        OR: [
          { dogId: currentDogId },
          {
            items: {
              some: { dogId: currentDogId },
            },
          },
        ],
      },
      select: {
        addressId: true,
        createdAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    const usage = new Map<string, { count: number; lastUsedAt: Date }>();
    for (const row of rows) {
      if (!row.addressId) {
        continue;
      }
      const existing = usage.get(row.addressId);
      if (existing) {
        existing.count += 1;
      } else {
        usage.set(row.addressId, {
          count: 1,
          lastUsedAt: row.createdAt,
        });
      }
    }
    return usage;
  }

  private assertOrderAddressEditable(order: Order): void {
    if (
      order.status === OrderStatus.SHIPPED ||
      order.status === OrderStatus.COMPLETED ||
      order.status === OrderStatus.CANCELLED
    ) {
      throw new BadRequestException(
        `Cannot update address for order in status: ${order.status}`,
      );
    }
  }

  private assertOrderPackageEditable(order: Order): void {
    if (
      order.status === OrderStatus.PURCHASING ||
      order.status === OrderStatus.IN_PRODUCTION ||
      order.status === OrderStatus.FREEZING ||
      order.status === OrderStatus.SHIPPED ||
      order.status === OrderStatus.COMPLETED ||
      order.status === OrderStatus.CANCELLED
    ) {
      throw new BadRequestException(
        `Cannot update package plan for order in status: ${order.status}`,
      );
    }
  }

  private async getAddressForOrderCustomer(
    addressId: string,
    order: Order,
  ): Promise<Address> {
    const address = await this.addressRepository.findById(addressId);
    if (!address) {
      throw new NotFoundException(`Address ${addressId} not found`);
    }

    if (address.userId !== order.customerId) {
      throw new BadRequestException(
        'Address does not belong to the order customer',
      );
    }

    return address;
  }

  private async bindAddressToOrder(
    order: Order,
    address: Address,
  ): Promise<Order> {
    order.updateAddress(address.id, {
      id: address.id,
      recipientName: address.recipientName,
      phone: address.phone,
      region: address.region,
      detail: address.detail,
    });

    return this.orderRepository.save(order);
  }

  private getPositiveNumber(value: unknown): number | null {
    const normalized = Number(value);
    return Number.isFinite(normalized) && normalized > 0 ? normalized : null;
  }

  private async unsetOtherDefaultAddresses(
    userId: string,
    excludeId?: string,
  ): Promise<void> {
    const addresses = await this.addressRepository.findByUserId(userId);
    for (const address of addresses) {
      if (address.id !== excludeId && address.isDefault) {
        address.unsetAsDefault();
        await this.addressRepository.save(address);
      }
    }
  }

  /**
   * Update order address
   * @param orderId Order ID
   * @param addressId New address ID
   * @param userId User ID (for permission check)
   * @param userRole User role (for permission check)
   */
  async updateOrderAddress(
    orderId: string,
    addressId: string,
    userId: string,
    userRole: string,
  ): Promise<Order> {
    // 1. Get order
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    // 2. Permission check: must be order owner or admin (NOT STAFF)
    const isOwner = order.customerId === userId;
    const isAdmin = userRole === 'ADMIN';

    if (!isOwner && !isAdmin) {
      throw new BadRequestException(
        'You do not have permission to modify this order',
      );
    }

    // 3. Get address details
    const address = await this.addressRepository.findById(addressId);
    if (!address) {
      throw new NotFoundException(`Address ${addressId} not found`);
    }

    // 4. Verify address belongs to the customer
    if (address.userId !== order.customerId) {
      throw new BadRequestException(
        'Address does not belong to the order customer',
      );
    }

    // 5. Update order address (domain logic will validate state)
    order.updateAddress(addressId, {
      id: address.id,
      recipientName: address.recipientName,
      phone: address.phone,
      region: address.region,
      detail: address.detail,
    });

    // 6. Save and return
    return this.orderRepository.save(order);
  }

  /**
   * Update order target production date
   * @param orderId Order ID
   * @param targetDate New target production date
   * @param userId User ID (for permission check)
   * @param userRole User role (for permission check)
   */
  /**
   * 按 breedId 取犬种实体（下单链路算能量要用它的体型类别）。
   *
   * 取不到就返回 null —— 混合犬种的 breedId 可能是虚拟 id，不在 dog_breed 表里；
   * 这时按原有兜底逻辑走"中型"，与修复前行为一致，不会因为查不到而报错。
   */
  private async loadDogBreed(breedId: string | null | undefined) {
    if (!breedId) {
      return null;
    }
    const record = await this.prisma.dogBreed.findUnique({
      where: { id: breedId },
    });
    if (!record) {
      return null;
    }
    return new DogBreed(
      record.id,
      record.name,
      record.aliases ?? [],
      // Prisma 的枚举与领域枚举是两套类型但取值相同，
      // 与 prisma-dog-breed.repository 里的做法保持一致
      record.sizeCategory as any,
      record.growthCurveType as any,
      record.adultAgeMonths,
      record.seniorAgeYears,
      record.averageAdultWeightKg,
      record.isCommon,
      record.bcsScoreMap ?? [],
    );
  }

  async updateOrderTargetDate(
    orderId: string,
    targetDate: Date,
    userId: string,
    userRole: string,
  ): Promise<Order> {
    // 1. Get order
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    // 2. Permission check: must be order owner or admin (NOT STAFF)
    const isOwner = order.customerId === userId;
    const isAdmin = userRole === 'ADMIN';

    if (!isOwner && !isAdmin) {
      throw new BadRequestException(
        'You do not have permission to modify this order',
      );
    }

    // 3. 先看订单本身还能不能改：试吃装没有制作日期；采购开始后不能改。
    //    先挡这个，顾客看到的才是“采购已开始”，而不是误导性的 6 点提示。
    if (order.type === OrderType.TASTING_PACK) {
      throw new BadRequestException('试吃装是现货，没有制作日期');
    }
    order.assertTargetDateEditable();

    // 4. 采购单可能已经生成、但订单状态还没来得及转成 PURCHASING；
    //    以采购单为准再挡一次，避免这个时间差里被改期。
    const purchaseList = await this.prisma.purchaseList.findFirst({
      where: {
        kind: 'ORDER_DEMAND',
        sourceOrderIds: { has: orderId },
      },
      select: { id: true },
    });
    if (purchaseList) {
      throw new BadRequestException('采购已开始，不能修改制作日期');
    }

    // 5. 日期准入：顾客仍按「早上 6 点」规则，管理员改期可以把日期定在今天。
    //    两种角色都沿用下单时的“不能早于今天 / 最多 90 天 / 日期必须合法”上限。
    const normalizedTargetDate = resolveDraftProductionDate(
      targetDate,
      isAdmin ? 'admin' : 'customer',
    )!;

    order.updateTargetProductionDate(normalizedTargetDate);

    // 6. Save and return
    return this.orderRepository.save(order);
  }
}
