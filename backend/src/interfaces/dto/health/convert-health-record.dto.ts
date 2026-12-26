import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MedicalStatus } from './create-medical-record.dto';
import { StructuredLabItemDto } from './structured-lab-item.dto';
import { StructuredMedicationItemDto } from './structured-medication-item.dto';
import { StructuredAttachmentItemDto } from './structured-attachment-item.dto';

export class ConvertHealthRecordDto {
  @IsIn(['medical', 'checkup'])
  sourceType!: 'medical' | 'checkup';

  @IsString()
  sourceId!: string;

  @IsIn(['medical', 'checkup'])
  targetType!: 'medical' | 'checkup';

  // 通用日期（medical 用 visitDate，checkup 用 checkupDate，传任一即可）
  @IsOptional()
  @IsDateString()
  visitDate?: string;

  @IsOptional()
  @IsDateString()
  checkupDate?: string;

  @IsOptional()
  @IsDateString()
  followUpDate?: string | null;

  // 看病字段
  @IsOptional()
  @IsString()
  chiefComplaint?: string;

  @IsOptional()
  @IsString()
  diagnosis?: string;

  @IsOptional()
  @IsString()
  treatment?: string;

  @IsOptional()
  @IsString()
  exams?: string;

  @IsOptional()
  @IsString()
  vitals?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  medications?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StructuredMedicationItemDto)
  medicationItems?: StructuredMedicationItemDto[] | null;

  @IsOptional()
  @IsEnum(MedicalStatus)
  status?: MedicalStatus;

  // 体检字段
  @IsOptional()
  @IsString()
  checkupType?: string;

  @IsOptional()
  @IsString()
  findings?: string;

  @IsOptional()
  @IsString()
  recommendations?: string;

  // 共享字段
  @IsOptional()
  @IsString()
  labValues?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StructuredLabItemDto)
  labItems?: StructuredLabItemDto[] | null;

  @IsOptional()
  @IsString()
  hospitalName?: string;

  @IsOptional()
  @IsString()
  veterinarian?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(1024, { each: true })
  attachments?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => StructuredAttachmentItemDto)
  attachmentItems?: StructuredAttachmentItemDto[] | null;

  @IsOptional()
  @IsString()
  entrySource?: string;

  @IsOptional()
  @IsString()
  parentRecordId?: string | null;

  @IsOptional()
  @IsObject()
  specialMeta?: Record<string, unknown> | null;
}
