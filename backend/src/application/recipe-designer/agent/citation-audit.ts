/**
 * 引用审计（C3，2026-11-22）。
 *
 * 只做一件事：把方案约束里的 citationId 和本次运行中知识库真正返回过的
 * 页/锚点对一遍。对不上只标记“未核验”，不阻断——避免因为模型写法不一致
 * 把正常方案卡死。
 */
import type { AgentNutritionPlan } from './propose-plan';
import { AgentToolError } from './agent-types';
import {
  isAllowedAcademicHost,
  type AcademicReadStatus,
} from './academic-web-search.service';

export type { AcademicReadStatus } from './academic-web-search.service';

export type AcademicUrlLifecycleStatus = 'SEARCH_ONLY' | AcademicReadStatus;
export type AcademicUrlStatus = AcademicUrlLifecycleStatus;

export interface AcademicUrlStatusEntry {
  url: string;
  normalizedUrl: string;
  /** 若读取发生副本解析（如闭源期刊通过开放索引命中 PMC 免费副本），记录配对落点 URL */
  resolvedUrl?: string;
  status: AcademicUrlLifecycleStatus;
  sourceChannel?: string;
  title?: string;
  note?: string;
}

export interface AcademicToolMessageLike {
  role?: string | null;
  toolName?: string | null;
  toolArgs?: unknown;
  toolResult?: unknown;
}

export type ValueSourceGrade =
  | 'SOURCE_EXACT'
  | 'SOURCE_DERIVED'
  | 'CLINICAL_JUDGMENT'
  | 'USER_SPECIFIED';

export type QuoteVerificationStatus =
  | 'VERIFIED'
  | 'UNVERIFIED'
  | 'IMAGE_PAGE_SKIPPED'
  | 'NOT_APPLICABLE';

export interface PlanItemGroundingFlag {
  section: 'constraint' | 'nonNutrient';
  key: string;
  label: string;
  valueSourceGrade?: ValueSourceGrade;
  academicReadStatus?: AcademicUrlStatus;
  quoteStatus: QuoteVerificationStatus;
}

export interface PlanAdvisoryNote {
  severity: 'WARN' | 'INFO';
  targetKey?: string;
  message: string;
}

export interface PlanAdvisoryReview {
  status: 'PASSED' | 'HAS_NOTES' | 'SKIPPED';
  reviewedAt: string;
  latencyMs: number;
  notes: PlanAdvisoryNote[];
}

export interface CitationAuditBase {
  checkedAt: string;
  citedCount: number;
  verified: string[];
  unverified: string[];
  /** 每条约束/非数值约束的结构化透明来源与原文摘录软核对标记（非阻断） */
  itemFlags?: PlanItemGroundingFlag[];
  /** 独立审稿 Agent 的非阻断风险批注（Advisory + Fail-Open） */
  advisoryReview?: PlanAdvisoryReview;
}

export interface CitationAudit extends CitationAuditBase {
  /** DESIGN 阶段 revise_plan 挂起待确认修订草案的独立审计快照（确认前不污染顶层原生效方案审计） */
  pendingRevisionAudit?: CitationAuditBase;
}

function stripPendingRevisionAudit(audit: CitationAudit): CitationAuditBase {
  const { pendingRevisionAudit: _ignored, ...base } = audit;
  return base;
}

function hasTopLevelAuditContent(audit: CitationAuditBase): boolean {
  return Boolean(
    (typeof audit.checkedAt === 'string' && audit.checkedAt.trim().length > 0) ||
      audit.citedCount > 0 ||
      (Array.isArray(audit.verified) && audit.verified.length > 0) ||
      (Array.isArray(audit.unverified) && audit.unverified.length > 0) ||
      audit.itemFlags !== undefined ||
      audit.advisoryReview !== undefined,
  );
}

/**
 * 挂起待确认方案修订时隔离审计结果：
 * 保留顶层原生效方案审计字段原封不动，仅将新修订草案的审计写入 `pendingRevisionAudit`。
 */
export function attachPendingRevisionAudit(
  currentAudit: CitationAudit | null | undefined,
  pendingAudit: CitationAudit,
): CitationAudit {
  const cleanPending = stripPendingRevisionAudit(pendingAudit);
  if (currentAudit && isRecord(currentAudit)) {
    const activeBase = stripPendingRevisionAudit(currentAudit);
    return {
      ...activeBase,
      pendingRevisionAudit: cleanPending,
    };
  }
  return {
    checkedAt: '',
    citedCount: 0,
    verified: [],
    unverified: [],
    pendingRevisionAudit: cleanPending,
  };
}

/**
 * 确认覆盖原方案时：将 `pendingRevisionAudit` 提升为新的顶层审计（并移除 `pendingRevisionAudit`）。
 * 若不存在 `pendingRevisionAudit`，返回 `undefined` 表示无需覆盖既有审计字段。
 */
export function promotePendingRevisionAudit(
  storedAudit: CitationAudit | null | undefined,
): CitationAuditBase | undefined {
  if (!storedAudit || !isRecord(storedAudit)) return undefined;
  const pending = storedAudit.pendingRevisionAudit;
  if (!pending || !isRecord(pending)) return undefined;
  return stripPendingRevisionAudit(pending as CitationAudit);
}

/**
 * 取消待确认方案修订时：仅清除 `pendingRevisionAudit`，原生效方案审计完好无损。
 * 若原生效方案原本没有审计记录（仅壳结构），返回 `null` 以便写回 `DbNull`。
 */
export function clearPendingRevisionAudit(
  storedAudit: CitationAudit | null | undefined,
): CitationAuditBase | null {
  if (!storedAudit || !isRecord(storedAudit)) return null;
  const activeBase = stripPendingRevisionAudit(storedAudit);
  return hasTopLevelAuditContent(activeBase) ? activeBase : null;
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

export function normalizeAcademicStatusKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.hash = '';
    if (parsed.pathname.length > 1) {
      parsed.pathname = parsed.pathname.replace(/\/+$/u, '') || '/';
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export const normalizeAcademicUrl = normalizeAcademicStatusKey;

function parseAcademicUrlPair(
  raw: unknown,
): { key: string; display: string } | null {
  const display = normalizeVerifiedUrl(raw);
  const key = normalizeAcademicStatusKey(raw);
  if (!display || !key) return null;
  return { key, display };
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
    if (data.readStatus === 'FAILED') {
      return [];
    }
    addUrl(data.url);
    addUrl(data.resolvedUrl);
  }
  return [...urls];
}

function extractAcademicToolEnvelope(toolResult: unknown): {
  ok: boolean;
  data: Record<string, any> | null;
  errorMessage?: string;
} {
  if (!isRecord(toolResult)) {
    return { ok: false, data: null };
  }
  if ('ok' in toolResult) {
    const okFlag = toolResult.ok === true;
    const data = isRecord(toolResult.data) ? toolResult.data : null;
    const errorMessage =
      isRecord(toolResult.error) && typeof toolResult.error.message === 'string'
        ? toolResult.error.message.trim()
        : typeof toolResult.summary === 'string' && !okFlag
          ? toolResult.summary.trim()
          : undefined;
    return { ok: okFlag, data, errorMessage };
  }
  return { ok: true, data: toolResult };
}

function shouldOverwriteAcademicStatus(
  existing: AcademicUrlLifecycleStatus | undefined,
  incoming: AcademicUrlLifecycleStatus,
): boolean {
  if (!existing) return true;
  if (incoming === 'SEARCH_ONLY') {
    return false;
  }
  if (incoming === 'FAILED') {
    // 仅当此前尚未读成功（无记录、仅搜索出现或已失败）时，才写 FAILED；
    // 已成功读到 FULL_TEXT 或 ABSTRACT_ONLY 的 URL 不被后续某次失败尝试抹杀
    return existing === 'SEARCH_ONLY' || existing === 'FAILED';
  }
  if (incoming === 'ABSTRACT_ONLY') {
    // ABSTRACT_ONLY 可覆盖 SEARCH_ONLY / FAILED / ABSTRACT_ONLY，但不降级已有的 FULL_TEXT
    return existing !== 'FULL_TEXT';
  }
  // FULL_TEXT 最高优先级，总是覆盖
  return true;
}

/**
 * 方案 1 ↔ 方案 3 共享契约：
 * 扫描全会话 `academic_web_search` 与 `academic_web_read` 消息，汇总每个规范化学术 URL 的最新阅读状态。
 * - SEARCH_ONLY：仅搜索结果出现过尚未阅读；
 * - FULL_TEXT / ABSTRACT_ONLY：实际读取成功；
 * - FAILED：尝试阅读失败（若后续通过其他途径成功阅读，会恢复为 FULL_TEXT / ABSTRACT_ONLY）；
 * - 若发生重定向或开放副本解析（argsUrl / data.url / resolvedUrl 互不相同），全部绑定到同一有效状态。
 */
export function collectAcademicUrlStatusMap(
  messages: Iterable<AcademicToolMessageLike>,
): Map<string, AcademicUrlStatusEntry> {
  const statusMap = new Map<string, AcademicUrlStatusEntry>();

  const upsert = (keyUrl: string, entry: AcademicUrlStatusEntry) => {
    const existing = statusMap.get(keyUrl);
    if (!shouldOverwriteAcademicStatus(existing?.status, entry.status)) {
      return;
    }
    const isSameStatus = existing?.status === entry.status;
    const mergedTitle = entry.title ?? existing?.title;
    const mergedResolvedUrl =
      entry.resolvedUrl ?? (isSameStatus ? existing?.resolvedUrl : undefined);
    const mergedSourceChannel =
      entry.sourceChannel ?? (isSameStatus ? existing?.sourceChannel : undefined);
    // 状态升级（如 FAILED -> FULL_TEXT / ABSTRACT_ONLY）时严禁继承旧失败条目的残留报错 note
    const mergedNote =
      entry.note !== undefined
        ? entry.note
        : isSameStatus
          ? existing?.note
          : undefined;

    statusMap.set(keyUrl, {
      url: entry.url,
      normalizedUrl: keyUrl,
      status: entry.status,
      ...(mergedResolvedUrl ? { resolvedUrl: mergedResolvedUrl } : {}),
      ...(mergedSourceChannel ? { sourceChannel: mergedSourceChannel } : {}),
      ...(mergedTitle ? { title: mergedTitle } : {}),
      ...(mergedNote ? { note: mergedNote } : {}),
    });
  };

  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role && msg.role.toUpperCase() !== 'TOOL') continue;
    const toolName = typeof msg.toolName === 'string' ? msg.toolName.trim() : '';
    if (toolName !== 'academic_web_search' && toolName !== 'academic_web_read') {
      continue;
    }

    const envelope = extractAcademicToolEnvelope(msg.toolResult);

    if (toolName === 'academic_web_search') {
      if (!envelope.ok || !envelope.data || !Array.isArray(envelope.data.results)) {
        continue;
      }
      for (const hit of envelope.data.results) {
        if (!isRecord(hit)) continue;
        const pair = parseAcademicUrlPair(hit.url);
        if (!pair) continue;
        const title =
          typeof hit.title === 'string' && hit.title.trim()
            ? hit.title.trim()
            : undefined;
        upsert(pair.key, {
          url: pair.display,
          normalizedUrl: pair.key,
          status: 'SEARCH_ONLY',
          ...(title ? { title } : {}),
        });
      }
      continue;
    }

    // academic_web_read
    const argsUrl = isRecord(msg.toolArgs) ? msg.toolArgs.url : undefined;
    const dataUrl = envelope.data?.url;
    const dataResolvedUrl = envelope.data?.resolvedUrl;

    const parsedArgs = parseAcademicUrlPair(argsUrl);
    const parsedData = parseAcademicUrlPair(dataUrl);
    const parsedResolved = parseAcademicUrlPair(dataResolvedUrl);

    let readStatus: AcademicReadStatus;
    if (!envelope.ok || envelope.data?.readStatus === 'FAILED') {
      readStatus = 'FAILED';
    } else if (
      envelope.data?.readStatus === 'FULL_TEXT' ||
      envelope.data?.readStatus === 'ABSTRACT_ONLY'
    ) {
      readStatus = envelope.data.readStatus;
    } else if (
      typeof envelope.data?.content === 'string' &&
      envelope.data.content.trim().length === 0
    ) {
      readStatus = 'FAILED';
    } else {
      // 向后兼容升级前没有 readStatus 字段的历史成功记录
      readStatus = 'FULL_TEXT';
    }

    const sourceChannel =
      typeof envelope.data?.sourceChannel === 'string' &&
      envelope.data.sourceChannel.trim()
        ? envelope.data.sourceChannel.trim()
        : undefined;
    const title =
      typeof envelope.data?.title === 'string' && envelope.data.title.trim()
        ? envelope.data.title.trim()
        : undefined;
    const note =
      typeof envelope.data?.note === 'string' && envelope.data.note.trim()
        ? envelope.data.note.trim()
        : readStatus === 'FAILED'
          ? envelope.errorMessage
          : undefined;

    const primary = parsedData ?? parsedArgs;
    const baseFields = {
      status: readStatus,
      ...(sourceChannel ? { sourceChannel } : {}),
      ...(title ? { title } : {}),
      ...(note ? { note } : {}),
    };

    // 若 argsUrl、dataUrl、resolvedUrl 互不相同，全部绑定到同一有效状态，避免调用方按任一链接查漏
    const targets = new Map<string, { url: string; resolvedUrl?: string }>();

    if (parsedData) {
      const paired =
        parsedResolved && parsedResolved.key !== parsedData.key
          ? parsedResolved.display
          : parsedArgs && parsedArgs.key !== parsedData.key
            ? parsedArgs.display
            : undefined;
      targets.set(parsedData.key, {
        url: parsedData.display,
        ...(paired ? { resolvedUrl: paired } : {}),
      });
    }

    if (parsedArgs && !targets.has(parsedArgs.key)) {
      const paired =
        parsedResolved && parsedResolved.key !== parsedArgs.key
          ? parsedResolved.display
          : parsedData && parsedData.key !== parsedArgs.key
            ? parsedData.display
            : undefined;
      targets.set(parsedArgs.key, {
        url: parsedArgs.display,
        ...(paired ? { resolvedUrl: paired } : {}),
      });
    }

    if (parsedResolved && !targets.has(parsedResolved.key)) {
      const paired =
        primary && primary.key !== parsedResolved.key
          ? primary.display
          : undefined;
      targets.set(parsedResolved.key, {
        url: parsedResolved.display,
        ...(paired ? { resolvedUrl: paired } : {}),
      });
    }

    for (const [keyUrl, target] of targets) {
      upsert(keyUrl, {
        url: target.url,
        normalizedUrl: keyUrl,
        ...(target.resolvedUrl ? { resolvedUrl: target.resolvedUrl } : {}),
        ...baseFields,
      });
    }
  }

  return statusMap;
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
