import type { NutritionProfile } from '../ingredient/types';

export type FediafDogScenarioCode =
  | 'EARLY_GROWTH_REPRODUCTION'
  | 'REPRODUCTION'
  | 'LATE_GROWTH'
  | 'ADULT_MER_95'
  | 'ADULT_MER_110';

export type AssessmentExpressionBasis =
  | 'PER_1000_KCAL_ME'
  | 'PER_MJ_ME'
  | 'PER_100G_DRY_MATTER'
  | 'RATIO';

export type AssessmentCategory =
  | 'MACRO'
  | 'MINERAL'
  | 'VITAMIN'
  | 'FATTY_ACID'
  | 'AMINO_ACID'
  | 'COMBINATION'
  | 'RATIO';

export type AssessmentNutrientCategory = AssessmentCategory;

export type NutrientCalculation = 'SUM' | 'RATIO';

export type AssessmentOverrideSource = 'PLAN' | 'WORKING_TARGET';

export type AssessmentMaxType =
  | 'LEGAL_MAX'
  | 'NUTRITIONAL_MAX'
  | 'REFERENCE_MAX'
  | 'UNSPECIFIED';

export interface FediafAssessmentTarget {
  nutrientKey: string;
  label: string;
  category: AssessmentCategory;
  expressionBasis: AssessmentExpressionBasis;
  unit: string;
  minValue: number | null;
  maxValue: number | null;
  maxType?: AssessmentMaxType;
  /** 禁止在单侧下限覆盖冲突时清空上限（LEGAL_MAX 与产品线 NUTRITIONAL_MAX 生效）。 */
  lockMaxCap?: boolean;
  /** 仅干物质口径设欧盟法定上限的微量元素，用于在覆盖后保留每 100g DM 欧盟上限供实际热密换算。 */
  dmLegalMaxPer100g?: number | null;
  minValueNote?: string | null;
  maxValueNote?: string | null;
  maxValueLabel?: string | null;
  excludeFromAttention?: boolean;
  fieldPaths: readonly string[];
  calculation?: NutrientCalculation;
  overriddenByPlan?: boolean;
  overrideSource?: AssessmentOverrideSource;
  baseMinValue?: number | null;
  baseMaxValue?: number | null;
  planSource?: string | null;
  planBasis?: string | null;
  /** % DM 临床约束延后到 assessRecipeDraft 按配方实际干物质热密换算成每 1000 kcal。 */
  planDryMatterOverride?: {
    minValue: number | null;
    maxValue: number | null;
    unit: string;
    fallbackMinValue: number | null;
    fallbackMaxValue: number | null;
    rawLabel?: string;
  };
}

export interface AssessmentTargetOverride {
  nutrientKey: string;
  /** DM = 每 100g 干物质（数值按百分比填写，如 0.2–0.5）；PER_1000_KCAL = 每 1000 kcal */
  basis: 'DM' | 'PER_1000_KCAL';
  minValue: number | null;
  maxValue: number | null;
  /**
   * 约束值的计量单位（g / mg / ug / IU）。
   * 缺省 = 评估目标自己的单位；给出且与目标单位不同时，评估前换算。
   */
  unit?: string;
  /** 必须来自本次会话的检索结果 */
  citationId: string;
  overrideSource?: AssessmentOverrideSource;
  source?: string | null;
  basisLabel?: string | null;
  explicitMin?: boolean;
  explicitMax?: boolean;
  rawDryMatterLabel?: string;
}

export interface DesignRecipeAssessmentItemInput {
  id: string;
  name: string;
  ingredientType?: string | null;
  weightG: number;
  nutritionProfile: NutritionProfile | null;
}

export type AssessmentEntryStatus =
  | 'COMPLIANT'
  | 'DEFICIENT'
  | 'EXCESS'
  | 'MISSING_DATA'
  | 'INFO';

export type AssessmentOverallStatus =
  | 'COMPLIANT'
  | 'NON_COMPLIANT'
  | 'INCOMPLETE';

export interface AssessmentNutrientContributor {
  itemId: string;
  itemName: string;
  weightG: number;
  amountUnit?: string;
  ingredientType?: string;
  amount: number | null;
  unit: string;
  contributionPercent: number | null;
  missing: boolean;
  missingAsZero?: boolean;
}

export interface AssessmentEntry {
  nutrientKey: string;
  label: string;
  category: AssessmentCategory;
  expressionBasis: AssessmentExpressionBasis;
  unit: string;
  minValue: number | null;
  maxValue: number | null;
  maxType?: AssessmentMaxType;
  dmLegalMaxPer100g?: number | null;
  minValueNote?: string | null;
  maxValueNote?: string | null;
  maxValueLabel?: string | null;
  rangeConflict?: boolean;
  rangeConflictNote?: string | null;
  excludeFromAttention?: boolean;
  currentValue: number | null;
  status: AssessmentEntryStatus;
  missingAsZero?: boolean;
  contributors?: AssessmentNutrientContributor[];
  overriddenByPlan?: boolean;
  overrideSource?: AssessmentOverrideSource;
  baseMinValue?: number | null;
  baseMaxValue?: number | null;
  planSource?: string | null;
  planBasis?: string | null;
  /** % DM 临床约束延后到 assessRecipeDraft 按配方实际干物质热密换算成每 1000 kcal。 */
  planDryMatterOverride?: {
    minValue: number | null;
    maxValue: number | null;
    unit: string;
    fallbackMinValue: number | null;
    fallbackMaxValue: number | null;
    rawLabel?: string;
  };
}
