/**
 * Inventory API
 * 员工端库存管理相关API调用
 */

import { request } from '../../../utils/api';

/** 后端统一返回 { code, data, message }；库存页面直接用 data。 */
async function requestData<T>(options: any): Promise<T> {
  const response = await request<T>(options);
  return response.data as T;
}

export type InventoryIngredientType = 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
export type InventoryStockStatus =
  | 'NO_POLICY'
  | 'SUFFICIENT'
  | 'LOW_STOCK'
  | 'NEEDS_REPLENISHMENT';
export type InventorySourceType =
  | 'KITCHEN_TASK'
  | 'PURCHASE_RECORD'
  | 'MANUAL_ADJUSTMENT'
  | 'STOCKTAKE'
  | 'PURCHASE_RECORD_REVERSAL'
  | 'OPENING_BALANCE'
  | 'PACKAGING_CONSUMPTION';
export type InventoryStocktakeStatus = 'DRAFT' | 'SUBMITTED' | 'APPLIED' | 'REJECTED';

export interface InventoryOverviewItem {
  id: string;
  name: string;
  type: InventoryIngredientType;
  procurementStrategy: 'DAILY_PURCHASE' | 'STOCK_REPLENISHMENT' | 'HYBRID';
  procurementEnabled?: boolean;
  inventoryTracked?: boolean;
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
  stockStatus: InventoryStockStatus;
  suggestedBaseQuantity: number;
  suggestedPurchaseQuantity: number;
  suggestedEstimatedCost: number;
  inTransitBaseQuantity?: number;
  inTransitQuantity?: number;
  replenishmentInTransitBaseQuantity?: number;
  replenishmentInTransitQuantity?: number;
  availableBaseQuantity?: number;
  availableQuantity?: number;
  netShortageBaseQuantity?: number;
  netShortageQuantity?: number;
  netShortageEstimatedCost?: number;
  suggestedProductId?: string;
  suggestedProductName?: string;
}

export interface InventoryLedgerItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  procurementSkuId?: string | null;
  procurementSkuName?: string | null;
  deltaG: number;
  stockUnitLabel: string;
  sourceType: InventorySourceType;
  sourceId: string;
  sourceLabel: string;
  sourceDescription: string | null;
  quantityBeforeG: number | null;
  quantityAfterG: number | null;
  expectedQuantityG: number | null;
  countedQuantityG: number | null;
  createdAt: string;
}

export interface InventoryStocktakePortion {
  id: string;
  lineId: string;
  procurementSkuId: string | null;
  procurementSkuName: string | null;
  brand?: string | null;
  purchaseChannel?: string | null;
  locationLabel: string | null;
  countedQuantityG: number | null;
  isCounted: boolean;
  confirmedAt?: string | null;
  isConfirmed?: boolean;
}

export interface InventoryStocktakeLineItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  ingredientType?: string | null;
  procurementSkuId?: string | null;
  procurementSkuName?: string | null;
  stockUnitLabel: string;
  procurementEnabled?: boolean;
  inventoryTracked?: boolean;
  supplementRetailEnabled?: boolean;
  retailReadyStatus?: 'ON' | 'READY' | 'MISSING_FIELDS' | 'UNSUPPORTED' | null;
  hasPurchaseSpec?: boolean;
  equivalenceGroupId?: string | null;
  equivalenceGroupName?: string | null;
  expectedQuantityG: number;
  countedQuantityG: number | null;
  deltaG: number | null;
  isCounted: boolean;
  countedAt?: string | null;
  withinTolerance: boolean | null;
  portions?: InventoryStocktakePortion[];
}

export interface InventoryStocktakeItem {
  id: string;
  type?: 'OPENING' | 'ROUTINE';
  status: InventoryStocktakeStatus;
  note: string | null;
  createdBy?: string | null;
  createdAt: string;
  appliedAt: string | null;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  lineCount: number;
  countedCount?: number;
  varianceCount: number;
  totalAbsDeltaG: number;
  pendingFactorConfirmCount?: number;
  autoCalibratedCount?: number;
  lines: InventoryStocktakeLineItem[];
}

export interface StocktakeDraftItem {
  id: string;
  type?: 'OPENING' | 'ROUTINE';
  status: InventoryStocktakeStatus;
  note: string | null;
  createdAt: string;
  lineCount: number;
  countedCount: number;
  lines: Array<{
    id: string;
    ingredientId: string;
    ingredientName: string;
    ingredientType?: string | null;
    stockUnitLabel: string;
    procurementEnabled?: boolean;
    inventoryTracked?: boolean;
    supplementRetailEnabled?: boolean;
    hasPurchaseSpec?: boolean;
    equivalenceGroupId?: string | null;
    equivalenceGroupName?: string | null;
    currentStock?: number;
    countedQuantityG: number | null;
    isCounted: boolean;
    countedAt?: string | null;
    confirmedAt?: string | null;
    isConfirmed?: boolean;
    periodRecipeUsageG?: number | null;
    periodDeductedG?: number | null;
    periodActualUsageG?: number | null;
    previousConsumptionFactor?: number | null;
    observedConsumptionFactor?: number | null;
    suggestedConsumptionFactor?: number | null;
    appliedConsumptionFactor?: number | null;
    factorChangeStatus?:
      | 'AUTO_APPLIED'
      | 'PENDING_CONFIRM'
      | 'CONFIRMED'
      | 'DISMISSED'
      | 'SKIPPED_LOW_USAGE'
      | 'SKIPPED_INVALID'
      | null;
    factorChangeNote?: string | null;
    currentConsumptionFactor?: number | null;
    calibrationCount?: number | null;
    netOrderingEnabled?: boolean;
    portions?: InventoryStocktakePortion[];
  }>;
  pendingFactorConfirmCount?: number;
  autoCalibratedCount?: number;
}

export interface StocktakePreviewItem {
  id: string;
  status: InventoryStocktakeStatus;
  countedCount: number;
  skippedCount: number;
  withinCount: number;
  overCount: number;
  lines: Array<{
    ingredientId: string;
    ingredientName: string;
    ingredientType?: string | null;
    stockUnitLabel: string;
    expectedQuantityG: number | null;
    countedQuantityG: number | null;
    deltaG: number | null;
    isCounted: boolean;
    withinTolerance: boolean | null;
  }>;
}

export function getInventoryOverview(params?: {
  keyword?: string;
  type?: InventoryIngredientType;
  onlyNeedsReplenishment?: boolean;
}) {
  return requestData<InventoryOverviewItem[]>({
    url: '/staff/inventory/overview',
    method: 'GET',
    data: params,
  });
}

export function getInventoryLedger(params?: {
  ingredientId?: string;
  limit?: number;
}) {
  return requestData<InventoryLedgerItem[]>({
    url: '/staff/inventory/ledger',
    method: 'GET',
    data: params,
  });
}

export function getInventoryStocktakes(params?: { limit?: number }) {
  return requestData<InventoryStocktakeItem[]>({
    url: '/staff/inventory/stocktakes',
    method: 'GET',
    data: params,
  });
}

export function getStocktakeDraft() {
  return requestData<StocktakeDraftItem | null>({
    url: '/staff/inventory/stocktakes/draft',
    method: 'GET',
  });
}

export function startStocktake(note?: string, type: 'OPENING' | 'ROUTINE' = 'ROUTINE') {
  return requestData<StocktakeDraftItem>({
    url: '/staff/inventory/stocktakes',
    method: 'POST',
    data: { ...(note ? { note } : {}), type },
  });
}

export function getStocktake(id: string) {
  return requestData<StocktakeDraftItem | InventoryStocktakeItem>({
    url: `/staff/inventory/stocktakes/${id}`,
    method: 'GET',
  });
}

export function saveStocktakeLines(
  id: string,
  payload: {
    lines?: Array<{
      ingredientId: string;
      countedQuantityG: number | null;
      confirmed?: boolean;
    }>;
    portions?: Array<{
      id: string;
      countedQuantityG?: number | null;
      locationLabel?: string | null;
      confirmed?: boolean;
      remove?: boolean;
    }>;
    newPortions?: Array<{
      lineId: string;
      procurementSkuId?: string | null;
      locationLabel?: string | null;
    }>;
  },
) {
  return requestData<StocktakeDraftItem>({
    url: `/staff/inventory/stocktakes/${id}/lines`,
    method: 'PATCH',
    data: payload,
  });
}

/** 员工端：领用/报废记录 */
export function getInventoryAdjustments(params?: {
  limit?: number;
  pending?: boolean;
  category?: InventoryAdjustmentCategory;
}) {
  return requestData<InventoryAdjustmentItem[]>({
    url: '/staff/inventory/adjustments',
    method: 'GET',
    data: params,
  });
}

export function previewStocktake(id: string, confirmPartial = false) {
  return requestData<StocktakePreviewItem>({
    url: `/staff/inventory/stocktakes/${id}/preview`,
    method: 'GET',
    data: confirmPartial ? { confirmPartial: 'true' } : {},
  });
}

export function submitStocktake(id: string, note?: string) {
  return requestData<InventoryStocktakeItem>({
    url: `/staff/inventory/stocktakes/${id}/submit`,
    method: 'POST',
    data: { note },
  });
}

export function cancelStocktake(id: string) {
  return requestData<{ cancelled: boolean }>({
    url: `/staff/inventory/stocktakes/${id}`,
    method: 'DELETE',
  });
}

export function reviewStocktake(
  id: string,
  data: { approve: boolean; note?: string },
) {
  return requestData<InventoryStocktakeItem>({
    url: `/admin/inventory/stocktakes/${id}/review`,
    method: 'POST',
    data,
  });
}

export type InventoryAdjustmentCategory =
  | 'INTERNAL_USE'
  | 'EXPIRED'
  | 'DAMAGED'
  | 'OTHER';

export interface InventoryAdjustmentItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  stockUnitLabel: string;
  deltaG: number;
  category: InventoryAdjustmentCategory;
  reason?: string;
  reviewStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  costAmount: number | null;
  note: string | null;
  createdBy?: string | null;
  createdByName?: string | null;
  reversed?: boolean;
  createdAt: string;
}

export function createInventoryAdjustment(data: {
  ingredientId: string;
  quantity: number;
  category: InventoryAdjustmentCategory;
  note?: string;
}) {
  return requestData<InventoryAdjustmentItem>({
    url: '/staff/inventory/adjustments',
    method: 'POST',
    data,
  });
}

export interface InventoryHomeItem extends InventoryOverviewItem {
  lastMovement: {
    at: string;
    deltaBaseQuantity: number;
    sourceLabel: string;
  } | null;
}

export interface InventoryHome {
  summary: {
    needsReplenishment: number;
    lowStock: number;
    noPolicy: number;
    untracked?: number;
    lastStocktakeAt: string | null;
  };
  items: InventoryHomeItem[];
}

export interface ToggleIngredientProcurementResult {
  updated: boolean;
  requiresConfirmation?: boolean;
  ingredientId: string;
  procurementEnabled: boolean;
  supplementRetailEnabled: boolean;
  missingPurchaseSpec?: boolean;
  hasStockBalance?: boolean;
  affectedRecipeCount?: number;
  affectedRecipeNames?: string[];
}

export function toggleIngredientProcurementEnabled(
  ingredientId: string,
  data: { enabled: boolean; confirmForce?: boolean },
) {
  return requestData<ToggleIngredientProcurementResult>({
    url: `/staff/inventory/ingredients/${ingredientId}/procurement-enabled`,
    method: 'PATCH',
    data,
  });
}

export interface ToggleIngredientRetailResult {
  updated: boolean;
  requiresConfirmation?: boolean;
  requiresMissingFields?: boolean;
  ingredientId: string;
  procurementEnabled: boolean;
  supplementRetailEnabled: boolean;
  retailReadyStatus: 'ON' | 'READY' | 'MISSING_FIELDS' | 'UNSUPPORTED';
  hasStockBalance?: boolean;
  isLastRetailInGroup?: boolean;
  equivalenceGroupName?: string | null;
  missingFields?: {
    pricePerPurchaseUnit: boolean;
    physicalForm: boolean;
    shelfLifeMonths: boolean;
  };
  suggestions?: {
    purchaseUnit: string;
    physicalForm: 'POWDER' | 'TABLET' | 'CAPSULE' | null;
    shelfLifeMonths: number | null;
  };
  blockingMessages?: string[];
}

export function toggleIngredientRetailEnabled(
  ingredientId: string,
  data: {
    enabled: boolean;
    confirmForce?: boolean;
    pricePerPurchaseUnit?: number;
    physicalForm?: 'POWDER' | 'TABLET' | 'CAPSULE';
    shelfLifeMonths?: number;
  },
) {
  return requestData<ToggleIngredientRetailResult>({
    url: `/staff/inventory/ingredients/${ingredientId}/retail-enabled`,
    method: 'PATCH',
    data,
  });
}

export interface IngredientLabelImageResult {
  ingredientId: string;
  ingredientName: string;
  ingredientType: 'SUPPLEMENT' | 'FOOD';
  physicalFormLabel: string | null;
  specText: string | null;
  expiryDate: string | null;
  widthMm: number;
  heightMm: number;
  imageBase64: string;
}

export function getIngredientLabelImage(
  ingredientId: string,
  expiryDate?: string,
) {
  const trimmed = (expiryDate || '').trim();
  return requestData<IngredientLabelImageResult>({
    url: `/staff/inventory/ingredients/${ingredientId}/label-image`,
    method: 'GET',
    data: trimmed ? { expiryDate: trimmed } : {},
  });
}

export interface ToggleIngredientInventoryTrackedResult {
  updated: boolean;
  ingredientId: string;
  inventoryTracked: boolean;
  clearedStockG: number;
  stockUnitLabel: string;
}

export function toggleIngredientInventoryTracked(
  ingredientId: string,
  data: { tracked: boolean },
) {
  return requestData<ToggleIngredientInventoryTrackedResult>({
    url: `/staff/inventory/ingredients/${ingredientId}/inventory-tracked`,
    method: 'PATCH',
    data,
  });
}

export interface UpdateIngredientSafetyStockResult {
  updated: boolean;
  ingredientId: string;
  safetyStock: number;
  stockUnitLabel: string;
}

export function updateIngredientSafetyStock(
  ingredientId: string,
  data: { safetyStock: number },
) {
  return requestData<UpdateIngredientSafetyStockResult>({
    url: `/staff/inventory/ingredients/${ingredientId}/safety-stock`,
    method: 'PATCH',
    data,
  });
}

export function getInventoryHome() {
  return requestData<InventoryHome>({
    url: '/staff/inventory/home',
    method: 'GET',
  });
}

export function confirmStocktakeLineFactor(
  stocktakeId: string,
  lineId: string,
  payload: { action: 'APPLY' | 'DISMISS'; factor?: number },
) {
  return requestData<InventoryStocktakeItem>({
    url: `/staff/inventory/stocktakes/${stocktakeId}/lines/${lineId}/confirm-factor`,
    method: 'POST',
    data: payload,
  });
}
