/**
 * Recipe Response DTOs
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RecipeStatus,
  NutritionStandard,
  RecipeHealthTag,
  LifeStage,
} from '../../../domain';

export interface RecipeLifeStageVersionDto {
  lifeStage: string;
  label: string;
  recipeId: string;
  isCurrent: boolean;
}

export interface RecipeLifeStageMatchDto {
  requestedLifeStage?: string;
  manualLifeStage?: string;
  riskLevel?: 'HIGH' | 'LOW' | 'NONE';
  dogId?: string;
  dogName?: string;
  dogLifeStage?: string;
  dogLifeStageLabel?: string;
  selectedLifeStage?: string;
  matchType:
    | 'NO_DOG'
    | 'MATCHED'
    | 'MANUAL_MISMATCH'
    | 'FALLBACK_ADULT'
    | 'FALLBACK_FIRST'
    | 'LEGACY';
  message?: string;
}

export interface SupplementTargetResponseDto {
  fieldPath: string;
  label: string;
  targetValuePerKg: number;
  unit: string;
}

export class RecipeSummaryDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ example: '牛肉鲜食套餐' })
  name!: string;

  @ApiProperty({ enum: RecipeStatus })
  status!: RecipeStatus;

  @ApiProperty({ example: 1450 })
  energyDensityKcalPerKg!: number;

  @ApiPropertyOptional({ example: 'https://example.com/cover.jpg' })
  coverImageUrl?: string;

  /**
   * 历史字段：原封面角标文案。小程序已不再展示（角标改走 series.coverBadges），
   * 上线检查也不再要求；保留只为兼容旧数据和旧客户端。
   */
  @ApiPropertyOptional({ example: '皮毛友好【成年犬】' })
  coverTitle?: string;

  @ApiPropertyOptional({
    example: ['含三文鱼', '符合 FEDIAF 2025'],
    description:
      '系列级封面角标（来自合规词表，最多 2 个）。小程序只展示它；旧版本级 coverTitle 不再回退。',
    type: [String],
  })
  coverBadges?: string[];

  @ApiPropertyOptional({ example: 'recipe-series-uuid' })
  seriesId?: string;

  @ApiProperty({ type: [String], enum: RecipeHealthTag })
  targetHealthTags!: RecipeHealthTag[];

  @ApiProperty({ type: [String], enum: LifeStage })
  applicableLifeStages!: LifeStage[];

  @ApiProperty({ type: [Object], description: 'Top 5 ingredients' })
  items!: Array<{
    ingredientId: string;
    name: string;
    ratio: number;
  }>;

  @ApiPropertyOptional({
    type: [String],
    description: 'All ingredient names (food + supplements) in the recipe for allergen matching',
  })
  ingredientNames?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Supplement names that will be automatically substituted under anti-empty-shelf valve',
  })
  autoSwitchedSupplementNames?: string[];

  @ApiPropertyOptional({ example: 128 })
  viewCount?: number;

  @ApiPropertyOptional({ example: 56 })
  favoriteCount?: number;

  @ApiPropertyOptional({ example: 23 })
  diyGenCount?: number;

  @ApiPropertyOptional({
    type: [String],
    description: 'Food ingredient names matched by current search/proteinKeys query',
  })
  matchedIngredients?: string[];

  @ApiPropertyOptional({
    example: 13.14,
    description: 'Cached reference price per 100g when available (e.g. price sorting)',
  })
  referencePricePer100g?: number;
}

export class RecipeDetailDto extends RecipeSummaryDto {
  @ApiProperty({ enum: NutritionStandard })
  nutritionStandard!: NutritionStandard;

  @ApiPropertyOptional()
  description?: string;

  @ApiPropertyOptional({ description: '一句话卖点（合规文案）' })
  sellingPoint?: string;

  @ApiPropertyOptional({ description: '纯文本制作步骤（历史食谱兜底）' })
  productionSteps?: string;

  @ApiPropertyOptional({
    description: '结构化制作步骤（DIY 制作单优先按此渲染）',
    type: [Object],
  })
  productionStepsList?: Array<{
    sortOrder: number;
    instruction: string;
    durationMinutes: number | null;
    temperatureC: number | null;
    equipment: string | null;
  }>;

  @ApiPropertyOptional({ example: 'HIGH_ACTIVITY_ADULT' })
  selectedLifeStage?: string;

  @ApiPropertyOptional({ example: '普通成年犬' })
  selectedLifeStageLabel?: string;

  @ApiPropertyOptional({ example: 'recipe-uuid' })
  selectedRecipeId?: string;

  @ApiPropertyOptional({ description: 'Life-stage selection result' })
  lifeStageMatch?: RecipeLifeStageMatchDto;

  @ApiPropertyOptional({ description: 'Published versions in the same series' })
  availableLifeStageVersions?: RecipeLifeStageVersionDto[];

  @ApiProperty({ example: 1.07 })
  productionLossRate!: number;

  /**
   * W3：能不能按成品鲜食下单。
   * 客户自己用设计器做的食谱为 false —— 只能出 DIY 制作单，
   * 想要成品必须走定制流程。前端据此**不显示**「买成品」入口。
   */
  @ApiPropertyOptional({ example: true })
  canBuyFinishedFood?: boolean;

  @ApiPropertyOptional({
    description:
      '该食谱是否已从公开产品线下架（仅在通过本人历史制作单等兼容入口回看时为 true）',
  })
  isUnpublished?: boolean;

  @ApiPropertyOptional({ example: 'Setar赛文的食堂' })
  designSource?: string;

  @ApiPropertyOptional({ description: 'Detailed nutrition data' })
  nutritionDetailedData?: {
    source?: string;
    schemaVersion?: number;
    standard?: string;
    scenario?: string;
    generatedAt?: string;
    report?: Record<string, any>;
    summary?: Record<string, any>;
    energyDensityKcalPerKg?: number;
    proteinPercent?: number;
    fatPercent?: number;
    ashPercent?: number;
    moisturePercent?: number;
    crudeFiberPercent?: number;
    carbohydratePercent?: number;
    calciumPhosphorusRatio?: string;
  };

  @ApiProperty({
    type: [Object],
    description: 'All ingredients with preparation',
  })
  declare items: Array<{
    id: string;
    ingredientId: string;
    name: string;
    nutritionFoodId?: string;
    nutritionState?: string;
    nutritionStateLabel?: string;
    nutritionFood?: {
      id: string;
      name: string;
      nameEn?: string | null;
      preparationState?: string | null;
      preparationStateLabel?: string | null;
    };
    preparationMethod?: string;
    ratio: number;
    sortOrder: number;
    nutrientTargetKey?: string;
    nutrientTargetValue?: number;
    supplementTargets?: SupplementTargetResponseDto[];
    ingredientType?: string;
    ingredient?: {
      id: string;
      name: string;
      type?: string;
      diyEnabled?: boolean;
      brand?: string;
      productModel?: string;
      purchaseChannel?: string;
      displayUnit?: string;
      imageUrl?: string;
      addTimingLabel?: string;
      purchaseLink?: { url?: string; platform?: string };
      activeNutrients?: Record<string, { value: number; unit: string }>;
      properties?: Record<string, any>;
    };
    supplementAlternativeIngredientIds?: string[];
    supplementAlternatives?: Array<{
      ingredientId: string;
      ingredientName: string;
      ingredient?: {
        id: string;
        name: string;
        type?: string;
        diyEnabled?: boolean;
        brand?: string;
        productModel?: string;
        purchaseChannel?: string;
        displayUnit?: string;
        imageUrl?: string;
        addTimingLabel?: string;
        purchaseLink?: { url?: string; platform?: string };
        activeNutrients?: Record<string, { value: number; unit: string }>;
        properties?: Record<string, any>;
      };
    }>;
  }>;
}
