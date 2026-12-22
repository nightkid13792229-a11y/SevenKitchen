import { request } from './api';

export type QuickUseIngredientType = 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';

export interface QuickUseCatalogItem {
  ingredientId: string;
  name: string;
  type: QuickUseIngredientType;
  baseUnit: string;
  stockUnitLabel: string;
  brand: string | null;
  productModel: string | null;
  onHandQuantityG: number;
  recentInternalUseCount: number;
}

export interface InternalUseRecordItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  stockUnitLabel: string;
  deltaG: number;
  reason: string;
  note: string | null;
  packagingUnitId?: string | null;
  createdAt: string;
}

export interface QuickUseCatalogResponse {
  items: QuickUseCatalogItem[];
  todayRecords: InternalUseRecordItem[];
  untrackedIngredientIds?: string[];
}

export interface InternalUseBatchItemPayload {
  ingredientId: string;
  quantity: number;
  note?: string;
}

export interface CreateInternalUseBatchPayload {
  clientRequestId: string;
  packagingUnitId?: string;
  reason?: string;
  items: InternalUseBatchItemPayload[];
}

export async function getQuickUseCatalog(): Promise<QuickUseCatalogResponse> {
  const res = await request<QuickUseCatalogResponse>({
    url: '/staff/inventory/quick-use-catalog',
    method: 'GET',
    quiet: true,
  });
  return res.data || { items: [], todayRecords: [], untrackedIngredientIds: [] };
}

export async function createInternalUseBatch(
  payload: CreateInternalUseBatchPayload,
): Promise<{
  items: InternalUseRecordItem[];
  createdCount: number;
  duplicateCount: number;
}> {
  const res = await request<{
    items: InternalUseRecordItem[];
    createdCount: number;
    duplicateCount: number;
  }>({
    url: '/staff/inventory/internal-use/batch',
    method: 'POST',
    data: payload,
  });
  return res.data || { items: [], createdCount: 0, duplicateCount: 0 };
}

export async function getPackagingUnitInternalUse(
  packagingUnitId: string,
): Promise<InternalUseRecordItem[]> {
  const res = await request<InternalUseRecordItem[]>({
    url: `/staff/inventory/packaging-units/${packagingUnitId}/internal-use`,
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  });
  return Array.isArray(res.data) ? res.data : [];
}

/**
 * 按原料单位给出快填建议值（点击快填 = 设为这个数，不累加）。
 */
export function getQuickFillValues(
  unitLabel?: string | null,
  baseUnit?: string | null,
): number[] {
  const label = String(unitLabel || '').trim().toLowerCase();
  const base = String(baseUnit || '').trim().toUpperCase();
  if (
    base === 'PCS' ||
    ['个', '粒', '片', '颗', '袋', '包', '瓶', '盒', '只', '张', '支', '勺', '平勺', '滴'].includes(
      label,
    )
  ) {
    return [1, 2, 3, 5];
  }
  if (base === 'ML' || label === 'ml' || label === '毫升') {
    return [10, 20, 50, 100];
  }
  return [50, 100, 200, 500];
}

export function generateInternalUseRequestId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function formatQuickUseTypeLabel(type?: string | null): string {
  if (type === 'FOOD') return '食材';
  if (type === 'SUPPLEMENT') return '补剂';
  if (type === 'PACKAGING') return '包材';
  return '原料';
}
