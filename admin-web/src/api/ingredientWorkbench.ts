import api, { type RequestConfig } from './index'

export type HealthAuditSeverity = 'ERROR' | 'WARN' | 'INFO'
export type HealthAuditDomain =
  | 'COMMON'
  | 'NUTRITION'
  | 'FOOD'
  | 'SUPPLEMENT'
  | 'PACKAGING'

export interface HealthAuditIssue {
  code: string
  severity: HealthAuditSeverity
  domain: HealthAuditDomain
  message: string
  field?: string
}

export interface HealthAuditItem {
  ingredientId: string
  name: string
  type: string
  brand: string | null
  productModel: string | null
  severity: 'OK' | 'WARN' | 'ERROR'
  activeFlags: {
    procurementEnabled: boolean
    diyEnabled: boolean
    supplementRetailEnabled: boolean
    inventoryTracked: boolean
  }
  readinessLevel: string | null
  issues: HealthAuditIssue[]
}

export interface HealthAuditSummary {
  total: number
  errorCount: number
  warnCount: number
  okCount: number
  byDomain: Record<HealthAuditDomain, number>
  topIssueCodes: Array<{ code: string; count: number }>
}

export interface HealthAuditFilters {
  type?: string
  severity?: string
  issueCode?: string
  onlyActive?: boolean
  keyword?: string
  page?: number
  pageSize?: number
}

export interface HealthAuditResponse {
  summary: HealthAuditSummary
  items: HealthAuditItem[]
  total: number
  page: number
  pageSize: number
}

export interface AllergenTagOption {
  id: string
  code: string
  name: string
  aliases?: string[]
  category?: string | null
  commonRank?: number | null
  enabled?: boolean
}

export interface IngredientFullProfile {
  ingredient: Record<string, any>
  tags: Array<{ id: string; name: string; color?: string | null; parentId?: string | null }>
  allergens: Array<{
    id: string
    allergenTagId: string
    code: string
    name: string
    category?: string | null
    source?: string | null
  }>
  suggestedAllergens: AllergenTagOption[]
  nutritionProfiles: {
    primarySyncStatus: 'SYNCED' | 'DRIFTED' | 'MISSING' | 'NOT_APPLICABLE'
    items: Array<{
      mappingId: string
      nutritionFoodId: string
      isPrimary: boolean
      yieldRate: number
      notes?: string | null
      sharedMappingCount: number
      nutritionFood?: Record<string, any>
    }>
  }
  associations: {
    procurementSkus: any[]
    recommendedProducts: any[]
    latestEvidence?: Record<string, any> | null
    equivalenceGroup?: Record<string, any> | null
    catalogIssues?: any[]
    packagingReferences?: any[]
  }
  inventorySummary: {
    currentOnHandG: number
    ledgerEntryCount: number
  }
  creationAudit: Record<string, any> | null
  recipeUsages: {
    publishedTotalCount: number
    draftTotalCount: number
    publishedRecipes: any[]
    designRecipes: any[]
  }
  pendingProposals: Array<{
    id: string
    action: string
    title: string
    status: string
    source: string
    batchKey: string | null
    createdAt: string
    updatedAt: string
  }>
  healthAudit: HealthAuditItem
}

export const ingredientWorkbenchApi = {
  getHealthAudit: (params?: HealthAuditFilters): Promise<HealthAuditResponse> =>
    api.get('/admin/ingredients/health-audit', { params }),

  getFullProfile: (id: string, config?: RequestConfig): Promise<IngredientFullProfile> =>
    api.get(`/admin/ingredients/${id}/full-profile`, config),

  listAllergens: (config?: RequestConfig): Promise<AllergenTagOption[]> =>
    api.get('/admin/allergens', config),

  setIngredientAllergens: (
    id: string,
    allergenTagIds: string[],
    source: 'MANUAL' | 'AUTO' = 'MANUAL',
    config?: RequestConfig,
  ): Promise<any> =>
    api.put(`/admin/ingredients/${id}/allergens`, { allergenTagIds, source }, config),

  lookupFeedAdditives: (q?: string): Promise<any> =>
    api.get('/admin/ingredient-catalog/feed-additives', { params: { q } }),

  lookupFeedMaterials: (q?: string): Promise<any> =>
    api.get('/admin/ingredient-catalog/feed-materials', { params: { q } }),

  searchNutritionSources: (body: {
    mode?: 'ranked' | 'raw' | 'library'
    name?: string
    nameEn?: string
    state?: string
    limit?: number
    terms?: string[]
    library?: string
  }): Promise<any> => api.post('/admin/ingredient-tools/nutrition-sources/search', body),

  getNutritionSourceRecord: (recordId: string): Promise<any> =>
    api.get(`/admin/ingredient-tools/nutrition-sources/${recordId}`),

  searchNutritionSourcesOnline: (body: Record<string, any>): Promise<any> =>
    api.post('/admin/ingredient-tools/nutrition-sources/search-online', body),

  mergeNutritionSources: (body: Record<string, any>): Promise<any> =>
    api.post('/admin/ingredient-tools/nutrition-sources/merge', body),
}

export default ingredientWorkbenchApi
