/**
 * Orders API
 * 订单管理相关API调用（管理员端）
 */

import { request } from '../utils/api';
import type { FinanceAccountCode } from '../utils/finance-account';

export interface WechatPaymentResult {
  provider: 'WECHAT_PAY';
  mode: string;
  orderId: string;
  status: string;
  amountTotal: number;
  paymentDeadline: string | null;
  paymentRemainingSeconds: number | null;
  paymentTimeoutMinutes: number;
  autoCloseUnpaid: boolean;
  payParams: {
    appId: string;
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: 'RSA';
    paySign: string;
  } | null;
  orderInfo?: Record<string, any> | null;
}

export interface CustomerOrderFinancialSummary {
  orderId: string;
  settlementStatus: 'PENDING' | 'SETTLED';
  shortageAdjustmentAmount: number;
  requiresCustomerPayment: boolean;
  refundStatus: {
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
  } | null;
  adjustmentSummary: {
    totalIncreaseAmount: number;
    totalDecreaseAmount: number;
    pendingExtraPaymentAmount: number;
    pendingRefundAmount: number;
    settledExtraPaymentAmount: number;
    settledRefundAmount: number;
    netAdjustmentAmount: number;
    netRevenue: number;
  };
  adjustments: Array<{
    id: string;
    sourceType: string;
    adjustmentType: string;
    amount: number;
    reason: string;
    status: 'PENDING' | 'SETTLED' | 'CANCELLED' | string;
    requiresCustomerPayment: boolean;
    visibleToCustomer: boolean;
    createdBy?: string;
    createdById?: string | null;
    settledAt: string | null;
    createdAt: string | null;
  }>;
  latestSettlement: {
    plannedOutputG: number;
    actualOutputG: number;
    surplusG?: number;
    shortageG: number;
    settledAt: string | null;
  } | null;
}

export interface StaffOrderAddress {
  id: string;
  userId?: string;
  recipientName: string;
  phone: string;
  region: {
    province: string;
    city: string;
    district: string;
  };
  detail: string;
  isDefault: boolean;
  usedByCurrentDog?: boolean;
  dogAddressUsageCount?: number;
  dogAddressLastUsedAt?: string | null;
}

export interface StaffOrderAddressInput {
  recipientName: string;
  phone: string;
  region: {
    province: string;
    city: string;
    district: string;
  };
  detail: string;
  isDefault?: boolean;
}

export interface StaffOrderDog {
  id: string;
  name: string;
  breedName?: string | null;
  currentWeightKg?: number | null;
  weightKg?: number | null;
  gender?: string | null;
  mealsPerDay?: number | null;
}

export interface OrderPackagePlanItem {
  packageSpecG: number;
  packageCount: number;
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

export interface StaffCustomerDogSummary {
  id: string;
  name: string;
  breedName?: string | null;
  currentWeightKg?: number | null;
  mealsPerDay?: number | null;
}

export interface StaffCustomerSearchResult {
  id: string;
  nickname?: string | null;
  phone?: string | null;
  avatarUrl?: string | null;
  dogs: StaffCustomerDogSummary[];
}

export interface DogFinishedFoodHistoryItem {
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
}

export interface StaffCustomerAddressOption extends StaffOrderAddress {
  regionText?: string;
}

export interface StaffFinishedFoodRecipeOption {
  id: string;
  internalId?: string;
  version: number;
  name: string;
  status: 'PUBLIC' | 'PRIVATE_CUSTOM' | string;
  sourceLabel: string;
  coverImageUrl?: string | null;
  applicableLifeStages: string[];
  targetHealthTags: string[];
  energyDensityKcalPerKg?: number;
  customerOwnerId?: string | null;
  customerDogId?: string | null;
  isCustomRecipe?: boolean;
  seriesLifeStage?: string | null;
}

export interface StaffAssistedOrderPayload {
  customerId: string;
  dogId: string;
  addressId?: string;
  type?: 'FRESH_FOOD';
  targetProductionDate?: string | null;
  actualAmount?: number;
  remark?: string;
  items: Array<{
    recipeId: string;
    quantityG: number;
    packageCount?: number;
    packageSpecG?: number;
    packagePlan?: OrderPackagePlanItem[];
    cycleDays?: number;
    dailyIntakeG?: number;
    customRequirements?: string;
  }>;
}

export interface ShippingNotificationPreference {
  orderId: string;
  templateId: string;
  subscriptionStatus: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  sendStatus: 'NOT_SENT' | 'SENT' | 'FAILED' | 'SKIPPED';
  canPrompt: boolean;
}

export interface CustomerShippingNoticePackage {
  orderId?: string;
  carrierCode: string;
  carrierName: string;
  trackingNumber: string;
  totalBags: number;
  weightG: number;
  canUseWechatLogistics?: boolean;
}

export interface CustomerShippingNotice {
  orderId: string;
  orderNo?: string;
  carrierCode: string;
  carrierName: string;
  trackingNumber: string;
  packages?: CustomerShippingNoticePackage[];
  mergedOrderNos?: string[];
  isSplitPackage?: boolean;
  isMergedShipment?: boolean;
  imageUrl: string;
  cookingTips: string;
  storageTips: string;
  damageReminder: string;
}

/**
 * 获取后台订单详情
 */
export function getAdminOrderDetail(orderId: string) {
  return request({
    url: `/admin/orders/${orderId}`,
    method: 'GET',
  });
}

/**
 * 获取后台订单生产结算摘要
 */
export function getAdminOrderFinancialSummary(orderId: string) {
  return request<CustomerOrderFinancialSummary>({
    url: `/admin/orders/${orderId}/financial-summary`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

/**
 * 获取顾客可见的订单生产结算摘要
 */
export function getOrderFinancialSummary(orderId: string) {
  return request<CustomerOrderFinancialSummary>({
    url: `/orders/${orderId}/financial-summary`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

/**
 * 创建微信小程序支付参数
 */
export function createWechatPayment(orderId: string) {
  return request<WechatPaymentResult>({
    url: `/orders/${orderId}/wechat-pay`,
    method: 'POST',
  });
}

export function getShippingNotificationTemplate() {
  return request<{ templateId: string | null }>({
    url: '/orders/shipping-notification/template',
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

let cachedFreshShippingTemplateId: string | null = null;

/** 结账页加载时预取鲜食发货订阅模板，保证点「立即支付」时能同步唤起微信订阅窗 */
export async function prefetchFreshShippingTemplate(options?: {
  onlyIfEmpty?: boolean;
}): Promise<void> {
  if (options?.onlyIfEmpty && cachedFreshShippingTemplateId) return;
  try {
    const res = await getShippingNotificationTemplate();
    if (res.code === 0) {
      cachedFreshShippingTemplateId = res.data?.templateId?.trim() || null;
    }
  } catch {
    // 临时网络抖动或未登录时不清空已缓存的有效模板 ID
  }
}

/**
 * 在用户直接点击支付按钮时同步唤起微信发货通知订阅授权。
 * 失败/取消不阻塞支付主流程，返回 'ACCEPTED' | 'REJECTED' | null。
 */
export async function requestFreshShippingSubscription(): Promise<
  'ACCEPTED' | 'REJECTED' | null
> {
  const templateId = cachedFreshShippingTemplateId;
  if (!templateId) return null;

  return new Promise<'ACCEPTED' | 'REJECTED' | null>((resolve) => {
    const options = {
      tmplIds: [templateId],
      success: (res: Record<string, string>) => {
        resolve(res?.[templateId] === 'accept' ? 'ACCEPTED' : 'REJECTED');
      },
      fail: () => resolve(null),
    };
    try {
      if (typeof uni !== 'undefined' && typeof (uni as any).requestSubscribeMessage === 'function') {
        (uni as any).requestSubscribeMessage(options);
        return;
      }
      if (typeof wx !== 'undefined' && typeof (wx as any).requestSubscribeMessage === 'function') {
        (wx as any).requestSubscribeMessage(options);
        return;
      }
      resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function getShippingNotificationPreference(orderId: string) {
  return request<ShippingNotificationPreference>({
    url: `/orders/${orderId}/shipping-notification/preference`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

export function recordShippingNotificationSubscription(
  orderId: string,
  choice: 'ACCEPTED' | 'REJECTED',
) {
  return request({
    url: `/orders/${orderId}/shipping-notification/subscription`,
    method: 'POST',
    quiet: true,
    suppressErrorToast: true,
    data: { choice },
  });
}

export function getCustomerShippingNotice(orderId: string) {
  return request<CustomerShippingNotice>({
    url: `/orders/${orderId}/shipping-notice`,
    method: 'GET',
  });
}

/**
 * 确认线下收款
 * @param orderId 订单ID
 * @param actualAmount 实际收款金额（可选，用于记录优惠/折扣）
 */
export function confirmOfflinePayment(
  orderId: string,
  actualAmount?: number
) {
  return request({
    url: `/admin/orders/${orderId}/confirm-offline-payment`,
    method: 'POST',
    data: { actualAmount },
  });
}

/** 线下退款方式（与后端 `order_offline_refund.method` 一致） */
export type OrderOfflineRefundMethod = 'WECHAT' | 'ALIPAY' | 'CASH' | 'OTHER';

/** 订单详情里展示的一条线下退款登记 */
export interface OrderOfflineRefund {
  id: string;
  amount: number;
  /** 退款成功日 `YYYY-MM-DD`（财务按这一天归月） */
  refundedAt: string;
  method: OrderOfflineRefundMethod | string;
  note: string | null;
  proofKeys: string[];
  createdById: string;
  createdAt: string;
}

export interface RegisterOrderOfflineRefundPayload {
  /** 本次退款金额（元，最多两位小数） */
  amount: number;
  /** 退款成功日 `YYYY-MM-DD` */
  refundedAt: string;
  method: OrderOfflineRefundMethod;
  /** 钱从哪个账户退出去（五个账户 code）；缺省沿用订单的收款账户 */
  payerAccount?: FinanceAccountCode;
  note?: string;
}

export interface RegisterOrderOfflineRefundResult {
  id: string;
  /** 该订单累计已退（含本次） */
  totalRefunded: number;
  /** 该订单还可退（实收 − 累计已退） */
  remaining: number;
}

/**
 * 订单的线下退款登记（未作废，按退款日倒序）。
 *
 * 只有管理员能读；员工端不展示入口，调用失败静默。
 */
export function listOrderOfflineRefunds(orderId: string) {
  return request<OrderOfflineRefund[]>({
    url: `/admin/orders/${orderId}/offline-refunds`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

/**
 * 登记一笔线下退款（钱从个人微信/支付宝退回顾客，不走微信原路退款）。
 *
 * 只适用于「已付款 + 线下收款」的订单；累计退款不能超过实收。
 * 失败时由调用方原样展示后端 message（这里不自动弹 toast）。
 */
export function registerOrderOfflineRefund(
  orderId: string,
  payload: RegisterOrderOfflineRefundPayload,
) {
  return request<RegisterOrderOfflineRefundResult>({
    url: `/admin/orders/${orderId}/offline-refund`,
    method: 'POST',
    quiet: true,
    suppressErrorToast: true,
    data: payload,
  });
}

/**
 * 更新订单管理员备注
 */
export function updateAdminOrderRemark(
  orderId: string,
  adminRemark?: string | null,
) {
  return request({
    url: `/admin/orders/${orderId}/admin-remark`,
    method: 'PUT',
    data: {
      adminRemark: adminRemark ?? null,
    },
  });
}

export function listOrderCustomerAddresses(orderId: string) {
  return request<StaffOrderAddress[]>({
    url: `/admin/orders/${orderId}/addresses`,
    method: 'GET',
  });
}

export function createOrderCustomerAddress(
  orderId: string,
  data: StaffOrderAddressInput,
) {
  return request<{ address: StaffOrderAddress; order: unknown }>({
    url: `/admin/orders/${orderId}/addresses`,
    method: 'POST',
    data,
  });
}

export function bindOrderCustomerAddress(orderId: string, addressId: string) {
  return request({
    url: `/admin/orders/${orderId}/address`,
    method: 'PUT',
    data: { addressId },
  });
}

export function updateOrderCustomerAddress(
  orderId: string,
  addressId: string,
  data: StaffOrderAddressInput,
) {
  return request<{ address: StaffOrderAddress; order: unknown }>({
    url: `/admin/orders/${orderId}/addresses/${addressId}`,
    method: 'PUT',
    data,
  });
}

export function listOrderCustomerDogs(orderId: string) {
  return request<StaffOrderDog[]>({
    url: `/admin/orders/${orderId}/dogs`,
    method: 'GET',
  });
}

export function switchOrderDog(orderId: string, dogId: string) {
  return request({
    url: `/admin/orders/${orderId}/dog`,
    method: 'PUT',
    data: { dogId },
  });
}

export function updateOrderItemPackagePlan(
  orderId: string,
  itemId: string,
  packagePlan: OrderPackagePlanItem[],
) {
  return request<StaffOrderPackagePlanUpdateResult>({
    url: `/admin/orders/${orderId}/items/${itemId}/package-plan`,
    method: 'PUT',
    data: { packagePlan },
  });
}

/**
 * 改「预约制作日期」（2026-11-08）。
 *
 * 复用顾客改期的那个接口，不新开后台接口：后台只放管理员和下单本人改，
 * 员工会被拦，所以员工端不露入口。采购一开始，后台会返回
 * 「采购已开始，不能修改制作日期」——错误交给页面提示。
 */
export function updateOrderProductionDate(
  orderId: string,
  targetProductionDate: string,
) {
  return request<{ id?: string; targetProductionDate?: string | null }>({
    url: `/orders/${orderId}/production-date`,
    method: 'PUT',
    data: { targetProductionDate },
    suppressErrorToast: true,
  });
}

export function getStaffCustomerServiceOrder(orderId: string) {
  return request({
    url: `/staff/customer-service/orders/${orderId}`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

export function searchStaffCustomers(keyword: string) {
  return request<StaffCustomerSearchResult[]>({
    url: '/staff/customer-service/customers/search',
    method: 'GET',
    data: { keyword },
    quiet: true,
    suppressErrorToast: true,
  });
}

export function listStaffCustomerAddresses(customerId: string) {
  return request<StaffCustomerAddressOption[]>({
    url: `/staff/customer-service/customers/${customerId}/addresses`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

export function listStaffDogFinishedFoodRecipeOptions(
  dogId: string,
  customerId?: string,
) {
  return request<StaffFinishedFoodRecipeOption[]>({
    url: `/staff/customer-service/dogs/${dogId}/finished-food-recipe-options`,
    method: 'GET',
    data: customerId ? { customerId } : undefined,
    quiet: true,
    suppressErrorToast: true,
  });
}

export function createStaffAssistedOrder(data: StaffAssistedOrderPayload) {
  return request({
    url: '/staff/customer-service/orders/assisted',
    method: 'POST',
    data,
  });
}

export function getStaffDogFinishedFoodHistory(dogId: string) {
  return request<DogFinishedFoodHistoryItem[]>({
    url: `/staff/customer-service/dogs/${dogId}/finished-food-history`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

export function updateStaffCustomerServiceRemark(
  orderId: string,
  adminRemark?: string | null,
) {
  return request({
    url: `/staff/customer-service/orders/${orderId}/remark`,
    method: 'PUT',
    data: {
      adminRemark: adminRemark ?? null,
    },
  });
}

export function updateStaffCustomerServiceAmount(
  orderId: string,
  amount: number,
  reason?: string,
) {
  return request({
    url: `/staff/customer-service/orders/${orderId}/amount`,
    method: 'PUT',
    data: {
      amount,
      reason,
    },
  });
}

export function resolveOrderAftersale(
  orderId: string,
  resolutionType: 'refunded' | 'remade' | 'resolved',
  adminNote?: string,
) {
  return request({
    url: `/orders/${orderId}/aftersale/resolve`,
    method: 'POST',
    data: {
      resolutionType,
      adminNote,
    },
  });
}

export function retryWechatRefund(
  orderId: string,
  amount: number,
  reason: string,
  /**
   * 退满整单时顺手停单（2026-12-04，2026-12-15 收口至可取消 PAID 阶段）。
   */
  cancelOrder = false,
) {
  return request({
    url: `/admin/orders/${orderId}/wechat-refund`,
    method: 'POST',
    data: {
      amount,
      reason,
      ...(cancelOrder ? { cancelOrder: true } : {}),
    },
  });
}

export interface AdminOrderCancelPreview {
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
  defaultRefundMethod: string | null;
  defaultPayerAccount: string | null;
}

export interface AdminCancelOrderPayload {
  reason: string;
  offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER';
  offlineRefundPayerAccount?: string;
}

export interface AdminCancelOrderResult {
  orderId: string;
  outcome: 'CANCELLED' | 'REFUND_PROCESSING';
  status: string;
  refundedAmount: number;
  message: string;
}

export function getAdminOrderCancelPreview(orderId: string) {
  return request<AdminOrderCancelPreview>({
    url: `/admin/orders/${orderId}/cancel-preview`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
}

export function adminCancelOrder(
  orderId: string,
  payload: AdminCancelOrderPayload,
) {
  return request<AdminCancelOrderResult>({
    url: `/admin/orders/${orderId}/cancel`,
    method: 'POST',
    data: payload,
  });
}

export interface OrderSettlementAdjustmentInput {
  amount: number;
  reason: string;
  adjustmentType?: 'REFUND' | 'EXTRA_PAYMENT';
  visibleToCustomer?: boolean;
  requiresCustomerPayment?: boolean;
  requestId?: string;
}

/**
 * 员工工作台录入成品调整（退款/补收）。
 * 仅记账并决定顾客是否可见，不直接动钱。
 */
export function createOrderSettlementAdjustment(
  orderId: string,
  payload: OrderSettlementAdjustmentInput,
) {
  return request({
    url: `/admin/orders/${orderId}/settlement-adjustments`,
    method: 'POST',
    data: payload,
  });
}

/** 管理员把一条成品调整标记为已处理/已取消。 */
export function updateOrderSettlementAdjustmentStatus(
  orderId: string,
  adjustmentId: string,
  status: 'PENDING' | 'SETTLED' | 'CANCELLED',
) {
  return request({
    url: `/admin/orders/${orderId}/settlement-adjustments/${adjustmentId}/status`,
    method: 'PATCH',
    data: { status },
  });
}

export interface CycleTierPreviewItem {
  days: number;
  packageSpecG: number;
  packageCount: number;
  totalGrams: number;
  minOrderMet: boolean;
  shortfallG: number;
  discountRate: number;
  discountTag: string;
  originalAmountProduct: number | null;
  amountProduct: number | null;
  amountShipping: number | null;
  amountTotal: number | null;
  originalAmountTotal: number | null;
  discountAmount: number;
  perBagPrice: number | null;
  ingredientDetails?: Array<{
    name: string;
    type: string;
    amount: number;
    unit: string;
    displayUnit?: string;
    netAmount?: number;
  }>;
}

export interface UltraSmallDogBoostPlan {
  packageSpecG: number;
  packageCount: number;
  totalGrams: number;
  amountProduct: number;
  amountShipping: number;
  amountTotal: number;
  perBagPrice: number;
}

export interface CyclesPricingPreviewResponse {
  dogId: string;
  recipeId: string;
  dailyIntakeG: number;
  rawDailyIntakeG: number;
  perMealG: number;
  mealsPerDay: number;
  minOrderWeightG: number;
  cycle15DiscountRate: number;
  cycle30DiscountRate: number;
  cycles: CycleTierPreviewItem[];
  boostPlan: UltraSmallDogBoostPlan | null;
}

export interface GuestSizeEstimateItem {
  sizeCategory: 'SMALL' | 'MEDIUM' | 'LARGE';
  label: string;
  approxWeightText: string;
  weightKg: number;
  mealsPerDay: number;
  dailyIntakeG: number;
  rawDailyIntakeG: number;
  perMealG: number;
  minOrderWeightG: number;
  cycles: CycleTierPreviewItem[];
}

export interface GuestPricingEstimateResponse {
  recipeId: string;
  activeSize: 'SMALL' | 'MEDIUM' | 'LARGE';
  minOrderWeightG: number;
  energyDensityKcalPerKg: number;
  cycle15DiscountRate: number;
  cycle30DiscountRate: number;
  disclaimer: string;
  sizes: GuestSizeEstimateItem[];
}

/** 一次算清 7/15/30 天三档标准备餐周期报价 */
export function previewStandardCycleTiers(params: {
  dogId: string;
  recipeId: string;
  addressId?: string;
  useBaselineEnergy?: boolean;
}) {
  return request<
    CyclesPricingPreviewResponse & {
      baselineDailyIntakeG?: number;
      baselinePerMealG?: number;
      finalFoodKcal?: number | null;
      baselineFinalFoodKcal?: number | null;
      energySource?: 'PLAN' | 'ALGORITHM';
      planKcal?: number | null;
      planDirection?: 'LOSS' | 'GAIN' | null;
      planStatus?: string | null;
    }
  >({
    url: '/orders/pricing/cycles-preview',
    method: 'POST',
    data: params,
    quiet: true,
    suppressErrorToast: true,
  });
}

/** 未建档新客按体型（小/中/大型犬）获取参考估价，不生成下单快照 */
export function previewGuestEstimate(params: {
  recipeId: string;
  sizeCategory?: 'SMALL' | 'MEDIUM' | 'LARGE';
  shareToken?: string;
}) {
  return request<GuestPricingEstimateResponse>({
    url: '/orders/pricing/guest-estimate',
    method: 'POST',
    data: params,
    quiet: true,
    suppressErrorToast: true,
  });
}

export interface WechatLogisticsTokenResult {
  supported: boolean;
  waybillToken?: string;
  trackingNumber?: string;
  carrierCode?: string;
  reason?: string;
}

/** 获取鲜食订单微信官方物流查询组件 waybill_token（拆包时可传指定运单号，重试时可传 refresh） */
export function getFreshOrderWechatLogisticsToken(
  orderId: string,
  trackingNumber?: string,
  options?: { refresh?: boolean },
) {
  const data: Record<string, string> = {};
  if (trackingNumber) data.trackingNumber = trackingNumber;
  if (options?.refresh) data.refresh = '1';
  return request<WechatLogisticsTokenResult>({
    url: `/orders/${encodeURIComponent(orderId)}/wechat-logistics-token`,
    method: 'GET',
    data: Object.keys(data).length > 0 ? data : undefined,
    quiet: true,
    suppressErrorToast: true,
  });
}
