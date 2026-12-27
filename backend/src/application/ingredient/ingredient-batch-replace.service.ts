import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { IngredientType, Prisma } from '@prisma/client';
import { FEDIAF_TARGET_PROVIDER } from '../recipe-designer/fediaf-target-provider';
import type { FediafTargetProvider } from '../recipe-designer/fediaf-target-provider';
import { RecipeDesignerService } from '../recipe-designer/recipe-designer.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { assessRecipeDraft } from '../../domain/recipe-designer/recipe-assessment';
import type { DesignRecipeAssessmentResult } from '../../domain/recipe-designer/recipe-assessment';
import type {
  DesignRecipeAssessmentItemInput,
  FediafDogScenarioCode,
} from '../../domain/recipe-designer/types';
import {
  buildPublishedNutritionDetailedData,
  type PublishedReportItemInput,
} from '../../domain/recipe-designer/published-nutrition-report';
import { calculateSupplementDose } from '../../domain/ingredient/supplement-targets';
import { resolveSupplementTargetField } from '../../domain/ingredient/supplement-target-mapping';
import {
  listDerivedNutritionFields,
} from '../../domain/ingredient/nutrition-field-catalog';
import { readProfileFieldAmount } from '../../domain/recipe-designer/nutrition-profile-reader';
import { mapSeriesLifeStageToScenario } from '../../domain/recipe/recipe-series';
import { normalizeNutritionProfile } from '../../domain/ingredient/nutrition-profile.utils';
import { nutritionDataToNutritionProfile } from '../../application/nutrition-standard/nutrient-value-resolver';
import type { NutritionProfile, SupplementTarget } from '../../domain/ingredient/types';
import type { NutritionDetailedData } from '../../domain/recipe/types';

const REPLACE_REPORT_SOURCE = 'BATCH_INGREDIENT_REPLACE';
const REPORT_STANDARD = 'FEDIAF_2025';

const VALID_SCENARIOS = new Set<FediafDogScenarioCode>([
  'EARLY_GROWTH_REPRODUCTION',
  'REPRODUCTION',
  'LATE_GROWTH',
  'ADULT_MER_110',
  'ADULT_MER_95',
]);

const LEGACY_LIFE_STAGE_TO_SCENARIO: Record<string, FediafDogScenarioCode> = {
  PUPPY_UNDER_14_WEEKS: 'EARLY_GROWTH_REPRODUCTION',
  PUPPY_14_WEEKS_PLUS: 'LATE_GROWTH',
  HIGH_ACTIVITY_ADULT: 'ADULT_MER_110',
  LOW_ACTIVITY_ADULT_OR_SENIOR: 'ADULT_MER_95',
  REPRODUCTION: 'REPRODUCTION',
};

export interface AffectedRecipeItem {
  recipeItemId: string;
  sortOrder: number;
  ratioPercent: number | null;
  exampleWeight: number | null;
  nutrientTargetKey: string | null;
  nutrientTargetValue: number | null;
  supplementTargets: SupplementTarget[] | null;
}

export interface AffectedRecipeInfo {
  recipeId: string;
  recipeName: string;
  version: number;
  status: string;
  seriesName: string | null;
  seriesLifeStage: string | null;
  nutritionStandard: string;
  hasNutritionReport: boolean;
  reportScenario: string | null;
  items: AffectedRecipeItem[];
}

export interface BatchReplaceItemOverride {
  recipeItemId: string;
  /** 食材类：每份食谱克数（优先） */
  exampleWeight?: number;
  /** 食材类：比例百分比（exampleWeight 未提供时使用） */
  ratioPercent?: number;
  /** 补剂类：营养目标值 */
  nutrientTargetValue?: number;
}

export interface BatchReplacePreviewRecipeResult {
  recipeId: string;
  recipeName: string;
  ok: boolean;
  warnings: string[];
  scenario: string;
  before: Record<string, number | null> | null;
  after: Record<string, number | null> | null;
  afterEnergyDensityKcalPerKg: number | null;
  supplementDoses: Array<{
    recipeItemId: string;
    amount: number;
    unit: string;
  }>;
  replacedItems: ReplacedItemCompare[];
}

/**
 * 被替换原料项在替换前后的用量对比（预览用）。
 * - 食材：对比每份克数 / 比例
 * - 补剂：对比理论添加量（按营养目标 + 各自浓度换算）
 */
export interface ReplacedItemCompare {
  recipeItemId: string;
  kind: 'FOOD' | 'SUPPLEMENT';
  beforeName: string;
  beforeWeightG: number | null;
  beforeRatioPercent: number | null;
  beforeDoseAmount: number | null;
  beforeDoseUnit: string | null;
  afterName: string;
  afterWeightG: number | null;
  afterRatioPercent: number | null;
  afterDoseAmount: number | null;
  afterDoseUnit: string | null;
}

export interface BatchReplaceExecuteRecipeResult {
  recipeId: string;
  recipeName: string;
  ok: boolean;
  versionBefore: number;
  versionAfter: number;
  warnings: string[];
}

interface LoadedRecipe {
  id: string;
  recipeId: string;
  name: string;
  version: number;
  status: string;
  nutritionStandard: string;
  energyDensityKcalPerKg: number;
  seriesLifeStage: string | null;
  sourceDesignRecipeId?: string | null;
  applicableLifeStages: Prisma.JsonValue;
  nutritionDetailedData: Prisma.JsonValue;
  series: { name: string } | null;
  items: Array<{
    id: string;
    recipeVersion: number;
    ingredientId: string;
    nutritionFoodId: string | null;
    preparationMethod: string | null;
    ratioPercent: number | null;
    nutrientTargetKey: string | null;
    nutrientTargetValue: number | null;
    supplementTargets: Prisma.JsonValue;
    sortOrder: number;
    exampleWeight: number | null;
    ingredient: {
      id: string;
      name: string;
      type: IngredientType;
      brand: string | null;
      productModel: string | null;
      baseUnit?: string | null;
      unitDisplayLabel: string | null;
      purchaseUnit: string;
      nutritionProfile: Prisma.JsonValue;
      properties: Prisma.JsonValue;
    };
    nutritionFood: {
      id: string;
      name: string;
      displayNameZh: string | null;
      nutritionData: Prisma.JsonValue;
    } | null;
    supplementAlternatives: Array<{
      id: string;
      alternativeIngredientId: string;
      sortOrder: number;
      isActive: boolean;
    }>;
  }>;
}

interface IngredientOption {
  id: string;
  name: string;
  type: IngredientType;
  brand: string | null;
  productModel: string | null;
  baseUnit?: string | null;
  unitDisplayLabel: string | null;
  purchaseUnit: string;
  nutritionProfile: Prisma.JsonValue;
  properties: Prisma.JsonValue;
  primaryNutritionFoodId: string | null;
  primaryNutritionFoodName: string | null;
  primaryNutritionFoodData: Prisma.JsonValue | null;
}

@Injectable()
export class IngredientBatchReplaceService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FEDIAF_TARGET_PROVIDER)
    private readonly targetProvider: FediafTargetProvider,
    @Optional()
    private readonly recipeDesignerService?: RecipeDesignerService,
  ) {}

  async getAffectedRecipes(ingredientId: string): Promise<AffectedRecipeInfo[]> {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: { id: true, name: true },
    });
    if (!ingredient) {
      throw new NotFoundException(`原料不存在: ${ingredientId}`);
    }

    // 先找出任一版本仍引用该原料的逻辑食谱（recipeId 集合）
    const affectedLogicIds = (
      await this.prisma.recipe.findMany({
        where: { items: { some: { ingredientId } } },
        select: { recipeId: true },
        distinct: ['recipeId'],
      })
    ).map((r) => r.recipeId);

    // 查询这些逻辑食谱的【全部版本行】（不按是否含该原料过滤）。
    // 不能直接 where items.some，否则某逻辑食谱的“最新版本”若已不引用该原料，
    // 就不会被查到，去重时会误把“仍含旧原料的历史版本”当成最新版。
    const recipes = await this.prisma.recipe.findMany({
      where: {
        recipeId: { in: affectedLogicIds },
      },
      include: {
        series: { select: { name: true } },
        items: {
          where: { ingredientId },
          orderBy: { sortOrder: 'asc' },
        },
      },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    });

    // 同一逻辑食谱（recipeId）在同一种状态下可能存在多个版本行。
    // 这里每个「逻辑食谱 + 状态」只保留最新版本，避免列表重复，也避免执行时
    // update version 撞上已存在的下一个版本。注意：不能只按 recipeId 去重，
    // 否则当某逻辑食谱的“最新含原料版本”是草稿时，它已发布的版本会被整个丢掉。
    const latestByLogicStatus = new Map<
      string,
      (typeof recipes)[number]
    >();
    for (const recipe of recipes) {
      const key = `${recipe.recipeId}::${recipe.status}`;
      const existing = latestByLogicStatus.get(key);
      if (!existing || recipe.version > existing.version) {
        latestByLogicStatus.set(key, recipe);
      }
    }
    // 只保留“最新版本仍引用该原料”的食谱。
    // 若某逻辑食谱的最新版本已替换、不再引用该原料（items 为空），
    // 说明它已处理完成，仅历史版本残留旧原料，不应再列入待替换清单。
    const deduped = Array.from(latestByLogicStatus.values()).filter(
      (recipe) => recipe.items.length > 0,
    );

    return deduped.map((recipe) => ({
      recipeId: recipe.id,
      recipeName: recipe.name,
      version: recipe.version,
      status: recipe.status,
      seriesName: recipe.series?.name ?? null,
      seriesLifeStage: recipe.seriesLifeStage,
      nutritionStandard: recipe.nutritionStandard,
      hasNutritionReport: isNonNullJson(recipe.nutritionDetailedData),
      reportScenario: this.readReportScenario(recipe.nutritionDetailedData),
      items: recipe.items.map((item) => ({
        recipeItemId: item.id,
        sortOrder: item.sortOrder,
        ratioPercent: item.ratioPercent,
        exampleWeight: item.exampleWeight,
        nutrientTargetKey: item.nutrientTargetKey,
        nutrientTargetValue: item.nutrientTargetValue,
        supplementTargets: parseSupplementTargets(item.supplementTargets),
      })),
    }));
  }

  async previewReplace(input: {
    fromIngredientId: string;
    toIngredientId: string;
    recipeIds: string[];
    itemOverrides?: BatchReplaceItemOverride[];
  }): Promise<BatchReplacePreviewRecipeResult[]> {
    const context = await this.loadReplaceContext(
      input.fromIngredientId,
      input.toIngredientId,
      input.recipeIds,
    );
    const overrideById = new Map(
      (input.itemOverrides ?? []).map((override) => [
        override.recipeItemId,
        override,
      ]),
    );
    const targetsCache = new Map<
      FediafDogScenarioCode,
      Awaited<ReturnType<FediafTargetProvider['getTargets']>>
    >();

    const results: BatchReplacePreviewRecipeResult[] = [];
    for (const recipe of context.recipes) {
      const scenario = this.resolveScenario(recipe);
      const warnings: string[] = [];
      this.appendStandardWarning(recipe, warnings);

      const targets = await this.resolveEffectiveTargetsForRecipe(
        recipe,
        scenario,
        targetsCache,
      );
      const build = this.buildAssessmentItems(
        recipe,
        context.fromIngredient.id,
        context.toIngredient,
        overrideById,
        warnings,
      );

      if (build.items.length === 0) {
        results.push({
          recipeId: recipe.id,
          recipeName: recipe.name,
          ok: false,
          warnings: [...warnings, '替换后没有可参与营养计算的原料项'],
          scenario,
          before: extractSummary(recipe.nutritionDetailedData),
          after: null,
          afterEnergyDensityKcalPerKg: null,
          supplementDoses: build.supplementDoses,
          replacedItems: build.replacedItems,
        });
        continue;
      }

      let assessment: DesignRecipeAssessmentResult;
      try {
        assessment = assessRecipeDraft({
          scenario,
          targets,
          items: build.items,
        });
      } catch (error) {
        warnings.push(`营养评估失败：${errorMessage(error)}`);
        results.push({
          recipeId: recipe.id,
          recipeName: recipe.name,
          ok: false,
          warnings,
          scenario,
          before: extractSummary(recipe.nutritionDetailedData),
          after: null,
          afterEnergyDensityKcalPerKg: null,
          supplementDoses: build.supplementDoses,
          replacedItems: build.replacedItems,
        });
        continue;
      }

      const report = buildPublishedNutritionDetailedData({
        items: build.reportItems,
        assessment,
        scenario,
        standard: REPORT_STANDARD,
        source: REPLACE_REPORT_SOURCE,
      });

      const afterSummary = summaryFromReport(report);
      if (afterSummary === null) {
        warnings.push(
          '该食谱原料的营养数据缺失较多，替换后无法重算营养报告（替换仍会执行，原报告保持不变）',
        );
      }

      results.push({
        recipeId: recipe.id,
        recipeName: recipe.name,
        ok: true,
        warnings,
        scenario,
        before: extractSummary(recipe.nutritionDetailedData),
        after: afterSummary,
        afterEnergyDensityKcalPerKg:
          assessment.energyDensityKcalPerKg ?? null,
        supplementDoses: build.supplementDoses,
        replacedItems: build.replacedItems,
      });
    }

    return results;
  }

  async executeReplace(input: {
    fromIngredientId: string;
    toIngredientId: string;
    recipeIds: string[];
    itemOverrides?: BatchReplaceItemOverride[];
  }): Promise<BatchReplaceExecuteRecipeResult[]> {
    const context = await this.loadReplaceContext(
      input.fromIngredientId,
      input.toIngredientId,
      input.recipeIds,
    );
    const overrideById = new Map(
      (input.itemOverrides ?? []).map((override) => [
        override.recipeItemId,
        override,
      ]),
    );
    const targetsCache = new Map<
      FediafDogScenarioCode,
      Awaited<ReturnType<FediafTargetProvider['getTargets']>>
    >();

    // ---------------------------------------------------------------
    // 阶段一（事务外）：对每个食谱做评估与报告构建，生成写库计划。
    // 评估/构建是纯计算（结果已由 context 加载），放在事务外可显著缩短
    // 事务时间，避免批量替换超过事务超时（Transaction API error）。
    // ---------------------------------------------------------------
    interface RecipeWritePlan {
      recipeId: string;
      recipeName: string;
      recipe: (typeof context.recipes)[number];
      newVersion: number;
      report: NutritionDetailedData | null;
      newEnergyDensity: number | null;
      warnings: string[];
      rebuildItems: Array<{
        id: string;
        recipeId: string;
        recipeVersion: number;
        ingredientId: string;
        nutritionFoodId: string | null;
        preparationMethod: string | null;
        ratioPercent: number | null;
        nutrientTargetKey: string | null;
        nutrientTargetValue: number | null;
        supplementTargets: Prisma.InputJsonValue | undefined;
        sortOrder: number;
        exampleWeight: number | null;
      }>;
      rebuildAlternatives: Array<{
        id: string;
        recipeItemId: string;
        alternativeIngredientId: string;
        sortOrder: number;
        isActive: boolean;
      }>;
    }

    const plans: RecipeWritePlan[] = [];
    for (const recipe of context.recipes) {
      const warnings: string[] = [];
      this.appendStandardWarning(recipe, warnings);
      const scenario = this.resolveScenario(recipe);
      const targets = await this.resolveEffectiveTargetsForRecipe(
        recipe,
        scenario,
        targetsCache,
      );

      // 计算替换后的评估项（含补剂新剂量），为报告重算做准备
      const build = this.buildAssessmentItems(
        recipe,
        context.fromIngredient.id,
        context.toIngredient,
        overrideById,
        warnings,
      );

      let report: NutritionDetailedData | null = null;
      let newEnergyDensity: number | null = null;

      if (build.items.length > 0) {
        try {
          const assessment = assessRecipeDraft({
            scenario,
            targets,
            items: build.items,
          });
          report = buildPublishedNutritionDetailedData({
            items: build.reportItems,
            assessment,
            scenario,
            standard: REPORT_STANDARD,
            source: REPLACE_REPORT_SOURCE,
          });
          newEnergyDensity = assessment.energyDensityKcalPerKg ?? null;
          if (summaryFromReport(report) === null) {
            warnings.push(
              '该食谱原料的营养数据缺失较多，本次替换未覆盖原营养报告',
            );
            report = null;
            newEnergyDensity = null;
          }
        } catch (error) {
          throw new BadRequestException(
            `食谱「${recipe.name}」营养报告重算失败，本次替换已回滚：${errorMessage(error)}`,
          );
        }
      } else {
        throw new BadRequestException(
          `食谱「${recipe.name}」替换后没有可参与营养计算的原料项，本次替换已回滚。`,
        );
      }

      const newVersion = recipe.version + 1;

      // 重建原料项（替换原料引用 + 可选用量覆盖）
      const rebuildItems = recipe.items.map((item) => {
        const override = overrideById.get(item.id);
        const replaced = item.ingredientId === context.fromIngredient.id;
        const isSupplement =
          item.ingredient.type === IngredientType.SUPPLEMENT;

        const exampleWeight =
          replaced && override?.exampleWeight !== undefined
            ? override.exampleWeight
            : item.exampleWeight;
        const ratioPercent =
          replaced && isSupplement
            ? null
            : replaced && override
              ? resolveOverrideRatio(override, recipe, context.fromIngredient.id)
              : item.ratioPercent;
        const nutrientTargetValue =
          replaced && override?.nutrientTargetValue !== undefined
            ? override.nutrientTargetValue
            : item.nutrientTargetValue;

        return {
          id: item.id,
          recipeId: recipe.recipeId,
          recipeVersion: newVersion,
          ingredientId: replaced
            ? context.toIngredient.id
            : item.ingredientId,
          nutritionFoodId: replaced
            ? (context.toIngredient.primaryNutritionFoodId ??
              item.nutritionFoodId)
            : item.nutritionFoodId,
          preparationMethod: item.preparationMethod,
          ratioPercent,
          nutrientTargetKey: item.nutrientTargetKey,
          nutrientTargetValue,
          supplementTargets: item.supplementTargets as
            | Prisma.InputJsonValue
            | undefined,
          sortOrder: item.sortOrder,
          exampleWeight,
        };
      });

      // 重建替代补剂（排除引用旧原料的配置）
      const rebuildAlternatives: Array<{
        id: string;
        recipeItemId: string;
        alternativeIngredientId: string;
        sortOrder: number;
        isActive: boolean;
      }> = [];
      for (const item of recipe.items) {
        for (const alternative of item.supplementAlternatives ?? []) {
          if (
            alternative.alternativeIngredientId === context.fromIngredient.id
          ) {
            continue;
          }
          rebuildAlternatives.push({
            id: alternative.id,
            recipeItemId: item.id,
            alternativeIngredientId: alternative.alternativeIngredientId,
            sortOrder: alternative.sortOrder,
            isActive: alternative.isActive,
          });
        }
      }

      plans.push({
        recipeId: recipe.id,
        recipeName: recipe.name,
        recipe,
        newVersion,
        report,
        newEnergyDensity,
        warnings,
        rebuildItems,
        rebuildAlternatives,
      });
    }

    // ---------------------------------------------------------------
    // 阶段二（事务内）：只做写库，尽量快，避免事务超时。
    // ---------------------------------------------------------------
    return this.prisma.$transaction(
      async (tx) => {
        const results: BatchReplaceExecuteRecipeResult[] = [];

      for (const plan of plans) {
        const { recipe, newVersion, warnings } = plan;

        // 1. 删除旧版本原料项（替代补剂配置随原料项级联删除）
        await tx.recipeItem.deleteMany({
          where: {
            recipeId: recipe.recipeId,
            recipeVersion: recipe.version,
          },
        });

        // 0. 清空可能存在的目标版本行，避免 (recipe_id, version) 唯一约束冲突。
        await tx.recipe.deleteMany({
          where: {
            recipeId: recipe.recipeId,
            version: newVersion,
          },
        });

        // 2. 升版本 + 写回营养报告
        await tx.recipe.update({
          where: { id: recipe.id },
          data: {
            version: newVersion,
            ...(plan.report !== null
              ? {
                  nutritionDetailedData:
                    plan.report as unknown as Prisma.InputJsonValue,
                }
              : {}),
            ...(plan.newEnergyDensity !== null
              ? { energyDensityKcalPerKg: plan.newEnergyDensity }
              : {}),
          },
        });

        // 3. 重建原料项
        await tx.recipeItem.createMany({ data: plan.rebuildItems });

        // 4. 重建替代补剂
        if (plan.rebuildAlternatives.length > 0) {
          await tx.recipeSupplementAlternative.createMany({
            data: plan.rebuildAlternatives,
          });
        }

        results.push({
          recipeId: recipe.id,
          recipeName: recipe.name,
          ok: true,
          versionBefore: recipe.version,
          versionAfter: newVersion,
          warnings,
        });
      }

      return results;
      },
      { timeout: 120000, maxWait: 120000 },
    );
  }

  // ---------------------------------------------------------------
  // 内部实现
  // ---------------------------------------------------------------

  private async loadReplaceContext(
    fromIngredientId: string,
    toIngredientId: string,
    recipeIds: string[],
  ) {
    const [fromIngredient, toIngredient] = await Promise.all([
      this.prisma.ingredient.findUnique({
        where: { id: fromIngredientId },
        select: { id: true, name: true, type: true },
      }),
      this.loadIngredientOption(toIngredientId),
    ]);

    if (!fromIngredient) {
      throw new NotFoundException(`被替换原料不存在: ${fromIngredientId}`);
    }
    if (!toIngredient) {
      throw new NotFoundException(`替换目标原料不存在: ${toIngredientId}`);
    }
    if (fromIngredient.id === toIngredient.id) {
      throw new BadRequestException('替换目标原料不能与被替换原料相同');
    }
    if (fromIngredient.type !== toIngredient.type) {
      throw new BadRequestException(
        `原料类型不一致：被替换原料为 ${typeLabel(fromIngredient.type)}，替换目标为 ${typeLabel(toIngredient.type)}，只能同类型替换`,
      );
    }

    if (recipeIds.length === 0) {
      throw new BadRequestException('请至少选择一个食谱');
    }

    const recipes = await this.prisma.recipe.findMany({
      where: { id: { in: recipeIds } },
      include: {
        series: { select: { name: true } },
        items: {
          orderBy: { sortOrder: 'asc' },
          include: {
            ingredient: {
              select: {
                id: true,
                name: true,
                type: true,
                brand: true,
                productModel: true,
                baseUnit: true,
                unitDisplayLabel: true,
                purchaseUnit: true,
                nutritionProfile: true,
                properties: true,
              },
            },
            nutritionFood: {
              select: {
                id: true,
                name: true,
                displayNameZh: true,
                nutritionData: true,
              },
            },
            supplementAlternatives: {
              orderBy: { sortOrder: 'asc' },
              select: {
                id: true,
                alternativeIngredientId: true,
                sortOrder: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    const foundIds = new Set(recipes.map((recipe) => recipe.id));
    const missingIds = recipeIds.filter((id) => !foundIds.has(id));
    if (missingIds.length > 0) {
      throw new NotFoundException(`食谱不存在: ${missingIds.join(', ')}`);
    }

    return { fromIngredient, toIngredient, recipes };
  }

  private async loadIngredientOption(
    ingredientId: string,
  ): Promise<IngredientOption | null> {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        type: true,
        brand: true,
        productModel: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseUnit: true,
        nutritionProfile: true,
        properties: true,
      },
    });
    if (!ingredient) {
      return null;
    }

    const primaryMapping = await this.prisma.nutritionFoodMapping.findFirst({
      where: { ingredientId, isPrimary: true },
      select: {
        nutritionFoodId: true,
        nutritionFood: {
          select: { name: true, displayNameZh: true, nutritionData: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return {
      ...ingredient,
      primaryNutritionFoodId: primaryMapping?.nutritionFoodId ?? null,
      primaryNutritionFoodName:
        primaryMapping?.nutritionFood?.displayNameZh?.trim() ||
        primaryMapping?.nutritionFood?.name ||
        null,
      primaryNutritionFoodData:
        primaryMapping?.nutritionFood?.nutritionData ?? null,
    };
  }

  private async getTargetsCached(
    scenario: FediafDogScenarioCode,
    cache: Map<
      FediafDogScenarioCode,
      Awaited<ReturnType<FediafTargetProvider['getTargets']>>
    >,
  ) {
    const cached = cache.get(scenario);
    if (cached) {
      return cached;
    }
    const targets = await this.targetProvider.getTargets(scenario);
    cache.set(scenario, targets);
    return targets;
  }

  private async resolveEffectiveTargetsForRecipe(
    recipe: LoadedRecipe,
    scenario: FediafDogScenarioCode,
    cache: Map<
      FediafDogScenarioCode,
      Awaited<ReturnType<FediafTargetProvider['getTargets']>>
    >,
  ) {
    const baseTargets = await this.getTargetsCached(scenario, cache);
    if (!recipe.sourceDesignRecipeId || !this.recipeDesignerService) {
      return baseTargets;
    }
    return this.recipeDesignerService.resolveEffectiveTargetsForDraft(
      recipe.sourceDesignRecipeId,
      baseTargets,
      { mode: 'PUBLISH_REPORT' },
    );
  }

  private resolveItemProfile(
    nutritionFoodData: Prisma.JsonValue | null,
    ingredientProfile: Prisma.JsonValue,
  ): NutritionProfile | null {
    // 与食谱设计器口径一致：优先使用营养库档案，原料档案兜底
    const fromNutritionFood = resolveNutritionProfileData(nutritionFoodData);
    if (fromNutritionFood) {
      return fromNutritionFood;
    }
    return resolveNutritionProfileData(ingredientProfile);
  }

  private resolveScenario(recipe: LoadedRecipe): FediafDogScenarioCode {
    const reportScenario = this.readReportScenario(
      recipe.nutritionDetailedData,
    );
    if (
      reportScenario &&
      VALID_SCENARIOS.has(reportScenario as FediafDogScenarioCode)
    ) {
      return reportScenario as FediafDogScenarioCode;
    }

    if (recipe.seriesLifeStage) {
      const mapped = LEGACY_LIFE_STAGE_TO_SCENARIO[recipe.seriesLifeStage];
      if (mapped) {
        return mapped;
      }
      try {
        return mapSeriesLifeStageToScenario(recipe.seriesLifeStage as never);
      } catch {
        // 忽略并继续尝试
      }
    }

    const stages = Array.isArray(recipe.applicableLifeStages)
      ? (recipe.applicableLifeStages as string[])
      : [];
    for (const stage of stages) {
      const mapped = LEGACY_LIFE_STAGE_TO_SCENARIO[stage];
      if (mapped) {
        return mapped;
      }
    }

    return 'ADULT_MER_110';
  }

  private readReportScenario(
    nutritionDetailedData: Prisma.JsonValue,
  ): string | null {
    if (!isNonNullJson(nutritionDetailedData)) {
      return null;
    }
    const data = asRecord(nutritionDetailedData);
    const scenario = data?.scenario;
    return typeof scenario === 'string' && scenario.trim()
      ? scenario
      : null;
  }

  private appendStandardWarning(
    recipe: LoadedRecipe,
    warnings: string[],
  ): void {
    if (recipe.nutritionStandard !== REPORT_STANDARD) {
      warnings.push(
        `该食谱原标注营养标准为 ${recipe.nutritionStandard ?? '未知'}，重算报告按 ${REPORT_STANDARD} 目标对比`,
      );
    }
  }

  private buildAssessmentItems(
    recipe: LoadedRecipe,
    fromIngredientId: string,
    toIngredient: IngredientOption,
    overrideById: Map<string, BatchReplaceItemOverride>,
    warnings: string[],
  ): {
    items: DesignRecipeAssessmentItemInput[];
    reportItems: PublishedReportItemInput[];
    supplementDoses: Array<{
      recipeItemId: string;
      amount: number;
      unit: string;
    }>;
    replacedItems: ReplacedItemCompare[];
  } {
    const items: DesignRecipeAssessmentItemInput[] = [];
    const reportItems: PublishedReportItemInput[] = [];
    const supplementDoses: Array<{
      recipeItemId: string;
      amount: number;
      unit: string;
    }> = [];
    const replacedItems: ReplacedItemCompare[] = [];

    const isReplaced = (item: LoadedRecipe['items'][number]) =>
      item.ingredientId === fromIngredientId;

    // 基准重量：替换后的食材总克数（用于补剂剂量与比例归一）
    const foodItems = recipe.items.filter(
      (item) => item.ingredient.type !== IngredientType.SUPPLEMENT,
    );
    const totalFoodWeight = foodItems.reduce((sum, item) => {
      const override = overrideById.get(item.id);
      const weight = override?.exampleWeight ?? item.exampleWeight;
      return sum + (Number.isFinite(weight) && weight !== null ? weight : 0);
    }, 0);
    const basisWeightG = totalFoodWeight > 0 ? totalFoodWeight : 100;

    for (const item of recipe.items) {
      const isSupplement =
        item.ingredient.type === IngredientType.SUPPLEMENT;
      const override = overrideById.get(item.id);

      if (!isSupplement) {
        const overrideWeight =
          override?.exampleWeight !== undefined
            ? override.exampleWeight
            : null;
        let weightG: number =
          overrideWeight !== null && Number.isFinite(overrideWeight)
            ? overrideWeight
            : item.exampleWeight !== null && item.exampleWeight !== undefined
              ? item.exampleWeight
              : 0;
        // 旧数据兜底：无每份克数时按比例折算到每 100g 配方基准
        if (weightG <= 0 && item.ratioPercent && item.ratioPercent > 0) {
          weightG = Math.round(item.ratioPercent * 100) / 100;
        }
        const ratioPercent =
          overrideWeight !== null && Number.isFinite(overrideWeight)
            ? basisWeightG > 0
              ? roundPercent((overrideWeight / basisWeightG) * 100)
              : null
            : item.ratioPercent;

        const replaced = isReplaced(item);
        const profile = replaced
          ? this.resolveItemProfile(
              toIngredient.primaryNutritionFoodData,
              toIngredient.nutritionProfile,
            )
          : this.resolveItemProfile(
              item.nutritionFood?.nutritionData ?? null,
              item.ingredient.nutritionProfile,
            );
        const name = replaced
          ? (toIngredient.primaryNutritionFoodName ||
              toIngredient.name)
          : item.nutritionFood?.displayNameZh?.trim() ||
            item.nutritionFood?.name ||
            item.ingredient.name;
        items.push({
          id: item.id,
          name,
          ingredientType: 'FOOD',
          weightG: weightG > 0 ? weightG : 0,
          nutritionProfile: profile,
        });
        reportItems.push({
          id: item.id,
          name,
          isSupplement: false,
          weightG,
          effectiveWeightG: weightG,
          ratioPercent,
          brand: replaced ? toIngredient.brand : item.ingredient.brand,
          productModel: replaced
            ? toIngredient.productModel
            : item.ingredient.productModel,
          unitDisplayLabel: replaced
            ? toIngredient.unitDisplayLabel
            : item.ingredient.unitDisplayLabel,
          purchaseUnit: replaced
            ? toIngredient.purchaseUnit
            : item.ingredient.purchaseUnit,
          properties: replaced
            ? toIngredient.properties
            : item.ingredient.properties,
        });
        if (replaced) {
          replacedItems.push({
            recipeItemId: item.id,
            kind: 'FOOD',
            beforeName: ingredientDisplayName(
              item.ingredient.name,
              item.ingredient.brand,
              item.ingredient.productModel,
            ),
            beforeWeightG: item.exampleWeight,
            beforeRatioPercent: item.ratioPercent,
            beforeDoseAmount: null,
            beforeDoseUnit: null,
            afterName: name,
            afterWeightG: weightG > 0 ? weightG : null,
            afterRatioPercent: ratioPercent,
            afterDoseAmount: null,
            afterDoseUnit: null,
          });
        }
        continue;
      }

      // 补剂项
      const replaced = isReplaced(item);
      const replacedIngredient = replaced ? toIngredient : null;
      const profile = replaced
        ? this.resolveItemProfile(
            toIngredient.primaryNutritionFoodData,
            toIngredient.nutritionProfile,
          )
        : this.resolveItemProfile(
            item.nutritionFood?.nutritionData ?? null,
            item.ingredient.nutritionProfile,
          );
      const goal = this.resolveItemSupplementGoal(item, warnings, recipe.name);

      let amount: number | null = null;
      let doseUnit = normalizeText(toIngredient.unitDisplayLabel) || 'g';

      // 替换前旧补剂的理论剂量（用于前后对比）
      let beforeAmount: number | null = null;
      let beforeDoseUnit: string | null = null;
      if (replaced && goal !== null) {
        const oldProfile = this.resolveItemProfile(
          item.nutritionFood?.nutritionData ?? null,
          item.ingredient.nutritionProfile,
        );
        const oldDose = this.calculateSupplementAmount(
          goal,
          oldProfile,
          basisWeightG,
          {
            baseUnit: item.ingredient.baseUnit,
            unitDisplayLabel: item.ingredient.unitDisplayLabel,
            properties: item.ingredient.properties,
          },
        );
        if (oldDose !== null) {
          beforeAmount = oldDose.amount;
          beforeDoseUnit =
            oldDose.unit ||
            normalizeText(item.ingredient.unitDisplayLabel) ||
            null;
        }
      }

      if (replacedIngredient) {
        if (goal !== null) {
          const dose = this.calculateSupplementAmount(
            goal,
            profile,
            basisWeightG,
            toIngredient,
          );
          if (dose !== null) {
            amount = dose.amount;
            doseUnit =
              dose.unit ||
              normalizeText(toIngredient.unitDisplayLabel) ||
              doseUnit;
            supplementDoses.push({
              recipeItemId: item.id,
              amount,
              unit: doseUnit,
            });
          }
        } else {
          warnings.push(
            `食谱「${recipe.name}」补剂「${item.ingredient.name}」缺少可解析的营养目标，替换后无法自动换算用量，报告按不含该补剂计算`,
          );
        }
      } else if (goal !== null) {
        const dose = this.calculateSupplementAmount(
          goal,
          profile,
          basisWeightG,
          {
            baseUnit: item.ingredient.baseUnit,
            unitDisplayLabel: item.ingredient.unitDisplayLabel,
            properties: item.ingredient.properties,
          },
        );
        if (dose !== null) {
          amount = dose.amount;
          doseUnit =
            dose.unit ||
            normalizeText(item.ingredient.unitDisplayLabel) ||
            doseUnit;
        }
      }

      if (amount === null || !Number.isFinite(amount) || amount <= 0) {
        continue;
      }

      const name = replaced
        ? ingredientDisplayName(
            toIngredient.name,
            toIngredient.brand,
            toIngredient.productModel,
          )
        : item.nutritionFood?.displayNameZh?.trim() ||
          item.nutritionFood?.name ||
          item.ingredient.name;
      items.push({
        id: item.id,
        name,
        ingredientType: 'SUPPLEMENT',
        weightG: amount,
        nutritionProfile: replacedIngredient
          ? withSupplementServingUnit(profile, toIngredient)
          : withSupplementServingUnit(profile, item.ingredient),
      });
      reportItems.push({
        id: item.id,
        name,
        isSupplement: true,
        weightG: amount,
        ratioPercent: null,
        supplementTargets: item.supplementTargets,
        nutrientTargetKey: item.nutrientTargetKey,
        nutrientTargetValue:
          override?.nutrientTargetValue !== undefined
            ? override.nutrientTargetValue
            : item.nutrientTargetValue,
        brand: replacedIngredient?.brand ?? item.ingredient.brand,
        productModel:
          replacedIngredient?.productModel ?? item.ingredient.productModel,
        unitDisplayLabel:
          replacedIngredient?.unitDisplayLabel ??
          item.ingredient.unitDisplayLabel,
        purchaseUnit:
          replacedIngredient?.purchaseUnit ?? item.ingredient.purchaseUnit,
        properties:
          replacedIngredient?.properties ?? item.ingredient.properties,
      });
      if (replaced) {
        replacedItems.push({
          recipeItemId: item.id,
          kind: 'SUPPLEMENT',
          beforeName: ingredientDisplayName(
            item.ingredient.name,
            item.ingredient.brand,
            item.ingredient.productModel,
          ),
          beforeWeightG: item.exampleWeight,
          beforeRatioPercent: null,
          beforeDoseAmount:
            beforeAmount !== null && Number.isFinite(beforeAmount)
              ? beforeAmount
              : null,
          beforeDoseUnit: beforeDoseUnit,
          afterName: name,
          afterWeightG: null,
          afterRatioPercent: null,
          afterDoseAmount:
            amount !== null && Number.isFinite(amount) ? amount : null,
          afterDoseUnit: doseUnit,
        });
      }
    }

    return { items, reportItems, supplementDoses, replacedItems };
  }

  private resolveItemSupplementGoal(
    item: LoadedRecipe['items'][number],
    warnings: string[],
    recipeName: string,
  ): ResolvedSupplementGoal {
    const stored = parseSupplementTargets(item.supplementTargets);
    if (stored && stored.length > 0) {
      return { kind: 'standard', targets: stored };
    }

    if (!item.nutrientTargetKey) {
      return null;
    }
    if (
      item.nutrientTargetValue === null ||
      item.nutrientTargetValue === undefined ||
      !(item.nutrientTargetValue > 0)
    ) {
      warnings.push(
        `食谱「${recipeName}」补剂「${item.nutrientTargetKey}」缺少有效目标值，替换后按不含该补剂计算`,
      );
      return null;
    }

    const field = resolveSupplementTargetField(item.nutrientTargetKey);
    if (field) {
      return {
        kind: 'standard',
        targets: [
          {
            fieldPath: field.fieldPath,
            label: field.label,
            targetValuePerKg: item.nutrientTargetValue,
            unit: field.unit,
          },
        ],
      };
    }

    const derived = resolveDerivedSupplementField(item.nutrientTargetKey);
    if (derived) {
      return {
        kind: 'derived',
        fieldPath: derived.fieldPath,
        label: derived.label,
        unit: derived.unit,
        sourceFieldPaths: [...derived.sourceFieldPaths],
        targetValuePerKg: item.nutrientTargetValue,
      };
    }

    warnings.push(
      `食谱「${recipeName}」补剂营养目标「${item.nutrientTargetKey}」无法解析到营养字段，替换后按不含该补剂计算`,
    );
    return null;
  }

  private calculateSupplementAmount(
    goal: Exclude<ResolvedSupplementGoal, null>,
    profile: NutritionProfile | null,
    basisWeightG: number,
    ingredient: {
      baseUnit?: string | null;
      unitDisplayLabel?: string | null;
      properties?: Prisma.JsonValue;
    },
  ): { amount: number; unit: string } | null {
    const effectiveProfile = withSupplementServingUnit(profile, ingredient);
    const displayUnit =
      normalizeText(ingredient.unitDisplayLabel) ||
      readSupplementDisplayUnit(ingredient.properties);

    try {
      if (goal.kind === 'standard') {
        const dose = calculateSupplementDose({
          nutritionProfile: effectiveProfile,
          targets: goal.targets,
          basisWeightG,
          baseUnit: ingredient.baseUnit ?? null,
          displayUnit,
          lossRate: 1,
        });
        const unit =
          dose.limitingTarget.convertedFromServing &&
          dose.limitingTarget.doseUnit === 'g'
            ? 'g'
            : dose.unit ?? displayUnit ?? 'g';
        return { amount: dose.amount, unit };
      }

      return calculateDerivedSupplementDose({
        profile: effectiveProfile,
        goal,
        basisWeightG,
        displayUnit,
      });
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------
// 补剂组合目标（如 EPA+DHA）
// ---------------------------------------------------------------

type ResolvedSupplementGoal =
  | { kind: 'standard'; targets: SupplementTarget[] }
  | {
      kind: 'derived';
      fieldPath: string;
      label: string;
      unit: string;
      sourceFieldPaths: string[];
      targetValuePerKg: number;
    }
  | null;

interface DerivedFieldReference {
  fieldPath: string;
  label: string;
  unit: string;
  sourceFieldPaths: string[];
}

const MASS_UNIT_FACTORS: Record<string, number> = {
  g: 1,
  mg: 1 / 1000,
  ug: 1 / 1_000_000,
  μg: 1 / 1_000_000,
};

function resolveDerivedSupplementField(
  targetKey: string,
): DerivedFieldReference | null {
  const normalized = targetKey.replace(/[\s_-]+/g, '').toLowerCase();
  const derived = listDerivedNutritionFields().find((field) => {
    const label = field.label.replace(/[\s_-]+/g, '').toLowerCase();
    const key = field.fieldPath.replace(/[\s_.-]+/g, '').toLowerCase();
    return label === normalized || key === normalized;
  });
  if (!derived) {
    return null;
  }
  return {
    fieldPath: derived.fieldPath,
    label: derived.label,
    unit: derived.unit,
    sourceFieldPaths: [...derived.sourceFieldPaths],
  };
}

function calculateDerivedSupplementDose(input: {
  profile: NutritionProfile | null;
  goal: {
    sourceFieldPaths: string[];
    unit: string;
    targetValuePerKg: number;
  };
  basisWeightG: number;
  displayUnit?: string | null;
}): { amount: number; unit: string } | null {
  const { profile, goal, basisWeightG } = input;
  if (!profile) {
    return null;
  }

  // 每 1 份（PER_SERVING）或每 1g（PER_100_G 等）的组合营养素含量
  let perUnitAmount = 0;
  let perUnitMissing = 0;
  for (const fieldPath of goal.sourceFieldPaths) {
    const read = readProfileFieldAmount(profile, fieldPath, 1);
    if (read.missing || read.amount === null || !Number.isFinite(read.amount)) {
      perUnitMissing += 1;
      continue;
    }
    perUnitAmount += read.amount;
  }
  if (perUnitMissing > 0 || perUnitAmount <= 0) {
    return null;
  }

  // 字段值单位（以 mg 计的换算因子）。readProfileFieldAmount 返回的
  // 数值以字段目录单位为准（如 EPA/DHA 为 mg）。
  const fieldUnitFactor = MASS_UNIT_FACTORS['mg'] ?? 1;
  const targetUnitFactor = MASS_UNIT_FACTORS[normalizeMassUnit(goal.unit)];
  if (fieldUnitFactor === undefined || targetUnitFactor === undefined) {
    return null;
  }

  const totalNeededInFieldUnit =
    goal.targetValuePerKg * (basisWeightG / 1000) *
    (targetUnitFactor / fieldUnitFactor);
  const amount = totalNeededInFieldUnit / perUnitAmount;

  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  return {
    amount,
    unit: normalizeText(input.displayUnit) || goal.unit,
  };
}

function normalizeMassUnit(unit: string): string {
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'μg' || normalized === 'mcg') {
    return 'ug';
  }
  return normalized;
}

// ---------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------

function withSupplementServingUnit(
  profile: NutritionProfile | null,
  ingredient: {
    unitDisplayLabel?: string | null;
    properties?: Prisma.JsonValue;
  },
): NutritionProfile | null {
  if (!profile) {
    return null;
  }
  const meta = (profile as { meta?: Record<string, unknown> }).meta ?? {};
  if (meta.rawBasisType !== 'PER_SERVING') {
    return profile;
  }

  const servingUnitLabel =
    normalizeText(ingredient.unitDisplayLabel) ||
    readSupplementDisplayUnit(ingredient.properties);
  if (!servingUnitLabel) {
    return profile;
  }

  const isExplicitGramOrMl =
    servingUnitLabel.toLowerCase() === 'g' ||
    servingUnitLabel.toLowerCase() === 'ml';
  if (!meta.amountUnitLabel && !meta.usageUnit && isExplicitGramOrMl) {
    return {
      ...profile,
      meta: {
        ...meta,
        amountUnitLabel: servingUnitLabel,
        usageUnit: servingUnitLabel,
      },
    } as unknown as NutritionProfile;
  }
  if (meta.servingUnitLabel || meta.amountUnitLabel || meta.usageUnit) {
    return profile;
  }

  return {
    ...profile,
    meta: {
      ...meta,
      amountUnitLabel: servingUnitLabel,
      servingUnitLabel,
      usageUnit: servingUnitLabel,
    },
  } as unknown as NutritionProfile;
}

function parseSupplementTargets(value: Prisma.JsonValue): SupplementTarget[] | null {
  if (!isNonNullJson(value)) {
    return null;
  }
  const raw = Array.isArray(value) ? value : null;
  if (!raw || raw.length === 0) {
    return null;
  }

  const targets: SupplementTarget[] = [];
  for (const entry of raw) {
    const record = asRecord(entry);
    if (!record) {
      continue;
    }
    const fieldPath =
      typeof record.fieldPath === 'string' ? record.fieldPath : '';
    const targetValuePerKg = Number(record.targetValuePerKg);
    if (!fieldPath || !Number.isFinite(targetValuePerKg) || targetValuePerKg <= 0) {
      continue;
    }
    targets.push({
      fieldPath,
      label:
        typeof record.label === 'string' && record.label.trim()
          ? record.label
          : fieldPath,
      targetValuePerKg,
      unit:
        typeof record.unit === 'string' && record.unit.trim()
          ? record.unit
          : 'g',
    });
  }
  return targets.length > 0 ? targets : null;
}

function extractSummary(
  nutritionDetailedData: Prisma.JsonValue,
): Record<string, number | null> | null {
  if (!isNonNullJson(nutritionDetailedData)) {
    return null;
  }
  const data = asRecord(nutritionDetailedData);
  if (!data) {
    return null;
  }
  const summary = asRecord(data.summary) ?? data;
  return summaryFromRecord(summary);
}

/**
 * 将营养档案数据转换为评估引擎可用的营养档案。
 * 与食谱设计器口径一致：分组格式直接规范化，旧版平铺格式走 legacy 转换。
 */
function resolveNutritionProfileData(data: unknown): NutritionProfile | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const record = data as Record<string, unknown>;
  const isGrouped =
    'meta' in record ||
    'macros' in record ||
    'minerals' in record ||
    'vitamins' in record ||
    'fattyAcids' in record ||
    'aminoAcids' in record ||
    'items' in record;
  if (isGrouped) {
    return normalizeNutritionProfile(data as NutritionProfile);
  }
  return nutritionDataToNutritionProfile(record);
}

function summaryFromReport(
  report: NutritionDetailedData,
): Record<string, number | null> | null {
  const record = report as unknown as Record<string, unknown>;
  const summary = asRecord(record.summary) ?? record;
  return summaryFromRecord(summary);
}

function summaryFromRecord(
  record: Record<string, unknown>,
): Record<string, number | null> | null {
  const keys = [
    'moisture_pct',
    'protein_dm_pct',
    'fat_dm_pct',
    'fiber_dm_pct',
    'ash_dm_pct',
    'carbs_dm_pct',
    'ca_p_ratio',
    'energy_density_kcal_per_kg',
  ] as const;
  const summary: Record<string, number | null> = {};
  let hasValue = false;
  for (const key of keys) {
    const value = record[key];
    const numeric =
      typeof value === 'number' && Number.isFinite(value) ? value : null;
    if (numeric !== null) {
      hasValue = true;
    }
    summary[key] = numeric;
  }
  return hasValue ? summary : null;
}

function resolveOverrideRatio(
  override: BatchReplaceItemOverride,
  recipe: LoadedRecipe,
  fromIngredientId: string,
): number | null {
  if (override.ratioPercent !== undefined) {
    return Number.isFinite(override.ratioPercent) ? override.ratioPercent : null;
  }
  if (override.exampleWeight === undefined) {
    return null;
  }
  const foodItems = recipe.items.filter(
    (item) => item.ingredient.type !== IngredientType.SUPPLEMENT,
  );
  const total = foodItems.reduce((sum, item) => {
    const weight =
      item.ingredientId === fromIngredientId
        ? override.exampleWeight
        : item.exampleWeight;
    return sum + (Number.isFinite(weight) ? (weight as number) : 0);
  }, 0);
  return total > 0 ? roundPercent((override.exampleWeight / total) * 100) : null;
}

function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

// 生成带品牌/规格的原料展示名，便于前后对比时对称呈现
function ingredientDisplayName(
  name: string,
  brand: string | null,
  productModel: string | null,
): string {
  return [name, brand, productModel].filter((part) => !!part).join(' · ');
}

function isNonNullJson(value: Prisma.JsonValue): boolean {
  return value !== null && value !== undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeText(value: unknown): string | null {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || null;
}

function readSupplementDisplayUnit(
  properties: Prisma.JsonValue | undefined,
): string | null {
  const record = asRecord(properties);
  if (!record) {
    return null;
  }
  return normalizeText(record.display_unit);
}

function typeLabel(type: IngredientType): string {
  return type === IngredientType.SUPPLEMENT ? '补剂' : '食材';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
