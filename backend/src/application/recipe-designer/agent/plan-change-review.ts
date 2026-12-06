import { createHash } from 'crypto';
import type { PlanChangeSemanticCandidate } from './design-context.types';

export interface PlanChangeSemanticReviewInput {
  sourceDraftId: string;
  planSummary: string;
  hardChanges: string[];
  semanticCandidates: PlanChangeSemanticCandidate[];
  /**
   * 轻量模型调用器（由外部注入，便于单测和按用途选模型）。
   * 仅在 hardChanges 为空且 semanticCandidates 非空时才会被调用。
   */
  invokeModel?: (
    systemPrompt: string,
    userPayload: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
}

export interface PlanChangeSemanticReviewResult {
  hasSubstantialChange: boolean;
  changes: string[];
  reviewNote: string | null;
  semanticReviewed: boolean;
}

interface CacheEntry {
  expiresAt: number;
  result: PlanChangeSemanticReviewResult;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const semanticReviewCache = new Map<string, CacheEntry>();

export function clearPlanChangeReviewCache(): void {
  semanticReviewCache.clear();
}

const SEMANTIC_REVIEW_SYSTEM_PROMPT = [
  '你是犬临床营养复购审核助手，负责判断老客新订单中的“自由文本变动”或“新增体检/就诊记录”是否构成影响营养管理方案的【实质性变化】。',
  '',
  '判定准则：',
  '1. 非实质性变化（hasSubstantialChange = false）：',
  '   - 仅修正错别字、标点、语序或同义改写（如“胆尼淤积”→“胆泥淤积”）；',
  '   - 仅增删礼貌客套话、发货/口味随口叮嘱（不影响疾病限制或营养素上下限）；',
  '   - 新增体检/复查记录的结论明确为“各项正常 / 未见异常 / 指标稳定无变化”。',
  '2. 实质性变化（hasSubstantialChange = true）：',
  '   - 新增或加重的疾病、症状、过敏/不耐受、肠胃不适（如软便、呕吐、胆泥加重、胰腺炎复发）；',
  '   - 体检/就诊记录出现异常指标、新诊断、复查恶化或兽医提出新饮食要求；',
  '   - 信息不完整、看不出体检/就诊是否正常时，保守判为 true（宁可提醒营养师，绝不漏判）。',
  '',
  '只输出严格 JSON：',
  '{"hasSubstantialChange": boolean, "reason": "不超过28字的简洁中文结论", "substantialItems": ["若为true，列出1-3条具体实质变化短语；若为false返回空数组"]}',
].join('\n');

function buildCacheKey(input: {
  sourceDraftId: string;
  planSummary: string;
  semanticCandidates: PlanChangeSemanticCandidate[];
}): string {
  const payload = JSON.stringify({
    sourceDraftId: input.sourceDraftId,
    planSummary: input.planSummary,
    semanticCandidates: input.semanticCandidates.map((c) => ({
      field: c.field,
      before: c.before,
      after: c.after,
    })),
  });
  return createHash('sha256').update(payload).digest('hex');
}

function getCached(key: string): PlanChangeSemanticReviewResult | null {
  const entry = semanticReviewCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    semanticReviewCache.delete(key);
    return null;
  }
  return entry.result;
}

function setCached(key: string, result: PlanChangeSemanticReviewResult): void {
  if (semanticReviewCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = semanticReviewCache.keys().next().value;
    if (oldestKey) semanticReviewCache.delete(oldestKey);
  }
  semanticReviewCache.set(key, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    result,
  });
}

function conservativeFallback(
  semanticCandidates: PlanChangeSemanticCandidate[],
): PlanChangeSemanticReviewResult {
  return {
    hasSubstantialChange: true,
    changes: semanticCandidates.map((c) => c.defaultChangeText),
    reviewNote: null,
    semanticReviewed: false,
  };
}

/**
 * 两层老客复购差异复核：
 * - 无任何变化 → 0 模型调用，直接无实质变化；
 * - 命中硬变化 → 0 模型调用，直接判定有实质变化（不让模型推翻客观硬事实）；
 * - 仅触发自由文本/新增体检就诊 → 轻量模型语义复核 + 内存缓存 + 失败保守回退。
 */
export async function reviewPlanChangeSemantics(
  input: PlanChangeSemanticReviewInput,
): Promise<PlanChangeSemanticReviewResult> {
  const { hardChanges, semanticCandidates } = input;

  if (hardChanges.length === 0 && semanticCandidates.length === 0) {
    return {
      hasSubstantialChange: false,
      changes: [],
      reviewNote: null,
      semanticReviewed: false,
    };
  }

  if (hardChanges.length > 0) {
    return {
      hasSubstantialChange: true,
      changes: [
        ...hardChanges,
        ...semanticCandidates.map((c) => c.defaultChangeText),
      ],
      reviewNote: null,
      semanticReviewed: false,
    };
  }

  if (!input.invokeModel) {
    return conservativeFallback(semanticCandidates);
  }

  const cacheKey = buildCacheKey({
    sourceDraftId: input.sourceDraftId,
    planSummary: input.planSummary,
    semanticCandidates,
  });
  const cached = getCached(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const parsed = await input.invokeModel(SEMANTIC_REVIEW_SYSTEM_PROMPT, {
      previousPlanSummary: input.planSummary,
      diffs: semanticCandidates.map((c) => ({
        field: c.field,
        label: c.label,
        before: c.before,
        after: c.after,
      })),
    });

    if (typeof parsed?.hasSubstantialChange !== 'boolean') {
      return conservativeFallback(semanticCandidates);
    }

    const reason =
      typeof parsed.reason === 'string'
        ? parsed.reason.trim().slice(0, 60)
        : '';

    if (!parsed.hasSubstantialChange) {
      const result: PlanChangeSemanticReviewResult = {
        hasSubstantialChange: false,
        changes: [],
        reviewNote: reason
          ? `已复核：${reason}`
          : '已复核：仅字面微调或无异常记录',
        semanticReviewed: true,
      };
      setCached(cacheKey, result);
      return result;
    }

    const substantialItems = Array.isArray(parsed.substantialItems)
      ? parsed.substantialItems
          .map((item) => String(item ?? '').trim())
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const changes =
      substantialItems.length > 0
        ? substantialItems
        : reason
          ? [reason]
          : semanticCandidates.map((c) => c.defaultChangeText);

    const result: PlanChangeSemanticReviewResult = {
      hasSubstantialChange: true,
      changes,
      reviewNote: reason ? `已复核：${reason}` : null,
      semanticReviewed: true,
    };
    setCached(cacheKey, result);
    return result;
  } catch {
    // 故障/超时保守回退：绝不静默漏判，也不缓存失败结果
    return conservativeFallback(semanticCandidates);
  }
}
