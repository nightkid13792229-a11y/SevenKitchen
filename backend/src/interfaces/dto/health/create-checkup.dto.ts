import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { StructuredLabItemDto } from './structured-lab-item.dto';
import { StructuredAttachmentItemDto } from './structured-attachment-item.dto';

export class CreateCheckupDto {
  @IsOptional()
  @IsUUID()
  dogId?: string; // Optional since it comes from URL parameter :dogId

  @IsOptional()
  @IsString()
  checkupType?: string;

  @IsDateString()
  checkupDate!: string;

  @IsOptional()
  @IsString()
  findings?: string;

  /// 化验数据原文（2026-10-02 新增）：化验单上的逐项数值，
  /// 与"医生写的结论"分开存，家长/营养师各看各的。
  @IsOptional()
  @IsString()
  labValues?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StructuredLabItemDto)
  labItems?: StructuredLabItemDto[];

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
  attachmentItems?: StructuredAttachmentItemDto[];

  @IsOptional()
  @IsString()
  entrySource?: string;

  @IsOptional()
  @IsObject()
  specialMeta?: Record<string, unknown> | null;
}
