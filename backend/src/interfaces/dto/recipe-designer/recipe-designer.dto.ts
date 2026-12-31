import { Transform, Type } from 'class-transformer';
import { IsPreparationMethodContentLength } from '../recipes/preparation-method-content.validator';

import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PRODUCTION_STEP_LIMITS } from '../../../domain/recipe-designer/production-steps';
import {
  RECIPE_DESIGNER_SERIES_ISSUE_FILTERS,
  RECIPE_DESIGNER_SERIES_SORT_OPTIONS,
  type RecipeDesignerSeriesIssueFilter,
  type RecipeDesignerSeriesSortBy,
} from '../../../domain/recipe-designer/series-workbench-meta';
import { ORDERED_RECIPE_SERIES_LIFE_STAGES } from '../../../domain/recipe/recipe-series';

/**
 * 产品线分阶段发布允许配置的生命阶段代码（2026-10-22）。
 * 与设计器阶段、`RecipeSeriesLifeStage` 完全一致，避免前端自造代码。
 */
const parseOptionalBooleanQuery = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return value;
};

export const RECIPE_SERIES_RELEASE_STAGE_CODES = [
  ...ORDERED_RECIPE_SERIES_LIFE_STAGES,
];

export const RECIPE_DESIGNER_SCENARIOS = [
  'EARLY_GROWTH_REPRODUCTION',
  'REPRODUCTION',
  'LATE_GROWTH',
  'ADULT_MER_110',
  'ADULT_MER_95',
] as const;

export const ASSESSMENT_EXPRESSION_BASES = [
  'PER_1000_KCAL_ME',
  'PER_MJ_ME',
  'PER_100G_DRY_MATTER',
  'RATIO',
] as const;

export type RecipeDesignerScenario = (typeof RECIPE_DESIGNER_SCENARIOS)[number];
export type AssessmentExpressionBasisDto =
  (typeof ASSESSMENT_EXPRESSION_BASES)[number];

export const RECIPE_DESIGNER_SERIES_STATUS_FILTERS = [
  'DRAFT',
  'PUBLIC',
  'PRIVATE_CUSTOM',
] as const;

export const RECIPE_DESIGNER_DESIGN_MODES = ['CATALOG', 'ORDER'] as const;

export type RecipeDesignerSeriesStatusFilter =
  (typeof RECIPE_DESIGNER_SERIES_STATUS_FILTERS)[number];

export const RECIPE_DESIGNER_SERIES_STAGE_STATUSES = [
  'NOT_DESIGNED',
  'MODIFIED',
  'SUBMITTED',
  'PUBLISHED',
  'PRIVATE_CUSTOM',
] as const;

export type RecipeDesignerSeriesStageStatus =
  (typeof RECIPE_DESIGNER_SERIES_STAGE_STATUSES)[number];

/** 订单设计模板来源：橱窗食谱 / 私密定制食谱 / 两者都要。 */
export const RECIPE_TEMPLATE_KINDS = ['ALL', 'CATALOG', 'CUSTOM'] as const;

export type RecipeTemplateKind = (typeof RECIPE_TEMPLATE_KINDS)[number];

export class ListRecipeTemplatesDto {
  @IsOptional()
  @IsString()
  keyword?: string;

  @IsOptional()
  @IsIn(RECIPE_TEMPLATE_KINDS)
  kind?: RecipeTemplateKind;
}

/**
 * 订单绑定食谱设计（2026-10-22 · Task 3）：从已有食谱模板创建订单草稿。
 */
export class CreateOrderDesignFromTemplateDto {
  /** 模板食谱版本行主键 `recipe.id` */
  @IsString()
  sourceRecipeId!: string;

  /** 可选自定义名称；不填则用「{狗名}定制 · {模板名}」 */
  @IsOptional()
  @IsString()
  name?: string;
}

/**
 * 订单绑定食谱设计（2026-10-30）：把这一份设计的生命阶段换成另一个。
 *
 * 与产品线的 `CreateRecipeSeriesStageDraftDto` 用同一套情境代码；
 * 订单定制是原地换阶段（原料不动），不是另开一份阶段草稿。
 */
export class SwitchOrderDesignStageDto {
  @IsIn(RECIPE_DESIGNER_SCENARIOS)
  scenario!: RecipeDesignerScenario;
}

export class ListRecipeDesignerSeriesDto {
  @IsOptional()
  @IsIn(RECIPE_DESIGNER_SERIES_STATUS_FILTERS)
  status?: RecipeDesignerSeriesStatusFilter;

  /** 列表上下文：默认产品线；ORDER = 订单定制食谱 */
  @IsOptional()
  @IsIn(RECIPE_DESIGNER_DESIGN_MODES)
  designMode?: (typeof RECIPE_DESIGNER_DESIGN_MODES)[number];

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(50)
  pageSize?: number;

  /**
   * 只看「有发布草稿」的系列（2026-11-08）。
   *
   * 下推到 where / count，避免前端只过滤当前页导致分页总数不对。
   */
  @IsOptional()
  @Transform(parseOptionalBooleanQuery)
  @IsBoolean()
  hasReleaseDraft?: boolean;

  /** 商城产品线视图排除历史私人定制（2026-12-09 管理员列表升级） */
  @IsOptional()
  @Transform(parseOptionalBooleanQuery)
  @IsBoolean()
  excludePrivateCustom?: boolean;

  /** 按需求分类节点筛选；传 UNCLASSIFIED 表示筛选未归类系列 */
  @IsOptional()
  @IsString()
  taxonomyNodeId?: string;

  /** 管理员资料完整度 / 待更新快捷筛选 */
  @IsOptional()
  @IsIn(RECIPE_DESIGNER_SERIES_ISSUE_FILTERS)
  issueFilter?: RecipeDesignerSeriesIssueFilter;

  /** 排序方式：默认上架优先，再按首版时间降序 */
  @IsOptional()
  @IsIn(RECIPE_DESIGNER_SERIES_SORT_OPTIONS)
  sortBy?: RecipeDesignerSeriesSortBy;

  /** 是否附带管理员顶部待办汇总数字 */
  @IsOptional()
  @Transform(parseOptionalBooleanQuery)
  @IsBoolean()
  includeSummary?: boolean;
}

export class CreateRecipeSeriesDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsIn(RECIPE_DESIGNER_SCENARIOS)
  scenario?: RecipeDesignerScenario;

  @IsOptional()
  @IsString()
  dogId?: string;

  @IsOptional()
  @IsString()
  referenceDogId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  taxonomyNodeIds?: string[];
}

export const PRIVATE_RECIPE_SNAPSHOT_TARGETS = ['ORDER', 'DIY'] as const;

export type PrivateRecipeSnapshotTarget =
  (typeof PRIVATE_RECIPE_SNAPSHOT_TARGETS)[number];

export class CreatePrivateRecipeSnapshotDto {
  @IsIn(PRIVATE_RECIPE_SNAPSHOT_TARGETS)
  target!: PrivateRecipeSnapshotTarget;
}

export class RenameRecipeSeriesDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}

export class DeleteRecipeSeriesDto {
  @IsString()
  confirmName!: string;

  @IsBoolean()
  confirmUserVisibleRemoval!: boolean;
}

export class DiscardEmptyRecipeSeriesDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  expectedInitialName?: string;
}

export class SetRecipeSeriesReferenceDogDto {
  @IsOptional()
  @IsString()
  referenceDogId?: string | null;
}

export class UpdateDogDesignNotesDto {
  @IsOptional()
  @IsString()
  allergyFoods?: string | null;

  @IsOptional()
  @IsString()
  pickyFoods?: string | null;

  @IsOptional()
  @IsString()
  preferredFoods?: string | null;

  @IsOptional()
  @IsString()
  medicalHistory?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  internalDesignNote?: string | null;
}

export class BatchReorderDesignItemsDto {
  @IsArray()
  order!: Array<{ id: string; sortOrder: number }>;
}

export class CreateRecipeSeriesStageDraftDto {
  @IsIn(RECIPE_DESIGNER_SCENARIOS)
  scenario!: RecipeDesignerScenario;

  @IsOptional()
  @IsString()
  sourceDraftId?: string;
}

export class CopyRecipeSeriesStageIngredientsDto {
  @IsString()
  sourceLifeStage!: string;
}

export const SUPPLEMENT_NUTRITION_BASIS_TYPES = [
  'PER_1_G',
  'PER_100_G',
  'PER_1_ML',
  'PER_100_ML',
  'PER_SERVING',
] as const;

export type SupplementNutritionBasisType =
  (typeof SUPPLEMENT_NUTRITION_BASIS_TYPES)[number];

export const SUPPLEMENT_USAGE_UNITS = [
  'g',
  'ml',
  '粒',
  '片',
  '胶囊',
  '平勺',
  '份',
] as const;

export type SupplementUsageUnit = (typeof SUPPLEMENT_USAGE_UNITS)[number];

export class ListRecipeDesignerIngredientOptionsDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsIn(['FOOD', 'SUPPLEMENT'])
  type?: 'FOOD' | 'SUPPLEMENT';

  /** 只返回启用采购（在采）原料；下推到数据库分页避免过滤后当前页无法翻页 */
  @IsOptional()
  @Transform(parseOptionalBooleanQuery)
  @IsBoolean()
  procurementEnabled?: boolean;

  @IsOptional()
  @IsString()
  nutrientKey?: string;

  @IsOptional()
  @IsIn(RECIPE_DESIGNER_SCENARIOS)
  scenario?: RecipeDesignerScenario;

  @IsOptional()
  @IsIn(ASSESSMENT_EXPRESSION_BASES)
  expressionBasis?: AssessmentExpressionBasisDto;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  pageSize?: number;
}

export class CreateRecipeDesignDraftDto {
  @IsString()
  name!: string;

  @IsIn(RECIPE_DESIGNER_SCENARIOS)
  scenario!: RecipeDesignerScenario;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targetHealthTags?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableLifeStages?: string[];

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateRecipeDesignerSupplementOptionDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  profileName?: string;

  @IsOptional()
  @IsIn(SUPPLEMENT_NUTRITION_BASIS_TYPES)
  basisType?: SupplementNutritionBasisType;

  @IsOptional()
  @IsIn(SUPPLEMENT_USAGE_UNITS)
  usageUnit?: SupplementUsageUnit;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  servingWeightG?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  densityGPerMl?: number;

  @IsObject()
  nutrients!: Record<string, number | string | null | undefined>;
}

export class UpdateRecipeDesignDraftDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsIn(RECIPE_DESIGNER_SCENARIOS)
  scenario?: RecipeDesignerScenario;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targetHealthTags?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableLifeStages?: string[];

  @IsOptional()
  @IsString()
  notes?: string | null;
}

/** 产品展示字段长度限制（与数据库 VarChar 定义保持一致）。 */
export const RECIPE_PRESENTATION_LIMITS = {
  coverTitle: 20,
  sellingPoint: 200,
  description: 4000,
  /** 面向顾客的「设计思路」上限（订单绑定设计专用）· 2026-11-29 */
  designRationale: 2000,
} as const;

/**
 * 草稿产品展示（2026-10-22）。
 *
 * 全部字段可选，patch semantics：没传的字段保持原值，显式 null 表示清空。
 * 长度限制在这里拦住明显超限的请求，服务端保存时再统一 +1 contentRevision。
 */
export class UpdateRecipeDesignPresentationDto {
  @IsOptional()
  @IsString()
  coverImageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.coverTitle)
  coverTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.description)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.sellingPoint)
  sellingPoint?: string | null;

  /** 面向顾客的「设计思路」（订单绑定设计专用）· 2026-11-29 */
  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.designRationale)
  designRationale?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  detailImages?: string[] | null;

  @IsOptional()
  @IsString()
  videoUrl?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  expectedContentRevision?: number;
}

/**
 * 产品线发布设置（2026-10-26 · 系列级展示资料）。
 *
 * 阶段设计只以 `Recipe.status=DRAFT` 存入系列仓库；展示资料统一在系列上
 * 维护。2026-11-08 起这个旧接口只写发布草稿（不再立即同步线上），
 * 保存后由 `release-readiness` 重新评估，点「发布这一版」才生效。
 *
 * 全部字段可选（patch semantics）：没传的字段保持原值，显式 null 表示清空。
 */
export class UpdateRecipeSeriesReleaseSettingsDto {
  /** 乐观锁：上次拿到的草稿时间；不传 = 老客户端，不做校验 */
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string | null;

  /**
   * @deprecated 2026-10-26：发布范围改由阶段状态推导。
   * DTO 仍接受该字段以兼容旧前端，但服务层忽略、不再写库。
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RECIPE_SERIES_RELEASE_STAGE_CODES.length)
  @IsString({ each: true })
  requiredLifeStages?: string[];

  @IsOptional()
  @IsString()
  coverImageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.coverTitle)
  coverTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.sellingPoint)
  sellingPoint?: string | null;

  /** 目标健康标签（健康标签 id）；为空时只提醒，不阻断发布 */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  targetHealthTags?: string[];
}

/**
 * 产品线发布 / 更新请求体（2026-10-26）。
 *
 * - 首次发布不需要 body：服务端取当前全部 READY 阶段，传了也忽略；
 * - 已上线更新时传本次要更新的阶段代码；省略 = 全量更新（兼容旧前端），
 *   空数组 = 400，非法 / 不可操作代码 = 400。
 *
 * 2026-11-08：改成「草稿 → 发布」后，发布一律发草稿里的全部可操作阶段，
 * `stageCodes` 仅为旧前端保留，服务层忽略。
 */
export class ReleaseRecipeSeriesDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RECIPE_SERIES_RELEASE_STAGE_CODES.length)
  @IsString({ each: true })
  stageCodes?: string[];

  /**
   * 乐观锁：发布前前端已 flush 完保存队列，把最后一次草稿时间带上来。
   * 与数据库不一致 = 期间有别人改过草稿，409 让前端刷新，不静默覆盖。
   */
  @IsOptional()
  @IsString()
  expectedDraftUpdatedAt?: string | null;
}

/** 一个分类维度的草稿值：kindId 唯一，nodeId 是挂在哪个叶子。 */
export class SeriesReleaseDraftTaxonomyDto {
  @IsString()
  @IsNotEmpty()
  kindId!: string;

  @IsString()
  @IsNotEmpty()
  nodeId!: string;
}

/**
 * 发布草稿（2026-11-08）。
 *
 * 全部字段可省略，省略 = 不动；显式 null / 空数组 = 清空。
 * 写进去的只是草稿，顾客端看不到，直到管理员点「发布这一版」。
 */
export class SaveSeriesReleaseDraftDto {
  /**
   * 乐观锁：调用方上次拿到的 `releaseDraft.updatedAt`。
   *
   * - 省略 = 老客户端，不做校验；
   * - null = 认为当前没有草稿；
   * - 字符串 = 与数据库不一致时 409，避免连点 / 两个人同时改互相覆盖。
   */
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string | null;

  /** 食谱名称：最多 12 个字（标签印不下），空名 400 */
  @IsOptional()
  @IsString()
  name?: string | null;

  @IsOptional()
  @IsString()
  coverImageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.coverTitle)
  coverTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(RECIPE_PRESENTATION_LIMITS.sellingPoint)
  sellingPoint?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  targetHealthTags?: string[];

  /** 封面角标（health_tag id，顺序即展示顺序，最多 2 个） */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsString({ each: true })
  badgeHealthTagIds?: string[];

  /** 需求分类：一个维度只能挂一个节点，整体覆盖 */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SeriesReleaseDraftTaxonomyDto)
  taxonomy?: SeriesReleaseDraftTaxonomyDto[];
}

/**
 * 补剂目标营养素（2026-10-22 · Task 3）。
 *
 * 一个目标永远只对应一个 `fieldPath`；组合用派生字段（如 `derived.epaDha`）。
 * `targetValuePerKg` 是服务端算出的添加浓度缓存，客户端可回传但不会被信任，
 * 服务端始终按当前配方重新计算。
 */
export class RecipeDesignSupplementTargetDto {
  @IsOptional()
  @IsString()
  fieldPath?: string;

  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  targetValuePerKg?: number;
}

export class AddRecipeDesignItemDto {
  @IsOptional()
  @IsString()
  ingredientId?: string;

  @IsString()
  nutritionFoodId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weightG!: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsPreparationMethodContentLength()
  preparationMethod?: string;

  @IsOptional()
  @IsString()
  nutrientTargetKey?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  nutrientTargetValue?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecipeDesignSupplementTargetDto)
  supplementTargets?: RecipeDesignSupplementTargetDto[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  includeInAssessment?: boolean;
}

export class UpdateRecipeDesignItemDto {
  @IsOptional()
  @IsString()
  nutritionFoodId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weightG?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsPreparationMethodContentLength()
  preparationMethod?: string | null;

  @IsOptional()
  @IsString()
  nutrientTargetKey?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  nutrientTargetValue?: number | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecipeDesignSupplementTargetDto)
  supplementTargets?: RecipeDesignSupplementTargetDto[] | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  includeInAssessment?: boolean;
}

/**
 * 整表同步时的补剂目标营养素（2026-12-09 撤销/重做重构）。
 *
 * 独立声明 `targetValue`（落库口径），避免控制器 `ValidationPipe({ whitelist: true })`
 * 静默剥离撤销恢复时带回的原目标值；`targetValuePerKg` 仍仅作兼容接收、不被信任。
 */
export class SyncDesignRecipeSupplementTargetDto {
  @IsString()
  @IsNotEmpty()
  fieldPath!: string;

  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === null || value === undefined || value === '' ? value : Number(value),
  )
  @IsNumber()
  targetValue?: number | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === null || value === undefined || value === '' ? value : Number(value),
  )
  @IsNumber()
  targetValuePerKg?: number | null;
}

/** 整表同步单条原料明细 */
export class SyncDesignRecipeItemDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @IsString()
  clientKey?: string;

  @IsOptional()
  @IsString()
  ingredientId?: string | null;

  @IsString()
  @IsNotEmpty()
  nutritionFoodId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weightG!: number;

  @IsOptional()
  @IsBoolean()
  includeInAssessment?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsPreparationMethodContentLength()
  preparationMethod?: string | null;

  @IsOptional()
  @IsString()
  nutrientTargetKey?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === null || value === undefined || value === '' ? value : Number(value),
  )
  @IsNumber()
  nutrientTargetValue?: number | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncDesignRecipeSupplementTargetDto)
  supplementTargets?: SyncDesignRecipeSupplementTargetDto[] | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supplementAlternatives?: string[] | null;
}

/** PUT /recipe-designer/drafts/:id/items/sync 请求体 */
export class SyncDesignRecipeItemsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  expectedIngredientsRevision?: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncDesignRecipeItemDto)
  items!: SyncDesignRecipeItemDto[];
}

/**
 * 替换草稿原料（2026-10-24 · P0b-2b）。
 *
 * 换入新营养档案时保留旧项的排序、是否参与评估和预处理；
 * 只有显式传入的字段才覆盖旧值。
 */
export class ReplaceRecipeDesignItemDto {
  @IsString()
  nutritionFoodId!: string;

  @IsOptional()
  @IsString()
  ingredientId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weightG?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsPreparationMethodContentLength()
  preparationMethod?: string;
}

export class ReorderRecipeDesignItemDto {
  @IsString()
  id!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  sortOrder!: number;
}

export class ReorderRecipeDesignItemsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReorderRecipeDesignItemDto)
  items!: ReorderRecipeDesignItemDto[];
}

export class UpdateRecipeDesignItemOrderDto {
  @IsArray()
  @IsString({ each: true })
  itemIds!: string[];
}

/**
 * 结构化制作步骤（2026-10-22 · Task 4）。
 *
 * `sortOrder` 从 1 开始、同一草稿内唯一，数组按升序提交；
 * 操作说明必填，时间/温度/设备可选。
 */
export class RecipeProductionStepDto {
  @Type(() => Number)
  @IsInt()
  @Min(PRODUCTION_STEP_LIMITS.minSortOrder)
  @Max(PRODUCTION_STEP_LIMITS.maxSortOrder)
  sortOrder!: number;

  @IsString()
  @MaxLength(PRODUCTION_STEP_LIMITS.maxInstructionLength)
  instruction!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(PRODUCTION_STEP_LIMITS.maxDurationMinutes)
  durationMinutes?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(PRODUCTION_STEP_LIMITS.minTemperatureC)
  @Max(PRODUCTION_STEP_LIMITS.maxTemperatureC)
  temperatureC?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(PRODUCTION_STEP_LIMITS.maxEquipmentLength)
  equipment?: string | null;
}

export class UpdateRecipeProductionStepsDto {
  @IsArray()
  @ArrayMaxSize(PRODUCTION_STEP_LIMITS.maxSteps)
  @ValidateNested({ each: true })
  @Type(() => RecipeProductionStepDto)
  steps!: RecipeProductionStepDto[];

  @IsOptional()
  @IsInt()
  @Min(0)
  expectedContentRevision?: number;
}

export class PublishRecipeDesignDraftDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  reviewNote?: string;
}
