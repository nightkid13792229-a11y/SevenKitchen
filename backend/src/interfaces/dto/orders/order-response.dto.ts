/**
 * Order Response DTOs
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus, OrderType } from '../../../domain';
import { CookingMethod } from '../../../domain/order';
import type { RecipeSnapshot } from '../../../domain/recipe/types';

export class OrderPackagePlanItemDto {
  @ApiProperty({ example: 100 })
  packageSpecG!: number;

  @ApiProperty({ example: 2 })
  packageCount!: number;
}

export class OrderItemDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'uuid' })
  orderId!: string;

  @ApiPropertyOptional({ example: 'uuid', nullable: true })
  dogId?: string | null;

  @ApiProperty({
    description: 'Recipe snapshot (immutable)',
  })
  recipeSnapshot!: RecipeSnapshot;

  @ApiProperty({ example: 1400 })
  quantityG!: number;

  @ApiProperty({ example: 14 })
  packageCount!: number;

  @ApiProperty({ example: 100 })
  packageSpecG!: number;

  @ApiPropertyOptional({
    type: [OrderPackagePlanItemDto],
    nullable: true,
    description: 'Multi-row package plan when the order is split into multiple package specs',
  })
  packagePlan?: OrderPackagePlanItemDto[] | null;

  @ApiPropertyOptional({
    description: 'Ingredient source plan code',
    example: 'MARKET_PREMIUM',
    nullable: true,
  })

  @ApiPropertyOptional({
    description: 'Cooking method selected for this order item',
    enum: CookingMethod,
    nullable: true,
  })
  cookingMethod?: CookingMethod | null;

  @ApiPropertyOptional({ nullable: true })
  customRequirements?: string | null;

  @ApiProperty({
    example: 310.34,
    description:
      'Daily intake in grams, calculated from DogCalc.finalFoodKcal ÷ Recipe.energyDensityKcalPerKg (immutable after order creation)',
  })
  dailyIntakeG!: number | null;

  @ApiPropertyOptional({
    description: 'Vacuum bag specification (e.g., "12*17cm")',
    example: '12*17cm',
    nullable: true,
  })
  vacuumBagSpec?: string | null;

  @ApiPropertyOptional({
    description: 'Dog information (if available)',
  })
  dog?: {
    id: string;
    name: string;
    breedName?: string;
    weightKg?: number;
    gender?: string;
  };

  @ApiPropertyOptional({
    description:
      'Total price for this item (calculated from order pricing breakdown)',
    example: 111.67,
  })
  totalPrice?: number;

  @ApiPropertyOptional({
    description:
      'Actual shipping-inclusive paid price for this recipe item (sum across items equals order amountTotal)',
    example: 128.5,
  })
  itemDisplayTotal?: number;

  @ApiPropertyOptional({
    description: 'Original shipping-inclusive price before cycle discount',
    example: 131.12,
  })
  itemOriginalTotal?: number;

  @ApiPropertyOptional({
    description: 'Applied cycle discount rate for this item (e.g. 0.98 / 0.95 / 1)',
    example: 0.98,
  })
  discountRate?: number;

  @ApiPropertyOptional({
    description: 'Applied cycle discount tag (e.g. "98折" / "95折" / "")',
    example: '98折',
  })
  discountTag?: string;

  @ApiPropertyOptional({
    description: 'Applied cycle discount amount for this item (CNY)',
    example: 2.62,
  })
  discountAmount?: number;
}

export class OrderRefundStatusResponseDto {
  @ApiProperty({ example: true })
  exists!: boolean;

  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: 'SUCCESS' })
  status!: string;

  @ApiProperty({ example: '退款成功，钱款已原路退回' })
  statusText!: string;

  @ApiProperty({ example: 596.57 })
  amount!: number;

  @ApiPropertyOptional({ nullable: true })
  outRefundNo?: string | null;

  @ApiPropertyOptional({ nullable: true })
  refundId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  successTime?: string | null;

  @ApiPropertyOptional({ nullable: true })
  createdAt?: string | null;

  @ApiPropertyOptional({ nullable: true })
  updatedAt?: string | null;
}

export class OrderRefundRecordResponseDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'uuid' })
  orderId!: string;

  @ApiProperty({ example: 'RF1234567890' })
  outRefundNo!: string;

  @ApiPropertyOptional({ nullable: true })
  refundId?: string | null;

  @ApiProperty({ example: 596.57 })
  amount!: number;

  @ApiProperty({ example: 596.57 })
  totalAmount!: number;

  @ApiProperty({ example: '客户申请售后退款' })
  reason!: string;

  @ApiProperty({ example: 'AFTERSALE_APPROVE' })
  source!: string;

  @ApiProperty({ example: 'PROCESSING' })
  status!: string;

  @ApiProperty({ example: '退款处理中，等待微信确认' })
  statusText!: string;

  @ApiProperty({ example: false })
  success!: boolean;

  @ApiPropertyOptional({ nullable: true })
  operatorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  operatorName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  operatorPhone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  operatorRole?: string | null;

  @ApiPropertyOptional({ nullable: true })
  adjustmentId?: string | null;

  @ApiPropertyOptional({ type: [String] })
  orderItemIds?: string[];

  @ApiPropertyOptional({ nullable: true })
  errorMessage?: string | null;

  @ApiPropertyOptional({ nullable: true })
  requestedAt?: string | null;

  @ApiPropertyOptional({ nullable: true })
  notifiedAt?: string | null;

  @ApiPropertyOptional({ nullable: true })
  successTime?: string | null;

  @ApiPropertyOptional({ nullable: true })
  createdAt?: string | null;

  @ApiPropertyOptional({ nullable: true })
  updatedAt?: string | null;
}

export class OrderDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ example: 'SK20260601-012', nullable: true })
  orderNo?: string | null;

  @ApiProperty({ example: 'uuid' })
  customerId!: string;

  @ApiPropertyOptional({ example: 'uuid', nullable: true })
  dogId?: string | null;

  @ApiPropertyOptional({ example: 'uuid', nullable: true })
  addressId?: string | null;

  @ApiPropertyOptional({
    description: 'Address details',
    nullable: true,
  })
  address?: {
    id: string;
    recipientName: string;
    phone: string;
    region: {
      province: string;
      city: string;
      district?: string;
    };
    regionText: string;
    detailAddress: string;
  } | null;

  @ApiPropertyOptional({
    description: 'Customer information for order center display',
    nullable: true,
  })
  customer?: {
    id: string;
    nickname: string | null;
    phone: string | null;
    avatarUrl: string | null;
  } | null;

  @ApiProperty({ enum: OrderStatus })
  status!: OrderStatus;

  @ApiProperty({ enum: OrderType })
  type!: OrderType;

  @ApiPropertyOptional({ nullable: true })
  targetProductionDate?: string | null;

  @ApiPropertyOptional({
    description: 'Original target production date before any modifications',
    example: '2025-01-16T00:00:00.000Z',
    nullable: true,
  })
  originalTargetProductionDate?: string | null;

  @ApiPropertyOptional({
    description: 'Estimated shipping date (production date + 1 day)',
    example: '2025-01-16T00:00:00.000Z',
    nullable: true,
  })
  estimatedShippingDate?: string | null;

  @ApiPropertyOptional({
    description:
      '烹饪建议（按每袋克重，多规格只看第一档）。口径与生产标签共用 src/application/cooking/cooking-time.ts；拿不到分装信息时为 null。',
    nullable: true,
    example: {
      weightPerBagG: 200,
      overLimit: false,
      steam: '约 15 分钟',
      stew: '约 15 分钟',
      sousvide: '45 分钟',
      judgement: '由于火力不一致，烹饪时间可能有误差。……',
    },
  })
  cookingAdvice?: {
    weightPerBagG: number;
    overLimit: boolean;
    steam: string | null;
    stew: string | null;
    sousvide: string | null;
    judgement: string;
  } | null;

  @ApiProperty({ example: 299.99 })
  totalAmount!: number;

  @ApiProperty({ example: 250.99, description: 'Product amount (Phase 6)' })
  amountProduct!: number;

  @ApiProperty({ example: 15.0, description: 'Shipping amount (Phase 6)' })
  amountShipping!: number;

  @ApiProperty({ example: 265.99, description: 'Total amount (Phase 6)' })
  amountTotal!: number;

  @ApiProperty({
    description: 'Order creation timestamp',
    example: '2025-01-20T10:30:00.000Z',
  })
  createdAt!: string;

  @ApiProperty({ type: [OrderItemDto] })
  items!: OrderItemDto[];

  @ApiPropertyOptional({
    description:
      'Actual procurement disclosure. Fresh-food orders only; null for tasting packs / custom orders.',
    nullable: true,
  })
  actualProcurement?: {
    status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
    completedAt: string | null;
    items: Array<{
      ingredientId: string;
      ingredientName: string;
      source: 'ORDER_PURCHASE' | 'FROM_INVENTORY';
      channel: string | null;
      brand: string | null;
      productName: string | null;
      purchasedAt: string | null;
    }>;
  } | null;

  @ApiPropertyOptional({
    description: 'Pricing breakdown (Phase 5)',
    example: {
      costIngredients: 50.0,
      costPackaging: 2.0,
      costLabor: 10.0,
      costOverhead: 5.0,
      totalProductCost: 67.0,
      productPrice: 111.67,
      shippingFee: 0,
      totalPrice: 111.67,
    },
  })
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
    originalTotalPrice?: number;
    shippingFee: number;
    totalPrice: number;
  };

  @ApiPropertyOptional({
    description:
      'Pricing breakdown snapshot (full details including ingredient amounts)',
  })
  pricingBreakdownSnapshot?: any;

  @ApiPropertyOptional({
    description: 'Shipping tracking number (Phase 8.14)',
    example: 'SF1234567890',
    nullable: true,
  })
  trackingNumber?: string | null;

  /** 实际运费（发货时录入，元，两位小数；用于财务成本统计，2026-10-31） */
  @ApiPropertyOptional({
    description: 'Actual shipping fee paid to the carrier (CNY)',
    example: 12.5,
    nullable: true,
  })
  actualShippingFee?: number | null;

  @ApiPropertyOptional({
    description: 'Shipping carrier code (Phase 8.14)',
    example: 'SF',
    nullable: true,
  })
  carrierCode?: string | null;

  @ApiPropertyOptional({
    description: 'Shipping timestamp (Phase 8.14)',
    example: '2025-01-20T10:30:00.000Z',
    nullable: true,
  })
  shippedAt?: string | null;

  @ApiPropertyOptional({
    description: 'Completion timestamp (Phase 8.15)',
    example: '2025-01-21T10:30:00.000Z',
    nullable: true,
  })
  completedAt?: string | null;

  @ApiPropertyOptional({
    description: 'Cancellation timestamp (Phase 8.16)',
    example: '2025-01-20T10:30:00.000Z',
    nullable: true,
  })
  cancelledAt?: string | null;

  @ApiPropertyOptional({
    description: 'Cancellation reason (Phase 8.16)',
    example: 'Customer requested cancellation',
    nullable: true,
  })
  cancellationReason?: string | null;

  @ApiPropertyOptional({
    description: 'Who cancelled the order (Phase 8.16)',
    example: 'customer',
    enum: ['customer', 'admin', 'system'],
    nullable: true,
  })
  cancelledBy?: 'customer' | 'admin' | 'system' | null;

  @ApiPropertyOptional({
    description: 'Payment method (Phase 8.17)',
    example: 'WECHAT',
    nullable: true,
  })
  paymentMethod?: string | null;

  @ApiPropertyOptional({
    description: 'Transaction ID (Phase 8.17)',
    example: 'MOCK_1734638400000_abc123',
    nullable: true,
  })
  transactionId?: string | null;

  @ApiPropertyOptional({
    description: 'Payment timestamp (Phase 8.17)',
    example: '2025-01-20T10:30:00.000Z',
    nullable: true,
  })
  paidAt?: string | null;

  @ApiPropertyOptional({
    description: 'Payment status (Phase 8.17)',
    example: 'SUCCESS',
    enum: ['PENDING', 'SUCCESS', 'FAILED'],
    nullable: true,
  })
  paymentStatus?: 'PENDING' | 'SUCCESS' | 'FAILED' | null;

  @ApiPropertyOptional({
    description: 'Payment deadline for pending online payment orders',
    example: '2025-01-20T11:00:00.000Z',
    nullable: true,
  })
  paymentDeadline?: string | null;

  @ApiPropertyOptional({
    description: 'Remaining seconds before pending payment order is closed',
    example: 1800,
    nullable: true,
  })
  paymentRemainingSeconds?: number | null;

  @ApiPropertyOptional({
    description: 'Configured payment timeout in minutes',
    example: 30,
    nullable: true,
  })
  paymentTimeoutMinutes?: number | null;

  @ApiPropertyOptional({
    description: 'Whether unpaid orders are auto-closed by payment config',
    example: true,
    nullable: true,
  })
  paymentAutoCloseEnabled?: boolean | null;

  @ApiPropertyOptional({
    description: 'Aftersale type',
    example: 'REFUND',
    nullable: true,
  })
  aftersaleType?: string | null;

  @ApiPropertyOptional({
    description: 'Aftersale reason submitted by customer',
    nullable: true,
  })
  aftersaleReason?: string | null;

  @ApiPropertyOptional({
    description: 'Aftersale application timestamp',
    nullable: true,
  })
  aftersaleSince?: string | null;

  @ApiPropertyOptional({
    description: 'Aftersale evidence photo URLs',
    type: [String],
  })
  aftersalePhotos?: string[];

  @ApiPropertyOptional({
    description: 'OrderItem IDs selected for partial aftersale (empty means whole order)',
    type: [String],
  })
  aftersaleOrderItemIds?: string[];

  @ApiPropertyOptional({
    description: 'OrderItem IDs that have already been refunded or are currently refunding',
    type: [String],
  })
  refundedOrderItemIds?: string[];

  @ApiPropertyOptional({
    description: 'Original order ID when this order is a derived remake order',
    nullable: true,
  })
  remakeFromOrderId?: string | null;

  @ApiPropertyOptional({
    description: 'Original order No when this order is a derived remake order',
    nullable: true,
  })
  remakeFromOrderNo?: string | null;

  @ApiPropertyOptional({
    description: 'Original OrderItem IDs covered by this remake order',
    type: [String],
  })
  remakeSourceOrderItemIds?: string[];

  @ApiPropertyOptional({
    description: 'Derived remake orders for this original order (supports partial remake tracking)',
  })
  remakeOrders?: Array<{
    id: string;
    orderNo: string | null;
    status: string;
    remakeSourceOrderItemIds: string[];
    createdAt: string;
  }>;

  @ApiPropertyOptional({
    description: 'Cumulative refund summary for multi-partial refunds',
  })
  refundSummary?: {
    totalRefunded: number;
    pendingRefundAmount?: number;
    offlineRefundedAmount?: number;
    remainingRefundable: number;
    refundCount: number;
  };

  @ApiPropertyOptional({
    description: 'Wechat refund status. Only success=true means money has been returned.',
    nullable: true,
    type: OrderRefundStatusResponseDto,
  })
  refundStatus?: OrderRefundStatusResponseDto | null;

  @ApiPropertyOptional({
    description: 'Wechat refund attempt records for audit and retry.',
    type: [OrderRefundRecordResponseDto],
  })
  refundRecords?: OrderRefundRecordResponseDto[];

  @ApiPropertyOptional({
    description: 'Production photos (原料照片)',
    nullable: true,
  })
  productionPhotos?: {
    unitId: string;
    photos: string[];
    uploadedAt: string | null;
  } | null;

  @ApiPropertyOptional({
    description:
      '免费补发：本单是哪张原单的补发单（普通订单为 null）。用于顾客与客服识别"这是一份补寄"',
    nullable: true,
  })
  reshipFromOrderId?: string | null;

  @ApiPropertyOptional({
    description: '管理员内部自用单（0 元免发货、完工自动结案）',
    example: false,
  })
  isSelfUse?: boolean;

  @ApiPropertyOptional({
    description: '是否无需发货（自用/内部单）',
    example: false,
  })
  noShippingRequired?: boolean;

  @ApiPropertyOptional({
    description: '试吃装成品保质期（月），仅 TASTING_PACK 订单返回',
    example: 6,
    nullable: true,
  })
  tastingPackShelfLifeMonths?: number;
}

export class AdminOrderDto extends OrderDto {
  @ApiPropertyOptional({
    description: 'Internal admin remark for production staff',
    example: '客户要求本批次拆分打包，并优先安排上午制作',
    nullable: true,
  })
  adminRemark?: string | null;

  @ApiPropertyOptional({
    description: 'Whether this order requires sous-vide cooking after vacuum packing',
    example: false,
  })
  requiresSousVide?: boolean;
}

export class OrderSummaryDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ enum: OrderStatus })
  status!: OrderStatus;

  @ApiProperty({ enum: OrderType })
  type!: OrderType;

  cancellationReason?: string | null;
  aftersaleType?: string | null;
  /** 免费补发：本单是哪张原单的补发单；普通订单为 null */
  reshipFromOrderId?: string | null;
  /** 管理员内部自用单标识 */
  isSelfUse?: boolean;
  refundStatus?: OrderRefundStatusResponseDto | null;

  /**
   * 可读订单号（2026-10-30）。
   * 顾客在列表上要能报出"哪一单"，所以摘要也带上；
   * 2026 年之前的老订单可能没有，前端整行不渲染。
   */
  @ApiPropertyOptional({
    description: 'Human-readable order number (null for legacy orders)',
    example: 'SK20261030-001',
    nullable: true,
  })
  orderNo?: string | null;

  /**
   * 预计发货日（2026-10-30）：制作日 + 1 天。
   * 与订单详情页同一口径，未排产时为 null（前端显示"等待排期"）。
   */
  @ApiPropertyOptional({
    description: 'Estimated shipping date (production date + 1 day)',
    example: '2026-11-02T00:00:00.000Z',
    nullable: true,
  })
  estimatedShippingDate?: string | null;

  /** 已发货订单的运单号；未发货为 null */
  @ApiPropertyOptional({
    description: 'Shipping tracking number',
    example: 'SF1234567890',
    nullable: true,
  })
  trackingNumber?: string | null;

  /** 承运商代码（SF / STO / YTO / ZTO / EMS） */
  @ApiPropertyOptional({
    description: 'Shipping carrier code',
    example: 'SF',
    nullable: true,
  })
  carrierCode?: string | null;

  @ApiProperty({ example: 299.99 })
  totalAmount!: number;

  @ApiProperty({ example: 2 })
  itemCount!: number;

  @ApiPropertyOptional({
    description: '整单所有明细袋数之和',
    example: 10,
  })
  totalPackageCount?: number;

  @ApiPropertyOptional({
    description: '整单所有明细鲜食净重之和（g）',
    example: 2400,
  })
  totalQuantityG?: number;

  @ApiPropertyOptional({
    description: '多食谱订单各道菜摘要（供订单列表展示与带规格复购）',
  })
  itemsSummary?: Array<{
    recipeId: string;
    recipeName: string;
    quantityG: number;
    packageCount: number;
    packageSpecG: number;
    packagePlan?: OrderPackagePlanItemDto[] | null;
    dailyIntakeG?: number | null;
    discountRate?: number;
    discountTag?: string;
    itemDisplayTotal?: number;
  }>;

  @ApiPropertyOptional({
    description: '试吃装商品编号（仅 TASTING_PACK 返回）',
    example: 'TPABC123',
    nullable: true,
  })
  tastingPackCode?: string | null;

  @ApiPropertyOptional({
    description: '试吃装套数（仅 TASTING_PACK 返回）',
    example: 2,
    nullable: true,
  })
  tastingPackSets?: number | null;

  @ApiPropertyOptional({
    description: '多食谱鲜食单去重后的逻辑食谱 ID 列表（仅 items.length > 1 的 FRESH_FOOD 返回）',
    type: [String],
  })
  multiRecipeIds?: string[];

  @ApiPropertyOptional({
    description: '多食谱鲜食单食谱行数（仅 items.length > 1 的 FRESH_FOOD 返回）',
    example: 2,
  })
  multiRecipeCount?: number;

  @ApiProperty({
    description: 'Order creation timestamp',
    example: '2025-01-20T10:30:00.000Z',
  })
  createdAt!: string;

  paymentDeadline?: string | null;
  paymentRemainingSeconds?: number | null;
  paymentTimeoutMinutes?: number | null;
  paymentAutoCloseEnabled?: boolean | null;
  paymentMethod?: string | null;
  transactionId?: string | null;
  paymentStatus?: 'PENDING' | 'SUCCESS' | 'FAILED' | null;

  firstItem?: {
    dog?: {
      id: string;
      name: string;
      breedName?: string;
      weightKg?: number;
      gender?: string;
      mealsPerDay?: number;
    };
    recipeSnapshot?: {
      id: string;
      name: string;
      coverImageUrl?: string | null;
      series_life_stage?: string | null;
      series_life_stage_label?: string | null;
    };
    packageCount: number;
    packageSpecG: number;
    packagePlan?: OrderPackagePlanItemDto[] | null;
    dailyIntakeG?: number | null;
    /** 试吃装商品 ID（鲜食为 null），让顾客端能识别这是现货订单 */
    tastingPackId?: string | null;
  };

  address?: {
    recipientName: string;
    regionText: string;
    detailAddress: string;
  };
}
