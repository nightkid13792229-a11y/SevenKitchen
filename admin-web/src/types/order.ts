/**
 * 订单状态枚举
 * Phase 9: E-commerce Standard Order Status
 * Aligned with backend OrderStatus enum
 */
export enum OrderStatus {
  INIT = 'INIT',
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  PAID = 'PAID',
  PURCHASING = 'PURCHASING',
  IN_PRODUCTION = 'IN_PRODUCTION',
  FREEZING = 'FREEZING',
  SHIPPED = 'SHIPPED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  AFTERSALE = 'AFTERSALE'
}

/**
 * 订单类型枚举
 */
export enum OrderType {
  FRESH_FOOD = 'FRESH_FOOD',
  CUSTOM_SERVICE = 'CUSTOM_SERVICE',
  /** 试吃装（现货）：只扣成品库存，不采购、不排产 */
  TASTING_PACK = 'TASTING_PACK'
}

/**
 * 支付状态枚举
 */
export enum PaymentStatus {
  PENDING = 'PENDING',
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED'
}

/**
 * 取消操作者类型
 */
export type CancelledBy = 'customer' | 'admin' | 'system'

/**
 * 食谱快照
 */
export interface RecipeSnapshot {
  id: string
  version: number
  name: string
  description?: string
  baseRecipe?: string
  ingredients: {
    ingredientId: string
    ingredientName: string
    amountG: number
  }[]
  healthTags?: string[]
  preparationMethod?: string
}

/**
 * 订单项
 */
export interface OrderItem {
  id: string
  orderId: string
  dogId?: string
  recipeSnapshot: RecipeSnapshot
  quantityG: number
  packageCount: number
  packageSpecG: number
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }> | null
  customRequirements?: string
  dailyIntakeG: number
  productionBatchId?: string
  allocatedAt?: string
  dog?: {
    id: string
    name: string
    breedName?: string
    weightKg?: number
    gender?: string
  }
  totalPrice?: number
  itemDisplayTotal?: number
  itemOriginalTotal?: number
  discountRate?: number
  discountTag?: string
  discountAmount?: number
}

/**
 * 价格分解快照
 */
export interface PricingBreakdown {
  costIngredients: number
  costPackaging: number
  costLabor: number
  costOverhead: number
  totalProductCost: number
  productPrice: number
  originalProductPrice?: number
  discountRate?: number
  discountAmount?: number
  originalTotalPrice?: number
  shippingFee: number
  totalPrice: number
}

/**
 * 订单财务结算摘要
 */
export interface OrderFinancialSummary {
  orderId: string
  isSelfUse?: boolean
  amountTotal: number
  revenue: number
  netRevenue: number
  estimatedCost: number
  estimatedMargin: number | null
  actualCost: number | null
  actualMargin: number | null
  shortageAdjustmentAmount: number
  requiresCustomerPayment: boolean
  refundStatus: OrderRefundStatus | null
  adjustmentSummary: {
    totalIncreaseAmount: number
    totalDecreaseAmount: number
    pendingExtraPaymentAmount: number
    pendingRefundAmount: number
    settledExtraPaymentAmount: number
    settledRefundAmount: number
    netAdjustmentAmount: number
    netRevenue: number
  }
  adjustments: OrderSettlementAdjustment[]
  settlementStatus: 'PENDING' | 'SETTLED'
  latestSettlement: {
    id: string
    productionBatchId: string
    productionBatchSettlementId: string
    plannedOutputG: number
    actualOutputG: number
    shortageG: number
    settledAt: string | null
    createdAt: string | null
  } | null
}

export interface OrderRefundStatus {
  exists: boolean
  success: boolean
  status: string
  statusText: string
  amount: number
  outRefundNo: string | null
  refundId: string | null
  successTime: string | null
  createdAt: string | null
  updatedAt: string | null
}

export interface OrderRefundRecord {
  id: string
  orderId: string
  outRefundNo: string
  refundId: string | null
  amount: number
  totalAmount: number
  reason: string
  source: string
  status: string
  statusText: string
  success: boolean
  operatorId: string | null
  operatorName: string | null
  operatorPhone: string | null
  operatorRole: string | null
  adjustmentId: string | null
  orderItemIds?: string[]
  errorMessage: string | null
  requestedAt: string | null
  notifiedAt: string | null
  successTime: string | null
  createdAt: string | null
  updatedAt: string | null
}

export interface OrderSettlementAdjustment {
  id: string
  orderId: string
  sourceType: string
  sourceId: string | null
  adjustmentType: string
  amount: number
  reason: string
  status: 'PENDING' | 'SETTLED' | 'CANCELLED' | string
  requiresCustomerPayment: boolean
  visibleToCustomer: boolean
  createdBy: string
  createdById: string | null
  metadata: unknown
  settledAt: string | null
  createdAt: string | null
  updatedAt: string | null
}

/**
 * 订单基础信息
 */
export interface Order {
  id: string
  customerId: string
  status: OrderStatus
  type: OrderType
  createdAt: string
  targetProductionDate: string | null
  amountProduct: number
  amountShipping: number
  amountTotal: number
  items: OrderItem[]
  pricingBreakdown?: PricingBreakdown
  pricingBreakdownSnapshot?: PricingBreakdown
  dogId?: string
  addressId?: string
  address?: {
    id: string
    recipientName: string
    phone: string
    region?: {
      province?: string
      city?: string
      district?: string
    }
    regionText?: string
    detailAddress?: string
  } | null
  customer?: {
    id: string
    nickname?: string | null
    phone?: string | null
    avatarUrl?: string | null
  } | null
  trackingNumber?: string
  carrierCode?: string
  shippedAt?: string | null
  completedAt?: string | null
  cancelledAt?: string | null
  cancellationReason?: string
  cancelledBy?: CancelledBy
  paymentMethod?: string
  transactionId?: string
  paidAt?: string | null
  paymentStatus?: PaymentStatus
  noShippingRequired?: boolean
  isSelfUse?: boolean
  refundStatus?: OrderRefundStatus | null
  refundRecords?: OrderRefundRecord[]
  adminRemark?: string | null
  requiresSousVide?: boolean
  aftersaleType?: string
  aftersaleReason?: string
  aftersaleSince?: string | null
  aftersalePhotos?: string[]
  aftersaleOrderItemIds?: string[]
  refundedOrderItemIds?: string[]
  remakeFromOrderId?: string | null
  remakeFromOrderNo?: string | null
  remakeSourceOrderItemIds?: string[]
  remakeOrders?: Array<{
    id: string
    orderNo: string | null
    status: string
    remakeSourceOrderItemIds: string[]
    createdAt: string
  }>
  refundSummary?: {
    totalRefunded: number
    pendingRefundAmount?: number
    offlineRefundedAmount?: number
    remainingRefundable: number
    refundCount: number
  }
}

/**
 * 订单列表项（用于列表展示，包含关联信息）
 */
export interface OrderListItem extends Order {
  customerName?: string
  customerPhone?: string
  dogName?: string
  dogBreed?: string
  dogWeight?: number
  addressCity?: string
  addressDetail?: string
  addressReceiver?: string
  addressPhone?: string
  /** 本单是哪张原单的免费补发单；普通订单为 null */
  reshipFromOrderId?: string | null
}

/**
 * 订单统计信息
 * Phase 9: Simplified statistics aligned with e-commerce standards
 */
export interface OrderStats {
  total: number
  paidOrderCount?: number
  selfUseOrderCount?: number
  todayNew: number
  todayPaidNew?: number
  todaySelfUseNew?: number
  paidRevenue: number
  pendingPayment: number
  paid: number
  purchasing: number
  inProduction: number
  freezing: number
  shipped: number
  completed: number
  cancelled: number
  aftersale: number
}

/**
 * 订单历史记录
 */
export interface OrderHistory {
  id: string
  orderId: string
  fromStatus?: OrderStatus
  toStatus: OrderStatus
  operatedBy?: string
  operatedAt: string
  remark?: string
}

/**
 * 订单列表查询参数
 */
export interface OrderListParams {
  status?: OrderStatus[]
  type?: OrderType
  startDate?: string
  endDate?: string
  customerId?: string
  minAmount?: number
  maxAmount?: number
  keyword?: string
  page?: number
  pageSize?: number
}

/**
 * 订单列表响应
 */
export interface OrderListResponse {
  list: OrderListItem[]
  total: number
  page: number
  pageSize: number
}

/**
 * 状态配置
 */
export interface StatusConfig {
  text: string
  type: 'success' | 'warning' | 'danger' | 'info' | 'primary'
}

/**
 * 快递公司配置
 */
export interface CarrierConfig {
  code: string
  name: string
}

/**
 * 发货请求数据
 */
export interface ShipRequest {
  carrierCode: string
  trackingNumber: string
}

/**
 * 微信发货信息上传结果
 */
export interface WechatShippingUploadResult {
  success: boolean
  skipped?: boolean
  message: string
  response?: unknown
}

export interface WechatShippingUploadCandidate {
  orderId: string
  status: string
  paymentStatus: string | null
  transactionId: string | null
  trackingNumber: string | null
  carrierCode: string | null
  shippedAt: string | null
  customerName: string | null
  customerPhone: string | null
  lastUploadAt: string | null
  lastSuccess: boolean | null
  lastSkipped: boolean | null
  lastMessage: string | null
  reason: 'NO_UPLOAD_RECORD' | 'UPLOAD_FAILED' | 'UPLOAD_SKIPPED'
}

export interface WechatShippingUploadPendingSummary {
  pendingCount: number
  candidates: WechatShippingUploadCandidate[]
}

export interface WechatShippingBatchUploadResult {
  total: number
  success: number
  failed: number
  skipped: number
  results: Array<{
    orderId: string
    success: boolean
    skipped?: boolean
    message: string
  }>
}

/**
 * 取消订单请求数据
 */
export interface CancelRequest {
  reason: string
}
