/**
 * 原料管理 API
 */
import api, { type RequestConfig } from './index'
import type {
  Ingredient,
  IngredientForm,
  NutritionProfile,
  NutritionSupplementTarget,
  ProcurementSku,
  ProcurementSkuForm,
  ProcurementSkuPriceHistory,
  RecommendedProduct,
  RecommendedProductForm
} from '@/types/ingredient'


export interface StaffCreatedProcurementSku {
  id: string
  ingredientId: string
  ingredientName: string | null
  baseUnit: string | null
  name: string
  brand: string | null
  productModel: string | null
  purchaseChannel: string | null
  purchaseUnit: string | null
  purchaseToBaseRatio: number | null
  /** 包装层级（2026-11-11）：中间层 + 末层，倍数是它的派生值 */
  packaging?: {
    links: Array<{ count: number; unit: string }>
    amount: number
    amountUnit: 'G' | 'ML' | 'PCS'
    amountLabel?: string
    printedText?: string
  } | null
  /** 「1 箱 = 10 捆 × 500 克」 */
  packagingText?: string | null
  currentPurchasePrice: number | null
  isActive: boolean
  createdById: string | null
  createdByName: string | null
  createdSource: string | null
  createdAt: string
  sourceScreenshotUrl: string | null
}

export interface StaffCreatedProcurementSkuQuery {
  ingredientId?: string
  createdById?: string
  createdFrom?: string
  createdTo?: string
  keyword?: string
  page?: number
  pageSize?: number
}

export const ingredientApi = {
  /**
   * 获取所有原料列表
   */
  list: (): Promise<Ingredient[]> =>
    api.get('/admin/ingredients'),

  /**
   * 获取单个原料详情
   */
  getDetail: (id: string): Promise<Ingredient> =>
    api.get(`/admin/ingredients/${id}`),

  /**
   * 创建新原料
   */
  create: (data: IngredientForm): Promise<Ingredient> =>
    api.post('/admin/ingredients', data),

  /**
   * 更新原料
   */
  update: (id: string, data: Partial<IngredientForm>, config?: RequestConfig): Promise<Ingredient> =>
    api.put(`/admin/ingredients/${id}`, data, config),

  /**
   * 更新原料价格
   */
  updatePrice: (id: string, price: number): Promise<Ingredient> =>
    api.put(`/admin/ingredients/${id}/price`, { currentPricePerPurchaseUnit: price }),

  /**
   * 删除原料
   */
  delete: (id: string): Promise<void> =>
    api.delete(`/admin/ingredients/${id}`),

  /**
   * 获取原料使用情况
   */
  getUsage: (id: string): Promise<any[]> =>
    api.get(`/admin/ingredients/${id}/usage`),

  /**
   * 上传补剂 DIY 推荐图片到腾讯 COS
   */
  uploadIngredientDiyImage: async (file: File) => {
    const formData = new FormData()
    formData.append('file', file)

    return api.post<{
      url: string
      key: string
    }>('/admin/ingredients/upload-diy-image', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })
  },

  /**
   * 删除补剂 DIY 推荐图片
   */
  deleteIngredientDiyImage: async (key: string) =>
    api.post('/admin/ingredients/delete-diy-image', { key }),

  // ==================== 批量替换原料 ====================

  /**
   * 查询使用某原料的全部食谱（批量替换范围选择）
   */
  listBatchReplaceAffectedRecipes: (
    ingredientId: string
  ): Promise<BatchReplaceAffectedRecipe[]> =>
    api.get(`/admin/ingredients/${ingredientId}/batch-replace/affected-recipes`),

  /**
   * 预览批量替换影响（含营养报告重算对比，不改数据）
   */
  previewBatchReplace: (
    ingredientId: string,
    data: BatchReplaceRequest
  ): Promise<BatchReplacePreviewRecipeResult[]> =>
    api.post(`/admin/ingredients/${ingredientId}/batch-replace/preview`, data),

  /**
   * 执行批量替换（事务内替换原料并重算覆盖营养报告）
   */
  executeBatchReplace: (
    ingredientId: string,
    data: BatchReplaceRequest
  ): Promise<BatchReplaceExecuteRecipeResult[]> =>
    api.post(`/admin/ingredients/${ingredientId}/batch-replace/execute`, data),

  // ==================== DIY制作单推荐商品 ====================

  /**
   * 获取原料的DIY制作单推荐商品列表
   */
  listRecommendedProducts: (ingredientId: string): Promise<RecommendedProduct[]> =>
    api.get(`/admin/ingredients/${ingredientId}/recommended-products`),

  /**
   * 新增DIY制作单推荐商品
   */
  createRecommendedProduct: (ingredientId: string, data: RecommendedProductForm): Promise<RecommendedProduct> =>
    api.post(`/admin/ingredients/${ingredientId}/recommended-products`, data),

  /**
   * 更新DIY制作单推荐商品
   */
  updateRecommendedProduct: (ingredientId: string, id: string, data: Partial<RecommendedProductForm>): Promise<RecommendedProduct> =>
    api.put(`/admin/ingredients/${ingredientId}/recommended-products/${id}`, data),

  /**
   * 删除DIY制作单推荐商品
   */
  deleteRecommendedProduct: (ingredientId: string, id: string): Promise<void> =>
    api.delete(`/admin/ingredients/${ingredientId}/recommended-products/${id}`),

  /**
   * 获取全局历史品牌候选
   */
  listBrandSuggestions: (): Promise<string[]> =>
    api.get('/admin/ingredient-suggestions/brands'),

  /**
   * 获取全局历史采购渠道候选
   */
  listPurchaseChannelSuggestions: (): Promise<string[]> =>
    api.get('/admin/ingredient-suggestions/purchase-channels'),

  /**
   * 食材成本流水（2026-11-07 成本口径归位）
   *
   * 一条 = 一次「每基准单位成本」的变化：建档初始化 / 报销覆盖 / 手工改价 / 口径迁移。
   */
  listIngredientCostHistory: (ingredientId: string): Promise<{ items: IngredientCostHistoryItem[] }> =>
    api.get(`/admin/ingredients/${ingredientId}/cost-history`),

  // ==================== 生产/采购SKU ====================

  /**
   * 获取原料的生产/采购SKU 列表
   */
  listProcurementSkus: (ingredientId: string): Promise<ProcurementSku[]> =>
    api.get(`/admin/ingredients/${ingredientId}/procurement-skus`),

  /**
   * 新增生产/采购SKU
   */
  createProcurementSku: (ingredientId: string, data: ProcurementSkuForm): Promise<ProcurementSku> =>
    api.post(`/admin/ingredients/${ingredientId}/procurement-skus`, data),

  /**
   * 更新生产/采购SKU
   */
  updateProcurementSku: (ingredientId: string, id: string, data: Partial<ProcurementSkuForm>): Promise<ProcurementSku> =>
    api.put(`/admin/ingredients/${ingredientId}/procurement-skus/${id}`, data),

  /**
   * 获取生产/采购SKU 生效采购价历史
   */
  listProcurementSkuPriceHistory: (ingredientId: string, id: string): Promise<ProcurementSkuPriceHistory[]> =>
    api.get(`/admin/ingredients/${ingredientId}/procurement-skus/${id}/price-history`),

  /**
   * 回退生产/采购SKU 当前采购价到某条历史价格
   */
  rollbackProcurementSkuPrice: (ingredientId: string, id: string, historyId: string): Promise<ProcurementSku> =>
    api.post(`/admin/ingredients/${ingredientId}/procurement-skus/${id}/price-history/${historyId}/rollback`),


  /**
   * 员工新增的采购商品清单（跨原料，2026-11-01）
   *
   * 后端固定只看 createdSource = STAFF_APP 的行，前台不传这个条件。
   */
  listStaffCreatedProcurementSkus: (
    params: StaffCreatedProcurementSkuQuery
  ): Promise<{ items: StaffCreatedProcurementSku[]; total: number }> =>
    api.get('/admin/procurement-skus', { params }),

  /**
   * 删除生产/采购SKU
   */
  deleteProcurementSku: (ingredientId: string, id: string): Promise<void> =>
    api.delete(`/admin/ingredients/${ingredientId}/procurement-skus/${id}`)
}

// ==================== 营养档案 ====================

export interface NutritionFoodDetail {
  id: string
  name: string
  nameEn?: string | null
  displayNameZh?: string | null
  category?: string
  dataSource?: string
  status?: string
  preparationState?: string | null
  preparationStateLabel?: string | null
  ediblePortionLabel?: string | null
  processingLabel?: string | null
  externalId?: string | null
  version?: number
  nutritionData: NutritionProfile
  /** 补剂默认目标营养素；非补剂档案通常为空 */
  defaultSupplementTargets?: NutritionSupplementTarget[] | null
  notes?: string | null
}

export const nutritionFoodApi = {
  /**
   * 获取单个营养档案详情。
   *
   * 原料列表 / 映射里故意不内嵌 nutritionData 与默认补剂目标，
   * 需要编辑档案或解析补剂默认目标时必须按 id 单独读取。
   */
  getDetail: (id: string): Promise<NutritionFoodDetail> =>
    api.get(`/nutrition-foods/${id}`),

  /**
   * 「确认可用」：把档案从待验证改成已验证，后端记录操作人与时间。
   * 仅管理员可调用（后端 AdminGuard）。
   */
  verify: (id: string): Promise<NutritionFoodDetail> =>
    api.patch(`/nutrition-foods/${id}/verify`),

  create: (
    data: {
      name: string
      nameEn?: string | null
      category: string
      dataSource: string
      preparationState?: string | null
      preparationStateLabel?: string | null
      ediblePortionLabel?: string | null
      processingLabel?: string | null
      externalId?: string | null
      nutritionData: NutritionProfile
      defaultSupplementTargets?: NutritionSupplementTarget[] | null
      notes?: string | null
    }
  ): Promise<any> =>
    api.post('/nutrition-foods', data),

  update: (
    id: string,
    data: {
      nutritionData?: NutritionProfile | null
      defaultSupplementTargets?: NutritionSupplementTarget[] | null
      notes?: string | null
      preparationState?: string | null
      preparationStateLabel?: string | null
      ediblePortionLabel?: string | null
      processingLabel?: string | null
    }
  ): Promise<any> =>
    api.patch(`/nutrition-foods/${id}`, data),

  updateMapping: (
    nutritionFoodId: string,
    ingredientId: string,
    data: {
      isPrimary?: boolean
      yieldRate?: number
      notes?: string | null
    }
  ): Promise<any> =>
    api.patch(`/nutrition-foods/${nutritionFoodId}/mappings/${ingredientId}`, data),

  createMapping: (
    nutritionFoodId: string,
    data: {
      ingredientId: string
      isPrimary?: boolean
      yieldRate?: number
      notes?: string | null
    }
  ): Promise<any> =>
    api.post(`/nutrition-foods/${nutritionFoodId}/mappings`, data),

  removeMapping: (
    nutritionFoodId: string,
    ingredientId: string
  ): Promise<void> =>
    api.delete(`/nutrition-foods/${nutritionFoodId}/mappings/${ingredientId}`)
}

// ==================== 批量替换原料类型 ====================

export interface BatchReplaceAffectedRecipeItem {
  recipeItemId: string
  sortOrder: number
  ratioPercent: number | null
  exampleWeight: number | null
  nutrientTargetKey: string | null
  nutrientTargetValue: number | null
  supplementTargets: Array<{
    fieldPath: string
    label: string
    targetValuePerKg: number
    unit: string
  }> | null
}

export interface BatchReplaceAffectedRecipe {
  recipeId: string
  recipeName: string
  version: number
  status: string
  seriesName: string | null
  seriesLifeStage: string | null
  nutritionStandard: string
  hasNutritionReport: boolean
  reportScenario: string | null
  items: BatchReplaceAffectedRecipeItem[]
  itemsUsageText?: string
}

export interface BatchReplaceItemOverride {
  recipeItemId: string
  exampleWeight?: number
  ratioPercent?: number
  nutrientTargetValue?: number
}

export interface BatchReplaceRequest {
  toIngredientId: string
  recipeIds: string[]
  itemOverrides?: BatchReplaceItemOverride[]
}

export interface BatchReplacePreviewRecipeResult {
  recipeId: string
  recipeName: string
  ok: boolean
  warnings: string[]
  scenario: string
  before: Record<string, number | null> | null
  after: Record<string, number | null> | null
  afterEnergyDensityKcalPerKg: number | null
  supplementDoses: Array<{
    recipeItemId: string
    amount: number
    unit: string
  }>
  replacedItems: BatchReplaceReplacedItemCompare[]
}

export interface BatchReplaceReplacedItemCompare {
  recipeItemId: string
  kind: 'FOOD' | 'SUPPLEMENT'
  beforeName: string
  beforeWeightG: number | null
  beforeRatioPercent: number | null
  beforeDoseAmount: number | null
  beforeDoseUnit: string | null
  afterName: string
  afterWeightG: number | null
  afterRatioPercent: number | null
  afterDoseAmount: number | null
  afterDoseUnit: string | null
}

export interface BatchReplaceExecuteRecipeResult {
  recipeId: string
  recipeName: string
  ok: boolean
  versionBefore: number
  versionAfter: number
  warnings: string[]
}

/** 成本流水的一行（2026-11-07） */
export interface IngredientCostHistoryItem {
  id: string
  oldCostPerBaseUnit: number | null
  newCostPerBaseUnit: number
  source: 'INIT_FROM_SKU' | 'REIMBURSEMENT' | 'MANUAL' | 'MIGRATION'
  note: string | null
  operatorName: string | null
  createdAt: string
}

export interface JdLinkConversionResult {
  clickUrl: string
  sourceUrl: string
  checkedAt: string
}

export const affiliateApi = {
  getStatus: (): Promise<any> => api.get('/admin/affiliate/status'),
  convertJdLink: (materialUrl: string): Promise<JdLinkConversionResult> =>
    api.post('/admin/affiliate/jd/convert', { materialUrl }),
  checkJdHealth: (): Promise<any> => api.post('/admin/affiliate/jd/check-health'),
}
