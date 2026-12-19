import { CoverTrashService } from './cover-trash.service';
import {
  DEFAULT_DESIGN_RATIONALE_FORBIDDEN_CLAIMS,
  mergeDesignRationaleForbiddenClaims,
  normalizeDesignRationaleSettings,
  scanDesignRationaleClaims,
} from './design-rationale-config';
import { scanForbiddenClaims } from './recipe-copywriting-compliance';
import { loadEffectiveSeriesTaxonomyLinks } from './agent/catalog-port';
import { isCustomOrderPlaceholderMedicalRecord } from '../../domain/health/structured-lab';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CustomRecipeStatus,
  DesignRecipeReviewStatus,
  DesignRecipeStatus,
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
  NutritionFoodCategory,
  NutritionFoodStatus,
  OrderRecipeDesignStatus,
  Prisma,
  RecipeDesignMode,
  RecipeSeriesBusinessStatus,
  RecipeStatus,
  RecipeSeriesStatus,
  UserRole,
  type RecipeSeries,
} from '@prisma/client';
import { nutritionDataToNutritionProfile } from '../nutrition-standard/nutrient-value-resolver';
import {
  NUTRITION_FIELD_CATALOG,
  findAnyNutritionField,
  findNutritionField,
  getNutritionProfileFieldValue,
  listSupplementTargetFields,
} from '../../domain/ingredient/nutrition-field-catalog';
import {
  inferSupplementTargetFieldFromIngredientName,
  resolveSupplementTargetField as resolveSupplementTargetFieldReference,
  toDesignSupplementTargetReference,
} from '../../domain/ingredient/supplement-target-mapping';
import {
  createEmptyNutritionProfile,
  normalizeNutritionProfile,
} from '../../domain/ingredient/nutrition-profile.utils';
import type {
  NutritionProfile,
  SupplementTarget,
} from '../../domain/ingredient/types';
import {
  getProfileEffectiveWeightG,
  readProfileValuePer100g,
} from '../../domain/recipe-designer/nutrition-profile-reader';
import {
  classifyFoodCategory,
  isEdibleSaltName,
  sortRecipeItemsByDisplayOrder,
  type FoodCategory,
} from '../../domain/recipe-designer/food-category-map';
import {
  solveSupplementPlan,
  type SolverCandidateSupplementInput,
  type SolverEdibleSaltCandidate,
  type SolverExistingItemInput,
  type SolverPlanConstraintLimit,
} from '../../domain/recipe-designer/supplement-solver';
import type { RecipeEditOp } from './agent/agent-types';
import { buildFoodWeightRatioMap } from '../../domain/recipe/food-ratio-normalization';
import {
  assessRecipeDraft,
  type AssessmentDataGap,
  type DesignRecipeAssessmentResult,
} from '../../domain/recipe-designer/recipe-assessment';
import {
  buildDraftLaunchReadiness,
  type DraftLaunchReadiness,
  type LaunchReadinessAssessmentSnapshot,
} from '../../domain/recipe-designer/launch-readiness';
import { assertRecipeNameLength } from '../../domain/recipe-designer/series-name';
import { convertNutrientValue } from '../../domain/recipe-designer/unit-conversion';
import {
  buildSeriesReleaseReadiness,
  type SeriesReleaseReadiness,
  type SeriesReleaseStageSnapshot,
  type SeriesReleasePresentation,
  type SeriesReleaseStageStatus,
  type SeriesReleaseState,
} from '../../domain/recipe-designer/series-release-readiness';
import {
  buildSeriesReleaseLiveValues,
  mergeSeriesReleaseDraft,
  parseSeriesReleaseDraft,
  resolveSeriesReleaseDraftApplied,
  type SeriesReleaseDraftField,
  type SeriesReleaseDraftPatch,
  type SeriesReleaseDraftPayload,
} from '../../domain/recipe-designer/series-release-draft';
import {
  matchesSeriesIssueFilter,
  matchesSeriesTaxonomyFilter,
  resolveEffectiveSeriesWorkbenchPresentation,
  sortSeriesWorkbenchCards,
  type SeriesWorkbenchTaxonomyTag,
} from '../../domain/recipe-designer/series-workbench-meta';
import {
  clearStaleSeriesReleaseDraft,
  isSeriesReleaseDraftExpected,
  loadSeriesReleaseDraftContext,
  persistSeriesReleaseDraft,
  type SeriesReleaseDraftContext,
} from './series-release-draft.store';
import { resolveSeriesCoverBadgeIds } from './cover-badge-selection';
import {
  validateTaxonomyNodeSelection,
  type ValidatedTaxonomyNode,
} from '../recipe-taxonomy/taxonomy-node-validation';
import type {
  AssessmentEntry,
  AssessmentExpressionBasis,
  AssessmentTargetOverride,
  FediafAssessmentTarget,
  FediafDogScenarioCode,
} from '../../domain/recipe-designer/types';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import type {
  AddRecipeDesignItemDto,
  CopyRecipeSeriesStageIngredientsDto,
  CreateRecipeDesignerSupplementOptionDto,
  CreatePrivateRecipeSnapshotDto,
  CreateRecipeDesignDraftDto,
  CreateRecipeSeriesDto,
  CreateRecipeSeriesStageDraftDto,
  DeleteRecipeSeriesDto,
  DiscardEmptyRecipeSeriesDto,
  RecipeDesignerSeriesStatusFilter,
  ReplaceRecipeDesignItemDto,
  ListRecipeDesignerIngredientOptionsDto,
  ListRecipeDesignerSeriesDto,
  PublishRecipeDesignDraftDto,
  RenameRecipeSeriesDto,
  ReorderRecipeDesignItemsDto,
  SaveSeriesReleaseDraftDto,
  SyncDesignRecipeItemsDto,
  UpdateDogDesignNotesDto,
  UpdateRecipeDesignDraftDto,
  UpdateRecipeDesignPresentationDto,
  UpdateRecipeDesignItemDto,
  UpdateRecipeProductionStepsDto,
} from '../../interfaces/dto/recipe-designer/recipe-designer.dto';
import { RECIPE_PRESENTATION_LIMITS } from '../../interfaces/dto/recipe-designer/recipe-designer.dto';
import {
  formatProductionStepsText,
  readProductionSteps,
  validateProductionSteps,
  type ProductionStep,
} from '../../domain/recipe-designer/production-steps';
import {
  FEDIAF_TARGET_PROVIDER,
  type FediafTargetProvider,
} from './fediaf-target-provider';
import {
  buildDogDesignInsight,
  normalizeInsightAttachments,
  type DogDesignInsight,
} from '../../domain/recipe-designer/dog-design-insight';
import { splitAllergyKeywords } from '../../domain/dog/allergy-keywords';
import {
  extractAvoidTerms,
  itemMatchesAvoidTerm,
} from '../../domain/recipe-designer/avoid-terms';
import {
  buildAttachmentList,
  buildDogContextSnapshot,
  diffDogContextSnapshots,
} from './agent/design-context';
import type {
  AgentDesignContext,
  DogContextFingerprintSnapshot,
  LastConfirmedOrderPlanContext,
  LegacyOrderComparisonFallback,
} from './agent/design-context.types';
import { reviewPlanChangeSemantics } from './agent/plan-change-review';
import { AgentProviderConfigService } from '../nutrition-governance/agent-provider-config.service';
import { callDeepSeekJson } from './deepseek-chat';
import {
  DEFAULT_DOG_HISTORY_LIMIT,
  toAgentDogRecipeHistory,
} from './agent/dog-history';
import type { AgentDogRecipeHistoryContext } from './agent/dog-history';
import {
  buildCompactAssessmentBaselineSummary,
  buildPlanTargetOverrides,
  mergePlanAndWorkingTargetOverrides,
} from './clinical-plan/plan-target-overrides';
import {
  ClinicalPlanValidationError,
  validatePlanConstraintsAgainstFediaf,
  type PlanSafetyWarning,
} from './clinical-plan/plan-safety-validator';
import { buildPublishedClinicalAdjustments } from '../../domain/recipe-designer/published-nutrition-report';
import {
  resolveDraftClinicalPlanState,
  type AgentNutritionPlan,
  type AgentPlanConstraint,
  type DraftClinicalPlanState,
} from './clinical-plan/clinical-plan.types';
import {
  normalizeDraftClinicalPlanInput,
  type UpsertDraftClinicalPlanInput,
} from './clinical-plan/clinical-plan.validator';
import { AllergenVocabularyService } from '../health/allergen-vocabulary.service';
import { IngredientPreparationHistoryService } from '../recipe/ingredient-preparation-history.service';
import { isPreparationRequiredFoodCategory } from '../../domain/recipe-designer/preparation-field.constants';
import {
  PREPARATION_METHOD_MAX_CONTENT_LENGTH,
  isPreparationMethodWithinContentLimit,
  truncatePreparationMethodContent,
} from '../../domain/recipe/preparation-field-text';
import {
  SupplementTargetService,
  type SupplementTargetDefinition,
} from './supplement-target.service';
import {
  getNutritionProfileSourceName,
  resolveNutritionProfileDisplayName,
} from '../nutrition-food/nutrition-food-display-name';
import {
  extractLegacyPreparationMethodIds,
  normalizePreparationMethodHistoryText,
  resolvePreparationMethodText,
} from '../recipe/preparation-method-text.util';
import { SearchGovernanceService } from '../search-governance/search-governance.service';
import {
  LifeStage as RecipeLifeStage,
  RECIPE_LIFE_STAGE_LABELS,
} from '../../domain/recipe/enums';
import {
  DEFAULT_PRODUCTION_LOSS_RATE,
  MAX_PRODUCTION_LOSS_RATE,
  MIN_PRODUCTION_LOSS_RATE,
  GlobalConfigService,
} from '../config/global-config.service';
import { resolveDogProfileStage } from '../../domain/dog/dog-stage.service';
import {
  ORDERED_RECIPE_SERIES_LIFE_STAGES,
  RECIPE_SERIES_BUSINESS_STATUS_LABELS,
  SERIES_LIFE_STAGE_LABELS,
  mapDogProfileToSeriesLifeStage,
  mapScenarioToSeriesLifeStage,
  mapSeriesLifeStageToScenario,
  type RecipeSeriesLifeStage,
  type RecipeSeriesStageStatus,
} from '../../domain/recipe/recipe-series';
import {
  CATALOG_STAGE_DESIGN_ORDER,
  describeStageTemplateHint,
  getRecommendedTemplateStage,
  getSeriesLifeStageLabel,
} from '../../domain/recipe-designer/series-stage-template';
import { RecipeCatalogPort } from './agent/catalog-port';

/** 「最近吃过的食材」时间窗口（天）默认值 */
const RECENT_EATEN_WINDOW_DAYS = 90;

/**
 * 从设计草稿读出的事实，喂给 AI 命名。
 *
 * 与 `RecipeNamingInput` 同名同口径（只是不含 existingNames / currentName）：
 * 定制单在「加入本单待提交」之前没有正式食谱，只能拿草稿当事实来源。
 */
export interface DesignDraftNamingFacts {
  foodItems: Array<{
    name: string;
    ratio: number | null;
    category?: string | null;
  }>;
  energyDensityKcalPerKg: number | null;
  moisturePercent: number | null;
  fatPercentDm: number | null;
  proteinPercentDm: number | null;
  lifeStageLabels: string[];
}

/** Agent 读一份原料营养档案时的投影（只含已验证档案）。 */
export interface AgentNutritionProfileRead {
  nutritionFoodId: string;
  ingredientId: string | null;
  name: string;
  preparationState: string | null;
  preparationStateLabel: string | null;
  category: string;
  dataSource: string;
  status: string;
  verifiedAt: string | null;
  /** 档案原始基准，如 PER_100_G / PER_SERVING。 */
  basis: string;
  basisLabel: string;
  /** 能否按每 100 克换算（体积/份装档案缺密度或份重时为 false）。 */
  per100gAvailable: boolean;
  nutrients: Array<{
    fieldPath: string;
    label: string;
    unit: string;
    valuePer100g: number;
  }>;
  missingCount: number;
  missingFields: string[];
  missingLabels: string[];
  note?: string;
  defaultSupplementTargets?: Prisma.JsonValue | null;
}

/** Agent 读同订单其它食谱时的一份摘要（不含当前草稿）。 */
export interface AgentOrderRecipeSummary {
  /** READY = 已加入待提交；DELIVERED = 已交付。 */
  status: 'READY' | 'DELIVERED';
  statusLabel: string;
  name: string;
  /** 生命阶段代码，如 ADULT / ADULT_SENIOR。 */
  lifeStage: string | null;
  applicableLifeStages: string[];
  /** 加入待提交/交付的时间（取槽位更新时间）。 */
  submittedAt: string | null;
  /** 入仓后草稿又改过；说明这里看到的是当时提交的版本。 */
  hasNewerEdits: boolean;
  /** 对外食谱编号（Recipe.recipeId），不是数据库行 id。 */
  recipeCode: string;
  version: number;
  totalWeightG: number;
  energyDensityKcalPerKg: number | null;
  items: Array<{
    name: string;
    type: string | null;
    weightG: number | null;
    ratioPercent: number | null;
    preparationMethod: string | null;
    nutritionProfileName: string | null;
    nutritionPreparationState: string | null;
  }>;
  steps: string[];
}

export interface AgentOrderRecipesContext {
  orderNo: string | null;
  orderQuantity: number | null;
  recipes: AgentOrderRecipeSummary[];
  note?: string;
}

/** 「最近吃过的食材」时间窗口（天）允许范围 */
const RECENT_EATEN_WINDOW_MIN_DAYS = 7;
const RECENT_EATEN_WINDOW_MAX_DAYS = 365;

/** 「最近吃过的食材」订单状态：至少推进到冷冻中 */
const RECENT_EATEN_ORDER_STATUSES = new Set([
  'FREEZING',
  'SHIPPED',
  'COMPLETED',
]);

const DESIGN_RECIPE_INCLUDE = {
  series: {
    select: {
      id: true,
      name: true,
      referenceDogId: true,
      // 发布门槛需要区分产品线（CATALOG）与订单绑定（ORDER）设计，
      // 订单分支还要核对系列上的订单号 / 本单份数。
      designMode: true,
      orderId: true,
      orderQuantity: true,
    },
  },
  items: {
    include: {
      ingredient: {
        select: {
          id: true,
          name: true,
          type: true,
          unitDisplayLabel: true,
          purchaseUnit: true,
          properties: true,
          brand: true,
          productModel: true,
          // 发布门槛要判断「这条食材有没有成本」（2026-11-07）。
          // 不选这两列，成本判断会永远拿到 null 而静默跳过。
          currentPricePerPurchaseUnit: true,
          purchaseToBaseRatio: true,
        },
      },
      nutritionFood: {
        include: {
          mappings: {
            include: {
              ingredient: {
                select: {
                  id: true,
                  name: true,
                  type: true,
                  unitDisplayLabel: true,
                  purchaseUnit: true,
                  properties: true,
                  brand: true,
                  productModel: true,
                  currentPricePerPurchaseUnit: true,
                  purchaseToBaseRatio: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  },
};

/** 产品展示保存只回传这些字段，避免把整份草稿（含原料明细）再塞回响应。 */
const DRAFT_PRESENTATION_SELECT = {
  id: true,
  contentRevision: true,
  coverImageUrl: true,
  coverTitle: true,
  description: true,
  sellingPoint: true,
  designRationale: true,
  detailImages: true,
  videoUrl: true,
} satisfies Prisma.DesignRecipeSelect;

/** 系列分阶段发布：只需要阶段仓库所需的最小字段。 */
const SERIES_RELEASE_RECIPE_SELECT = {
  id: true,
  recipeId: true,
  version: true,
  status: true,
  description: true,
  seriesLifeStage: true,
  applicableLifeStages: true,
  createdAt: true,
  updatedAt: true,
  // 发布时自动打标（低脂 / 单一动物蛋白）需要基准配方的营养与原料
  nutritionDetailedData: true,
  items: {
    select: {
      ingredient: { select: { name: true, type: true } },
    },
  },
} satisfies Prisma.RecipeSelect;

const SERIES_RELEASE_DESIGN_SELECT = {
  id: true,
  seriesLifeStage: true,
  status: true,
  publishedRecipeId: true,
  publishedAt: true,
  updatedAt: true,
} satisfies Prisma.DesignRecipeSelect;

type SeriesReleaseRecipeRecord = Prisma.RecipeGetPayload<{
  select: typeof SERIES_RELEASE_RECIPE_SELECT;
}>;

type SeriesReleaseDesignRecord = Prisma.DesignRecipeGetPayload<{
  select: typeof SERIES_RELEASE_DESIGN_SELECT;
}>;

/** 自动打标基准版本：和橱窗默认代表一致（成犬/高活动优先，幼犬最后）。 */
const SERIES_AUTO_TAG_STAGE_PRIORITY: Record<string, number> = {
  HIGH_ACTIVITY_ADULT: 0,
  ADULT: 0,
  LOW_ACTIVITY_ADULT_OR_SENIOR: 1,
  SENIOR: 1,
  REPRODUCTION: 2,
  PREGNANCY: 2,
  LACTATION: 2,
  PUPPY_14_WEEKS_PLUS: 3,
  PUPPY: 3,
  PUPPY_UNDER_14_WEEKS: 4,
};
type SeriesReleaseResult = {
  seriesId: string;
  name: string;
  businessStatus: string;
  /** 本次实际发布 / 更新的阶段代码（首次发布=当前全部 READY） */
  releasedStageCodes: string[];
  /** 本次从 DRAFT 变成 PUBLIC 的食谱行数 */
  publishedRecipeCount: number;
  /** 本次实际写入（含已公开行刷新展示资料）的食谱行数 */
  updatedRecipeCount: number;
  /** 本次随发布一起应用的草稿字段（空 = 只发了阶段版本） */
  appliedDraftFields: SeriesReleaseDraftField[];
  releasedAt: Date;
};

/** 整系列下架结果：只统计状态行数，不删除设计稿 / 历史版本。 */
type SeriesUnpublishResult = {
  seriesId: string;
  name: string;
  businessStatus: string;
  releaseState: SeriesReleaseState;
  /** 本次从 PUBLIC 变成 DRAFT 的食谱行数 */
  unpublishedRecipeCount: number;
  /** 下架后仍为 PUBLIC 的食谱行数（事务内应恒为 0） */
  remainingPublicRecipeCount: number;
  unpublishedAt: Date;
};

const DESIGN_RECIPE_ITEM_CLIENT_INGREDIENT_SELECT = {
  id: true,
  name: true,
  type: true,
  unitDisplayLabel: true,
  purchaseUnit: true,
  properties: true,
  brand: true,
  productModel: true,
} satisfies Prisma.IngredientSelect;

const DESIGN_RECIPE_ITEM_CLIENT_SELECT = {
  id: true,
  designRecipeId: true,
  ingredientId: true,
  nutritionFoodId: true,
  weightG: true,
  includeInAssessment: true,
  ratioPercent: true,
  preparationMethod: true,
  nutrientTargetKey: true,
  nutrientTargetValue: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
  ingredient: {
    select: DESIGN_RECIPE_ITEM_CLIENT_INGREDIENT_SELECT,
  },
  nutritionFood: {
    select: {
      id: true,
      name: true,
      nameEn: true,
      displayNameZh: true,
      preparationState: true,
      category: true,
      dataSource: true,
      status: true,
      mappings: {
        select: {
          id: true,
          nutritionFoodId: true,
          ingredientId: true,
          yieldRate: true,
          isPrimary: true,
          notes: true,
          ingredient: {
            select: DESIGN_RECIPE_ITEM_CLIENT_INGREDIENT_SELECT,
          },
        },
      },
    },
  },
} satisfies Prisma.DesignRecipeItemSelect;

const DESIGN_RECIPE_LIST_SELECT = {
  id: true,
  name: true,
  version: true,
  status: true,
  fediafDogScenario: true,
  nutritionStandard: true,
  energyDensityKcalPerKg: true,
  totalWeightG: true,
  complianceStatus: true,
  assessmentSummary: true,
  missingDataReport: true,
  targetHealthTags: true,
  applicableLifeStages: true,
  notes: true,
  coverImageUrl: true,
  coverTitle: true,
  description: true,
  sellingPoint: true,
  detailImages: true,
  videoUrl: true,
  createdBy: true,
  publishedAt: true,
  publishedRecipeId: true,
  publishedRecipeVersion: true,
  revisionOfDesignRecipeId: true,
  revisionBaseRecipeId: true,
  customerDogId: true,
  isCompliant: true,
  reviewStatus: true,
  reviewNote: true,
  createdAt: true,
  updatedAt: true,
  items: {
    select: {
      id: true,
      ingredientId: true,
      nutritionFoodId: true,
      weightG: true,
      includeInAssessment: true,
      ratioPercent: true,
      preparationMethod: true,
      nutrientTargetKey: true,
      nutrientTargetValue: true,
      supplementTargets: true,
      sortOrder: true,
    },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  },
};

const DESIGN_RECIPE_SERIES_LIST_SELECT = {
  id: true,
  name: true,
  version: true,
  status: true,
  fediafDogScenario: true,
  nutritionStandard: true,
  targetHealthTags: true,
  applicableLifeStages: true,
  notes: true,
  createdBy: true,
  publishedAt: true,
  publishedRecipeId: true,
  publishedRecipeVersion: true,
  revisionOfDesignRecipeId: true,
  revisionBaseRecipeId: true,
  customerDogId: true,
  isCompliant: true,
  reviewStatus: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: { items: true },
  },
  // 修订对比需要 item 标量字段；列表不需要食材/营养档案嵌套，故只取标量
  items: {
    select: {
      id: true,
      ingredientId: true,
      nutritionFoodId: true,
      weightG: true,
      includeInAssessment: true,
      preparationMethod: true,
      nutrientTargetKey: true,
      nutrientTargetValue: true,
      supplementTargets: true,
      sortOrder: true,
    },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  },
  seriesId: true,
  seriesLifeStage: true,
};

const RECIPE_SERIES_WORKBENCH_RECIPE_SELECT = {
  recipeId: true,
  seriesLifeStage: true,
  status: true,
  referenceDogId: true,
  updatedAt: true,
};

const RECIPE_DESIGNER_PUBLISHED_SOURCE = 'Setar';
const RECIPE_DESIGNER_BACKFILL_USER_ID = 'recipe-designer-backfill';
const RECIPE_SERIES_BACKFILL_USER_ID = 'recipe-series-backfill';
const INTERNAL_RECIPE_DESIGNER_CREATOR_IDS = [
  RECIPE_DESIGNER_BACKFILL_USER_ID,
  RECIPE_SERIES_BACKFILL_USER_ID,
];
const PUBLISHED_RECIPE_BATCH_LABOR_HOURS = 2;
const DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS = 3;
const DESIGN_RECIPE_ITEM_ORDER_MAX_ATTEMPTS = 3;

/** 读标准原料 `properties.cfct_class`；非对象/空白一律 null。 */
function readCfctClass(properties: unknown): string | null {
  if (
    typeof properties !== 'object' ||
    properties === null ||
    Array.isArray(properties)
  ) {
    return null;
  }
  const value = (properties as Record<string, unknown>).cfct_class;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const COPYABLE_RECIPE_STATUS_PRIORITY: Record<string, number> = {
  [RecipeStatus.PRIVATE_CUSTOM]: 3,
  [RecipeStatus.DRAFT]: 2,
  [RecipeStatus.PUBLIC]: 1,
};

const DUPLICATE_SERIES_STAGE_NAME_LABELS: Record<
  RecipeSeriesLifeStage,
  string
> = {
  PUPPY_UNDER_14_WEEKS: '小于14周龄幼犬',
  PUPPY_14_WEEKS_PLUS: '大于等于14周龄幼犬',
  HIGH_ACTIVITY_ADULT: '普通成年犬（110ME）',
  LOW_ACTIVITY_ADULT_OR_SENIOR: '低能量需求成年犬（95ME）',
  REPRODUCTION: '繁殖期母犬',
};

const FEDIAF_DOG_SCENARIO_LABELS: Record<FediafDogScenarioCode, string> = {
  EARLY_GROWTH_REPRODUCTION: '小于14周龄幼犬 / 繁殖期母犬',
  REPRODUCTION: '繁殖期母犬',
  LATE_GROWTH: '大于等于14周龄幼犬',
  ADULT_MER_110: '普通成年犬（110ME）',
  ADULT_MER_95: '低能量需求成年犬（95ME）',
};

const PUBLISHED_RECIPE_LIFE_STAGES_BY_SCENARIO: Record<
  FediafDogScenarioCode,
  string[]
> = {
  EARLY_GROWTH_REPRODUCTION: [RecipeLifeStage.PUPPY_UNDER_14_WEEKS],
  REPRODUCTION: [RecipeLifeStage.REPRODUCTION],
  LATE_GROWTH: [RecipeLifeStage.PUPPY_14_WEEKS_PLUS],
  ADULT_MER_95: [RecipeLifeStage.LOW_ACTIVITY_ADULT_OR_SENIOR],
  ADULT_MER_110: [RecipeLifeStage.HIGH_ACTIVITY_ADULT],
};

const LEGACY_RECIPE_LIFE_STAGE_MAPPINGS: Record<string, string[]> = {
  PUPPY: [
    RecipeLifeStage.PUPPY_UNDER_14_WEEKS,
    RecipeLifeStage.PUPPY_14_WEEKS_PLUS,
  ],
  ADULT: [
    RecipeLifeStage.LOW_ACTIVITY_ADULT_OR_SENIOR,
    RecipeLifeStage.HIGH_ACTIVITY_ADULT,
  ],
  SENIOR: [RecipeLifeStage.LOW_ACTIVITY_ADULT_OR_SENIOR],
  PREGNANCY: [RecipeLifeStage.REPRODUCTION],
  LACTATION: [RecipeLifeStage.REPRODUCTION],
};

type DesignRecipeWithItems = {
  id: string;
  name: string;
  version: number;
  contentRevision: number;
  status: string;
  fediafDogScenario: FediafDogScenarioCode;
  nutritionStandard?: string | null;
  energyDensityKcalPerKg: number | null;
  totalWeightG: number;
  targetHealthTags: string[];
  applicableLifeStages: string[];
  notes: string | null;
  /** 产品展示：封面图（发布 / 加入待提交前必填） */
  coverImageUrl?: string | null;
  /** 产品展示：封面标题（最多 20 个字符） */
  coverTitle?: string | null;
  /** 产品展示：详情描述 */
  description?: string | null;
  /** 产品展示：一句话卖点（最多 200 个字符） */
  sellingPoint?: string | null;
  /** 面向顾客的「设计思路」（订单绑定设计专用；产品线不使用）· 2026-11-29 */
  designRationale?: string | null;
  /** 产品展示：详情图 URL 数组 */
  detailImages?: Prisma.JsonValue | null;
  /** 产品展示：视频 URL */
  videoUrl?: string | null;
  /** 结构化制作步骤（JSON 数组）；历史草稿可能为 null */
  productionStepsJson?: unknown;
  /** 最近一次持久化的营养报告（发布口径 report 对象）；未生成过为 null */
  nutritionReportJson?: unknown;
  /** 生成报告时的 contentRevision；与当前值不同即表示报告过期 */
  nutritionReportRevision?: number | null;
  nutritionReportGeneratedAt?: Date | null;
  ingredientsRevision?: number;
  wrapupIngredientsRevision?: number | null;
  /** 写评估结果时的 contentRevision；与当前值不同即表示评估过期 */
  assessmentContentRevision?: number | null;
  createdBy: string;
  publishedAt: Date | null;
  publishedRecipeId: string | null;
  publishedRecipeVersion: number | null;
  revisionOfDesignRecipeId: string | null;
  revisionBaseRecipeId: string | null;
  customerDogId?: string | null;
  seriesId?: string | null;
  seriesLifeStage?: string | null;
  series?: {
    id: string;
    name: string;
    referenceDogId?: string | null;
    designMode?: string | null;
    /** 订单设计上下文（产品线设计为 null） */
    orderId?: string | null;
    orderQuantity?: number | null;
  } | null;
  isCompliant: boolean;
  reviewStatus: string;
  reviewNote: string | null;
  calculatedNutrition: unknown;
  complianceStatus: unknown;
  assessmentSummary: unknown;
  missingDataReport: unknown;
  complianceScore?: number | null;
  createdAt?: Date;
  updatedAt?: Date;
  items: DesignRecipeItemWithFood[];
};

/** 草稿营养报告的读写响应（POST 生成 / GET 读取共用同一契约）。 */
type DraftNutritionReportSnapshot = {
  draftId: string;
  /** ISO 时间；从未生成过为 null */
  generatedAt: string | null;
  /** 报告对应的内容版本；从未生成过为 null */
  revision: number | null;
  /** 已保存报告是否落后于当前 contentRevision */
  stale: boolean;
  /** 发布口径的 report 对象；从未生成过为 null */
  report: unknown;
};

/** PATCH 产品展示后的响应：只含展示字段 + 新的内容版本。 */
type DraftPresentationSnapshot = {
  draftId: string;
  contentRevision: number;
  coverImageUrl: string | null;
  coverTitle: string | null;
  description: string | null;
  sellingPoint: string | null;
  designRationale: string | null;
  detailImages: Prisma.JsonValue | null;
  videoUrl: string | null;
};

type DesignRecipeItemWithFood = {
  id: string;
  ingredientId: string | null;
  nutritionFoodId: string;
  weightG: number;
  includeInAssessment: boolean;
  ratioPercent: number | null;
  preparationMethod: string | null;
  nutrientTargetKey: string | null;
  nutrientTargetValue: number | null;
  supplementTargets?: unknown;
  supplementAlternatives?: unknown;
  sortOrder: number;
  ingredient?: {
    id: string;
    name: string;
    type: IngredientType;
    unitDisplayLabel?: string | null;
    purchaseUnit?: string | null;
    properties?: unknown;
    brand?: string | null;
    productModel?: string | null;
  } | null;
  nutritionFood: {
    id: string;
    name: string;
    displayNameZh?: string | null;
    preparationState?: string | null;
    category?: NutritionFoodCategory | string | null;
    nutritionData: unknown;
    mappings?: Array<{
      ingredientId: string;
      isPrimary: boolean;
      ingredient?: {
        id: string;
        name: string;
        type: IngredientType;
        unitDisplayLabel?: string | null;
        purchaseUnit?: string | null;
        properties?: unknown;
        brand?: string | null;
        productModel?: string | null;
      } | null;
    }>;
  };
};

type DesignRecipeItemIngredient = NonNullable<
  DesignRecipeItemWithFood['ingredient']
>;

type PublishedSupplementNutrientTarget = {
  nutrientTargetKey: string;
  nutrientTargetValue: number;
  fieldPath?: string;
  label?: string;
  unit?: string;
};

type DesignSupplementTarget = {
  nutrientTargetKey: string;
  fieldPath: string;
  label: string;
  unit: string;
  targetValue?: number | null;
  expressionBasis?: string | null;
};

type RemovableSupplementWarning = {
  itemId: string;
  itemName: string;
  targetLabels: string[];
  message: string;
};

/**
 * 配方里命中了这只狗的过敏原（2026-10-04 第一期）。
 *
 * 改造前营养评估**完全不读过敏** —— 一份含鸡肉的配方可以被判"完全合格"。
 * 现在评估会带上这一项，但它只是**提示**，不拦保存：
 * 过敏信息可能过期，营养师可能有正当理由（顾客已确认可以吃），
 * 所以给确认入口而不是硬拦 —— 这与"系统自动推荐时一律拒绝"是两回事。
 */
type DraftAllergenWarning = {
  itemId: string;
  itemName: string;
  /** 命中的过敏原标准名（走词表）、顾客原文或忌口词 */
  allergen: string;
  /** CONFIRMED = 确诊，WARNING = 可疑/待排查/本单忌口 */
  level: 'CONFIRMED' | 'WARNING';
  /**
   * ALLERGY = 医学过敏；AVOID = 本单忌口/不吃（备注、忌口列表、医嘱）。
   * 两者处理方式不同：过敏是医学约束，忌口是顾客要求。
   */
  kind?: 'ALLERGY' | 'AVOID';
  message: string;
};

type PublishedRecipePresentationMedia = {
  coverImageUrl: string | null;
  coverTitle: string | null;
  detailImages: Prisma.JsonValue | null;
  videoUrl: string | null;
};

type PublishedRecipeVersionInheritance = PublishedRecipePresentationMedia & {
  id: string;
  viewCount: number;
  favoriteCount: number;
  diyGenCount: number;
  likeCount: number;
  salesCount: number;
};

type RevisionChangeState = 'NOT_REVISION' | 'UNCHANGED' | 'CHANGED';

type DesignRecipeWorkbenchCard = DesignRecipeWithItems & {
  revisionChangeState: RevisionChangeState;
  versionHistory?: DesignRecipeWorkbenchCard[];
};

type DesignRecipeWorkbenchCardSummary = Omit<
  DesignRecipeWorkbenchCard,
  | 'items'
  | 'calculatedNutrition'
  | 'complianceStatus'
  | 'assessmentSummary'
  | 'missingDataReport'
  | 'versionHistory'
> & {
  versionHistory?: DesignRecipeWorkbenchCardSummary[];
};

type ClientDesignRecipeAssessmentResult = Omit<
  DesignRecipeAssessmentResult,
  'entries'
> & {
  removableSupplementWarnings: RemovableSupplementWarning[];
  /** 配方命中的过敏原（2026-10-04 第一期）。空数组 = 没命中。 */
  allergenWarnings: DraftAllergenWarning[];
};

type RecipeSeriesWorkbenchRecord = {
  id: string;
  name: string;
  status: string;
  businessStatus?: RecipeSeriesBusinessStatus | string | null;
  createdBy?: string | null;
  customerDogId?: string | null;
  referenceDogId?: string | null;
  /** 设计上下文（2026-10-22）：订单绑定系列不进入产品线列表 */
  designMode?: string | null;
  orderId?: string | null;
  orderQuantity?: number | null;
  deletedAt?: Date | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  /** 草稿更新时间：有值 = 有未发布的改动（2026-11-08） */
  releaseDraftUpdatedAt?: Date | string | null;
  releaseDraft?: unknown;
  coverImageUrl?: string | null;
  coverTitle?: string | null;
  sellingPoint?: string | null;
  targetHealthTags?: unknown;
  taxonomyLinks?: Array<{
    kindId: string;
    nodeId: string;
    node?: {
      id: string;
      name: string;
      kind?: { code: string; name: string } | null;
    } | null;
  }>;
  designs: Array<{
    id: string;
    seriesId?: string | null;
    seriesLifeStage?: string | null;
    status: string;
    reviewStatus: string;
    publishedRecipeId?: string | null;
    publishedAt?: Date | null;
    updatedAt?: Date | string | null;
    name?: string;
    createdBy?: string;
    fediafDogScenario?: FediafDogScenarioCode;
    energyDensityKcalPerKg?: number | null;
    totalWeightG?: number;
    customerDogId?: string | null;
    isCompliant?: boolean;
    complianceStatus?: unknown;
    assessmentSummary?: unknown;
    missingDataReport?: unknown;
    items?: unknown[];
    _count?: { items: number };
  }>;
  recipes: Array<{
    id?: string;
    recipeId: string;
    name?: string;
    seriesLifeStage?: string | null;
    status: string;
    version?: number;
    energyDensityKcalPerKg?: number | null;
    applicableLifeStages?: unknown;
    targetHealthTags?: unknown;
    description?: string | null;
    nutritionStandard?: string | null;
    nutritionDetailedData?: unknown;
    customerDogId?: string | null;
    referenceDogId?: string | null;
    updatedAt?: Date | string | null;
    items?: RecipeSeriesCopyableRecipeItem[];
  }>;
};

type RecipeSeriesCopyableRecipeItem = {
  id?: string;
  ingredientId: string;
  nutritionFoodId?: string | null;
  exampleWeight?: number | null;
  ratioPercent?: number | null;
  preparationMethod?: string | null;
  nutrientTargetKey?: string | null;
  nutrientTargetValue?: number | null;
  supplementTargets?: unknown;
  supplementAlternatives?: Array<{ alternativeIngredientId: string }> | null;
  sortOrder?: number | null;
};

type RecipeSeriesCopyableRecipe =
  RecipeSeriesWorkbenchRecord['recipes'][number] & {
    seriesLifeStage: RecipeSeriesLifeStage;
    items: RecipeSeriesCopyableRecipeItem[];
  };

type CopyableSeriesStageSource =
  | {
      kind: 'design';
      lifeStage: RecipeSeriesLifeStage;
      design: DesignRecipeWithItems;
    }
  | {
      kind: 'recipe';
      lifeStage: RecipeSeriesLifeStage;
      recipe: RecipeSeriesCopyableRecipe;
    };

type RecipeSeriesStageRecipeStatusCategory =
  | 'NOT_DESIGNED'
  | 'DRAFT'
  | 'PUBLIC'
  | 'PRIVATE_CUSTOM';

type IngredientOptionRecord = {
  id: string;
  name: string;
  type: IngredientType;
  procurementEnabled: boolean;
  unitDisplayLabel?: string | null;
  purchaseUnit: string;
  properties?: unknown;
  brand: string | null;
  productModel: string | null;
  nutritionFoodMappings: Array<{
    id: string;
    nutritionFoodId: string;
    yieldRate: number;
    isPrimary: boolean;
    notes: string | null;
    nutritionFood: {
      id: string;
      name: string;
      nameEn: string | null;
      displayNameZh: string | null;
      category: NutritionFoodCategory;
      dataSource: string;
      status: NutritionFoodStatus;
      preparationState?: string | null;
      preparationStateLabel?: string | null;
      nutritionData?: unknown;
    };
  }>;
};

type IngredientNutrientMatch = {
  nutrientKey: string;
  label: string;
  amount: number;
  unit: string;
  basis: AssessmentExpressionBasis | string;
  basisLabel: string;
  displayText: string;
  score: number;
};

type IngredientNutrientSearchTarget = {
  nutrientKey: string;
  label: string;
  fieldPaths: readonly string[];
  unit: string;
  expressionBasis: AssessmentExpressionBasis;
};

type ManualSupplementNutrientEntry = {
  fieldPath: string;
  fieldKey: string;
  tabKey: 'macros' | 'minerals' | 'vitamins' | 'fattyAcids' | 'aminoAcids';
  label: string;
  unit: string;
  value: number;
};

type EditableDesignRecipeRecord = {
  id: string;
  createdBy: string;
  status: string;
  publishedRecipeId: string | null;
  publishedAt: Date | null;
};

export type RecipeDesignerAccessInput =
  | string
  | {
      userId: string;
      customerId?: string | null;
      role?: string | null;
    };

interface RecipeDesignerAccessContext {
  userId: string;
  customerId?: string | null;
  role: string;
}

function normalizeRecipeDesignerAccessContext(
  input: RecipeDesignerAccessInput,
): RecipeDesignerAccessContext {
  if (typeof input === 'string') {
    return { userId: input, role: UserRole.STAFF };
  }
  return {
    userId: input.userId,
    customerId: input.customerId ?? null,
    role: String(input.role || UserRole.CUSTOMER).toUpperCase(),
  };
}

function isInternalRecipeDesignerRole(
  context: RecipeDesignerAccessContext,
): boolean {
  return context.role === UserRole.STAFF || context.role === UserRole.ADMIN;
}

function getRecipeDesignerCustomerOwnerId(
  context: RecipeDesignerAccessContext,
): string {
  return context.customerId || context.userId;
}

const MAX_SEARCH_EXPANSION_TERMS = 8;
const RECIPE_PRESENTATION_MEDIA_SELECT = {
  coverImageUrl: true,
  coverTitle: true,
  detailImages: true,
  videoUrl: true,
} as const;
const RECIPE_VERSION_INHERITANCE_SELECT = {
  id: true,
  viewCount: true,
  favoriteCount: true,
  diyGenCount: true,
  likeCount: true,
  salesCount: true,
  ...RECIPE_PRESENTATION_MEDIA_SELECT,
} as const;
const NEGATED_SALT_SEARCH_PHRASES = [
  '不加盐',
  '无盐',
  '未加盐',
  'without salt',
  'no salt',
  'unsalted',
] as const;

type IngredientSearchTextField = 'name' | 'brand' | 'productModel';
type NutritionFoodSearchTextField = 'name' | 'nameEn' | 'displayNameZh';

function normalizeSearchText(value: unknown) {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

function isSaltSearchTerm(term: string) {
  const normalizedTerm = normalizeSearchText(term);
  return normalizedTerm.includes('盐') || normalizedTerm.includes('salt');
}

function hasNegatedSaltPhrase(value: unknown, term: string) {
  if (!isSaltSearchTerm(term)) {
    return false;
  }

  const normalizedText = normalizeSearchText(value);
  return NEGATED_SALT_SEARCH_PHRASES.some((phrase) =>
    normalizedText.includes(phrase),
  );
}

function textMatchesSearchTerm(value: unknown, term: string) {
  const normalizedText = normalizeSearchText(value);
  const normalizedTerm = normalizeSearchText(term);

  return (
    normalizedTerm.length > 0 &&
    normalizedText.includes(normalizedTerm) &&
    !hasNegatedSaltPhrase(value, term)
  );
}

function buildNegatedSaltFieldConditions(field: string, term: string) {
  if (!isSaltSearchTerm(term)) {
    return [];
  }

  return NEGATED_SALT_SEARCH_PHRASES.map((phrase) => ({
    [field]: { contains: phrase, mode: 'insensitive' as const },
  }));
}

function buildTextSearchCondition(field: string, term: string) {
  const containsCondition = {
    [field]: { contains: term, mode: 'insensitive' as const },
  };
  const negatedSaltConditions = buildNegatedSaltFieldConditions(field, term);

  if (negatedSaltConditions.length === 0) {
    return containsCondition;
  }

  return {
    AND: [
      containsCondition,
      {
        NOT: negatedSaltConditions,
      },
    ],
  };
}

function buildIngredientTextSearchCondition(
  field: IngredientSearchTextField,
  term: string,
) {
  return buildTextSearchCondition(field, term);
}

function buildNutritionFoodSearchCondition(
  field: NutritionFoodSearchTextField,
  term: string,
) {
  return {
    nutritionFoodMappings: {
      some: {
        nutritionFood: buildTextSearchCondition(field, term),
      },
    },
  };
}

function buildIngredientSearchConditions(searchTerms: string[]) {
  return searchTerms.flatMap((term) => [
    buildIngredientTextSearchCondition('name', term),
    buildIngredientTextSearchCondition('brand', term),
    buildIngredientTextSearchCondition('productModel', term),
    buildNutritionFoodSearchCondition('name', term),
    buildNutritionFoodSearchCondition('nameEn', term),
    buildNutritionFoodSearchCondition('displayNameZh', term),
  ]);
}

function scoreTextSearchMatch(value: unknown, term: string, baseScore: number) {
  if (!textMatchesSearchTerm(value, term)) {
    return 0;
  }

  const normalizedText = normalizeSearchText(value);
  const normalizedTerm = normalizeSearchText(term);
  if (normalizedText === normalizedTerm) {
    return baseScore + 30;
  }
  if (normalizedText.startsWith(normalizedTerm)) {
    return baseScore + 20;
  }

  return baseScore;
}

function scoreNutritionProfileSearchMatch(
  mapping: IngredientOptionRecord['nutritionFoodMappings'][number],
  term: string,
) {
  return Math.max(
    scoreTextSearchMatch(mapping.nutritionFood.displayNameZh, term, 120),
    scoreTextSearchMatch(mapping.nutritionFood.name, term, 100),
    scoreTextSearchMatch(mapping.nutritionFood.nameEn, term, 100),
  );
}

function scoreIngredientSearchMatch(
  ingredient: IngredientOptionRecord,
  searchTerms: string[],
) {
  return searchTerms.reduce((bestScore, term, index) => {
    const originalQueryBoost = index === 0 ? 10 : 0;
    const termScore = Math.max(
      scoreTextSearchMatch(ingredient.name, term, 300 + originalQueryBoost),
      scoreTextSearchMatch(ingredient.brand, term, 220 + originalQueryBoost),
      scoreTextSearchMatch(
        ingredient.productModel,
        term,
        220 + originalQueryBoost,
      ),
      ...ingredient.nutritionFoodMappings.map((mapping) =>
        scoreNutritionProfileSearchMatch(mapping, term),
      ),
    );

    return Math.max(bestScore, termScore);
  }, 0);
}

function compareIngredientSearchResults(
  left: { ingredient: IngredientOptionRecord; score: number },
  right: { ingredient: IngredientOptionRecord; score: number },
) {
  if (left.score !== right.score) {
    return right.score - left.score;
  }

  const nameLengthDifference =
    left.ingredient.name.length - right.ingredient.name.length;
  if (nameLengthDifference !== 0) {
    return nameLengthDifference;
  }

  return left.ingredient.name.localeCompare(right.ingredient.name);
}

function compareIngredientOptionsByNutrientMatch(
  left: { name: string; nutrientMatch?: IngredientNutrientMatch },
  right: { name: string; nutrientMatch?: IngredientNutrientMatch },
) {
  const leftScore = left.nutrientMatch?.score ?? -1;
  const rightScore = right.nutrientMatch?.score ?? -1;
  if (leftScore !== rightScore) {
    return rightScore - leftScore;
  }

  return left.name.localeCompare(right.name);
}

function getCompatibleSourceUnit(
  fieldPaths: readonly string[],
  targetUnit: string,
): string | null {
  const fieldUnits = fieldPaths.map((fieldPath) => {
    return findNutritionField(fieldPath)?.unit ?? null;
  });
  const firstUnit = fieldUnits[0];

  if (!firstUnit || !fieldUnits.every((fieldUnit) => fieldUnit === firstUnit)) {
    return null;
  }

  return canConvertUnit(firstUnit, targetUnit) ? firstUnit : null;
}

function canConvertUnit(fromUnit: string, toUnit: string): boolean {
  return (
    normalizeUnit(fromUnit) === normalizeUnit(toUnit) ||
    convertMassUnit(1, fromUnit, toUnit) !== null
  );
}

function convertUnitValue(
  value: number,
  fromUnit: string,
  toUnit: string,
): number | null {
  if (normalizeUnit(fromUnit) === normalizeUnit(toUnit)) {
    return finiteOrNull(value);
  }

  return convertMassUnit(value, fromUnit, toUnit);
}

function normalizeUnit(unit: string | null | undefined): string {
  const normalized = (unit ?? '').trim().toLowerCase();
  if (normalized === 'μg' || normalized === 'ug' || normalized === 'mcg') {
    return 'ug';
  }
  return normalized;
}

function massUnitFactor(unit: string): number | null {
  switch (normalizeUnit(unit)) {
    case 'g':
      return 1;
    case 'mg':
      return 1 / 1000;
    case 'ug':
      return 1 / 1_000_000;
    default:
      return null;
  }
}

function convertMassUnit(
  value: number,
  fromUnit: string,
  toUnit: string,
): number | null {
  const fromFactor = massUnitFactor(fromUnit);
  const toFactor = massUnitFactor(toUnit);

  if (fromFactor === null || toFactor === null) {
    return null;
  }

  return finiteOrNull((value * fromFactor) / toFactor);
}

function finiteOrNull(value: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatNutrientMatchAmount(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace(/0+$/, '').replace(/\.$/, '');
}

function normalizeRequiredText(value: unknown, fieldLabel: string): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    throw new BadRequestException(`${fieldLabel}不能为空`);
  }
  return normalized;
}

function normalizeOptionalText(value: unknown): string | null {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || null;
}

function normalizeOptionalPositiveNumber(
  value: unknown,
  fieldLabel: string,
): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const normalized =
    typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(normalized) || normalized <= 0) {
    throw new BadRequestException(`${fieldLabel}必须为大于0的数字`);
  }
  return normalized;
}

function normalizeSupplementUsageUnit(value: unknown): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || 'g';
}

function readSupplementDisplayUnit(properties: unknown): string | null {
  if (
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  ) {
    return null;
  }
  return normalizeOptionalText(
    (properties as Record<string, unknown>).display_unit,
  );
}

function resolveRecipeDesignerIngredientUnit(
  ingredient: Pick<
    IngredientOptionRecord,
    'type' | 'unitDisplayLabel' | 'purchaseUnit' | 'properties'
  >,
): string {
  if (ingredient.type !== IngredientType.SUPPLEMENT) {
    return ingredient.purchaseUnit;
  }

  return (
    normalizeOptionalText(ingredient.unitDisplayLabel) ??
    readSupplementDisplayUnit(ingredient.properties) ??
    ingredient.purchaseUnit
  );
}

function getSupplementBaseUnit(usageUnit: string): BaseUnit {
  if (usageUnit === 'ml') return BaseUnit.ML;
  if (usageUnit === 'g') return BaseUnit.G;
  return BaseUnit.PCS;
}

function getSupplementEdiblePortionLabel(
  basisType: string,
  usageUnit: string,
): string {
  const labels: Record<string, string> = {
    PER_1_G: '每克补剂',
    PER_100_G: '每100克补剂',
    PER_1_ML: '每毫升补剂',
    PER_100_ML: '每100毫升补剂',
    PER_SERVING: `每${usageUnit}补剂`,
  };
  return labels[basisType] ?? '补剂';
}

function requiresSupplementServingWeight(
  usageUnit: string,
  basisType: string,
): boolean {
  return !['g', 'ml'].includes(usageUnit) && basisType !== 'PER_SERVING';
}

function normalizeManualSupplementNutrients(
  nutrients: Record<string, number | string | null | undefined> | undefined,
): ManualSupplementNutrientEntry[] {
  const supportedFieldPaths = new Set<string>(
    listSupplementTargetFields().map((field) => field.fieldPath),
  );
  const entries: ManualSupplementNutrientEntry[] = [];

  for (const [fieldPath, rawValue] of Object.entries(nutrients ?? {})) {
    if (rawValue === null || rawValue === undefined || rawValue === '') {
      continue;
    }

    const field = supportedFieldPaths.has(fieldPath)
      ? findNutritionField(fieldPath)
      : undefined;
    if (!field) {
      throw new BadRequestException(`不支持的营养字段：${fieldPath}`);
    }

    const value =
      typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim());
    if (!Number.isFinite(value) || value < 0) {
      throw new BadRequestException(`${field.label}必须为非负数字`);
    }
    if (value === 0) {
      continue;
    }

    entries.push({
      fieldPath: field.fieldPath,
      fieldKey: field.fieldKey,
      tabKey: field.tabKey,
      label: field.label,
      unit: field.unit,
      value,
    });
  }

  if (entries.length === 0) {
    throw new BadRequestException('请至少填写一个有效营养成分');
  }

  return entries;
}

function buildManualSupplementNutritionProfile(
  entries: ManualSupplementNutrientEntry[],
  basisType:
    | 'PER_1_G'
    | 'PER_100_G'
    | 'PER_1_ML'
    | 'PER_100_ML'
    | 'PER_SERVING',
  profileName: string,
  options: {
    usageUnit: string;
    servingWeightG: number | null;
    densityGPerMl: number | null;
  },
) {
  const profile = createEmptyNutritionProfile();
  profile.meta = {
    ...profile.meta,
    rawBasisType: basisType,
    sampleState: 'CONCENTRATE',
    isEdiblePortionBasis: true,
    densityGPerMl: options.densityGPerMl,
    servingWeightG: options.servingWeightG,
    amountUnitLabel: options.usageUnit,
    servingUnitLabel:
      basisType === 'PER_SERVING' ? options.usageUnit : undefined,
    sourceType: 'MANUAL',
    sourceKind: 'MANUAL',
    sourceCode: 'MANUAL',
    sourceTitle: profileName,
    sourceProvider: '小程序手工录入',
    confidenceLevel: 'LOW',
    versionNote: '小程序手工新增补剂档案',
    fieldSources: {},
    fieldDisplayUnits: {},
  } as any;

  // 2026-10-14 修正：此处原本无条件把 macros 的 9 项全部写成 0，已移除。
  //
  // 为什么必须去掉：补剂只按成分标签录入，标签上没有的项应当留空（null = 数据缺失）。
  // 写成 0 会被营养评估解读为"该补剂确定不含这一项" —— 因为补剂走
  // missingValueAsZeroForSupplements 分支，null 会被当作 0 计入合计。
  // 实测后果：一个只标了 DHA 的藻油档案，会被算成"不含蛋白质、碳水、水分"，
  // 凭空给整道食谱制造假的营养缺口。
  //
  // createEmptyNutritionProfile() 本就把各项初始化为 null，与老库（如 NOW 碳酸钙粉）
  // 的存档格式一致，沿用初始值即可。

  for (const entry of entries) {
    const tab = profile[entry.tabKey] as Record<string, number | null>;
    tab[entry.fieldKey] = entry.value;
    profile.meta.fieldDisplayUnits![entry.fieldPath] = entry.unit;
    profile.meta.fieldSources![entry.fieldPath] = {
      sourceRole: 'PROFILE_PRIMARY',
      sourceKind: 'MANUAL',
      sourceCode: 'MANUAL',
      sourceTitle: profileName,
      sourceProvider: '小程序手工录入',
      originalValue: entry.value,
      originalUnit: entry.unit,
      canonicalValue: entry.value,
      canonicalUnit: entry.unit,
      basisType,
      compatibility: 'MANUAL',
      confidenceLevel: 'LOW',
      noteZh: '小程序手工录入补剂档案',
    };
  }

  return profile;
}

function buildManualSupplementActiveNutrients(
  entries: ManualSupplementNutrientEntry[],
) {
  return entries.reduce<Record<string, { value: number; unit: string }>>(
    (acc, entry) => {
      acc[entry.fieldKey] = { value: entry.value, unit: entry.unit };
      return acc;
    },
    {},
  );
}

@Injectable()
export class RecipeDesignerService {
  private readonly logger = new Logger(RecipeDesignerService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(FEDIAF_TARGET_PROVIDER)
    private readonly targetProvider: FediafTargetProvider,
    @Optional()
    private readonly searchGovernanceService?: SearchGovernanceService,
    /**
     * 过敏原词表（2026-10-04 第一期）。营养评估要靠它判断
     * 配方里的食材有没有命中这只狗的过敏原 —— 改造前评估完全不读过敏。
     *
     * 放在参数表**最后**并且 @Optional：既有测试里有
     * `new RecipeDesignerService(prisma, target, governance, ai, wizard)`
     * 这样的按位置调用，插在中间会让它们全部错位。
     */
    @Optional()
    private readonly allergenVocabulary?: AllergenVocabularyService,
    /**
     * 全局配置（2026-10-21）。
     *
     * 只为取一个值：**内部生产损耗系数**。此前这个文件读
     * `CustomRecipeConfig.productionLossRate`，现在统一读
     * `GlobalConfig.productionLossRate` —— 后台「全局配置 → 生产配置」可改。
     *
     * 只影响**新建**食谱；已有 `Recipe.productionLossRate` 与交付快照
     * 保持原值，不在发布/更新时回写。
     *
     * 同样放在参数表**最后**并 @Optional（与上面 `allergenVocabulary` 同样的理由：
     * 既有测试按位置调用构造函数，插在中间会让它们错位）。
     */
    @Optional()
    private readonly globalConfigService?: GlobalConfigService,
    /**
     * COS 服务（2026-10-22）。
     *
     * 只用于给设计洞察里的就诊/体检/定制单**附件**换短时签名 URL。
     * 同样放在参数表**最后**并 @Optional：既有测试（以及
     * `production-loss-rate.spec.ts`）按位置构造服务，插在中间会全部错位；
     * 本地未配置 COS 时保持原样返回，不影响任何既有字段。
     */
    @Optional()
    private readonly cosService?: TencentCosService,
    /**
     * 显式补剂目标解析（2026-10-22 · Task 3）。
     *
     * 补剂的目标营养素不再按「移除后是否出现缺口」反向推断：添加/修改时由
     * 营养师显式选择（或带出营养档案默认目标），发布/私密快照时只认这份
     * 显式定义，解析不到就直接 400 阻断。
     *
     * 同样放在参数表**最后**并 @Optional：既有测试按位置调用构造函数，
     * 插在中间会让它们错位；模块里已显式注册该 provider。
     */
    @Optional()
    private readonly supplementTargetService?: SupplementTargetService,
    /**
     * 原料预处理历史（2026-10-26）。
     *
     * 自动带出改为读「橱窗 + 当前有效交付定制」的历史原文；不再自动改写
     * 生/熟/干口径。同样放在参数表最后并 @Optional，避免既有按位置构造的测试错位。
     */
    @Optional()
    @Inject(IngredientPreparationHistoryService)
    private readonly ingredientPreparationHistoryService?: IngredientPreparationHistoryService,
    /** 旧封面回收站（2026-10-28）：保存 / 发布成功后引用安全地移入 7 天回收站 */
    @Optional()
    private readonly coverTrashService?: CoverTrashService,
    /** 老客复购差异轻量语义复核（2026-12-07）：放在参数表最后且 @Optional，兼容按位置构造的测试 */
    @Optional()
    private readonly agentProviderConfig?: AgentProviderConfigService,
  ) {}

  /**
   * 内部生产损耗系数（≥1 的系数，1.07 = 多买 7%）。
   *
   * 读 `GlobalConfig`；读不到 / 值不合法时回落到 **1.07**。
   *
   * 这里原先的落回值是 1.05（设计器发布路径的旧写死值）。2026-10-21
   * 统一到全局配置后，落回值也统一成 1.07 —— 与后台手工建食谱、
   * 小程序 DIY 展示的 7% 一致。这只影响“配置读不到”的异常情况，
   * 不改变任何已有食谱的数值。
   */
  private async resolveProductionLossRate(): Promise<number> {
    try {
      const config = await this.globalConfigService?.getGlobalConfig();
      const value = Number(config?.productionLossRate);
      if (
        Number.isFinite(value) &&
        value >= MIN_PRODUCTION_LOSS_RATE &&
        value <= MAX_PRODUCTION_LOSS_RATE
      ) {
        return value;
      }
      console.warn(
        '[RecipeDesigner] 全局配置里的生产损耗率不合法，按 1.07 处理：',
        config?.productionLossRate,
      );
    } catch (error) {
      console.warn(
        '[RecipeDesigner] 读取生产损耗率失败，按 1.07 处理：',
        error,
      );
    }
    return DEFAULT_PRODUCTION_LOSS_RATE;
  }

  private async listInternalRecipeDesignerUserIds() {
    const users = await this.prisma.user.findMany({
      where: { role: { in: [UserRole.STAFF, UserRole.ADMIN] } },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  private async listInternalRecipeDesignerCreatorIds() {
    return [
      ...new Set([
        ...(await this.listInternalRecipeDesignerUserIds()),
        ...INTERNAL_RECIPE_DESIGNER_CREATOR_IDS,
      ]),
    ];
  }

  private async buildSeriesVisibilityWhere(
    context: RecipeDesignerAccessContext,
  ) {
    const baseWhere = {
      status: RecipeSeriesStatus.ACTIVE,
      deletedAt: null,
    };

    if (!isInternalRecipeDesignerRole(context)) {
      return {
        ...baseWhere,
        createdBy: context.userId,
      };
    }

    const internalUserIds = await this.listInternalRecipeDesignerCreatorIds();
    return {
      ...baseWhere,
      createdBy: { in: internalUserIds },
    };
  }

  private async isSeriesAccessibleByContext(
    series: { id: string; createdBy?: string | null } | null,
    context: RecipeDesignerAccessContext,
  ) {
    if (!series) return false;
    if (!isInternalRecipeDesignerRole(context)) {
      return series.createdBy === context.userId;
    }

    const internalUserIds = await this.listInternalRecipeDesignerCreatorIds();
    return Boolean(
      series.createdBy && internalUserIds.includes(series.createdBy),
    );
  }

  private async isInternalRecipeDesignerCreatorId(creatorId?: string | null) {
    if (!creatorId) return false;
    if (INTERNAL_RECIPE_DESIGNER_CREATOR_IDS.includes(creatorId)) {
      return true;
    }

    const internalUserIds = await this.listInternalRecipeDesignerUserIds();
    return internalUserIds.includes(creatorId);
  }

  private async loadCustomerDogForRecipeDesigner(
    dogId: string | undefined,
    context: RecipeDesignerAccessContext,
  ) {
    if (isInternalRecipeDesignerRole(context)) {
      return null;
    }
    if (!dogId) {
      throw new BadRequestException('请选择狗狗后再创建食谱');
    }

    const dog = await this.prisma.dog.findFirst({
      where: {
        id: dogId,
        ownerId: getRecipeDesignerCustomerOwnerId(context),
      },
      select: {
        id: true,
        ownerId: true,
        name: true,
        breedId: true,
        birthday: true,
        lifeStageOverride: true,
        activityLevel: true,
        // 生命阶段判定需要体型：混血犬没有品种行，只能靠 sizeClassOverride
        sizeClassOverride: true,
      },
    });
    if (!dog) {
      throw new NotFoundException('未找到可用狗狗档案');
    }

    const breed = dog.breedId
      ? await this.prisma.dogBreed.findUnique({
          where: { id: dog.breedId },
          select: {
            adultAgeMonths: true,
            seniorAgeYears: true,
            // 品种自带的体型分类，是 sizeClassOverride 之外的体型来源
            sizeCategory: true,
          },
        })
      : null;
    return { ...dog, breed };
  }

  private async loadCustomerDogNameMapForSeries(
    series: RecipeSeriesWorkbenchRecord[],
    context: RecipeDesignerAccessContext,
  ) {
    const dogIds = [
      ...new Set(
        series
          .flatMap((record) => [
            record.customerDogId,
            ...record.designs.map((design) => design.customerDogId),
          ])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (dogIds.length === 0) {
      return new Map<string, string>();
    }

    const dogs = await this.prisma.dog.findMany({
      where: {
        id: { in: dogIds },
        ownerId: getRecipeDesignerCustomerOwnerId(context),
      },
      select: { id: true, name: true },
    });
    return new Map(dogs.map((dog) => [dog.id, dog.name]));
  }

  /** 内部工作台卡片展示用：批量加载系列「参考爱犬」名称（含已发布配方上的历史参考犬） */
  private async loadReferenceDogNameMapForSeries(
    series: RecipeSeriesWorkbenchRecord[],
  ) {
    const dogIds = [
      ...new Set(
        series
          .flatMap((record) => [
            record.referenceDogId,
            ...record.recipes.map((recipe) => recipe.referenceDogId),
          ])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (dogIds.length === 0) {
      return new Map<string, string>();
    }
    const dogs = await this.prisma.dog.findMany({
      where: { id: { in: dogIds } },
      select: { id: true, name: true },
    });
    return new Map((dogs ?? []).map((dog) => [dog.id, dog.name]));
  }

  /**
   * 系列关键词搜索条件：
   * 1. 系列名称；
   * 2. 参考爱犬 / 客户爱犬名称（含草稿与已发布配方上的客户犬、定制订单犬）；
   * 3. 历史匹配：订单记录与 DIY 记录中该犬用过的食谱所属系列；
   * 4. 各阶段草稿明细或已发布配方中用到的原料名称（标准原料名或营养食物名）。
   */
  private async buildSeriesKeywordWhere(
    search: string,
  ): Promise<Prisma.RecipeSeriesWhereInput> {
    const nameKeyword = { contains: search, mode: 'insensitive' as const };
    const matchedDogIds = await this.findDogIdsByName(search);
    const dogUsageRecipeClauses =
      matchedDogIds.length > 0
        ? await this.buildDogUsageRecipeClauses(matchedDogIds)
        : [];
    return {
      OR: [
        { name: nameKeyword },
        ...(matchedDogIds.length > 0
          ? [
              { referenceDogId: { in: matchedDogIds } },
              { customerDogId: { in: matchedDogIds } },
              { designs: { some: { customerDogId: { in: matchedDogIds } } } },
              { recipes: { some: { customerDogId: { in: matchedDogIds } } } },
              {
                recipes: {
                  some: { referenceDogId: { in: matchedDogIds } },
                },
              },
              {
                recipes: {
                  some: { customOrder: { dogId: { in: matchedDogIds } } },
                },
              },
            ]
          : []),
        ...dogUsageRecipeClauses,
        {
          designs: {
            some: {
              items: {
                some: {
                  OR: [
                    { ingredient: { name: nameKeyword } },
                    { nutritionFood: { name: nameKeyword } },
                  ],
                },
              },
            },
          },
        },
        {
          recipes: {
            some: {
              items: {
                some: {
                  OR: [
                    { ingredient: { name: nameKeyword } },
                    { nutritionFood: { name: nameKeyword } },
                  ],
                },
              },
            },
          },
        },
      ],
    };
  }

  /**
   * 历史匹配：该犬在订单明细（recipeSnapshot）与 DIY 记录中使用过的食谱，
   * 用于匹配这些食谱所属的设计系列（recipeId 即公开食谱 ID）。
   */
  private async buildDogUsageRecipeClauses(
    dogIds: string[],
  ): Promise<Prisma.RecipeSeriesWhereInput[]> {
    const [orderItems, diySheets] = await Promise.all([
      this.prisma.orderItem.findMany({
        where: { dogId: { in: dogIds } },
        select: { recipeSnapshot: true },
      }),
      this.prisma.dIYSheet.findMany({
        where: { dogId: { in: dogIds } },
        select: { recipeId: true },
      }),
    ]);
    const recipeIds = new Set<string>();
    for (const item of (orderItems ?? []) as Array<{
      recipeSnapshot?: { id?: string } | null;
    }>) {
      if (item?.recipeSnapshot?.id) {
        recipeIds.add(item.recipeSnapshot.id);
      }
    }
    for (const sheet of (diySheets ?? []) as Array<{
      recipeId?: string;
    }>) {
      if (sheet?.recipeId) {
        recipeIds.add(sheet.recipeId);
      }
    }
    return recipeIds.size > 0
      ? [{ recipes: { some: { recipeId: { in: [...recipeIds] } } } }]
      : [];
  }

  /** 按名称模糊查找爱犬 ID（大小写不敏感，用于系列关键词搜索） */
  private async findDogIdsByName(search: string): Promise<string[]> {
    const dogs = await this.prisma.dog.findMany({
      where: { name: { contains: search, mode: 'insensitive' } },
      select: { id: true },
    });
    return (dogs ?? []).map((dog) => dog.id);
  }

  private async expandIngredientSearchTerms(search?: string) {
    const trimmed = search?.trim();
    if (!trimmed) {
      return [];
    }

    let expanded: string[] = [];
    try {
      expanded =
        (await this.searchGovernanceService?.expandQuery(
          'INGREDIENT',
          trimmed,
        )) ?? [];
    } catch {
      this.logger.warn(
        'Ingredient search governance expansion failed; falling back to original query',
      );
    }
    const terms = [trimmed, ...expanded];
    const seen = new Set<string>();

    return terms
      .map((term) => term.trim())
      .filter((term) => {
        const normalized = term.toLocaleLowerCase();
        if (!normalized || seen.has(normalized)) {
          return false;
        }
        seen.add(normalized);
        return true;
      })
      .slice(0, MAX_SEARCH_EXPANSION_TERMS);
  }

  private async recordIngredientOptionSearch(
    search: string | undefined,
    resultCount: number,
  ) {
    const rawQuery = search?.trim();
    if (!rawQuery) {
      return;
    }

    try {
      await this.searchGovernanceService?.recordSearchEvent({
        domain: 'INGREDIENT',
        source: 'RECIPE_DESIGNER_INGREDIENT_OPTIONS',
        rawQuery,
        resultCount,
      });
    } catch {
      this.logger.warn('Ingredient option search logging failed');
    }
  }

  async listIngredientOptions(
    dto: ListRecipeDesignerIngredientOptionsDto = {},
  ) {
    const page = Math.max(1, Number(dto.page ?? 1));
    const pageSize = Math.min(50, Math.max(1, Number(dto.pageSize ?? 20)));
    // 补剂种类有限：指定 type=SUPPLEMENT 时不分页，一次返回全部
    const effectivePageSize =
      dto.type === IngredientType.SUPPLEMENT ? 1000 : pageSize;
    const skip = (page - 1) * effectivePageSize;
    const searchTerms = await this.expandIngredientSearchTerms(dto.search);
    const nutrientTarget =
      await this.resolveIngredientNutrientSearchTarget(dto);
    const verifiedMappingWhere = {
      nutritionFood: { status: NutritionFoodStatus.VERIFIED },
    };
    const searchFilter: Prisma.IngredientWhereInput | undefined =
      searchTerms.length
        ? {
            OR: buildIngredientSearchConditions(searchTerms),
          }
        : undefined;
    const categoryFilter: Prisma.IngredientWhereInput | undefined = dto.category
      ? {
          OR: [
            { properties: { path: ['cfct_class'], equals: dto.category } },
            { properties: { path: ['category_type'], equals: dto.category } },
          ],
        }
      : undefined;
    const where: Prisma.IngredientWhereInput = {
      type: dto.type ?? {
        in: [IngredientType.FOOD, IngredientType.SUPPLEMENT],
      },
      nutritionFoodMappings: { some: verifiedMappingWhere },
      ...(searchFilter ?? {}),
      ...(categoryFilter ? { AND: categoryFilter } : {}),
    };
    const select = this.buildIngredientOptionSelect(!!nutrientTarget);

    const { foodCategories, supplementCategories } =
      await this.aggregateIngredientOptionCategories();

    if (nutrientTarget) {
      const ingredients = await this.prisma.ingredient.findMany({
        where,
        orderBy: { name: 'asc' },
        select,
      });
      const options = ingredients.map((ingredient) =>
        this.toIngredientOption(
          ingredient as IngredientOptionRecord,
          nutrientTarget,
        ),
      );
      const supplementOptions = options
        .filter(
          (option) =>
            option.type === IngredientType.SUPPLEMENT && option.nutrientMatch,
        )
        .sort(compareIngredientOptionsByNutrientMatch);
      const foodOptions = options
        .filter(
          (option) =>
            option.type !== IngredientType.SUPPLEMENT && option.nutrientMatch,
        )
        .sort(compareIngredientOptionsByNutrientMatch);
      const pagedFoodOptions = foodOptions.slice(
        skip,
        skip + effectivePageSize,
      );
      const total = supplementOptions.length + foodOptions.length;
      await this.recordIngredientOptionSearch(dto.search, total);

      return {
        data:
          page === 1
            ? [...supplementOptions, ...pagedFoodOptions]
            : pagedFoodOptions,
        supplementData: supplementOptions,
        foodData: pagedFoodOptions,
        supplementTotal: supplementOptions.length,
        foodTotal: foodOptions.length,
        total,
        page,
        pageSize: effectivePageSize,
        hasMore: skip + effectivePageSize < foodOptions.length,
        foodCategories,
        supplementCategories,
      };
    }

    if (searchTerms.length > 0) {
      const ingredients = await this.prisma.ingredient.findMany({
        where,
        orderBy: { name: 'asc' },
        select,
      });
      const rankedIngredients = ingredients
        .map((ingredient) => ({
          ingredient: ingredient as IngredientOptionRecord,
          score: scoreIngredientSearchMatch(
            ingredient as IngredientOptionRecord,
            searchTerms,
          ),
        }))
        .filter((candidate) => candidate.score > 0)
        .sort(compareIngredientSearchResults);
      const pagedIngredients = rankedIngredients.slice(
        skip,
        skip + effectivePageSize,
      );
      await this.recordIngredientOptionSearch(
        dto.search,
        rankedIngredients.length,
      );

      return {
        data: pagedIngredients.map(({ ingredient }) =>
          this.toIngredientOption(ingredient),
        ),
        total: rankedIngredients.length,
        page,
        pageSize: effectivePageSize,
        hasMore: skip + effectivePageSize < rankedIngredients.length,
        foodCategories,
        supplementCategories,
      };
    }

    const [total, ingredients] = await Promise.all([
      this.prisma.ingredient.count({ where }),
      this.prisma.ingredient.findMany({
        where,
        skip,
        take: effectivePageSize,
        orderBy: { name: 'asc' },
        select,
      }),
    ]);
    await this.recordIngredientOptionSearch(dto.search, total);

    return {
      data: ingredients.map((ingredient) =>
        this.toIngredientOption(ingredient as IngredientOptionRecord),
      ),
      total,
      page,
      pageSize: effectivePageSize,
      hasMore: skip + effectivePageSize < total,
      foodCategories,
      supplementCategories,
    };
  }

  /**
   * 聚合原料库可选分类：
   * 食材按标准原料 CFCT 分类（properties.cfct_class），
   * 补剂按补剂分类（properties.category_type）。
   */
  private async aggregateIngredientOptionCategories(): Promise<{
    foodCategories: string[];
    supplementCategories: string[];
  }> {
    const verifiedMappingWhere = {
      nutritionFood: { status: NutritionFoodStatus.VERIFIED },
    };
    const [foodRows, supplementRows] = await Promise.all([
      this.prisma.ingredient.findMany({
        where: {
          type: IngredientType.FOOD,
          nutritionFoodMappings: { some: verifiedMappingWhere },
        },
        select: { properties: true },
      }),
      this.prisma.ingredient.findMany({
        where: {
          type: IngredientType.SUPPLEMENT,
          nutritionFoodMappings: { some: verifiedMappingWhere },
        },
        select: { properties: true },
      }),
    ]);

    const foodSet = new Set<string>();
    for (const row of foodRows) {
      const value = (row.properties as Record<string, unknown> | null)?.[
        'cfct_class'
      ];
      foodSet.add(typeof value === 'string' && value.trim() ? value : '其他');
    }
    const supplementSet = new Set<string>();
    for (const row of supplementRows) {
      const value = (row.properties as Record<string, unknown> | null)?.[
        'category_type'
      ];
      supplementSet.add(
        typeof value === 'string' && value.trim() ? value : 'OTHER',
      );
    }

    return {
      foodCategories: this.sortFoodCategories(Array.from(foodSet)),
      supplementCategories: this.sortSupplementCategories(
        Array.from(supplementSet),
      ),
    };
  }

  /** CFCT 分类展示顺序 */
  private readonly CFCT_CATEGORY_ORDER = [
    '谷类及制品',
    '薯类及制品',
    '干豆类及制品',
    '蔬菜类及制品',
    '菌藻类',
    '水果类及制品',
    '坚果种子类',
    '畜肉类及制品',
    '禽肉类及制品',
    '乳类及制品',
    '蛋类及制品',
    '水产类',
    '油脂类',
    '调味品类',
    '其他',
  ];

  /** 补剂分类展示顺序 */
  private readonly SUPPLEMENT_CATEGORY_ORDER = [
    'MINERAL',
    'VITAMIN',
    'AMINO_ACID',
    'FATTY_ACID',
    'PROBIOTIC',
    'FUNCTIONAL',
    'OTHER',
  ];

  private sortFoodCategories(categories: string[]): string[] {
    return [...categories].sort((a, b) => {
      const idxA = this.CFCT_CATEGORY_ORDER.indexOf(a);
      const idxB = this.CFCT_CATEGORY_ORDER.indexOf(b);
      const orderA = idxA === -1 ? this.CFCT_CATEGORY_ORDER.length - 1 : idxA;
      const orderB = idxB === -1 ? this.CFCT_CATEGORY_ORDER.length - 1 : idxB;
      return orderA - orderB;
    });
  }

  private sortSupplementCategories(categories: string[]): string[] {
    return [...categories].sort((a, b) => {
      const idxA = this.SUPPLEMENT_CATEGORY_ORDER.indexOf(a);
      const idxB = this.SUPPLEMENT_CATEGORY_ORDER.indexOf(b);
      const orderA =
        idxA === -1 ? this.SUPPLEMENT_CATEGORY_ORDER.length - 1 : idxA;
      const orderB =
        idxB === -1 ? this.SUPPLEMENT_CATEGORY_ORDER.length - 1 : idxB;
      return orderA - orderB;
    });
  }

  async createSupplementOption(
    dto: CreateRecipeDesignerSupplementOptionDto,
    createdBy: string,
  ) {
    const name = normalizeRequiredText(dto.name, '补剂名称');
    const basisType = dto.basisType ?? 'PER_1_G';
    const usageUnit = normalizeSupplementUsageUnit(dto.usageUnit);
    const servingWeightG = normalizeOptionalPositiveNumber(
      dto.servingWeightG,
      '单位换算',
    );
    const densityGPerMl = normalizeOptionalPositiveNumber(
      dto.densityGPerMl,
      '密度',
    );
    if (
      requiresSupplementServingWeight(usageUnit, basisType) &&
      !servingWeightG
    ) {
      throw new BadRequestException(
        '按包装单位使用、但营养数据按重量或体积标注时，需要填写单位换算',
      );
    }
    const nutrients = normalizeManualSupplementNutrients(dto.nutrients);
    const profileName =
      normalizeOptionalText(dto.profileName) ?? `${name} 手工补剂档案`;
    const nutritionProfile = buildManualSupplementNutritionProfile(
      nutrients,
      basisType,
      profileName,
      {
        usageUnit,
        servingWeightG,
        densityGPerMl,
      },
    );
    const activeNutrients = buildManualSupplementActiveNutrients(nutrients);
    const baseUnit = getSupplementBaseUnit(usageUnit);

    return this.prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.create({
        data: {
          name,
          type: IngredientType.SUPPLEMENT,
          procurementStrategy: IngredientProcurementStrategy.DAILY_PURCHASE,
          diyEnabled: false,
          procurementEnabled: false,
          baseUnit,
          unitDisplayLabel: usageUnit,
          purchaseUnit: usageUnit,
          purchaseToBaseRatio: 1,
          currentPricePerPurchaseUnit: 0,
          properties: {
            category_type: 'OTHER',
            display_unit: usageUnit,
            serving_unit_label: usageUnit,
            serving_weight_g: servingWeightG,
            density_g_per_ml: densityGPerMl,
            active_nutrients: activeNutrients,
          },
          nutritionProfile: nutritionProfile as any,
        },
      });
      const nutritionFood = await tx.nutritionFood.create({
        data: {
          name: profileName,
          nameEn: null,
          displayNameZh: profileName,
          displayNameZhSource: 'MANUAL',
          displayNameZhReviewedAt: new Date(),
          displayNameZhReviewedBy: createdBy,
          category: NutritionFoodCategory.SUPPLEMENT,
          dataSource: 'MANUAL',
          externalId: `MINIAPP-MANUAL:${ingredient.id}:${Date.now()}`,
          preparationState: 'SUPPLEMENT',
          preparationStateLabel: '补剂',
          ediblePortionLabel: getSupplementEdiblePortionLabel(
            basisType,
            usageUnit,
          ),
          processingLabel: '手工录入',
          nutritionData: nutritionProfile as any,
          notes: '小程序手工新增补剂档案',
          createdBy,
          status: NutritionFoodStatus.VERIFIED,
        },
      });
      const mapping = await tx.nutritionFoodMapping.create({
        data: {
          nutritionFoodId: nutritionFood.id,
          ingredientId: ingredient.id,
          yieldRate: 1,
          isPrimary: true,
          notes: '小程序手工新增补剂档案',
        },
        include: {
          ingredient: {
            select: {
              id: true,
              name: true,
              type: true,
              procurementEnabled: true,
              unitDisplayLabel: true,
              purchaseUnit: true,
              properties: true,
            },
          },
        },
      });

      return this.toIngredientOption({
        id: ingredient.id,
        name: ingredient.name,
        type: ingredient.type,
        procurementEnabled: ingredient.procurementEnabled,
        unitDisplayLabel: ingredient.unitDisplayLabel ?? usageUnit,
        purchaseUnit: ingredient.purchaseUnit,
        properties: ingredient.properties,
        brand: ingredient.brand,
        productModel: ingredient.productModel,
        nutritionFoodMappings: [
          {
            id: mapping.id,
            nutritionFoodId: mapping.nutritionFoodId,
            yieldRate: mapping.yieldRate,
            isPrimary: mapping.isPrimary,
            notes: mapping.notes,
            nutritionFood: {
              id: nutritionFood.id,
              name: nutritionFood.name,
              nameEn: nutritionFood.nameEn,
              displayNameZh: nutritionFood.displayNameZh,
              category: nutritionFood.category,
              dataSource: nutritionFood.dataSource,
              status: nutritionFood.status,
            },
          },
        ],
      });
    });
  }

  async listDrafts(access: RecipeDesignerAccessInput) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const where = isInternalRecipeDesignerRole(context)
      ? {
          OR: [
            { createdBy: context.userId },
            {
              status: DesignRecipeStatus.PUBLISHED,
              publishedRecipeId: { not: null },
            },
          ],
        }
      : { createdBy: context.userId };
    const drafts = (await this.prisma.designRecipe.findMany({
      where,
      select: DESIGN_RECIPE_LIST_SELECT,
      orderBy: { updatedAt: 'desc' },
    })) as unknown as DesignRecipeWithItems[];

    return this.buildDesignRecipeWorkbenchCards(drafts).map((draft) =>
      this.toWorkbenchCardSummary(draft),
    );
  }

  async listSeries(
    access: RecipeDesignerAccessInput,
    query: ListRecipeDesignerSeriesDto = {},
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const usePagination =
      query.page !== undefined || query.pageSize !== undefined;
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();
    const searchWhere = search
      ? await this.buildSeriesKeywordWhere(search)
      : undefined;
    /**
     * 列表上下文（2026-10-22）：
     *  · CATALOG：产品线设计（默认，保持原行为）；
     *  · ORDER：订单绑定设计，单独入口展示，不混入产品线。
     * 历史系列 `designMode` 为空，按 CATALOG 处理（与数据库默认值一致）。
     *
     * 2026-10-30：模式过滤下推到数据库。之前先在内存过滤再分页，
     * 一页 24 条里混着另一模式时会被过滤掉，页数和总数都不准。
     */
    const designMode = query.designMode ?? RecipeDesignMode.CATALOG;
    // designMode 在库里有默认值 CATALOG（非空），直接等值过滤即可
    const designModeWhere: Prisma.RecipeSeriesWhereInput = { designMode };
    const visibilityWhere = await this.buildSeriesVisibilityWhere(context);
    const excludePrivateCustomWhere: Prisma.RecipeSeriesWhereInput =
      query.excludePrivateCustom === true && !query.status
        ? {
            businessStatus: {
              not: RecipeSeriesBusinessStatus.PRIVATE_CUSTOM,
            },
          }
        : {};
    const where: Prisma.RecipeSeriesWhereInput = {
      ...visibilityWhere,
      ...(query.status ? { businessStatus: query.status } : {}),
      ...excludePrivateCustomWhere,
      ...(query.hasReleaseDraft === true
        ? { releaseDraftUpdatedAt: { not: null } }
        : query.hasReleaseDraft === false
          ? { releaseDraftUpdatedAt: null }
          : {}),
      ...(searchWhere ?? {}),
      AND: [designModeWhere],
    };
    const needsInMemoryFilterOrSort = Boolean(
      isInternalRecipeDesignerRole(context) &&
        (query.taxonomyNodeId?.trim() ||
          query.issueFilter ||
          query.sortBy === 'STAGES_ASC' ||
          query.sortBy === 'STAGES_DESC'),
    );
    const dbOrderBy: Prisma.RecipeSeriesOrderByWithRelationInput[] =
      query.sortBy === 'CREATED_DESC'
        ? [{ createdAt: 'desc' }, { id: 'desc' }]
        : [{ updatedAt: 'desc' }, { id: 'desc' }];

    const [series, rawTotal, summary] = (await Promise.all([
      this.prisma.recipeSeries.findMany({
        where,
        include: {
          designs: {
            select: DESIGN_RECIPE_SERIES_LIST_SELECT,
            orderBy: { updatedAt: 'desc' },
          },
          recipes: {
            select: RECIPE_SERIES_WORKBENCH_RECIPE_SELECT,
            orderBy: { updatedAt: 'desc' },
          },
          taxonomyLinks: {
            select: {
              kindId: true,
              nodeId: true,
              node: {
                select: {
                  id: true,
                  name: true,
                  kind: { select: { code: true, name: true } },
                },
              },
            },
          },
        },
        orderBy: dbOrderBy,
        ...(usePagination && !needsInMemoryFilterOrSort
          ? {
              skip: (page - 1) * pageSize,
              take: pageSize,
            }
          : {}),
      }),
      usePagination && !needsInMemoryFilterOrSort
        ? this.prisma.recipeSeries.count({ where })
        : Promise.resolve(0),
      query.includeSummary && isInternalRecipeDesignerRole(context)
        ? this.loadSeriesWorkbenchSummary(visibilityWhere)
        : Promise.resolve(undefined),
    ])) as [
      RecipeSeriesWorkbenchRecord[],
      number,
      Awaited<ReturnType<RecipeDesignerService['loadSeriesWorkbenchSummary']>> | undefined,
    ];
    let total = rawTotal;

    const modeSeries = series.filter(
      (record) =>
        (record.designMode ?? RecipeDesignMode.CATALOG) === designMode,
    );

    if (!isInternalRecipeDesignerRole(context)) {
      const dogNameById = await this.loadCustomerDogNameMapForSeries(
        modeSeries,
        context,
      );
      const items = modeSeries.map((record) =>
        this.buildCustomerSeriesCard(
          record,
          dogNameById,
          // 客户路径下：系列由这位客户创建 = 客户自助食谱
          record.createdBy === context.userId,
        ),
      );
      return usePagination
        ? { items, page, pageSize, hasMore: page * pageSize < total, total }
        : items;
    }

    const referenceDogNameById =
      await this.loadReferenceDogNameMapForSeries(modeSeries);
    /**
     * 「有草稿待发布」标记（2026-11-08）：
     * 不能只看 `releaseDraftUpdatedAt` —— 草稿可能已经被别人的线上改动追平。
     * 这里把当前页涉及的角标 / 归类一次查齐，按真实差异算，并顺手清 stale。
     */
    const draftMarker = await this.resolveSeriesHasReleaseDraftMap(modeSeries);
    const hasReleaseDraftBySeriesId = draftMarker.map;
    const presentationBySeriesId = new Map<
      string,
      ReturnType<typeof resolveEffectiveSeriesWorkbenchPresentation>
    >();
    const taxonomyNodeInfoMap = new Map<
      string,
      { kindCode: string; kindName: string; nodeId: string; nodeName: string }
    >();
    const missingDraftNodeIds = new Set<string>();

    for (const record of modeSeries) {
      const liveLinks = record.taxonomyLinks ?? [];
      for (const link of liveLinks) {
        if (link.node?.id && link.node.kind) {
          taxonomyNodeInfoMap.set(link.node.id, {
            kindCode: link.node.kind.code,
            kindName: link.node.kind.name,
            nodeId: link.node.id,
            nodeName: link.node.name,
          });
        }
      }
      const presentation = resolveEffectiveSeriesWorkbenchPresentation({
        name: record.name,
        businessStatus: record.businessStatus,
        designMode: record.designMode,
        coverImageUrl: record.coverImageUrl,
        sellingPoint: record.sellingPoint,
        releaseDraft: record.releaseDraft,
        liveTaxonomyNodeIds: liveLinks.map((link) => link.nodeId),
      });
      presentationBySeriesId.set(record.id, presentation);
      for (const nodeId of presentation.taxonomyNodeIds) {
        if (!taxonomyNodeInfoMap.has(nodeId)) {
          missingDraftNodeIds.add(nodeId);
        }
      }
    }

    if (missingDraftNodeIds.size > 0) {
      const extraNodes = await this.prisma.recipeTaxonomyNode.findMany({
        where: { id: { in: Array.from(missingDraftNodeIds) } },
        select: {
          id: true,
          name: true,
          kind: { select: { code: true, name: true } },
        },
      });
      for (const node of extraNodes) {
        if (node.kind) {
          taxonomyNodeInfoMap.set(node.id, {
            kindCode: node.kind.code,
            kindName: node.kind.name,
            nodeId: node.id,
            nodeName: node.name,
          });
        }
      }
    }

    const cards = modeSeries.map((record) => {
      const referenceDogIds = [
        record.referenceDogId,
        ...record.recipes.map((recipe) => recipe.referenceDogId),
      ].filter((id): id is string => Boolean(id));
      const referenceDogNames = [
        ...new Set(
          referenceDogIds
            .map((id) => referenceDogNameById.get(id) ?? '')
            .filter(Boolean),
        ),
      ];
      const presentation = presentationBySeriesId.get(record.id);
      const taxonomyTags: SeriesWorkbenchTaxonomyTag[] = (
        presentation?.taxonomyNodeIds ?? []
      )
        .map((id) => taxonomyNodeInfoMap.get(id))
        .filter((tag): tag is SeriesWorkbenchTaxonomyTag => Boolean(tag));

      return this.buildSeriesWorkbenchCard(
        record,
        context.userId,
        undefined,
        referenceDogNames[0] ?? null,
        referenceDogNames,
        hasReleaseDraftBySeriesId.get(record.id) ?? false,
        {
          coverImageUrl: presentation?.coverImageUrl ?? record.coverImageUrl ?? null,
          sellingPoint: presentation?.sellingPoint ?? record.sellingPoint ?? null,
          taxonomyNodeIds: presentation?.taxonomyNodeIds ?? [],
          taxonomyTags,
          missingFields: presentation?.missingFields ?? [],
        },
      );
    });
    let items = this.filterSeriesWorkbenchCards(cards, query.status);
    if (query.excludePrivateCustom === true && !query.status) {
      items = items.filter(
        (card) => card.businessStatus !== RecipeSeriesBusinessStatus.PRIVATE_CUSTOM,
      );
    }
    // 下推 SQL 只过滤「标记非空」；stale 草稿在真实差异里为 false，
    // 这一步保证「只看有草稿」不会翻出一堆假标记（total 已按 SQL 估算）。
    if (query.hasReleaseDraft === true) {
      items = items.filter((card) => card.hasReleaseDraft === true);
    }
    if (query.taxonomyNodeId?.trim()) {
      items = items.filter((card) =>
        matchesSeriesTaxonomyFilter(card, query.taxonomyNodeId),
      );
    }
    if (query.issueFilter) {
      items = items.filter((card) =>
        matchesSeriesIssueFilter(card, query.issueFilter),
      );
    }
    if (needsInMemoryFilterOrSort) {
      items = sortSeriesWorkbenchCards(items, query.sortBy ?? 'UPDATED_DESC');
      total = items.length;
      if (usePagination) {
        const start = (page - 1) * pageSize;
        items = items.slice(start, start + pageSize);
      }
    } else if (
      query.hasReleaseDraft === true &&
      usePagination &&
      draftMarker.cleared > 0
    ) {
      /**
       * 清掉的 stale 草稿原本也算在 SQL count 里；分页 total 需要减掉，
       * 否则「只看有草稿」会出现第 N 页是空的。
       */
      total = await this.prisma.recipeSeries.count({ where });
    }
    const hasMore = usePagination ? page * pageSize < total : false;
    if (designMode === RecipeDesignMode.ORDER) {
      const orderIds = Array.from(
        new Set(modeSeries.map((record) => record.orderId).filter(Boolean)),
      ) as string[];
      const orders = orderIds.length
        ? await this.prisma.customRecipeOrder.findMany({
            where: { id: { in: orderIds } },
            select: {
              id: true,
              orderId: true,
              status: true,
              recipeQuantity: true,
              dog: { select: { name: true } },
            },
          })
        : [];
      const orderById = new Map(orders.map((order) => [order.id, order]));
      const seriesById = new Map(
        modeSeries.map((record) => [record.id, record]),
      );
      const orderItems = items.map((card) => {
        const order = orderById.get(seriesById.get(card.id)?.orderId ?? '');
        return {
          ...card,
          designMode,
          orderNo: order?.orderId ?? null,
          orderStatus: order?.status ?? null,
          orderQuantity: order?.recipeQuantity ?? null,
          orderDogName: order?.dog?.name ?? card.referenceDogName ?? null,
        };
      });
      return usePagination
        ? {
            items: orderItems,
            page,
            pageSize,
            hasMore,
            total,
            ...(summary ? { summary } : {}),
          }
        : orderItems;
    }

    return usePagination
      ? {
          items,
          page,
          pageSize,
          hasMore,
          total,
          ...(summary ? { summary } : {}),
        }
      : items;
  }

  async createSeries(
    dto: CreateRecipeSeriesDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const rawName = dto.name.trim();
    if (!rawName) {
      throw new BadRequestException('请填写系列名称');
    }
    // 长度硬上限 12：超了标签印不下（见 domain/recipe-designer/series-name.ts）
    let name: string;
    try {
      name = assertRecipeNameLength(rawName);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    // W2：食谱设计器不再向所有用户开放。
    //
    // 已经用设计器建过食谱的老客户可以继续用（存量食谱得能接着编辑），
    // 但没有设计历史的客户一律拒绝 —— 光把入口藏起来不够，
    // 有人绕过界面直接调接口照样能建。
    //
    // 见 docs/04_Domain_Model_and_Algorithms.md §5.1
    if (!isInternalRecipeDesignerRole(context)) {
      const hasDesignHistory = await this.hasCustomerDesignHistory(context);
      if (!hasDesignHistory) {
        throw new BadRequestException(
          '食谱设计器已不再对所有用户开放。想为狗狗定制食谱，请使用「定制食谱」服务。',
        );
      }
    }

    const customerDog = await this.loadCustomerDogForRecipeDesigner(
      dto.dogId,
      context,
    );
    let referenceDogId: string | null = null;
    if (isInternalRecipeDesignerRole(context) && dto.referenceDogId) {
      const referenceDog = await this.prisma.dog.findUnique({
        where: { id: dto.referenceDogId },
        select: { id: true },
      });
      if (!referenceDog) {
        throw new BadRequestException('参考爱犬不存在，请重新选择');
      }
      referenceDogId = referenceDog.id;
    }

    /**
     * 2026-10-19：未付款的定制订单禁止开始设计。
     *
     * 订单页的入口已禁用，但有人可以绕过界面直接调接口；
     * 所以服务端再拦一次：这只狗有 PENDING_PAYMENT 的定制单时，
     * 不给它新建设计系列。付款后（PAID/IN_PROGRESS）才能开始。
     */
    const designDogId = customerDog?.id || referenceDogId;
    if (designDogId) {
      const pendingOrder = await this.prisma.customRecipeOrder.findFirst({
        where: {
          dogId: designDogId,
          status: CustomRecipeStatus.PENDING_PAYMENT,
        },
        select: { orderId: true },
      });
      if (pendingOrder) {
        throw new BadRequestException(
          `订单 ${pendingOrder.orderId} 还未付款，付款成功后才能开始设计`,
        );
      }
    }

    const inferredLifeStage = customerDog
      ? mapDogProfileToSeriesLifeStage(customerDog)
      : null;
    const scenario =
      dto.scenario ??
      (inferredLifeStage
        ? mapSeriesLifeStageToScenario(inferredLifeStage)
        : 'ADULT_MER_110');
    const lifeStage = mapScenarioToSeriesLifeStage(scenario);

    let initialTaxonomyNodes: ValidatedTaxonomyNode[] = [];
    if (
      isInternalRecipeDesignerRole(context) &&
      Array.isArray(dto.taxonomyNodeIds) &&
      dto.taxonomyNodeIds.length > 0
    ) {
      initialTaxonomyNodes = await validateTaxonomyNodeSelection(
        this.prisma,
        dto.taxonomyNodeIds,
      );
    }

    for (
      let attempt = 1;
      attempt <= DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const series = await tx.recipeSeries.create({
              data: {
                name,
                status: RecipeSeriesStatus.ACTIVE,
                createdBy: context.userId,
                ...(customerDog ? { customerDogId: customerDog.id } : {}),
                ...(referenceDogId ? { referenceDogId } : {}),
              },
            });

            if (initialTaxonomyNodes.length > 0) {
              await tx.recipeSeriesTaxonomy.createMany({
                data: initialTaxonomyNodes.map((node) => ({
                  seriesId: series.id,
                  kindId: node.kindId,
                  nodeId: node.id,
                  createdBy: context.userId,
                })),
              });
            }

            const version = await this.allocateNextDesignRecipeVersion(
              tx,
              name,
            );
            const design = await tx.designRecipe.create({
              data: {
                name,
                version,
                status: DesignRecipeStatus.DRAFT,
                fediafDogScenario: scenario,
                nutritionStandard: 'FEDIAF_2025',
                targetHealthTags: [],
                applicableLifeStages: [lifeStage],
                createdBy: context.userId,
                seriesId: series.id,
                seriesLifeStage: lifeStage,
                ...(customerDog ? { customerDogId: customerDog.id } : {}),
              },
              include: DESIGN_RECIPE_INCLUDE,
            });

            if (!isInternalRecipeDesignerRole(context)) {
              return this.buildCustomerSeriesCard(
                {
                  ...series,
                  customerDogId: customerDog?.id ?? null,
                  designs: [design],
                  recipes: [],
                } as RecipeSeriesWorkbenchRecord,
                new Map(
                  customerDog ? [[customerDog.id, customerDog.name]] : [],
                ),
                // 这位客户刚新建的阶段草稿 —— 属于客户自助
                true,
              );
            }

            return this.buildSeriesWorkbenchCard(
              {
                ...series,
                designs: [design],
                recipes: [],
              } as RecipeSeriesWorkbenchRecord,
              context.userId,
              design.id,
            );
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        if (
          attempt < DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS &&
          this.isRetryableSeriesDraftCreateError(error)
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException('配方系列创建失败，请重试');
  }

  /**
   * 订单绑定食谱设计 · 创建一个槽位的系列 / 草稿（2026-10-22 · Task 3）。
   *
   * 约定（与设计文档 §6.2 一致）：**一份 = 一个独立系列 + 一个草稿**。
   *  · 系列写死 `designMode=ORDER`、`orderId`、`orderQuantity`，
   *    `referenceDogId` / `customerDogId` 都锁定为订单狗狗；
   *  · 从模板创建时复用 `createCopiedSeriesDesignFromRecipe` 做原料映射，
   *    不复制原食谱的顾客、订单或交付关系，原食谱不做任何修改；
   *  · 空白草稿只建系列和空设计，不复制原料。
   *
   * 容量、订单状态、阶段提示由 `OrderRecipeDesignService` 负责；
   * 本方法只负责「建系列 + 建草稿」这一件事。
   */
  async createOrderBoundSeriesDesign(input: {
    /** `custom_recipe_order.id`（uuid，不是对外订单号） */
    customOrderId: string;
    dogId: string;
    dogName: string;
    orderQuantity: number;
    createdBy: string;
    name?: string;
    sourceRecipeId?: string | null;
    /** 模板未标注阶段时的兜底阶段（通常是订单狗狗的当前阶段） */
    defaultLifeStage?: string | null;
  }): Promise<{
    seriesId: string;
    draftId: string;
    name: string;
    sourceRecipeId: string | null;
    sourceRecipeVersion: number | null;
    sourceKind: 'CATALOG' | 'CUSTOM' | null;
  }> {
    const sourceRecipeId = input.sourceRecipeId?.trim() || null;

    for (
      let attempt = 1;
      attempt <= DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            let template: RecipeSeriesCopyableRecipe | null = null;
            let sourceKind: 'CATALOG' | 'CUSTOM' | null = null;
            let templateName = '';

            if (sourceRecipeId) {
              const recipe = await tx.recipe.findUnique({
                where: { id: sourceRecipeId },
                include: {
                  items: {
                    orderBy: { sortOrder: 'asc' },
                    include: {
                      supplementAlternatives: {
                        select: { alternativeIngredientId: true },
                      },
                    },
                  },
                },
              });
              if (!recipe) {
                throw new NotFoundException('模板食谱不存在');
              }
              if (
                recipe.status !== RecipeStatus.PUBLIC &&
                recipe.status !== RecipeStatus.PRIVATE_CUSTOM
              ) {
                throw new BadRequestException(
                  '模板食谱不可用，请选择已上架或私密定制食谱',
                );
              }
              sourceKind =
                recipe.status === RecipeStatus.PUBLIC ? 'CATALOG' : 'CUSTOM';
              templateName = recipe.name;
              template = {
                ...recipe,
                seriesLifeStage: this.resolveOrderTemplateLifeStage(
                  recipe,
                  input.defaultLifeStage,
                ),
              } as unknown as RecipeSeriesCopyableRecipe;
            }

            const name = (
              input.name?.trim() ||
              `${input.dogName}定制 · ${templateName || '新食谱'}`
            ).slice(0, 200);
            if (!name) {
              throw new BadRequestException('请填写食谱名称');
            }

            const series = await tx.recipeSeries.create({
              data: {
                name,
                status: RecipeSeriesStatus.ACTIVE,
                createdBy: input.createdBy,
                designMode: RecipeDesignMode.ORDER,
                orderId: input.customOrderId,
                orderQuantity: input.orderQuantity,
                customerDogId: input.dogId,
                referenceDogId: input.dogId,
              },
            });

            const version = await this.allocateNextDesignRecipeVersion(
              tx,
              name,
            );

            let draft: DesignRecipeWithItems;
            if (template) {
              draft = await this.createCopiedSeriesDesignFromRecipe(
                tx,
                template,
                series.id,
                name,
                version,
                input.createdBy,
                input.dogId,
              );
            } else {
              const blankLifeStage = this.resolveOrderTemplateLifeStage(
                null,
                input.defaultLifeStage,
              );
              draft = (await tx.designRecipe.create({
                data: {
                  name,
                  version,
                  status: DesignRecipeStatus.DRAFT,
                  fediafDogScenario:
                    mapSeriesLifeStageToScenario(blankLifeStage),
                  nutritionStandard: 'FEDIAF_2025',
                  targetHealthTags: [],
                  applicableLifeStages: [blankLifeStage],
                  createdBy: input.createdBy,
                  seriesId: series.id,
                  seriesLifeStage: blankLifeStage,
                  customerDogId: input.dogId,
                } as Prisma.DesignRecipeUncheckedCreateInput,
                include: DESIGN_RECIPE_INCLUDE,
              })) as unknown as DesignRecipeWithItems;
            }

            return {
              seriesId: series.id,
              draftId: draft.id,
              name,
              sourceRecipeId,
              sourceRecipeVersion: template?.version ?? null,
              sourceKind,
            };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        if (
          attempt < DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS &&
          this.isRetryableSeriesDraftCreateError(error)
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException('订单设计草稿创建失败，请重试');
  }

  /**
   * 订单设计槽位创建失败时的回滚：删掉刚建的草稿与系列。
   *
   * 用 `deleteMany` 避免并发重试时二次删除抛错；调用方只在
   * `OrderRecipeDesign` 记录还没写成功时调用，因此不会有外键引用。
   */
  async deleteOrderBoundSeriesDesign(
    seriesId: string,
    draftId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.designRecipeItem.deleteMany({
        where: { designRecipeId: draftId },
      });
      await tx.designRecipe.deleteMany({ where: { id: draftId } });
      await tx.recipeSeries.deleteMany({ where: { id: seriesId } });
    });
  }

  /**
   * 解析模板食谱应复制进订单草稿的生命阶段：
   * 模板自己的 `seriesLifeStage` > 模板 `applicableLifeStages` >
   * 订单狗狗当前阶段 > 普通成年犬兜底。
   *
   * 阶段只用于草稿的初始场景，与订单狗狗不一致时由调用方提示（不阻断）。
   */
  private resolveOrderTemplateLifeStage(
    recipe: {
      seriesLifeStage?: string | null;
      applicableLifeStages?: unknown;
    } | null,
    fallback?: string | null,
  ): RecipeSeriesLifeStage {
    const candidates: unknown[] = [];
    if (recipe) {
      candidates.push(recipe.seriesLifeStage);
      if (Array.isArray(recipe.applicableLifeStages)) {
        candidates.push(...recipe.applicableLifeStages);
      }
    }
    candidates.push(fallback);

    const orderedStages = ORDERED_RECIPE_SERIES_LIFE_STAGES as string[];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && orderedStages.includes(candidate)) {
        return candidate as RecipeSeriesLifeStage;
      }
    }

    return RecipeLifeStage.HIGH_ACTIVITY_ADULT;
  }

  async duplicateSeries(seriesId: string, access: RecipeDesignerAccessInput) {
    const context = normalizeRecipeDesignerAccessContext(access);

    for (
      let attempt = 1;
      attempt <= DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const sourceSeries = await this.loadAccessibleSeriesForDuplication(
              tx,
              seriesId,
              context,
            );
            const sourceSources =
              this.getLatestCopyableSeriesStageSources(sourceSeries);
            if (sourceSources.length === 0) {
              throw new BadRequestException('该系列暂无可复制的生命阶段');
            }

            const copyName = this.buildDuplicateSeriesName(sourceSeries.name);
            const copiedCustomerDogId = !isInternalRecipeDesignerRole(context)
              ? this.getCustomerDogIdForSeriesCopy(sourceSeries, sourceSources)
              : null;
            const copiedSeries = await tx.recipeSeries.create({
              data: {
                name: copyName,
                status: RecipeSeriesStatus.ACTIVE,
                createdBy: context.userId,
                ...(copiedCustomerDogId
                  ? { customerDogId: copiedCustomerDogId }
                  : {}),
              },
            });
            const firstVersion = await this.allocateNextDesignRecipeVersion(
              tx,
              copyName,
            );
            const copiedDesigns = [];
            let nextVersion = firstVersion;
            for (const source of sourceSources) {
              copiedDesigns.push(
                await this.createCopiedSeriesDesignFromSource(
                  tx,
                  source,
                  copiedSeries.id,
                  copyName,
                  nextVersion,
                  context.userId,
                  copiedCustomerDogId,
                ),
              );
              nextVersion += 1;
            }

            if (!isInternalRecipeDesignerRole(context)) {
              return this.buildCustomerSeriesCard(
                {
                  ...copiedSeries,
                  customerDogId: copiedCustomerDogId,
                  designs: copiedDesigns,
                  recipes: [],
                } as RecipeSeriesWorkbenchRecord,
                new Map(),
                // 这位客户刚复制出来的系列 —— 属于客户自助
                true,
              );
            }

            return this.buildSeriesWorkbenchCard(
              {
                ...copiedSeries,
                designs: copiedDesigns,
                recipes: [],
              } as RecipeSeriesWorkbenchRecord,
              context.userId,
              copiedDesigns[0]?.id,
            );
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        if (
          attempt < DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS &&
          this.isRetryableSeriesDraftCreateError(error)
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException('系列副本创建失败，请重试');
  }

  async duplicateSeriesStage(
    seriesId: string,
    lifeStage: string,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const normalizedLifeStage =
      this.normalizeRecipeSeriesLifeStageForDuplication(lifeStage);

    for (
      let attempt = 1;
      attempt <= DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const sourceSeries = await this.loadAccessibleSeriesForDuplication(
              tx,
              seriesId,
              context,
            );
            const source = this.getLatestCopyableSeriesStageSources(
              sourceSeries,
            ).find((candidate) => candidate.lifeStage === normalizedLifeStage);
            if (!source) {
              throw new BadRequestException('该生命阶段暂无可复制食谱');
            }

            const copyName = this.buildDuplicateSeriesStageName(
              sourceSeries.name,
              normalizedLifeStage,
            );
            const copiedSeries = await tx.recipeSeries.create({
              data: {
                name: copyName,
                status: RecipeSeriesStatus.ACTIVE,
                createdBy: context.userId,
              },
            });
            const version = await this.allocateNextDesignRecipeVersion(
              tx,
              copyName,
            );
            const copiedDesign = await this.createCopiedSeriesDesignFromSource(
              tx,
              source,
              copiedSeries.id,
              copyName,
              version,
              context.userId,
            );

            return this.buildSeriesWorkbenchCard(
              {
                ...copiedSeries,
                designs: [copiedDesign],
                recipes: [],
              } as RecipeSeriesWorkbenchRecord,
              context.userId,
              copiedDesign.id,
            );
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        if (
          attempt < DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS &&
          this.isRetryableSeriesDraftCreateError(error)
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException('生命阶段副本创建失败，请重试');
  }

  async createSeriesStageDraft(
    seriesId: string,
    dto: CreateRecipeSeriesStageDraftDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const lifeStage = mapScenarioToSeriesLifeStage(dto.scenario);

    for (
      let attempt = 1;
      attempt <= DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const series = await tx.recipeSeries.findUnique({
              where: { id: seriesId },
            });

            if (
              !series ||
              series.status !== RecipeSeriesStatus.ACTIVE ||
              series.deletedAt ||
              !(await this.isSeriesAccessibleByContext(series, context))
            ) {
              throw new NotFoundException(
                `Recipe series ${seriesId} not found`,
              );
            }

            const existingDraft = await tx.designRecipe.findFirst({
              where: {
                seriesId,
                seriesLifeStage: lifeStage,
                status: { not: DesignRecipeStatus.PUBLISHED },
                publishedRecipeId: null,
                publishedAt: null,
              },
              include: DESIGN_RECIPE_INCLUDE,
              orderBy: { updatedAt: 'desc' },
            });
            if (existingDraft) {
              // 已有草稿但没有任何原料，且该阶段存在正式发布的食谱（如历史导入数据）：
              // 自动把已发布配方的原料补进草稿，保证进入编辑器即有内容
              if (existingDraft.items.length === 0 && !dto.sourceDraftId) {
                const publishedRecipe =
                  await this.findLatestPublishedRecipeForStage(
                    tx,
                    seriesId,
                    lifeStage,
                  );
                if (publishedRecipe) {
                  const copiedItems = await this.copyRecipeItemsToDesignSafely(
                    tx,
                    publishedRecipe,
                  );
                  if (copiedItems.length > 0) {
                    await tx.designRecipeItem.createMany({
                      data: copiedItems.map((item) => ({
                        ...item,
                        designRecipeId: existingDraft.id,
                      })),
                    });
                    const updated = await tx.designRecipe.findUnique({
                      where: { id: existingDraft.id },
                      include: DESIGN_RECIPE_INCLUDE,
                    });
                    if (updated) {
                      return updated;
                    }
                  }
                }
              }
              return existingDraft;
            }

            const sourceTemplate = dto.sourceDraftId
              ? await this.loadSeriesStageSourceTemplate(
                  tx,
                  seriesId,
                  dto.sourceDraftId,
                )
              : null;

            // 未指定模板时：若该阶段已有正式发布的食谱（如历史导入数据），
            // 自动把已发布配方的原料带入新草稿，保证进入编辑器即有内容
            const publishedRecipe = !sourceTemplate
              ? await this.findLatestPublishedRecipeForStage(
                  tx,
                  seriesId,
                  lifeStage,
                )
              : null;

            const version = await this.allocateNextDesignRecipeVersion(
              tx,
              series.name,
            );

            const copiedItems = sourceTemplate
              ? sourceTemplate.items.map((item) =>
                  this.toCopiedDesignRecipeItemData(item),
                )
              : publishedRecipe
                ? await this.copyRecipeItemsToDesignSafely(tx, publishedRecipe)
                : [];

            return tx.designRecipe.create({
              data: {
                name: series.name,
                version,
                status: DesignRecipeStatus.DRAFT,
                fediafDogScenario: dto.scenario,
                nutritionStandard: 'FEDIAF_2025',
                targetHealthTags: [],
                applicableLifeStages: [lifeStage],
                createdBy: context.userId,
                seriesId,
                seriesLifeStage: lifeStage,
                ...(copiedItems.length > 0
                  ? { items: { create: copiedItems } }
                  : {}),
              },
              include: DESIGN_RECIPE_INCLUDE,
            });
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        if (
          attempt < DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS &&
          this.isRetryableSeriesDraftCreateError(error)
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException('阶段草稿创建失败，请重试');
  }

  async copySeriesStageIngredients(
    seriesId: string,
    lifeStage: string,
    dto: CopyRecipeSeriesStageIngredientsDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const targetLifeStage =
      this.normalizeRecipeSeriesLifeStageForDuplication(lifeStage);
    const sourceLifeStage = this.normalizeRecipeSeriesLifeStageForDuplication(
      dto.sourceLifeStage,
    );

    if (sourceLifeStage === targetLifeStage) {
      throw new BadRequestException('请选择不同的来源生命阶段');
    }

    for (
      let attempt = 1;
      attempt <= DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const series = await this.loadAccessibleSeriesForDuplication(
              tx,
              seriesId,
              context,
            );
            const sources = this.getLatestCopyableSeriesStageSources(series);
            const source = sources.find(
              (candidate) => candidate.lifeStage === sourceLifeStage,
            );
            if (!source) {
              throw new BadRequestException('来源生命阶段暂无可复制原料');
            }

            const copiedItems =
              await this.toCopiedDesignRecipeItemsFromStageSource(tx, source);
            if (copiedItems.length === 0) {
              throw new BadRequestException('来源生命阶段暂无原料，无法复制');
            }

            const targetDraft =
              await this.resolveEditableSeriesStageDraftForIngredientCopy(
                tx,
                series,
                sources,
                targetLifeStage,
                context.userId,
              );

            await tx.designRecipeItem.deleteMany({
              where: { designRecipeId: targetDraft.id },
            });

            return tx.designRecipe.update({
              where: { id: targetDraft.id },
              data: {
                contentRevision: { increment: 1 },
                ingredientsRevision: { increment: 1 },
                status: DesignRecipeStatus.DRAFT,
                fediafDogScenario:
                  mapSeriesLifeStageToScenario(targetLifeStage),
                applicableLifeStages: [targetLifeStage],
                totalWeightG: copiedItems.reduce(
                  (total, item) => total + item.weightG,
                  0,
                ),
                energyDensityKcalPerKg: null,
                calculatedNutrition: {},
                complianceStatus: {},
                assessmentSummary: {},
                missingDataReport: [],
                complianceScore: 0,
                isCompliant: false,
                reviewStatus: DesignRecipeReviewStatus.NONE,
                reviewNote: null,
                reviewedBy: null,
                reviewedAt: null,
                publishedAt: null,
                publishedRecipeId: null,
                publishedRecipeVersion: null,
                items: {
                  create: copiedItems,
                },
              },
              include: DESIGN_RECIPE_INCLUDE,
            });
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (error) {
        if (
          attempt < DESIGN_RECIPE_VERSION_CREATE_MAX_ATTEMPTS &&
          this.isRetryableSeriesDraftCreateError(error)
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException('生命阶段原料复制失败，请重试');
  }

  private async loadAccessibleSeriesForDuplication(
    tx: Pick<PrismaService, 'recipeSeries'>,
    seriesId: string,
    context: RecipeDesignerAccessContext,
  ) {
    const series = await tx.recipeSeries.findUnique({
      where: { id: seriesId },
      include: {
        designs: {
          include: DESIGN_RECIPE_INCLUDE,
          orderBy: { updatedAt: 'desc' },
        },
        recipes: {
          include: {
            items: {
              orderBy: { sortOrder: 'asc' },
            },
          },
          orderBy: { updatedAt: 'desc' },
        },
      },
    });

    if (
      !series ||
      series.status !== RecipeSeriesStatus.ACTIVE ||
      series.deletedAt ||
      !(await this.isSeriesAccessibleByContext(series, context))
    ) {
      throw new NotFoundException(`Recipe series ${seriesId} not found`);
    }

    return series as unknown as RecipeSeriesWorkbenchRecord & {
      designs: DesignRecipeWithItems[];
    };
  }

  private getLatestCopyableSeriesDesigns(
    designs: DesignRecipeWithItems[],
  ): DesignRecipeWithItems[] {
    const latestByStage = new Map<
      RecipeSeriesLifeStage,
      DesignRecipeWithItems
    >();
    for (const lifeStage of ORDERED_RECIPE_SERIES_LIFE_STAGES) {
      const latest = designs
        .filter((design) => design.seriesLifeStage === lifeStage)
        .sort(
          (left, right) =>
            this.getUpdatedTime(right) - this.getUpdatedTime(left),
        )[0];
      if (latest) {
        latestByStage.set(lifeStage, latest);
      }
    }
    return ORDERED_RECIPE_SERIES_LIFE_STAGES.flatMap((lifeStage) => {
      const design = latestByStage.get(lifeStage);
      return design ? [design] : [];
    });
  }

  private getLatestCopyableSeriesStageSources(
    series: RecipeSeriesWorkbenchRecord & {
      designs: DesignRecipeWithItems[];
      recipes: RecipeSeriesWorkbenchRecord['recipes'];
    },
  ): CopyableSeriesStageSource[] {
    const designsByStage = new Map(
      this.getLatestCopyableSeriesDesigns(series.designs).map((design) => [
        design.seriesLifeStage as RecipeSeriesLifeStage,
        design,
      ]),
    );
    const recipesByStage = new Map(
      this.getLatestCopyableSeriesRecipes(series.recipes).map((recipe) => [
        recipe.seriesLifeStage,
        recipe,
      ]),
    );

    const sources: CopyableSeriesStageSource[] = [];
    for (const lifeStage of ORDERED_RECIPE_SERIES_LIFE_STAGES) {
      const design = designsByStage.get(lifeStage);
      if (design) {
        sources.push({ kind: 'design', lifeStage, design });
        continue;
      }

      const recipe = recipesByStage.get(lifeStage);
      if (recipe) {
        sources.push({ kind: 'recipe', lifeStage, recipe });
      }
    }

    return sources;
  }

  private getLatestCopyableSeriesRecipes(
    recipes: RecipeSeriesWorkbenchRecord['recipes'],
  ): RecipeSeriesCopyableRecipe[] {
    const latestByStage = new Map<
      RecipeSeriesLifeStage,
      RecipeSeriesCopyableRecipe
    >();

    for (const recipe of recipes) {
      if (!this.isCopyableRecipeStatus(recipe.status)) {
        continue;
      }
      if (
        !recipe.seriesLifeStage ||
        !ORDERED_RECIPE_SERIES_LIFE_STAGES.includes(
          recipe.seriesLifeStage as RecipeSeriesLifeStage,
        )
      ) {
        continue;
      }

      const lifeStage = recipe.seriesLifeStage as RecipeSeriesLifeStage;
      const candidate = {
        ...recipe,
        seriesLifeStage: lifeStage,
        items: recipe.items ?? [],
      };
      const current = latestByStage.get(lifeStage);
      if (!current || this.compareCopyableRecipes(candidate, current) > 0) {
        latestByStage.set(lifeStage, candidate);
      }
    }

    return ORDERED_RECIPE_SERIES_LIFE_STAGES.flatMap((lifeStage) => {
      const recipe = latestByStage.get(lifeStage);
      return recipe ? [recipe] : [];
    });
  }

  private isCopyableRecipeStatus(status: string): boolean {
    return COPYABLE_RECIPE_STATUS_PRIORITY[status] !== undefined;
  }

  private compareCopyableRecipes(
    left: RecipeSeriesCopyableRecipe,
    right: RecipeSeriesCopyableRecipe,
  ): number {
    const byStatusPriority =
      (COPYABLE_RECIPE_STATUS_PRIORITY[left.status] ?? 0) -
      (COPYABLE_RECIPE_STATUS_PRIORITY[right.status] ?? 0);
    if (byStatusPriority !== 0) {
      return byStatusPriority;
    }

    const byVersion = (left.version ?? 0) - (right.version ?? 0);
    if (byVersion !== 0) {
      return byVersion;
    }

    return this.getUpdatedTime(left) - this.getUpdatedTime(right);
  }

  private normalizeRecipeSeriesLifeStageForDuplication(
    lifeStage: string,
  ): RecipeSeriesLifeStage {
    if (
      ORDERED_RECIPE_SERIES_LIFE_STAGES.includes(
        lifeStage as RecipeSeriesLifeStage,
      )
    ) {
      return lifeStage as RecipeSeriesLifeStage;
    }
    throw new BadRequestException('不支持复制该生命阶段');
  }

  private buildDuplicateSeriesName(sourceName: string) {
    return `${sourceName} 副本`;
  }

  private buildDuplicateSeriesStageName(
    sourceName: string,
    lifeStage: RecipeSeriesLifeStage,
  ) {
    return `${sourceName} ${DUPLICATE_SERIES_STAGE_NAME_LABELS[lifeStage]}副本`;
  }

  private async toCopiedDesignRecipeItemsFromStageSource(
    tx: Pick<PrismaService, 'nutritionFoodMapping'>,
    source: CopyableSeriesStageSource,
  ) {
    if (source.kind === 'design') {
      return source.design.items.map((item) =>
        this.toCopiedDesignRecipeItemData(item),
      );
    }

    return this.toCopiedDesignRecipeItemsFromRecipe(tx, source.recipe);
  }

  private async resolveEditableSeriesStageDraftForIngredientCopy(
    tx: Pick<PrismaService, 'designRecipe' | 'nutritionFoodMapping'>,
    series: RecipeSeriesWorkbenchRecord & {
      designs: DesignRecipeWithItems[];
      recipes: RecipeSeriesWorkbenchRecord['recipes'];
    },
    sources: CopyableSeriesStageSource[],
    targetLifeStage: RecipeSeriesLifeStage,
    createdBy: string,
  ): Promise<DesignRecipeWithItems> {
    const designs = series.designs as DesignRecipeWithItems[];
    const existingDraft = this.pickLatestByUpdatedAt(
      designs.filter(
        (design) =>
          design.seriesLifeStage === targetLifeStage &&
          !this.isPublishedDraft(design) &&
          design.status !== DesignRecipeStatus.ARCHIVED,
      ),
    );
    if (existingDraft) {
      return existingDraft;
    }

    const targetSource = sources.find(
      (candidate) => candidate.lifeStage === targetLifeStage,
    );
    const version = await this.allocateNextDesignRecipeVersion(tx, series.name);
    if (!targetSource) {
      return this.createBlankEditableSeriesStageDraftShell(
        tx,
        targetLifeStage,
        series.id,
        series.name,
        version,
        createdBy,
      );
    }

    return this.createEditableSeriesStageDraftShell(
      tx,
      targetSource,
      series.id,
      series.name,
      version,
      createdBy,
    );
  }

  private async createBlankEditableSeriesStageDraftShell(
    tx: Pick<PrismaService, 'designRecipe'>,
    lifeStage: RecipeSeriesLifeStage,
    seriesId: string,
    name: string,
    version: number,
    createdBy: string,
  ): Promise<DesignRecipeWithItems> {
    return tx.designRecipe.create({
      data: {
        name,
        version,
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: mapSeriesLifeStageToScenario(lifeStage),
        nutritionStandard: 'FEDIAF_2025',
        targetHealthTags: [],
        applicableLifeStages: [lifeStage],
        createdBy,
        totalWeightG: 0,
        energyDensityKcalPerKg: null,
        calculatedNutrition: {},
        complianceStatus: {},
        assessmentSummary: {},
        missingDataReport: [],
        isCompliant: false,
        reviewStatus: DesignRecipeReviewStatus.NONE,
        reviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        publishedAt: null,
        publishedRecipeId: null,
        publishedRecipeVersion: null,
        revisionOfDesignRecipeId: null,
        revisionBaseRecipeId: null,
        seriesId,
        seriesLifeStage: lifeStage,
      } as Prisma.DesignRecipeUncheckedCreateInput,
      include: DESIGN_RECIPE_INCLUDE,
    }) as unknown as Promise<DesignRecipeWithItems>;
  }

  private async createEditableSeriesStageDraftShell(
    tx: Pick<PrismaService, 'designRecipe'>,
    source: CopyableSeriesStageSource,
    seriesId: string,
    name: string,
    version: number,
    createdBy: string,
  ): Promise<DesignRecipeWithItems> {
    if (source.kind === 'recipe') {
      return tx.designRecipe.create({
        data: {
          name,
          version,
          status: DesignRecipeStatus.DRAFT,
          fediafDogScenario: mapSeriesLifeStageToScenario(source.lifeStage),
          nutritionStandard: source.recipe.nutritionStandard || 'FEDIAF_2025',
          targetHealthTags: this.normalizeRecipeStringArray(
            source.recipe.targetHealthTags,
          ),
          applicableLifeStages: [source.lifeStage],
          notes: source.recipe.description ?? null,
          createdBy,
          totalWeightG: 0,
          energyDensityKcalPerKg: null,
          calculatedNutrition: {},
          complianceStatus: {},
          assessmentSummary: {},
          missingDataReport: [],
          isCompliant: false,
          reviewStatus: DesignRecipeReviewStatus.NONE,
          reviewNote: null,
          reviewedBy: null,
          reviewedAt: null,
          publishedAt: null,
          publishedRecipeId: null,
          publishedRecipeVersion: null,
          revisionOfDesignRecipeId: null,
          revisionBaseRecipeId: source.recipe.recipeId,
          seriesId,
          seriesLifeStage: source.lifeStage,
          ...(source.recipe.customerDogId
            ? { customerDogId: source.recipe.customerDogId }
            : {}),
        } as Prisma.DesignRecipeUncheckedCreateInput,
        include: DESIGN_RECIPE_INCLUDE,
      }) as unknown as Promise<DesignRecipeWithItems>;
    }

    const base = source.design;
    return tx.designRecipe.create({
      data: {
        name,
        version,
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: mapSeriesLifeStageToScenario(source.lifeStage),
        nutritionStandard: base.nutritionStandard || 'FEDIAF_2025',
        targetHealthTags: base.targetHealthTags,
        applicableLifeStages: [source.lifeStage],
        notes: base.notes,
        createdBy,
        totalWeightG: base.totalWeightG ?? 0,
        energyDensityKcalPerKg: null,
        calculatedNutrition: {},
        complianceStatus: {},
        assessmentSummary: {},
        missingDataReport: [],
        isCompliant: false,
        reviewStatus: DesignRecipeReviewStatus.NONE,
        reviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        publishedAt: null,
        publishedRecipeId: null,
        publishedRecipeVersion: null,
        revisionOfDesignRecipeId: this.isPublishedDraft(base) ? base.id : null,
        revisionBaseRecipeId: this.isPublishedDraft(base)
          ? base.publishedRecipeId
          : null,
        seriesId,
        seriesLifeStage: source.lifeStage,
        ...(base.customerDogId ? { customerDogId: base.customerDogId } : {}),
      } as Prisma.DesignRecipeUncheckedCreateInput,
      include: DESIGN_RECIPE_INCLUDE,
    }) as unknown as Promise<DesignRecipeWithItems>;
  }

  private getCustomerDogIdForSeriesCopy(
    sourceSeries: RecipeSeriesWorkbenchRecord & {
      designs: DesignRecipeWithItems[];
    },
    sourceSources: CopyableSeriesStageSource[],
  ) {
    return (
      sourceSeries.customerDogId ??
      sourceSources.find((source) => source.kind === 'design')?.design
        .customerDogId ??
      sourceSources.find((source) => source.kind === 'recipe')?.recipe
        .customerDogId ??
      null
    );
  }

  private async createCopiedSeriesDesignFromSource(
    tx: Pick<PrismaService, 'designRecipe' | 'nutritionFoodMapping'>,
    source: CopyableSeriesStageSource,
    seriesId: string,
    name: string,
    version: number,
    createdBy: string,
    customerDogId?: string | null,
  ) {
    if (source.kind === 'design') {
      return this.createCopiedSeriesDesign(
        tx,
        source.design,
        seriesId,
        name,
        version,
        createdBy,
        customerDogId,
      );
    }

    return this.createCopiedSeriesDesignFromRecipe(
      tx,
      source.recipe,
      seriesId,
      name,
      version,
      createdBy,
      customerDogId,
    );
  }

  private async createCopiedSeriesDesign(
    tx: Pick<PrismaService, 'designRecipe'>,
    source: DesignRecipeWithItems,
    seriesId: string,
    name: string,
    version: number,
    createdBy: string,
    customerDogId?: string | null,
  ) {
    const lifeStage =
      (source.seriesLifeStage as RecipeSeriesLifeStage | null) ||
      mapScenarioToSeriesLifeStage(source.fediafDogScenario);

    return tx.designRecipe.create({
      data: {
        name,
        version,
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: source.fediafDogScenario,
        nutritionStandard: 'FEDIAF_2025',
        targetHealthTags: source.targetHealthTags,
        applicableLifeStages: [lifeStage],
        notes: source.notes,
        createdBy,
        totalWeightG: source.totalWeightG ?? 0,
        energyDensityKcalPerKg: null,
        calculatedNutrition: {},
        complianceStatus: {},
        assessmentSummary: {},
        missingDataReport: [],
        isCompliant: false,
        reviewStatus: DesignRecipeReviewStatus.NONE,
        reviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        publishedAt: null,
        publishedRecipeId: null,
        publishedRecipeVersion: null,
        revisionOfDesignRecipeId: null,
        revisionBaseRecipeId: null,
        seriesId,
        seriesLifeStage: lifeStage,
        ...(customerDogId ? { customerDogId } : {}),
        items: {
          create: source.items.map((item) =>
            this.toCopiedDesignRecipeItemData(item),
          ),
        },
      } as Prisma.DesignRecipeUncheckedCreateInput,
      include: DESIGN_RECIPE_INCLUDE,
    });
  }

  private async createCopiedSeriesDesignFromRecipe(
    tx: Pick<PrismaService, 'designRecipe' | 'nutritionFoodMapping'>,
    source: RecipeSeriesCopyableRecipe,
    seriesId: string,
    name: string,
    version: number,
    createdBy: string,
    customerDogId?: string | null,
  ) {
    const lifeStage = source.seriesLifeStage;
    const items = await this.toCopiedDesignRecipeItemsFromRecipe(tx, source);

    return tx.designRecipe.create({
      data: {
        name,
        version,
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: mapSeriesLifeStageToScenario(lifeStage),
        nutritionStandard: source.nutritionStandard || 'FEDIAF_2025',
        targetHealthTags: this.normalizeRecipeStringArray(
          source.targetHealthTags,
        ),
        applicableLifeStages: [lifeStage],
        notes: source.description ?? null,
        createdBy,
        totalWeightG: items.reduce((total, item) => total + item.weightG, 0),
        energyDensityKcalPerKg: null,
        calculatedNutrition: {},
        complianceStatus: {},
        assessmentSummary: {},
        missingDataReport: [],
        isCompliant: false,
        reviewStatus: DesignRecipeReviewStatus.NONE,
        reviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        publishedAt: null,
        publishedRecipeId: null,
        publishedRecipeVersion: null,
        revisionOfDesignRecipeId: null,
        revisionBaseRecipeId: null,
        seriesId,
        seriesLifeStage: lifeStage,
        ...(customerDogId ? { customerDogId } : {}),
        items: {
          create: items,
        },
      } as Prisma.DesignRecipeUncheckedCreateInput,
      include: DESIGN_RECIPE_INCLUDE,
    });
  }

  private async toCopiedDesignRecipeItemsFromRecipe(
    tx: Pick<PrismaService, 'nutritionFoodMapping'>,
    source: RecipeSeriesCopyableRecipe,
  ): Promise<Prisma.DesignRecipeItemUncheckedCreateWithoutDesignRecipeInput[]> {
    const items = source.items ?? [];
    const mappingByIngredientId =
      await this.loadPrimaryNutritionFoodMappingByIngredientId(tx, items);

    return items.map((item, index) => {
      const nutritionFoodId =
        item.nutritionFoodId ||
        mappingByIngredientId.get(item.ingredientId) ||
        '';
      if (!nutritionFoodId) {
        throw new BadRequestException(
          `正式食谱明细 ${item.id ?? index + 1} 缺少营养档案，无法复制为设计草稿`,
        );
      }

      const supplementTargets =
        this.normalizeCopiedDesignSupplementTargets(item);
      return {
        ingredientId: item.ingredientId,
        nutritionFoodId,
        weightG: this.resolveRecipeItemDesignWeight(item),
        includeInAssessment: true,
        ratioPercent: item.ratioPercent ?? null,
        preparationMethod: this.sanitizeCopiedPreparationMethod(
          item.preparationMethod,
        ),
        nutrientTargetKey: item.nutrientTargetKey ?? null,
        nutrientTargetValue: item.nutrientTargetValue ?? null,
        ...(supplementTargets.length > 0
          ? { supplementTargets: this.toJsonValue(supplementTargets) }
          : {}),
        ...(Array.isArray(item.supplementAlternatives) &&
        item.supplementAlternatives.length > 0
          ? {
              supplementAlternatives: this.toJsonValue(
                item.supplementAlternatives
                  .map((alternative) => alternative.alternativeIngredientId)
                  .filter(Boolean),
              ),
            }
          : {}),
        sortOrder: item.sortOrder ?? index,
      };
    });
  }

  /**
   * 旧版正式食谱的烹饪方式字段可能是逗号分隔的准备方式ID列表
   * （长度远超设计草稿表列的 100 字符限制），复制时截取为首个
   * 有效片段并限制长度，避免"值超出列长度"错误。
   */
  private sanitizeCopiedPreparationMethod(
    value?: string | null,
  ): string | null {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const firstSegment = trimmed
      .split(',')
      .map((s) => s.trim())
      .find(Boolean);
    const candidate = firstSegment || trimmed;
    return truncatePreparationMethodContent(candidate) || null;
  }

  private resolveRecipeItemDesignWeight(
    item: RecipeSeriesCopyableRecipeItem,
  ): number {
    const exampleWeight = Number(item.exampleWeight);
    if (Number.isFinite(exampleWeight) && exampleWeight > 0) {
      return exampleWeight;
    }

    const ratioPercent = Number(item.ratioPercent);
    if (Number.isFinite(ratioPercent) && ratioPercent > 0) {
      return ratioPercent;
    }

    return 0;
  }

  private async loadPrimaryNutritionFoodMappingByIngredientId(
    tx: Pick<PrismaService, 'nutritionFoodMapping'>,
    items: RecipeSeriesCopyableRecipeItem[],
  ) {
    const ingredientIds = [
      ...new Set(
        items
          .filter((item) => !item.nutritionFoodId)
          .map((item) => item.ingredientId)
          .filter(Boolean),
      ),
    ];
    if (ingredientIds.length === 0) {
      return new Map<string, string>();
    }

    const mappings = await tx.nutritionFoodMapping.findMany({
      where: {
        ingredientId: { in: ingredientIds },
        isPrimary: true,
        nutritionFood: { status: NutritionFoodStatus.VERIFIED },
      },
      select: {
        ingredientId: true,
        nutritionFoodId: true,
      },
    });

    return new Map(
      mappings.map((mapping) => [
        mapping.ingredientId,
        mapping.nutritionFoodId,
      ]),
    );
  }

  private toCopiedDesignRecipeItemData(item: DesignRecipeItemWithFood) {
    const supplementTargets = this.normalizeCopiedDesignSupplementTargets(item);
    return {
      ingredientId: item.ingredientId,
      nutritionFoodId: item.nutritionFoodId,
      weightG: item.weightG,
      includeInAssessment: item.includeInAssessment,
      ratioPercent: item.ratioPercent,
      preparationMethod: item.preparationMethod,
      nutrientTargetKey: item.nutrientTargetKey,
      nutrientTargetValue: item.nutrientTargetValue,
      ...(supplementTargets.length > 0
        ? { supplementTargets: this.toJsonValue(supplementTargets) }
        : {}),
      ...(Array.isArray(item.supplementAlternatives) &&
      item.supplementAlternatives.length > 0
        ? {
            supplementAlternatives: this.toJsonValue(
              item.supplementAlternatives.filter(
                (id): id is string => typeof id === 'string',
              ),
            ),
          }
        : {}),
      sortOrder: item.sortOrder,
    };
  }

  private normalizeRecipeStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.map((entry) => String(entry || '').trim()).filter(Boolean);
  }

  private async loadSeriesStageSourceTemplate(
    tx: Pick<PrismaService, 'designRecipe'>,
    seriesId: string,
    sourceDraftId: string,
  ): Promise<DesignRecipeWithItems> {
    const source = (await tx.designRecipe.findUnique({
      where: { id: sourceDraftId },
      include: DESIGN_RECIPE_INCLUDE,
    })) as unknown as DesignRecipeWithItems | null;

    if (!source) {
      throw new BadRequestException('模板阶段不存在');
    }
    if (source.seriesId !== seriesId) {
      throw new BadRequestException('只能复制同一食谱系列内的阶段');
    }
    // 优先使用该阶段已正式发布的配方作为模板；
    // 若尚未发布（如正在编辑的草稿），直接以源草稿内容作为模板
    const template = this.isPublishedDraft(source)
      ? source
      : ((await this.findPublishedSeriesStageTemplate(tx, source)) ?? source);
    if (!template.items.length) {
      throw new BadRequestException('模板阶段暂无原料，无法复制');
    }

    return template;
  }

  /**
   * 查找某系列某生命阶段最近一次正式发布的食谱。
   * 历史导入的正式食谱可能没有对应的设计草稿，此时用配方本身作为草稿初始内容。
   */
  private async findLatestPublishedRecipeForStage(
    tx: Pick<PrismaService, 'recipe'>,
    seriesId: string,
    lifeStage: string,
  ): Promise<RecipeSeriesCopyableRecipe | null> {
    const recipe = await tx.recipe.findFirst({
      where: {
        seriesId,
        seriesLifeStage: lifeStage,
        status: RecipeStatus.PUBLIC,
      },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!recipe) return null;
    return recipe as unknown as RecipeSeriesCopyableRecipe;
  }

  /**
   * 把正式食谱原料安全复制为设计草稿明细；
   * 个别明细缺少营养档案时，只跳过那一条，其余正常带入。
   */
  private async copyRecipeItemsToDesignSafely(
    tx: Pick<PrismaService, 'nutritionFoodMapping'>,
    recipe: RecipeSeriesCopyableRecipe,
  ): Promise<Prisma.DesignRecipeItemUncheckedCreateWithoutDesignRecipeInput[]> {
    const items = recipe.items ?? [];
    const mappingByIngredientId =
      await this.loadPrimaryNutritionFoodMappingByIngredientId(tx, items);

    const copied: Prisma.DesignRecipeItemUncheckedCreateWithoutDesignRecipeInput[] =
      [];
    for (const [index, item] of items.entries()) {
      const nutritionFoodId =
        item.nutritionFoodId ||
        mappingByIngredientId.get(item.ingredientId) ||
        '';
      if (!nutritionFoodId) {
        continue;
      }
      copied.push({
        ingredientId: item.ingredientId,
        nutritionFoodId,
        weightG: this.resolveRecipeItemDesignWeight(item),
        includeInAssessment: true,
        ratioPercent: item.ratioPercent ?? null,
        preparationMethod: this.sanitizeCopiedPreparationMethod(
          item.preparationMethod,
        ),
        nutrientTargetKey: item.nutrientTargetKey ?? null,
        nutrientTargetValue: item.nutrientTargetValue ?? null,
        sortOrder: item.sortOrder ?? index,
      });
    }
    return copied;
  }

  private async findPublishedSeriesStageTemplate(
    tx: Pick<PrismaService, 'designRecipe'>,
    source: DesignRecipeWithItems,
  ): Promise<DesignRecipeWithItems | null> {
    if (!source.seriesId || !source.seriesLifeStage) {
      return null;
    }

    return (await tx.designRecipe.findFirst({
      where: {
        seriesId: source.seriesId,
        seriesLifeStage: source.seriesLifeStage,
        OR: [
          { status: DesignRecipeStatus.PUBLISHED },
          { publishedRecipeId: { not: null } },
          { publishedAt: { not: null } },
        ],
      },
      include: DESIGN_RECIPE_INCLUDE,
      orderBy: { updatedAt: 'desc' },
    })) as unknown as DesignRecipeWithItems | null;
  }

  async renameSeries(
    seriesId: string,
    dto: RenameRecipeSeriesDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const rawName = dto.name.trim();
    if (!rawName) {
      throw new BadRequestException('请填写系列名称');
    }
    // 改名是设置正式名称：和新建一样按标签 12 字硬上限拦（2026-10-29）
    let name: string;
    try {
      name = assertRecipeNameLength(rawName);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    // 名称会同步到 C 端食谱与标签印制，前置合规校验（2026-12-14 封堵漏口 C）
    const nameComplianceHits = scanForbiddenClaims(name);
    if (nameComplianceHits.length > 0) {
      throw new BadRequestException(
        `食谱名称含禁用表述：${nameComplianceHits.join('、')}，请修改后再保存`,
      );
    }

    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
    });
    if (
      !series ||
      series.status !== RecipeSeriesStatus.ACTIVE ||
      series.deletedAt ||
      !(await this.isSeriesAccessibleByContext(series, context))
    ) {
      throw new NotFoundException(`Recipe series ${seriesId} not found`);
    }

    /**
     * 2026-11-08：产品线的名称已经纳入发布草稿。
     *
     * 小程序 / 旧接口直接改线上名会绕过「发布才上线」，还会让抽屉里的
     * 名称草稿瞬间过期（发布时把旧名字又写回去）。已上线或有草稿的产品线
     * 一律拒绝，提示去后台「产品线发布」改名；未上线的草稿系列仍可直接改。
     */
    const renameDesignMode = series.designMode ?? RecipeDesignMode.CATALOG;
    if (
      renameDesignMode !== RecipeDesignMode.ORDER &&
      (series.businessStatus === RecipeSeriesBusinessStatus.PUBLIC ||
        Boolean(series.releaseDraftUpdatedAt) ||
        Boolean(series.releaseDraft))
    ) {
      throw new BadRequestException(
        '这条产品线的名称已纳入发布草稿，请到后台「产品线发布」抽屉里改名，点「发布这一版」后生效',
      );
    }

    // 合并命名模型：系列名是唯一名字，旗下所有草稿名同步跟随
    //
    // ⚠️ 正式食谱（recipe 表）也必须一起改。
    // 旧实现只改了 series + design_recipe，漏掉 recipe，导致：
    //   · 设计器改完名字，小程序工作台（读 recipe.name）还是旧名
    //   · 而 Web 编辑页又禁止改系列食谱的名字，形成死循环
    // 业务定义：「只有一个名字 —— 系列名」，各阶段食谱名必须与系列名一致。
    // 见 docs/04_Domain_Model_and_Algorithms.md
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.recipeSeries.update({
        where: { id: seriesId },
        data: { name },
      });

      const designs = await tx.designRecipe.findMany({
        where: { seriesId, name: { not: name } },
        select: { id: true },
      });

      for (const design of designs) {
        const version = await this.allocateNextDesignRecipeVersion(tx, name);
        await tx.designRecipe.update({
          where: { id: design.id },
          data: { name, version },
        });
      }

      /**
       * 正式食谱：该系列下**未交付过**的版本行一起改名，保持与系列名一致。
       *
       * ⚠️ **已经交付过的私密食谱不改名**（2026-10-28 修）。
       *
       * 改名此前会连带把**已交付的定制食谱**一起改掉，于是出现
       * 「历史订单里写着鸭肉高蛋白定制餐，点开原料却是兔里脊」——
       * 名字跟着系列走、原料却冻结在交付那一刻，两边对不上。
       * 交付快照（`custom_recipe_delivery_item.content_snapshot`）
       * 里存的是交付当时真实的名字，那才是顾客手里那份的历史。
       *
       * 客户重新改稿重交时，`createOrUpdatePrivateRecipeSnapshot`
       * 会把名字按最新草稿重写一次 —— 所以"改名后重交"仍然生效，
       * 只有"改名但不重交"不会去篡改已经交出去的那一版。
       */
      await tx.recipe.updateMany({
        where: {
          seriesId,
          name: { not: name },
          // 批次交付 / 老单份交付 任一存在 = 已经交到顾客手里了
          deliveryItems: { none: {} },
          deliveries: { none: {} },
        },
        data: { name },
      });

      return updated;
    });
  }

  async deleteSeries(
    seriesId: string,
    dto: DeleteRecipeSeriesDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
      include: {
        designs: true,
      },
    });

    if (
      !series ||
      series.status !== RecipeSeriesStatus.ACTIVE ||
      series.deletedAt ||
      !(await this.isSeriesAccessibleByContext(series, context))
    ) {
      throw new NotFoundException(`Recipe series ${seriesId} not found`);
    }
    if (dto.confirmName !== series.name) {
      throw new BadRequestException('系列名称确认不一致');
    }
    if (!dto.confirmUserVisibleRemoval) {
      throw new BadRequestException('请确认下架用户可见食谱');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.designRecipe.deleteMany({
        where: {
          seriesId,
          status: { not: DesignRecipeStatus.PUBLISHED },
          publishedRecipeId: null,
        },
      });
      await tx.recipe.updateMany({
        where: {
          seriesId,
          status: RecipeStatus.PUBLIC,
        },
        data: {
          status: RecipeStatus.DRAFT,
        },
      });

      return tx.recipeSeries.update({
        where: { id: seriesId },
        data: {
          status: RecipeSeriesStatus.DELETED,
          deletedAt: new Date(),
          deletedBy: context.userId,
        },
      });
    });
  }

  /**
   * 退出刚新建的空白产品线食谱时自动丢弃（2026-12-10）。
   *
   * 仅当同时满足全部安全条件时才清理，避免误删任何已有工作成果：
   * 1. 系列仍处于 ACTIVE / DRAFT 且属于 CATALOG 模式（订单定制绝不自动丢弃）
   * 2. 名下没有任何已入库/已发布 Recipe 或 PUBLISHED 草稿
   * 3. 系列名称未被改过（与新建时的初始临时名一致，且未编辑发布草稿/展示资料）
   * 4. 所有生命阶段草稿均无任何原料、无制作步骤/备注/展示内容
   * 5. 所有生命阶段草稿均未发起过 AI 助手会话
   */
  async discardEmptySeries(
    seriesId: string,
    dto: DiscardEmptyRecipeSeriesDto,
    access: RecipeDesignerAccessInput,
  ): Promise<{ discarded: boolean; reason?: string }> {
    const context = normalizeRecipeDesignerAccessContext(access);
    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
      include: {
        designs: {
          select: {
            id: true,
            status: true,
            publishedRecipeId: true,
            notes: true,
            description: true,
            coverImageUrl: true,
            coverTitle: true,
            sellingPoint: true,
            productionStepsJson: true,
            targetHealthTags: true,
          },
        },
        recipes: {
          select: { id: true },
        },
      },
    });

    if (
      !series ||
      series.status !== RecipeSeriesStatus.ACTIVE ||
      series.deletedAt
    ) {
      return { discarded: false, reason: 'NOT_FOUND' };
    }
    if (!(await this.isSeriesAccessibleByContext(series, context))) {
      throw new NotFoundException(`Recipe series ${seriesId} not found`);
    }
    if (
      (series.designMode ?? RecipeDesignMode.CATALOG) !==
      RecipeDesignMode.CATALOG
    ) {
      return { discarded: false, reason: 'ORDER_DESIGN' };
    }
    if (
      series.businessStatus !== RecipeSeriesBusinessStatus.DRAFT ||
      (series.recipes?.length ?? 0) > 0 ||
      series.designs.some(
        (d) =>
          d.status === DesignRecipeStatus.PUBLISHED ||
          Boolean(d.publishedRecipeId),
      )
    ) {
      return { discarded: false, reason: 'HAS_PUBLISHED_RECIPE' };
    }
    if (series.releaseDraft != null) {
      return { discarded: false, reason: 'HAS_RELEASE_DRAFT' };
    }
    if (
      Boolean(series.coverImageUrl?.trim()) ||
      Boolean(series.coverTitle?.trim()) ||
      Boolean(series.sellingPoint?.trim()) ||
      (series.targetHealthTags?.length ?? 0) > 0
    ) {
      return { discarded: false, reason: 'HAS_PRESENTATION' };
    }

    const currentName = series.name.trim();
    const expectedInitialName = dto?.expectedInitialName?.trim();
    if (expectedInitialName) {
      if (currentName !== expectedInitialName) {
        return { discarded: false, reason: 'RENAMED' };
      }
    } else if (
      !currentName.startsWith('未命名') &&
      !currentName.startsWith('新食谱')
    ) {
      return { discarded: false, reason: 'RENAMED' };
    }

    const hasDraftContent = series.designs.some((d) => {
      const hasProductionSteps = Array.isArray(d.productionStepsJson)
        ? d.productionStepsJson.length > 0
        : Boolean(d.productionStepsJson);
      return (
        Boolean(d.notes?.trim()) ||
        Boolean(d.description?.trim()) ||
        Boolean(d.coverImageUrl?.trim()) ||
        Boolean(d.coverTitle?.trim()) ||
        Boolean(d.sellingPoint?.trim()) ||
        (d.targetHealthTags?.length ?? 0) > 0 ||
        hasProductionSteps
      );
    });
    if (hasDraftContent) {
      return { discarded: false, reason: 'HAS_DRAFT_CONTENT' };
    }

    return this.prisma.$transaction(async (tx) => {
      const freshSeries = await tx.recipeSeries.findUnique({
        where: { id: seriesId },
        select: {
          id: true,
          name: true,
          status: true,
          businessStatus: true,
          deletedAt: true,
          designMode: true,
          releaseDraft: true,
          coverImageUrl: true,
          coverTitle: true,
          sellingPoint: true,
          targetHealthTags: true,
          designs: {
            select: {
              id: true,
              status: true,
              publishedRecipeId: true,
            },
          },
          recipes: {
            select: { id: true },
          },
        },
      });

      if (
        !freshSeries ||
        freshSeries.status !== RecipeSeriesStatus.ACTIVE ||
        freshSeries.deletedAt
      ) {
        return { discarded: false, reason: 'NOT_FOUND' };
      }
      if (
        (freshSeries.designMode ?? RecipeDesignMode.CATALOG) !==
          RecipeDesignMode.CATALOG ||
        freshSeries.businessStatus !== RecipeSeriesBusinessStatus.DRAFT ||
        (freshSeries.recipes?.length ?? 0) > 0 ||
        freshSeries.designs.some(
          (d) =>
            d.status === DesignRecipeStatus.PUBLISHED ||
            Boolean(d.publishedRecipeId),
        )
      ) {
        return { discarded: false, reason: 'HAS_PUBLISHED_RECIPE' };
      }
      if (
        freshSeries.releaseDraft != null ||
        Boolean(freshSeries.coverImageUrl?.trim()) ||
        Boolean(freshSeries.coverTitle?.trim()) ||
        Boolean(freshSeries.sellingPoint?.trim()) ||
        (freshSeries.targetHealthTags?.length ?? 0) > 0
      ) {
        return { discarded: false, reason: 'HAS_PRESENTATION' };
      }
      const freshName = freshSeries.name.trim();
      if (
        expectedInitialName
          ? freshName !== expectedInitialName
          : !freshName.startsWith('未命名') && !freshName.startsWith('新食谱')
      ) {
        return { discarded: false, reason: 'RENAMED' };
      }

      const draftIds = freshSeries.designs.map((d) => d.id);
      if (draftIds.length > 0) {
        const itemCount = await tx.designRecipeItem.count({
          where: { designRecipeId: { in: draftIds } },
        });
        if (itemCount > 0) {
          return { discarded: false, reason: 'HAS_ITEMS' };
        }

        const agentSessionCount =
          typeof tx.recipeDesignAgentSession?.count === 'function'
            ? await tx.recipeDesignAgentSession.count({
                where: { designRecipeId: { in: draftIds } },
              })
            : 0;
        if (agentSessionCount > 0) {
          return { discarded: false, reason: 'HAS_AGENT_ACTIVITY' };
        }
      }

      await tx.designRecipe.deleteMany({
        where: {
          seriesId,
          status: { not: DesignRecipeStatus.PUBLISHED },
          publishedRecipeId: null,
        },
      });
      if (typeof tx.recipeSeriesTaxonomy?.deleteMany === 'function') {
        await tx.recipeSeriesTaxonomy.deleteMany({
          where: { seriesId },
        });
      }
      await tx.recipeSeries.update({
        where: { id: seriesId },
        data: {
          status: RecipeSeriesStatus.DELETED,
          deletedAt: new Date(),
          deletedBy: context.userId,
        },
      });

      return { discarded: true };
    });
  }

  /**
   * ===== 产品线发布 / 更新（2026-10-26 · 发布范围由阶段状态推导）=====
   *
   * 两阶段口径：
   *  1. **阶段入库**：`publishDraft` 把某个生命阶段的设计写成
   *     `Recipe.status=DRAFT`（系列仓库），此时产品线不对外可见；
   *  2. **发布 / 更新**：系列展示资料齐全后，管理员调用 `releaseSeries`：
   *     首次发布取当前全部 READY 阶段（1 个就绪也能发）；
   *     已上线更新只发本次选中的可操作阶段。
   *
   * 展示资料（封面图 / 封面标题 / 卖点 / 目标健康标签）因此挂在**系列**上，
   * 不再要求每个阶段草稿各填一份；封面角标单独存系列角标表，只读回传。
   */
  async getSeriesReleaseReadiness(
    seriesId: string,
    access: RecipeDesignerAccessInput,
  ): Promise<SeriesReleaseReadiness> {
    const context = normalizeRecipeDesignerAccessContext(access);
    const series = await this.loadCatalogSeriesForRelease(seriesId, context);
    const [sources, draftContext] = await Promise.all([
      this.loadSeriesReleaseStageSources(seriesId),
      this.loadSeriesReleaseDraftContext(series),
    ]);
    // 草稿 JSON 还在、但内容已经和线上一致（历史版本 / 别人直接改了线上）：
    // 顺手清掉，别让列表和抽屉永远挂着「有草稿待发布」。
    if (
      draftContext.hasStoredDraft &&
      draftContext.changedFields.length === 0
    ) {
      await clearStaleSeriesReleaseDraft(
        this.prisma,
        seriesId,
        series.releaseDraftUpdatedAt ?? null,
      );
    }
    const autoTagIds = await this.resolveSeriesAutoHealthTagIds(
      sources.recipes,
    );
    const presentation = this.toSeriesReleasePresentation(draftContext);
    if (autoTagIds.length > 0) {
      presentation.targetHealthTags = Array.from(
        new Set([...(presentation.targetHealthTags ?? []), ...autoTagIds]),
      );
    }
    return this.buildSeriesReleaseReadinessForSeries({
      series,
      sources,
      name: draftContext.effective.name,
      presentation,
      taxonomyLinkCount: draftContext.effective.taxonomy.length,
      releaseDraft: draftContext.changedFields.length
        ? {
            updatedAt: draftContext.updatedAt,
            changedFields: draftContext.changedFields,
          }
        : null,
    });
  }

  /**
   * 保存发布草稿（2026-11-08）。
   *
   * - 只写 `release_draft`，顾客端不变；点「发布这一版」才应用；
   * - patch semantics：省略 = 不动，显式 null / 空数组 = 清空；
   * - 草稿最终和线上值一样时直接删草稿，不留空草稿；
   * - 已上线系列不允许把封面图 / 卖点清空（发布时就晚了，提前拦）；
   * - 需求分类按节点反查 kindId，不信任前端传来的 kindId。
   */
  async saveSeriesReleaseDraft(
    seriesId: string,
    dto: SaveSeriesReleaseDraftDto,
    access: RecipeDesignerAccessInput,
  ): Promise<{
    changedFields: SeriesReleaseDraftField[];
    updatedAt: string | null;
    name: string | null;
    presentation: SeriesReleasePresentation;
  }> {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (!isInternalRecipeDesignerRole(context)) {
      throw new BadRequestException('只有员工可以维护产品线发布设置');
    }
    const series = await this.loadCatalogSeriesForRelease(seriesId, context);
    const draftContext = await this.loadSeriesReleaseDraftContext(series);

    /**
     * 乐观锁（2026-11-08）：
     * 保存是「整份 JSON 读改写」，连点或两个人同时改时，后写的会静默覆盖先写的。
     * 前端带上打开抽屉 / 上次保存拿到的 updatedAt，对不上直接 409，让它刷新重来。
     */
    if (
      !isSeriesReleaseDraftExpected(
        dto.expectedUpdatedAt,
        series.releaseDraftUpdatedAt ?? null,
      )
    ) {
      throw new ConflictException(
        '发布草稿已被其他人修改，请刷新后再保存（你的修改还没有丢失，刷新后重填即可）',
      );
    }

    const patch: SeriesReleaseDraftPatch = {};
    if (dto.name !== undefined) {
      const trimmed = String(dto.name ?? '').trim();
      if (!trimmed) {
        throw new BadRequestException('食谱名称不能为空');
      }
      try {
        patch.name = assertRecipeNameLength(trimmed);
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error ? error.message : '食谱名称不合法',
        );
      }
    }
    if (dto.coverImageUrl !== undefined) {
      patch.coverImageUrl = this.normalizeSeriesReleaseText(
        dto.coverImageUrl,
        '封面图地址',
      );
    }
    if (dto.coverTitle !== undefined) {
      patch.coverTitle = this.normalizeSeriesReleaseText(
        dto.coverTitle,
        '封面标题',
        RECIPE_PRESENTATION_LIMITS.coverTitle,
      );
    }
    if (dto.sellingPoint !== undefined) {
      patch.sellingPoint = this.normalizeSeriesReleaseText(
        dto.sellingPoint,
        '一句话卖点',
        RECIPE_PRESENTATION_LIMITS.sellingPoint,
      );
    }

    // 公开产品线（CATALOG）C 端发布字段合规硬校验（2026-12-14 封堵漏口 C）
    const complianceHits = scanForbiddenClaims(
      patch.name,
      patch.sellingPoint,
      patch.coverTitle,
    );
    if (complianceHits.length > 0) {
      throw new BadRequestException(
        `发布文案含禁用表述：${complianceHits.join('、')}，请修改后再保存`,
      );
    }
    if (dto.targetHealthTags !== undefined) {
      patch.targetHealthTags = this.normalizeSeriesReleaseStringList(
        dto.targetHealthTags,
        '目标健康标签',
      );
    }
    if (dto.badgeHealthTagIds !== undefined) {
      /**
       * 角标走和管理端白名单完全相同的校验（2026-11-08 审核补齐）：
       * 之前只查 id 是否存在，草稿里能存「含鸡胸」这类不能上封面的词，
       * 发布时才被别的路径拦下 —— 或者根本没人拦。
       */
      patch.badgeHealthTagIds = await resolveSeriesCoverBadgeIds(
        this.prisma,
        dto.badgeHealthTagIds,
      );
    }
    if (dto.taxonomy !== undefined) {
      /**
       * 归类复用归类页的四条校验：存在 / 启用 / 叶子 / 同分类唯一。
       * 只查存在性会让草稿存进父节点、停用节点，发布后顾客筛选就乱了。
       */
      const nodes = await validateTaxonomyNodeSelection(
        this.prisma,
        dto.taxonomy.map((link) => link.nodeId),
      );
      patch.taxonomy = nodes.map((node) => ({
        kindId: node.kindId,
        nodeId: node.id,
      }));
    }

    const merged = mergeSeriesReleaseDraft(
      draftContext.draft,
      patch,
      draftContext.live,
    );
    const liveCount = await this.prisma.recipe.count({
      where: { seriesId, status: RecipeStatus.PUBLIC },
    });
    const isLive =
      series.businessStatus === RecipeSeriesBusinessStatus.PUBLIC ||
      liveCount > 0;
    if (isLive && !merged.coverImageUrl) {
      throw new BadRequestException('已上线系列不能清空封面图');
    }
    if (isLive && !merged.sellingPoint) {
      throw new BadRequestException('已上线系列不能清空一句话卖点');
    }

    const persisted = await persistSeriesReleaseDraft(
      this.prisma,
      seriesId,
      merged,
      draftContext.live,
      context.userId,
      dto.expectedUpdatedAt,
    );
    const effective =
      persisted.changedFields.length === 0 ? draftContext.live : merged;
    const coverBadges = await this.loadHealthTagNamesByIds(
      effective.badgeHealthTagIds,
    );
    return {
      changedFields: persisted.changedFields,
      updatedAt: persisted.updatedAt ? persisted.updatedAt.toISOString() : null,
      name: effective.name,
      presentation: {
        coverImageUrl: effective.coverImageUrl,
        coverTitle: effective.coverTitle,
        sellingPoint: effective.sellingPoint,
        targetHealthTags: effective.targetHealthTags,
        coverBadges,
        coverBadgeIds: effective.badgeHealthTagIds,
      },
    };
  }

  /**
   * 发布 / 更新整条产品线（管理员）。
   *
   * 先按同一份门槛断言就绪，再在一个事务里：
   *  · **首次发布**（系列还没 PUBLIC）：忽略前端 `stageCodes`，取当前全部
   *    READY 阶段的最新一版（1 个就绪也能发，不要求生命阶段齐全）；
   *  · **已上线更新**：`stageCodes` 省略 = 全部可操作阶段（兼容旧前端），
   *    空数组 = 400，非法 / 不可操作代码 = 400；只把选中阶段的最新 DRAFT
   *    改成 PUBLIC，未选中的待更新阶段保持 DRAFT；
   *  · 每个阶段只处理**最新一版**，更老版本保持原状；
   *  · 门面资料写入「本次选中的目标 + 所有其余 PUBLIC 行」：
   *    选中的目标带 `status: PUBLIC`，其余 PUBLIC 行只刷新门面；
   *  · 系列 `businessStatus` → `PUBLIC`；
   *  · 选中的阶段为空时直接 400，不开事务（只改门面请走保存发布设置）。
   *
   * 返回 `releasedStageCodes` 为本次实际操作的阶段代码；
   * `publishedRecipeCount` 是第一次 DRAFT→PUBLIC 的行数，
   * `updatedRecipeCount` 是两次写入行数之和。
   */
  async releaseSeries(
    seriesId: string,
    access: RecipeDesignerAccessInput,
    options: {
      /** 旧前端仍可能传；2026-11-08 起发布整版，服务层忽略。 */
      stageCodes?: string[];
      /** 乐观锁：发布前前端已 flush 完保存队列，把最后一次草稿时间带上来。 */
      expectedDraftUpdatedAt?: string | null;
    } = {},
  ): Promise<SeriesReleaseResult> {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (context.role !== UserRole.ADMIN) {
      throw new BadRequestException('只有管理员可以发布产品线');
    }

    const series = await this.loadCatalogSeriesForRelease(seriesId, context);
    // 发布前草稿被别人改过 = 409：前端 flush 后的时间对不上就让管理员刷新，
    // 不能拿一份没看过的草稿直接上线。
    if (
      !isSeriesReleaseDraftExpected(
        options.expectedDraftUpdatedAt,
        series.releaseDraftUpdatedAt ?? null,
      )
    ) {
      throw new ConflictException(
        '发布草稿已被其他人修改，请关闭抽屉重新打开后再发布',
      );
    }
    /**
     * 事务里再锁一次：上面的检查到真正写库之间还有窗口，
     * 用条件 updateMany 保证「读到的草稿 = 发出去的草稿」。
     */
    const expectedDraftUpdatedAt =
      options.expectedDraftUpdatedAt === undefined
        ? undefined
        : options.expectedDraftUpdatedAt === null
          ? null
          : new Date(options.expectedDraftUpdatedAt);
    const [sources, draftContext] = await Promise.all([
      this.loadSeriesReleaseStageSources(seriesId),
      this.loadSeriesReleaseDraftContext(series),
    ]);
    const autoTagIds = await this.resolveSeriesAutoHealthTagIds(
      sources.recipes,
    );
    const autoMergedTags = Array.from(
      new Set([
        ...(draftContext.effective.targetHealthTags ?? []),
        ...autoTagIds,
      ]),
    );
    const releasePresentation = this.toSeriesReleasePresentation(draftContext);
    releasePresentation.targetHealthTags = autoMergedTags;
    const readiness = this.buildSeriesReleaseReadinessForSeries({
      series,
      sources,
      name: draftContext.effective.name,
      presentation: releasePresentation,
      taxonomyLinkCount: draftContext.effective.taxonomy.length,
      releaseDraft: draftContext.changedFields.length
        ? {
            updatedAt: draftContext.updatedAt,
            changedFields: draftContext.changedFields,
          }
        : null,
    });
    if (!readiness.ready) {
      throw new BadRequestException(
        readiness.blockers.map((blocker) => blocker.message).join('；'),
      );
    }
    // 临时名（「未命名系列 · 10-21 22:15」）不能上线：它会印在标签上
    const releaseName = String(readiness.name ?? '').trim();
    if (!releaseName || releaseName.startsWith('未命名')) {
      throw new BadRequestException(
        '系列名称还是临时名称，先在发布抽屉里改成正式名称再发布',
      );
    }
    // 存量数据可能绕过保存入口：发布这一道也按标签 12 字上限再拦一次
    try {
      assertRecipeNameLength(releaseName);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : '食谱名称不合法',
      );
    }
    // 公开产品线（CATALOG）发布前合规兜底：防止存量违规名称/卖点/封面标题上线到 C 端
    const releaseComplianceHits = scanForbiddenClaims(
      releaseName,
      readiness.presentation.sellingPoint,
      readiness.presentation.coverTitle,
    );
    if (releaseComplianceHits.length > 0) {
      throw new BadRequestException(
        `发布文案含禁用表述：${releaseComplianceHits.join('、')}，请修改后再发布`,
      );
    }

    /**
     * 2026-11-08：发布 = 把草稿整版发出去，不再让前端挑阶段。
     * 可操作阶段（待发布 + 有更新）全部一起上；一个都没有时，只有
     * 「已上线 + 资料草稿有改动」还能发（纯改封面 / 卖点）。
     */
    const selectedStageCodes = readiness.stages
      .filter((stage) => stage.actionable)
      .map((stage) => stage.stageCode);
    /**
     * 统一以 readiness.canRelease 为总闸（2026-11-08 审核修复）：
     *  · 未上线系列必须至少有一个 READY 阶段——只存资料草稿不能上线；
     *  · 已上线系列可以只发资料草稿（canRelease 已放行这种组合）。
     * 之前只看「有没有阶段或草稿」，会让 DRAFT 系列靠一条草稿被置为 PUBLIC。
     */
    if (!readiness.canRelease) {
      throw new BadRequestException(
        readiness.blockers.length > 0
          ? readiness.blockers.map((blocker) => blocker.message).join('；')
          : readiness.releaseState === 'UNPUBLISHED'
            ? '还没有可发布的阶段，请先完成阶段上线检查'
            : '当前没有待发布的内容',
      );
    }
    if (
      readiness.releaseState === 'UNPUBLISHED' &&
      selectedStageCodes.length === 0
    ) {
      throw new BadRequestException('还没有可发布的阶段，请先完成阶段上线检查');
    }
    const selectedStageCodeSet = new Set(selectedStageCodes);

    /**
     * 只发布选中阶段的最新一版：未选中的阶段（含其它待更新阶段）保持原状。
     * 未选中的 PUBLIC 行会在第二个 updateMany 里只刷新门面资料。
     */
    const releaseTargets = this.pickSeriesReleasePublishTargets(
      sources.recipes,
    ).filter((recipe) => {
      const stage = this.resolveSeriesReleaseRecipeStage(recipe);
      return stage !== null && selectedStageCodeSet.has(stage);
    });
    const releaseTargetIds = releaseTargets.map((recipe) => recipe.id);

    // 兜底校验待上架阶段食谱的 C 端 description，防止历史/手改违规描述随上架透出
    const releaseTargetDescriptions = releaseTargets
      .map((recipe) =>
        typeof (recipe as { description?: unknown }).description === 'string'
          ? (recipe as { description: string }).description
          : undefined,
      )
      .filter((desc): desc is string => Boolean(desc && desc.trim()));
    const releaseDescriptionHits = scanForbiddenClaims(
      ...releaseTargetDescriptions,
    );
    if (releaseDescriptionHits.length > 0) {
      throw new BadRequestException(
        `发布文案含禁用表述：${releaseDescriptionHits.join('、')}，请修改后再发布`,
      );
    }

    // 整系列发布是真正的「上架」按钮，必须和阶段发布同一道成本闸（2026-11-07）。
    // 只在阶段发布时拦，会漏掉所有「之前就绪、这次一起发」的阶段。
    await this.assertSeriesReleaseTargetsHaveCost(releaseTargetIds);

    // 门面按「草稿 ?? 线上」的生效值写；自动标签（低脂/单一蛋白）并入后再落库。
    const effective = {
      ...draftContext.effective,
      targetHealthTags: autoMergedTags,
    };
    const presentationData = this.buildSeriesPresentationUpdateData({
      coverImageUrl: effective.coverImageUrl,
      coverTitle: effective.coverTitle,
      sellingPoint: effective.sellingPoint,
      targetHealthTags: effective.targetHealthTags,
    });
    const appliedDraftFields = [...draftContext.changedFields];

    return this.prisma.$transaction(async (tx) => {
      const publishedRecipes = await tx.recipe.updateMany({
        where: {
          id: { in: releaseTargetIds },
          seriesId,
          status: RecipeStatus.DRAFT,
        },
        data: { ...presentationData, status: RecipeStatus.PUBLIC },
      });
      const refreshedRecipes = await tx.recipe.updateMany({
        where: {
          seriesId,
          status: RecipeStatus.PUBLIC,
          id: { notIn: releaseTargetIds },
        },
        data: presentationData,
      });

      /**
       * 健康标签同步到关联表（2026-11-19）。
       *
       * 顾客端筛选读的是 `recipe_health_tag_assignment`，不是系列上的数组。
       * 之前发布只把标签写进食谱的旧 JSON 列（已删），筛选一直读不到；
       * 现在按「草稿 ?? 线上」的生效标签，整体覆盖该系列所有已发布版本。
       */
      // 发布后的 PUBLIC 集合 = 本次选中的 DRAFT（马上变 PUBLIC）+ 其它已 PUBLIC 行。
      // 直接用发布前已经加载好的 sources.recipes 算，避免事务里再查一次。
      const publishedIds = sources.recipes
        .filter(
          (recipe) =>
            recipe.status === RecipeStatus.PUBLIC ||
            releaseTargetIds.includes(recipe.id),
        )
        .map((recipe) => recipe.id);
      if (publishedIds.length > 0) {
        await tx.recipeHealthTagAssignment.deleteMany({
          where: { recipeId: { in: publishedIds } },
        });
        const healthTagIds = [
          ...new Set(
            (effective.targetHealthTags ?? []).filter(
              (tag): tag is string =>
                typeof tag === 'string' && tag.trim().length > 0,
            ),
          ),
        ];
        if (healthTagIds.length > 0) {
          await tx.recipeHealthTagAssignment.createMany({
            data: publishedIds.flatMap((recipeId) =>
              healthTagIds.map((healthTagId) => ({ recipeId, healthTagId })),
            ),
            skipDuplicates: true,
          });
        }
      }

      // 草稿一次性落到系列上，顺手把草稿清空。
      const seriesUpdateData = {
        businessStatus: RecipeSeriesBusinessStatus.PUBLIC,
        name: effective.name ?? series.name,
        coverImageUrl: effective.coverImageUrl,
        coverTitle: effective.coverTitle,
        sellingPoint: effective.sellingPoint,
        targetHealthTags: effective.targetHealthTags,
        releaseDraft: Prisma.DbNull,
        releaseDraftUpdatedAt: null,
        releaseDraftUpdatedBy: null,
      };
      let updatedSeries: RecipeSeries;
      if (expectedDraftUpdatedAt === undefined) {
        updatedSeries = await tx.recipeSeries.update({
          where: { id: seriesId },
          data: seriesUpdateData,
        });
      } else {
        const locked = await tx.recipeSeries.updateMany({
          where: {
            id: seriesId,
            releaseDraftUpdatedAt: expectedDraftUpdatedAt,
          },
          data: seriesUpdateData,
        });
        if (locked.count === 0) {
          throw new ConflictException(
            '发布草稿已被其他人修改，请关闭抽屉重新打开后再发布',
          );
        }
        const refreshed = await tx.recipeSeries.findUnique({
          where: { id: seriesId },
        });
        if (!refreshed) {
          throw new NotFoundException(`Recipe series ${seriesId} not found`);
        }
        updatedSeries = refreshed;
      }

      /**
       * 改名必须同步到已上线食谱（2026-11-08 审核修复）。
       *
       * 发布只写 `recipe_series.name` 时，顾客首页 / 详情读的还是每条
       * `recipe.name`，改名等于没生效。这里复用 renameSeries 的口径：
       * 未交付过的版本行一起改名；**已交付的私密食谱不动**（交付快照里
       * 才是顾客手里那份的历史）。
       */
      if (
        effective.name &&
        effective.name !== String(series.name ?? '').trim()
      ) {
        const designsToRename = await tx.designRecipe.findMany({
          where: { seriesId, name: { not: effective.name } },
          select: { id: true },
        });
        for (const design of designsToRename) {
          const version = await this.allocateNextDesignRecipeVersion(
            tx,
            effective.name,
          );
          await tx.designRecipe.update({
            where: { id: design.id },
            data: { name: effective.name, version },
          });
        }
        await tx.recipe.updateMany({
          where: {
            seriesId,
            name: { not: effective.name },
            deliveryItems: { none: {} },
            deliveries: { none: {} },
          },
          data: { name: effective.name },
        });
      }

      /**
       * 只覆盖管理员真正动过的关系表（2026-11-08 审核修复）。
       *
       * 之前只要有任何草稿字段就整组删了重建角标 / 归类：只改卖点时，
       * 这里会把别人刚改过的角标归类读旧值写回去。现在按字段判断。
       */
      if (appliedDraftFields.includes('coverBadges')) {
        // 角标：整体覆盖成草稿里的那组（顺序即展示顺序）
        await tx.recipeSeriesCoverBadge.deleteMany({ where: { seriesId } });
        if (effective.badgeHealthTagIds.length > 0) {
          await tx.recipeSeriesCoverBadge.createMany({
            data: effective.badgeHealthTagIds.map((healthTagId, index) => ({
              seriesId,
              healthTagId,
              sortOrder: index,
            })),
            skipDuplicates: true,
          });
        }
      }
      if (appliedDraftFields.includes('taxonomy')) {
        // 需求分类：一个维度一个节点，整体覆盖
        await tx.recipeSeriesTaxonomy.deleteMany({ where: { seriesId } });
        if (effective.taxonomy.length > 0) {
          await tx.recipeSeriesTaxonomy.createMany({
            data: effective.taxonomy.map((link) => ({
              seriesId,
              kindId: link.kindId,
              nodeId: link.nodeId,
            })),
            skipDuplicates: true,
          });
        }
      }

      return {
        seriesId,
        name: updatedSeries.name,
        businessStatus: updatedSeries.businessStatus,
        releasedStageCodes: selectedStageCodes,
        publishedRecipeCount: publishedRecipes.count,
        updatedRecipeCount: publishedRecipes.count + refreshedRecipes.count,
        appliedDraftFields,
        releasedAt: updatedSeries.updatedAt,
      };
    });
  }

  /**
   * 下架整条产品线（管理员）。
   *
   * 只改状态，不删除任何数据：
   *  · 该系列所有 `Recipe.status=PUBLIC` → `DRAFT`（旧版本也一起变草稿，
   *    避免下架后还有任意历史版本被前台当成公开食谱）；
   *  · 系列 `businessStatus` → `DRAFT`；
   *  · 设计稿、版本历史、发布记录全部保留，之后仍可重新发布。
   *
   * 权限 / 可见性复用发布接口的系列加载（不可见 → 404，订单系列 → 400）。
   */
  async unpublishSeries(
    seriesId: string,
    access: RecipeDesignerAccessInput,
  ): Promise<SeriesUnpublishResult> {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (context.role !== UserRole.ADMIN) {
      throw new BadRequestException('只有管理员可以下架产品线');
    }

    await this.loadCatalogSeriesForRelease(seriesId, context);

    return this.prisma.$transaction(async (tx) => {
      const unpublishedRecipes = await tx.recipe.updateMany({
        where: {
          seriesId,
          status: RecipeStatus.PUBLIC,
        },
        data: {
          status: RecipeStatus.DRAFT,
        },
      });

      const updatedSeries = await tx.recipeSeries.update({
        where: { id: seriesId },
        data: { businessStatus: RecipeSeriesBusinessStatus.DRAFT },
      });

      return {
        seriesId,
        name: updatedSeries.name,
        businessStatus: updatedSeries.businessStatus,
        releaseState: 'UNPUBLISHED' as const,
        unpublishedRecipeCount: unpublishedRecipes.count,
        remainingPublicRecipeCount: 0,
        unpublishedAt: updatedSeries.updatedAt,
      };
    });
  }

  /**
   * 发布相关接口共用的系列加载：
   * 只允许 ACTIVE、未删除、当前用户有权限的**产品线（CATALOG）**系列。
   * 订单设计系列走订单交付流程，这里直接 400。
   */
  private async loadCatalogSeriesForRelease(
    seriesId: string,
    context: RecipeDesignerAccessContext,
  ): Promise<RecipeSeries> {
    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
    });
    if (
      !series ||
      series.status !== RecipeSeriesStatus.ACTIVE ||
      series.deletedAt ||
      !(await this.isSeriesAccessibleByContext(series, context))
    ) {
      throw new NotFoundException(`Recipe series ${seriesId} not found`);
    }

    if (series.designMode === RecipeDesignMode.ORDER) {
      throw new BadRequestException(
        '订单定制系列不适用产品线分阶段发布，请从订单设计流程交付',
      );
    }

    return series;
  }

  private async loadSeriesReleaseStageSources(seriesId: string) {
    const [recipes, designs] = await Promise.all([
      this.prisma.recipe.findMany({
        where: {
          seriesId,
          status: { in: [RecipeStatus.DRAFT, RecipeStatus.PUBLIC] },
        },
        select: SERIES_RELEASE_RECIPE_SELECT,
        orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.designRecipe.findMany({
        where: { seriesId },
        select: SERIES_RELEASE_DESIGN_SELECT,
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    return { recipes, designs };
  }

  /**
   * 发布草稿上下文（2026-11-08）。
   *
   * 实现抽到 `series-release-draft.store.ts`：抽屉、保存、发布、归类页、
   * 列表标记共用同一份口径，避免各处自己拼「草稿 ?? 线上」。
   */
  private async loadSeriesReleaseDraftContext(
    series: Pick<
      RecipeSeries,
      | 'id'
      | 'name'
      | 'coverImageUrl'
      | 'coverTitle'
      | 'sellingPoint'
      | 'targetHealthTags'
      | 'releaseDraft'
      | 'releaseDraftUpdatedAt'
    >,
  ): Promise<SeriesReleaseDraftContext> {
    return loadSeriesReleaseDraftContext(this.prisma, series);
  }

  /** 角标 id → 名称，按传入顺序返回（未找到的静默丢弃）。 */
  private async loadHealthTagNamesByIds(ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.recipeHealthTag.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row.name]));
    return ids
      .map((id) => byId.get(id))
      .filter((name): name is string => Boolean(name));
  }

  /** 生效值 → 发布抽屉 / 门槛用的展示资料（角标已是名称）。 */

  /**
   * 发布时自动打标（2026-11-20）。
   *
   * 只算两项，且都是确定性代码、不调用模型：
   *  · 低脂：按法规湿基脂肪门槛；
   *  · 单一动物蛋白：整道菜的动物蛋白种类 = 1（鸡蛋算一种，补剂/矿物质不算）。
   * 易消化仍由运营手动勾选，不在这里自动加。
   *
   * 结果和手动标签合并后一起过门禁、一起写关联表。
   */
  private async resolveSeriesAutoHealthTagIds(
    recipes: SeriesReleaseRecipeRecord[],
  ): Promise<string[]> {
    const base = this.pickSeriesAutoTagBaseRecipe(recipes);
    if (!base) return [];
    const tags = await this.prisma.recipeHealthTag.findMany({
      where: { name: { in: ['低脂', '单一动物蛋白'] } },
      select: { id: true, name: true },
    });
    const idByName = new Map(tags.map((tag) => [tag.name, tag.id]));
    const result: string[] = [];
    const lowFatId = idByName.get('低脂');
    if (lowFatId && this.passesLowFatClaim(base.nutritionDetailedData)) {
      result.push(lowFatId);
    }
    const singleProteinId = idByName.get('单一动物蛋白');
    if (singleProteinId && this.isSingleAnimalProtein(base.items)) {
      result.push(singleProteinId);
    }
    return result;
  }

  /** 取基准配方：成犬/高活动优先，同阶段取最新版本。 */
  private pickSeriesAutoTagBaseRecipe(
    recipes: SeriesReleaseRecipeRecord[],
  ): SeriesReleaseRecipeRecord | undefined {
    return [...recipes].sort((left, right) => {
      const leftPriority =
        SERIES_AUTO_TAG_STAGE_PRIORITY[left.seriesLifeStage ?? ''] ?? 99;
      const rightPriority =
        SERIES_AUTO_TAG_STAGE_PRIORITY[right.seriesLifeStage ?? ''] ?? 99;
      if (leftPriority !== rightPriority) return leftPriority - rightPriority;
      return (right.version ?? 0) - (left.version ?? 0);
    })[0];
  }

  /** 「低脂」法规门槛：湿基脂肪 = 干物质脂肪% × (1 − 水分%)。 */
  private passesLowFatClaim(nutritionDetailedData: unknown): boolean {
    const detailed = (nutritionDetailedData as any) || {};
    const nutrition = detailed.summary || detailed;
    const moisture = Number(nutrition?.moisture_pct);
    const fatDm = Number(nutrition?.fat_dm_pct);
    if (
      !Number.isFinite(moisture) ||
      !Number.isFinite(fatDm) ||
      moisture <= 0
    ) {
      return false;
    }
    const fatWet = fatDm * (1 - moisture / 100);
    const limit = moisture < 20 ? 9 : moisture <= 65 ? 7 : 4;
    return fatWet <= limit;
  }

  /**
   * 动物蛋白种类 = 1。
   *
   * 只数 FOOD 原料；补剂、维生素、矿物质不算。
   * 命名规则与「主蛋白」「避开」共用同一套物种识别。
   */
  private isSingleAnimalProtein(
    items: SeriesReleaseRecipeRecord['items'],
  ): boolean {
    const species = new Set<string>();
    for (const item of items ?? []) {
      const ingredient = item?.ingredient;
      if (!ingredient?.name) continue;
      if (ingredient.type && ingredient.type !== 'FOOD') continue;
      const classified = this.classifyAnimalProteinSpecies(ingredient.name);
      if (classified) species.add(classified);
    }
    return species.size === 1;
  }

  /** 物种识别：先判蛋/火鸡，避免「鸡蛋」被算成鸡、「火鸡」被算成鸡。 */
  private classifyAnimalProteinSpecies(name: string): string | null {
    if (!name) return null;
    if (
      name.includes('羊肚菌') ||
      name.includes('牛磺酸') ||
      name.includes('鱼腥草')
    ) {
      return null;
    }
    if (name.includes('蛋')) return '蛋';
    if (name.includes('火鸡')) return '火鸡';
    if (name.includes('鸡')) return '鸡';
    if (name.includes('鸭')) return '鸭';
    if (name.includes('鹅')) return '鹅';
    if (name.includes('牛')) return '牛';
    if (name.includes('猪')) return '猪';
    if (name.includes('羊')) return '羊';
    if (name.includes('兔')) return '兔';
    if (name.includes('鹿')) return '鹿';
    if (
      name.includes('三文鱼') ||
      name.includes('鳕鱼') ||
      name.includes('青花鱼') ||
      name.includes('沙丁鱼') ||
      name.includes('龙利鱼') ||
      name.includes('鲈鱼') ||
      name.includes('鱼')
    ) {
      return '鱼';
    }
    if (name.includes('贝') || name.includes('虾') || name.includes('蟹')) {
      return '贝类';
    }
    if (name.includes('奶')) return '奶';
    return null;
  }

  private toSeriesReleasePresentation(context: {
    effective: SeriesReleaseDraftPayload;
    changedFields: SeriesReleaseDraftField[];
    badgeNames?: string[];
  }): SeriesReleasePresentation {
    return {
      coverImageUrl: context.effective.coverImageUrl,
      coverTitle: context.effective.coverTitle,
      sellingPoint: context.effective.sellingPoint,
      targetHealthTags: context.effective.targetHealthTags,
      coverBadges: context.badgeNames ?? [],
      coverBadgeIds: context.effective.badgeHealthTagIds,
    };
  }

  private buildSeriesReleaseReadinessForSeries(params: {
    series: Pick<RecipeSeries, 'id' | 'designMode' | 'businessStatus'>;
    sources: {
      recipes: SeriesReleaseRecipeRecord[];
      designs: SeriesReleaseDesignRecord[];
    };
    presentation: SeriesReleasePresentation;
    name?: string | null;
    taxonomyLinkCount?: number;
    releaseDraft?: {
      updatedAt: Date | null;
      changedFields: SeriesReleaseDraftField[];
    } | null;
  }): SeriesReleaseReadiness {
    const { series, sources, presentation } = params;
    return buildSeriesReleaseReadiness({
      seriesId: series.id,
      designMode: series.designMode ?? RecipeDesignMode.CATALOG,
      businessStatus: series.businessStatus,
      name: params.name,
      presentation,
      taxonomyLinkCount: params.taxonomyLinkCount,
      releaseDraft: params.releaseDraft
        ? {
            updatedAt: params.releaseDraft.updatedAt,
            changedFields: params.releaseDraft.changedFields,
          }
        : null,
      stages: this.buildSeriesReleaseStageSnapshots(
        sources.recipes,
        sources.designs,
      ),
    });
  }

  /**
   * 门面资料写入规则（保存发布设置与发布共用）：
   *  · 封面图 / 一句话卖点必写（null 也会写入，调用方负责拦截已上线清空）；
   *  · 封面标题只在系列值非空时写，避免清掉旧食谱行上的历史值；
   *  · 目标健康标签只在系列值非空时写，为空时保留食谱原值。
   */
  private buildSeriesPresentationUpdateData(
    series: Pick<
      RecipeSeries,
      'coverImageUrl' | 'coverTitle' | 'sellingPoint' | 'targetHealthTags'
    >,
  ): Prisma.RecipeUpdateManyMutationInput {
    const coverTitle = this.normalizeSeriesReleaseText(
      series.coverTitle,
      '封面标题',
      RECIPE_PRESENTATION_LIMITS.coverTitle,
    );
    return {
      coverImageUrl: this.normalizeSeriesReleaseText(
        series.coverImageUrl,
        '封面图地址',
      ),
      sellingPoint: this.normalizeSeriesReleaseText(
        series.sellingPoint,
        '一句话卖点',
        RECIPE_PRESENTATION_LIMITS.sellingPoint,
      ),
      ...(coverTitle ? { coverTitle } : {}),
    };
  }

  /**
   * 逐阶段整理系列仓库现状：
   *  · EMPTY  → 既没有设计稿，也没有阶段食谱；
   *  · DRAFT  → 只有设计稿，还没写进系列仓库；
   *  · READY  → 已有 `Recipe.status=DRAFT`，可随系列发布；
   *  · PUBLIC → 已有 `Recipe.status=PUBLIC`。
   *
   * 「旧 PUBLIC + 新 DRAFT」时状态仍保持 PUBLIC（兼容老前端），但同时给出：
   *  · latestRecipeVersion    最新一版的版本号（可能是 DRAFT）；
   *  · publishedRecipeVersion 最近一次 PUBLIC 的版本号；
   *  · hasPendingUpdate=true  表示有一版更新的草稿等待发布。
   */
  private buildSeriesReleaseStageSnapshots(
    recipes: SeriesReleaseRecipeRecord[],
    designs: SeriesReleaseDesignRecord[],
  ): SeriesReleaseStageSnapshot[] {
    return ORDERED_RECIPE_SERIES_LIFE_STAGES.map((lifeStage) => {
      const stageRecipes = recipes.filter(
        (recipe) => this.resolveSeriesReleaseRecipeStage(recipe) === lifeStage,
      );
      const publishedRecipe = this.pickLatestSeriesReleaseRecipe(
        stageRecipes.filter((recipe) => recipe.status === RecipeStatus.PUBLIC),
      );
      const warehouseDraftRecipe = this.pickLatestSeriesReleaseRecipe(
        stageRecipes.filter((recipe) => recipe.status === RecipeStatus.DRAFT),
      );
      const latestRecipe =
        this.pickLatestSeriesReleaseRecipe(stageRecipes) ?? null;
      const stageDesigns = designs.filter(
        (design) => design.seriesLifeStage === lifeStage,
      );
      // 可编辑草稿 = 还没发布、没归档的设计稿；后台用它的 id 直接打开编辑器。
      const editableDesign = stageDesigns.find(
        (design) =>
          design.status !== DesignRecipeStatus.PUBLISHED &&
          design.status !== DesignRecipeStatus.ARCHIVED &&
          !design.publishedRecipeId &&
          !design.publishedAt,
      );

      const status: SeriesReleaseStageStatus = publishedRecipe
        ? 'PUBLIC'
        : warehouseDraftRecipe
          ? 'READY'
          : stageDesigns.length > 0
            ? 'DRAFT'
            : 'EMPTY';

      const hasPendingUpdate = Boolean(
        latestRecipe &&
        publishedRecipe &&
        latestRecipe.status === RecipeStatus.DRAFT &&
        this.isSeriesReleaseRecipeNewer(latestRecipe, publishedRecipe),
      );

      return {
        stageCode: lifeStage,
        label: SERIES_LIFE_STAGE_LABELS[lifeStage],
        status,
        latestRecipeId: latestRecipe?.recipeId ?? null,
        latestRecipeVersion: latestRecipe?.version ?? null,
        publishedRecipeVersion: publishedRecipe?.version ?? null,
        hasPendingUpdate,
        designDraftId: editableDesign?.id ?? null,
      };
    });
  }

  /**
   * 阶段食谱归属：优先 `seriesLifeStage`；历史导入数据可能只有
   * `applicableLifeStages`，此时取第一个合法阶段，避免整阶段被判成 EMPTY。
   */
  private resolveSeriesReleaseRecipeStage(
    recipe: Pick<
      SeriesReleaseRecipeRecord,
      'seriesLifeStage' | 'applicableLifeStages'
    >,
  ): RecipeSeriesLifeStage | null {
    const orderedStages = ORDERED_RECIPE_SERIES_LIFE_STAGES as string[];
    const direct = recipe.seriesLifeStage;
    if (direct && orderedStages.includes(direct)) {
      return direct as RecipeSeriesLifeStage;
    }

    const applicable = Array.isArray(recipe.applicableLifeStages)
      ? recipe.applicableLifeStages
      : [];
    const matched = applicable.find(
      (stage): stage is string =>
        typeof stage === 'string' && orderedStages.includes(stage),
    );
    return (matched as RecipeSeriesLifeStage | undefined) ?? null;
  }

  /**
   * 阶段食谱排序：版本号越大越新；同一版本号（例如换成了新的 recipeId）
   * 用行 id 兜底，保证结果稳定、可比较。
   */
  private compareSeriesReleaseRecipeOrder(
    left: Pick<SeriesReleaseRecipeRecord, 'id' | 'version'>,
    right: Pick<SeriesReleaseRecipeRecord, 'id' | 'version'>,
  ): number {
    const byVersion = (right.version ?? 0) - (left.version ?? 0);
    if (byVersion !== 0) {
      return byVersion;
    }
    return String(right.id).localeCompare(String(left.id));
  }

  private isSeriesReleaseRecipeNewer(
    candidate: Pick<SeriesReleaseRecipeRecord, 'id' | 'version'>,
    baseline: Pick<SeriesReleaseRecipeRecord, 'id' | 'version'>,
  ): boolean {
    return this.compareSeriesReleaseRecipeOrder(candidate, baseline) < 0;
  }

  private pickLatestSeriesReleaseRecipe<
    T extends Pick<SeriesReleaseRecipeRecord, 'id' | 'version'>,
  >(recipes: T[]): T | null {
    if (recipes.length === 0) {
      return null;
    }
    return [...recipes].sort((left, right) =>
      this.compareSeriesReleaseRecipeOrder(left, right),
    )[0];
  }

  /**
   * 重新发布只处理每个阶段的**最新一版**：
   *  · 最新是 DRAFT → 本次发布它；
   *  · 最新是 PUBLIC → 只刷新展示资料；
   *  · 更老版本不在这里，保持原状（旧 PUBLIC 可以继续是 PUBLIC）。
   *
   * 无法归属到固定生命阶段的历史数据按 recipeId 分组，
   * 避免系列里存在永远发不出去的阶段食谱。
   */
  private pickSeriesReleasePublishTargets(
    recipes: SeriesReleaseRecipeRecord[],
  ): SeriesReleaseRecipeRecord[] {
    const latestByGroup = new Map<string, SeriesReleaseRecipeRecord>();
    for (const recipe of recipes) {
      const stage = this.resolveSeriesReleaseRecipeStage(recipe);
      const key = stage ? `stage:${stage}` : `recipe:${recipe.recipeId}`;
      const current = latestByGroup.get(key);
      if (!current || this.isSeriesReleaseRecipeNewer(recipe, current)) {
        latestByGroup.set(key, recipe);
      }
    }
    return [...latestByGroup.values()];
  }

  /**
   * 发布设置里的文本字段：trim 后空串按 null 保存，
   * 长度按数据库 VarChar 限制在服务层再校验一次（DTO 之外还有内部调用）。
   */
  private normalizeSeriesReleaseText(
    value: unknown,
    label: string,
    maxLength?: number,
  ): string | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== 'string') {
      throw new BadRequestException(`${label}必须是字符串`);
    }
    const text = value.trim();
    if (maxLength !== undefined && text.length > maxLength) {
      throw new BadRequestException(`${label}不能超过${maxLength}个字符`);
    }
    return text.length > 0 ? text : null;
  }

  private normalizeSeriesReleaseStringList(
    value: unknown,
    label: string,
  ): string[] {
    if (!Array.isArray(value)) {
      throw new BadRequestException(`${label}必须是字符串数组`);
    }
    const entries: string[] = [];
    for (const entry of value) {
      if (typeof entry !== 'string') {
        throw new BadRequestException(`${label}必须是字符串数组`);
      }
      const text = entry.trim();
      if (text && !entries.includes(text)) {
        entries.push(text);
      }
    }
    return entries;
  }

  /**
   * 当前页每个系列的「有草稿待发布」真实标记（2026-11-08）。
   *
   * 角标 / 归类一次查齐，避免 N+1；草稿已被线上改动追平的顺手清掉，
   * 不然列表会一直显示一个永远发不出去的「有草稿待发布」。
   */
  private async resolveSeriesHasReleaseDraftMap(
    records: RecipeSeriesWorkbenchRecord[],
  ): Promise<{ map: Map<string, boolean>; cleared: number }> {
    const result = new Map<string, boolean>();
    const candidates = records.filter(
      (record) => record.releaseDraftUpdatedAt || record.releaseDraft,
    );
    if (candidates.length === 0) return { map: result, cleared: 0 };

    const ids = candidates.map((record) => record.id);
    const [badgeRows, taxonomyRows] = await Promise.all([
      this.prisma.recipeSeriesCoverBadge.findMany({
        where: { seriesId: { in: ids } },
        select: { seriesId: true, healthTagId: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.recipeSeriesTaxonomy.findMany({
        where: { seriesId: { in: ids } },
        select: { seriesId: true, kindId: true, nodeId: true },
      }),
    ]);
    const badgesBySeries = new Map<string, string[]>();
    for (const row of badgeRows) {
      const list = badgesBySeries.get(row.seriesId) ?? [];
      list.push(row.healthTagId);
      badgesBySeries.set(row.seriesId, list);
    }
    const taxonomyBySeries = new Map<
      string,
      Array<{ kindId: string; nodeId: string }>
    >();
    for (const row of taxonomyRows) {
      const list = taxonomyBySeries.get(row.seriesId) ?? [];
      list.push({ kindId: row.kindId, nodeId: row.nodeId });
      taxonomyBySeries.set(row.seriesId, list);
    }

    const staleDrafts: Array<{ id: string; updatedAt: Date | string | null }> =
      [];
    for (const record of candidates) {
      if (!record.releaseDraft) {
        result.set(record.id, false);
        staleDrafts.push({
          id: record.id,
          updatedAt: record.releaseDraftUpdatedAt ?? null,
        });
        continue;
      }
      const live = buildSeriesReleaseLiveValues({
        name: record.name,
        coverImageUrl: record.coverImageUrl ?? null,
        coverTitle: record.coverTitle ?? null,
        sellingPoint: record.sellingPoint ?? null,
        targetHealthTags: Array.isArray(record.targetHealthTags)
          ? (record.targetHealthTags as string[])
          : [],
        badgeHealthTagIds: badgesBySeries.get(record.id) ?? [],
        taxonomy: taxonomyBySeries.get(record.id) ?? [],
      });
      const draft = parseSeriesReleaseDraft(record.releaseDraft);
      if (!draft.name) draft.name = live.name;
      const resolved = resolveSeriesReleaseDraftApplied(draft, live);
      const hasDraft = resolved.fields.length > 0;
      result.set(record.id, hasDraft);
      if (!hasDraft) {
        staleDrafts.push({
          id: record.id,
          updatedAt: record.releaseDraftUpdatedAt ?? null,
        });
      }
    }

    // 条件清理：期间别人刚写了新草稿（时间戳变了）就不要清掉它
    for (const stale of staleDrafts) {
      await clearStaleSeriesReleaseDraft(
        this.prisma,
        stale.id,
        stale.updatedAt,
      );
    }
    return { map: result, cleared: staleDrafts.length };
  }

  private async loadSeriesWorkbenchSummary(
    visibilityWhere: Prisma.RecipeSeriesWhereInput,
  ) {
    const rows = await this.prisma.recipeSeries.findMany({
      where: visibilityWhere,
      select: {
        id: true,
        name: true,
        designMode: true,
        businessStatus: true,
        coverImageUrl: true,
        sellingPoint: true,
        releaseDraft: true,
        releaseDraftUpdatedAt: true,
        taxonomyLinks: { select: { nodeId: true } },
        recipes: {
          select: {
            recipeId: true,
            seriesLifeStage: true,
            status: true,
          },
        },
        designs: {
          select: {
            id: true,
            seriesLifeStage: true,
            status: true,
            publishedRecipeId: true,
            publishedAt: true,
            _count: { select: { items: true } },
          },
        },
      },
    });

    let catalogTotal = 0;
    let publicCount = 0;
    let hasReleaseDraftCount = 0;
    let draftCount = 0;
    let needsFixCount = 0;
    let noCoverCount = 0;
    let unclassifiedCount = 0;
    let tempNameCount = 0;
    let privateCustomCount = 0;
    let orderCount = 0;

    for (const row of rows) {
      const mode = row.designMode ?? RecipeDesignMode.CATALOG;
      if (mode === RecipeDesignMode.ORDER) {
        orderCount += 1;
        continue;
      }
      if (row.businessStatus === RecipeSeriesBusinessStatus.PRIVATE_CUSTOM) {
        privateCustomCount += 1;
        continue;
      }

      catalogTotal += 1;
      if (row.businessStatus === RecipeSeriesBusinessStatus.PUBLIC) {
        publicCount += 1;
      } else {
        draftCount += 1;
      }

      const presentation = resolveEffectiveSeriesWorkbenchPresentation({
        name: row.name,
        businessStatus: row.businessStatus,
        designMode: mode,
        coverImageUrl: row.coverImageUrl,
        sellingPoint: row.sellingPoint,
        releaseDraft: row.releaseDraft,
        liveTaxonomyNodeIds: row.taxonomyLinks.map((link) => link.nodeId),
      });

      const hasNoCover = !presentation.coverImageUrl;
      const isUnclassified = presentation.taxonomyNodeIds.length === 0;
      const isTempName = presentation.isTemporaryName;
      if (hasNoCover) noCoverCount += 1;
      if (isUnclassified) unclassifiedCount += 1;
      if (isTempName) tempNameCount += 1;
      if (
        hasNoCover ||
        isUnclassified ||
        isTempName ||
        presentation.missingFields.length > 0
      ) {
        needsFixCount += 1;
      }

      const publicStageSet = new Set(
        row.recipes
          .filter(
            (recipe) =>
              recipe.status === RecipeStatus.PUBLIC && recipe.seriesLifeStage,
          )
          .map((recipe) => recipe.seriesLifeStage as string),
      );
      const hasDraftRecipeOnPublishedStage = row.recipes.some(
        (recipe) =>
          recipe.status === RecipeStatus.DRAFT &&
          recipe.seriesLifeStage &&
          publicStageSet.has(recipe.seriesLifeStage),
      );
      const hasModifiedDesignOnPublishedStage = row.designs.some(
        (design) =>
          design.seriesLifeStage &&
          publicStageSet.has(design.seriesLifeStage) &&
          design.status !== DesignRecipeStatus.PUBLISHED &&
          !design.publishedRecipeId &&
          !design.publishedAt &&
          (design._count?.items ?? 0) > 0,
      );
      const hasPendingUpdate =
        Boolean(row.releaseDraftUpdatedAt) ||
        hasDraftRecipeOnPublishedStage ||
        hasModifiedDesignOnPublishedStage;
      if (hasPendingUpdate) {
        hasReleaseDraftCount += 1;
      }
    }

    return {
      catalogTotal,
      publicCount,
      hasReleaseDraftCount,
      draftCount,
      needsFixCount,
      noCoverCount,
      unclassifiedCount,
      tempNameCount,
      privateCustomCount,
      orderCount,
    };
  }

  private buildSeriesWorkbenchCard(
    series: RecipeSeriesWorkbenchRecord,
    _userId: string,
    initialDraftIdOverride?: string,
    referenceDogName?: string | null,
    referenceDogNames?: string[],
    hasReleaseDraft = Boolean(series.releaseDraftUpdatedAt),
    presentationMeta?: {
      coverImageUrl: string | null;
      sellingPoint: string | null;
      taxonomyNodeIds: string[];
      taxonomyTags: SeriesWorkbenchTaxonomyTag[];
      missingFields: string[];
    },
  ) {
    const businessStatus =
      series.businessStatus ?? RecipeSeriesBusinessStatus.DRAFT;
    const stages = ORDERED_RECIPE_SERIES_LIFE_STAGES.map((lifeStage) => {
      const designs = series.designs.filter(
        (design) => design.seriesLifeStage === lifeStage,
      );
      const recipes = series.recipes.filter(
        (recipe) => recipe.seriesLifeStage === lifeStage,
      );
      const effectiveDesigns = this.getSeriesStageEffectiveDesigns(designs);
      const publishedDesigns = designs.filter((design) =>
        this.isPublishedDraft(design),
      );
      const status = this.resolveSeriesStageStatus(effectiveDesigns, recipes);
      const statusDesigns = effectiveDesigns.length
        ? effectiveDesigns
        : publishedDesigns;
      const latestDesign = this.pickLatestByUpdatedAt(statusDesigns);
      const latestPublicRecipe = this.pickLatestByUpdatedAt(
        recipes.filter((recipe) => recipe.status === RecipeStatus.PUBLIC),
      );
      const latestRecord = this.pickLatestByUpdatedAt([
        ...statusDesigns,
        ...recipes,
      ]);
      const recipeStatusCategory =
        this.resolveSeriesStageRecipeStatusCategory(status);
      const hasPendingUpdate =
        Boolean(latestPublicRecipe?.recipeId) &&
        (status === 'MODIFIED' || status === 'SUBMITTED');

      return {
        lifeStage,
        label: SERIES_LIFE_STAGE_LABELS[lifeStage],
        scenario: mapSeriesLifeStageToScenario(lifeStage),
        status,
        recipeStatusCategory,
        draftId: latestDesign?.id ?? null,
        recipeId: latestPublicRecipe?.recipeId ?? null,
        hasPendingUpdate,
        updatedAt: latestRecord?.updatedAt ?? null,
      };
    });
    const publishedStageCount = stages.filter((stage) =>
      Boolean(stage.recipeId),
    ).length;
    const pendingStageCodes = stages
      .filter((stage) => stage.hasPendingUpdate)
      .map((stage) => stage.lifeStage);
    const pendingStageCount = pendingStageCodes.length;
    const hasPendingUpdates = pendingStageCount > 0;
    const isEmptyDraft =
      businessStatus === RecipeSeriesBusinessStatus.DRAFT &&
      publishedStageCount === 0 &&
      series.recipes.length === 0 &&
      !series.designs.some((design) => this.hasDesignRecipeItems(design));
    const initialDraftId =
      initialDraftIdOverride ||
      (stages.find((stage) => stage.draftId)?.draftId ?? '');

    return {
      id: series.id,
      initialDraftId,
      name: series.name,
      /** 有未发布的草稿（名称 / 封面 / 卖点 / 角标 / 归类 / 新版本之一） */
      hasReleaseDraft,
      hasPendingUpdates,
      pendingStageCodes,
      pendingStageCount,
      isEmptyDraft,
      coverImageUrl:
        presentationMeta?.coverImageUrl ?? series.coverImageUrl ?? null,
      sellingPoint:
        presentationMeta?.sellingPoint ?? series.sellingPoint ?? null,
      taxonomyNodeIds: presentationMeta?.taxonomyNodeIds ?? [],
      taxonomyTags: presentationMeta?.taxonomyTags ?? [],
      missingFields: presentationMeta?.missingFields ?? [],
      businessStatus,
      businessStatusLabel:
        RECIPE_SERIES_BUSINESS_STATUS_LABELS[businessStatus] ?? businessStatus,
      referenceDogId: series.referenceDogId ?? null,
      referenceDogName: referenceDogName ?? null,
      referenceDogNames:
        referenceDogNames ?? (referenceDogName ? [referenceDogName] : []),
      createdAt: series.createdAt ?? null,
      updatedAt: series.updatedAt,
      publishedStageCount,
      stages,
    };
  }

  private buildCustomerSeriesCard(
    record: RecipeSeriesWorkbenchRecord,
    dogNameById: Map<string, string> = new Map(),
    /**
     * 这条系列是不是**客户自己**用设计器做的（W3）。
     *
     * 业务规则：客户自助食谱可以出 DIY 制作单，但**永久不能买成品**——
     * 想要成品必须走定制流程。员工替客户做的定制食谱不受此限。
     */
    isCustomerSelfDesigned = false,
  ) {
    const primaryDraft = record.designs[0] as
      | (RecipeSeriesWorkbenchRecord['designs'][number] &
          Partial<DesignRecipeWithItems>)
      | undefined;
    const privateRecipe = record.recipes.find(
      (recipe) => recipe.status === RecipeStatus.PRIVATE_CUSTOM,
    );
    const customerDogId =
      record.customerDogId ?? primaryDraft?.customerDogId ?? null;
    const scenario = (primaryDraft?.fediafDogScenario ??
      'ADULT_MER_110') as FediafDogScenarioCode;
    const readiness = this.getCustomerDraftSnapshotReadiness(primaryDraft);

    return {
      id: record.id,
      initialDraftId: primaryDraft?.id ?? '',
      name: record.name,
      customerDogId,
      customerDogName: customerDogId
        ? (dogNameById.get(customerDogId) ?? '')
        : '',
      scenario,
      scenarioLabel: this.getScenarioDisplayLabel(scenario),
      primaryDraftId: primaryDraft?.id ?? '',
      privateRecipeId: privateRecipe?.recipeId ?? '',
      customerStatus: readiness.canCreateSnapshot
        ? 'READY'
        : primaryDraft
          ? 'DRAFT'
          : 'EMPTY',
      updatedAt: primaryDraft?.updatedAt ?? record.updatedAt,
      actionAvailability: {
        canContinueEditing: Boolean(primaryDraft?.id),
        // 客户自助食谱：只能出 DIY 单，**不能买成品**。
        // 两个开关必须分开——旧实现把它们填成了同一个值，
        // 导致前端"不给买成品"的界面结构形同虚设。
        canOrder: readiness.canCreateSnapshot && !isCustomerSelfDesigned,
        canGenerateDiy: readiness.canCreateSnapshot,
        disabledReason: readiness.canCreateSnapshot
          ? ''
          : readiness.disabledReason,
        nutritionWarning: readiness.nutritionWarning ?? undefined,
      },
    };
  }

  private getScenarioDisplayLabel(scenario: FediafDogScenarioCode): string {
    return FEDIAF_DOG_SCENARIO_LABELS[scenario] ?? scenario;
  }

  private isCustomerDraftReadyForSnapshot(
    draft?:
      | (Partial<DesignRecipeWithItems> & {
          items?: unknown[];
          totalWeightG?: number;
          energyDensityKcalPerKg?: number | null;
          isCompliant?: boolean;
          missingDataReport?: unknown;
          createdBy?: string | null;
          customerDogId?: string | null;
        })
      | null,
  ) {
    return this.getCustomerDraftSnapshotReadiness(draft).canCreateSnapshot;
  }

  private getCustomerDraftSnapshotReadiness(
    draft?:
      | (Partial<DesignRecipeWithItems> & {
          items?: unknown[];
          totalWeightG?: number;
          energyDensityKcalPerKg?: number | null;
          isCompliant?: boolean;
          complianceStatus?: unknown;
          assessmentSummary?: unknown;
          missingDataReport?: unknown;
          createdBy?: string | null;
          customerDogId?: string | null;
        })
      | null,
  ): {
    canCreateSnapshot: boolean;
    disabledReason: string;
    nutritionWarning: ReturnType<
      RecipeDesignerService['buildCustomerNutritionWarning']
    >;
  } {
    if (!draft) {
      return {
        canCreateSnapshot: false,
        disabledReason: '暂无可用草稿',
        nutritionWarning: null,
      };
    }
    if (!draft.createdBy) {
      return {
        canCreateSnapshot: false,
        disabledReason: '当前食谱还未达到可用条件',
        nutritionWarning: null,
      };
    }
    if (!draft.customerDogId) {
      return {
        canCreateSnapshot: false,
        disabledReason: '请先绑定狗狗档案',
        nutritionWarning: null,
      };
    }
    const hasIncludedItems =
      Array.isArray(draft.items) &&
      draft.items.some((item) => {
        const maybeItem = item as { includeInAssessment?: boolean };
        return maybeItem.includeInAssessment !== false;
      });
    if (!hasIncludedItems || Number(draft.totalWeightG) <= 0) {
      return {
        canCreateSnapshot: false,
        disabledReason: '请先添加食材并确认用量',
        nutritionWarning: null,
      };
    }
    if (Number(draft.energyDensityKcalPerKg) <= 0) {
      return {
        canCreateSnapshot: false,
        disabledReason: '缺少能量数据，暂时无法进入下一步',
        nutritionWarning: null,
      };
    }

    return {
      canCreateSnapshot: true,
      disabledReason: '',
      nutritionWarning: this.buildCustomerNutritionWarning(draft),
    };
  }

  private buildCustomerNutritionWarning(
    draft:
      | (Partial<DesignRecipeWithItems> & {
          isCompliant?: boolean;
          complianceStatus?: unknown;
          assessmentSummary?: unknown;
          missingDataReport?: unknown;
        })
      | null,
  ): {
    hasWarning: true;
    overallStatus: string;
    counts: {
      deficient: number;
      excess: number;
      missingData: number;
    };
    message: string;
  } | null {
    if (!draft) return null;
    const missing = Array.isArray(draft.missingDataReport)
      ? draft.missingDataReport
      : [];
    const assessmentSummary = this.asRecord(draft.assessmentSummary);
    const summary = this.asRecord(assessmentSummary?.summary);
    const rawSummary = this.asRecord(assessmentSummary?.rawSummary);
    const overallStatus = String(
      assessmentSummary?.overallStatus ||
        (draft.isCompliant ? 'COMPLIANT' : 'NON_COMPLIANT'),
    ).toUpperCase();
    const deficient = this.readFirstNonNegativeNumber(
      summary?.deficient,
      rawSummary?.deficient,
    );
    const excess = this.readFirstNonNegativeNumber(
      summary?.excess,
      rawSummary?.excess,
    );
    const missingData = Math.max(
      missing.length,
      this.readFirstNonNegativeNumber(
        summary?.missingData,
        rawSummary?.missingData,
      ),
    );

    if (
      draft.isCompliant &&
      overallStatus === 'COMPLIANT' &&
      deficient === 0 &&
      excess === 0 &&
      missingData === 0
    ) {
      return null;
    }

    const parts: string[] = [];
    if (missingData > 0) parts.push(`${missingData}项缺少营养数据`);
    if (deficient > 0) parts.push(`${deficient}项营养不足`);
    if (excess > 0) parts.push(`${excess}项营养超标`);
    if (parts.length === 0) {
      parts.push('部分营养项未达标或需复核');
    }

    return {
      hasWarning: true,
      overallStatus,
      counts: { deficient, excess, missingData },
      message: `当前食谱有营养提醒：${parts.join('、')}。可以继续生成制作单或订购，建议后续再优化配方。`,
    };
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
  }

  private readFirstNonNegativeNumber(...values: unknown[]): number {
    for (const value of values) {
      const numericValue = Number(value);
      if (Number.isFinite(numericValue) && numericValue >= 0) {
        return Math.trunc(numericValue);
      }
    }
    return 0;
  }

  private filterSeriesWorkbenchCards<
    T extends {
      businessStatus?: RecipeDesignerSeriesStatusFilter | string | null;
    },
  >(cards: T[], status?: ListRecipeDesignerSeriesDto['status']): T[] {
    if (!status) {
      return cards;
    }

    return cards.filter((card) => card.businessStatus === status);
  }

  private resolveSeriesStageRecipeStatusCategory(
    status: RecipeSeriesStageStatus,
  ): RecipeSeriesStageRecipeStatusCategory {
    if (status === 'PRIVATE_CUSTOM') {
      return 'PRIVATE_CUSTOM';
    }
    if (status === 'PUBLISHED') {
      return 'PUBLIC';
    }
    if (status === 'NOT_DESIGNED') {
      return 'NOT_DESIGNED';
    }
    return 'DRAFT';
  }

  private resolveSeriesStageStatus(
    effectiveDesigns: RecipeSeriesWorkbenchRecord['designs'],
    recipes: RecipeSeriesWorkbenchRecord['recipes'],
  ): RecipeSeriesStageStatus {
    if (
      recipes.some((recipe) => recipe.status === RecipeStatus.PRIVATE_CUSTOM)
    ) {
      return 'PRIVATE_CUSTOM';
    }
    if (recipes.some((recipe) => recipe.status === RecipeStatus.DRAFT)) {
      return 'SUBMITTED';
    }
    if (effectiveDesigns.some((design) => this.hasDesignRecipeItems(design))) {
      return 'MODIFIED';
    }
    if (recipes.some((recipe) => recipe.status === RecipeStatus.PUBLIC)) {
      return 'PUBLISHED';
    }
    return 'NOT_DESIGNED';
  }

  private hasDesignRecipeItems(design: {
    items?: unknown[];
    _count?: { items: number };
  }): boolean {
    return design._count?.items !== undefined
      ? design._count.items > 0
      : Array.isArray(design.items) && design.items.length > 0;
  }

  private getSeriesStageEffectiveDesigns(
    designs: RecipeSeriesWorkbenchRecord['designs'],
  ) {
    return designs.filter((design) =>
      this.hasSeriesStagePublishableChange(design, designs),
    );
  }

  private hasSeriesStagePublishableChange(
    design: RecipeSeriesWorkbenchRecord['designs'][number],
    stageDesigns: RecipeSeriesWorkbenchRecord['designs'],
  ) {
    if (this.isPublishedDraft(design)) {
      return false;
    }
    if (!this.isActiveRevisionDraft(design as DesignRecipeWithItems)) {
      return true;
    }

    const baseline = this.findRevisionBaselineDraft(
      design as DesignRecipeWithItems,
      stageDesigns as DesignRecipeWithItems[],
    );
    if (!baseline) {
      return true;
    }

    return !this.hasSamePublishableRecipeInputs(
      design as DesignRecipeWithItems,
      baseline,
    );
  }

  private pickLatestByUpdatedAt<T extends { updatedAt?: Date | string | null }>(
    records: T[],
  ): T | null {
    return (
      [...records].sort(
        (left, right) => this.getUpdatedTime(right) - this.getUpdatedTime(left),
      )[0] ?? null
    );
  }

  private async allocateNextDesignRecipeVersion(
    tx: Pick<PrismaService, 'designRecipe'>,
    name: string,
  ) {
    const latestVersion = await tx.designRecipe.aggregate({
      where: { name },
      _max: { version: true },
    });

    return (latestVersion._max.version ?? 0) + 1;
  }

  private isRetryableSeriesDraftCreateError(error: unknown) {
    return (
      this.isDesignRecipeNameVersionCollision(error) ||
      this.isTransactionConflict(error)
    );
  }

  private isTransactionConflict(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2034'
    );
  }

  /** 解析「最近吃过的食材」时间窗口（天），非法值回退默认 */
  private resolveRecentEatenWindowDays(raw?: string): number {
    if (!raw) return RECENT_EATEN_WINDOW_DAYS;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return RECENT_EATEN_WINDOW_DAYS;
    }
    return Math.min(
      RECENT_EATEN_WINDOW_MAX_DAYS,
      Math.max(RECENT_EATEN_WINDOW_MIN_DAYS, parsed),
    );
  }

  private isDesignRecipeNameVersionCollision(error: unknown) {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== 'P2002'
    ) {
      return false;
    }

    const target = error.meta?.target;
    if (Array.isArray(target)) {
      return target.includes('name') && target.includes('version');
    }
    return (
      typeof target === 'string' &&
      target.includes('name') &&
      target.includes('version')
    );
  }

  async getDraft(id: string, access: RecipeDesignerAccessInput) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.loadDraft(id);

    if (!isInternalRecipeDesignerRole(context)) {
      if (draft.createdBy !== context.userId) {
        throw new NotFoundException(`Design recipe ${id} not found`);
      }
      const labeled = await this.withPreparationMethodLabels(draft);
      const enriched = await this.withItemProfilesAndMemory(labeled);
      return this.withItemDisplayOrder(enriched);
    }

    const internalUserIds = await this.listInternalRecipeDesignerCreatorIds();
    if (!draft.createdBy || !internalUserIds.includes(draft.createdBy)) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }

    const labeled = await this.withPreparationMethodLabels(draft);
    const enriched = await this.withItemProfilesAndMemory(labeled);
    return this.withItemDisplayOrder(enriched);
  }

  /**
   * C4：把 Agent 运行前的快照恢复到草稿。
   *
   * 只恢复草稿内容字段与明细；评估字段不动，靠 contentRevision 变化标成过期。
   * 调用方（Agent）已经做过“运行后有没有人工再改”的检查。
   */
  async restoreFromAgentSnapshot(
    id: string,
    snapshot: any,
    access: RecipeDesignerAccessInput,
  ): Promise<{ contentRevision: number }> {
    await this.getDraft(id, access);
    const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
    const productionStepsJson =
      snapshot?.productionStepsJson === undefined
        ? undefined
        : snapshot.productionStepsJson === null
          ? Prisma.DbNull
          : (snapshot.productionStepsJson as Prisma.InputJsonValue);
    return this.prisma.$transaction(async (tx) => {
      await tx.designRecipeItem.deleteMany({
        where: { designRecipeId: id },
      });
      const updated = await tx.designRecipe.update({
        where: { id },
        data: {
          name: snapshot?.name,
          fediafDogScenario: snapshot?.fediafDogScenario,
          nutritionStandard: snapshot?.nutritionStandard,
          energyDensityKcalPerKg: snapshot?.energyDensityKcalPerKg,
          totalWeightG: snapshot?.totalWeightG,
          targetHealthTags: snapshot?.targetHealthTags ?? [],
          applicableLifeStages: snapshot?.applicableLifeStages ?? [],
          notes: snapshot?.notes ?? null,
          coverImageUrl: snapshot?.coverImageUrl ?? null,
          coverTitle: snapshot?.coverTitle ?? null,
          description: snapshot?.description ?? null,
          sellingPoint: snapshot?.sellingPoint ?? null,
          designRationale: snapshot?.designRationale ?? null,
          detailImages: snapshot?.detailImages ?? [],
          videoUrl: snapshot?.videoUrl ?? null,
          ...(productionStepsJson !== undefined
            ? { productionStepsJson }
            : {}),
          contentRevision: { increment: 1 },
          ingredientsRevision: { increment: 1 },
          ...(items.length > 0
            ? {
                items: {
                  create: items.map((item: any, index: number) => ({
                    nutritionFoodId: item.nutritionFoodId,
                    ingredientId: item.ingredientId ?? null,
                    weightG: item.weightG,
                    includeInAssessment: item.includeInAssessment ?? true,
                    ratioPercent: item.ratioPercent ?? null,
                    preparationMethod: item.preparationMethod ?? null,
                    nutrientTargetKey: item.nutrientTargetKey ?? null,
                    nutrientTargetValue: item.nutrientTargetValue ?? null,
                    supplementTargets:
                      item.supplementTargets ?? undefined,
                    sortOrder: item.sortOrder ?? index,
                  })),
                },
              }
            : {}),
        },
        select: { contentRevision: true },
      });
      return { contentRevision: updated.contentRevision };
    });
  }

  /**
   * 发布 / 加入待提交前的统一门槛预览。
   *
   * 权限与草稿详情完全一致（复用 `getDraft`），后台编辑器可以在保存后刷新
   * 同一份 blockers / warnings，而不必先尝试发布再解析报错。
   *
   * 报告生成失败**不会**让这个接口抛错：它会变成 blockers 里的一条，
   * 让后台能看到具体原因。
   */
  async getDraftLaunchReadiness(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<DraftLaunchReadiness> {
    const draft = await this.getDraft(id, access);
    const { readiness } = await this.evaluateDraftLaunchReadiness(draft);

    /**
     * AI 交付卡已改成只读：它落库的 warnings 不在这里重新跑 Agent，
     * 只取**当前内容版本**最近一次快照，作为额外提醒并入上线检查。
     * 只加 warnings，不参与 ready / blockers。
     */
    const aiWarnings = await this.loadAiDeliveryWarnings(draft);
    if (aiWarnings.length > 0) {
      const seenMessages = new Set(
        readiness.warnings.map((warning) => warning.message),
      );
      for (const warning of aiWarnings) {
        const message = `AI 交付提醒：${warning}`;
        if (seenMessages.has(message)) continue;
        seenMessages.add(message);
        readiness.warnings.push({
          code: 'AI_DELIVERY_WARNING',
          scope: 'COMMON',
          message,
        });
      }
    }

    return readiness;
  }

  /**
   * 读取当前内容版本上最近一次 AI 交付快照里的 warnings。
   *
   * 版本对不上（旧快照）、快照结构不对、或测试/历史库没有这张表时都按
   * “没有 AI 提醒”处理，绝不让上线检查 500。
   */
  private async loadAiDeliveryWarnings(
    draft: DesignRecipeWithItems,
  ): Promise<string[]> {
    const snapshotModel = (this.prisma as any).recipeDesignAgentSnapshot;
    if (!snapshotModel?.findFirst) {
      return [];
    }

    let record: { snapshot?: unknown } | null;
    try {
      record = await snapshotModel.findFirst({
        where: {
          designRecipeId: draft.id,
          contentRevision: draft.contentRevision,
        },
        orderBy: { createdAt: 'desc' },
        select: { snapshot: true },
      });
    } catch (error) {
      this.logger.warn(
        `草稿 ${draft.id} AI 交付快照读取失败，跳过 AI 提醒：${this.resolveLaunchReadinessErrorMessage(error)}`,
      );
      return [];
    }
    if (!record) {
      return [];
    }

    const snapshot = record.snapshot;
    if (
      typeof snapshot !== 'object' ||
      snapshot === null ||
      Array.isArray(snapshot)
    ) {
      return [];
    }
    const warnings = (snapshot as { warnings?: unknown }).warnings;
    if (
      !Array.isArray(warnings) ||
      !warnings.every(
        (warning): warning is string => typeof warning === 'string',
      )
    ) {
      return [];
    }

    return warnings
      .map((warning) => warning.trim())
      .filter((warning) => warning.length > 0);
  }

  /**
   * 生成并持久化草稿的最新营养报告（2026-10-22 · 持久化营养报告）。
   *
   * 权限与草稿详情完全一致（复用 getDraft）。报告数据取发布口径的
   * `buildPublishedNutritionDetailedDataForDraft(...).report`，并记录生成时的
   * contentRevision；之后任何内容保存都会让 contentRevision +1，GET 据此标记过期。
   *
   * 生成失败统一转成 400：这是「当前草稿算不出报告」的业务问题，不是 500。
   * 写库失败不包在这里，仍按原始错误抛出。
   */
  async generateDraftNutritionReport(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<DraftNutritionReportSnapshot> {
    const draft = await this.getDraft(id, access);

    let report: unknown;
    try {
      const assessment = await this.assessLoadedDraft(draft, undefined, {
        mode: 'PUBLISH_REPORT',
      });
      const detailedData =
        await this.buildPublishedNutritionDetailedDataForDraft(
          draft,
          assessment,
        );
      if (!detailedData.report) {
        throw new Error('报告内容为空');
      }
      report = detailedData.report;
    } catch (error) {
      throw new BadRequestException(
        `完整营养报告生成失败：${this.resolveLaunchReadinessErrorMessage(error)}`,
      );
    }

    const generatedAt = new Date();
    // 与 GET 读回的内容保持完全一致（JSON 序列化会去掉 undefined 字段）。
    const persistedReport = this.toJsonValue(report);
    await this.prisma.designRecipe.update({
      where: { id: draft.id },
      data: {
        nutritionReportJson: persistedReport,
        nutritionReportRevision: draft.contentRevision,
        nutritionReportGeneratedAt: generatedAt,
      },
    });

    return {
      draftId: draft.id,
      generatedAt: generatedAt.toISOString(),
      revision: draft.contentRevision,
      stale: false,
      report: persistedReport,
    };
  }

  /**
   * 读取最近一次持久化的营养报告。
   *
   * 没有报告时返回 200 + `report: null`（而不是 404）：草稿还没点「生成报告」
   * 是正常状态，前端不必把 404 当成错误分支处理。`stale` 只比较报告生成时的
   * revision 与当前 contentRevision，不自动重新生成。
   */
  async getDraftNutritionReport(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<DraftNutritionReportSnapshot> {
    const draft = await this.getDraft(id, access);
    const report = draft.nutritionReportJson;
    if (report === null || report === undefined) {
      return {
        draftId: draft.id,
        generatedAt: null,
        revision: null,
        stale: false,
        report: null,
      };
    }

    return {
      draftId: draft.id,
      generatedAt: draft.nutritionReportGeneratedAt?.toISOString() ?? null,
      revision: draft.nutritionReportRevision ?? null,
      stale: draft.nutritionReportRevision !== draft.contentRevision,
      report,
    };
  }

  /**
   * 读取草稿的结构化制作步骤（2026-10-22 · Task 4）。
   *
   * 单独开一个 GET 的原因是 Task 7 的设计器需要轻量刷新步骤区，
   * 不必整份草稿重新拉一遍；权限与草稿详情完全一致（复用 getDraft）。
   */
  async getDraftProductionSteps(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<{ draftId: string; productionSteps: ProductionStep[] }> {
    const draft = await this.getDraft(id, access);
    return {
      draftId: draft.id,
      productionSteps: this.readDraftProductionSteps(draft.productionStepsJson),
    };
  }

  /**
   * 覆盖保存草稿的结构化制作步骤（2026-10-22 · Task 4）。
   *
   * 整数组覆盖而不是逐条增删：排序在客户端完成，服务端只校验唯一/升序，
   * 避免并发编辑时产生重复 sortOrder。空数组表示清空步骤。
   */
  async updateDraftProductionSteps(
    id: string,
    dto: UpdateRecipeProductionStepsDto,
    access: RecipeDesignerAccessInput,
  ): Promise<{ draftId: string; productionSteps: ProductionStep[] }> {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.assertDraftEditableByUser(id, context);
    const productionSteps = this.validateDraftProductionSteps(dto?.steps);

    await this.prisma.designRecipe.update({
      where: { id: draft.id },
      data: {
        ...(productionSteps.length > 0
          ? { productionStepsJson: this.toJsonValue(productionSteps) }
          : { productionStepsJson: Prisma.DbNull }),
        contentRevision: { increment: 1 },
      },
    });

    return { draftId: draft.id, productionSteps };
  }

  /**
   * 标记收尾内容（步骤 / 思路 / 封面）已同步到当前最新原料版本，
   * 后续仅在原料再次变动时才触发「收尾内容可能过期」提醒。
   */
  async syncWrapupIngredientsRevision(draftId: string): Promise<void> {
    const row = await this.prisma.designRecipe.findUnique({
      where: { id: draftId },
      select: { ingredientsRevision: true },
    });
    if (!row) return;
    await this.prisma.designRecipe.update({
      where: { id: draftId },
      data: { wrapupIngredientsRevision: row.ingredientsRevision },
    });
  }

  private buildDesignRecipeWorkbenchCards(
    drafts: DesignRecipeWithItems[],
  ): DesignRecipeWorkbenchCard[] {
    const grouped = new Map<string, DesignRecipeWithItems[]>();

    for (const draft of drafts) {
      const key = this.resolveDesignRecipeSeriesKey(draft);
      grouped.set(key, [...(grouped.get(key) ?? []), draft]);
    }

    return [...grouped.values()]
      .map((group) => this.buildCurrentDesignRecipeWorkbenchCard(group))
      .filter((draft): draft is DesignRecipeWorkbenchCard => Boolean(draft))
      .sort(
        (left, right) => this.getUpdatedTime(right) - this.getUpdatedTime(left),
      );
  }

  private toWorkbenchCardSummary(
    draft: DesignRecipeWorkbenchCard,
  ): DesignRecipeWorkbenchCardSummary {
    const summary: Partial<DesignRecipeWorkbenchCard> = { ...draft };
    const versionHistory = summary.versionHistory;
    delete summary.items;
    delete summary.calculatedNutrition;
    delete summary.complianceStatus;
    delete summary.assessmentSummary;
    delete summary.missingDataReport;
    delete summary.versionHistory;

    return {
      ...(summary as Omit<DesignRecipeWorkbenchCardSummary, 'versionHistory'>),
      ...(versionHistory?.length
        ? {
            versionHistory: versionHistory.map((item) =>
              this.toWorkbenchCardSummary(item),
            ),
          }
        : {}),
    };
  }

  private resolveDesignRecipeSeriesKey(draft: DesignRecipeWithItems) {
    return draft.revisionBaseRecipeId || draft.publishedRecipeId || draft.id;
  }

  private pickCurrentDesignRecipeCard(group: DesignRecipeWithItems[]) {
    const sorted = [...group].sort((left, right) => {
      const leftPublishedVersion = left.publishedRecipeVersion ?? 0;
      const rightPublishedVersion = right.publishedRecipeVersion ?? 0;
      if (leftPublishedVersion !== rightPublishedVersion) {
        return rightPublishedVersion - leftPublishedVersion;
      }
      return this.getUpdatedTime(right) - this.getUpdatedTime(left);
    });

    return (
      sorted.find((draft) => this.isActiveRevisionDraft(draft)) ??
      sorted.find((draft) => !this.isPublishedDraft(draft)) ??
      sorted.find((draft) => this.isPublishedDraft(draft)) ??
      null
    );
  }

  private buildCurrentDesignRecipeWorkbenchCard(
    group: DesignRecipeWithItems[],
  ) {
    const current = this.pickCurrentDesignRecipeCard(group);
    if (!current) return null;

    const versionHistory = [...group]
      .sort((left, right) => {
        if (
          this.isActiveRevisionDraft(left) !== this.isActiveRevisionDraft(right)
        ) {
          return this.isActiveRevisionDraft(left) ? -1 : 1;
        }

        const leftPublishedVersion = left.publishedRecipeVersion ?? 0;
        const rightPublishedVersion = right.publishedRecipeVersion ?? 0;
        if (leftPublishedVersion !== rightPublishedVersion) {
          return rightPublishedVersion - leftPublishedVersion;
        }

        return this.getUpdatedTime(right) - this.getUpdatedTime(left);
      })
      .map((draft) => this.withRevisionChangeState(draft, group));

    const currentCard = this.withRevisionChangeState(current, group);

    return versionHistory.length > 1
      ? { ...currentCard, versionHistory }
      : currentCard;
  }

  private isActiveRevisionDraft(draft: DesignRecipeWithItems) {
    return Boolean(draft.revisionBaseRecipeId) && !this.isPublishedDraft(draft);
  }

  private withRevisionChangeState(
    draft: DesignRecipeWithItems,
    group: DesignRecipeWithItems[],
  ): DesignRecipeWorkbenchCard {
    return {
      ...draft,
      revisionChangeState: this.resolveRevisionChangeState(draft, group),
    };
  }

  private resolveRevisionChangeState(
    draft: DesignRecipeWithItems,
    group: DesignRecipeWithItems[],
  ): RevisionChangeState {
    if (!this.isActiveRevisionDraft(draft)) {
      return 'NOT_REVISION';
    }

    const baseline = this.findRevisionBaselineDraft(draft, group);
    if (!baseline) {
      return 'CHANGED';
    }

    return this.hasSamePublishableRecipeInputs(draft, baseline)
      ? 'UNCHANGED'
      : 'CHANGED';
  }

  private findRevisionBaselineDraft(
    draft: DesignRecipeWithItems,
    group: DesignRecipeWithItems[],
  ) {
    if (draft.revisionOfDesignRecipeId) {
      const exactBaseline = group.find(
        (candidate) => candidate.id === draft.revisionOfDesignRecipeId,
      );
      if (exactBaseline) {
        return exactBaseline;
      }
    }

    return (
      [...group]
        .filter((candidate) => candidate.id !== draft.id)
        .filter((candidate) => this.isPublishedDraft(candidate))
        .sort((left, right) => {
          const leftVersion = left.publishedRecipeVersion ?? 0;
          const rightVersion = right.publishedRecipeVersion ?? 0;
          if (leftVersion !== rightVersion) {
            return rightVersion - leftVersion;
          }
          return this.getUpdatedTime(right) - this.getUpdatedTime(left);
        })[0] ?? null
    );
  }

  private getUpdatedTime(draft: { updatedAt?: Date | string | null }) {
    const rawValue = draft.updatedAt;
    if (!rawValue) return 0;
    const value =
      rawValue instanceof Date
        ? rawValue.getTime()
        : new Date(rawValue).getTime();
    return Number.isFinite(value) ? value : 0;
  }

  async createDraft(
    dto: CreateRecipeDesignDraftDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    return this.prisma.$transaction(async (tx) => {
      const latestVersion = await tx.designRecipe.aggregate({
        where: { name: dto.name },
        _max: { version: true },
      });

      return tx.designRecipe.create({
        data: {
          name: dto.name,
          version: (latestVersion._max.version ?? 0) + 1,
          fediafDogScenario: dto.scenario,
          nutritionStandard: 'FEDIAF_2025',
          targetHealthTags: dto.targetHealthTags ?? [],
          applicableLifeStages: dto.applicableLifeStages ?? [],
          notes: dto.notes ?? null,
          createdBy: context.userId,
        },
        include: DESIGN_RECIPE_INCLUDE,
      });
    });
  }

  async updateDraft(
    id: string,
    dto: UpdateRecipeDesignDraftDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const currentDraft = await this.assertDraftEditableByUser(id, context);
    const selectedSeriesLifeStage =
      dto.scenario !== undefined && currentDraft?.seriesId
        ? mapScenarioToSeriesLifeStage(dto.scenario)
        : null;

    return this.prisma.designRecipe.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.scenario !== undefined
          ? {
              fediafDogScenario: dto.scenario,
              contentRevision: { increment: 1 },
            }
          : {}),
        ...(dto.targetHealthTags !== undefined
          ? { targetHealthTags: dto.targetHealthTags }
          : {}),
        ...(dto.applicableLifeStages !== undefined
          ? { applicableLifeStages: dto.applicableLifeStages }
          : {}),
        ...(selectedSeriesLifeStage
          ? {
              seriesLifeStage: selectedSeriesLifeStage,
              applicableLifeStages: [selectedSeriesLifeStage],
            }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
      include: DESIGN_RECIPE_INCLUDE,
    });
  }

  /**
   * 保存草稿的产品展示素材（2026-10-22）。
   *
   * - 权限与草稿详情完全一致（复用 `getDraft`）：顾客只能改自己的草稿，
   *   内部员工之间可以互相维护；
   * - patch semantics：只有请求里出现的字段才写库，显式 null 表示清空；
   * - 任意展示字段变化都让 contentRevision +1；展示字段不参与营养计算，
   *   本来新鲜的营养报告版本会跟着新 revision 走，不会误报过期；
   * - 只回传展示字段与新的 contentRevision，前端不必再拉整份草稿。
   */
  async updateDraftPresentation(
    id: string,
    dto: UpdateRecipeDesignPresentationDto,
    access: RecipeDesignerAccessInput,
  ): Promise<DraftPresentationSnapshot> {
    const draft = await this.getDraft(id, access);
    this.validateDraftPresentation(dto);

    const designMode = String(draft.series?.designMode ?? '').toUpperCase();
    const isOrderMode = designMode === 'ORDER';

    /**
     * 设计思路只属于订单定制（2026-11-29）。
     * DTO/后台只为 ORDER 草稿提供这个字段，但服务方法可能被内部调用，
     * 这里再挡一次，避免产品线草稿被写入一段顾客看不到的文案。
     */
    if (dto.designRationale !== undefined && !isOrderMode) {
      throw new BadRequestException('只有订单定制的食谱才有设计思路');
    }

    // 人工保存 C 端展示字段合规校验（2026-12-14 封堵漏口 C）：
    // - CATALOG：name / sellingPoint / description / coverTitle 走产品线严苛禁词表；
    // - ORDER：designRationale 走定制线专属禁词表（允许客观提及病史与过敏原，拦截药物/激素/疗效词）；
    //          description 若写入仍走产品线禁词表避免透出到 C 端。
    if (isOrderMode) {
      if (typeof dto.designRationale === 'string' && dto.designRationale.trim()) {
        const forbiddenClaims = await this.resolveDesignRationaleForbiddenClaims();
        const rationaleHits = scanDesignRationaleClaims(
          dto.designRationale,
          forbiddenClaims,
        );
        if (rationaleHits.length > 0) {
          throw new BadRequestException(
            `设计思路含禁用表述：${rationaleHits.join('、')}，请修改后再保存`,
          );
        }
      }
      if (typeof dto.description === 'string' && dto.description.trim()) {
        const descHits = scanForbiddenClaims(dto.description);
        if (descHits.length > 0) {
          throw new BadRequestException(
            `食谱描述含禁用表述：${descHits.join('、')}，请修改后再保存`,
          );
        }
      }
      if (typeof dto.coverTitle === 'string' && dto.coverTitle.trim()) {
        const coverTitleHits = scanForbiddenClaims(dto.coverTitle);
        if (coverTitleHits.length > 0) {
          throw new BadRequestException(
            `封面标题含禁用表述：${coverTitleHits.join('、')}，请修改后再保存`,
          );
        }
      }
    } else {
      const catalogHits = scanForbiddenClaims(
        typeof dto.sellingPoint === 'string' ? dto.sellingPoint : undefined,
        typeof dto.description === 'string' ? dto.description : undefined,
        typeof dto.coverTitle === 'string' ? dto.coverTitle : undefined,
      );
      if (catalogHits.length > 0) {
        throw new BadRequestException(
          `展示文案含禁用表述：${catalogHits.join('、')}，请修改后再保存`,
        );
      }
    }

    const oldCoverUrl = draft.coverImageUrl
      ? String(draft.coverImageUrl)
      : null;

    const data: Prisma.DesignRecipeUpdateInput = {};
    if (dto.coverImageUrl !== undefined) {
      data.coverImageUrl = dto.coverImageUrl;
    }
    if (dto.coverTitle !== undefined) {
      data.coverTitle = dto.coverTitle;
    }
    if (dto.description !== undefined) {
      data.description = dto.description;
    }
    if (dto.sellingPoint !== undefined) {
      data.sellingPoint = dto.sellingPoint;
    }
    if (dto.designRationale !== undefined) {
      data.designRationale = dto.designRationale;
    }
    if (dto.detailImages !== undefined) {
      data.detailImages =
        dto.detailImages === null
          ? Prisma.DbNull
          : this.toJsonValue(dto.detailImages);
    }
    if (dto.videoUrl !== undefined) {
      data.videoUrl = dto.videoUrl;
    }

    // 空 patch 不产生新版本，避免无意义地让报告过期。
    if (Object.keys(data).length === 0) {
      return this.toDraftPresentationSnapshot(draft);
    }

    /**
     * 展示资料不参与营养计算：保存展示字段（封面 / 文案 / 设计思路）时
     * 不该把一份**本来新鲜**的营养报告标成过期 —— 否则老板只是写了一段
     * 设计思路，报告区就误报「内容已变，请重新生成」。
     *
     * contentRevision 仍然自增（入仓的 staged-slot 守卫靠它判断版本），
     * 所以这里把报告版本一起推到新版本；报告本来就过期时保持原值，
     * 让过期状态继续如实显示。
     */
    const nutritionReportRevision = Number(draft.nutritionReportRevision);
    if (
      draft.nutritionReportRevision !== null &&
      draft.nutritionReportRevision !== undefined &&
      Number.isFinite(nutritionReportRevision) &&
      nutritionReportRevision === Number(draft.contentRevision)
    ) {
      data.nutritionReportRevision = Number(draft.contentRevision) + 1;
    }

    const updated = await this.prisma.designRecipe.update({
      where: { id: draft.id },
      data: {
        ...data,
        contentRevision: { increment: 1 },
      },
      select: DRAFT_PRESENTATION_SELECT,
    });

    const snapshot = this.toDraftPresentationSnapshot(updated);
    if (
      dto.coverImageUrl !== undefined &&
      oldCoverUrl &&
      oldCoverUrl !== snapshot.coverImageUrl
    ) {
      await this.trashOldCover(
        oldCoverUrl,
        dto.coverImageUrl ? 'REPLACED' : 'REMOVED',
      );
    }
    return snapshot;
  }

  /**
   * 读取定制食谱「设计思路」当前生效的禁用词表（后台可配置，未配置或单测未 mock 时安全回退默认词表）。
   */
  async resolveDesignRationaleForbiddenClaims(): Promise<string[]> {
    try {
      const row = await (this.prisma as any)?.agentPromptConfig?.findUnique?.({
        where: { purpose: 'RECIPE_DESIGN_RATIONALE' },
        select: { configJson: true },
      });
      if (row?.configJson) {
        return mergeDesignRationaleForbiddenClaims(
          normalizeDesignRationaleSettings(row.configJson).forbiddenClaims,
        );
      }
    } catch {
      // 容错回退默认词表
    }
    return mergeDesignRationaleForbiddenClaims(
      DEFAULT_DESIGN_RATIONALE_FORBIDDEN_CLAIMS,
    );
  }

  /** 保存成功后再扔旧图；失败只记录，不回滚已保存内容 */
  private async trashOldCover(
    url: string,
    reason: 'REPLACED' | 'REMOVED',
  ): Promise<void> {
    try {
      await this.coverTrashService?.trashIfUnreferenced(url, reason);
    } catch (error: any) {
      console.warn(
        `[cover-cleanup] failed to trash ${url}: ${error?.message || error}`,
      );
    }
  }

  /**
   * DTO 已经拦过一轮；这里再校验一次是因为服务方法也可能被内部调用，
   * 不能把超长文本或非字符串数组直接写进库（VarChar 会抛数据库错误）。
   */
  private validateDraftPresentation(
    dto: UpdateRecipeDesignPresentationDto,
  ): void {
    if (
      dto.coverImageUrl !== undefined &&
      dto.coverImageUrl !== null &&
      typeof dto.coverImageUrl !== 'string'
    ) {
      throw new BadRequestException('封面图地址必须是字符串');
    }
    if (
      dto.videoUrl !== undefined &&
      dto.videoUrl !== null &&
      typeof dto.videoUrl !== 'string'
    ) {
      throw new BadRequestException('视频地址必须是字符串');
    }
    if (
      typeof dto.coverTitle === 'string' &&
      dto.coverTitle.length > RECIPE_PRESENTATION_LIMITS.coverTitle
    ) {
      throw new BadRequestException(
        `封面标题不能超过${RECIPE_PRESENTATION_LIMITS.coverTitle}个字符`,
      );
    }
    if (
      typeof dto.sellingPoint === 'string' &&
      dto.sellingPoint.length > RECIPE_PRESENTATION_LIMITS.sellingPoint
    ) {
      throw new BadRequestException(
        `一句话卖点不能超过${RECIPE_PRESENTATION_LIMITS.sellingPoint}个字符`,
      );
    }
    if (
      typeof dto.description === 'string' &&
      dto.description.length > RECIPE_PRESENTATION_LIMITS.description
    ) {
      throw new BadRequestException(
        `详情描述不能超过${RECIPE_PRESENTATION_LIMITS.description}个字符`,
      );
    }
    if (
      typeof dto.designRationale === 'string' &&
      dto.designRationale.length > RECIPE_PRESENTATION_LIMITS.designRationale
    ) {
      throw new BadRequestException(
        `设计思路不能超过${RECIPE_PRESENTATION_LIMITS.designRationale}个字符`,
      );
    }
    if (dto.detailImages !== undefined && dto.detailImages !== null) {
      const images: unknown[] = dto.detailImages;
      if (
        !Array.isArray(images) ||
        images.some((image) => typeof image !== 'string')
      ) {
        throw new BadRequestException('详情图必须是字符串数组');
      }
    }
  }

  private toDraftPresentationSnapshot(draft: {
    id: string;
    contentRevision: number;
    coverImageUrl?: string | null;
    coverTitle?: string | null;
    description?: string | null;
    sellingPoint?: string | null;
    designRationale?: string | null;
    detailImages?: Prisma.JsonValue | null;
    videoUrl?: string | null;
  }): DraftPresentationSnapshot {
    return {
      draftId: draft.id,
      contentRevision: draft.contentRevision,
      coverImageUrl: draft.coverImageUrl ?? null,
      coverTitle: draft.coverTitle ?? null,
      description: draft.description ?? null,
      sellingPoint: draft.sellingPoint ?? null,
      designRationale: draft.designRationale ?? null,
      detailImages: draft.detailImages ?? null,
      videoUrl: draft.videoUrl ?? null,
    };
  }

  async deleteDraft(id: string, access: RecipeDesignerAccessInput) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.prisma.designRecipe.findUnique({
      where: { id },
      select: {
        id: true,
        createdBy: true,
        status: true,
        publishedRecipeId: true,
        publishedAt: true,
      },
    });

    if (!draft || draft.createdBy !== context.userId) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }

    if (
      draft.status === DesignRecipeStatus.PUBLISHED ||
      draft.publishedRecipeId ||
      draft.publishedAt
    ) {
      throw new BadRequestException('已发布草稿不能删除');
    }

    return this.prisma.designRecipe.delete({
      where: { id },
    });
  }

  async createRevisionDraft(id: string, access: RecipeDesignerAccessInput) {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (!isInternalRecipeDesignerRole(context)) {
      throw new BadRequestException('只有员工可以修订正式食谱');
    }

    const source = await this.loadDraft(id);

    if (!(await this.isInternalRecipeDesignerCreatorId(source.createdBy))) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }
    if (source.createdBy !== context.userId && !this.isPublishedDraft(source)) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }
    if (!this.isPublishedDraft(source) || !source.publishedRecipeId) {
      throw new BadRequestException('只有已发布食谱可以创建修订草稿');
    }

    const existingRevision = await this.prisma.designRecipe.findFirst({
      where: {
        createdBy: context.userId,
        revisionBaseRecipeId: source.publishedRecipeId,
        status: { not: DesignRecipeStatus.PUBLISHED },
        publishedRecipeId: null,
        publishedAt: null,
      },
      include: DESIGN_RECIPE_INCLUDE,
      orderBy: { updatedAt: 'desc' },
    });
    if (existingRevision) {
      return existingRevision;
    }

    // 合并命名模型：修订草稿沿用系列名（无系列时才带“修订”后缀区分）
    const seriesName = source.series?.name?.trim() || '';
    const revisionName = seriesName || this.buildRevisionDraftName(source.name);
    const latestVersion = await this.prisma.designRecipe.aggregate({
      where: { name: revisionName },
      _max: { version: true },
    });
    const revisionProductionSteps = this.readDraftProductionSteps(
      source.productionStepsJson,
    );

    // 2026-12-20：修订已发布食谱时自动继承特殊营养目标（含历史旧会话方案物化），防止修订处方食谱丢目标
    let revisionClinicalPlanData: {
      clinicalPlanJson?: Prisma.InputJsonValue;
      clinicalPlanUpdatedAt?: Date;
      clinicalPlanClearedAt?: Date;
    } = {};
    const sourcePlanState = resolveDraftClinicalPlanState(source as any);
    if (sourcePlanState === 'ACTIVE') {
      revisionClinicalPlanData = {
        clinicalPlanJson: this.toJsonValue((source as any).clinicalPlanJson),
        clinicalPlanUpdatedAt: new Date(),
      };
    } else if (sourcePlanState === 'CLEARED') {
      revisionClinicalPlanData = {
        clinicalPlanClearedAt:
          (source as any).clinicalPlanClearedAt instanceof Date
            ? (source as any).clinicalPlanClearedAt
            : new Date(),
      };
    } else if (
      typeof this.prisma.recipeDesignAgentSession?.findFirst === 'function'
    ) {
      try {
        const legacySession =
          await this.prisma.recipeDesignAgentSession.findFirst({
            where: { designRecipeId: source.id },
            orderBy: { startedAt: 'desc' },
            select: { plan: true, planConfirmedAt: true, phase: true },
          });
        const legacyPlan = legacySession?.plan as Record<string, any> | null;
        if (
          legacyPlan &&
          typeof legacyPlan === 'object' &&
          legacyPlan.summary &&
          (legacySession?.planConfirmedAt || legacySession?.phase === 'DESIGN')
        ) {
          revisionClinicalPlanData = {
            clinicalPlanJson: this.toJsonValue({
              ...legacyPlan,
              planSource: 'INHERITED',
              confirmedAt:
                legacySession?.planConfirmedAt?.toISOString() ??
                new Date().toISOString(),
            }),
            clinicalPlanUpdatedAt: new Date(),
          };
        }
      } catch {
        // 忽略旧会话读取失败，不阻断发起修订
      }
    }

    return this.prisma.designRecipe.create({
      data: {
        name: revisionName,
        version: (latestVersion._max.version ?? 0) + 1,
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: source.fediafDogScenario,
        nutritionStandard: 'FEDIAF_2025',
        targetHealthTags: source.targetHealthTags,
        applicableLifeStages: source.applicableLifeStages,
        notes: source.notes,
        coverImageUrl: source.coverImageUrl,
        coverTitle: source.coverTitle,
        description: source.description,
        sellingPoint: source.sellingPoint,
        // 2026-11-29：售后修订草稿一并沿用设计思路
        designRationale: source.designRationale,
        detailImages: source.detailImages,
        videoUrl: source.videoUrl,
        ...(revisionProductionSteps.length > 0
          ? { productionStepsJson: this.toJsonValue(revisionProductionSteps) }
          : {}),
        ...revisionClinicalPlanData,
        createdBy: context.userId,
        totalWeightG: source.totalWeightG ?? 0,
        energyDensityKcalPerKg: null,
        calculatedNutrition: {},
        complianceStatus: {},
        assessmentSummary: {},
        missingDataReport: [],
        isCompliant: false,
        reviewStatus: DesignRecipeReviewStatus.NONE,
        reviewNote: null,
        reviewedBy: null,
        reviewedAt: null,
        publishedAt: null,
        publishedRecipeId: null,
        publishedRecipeVersion: null,
        revisionOfDesignRecipeId: source.id,
        revisionBaseRecipeId: source.publishedRecipeId,
        seriesId: source.seriesId,
        seriesLifeStage: source.seriesLifeStage,
        items: {
          create: source.items.map((item) => {
            const supplementTargets =
              this.normalizeCopiedDesignSupplementTargets(item);
            return {
              ingredientId: item.ingredientId,
              nutritionFoodId: item.nutritionFoodId,
              weightG: item.weightG,
              includeInAssessment: item.includeInAssessment,
              ratioPercent: item.ratioPercent,
              preparationMethod: item.preparationMethod,
              nutrientTargetKey: item.nutrientTargetKey,
              nutrientTargetValue: item.nutrientTargetValue,
              ...(supplementTargets.length > 0
                ? { supplementTargets: this.toJsonValue(supplementTargets) }
                : {}),
              ...(Array.isArray(item.supplementAlternatives) &&
              item.supplementAlternatives.length > 0
                ? {
                    supplementAlternatives: this.toJsonValue(
                      item.supplementAlternatives,
                    ),
                  }
                : {}),
              sortOrder: item.sortOrder,
            };
          }),
        },
      } as Prisma.DesignRecipeUncheckedCreateInput,
      include: DESIGN_RECIPE_INCLUDE,
    });
  }

  async revertDraftToLatestOfficial(
    id: string,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.loadDraft(id);

    if (!draft.seriesId || !draft.seriesLifeStage) {
      throw new BadRequestException('只有系列生命阶段草稿可以撤回修改');
    }
    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: draft.seriesId },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        createdBy: true,
      },
    });
    if (
      !series ||
      series.status !== RecipeSeriesStatus.ACTIVE ||
      series.deletedAt ||
      !(await this.isSeriesAccessibleByContext(series, context))
    ) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }
    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('正式版本无需撤回修改');
    }
    if (draft.status === DesignRecipeStatus.ARCHIVED) {
      throw new BadRequestException('归档草稿不能撤回修改');
    }

    const baseline = (await this.prisma.designRecipe.findFirst({
      where: {
        id: { not: draft.id },
        seriesId: draft.seriesId,
        seriesLifeStage: draft.seriesLifeStage,
        OR: [
          { status: DesignRecipeStatus.PUBLISHED },
          { publishedRecipeId: { not: null } },
          { publishedAt: { not: null } },
        ],
      },
      include: DESIGN_RECIPE_INCLUDE,
      orderBy: [
        { publishedRecipeVersion: { sort: 'desc', nulls: 'last' } },
        { updatedAt: 'desc' },
      ],
    })) as DesignRecipeWithItems | null;

    if (!baseline) {
      throw new BadRequestException('没有可撤回到的正式版本');
    }
    const baselineProductionSteps = this.readDraftProductionSteps(
      baseline.productionStepsJson,
    );

    const reverted = await this.prisma.$transaction(async (tx) => {
      await tx.designRecipeItem.deleteMany({
        where: { designRecipeId: draft.id },
      });

      return tx.designRecipe.update({
        where: { id: draft.id },
        data: {
          contentRevision: { increment: 1 },
          ingredientsRevision: { increment: 1 },
          status: DesignRecipeStatus.DRAFT,
          name: baseline.name,
          fediafDogScenario: baseline.fediafDogScenario,
          nutritionStandard: baseline.nutritionStandard ?? 'FEDIAF_2025',
          targetHealthTags: baseline.targetHealthTags,
          applicableLifeStages: baseline.applicableLifeStages,
          notes: baseline.notes,
          productionStepsJson:
            baselineProductionSteps.length > 0
              ? this.toJsonValue(baselineProductionSteps)
              : Prisma.DbNull,
          totalWeightG: baseline.totalWeightG,
          energyDensityKcalPerKg: baseline.energyDensityKcalPerKg,
          calculatedNutrition: this.toJsonValue(baseline.calculatedNutrition),
          complianceStatus: this.toJsonValue(baseline.complianceStatus),
          assessmentSummary: this.toJsonValue(baseline.assessmentSummary),
          missingDataReport: this.toJsonValue(baseline.missingDataReport),
          complianceScore: baseline.complianceScore ?? 0,
          isCompliant: baseline.isCompliant,
          reviewStatus: DesignRecipeReviewStatus.NONE,
          reviewNote: null,
          reviewedBy: null,
          reviewedAt: null,
          publishedAt: null,
          publishedRecipeId: null,
          publishedRecipeVersion: null,
          revisionOfDesignRecipeId: baseline.id,
          revisionBaseRecipeId: baseline.publishedRecipeId,
          items: {
            create: baseline.items.map((item) =>
              this.toCopiedDesignRecipeItemData(item),
            ),
          },
        },
        include: DESIGN_RECIPE_INCLUDE,
      });
    });

    return this.withPreparationMethodLabels(reverted);
  }

  /**
   * 整表原子同步草稿原料明细（2026-12-09 撤销/重做重构）。
   *
   * 供 Web 编辑器所有原料修改与撤销/重做走唯一单飞写通道：
   * - 可选 `expectedIngredientsRevision` 乐观锁，并发变更返回 409 不静默覆盖；
   * - 复用真实有效重量口径（`getProfileEffectiveWeightG`）与补剂目标校验，保留原 `targetValue` 与 `supplementAlternatives`；
   * - 仅对真正发生变化的原料执行映射校验与历史写回，无实质变化直接短路不递增版本号；
   * - 单事务内保留同草稿已有行 ID 原地更新、删除移除项、创建新增/恢复项，并返回 `idMap(clientKey -> serverId)` 与完整装饰后的 `items`。
   */
  async syncDraftItems(
    designRecipeId: string,
    dto: SyncDesignRecipeItemsDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    await this.assertDraftEditableByUser(designRecipeId, context);

    const existingDraft = await this.loadDraft(designRecipeId);
    if (
      dto.expectedIngredientsRevision !== undefined &&
      dto.expectedIngredientsRevision !== existingDraft.ingredientsRevision
    ) {
      throw new ConflictException({
        message: '配方刚刚已被其他操作更新，请刷新最新内容后再继续',
        code: 'INGREDIENTS_REVISION_CONFLICT',
        expectedIngredientsRevision: dto.expectedIngredientsRevision,
        currentIngredientsRevision: existingDraft.ingredientsRevision,
        currentContentRevision: existingDraft.contentRevision,
      });
    }

    const incomingItems = Array.isArray(dto.items) ? dto.items : [];
    const existingById = new Map(
      existingDraft.items.map((item) => [item.id, item]),
    );
    const seenKeepIds = new Set<string>();

    // 1. 预加载全部被引用的营养档案及其映射，用于归属校验、补剂判定与有效总重计算
    const uniqueFoodIds = Array.from(
      new Set(
        incomingItems
          .map((item) => String(item.nutritionFoodId ?? '').trim())
          .filter(Boolean),
      ),
    );
    const loadedFoods =
      uniqueFoodIds.length > 0
        ? await this.prisma.nutritionFood.findMany({
            where: { id: { in: uniqueFoodIds } },
            select: {
              id: true,
              name: true,
              nutritionData: true,
              defaultSupplementTargets: true,
              mappings: {
                select: {
                  ingredientId: true,
                  isPrimary: true,
                  ingredient: {
                    select: {
                      id: true,
                      name: true,
                      type: true,
                      unitDisplayLabel: true,
                      purchaseUnit: true,
                      properties: true,
                    },
                  },
                },
              },
            },
          })
        : [];
    const foodById = new Map(loadedFoods.map((food) => [food.id, food]));
    for (const foodId of uniqueFoodIds) {
      if (!foodById.has(foodId)) {
        throw new NotFoundException(`Nutrition food ${foodId} not found`);
      }
    }

    const normalizeAlternatives = (raw: unknown): string[] | null => {
      if (!Array.isArray(raw)) return null;
      const list = Array.from(
        new Set(
          raw
            .map((entry) => String(entry ?? '').trim())
            .filter(Boolean),
        ),
      );
      return list.length > 0 ? list : null;
    };

    // 2. 逐项解析归属、校验切换规则，并按真实有效重量口径统计本次快照总重
    type ResolvedSyncItem = {
      sortOrder: number;
      clientKey: string;
      matchedExisting: DesignRecipeWithItems['items'][number] | null;
      ingredientId: string | null;
      nutritionFoodId: string;
      weightG: number;
      includeInAssessment: boolean;
      isSupplement: boolean;
      nutritionFoodChanged: boolean;
      raw: SyncDesignRecipeItemsDto['items'][number];
    };

    const resolvedItems: ResolvedSyncItem[] = [];
    let snapshotTotalWeightG = 0;

    const seenInputIds = new Set<string>();
    const seenClientKeys = new Set<string>();

    for (let index = 0; index < incomingItems.length; index += 1) {
      const raw = incomingItems[index];
      const nutritionFoodId = String(raw.nutritionFoodId ?? '').trim();
      const food = foodById.get(nutritionFoodId)!;
      const rawId = raw.id ? String(raw.id).trim() : '';
      if (rawId) {
        if (seenInputIds.has(rawId)) {
          throw new BadRequestException(`同步明细中存在重复的原料 id：${rawId}`);
        }
        seenInputIds.add(rawId);
      }
      const matchedExisting =
        rawId && existingById.has(rawId) && !seenKeepIds.has(rawId)
          ? existingById.get(rawId)!
          : null;
      if (matchedExisting) {
        seenKeepIds.add(matchedExisting.id);
      }
      const trimmedClientKey = String(raw.clientKey ?? '').trim();
      const clientKey =
        trimmedClientKey || matchedExisting?.id || rawId || `sync-${index}`;
      if (seenClientKeys.has(clientKey)) {
        throw new BadRequestException(
          `同步明细中存在重复的 clientKey：${clientKey}`,
        );
      }
      seenClientKeys.add(clientKey);

      const requestedIngredientId = raw.ingredientId
        ? String(raw.ingredientId).trim()
        : undefined;
      const nutritionFoodChanged = Boolean(
        matchedExisting && matchedExisting.nutritionFoodId !== nutritionFoodId,
      );

      let ingredientId: string | null;
      if (matchedExisting && !nutritionFoodChanged) {
        if (
          requestedIngredientId &&
          requestedIngredientId !== matchedExisting.ingredientId
        ) {
          ingredientId = await this.resolveDesignItemIngredientId({
            ingredientId: requestedIngredientId,
            nutritionFoodId,
          });
        } else {
          ingredientId = matchedExisting.ingredientId ?? null;
        }
      } else if (matchedExisting && nutritionFoodChanged) {
        const targetFoodHasSupplement = food.mappings.some(
          (mapping) => mapping.ingredient?.type === IngredientType.SUPPLEMENT,
        );
        if (
          matchedExisting.ingredient?.type === IngredientType.SUPPLEMENT ||
          targetFoodHasSupplement
        ) {
          throw new BadRequestException(
            '补剂换营养档案请删除后重新添加，避免补剂目标错配',
          );
        }
        if (
          matchedExisting.ingredientId &&
          !food.mappings.some(
            (mapping) => mapping.ingredientId === matchedExisting.ingredientId,
          )
        ) {
          throw new BadRequestException(
            '这个营养档案不属于当前原料，不能直接切换',
          );
        }
        ingredientId = matchedExisting.ingredientId ?? null;
      } else {
        ingredientId = await this.resolveDesignItemIngredientId({
          ingredientId: requestedIngredientId,
          nutritionFoodId,
        });
      }

      const mappedIngredient =
        (ingredientId
          ? food.mappings.find((mapping) => mapping.ingredientId === ingredientId)
              ?.ingredient
          : null) ??
        matchedExisting?.ingredient ??
        null;
      const isSupplement =
        mappedIngredient?.type === IngredientType.SUPPLEMENT ||
        (ingredientId
          ? await this.isIngredientIdSupplement(ingredientId)
          : false);

      const includeInAssessment = raw.includeInAssessment !== false;
      const weightG = Number(raw.weightG ?? 0);
      if (includeInAssessment) {
        const baseProfile = this.toNutritionProfile(food.nutritionData);
        const effectiveProfile = this.withSupplementServingUnit(baseProfile, {
          ingredient: mappedIngredient,
          nutritionFood: food,
        } as unknown as DesignRecipeItemWithFood);
        snapshotTotalWeightG += getProfileEffectiveWeightG(
          effectiveProfile,
          weightG,
        );
      }

      resolvedItems.push({
        sortOrder: index,
        clientKey,
        matchedExisting,
        ingredientId,
        nutritionFoodId,
        weightG,
        includeInAssessment,
        isSupplement,
        nutritionFoodChanged,
        raw,
      });
    }

    // 3. 解析预处理与补剂目标（本阶段只读不写副作用，预处理历史延后至事务提交后写入）
    type PreparedSyncItem = ResolvedSyncItem & {
      preparationMethod: string | null;
      shouldRememberPreparation: boolean;
      nutrientTargetKey: string | null;
      nutrientTargetValue: number | null;
      supplementTargets: DesignSupplementTarget[] | null;
      supplementAlternatives: string[] | null;
      hasSupplementAlternativesUpdate: boolean;
    };

    const resolveSyncPreparationReadOnly = async (
      explicitPreparationMethod: string | null | undefined,
      ingredientId: string | null,
      nutritionFoodId: string,
    ): Promise<{ text: string | null; shouldRemember: boolean }> => {
      if (
        explicitPreparationMethod === null ||
        (typeof explicitPreparationMethod === 'string' &&
          !explicitPreparationMethod.trim())
      ) {
        return { text: null, shouldRemember: false };
      }
      const normalizedExplicit = this.normalizePreparationMethod(
        explicitPreparationMethod,
      );
      if (normalizedExplicit) {
        return { text: normalizedExplicit, shouldRemember: true };
      }
      if (!ingredientId || !nutritionFoodId) {
        return { text: null, shouldRemember: false };
      }
      const fallback = await (
        this.ingredientPreparationHistoryService as any
      )?.getLatestTextForProfile?.(ingredientId, nutritionFoodId);
      return {
        text: this.normalizePreparationMethod(fallback),
        shouldRemember: false,
      };
    };

    const preparedItems: PreparedSyncItem[] = [];
    for (const item of resolvedItems) {
      let preparationMethod: string | null;
      let shouldRememberPreparation = false;
      if (item.isSupplement) {
        preparationMethod = null;
      } else if (item.matchedExisting) {
        const existingNorm = this.normalizePreparationMethod(
          item.matchedExisting.preparationMethod,
        );
        const incomingNorm =
          item.raw.preparationMethod === undefined
            ? existingNorm
            : this.normalizePreparationMethod(item.raw.preparationMethod);
        const prepChanged =
          item.raw.preparationMethod !== undefined &&
          incomingNorm !== existingNorm;
        if (!prepChanged && !item.nutritionFoodChanged) {
          preparationMethod = existingNorm;
        } else {
          const resolvedPrep = await resolveSyncPreparationReadOnly(
            item.raw.preparationMethod,
            item.ingredientId,
            item.nutritionFoodId,
          );
          preparationMethod = resolvedPrep.text;
          shouldRememberPreparation = resolvedPrep.shouldRemember;
        }
      } else {
        const resolvedPrep = await resolveSyncPreparationReadOnly(
          item.raw.preparationMethod,
          item.ingredientId,
          item.nutritionFoodId,
        );
        preparationMethod = resolvedPrep.text;
        shouldRememberPreparation = resolvedPrep.shouldRemember;
      }

      let nutrientTargetKey: string | null = null;
      let nutrientTargetValue: number | null = null;
      let supplementTargets: DesignSupplementTarget[] | null = null;

      if (item.isSupplement) {
        if (item.raw.supplementTargets !== undefined) {
          if (
            item.raw.supplementTargets === null ||
            item.raw.supplementTargets.length === 0
          ) {
            throw new BadRequestException(
              '补剂必须至少保留一个目标营养素，不能清空目标',
            );
          }
          supplementTargets = await this.resolveDesignSupplementTargetsForWrite(
            {
              nutritionFoodId: item.nutritionFoodId,
              explicitTargets: item.raw.supplementTargets,
              weightG: item.weightG,
              includeInAssessment: item.includeInAssessment,
              baseTotalWeightG: snapshotTotalWeightG,
            },
          );
          nutrientTargetKey = supplementTargets[0]?.nutrientTargetKey ?? null;
          nutrientTargetValue = supplementTargets[0]?.targetValue ?? null;
        } else if (
          item.matchedExisting &&
          Array.isArray(item.matchedExisting.supplementTargets) &&
          item.matchedExisting.supplementTargets.length > 0 &&
          item.raw.nutrientTargetKey === undefined
        ) {
          supplementTargets = item.matchedExisting
            .supplementTargets as unknown as DesignSupplementTarget[];
          nutrientTargetKey =
            item.matchedExisting.nutrientTargetKey ??
            supplementTargets[0]?.nutrientTargetKey ??
            null;
          nutrientTargetValue =
            item.matchedExisting.nutrientTargetValue ??
            supplementTargets[0]?.targetValue ??
            null;
        } else {
          supplementTargets = await this.resolveDesignSupplementTargetsForWrite(
            {
              nutritionFoodId: item.nutritionFoodId,
              legacyTargetKey: item.raw.nutrientTargetKey,
              legacyTargetValue: item.raw.nutrientTargetValue,
              weightG: item.weightG,
              includeInAssessment: item.includeInAssessment,
              baseTotalWeightG: snapshotTotalWeightG,
            },
          );
          nutrientTargetKey = supplementTargets[0]?.nutrientTargetKey ?? null;
          nutrientTargetValue = supplementTargets[0]?.targetValue ?? null;
        }
      }

      const hasSupplementAlternativesUpdate =
        item.raw.supplementAlternatives !== undefined;
      const supplementAlternatives = hasSupplementAlternativesUpdate
        ? normalizeAlternatives(item.raw.supplementAlternatives)
        : normalizeAlternatives(item.matchedExisting?.supplementAlternatives);

      preparedItems.push({
        ...item,
        preparationMethod,
        shouldRememberPreparation,
        nutrientTargetKey,
        nutrientTargetValue,
        supplementTargets,
        supplementAlternatives,
        hasSupplementAlternativesUpdate,
      });
    }

    const normalizeSupplementTargetsForCompare = (raw: unknown) => {
      if (!Array.isArray(raw) || raw.length === 0) return null;
      return raw
        .filter((entry): entry is Record<string, unknown> =>
          Boolean(entry && typeof entry === 'object'),
        )
        .map((entry) => ({
          fieldPath: String(entry.fieldPath ?? '').trim(),
          nutrientTargetKey:
            entry.nutrientTargetKey == null
              ? null
              : String(entry.nutrientTargetKey),
          label: entry.label == null ? null : String(entry.label),
          unit: entry.unit == null ? null : String(entry.unit),
          targetValue:
            entry.targetValue === undefined || entry.targetValue === null
              ? null
              : Number(entry.targetValue),
          expressionBasis:
            entry.expressionBasis == null
              ? null
              : String(entry.expressionBasis),
        }));
    };

    // 4. 无实质变化短路：避免误递增版本号导致营养报告或 AI 撤销失效（按语义字段规范化，不受 PostgreSQL jsonb 键序影响）
    const keepIds = Array.from(seenKeepIds);
    const isUnchanged =
      keepIds.length === existingDraft.items.length &&
      preparedItems.length === existingDraft.items.length &&
      preparedItems.every((item) => {
        const existing = item.matchedExisting;
        if (!existing) return false;
        return (
          existing.nutritionFoodId === item.nutritionFoodId &&
          (existing.ingredientId ?? null) === (item.ingredientId ?? null) &&
          Number(existing.weightG) === Number(item.weightG) &&
          (existing.includeInAssessment !== false) ===
            item.includeInAssessment &&
          (this.normalizePreparationMethod(existing.preparationMethod) ??
            null) === (item.preparationMethod ?? null) &&
          existing.sortOrder === item.sortOrder &&
          (existing.nutrientTargetKey ?? null) ===
            (item.nutrientTargetKey ?? null) &&
          (existing.nutrientTargetValue ?? null) ===
            (item.nutrientTargetValue ?? null) &&
          JSON.stringify(
            normalizeSupplementTargetsForCompare(existing.supplementTargets),
          ) ===
            JSON.stringify(
              normalizeSupplementTargetsForCompare(item.supplementTargets),
            ) &&
          JSON.stringify(
            normalizeAlternatives(existing.supplementAlternatives),
          ) === JSON.stringify(item.supplementAlternatives)
        );
      });

    if (isUnchanged) {
      const idMap: Record<string, string> = {};
      for (const item of preparedItems) {
        if (item.matchedExisting) {
          idMap[item.clientKey] = item.matchedExisting.id;
        }
      }
      const labeled = await this.withPreparationMethodLabels(existingDraft);
      const enriched = await this.withItemProfilesAndMemory(labeled);
      const ordered = this.withItemDisplayOrder(enriched);
      return {
        contentRevision: existingDraft.contentRevision,
        ingredientsRevision: existingDraft.ingredientsRevision,
        changed: false,
        items: ordered.items,
        idMap,
      };
    }

    // 5. 单事务原子对齐：先以原子条件更新锁定父草稿并递增版本号，再删旧/原地改/建新
    const idMap: Record<string, string> = {};
    await this.prisma.$transaction(async (tx) => {
      if (dto.expectedIngredientsRevision !== undefined) {
        const bumped = await tx.designRecipe.updateMany({
          where: {
            id: designRecipeId,
            ingredientsRevision: dto.expectedIngredientsRevision,
          },
          data: {
            contentRevision: { increment: 1 },
            ingredientsRevision: { increment: 1 },
          },
        });
        if (bumped.count === 0) {
          const current = await tx.designRecipe.findUnique({
            where: { id: designRecipeId },
            select: {
              ingredientsRevision: true,
              contentRevision: true,
            },
          });
          if (!current) {
            throw new NotFoundException(
              `Design recipe ${designRecipeId} not found`,
            );
          }
          throw new ConflictException({
            message: '配方刚刚已被其他操作更新，请刷新最新内容后再继续',
            code: 'INGREDIENTS_REVISION_CONFLICT',
            expectedIngredientsRevision: dto.expectedIngredientsRevision,
            currentIngredientsRevision: current.ingredientsRevision,
            currentContentRevision: current.contentRevision,
          });
        }
      } else {
        await this.bumpDesignRecipeRevision(tx, designRecipeId);
      }

      if (keepIds.length === 0) {
        await tx.designRecipeItem.deleteMany({
          where: { designRecipeId },
        });
      } else {
        await tx.designRecipeItem.deleteMany({
          where: {
            designRecipeId,
            id: { notIn: keepIds },
          },
        });
      }

      for (const item of preparedItems) {
        const supplementTargetsValue =
          item.isSupplement && item.supplementTargets
            ? this.toJsonValue(item.supplementTargets)
            : Prisma.DbNull;
        const supplementAlternativesField = item.hasSupplementAlternativesUpdate
          ? {
              supplementAlternatives: item.supplementAlternatives
                ? this.toJsonValue(item.supplementAlternatives)
                : Prisma.DbNull,
            }
          : {};

        if (item.matchedExisting) {
          await tx.designRecipeItem.update({
            where: { id: item.matchedExisting.id },
            data: {
              ingredientId: item.ingredientId,
              nutritionFoodId: item.nutritionFoodId,
              weightG: item.weightG,
              includeInAssessment: item.includeInAssessment,
              preparationMethod: item.preparationMethod,
              nutrientTargetKey: item.nutrientTargetKey,
              nutrientTargetValue: item.nutrientTargetValue,
              supplementTargets: supplementTargetsValue,
              ...supplementAlternativesField,
              sortOrder: item.sortOrder,
            },
          });
          idMap[item.clientKey] = item.matchedExisting.id;
        } else {
          const created = await tx.designRecipeItem.create({
            data: {
              designRecipeId,
              ingredientId: item.ingredientId,
              nutritionFoodId: item.nutritionFoodId,
              weightG: item.weightG,
              includeInAssessment: item.includeInAssessment,
              preparationMethod: item.preparationMethod,
              nutrientTargetKey: item.nutrientTargetKey,
              nutrientTargetValue: item.nutrientTargetValue,
              supplementTargets: supplementTargetsValue,
              ...(item.supplementAlternatives
                ? {
                    supplementAlternatives: this.toJsonValue(
                      item.supplementAlternatives,
                    ),
                  }
                : {}),
              sortOrder: item.sortOrder,
            },
            select: { id: true },
          });
          idMap[item.clientKey] = created.id;
        }
      }
    });

    // 6. 事务提交后再写预处理历史与生/熟档案偏好历史（仅对真正变动项，避免回滚脏写）
    for (const item of preparedItems) {
      if (item.shouldRememberPreparation && item.preparationMethod) {
        try {
          await (
            this.ingredientPreparationHistoryService as any
          )?.rememberProfileText?.(
            item.ingredientId ?? '',
            item.nutritionFoodId ?? '',
            item.preparationMethod,
            'MANUAL',
          );
        } catch (error) {
          this.logger.warn(
            `预处理历史写回失败（不阻断保存）：${(error as Error)?.message ?? String(error)}`,
          );
        }
      }
      if (
        !item.isSupplement &&
        item.ingredientId &&
        (!item.matchedExisting || item.nutritionFoodChanged)
      ) {
        await this.upsertIngredientProfileHistory(
          item.ingredientId,
          item.nutritionFoodId,
          context.userId,
        );
      }
    }

    const updatedDraft = await this.getDraft(designRecipeId, access);
    return {
      contentRevision: updatedDraft.contentRevision,
      ingredientsRevision: updatedDraft.ingredientsRevision,
      changed: true,
      items: updatedDraft.items,
      idMap,
    };
  }

  async addItem(
    designRecipeId: string,
    dto: AddRecipeDesignItemDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.assertDraftEditableByUser(designRecipeId, context);
    const data = await this.buildDesignItemCreateData(
      designRecipeId,
      draft,
      dto,
    );

    const created = await this.prisma.$transaction(async (tx) => {
      const item = await this.createDesignItemRow(tx, data);
      await this.bumpDesignRecipeRevision(tx, designRecipeId);
      return item;
    });
    if (
      data.ingredientId &&
      data.nutritionFoodId &&
      !(await this.isIngredientIdSupplement(data.ingredientId))
    ) {
      await this.upsertIngredientProfileHistory(
        data.ingredientId,
        data.nutritionFoodId,
        context.userId,
      );
    }
    return created;
  }

  /**
   * 判断一个营养档案（或指定原料）是不是补剂。
   *
   * Agent 侧的硬闸用：补剂只能经“提案 → 人工确认”写入，不允许用
   * edit_recipe 直接加。判断不了一律返回 false，交给真正的写入自己报错。
   */
  async isSupplementNutritionFoodTarget(input: {
    nutritionFoodId?: string | null;
    ingredientId?: string | null;
  }): Promise<boolean> {
    const info = await this.getSupplementNutritionFoodTargetInfo(input);
    return info.isSupplement;
  }

  /**
   * 查询营养档案/原料是否为补剂，以及是否已开启采购开关（定制单直写补剂校验用）。
   */
  async getSupplementNutritionFoodTargetInfo(input: {
    nutritionFoodId?: string | null;
    ingredientId?: string | null;
  }): Promise<{
    isSupplement: boolean;
    procurementEnabled: boolean;
    ingredientName?: string;
  }> {
    const nutritionFoodId = input.nutritionFoodId?.trim();
    if (!nutritionFoodId) {
      return { isSupplement: false, procurementEnabled: false };
    }
    const ingredientId =
      input.ingredientId?.trim() ||
      (await this.resolveDesignItemIngredientId({ nutritionFoodId }));
    if (!ingredientId) {
      return { isSupplement: false, procurementEnabled: false };
    }
    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: ingredientId },
      select: { id: true, name: true, type: true, procurementEnabled: true },
      take: 1,
    });
    const row = Array.isArray(ingredients) ? ingredients[0] : undefined;
    if (!row || row.type !== IngredientType.SUPPLEMENT) {
      return { isSupplement: false, procurementEnabled: false };
    }
    return {
      isSupplement: true,
      procurementEnabled: row.procurementEnabled === true,
      ingredientName: row.name,
    };
  }

  /**
   * 识别待编辑原料的类型（补剂 / 食用盐 / 功能性油脂 / 其他普通食材），
   * 严格按结构化分类 `cfct_class` / `category` / `preparationState` 与食用盐白名单判定，
   * 绝不按名称子串“油”误放行油麦菜等普通食材。
   */
  async resolveEditTargetClassification(input: {
    nutritionFoodId?: string | null;
    ingredientId?: string | null;
  }): Promise<{
    kind: 'SUPPLEMENT' | 'EDIBLE_SALT' | 'FUNCTIONAL_OIL' | 'OTHER';
    procurementEnabled: boolean;
    ingredientName?: string;
  }> {
    const nutritionFoodId = input.nutritionFoodId?.trim();
    const nutritionFood = nutritionFoodId
      ? await this.prisma.nutritionFood.findUnique({
          where: { id: nutritionFoodId },
          select: {
            id: true,
            name: true,
            displayNameZh: true,
            category: true,
            preparationState: true,
          },
        })
      : null;

    const ingredientId =
      input.ingredientId?.trim() ||
      (nutritionFoodId
        ? await this.resolveDesignItemIngredientId({ nutritionFoodId })
        : null);

    const ingredient = ingredientId
      ? await this.prisma.ingredient.findUnique({
          where: { id: ingredientId },
          select: {
            id: true,
            name: true,
            type: true,
            procurementEnabled: true,
            properties: true,
          },
        })
      : null;

    const displayName =
      ingredient?.name ??
      nutritionFood?.displayNameZh ??
      nutritionFood?.name ??
      undefined;

    if (
      ingredient?.type === IngredientType.SUPPLEMENT ||
      (!ingredient && nutritionFood?.category === NutritionFoodCategory.SUPPLEMENT)
    ) {
      return {
        kind: 'SUPPLEMENT',
        procurementEnabled: ingredient?.procurementEnabled === true,
        ingredientName: displayName,
      };
    }

    if (
      (ingredient?.name && isEdibleSaltName(ingredient.name)) ||
      (nutritionFood?.displayNameZh && isEdibleSaltName(nutritionFood.displayNameZh)) ||
      (nutritionFood?.name && isEdibleSaltName(nutritionFood.name))
    ) {
      return {
        kind: 'EDIBLE_SALT',
        procurementEnabled: true,
        ingredientName: displayName,
      };
    }

    const props =
      ingredient?.properties &&
      typeof ingredient.properties === 'object' &&
      !Array.isArray(ingredient.properties)
        ? (ingredient.properties as Record<string, unknown>)
        : {};
    const cfctClass =
      typeof props.cfct_class === 'string' ? props.cfct_class.trim() : '';
    const isFunctionalOil =
      cfctClass === '油脂类' ||
      nutritionFood?.category === NutritionFoodCategory.OIL ||
      nutritionFood?.preparationState === 'OIL';

    if (isFunctionalOil) {
      return {
        kind: 'FUNCTIONAL_OIL',
        procurementEnabled: true,
        ingredientName: displayName,
      };
    }

    return {
      kind: 'OTHER',
      procurementEnabled: false,
      ingredientName: displayName,
    };
  }

  /**
   * 模拟执行一组 `edit_recipe` 操作前后的评估结果（只读，不落库），
   * 用于 SUPPLEMENT 阶段微调食用盐/功能性油脂前的宏量与方案红线拦截校验。
   */
  async previewDraftAfterOpsForAgent(
    id: string,
    access: RecipeDesignerAccessInput,
    ops: RecipeEditOp[],
  ): Promise<{
    beforeAssess: DesignRecipeAssessmentResult;
    afterAssess: DesignRecipeAssessmentResult;
  }> {
    const draft = await this.getDraft(id, access);
    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('已发布草稿不能预览编辑');
    }
    if (!draft.fediafDogScenario) {
      throw new BadRequestException('草稿缺少营养阶段（FEDIAF 场景）');
    }

    const baseTargets = await this.targetProvider.getTargets(
      draft.fediafDogScenario,
    );
    const targets = await this.resolveEffectiveTargetsForDraft(id, baseTargets);
    const beforeAssess = await this.assessLoadedDraft(draft, targets);

    // 拉取 ops 里新涉及的 NutritionFood 与 Ingredient，构造内存草稿克隆
    const neededNfIds = new Set<string>();
    const neededIngIds = new Set<string>();
    for (const op of ops) {
      if ('nutritionFoodId' in op && op.nutritionFoodId) {
        neededNfIds.add(op.nutritionFoodId);
      }
      if ('ingredientId' in op && op.ingredientId) {
        neededIngIds.add(op.ingredientId);
      }
    }

    const [extraFoods, extraIngredients] = await Promise.all([
      neededNfIds.size > 0
        ? this.prisma.nutritionFood.findMany({
            where: { id: { in: Array.from(neededNfIds) } },
            include: {
              mappings: {
                include: {
                  ingredient: {
                    select: {
                      id: true,
                      name: true,
                      type: true,
                      unitDisplayLabel: true,
                      purchaseUnit: true,
                      properties: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
      neededIngIds.size > 0
        ? this.prisma.ingredient.findMany({
            where: { id: { in: Array.from(neededIngIds) } },
            select: {
              id: true,
              name: true,
              type: true,
              unitDisplayLabel: true,
              purchaseUnit: true,
              properties: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const foodById = new Map(extraFoods.map((f) => [f.id, f]));
    const ingById = new Map(extraIngredients.map((i) => [i.id, i]));

    let nextItems = [...(draft.items ?? [])] as any[];
    for (const op of ops) {
      if (op.op === 'remove') {
        nextItems = nextItems.filter((it) => it.id !== op.itemId);
        continue;
      }
      if (op.op === 'set_weight') {
        nextItems = nextItems.map((it) =>
          it.id === op.itemId ? { ...it, weightG: op.weightG } : it,
        );
        continue;
      }
      if (op.op === 'update_item') {
        const nextFood = op.nutritionFoodId
          ? foodById.get(op.nutritionFoodId)
          : undefined;
        nextItems = nextItems.map((it) =>
          it.id === op.itemId
            ? {
                ...it,
                ...(op.weightG !== undefined ? { weightG: op.weightG } : {}),
                ...(nextFood
                  ? {
                      nutritionFoodId: nextFood.id,
                      nutritionFood: nextFood,
                    }
                  : {}),
              }
            : it,
        );
        continue;
      }
      if (op.op === 'add') {
        const nf = foodById.get(op.nutritionFoodId);
        if (!nf) {
          throw new BadRequestException(`营养档案 ${op.nutritionFoodId} 不存在`);
        }
        const resolvedIng =
          (op.ingredientId ? ingById.get(op.ingredientId) : null) ??
          nf.mappings?.find((m: any) => m.isPrimary)?.ingredient ??
          nf.mappings?.[0]?.ingredient ??
          null;
        nextItems.push({
          id: `virtual-add-${nextItems.length}`,
          nutritionFoodId: nf.id,
          ingredientId: resolvedIng?.id ?? op.ingredientId ?? null,
          weightG: op.weightG,
          ingredient: resolvedIng,
          nutritionFood: nf,
          supplementTargets: op.supplementTargets ?? [],
        });
        continue;
      }
      if (op.op === 'replace') {
        const nf = foodById.get(op.nutritionFoodId);
        if (!nf) {
          throw new BadRequestException(`营养档案 ${op.nutritionFoodId} 不存在`);
        }
        const resolvedIng =
          (op.ingredientId ? ingById.get(op.ingredientId) : null) ??
          nf.mappings?.find((m: any) => m.isPrimary)?.ingredient ??
          nf.mappings?.[0]?.ingredient ??
          null;
        nextItems = nextItems.map((it) =>
          it.id === op.itemId
            ? {
                ...it,
                ...(op.weightG !== undefined ? { weightG: op.weightG } : {}),
                nutritionFoodId: nf.id,
                ingredientId: resolvedIng?.id ?? it.ingredientId,
                ingredient: resolvedIng ?? it.ingredient,
                nutritionFood: nf,
              }
            : it,
        );
      }
    }

    const afterDraft = { ...draft, items: nextItems } as DesignRecipeWithItems;
    const afterAssess = await this.assessLoadedDraft(afterDraft, targets);
    return { beforeAssess, afterAssess };
  }

  /**
   * 组装确定性补剂求解器所需的全部上下文：有效目标（含临床方案叠加）、
   * 当前草稿原料（精确营养档案与单位）、全部已开启采购且已验证的补剂档案，
   * 以及用于低钠/无盐补钠的食用盐候选和狗狗过敏/忌口避让信号。
   */
  async getSupplementSolverContext(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<{
    draftId: string;
    contentRevision: number;
    scenario: FediafDogScenarioCode;
    targets: FediafAssessmentTarget[];
    draftItems: SolverExistingItemInput[];
    catalogSupplements: SolverCandidateSupplementInput[];
    edibleSaltCandidate: SolverEdibleSaltCandidate | null;
  }> {
    const draft = await this.getDraft(id, access);
    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('已发布草稿不能调用补剂求解器');
    }
    if (!draft.fediafDogScenario) {
      throw new BadRequestException('草稿缺少营养阶段（FEDIAF 场景）');
    }

    const baseTargets = await this.targetProvider.getTargets(
      draft.fediafDogScenario,
    );
    const targets = await this.resolveEffectiveTargetsForDraft(id, baseTargets);

    const allergyTerms = await this.resolveDraftAllergyAvoidTerms(draft);
    const medicalTerms = Array.from(
      new Set([...allergyTerms.blockingTerms, ...allergyTerms.warningTerms]),
    );
    const hasConflict = async (name: string): Promise<boolean> => {
      if (!name) return false;
      if (medicalTerms.length > 0) {
        if (this.allergenVocabulary) {
          const hits = await this.allergenVocabulary.matchIngredients({
            dogAllergens: medicalTerms,
            ingredientNames: [name],
          });
          if (hits.length > 0) return true;
        } else if (
          medicalTerms.some((term) => itemMatchesAvoidTerm(name, term))
        ) {
          return true;
        }
      }
      return allergyTerms.avoidTerms.some((term) =>
        itemMatchesAvoidTerm(name, term),
      );
    };

    const existingItems = (Array.isArray(draft.items) ? draft.items : []).filter(
      (item) => this.isItemIncludedInAssessment(item),
    );
    const inDraftByKey = new Map<string, number>();
    const draftItems: SolverExistingItemInput[] = await Promise.all(
      existingItems.map(async (item) => {
        const name = this.resolveIngredientDisplayName(item);
        const type = this.resolveIngredientType(item);
    const profile = this.toAssessmentNutritionProfile(item);
        const metaUnit = String(
          (profile as any)?.meta?.amountUnitLabel ??
            (profile as any)?.meta?.servingUnitLabel ??
            '',
        ).trim();
        const amountUnit =
          type === IngredientType.SUPPLEMENT
            ? metaUnit ||
              this.resolveSupplementServingUnitLabel(item) ||
              '份'
            : 'g';
        const key = `${item.ingredientId ?? ''}::${item.nutritionFoodId ?? ''}`;
        if (type === IngredientType.SUPPLEMENT) {
          inDraftByKey.set(
            key,
            (inDraftByKey.get(key) ?? 0) + Number(item.weightG ?? 0),
          );
        }
        return {
          itemId: item.id,
          ingredientId: item.ingredientId ?? null,
          nutritionFoodId: item.nutritionFoodId ?? null,
          name,
          ingredientType: type,
          weightG: Number(item.weightG ?? 0),
          amountUnit,
          nutritionProfile: profile,
          isEdibleSalt: type !== IngredientType.SUPPLEMENT && isEdibleSaltName(name),
          allergenFlag: await hasConflict(name),
        };
      }),
    );

    const verifiedMappingWhere = {
      nutritionFood: { status: NutritionFoodStatus.VERIFIED },
    };

    const rawSupplements = await this.prisma.ingredient.findMany({
      where: {
        type: IngredientType.SUPPLEMENT,
        procurementEnabled: true,
        nutritionFoodMappings: { some: verifiedMappingWhere },
      },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        unitDisplayLabel: true,
        properties: true,
        nutritionFoodMappings: {
          where: verifiedMappingWhere,
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: {
            isPrimary: true,
            nutritionFoodId: true,
            nutritionFood: {
              select: {
                id: true,
                name: true,
                displayNameZh: true,
                nutritionData: true,
                defaultSupplementTargets: true,
              },
            },
          },
        },
      },
    });

    const catalogSupplements: SolverCandidateSupplementInput[] = [];
    for (const ing of rawSupplements) {
      const mapping =
        ing.nutritionFoodMappings.find((m) => m.isPrimary) ??
        ing.nutritionFoodMappings[0];
      if (!mapping?.nutritionFood) continue;

      let profile = this.toNutritionProfile(mapping.nutritionFood.nutritionData);
      if (!profile) continue;

      const unitLabel =
        String(ing.unitDisplayLabel ?? '').trim() ||
        readSupplementDisplayUnit(ing.properties) ||
        (ing.baseUnit === BaseUnit.G ? 'g' : '份');
      profile = this.ensureServingUnitOnProfile(profile, unitLabel) ?? profile;
      const effectiveUnit =
        String(
          (profile as any).meta?.amountUnitLabel ??
            (profile as any).meta?.servingUnitLabel ??
            unitLabel,
        ).trim() || '份';

      const defaultTargetsRaw = mapping.nutritionFood.defaultSupplementTargets;
      const defaultSupplementTargets = Array.isArray(defaultTargetsRaw)
        ? defaultTargetsRaw
            .map((t: any) =>
              typeof t === 'string' ? t : String(t?.fieldPath ?? ''),
            )
            .filter(Boolean)
        : [];

      const k = `${ing.id}::${mapping.nutritionFood.id}`;
      const inDraftW = inDraftByKey.get(k) ?? 0;

      catalogSupplements.push({
        ingredientId: ing.id,
        ingredientName: ing.name,
        nutritionFoodId: mapping.nutritionFood.id,
        nutritionFoodName:
          mapping.nutritionFood.displayNameZh ?? mapping.nutritionFood.name,
        amountUnit: effectiveUnit,
        nutritionProfile: profile,
        defaultSupplementTargets,
        hasAllergenConflict: await hasConflict(ing.name),
        alreadyInDraft: inDraftByKey.has(k),
        inDraftWeightG: inDraftW,
      });
    }

    // 查一份库内已验证的食用盐作为补钠/电解质平衡候选（若草稿尚未加盐）
    const saltCandidates = await this.prisma.ingredient.findMany({
      where: {
        type: IngredientType.FOOD,
        name: { contains: '盐' },
        nutritionFoodMappings: { some: verifiedMappingWhere },
      },
      orderBy: { name: 'asc' },
      take: 10,
      select: {
        id: true,
        name: true,
        nutritionFoodMappings: {
          where: verifiedMappingWhere,
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: {
            isPrimary: true,
            nutritionFoodId: true,
            nutritionFood: {
              select: { id: true, name: true, nutritionData: true },
            },
          },
        },
      },
    });
    let matchedSalt: (typeof saltCandidates)[number] | undefined;
    for (const cand of saltCandidates) {
      if (
        isEdibleSaltName(cand.name) &&
        cand.nutritionFoodMappings.length > 0 &&
        !(await hasConflict(cand.name))
      ) {
        matchedSalt = cand;
        break;
      }
    }
    const matchedSaltMapping = matchedSalt?.nutritionFoodMappings[0];
    const edibleSaltCandidate: SolverEdibleSaltCandidate | null =
      matchedSalt && matchedSaltMapping?.nutritionFood
        ? {
            ingredientId: matchedSalt.id,
            ingredientName: matchedSalt.name,
            nutritionFoodId: matchedSaltMapping.nutritionFood.id,
            nutritionProfile: this.toNutritionProfile(
              matchedSaltMapping.nutritionFood.nutritionData,
            ),
          }
        : null;

    return {
      draftId: draft.id,
      contentRevision: draft.contentRevision,
      scenario: draft.fediafDogScenario,
      targets,
      draftItems,
      catalogSupplements,
      edibleSaltCandidate,
    };
  }

  private async resolveDraftAllergyAvoidTerms(
    draft: DesignRecipeWithItems,
  ): Promise<{
    blockingTerms: string[];
    warningTerms: string[];
    avoidTerms: string[];
  }> {
    const dogId = (draft as { customerDogId?: string | null }).customerDogId;
    if (!dogId) {
      return { blockingTerms: [], warningTerms: [], avoidTerms: [] };
    }
    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: {
        allergyFoods: true,
        allergyRecords: { select: { allergen: true, certainty: true } },
      },
    });
    const blocking: string[] = [];
    const warning: string[] = [];
    for (const record of dog?.allergyRecords ?? []) {
      const certainty = String(record.certainty || 'SUSPECTED').toUpperCase();
      if (certainty === 'RULED_OUT') continue;
      const terms = splitAllergyKeywords(record.allergen);
      if (certainty === 'CONFIRMED') {
        blocking.push(...terms);
      } else {
        warning.push(...terms);
      }
    }
    warning.push(...splitAllergyKeywords(dog?.allergyFoods));
    const blockingSet = new Set(blocking);
    const blockingTerms = Array.from(new Set(blocking.filter(Boolean)));
    const warningTerms = Array.from(
      new Set(warning.filter((term) => term && !blockingSet.has(term))),
    );

    const orderId = (draft as any)?.series?.orderId ?? null;
    const order = orderId
      ? await this.prisma.customRecipeOrder.findUnique({
          where: { id: orderId },
          select: {
            allergyText: true,
            additionalNotes: true,
            dislikedIngredients: true,
            allergies: true,
          },
        })
      : null;
    const [latestMedical, latestCheckup] = await Promise.all([
      this.prisma.medicalRecord.findFirst({
        where: { dogId },
        orderBy: { visitDate: 'desc' },
        select: { treatment: true, notes: true },
      }),
      this.prisma.checkupRecord?.findFirst
        ? this.prisma.checkupRecord.findFirst({
            where: { dogId },
            orderBy: { checkupDate: 'desc' },
            select: { recommendations: true, notes: true },
          })
        : Promise.resolve(null),
    ]);
    const avoidTerms = extractAvoidTerms([
      order?.allergyText,
      order?.additionalNotes,
      ...(order?.dislikedIngredients ?? []),
      ...(order?.allergies ?? []),
      latestMedical?.treatment,
      latestMedical?.notes,
      latestCheckup?.recommendations,
      latestCheckup?.notes,
    ]);

    return { blockingTerms, warningTerms, avoidTerms };
  }

  /**
   * 一次加入多项（补剂提案整批确认用）。
   *
   * 与逐条 addItem 的差别只有两点：只递增一次修订号；所有行在同一个事务里
   * 写入，任何一条失败整批回滚 —— 不会出现“前三条进了配方、第四条报错”的半批。
   */
  async addItems(
    designRecipeId: string,
    dtos: AddRecipeDesignItemDto[],
    access: RecipeDesignerAccessInput,
  ) {
    if (dtos.length === 0) {
      return [];
    }
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.assertDraftEditableByUser(designRecipeId, context);
    const agg = await this.prisma.designRecipeItem.aggregate({
      where: { designRecipeId },
      _max: { sortOrder: true },
    });
    let nextSortOrder = (agg._max.sortOrder ?? -1) + 1;
    const dataList: Prisma.DesignRecipeItemUncheckedCreateInput[] = [];
    for (const dto of dtos) {
      dataList.push(
        // 显式排序优先；否则按当前末尾顺延，避免同批所有行拿到同一个 sort_order。
        await this.buildDesignItemCreateData(
          designRecipeId,
          draft,
          dto,
          nextSortOrder,
        ),
      );
      nextSortOrder += 1;
    }

    const createdItems = await this.prisma.$transaction(async (tx) => {
      const created = [];
      for (const data of dataList) {
        created.push(await this.createDesignItemRow(tx, data));
      }
      await this.bumpDesignRecipeRevision(tx, designRecipeId);
      return created;
    });
    for (const data of dataList) {
      if (
        data.ingredientId &&
        data.nutritionFoodId &&
        !(await this.isIngredientIdSupplement(data.ingredientId))
      ) {
        await this.upsertIngredientProfileHistory(
          data.ingredientId,
          data.nutritionFoodId,
          context.userId,
        );
      }
    }
    return createdItems;
  }

  /** 组装一条设计项要写的数据（不落库）。 */
  private async buildDesignItemCreateData(
    designRecipeId: string,
    draft: { totalWeightG: number },
    dto: AddRecipeDesignItemDto,
    sortOrderOverride?: number,
  ): Promise<Prisma.DesignRecipeItemUncheckedCreateInput> {
    const ingredientId = await this.resolveDesignItemIngredientId(dto);
    const resolvedPreparationMethod =
      await this.resolveDesignItemPreparationMethod(
        dto.preparationMethod,
        ingredientId,
        dto.nutritionFoodId,
      );
    const preparationData = {
      preparationMethod: resolvedPreparationMethod,
    };
    const shouldPersistNutrientTarget =
      await this.isIngredientIdSupplement(ingredientId);
    /**
     * 补剂必须显式给出目标营养素（或由营养档案默认目标带出）。
     * 没有任何目标时直接 400，绝不按「移除后缺口」反向推断 ——
     * 纤维素粉这类功能性补剂永远不会造成缺口。
     */
    const supplementTargets = shouldPersistNutrientTarget
      ? await this.resolveDesignSupplementTargetsForWrite({
          nutritionFoodId: dto.nutritionFoodId,
          explicitTargets: dto.supplementTargets,
          legacyTargetKey: dto.nutrientTargetKey,
          legacyTargetValue: dto.nutrientTargetValue,
          weightG: dto.weightG,
          includeInAssessment: dto.includeInAssessment ?? true,
          baseTotalWeightG: draft?.totalWeightG,
        })
      : [];

    // 未显式指定排序时，自动排到当前草稿明细末尾，避免新增项 sort_order 全部为 0 导致顺序冲突
    let sortOrder = dto.sortOrder ?? sortOrderOverride;
    if (sortOrder === undefined) {
      const agg = await this.prisma.designRecipeItem.aggregate({
        where: { designRecipeId },
        _max: { sortOrder: true },
      });
      sortOrder = (agg._max.sortOrder ?? -1) + 1;
    }

    return {
      designRecipeId,
      ingredientId,
      nutritionFoodId: dto.nutritionFoodId,
      weightG: dto.weightG,
      ...preparationData,
      ...(shouldPersistNutrientTarget
        ? {
            nutrientTargetKey: supplementTargets[0]?.nutrientTargetKey ?? null,
            nutrientTargetValue: supplementTargets[0]?.targetValue ?? null,
            supplementTargets: this.toJsonValue(supplementTargets),
          }
        : {}),
      sortOrder,
      includeInAssessment: dto.includeInAssessment ?? true,
    } as Prisma.DesignRecipeItemUncheckedCreateInput & {
      supplementTargets?: Prisma.InputJsonValue;
    };
  }

  private async createDesignItemRow(
    tx: Prisma.TransactionClient,
    data: Prisma.DesignRecipeItemUncheckedCreateInput,
  ) {
    return tx.designRecipeItem.create({
      data,
      select: DESIGN_RECIPE_ITEM_CLIENT_SELECT,
    });
  }

  private async bumpDesignRecipeRevision(
    tx: Prisma.TransactionClient,
    designRecipeId: string,
  ) {
    await tx.designRecipe.update({
      where: { id: designRecipeId },
      data: {
        contentRevision: { increment: 1 },
        ingredientsRevision: { increment: 1 },
      },
    });
  }

  async updateItem(
    itemId: string,
    dto: UpdateRecipeDesignItemDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.assertItemEditableByUser(itemId, context);
    const currentItem = await this.prisma.designRecipeItem.findUnique({
      where: { id: itemId },
      select: {
        ingredientId: true,
        nutritionFoodId: true,
        preparationMethod: true,
        ingredient: { select: { type: true } },
      },
    });
    if (!currentItem) {
      throw new NotFoundException(`Design recipe item ${itemId} not found`);
    }

    if (dto.nutritionFoodId) {
      const current = currentItem;
      if (current.nutritionFoodId !== dto.nutritionFoodId) {
        const profile = await this.prisma.nutritionFood.findUnique({
          where: { id: dto.nutritionFoodId },
          select: {
            id: true,
            mappings: { select: { ingredientId: true } },
          },
        });
        if (!profile) {
          throw new NotFoundException(
            `Nutrition food ${dto.nutritionFoodId} not found`,
          );
        }
        if (
          current.ingredientId &&
          !profile.mappings.some(
            (mapping) => mapping.ingredientId === current.ingredientId,
          )
        ) {
          throw new BadRequestException(
            '这个营养档案不属于当前原料，不能直接切换',
          );
        }
        if (current.ingredient?.type === IngredientType.SUPPLEMENT) {
          throw new BadRequestException(
            '补剂换营养档案请删除后重新添加，避免补剂目标错配',
          );
        }
      }
    }

    const changesSupplementTargets =
      dto.supplementTargets !== undefined ||
      dto.nutrientTargetKey !== undefined;
    let supplementTargets: DesignSupplementTarget[] | undefined;
    let supplementTargetData: {
      nutrientTargetKey?: string | null;
      nutrientTargetValue?: number | null;
      supplementTargets?: Prisma.InputJsonValue;
    } = {};

    if (changesSupplementTargets) {
      const item = await this.prisma.designRecipeItem.findUnique({
        where: { id: itemId },
        select: {
          id: true,
          ingredientId: true,
          nutritionFoodId: true,
          weightG: true,
          includeInAssessment: true,
          ingredient: { select: { type: true } },
          nutritionFood: {
            select: {
              id: true,
              name: true,
              nutritionData: true,
              mappings: {
                select: {
                  ingredientId: true,
                  isPrimary: true,
                  ingredient: { select: { type: true } },
                },
              },
            },
          },
        },
      });
      if (!item) {
        throw new NotFoundException(`Design recipe item ${itemId} not found`);
      }

      const isSupplementItem =
        item.ingredient?.type === IngredientType.SUPPLEMENT ||
        (item.ingredient?.type !== IngredientType.FOOD &&
          this.resolveIngredientType(
            item as unknown as DesignRecipeItemWithFood,
          ) === IngredientType.SUPPLEMENT);

      if (isSupplementItem) {
        /**
         * 补剂目标允许改，但不允许「改成空」或塞进未知字段：
         * 空数组 / null / 未知 fieldPath / 档案里为 0 的字段一律 400，
         * 不能静默丢弃后让补剂变成无目标状态。
         */
        const explicitTargets =
          dto.supplementTargets !== undefined
            ? dto.supplementTargets
            : this.buildLegacySupplementTargetPayload(
                dto.nutrientTargetKey,
                dto.nutrientTargetValue,
              );
        if (
          explicitTargets === null ||
          (Array.isArray(explicitTargets) && explicitTargets.length === 0)
        ) {
          throw new BadRequestException(
            '补剂必须至少保留一个目标营养素，不能清空目标',
          );
        }

        supplementTargets = await this.resolveDesignSupplementTargetsForWrite({
          nutritionFoodId: item.nutritionFoodId ?? '',
          explicitTargets,
          weightG: dto.weightG ?? item.weightG,
          includeInAssessment:
            dto.includeInAssessment ?? item.includeInAssessment,
          baseTotalWeightG: draft?.totalWeightG,
        });
        supplementTargetData = {
          nutrientTargetKey: supplementTargets[0]?.nutrientTargetKey ?? null,
          nutrientTargetValue: supplementTargets[0]?.targetValue ?? null,
          supplementTargets: this.toJsonValue(supplementTargets),
        };
      }
    }

    const targetNutritionFoodId =
      dto.nutritionFoodId ?? currentItem.nutritionFoodId ?? null;
    const nutritionFoodChanged =
      Boolean(dto.nutritionFoodId) &&
      String(dto.nutritionFoodId) !== String(currentItem.nutritionFoodId ?? '');
    let resolvedPreparationMethod: string | null;
    if (dto.preparationMethod === undefined && !nutritionFoodChanged) {
      // 没换档案、也没人工改预处理：保留原值，不重复写历史。
      resolvedPreparationMethod = this.normalizePreparationMethod(
        currentItem.preparationMethod,
      );
    } else {
      resolvedPreparationMethod =
        await this.resolveDesignItemPreparationMethod(
          dto.preparationMethod,
          currentItem.ingredientId,
          targetNutritionFoodId,
        );
    }
    const preparationData =
      dto.preparationMethod !== undefined || nutritionFoodChanged
        ? { preparationMethod: resolvedPreparationMethod }
        : {};

    const data = {
      ...(dto.nutritionFoodId
        ? { nutritionFoodId: dto.nutritionFoodId }
        : {}),
      ...(dto.weightG !== undefined ? { weightG: dto.weightG } : {}),
      ...preparationData,
      ...(dto.nutrientTargetKey !== undefined
        ? { nutrientTargetKey: dto.nutrientTargetKey }
        : {}),
      ...(dto.nutrientTargetValue !== undefined
        ? { nutrientTargetValue: dto.nutrientTargetValue }
        : {}),
      // 补剂目标定义与计算值一起写回（覆盖上面的 legacy 单目标字段）
      ...supplementTargetData,
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      ...(dto.includeInAssessment !== undefined
        ? { includeInAssessment: dto.includeInAssessment }
        : {}),
    } as Prisma.DesignRecipeItemUncheckedUpdateInput & {
      supplementTargets?: Prisma.InputJsonValue | null;
    };

    const updated = await this.prisma.$transaction(async (tx) => {
      const item = await tx.designRecipeItem.update({
        where: { id: itemId },
        data,
        select: DESIGN_RECIPE_ITEM_CLIENT_SELECT,
      });
      await tx.designRecipe.update({
        where: { id: draft.id },
        data: {
          contentRevision: { increment: 1 },
          ingredientsRevision: { increment: 1 },
        },
      });
      return item;
    });
    if (
      nutritionFoodChanged &&
      currentItem.ingredientId &&
      dto.nutritionFoodId &&
      currentItem.ingredient?.type !== IngredientType.SUPPLEMENT
    ) {
      await this.upsertIngredientProfileHistory(
        currentItem.ingredientId,
        dto.nutritionFoodId,
        context.userId,
      );
    }
    return updated;
  }

  /**
   * 替换草稿明细（2026-10-24 · P0b-2b）。
   *
   * 删除旧项 + 创建新项 + 递增 contentRevision 在同一个事务里完成；
   * 排序、是否参与评估和未显式覆盖的预处理沿用旧值。
   */
  async replaceItem(
    itemId: string,
    dto: ReplaceRecipeDesignItemDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const current = await this.assertItemEditableByUser(itemId, context);
    const ingredientId = await this.resolveDesignItemIngredientId(dto);

    const duplicate = await this.prisma.designRecipeItem.findFirst({
      where: {
        designRecipeId: current.id,
        nutritionFoodId: dto.nutritionFoodId,
        id: { not: itemId },
      },
    });
    if (duplicate) {
      throw new BadRequestException('这个原料已经在配方里');
    }

    const weightG = dto.weightG ?? current.weightG;
    const ingredientChanged =
      String(ingredientId ?? '').trim() !==
      String(current.ingredientId ?? '').trim();
    const nutritionFoodChanged =
      String(dto.nutritionFoodId ?? '').trim() !==
      String(current.nutritionFoodId ?? '').trim();
    // 换原料/档案时不能沿用旧写法；没有显式传入就按新组合带出。
    let resolvedPreparationMethod: string | null;
    if (
      dto.preparationMethod === undefined &&
      !ingredientChanged &&
      !nutritionFoodChanged
    ) {
      resolvedPreparationMethod = this.normalizePreparationMethod(
        current.preparationMethod,
      );
    } else {
      resolvedPreparationMethod =
        await this.resolveDesignItemPreparationMethod(
          dto.preparationMethod,
          ingredientId,
          dto.nutritionFoodId,
        );
    }
    const preparationData = {
      preparationMethod: resolvedPreparationMethod,
    };

    /**
     * 换入补剂时必须带目标定义；换入普通原料时目标字段全部清空，
     * 不能把旧补剂的目标带到新原料上。
     */
    const shouldPersistNutrientTarget =
      await this.isIngredientIdSupplement(ingredientId);
    const supplementTargets = shouldPersistNutrientTarget
      ? await this.resolveDesignSupplementTargetsForWrite({
          nutritionFoodId: dto.nutritionFoodId,
          explicitTargets: undefined,
          legacyTargetKey: undefined,
          legacyTargetValue: undefined,
          weightG,
          includeInAssessment: current.includeInAssessment,
          baseTotalWeightG: current.totalWeightG,
        })
      : [];

    const data = {
      designRecipeId: current.id,
      ingredientId,
      nutritionFoodId: dto.nutritionFoodId,
      weightG,
      ...preparationData,
      ...(shouldPersistNutrientTarget
        ? {
            nutrientTargetKey: supplementTargets[0]?.nutrientTargetKey ?? null,
            nutrientTargetValue: supplementTargets[0]?.targetValue ?? null,
            supplementTargets: this.toJsonValue(supplementTargets),
          }
        : {
            nutrientTargetKey: null,
            nutrientTargetValue: null,
            supplementTargets: Prisma.DbNull,
          }),
      sortOrder: current.sortOrder,
      includeInAssessment: current.includeInAssessment,
    } satisfies Prisma.DesignRecipeItemUncheckedCreateInput;

    return this.prisma.$transaction(async (tx) => {
      await tx.designRecipeItem.delete({ where: { id: itemId } });
      const created = await tx.designRecipeItem.create({
        data,
        select: DESIGN_RECIPE_ITEM_CLIENT_SELECT,
      });
      await tx.designRecipe.update({
        where: { id: current.id },
        data: {
          contentRevision: { increment: 1 },
          ingredientsRevision: { increment: 1 },
        },
      });
      return created;
    });
  }

  async reorderItems(
    designRecipeId: string,
    dto: ReorderRecipeDesignItemsDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    await this.assertDraftEditableByUser(designRecipeId, context);
    const items = dto.items ?? [];
    if (items.length === 0) throw new BadRequestException('排序项不能为空');
    const seenItemIds = new Set<string>();
    const normalizedItems = items.map((item) => {
      const itemId = String(item.id || '').trim();
      const sortOrder = Number(item.sortOrder);
      if (!itemId || !Number.isFinite(sortOrder) || sortOrder < 0)
        throw new BadRequestException('排序项格式不正确');
      if (seenItemIds.has(itemId))
        throw new BadRequestException('排序项不能重复');
      seenItemIds.add(itemId);
      return { id: itemId, sortOrder };
    });
    return this.prisma.$transaction(async (tx) => {
      let updatedCount = 0;
      for (const item of normalizedItems) {
        const result = await tx.designRecipeItem.updateMany({
          where: { id: item.id, designRecipeId },
          data: { sortOrder: item.sortOrder },
        });
        if (result.count !== 1)
          throw new NotFoundException(
            `Design recipe item ${item.id} not found`,
          );
        updatedCount += result.count;
      }
      await tx.designRecipe.update({
        where: { id: designRecipeId },
        data: {
          contentRevision: { increment: 1 },
          ingredientsRevision: { increment: 1 },
        },
      });
      return { updatedCount };
    });
  }

  async updateItemOrder(
    designRecipeId: string,
    itemIds: string[],
    access: RecipeDesignerAccessInput,
  ): Promise<Array<{ id: string; sortOrder: number }>> {
    const context = normalizeRecipeDesignerAccessContext(access);

    for (
      let attempt = 1;
      attempt <= DESIGN_RECIPE_ITEM_ORDER_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const draft = await tx.designRecipe.findUnique({
              where: { id: designRecipeId },
              select: {
                id: true,
                createdBy: true,
                status: true,
                publishedRecipeId: true,
                publishedAt: true,
                seriesId: true,
                seriesLifeStage: true,
              },
            });
            await this.assertEditableDraft(draft, designRecipeId, context);

            if (new Set(itemIds).size !== itemIds.length) {
              throw new BadRequestException('原料排序包含重复项');
            }

            const items = await tx.designRecipeItem.findMany({
              where: { designRecipeId },
              select: { id: true, sortOrder: true },
            });
            const existingIds = new Set(items.map((item) => item.id));

            if (
              items.length !== itemIds.length ||
              itemIds.some((itemId) => !existingIds.has(itemId))
            ) {
              throw new BadRequestException(
                '原料排序必须包含当前草稿的全部原料',
              );
            }

            const currentOrderById = new Map(
              items.map((item) => [item.id, item.sortOrder]),
            );
            const changedItems = itemIds
              .map((id, sortOrder) => ({ id, sortOrder }))
              .filter(
                ({ id, sortOrder }) => currentOrderById.get(id) !== sortOrder,
              );

            await Promise.all(
              changedItems.map(({ id, sortOrder }) =>
                tx.designRecipeItem.update({
                  where: { id },
                  data: { sortOrder },
                  select: { id: true, sortOrder: true },
                }),
              ),
            );

            await tx.designRecipe.update({
              where: { id: designRecipeId },
              data: { contentRevision: { increment: 1 } },
            });
            return itemIds.map((id, sortOrder) => ({ id, sortOrder }));
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (
          attempt < DESIGN_RECIPE_ITEM_ORDER_MAX_ATTEMPTS &&
          this.isTransactionConflict(error)
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException('原料排序失败，请重试');
  }

  async removeItem(itemId: string, access: RecipeDesignerAccessInput) {
    const context = normalizeRecipeDesignerAccessContext(access);

    // 幂等：这条原料已经不存在时（重复提交、或上一次请求成功但响应丢失后的重试）
    // 直接按「已删除」返回，不报错。否则前端的重试会把这个已经完成的删除反复打成失败，
    // 把整个保存队列卡住。
    const existing = await this.prisma.designRecipeItem.findUnique({
      where: { id: itemId },
      select: { id: true },
    });
    if (!existing) {
      return { id: itemId, alreadyRemoved: true };
    }

    const draft = await this.assertItemEditableByUser(itemId, context);

    return this.prisma.$transaction(async (tx) => {
      const deleted = await tx.designRecipeItem.delete({
        where: { id: itemId },
      });
      await tx.designRecipe.update({
        where: { id: draft.id },
        data: {
          contentRevision: { increment: 1 },
          ingredientsRevision: { increment: 1 },
        },
      });
      return deleted;
    });
  }

  /**
   * 按**当前编辑内容**评估（2026-10-16 批次 5.3）。
   *
   * ## 为什么需要单独一个接口
   *
   * 现有的 `assessDraft(id)` 是**按草稿 id 从库里读**的 ——
   * 而后台编辑器算的是**屏幕上还没保存的内容**。
   * 直接用它，评估的会是"上一次保存的版本"，不是用户看到的那份。
   *
   * ## 目标值由后端按场景取
   *
   * 客户端不用传 `targets` —— 那是 FEDIAF 标准表里的东西，
   * 客户端不该知道、也省得它缓存一份可能过期的。
   */
  async assessItems(input: {
    scenario: string;
    draftId?: string;
    items: Array<{
      id: string;
      name: string;
      ingredientType?: string | null;
      weightG: number;
      nutritionProfile?: unknown;
    }>;
  }): Promise<
    ClientDesignRecipeAssessmentResult & { dataGaps: AssessmentDataGap[] }
  > {
    const scenario = String(input.scenario || '').trim();
    if (!scenario) {
      throw new BadRequestException('缺少 fediafDogScenario');
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      /**
       * 空配方不给评估 —— 返回一堆"缺数据"没有意义，页面上也会变成一片红。
       * 客户端据此显示"还没有原料"。
       */
      throw new BadRequestException('配方里还没有原料，暂时无法评估');
    }

    const baseTargets = await this.targetProvider.getTargets(scenario as never);
    const targets = input.draftId
      ? await this.resolveEffectiveTargetsForDraft(input.draftId, baseTargets)
      : baseTargets;

    const result = assessRecipeDraft({
      scenario: scenario as never,
      items: input.items as never,
      targets,
    } as never);

    /**
     * 走 `toClientAssessmentResult`：它会**删掉 `entries`**（逐条明细）。
     *
     * 后台那几个面板只用 `dataGaps` / `groupedEntries` / `macroMetrics`，
     * 而 `entries` 是最大的一块 —— 每次编辑都传一遍不值得。
     *
     * ⚠️ 但 `dataGaps` 必须留下：它是「哪个原料缺哪个字段」，
     * 丢了用户就只看到一片"缺数据"、不知道该补什么。
     */
    return this.toClientAssessmentResult(result) as never;
  }

  /**
   * 点开某个营养素时才取原料贡献明细（2026-10-22）。
   *
   * `/assess-items` 不再返回全部 contributors；否则 20 个原料 × 几十项
   * 会让每次编辑的响应达到数百 KB。这里只重算一次并返回被点开的那一项。
   */
  async assessContributors(input: {
    scenario: string;
    nutrientKey: string;
    items: Array<{
      id: string;
      name: string;
      ingredientType?: string | null;
      weightG: number;
      nutritionProfile?: unknown;
    }>;
  }): Promise<{
    nutrientKey: string;
    contributors: NonNullable<
      DesignRecipeAssessmentResult['groupedEntries'][number]['contributors']
    >;
  }> {
    const scenario = String(input.scenario || '').trim();
    const nutrientKey = String(input.nutrientKey || '').trim();
    if (!scenario || !nutrientKey) {
      throw new BadRequestException('缺少 scenario 或 nutrientKey');
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestException('配方里还没有原料，暂时无法评估');
    }
    const targets = await this.targetProvider.getTargets(scenario as never);
    const result = assessRecipeDraft({
      scenario: scenario as never,
      items: input.items as never,
      targets,
    } as never);
    const group = result.groupedEntries.find(
      (entry) => entry.nutrientKey === nutrientKey,
    );
    return {
      nutrientKey,
      contributors: group?.contributors ?? [],
    };
  }

  async assessDraft(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<ClientDesignRecipeAssessmentResult> {
    const draft = await this.getDraft(id, access);
    const baseTargets = await this.targetProvider.getTargets(
      draft.fediafDogScenario,
    );
    const targets = await this.resolveEffectiveTargetsForDraft(id, baseTargets);
    const result = await this.assessLoadedDraft(draft, targets);
    const removableSupplementWarnings = this.buildRemovableSupplementWarnings(
      draft,
      targets,
    );
    const allergenWarnings = await this.buildDraftAllergenWarnings(draft);

    if (this.isPublishedDraft(draft)) {
      return this.toClientAssessmentResult(
        result,
        removableSupplementWarnings,
        allergenWarnings,
      );
    }

    const assessmentData = this.buildAssessmentUpdateData(
      result,
      allergenWarnings,
    );
    await this.prisma.designRecipe.updateMany({
      where: { id, contentRevision: draft.contentRevision },
      data: {
        ...assessmentData,
        assessmentContentRevision: draft.contentRevision,
      },
    });

    return this.toClientAssessmentResult(
      result,
      removableSupplementWarnings,
      allergenWarnings,
    );
  }

  /**
   * P0b：给 Agent 用的评估。评估跑在草稿的**当前内容版本**上，
   * 结果与 `assessmentContentRevision` 一起原子写回；
   * 评估期间草稿被改（contentRevision 变了）就冲突，不返回新鲜结果。
   */
  private applyAssessmentTargetOverrides(
    targets: FediafAssessmentTarget[],
    overrides?: AssessmentTargetOverride[],
    options?: { flow?: 'ORDER' | 'CATALOG' },
  ): FediafAssessmentTarget[] {
    if (!overrides || overrides.length === 0) return targets;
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
    const isDmLegalTarget = (t: FediafAssessmentTarget): boolean =>
      t.expressionBasis === 'PER_100G_DRY_MATTER' &&
      t.maxValue !== null &&
      (t.maxType === 'LEGAL_MAX' || DRY_MATTER_LEGAL_MAX_KEYS.has(t.nutrientKey));
    const clampWithCap = (
      val: number | null,
      cap: number | null,
      enforce: boolean,
    ): number | null => {
      if (!enforce || cap === null) return val;
      return val !== null ? Math.min(cap, val) : cap;
    };

    const overriddenKeys = new Set(
      overrides.map((override) => override.nutrientKey),
    );
    const result = targets.filter(
      (target) => !overriddenKeys.has(target.nutrientKey),
    );

    for (const override of overrides) {
      const candidates = targets.filter(
        (target) => target.nutrientKey === override.nutrientKey,
      );
      if (candidates.length === 0) {
        throw new BadRequestException(
          `目标覆盖的营养素 ${override.nutrientKey} 不在当前评估标准里`,
        );
      }
      const desiredBasis =
        override.basis === 'DM' ? 'PER_100G_DRY_MATTER' : 'PER_1000_KCAL_ME';
      const base =
        candidates.find((target) => target.expressionBasis === desiredBasis) ??
        candidates[0];
      const dmBase = candidates.find(
        (target) => target.expressionBasis === 'PER_100G_DRY_MATTER',
      );
      const dmLegalTarget = candidates.find(isDmLegalTarget);
      const targetUnit = String(base.unit ?? '').trim();
      const fromUnit = String(override.unit ?? targetUnit).trim();
      const convertBetweenUnits = (
        value: number | null,
        srcUnit: string,
        dstUnit: string,
      ): number | null => {
        if (value === null) return null;
        if (
          !srcUnit ||
          !dstUnit ||
          srcUnit.toLowerCase() === dstUnit.toLowerCase()
        ) {
          return value;
        }
        return convertNutrientValue(value, srcUnit, dstUnit);
      };
      const toTargetUnit = (value: number | null): number | null => {
        if (value === null) return null;
        if (
          !fromUnit ||
          !targetUnit ||
          fromUnit.toLowerCase() === targetUnit.toLowerCase()
        ) {
          return value;
        }
        const converted = convertNutrientValue(value, fromUnit, targetUnit);
        if (converted === null) {
          throw new BadRequestException(
            `目标覆盖 ${override.nutrientKey} 的单位 ${fromUnit} 无法换算为评估标准单位 ${targetUnit}`,
          );
        }
        return converted;
      };
      const rawMinValue = toTargetUnit(override.minValue);
      const rawMaxValue = toTargetUnit(override.maxValue);
      let minValue = rawMinValue;
      let maxValue = rawMaxValue;
      if (
        (minValue !== null && !Number.isFinite(minValue)) ||
        (maxValue !== null && !Number.isFinite(maxValue))
      ) {
        throw new BadRequestException(
          `目标覆盖 ${override.nutrientKey} 的上下限必须是数字或 null`,
        );
      }
      const enforceDirectCap =
        base.maxValue !== null &&
        (base.maxType === 'LEGAL_MAX' ||
          isDmLegalTarget(base) ||
          (options?.flow === 'CATALOG' && base.maxType === 'NUTRITIONAL_MAX'));
      // 临床单侧加严（未显式写另一侧）可能比 FEDIAF 默认另一侧更严：放开未声明的一侧，
      // 但 LEGAL_MAX 与产品线（CATALOG）的 NUTRITIONAL_MAX 严禁被单侧高下限清空。
      if (minValue !== null && maxValue !== null && minValue > maxValue) {
        if (override.explicitMin === false && override.explicitMax !== false) {
          minValue = null;
        } else if (
          override.explicitMax === false &&
          override.explicitMin !== false
        ) {
          if (enforceDirectCap) {
            // 不可突破的法定/营养上限严禁清空，把越界的单侧下限压回上限，确保评估正常生效且能报超标
            minValue = maxValue;
          } else {
            maxValue = null;
          }
        } else {
          throw new BadRequestException(
            `目标覆盖 ${override.nutrientKey} 的下限不能大于上限`,
          );
        }
      }
      const isPlanGeneratedOverride =
        override.explicitMin !== undefined || override.explicitMax !== undefined;
      const kcalBase =
        override.basis === 'DM' && isPlanGeneratedOverride
          ? candidates.find(
              (target) => target.expressionBasis === 'PER_1000_KCAL_ME',
            )
          : undefined;
      if (kcalBase) {
        const kcalUnit = String(kcalBase.unit ?? '').trim();
        const convertToKcalUnit = (value: number | null): number | null =>
          convertBetweenUnits(value, fromUnit, kcalUnit);
        const explicitDmMin =
          override.explicitMin === false ? null : convertToKcalUnit(override.minValue);
        let explicitDmMax =
          override.explicitMax === false ? null : convertToKcalUnit(override.maxValue);
        const dmLegalMaxInKcalUnit = dmLegalTarget
          ? convertBetweenUnits(
              dmLegalTarget.maxValue,
              String(dmLegalTarget.unit ?? '').trim(),
              kcalUnit || targetUnit,
            )
          : null;
        const enforceDmCapOnOverride =
          dmBase != null &&
          dmBase.maxValue !== null &&
          (isDmLegalTarget(dmBase) ||
            dmBase.maxType === 'LEGAL_MAX' ||
            (options?.flow === 'CATALOG' && dmBase.maxType === 'NUTRITIONAL_MAX'));
        const dmBaseCapInKcalUnit =
          enforceDmCapOnOverride && dmBase
            ? convertBetweenUnits(
                dmBase.maxValue,
                String(dmBase.unit ?? '').trim(),
                kcalUnit || targetUnit,
              )
            : null;
        if (explicitDmMax !== null && dmBaseCapInKcalUnit !== null) {
          explicitDmMax = Math.min(dmBaseCapInKcalUnit, explicitDmMax);
        }
        const clampedFallbackMax = clampWithCap(
          maxValue,
          dmBase?.maxValue ?? null,
          enforceDmCapOnOverride,
        );
        const clampedKcalBaseMax = kcalBase.maxValue;
        const hasValidKcalSides =
          (override.explicitMin === false || explicitDmMin !== null) &&
          (override.explicitMax === false || explicitDmMax !== null);
        if (hasValidKcalSides) {
          result.push({
            ...kcalBase,
            expressionBasis: 'PER_1000_KCAL_ME',
            unit: kcalUnit || targetUnit,
            minValue: kcalBase.minValue,
            maxValue: clampedKcalBaseMax,
            ...(dmLegalMaxInKcalUnit != null
              ? { dmLegalMaxPer100g: dmLegalMaxInKcalUnit, maxType: 'LEGAL_MAX' as const }
              : kcalBase.maxType
                ? { maxType: kcalBase.maxType }
                : {}),
            ...(enforceDmCapOnOverride ? { lockMaxCap: true } : {}),
            overriddenByPlan: true,
            ...(override.overrideSource
              ? { overrideSource: override.overrideSource }
              : {}),
            baseMinValue: kcalBase.minValue,
            baseMaxValue: kcalBase.maxValue,
            ...(override.source ? { planSource: override.source } : {}),
            ...(override.basisLabel ? { planBasis: override.basisLabel } : {}),
            planDryMatterOverride: {
              minValue: explicitDmMin,
              maxValue: explicitDmMax,
              unit: kcalUnit || targetUnit,
              fallbackMinValue: minValue,
              fallbackMaxValue: clampedFallbackMax,
              ...(override.rawDryMatterLabel
                ? { rawLabel: override.rawDryMatterLabel }
                : {}),
            },
          });
          continue;
        }
      }

      const clampedDirectMax =
        override.explicitMax === false && !enforceDirectCap
          ? maxValue
          : clampWithCap(maxValue, base.maxValue, enforceDirectCap);
      const dmLegalMaxInTargetUnit =
        desiredBasis === 'PER_1000_KCAL_ME' && dmLegalTarget
          ? convertBetweenUnits(
              dmLegalTarget.maxValue,
              String(dmLegalTarget.unit ?? '').trim(),
              targetUnit,
            )
          : null;

      result.push({
        ...base,
        expressionBasis: desiredBasis,
        unit: targetUnit,
        minValue,
        maxValue: clampedDirectMax,
        ...(dmLegalMaxInTargetUnit != null
          ? { dmLegalMaxPer100g: dmLegalMaxInTargetUnit, maxType: 'LEGAL_MAX' as const }
          : base.maxType
            ? { maxType: base.maxType }
            : {}),
        ...(enforceDirectCap ? { lockMaxCap: true } : {}),
        overriddenByPlan: true,
        ...(override.overrideSource
          ? { overrideSource: override.overrideSource }
          : {}),
        baseMinValue: base.minValue,
        baseMaxValue: base.maxValue,
        ...(override.source ? { planSource: override.source } : {}),
        ...(override.basisLabel ? { planBasis: override.basisLabel } : {}),
      });
    }
    return result;
  }

  /**
   * 按草稿独立临床方案（优先）或历史 AI 会话方案，把疾病特异性约束叠加到 FEDIAF 基线目标上。
   * 三态解析：
   * - ACTIVE：草稿已保存 clinicalPlanJson，直接生效且不再读旧会话；
   * - CLEARED：草稿已主动清空（clinicalPlanClearedAt != null），直接回标准 FEDIAF；
   * - UNSET：兼容回退读取历史 RecipeDesignAgentSession.plan（及 DESIGN 期 workingTargets）。
   */
  async resolveEffectiveTargetsForDraft(
    draftId: string | undefined | null,
    baseTargets: FediafAssessmentTarget[],
    options?: { mode?: 'DESIGN' | 'PUBLISH_REPORT' },
  ): Promise<FediafAssessmentTarget[]> {
    const id = String(draftId ?? '').trim();
    if (!id) {
      return baseTargets;
    }
    const mode = options?.mode ?? 'DESIGN';
    try {
      if (typeof this.prisma.designRecipe?.findUnique === 'function') {
        const draftRow = await this.prisma.designRecipe.findUnique({
          where: { id },
          select: {
            clinicalPlanJson: true,
            clinicalPlanClearedAt: true,
            series: { select: { designMode: true } },
          },
        });
        if (draftRow) {
          const state = resolveDraftClinicalPlanState(draftRow);
          const designMode = draftRow.series?.designMode;
          const flow: 'ORDER' | 'CATALOG' | undefined =
            designMode === 'ORDER' || designMode === 'CATALOG'
              ? designMode
              : undefined;
          if (state === 'ACTIVE') {
            const plan =
              draftRow.clinicalPlanJson as unknown as AgentNutritionPlan;
            if (Array.isArray(plan?.constraints) && plan.constraints.length > 0) {
              const { overrides } = buildPlanTargetOverrides(plan, baseTargets);
              if (overrides.length > 0) {
                return this.applyAssessmentTargetOverrides(
                  baseTargets,
                  overrides,
                  { flow },
                );
              }
            }
            return baseTargets;
          }
          if (state === 'CLEARED') {
            return baseTargets;
          }
        }
      }

      if (typeof this.prisma.recipeDesignAgentSession?.findFirst !== 'function') {
        return baseTargets;
      }

      const session = await this.prisma.recipeDesignAgentSession.findFirst({
        where: { designRecipeId: id },
        orderBy: { startedAt: 'desc' },
        select: {
          plan: true,
          planConfirmedAt: true,
          phase: true,
          workingTargets: true,
          designRecipe: {
            select: {
              series: {
                select: { designMode: true },
              },
            },
          },
        },
      });
      if (!session) {
        return baseTargets;
      }
      const designMode = (session as any)?.designRecipe?.series?.designMode;
      const flow: 'ORDER' | 'CATALOG' | undefined =
        designMode === 'ORDER' || designMode === 'CATALOG'
          ? designMode
          : undefined;

      const plan = session.plan as unknown as AgentNutritionPlan | null;
      const combinedOverrides = mergePlanAndWorkingTargetOverrides({
        plan,
        workingTargets: Array.isArray(session.workingTargets)
          ? (session.workingTargets as unknown as AgentPlanConstraint[])
          : null,
        targets: baseTargets,
        includePlan: Boolean(
          (session.planConfirmedAt || session.phase === 'DESIGN') &&
            plan &&
            Array.isArray(plan.constraints) &&
            plan.constraints.length > 0,
        ),
        includeWorkingTargets: mode === 'DESIGN' && session.phase === 'DESIGN',
        onWorkingTargetError: (error) => {
          this.logger.warn(
            `草稿 ${id} 设计期调整目标解析失败，仅保留正式方案与 FEDIAF 基准：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        },
      });
      if (combinedOverrides.length === 0) {
        return baseTargets;
      }
      return this.applyAssessmentTargetOverrides(
        baseTargets,
        combinedOverrides,
        { flow },
      );
    } catch (error) {
      this.logger.warn(
        `草稿 ${id} 临床方案目标叠加失败，回退 FEDIAF 基准：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return baseTargets;
    }
  }

  /**
   * 读取草稿当前生效的特殊营养目标（草稿独立字段优先 → CLEARED 返回空 → UNSET 回退旧会话）
   * 及对应 FEDIAF 基准摘要，供外部 Agent 与后台弹窗使用。
   */
  async getDraftClinicalPlan(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<{
    draftId: string;
    state: DraftClinicalPlanState;
    source: 'DRAFT' | 'LEGACY_AGENT' | 'NONE';
    clinicalPlan: AgentNutritionPlan | null;
    updatedAt: string | null;
    clearedAt: string | null;
    fediafBaselineSummary: ReturnType<typeof buildCompactAssessmentBaselineSummary>;
  }> {
    const draft = await this.getDraft(id, access);
    const baseTargets = draft.fediafDogScenario
      ? await this.targetProvider.getTargets(draft.fediafDogScenario)
      : [];
    const fediafBaselineSummary = buildCompactAssessmentBaselineSummary(
      baseTargets,
      draft.fediafDogScenario ?? null,
    );

    const state = resolveDraftClinicalPlanState(draft as any);
    if (state === 'ACTIVE') {
      return {
        draftId: draft.id,
        state,
        source: 'DRAFT',
        clinicalPlan: (draft as any).clinicalPlanJson as AgentNutritionPlan,
        updatedAt:
          (draft as any).clinicalPlanUpdatedAt?.toISOString?.() ?? null,
        clearedAt: null,
        fediafBaselineSummary,
      };
    }
    if (state === 'CLEARED') {
      return {
        draftId: draft.id,
        state,
        source: 'NONE',
        clinicalPlan: null,
        updatedAt:
          (draft as any).clinicalPlanUpdatedAt?.toISOString?.() ?? null,
        clearedAt:
          (draft as any).clinicalPlanClearedAt?.toISOString?.() ?? null,
        fediafBaselineSummary,
      };
    }

    if (typeof this.prisma.recipeDesignAgentSession?.findFirst === 'function') {
      try {
        const session = await this.prisma.recipeDesignAgentSession.findFirst({
          where: { designRecipeId: draft.id },
          orderBy: { startedAt: 'desc' },
          select: { plan: true, planConfirmedAt: true, phase: true },
        });
        const legacyPlan = session?.plan as unknown as AgentNutritionPlan | null;
        if (
          legacyPlan &&
          typeof legacyPlan === 'object' &&
          legacyPlan.summary &&
          (session?.planConfirmedAt || session?.phase === 'DESIGN')
        ) {
          return {
            draftId: draft.id,
            state: 'UNSET',
            source: 'LEGACY_AGENT',
            clinicalPlan: {
              ...legacyPlan,
              planSource: legacyPlan.planSource ?? 'LEGACY_AGENT',
              confirmedAt:
                session?.planConfirmedAt?.toISOString() ??
                legacyPlan.confirmedAt,
            },
            updatedAt: session?.planConfirmedAt?.toISOString() ?? null,
            clearedAt: null,
            fediafBaselineSummary,
          };
        }
      } catch {
        // 忽略旧会话读取异常
      }
    }

    return {
      draftId: draft.id,
      state: 'UNSET',
      source: 'NONE',
      clinicalPlan: null,
      updatedAt: null,
      clearedAt: null,
      fediafBaselineSummary,
    };
  }

  /**
   * 写入/更新草稿的独立临床/特殊营养目标，执行 FEDIAF 安全红线与禁药校验，
   * 递增 contentRevision、清理过期营养报告并重算评估。
   */
  async upsertDraftClinicalPlan(
    id: string,
    input: UpsertDraftClinicalPlanInput,
    access: RecipeDesignerAccessInput,
  ): Promise<{
    clinicalPlan: AgentNutritionPlan;
    warnings: PlanSafetyWarning[];
    assessment: Awaited<ReturnType<RecipeDesignerService['assessDraft']>>;
  }> {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.getDraft(id, context);
    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('已发布草稿不能修改特殊营养目标');
    }

    let normalizedPlan: AgentNutritionPlan;
    try {
      normalizedPlan = normalizeDraftClinicalPlanInput(input, {
        updatedBy: context.userId,
      });
    } catch (error) {
      if (error instanceof ClinicalPlanValidationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const baseTargets = draft.fediafDogScenario
      ? await this.targetProvider.getTargets(draft.fediafDogScenario)
      : [];
    const flow: 'ORDER' | 'CATALOG' =
      draft.series?.designMode === 'ORDER' ? 'ORDER' : 'CATALOG';

    let warnings: PlanSafetyWarning[] = [];
    try {
      const safetyResult = validatePlanConstraintsAgainstFediaf({
        constraints: normalizedPlan.constraints,
        baseTargets,
        flow,
        scenario: draft.fediafDogScenario as FediafDogScenarioCode | undefined,
      });
      warnings = safetyResult.warnings;
    } catch (error) {
      if (error instanceof ClinicalPlanValidationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const now = new Date();
    await this.prisma.designRecipe.update({
      where: { id: draft.id },
      data: {
        clinicalPlanJson: this.toJsonValue(normalizedPlan),
        clinicalPlanUpdatedAt: now,
        clinicalPlanClearedAt: null,
        contentRevision: { increment: 1 },
        nutritionReportJson: Prisma.DbNull,
        nutritionReportRevision: null,
        nutritionReportGeneratedAt: null,
      },
    });

    const assessment = await this.assessDraft(draft.id, context);
    return {
      clinicalPlan: normalizedPlan,
      warnings,
      assessment,
    };
  }

  /**
   * 显式清空草稿的特殊营养目标（写入 clinicalPlanClearedAt 防止回退旧 AI 会话），
   * 恢复标准 FEDIAF 评估基准并清理过期报告缓存。
   */
  async clearDraftClinicalPlan(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<{
    cleared: true;
    clearedAt: string;
    assessment: Awaited<ReturnType<RecipeDesignerService['assessDraft']>>;
  }> {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.getDraft(id, context);
    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('已发布草稿不能清空特殊营养目标');
    }

    const now = new Date();
    await this.prisma.designRecipe.update({
      where: { id: draft.id },
      data: {
        clinicalPlanJson: Prisma.DbNull,
        clinicalPlanClearedAt: now,
        clinicalPlanUpdatedAt: now,
        contentRevision: { increment: 1 },
        nutritionReportJson: Prisma.DbNull,
        nutritionReportRevision: null,
        nutritionReportGeneratedAt: null,
      },
    });

    const assessment = await this.assessDraft(draft.id, context);
    return {
      cleared: true,
      clearedAt: now.toISOString(),
      assessment,
    };
  }

  /**
   * 确定性补剂配比求解（纯只读试算，不自动修改草稿），供外部 Agent 与后台直调。
   */
  async solveDraftSupplements(
    id: string,
    input: {
      adjustSalt?: boolean;
      candidateIngredientIds?: string[];
      planConstraints?: SolverPlanConstraintLimit[];
    },
    access: RecipeDesignerAccessInput,
  ): Promise<{
    draftId: string;
    contentRevision: number;
    feasible: boolean;
    overallStatusBefore: string;
    overallStatusAfter: string;
    actions: ReturnType<typeof solveSupplementPlan>['actions'];
    unsolvableGaps: ReturnType<typeof solveSupplementPlan>['unsolvableGaps'];
    notes: string[];
  }> {
    const ctx = await this.getSupplementSolverContext(id, access);

    const candidateAllowSet =
      Array.isArray(input?.candidateIngredientIds) &&
      input.candidateIngredientIds.length > 0
        ? new Set(
            input.candidateIngredientIds
              .map((cid) => String(cid ?? '').trim())
              .filter(Boolean),
          )
        : null;

    const catalogSupplements = candidateAllowSet
      ? ctx.catalogSupplements.filter((sup) =>
          candidateAllowSet.has(sup.ingredientId),
        )
      : ctx.catalogSupplements;

    let planConstraints: SolverPlanConstraintLimit[];
    if (Array.isArray(input?.planConstraints)) {
      planConstraints = input.planConstraints.map((c) => ({
        key: String(c.key),
        label: String(c.label ?? c.key),
        min: c.min ?? null,
        max: c.max ?? null,
        unit: String(c.unit ?? ''),
      }));
    } else {
      const effectivePlan = await this.getDraftClinicalPlan(id, access);
      planConstraints = Array.isArray(effectivePlan.clinicalPlan?.constraints)
        ? effectivePlan.clinicalPlan!.constraints.map((c) => ({
            key: String(c.key),
            label: String(c.label ?? c.key),
            min: c.min ?? null,
            max: c.max ?? null,
            unit: String(c.unit ?? ''),
          }))
        : [];
    }

    const solved = solveSupplementPlan({
      scenario: ctx.scenario,
      targets: ctx.targets,
      draftItems: ctx.draftItems,
      catalogSupplements,
      planConstraints,
      adjustSalt: input?.adjustSalt !== false,
      edibleSaltCandidate: ctx.edibleSaltCandidate ?? null,
    });

    return {
      draftId: ctx.draftId,
      contentRevision: ctx.contentRevision,
      feasible: solved.feasible,
      overallStatusBefore: solved.overallStatusBefore,
      overallStatusAfter: solved.overallStatusAfter,
      actions: solved.actions,
      unsolvableGaps: solved.unsolvableGaps,
      notes: solved.notes,
    };
  }

  /** 给 Agent 读取当前草稿的通用评估目标（只读，不写回）。 */
  async getDraftAssessmentTargets(
    id: string,
    access: RecipeDesignerAccessInput,
  ): Promise<FediafAssessmentTarget[]> {
    const draft = await this.getDraft(id, access);
    return this.targetProvider.getTargets(draft.fediafDogScenario);
  }

  /**
   * 给 Agent 读该原料最近一次用过的预处理写法。
   *
   * 用于内部/历史候选读取；预处理确认卡已移除。
   * 没有历史或服务未注入时返回 null，不阻断。
   */
  async getLatestPreparationMethodText(
    ingredientId: string | null | undefined,
  ): Promise<string | null> {
    const id = String(ingredientId ?? '').trim();
    if (!id) return null;
    const text =
      await this.ingredientPreparationHistoryService?.getLatestText(id);
    return text?.trim() || null;
  }

  private async resolveAgentAssessmentTargets(
    draft: {
      id: string;
      fediafDogScenario: FediafDogScenarioCode;
      series?: { designMode?: string | null } | null;
    },
    targetOverrides?: AssessmentTargetOverride[],
  ): Promise<FediafAssessmentTarget[]> {
    const baseTargets = await this.targetProvider.getTargets(
      draft.fediafDogScenario,
    );
    if (!targetOverrides?.length) {
      return this.resolveEffectiveTargetsForDraft(draft.id, baseTargets);
    }
    const flow: 'ORDER' | 'CATALOG' =
      draft.series?.designMode === 'ORDER' ? 'ORDER' : 'CATALOG';
    return this.applyAssessmentTargetOverrides(baseTargets, targetOverrides, {
      flow,
    });
  }

  /**
   * 为 Agent `read_draft` 计算与设计界面「宏量构成」面板完全同口径的实时只读评估结果。
   *
   * 复用意图：与前端评估走同一引擎（犬用 4-9-4 Atwater 公式 + 补剂有效克重规则 + 仅含参评且 >0g 条目），
   * 仅传入钙磷比这一条最小目标（Omega-6:Omega-3 由引擎自动附加），真正 0 次额外数据库查询、不计算多余微量项、
   * 不写回草稿、也不受已发布草稿写锁限制；草稿为空或数据不完整时返回 null。
   */
  async computeDraftPanelAssessmentForAgent(
    draft: any,
  ): Promise<DesignRecipeAssessmentResult | null> {
    if (!draft?.fediafDogScenario) {
      return null;
    }
    const items = Array.isArray(draft.items) ? draft.items : [];
    const activeItems = items.filter(
      (item: any) =>
        this.isItemIncludedInAssessment(item) && Number(item?.weightG) > 0,
    );
    if (activeItems.length === 0) {
      return null;
    }
    if (
      activeItems.some(
        (item: any) =>
          !item?.nutritionFood || item.nutritionFood.nutritionData == null,
      )
    ) {
      return null;
    }
    try {
      const panelTargets: FediafAssessmentTarget[] = [
        {
          nutrientKey: 'calciumPhosphorusRatio',
          label: '钙磷比',
          category: 'RATIO',
          expressionBasis: 'RATIO',
          calculation: 'RATIO',
          unit: ':1',
          minValue: null,
          maxValue: null,
          excludeFromAttention: true,
          fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
        },
      ];
      return assessRecipeDraft({
        scenario: draft.fediafDogScenario,
        targets: panelTargets,
        items: this.buildAssessmentItems({
          ...draft,
          items: activeItems,
        } as DesignRecipeWithItems),
      });
    } catch (error) {
      this.logger?.warn?.(
        `[RecipeDesignerService] 计算草稿 ${draft?.id ?? 'unknown'} 只读面板指标失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  /**
   * 方案专属评估预览：用方案覆盖后的目标跑一遍，但**不写回草稿**，
   * 保证食谱编辑器的可视化仍然显示通用标准。
   */
  async assessDraftForAgentPreview(
    id: string,
    access: RecipeDesignerAccessInput,
    targetOverrides?: AssessmentTargetOverride[],
  ): Promise<{
    contentRevision: number;
    assessment: DesignRecipeAssessmentResult;
    allergenWarnings: DraftAllergenWarning[];
  }> {
    const draft = await this.getDraft(id, access);
    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('已发布草稿不能由 Agent 重新评估');
    }
    const targets = await this.resolveAgentAssessmentTargets(
      draft,
      targetOverrides,
    );
    const result = await this.assessLoadedDraft(draft, targets);
    const allergenWarnings = await this.buildDraftAllergenWarnings(draft);
    return {
      contentRevision: draft.contentRevision,
      assessment: result,
      allergenWarnings,
    };
  }

  async assessDraftForAgent(
    id: string,
    access: RecipeDesignerAccessInput,
    targetOverrides?: AssessmentTargetOverride[],
  ): Promise<{
    contentRevision: number;
    assessment: DesignRecipeAssessmentResult;
    allergenWarnings: DraftAllergenWarning[];
  }> {
    const draft = await this.getDraft(id, access);
    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('已发布草稿不能由 Agent 重新评估');
    }
    const targets = await this.resolveAgentAssessmentTargets(
      draft,
      targetOverrides,
    );
    const result = await this.assessLoadedDraft(draft, targets);
    const allergenWarnings = await this.buildDraftAllergenWarnings(draft);
    const { count } = await this.prisma.designRecipe.updateMany({
      where: { id, contentRevision: draft.contentRevision },
      data: {
        ...this.buildAssessmentUpdateData(result, allergenWarnings),
        assessmentContentRevision: draft.contentRevision,
      },
    });
    if (count === 0) {
      throw new ConflictException('草稿在评估期间被修改，请重新评估');
    }
    return {
      contentRevision: draft.contentRevision,
      assessment: result,
      allergenWarnings,
    };
  }

  /**
   * Agent 读原料营养档案：按每 100 克口径返回一组字段，带单位与生/熟状态。
   *
   * 只回**已验证**的档案；未验证/不存在都直接报错，避免模型拿半份数据算。
   * 支持按 `nutritionFoodId` 精确取 1–3 份，或按 `ingredientId` 取该原料的全部档案
   * （生/熟/油等），方便 Agent 在“同一原料不同状态”之间比较。
   */
  async readNutritionProfilesForAgent(
    id: string,
    access: RecipeDesignerAccessInput,
    input: {
      nutritionFoodIds?: string[];
      ingredientId?: string;
      fields?: string[];
    },
  ): Promise<AgentNutritionProfileRead[]> {
    // 仍然先过草稿权限，避免这个只读入口被拿来跨单取数。
    await this.getDraft(id, access);

    const normalizeFieldToken = (raw: string): string =>
      raw.replace(/[\s_-]+/g, '').toLowerCase();
    const NUTRITION_FIELD_ALIASES: Record<string, string[]> = {
      protein: ['crudeprotein', 'macros.crudeprotein'],
      蛋白: ['crudeprotein'],
      蛋白质: ['crudeprotein'],
      fat: ['crudefat', 'macros.crudefat'],
      脂肪: ['crudefat'],
      energy: ['energykcal', 'macros.energykcal'],
      kcal: ['energykcal'],
      calories: ['energykcal'],
      热量: ['energykcal'],
      卡路里: ['energykcal'],
      能量kcal: ['energykcal'],
      fiber: ['crudefiber', 'macros.crudefiber'],
      纤维: ['crudefiber'],
      粗纤维: ['crudefiber'],
      carb: ['carbohydrate', 'macros.carbohydrate'],
      carbs: ['carbohydrate', 'macros.carbohydrate'],
      碳水: ['carbohydrate'],
      water: ['moisture', 'macros.moisture'],
      va: ['vitamina'],
      vd: ['vitamind'],
      vitd: ['vitamind'],
      vd3: ['vitamind'],
      vitd3: ['vitamind'],
      vitamind3: ['vitamind'],
      维生素d3: ['vitamind'],
      ve: ['vitamine'],
    };

    const requestedFields = Array.from(
      new Set(
        (Array.isArray(input.fields) ? input.fields : [])
          .map((field) => String(field ?? '').trim())
          .filter(Boolean),
      ),
    );
    const catalog = requestedFields.length
      ? NUTRITION_FIELD_CATALOG.filter((field) => {
          const normPath = normalizeFieldToken(field.fieldPath);
          const normKey = normalizeFieldToken(field.fieldKey);
          const normLabel = normalizeFieldToken(field.label);
          return requestedFields.some((query) => {
            const normQ = normalizeFieldToken(query);
            const aliasTargets = NUTRITION_FIELD_ALIASES[normQ] ?? [];
            return (
              query === field.fieldPath ||
              query === field.fieldKey ||
              query === field.label ||
              normQ === normPath ||
              normQ === normKey ||
              normQ === normLabel ||
              aliasTargets.includes(normKey) ||
              aliasTargets.includes(normPath)
            );
          });
        })
      : NUTRITION_FIELD_CATALOG;
    if (catalog.length === 0) {
      throw new BadRequestException(
        `没有匹配的营养字段：${requestedFields.join('、')}；可传 fieldPath（如 minerals.zinc）、fieldKey（zinc）或中文名（锌）`,
      );
    }

    const nutritionFoodIds = Array.from(
      new Set(
        (Array.isArray(input.nutritionFoodIds) ? input.nutritionFoodIds : [])
          .map((value) => String(value ?? '').trim())
          .filter(Boolean),
      ),
    );
    const ingredientId = String(input.ingredientId ?? '').trim();

    if (nutritionFoodIds.length === 0 && !ingredientId) {
      throw new BadRequestException(
        'nutritionFoodIds 或 ingredientId 至少给一个',
      );
    }
    if (nutritionFoodIds.length > 3) {
      throw new BadRequestException('一次最多读 3 份营养档案');
    }

    let ids = nutritionFoodIds;
    if (ids.length === 0) {
      const mappings = await this.prisma.nutritionFoodMapping.findMany({
        where: {
          ingredientId,
          nutritionFood: { status: NutritionFoodStatus.VERIFIED },
        },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        take: 5,
        select: { nutritionFoodId: true },
      });
      ids = mappings.map((mapping) => mapping.nutritionFoodId);
      if (ids.length === 0) {
        throw new BadRequestException(
          `原料 ${ingredientId} 没有已验证的营养档案；请先在原料库补档案`,
        );
      }
    }

    const foods = await this.prisma.nutritionFood.findMany({
      where: {
        id: { in: ids },
        status: NutritionFoodStatus.VERIFIED,
      },
      select: {
        id: true,
        name: true,
        displayNameZh: true,
        category: true,
        dataSource: true,
        status: true,
        verifiedAt: true,
        nutritionData: true,
        preparationState: true,
        preparationStateLabel: true,
        defaultSupplementTargets: true,
      },
    });
    const foodById = new Map(foods.map((food) => [food.id, food]));
    const unavailable = ids.filter((foodId) => !foodById.has(foodId));
    if (unavailable.length > 0) {
      throw new BadRequestException(
        `档案不存在或未验证：${unavailable.join('、')}；只能读已验证档案`,
      );
    }

    return ids.map((foodId) => {
      const food = foodById.get(foodId)!;
      const profile = this.toNutritionProfile(food.nutritionData);
      const meta = (profile as { meta?: { rawBasisType?: string } } | null)
        ?.meta;
      const rawBasisType = meta?.rawBasisType ?? null;
      const nutrients: AgentNutritionProfileRead['nutrients'] = [];
      const missingFields: string[] = [];
      const missingLabels: string[] = [];
      for (const field of catalog) {
        const read = profile
          ? readProfileValuePer100g(profile, field.fieldPath)
          : { valuePer100g: null, missing: true };
        if (read.missing || read.valuePer100g === null) {
          missingFields.push(field.fieldKey);
          missingLabels.push(field.label);
          continue;
        }
        nutrients.push({
          fieldPath: field.fieldPath,
          label: field.label,
          unit: field.unit,
          valuePer100g: roundNutritionValue(read.valuePer100g),
        });
      }

      return {
        nutritionFoodId: food.id,
        ingredientId: ingredientId || null,
        name: food.displayNameZh ?? food.name,
        preparationState: food.preparationState ?? null,
        preparationStateLabel:
          food.preparationStateLabel ?? food.preparationState ?? null,
        category: String(food.category),
        dataSource: food.dataSource,
        status: String(food.status),
        verifiedAt: toIsoDateTimeText(food.verifiedAt),
        basis: rawBasisType ?? 'UNKNOWN',
        basisLabel: nutritionBasisLabel(rawBasisType),
        per100gAvailable: canReadPer100g(profile, rawBasisType),
        nutrients,
        missingCount: missingFields.length,
        missingFields: missingFields.slice(0, 12),
        missingLabels: missingLabels.slice(0, 12),
        ...(profile
          ? {}
          : { note: '档案数据不可读，请让原料管理员检查该营养档案' }),
        ...(food.defaultSupplementTargets
          ? { defaultSupplementTargets: food.defaultSupplementTargets }
          : {}),
      };
    });
  }

  /**
   * Agent 试算：用「候选原料 + 克数」直接跑一遍营养评估，**不写草稿**。
   *
   * 选材阶段还没有正式克数，Agent 可以用一份试算批次（如总量 1000g）估算比例；
   * 配方阶段也可以先比较方案再落地。补剂不在这里试算：补剂的份/粒换算与
   * 目标字段绑定太强，必须在正式配方里用 `assess` 验证。
   */
  async assessNutritionItemsForAgent(
    id: string,
    access: RecipeDesignerAccessInput,
    rawItems: Array<{ nutritionFoodId: string; weightG: number }>,
    targetOverrides?: AssessmentTargetOverride[],
  ): Promise<{
    contentRevision: number;
    assessment: DesignRecipeAssessmentResult;
    totalWeightG: number;
  }> {
    const draft = await this.getDraft(id, access);

    const items = new Map<string, number>();
    for (const raw of Array.isArray(rawItems) ? rawItems : []) {
      const nutritionFoodId = String(raw?.nutritionFoodId ?? '').trim();
      const weightG = Number(raw?.weightG);
      if (!nutritionFoodId) {
        throw new BadRequestException('nutritionFoodId 不能为空');
      }
      if (!Number.isFinite(weightG) || weightG <= 0) {
        throw new BadRequestException(
          `「${nutritionFoodId}」的 weightG 必须是大于 0 的数字`,
        );
      }
      if (weightG > 10000) {
        throw new BadRequestException(
          `「${nutritionFoodId}」的 weightG 超过 10000g，请传一份合理的试算批次`,
        );
      }
      items.set(nutritionFoodId, (items.get(nutritionFoodId) ?? 0) + weightG);
    }
    if (items.size === 0) {
      throw new BadRequestException('items 至少给一个食材');
    }
    if (items.size > 30) {
      throw new BadRequestException('试算一次最多 30 个食材');
    }

    const foods = await this.prisma.nutritionFood.findMany({
      where: {
        id: { in: Array.from(items.keys()) },
        status: NutritionFoodStatus.VERIFIED,
      },
      select: {
        id: true,
        name: true,
        displayNameZh: true,
        category: true,
        nutritionData: true,
      },
    });
    const foodById = new Map(foods.map((food) => [food.id, food]));
    const unavailable = Array.from(items.keys()).filter(
      (foodId) => !foodById.has(foodId),
    );
    if (unavailable.length > 0) {
      throw new BadRequestException(
        `档案不存在或未验证：${unavailable.join('、')}；只能试算已验证档案`,
      );
    }

    const assessmentItems = Array.from(items.entries()).map(
      ([nutritionFoodId, weightG]) => {
        const food = foodById.get(nutritionFoodId)!;
        if (food.category === NutritionFoodCategory.SUPPLEMENT) {
          throw new BadRequestException(
            `「${food.displayNameZh ?? food.name}」是补剂，宏量试算仅支持食材；如需查看当前草稿含补剂的完整热量密度与宏量请读 read_draft 的 panelMetrics，调整补剂请在补剂阶段验证`,
          );
        }
        const profile = this.toNutritionProfile(food.nutritionData);
        if (!profile) {
          throw new BadRequestException(
            `「${food.displayNameZh ?? food.name}」营养档案数据不可读，无法试算`,
          );
        }
        return {
          id: food.id,
          name: food.displayNameZh ?? food.name,
          ingredientType: IngredientType.FOOD,
          weightG,
          nutritionProfile: profile,
        };
      },
    );

    if (!draft.fediafDogScenario) {
      throw new BadRequestException(
        '草稿还没有营养阶段（FEDIAF 场景），无法试算',
      );
    }
    const targets = await this.resolveAgentAssessmentTargets(
      draft,
      targetOverrides,
    );
    const assessment = assessRecipeDraft({
      scenario: draft.fediafDogScenario,
      items: assessmentItems,
      targets,
    });

    return {
      contentRevision: draft.contentRevision,
      assessment,
      totalWeightG: assessmentItems.reduce(
        (sum, item) => sum + item.weightG,
        0,
      ),
    };
  }

  /**
   * 配方里有没有这只狗过敏的食材（2026-10-04 第一期）。
   *
   * 改造前营养评估**完全不读过敏** —— 一份含鸡肉的配方
   * 在系统里可以被判"完全合格"，营养师只能自己肉眼看。
   *
   * 现在评估会带上这一项。注意它是**提示、不拦保存**：
   * 过敏信息可能过期，营养师也可能有正当理由（顾客已确认可以吃），
   * 硬拦只会逼员工绕过系统。这与"系统自动推荐时确诊过敏一律拒绝"
   * 是两个不同的场景 —— 前者是人做判断，后者是机器做判断。
   *
   * 只对有 customerDogId 的定制草稿生效：通用食谱没有"某只狗"。
   */
  private async buildDraftAllergenWarnings(
    draft: DesignRecipeWithItems,
  ): Promise<DraftAllergenWarning[]> {
    const dogId = (draft as { customerDogId?: string | null }).customerDogId;
    if (!dogId) {
      return [];
    }

    const { blockingTerms, warningTerms, avoidTerms } =
      await this.resolveDraftAllergyAvoidTerms(draft);

    const warnings: DraftAllergenWarning[] = [];

    // 1) 医学过敏：只认结构化过敏记录 + 档案里的过敏文本。
    if (this.allergenVocabulary) {
      for (const item of draft.items) {
        const itemName = this.resolveIngredientDisplayName(item);
        if (!itemName) continue;

        for (const [level, terms] of [
          ['CONFIRMED', blockingTerms],
          ['WARNING', warningTerms],
        ] as const) {
          const hits = await this.allergenVocabulary.matchIngredients({
            dogAllergens: terms,
            ingredientNames: [itemName],
          });
          for (const hit of hits) {
            warnings.push({
              itemId: item.id,
              itemName,
              allergen: hit.allergen,
              level,
              kind: 'ALLERGY',
              message:
                level === 'CONFIRMED'
                  ? `「${itemName}」含确诊过敏原「${hit.allergen}」，请确认是否保留`
                  : `「${itemName}」含需注意的过敏原「${hit.allergen}」（可疑/待排查），请与顾客确认`,
            });
          }
        }
      }
    }

    // 2) 本单忌口：订单备注、忌口列表、订单过敏原文、最近一次医嘱。
    //    这些不是医学过敏，但顾客明确说了“不吃”，必须作为提醒落到配方上。
    if (avoidTerms.length > 0) {
      const seen = new Set(
        warnings.map(
          (item) => `${item.itemId}:${item.allergen}:${item.kind ?? 'ALLERGY'}`,
        ),
      );
      for (const item of draft.items) {
        const itemName = this.resolveIngredientDisplayName(item);
        if (!itemName) continue;
        for (const term of avoidTerms) {
          if (!itemMatchesAvoidTerm(itemName, term)) continue;
          const key = `${item.id}:${term}:AVOID`;
          if (seen.has(key)) continue;
          seen.add(key);
          warnings.push({
            itemId: item.id,
            itemName,
            allergen: term,
            level: 'WARNING',
            kind: 'AVOID',
            message: `「${itemName}」触及本单忌口「${term}」，请确认是否保留`,
          });
        }
      }
    }

    return warnings;
  }

  /**
   * 找出这只狗**正在等食谱**的定制单（2026-10-04）。
   *
   * 背景（后台最大的效率黑洞）：设计器发布私有定制食谱时**不写定制单号**，
   * 全后端只有后台那个手工表单会写（admin-custom-recipe.controller 的
   * create-recipe）。于是员工在设计器里做完的食谱挂不到订单上 ——
   * 必须回订单页把数值、食材、步骤**手工重抄一遍**，而且两处表单字段结构不同，
   * 抄错就得重来；抄完订单的 recipeId 仍是空，顾客那边看不到、也不会收到通知。
   *
   * 现在发布时就自动挂上订单，后台订单页可以直接「一键交付」。
   *
   * 只认 PAID / IN_PROGRESS：这两种状态才代表"钱已收、食谱还没交"。
   * 已交付的单要走后台的「重新交付」显式指定，避免把新版食谱悄悄挂到老单上。
   */
  private async resolveCustomRecipeOrderIdForDog(
    customerDogId: string | null | undefined,
  ): Promise<string | null> {
    if (!customerDogId) return null;

    const order = await this.prisma.customRecipeOrder.findFirst({
      where: {
        dogId: customerDogId,
        status: {
          in: [CustomRecipeStatus.PAID, CustomRecipeStatus.IN_PROGRESS],
        },
      },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    });

    return order?.id ?? null;
  }

  async createPrivateRecipeSnapshot(
    id: string,
    dto: CreatePrivateRecipeSnapshotDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.loadDraft(id);

    if (
      !isInternalRecipeDesignerRole(context) &&
      !this.isDraftOwnedByContext(draft, context)
    ) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }
    const readiness = this.getCustomerDraftSnapshotReadiness(draft);
    if (!readiness.canCreateSnapshot) {
      throw new BadRequestException(readiness.disabledReason);
    }

    const customerOwnerId = isInternalRecipeDesignerRole(context)
      ? draft.createdBy
      : getRecipeDesignerCustomerOwnerId(context);
    /**
     * 2026-10-04：发布时就把这只狗"正在等食谱"的定制单挂上，
     * 后台订单页因此能直接一键交付 —— 员工不用再手工重抄一遍。
     */
    const customOrderId = await this.resolveCustomRecipeOrderIdForDog(
      draft.customerDogId,
    );
    const recipe = await this.createOrUpdatePrivateRecipeSnapshot(draft, {
      customerOwnerId,
      customOrderId,
    });

    const page =
      dto.target === 'DIY'
        ? '/pages/recipe-diy/index'
        : '/pages/recipe-order/index';
    const response = {
      recipeId: recipe.recipeId,
      dogId: draft.customerDogId,
      targetUrl: `${page}?recipeId=${recipe.recipeId}&dogId=${draft.customerDogId}`,
    };
    return readiness.nutritionWarning
      ? { ...response, nutritionWarning: readiness.nutritionWarning }
      : response;
  }

  /**
   * 订单绑定设计 · 加入待提交时生成私密食谱快照（2026-10-22 · Task 3）。
   *
   * 复用与 `createPrivateRecipeSnapshot` 完全相同的快照构建逻辑（营养数据、
   * 原料明细、比例、制备方式都走同一套），差异只有三点：
   *  · 归属人固定为订单顾客（不是操作员工），狗狗固定为订单狗狗；
   *  · **不写 `customOrderId`** —— 一张订单有 N 份，最终批量交付时统一挂接；
   *  · 只生成私密食谱，不交付、不发通知。
   */
  async publishOrderDesignSlot(input: {
    draftId: string;
    customerId: string;
    dogId: string;
    /** 操作人（管理员），仅留痕 */
    operatorId: string;
    /** 非合规配方必须填写的审核说明 */
    reviewNote?: string;
  }): Promise<{
    recipeRowId: string;
    recipeId: string;
    contentRevision: number;
  }> {
    const draft = await this.loadDraft(input.draftId);
    if (draft.customerDogId && draft.customerDogId !== input.dogId) {
      throw new BadRequestException('设计草稿与订单狗狗不一致');
    }

    /**
     * 与产品线发布共用同一套门槛：报告能不能生成、补剂目标、
     * 预处理方式、制作步骤等都在这里统一判断。
     */
    const { readiness: launchReadiness, assessment } =
      await this.evaluateDraftLaunchReadiness(draft);
    this.assertLaunchReadinessReady(launchReadiness);
    if (!assessment) {
      throw new BadRequestException('配方评估未完成，无法进入下一步');
    }

    const reviewNote = input.reviewNote?.trim() || null;
    if (assessment.overallStatus !== 'COMPLIANT' && !reviewNote) {
      throw new BadRequestException(
        '配方未完全合规，请填写审核说明后再加入待提交',
      );
    }
    if (reviewNote) {
      await this.prisma.designRecipe.update({
        where: { id: draft.id },
        data: {
          reviewNote,
          reviewedBy: input.operatorId,
          reviewedAt: new Date(),
        },
      });
    }

    /**
     * 模板复制出来的草稿 `energyDensityKcalPerKg` 初始为 null；编辑器里的评估
     * 是异步回写的，保存队列又可能改 contentRevision，导致回写被跳过。
     * 加入待提交是服务端动作，不能相信这个可能为空的缓存值：
     * 缺失时用当前评估结果补上，并写回草稿。
     */
    let publishableDraft = draft;
    if (!(Number(draft.energyDensityKcalPerKg) > 0)) {
      const energyDensityKcalPerKg = assessment.energyDensityKcalPerKg;
      if (!(Number(energyDensityKcalPerKg) > 0)) {
        throw new BadRequestException('缺少能量数据，暂时无法进入下一步');
      }
      const totalWeightG = assessment.totalWeightG;
      publishableDraft = {
        ...draft,
        energyDensityKcalPerKg,
        totalWeightG,
      };
      await this.prisma.designRecipe.update({
        where: { id: draft.id },
        data: { energyDensityKcalPerKg, totalWeightG },
      });
    }

    // 保持原有顾客 / 狗狗校验：门槛不替代「草稿必须已绑定这只狗」等业务规则。
    const snapshotReadiness = this.getCustomerDraftSnapshotReadiness({
      ...publishableDraft,
      customerDogId: publishableDraft.customerDogId ?? input.dogId,
    });
    if (!snapshotReadiness.canCreateSnapshot) {
      throw new BadRequestException(snapshotReadiness.disabledReason);
    }

    const recipe = await this.createOrUpdatePrivateRecipeSnapshot(
      publishableDraft,
      {
        customerOwnerId: input.customerId,
        customOrderId: null,
        displayName: publishableDraft.name,
      },
    );

    // 定制确认入仓后，沉淀每种普通食材最终采用的生/熟档案到历史记忆表。
    for (const item of publishableDraft.items) {
      if (
        item.ingredientId &&
        item.nutritionFoodId &&
        this.resolveIngredientType(item) !== IngredientType.SUPPLEMENT
      ) {
        await this.upsertIngredientProfileHistory(
          item.ingredientId,
          item.nutritionFoodId,
          input.operatorId,
        );
      }
    }

    return {
      recipeRowId: recipe.id,
      recipeId: recipe.recipeId,
      contentRevision: publishableDraft.contentRevision,
    };
  }

  private async createOrUpdatePrivateRecipeSnapshot(
    draft: DesignRecipeWithItems,
    options: {
      customerOwnerId: string | null;
      customOrderId: string | null;
      displayName?: string | null;
    },
  ) {
    /**
     * ⚠️ 分母必须是「当前配料的合计」，不能再用 `draft.totalWeightG`。
     *
     * 那个字段只在评估落库时刷新；人工改完克数、没再跑评估时就还是旧值。
     * 2026-10-28 的事故就是它：克数合计 311g，草稿总重还停在 385.2g，
     * 配比被写成 85÷385.2=22.07%（应为 27.56%），车间少投料 20%，
     * 补剂浓度也一起偏低 19%。
     */
    const totalWeightG = this.resolveIncludedItemsTotalWeightG(draft.items);
    const supplementBasisWeightG = this.resolveSupplementTargetBasisWeightG(
      draft.items,
    );
    const publishedFoodRatioMap = this.buildPublishedFoodRatioMap(
      draft.items
        .filter((item) => this.isItemIncludedInAssessment(item))
        .map((item) => ({ item })),
    );
    const privateSupplementTargetMap =
      await this.buildPrivateSnapshotSupplementTargetMap(
        draft,
        supplementBasisWeightG,
      );
    const itemCreates = this.buildPrivateRecipeSnapshotItemCreateData(
      draft,
      totalWeightG,
      publishedFoodRatioMap,
      privateSupplementTargetMap,
    );
    const customOrderId = options.customOrderId;
    /**
     * 私密食谱同样持久化结构化步骤；legacy `Recipe.productionSteps` 不动，
     * 以免把新结构写进旧字符串字段（交付快照 v2 也不在本任务范围）。
     */
    const productionStepsData = this.buildProductionStepsSnapshotData(
      draft.productionStepsJson,
    );
    /**
     * 2026-11-19 起 `Recipe.targetHealthTags` JSON 列已移除，健康标签改由
     * `recipe_health_tag_assignment` 关联表承载。这里之前仍在传旧字段，
     * Prisma 会直接拒绝整笔 create（"Unknown argument targetHealthTags"），
     * 表现为「加入本单待提交」弹出一大段 Prisma invocation 报错。
     */
    const healthTagAssignments = this.buildPublishedHealthTagAssignments(
      draft.targetHealthTags,
    );
    // 2026-11-29：订单定制不写卖点；草稿里残留的旧值也不复制进快照。
    const isOrderDesign = draft.series?.designMode === RecipeDesignMode.ORDER;
    const baseData = {
      name: this.resolvePrivateRecipeSnapshotDisplayName(
        draft,
        options.displayName,
      ),
      status: RecipeStatus.PRIVATE_CUSTOM,
      energyDensityKcalPerKg: Number(draft.energyDensityKcalPerKg),
      productionLossRate: await this.resolveProductionLossRate(),
      batchLaborHours: PUBLISHED_RECIPE_BATCH_LABOR_HOURS,
      applicableLifeStages: this.resolvePublishedLifeStages(draft),
      /**
       * 私密定制食谱也要带完整 `report`。
       * 此前只写 legacy nutrients，导致小程序营养报告页只读
       * `nutritionDetailedData.report`，除能量密度外整页算不出来。
       */
      nutritionDetailedData: this.toJsonValue(
        await this.buildPrivateSnapshotNutritionData(draft),
      ),
      nutritionStandard: draft.nutritionStandard ?? 'FEDIAF_2025',
      // draft.notes 是后台内部营养师备注，禁止在 draft.description 为空时静默透出到 C 端 Recipe.description
      description: draft.description ?? null,
      coverImageUrl: draft.coverImageUrl ?? null,
      coverTitle: draft.coverTitle ?? null,
      sellingPoint: isOrderDesign ? null : draft.sellingPoint ?? null,
      // 2026-11-29：交付快照的设计思路来源（订单绑定设计专用）
      designRationale: isOrderDesign ? draft.designRationale ?? null : null,
      detailImages: this.toJsonValue(draft.detailImages),
      videoUrl: draft.videoUrl ?? null,
      ...productionStepsData,
      designSource: RECIPE_DESIGNER_PUBLISHED_SOURCE,
      isCustomRecipe: true,
      // 挂不上订单就不写，保留原有链路（老食谱的挂单关系也不会被清掉）
      ...(customOrderId ? { customOrderId } : {}),
      ...(draft.seriesId ? { seriesId: draft.seriesId } : {}),
      ...(draft.seriesLifeStage
        ? { seriesLifeStage: draft.seriesLifeStage }
        : {}),
      customerOwnerId: options.customerOwnerId,
      customerDogId: draft.customerDogId,
      sourceDesignRecipeId: draft.id,
      items: {
        create: itemCreates,
      },
    };

    const existing = await this.prisma.recipe.findFirst({
      where: { sourceDesignRecipeId: draft.id },
      select: { id: true, recipeId: true, version: true },
    });
    return existing
      ? await this.prisma.recipe.update({
          where: { id: existing.id },
          data: {
            ...baseData,
            healthTagAssignments: {
              deleteMany: {},
              ...(healthTagAssignments
                ? { create: healthTagAssignments.create }
                : {}),
            },
            items: {
              deleteMany: {},
              create: itemCreates,
            },
          },
        })
      : await this.prisma.recipe.create({
          data: {
            recipeId: draft.id,
            version: 1,
            ...baseData,
            ...(healthTagAssignments ? { healthTagAssignments } : {}),
          },
        });
  }

  private resolvePrivateRecipeSnapshotDisplayName(
    draft: DesignRecipeWithItems,
    preferredName?: string | null,
  ): string {
    const preferred = preferredName?.trim();
    if (preferred) {
      return preferred;
    }
    const seriesName = draft.series?.name?.trim();
    const draftName = draft.name?.trim();
    return seriesName || draftName || '私属食谱';
  }

  async publishDraft(
    id: string,
    dto: PublishRecipeDesignDraftDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (context.role !== UserRole.ADMIN) {
      throw new BadRequestException('只有管理员可以发布正式食谱');
    }

    const draft = await this.loadDraft(id);
    if (!(await this.isInternalRecipeDesignerCreatorId(draft.createdBy))) {
      throw new BadRequestException('用户私有草稿不能发布为正式食谱');
    }

    const requestedRecipeName = dto.name?.trim() || '';
    const seriesName = draft.series?.name?.trim() || '';
    const recipeName = this.stripRevisionSuffix(
      seriesName || requestedRecipeName,
    );
    const reviewNote = dto.reviewNote?.trim() || null;

    if (!recipeName) {
      throw new BadRequestException('请填写食谱名称');
    }

    await this.assertRevisionHasPublishableChanges(draft, recipeName);

    /**
     * 统一发布门槛（与订单「加入待提交」共用）：
     * 名称 / 参与评估的原料 / 总重量 / 能量密度 / 完整报告 /
     * 补剂目标 / 预处理方式 / 制作步骤。
     * 评估未完全合规只是 warning，审核说明仍由下面单独强制。
     */
    const assessment = await this.assertDraftLaunchReady(draft, {
      name: recipeName,
    });

    if (assessment.energyDensityKcalPerKg === null) {
      throw new BadRequestException('缺少能量数据，无法发布正式食谱');
    }
    const energyDensityKcalPerKg = Math.round(
      assessment.energyDensityKcalPerKg,
    );

    if (assessment.overallStatus !== 'COMPLIANT' && !reviewNote) {
      throw new BadRequestException('需审核配方必须填写审核说明');
    }

    const ingredientItems = draft.items
      .filter((item) => this.isItemIncludedInAssessment(item))
      .map((item) => ({
        item,
        ingredientId: this.resolveIngredientId(item),
      }));
    const publishedFoodRatioMap =
      this.buildPublishedFoodRatioMap(ingredientItems);
    const defaultPreparationMethods =
      (await this.ingredientPreparationHistoryService?.getLatestTextMap(
        ingredientItems.map(({ ingredientId }) => ingredientId),
      )) ?? new Map<string, string>();
    const supplementTargetMap =
      await this.buildPublishedSupplementTargetMap(draft);
    const healthTagAssignments = this.buildPublishedHealthTagAssignments(
      draft.targetHealthTags,
    );
    const publishTarget = await this.resolvePublishTarget(draft);
    const inheritance = await this.resolvePublishedRecipeInheritance(
      draft,
      publishTarget,
    );
    const publishedSeriesLifeStage = this.resolveDraftSeriesLifeStage(draft);
    /**
     * 结构化制作步骤随发布一起落库；legacy `Recipe.productionSteps` 字符串
     * 保持原样（这里既不读也不写它），避免把新结构硬塞进旧字段。
     */
    const productionStepsData = this.buildProductionStepsSnapshotData(
      draft.productionStepsJson,
    );

    return this.prisma.$transaction(async (tx) => {
      const recipe = await tx.recipe.create({
        data: {
          recipeId: publishTarget.recipeId,
          version: publishTarget.version,
          name: recipeName,
          status: RecipeStatus.DRAFT,
          energyDensityKcalPerKg,
          productionLossRate: await this.resolveProductionLossRate(),
          batchLaborHours: PUBLISHED_RECIPE_BATCH_LABOR_HOURS,
          applicableLifeStages: this.resolvePublishedLifeStages(draft),
          nutritionDetailedData: this.toJsonValue(
            this.buildPublishedNutritionDetailedData(draft, assessment),
          ),
          nutritionStandard: 'FEDIAF_2025',
          ...productionStepsData,
          designSource: RECIPE_DESIGNER_PUBLISHED_SOURCE,
          isCustomRecipe: false,
          ...(draft.series?.referenceDogId
            ? { referenceDogId: draft.series.referenceDogId }
            : {}),
          ...this.buildPublishedRecipePresentationMediaCreateData(
            inheritance.media,
          ),
          // 设计器里维护的产品展示资料优先于历史版本继承值
          coverImageUrl:
            draft.coverImageUrl ?? inheritance.media?.coverImageUrl ?? null,
          coverTitle: draft.coverTitle ?? inheritance.media?.coverTitle ?? null,
          // draft.notes 是后台内部营养师备注，禁止在 draft.description 为空时静默透出到 C 端 Recipe.description
          description: draft.description ?? null,
          sellingPoint: draft.sellingPoint ?? null,
          detailImages: this.toJsonValue(
            draft.detailImages ?? inheritance.media?.detailImages ?? null,
          ),
          videoUrl: draft.videoUrl ?? inheritance.media?.videoUrl ?? null,
          ...this.buildPublishedRecipeOperationalCreateData(
            inheritance.previousVersion,
          ),
          ...(draft.seriesId ? { seriesId: draft.seriesId } : {}),
          ...(publishedSeriesLifeStage
            ? { seriesLifeStage: publishedSeriesLifeStage }
            : {}),
          ...(healthTagAssignments ? { healthTagAssignments } : {}),
          items: {
            create: ingredientItems.map(({ item, ingredientId }) =>
              this.buildPublishedRecipeItemCreateData(
                item,
                ingredientId,
                assessment,
                publishedFoodRatioMap,
                supplementTargetMap.get(item.id) ?? [],
                defaultPreparationMethods.get(ingredientId) ?? null,
              ),
            ),
          },
        },
      });

      if (inheritance.previousVersion) {
        await tx.favoriteRecipe.updateMany({
          where: { recipeId: inheritance.previousVersion.id },
          data: { recipeId: recipe.id },
        });
      }

      const reviewStatus =
        assessment.overallStatus === 'COMPLIANT'
          ? DesignRecipeReviewStatus.NONE
          : DesignRecipeReviewStatus.APPROVED;
      const {
        status: _assessedStatus,
        reviewStatus: _assessedReviewStatus,
        ...assessmentUpdateData
      } = this.buildAssessmentUpdateData(assessment);

      await tx.designRecipePublishSnapshot.create({
        data: {
          designRecipeId: draft.id,
          recipeId: recipe.recipeId,
          recipeVersion: recipe.version,
          reviewStatus,
          reviewNote,
          publishedBy: context.userId,
          snapshotData: this.toJsonValue({
            designRecipe: { ...draft, name: recipeName },
            assessment,
            ingredientItems,
          }),
        },
      });

      const publishedDesignIdentity =
        await this.resolvePublishedDesignRecipeIdentity(tx, draft, recipeName);

      return tx.designRecipe.update({
        where: { id: draft.id },
        data: {
          ...assessmentUpdateData,
          ...publishedDesignIdentity,
          status: DesignRecipeStatus.PUBLISHED,
          publishedAt: new Date(),
          publishedRecipeId: recipe.recipeId,
          publishedRecipeVersion: recipe.version,
          reviewStatus,
          reviewNote,
          reviewedBy:
            reviewStatus === DesignRecipeReviewStatus.APPROVED
              ? context.userId
              : null,
          reviewedAt:
            reviewStatus === DesignRecipeReviewStatus.APPROVED
              ? new Date()
              : null,
        },
        include: DESIGN_RECIPE_INCLUDE,
      });
    });
  }

  private async resolvePublishedDesignRecipeIdentity(
    tx: Pick<PrismaService, 'designRecipe'>,
    draft: DesignRecipeWithItems,
    recipeName: string,
  ) {
    if (this.isActiveRevisionDraft(draft)) {
      return {};
    }

    if ((draft.name ?? '').trim() === recipeName) {
      return { name: recipeName };
    }

    return {
      name: recipeName,
      version: await this.allocateNextDesignRecipeVersion(tx, recipeName),
    };
  }

  private async assertRevisionHasPublishableChanges(
    draft: DesignRecipeWithItems,
    recipeName: string,
  ) {
    if (!this.isActiveRevisionDraft(draft)) {
      return;
    }

    const baseline = await this.loadRevisionBaselineDraft(draft);
    if (
      baseline &&
      this.hasSamePublishableRecipeInputs(draft, baseline, recipeName)
    ) {
      throw new BadRequestException('当前修订与已发布版本一致，无需发布新版本');
    }
  }

  private async loadRevisionBaselineDraft(draft: DesignRecipeWithItems) {
    if (draft.revisionOfDesignRecipeId) {
      return (await this.prisma.designRecipe.findFirst({
        where: { id: draft.revisionOfDesignRecipeId },
        include: DESIGN_RECIPE_INCLUDE,
      })) as DesignRecipeWithItems | null;
    }

    if (!draft.revisionBaseRecipeId) {
      return null;
    }

    return (await this.prisma.designRecipe.findFirst({
      where: {
        publishedRecipeId: draft.revisionBaseRecipeId,
        status: DesignRecipeStatus.PUBLISHED,
      },
      include: DESIGN_RECIPE_INCLUDE,
      orderBy: [{ publishedRecipeVersion: 'desc' }, { updatedAt: 'desc' }],
    })) as DesignRecipeWithItems | null;
  }

  private hasSamePublishableRecipeInputs(
    draft: DesignRecipeWithItems,
    baseline: DesignRecipeWithItems,
    effectiveName?: string,
  ) {
    return (
      JSON.stringify(
        this.buildPublishableRecipeInputSignature(
          draft,
          baseline.name,
          effectiveName,
        ),
      ) ===
      JSON.stringify(
        this.buildPublishableRecipeInputSignature(baseline, baseline.name),
      )
    );
  }

  private buildPublishableRecipeInputSignature(
    draft: DesignRecipeWithItems,
    baselineName?: string,
    effectiveName?: string,
  ) {
    return {
      name: this.normalizeComparableRecipeName(
        effectiveName ?? draft.name,
        baselineName,
      ),
      fediafDogScenario: draft.fediafDogScenario,
      targetHealthTags: this.normalizeComparableStringList(
        draft.targetHealthTags,
      ),
      applicableLifeStages: this.normalizeComparableStringList(
        draft.applicableLifeStages,
      ),
      notes: this.normalizeComparableText(draft.notes),
      productionStepsJson: JSON.stringify(
        this.readDraftProductionSteps(draft.productionStepsJson),
      ),
      items: this.buildPublishableItemSignature(draft),
    };
  }

  private buildPublishableItemSignature(draft: DesignRecipeWithItems) {
    return draft.items
      .filter((item) => this.isItemIncludedInAssessment(item))
      .map((item) => ({
        ingredientId: this.normalizeComparableText(item.ingredientId),
        nutritionFoodId: item.nutritionFoodId,
        weightG: this.normalizeComparableNumber(item.weightG),
        preparationMethod: this.normalizeComparableText(item.preparationMethod),
        nutrientTargetKey: this.normalizeComparableText(item.nutrientTargetKey),
        nutrientTargetValue: this.normalizeComparableNumber(
          item.nutrientTargetValue,
        ),
        supplementTargets: this.buildEffectiveSupplementTargetSignature(
          item.supplementTargets,
        ),
        sortOrder: item.sortOrder ?? 0,
      }))
      .sort((left, right) => {
        if (left.sortOrder !== right.sortOrder) {
          return left.sortOrder - right.sortOrder;
        }
        return (
          [
            left.ingredientId.localeCompare(right.ingredientId),
            left.nutritionFoodId.localeCompare(right.nutritionFoodId),
            left.preparationMethod.localeCompare(right.preparationMethod),
            left.nutrientTargetKey.localeCompare(right.nutrientTargetKey),
            left.supplementTargets.localeCompare(right.supplementTargets),
          ].find((result) => result !== 0) ?? 0
        );
      });
  }

  /**
   * 补剂目标里「只有字段提示、没有目标值」的条目（targetValue 为空）不会进入发布结果，
   * 只是编辑器用来提示该补剂对应哪种营养素（例如从名称推断出的「铁」「碘」）。
   *
   * 比较「修订是否有变化」时必须忽略这类空条目：
   * 复制/修订草稿时会给没有显式目标的补剂补上这种占位条目，
   * 如果参与比较，就会把「内容其实没改」的修订误判成有变更，
   * 从而绕过「当前修订与已发布版本一致，无需发布新版本」的拦截，
   * 发布出一个内容完全相同的重复正式版本。
   */
  private buildEffectiveSupplementTargetSignature(value: unknown): string {
    const effectiveTargets = this.normalizeDesignSupplementTargets(
      value,
    ).filter((target) => {
      const targetValue = target.targetValue;
      return (
        typeof targetValue === 'number' &&
        Number.isFinite(targetValue) &&
        targetValue > 0
      );
    });

    return JSON.stringify(effectiveTargets);
  }

  private normalizeComparableRecipeName(value: string, baselineName?: string) {
    const normalized = this.normalizeComparableText(value) ?? '';
    const normalizedBaseline = this.normalizeComparableText(baselineName);
    if (
      normalizedBaseline &&
      this.stripRevisionSuffix(normalized) ===
        this.stripRevisionSuffix(normalizedBaseline)
    ) {
      return this.stripRevisionSuffix(normalizedBaseline);
    }
    return normalized;
  }

  private buildRevisionDraftName(name: string) {
    return `${this.stripRevisionSuffix(name)} 修订`;
  }

  private stripRevisionSuffix(value: string) {
    const normalized = this.normalizeComparableText(value);
    const stripped = normalized.replace(/(?:\s*修订)+$/u, '').trim();
    return stripped || normalized;
  }

  private normalizeComparableStringList(values: string[]) {
    return values
      .map((value) => this.normalizeComparableText(value))
      .filter((value): value is string => Boolean(value))
      .sort();
  }

  private normalizeComparableText(value?: string | null) {
    const normalized = value?.trim() ?? '';
    return normalized || '';
  }

  private normalizeComparableNumber(value?: number | null) {
    if (value === null || value === undefined || !Number.isFinite(value)) {
      return null;
    }
    return Math.round(value * 10000) / 10000;
  }

  private async resolvePublishTarget(draft: DesignRecipeWithItems) {
    const baseRecipeId = draft.revisionBaseRecipeId?.trim();

    if (baseRecipeId) {
      const latestRecipe = await this.prisma.recipe.findFirst({
        where: { recipeId: baseRecipeId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });

      if (!latestRecipe) {
        throw new BadRequestException('原正式食谱不存在，无法发布修订版本');
      }

      return {
        recipeId: baseRecipeId,
        version: latestRecipe.version + 1,
      };
    }

    const seriesId = draft.seriesId?.trim();
    if (seriesId) {
      const seriesLifeStage =
        draft.seriesLifeStage ??
        mapScenarioToSeriesLifeStage(draft.fediafDogScenario);
      const latestStageRecipe = await this.prisma.recipe.findFirst({
        where: {
          seriesId,
          seriesLifeStage,
        },
        orderBy: { version: 'desc' },
        select: { recipeId: true, version: true },
      });

      if (latestStageRecipe) {
        return {
          recipeId: latestStageRecipe.recipeId,
          version: latestStageRecipe.version + 1,
        };
      }

      return {
        recipeId: draft.id,
        version: 1,
      };
    }

    return {
      recipeId: draft.id,
      version: draft.version,
    };
  }

  private async resolvePublishedRecipeInheritance(
    draft: DesignRecipeWithItems,
    publishTarget: { recipeId: string; version: number },
  ): Promise<{
    media: PublishedRecipePresentationMedia | null;
    previousVersion: PublishedRecipeVersionInheritance | null;
  }> {
    const previousVersion =
      publishTarget.version > 1
        ? ((await this.prisma.recipe.findFirst({
            where: {
              recipeId: publishTarget.recipeId,
              version: publishTarget.version - 1,
            },
            select: RECIPE_VERSION_INHERITANCE_SELECT,
          })) as PublishedRecipeVersionInheritance | null)
        : null;

    const seriesFallbackMedia =
      draft.seriesId && !previousVersion?.coverImageUrl
        ? ((await this.prisma.recipe.findFirst({
            where: {
              seriesId: draft.seriesId,
              coverImageUrl: { not: null },
            },
            orderBy: [{ updatedAt: 'desc' }, { version: 'desc' }],
            select: RECIPE_PRESENTATION_MEDIA_SELECT,
          })) as PublishedRecipePresentationMedia | null)
        : null;

    return {
      media: this.mergePublishedRecipePresentationMedia(
        previousVersion,
        seriesFallbackMedia,
      ),
      previousVersion: previousVersion?.id ? previousVersion : null,
    };
  }

  private mergePublishedRecipePresentationMedia(
    primary: PublishedRecipePresentationMedia | null,
    fallback: PublishedRecipePresentationMedia | null,
  ): PublishedRecipePresentationMedia | null {
    const merged = {
      coverImageUrl:
        normalizeOptionalText(primary?.coverImageUrl) ??
        normalizeOptionalText(fallback?.coverImageUrl),
      coverTitle:
        normalizeOptionalText(primary?.coverTitle) ??
        normalizeOptionalText(fallback?.coverTitle),
      detailImages: primary?.detailImages ?? fallback?.detailImages ?? null,
      videoUrl:
        normalizeOptionalText(primary?.videoUrl) ??
        normalizeOptionalText(fallback?.videoUrl),
    };

    if (
      !merged.coverImageUrl &&
      !merged.coverTitle &&
      merged.detailImages === null &&
      !merged.videoUrl
    ) {
      return null;
    }

    return merged;
  }

  private buildPublishedRecipePresentationMediaCreateData(
    media: PublishedRecipePresentationMedia | null,
  ): Pick<
    Prisma.RecipeCreateInput,
    'coverImageUrl' | 'coverTitle' | 'detailImages' | 'videoUrl'
  > {
    return {
      ...(media?.coverImageUrl ? { coverImageUrl: media.coverImageUrl } : {}),
      ...(media?.coverTitle ? { coverTitle: media.coverTitle } : {}),
      ...(media?.detailImages !== null && media?.detailImages !== undefined
        ? { detailImages: media.detailImages as Prisma.InputJsonValue }
        : {}),
      ...(media?.videoUrl ? { videoUrl: media.videoUrl } : {}),
    };
  }

  private buildPublishedRecipeOperationalCreateData(
    previousVersion: PublishedRecipeVersionInheritance | null,
  ): Pick<
    Prisma.RecipeUncheckedCreateInput,
    'viewCount' | 'favoriteCount' | 'diyGenCount' | 'likeCount' | 'salesCount'
  > {
    if (!previousVersion) {
      return {};
    }

    return {
      viewCount: previousVersion.viewCount ?? 0,
      favoriteCount: previousVersion.favoriteCount ?? 0,
      diyGenCount: previousVersion.diyGenCount ?? 0,
      likeCount: previousVersion.likeCount ?? 0,
      salesCount: previousVersion.salesCount ?? 0,
    };
  }

  private resolvePublishedLifeStages(draft: DesignRecipeWithItems) {
    const seriesLifeStage = this.resolveDraftSeriesLifeStage(draft);
    if (seriesLifeStage) {
      return [seriesLifeStage];
    }

    const normalizedLifeStages = this.normalizePublishedRecipeLifeStages(
      draft.applicableLifeStages,
    );
    if (normalizedLifeStages.length > 0) {
      return normalizedLifeStages;
    }

    return PUBLISHED_RECIPE_LIFE_STAGES_BY_SCENARIO[draft.fediafDogScenario];
  }

  private resolveDraftSeriesLifeStage(
    draft: Pick<
      DesignRecipeWithItems,
      'seriesId' | 'seriesLifeStage' | 'fediafDogScenario'
    >,
  ) {
    if (!draft.seriesId) {
      return null;
    }

    return (
      draft.seriesLifeStage ??
      mapScenarioToSeriesLifeStage(draft.fediafDogScenario)
    );
  }

  private normalizePublishedRecipeLifeStages(stages: string[]) {
    const normalized = new Set<string>();
    const validStages = new Set(Object.values(RecipeLifeStage));

    for (const rawStage of stages) {
      const stage = rawStage.trim().toUpperCase();
      if (!stage) continue;

      if (validStages.has(stage as RecipeLifeStage)) {
        normalized.add(stage);
        continue;
      }

      for (const mappedStage of LEGACY_RECIPE_LIFE_STAGE_MAPPINGS[stage] ??
        []) {
        normalized.add(mappedStage);
      }
    }

    return [...normalized];
  }

  private isDraftOwnedByContext(
    draft: Pick<DesignRecipeWithItems, 'createdBy'>,
    context: RecipeDesignerAccessContext,
  ) {
    return (
      draft.createdBy === context.userId ||
      draft.createdBy === getRecipeDesignerCustomerOwnerId(context)
    );
  }

  private buildPrivateRecipeSnapshotItemCreateData(
    draft: DesignRecipeWithItems,
    totalWeightG: number,
    publishedFoodRatioMap: Map<string, number>,
    privateSupplementTargetMap: Map<
      string,
      PublishedSupplementNutrientTarget[]
    >,
  ) {
    return draft.items
      .filter((item) => this.isItemIncludedInAssessment(item))
      .map((item) => {
        const isSupplement =
          this.resolveIngredientType(item) === IngredientType.SUPPLEMENT;
        const publishedTargets = privateSupplementTargetMap.get(item.id) ?? [];
        if (isSupplement && publishedTargets.length === 0) {
          // 私密快照同样硬阻断：没有目标就不允许生成，避免小程序详情页静默显示 `-`
          throw new BadRequestException(
            this.buildMissingSupplementTargetMessage(item),
          );
        }
        const primaryTarget = publishedTargets[0];
        const supplementTargets =
          this.buildPublishedSupplementTargets(publishedTargets);
        return {
          ingredientId: this.resolveIngredientId(item),
          nutritionFoodId: item.nutritionFoodId,
          preparationMethod: this.normalizePreparationMethod(
            item.preparationMethod,
          ),
          ratioPercent: isSupplement
            ? this.resolveSupplementSnapshotRatio(item, totalWeightG)
            : (publishedFoodRatioMap.get(item.id) ?? null),
          nutrientTargetKey: isSupplement
            ? (primaryTarget?.nutrientTargetKey ?? null)
            : item.nutrientTargetKey,
          nutrientTargetValue: isSupplement
            ? (primaryTarget?.nutrientTargetValue ?? null)
            : item.nutrientTargetValue,
          ...(supplementTargets
            ? { supplementTargets: this.toJsonValue(supplementTargets) }
            : {}),
          ...(Array.isArray(item.supplementAlternatives) &&
          item.supplementAlternatives.length > 0
            ? {
                supplementAlternatives: {
                  create: (item.supplementAlternatives as string[]).map(
                    (alternativeIngredientId, index) => ({
                      alternativeIngredientId,
                      sortOrder: index,
                    }),
                  ),
                },
              }
            : {}),
          sortOrder: item.sortOrder,
          exampleWeight: item.weightG,
        };
      });
  }

  /**
   * 补剂在快照里的配比只用于展示与兜底（真正定量走补剂目标），
   * 分母同样取「当前配料的合计」，不再取可能过期的草稿总重。
   */
  private resolveSupplementSnapshotRatio(
    item: DesignRecipeItemWithFood,
    totalWeightG: number,
  ): number | null {
    const total = Number(totalWeightG);
    const weight = Number(item.weightG);
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(weight)) {
      return null;
    }
    return Math.round((weight / total) * 10000) / 100;
  }

  /**
   * 当前参与评估的**食材**有效重量合计（不含补剂）。
   *
   * 补剂浓度统一按「每 kg 食材」计：
   *   · 文案写的就是「每kg食材添加 X」；
   *   · 车间投放也是按食材净重乘回去的。
   * 两者同基准，才不会再出现「标签写食材、公式算全部配料」的 0.7%–2% 偏差。
   */
  private resolveIncludedFoodTotalWeightG(
    items: DesignRecipeWithItems['items'],
  ): number {
    return items
      .filter(
        (item) =>
          this.isItemIncludedInAssessment(item) &&
          this.resolveIngredientType(item) === IngredientType.FOOD,
      )
      .reduce(
        (sum, item) =>
          sum +
          getProfileEffectiveWeightG(
            this.toAssessmentNutritionProfile(item),
            item.weightG,
          ),
        0,
      );
  }

  /**
   * 补剂浓度的分母：优先「每 kg 食材」；只有补剂、没有食材的极端配方
   * 退回「全部配料合计」，避免把「无食材」当成错误。
   */
  private resolveSupplementTargetBasisWeightG(
    items: DesignRecipeWithItems['items'],
  ): number {
    const foodWeightG = this.resolveIncludedFoodTotalWeightG(items);
    return foodWeightG > 0
      ? foodWeightG
      : this.resolveIncludedItemsTotalWeightG(items);
  }

  /**
   * 当前参与评估的配料合计（按有效重量：油按密度折克、按粒的补剂按每粒克重）。
   * 与评估引擎的 totalWeightG 同一口径，用来替代可能过期的 draft.totalWeightG。
   */
  private resolveIncludedItemsTotalWeightG(
    items: DesignRecipeWithItems['items'],
  ): number {
    return items
      .filter((item) => this.isItemIncludedInAssessment(item))
      .reduce(
        (sum, item) =>
          sum +
          getProfileEffectiveWeightG(
            this.toAssessmentNutritionProfile(item),
            item.weightG,
          ),
        0,
      );
  }

  /**
   * 私密快照的补剂目标：只认显式目标 / 营养档案默认目标。
   * 分母用「当前食材有效重量合计」（每 kg 食材），不用可能过期的草稿总重。
   */
  private async buildPrivateSnapshotSupplementTargetMap(
    draft: DesignRecipeWithItems,
    foodWeightG: number,
  ): Promise<Map<string, PublishedSupplementNutrientTarget[]>> {
    const result = new Map<string, PublishedSupplementNutrientTarget[]>();
    if (foodWeightG <= 0) return result;

    for (const item of draft.items) {
      if (
        !this.isItemIncludedInAssessment(item) ||
        this.resolveIngredientType(item) !== IngredientType.SUPPLEMENT
      ) {
        continue;
      }

      const definitions =
        await this.resolveDesignSupplementTargetDefinitions(item);
      if (definitions.length === 0) {
        throw new BadRequestException(
          this.buildMissingSupplementTargetMessage(item),
        );
      }

      const computed = this.requireSupplementTargetService().computeTargets(
        this.toAssessmentNutritionProfile(item),
        definitions,
        item.weightG,
        foodWeightG,
      );
      result.set(
        item.id,
        computed.map((target) => this.toPublishedSupplementTarget(target)),
      );
    }
    return result;
  }

  /**
   * 私密快照优先写完整报告；目标表临时不可用/测试桩缺数据时回退旧结构，
   * 保证加入待提交不会因为报告生成失败而整体失败。
   */
  private async buildPrivateSnapshotNutritionData(
    draft: DesignRecipeWithItems,
  ) {
    try {
      return await this.buildPublishedNutritionDetailedDataForDraft(draft);
    } catch (error) {
      this.logger.warn(
        '私密食谱营养报告生成失败，回退 legacy nutritionDetailedData',
        error instanceof Error ? error.message : String(error),
      );
      return this.buildPrivateRecipeSnapshotNutritionData(draft);
    }
  }

  private buildPrivateRecipeSnapshotNutritionData(
    draft: DesignRecipeWithItems,
  ) {
    return {
      source: 'SETAR_RECIPE_DESIGNER_PRIVATE',
      schemaVersion: 1,
      standard: draft.nutritionStandard ?? 'FEDIAF_2025',
      scenario: draft.fediafDogScenario,
      generatedAt: new Date().toISOString(),
      energy_density_kcal_per_kg: draft.energyDensityKcalPerKg,
      total_weight_g: draft.totalWeightG,
      nutrients: draft.calculatedNutrition ?? {},
      complianceStatus: draft.complianceStatus ?? {},
      assessmentSummary: draft.assessmentSummary ?? {},
      missingDataReport: draft.missingDataReport ?? [],
    };
  }

  private buildPublishedRecipeItemCreateData(
    item: DesignRecipeItemWithFood,
    ingredientId: string,
    assessment: DesignRecipeAssessmentResult,
    publishedFoodRatioMap: Map<string, number>,
    supplementTargets: PublishedSupplementNutrientTarget[],
    defaultPreparationMethod: string | null,
  ) {
    const primarySupplementTarget = supplementTargets[0] ?? null;
    const supplementTargetPayload =
      this.buildPublishedSupplementTargets(supplementTargets);
    const isSupplement =
      this.resolveIngredientType(item) === IngredientType.SUPPLEMENT;
    const nutrientTargetData = isSupplement
      ? {
          nutrientTargetKey:
            primarySupplementTarget?.nutrientTargetKey ??
            item.nutrientTargetKey,
          nutrientTargetValue:
            primarySupplementTarget?.nutrientTargetValue ??
            item.nutrientTargetValue,
          ...(supplementTargetPayload
            ? { supplementTargets: this.toJsonValue(supplementTargetPayload) }
            : {}),
        }
      : {};
    const explicitPreparationMethod = this.normalizePreparationMethod(
      item.preparationMethod,
    );
    const preparationMethod =
      explicitPreparationMethod ?? defaultPreparationMethod;

    return {
      ingredientId,
      // 设计器里选定的营养档案（决定生/熟等状态）必须随发布一起落库，
      // 否则正式食谱只能靠后台保存时回填默认档案，导致生熟状态被改写。
      nutritionFoodId: this.resolvePublishedNutritionFoodId(item, ingredientId),
      preparationMethod,
      ratioPercent: isSupplement
        ? null
        : (publishedFoodRatioMap.get(item.id) ??
          this.findAssessedRatio(assessment, item.id)),
      ...nutrientTargetData,
      ...(Array.isArray(item.supplementAlternatives) &&
      item.supplementAlternatives.length > 0
        ? {
            supplementAlternatives: {
              create: (item.supplementAlternatives as string[]).map(
                (alternativeIngredientId, index) => ({
                  alternativeIngredientId,
                  sortOrder: index,
                }),
              ),
            },
          }
        : {}),
      sortOrder: item.sortOrder,
      exampleWeight: item.weightG,
    };
  }

  /**
   * 发布时解析原料项的营养档案：
   * - 设计器中已选定且确实映射到该原料 → 原样带入正式食谱；
   * - 档案与原料不匹配（历史脏数据）→ 明确报错，避免发布出无法计算的食谱。
   */
  private resolvePublishedNutritionFoodId(
    item: DesignRecipeItemWithFood,
    ingredientId: string,
  ): string | null {
    const nutritionFoodId = item.nutritionFoodId?.trim();
    if (!nutritionFoodId) {
      return null;
    }

    const mappings = item.nutritionFood?.mappings ?? [];
    if (
      mappings.length > 0 &&
      !mappings.some((mapping) => mapping.ingredientId === ingredientId)
    ) {
      const ingredientLabel =
        item.ingredient?.name ?? item.nutritionFood?.name ?? ingredientId;
      throw new BadRequestException(
        `原料「${ingredientLabel}」选择的营养档案与原料不匹配，无法发布正式食谱，请在设计器中重新选择营养档案`,
      );
    }

    return nutritionFoodId;
  }

  private buildPublishedFoodRatioMap(
    ingredientItems: Array<{ item: DesignRecipeWithItems['items'][number] }>,
  ) {
    return buildFoodWeightRatioMap(
      ingredientItems.map(({ item }) => ({
        id: item.id,
        type: this.resolveIngredientType(item),
        effectiveWeightG: getProfileEffectiveWeightG(
          this.toAssessmentNutritionProfile(item),
          item.weightG,
        ),
      })),
    );
  }

  private buildPublishedSupplementTargets(
    resolvedTargets: PublishedSupplementNutrientTarget[],
  ) {
    if (resolvedTargets.length === 0) {
      return null;
    }

    return resolvedTargets.map((target) => {
      const targetField = this.resolveAnySupplementTargetField(
        target.fieldPath ?? target.nutrientTargetKey ?? '',
      );
      if (!targetField) {
        throw new BadRequestException(
          `补剂目标营养素 ${target.fieldPath ?? target.nutrientTargetKey ?? ''} 不在营养字段目录中，无法生成发布数据`,
        );
      }

      const targetValue = Number(target.nutrientTargetValue);
      if (!Number.isFinite(targetValue) || targetValue <= 0) {
        throw new BadRequestException(
          `补剂目标「${targetField.label}」的添加浓度无效，无法生成发布数据`,
        );
      }

      return {
        fieldPath: targetField.fieldPath,
        label: targetField.label,
        targetValuePerKg: targetValue,
        unit: targetField.unit,
      };
    });
  }

  /**
   * TODO(2026-10-22 · historical supplement targets): 历史已发布
   * `RecipeItem.supplementTargets` 的重算与差异清单不在本次接线范围，
   * 这里只负责把新发布的补剂目标按当前公式算对；历史重算走单独任务。
   */
  private async buildPublishedSupplementTargetMap(
    draft: DesignRecipeWithItems,
  ) {
    const result = new Map<string, PublishedSupplementNutrientTarget[]>();
    // 每 kg 食材：与文案「每kg食材添加」、车间按食材净重投放同一基准
    const foodWeightG = this.resolveSupplementTargetBasisWeightG(draft.items);

    for (const item of draft.items) {
      if (
        !this.isItemIncludedInAssessment(item) ||
        this.resolveIngredientType(item) !== IngredientType.SUPPLEMENT
      ) {
        continue;
      }

      result.set(
        item.id,
        await this.resolvePublishedSupplementTargetsForItem(item, foodWeightG),
      );
    }

    return result;
  }

  /**
   * 发布时的补剂目标：显式定义优先，其次营养档案默认目标，最后硬阻断。
   * 不再按「移除补剂后是否出现营养缺口」反向推断。
   */
  private async resolvePublishedSupplementTargetsForItem(
    item: DesignRecipeItemWithFood,
    foodWeightG: number,
  ): Promise<PublishedSupplementNutrientTarget[]> {
    if (foodWeightG <= 0) {
      throw new BadRequestException(
        `补剂原料「${this.resolveIngredientDisplayName(item)}」无法在食材总重量为 0 的配方中生成营养目标`,
      );
    }

    const definitions =
      await this.resolveDesignSupplementTargetDefinitions(item);
    if (definitions.length === 0) {
      throw new BadRequestException(
        this.buildMissingSupplementTargetMessage(item),
      );
    }

    const computed = this.requireSupplementTargetService().computeTargets(
      this.toAssessmentNutritionProfile(item),
      definitions,
      item.weightG,
      foodWeightG,
    );

    return computed
      .map((target) => this.toPublishedSupplementTarget(target))
      .sort((left, right) => {
        if (right.nutrientTargetValue !== left.nutrientTargetValue) {
          return right.nutrientTargetValue - left.nutrientTargetValue;
        }
        return (left.fieldPath ?? '').localeCompare(right.fieldPath ?? '');
      });
  }

  /**
   * 读取一条设计项上的补剂目标定义（不含计算值）：
   * - 已保存的显式目标（含历史 legacy 单目标字段）；
   * - 没有显式目标时，回落到营养档案默认目标；
   * - 都没有时返回空数组，由调用方决定报错文案。
   *
   * 显式数组里出现未知/重复字段时直接 400，不静默丢掉再改用默认值。
   */
  private async resolveDesignSupplementTargetDefinitions(item: {
    supplementTargets?: unknown;
    nutrientTargetKey?: string | null;
    nutrientTargetValue?: number | null;
    nutritionFoodId?: string | null;
    nutritionFood?: { name?: string | null } | null;
    ingredient?: { name?: string | null } | null;
  }): Promise<DesignSupplementTarget[]> {
    const rawTargets = Array.isArray(item.supplementTargets)
      ? item.supplementTargets
      : [];
    const normalized = this.normalizeDesignSupplementTargets(
      item.supplementTargets,
      item.nutrientTargetKey,
      item.nutrientTargetValue,
    );

    if (rawTargets.length > 0) {
      if (normalized.length !== rawTargets.length) {
        throw new BadRequestException(
          `补剂原料「${this.resolveSupplementItemLabel(item)}」的营养目标包含无法识别的字段或重复项，请重新选择目标营养素`,
        );
      }
      return normalized;
    }

    if (normalized.length > 0) {
      return normalized;
    }

    const nutritionFoodId = item.nutritionFoodId?.trim();
    if (!nutritionFoodId) {
      return [];
    }

    const defaults =
      await this.requireSupplementTargetService().resolveDefaultTargets(
        nutritionFoodId,
      );
    return defaults.map((definition) =>
      this.toDesignSupplementTarget(definition, null),
    );
  }

  /**
   * 新增/修改补剂项时解析并校验目标定义，总重量已知时一并算出每 kg 添加浓度。
   *
   * 这里对**新写入**的目标更严格：
   * - `fieldPath` 必须精确命中营养字段目录（或派生字段目录）；
   * - 空字段、未知字段、档案里为 0 的字段、重复字段全部 400；
   * - 不传显式目标时只认营养档案默认目标，绝不做缺口推断。
   */
  private async resolveDesignSupplementTargetsForWrite(input: {
    nutritionFoodId: string | null | undefined;
    explicitTargets?: unknown;
    legacyTargetKey?: string | null;
    legacyTargetValue?: number | null;
    weightG: number;
    includeInAssessment: boolean;
    /**
     * 草稿当前已知的配方总重量（上一次评估结果）。
     * 未知时只落目标定义，不写计算值。
     */
    baseTotalWeightG?: number | null;
  }): Promise<DesignSupplementTarget[]> {
    const nutritionFoodId = input.nutritionFoodId?.trim();
    if (!nutritionFoodId) {
      throw new BadRequestException('补剂缺少营养档案，无法校验目标营养素');
    }

    const nutritionFood = await this.prisma.nutritionFood.findUnique({
      where: { id: nutritionFoodId },
      select: {
        id: true,
        name: true,
        nutritionData: true,
        defaultSupplementTargets: true,
      },
    });
    if (!nutritionFood) {
      throw new BadRequestException(
        `营养档案 ${nutritionFoodId} 不存在，无法校验补剂目标`,
      );
    }

    const profile = this.toNutritionProfile(nutritionFood.nutritionData);
    const targetService = this.requireSupplementTargetService();

    let definitions: SupplementTargetDefinition[];
    /**
     * 客户端带回的**原目标值**（撤销删除重建原料时用）。
     *
     * 目标浓度 = 本份提供的营养素 ÷ 配方总重 × 1000。总重取的是草稿上一次
     * 评估回写的缓存，删除/撤销之后可能明显偏小 —— 分母一小，目标就被
     * 放大几十上百倍（2026-10-27 实测：碘目标被写成 144,834 μg，应为 ~918）。
     * 所以「原样恢复」时直接沿用原值，不再重算。
     */
    const presetTargetValues = this.readPresetSupplementTargetValues(
      input.explicitTargets,
    );
    if (input.explicitTargets !== undefined) {
      if (input.explicitTargets === null) {
        throw new BadRequestException(
          '补剂必须至少保留一个目标营养素，不能清空目标',
        );
      }
      definitions = targetService.validateTargets(
        profile,
        input.explicitTargets,
      );
    } else if (
      input.legacyTargetKey !== undefined &&
      input.legacyTargetKey !== null
    ) {
      const legacyField = this.resolveSupplementTargetField(
        input.legacyTargetKey,
      );
      if (!legacyField) {
        throw new BadRequestException(
          `补剂目标营养素 ${input.legacyTargetKey} 不在营养字段目录中`,
        );
      }
      definitions = targetService.validateTargets(profile, [
        { fieldPath: legacyField.fieldPath },
      ]);
    } else {
      const defaults =
        await targetService.resolveDefaultTargets(nutritionFoodId);
      definitions = targetService.validateTargets(profile, defaults);
    }

    if (definitions.length === 0) {
      throw new BadRequestException(
        this.buildMissingSupplementTargetMessage({
          ingredient: null,
          nutritionFood,
        }),
      );
    }

    /**
     * 所有目标都带着原值（= 原样恢复或停用补剂保原值）时，直接用原值，不重算、不清空。
     * 部分带值时仍然整体重算，避免同一条记录里一半是旧值一半是新值。
     */
    const allPreset =
      definitions.length > 0 &&
      definitions.every((definition) =>
        presetTargetValues.has(definition.fieldPath),
      );
    if (allPreset) {
      return definitions.map((definition) =>
        this.toDesignSupplementTarget(
          definition,
          presetTargetValues.get(definition.fieldPath) ?? null,
        ),
      );
    }

    const totalWeightG = this.resolveSupplementTargetTotalWeightG(input);
    if (
      totalWeightG === null ||
      !(totalWeightG > 0) ||
      !(Number(input.weightG) > 0)
    ) {
      // 总重量还未知（新建草稿/尚未评估）时只落目标定义，浓度等评估后再算
      return definitions.map((definition) =>
        this.toDesignSupplementTarget(definition, null),
      );
    }

    const computed = targetService.computeTargets(
      profile,
      definitions,
      input.weightG,
      totalWeightG,
    );
    return computed.map((target) =>
      this.toDesignSupplementTarget(target, target.targetValuePerKg),
    );
  }

  /**
   * 从显式目标里读出「客户端带回来的原值」。
   *
   * ⚠️ 只认 `targetValue`（**落库口径**，撤销重建时原样带回来），
   * **不认 `targetValuePerKg`**（客户端自己算的浓度，历史规则明确忽略 ——
   * 浓度必须由服务端按当前配方总重算，不能被前端指定）。
   *
   * 只接受有限正数：0 或空值等于没有，不能当成「原值就是 0」。
   */
  private readPresetSupplementTargetValues(
    explicitTargets: unknown,
  ): Map<string, number> {
    const presets = new Map<string, number>();
    if (!Array.isArray(explicitTargets)) return presets;
    for (const raw of explicitTargets) {
      if (!raw || typeof raw !== 'object') continue;
      const record = raw as Record<string, unknown>;
      const fieldPath =
        typeof record.fieldPath === 'string' ? record.fieldPath.trim() : '';
      if (!fieldPath) continue;
      const value = Number(record.targetValue);
      if (Number.isFinite(value) && value > 0) {
        presets.set(fieldPath, value);
      }
    }
    return presets;
  }

  private resolveSupplementTargetTotalWeightG(input: {
    includeInAssessment: boolean;
    baseTotalWeightG?: number | null;
  }): number | null {
    if (!input.includeInAssessment) {
      return null;
    }

    /**
     * 分母使用草稿当前已知的配方总重量（上一次评估结果）。
     * 新增/改重量后前端会再评估一次并刷新缓存；这里不自行叠加重量，
     * 避免把「已知总重」误当成「尚未包含新原料的总重」重复计数。
     */
    const baseTotalWeightG = Number(input.baseTotalWeightG);
    if (!Number.isFinite(baseTotalWeightG) || baseTotalWeightG <= 0) {
      return null;
    }

    return baseTotalWeightG;
  }

  private toDesignSupplementTarget(
    definition: SupplementTargetDefinition,
    targetValue: number | null,
  ): DesignSupplementTarget {
    return {
      nutrientTargetKey: this.resolveFieldKeyFromPath(definition.fieldPath),
      fieldPath: definition.fieldPath,
      label: definition.label,
      unit: definition.unit,
      targetValue,
      expressionBasis: null,
    };
  }

  private toPublishedSupplementTarget(
    target: SupplementTarget,
  ): PublishedSupplementNutrientTarget {
    const targetField = this.resolveAnySupplementTargetField(target.fieldPath);
    if (!targetField) {
      throw new BadRequestException(
        `补剂目标营养素 ${target.fieldPath} 不在营养字段目录中，无法生成发布数据`,
      );
    }

    return {
      nutrientTargetKey: targetField.fieldKey,
      nutrientTargetValue: target.targetValuePerKg,
      fieldPath: targetField.fieldPath,
      label: targetField.label,
      unit: targetField.unit,
    };
  }

  private requireSupplementTargetService(): SupplementTargetService {
    if (!this.supplementTargetService) {
      throw new BadRequestException(
        '补剂目标服务未配置，无法保存或发布补剂目标',
      );
    }
    return this.supplementTargetService;
  }

  private buildMissingSupplementTargetMessage(item: {
    ingredient?: { name?: string | null } | null;
    nutritionFood?: { name?: string | null } | null;
    nutritionFoodId?: string | null;
  }): string {
    return `补剂原料「${this.resolveSupplementItemLabel(item)}」缺少营养目标：请在添加时选择目标营养素，或为该补剂的营养档案配置默认目标`;
  }

  private resolveSupplementItemLabel(item: {
    ingredient?: { name?: string | null } | null;
    nutritionFood?: { name?: string | null } | null;
    nutritionFoodId?: string | null;
  }): string {
    return (
      this.normalizeOptionalTargetText(item.ingredient?.name) ??
      this.normalizeOptionalTargetText(item.nutritionFood?.name) ??
      this.normalizeOptionalTargetText(item.nutritionFoodId) ??
      '未知补剂'
    );
  }

  private buildLegacySupplementTargetPayload(
    targetKey: string | null | undefined,
    targetValue: number | null | undefined,
  ): Array<Record<string, unknown>> | null {
    if (targetKey === undefined || targetKey === null) {
      return null;
    }
    const normalizedKey = this.normalizeOptionalTargetText(targetKey);
    if (!normalizedKey) {
      throw new BadRequestException('补剂目标的营养素字段不能为空');
    }
    return [
      {
        fieldPath: this.resolveSupplementTargetField(normalizedKey)?.fieldPath,
        nutrientTargetKey: normalizedKey,
        targetValuePerKg:
          typeof targetValue === 'number' && Number.isFinite(targetValue)
            ? targetValue
            : undefined,
      },
    ];
  }

  private buildRemovableSupplementWarnings(
    draft: DesignRecipeWithItems,
    targets: FediafAssessmentTarget[],
  ): RemovableSupplementWarning[] {
    const warnings: RemovableSupplementWarning[] = [];

    for (const item of draft.items) {
      if (
        !this.isItemIncludedInAssessment(item) ||
        this.resolveIngredientType(item) !== IngredientType.SUPPLEMENT
      ) {
        continue;
      }

      const designTargets = this.normalizeDesignSupplementTargets(
        item.supplementTargets,
      );
      if (designTargets.length === 0) {
        continue;
      }

      const assessmentWithoutItem = assessRecipeDraft({
        scenario: draft.fediafDogScenario,
        targets,
        items: this.buildAssessmentItems(draft, item.id),
      });
      if (
        !designTargets.every((target) =>
          this.isSupplementTargetStillSufficientWithoutItem(
            assessmentWithoutItem,
            target,
          ),
        )
      ) {
        continue;
      }

      const targetLabels = designTargets.map((target) => target.label);
      warnings.push({
        itemId: item.id,
        itemName: this.resolveIngredientDisplayName(item),
        targetLabels,
        message: `移除该补剂后，${targetLabels.join('、')}仍然满足最低充足性；是否保留由管理员按配方意图决定。`,
      });
    }

    return warnings;
  }

  private isSupplementTargetStillSufficientWithoutItem(
    assessmentWithoutItem: DesignRecipeAssessmentResult,
    target: DesignSupplementTarget,
  ) {
    const entry = this.findAssessmentEntryBySupplementTargetField(
      assessmentWithoutItem,
      target.fieldPath,
    );
    if (!entry) {
      return false;
    }

    return entry.status !== 'DEFICIENT' && entry.status !== 'MISSING_DATA';
  }

  private findAssessmentEntryBySupplementTargetField(
    assessment: DesignRecipeAssessmentResult,
    fieldPath: string,
  ): AssessmentEntry | undefined {
    return assessment.entries.find((entry) => {
      if (this.isAssessmentRatioEntry(entry)) {
        return false;
      }
      const targetField = this.resolveSupplementTargetField(entry.nutrientKey);
      return targetField?.fieldPath === fieldPath;
    });
  }

  private normalizeDesignSupplementTargets(
    value: unknown,
    legacyTargetKey?: string | null,
    legacyTargetValue?: number | null,
  ): DesignSupplementTarget[] {
    const rawTargets = Array.isArray(value) ? value : [];
    const normalizedTargets: DesignSupplementTarget[] = [];

    for (const rawTarget of rawTargets) {
      const targetRecord = this.asRecord(rawTarget);
      if (!targetRecord) {
        continue;
      }
      const targetKey = this.normalizeOptionalTargetText(
        targetRecord.fieldPath ??
          targetRecord.nutrientTargetKey ??
          targetRecord.nutrientKey ??
          targetRecord.fieldKey,
      );
      if (!targetKey) {
        continue;
      }
      const targetField = this.resolveAnySupplementTargetField(targetKey);
      if (!targetField) {
        continue;
      }
      normalizedTargets.push({
        nutrientTargetKey: targetField.fieldKey,
        fieldPath: targetField.fieldPath,
        label:
          this.normalizeOptionalTargetText(targetRecord.label) ??
          targetField.label,
        unit:
          this.normalizeOptionalTargetText(targetRecord.unit) ??
          targetField.unit,
        targetValue: this.readOptionalFiniteNumber(
          targetRecord.targetValue ?? targetRecord.targetValuePerKg,
        ),
        expressionBasis: this.normalizeOptionalTargetText(
          targetRecord.expressionBasis,
        ),
      });
    }

    if (normalizedTargets.length === 0 && legacyTargetKey) {
      const targetField = this.resolveAnySupplementTargetField(legacyTargetKey);
      if (targetField) {
        normalizedTargets.push({
          nutrientTargetKey: targetField.fieldKey,
          fieldPath: targetField.fieldPath,
          label: targetField.label,
          unit: targetField.unit,
          targetValue: this.readOptionalFiniteNumber(legacyTargetValue),
          expressionBasis: null,
        });
      }
    }

    return [
      ...new Map(
        normalizedTargets.map((target) => [target.fieldPath, target]),
      ).values(),
    ];
  }

  private normalizeCopiedDesignSupplementTargets(item: {
    supplementTargets?: unknown;
    nutrientTargetKey?: string | null;
    nutrientTargetValue?: number | null;
    ingredient?: {
      id?: string | null;
      name?: string | null;
    } | null;
    nutritionFood?: {
      name?: string | null;
      displayNameZh?: string | null;
      mappings?: Array<{
        ingredientId?: string | null;
        isPrimary?: boolean | null;
        ingredient?: { name?: string | null } | null;
      }>;
    } | null;
  }): DesignSupplementTarget[] {
    const targets = this.normalizeDesignSupplementTargets(
      item.supplementTargets,
      item.nutrientTargetKey,
      item.nutrientTargetValue,
    );
    if (targets.length > 0) {
      return targets;
    }

    const displayName =
      item.ingredient?.name ??
      item.nutritionFood?.mappings?.find(
        (mapping) => mapping.ingredientId === item.ingredient?.id,
      )?.ingredient?.name ??
      item.nutritionFood?.mappings?.find((mapping) => mapping.isPrimary)
        ?.ingredient?.name ??
      item.nutritionFood?.mappings?.[0]?.ingredient?.name ??
      item.nutritionFood?.displayNameZh ??
      item.nutritionFood?.name;
    const inferredField =
      inferSupplementTargetFieldFromIngredientName(displayName);
    return inferredField
      ? [toDesignSupplementTargetReference(inferredField, null)]
      : [];
  }

  private normalizeOptionalTargetText(value: unknown): string | null {
    const normalized = typeof value === 'string' ? value.trim() : '';
    return normalized || null;
  }

  private readOptionalFiniteNumber(value: unknown): number | null {
    const numericValue = Number(value);
    return Number.isFinite(numericValue) ? numericValue : null;
  }

  private isAssessmentRatioEntry(entry: {
    category?: string;
    expressionBasis?: string;
    calculation?: string;
  }) {
    return (
      entry.category === 'RATIO' ||
      entry.expressionBasis === 'RATIO' ||
      entry.calculation === 'RATIO'
    );
  }

  private resolveSupplementTargetField(targetKey: string) {
    return resolveSupplementTargetFieldReference(targetKey);
  }

  /**
   * 先按完整营养字段目录（含 `derived.*`）解析 fieldPath，
   * 再回落到历史遗留的短 key / 中文别名（`calcium`、`钙` 等）。
   */
  private resolveAnySupplementTargetField(targetKey: string): {
    fieldPath: string;
    fieldKey: string;
    label: string;
    unit: string;
  } | null {
    const normalizedKey = this.normalizeOptionalTargetText(targetKey);
    if (!normalizedKey) {
      return null;
    }

    const direct = findAnyNutritionField(normalizedKey);
    if (direct) {
      return {
        fieldPath: direct.fieldPath,
        fieldKey: this.resolveFieldKeyFromPath(direct.fieldPath),
        label: direct.label,
        unit: direct.unit,
      };
    }

    return this.resolveSupplementTargetField(normalizedKey) ?? null;
  }

  private resolveFieldKeyFromPath(fieldPath: string): string {
    const separatorIndex = fieldPath.indexOf('.');
    return separatorIndex >= 0
      ? fieldPath.slice(separatorIndex + 1)
      : fieldPath;
  }

  private buildPublishedHealthTagAssignments(targetHealthTags: string[]) {
    const healthTagIds = [
      ...new Set(targetHealthTags.map((tag) => tag.trim()).filter(Boolean)),
    ];

    if (healthTagIds.length === 0) {
      return undefined;
    }

    return {
      create: healthTagIds.map((healthTagId) => ({ healthTagId })),
    };
  }

  private buildPublishedNutritionDetailedData(
    draft: DesignRecipeWithItems,
    assessment: DesignRecipeAssessmentResult,
  ) {
    const summary = {
      moisture_pct: this.roundNullable(
        this.calculatePublishedMoisturePercent(assessment),
        2,
      ),
      protein_dm_pct: this.roundNullable(
        assessment.macroMetrics.crudeProtein.dryMatterPercent,
        2,
      ),
      fat_dm_pct: this.roundNullable(
        assessment.macroMetrics.crudeFat.dryMatterPercent,
        2,
      ),
      fiber_dm_pct: this.roundNullable(
        assessment.macroMetrics.fiber.dryMatterPercent,
        2,
      ),
      ash_dm_pct: this.roundNullable(
        assessment.macroMetrics.ash.dryMatterPercent,
        2,
      ),
      carbs_dm_pct: this.roundNullable(
        assessment.macroMetrics.carbohydrate.dryMatterPercent,
        2,
      ),
      ca_p_ratio: this.roundNullable(
        this.calculatePublishedCalciumPhosphorusRatio(assessment),
        2,
      ),
      energy_density_kcal_per_kg: this.roundNullable(
        assessment.energyDensityKcalPerKg,
        0,
      ),
    };

    return {
      ...summary,
      source: 'SETAR_RECIPE_DESIGNER',
      schemaVersion: 1,
      standard: 'FEDIAF_2025',
      scenario: assessment.scenario,
      generatedAt: new Date().toISOString(),
      summary,
      report: this.buildPublishedNutritionReport(draft, assessment),
    };
  }

  /**
   * 构建完整营养报告。
   *
   * `assessment` 可选：发布门槛在同一次请求里已经算过评估时直接传进来，
   * 避免为了检查「报告能不能生成」再跑一遍评估。**不跨请求缓存**，
   * 因此草稿修改后不会拿到旧报告。
   */
  async buildPublishedNutritionDetailedDataForDraft(
    draft: DesignRecipeWithItems,
    assessment?: DesignRecipeAssessmentResult,
  ) {
    const hasWorkingTargetOverride = Boolean(
      assessment?.groupedEntries?.some(
        (entry) =>
          entry.overrideSource === 'WORKING_TARGET' ||
          entry.details?.some(
            (detail) => detail.overrideSource === 'WORKING_TARGET',
          ),
      ) ||
        assessment?.entries?.some(
          (entry) => entry.overrideSource === 'WORKING_TARGET',
        ),
    );
    const resolvedAssessment =
      assessment && !hasWorkingTargetOverride
        ? assessment
        : await this.assessLoadedDraft(draft, undefined, {
            mode: 'PUBLISH_REPORT',
          });

    if (resolvedAssessment.energyDensityKcalPerKg === null) {
      throw new BadRequestException('缺少能量数据，无法生成营养报告');
    }

    return this.buildPublishedNutritionDetailedData(draft, resolvedAssessment);
  }

  /**
   * 只有设计草稿、还没有正式食谱时的 AI 起名事实。
   *
   * 订单定制的设计草稿要等「加入本单待提交」才会生成 `Recipe` 行；
   * 在这之前系列下一条正式食谱都没有，命名接口若只读正式食谱，
   * 就会在草稿已经有 24 种原料的情况下仍然回「这个系列还没有配方」。
   * 这里把草稿读成与正式食谱同名同口径的事实（主料 + 配比 + 能量 + 营养）。
   *
   * 草稿里一条可起名的主料都没有（刚建的空白草稿）时返回 null，
   * 让调用方继续报「先设计再起名」——那时这句话才是准的。
   */
  async resolveDesignDraftNamingFacts(
    seriesId: string,
  ): Promise<DesignDraftNamingFacts | null> {
    const id = seriesId?.trim();
    if (!id) {
      return null;
    }

    const drafts = await this.prisma.designRecipe.findMany({
      // 归档草稿是退役版本，不能拿来起名
      where: { seriesId: id, status: { not: 'ARCHIVED' } },
      include: DESIGN_RECIPE_INCLUDE,
      orderBy: { updatedAt: 'desc' },
      take: 10,
    });
    if (drafts.length === 0) {
      return null;
    }

    /**
     * 与正式食谱同一套挑选规则：普通成年犬 → 已发布 → 最近更新。
     * 订单槽位通常只有一份草稿，这里是为了同时兜住「只有草稿的产品线」。
     */
    const canonical =
      drafts.find(
        (item) => item.seriesLifeStage === RecipeLifeStage.HIGH_ACTIVITY_ADULT,
      ) ??
      drafts.find((item) => Boolean(item.publishedRecipeId)) ??
      drafts[0];
    const draft = canonical as unknown as DesignRecipeWithItems;

    const eligibleFoodItems = draft.items
      .filter((item) => this.isItemIncludedInAssessment(item))
      .filter(
        (item) => this.resolveIngredientType(item) === IngredientType.FOOD,
      );
    const totalFoodWeight = eligibleFoodItems.reduce(
      (sum, item) => sum + Math.max(0, Number(item.weightG ?? 0)),
      0,
    );
    const foodItems = [...eligibleFoodItems]
      .sort(
        (left, right) =>
          Number(right.ratioPercent ?? right.weightG ?? 0) -
          Number(left.ratioPercent ?? left.weightG ?? 0),
      )
      .map((item) => {
        const weight = Math.max(0, Number(item.weightG ?? 0));
        const ratio =
          item.ratioPercent !== null && item.ratioPercent !== undefined
            ? item.ratioPercent
            : totalFoodWeight > 0
              ? Math.round((weight / totalFoodWeight) * 10000) / 100
              : null;
        return {
          name: this.resolveIngredientDisplayName(item),
          ratio,
          category: this.resolveDraftItemDisplayCategory(item),
        };
      })
      .filter((item) => Boolean(item.name));
    if (foodItems.length === 0) {
      return null;
    }

    let energyDensityKcalPerKg =
      typeof draft.energyDensityKcalPerKg === 'number'
        ? draft.energyDensityKcalPerKg
        : null;
    let moisturePercent: number | null = null;
    let fatPercentDm: number | null = null;
    let proteinPercentDm: number | null = null;
    try {
      const assessment = await this.assessLoadedDraft(draft);
      energyDensityKcalPerKg =
        assessment.energyDensityKcalPerKg ?? energyDensityKcalPerKg;
      moisturePercent = this.roundNullable(
        this.calculatePublishedMoisturePercent(assessment),
        2,
      );
      proteinPercentDm = this.roundNullable(
        assessment.macroMetrics.crudeProtein.dryMatterPercent,
        2,
      );
      fatPercentDm = this.roundNullable(
        assessment.macroMetrics.crudeFat.dryMatterPercent,
        2,
      );
    } catch (error) {
      // 营养算不出来不该拦住起名：名字的价值点主要来自原料与配比，
      // 营养只是给模型的补充事实。
      this.logger.warn(
        `草稿 ${draft.id} 起名时营养评估失败，按缺值处理：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const stageCodes = Array.isArray(draft.applicableLifeStages)
      ? draft.applicableLifeStages.filter(Boolean)
      : [];
    if (stageCodes.length === 0 && draft.seriesLifeStage) {
      stageCodes.push(draft.seriesLifeStage);
    }

    return {
      foodItems,
      energyDensityKcalPerKg,
      moisturePercent,
      fatPercentDm,
      proteinPercentDm,
      lifeStageLabels: stageCodes
        .map((stage) => RECIPE_LIFE_STAGE_LABELS[stage] || stage)
        .filter(Boolean),
    };
  }

  /**
   * 收集定制食谱起名时需要避重的名称：
   * 同订单全部非移除槽位（含编辑中草稿） + 该犬历史定制单食谱名。
   * 不混入商城产品线名称，避免干扰定制命名风格。
   */
  async resolveOrderAvoidDuplicateNames(seriesId: string): Promise<string[]> {
    const id = seriesId?.trim();
    if (!id) return [];

    const series = await this.prisma.recipeSeries.findUnique({
      where: { id },
      select: { orderId: true, customerDogId: true, referenceDogId: true },
    });
    if (!series) return [];

    const dogId = series.customerDogId || series.referenceDogId || null;
    const orConditions: Array<{ orderId?: string; dogId?: string }> = [];
    if (series.orderId) orConditions.push({ orderId: series.orderId });
    if (dogId) orConditions.push({ dogId });
    if (orConditions.length === 0) return [];

    const slots = await this.prisma.orderRecipeDesign.findMany({
      where: {
        OR: orConditions,
        seriesId: { not: id },
        status: { not: 'REMOVED' },
      },
      orderBy: { updatedAt: 'desc' },
      take: 40,
      select: {
        recipe: { select: { name: true } },
        designDraft: { select: { name: true } },
        series: { select: { name: true } },
      },
    });

    const names = slots
      .flatMap((slot) => [
        slot.recipe?.name,
        slot.designDraft?.name,
        slot.series?.name,
      ])
      .map((value) => String(value ?? '').trim())
      .filter(
        (value) =>
          Boolean(value) &&
          !/^未命名/.test(value) &&
          !/定制\s*[·・]/.test(value),
      );

    return Array.from(new Set(names));
  }

  /**
   * 计算「发布正式食谱 / 加入订单待提交」的统一门槛。
   *
   * 返回 readiness 和本次使用的评估结果：发布逻辑可以直接复用 assessment，
   * 避免重复计算；报告构建也用同一份评估（仅本次调用内复用，不跨请求缓存）。
   */
  async evaluateDraftLaunchReadiness(
    draft: DesignRecipeWithItems,
    options: { name?: string | null } = {},
  ): Promise<{
    readiness: DraftLaunchReadiness;
    assessment: DesignRecipeAssessmentResult | null;
  }> {
    let assessment: DesignRecipeAssessmentResult | null = null;
    let assessmentError: string | null = null;
    try {
      assessment = await this.assessLoadedDraft(draft, undefined, {
        mode: 'PUBLISH_REPORT',
      });
    } catch (error) {
      assessmentError = this.resolveLaunchReadinessErrorMessage(error);
      this.logger.warn(
        `草稿 ${draft.id} 评估失败，发布门槛按未评估处理：${assessmentError}`,
      );
    }

    /**
     * 报告能不能建出来是硬条件；构建失败只记成 blocker，
     * 绝不让 GET 预览接口 500。评估都失败时不再重复尝试报告。
     */
    let reportAvailable = false;
    let reportError: string | null = null;
    if (assessment) {
      try {
        await this.buildPublishedNutritionDetailedDataForDraft(
          draft,
          assessment,
        );
        reportAvailable = true;
      } catch (error) {
        reportError = this.resolveLaunchReadinessErrorMessage(error);
        this.logger.warn(
          `草稿 ${draft.id} 完整营养报告生成失败：${reportError}`,
        );
      }
    }

    const launchItems: Array<{
      id: string;
      ingredientId?: string | null;
      name: string;
      included: boolean;
      isSupplement: boolean;
      preparationRequired: boolean;
      preparationMethod?: string | null;
      supplementTargets?: unknown;
      costPerBaseUnit?: number | null;
    }> = [];
    // 补剂目标按「每 kg 食材」校验，与发布时同一基准
    const launchFoodWeightG = this.resolveSupplementTargetBasisWeightG(
      draft.items,
    );
    for (const item of draft.items) {
      const isSupplement =
        this.resolveIngredientType(item) === IngredientType.SUPPLEMENT;
      const preparationRequired =
        !isSupplement &&
        isPreparationRequiredFoodCategory(
          this.resolveDraftItemDisplayCategory(item),
        );
      let supplementTargets: unknown = item.supplementTargets;
      if (isSupplement && assessment && launchFoodWeightG > 0) {
        try {
          const definitions =
            this.requireSupplementTargetService().validateTargets(
              this.toAssessmentNutritionProfile(item),
              item.supplementTargets,
            );
          if (definitions.length > 0) {
            supplementTargets =
              this.requireSupplementTargetService().computeTargets(
                this.toAssessmentNutritionProfile(item),
                definitions,
                item.weightG,
                launchFoodWeightG,
              );
          }
        } catch (error) {
          this.logger.warn(
            `launch-readiness supplement target compute failed for ${item.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
          // 保留原值，让共享门槛按缺失/无效目标给出明确阻断。
        }
      }
      launchItems.push({
        id: item.id,
        ingredientId: item.ingredientId,
        name: this.resolveIngredientDisplayName(item),
        included: this.isItemIncludedInAssessment(item),
        isSupplement,
        preparationRequired,
        preparationMethod: item.preparationMethod,
        supplementTargets,
        // 0 成本食材会在产品线发布这一关被拦住（2026-11-07）
        costPerBaseUnit: isSupplement
          ? undefined
          : this.resolveItemCostPerBaseUnit(item),
      });
    }

    // 已保存报告只读取、不自动生成；revision 与当前 contentRevision 不一致即过期。
    const reportGenerated =
      draft.nutritionReportJson !== null &&
      draft.nutritionReportJson !== undefined;
    const reportStale =
      reportGenerated &&
      (draft.nutritionReportRevision ?? null) !== draft.contentRevision;

    const designMode = draft.series?.designMode ?? RecipeDesignMode.CATALOG;
    /**
     * 产品展示检查只对订单设计在阶段级生效（2026-10-22 两阶段发布）：
     *  · CATALOG 阶段草稿只写入系列仓库（Recipe.status=DRAFT），
     *    封面图 / 封面标题 / 卖点等资料在系列层级维护，整系列发布时统一检查；
     *  · ORDER 设计仍要在「加入待提交」前完成展示。
     */
    const requirePresentation = designMode === RecipeDesignMode.ORDER;

    const productionStepCount = this.readDraftProductionSteps(
      draft.productionStepsJson,
    ).length;
    const hasWrapupArtifact =
      productionStepCount > 0 ||
      Boolean(String(draft.coverImageUrl ?? '').trim()) ||
      Boolean(String(draft.designRationale ?? '').trim());
    const wrapupContentStale =
      designMode === RecipeDesignMode.ORDER &&
      hasWrapupArtifact &&
      draft.wrapupIngredientsRevision !== null &&
      draft.wrapupIngredientsRevision !== undefined &&
      Number(draft.ingredientsRevision ?? 0) >
        Number(draft.wrapupIngredientsRevision);

    const designRationaleForbiddenClaims =
      designMode === RecipeDesignMode.ORDER &&
      String(draft.designRationale ?? '').trim()
        ? await this.resolveDesignRationaleForbiddenClaims()
        : undefined;

    const readiness = buildDraftLaunchReadiness({
      draftId: draft.id,
      seriesId: draft.seriesId ?? null,
      designMode,
      requirePresentation,
      designRationaleForbiddenClaims,
      name: options.name ?? draft.series?.name ?? draft.name,
      dogName: (draft as any).customerDog?.name ?? null,
      wrapupContentStale,
      items: launchItems,
      productionStepCount,
      assessment: assessment
        ? this.toLaunchReadinessAssessmentSnapshot(assessment)
        : null,
      assessmentError,
      reportAvailable,
      reportGenerated,
      reportStale,
      reportError,
      presentation: {
        coverImageUrl: draft.coverImageUrl,
        coverTitle: draft.coverTitle,
        description: draft.description,
        sellingPoint: draft.sellingPoint,
        designRationale: draft.designRationale ?? null,
        applicableLifeStages: draft.applicableLifeStages,
        targetHealthTags: draft.targetHealthTags,
      },
      order: {
        orderId: draft.series?.orderId,
        orderQuantity: draft.series?.orderQuantity,
        customerDogId: draft.customerDogId,
      },
    });

    return { readiness, assessment };
  }

  /**
   * 强制门槛：有阻断项时抛 BadRequest（消息用「；」拼接所有 blockers）。
   * 返回本次评估结果，发布逻辑直接复用。
   */
  async assertDraftLaunchReady(
    draft: DesignRecipeWithItems,
    options: { name?: string | null } = {},
  ): Promise<DesignRecipeAssessmentResult> {
    const { readiness, assessment } = await this.evaluateDraftLaunchReadiness(
      draft,
      options,
    );
    this.assertLaunchReadinessReady(readiness);
    if (!assessment) {
      // ready=true 时不会出现；防御性兜底，避免调用方拿到 null 继续写库。
      throw new BadRequestException('配方评估未完成，无法继续');
    }
    return assessment;
  }

  private assertLaunchReadinessReady(readiness: DraftLaunchReadiness): void {
    if (readiness.ready) {
      return;
    }
    throw new BadRequestException(
      readiness.blockers.map((blocker) => blocker.message).join('；'),
    );
  }

  private toLaunchReadinessAssessmentSnapshot(
    assessment: DesignRecipeAssessmentResult,
  ): LaunchReadinessAssessmentSnapshot {
    return {
      totalWeightG: assessment.totalWeightG,
      energyDensityKcalPerKg: assessment.energyDensityKcalPerKg,
      dryMatterEnergyDensityKcalPerKg:
        assessment.dryMatterEnergyKcalPer100g !== null
          ? assessment.dryMatterEnergyKcalPer100g * 10
          : null,
      overallStatus: assessment.overallStatus,
      deficientCount: assessment.summary.deficient,
      excessCount: assessment.summary.excess,
      missingDataCount: assessment.summary.missingData,
      dataGaps: assessment.dataGaps.map((gap) => ({
        itemId: gap.itemId,
        itemName: gap.itemName,
        fieldPath: gap.fieldPath,
        fieldLabel: gap.fieldLabel,
      })),
    };
  }

  private resolveLaunchReadinessErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private buildPublishedNutritionReport(
    draft: DesignRecipeWithItems,
    assessment: DesignRecipeAssessmentResult,
  ) {
    return {
      ingredientRows: this.buildPublishedIngredientReportRows(
        draft,
        assessment,
      ),
      macroRows: this.buildPublishedMacroReportRows(assessment),
      energyDensityRows: this.buildPublishedEnergyDensityRows(assessment),
      nutrientSections: this.buildPublishedNutrientSections(assessment),
      clinicalAdjustments: buildPublishedClinicalAdjustments(assessment),
    };
  }

  private buildPublishedIngredientReportRows(
    draft: DesignRecipeWithItems,
    assessment: DesignRecipeAssessmentResult,
  ) {
    const draftItemById = new Map(
      draft.items.map((item) => [String(item.id), item]),
    );

    return assessment.items.map((assessedItem) => {
      const draftItem = draftItemById.get(String(assessedItem.id));
      const isSupplement =
        draftItem &&
        this.resolveIngredientType(draftItem) === IngredientType.SUPPLEMENT;

      return {
        ingredientName: this.formatPublishedIngredientReportName(
          draftItem,
          draftItem?.nutritionFood.displayNameZh?.trim() ||
            draftItem?.nutritionFood.name ||
            assessedItem.name ||
            '未命名原料',
          Boolean(isSupplement),
        ),
        // 2026-10-14 改版：食材只给重量占比、补剂只给浓度，不再混用同一列「用量」。
        // 原因：食材是克、补剂是粒/片，同一列里没法比较。
        // 小程序食谱详情页本来就是这个口径（见 miniapp formatSupplementTargets）。
        concentrationLabel: isSupplement
          ? this.formatPublishedSupplementConcentration(draftItem)
          : '-',
        weightPercentLabel: isSupplement
          ? '-'
          : this.formatPublishedReportPercent(assessedItem.ratioPercent),
      };
    });
  }

  /**
   * 补剂浓度文案：每kg食材添加{值}{单位}{名称}，多项用「、」连接。
   *
   * 与小程序 `formatSupplementTargets` 同一口径。
   * 优先读 supplementTargets（可多项）；老数据只有 nutrientTargetKey/Value 时退化为单项。
   */
  private formatPublishedSupplementConcentration(
    item: DesignRecipeItemWithFood | undefined,
  ): string {
    const raw = (item as { supplementTargets?: unknown } | undefined)
      ?.supplementTargets;
    if (Array.isArray(raw) && raw.length > 0) {
      const parts = raw
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return '';
          const target = entry as Record<string, unknown>;
          // 存量数据里字段名是 targetValue，早期类型定义写的是 targetValuePerKg，两者都认
          const value = this.readFiniteNumber(
            target.targetValue ?? target.targetValuePerKg,
          );
          const unit = String(target.unit ?? '').trim();
          const label = String(target.label ?? '').trim();
          if (value === null || !label) return '';
          return `每kg食材添加${value}${unit}${label}`;
        })
        .filter((text) => text.length > 0);
      if (parts.length > 0) return parts.join('、');
    }

    const key = String(
      (item as { nutrientTargetKey?: unknown } | undefined)
        ?.nutrientTargetKey ?? '',
    ).trim();
    const value = this.readFiniteNumber(
      (item as { nutrientTargetValue?: unknown } | undefined)
        ?.nutrientTargetValue,
    );
    if (key && value !== null) {
      return `每kg食材添加${value}${key}`;
    }
    return '-';
  }

  private readFiniteNumber(value: unknown): number | null {
    const num = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(num) ? num : null;
  }

  private formatPublishedIngredientReportName(
    item: DesignRecipeItemWithFood | undefined,
    baseName: string,
    isSupplement: boolean,
  ) {
    if (!isSupplement) return baseName;

    const detailLabel = this.resolvePublishedSupplementBrandSpecLabel(item);
    if (detailLabel && baseName.includes(detailLabel)) return baseName;
    return detailLabel ? `${baseName}（${detailLabel}）` : baseName;
  }

  private resolvePublishedSupplementBrandSpecLabel(
    item?: DesignRecipeItemWithFood,
  ) {
    const ingredient = item ? this.resolveItemIngredient(item) : null;
    const parts = [
      normalizeOptionalText(ingredient?.brand),
      normalizeOptionalText(ingredient?.productModel),
    ].filter((part): part is string => Boolean(part));
    return [...new Set(parts)].join(' · ');
  }

  private resolvePublishedSupplementUnit(item?: DesignRecipeItemWithFood) {
    if (!item) return 'g';

    const ingredient = this.resolveItemIngredient(item);
    return (
      normalizeOptionalText(ingredient?.unitDisplayLabel) ||
      readSupplementDisplayUnit(ingredient?.properties) ||
      normalizeOptionalText(ingredient?.purchaseUnit) ||
      'g'
    );
  }

  private buildPublishedMacroReportRows(
    assessment: DesignRecipeAssessmentResult,
  ) {
    const definitions = [
      { key: 'crudeProtein', name: '蛋白质', energyFactor: 3.5 },
      { key: 'crudeFat', name: '脂肪', energyFactor: 8.5 },
      { key: 'ash', name: '灰分', energyFactor: 0 },
      { key: 'moisture', name: '水分', energyFactor: 0 },
      { key: 'fiber', name: '膳食纤维', energyFactor: 0 },
      { key: 'carbohydrate', name: '碳水', energyFactor: 3.5 },
    ] as const;

    return definitions.map((definition) => {
      const metric = assessment.macroMetrics[definition.key];
      const total = metric?.total ?? null;
      const energyPercent =
        total !== null &&
        Number.isFinite(total) &&
        assessment.totalEnergyKcal !== null &&
        assessment.totalEnergyKcal > 0 &&
        definition.energyFactor > 0
          ? (total * definition.energyFactor * 100) / assessment.totalEnergyKcal
          : null;

      return {
        key: definition.key,
        name: definition.name,
        weightPercentLabel:
          total !== null &&
          Number.isFinite(total) &&
          assessment.totalWeightG > 0
            ? this.formatPublishedReportPercent(
                (total * 100) / assessment.totalWeightG,
              )
            : '-',
        dryMatterLabel: this.formatPublishedReportPercent(
          metric?.dryMatterPercent ?? null,
        ),
        energyPercentLabel: this.formatPublishedReportPercent(energyPercent),
      };
    });
  }

  private buildPublishedEnergyDensityRows(
    assessment: DesignRecipeAssessmentResult,
  ) {
    const dryMatterEnergyDensity =
      assessment.dryMatterEnergyKcalPer100g !== null
        ? assessment.dryMatterEnergyKcalPer100g * 10
        : assessment.totalEnergyKcal !== null &&
            assessment.dryMatterG !== null &&
            assessment.dryMatterG > 0
          ? (assessment.totalEnergyKcal / assessment.dryMatterG) * 1000
          : null;

    return [
      {
        label: '每公斤配方',
        value: this.formatPublishedEnergyDensity(
          assessment.energyDensityKcalPerKg,
          'kcal/kg',
        ),
      },
      {
        label: '每公斤干物质',
        value: this.formatPublishedEnergyDensity(
          dryMatterEnergyDensity,
          'kcal/kg DM',
        ),
      },
    ];
  }

  private buildPublishedNutrientSections(
    assessment: DesignRecipeAssessmentResult,
  ) {
    const definitions = [
      { key: 'minerals', title: '微量元素' },
      { key: 'vitamins', title: '维生素' },
      { key: 'aminoAcids', title: '氨基酸' },
      { key: 'fattyAcids', title: '脂肪酸' },
    ] as const;

    return definitions.reduce(
      (sections, definition) => {
        sections[definition.key] = {
          key: definition.key,
          title: definition.title,
          dryMatterHeader: '/100gDM',
          rows: assessment.groupedEntries
            .filter(
              (entry) =>
                this.resolvePublishedNutrientSectionKey(entry) ===
                definition.key,
            )
            .map((entry) => this.buildPublishedNutrientReportRow(entry)),
        };
        return sections;
      },
      {} as Record<
        (typeof definitions)[number]['key'],
        {
          key: string;
          title: string;
          dryMatterHeader: string;
          rows: Array<Record<string, unknown>>;
        }
      >,
    );
  }

  private resolvePublishedNutrientSectionKey(
    entry: AssessmentEntry,
  ): 'minerals' | 'vitamins' | 'aminoAcids' | 'fattyAcids' | null {
    if (entry.category === 'MINERAL' || entry.category === 'RATIO') {
      return 'minerals';
    }
    if (entry.category === 'VITAMIN') return 'vitamins';
    if (entry.category === 'AMINO_ACID') return 'aminoAcids';
    if (entry.category === 'FATTY_ACID') return 'fattyAcids';

    const signature =
      `${entry.nutrientKey ?? ''} ${entry.label ?? ''}`.toLowerCase();
    if (
      /epa|dha|omega|linoleic|linolenic|arachidonic|脂肪酸|亚油酸|花生四烯酸/.test(
        signature,
      )
    ) {
      return 'fattyAcids';
    }
    if (
      /arginine|histidine|isoleucine|leucine|lysine|methionine|cystine|phenylalanine|tyrosine|threonine|tryptophan|valine|氨酸|赖氨酸|精氨酸|组氨酸|蛋氨酸|胱氨酸|苯丙氨酸|酪氨酸/.test(
        signature,
      )
    ) {
      return 'aminoAcids';
    }
    if (
      /calcium|phosphorus|potassium|sodium|chloride|magnesium|zinc|copper|manganese|selenium|iodine|iron|钙|磷|钾|钠|氯|镁|锌|铜|锰|硒|碘|铁/.test(
        signature,
      )
    ) {
      return 'minerals';
    }
    if (/vitamin|维生素/.test(signature)) return 'vitamins';

    return null;
  }

  private buildPublishedNutrientReportRow(
    entry: AssessmentEntry & { details?: AssessmentEntry[] },
  ) {
    const ratio = this.isAssessmentRatioEntry(entry);
    const dryMatterEntry =
      entry.details?.find(
        (detail) => detail.expressionBasis === 'PER_100G_DRY_MATTER',
      ) ?? (entry.expressionBasis === 'PER_100G_DRY_MATTER' ? entry : null);

    return {
      key: entry.nutrientKey,
      name: entry.label,
      unit: ratio ? '比例' : entry.unit,
      minLabel: this.formatPublishedNutrientValue(entry.minValue, ratio),
      maxLabel: this.formatPublishedNutrientValue(entry.maxValue, ratio),
      currentLabel: this.formatPublishedNutrientValue(
        entry.currentValue,
        ratio,
      ),
      dryMatterLabel: ratio
        ? ''
        : this.formatPublishedReportNumber(
            dryMatterEntry?.currentValue ?? null,
          ),
      status: entry.status,
      ...(entry.overriddenByPlan && entry.overrideSource !== 'WORKING_TARGET'
        ? {
            overriddenByPlan: true,
            baseMinLabel: this.formatPublishedNutrientValue(
              entry.baseMinValue ?? null,
              ratio,
            ),
            baseMaxLabel: this.formatPublishedNutrientValue(
              entry.baseMaxValue ?? null,
              ratio,
            ),
            planSource: entry.planSource ?? null,
            planBasis: entry.planBasis ?? null,
          }
        : {}),
    };
  }

  private formatPublishedReportAmount(value: number | null, unit: string) {
    if (value === null || !Number.isFinite(value)) return '-';
    return `${this.formatPublishedReportNumber(value)}${unit}`;
  }

  private formatPublishedEnergyDensity(value: number | null, unit: string) {
    if (value === null || !Number.isFinite(value)) return '-';
    return `${Math.round(value)} ${unit}`;
  }

  private formatPublishedReportPercent(value: number | null) {
    if (value === null || !Number.isFinite(value)) return '-';
    return `${this.formatPublishedReportNumber(value)}%`;
  }

  private formatPublishedNutrientValue(value: number | null, ratio: boolean) {
    if (value === null || !Number.isFinite(value)) return '-';
    const formatted = this.formatPublishedReportNumber(value);
    return ratio ? `${formatted}:1` : formatted;
  }

  private formatPublishedReportNumber(value: number | null) {
    if (value === null) return '-';
    if (!Number.isFinite(value)) return '-';
    const rounded = Math.round(value * 100) / 100;
    return Number.isInteger(rounded)
      ? String(rounded)
      : String(rounded).replace(/0+$/, '').replace(/\.$/, '');
  }

  private calculatePublishedCalciumPhosphorusRatio(
    assessment: DesignRecipeAssessmentResult,
  ) {
    const explicitRatio = this.findAssessmentCurrentValue(
      assessment,
      'ca_p_ratio',
    );
    const fallbackRatio =
      this.calculateRatioFromAssessmentNutrientTotals(
        assessment,
        'calcium',
        'phosphorus',
      ) ??
      this.calculateRatioFromAssessmentCurrentValues(
        assessment,
        'calcium',
        'phosphorus',
      );

    if (
      fallbackRatio !== null &&
      Number.isFinite(fallbackRatio) &&
      (explicitRatio === null || explicitRatio <= 0)
    ) {
      return fallbackRatio;
    }

    return explicitRatio;
  }

  private calculateRatioFromAssessmentNutrientTotals(
    assessment: DesignRecipeAssessmentResult,
    numeratorKey: string,
    denominatorKey: string,
  ) {
    const numerator = assessment.nutrients[numeratorKey]?.total ?? null;
    const denominator = assessment.nutrients[denominatorKey]?.total ?? null;

    return this.dividePositiveRatio(numerator, denominator);
  }

  private calculateRatioFromAssessmentCurrentValues(
    assessment: DesignRecipeAssessmentResult,
    numeratorKey: string,
    denominatorKey: string,
  ) {
    return this.dividePositiveRatio(
      this.findAssessmentCurrentValue(assessment, numeratorKey),
      this.findAssessmentCurrentValue(assessment, denominatorKey),
    );
  }

  private dividePositiveRatio(
    numerator: number | null,
    denominator: number | null,
  ) {
    if (
      numerator === null ||
      denominator === null ||
      !Number.isFinite(numerator) ||
      !Number.isFinite(denominator) ||
      denominator <= 0
    ) {
      return null;
    }

    return numerator / denominator;
  }

  private calculatePublishedMoisturePercent(
    assessment: DesignRecipeAssessmentResult,
  ) {
    const moistureTotal = assessment.macroMetrics.moisture.total;
    if (
      moistureTotal !== null &&
      Number.isFinite(moistureTotal) &&
      assessment.totalWeightG > 0
    ) {
      return (moistureTotal / assessment.totalWeightG) * 100;
    }

    if (
      assessment.dryMatterG !== null &&
      Number.isFinite(assessment.dryMatterG) &&
      assessment.totalWeightG > 0
    ) {
      return (
        ((assessment.totalWeightG - assessment.dryMatterG) /
          assessment.totalWeightG) *
        100
      );
    }

    return null;
  }

  private findAssessmentCurrentValue(
    assessment: DesignRecipeAssessmentResult,
    nutrientKey: string,
  ) {
    return (
      assessment.groupedEntries.find(
        (entry) => entry.nutrientKey === nutrientKey,
      )?.currentValue ??
      assessment.entries.find((entry) => entry.nutrientKey === nutrientKey)
        ?.currentValue ??
      null
    );
  }

  private roundNullable(value: number | null, precision: number) {
    if (value === null || !Number.isFinite(value)) {
      return null;
    }

    const scale = 10 ** precision;
    return Math.round(value * scale) / scale;
  }

  private async loadDraft(id: string): Promise<DesignRecipeWithItems> {
    const draft = await this.prisma.designRecipe.findUnique({
      where: { id },
      include: DESIGN_RECIPE_INCLUDE,
    });

    if (!draft) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }

    return draft as DesignRecipeWithItems;
  }

  /**
   * 谁可以编辑一条草稿：
   * - 草稿作者本人；
   * - 内部员工（STAFF / ADMIN）可以编辑其他内部员工创建的草稿。
   *
   * 为什么内部员工之间要互相可编辑：同一系列的「阶段草稿」在团队里是共享的——
   * createSeriesStageDraft 会直接复用该阶段已存在的草稿（不区分作者），
   * getDraft 也允许内部员工查看任意内部草稿。如果写入仍然只认作者，
   * 后进入编辑器的同事就会「能打开、一保存就报 not found」，把保存队列卡死。
   * 读取权限与写入权限必须一致。
   *
   * 顾客仍然只能编辑自己的草稿，且不能碰内部员工的草稿。
   */
  private async canContextEditDraft(
    draft: { createdBy?: string | null },
    context: RecipeDesignerAccessContext,
  ): Promise<boolean> {
    if (draft.createdBy === context.userId) {
      return true;
    }

    if (!isInternalRecipeDesignerRole(context)) {
      return false;
    }

    return this.isInternalRecipeDesignerCreatorId(draft.createdBy);
  }

  private async assertDraftEditableByUser(
    id: string,
    context: RecipeDesignerAccessContext,
  ) {
    const draft = await this.prisma.designRecipe.findUnique({
      where: { id },
      select: {
        id: true,
        createdBy: true,
        status: true,
        publishedRecipeId: true,
        publishedAt: true,
        seriesId: true,
        seriesLifeStage: true,
        // 补剂目标浓度缓存需要知道当前配方总重量（未知时留空）
        totalWeightG: true,
      },
    });

    if (!draft) {
      throw new NotFoundException(`Design recipe ${id} not found`);
    }
    await this.assertEditableDraft(draft, id, context);
    return draft;
  }

  private async assertItemEditableByUser(
    itemId: string,
    context: RecipeDesignerAccessContext,
  ) {
    const item = await this.prisma.designRecipeItem.findUnique({
      where: { id: itemId },
      select: {
        id: true,
        // 替换原料需要在同一次查询里带回旧值（保留排序/是否评估/预处理）
        weightG: true,
        sortOrder: true,
        includeInAssessment: true,
        nutritionFoodId: true,
        ingredientId: true,
        preparationMethod: true,
        designRecipe: {
          select: {
            id: true,
            createdBy: true,
            status: true,
            publishedRecipeId: true,
            publishedAt: true,
            totalWeightG: true,
          },
        },
      },
    });

    if (!item?.designRecipe) {
      throw new NotFoundException(`Design recipe item ${itemId} not found`);
    }

    await this.assertEditableDraft(item.designRecipe, item.designRecipe.id, {
      ...context,
      notFoundMessage: `Design recipe item ${itemId} not found`,
    });

    return {
      ...item.designRecipe,
      weightG: item.weightG,
      sortOrder: item.sortOrder,
      includeInAssessment: item.includeInAssessment,
      nutritionFoodId: item.nutritionFoodId,
      ingredientId: item.ingredientId,
      preparationMethod: item.preparationMethod,
    };
  }

  private async assertEditableDraft(
    draft: EditableDesignRecipeRecord | null,
    id: string,
    context: RecipeDesignerAccessContext & { notFoundMessage?: string },
  ) {
    const notFoundMessage =
      context.notFoundMessage ?? `Design recipe ${id} not found`;

    if (!draft || !(await this.canContextEditDraft(draft, context))) {
      throw new NotFoundException(notFoundMessage);
    }

    if (this.isPublishedDraft(draft)) {
      throw new BadRequestException('已发布草稿不能编辑');
    }
  }

  private isPublishedDraft(draft: {
    status?: string;
    publishedRecipeId?: string | null;
    publishedAt?: Date | null;
  }) {
    return (
      draft.status === DesignRecipeStatus.PUBLISHED ||
      Boolean(draft.publishedRecipeId || draft.publishedAt)
    );
  }

  private async assessLoadedDraft(
    draft: DesignRecipeWithItems,
    targets?: FediafAssessmentTarget[],
    options?: { mode?: 'DESIGN' | 'PUBLISH_REPORT' },
  ): Promise<DesignRecipeAssessmentResult> {
    const resolvedTargets =
      targets ??
      (await this.resolveEffectiveTargetsForDraft(
        draft.id,
        await this.targetProvider.getTargets(draft.fediafDogScenario),
        options,
      ));

    return assessRecipeDraft({
      scenario: draft.fediafDogScenario,
      targets: resolvedTargets,
      items: this.buildAssessmentItems(draft),
    });
  }

  private buildAssessmentItems(
    draft: DesignRecipeWithItems,
    omittedItemId?: string,
  ) {
    return draft.items
      .filter((item) => this.isItemIncludedInAssessment(item))
      .filter((item) => item.id !== omittedItemId)
      .map((item) => ({
        id: item.id,
        name: this.resolveIngredientDisplayName(item),
        ingredientType: this.resolveIngredientType(item),
        weightG: item.weightG,
        nutritionProfile: this.toAssessmentNutritionProfile(item),
      }));
  }

  private isItemIncludedInAssessment(item: DesignRecipeItemWithFood) {
    return item.includeInAssessment !== false;
  }

  private toAssessmentNutritionProfile(
    item: DesignRecipeItemWithFood,
  ): NutritionProfile | null {
    const profile = this.toNutritionProfile(item.nutritionFood.nutritionData);

    return this.withSupplementServingUnit(profile, item);
  }

  private withSupplementServingUnit(
    profile: NutritionProfile | null,
    item: DesignRecipeItemWithFood,
  ): NutritionProfile | null {
    if (
      !profile ||
      this.resolveIngredientType(item) !== IngredientType.SUPPLEMENT
    ) {
      return profile;
    }

    return this.ensureServingUnitOnProfile(
      profile,
      this.resolveSupplementServingUnitLabel(item),
    );
  }

  private ensureServingUnitOnProfile(
    profile: NutritionProfile | null,
    unitLabel: string | null | undefined,
  ): NutritionProfile | null {
    if (!profile) return profile;
    const meta = (profile as any).meta ?? {};
    if (
      meta.rawBasisType !== 'PER_SERVING' ||
      meta.servingUnitLabel ||
      meta.amountUnitLabel ||
      meta.usageUnit
    ) {
      return profile;
    }
    const clean = String(unitLabel ?? '').trim();
    if (!clean) {
      return profile;
    }
    return {
      ...profile,
      meta: {
        ...meta,
        amountUnitLabel: clean,
        servingUnitLabel: clean,
        usageUnit: clean,
      },
    };
  }

  private toNutritionProfile(nutritionData: unknown): NutritionProfile | null {
    if (!nutritionData || typeof nutritionData !== 'object') {
      return null;
    }

    if (this.isGroupedNutritionProfile(nutritionData)) {
      return normalizeNutritionProfile(nutritionData as NutritionProfile);
    }

    return nutritionDataToNutritionProfile(
      nutritionData as Record<string, unknown>,
    );
  }

  private isGroupedNutritionProfile(value: object): boolean {
    return (
      'meta' in value ||
      'macros' in value ||
      'minerals' in value ||
      'vitamins' in value ||
      'fattyAcids' in value ||
      'aminoAcids' in value ||
      'items' in value
    );
  }

  private buildAssessmentUpdateData(
    result: DesignRecipeAssessmentResult,
    allergenWarnings: DraftAllergenWarning[] = [],
  ) {
    const missingDataReport = result.groupedEntries
      .filter((entry) => entry.status === 'MISSING_DATA')
      .map((entry) => ({
        nutrientKey: entry.nutrientKey,
        label: entry.label,
        fieldStatus: entry.status,
      }));
    const hasAssessmentItems = result.items.length > 0;
    const isCompliant = result.overallStatus === 'COMPLIANT';

    return {
      totalWeightG: result.totalWeightG,
      energyDensityKcalPerKg: result.energyDensityKcalPerKg,
      calculatedNutrition: this.toJsonValue(result.nutrients),
      complianceStatus: this.toJsonValue(result.groupedEntries),
      assessmentSummary: this.toJsonValue({
        overallStatus: result.overallStatus,
        summary: result.summary,
        rawSummary: result.rawSummary,
        rawEntryCount: result.entries.length,
        // 过敏提示随评估一起落库：Agent 的 get_draft.lastAssessment / check_ready
        // 都从这里读，不需要每次重新跑词表匹配。
        allergenWarnings,
      }),
      missingDataReport: this.toJsonValue(missingDataReport),
      isCompliant,
      status: !hasAssessmentItems
        ? DesignRecipeStatus.DRAFT
        : isCompliant
          ? DesignRecipeStatus.COMPLIANT
          : DesignRecipeStatus.NEEDS_REVIEW,
      reviewStatus:
        !hasAssessmentItems || isCompliant
          ? DesignRecipeReviewStatus.NONE
          : DesignRecipeReviewStatus.REQUIRED,
    };
  }

  private toClientAssessmentResult(
    result: DesignRecipeAssessmentResult,
    removableSupplementWarnings: RemovableSupplementWarning[] = [],
    allergenWarnings: DraftAllergenWarning[] = [],
  ): ClientDesignRecipeAssessmentResult {
    const clientResult: Partial<DesignRecipeAssessmentResult> = { ...result };
    delete clientResult.entries;
    /**
     * 列表只需要每个营养素一行；contributors（每项最多 20 个原料）
     * 和 details（每种口径的完整副本）会让一次响应膨胀到数百 KB。
     * 点击某一行时再通过 assessContributors 单独取。
     */
    clientResult.groupedEntries = result.groupedEntries.map(
      ({ contributors: _contributors, details: _details, ...entry }) => entry,
    ) as DesignRecipeAssessmentResult['groupedEntries'];
    return {
      ...clientResult,
      removableSupplementWarnings,
      allergenWarnings,
    } as ClientDesignRecipeAssessmentResult;
  }

  private resolveIngredientId(item: DesignRecipeItemWithFood): string {
    if (item.ingredientId) {
      return item.ingredientId;
    }

    const mappings = item.nutritionFood.mappings ?? [];
    const mapping =
      mappings.find((candidate) => candidate.isPrimary) ?? mappings[0];

    if (!mapping?.ingredientId) {
      throw new BadRequestException(
        `营养原料 ${item.nutritionFood.name} 未映射采购原料，无法发布正式食谱`,
      );
    }

    return mapping.ingredientId;
  }

  private async resolveDesignItemIngredientId(dto: {
    ingredientId?: string;
    nutritionFoodId: string;
  }) {
    if (!dto.ingredientId) {
      // Agent/外部调用可能只给营养档案 ID；若该档案只对应一个标准原料，
      // 自动反查，避免补剂被当成食材、也避免再要求模型多传一个参数。
      const mappings = await this.prisma.nutritionFoodMapping.findMany({
        where: { nutritionFoodId: dto.nutritionFoodId },
        select: { ingredientId: true },
        take: 2,
      });
      if (mappings.length === 1) {
        return mappings[0].ingredientId;
      }
      if (mappings.length > 1) {
        throw new BadRequestException(
          '这个营养档案对应多个标准原料，请在 ingredientId 中指定',
        );
      }
      return null;
    }

    const mapping = await this.prisma.nutritionFoodMapping.findFirst({
      where: {
        ingredientId: dto.ingredientId,
        nutritionFoodId: dto.nutritionFoodId,
      },
      select: { id: true },
    });

    if (!mapping) {
      throw new BadRequestException('所选标准原料和营养档案未建立映射');
    }

    return dto.ingredientId;
  }

  private async isIngredientIdSupplement(ingredientId: string | null) {
    if (!ingredientId) {
      return false;
    }

    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: ingredientId },
      select: { id: true, type: true },
      take: 1,
    });

    return (
      Array.isArray(ingredients) &&
      ingredients[0]?.type === IngredientType.SUPPLEMENT
    );
  }

  private async resolveDesignItemPreparationMethod(
    explicitPreparationMethod: string | null | undefined,
    ingredientId: string | null,
    nutritionFoodId: string | null | undefined,
  ) {
    // 补剂不维护这个字段；显式传入也忽略，避免后续又被历史带出。
    if (ingredientId && (await this.isIngredientIdSupplement(ingredientId))) {
      return null;
    }

    // null / 空字符串是人工明确清空：不要再用档案历史自动填回来。
    if (
      explicitPreparationMethod === null ||
      (typeof explicitPreparationMethod === 'string' &&
        !explicitPreparationMethod.trim())
    ) {
      return null;
    }

    const normalizedExplicit = this.normalizePreparationMethod(
      explicitPreparationMethod,
    );
    if (normalizedExplicit) {
      // 人工显式填写的内容不做改写，并记为该原料+档案的最近写法。
      try {
        await (
          this.ingredientPreparationHistoryService as any
        )?.rememberProfileText?.(
          ingredientId ?? '',
          nutritionFoodId ?? '',
          normalizedExplicit,
          'MANUAL',
        );
      } catch (error) {
        this.logger.warn(
          `预处理历史写回失败（不阻断保存）：${(error as Error)?.message ?? String(error)}`,
        );
      }
      return normalizedExplicit;
    }

    if (!ingredientId || !nutritionFoodId) {
      return null;
    }

    // 只按“原料 + 营养档案”取最近写法；没有记录就留空，不拿原料级历史或别的档案兜底。
    const fallback = await (
      this.ingredientPreparationHistoryService as any
    )?.getLatestTextForProfile?.(ingredientId, nutritionFoodId);
    return this.normalizePreparationMethod(fallback);
  }

  private normalizePreparationMethod(value: string | null | undefined) {
    const normalized = normalizePreparationMethodHistoryText(value);
    if (!normalized) return null;
    if (!isPreparationMethodWithinContentLimit(normalized)) {
      throw new BadRequestException(
        `部位 / 状态 / 预处理最多 ${PREPARATION_METHOD_MAX_CONTENT_LENGTH} 个字（不含符号）`,
      );
    }
    return normalized;
  }

  /** 制作步骤读取（GET / 私有快照展示）：坏条目丢弃，避免脏数据锁死编辑器。 */
  private readDraftProductionSteps(value: unknown): ProductionStep[] {
    return readProductionSteps(value);
  }

  /** 制作步骤写入（PATCH / 发布 / 私密快照）：任何一条不合法都 400。 */
  private validateDraftProductionSteps(
    value: unknown,
    options: { allowEmpty?: boolean } = {},
  ): ProductionStep[] {
    if (options.allowEmpty && (value === null || value === undefined)) {
      return [];
    }
    const result = validateProductionSteps(value);
    if (!result.ok) {
      throw new BadRequestException(result.error);
    }
    return result.steps;
  }

  private buildProductionStepsSnapshotData(value: unknown): {
    productionStepsJson: Prisma.InputJsonValue | typeof Prisma.DbNull;
    productionSteps: string | null;
  } {
    const steps = this.validateDraftProductionSteps(value, {
      allowEmpty: true,
    });
    return {
      productionStepsJson:
        steps.length > 0 ? this.toJsonValue(steps) : Prisma.DbNull,
      productionSteps:
        steps.length > 0 ? formatProductionStepsText(steps) : null,
    };
  }

  private async loadPreparationMethodNameMap(
    values: Array<string | null | undefined>,
  ) {
    const ids = extractLegacyPreparationMethodIds(values);
    if (ids.length === 0) {
      return new Map<string, string>();
    }

    const methods = await this.prisma.preparationMethod.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });

    return new Map(methods.map((method) => [method.id, method.name] as const));
  }

  /**
   * 为草稿明细补充展示用字段（不改变原始存储值，小程序兼容）：
   * - items[].preparationMethodLabel：文字名（UUID 解析为名称，旧文本原样保留）
   *
   * 2026-10-26 Phase 3：不再返回 preparationMethodOptions。
   * 旧字典 ID 已回填，编辑器改由历史文案做建议。
   */
  private async withPreparationMethodLabels<T extends DesignRecipeWithItems>(
    draft: T,
  ): Promise<T> {
    const methodMap = await this.loadPreparationMethodNameMap(
      (draft.items ?? []).map((item) => item.preparationMethod),
    );
    return {
      ...draft,
      items: (draft.items ?? []).map((item) => ({
        ...item,
        preparationMethodLabel:
          resolvePreparationMethodText(item.preparationMethod, methodMap) ??
          null,
      })),
    } as T;
  }

  /** 读取原料级生/熟营养档案历史选择映射（ingredientId -> nutritionFoodId）。 */
  async getIngredientProfileHistoryMap(
    ingredientIds: readonly string[],
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const ids = [
      ...new Set(
        ingredientIds.map((id) => String(id ?? '').trim()).filter(Boolean),
      ),
    ];
    if (
      ids.length === 0 ||
      typeof this.prisma.ingredientNutritionProfileHistory?.findMany !==
        'function'
    ) {
      return result;
    }
    try {
      const rows =
        await this.prisma.ingredientNutritionProfileHistory.findMany({
          where: { ingredientId: { in: ids } },
          select: { ingredientId: true, nutritionFoodId: true },
        });
      for (const row of rows) {
        if (row?.ingredientId && row?.nutritionFoodId) {
          result.set(row.ingredientId, row.nutritionFoodId);
        }
      }
    } catch (error) {
      this.logger.warn(
        `读取原料营养档案历史失败（跳过）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return result;
  }

  /** 记录或更新某采购原料最近一次被确认使用的营养档案（生/熟状态记忆）。 */
  async upsertIngredientProfileHistory(
    ingredientId: string,
    nutritionFoodId: string,
    updatedBy?: string | null,
  ): Promise<void> {
    const ingId = String(ingredientId ?? '').trim();
    const foodId = String(nutritionFoodId ?? '').trim();
    if (
      !ingId ||
      !foodId ||
      typeof this.prisma.ingredientNutritionProfileHistory?.upsert !==
        'function'
    ) {
      return;
    }
    try {
      await this.prisma.ingredientNutritionProfileHistory.upsert({
        where: { ingredientId: ingId },
        create: {
          ingredientId: ingId,
          nutritionFoodId: foodId,
          updatedBy: updatedBy ?? null,
        },
        update: {
          nutritionFoodId: foodId,
          updatedBy: updatedBy ?? null,
        },
      });
    } catch (error) {
      this.logger.warn(
        `写入原料营养档案历史失败（不阻断主流程）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 为草稿明细补充同类生/熟备用营养档案列表（profiles）与档案来源标记（profileMemorySource）。 */
  private async withItemProfilesAndMemory<T extends DesignRecipeWithItems>(
    draft: T,
  ): Promise<T> {
    const items = draft.items ?? [];
    if (
      items.length === 0 ||
      typeof this.prisma.nutritionFoodMapping?.findMany !== 'function'
    ) {
      return draft;
    }
    const ingredientIds = [
      ...new Set(
        items
          .map((item) => item.ingredientId?.trim())
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (ingredientIds.length === 0) {
      return draft;
    }
    const [mappings, historyMap] = await Promise.all([
      this.prisma.nutritionFoodMapping.findMany({
        where: { ingredientId: { in: ingredientIds } },
        orderBy: [{ isPrimary: 'desc' }],
        select: {
          ingredientId: true,
          nutritionFoodId: true,
          isPrimary: true,
          nutritionFood: {
            select: {
              id: true,
              name: true,
              displayNameZh: true,
              preparationState: true,
              preparationStateLabel: true,
              dataSource: true,
            },
          },
        },
      }),
      this.getIngredientProfileHistoryMap(ingredientIds),
    ]);
    const profilesByIngredient = new Map<
      string,
      Array<{
        id: string;
        nutritionFoodId: string;
        name: string;
        preparationState: string | null;
        preparationStateLabel: string | null;
        dataSource: string | null;
        isPrimary: boolean;
      }>
    >();
    for (const m of Array.isArray(mappings) ? mappings : []) {
      if (!m?.ingredientId || !m?.nutritionFood) continue;
      const list = profilesByIngredient.get(m.ingredientId) ?? [];
      list.push({
        id: m.nutritionFood.id,
        nutritionFoodId: m.nutritionFoodId,
        name: m.nutritionFood.displayNameZh || m.nutritionFood.name,
        preparationState: m.nutritionFood.preparationState
          ? String(m.nutritionFood.preparationState)
          : null,
        preparationStateLabel: m.nutritionFood.preparationStateLabel ?? null,
        dataSource: m.nutritionFood.dataSource
          ? String(m.nutritionFood.dataSource)
          : null,
        isPrimary: Boolean(m.isPrimary),
      });
      profilesByIngredient.set(m.ingredientId, list);
    }
    return {
      ...draft,
      items: items.map((item) => {
        const ingId = item.ingredientId?.trim();
        const profiles = ingId ? (profilesByIngredient.get(ingId) ?? []) : [];
        const rememberedId = ingId ? historyMap.get(ingId) : undefined;
        return {
          ...item,
          ...(profiles.length > 0 ? { profiles } : {}),
          profileMemorySource:
            rememberedId && rememberedId === item.nutritionFoodId
              ? 'HISTORY'
              : 'DEFAULT_NEW',
        };
      }),
    } as T;
  }

  /**
   * 一条草稿明细的分类：与 Agent / 目录对比共用 `classifyFoodCategory` 口径。
   * 营养档案缺失或脏数据时归 `UNCLASSIFIED`，只影响展示顺序。
   */
  private resolveDraftItemDisplayCategory(
    item: DesignRecipeItemWithFood,
  ): FoodCategory {
    if (!item.nutritionFood) {
      return 'UNCLASSIFIED';
    }
    const ingredient = this.resolveItemIngredient(item);
    const name =
      ingredient?.name ??
      item.nutritionFood.displayNameZh ??
      item.nutritionFood.name ??
      '';
    return classifyFoodCategory({
      name,
      cfctClass: readCfctClass(ingredient?.properties),
      nutritionCategory: item.nutritionFood.category ?? null,
      ingredientType:
        ingredient?.type === IngredientType.SUPPLEMENT ? 'SUPPLEMENT' : 'FOOD',
    });
  }

  /**
   * 读接口按固定分类顺序展示明细；只改返回顺序，不改库里的 `sortOrder`。
   * 同一分类内保留原 `sortOrder` 升序，作为稳定 tie-break。
   */
  private withItemDisplayOrder<T extends DesignRecipeWithItems>(draft: T): T {
    const ordered = sortRecipeItemsByDisplayOrder(
      (draft.items ?? []).map((item) => ({
        category: this.resolveDraftItemDisplayCategory(item),
        sortOrder: item.sortOrder ?? 0,
        item,
      })),
    );
    return { ...draft, items: ordered.map((entry) => entry.item) } as T;
  }

  private resolveIngredientDisplayName(item: DesignRecipeItemWithFood) {
    if (item.ingredient?.name) {
      return item.ingredient.name;
    }

    const mappings = item.nutritionFood.mappings ?? [];
    const mapping =
      mappings.find(
        (candidate) => candidate.ingredientId === item.ingredientId,
      ) ??
      mappings.find((candidate) => candidate.isPrimary) ??
      mappings[0];

    return mapping?.ingredient?.name ?? item.nutritionFood.name;
  }

  /** 这道菜这行食材「每基准单位成本」；原料没加载出来时返回 null（跳过成本判断）。 */
  /**
   * 整系列发布前的成本闸（2026-11-07 成本口径归位）。
   *
   * 与阶段发布的判断同源：只查 FOOD，只要求「每基准单位成本 > 0」。
   * 命名里带上原料名，运营才知道去补哪一条。
   */
  private async assertSeriesReleaseTargetsHaveCost(
    recipeIds: string[],
  ): Promise<void> {
    if (recipeIds.length === 0) {
      return;
    }

    const items = await this.prisma.recipeItem.findMany({
      where: { recipeId: { in: recipeIds } },
      select: {
        recipeId: true,
        ingredient: {
          select: {
            name: true,
            type: true,
            currentPricePerPurchaseUnit: true,
            purchaseToBaseRatio: true,
          },
        },
      },
    });

    const missing = new Set<string>();
    for (const item of items) {
      const ingredient = item.ingredient;
      if (!ingredient || ingredient.type !== IngredientType.FOOD) {
        continue;
      }
      const price = Number(ingredient.currentPricePerPurchaseUnit);
      const ratio = Number(ingredient.purchaseToBaseRatio);
      if (!(price > 0) || !(ratio > 0)) {
        missing.add(ingredient.name);
      }
    }

    if (missing.size === 0) {
      return;
    }

    const names = Array.from(missing).slice(0, 3);
    throw new BadRequestException(
      `这些食材还没有成本，不能发布：${names.join('、')}` +
        (missing.size > 3 ? ` 等 ${missing.size} 种` : '') +
        '。请先去原料库给它们补一条采购商品',
    );
  }

  private resolveItemCostPerBaseUnit(item: any): number | null {
    // 草稿里的 `item.ingredient` 是 Prisma 行（POJO），没有 getUnitCost()；
    // 早先按方法调用写，结果永远拿到 null，门槛静默跳过 —— 见 2026-11-07 复核。
    const price = Number(item?.ingredient?.currentPricePerPurchaseUnit);
    const ratio = Number(item?.ingredient?.purchaseToBaseRatio);
    if (!Number.isFinite(price) || !Number.isFinite(ratio) || ratio <= 0) {
      return null;
    }
    return Math.round((price / ratio) * 1e6) / 1e6;
  }

  private resolveIngredientType(item: DesignRecipeItemWithFood) {
    if (item.ingredient?.type) {
      return item.ingredient.type;
    }

    const mappings = item.nutritionFood.mappings ?? [];
    const mapping =
      mappings.find(
        (candidate) => candidate.ingredientId === item.ingredientId,
      ) ??
      mappings.find((candidate) => candidate.isPrimary) ??
      mappings[0];

    return mapping?.ingredient?.type ?? null;
  }

  private resolveSupplementServingUnitLabel(item: DesignRecipeItemWithFood) {
    const ingredient = this.resolveItemIngredient(item);

    return (
      normalizeOptionalText(ingredient?.unitDisplayLabel) ??
      readSupplementDisplayUnit(ingredient?.properties) ??
      normalizeOptionalText(ingredient?.purchaseUnit)
    );
  }

  private resolveItemIngredient(
    item: DesignRecipeItemWithFood,
  ): DesignRecipeItemIngredient | null {
    if (item.ingredient) {
      return item.ingredient;
    }

    const mappings = item.nutritionFood.mappings ?? [];
    const mapping =
      mappings.find(
        (candidate) => candidate.ingredientId === item.ingredientId,
      ) ??
      mappings.find((candidate) => candidate.isPrimary) ??
      mappings[0];

    return mapping?.ingredient ?? null;
  }

  private toIngredientOption(
    ingredient: IngredientOptionRecord,
    nutrientTarget?: IngredientNutrientSearchTarget | null,
  ) {
    const nutritionProfiles = ingredient.nutritionFoodMappings
      .map((mapping) => {
        const nutrientMatch = nutrientTarget
          ? this.calculateIngredientNutrientMatch(
              mapping.nutritionFood.nutritionData,
              nutrientTarget,
              ingredient.type,
              mapping.nutritionFood.category,
              this.resolveIngredientDisplayUnit(ingredient),
            )
          : null;

        return {
          mappingId: mapping.id,
          nutritionFoodId: mapping.nutritionFoodId,
          name: resolveNutritionProfileDisplayName(
            ingredient.name,
            mapping.nutritionFood,
          ),
          nameEn: getNutritionProfileSourceName(mapping.nutritionFood),
          displayNameZh: mapping.nutritionFood.displayNameZh ?? null,
          category: mapping.nutritionFood.category,
          dataSource: mapping.nutritionFood.dataSource,
          status: mapping.nutritionFood.status,
          preparationState: mapping.nutritionFood.preparationState ?? null,
          preparationStateLabel:
            mapping.nutritionFood.preparationStateLabel ?? null,
          yieldRate: mapping.yieldRate,
          isPrimary: mapping.isPrimary,
          notes: mapping.notes,
          ...(nutrientMatch ? { nutrientMatch } : {}),
        };
      })
      .sort((left, right) => {
        if (nutrientTarget && ingredient.type !== IngredientType.SUPPLEMENT) {
          const leftScore = left.nutrientMatch?.score ?? -1;
          const rightScore = right.nutrientMatch?.score ?? -1;
          if (leftScore !== rightScore) {
            return rightScore - leftScore;
          }
        }

        if (left.isPrimary !== right.isPrimary) {
          return left.isPrimary ? -1 : 1;
        }
        return left.name.localeCompare(right.name);
      });
    const defaultProfile = nutrientTarget
      ? (nutritionProfiles.find(
          (profile) => profile.isPrimary && profile.nutrientMatch,
        ) ??
        nutritionProfiles.find((profile) => profile.nutrientMatch) ??
        nutritionProfiles.find((profile) => profile.isPrimary) ??
        nutritionProfiles[0] ??
        null)
      : (nutritionProfiles.find((profile) => profile.isPrimary) ??
        nutritionProfiles[0] ??
        null);

    return {
      id: ingredient.id,
      name: ingredient.name,
      type: ingredient.type,
      procurementEnabled: ingredient.procurementEnabled,
      purchaseUnit: resolveRecipeDesignerIngredientUnit(ingredient),
      brand: ingredient.brand,
      productModel: ingredient.productModel,
      defaultNutritionFoodId: defaultProfile?.nutritionFoodId ?? null,
      nutritionProfiles,
      ...(defaultProfile?.nutrientMatch
        ? { nutrientMatch: defaultProfile.nutrientMatch }
        : {}),
    };
  }

  private buildIngredientOptionSelect(includeNutritionData: boolean) {
    return {
      id: true,
      name: true,
      type: true,
      procurementEnabled: true,
      unitDisplayLabel: true,
      purchaseUnit: true,
      properties: true,
      brand: true,
      productModel: true,
      nutritionFoodMappings: {
        where: { nutritionFood: { status: NutritionFoodStatus.VERIFIED } },
        select: {
          id: true,
          nutritionFoodId: true,
          yieldRate: true,
          isPrimary: true,
          notes: true,
          nutritionFood: {
            select: {
              id: true,
              name: true,
              nameEn: true,
              displayNameZh: true,
              category: true,
              dataSource: true,
              status: true,
              preparationState: true,
              preparationStateLabel: true,
              ...(includeNutritionData ? { nutritionData: true } : {}),
            },
          },
        },
      },
    };
  }

  private async resolveIngredientNutrientSearchTarget(
    dto: ListRecipeDesignerIngredientOptionsDto,
  ): Promise<IngredientNutrientSearchTarget | null> {
    const nutrientKey = dto.nutrientKey?.trim();
    if (!nutrientKey) {
      return null;
    }

    const scenario = (dto.scenario ?? 'ADULT_MER_110') as FediafDogScenarioCode;
    const targets = await this.targetProvider.getTargets(scenario);
    const target =
      targets.find(
        (candidate) =>
          candidate.nutrientKey === nutrientKey &&
          candidate.expressionBasis === dto.expressionBasis,
      ) ??
      targets.find(
        (candidate) =>
          candidate.nutrientKey === nutrientKey &&
          candidate.expressionBasis === 'PER_1000_KCAL_ME',
      ) ??
      targets.find((candidate) => candidate.nutrientKey === nutrientKey);

    if (!target || this.isRatioTarget(target)) {
      return null;
    }

    return {
      nutrientKey: target.nutrientKey,
      label: target.label,
      fieldPaths: target.fieldPaths,
      unit: target.unit,
      expressionBasis: target.expressionBasis,
    };
  }

  private isRatioTarget(target: FediafAssessmentTarget) {
    return (
      target.category === 'RATIO' ||
      target.expressionBasis === 'RATIO' ||
      target.calculation === 'RATIO'
    );
  }

  private calculateIngredientNutrientMatch(
    nutritionData: unknown,
    target: IngredientNutrientSearchTarget,
    ingredientType: IngredientType,
    nutritionFoodCategory: NutritionFoodCategory,
    ingredientUnit?: string | null,
  ): IngredientNutrientMatch | null {
    if (
      ingredientType === IngredientType.SUPPLEMENT ||
      nutritionFoodCategory === NutritionFoodCategory.SUPPLEMENT
    ) {
      return this.calculateSupplementNutrientMatch(
        nutritionData,
        target,
        ingredientUnit,
      );
    }

    return this.calculateNutritionFoodNutrientMatch(nutritionData, target);
  }

  private calculateSupplementNutrientMatch(
    nutritionData: unknown,
    target: IngredientNutrientSearchTarget,
    ingredientUnit?: string | null,
  ): IngredientNutrientMatch | null {
    const profile = this.toNutritionProfile(nutritionData);
    const amount = this.getCombinedRawAmount(profile, target);

    if (amount === null || amount <= 0) {
      return null;
    }

    const basis = this.getSupplementNutrientMatchBasis(profile);
    if (!basis) {
      return null;
    }

    const basisLabel = this.getSupplementNutrientMatchBasisLabel(
      profile,
      ingredientUnit,
    );

    return {
      nutrientKey: target.nutrientKey,
      label: target.label,
      amount,
      unit: target.unit,
      basis,
      basisLabel,
      displayText: `${formatNutrientMatchAmount(amount)}${target.unit}${basisLabel}`,
      score: amount,
    };
  }

  private calculateNutritionFoodNutrientMatch(
    nutritionData: unknown,
    target: IngredientNutrientSearchTarget,
  ): IngredientNutrientMatch | null {
    const profile = this.toNutritionProfile(nutritionData);
    const amountPer100g = this.getCombinedAmountPer100g(profile, target);

    if (amountPer100g === null || amountPer100g <= 0) {
      return null;
    }

    const basis = 'PER_100_G';
    const basisLabel = '/100g';

    return {
      nutrientKey: target.nutrientKey,
      label: target.label,
      amount: amountPer100g,
      unit: target.unit,
      basis,
      basisLabel,
      displayText: `${formatNutrientMatchAmount(amountPer100g)}${target.unit}${basisLabel}`,
      score: amountPer100g,
    };
  }

  private getCombinedRawAmount(
    profile: NutritionProfile | null,
    target: IngredientNutrientSearchTarget,
  ): number | null {
    const sourceUnit = getCompatibleSourceUnit(target.fieldPaths, target.unit);
    if (!sourceUnit) {
      return null;
    }

    let total = 0;
    for (const fieldPath of target.fieldPaths) {
      const value = getNutritionProfileFieldValue(profile, fieldPath);
      if (value === undefined) {
        return null;
      }
      total += value;
    }

    return total > 0 ? convertUnitValue(total, sourceUnit, target.unit) : null;
  }

  private getCombinedAmountPer100g(
    profile: NutritionProfile | null,
    target: IngredientNutrientSearchTarget,
  ): number | null {
    const sourceUnit = getCompatibleSourceUnit(target.fieldPaths, target.unit);
    if (!sourceUnit) {
      return null;
    }

    let total = 0;
    for (const fieldPath of target.fieldPaths) {
      const read = readProfileValuePer100g(profile, fieldPath);
      if (read.missing || read.valuePer100g === null) {
        return null;
      }
      total += read.valuePer100g;
    }

    return convertUnitValue(total, sourceUnit, target.unit);
  }

  private getNutrientMatchBasisLabel(
    expressionBasis: AssessmentExpressionBasis,
  ) {
    switch (expressionBasis) {
      case 'PER_1000_KCAL_ME':
        return '/1000kcal ME';
      case 'PER_MJ_ME':
        return '/MJ ME';
      case 'PER_100G_DRY_MATTER':
        return '/100g干物质';
      default:
        return '/100g';
    }
  }

  private getSupplementNutrientMatchBasis(
    profile: NutritionProfile | null,
  ): string | null {
    const rawBasisType = (profile as any)?.meta?.rawBasisType;
    return typeof rawBasisType === 'string' ? rawBasisType : null;
  }

  private getSupplementNutrientMatchBasisLabel(
    profile: NutritionProfile | null,
    ingredientUnit?: string | null,
  ) {
    const meta = ((profile as any)?.meta ?? {}) as Record<string, unknown>;
    switch (meta.rawBasisType) {
      case 'PER_1_G':
        return '/g';
      case 'PER_100_G':
        return '/100g';
      case 'PER_1_ML':
        return '/ml';
      case 'PER_100_ML':
        return '/100ml';
      case 'PER_SERVING': {
        const servingUnit =
          meta.servingUnitLabel ??
          meta.amountUnitLabel ??
          meta.usageUnit ??
          ingredientUnit;
        return `/${typeof servingUnit === 'string' && servingUnit.trim() ? servingUnit.trim() : '份'}`;
      }
      default:
        return '';
    }
  }

  /** 补剂规格单位：优先展示单位，其次档案单位，最后采购单位 */
  private resolveIngredientDisplayUnit(
    ingredient: IngredientOptionRecord,
  ): string | null {
    const display = String(ingredient.unitDisplayLabel ?? '').trim();
    if (display) return display;
    const properties = ingredient.properties as Record<string, unknown> | null;
    const propsUnit = String(properties?.['display_unit'] ?? '').trim();
    if (propsUnit) return propsUnit;
    const purchase = String(ingredient.purchaseUnit ?? '').trim();
    return purchase || null;
  }

  // ============ Web 食谱设计器配套：本地评估输入 ============

  async getDraftAssessmentInputs(
    id: string,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const draft = await this.getDraft(id, context);
    const targets = await this.targetProvider.getTargets(
      draft.fediafDogScenario,
    );
    const profilesByKey: Record<string, NutritionProfile | null> = {};
    for (const item of draft.items) {
      const profile = this.toAssessmentNutritionProfile(item);
      const exactKey = `${item.nutritionFoodId}|${item.ingredientId ?? ''}`;
      profilesByKey[exactKey] = profile;
      if (!(item.nutritionFoodId in profilesByKey)) {
        profilesByKey[item.nutritionFoodId] = profile;
      }
    }
    const items = draft.items
      .filter((item) => this.isItemIncludedInAssessment(item))
      .map((item) => ({
        id: item.id,
        nutritionFoodId: item.nutritionFoodId,
        ingredientId: item.ingredientId ?? null,
        name: this.resolveIngredientDisplayName(item),
        ingredientType: this.resolveIngredientType(item),
        weightG: item.weightG,
        nutritionProfile: this.toAssessmentNutritionProfile(item),
      }));
    return {
      draftId: draft.id,
      name: draft.name,
      scenario: draft.fediafDogScenario,
      nutritionStandard: draft.nutritionStandard ?? 'FEDIAF_2025',
      targets: this.toJsonValue(targets),
      items: this.toJsonValue(items),
      profilesByKey: this.toJsonValue(profilesByKey),
    };
  }

  /**
   * 从交付快照里只挑出「历史食谱」要用的三样：名字、原料、宏量行。
   *
   * 快照整份有采购清单/制作步骤/喂食参数，几十 KB —— 历史列表不该背着它们，
   * 这里裁完再往下传。
   */
  private pickDeliveredHistorySnapshot(snapshot: unknown): {
    recipe: { name: string | null; items: unknown[] };
    nutrition: { reportRows: unknown[] };
  } | null {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const record = snapshot as Record<string, any>;
    const recipe = (record.recipe ?? null) as Record<string, any> | null;
    if (!recipe) return null;
    const nutrition = (record.nutrition ?? null) as Record<string, any> | null;
    return {
      recipe: {
        name: typeof recipe.name === 'string' ? recipe.name : null,
        items: Array.isArray(recipe.items) ? recipe.items : [],
      },
      nutrition: {
        reportRows: Array.isArray(nutrition?.reportRows)
          ? nutrition.reportRows
          : [],
      },
    };
  }

  // ============ Web 食谱设计器配套：爱犬设计洞察 ============

  async getDogDesignInsight(
    dogId: string,
    access: RecipeDesignerAccessInput,
    recentDays?: string,
    draftId?: string,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (!isInternalRecipeDesignerRole(context)) {
      throw new BadRequestException('仅内部角色可使用爱犬设计洞察');
    }
    // 「最近吃过的食材」时间窗口（天）：支持前端选择，默认 90，范围 7~365
    const windowDays = this.resolveRecentEatenWindowDays(recentDays);

    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      // 结构化过敏记录：顾客在健康档案 / 定制单里填的那一份。
      // 设计面板与 AI 过去只看旧文本字段 allergyFoods（顾客端没有入口），
      // 于是顾客填的过敏在设计环节完全不可见 —— 2026-09-27 起一并读入。
      include: {
        // certainty / source 一并取出（2026-10-04 第四期）：
        // 营养师要能分清"报告确诊"与"顾客随手记的"。
        allergyRecords: {
          select: { allergen: true, certainty: true, source: true },
        },
      },
    });
    if (!dog) {
      throw new NotFoundException('爱犬不存在');
    }
    const breed = dog.breedId
      ? await this.prisma.dogBreed.findUnique({
          where: { id: dog.breedId },
          select: {
            name: true,
            sizeCategory: true,
            adultAgeMonths: true,
            seniorAgeYears: true,
          },
        })
      : null;
    const dogForLifeStage = { ...dog, breed };

    const seriesList = await this.prisma.recipeSeries.findMany({
      where: {
        status: RecipeSeriesStatus.ACTIVE,
        deletedAt: null,
        OR: [{ referenceDogId: dogId }, { customerDogId: dogId }],
      },
      include: {
        designs: {
          select: {
            id: true,
            name: true,
            seriesLifeStage: true,
            updatedAt: true,
            items: {
              select: {
                id: true,
                weightG: true,
                ingredient: { select: { name: true, type: true } },
                nutritionFood: { select: { name: true, displayNameZh: true } },
              },
            },
          },
        },
      },
    });

    const orderItems = await this.prisma.orderItem.findMany({
      where: { dogId },
      select: {
        id: true,
        recipeSnapshot: true,
        dogId: true,
        order: {
          select: {
            status: true,
            freezingSince: true,
            shippedAt: true,
            completedAt: true,
            paidAt: true,
            createdAt: true,
          },
        },
      },
    });

    /**
     * 历史食谱清单里的定制单（2026-10-22；2026-10-28 收紧）。
     *
     * ## 只收「已完成」的定制单
     *
     * 这个面板回答的是「**这只狗真真正正吃过什么**」。交付 ≠ 吃过：
     * 顾客收到后不认可、正在改的那一份，狗可能连一顿都没吃过，
     * 把它列进历史会误导营养师（老板 2026-10-28 口径）。
     *
     * 「已完成」= 顾客点「确认收到」或交付满确认期无异议自动确认
     * （`CustomRecipeScheduler` 每小时跑一次）。这条口径天然排除了：
     *   · 刚交付、还没确认的；
     *   · **有未处理完调整的**（调度器`decideAutoComplete`明确跳过）。
     *
     * 除身份字段外，一并取营养报告与食谱项（名称/示例重量），供 builder
     * 归一化明细；问卷答案/附件等整单内容不进入洞察。
     */
    const rawCustomRecipeHistoryOrders =
      await this.prisma.customRecipeOrder.findMany({
        where: {
          dogId,
          status: CustomRecipeStatus.COMPLETED,
          recipeId: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          createdAt: true,
          deliveredAt: true,
          recipe: {
            select: {
              id: true,
              name: true,
              nutritionDetailedData: true,
              items: {
                select: {
                  exampleWeight: true,
                  ingredient: { select: { name: true } },
                },
              },
            },
          },
          /**
           * 交付快照（2026-10-28）：历史食谱的名字与原料以**交付那一刻**为准。
           *
           * 私密 Recipe 行是活行 —— 改名、重新生成私密食谱快照都会就地覆盖它，
           * 直接读会出现「历史里写着鸭肉高蛋白定制餐，点开原料还是兔里脊」。
           */
          deliveryBatches: {
            orderBy: { version: 'desc' },
            take: 1,
            select: {
              items: { select: { recipeId: true, contentSnapshot: true } },
            },
          },
          deliveries: {
            where: { replacedByDeliveryId: null },
            orderBy: { version: 'desc' },
            take: 1,
            select: { recipeId: true, contentSnapshot: true },
          },
        },
      });

    /**
     * 给每张定制单挂上「交付那一刻的快照」。
     *
     * 只取与本单当前食谱同一条的那份快照（多份订单里其它份不在此列），
     * 老的单份交付走 `deliveries`。
     */
    const customRecipeHistoryOrders = rawCustomRecipeHistoryOrders.map(
      (order) => {
        const batchItem = order.deliveryBatches?.[0]?.items?.find(
          (item) => item.recipeId === order.recipe?.id,
        );
        const legacyDelivery =
          !batchItem &&
          order.deliveries?.[0] &&
          order.deliveries[0].recipeId === order.recipe?.id
            ? order.deliveries[0]
            : null;
        const snapshot =
          batchItem?.contentSnapshot ?? legacyDelivery?.contentSnapshot;
        return {
          ...order,
          deliveredSnapshot: snapshot
            ? this.pickDeliveredHistorySnapshot(snapshot)
            : null,
        };
      },
    );

    // 「最近吃过的食材」：订单至少推进到冷冻中（FREEZING），且最近 N 天内实际食用
    const recentWindowStart = new Date(
      Date.now() - windowDays * 24 * 60 * 60 * 1000,
    );
    const recentEatenOrderItems = orderItems.filter((orderItem) => {
      const order = orderItem.order;
      if (!order?.status || !RECENT_EATEN_ORDER_STATUSES.has(order.status)) {
        return false;
      }
      const eatenAt =
        order.freezingSince ??
        order.shippedAt ??
        order.completedAt ??
        order.paidAt ??
        order.createdAt;
      return eatenAt != null && eatenAt >= recentWindowStart;
    });

    const resolvedStage = resolveDogProfileStage(dogForLifeStage);
    const lifeStage = resolvedStage.recipeLifeStage;
    const lifeStageLabel = SERIES_LIFE_STAGE_LABELS[lifeStage] ?? null;
    const actualLifeStage = resolvedStage.effectiveLifeStage;
    const actualLifeStageLabelMap: Record<string, string> = {
      PUPPY: '幼犬',
      ADULT: '成年犬',
      SENIOR: '老年犬',
      PREGNANCY: '妊娠期母犬',
      LACTATION: '哺乳期母犬',
    };
    const actualLifeStageLabel = actualLifeStageLabelMap[actualLifeStage] ?? null;

    /**
     * 顾客最近一笔「食谱定制」订单（老板确认的第 4 条）。
     *
     * 设计器此前完全看不到它：顾客要减重还是增重、勾没勾健康管理、
     * 备注说了什么、订单里填的过敏/疾病/喜好，营养师与 AI 一个都读不到。
     * 已取消的订单不算（顾客都撤了，不该再指导设计）。
     */
    const customOrder = await this.prisma.customRecipeOrder.findFirst({
      where: {
        dogId,
        status: { not: CustomRecipeStatus.CANCELLED },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        orderId: true,
        status: true,
        targetGoal: true,
        needsHealthManagement: true,
        additionalNotes: true,
        allergies: true,
        allergyText: true,
        medicalConditions: true,
        preferredIngredients: true,
        dislikedIngredients: true,
        currentFoodMain: true,
        currentFoodOther: true,
        changeReasons: true,
        changeReasonOther: true,
        stomachConditions: true,
        stomachOther: true,
        allergyStatus: true,
        /** 多份购买 / 主蛋白偏好（2026-10-21）：设计器要按份数与顾客选的蛋白来设计 */
        recipeQuantity: true,
        requestedProteinCodes: true,
        /** 顾客在本单上传的附件（2026-10-22）：只读，服务层换签名 URL */
        attachments: true,
        createdAt: true,
      },
    });

    /**
     * 最近一次就诊 / 体检（2026-10-21）。
     *
     * 只取一条、只选结论字段：设计器不需要全部记录，更不该把
     * `lab_values` 这类原始化验数值带到前端。按日期倒序取第一条即最新。
     */
    const [rawMedicalRecords, checkupRecords] = await Promise.all([
      this.prisma.medicalRecord.findMany({
        where: { dogId },
        orderBy: { visitDate: 'desc' },
        take: 20,
        select: {
          visitDate: true,
          diagnosis: true,
          status: true,
          chiefComplaint: true,
          exams: true,
          treatment: true,
          medications: true,
          notes: true,
          hospitalName: true,
          labValues: true,
          labItems: true,
          attachments: true,
        },
      }),
      this.prisma.checkupRecord.findMany({
        where: { dogId },
        orderBy: { checkupDate: 'desc' },
        take: 5,
        select: {
          checkupDate: true,
          checkupType: true,
          findings: true,
          recommendations: true,
          notes: true,
          hospitalName: true,
          labValues: true,
          labItems: true,
          attachments: true,
        },
      }),
    ]);
    const medicalRecords = rawMedicalRecords
      .filter((record) => !isCustomOrderPlaceholderMedicalRecord(record))
      .slice(0, 5);

    /**
     * 本单其他食谱（2026-10-22）。
     *
     * 只有从编辑器带上 draftId 时才查：先定位当前草稿所属订单，
     * 再取该订单内其他 EDITING / READY 槽位。这样第二份设计时
     * 不用回工作台就能看到第一份的原料与宏量。
     * 不查顾客信息、订单备注等无关字段。
     */
    let sameOrderRecipes: Array<{
      id: string;
      name: string;
      status: string;
      updatedAt: Date | null;
      recipe: {
        name: string | null;
        nutritionDetailedData: unknown;
        items: Array<{
          exampleWeight: number | null;
          ingredient: { name: string | null } | null;
        }>;
      } | null;
      designItems: Array<{ name: string; weightG: number }>;
    }> | null = null;
    if (draftId) {
      const currentDraft = await this.prisma.designRecipe.findUnique({
        where: { id: draftId },
        select: {
          series: { select: { orderId: true } },
        },
      });
      const currentOrderId = currentDraft?.series?.orderId ?? null;
      if (currentOrderId) {
        const slots = await this.prisma.orderRecipeDesign.findMany({
          where: {
            orderId: currentOrderId,
            designDraftId: { not: draftId },
            status: {
              in: [
                OrderRecipeDesignStatus.EDITING,
                OrderRecipeDesignStatus.READY,
              ],
            },
          },
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            status: true,
            updatedAt: true,
            designDraft: {
              select: {
                name: true,
                updatedAt: true,
                items: {
                  select: {
                    weightG: true,
                    ingredient: { select: { name: true } },
                    nutritionFood: {
                      select: { name: true, displayNameZh: true },
                    },
                  },
                },
              },
            },
            recipe: {
              select: {
                name: true,
                nutritionDetailedData: true,
                items: {
                  select: {
                    exampleWeight: true,
                    ingredient: { select: { name: true } },
                  },
                },
              },
            },
          },
        });
        sameOrderRecipes = slots.map((slot) => ({
          id: slot.id,
          name:
            slot.recipe?.name?.trim() ||
            slot.designDraft?.name?.trim() ||
            '本单食谱',
          status: slot.status,
          updatedAt: slot.designDraft?.updatedAt ?? slot.updatedAt,
          recipe: slot.recipe
            ? {
                name: slot.recipe.name,
                nutritionDetailedData: slot.recipe.nutritionDetailedData,
                items: slot.recipe.items,
              }
            : null,
          designItems: (slot.designDraft?.items ?? [])
            .map((item) => ({
              name:
                item.ingredient?.name?.trim() ||
                item.nutritionFood?.displayNameZh?.trim() ||
                item.nutritionFood?.name?.trim() ||
                '',
              weightG: Number(item.weightG ?? 0),
            }))
            .filter((item) => Boolean(item.name)),
        }));
      }
    }

    let activeNutritionPlan: DogDesignInsight['activeNutritionPlan'] = null;
    if (draftId) {
      try {
        let draftPlanState: DraftClinicalPlanState = 'UNSET';
        let draftPlanRow: {
          clinicalPlanJson: unknown;
          clinicalPlanUpdatedAt: Date | null;
          clinicalPlanClearedAt: Date | null;
        } | null = null;

        if (typeof this.prisma.designRecipe?.findUnique === 'function') {
          draftPlanRow = await this.prisma.designRecipe.findUnique({
            where: { id: draftId },
            select: {
              clinicalPlanJson: true,
              clinicalPlanUpdatedAt: true,
              clinicalPlanClearedAt: true,
            },
          });
          draftPlanState = resolveDraftClinicalPlanState(draftPlanRow);
        }

        if (draftPlanState === 'ACTIVE' && draftPlanRow?.clinicalPlanJson) {
          const plan = draftPlanRow.clinicalPlanJson as Record<string, any>;
          if (plan && typeof plan === 'object' && plan.summary) {
            activeNutritionPlan = {
              summary: String(plan.summary),
              rationale:
                typeof plan.rationale === 'string' ? plan.rationale : null,
              constraints: Array.isArray(plan.constraints)
                ? plan.constraints
                : [],
              nonNutrient: Array.isArray(plan.nonNutrient)
                ? plan.nonNutrient
                : [],
              confirmedAt:
                typeof plan.confirmedAt === 'string' && plan.confirmedAt
                  ? plan.confirmedAt
                  : draftPlanRow.clinicalPlanUpdatedAt
                    ? draftPlanRow.clinicalPlanUpdatedAt.toISOString()
                    : null,
              inheritedFrom:
                plan.inheritedFrom && typeof plan.inheritedFrom === 'object'
                  ? {
                      draftId: String(plan.inheritedFrom.draftId ?? ''),
                      name: String(plan.inheritedFrom.name ?? ''),
                      confirmedAt: String(plan.inheritedFrom.confirmedAt ?? ''),
                    }
                  : null,
            };
          }
        } else if (
          draftPlanState === 'UNSET' &&
          typeof this.prisma.recipeDesignAgentSession?.findFirst === 'function'
        ) {
          const agentSession =
            await this.prisma.recipeDesignAgentSession.findFirst({
              where: { designRecipeId: draftId },
              orderBy: { startedAt: 'desc' },
              select: { plan: true, planConfirmedAt: true, citationAudit: true },
            });
          const plan = agentSession?.plan as Record<string, any> | null;
          if (plan && typeof plan === 'object' && plan.summary) {
            activeNutritionPlan = {
              summary: String(plan.summary),
              rationale:
                typeof plan.rationale === 'string' ? plan.rationale : null,
              constraints: Array.isArray(plan.constraints)
                ? plan.constraints
                : [],
              nonNutrient: Array.isArray(plan.nonNutrient)
                ? plan.nonNutrient
                : [],
              confirmedAt: agentSession?.planConfirmedAt
                ? agentSession.planConfirmedAt.toISOString()
                : null,
              ...(agentSession?.citationAudit
                ? { citationAudit: agentSession.citationAudit }
                : {}),
              inheritedFrom:
                plan.inheritedFrom && typeof plan.inheritedFrom === 'object'
                  ? {
                      draftId: String(plan.inheritedFrom.draftId ?? ''),
                      name: String(plan.inheritedFrom.name ?? ''),
                      confirmedAt: String(plan.inheritedFrom.confirmedAt ?? ''),
                    }
                  : null,
            };
          }
        }
      } catch {
        activeNutritionPlan = null;
      }
    }

    const insight = buildDogDesignInsight({
      dog: dogForLifeStage,
      seriesList,
      orderItems,
      recentEatenOrderItems,
      lifeStageLabel,
      actualLifeStage,
      actualLifeStageLabel,
      medicalRecords,
      checkupRecords,
      customRecipeOrders: customRecipeHistoryOrders,
      sameOrderRecipes,
      activeNutritionPlan,
      customRecipeOrder: customOrder
        ? {
            orderId: customOrder.orderId,
            status: customOrder.status,
            targetGoal: customOrder.targetGoal,
            needsHealthManagement: Boolean(customOrder.needsHealthManagement),
            additionalNotes: customOrder.additionalNotes ?? null,
            allergies: customOrder.allergies ?? [],
            allergyText: customOrder.allergyText ?? null,
            medicalConditions: customOrder.medicalConditions ?? [],
            preferredIngredients: customOrder.preferredIngredients ?? [],
            dislikedIngredients: customOrder.dislikedIngredients ?? [],
            currentFoodMain: customOrder.currentFoodMain ?? null,
            currentFoodOther: customOrder.currentFoodOther ?? null,
            changeReasons: customOrder.changeReasons ?? [],
            changeReasonOther: customOrder.changeReasonOther ?? null,
            stomachConditions: customOrder.stomachConditions ?? [],
            stomachOther: customOrder.stomachOther ?? null,
            allergyStatus: customOrder.allergyStatus ?? null,
            recipeQuantity: customOrder.recipeQuantity ?? 1,
            requestedProteinCodes: customOrder.requestedProteinCodes ?? [],
            attachments: normalizeInsightAttachments(customOrder.attachments),
            createdAt: customOrder.createdAt
              ? customOrder.createdAt.toISOString()
              : null,
          }
        : null,
    });

    return this.signInsightAttachments(insight);
  }

  /**
   * 这只狗的历史食谱（AI 只读工具用，2026-10-28）。
   *
   * 直接复用「爱犬设计洞察」的同一份历史：
   *   · 鲜食订单快照（`order_item.recipe_snapshot`）；
   *   · 已完成定制单的**交付快照**（不是会被改名的活行）。
   *
   * 为什么不让 AI 自己查全站食谱：那会把别的狗 / 目录里的菜当成这只狗
   * 吃过的东西（2026-10-28 线上实例）。这里保证 AI 与页面看到同一份数据。
   */
  async getDogRecipeHistory(
    dogId: string,
    access: RecipeDesignerAccessInput,
  ): Promise<DogDesignInsight['historyRecipes']> {
    const insight = await this.getDogDesignInsight(dogId, access);
    return insight.historyRecipes ?? [];
  }

  /**
   * 本单设计上下文（食谱设计 Agent 的 `read_design_context`，2026-11-19）。
   *
   * 解决的问题：Agent 过去只读草稿摘要，摘要里没有订单号、狗狗 id，
   * 也没有健康档案；模型只能得出“系统里拿不到档案”，转而让用户手抄。
   *
   * 这里按**当前草稿的绑定关系**取：草稿 → 系列 → 订单 → 狗狗 →
   * 全部就诊/体检/过敏/体重记录与附件。不接受外部 dogId/orderId 参数，
   * 避免模型读错单、读错狗。
   *
   * 只做数据搬运：不评审、不判断、不删减矛盾。档案是主人填写/上传的，
   * 矛盾与缺失原样交给模型和设计师。
   */
  async getAgentDesignContext(
    draftId: string,
    access: RecipeDesignerAccessInput,
  ): Promise<AgentDesignContext> {
    const draft = (await this.getDraft(draftId, access)) as any;
    const series = draft?.series ?? null;
    const mode: AgentDesignContext['mode'] =
      series?.designMode === 'ORDER' ? 'ORDER' : 'CATALOG';
    const customerDogId: string | null = draft?.customerDogId ?? null;
    const orderRow = series?.orderId
      ? ((await this.prisma.customRecipeOrder.findUnique({
          where: { id: series.orderId },
          select: {
            id: true,
            orderId: true,
            dogId: true,
            status: true,
            recipeQuantity: true,
            targetGoal: true,
            needsHealthManagement: true,
            additionalNotes: true,
            allergies: true,
            allergyText: true,
            allergyStatus: true,
            medicalConditions: true,
            preferredIngredients: true,
            dislikedIngredients: true,
            currentFoodMain: true,
            currentFoodOther: true,
            changeReasons: true,
            changeReasonOther: true,
            stomachConditions: true,
            stomachOther: true,
            requestedProteinCodes: true,
            attachments: true,
          },
        })) as any)
      : null;

    const order: AgentDesignContext['order'] = orderRow
      ? {
          orderNo: orderRow.orderId || orderRow.id,
          status: String(orderRow.status),
          quantity: Number(orderRow.recipeQuantity ?? 1),
          targetGoal: String(orderRow.targetGoal),
          needsHealthManagement: Boolean(orderRow.needsHealthManagement),
          notes: orderRow.additionalNotes ?? null,
          allergies: orderRow.allergies ?? [],
          allergyText: orderRow.allergyText ?? null,
          allergyStatus: String(orderRow.allergyStatus),
          medicalConditions: orderRow.medicalConditions ?? [],
          preferredIngredients: orderRow.preferredIngredients ?? [],
          dislikedIngredients: orderRow.dislikedIngredients ?? [],
          currentFoodMain: orderRow.currentFoodMain ?? null,
          currentFoodOther: orderRow.currentFoodOther ?? null,
          changeReasons: (orderRow.changeReasons ?? []).map((value: any) =>
            String(value),
          ),
          changeReasonOther: orderRow.changeReasonOther ?? null,
          stomachConditions: (orderRow.stomachConditions ?? []).map(
            (value: any) => String(value),
          ),
          stomachOther: orderRow.stomachOther ?? null,
          requestedProteinCodes: (orderRow.requestedProteinCodes ?? []).map(
            (value: any) => String(value),
          ),
          attachments: normalizeInsightAttachments(orderRow.attachments),
        }
      : null;

    const missing: string[] = [];
    let unavailableReason: string | null = null;
    if (mode === 'ORDER') {
      if (!series?.orderId) {
        unavailableReason = '订单定制草稿缺少订单号，请人工核对后再设计。';
      } else if (!order) {
        unavailableReason = '订单不存在或已删除，请人工核对后再设计。';
      }
    }

    const dogId: string | null = orderRow?.dogId ?? customerDogId;
    const dogRow =
      mode === 'ORDER' && dogId
        ? ((await this.prisma.dog.findUnique({
            where: { id: dogId },
            select: {
              name: true,
              breedId: true,
              customBreedName: true,
              birthday: true,
              gender: true,
              isNeutered: true,
              lifeStageOverride: true,
              sizeClassOverride: true,
              currentWeightKg: true,
              weightUpdatedAt: true,
              bcsScore: true,
              bcsScoreConfirmedAt: true,
              activityLevel: true,
              mealsPerDay: true,
              medicalHistory: true,
              allergyFoods: true,
              pickyFoods: true,
              preferredFoods: true,
              internalDesignNote: true,
              internalDesignNoteUpdatedAt: true,
              healthTagOverrides: true,
            },
          })) as any)
        : null;

    if (mode === 'ORDER') {
      if (!dogId) {
        unavailableReason =
          unavailableReason || '订单没有绑定狗狗，请人工核对后再设计。';
      } else if (!dogRow) {
        unavailableReason =
          unavailableReason || '订单绑定的狗狗档案不存在，请人工核对后再设计。';
      }
    }

    const breedRow = dogRow?.breedId
      ? await this.prisma.dogBreed.findUnique({
          where: { id: dogRow.breedId },
          select: {
            name: true,
            sizeCategory: true,
            adultAgeMonths: true,
            seniorAgeYears: true,
          },
        })
      : null;

    const derivedLifeStageLabel = dogRow
      ? (SERIES_LIFE_STAGE_LABELS[
          mapDogProfileToSeriesLifeStage({
            birthday: dogRow.birthday,
            gender: dogRow.gender ? String(dogRow.gender) : null,
            lifeStageOverride: dogRow.lifeStageOverride
              ? String(dogRow.lifeStageOverride)
              : null,
            activityLevel: dogRow.activityLevel
              ? String(dogRow.activityLevel)
              : null,
            sizeClassOverride: dogRow.sizeClassOverride
              ? String(dogRow.sizeClassOverride)
              : null,
            breed: breedRow
              ? {
                  sizeCategory: String(breedRow.sizeCategory),
                  adultAgeMonths: breedRow.adultAgeMonths,
                  seniorAgeYears: breedRow.seniorAgeYears,
                }
              : null,
          })
        ] ?? null)
      : null;

    const dog: AgentDesignContext['dog'] = dogRow
      ? {
          name: dogRow.name,
          breedName: breedRow?.name ?? dogRow.customBreedName ?? null,
          birthday: toIsoDateText(dogRow.birthday),
          ageMonths: monthsSince(dogRow.birthday),
          lifeStage: derivedLifeStageLabel,
          gender: dogRow.gender ? String(dogRow.gender) : null,
          neutered: dogRow.isNeutered ?? null,
          currentWeightKg: Number.isFinite(dogRow.currentWeightKg)
            ? Number(dogRow.currentWeightKg)
            : null,
          weightUpdatedAt: toIsoDateTimeText(dogRow.weightUpdatedAt),
          bcsScore: dogRow.bcsScore ?? null,
          bcsScoreConfirmedAt: toIsoDateTimeText(dogRow.bcsScoreConfirmedAt),
          activityLevel: dogRow.activityLevel
            ? String(dogRow.activityLevel)
            : null,
          mealsPerDay: dogRow.mealsPerDay ?? null,
          medicalHistory: dogRow.medicalHistory ?? null,
          allergyFoods: dogRow.allergyFoods ?? null,
          pickyFoods: dogRow.pickyFoods ?? null,
          preferredFoods: dogRow.preferredFoods ?? null,
          internalDesignNote: dogRow.internalDesignNote ?? null,
          internalDesignNoteUpdatedAt: toIsoDateTimeText(
            dogRow.internalDesignNoteUpdatedAt,
          ),
          healthTagOverrides: dogRow.healthTagOverrides ?? null,
        }
      : null;

    const attachments: AgentDesignContext['attachments'] = [];
    const takeAttachments = (
      recordType: 'MEDICAL' | 'CHECKUP' | 'ALLERGY',
      recordId: string,
      recordDate: string | null,
      urls: string[] | null | undefined,
    ): string[] => {
      const list = buildAttachmentList(
        recordType,
        recordId,
        recordDate,
        urls,
      ).map((item) => ({
        ...item,
        url: this.resolveAgentAttachmentUrl(item.url),
      }));
      attachments.push(...list);
      return list.map((item) => item.id);
    };

    const medicalRows =
      mode === 'ORDER' && dogId
        ? await this.prisma.medicalRecord.findMany({
            where: { dogId },
            orderBy: { visitDate: 'desc' },
            select: {
              id: true,
              visitDate: true,
              chiefComplaint: true,
              diagnosis: true,
              status: true,
              labValues: true,
              labItems: true,
              treatment: true,
              exams: true,
              vitals: true,
              medications: true,
              followUpDate: true,
              hospitalName: true,
              notes: true,
              attachments: true,
            },
          })
        : [];
    const medicalRecords: AgentDesignContext['medicalRecords'] =
      medicalRows
        .filter((row: any) => !isCustomOrderPlaceholderMedicalRecord(row))
        .map((row: any) => {
        const visitDate = toIsoDateText(row.visitDate);
        return {
          id: row.id,
          visitDate,
          chiefComplaint: row.chiefComplaint ?? '',
          diagnosis: row.diagnosis ?? '',
          status: String(row.status ?? ''),
          labValues: row.labValues ?? null,
          labItems: Array.isArray(row.labItems) ? row.labItems : null,
          treatment: row.treatment ?? null,
          exams: row.exams ?? null,
          vitals: row.vitals ?? null,
          medications: (row.medications ?? []).map((value: any) =>
            String(value),
          ),
          followUpDate: toIsoDateText(row.followUpDate),
          hospitalName: row.hospitalName ?? null,
          notes: row.notes ?? null,
          attachmentIds: takeAttachments(
            'MEDICAL',
            row.id,
            visitDate,
            row.attachments,
          ),
        };
      });

    const checkupRows =
      mode === 'ORDER' && dogId
        ? await this.prisma.checkupRecord.findMany({
            where: { dogId },
            orderBy: { checkupDate: 'desc' },
            select: {
              id: true,
              checkupDate: true,
              checkupType: true,
              findings: true,
              labValues: true,
              labItems: true,
              recommendations: true,
              hospitalName: true,
              notes: true,
              attachments: true,
            },
          })
        : [];
    const checkupRecords: AgentDesignContext['checkupRecords'] =
      checkupRows.map((row: any) => {
        const checkupDate = toIsoDateText(row.checkupDate);
        return {
          id: row.id,
          checkupDate,
          checkupType: row.checkupType ?? '',
          findings: row.findings ?? null,
          labValues: row.labValues ?? null,
          labItems: Array.isArray(row.labItems) ? row.labItems : null,
          recommendations: row.recommendations ?? null,
          hospitalName: row.hospitalName ?? null,
          notes: row.notes ?? null,
          attachmentIds: takeAttachments(
            'CHECKUP',
            row.id,
            checkupDate,
            row.attachments,
          ),
        };
      });

    const allergyRows =
      mode === 'ORDER' && dogId
        ? await this.prisma.allergyRecord.findMany({
            where: { dogId },
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              allergen: true,
              certainty: true,
              source: true,
              notes: true,
              observedAt: true,
              createdAt: true,
              attachments: true,
            },
          })
        : [];
    const allergyRecords: AgentDesignContext['allergyRecords'] =
      allergyRows.map((row: any) => {
        const observedAt = toIsoDateText(row.observedAt);
        return {
          id: row.id,
          allergen: row.allergen ?? '',
          certainty: String(row.certainty ?? ''),
          source: String(row.source ?? ''),
          notes: row.notes ?? null,
          observedAt,
          createdAt: toIsoDateTimeText(row.createdAt),
          attachmentIds: takeAttachments(
            'ALLERGY',
            row.id,
            observedAt,
            row.attachments,
          ),
        };
      });

    const allergyReportRows =
      mode === 'ORDER' && dogId
        ? await this.prisma.allergyReport.findMany({
            where: { dogId },
            orderBy: { testDate: 'desc' },
            select: {
              id: true,
              testDate: true,
              testMethod: true,
              institution: true,
              summary: true,
              ocrText: true,
              attachments: true,
            },
          })
        : [];
    const allergyReports: AgentDesignContext['allergyReports'] =
      allergyReportRows.map((row: any) => {
        const testDate = toIsoDateText(row.testDate);
        return {
          id: row.id,
          testDate,
          testMethod: String(row.testMethod ?? ''),
          institution: row.institution ?? null,
          summary: row.summary ?? null,
          ocrText: row.ocrText ?? null,
          attachmentIds: takeAttachments(
            'ALLERGY',
            row.id,
            testDate,
            row.attachments,
          ),
        };
      });

    const weightRows =
      mode === 'ORDER' && dogId
        ? await this.prisma.weightRecord.findMany({
            where: { dogId },
            orderBy: { recordDate: 'desc' },
            select: { recordDate: true, weightKg: true, note: true },
          })
        : [];
    const weightRecords: AgentDesignContext['weightRecords'] = weightRows.map(
      (row: any) => ({
        recordDate: toIsoDateText(row.recordDate),
        weightKg: Number(row.weightKg ?? 0),
        note: row.note ?? null,
      }),
    );

    const weightPlanRow =
      mode === 'ORDER' && dogId
        ? ((await this.prisma.weightGoalPlan.findFirst({
            where: {
              dogId,
              status: { in: ['ACTIVE', 'PAUSED', 'MAINTENANCE'] as any },
            },
            orderBy: { startDate: 'desc' },
            select: {
              direction: true,
              status: true,
              startWeightKg: true,
              startBcsScore: true,
              targetWeightKg: true,
              currentKcal: true,
              floorKcal: true,
              ceilingKcal: true,
              startDate: true,
              estimatedGoalDate: true,
            },
          })) as any)
        : null;
    const weightGoalPlan: AgentDesignContext['weightGoalPlan'] = weightPlanRow
      ? {
          direction: String(weightPlanRow.direction),
          status: String(weightPlanRow.status),
          startWeightKg: Number(weightPlanRow.startWeightKg ?? 0),
          startBcsScore: Number(weightPlanRow.startBcsScore ?? 0),
          targetWeightKg: Number(weightPlanRow.targetWeightKg ?? 0),
          currentKcal: Number(weightPlanRow.currentKcal ?? 0),
          floorKcal: Number(weightPlanRow.floorKcal ?? 0),
          ceilingKcal: Number(weightPlanRow.ceilingKcal ?? 0),
          startDate: toIsoDateText(weightPlanRow.startDate),
          estimatedGoalDate: toIsoDateText(weightPlanRow.estimatedGoalDate),
        }
      : null;

    const dietRows =
      mode === 'ORDER' && dogId
        ? await this.prisma.dogDietPreference.findMany({
            where: { dogId },
            select: { kind: true, foodName: true },
          })
        : [];
    const dietPreferences = {
      liked: dietRows
        .filter((row: any) => String(row.kind) === 'LIKED')
        .map((row: any) => String(row.foodName)),
      disliked: dietRows
        .filter((row: any) => String(row.kind) === 'DISLIKED')
        .map((row: any) => String(row.foodName)),
    };

    if (mode === 'ORDER') {
      if (medicalRecords.length === 0) missing.push('就诊记录');
      if (checkupRecords.length === 0) missing.push('体检记录');
      if (allergyRecords.length === 0 && allergyReports.length === 0)
        missing.push('过敏记录');
      if (weightRecords.length === 0) missing.push('体重记录');
    }

    let lastConfirmedOrderPlan: LastConfirmedOrderPlanContext | null = null;
    if (mode === 'ORDER' && dogId) {
      lastConfirmedOrderPlan = await this.findLastConfirmedOrderPlanForDog({
        dogId,
        excludeDraftId: draftId,
        currentSnapshot: buildDogContextSnapshot({
          dog,
          order,
          medicalRecords,
          checkupRecords,
          allergyRecords,
        }),
      });
    }

    const catalogTaxonomy =
      mode === 'CATALOG' && series?.id
        ? (
            await loadEffectiveSeriesTaxonomyLinks(
              this.prisma,
              String(series.id),
              { useEffectiveTaxonomy: true },
            )
          ).map((item) => ({
            kindCode: item.kindCode,
            kindName: item.kindName,
            nodeId: item.nodeId,
            nodePath: item.nodePath,
            definition: item.definition,
          }))
        : undefined;

    return {
      mode,
      ...(catalogTaxonomy ? { catalogTaxonomy } : {}),
      order,
      dog,
      medicalRecords,
      checkupRecords,
      allergyRecords,
      allergyReports,
      weightRecords,
      weightGoalPlan,
      dietPreferences,
      attachments,
      counts: {
        medicalRecords: medicalRecords.length,
        checkupRecords: checkupRecords.length,
        allergyRecords: allergyRecords.length,
        allergyReports: allergyReports.length,
        weightRecords: weightRecords.length,
        attachments: attachments.length,
        images: attachments.filter((item) => item.kind === 'IMAGE').length,
      },
      lastConfirmedOrderPlan,
      missing,
      unavailableReason,
    };
  }

  private async findLastConfirmedOrderPlanForDog(input: {
    dogId: string;
    excludeDraftId: string;
    currentSnapshot: DogContextFingerprintSnapshot;
  }): Promise<LastConfirmedOrderPlanContext | null> {
    if (
      typeof this.prisma.orderRecipeDesign?.findMany !== 'function' ||
      typeof this.prisma.recipeDesignAgentSession?.findMany !== 'function'
    ) {
      return null;
    }
    const candidateSlots = await this.prisma.orderRecipeDesign.findMany({
      where: {
        dogId: input.dogId,
        designDraftId: { not: input.excludeDraftId },
        status: { not: 'REMOVED' },
      },
      orderBy: { updatedAt: 'desc' },
      take: 25,
      select: {
        orderId: true,
        designDraftId: true,
        status: true,
        updatedAt: true,
        order: {
          select: {
            id: true,
            orderId: true,
            targetGoal: true,
            needsHealthManagement: true,
            medicalConditions: true,
            allergies: true,
            allergyText: true,
            stomachConditions: true,
            stomachOther: true,
            additionalNotes: true,
            attachments: true,
          },
        },
        designDraft: { select: { name: true } },
      },
    });
    if (candidateSlots.length === 0) return null;

    const sessions = await this.prisma.recipeDesignAgentSession.findMany({
      where: {
        designRecipeId: { in: candidateSlots.map((s) => s.designDraftId) },
      },
      orderBy: [{ planConfirmedAt: 'desc' }, { startedAt: 'desc' }],
      select: {
        designRecipeId: true,
        plan: true,
        planConfirmedAt: true,
        dogContextSnapshot: true,
      },
    });
    const sessionByDraft = new Map<string, (typeof sessions)[number]>();
    for (const s of sessions) {
      if (sessionByDraft.has(s.designRecipeId)) continue;
      const plan = s.plan as Record<string, any> | null;
      if (!plan || typeof plan !== 'object') continue;
      if (!Array.isArray(plan.constraints) || !Array.isArray(plan.nonNutrient)) {
        continue;
      }
      sessionByDraft.set(s.designRecipeId, s);
    }

    for (const slot of candidateSlots) {
      const session = sessionByDraft.get(slot.designDraftId);
      if (!session) continue;
      const finalized =
        slot.status === 'READY' || slot.status === 'DELIVERED';
      if (!session.planConfirmedAt && !finalized) continue;
      const confirmedAt = (
        session.planConfirmedAt ?? slot.updatedAt
      ).toISOString();
      const prevSnapshot =
        (session.dogContextSnapshot as DogContextFingerprintSnapshot | null) ??
        null;
      const slotOrder = slot.order as any;
      const previousOrderFallback: LegacyOrderComparisonFallback | null =
        !prevSnapshot && slotOrder
          ? {
              targetGoal: slotOrder.targetGoal
                ? String(slotOrder.targetGoal)
                : null,
              needsHealthManagement: Boolean(slotOrder.needsHealthManagement),
              medicalConditions: Array.isArray(slotOrder.medicalConditions)
                ? slotOrder.medicalConditions.map(String)
                : [],
              allergies: Array.isArray(slotOrder.allergies)
                ? slotOrder.allergies.map(String)
                : [],
              allergyText: slotOrder.allergyText ?? null,
              stomachConditions: Array.isArray(slotOrder.stomachConditions)
                ? slotOrder.stomachConditions.map(String)
                : [],
              stomachOther: slotOrder.stomachOther ?? null,
              additionalNotes: slotOrder.additionalNotes ?? null,
              attachmentUrls: normalizeInsightAttachments(slotOrder.attachments),
            }
          : null;
      const diff = diffDogContextSnapshots(
        prevSnapshot,
        input.currentSnapshot,
        confirmedAt,
        previousOrderFallback,
      );
      const storedPlan = session.plan as Record<string, any>;
      const reviewed = await reviewPlanChangeSemantics({
        sourceDraftId: slot.designDraftId,
        planSummary: String(storedPlan?.summary ?? ''),
        hardChanges: diff.hardChanges,
        semanticCandidates: diff.semanticCandidates,
        invokeModel: this.agentProviderConfig
          ? async (systemPrompt, userPayload) => {
              const config = await this.resolveLightweightReviewModelConfig();
              return callDeepSeekJson({
                baseUrl: config.baseUrl,
                model: config.model,
                apiKey: config.apiKey,
                requestTimeoutMs: Math.min(config.requestTimeoutMs || 8000, 8000),
                systemPrompt,
                userPayload,
                temperature: 0.1,
                maxTokens: 400,
                extraBody: { thinking: { type: 'disabled' } },
              });
            }
          : undefined,
      });
      return {
        sourceDraftId: slot.designDraftId,
        sourceOrderId: slot.orderId,
        sourceOrderNo: slot.order?.orderId || slot.orderId,
        recipeName: slot.designDraft?.name || '未命名食谱',
        confirmedAt,
        plan: storedPlan,
        snapshot: prevSnapshot,
        hasSubstantialChange: reviewed.hasSubstantialChange,
        changes: reviewed.changes,
        reviewNote: reviewed.reviewNote,
        semanticReviewed: reviewed.semanticReviewed,
      };
    }
    return null;
  }

  /** 为老客复购差异语义复核选取最轻量的可用模型配置（优先命名/文案用途，兜底全局默认）。 */
  private async resolveLightweightReviewModelConfig() {
    const purposes = ['RECIPE_NAMING', 'RECIPE_COPYWRITING', 'DEFAULT'];
    for (const purpose of purposes) {
      try {
        return await this.agentProviderConfig!.getEnabledDeepSeekRuntimeConfig({
          purpose,
          fallbackToDefault: false,
        });
      } catch {
        // 尝试下一个用途
      }
    }
    return this.agentProviderConfig!.getEnabledDeepSeekRuntimeConfig({
      fallbackToDefault: true,
    });
  }

  /**
   * 给 Agent 的原件地址：完整 URL 直接用；COS key 换成短时签名 URL。
   *
   * 为什么不一律签名：老数据里已经存了公开 URL，重复签名只会多一层参数；
   * 新数据/历史 key 则必须签名，否则模型拿到的是一串无法下载的对象 key。
   */
  private resolveAgentAttachmentUrl(url: string): string {
    if (/^https?:\/\//i.test(url)) {
      return url;
    }
    const cosService = this.cosService as
      | { getSensitiveMediaUrl?: (value: string) => string }
      | undefined;
    if (cosService && typeof cosService.getSensitiveMediaUrl === 'function') {
      return cosService.getSensitiveMediaUrl(url) || url;
    }
    return url;
  }

  /**
   * 设计洞察里的附件 → 短时签名 URL（2026-10-22）。
   *
   * 库里存的是 COS key（老数据可能是公开 URL）。就诊/体检/定制单附件
   * 属于敏感资料，前端不能拿 key 去拼公共地址，所以统一由服务端签发。
   *
   * 未注入 COS（本地/测试/未配置）时**原样返回**；签发失败（返回空串）
   * 也回退原值 —— 旧公开 URL 至少还能直接打开，不能因为签名失败把附件弄丢。
   * 只处理**最新一条**就诊/体检与最近一笔定制单，不动其它字段。
   */
  private signInsightAttachments(insight: DogDesignInsight): DogDesignInsight {
    const cosService = this.cosService;
    if (!cosService || typeof cosService.getSensitiveMediaUrl !== 'function') {
      return insight;
    }
    const sign = (value: string) =>
      cosService.getSensitiveMediaUrl(value) || value;
    const signList = (values: string[]) => values.map(sign);

    return {
      ...insight,
      latestMedicalRecord: insight.latestMedicalRecord
        ? {
            ...insight.latestMedicalRecord,
            attachments: signList(insight.latestMedicalRecord.attachments),
          }
        : null,
      latestCheckupRecord: insight.latestCheckupRecord
        ? {
            ...insight.latestCheckupRecord,
            attachments: signList(insight.latestCheckupRecord.attachments),
          }
        : null,
      customRecipeOrder: insight.customRecipeOrder
        ? {
            ...insight.customRecipeOrder,
            attachments: signList(insight.customRecipeOrder.attachments),
          }
        : null,
    };
  }

  /**
   * 给 Agent 看同订单里**其它**已加入待提交 / 已交付的食谱（2026-11-24）。
   *
   * 一单通常做多份，Agent 只能看到当前草稿时会不知道前面几份做了什么，
   * 容易重复。这里只读同订单的槽位快照，不含当前草稿，也不含仍在编辑的草稿；
   * 返回配方名称、状态、阶段、原料与克数、步骤摘要，供 Agent 做差异化。
   */
  async getOrderRecipesForAgent(
    draftId: string,
    access: RecipeDesignerAccessInput,
  ): Promise<AgentOrderRecipesContext> {
    const draft = (await this.getDraft(draftId, access)) as any;
    const orderUuid = draft?.series?.orderId ?? null;
    if (!orderUuid) {
      return {
        orderNo: null,
        orderQuantity: null,
        recipes: [],
        note: '当前不是订单定制设计，本单没有同订单食谱。',
      };
    }

    const [order, slots] = await Promise.all([
      this.prisma.customRecipeOrder.findUnique({
        where: { id: orderUuid },
        select: { orderId: true, recipeQuantity: true },
      }),
      this.prisma.orderRecipeDesign.findMany({
        where: {
          orderId: orderUuid,
          designDraftId: { not: draftId },
          status: {
            in: [
              OrderRecipeDesignStatus.READY,
              OrderRecipeDesignStatus.DELIVERED,
            ],
          },
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: {
          status: true,
          updatedAt: true,
          designDraft: { select: { updatedAt: true } },
          recipe: {
            select: {
              recipeId: true,
              version: true,
              name: true,
              energyDensityKcalPerKg: true,
              applicableLifeStages: true,
              seriesLifeStage: true,
              productionStepsJson: true,
              items: {
                orderBy: { sortOrder: 'asc' },
                select: {
                  exampleWeight: true,
                  ratioPercent: true,
                  preparationMethod: true,
                  ingredient: { select: { name: true, type: true } },
                  nutritionFood: {
                    select: {
                      displayNameZh: true,
                      name: true,
                      preparationStateLabel: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    const recipes: AgentOrderRecipeSummary[] = [];
    for (const slot of slots as any[]) {
      const recipe = slot?.recipe;
      if (!recipe) continue;

      const items: AgentOrderRecipeSummary['items'] = (
        Array.isArray(recipe.items) ? recipe.items : []
      ).map((item: any) => {
          const weight = Number(item?.exampleWeight);
          const ratio = Number(item?.ratioPercent);
          return {
            name:
              item?.nutritionFood?.displayNameZh ??
              item?.nutritionFood?.name ??
              item?.ingredient?.name ??
              '未命名',
            type: item?.ingredient?.type
              ? String(item.ingredient.type)
              : null,
            weightG: Number.isFinite(weight) ? round2(weight) : null,
            ratioPercent: Number.isFinite(ratio) ? round2(ratio) : null,
            preparationMethod: item?.preparationMethod ?? null,
            nutritionProfileName:
              item?.nutritionFood?.displayNameZh ??
              item?.nutritionFood?.name ??
              null,
            nutritionPreparationState:
              item?.nutritionFood?.preparationStateLabel ?? null,
          };
        },
      );
      const totalWeightG = items.reduce(
        (sum, item) => sum + (item.weightG ?? 0),
        0,
      );
      const steps = this.readDraftProductionSteps(recipe.productionStepsJson)
        .map((step) => String(step.instruction ?? '').trim())
        .filter(Boolean)
        .slice(0, 12);
      const updatedAt = slot.updatedAt ? new Date(slot.updatedAt) : null;
      const draftUpdatedAt = slot.designDraft?.updatedAt
        ? new Date(slot.designDraft.updatedAt)
        : null;
      const energyDensity = Number(recipe.energyDensityKcalPerKg);

      recipes.push({
        status:
          slot.status === OrderRecipeDesignStatus.DELIVERED
            ? 'DELIVERED'
            : 'READY',
        statusLabel:
          slot.status === OrderRecipeDesignStatus.DELIVERED
            ? '已交付'
            : '已加入待提交',
        name: String(recipe.name ?? '未命名食谱'),
        lifeStage: recipe.seriesLifeStage
          ? String(recipe.seriesLifeStage)
          : null,
        applicableLifeStages: Array.isArray(recipe.applicableLifeStages)
          ? recipe.applicableLifeStages.map((value: unknown) => String(value))
          : [],
        submittedAt: toIsoDateTimeText(updatedAt),
        hasNewerEdits: Boolean(
          updatedAt && draftUpdatedAt && draftUpdatedAt > updatedAt,
        ),
        recipeCode: String(recipe.recipeId ?? ''),
        version: Number(recipe.version ?? 1),
        totalWeightG: round2(totalWeightG),
        energyDensityKcalPerKg: Number.isFinite(energyDensity)
          ? energyDensity
          : null,
        items,
        steps,
      });
    }

    return {
      orderNo: order?.orderId ?? null,
      orderQuantity: order?.recipeQuantity ?? null,
      recipes,
    };
  }

  /**
   * 这只狗的历史食谱（Agent 的 `read_dog_recipe_history`，2026-11-30）。
   *
   * 与后台「爱犬信息 · 历史订单食谱」复用同一份 `getDogRecipeHistory`，
   * 保证 AI 和营养师看到的是同一批数据；狗狗按草稿绑定关系取，
   * 不接受外部 dogId，避免模型读错狗。
   */
  async getDogRecipeHistoryForAgent(
    draftId: string,
    access: RecipeDesignerAccessInput,
    limit: number = DEFAULT_DOG_HISTORY_LIMIT,
  ): Promise<AgentDogRecipeHistoryContext> {
    const draft = (await this.getDraft(draftId, access)) as any;
    const series = draft?.series ?? null;
    if (series?.designMode !== 'ORDER' || !series?.orderId) {
      return toAgentDogRecipeHistory({
        dogName: null,
        history: [],
        limit,
      });
    }

    const orderRow = await this.prisma.customRecipeOrder.findUnique({
      where: { id: series.orderId },
      select: { dogId: true },
    });
    const dogId = orderRow?.dogId ?? draft?.customerDogId ?? null;
    if (!dogId) {
      return toAgentDogRecipeHistory({
        dogName: null,
        history: [],
        limit,
      });
    }

    const [dogRow, history] = await Promise.all([
      this.prisma.dog.findUnique({
        where: { id: dogId },
        select: { name: true },
      }),
      this.getDogRecipeHistory(dogId, access),
    ]);

    return toAgentDogRecipeHistory({
      dogName: dogRow?.name ?? null,
      history,
      limit,
    });
  }

  async updateDogDesignNotes(
    dogId: string,
    dto: UpdateDogDesignNotesDto,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (!isInternalRecipeDesignerRole(context)) {
      throw new BadRequestException('仅内部角色可维护爱犬设计备注');
    }

    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: { id: true },
    });
    if (!dog) {
      throw new NotFoundException('爱犬不存在');
    }

    const normalizedInternalDesignNote =
      dto.internalDesignNote === undefined
        ? undefined
        : dto.internalDesignNote == null
          ? null
          : dto.internalDesignNote.trim() || null;

    return this.prisma.dog.update({
      where: { id: dogId },
      data: {
        ...(dto.allergyFoods !== undefined
          ? { allergyFoods: dto.allergyFoods ?? null }
          : {}),
        ...(dto.pickyFoods !== undefined
          ? { pickyFoods: dto.pickyFoods ?? null }
          : {}),
        ...(dto.preferredFoods !== undefined
          ? { preferredFoods: dto.preferredFoods ?? null }
          : {}),
        ...(dto.medicalHistory !== undefined
          ? { medicalHistory: dto.medicalHistory ?? null }
          : {}),
        ...(normalizedInternalDesignNote !== undefined
          ? {
              internalDesignNote: normalizedInternalDesignNote,
              internalDesignNoteUpdatedAt: new Date(),
            }
          : {}),
      },
    });
  }

  async setSeriesReferenceDog(
    seriesId: string,
    referenceDogId: string | null | undefined,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (!isInternalRecipeDesignerRole(context)) {
      throw new BadRequestException('仅内部角色可设置参考爱犬');
    }

    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
      select: { id: true, createdBy: true, designMode: true },
    });
    if (!series || series.createdBy === null) {
      throw new NotFoundException('食谱系列不存在');
    }
    if (!(await this.isSeriesAccessibleByContext(series, context))) {
      throw new NotFoundException('食谱系列不存在');
    }
    // 2026-10-22：订单绑定系列的参考爱犬 = 订单狗狗，从创建那一刻就锁定。
    if (series.designMode === RecipeDesignMode.ORDER) {
      throw new BadRequestException('本单已绑定爱犬，不能更换参考爱犬');
    }

    if (referenceDogId) {
      const dog = await this.prisma.dog.findUnique({
        where: { id: referenceDogId },
        select: { id: true },
      });
      if (!dog) {
        throw new BadRequestException('参考爱犬不存在，请重新选择');
      }
    }

    return this.prisma.recipeSeries.update({
      where: { id: seriesId },
      data: { referenceDogId: referenceDogId ?? null },
    });
  }

  async batchUpdateItemOrder(
    order: Array<{ id: string; sortOrder: number }>,
    access: RecipeDesignerAccessInput,
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (!Array.isArray(order) || order.length === 0) {
      throw new BadRequestException('排序数据不能为空');
    }

    const itemIds = order.map((entry) => entry.id);
    const items = await this.prisma.designRecipeItem.findMany({
      where: { id: { in: itemIds } },
      select: { id: true, designRecipeId: true },
    });
    if (items.length !== itemIds.length) {
      throw new BadRequestException('部分原料不存在，无法保存排序');
    }

    const draftIds = Array.from(
      new Set(items.map((item) => item.designRecipeId)),
    );
    for (const draftId of draftIds) {
      await this.getDraft(draftId, context);
    }

    await this.prisma.$transaction(
      order.map((entry) =>
        this.prisma.designRecipeItem.update({
          where: { id: entry.id },
          data: { sortOrder: entry.sortOrder },
        }),
      ),
    );

    return { updated: order.length };
  }

  /**
   * 这位客户名下还有没有活跃的食谱系列 —— 也就是"用没用过设计器"。
   *
   * W2 用它同时决定两件事：**「我的」页面要不要显示设计器入口**、
   * **能不能继续新建系列**。判定口径必须一致，否则会出现
   * "看得到入口但建不了"或"看不到入口却能建"。
   */
  private async hasCustomerDesignHistory(
    context: ReturnType<typeof normalizeRecipeDesignerAccessContext>,
  ): Promise<boolean> {
    const seriesCount = await this.prisma.recipeSeries.count({
      where: {
        status: RecipeSeriesStatus.ACTIVE,
        deletedAt: null,
        createdBy: context.userId,
      },
    });
    return seriesCount > 0;
  }

  async getCustomerDesignerAccess(access: RecipeDesignerAccessInput) {
    const context = normalizeRecipeDesignerAccessContext(access);
    if (isInternalRecipeDesignerRole(context)) {
      return { isCustomer: false, hasDesignHistory: true };
    }

    return {
      isCustomer: true,
      hasDesignHistory: await this.hasCustomerDesignHistory(context),
    };
  }

  /**
   * 读当前草稿所属产品线系列的 5 个生命阶段明细与样板映射，供 AI 工具 `read_series_stages` 调用。
   */
  async getAgentSeriesStagesContext(
    draftId: string,
    access: RecipeDesignerAccessInput,
  ) {
    const draft = (await this.getDraft(draftId, access)) as any;
    const seriesId = draft?.series?.id ?? draft?.seriesId ?? null;
    if (!seriesId) {
      return {
        seriesId: null,
        seriesName: draft?.name ?? '未命名食谱',
        currentStage: draft?.seriesLifeStage ?? null,
        currentStageLabel: getSeriesLifeStageLabel(draft?.seriesLifeStage),
        recommendedTemplateStage: getRecommendedTemplateStage(
          draft?.seriesLifeStage,
        ),
        recommendedTemplateLabel: getRecommendedTemplateStage(
          draft?.seriesLifeStage,
        )
          ? getSeriesLifeStageLabel(
              getRecommendedTemplateStage(draft?.seriesLifeStage),
            )
          : null,
        templateHint: describeStageTemplateHint(draft?.seriesLifeStage),
        stages: [],
      };
    }

    const insight = await this.getCatalogSeriesInsight(
      seriesId,
      draftId,
      access,
      { includeStageItems: true },
    );
    return {
      seriesId: insight.series.id,
      seriesName: insight.series.name,
      currentStage: insight.currentStage.lifeStage,
      currentStageLabel: insight.currentStage.label,
      recommendedTemplateStage: insight.currentStage.recommendedTemplateStage,
      recommendedTemplateLabel: insight.currentStage.recommendedTemplateLabel,
      templateHint: insight.currentStage.templateHint,
      stages: insight.stages.map((stage) => ({
        lifeStage: stage.lifeStage,
        lifeStageLabel: stage.label,
        status: stage.status,
        statusLabel: stage.statusLabel,
        isCurrent: stage.lifeStage === insight.currentStage.lifeStage,
        isRecommendedTemplate: stage.isRecommendedTemplate,
        draftId: stage.draftId,
        itemCount: stage.itemCount,
        foodCount: stage.foodCount,
        supplementCount: stage.supplementCount,
        topFoods: stage.topFoods,
        items: stage.items ?? [],
        confirmedPlan: stage.confirmedPlan ?? null,
      })),
      taxonomy: insight.taxonomy,
    };
  }

  /**
   * 产品线编辑页右侧「系列与定位信息」面板聚合接口（一次请求拉齐：
   * 当前阶段置顶方案 + 5 阶段进度与推荐样板 + 需求分类与同类主蛋白对照 + 健康标签）。
   */
  async getCatalogSeriesInsight(
    seriesId: string,
    draftId: string | undefined,
    access: RecipeDesignerAccessInput,
    options?: { includeStageItems?: boolean },
  ) {
    const context = normalizeRecipeDesignerAccessContext(access);
    const series = await this.prisma.recipeSeries.findUnique({
      where: { id: seriesId },
      select: {
        id: true,
        name: true,
        createdBy: true,
        designMode: true,
        businessStatus: true,
        referenceDogId: true,
        targetHealthTags: true,
        sellingPoint: true,
        coverImageUrl: true,
        status: true,
        deletedAt: true,
      },
    });
    if (
      !series ||
      series.status !== RecipeSeriesStatus.ACTIVE ||
      series.deletedAt ||
      !(await this.isSeriesAccessibleByContext(series, context))
    ) {
      throw new NotFoundException('食谱系列不存在');
    }

    const [drafts, recipes] = await Promise.all([
      this.prisma.designRecipe.findMany({
        where: { seriesId },
        orderBy: [{ updatedAt: 'desc' }],
        select: {
          id: true,
          name: true,
          seriesLifeStage: true,
          fediafDogScenario: true,
          status: true,
          publishedRecipeId: true,
          updatedAt: true,
          totalWeightG: true,
          isCompliant: true,
          clinicalPlanJson: true,
          clinicalPlanUpdatedAt: true,
          clinicalPlanClearedAt: true,
          items: {
            orderBy: { sortOrder: 'asc' },
            select: {
              weightG: true,
              ratioPercent: true,
              preparationMethod: true,
              ingredient: { select: { name: true, type: true } },
              nutritionFood: {
                select: {
                  displayNameZh: true,
                  name: true,
                  preparationState: true,
                  category: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.recipe.findMany({
        where: { seriesId },
        orderBy: [{ updatedAt: 'desc' }],
        select: {
          id: true,
          recipeId: true,
          name: true,
          seriesLifeStage: true,
          status: true,
          updatedAt: true,
          items: {
            orderBy: { sortOrder: 'asc' },
            select: {
              exampleWeight: true,
              ratioPercent: true,
              preparationMethod: true,
              ingredient: { select: { name: true, type: true } },
              nutritionFood: {
                select: {
                  displayNameZh: true,
                  name: true,
                  preparationState: true,
                  category: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const currentDraft = draftId
      ? drafts.find((row) => row.id === draftId) ?? null
      : null;
    const currentLifeStage =
      currentDraft?.seriesLifeStage ??
      (currentDraft?.fediafDogScenario
        ? mapScenarioToSeriesLifeStage(currentDraft.fediafDogScenario)
        : null);

    // 读取各草稿最新 AI 会话方案（用于：当前阶段置顶方案 + 同系列其他阶段已确认方案标记）
    const draftIds = drafts.map((row) => row.id);
    const sessionsByDraftId = new Map<
      string,
      {
        plan: Record<string, any> | null;
        planConfirmedAt: Date | null;
        citationAudit?: unknown;
      }
    >();
    if (
      draftIds.length > 0 &&
      typeof this.prisma.recipeDesignAgentSession?.findMany === 'function'
    ) {
      try {
        const sessions = await this.prisma.recipeDesignAgentSession.findMany({
          where: { designRecipeId: { in: draftIds } },
          orderBy: { startedAt: 'desc' },
          select: {
            designRecipeId: true,
            plan: true,
            planConfirmedAt: true,
            citationAudit: true,
          },
        });
        for (const row of sessions) {
          if (sessionsByDraftId.has(row.designRecipeId)) continue;
          sessionsByDraftId.set(row.designRecipeId, {
            plan: (row.plan as Record<string, any> | null) ?? null,
            planConfirmedAt: row.planConfirmedAt ?? null,
            citationAudit: row.citationAudit ?? undefined,
          });
        }
      } catch {
        // 忽略会话读取失败，不影响洞察面板基础展示
      }
    }

    const toActivePlan = (
      entry:
        | {
            plan: Record<string, any> | null;
            planConfirmedAt: Date | null;
            citationAudit?: unknown;
          }
        | undefined,
    ): DogDesignInsight['activeNutritionPlan'] => {
      const rawPlan = entry?.plan;
      if (!rawPlan || typeof rawPlan !== 'object' || !rawPlan.summary) {
        return null;
      }
      const constraints = Array.isArray(rawPlan.constraints)
        ? rawPlan.constraints
        : [];
      const nonNutrient = Array.isArray(rawPlan.nonNutrient)
        ? rawPlan.nonNutrient
        : [];
      if (
        !entry?.planConfirmedAt &&
        rawPlan.pendingRevision &&
        constraints.length === 0 &&
        nonNutrient.length === 0
      ) {
        return null;
      }
      return {
        summary: String(rawPlan.summary),
        rationale:
          typeof rawPlan.rationale === 'string' ? rawPlan.rationale : null,
        constraints,
        nonNutrient,
        confirmedAt: entry?.planConfirmedAt
          ? entry.planConfirmedAt.toISOString()
          : null,
        ...(entry?.citationAudit ? { citationAudit: entry.citationAudit } : {}),
        inheritedFrom:
          rawPlan.inheritedFrom && typeof rawPlan.inheritedFrom === 'object'
            ? {
                draftId: String(rawPlan.inheritedFrom.draftId ?? ''),
                name: String(rawPlan.inheritedFrom.name ?? ''),
                confirmedAt: String(rawPlan.inheritedFrom.confirmedAt ?? ''),
              }
            : null,
      };
    };

    const resolveDraftActivePlan = (
      targetDraftId: string | null | undefined,
    ): DogDesignInsight['activeNutritionPlan'] => {
      if (!targetDraftId) return null;
      const draftRow = drafts.find((row) => row.id === targetDraftId);
      if (draftRow) {
        const state = resolveDraftClinicalPlanState(draftRow as any);
        if (state === 'ACTIVE') {
          const rawPlan = (draftRow as any).clinicalPlanJson as Record<
            string,
            any
          >;
          const confirmedAt =
            typeof rawPlan?.confirmedAt === 'string' && rawPlan.confirmedAt
              ? new Date(rawPlan.confirmedAt)
              : ((draftRow as any).clinicalPlanUpdatedAt ?? new Date());
          return toActivePlan({
            plan: rawPlan,
            planConfirmedAt: confirmedAt,
          });
        }
        if (state === 'CLEARED') {
          return null;
        }
      }
      return toActivePlan(sessionsByDraftId.get(targetDraftId));
    };

    const activeNutritionPlan = resolveDraftActivePlan(draftId);

    const recommendedTemplateStage =
      getRecommendedTemplateStage(currentLifeStage);

    const resolveStageStatusLabel = (status: string): string => {
      if (status === 'PUBLISHED') return '已发布';
      if (status === 'STAGED') return '已入仓待发';
      if (status === 'NEEDS_REPUBLISH') return '有改动待重发';
      if (status === 'DRAFT') return '草稿中';
      return '空白';
    };

    const stages = CATALOG_STAGE_DESIGN_ORDER.map((lifeStage) => {
      const stageDrafts = drafts.filter(
        (row) =>
          (row.seriesLifeStage ??
            mapScenarioToSeriesLifeStage(row.fediafDogScenario)) === lifeStage,
      );
      const editableDraft =
        stageDrafts.find((row) => row.status !== DesignRecipeStatus.PUBLISHED) ??
        stageDrafts[0] ??
        null;
      const stageRecipes = recipes.filter(
        (row) => row.seriesLifeStage === lifeStage,
      );
      const liveRecipe =
        stageRecipes.find((row) => row.status === RecipeStatus.PUBLIC) ?? null;
      const stagedRecipe =
        stageRecipes.find((row) => row.status === RecipeStatus.DRAFT) ?? null;

      let status = 'EMPTY';
      if (liveRecipe) {
        status =
          editableDraft &&
          editableDraft.status !== DesignRecipeStatus.PUBLISHED &&
          editableDraft.items.length > 0
            ? 'NEEDS_REPUBLISH'
            : 'PUBLISHED';
      } else if (stagedRecipe) {
        status = 'STAGED';
      } else if (editableDraft && editableDraft.items.length > 0) {
        status = 'DRAFT';
      }

      const sourceItems =
        editableDraft && editableDraft.items.length > 0
          ? editableDraft.items
          : liveRecipe?.items ?? stagedRecipe?.items ?? [];
      const foodItems = sourceItems.filter((item: any) => {
        const type = String(item.ingredient?.type ?? '').toUpperCase();
        const cat = String(item.nutritionFood?.category ?? '').toUpperCase();
        return type !== 'SUPPLEMENT' && cat !== 'SUPPLEMENT';
      });
      const supplementItems = sourceItems.filter((item: any) => {
        const type = String(item.ingredient?.type ?? '').toUpperCase();
        const cat = String(item.nutritionFood?.category ?? '').toUpperCase();
        return type === 'SUPPLEMENT' || cat === 'SUPPLEMENT';
      });

      const totalFoodWeight = foodItems.reduce(
        (sum: number, item: any) =>
          sum + Math.max(0, Number(item.weightG ?? item.exampleWeight ?? 0)),
        0,
      );
      const topFoods = [...foodItems]
        .sort(
          (a: any, b: any) =>
            Number(b.weightG ?? b.exampleWeight ?? 0) -
            Number(a.weightG ?? a.exampleWeight ?? 0),
        )
        .slice(0, 4)
        .map((item: any) =>
          String(
            item.ingredient?.name ||
              item.nutritionFood?.displayNameZh ||
              item.nutritionFood?.name ||
              '',
          ).trim(),
        )
        .filter(Boolean);

      const stagePlan = editableDraft
        ? resolveDraftActivePlan(editableDraft.id)
        : null;
      const confirmedPlan =
        stagePlan && stagePlan.confirmedAt ? stagePlan : null;

      return {
        lifeStage,
        label: getSeriesLifeStageLabel(lifeStage),
        status,
        statusLabel: resolveStageStatusLabel(status),
        draftId: editableDraft?.id ?? null,
        publishedRecipeId: liveRecipe?.recipeId ?? stagedRecipe?.recipeId ?? null,
        itemCount: sourceItems.length,
        foodCount: foodItems.length,
        supplementCount: supplementItems.length,
        isCompliant: editableDraft?.isCompliant ?? null,
        updatedAt:
          editableDraft?.updatedAt?.toISOString?.() ??
          liveRecipe?.updatedAt?.toISOString?.() ??
          null,
        topFoods,
        isRecommendedTemplate: lifeStage === recommendedTemplateStage,
        hasConfirmedPlan: Boolean(confirmedPlan),
        confirmedPlan: confirmedPlan
          ? {
              summary: confirmedPlan.summary,
              constraintCount: confirmedPlan.constraints.length,
              nonNutrientCount: confirmedPlan.nonNutrient.length,
              constraints: confirmedPlan.constraints,
              nonNutrient: confirmedPlan.nonNutrient,
            }
          : null,
        ...(options?.includeStageItems
          ? {
              items: sourceItems.map((item: any) => {
                const weight = Number(item.weightG ?? item.exampleWeight ?? 0);
                const isSupp =
                  String(item.ingredient?.type ?? '').toUpperCase() ===
                    'SUPPLEMENT' ||
                  String(item.nutritionFood?.category ?? '').toUpperCase() ===
                    'SUPPLEMENT';
                return {
                  name: String(
                    item.ingredient?.name ||
                      item.nutritionFood?.displayNameZh ||
                      item.nutritionFood?.name ||
                      '',
                  ).trim(),
                  type: isSupp ? 'SUPPLEMENT' : 'FOOD',
                  weightG: round2(weight),
                  ratioPercent:
                    !isSupp && totalFoodWeight > 0
                      ? round2((weight / totalFoodWeight) * 100)
                      : null,
                  preparationState: item.nutritionFood?.preparationState ?? null,
                  preparationMethod: item.preparationMethod ?? null,
                };
              }),
            }
          : {}),
      };
    });

    const catalogPort = new RecipeCatalogPort(this.prisma);
    const taxonomy = await catalogPort.getSeriesShelfContext(series.id, {
      useEffectiveTaxonomy: true,
    });

    // 解析目标健康标签中文名称
    let healthTagNames: string[] = [];
    const tagIds = Array.isArray(series.targetHealthTags)
      ? series.targetHealthTags.filter(Boolean)
      : [];
    if (
      tagIds.length > 0 &&
      typeof this.prisma.recipeHealthTag?.findMany === 'function'
    ) {
      try {
        const tagRows = await this.prisma.recipeHealthTag.findMany({
          where: { id: { in: tagIds } },
          select: { id: true, name: true },
        });
        const tagMap = new Map(tagRows.map((row) => [row.id, row.name]));
        healthTagNames = tagIds.map((id) => tagMap.get(id) ?? id);
      } catch {
        healthTagNames = tagIds;
      }
    }

    return {
      series: {
        id: series.id,
        name: series.name,
        businessStatus: String(series.businessStatus),
        businessStatusLabel:
          RECIPE_SERIES_BUSINESS_STATUS_LABELS[series.businessStatus] ??
          String(series.businessStatus),
        referenceDogId: series.referenceDogId ?? null,
        targetHealthTags: tagIds,
        healthTagNames,
        hasCover: Boolean(series.coverImageUrl),
        hasSellingPoint: Boolean(series.sellingPoint),
      },
      currentStage: {
        lifeStage: currentLifeStage,
        label: getSeriesLifeStageLabel(currentLifeStage),
        recommendedTemplateStage,
        recommendedTemplateLabel: recommendedTemplateStage
          ? getSeriesLifeStageLabel(recommendedTemplateStage)
          : null,
        templateHint: describeStageTemplateHint(currentLifeStage),
      },
      stages,
      activeNutritionPlan,
      taxonomy,
    };
  }

  private findAssessedRatio(
    assessment: DesignRecipeAssessmentResult,
    itemId: string,
  ): number {
    const item = assessment.items.find((candidate) => candidate.id === itemId);

    if (!item) {
      throw new BadRequestException(
        `配方明细 ${itemId} 未出现在评估结果中，无法发布正式食谱`,
      );
    }

    return item.ratioPercent;
  }

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}

// ---------- 健康标签派生辅助函数 ----------

/** 由犬档案推导知识检索标签与关键词 */
export function deriveKnowledgeTags(profile: {
  lifeStageLabel: string | null;
  ageMonths: number | null;
  bcsScore: number | null;
  currentWeightKg: number;
  weightTrend: Array<{ date: string; weightKg: number }>;
  medicalHistory: string | null;
  /**
   * 过敏原（2026-10-04 第四期补）。
   *
   * 改造前这里**完全没有读过敏** —— historyText 只拼了
   * medicalHistory + checkups + medicalRecords 三样。
   * 后果：一只**只有**"对鸡肉过敏"这一条健康信息的狗，
   * 在配方生成时不会产生 food-allergy 标签，
   * 于是知识库里那三条最关键的过敏知识永远不会被引用：
   *   skin-003 饮食排除试验：诊断食物不良反应的金标准方法
   *   skin-004 排除试验期间的严格管理：零食、药物与饮食日记
   *   skin-005 犬猫常见致敏食物成分
   *
   * 对照：AI 健康分析（第七期）早就读了过敏
   * （health-analysis.service.ts 的 408-409 行），只有配方这一路漏了。
   */
  allergyFoods?: string | null;
  /** 健康标签的人工修正（第八期） */
  healthTagOverrides?: { added?: string[]; removed?: string[] };
  checkups: Array<{
    findings: string | null;
    /** 化验数据（2026-10-02 独立成栏）：肌酐/蛋白尿这类关键词在里面 */
    labValues?: string | null;
    recommendations: string | null;
  }>;
  medicalRecords: Array<{
    diagnosis: string | null;
    chiefComplaint: string | null;
    /** 这次就诊做的化验（2026-10-02 新增）：肌酐/蛋白尿这类关键词在里面 */
    labValues?: string | null;
  }>;
}): { tags: string[]; keywords: string[] } {
  const tags = new Set<string>();
  const keywords: string[] = [];

  // 生命阶段
  const stageText = profile.lifeStageLabel ?? '';
  if (/幼犬|14 周/.test(stageText)) {
    tags.add('puppy');
    tags.add('growth');
  }
  if (profile.ageMonths !== null && profile.ageMonths >= 84) {
    tags.add('senior');
    tags.add('geriatric');
  }

  // 体况
  if (profile.bcsScore !== null) {
    if (profile.bcsScore >= 7) {
      tags.add('overweight');
      tags.add('obese');
      keywords.push('减重', '体重管理');
    } else if (profile.bcsScore <= 3) {
      tags.add('underweight');
      keywords.push('增重', '体重管理');
    }
  }
  if (profile.weightTrend.length >= 2) {
    const first = profile.weightTrend[0].weightKg;
    const last = profile.weightTrend[profile.weightTrend.length - 1].weightKg;
    if (first > 0 && last > 0) {
      const changeRatio = (last - first) / first;
      if (changeRatio <= -0.05) {
        tags.add('weight-loss');
        keywords.push('体重下降');
      } else if (changeRatio >= 0.05) {
        tags.add('weight-gain');
        keywords.push('体重上升');
      }
    }
  }

  // ── 过敏原 → food-allergy 标签（2026-10-04 第四期补）──────────
  //
  // 必须**单独判**，不能塞进下面的 historyText 正则里：
  // 那只狗的健康信息可能只有"对鸡肉过敏"这一条，
  // 而 historyText 里根本没有它。
  //
  // 有了这个标签，知识库的 skin-003 / skin-004 / skin-005
  // （排除性饮食试验、试验期严格管理、常见致敏成分）才会被 AI 引用。
  const allergyTerms = splitAllergyKeywords(profile.allergyFoods);
  if (allergyTerms.length > 0) {
    tags.add('food-allergy');
    tags.add('skin');
    // 把过敏原本身也作为检索关键词，让知识库能按具体食材命中
    keywords.push('食物过敏', '排除性饮食试验', ...allergyTerms.slice(0, 8));
  }

  // 病史 / 体检 / 病历关键词
  const historyText = [
    profile.medicalHistory ?? '',
    ...profile.checkups.map(
      (item: any) =>
        `${item.findings ?? ''} ${item.labValues ?? ''} ${item.recommendations ?? ''} ${item.notes ?? ''}`,
    ),
    ...profile.medicalRecords.map(
      (item: any) =>
        `${item.diagnosis ?? ''} ${item.chiefComplaint ?? ''} ${item.labValues ?? ''} ${item.treatment ?? ''} ${item.notes ?? ''}`,
    ),
  ].join(' ');

  if (/肾|蛋白尿|肾衰|creatinine|肌酐/i.test(historyText)) {
    tags.add('ckd');
    tags.add('renal');
    tags.add('kidney');
    keywords.push('肾病', '磷');
  }
  if (/胰腺|胰炎|高脂|甘油三酯|血脂/i.test(historyText)) {
    tags.add('pancreatitis');
    tags.add('hyperlipidemia');
    tags.add('low-fat');
    keywords.push('低脂', '胰腺炎');
  }
  if (/肠|IBD|炎症性肠病|腹泻|便血|结肠炎|呕吐/i.test(historyText)) {
    tags.add('ibd');
    tags.add('cie');
    tags.add('gi');
    keywords.push('肠道', '消化');
  }
  if (/皮肤|瘙痒|过敏|掉毛|被毛|脱毛|湿疹/i.test(historyText)) {
    tags.add('skin');
    tags.add('food-allergy');
    tags.add('coat');
    keywords.push('皮肤', '过敏');
  }
  if (/结石|尿石|膀胱|尿路|结晶/i.test(historyText)) {
    tags.add('urolith');
    tags.add('urinary');
    keywords.push('结石', '泌尿');
  }
  if (/糖尿|血糖|胰岛素/i.test(historyText)) {
    tags.add('diabetes');
    tags.add('diabetic');
    tags.add('endocrine');
    keywords.push('糖尿病', '血糖', '降糖');
  }
  if (/甲减|甲状腺功能减退|甲状腺|甲亢|甲状腺功能亢进/i.test(historyText)) {
    tags.add('thyroid');
    tags.add('endocrine');
    keywords.push('甲减', '甲亢', '甲状腺');
  }
  if (
    /肝|肝硬化|肝炎|肝硬化|门体分流|肝衰|肝性脑病|肝脂质|脂肪肝|铜中毒|胆管炎/i.test(
      historyText,
    )
  ) {
    tags.add('hepatic');
    tags.add('liver');
    keywords.push('肝脏', '肝病', '肝');
  }
  if (
    /心|心脏|心衰|充血性心衰|心肌病|瓣膜|心血管|心功能不全/i.test(historyText)
  ) {
    tags.add('cardio');
    tags.add('cardiac');
    tags.add('heart');
    keywords.push('心脏', '心衰', '心血管');
  }
  if (
    /关节|骨关节炎|关节炎|骨科|髌骨|十字韧带|髋关节|退行性关节/i.test(
      historyText,
    )
  ) {
    tags.add('ortho');
    tags.add('arthritis');
    tags.add('joint');
    keywords.push('骨关节炎', '关节', '骨科');
  }
  if (/癌|肿瘤|淋巴瘤|肉瘤|癌症|恶性/i.test(historyText)) {
    tags.add('onco');
    tags.add('cancer');
    tags.add('tumor');
    keywords.push('癌症', '肿瘤', '癌');
  }
  if (/认知|痴呆|脑老化|脑衰弱|记忆|认知功能障碍/i.test(historyText)) {
    tags.add('neuro');
    tags.add('cognitive');
    tags.add('cds');
    keywords.push('认知', '脑老化', '记忆');
  }
  if (/牙|牙周|牙龈|口腔|牙齿|牙结石|口炎/i.test(historyText)) {
    tags.add('dental');
    tags.add('periodontal');
    tags.add('oral');
    keywords.push('口腔', '牙周', '牙龈');
  }
  if (/妊娠|怀孕|哺乳|产仔|发情|配种|待产|繁殖/i.test(historyText)) {
    tags.add('repro');
    tags.add('pregnant');
    tags.add('lactating');
    keywords.push('妊娠', '哺乳', '繁殖');
  }
  if (/贫血|缺铁|血细胞|红细胞|造血|血液学/i.test(historyText)) {
    tags.add('hemo');
    tags.add('anemia');
    tags.add('blood');
    keywords.push('贫血', '造血', '血液');
  }

  // 危重症/营养支持：作为支持性领域，可与疾病领域叠加，不加入下方兜底排除
  if (/危重|重症|病危|住院|恶病质|严重营养不良/i.test(historyText)) {
    tags.add('critical');
    tags.add('hospitalized');
    keywords.push('危重症', '营养支持', '住院');
  }

  // 食品安全：自制鲜食对每一只狗都适用（存放、复热、生食、霉变），
  // 因此无条件命中，不做疾病/阶段判断。
  //
  // 2026-09-30 修复：此前 SAFE 领域的 7 条知识标签为 safe / food-safety /
  // foodborne / all，而本函数从不产出这些标签，关键词路径也全部落空——
  // 结果这 7 条从未进入过任何一次 AI 提示词。现在补上。
  tags.add('safe');
  tags.add('food-safety');

  // 健康管理三个新领域的检索标签（2026-10-01）。
  //
  // 疫苗、分诊、就医时机对**每一只狗**都成立，所以无条件产出；
  // 化验解读只在真的有检查记录时才需要。
  //
  // 这些标签会让免疫/化验/就医时机三个领域的条目进入检索结果，
  // 但**食谱设计侧看不到它们** —— buildPromptContext 的 purpose 会把这三个
  // 领域整体排除（它们对配方没有输入价值，放进去只会占名额）。
  tags.add('vaccine');
  tags.add('immune');
  tags.add('prevention');
  tags.add('clinical');
  tags.add('red-flag');
  if (profile.checkups.length > 0 || profile.medicalRecords.length > 0) {
    tags.add('lab');
  }

  // 通用成年犬营养维护：无疾病/特殊阶段标签时兜底命中，保证健康成犬也有权威条目可引用
  if (
    ![
      'ckd',
      'pancreatitis',
      'ibd',
      'skin',
      'urolith',
      'diabetes',
      'thyroid',
      'endocrine',
      'hepatic',
      'liver',
      'cardio',
      'cardiac',
      'heart',
      'ortho',
      'arthritis',
      'joint',
      'onco',
      'cancer',
      'tumor',
      'neuro',
      'cognitive',
      'cds',
      'dental',
      'periodontal',
      'oral',
      'repro',
      'pregnant',
      'lactating',
      'hemo',
      'anemia',
      'blood',
    ].some((tag) => tags.has(tag)) &&
    !tags.has('puppy') &&
    !tags.has('growth') &&
    !tags.has('senior') &&
    !tags.has('geriatric') &&
    profile.ageMonths !== null &&
    profile.ageMonths >= 12
  ) {
    tags.add('general');
    tags.add('adult');
    keywords.push('成年犬', '维持期');
  }

  // 人工修正（第八期）：营养师发现系统猜错了，可以在后台改。
  // 放在最后一步，保证"人工改的"覆盖"系统猜的"。
  const overrides = profile.healthTagOverrides || {};
  for (const tag of overrides.removed || []) {
    tags.delete(String(tag).trim().toLowerCase());
  }
  for (const tag of overrides.added || []) {
    const normalized = String(tag).trim().toLowerCase();
    if (normalized) {
      tags.add(normalized);
    }
  }

  return { tags: [...tags], keywords };
}

/**
 * 解析数据库里的人工修正 JSON。
 *
 * 容错：字段缺失、类型不对、混进非字符串，一律忽略而不是抛错 ——
 * 这是纠错用的辅助数据，不该因为它长得不对就让配方设计整个失败。
 */
export function parseHealthTagOverrides(value: unknown): {
  added: string[];
  removed: string[];
} {
  const source = (value && typeof value === 'object' ? value : {}) as Record<
    string,
    unknown
  >;
  const toStringList = (input: unknown): string[] => {
    if (!Array.isArray(input)) return [];
    return Array.from(
      new Set(
        input
          .map((item) =>
            String(item ?? '')
              .trim()
              .toLowerCase(),
          )
          .filter(Boolean),
      ),
    ).slice(0, 40);
  };
  return {
    added: toStringList(source.added),
    removed: toStringList(source.removed),
  };
}

/** 统一成 yyyy-mm-dd；空值返回 null。 */
function toIsoDateText(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** 统一成完整 ISO 时间；空值返回 null。 */
function toIsoDateTimeText(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/** 生日 → 月龄（按自然月，未到生日当天不算一个月）。 */
function monthsSince(
  birthday: Date | string | null | undefined,
): number | null {
  if (!birthday) return null;
  const date = birthday instanceof Date ? birthday : new Date(birthday);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  let months =
    (now.getFullYear() - date.getFullYear()) * 12 +
    (now.getMonth() - date.getMonth());
  if (now.getDate() < date.getDate()) months -= 1;
  return Math.max(0, months);
}

/** 重量/配比保留两位小数，避免长浮点进模型上下文。 */
function round2(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 100) / 100;
}

/** 营养值最多保留 6 位小数，避免 0.020000000000000018 这类噪声进上下文。 */
function roundNutritionValue(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 1e6) / 1e6;
}

function nutritionBasisLabel(rawBasisType: string | null): string {
  switch (rawBasisType) {
    case 'PER_100_G':
      return '每 100 克';
    case 'PER_1_G':
      return '每 1 克（已换算为每 100 克）';
    case 'PER_100_ML':
      return '每 100 毫升（已按密度换算为每 100 克）';
    case 'PER_1_ML':
      return '每 1 毫升（已按密度换算为每 100 克）';
    case 'PER_SERVING':
      return '每份（已按份重换算为每 100 克）';
    default:
      return '基准未知';
  }
}

/** 体积/份装档案只有在密度/份重齐全时才能换算成每 100 克。 */
function canReadPer100g(
  profile: NutritionProfile | null,
  rawBasisType: string | null,
): boolean {
  if (!profile || !rawBasisType) return false;
  if (rawBasisType === 'PER_100_G' || rawBasisType === 'PER_1_G') return true;
  const meta = (profile as { meta?: Record<string, unknown> }).meta ?? {};
  const density = Number(meta.densityGPerMl);
  const servingWeight = Number(meta.servingWeightG);
  if (rawBasisType === 'PER_100_ML' || rawBasisType === 'PER_1_ML') {
    return Number.isFinite(density) && density > 0;
  }
  if (rawBasisType === 'PER_SERVING') {
    return Number.isFinite(servingWeight) && servingWeight > 0;
  }
  return false;
}
