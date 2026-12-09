/**
 * Dog Response DTOs
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DogGender,
  ActivityLevel,
  LifeStageOverride,
  DogSizeCategory,
  TreatInputMode,
  TreatLevel,
} from '../../../domain';
import { CalcPreviewResult } from '../../../application/dog/dog.service';

export class DogProfileDto {
  @ApiProperty({ example: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'uuid' })
  ownerId!: string;

  @ApiProperty({ example: '旺财' })
  name!: string;

  /**
   * 该狗狗需要的「食谱生命阶段」（后端权威实现算出）。
   *
   * 小程序不再自己计算生命阶段（前端重算认不出混血犬的体型、
   * 且算不出时会被当成"匹配"静默放行），一律用这个字段。
   */
  @ApiProperty({
    example: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
    required: false,
    description: 'Recipe life stage resolved by backend',
  })
  recipeLifeStage?: string;

  @ApiProperty({ example: 'uuid' })
  breedId!: string;

  @ApiPropertyOptional({
    description: 'Breed name (from breed table or custom breed name)',
    example: '金毛寻回犬',
    nullable: true,
  })
  breedName?: string | null;

  @ApiPropertyOptional({
    description: 'Custom breed name (for mixed breed dogs)',
    example: '田园犬',
    nullable: true,
  })
  customBreedName?: string | null;

  /**
   * 体况问卷的选项换算表（按选项顺序，如灵缇 = [4,5,6,7,9]），来自犬种表。
   *
   * 深胸细腰型犬在理想体态下就能摸到肋骨且几乎没肉，按标准分会被算成 2-3 分，
   * 进而把目标体重定高 33-54%、逼一只正常狗增重。
   * 小程序拿它把顾客选的选项换算成体况分；**空数组表示用标准分** [2,3,5,7,9]。
   *
   * 换算表放在数据库里，增删犬种或调整分数不用发小程序版本。
   */
  @ApiPropertyOptional({
    description: 'Body condition score map by questionnaire option',
    example: [4, 5, 6, 7, 9],
    type: [Number],
  })
  bcsScoreMap?: number[];

  @ApiPropertyOptional({
    description: 'Dog avatar URL',
    example: 'https://img.sevenkitchen.cloud/dogs/avatars/123.png',
    nullable: true,
  })
  avatarUrl?: string | null;

  @ApiProperty({ example: '2020-01-01T00:00:00Z' })
  birthday!: string;

  @ApiProperty({ enum: DogGender })
  gender!: DogGender;

  @ApiProperty()
  isNeutered!: boolean;

  @ApiProperty({ example: 10.5 })
  currentWeightKg!: number;

  /**
   * 当前体重的最后更新时间（ISO 字符串）。
   *
   * 供小程序判断"体重是不是有点久了"并给出温和提醒（60 天口径，只提醒不阻断）。
   * 历史数据已在迁移里回填（取最近一条体重记录日期，缺失则用建档时间），
   * 因此已有档案也会有值；仅在极端情况下为 null。
   */
  @ApiProperty({ example: '2026-09-27T02:00:00.000Z', nullable: true })
  weightUpdatedAt!: string | null;

  @ApiProperty({ example: 5 })
  bcsScore!: number;

  @ApiProperty({ enum: ActivityLevel })
  activityLevel!: ActivityLevel;

  /**
   * 「顾客是否亲自确认过」标记（2026-09-27 新增）。
   *
   * 这三项在表单里都有默认值，顾客不选也会被提交 —— 所以"有值"不等于"顾客选过"。
   * 老板定的定制门槛按**确认状态**判定：只有确认过的档案才算满足定制要求，
   * 未确认的在进定制页时要求顾客补确认（老档案不追溯）。
   */
  @ApiProperty({ description: '顾客是否亲自确认过体况评分' })
  bcsScoreConfirmed!: boolean;

  @ApiProperty({
    description: '体况分的确认时间（阶段 C7/C8）：档案页显示状态、并按时间提醒重评',
    required: false,
  })
  bcsScoreConfirmedAt?: Date | null;

  @ApiProperty({
    description: '确认体况分时的体重（阶段 C8）：用于「体重变化 ≥5% 提醒重评」',
    required: false,
  })
  bcsConfirmedWeightKg?: number | null;

  @ApiProperty({ description: '顾客是否亲自确认过活动量' })
  activityLevelConfirmed!: boolean;

  @ApiProperty({ description: '顾客是否亲自确认过每日餐数' })
  mealsPerDayConfirmed!: boolean;

  @ApiProperty({ description: '喜欢的食材', nullable: true })
  preferredFoods!: string | null;

  @ApiProperty({ enum: LifeStageOverride })
  lifeStageOverride!: LifeStageOverride;

  @ApiPropertyOptional({ description: '配种日（怀孕期用）', nullable: true })
  matingDate?: string | null;

  @ApiPropertyOptional({ description: '预产期（怀孕期用）', nullable: true })
  expectedDueDate?: string | null;

  @ApiPropertyOptional({ description: '分娩日（哺乳期用）', nullable: true })
  deliveryDate?: string | null;

  @ApiPropertyOptional({ description: '窝仔数（哺乳期用）', nullable: true })
  litterSize?: number | null;

  @ApiPropertyOptional({ enum: DogSizeCategory, nullable: true })
  sizeClassOverride?: DogSizeCategory | null;

  @ApiProperty({ example: 2 })
  mealsPerDay!: number;

  @ApiProperty({ enum: TreatInputMode })
  treatInputMode!: TreatInputMode;

  @ApiProperty({ enum: TreatLevel })
  treatLevel!: TreatLevel;

  @ApiPropertyOptional({ nullable: true })
  manualTreatKcal?: number | null;

  @ApiPropertyOptional({ nullable: true })
  medicalHistory?: string | null;

  @ApiPropertyOptional({
    description: 'Medical records (structured health data)',
    type: 'array',
    items: {
      type: 'object',
      properties: {
        chiefComplaint: { type: 'string', description: '症状或疾病' },
        visitDate: {
          type: 'string',
          description: '发病日期 (ISO 8601)',
          nullable: true,
        },
        diagnosis: {
          type: 'string',
          description: '医生诊断结果',
          nullable: true,
        },
        notes: { type: 'string', description: '详细描述', nullable: true },
        attachments: {
          type: 'array',
          items: { type: 'string' },
          description: '检查报告文件URL数组',
          nullable: true,
        },
      },
    },
    nullable: true,
  })
  medicalRecords?: Array<{
    chiefComplaint: string;
    visitDate?: string | null;
    diagnosis?: string | null;
    notes?: string | null;
    attachments?: string[] | null;
  }> | null;

  @ApiPropertyOptional({ description: '过敏食物', nullable: true })
  allergyFoods?: string | null;

  @ApiPropertyOptional({ description: '挑食食物', nullable: true })
  pickyFoods?: string | null;

  @ApiPropertyOptional({
    description: 'Checkup records (体检记录)',
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '体检记录ID' },
        checkupDate: { type: 'string', description: '体检日期 (ISO 8601)' },
        checkupType: { type: 'string', description: '体检类型' },
        notes: { type: 'string', description: '体检说明' },
        attachments: {
          type: 'array',
          items: { type: 'string' },
          description: '体检报告文件URL数组',
          nullable: true,
        },
      },
    },
    nullable: true,
  })
  checkupRecords?: Array<{
    id: string;
    checkupDate: string;
    checkupType: string;
    notes: string;
    attachments?: string[] | null;
  }> | null;

  @ApiPropertyOptional({
    description: 'Allergy records (过敏记录)',
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '过敏记录ID' },
        allergen: { type: 'string', description: '过敏原' },
        allergenType: {
          type: 'string',
          description: '过敏原类型 (FOOD/ENVIRONMENTAL/MEDICATION)',
        },
        discoveryDate: { type: 'string', description: '发现日期 (ISO 8601)' },
        symptoms: { type: 'string', description: '症状' },
        severity: {
          type: 'string',
          description: '严重程度 (MILD/MODERATE/SEVERE)',
        },
        confirmedBy: { type: 'string', description: '确认方 (VET/OWNER)' },
        treatment: { type: 'string', description: '治疗方案', nullable: true },
        notes: { type: 'string', description: '备注', nullable: true },
        attachments: {
          type: 'array',
          items: { type: 'string' },
          description: '检测报告文件URL数组',
        },
      },
    },
    nullable: true,
  })
  allergyRecords?: Array<{
    id: string;
    allergen: string;
    allergenType: string;
    discoveryDate: string;
    symptoms: string;
    severity: string;
    confirmedBy: string;
    treatment?: string | null;
    notes?: string | null;
    attachments: string[];
  }> | null;

  @ApiProperty({ example: 500 })
  cachedTargetFoodKcal!: number;
}

export class DogCalcResultDto implements CalcPreviewResult {
  @ApiProperty({
    description: 'RER (Resting Energy Requirement)',
    example: 350,
  })
  rer!: number;

  @ApiProperty({
    description: 'Total DER (Daily Energy Requirement)',
    example: 500,
  })
  totalDer!: number;

  @ApiProperty({ description: 'Final food kcal requirement', example: 450 })
  finalFoodKcal!: number;

  @ApiProperty({ description: 'Treat deduction kcal', example: 50 })
  treatDeduction!: number;

  @ApiProperty({
    description: 'Whether treat deduction was capped at 10%',
    example: false,
  })
  isTreatCapped!: boolean;

  @ApiPropertyOptional({
    description: 'Daily intake in grams (if recipe energy density provided)',
    example: 375,
  })
  dailyIntakeG?: number;

  @ApiPropertyOptional({
    description:
      'Detailed calculation breakdown (includes intermediate values)',
    type: 'object',
    additionalProperties: true,
    example: {
      weightKg: 10.5,
      ageMonths: 36,
      sizeClass: 'MEDIUM',
      lifeStage: 'ADULT',
      stageFactor: 1.6,
      activityMultiplier: 1.0,
      neuterMultiplier: 1.0,
      bcsMultiplier: 1.0,
      treatMode: 'ESTIMATE_LEVEL',
      treatLevel: 'LOW',
      treatPercentage: 3,
    },
  })
  calcDetails?: Record<string, any>;
}

export class DogDetailResponseDto {
  @ApiProperty({ type: DogProfileDto })
  profile!: DogProfileDto;

  @ApiProperty({ type: DogCalcResultDto, required: false, nullable: true })
  calcResult?: DogCalcResultDto | null;
}
