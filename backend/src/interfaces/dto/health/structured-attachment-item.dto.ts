import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { HEALTH_ATTACHMENT_CATEGORIES } from '../../../domain/health/structured-attachment';

export class StructuredAttachmentItemDto {
  @IsString()
  @MaxLength(1024)
  url!: string;

  @IsOptional()
  @IsIn(HEALTH_ATTACHMENT_CATEGORIES)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string | null;

  @IsOptional()
  @IsIn(['image', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'video'])
  fileType?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(300)
  durationSec?: number | null;
}
