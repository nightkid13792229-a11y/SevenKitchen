import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class StructuredMedicationItemDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsIn([1, 2, 3])
  freq?: 1 | 2 | 3 | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number | null;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'startDate 必须为 YYYY-MM-DD 格式',
  })
  startDate?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  times?: string[] | null;
}
