import { Expose, Transform } from 'class-transformer';
import { TimezoneUtil } from '../../../utils/timezone.util';
import type { StructuredLabItem } from '../../../domain/health/structured-lab';

export class CheckupRecordResponseDto {
  @Expose()
  id!: string;

  @Expose()
  dogId!: string;

  @Expose()
  checkupType!: string;

  @Expose()
  @Transform(({ value }) => {
    // 使用上海时区转换，避免UTC导致的日期偏移
    return TimezoneUtil.toShanghaiDateString(value);
  })
  checkupDate!: string;

  @Expose()
  findings!: string | null;

  /// 化验数据原文（2026-10-02 新增）
  @Expose()
  labValues!: string | null;

  @Expose()
  labItems!: StructuredLabItem[] | null;

  @Expose()
  recommendations!: string | null;

  @Expose()
  @Transform(({ value }) => {
    return value ? TimezoneUtil.toShanghaiDateString(value) : null;
  })
  followUpDate!: string | null;

  @Expose()
  notes!: string | null;

  @Expose()
  hospitalName!: string | null;

  @Expose()
  veterinarian!: string | null;

  @Expose()
  attachments!: string[];

  @Expose()
  createdAt!: string;

  @Expose()
  updatedAt!: string;
}

export class CheckupRecordListResponseDto {
  @Expose()
  total!: number;

  @Expose()
  records!: CheckupRecordResponseDto[];
}
