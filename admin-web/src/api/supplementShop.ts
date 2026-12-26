/**
 * 补剂商城管理 API
 *
 * 第 0 期：补剂上架清单（含数据体检）
 */
import api from './index';

export type IngredientPhysicalFormCode =
  | 'POWDER'
  | 'TABLET'
  | 'CAPSULE'
  | 'LIQUID';

export interface SupplementCatalogIssue {
  code: string;
  level: 'ERROR' | 'WARN';
  message: string;
}

export interface SupplementCatalogItem {
  id: string;
  name: string;
  /** 建档时间（ISO）；用于「新建 7 天仍未配好」的角标。读不到时是空串 */
  createdAt: string;
  /** 组内排序（0 最前）；没归组时是 0 */
  equivalencePriority: number;
  brand: string | null;
  productModel: string | null;
  purchaseChannel: string | null;
  baseUnit: string;
  /** 最终展示单位（与小程序展示口径一致） */
  displayUnit: string;
  propertiesDisplayUnit: string | null;
  unitDisplayLabel: string | null;
  purchaseUnit: string;
  purchaseToBaseRatio: number;
  pricePerPurchaseUnit: number;
  unitCost: number | null;
  physicalForm: IngredientPhysicalFormCode | null;
  suggestedPhysicalForm: IngredientPhysicalFormCode | null;
  isOilBased: boolean;
  suggestedOilBased: boolean;
  supplementRetailEnabled: boolean;
  /** 是否用于生产（成品鲜食）；与上架相互独立 */
  procurementEnabled: boolean;
  shelfLifeMonths: number | null;
  suggestedShelfLifeMonths: number | null;
  storageCondition: string | null;
  openedShelfLifeDays: number | null;
  recipeReferenceCount: number;
  /** 是否在食谱/DIY 里出现（开了 DIY 推荐或被食谱引用），不是生产开关 */
  producible: boolean;
  issues: SupplementCatalogIssue[];
  readyToSell: boolean;
  /** 所在等价组（后端本来就返回，2026-11-14 补进类型） */
  equivalenceGroup: {
    id: string;
    code: string;
    name: string;
    status: string;
    isActive: boolean;
    memberCount: number;
  } | null;
}

export interface SupplementCatalogSummary {
  total: number;
  retailEnabled: number;
  readyToSell: number;
  blockedByError: number;
  missingForm: number;
  missingShelfLife: number;
  noPrice: number;
}

export interface SupplementCatalogResponse {
  summary: SupplementCatalogSummary;
  items: SupplementCatalogItem[];
}

export interface UpdateSupplementCatalogItemDto {
  physicalForm?: IngredientPhysicalFormCode | null;
  isOilBased?: boolean;
  supplementRetailEnabled?: boolean;
  shelfLifeMonths?: number | null;
  storageCondition?: string | null;
  openedShelfLifeDays?: number | null;
}

export const supplementShopApi = {
  /** 补剂上架清单（含数据体检结果） */
  catalog: (): Promise<SupplementCatalogResponse> =>
    api.get('/admin/supplement-shop/catalog'),

  /** 更新单个补剂的上架档案 */
  updateItem: (
    id: string,
    data: UpdateSupplementCatalogItemDto,
  ): Promise<SupplementCatalogItem> =>
    api.patch(`/admin/supplement-shop/catalog/${id}`, data),

  /** 按系统建议批量预填空白项（不覆盖已填内容） */
  applySuggestions: (): Promise<{ updated: number }> =>
    api.post('/admin/supplement-shop/catalog/apply-suggestions'),

  /** 一键上架全部可用于生产的补剂 */
  enableAllProducible: (): Promise<{
    enabled: number;
    alreadyEnabled: number;
    skipped: Array<{ name: string; brand: string | null; reason: string }>;
  }> => api.post('/admin/supplement-shop/catalog/enable-all-producible'),

  /** 读取补剂商城配置 */
  getConfig: (): Promise<SupplementShopConfig> =>
    api.get('/admin/supplement-shop/config'),

  /** 更新补剂商城配置 */
  updateConfig: (
    data: UpdateSupplementShopConfigDto,
  ): Promise<SupplementShopConfig> =>
    api.put('/admin/supplement-shop/config', data),

  getConfigHealth: (): Promise<SupplementConfigHealth> =>
    api.get('/admin/supplement-shop/config/check'),

  /** 后台调参试算 */
  quotePreview: (data: {
    lines: SupplementQuoteLineInput[];
    totalWeightG?: number;
  }): Promise<SupplementQuote> =>
    api.post('/admin/supplement-shop/quote-preview', data),
};

export type SupplementServiceFeeMode = 'PER_ORDER' | 'PER_BAG';
export type SupplementPriceRoundingMode =
  | 'NONE'
  | 'CEIL_TO_0_1'
  | 'CEIL_TO_0_5'
  | 'CEIL_TO_1';
export type SupplementShippingMode = 'FLAT_RATE' | 'TEMPLATE';

export interface SupplementShopConfig {
  enabled: boolean;
  /** 补剂等价组候选总开关（审核完再打开） */
  equivalenceEnabled?: boolean;
  markupMultiplier: number;
  serviceFeeMode: SupplementServiceFeeMode;
  serviceFeeAmount: number;
  packagingFeePerBag: number;
  priceRoundingMode: SupplementPriceRoundingMode;
  minOrderAmount: number;
  roundUpUsage: boolean;
  /**
   * @deprecated 2026-11-01 起补剂不再有份数上限，界面不再维护这个字段。
   * 后端字段保留只为兼容，不参与任何计算。
   */
  maxPortionMultiplier: number;
  /** 单笔分装袋数超过它就提示"发货会顺延"（只提示，不拦单） */
  bulkBagThreshold: number;
  /** 补剂订单支付超时（分钟）；0 = 不自动关单。与鲜食订单独立 */
  paymentTimeoutMinutes: number;
  /** 截单时间 HH:mm（Asia/Shanghai） */
  dailyCutoffTime: string;
  /** 每日分装订单数上限（补发单也计入） */
  dailyPackingCapacity: number;
  /** 自动排期开关 */
  autoScheduleEnabled: boolean;
  /** 售后窗口（发货后天数） */
  aftersaleWindowDays: number;
  /** 发货后自动完成天数 */
  autoCompleteDays: number;
  /** 商品满多少免服务费；null/0 = 不启用 */
  freeServiceThreshold: number | null;
  shippingMode: SupplementShippingMode;
  flatShippingFee: number;
  shippingTemplateId: string | null;
  freeShippingThreshold: number | null;
  powderShelfLifeMonths: number;
  solidShelfLifeMonths: number;
  oilShelfLifeMonths: number;
  minRemainingShelfLifeDays: number;
  aftersalePolicy: string | null;
  wechatTemplateScheduled: string | null;
  wechatTemplateShipped: string | null;
  wechatTemplateDelay: string | null;
  wechatTemplateAftersale: string | null;
  labelBrandName: string;
  labelIncludeDesiccantNotice: boolean;
  updatedAt: string | null;
}

export type UpdateSupplementShopConfigDto = Partial<
  Omit<SupplementShopConfig, 'updatedAt'>
>;

export interface SupplementConfigTargetDiff {
  field: string;
  label: string;
  current: unknown;
  target: unknown;
}

export interface SupplementConfigHealth {
  isAligned: boolean;
  diffs: SupplementConfigTargetDiff[];
}

export interface SupplementQuoteLineInput {
  ingredientId: string;
  name: string;
  unit: string;
  amount: number;
  unitCost: number;
  physicalForm: IngredientPhysicalFormCode;
}

export interface SupplementQuoteLineResult extends SupplementQuoteLineInput {
  requestedAmount: number;
  packedAmount: number;
  cost: number;
  price: number;
  bags: number;
  shelfLifeMonths: number;
}

export interface SupplementPackagingCostItem {
  role: 'POUCH' | 'DESICCANT' | 'LABEL' | 'ZIP_BAG' | 'BOX' | 'ICE_PACK';
  ingredientId: string;
  name: string;
  spec: string | null;
  quantity: number;
  unitCost: number;
  cost: number;
}

export interface SupplementPackagingCostEstimate {
  totalCost: number;
  innerCost: number;
  outerCost: number;
  shippingType: 'NORMAL' | 'NOT_REQUIRED';
  boxCount: number;
  items: SupplementPackagingCostItem[];
}

export interface SupplementQuote {
  lines: SupplementQuoteLineResult[];
  bagCount: number;
  supplementCost: number;
  /** 内部真实包材成本（按包材自动扣减新规则计算，不对顾客展示） */
  packagingCost?: number;
  packagingCostBreakdown?: SupplementPackagingCostEstimate | null;
  supplementPrice: number;
  serviceFee: number;
  packagingFee: number;
  goodsSubtotal: number;
  shippingFee: number;
  shippingDescription: string;
  freeShipping: boolean;
  total: number;
  warnings: string[];
}

export const SERVICE_FEE_MODE_LABELS: Record<SupplementServiceFeeMode, string> = {
  PER_ORDER: '按单固定',
  PER_BAG: '按袋计费',
};

export const ROUNDING_MODE_LABELS: Record<SupplementPriceRoundingMode, string> = {
  NONE: '不圆整（保留 2 位小数）',
  CEIL_TO_0_1: '向上取到 1 角',
  CEIL_TO_0_5: '向上取到 5 角',
  CEIL_TO_1: '向上取到 1 元',
};

export const SHIPPING_MODE_LABELS: Record<SupplementShippingMode, string> = {
  FLAT_RATE: '一口价',
  TEMPLATE: '按重量（套用现有运费模板）',
};

export const PHYSICAL_FORM_LABELS: Record<IngredientPhysicalFormCode, string> = {
  POWDER: '粉剂',
  TABLET: '片剂',
  CAPSULE: '胶囊',
  LIQUID: '液体',
};

export const ISSUE_LABELS: Record<string, string> = {
  NO_PRICE: '无进货价',
  FORM_MISSING: '缺形态',
  LIQUID_UNSUPPORTED: '液体不支持',
  UNIT_INCOMPATIBLE: '单位不可换算',
  SHELF_LIFE_MISSING: '缺保质期',
  STORAGE_MISSING: '缺储存条件',
  UNIT_INCONSISTENT: '单位不一致',
  DUPLICATE_NAME: '同名重复',
  EQUIVALENCE_UNGROUPED: '未归等价组',
  EQUIVALENCE_GROUP_NOT_APPROVED: '组未审核',
  EQUIVALENCE_GROUP_SINGLETON: '组仅 1 个',
  EQUIVALENCE_NUTRIENT_MISSING: '缺组营养素',
  EQUIVALENCE_UNIT_MISMATCH: '组单位不符',
};

// ---------------- 补剂订单（后台工作台） ----------------

export type SupplementOrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'PACKING'
  | 'PACKED'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'AFTERSALE';

export interface SupplementOrderItem {
  id: string;
  ingredientId: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  physicalForm: IngredientPhysicalFormCode | null;
  unit: string;
  requestedAmount: number;
  packedAmount: number;
  unitCost: number;
  cost: number;
  price: number;
  bags: number;
  shelfLifeMonths: number;
  storageCondition: string | null;
  batchNo: string | null;
  sourceExpiryDate: string | null;
  packedExpiryDate: string | null;
  packedAt: string | null;
}

export interface SupplementOrder {
  id: string;
  orderNo: string;
  status: SupplementOrderStatus;
  bagCount: number;
  amountSupplement: number;
  amountServiceFee: number;
  amountPackaging: number;
  amountGoods: number;
  amountShipping: number;
  amountTotal: number;
  /** 内部补剂成本（仅管理员可见，不对顾客展示） */
  supplementCost?: number;
  /** 内部真实包材成本（按包材自动扣减新规则计算，仅管理员可见，不对顾客展示） */
  packagingCost?: number;
  packagingCostBreakdown?: SupplementPackagingCostEstimate | null;
  shippingDescription: string | null;
  receiverName: string;
  receiverPhone: string;
  receiverRegion: string;
  receiverDetail: string;
  recipeId: string | null;
  recipeName: string | null;
  dogId: string | null;
  dogName: string | null;
  cycleDays: number | null;
  remark: string | null;
  paymentStatus: string | null;
  paidAt: string | null;
  /** 分装日/预计发货日；null = 待排期 */
  packingDate?: string | null;
  hasOpenAftersale?: boolean;
  openAftersaleLabel?: string | null;
  isRefundProcessing?: boolean;
  inventoryWarnings?: string[];
  paymentMethod: string | null;
  payerAccount?: string | null;
  aftersaleType: string | null;
  aftersaleReason: string | null;
  refundStatus: string | null;
  refundAmount: number | null;
  refundOutNo: string | null;
  refundId: string | null;
  refundReason: string | null;
  refundedAt: string | null;
  reshipFromOrderNo: string | null;
  trackingNumber: string | null;
  carrierCode: string | null;
  shippedAt: string | null;
  createdAt: string;
  items: SupplementOrderItem[];
}

export interface SupplementOrderPage {
  items: SupplementOrder[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PackSupplementOrderDto {
  items: Array<{ itemId: string; batchNo?: string; sourceExpiryDate: string }>;
  force?: boolean;
  forceReason?: string;
}

export const SUPPLEMENT_ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: '待付款',
  PAID: '待分装',
  PACKING: '分装中',
  PACKED: '待发货',
  SHIPPED: '已发货',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  AFTERSALE: '售后中',
};

export const SUPPLEMENT_ORDER_STATUS_TYPES: Record<
  string,
  'primary' | 'success' | 'warning' | 'danger' | 'info'
> = {
  PENDING_PAYMENT: 'warning',
  PAID: 'primary',
  PACKING: 'primary',
  PACKED: 'primary',
  SHIPPED: 'success',
  COMPLETED: 'info',
  CANCELLED: 'info',
  AFTERSALE: 'danger',
};

export interface SupplementCoverChecklistItem {
  name: string;
  amountText: string;
}

export interface SupplementLabel {
  /** 标签唯一标识：同一个补剂有多袋时各不相同，列表 key 用它 */
  labelId: string;
  /** 标签类型：ITEM=小袋补剂标签；SET_COVER=多套外层自封袋套装封面贴 */
  labelType?: 'ITEM' | 'SET_COVER';
  itemId: string;
  productName: string;
  brand?: string;
  physicalFormLabel?: string;
  amountText: string;
  /** 该补剂的第几套/袋（从 1 开始） */
  bagIndex: number;
  /** 该补剂一共几套/袋；加量后 > 1，此时每套都要贴一张 */
  bagTotal: number;
  setIndex?: number;
  setTotal?: number;
  packedDate: string;
  expiryDate: string;
  batchNo: string | null;
  storageCondition: string;
  sourceProduct: string;
  sourceExpiryDate: string;
  recipeSpecText?: string;
  recipeName?: string;
  totalWeightG?: number | null;
  coverItems?: SupplementCoverChecklistItem[];
  usageText?: string;
  packerName?: string;
  disclaimer: string;
}

export interface SupplementOrderLabels {
  orderNo: string;
  brandName: string;
  receiverName: string;
  labels: SupplementLabel[];
}

export const supplementOrderApi = {
  list: (params: {
    status?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  }): Promise<SupplementOrderPage> =>
    api.get('/admin/supplement-shop/orders', { params }),

  detail: (id: string): Promise<SupplementOrder> =>
    api.get(`/admin/supplement-shop/orders/${id}`),

  schedule: (
    id: string,
    data: { packingDate: string; reason?: string; allowOverbook?: boolean },
  ): Promise<SupplementOrder> =>
    api.post(`/admin/supplement-shop/orders/${id}/schedule`, data),

  getSnapshot: (id: string): Promise<{
    orderNo: string;
    snapshot: Record<string, unknown> | null;
    snapshotAt: string | null;
    legacy: boolean;
  }> => api.get(`/admin/supplement-shop/orders/${id}/snapshot`),

  summary: (): Promise<Record<string, number>> =>
    api.get('/admin/supplement-shop/orders/summary'),

  confirmPayment: (
    id: string,
    data: {
      paymentMethod?: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER';
      payerAccount?: string;
      transactionId?: string;
      note?: string;
    },
  ): Promise<SupplementOrder> =>
    api.post(`/admin/supplement-shop/orders/${id}/confirm-payment`, data),

  pack: (id: string, data: PackSupplementOrderDto): Promise<SupplementOrder> =>
    api.post(`/admin/supplement-shop/orders/${id}/pack`, data),

  ship: (
    id: string,
    data: {
      trackingNumber: string;
      carrierCode?: string;
      /** 补剂外箱个数（默认 1；合寄传 0，大单传 2） */
      shippingBoxCount?: number;
      /** 管理员显式跳过存根核对（后台没有上传存根的入口） */
      skipWaybillCheck?: boolean;
    },
  ): Promise<SupplementOrder & { packagingWarning?: string }> =>
    api.post(`/admin/supplement-shop/orders/${id}/ship`, data),

  getCancelPreview: (
    id: string,
  ): Promise<{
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
  }> => api.get(`/admin/supplement-shop/orders/${id}/cancel-preview`),

  cancel: (
    id: string,
    data: {
      reason?: string;
      offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER';
      offlineRefundPayerAccount?: string;
    },
  ): Promise<{
    orderId: string;
    outcome: 'CANCELLED' | 'REFUND_PROCESSING';
    status: string;
    refundedAmount: number;
    message: string;
  }> => api.post(`/admin/supplement-shop/orders/${id}/cancel`, data),

  complete: (id: string): Promise<SupplementOrder> =>
    api.post(`/admin/supplement-shop/orders/${id}/complete`),
  notifyDelay: (id: string, reason: string): Promise<void> =>
    api.post(`/admin/supplement-shop/orders/${id}/notify-delay`, { reason }),


  updateAddress: (
    id: string,
    data: {
      recipientName: string;
      phone: string;
      province: string;
      city: string;
      district?: string;
      detail: string;
      reason?: string;
    },
  ): Promise<{ order: SupplementOrder; needsReprint: boolean }> =>
    api.patch(`/admin/supplement-shop/orders/${id}/address`, data),

  aftersale: (
    id: string,
    data: { type: 'REFUND' | 'RESHIP' | 'OTHER'; reason: string },
  ): Promise<SupplementOrder> =>
    api.post(`/admin/supplement-shop/orders/${id}/aftersale`, data),

  labels: (id: string): Promise<SupplementOrderLabels> =>
    api.get(`/admin/supplement-shop/orders/${id}/labels`),
  recordLabelsPrinted: (
    id: string,
    labelIds: string[],
  ): Promise<{ printCount: number; reprint: boolean }> =>
    api.post(`/admin/supplement-shop/orders/${id}/labels/printed`, {
      labelIds,
    }),


  /** 线上退款（微信原路退回，同时登记售后） */
  refund: (
    id: string,
    data: { amount?: number; reason: string },
  ): Promise<{
    outRefundNo: string | null;
    refundId: string | null;
    status: string;
    amount: number;
    reused: boolean;
  }> => api.post(`/admin/supplement-shop/orders/${id}/refund`, data),

  /** 免费补发：生成一张 0 元补发单 */
  reship: (
    id: string,
    data: { reason: string },
  ): Promise<{ original: SupplementOrder; reship: SupplementOrder }> =>
    api.post(`/admin/supplement-shop/orders/${id}/reship`, data),
};

export const REFUND_STATUS_LABELS: Record<string, string> = {
  SUCCESS: '已退款',
  PROCESSING: '退款中',
  PENDING: '退款中',
  ABNORMAL: '退款异常',
  CLOSED: '退款关闭',
};

/** 标签效期预览：min(原瓶到期日, 分装日 + 效期系数) */
export function previewPackedExpiry(
  sourceExpiryDate: string,
  shelfLifeMonths: number,
): string {
  if (!sourceExpiryDate) return '—';
  const source = new Date(sourceExpiryDate);
  if (Number.isNaN(source.getTime())) return '—';

  const packedAt = new Date();
  const byRule = new Date(packedAt.getTime());
  const day = byRule.getDate();
  byRule.setDate(1);
  byRule.setMonth(byRule.getMonth() + shelfLifeMonths);
  const lastDay = new Date(
    byRule.getFullYear(),
    byRule.getMonth() + 1,
    0,
  ).getDate();
  byRule.setDate(Math.min(day, lastDay));

  const finalDate = source.getTime() < byRule.getTime() ? source : byRule;
  return finalDate.toISOString().slice(0, 10);
}
