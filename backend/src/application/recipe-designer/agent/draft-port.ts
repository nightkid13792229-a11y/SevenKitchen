/**
 * 草稿端口：把 RecipeDesignerService 包成 Agent 能用的 5 个动作。
 *
 * 旧适配器（recipe-designer-agent.adapter.ts，103KB / 约 3,000 行）把每个字段
 * 都映射了一遍，其中大量是为了给模型"看全量"。新版的原则相反：
 * 只回这一步用得上的摘要，细节按需再取。
 */
import { Injectable } from '@nestjs/common';
import { RecipeDesignerService } from '../recipe-designer.service';
import type {
  AgentNutritionProfileRead,
  AgentOrderRecipesContext,
} from '../recipe-designer.service';
import { AgentToolError, type RecipeEditOp } from './agent-types';
import type {
  AssessmentOverrideSource,
  AssessmentTargetOverride,
  FediafAssessmentTarget,
  FediafDogScenarioCode,
} from '../../../domain/recipe-designer/types';
import type { AgentDesignContext } from './design-context.types';
import type { AgentDogRecipeHistoryContext } from './dog-history';
import type { DraftLaunchReadiness } from '../../../domain/recipe-designer/launch-readiness';
import type {
  AgentNutritionPlan,
  AgentPlanConstraint,
} from './propose-plan';
import {
  buildPlanTargetOverrides,
  mergePlanAndWorkingTargetOverrides,
} from './plan-target-overrides';
import { scanDesignRationaleClaims } from '../design-rationale-config';
import { scanForbiddenClaims } from '../recipe-copywriting-compliance';
import {
  RecipeProductionStepsService,
  buildDeterministicProductionSteps,
} from '../recipe-production-steps.service';
import {
  RECIPE_NAME_MAX_LENGTH,
  countRecipeNameLength,
} from '../../../domain/recipe-designer/series-name';
import { isEdibleSaltName } from '../../../domain/recipe-designer/food-category-map';
import {
  solveSupplementPlan,
  type SolverRecommendationAction,
  type SolverUnsolvableGap,
} from '../../../domain/recipe-designer/supplement-solver';

type Access = Parameters<RecipeDesignerService['getDraft']>[1];

/**
 * 单次评估最多返回给模型的缺口明细数。
 *
 * 之前是 12：当评估出现 14 项不足时，模型只能看到 12 项，剩下 2 项
 * 完全不知道是什么，导致补剂方案缺项、还要让用户先加补剂再重跑。
 * 这里放宽到营养项总量级别（40），不再截断常见评估结果。
 */
const MAX_AGENT_ASSESSMENT_GAPS = 40;

/** 读草稿时返回给模型的摘要（不是完整的草稿对象）。 */
export interface DraftSummary {
  draftId: string;
  name: string;
  contentRevision: number;
  scenario: string;
  series: { id: string; name: string; designMode: 'CATALOG' | 'ORDER' } | null;
  totalWeightG: number;
  itemCount: number;
  items: Array<{
    itemId: string;
    name: string;
    type: 'FOOD' | 'SUPPLEMENT' | null;
    foodCategory?: 'EDIBLE_SALT' | 'FUNCTIONAL_OIL' | 'OTHER';
    weightG: number;
    amountUnit?: string;
    includeInAssessment: boolean;
    preparationMethod: string | null;
    nutritionFoodId: string | null;
    nutritionProfileName: string | null;
    nutritionPreparationState: string | null;
    supplementTargets: Array<{
      fieldPath: string;
      label: string;
      unit: string;
      targetValuePerKg: number | null;
    }>;
  }>;
  lastAssessment: {
    isCompliant: boolean;
    revision: number | null;
    stale: boolean;
    /** 上次评估的缺口；直接读草稿里已存的结果，避免每轮重跑 assess。 */
    gaps: Array<{
      key: string;
      label: string;
      status: string;
      value: number | null;
      min: number | null;
      max: number | null;
      unit: string;
    }>;
    /** 上次评估命中的过敏/忌口提示。 */
    warnings: DraftWarning[];
  } | null;
  /**
   * 与设计界面「宏量构成」面板完全同口径的当前草稿实时只读指标（不写库）。
   * 即使草稿尚未保存过正式评估（lastAssessment 为 null），模型也能直接看到准确热密与宏量构成。
   */
  panelMetrics?: PanelMetricsSnapshot;
}

/** 评估里命中的一条过敏或忌口提示。 */
export interface DraftWarning {
  itemName: string;
  allergen: string;
  level: string;
  message: string;
  /** ALLERGY = 医学过敏；AVOID = 本单忌口/不吃。 */
  kind: 'ALLERGY' | 'AVOID';
}

/** 一个候选原料的极简投影。 */
export interface FoodCandidate {
  ingredientId: string;
  nutritionFoodId: string;
  name: string;
  /** FOOD / SUPPLEMENT；选材阶段只能留下 FOOD。 */
  type?: string | null;
  /**
   * 补剂是否已开启生产/采购；补剂只能选 true。
   *
   * 只对补剂有意义：这个开关只决定补剂能否采购/生产，食材没有这个开关
   * （全量食材该列恒为 false）。食材不返回该字段，避免模型把「恒为 false
   * 的库列」误读成「食材未开通、不能进配方」（2026-11-29）。
   */
  procurementEnabled?: boolean;
  category: string | null;
  preparationState: string | null;
  isPrimary: boolean;
  /** HISTORY = 命中上次人工/定稿确认过的档案偏好；DEFAULT_NEW = 首次或暂无记忆，暂取默认主档案。 */
  profileMemorySource?: 'HISTORY' | 'DEFAULT_NEW';
  /** 同一原料的营养档案（生/熟/油等）；按制作步骤选对应状态。 */
  profiles?: Array<{
    nutritionFoodId: string;
    name: string;
    preparationState: string | null;
    isPrimary: boolean;
  }>;
  nutrientMatch?: {
    nutrientKey: string;
    label: string;
    amount: number;
    unit: string;
    basis: string;
    basisLabel: string;
    displayText: string;
  } | null;
}

export interface FoodSearchGroups {
  foods: FoodCandidate[];
  supplements: FoodCandidate[];
  foodTotal: number;
  supplementTotal: number;
}

export interface FoodNameMatch {
  query: string;
  ingredientId: string;
  nutritionFoodId: string;
  name: string;
  type: 'FOOD' | 'SUPPLEMENT' | null;
  category: string | null;
  preparationState: string | null;
  isPrimary: boolean;
  profileMemorySource?: 'HISTORY' | 'DEFAULT_NEW';
  profiles?: FoodCandidate['profiles'];
}

export interface AssessmentRatioParty {
  key: string;
  label: string;
  value: number | null;
  min: number | null;
  max: number | null;
  unit: string;
  contributors: Array<{
    itemName: string;
    amountUnit?: string;
    ingredientType?: string;
    amount: number | null;
    unit: string;
    missing?: boolean;
    missingAsZero?: boolean;
  }>;
}

export interface AssessmentGap {
  key: string;
  label: string;
  status: string;
  value: number | null;
  min: number | null;
  max: number | null;
  unit: string;
  /** 还差多少（DEFICIENT: max(0, min - value)；EXCESS: max(0, value - max)）。 */
  deficit?: number | null;
  /** 补剂剂量的可执行提示（按 contributor.weightG 归一化后的连续小数指导）。 */
  doseGuidance?: string;
  /** 钙磷比异常时拆解钙与磷各自的实测值、目标区间和 Top3 来源。 */
  ratioBreakdown?: {
    calcium: AssessmentRatioParty;
    phosphorus: AssessmentRatioParty;
  };
  /** 这个缺口主要来自哪些原料；用于让模型改对 item，而不是盲试。 */
  contributors?: AssessmentRatioParty['contributors'];
}

/** 试算批次信息：让模型知道这次算的是多大批次。 */
export interface AssessmentBatch {
  itemCount: number;
  totalWeightG: number;
  energyKcal: number | null;
}

export interface PanelMacroRow {
  grams: number | null;
  asFedPercent: number | null;
  dryMatterPercent: number | null;
  energyPercent: number | null;
}

export interface PanelMetricsSnapshot {
  totalWeightG: number;
  totalEnergyKcal: number | null;
  dryMatterG: number | null;
  moisturePercent: number | null;
  /** 每公斤配方热量密度（kcal/kg，与面板「每公斤配方」完全一致）。 */
  energyDensityKcalPerKg: number | null;
  /** 每公斤干物质热量密度（kcal/kg DM，与面板「每公斤干物质」完全一致）。 */
  dryMatterEnergyDensityKcalPerKg: number | null;
  macros: {
    crudeProtein: PanelMacroRow;
    crudeFat: PanelMacroRow;
    carbohydrate: PanelMacroRow;
    fiber: PanelMacroRow;
    ash: PanelMacroRow;
    moisture: PanelMacroRow;
  };
  ratios: {
    calciumPhosphorusRatio: number | null;
    omega6Omega3Ratio: number | null;
  };
}

export interface RecipeItemSnapshotRow {
  name: string;
  weightG: number;
  ratioPercent?: number | null;
}

/** 食材阶段宏量试算投影：含与前端面板同口径的水分、热密、宏量指标与关键比例。 */
export interface MacroPreviewSummary {
  totalWeightG: number;
  energyKcal: number | null;
  dryMatterG: number | null;
  energyDensityKcalPerKg: number | null;
  dryMatterEnergyDensityKcalPerKg?: number | null;
  macros: {
    crudeProtein: {
      grams: number | null;
      asFedPercent?: number | null;
      dryMatterPercent: number | null;
      energyPercent?: number | null;
    };
    fat: {
      grams: number | null;
      asFedPercent?: number | null;
      dryMatterPercent: number | null;
      energyPercent?: number | null;
    };
    fiber: {
      grams: number | null;
      asFedPercent?: number | null;
      dryMatterPercent: number | null;
    };
    carbohydrate: {
      grams: number | null;
      asFedPercent?: number | null;
      dryMatterPercent: number | null;
      energyPercent?: number | null;
    };
    moisture?: {
      grams: number | null;
      asFedPercent: number | null;
      dryMatterPercent: number | null;
    };
  };
  keyRatios?: {
    calciumPhosphorusRatio: number | null;
    omega6Omega3Ratio: number | null;
  };
  macroTargets: Array<{
    key: string;
    label: string;
    status: string;
    value: number | null;
    min: number | null;
    max: number | null;
    unit: string;
    overriddenByPlan?: boolean;
    overrideSource?: AssessmentOverrideSource;
  }>;
  macroMissingData: Array<{
    key: string;
    label: string;
    missingItemCount: number;
    totalItemCount: number;
    allMissing?: boolean;
  }>;
  batch: AssessmentBatch;
}

export interface AssessmentSummary {
  isCompliant: boolean;
  contentRevision: number;
  totalEnergyKcal: number | null;
  counts: {
    compliant: number;
    deficient: number;
    excess: number;
    missingData: number;
  };
  gaps: AssessmentGap[];
  /** 全部或部分原料缺字段、无法判断的营养素。 */
  missingData: Array<{
    key: string;
    label: string;
    missingItemCount: number;
    totalItemCount: number;
    allMissing?: boolean;
  }>;
  allergens: string[];
  /** 命中的过敏/忌口提示（含 item 与原因），比 allergens 名字更有用。 */
  warnings: DraftWarning[];
  /** 与食谱编辑页「宏量构成」+「关键比例仪表」完全同口径的整方实测指标。 */
  panelMetrics?: PanelMetricsSnapshot;
  /** 本次评估实际计入的当前在方原料与克数快照。 */
  recipeItemsSnapshot?: RecipeItemSnapshotRow[];
}

export interface PreparationChange {
  itemId: string;
  itemName: string;
  before: string;
  after: string;
  source: 'DRAFT' | 'HISTORY';
}

export type EditRecipeResult = {
  op: string;
  ok: boolean;
  message: string;
  preparationChange?: PreparationChange;
};

@Injectable()
export class RecipeDraftPort {
  constructor(
    private readonly designer: RecipeDesignerService,
    private readonly access: Access,
    private readonly draftId: string,
    /** ORDER 草稿不写卖点；产品线（CATALOG）保持原行为。 */
    readonly designMode: 'ORDER' | 'CATALOG' = 'CATALOG',
    private readonly productionStepsService?: RecipeProductionStepsService,
  ) {}

  /**
   * 读本单设计上下文：路径、订单、狗狗档案、全部健康记录与附件。
   * 只按当前草稿的绑定关系取，不接受外部 id。
   */
  async readDesignContext(): Promise<AgentDesignContext> {
    return this.designer.getAgentDesignContext(this.draftId, this.access);
  }

  /** 读上线检查：交付前还差什么。FOOD 阶段屏蔽微量元素评估项。 */
  async readLaunchReadiness(options?: {
    hideTraceNutrition?: boolean;
  }): Promise<DraftLaunchReadiness> {
    const readiness = await this.designer.getDraftLaunchReadiness(
      this.draftId,
      this.access,
    );
    if (!options?.hideTraceNutrition) {
      return readiness;
    }
    const filterNonTrace = <T extends { field?: string; code?: string }>(
      items: T[],
    ) =>
      items.filter(
        (item) =>
          item.field !== 'assessment' &&
          !String(item.code ?? '').includes('NUTRITION'),
      );
    const blockers = filterNonTrace(readiness.blockers);
    const warnings = filterNonTrace(readiness.warnings);
    return {
      ...readiness,
      ready: blockers.length === 0,
      blockers,
      warnings,
    };
  }

  /** 读同系列其他生命阶段已设计/已发布配方与推荐样板映射（CATALOG 产品线专用）。 */
  async readSeriesStages(): Promise<unknown> {
    return this.designer.getAgentSeriesStagesContext(this.draftId, this.access);
  }

  /** 读草稿摘要；传 includePanelMetrics 时同步计算与界面「宏量构成」面板同口径的只读热密与宏量。 */
  async readDraft(options?: {
    includePanelMetrics?: boolean;
  }): Promise<DraftSummary> {
    const draft = (await this.designer.getDraft(
      this.draftId,
      this.access,
    )) as any;

    const items = Array.isArray(draft.items) ? draft.items : [];
    const assessmentRevision =
      typeof draft.assessmentContentRevision === 'number'
        ? draft.assessmentContentRevision
        : null;

    let panelMetrics: PanelMetricsSnapshot | undefined;
    if (
      options?.includePanelMetrics &&
      items.length > 0 &&
      typeof (this.designer as any).computeDraftPanelAssessmentForAgent ===
        'function'
    ) {
      const panelAssessment = await (
        this.designer as any
      ).computeDraftPanelAssessmentForAgent(draft);
      if (panelAssessment) {
        panelMetrics = buildPanelMetricsSnapshot(
          panelAssessment,
          Number(draft.totalWeightG ?? 0),
        );
      }
    }

    return {
      draftId: draft.id,
      name: draft.name,
      contentRevision: draft.contentRevision,
      scenario: String(draft.fediafDogScenario ?? ''),
      series: draft.series
        ? {
            id: draft.series.id,
            name: draft.series.name,
            designMode:
              draft.series.designMode === 'ORDER' ? 'ORDER' : 'CATALOG',
          }
        : null,
      totalWeightG: Number(draft.totalWeightG ?? 0),
      itemCount: items.length,
      items: items.map((item: any) => {
        const type: 'FOOD' | 'SUPPLEMENT' | null = item.ingredient?.type ?? null;
        const name =
          item.ingredient?.name ??
          item.nutritionFood?.displayNameZh ??
          item.nutritionFood?.name ??
          '未命名';
        const foodCategory =
          type === 'SUPPLEMENT'
            ? undefined
            : classifyDraftItemFoodCategory(item, name);
        const amountUnit = resolveDraftItemNonGramUnit(item);
        return {
          itemId: item.id,
          name,
          type,
          ...(foodCategory ? { foodCategory } : {}),
          weightG: Number(item.weightG ?? 0),
          ...(amountUnit ? { amountUnit } : {}),
          includeInAssessment: item.includeInAssessment !== false,
          preparationMethod:
            item.preparationMethodLabel ?? item.preparationMethod ?? null,
          nutritionFoodId: item.nutritionFoodId ?? null,
          nutritionProfileName:
            item.nutritionFood?.displayNameZh ??
            item.nutritionFood?.name ??
            null,
          nutritionPreparationState:
            item.nutritionFood?.preparationState ?? null,
          supplementTargets: Array.isArray(item.supplementTargets)
            ? item.supplementTargets.map((target: any) => ({
                fieldPath: String(target?.fieldPath ?? ''),
                label: String(target?.label ?? ''),
                unit: String(target?.unit ?? ''),
                targetValuePerKg: Number.isFinite(Number(target?.targetValuePerKg))
                  ? Number(target.targetValuePerKg)
                  : Number.isFinite(Number(target?.targetValue))
                    ? Number(target.targetValue)
                    : null,
              }))
            : [],
        };
      }),
      lastAssessment:
        assessmentRevision === null
          ? null
          : {
              isCompliant: Boolean(draft.isCompliant),
              revision: assessmentRevision,
              stale: assessmentRevision !== draft.contentRevision,
              ...readStoredAssessment(draft),
            },
      ...(panelMetrics ? { panelMetrics } : {}),
    };
  }

  /**
   * 找原料。默认只回 8 条极简候选，够模型做决定；
   * 它要更多会再调一次带具体营养素的搜索。
   */
  async findFoods(input: {
    search?: string;
    nutrientKey?: string;
    limit?: number;
  }): Promise<FoodCandidate[]> {
    const limit = Math.min(20, Math.max(1, Number(input.limit ?? 8)));
    const result = (await this.designer.listIngredientOptions({
      search: input.search,
      nutrientKey: input.nutrientKey,
      page: 1,
      pageSize: limit,
      type: 'FOOD',
    } as any)) as any;
    const rows: any[] = Array.isArray(result?.data) ? result.data : [];
    const historyMap = await this.loadProfileHistoryMap(rows);
    return this.mapFoodCandidates(result, limit, historyMap);
  }

  /**
   * SELECT 阶段只做“名字对库”：把模型给出的同物异名/标准名查成候选。
   * 不返回营养值，避免模型拿它重新挑食材。
   */
  async matchFoodNames(names: string[]): Promise<FoodNameMatch[]> {
    const matches: FoodNameMatch[] = [];
    const seen = new Set<string>();
    for (const raw of names) {
      const query = String(raw ?? '').trim();
      if (!query) continue;
      let candidates: FoodCandidate[] = [];
      try {
        candidates = await this.findFoods({ search: query, limit: 8 });
      } catch {
        candidates = [];
      }
      for (const candidate of candidates) {
        const key = `${query}|${candidate.ingredientId}|${candidate.nutritionFoodId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        matches.push({
          query,
          ingredientId: candidate.ingredientId,
          nutritionFoodId: candidate.nutritionFoodId,
          name: candidate.name,
          type:
            candidate.type === 'SUPPLEMENT'
              ? 'SUPPLEMENT'
              : candidate.type === 'FOOD'
                ? 'FOOD'
                : null,
          category: candidate.category,
          preparationState: candidate.preparationState,
          isPrimary: candidate.isPrimary,
          ...(candidate.profileMemorySource
            ? { profileMemorySource: candidate.profileMemorySource }
            : {}),
          profiles: candidate.profiles,
        });
      }
    }
    return matches;
  }

  /** 食材优先、补剂单独一组的候选；给 find_food 工具用。 */
  async findFoodGroups(input: {
    search?: string;
    nutrientKey?: string;
    limit?: number;
  }): Promise<FoodSearchGroups> {
    const limit = Math.min(20, Math.max(1, Number(input.limit ?? 8)));
    const [foodResult, supplementResult] = await Promise.all([
      this.designer.listIngredientOptions({
        search: input.search,
        nutrientKey: input.nutrientKey,
        page: 1,
        pageSize: Math.min(50, limit * 2),
        type: 'FOOD',
      } as any),
      this.designer.listIngredientOptions({
        search: input.search,
        nutrientKey: input.nutrientKey,
        page: 1,
        pageSize: 50,
        type: 'SUPPLEMENT',
      } as any),
    ]);
    const foodRows: any[] = Array.isArray((foodResult as any)?.data)
      ? (foodResult as any).data
      : [];
    const foodHistoryMap = await this.loadProfileHistoryMap(foodRows);
    const foods = this.mapFoodCandidates(foodResult as any, limit, foodHistoryMap);
    const supplements = this.mapFoodCandidates(
      supplementResult as any,
      limit,
    );
    return {
      foods,
      supplements,
      foodTotal: Number((foodResult as any)?.total ?? foods.length),
      supplementTotal: supplements.length,
    };
  }

  private async loadProfileHistoryMap(
    rows: any[],
  ): Promise<Map<string, string>> {
    const ids = rows
      .map((row) => String(row?.id ?? '').trim())
      .filter(Boolean);
    if (
      ids.length === 0 ||
      typeof (this.designer as any).getIngredientProfileHistoryMap !== 'function'
    ) {
      return new Map();
    }
    try {
      return await (this.designer as any).getIngredientProfileHistoryMap(ids);
    } catch {
      return new Map();
    }
  }

  private mapFoodCandidates(
    result: any,
    limit: number,
    historyMap?: Map<string, string>,
  ): FoodCandidate[] {
    const rows: any[] = Array.isArray(result?.data) ? result.data : [];
    const candidates: FoodCandidate[] = [];
    for (const row of rows) {
      const profiles: any[] = Array.isArray(row.nutritionProfiles)
        ? row.nutritionProfiles
        : [];
      if (profiles.length === 0) continue;
      const isSupplement = row.type === 'SUPPLEMENT';
      // 补剂只允许选已开启生产/采购的；关闭的直接不给 Agent 看到。
      if (isSupplement && row.procurementEnabled !== true) {
        continue;
      }
      const ingredientId = String(row.id);
      const rememberedProfileId = !isSupplement
        ? historyMap?.get(ingredientId)
        : undefined;
      const rememberedProfile = rememberedProfileId
        ? profiles.find(
            (profile) => String(profile.nutritionFoodId) === rememberedProfileId,
          )
        : undefined;
      const primary =
        rememberedProfile ??
        profiles.find((profile) => profile.isPrimary) ??
        profiles[0];
      candidates.push({
        ingredientId,
        nutritionFoodId: String(primary.nutritionFoodId),
        name: String(row.name ?? primary.displayNameZh ?? ''),
        type: row.type ?? null,
        // 只有补剂带这个标记。食材的 procurement_enabled 恒为 false（库里没有
        // 这个开关），带出去只会让模型误判成「食材未开通采购、不能进配方」。
        ...(isSupplement
          ? { procurementEnabled: row.procurementEnabled === true }
          : {
              profileMemorySource: rememberedProfile ? 'HISTORY' : 'DEFAULT_NEW',
            }),
        category: row.category ?? primary.category ?? null,
        preparationState: primary.preparationStateLabel ?? null,
        isPrimary: Boolean(primary.isPrimary),
        profiles: profiles.map((profile) => ({
          nutritionFoodId: String(profile.nutritionFoodId),
          name: String(
            profile.displayNameZh ?? profile.name ?? row.name ?? '',
          ),
          preparationState:
            profile.preparationStateLabel ??
            profile.preparationState ??
            null,
          isPrimary: Boolean(profile.isPrimary),
        })),
        nutrientMatch: primary.nutrientMatch ?? row.nutrientMatch ?? null,
      });
      if (candidates.length >= limit) break;
    }
    return candidates;
  }

  /** 一次可执行多个编辑操作；返回每一条的结果。 */
  async editRecipe(
    ops: RecipeEditOp[],
    options?: { allowDirectSupplement?: boolean },
  ): Promise<EditRecipeResult[]> {
    const results: EditRecipeResult[] = [];
    let beforeItems: Map<string, any> | null = null;
    const allowDirectSupplement = options?.allowDirectSupplement === true;

    const loadBeforeItems = async (): Promise<Map<string, any>> => {
      if (!beforeItems) {
        const draft = (await this.designer.getDraft(
          this.draftId,
          this.access,
        )) as any;
        beforeItems = new Map(
          (Array.isArray(draft?.items) ? draft.items : []).map(
            (item: any) => [String(item.id), item] as const,
          ),
        );
      }
      return beforeItems;
    };

    const getBeforeItem = async (itemId: string): Promise<any | null> => {
      const map = await loadBeforeItems();
      return map.get(itemId) ?? null;
    };

    const getHistory = async (
      ingredientId: unknown,
    ): Promise<string | null> => {
      try {
        return await this.designer.getLatestPreparationMethodText(
          typeof ingredientId === 'string' ? ingredientId : null,
        );
      } catch {
        return null;
      }
    };

    for (const op of ops) {
      try {
        if (op.op === 'add') {
          const suppInfo = await this.getSupplementTargetInfo(op);
          if (suppInfo.isSupplement) {
            if (!allowDirectSupplement) {
              /**
               * 产品线（CATALOG）补剂只能经提案进入配方（人工点“加入配方”才写）。
               */
              results.push({
                op: 'add',
                ok: false,
                message:
                  '补剂不能直接加入配方：请用 propose_supplement 提交提案，等人工确认后由系统写入。',
              });
              continue;
            }
            if (!suppInfo.procurementEnabled) {
              results.push({
                op: 'add',
                ok: false,
                message: `「${suppInfo.ingredientName ?? '该补剂'}」未开启采购开关，不可写入配方；请改选已开启采购的补剂。`,
              });
              continue;
            }
            const existingMap = await loadBeforeItems();
            const duplicate = Array.from(existingMap.values()).find(
              (item: any) =>
                item?.nutritionFoodId &&
                op.nutritionFoodId &&
                String(item.nutritionFoodId) === String(op.nutritionFoodId),
            );
            if (duplicate) {
              results.push({
                op: 'add',
                ok: false,
                message: `该补剂已在配方中（itemId=${duplicate.id}），请使用 set_weight 或 update_item 直接调整克重，不要重复添加。`,
              });
              continue;
            }
          }
          const created = (await this.designer.addItem(
            this.draftId,
            {
              nutritionFoodId: op.nutritionFoodId,
              ingredientId: op.ingredientId,
              weightG: op.weightG,
              preparationMethod: op.preparationMethod,
              supplementTargets: op.supplementTargets,
            } as any,
            this.access,
          )) as any;
          if (created?.id) {
            (beforeItems as Map<string, any> | null)?.set(
              String(created.id),
              created,
            );
          }
          const after = String(
            created?.preparationMethod ?? op.preparationMethod ?? '',
          ).trim();
          const before = await getHistory(
            op.ingredientId ?? created?.ingredientId,
          );
          const preparationChange = buildPreparationChange(
            created,
            before,
            after,
            'HISTORY',
          );
          results.push({
            op: 'add',
            ok: true,
            message: '已加入',
            ...(preparationChange ? { preparationChange } : {}),
          });
          continue;
        }

        if (op.op === 'update_item') {
          const beforeItem = await getBeforeItem(op.itemId);
          const updated = (await this.designer.updateItem(
            op.itemId,
            {
              ...(op.nutritionFoodId
                ? { nutritionFoodId: op.nutritionFoodId }
                : {}),
              ...(op.weightG !== undefined ? { weightG: op.weightG } : {}),
              ...(op.preparationMethod !== undefined
                ? { preparationMethod: op.preparationMethod }
                : {}),
              ...(op.supplementTargets
                ? { supplementTargets: op.supplementTargets }
                : {}),
            } as any,
            this.access,
          )) as any;
          const currentBefore = String(
            beforeItem?.preparationMethod ?? '',
          ).trim();
          const before =
            currentBefore || (await getHistory(beforeItem?.ingredientId));
          const after = String(
            updated?.preparationMethod ?? op.preparationMethod ?? '',
          ).trim();
          const preparationChange = buildPreparationChange(
            updated ?? beforeItem,
            before,
            after,
            currentBefore ? 'DRAFT' : 'HISTORY',
          );
          results.push({
            op: 'update_item',
            ok: true,
            message: '已更新',
            ...(preparationChange ? { preparationChange } : {}),
          });
          continue;
        }

        if (op.op === 'set_weight') {
          await this.designer.updateItem(
            op.itemId,
            { weightG: op.weightG } as any,
            this.access,
          );
          results.push({ op: 'set_weight', ok: true, message: '已改克数' });
          continue;
        }

        if (op.op === 'remove') {
          await this.designer.removeItem(op.itemId, this.access);
          results.push({ op: 'remove', ok: true, message: '已删除' });
          continue;
        }

        if (op.op === 'replace') {
          const suppInfo = await this.getSupplementTargetInfo(op);
          if (suppInfo.isSupplement) {
            if (!allowDirectSupplement) {
              results.push({
                op: 'replace',
                ok: false,
                message:
                  '补剂不能通过替换加入配方：请用 propose_supplement 提交提案，等人工确认后由系统写入。',
              });
              continue;
            }
            if (!suppInfo.procurementEnabled) {
              results.push({
                op: 'replace',
                ok: false,
                message: `「${suppInfo.ingredientName ?? '该补剂'}」未开启采购开关，不可替换进配方；请改选已开启采购的补剂。`,
              });
              continue;
            }
          }
          // 用事务版 replaceItem：失败不删旧项，保留排序/计入开关/预处理/补剂目标；若传了 weightG 一并更新克数。
          const replaced = (await this.designer.replaceItem(
            op.itemId,
            {
              nutritionFoodId: op.nutritionFoodId,
              ingredientId: op.ingredientId,
              ...(op.weightG !== undefined ? { weightG: op.weightG } : {}),
            } as any,
            this.access,
          )) as any;
          const replacedName = String(
            replaced?.ingredient?.name ?? replaced?.nutritionFood?.name ?? '',
          ).trim();
          const replacedWeight =
            toNumber(replaced?.weightG) ??
            (op.weightG !== undefined ? op.weightG : null);
          const replaceMsg =
            replacedName && replacedWeight !== null
              ? `已替换为 ${replacedName} ${replacedWeight}g`
              : replacedWeight !== null
                ? `已替换（${replacedWeight}g）`
                : '已替换';
          results.push({ op: 'replace', ok: true, message: replaceMsg });
        }
      } catch (error) {
        results.push({
          op: op.op,
          ok: false,
          message: (error as Error).message,
        });
      }
    }

    return results;
  }

  /**
   * 这个操作的目标是不是补剂。判断失败（档案不存在等）交给后续写入自己报错，
   * 这里不要把正常错误吞成“补剂”。
   */
  async isSupplementTarget(op: {
    nutritionFoodId?: string;
    ingredientId?: string;
  }): Promise<boolean> {
    const info = await this.getSupplementTargetInfo(op);
    return info.isSupplement;
  }

  async getSupplementTargetInfo(op: {
    nutritionFoodId?: string;
    ingredientId?: string;
  }): Promise<{
    isSupplement: boolean;
    procurementEnabled: boolean;
    ingredientName?: string;
  }> {
    if (!op.nutritionFoodId) {
      return { isSupplement: false, procurementEnabled: false };
    }
    try {
      if (
        typeof (this.designer as any).getSupplementNutritionFoodTargetInfo ===
        'function'
      ) {
        return await (this.designer as any).getSupplementNutritionFoodTargetInfo(
          {
            nutritionFoodId: op.nutritionFoodId,
            ingredientId: op.ingredientId,
          },
        );
      }
      const isSupplement = await this.designer.isSupplementNutritionFoodTarget({
        nutritionFoodId: op.nutritionFoodId,
        ingredientId: op.ingredientId,
      });
      return { isSupplement, procurementEnabled: isSupplement };
    } catch {
      return { isSupplement: false, procurementEnabled: false };
    }
  }

  /**
   * 识别 SUPPLEMENT 阶段待新增/替换目标的原料分类：
   * 仅区分 SUPPLEMENT / EDIBLE_SALT / FUNCTIONAL_OIL / OTHER。
   */
  async getEditTargetInfo(op: {
    nutritionFoodId?: string;
    ingredientId?: string;
  }): Promise<{
    kind: 'SUPPLEMENT' | 'EDIBLE_SALT' | 'FUNCTIONAL_OIL' | 'OTHER';
    procurementEnabled: boolean;
    ingredientName?: string;
  }> {
    if (
      typeof (this.designer as any).resolveEditTargetClassification === 'function'
    ) {
      try {
        return await (this.designer as any).resolveEditTargetClassification({
          nutritionFoodId: op.nutritionFoodId,
          ingredientId: op.ingredientId,
        });
      } catch {
        return { kind: 'OTHER', procurementEnabled: false };
      }
    }
    const supp = await this.getSupplementTargetInfo(op);
    return {
      kind: supp.isSupplement ? 'SUPPLEMENT' : 'OTHER',
      procurementEnabled: supp.procurementEnabled,
      ingredientName: supp.ingredientName,
    };
  }

  /**
   * 补剂阶段微调食用盐/功能性油脂前校验宏量与临床方案红线：
   * 仅当引入新的超标/缺口或加重既有违约时拦截并报错，不阻碍向达标方向调整。
   */
  async validateSupplementStageFoodEdit(
    ops: RecipeEditOp[],
    plan: AgentNutritionPlan | null,
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        code: 'SUPPLEMENT_STAGE_CONSTRAINT_VIOLATION';
        message: string;
      }
  > {
    if (
      typeof (this.designer as any).previewDraftAfterOpsForAgent !== 'function'
    ) {
      return { ok: true };
    }

    const preview = await (this.designer as any).previewDraftAfterOpsForAgent(
      this.draftId,
      this.access,
      ops,
    );
    const before = preview.beforeAssess;
    const after = preview.afterAssess;
    const breaches: string[] = [];

    const macroMetricMap: Record<string, { key: string; label: string }> = {
      fat: { key: 'crudeFat', label: '粗脂肪' },
      crudeFat: { key: 'crudeFat', label: '粗脂肪' },
      protein: { key: 'crudeProtein', label: '粗蛋白' },
      crudeProtein: { key: 'crudeProtein', label: '粗蛋白' },
      fiber: { key: 'fiber', label: '粗纤维' },
      crudeFiber: { key: 'fiber', label: '粗纤维' },
      carbohydrate: { key: 'carbohydrate', label: '碳水化合物' },
    };

    const planList = Array.isArray(plan?.constraints) ? plan!.constraints : [];
    for (const pc of planList) {
      if (pc.unit === 'PERCENT_DM' && macroMetricMap[pc.key]) {
        const meta = macroMetricMap[pc.key];
        const bVal = before?.macroMetrics?.[meta.key]?.dryMatterPercent ?? null;
        const aVal = after?.macroMetrics?.[meta.key]?.dryMatterPercent ?? null;
        const msg = checkBoundWorsened(
          meta.label,
          '%DM',
          bVal,
          aVal,
          pc.min ?? null,
          pc.max ?? null,
        );
        if (msg) breaches.push(msg);
      }
    }

    const guardEntryKeys = new Set([
      'crudeProtein',
      'crudeFat',
      'sodium',
      'potassium',
      'chloride',
    ]);
    const afterEntries = Array.isArray(after?.entries) ? after.entries : [];
    const beforeEntries = Array.isArray(before?.entries) ? before.entries : [];

    for (const aEntry of afterEntries) {
      const k = String(aEntry?.nutrientKey ?? '');
      if (!guardEntryKeys.has(k)) continue;
      const bEntry =
        beforeEntries.find(
          (e: any) =>
            e?.nutrientKey === k &&
            e?.expressionBasis === aEntry?.expressionBasis,
        ) ?? beforeEntries.find((e: any) => e?.nutrientKey === k);
      const msg = checkBoundWorsened(
        aEntry.label ?? k,
        aEntry.unit ?? '',
        bEntry?.currentValue ?? null,
        aEntry.currentValue ?? null,
        aEntry.minValue ?? null,
        aEntry.maxValue ?? null,
      );
      if (msg) breaches.push(msg);
    }

    if (breaches.length > 0) {
      return {
        ok: false,
        code: 'SUPPLEMENT_STAGE_CONSTRAINT_VIOLATION',
        message: `补剂阶段微调食用盐或油脂后将触发/加重约束违约：${breaches.join('；')}。请减小调整幅度，或若确因底材失衡请先评估是否需调用 reopen_food_stage。`,
      };
    }

    return { ok: true };
  }

  /**
   * 运行确定性多约束补剂精准求解器；默认把推荐方案落库并立刻跑完 `assess` + `assessPlan`。
   */
  async solveSupplements(input: {
    plan?: AgentNutritionPlan | null;
    apply?: boolean;
    adjustSalt?: boolean;
  }): Promise<{
    applied: boolean;
    feasible: boolean;
    overallStatusBefore: string;
    overallStatusAfter: string;
    actions: SolverRecommendationAction[];
    unsolvableGaps: SolverUnsolvableGap[];
    notes: string[];
    editResults?: EditRecipeResult[];
    assessment?: AssessmentSummary;
    planAssessment?: {
      assessment: any | null;
      overrides: AssessmentTargetOverride[];
      unsupported: Array<{ key: string; reason: string }>;
    } | null;
  }> {
    if (
      typeof (this.designer as any).getSupplementSolverContext !== 'function'
    ) {
      throw new AgentToolError('SOLVER_UNAVAILABLE', '当前服务实例不支持补剂求解器');
    }

    const ctx = await (this.designer as any).getSupplementSolverContext(
      this.draftId,
      this.access,
    );
    const planConstraints = Array.isArray(input.plan?.constraints)
      ? input.plan!.constraints.map((c) => ({
          key: String(c.key),
          label: String(c.label ?? c.key),
          min: c.min ?? null,
          max: c.max ?? null,
          unit: String(c.unit ?? ''),
        }))
      : [];

    const solved = solveSupplementPlan({
      scenario: ctx.scenario,
      targets: ctx.targets,
      draftItems: ctx.draftItems,
      catalogSupplements: ctx.catalogSupplements,
      planConstraints,
      adjustSalt: input.adjustSalt !== false,
      edibleSaltCandidate: ctx.edibleSaltCandidate ?? null,
    });

    const apply = input.apply !== false;
    if (!apply) {
      return {
        applied: false,
        feasible: solved.feasible,
        overallStatusBefore: solved.overallStatusBefore,
        overallStatusAfter: solved.overallStatusAfter,
        actions: solved.actions,
        unsolvableGaps: solved.unsolvableGaps,
        notes: solved.notes,
      };
    }

    const ops: RecipeEditOp[] = [];
    for (const action of solved.actions) {
      if (action.op === 'keep') continue;
      if (action.op === 'remove' && action.itemId) {
        ops.push({ op: 'remove', itemId: action.itemId });
        continue;
      }
      if (action.op === 'set_weight' && action.itemId) {
        ops.push({
          op: 'set_weight',
          itemId: action.itemId,
          weightG: action.targetWeightG,
        });
        continue;
      }
      if (action.op === 'add' && action.nutritionFoodId) {
        const targets =
          action.ingredientType === 'SUPPLEMENT'
            ? action.supplementTargets
                .filter(Boolean)
                .map((fp) => ({ fieldPath: fp }))
            : undefined;
        ops.push({
          op: 'add',
          nutritionFoodId: action.nutritionFoodId,
          ...(action.ingredientId ? { ingredientId: action.ingredientId } : {}),
          weightG: action.targetWeightG,
          ...(targets && targets.length > 0 ? { supplementTargets: targets } : {}),
        });
      }
    }

    const editResults =
      ops.length > 0
        ? await this.editRecipe(ops, { allowDirectSupplement: true })
        : [];
    const assessment = await this.assess(this.getLastTargetOverrides());
    const planAssessment = input.plan ? await this.assessPlan(input.plan) : null;

    return {
      applied: true,
      feasible: solved.feasible && assessment.isCompliant,
      overallStatusBefore: solved.overallStatusBefore,
      overallStatusAfter: assessment.isCompliant
        ? 'COMPLIANT'
        : 'NON_COMPLIANT',
      actions: solved.actions,
      unsolvableGaps: solved.unsolvableGaps,
      notes: solved.notes,
      ...(editResults.length > 0 ? { editResults } : {}),
      assessment,
      ...(planAssessment ? { planAssessment } : {}),
    };
  }

  /**
   * 通过唯一事实源（SSOT）生成并落库制作步骤：
   * 只读取当前草稿真实落库的原料清单 + 营养档案形态，不读选材草案/对话历史。
   */
  async generateProductionSteps(options?: {
    editInstruction?: string;
  }): Promise<{ stepCount: number; source: 'AI' | 'RULE' }> {
    if (this.productionStepsService) {
      const generated = await this.productionStepsService.generateForDraft(
        this.draftId,
        options,
      );
      const saved = await this.designer.updateDraftProductionSteps(
        this.draftId,
        { steps: generated.productionSteps } as any,
        this.access,
      );
      return {
        stepCount: saved.productionSteps.length,
        source: generated.source,
      };
    }

    const draft = await this.readDraft();
    const steps = buildDeterministicProductionSteps(
      draft.items.map((item) => ({
        id: item.itemId,
        name: item.name,
        itemType: item.type ?? 'FOOD',
        weightG: item.weightG,
        preparationState: item.nutritionPreparationState,
        category: null,
        preparationMethod: item.preparationMethod,
      })),
      options,
    );
    const saved = await this.designer.updateDraftProductionSteps(
      this.draftId,
      { steps } as any,
      this.access,
    );
    return {
      stepCount: saved.productionSteps.length,
      source: 'RULE',
    };
  }

  /**
   * 覆盖写制作步骤。只写 instruction；序号由服务端按顺序补，
   * 时间/温度/设备留空（家庭厨房 SOP 不要求）。
   */
  async writeProductionSteps(
    steps: Array<{ instruction: string }>,
  ): Promise<{ stepCount: number }> {
    const normalized = steps.map((step, index) => ({
      sortOrder: index + 1,
      instruction: step.instruction.trim(),
      durationMinutes: null,
      temperatureC: null,
      equipment: null,
    }));
    const result = await this.designer.updateDraftProductionSteps(
      this.draftId,
      { steps: normalized } as any,
      this.access,
    );
    return { stepCount: result.productionSteps.length };
  }

  private lastTargetOverrides?: AssessmentTargetOverride[];

  /** 本次会话最后一次评估使用的目标覆盖；edit_recipe 做前后对比时沿用。 */
  getLastTargetOverrides(): AssessmentTargetOverride[] | undefined {
    return this.lastTargetOverrides;
  }

  async getAssessmentTargets(): Promise<FediafAssessmentTarget[]> {
    if (typeof this.designer?.getDraftAssessmentTargets !== 'function') {
      return [];
    }
    return this.designer.getDraftAssessmentTargets(this.draftId, this.access);
  }

  async getDraftScenario(): Promise<FediafDogScenarioCode | undefined> {
    if (typeof this.designer?.getDraft !== 'function') {
      return undefined;
    }
    const draft = (await this.designer.getDraft(
      this.draftId,
      this.access,
    )) as any;
    const scenario = String(draft?.fediafDogScenario ?? '').trim();
    return scenario ? (scenario as FediafDogScenarioCode) : undefined;
  }

  /**
   * 方案专属评估：引擎能算的用引擎算，不写回草稿（编辑器仍显示通用标准）。
   */
  async assessPlan(plan: AgentNutritionPlan): Promise<{
    assessment: any | null;
    overrides: AssessmentTargetOverride[];
    unsupported: Array<{ key: string; reason: string }>;
  }> {
    const targets = await this.getAssessmentTargets();
    const resolution = buildPlanTargetOverrides(plan, targets);
    if (resolution.overrides.length === 0) {
      return {
        assessment: null,
        overrides: [],
        unsupported: resolution.unsupported,
      };
    }
    this.lastTargetOverrides = resolution.overrides;
    const result: any = await this.designer.assessDraftForAgentPreview(
      this.draftId,
      this.access,
      resolution.overrides,
    );
    return this.projectPlanAssessment(
      result?.assessment ?? null,
      resolution.overrides,
      resolution.unsupported,
    );
  }

  /** 跑评估，只回缺口和一个总数；不回全量明细。 */
  async assess(
    targetOverrides?: AssessmentTargetOverride[],
  ): Promise<AssessmentSummary> {
    if (targetOverrides !== undefined) {
      this.lastTargetOverrides = targetOverrides;
    }
    const result: any = await this.designer.assessDraftForAgent(
      this.draftId,
      this.access,
      targetOverrides,
    );
    return this.toAssessmentSummary(result);
  }

  /**
   * 宏量试算（ORDER FOOD 阶段专用）：用候选原料 + 克数计算热密、干物质与宏量指标，
   * 严格过滤所有微量营养素与微量缺口，避免模型提前陷入微量调参。
   */
  async previewMacros(
    items: Array<{ nutritionFoodId: string; weightG: number }>,
    plan?: AgentNutritionPlan | null,
    workingTargets?: AgentPlanConstraint[] | null,
  ): Promise<MacroPreviewSummary> {
    let overrides: AssessmentTargetOverride[] | undefined;
    if (
      (Array.isArray(plan?.constraints) && plan.constraints.length > 0) ||
      (Array.isArray(workingTargets) && workingTargets.length > 0)
    ) {
      const targets = await this.getAssessmentTargets();
      const merged = mergePlanAndWorkingTargetOverrides({
        plan,
        workingTargets,
        targets,
      });
      if (merged.length > 0) {
        overrides = merged;
      }
    }
    const result: any = await this.designer.assessNutritionItemsForAgent(
      this.draftId,
      this.access,
      items,
      overrides,
    );
    return this.projectMacroPreview(result, items.length, overrides);
  }

  /**
   * 试算：用候选原料 + 克数跑一遍评估，**不写草稿**。
   * 与 assess 的区别只有两点：原料来自参数而不是草稿；不落评估结果。
   */
  async previewAssessment(
    items: Array<{ nutritionFoodId: string; weightG: number }>,
  ): Promise<AssessmentSummary & { batch: AssessmentBatch }> {
    const result: any = await this.designer.assessNutritionItemsForAgent(
      this.draftId,
      this.access,
      items,
    );
    const summary = this.toAssessmentSummary({
      assessment: result?.assessment,
      contentRevision: result?.contentRevision,
      allergenWarnings: [],
    });
    return {
      ...summary,
      batch: {
        itemCount: items.length,
        totalWeightG: Number(result?.totalWeightG ?? 0),
        energyKcal: summary.totalEnergyKcal,
      },
    };
  }

  /** 方案专属试算：用方案覆盖后的目标再跑一遍，不写回草稿。 */
  async previewPlanAssessment(
    items: Array<{ nutritionFoodId: string; weightG: number }>,
    plan: AgentNutritionPlan,
  ): Promise<{
    assessment: any | null;
    overrides: AssessmentTargetOverride[];
    unsupported: Array<{ key: string; reason: string }>;
  }> {
    const targets = await this.getAssessmentTargets();
    const resolution = buildPlanTargetOverrides(plan, targets);
    if (resolution.overrides.length === 0) {
      return {
        assessment: null,
        overrides: [],
        unsupported: resolution.unsupported,
      };
    }
    const result: any = await this.designer.assessNutritionItemsForAgent(
      this.draftId,
      this.access,
      items,
      resolution.overrides,
    );
    return this.projectPlanAssessment(
      result?.assessment ?? null,
      resolution.overrides,
      resolution.unsupported,
    );
  }

  /** 读本单其它已提交/已交付的食谱（只读，不含当前草稿）。 */
  async readOrderRecipes(): Promise<AgentOrderRecipesContext> {
    return this.designer.getOrderRecipesForAgent(this.draftId, this.access);
  }

  /**
   * 读这只狗跨订单的历史食谱（只读）。
   *
   * 狗狗由草稿的绑定关系决定，不接受模型传 dogId —— 与
   * `read_design_context` 同一口径，避免模型读错狗。
   */
  async readDogRecipeHistory(
    limit: number,
  ): Promise<AgentDogRecipeHistoryContext> {
    return this.designer.getDogRecipeHistoryForAgent(
      this.draftId,
      this.access,
      limit,
    );
  }

  /** 读原料营养档案（只读，已验证）；支持按档案 id 或原料 id。 */
  async readNutritionProfiles(input: {
    nutritionFoodIds?: string[];
    ingredientId?: string;
    fields?: string[];
  }): Promise<AgentNutritionProfileRead[]> {
    return this.designer.readNutritionProfilesForAgent(
      this.draftId,
      this.access,
      input,
    );
  }

  /** 把评估引擎结果投影成模型看得懂的摘要；assess 与试算共用。 */
  private toAssessmentSummary(result: any): AssessmentSummary {
    const assessment = result?.assessment ?? {};
    const summary = assessment.summary ?? {};
    const groups: any[] = Array.isArray(assessment.groupedEntries)
      ? assessment.groupedEntries
      : [];

    const allGroups = groups;
    const isAllMissing = (entry: any): boolean => {
      const contributors = Array.isArray(entry?.contributors)
        ? entry.contributors
        : [];
      return (
        entry?.missingAsZero === true &&
        contributors.length > 0 &&
        contributors.every(
          (contributor: any) =>
            contributor?.missing === true ||
            contributor?.missingAsZero === true ||
            contributor?.amount === null ||
            contributor?.amount === undefined,
        )
      );
    };
    const missingData = allGroups
      .filter((entry) => {
        const status = String(entry?.status ?? '');
        return status === 'MISSING_DATA' || isAllMissing(entry);
      })
      .map((entry) => {
        const contributors = Array.isArray(entry.contributors)
          ? entry.contributors
          : [];
        return {
          key: String(entry.nutrientKey ?? entry.key ?? ''),
          label: String(
            entry.label ?? entry.name ?? entry.nutrientKey ?? entry.key ?? '',
          ),
          missingItemCount: contributors.filter(
            (contributor: any) =>
              contributor?.missing === true ||
              contributor?.missingAsZero === true ||
              contributor?.amount === null ||
              contributor?.amount === undefined,
          ).length,
          totalItemCount: contributors.length,
          allMissing: isAllMissing(entry),
        };
      });
    const allMissingDeficientCount = missingData.filter(
      (item) => item.allMissing,
    ).length;

    const totalEnergyKcal = toNumber(assessment.totalEnergyKcal);
    const gaps: AssessmentGap[] = allGroups
      .filter((entry) => {
        const status = String(entry?.status ?? '');
        return (
          (status === 'DEFICIENT' || status === 'EXCESS') &&
          !isAllMissing(entry)
        );
      })
      .slice(0, MAX_AGENT_ASSESSMENT_GAPS)
      .map((entry) => {
        const key = String(entry.nutrientKey ?? entry.key ?? '');
        const value = toNumber(entry.currentValue ?? entry.value);
        const min = toNumber(entry.minValue ?? entry.min);
        const max = toNumber(entry.maxValue ?? entry.max);
        const status = String(entry.status ?? '');
        const entryUnit = String(entry.unit ?? '');
        const contributors = Array.isArray(entry.contributors)
          ? entry.contributors
          : [];
        const mappedContributors = mapAssessmentContributors(contributors);
        const deficit =
          status === 'DEFICIENT' && min !== null && value !== null
            ? Math.max(0, min - value)
            : status === 'EXCESS' && max !== null && value !== null
              ? Math.max(0, value - max)
              : null;
        const ratioDetails =
          key === 'calciumPhosphorusRatio' || key === 'ca_p_ratio'
            ? buildRatioGapDetails({
                min,
                max,
                value,
                allGroups,
                totalEnergyKcal,
              })
            : null;
        const supplement = contributors.find(
          (contributor: any) =>
            contributor?.ingredientType === 'SUPPLEMENT' &&
            toNumber(contributor.amount) !== null &&
            toNumber(contributor.amount)! > 0,
        );
        const doseGuidance =
          ratioDetails?.doseGuidance ??
          buildContinuousDoseGuidance({
            status,
            value,
            min,
            max,
            unit: entryUnit,
            expressionBasis:
              typeof entry.expressionBasis === 'string'
                ? entry.expressionBasis
                : undefined,
            totalEnergyKcal,
            supplement,
          });
        return {
          key,
          label: String(
            entry.label ?? entry.name ?? entry.nutrientKey ?? entry.key ?? '',
          ),
          status,
          value,
          min,
          max,
          unit: entryUnit,
          deficit,
          ...(doseGuidance ? { doseGuidance } : {}),
          ...(ratioDetails?.ratioBreakdown
            ? { ratioBreakdown: ratioDetails.ratioBreakdown }
            : {}),
          contributors: mappedContributors,
        };
      });

    const warnings: DraftWarning[] = Array.isArray(result?.allergenWarnings)
      ? result.allergenWarnings
          .filter(isRecord)
          .map((warning: any) => ({
            itemName: String(warning.itemName ?? ''),
            allergen: String(
              warning.allergen ?? warning.allergenName ?? warning.name ?? '',
            ),
            level: String(warning.level ?? 'WARNING'),
            message: String(warning.message ?? ''),
            kind: warning.kind === 'AVOID' ? 'AVOID' : 'ALLERGY',
          }))
          .filter((warning: DraftWarning) => Boolean(warning.allergen))
      : [];
    const allergens = [...new Set(warnings.map((warning) => warning.allergen))];
    const panelMetrics = buildPanelMetricsSnapshot(
      assessment,
      toNumber(result?.totalWeightG) ?? 0,
    );
    const recipeItemsSnapshot: RecipeItemSnapshotRow[] | undefined =
      Array.isArray(assessment.items)
        ? assessment.items
            .filter(isRecord)
            .map((item: any) => ({
              name: String(item.name ?? '').trim(),
              weightG: Number(item.weightG ?? 0),
              ...(toNumber(item.ratioPercent) !== null
                ? { ratioPercent: toNumber(item.ratioPercent) }
                : {}),
            }))
            .filter((item: RecipeItemSnapshotRow) => Boolean(item.name))
        : undefined;

    return {
      isCompliant:
        assessment.isCompliant === true ||
        String(assessment.overallStatus ?? '').toUpperCase() === 'COMPLIANT',
      contentRevision: Number(result?.contentRevision ?? 0),
      totalEnergyKcal,
      counts: {
        compliant: Number(summary.compliant ?? 0),
        deficient: Math.max(
          0,
          Number(summary.deficient ?? 0) - allMissingDeficientCount,
        ),
        excess: Number(summary.excess ?? 0),
        missingData:
          Number(summary.missingData ?? 0) + allMissingDeficientCount,
      },
      gaps,
      missingData,
      allergens,
      warnings,
      ...(panelMetrics ? { panelMetrics } : {}),
      ...(recipeItemsSnapshot ? { recipeItemsSnapshot } : {}),
    };
  }

  /** 方案专属评估的投影（只留缺口，不重复通用计数）。 */
  private projectPlanAssessment(
    raw: any,
    overrides: AssessmentTargetOverride[],
    unsupported: Array<{ key: string; reason: string }>,
  ): {
    assessment: any | null;
    overrides: AssessmentTargetOverride[];
    unsupported: Array<{ key: string; reason: string }>;
  } {
    const groups = Array.isArray(raw?.groupedEntries) ? raw.groupedEntries : [];
    const gaps = groups
      .filter((entry: any) => {
        const status = String(entry?.status ?? '');
        return status === 'DEFICIENT' || status === 'EXCESS';
      })
      .slice(0, MAX_AGENT_ASSESSMENT_GAPS)
      .map((entry: any) => {
        const value = toNumber(entry.currentValue ?? entry.value);
        const min = toNumber(entry.minValue ?? entry.min);
        const max = toNumber(entry.maxValue ?? entry.max);
        const status = String(entry.status ?? '');
        return {
          key: String(entry.nutrientKey ?? entry.key ?? ''),
          label: String(entry.label ?? entry.name ?? ''),
          status,
          value,
          min,
          max,
          unit: String(entry.unit ?? ''),
          deficit:
            status === 'DEFICIENT' && min !== null && value !== null
              ? Math.max(0, min - value)
              : status === 'EXCESS' && max !== null && value !== null
                ? Math.max(0, value - max)
                : null,
        };
      });
    return {
      assessment: raw?.summary
        ? {
            isCompliant:
              raw.isCompliant === true ||
              String(raw.overallStatus ?? '').toUpperCase() === 'COMPLIANT',
            counts: raw.summary,
            gaps,
          }
        : null,
      overrides,
      unsupported,
    };
  }

  /**
   * 写文案：名称、卖点、描述；订单定制草稿忽略卖点。
   * 封面标题已下线（2026-11-29）：不再写入，也不再参与合规扫描。
   */
  async writeCopy(patch: {
    name?: string;
    sellingPoint?: string;
    description?: string;
  }): Promise<string[]> {
    const sellingPoint =
      this.designMode === 'ORDER' ? undefined : patch.sellingPoint;
    if (patch.name) {
      const length = countRecipeNameLength(patch.name);
      if (length > RECIPE_NAME_MAX_LENGTH) {
        throw new AgentToolError(
          'NAME_TOO_LONG',
          `食谱名称最多 ${RECIPE_NAME_MAX_LENGTH} 个字（当前 ${length} 字）`,
        );
      }
    }
    const hits = scanForbiddenClaims(
      patch.name,
      undefined,
      sellingPoint,
      patch.description,
    );
    if (hits.length > 0) {
      throw new AgentToolError(
        'COPY_COMPLIANCE',
        `文案含禁用表述：${hits.join('、')}；请改写后再提交`,
      );
    }

    const draft = (await this.designer.getDraft(
      this.draftId,
      this.access,
    )) as any;
    const changed: string[] = [];

    if (patch.name) {
      if (draft.series?.id) {
        await this.designer.renameSeries(
          draft.series.id,
          { name: patch.name } as any,
          this.access,
        );
      } else {
        await this.designer.updateDraft(
          this.draftId,
          { name: patch.name } as any,
          this.access,
        );
      }
      changed.push('名称');
    }

    const presentation: Record<string, string> = {};
    if (sellingPoint !== undefined) {
      presentation.sellingPoint = sellingPoint;
      changed.push('卖点');
    }
    if (patch.description !== undefined) {
      presentation.description = patch.description;
      changed.push('描述');
    }
    if (Object.keys(presentation).length > 0) {
      await this.designer.updateDraftPresentation(
        this.draftId,
        presentation as any,
        this.access,
      );
    }

    return changed;
  }

  /** 更新定制食谱名称（ORDER 上限 12 字 + 合规检查）。 */
  async updateRecipeName(name: string): Promise<{ name: string }> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new AgentToolError('INVALID_ARGUMENT', '食谱名称不能为空');
    }
    const length = countRecipeNameLength(trimmed);
    if (length > RECIPE_NAME_MAX_LENGTH) {
      throw new AgentToolError(
        'NAME_TOO_LONG',
        `食谱名称最多 ${RECIPE_NAME_MAX_LENGTH} 个字（当前 ${length} 字）`,
      );
    }
    const hits = scanForbiddenClaims(trimmed);
    if (hits.length > 0) {
      throw new AgentToolError(
        'COPY_COMPLIANCE',
        `名称含禁用表述：${hits.join('、')}；请改写后再提交`,
      );
    }
    const draft = (await this.designer.getDraft(
      this.draftId,
      this.access,
    )) as any;
    if (draft.series?.id) {
      await this.designer.renameSeries(
        draft.series.id,
        { name: trimmed } as any,
        this.access,
      );
    } else {
      await this.designer.updateDraft(
        this.draftId,
        { name: trimmed } as any,
        this.access,
      );
    }
    return { name: trimmed };
  }

  /** 更新设计思路（designRationale，走定制线专属禁用词表：拦疗效/药物词，不误拦顾客档案客观病史与过敏原）。 */
  async updateDesignRationale(
    rationale: string,
  ): Promise<{ designRationale: string }> {
    const trimmed = rationale.trim();
    if (!trimmed) {
      throw new AgentToolError('INVALID_ARGUMENT', '设计思路不能为空');
    }
    const forbiddenClaims =
      typeof this.designer.resolveDesignRationaleForbiddenClaims === 'function'
        ? await this.designer.resolveDesignRationaleForbiddenClaims()
        : undefined;
    const hits = scanDesignRationaleClaims(trimmed, forbiddenClaims);
    if (hits.length > 0) {
      throw new AgentToolError(
        'COPY_COMPLIANCE',
        `设计思路含禁用表述：${hits.join('、')}；请改写后再提交`,
      );
    }
    await this.designer.updateDraftPresentation(
      this.draftId,
      { designRationale: trimmed } as any,
      this.access,
    );
    return { designRationale: trimmed };
  }

  private projectMacroPreview(
    result: any,
    itemCount: number,
    overrides?: AssessmentTargetOverride[],
  ): MacroPreviewSummary {
    const assessment = result?.assessment ?? {};
    const totalWeightG = Number(
      result?.totalWeightG ?? assessment?.totalWeightG ?? 0,
    );
    const panel = buildPanelMetricsSnapshot(assessment, totalWeightG);
    const energyKcal = toNumber(assessment.totalEnergyKcal);
    const dryMatterG =
      toNumber(assessment.dryMatterG) ?? toNumber(assessment.totalDryMatterG);
    const energyDensityKcalPerKg =
      toNumber(assessment.energyDensityKcalPerKg) ??
      (totalWeightG > 0 && energyKcal !== null
        ? (energyKcal / totalWeightG) * 1000
        : null);
    const dryMatterEnergyDensityKcalPerKg =
      panel?.dryMatterEnergyDensityKcalPerKg ??
      (dryMatterG !== null && dryMatterG > 0 && energyKcal !== null
        ? (energyKcal / dryMatterG) * 1000
        : null);

    const macroMetrics = assessment.macroMetrics ?? {};
    const readMacro = (key: string, energyFactor = 0) => {
      const grams = toNumber(macroMetrics?.[key]?.total);
      const asFedPercent =
        grams !== null && totalWeightG > 0
          ? (grams * 100) / totalWeightG
          : null;
      const energyPercent =
        energyFactor > 0 &&
        grams !== null &&
        energyKcal !== null &&
        energyKcal > 0
          ? (grams * energyFactor * 100) / energyKcal
          : null;
      return {
        grams,
        asFedPercent,
        dryMatterPercent: toNumber(macroMetrics?.[key]?.dryMatterPercent),
        ...(energyFactor > 0 ? { energyPercent } : {}),
      };
    };

    const macroKeySet = new Set([
      'protein',
      'crudeProtein',
      'fat',
      'crudeFat',
      'fiber',
      'crudeFiber',
      'carbohydrate',
      'nfe',
      'moisture',
      'ash',
    ]);
    const overrideByKey = new Map(
      (overrides ?? []).map((o) => [String(o.nutrientKey).toLowerCase(), o]),
    );
    const groups: any[] = Array.isArray(assessment.groupedEntries)
      ? assessment.groupedEntries
      : [];
    const isMacroEntry = (entry: any) => {
      const key = String(entry?.nutrientKey ?? entry?.key ?? '');
      const cleanKey = key.replace(/^macros\./i, '');
      const category = String(entry?.category ?? '').toUpperCase();
      return (
        category === 'MACROS' ||
        macroKeySet.has(cleanKey) ||
        macroKeySet.has(key)
      );
    };

    const macroEntries = groups.filter(isMacroEntry);
    const macroTargets = macroEntries.map((entry) => {
      const key = String(entry.nutrientKey ?? entry.key ?? '');
      const matchedOverride = overrideByKey.get(key.toLowerCase());
      const overrideSource = matchedOverride?.overrideSource ?? entry.overrideSource;
      return {
        key,
        label: String(entry.label ?? entry.name ?? key),
        status: String(entry.status ?? ''),
        value: toNumber(entry.currentValue ?? entry.value),
        min: toNumber(entry.minValue ?? entry.min),
        max: toNumber(entry.maxValue ?? entry.max),
        unit: String(entry.unit ?? ''),
        ...(matchedOverride || entry.overriddenByPlan === true
          ? {
              overriddenByPlan: true,
              ...(overrideSource ? { overrideSource } : {}),
            }
          : {}),
      };
    });

    const macroMissingData = macroEntries
      .filter((entry) => {
        const status = String(entry?.status ?? '');
        const contributors = Array.isArray(entry?.contributors)
          ? entry.contributors
          : [];
        const allMissing =
          entry?.missingAsZero === true &&
          contributors.length > 0 &&
          contributors.every(
            (c: any) =>
              c?.missing === true ||
              c?.missingAsZero === true ||
              c?.amount === null ||
              c?.amount === undefined,
          );
        return status === 'MISSING_DATA' || allMissing;
      })
      .map((entry) => {
        const contributors = Array.isArray(entry.contributors)
          ? entry.contributors
          : [];
        const missingItemCount = contributors.filter(
          (c: any) =>
            c?.missing === true ||
            c?.missingAsZero === true ||
            c?.amount === null ||
            c?.amount === undefined,
        ).length;
        return {
          key: String(entry.nutrientKey ?? entry.key ?? ''),
          label: String(entry.label ?? entry.name ?? ''),
          missingItemCount,
          totalItemCount: contributors.length,
          allMissing:
            contributors.length > 0 && missingItemCount === contributors.length,
        };
      });

    return {
      totalWeightG,
      energyKcal,
      dryMatterG,
      energyDensityKcalPerKg,
      dryMatterEnergyDensityKcalPerKg,
      macros: {
        crudeProtein: readMacro('crudeProtein', 3.5),
        fat: readMacro('crudeFat', 8.5),
        fiber: readMacro('fiber', 0),
        carbohydrate: readMacro('carbohydrate', 3.5),
        moisture: readMacro('moisture', 0),
      },
      ...(panel
        ? {
            keyRatios: panel.ratios,
          }
        : {}),
      macroTargets,
      macroMissingData,
      batch: {
        itemCount,
        totalWeightG,
        energyKcal,
      },
    };
  }
}

function buildPanelMetricsSnapshot(
  assessment: any,
  fallbackTotalWeightG: number,
): PanelMetricsSnapshot | undefined {
  if (!isRecord(assessment)) return undefined;
  const macroMetrics = isRecord(assessment.macroMetrics)
    ? assessment.macroMetrics
    : null;
  const groups = Array.isArray(assessment.groupedEntries)
    ? assessment.groupedEntries
    : [];
  const findRatio = (key: string): number | null => {
    const found = groups.find(
      (entry: any) => String(entry?.nutrientKey ?? entry?.key ?? '') === key,
    );
    const val = toNumber(found?.currentValue ?? found?.value);
    if (val === 0 && found?.missingAsZero) {
      return null;
    }
    return val;
  };
  const caP = findRatio('calciumPhosphorusRatio');
  const omega = findRatio('omega6Omega3Ratio');
  if (!macroMetrics && caP === null && omega === null) {
    return undefined;
  }

  const totalWeightG =
    toNumber(assessment.totalWeightG) ?? fallbackTotalWeightG;
  const totalEnergyKcal = toNumber(assessment.totalEnergyKcal);
  const dryMatterG =
    toNumber(assessment.dryMatterG) ?? toNumber(assessment.totalDryMatterG);
  const energyDensityKcalPerKg =
    toNumber(assessment.energyDensityKcalPerKg) ??
    (totalWeightG > 0 && totalEnergyKcal !== null
      ? (totalEnergyKcal / totalWeightG) * 1000
      : null);
  const dmPer100g = toNumber(assessment.dryMatterEnergyKcalPer100g);
  const dryMatterEnergyDensityKcalPerKg =
    dmPer100g !== null
      ? dmPer100g * 10
      : dryMatterG !== null && dryMatterG > 0 && totalEnergyKcal !== null
        ? (totalEnergyKcal / dryMatterG) * 1000
        : null;

  const buildRow = (key: string, energyFactor: number): PanelMacroRow => {
    const metric = macroMetrics?.[key];
    const grams = toNumber(metric?.total);
    const asFedPercent =
      grams !== null && totalWeightG > 0 ? (grams * 100) / totalWeightG : null;
    const dryMatterPercent = toNumber(metric?.dryMatterPercent);
    const energyPercent =
      grams !== null && totalEnergyKcal !== null && totalEnergyKcal > 0
        ? (grams * energyFactor * 100) / totalEnergyKcal
        : null;
    return {
      grams,
      asFedPercent,
      dryMatterPercent,
      energyPercent,
    };
  };

  const moistureRow = buildRow('moisture', 0);

  return {
    totalWeightG,
    totalEnergyKcal,
    dryMatterG,
    moisturePercent: moistureRow.asFedPercent,
    energyDensityKcalPerKg,
    dryMatterEnergyDensityKcalPerKg,
    macros: {
      crudeProtein: buildRow('crudeProtein', 3.5),
      crudeFat: buildRow('crudeFat', 8.5),
      carbohydrate: buildRow('carbohydrate', 3.5),
      fiber: buildRow('fiber', 0),
      ash: buildRow('ash', 0),
      moisture: moistureRow,
    },
    ratios: {
      calciumPhosphorusRatio: caP,
      omega6Omega3Ratio: omega,
    },
  };
}

function resolveDraftItemNonGramUnit(item: any): string | undefined {
  const meta = item?.nutritionFood?.nutritionData?.meta;
  if (!isRecord(meta)) return undefined;
  const rawBasisType = meta.rawBasisType;
  if (typeof meta.amountUnitLabel === 'string' && meta.amountUnitLabel.trim()) {
    const label = meta.amountUnitLabel.trim();
    return label.toLowerCase() === 'g' ? undefined : label;
  }
  if (rawBasisType === 'PER_SERVING') {
    if (
      typeof meta.servingUnitLabel === 'string' &&
      meta.servingUnitLabel.trim()
    ) {
      const label = meta.servingUnitLabel.trim();
      return label.toLowerCase() === 'g' ? undefined : label;
    }
    return '份';
  }
  if (rawBasisType === 'PER_1_ML' || rawBasisType === 'PER_100_ML') {
    return 'ml';
  }
  return undefined;
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return null;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 从草稿里读上次评估的缺口与提示。
 *
 * `assess` 已经把结果原子写回草稿（complianceStatus / assessmentSummary），
 * 这里只是把它投影出来，避免模型每轮为了看缺口再跑一次评估。
 */
function readStoredAssessment(draft: any): {
  gaps: Array<{
    key: string;
    label: string;
    status: string;
    value: number | null;
    min: number | null;
    max: number | null;
    unit: string;
  }>;
  warnings: DraftWarning[];
} {
  const entries = Array.isArray(draft?.complianceStatus)
    ? draft.complianceStatus
    : [];
  const gaps = entries
    .filter((entry: unknown) => {
      const status = String((entry as any)?.status ?? '');
      return status === 'DEFICIENT' || status === 'EXCESS';
    })
    .slice(0, MAX_AGENT_ASSESSMENT_GAPS)
    .map((entry: any) => ({
      key: String(entry?.nutrientKey ?? entry?.key ?? ''),
      label: String(entry?.label ?? entry?.name ?? ''),
      status: String(entry?.status ?? ''),
      value: toNumber(entry?.currentValue ?? entry?.value),
      min: toNumber(entry?.minValue ?? entry?.min),
      max: toNumber(entry?.maxValue ?? entry?.max),
      unit: String(entry?.unit ?? ''),
    }));

  const summary = isRecord(draft?.assessmentSummary)
    ? draft.assessmentSummary
    : {};
  const rawWarnings = Array.isArray(summary.allergenWarnings)
    ? summary.allergenWarnings
    : [];
  const warnings: DraftWarning[] = rawWarnings
    .filter(isRecord)
    .map((warning: Record<string, any>) => ({
      itemName: String(warning.itemName ?? ''),
      allergen: String(warning.allergen ?? ''),
      level: String(warning.level ?? 'WARNING'),
      message: String(warning.message ?? ''),
      kind: warning.kind === 'AVOID' ? 'AVOID' : 'ALLERGY',
    }));

  return { gaps, warnings };
}

function buildPreparationChange(
  item: any,
  before: string | null | undefined,
  after: string | null | undefined,
  source: 'DRAFT' | 'HISTORY',
): PreparationChange | undefined {
  const itemId = String(item?.id ?? '');
  const beforeText = String(before ?? '').trim();
  const afterText = String(after ?? '').trim();
  if (!itemId || !beforeText || !afterText || beforeText === afterText) {
    return undefined;
  }
  const itemName = String(
    item?.ingredient?.name ??
      item?.nutritionFood?.displayNameZh ??
      item?.nutritionFood?.name ??
      '原料',
  );
  return { itemId, itemName, before: beforeText, after: afterText, source };
}

function round(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3) : '?';
}

function formatDose(value: number): string {
  if (!Number.isFinite(value)) return '?';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs < 0.01) return String(Number(value.toPrecision(2)));
  return String(Number(value.toFixed(3)));
}

function mapAssessmentContributors(
  contributors: unknown[],
): AssessmentRatioParty['contributors'] {
  return contributors.slice(0, 3).map((contributor: any) => ({
    itemName: String(contributor?.itemName ?? ''),
    amountUnit:
      typeof contributor?.amountUnit === 'string'
        ? contributor.amountUnit
        : undefined,
    ingredientType:
      typeof contributor?.ingredientType === 'string'
        ? contributor.ingredientType
        : undefined,
    amount: toNumber(contributor?.amount),
    unit: String(contributor?.unit ?? ''),
    missing: contributor?.missing === true,
    missingAsZero: contributor?.missingAsZero === true,
  }));
}

function buildContinuousDoseGuidance(input: {
  status: string;
  value: number | null;
  min: number | null;
  max: number | null;
  unit: string;
  expressionBasis?: string;
  totalEnergyKcal: number | null;
  supplement: any;
}): string | undefined {
  const {
    status,
    value,
    min,
    max,
    unit,
    expressionBasis,
    totalEnergyKcal,
    supplement,
  } = input;
  if (
    !supplement ||
    value === null ||
    !totalEnergyKcal ||
    totalEnergyKcal <= 0 ||
    expressionBasis === 'PER_100G_DRY_MATTER'
  ) {
    return undefined;
  }
  const amount = toNumber(supplement.amount);
  if (amount === null || amount <= 0) return undefined;
  const weightG = toNumber(supplement.weightG);
  const perRawUnit = weightG !== null && weightG > 0 ? amount / weightG : amount;
  const isMj = expressionBasis === 'PER_MJ_ME';
  const denominatorLabel = isMj ? 'MJ' : '1000kcal';
  const perUnitPerBasis = isMj
    ? perRawUnit / (totalEnergyKcal * 0.004184)
    : (perRawUnit / totalEnergyKcal) * 1000;
  if (perUnitPerBasis <= 0) return undefined;
  const unitLabel = String(supplement.amountUnit ?? '份');
  const densityLabel =
    Math.abs(perUnitPerBasis) < 0.001
      ? formatDose(perUnitPerBasis)
      : round(perUnitPerBasis);

  if (status === 'DEFICIENT' && min !== null && value < min) {
    const delta = Math.max(0, min - value) / perUnitPerBasis;
    if (weightG !== null && weightG > 0) {
      return `1${unitLabel} ≈ ${densityLabel}${unit}/${denominatorLabel}；目标 ${min}${unit}；当前 ${formatDose(weightG)}${unitLabel}，建议调至约 ${formatDose(weightG + delta)}${unitLabel}（增加 ${formatDose(delta)}${unitLabel}）`;
    }
    return `1${unitLabel} ≈ ${densityLabel}${unit}/${denominatorLabel}；目标 ${min}${unit}；约需增加 ${formatDose(delta)}${unitLabel}`;
  }

  if (status === 'EXCESS' && max !== null && value > max) {
    const delta = Math.max(0, value - max) / perUnitPerBasis;
    if (weightG !== null && weightG > 0) {
      if (delta < weightG) {
        return `1${unitLabel} ≈ ${densityLabel}${unit}/${denominatorLabel}；上限 ${max}${unit}；当前 ${formatDose(weightG)}${unitLabel}，建议调至约 ${formatDose(Math.max(0, weightG - delta))}${unitLabel}（减少 ${formatDose(delta)}${unitLabel}）`;
      }
      return `1${unitLabel} ≈ ${densityLabel}${unit}/${denominatorLabel}；上限 ${max}${unit}；当前 ${formatDose(weightG)}${unitLabel} 即使移除仍超出上限，建议先移除该补剂并核查其余来源`;
    }
    return `1${unitLabel} ≈ ${densityLabel}${unit}/${denominatorLabel}；上限 ${max}${unit}；约需减少 ${formatDose(delta)}${unitLabel}`;
  }

  return undefined;
}

function buildRatioGapDetails(input: {
  min: number | null;
  max: number | null;
  value: number | null;
  allGroups: any[];
  totalEnergyKcal: number | null;
}): {
  ratioBreakdown?: AssessmentGap['ratioBreakdown'];
  doseGuidance?: string;
} {
  const calciumEntry = input.allGroups.find((entry) => {
    const k = String(entry?.nutrientKey ?? entry?.key ?? '');
    return k === 'calcium' || k === 'minerals.calcium';
  });
  const phosphorusEntry = input.allGroups.find((entry) => {
    const k = String(entry?.nutrientKey ?? entry?.key ?? '');
    return k === 'phosphorus' || k === 'minerals.phosphorus';
  });
  if (!calciumEntry || !phosphorusEntry) {
    return {
      doseGuidance: `钙磷比当前 ${input.value ?? '?'}（目标 ${input.min ?? '?'}–${input.max ?? '?'}）；请优先调用 solve_supplements 调整钙补充剂（如碳酸钙粉/鸡蛋壳粉/柠檬酸钙粉），不要盲目切回 FOOD 阶段改主食材`,
    };
  }

  const mapParty = (entry: any, fallbackKey: string, fallbackLabel: string): AssessmentRatioParty => ({
    key: String(entry.nutrientKey ?? entry.key ?? fallbackKey),
    label: String(entry.label ?? entry.name ?? fallbackLabel),
    value: toNumber(entry.currentValue ?? entry.value),
    min: toNumber(entry.minValue ?? entry.min),
    max: toNumber(entry.maxValue ?? entry.max),
    unit: String(entry.unit ?? ''),
    contributors: mapAssessmentContributors(
      Array.isArray(entry.contributors) ? entry.contributors : [],
    ),
  });

  const calciumParty = mapParty(calciumEntry, 'calcium', '钙');
  const phosphorusParty = mapParty(phosphorusEntry, 'phosphorus', '磷');

  const caContribs = Array.isArray(calciumEntry.contributors)
    ? calciumEntry.contributors
    : [];
  const caSupp = caContribs.find(
    (c: any) =>
      c?.ingredientType === 'SUPPLEMENT' &&
      toNumber(c.amount) !== null &&
      toNumber(c.amount)! > 0,
  );

  let suppSuggestion =
    '请直接调用 solve_supplements 自动配平钙补充剂（如碳酸钙粉/鸡蛋壳粉/柠檬酸钙粉），不要盲目退回 FOOD 阶段';
  if (
    caSupp &&
    calciumParty.value !== null &&
    phosphorusParty.value !== null &&
    phosphorusParty.value > 0 &&
    input.totalEnergyKcal &&
    input.totalEnergyKcal > 0
  ) {
    const caAmount = toNumber(caSupp.amount)!;
    const caWeight = toNumber(caSupp.weightG);
    const perRawUnit = caWeight !== null && caWeight > 0 ? caAmount / caWeight : caAmount;
    const caPerUnit = (perRawUnit / input.totalEnergyKcal) * 1000;
    const lower = input.min ?? 1.0;
    const upper = input.max ?? 2.0;
    const targetRatio = Math.min(upper, Math.max(lower, 1.35));
    let desiredCa = targetRatio * phosphorusParty.value;
    if (calciumParty.min !== null) desiredCa = Math.max(calciumParty.min, desiredCa);
    if (calciumParty.max !== null) desiredCa = Math.min(calciumParty.max, desiredCa);
    if (caPerUnit > 0) {
      const deltaUnits = (desiredCa - calciumParty.value) / caPerUnit;
      const unitLabel = String(caSupp.amountUnit ?? '份');
      const suggestedWeight =
        caWeight !== null && caWeight > 0
          ? Math.max(0, caWeight + deltaUnits)
          : null;
      suppSuggestion =
        suggestedWeight !== null
          ? `钙主要补剂「${String(caSupp.itemName ?? '钙补剂')}」当前 ${formatDose(caWeight!)}${unitLabel}，约调至 ${formatDose(suggestedWeight)}${unitLabel}（或直接调用 solve_supplements 配平，不要盲目切回 FOOD 阶段）`
          : `建议用 solve_supplements 调整钙补剂「${String(caSupp.itemName ?? '钙补剂')}」（不要盲目切回 FOOD 阶段）`;
    }
  }

  return {
    ratioBreakdown: {
      calcium: calciumParty,
      phosphorus: phosphorusParty,
    },
    doseGuidance: `当前钙 ${calciumParty.value ?? '?'}${calciumParty.unit} / 磷 ${phosphorusParty.value ?? '?'}${phosphorusParty.unit} = 钙磷比 ${input.value ?? '?'}（目标 ${input.min ?? '?'}–${input.max ?? '?'}）；${suppSuggestion}`,
  };
}

function classifyDraftItemFoodCategory(
  item: any,
  resolvedName: string,
): 'EDIBLE_SALT' | 'FUNCTIONAL_OIL' | 'OTHER' {
  if (isEdibleSaltName(resolvedName)) {
    return 'EDIBLE_SALT';
  }
  const props =
    item?.ingredient?.properties &&
    typeof item.ingredient.properties === 'object' &&
    !Array.isArray(item.ingredient.properties)
      ? (item.ingredient.properties as Record<string, unknown>)
      : {};
  const cfctClass =
    typeof props.cfct_class === 'string' ? props.cfct_class.trim() : '';
  const nfCat = String(item?.nutritionFood?.category ?? '').toUpperCase();
  const prepState = String(
    item?.nutritionFood?.preparationState ?? '',
  ).toUpperCase();
  if (cfctClass === '油脂类' || nfCat === 'OIL' || prepState === 'OIL') {
    return 'FUNCTIONAL_OIL';
  }
  return 'OTHER';
}

function checkBoundWorsened(
  label: string,
  unit: string,
  beforeVal: number | null,
  afterVal: number | null,
  minVal: number | null,
  maxVal: number | null,
): string | null {
  if (afterVal === null || !Number.isFinite(afterVal)) return null;
  const violation = (v: number | null): number => {
    if (v === null || !Number.isFinite(v)) return 0;
    if (minVal !== null && v < minVal) return minVal - v;
    if (maxVal !== null && v > maxVal) return v - maxVal;
    return 0;
  };
  const vBefore = violation(beforeVal);
  const vAfter = violation(afterVal);
  if (vAfter <= 1e-6 || vAfter <= vBefore + 1e-6) {
    return null;
  }
  if (maxVal !== null && afterVal > maxVal) {
    return `${label}由 ${beforeVal?.toFixed(2) ?? '?'}${unit} 升至 ${afterVal.toFixed(2)}${unit}，超过上限 ${maxVal}${unit}`;
  }
  return `${label}由 ${beforeVal?.toFixed(2) ?? '?'}${unit} 降至 ${afterVal.toFixed(2)}${unit}，低于下限 ${minVal}${unit}`;
}
