/**
 * Purchasing API
 * 采购管理相关API调用
 * 更新时间: 2026-01-26 20:47 - 新增清空报销凭证API
 */

import { request } from '../../../utils/api';
import { getBaseUrl } from '../../../utils/config';

export interface ProcurementSkuOption {
  id?: string;
  name: string;
  brand?: string | null;
  productModel?: string | null;
  /** 包装层级原文，如「1 箱 = 4 层 × 30 枚 × 53 克」（2026-11-11 层级机制） */
  packagingText?: string | null;
  purchaseChannel?: string | null;
  purchaseUnit?: string | null;
  purchaseToBaseRatio?: number | null;
  currentPurchasePrice?: number | null;
  displayUnit?: string | null;
  referencePricePerPurchaseUnit?: number | null;
  notes?: string | null;
  isActive?: boolean;
}

const normalizeText = (value: unknown): string => {
  return typeof value === 'string' ? value.trim() : '';
};

const toOptionalNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
};

export function parseUploadFileErrorMessage(
  statusCode: number,
  data: unknown,
  fallback: string,
): string {
  if (typeof data === 'string' && data.trim()) {
    try {
      const parsed = JSON.parse(data);
      if (parsed?.message) {
        return parsed.message;
      }
    } catch (error) {
      // Non-JSON upload responses fall back to the status-code message below.
    }
  }

  if (data && typeof data === 'object' && (data as any).message) {
    return (data as any).message;
  }

  return `${fallback}，状态码: ${statusCode}`;
}

export function normalizeProcurementSkuOption(raw: any): ProcurementSkuOption | null {
  if (typeof raw === 'string') {
    const name = normalizeText(raw);
    return name ? { name } : null;
  }

  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const name =
    normalizeText(raw.name) ||
    normalizeText(raw.procurementSkuName) ||
    normalizeText(raw.label) ||
    normalizeText(raw.title);

  if (!name) {
    return null;
  }

  return {
    id: normalizeText(raw.id) || normalizeText(raw.procurementSkuId) || undefined,
    name,
    brand: normalizeText(raw.brand) || null,
    productModel: normalizeText(raw.productModel) || normalizeText(raw.model) || null,
    packagingText: normalizeText(raw.packagingText) || null,
    purchaseChannel: normalizeText(raw.purchaseChannel) || normalizeText(raw.channel) || null,
    purchaseUnit: normalizeText(raw.purchaseUnit) || normalizeText(raw.displayUnit) || null,
    purchaseToBaseRatio: toOptionalNumber(raw.purchaseToBaseRatio),
    currentPurchasePrice: toOptionalNumber(raw.currentPurchasePrice),
    displayUnit: normalizeText(raw.displayUnit) || normalizeText(raw.purchaseUnit) || null,
    referencePricePerPurchaseUnit:
      toOptionalNumber(raw.referencePricePerPurchaseUnit ?? raw.referencePrice ?? raw.price),
    notes: normalizeText(raw.notes) || null,
    isActive: typeof raw.isActive === 'boolean' ? raw.isActive : true,
  };
}

export function extractProcurementSkuOptions(item: any): ProcurementSkuOption[] {
  const collected: ProcurementSkuOption[] = [];
  const sources = [
    item?.procurementSku,
    item?.procurementSkus,
    item?.ingredient?.procurementSku,
    item?.ingredient?.procurementSkus,
  ];

  sources.forEach((source) => {
    if (!source) {
      return;
    }

    const entries = Array.isArray(source) ? source : [source];

    entries.forEach((entry) => {
      const normalized = normalizeProcurementSkuOption(entry);
      if (normalized && normalized.isActive !== false) {
        collected.push(normalized);
      }
    });
  });

  return collected.filter((option, index, array) => {
    return array.findIndex((candidate) => {
      if (option.id && candidate.id) {
        return candidate.id === option.id;
      }

      return candidate.name === option.name;
    }) === index;
  });
}

function buildProcurementContext(item: any) {
  const procurementSkuId = normalizeText(item?.procurementSkuId);
  const procurementSkuName = normalizeText(item?.procurementSkuName);
  const suggestedProductId = normalizeText(item?.suggestedProductId);
  const suggestedProductName = normalizeText(item?.suggestedProductName);
  const options = extractProcurementSkuOptions(item);

  const matchedOption =
    options.find((option) => procurementSkuId && option.id === procurementSkuId) ||
    options.find((option) => procurementSkuName && option.name === procurementSkuName) ||
    options.find((option) => suggestedProductId && option.id === suggestedProductId) ||
    options.find((option) => suggestedProductName && option.name === suggestedProductName) ||
    null;

  const snapshotOption =
    procurementSkuName
      ? {
          id: procurementSkuId || undefined,
          name: procurementSkuName,
        }
      : null;

  const suggestedOption =
    suggestedProductName
      ? {
          id: suggestedProductId || undefined,
          name: suggestedProductName,
        }
      : null;

  return {
    options,
    procurementSkuId,
    procurementSkuName,
    suggestedProductName,
    preferredSku: matchedOption || snapshotOption || suggestedOption || options[0] || null,
  };
}

export function resolvePurchaseItemDisplay(item: any) {
  const context = buildProcurementContext(item);

  return {
    ...item,
    procurementSkuOptions: context.options,
    resolvedProcurementSkuId: context.procurementSkuId || context.preferredSku?.id || '',
    resolvedProcurementSkuName:
      context.procurementSkuName || context.preferredSku?.name || '',
    resolvedSuggestedProductName: context.suggestedProductName || '',
    resolvedPurchaseChannel:
      normalizeText(context.preferredSku?.purchaseChannel) ||
      normalizeText(item?.purchaseChannel) ||
      normalizeText(item?.ingredient?.purchaseChannel),
    resolvedProductModel:
      normalizeText(context.preferredSku?.productModel) ||
      normalizeText(item?.productModel) ||
      normalizeText(item?.ingredient?.productModel),
    resolvedBrand:
      normalizeText(context.preferredSku?.brand) ||
      normalizeText(item?.brand) ||
      normalizeText(item?.ingredient?.brand),
    resolvedPurchaseUnit:
      normalizeText(context.preferredSku?.purchaseUnit) ||
      normalizeText(context.preferredSku?.displayUnit) ||
      normalizeText(item?.ingredient?.purchaseUnit),
    resolvedPurchaseToBaseRatio:
      toOptionalNumber(context.preferredSku?.purchaseToBaseRatio) ??
      toOptionalNumber(item?.ingredient?.purchaseToBaseRatio) ??
      0,
    resolvedCurrentPurchasePrice:
      toOptionalNumber(context.preferredSku?.currentPurchasePrice) ??
      toOptionalNumber(context.preferredSku?.referencePricePerPurchaseUnit) ??
      0,
    resolvedBaseUnit: normalizeText(item?.ingredient?.baseUnit),
    resolvedUnitDisplayLabel: normalizeText(item?.ingredient?.unitDisplayLabel),
    resolvedDisplayUnit:
      normalizeText(context.preferredSku?.displayUnit) ||
      normalizeText(item?.displayUnit) ||
      normalizeText(item?.quantityUnit) ||
      normalizeText(item?.ingredient?.purchaseUnit),
    resolvedGrossQuantityNeeded:
      toOptionalNumber(item?.grossQuantityNeeded) ??
      toOptionalNumber(item?.quantityNeeded) ??
      0,
    resolvedStockDeductedQuantity:
      toOptionalNumber(item?.stockDeductedQuantity) ?? 0,
    resolvedPurchaseShortageQuantity:
      toOptionalNumber(item?.purchaseShortageQuantity) ??
      toOptionalNumber(item?.quantityNeeded) ??
      0,
    resolvedOnHandQuantity: toOptionalNumber(item?.onHandQuantity) ?? 0,
    resolvedAllocatedQuantity: toOptionalNumber(item?.allocatedQuantity) ?? 0,
    resolvedAvailableQuantity: toOptionalNumber(item?.availableQuantity) ?? 0,
    resolvedUsesInventory: item?.usesInventory === true,
    resolvedAllocationRequired: item?.allocationRequired === true,
  };
}

export function resolvePurchaseRecordDisplay(record: any) {
  return {
    ...record,
    resolvedProcurementSkuName: normalizeText(record?.procurementSkuName),
    // 采购记录优先显示「当时的名字」快照；老数据没有快照时回退渠道码
    resolvedPurchaseChannel:
      normalizeText(record?.purchaseChannelName) || normalizeText(record?.purchaseChannel),
    resolvedProductModel: normalizeText(record?.productModel),
  };
}

// ==========================================
// 采购清单管理
// ==========================================

/**
 * 预览采购需求（不改变订单状态）
 */
export function previewPurchaseList(params: {
  startDate: string;
  endDate?: string;
}) {
  return request({
    url: '/staff/purchasing/preview',
    method: 'GET',
    data: params,
  });
}

/**
 * 生成采购清单
 */
export function generatePurchaseList(params: {
  startDate: string;
  endDate?: string;
}) {
  return request({
    url: '/staff/purchasing/lists',
    method: 'POST',
    data: params,
  });
}

/**
 * 追加订单到采购清单
 */
export function addOrdersToList(purchaseListId: string, data: {
  orderIds: string[];
}) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/orders`,
    method: 'POST',
    data,
  });
}

/**
 * 从采购清单剔除订单
 */
export function removeOrdersFromList(purchaseListId: string, data: {
  orderIds: string[];
}) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/orders`,
    method: 'DELETE',
    data,
  });
}

/**
 * 手动添加原料到采购清单
 */
export function addManualItemToList(purchaseListId: string, data: {
  ingredientId: string;
  ingredientName: string;
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  quantityNeeded: number;
  quantityUnit: string;
  estimatedCost: number;
  purchaseChannel?: string;
  productModel?: string;
}) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/items`,
    method: 'POST',
    data,
  });
}

/**
 * 删除采购清单中的原料
 */
export function removeItemFromList(purchaseListId: string, itemId: string) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/items/${itemId}`,
    method: 'DELETE',
  });
}

/**
 * 删除采购清单
 */
export function deletePurchaseList(purchaseListId: string) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}`,
    method: 'DELETE',
  });
}

/**
 * 检查订单制作日期变更
 */
export function checkOrderDateChanges(purchaseListId: string) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/check-date-changes`,
    method: 'GET',
  });
}

/**
 * 重新计算采购清单需求
 */
export function recalculatePurchaseList(purchaseListId: string) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/recalculate`,
    method: 'POST',
  });
}

/**
 * 查看采购清单列表
 */
export function getPurchaseLists(params: {
  kind?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
  excludeReimbursed?: boolean;
}) {
  return request({
    url: '/staff/purchasing/lists',
    method: 'GET',
    data: params,
  });
}

export interface StockPurchaseIngredient {
  id: string;
  name: string;
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  procurementStrategy: 'DAILY_PURCHASE' | 'STOCK_REPLENISHMENT' | 'HYBRID';
  baseUnit: 'G' | 'ML' | 'PCS';
  stockUnitLabel: string;
  purchaseUnit: string;
  purchaseToBaseRatio: number;
  unitDisplayLabel?: string | null;
  purchaseChannel?: string | null;
  productModel?: string | null;
  procurementSkuId?: string;
  procurementSkuName?: string;
  currentPricePerPurchaseUnit: number;
  effectivePricePerPurchaseUnit?: number | null;
  currentStock: number;
  safetyStock?: number | null;
  reorderPoint?: number | null;
  targetStock?: number | null;
  stockStatus: 'NO_POLICY' | 'SUFFICIENT' | 'LOW_STOCK' | 'NEEDS_REPLENISHMENT';
  suggestedBaseQuantity: number;
  suggestedPurchaseQuantity: number;
  suggestedEstimatedCost: number;
  suggestedProductId?: string;
  suggestedProductName?: string;
}

export interface ProcurementSkuProfile {
  procurementSkuId?: string;
  procurementSkuName?: string;
  procurementSkuChoices: ProcurementSkuOption[];
  suggestedProductId?: string;
  suggestedProductName?: string;
  purchaseChannel?: string;
  productModel?: string;
}

export const resolveProcurementSkuProfile = (
  item: any,
  preferredSkuId?: string | null,
): ProcurementSkuProfile => {
  const context = buildProcurementContext(item);
  const normalizedPreferredSkuId = normalizeText(preferredSkuId);

  const selectedById = context.options.find((option) => {
    if (!normalizedPreferredSkuId) {
      return false;
    }
    return (
      option.id === normalizedPreferredSkuId ||
      option.name === normalizedPreferredSkuId
    );
  });

  const selectedSku = selectedById || context.preferredSku || null;
  const purchaseChannel = normalizeText(
    selectedSku?.purchaseChannel ||
      item?.purchaseChannel ||
      item?.ingredient?.purchaseChannel,
  );
  const productModel = normalizeText(
    selectedSku?.productModel ||
      item?.productModel ||
      item?.ingredient?.productModel,
  );

  return {
    procurementSkuId: selectedSku?.id || context.procurementSkuId || '',
    procurementSkuName: selectedSku?.name || context.procurementSkuName || '',
    procurementSkuChoices: context.options,
    suggestedProductId: normalizeText(item?.suggestedProductId) || undefined,
    suggestedProductName: context.suggestedProductName || undefined,
    purchaseChannel,
    productModel,
  };
};

export function getStockPurchaseIngredients(params?: {
  keyword?: string;
  type?: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  onlyNeedsReplenishment?: boolean;
}) {
  return request({
    url: '/staff/purchasing/stock-ingredients',
    method: 'GET',
    data: params,
  });
}

export function createStockPurchaseList(data: {
  targetDate: string;
  items: Array<{
    ingredientId: string;
    plannedQuantity: number;
    purchaseChannel?: string;
    productModel?: string;
    notes?: string;
  }>;
}) {
  return request({
    url: '/staff/purchasing/lists/stock',
    method: 'POST',
    data,
  });
}

/**
 * 查看采购清单详情
 */
export function getPurchaseListDetail(id: string) {
  return request({
    url: `/staff/purchasing/lists/${id}`,
    method: 'GET',
  });
}

/**
 * 确认采购完成
 */
export function completePurchase(
  id: string,
  params?: {
    actualCosts?: Array<{ itemId: string; actualCost: number }>;
  }
) {
  return request({
    url: `/staff/purchasing/lists/${id}/complete`,
    method: 'POST',
    data: params,
  });
}

/**
 * 撤回采购完成
 */
export function reopenPurchaseList(id: string) {
  return request({
    url: `/staff/purchasing/lists/${id}/reopen`,
    method: 'POST',
  });
}

// ==========================================
// 采购记录管理
// ==========================================

/**
 * 开始采购
 */
export function startPurchase(id: string) {
  return request({
    url: `/staff/purchasing/lists/${id}/start`,
    method: 'POST',
  });
}

/**
 * 标记采购明细无需采购
 */
export function markPurchaseItemNoPurchase(
  purchaseListId: string,
  itemId: string,
  data?: { reason?: string }
) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/items/${itemId}/no-purchase`,
    method: 'POST',
    data,
  });
}

/**
 * 取消采购明细无需采购标记
 */
export function batchMarkPurchaseItemsNoPurchase(
  purchaseListId: string,
  data?: { reason?: string }
) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/items/batch-no-purchase`,
    method: 'POST',
    data,
  });
}

export function clearPurchaseItemNoPurchase(
  purchaseListId: string,
  itemId: string
) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/items/${itemId}/no-purchase`,
    method: 'DELETE',
  });
}

/**
 * 添加采购记录
 */
export function addPurchaseRecord(purchaseListId: string, data: {
  purchaseItemId: string;
  purchaseChannel: string;
  procurementSkuId?: string;
  suggestedProductId?: string;
  suggestedProductName?: string;
  actualQuantity?: number;
  actualPackageCount?: number;
  actualPackageSize?: number;
  actualPackageUnit?: string;
  actualCost: number;
  productModel?: string;
  notes?: string;
}) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/records`,
    method: 'POST',
    data,
  });
}

/**
 * 查询采购记录列表
 */
export function getPurchaseRecords(purchaseListId: string) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/records`,
    method: 'GET',
  });
}

/**
 * 一条采购记录的价格对比：
 * 同原料其他商品（最近 5 条流水）+ 同商品（最近 5 条流水）。
 */
export function getPurchaseRecordPriceComparison(recordId: string) {
  return request({
    url: `/staff/purchasing/purchase-records/${recordId}/price-comparison`,
    method: 'GET',
  });
}

/**
 * 更新采购记录
 */
export function updatePurchaseRecord(purchaseListId: string, recordId: string, data: {
  purchaseChannel?: string;
  procurementSkuId?: string;
  suggestedProductId?: string;
  suggestedProductName?: string;
  actualQuantity?: number;
  actualPackageCount?: number;
  actualPackageSize?: number;
  actualPackageUnit?: string;
  actualCost?: number;
  productModel?: string;
  notes?: string;
}) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/records/${recordId}`,
    method: 'PUT',
    data,
  });
}

/**
 * 删除采购记录
 */
export function deletePurchaseRecord(purchaseListId: string, recordId: string) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/records/${recordId}`,
    method: 'DELETE',
  });
}

/**
 * 获取所有采购渠道列表
 */
export function getPurchaseChannels() {
  return request({
    url: '/staff/purchasing/purchase-channels',
    method: 'GET',
  });
}

/**
 * 获取采购渠道选项（含对外展示名 label 与别名）
 */
export interface PurchaseChannelOption {
  code: string;
  label: string;
  aliases: string[];
}

export function getPurchaseChannelOptions() {
  return request<PurchaseChannelOption[]>({
    url: '/staff/purchasing/channel-options',
    method: 'GET',
  });
}

// ==========================================
// 报销单管理
// ==========================================

/**
 * 提交报销申请参数
 */
export interface SubmitReimbursementParams {
  purchaseListIds?: string[];
  receiptUrls: string[];
  receiptKeys?: string[];
  voucherAmount?: number;
  weightRefundAmount?: number;
  differenceNote?: string;
  totalActualCost: number;
  platformShippingFee?: number;
  platformPackagingFee?: number;
  customFees?: Array<{
    category?: string;
    description?: string;
    amount: number;
  }>;
}

/**
 * 上传报销转账/支付记录照片
 */
export function uploadReceiptPhoto(filePath: string) {
  return new Promise((resolve, reject) => {
    const baseUrl = getBaseUrl();
    const token = uni.getStorageSync('token');

    console.log('[Upload] Base URL:', baseUrl);
    console.log('[Upload] Token exists:', !!token);
    console.log('[Upload] File path:', filePath);

    if (!token) {
      console.error('[Upload] No token found');
      reject(new Error('请先登录'));
      return;
    }

    uni.uploadFile({
      url: `${baseUrl}/staff/purchasing/upload-receipt-photo`,
      filePath,
      name: 'file',
      header: {
        'Authorization': `Bearer ${token}`,
      },
      success: (res) => {
        console.log('[Upload] Upload success:', res);
        console.log('[Upload] Response data:', res.data);
        console.log('[Upload] Status code:', res.statusCode);

        try {
          const data = JSON.parse(res.data);
          console.log('[Upload] Parsed data:', data);

          if (data.code === 0 || data.code === 200) {
            console.log('[Upload] Upload successful');
            resolve(data);
          } else {
            console.error('[Upload] Upload failed with code:', data.code, 'message:', data.message);
            reject(new Error(data.message || '上传失败'));
          }
        } catch (error) {
          console.error('[Upload] Failed to parse response:', error);
          reject(error);
        }
      },
      fail: (error) => {
        console.error('[Upload] Upload failed:', error);
        console.error('[Upload] Error details:', JSON.stringify({
          errMsg: error.errMsg,
          statusCode: error.statusCode,
        }, null, 2));

        // 提供更详细的错误信息
        let errorMessage = '上传失败';
        if (error.errMsg) {
          if (error.errMsg.includes('network')) {
            errorMessage = '网络连接失败，请检查网络';
          } else if (error.errMsg.includes('timeout')) {
            errorMessage = '上传超时，请重试';
          } else if (error.errMsg.includes('permission')) {
            errorMessage = '没有文件访问权限';
          } else {
            errorMessage = error.errMsg;
          }
        }

        reject(new Error(errorMessage));
      },
    });
  });
}

/**
 * 删除报销转账/支付记录照片
 */
export function deleteReceiptPhoto(key: string) {
  return request({
    url: '/staff/purchasing/reimbursement-receipts',
    method: 'DELETE',
    data: { key },
  });
}

/**
 * 提交报销申请
 */
export function submitReimbursement(data: SubmitReimbursementParams) {
  return request({
    url: '/staff/purchasing/reimbursements',
    method: 'POST',
    data,
  });
}

/**
 * 查看报销申请列表（管理员支持 scope=PENDING_ALL / ALL / MINE）
 */
export function getMyReimbursements(params: {
  status?: string;
  scope?: 'PENDING_ALL' | 'ALL' | 'MINE';
  sceneType?: 'OFFLINE' | 'PURCHASE' | 'OPERATING';
  keyword?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}) {
  return request({
    url: '/staff/purchasing/reimbursements',
    method: 'GET',
    data: params,
  });
}

export interface SubmitOfflineReimbursementParams {
  channel?: string;
  purchaseDate: string;
  items: Array<{
    ingredientId: string;
    procurementSkuId?: string | null;
    quantity: number;
    unit: string;
    actualCost: number;
    directNetContent?: boolean;
  }>;
  receiptUrls: string[];
  receiptKeys?: string[];
  receiptHashes?: string[];
  notes?: string;
  clientRequestId?: string;
}

/**
 * 提交线下现买一站式报销（极简零抹零，审核通过后同步入库）
 */
export function submitOfflineReimbursement(
  data: SubmitOfflineReimbursementParams,
) {
  return request({
    url: '/staff/purchasing/reimbursements/offline',
    method: 'POST',
    data,
  });
}

/**
 * 修改并重新提交线下现买报销单
 */
export function resubmitOfflineReimbursement(
  id: string,
  data: SubmitOfflineReimbursementParams,
) {
  return request({
    url: `/staff/purchasing/reimbursements/${id}/resubmit-offline`,
    method: 'POST',
    data,
  });
}

/**
 * 查看报销单详情
 */
export function getReimbursementDetail(id: string) {
  return request({
    url: `/staff/purchasing/reimbursements/${id}`,
    method: 'GET',
  });
}

/**
 * 重新提交被驳回的报销单
 */
export function resubmitReimbursement(
  id: string,
  data: SubmitReimbursementParams
) {
  return request({
    url: `/staff/purchasing/reimbursements/${id}/resubmit`,
    method: 'POST',
    data,
  });
}

/**
 * 审核报销单（管理员）
 * APPROVE = 通过（线下现买单会按 inboundRecordIds 同步入库并应用价格变更）
 */
export function reviewReimbursement(
  id: string,
  decision: 'APPROVE' | 'REJECT' | 'REQUIRES_RESUBMIT',
  comment?: string,
  options?: {
    inboundRecordIds?: string[];
    acknowledgeConflicts?: boolean;
  },
) {
  return request({
    url: `/admin/purchasing/reimbursements/${id}/review`,
    method: 'POST',
    data: {
      decision,
      comment,
      ...(options?.inboundRecordIds !== undefined
        ? { inboundRecordIds: options.inboundRecordIds }
        : {}),
      ...(options?.acknowledgeConflicts !== undefined
        ? { acknowledgeConflicts: options.acknowledgeConflicts }
        : {}),
    },
  });
}

/**
 * 放行一条被价格闸挂起的调价（管理员）
 * 只解除「幅度超阈值」这一道；0 元和 5 倍离谱仍然拒绝
 */
export function applyHeldPriceChange(changeId: string, comment?: string) {
  return request({
    url: `/admin/purchasing/price-changes/${changeId}/apply`,
    method: 'POST',
    data: { comment },
  });
}

/**
 * 撤销审核（管理员）：已报销 → 待审核，价格变更回到待确认
 * 只允许审核后 24 小时内
 */
export function revertReimbursementReview(id: string, comment?: string) {
  return request({
    url: `/admin/purchasing/reimbursements/${id}/revert`,
    method: 'POST',
    data: { comment },
  });
}

/**
 * 删除报销单
 */
export function deleteReimbursement(id: string) {
  return request({
    url: `/staff/purchasing/reimbursements/${id}`,
    method: 'DELETE',
  });
}

/**
 * 追加支付凭证（发票照片）
 * 由于微信小程序限制，需要逐个上传文件
 */
export async function appendReceiptUrls(reimbursementId: string, files: string[]) {
  // 逐个上传文件（因为uni.uploadFile每次只能上传一个文件）
  const uploadFile = (filePath: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      const token = uni.getStorageSync('token');

      if (!token) {
        reject(new Error('请先登录'));
        return;
      }

      uni.uploadFile({
        url: `${getBaseUrl()}/staff/purchasing/reimbursements/${reimbursementId}/receipts`,
        filePath,
        name: 'files',
        header: {
          'Authorization': `Bearer ${token}`,
        },
        success: (res) => {
          if (res.statusCode === 200 || res.statusCode === 201) {
            try {
              const data = JSON.parse(res.data);
              if (data.code === 0) {
                resolve();
              } else {
                reject(new Error(data.message || '上传失败'));
              }
            } catch (e) {
              reject(new Error('解析响应失败'));
            }
          } else {
            reject(new Error(parseUploadFileErrorMessage(res.statusCode, res.data, '上传失败')));
          }
        },
        fail: (err) => {
          reject(new Error(err.errMsg || '网络请求失败'));
        },
      });
    });
  };

  // 必须一张一张串行上传（2026-11-07 复审 P0）。
  // 原来用 files.map + Promise.all，是**并发**发出的：后端每个请求都
  // 「读旧凭证 → 传 COS → 旧+自己整表写回」，并发时后写的会覆盖前面的，
  // 一次选 3 张经常只剩 1 张，而且不报错。
  for (let index = 0; index < files.length; index += 1) {
    try {
      await uploadFile(files[index]);
    } catch (error) {
      console.error(`文件 ${index + 1} 上传失败:`, error);
      throw error;
    }
  }
}

/**
 * 删除支付凭证（发票照片）
 */
export function removeReceiptUrl(reimbursementId: string, urlIndex: number) {
  return request({
    url: `/staff/purchasing/reimbursements/${reimbursementId}/receipts`,
    method: 'DELETE',
    data: { urlIndex },
  });
}

/**
 * 清空报销凭证（管理员专用）
 */
export function clearPaymentProof(reimbursementId: string) {
  const token = uni.getStorageSync('token');

  if (!token) {
    return Promise.reject(new Error('请先登录'));
  }

  return new Promise<void>((resolve, reject) => {
    uni.request({
      url: `${getBaseUrl()}/admin/purchasing/reimbursements/${reimbursementId}/payment-proof`,
      method: 'DELETE',
      header: {
        'Authorization': `Bearer ${token}`,
      },
      success: (res) => {
        if (res.statusCode === 200 || res.statusCode === 201) {
          const data = res.data as any;
          if (data.code === 0) {
            resolve();
          } else {
            reject(new Error(data.message || '清空失败'));
          }
        } else {
          reject(new Error(`清空失败，状态码: ${res.statusCode}`));
        }
      },
      fail: (err) => {
        reject(new Error(err.errMsg || '网络请求失败'));
      },
    });
  });
}

/**
 * 上传付款凭证（管理员专用）
 * 由于微信小程序限制，需要逐个上传文件
 *
 * 2026-11-07：手机端只挂凭证、不完成报销（autoComplete=false）。
 * 真正「审核通过」由 reviewReimbursement 单独触发。
 */
export async function uploadPaymentProofFiles(reimbursementId: string, files: string[]) {
  const token = uni.getStorageSync('token');

  if (!token) {
    return Promise.reject(new Error('请先登录'));
  }

  // 逐个上传文件（因为uni.uploadFile每次只能上传一个文件）
  const uploadFile = (filePath: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      uni.uploadFile({
        url: `${getBaseUrl()}/admin/purchasing/reimbursements/${reimbursementId}/payment-proof`,
        filePath,
        name: 'files',
        formData: {
          autoComplete: 'false',
        },
        header: {
          'Authorization': `Bearer ${token}`,
        },
        success: (res) => {
          if (res.statusCode === 200 || res.statusCode === 201) {
            try {
              const data = JSON.parse(res.data);
              if (data.code === 0) {
                resolve();
              } else {
                reject(new Error(data.message || '上传失败'));
              }
            } catch (e) {
              reject(new Error('解析响应失败'));
            }
        } else {
          reject(new Error(parseUploadFileErrorMessage(res.statusCode, res.data, '上传失败')));
        }
        },
        fail: (err) => {
          reject(new Error(err.errMsg || '网络请求失败'));
        },
      });
    });
  };

  // 必须一张一张串行上传（2026-11-07 复审 P0）。
  // 原来用 files.map + Promise.all，是**并发**发出的：后端每个请求都
  // 「读旧凭证 → 传 COS → 旧+自己整表写回」，并发时后写的会覆盖前面的，
  // 一次选 3 张经常只剩 1 张，而且不报错。
  for (let index = 0; index < files.length; index += 1) {
    try {
      await uploadFile(files[index]);
    } catch (error) {
      console.error(`文件 ${index + 1} 上传失败:`, error);
      throw error;
    }
  }
}

// ==========================================
// 采购商品：员工新增（2026-11-01）
// ==========================================

export interface ProcurementSkuUnitOption {
  code: string;
  /** PACKAGING = 包装单位（袋/盒/箱）；MEASUREMENT = 计量单位（斤/公斤/g/ml） */
  kind: 'PACKAGING' | 'MEASUREMENT';
  /** 整件单位：一层都没填时要提醒补一层 */
  multipack: boolean;
}

export interface ProcurementSkuFormOptions {
  baseUnit: string;
  /** 旧字段：老页面只认它 */
  purchaseUnits: string[];
  /** 新结构（2026-11-11）：带分组与"整件"标记 */
  purchaseUnitOptions?: ProcurementSkuUnitOption[];
}

export interface ProcurementSkuDraft {
  name: string | null;
  brand: string | null;
  productModel: string | null;
  purchaseChannel: string | null;
  purchaseUnit: string | null;
  /** AI 读到、但不在字典里的单位原文（2026-11-11）；只有这种情况才有值 */
  purchaseUnitHint?: string | null;
  packCount: number | null;
  netContentPerPack: number | null;
  netContentUnitText: string | null;
  /** 规格链：最后一层一定是基准单位，如 [{30,枚},{53,克}] */
  specChain: Array<{ count: number; unit: string }> | null;
  /** 链是否折算成功；false 时 specChain 里只剩计数层，重量要人补 */
  specChainResolved: boolean;
  /** 包装规格原文，如「30枚 1.59kg」 */
  specText: string | null;
  /** perUnit 是包装上印的（printed）还是按整件总重折算的（derived） */
  netContentSource: 'printed' | 'derived' | null;
  /** 一采购单位合计（基准单位），用在"整盒 1590 克"那句提示上 */
  totalNetContentInBase: number | null;
  /** 最后一层用什么单位说话（按个记账时可能是「张」，其余是基准单位） */
  amountUnitText: string | null;
  unitPrice: number | null;
  missing: string[];
  confidence: Record<string, 'high' | 'low'>;
}

export interface CreateStaffProcurementSkuInput {
  name: string;
  purchaseChannel: string;
  purchaseUnit: string;
  /**
   * 包装层级（2026-11-11）：中间层 + 末层，倍数由服务端连乘算出。
   * 传了它就以它为准；下面两个老字段仍保留兼容。
   */
  packaging?: {
    links: Array<{ count: number; unit: string }>;
    amount: number;
    amountUnit: string;
    amountLabel?: string;
    printedText?: string;
  };
  /** 一采购单位里几件（规格链上各计数层的连乘） */
  packCount: number;
  /** 最后一层的数量，单位固定为原料基准单位 */
  netContentPerPack: number;
  brand?: string;
  /** 包装规格原文（如 30枚 1.59kg），服务端优先存它，订单匹配才对得上 */
  productModel?: string;
  currentPurchasePrice?: number;
  sourceScreenshotUrl?: string;
  /** 从识别结果页新建时带上识别记录：服务端据此校验渠道必须和这笔订单一致 */
  orderImportId?: string;
}

/** 新增采购商品页的可选项（基准单位 + 允许的采购单位，来自服务端白名单） */
export function getProcurementSkuFormOptions(ingredientId: string) {
  return request({
    url: '/staff/purchasing/procurement-sku-form-options',
    method: 'GET',
    data: { ingredientId },
  }) as Promise<{ code: number; message: string; data: ProcurementSkuFormOptions }>;
}

/**
 * 上传商品详情页截图。
 *
 * 走 `staff/purchasing/upload-sku-screenshot`：与报销凭证同一个 COS 通道，
 * 只是落在 `procurement-sku-screenshots/` 目录下，方便按用途清理。
 */
export function uploadProcurementSkuScreenshot(
  filePath: string,
): Promise<{ url: string; key: string }> {
  return new Promise((resolve, reject) => {
    const token = uni.getStorageSync('token');
    uni.uploadFile({
      url: `${getBaseUrl()}/staff/purchasing/upload-sku-screenshot`,
      filePath,
      name: 'file',
      header: { Authorization: token ? `Bearer ${token}` : '' },
      success: (res) => {
        try {
          const parsed =
            typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          if (parsed?.code !== 0) {
            reject(new Error(parsed?.message || '上传失败'));
            return;
          }
          const url = String(parsed?.data?.url || '').trim();
          if (!url) {
            reject(new Error('上传失败，请重试'));
            return;
          }
          resolve({ url, key: String(parsed?.data?.key || '') });
        } catch {
          reject(new Error('上传失败，请重试'));
        }
      },
      fail: () => reject(new Error('上传失败，请检查网络')),
    });
  });
}

/** 从截图识别（只出草稿；失败时后端会返回 degraded，不会报错） */
export function draftProcurementSku(input: {
  imageUrl: string;
  ingredientId: string;
}) {
  return request({
    url: '/staff/purchasing/procurement-sku-draft',
    method: 'POST',
    data: input,
  }) as Promise<{
    code: number;
    message: string;
    data: { draft: ProcurementSkuDraft | null; degraded: boolean };
  }>;
}

/** 员工新增采购商品（当场生效） */
export function createStaffProcurementSku(
  ingredientId: string,
  input: CreateStaffProcurementSkuInput,
) {
  return request({
    url: `/staff/purchasing/ingredients/${ingredientId}/procurement-skus`,
    method: 'POST',
    data: input,
  }) as Promise<{
    code: number;
    message: string;
    data: {
      status: 'created' | 'duplicate';
      sku: ProcurementSkuOption & { id: string };
    };
  }>;
}

/* =========================================================
 * 订单截图识别（2026-11-04 采购-报销 AI 接入）
 * ========================================================= */

export interface UploadedOrderScreenshot {
  url: string;
  key: string;
}

export interface OrderImportLineView {
  id: string;
  lineNo: number;
  rawName: string;
  spec: string | null;
  qty: number | null;
  unit: string | null;
  unitPrice: number | null;
  lineTotal: number | null;
  /** 模型当时读到的金额（员工改写后仍保留） */
  aiLineTotal?: number | null;
  ingredientId: string | null;
  procurementSkuId: string | null;
  isPersonal: boolean;
  editedByUser: boolean;
  confidence: string;
  /** AUTO = 系统匹配；MANUAL = 员工自己选的商品（2026-11-05：两种都算「认得出来」） */
  matchSource?: string | null;
  state: 'MATCHED' | 'PERSONAL' | 'UNMATCHED' | 'NEEDS_SKU';
  purchaseItemId: string | null;
}

export interface OrderImportView {
  id: string;
  purchaseListId: string;
  /** null = AI 没认出来、员工还没确认（页面要先问「在哪买的」） */
  channel: string | null;
  /** 模型当初写的渠道原文，仅用于提示（可能不在清单里） */
  aiChannelGuess?: string | null;
  orderNo: string | null;
  orderTime: string | null;
  /** 预计到货（AI 读到/员工改的） */
  expectedDeliveryAt?: string | null;
  /** 截图明确写了「已签收/已送达」时的签收时间；保存时直接算到货 */
  deliveredAt?: string | null;
  subtotal: number | null;
  shippingFee: number | null;
  packagingFee: number | null;
  /** 模型当初读到的运费 / 包装费，用于显示「已改动」对照 */
  aiShippingFee: number | null;
  aiPackagingFee: number | null;
  paid: number | null;
  incomplete: boolean;
  incompleteReason: string | null;
  status: string;
  imageUrls: string[];
  imageKeys: string[];
  lines: OrderImportLineView[];
  summary: {
    total: number;
    matched: number;
    personal: number;
    unmatched: number;
    needsSku: number;
    matchedAmount: number;
    personalAmount: number;
  };
}

export function uploadOrderScreenshot(
  filePath: string,
): Promise<UploadedOrderScreenshot> {
  return new Promise((resolve, reject) => {
    const token = uni.getStorageSync('token');
    if (!token) {
      reject(new Error('请先登录'));
      return;
    }

    uni.uploadFile({
      url: `${getBaseUrl()}/staff/purchasing/upload-order-screenshot`,
      filePath,
      name: 'file',
      header: { Authorization: `Bearer ${token}` },
      success: (res) => {
        try {
          const data = JSON.parse(res.data);
          if (
            res.statusCode >= 200 &&
            res.statusCode < 300 &&
            data.code === 0 &&
            data.data?.url &&
            data.data?.key
          ) {
            resolve({ url: data.data.url, key: data.data.key });
          } else {
            reject(new Error(data?.message || '上传失败'));
          }
        } catch {
          reject(new Error('上传失败'));
        }
      },
      fail: () => reject(new Error('上传失败')),
    });
  });
}

export function importOrderScreenshots(
  purchaseListId: string,
  imageUrls: string[],
  imageKeys: string[],
  options?: { suppressErrorToast?: boolean },
) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/order-imports`,
    method: 'POST',
    data: { imageUrls, imageKeys },
    // 识别要调视觉模型，最长约 90 秒；默认 15 秒会先超时，服务端其实还在跑。
    timeout: 120000,
    // 调用方会先把 loading 关掉、再用弹窗说明原因；这里再弹 toast 会被 loading 吃掉
    suppressErrorToast: options?.suppressErrorToast,
  });
}

export function getOrderImports(purchaseListId: string) {
  return request({
    url: `/staff/purchasing/lists/${purchaseListId}/order-imports`,
    method: 'GET',
  });
}

export function updateOrderImport(
  importId: string,
  data: {
    channel?: string;
    orderNo?: string | null;
    orderTime?: string | null;
    shippingFee?: number | null;
    packagingFee?: number | null;
    paid?: number | null;
    expectedDeliveryAt?: string | null;
  },
) {
  return request({
    url: `/staff/purchasing/order-imports/${importId}`,
    method: 'PATCH',
    data,
  });
}

export function updateOrderImportLine(
  importId: string,
  lineId: string,
  data: {
    rawName?: string;
    ingredientId?: string | null;
    procurementSkuId?: string | null;
    qty?: number | null;
    unit?: string | null;
    unitPrice?: number | null;
    lineTotal?: number | null;
    isPersonal?: boolean;
  },
) {
  return request({
    url: `/staff/purchasing/order-imports/${importId}/lines/${lineId}`,
    method: 'PUT',
    data,
  });
}

export function confirmOrderImports(importIds: string[]) {
  return request({
    url: '/staff/purchasing/order-imports/confirm',
    method: 'POST',
    data: { importIds },
  });
}

export function discardOrderImport(importId: string) {
  return request({
    url: `/staff/purchasing/order-imports/${importId}`,
    method: 'DELETE',
  });
}

// ==========================================
// 补货改版（2026-11-10）：下单即记 + 到货确认
// ==========================================

export interface ReplenishmentRecordSummary {
  id: string;
  channel?: string | null;
  orderNo?: string | null;
  orderPlacedAt?: string | null;
  expectedDeliveryAt?: string | null;
  arrivedAt?: string | null;
  voidedAt?: string | null;
  itemCount: number;
  recordsCount: number;
  paidAmount?: number | null;
  personalAmount?: number | null;
  reimbursementAmount?: number | null;
  reimbursementId?: string | null;
  reimbursementStatus?: string | null;
  claimNumber?: string | null;
  createdAt: string;
}

export function createReplenishmentDraft() {
  return request({
    url: '/staff/purchasing/replenishment/drafts',
    method: 'POST',
  });
}

export function saveReplenishmentRecord(
  id: string,
  data: {
    paidAmount?: number;
    shippingFee?: number;
    packagingFee?: number;
    expectedDeliveryAt?: string;
  },
) {
  return request({
    url: `/staff/purchasing/replenishment/${id}/save`,
    method: 'POST',
    data,
  });
}

/** 补货页顶部「缺什么」用的库存缺口项（只在主包内引用，不能跨分包导入库存模块）。 */
export interface InventoryNeedItem {
  id: string;
  name: string;
  type?: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  stockUnitLabel: string;
  currentStock?: number;
  safetyStock?: number | null;
  reorderPoint?: number | null;
  targetStock?: number | null;
  procurementSkuId?: string | null;
  purchaseToBaseRatio?: number | null;
  suggestedBaseQuantity?: number | null;
  netShortageBaseQuantity?: number | null;
  netShortageEstimatedCost?: number | null;
  inTransitBaseQuantity?: number | null;
  replenishmentInTransitBaseQuantity?: number | null;
}

export function quickManualReplenishment(data: {
  ingredientId: string;
  quantity: number;
  actualCost: number;
  channel: string;
  notes?: string;
}) {
  return request({
    url: '/staff/purchasing/replenishment/quick-manual',
    method: 'POST',
    data,
  });
}

export async function listInventoryNeeds(): Promise<InventoryNeedItem[]> {
  const res: any = await request<InventoryNeedItem[]>({
    url: '/staff/inventory/overview',
    method: 'GET',
    data: { onlyNeedsReplenishment: true },
  });
  return Array.isArray(res?.data) ? res.data : [];
}

export function listReplenishmentRecords(params: {
  arrival?: 'IN_TRANSIT' | 'ARRIVED';
  claim?: 'UNSUBMITTED' | 'SUBMITTED' | 'REIMBURSED';
  page?: number;
  pageSize?: number;
  includeVoided?: boolean;
  voidedOnly?: boolean;
}) {
  return request({
    url: '/staff/purchasing/replenishment',
    method: 'GET',
    data: params,
  });
}

export function getReplenishmentRecord(id: string) {
  return request({
    url: `/staff/purchasing/replenishment/${id}`,
    method: 'GET',
  });
}

export function confirmReplenishmentArrival(id: string) {
  return request({
    url: `/staff/purchasing/replenishment/${id}/arrive`,
    method: 'POST',
  });
}

export function voidReplenishmentRecord(id: string, reason?: string) {
  return request({
    url: `/staff/purchasing/replenishment/${id}/void`,
    method: 'POST',
    data: { reason },
  });
}

export function revokeReplenishmentArrival(id: string) {
  return request({
    url: `/staff/purchasing/replenishment/${id}/unarrive`,
    method: 'POST',
  });
}

export function updateReplenishmentRecord(
  id: string,
  data: {
    items?: Array<{
      itemId: string;
      quantity: number;
      unitPrice: number;
      unit?: string;
    }>;
    shippingFee?: number;
    packagingFee?: number;
    paidAmount?: number;
  },
) {
  return request({
    url: `/staff/purchasing/replenishment/${id}`,
    method: 'PATCH',
    data,
  });
}

export function createManualReplenishmentImport(draftId: string) {
  return request({
    url: `/staff/purchasing/replenishment/drafts/${draftId}/manual-import`,
    method: 'POST',
  });
}

export function createOrderImportLine(
  importId: string,
  data: {
    rawName?: string | null;
    ingredientId?: string | null;
    procurementSkuId?: string | null;
    qty: number;
    unit?: string | null;
    unitPrice: number;
    lineTotal?: number | null;
    isPersonal?: boolean;
  },
) {
  return request({
    url: `/staff/purchasing/order-imports/${importId}/lines`,
    method: 'POST',
    data,
  });
}

export function deleteOrderImportLine(importId: string, lineId: string) {
  return request({
    url: `/staff/purchasing/order-imports/${importId}/lines/${lineId}`,
    method: 'DELETE',
  });
}

export function deleteReplenishmentItem(recordId: string, itemId: string) {
  return request({
    url: `/staff/purchasing/replenishment/${recordId}/items/${itemId}`,
    method: 'DELETE',
  });
}


export function getIngredientProcurementSkus(ingredientId: string) {
  return request({
    url: `/staff/purchasing/ingredients/${ingredientId}/procurement-skus`,
    method: 'GET',
  });
}

export function findDuplicateReplenishmentOrder(params: {
  orderNo: string;
  channel?: string | null;
  excludeId?: string | null;
}) {
  const query = [
    `orderNo=${encodeURIComponent(params.orderNo)}`,
    params.channel ? `channel=${encodeURIComponent(params.channel)}` : '',
    params.excludeId ? `excludeId=${encodeURIComponent(params.excludeId)}` : '',
  ]
    .filter(Boolean)
    .join('&');
  return request({
    url: `/staff/purchasing/replenishment/duplicate-order?${query}`,
    method: 'GET',
  });
}
