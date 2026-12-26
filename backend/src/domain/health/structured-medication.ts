/**
 * 结构化用药明细规范化与合并工具（2026-12-15 健康管理优化；2026-12-26 临床升级扩展）。
 *
 * 严格遵循产品底线：
 *   - 每日重复频次只允许 1 / 2 / 3 次（匹配微信手机日历精准支持的每日重复能力，避免隔日误响导致多喂药）
 *   - 支持临床真实给药模式（mode）：
 *     · DAILY           ：常规按日服药（结合 freq 1/2/3 与 days）
 *     · IN_CLINIC       ：医院当场已打针/院内处置（不进入回家喂药提醒，但完整记入转诊病历）
 *     · LONG_TERM       ：慢性病长期维持用药（常驻医生转诊单“当前在吃药”）
 *     · EVERY_OTHER_DAY ：隔天 1 次
 *     · AS_NEEDED       ：按需使用（症状出现时使用）
 *   - 支持选填单次剂量（dose，如 "半片"、"1.25mg/次"）
 *   - 与旧字段 MedicalRecord.medications (string[]) 双向无损兼容
 */

export type MedicationDailyFreq = 1 | 2 | 3;

export type MedicationMode =
  | 'DAILY'
  | 'IN_CLINIC'
  | 'LONG_TERM'
  | 'EVERY_OTHER_DAY'
  | 'AS_NEEDED';

export const MEDICATION_MODES: readonly MedicationMode[] = [
  'DAILY',
  'IN_CLINIC',
  'LONG_TERM',
  'EVERY_OTHER_DAY',
  'AS_NEEDED',
];

export interface StructuredMedicationItem {
  name: string;
  freq?: MedicationDailyFreq | null;
  days?: number | null;
  startDate?: string | null;
  times?: string[] | null;
  mode?: MedicationMode | null;
  dose?: string | null;
}

const DATE_TEXT_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_TEXT_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const VALID_MODES = new Set<string>(MEDICATION_MODES);

function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeMedicationKey(name: unknown): string {
  return cleanText(name)
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function normalizeMedicationMode(
  value: unknown,
): MedicationMode | undefined {
  const raw = cleanText(value);
  if (!raw) return undefined;
  const upper = raw.toUpperCase();
  if (VALID_MODES.has(upper)) {
    return upper as MedicationMode;
  }
  if (/院内|医院打针|已打针|皮下注射|静脉|肌注|肌肉注射|\bsc\b|\biv\b|\bim\b/i.test(raw)) {
    return 'IN_CLINIC';
  }
  if (/长期|终身|持续维持/i.test(raw)) {
    return 'LONG_TERM';
  }
  if (/隔天|隔日|每两天|\bq48h\b|\bqod\b/i.test(raw)) {
    return 'EVERY_OTHER_DAY';
  }
  if (/按需|必要时|\bprn\b/i.test(raw)) {
    return 'AS_NEEDED';
  }
  if (/每日|每天|常规/i.test(raw)) {
    return 'DAILY';
  }
  return undefined;
}

export function normalizeMedicationDose(value: unknown): string | undefined {
  const text = cleanText(value).slice(0, 60);
  return text || undefined;
}

export function normalizeMedicationFreq(value: unknown): MedicationDailyFreq | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  if (num === 1 || num === 2 || num === 3) {
    return num;
  }
  const text = cleanText(value);
  if (!text) return undefined;
  if (/每日?\s*1\s*次|一天\s*1\s*次|一日\s*1\s*次|\bqid\b|\bqd\b|\bsid\b/i.test(text)) {
    if (/\bqid\b/i.test(text)) return undefined;
    return 1;
  }
  if (/每日?\s*2\s*次|一天\s*2\s*次|一日\s*2\s*次|早晚各一?次|\bbid\b/i.test(text)) {
    return 2;
  }
  if (/每日?\s*3\s*次|一天\s*3\s*次|一日\s*3\s*次|早中晚各一?次|\btid\b/i.test(text)) {
    return 3;
  }
  return undefined;
}

export function normalizeMedicationDays(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const raw = typeof value === 'number' ? value : Number(String(value).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(raw)) return undefined;
  const rounded = Math.round(raw);
  if (rounded < 1 || rounded > 365) return undefined;
  return rounded;
}

export function normalizeMedicationStartDate(value: unknown): string | undefined {
  const text = cleanText(value).slice(0, 10);
  if (!DATE_TEXT_RE.test(text)) return undefined;
  return text;
}

export function normalizeMedicationTimes(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const t = cleanText(item);
    if (!TIME_TEXT_RE.test(t) || seen.has(t)) continue;
    seen.add(t);
    result.push(t);
    if (result.length >= 3) break;
  }
  return result.length > 0 ? result : undefined;
}

function mergeTwoItems(
  prev: StructuredMedicationItem,
  next: StructuredMedicationItem,
): StructuredMedicationItem {
  return {
    name: prev.name.length >= next.name.length ? prev.name : next.name,
    mode: prev.mode ?? next.mode ?? undefined,
    dose: prev.dose ?? next.dose ?? undefined,
    freq: prev.freq ?? next.freq ?? undefined,
    days: prev.days ?? next.days ?? undefined,
    startDate: prev.startDate ?? next.startDate ?? undefined,
    times:
      prev.times && prev.times.length > 0
        ? prev.times
        : next.times && next.times.length > 0
          ? next.times
          : undefined,
  };
}

function stripUndefinedFields(item: StructuredMedicationItem): StructuredMedicationItem {
  const cleaned: StructuredMedicationItem = { name: item.name };
  if (item.mode && item.mode !== 'DAILY') {
    cleaned.mode = item.mode;
  }
  if (item.dose) cleaned.dose = item.dose;
  if (item.mode !== 'IN_CLINIC') {
    if (item.freq !== undefined && item.freq !== null) cleaned.freq = item.freq;
    if (item.mode !== 'LONG_TERM' && item.days !== undefined && item.days !== null) {
      cleaned.days = item.days;
    }
    if (item.startDate) cleaned.startDate = item.startDate;
    if (item.times && item.times.length > 0) cleaned.times = item.times;
  }
  return cleaned;
}

/**
 * 规范化前端或 AI 提取的结构化用药数组，并与纯药名数组去重合并。
 */
export function normalizeStructuredMedicationItems(
  rawItems: unknown,
  fallbackNames?: string[] | null,
  defaultStartDate?: string | null,
): StructuredMedicationItem[] {
  const byKey = new Map<string, StructuredMedicationItem>();
  const order: string[] = [];
  const normalizedDefaultStart = normalizeMedicationStartDate(defaultStartDate);

  const upsert = (candidate: StructuredMedicationItem) => {
    const key = normalizeMedicationKey(candidate.name);
    if (!key) return;
    const prev = byKey.get(key);
    if (prev) {
      byKey.set(key, stripUndefinedFields(mergeTwoItems(prev, candidate)));
      return;
    }
    order.push(key);
    byKey.set(key, stripUndefinedFields(candidate));
  };

  if (Array.isArray(rawItems)) {
    for (const entry of rawItems) {
      if (typeof entry === 'string') {
        const name = cleanText(entry);
        if (name) upsert({ name });
        continue;
      }
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const name = cleanText(obj.name || obj.drugName || obj.medication);
      if (!name) continue;
      const mode = normalizeMedicationMode(obj.mode ?? obj.route);
      const dose = normalizeMedicationDose(obj.dose ?? obj.dosage);
      const freq =
        mode === 'IN_CLINIC' || mode === 'EVERY_OTHER_DAY' || mode === 'AS_NEEDED'
          ? undefined
          : normalizeMedicationFreq(obj.freq ?? obj.frequency ?? obj.dailyFreq);
      const days =
        mode === 'IN_CLINIC' || mode === 'LONG_TERM'
          ? undefined
          : normalizeMedicationDays(obj.days ?? obj.durationDays);
      const shouldSetStart =
        mode !== 'IN_CLINIC' &&
        (days !== undefined || freq !== undefined || mode === 'LONG_TERM' || mode === 'EVERY_OTHER_DAY');
      const startDate =
        mode === 'IN_CLINIC'
          ? undefined
          : normalizeMedicationStartDate(obj.startDate) ??
            (shouldSetStart ? normalizedDefaultStart : undefined);
      const times = mode === 'IN_CLINIC' ? undefined : normalizeMedicationTimes(obj.times);
      upsert({ name, mode, dose, freq, days, startDate, times });
    }
  }

  if (Array.isArray(fallbackNames)) {
    for (const rawName of fallbackNames) {
      const name = cleanText(rawName);
      if (!name) continue;
      upsert({ name });
    }
  }

  return order.map((key) => byKey.get(key)!).filter(Boolean);
}

/**
 * 合并多页识别出的结构化用药（按规范药名去重，保留更完整的频次/天数/时间/模式/剂量）。
 */
export function mergeStructuredMedicationItems(
  existing: unknown,
  incoming: unknown,
  defaultStartDate?: string | null,
): StructuredMedicationItem[] {
  const first = normalizeStructuredMedicationItems(existing, undefined, defaultStartDate);
  const second = normalizeStructuredMedicationItems(incoming, undefined, defaultStartDate);
  return normalizeStructuredMedicationItems([...first, ...second], undefined, defaultStartDate);
}

/**
 * 从结构化用药派生纯药名列表，保证食谱设计器、时间线等老消费方零改动兼容。
 */
export function deriveMedicationNames(
  items: StructuredMedicationItem[] | null | undefined,
  fallbackNames?: string[] | null,
): string[] {
  const normalized = normalizeStructuredMedicationItems(items, fallbackNames);
  return normalized.map((item) => item.name);
}

/**
 * 把用药格式化成简洁可读摘要（用于看病转检查保留至备注、转诊单与照护卡展示）。
 */
export function formatMedicationSummary(
  items: StructuredMedicationItem[] | null | undefined,
  fallbackNames?: string[] | null,
): string {
  const normalized = normalizeStructuredMedicationItems(items, fallbackNames);
  if (normalized.length === 0) return '';
  return normalized
    .map((item) => {
      const meta: string[] = [];
      if (item.mode === 'IN_CLINIC') {
        meta.push('医院已打针/处置');
      } else if (item.mode === 'LONG_TERM') {
        meta.push('长期维持');
      } else if (item.mode === 'EVERY_OTHER_DAY') {
        meta.push('隔天1次');
      } else if (item.mode === 'AS_NEEDED') {
        meta.push('按需使用');
      }
      if (item.freq) meta.push(`每日${item.freq}次`);
      if (item.dose) meta.push(item.dose);
      if (item.days) meta.push(`共${item.days}天`);
      return meta.length > 0 ? `${item.name}（${meta.join('，')}）` : item.name;
    })
    .join('、');
}
