/**
 * 结构化医疗原件与症状短视频规范化工具（2026-12-26 看病/检查板块升级）。
 *
 * 与旧字段 `attachments: string[]` 严格双向无损兼容：
 *   1. 支持按语义分拣原件：病历/处方、化验报告、X光/B超影像、专项报告（过敏/基因等）、症状视频、其他资料
 *   2. 自动识别图片、PDF / Word / Excel 文档与 mp4 / mov / m4v / webm 症状短视频
 *   3. 任何时候都能从 `attachmentItems` 派生 `attachments: string[]`，老消费方零改动兼容
 */

export type HealthAttachmentCategory =
  | 'MEDICAL_DOC'
  | 'LAB_REPORT'
  | 'IMAGING'
  | 'SPECIAL_REPORT'
  | 'SYMPTOM_VIDEO'
  | 'OTHER';

export type HealthAttachmentFileType =
  | 'image'
  | 'pdf'
  | 'doc'
  | 'docx'
  | 'xls'
  | 'xlsx'
  | 'video';

export interface StructuredAttachmentItem {
  url: string;
  category: HealthAttachmentCategory;
  label?: string | null;
  fileType: HealthAttachmentFileType;
  durationSec?: number | null;
}

export const HEALTH_ATTACHMENT_CATEGORIES: readonly HealthAttachmentCategory[] = [
  'MEDICAL_DOC',
  'LAB_REPORT',
  'IMAGING',
  'SPECIAL_REPORT',
  'SYMPTOM_VIDEO',
  'OTHER',
];

export const HEALTH_ATTACHMENT_CATEGORY_LABELS: Record<
  HealthAttachmentCategory,
  string
> = {
  MEDICAL_DOC: '病历/处方',
  LAB_REPORT: '化验报告',
  IMAGING: 'X光/B超影像',
  SPECIAL_REPORT: '专项报告',
  SYMPTOM_VIDEO: '症状视频',
  OTHER: '检查原件',
};

const VALID_CATEGORIES = new Set<string>(HEALTH_ATTACHMENT_CATEGORIES);
const VALID_FILE_TYPES = new Set<string>([
  'image',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'video',
]);

function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveHealthAttachmentFileType(
  url: unknown,
  explicitType?: unknown,
): HealthAttachmentFileType {
  const rawExplicit = cleanText(explicitType).toLowerCase();
  if (VALID_FILE_TYPES.has(rawExplicit)) {
    return rawExplicit as HealthAttachmentFileType;
  }

  const full = cleanText(url);
  const extParamMatch = full.match(/[?&]ext=([a-z0-9]+)/i);
  const extCandidate = extParamMatch ? `.${extParamMatch[1].toLowerCase()}` : '';
  const cleanPath = `${full.split('?')[0].split('#')[0].toLowerCase()} ${extCandidate}`;

  if (/\.(mp4|mov|m4v|webm)\b/i.test(cleanPath)) return 'video';
  if (/\.pdf\b/i.test(cleanPath)) return 'pdf';
  if (/\.docx\b/i.test(cleanPath)) return 'docx';
  if (/\.doc\b/i.test(cleanPath)) return 'doc';
  if (/\.xlsx\b/i.test(cleanPath)) return 'xlsx';
  if (/\.xls\b/i.test(cleanPath)) return 'xls';
  return 'image';
}

export function normalizeAttachmentCategory(
  rawCategory: unknown,
  fileType: HealthAttachmentFileType,
  fallbackCategory: HealthAttachmentCategory = 'OTHER',
): HealthAttachmentCategory {
  if (fileType === 'video') {
    return 'SYMPTOM_VIDEO';
  }
  const upper = cleanText(rawCategory).toUpperCase();
  if (VALID_CATEGORIES.has(upper)) {
    return upper as HealthAttachmentCategory;
  }
  return fallbackCategory;
}

function normalizeDurationSec(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.min(300, Math.max(1, Math.round(num)));
}

export function formatAttachmentDefaultLabel(
  category: HealthAttachmentCategory,
  index: number,
  fileType: HealthAttachmentFileType,
): string {
  const base = HEALTH_ATTACHMENT_CATEGORY_LABELS[category] || '检查原件';
  const seq = index + 1;
  if (fileType === 'video') return `${base} ${seq}`;
  if (fileType !== 'image') return `${base} ${seq}.${fileType}`;
  return `${base} ${seq}`;
}

export function normalizeStructuredAttachmentItems(
  rawItems: unknown,
  fallbackUrls?: string[] | null,
  defaultCategory: HealthAttachmentCategory = 'OTHER',
): StructuredAttachmentItem[] {
  const byUrl = new Map<string, StructuredAttachmentItem>();
  const order: string[] = [];

  const upsert = (candidate: {
    url: string;
    category?: unknown;
    label?: unknown;
    fileType?: unknown;
    durationSec?: unknown;
  }) => {
    const url = cleanText(candidate.url);
    if (!url) return;
    const fileType = resolveHealthAttachmentFileType(url, candidate.fileType);
    const category = normalizeAttachmentCategory(
      candidate.category,
      fileType,
      defaultCategory,
    );
    const labelText = cleanText(candidate.label).slice(0, 80);
    const durationSec =
      fileType === 'video' ? normalizeDurationSec(candidate.durationSec) : undefined;

    const existing = byUrl.get(url);
    if (existing) {
      byUrl.set(url, {
        url,
        fileType: existing.fileType === 'image' && fileType !== 'image' ? fileType : existing.fileType,
        category:
          existing.category !== 'OTHER' ? existing.category : category,
        ...(existing.label || labelText
          ? { label: existing.label || labelText }
          : {}),
        ...(existing.durationSec ?? durationSec
          ? { durationSec: existing.durationSec ?? durationSec }
          : {}),
      });
      return;
    }

    order.push(url);
    byUrl.set(url, {
      url,
      category,
      fileType,
      ...(labelText ? { label: labelText } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    });
  };

  if (Array.isArray(rawItems)) {
    for (const entry of rawItems) {
      if (typeof entry === 'string') {
        upsert({ url: entry });
        continue;
      }
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      upsert({
        url: cleanText(obj.url || obj.sourceUrl),
        category: obj.category,
        label: obj.label || obj.name,
        fileType: obj.fileType,
        durationSec: obj.durationSec,
      });
    }
  }

  if (Array.isArray(fallbackUrls)) {
    for (const rawUrl of fallbackUrls) {
      upsert({ url: cleanText(rawUrl) });
    }
  }

  return order.map((url) => byUrl.get(url)!).filter(Boolean);
}

export function deriveAttachmentUrls(
  items: StructuredAttachmentItem[] | null | undefined,
  fallbackUrls?: string[] | null,
): string[] {
  const normalized = normalizeStructuredAttachmentItems(items, fallbackUrls);
  return normalized.map((item) => item.url);
}
