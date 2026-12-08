import { isEdibleSaltName } from './food-category-map';
import { readProfileFieldAmount } from './nutrition-profile-reader';
import {
  assessRecipeDraft,
  type DesignRecipeAssessmentResult,
} from './recipe-assessment';
import { NUTRITION_FIELD_CATALOG } from '../ingredient/nutrition-field-catalog';
import type { NutritionProfile } from '../ingredient/types';
import type {
  AssessmentOverallStatus,
  DesignRecipeAssessmentItemInput,
  FediafAssessmentTarget,
  FediafDogScenarioCode,
} from './types';

export interface SolverExistingItemInput {
  itemId?: string;
  ingredientId?: string | null;
  nutritionFoodId?: string | null;
  name: string;
  ingredientType?: 'FOOD' | 'SUPPLEMENT' | string | null;
  weightG: number;
  amountUnit?: string | null;
  nutritionProfile: NutritionProfile | null;
  isEdibleSalt?: boolean;
  allergenFlag?: boolean;
}

export interface SolverCandidateSupplementInput {
  ingredientId: string;
  ingredientName: string;
  nutritionFoodId: string;
  nutritionFoodName?: string | null;
  amountUnit?: string | null;
  nutritionProfile: NutritionProfile | null;
  defaultSupplementTargets?: string[];
  hasAllergenConflict?: boolean;
  alreadyInDraft?: boolean;
  inDraftWeightG?: number;
}

export interface SolverPlanConstraintLimit {
  key: string;
  label: string;
  min: number | null;
  max: number | null;
  unit: string;
}

export interface SolverEdibleSaltCandidate {
  ingredientId: string;
  ingredientName: string;
  nutritionFoodId: string;
  nutritionProfile: NutritionProfile | null;
}

export interface SolveSupplementsInput {
  scenario: FediafDogScenarioCode;
  targets: FediafAssessmentTarget[];
  draftItems: SolverExistingItemInput[];
  catalogSupplements: SolverCandidateSupplementInput[];
  planConstraints?: SolverPlanConstraintLimit[];
  /** 是否允许联动微调配方中的食用盐以兼顾钠/氯/Na上限，默认 true。 */
  adjustSalt?: boolean;
  /** 草稿无盐且允许调盐时可选传入的食用盐档案。 */
  edibleSaltCandidate?: SolverEdibleSaltCandidate | null;
}

export interface SolverRecommendationAction {
  op: 'add' | 'set_weight' | 'remove' | 'keep';
  itemId?: string;
  ingredientId?: string;
  nutritionFoodId?: string;
  name: string;
  ingredientType: 'SUPPLEMENT' | 'FOOD';
  previousWeightG: number;
  targetWeightG: number;
  amountUnit: string;
  supplementTargets: string[];
  reason: string;
}

export interface SolverUnsolvableGap {
  key: string;
  label: string;
  status: 'DEFICIENT' | 'EXCESS' | 'CONFLICT';
  value: number | null;
  min: number | null;
  max: number | null;
  unit: string;
  reason: string;
}

export interface SolveSupplementsResult {
  feasible: boolean;
  overallStatusBefore: AssessmentOverallStatus;
  overallStatusAfter: AssessmentOverallStatus;
  actions: SolverRecommendationAction[];
  assessmentAfter: DesignRecipeAssessmentResult;
  unsolvableGaps: SolverUnsolvableGap[];
  notes: string[];
}

interface ProbeVector {
  candidate: SolverCandidateInternal;
  deltaEnergyKcal: number;
  deltaDryMatterG: number;
  deltaNutrientTotals: Map<string, number>;
  deltaMacroTotals: Map<MacroMetricKey, number>;
}

interface SolverCandidateInternal {
  key: string;
  kind: 'SUPPLEMENT' | 'SALT';
  itemId?: string;
  ingredientId?: string;
  nutritionFoodId?: string;
  name: string;
  amountUnit: string;
  nutritionProfile: NutritionProfile;
  alreadyInDraft: boolean;
  inDraftWeightG: number;
  supplementTargets: string[];
  /** 目标归一化缩放（约等于 1 份典型临床用量，用于病态矩阵调优）。 */
  colScale: number;
  /** 临床纯度 / 便利度成本系数，越小越优先选用。 */
  unitPreferenceCost: number;
  hasSelenium: boolean;
  hasFiberDominance: boolean;
  /** 不属于常规补剂直接目标的默认主食/过敏标记等不在此，主要用于区分增重/加盐。 */
  hasMacroOverhead: boolean;
  hasPotassiumSideEffect: boolean;
}

type MacroMetricKey =
  | 'crudeProtein'
  | 'crudeFat'
  | 'carbohydrate'
  | 'fiber'
  | 'ash'
  | 'moisture';

interface LinearConstraintRow {
  name: string;
  sense: '>=' | '<=';
  coeffs: number[]; // length = numDecisionVars
  rhs: number;
  penaltyWeight: number; // >0 for soft/hard constraint slack; ~1e6 hard, 5e3 band, 2e2 center
  rowScale: number;
}

interface CandidateLpColumn {
  kind: 'DIRECT' | 'SALT_INC' | 'SALT_DEC';
  candidateIndex: number;
  scaleToNative: number; // nativeDelta = u * scaleToNative
  cost: number;
  upperBound?: number;
}

const HARD_PENALTY = 1_000_000;
const SOFT_BAND_PENALTY = 5_000;
const SOFT_CENTER_PENALTY = 200;
const DUST_THRESHOLD = 1e-6;
const KCAL_TO_MJ = 0.004184;
const SELENIUM_KEYS = new Set([
  'selenium',
  'seleniumWetDiet',
  'seleniumDryDiet',
]);
const CALCIUM_KEYS = new Set(['calcium', 'minerals.calcium']);
const PHOSPHORUS_KEYS = new Set(['phosphorus', 'minerals.phosphorus']);
const CA_P_RATIO_KEYS = new Set(['calciumPhosphorusRatio', 'ca_p_ratio']);

const PLAN_KEY_TO_MACRO: Record<string, MacroMetricKey> = {
  fat: 'crudeFat',
  crudeFat: 'crudeFat',
  protein: 'crudeProtein',
  crudeProtein: 'crudeProtein',
  fiber: 'fiber',
  crudeFiber: 'fiber',
  carbohydrate: 'carbohydrate',
};

const PLAN_KEY_TO_TARGET_KEY: Record<string, string> = {
  fat: 'crudeFat',
  protein: 'crudeProtein',
  crudeFat: 'crudeFat',
  crudeProtein: 'crudeProtein',
  sodium: 'sodium',
  potassium: 'potassium',
  calcium: 'calcium',
  phosphorus: 'phosphorus',
};

const CATALOG_TARGET_FIELD_PATHS = NUTRITION_FIELD_CATALOG.filter(
  (field) =>
    field.tabKey !== 'macros' ||
    field.fieldKey === 'fiber' ||
    field.fieldKey === 'solubleFiber' ||
    field.fieldKey === 'insolubleFiber',
).map((field) => field.fieldPath);

/**
 * 确定性多约束补剂（含可选食用盐微调）精准求解器。
 *
 * 直接基于 `assessRecipeDraft` 的能量、干物质、FEDIAF/方案目标覆盖与欧盟硒上限逻辑构建
 * 线性规划（Bland 规则单纯形 + 外层 `assessRecipeDraft` 不动点校准 + 稀疏冗余裁剪），
 * 在支持连续小数的厨艺前提下一次求解全局最优组合。
 */
export function solveSupplementPlan(
  input: SolveSupplementsInput,
): SolveSupplementsResult {
  const notes: string[] = [];
  const adjustSalt = input.adjustSalt !== false;

  const beforeItems = toAssessmentItems(input.draftItems);
  if (beforeItems.length === 0) {
    throw new Error('草稿没有任何主食材，无法求解补剂配比');
  }
  const assessmentBefore = assessRecipeDraft({
    scenario: input.scenario,
    items: beforeItems,
    targets: input.targets,
  });

  // 区分固定主食材基底 vs 可调补剂（以及可选可调食用盐）
  const fixedFoodDraftItems: SolverExistingItemInput[] = [];
  const existingSuppMap = new Map<string, SolverExistingItemInput>();
  let existingSaltItem: SolverExistingItemInput | null = null;

  for (const item of input.draftItems) {
    const isSupp =
      String(item.ingredientType ?? '').toUpperCase() === 'SUPPLEMENT';
    const isSalt =
      !isSupp && (item.isEdibleSalt === true || isEdibleSaltName(item.name));

    if (isSupp) {
      const k = buildCandidateKey(
        item.ingredientId,
        item.nutritionFoodId,
        item.name,
      );
      if (!existingSuppMap.has(k)) {
        existingSuppMap.set(k, item);
      } else {
        const prev = existingSuppMap.get(k)!;
        existingSuppMap.set(k, {
          ...prev,
          weightG: prev.weightG + item.weightG,
        });
      }
      continue;
    }

    if (isSalt && adjustSalt && !existingSaltItem) {
      existingSaltItem = item;
      continue;
    }

    fixedFoodDraftItems.push(item);
  }

  if (fixedFoodDraftItems.length === 0) {
    return buildUnsolvableEarlyReturn(
      input,
      assessmentBefore,
      '当前草稿缺少固定主食材，无法配平补剂',
      notes,
    );
  }

  // 构建以固定主食材（不含补剂、不含待调盐；或含现有盐作为基准时另算）为基准的向量
  // 注意：对于食用盐，我们仍从“不含任何补剂和可调盐”的净基底测量单位增量，
  // 并记录 saltBaselineWeight = existingSaltItem?.weightG ?? 0 以便做增量微调变量。
  const fixedFoodAssessmentItems = toAssessmentItems(fixedFoodDraftItems);
  const foodOnlyAssess = assessRecipeDraft({
    scenario: input.scenario,
    items: fixedFoodAssessmentItems,
    targets: input.targets,
  });

  if (
    foodOnlyAssess.dataGaps.length > 0 ||
    foodOnlyAssess.totalEnergyKcal === null ||
    foodOnlyAssess.totalEnergyKcal <= 0 ||
    foodOnlyAssess.dryMatterG === null ||
    foodOnlyAssess.dryMatterG <= 0
  ) {
    return buildUnsolvableEarlyReturn(
      input,
      assessmentBefore,
      '主食材存在热量或水分缺失数据，导致无法建立准确的每 1000kcal / 干物质营养方程',
      notes,
    );
  }

  // 检查净基底（含原有盐但不含硒补剂）是否需要补硒或补纤维
  const foodPlusExistingSalt = existingSaltItem
    ? toAssessmentItems([...fixedFoodDraftItems, existingSaltItem])
    : fixedFoodAssessmentItems;
  const baselineForGuard = assessRecipeDraft({
    scenario: input.scenario,
    items: foodPlusExistingSalt,
    targets: input.targets,
  });

  const seleniumNeedActive = isSeleniumDeficientInBaseline(baselineForGuard);
  const fiberNeedActive = isFiberDeficientInPlan(
    baselineForGuard,
    input.planConstraints ?? [],
  );

  const candidates = collectEligibleCandidates({
    catalogSupplements: input.catalogSupplements,
    existingSupplements: Array.from(existingSuppMap.values()),
    existingSaltItem,
    edibleSaltCandidate: adjustSalt ? input.edibleSaltCandidate ?? null : null,
    targets: input.targets,
    seleniumNeedActive,
    fiberNeedActive,
    baselineAssess: baselineForGuard,
    notes,
  });

  if (candidates.length === 0) {
    return finalizeSolution({
      input,
      assessmentBefore,
      fixedFoodDraftItems,
      existingSuppMap,
      existingSaltItem,
      chosenWeights: new Map(),
      vectors: [],
      notes,
    });
  }

  // 一次性通过真实 assessRecipeDraft 提取每个候选的单位营养 / 能量 / DM 增量向量
  const rawVectors = candidates.map((candidate) =>
    probeCandidateVector(
      input.scenario,
      input.targets,
      fixedFoodAssessmentItems,
      foodOnlyAssess,
      candidate,
    ),
  );
  // 去掉对所有指标、能量、DM 均无任何贡献的无效候选
  const vectors = rawVectors.filter(
    (v) =>
      Math.abs(v.deltaEnergyKcal) > 1e-12 ||
      Math.abs(v.deltaDryMatterG) > 1e-12 ||
      Array.from(v.deltaNutrientTotals.values()).some((d) => Math.abs(d) > 1e-12) ||
      Array.from(v.deltaMacroTotals.values()).some((d) => Math.abs(d) > 1e-12),
  );

  if (vectors.length === 0) {
    return finalizeSolution({
      input,
      assessmentBefore,
      fixedFoodDraftItems,
      existingSuppMap,
      existingSaltItem,
      chosenWeights: new Map(),
      vectors: [],
      notes,
    });
  }

  // 自动标定每个候选的量纲缩放与偏好成本（无品牌硬编码，纯粹基于营养纯度、多效与副产物开销）
  calibrateVectorCostsAndScales(
    vectors,
    baselineForGuard,
    foodOnlyAssess,
    input.targets,
    input.planConstraints ?? [],
  );

  // 外层不动点迭代（处理脂肪/油脂与矿物质引起的能量密/DM%反作用与 arginine/planDM 换算阈值变化）
  const effectiveTargets = input.targets;
  let referenceAssess = baselineForGuard;
  let activeWeights = new Map<string, number>();

  for (let outerIter = 0; outerIter < 4; outerIter += 1) {
    const lpSolution = solveLinearSubproblem({
      vectors,
      foodOnlyAssess,
      referenceAssess,
      originalTargets: input.targets,
      effectiveTargets,
      planConstraints: input.planConstraints ?? [],
      seleniumNeedActive,
      existingSaltWeightG: existingSaltItem?.weightG ?? 0,
    });

    // 每轮外层迭代均执行稀疏消元，确保重求解后依然保持最少且无冗余的补剂组合
    activeWeights = pruneRedundantSelections({
      vectors,
      initialWeights: lpSolution.weights,
      foodOnlyAssess,
      referenceAssess,
      originalTargets: input.targets,
      effectiveTargets,
      planConstraints: input.planConstraints ?? [],
      seleniumNeedActive,
      existingSaltWeightG: existingSaltItem?.weightG ?? 0,
    });

    const trialItems = assembleTrialAssessmentItems(
      fixedFoodDraftItems,
      existingSaltItem,
      vectors,
      activeWeights,
    );
    const nextAssess = assessRecipeDraft({
      scenario: input.scenario,
      items: trialItems,
      targets: effectiveTargets,
    });

    const prevEnergy = referenceAssess.totalEnergyKcal ?? 0;
    const nextEnergy = nextAssess.totalEnergyKcal ?? 0;
    const energyDelta = Math.abs(nextEnergy - prevEnergy);
    const prevDmEnergy = referenceAssess.dryMatterEnergyKcalPer100g ?? 0;
    const nextDmEnergy = nextAssess.dryMatterEnergyKcalPer100g ?? 0;
    const dmEnergyDelta = Math.abs(nextDmEnergy - prevDmEnergy);
    const hasPlanFail =
      nextAssess.overallStatus !== 'COMPLIANT' ||
      hasAnyPlanMacroViolation(nextAssess, input.planConstraints ?? []);

    referenceAssess = nextAssess;
    if (
      !hasPlanFail ||
      (outerIter > 0 && energyDelta < 0.05 && dmEnergyDelta < 0.05)
    ) {
      break;
    }
  }

  // 对最终用量按实用小数位数做收敛修约，再跑真实 assessRecipeDraft 终检
  const roundedWeights = new Map<string, number>();
  for (const [k, v] of activeWeights.entries()) {
    const rounded = roundSolveWeight(v);
    if (rounded > 0) {
      roundedWeights.set(k, rounded);
    }
  }

  return finalizeSolution({
    input,
    assessmentBefore,
    fixedFoodDraftItems,
    existingSuppMap,
    existingSaltItem,
    chosenWeights: roundedWeights,
    vectors,
    notes,
  });
}

function toAssessmentItems(
  items: SolverExistingItemInput[],
): DesignRecipeAssessmentItemInput[] {
  return items.map((item, idx) => ({
    id: item.itemId ?? `item-${idx}`,
    name: item.name,
    ingredientType: item.ingredientType ?? 'FOOD',
    weightG: item.weightG,
    nutritionProfile: item.nutritionProfile,
  }));
}

function buildCandidateKey(
  ingredientId: string | null | undefined,
  nutritionFoodId: string | null | undefined,
  name: string,
): string {
  if (ingredientId && nutritionFoodId) {
    return `${ingredientId}::${nutritionFoodId}`;
  }
  if (nutritionFoodId) return `nf::${nutritionFoodId}`;
  if (ingredientId) return `ing::${ingredientId}`;
  return `name::${name.trim()}`;
}

function isSeleniumDeficientInBaseline(
  assess: DesignRecipeAssessmentResult,
): boolean {
  return assess.entries.some(
    (e) =>
      SELENIUM_KEYS.has(e.nutrientKey) &&
      (e.status === 'DEFICIENT' ||
        (e.minValue !== null &&
          e.currentValue !== null &&
          e.currentValue < e.minValue)),
  );
}

function isFiberDeficientInPlan(
  assess: DesignRecipeAssessmentResult,
  planConstraints: SolverPlanConstraintLimit[],
): boolean {
  const fiberConstraint = planConstraints.find(
    (c) =>
      (c.key === 'crudeFiber' || c.key === 'fiber') &&
      c.min !== null &&
      c.min > 0,
  );
  if (!fiberConstraint || fiberConstraint.min === null) return false;
  const current = assess.macroMetrics.fiber.dryMatterPercent ?? 0;
  return current < fiberConstraint.min;
}

function collectEligibleCandidates(params: {
  catalogSupplements: SolverCandidateSupplementInput[];
  existingSupplements: SolverExistingItemInput[];
  existingSaltItem: SolverExistingItemInput | null;
  edibleSaltCandidate: SolverEdibleSaltCandidate | null;
  targets: FediafAssessmentTarget[];
  seleniumNeedActive: boolean;
  fiberNeedActive: boolean;
  baselineAssess: DesignRecipeAssessmentResult;
  notes: string[];
}): SolverCandidateInternal[] {
  const map = new Map<string, SolverCandidateInternal>();

  const registerSupp = (raw: {
    ingredientId?: string | null;
    nutritionFoodId?: string | null;
    itemId?: string;
    name: string;
    amountUnit: string;
    profile: NutritionProfile | null;
    alreadyInDraft: boolean;
    inDraftWeightG: number;
    hasAllergenConflict?: boolean;
    defaultTargets?: string[];
  }) => {
    if (!raw.profile) return;
    if (raw.hasAllergenConflict) {
      params.notes.push(`已自动避开过敏原冲突补剂「${raw.name}」`);
      return;
    }
    const seRead = readProfileFieldAmount(raw.profile, 'minerals.selenium', 1, {
      missingValueAsZero: true,
    });
    const hasSelenium = (seRead.amount ?? 0) > 0;
    if (hasSelenium && !params.seleniumNeedActive) {
      params.notes.push(
        `基线硒已达标，跳过含硒补剂「${raw.name}」以免激活欧盟硒法律上限`,
      );
      return;
    }

    const fiberDominance = isFiberSupplement(raw.profile);
    if (fiberDominance && !params.fiberNeedActive) {
      return;
    }

    const inferredTargets =
      raw.defaultTargets && raw.defaultTargets.length > 0
        ? raw.defaultTargets
        : inferPositiveFieldPaths(raw.profile);

    const k = buildCandidateKey(raw.ingredientId, raw.nutritionFoodId, raw.name);
    const existing = map.get(k);
    if (existing) {
      if (raw.alreadyInDraft) {
        existing.alreadyInDraft = true;
        existing.inDraftWeightG = Math.max(
          existing.inDraftWeightG,
          raw.inDraftWeightG,
        );
        existing.itemId = existing.itemId ?? raw.itemId;
      }
      return;
    }

    map.set(k, {
      key: k,
      kind: 'SUPPLEMENT',
      itemId: raw.itemId,
      ingredientId: raw.ingredientId ?? undefined,
      nutritionFoodId: raw.nutritionFoodId ?? undefined,
      name: raw.name,
      amountUnit: raw.amountUnit || '份',
      nutritionProfile: raw.profile,
      alreadyInDraft: raw.alreadyInDraft,
      inDraftWeightG: raw.inDraftWeightG,
      supplementTargets: inferredTargets,
      colScale: 1,
      unitPreferenceCost: 1,
      hasSelenium,
      hasFiberDominance: fiberDominance,
      hasMacroOverhead: hasMacroOverhead(raw.profile),
      hasPotassiumSideEffect:
        (readProfileFieldAmount(raw.profile, 'minerals.potassium', 1, {
          missingValueAsZero: true,
        }).amount ?? 0) > 0,
    });
  };

  for (const item of params.existingSupplements) {
    registerSupp({
      ingredientId: item.ingredientId,
      nutritionFoodId: item.nutritionFoodId,
      itemId: item.itemId,
      name: item.name,
      amountUnit:
        item.amountUnit ??
        String((item.nutritionProfile as any)?.meta?.amountUnitLabel ?? '份'),
      profile: item.nutritionProfile,
      alreadyInDraft: true,
      inDraftWeightG: item.weightG,
      hasAllergenConflict: item.allergenFlag,
    });
  }

  for (const cand of params.catalogSupplements) {
    registerSupp({
      ingredientId: cand.ingredientId,
      nutritionFoodId: cand.nutritionFoodId,
      name: cand.ingredientName,
      amountUnit:
        cand.amountUnit ??
        String((cand.nutritionProfile as any)?.meta?.amountUnitLabel ?? '份'),
      profile: cand.nutritionProfile,
      alreadyInDraft: cand.alreadyInDraft ?? false,
      inDraftWeightG: cand.inDraftWeightG ?? 0,
      hasAllergenConflict: cand.hasAllergenConflict,
      defaultTargets: cand.defaultSupplementTargets,
    });
  }

  // 注册可调食用盐（草稿已有盐优先；无盐且钠/氯缺口或可调时登记食用盐档案）
  if (params.existingSaltItem?.nutritionProfile) {
    const salt = params.existingSaltItem;
    map.set('__ADJUSTABLE_SALT__', {
      key: '__ADJUSTABLE_SALT__',
      kind: 'SALT',
      itemId: salt.itemId,
      ingredientId: salt.ingredientId ?? undefined,
      nutritionFoodId: salt.nutritionFoodId ?? undefined,
      name: salt.name,
      amountUnit: salt.amountUnit ?? 'g',
      nutritionProfile: salt.nutritionProfile!,
      alreadyInDraft: true,
      inDraftWeightG: salt.weightG,
      supplementTargets: [],
      colScale: 0.5,
      unitPreferenceCost: 0.4,
      hasSelenium: false,
      hasFiberDominance: false,
      hasMacroOverhead: false,
      hasPotassiumSideEffect: false,
    });
  } else if (params.edibleSaltCandidate?.nutritionProfile) {
    const naOrClNeeded = params.baselineAssess.entries.some(
      (e) =>
        (e.nutrientKey === 'sodium' || e.nutrientKey === 'chloride') &&
        e.status === 'DEFICIENT',
    );
    const salt = params.edibleSaltCandidate;
    const saltProfile = salt.nutritionProfile;
    if (naOrClNeeded && saltProfile) {
      map.set('__ADJUSTABLE_SALT__', {
        key: '__ADJUSTABLE_SALT__',
        kind: 'SALT',
        ingredientId: salt.ingredientId,
        nutritionFoodId: salt.nutritionFoodId,
        name: salt.ingredientName,
        amountUnit: 'g',
        nutritionProfile: saltProfile,
        alreadyInDraft: false,
        inDraftWeightG: 0,
        supplementTargets: [],
        colScale: 0.5,
        unitPreferenceCost: 0.6,
        hasSelenium: false,
        hasFiberDominance: false,
        hasMacroOverhead: false,
        hasPotassiumSideEffect: false,
      });
    }
  }

  return Array.from(map.values());
}

function isFiberSupplement(profile: NutritionProfile): boolean {
  const read = (fp: string) =>
    readProfileFieldAmount(profile, fp, 1, { missingValueAsZero: true }).amount ??
    0;
  const fiber =
    read('macros.fiber') +
    read('macros.solubleFiber') +
    read('macros.insolubleFiber');
  if (fiber <= 0) return false;
  // 若它主要提供纤维且不包含关键微量矿物/维生素（或只含极少量铁钾），归为纤维补剂
  const ca = read('minerals.calcium');
  const zn = read('minerals.zinc');
  const cu = read('minerals.copper');
  const mn = read('minerals.manganese');
  const i = read('minerals.iodine');
  const vitD = read('vitamins.vitaminD');
  const vitE = read('vitamins.vitaminE');
  return ca + zn + cu + mn + i + vitD + vitE <= 0;
}

function hasMacroOverhead(profile: NutritionProfile): boolean {
  const read = (fp: string) =>
    readProfileFieldAmount(profile, fp, 1, { missingValueAsZero: true }).amount ??
    0;
  const kcal = read('macros.energyKcal');
  const protein = read('macros.crudeProtein');
  const fat = read('macros.crudeFat');
  return kcal > 0.5 || protein > 0.05 || fat > 0.05;
}

function inferPositiveFieldPaths(profile: NutritionProfile): string[] {
  const found: string[] = [];
  for (const fp of CATALOG_TARGET_FIELD_PATHS) {
    const amt =
      readProfileFieldAmount(profile, fp, 1, { missingValueAsZero: true })
        .amount ?? 0;
    if (amt > 0) found.push(fp);
  }
  return found;
}

function probeCandidateVector(
  scenario: FediafDogScenarioCode,
  targets: FediafAssessmentTarget[],
  fixedFoodItems: DesignRecipeAssessmentItemInput[],
  foodOnlyAssess: DesignRecipeAssessmentResult,
  candidate: SolverCandidateInternal,
): ProbeVector {
  const probeAssess = assessRecipeDraft({
    scenario,
    items: [
      ...fixedFoodItems,
      {
        id: `probe-${candidate.key}`,
        name: candidate.name,
        ingredientType: candidate.kind === 'SALT' ? 'FOOD' : 'SUPPLEMENT',
        weightG: 1,
        nutritionProfile: candidate.nutritionProfile,
      },
    ],
    targets,
  });

  const deltaEnergyKcal =
    (probeAssess.totalEnergyKcal ?? 0) - (foodOnlyAssess.totalEnergyKcal ?? 0);
  const deltaDryMatterG =
    (probeAssess.dryMatterG ?? 0) - (foodOnlyAssess.dryMatterG ?? 0);

  const deltaNutrientTotals = new Map<string, number>();
  for (const target of targets) {
    const key = target.nutrientKey;
    const baseTot = foodOnlyAssess.nutrients[key]?.total ?? 0;
    const probeTot = probeAssess.nutrients[key]?.total ?? 0;
    const diff = probeTot - baseTot;
    if (Math.abs(diff) > 1e-12) {
      deltaNutrientTotals.set(key, diff);
    }
  }

  const deltaMacroTotals = new Map<MacroMetricKey, number>();
  for (const mk of [
    'crudeProtein',
    'crudeFat',
    'carbohydrate',
    'fiber',
    'ash',
    'moisture',
  ] as MacroMetricKey[]) {
    const baseTot = foodOnlyAssess.macroMetrics[mk]?.total ?? 0;
    const probeTot = probeAssess.macroMetrics[mk]?.total ?? 0;
    const diff = probeTot - baseTot;
    if (Math.abs(diff) > 1e-12) {
      deltaMacroTotals.set(mk, diff);
    }
  }

  return {
    candidate,
    deltaEnergyKcal,
    deltaDryMatterG,
    deltaNutrientTotals,
    deltaMacroTotals,
  };
}

function calibrateVectorCostsAndScales(
  vectors: ProbeVector[],
  baselineAssess: DesignRecipeAssessmentResult,
  foodOnlyAssess: DesignRecipeAssessmentResult,
  targets: FediafAssessmentTarget[],
  planConstraints: SolverPlanConstraintLimit[],
): void {
  const baseEnergy = foodOnlyAssess.totalEnergyKcal ?? 1000;
  const entryByKey = new Map(
    baselineAssess.entries.map((e) => [e.nutrientKey, e]),
  );

  // 预先标记是否存在更纯净的钙/B族/维生素D/碘替代方案
  const tightPotassium = isNutrientTightOrExcess(baselineAssess, 'potassium', planConstraints);
  const tightProtein = isNutrientTightOrExcess(baselineAssess, 'crudeProtein', planConstraints);
  const tightFat = isNutrientTightOrExcess(baselineAssess, 'crudeFat', planConstraints);
  const vitaminASufficient =
    (entryByKey.get('vitaminA')?.currentValue ?? 0) >=
    (entryByKey.get('vitaminA')?.minValue ?? 0);
  const phosphorusSufficient =
    (entryByKey.get('phosphorus')?.currentValue ?? 0) >=
    (entryByKey.get('phosphorus')?.minValue ?? 0);

  for (const vec of vectors) {
    const cand = vec.candidate;
    if (cand.kind === 'SALT') {
      cand.colScale = 0.5;
      cand.unitPreferenceCost = 0.35;
      continue;
    }

    // 计算标称缩放 colScale：让 1 个典型缺失目标所需的剂量大致落在 O(1) 级别
    let minDoseNeeded = Infinity;
    let activePositiveCount = 0;
    let helpsDeficitCount = 0;

    for (const [nKey, delta] of vec.deltaNutrientTotals.entries()) {
      if (delta <= 0) continue;
      if (CA_P_RATIO_KEYS.has(nKey)) continue;
      activePositiveCount += 1;
      const entry = entryByKey.get(nKey);
      if (entry && entry.minValue !== null) {
        const neededTotal = Math.max(
          entry.minValue * (baseEnergy / 1000) * 0.25,
          0.01,
        );
        const estDose = neededTotal / delta;
        if (estDose > 1e-6 && estDose < minDoseNeeded) {
          minDoseNeeded = estDose;
        }
        if (entry.status === 'DEFICIENT' || entry.status === 'MISSING_DATA') {
          helpsDeficitCount += 1;
        }
      }
    }

    cand.colScale =
      Number.isFinite(minDoseNeeded) && minDoseNeeded > 0
        ? Math.min(100, Math.max(1e-5, minDoseNeeded))
        : 1;

    // 计算临床洁净度惩罚：
    // 1. 若有能量/蛋白/脂肪负担（如营养酵母粉、油脂胶囊），明显惩罚
    // 2. 若磷已充足但补剂带磷（如骨粉在只需要钙时），惩罚避免拉高磷
    // 3. 若维生素A已达标但补剂带高维A（如鱼肝油只为补D），惩罚避免A蓄积风险
    // 4. 若钾偏紧但补剂带额外钾（如碘钾片 vs 纯海藻粉），轻度惩罚
    // 5. 若是可同时解决多个缺口的纯净复合（如 B-Right），按有效缺口摊薄单位成本
    let cost = 1.0;
    if (cand.hasMacroOverhead && (tightProtein || tightFat || helpsDeficitCount <= 1)) {
      cost += 2.2;
    }
    const deltaP = vec.deltaNutrientTotals.get('phosphorus') ?? 0;
    const deltaCa = vec.deltaNutrientTotals.get('calcium') ?? 0;
    if (phosphorusSufficient && deltaP > 0 && deltaCa > 0) {
      cost += 2.5; // 骨粉退居碳酸钙/蛋壳粉/柠檬酸钙之后，但若真缺磷时 LP 仍会自动选中骨粉
    }
    const deltaVitA = vec.deltaNutrientTotals.get('vitaminA') ?? 0;
    if (vitaminASufficient && deltaVitA > 0) {
      cost += 1.8;
    }
    if (tightPotassium && cand.hasPotassiumSideEffect) {
      cost += 1.4;
    }
    // 如果单次可以顺带解决多个维B缺口（典型 B-Right），摊薄其单剂量代价从而胜过堆叠单方
    if (helpsDeficitCount >= 3 && !cand.hasMacroOverhead) {
      cost *= 0.65;
    }
    // 对已存在于草稿的合法健康补剂轻微降成本减少无谓更换（如碳酸钙粉 vs 蛋壳粉均纯时优先沿用）
    if (cand.alreadyInDraft && activePositiveCount > 0) {
      cost *= 0.92;
    }
    // 液体“滴”剂相比“粒”剂小剂量稀释更便利的轻微倾向
    if (cand.amountUnit === '滴') {
      cost *= 0.94;
    }

    cand.unitPreferenceCost = cost;
  }
}

function isNutrientTightOrExcess(
  assess: DesignRecipeAssessmentResult,
  nutrientKey: string,
  planConstraints: SolverPlanConstraintLimit[],
): boolean {
  const entry = assess.entries.find((e) => e.nutrientKey === nutrientKey);
  if (entry && entry.maxValue !== null && entry.currentValue !== null) {
    if (entry.currentValue >= entry.maxValue * 0.85) return true;
  }
  const pc = planConstraints.find(
    (c) =>
      (PLAN_KEY_TO_TARGET_KEY[c.key] === nutrientKey || c.key === nutrientKey) &&
      c.max !== null,
  );
  if (pc && pc.max !== null) {
    const macroKey = PLAN_KEY_TO_MACRO[pc.key];
    if (macroKey && pc.unit === 'PERCENT_DM') {
      const dm = assess.macroMetrics[macroKey]?.dryMatterPercent;
      if (dm !== null && dm >= pc.max * 0.85) return true;
    }
  }
  return false;
}

function solveLinearSubproblem(params: {
  vectors: ProbeVector[];
  foodOnlyAssess: DesignRecipeAssessmentResult;
  referenceAssess: DesignRecipeAssessmentResult;
  originalTargets: FediafAssessmentTarget[];
  effectiveTargets: FediafAssessmentTarget[];
  planConstraints: SolverPlanConstraintLimit[];
  seleniumNeedActive: boolean;
  existingSaltWeightG: number;
  allowedCandidateKeys?: Set<string>;
}): {
  weights: Map<string, number>;
  objective: number;
  hardSlackSum: number;
  softBandSlackSum: number;
} {
  const activeVectors = params.allowedCandidateKeys
    ? params.vectors.filter((v) =>
        params.allowedCandidateKeys!.has(v.candidate.key),
      )
    : params.vectors;

  // 构建决策变量列：普通补剂用单一 >=0 列；盐拆成 (Δ+, Δ-) 以便优先保持原盐量仅在必要时增减
  const columns: CandidateLpColumn[] = [];
  activeVectors.forEach((vec, idx) => {
    if (vec.candidate.kind === 'SALT') {
      const s = vec.candidate.colScale;
      columns.push({
        kind: 'SALT_INC',
        candidateIndex: idx,
        scaleToNative: s,
        cost: vec.candidate.unitPreferenceCost,
      });
      if (params.existingSaltWeightG > 1e-9) {
        columns.push({
          kind: 'SALT_DEC',
          candidateIndex: idx,
          scaleToNative: -s,
          cost: vec.candidate.unitPreferenceCost * 1.15,
          upperBound: params.existingSaltWeightG / s,
        });
      }
      return;
    }
    columns.push({
      kind: 'DIRECT',
      candidateIndex: idx,
      scaleToNative: vec.candidate.colScale,
      cost: vec.candidate.unitPreferenceCost,
    });
  });

  if (columns.length === 0) {
    return {
      weights: new Map(),
      objective: Infinity,
      hardSlackSum: Infinity,
      softBandSlackSum: Infinity,
    };
  }

  // 计算盐基线偏移（因为 saltBaseline 是 existingSaltWeightG，而 foodOnlyAssess 没算这块盐）
  const saltVec = activeVectors.find((v) => v.candidate.kind === 'SALT');
  const saltBaseline =
    saltVec && params.existingSaltWeightG > 0 ? params.existingSaltWeightG : 0;

  const baseEnergy =
    (params.foodOnlyAssess.totalEnergyKcal ?? 0) +
    (saltVec ? saltVec.deltaEnergyKcal * saltBaseline : 0);
  const baseDm =
    (params.foodOnlyAssess.dryMatterG ?? 0) +
    (saltVec ? saltVec.deltaDryMatterG * saltBaseline : 0);

  const getBaseNutrientTotal = (nKey: string): number =>
    (params.foodOnlyAssess.nutrients[nKey]?.total ?? 0) +
    (saltVec ? (saltVec.deltaNutrientTotals.get(nKey) ?? 0) * saltBaseline : 0);

  const getBaseMacroTotal = (mk: MacroMetricKey): number =>
    (params.foodOnlyAssess.macroMetrics[mk]?.total ?? 0) +
    (saltVec ? (saltVec.deltaMacroTotals.get(mk) ?? 0) * saltBaseline : 0);

  const rows: LinearConstraintRow[] = [];

  columns.forEach((col, colIdx) => {
    if (col.upperBound !== undefined) {
      const coeffs = new Array(columns.length).fill(0);
      coeffs[colIdx] = 1;
      rows.push({
        name: 'salt_dec_ub',
        sense: '<=',
        coeffs,
        rhs: col.upperBound,
        penaltyWeight: HARD_PENALTY * 10,
        rowScale: Math.max(col.upperBound, 1),
      });
    }
  });

  buildNutrientConstraintRows({
    rows,
    columns,
    activeVectors,
    referenceAssess: params.referenceAssess,
    originalTargets: params.originalTargets,
    seleniumNeedActive: params.seleniumNeedActive,
    baseEnergy,
    baseDm,
    getBaseNutrientTotal,
  });

  buildCaPRatioRows({
    rows,
    columns,
    activeVectors,
    referenceAssess: params.referenceAssess,
    getBaseNutrientTotal,
  });

  buildPlanDryMatterRows({
    rows,
    columns,
    activeVectors,
    planConstraints: params.planConstraints,
    baseDm,
    getBaseMacroTotal,
  });

  const solved = solveTableauSimplex(
    rows,
    columns.map((c) => c.cost),
  );

  const weights = new Map<string, number>();
  for (const vec of activeVectors) {
    weights.set(
      vec.candidate.key,
      vec.candidate.kind === 'SALT' ? saltBaseline : 0,
    );
  }
  columns.forEach((col, colIdx) => {
    const val = solved.primal[colIdx] ?? 0;
    if (val <= 1e-9) return;
    const cand = activeVectors[col.candidateIndex].candidate;
    const next = (weights.get(cand.key) ?? 0) + val * col.scaleToNative;
    weights.set(cand.key, Math.max(0, next));
  });

  let hardSlackSum = 0;
  let softBandSlackSum = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const v = solved.rowViolation[i] ?? 0;
    if (rows[i].penaltyWeight >= HARD_PENALTY) {
      hardSlackSum += v;
    } else if (rows[i].penaltyWeight >= SOFT_BAND_PENALTY) {
      softBandSlackSum += v;
    }
  }

  return {
    weights,
    objective: solved.objective,
    hardSlackSum,
    softBandSlackSum,
  };
}

function buildNutrientConstraintRows(params: {
  rows: LinearConstraintRow[];
  columns: CandidateLpColumn[];
  activeVectors: ProbeVector[];
  referenceAssess: DesignRecipeAssessmentResult;
  originalTargets: FediafAssessmentTarget[];
  seleniumNeedActive: boolean;
  baseEnergy: number;
  baseDm: number;
  getBaseNutrientTotal: (nKey: string) => number;
}): void {
  const {
    rows,
    columns,
    activeVectors,
    baseEnergy,
    baseDm,
    getBaseNutrientTotal,
  } = params;
  const originalMaxByKeyBasis = new Map<string, number>();
  for (const t of params.originalTargets) {
    if (t.maxValue !== null) {
      originalMaxByKeyBasis.set(`${t.nutrientKey}::${t.expressionBasis}`, t.maxValue);
    }
  }

  for (const entry of params.referenceAssess.entries) {
    const nKey = entry.nutrientKey;
    if (CA_P_RATIO_KEYS.has(nKey)) continue;
    if (entry.excludeFromAttention && !SELENIUM_KEYS.has(nKey)) continue;
    if (entry.status === 'INFO') continue;

    const effectiveMax =
      SELENIUM_KEYS.has(nKey) && params.seleniumNeedActive
        ? originalMaxByKeyBasis.get(`${nKey}::${entry.expressionBasis}`) ??
          entry.maxValue
        : entry.maxValue;

    if (
      entry.expressionBasis === 'PER_1000_KCAL_ME' ||
      entry.expressionBasis === 'PER_MJ_ME'
    ) {
      const a0 = getBaseNutrientTotal(nKey);
      const anyDelta = activeVectors.some(
        (v) =>
          Math.abs(v.deltaNutrientTotals.get(nKey) ?? 0) > 1e-12 ||
          Math.abs(v.deltaEnergyKcal) > 1e-12,
      );
      if (!anyDelta && (entry.status === 'COMPLIANT' || entry.status === 'MISSING_DATA')) {
        continue;
      }

      const energyFactor =
        entry.expressionBasis === 'PER_MJ_ME' ? KCAL_TO_MJ : 1 / 1000;

      if (entry.minValue !== null) {
        const L = computeSafeLowerBound(entry.minValue, effectiveMax);
        const scale = Math.max(L * energyFactor * baseEnergy, 1e-6);
        const coeffs = columns.map((col) => {
          const vec = activeVectors[col.candidateIndex];
          const aJ = vec.deltaNutrientTotals.get(nKey) ?? 0;
          const eJ = vec.deltaEnergyKcal;
          return (aJ - L * energyFactor * eJ) * col.scaleToNative;
        });
        const rhs = L * energyFactor * baseEnergy - a0;
        if (coeffs.some((c) => Math.abs(c) > 1e-12) || rhs > 1e-9) {
          rows.push({
            name: `${nKey}_${entry.expressionBasis}_min`,
            sense: '>=',
            coeffs,
            rhs,
            penaltyWeight: HARD_PENALTY,
            rowScale: scale,
          });
        }
      }

      if (effectiveMax !== null) {
        const U = computeSafeUpperBound(entry.minValue, effectiveMax);
        const scale = Math.max(U * energyFactor * baseEnergy, 1e-6);
        const coeffs = columns.map((col) => {
          const vec = activeVectors[col.candidateIndex];
          const aJ = vec.deltaNutrientTotals.get(nKey) ?? 0;
          const eJ = vec.deltaEnergyKcal;
          return (aJ - U * energyFactor * eJ) * col.scaleToNative;
        });
        const rhs = U * energyFactor * baseEnergy - a0;
        if (coeffs.some((c) => Math.abs(c) > 1e-12) || rhs < -1e-9) {
          rows.push({
            name: `${nKey}_${entry.expressionBasis}_max`,
            sense: '<=',
            coeffs,
            rhs,
            penaltyWeight: HARD_PENALTY,
            rowScale: scale,
          });
        }
      }
    } else if (entry.expressionBasis === 'PER_100G_DRY_MATTER') {
      const a0 = getBaseNutrientTotal(nKey);
      const anyDelta = activeVectors.some(
        (v) =>
          Math.abs(v.deltaNutrientTotals.get(nKey) ?? 0) > 1e-12 ||
          Math.abs(v.deltaDryMatterG) > 1e-12,
      );
      if (!anyDelta && (entry.status === 'COMPLIANT' || entry.status === 'MISSING_DATA')) {
        continue;
      }
      if (entry.minValue !== null) {
        const safeMin = computeSafeLowerBound(entry.minValue, effectiveMax);
        const r = safeMin / 100;
        const scale = Math.max(r * baseDm, 1e-6);
        const coeffs = columns.map((col) => {
          const vec = activeVectors[col.candidateIndex];
          const aJ = vec.deltaNutrientTotals.get(nKey) ?? 0;
          const dJ = vec.deltaDryMatterG;
          return (aJ - r * dJ) * col.scaleToNative;
        });
        const rhs = r * baseDm - a0;
        if (coeffs.some((c) => Math.abs(c) > 1e-12) || rhs > 1e-9) {
          rows.push({
            name: `${nKey}_dm_min`,
            sense: '>=',
            coeffs,
            rhs,
            penaltyWeight: HARD_PENALTY,
            rowScale: scale,
          });
        }
      }
      if (effectiveMax !== null) {
        const safeMax = computeSafeUpperBound(entry.minValue, effectiveMax);
        const r = safeMax / 100;
        const scale = Math.max(r * baseDm, 1e-6);
        const coeffs = columns.map((col) => {
          const vec = activeVectors[col.candidateIndex];
          const aJ = vec.deltaNutrientTotals.get(nKey) ?? 0;
          const dJ = vec.deltaDryMatterG;
          return (aJ - r * dJ) * col.scaleToNative;
        });
        const rhs = r * baseDm - a0;
        if (coeffs.some((c) => Math.abs(c) > 1e-12) || rhs < -1e-9) {
          rows.push({
            name: `${nKey}_dm_max`,
            sense: '<=',
            coeffs,
            rhs,
            penaltyWeight: HARD_PENALTY,
            rowScale: scale,
          });
        }
      }
    }
  }
}

function buildCaPRatioRows(params: {
  rows: LinearConstraintRow[];
  columns: CandidateLpColumn[];
  activeVectors: ProbeVector[];
  referenceAssess: DesignRecipeAssessmentResult;
  getBaseNutrientTotal: (nKey: string) => number;
}): void {
  const {
    rows,
    columns,
    activeVectors,
    referenceAssess,
    getBaseNutrientTotal,
  } = params;
  const ratioEntry = referenceAssess.entries.find((e) =>
    CA_P_RATIO_KEYS.has(e.nutrientKey),
  );
  if (!ratioEntry) return;

  const caKey =
    referenceAssess.entries.find((e) => CALCIUM_KEYS.has(e.nutrientKey))
      ?.nutrientKey ?? 'calcium';
  const pKey =
    referenceAssess.entries.find((e) => PHOSPHORUS_KEYS.has(e.nutrientKey))
      ?.nutrientKey ?? 'phosphorus';
  const ca0 = getBaseNutrientTotal(caKey);
  const p0 = getBaseNutrientTotal(pKey);

  const addRatioBound = (
    ratio: number,
    sense: '>=' | '<=',
    penaltyWeight: number,
    tag: string,
  ) => {
    const scale = Math.max(ratio * p0, 1e-5);
    const coeffs = columns.map((col) => {
      const vec = activeVectors[col.candidateIndex];
      const caJ = vec.deltaNutrientTotals.get(caKey) ?? 0;
      const pJ = vec.deltaNutrientTotals.get(pKey) ?? 0;
      return (caJ - ratio * pJ) * col.scaleToNative;
    });
    const rhs = ratio * p0 - ca0;
    rows.push({
      name: `cap_${tag}`,
      sense,
      coeffs,
      rhs,
      penaltyWeight,
      rowScale: scale,
    });
  };

  const hardMin = ratioEntry.minValue ?? 1.0;
  const hardMax = ratioEntry.maxValue ?? 2.0;
  addRatioBound(hardMin, '>=', HARD_PENALTY, 'hard_min');
  addRatioBound(hardMax, '<=', HARD_PENALTY, 'hard_max');

  const comfortMin = Math.min(hardMax, Math.max(hardMin, 1.25));
  const comfortMax = Math.max(hardMin, Math.min(hardMax, 1.45));
  if (comfortMax >= comfortMin) {
    addRatioBound(comfortMin, '>=', SOFT_BAND_PENALTY, 'band_min');
    addRatioBound(comfortMax, '<=', SOFT_BAND_PENALTY, 'band_max');
    const center = Math.min(
      comfortMax,
      Math.max(comfortMin, (comfortMin + comfortMax) / 2),
    );
    addRatioBound(center, '>=', SOFT_CENTER_PENALTY, 'center_ge');
    addRatioBound(center, '<=', SOFT_CENTER_PENALTY, 'center_le');
  }
}

function buildPlanDryMatterRows(params: {
  rows: LinearConstraintRow[];
  columns: CandidateLpColumn[];
  activeVectors: ProbeVector[];
  planConstraints: SolverPlanConstraintLimit[];
  baseDm: number;
  getBaseMacroTotal: (mk: MacroMetricKey) => number;
}): void {
  const {
    rows,
    columns,
    activeVectors,
    planConstraints,
    baseDm,
    getBaseMacroTotal,
  } = params;
  for (const pc of planConstraints) {
    if (pc.unit !== 'PERCENT_DM') continue;
    const macroKey = PLAN_KEY_TO_MACRO[pc.key];
    if (!macroKey) continue;
    const m0 = getBaseMacroTotal(macroKey);
    if (pc.min !== null) {
      const r = pc.min / 100;
      const scale = Math.max(r * baseDm, 1e-6);
      const coeffs = columns.map((col) => {
        const vec = activeVectors[col.candidateIndex];
        const mJ = vec.deltaMacroTotals.get(macroKey) ?? 0;
        const dJ = vec.deltaDryMatterG;
        return (mJ - r * dJ) * col.scaleToNative;
      });
      const rhs = r * baseDm - m0;
      if (coeffs.some((c) => Math.abs(c) > 1e-12) || rhs > 1e-9) {
        rows.push({
          name: `plan_${pc.key}_min`,
          sense: '>=',
          coeffs,
          rhs,
          penaltyWeight: HARD_PENALTY,
          rowScale: scale,
        });
      }
    }
    if (pc.max !== null) {
      const r = pc.max / 100;
      const scale = Math.max(r * baseDm, 1e-6);
      const coeffs = columns.map((col) => {
        const vec = activeVectors[col.candidateIndex];
        const mJ = vec.deltaMacroTotals.get(macroKey) ?? 0;
        const dJ = vec.deltaDryMatterG;
        return (mJ - r * dJ) * col.scaleToNative;
      });
      const rhs = r * baseDm - m0;
      if (coeffs.some((c) => Math.abs(c) > 1e-12) || rhs < -1e-9) {
        rows.push({
          name: `plan_${pc.key}_max`,
          sense: '<=',
          coeffs,
          rhs,
          penaltyWeight: HARD_PENALTY,
          rowScale: scale,
        });
      }
    }
  }
}

/**
 * 1-Phase 归一化 Bland 规则单纯形求解器：
 * - 每行都有自带非负初始基变量（无需构造 Phase-I 问题），初始点严格原始可行且目标有下界 >= 0。
 * - 使用 Bland 防循环规则保证有限步收敛。
 */
function solveTableauSimplex(
  rows: LinearConstraintRow[],
  varCosts: number[],
): { primal: number[]; objective: number; rowViolation: number[] } {
  const numVars = varCosts.length;
  const numRows = rows.length;
  if (numRows === 0) {
    return {
      primal: new Array(numVars).fill(0),
      objective: 0,
      rowViolation: [],
    };
  }

  // 列排列：[0..numVars-1: 决策变量, 每个 row 分配 2 列: (penSlack, freeSlack)]
  const totalCols = numVars + numRows * 2;
  const costs = new Array<number>(totalCols).fill(0);
  for (let j = 0; j < numVars; j += 1) {
    costs[j] = varCosts[j];
  }

  const tableau: number[][] = [];
  const rhs = new Array<number>(numRows).fill(0);
  const basis = new Array<number>(numRows).fill(0);
  const penColOfRow = new Array<number>(numRows).fill(0);

  for (let r = 0; r < numRows; r += 1) {
    const row = rows[r];
    const scale = row.rowScale > 1e-9 ? row.rowScale : 1;
    const scaledCoeffs = row.coeffs.map((c) => c / scale);
    const scaledRhs = row.rhs / scale;

    const penCol = numVars + r * 2;
    const freeCol = penCol + 1;
    penColOfRow[r] = penCol;
    costs[penCol] = row.penaltyWeight;
    costs[freeCol] = 0;

    const tRow = new Array<number>(totalCols).fill(0);

    if (row.sense === '>=') {
      // a^T u + s^- - e^+ = b
      if (scaledRhs > 1e-11) {
        for (let j = 0; j < numVars; j += 1) tRow[j] = scaledCoeffs[j];
        tRow[penCol] = 1;
        tRow[freeCol] = -1;
        rhs[r] = scaledRhs;
        basis[r] = penCol;
      } else {
        for (let j = 0; j < numVars; j += 1) tRow[j] = -scaledCoeffs[j];
        tRow[penCol] = -1;
        tRow[freeCol] = 1;
        rhs[r] = Math.max(0, -scaledRhs);
        basis[r] = freeCol;
      }
    } else {
      // a^T u - s^+ + e^- = b
      if (scaledRhs >= -1e-11) {
        for (let j = 0; j < numVars; j += 1) tRow[j] = scaledCoeffs[j];
        tRow[penCol] = -1;
        tRow[freeCol] = 1;
        rhs[r] = Math.max(0, scaledRhs);
        basis[r] = freeCol;
      } else {
        for (let j = 0; j < numVars; j += 1) tRow[j] = -scaledCoeffs[j];
        tRow[penCol] = 1;
        tRow[freeCol] = -1;
        rhs[r] = -scaledRhs;
        basis[r] = penCol;
      }
    }
    tableau.push(tRow);
  }

  // 计算初始检验数 rc[j] = c[j] - sum_r c[B[r]] * T[r][j]
  const recomputeReducedCosts = (): { rc: number[]; obj: number } => {
    const rc = new Array<number>(totalCols);
    for (let j = 0; j < totalCols; j += 1) {
      let sum = costs[j];
      for (let r = 0; r < numRows; r += 1) {
        sum -= costs[basis[r]] * tableau[r][j];
      }
      rc[j] = sum;
    }
    let obj = 0;
    for (let r = 0; r < numRows; r += 1) {
      obj += costs[basis[r]] * rhs[r];
    }
    return { rc, obj };
  };

  let { rc, obj } = recomputeReducedCosts();
  const maxPivots = Math.max(400, (numRows + totalCols) * 8);
  let degenerateStreak = 0;

  for (let iter = 0; iter < maxPivots; iter += 1) {
    // 超过连续退化步则切到严格 Bland 最小下标入基；常规用最负检验数加快收敛
    const useBland = degenerateStreak >= 12 || iter > maxPivots * 0.6;
    let enter = -1;
    let bestRc = -1e-9;

    for (let j = 0; j < totalCols; j += 1) {
      if (rc[j] < -1e-9) {
        if (useBland) {
          enter = j;
          break;
        }
        if (rc[j] < bestRc) {
          bestRc = rc[j];
          enter = j;
        }
      }
    }

    if (enter === -1) break;

    let leave = -1;
    let minRatio = Infinity;
    for (let r = 0; r < numRows; r += 1) {
      const a = tableau[r][enter];
      if (a <= 1e-10) continue;
      const ratio = rhs[r] / a;
      if (
        ratio < minRatio - 1e-11 ||
        (Math.abs(ratio - minRatio) <= 1e-11 &&
          (leave === -1 || basis[r] < basis[leave]))
      ) {
        minRatio = ratio;
        leave = r;
      }
    }

    if (leave === -1) break; // 防御无界数值误差

    if (minRatio <= 1e-11) {
      degenerateStreak += 1;
    } else {
      degenerateStreak = 0;
    }

    // 主元消去
    const pivotRow = tableau[leave];
    const pivotVal = pivotRow[enter];
    for (let j = 0; j < totalCols; j += 1) {
      pivotRow[j] /= pivotVal;
    }
    pivotRow[enter] = 1;
    rhs[leave] /= pivotVal;
    if (rhs[leave] < 0 && rhs[leave] > -1e-11) rhs[leave] = 0;

    for (let r = 0; r < numRows; r += 1) {
      if (r === leave) continue;
      const factor = tableau[r][enter];
      if (Math.abs(factor) <= 1e-14) continue;
      const curRow = tableau[r];
      for (let j = 0; j < totalCols; j += 1) {
        curRow[j] -= factor * pivotRow[j];
      }
      curRow[enter] = 0;
      rhs[r] -= factor * rhs[leave];
      if (rhs[r] < 0 && rhs[r] > -1e-11) rhs[r] = 0;
    }

    basis[leave] = enter;
    if ((iter + 1) % 35 === 0) {
      ({ rc, obj } = recomputeReducedCosts());
    } else {
      const rcFactor = rc[enter];
      for (let j = 0; j < totalCols; j += 1) {
        rc[j] -= rcFactor * pivotRow[j];
      }
      rc[enter] = 0;
      obj += rcFactor * rhs[leave];
    }
  }

  const primal = new Array<number>(totalCols).fill(0);
  for (let r = 0; r < numRows; r += 1) {
    primal[basis[r]] = Math.max(0, rhs[r]);
  }
  const rowViolation = penColOfRow.map((pc) => primal[pc] ?? 0);

  return { primal: primal.slice(0, numVars), objective: obj, rowViolation };
}

/**
 * 稀疏消元：对 LP 选中但剂量极微或可通过单一主补剂完全吸收的次要冗余补剂做剔除试验。
 */
function pruneRedundantSelections(params: {
  vectors: ProbeVector[];
  initialWeights: Map<string, number>;
  foodOnlyAssess: DesignRecipeAssessmentResult;
  referenceAssess: DesignRecipeAssessmentResult;
  originalTargets: FediafAssessmentTarget[];
  effectiveTargets: FediafAssessmentTarget[];
  planConstraints: SolverPlanConstraintLimit[];
  seleniumNeedActive: boolean;
  existingSaltWeightG: number;
}): Map<string, number> {
  const chosenSupps = params.vectors
    .filter(
      (v) =>
        v.candidate.kind === 'SUPPLEMENT' &&
        (params.initialWeights.get(v.candidate.key) ?? 0) > DUST_THRESHOLD,
    )
    .sort((a, b) => {
      const wa = (params.initialWeights.get(a.candidate.key) ?? 0) / a.candidate.colScale;
      const wb = (params.initialWeights.get(b.candidate.key) ?? 0) / b.candidate.colScale;
      return wa - wb;
    });

  if (chosenSupps.length <= 1) return params.initialWeights;

  const baseSol = solveLinearSubproblem(params);
  let bestWeights = params.initialWeights;
  const activeSet = new Set(chosenSupps.map((v) => v.candidate.key));
  const saltVec = params.vectors.find((v) => v.candidate.kind === 'SALT');
  if (saltVec) activeSet.add(saltVec.candidate.key);

  for (const cand of chosenSupps) {
    if (activeSet.size <= 1) break;
    const trialSet = new Set(activeSet);
    trialSet.delete(cand.candidate.key);
    const trialSol = solveLinearSubproblem({
      ...params,
      allowedCandidateKeys: trialSet,
    });
    if (
      trialSol.hardSlackSum <= baseSol.hardSlackSum + 1e-5 &&
      trialSol.softBandSlackSum <= baseSol.softBandSlackSum + 1e-5
    ) {
      activeSet.delete(cand.candidate.key);
      bestWeights = trialSol.weights;
    }
  }

  return bestWeights;
}

function assembleTrialAssessmentItems(
  fixedFoodDraftItems: SolverExistingItemInput[],
  existingSaltItem: SolverExistingItemInput | null,
  vectors: ProbeVector[],
  weights: Map<string, number>,
): DesignRecipeAssessmentItemInput[] {
  const result = toAssessmentItems(fixedFoodDraftItems);

  for (const vec of vectors) {
    const w = weights.get(vec.candidate.key) ?? 0;
    if (w <= DUST_THRESHOLD) continue;
    result.push({
      id: vec.candidate.itemId ?? `solved-${vec.candidate.key}`,
      name: vec.candidate.name,
      ingredientType: vec.candidate.kind === 'SALT' ? 'FOOD' : 'SUPPLEMENT',
      weightG: w,
      nutritionProfile: vec.candidate.nutritionProfile,
    });
  }

  // 若盐候选不在 vectors 里但草稿里有原盐，保留原盐
  if (
    existingSaltItem &&
    !vectors.some((v) => v.candidate.kind === 'SALT')
  ) {
    result.push({
      id: existingSaltItem.itemId ?? 'existing-salt',
      name: existingSaltItem.name,
      ingredientType: 'FOOD',
      weightG: existingSaltItem.weightG,
      nutritionProfile: existingSaltItem.nutritionProfile,
    });
  }

  return result;
}

function roundSolveWeight(val: number): number {
  if (!Number.isFinite(val) || val <= DUST_THRESHOLD) return 0;
  if (val >= 1) return Math.round(val * 1000) / 1000;
  if (val >= 0.01) return Math.round(val * 10000) / 10000;
  return Number(val.toPrecision(3));
}

/** 为下限留出极小数值缓冲（0.5% 且不超过可行域 20%），防止最终小数修约后以 0.0001 之差擦边跌出达标线。 */
function computeSafeLowerBound(
  minVal: number,
  maxVal: number | null,
): number {
  const pad = Math.abs(minVal) * 0.005;
  if (maxVal === null || !Number.isFinite(maxVal)) {
    return minVal + pad;
  }
  const span = Math.max(0, maxVal - minVal);
  return minVal + Math.min(pad, span * 0.2);
}

/** 为上限留出极小数值缓冲（0.5% 且不超过可行域 20%）。 */
function computeSafeUpperBound(
  minVal: number | null,
  maxVal: number,
): number {
  const pad = Math.abs(maxVal) * 0.005;
  if (minVal === null || !Number.isFinite(minVal)) {
    return Math.max(0, maxVal - pad);
  }
  const span = Math.max(0, maxVal - minVal);
  return maxVal - Math.min(pad, span * 0.2);
}

function hasAnyPlanMacroViolation(
  assess: DesignRecipeAssessmentResult,
  planConstraints: SolverPlanConstraintLimit[],
): boolean {
  for (const pc of planConstraints) {
    if (pc.unit !== 'PERCENT_DM') continue;
    const mk = PLAN_KEY_TO_MACRO[pc.key];
    if (!mk) continue;
    const cur = assess.macroMetrics[mk]?.dryMatterPercent;
    if (cur === null || cur === undefined) continue;
    if (pc.min !== null && cur < pc.min - 1e-4) return true;
    if (pc.max !== null && cur > pc.max + 1e-4) return true;
  }
  return false;
}

function finalizeSolution(params: {
  input: SolveSupplementsInput;
  assessmentBefore: DesignRecipeAssessmentResult;
  fixedFoodDraftItems: SolverExistingItemInput[];
  existingSuppMap: Map<string, SolverExistingItemInput>;
  existingSaltItem: SolverExistingItemInput | null;
  chosenWeights: Map<string, number>;
  vectors: ProbeVector[];
  notes: string[];
}): SolveSupplementsResult {
  const finalItems = assembleTrialAssessmentItems(
    params.fixedFoodDraftItems,
    params.existingSaltItem,
    params.vectors,
    params.chosenWeights,
  );

  const assessmentAfter =
    finalItems.length > 0
      ? assessRecipeDraft({
          scenario: params.input.scenario,
          items: finalItems,
          targets: params.input.targets,
        })
      : params.assessmentBefore;

  const actions: SolverRecommendationAction[] = [];
  const handledExisting = new Set<string>();
  const vecByKey = new Map(params.vectors.map((v) => [v.candidate.key, v]));

  // 先处理已存在于草稿中的补剂（保留 / 调重 / 删除）
  for (const [key, item] of params.existingSuppMap.entries()) {
    handledExisting.add(key);
    const vec = vecByKey.get(key);
    const targetWeight = params.chosenWeights.get(key) ?? 0;
    const prevWeight = item.weightG;

    if (targetWeight <= DUST_THRESHOLD) {
      actions.push({
        op: 'remove',
        itemId: item.itemId,
        ingredientId: item.ingredientId ?? undefined,
        nutritionFoodId: item.nutritionFoodId ?? undefined,
        name: item.name,
        ingredientType: 'SUPPLEMENT',
        previousWeightG: prevWeight,
        targetWeightG: 0,
        amountUnit: item.amountUnit ?? vec?.candidate.amountUnit ?? '份',
        supplementTargets: vec?.candidate.supplementTargets ?? [],
        reason: item.allergenFlag
          ? '触发过敏原冲突，自动移除'
          : '优化后已无需该补剂或存在更优纯补剂替代',
      });
      continue;
    }

    const relDiff =
      prevWeight > 0
        ? Math.abs(targetWeight - prevWeight) / prevWeight
        : Math.abs(targetWeight);
    const op: 'keep' | 'set_weight' =
      relDiff <= 0.002 && Math.abs(targetWeight - prevWeight) <= 0.002
        ? 'keep'
        : 'set_weight';

    actions.push({
      op,
      itemId: item.itemId,
      ingredientId: item.ingredientId ?? undefined,
      nutritionFoodId: item.nutritionFoodId ?? undefined,
      name: item.name,
      ingredientType: 'SUPPLEMENT',
      previousWeightG: prevWeight,
      targetWeightG: targetWeight,
      amountUnit: item.amountUnit ?? vec?.candidate.amountUnit ?? '份',
      supplementTargets: vec?.candidate.supplementTargets ?? [],
      reason:
        op === 'keep'
          ? '当前用量已处于最优平衡区间'
          : `由 ${prevWeight}${item.amountUnit ?? ''} 连续精确调整至 ${targetWeight}${item.amountUnit ?? ''}`,
    });
  }

  // 处理新选中的补剂
  for (const vec of params.vectors) {
    const cand = vec.candidate;
    if (cand.kind !== 'SUPPLEMENT') continue;
    if (handledExisting.has(cand.key)) continue;
    const targetWeight = params.chosenWeights.get(cand.key) ?? 0;
    if (targetWeight <= DUST_THRESHOLD) continue;

    actions.push({
      op: 'add',
      ingredientId: cand.ingredientId,
      nutritionFoodId: cand.nutritionFoodId,
      name: cand.name,
      ingredientType: 'SUPPLEMENT',
      previousWeightG: 0,
      targetWeightG: targetWeight,
      amountUnit: cand.amountUnit,
      supplementTargets: cand.supplementTargets,
      reason: `新增精确用量 ${targetWeight}${cand.amountUnit}`,
    });
  }

  // 处理可选可调食用盐动作
  const saltVec = params.vectors.find((v) => v.candidate.kind === 'SALT');
  if (saltVec) {
    const cand = saltVec.candidate;
    const prevWeight = params.existingSaltItem?.weightG ?? 0;
    const targetWeight = params.chosenWeights.get(cand.key) ?? 0;
    const changed = Math.abs(targetWeight - prevWeight) > 0.002;
    if (changed) {
      if (params.existingSaltItem && targetWeight <= DUST_THRESHOLD) {
        actions.push({
          op: 'remove',
          itemId: params.existingSaltItem.itemId,
          ingredientId: cand.ingredientId,
          nutritionFoodId: cand.nutritionFoodId,
          name: cand.name,
          ingredientType: 'FOOD',
          previousWeightG: prevWeight,
          targetWeightG: 0,
          amountUnit: 'g',
          supplementTargets: [],
          reason: '为满足钠上限，自动清理多余食用盐',
        });
      } else if (params.existingSaltItem) {
        actions.push({
          op: 'set_weight',
          itemId: params.existingSaltItem.itemId,
          ingredientId: cand.ingredientId,
          nutritionFoodId: cand.nutritionFoodId,
          name: cand.name,
          ingredientType: 'FOOD',
          previousWeightG: prevWeight,
          targetWeightG: targetWeight,
          amountUnit: 'g',
          supplementTargets: [],
          reason: `联动微调食用盐 ${prevWeight}g → ${targetWeight}g 以平衡钠与电解质`,
        });
      } else if (targetWeight > DUST_THRESHOLD) {
        actions.push({
          op: 'add',
          ingredientId: cand.ingredientId,
          nutritionFoodId: cand.nutritionFoodId,
          name: cand.name,
          ingredientType: 'FOOD',
          previousWeightG: 0,
          targetWeightG: targetWeight,
          amountUnit: 'g',
          supplementTargets: [],
          reason: `自动加入 ${targetWeight}g 食用盐补足钠/氯需求`,
        });
      }
    }
  }

  const unsolvableGaps = collectUnsolvableGaps(
    assessmentAfter,
    params.input.planConstraints ?? [],
    params.notes,
  );

  const feasible =
    assessmentAfter.overallStatus === 'COMPLIANT' && unsolvableGaps.length === 0;

  return {
    feasible,
    overallStatusBefore: params.assessmentBefore.overallStatus,
    overallStatusAfter: assessmentAfter.overallStatus,
    actions,
    assessmentAfter,
    unsolvableGaps,
    notes: params.notes,
  };
}

function collectUnsolvableGaps(
  assess: DesignRecipeAssessmentResult,
  planConstraints: SolverPlanConstraintLimit[],
  notes: string[],
): SolverUnsolvableGap[] {
  const gaps: SolverUnsolvableGap[] = [];
  const seen = new Set<string>();

  for (const entry of assess.entries) {
    if (entry.excludeFromAttention) continue;
    if (entry.status !== 'DEFICIENT' && entry.status !== 'EXCESS') continue;
    if (seen.has(entry.nutrientKey)) continue;
    seen.add(entry.nutrientKey);
    gaps.push({
      key: entry.nutrientKey,
      label: entry.label,
      status: entry.status,
      value: entry.currentValue,
      min: entry.minValue,
      max: entry.maxValue,
      unit: entry.unit,
      reason: buildUnsolvableReason(entry.nutrientKey, entry.status, notes),
    });
  }

  for (const pc of planConstraints) {
    if (pc.unit !== 'PERCENT_DM') continue;
    const mk = PLAN_KEY_TO_MACRO[pc.key];
    if (!mk) continue;
    const cur = assess.macroMetrics[mk]?.dryMatterPercent ?? null;
    if (cur === null) continue;
    const isDef = pc.min !== null && cur < pc.min - 1e-4;
    const isExc = pc.max !== null && cur > pc.max + 1e-4;
    if (!isDef && !isExc) continue;
    if (seen.has(pc.key)) continue;
    seen.add(pc.key);
    gaps.push({
      key: pc.key,
      label: pc.label,
      status: isDef ? 'DEFICIENT' : 'EXCESS',
      value: cur,
      min: pc.min,
      max: pc.max,
      unit: '%DM',
      reason: `方案宏量硬约束无法仅靠补剂解决（需调整 FOOD 主食材或用盐/用油结构）`,
    });
  }

  return gaps;
}

function buildUnsolvableReason(
  key: string,
  status: 'DEFICIENT' | 'EXCESS',
  notes: string[],
): string {
  const allergenHint = notes.find((n) => n.includes('过敏原'));
  if (status === 'EXCESS' && CA_P_RATIO_KEYS.has(key)) {
    return '即使零钙补剂仍高于钙磷比上限，或磷酸盐过低导致钙下限与钙磷比上限冲突，需调整主食材';
  }
  if (status === 'EXCESS') {
    return '即使清零相关补剂后仍超出上限（主要由主食材自带贡献或紧约束冲突引起）';
  }
  return allergenHint
    ? `可用补剂中无无冲突来源可满足此下限（${allergenHint}）`
    : '当前启用采购的补剂档案或安全约束下无法同时满足此指标';
}

function buildUnsolvableEarlyReturn(
  input: SolveSupplementsInput,
  assessmentBefore: DesignRecipeAssessmentResult,
  reason: string,
  notes: string[],
): SolveSupplementsResult {
  notes.push(reason);
  return {
    feasible: false,
    overallStatusBefore: assessmentBefore.overallStatus,
    overallStatusAfter: assessmentBefore.overallStatus,
    actions: [],
    assessmentAfter: assessmentBefore,
    unsolvableGaps: [
      {
        key: 'recipe_base',
        label: '配方基底',
        status: 'CONFLICT',
        value: null,
        min: null,
        max: null,
        unit: '',
        reason,
      },
    ],
    notes,
  };
}
