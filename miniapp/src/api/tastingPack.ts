/**
 * 试吃装与多食谱合并预定 API
 */
import { request } from '../utils/api';

export interface TastingPackDish {
  id: string;
  recipeId: string;
  sortOrder: number;
  name: string;
  coverImageUrl: string | null;
  sellingPoint: string | null;
  mainIngredientsSummary?: string | null;
  ingredientNames?: string[];
  energyDensityKcalPerKg?: number | null;
  nutritionStandard?: string | null;
}

export interface TastingPack {
  id: string;
  code: string;
  name: string;
  subtitle: string | null;
  coverImageUrl: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE';
  bagsPerRecipe: number;
  packSpecG: number;
  totalNetWeightG: number;
  totalPacks: number;
  items: TastingPackDish[];
  maxSetsPerOrder: number;
  unitPrice: number;
  estimatedShippingDate: string;
  isShipsToday: boolean;
  shelfLifeMonths?: number;
}

export interface TastingPackStatus {
  enabled: boolean;
  maxSetsPerOrder: number;
}

export interface TastingPackQuote {
  snapshotId: string;
  sets: number;
  unitPrice: number;
  amountProduct: number;
  amountShipping: number;
  amountTotal: number;
  maxSetsPerOrder: number;
  estimatedShippingDate: string;
  isShipsToday: boolean;
}

export interface MultiRecipeQuoteItemInput {
  recipeId: string;
  cycleDays?: number | null;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  useBaselineEnergy?: boolean;
}

export interface MultiRecipeQuoteResponse {
  snapshotId: string | null;
  minOrderMet: boolean;
  minOrderWeightG: number;
  totalNetFoodWeightG: number;
  parcelCount?: number;
  maxParcelCount?: number;
  parcelLimitExceeded?: boolean;
  originalAmountProduct?: number;
  originalAmountShipping?: number;
  originalAmountTotal?: number;
  amountProduct: number;
  amountShipping: number;
  amountTotal: number;
  totalDiscountAmount: number;
  unavailableItems?: Array<{
    recipeId: string;
    recipeName: string | null;
    reason: string;
  }>;
  items: Array<{
    recipeId: string;
    recipeName: string;
    coverImageUrl: string | null;
    quantityG: number;
    packageCount: number;
    packageSpecG: number;
    packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
    dailyIntakeG: number;
    minOrderMet?: boolean;
    shortfallG?: number;
    itemOriginalTotal?: number;
    discountRate: number;
    discountTag: string;
    discountAmount?: number;
    itemDisplayTotal?: number;
    itemSubtotal: number;
  }>;
}

/** 格式化预计发货日期：2026-12-15 -> 预计 12月15日（今日）发货 / 预计 12月16日 发货 */
export function formatEstimatedShippingText(
  dateStr?: string | null,
  isShipsToday?: boolean,
): string {
  if (!dateStr) return '预计尽快发货';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr));
  if (!match) return `预计 ${dateStr} 发货`;
  const month = Number(match[2]);
  const day = Number(match[3]);
  return isShipsToday
    ? `预计 ${month}月${day}日（今日）发货`
    : `预计 ${month}月${day}日 发货`;
}

export function fetchTastingPackStatus() {
  return request<TastingPackStatus>({
    url: '/tasting-packs/status',
    method: 'GET',
    suppressErrorToast: true,
  });
}

export function fetchTastingPacks() {
  return request<{ items: TastingPack[]; enabled: boolean }>({
    url: '/tasting-packs',
    method: 'GET',
    suppressErrorToast: true,
  });
}

export function fetchTastingPackDetail(idOrCode: string) {
  return request<{ enabled: boolean; pack: TastingPack | null }>({
    url: `/tasting-packs/${encodeURIComponent(idOrCode)}`,
    method: 'GET',
    suppressErrorToast: true,
  });
}

export function previewTastingPack(params: {
  idOrCode: string;
  sets: number;
}) {
  const safeSets = Math.max(1, Math.floor(Number(params.sets) || 1));
  return request<Omit<TastingPackQuote, 'snapshotId'>>({
    url: `/tasting-packs/${encodeURIComponent(params.idOrCode)}/preview?sets=${safeSets}`,
    method: 'GET',
    suppressErrorToast: true,
  });
}

export function quoteTastingPack(params: {
  idOrCode: string;
  sets: number;
  addressId?: string | null;
}) {
  return request<TastingPackQuote>({
    url: `/tasting-packs/${encodeURIComponent(params.idOrCode)}/quote`,
    method: 'POST',
    data: {
      sets: params.sets,
      addressId: params.addressId ?? null,
    },
    suppressErrorToast: true,
  });
}

export function quoteMultiRecipeFreshFood(params: {
  dogId: string;
  addressId?: string | null;
  useBaselineEnergy?: boolean;
  repurchaseOrderId?: string;
  items: MultiRecipeQuoteItemInput[];
}) {
  return request<MultiRecipeQuoteResponse>({
    url: '/orders/quote-multi',
    method: 'POST',
    data: params,
    suppressErrorToast: true,
  });
}
