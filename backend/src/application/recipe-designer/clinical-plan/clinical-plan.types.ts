import { normalizeNutrientUnit } from '../../../domain/recipe-designer/unit-conversion';

export type ValueSourceGrade =
  | 'SOURCE_EXACT'
  | 'SOURCE_DERIVED'
  | 'CLINICAL_JUDGMENT'
  | 'USER_SPECIFIED';

const CANONICAL_NUTRIENT_KEYS: Record<string, string> = {
  fat: 'fat',
  crudefat: 'fat',
  protein: 'protein',
  crudeprotein: 'protein',
  fiber: 'fiber',
  crudefiber: 'fiber',
  solublefiber: 'solubleFiber',
  insolublefiber: 'insolubleFiber',
  carbohydrate: 'carbohydrate',
  carbohydrates: 'carbohydrate',
  nfe: 'carbohydrate',
  calcium: 'calcium',
  phosphorus: 'phosphorus',
  sodium: 'sodium',
  potassium: 'potassium',
  magnesium: 'magnesium',
  chloride: 'chloride',
  iron: 'iron',
  copper: 'copper',
  zinc: 'zinc',
  manganese: 'manganese',
  selenium: 'selenium',
  seleniumwetdiet: 'seleniumWetDiet',
  seleniumdrydiet: 'seleniumDryDiet',
  iodine: 'iodine',
  vitamina: 'vitaminA',
  vitamind: 'vitaminD',
  vitamind3: 'vitaminD',
  vitd: 'vitaminD',
  vitd3: 'vitaminD',
  vitamine: 'vitaminE',
  vite: 'vitaminE',
  vitamink: 'vitaminK',
  vitaminc: 'vitaminC',
  vitaminb1: 'vitaminB1',
  vitaminb2: 'vitaminB2',
  vitaminb3: 'vitaminB3',
  vitaminb5: 'vitaminB5',
  vitaminb6: 'vitaminB6',
  vitaminb7: 'vitaminB7',
  vitaminb9: 'vitaminB9',
  vitaminb12: 'vitaminB12',
  choline: 'choline',
  taurine: 'taurine',
  capratio: 'caPRatio',
  calciumphosphorusratio: 'caPRatio',
  linoleicacid: 'linoleicAcid',
  alphalinolenicacid: 'alphaLinolenicAcid',
  arachidonicacid: 'arachidonicAcid',
  epadha: 'epaDha',
  omega3: 'epaDha',
  omega6omega3ratio: 'omega6Omega3Ratio',
  methioninecystine: 'methionineCystine',
  phenylalaninetyrosine: 'phenylalanineTyrosine',
};

const TRACE_OR_VITAMIN_CANONICAL_KEYS = new Set([
  'zinc',
  'copper',
  'iron',
  'manganese',
  'selenium',
  'seleniumWetDiet',
  'seleniumDryDiet',
  'iodine',
  'choline',
  'vitaminA',
  'vitaminD',
  'vitaminE',
  'vitaminK',
  'vitaminC',
  'vitaminB1',
  'vitaminB2',
  'vitaminB3',
  'vitaminB5',
  'vitaminB6',
  'vitaminB7',
  'vitaminB9',
  'vitaminB12',
]);

export function canonicalNutrientKey(key: string): string {
  const raw = String(key ?? '').trim();
  const compact = raw.toLowerCase().replace(/[\s_-]+/g, '');
  return CANONICAL_NUTRIENT_KEYS[compact] ?? (compact || raw);
}

/**
 * 校验微量矿物质/维生素不得误用 PERCENT_DM 口径；合规返回 null，违规则返回可读错误文案。
 */
export function getMisusedPercentDmError(constraint: {
  key: string;
  label: string;
  unit: string;
  nutrientUnit?: string;
}): string | null {
  if (String(constraint.unit ?? '').trim().toUpperCase() !== 'PERCENT_DM') {
    return null;
  }
  const normNutrientUnit = normalizeNutrientUnit(constraint.nutrientUnit);
  const canon = canonicalNutrientKey(constraint.key);
  const isMicronutrientUnit =
    normNutrientUnit === 'mg' ||
    normNutrientUnit === 'ug' ||
    normNutrientUnit === 'iu';
  const isTraceOrVitamin =
    TRACE_OR_VITAMIN_CANONICAL_KEYS.has(canon) || /^vitamin/i.test(canon);
  if (isMicronutrientUnit || isTraceOrVitamin) {
    return `「${constraint.label}（${constraint.key}）」属于微量矿物质/维生素或以 ${constraint.nutrientUnit || 'mg/ug/IU'} 计量，严禁使用 PERCENT_DM（% DM 会把每千克数值错放成每百克 10 倍）；请改用 PER_KG_DM（每千克干物质，如 mg/kg DM）或 PER_1000_KCAL。`;
  }
  return null;
}

export interface AgentPlanConstraint {
  key: string;
  label: string;
  min: number | null;
  max: number | null;
  /** PERCENT_DM / PER_KG_DM / PER_1000_KCAL / PER_MJ / G_PER_DAY / OTHER */
  unit: string;
  nutrientUnit?: string;
  basis: string;
  source: string;
  citationId?: string;
  establishmentBasis?: string;
  conclusionBasis?: string;
  sourceReference?: string;
  sourceQuote?: string;
  sourceQuoteZh?: string;
  sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED';
  sourceUrl?: string;
  valueSourceGrade?: ValueSourceGrade;
  safetyWarning?: string;
  hard: boolean;
}

export interface AgentPlanNonNutrientConstraint {
  key: string;
  label: string;
  value: string;
  unit?: string;
  note?: string;
  establishmentBasis?: string;
  conclusionBasis?: string;
  sourceReference?: string;
  sourceQuote?: string;
  sourceQuoteZh?: string;
  sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED';
  sourceUrl?: string;
  valueSourceGrade?: ValueSourceGrade;
  hard: boolean;
}

export interface AgentPlanInheritedFrom {
  draftId: string;
  name: string;
  confirmedAt: string;
  fingerprint?: string;
}

export type DraftClinicalPlanSource =
  | 'EXTERNAL_AGENT'
  | 'HUMAN'
  | 'INHERITED'
  | 'LEGACY_AGENT';

export interface AgentNutritionPlan {
  summary: string;
  rationale?: string;
  constraints: AgentPlanConstraint[];
  nonNutrient: AgentPlanNonNutrientConstraint[];
  notes?: string;
  inheritedFrom?: AgentPlanInheritedFrom;
  pendingRevision?: Omit<AgentNutritionPlan, 'pendingRevision'>;
  /** 独立持久化在 DesignRecipe.clinicalPlanJson 时携带的来源元信息 */
  planSource?: DraftClinicalPlanSource;
  updatedBy?: string;
  confirmedAt?: string;
}

export interface AgentSelectionItem {
  kind: 'FOOD' | 'SUPPLEMENT';
  name: string;
  foodCategory?: string;
  ingredientId?: string;
  nutritionFoodId?: string;
  reason: string;
  dataStatus: 'AVAILABLE' | 'MISSING' | 'NEEDS_PROFILE';
}

export interface AgentSelection {
  summary: string;
  items: AgentSelectionItem[];
  confirmed?: boolean;
  notes?: string;
}

export type DraftClinicalPlanState = 'ACTIVE' | 'CLEARED' | 'UNSET';

/**
 * 统一三态解析（唯一真源）：
 * - ACTIVE：草稿已保存独立 clinicalPlanJson，直接生效且不再读旧 AI 会话；
 * - CLEARED：草稿已显式清空（clinicalPlanClearedAt != null），恢复标准 FEDIAF，绝不回退旧会话；
 * - UNSET：草稿未设置也未清空，兼容回退读取历史 RecipeDesignAgentSession.plan。
 */
export function resolveDraftClinicalPlanState(draft?: {
  clinicalPlanJson?: unknown;
  clinicalPlanClearedAt?: Date | string | null;
} | null): DraftClinicalPlanState {
  if (
    draft?.clinicalPlanJson !== null &&
    draft?.clinicalPlanJson !== undefined &&
    typeof draft.clinicalPlanJson === 'object'
  ) {
    return 'ACTIVE';
  }
  if (
    draft?.clinicalPlanClearedAt !== null &&
    draft?.clinicalPlanClearedAt !== undefined
  ) {
    return 'CLEARED';
  }
  return 'UNSET';
}

export const ALLOWED_CLINICAL_CONSTRAINT_UNITS = new Set([
  'PERCENT_DM',
  'PER_KG_DM',
  'PER_1000_KCAL',
  'PER_MJ',
  'G_PER_DAY',
  'OTHER',
]);
