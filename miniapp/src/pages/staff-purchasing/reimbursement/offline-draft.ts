export const OFFLINE_DRAFT_KEY = 'sk_offline_reimbursement_draft_v1';

export interface OfflineItemRow {
  localId: string;
  ingredientId: string;
  ingredientName: string;
  ingredientType: string;
  baseUnit: string;
  procurementSkuId: string | null;
  procurementSkuName: string | null;
  isWeight: boolean;
  /** 临时容量按净含量（g/ml）直接录入，不绑定网购包装 SKU */
  directNetContent?: boolean;
  quantity: number;
  unit: string;
  actualCost: number;
  baseQuantity: number;
}

export interface OfflineReceiptPhoto {
  url: string;
  key: string;
  hash?: string;
}

export interface OfflineDraftPayload {
  channelCode: string;
  date: string;
  savedDate: string;
  items: OfflineItemRow[];
  receipts: OfflineReceiptPhoto[];
  notes: string;
}

export const getLocalTodayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export const readOfflineDraft = (): OfflineDraftPayload | null => {
  try {
    const saved = uni.getStorageSync(OFFLINE_DRAFT_KEY);
    if (!saved || typeof saved !== 'object') return null;
    return {
      channelCode: typeof saved.channelCode === 'string' ? saved.channelCode : '农贸市场',
      date: typeof saved.date === 'string' ? saved.date : getLocalTodayKey(),
      savedDate: typeof saved.savedDate === 'string' ? saved.savedDate : '',
      items: Array.isArray(saved.items) ? saved.items : [],
      receipts: Array.isArray(saved.receipts) ? saved.receipts : [],
      notes: typeof saved.notes === 'string' ? saved.notes : '',
    };
  } catch {
    return null;
  }
};

export const writeOfflineDraft = (payload: Partial<OfflineDraftPayload>) => {
  try {
    const next: OfflineDraftPayload = {
      channelCode: payload.channelCode || '农贸市场',
      date: payload.date || getLocalTodayKey(),
      savedDate: payload.savedDate || getLocalTodayKey(),
      items: Array.isArray(payload.items) ? payload.items : [],
      receipts: Array.isArray(payload.receipts) ? payload.receipts : [],
      notes: typeof payload.notes === 'string' ? payload.notes : '',
    };
    uni.setStorageSync(OFFLINE_DRAFT_KEY, next);
  } catch {
    // ignore storage errors
  }
};

export const clearOfflineDraftStorage = () => {
  try {
    uni.removeStorageSync(OFFLINE_DRAFT_KEY);
  } catch {
    // ignore storage errors
  }
};

const formatBaseUnitShort = (baseUnit?: string | null) => {
  const upper = String(baseUnit || 'G').toUpperCase();
  if (upper === 'ML') return 'ml';
  if (upper === 'G') return 'g';
  return '件';
};

export const formatOfflineSkuSpec = (
  sku: { purchaseToBaseRatio?: number | string | null; purchaseUnit?: string | null },
  baseUnit?: string | null,
) => {
  const ratio = Number(sku?.purchaseToBaseRatio || 0);
  const purchaseUnit = String(sku?.purchaseUnit || '件').trim() || '件';
  const baseLabel = formatBaseUnitShort(baseUnit);
  if (Number.isFinite(ratio) && ratio > 0) {
    const formattedRatio = Number.isInteger(ratio) ? String(ratio) : String(Number(ratio.toFixed(2)));
    if (String(baseUnit || '').toUpperCase() === 'PCS' && ratio === 1) {
      return purchaseUnit;
    }
    return `${formattedRatio}${baseLabel}/${purchaseUnit}`;
  }
  return purchaseUnit;
};
