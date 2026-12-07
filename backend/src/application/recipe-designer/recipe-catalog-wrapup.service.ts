import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  RecipeDesignMode,
  RecipeSeriesStatus,
  RecipeStatus,
} from '@prisma/client';

import { PrismaService } from '../../infrastructure/prisma.service';
import { isCoverBadgeEligibleName } from '../../domain/recipe-designer/cover-badge-policy';
import {
  RECIPE_NAME_MAX_LENGTH,
  countRecipeNameLength,
} from '../../domain/recipe-designer/series-name';

function isTemporarySeriesName(name: string | null | undefined): boolean {
  const trimmed = String(name ?? '').trim();
  return !trimmed || /^未命名/.test(trimmed);
}
import {
  CATALOG_STAGE_DESIGN_ORDER,
  getSeriesLifeStageLabel,
} from '../../domain/recipe-designer/series-stage-template';
import { MAX_SERIES_COVER_BADGES } from './cover-badge-selection';
import {
  RecipeCopywritingService,
  type RecipeCopywritingFoodItem,
  type RecipeCopywritingSupplementItem,
} from './recipe-copywriting.service';
import { RecipeDesignerService } from './recipe-designer.service';
import {
  RecipeNamingService,
  type RecipeNamingFoodItem,
} from './recipe-naming.service';
import { SeriesCoverImageService } from './series-cover-image.service';

export type CatalogReleaseWrapupField =
  | 'name'
  | 'sellingPoint'
  | 'healthTags'
  | 'coverBadges'
  | 'coverImage';

const VALID_CATALOG_WRAPUP_FIELDS = new Set<CatalogReleaseWrapupField>([
  'name',
  'sellingPoint',
  'healthTags',
  'coverBadges',
  'coverImage',
]);

export interface GenerateSeriesCopywritingResult {
  sellingPoint: string;
  description: string;
  suggestedTags: string[];
  suggestedTagIds: string[];
  suggestedCoverBadgeIds: string[];
  basis: string;
  provider: string;
}

export interface AutofillSeriesReleaseOptions {
  /** 为 true 时按最新配方覆盖重写勾选字段；默认 false 仅补空缺/临时项 */
  overwrite?: boolean;
  /** 指定要生成的字段；不传时默认全部可补齐字段 */
  fields?: CatalogReleaseWrapupField[];
}

export interface AutofillSeriesReleaseResult {
  seriesId: string;
  name: string;
  sellingPoint: string | null;
  description: string | null;
  targetHealthTags: string[];
  badgeHealthTagIds: string[];
  coverImageUrl: string | null;
  filledFields: CatalogReleaseWrapupField[];
  skippedFields: CatalogReleaseWrapupField[];
  errors: Array<{
    field: CatalogReleaseWrapupField;
    message: string;
  }>;
  releaseDraftUpdatedAt: string | null;
}

interface RepresentativeSeriesFacts {
  recipeName: string;
  nutritionStandard: string;
  lifeStageLabels: string[];
  energyDensityKcalPerKg: number | null;
  moisturePercent: number | null;
  fatPercentDm: number | null;
  proteinPercentDm: number | null;
  foodItems: RecipeNamingFoodItem[];
  copywritingFoodItems: RecipeCopywritingFoodItem[];
  supplementItems: RecipeCopywritingSupplementItem[];
}

function isCatalogPlaceholderName(name: string | null | undefined): boolean {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return true;
  if (isTemporarySeriesName(trimmed)) return true;
  if (countRecipeNameLength(trimmed) > RECIPE_NAME_MAX_LENGTH) return true;
  return false;
}

function isSupplementItem(item: any): boolean {
  return (
    String(item?.ingredient?.type ?? '').toUpperCase() === 'SUPPLEMENT' ||
    String(item?.nutritionFood?.category ?? '').toUpperCase() === 'SUPPLEMENT'
  );
}

/**
 * 产品线（CATALOG）系列发布收尾编排服务（2026-12-07）：
 *
 * - `generateSeriesCopywriting`：面向产品线系列直接生成合规的一句话卖点、客观说明、
 *   推荐健康标签与合规封面角标（未上线前基于设计草稿也可直接生成）；
 * - `autofillSeriesRelease`：对标定制线「一键补齐 / 勾选重生成」，支持一次补齐
 *   产品线名称、一句话卖点、健康标签、封面角标与 AI 封面图（严格只生成 1 张），
 *   写入系列发布草稿而不直接覆盖线上。
 */
@Injectable()
export class RecipeCatalogWrapupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly designer: RecipeDesignerService,
    private readonly copywritingService: RecipeCopywritingService,
    @Optional()
    private readonly recipeNamingService?: RecipeNamingService,
    @Optional()
    private readonly seriesCoverImageService?: SeriesCoverImageService,
  ) {}

  async generateSeriesCopywriting(
    seriesId: string,
    access: Parameters<RecipeDesignerService['getSeriesReleaseReadiness']>[1],
    options?: { editInstruction?: string },
  ): Promise<GenerateSeriesCopywritingResult> {
    const readiness = await this.designer.getSeriesReleaseReadiness(
      seriesId,
      access,
    );
    const facts = await this.loadRepresentativeSeriesFacts(
      seriesId,
      readiness.name,
    );
    const leafTags = await this.loadLeafHealthTags();
    const allowedTagNames = leafTags.map((tag) => tag.name);

    const generated = await this.copywritingService.generate({
      recipeName: facts.recipeName,
      nutritionStandard: facts.nutritionStandard,
      lifeStageLabels: facts.lifeStageLabels,
      energyDensityKcalPerKg: facts.energyDensityKcalPerKg,
      moisturePercent: facts.moisturePercent,
      fatPercentDm: facts.fatPercentDm,
      proteinPercentDm: facts.proteinPercentDm,
      foodItems: facts.copywritingFoodItems,
      supplementItems: facts.supplementItems,
      currentSellingPoint: readiness.presentation.sellingPoint ?? null,
      allowedTags: allowedTagNames,
      editInstruction: options?.editInstruction ?? null,
    });

    const idByName = new Map(leafTags.map((tag) => [tag.name, tag.id]));
    const suggestedTagIds = Array.from(
      new Set(
        generated.suggestedTags
          .map((name) => idByName.get(name))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const suggestedCoverBadgeIds = Array.from(
      new Set(
        generated.suggestedTags
          .filter((name) => isCoverBadgeEligibleName(name))
          .map((name) => idByName.get(name))
          .filter((id): id is string => Boolean(id)),
      ),
    ).slice(0, MAX_SERIES_COVER_BADGES);

    return {
      ...generated,
      suggestedTagIds,
      suggestedCoverBadgeIds,
    };
  }

  async autofillSeriesRelease(
    seriesId: string,
    access: Parameters<RecipeDesignerService['getSeriesReleaseReadiness']>[1],
    options?: AutofillSeriesReleaseOptions,
  ): Promise<AutofillSeriesReleaseResult> {
    const readiness = await this.designer.getSeriesReleaseReadiness(
      seriesId,
      access,
    );
    const overwrite = options?.overwrite === true;
    const requestedList: CatalogReleaseWrapupField[] =
      Array.isArray(options?.fields) && options.fields.length > 0
        ? options.fields.filter((f): f is CatalogReleaseWrapupField =>
            VALID_CATALOG_WRAPUP_FIELDS.has(f),
          )
        : this.seriesCoverImageService
          ? ['name', 'sellingPoint', 'healthTags', 'coverBadges', 'coverImage']
          : ['name', 'sellingPoint', 'healthTags', 'coverBadges'];
    const requestedFields = new Set<CatalogReleaseWrapupField>(requestedList);

    const filledFields: CatalogReleaseWrapupField[] = [];
    const skippedFields: CatalogReleaseWrapupField[] = [];
    const errors: AutofillSeriesReleaseResult['errors'] = [];

    let currentName = String(readiness.name ?? '').trim();
    let currentSellingPoint = String(
      readiness.presentation.sellingPoint ?? '',
    ).trim() || null;
    let currentDescription: string | null = null;
    let currentHealthTags = [...(readiness.presentation.targetHealthTags ?? [])];
    let currentBadgeIds = [...(readiness.presentation.coverBadgeIds ?? [])];
    let currentCoverUrl = String(
      readiness.presentation.coverImageUrl ?? '',
    ).trim() || null;
    let latestDraftUpdatedAt: string | null =
      readiness.releaseDraft?.updatedAt ?? null;

    const facts = await this.loadRepresentativeSeriesFacts(
      seriesId,
      currentName,
    );

    // 1. 名称优先落入发布草稿，确保后续 AI 封面图和卖点能看到正式名称
    if (requestedFields.has('name')) {
      const shouldFillName = overwrite || isCatalogPlaceholderName(currentName);
      if (!shouldFillName) {
        skippedFields.push('name');
      } else {
        try {
          if (!this.recipeNamingService) {
            throw new BadRequestException('AI 命名服务暂未就绪');
          }
          const existingNames = await this.loadExistingCatalogSeriesNames(
            seriesId,
          );
          const namingRes = await this.recipeNamingService.generate({
            designMode: 'CATALOG',
            foodItems: facts.foodItems,
            energyDensityKcalPerKg: facts.energyDensityKcalPerKg,
            moisturePercent: facts.moisturePercent,
            proteinPercentDm: facts.proteinPercentDm,
            fatPercentDm: facts.fatPercentDm,
            lifeStageLabels: facts.lifeStageLabels,
            currentName: isCatalogPlaceholderName(currentName)
              ? null
              : currentName,
            existingNames,
          });
          const picked =
            namingRes.candidates.find(
              (c) => !c.duplicate && !c.complianceWarning,
            ) ??
            namingRes.candidates.find((c) => !c.complianceWarning) ??
            namingRes.candidates[0];
          if (!picked?.name) {
            throw new BadRequestException('AI 未返回可用产品线名称');
          }
          const savedName = await this.designer.saveSeriesReleaseDraft(
            seriesId,
            {
              expectedUpdatedAt: latestDraftUpdatedAt,
              name: picked.name,
            },
            access,
          );
          currentName = picked.name;
          latestDraftUpdatedAt = savedName.updatedAt ?? latestDraftUpdatedAt;
          filledFields.push('name');
        } catch (error) {
          errors.push({
            field: 'name',
            message: error instanceof Error ? error.message : '名称生成失败',
          });
        }
      }
    }

    // 2. 文案（卖点/标签/角标）与 AI 封面图（严格只生成 1 张）并行生成，彼此独立容错
    const needSellingPoint =
      requestedFields.has('sellingPoint') &&
      (overwrite || !currentSellingPoint);
    if (requestedFields.has('sellingPoint') && !needSellingPoint) {
      skippedFields.push('sellingPoint');
    }

    const needHealthTags =
      requestedFields.has('healthTags') &&
      (overwrite || currentHealthTags.length === 0);
    if (requestedFields.has('healthTags') && !needHealthTags) {
      skippedFields.push('healthTags');
    }

    const needCoverBadges =
      requestedFields.has('coverBadges') &&
      (overwrite || currentBadgeIds.length === 0);
    if (requestedFields.has('coverBadges') && !needCoverBadges) {
      skippedFields.push('coverBadges');
    }

    const needCopywriting =
      needSellingPoint || needHealthTags || needCoverBadges;

    const needCoverImage =
      requestedFields.has('coverImage') && (overwrite || !currentCoverUrl);
    if (requestedFields.has('coverImage') && !needCoverImage) {
      skippedFields.push('coverImage');
    }

    const [copyResult, coverResult] = await Promise.all([
      needCopywriting
        ? (async (): Promise<
            | { ok: true; data: GenerateSeriesCopywritingResult }
            | { ok: false; message: string }
          > => {
            try {
              const data = await this.generateSeriesCopywriting(
                seriesId,
                access,
              );
              return { ok: true, data };
            } catch (error) {
              return {
                ok: false,
                message:
                  error instanceof Error ? error.message : '文案与标签生成失败',
              };
            }
          })()
        : Promise.resolve(null),

      needCoverImage
        ? (async (): Promise<
            { ok: true; url: string } | { ok: false; message: string }
          > => {
            if (!this.seriesCoverImageService) {
              return { ok: false, message: 'AI 封面生成服务暂未就绪' };
            }
            try {
              // 老板 2026-12-07 确认口径：一键补齐时，封面图只生成 1 张
              const generated =
                await this.seriesCoverImageService.generateForSeries(seriesId, {
                  variants: 1,
                });
              const url = String(
                generated?.url ?? generated?.candidates?.[0]?.url ?? '',
              ).trim();
              if (!url) {
                throw new Error('AI 封面未返回有效图片地址');
              }
              return { ok: true, url };
            } catch (error) {
              return {
                ok: false,
                message:
                  error instanceof Error ? error.message : 'AI 封面生成失败',
              };
            }
          })()
        : Promise.resolve(null),
    ]);

    const patch: {
      sellingPoint?: string;
      targetHealthTags?: string[];
      badgeHealthTagIds?: string[];
      coverImageUrl?: string;
    } = {};

    if (copyResult) {
      if (!copyResult.ok) {
        if (needSellingPoint) {
          errors.push({ field: 'sellingPoint', message: copyResult.message });
        }
        if (needHealthTags) {
          errors.push({ field: 'healthTags', message: copyResult.message });
        }
        if (needCoverBadges) {
          errors.push({ field: 'coverBadges', message: copyResult.message });
        }
      } else {
        currentDescription = copyResult.data.description || null;
        if (needSellingPoint && copyResult.data.sellingPoint) {
          patch.sellingPoint = copyResult.data.sellingPoint;
          currentSellingPoint = copyResult.data.sellingPoint;
          filledFields.push('sellingPoint');
        }
        if (needHealthTags) {
          if (copyResult.data.suggestedTagIds.length > 0) {
            patch.targetHealthTags = copyResult.data.suggestedTagIds;
            currentHealthTags = copyResult.data.suggestedTagIds;
            filledFields.push('healthTags');
          } else {
            skippedFields.push('healthTags');
          }
        }
        if (needCoverBadges) {
          if (copyResult.data.suggestedCoverBadgeIds.length > 0) {
            patch.badgeHealthTagIds = copyResult.data.suggestedCoverBadgeIds;
            currentBadgeIds = copyResult.data.suggestedCoverBadgeIds;
            filledFields.push('coverBadges');
          } else {
            skippedFields.push('coverBadges');
          }
        }
      }
    }

    if (coverResult) {
      if (!coverResult.ok) {
        errors.push({ field: 'coverImage', message: coverResult.message });
      } else {
        patch.coverImageUrl = coverResult.url;
        currentCoverUrl = coverResult.url;
        filledFields.push('coverImage');
      }
    }

    if (Object.keys(patch).length > 0) {
      const saved = await this.designer.saveSeriesReleaseDraft(
        seriesId,
        {
          expectedUpdatedAt: latestDraftUpdatedAt,
          ...patch,
        },
        access,
      );
      latestDraftUpdatedAt = saved.updatedAt ?? latestDraftUpdatedAt;
    }

    return {
      seriesId,
      name: currentName,
      sellingPoint: currentSellingPoint,
      description: currentDescription,
      targetHealthTags: currentHealthTags,
      badgeHealthTagIds: currentBadgeIds,
      coverImageUrl: currentCoverUrl,
      filledFields,
      skippedFields,
      errors,
      releaseDraftUpdatedAt: latestDraftUpdatedAt,
    };
  }

  private async loadLeafHealthTags(): Promise<
    Array<{ id: string; name: string }>
  > {
    const all = await this.prisma.recipeHealthTag.findMany({
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, parentId: true },
    });
    const parentIds = new Set(
      all
        .map((tag) => tag.parentId)
        .filter((id): id is string => Boolean(id)),
    );
    return all
      .filter((tag) => !parentIds.has(tag.id))
      .map((tag) => ({ id: tag.id, name: tag.name }));
  }

  private async loadExistingCatalogSeriesNames(
    excludeSeriesId: string,
  ): Promise<string[]> {
    const rows = await this.prisma.recipeSeries.findMany({
      where: {
        id: { not: excludeSeriesId },
        designMode: RecipeDesignMode.CATALOG,
        status: RecipeSeriesStatus.ACTIVE,
        deletedAt: null,
      },
      select: { name: true },
      take: 200,
    });
    return rows
      .map((row) => String(row.name ?? '').trim())
      .filter((name) => name.length > 0 && !isTemporarySeriesName(name));
  }

  private async loadRepresentativeSeriesFacts(
    seriesId: string,
    seriesName: string,
  ): Promise<RepresentativeSeriesFacts> {
    const [drafts, recipes] = await Promise.all([
      this.prisma.designRecipe.findMany({
        where: { seriesId },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          seriesLifeStage: true,
          nutritionStandard: true,
          energyDensityKcalPerKg: true,
          calculatedNutrition: true,
          items: {
            orderBy: { sortOrder: 'asc' },
            select: {
              weightG: true,
              ratioPercent: true,
              supplementTargets: true,
              ingredient: { select: { name: true, type: true } },
              nutritionFood: {
                select: {
                  displayNameZh: true,
                  name: true,
                  category: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.recipe.findMany({
        where: {
          seriesId,
          status: { in: [RecipeStatus.PUBLIC, RecipeStatus.DRAFT] },
        },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          seriesLifeStage: true,
          nutritionStandard: true,
          energyDensityKcalPerKg: true,
          nutritionDetailedData: true,
          items: {
            orderBy: { sortOrder: 'asc' },
            select: {
              exampleWeight: true,
              ratioPercent: true,
              supplementTargets: true,
              ingredient: { select: { name: true, type: true } },
              nutritionFood: {
                select: {
                  displayNameZh: true,
                  name: true,
                  category: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const nonEmptyDrafts = drafts.filter((d) => d.items.length > 0);
    const nonEmptyRecipes = recipes.filter((r) => r.items.length > 0);

    const pickByPriority = <T extends { seriesLifeStage: string | null }>(
      list: T[],
    ): T | null => {
      for (const stage of CATALOG_STAGE_DESIGN_ORDER) {
        const hit = list.find((item) => item.seriesLifeStage === stage);
        if (hit) return hit;
      }
      return list[0] ?? null;
    };

    const chosenDraft = pickByPriority(nonEmptyDrafts);
    const chosenRecipe = chosenDraft ? null : pickByPriority(nonEmptyRecipes);
    if (!chosenDraft && !chosenRecipe) {
      throw new BadRequestException(
        '这个系列还没有任何已配原料的阶段，无法生成 AI 展示资料',
      );
    }

    const stageCodes = Array.from(
      new Set(
        [
          ...nonEmptyDrafts.map((d) => d.seriesLifeStage),
          ...nonEmptyRecipes.map((r) => r.seriesLifeStage),
        ].filter((code): code is string => Boolean(code)),
      ),
    );
    const lifeStageLabels =
      stageCodes.length > 0
        ? stageCodes.map((code) => getSeriesLifeStageLabel(code))
        : ['成犬维持'];

    const rawItems: any[] = chosenDraft
      ? chosenDraft.items
      : (chosenRecipe?.items ?? []);
    const foodRaw = rawItems.filter((item) => !isSupplementItem(item));
    const suppRaw = rawItems.filter((item) => isSupplementItem(item));
    const sortedFoods = [...foodRaw].sort(
      (a, b) =>
        Number(b.weightG ?? b.exampleWeight ?? b.ratioPercent ?? 0) -
        Number(a.weightG ?? a.exampleWeight ?? a.ratioPercent ?? 0),
    );
    const totalFoodWeight = sortedFoods.reduce(
      (sum, item) =>
        sum +
        Math.max(
          0,
          Number(item.weightG ?? item.exampleWeight ?? item.ratioPercent ?? 0),
        ),
      0,
    );

    const foodItems: RecipeNamingFoodItem[] = sortedFoods
      .slice(0, 10)
      .map((item) => {
        const name = String(
          item.ingredient?.name ||
            item.nutritionFood?.displayNameZh ||
            item.nutritionFood?.name ||
            '',
        ).trim();
        const weight = Math.max(
          0,
          Number(item.weightG ?? item.exampleWeight ?? item.ratioPercent ?? 0),
        );
        return {
          name,
          ratio: totalFoodWeight > 0 ? weight / totalFoodWeight : null,
          category: item.nutritionFood?.category ?? null,
        };
      })
      .filter((item) => item.name.length > 0 && item.name !== '水');

    if (foodItems.length === 0) {
      throw new BadRequestException('系列缺少有效食品类原料，无法生成展示资料');
    }

    const copywritingFoodItems: RecipeCopywritingFoodItem[] = foodItems.map(
      (item) => ({
        name: item.name,
        ratio: item.ratio,
      }),
    );

    const supplementItems: RecipeCopywritingSupplementItem[] = suppRaw
      .map((item) => {
        const name = String(
          item.ingredient?.name ||
            item.nutritionFood?.displayNameZh ||
            item.nutritionFood?.name ||
            '',
        ).trim();
        const targets = Array.isArray(item.supplementTargets)
          ? (item.supplementTargets as Array<Record<string, any>>)
          : [];
        const targetLabels = targets
          .map((t) => String(t?.label ?? t?.fieldPath ?? '').trim())
          .filter(Boolean);
        return {
          name,
          targetText: targetLabels.length
            ? `补充 ${targetLabels.join(' / ')}`
            : '基础微量营养补充',
        };
      })
      .filter((item) => item.name.length > 0);

    // 提取水分与干物质蛋白/脂肪（供命名低脂判断与文案参考）
    let moisturePercent: number | null = null;
    let fatPercentDm: number | null = null;
    let proteinPercentDm: number | null = null;
    const calc = (chosenDraft?.calculatedNutrition ?? null) as Record<
      string,
      any
    > | null;
    const detailed = (chosenRecipe?.nutritionDetailedData ?? null) as Record<
      string,
      any
    > | null;
    const summary = (detailed?.summary ?? detailed ?? null) as Record<
      string,
      any
    > | null;
    if (calc?.macroMetrics) {
      const m = calc.macroMetrics;
      moisturePercent = Number.isFinite(Number(m?.moisture?.asFedPercent))
        ? Number(m.moisture.asFedPercent)
        : null;
      fatPercentDm = Number.isFinite(Number(m?.crudeFat?.dryMatterPercent))
        ? Number(m.crudeFat.dryMatterPercent)
        : null;
      proteinPercentDm = Number.isFinite(
        Number(m?.crudeProtein?.dryMatterPercent),
      )
        ? Number(m.crudeProtein.dryMatterPercent)
        : null;
    } else if (summary) {
      moisturePercent = Number.isFinite(Number(summary.moisture_pct))
        ? Number(summary.moisture_pct)
        : null;
      fatPercentDm = Number.isFinite(Number(summary.fat_dm_pct))
        ? Number(summary.fat_dm_pct)
        : null;
      proteinPercentDm = Number.isFinite(Number(summary.protein_dm_pct))
        ? Number(summary.protein_dm_pct)
        : null;
    }

    return {
      recipeName: seriesName || '产品线食谱',
      nutritionStandard:
        chosenDraft?.nutritionStandard ??
        chosenRecipe?.nutritionStandard ??
        'FEDIAF_2025',
      lifeStageLabels,
      energyDensityKcalPerKg:
        chosenDraft?.energyDensityKcalPerKg ??
        chosenRecipe?.energyDensityKcalPerKg ??
        null,
      moisturePercent,
      fatPercentDm,
      proteinPercentDm,
      foodItems,
      copywritingFoodItems,
      supplementItems,
    };
  }
}
