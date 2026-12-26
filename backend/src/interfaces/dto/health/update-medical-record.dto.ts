import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MedicalStatus } from './create-medical-record.dto';
import { StructuredLabItemDto } from './structured-lab-item.dto';
import { StructuredMedicationItemDto } from './structured-medication-item.dto';
import { StructuredAttachmentItemDto } from './structured-attachment-item.dto';

export class UpdateMedicalRecordDto {
  @IsOptional()
  @IsUUID()
  dogId?: string;

  @IsOptional()
  @IsDateString()
  visitDate?: string;

  @IsOptional()
  @IsString()
  chiefComplaint?: string;

  @IsOptional()
  @IsString()
  diagnosis?: string;

  /// 化验数据原文（2026-10-02 新增）
  @IsOptional()
  @IsString()
  labValues?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StructuredLabItemDto)
  labItems?: StructuredLabItemDto[] | null;

  /// 医嘱 / 回家注意（2026-10-02 起语义收窄）
  @IsOptional()
  @IsString()
  treatment?: string;

  /// 这次做的检查（2026-10-02 新增）
  @IsOptional()
  @IsString()
  exams?: string;

  /// 体征：体温、体重、BCS 等（2026-10-02 新增）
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

  @IsOptional()
  @IsDateString()
  followUpDate?: string | null;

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
  @IsString()
  parentRecordId?: string | null;

  @IsOptional()
  @IsString()
  entrySource?: string;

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
}
