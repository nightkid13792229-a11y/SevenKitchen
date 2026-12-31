/**
 * 试吃装管理 API
 *
 * 定价口径与全站鲜食统一：商品售价 = ceil(单套总成本 ÷ (1 − 试吃装目标利润率))，
 * 含邮费包邮一口价（邮费按实际成本并入包邮价），全系统锁定每道食谱 2 袋 × 100g；
 * 库存按单道食谱的 100g 试吃袋管理，缺货时自动触发 40 袋制作与合单采购。
 */
import api from './index';

export type PriceRoundingModeCode =
  | 'NONE'
  | 'CEIL_TO_0_1'
  | 'CEIL_TO_0_5'
  | 'CEIL_TO_1';

export const ROUNDING_MODE_LABELS: Record<PriceRoundingModeCode, string> = {
  NONE: '不圆整（保留两位小数）',
  CEIL_TO_0_1: '向上进位到 0.1 元',
  CEIL_TO_0_5: '向上进位到 0.5 元',
  CEIL_TO_1: '向上进位到 1 元',
};

export interface TastingPackConfig {
  enabled: boolean;
  /** 试吃装目标利润率（0~0.70，不含运费） */
  targetMargin: number;
  priceRoundingMode: PriceRoundingModeCode;
  /** 当日发货截单时间（上海时区 HH:mm，默认 18:00） */
  dailyCutoffTime: string;
  /** 缺货自动排产制作袋数（每道食谱 100g 试吃袋，默认 40） */
  autoProduceBags: number;
  /** 成品保质期（月，默认 6） */
  shelfLifeMonths: number;
  updatedAt: string | null;
}

export type UpdateTastingPackConfig = Partial<
  Omit<TastingPackConfig, 'updatedAt'>
>;

export interface TastingPackRecipeSpec {
  recipeId: string;
  packageCount: number;
  packageSpecG: number;
}

export interface TastingPackQuote {
  unitCost: number;
  unitShippingCost?: number;
  rawUnitPrice: number;
  unitPrice: number;
  unitProfit: number;
  actualMarginRate: number;
  targetMargin: number;
  priceRoundingMode: PriceRoundingModeCode;
  isManualPrice: boolean;
  sets: number;
  amountProduct: number;
  amountShipping: number;
  amountTotal: number;
  totalNetFoodWeightG: number;
  totalPacks: number;
  totalWeightWithPackagingG: number;
  perRecipe: Array<{
    recipeId: string;
    recipeName: string;
    packageCount: number;
    packageSpecG: number;
    netWeightG: number;
    costIngredients: number;
  }>;
  costBreakdown: {
    costIngredients: number;
    costPackaging: number;
    costLabor: number;
    costOverhead: number;
    totalProductCost: number;
  };
}

export interface TastingPackItemView {
  id: string;
  recipeId: string;
  sortOrder: number;
  name: string;
  coverImageUrl: string | null;
  sellingPoint: string | null;
  mainIngredientsSummary?: string | null;
}

export interface TastingPack {
  id: string;
  code: string;
  name: string;
  subtitle: string | null;
  coverImageUrl: string | null;
  detailImages: unknown;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE';
  bagsPerRecipe: number;
  packSpecG: number;
  manualPrice: number | null;
  sortOrder: number;
  totalNetWeightG: number;
  totalPacks: number;
  items: TastingPackItemView[];
  createdAt: string;
  updatedAt: string;
}

export interface TastingPackListRow extends TastingPack {
  pricingAvailable?: boolean;
  pricingError?: string | null;
  unitCost: number | null;
  unitShippingCost?: number | null;
  rawUnitPrice: number | null;
  unitPrice: number | null;
  unitProfit: number | null;
  actualMarginRate: number | null;
  isManualPrice: boolean;
}

export interface UpsertTastingPackPayload {
  name: string;
  subtitle?: string | null;
  coverImageUrl?: string | null;
  manualPrice?: number | null;
  sortOrder?: number;
  items: Array<{ recipeId: string; sortOrder?: number }>;
}

export interface RecipeBagStockRow {
  recipeId: string;
  recipeName: string;
  coverImageUrl: string | null;
  availableBags: number;
  reservedBags: number;
  pendingOrderBags: number;
  inTransitBags: number;
  inTransitPlans: Array<{
    id: string;
    planNo: string;
    status: string;
    plannedBags: number;
    plannedDate: string;
  }>;
  updatedAt: string | null;
}

export interface RecipeBagLedgerRow {
  id: string;
  recipeId: string;
  recipeName: string;
  delta: number;
  reason:
    | 'PRODUCTION_IN'
    | 'MANUAL_ADJUST'
    | 'ORDER_RESERVE'
    | 'ORDER_RELEASE'
    | 'ORDER_SHIP'
    | 'RESHIP_RESERVE';
  orderId: string | null;
  productionUnitId: string | null;
  note: string | null;
  operatorId: string | null;
  createdAt: string;
}

export const BAG_LEDGER_REASON_LABELS: Record<string, string> = {
  PRODUCTION_IN: '制作完工入库',
  MANUAL_ADJUST: '人工盘点调整',
  ORDER_RESERVE: '订单锁定现货',
  ORDER_RELEASE: '取消/超时释放',
  ORDER_SHIP: '订单发货核销',
  RESHIP_RESERVE: '售后补发锁定',
};

export const PACK_STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  ACTIVE: '已上架',
  INACTIVE: '已下架',
};

export const tastingPackApi = {
  getConfig: (): Promise<TastingPackConfig> =>
    api.get('/admin/tasting-pack/config'),

  updateConfig: (data: UpdateTastingPackConfig): Promise<TastingPackConfig> =>
    api.put('/admin/tasting-pack/config', data),

  quotePreview: (data: {
    specs: TastingPackRecipeSpec[];
    sets?: number;
    manualUnitPrice?: number | null;
    targetMargin?: number | null;
    priceRoundingMode?: PriceRoundingModeCode | null;
  }): Promise<TastingPackQuote> =>
    api.post('/admin/tasting-pack/quote-preview', data),

  stockRequirementPreview: (data: {
    specs: TastingPackRecipeSpec[];
    sets: number;
  }): Promise<{
    sets: number;
    totalNetFoodWeightG: number;
    totalPacks: number;
    ingredientDetails: Array<{
      name: string;
      type: string;
      amount: number;
      unit: string;
      cost: number;
    }>;
    perRecipe: Array<{
      recipeId: string;
      recipeName: string;
      netWeightG: number;
      packageCount: number;
      packageSpecG: number;
    }>;
  }> => api.post('/admin/tasting-pack/stock-requirement-preview', data),

  // ---------- 试吃装商品 ----------

  listPacks: (): Promise<{ items: TastingPackListRow[] }> =>
    api.get('/admin/tasting-pack/packs'),

  getPack: (
    id: string,
  ): Promise<
    TastingPack & {
      pricingAvailable?: boolean;
      pricingError?: string | null;
      quote: TastingPackQuote | null;
    }
  > => api.get(`/admin/tasting-pack/packs/${id}`),

  createPack: (data: UpsertTastingPackPayload): Promise<TastingPack> =>
    api.post('/admin/tasting-pack/packs', data),

  updatePack: (
    id: string,
    data: UpsertTastingPackPayload,
  ): Promise<TastingPack> => api.put(`/admin/tasting-pack/packs/${id}`, data),

  publishPack: (id: string): Promise<TastingPack> =>
    api.post(`/admin/tasting-pack/packs/${id}/publish`),

  unpublishPack: (id: string): Promise<TastingPack> =>
    api.post(`/admin/tasting-pack/packs/${id}/unpublish`),

  removePack: (id: string): Promise<{ deleted: boolean }> =>
    api.delete(`/admin/tasting-pack/packs/${id}`),

  // ---------- 单食谱 100g 试吃袋库存 ----------

  listRecipeBagStocks: (): Promise<{ items: RecipeBagStockRow[] }> =>
    api.get('/admin/tasting-pack/recipe-bag-stocks'),

  listRecipeBagLedger: (params?: {
    recipeId?: string;
    limit?: number;
  }): Promise<{ items: RecipeBagLedgerRow[] }> =>
    api.get('/admin/tasting-pack/recipe-bag-ledger', { params }),

  adjustRecipeBagStock: (
    recipeId: string,
    data: { delta: number; note: string },
  ): Promise<{ recipeId: string; availableBags: number; reservedBags: number }> =>
    api.post(`/admin/tasting-pack/recipe-bag-stocks/${recipeId}/adjust`, data),

  triggerRecipeBagProduction: (
    recipeId: string,
    data?: { bags?: number; plannedDate?: string; note?: string | null },
  ): Promise<{
    planId: string;
    planNo: string;
    recipeId: string;
    plannedBags: number;
    plannedDate: string;
    purchaseListId: string;
  }> =>
    api.post(
      `/admin/tasting-pack/recipe-bag-stocks/${recipeId}/produce`,
      data ?? {},
    ),
};
