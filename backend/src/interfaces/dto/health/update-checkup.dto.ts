import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { StructuredLabItemDto } from './structured-lab-item.dto';
import { StructuredAttachmentItemDto } from './structured-attachment-item.dto';

export class UpdateCheckupDto {
  @IsOptional()
  @IsString()
  checkupType?: string;

  @IsOptional()
  @IsDateString()
  checkupDate?: string;

  @IsOptional()
  @IsString()
  findings?: string;

  /// 化验数据原文（2026-10-02 新增）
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
  recommendations?: string;

  @IsOptional()
  @IsDateString()
  followUpDate?: string | null;

  /// 备注（2026-10-01 第五期新增）。
  /// 此前只有病史表有 notes，合并成「病例」表单后"就诊能写备注、体检不能"，
  /// 说不通。数据库已同步加列。
  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  hospitalName?: string;

  @IsOptional()
  @IsString()
  veterinarian?: string;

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
  @IsObject()
  specialMeta?: Record<string, unknown> | null;
}
