import api from './index'

export type OrderCenterType = 'FOOD' | 'CUSTOM_RECIPE' | 'SUPPLEMENT'
export type UnifiedStatusGroup =
  | 'PENDING'
  | 'PENDING_PAYMENT'
  | 'IN_PROGRESS'
  | 'TO_SHIP'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED'

/**
 * 按真实阶段筛选（2026-11-08）：已付款 / 采购中 / 生产中 / 分装中 / 制作中 / 已交付。
 * 统一组继续兼容旧客户端；'PENDING'（草稿单）已不再显示。
 */
export type OrderCenterStatusFilter =
  | UnifiedStatusGroup
  | 'PAID'
  | 'PURCHASING'
  | 'IN_PRODUCTION'
  | 'PACKING'
  | 'MAKING'
  | 'DELIVERED'

export type OrderCenterSortBy = 'created_desc' | 'schedule_asc'
export type OrderCenterSelfUseScope = 'ALL' | 'PAID_ONLY' | 'SELF_USE_ONLY'

export type OrderCenterTodoFilter =
  | 'ALL_TODO'
  | 'ALL_URGENT'
  | 'ALL_TO_SHIP'
  | 'ALL_AFTERSALE'
  | 'FOOD_PAID'
  | 'FOOD_PRODUCING'
  | 'FOOD_TO_SHIP'
  | 'FOOD_AFTERSALE'
  | 'CUSTOM_PAID'
  | 'CUSTOM_MAKING'
  | 'CUSTOM_URGENT'
  | 'CUSTOM_AFTERSALE'
  | 'SUPPLEMENT_TO_SHIP'
  | 'SUPPLEMENT_UNPAID'
  | 'SUPPLEMENT_SHIPPED'
  | 'SUPPLEMENT_AFTERSALE'

export interface OrderCenterTodoCounts {
  all: {
    todo: number
    foodPaid: number
    customTodo: number
    urgent: number
    customUrgent: number
    foodUrgent: number
    supplementUrgent: number
    toShip: number
    foodToShip: number
    supplementToShip: number
    todayReadyToShip?: number
    aftersale: number
    needsRefundReview: number
  }
  food: {
    paid: number
    producing: number
    toShip: number
    todayReadyToShip?: number
    aftersale: number
    needsRefundReview: number
  }
  custom: {
    paid: number
    making: number
    urgent: number
    overdue: number
    soon: number
    aftersale: number
  }
  supplement: {
    toShip: number
    todayReadyToShip?: number
    unpaid: number
    shipped: number
    aftersale: number
  }
}

export interface OrderCenterSummary {
  orderCount: number
  validOrderCount: number
  cancelledCount: number
  paidOrderCount?: number
  selfUseOrderCount?: number
  grossAmount: number | null
  refundAmount: number | null
  netAmount: number | null
}

export interface OrderCenterQuery {
  type?: OrderCenterType
  foodSubtype?: 'ALL' | 'REGULAR' | 'TASTING_PACK'
  status?: OrderCenterStatusFilter
  dateFrom?: string
  dateTo?: string
  dateField?: 'created' | 'packing'
  keyword?: string
  aftersale?: boolean
  /** 只看赠送单（2026-10-30）；只对食谱定制生效 */
  gift?: boolean
  /** 隐藏内部测试单（排除非 CUSTOMER 账号，豁免正式内部自用单） */
  hideInternal?: boolean
  /** 只看今日可发（含逾期未发；不含自用/无需发货/退款中/已全额退款/售后） */
  readyToShipToday?: boolean
  /** 自用单筛选口径：ALL 全部 / PAID_ONLY 仅付费单 / SELF_USE_ONLY 仅自用单 */
  selfUseScope?: OrderCenterSelfUseScope
  /** 排序方式 */
  sortBy?: OrderCenterSortBy
  /** 顶部待办卡片快筛 */
  todoFilter?: OrderCenterTodoFilter
  page?: number
  pageSize?: number
}

export interface OrderCenterItem {
  type: OrderCenterType
  id: string
  orderNo: string
  customerId: string
  customerName: string | null
  customerPhone: string | null
  /** 顾客账号角色（CUSTOMER / STAFF / ADMIN）；非 CUSTOMER 显示「内部测试」 */
  customerRole: string | null
  statusGroup: UnifiedStatusGroup
  rawStatus: string
  /** 统一状态组的中文名（兼容旧接口，列表优先用 stageLabel） */
  statusLabel: string
  /** 真实阶段：已付款 / 采购中 / 生产中 / 分装中 / 制作中 / 已交付（2026-11-08） */
  stageLabel?: string
  subtypeLabel: string | null
  amountTotal: number | null
  /**
   * 退款（2026-12-04）：退款不改订单状态，后端读模型把微信原路退 +
   * 线下退款登记一起算好。旧接口没有这几个字段时按「没退过」处理。
   */
  refundAmount?: number
  refundPendingAmount?: number
  /** 退款是否正在微信处理中（员工端金额置 null 时仍可据此展示「退款处理中」） */
  isRefundProcessing?: boolean
  /** 实收 = 订单金额 − 已退；员工端不看金额，后端给 null */
  netAmount?: number | null
  refundState?: 'NONE' | 'PARTIAL' | 'FULL'
  /** 赠送单（2026-10-30）：金额 0，列表上要标出来 */
  isGift?: boolean
  /** 管理员内部自用单（2026-12-15）：0 元、不计商业营收、完工/交付自动完成 */
  isSelfUse?: boolean
  requiresSousVide?: boolean
  createdAt: string
  paidAt: string | null
  scheduledDate: string | null
  shippedAt: string | null
  completedAt: string | null
  hasOpenAftersale: boolean
  aftersaleLabel: string | null
  /** 退款待审核（鲜食退款单） */
  needsRefundReview?: boolean
  itemId?: string | null
  recipeId?: string | null
  recipeName?: string | null
  dogId?: string | null
  dogName?: string | null
  packageCount?: number | null
  packageSpecG?: number | null
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }> | null
  /** 食谱定制购买份数 */
  recipeQuantity?: number | null
  /** 食谱定制来源（SELF / ASSISTED） */
  orderSource?: string | null
  /** 食谱定制收款渠道 */
  paymentChannel?: string | null
  /** 鲜食 / 补剂支付方式 */
  paymentMethod?: string | null
  /** 食谱定制预计交付日（YYYY-MM-DD） */
  estimatedDeliveryDate?: string | null
  /** 补剂商品摘要 */
  supplementSummary?: string | null
  /** 补剂分装袋数 */
  bagCount?: number | null
  /** 统一预计可发货日（YYYY-MM-DD） */
  expectedShippingDate?: string | null
  /** 统一发货就绪结论 */
  shippingReadiness?: 'READY_TODAY' | 'BLOCKED' | 'UPCOMING' | 'NOT_APPLICABLE'
  /** 未就绪或拦截原因 */
  shippingBlockReason?: string | null
  /** 是否逾期未发 */
  isShippingOverdue?: boolean
  /** 逾期天数 */
  shippingOverdueDays?: number
  /** 补剂是否仍待确认已分装 */
  needsPackingConfirm?: boolean
}

export interface OrderCenterResponse {
  items: OrderCenterItem[]
  total: number
  page: number
  pageSize: number
  counts: {
    FOOD: number
    CUSTOM_RECIPE: number
    SUPPLEMENT: number
  }
  todoCounts?: OrderCenterTodoCounts
  summary?: OrderCenterSummary
}

export interface SupplementAftersaleCase {
  id: string
  caseNo: string
  orderType: string
  orderId: string
  orderNo: string | null
  customerId: string
  status: string
  requestType: string
  requestedReason: string
  requestedPhotos: string[]
  resolutionType: string | null
  refundAmount: number | null
  refundStatus: string | null
  refundOutNo: string | null
  refundId: string | null
  refundedAt: string | null
  reshipOrderNo: string | null
  handlingNote: string | null
  createdAt: string
  updatedAt: string
}

export const orderCenterApi = {
  list: (params?: OrderCenterQuery): Promise<OrderCenterResponse> =>
    api.get('/admin/order-center', { params }),

  listSupplementAftersales: (params?: {
    status?: string
    keyword?: string
    page?: number
    pageSize?: number
  }): Promise<{
    items: SupplementAftersaleCase[]
    total: number
    page: number
    pageSize: number
  }> => api.get('/admin/supplement-shop/aftersales', { params }),

  resolveSupplementAftersale: (
    id: string,
    data: {
      resolutionType: 'REFUND' | 'RESHIP' | 'REGISTER_ONLY' | 'REJECT'
      refundAmount?: number
      note?: string
      rejectReason?: string
    }
  ): Promise<SupplementAftersaleCase> =>
    api.post(`/admin/supplement-shop/aftersales/${id}/resolve`, data),
}
