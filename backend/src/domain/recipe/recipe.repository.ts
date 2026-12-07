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

export interface FindRecipesOptions {
  lifeStages?: string[];
  healthTags?: string[];
  excludeTags?: string[];
  excludeIngredients?: string[];
  /** 主蛋白节点（recipe_taxonomy_node.id）；多个节点按「或者」处理 */
  mainProteinNodeIds?: string[];
  /** 需求标签（低脂/易消化/单一蛋白）；多个标签按「并且」处理 */
  needTagIds?: string[];
  /** 要避开的原料标签（父标签自动包含子标签）；含任一的系列整道排除 */
  avoidTagIds?: string[];
  page?: number;
  pageSize?: number;
}

export interface PaginatedRecipes {
  data: Recipe[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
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
  /** 主蛋白：按系列计数，只含 ACTIVE 且 ≥1 道的节点 */
  mainProtein: Array<{
    value: string;
    label: string;
    count: number;
  }>;
  /** 需求：低脂/易消化/单一蛋白，按系列计数，0 道不返回 */
  needs: Array<{
    value: string;
    label: string;
    count: number;
  }>;
  /** 避开：原料标签（含父标签），按系列计数，0 道不返回 */
  avoid: Array<{
    value: string;
    label: string;
    count: number;
    parentId: string | null;
  }>;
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
