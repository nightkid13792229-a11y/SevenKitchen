import { Expose, Transform } from 'class-transformer';
import { TimezoneUtil } from '../../../utils/timezone.util';
import type { StructuredLabItem } from '../../../domain/health/structured-lab';
import type { StructuredMedicationItem } from '../../../domain/health/structured-medication';
import type { StructuredAttachmentItem } from '../../../domain/health/structured-attachment';

export class MedicalRecordResponseDto {
  @Expose()
  id!: string;

  @Expose()
  dogId!: string;

  @Expose()
  @Transform(({ value }) => {
    // 使用上海时区转换，避免UTC导致的日期偏移
    return TimezoneUtil.toShanghaiDateString(value);
  })
  visitDate!: string;

  @Expose()
  chiefComplaint!: string;

  @Expose()
  diagnosis!: string;

  /// 化验数据原文（2026-10-02 新增）
  @Expose()
  labValues!: string | null;

  @Expose()
  labItems!: StructuredLabItem[] | null;

  /// 医嘱 / 回家注意
  @Expose()
  treatment!: string | null;

  /// 这次做的检查
  @Expose()
  exams!: string | null;

  /// 体征
  @Expose()
  vitals!: string | null;

  @Expose()
  medications!: string[];

  @Expose()
  medicationItems!: StructuredMedicationItem[] | null;

  @Expose()
  status!: string;

  @Expose()
  @Transform(({ value }) => {
    // 使用上海时区转换，避免UTC导致的日期偏移
    return value ? TimezoneUtil.toShanghaiDateString(value) : null;
  })
  followUpDate!: string | null;

  @Expose()
  hospitalName!: string | null;

  @Expose()
  veterinarian!: string | null;

  @Expose()
  notes!: string | null;

  @Expose()
  parentRecordId!: string | null;

  @Expose()
  entrySource!: string;

  @Expose()
  attachments!: string[];

  @Expose()
  attachmentItems!: StructuredAttachmentItem[] | null;

  @Expose()
  createdAt!: string;

  @Expose()
  updatedAt!: string;
}

export class MedicalRecordListResponseDto {
  @Expose()
  total!: number;

  @Expose()
  records!: MedicalRecordResponseDto[];
}
