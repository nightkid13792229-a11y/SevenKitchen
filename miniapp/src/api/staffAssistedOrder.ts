import { request } from '../utils/api'
import type { FinanceAccountCode } from '../utils/finance-account'

/**
 * 订单中心 · 代客下单（成品鲜食）专用接口。
 *
 * 与旧的 `staff-customer-service/assisted-order` 页面用的那组接口分开，
 * 是因为这一版要的东西不一样：食谱要能跨顾客挑、饭量和报价要能先算一遍。
 * 旧接口保持不动，等旧页面下线后自然废弃。
 */

export type AssistedRecipeOwnershipKind = 'WINDOW' | 'OWN_CUSTOM' | 'OTHER_CUSTOM'

export interface AssistedRecipeOwnership {
  kind: AssistedRecipeOwnershipKind
  customerId: string | null
  customerName: string | null
  dogId: string | null
  dogName: string | null
  breedName: string | null
}

export interface AssistedRecipeOption {
  id: string
  internalId?: string
  version: number
  name: string
  status: string
  sourceLabel: string
  coverImageUrl: string | null
  ownership: AssistedRecipeOwnership
  fit: {
    level: 'OK' | 'WARN'
    reasons: string[]
  }
}

export interface AssistedRecipeOptionsResult {
  items: AssistedRecipeOption[]
  total: number
  /** 四档筛选各自的数量（按当前搜索词统计，不受当前选中档影响） */
  counts?: {
    all: number
    window: number
    ownCustom: number
    otherCustom: number
  }
}

export interface PortionPreview {
  dailyIntakeG: number
  perMealIntakeG: number
  mealsPerDay: number
  days: number
  totalG: number
  suggestedPackagePlan: Array<{ packageSpecG: number; packageCount: number }>
  minOrderG: number
}

export interface AssistedPricing {
  amountProduct: number
  amountShipping: number
  amountTotal: number
}

export interface AssistedOrderItemPayload {
  recipeId: string
  quantityG: number
  packageCount: number
  packageSpecG: number
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>
  cycleDays: number
  dailyIntakeG?: number
}

/** 员工代客下单可选的线下收款渠道（与后端 OFFLINE_PAYMENT_CHANNELS 一致） */
export type AssistedOfflinePaymentChannel =
  | 'OFFLINE_WECHAT'
  | 'OFFLINE_ALIPAY'
  | 'OTHER'

export interface CreateAssistedOrderPayload {
  customerId: string
  dogId: string
  addressId?: string
  type?: 'FRESH_FOOD'
  targetProductionDate?: string | null
  actualAmount?: number
  /** 是否当场已收款；不传后端按 true 处理，关掉时显式传 false */
  collected?: boolean
  /** 线下收款渠道；collected 为 true 时生效，默认由后端按微信处理 */
  paymentChannel?: AssistedOfflinePaymentChannel
  /**
   * 收到哪个账户（2026-11-19 账户化）。**顶层字段**，不在 payment 里：
   * 后端 `POST /staff-customer-service/orders/assisted` 读 `body.paymentAccount`，
   * 非法值 400 且零写入；缺省由后端落「我的微信」。
   */
  paymentAccount?: FinanceAccountCode
  amountAdjustReason?: string
  remark?: string
  recipeSource?: string
  items: AssistedOrderItemPayload[]
}

export interface CustomerAddressForAssist {
  id: string
  recipientName: string
  phone: string
  region?: {
    province?: string
    city?: string
    district?: string
  } | null
  regionText: string
  detail: string
  isDefault: boolean
}

/** 搜顾客（包含无账号顾客，结果里 `isGuest` 为 true 的要标出来） */
export function searchCustomersForAssist(keyword: string) {
  return request<Array<Record<string, any>>>({
    url: '/staff/customer-service/customers/search',
    method: 'GET',
    data: { keyword },
  })
}

/** 代客下单可选的食谱：橱窗 + 全部定制（含别人家狗狗的） */
export function listAssistedRecipeOptions(
  dogId: string,
  params: {
    customerId: string
    keyword?: string
    ownership?: string
    page?: number
    pageSize?: number
  },
) {
  return request<AssistedRecipeOptionsResult>({
    url: `/staff/customer-service/dogs/${dogId}/assisted-recipe-options`,
    method: 'GET',
    data: params,
  })
}

/** 饭量预览：按狗狗体重和食谱能量密度算每天吃多少克 */
export function previewPortion(dogId: string, recipeId: string, days: number) {
  return request<PortionPreview>({
    url: `/staff/customer-service/dogs/${dogId}/portion-preview`,
    method: 'GET',
    data: { recipeId, days },
  })
}

/** 员工报价预览（不落价格快照） */
export function previewAssistedPricing(payload: {
  customerId: string
  dogId: string
  addressId?: string
  items: AssistedOrderItemPayload[]
}) {
  return request<AssistedPricing>({
    url: '/staff/customer-service/orders/pricing-preview',
    method: 'POST',
    data: { ...payload, type: 'FRESH_FOOD' },
  })
}

/** 给顾客新增收货地址（无账号顾客只能由管理员代录） */
export function createCustomerAddress(
  customerId: string,
  payload: {
    recipientName: string
    phone: string
    region: { province: string; city: string; district: string }
    detail: string
    isDefault?: boolean
  },
) {
  return request<CustomerAddressForAssist>({
    url: `/staff/customer-service/customers/${customerId}/addresses`,
    method: 'POST',
    data: payload,
  })
}

/** 管理员编辑顾客已有收货地址（改门牌号/手机号时避免重复新建） */
export function updateCustomerAddress(
  customerId: string,
  addressId: string,
  payload: {
    recipientName: string
    phone: string
    region: { province: string; city: string; district: string }
    detail: string
    isDefault?: boolean
  },
) {
  return request<CustomerAddressForAssist>({
    url: `/staff/customer-service/customers/${customerId}/addresses/${addressId}`,
    method: 'PUT',
    data: payload,
  })
}

/** 新建无账号顾客 */
export function createGuestCustomer(payload: {
  name: string
  phone?: string
  wechat?: string
  note?: string
}) {
  return request<{ customerId: string }>({
    url: '/admin/custom-recipe/guest-customers',
    method: 'POST',
    data: payload,
  })
}

/** 给无账号顾客建狗 */
export function createGuestDog(customerId: string, payload: Record<string, any>) {
  return request<{ dogId: string }>({
    url: `/admin/custom-recipe/guest-customers/${customerId}/dogs`,
    method: 'POST',
    data: payload,
  })
}

/** 下单（默认现场已收款，可显式 collected:false 留成待付款） */
export function createAssistedOrder(payload: CreateAssistedOrderPayload) {
  return request<Record<string, any>>({
    url: '/staff/customer-service/orders/assisted',
    method: 'POST',
    data: { type: 'FRESH_FOOD', ...payload },
  })
}
