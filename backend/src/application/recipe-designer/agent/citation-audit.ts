/**
 * 引用审计（C3，2026-11-22）。
 *
 * 只做一件事：把方案约束里的 citationId 和本次运行中知识库真正返回过的
 * 页/锚点对一遍。对不上只标记“未核验”，不阻断——避免因为模型写法不一致
 * 把正常方案卡死。
 */
import type { AgentNutritionPlan } from './propose-plan';
import { AgentToolError } from './agent-types';
import { isAllowedAcademicHost } from './academic-web-search.service';

export interface CitationAudit {
  checkedAt: string;
  citedCount: number;
  verified: string[];
  unverified: string[];
}

/** 从 kb_find / kb_read 的结果里收集可被 citationId 引用的 id。 */
export function collectKnowledgeCitationIds(
  toolName: string,
  data: unknown,
): string[] {
  if (!isRecord(data)) return [];
  const ids = new Set<string>();

  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) {
      ids.add(value.trim());
    }
  };
  const addPage = (documentId: unknown, pageNo: unknown, anchor: unknown) => {
    add(anchor);
    const doc = typeof documentId === 'string' ? documentId.trim() : '';
    const page = Number(pageNo);
    if (doc && Number.isFinite(page)) {
      add(`${doc}:${page}`);
      add(`${doc}#${page}`);
      add(`${doc}:${page}:page`);
    }
  };

  if (toolName === 'kb_find' && Array.isArray(data.hits)) {
    for (const hit of data.hits) {
      if (!isRecord(hit)) continue;
      addPage(hit.documentId, hit.pageNo, hit.anchor);
      add(hit.blockId);
    }
  }
  if (toolName === 'kb_read' && Array.isArray(data.pages)) {
    for (const page of data.pages) {
      if (!isRecord(page)) continue;
      addPage(data.documentId, page.pageNo, page.anchor);
    }
  }
  return [...ids];
}

/** 对方案约束的 citationId 做核验；没有 citationId 的约束不参与。 */
export function auditPlanCitations(
  plan: AgentNutritionPlan,
  verifiedIds: Iterable<string>,
): CitationAudit {
  const verifiedSet = new Set(
    [...verifiedIds].map((id) => String(id).trim()).filter(Boolean),
  );
  const cited = (plan.constraints ?? [])
    .map((constraint) => String(constraint.citationId ?? '').trim())
    .filter(Boolean);
  const uniqueCited = [...new Set(cited)];
  const verified = uniqueCited.filter((id) => verifiedSet.has(id));
  const unverified = uniqueCited.filter((id) => !verifiedSet.has(id));
  return {
    checkedAt: new Date().toISOString(),
    citedCount: uniqueCited.length,
    verified,
    unverified,
  };
}

function normalizeVerifiedUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 从 academic_web_search / academic_web_read 的返回结果中收集本次已核验的学术 URL。 */
export function collectVerifiedAcademicUrls(
  toolName: string,
  data: unknown,
): string[] {
  if (!isRecord(data)) return [];
  const urls = new Set<string>();
  const addUrl = (raw: unknown) => {
    const normalized = normalizeVerifiedUrl(raw);
    if (!normalized) return;
    urls.add(normalized);
    if (typeof raw === 'string' && raw.trim()) {
      urls.add(raw.trim());
    }
  };

  if (toolName === 'academic_web_search' && Array.isArray(data.results)) {
    for (const hit of data.results) {
      if (isRecord(hit)) {
        addUrl(hit.url);
      }
    }
  }
  if (toolName === 'academic_web_read') {
    addUrl(data.url);
  }
  return [...urls];
}

/**
 * 强校验营养方案（constraints 与 nonNutrient）中的学术来源链接：
 * - 若标注为 ACADEMIC_WEB，必须附带非空 sourceUrl；
 * - 任何 sourceUrl 必须属于权威学术域名白名单，且必须在本会话 academic_web_search/read 返回中出现过。
 */
export function assertVerifiedAcademicUrls(
  plan: Pick<AgentNutritionPlan, 'constraints' | 'nonNutrient'>,
  verifiedUrls: Iterable<string>,
): void {
  const verifiedRawSet = new Set<string>();
  const verifiedNormalizedSet = new Set<string>();
  for (const raw of verifiedUrls) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const trimmed = raw.trim();
    verifiedRawSet.add(trimmed);
    const normalized = normalizeVerifiedUrl(trimmed);
    if (normalized) {
      verifiedNormalizedSet.add(normalized);
    }
  }

  const items: Array<{
    label?: string;
    sourceType?: string;
    sourceUrl?: string;
  }> = [...(plan.constraints ?? []), ...(plan.nonNutrient ?? [])];

  for (const item of items) {
    const label = item.label?.trim() || '方案条款';
    const rawUrl =
      typeof item.sourceUrl === 'string' ? item.sourceUrl.trim() : '';

    if (item.sourceType === 'ACADEMIC_WEB' && !rawUrl) {
      throw new AgentToolError(
        'UNVERIFIED_ACADEMIC_URL',
        `「${label}」标记为 ACADEMIC_WEB 学术来源，但缺少 sourceUrl；请先调用 academic_web_search 检索可信文献后再引用真实链接。`,
      );
    }
    if (!rawUrl) continue;

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new AgentToolError(
        'UNVERIFIED_ACADEMIC_URL',
        `「${label}」的 sourceUrl（${rawUrl}）格式无效，属于非可信学术域名或非法链接。`,
      );
    }
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !isAllowedAcademicHost(parsed.hostname)
    ) {
      throw new AgentToolError(
        'UNVERIFIED_ACADEMIC_URL',
        `「${label}」引用的 ${rawUrl} 属于非可信学术域名，禁止引用社区帖子或商业品牌营销链接。`,
      );
    }
    parsed.hash = '';
    const normalized = parsed.toString();
    if (
      !verifiedNormalizedSet.has(normalized) &&
      !verifiedRawSet.has(rawUrl)
    ) {
      throw new AgentToolError(
        'UNVERIFIED_ACADEMIC_URL',
        `「${label}」引用的 ${rawUrl} 未经本次检索核验，请先调用 academic_web_search 或 academic_web_read 获取并核验真实来源后再引用。`,
      );
    }
  }
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
