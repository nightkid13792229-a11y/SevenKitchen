import {
  ALLOWED_CLINICAL_CONSTRAINT_UNITS,
  canonicalNutrientKey,
  getMisusedPercentDmError,
  type AgentNutritionPlan,
  type AgentPlanConstraint,
  type AgentPlanNonNutrientConstraint,
  type DraftClinicalPlanSource,
  type ValueSourceGrade,
} from './clinical-plan.types';
import { isMedicationItem } from './medication';
import { ClinicalPlanValidationError } from './plan-safety-validator';

const ALLOWED_SOURCE_TYPES = new Set(['KB', 'ACADEMIC_WEB', 'USER_SPECIFIED']);
const ALLOWED_VALUE_SOURCE_GRADES = new Set<ValueSourceGrade>([
  'SOURCE_EXACT',
  'SOURCE_DERIVED',
  'CLINICAL_JUDGMENT',
  'USER_SPECIFIED',
]);
const ALLOWED_PLAN_SOURCES = new Set<DraftClinicalPlanSource>([
  'EXTERNAL_AGENT',
  'HUMAN',
  'INHERITED',
  'LEGACY_AGENT',
]);

export interface UpsertDraftClinicalPlanInput {
  summary: string;
  rationale?: string | null;
  notes?: string | null;
  constraints?: Array<Partial<AgentPlanConstraint>>;
  nonNutrient?: Array<Partial<AgentPlanNonNutrientConstraint>>;
  planSource?: DraftClinicalPlanSource;
}

function toFiniteNumberOrNull(value: unknown, fieldLabel: string): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new ClinicalPlanValidationError(`${fieldLabel} 必须是有效数字`);
  }
  return num;
}

function optionalTrimmed(value: unknown, maxLen?: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function normalizeDraftClinicalPlanInput(
  input: UpsertDraftClinicalPlanInput,
  meta: { updatedBy: string; confirmedAt?: string },
): AgentNutritionPlan {
  const summary = String(input?.summary ?? '').trim();
  if (!summary) {
    throw new ClinicalPlanValidationError('请填写特殊营养目标的方案摘要（summary）');
  }
  if (summary.length > 200) {
    throw new ClinicalPlanValidationError('方案摘要不能超过 200 字');
  }

  const planSource: DraftClinicalPlanSource =
    input.planSource && ALLOWED_PLAN_SOURCES.has(input.planSource)
      ? input.planSource
      : 'HUMAN';

  const defaultSourceLabel =
    planSource === 'EXTERNAL_AGENT'
      ? '外部 Agent 营养方案'
      : planSource === 'INHERITED'
        ? '沿用既有方案'
        : '营养师设定';

  const rawConstraints = Array.isArray(input.constraints)
    ? input.constraints
    : [];
  const rawNonNutrient = Array.isArray(input.nonNutrient)
    ? input.nonNutrient
    : [];

  if (rawConstraints.length === 0 && rawNonNutrient.length === 0) {
    throw new ClinicalPlanValidationError(
      '至少需要提供 1 条数值约束（constraints）或非营养约束（nonNutrient）',
    );
  }

  const constraints: AgentPlanConstraint[] = rawConstraints.map((item, idx) => {
    const key = String(item?.key ?? '').trim();
    const label = String(item?.label ?? '').trim();
    const unit = String(item?.unit ?? '').trim().toUpperCase();
    if (!key) {
      throw new ClinicalPlanValidationError(`第 ${idx + 1} 条数值约束缺少 key`);
    }
    if (!label) {
      throw new ClinicalPlanValidationError(
        `数值约束「${key}」缺少中文名称（label）`,
      );
    }
    if (!ALLOWED_CLINICAL_CONSTRAINT_UNITS.has(unit)) {
      throw new ClinicalPlanValidationError(
        `数值约束「${label}」的单位口径（unit=${unit || '空'}）无效，必须为 PERCENT_DM / PER_KG_DM / PER_1000_KCAL / PER_MJ / G_PER_DAY / OTHER`,
      );
    }

    const min = toFiniteNumberOrNull(item?.min, `「${label}」下限 min`);
    const max = toFiniteNumberOrNull(item?.max, `「${label}」上限 max`);
    if (min === null && max === null) {
      throw new ClinicalPlanValidationError(
        `数值约束「${label}」至少需要填写 min 或 max 之一`,
      );
    }
    if (min !== null && max !== null && min > max) {
      throw new ClinicalPlanValidationError(
        `数值约束「${label}」的下限（${min}）不能大于上限（${max}）`,
      );
    }

    const nutrientUnit = optionalTrimmed(item?.nutrientUnit, 32);
    const percentDmErr = getMisusedPercentDmError({
      key,
      label,
      unit,
      nutrientUnit,
    });
    if (percentDmErr) {
      throw new ClinicalPlanValidationError(percentDmErr);
    }

    const establishmentBasis = optionalTrimmed(item?.establishmentBasis, 1000);
    const conclusionBasis = optionalTrimmed(item?.conclusionBasis, 1000);
    const sourceReference = optionalTrimmed(item?.sourceReference, 500);
    const basis =
      optionalTrimmed(item?.basis, 500) ??
      conclusionBasis ??
      establishmentBasis ??
      '特殊营养目标覆盖';
    const source =
      optionalTrimmed(item?.source, 200) ??
      sourceReference ??
      defaultSourceLabel;

    const rawSourceType = String(item?.sourceType ?? '').trim().toUpperCase();
    const sourceType = ALLOWED_SOURCE_TYPES.has(rawSourceType)
      ? (rawSourceType as AgentPlanConstraint['sourceType'])
      : undefined;

    const rawGrade = String(item?.valueSourceGrade ?? '').trim().toUpperCase();
    const valueSourceGrade = ALLOWED_VALUE_SOURCE_GRADES.has(
      rawGrade as ValueSourceGrade,
    )
      ? (rawGrade as ValueSourceGrade)
      : undefined;

    return {
      key: canonicalNutrientKey(key),
      label,
      min,
      max,
      unit,
      ...(nutrientUnit ? { nutrientUnit } : {}),
      basis,
      source,
      ...(optionalTrimmed(item?.citationId, 120)
        ? { citationId: optionalTrimmed(item?.citationId, 120) }
        : {}),
      ...(establishmentBasis ? { establishmentBasis } : {}),
      ...(conclusionBasis ? { conclusionBasis } : {}),
      ...(sourceReference ? { sourceReference } : {}),
      ...(optionalTrimmed(item?.sourceQuote, 1000)
        ? { sourceQuote: optionalTrimmed(item?.sourceQuote, 1000) }
        : {}),
      ...(optionalTrimmed(item?.sourceQuoteZh, 1000)
        ? { sourceQuoteZh: optionalTrimmed(item?.sourceQuoteZh, 1000) }
        : {}),
      ...(sourceType ? { sourceType } : {}),
      ...(optionalTrimmed(item?.sourceUrl, 500)
        ? { sourceUrl: optionalTrimmed(item?.sourceUrl, 500) }
        : {}),
      ...(valueSourceGrade ? { valueSourceGrade } : {}),
      ...(optionalTrimmed(item?.safetyWarning, 300)
        ? { safetyWarning: optionalTrimmed(item?.safetyWarning, 300) }
        : {}),
      hard: item?.hard !== false,
    };
  });

  const nonNutrient: AgentPlanNonNutrientConstraint[] = rawNonNutrient.map(
    (item, idx) => {
      const label = String(item?.label ?? '').trim();
      const value = String(item?.value ?? '').trim();
      const key =
        String(item?.key ?? '').trim() || `non_nutrient_${idx + 1}`;
      if (!label) {
        throw new ClinicalPlanValidationError(
          `第 ${idx + 1} 条非营养约束缺少名称（label）`,
        );
      }
      if (!value) {
        throw new ClinicalPlanValidationError(
          `非营养约束「${label}」缺少说明内容（value）`,
        );
      }
      if (isMedicationItem({ key, label, value })) {
        throw new ClinicalPlanValidationError(
          `非营养约束「${label}」包含兽医开药/给药/调停药或药物剂量指令，禁止写入营养方案；仅允许保留膳食控制与临床背景说明。`,
        );
      }
      const rawSourceType = String(item?.sourceType ?? '').trim().toUpperCase();
      const sourceType = ALLOWED_SOURCE_TYPES.has(rawSourceType)
        ? (rawSourceType as AgentPlanNonNutrientConstraint['sourceType'])
        : undefined;
      const rawGrade = String(item?.valueSourceGrade ?? '')
        .trim()
        .toUpperCase();
      const valueSourceGrade = ALLOWED_VALUE_SOURCE_GRADES.has(
        rawGrade as ValueSourceGrade,
      )
        ? (rawGrade as ValueSourceGrade)
        : undefined;

      return {
        key,
        label,
        value,
        ...(optionalTrimmed(item?.unit, 60)
          ? { unit: optionalTrimmed(item?.unit, 60) }
          : {}),
        ...(optionalTrimmed(item?.note, 500)
          ? { note: optionalTrimmed(item?.note, 500) }
          : {}),
        ...(optionalTrimmed(item?.establishmentBasis, 1000)
          ? { establishmentBasis: optionalTrimmed(item?.establishmentBasis, 1000) }
          : {}),
        ...(optionalTrimmed(item?.conclusionBasis, 1000)
          ? { conclusionBasis: optionalTrimmed(item?.conclusionBasis, 1000) }
          : {}),
        ...(optionalTrimmed(item?.sourceReference, 500)
          ? { sourceReference: optionalTrimmed(item?.sourceReference, 500) }
          : {}),
        ...(optionalTrimmed(item?.sourceQuote, 1000)
          ? { sourceQuote: optionalTrimmed(item?.sourceQuote, 1000) }
          : {}),
        ...(optionalTrimmed(item?.sourceQuoteZh, 1000)
          ? { sourceQuoteZh: optionalTrimmed(item?.sourceQuoteZh, 1000) }
          : {}),
        ...(sourceType ? { sourceType } : {}),
        ...(optionalTrimmed(item?.sourceUrl, 500)
          ? { sourceUrl: optionalTrimmed(item?.sourceUrl, 500) }
          : {}),
        ...(valueSourceGrade ? { valueSourceGrade } : {}),
        hard: item?.hard !== false,
      };
    },
  );

  const rationale = optionalTrimmed(input.rationale, 4000);
  const notes = optionalTrimmed(input.notes, 2000);

  return {
    summary,
    ...(rationale ? { rationale } : {}),
    constraints,
    nonNutrient,
    ...(notes ? { notes } : {}),
    planSource,
    updatedBy: meta.updatedBy,
    confirmedAt: meta.confirmedAt ?? new Date().toISOString(),
  };
}
