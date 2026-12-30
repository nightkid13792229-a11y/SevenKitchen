/**
 * Recipe Repository Interface
 * Domain layer repository interface (no Prisma dependency)
 */

import type { SupplementTarget } from '../ingredient/types';

export interface IngredientRef {
  id: string;
  name: string;
  type?: string;
  properties?: any;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  unitDisplayLabel?: string | null;
  diyEnabled?: boolean;
  procurementEnabled?: boolean;
  nutritionProfile?: any;
}

export interface NutritionFoodRef {
  id: string;
  name: string;
  nameEn?: string | null;
  preparationState?: string | null;
  preparationStateLabel?: string | null;
}

export interface RecipeItem {
  id: string;
  ingredientId: string;
  nutritionFoodId?: string | null;
  nutritionState?: string | null;
  nutritionStateLabel?: string | null;
  nutritionFood?: NutritionFoodRef | null;
  preparationMethod?: string | null;
  exampleWeight?: number | null;
  ratioPercent?: number | null;
  sortOrder?: number | null;
  nutrientTargetKey?: string | null;
  nutrientTargetValue?: number | null;
  supplementTargets?: SupplementTarget[] | null;
  supplementAlternativeIngredientIds?: string[] | null;
  supplementAlternatives?: Array<{
    ingredientId: string;
    ingredientName: string;
    isActive?: boolean;
    ingredient?: IngredientRef;
  }> | null;
  ingredient?: IngredientRef;
}

export interface Recipe {
  id: string;
  version: number;
  name: string;
  status: string; // TODO: Use RecipeStatus enum when fully defined
  energyDensityKcalPerKg: number;
  productionLossRate: number;
  batchLaborHours?: number;
  coverImageUrl?: string | null;
  coverTitle?: string | null;
  targetHealthTags?: string[];
  applicableLifeStages?: string[];
  items?: RecipeItem[]; // Recipe items with ingredient references
  designSource?: string | null;
  nutritionStandard?: string;
  nutritionDetailedData?: any;
  description?: string | null;
  sellingPoint?: string | null;
  productionSteps?: string | null;
  productionStepsJson?: unknown;
  /** 定制线标记（2026-11-29：定制详情不再返回卖点） */
  isCustomRecipe?: boolean;
  viewCount?: number;
  favoriteCount?: number;
  diyGenCount?: number;
  seriesId?: string | null;
  seriesLifeStage?: string | null;
  customerOwnerId?: string | null;
  customerDogId?: string | null;
  sourceDesignRecipeId?: string | null;
}

export interface IngredientGroup {
  category: string; // CFCT分类名，如"畜肉类及制品"
  ingredients: Array<{ ids: string[]; name: string }>;
}

export type ShowcaseSortBy =
  | 'newest'
  | 'views'
  | 'favs'
  | 'price_asc'
  | 'price_desc';

export interface ProteinFilterOption {
  /** 如 meat:猪肉 / seafood:三文鱼 / seafood:shellfish */
  value: string;
  label: string;
  group: 'meat' | 'seafood';
  count: number;
}

export interface AvoidFoodItemOption {
  name: string;
  ingredientIds: string[];
  count: number;
  tagIds: string[];
}

export interface AvoidSpeciesOption {
  tagId: string;
  label: string;
  rawLabel: string;
  count: number;
}

export interface AvoidGroupOption {
  tagId: string;
  label: string;
  rawLabel: string;
  count: number;
  disabled: boolean;
  species: AvoidSpeciesOption[];
  items: AvoidFoodItemOption[];
}

export interface FindRecipesOptions {
  lifeStages?: string[];
  healthTags?: string[];
  excludeTags?: string[];
  excludeIngredients?: string[];
  /** 主蛋白节点（recipe_taxonomy_node.id）；多个节点按「或者」处理（兼容旧客户端） */
  mainProteinNodeIds?: string[];
  /** 肉类/水产筛选（含该肉/鱼贝即算，多个按「或者」处理），如 meat:鸭肉、seafood:三文鱼 */
  proteinKeys?: string[];
  /** 需求标签（易消化/适口性优先/低脂/挑食友好/单一蛋白）；多个标签按「并且」处理 */
  needTagIds?: string[];
  /** 要避开的原料标签（父标签自动包含子标签）；含任一的系列整道排除 */
  avoidTagIds?: string[];
  /** 精确包含具体食物食材名称（按 ing.type === 'FOOD' 且名称精确等值匹配；多个按「并且」处理） */
  includeIngredientNames?: string[];
  /** 精确包含原料标签（父标签自动展开子标签；每个标签组至少含 1 个 FOOD 食材，多个按「并且」处理） */
  includeTagIds?: string[];
  /** 关键词搜索：匹配菜名、卖点、具体食物原料名、合规特性标签 */
  search?: string;
  /** 排序方式：默认 newest */
  sortBy?: ShowcaseSortBy;
  /** 要避开的原料名称（统一来自狗狗过敏档案 avoidedIngredientNames，覆盖食材与补剂） */
  excludeIngredientNames?: string[];
  /** 补丁 2 防空白保护阀：自动避雷后整店剩余不足 2 道时，保留主肉安全且仅含可自动替换补剂的食谱 */
  autoAvoidFallback?: boolean;
  page?: number;
  pageSize?: number;
}

export interface PaginatedRecipes {
  data: Array<
    Recipe & {
      coverBadges?: string[];
      matchedIngredients?: string[];
      autoSwitchedSupplementNames?: string[];
    }
  >;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  /** 是否触发了补丁 2 防空白保护阀 */
  antiEmptyValveApplied?: boolean;
}

export interface FilterOptions {
  lifeStages: Array<{
    value: string;
    label: string;
    count: number;
  }>;
  healthTags: Array<{
    value: string;
    label: string;
    count: number;
  }>;
  ingredientTags: Array<{
    value: string;
    label: string;
    count: number;
  }>;
  ingredientGroups: IngredientGroup[];
  /** 主蛋白：按系列计数，只含 ACTIVE 且 ≥1 道的节点（兼容旧客户端） */
  mainProtein: Array<{
    value: string;
    label: string;
    count: number;
  }>;
  /** 肉类/水产（含该肉即算 + 鱼贝水产），按系列计数 */
  proteinOptions: ProteinFilterOption[];
  /** 特性：易消化/适口性优先/低脂/挑食友好/单一蛋白，按系列计数，0 道不返回 */
  needs: Array<{
    value: string;
    label: string;
    count: number;
  }>;
  /** 避开：食物原料标签（含父标签，已剔除补剂标签），按系列计数，0 道不返回 */
  avoid: Array<{
    value: string;
    label: string;
    count: number;
    parentId: string | null;
  }>;
  /** 双层避开结构：大类 + 动物全源 + 具体食物单品，按系列计数 */
  avoidGroups: AvoidGroupOption[];
  /** 公开橱窗食谱系列总数（与各按系列计数的筛选项同口径） */
  total: number;
}

export interface RecipeRepository {
  findById(id: string): Promise<Recipe | null>;
  findByIdAndVersion(id: string, version: number): Promise<Recipe | null>;
  /**
   * 取该食谱**已公开的最新版本**。
   *
   * 与 `findById`（取最新版本，可能是尚未发布的修订版）的区别：
   * 对外售卖的商品必须用顾客今天真正看得到的那个版本 ——
   * 草稿修订版的菜名还带着"修订"字样、配方也可能没定稿，
   * 拿它做展示快照或算成本都是错的。
   */
  findLatestPublicById(id: string): Promise<Recipe | null>;
  findPublicRecipes(options?: FindRecipesOptions): Promise<Recipe[]>;
  findPublicRecipesPaginated(
    options?: FindRecipesOptions,
  ): Promise<PaginatedRecipes>;
  getFilterOptions(): Promise<FilterOptions>;
  save(recipe: Recipe): Promise<Recipe>;
}
