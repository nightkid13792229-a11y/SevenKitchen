/**
 * Calc Preview DTO
 * Input for POST /dogs/calc-preview (dry-run calculation)
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MAX_DOG_WEIGHT_KG } from '../../../domain/dog/constants';
import {
  IsUUID,
  IsString,
  IsDateString,
  IsEnum,
  IsBoolean,
  IsNumber,
  IsInt,
  Min,
  Max,
  IsOptional,
  ValidateIf,
} from 'class-validator';
import {
  DogGender,
  ActivityLevel,
  LifeStageOverride,
  DogSizeCategory,
  TreatInputMode,
  TreatLevel,
} from '../../../domain';

export class CalcPreviewDto {
  @ApiProperty({ description: 'Breed ID', example: 'uuid' })
  @IsUUID()
  breedId!: string;

  @ApiPropertyOptional({
    description: 'Custom breed name (for mixed breed dogs)',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  customBreedName?: string | null;

  @ApiProperty({ description: 'Birthday', example: '2020-01-01T00:00:00Z' })
  @IsDateString()
  birthday!: string;

  @ApiProperty({ enum: DogGender })
  @IsEnum(DogGender)
  gender!: DogGender;

  @ApiProperty({ description: 'Is neutered' })
  @IsBoolean()
  isNeutered!: boolean;

  @ApiProperty({ description: 'Current weight in kg', maximum: MAX_DOG_WEIGHT_KG })
  @IsNumber()
  @Min(0.1)
  @Max(MAX_DOG_WEIGHT_KG)
  currentWeightKg!: number;

  @ApiProperty({ description: 'BCS score (1-9)', minimum: 1, maximum: 9 })
  @IsInt()
  @Min(1)
  @Max(9)
  bcsScore!: number;

  @ApiProperty({ enum: ActivityLevel })
  @IsEnum(ActivityLevel)
  activityLevel!: ActivityLevel;

  @ApiProperty({ enum: LifeStageOverride })
  @IsEnum(LifeStageOverride)
  lifeStageOverride!: LifeStageOverride;

  @ApiPropertyOptional({ enum: DogSizeCategory, nullable: true })
  @IsOptional()
  @IsEnum(DogSizeCategory)
  sizeClassOverride?: DogSizeCategory | null;

  @ApiPropertyOptional({ description: '配种日（怀孕期用）', nullable: true })
  @IsOptional()
  @IsDateString()
  matingDate?: string | null;

  @ApiPropertyOptional({
    description: '预产期（怀孕期用；与配种日同时存在时以本字段为准）',
    nullable: true,
  })
  @IsOptional()
  @IsDateString()
  expectedDueDate?: string | null;

  @ApiPropertyOptional({ description: '分娩日（哺乳期用）', nullable: true })
  @IsOptional()
  @IsDateString()
  deliveryDate?: string | null;

  @ApiPropertyOptional({
    description: '窝仔数（哺乳期用，1-12）',
    minimum: 1,
    maximum: 12,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  litterSize?: number | null;

  @ApiPropertyOptional({ description: 'Meals per day', default: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  mealsPerDay?: number;

  @ApiPropertyOptional({
    enum: TreatInputMode,
    default: TreatInputMode.ESTIMATE_LEVEL,
  })
  @IsOptional()
  @IsEnum(TreatInputMode)
  treatInputMode?: TreatInputMode;

  @ApiPropertyOptional({ enum: TreatLevel, default: TreatLevel.LOW })
  @IsOptional()
  @IsEnum(TreatLevel)
  treatLevel?: TreatLevel;

  @ApiPropertyOptional({
    description: 'Manual treat kcal (required if treatInputMode is EXACT_KCAL)',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(
    (o: CalcPreviewDto) => o.treatInputMode === TreatInputMode.EXACT_KCAL,
  )
  @IsNumber()
  @Min(0)
  manualTreatKcal?: number | null;
}
