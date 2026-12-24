/**
 * 工作台 · 补剂订单 API
 *
 * 后端是 `/admin/supplement-shop/orders*`（与后台网页端同一套接口），
 * 工作台复用它们，不再另开后门。
 */

import { request } from '../utils/api';

export type SupplementOrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'PACKING'
  | 'PACKED'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'AFTERSALE';

export interface StaffSupplementOrderItemOriginal {
  ingredientId: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  unit: string;
  packedAmount: number;
  price?: number | null;
}

export interface StaffSupplementOrderItem {
  id: string;
  ingredientId: string;
  originalItem?: StaffSupplementOrderItemOriginal | null;
  adjustedAt?: string | null;
  name: string;
  brand: string | null;
  productModel: string | null;
  physicalForm: string | null;
  unit: string;
  /** 制作单上给用户的用量 */
  requestedAmount: number;
  /** 实际分装量（**每袋**的量，加量乘的是成本不是量） */
  packedAmount: number;
  price?: number;
  bags: number;
  shelfLifeMonths: number;
  storageCondition: string | null;
  batchNo: string | null;
  sourceExpiryDate: string | null;
  packedExpiryDate: string | null;
  packedAt: string | null;
}

export interface StaffSupplementOrder {
  id: string;
  inventoryWarnings?: string[];
  orderNo: string;
  status: SupplementOrderStatus;
  /**
   * 有未完结售后时由后端派生；不等于订单 status。
   * 新售后不改订单状态，卡片上靠这两个字段挂「售后中/退款中」。
   */
  hasOpenAftersale?: boolean;
  openAftersaleLabel?: string | null;
  /** 是否有微信退款处理中（订单级或未完结退款 case，员工端不脱敏） */
  isRefundProcessing?: boolean;
  bagCount: number;
  amountSupplement: number;
  amountServiceFee: number;
  amountPackaging: number;
  amountGoods: number;
  amountShipping: number;
  amountTotal: number;
  shippingDescription: string | null;
  receiverName: string;
  receiverPhone: string;
  receiverRegion: string;
  receiverDetail: string;
  recipeName: string | null;
  dogName: string | null;
  cycleDays: number | null;
  portionMultiplier: number;
  totalDays: number | null;
  remark: string | null;
  paymentMethod: string | null;
  paymentStatus: string | null;
  paidAt: string | null;
  /** 分装日（YYYY-MM-DD）；null = 未排期 */
  packingDate: string | null;
  aftersaleType: string | null;
  aftersaleReason: string | null;
  refundStatus: string | null;
  refundAmount: number | null;
  trackingNumber: string | null;
  carrierCode: string | null;
  shippedAt: string | null;
  createdAt: string;
  /** 补剂人工调整说明与发货后退差（2026-12-19） */
  adjustmentNote?: string | null;
  adjustedAt?: string | null;
  adjustedAmountTotal?: number | null;
  priceDiffRefundAmount?: number | null;
  priceDiffSubsidyAmount?: number | null;
  priceDiffRefundStatus?: string | null;
  priceDiffRefundedAt?: string | null;
  priceDiffRefundError?: string | null;
  unprintedAdjustedBags?: number;
  /**
   * 这单的全部售后记录（新→旧，2026-10-30）。
   *
   * 补剂售后从工作台收口到订单中心后，卡片上只能看到「有没有售后」；
   * 诉求、原因、补发单号这些细节都靠这里。员工端后端已脱敏，
   * refundAmount 恒为 null，前端不要展示金额。
   */
  aftersaleCases?: StaffSupplementAftersaleCase[];
  items?: StaffSupplementOrderItem[];
}

/** 订单详情里的一条售后记录（员工视角：只看流程，不看钱） */
export interface StaffSupplementAftersaleCase {
  id: string;
  caseNo: string;
  /** PENDING / PROCESSING / RESOLVED / REJECTED / CANCELLED */
  status: string;
  /** REFUND / RESHIP / OTHER */
  requestType: string;
  requestedReason: string;
  resolutionType: string | null;
  reshipOrderNo: string | null;
  createdAt: string;
  /** 员工端恒为 null */
  refundAmount: number | null;
  /** 退款执行态（PENDING / PROCESSING / SUCCESS / FAILED / ABNORMAL / CLOSED） */
  refundStatus?: string | null;
}

export interface StaffSupplementOrderPage {
  items: StaffSupplementOrder[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StaffSupplementLabel {
  /** 标签唯一标识：同一补剂多袋时各不相同，列表 key 用它 */
  labelId: string;
  itemId: string;
  productName: string;
  amountText: string;
  /** 该补剂的第几袋（从 1 开始） */
  bagIndex: number;
  /** 该补剂一共几袋；加量后 > 1，此时每袋都要贴一张 */
  bagTotal: number;
  packedDate: string;
  expiryDate: string;
  batchNo: string | null;
  storageCondition: string;
  sourceProduct: string;
  sourceExpiryDate: string;
  disclaimer: string;
}

export interface StaffSupplementOrderLabels {
  orderNo: string;
  brandName: string;
  receiverName: string;
  labels: StaffSupplementLabel[];
}

/**
 * 后端渲染好的标签图片。
 *
 * 一个补剂有多少袋就有多少张（加量后同一补剂会做好几袋），
 * 每张内容只差「第几袋 / 共几袋」，所以**不能**合并成一张重复打印。
 */
export interface StaffSupplementLabelImage {
  /** 与 labels() 返回的 labelId 一一对应，列表 key 用它 */
  labelId: string;
  /** 内容指纹：包含补剂/每袋量/单位/效期/套号，用于替换后精准识别哪几张需重打 */
  revisionKey?: string;
  /** ITEM=小袋补剂标签；SET_COVER=多套外层自封袋套装封面贴 */
  labelType?: 'ITEM' | 'SET_COVER';
  productName?: string;
  amountText?: string;
  bagIndex?: number;
  bagTotal?: number;
  setIndex?: number;
  setTotal?: number;
  /** 该补剂是否经管理员调整过 */
  adjusted?: boolean;
  /** PNG 的 base64；**不含** `data:image/png;base64,` 前缀 */
  imageBase64: string;
}

export interface SupplementReplacementCandidate {
  ingredientId: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  unit: string;
  physicalForm: string | null;
  unitCost: number;
  isOilBased: boolean;
  equivalenceGroupId: string | null;
  equivalenceGroupName: string | null;
  suggestedPackedAmount?: number | null;
  estimatedPrice?: number | null;
  estimatedPriceDelta?: number | null;
  isCurrent?: boolean;
}

export interface StaffSupplementReplacementOptions {
  orderId: string;
  orderNo: string;
  status: string;
  isPaid: boolean;
  portionMultiplier: number;
  adjustmentNote: string | null;
  items: Array<{
    orderItemId: string;
    currentIngredientId: string;
    currentName: string;
    currentBrand: string | null;
    currentProductModel: string | null;
    currentUnit: string;
    currentPackedAmount: number;
    currentPrice: number;
    bags: number;
    hasDosageTargets: boolean;
    sameGroupName: string | null;
    sameGroupOptions: SupplementReplacementCandidate[];
  }>;
  catalogOptions: SupplementReplacementCandidate[];
}

export interface StaffSupplementAdjustmentPreview {
  orderId: string;
  orderNo: string;
  status: string;
  isPaid: boolean;
  hasChanges: boolean;
  changedItemCount: number;
  originalAmountTotal: number;
  adjustedAmountTotal: number;
  priceDiffRefundAmount: number;
  priceDiffSubsidyAmount: number;
  newAmountSupplement: number;
  newAmountServiceFee: number;
  newAmountPackaging: number;
  newAmountShipping: number;
  newSupplementCost: number;
  items: Array<{
    orderItemId: string;
    changed: boolean;
    needsManualAmount: boolean;
    manualAmountReason: string | null;
    before: {
      ingredientId: string;
      name: string;
      brand: string | null;
      productModel: string | null;
      unit: string;
      packedAmount: number;
      bags: number;
      price: number;
      cost: number;
    };
    after: {
      ingredientId: string;
      name: string;
      brand: string | null;
      productModel: string | null;
      unit: string;
      packedAmount: number | null;
      bags: number;
      price: number | null;
      cost: number | null;
    };
    priceDelta: number | null;
  }>;
}

export interface StaffSupplementOrderLabelImages {
  orderNo: string;
  brandName: string;
  receiverName: string;
  labels: StaffSupplementLabelImage[];
}

/** 一条分装记录：每个补剂填一条，同一补剂的多袋共用 */
export interface SupplementPackInput {
  itemId: string;
  batchNo?: string;
  /** 原瓶到期日（ISO 日期），标签效期 = min(原瓶到期日, 分装日 + 效期系数) */
  sourceExpiryDate: string;
}

export const staffSupplementOrderApi = {
  list(params: {
    status?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  } = {}) {
    return request<StaffSupplementOrderPage>({
      url: '/admin/supplement-shop/orders',
      method: 'GET',
      data: params,
    });
  },

  summary() {
    return request<Record<string, number>>({
      url: '/admin/supplement-shop/orders/summary',
      method: 'GET',
    });
  },

  detail(orderId: string) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}`,
      method: 'GET',
    });
  },

  /**
   * 处理补剂售后（管理员）。
   *
   * 后端接口是 AdminGuard：员工调用会 403，手机上只给 ADMIN 显示按钮。
   * REFUND 会发起微信原路退款；RESHIP 会生成 0 元补发单；
   * REGISTER_ONLY 只登记；REJECT 驳回。
   */
  resolveAftersale(
    caseId: string,
    payload: {
      resolutionType: 'REFUND' | 'RESHIP' | 'REGISTER_ONLY' | 'REJECT';
      refundAmount?: number;
      note?: string;
      rejectReason?: string;
    },
  ) {
    return request<StaffSupplementAftersaleCase>({
      url: `/admin/supplement-shop/aftersales/${caseId}/resolve`,
      method: 'POST',
      data: payload,
    });
  },

  /** 分装标签数据；未分装时后端会拒绝（必须先填原瓶到期日） */
  labels(orderId: string) {
    return request<StaffSupplementOrderLabels>({
      url: `/admin/supplement-shop/orders/${orderId}/labels`,
      method: 'GET',
    });
  },

  /** 记录标签已打印/补打，只写审计事件，不动库存 */
  recordLabelsPrinted(orderId: string, labelIds: string[]) {
    return request<{ printCount: number; reprint: boolean }>({
      url: `/admin/supplement-shop/orders/${orderId}/labels/printed`,
      method: 'POST',
      data: { labelIds },
    });
  },

  /**
   * 标签图片：预览和打印都走它，保证"屏幕上看到的就是打出来的那张"。
   *
   * 未分装时后端会返回「请先完成分装，再打印标签」——这句话必须原样留在页面上
   * 给仓库同事看，所以关掉请求层自带的 toast，免得被一闪而过的提示顶掉。
   */
  labelImages(orderId: string) {
    return request<StaffSupplementOrderLabelImages>({
      url: `/admin/supplement-shop/orders/${orderId}/labels/images`,
      method: 'GET',
      suppressErrorToast: true,
    });
  },

  confirmPayment(
    orderId: string,
    payload?:
      | string
      | {
          transactionId?: string;
          paymentMethod?: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER';
          payerAccount?: string;
        },
  ) {
    const data =
      typeof payload === 'string'
        ? payload
          ? { transactionId: payload }
          : {}
        : payload || {};
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/confirm-payment`,
      method: 'POST',
      data,
    });
  },

  pack(orderId: string, items: SupplementPackInput[]) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/pack`,
      method: 'POST',
      data: { items },
    });
  },

  /**
   * 发货（2026-10-31 与鲜食单统一）：
   * NORMAL 必须给单号 + 实际运费；NOT_REQUIRED 是自用单，直接结案。
   */
  ship(
    orderId: string,
    payload: {
      shippingType: 'NORMAL' | 'NOT_REQUIRED';
      trackingNumber?: string;
      carrierCode?: string;
      actualShippingFee?: number;
      /** 小程序发货要求先验存根（2026-11-10 硬锁） */
      enforceWaybillCheck?: boolean;
    },
  ) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/ship`,
      method: 'POST',
      data: payload,
    });
  },

  getCancelPreview(orderId: string) {
    return request<{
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
    }>({
      url: `/admin/supplement-shop/orders/${orderId}/cancel-preview`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    });
  },

  cancel(
    orderId: string,
    payload?:
      | string
      | {
          reason: string;
          offlineRefundMethod?: string;
          offlineRefundPayerAccount?: string;
        },
  ) {
    const data =
      typeof payload === 'string'
        ? payload
          ? { reason: payload }
          : {}
        : payload || {};
    return request<{
      orderId: string;
      outcome: 'CANCELLED' | 'REFUND_PROCESSING';
      status: string;
      refundedAmount: number;
      message: string;
    }>({
      url: `/admin/supplement-shop/orders/${orderId}/cancel`,
      method: 'POST',
      data,
    });
  },

  refund(orderId: string, reason?: string) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/refund`,
      method: 'POST',
      data: reason ? { reason } : {},
    });
  },

  reship(orderId: string) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/reship`,
      method: 'POST',
      data: {},
    });
  },

  aftersale(orderId: string, type: 'REFUND' | 'RESHIP', reason: string) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/aftersale`,
      method: 'POST',
      data: { type, reason },
    });
  },

  /** 获取可替换补剂候选（仅管理员） */
  getReplacementOptions(orderId: string) {
    return request<StaffSupplementReplacementOptions>({
      url: `/admin/supplement-shop/orders/${orderId}/replacement-options`,
      method: 'GET',
    });
  },

  /** 实时预览补剂调整后的用量与差价（仅管理员） */
  previewAdjustItems(
    orderId: string,
    payload: {
      items: Array<{
        orderItemId: string;
        ingredientId: string;
        packedAmount?: number | null;
      }>;
      adjustmentNote?: string | null;
    },
  ) {
    return request<StaffSupplementAdjustmentPreview>({
      url: `/admin/supplement-shop/orders/${orderId}/adjust-items/preview`,
      method: 'POST',
      data: payload,
    });
  },

  /** 保存补剂替换与调整说明（仅管理员） */
  applyAdjustItems(
    orderId: string,
    payload: {
      items: Array<{
        orderItemId: string;
        ingredientId: string;
        packedAmount?: number | null;
      }>;
      adjustmentNote?: string | null;
    },
  ) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/adjust-items`,
      method: 'POST',
      data: payload,
    });
  },

  /** 管理员一键将单套未发货订单拆分为多套独立分装（仅管理员，不退不补款） */
  splitSets(
    orderId: string,
    payload: { targetSets: number; note?: string | null },
  ) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/split-sets`,
      method: 'POST',
      data: payload,
    });
  },

  /** 管理员录入或修改补剂调整说明（仅管理员） */
  updateAdjustmentNote(orderId: string, adjustmentNote: string | null) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/adjustment-note`,
      method: 'PATCH',
      data: { adjustmentNote },
    });
  },

  /** 微信自动退差失败时一键重试（仅管理员） */
  retryPriceDiffRefund(orderId: string) {
    return request<{
      status: string;
      amount: number;
      order: StaffSupplementOrder;
    }>({
      url: `/admin/supplement-shop/orders/${orderId}/price-diff-refund/retry`,
      method: 'POST',
      data: {},
    });
  },

  /** 线下收款单发货后的调品退差登记（仅管理员） */
  registerOfflinePriceDiffRefund(
    orderId: string,
    payload: {
      method: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER';
      payerAccount?: string;
      note?: string;
    },
  ) {
    return request<StaffSupplementOrder>({
      url: `/admin/supplement-shop/orders/${orderId}/price-diff-refund/offline`,
      method: 'POST',
      data: payload,
    });
  },
};
