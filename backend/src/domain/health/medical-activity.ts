import { isCustomOrderPlaceholderMedicalRecord } from './structured-lab';
import { normalizeStructuredMedicationItems } from './structured-medication';

const DAY_MS = 86400000;

/**
 * 返回东八区（北京时间）当天日期 YYYY-MM-DD，不依赖服务器本地时区。
 */
export function toBeijingDateText(now: Date = new Date()): string {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const year = bj.getUTCFullYear();
  const month = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const day = String(bj.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 将 Prisma @db.Date / ISO 字符串 / YYYY-MM-DD 转为纯日历日字符串 YYYY-MM-DD。
 * 对 Date 对象使用北京时间（UTC+8）提取：
 * - Prisma @db.Date (YYYY-MM-DDT00:00:00.000Z) → 加 8 小时后仍为同日 YYYY-MM-DD；
 * - 东八区本地午夜 Date (前一日 T16:00:00.000Z) → 加 8 小时后亦准确还原为 YYYY-MM-DD。
 */
export function toCalendarDateText(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const direct = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (direct) return direct[1];
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return '';
    return toBeijingDateText(parsed);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return toBeijingDateText(value);
  }
  return '';
}

/**
 * 纯日历日加减天数（YYYY-MM-DD）。
 */
export function shiftDateTextDays(dateText: string, deltaDays: number): string {
  const ms = Date.parse(`${dateText}T00:00:00Z`);
  if (!Number.isFinite(ms)) return dateText;
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/**
 * 计算两个 YYYY-MM-DD 日期相差的天数（dateA - dateB）。
 */
export function diffCalendarDateDays(dateA: string, dateB: string): number {
  const aMs = Date.parse(`${dateA}T00:00:00Z`);
  const bMs = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return Number.NaN;
  return Math.round((aMs - bMs) / DAY_MS);
}

/**
 * 判断看病记录是否存在「当前在吃或长期维持」的有效药物（不含院内单次给药 IN_CLINIC）。
 * - 显式 RECOVERED 或定制订单占位记录直接返回 false；
 * - mode === 'LONG_TERM' 视为持续有效；
 * - 有明确 startDate（或回退到 visitDate）且 days > 0 时，闭区间 [start, start + days - 1] 内视为有效。
 */
export function hasActiveMedicationOnDate(
  record: any,
  todayText: string = toBeijingDateText(),
): boolean {
  if (!record || isCustomOrderPlaceholderMedicalRecord(record)) return false;
  const st = String(record?.status || '').toUpperCase();
  if (st === 'RECOVERED') return false;

  const visitDateText = toCalendarDateText(record?.visitDate);
  const meds = normalizeStructuredMedicationItems(
    record?.medicationItems,
    record?.medications,
    visitDateText || undefined,
  );
  const todayMs = Date.parse(`${todayText}T00:00:00Z`);

  for (const med of meds) {
    if (med.mode === 'IN_CLINIC') continue;
    if (med.mode === 'LONG_TERM') return true;
    const start = toCalendarDateText(med.startDate) || visitDateText;
    if (start && med.days && med.days > 0 && Number.isFinite(todayMs)) {
      const startMs = Date.parse(`${start}T00:00:00Z`);
      if (Number.isFinite(startMs) && todayMs <= startMs + (med.days - 1) * DAY_MS) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 统一客观活跃度判定（去手动看病状态管理后的唯一真源）：
 * 1. 定制订单占位记录 / 显式 RECOVERED → false；
 * 2. 历史显式 CHRONIC → true；
 * 3. 有未过期复诊日（followUpDate >= todayText）→ true；
 * 4. 有当前疗程内用药或 LONG_TERM 长期维持药（排除 IN_CLINIC）→ true；
 * 5. 近 recentWindowDays（默认 14）天内的新就诊记录（含家长刚用两段式快速记下的急病症状）→ true；
 * 6. 其余均归入平静历史病历 → false。
 */
export function isMedicalRecordCurrentlyActive(
  record: any,
  todayText: string = toBeijingDateText(),
  recentWindowDays = 14,
): boolean {
  if (!record || isCustomOrderPlaceholderMedicalRecord(record)) return false;
  const st = String(record?.status || '').toUpperCase();
  if (st === 'RECOVERED') return false;
  if (st === 'CHRONIC') return true;

  const followUpText = toCalendarDateText(record?.followUpDate);
  if (followUpText && followUpText >= todayText) return true;

  if (hasActiveMedicationOnDate(record, todayText)) return true;

  const visitDateText = toCalendarDateText(record?.visitDate);
  if (visitDateText && recentWindowDays >= 0) {
    const cutoffText = shiftDateTextDays(todayText, -recentWindowDays);
    if (visitDateText >= cutoffText) return true;
  }

  return false;
}

/**
 * 用于时间线、健康概览与转诊单的状态展示文案：
 * - RECOVERED / CHRONIC / 仍处于客观活跃期的记录：保留可读状态标签；
 * - 已超过 14 天且无未到期复诊、无活跃/长期用药的旧 TREATING 记录：返回空字符串，不再永久挂着「治疗中」。
 */
export function resolveEffectiveMedicalStatusLabel(
  record: any,
  formatStatus: (status: string | null | undefined) => string,
  todayText: string = toBeijingDateText(),
): string {
  const st = String(record?.status || '').toUpperCase();
  if (st === 'RECOVERED' || st === 'CHRONIC') {
    return formatStatus(st);
  }
  if (isMedicalRecordCurrentlyActive(record, todayText)) {
    return formatStatus(st || 'TREATING');
  }
  return '';
}
