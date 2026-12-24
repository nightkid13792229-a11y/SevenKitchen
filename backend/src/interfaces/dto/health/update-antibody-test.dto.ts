import {
  IsArray,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';

/** 抗体检测记录 · 修改（字段语义同 Create；`undefined` = 别动它） */
export class UpdateAntibodyTestDto {
  @IsOptional()
  @IsUUID()
  dogId?: string;

  @IsOptional()
  @IsDateString()
  testedAt?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targets?: string[];

  @IsOptional()
  @IsIn(['PASS', 'FAIL', 'UNKNOWN'])
  result?: 'PASS' | 'FAIL' | 'UNKNOWN';

  @IsOptional()
  @IsString()
  value?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  /** 核心三项判定（2026-12-25）：ALL_PASS / ANY_FAIL / PARTIAL_OR_UNKNOWN */
  @IsOptional()
  @IsIn(['ALL_PASS', 'ANY_FAIL', 'PARTIAL_OR_UNKNOWN'])
  coreOutcome?: 'ALL_PASS' | 'ANY_FAIL' | 'PARTIAL_OR_UNKNOWN';

  /** 核心三项分项明细（传 null 可清空已保存的分项数字） */
  @IsOptional()
  @IsObject()
  antigenDetails?: Record<string, { result?: string; value?: string }> | null;

  /** ⚠️ 已废弃（2026-10-30 · #1）：复查日由系统按 1 年算；传了会被忽略。 */
  @IsOptional()
  @IsDateString()
  nextReviewAt?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attachments?: string[];
}
