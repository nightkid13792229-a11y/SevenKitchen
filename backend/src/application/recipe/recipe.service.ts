/**
 * Recipe Service
 * Business logic for recipe management in admin panel
 */

import {
  Inject,
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  IngredientPreparationHistoryService,
  type IngredientPreparationHistoryEntry,
} from './ingredient-preparation-history.service';
import { normalizeImageUrlProtocol } from '../../utils/image-url.util';
import { Prisma, RecipeSeriesBusinessStatus } from '@prisma/client';
import {
  RecipeStatus,
  RecipeHealthTag,
  LifeStage,
  NutritionStandard,
  RECIPE_LIFE_STAGE_LABELS,
} from '../../domain/recipe/enums';
import { RecipeCopywritingService } from '../recipe-designer/recipe-copywriting.service';
import { RecipeNamingService, type RecipeNamingResult } from '../recipe-designer/recipe-naming.service';
import { RecipeDesignerService } from '../recipe-designer/recipe-designer.service';
import { parseSeriesReleaseDraft } from '../../domain/recipe-designer/series-release-draft';
import type { RecipeCopywritingResult } from '../recipe-designer/recipe-copywriting.service';
import { UserRole } from '../../domain/user/enums';
import {
  ORDERED_RECIPE_SERIES_LIFE_STAGES,
  RECIPE_SERIES_BUSINESS_STATUS_LABELS,
  SERIES_LIFE_STAGE_LABELS,
} from '../../domain/recipe/recipe-series';
import {
  ADMIN_RECIPE_MANAGEMENT_CATEGORY_LABELS,
  AdminRecipeManagementCategory,
} from '../../interfaces/dto/recipes/admin-recipe.dto';
import {
  extractLegacyPreparationMethodIds,
  normalizePreparationMethodHistoryText,
  resolvePreparationMethodText,
} from './preparation-method-text.util';
import { readProductionSteps } from '../../domain/recipe-designer/production-steps';
import type { RecipeQueryDto } from '../../interfaces/dto/recipes/admin-recipe.dto';
import type {
  IngredientPreparationMethodHistoryDto,
  RecipeSeriesStageSummaryDto,
  RecipeSummaryResponseDto,
  RecipeVersionSummaryDto,
  RecipeDetailResponseDto,
  RecipeListResponseDto,
} from '../../interfaces/dto/recipes/admin-recipe.dto';

type AdminRecipeUserRecipeEvidence = {
  customerCreatedSourceDesignRecipeIds: Set<string>;
  missingSourceDesignRecipeIds: Set<string>;
  customerUserIds: Set<string>;
};

@Injectable()
export class RecipeService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly recipeCopywritingService?: RecipeCopywritingService,
    @Optional()
    private readonly recipeNamingService?: RecipeNamingService,
    @Optional()
    @Inject(IngredientPreparationHistoryService)
    private readonly ingredientPreparationHistoryService?: IngredientPreparationHistoryService,
    /**
     * 定制单在「加入本单待提交」之前还没有正式食谱，命名只能退回设计草稿。
     * 放在参数表**最后**并 @Optional：既有测试按位置构造本服务，
     * 插在中间会让它们全部错位。
     */
    @Optional()
    @Inject(RecipeDesignerService)
    private readonly recipeDesignerService?: RecipeDesignerService,
  ) {}

  private readonly recipeDetailInclude = {
    series: true,
    items: {
      include: {
        ingredient: true,
        nutritionFood: true,
        supplementAlternatives: {
          include: {
            alternativeIngredient: true,
          },
          orderBy: {
            sortOrder: 'asc' as const,
          },
        },
      },
      orderBy: {
        sortOrder: 'asc' as const,
      },
    },
    healthTagAssignments: {
      include: {
        healthTag: true,
      },
    },
  };

  private readonly recipeListInclude = {
    series: true,
    healthTagAssignments: {
      include: {
        healthTag: true,
      },
    },
  };

  private normalizeSupplementAlternativeIngredientIds(
    ingredientIds?: string[] | null,
  ): string[] {
    if (!Array.isArray(ingredientIds) || ingredientIds.length === 0) {
      return [];
    }

    return [...new Set(ingredientIds.map((id) => id?.trim()).filter(Boolean))];
  }

  private normalizeOptionalValueForComparison<T>(value: T | null | undefined) {
    return value ?? null;
  }

  private normalizeSupplementTargets(targets?: unknown): any {
    if (!Array.isArray(targets)) {
      return targets && typeof targets === 'object'
        ? (targets as Record<string, unknown>)
        : null;
    }

    return targets.length > 0 ? targets : null;
  }

  private resolveNutritionStateLabel(
    nutritionFood?: Record<string, any> | null,
  ) {
    // 2026-11-28：label 只认中文标签。以前兜底到 preparation_state（cooked/raw），
    // 营养档案漏填标签时顾客会看到英文码。
    return nutritionFood?.preparationStateLabel || undefined;
  }

  private mapNutritionFoodRef(nutritionFood?: Record<string, any> | null) {
    if (!nutritionFood) {
      return undefined;
    }

    return {
      id: nutritionFood.id,
      name: nutritionFood.name,
      nameEn: nutritionFood.nameEn ?? undefined,
      preparationState: nutritionFood.preparationState ?? undefined,
      preparationStateLabel: nutritionFood.preparationStateLabel ?? undefined,
    };
  }

  private async resolveRecipeItemNutritionFoodIds<
    T extends { ingredientId: string; nutritionFoodId?: string | null },
  >(items?: T[]): Promise<T[] | undefined> {
    if (!items || items.length === 0) {
      return items;
    }

    const ingredientIds = [
      ...new Set(items.map((item) => item.ingredientId).filter(Boolean)),
    ] as string[];

    if (ingredientIds.length === 0) {
      return items;
    }

    const nutritionFoodMappingClient = (this.prisma as any)
      .nutritionFoodMapping;
    if (!nutritionFoodMappingClient?.findMany) {
      return items;
    }

    const mappings = (await nutritionFoodMappingClient.findMany({
      where: {
        ingredientId: { in: ingredientIds },
      },
      include: {
        nutritionFood: true,
        ingredient: { select: { name: true } },
      },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    })) as Array<{
      ingredientId: string;
      nutritionFoodId: string;
      isPrimary: boolean;
      ingredient?: { name?: string | null } | null;
    }>;

    const mappingsByIngredientId = new Map<string, typeof mappings>();
    for (const mapping of mappings) {
      const current = mappingsByIngredientId.get(mapping.ingredientId) || [];
      current.push(mapping);
      mappingsByIngredientId.set(mapping.ingredientId, current);
    }

    /** 该原料有多个营养档案（生/熟、不同加工方式）却未指定时，无法推断用户要哪一个 */
    const ambiguousIngredientLabels: string[] = [];

    const resolvedItems = items.map((item) => {
      if (!item.ingredientId) {
        return item;
      }

      const ingredientMappings =
        mappingsByIngredientId.get(item.ingredientId) || [];

      if (item.nutritionFoodId) {
        const isMapped = ingredientMappings.some(
          (mapping) => mapping.nutritionFoodId === item.nutritionFoodId,
        );

        if (!isMapped) {
          throw new BadRequestException(
            `营养档案 ${item.nutritionFoodId} 未映射到原料 ${item.ingredientId}`,
          );
        }

        return item;
      }

      // 只有唯一候选档案时才可安全回填；多候选时静默取主档案会改写生/熟状态
      const onlyMapping =
        ingredientMappings.length === 1 ? ingredientMappings[0] : undefined;

      if (onlyMapping) {
        return { ...item, nutritionFoodId: onlyMapping.nutritionFoodId };
      }

      if (ingredientMappings.length > 1) {
        ambiguousIngredientLabels.push(
          ingredientMappings[0]?.ingredient?.name ?? item.ingredientId,
        );
      }

      return item;
    });

    if (ambiguousIngredientLabels.length > 0) {
      throw new BadRequestException(
        `以下原料有多个营养档案（生/熟不同），请逐项选择后再保存：${[
          ...new Set(ambiguousIngredientLabels),
        ].join('、')}`,
      );
    }

    return resolvedItems;
  }

  private buildRecipeItemCreateData(item: Record<string, any>, index: number) {
    const supplementAlternativeIngredientIds =
      this.normalizeSupplementAlternativeIngredientIds(
        item.supplementAlternativeIngredientIds ??
          item.supplementAlternatives?.map(
            (alternative: Record<string, any>) =>
              alternative.alternativeIngredientId,
          ),
      );

    return {
      ingredientId: item.ingredientId,
      nutritionFoodId: item.nutritionFoodId || undefined,
      preparationMethod: item.preparationMethod,
      exampleWeight: item.exampleWeight,
      ratioPercent: item.ratioPercent,
      nutrientTargetKey: item.nutrientTargetKey,
      nutrientTargetValue: item.nutrientTargetValue,
      supplementTargets: this.normalizeSupplementTargets(
        item.supplementTargets,
      ),
      sortOrder: index,
      ...(supplementAlternativeIngredientIds.length > 0 && {
        supplementAlternatives: {
          create: supplementAlternativeIngredientIds.map(
            (alternativeIngredientId, alternativeIndex) => ({
              alternativeIngredientId,
              sortOrder: alternativeIndex,
            }),
          ),
        },
      }),
    };
  }

  private async validateSupplementAlternativeItems(
    items?: Array<Record<string, any>>,
  ): Promise<void> {
    if (!items || items.length === 0) {
      return;
    }

    const itemsWithAlternatives = items
      .map((item) => ({
        item,
        alternativeIds: this.normalizeSupplementAlternativeIngredientIds(
          item.supplementAlternativeIngredientIds,
        ),
      }))
      .filter(({ alternativeIds }) => alternativeIds.length > 0);

    if (itemsWithAlternatives.length === 0) {
      return;
    }

    const ingredientIds = [
      ...new Set(
        itemsWithAlternatives.flatMap(({ item, alternativeIds }) => [
          item.ingredientId,
          ...alternativeIds,
        ]),
      ),
    ];

    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        id: {
          in: ingredientIds,
        },
      },
      select: {
        id: true,
        type: true,
      },
    });

    const ingredientTypeMap = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient.type]),
    );

    for (const { item, alternativeIds } of itemsWithAlternatives) {
      if (ingredientTypeMap.get(item.ingredientId) !== 'SUPPLEMENT') {
        throw new BadRequestException('只有补剂原料可以配置替代补剂');
      }

      for (const alternativeIngredientId of alternativeIds) {
        if (alternativeIngredientId === item.ingredientId) {
          throw new BadRequestException('补剂替代项不能与默认补剂相同');
        }

        if (ingredientTypeMap.get(alternativeIngredientId) !== 'SUPPLEMENT') {
          throw new BadRequestException('补剂替代项必须引用补剂原料');
        }
      }
    }
  }

  private async loadPreparationMethodNameMap(
    values: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const ids = extractLegacyPreparationMethodIds(values);
    if (ids.length === 0) {
      return new Map();
    }

    const methods = await this.prisma.preparationMethod.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });

    return new Map(
      methods.map((method: { id: string; name: string }) => [
        method.id,
        method.name,
      ]),
    );
  }

  /**
   * 补剂目标和制作步骤由食谱设计器管理（2026-10-22）。
   * 旧食谱编辑页仍可改封面/描述/上下架等资料，但不能覆盖这两个字段。
   */
  private assertDesignerManagedFieldsUnchanged(
    existing: {
      productionSteps: string | null;
      items: Array<{
        ingredientId: string;
        supplementTargets: unknown;
      }>;
    },
    dto: Record<string, any>,
  ): void {
    if (Object.prototype.hasOwnProperty.call(dto, 'productionSteps')) {
      const next = dto.productionSteps ?? null;
      const current = existing.productionSteps ?? null;
      if (next !== current) {
        throw new BadRequestException(
          '制作步骤已由食谱设计器管理，旧编辑页不能修改，请到设计器中编辑。',
        );
      }
    }

    if (!Array.isArray(dto.items)) {
      return;
    }

    // 历史目标可能只有 nutrientTargetKey/Value，尚未形成数组；这类记录先不拦，
    // 避免旧页面连封面/描述都无法保存。已有数组目标的记录严格只读。
    const existingByIngredient = new Map<string, Array<{ supplementTargets: unknown }>>();
    for (const item of existing.items) {
      const list = existingByIngredient.get(item.ingredientId) ?? [];
      list.push(item);
      existingByIngredient.set(item.ingredientId, list);
    }
    const seen = new Map<string, number>();
    for (const item of dto.items) {
      if (!Array.isArray(item?.supplementTargets)) {
        continue;
      }
      const ingredientId = String(item.ingredientId ?? '');
      const index = seen.get(ingredientId) ?? 0;
      seen.set(ingredientId, index + 1);
      const current = existingByIngredient.get(ingredientId)?.[index];
      if (!current) {
        continue;
      }
      const currentTargets = this.normalizeSupplementTargets(
        current.supplementTargets,
      );
      if (!Array.isArray(currentTargets) || currentTargets.length === 0) {
        continue;
      }
      if (
        this.stableSupplementTargets(currentTargets) !==
        this.stableSupplementTargets(item.supplementTargets)
      ) {
        throw new BadRequestException(
          '补剂目标已由食谱设计器管理，旧编辑页不能修改，请到设计器中编辑。',
        );
      }
    }
  }

  private stableSupplementTargets(targets: unknown[]): string {
    return JSON.stringify(
      [...targets]
        .map((target) => {
          const record = target as Record<string, unknown>;
          return {
            fieldPath: String(record.fieldPath ?? ''),
            targetValuePerKg: Number(record.targetValuePerKg ?? 0),
            unit: String(record.unit ?? ''),
          };
        })
        .sort((a, b) =>
          `${a.fieldPath}|${a.unit}|${a.targetValuePerKg}`.localeCompare(
            `${b.fieldPath}|${b.unit}|${b.targetValuePerKg}`,
          ),
        ),
    );
  }

  /**
   * Helper: Check if recipe items have changed (ingredient name, ratio, or usage amount)
   */
  private haveRecipeItemsChanged(
    existingItems: Array<{
      ingredientId: string;
      nutritionFoodId?: string | null;
      preparationMethod: string | null;
      ratioPercent: number | null;
      nutrientTargetKey: string | null;
      nutrientTargetValue: number | null;
      supplementTargets?: unknown;
      sortOrder: number;
    }>,
    newItems: Array<{
      ingredientId: string;
      nutritionFoodId?: string | null;
      preparationMethod?: string | null;
      ratioPercent?: number | null;
      nutrientTargetKey?: string | null;
      nutrientTargetValue?: number | null;
      supplementTargets?: unknown;
    }>,
  ): boolean {
    // If item count differs, items have changed
    if (existingItems.length !== newItems.length) {
      return true;
    }

    // Sort both arrays by ingredientId for comparison
    const sortedExisting = [...existingItems].sort((a, b) =>
      a.ingredientId.localeCompare(b.ingredientId),
    );
    const sortedNew = [...newItems].sort((a, b) =>
      a.ingredientId.localeCompare(b.ingredientId),
    );

    // Compare each item
    for (let i = 0; i < sortedExisting.length; i++) {
      const existing = sortedExisting[i];
      const newItem = sortedNew[i];

      // Check if ingredient changed
      if (existing.ingredientId !== newItem.ingredientId) {
        return true;
      }

      if (
        (existing.nutritionFoodId ?? null) !== (newItem.nutritionFoodId ?? null)
      ) {
        return true;
      }

      // Check if ratio percent changed (for FOOD ingredients)
      if (
        this.normalizeOptionalValueForComparison(existing.ratioPercent) !==
        this.normalizeOptionalValueForComparison(newItem.ratioPercent)
      ) {
        return true;
      }

      // Check if nutrient target value changed (for SUPPLEMENT ingredients)
      if (
        this.normalizeOptionalValueForComparison(
          existing.nutrientTargetValue,
        ) !==
        this.normalizeOptionalValueForComparison(newItem.nutrientTargetValue)
      ) {
        return true;
      }

      if (
        JSON.stringify(
          this.normalizeSupplementTargets(existing.supplementTargets),
        ) !==
        JSON.stringify(
          this.normalizeSupplementTargets(newItem.supplementTargets),
        )
      ) {
        return true;
      }

      // Check if preparation method changed
      if (
        this.normalizeOptionalValueForComparison(existing.preparationMethod) !==
        this.normalizeOptionalValueForComparison(newItem.preparationMethod)
      ) {
        return true;
      }

      // Note: We don't check nutrientTargetKey as it's derived from the ingredient type
    }

    return false;
  }

  /**
   * Get all recipes with filters and pagination
   */
  async getAllRecipes(query: RecipeQueryDto): Promise<RecipeListResponseDto> {
    const {
      status,
      category,
      lifeStage,
      healthTag,
      search,
      page = 1,
      pageSize = 20,
    } = query;

    const where: any = {};

    // Status filter
    if (status) {
      where.status = status;
    }

    // Search by name or ID
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { recipeId: { contains: search, mode: 'insensitive' } },
      ];
    }

    // Life stage filter (JSON array contains)
    if (lifeStage) {
      where.applicableLifeStages = {
        path: '$',
        string_contains: lifeStage,
      };
    }

    // Health tag filter (using relationship table)
    if (healthTag) {
      where.healthTagAssignments = {
        some: {
          healthTagId: healthTag,
        },
      };
    }

    const recipes = await this.prisma.recipe.findMany({
      where,
      include: this.recipeListInclude,
      orderBy: { createdAt: 'desc' },
    });
    const filteredRecipes = await this.applyAdminRecipeManagementCategoryFilter(
      recipes,
      category,
    );
    const fullSeriesRecipes = await this.loadFullSeriesRecipesForAdminList(
      filteredRecipes,
      Boolean(status || lifeStage || healthTag || search),
    );
    const filteredFullSeriesRecipes =
      await this.applyAdminRecipeManagementCategoryFilter(
        fullSeriesRecipes,
        category,
      );

    const groupedRecipes = this.buildRecipeSeriesListRows(
      filteredRecipes,
      filteredFullSeriesRecipes,
    );
    const total = groupedRecipes.length;
    const data = groupedRecipes.slice(
      (page - 1) * pageSize,
      (page - 1) * pageSize + pageSize,
    );

    return {
      data,
      total,
      page,
      pageSize,
    };
  }

  /**
   * 员工端食谱管理列表与后台共用同一套分类：
   * 默认不展示顾客自己用食谱设计器做的食谱。
   */
  async filterOutUserRecipes(recipes: any[]): Promise<any[]> {
    return this.applyAdminRecipeManagementCategoryFilter(recipes);
  }

  private async applyAdminRecipeManagementCategoryFilter(
    recipes: any[],
    requestedCategory?: AdminRecipeManagementCategory,
  ): Promise<any[]> {
    const recipesWithCategory =
      await this.withAdminRecipeManagementCategories(recipes);

    if (requestedCategory) {
      return recipesWithCategory.filter(
        (recipe) => recipe.managementCategory === requestedCategory,
      );
    }

    return recipesWithCategory.filter(
      (recipe) =>
        recipe.managementCategory !== AdminRecipeManagementCategory.USER_RECIPE,
    );
  }

  private async withAdminRecipeManagementCategories(
    recipes: any[],
  ): Promise<any[]> {
    if (recipes.length === 0) {
      return recipes;
    }

    const userRecipeEvidence =
      await this.loadAdminRecipeUserRecipeEvidence(recipes);

    return recipes.map((recipe) => {
      const managementCategory = this.resolveAdminRecipeManagementCategory(
        recipe,
        userRecipeEvidence,
      );

      return {
        ...recipe,
        managementCategory,
        managementCategoryLabel:
          ADMIN_RECIPE_MANAGEMENT_CATEGORY_LABELS[managementCategory],
      };
    });
  }

  private async loadAdminRecipeUserRecipeEvidence(
    recipes: any[],
  ): Promise<AdminRecipeUserRecipeEvidence> {
    const sourceDesignRecipeIds = [
      ...new Set(
        recipes
          .map((recipe) => recipe.sourceDesignRecipeId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const customerOwnerIds = [
      ...new Set(
        recipes
          .map((recipe) => recipe.customerOwnerId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const emptyEvidence: AdminRecipeUserRecipeEvidence = {
      customerCreatedSourceDesignRecipeIds: new Set(),
      missingSourceDesignRecipeIds: new Set(),
      customerUserIds: new Set(),
    };

    if (sourceDesignRecipeIds.length === 0 && customerOwnerIds.length === 0) {
      return emptyEvidence;
    }

    const designRecipeClient = (this.prisma as any).designRecipe;
    const userClient = (this.prisma as any).user;

    if (!userClient?.findMany) {
      return emptyEvidence;
    }

    const sourceDesignRecipes =
      sourceDesignRecipeIds.length > 0 && designRecipeClient?.findMany
        ? await designRecipeClient.findMany({
            where: {
              id: {
                in: sourceDesignRecipeIds,
              },
            },
            select: {
              id: true,
              createdBy: true,
            },
          })
        : [];

    const sourceDesignRecipeById = new Map<string, { createdBy: string }>(
      sourceDesignRecipes.map((designRecipe: any) => [
        designRecipe.id,
        designRecipe,
      ]),
    );
    const creatorIds = [
      ...new Set(
        sourceDesignRecipes
          .map((designRecipe: any) => designRecipe.createdBy)
          .filter((id: unknown): id is string => Boolean(id)),
      ),
    ];
    const customerLookupIds = [...new Set([...creatorIds, ...customerOwnerIds])];

    if (customerLookupIds.length === 0) {
      return {
        ...emptyEvidence,
        missingSourceDesignRecipeIds: new Set(
          sourceDesignRecipeIds.filter(
            (sourceDesignRecipeId) =>
              !sourceDesignRecipeById.has(sourceDesignRecipeId),
          ),
        ),
      };
    }

    const customerUsers = await userClient.findMany({
      where: {
        id: {
          in: customerLookupIds,
        },
        role: UserRole.CUSTOMER,
      },
      select: { id: true },
    });
    const customerUserIds = new Set<string>(
      customerUsers.map((user: { id: string }) => user.id),
    );

    return {
      customerCreatedSourceDesignRecipeIds: new Set(
        sourceDesignRecipeIds.filter((sourceDesignRecipeId) => {
          const sourceDesignRecipe = sourceDesignRecipeById.get(
            sourceDesignRecipeId,
          );
          return sourceDesignRecipe
            ? customerUserIds.has(sourceDesignRecipe.createdBy)
            : false;
        }),
      ),
      missingSourceDesignRecipeIds: new Set(
        sourceDesignRecipeIds.filter(
          (sourceDesignRecipeId) =>
            !sourceDesignRecipeById.has(sourceDesignRecipeId),
        ),
      ),
      customerUserIds,
    };
  }

  private resolveAdminRecipeManagementCategory(
    recipe: any,
    userRecipeEvidence: AdminRecipeUserRecipeEvidence,
  ): AdminRecipeManagementCategory {
    if (recipe.status !== RecipeStatus.PRIVATE_CUSTOM) {
      return AdminRecipeManagementCategory.STANDARD;
    }

    if (
      recipe.sourceDesignRecipeId &&
      userRecipeEvidence.customerCreatedSourceDesignRecipeIds.has(
        recipe.sourceDesignRecipeId,
      )
    ) {
      return AdminRecipeManagementCategory.USER_RECIPE;
    }

    if (
      recipe.isCustomRecipe &&
      !recipe.customOrderId &&
      recipe.sourceDesignRecipeId &&
      userRecipeEvidence.missingSourceDesignRecipeIds.has(
        recipe.sourceDesignRecipeId,
      ) &&
      recipe.customerOwnerId &&
      userRecipeEvidence.customerUserIds.has(recipe.customerOwnerId)
    ) {
      return AdminRecipeManagementCategory.USER_RECIPE;
    }

    return AdminRecipeManagementCategory.PRIVATE_CUSTOM;
  }

  private resolveAdminRecipeGroupManagementCategory(
    group: any[],
  ): AdminRecipeManagementCategory {
    if (
      group.some(
        (recipe) =>
          recipe.managementCategory ===
          AdminRecipeManagementCategory.USER_RECIPE,
      )
    ) {
      return AdminRecipeManagementCategory.USER_RECIPE;
    }

    if (
      group.some(
        (recipe) =>
          recipe.managementCategory ===
          AdminRecipeManagementCategory.PRIVATE_CUSTOM,
      )
    ) {
      return AdminRecipeManagementCategory.PRIVATE_CUSTOM;
    }

    return AdminRecipeManagementCategory.STANDARD;
  }

  private buildRecipeSeriesListRows(
    recipes: any[],
    fullSeriesRecipes: any[] = recipes,
  ): RecipeSummaryResponseDto[] {
    const groups = new Map<string, any[]>();
    const fullSeriesGroups = new Map<string, any[]>();

    for (const recipe of recipes) {
      const key = recipe.seriesId
        ? `series:${recipe.seriesId}`
        : `recipe:${recipe.recipeId || recipe.id}`;
      groups.set(key, [...(groups.get(key) ?? []), recipe]);
    }

    for (const recipe of fullSeriesRecipes) {
      if (!recipe.seriesId) {
        continue;
      }
      const key = `series:${recipe.seriesId}`;
      fullSeriesGroups.set(key, [...(fullSeriesGroups.get(key) ?? []), recipe]);
    }

    return [...groups.values()]
      .map((group) => {
        const seriesId = group.find((recipe) => recipe.seriesId)?.seriesId;
        if (!seriesId) {
          return this.buildRecipeVersionListRow(group);
        }

        return this.buildRecipeSeriesListRow(
          fullSeriesGroups.get(`series:${seriesId}`) ?? group,
        );
      })
      .sort((left, right) => {
        const leftTime = new Date(left.createdAt).getTime();
        const rightTime = new Date(right.createdAt).getTime();
        return rightTime - leftTime;
      });
  }

  private buildRecipeVersionListRow(group: any[]): RecipeSummaryResponseDto {
    const sortedByVersion = [...group].sort(
      (left, right) => (right.version ?? 0) - (left.version ?? 0),
    );
    const pendingDraft =
      sortedByVersion.find((recipe) => recipe.status === RecipeStatus.DRAFT) ??
      null;
    const currentPublic =
      sortedByVersion.find((recipe) => recipe.status === RecipeStatus.PUBLIC) ??
      null;
    const current = pendingDraft ?? currentPublic ?? sortedByVersion[0];
    const summary = this.mapToSummaryDto(current);
    const managementCategory =
      this.resolveAdminRecipeGroupManagementCategory(group);
    const versionHistory = sortedByVersion.map((recipe) =>
      this.mapToVersionSummaryDto(recipe),
    );

    return {
      ...summary,
      managementCategory,
      managementCategoryLabel:
        ADMIN_RECIPE_MANAGEMENT_CATEGORY_LABELS[managementCategory],
      currentPublicVersion: currentPublic
        ? this.mapToVersionSummaryDto(currentPublic)
        : undefined,
      pendingDraftVersion: pendingDraft
        ? this.mapToVersionSummaryDto(pendingDraft)
        : undefined,
      versionHistory,
    };
  }

  private async loadFullSeriesRecipesForAdminList(
    matchingRecipes: any[],
    hasFilter: boolean,
  ): Promise<any[]> {
    if (!hasFilter) {
      return matchingRecipes.filter((recipe) => recipe.seriesId);
    }

    const seriesIds = [
      ...new Set(
        matchingRecipes
          .map((recipe) => recipe.seriesId)
          .filter((seriesId): seriesId is string => Boolean(seriesId)),
      ),
    ];

    if (seriesIds.length === 0) {
      return [];
    }

    return await this.prisma.recipe.findMany({
      where: {
        seriesId: {
          in: seriesIds,
        },
      },
      include: this.recipeListInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  private buildRecipeSeriesListRow(group: any[]): RecipeSummaryResponseDto {
    const effectiveGroup = this.dropSupersededDraftRecipes(group);
    const pendingDraft = this.findNewestRecipeByStatus(
      effectiveGroup,
      RecipeStatus.DRAFT,
    );
    const currentPublic = this.findNewestRecipeByStatus(
      effectiveGroup,
      RecipeStatus.PUBLIC,
    );
    const current =
      pendingDraft ??
      currentPublic ??
      [...group].sort((left, right) =>
        this.compareRecipeVersionThenUpdatedAt(right, left),
      )[0];
    const summary = this.mapToSummaryDto(current);
    const managementCategory =
      this.resolveAdminRecipeGroupManagementCategory(group);
    const seriesName =
      current.series?.name ??
      group.find((recipe) => recipe.series?.name)?.series.name ??
      current.name;

    return {
      ...summary,
      seriesId: current.seriesId,
      seriesName,
      managementCategory,
      managementCategoryLabel:
        ADMIN_RECIPE_MANAGEMENT_CATEGORY_LABELS[managementCategory],
      currentPublicVersion: currentPublic
        ? this.mapToVersionSummaryDto(currentPublic)
        : undefined,
      pendingDraftVersion: pendingDraft
        ? this.mapToVersionSummaryDto(pendingDraft)
        : undefined,
      versionHistory: [...group]
        .sort((left, right) =>
          this.compareRecipeVersionThenUpdatedAt(right, left),
        )
        .map((recipe) => this.mapToVersionSummaryDto(recipe)),
      seriesStages: this.buildRecipeSeriesStageSummaries(effectiveGroup),
    };
  }

  private buildRecipeSeriesStageSummaries(
    rawGroup: any[],
  ): RecipeSeriesStageSummaryDto[] {
    const group = this.dropSupersededDraftRecipes(rawGroup)
    return ORDERED_RECIPE_SERIES_LIFE_STAGES.map((lifeStage) => {
      const stageRecipes = group.filter((recipe) => {
        if (recipe.seriesLifeStage) {
          return recipe.seriesLifeStage === lifeStage;
        }

        return (
          (recipe.applicableLifeStages as string[] | undefined) ?? []
        ).includes(lifeStage);
      });
      const privateCustomRecipe = this.findNewestRecipeByStatus(
        stageRecipes,
        RecipeStatus.PRIVATE_CUSTOM,
      );
      const publicRecipe = this.findNewestRecipeByStatus(
        stageRecipes,
        RecipeStatus.PUBLIC,
      );
      const submittedRecipe = this.findNewestRecipeByStatus(
        stageRecipes,
        RecipeStatus.DRAFT,
      );
      const stageRecipe =
        privateCustomRecipe ??
        submittedRecipe ??
        publicRecipe ??
        [...stageRecipes].sort((left, right) =>
          this.compareRecipeVersionThenUpdatedAt(right, left),
        )[0];

      if (!stageRecipe) {
        return {
          lifeStage,
          label: SERIES_LIFE_STAGE_LABELS[lifeStage],
          status: 'NOT_DESIGNED',
        };
      }

      const stageStatus =
        stageRecipe.managementCategory ===
        AdminRecipeManagementCategory.USER_RECIPE
          ? 'USER_RECIPE'
          : stageRecipe.status === RecipeStatus.PRIVATE_CUSTOM
          ? 'PRIVATE_CUSTOM'
          : stageRecipe.status === RecipeStatus.PUBLIC
            ? 'PUBLISHED'
            : stageRecipe.status === RecipeStatus.DRAFT
              ? 'SUBMITTED'
              : 'NOT_DESIGNED';

      return {
        lifeStage,
        label: SERIES_LIFE_STAGE_LABELS[lifeStage],
        status: stageStatus as RecipeSeriesStageSummaryDto['status'],
        recipeVersionId: stageRecipe.id,
        recipeId: stageRecipe.recipeId,
        version: stageRecipe.version,
        updatedAt: stageRecipe.updatedAt.toISOString(),
        pendingDraftVersion: submittedRecipe
          ? this.mapToVersionSummaryDto(submittedRecipe)
          : undefined,
      };
    });
  }

  /**
   * 剔除「已被取代的待发布版本」。
   *
   * 设计器每次发布都会为同一(系列,生命阶段)生成一条新的正式版本（状态：待发布），
   * 只要没在食谱管理里点发布，这条版本就会一直留着。之后如果又改又发一次，
   * 就会同时存在多条未发布版本：新版本被发布后，更早的那条仍停在「待发布」，
   * 于是阶段状态一直显示「已提交」、列表行的版本号/时间也停在旧版本上，
   * 看起来像「发布没生效」；发布弹窗还会把这条旧版本继续列为待发布（有误发布旧内容的风险）。
   *
   * 判定：某条待发布版本的创建时间早于该阶段最新已发布版本，说明它已被取代，不再参与选择。
   * 版本是否更新的比较沿用「按创建时间」的口径（跨历史版本链同样适用）。
   */
  private dropSupersededDraftRecipes(recipes: any[]): any[] {
    if (recipes.length === 0) {
      return recipes;
    }

    const newestPublicTimeByStage = new Map<string, number>();
    for (const recipe of recipes) {
      if (recipe.status !== RecipeStatus.PUBLIC) {
        continue;
      }
      const stage = this.resolveRecipeSeriesLifeStageKey(recipe);
      if (!stage) {
        continue;
      }
      const time = this.getRecipeTimestamp(recipe.createdAt);
      const existing = newestPublicTimeByStage.get(stage);
      if (existing === undefined || time > existing) {
        newestPublicTimeByStage.set(stage, time);
      }
    }

    if (newestPublicTimeByStage.size === 0) {
      return recipes;
    }

    return recipes.filter((recipe) => {
      if (recipe.status !== RecipeStatus.DRAFT) {
        return true;
      }
      const stage = this.resolveRecipeSeriesLifeStageKey(recipe);
      if (!stage) {
        return true;
      }
      const newestPublicTime = newestPublicTimeByStage.get(stage);
      if (newestPublicTime === undefined) {
        return true;
      }
      return this.getRecipeTimestamp(recipe.createdAt) >= newestPublicTime;
    });
  }

  private resolveRecipeSeriesLifeStageKey(recipe: any): string | null {
    if (recipe.seriesLifeStage) {
      return String(recipe.seriesLifeStage);
    }
    return null;
  }

  private findNewestRecipeByStatus(
    recipes: any[],
    status: RecipeStatus,
  ): any | null {
    return (
      recipes
        .filter((recipe) => recipe.status === status)
        .sort((left, right) =>
          this.compareRecipeVersionThenUpdatedAt(right, left),
        )[0] ?? null
    );
  }

  private compareRecipeVersionThenUpdatedAt(left: any, right: any): number {
    const byVersion = (left.version ?? 0) - (right.version ?? 0);
    if (byVersion !== 0) {
      return byVersion;
    }

    return (
      this.getRecipeTimestamp(left.updatedAt ?? left.createdAt) -
      this.getRecipeTimestamp(right.updatedAt ?? right.createdAt)
    );
  }

  private getRecipeTimestamp(value: Date | string): number {
    return value instanceof Date ? value.getTime() : new Date(value).getTime();
  }

  /**
   * 设定系列业务状态（权威值）。
   *
   * 「公开」与「私密定制」都是**系列级**属性，只由显式动作决定：
   *   · 发布公开     → PUBLIC
   *   · 设为私密定制 → PRIVATE_CUSTOM
   *
   * ⚠️ 不再由旗下版本状态反推。旧实现是"系列里只要有**任意一个历史版本**
   * 是私密定制，就把整个系列永久标记为私密定制"，导致公开橱窗里已经发布的
   * 食谱凭空消失（生产实测 11 个版本 / 5 个系列）。
   *
   * 业务定义见 docs/04_Domain_Model_and_Algorithms.md
   */
  private async setSeriesBusinessStatus(
    seriesId: string | null | undefined,
    businessStatus: RecipeSeriesBusinessStatus,
  ): Promise<RecipeSeriesBusinessStatus | undefined> {
    if (!seriesId) {
      return undefined;
    }

    await this.prisma.recipeSeries.update({
      where: { id: seriesId },
      data: { businessStatus },
    });

    return businessStatus;
  }

  /**
   * 版本被下架 / 删除后重算系列业务状态（只会降级，不会越权提升）。
   *
   * 规则：
   *   · 系列当前是「私密定制」→ **保持不动**（人工设定的权威值，不参与重算）
   *   · 系列还有公开版本      → PUBLIC
   *   · 系列已无公开版本      → DRAFT
   *
   * 「私密定制」被排除在重算之外，是为了避免又回到"版本状态拖着系列走"的老问题。
   */
  private async recomputeSeriesBusinessStatus(
    seriesId?: string | null,
  ): Promise<RecipeSeriesBusinessStatus | undefined> {
    if (!seriesId) {
      return undefined;
    }

    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
      select: { businessStatus: true },
    });
    if (!series) {
      return undefined;
    }

    if (series.businessStatus === RecipeSeriesBusinessStatus.PRIVATE_CUSTOM) {
      return series.businessStatus;
    }

    const publicRecipe = await this.prisma.recipe.findFirst({
      where: { seriesId, status: RecipeStatus.PUBLIC },
      select: { id: true },
    });

    const businessStatus = publicRecipe
      ? RecipeSeriesBusinessStatus.PUBLIC
      : RecipeSeriesBusinessStatus.DRAFT;

    await this.prisma.recipeSeries.update({
      where: { id: seriesId },
      data: { businessStatus },
    });

    return businessStatus;
  }

  /**
   * 阻止「公开」与「私密定制」混在同一个系列里（W4-C）。
   *
   * 业务规则：两者都是**系列级**属性，互相独立、互不影响；一个系列只能是其中之一。
   * 想从一种变成另一种，**不能直接改属性**，只能**复制重发**：
   * 复制一份出来发布成想要的那种，原系列不受影响。
   *
   * 为什么不能直接改：一个系列一旦发布过，订单 / 生产单 / 收藏 / 评价都已经挂在
   * 它身上。直接改属性会让"同一道菜"的可见范围前后矛盾。
   *
   * 见 docs/04_Domain_Model_and_Algorithms.md
   */
  private async assertSeriesPublishTypeConsistent(
    seriesId: string | null | undefined,
    targetStatus: RecipeStatus,
  ): Promise<void> {
    if (!seriesId) {
      return;
    }
    // 草稿不参与判定
    if (
      targetStatus !== RecipeStatus.PUBLIC &&
      targetStatus !== RecipeStatus.PRIVATE_CUSTOM
    ) {
      return;
    }

    const conflictStatus =
      targetStatus === RecipeStatus.PUBLIC
        ? RecipeStatus.PRIVATE_CUSTOM
        : RecipeStatus.PUBLIC;

    const conflict = await this.prisma.recipe.findFirst({
      where: { seriesId, status: conflictStatus },
      select: { name: true, version: true },
    });
    if (!conflict) {
      return;
    }

    const targetLabel =
      targetStatus === RecipeStatus.PUBLIC ? '公开' : '私密定制';
    const conflictLabel =
      conflictStatus === RecipeStatus.PUBLIC ? '公开' : '私密定制';

    throw new BadRequestException(
      `这个系列里已经有「${conflictLabel}」版本的食谱（v${conflict.version}「${conflict.name}」）。` +
        `按规则，一个系列不能同时有「公开」和「私密定制」。` +
        `要把它变成「${targetLabel}」，请先复制为一个独立食谱，再到新食谱上操作。`,
    );
  }

  private withSyncedSeriesBusinessStatus<T extends { series?: any | null }>(
    recipe: T,
    businessStatus?: RecipeSeriesBusinessStatus,
  ): T {
    if (!businessStatus || !recipe.series) {
      return recipe;
    }

    return {
      ...recipe,
      series: {
        ...recipe.series,
        businessStatus,
      },
    };
  }

  /**
   * Get recipe by ID with full details
   */
  async getRecipeById(id: string): Promise<RecipeDetailResponseDto> {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id },
      include: this.recipeDetailInclude,
    });

    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${id}`);
    }

    return await this.mapToDetailDto(recipe);
  }

  /**
   * Create new recipe
   */
  async createRecipe(
    dto: Record<string, any>,
  ): Promise<RecipeDetailResponseDto> {
    // Check if recipe with same name exists
    const existing = await this.prisma.recipe.findFirst({
      where: { name: dto.name },
    });

    if (existing) {
      throw new BadRequestException(
        `Recipe with name "${dto.name}" already exists`,
      );
    }

    // Generate recipe ID and set initial version
    const recipeId = crypto.randomUUID();
    const version = 1;
    const targetHealthTags = dto.targetHealthTags || [];

    await this.validateSupplementAlternativeItems(dto.items);
    const resolvedItems = await this.resolveRecipeItemNutritionFoodIds(
      dto.items,
    );

    // Create recipe with items
    const recipe = await this.prisma.recipe.create({
      data: {
        recipeId,
        version,
        name: dto.name,
        status: dto.status || RecipeStatus.DRAFT,
        energyDensityKcalPerKg: dto.energyDensityKcalPerKg,
        productionLossRate: dto.productionLossRate ?? 1.07,
        batchLaborHours: dto.batchLaborHours ?? 2.0,
        coverImageUrl: dto.coverImageUrl,
        coverTitle: dto.coverTitle,
        detailImages: dto.detailImages || [],
        videoUrl: dto.videoUrl,
        description: dto.description,
        sellingPoint: dto.sellingPoint,
        designSource: dto.designSource,
        nutritionStandard: dto.nutritionStandard,
        nutritionDetailedData: Prisma.JsonNull,
        applicableLifeStages: dto.applicableLifeStages || [],
        productionSteps: dto.productionSteps,
        items: resolvedItems
          ? {
              create: resolvedItems.map((item: any, index: number) =>
                this.buildRecipeItemCreateData(item, index),
              ),
            }
          : undefined,
      },
      include: {
        items: true,
      },
    });

    // Create health tag assignments
    if (targetHealthTags.length > 0) {
      await this.prisma.recipeHealthTagAssignment.createMany({
        data: targetHealthTags.map((healthTagId: string) => ({
          recipeId: recipe.id,
          healthTagId,
        })),
        skipDuplicates: true,
      });
    }

    // Fetch the recipe with health tag assignments
    const recipeWithTags = await this.prisma.recipe.findUnique({
      where: { id: recipe.id },
      include: this.recipeDetailInclude,
    });

    return await this.mapToDetailDto(recipeWithTags!);
  }

  /**
   * Update recipe (creates new version only when ingredients change)
   */
  /**
   * 「低脂」声称的法规数值门槛校验
   *
   * 依据《宠物饲料标签规定》第二十条第（四）项第 4 点（犬用）：
   * 水分 <20% → 脂肪 ≤9%；水分 20%~65% → 脂肪 ≤7%；水分 >65% → 脂肪 ≤4%（均为湿基）。
   * 湿基脂肪 = 干物质脂肪% × (1 − 水分%)。
   *
   * 目的：防止再次出现已清理过的超标「低脂」声称。
   */
  private async assertLowFatClaimThreshold(
    targetHealthTags: unknown,
    nutritionDetailedData: unknown,
  ): Promise<void> {
    if (!Array.isArray(targetHealthTags) || targetHealthTags.length === 0) {
      return;
    }

    const lowFatTag = await this.prisma.recipeHealthTag.findFirst({
      where: { name: '低脂' },
      select: { id: true },
    });
    if (!lowFatTag || !targetHealthTags.includes(lowFatTag.id)) {
      return;
    }

    const detailed = (nutritionDetailedData as any) || {};
    const nutrition = detailed.summary || detailed;
    const moisture = Number(nutrition?.moisture_pct);
    const fatDm = Number(nutrition?.fat_dm_pct);
    if (!Number.isFinite(moisture) || !Number.isFinite(fatDm) || moisture <= 0) {
      throw new BadRequestException(
        '勾选「低脂」前需先完成营养计算：缺少有效的水分与脂肪数据，无法校验法规门槛。',
      );
    }

    const fatWet = fatDm * (1 - moisture / 100);
    const limit = moisture < 20 ? 9 : moisture <= 65 ? 7 : 4;
    if (fatWet > limit) {
      throw new BadRequestException(
        `「低脂」需满足法规门槛：水分 ${moisture.toFixed(1)}% 时脂肪须不超过 ${limit}%（湿基），` +
          `当前约 ${fatWet.toFixed(2)}%。请调整配方或移除该标签。`,
      );
    }
  }

  /**
   * AI 生成合规卖点与说明（只生成、不落库）
   *
   * 合规边界：
   * - 只把「词表中的子标签」作为可推荐标签（分组标签与未审核标签不参与）
   * - 输出经禁用词硬校验，命中则整条拒绝
   */
  async generateRecipeCopywriting(
    recipeId: string,
  ): Promise<RecipeCopywritingResult> {
    if (!this.recipeCopywritingService) {
      throw new BadRequestException('AI 文案生成服务不可用');
    }

    const recipe = await this.prisma.recipe.findUnique({
      where: { id: recipeId },
      include: {
        items: {
          include: { ingredient: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!recipe) {
      throw new NotFoundException('食谱不存在');
    }

    // 合规白名单：词表中的子标签（分组标签是组织维度，不能作为卖点）
    const vocabularyTags = await this.prisma.recipeHealthTag.findMany({
      where: { parentId: { not: null } },
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
      select: { name: true },
    });
    if (vocabularyTags.length === 0) {
      throw new BadRequestException(
        '合规标签词表尚未初始化，请先执行标签词表初始化脚本',
      );
    }

    const detailed = (recipe.nutritionDetailedData as any) || {};
    const nutrition = detailed.summary || detailed;

    const foodItems = recipe.items
      .filter((item) => item.ingredient?.type === 'FOOD')
      .map((item) => ({
        name: item.ingredient?.name || '',
        ratio: item.ratioPercent ?? null,
      }))
      .filter((item) => Boolean(item.name));

    const supplementItems = recipe.items
      .filter((item) => item.ingredient?.type === 'SUPPLEMENT')
      .map((item) => {
        const target =
          item.nutrientTargetKey && item.nutrientTargetValue != null
            ? `每kg食材添加${item.nutrientTargetValue}${item.nutrientTargetKey}`
            : '';
        return { name: item.ingredient?.name || '', targetText: target };
      })
      .filter((item) => Boolean(item.name));

    return this.recipeCopywritingService.generate({
      recipeName: recipe.name,
      nutritionStandard: recipe.nutritionStandard,
      lifeStageLabels: ((recipe.applicableLifeStages as string[]) || [])
        .map((stage) => RECIPE_LIFE_STAGE_LABELS[stage] || stage)
        .filter(Boolean),
      energyDensityKcalPerKg: recipe.energyDensityKcalPerKg ?? null,
      moisturePercent: nutrition?.moisture_pct ?? null,
      fatPercentDm: nutrition?.fat_dm_pct ?? null,
      proteinPercentDm: nutrition?.protein_dm_pct ?? null,
      foodItems,
      supplementItems,
      currentDescription: recipe.description ?? null,
      allowedTags: vocabularyTags.map((tag) => tag.name),
    });
  }

  /** AI 文案生成是否可用（后台据此决定按钮是否置灰） */
  async isRecipeCopywritingAvailable(): Promise<boolean> {
    return (await this.recipeCopywritingService?.isAvailable()) ?? false;
  }

  /** AI 命名是否可用（后台据此决定按钮是否置灰） */
  async isRecipeNamingAvailable(): Promise<boolean> {
    return (await this.recipeNamingService?.isAvailable()) ?? false;
  }

  /**
   * 给某个系列生成名字候选（只生成，不落库）。
   *
   * 取该系列**最近更新的一份配方**作为事实来源：同一个系列的各生命阶段
   * 主料与工艺相同，用哪一版读出来的价值点都一样。
   */
  async generateSeriesNameCandidates(
    seriesId: string,
    options?: { excludeNames?: string[] },
  ): Promise<RecipeNamingResult> {
    if (!this.recipeNamingService) {
      throw new BadRequestException('AI 命名服务不可用');
    }

    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
      include: {
        recipes: {
          include: {
            items: {
              include: { ingredient: true },
              orderBy: { sortOrder: 'asc' },
            },
          },
          orderBy: { updatedAt: 'desc' },
        },
      },
    });
    if (!series) {
      throw new NotFoundException('系列不存在');
    }
    /**
     * 一个系列有多个生命阶段时，用哪一份起名？
     *
     * 菜的身份（主蛋白、主碳水）各阶段相同，只有配比不同，所以取哪份名字都差不多；
     * 但**配比不同会推出不同的价值点**（幼犬版蛋白更高）。
     * 因此固定用「普通成年犬」这一版当基准——它是这套配方最有代表性的一份；
     * 没有这一版时退到已发布版本，再退到最近更新的一份。
     */
    const pickCanonicalRecipe = (list: typeof series.recipes) => {
      const adult = list.find(
        (item) => item.seriesLifeStage === 'HIGH_ACTIVITY_ADULT',
      );
      if (adult) return adult;
      const published = list.find((item) => item.status === 'PUBLIC');
      return published ?? list[0];
    };

    const recipe = pickCanonicalRecipe(series.recipes);

    const isOrderMode = series.designMode === 'ORDER';
    let existingNames: string[] = [];
    if (isOrderMode) {
      if (this.recipeDesignerService?.resolveOrderAvoidDuplicateNames) {
        existingNames =
          await this.recipeDesignerService.resolveOrderAvoidDuplicateNames(
            seriesId,
          );
      } else {
        const dogId = series.customerDogId || series.referenceDogId || null;
        const orConditions: Array<{ orderId?: string; dogId?: string }> = [];
        if (series.orderId) orConditions.push({ orderId: series.orderId });
        if (dogId) orConditions.push({ dogId });
        if (orConditions.length > 0) {
          const siblingSlots = await this.prisma.orderRecipeDesign.findMany({
            where: {
              OR: orConditions,
              seriesId: { not: seriesId },
              status: { not: 'REMOVED' },
            },
            orderBy: { updatedAt: 'desc' },
            take: 40,
            select: {
              series: { select: { name: true } },
              designDraft: { select: { name: true } },
              recipe: { select: { name: true } },
            },
          });
          existingNames = Array.from(
            new Set(
              siblingSlots
                .flatMap((slot) => [
                  slot.recipe?.name,
                  slot.designDraft?.name,
                  slot.series?.name,
                ])
                .map((n) => String(n ?? '').trim())
                .filter(
                  (n) =>
                    Boolean(n) && !/^未命名/.test(n) && !/定制\s*[·・]/.test(n),
                ),
            ),
          );
        }
      }
    } else {
      // 在架产品线的名字：既要让模型避重，也要在服务端兜一次
      const existing = await this.prisma.recipeSeries.findMany({
        where: {
          deletedAt: null,
          customerDogId: null,
          businessStatus: { not: 'PRIVATE_CUSTOM' },
          NOT: { id: seriesId },
        },
        select: { name: true },
        orderBy: { updatedAt: 'desc' },
        take: 200,
      });
      existingNames = [
        ...new Set(existing.map((item) => item.name).filter(Boolean)),
      ];
    }

    const excludeNames = Array.isArray(options?.excludeNames)
      ? options.excludeNames
          .map((item) => String(item ?? '').trim())
          .filter(Boolean)
          .slice(0, 20)
      : [];
    /**
     * 2026-11-08：名字先进发布草稿。AI 起名要避重的是「管理员当前打算用的名字」，
     * 不是线上还没发布的旧名，否则会一直推荐同一个旧名字。
     */
    const draftName = series.releaseDraft
      ? parseSeriesReleaseDraft(series.releaseDraft).name
      : null;
    const effectiveSeriesName = String(draftName || series.name || '').trim();

    if (isOrderMode || !recipe) {
      /**
       * 订单定制优先以最新活跃草稿为事实来源（确保改完配方立刻点「AI 换名」
       * 或售后改稿时读到的是最新原料与低脂评估，而不是旧版已入仓食谱）；
       * 产品线在入仓前同样回退读取草稿。
       */
      const draftFacts =
        await this.recipeDesignerService?.resolveDesignDraftNamingFacts(
          seriesId,
        );
      if (draftFacts) {
        return this.recipeNamingService.generate({
          existingNames,
          excludeNames,
          ...draftFacts,
          currentName: effectiveSeriesName,
          designMode: isOrderMode ? 'ORDER' : 'CATALOG',
        });
      }
      if (!recipe) {
        throw new BadRequestException('这个系列还没有配方，先设计再起名');
      }
    }

    const detailed = (recipe.nutritionDetailedData as any) || {};
    const nutrition = detailed.summary || detailed;

    const foodItems = recipe.items
      .filter((item) => item.ingredient?.type === 'FOOD')
      .map((item) => ({
        name: item.ingredient?.name || '',
        ratio: item.ratioPercent ?? null,
      }))
      .filter((item) => Boolean(item.name));

    return this.recipeNamingService.generate({
      existingNames,
      excludeNames,
      foodItems,
      energyDensityKcalPerKg: recipe.energyDensityKcalPerKg ?? null,
      moisturePercent: nutrition?.moisture_pct ?? null,
      fatPercentDm: nutrition?.fat_dm_pct ?? null,
      proteinPercentDm: nutrition?.protein_dm_pct ?? null,
      lifeStageLabels: ((recipe.applicableLifeStages as string[]) || [])
        .map((stage) => RECIPE_LIFE_STAGE_LABELS[stage] || stage)
        .filter(Boolean),
      currentName: effectiveSeriesName,
      designMode: isOrderMode ? 'ORDER' : 'CATALOG',
    });
  }

  async updateRecipe(
    id: string,
    dto: Record<string, any>,
  ): Promise<RecipeDetailResponseDto> {
    // Get existing recipe with items
    const existing = await this.prisma.recipe.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            supplementAlternatives: {
              orderBy: {
                sortOrder: 'asc',
              },
            },
          },
          orderBy: {
            sortOrder: 'asc',
          },
        },
      },
    });

    if (!existing) {
      throw new NotFoundException(`Recipe not found: ${id}`);
    }

    const targetHealthTags = dto.targetHealthTags ?? undefined;

    // 公开 / 私密定制不能混在同一个系列里。
    // ⚠️ 必须在**写入前**拦截，否则会出现"版本状态已改、系列状态没跟上"的半成品数据。
    if (existing.seriesId && dto.status && dto.status !== existing.status) {
      await this.assertSeriesPublishTypeConsistent(
        existing.seriesId,
        dto.status as RecipeStatus,
      );
    }

    // W4-B：设为「私密定制」时必须记清"给哪个客户、哪只狗"。
    // 业务要求：客户定制食谱必须能追溯到客户与狗狗（生产实测 45 条历史数据没记，
    // 导致客户自己打不开自己的食谱）——从今往后强制填写。
    // 存量不做回溯补录，因此只在**状态改为私密定制**时校验。
    if (
      dto.status === RecipeStatus.PRIVATE_CUSTOM &&
      dto.status !== existing.status
    ) {
      const ownerId = (dto.customerOwnerId as string | undefined)?.trim();
      const dogId = (dto.customerDogId as string | undefined)?.trim();
      if (!ownerId || !dogId) {
        throw new BadRequestException(
          '设为「私密定制」时必须选择客户和狗狗 —— 否则将来无法追溯这条食谱是给谁做的。',
        );
      }
    }

    // 合规校验：「低脂」必须满足法规数值门槛（在写入前拦截，避免产生半成品状态）
    await this.assertLowFatClaimThreshold(
      targetHealthTags,
      (dto as any).nutritionDetailedData ?? existing.nutritionDetailedData,
    );

    this.assertDesignerManagedFieldsUnchanged(existing, dto);

    await this.validateSupplementAlternativeItems(dto.items);
    const resolvedItems = await this.resolveRecipeItemNutritionFoodIds(
      dto.items,
    );

    // Check if recipe items have changed (ingredient name, ratio, or usage amount)
    const itemsChanged = resolvedItems
      ? this.haveRecipeItemsChanged(existing.items, resolvedItems)
      : false;

    // Only create new version if ingredients changed
    const shouldCreateNewVersion = itemsChanged;
    const newVersion = shouldCreateNewVersion
      ? existing.version + 1
      : existing.version;

    // Always delete old items if new items are provided (to handle updates like reordering)
    if (resolvedItems) {
      await this.prisma.recipeItem.deleteMany({
        where: { recipeId: existing.recipeId, recipeVersion: existing.version },
      });
    }

    // Update recipe (creates new version only if ingredients changed)
    const recipe = await this.prisma.recipe.update({
      where: { id },
      data: {
        version: newVersion,
        // 名称一致性：属于系列的食谱，名字由系列名统一管理（见 renameSeries 同步逻辑），
        // 这里忽略传入的 name。否则编辑页会把"只读"的版本名反写回来，
        // 造成系列名被静默回滚（生产实测已在 2026-09-30 21:59 触发过一次）。
        // 不属于系列的独立食谱（历史遗留）保持可改名。
        ...(existing.seriesId ? {} : { name: dto.name as string | undefined }),
        status: dto.status ?? existing.status,
        // W4-B：写「私密定制」时一并记下客户与狗，并标记为客户定制
        ...(dto.status === RecipeStatus.PRIVATE_CUSTOM && dto.customerOwnerId
          ? {
              isCustomRecipe: true,
              customerOwnerId: dto.customerOwnerId as string,
              customerDogId: dto.customerDogId as string,
            }
          : {}),
        energyDensityKcalPerKg:
          dto.energyDensityKcalPerKg ?? existing.energyDensityKcalPerKg,
        productionLossRate:
          dto.productionLossRate ?? existing.productionLossRate,
        batchLaborHours: dto.batchLaborHours ?? existing.batchLaborHours,
        coverImageUrl: dto.coverImageUrl,
        coverTitle: dto.coverTitle,
        detailImages: dto.detailImages,
        videoUrl: dto.videoUrl,
        description: dto.description,
        sellingPoint: dto.sellingPoint,
        designSource: dto.designSource,
        nutritionStandard: dto.nutritionStandard,
        nutritionDetailedData: undefined,
        applicableLifeStages: dto.applicableLifeStages ?? undefined,
        productionSteps: dto.productionSteps,
        items: resolvedItems
          ? {
              create: resolvedItems.map((item: any, index: number) =>
                this.buildRecipeItemCreateData(item, index),
              ),
            }
          : undefined,
      },
      include: {
        items: true,
      },
    });

    // ⚠️ 这里**故意不再**把 dto.name 反写回系列名。
    //
    // 旧实现是"改食谱名时顺手把系列名也改了"，方向与设计器改名相反，
    // 而编辑页里那个名称框对系列食谱是只读的、值又是（可能过时的）版本名，
    // 于是每次保存都会把系列名静默改回旧名 —— 与 renameSeries 形成双向死循环。
    //
    // 现在：系列名是唯一权威，只能通过设计器的 renameSeries 修改，
    // 并会同步到该系列下所有正式食谱版本。
    // 不属于系列的独立食谱改名不受影响（走上面的 name 字段）。

    // 系列状态是权威值，只在显式状态变更时设定：
    //   设为公开 / 私密定制 → 直接设定系列状态
    //   改回草稿           → 重算（若无公开版本则系列回草稿；私密定制系列不动）
    if (existing.seriesId && dto.status && dto.status !== existing.status) {
      if (dto.status === RecipeStatus.PRIVATE_CUSTOM) {
        await this.setSeriesBusinessStatus(
          existing.seriesId,
          RecipeSeriesBusinessStatus.PRIVATE_CUSTOM,
        );
      } else if (dto.status === RecipeStatus.PUBLIC) {
        await this.setSeriesBusinessStatus(
          existing.seriesId,
          RecipeSeriesBusinessStatus.PUBLIC,
        );
      } else {
        await this.recomputeSeriesBusinessStatus(existing.seriesId);
      }
    }

    // Update health tag assignments if provided
    if (targetHealthTags !== undefined) {
      // Delete old assignments
      await this.prisma.recipeHealthTagAssignment.deleteMany({
        where: { recipeId: recipe.id },
      });

      // Create new assignments
      if (targetHealthTags.length > 0) {
        await this.prisma.recipeHealthTagAssignment.createMany({
          data: targetHealthTags.map((healthTagId: string) => ({
            recipeId: recipe.id,
            healthTagId,
          })),
          skipDuplicates: true,
        });
      }
    }

    // Fetch the recipe with health tag assignments
    const recipeWithTags = await this.prisma.recipe.findUnique({
      where: { id: recipe.id },
      include: this.recipeDetailInclude,
    });

    return await this.mapToDetailDto(recipeWithTags!);
  }

  /**
   * Delete recipe (any status, will unpublish if PUBLIC)
   */
  async deleteRecipe(id: string): Promise<void> {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id },
    });

    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${id}`);
    }

    // If recipe is PUBLIC, unpublish it first
    if (recipe.status === RecipeStatus.PUBLIC) {
      await this.prisma.recipe.update({
        where: { id },
        data: { status: RecipeStatus.DRAFT },
      });
    }

    await this.prisma.recipe.delete({
      where: { id },
    });

    await this.recomputeSeriesBusinessStatus(recipe.seriesId);
  }

  /**
   * Publish recipe (DRAFT -> PUBLIC)
   */
  /**
   * 发布前的成本闸（2026-11-07）。
   *
   * 只拦 FOOD：补剂与包材不在本次口径改造范围。
   * 没有成本 = 没有采购商品或没填价，去原料库补一条商品即可。
   */
  private async assertItemsHaveCost(
    items: Array<{ ingredientId: string }>,
  ): Promise<void> {
    if (!items || items.length === 0) {
      return;
    }

    const ingredientIds = Array.from(
      new Set(items.map((item) => item.ingredientId).filter(Boolean)),
    );
    if (ingredientIds.length === 0) {
      return;
    }

    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: { in: ingredientIds }, type: 'FOOD' },
      select: {
        name: true,
        currentPricePerPurchaseUnit: true,
        purchaseToBaseRatio: true,
      },
    });

    const missing = ingredients.filter((ingredient) => {
      const price = Number(ingredient.currentPricePerPurchaseUnit ?? 0);
      const ratio = Number(ingredient.purchaseToBaseRatio ?? 0);
      return !(price > 0) || !(ratio > 0);
    });

    if (missing.length === 0) {
      return;
    }

    const names = missing.slice(0, 3).map((ingredient) => ingredient.name);
    throw new BadRequestException(
      `这些食材还没有成本，不能发布：${names.join('、')}` +
        (missing.length > 3 ? ` 等 ${missing.length} 种` : '') +
        '。请先去原料库给它们补一条采购商品',
    );
  }

  async publishRecipe(id: string): Promise<RecipeDetailResponseDto> {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id },
      include: {
        items: true,
        healthTagAssignments: {
          include: {
            healthTag: true,
          },
        },
      },
    });

    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${id}`);
    }

    if (recipe.status !== RecipeStatus.DRAFT) {
      throw new BadRequestException(
        `Can only publish DRAFT recipes. Current status: ${recipe.status}`,
      );
    }

    // 公开 / 私密定制不能混在同一个系列里（要转换请走复制重发）
    await this.assertSeriesPublishTypeConsistent(
      recipe.seriesId,
      RecipeStatus.PUBLIC,
    );

    // 0 成本食材拦住发布（2026-11-07 成本口径归位）：
    // 这类食材在有成本的食谱里等于白送，售价会被算低，且不报错。
    await this.assertItemsHaveCost(recipe.items);

    // 合规校验：「低脂」声称必须在发布前满足法规数值门槛
    await this.assertLowFatClaimThreshold(
      recipe.healthTagAssignments.map((assignment) => assignment.healthTagId),
      recipe.nutritionDetailedData,
    );

    const publishData: Prisma.RecipeUpdateInput = {
      status: RecipeStatus.PUBLIC,
      ...(recipe.seriesLifeStage
        ? { applicableLifeStages: [recipe.seriesLifeStage] }
        : {}),
    };

    const updated = await this.prisma.recipe.update({
      where: { id },
      data: publishData,
      include: this.recipeDetailInclude,
    });

    // 「发布」是显式动作 → 系列状态直接设为公开
    const businessStatus = await this.setSeriesBusinessStatus(
      updated.seriesId,
      RecipeSeriesBusinessStatus.PUBLIC,
    );

    return await this.mapToDetailDto(
      this.withSyncedSeriesBusinessStatus(updated, businessStatus),
    );
  }

  /**
   * Unpublish recipe (PUBLIC -> DRAFT)
   */
  async unpublishRecipe(id: string): Promise<RecipeDetailResponseDto> {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id },
      include: {
        items: true,
        healthTagAssignments: {
          include: {
            healthTag: true,
          },
        },
      },
    });

    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${id}`);
    }

    if (recipe.status !== RecipeStatus.PUBLIC) {
      throw new BadRequestException(
        `Can only unpublish PUBLIC recipes. Current status: ${recipe.status}`,
      );
    }

    const updated = await this.prisma.recipe.update({
      where: { id },
      data: { status: RecipeStatus.DRAFT },
      include: this.recipeDetailInclude,
    });

    // 「下架」后重算：还有公开版本就保持公开，没有就回草稿（私密定制系列不动）
    const businessStatus = await this.recomputeSeriesBusinessStatus(
      updated.seriesId,
    );

    return await this.mapToDetailDto(
      this.withSyncedSeriesBusinessStatus(updated, businessStatus),
    );
  }

  /**
   * Duplicate recipe (create new recipe with new ID)
   */
  async duplicateRecipe(id: string): Promise<RecipeDetailResponseDto> {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id },
      include: this.recipeDetailInclude,
    });

    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${id}`);
    }

    // Create new recipe with same data but new ID
    const newRecipeId = crypto.randomUUID();
    const newVersion = 1;

    const duplicated = await this.prisma.recipe.create({
      data: {
        recipeId: newRecipeId,
        version: newVersion,
        name: `${recipe.name} (副本)`,
        status: RecipeStatus.DRAFT,
        energyDensityKcalPerKg: recipe.energyDensityKcalPerKg,
        productionLossRate: recipe.productionLossRate,
        batchLaborHours: recipe.batchLaborHours,
        coverImageUrl: recipe.coverImageUrl,
        coverTitle: recipe.coverTitle,
        detailImages: recipe.detailImages as Prisma.InputJsonValue,
        videoUrl: recipe.videoUrl,
        description: recipe.description,
        sellingPoint: recipe.sellingPoint,
        designSource: recipe.designSource,
        nutritionStandard: recipe.nutritionStandard,
        nutritionDetailedData:
          recipe.nutritionDetailedData as Prisma.InputJsonValue,
        applicableLifeStages:
          recipe.applicableLifeStages as Prisma.InputJsonValue,
        productionSteps: recipe.productionSteps,
        items: {
          create: recipe.items.map((item: any) => ({
            ...this.buildRecipeItemCreateData(item, item.sortOrder),
            sortOrder: item.sortOrder,
          })),
        },
      },
      include: {
        items: true,
      },
    });

    // Duplicate health tag assignments
    if (recipe.healthTagAssignments && recipe.healthTagAssignments.length > 0) {
      await this.prisma.recipeHealthTagAssignment.createMany({
        data: recipe.healthTagAssignments.map((assignment: any) => ({
          recipeId: duplicated.id,
          healthTagId: assignment.healthTagId,
        })),
        skipDuplicates: true,
      });
    }

    // Fetch with health tag assignments
    const duplicatedWithTags = await this.prisma.recipe.findUnique({
      where: { id: duplicated.id },
      include: this.recipeDetailInclude,
    });

    return await this.mapToDetailDto(duplicatedWithTags!);
  }

  async getIngredientPreparationMethodHistory(
    ingredientId: string,
    limit?: number,
    nutritionFoodId?: string,
  ): Promise<IngredientPreparationMethodHistoryDto[]> {
    const entries: IngredientPreparationHistoryEntry[] =
      (nutritionFoodId
        ? await (
            this.ingredientPreparationHistoryService as any
          )?.getProfileHistory?.(ingredientId, nutritionFoodId, limit)
        : await this.ingredientPreparationHistoryService?.getHistory(
            ingredientId,
            limit,
          )) ?? [];

    return entries.map((entry) => ({
      text: entry.text,
      usageCount: entry.usageCount,
      lastUsedAt: entry.lastUsedAt.toISOString(),
    }));
  }

  /**
   * Get recipe version history
   */
  async getRecipeVersions(
    recipeId: string,
  ): Promise<RecipeSummaryResponseDto[]> {
    const recipes = await this.prisma.recipe.findMany({
      where: { recipeId },
      orderBy: { version: 'desc' },
    });

    return recipes.map((recipe: any) => this.mapToSummaryDto(recipe));
  }

  /**
   * Get recipe sales statistics
   */
  async getRecipeSalesStats(id: string): Promise<{
    salesCount: number;
    diyGenCount: number;
    likeCount: number;
    favoriteCount: number;
  }> {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id },
    });

    if (!recipe) {
      throw new NotFoundException(`Recipe not found: ${id}`);
    }

    return {
      salesCount: recipe.salesCount,
      diyGenCount: recipe.diyGenCount,
      likeCount: recipe.likeCount,
      favoriteCount: recipe.favoriteCount,
    };
  }

  /**
   * Map Recipe entity to Summary DTO
   */
  private mapToSummaryDto(recipe: any): RecipeSummaryResponseDto {
    const seriesBusinessStatus = recipe.series?.businessStatus ?? undefined;

    return {
      id: recipe.id,
      recipeId: recipe.recipeId,
      seriesId: recipe.seriesId || undefined,
      seriesName: recipe.series?.name || undefined,
      seriesBusinessStatus,
      seriesBusinessStatusLabel: seriesBusinessStatus
        ? (RECIPE_SERIES_BUSINESS_STATUS_LABELS[seriesBusinessStatus] ??
          seriesBusinessStatus)
        : undefined,
      seriesLifeStage: recipe.seriesLifeStage || undefined,
      seriesLifeStageLabel: recipe.seriesLifeStage
        ? SERIES_LIFE_STAGE_LABELS[
            recipe.seriesLifeStage as keyof typeof SERIES_LIFE_STAGE_LABELS
          ] || recipe.seriesLifeStage
        : undefined,
      name: recipe.name,
      version: recipe.version,
      status: recipe.status as RecipeStatus,
      coverImageUrl: normalizeImageUrlProtocol(recipe.coverImageUrl),
      coverTitle: recipe.coverTitle || undefined,
      energyDensityKcalPerKg: recipe.energyDensityKcalPerKg,
      applicableLifeStages: (recipe.applicableLifeStages as LifeStage[]) || [],
      targetHealthTags:
        recipe.healthTagAssignments?.map((a: any) => a.healthTagId) || [],
      salesCount: recipe.salesCount,
      diyGenCount: recipe.diyGenCount,
      likeCount: recipe.likeCount,
      favoriteCount: recipe.favoriteCount,
      createdAt: recipe.createdAt.toISOString(),
      updatedAt: recipe.updatedAt.toISOString(),
    };
  }

  private mapToVersionSummaryDto(recipe: any): RecipeVersionSummaryDto {
    return {
      id: recipe.id,
      recipeId: recipe.recipeId,
      name: recipe.name,
      version: recipe.version,
      status: recipe.status as RecipeStatus,
      createdAt: recipe.createdAt.toISOString(),
      updatedAt: recipe.updatedAt.toISOString(),
    };
  }

  /**
   * Map Recipe entity to Detail DTO
   */
  private async mapToDetailDto(recipe: any): Promise<RecipeDetailResponseDto> {
    const methodMap = await this.loadPreparationMethodNameMap(
      (recipe.items || []).map((item: any) => item.preparationMethod),
    );
    // 类型安全地读取两个客户归属字段（mapToDetailDto 的形参是 any）
    const customerRefs = recipe as {
      customerOwnerId?: string | null;
      customerDogId?: string | null;
    };

    const seriesRecipes = recipe.seriesId
      ? await this.prisma.recipe.findMany({
          where: { seriesId: recipe.seriesId },
          include: this.recipeListInclude,
          orderBy: { createdAt: 'desc' },
        })
      : undefined;

    return {
      ...this.mapToSummaryDto(recipe),
      seriesStages: seriesRecipes
        ? this.buildRecipeSeriesStageSummaries(seriesRecipes)
        : undefined,
      detailImages: (recipe.detailImages as string[]) || undefined,
      videoUrl: recipe.videoUrl || undefined,
      description: recipe.description || undefined,
      sellingPoint: recipe.sellingPoint || undefined,
      designSource: recipe.designSource || undefined,
      // W4-B：编辑页需要回填"客户 + 狗狗"
      customerOwnerId: customerRefs.customerOwnerId || undefined,
      customerDogId: customerRefs.customerDogId || undefined,
      nutritionStandard: recipe.nutritionStandard as NutritionStandard,
      nutritionDetailedData: recipe.nutritionDetailedData || undefined,
      productionSteps: recipe.productionSteps || undefined,
      /**
       * 结构化制作步骤（2026-10-24）：新设计器写的是 productionStepsJson，
       * 老字段 productionSteps 故意不动；顾客制作单要按新结构渲染，
       * 否则新食谱的"制作步骤"会是空的。
       */
      productionStepsList: readProductionSteps(recipe.productionStepsJson),
      productionLossRate: recipe.productionLossRate,
      batchLaborHours: recipe.batchLaborHours || undefined,
      items:
        recipe.items?.map((item: any) => ({
          id: item.id,
          ingredientId: item.ingredientId,
          ingredientName: item.ingredient?.name,
          ingredientType: item.ingredient?.type,
          nutritionFoodId: item.nutritionFoodId || undefined,
          nutritionState: item.nutritionFood?.preparationState || undefined,
          nutritionStateLabel: this.resolveNutritionStateLabel(
            item.nutritionFood,
          ),
          nutritionFood: this.mapNutritionFoodRef(item.nutritionFood),
          ingredient: item.ingredient
            ? {
                id: item.ingredient.id,
                name: item.ingredient.name,
                type: item.ingredient.type,
                properties: item.ingredient.properties,
              }
            : undefined,
          preparationMethod:
            resolvePreparationMethodText(item.preparationMethod, methodMap, {
              preserveUnresolvedLegacy: true,
            }) || undefined,
          exampleWeight: item.exampleWeight || undefined,
          ratioPercent: item.ratioPercent || undefined,
          nutrientTargetKey: item.nutrientTargetKey || undefined,
          nutrientTargetValue: item.nutrientTargetValue || undefined,
          supplementTargets: item.supplementTargets || undefined,
          supplementAlternativeIngredientIds:
            item.supplementAlternatives?.map(
              (alternative: any) => alternative.alternativeIngredientId,
            ) || undefined,
          supplementAlternatives:
            item.supplementAlternatives?.map((alternative: any) => ({
              ingredientId: alternative.alternativeIngredientId,
              ingredientName: alternative.alternativeIngredient?.name,
            })) || undefined,
        })) || [],
    };
  }
}
