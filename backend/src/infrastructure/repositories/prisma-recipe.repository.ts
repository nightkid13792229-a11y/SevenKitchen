import { Injectable } from '@nestjs/common';
import {
  Prisma,
  RecipeSeriesBusinessStatus,
  RecipeSeriesStatus,
  RecipeStatus,
} from '@prisma/client';
import type {
  RecipeRepository,
  Recipe,
  RecipeItem,
  FindRecipesOptions,
  FilterOptions,
  IngredientGroup,
} from '../../domain/recipe/recipe.repository';
import { getRecipeLifeStageLabel } from '../../domain/recipe/enums';
import { PrismaService } from '../prisma.service';
import { pickCoverBadgeNames } from '../../domain/recipe-designer/cover-badge-policy';

const DEFAULT_SHOWCASE_LIFE_STAGE_PRIORITY: Record<string, number> = {
  HIGH_ACTIVITY_ADULT: 0,
  ADULT: 0,
  LOW_ACTIVITY_ADULT_OR_SENIOR: 1,
  SENIOR: 1,
  REPRODUCTION: 2,
  PREGNANCY: 2,
  LACTATION: 2,
  PUPPY_14_WEEKS_PLUS: 3,
  PUPPY: 3,
  PUPPY_UNDER_14_WEEKS: 4,
};

// Type for Recipe with items included
type RecipeWithItems = Prisma.RecipeGetPayload<{
  include: {
    items: {
      include: {
        ingredient: true;
        nutritionFood: true;
        supplementAlternatives: {
          include: {
            alternativeIngredient: true;
          };
          orderBy: {
            sortOrder: 'asc';
          };
        };
      };
      orderBy: {
        sortOrder: 'asc'; // 按照 sortOrder 升序排列
      };
    };
    healthTagAssignments: {
      include: {
        healthTag: true;
      };
    };
  };
}>;

@Injectable()
export class PrismaRecipeRepository implements RecipeRepository {
  constructor(private readonly prisma: PrismaService) {}

  private buildPublicRecipeWhere(
    extra: Prisma.RecipeWhereInput = {},
  ): Prisma.RecipeWhereInput {
    const extraAnd = Array.isArray(extra.AND)
      ? extra.AND
      : extra.AND
        ? [extra.AND]
        : [];

    return {
      ...extra,
      status: RecipeStatus.PUBLIC,
      // 定制食谱（isCustomRecipe）永远不进公开列表：它是按某一只狗的病情做的，
      // 只应属于那只狗的主人。正常路径已把它写成 PRIVATE_CUSTOM，
      // 这里再加一道，避免以后有人改回 PUBLIC 就泄露出去。
      isCustomRecipe: false,
      AND: [...extraAnd, this.buildPublicSeriesVisibilityWhere()],
    };
  }

  private buildPublicSeriesVisibilityWhere(): Prisma.RecipeWhereInput {
    return {
      OR: [
        { seriesId: null },
        {
          series: {
            is: {
              businessStatus: RecipeSeriesBusinessStatus.PUBLIC,
              status: RecipeSeriesStatus.ACTIVE,
              deletedAt: null,
            },
          },
        },
      ],
    };
  }


  /**
   * 取该食谱**已公开的最新版本**。
   *
   * 用于对外售卖的商品（试吃装）：草稿修订版不能拿去展示或算成本 ——
   * 菜名还带着修订字样，配方也可能没定稿。
   */
  async findLatestPublicById(id: string): Promise<Recipe | null> {
    const latest = await this.prisma.recipe.findFirst({
      where: { recipeId: id, status: RecipeStatus.PUBLIC },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    if (!latest) return null;
    return this.findByIdAndVersion(id, latest.version);
  }

  async findById(id: string): Promise<Recipe | null> {
    // Find latest version for the given recipe ID
    const record = await this.prisma.recipe.findFirst({
      where: { recipeId: id },
      orderBy: { version: 'desc' },
      include: {
        items: {
          include: {
            ingredient: true,
            nutritionFood: true,
            supplementAlternatives: {
              include: {
                alternativeIngredient: true,
              },
              orderBy: {
                sortOrder: 'asc',
              },
            },
          },
          orderBy: {
            sortOrder: 'asc', // 按照 sortOrder 升序排列
          },
        },
        healthTagAssignments: {
          include: {
            healthTag: true,
          },
        },
        // 详情页也需要系列角标（角标已上移到系列层级）
        series: {
          include: {
            coverBadges: {
              include: { healthTag: true },
              orderBy: { sortOrder: 'asc' },
            },
          },
        },
      },
    });
    return record ? this.mapToDomain(record) : null;
  }

  async findByIdAndVersion(
    id: string,
    version: number,
  ): Promise<Recipe | null> {
    const record = await this.prisma.recipe.findUnique({
      where: {
        recipeId_version: {
          recipeId: id,
          version,
        },
      },
      include: {
        items: {
          include: {
            ingredient: true,
            nutritionFood: true,
            supplementAlternatives: {
              include: {
                alternativeIngredient: true,
              },
              orderBy: {
                sortOrder: 'asc',
              },
            },
          },
        },
        healthTagAssignments: {
          include: {
            healthTag: true,
          },
        },
      },
    });
    return record ? this.mapToDomain(record) : null;
  }

  async findPublicRecipes(options?: FindRecipesOptions): Promise<Recipe[]> {
    // Build where clause
    const where = this.buildPublicRecipeWhere();

    // Filter by health tags (any match) - using relationship table
    if (options?.healthTags && options.healthTags.length > 0) {
      where.healthTagAssignments = {
        some: {
          healthTagId: {
            in: options.healthTags,
          },
        },
      };
    }

    // Get all recipes matching the basic criteria
    const allRecipes = await this.prisma.recipe.findMany({
      where,
      include: {
        items: {
          include: {
            ingredient: {
              include: {
                tags: true,
              },
            },
            nutritionFood: true,
            supplementAlternatives: {
              include: {
                alternativeIngredient: true,
              },
              orderBy: {
                sortOrder: 'asc',
              },
            },
          },
        },
        healthTagAssignments: {
          include: {
            healthTag: true,
          },
        },
        series: {
          select: {
            createdAt: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    // Filter by life stages (any match) - in-memory filtering for JSON field
    let filteredRecipes = allRecipes;
    if (options?.lifeStages && options.lifeStages.length > 0) {
      filteredRecipes = allRecipes.filter((recipe) => {
        const stages = (recipe.applicableLifeStages as string[]) || [];
        // Check if recipe has ANY of the selected life stages
        return options.lifeStages!.some((selectedStage) =>
          stages.includes(selectedStage),
        );
      });
    }

    // Filter out recipes that contain excluded ingredient tags
    if (options?.excludeTags && options.excludeTags.length > 0) {
      filteredRecipes = filteredRecipes.filter((recipe) => {
        // Get all ingredient tag IDs for this recipe
        const recipeTagIds = new Set<string>();
        recipe.items?.forEach((item) => {
          item.ingredient?.tags?.forEach((tagAssignment) => {
            recipeTagIds.add(tagAssignment.tagId);
          });
        });

        // Check if any excluded tag is present
        return !options.excludeTags!.some((excludeTag) =>
          recipeTagIds.has(excludeTag),
        );
      });
    }

    // Filter out recipes that contain excluded ingredients
    if (options?.excludeIngredients && options.excludeIngredients.length > 0) {
      const excludeSet = new Set(options.excludeIngredients);
      filteredRecipes = filteredRecipes.filter((recipe) => {
        return !recipe.items?.some(
          (item) => item.ingredientId && excludeSet.has(item.ingredientId),
        );
      });
    }

    const hasLifeStageFilter = Boolean(options?.lifeStages?.length);
    const seriesAggregates = this.buildPublicSeriesAggregateMap(allRecipes);

    return this.groupPublicRecipeRepresentatives(
      filteredRecipes,
      hasLifeStageFilter,
      seriesAggregates,
    ).map((r) => {
      const aggregate = seriesAggregates.get(r.seriesId || r.recipeId);
      return {
        ...this.mapToDomain(r),
        ...(aggregate
          ? {
              viewCount: aggregate.viewCount,
              favoriteCount: aggregate.favoriteCount,
              diyGenCount: aggregate.diyGenCount,
            }
          : {}),
      };
    });
  }

  async findPublicRecipesPaginated(options?: FindRecipesOptions): Promise<{
    /** coverBadges：系列级封面角标（合规词表词名），随领域对象一并带出 */
    data: Array<Recipe & { coverBadges?: string[] }>;
    total: number;
    page: number;
    pageSize: number;
    hasMore: boolean;
  }> {
    // Build where clause
    const where = this.buildPublicRecipeWhere();

    // Filter by health tags (any match) - using relationship table
    if (options?.healthTags && options.healthTags.length > 0) {
      where.healthTagAssignments = {
        some: {
          healthTagId: {
            in: options.healthTags,
          },
        },
      };
    }

    // Get all recipes matching the basic criteria
    const allRecipes = await this.prisma.recipe.findMany({
      where,
      include: {
        items: {
          include: {
            ingredient: {
              include: {
                tags: true,
              },
            },
            nutritionFood: true,
            supplementAlternatives: {
              include: {
                alternativeIngredient: true,
              },
              orderBy: {
                sortOrder: 'asc',
              },
            },
          },
        },
        healthTagAssignments: {
          include: {
            healthTag: true,
          },
        },
        // 系列级封面角标：角标已上移到系列层级（一次设置全系列生效），
        // 列表卡片需要在这里带出来，否则首页拿不到角标。
        series: {
          include: {
            coverBadges: {
              include: { healthTag: true },
              orderBy: { sortOrder: 'asc' },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    // Filter by life stages (any match) - in-memory filtering for JSON field
    let filteredRecipes = allRecipes;
    if (options?.lifeStages && options.lifeStages.length > 0) {
      filteredRecipes = allRecipes.filter((recipe) => {
        const stages = (recipe.applicableLifeStages as string[]) || [];
        // Check if recipe has ANY of the selected life stages
        return options.lifeStages!.some((selectedStage) =>
          stages.includes(selectedStage),
        );
      });
    }

    // Filter out recipes that contain excluded ingredient tags
    if (options?.excludeTags && options.excludeTags.length > 0) {
      filteredRecipes = filteredRecipes.filter((recipe) => {
        // Get all ingredient tag IDs for this recipe
        const recipeTagIds = new Set<string>();
        recipe.items?.forEach((item) => {
          item.ingredient?.tags?.forEach((tagAssignment) => {
            recipeTagIds.add(tagAssignment.tagId);
          });
        });

        // Check if any excluded tag is present
        return !options.excludeTags!.some((excludeTag) =>
          recipeTagIds.has(excludeTag),
        );
      });
    }

    // Filter out recipes that contain excluded ingredients
    if (options?.excludeIngredients && options.excludeIngredients.length > 0) {
      const excludeSet = new Set(options.excludeIngredients);
      filteredRecipes = filteredRecipes.filter((recipe) => {
        const hasExcluded = recipe.items?.some(
          (item) => item.ingredientId && excludeSet.has(item.ingredientId),
        );
        return !hasExcluded;
      });
    }

    // 主蛋白筛选：节点 → 系列 → 菜。按系列过滤，避免同一道菜的不同阶段版本漏进来。
    if (options?.mainProteinNodeIds && options.mainProteinNodeIds.length > 0) {
      const allowedSeriesIds = await this.resolveMainProteinSeriesIds(
        options.mainProteinNodeIds,
      );
      filteredRecipes = filteredRecipes.filter(
        (recipe) => recipe.seriesId && allowedSeriesIds.has(recipe.seriesId),
      );
    }

    // 需求筛选：同一系列的多个阶段版本先并标签，再按「并且」判断。
    if (options?.needTagIds && options.needTagIds.length > 0) {
      const requiredTagIds = new Set(options.needTagIds);
      const tagsBySeries = new Map<string, Set<string>>();
      for (const recipe of allRecipes) {
        if (!recipe.seriesId) continue;
        const set = tagsBySeries.get(recipe.seriesId) ?? new Set<string>();
        for (const assignment of recipe.healthTagAssignments ?? []) {
          set.add(assignment.healthTagId);
        }
        tagsBySeries.set(recipe.seriesId, set);
      }
      filteredRecipes = filteredRecipes.filter((recipe) => {
        if (!recipe.seriesId) return false;
        const tags = tagsBySeries.get(recipe.seriesId);
        if (!tags) return false;
        for (const tagId of requiredTagIds) {
          if (!tags.has(tagId)) return false;
        }
        return true;
      });
    }

    // 避开：父标签展开到子标签；含任一的系列整道排除（含一点也算）。
    if (options?.avoidTagIds && options.avoidTagIds.length > 0) {
      const tagRows = await this.prisma.ingredientTag.findMany({
        select: { id: true, parentId: true },
      });
      const children = new Map<string, string[]>();
      for (const tag of tagRows) {
        if (!tag.parentId) continue;
        const list = children.get(tag.parentId) ?? [];
        list.push(tag.id);
        children.set(tag.parentId, list);
      }
      const expanded = new Set<string>();
      const stack = [...options.avoidTagIds];
      while (stack.length > 0) {
        const current = stack.pop() as string;
        if (expanded.has(current)) continue;
        expanded.add(current);
        stack.push(...(children.get(current) ?? []));
      }
      const affectedSeries = new Set<string>();
      for (const recipe of allRecipes) {
        if (!recipe.seriesId) continue;
        const hit = (recipe.items ?? []).some((item) =>
          (item.ingredient?.tags ?? []).some((assignment) =>
            expanded.has(assignment.tagId),
          ),
        );
        if (hit) affectedSeries.add(recipe.seriesId);
      }
      filteredRecipes = filteredRecipes.filter(
        (recipe) =>
          !recipe.seriesId || !affectedSeries.has(recipe.seriesId),
      );
    }

    const hasLifeStageFilter = Boolean(options?.lifeStages?.length);
    const seriesAggregates = this.buildPublicSeriesAggregateMap(allRecipes);

    const uniqueRecipes = this.groupPublicRecipeRepresentatives(
      filteredRecipes,
      hasLifeStageFilter,
      seriesAggregates,
    );
    const total = uniqueRecipes.length;

    // Apply pagination
    const page = options?.page || 1;
    const pageSize = options?.pageSize || 10;
    const skip = (page - 1) * pageSize;
    const take = pageSize;

    // Get paginated slice
    const paginatedRecipes = uniqueRecipes.slice(skip, skip + take);
    const hasMore = skip + take < total;

    return {
      // mapToDomain 只输出领域字段、不保留 series，
      // 因此系列级封面角标与全阶段汇总热度（浏览量/收藏数/制作单数）在这里显式带上，
      // 避免新增成犬代表阶段后把老阶段积累的热度清零，也确保首页卡片拿到角标。
      data: paginatedRecipes.map((r) => {
        const aggregate = seriesAggregates.get(r.seriesId || r.recipeId);
        return {
          ...this.mapToDomain(r),
          ...(aggregate
            ? {
                viewCount: aggregate.viewCount,
                favoriteCount: aggregate.favoriteCount,
                diyGenCount: aggregate.diyGenCount,
              }
            : {}),
          coverBadges: pickCoverBadgeNames(
            ((r as any).series?.coverBadges || []).map(
              (badge: any) => badge.healthTag?.name,
            ),
          ),
        };
      }),
      total,
      page,
      pageSize,
      hasMore,
    };
  }

  async getFilterOptions(): Promise<FilterOptions> {
    // Get all public recipes with health tag assignments
    const allRecipes = await this.prisma.recipe.findMany({
      where: this.buildPublicRecipeWhere(),
      select: {
        seriesId: true,
        applicableLifeStages: true,
        healthTagAssignments: {
          select: {
            healthTagId: true,
          },
        },
        items: {
          select: {
            ingredient: {
              select: { tags: { select: { tagId: true } } },
            },
          },
        },
      },
    });

    // Get all health tags
    const allHealthTags = await this.prisma.recipeHealthTag.findMany({
      select: {
        id: true,
        name: true,
        parentId: true,
      },
      orderBy: { sort: 'asc' },
    });

    // Get all ingredient tags
    const allTags = await this.prisma.ingredientTag.findMany({
      select: {
        id: true,
        name: true,
        parentId: true,
      },
      orderBy: { sort: 'asc' },
    });

    // Aggregate life stages
    const lifeStageMap = new Map<string, number>();
    allRecipes.forEach((recipe) => {
      const stages = (recipe.applicableLifeStages as string[]) || [];
      stages.forEach((stage) => {
        lifeStageMap.set(stage, (lifeStageMap.get(stage) || 0) + 1);
      });
    });

    const lifeStages = Array.from(lifeStageMap.entries()).map(
      ([value, count]) => ({
        value,
        label: this.getLifeStageLabel(value),
        count,
      }),
    );

    // Aggregate health tags from relationship table
    const healthTagMap = new Map<string, number>();
    allRecipes.forEach((recipe) => {
      recipe.healthTagAssignments?.forEach((assignment) => {
        healthTagMap.set(
          assignment.healthTagId,
          (healthTagMap.get(assignment.healthTagId) || 0) + 1,
        );
      });
    });

    // 只暴露「可筛选」的标签：
    // 1) 排除分组标签（有子标签的父级，如「原料事实」「营养特性」）——它们是组织维度，不是筛选项
    // 2) 排除关联为 0 的标签——避免顾客端出现"点了没结果"的空筛选项
    const groupTagIds = new Set(
      allHealthTags
        .filter((tag) =>
          allHealthTags.some((child) => child.parentId === tag.id),
        )
        .map((tag) => tag.id),
    );
    const healthTags = allHealthTags
      .filter((tag) => {
        if (groupTagIds.has(tag.id)) return false;
        return (healthTagMap.get(tag.id) || 0) > 0;
      })
      .map((tag) => ({
        value: tag.id,
        label: tag.name,
        count: healthTagMap.get(tag.id) || 0,
      }));

    // Ingredient tags (direct from database)
    const ingredientTags = allTags.map((tag) => ({
      value: tag.id,
      label: tag.name,
      count: 0, // TODO: Count recipes containing this tag
    }));

    // Build ingredient groups by CFCT classification
    const ingredientGroups = await this.buildIngredientGroups();

    /**
     * 主蛋白：按系列计数。
     *
     * 为什么不能复用上面 lifeStages 的算法：那个是按「食谱行」数的，
     * 同一道菜的多个阶段版本会被重复计数（线上曾出现面板 88、列表 27）。
     * 主蛋白挂在系列上，所以这里先去重 seriesId，再按节点数系列。
     */
    const seriesIds = Array.from(
      new Set(
        allRecipes
          .map((recipe) => recipe.seriesId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const mainProteinKind =
      seriesIds.length > 0
        ? await this.prisma.recipeTaxonomyKind.findUnique({
            where: { code: 'MAIN_PROTEIN' },
            select: { id: true },
          })
        : null;
    const mainProteinLinks =
      mainProteinKind && seriesIds.length > 0
        ? await this.prisma.recipeSeriesTaxonomy.findMany({
            where: {
              kindId: mainProteinKind.id,
              seriesId: { in: seriesIds },
            },
            select: {
              seriesId: true,
              node: { select: { id: true, name: true, status: true } },
            },
          })
        : [];

    const mainProteinCounts = new Map<
      string,
      { name: string; count: number }
    >();
    const seenSeries = new Set<string>();
    for (const link of mainProteinLinks) {
      if (!link.node || link.node.status !== 'ACTIVE') continue;
      if (seenSeries.has(link.seriesId)) continue;
      seenSeries.add(link.seriesId);
      const entry = mainProteinCounts.get(link.node.id) ?? {
        name: link.node.name,
        count: 0,
      };
      entry.count += 1;
      mainProteinCounts.set(link.node.id, entry);
    }

    const mainProtein = Array.from(mainProteinCounts.entries())
      .map(([value, entry]) => ({
        value,
        label: this.getMainProteinLabel(entry.name),
        count: entry.count,
      }))
      .filter((option) => option.count > 0)
      .sort(
        (left, right) =>
          right.count - left.count ||
          left.label.localeCompare(right.label),
      );

    /**
     * 需求：低脂 / 易消化 / 单一蛋白，按系列计数。
     *
     * 标签是挂在「食谱行」上的（一个系列有多个阶段版本），这里先把每个系列的
     * 标签并起来，再数「有多少个系列有这个标签」；0 道的不返回。
     * 顺序固定：低脂、易消化、单一蛋白。
     */
    const NEED_TAG_ORDER = ['低脂', '易消化', '单一动物蛋白'] as const;
    const NEED_TAG_LABELS: Record<string, string> = {
      低脂: '低脂',
      易消化: '易消化',
      单一动物蛋白: '单一蛋白',
    };
    const needTagIdByName = new Map(
      allHealthTags
        .filter((tag) => (NEED_TAG_ORDER as readonly string[]).includes(tag.name))
        .map((tag) => [tag.name, tag.id]),
    );
    const needTagsBySeries = new Map<string, Set<string>>();
    for (const recipe of allRecipes) {
      if (!recipe.seriesId) continue;
      const set = needTagsBySeries.get(recipe.seriesId) ?? new Set<string>();
      for (const assignment of recipe.healthTagAssignments ?? []) {
        set.add(assignment.healthTagId);
      }
      needTagsBySeries.set(recipe.seriesId, set);
    }
    const needs = NEED_TAG_ORDER.map((name) => {
      const value = needTagIdByName.get(name);
      if (!value) return null;
      let count = 0;
      for (const tags of needTagsBySeries.values()) {
        if (tags.has(value)) count += 1;
      }
      return { value, label: NEED_TAG_LABELS[name] ?? name, count };
    }).filter(
      (option): option is { value: string; label: string; count: number } =>
        Boolean(option && option.count > 0),
    );

    /**
     * 避开：原料标签按系列计数。
     *
     * 父标签（肉类 / 水产）自动包含子标签；含任一子标签的系列只算一次。
     * 0 道的不返回；「有机」已删除，不再出现。
     */
    const avoidTagsBySeries = new Map<string, Set<string>>();
    for (const recipe of allRecipes) {
      if (!recipe.seriesId) continue;
      const set = avoidTagsBySeries.get(recipe.seriesId) ?? new Set<string>();
      for (const item of recipe.items ?? []) {
        for (const assignment of item.ingredient?.tags ?? []) {
          set.add(assignment.tagId);
        }
      }
      avoidTagsBySeries.set(recipe.seriesId, set);
    }
    const tagChildren = new Map<string, string[]>();
    for (const tag of allTags) {
      if (!tag.parentId) continue;
      const list = tagChildren.get(tag.parentId) ?? [];
      list.push(tag.id);
      tagChildren.set(tag.parentId, list);
    }
    const collectTagIds = (id: string): string[] => {
      const result: string[] = [];
      const stack = [id];
      const seen = new Set<string>();
      while (stack.length > 0) {
        const current = stack.pop() as string;
        if (seen.has(current)) continue;
        seen.add(current);
        result.push(current);
        stack.push(...(tagChildren.get(current) ?? []));
      }
      return result;
    };
    const avoid = allTags
      .map((tag) => {
        const ids = collectTagIds(tag.id);
        let count = 0;
        for (const seriesTags of avoidTagsBySeries.values()) {
          if (ids.some((id) => seriesTags.has(id))) count += 1;
        }
        return {
          value: tag.id,
          label: tag.name,
          count,
          parentId: tag.parentId ?? null,
        };
      })
      .filter((option) => option.count > 0);

    return {
      lifeStages,
      healthTags,
      ingredientTags,
      ingredientGroups,
      mainProtein,
      needs,
      avoid,
      total: allRecipes.length,
    };
  }

  // CFCT分类排序顺序
  private readonly CFCT_ORDER = [
    '谷类及制品',
    '薯类及制品',
    '干豆类及制品',
    '蔬菜类及制品',
    '菌藻类',
    '水果类及制品',
    '坚果种子类',
    '畜肉类及制品',
    '禽肉类及制品',
    '乳类及制品',
    '蛋类及制品',
    '水产类',
    '油脂类',
    '调味品类',
    '其他',
  ];

  private async buildIngredientGroups(): Promise<IngredientGroup[]> {
    // Query all FOOD type ingredients that appear in PUBLIC recipes
    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        type: 'FOOD',
        recipeItems: {
          some: {
            recipe: this.buildPublicRecipeWhere(),
          },
        },
      },
      select: {
        id: true,
        name: true,
        properties: true,
      },
    });

    // Group by cfct_class from properties JSON, then deduplicate by name
    const groupMap = new Map<string, Map<string, string[]>>();
    for (const ing of ingredients) {
      const props = ing.properties as any;
      const cfctClass = props?.cfct_class || '其他';
      if (!groupMap.has(cfctClass)) {
        groupMap.set(cfctClass, new Map());
      }
      const nameMap = groupMap.get(cfctClass)!;
      if (!nameMap.has(ing.name)) {
        nameMap.set(ing.name, []);
      }
      nameMap.get(ing.name)!.push(ing.id);
    }

    // Convert to IngredientGroup[]
    const result: IngredientGroup[] = [];
    for (const [category, nameMap] of groupMap) {
      result.push({
        category,
        ingredients: Array.from(nameMap.entries()).map(([name, ids]) => ({
          ids,
          name,
        })),
      });
    }

    // Sort groups by CFCT order, "其他" always last
    result.sort((a, b) => {
      const idxA = this.CFCT_ORDER.indexOf(a.category);
      const idxB = this.CFCT_ORDER.indexOf(b.category);
      const orderA = idxA === -1 ? this.CFCT_ORDER.length - 1 : idxA;
      const orderB = idxB === -1 ? this.CFCT_ORDER.length - 1 : idxB;
      return orderA - orderB;
    });

    return result;
  }

  // Helper methods for label translation
  private getLifeStageLabel(stage: string): string {
    return getRecipeLifeStageLabel(stage);
  }

  private getHealthTagLabel(tag: string): string {
    const labels: Record<string, string> = {
      HEALTHY: '健康',
      PICKY_EATER: '挑食',
      SENSITIVE_STOMACH: '敏感胃',
      PANCREATITIS_SUPPORT: '胰腺炎友好',
      LOW_FAT: '低脂',
      SKIN_COAT_CARE: '护肤',
    };
    return labels[tag] || tag;
  }

  private isBetterPublicRepresentative(
    candidate: RecipeWithItems,
    existing: RecipeWithItems,
    hasLifeStageFilter: boolean,
  ): boolean {
    if (!hasLifeStageFilter) {
      const candidatePriority =
        this.getDefaultShowcaseLifeStagePriority(candidate);
      const existingPriority =
        this.getDefaultShowcaseLifeStagePriority(existing);
      if (candidatePriority !== existingPriority) {
        return candidatePriority < existingPriority;
      }
    }

    return this.isNewerPublicRepresentative(candidate, existing);
  }

  /**
   * 按系列（无系列则按 recipeId）聚合两项公开橱窗指标：
   *  1) 真实创建时间：取 `series.createdAt` 与该系列所有已公开版本 `createdAt` 中最早者，
   *     既保证新建系列按系列创建时间排最前，也让早期批量迁入系列表的老食谱维持最初诞生顺序，
   *     且后续改版/新增阶段永不漂移；
   *  2) 全阶段热度汇总（viewCount / favoriteCount / diyGenCount）：同一阶段（同 recipeId）
   *     只取最新已公开版本避免跨版本重复累加，再将同一系列不同生命阶段累加，
   *     解决新增普通成犬代表阶段后老阶段历史浏览量被清零的问题。
   */
  private buildPublicSeriesAggregateMap(
    recipes: Array<RecipeWithItems & { series?: { createdAt?: Date | string | null } | null }>,
  ): Map<
    string,
    {
      sortCreatedAtMs: number;
      viewCount: number;
      favoriteCount: number;
      diyGenCount: number;
    }
  > {
    const grouped = new Map<
      string,
      {
        sortCreatedAtMs: number;
        latestByRecipeId: Map<string, RecipeWithItems>;
      }
    >();

    for (const recipe of recipes) {
      const groupKey = recipe.seriesId || recipe.recipeId;
      const recipeCreatedAtMs = this.getRecipeCreatedAtMs(recipe);
      const seriesCreatedAtMs = this.getOptionalDateMs(recipe.series?.createdAt);
      const candidateCreatedAtMs =
        seriesCreatedAtMs !== null
          ? Math.min(recipeCreatedAtMs, seriesCreatedAtMs)
          : recipeCreatedAtMs;

      let entry = grouped.get(groupKey);
      if (!entry) {
        entry = {
          sortCreatedAtMs: candidateCreatedAtMs,
          latestByRecipeId: new Map(),
        };
        grouped.set(groupKey, entry);
      } else {
        entry.sortCreatedAtMs = Math.min(
          entry.sortCreatedAtMs,
          candidateCreatedAtMs,
        );
      }

      const prevLatest = entry.latestByRecipeId.get(recipe.recipeId);
      if (
        !prevLatest ||
        this.isNewerPublicRepresentative(recipe, prevLatest)
      ) {
        entry.latestByRecipeId.set(recipe.recipeId, recipe);
      }
    }

    const result = new Map<
      string,
      {
        sortCreatedAtMs: number;
        viewCount: number;
        favoriteCount: number;
        diyGenCount: number;
      }
    >();

    for (const [groupKey, entry] of grouped.entries()) {
      let viewCount = 0;
      let favoriteCount = 0;
      let diyGenCount = 0;
      for (const latestStageRecipe of entry.latestByRecipeId.values()) {
        viewCount += Number(latestStageRecipe.viewCount ?? 0);
        favoriteCount += Number(latestStageRecipe.favoriteCount ?? 0);
        diyGenCount += Number(latestStageRecipe.diyGenCount ?? 0);
      }
      result.set(groupKey, {
        sortCreatedAtMs: entry.sortCreatedAtMs,
        viewCount,
        favoriteCount,
        diyGenCount,
      });
    }

    return result;
  }

  private getOptionalDateMs(value?: Date | string | null): number | null {
    if (!value) return null;
    const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  private groupPublicRecipeRepresentatives(
    recipes: Array<RecipeWithItems & { series?: { createdAt?: Date | string | null } | null }>,
    hasLifeStageFilter: boolean,
    seriesAggregates?: Map<
      string,
      {
        sortCreatedAtMs: number;
        viewCount: number;
        favoriteCount: number;
        diyGenCount: number;
      }
    >,
  ): RecipeWithItems[] {
    const groups = new Map<
      string,
      { representative: RecipeWithItems; sortCreatedAtMs: number }
    >();

    for (const recipe of recipes) {
      const groupKey = recipe.seriesId || recipe.recipeId;
      const recipeCreatedAtMs = this.getRecipeCreatedAtMs(recipe);
      const seriesCreatedAtMs = this.getOptionalDateMs(recipe.series?.createdAt);
      const fallbackCreatedAtMs =
        seriesCreatedAtMs !== null
          ? Math.min(recipeCreatedAtMs, seriesCreatedAtMs)
          : recipeCreatedAtMs;
      const groupCreatedAtMs =
        seriesAggregates?.get(groupKey)?.sortCreatedAtMs ?? fallbackCreatedAtMs;
      const existing = groups.get(groupKey);

      if (!existing) {
        groups.set(groupKey, {
          representative: recipe,
          sortCreatedAtMs: groupCreatedAtMs,
        });
        continue;
      }

      existing.sortCreatedAtMs = Math.min(
        existing.sortCreatedAtMs,
        groupCreatedAtMs,
      );

      if (
        this.isBetterPublicRepresentative(
          recipe,
          existing.representative,
          hasLifeStageFilter,
        )
      ) {
        existing.representative = recipe;
      }
    }

    return Array.from(groups.values())
      .sort((a, b) => {
        if (a.sortCreatedAtMs !== b.sortCreatedAtMs) {
          return b.sortCreatedAtMs - a.sortCreatedAtMs;
        }
        return (
          this.getRecipeCreatedAtMs(b.representative) -
          this.getRecipeCreatedAtMs(a.representative)
        );
      })
      .map((group) => group.representative);
  }

  private getDefaultShowcaseLifeStagePriority(recipe: RecipeWithItems) {
    const stage =
      recipe.seriesLifeStage ||
      ((recipe.applicableLifeStages as string[] | null) || [])[0] ||
      '';
    return DEFAULT_SHOWCASE_LIFE_STAGE_PRIORITY[stage] ?? 99;
  }

  /**
   * 主蛋白节点 → 公开系列 id。
   *
   * 只认 MAIN_PROTEIN 这个维度；节点/系列都没有关联时返回空集合，
   * 调用方会得到空列表（而不是「过滤条件没生效」）。
   */
  private async resolveMainProteinSeriesIds(
    nodeIds: readonly string[],
  ): Promise<Set<string>> {
    if (nodeIds.length === 0) return new Set();
    const kind = await this.prisma.recipeTaxonomyKind.findUnique({
      where: { code: 'MAIN_PROTEIN' },
      select: { id: true },
    });
    if (!kind) return new Set();
    const links = await this.prisma.recipeSeriesTaxonomy.findMany({
      where: { kindId: kind.id, nodeId: { in: [...nodeIds] } },
      select: { seriesId: true },
    });
    return new Set(links.map((link) => link.seriesId));
  }

  /** 顾客端主蛋白标签：猪 → 猪肉；鱼种保持原名（三文鱼） */
  private getMainProteinLabel(name: string): string {
    const fishSpecies = new Set([
      '三文鱼',
      '鳕鱼',
      '青花鱼',
      '鲈鱼',
      '沙丁鱼',
      '龙利鱼',
    ]);
    return fishSpecies.has(name) ? name : `${name}肉`;
  }

  private getRecipeCreatedAtMs(recipe: RecipeWithItems): number {
    return recipe.createdAt instanceof Date
      ? recipe.createdAt.getTime()
      : new Date(recipe.createdAt).getTime();
  }

  private isNewerPublicRepresentative(
    candidate: RecipeWithItems,
    existing: RecipeWithItems,
  ): boolean {
    if (
      candidate.recipeId === existing.recipeId &&
      candidate.version !== existing.version
    ) {
      return candidate.version > existing.version;
    }

    const candidateTime = this.getRecipeCreatedAtMs(candidate);
    const existingTime = this.getRecipeCreatedAtMs(existing);

    return candidateTime > existingTime;
  }

  async save(recipe: Recipe): Promise<Recipe> {
    const existing = await this.prisma.recipe.findUnique({
      where: {
        recipeId_version: {
          recipeId: recipe.id,
          version: recipe.version,
        },
      },
      select: { id: true },
    });

    // Create recipe data without items first
    const recipeData = {
      recipeId: recipe.id,
      version: recipe.version,
      name: recipe.name,
      status: recipe.status as any,
      energyDensityKcalPerKg: recipe.energyDensityKcalPerKg,
      productionLossRate: recipe.productionLossRate,
      batchLaborHours: recipe.batchLaborHours,
    };

    if (!existing) {
      // Create recipe first
      await this.prisma.recipe.create({
        data: recipeData,
      });
      // Then create items separately
      if (recipe.items && recipe.items.length > 0) {
        await this.prisma.recipeItem.createMany({
          data: recipe.items.map((item) => ({
            recipeId: recipe.id,
            recipeVersion: recipe.version,
            ingredientId: item.ingredientId,
            nutritionFoodId: item.nutritionFoodId,
            preparationMethod: item.preparationMethod,
            exampleWeight: item.exampleWeight,
            ratioPercent: item.ratioPercent,
            nutrientTargetKey: item.nutrientTargetKey,
            nutrientTargetValue: item.nutrientTargetValue,
            supplementTargets: item.supplementTargets
              ? (item.supplementTargets as unknown as Prisma.InputJsonValue)
              : undefined,
          })),
        });
      }
    } else {
      // Update recipe
      await this.prisma.recipe.update({
        where: {
          recipeId_version: {
            recipeId: recipe.id,
            version: recipe.version,
          },
        },
        data: recipeData,
      });
      // Delete existing items and create new ones
      await this.prisma.recipeItem.deleteMany({
        where: {
          recipeId: recipe.id,
          recipeVersion: recipe.version,
        },
      });
      if (recipe.items && recipe.items.length > 0) {
        await this.prisma.recipeItem.createMany({
          data: recipe.items.map((item) => ({
            recipeId: recipe.id,
            recipeVersion: recipe.version,
            ingredientId: item.ingredientId,
            nutritionFoodId: item.nutritionFoodId,
            preparationMethod: item.preparationMethod,
            exampleWeight: item.exampleWeight,
            ratioPercent: item.ratioPercent,
            nutrientTargetKey: item.nutrientTargetKey,
            nutrientTargetValue: item.nutrientTargetValue,
            supplementTargets: item.supplementTargets
              ? (item.supplementTargets as unknown as Prisma.InputJsonValue)
              : undefined,
          })),
        });
      }
    }

    const saved = await this.prisma.recipe.findUnique({
      where: {
        recipeId_version: {
          recipeId: recipe.id,
          version: recipe.version,
        },
      },
      include: {
        items: {
          include: {
            ingredient: true,
            nutritionFood: true,
            supplementAlternatives: {
              include: {
                alternativeIngredient: true,
              },
              orderBy: {
                sortOrder: 'asc',
              },
            },
          },
        },
        healthTagAssignments: {
          include: {
            healthTag: true,
          },
        },
      },
    });
    return saved ? this.mapToDomain(saved) : recipe;
  }

  private mapToDomain(record: RecipeWithItems): Recipe {
    return {
      id: record.recipeId,
      version: record.version,
      name: record.name,
      status: record.status,
      energyDensityKcalPerKg: Number(record.energyDensityKcalPerKg),
      productionLossRate: Number(record.productionLossRate),
      batchLaborHours: record.batchLaborHours
        ? Number(record.batchLaborHours)
        : undefined,
      coverImageUrl: record.coverImageUrl,
      coverTitle: record.coverTitle,
      targetHealthTags:
        record.healthTagAssignments?.map((assign) => assign.healthTagId) || [],
      applicableLifeStages: (record.applicableLifeStages as string[]) || [],
      designSource: record.designSource,
      nutritionStandard: record.nutritionStandard,
      nutritionDetailedData: record.nutritionDetailedData,
      description: record.description,
      productionSteps: record.productionSteps,
      productionStepsJson: record.productionStepsJson,
      viewCount: record.viewCount ?? 0,
      favoriteCount: record.favoriteCount ?? 0,
      diyGenCount: record.diyGenCount ?? 0,
      seriesId: record.seriesId,
      seriesLifeStage: record.seriesLifeStage,
      customerOwnerId: record.customerOwnerId,
      customerDogId: record.customerDogId,
      sourceDesignRecipeId: record.sourceDesignRecipeId,
      isCustomRecipe: record.isCustomRecipe,
      items: record.items.map(
        (item): RecipeItem => ({
          id: item.id,
          ingredientId: item.ingredientId,
          nutritionFoodId: item.nutritionFoodId,
          nutritionState: item.nutritionFood?.preparationState ?? null,
          // 2026-11-28：只认中文标签，不再把状态码（COOKED/RAW）当标签兜底。
          nutritionStateLabel:
            item.nutritionFood?.preparationStateLabel ?? null,
          nutritionFood: item.nutritionFood
            ? {
                id: item.nutritionFood.id,
                name: item.nutritionFood.name,
                nameEn: item.nutritionFood.nameEn,
                preparationState: item.nutritionFood.preparationState,
                preparationStateLabel: item.nutritionFood.preparationStateLabel,
              }
            : null,
          preparationMethod: item.preparationMethod,
          exampleWeight: item.exampleWeight ? Number(item.exampleWeight) : null,
          ratioPercent: item.ratioPercent ? Number(item.ratioPercent) : null,
          sortOrder: item.sortOrder ? Number(item.sortOrder) : null,
          nutrientTargetKey: item.nutrientTargetKey,
          nutrientTargetValue: item.nutrientTargetValue
            ? Number(item.nutrientTargetValue)
            : null,
          supplementTargets: ((item as any).supplementTargets as any) ?? null,
          supplementAlternativeIngredientIds:
            item.supplementAlternatives?.map(
              (alternative) => alternative.alternativeIngredientId,
            ) ?? null,
          supplementAlternatives:
            item.supplementAlternatives?.map((alternative) => ({
              ingredientId: alternative.alternativeIngredientId,
              ingredientName: alternative.alternativeIngredient.name,
              isActive: alternative.isActive,
              ingredient: alternative.alternativeIngredient
                ? {
                    id: alternative.alternativeIngredient.id,
                    name: alternative.alternativeIngredient.name,
                    type: alternative.alternativeIngredient.type,
                    properties: alternative.alternativeIngredient.properties,
                    brand: alternative.alternativeIngredient.brand,
                    productModel: alternative.alternativeIngredient.productModel,
                    purchaseChannel:
                      alternative.alternativeIngredient.purchaseChannel,
                    unitDisplayLabel:
                      alternative.alternativeIngredient.unitDisplayLabel,
                    diyEnabled: alternative.alternativeIngredient.diyEnabled,
                    procurementEnabled:
                      alternative.alternativeIngredient.procurementEnabled,
                    nutritionProfile:
                      alternative.alternativeIngredient.nutritionProfile,
                  }
                : undefined,
            })) ?? null,
          ingredient: item.ingredient
            ? {
                id: item.ingredient.id,
                name: item.ingredient.name,
                type: item.ingredient.type,
                properties: item.ingredient.properties,
                brand: item.ingredient.brand,
                productModel: item.ingredient.productModel,
                purchaseChannel: item.ingredient.purchaseChannel,
                unitDisplayLabel: item.ingredient.unitDisplayLabel,
                diyEnabled: item.ingredient.diyEnabled,
                procurementEnabled: item.ingredient.procurementEnabled,
                nutritionProfile: item.ingredient.nutritionProfile,
              }
            : undefined,
        }),
      ),
    };
  }
}
