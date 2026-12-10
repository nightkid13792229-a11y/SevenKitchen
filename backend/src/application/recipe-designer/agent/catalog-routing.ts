/**
 * 通用食谱（CATALOG）五场景自动路由与跨生命阶段安全门禁。
 *
 * 优先级（从高到低）：
 * 1. 场景 5（跨生命阶段家族特殊健康需求安全门禁）：
 *    若当前草稿自身未确认正式方案、同家族阶段也没有已确认方案，但跨家族阶段
 *    （成犬 ↔ 幼犬/繁殖期）已有已确认的正式方案，则不管当前草稿是否为空（含手工复制原料后）
 *    都强制先停在 `PLAN` 阶段由人工确认适配目标生命阶段的约束后才能继续；
 * 2. 场景 3（同家族阶段继承，如普通成年犬 ↔ 低能量成年犬/老年犬；14周+幼犬 ↔ 14周-幼犬/繁殖期）：
 *    优先继承同家族推荐样板的已确认正式方案并直达 `DESIGN / FOOD`；
 * 3. 场景 2（已有原料老食谱修订）：
 *    当前草稿已有原料（`itemsCount > 0`），直接进入 `DESIGN / FOOD` 跳过方案与重新选材卡；
 * 4. 场景 3/4（同系列空白阶段复用现有主食骨架）：
 *    同家族有已配阶段 → 场景 3；跨家族仅常规配方（无正式特殊方案）→ 场景 4；均直达 `DESIGN / FOOD`；
 * 5. 场景 1（全新空白通用系列，含 1A 未定分类 / 1B 已带分类）：
 *    统一进入 `PLAN`（不再进入旧版 `SELECT` 选材卡）：1A 先做货架空白分析并请老板确认后代挂分类，
 *    1B 先做「主蛋白 × 功能定位 × 货架现状」冲突体检；常规无冲突可直推 `DESIGN / FOOD`，
 *    特殊需求出方案卡待确认后推进 `DESIGN / FOOD`。
 */
import {
  getSeriesLifeStageLabel,
  getTemplateStagePriorityList,
  isSameLifeStageFamily,
} from '../../../domain/recipe-designer/series-stage-template';
import type { AgentDesignStage, AgentPhase } from './phase-policy';
import type { AgentNutritionPlan } from './propose-plan';

export interface CatalogSeriesSiblingStage {
  draftId: string;
  name: string;
  lifeStage: string | null;
  itemsCount: number;
  confirmedPlan?: AgentNutritionPlan | null;
  planConfirmedAt?: Date | string | null;
}

export interface CatalogRoutingInput {
  currentDraftId: string;
  currentLifeStage: string | null;
  currentDraftItemsCount: number;
  currentDraftConfirmedPlan?: AgentNutritionPlan | null;
  currentDraftPlanConfirmedAt?: Date | string | null;
  siblingStages: CatalogSeriesSiblingStage[];
  hasHealthNeedTaxonomy?: boolean;
  hasAnyTaxonomy?: boolean;
}

export interface CatalogRoutingDecision {
  phase: AgentPhase;
  designStage: AgentDesignStage;
  scenario: 1 | 2 | 3 | 4 | 5;
  subScenario?: '1A_EMPTY_TAXONOMY' | '1B_HAS_TAXONOMY';
  catalogMode: 'ROUTINE' | 'SPECIAL';
  inheritedPlan: {
    plan: AgentNutritionPlan;
    sourceDraftId: string;
    sourceStage: string;
    sourceStageLabel: string;
    confirmedAt: string | null;
  } | null;
  crossFamilyPlanSource: {
    draftId: string;
    stage: string;
    stageLabel: string;
    plan: AgentNutritionPlan;
  } | null;
  reason: string;
}

export function hasFormalPlanContent(
  plan: AgentNutritionPlan | null | undefined,
): boolean {
  if (!plan || typeof plan !== 'object') return false;
  const hasConstraints =
    Array.isArray(plan.constraints) && plan.constraints.length > 0;
  const hasNonNutrient =
    Array.isArray(plan.nonNutrient) && plan.nonNutrient.length > 0;
  return hasConstraints || hasNonNutrient;
}

export function cleanPlanSnapshot(plan: AgentNutritionPlan): AgentNutritionPlan {
  const { pendingRevision: _ignored, ...rest } = plan;
  return {
    ...rest,
    summary: typeof rest.summary === 'string' ? rest.summary : '',
    constraints: Array.isArray(rest.constraints) ? rest.constraints : [],
    nonNutrient: Array.isArray(rest.nonNutrient) ? rest.nonNutrient : [],
  };
}

function toIsoStringOrNull(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function resolveCatalogInitialSessionState(
  input: CatalogRoutingInput,
): CatalogRoutingDecision {
  const priorityOrder = getTemplateStagePriorityList(input.currentLifeStage);
  const stageRank = (stage: string | null): number => {
    if (!stage) return priorityOrder.length + 1;
    const idx = priorityOrder.indexOf(stage as any);
    return idx === -1 ? priorityOrder.length : idx;
  };

  const siblings = input.siblingStages
    .filter((s) => s.draftId !== input.currentDraftId)
    .slice()
    .sort((a, b) => stageRank(a.lifeStage) - stageRank(b.lifeStage));

  const currentHasConfirmedPlan = Boolean(
    input.currentDraftPlanConfirmedAt &&
      hasFormalPlanContent(input.currentDraftConfirmedPlan),
  );

  const isConfirmedSpecial = (s: CatalogSeriesSiblingStage): boolean =>
    Boolean(s.planConfirmedAt && hasFormalPlanContent(s.confirmedPlan));

  const sameFamilySiblings = siblings.filter((s) =>
    isSameLifeStageFamily(input.currentLifeStage, s.lifeStage),
  );
  const crossFamilySiblings = siblings.filter(
    (s) => !isSameLifeStageFamily(input.currentLifeStage, s.lifeStage),
  );

  const sameFamilyConfirmed = sameFamilySiblings.find(isConfirmedSpecial);
  const crossFamilyConfirmed = crossFamilySiblings.find(isConfirmedSpecial);

  // 场景 5 最高优先级：跨成犬↔幼犬/繁殖期绝不静默套用临床上限，含手工复制原料后也必须先确认方案
  if (
    !currentHasConfirmedPlan &&
    !sameFamilyConfirmed &&
    crossFamilyConfirmed &&
    crossFamilyConfirmed.confirmedPlan
  ) {
    const stage = crossFamilyConfirmed.lifeStage ?? '';
    const stageLabel =
      (stage ? getSeriesLifeStageLabel(stage) : '') ||
      crossFamilyConfirmed.name ||
      '其他生命阶段';
    return {
      phase: 'PLAN',
      designStage: 'FOOD',
      scenario: 5,
      catalogMode: 'SPECIAL',
      inheritedPlan: null,
      crossFamilyPlanSource: {
        draftId: crossFamilyConfirmed.draftId,
        stage,
        stageLabel,
        plan: cleanPlanSnapshot(crossFamilyConfirmed.confirmedPlan),
      },
      reason: `同系列跨生命阶段（${stageLabel}）存在已确认特殊健康需求方案，需先核查目标生命阶段 FEDIAF 底线并重新确认方案`,
    };
  }

  // 场景 3（带特殊健康需求同家族静默继承）
  if (!currentHasConfirmedPlan && sameFamilyConfirmed?.confirmedPlan) {
    const stage = sameFamilyConfirmed.lifeStage ?? '';
    const stageLabel =
      (stage ? getSeriesLifeStageLabel(stage) : '') ||
      sameFamilyConfirmed.name ||
      '推荐样板阶段';
    return {
      phase: 'DESIGN',
      designStage: 'FOOD',
      scenario: 3,
      catalogMode: 'SPECIAL',
      inheritedPlan: {
        plan: cleanPlanSnapshot(sameFamilyConfirmed.confirmedPlan),
        sourceDraftId: sameFamilyConfirmed.draftId,
        sourceStage: stage,
        sourceStageLabel: stageLabel,
        confirmedAt: toIsoStringOrNull(sameFamilyConfirmed.planConfirmedAt),
      },
      crossFamilyPlanSource: null,
      reason: `同家族推荐样板（${stageLabel}）已有已确认特殊健康需求方案，静默继承并直接进入 FOOD 配比阶段`,
    };
  }

  // 场景 2：草稿本身已有原料，直接进入 DESIGN / FOOD
  if (input.currentDraftItemsCount > 0) {
    return {
      phase: 'DESIGN',
      designStage: 'FOOD',
      scenario: 2,
      catalogMode:
        currentHasConfirmedPlan || input.hasHealthNeedTaxonomy
          ? 'SPECIAL'
          : 'ROUTINE',
      inheritedPlan: null,
      crossFamilyPlanSource: null,
      reason:
        '当前草稿已有原料，跳过方案与重新选材直接进入 FOOD 食材与宏量调整阶段',
    };
  }

  // 场景 3（同家族常规样板骨架复用）
  const sameFamilyWithItems = sameFamilySiblings.find((s) => s.itemsCount > 0);
  if (sameFamilyWithItems) {
    return {
      phase: 'DESIGN',
      designStage: 'FOOD',
      scenario: 3,
      catalogMode: input.hasHealthNeedTaxonomy ? 'SPECIAL' : 'ROUTINE',
      inheritedPlan: null,
      crossFamilyPlanSource: null,
      reason: `同家族样板（${sameFamilyWithItems.name || sameFamilyWithItems.lifeStage || '同系列'}）已有主食材骨架，直接进入 FOOD 阶段适配克重与补剂`,
    };
  }

  // 场景 4（跨家族常规配方：无特殊健康需求约束，沿用系列主食材骨架直达 FOOD）
  const crossFamilyWithItems = crossFamilySiblings.find((s) => s.itemsCount > 0);
  if (crossFamilyWithItems) {
    return {
      phase: 'DESIGN',
      designStage: 'FOOD',
      scenario: 4,
      catalogMode: input.hasHealthNeedTaxonomy ? 'SPECIAL' : 'ROUTINE',
      inheritedPlan: null,
      crossFamilyPlanSource: null,
      reason:
        '同系列其他阶段已有常规配方骨架（无特殊健康需求方案），直接进入 FOOD 阶段适配当前生命阶段 FEDIAF 标准',
    };
  }

  // 场景 1：全新空白系列（1A 未定分类 / 1B 已带分类），统一进入 PLAN 阶段协作
  const hasAnyTaxonomy = Boolean(
    input.hasAnyTaxonomy ?? input.hasHealthNeedTaxonomy,
  );
  const subScenario: '1A_EMPTY_TAXONOMY' | '1B_HAS_TAXONOMY' = hasAnyTaxonomy
    ? '1B_HAS_TAXONOMY'
    : '1A_EMPTY_TAXONOMY';
  return {
    phase: 'PLAN',
    designStage: 'FOOD',
    scenario: 1,
    subScenario,
    catalogMode: input.hasHealthNeedTaxonomy ? 'SPECIAL' : 'ROUTINE',
    inheritedPlan: null,
    crossFamilyPlanSource: null,
    reason: !hasAnyTaxonomy
      ? '全新空白系列（尚未配置需求分类）：先扫描货架空白推荐 2–3 个立项建议，确认后自动挂接分类并推进设计'
      : input.hasHealthNeedTaxonomy
        ? '全新空白特殊健康需求系列：先做主蛋白 × 功能定位冲突体检与专题证据核查，提交营养方案卡待人工确认'
        : '全新空白常规通用系列（已带分类）：先做主蛋白 × 功能定位冲突体检，无冲突按 FEDIAF 通用标准直接进入配比',
  };
}
