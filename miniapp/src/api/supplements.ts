/**
 * Supplements API
 * 补剂商城：报价、下单、我的补剂订单
 */

import { request } from '../utils/api'

export interface SupplementQuoteLineInput {
  ingredientId: string
  /** 旧协议：手机算的量；新协议带 recipeItemId 时可不传，服务端重算 */
  amount?: number
  /** 新协议：对应的食谱行 */
  recipeItemId?: string
}

export interface SupplementQuoteLineResult {
  ingredientId: string
  name: string
  unit: string
  physicalForm: string
  requestedAmount: number
  packedAmount: number
  unitCost: number
  cost: number
  price: number
  bags: number
  shelfLifeMonths: number
}

export interface SupplementQuote {
  lines: SupplementQuoteLineResult[]
  bagCount: number
  supplementCost: number
  supplementPrice: number
  serviceFee: number
  packagingFee: number
  goodsSubtotal: number
  shippingFee: number
  shippingDescription: string
  freeShipping: boolean
  /** 包邮门槛；null = 没设门槛（一律收运费）。用于显示"再买 X 可包邮" */
  freeShippingThreshold: number | null
  total: number
  warnings: string[]
  /** 本次购买几份（1 = 不加量） */
  portionMultiplier: number
  /** @deprecated 2026-11-01 起补剂不再有"天"，恒为 null */
  totalDays: number | null
  /** @deprecated 2026-11-01 起不再计算每天成本，恒为 null */
  perDayCost: number | null
  /** 当前这张制作单最多能选几份（只看份数上限） */
  maxPortionMultiplier: number
  /**
   * 每个可选份数的结果（含总价与是否包邮），服务端已算好。
   * 界面直接渲染成选项卡片，不做任何乘法。
   */
  portionOptions: SupplementPortionOption[]
}

export interface SupplementPortionOption {
  multiplier: number
  /** @deprecated 2026-11-01 起不再计算天数，恒为 null */
  totalDays: number | null
  goodsSubtotal: number
  /** 本档是否达到免分装服务费（免人工）门槛 */
  serviceFeeWaived?: boolean
  shippingFee: number
  total: number
  freeShipping: boolean
  perDayCost: number | null
}

export interface SupplementUnavailableLine {
  ingredientId: string
  name: string
  reason: string
}

export interface SupplementQuoteResponse {
  /**
   * 全部补剂都不可买时是一条**零值报价**（lines 为空、金额全 0），
   * 不是 null —— 老版本读 `quote.lines` 会崩。
   */
  quote: SupplementQuote
  unavailable: SupplementUnavailableLine[]
  enabled: boolean
  /** 库存软提示；不阻止下单 */
  inventoryWarnings?: string[]
  /** 最低起送金额（商品小计口径）；0 = 不限制 */
  minOrderAmount: number
  /** 补剂订单支付超时（分钟）；0 = 不自动关单 */
  paymentTimeoutMinutes: number
  /** 单笔分装袋数超过它就提示"发货会顺延" */
  bulkBagThreshold: number
}

export interface SupplementOrderItemOriginal {
  ingredientId: string
  name: string
  brand: string | null
  productModel: string | null
  unit: string
  packedAmount: number
  price?: number | null
}

export interface SupplementOrderItem {
  id: string
  ingredientId: string
  sourceIngredientId?: string | null
  originalItem?: SupplementOrderItemOriginal | null
  adjustedAt?: string | null
  name: string
  brand: string | null
  productModel: string | null
  physicalForm: string | null
  unit: string
  requestedAmount: number
  packedAmount: number
  unitCost: number
  cost: number
  price: number
  bags: number
  shelfLifeMonths: number
  batchNo: string | null
  sourceExpiryDate: string | null
  packedExpiryDate: string | null
  packedAt: string | null
}

export interface SupplementOrder {
  id: string
  orderNo: string
  status: string
  bagCount: number
  amountSupplement: number
  amountServiceFee: number
  amountPackaging: number
  amountGoods: number
  amountShipping: number
  amountTotal: number
  shippingDescription: string | null
  receiverName: string
  receiverPhone: string
  receiverRegion: string
  receiverDetail: string
  recipeId: string | null
  recipeName: string | null
  dogId: string | null
  dogName: string | null
  cycleDays: number | null
  /**
   * 本次购买几份（1 = 不加量）。
   * 合并订单列表要标出「加量 N 份」，所以这里跟着后端返回一起声明；
   * 老数据可能没有这个字段，读取时按 1 处理。
   */
  portionMultiplier?: number
  /** 本次覆盖的总天数；服务端没算出来时为 null */
  totalDays?: number | null
  remark: string | null
  paymentMethod?: string | null
  hasTransactionId?: boolean
  paymentStatus: string | null
  paidAt: string | null
  /** 分装日（预计发货日）；null = 待排期 */
  packingDate?: string | null
  hasOpenAftersale?: boolean
  openAftersaleLabel?: string | null
  aftersaleType: string | null
  aftersaleReason: string | null
  trackingNumber: string | null
  carrierCode: string | null
  shippedAt: string | null
  createdAt: string
  adjustmentNote?: string | null
  adjustedAt?: string | null
  adjustedAmountTotal?: number | null
  priceDiffRefundAmount?: number | null
  priceDiffSubsidyAmount?: number | null
  priceDiffRefundStatus?: string | null
  priceDiffRefundedAt?: string | null
  refundStatus?: string | null
  refundAmount?: number | null
  items: SupplementOrderItem[]
}

export interface CreateSupplementOrderPayload {
  addressId: string
  lines: SupplementQuoteLineInput[]
  recipeId?: string
  recipeName?: string
  dogId?: string
  dogName?: string
  /** @deprecated 2026-11-01 起补剂不用天数；字段保留只为兼容后端老接口 */
  cycleDays?: number
  /** 来源 DIY 制作单；首次下单补剂时后端用它冻结快照 */
  diySheetId?: string
  /** 购买套数，1 = 不加量；1~99，服务端校验 */
  portionMultiplier?: number
  /** 顾客在确认弹层里看到的合计（整数分）；不一致服务端会拒绝建单 */
  expectedTotal?: number
  /** 一次提交流程的幂等键；重试复用同一个值，服务端据此只建一笔单 */
  clientRequestId?: string
  remark?: string
}

export const SUPPLEMENT_ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: '待付款',
  PAID: '待发货',
  PACKING: '待发货',
  PACKED: '待发货',
  SHIPPED: '已发货',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  AFTERSALE: '售后处理中'
}

/** 补剂商城是否开放 */
export function fetchSupplementShopStatus() {
  return request<{ enabled: boolean }>({
    url: '/supplements/shop-status',
    method: 'GET',
    quiet: true
  } as any)
}

/**
 * 按制作单的补剂清单报价。
 *
 * @param lines 补剂清单（只给 id 与用量，价格由服务端现算）
 * @param options.portionMultiplier 加量份数，1 = 不加量
 *
 * 2026-11-01：补剂不再传天数（制作单没有"天"，效期也不再计算）。
 */
export function quoteSupplements(
  lines: SupplementQuoteLineInput[],
  options: {
    portionMultiplier?: number
    diySheetId?: string
  } = {}
) {
  return request<SupplementQuoteResponse>({
    url: '/supplements/quote',
    method: 'POST',
    // 错误由下单页用行内横幅展示：网络层再弹一次 toast 会把真实原因盖掉
    suppressErrorToast: true,
    data: {
      lines,
      ...(options.portionMultiplier !== undefined
        ? { portionMultiplier: options.portionMultiplier }
        : {}),
      ...(options.diySheetId ? { diySheetId: options.diySheetId } : {})
    }
  })
}

/** 创建补剂订单 */
export function createSupplementOrder(payload: CreateSupplementOrderPayload) {
  return request<SupplementOrder>({
    url: '/supplement-orders',
    method: 'POST',
    suppressErrorToast: true,
    data: payload
  })
}

/** 我的补剂订单列表 */
export function fetchSupplementOrders(params: {
  page?: number
  pageSize?: number
  status?: string
} = {}) {
  return request<{
    items: SupplementOrder[]
    total: number
    page: number
    pageSize: number
  }>({
    url: '/supplement-orders',
    method: 'GET',
    data: params
  })
}

/** 补剂订单详情 */
/** 取消未分装补剂订单（PAID 会走全额退款 case） */
export function cancelSupplementOrder(orderId: string, reason?: string) {
  return request({
    url: `/supplement-orders/${orderId}/cancel`,
    method: 'POST',
    data: reason ? { reason } : {}
  })
}

/** 申请补剂售后 */
export function createSupplementAftersale(
  orderId: string,
  payload: {
    requestType: 'REFUND' | 'RESHIP' | 'OTHER'
    reason: string
    photos?: string[]
    amount?: number
  }
) {
  return request({
    url: `/supplement-orders/${orderId}/aftersales`,
    method: 'POST',
    data: payload
  })
}

export interface SupplementAftersale {
  id: string
  caseNo: string
  status: string
  requestType: string
  requestedReason: string
  requestedPhotos?: string[]
  refundAmount: number | null
  refundStatus: string | null
  reshipOrderNo: string | null
  handlingNote: string | null
  createdAt: string
}

/** 补剂订阅消息模板（后端按环境变量返回，未配置为 null） */
export function fetchSupplementSubscribeTemplates() {
  return request<{
    scheduled: string | null
    shipped: string | null
    delay: string | null
    aftersale: string | null
  }>({
    url: '/supplements/subscribe-templates',
    method: 'GET'
  })
}

type SupplementSubscribeKind = 'scheduled' | 'shipped' | 'delay' | 'aftersale'
type SupplementSubscribeTemplates = Record<SupplementSubscribeKind, string | null>

let cachedSubscribeTemplates: SupplementSubscribeTemplates | null = null

/** 页面加载时预取模板；提交时才能同步调用 wx.requestSubscribeMessage */
export async function prefetchSupplementSubscriptions(): Promise<void> {
  try {
    const res = await fetchSupplementSubscribeTemplates()
    if (res.code !== 0) return
    cachedSubscribeTemplates = {
      scheduled: res.data?.scheduled || null,
      shipped: res.data?.shipped || null,
      delay: res.data?.delay || null,
      aftersale: res.data?.aftersale || null
    }
  } catch {
    cachedSubscribeTemplates = null
  }
}

/**
 * 在用户点击提交时请求订阅授权。
 * 微信一次最多 3 个模板：下单要排期/发货/延迟，售后单独请求售后模板。
 */
export async function requestSupplementSubscriptions(
  // 只订阅「发货提醒」：顾客明确不要养宠日历/排期这类与补剂无关的提醒
  kinds: SupplementSubscribeKind[] = ['shipped']
): Promise<void> {
  const ids = cachedSubscribeTemplates
    ? Array.from(
        new Set(
          kinds
            .map((kind) => cachedSubscribeTemplates?.[kind])
            .filter((item): item is string => Boolean(item))
        )
      ).slice(0, 3)
    : []
  const reqSub =
    (typeof uni !== 'undefined' && (uni as any).requestSubscribeMessage) ||
    (typeof wx !== 'undefined' && wx.requestSubscribeMessage)
  if (ids.length === 0 || !reqSub) return
  await new Promise<void>((resolve) => {
    reqSub({
      tmplIds: ids,
      success: () => resolve(),
      fail: () => resolve()
    })
  })
}

/** 下单前预计分装/发货日 */
export function fetchSupplementPackingDate() {
  return request<{ packingDate: string | null; autoScheduleEnabled: boolean }>({
    url: '/supplements/packing-date',
    method: 'GET'
  })
}

/** 补剂售后政策 */
export function fetchSupplementPolicy() {
  return request<{ aftersalePolicy: string | null; aftersaleWindowDays: number }>({
    url: '/supplements/policy',
    method: 'GET'
  })
}

/** 补剂订单关联的制作单快照 */
export function fetchSupplementSnapshot(orderId: string) {
  return request<{
    orderNo: string
    snapshot: any
    snapshotAt: string | null
    legacy: boolean
  }>({
    url: `/supplement-orders/${orderId}/snapshot`,
    method: 'GET'
  })
}

/** 补剂订单的售后记录 */
export function fetchSupplementAftersales(orderId: string) {
  return request<SupplementAftersale[]>({
    url: `/supplement-orders/${orderId}/aftersales`,
    method: 'GET'
  })
}

/** 未发货改地址 */
export function updateSupplementAddress(
  orderId: string,
  payload: { addressId: string; setAsDefault?: boolean }
) {
  return request({
    url: `/supplement-orders/${orderId}/address`,
    method: 'PATCH',
    data: payload
  })
}

/** 再次购买报价（不直接建单） */
export function repurchaseSupplementOrder(orderId: string) {
  return request({
    url: `/supplement-orders/${orderId}/repurchase`,
    method: 'POST'
  })
}

export function fetchSupplementOrderDetail(id: string) {
  return request<SupplementOrder>({
    url: `/supplement-orders/${id}`,
    method: 'GET'
  })
}

export interface SupplementPayParams {
  appId: string
  timeStamp: string
  nonceStr: string
  package: string
  signType: string
  paySign: string
}

export interface SupplementPaymentResult {
  provider: string
  mode: string
  orderId: string
  status: string
  amountTotal: number
  paymentDeadline: string | null
  paymentRemainingSeconds: number | null
  paymentTimeoutMinutes: number
  autoCloseUnpaid: boolean
  payParams: SupplementPayParams | null
}

/** 发起微信支付，拿小程序调起支付所需参数 */
export function paySupplementOrder(orderId: string) {
  return request<SupplementPaymentResult>({
    url: `/supplement-orders/${orderId}/pay`,
    method: 'POST',
    quiet: true
  } as any)
}

/** 主动查询支付结果（回调丢失时兜底） */
export function syncSupplementPayment(orderId: string) {
  return request<{ status: string; paid: boolean; tradeState: string | null }>({
    url: `/supplement-orders/${orderId}/sync-payment`,
    method: 'POST',
    quiet: true
  } as any)
}

/**
 * 一键购买补剂的草稿：从 DIY 制作单页写入，下单页读取。
 * 补剂行带用量，不适合塞进 URL，因此走本地存储。
 */
export interface SupplementPurchaseDraftLine {
  ingredientId: string
  /** 新协议：对应的食谱行；给了它服务端会重算用量 */
  recipeItemId?: string
  amount?: number
  /** 仅用于首屏占位展示，价格与最终名称以服务端报价为准 */
  name?: string
  unit?: string
  /** 品牌 / 规格（如「Now Foods / 100粒」）。报价接口不返回，由制作单带过来 */
  specText?: string
}

export interface SupplementPurchaseDraft {
  lines: SupplementPurchaseDraftLine[]
  recipeId?: string
  recipeName?: string
  dogId?: string
  dogName?: string
  /** @deprecated 2026-11-01 起补剂不用天数；字段保留只为兼容后端老接口 */
  cycleDays?: number
  /** 来源 DIY 制作单；首次下单补剂时后端用它冻结快照 */
  diySheetId?: string
  /** 复购时沿用原单份数 */
  portionMultiplier?: number
  /**
   * 顾客在 DIY 配置页选的快速天数（自定义分装时为 null）。
   * 制作单本身不存天数，这个值只用来在下单页把当时的**选择**原样高亮出来。
   */
  packageCycleDays?: number | null
  /** 顾客在 DIY 配置页是否处于「自定义分装」模式 */
  packagePlanIsCustom?: boolean
  /** 复购来源订单号，用于后端审计 */
  reorderFromOrderNo?: string
}

const DRAFT_STORAGE_KEY = 'supplementPurchaseDraft'

export function saveSupplementPurchaseDraft(draft: SupplementPurchaseDraft) {
  uni.setStorageSync(DRAFT_STORAGE_KEY, draft)
}

export function readSupplementPurchaseDraft(): SupplementPurchaseDraft | null {
  try {
    const raw = uni.getStorageSync(DRAFT_STORAGE_KEY)
    if (!raw) return null
    const draft = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!draft || !Array.isArray(draft.lines) || draft.lines.length === 0) {
      return null
    }
    return draft as SupplementPurchaseDraft
  } catch (error) {
    console.warn('[Supplement] 读取购买草稿失败:', error)
    return null
  }
}

export function clearSupplementPurchaseDraft() {
  uni.removeStorageSync(DRAFT_STORAGE_KEY)
}

/**
 * 补剂三口径（2026-11-15）：参考产品 / 预分装池 / DIY 推荐商品。
 * 带 diySheetId 时按制作单冻结的食谱版本解析。
 */
export function fetchSupplementPlan(
  recipeId: string,
  params: { totalWeightG?: number; diySheetId?: string } = {},
) {
  return request<any>({
    url: `/recipes/${recipeId}/supplement-plan`,
    method: 'GET',
    data: params,
  })
}

export interface SupplementWechatLogisticsTokenResult {
  supported: boolean
  waybillToken?: string
  trackingNumber?: string
  carrierCode?: string
  reason?: string
}

/** 获取补剂订单微信官方物流查询组件 waybill_token */
export function getSupplementOrderWechatLogisticsToken(
  orderId: string,
  options?: { refresh?: boolean },
) {
  return request<SupplementWechatLogisticsTokenResult>({
    url: `/supplement-orders/${encodeURIComponent(orderId)}/wechat-logistics-token`,
    method: 'GET',
    data: options?.refresh ? { refresh: '1' } : undefined,
    quiet: true,
    suppressErrorToast: true,
  })
}
