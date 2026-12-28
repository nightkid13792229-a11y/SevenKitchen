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
  /** DM = 每 100g 干物质（数值按百分比填写，如 0.2–0.5）；PER_1000_KCAL = 每 1000 kcal；RATIO = 比例指标（如钙磷比） */
  basis: 'DM' | 'PER_1000_KCAL' | 'RATIO';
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

export type VitaminEAntioxidantDominantRule =
  | 'FISH_OIL_LINE'
  | 'TOTAL_PUFA_LINE';

/**
 * 维生素 E 动态抗氧化参考建议（仅作提醒，不影响 FEDIAF 原有合规判定）。
 *
 * 拆分规则（互不重复计算）：
 * - longChainOmega3 = EPA + DPA + DHA (g)
 * - effectiveTotalPufa = max(录入总 PUFA, LA + ALA + AA + EPA + DPA + DHA) (g)
 * - otherPufa = max(0, effectiveTotalPufa - longChainOmega3) (g)
 * 双线取高值：
 * - fishOilRuleValue = baseMinValue + longChainOmega3 * 5 (IU/基准)
 * - totalPufaRuleValue = otherPufa * 0.9 + longChainOmega3 * 5 (IU/基准)
 */
export interface VitaminEAntioxidantAdvisory {
  basis: AssessmentExpressionBasis;
  unit: 'IU';
  /** 用于鱼油强化线的 FEDIAF 原始基础下限（不受临床加严影响） */
  baseMinValue: number | null;
  /** 当前生效下限（含临床加严或调整目标） */
  effectiveMinValue: number | null;
  /** 当前维生素 E 含量（按评估基准） */
  currentValue: number;
  /** 鱼油/藻油长链 Omega-3（EPA+DPA+DHA，g/基准） */
  longChainOmega3PerBasis: number;
  /** 录入的总多不饱和脂肪酸（g/基准） */
  reportedTotalPufaPerBasis: number;
  /** 单项多不饱和脂肪酸之和（LA+ALA+AA+EPA+DPA+DHA，g/基准） */
  singlePufaSumPerBasis: number;
  /** 有效总多不饱和脂肪酸（取录入总量与单项之和的最大值，g/基准） */
  effectiveTotalPufaPerBasis: number;
  /** 扣除长链 Omega-3 后的其余多不饱和脂肪酸（g/基准） */
  otherPufaPerBasis: number;
  /** 长链 Omega-3 系数（IU / g） */
  longChainFactorIuPerG: number;
  /** 其余多不饱和脂肪酸系数（IU / g） */
  otherPufaFactorIuPerG: number;
  /** 防噪音缓冲阈值（相对当前生效下限的最小抬高幅度，IU/基准） */
  noiseThreshold: number;
  /** ① 鱼油强化线（IU/基准） */
  fishOilRuleValue: number;
  /** ② 总油脂保护线（IU/基准） */
  totalPufaRuleValue: number;
  /** 动态抗氧化建议下限（两条线取高值，IU/基准） */
  advisoryMinValue: number;
  /** 最终采纳的规则线 */
  dominantRule: VitaminEAntioxidantDominantRule;
  /** 是否高于当前生效下限并超过防噪音阈值（用于轨道绘制建议刻度） */
  showMarker: boolean;
  /** 是否被更高的临床加严/调整目标覆盖 */
  coveredByEffectiveMin: boolean;
  /** 是否触发行内黄色提醒条 */
  shouldWarn: boolean;
  /** 建议补足缺口（按评估基准，IU/基准；已满足为 0） */
  gapPerBasis: number;
  /** 换算为整份食谱的建议补足总缺口（IU；已满足为 0） */
  totalRecipeGapIu: number | null;
  /** 未录入任何脂肪酸数据的正用量非补剂食材名称 */
  missingFattyAcidItems: string[];
  /** 是否存在任意脂肪酸数据缺失（用于弹窗温和提示） */
  hasPartialFattyAcidData: boolean;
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
  antioxidantAdvisory?: VitaminEAntioxidantAdvisory;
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
