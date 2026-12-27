import { request } from './api';

export type QuickUseIngredientType = 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
export type InventoryUseCategory =
  | 'INTERNAL_USE'
  | 'DAMAGED'
  | 'EXPIRED'
  | 'OTHER';

export interface QuickUseCatalogItem {
  ingredientId: string;
  name: string;
  type: QuickUseIngredientType;
  baseUnit: string;
  stockUnitLabel: string;
  brand: string | null;
  productModel: string | null;
  onHandQuantityG: number;
  unitCostPerBase?: number | null;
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
  category?: InventoryUseCategory;
  costAmount?: number | null;
  createdBy?: string | null;
  createdByName?: string | null;
  reversed?: boolean;
  packagingUnitId?: string | null;
  createdAt: string;
}

export const USE_PURPOSES: Array<{
  key: '自用' | '废料' | '过期' | '其它';
  category: InventoryUseCategory;
}> = [
  { key: '自用', category: 'INTERNAL_USE' },
  { key: '废料', category: 'DAMAGED' },
  { key: '过期', category: 'EXPIRED' },
  { key: '其它', category: 'OTHER' },
];

export function formatUsePurposeLabel(
  category?: string | null,
  reason?: string | null,
): '自用' | '废料' | '过期' | '其它' {
  if (category === 'DAMAGED') return '废料';
  if (category === 'EXPIRED') return '过期';
  if (category === 'OTHER') return '其它';
  if (category === 'INTERNAL_USE') return '自用';
  if (reason?.includes('废料') || reason?.includes('破损')) return '废料';
  if (reason?.includes('过期')) return '过期';
  if (reason?.includes('其他') || reason?.includes('其它')) return '其它';
  return '自用';
}

export interface TodayProducedFoodLeftover {
  ingredientId: string;
  name: string;
  baseUnit: string;
  stockUnitLabel: string;
  brand: string | null;
  productModel: string | null;
  todayUsedQuantityG: number;
  onHandQuantityG: number;
  purchasedToday?: boolean;
  unitCostPerBase?: number | null;
}

export interface QuickUseCatalogResponse {
  items: QuickUseCatalogItem[];
  todayRecords: InternalUseRecordItem[];
  untrackedIngredientIds?: string[];
  todayProducedFoods?: TodayProducedFoodLeftover[];
}

export interface InternalUseBatchItemPayload {
  ingredientId: string;
  quantity: number;
  note?: string;
}

export interface CreateInternalUseBatchPayload {
  clientRequestId: string;
  packagingUnitId?: string;
  category?: InventoryUseCategory;
  reason?: string;
  items: InternalUseBatchItemPayload[];
}

export async function getQuickUseCatalog(): Promise<QuickUseCatalogResponse> {
  const res = await request<QuickUseCatalogResponse>({
    url: '/staff/inventory/quick-use-catalog',
    method: 'GET',
    quiet: true,
  });
  return (
    res.data || {
      items: [],
      todayRecords: [],
      untrackedIngredientIds: [],
      todayProducedFoods: [],
    }
  );
}

/**
 * 格式化余料报废输入框默认克数（保留最多 3 位小数与后端库存精度对齐，去掉尾零）
 */
export function formatLeftoverInputQty(value: number): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  return String(Number(num.toFixed(3)));
}

/**
 * 组装「今日余料报废」批量提交条目：仅取已勾选且数量 > 0 的食材；
 * 未手动改动的条目直接沿用系统精确 3 位余额，避免舍入造成微负或残留零头。
 */
export function buildTodayWasteBatchItems(
  candidates: TodayProducedFoodLeftover[],
  selectedMap: Record<string, boolean>,
  customAmountMap: Record<string, string>,
  note?: string,
): {
  items: InternalUseBatchItemPayload[];
  invalidIds: string[];
} {
  const items: InternalUseBatchItemPayload[] = [];
  const invalidIds: string[] = [];
  const trimmedNote = String(note || '').trim();
  for (const candidate of candidates) {
    if (!selectedMap[candidate.ingredientId]) continue;
    const raw = customAmountMap[candidate.ingredientId];
    const trimmedRaw = raw !== undefined ? String(raw).trim() : '';
    const defaultFormatted = formatLeftoverInputQty(candidate.onHandQuantityG);
    const qty =
      trimmedRaw === '' || trimmedRaw === defaultFormatted
        ? Number(candidate.onHandQuantityG)
        : Number(trimmedRaw);
    if (!Number.isFinite(qty) || qty <= 0) {
      invalidIds.push(candidate.ingredientId);
      continue;
    }
    items.push({
      ingredientId: candidate.ingredientId,
      quantity: Number(qty.toFixed(3)),
      note: trimmedNote || '当日生产余料丢弃报废',
    });
  }
  return { items, invalidIds };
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

export async function undoInventoryAdjustment(id: string): Promise<{
  reversedId: string;
  reversalId: string;
  ingredientId: string;
  ingredientName: string;
  restoredQuantity: number;
  stockUnitLabel: string;
}> {
  const res = await request<{
    reversedId: string;
    reversalId: string;
    ingredientId: string;
    ingredientName: string;
    restoredQuantity: number;
    stockUnitLabel: string;
  }>({
    url: `/staff/inventory/adjustments/${id}/undo`,
    method: 'POST',
  });
  return res.data;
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

const INGREDIENT_SEARCH_SYNONYM_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['西兰花', '西蓝花'],
  ['花椰菜', '菜花', '花菜'],
  ['西红柿', '番茄'],
  ['土豆', '马铃薯'],
  ['红薯', '地瓜', '番薯'],
  ['卷心菜', '包菜', '圆白菜'],
  ['白蘑菇', '口蘑'],
  ['鲜香菇', '香菇'],
  ['红甜椒', '甜椒', '彩椒'],
  ['黑木耳', '木耳'],
  ['蓝莓', '兰莓'],
  ['西葫芦', '角瓜', '茭瓜'],
  ['鸡蛋壳粉', '蛋壳粉'],
  ['维生素e', '维e', 've'],
  ['维生素d3', '维d3', '维d', 'vd3', 'vd'],
  ['复合b族维生素', '维b', 'b族维生素', 'vb'],
];

const GENERIC_PREFIX_KEYWORDS = new Set(['维生', '维生素']);

function normalizeSearchToken(value?: string | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

/**
 * 原料搜索匹配：支持忽略大小写与空格，并兼容常见异体字/俗称（如 西蓝花 ↔ 西兰花、番茄 ↔ 西红柿、维E ↔ 维生素E）。
 */
export function matchesIngredientSearchKeyword(
  keyword: string,
  fields: Array<string | null | undefined>,
): boolean {
  const kw = normalizeSearchToken(keyword);
  if (!kw) return true;

  const haystack = fields.map((f) => normalizeSearchToken(f)).filter(Boolean).join(' ');
  if (!haystack) return false;
  if (haystack.includes(kw)) return true;

  const hasCjk = /[\u4e00-\u9fa5]/.test(kw);

  for (const group of INGREDIENT_SEARCH_SYNONYM_GROUPS) {
    const matchedTerm = group.find((term) => {
      if (kw === term) return true;
      if (term.length >= 2 && kw.includes(term)) return true;
      if (
        hasCjk &&
        kw.length >= 2 &&
        !GENERIC_PREFIX_KEYWORDS.has(kw) &&
        term.startsWith(kw)
      ) {
        return true;
      }
      return false;
    });

    if (!matchedTerm) continue;

    for (const alias of group) {
      if (alias === matchedTerm) continue;
      if (haystack.includes(alias)) return true;
      if (kw.length > matchedTerm.length && kw.includes(matchedTerm)) {
        const replaced = kw.replace(matchedTerm, alias);
        if (haystack.includes(replaced)) return true;
      }
    }
  }

  return false;
}
