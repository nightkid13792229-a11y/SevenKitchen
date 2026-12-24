/**
 * DIY Sheet DTOs
 * DIY制作单相关数据传输对象
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsUUID,
  IsString,
  IsNumber,
  IsInt,
  Min,
  IsArray,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * 采购清单项DTO
 *
 * 注意：DIYSheetsController 启用了 `ValidationPipe({ transform: true, whitelist: true })`，
 * 所有需保留的字段都必须带 class-validator 校验装饰器，否则会被白名单剥离成空对象 `{}`。
 */
export class PurchaseListItemDto {
  @ApiPropertyOptional({ description: '原料名称' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: '类型', enum: ['FOOD', 'SUPPLEMENT'] })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional({ description: '原料 ID' })
  @IsOptional()
  @IsString()
  ingredientId?: string;

  @ApiPropertyOptional({ description: '分类标签' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: '净用量（小程序端主存字段，食材为克、补剂为对应展示单位数值）' })
  @IsOptional()
  @IsNumber()
  netAmount?: number;

  @ApiPropertyOptional({ description: '理论用量(克)' })
  @IsOptional()
  @IsNumber()
  theoreticalAmount?: number;

  @ApiPropertyOptional({ description: '实际用量(克)' })
  @IsOptional()
  @IsNumber()
  actualAmount?: number;

  @ApiPropertyOptional({ description: '损耗率' })
  @IsOptional()
  @IsNumber()
  lossRate?: number;

  @ApiPropertyOptional({ description: '基础单位' })
  @IsOptional()
  @IsString()
  unit?: string;

  @ApiPropertyOptional({ description: '显示单位' })
  @IsOptional()
  @IsString()
  displayUnit?: string;

  @ApiPropertyOptional({ description: '营养状态标签（如生重/熟重）' })
  @IsOptional()
  @IsString()
  nutritionStateLabel?: string;

  @ApiPropertyOptional({ description: '部位 / 状态 / 预处理' })
  @IsOptional()
  @IsString()
  preparationMethod?: string | null;

  @ApiPropertyOptional({ description: '格式化显示 - 净用量' })
  @IsOptional()
  @IsString()
  netAmountStr?: string;

  @ApiPropertyOptional({ description: '格式化显示 - 理论用量' })
  @IsOptional()
  @IsString()
  theoreticalAmountStr?: string;

  @ApiPropertyOptional({ description: '格式化显示 - 实际用量' })
  @IsOptional()
  @IsString()
  actualAmountStr?: string;

  @ApiPropertyOptional({ description: '损耗率显示' })
  @IsOptional()
  @IsString()
  lossRateStr?: string;
}

export class DIYSheetPackagePlanItemDto {
  @ApiProperty({ description: '每袋克数', example: 80 })
  @IsInt()
  @Min(1)
  packageSpecG!: number;

  @ApiProperty({ description: '该规格袋数', example: 10 })
  @IsInt()
  @Min(1)
  packageCount!: number;
}

/**
 * 只改分装规格（补剂下单页的快速天数/自定义分装用）。
 *
 * 为什么单独一个 DTO：`create` 要整份采购清单，而下单页手上只有
 * 「每袋多少克 × 多少袋」，服务端按总重比例缩放已有清单。
 */
export class UpdateDIYSheetPlanDto {
  @ApiProperty({
    description: '新的分装规格',
    type: [DIYSheetPackagePlanItemDto],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => DIYSheetPackagePlanItemDto)
  packagePlan!: DIYSheetPackagePlanItemDto[];
}

/**
 * 创建DIY制作单DTO
 */
export class CreateDIYSheetDto {
  @ApiProperty({ description: '食谱ID', example: 'uuid' })
  @IsUUID()
  recipeId!: string;

  @ApiProperty({ description: '食谱名称', example: '鸡肉蔬菜配方' })
  @IsString()
  recipeName!: string;

  @ApiProperty({ description: '狗狗ID', example: 'uuid' })
  @IsUUID()
  dogId!: string;

  /**
   * 2026-11-01 起**可选**：制作单不再有"天数"这个概念（单位只有袋和克）。
   * 老客户端仍会传，照存不误，但没有任何计算或展示依赖它。
   */
  @ApiPropertyOptional({ description: '制作周期(天)，已废弃，可不再传', example: 7 })
  @IsOptional()
  @IsInt()
  @Min(1)
  cycleDays?: number;

  @ApiProperty({ description: '每餐克数', example: 100 })
  @IsNumber()
  @Min(1)
  perMealG!: number;

  @ApiProperty({ description: '每日摄入克数', example: 300 })
  @IsNumber()
  @Min(1)
  dailyIntakeG!: number;

  @ApiPropertyOptional({
    description: '分装明细，支持多规格分装',
    type: [DIYSheetPackagePlanItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DIYSheetPackagePlanItemDto)
  packagePlan?: DIYSheetPackagePlanItemDto[];

  @ApiProperty({
    description: '采购清单',
    type: [PurchaseListItemDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PurchaseListItemDto)
  purchaseList!: PurchaseListItemDto[];

  @ApiPropertyOptional({ description: '制作流程' })
  @IsOptional()
  @IsString()
  productionSteps?: string;

  @ApiPropertyOptional({
    description:
      '客户端当前食谱版本（用于补剂算量与下单版本锚定；不传则按最新版）',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  recipeVersion?: number;

  @ApiPropertyOptional({
    description:
      '顾客选中的补剂原料（recipeItemId/ingredientId/amount/unit/浓度/来源）',
    type: [Object],
  })
  @IsOptional()
  @IsArray()
  supplementSelections?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({
    description: '体重管理热量口径元数据（energySource / planKcal / baselineDailyIntakeG 等）',
  })
  @IsOptional()
  planMeta?: Record<string, unknown> | null;
}

/**
 * DIY制作单响应DTO
 */
export class DIYSheetResponseDto {
  @ApiProperty({ description: '制作单ID' })
  id!: string;

  @ApiProperty({ description: '食谱ID' })
  recipeId!: string;

  @ApiProperty({ description: '食谱名称' })
  recipeName!: string;

  @ApiPropertyOptional({ description: '食谱封面图 URL（16:9 横图）' })
  recipeCoverImageUrl?: string | null;

  @ApiPropertyOptional({
    description: '对应食谱是否已从公开产品线下架（仅对非定制食谱生效）',
  })
  recipeUnpublished?: boolean;

  @ApiProperty({ description: '狗狗ID' })
  dogId!: string;

  @ApiProperty({ description: '狗狗名称' })
  dogName!: string;

  @ApiPropertyOptional({ description: '制作周期(天)，已废弃，新单为 null' })
  cycleDays?: number | null;

  @ApiProperty({ description: '每餐克数' })
  perMealG!: number;

  @ApiProperty({ description: '每日摄入克数' })
  dailyIntakeG!: number;

  @ApiPropertyOptional({
    description: '分装明细，支持多规格分装',
    type: [DIYSheetPackagePlanItemDto],
  })
  packagePlan?: DIYSheetPackagePlanItemDto[] | null;

  @ApiProperty({ description: '采购清单', type: [PurchaseListItemDto] })
  purchaseList!: PurchaseListItemDto[];

  @ApiPropertyOptional({ description: '制作流程' })
  productionSteps?: string;

  @ApiPropertyOptional({ description: '首次买补剂时冻结的食谱版本' })
  recipeVersion?: number | null;

  @ApiPropertyOptional({ description: '整张制作单快照；null = 未冻结' })
  snapshot?: Record<string, unknown> | null;

  @ApiPropertyOptional({ description: '快照冻结时间' })
  snapshotAt?: string | null;

  @ApiPropertyOptional({ description: '顾客选中的补剂原料' })
  supplementSelections?: Array<Record<string, unknown>> | null;

  @ApiPropertyOptional({ description: '体重管理热量口径元数据' })
  planMeta?: Record<string, unknown> | null;

  @ApiProperty({ description: '创建时间' })
  createdAt!: string;

  @ApiProperty({ description: '更新时间' })
  updatedAt!: string;
}
