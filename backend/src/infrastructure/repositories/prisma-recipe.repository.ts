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
  ProteinFilterOption,
  AvoidGroupOption,
  AvoidSpeciesOption,
  AvoidFoodItemOption,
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
    // 仅在每个系列/生命阶段的最新已公开版本上做条件判定，防止被迭代淘汰的旧版“幽灵食材”污染筛选结果
    const latestRecipes = this.dedupeLatestPublicVersions(allRecipes);
    let filteredRecipes = latestRecipes;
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
    const distinctFavoriteCountBySeries =
      await this.buildSeriesDistinctFavoriteCountMap(allRecipes);
    const seriesAggregates = this.buildPublicSeriesAggregateMap(
      allRecipes,
      distinctFavoriteCountBySeries,
    );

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
    antiEmptyValveApplied?: boolean;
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

    // 仅在每个系列/生命阶段的最新已公开版本上做条件判定，防止被迭代淘汰的旧版“幽灵食材”污染筛选结果
    const latestRecipes = this.dedupeLatestPublicVersions(allRecipes);
    let filteredRecipes = latestRecipes;

    // Filter by life stages (any match) - in-memory filtering for JSON field
    const hasLifeStageFilter = Boolean(options?.lifeStages?.length);
    if (hasLifeStageFilter) {
      filteredRecipes = filteredRecipes.filter((recipe) => {
        const stages = (recipe.applicableLifeStages as string[]) || [];
        return options!.lifeStages!.some((selectedStage) =>
          stages.includes(selectedStage),
        );
      });
    }

    // 按系列建立当前作用域（未指定生命阶段时覆盖全系列所有在售阶段；指定了生命阶段则仅核验目标阶段）
    const seriesScopeMap = new Map<string, typeof filteredRecipes>();
    for (const recipe of filteredRecipes) {
      const key = recipe.seriesId || recipe.recipeId;
      const list = seriesScopeMap.get(key) ?? [];
      list.push(recipe);
      seriesScopeMap.set(key, list);
    }

    // Filter out recipes that contain excluded ingredient tags (legacy)
    if (options?.excludeTags && options.excludeTags.length > 0) {
      filteredRecipes = filteredRecipes.filter((recipe) => {
        const recipeTagIds = new Set<string>();
        recipe.items?.forEach((item) => {
          item.ingredient?.tags?.forEach((tagAssignment) => {
            recipeTagIds.add(tagAssignment.tagId);
          });
        });
        return !options.excludeTags!.some((excludeTag) =>
          recipeTagIds.has(excludeTag),
        );
      });
    }

    // 避开具体原料：与 avoidTagIds 保持同等级的系列级安全口径（未指定生命阶段时，系列任一在售阶段含该原料均整道排除）
    if (options?.excludeIngredients && options.excludeIngredients.length > 0) {
      const excludeSet = new Set(options.excludeIngredients);
      const excludedSeries = new Set<string>();
      for (const [seriesKey, stageRecipes] of seriesScopeMap.entries()) {
        const hit = stageRecipes.some((recipe) =>
          (recipe.items ?? []).some(
            (item) => item.ingredientId && excludeSet.has(item.ingredientId),
          ),
        );
        if (hit) excludedSeries.add(seriesKey);
      }
      filteredRecipes = filteredRecipes.filter(
        (recipe) => !excludedSeries.has(recipe.seriesId || recipe.recipeId),
      );
    }

    // 主蛋白筛选（兼容旧客户端）：节点 → 系列 → 菜。
    if (options?.mainProteinNodeIds && options.mainProteinNodeIds.length > 0) {
      const allowedSeriesIds = await this.resolveMainProteinSeriesIds(
        options.mainProteinNodeIds,
      );
      filteredRecipes = filteredRecipes.filter(
        (recipe) => recipe.seriesId && allowedSeriesIds.has(recipe.seriesId),
      );
    }

    // 加载标签字典（用于 proteinKeys 肌肉/鱼贝判定、avoidTagIds / includeTagIds 父子展开）
    const needTagRows =
      (options?.proteinKeys && options.proteinKeys.length > 0) ||
      (options?.avoidTagIds && options.avoidTagIds.length > 0) ||
      (options?.includeTagIds && options.includeTagIds.length > 0);
    const allTagRows = needTagRows
      ? await this.prisma.ingredientTag.findMany({
          select: { id: true, name: true, parentId: true },
        })
      : [];

    // 肉类/水产筛选（含该肉即算 + 鱼贝水产，多个按「或者」处理）
    const matchedIngredientsBySeries = new Map<string, Set<string>>();
    const recordMatchedIngredient = (seriesKey: string, ingName: string) => {
      if (!ingName) return;
      const set = matchedIngredientsBySeries.get(seriesKey) ?? new Set<string>();
      set.add(ingName);
      matchedIngredientsBySeries.set(seriesKey, set);
    };

    if (options?.proteinKeys && options.proteinKeys.length > 0) {
      const proteinKeys = options.proteinKeys;
      const organTagId =
        allTagRows.find((t) => !t.parentId && t.name === '内脏')?.id ?? null;
      const meatParentId =
        allTagRows.find((t) => !t.parentId && t.name === '肉类')?.id ?? null;
      const shellfishTagId =
        allTagRows.find((t) => t.name === '贝甲')?.id ?? null;
      const meatTagIdByLabel = new Map<string, string>();
      for (const tag of allTagRows) {
        if (meatParentId && tag.parentId === meatParentId) {
          meatTagIdByLabel.set(tag.name, tag.id);
        }
      }

      // 同步查出各系列的主蛋白分类名，确保新肉类即使漏标也能兜底命中
      const activeSeriesIds = Array.from(
        new Set(
          filteredRecipes
            .map((r) => r.seriesId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const mainProteinLabelBySeries =
        await this.resolveMainProteinLabelBySeries(activeSeriesIds);

      const allowedSeriesKeys = new Set<string>();
      for (const [seriesKey, stageRecipes] of seriesScopeMap.entries()) {
        let matched = false;
        const primaryLabel = mainProteinLabelBySeries.get(seriesKey) || '';
        for (const pKey of proteinKeys) {
          if (pKey.startsWith('meat:')) {
            const speciesLabel = pKey.slice('meat:'.length);
            const speciesTagId = meatTagIdByLabel.get(speciesLabel);
            if (primaryLabel === speciesLabel) {
              matched = true;
            }
            for (const recipe of stageRecipes) {
              for (const item of recipe.items ?? []) {
                const ing = item.ingredient;
                if (!ing || (ing.type && ing.type !== 'FOOD')) continue;
                const tagIds = (ing.tags ?? []).map((t) => t.tagId);
                if (this.isOrganIngredient(ing.name, tagIds, organTagId)) {
                  continue;
                }
                if (speciesTagId && tagIds.includes(speciesTagId)) {
                  matched = true;
                  recordMatchedIngredient(seriesKey, ing.name);
                }
              }
            }
          } else if (pKey.startsWith('seafood:')) {
            const seaKey = pKey.slice('seafood:'.length);
            for (const recipe of stageRecipes) {
              for (const item of recipe.items ?? []) {
                const ing = item.ingredient;
                if (!ing || (ing.type && ing.type !== 'FOOD')) continue;
                const tagIds = (ing.tags ?? []).map((t) => t.tagId);
                if (
                  this.matchesSeafoodKey(ing.name, tagIds, seaKey, shellfishTagId)
                ) {
                  matched = true;
                  recordMatchedIngredient(seriesKey, ing.name);
                }
              }
            }
          }
        }
        if (matched) allowedSeriesKeys.add(seriesKey);
      }

      filteredRecipes = filteredRecipes.filter((recipe) =>
        allowedSeriesKeys.has(recipe.seriesId || recipe.recipeId),
      );
    }

    // 特性筛选：同一系列的在售阶段先并标签，再按「并且」判断。
    if (options?.needTagIds && options.needTagIds.length > 0) {
      const requiredTagIds = new Set(options.needTagIds);
      const tagsBySeries = new Map<string, Set<string>>();
      for (const [seriesKey, stageRecipes] of seriesScopeMap.entries()) {
        const set = new Set<string>();
        for (const recipe of stageRecipes) {
          for (const assignment of recipe.healthTagAssignments ?? []) {
            set.add(assignment.healthTagId);
          }
        }
        tagsBySeries.set(seriesKey, set);
      }
      filteredRecipes = filteredRecipes.filter((recipe) => {
        const tags = tagsBySeries.get(recipe.seriesId || recipe.recipeId);
        if (!tags) return false;
        for (const tagId of requiredTagIds) {
          if (!tags.has(tagId)) return false;
        }
        return true;
      });
    }

    // 避开标签：父标签展开到子标签；当前作用域内含任一的系列整道排除（含一点也算）。
    if (options?.avoidTagIds && options.avoidTagIds.length > 0) {
      const children = new Map<string, string[]>();
      for (const tag of allTagRows) {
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
      for (const [seriesKey, stageRecipes] of seriesScopeMap.entries()) {
        const hit = stageRecipes.some((recipe) =>
          (recipe.items ?? []).some((item) =>
            (item.ingredient?.tags ?? []).some((assignment) =>
              expanded.has(assignment.tagId),
            ),
          ),
        );
        if (hit) affectedSeries.add(seriesKey);
      }
      filteredRecipes = filteredRecipes.filter(
        (recipe) => !affectedSeries.has(recipe.seriesId || recipe.recipeId),
      );
    }

    // 精确包含具体食物食材：仅匹配 ing.type === 'FOOD' 且名称精确等值（不走菜名/卖点模糊子串）；多个按「并且」处理
    const normalizedIncludeNames = Array.from(
      new Set(
        (options?.includeIngredientNames ?? [])
          .map((n) => String(n || '').replace(/[\u3000\s]+/g, '').trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    if (normalizedIncludeNames.length > 0) {
      const normalizedIncludeNameSet = new Set(normalizedIncludeNames);
      const matchedSeriesKeys = new Set<string>();
      for (const [seriesKey, stageRecipes] of seriesScopeMap.entries()) {
        const hitNameKeys = new Set<string>();
        const hitDisplayNames: string[] = [];
        for (const recipe of stageRecipes) {
          for (const item of recipe.items ?? []) {
            const ing = item.ingredient;
            if (!ing || ing.type !== 'FOOD' || !ing.name) continue;
            const norm = String(ing.name)
              .replace(/[\u3000\s]+/g, '')
              .trim()
              .toLowerCase();
            if (normalizedIncludeNameSet.has(norm)) {
              hitNameKeys.add(norm);
              hitDisplayNames.push(ing.name);
            }
          }
        }
        if (normalizedIncludeNames.every((req) => hitNameKeys.has(req))) {
          matchedSeriesKeys.add(seriesKey);
          for (const displayName of hitDisplayNames) {
            recordMatchedIngredient(seriesKey, displayName);
          }
        }
      }
      filteredRecipes = filteredRecipes.filter((recipe) =>
        matchedSeriesKeys.has(recipe.seriesId || recipe.recipeId),
      );
    }

    // 精确包含原料标签（大类/物种）：父标签展开到子标签；每个标签组至少命中 1 个 FOOD 食材，多个按「并且」处理
    if (options?.includeTagIds && options.includeTagIds.length > 0) {
      const children = new Map<string, string[]>();
      for (const tag of allTagRows) {
        if (!tag.parentId) continue;
        const list = children.get(tag.parentId) ?? [];
        list.push(tag.id);
        children.set(tag.parentId, list);
      }
      const expandTagGroup = (rootId: string): Set<string> => {
        const expanded = new Set<string>();
        const stack = [rootId];
        while (stack.length > 0) {
          const current = stack.pop() as string;
          if (expanded.has(current)) continue;
          expanded.add(current);
          stack.push(...(children.get(current) ?? []));
        }
        return expanded;
      };
      const requiredGroups = Array.from(new Set(options.includeTagIds)).map(
        (id) => expandTagGroup(id),
      );
      const matchedSeriesKeys = new Set<string>();
      for (const [seriesKey, stageRecipes] of seriesScopeMap.entries()) {
        const hitDisplayNames: string[] = [];
        let allMatched = true;
        for (const groupTagSet of requiredGroups) {
          let groupHit = false;
          for (const recipe of stageRecipes) {
            for (const item of recipe.items ?? []) {
              const ing = item.ingredient;
              if (!ing || ing.type !== 'FOOD') continue;
              const hasTag = (ing.tags ?? []).some((a) =>
                groupTagSet.has(a.tagId),
              );
              if (hasTag) {
                groupHit = true;
                if (ing.name) hitDisplayNames.push(ing.name);
              }
            }
          }
          if (!groupHit) {
            allMatched = false;
            break;
          }
        }
        if (allMatched) {
          matchedSeriesKeys.add(seriesKey);
          for (const displayName of hitDisplayNames) {
            recordMatchedIngredient(seriesKey, displayName);
          }
        }
      }
      filteredRecipes = filteredRecipes.filter((recipe) =>
        matchedSeriesKeys.has(recipe.seriesId || recipe.recipeId),
      );
    }

    // 关键词搜索：匹配菜名、卖点、具体食物原料名、合规特性标签/封面角标
    const searchKeyword = (options?.search || '').trim().toLowerCase();
    if (searchKeyword) {
      const matchedSeriesKeys = new Set<string>();
      for (const [seriesKey, stageRecipes] of seriesScopeMap.entries()) {
        let hit = false;
        for (const recipe of stageRecipes) {
          if (recipe.name?.toLowerCase().includes(searchKeyword)) {
            hit = true;
          }
          if (recipe.sellingPoint?.toLowerCase().includes(searchKeyword)) {
            hit = true;
          }
          for (const item of recipe.items ?? []) {
            const ing = item.ingredient;
            if (!ing || ing.type !== 'FOOD') continue;
            if (ing.name?.toLowerCase().includes(searchKeyword)) {
              hit = true;
              recordMatchedIngredient(seriesKey, ing.name);
            }
          }
          for (const assignment of recipe.healthTagAssignments ?? []) {
            const tagName = assignment.healthTag?.name || '';
            if (tagName.toLowerCase().includes(searchKeyword)) {
              hit = true;
            }
          }
          const badges = ((recipe as any).series?.coverBadges || []) as Array<{
            healthTag?: { name?: string };
          }>;
          for (const badge of badges) {
            if (badge.healthTag?.name?.toLowerCase().includes(searchKeyword)) {
              hit = true;
            }
          }
        }
        if (hit) matchedSeriesKeys.add(seriesKey);
      }
      filteredRecipes = filteredRecipes.filter((recipe) =>
        matchedSeriesKeys.has(recipe.seriesId || recipe.recipeId),
      );
    }

    // P1-3 + 补丁 2：按统一忌口原料名（含食材与补剂，如鸡胸/鸡蛋壳粉/鱼油）过滤，
    // 并在自动避雷导致整店剩余 < 2 道时启动防空白保护阀（保留主肉安全、仅补剂可自动替换的食谱）。
    let antiEmptyValveApplied = false;
    const autoSwitchedSupplementsByRecipeId = new Map<string, string[]>();
    const normalizedExcludeNames = Array.from(
      new Set(
        (options?.excludeIngredientNames ?? [])
          .map((n) => String(n || '').replace(/[\u3000\s]+/g, '').trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    if (normalizedExcludeNames.length > 0) {
      const excludeNameSet = new Set(normalizedExcludeNames);
      const isItemHit = (item: any): boolean => {
        const nameKey = String(item?.ingredient?.name || '')
          .replace(/[\u3000\s]+/g, '')
          .trim()
          .toLowerCase();
        return Boolean(nameKey) && excludeNameSet.has(nameKey);
      };
      const isReplaceableSupplement = (item: any): boolean => {
        if (String(item?.ingredient?.type || '').toUpperCase() !== 'SUPPLEMENT') {
          return false;
        }
        if (item?.ingredient?.equivalenceGroupId) return true;
        const name = String(item?.ingredient?.name || '');
        return /蛋壳|鸡蛋壳|鱼油|鱼肝油|深海鱼/.test(name);
      };

      const affectedSeriesStrict = new Set<string>();
      for (const recipe of filteredRecipes) {
        if (recipe.seriesId && (recipe.items ?? []).some(isItemHit)) {
          affectedSeriesStrict.add(recipe.seriesId);
        }
      }
      const strictFiltered = filteredRecipes.filter((recipe) => {
        if (recipe.seriesId && affectedSeriesStrict.has(recipe.seriesId)) {
          return false;
        }
        return !(recipe.items ?? []).some(isItemHit);
      });

      const seriesAggregatesPreview = this.buildPublicSeriesAggregateMap(allRecipes);
      const strictUniqueCount = this.groupPublicRecipeRepresentatives(
        strictFiltered,
        hasLifeStageFilter,
        seriesAggregatesPreview,
      ).length;

      if (options?.autoAvoidFallback && strictUniqueCount < 2) {
        const rescuedRecipes: typeof filteredRecipes = [];
        for (const recipe of filteredRecipes) {
          const hitItems = (recipe.items ?? []).filter(isItemHit);
          if (hitItems.length === 0) {
            rescuedRecipes.push(recipe);
            continue;
          }
          if (hitItems.every(isReplaceableSupplement)) {
            rescuedRecipes.push(recipe);
            const names = Array.from(
              new Set(
                hitItems
                  .map((it: any) => String(it?.ingredient?.name || '').trim())
                  .filter(Boolean),
              ),
            );
            autoSwitchedSupplementsByRecipeId.set(recipe.id, names);
          }
        }
        if (rescuedRecipes.length > strictFiltered.length) {
          antiEmptyValveApplied = true;
          filteredRecipes = rescuedRecipes;
        } else {
          filteredRecipes = strictFiltered;
        }
      } else {
        filteredRecipes = strictFiltered;
      }
    }
    const sortBy = options?.sortBy || 'newest';
    // 按需统计收藏人数：仅「按收藏排序」才在排序前对全量候选做聚合；
    // 其它排序（最新/浏览/价格/筛选预览）只在分页切出当页 1~10 条后再查当页系列，减少不必要查询。
    const distinctFavoriteCountBySeries =
      sortBy === 'favs'
        ? await this.buildSeriesDistinctFavoriteCountMap(allRecipes)
        : null;
    const seriesAggregates = this.buildPublicSeriesAggregateMap(
      allRecipes,
      distinctFavoriteCountBySeries,
    );

    const uniqueRecipes = this.groupPublicRecipeRepresentatives(
      filteredRecipes,
      hasLifeStageFilter,
      seriesAggregates,
    );

    // 排序（views / favs 在仓储层直接按系列全阶段汇总热度排；newest 已在 groupPublicRecipeRepresentatives 排好）
    if (sortBy === 'views' || sortBy === 'favs') {
      uniqueRecipes.sort((a, b) => {
        const aggA = seriesAggregates.get(a.seriesId || a.recipeId);
        const aggB = seriesAggregates.get(b.seriesId || b.recipeId);
        const valA =
          sortBy === 'views'
            ? (aggA?.viewCount ?? a.viewCount ?? 0)
            : (aggA?.favoriteCount ?? a.favoriteCount ?? 0);
        const valB =
          sortBy === 'views'
            ? (aggB?.viewCount ?? b.viewCount ?? 0)
            : (aggB?.favoriteCount ?? b.favoriteCount ?? 0);
        if (valB !== valA) return valB - valA;
        return (aggB?.sortCreatedAtMs ?? 0) - (aggA?.sortCreatedAtMs ?? 0);
      });
    }

    const total = uniqueRecipes.length;

    // Apply pagination
    const page = options?.page || 1;
    const pageSize = options?.pageSize || 10;
    const skip = (page - 1) * pageSize;
    const take = pageSize;

    // Get paginated slice
    const paginatedRecipes = uniqueRecipes.slice(skip, skip + take);
    const hasMore = skip + take < total;

    if (sortBy !== 'favs' && paginatedRecipes.length > 0) {
      const pageSeriesKeys = new Set(
        paginatedRecipes.map((r) => r.seriesId || r.recipeId),
      );
      const pageDistinctFavorites =
        await this.buildSeriesDistinctFavoriteCountMap(
          allRecipes,
          pageSeriesKeys,
        );
      if (pageDistinctFavorites) {
        for (const seriesKey of pageSeriesKeys) {
          const agg = seriesAggregates.get(seriesKey);
          if (agg) {
            agg.favoriteCount = pageDistinctFavorites.get(seriesKey) ?? 0;
          }
        }
      }
    }

    return {
      // mapToDomain 只输出领域字段、不保留 series，
      // 因此系列级封面角标与全阶段汇总热度（浏览量/收藏数/制作单数）在这里显式带上，
      // 避免新增成犬代表阶段后把老阶段积累的热度清零，也确保首页卡片拿到角标。
      data: paginatedRecipes.map((r) => {
        const seriesKey = r.seriesId || r.recipeId;
        const aggregate = seriesAggregates.get(seriesKey);
        const matchedList = Array.from(
          matchedIngredientsBySeries.get(seriesKey) ?? [],
        );
        const switchedSupps = autoSwitchedSupplementsByRecipeId.get(r.id);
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
          ...(matchedList.length > 0 ? { matchedIngredients: matchedList } : {}),
          ...(switchedSupps && switchedSupps.length > 0
            ? { autoSwitchedSupplementNames: switchedSupps }
            : {}),
        };
      }),
      total,
      page,
      pageSize,
      hasMore,
      antiEmptyValveApplied,
    };
  }

  async getFilterOptions(): Promise<FilterOptions> {
    // Get all public recipes with health tag assignments & food ingredients
    const rawRecipes = await this.prisma.recipe.findMany({
      where: this.buildPublicRecipeWhere(),
      select: {
        recipeId: true,
        version: true,
        createdAt: true,
        seriesId: true,
        seriesLifeStage: true,
        applicableLifeStages: true,
        healthTagAssignments: {
          select: {
            healthTagId: true,
          },
        },
        items: {
          select: {
            ingredientId: true,
            ingredient: {
              select: {
                id: true,
                name: true,
                type: true,
                properties: true,
                tags: { select: { tagId: true } },
              },
            },
          },
        },
      },
    });

    // 仅统计每个在售阶段的最新已公开版本，彻底杜绝历史旧版残留的「幽灵食材」
    const allRecipes = this.dedupeLatestPublicVersions(rawRecipes);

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
      count: 0,
    }));

    // Build ingredient groups by CFCT classification
    const ingredientGroups = await this.buildIngredientGroups();

    // 真实公开系列总数（与所有按系列计数的筛选项同口径，彻底修复 145 vs 17 导致的防排空失效）
    const uniqueSeriesKeys = new Set(
      allRecipes.map((recipe) => recipe.seriesId || recipe.recipeId),
    );
    const seriesTotal = uniqueSeriesKeys.size;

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
    const mainProteinLabelBySeries = new Map<string, string>();
    const seenSeries = new Set<string>();
    for (const link of mainProteinLinks) {
      if (!link.node || link.node.status !== 'ACTIVE') continue;
      if (seenSeries.has(link.seriesId)) continue;
      seenSeries.add(link.seriesId);
      const label = this.getMainProteinLabel(link.node.name);
      mainProteinLabelBySeries.set(link.seriesId, label);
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
          right.count - left.count || left.label.localeCompare(right.label),
      );

    /**
     * 特性：补齐全部 5 个合规标签（易消化 / 适口性优先 / 低脂 / 挑食友好 / 单一蛋白），按系列计数。
     */
    const NEED_TAG_ORDER = [
      '低脂',
      '易消化',
      '适口性优先',
      '挑食友好',
      '单一动物蛋白',
    ] as const;
    const NEED_TAG_LABELS: Record<string, string> = {
      易消化: '易消化',
      适口性优先: '适口性优先',
      低脂: '低脂',
      挑食友好: '挑食友好',
      单一动物蛋白: '单一蛋白',
    };
    const needTagIdByName = new Map(
      allHealthTags
        .filter((tag) => (NEED_TAG_ORDER as readonly string[]).includes(tag.name))
        .map((tag) => [tag.name, tag.id]),
    );
    const needTagsBySeries = new Map<string, Set<string>>();
    for (const recipe of allRecipes) {
      const seriesKey = recipe.seriesId || recipe.recipeId;
      const set = needTagsBySeries.get(seriesKey) ?? new Set<string>();
      for (const assignment of recipe.healthTagAssignments ?? []) {
        set.add(assignment.healthTagId);
      }
      needTagsBySeries.set(seriesKey, set);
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
     * 避开（严格只统计 type === 'FOOD' 的食物原料，彻底剔除脂肪酸/维生素/氨基酸/矿物质等补剂标签）
     * 同时构建肉类/水产（proteinOptions）与双层避开结构（avoidGroups）。
     */
    const tagById = new Map(allTags.map((t) => [t.id, t]));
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

    const organTagId =
      allTags.find((t) => !t.parentId && t.name === '内脏')?.id ?? null;
    const meatParentId =
      allTags.find((t) => !t.parentId && t.name === '肉类')?.id ?? null;
    const shellfishTagId =
      allTags.find((t) => t.name === '贝甲')?.id ?? null;

    const avoidTagsBySeries = new Map<string, Set<string>>();
    const foodIngStats = new Map<
      string,
      {
        name: string;
        ingredientIds: Set<string>;
        seriesKeys: Set<string>;
        directTagIds: Set<string>;
        expandedTagIds: Set<string>;
        cfctClass: string;
      }
    >();
    const meatSpeciesSeriesMap = new Map<string, Set<string>>();
    const seafoodSeriesMap = new Map<string, Set<string>>();

    for (const recipe of allRecipes) {
      const seriesKey = recipe.seriesId || recipe.recipeId;
      const seriesTagSet = avoidTagsBySeries.get(seriesKey) ?? new Set<string>();

      const primaryMeat = mainProteinLabelBySeries.get(seriesKey);
      if (primaryMeat) {
        const set = meatSpeciesSeriesMap.get(primaryMeat) ?? new Set<string>();
        set.add(seriesKey);
        meatSpeciesSeriesMap.set(primaryMeat, set);
      }

      for (const item of recipe.items ?? []) {
        const ing = item.ingredient;
        if (!ing || (ing.type && ing.type !== 'FOOD')) continue;

        const directTags = (ing.tags ?? []).map((a) => a.tagId);
        for (const tagId of directTags) {
          seriesTagSet.add(tagId);
        }

        // 记录具体食物单品统计（跨同名食材合并 UUID）
        if (!ing.name) continue;
        let stat = foodIngStats.get(ing.name);
        if (!stat) {
          const props = ing.properties as Record<string, any> | null;
          stat = {
            name: ing.name,
            ingredientIds: new Set<string>(),
            seriesKeys: new Set<string>(),
            directTagIds: new Set<string>(),
            expandedTagIds: new Set<string>(),
            cfctClass: String(props?.cfct_class || ''),
          };
          foodIngStats.set(ing.name, stat);
        }
        stat.ingredientIds.add(ing.id);
        stat.seriesKeys.add(seriesKey);
        for (const tagId of directTags) {
          stat.directTagIds.add(tagId);
          stat.expandedTagIds.add(tagId);
          const parentId = tagById.get(tagId)?.parentId;
          if (parentId) stat.expandedTagIds.add(parentId);
        }

        // 统计肉类/水产正向筛选（肌肉肉块不含纯内脏；水产按鱼贝细分）
        const isOrgan = this.isOrganIngredient(ing.name, directTags, organTagId);
        if (!isOrgan && meatParentId) {
          for (const tagId of directTags) {
            const tag = tagById.get(tagId);
            if (tag && tag.parentId === meatParentId) {
              const set = meatSpeciesSeriesMap.get(tag.name) ?? new Set<string>();
              set.add(seriesKey);
              meatSpeciesSeriesMap.set(tag.name, set);
            }
          }
        }
        for (const seaDef of this.SEAFOOD_PROTEIN_DEFS) {
          if (
            this.matchesSeafoodKey(
              ing.name,
              directTags,
              seaDef.key,
              shellfishTagId,
            )
          ) {
            const set = seafoodSeriesMap.get(seaDef.key) ?? new Set<string>();
            set.add(seriesKey);
            seafoodSeriesMap.set(seaDef.key, set);
          }
        }
      }

      avoidTagsBySeries.set(seriesKey, seriesTagSet);
    }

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

    // 构建肉类/水产正向选项
    const MEAT_ORDER = ['猪肉', '牛肉', '鸡肉', '鸭肉', '兔肉', '火鸡肉', '鹿肉'];
    const meatOptions: ProteinFilterOption[] = Array.from(
      meatSpeciesSeriesMap.entries(),
    )
      .filter(([, seriesSet]) => seriesSet.size > 0)
      .map(([label, seriesSet]) => ({
        value: `meat:${label}`,
        label,
        group: 'meat' as const,
        count: seriesSet.size,
      }))
      .sort((a, b) => {
        const idxA = MEAT_ORDER.indexOf(a.label);
        const idxB = MEAT_ORDER.indexOf(b.label);
        if (idxA !== -1 || idxB !== -1) {
          return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
        }
        return b.count - a.count || a.label.localeCompare(b.label);
      });

    const seafoodOptions: ProteinFilterOption[] = this.SEAFOOD_PROTEIN_DEFS.map(
      (def) => ({
        value: `seafood:${def.key}`,
        label: def.label,
        group: 'seafood' as const,
        count: seafoodSeriesMap.get(def.key)?.size ?? 0,
      }),
    ).filter((opt) => opt.count > 0);

    const proteinOptions: ProteinFilterOption[] = [
      ...meatOptions,
      ...seafoodOptions,
    ];

    // 构建双层避开树（大类 + 动物全源 + 具体食物单品）
    const AVOID_GROUP_ORDER = [
      '肉类',
      '内脏',
      '水产',
      '薯类',
      '蛋类',
      '谷物',
      '豆类',
      '蔬菜',
      '菌藻',
      '水果',
      '坚果种子',
      '油脂',
      '调味',
    ];
    const AVOID_GROUP_DISPLAY_LABELS: Record<string, string> = {
      水产: '水产鱼贝',
      调味: '香料与调味',
    };
    const CFCT_TO_GROUP_NAME: Record<string, string> = {
      畜肉类及制品: '肉类',
      禽肉类及制品: '肉类',
      水产类: '水产',
      薯类及制品: '薯类',
      蛋类及制品: '蛋类',
      谷类及制品: '谷物',
      干豆类及制品: '豆类',
      蔬菜类及制品: '蔬菜',
      菌藻类: '菌藻',
      水果类及制品: '水果',
      坚果种子类: '坚果种子',
      油脂类: '油脂',
      调味品类: '调味',
    };

    const avoidById = new Map(avoid.map((opt) => [opt.value, opt]));
    const topAvoidTags = avoid
      .filter((opt) => !opt.parentId)
      .sort((a, b) => {
        const idxA = AVOID_GROUP_ORDER.indexOf(a.label);
        const idxB = AVOID_GROUP_ORDER.indexOf(b.label);
        return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
      });
    const topTagIdByName = new Map(topAvoidTags.map((t) => [t.label, t.value]));
    const itemsByGroupTagId = new Map<string, AvoidFoodItemOption[]>();
    for (const top of topAvoidTags) {
      itemsByGroupTagId.set(top.value, []);
    }

    // 统计哪些动物物种标签下存在内脏食材（用于自动标出「牛肉(含内脏)」）
    const speciesWithOrgan = new Set<string>();
    for (const stat of foodIngStats.values()) {
      const directList = Array.from(stat.directTagIds);
      const isOrgan = this.isOrganIngredient(stat.name, directList, organTagId);
      if (isOrgan && meatParentId) {
        for (const tid of directList) {
          if (tagById.get(tid)?.parentId === meatParentId) {
            speciesWithOrgan.add(tid);
          }
        }
      }

      // 决定该单品归属哪个一级大类（内脏单列到「内脏」组，不重复塞进「肉类」肉块列表）
      let targetGroupTagId: string | null = null;
      if (isOrgan && organTagId && itemsByGroupTagId.has(organTagId)) {
        targetGroupTagId = organTagId;
      } else {
        for (const groupName of AVOID_GROUP_ORDER) {
          if (groupName === '内脏') continue;
          const gid = topTagIdByName.get(groupName);
          if (gid && stat.expandedTagIds.has(gid)) {
            targetGroupTagId = gid;
            break;
          }
        }
        if (!targetGroupTagId) {
          for (const top of topAvoidTags) {
            if (stat.expandedTagIds.has(top.value)) {
              targetGroupTagId = top.value;
              break;
            }
          }
        }
        if (!targetGroupTagId && stat.cfctClass) {
          const fallbackName = CFCT_TO_GROUP_NAME[stat.cfctClass];
          if (fallbackName) {
            targetGroupTagId = topTagIdByName.get(fallbackName) ?? null;
          }
        }
      }

      if (targetGroupTagId && itemsByGroupTagId.has(targetGroupTagId)) {
        itemsByGroupTagId.get(targetGroupTagId)!.push({
          name: stat.name,
          ingredientIds: Array.from(stat.ingredientIds),
          count: stat.seriesKeys.size,
          tagIds: Array.from(stat.expandedTagIds),
        });
      }
    }

    const avoidGroups: AvoidGroupOption[] = topAvoidTags.map((top) => {
      const childIds = tagChildren.get(top.value) ?? [];
      const species: AvoidSpeciesOption[] = childIds
        .map((cid) => avoidById.get(cid))
        .filter((opt): opt is NonNullable<typeof opt> => Boolean(opt && opt.count > 0))
        .map((opt) => {
          let label = opt.label;
          if (top.label === '肉类' && speciesWithOrgan.has(opt.value)) {
            label = `${opt.label}(含内脏)`;
          } else if (top.label === '水产') {
            if (opt.label === '鱼') label = '全部鱼类';
            else if (opt.label === '贝甲') label = '全部贝类';
          }
          return {
            tagId: opt.value,
            label,
            rawLabel: opt.label,
            count: opt.count,
          };
        })
        .sort((a, b) => b.count - a.count || a.rawLabel.localeCompare(b.rawLabel));

      const items = (itemsByGroupTagId.get(top.value) ?? []).sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name),
      );

      return {
        tagId: top.value,
        label: AVOID_GROUP_DISPLAY_LABELS[top.label] || top.label,
        rawLabel: top.label,
        count: top.count,
        disabled: seriesTotal > 0 && top.count >= seriesTotal,
        species,
        items,
      };
    });

    return {
      lifeStages,
      healthTags,
      ingredientTags,
      ingredientGroups,
      mainProtein,
      proteinOptions,
      needs,
      avoid,
      avoidGroups,
      total: seriesTotal,
    };
  }

  private readonly SEAFOOD_PROTEIN_DEFS: ReadonlyArray<{
    key: string;
    label: string;
  }> = [
    { key: '三文鱼', label: '三文鱼' },
    { key: '青花鱼', label: '青花鱼' },
    { key: '鳕鱼', label: '鳕鱼' },
    { key: 'shellfish', label: '生蚝/青口贝' },
  ];

  private dedupeLatestPublicVersions<
    T extends {
      recipeId?: string | null;
      seriesId?: string | null;
      seriesLifeStage?: string | null;
      version?: number | null;
      createdAt?: Date | string | null;
    },
  >(recipes: T[]): T[] {
    const latest = new Map<string, T>();
    const unkeyed: T[] = [];
    for (const recipe of recipes) {
      let key = '';
      if (recipe.seriesId && recipe.seriesLifeStage) {
        key = `stage:${recipe.seriesId}:${recipe.seriesLifeStage}`;
      } else if (recipe.recipeId) {
        key = `recipe:${recipe.seriesId || ''}:${recipe.recipeId}`;
      }
      if (!key) {
        unkeyed.push(recipe);
        continue;
      }
      const prev = latest.get(key);
      if (!prev) {
        latest.set(key, recipe);
        continue;
      }
      const nextVer = Number(recipe.version ?? 0);
      const prevVer = Number(prev.version ?? 0);
      if (recipe.recipeId && prev.recipeId && recipe.recipeId === prev.recipeId) {
        if (nextVer !== prevVer) {
          if (nextVer > prevVer) latest.set(key, recipe);
          continue;
        }
      }
      const nextTime = recipe.createdAt
        ? recipe.createdAt instanceof Date
          ? recipe.createdAt.getTime()
          : new Date(recipe.createdAt).getTime()
        : 0;
      const prevTime = prev.createdAt
        ? prev.createdAt instanceof Date
          ? prev.createdAt.getTime()
          : new Date(prev.createdAt).getTime()
        : 0;
      if (nextTime !== prevTime) {
        if (nextTime > prevTime) latest.set(key, recipe);
      } else if (nextVer > prevVer) {
        latest.set(key, recipe);
      }
    }
    return [...Array.from(latest.values()), ...unkeyed];
  }

  private isOrganIngredient(
    name: string,
    tagIds: readonly string[],
    organTagId: string | null,
  ): boolean {
    if (organTagId && tagIds.includes(organTagId)) return true;
    // 已有明确非内脏分类标签（如菌藻「羊肚菌」、蔬菜等）时，不再用字面正则误覆盖
    if (tagIds.length > 0) return false;
    const raw = (name || '').trim();
    if (!raw) return false;
    if (/羊肚菌|牛油果|鸡毛菜|鸡心果|猪笼草/.test(raw)) return false;
    return /(牛|猪|鸡|鸭|羊|鹅|兔|鹿|火鸡)(肝|心|脾|胗|肾|肺|肠|肚|胃)/.test(
      raw,
    );
  }

  private matchesSeafoodKey(
    name: string,
    tagIds: readonly string[],
    seaKey: string,
    shellfishTagId: string | null,
  ): boolean {
    const n = name || '';
    if (seaKey === 'shellfish') {
      return Boolean(
        (shellfishTagId && tagIds.includes(shellfishTagId)) ||
          n.includes('生蚝') ||
          n.includes('青口贝') ||
          n.includes('牡蛎') ||
          n.includes('贻贝'),
      );
    }
    return n.includes(seaKey);
  }

  private async resolveMainProteinLabelBySeries(
    seriesIds: readonly string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (seriesIds.length === 0) return map;
    const kind = await this.prisma.recipeTaxonomyKind.findUnique({
      where: { code: 'MAIN_PROTEIN' },
      select: { id: true },
    });
    if (!kind) return map;
    const links = await this.prisma.recipeSeriesTaxonomy.findMany({
      where: { kindId: kind.id, seriesId: { in: [...seriesIds] } },
      select: {
        seriesId: true,
        node: { select: { name: true, status: true } },
      },
    });
    for (const link of links) {
      if (!link.node || link.node.status !== 'ACTIVE') continue;
      if (!map.has(link.seriesId)) {
        map.set(link.seriesId, this.getMainProteinLabel(link.node.name));
      }
    }
    return map;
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
   * 统计每个公开系列在 favorite_recipe 明细表中的真实独立收藏家长人数（按 userId 去重）。
   * 覆盖该系列下所有生命阶段及所有版本（含历史版本与待发布草稿版本）：
   *  - 优先在数据库层用单条 SQL `COUNT(DISTINCT f.user_id)` 分组聚合，避免把全量明细拉回内存；
   *  - 若处于未 mock `$queryRaw` 的单测环境，回退到 Prisma `findMany` + `Set` 去重；
   *  - 当测试桩连 `favoriteRecipe` 都未提供时返回 null，回退到字段累加。
   */
  private async buildSeriesDistinctFavoriteCountMap(
    recipes: Array<RecipeWithItems & { series?: { createdAt?: Date | string | null } | null }>,
    targetSeriesKeys?: ReadonlySet<string>,
  ): Promise<Map<string, number> | null> {
    const hasQueryRaw = typeof (this.prisma as any).$queryRaw === 'function';
    const hasFindMany =
      typeof this.prisma.favoriteRecipe?.findMany === 'function';
    if (!hasQueryRaw && !hasFindMany) {
      return null;
    }

    const seriesIds = new Set<string>();
    const standaloneBizIds = new Set<string>();
    const seriesKeyByBusinessRecipeId = new Map<string, string>();
    for (const recipe of recipes) {
      if (!recipe.recipeId) continue;
      const seriesKey = recipe.seriesId || recipe.recipeId;
      if (targetSeriesKeys && !targetSeriesKeys.has(seriesKey)) continue;
      seriesKeyByBusinessRecipeId.set(recipe.recipeId, seriesKey);
      if (recipe.seriesId) {
        seriesIds.add(recipe.seriesId);
      } else {
        standaloneBizIds.add(recipe.recipeId);
      }
    }
    const seriesIdList = Array.from(seriesIds);
    const standaloneBizIdList = Array.from(standaloneBizIds);
    if (seriesIdList.length === 0 && standaloneBizIdList.length === 0) {
      return new Map();
    }

    const distinctCounts = new Map<string, number>();
    for (const seriesKey of new Set(seriesKeyByBusinessRecipeId.values())) {
      distinctCounts.set(seriesKey, 0);
    }

    if (hasQueryRaw) {
      const whereParts: Prisma.Sql[] = [];
      if (seriesIdList.length > 0) {
        whereParts.push(Prisma.sql`r.series_id IN (${Prisma.join(seriesIdList)})`);
      }
      if (standaloneBizIdList.length > 0) {
        whereParts.push(
          Prisma.sql`(r.series_id IS NULL AND r.recipe_id IN (${Prisma.join(standaloneBizIdList)}))`,
        );
      }
      const whereSql = Prisma.join(whereParts, ' OR ');
      const rows = (await this.prisma.$queryRaw<
        Array<{ series_key: string; cnt: number | bigint }>
      >(
        Prisma.sql`
          SELECT COALESCE(r.series_id, r.recipe_id) AS series_key,
                 COUNT(DISTINCT f.user_id)::int AS cnt
          FROM favorite_recipe f
          INNER JOIN recipe r ON r.id = f.recipe_id
          WHERE ${whereSql}
          GROUP BY COALESCE(r.series_id, r.recipe_id)
        `,
      )) ?? [];
      for (const row of rows) {
        if (row?.series_key) {
          distinctCounts.set(row.series_key, Number(row.cnt ?? 0));
        }
      }
      return distinctCounts;
    }

    const orClauses: Prisma.RecipeWhereInput[] = [];
    if (seriesIdList.length > 0) {
      orClauses.push({ seriesId: { in: seriesIdList } });
    }
    if (standaloneBizIdList.length > 0) {
      orClauses.push({ recipeId: { in: standaloneBizIdList } });
    }
    const allVersionRows = await this.prisma.recipe.findMany({
      where: orClauses.length === 1 ? orClauses[0] : { OR: orClauses },
      select: { id: true, recipeId: true, seriesId: true },
    });

    const seriesKeyByInternalId = new Map<string, string>();
    for (const row of allVersionRows) {
      const seriesKey =
        row.seriesId || seriesKeyByBusinessRecipeId.get(row.recipeId);
      if (seriesKey) {
        seriesKeyByInternalId.set(row.id, seriesKey);
      }
    }
    for (const recipe of recipes) {
      const seriesKey = recipe.seriesId || recipe.recipeId;
      if (targetSeriesKeys && !targetSeriesKeys.has(seriesKey)) continue;
      if (recipe.id && !seriesKeyByInternalId.has(recipe.id)) {
        seriesKeyByInternalId.set(recipe.id, seriesKey);
      }
    }

    const allInternalIds = Array.from(seriesKeyByInternalId.keys());
    if (allInternalIds.length === 0) {
      return distinctCounts;
    }

    const favoriteRows = await this.prisma.favoriteRecipe.findMany({
      where: { recipeId: { in: allInternalIds } },
      select: { userId: true, recipeId: true },
    });

    const usersBySeries = new Map<string, Set<string>>();
    for (const row of favoriteRows) {
      const seriesKey = seriesKeyByInternalId.get(row.recipeId);
      if (!seriesKey || !row.userId) continue;
      let userSet = usersBySeries.get(seriesKey);
      if (!userSet) {
        userSet = new Set<string>();
        usersBySeries.set(seriesKey, userSet);
      }
      userSet.add(row.userId);
    }

    for (const [seriesKey, userSet] of usersBySeries.entries()) {
      distinctCounts.set(seriesKey, userSet.size);
    }
    return distinctCounts;
  }

  /**
   * 按系列（无系列则按 recipeId）聚合两项公开橱窗指标：
   *  1) 真实创建时间：取 `series.createdAt` 与该系列所有已公开版本 `createdAt` 中最早者，
   *     既保证新建系列按系列创建时间排最前，也让早期批量迁入系列表的老食谱维持最初诞生顺序，
   *     且后续改版/新增阶段/替换旧版时上新顺位永不漂移；
   *  2) 全阶段热度汇总（viewCount / favoriteCount / diyGenCount）：同一阶段（同 recipeId）
   *     浏览量与制作单数只取最新已公开版本再跨阶段累加；收藏数优先使用按家长去重后的真实明细人数。
   */
  private buildPublicSeriesAggregateMap(
    recipes: Array<RecipeWithItems & { series?: { createdAt?: Date | string | null } | null }>,
    distinctFavoriteCountBySeries?: Map<string, number> | null,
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
      const resolvedFavoriteCount = distinctFavoriteCountBySeries
        ? (distinctFavoriteCountBySeries.get(groupKey) ?? 0)
        : favoriteCount;
      result.set(groupKey, {
        sortCreatedAtMs: entry.sortCreatedAtMs,
        viewCount,
        favoriteCount: resolvedFavoriteCount,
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
