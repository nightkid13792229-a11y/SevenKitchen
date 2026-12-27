import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export const FEEDING_PLANNER_MODES = ['mixed', 'fresh', 'kibble'] as const;
export type FeedingPlannerMode = (typeof FEEDING_PLANNER_MODES)[number];

export const FEEDING_PLANNER_ENERGY_UNITS = [
  'kcal/100g',
  'kJ/100g',
  'kcal/kg',
  'kJ/kg',
] as const;
export type FeedingPlannerEnergyUnit =
  (typeof FEEDING_PLANNER_ENERGY_UNITS)[number];

export const FEEDING_PLANNER_TREAT_MODES = [
  'NONE',
  'PCT3',
  'PCT5',
  'PCT10',
  'MANUAL',
] as const;
export type FeedingPlannerTreatMode =
  (typeof FEEDING_PLANNER_TREAT_MODES)[number];

export const FEEDING_PLANNER_TREAT_CATEGORIES = [
  'freeze_dried',
  'jerky',
  'dental_chew',
  'cheese',
  'low_cal_veg',
  'custom',
] as const;
export type FeedingPlannerTreatCategory =
  (typeof FEEDING_PLANNER_TREAT_CATEGORIES)[number];

export interface FeedingPlannerConfigData {
  feedingMode: FeedingPlannerMode;
  mixedFreshPct: number;
  kibbleEnergyDensity: number;
  kibbleEnergyUnit: FeedingPlannerEnergyUnit;
  selectedStoreRecipeId: string | null;
  mealsPerDay: number;
  treatMode: FeedingPlannerTreatMode;
  manualTreatKcal: number | null;
  treatCategory: FeedingPlannerTreatCategory;
  customTreatKcalPer100g: number | null;
  updatedAt: string;
}

export class UpdateFeedingPlannerConfigDto {
  @ApiPropertyOptional({ enum: FEEDING_PLANNER_MODES })
  @IsOptional()
  @IsIn(FEEDING_PLANNER_MODES)
  feedingMode?: FeedingPlannerMode;

  @ApiPropertyOptional({ minimum: 10, maximum: 90 })
  @IsOptional()
  @IsNumber()
  @Min(10)
  @Max(90)
  mixedFreshPct?: number;

  @ApiPropertyOptional({ minimum: 50, maximum: 30000 })
  @IsOptional()
  @IsNumber()
  @Min(50)
  @Max(30000)
  kibbleEnergyDensity?: number;

  @ApiPropertyOptional({ enum: FEEDING_PLANNER_ENERGY_UNITS })
  @IsOptional()
  @IsIn(FEEDING_PLANNER_ENERGY_UNITS)
  kibbleEnergyUnit?: FeedingPlannerEnergyUnit;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  selectedStoreRecipeId?: string | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 6 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(6)
  mealsPerDay?: number;

  @ApiPropertyOptional({ enum: FEEDING_PLANNER_TREAT_MODES })
  @IsOptional()
  @IsIn(FEEDING_PLANNER_TREAT_MODES)
  treatMode?: FeedingPlannerTreatMode;

  @ApiPropertyOptional({ minimum: 0, maximum: 1500 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1500)
  manualTreatKcal?: number | null;

  @ApiPropertyOptional({ enum: FEEDING_PLANNER_TREAT_CATEGORIES })
  @IsOptional()
  @IsIn(FEEDING_PLANNER_TREAT_CATEGORIES)
  treatCategory?: FeedingPlannerTreatCategory;

  @ApiPropertyOptional({ minimum: 1, maximum: 900 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(900)
  customTreatKcalPer100g?: number | null;

  @ApiPropertyOptional({
    description: '是否同步零食比例到狗狗档案（使订购/DIY 与算克数页正餐饭量一致）',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  syncTreatToProfile?: boolean;
}
