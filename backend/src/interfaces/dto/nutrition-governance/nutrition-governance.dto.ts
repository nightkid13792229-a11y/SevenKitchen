import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const CFCT_LOCAL_LIBRARY_QUEUE_VALUES = [
  'full',
  'auto-ready',
  'needs-review',
] as const;

export class ImportUsdaSourceDto {
  @ApiProperty({ description: 'USDA FoodData Central FDC ID' })
  @IsString()
  @IsNotEmpty()
  fdcId!: string;

  @ApiPropertyOptional({
    description: '可选。保留用于兼容既有调用方校验食材存在性。',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  ingredientId?: string;
}

export class ImportCfctReviewedRowDto {
  @ApiProperty({ description: 'CFCT 卷册，例如 第六版 第一册' })
  @IsString()
  @IsNotEmpty()
  volume!: string;

  @ApiProperty({ description: 'PDF 页码或来源页标识' })
  @IsNotEmpty()
  page!: string | number;

  @ApiProperty({ description: '页内行号或来源行标识' })
  @IsNotEmpty()
  row!: string | number;

  @ApiProperty({ description: '审核后的 CFCT 食物名称' })
  @IsString()
  @IsNotEmpty()
  foodName!: string;

  @ApiPropertyOptional({ description: 'CFCT 分类' })
  @IsOptional()
  @IsString()
  category?: string | null;

  @ApiPropertyOptional({ description: 'CFCT 食物编码' })
  @IsOptional()
  @IsString()
  foodCode?: string | null;

  @ApiPropertyOptional({ description: '可食部百分比' })
  @IsOptional()
  ediblePortionPercent?: number | null;

  @ApiPropertyOptional({ description: 'CFCT 原始 kJ 能量值' })
  @IsOptional()
  energyKj?: number | null;

  @ApiProperty({ description: '已审核营养素键值' })
  @IsObject()
  nutrients!: Record<string, number | null | undefined>;

  @ApiPropertyOptional({ description: 'OCR 结构化质量标记，存在标记时不可直接入库' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  qualityFlags?: string[];

  @ApiPropertyOptional({ description: 'OCR 结构化审核状态' })
  @IsOptional()
  @IsString()
  reviewStatus?: string | null;
}

export class ImportCfctReviewedSourceRowsDto {
  @ApiProperty({
    description: '已审核 CFCT OCR 结构化行',
    type: [ImportCfctReviewedRowDto],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ImportCfctReviewedRowDto)
  rows!: ImportCfctReviewedRowDto[];
}

export class GetLocalCfctStructuredLibraryQueryDto {
  @ApiPropertyOptional({
    description: '读取本地 CFCT 中间库队列',
    enum: CFCT_LOCAL_LIBRARY_QUEUE_VALUES,
    default: 'auto-ready',
  })
  @IsOptional()
  @IsIn(CFCT_LOCAL_LIBRARY_QUEUE_VALUES)
  queue?: (typeof CFCT_LOCAL_LIBRARY_QUEUE_VALUES)[number];
}

export class UpdateAgentSettingsDto {
  @ApiPropertyOptional({ description: '是否启用 DeepSeek Agent' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'DeepSeek API Base URL' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  baseUrl?: string;

  @ApiPropertyOptional({ description: 'DeepSeek 模型名' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  model?: string;

  @ApiPropertyOptional({
    description: 'DeepSeek 复核模型名，用于营养校验、复杂来源或人工升级复核',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  reviewModel?: string;

  @ApiPropertyOptional({
    description: 'DeepSeek API Key。留空则保留现有密钥。',
  })
  @IsOptional()
  @IsString()
  apiKey?: string;

  @ApiPropertyOptional({ description: '是否清除现有 API Key' })
  @IsOptional()
  @IsBoolean()
  clearApiKey?: boolean;

  @ApiPropertyOptional({ description: '最大并发数', minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maxConcurrency?: number;

  @ApiPropertyOptional({
    description: '请求超时时间，毫秒',
    minimum: 5000,
    maximum: 300000,
  })
  @IsOptional()
  @IsInt()
  @Min(5000)
  @Max(300000)
  requestTimeoutMs?: number;

  @ApiPropertyOptional({ description: '重试次数', minimum: 0, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  retryCount?: number;
}
