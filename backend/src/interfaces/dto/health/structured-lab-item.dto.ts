import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class StructuredLabItemDto {
  @IsOptional()
  @IsString()
  group?: string | null;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  value?: string;

  @IsOptional()
  @IsString()
  unit?: string | null;

  @IsOptional()
  @IsString()
  refRange?: string | null;

  @IsOptional()
  @IsString()
  flag?: string | null;

  @IsOptional()
  @IsBoolean()
  abnormal?: boolean;

  @IsOptional()
  @IsNumber()
  page?: number | null;

  @IsOptional()
  @IsString()
  doubtReason?: string | null;

  @IsOptional()
  @IsString()
  rawLine?: string | null;
}
