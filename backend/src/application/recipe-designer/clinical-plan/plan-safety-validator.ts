import type {
  AssessmentMaxType,
  FediafAssessmentTarget,
  FediafDogScenarioCode,
} from '../../../domain/recipe-designer/types';
import { convertNutrientValue } from '../../../domain/recipe-designer/unit-conversion';
import { findMatchingFediafTargets } from './plan-target-overrides';
import {
  canonicalNutrientKey,
  type AgentPlanConstraint,
} from './clinical-plan.types';

export class ClinicalPlanValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClinicalPlanValidationError';
  }
}

export interface PlanSafetyWarning {
  key: string;
  message: string;
}

const FEDIAF_DEFAULT_DM_ENERGY_KCAL_PER_100G = 400;
const LATE_GROWTH_SMALL_BREED_CA_P_MAX = 1.8;
const LATE_GROWTH_SMALL_BREED_CA_MIN_PER_1000_KCAL = 2.0;
const LATE_GROWTH_SMALL_BREED_CA_MIN_PER_100G_DM = 0.8;
const EPSILON = 1e-6;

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

function resolveEffectiveMaxType(
  target: FediafAssessmentTarget,
): AssessmentMaxType {
  if (target.maxType) return target.maxType;
  if (target.maxValue === null) return 'UNSPECIFIED';
  if (target.maxValueLabel === '欧盟法定上限') return 'LEGAL_MAX';
  if (target.maxValueLabel === '参考上限') return 'REFERENCE_MAX';
  if (
    target.expressionBasis === 'PER_100G_DRY_MATTER' &&
    DRY_MATTER_LEGAL_MAX_KEYS.has(target.nutrientKey)
  ) {
    return 'LEGAL_MAX';
  }
  return 'NUTRITIONAL_MAX';
}

function convertToTargetUnit(
  value: number,
  fromUnit: string,
  targetUnit: string,
  isRatio: boolean,
  label: string,
): number {
  if (isRatio || !fromUnit || !targetUnit || fromUnit === targetUnit) {
    return value;
  }
  const converted = convertNutrientValue(value, fromUnit, targetUnit);
  if (converted === null) {
    throw new ClinicalPlanValidationError(
      `「${label}」的单位 ${fromUnit} 无法换算为评估标准单位 ${targetUnit}`,
    );
  }
  return converted;
}

function isLateGrowthSmallBreedCaPRatioExempt(input: {
  flow: 'ORDER' | 'CATALOG';
  scenario?: FediafDogScenarioCode;
  canonKey: string;
  effectiveMax: number;
}): boolean {
  return (
    input.flow === 'ORDER' &&
    input.scenario === 'LATE_GROWTH' &&
    input.canonKey === 'caPRatio' &&
    input.effectiveMax <= LATE_GROWTH_SMALL_BREED_CA_P_MAX + EPSILON
  );
}

function isLateGrowthSmallBreedCalciumMinExempt(input: {
  flow: 'ORDER' | 'CATALOG';
  scenario?: FediafDogScenarioCode;
  canonKey: string;
  basis: 'PER_100G_DRY_MATTER' | 'PER_1000_KCAL_ME';
  effectiveMin: number;
}): boolean {
  if (
    input.flow !== 'ORDER' ||
    input.scenario !== 'LATE_GROWTH' ||
    input.canonKey !== 'calcium'
  ) {
    return false;
  }
  const threshold =
    input.basis === 'PER_100G_DRY_MATTER'
      ? LATE_GROWTH_SMALL_BREED_CA_MIN_PER_100G_DM
      : LATE_GROWTH_SMALL_BREED_CA_MIN_PER_1000_KCAL;
  return input.effectiveMin >= threshold - EPSILON;
}

function formatDmLimitForError(
  valuePer100gDm: number,
  unit: string,
  wasPerKgDm: boolean,
): string {
  return wasPerKgDm
    ? `${Math.round(valuePer100gDm * 10 * 10000) / 10000} ${unit}/kg DM`
    : `${valuePer100gDm} ${unit}/100g DM`;
}

/**
 * 写时按 FEDIAF 分级上限与下限安全红线校验约束：
 * - `LEGAL_MAX`（欧盟法定上限）：全业务线（ORDER / CATALOG）绝对不可突破；
 *   仅干物质设 LEGAL_MAX 的 6 种微量矿物质若以能量口径提交上限，按 400 kcal/100g DM 预检；
 * - `NUTRITIONAL_MAX`（正式营养上限）：CATALOG 硬拦截，ORDER 允许 LATE_GROWTH 小型犬 1.8:1 与 USER_SPECIFIED；
 * - `REFERENCE_MAX`（如钠/氯 Footnote c）：仅作参考，不硬拦；
 * - 下限倒退：min < base.minValue 且 max === null（无上限纯放宽）硬拦截；有界临床限制（max !== null）放行并提示。
 */
export function validatePlanConstraintsAgainstFediaf(input: {
  constraints: AgentPlanConstraint[];
  baseTargets: FediafAssessmentTarget[];
  flow: 'ORDER' | 'CATALOG';
  scenario?: FediafDogScenarioCode;
}): { warnings: PlanSafetyWarning[] } {
  const warnings: PlanSafetyWarning[] = [];
  const baseTargets = Array.isArray(input.baseTargets) ? input.baseTargets : [];
  if (baseTargets.length === 0) {
    return { warnings };
  }

  for (const constraint of input.constraints ?? []) {
    if (constraint.min === null && constraint.max === null) continue;
    const unit = String(constraint.unit ?? '').trim().toUpperCase();
    const canonKey = canonicalNutrientKey(constraint.key);
    const candidates = findMatchingFediafTargets(constraint.key, baseTargets);
    if (candidates.length === 0) continue;

    // 比例指标（如钙磷比）在 PrismaFediafTargetProvider 中可能是 expressionBasis === 'RATIO'，
    // 或 calculation === 'RATIO' / unit === 'ratio'（其 expressionBasis 常标为 PER_100G_DRY_MATTER）
    const isRatioTarget = (t: FediafAssessmentTarget): boolean =>
      t.expressionBasis === 'RATIO' ||
      t.calculation === 'RATIO' ||
      String(t.unit ?? '').trim().toLowerCase() === 'ratio';
    const ratioTarget = candidates.find(isRatioTarget);
    let desiredBasis: 'PER_100G_DRY_MATTER' | 'PER_1000_KCAL_ME' | 'RATIO';
    let factor = 1;
    if (
      ratioTarget &&
      (unit === 'OTHER' ||
        unit === 'PERCENT_DM' ||
        unit === 'PER_1000_KCAL' ||
        unit === 'PER_MJ')
    ) {
      desiredBasis = 'RATIO';
    } else if (unit === 'PERCENT_DM') {
      desiredBasis = 'PER_100G_DRY_MATTER';
    } else if (unit === 'PER_KG_DM') {
      desiredBasis = 'PER_100G_DRY_MATTER';
      factor = 0.1;
    } else if (unit === 'PER_1000_KCAL') {
      desiredBasis = 'PER_1000_KCAL_ME';
    } else if (unit === 'PER_MJ') {
      desiredBasis = 'PER_1000_KCAL_ME';
      factor = 4.1839;
    } else {
      continue;
    }

    const base =
      desiredBasis === 'RATIO'
        ? (ratioTarget ?? candidates[0])
        : (candidates.find((t) => t.expressionBasis === desiredBasis) ??
          candidates[0]);
    const isRatio = desiredBasis === 'RATIO' || isRatioTarget(base);
    if (!isRatio && base.expressionBasis !== desiredBasis) {
      continue;
    }
    const planUnit = constraint.nutrientUnit?.trim() || base.unit;
    const maxType = resolveEffectiveMaxType(base);

    const assertValueWithinUpperBounds = (
      rawValue: number,
      boundLabel: '上限' | '下限',
    ): void => {
      const effectiveValue = convertToTargetUnit(
        rawValue * factor,
        planUnit,
        base.unit,
        isRatio,
        constraint.label,
      );
      if (base.maxValue !== null && maxType === 'LEGAL_MAX') {
        if (effectiveValue > base.maxValue + EPSILON) {
          const limitDesc =
            base.expressionBasis === 'PER_100G_DRY_MATTER'
              ? formatDmLimitForError(
                  base.maxValue,
                  base.unit,
                  unit === 'PER_KG_DM' ||
                    DRY_MATTER_LEGAL_MAX_KEYS.has(base.nutrientKey),
                )
              : `${base.maxValue} ${base.unit}/1000kcal`;
          throw new ClinicalPlanValidationError(
            `「${constraint.label}」${boundLabel}超过当前生命阶段欧盟法定上限（${limitDesc}），任何方案均不可突破该硬红线。`,
          );
        }
      } else if (base.maxValue !== null && maxType === 'NUTRITIONAL_MAX') {
        if (effectiveValue > base.maxValue + EPSILON) {
          const exempt =
            isLateGrowthSmallBreedCaPRatioExempt({
              flow: input.flow,
              scenario: input.scenario,
              canonKey,
              effectiveMax: effectiveValue,
            }) ||
            (input.flow === 'ORDER' &&
              constraint.sourceType === 'USER_SPECIFIED');
          if (!exempt) {
            throw new ClinicalPlanValidationError(
              input.flow === 'CATALOG'
                ? `「${constraint.label}」${boundLabel}不能放宽超过 FEDIAF 正式营养上限（${base.maxValue} ${base.unit}）。`
                : `「${constraint.label}」${boundLabel}超过 FEDIAF 正式营养上限（${base.maxValue} ${base.unit}）；如确需按临床医嘱突破该营养上限，请在确认风险后将 sourceType 标为 USER_SPECIFIED。`,
            );
          }
        }
      }

      // 针对仅在干物质口径设欧盟 LEGAL_MAX 的 6 种微量矿物质：能量口径按 400 kcal/100g DM 预检
      if (desiredBasis === 'PER_1000_KCAL_ME') {
        const dmLegalTarget = candidates.find(
          (t) =>
            t.expressionBasis === 'PER_100G_DRY_MATTER' &&
            t.maxValue !== null &&
            resolveEffectiveMaxType(t) === 'LEGAL_MAX',
        );
        if (dmLegalTarget && dmLegalTarget.maxValue !== null) {
          const valueInDmUnit = convertToTargetUnit(
            rawValue * factor,
            planUnit,
            dmLegalTarget.unit,
            false,
            constraint.label,
          );
          const estimatedPer100gDm =
            valueInDmUnit * (FEDIAF_DEFAULT_DM_ENERGY_KCAL_PER_100G / 1000);
          if (estimatedPer100gDm > dmLegalTarget.maxValue + EPSILON) {
            const limitPer1000Kcal =
              Math.round(
                ((dmLegalTarget.maxValue * 1000) /
                  FEDIAF_DEFAULT_DM_ENERGY_KCAL_PER_100G) *
                  100,
              ) / 100;
            throw new ClinicalPlanValidationError(
              `「${constraint.label}」能量口径${boundLabel}按 FEDIAF 默认 400 kcal/100g DM 折算已超过欧盟法定上限（${formatDmLimitForError(dmLegalTarget.maxValue, dmLegalTarget.unit, true)}，约 ${limitPer1000Kcal} ${dmLegalTarget.unit}/1000kcal）。`,
            );
          }
        }
      }
    };

    // 1. 上限校验（直接匹配口径 + DM-only 欧盟上限折算）
    if (constraint.max !== null) {
      assertValueWithinUpperBounds(constraint.max, '上限');
    }

    // 2. 下限安全校验：既防单侧超高下限突破法定/营养上限，也防无上限纯放宽倒退
    if (constraint.min !== null) {
      assertValueWithinUpperBounds(constraint.min, '下限');
    }
    if (constraint.min !== null && base.minValue !== null) {
      const effectiveMin = convertToTargetUnit(
        constraint.min * factor,
        planUnit,
        base.unit,
        isRatio,
        constraint.label,
      );
      if (effectiveMin < base.minValue - EPSILON) {
        const minExempt =
          desiredBasis !== 'RATIO' &&
          isLateGrowthSmallBreedCalciumMinExempt({
            flow: input.flow,
            scenario: input.scenario,
            canonKey,
            basis: desiredBasis,
            effectiveMin,
          });
        if (!minExempt) {
          if (constraint.max === null) {
            const minDesc =
              base.expressionBasis === 'PER_100G_DRY_MATTER'
                ? unit === 'PER_KG_DM'
                  ? `${Math.round(base.minValue * 10 * 10000) / 10000} ${base.unit}/kg DM`
                  : `${base.minValue} ${base.unit}/100g DM`
                : `${base.minValue} ${base.unit}`;
            throw new ClinicalPlanValidationError(
              `「${constraint.label}」设了低于 FEDIAF 当前生命阶段最低标准（${minDesc}）的下限且未设上限（max），属于无依据的纯下限放宽倒退；若为明确临床限制区间（如肾病低磷/低蛋白），请同时给出明确的临床上限 max。`,
            );
          }
          warnings.push({
            key: constraint.key,
            message: '下限低于 FEDIAF 常规维持基准，请确认临床适应症',
          });
        }
      }
    }
  }

  return { warnings };
}
