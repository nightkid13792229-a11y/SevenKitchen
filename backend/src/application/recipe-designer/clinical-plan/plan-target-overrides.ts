import type {
  AssessmentOverrideSource,
  AssessmentTargetOverride,
  FediafAssessmentTarget,
} from '../../../domain/recipe-designer/types';
import {
  convertNutrientValue,
  normalizeNutrientUnit,
} from '../../../domain/recipe-designer/unit-conversion';
import {
  canonicalNutrientKey,
  type AgentNutritionPlan,
  type AgentPlanConstraint,
} from './clinical-plan.types';

const KEY_ALIASES: Record<string, string[]> = {
  fat: ['fat', 'crudeFat'],
  protein: ['protein', 'crudeProtein'],
  fiber: ['fiber', 'crudeFiber'],
  carbohydrate: ['carbohydrate', 'nfe'],
  sodium: ['sodium'],
  calcium: ['calcium'],
  phosphorus: ['phosphorus'],
  caPRatio: ['calciumPhosphorusRatio', 'ca_p_ratio'],
  linoleicAcid: ['linoleicAcid', 'linoleic_acid'],
  epaDha: ['epaDha', 'epa_dha', 'omega3', 'omega_3'],
};

export function findMatchingFediafTargets(
  key: string,
  targets: FediafAssessmentTarget[],
): FediafAssessmentTarget[] {
  const canonKey = canonicalNutrientKey(key);
  const aliases = KEY_ALIASES[canonKey] ?? [canonKey, key];
  const directMatches = targets.filter(
    (target) =>
      aliases.includes(target.nutrientKey) ||
      canonicalNutrientKey(target.nutrientKey) === canonKey,
  );
  if (directMatches.length > 0 || canonKey !== 'selenium') {
    return directMatches;
  }
  return targets.filter(
    (target) =>
      target.nutrientKey === 'seleniumWetDiet' ||
      target.nutrientKey === 'seleniumDryDiet',
  );
}

export interface PlanTargetResolution {
  overrides: AssessmentTargetOverride[];
  unsupported: Array<{ key: string; reason: string }>;
}

/**
 * 把已确认方案的数值约束翻译成评估引擎的 target overrides。
 *
 * - 只覆盖方案明确写到的方向；缺失的一侧沿用 FEDIAF 基线；
 * - PERCENT_DM / PER_1000_KCAL 直接映射；
 * - PER_MJ 换算成 /1000 kcal；
 * - G_PER_DAY / OTHER 暂不自动评估，明确列 unsupported。
 */
export function buildPlanTargetOverrides(
  plan: AgentNutritionPlan,
  targets: FediafAssessmentTarget[],
): PlanTargetResolution {
  return buildConstraintTargetOverrides(plan.constraints, targets, 'PLAN');
}

/**
 * 把通用食谱设计期口头微调目标（workingTargets）翻译成评估引擎 target overrides，
 * 标记为 `overrideSource: 'WORKING_TARGET'`，仅用于编辑期与 Agent 配比。
 */
export function buildWorkingTargetOverrides(
  workingTargets: AgentPlanConstraint[],
  targets: FediafAssessmentTarget[],
): PlanTargetResolution {
  return buildConstraintTargetOverrides(
    workingTargets,
    targets,
    'WORKING_TARGET',
  );
}

/**
 * 合并正式营养方案（`PLAN`）与设计期内部调整目标（`WORKING_TARGET`）。
 *
 * - 正式 `PLAN` 永远优先生效（`overrideSource: 'PLAN'`）；
 * - `WORKING_TARGET` 仅补充正式方案未覆盖的营养素，且按同一评估目标键去重，后项覆盖前项；
 * - 若 `workingTargets` 解析异常，仅忽略设计期目标而保留正式方案，调用方可通过 `onWorkingTargetError` 记日志。
 */
export function mergePlanAndWorkingTargetOverrides(input: {
  plan?: AgentNutritionPlan | null;
  workingTargets?: AgentPlanConstraint[] | null;
  targets: FediafAssessmentTarget[];
  includePlan?: boolean;
  includeWorkingTargets?: boolean;
  onWorkingTargetError?: (error: unknown) => void;
}): AssessmentTargetOverride[] {
  const includePlan = input.includePlan ?? true;
  const includeWorkingTargets = input.includeWorkingTargets ?? true;
  const planOverrides =
    includePlan &&
    input.plan &&
    Array.isArray(input.plan.constraints) &&
    input.plan.constraints.length > 0
      ? buildPlanTargetOverrides(input.plan, input.targets).overrides
      : [];

  let workingOverrides: AssessmentTargetOverride[] = [];
  if (
    includeWorkingTargets &&
    Array.isArray(input.workingTargets) &&
    input.workingTargets.length > 0
  ) {
    try {
      const coveredKeys = new Set(
        planOverrides.map((override) => override.nutrientKey.toLowerCase()),
      );
      const dedupedWorking = new Map<string, AssessmentTargetOverride>();
      for (const override of buildWorkingTargetOverrides(
        input.workingTargets,
        input.targets,
      ).overrides) {
        const key = override.nutrientKey.toLowerCase();
        if (!coveredKeys.has(key)) {
          dedupedWorking.set(key, override);
        }
      }
      workingOverrides = Array.from(dedupedWorking.values());
    } catch (error) {
      input.onWorkingTargetError?.(error);
      workingOverrides = [];
    }
  }

  return [...planOverrides, ...workingOverrides];
}

function buildConstraintTargetOverrides(
  constraints: AgentPlanConstraint[],
  targets: FediafAssessmentTarget[],
  overrideSource: AssessmentOverrideSource,
): PlanTargetResolution {
  const dedupedOverrides = new Map<string, AssessmentTargetOverride>();
  const unsupported: Array<{ key: string; reason: string }> = [];

  for (const constraint of Array.isArray(constraints) ? constraints : []) {
    if (
      !constraint ||
      typeof constraint !== 'object' ||
      typeof constraint.key !== 'string' ||
      typeof constraint.unit !== 'string'
    ) {
      continue;
    }
    const rawMin = constraint.min ?? null;
    const rawMax = constraint.max ?? null;
    if (rawMin === null && rawMax === null) continue;
    if (
      (rawMin !== null && !Number.isFinite(rawMin)) ||
      (rawMax !== null && !Number.isFinite(rawMax))
    ) {
      continue;
    }
    const unit = constraint.unit.trim().toUpperCase();
    const candidates = findMatchingFediafTargets(constraint.key, targets);
    const ratioTarget = candidates.find(
      (target) => target.expressionBasis === 'RATIO',
    );
    let basis: 'DM' | 'PER_1000_KCAL' | 'RATIO';
    let factor = 1;
    if (ratioTarget && (unit === 'OTHER' || unit === 'RATIO')) {
      basis = 'RATIO';
    } else if (unit === 'PERCENT_DM') {
      // 读时保持向后兼容：历史持久化的 PERCENT_DM + mg/ug/IU 按原每 100g DM 口径读取不抛异常。
      basis = 'DM';
    } else if (unit === 'PER_KG_DM') {
      basis = 'DM';
      // 每千克干物质 -> 评估引擎每 100g 干物质精确乘以 0.1
      factor = 0.1;
    } else if (unit === 'PER_1000_KCAL') {
      basis = 'PER_1000_KCAL';
    } else if (unit === 'PER_MJ') {
      basis = 'PER_1000_KCAL';
      // 1 MJ = 239.006 kcal；1 g/MJ = 4.1839 g/1000 kcal
      factor = 4.1839;
    } else {
      unsupported.push({
        key: constraint.key,
        reason: `单位 ${constraint.unit} 暂不支持自动评估`,
      });
      continue;
    }

    if (candidates.length === 0) {
      const canonKey = canonicalNutrientKey(constraint.key);
      const hasMergedEpaDha =
        (canonKey === 'epa' || canonKey === 'dha') &&
        targets.some((t) => canonicalNutrientKey(t.nutrientKey) === 'epaDha');
      unsupported.push({
        key: constraint.key,
        reason: hasMergedEpaDha
          ? '自动评估引擎内置合并指标为 epaDha（EPA+DHA 合计）；当前单项仅作人工参考，不参与自动评估与补剂自动求解（如需自动评估可改用 epaDha）'
          : '通用评估里没有对应营养素，需要 Agent/人工按方案资料判断',
      });
      continue;
    }
    const desiredBasis =
      basis === 'RATIO'
        ? 'RATIO'
        : basis === 'DM'
          ? 'PER_100G_DRY_MATTER'
          : 'PER_1000_KCAL_ME';
    const base =
      candidates.find((target) => target.expressionBasis === desiredBasis) ??
      candidates[0];
    if (base.expressionBasis !== desiredBasis) {
      unsupported.push({
        key: constraint.key,
        reason: `通用评估没有 ${basis} 基准的对应目标`,
      });
      continue;
    }

    /**
     * 只覆盖方案明确写到的方向；缺失的一侧沿用基线的值。
     *
     * 方案值先按表达基准换算（PER_MJ → 每 1000kcal），再按营养素单位换算到
     * 目标单位；基线那一侧本来就是目标单位，不能再换算。两侧混用不同单位时，
     * 用一个 `unit` 字段统一解释会算错，所以这里直接换算成目标单位。
     */
    const targetUnit = base.unit;
    const planUnit = constraint.nutrientUnit?.trim() || targetUnit;
    const toTargetUnit = (value: number): number | null => {
      if (basis === 'RATIO') {
        return round(value);
      }
      const converted = convertNutrientValue(
        value * factor,
        planUnit,
        targetUnit,
      );
      return converted === null ? null : round(converted);
    };
    const minValue =
      rawMin === null ? base.minValue : toTargetUnit(rawMin);
    const maxValue =
      rawMax === null ? base.maxValue : toTargetUnit(rawMax);
    if (
      (rawMin !== null && minValue === null) ||
      (rawMax !== null && maxValue === null)
    ) {
      unsupported.push({
        key: constraint.key,
        reason: `单位 ${planUnit} 不能换算为评估标准单位 ${targetUnit}`,
      });
      continue;
    }

    const rawRangeText =
      rawMin !== null && rawMax !== null
        ? `${rawMin}–${rawMax}`
        : rawMin !== null
          ? `≥ ${rawMin}`
          : rawMax !== null
            ? `≤ ${rawMax}`
            : undefined;
    const normPlanUnit = normalizeNutrientUnit(planUnit);
    const isMicroPlanUnit =
      normPlanUnit === 'mg' || normPlanUnit === 'ug' || normPlanUnit === 'iu';
    const rawDryMatterLabel =
      basis === 'DM' && rawRangeText
        ? unit === 'PER_KG_DM'
          ? `${rawRangeText} ${planUnit}/kg DM`
          : isMicroPlanUnit
            ? `${rawRangeText} ${planUnit}/100g DM`
            : `${rawRangeText}% DM`
        : undefined;

    const resolvedSource =
      overrideSource === 'WORKING_TARGET'
        ? constraint.source?.trim() || '营养师本次调整指定'
        : constraint.source;

    dedupedOverrides.set(base.nutrientKey.toLowerCase(), {
      nutrientKey: base.nutrientKey,
      basis,
      minValue,
      maxValue,
      unit: targetUnit,
      citationId:
        constraint.citationId ??
        (overrideSource === 'WORKING_TARGET' ? 'working_target' : 'plan'),
      overrideSource,
      ...(resolvedSource ? { source: resolvedSource } : {}),
      ...(constraint.basis ? { basisLabel: constraint.basis } : {}),
      explicitMin: rawMin !== null,
      explicitMax: rawMax !== null,
      ...(rawDryMatterLabel ? { rawDryMatterLabel } : {}),
    });
  }

  return { overrides: Array.from(dedupedOverrides.values()), unsupported };
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}

const DRY_MATTER_LEGAL_MAX_KEYS = new Set([
  'copper',
  'iodine',
  'iron',
  'manganese',
  'zinc',
  'selenium',
  'seleniumWetDiet',
  'seleniumDryDiet',
]);

export interface CompactAssessmentBaselineOption {
  key: string;
  label: string;
  unit: 'PERCENT_DM' | 'PER_KG_DM' | 'PER_1000_KCAL' | 'OTHER';
  nutrientUnit: string;
}

export interface CompactAssessmentBaselineSummary {
  scenario: string | null;
  evaluableKeys: string[];
  evaluableOptions: CompactAssessmentBaselineOption[];
  legalMaxPerKgDm: Record<string, string>;
  nutritionalMaxPerKgDm: Record<string, string>;
  dryMatterMin: Record<string, string>;
}

/**
 * 从当前实时生效的 FEDIAF 评估目标动态生成紧凑基准速览（零静态配置、永久免维护）：
 * - 直接告诉模型评估引擎内置了哪些标准 nutrientKey（如 epaDha）；
 * - 直接按模型在 propose_plan 使用的口径（微量项 PER_KG_DM，宏量 % DM）列出欧盟法定上限、营养学上限与维持底线，省去翻书盲查。
 */
export function buildCompactAssessmentBaselineSummary(
  targets: FediafAssessmentTarget[],
  scenario?: string | null,
): CompactAssessmentBaselineSummary {
  const evaluableKeys: string[] = [];
  const evaluableOptions: CompactAssessmentBaselineOption[] = [];
  const seenKeys = new Set<string>();
  const legalMaxPerKgDm: Record<string, string> = {};
  const nutritionalMaxPerKgDm: Record<string, string> = {};
  const dryMatterMin: Record<string, string> = {};

  for (const target of Array.isArray(targets) ? targets : []) {
    if (!target?.nutrientKey) continue;
    const normUnit = normalizeNutrientUnit(target.unit);
    const isMicroUnit =
      normUnit === 'mg' || normUnit === 'ug' || normUnit === 'iu';
    const isRatio =
      target.expressionBasis === 'RATIO' ||
      target.category === 'RATIO' ||
      !target.unit ||
      target.unit === 'ratio' ||
      target.nutrientKey.toLowerCase().includes('ratio');

    if (!seenKeys.has(target.nutrientKey)) {
      seenKeys.add(target.nutrientKey);
      evaluableKeys.push(target.nutrientKey);
      const optionUnit: CompactAssessmentBaselineOption['unit'] = isRatio
        ? 'OTHER'
        : target.expressionBasis === 'PER_1000_KCAL_ME'
          ? 'PER_1000_KCAL'
          : isMicroUnit
            ? 'PER_KG_DM'
            : 'PERCENT_DM';
      evaluableOptions.push({
        key: target.nutrientKey,
        label: target.label || target.nutrientKey,
        unit: optionUnit,
        nutrientUnit: isRatio ? '' : (target.unit || ''),
      });
    }

    if (
      target.expressionBasis !== 'PER_100G_DRY_MATTER' &&
      target.expressionBasis !== 'RATIO'
    ) {
      continue;
    }

    if (target.minValue !== null && Number.isFinite(target.minValue)) {
      dryMatterMin[target.nutrientKey] = isRatio
        ? `${round(target.minValue)} : 1`
        : isMicroUnit
          ? `${round(target.minValue * 10)} ${target.unit}/kg DM`
          : `${round(target.minValue)}% DM`;
    }

    if (target.maxValue !== null && Number.isFinite(target.maxValue)) {
      const formattedMax = isRatio
        ? `${round(target.maxValue)} : 1`
        : isMicroUnit
          ? `${round(target.maxValue * 10)} ${target.unit}/kg DM`
          : `${round(target.maxValue)}% DM`;
      const isLegalMax =
        target.maxType === 'LEGAL_MAX' ||
        target.maxValueLabel === '欧盟法定上限' ||
        DRY_MATTER_LEGAL_MAX_KEYS.has(target.nutrientKey);
      if (isLegalMax) {
        legalMaxPerKgDm[target.nutrientKey] = formattedMax;
      } else {
        nutritionalMaxPerKgDm[target.nutrientKey] = formattedMax;
      }
    }
  }

  return {
    scenario: scenario ?? null,
    evaluableKeys,
    evaluableOptions,
    legalMaxPerKgDm,
    nutritionalMaxPerKgDm,
    dryMatterMin,
  };
}
