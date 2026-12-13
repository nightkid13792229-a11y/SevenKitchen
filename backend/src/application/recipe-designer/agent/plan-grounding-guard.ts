/**
 * 营养方案防幻觉诚实透明核验模块（方案 3，2026-12-14）。
 *
 * 严格遵循“去紧箍咒”原则：
 * 1. 只守住 2 条绝不误杀的硬底线：
 *    - 硬底线 A：禁止引用实测读取失败（FAILED）的学术链接作为方案依据；
 *    - 硬底线 B：全会话营养师未发过实质指令时，禁止凭空写“营养师在本单对话中明确指定……”。
 * 2. 第二层只做非阻断软核对：
 *    - 构建全会话证据池（kb_read 页文本 + kb_find 命中 + academic_web_read 正文 + academic_web_search 摘要 + 沿用/历史方案原摘录）；
 *    - 宽容规范化（修复 PDF 断行连字符、统一标点空白、省略号分段匹配、高召回词元重合、页图表格豁免）；
 *    - 产出 `PlanItemGroundingFlag[]` 存入 `session.citationAudit`，不污染 `plan.constraints`（保护 `inherit-plan.ts` 指纹）。
 */
import { AgentToolError } from './agent-types';
import { hasAnsweredAskInSession } from './ask-questions';
import {
  collectKnowledgeCitationIds,
  normalizeAcademicUrl,
  type AcademicUrlStatus,
  type AcademicUrlStatusEntry,
  type PlanItemGroundingFlag,
  type QuoteVerificationStatus,
} from './citation-audit';
import type {
  AgentNutritionPlan,
  AgentPlanConstraint,
  AgentPlanNonNutrientConstraint,
} from './propose-plan';

export interface SessionGroundingMessage {
  role?: string | null;
  content?: string | null;
  toolName?: string | null;
  toolArgs?: unknown;
  toolResult?: unknown;
}

export interface LocalEvidenceWindow {
  section: 'constraint' | 'nonNutrient';
  key: string;
  label: string;
  sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED';
  valueSourceGrade?: PlanItemGroundingFlag['valueSourceGrade'];
  academicReadStatus?: AcademicUrlStatus;
  quoteStatus: QuoteVerificationStatus;
  sourceReference?: string;
  sourceUrl?: string;
  excerptWindow?: string;
}

export interface PlanGroundingAuditResult {
  itemFlags: PlanItemGroundingFlag[];
  evidenceWindows: LocalEvidenceWindow[];
}

export interface PlanGroundingAuditContext {
  messages: Iterable<SessionGroundingMessage>;
  urlStatusMap: Map<string, AcademicUrlStatusEntry>;
  priorPlans?: Array<
    Pick<AgentNutritionPlan, 'constraints' | 'nonNutrient'> | null | undefined
  >;
}

// ---------------------------------------------------------------------------
// 硬底线 A：禁止引用实测读取失败（FAILED）的学术链接
// ---------------------------------------------------------------------------

export function assertNoFailedAcademicUrls(
  plan: Pick<AgentNutritionPlan, 'constraints' | 'nonNutrient'>,
  urlStatusMap: Map<string, AcademicUrlStatusEntry>,
): void {
  if (!urlStatusMap || urlStatusMap.size === 0) return;
  const items: Array<{
    label?: string;
    sourceType?: string;
    sourceUrl?: string;
  }> = [...(plan.constraints ?? []), ...(plan.nonNutrient ?? [])];

  for (const item of items) {
    const rawUrl =
      typeof item.sourceUrl === 'string' ? item.sourceUrl.trim() : '';
    if (!rawUrl) continue;
    const norm = normalizeAcademicUrl(rawUrl);
    if (!norm) continue;
    const entry = urlStatusMap.get(norm);
    if (entry?.status === 'FAILED') {
      const label = item.label?.trim() || '方案条款';
      const reason = entry.note ? `（失败原因：${entry.note}）` : '';
      throw new AgentToolError(
        'UNVERIFIED_ACADEMIC_URL',
        `「${label}」引用的学术链接 ${rawUrl} 在本会话中实测读取失败${reason}，不能作为方案文献依据；请更换已成功读取的可信文献、改查本地知识库，或按临床综合建议如实标注（valueSourceGrade="CLINICAL_JUDGMENT"）并移除失败链接后重新提交。`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 硬底线 B：禁止凭空替营养师编造对话指令（全会话核验 + 合法豁免）
// ---------------------------------------------------------------------------

/**
 * 纯触发/寒暄/自动按钮文案模式（不含营养师具体业务约束指令）。
 * 注意：宁可少拦也绝不误杀——只要包含具体业务要求（如“限脂”“换鱼”“避开鸡肉”），就视为实质指令。
 */
const PURE_TRIGGER_PATTERNS: RegExp[] = [
  /^(?:请|麻烦|帮忙|帮我|先|来|可以|好的|好|嗯|行|收到|谢谢|你好|您好)*\s*(?:先)?(?:帮我|帮忙)?(?:确定|制定|生成|出|给|看看|看一下|拟定|设计|做|重新生成|重做|再生成)(?:一下|一份|个|一个)?(?:营养方案|方案|食谱|配方)?(?:吧|呢|哦|呀|哈|谢谢)?$/,
  /^(?:开始|继续)(?:设计|配比|配餐|做方案|定方案|吧|呢)?$/,
  /^(?:确认方案|确认选材|按方案配比|按这个方案配比|按选材配比|确认方案[，,\s]*开始配比|重试|重新开始|ok|okay|go|start|continue|yes)$/i,
  /^当前系列暂未配置需求分类[，,]请先扫描全产品线空白分析/,
  /^请先对照「[^」]+」执行主蛋白与定位冲突体检[，,]并结合知识库与学术文献提出营养方案供我确认$/,
  /^请先对照「[^」]+」执行主蛋白与定位冲突体检[；;]若无冲突请按\s*FEDIAF\s*通用标准直接开配/,
  /^已按用户要求回到起手选材阶段/,
];

function stripTriggerPunctuation(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[。！!？?，,、；;：:~～.\s]+|[。！!？?，,、；;：:~～.\s]+$/g, '');
}

export function isPureTriggerUserMessage(raw: string): boolean {
  const cleaned = stripTriggerPunctuation(raw);
  if (!cleaned) return true;
  return PURE_TRIGGER_PATTERNS.some((pattern) => pattern.test(cleaned));
}

/**
 * 判断整场会话中，营养师是否给过实质业务指令（或回答过 ask 选择器）。
 */
export function hasSubstantiveNutritionistInstruction(
  messages: Iterable<SessionGroundingMessage>,
): boolean {
  const list = Array.from(messages);
  if (
    hasAnsweredAskInSession(
      list.map((m) => ({
        role: String(m.role ?? '').toUpperCase(),
        toolName: m.toolName ?? null,
      })),
    )
  ) {
    return true;
  }

  for (const msg of list) {
    if (String(msg.role ?? '').toUpperCase() !== 'USER') continue;
    const text = typeof msg.content === 'string' ? msg.content.trim() : '';
    if (!text) continue;
    if (!isPureTriggerUserMessage(text)) {
      return true;
    }
  }
  return false;
}

/** 历史沿用句式豁免：例如“沿用历史订单 CRxxx 方案（该单由营养师在对话中指定……）”。 */
const HISTORICAL_INHERITANCE_RE =
  /沿用(?:历史|本单|同单|上一单)?(?:订单|方案)|历史订单\s*[A-Za-z0-9_-]*|该单(?:由)?营养师|上一单(?:由)?营养师/;

/** 明确声称“营养师在本单对话中指定/要求/确定/确认/提出”。 */
const FABRICATED_CURRENT_DIALOGUE_RE =
  /营养师(?:在)?本单(?:对话|沟通)?(?:中|里)?(?:明确|直接)?(?:指定|要求|确定|确认|提出|规定|拍板)/;

/** 非历史沿用语境下声称“营养师在对话中明确指定/要求/确定/确认/提出”。 */
const FABRICATED_GENERIC_DIALOGUE_RE =
  /营养师(?:在)?对话(?:中|里)(?:明确|直接)?(?:指定|要求|确定|确认|提出|规定|拍板)/;

/** 合法的“待营养师确认”前导词（绝不能误判）。 */
const PENDING_CONFIRM_PREFIX_RE = /(?:待|等待|需|需要|请|尚待|有待|供)\s*$/;

function hasNonPendingMatch(text: string, regex: RegExp): boolean {
  const globalRe = new RegExp(regex.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = globalRe.exec(text)) !== null) {
    const before = text.slice(Math.max(0, match.index - 6), match.index);
    if (PENDING_CONFIRM_PREFIX_RE.test(before)) {
      continue;
    }
    return true;
  }
  return false;
}

export function claimsNutritionistDialogueDirective(
  establishmentBasis: string,
): boolean {
  const text = establishmentBasis.trim();
  if (!text) return false;

  const isHistoricalInheritance = HISTORICAL_INHERITANCE_RE.test(text);
  if (isHistoricalInheritance) {
    // 历史沿用句式默认豁免；仅当句中仍明确声称“本单对话中指定”且不在“该单”括号内时才视为失实。
    const withoutHistoricalParens = text.replace(
      /[（(][^）)]*(?:该单|历史|上一单)[^）)]*[）)]/g,
      '',
    );
    return hasNonPendingMatch(
      withoutHistoricalParens,
      FABRICATED_CURRENT_DIALOGUE_RE,
    );
  }

  return (
    hasNonPendingMatch(text, FABRICATED_CURRENT_DIALOGUE_RE) ||
    hasNonPendingMatch(text, FABRICATED_GENERIC_DIALOGUE_RE)
  );
}

export function assertNoFabricatedNutritionistDirective(
  plan: Pick<AgentNutritionPlan, 'constraints' | 'nonNutrient'>,
  sessionMessages: Iterable<SessionGroundingMessage>,
): void {
  const items: Array<{ label?: string; establishmentBasis?: string }> = [
    ...(plan.constraints ?? []),
    ...(plan.nonNutrient ?? []),
  ];
  const flagged = items.filter(
    (item) =>
      typeof item.establishmentBasis === 'string' &&
      claimsNutritionistDialogueDirective(item.establishmentBasis),
  );
  if (flagged.length === 0) return;

  if (hasSubstantiveNutritionistInstruction(sessionMessages)) {
    return;
  }

  const labels = flagged
    .map((item) => `「${item.label?.trim() || '方案条款'}」`)
    .join('、');
  throw new AgentToolError(
    'FABRICATED_USER_DIRECTIVE',
    `${labels} 的设立依据写明“营养师在本单对话中指定/确定……”，但本会话中营养师并未发送具体约束指令。请保留这些合理的临床约束，不要删除它们，只需将 establishmentBasis 诚实改写为结合爱犬档案/本单备注与文献综合拟定、待营养师确认（例如：“本单订单备注提及相关情况，结合爱犬体况与文献初步拟定，待营养师确认”），并按实际来源勾选 valueSourceGrade 后重新提交。`,
  );
}

// ---------------------------------------------------------------------------
// 全会话知识库 citationId 收集（供多轮 / revise_plan 复用，不丢旧页）
// ---------------------------------------------------------------------------

export function collectSessionKnowledgeCitationIds(
  messages: Iterable<SessionGroundingMessage>,
): Set<string> {
  const ids = new Set<string>();
  for (const row of messages) {
    if (!row) continue;
    if (row.role && String(row.role).toUpperCase() !== 'TOOL') continue;
    const toolName = typeof row.toolName === 'string' ? row.toolName.trim() : '';
    if (toolName !== 'kb_find' && toolName !== 'kb_read') continue;
    const data = unwrapToolResultData(row.toolResult);
    if (!data) continue;
    for (const id of collectKnowledgeCitationIds(toolName, data)) {
      ids.add(id);
    }
  }
  return ids;
}

// ---------------------------------------------------------------------------
// 第二层：宽容规范化原文摘录软核对 + 局部证据窗口提取（绝不阻断）
// ---------------------------------------------------------------------------

const ENGLISH_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'are',
  'with',
  'that',
  'this',
  'from',
  'have',
  'been',
  'was',
  'were',
  'not',
  'but',
  'can',
  'may',
  'its',
  'into',
  'than',
  'then',
  'also',
  'such',
  'only',
  'more',
  'most',
  'some',
  'their',
  'there',
  'these',
  'those',
  'when',
  'which',
  'while',
  'should',
  'would',
  'could',
]);

/**
 * 证据文本宽容规范化：
 * 1. 修复 PDF 断行连字符（hepa-\ntobiliary -> hepatobiliary）；
 * 2. 统一中英文引号、破折号、括号、比较符、标点；
 * 3. 折叠空白并转小写。
 */
export function normalizeEvidenceText(raw: string): string {
  return raw
    .replace(/([A-Za-z])-\s*[\r\n]+\s*([A-Za-z])/g, '$1$2')
    .replace(/\u00AD/g, '')
    .replace(/[“”„‟«»「」『』]/g, '"')
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[—–−‐‑‒―]/g, '-')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/。/g, '.')
    .replace(/；/g, ';')
    .replace(/：/g, ':')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function toLooseEvidenceText(normalized: string): string {
  return normalized
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCoreTokens(normalized: string): string[] {
  const tokens: string[] = [];
  const latinMatches = normalized.match(/[a-z]{3,}|\d+(?:\.\d+)?%?/g) ?? [];
  for (const token of latinMatches) {
    if (!ENGLISH_STOP_WORDS.has(token)) {
      tokens.push(token);
    }
  }
  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length <= 2) {
      tokens.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        tokens.push(run.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

interface EvidenceChunk {
  kind: 'kb_page' | 'kb_hit' | 'academic_read' | 'academic_search' | 'prior_plan';
  documentId?: string;
  pageNo?: number;
  anchorKeys?: Set<string>;
  urlKeys?: Set<string>;
  hasImage?: boolean;
  rawText: string;
  normalizedText: string;
  looseText: string;
  tokenSet: Set<string>;
}

function makeEvidenceChunk(
  meta: Omit<
    EvidenceChunk,
    'normalizedText' | 'looseText' | 'tokenSet'
  >,
): EvidenceChunk {
  const normalizedText = normalizeEvidenceText(meta.rawText);
  const looseText = toLooseEvidenceText(normalizedText);
  const tokenSet = new Set(extractCoreTokens(normalizedText));
  return {
    ...meta,
    normalizedText,
    looseText,
    tokenSet,
  };
}

function buildEvidencePool(context: PlanGroundingAuditContext): {
  chunks: EvidenceChunk[];
  fullNormalizedPool: string;
  fullLoosePool: string;
  imageAnchorKeys: Set<string>;
  imagePagesByDoc: Map<string, Set<number>>;
} {
  const chunks: EvidenceChunk[] = [];
  const imageAnchorKeys = new Set<string>();
  const imagePagesByDoc = new Map<string, Set<number>>();

  for (const row of context.messages) {
    if (!row) continue;
    if (row.role && String(row.role).toUpperCase() !== 'TOOL') continue;
    const toolName = typeof row.toolName === 'string' ? row.toolName.trim() : '';
    const data = unwrapToolResultData(row.toolResult);
    if (!data || !isRecord(data)) continue;

    if (toolName === 'kb_read' && Array.isArray(data.pages)) {
      const documentId =
        typeof data.documentId === 'string' ? data.documentId.trim() : '';
      for (const page of data.pages) {
        if (!isRecord(page)) continue;
        const pageNo = Number(page.pageNo);
        const anchor =
          typeof page.anchor === 'string' ? page.anchor.trim() : '';
        const anchorKeys = new Set<string>();
        if (anchor) anchorKeys.add(anchor);
        if (documentId && Number.isFinite(pageNo)) {
          anchorKeys.add(`${documentId}:${pageNo}`);
          anchorKeys.add(`${documentId}#${pageNo}`);
          anchorKeys.add(`${documentId}:${pageNo}:page`);
        }
        const hasImage = Boolean(
          (typeof page.imagePath === 'string' && page.imagePath.trim()) ||
            (typeof page.imageMime === 'string' && page.imageMime.trim()),
        );
        if (hasImage) {
          for (const key of anchorKeys) {
            imageAnchorKeys.add(key);
          }
          if (documentId && Number.isFinite(pageNo)) {
            const set = imagePagesByDoc.get(documentId.toLowerCase()) ?? new Set<number>();
            set.add(pageNo);
            imagePagesByDoc.set(documentId.toLowerCase(), set);
          }
        }
        const textParts: string[] = [];
        if (typeof page.text === 'string' && page.text.trim()) {
          textParts.push(page.text);
        }
        if (Array.isArray(page.blocks)) {
          for (const block of page.blocks) {
            if (!isRecord(block)) continue;
            if (typeof block.caption === 'string' && block.caption.trim()) {
              textParts.push(block.caption);
            }
            if (typeof block.text === 'string' && block.text.trim()) {
              textParts.push(block.text);
            }
          }
        }
        chunks.push(
          makeEvidenceChunk({
            kind: 'kb_page',
            documentId: documentId || undefined,
            pageNo: Number.isFinite(pageNo) ? pageNo : undefined,
            anchorKeys,
            hasImage,
            rawText: textParts.join('\n'),
          }),
        );
      }
      continue;
    }

    if (toolName === 'kb_find' && Array.isArray(data.hits)) {
      for (const hit of data.hits) {
        if (!isRecord(hit)) continue;
        const snippet =
          typeof hit.snippet === 'string' ? hit.snippet.trim() : '';
        if (!snippet) continue;
        const documentId =
          typeof hit.documentId === 'string' ? hit.documentId.trim() : undefined;
        const pageNo = Number(hit.pageNo);
        chunks.push(
          makeEvidenceChunk({
            kind: 'kb_hit',
            documentId,
            pageNo: Number.isFinite(pageNo) ? pageNo : undefined,
            rawText: snippet,
          }),
        );
      }
      continue;
    }

    if (toolName === 'academic_web_read') {
      if (data.readStatus === 'FAILED') continue;
      const content =
        typeof data.content === 'string' ? data.content.trim() : '';
      const title = typeof data.title === 'string' ? data.title.trim() : '';
      if (!content && !title) continue;
      const urlKeys = new Set<string>();
      const normArgsUrl = isRecord(row.toolArgs)
        ? normalizeAcademicUrl(row.toolArgs.url)
        : null;
      const normUrl = normalizeAcademicUrl(data.url);
      const normResolved = normalizeAcademicUrl(data.resolvedUrl);
      if (normArgsUrl) urlKeys.add(normArgsUrl);
      if (normUrl) urlKeys.add(normUrl);
      if (normResolved) urlKeys.add(normResolved);
      chunks.push(
        makeEvidenceChunk({
          kind: 'academic_read',
          urlKeys,
          rawText: [title, content].filter(Boolean).join('\n'),
        }),
      );
      continue;
    }

    if (toolName === 'academic_web_search' && Array.isArray(data.results)) {
      for (const hit of data.results) {
        if (!isRecord(hit)) continue;
        const snippet =
          typeof hit.snippet === 'string' ? hit.snippet.trim() : '';
        const title = typeof hit.title === 'string' ? hit.title.trim() : '';
        if (!snippet && !title) continue;
        const urlKeys = new Set<string>();
        const normUrl = normalizeAcademicUrl(hit.url);
        if (normUrl) urlKeys.add(normUrl);
        chunks.push(
          makeEvidenceChunk({
            kind: 'academic_search',
            urlKeys,
            rawText: [title, snippet].filter(Boolean).join('\n'),
          }),
        );
      }
    }
  }

  for (const prior of context.priorPlans ?? []) {
    if (!prior) continue;
    const priorItems = [
      ...(prior.constraints ?? []),
      ...(prior.nonNutrient ?? []),
    ];
    for (const item of priorItems) {
      if (typeof item.sourceQuote === 'string' && item.sourceQuote.trim()) {
        chunks.push(
          makeEvidenceChunk({
            kind: 'prior_plan',
            rawText: item.sourceQuote,
          }),
        );
      }
    }
  }

  const fullNormalizedPool = chunks
    .map((c) => c.normalizedText)
    .filter(Boolean)
    .join('\n');
  const fullLoosePool = chunks
    .map((c) => c.looseText)
    .filter(Boolean)
    .join('\n');

  return {
    chunks,
    fullNormalizedPool,
    fullLoosePool,
    imageAnchorKeys,
    imagePagesByDoc,
  };
}

function splitQuoteByEllipsis(rawQuote: string): string[] {
  const pieces = rawQuote
    .split(/(?:\[\s*(?:\.\.\.|…+)\s*\]|\.{3,}|…+)/g)
    .map((piece) => normalizeEvidenceText(piece))
    .filter(Boolean);
  const longPieces = pieces.filter((piece) => piece.length >= 15);
  if (longPieces.length > 0) return longPieces;
  return pieces.filter((piece) => piece.length >= 6);
}

function matchesSegmentInPool(
  segmentNorm: string,
  fullNormalizedPool: string,
  fullLoosePool: string,
  chunks: EvidenceChunk[],
): boolean {
  if (!segmentNorm) return true;
  if (fullNormalizedPool.includes(segmentNorm)) {
    return true;
  }
  const segLoose = toLooseEvidenceText(segmentNorm);
  if (segLoose.length >= 10 && fullLoosePool.includes(segLoose)) {
    return true;
  }
  const segTokens = extractCoreTokens(segmentNorm);
  if (segTokens.length >= 4) {
    const uniqueTokens = [...new Set(segTokens)];
    for (const chunk of chunks) {
      if (chunk.tokenSet.size === 0) continue;
      let hitCount = 0;
      for (const token of uniqueTokens) {
        if (chunk.tokenSet.has(token)) {
          hitCount += 1;
        }
      }
      if (hitCount / uniqueTokens.length >= 0.8) {
        return true;
      }
    }
  }
  return false;
}

function isImagePageCited(
  item: { citationId?: string; sourceReference?: string },
  imageAnchorKeys: Set<string>,
  imagePagesByDoc: Map<string, Set<number>>,
): boolean {
  const citationId =
    typeof item.citationId === 'string' ? item.citationId.trim() : '';
  if (citationId && imageAnchorKeys.has(citationId)) {
    return true;
  }

  const ref =
    typeof item.sourceReference === 'string'
      ? item.sourceReference.toLowerCase()
      : '';
  if (ref && imagePagesByDoc.size > 0) {
    const pageMatches = [...ref.matchAll(/(?:p\.?\s*|第\s*)(\d{1,4})(?:\s*页)?/g)]
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n));
    if (pageMatches.length > 0) {
      for (const [docIdLower, pages] of imagePagesByDoc.entries()) {
        if (
          ref.includes(docIdLower) ||
          (citationId && citationId.toLowerCase().includes(docIdLower))
        ) {
          if (pageMatches.some((p) => pages.has(p))) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

function lightNormalizeForWindow(raw: string): string {
  return raw
    .replace(/([A-Za-z])-\s*[\r\n]+\s*([A-Za-z])/g, '$1$2')
    .replace(/\u00AD/g, '')
    .replace(/[“”„‟«»「」『』]/g, '"')
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[—–−‐‑‒―]/g, '-')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/。/g, '.')
    .replace(/；/g, ';')
    .replace(/：/g, ':')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/\s+/g, ' ')
    .trim();
}

function sliceCenteredWindow(
  text: string,
  anchorIdx: number,
  maxWindowChars: number,
): string {
  let start = Math.max(0, anchorIdx - Math.floor(maxWindowChars * 0.35));
  const end = Math.min(text.length, start + maxWindowChars);
  if (end - start < maxWindowChars) {
    start = Math.max(0, end - maxWindowChars);
  }
  return `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`;
}

function extractLocalExcerptWindow(
  item: {
    citationId?: string;
    sourceReference?: string;
    sourceUrl?: string;
    sourceQuote?: string;
  },
  chunks: EvidenceChunk[],
  maxWindowChars = 800,
): string | undefined {
  const citationId =
    typeof item.citationId === 'string' ? item.citationId.trim() : '';
  const normUrl = normalizeAcademicUrl(item.sourceUrl);

  let matchedChunk: EvidenceChunk | undefined;
  if (citationId) {
    matchedChunk = chunks.find((c) => c.anchorKeys?.has(citationId));
  }
  if (!matchedChunk && normUrl) {
    matchedChunk =
      chunks.find(
        (c) => c.kind === 'academic_read' && c.urlKeys?.has(normUrl),
      ) ??
      chunks.find(
        (c) => c.kind === 'academic_search' && c.urlKeys?.has(normUrl),
      );
  }
  if (!matchedChunk && typeof item.sourceQuote === 'string' && item.sourceQuote.trim()) {
    const quoteTokens = [...new Set(extractCoreTokens(normalizeEvidenceText(item.sourceQuote)))];
    if (quoteTokens.length > 0) {
      let bestScore = 0;
      for (const chunk of chunks) {
        if (chunk.kind === 'prior_plan') continue;
        let hits = 0;
        for (const t of quoteTokens) {
          if (chunk.tokenSet.has(t)) hits += 1;
        }
        const ratio = hits / quoteTokens.length;
        if (ratio > bestScore && ratio >= 0.35) {
          bestScore = ratio;
          matchedChunk = chunk;
        }
      }
    }
  }

  if (!matchedChunk || !matchedChunk.rawText.trim()) return undefined;
  // 先对原文做轻度规范化（去 PDF 断行连字符、折叠空白、统一符号）后再定位局部窗口，
  // 避免长文 PDF 因换行/断词/全角标点不匹配而回退到开头 Introduction。
  const cleanText = lightNormalizeForWindow(matchedChunk.rawText);
  if (!cleanText) return undefined;
  if (cleanText.length <= maxWindowChars) return cleanText;

  const cleanLower = cleanText.toLowerCase();
  const quoteSegments =
    typeof item.sourceQuote === 'string' && item.sourceQuote.trim()
      ? splitQuoteByEllipsis(item.sourceQuote)
      : [];

  // 1. 优先用规范化后的 sourceQuote 首个可定位子句精确定位窗口
  for (const segment of quoteSegments) {
    const anchors = [segment.slice(0, 40), segment.slice(0, 24)].filter(
      (a) => a.length >= 6,
    );
    for (const anchor of anchors) {
      const idx = cleanLower.indexOf(anchor);
      if (idx >= 0) {
        return sliceCenteredWindow(cleanText, idx, maxWindowChars);
      }
    }
  }

  // 2. 若精确子句有轻微改写/标点差异，按核心词元在滑动窗口中的命中密度定位核心段落
  const quoteTokens = [
    ...new Set(
      extractCoreTokens(
        quoteSegments.length > 0
          ? quoteSegments.join(' ')
          : normalizeEvidenceText(item.sourceQuote ?? ''),
      ),
    ),
  ];
  if (quoteTokens.length > 0) {
    const stride = Math.max(120, Math.floor(maxWindowChars / 3));
    let bestHits = 0;
    let bestAnchorIdx = -1;
    for (let pos = 0; pos < cleanLower.length; pos += stride) {
      const slice = cleanLower.slice(pos, pos + maxWindowChars);
      let hits = 0;
      let firstTokenOffset = -1;
      for (const token of quoteTokens) {
        const offset = slice.indexOf(token);
        if (offset >= 0) {
          hits += 1;
          if (firstTokenOffset < 0 || offset < firstTokenOffset) {
            firstTokenOffset = offset;
          }
        }
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestAnchorIdx = pos + Math.max(0, firstTokenOffset);
      }
      if (pos + maxWindowChars >= cleanLower.length) break;
    }
    const minRequiredHits = Math.min(2, quoteTokens.length);
    if (bestHits >= minRequiredHits && bestAnchorIdx >= 0) {
      return sliceCenteredWindow(cleanText, bestAnchorIdx, maxWindowChars);
    }
  }

  return `${cleanText.slice(0, maxWindowChars)}...`;
}

export function auditPlanGrounding(
  plan: Pick<AgentNutritionPlan, 'constraints' | 'nonNutrient'>,
  context: PlanGroundingAuditContext,
): PlanGroundingAuditResult {
  const {
    chunks,
    fullNormalizedPool,
    fullLoosePool,
    imageAnchorKeys,
    imagePagesByDoc,
  } = buildEvidencePool(context);

  const itemFlags: PlanItemGroundingFlag[] = [];
  const evidenceWindows: LocalEvidenceWindow[] = [];

  const auditItem = (
    section: 'constraint' | 'nonNutrient',
    item: AgentPlanConstraint | AgentPlanNonNutrientConstraint,
  ) => {
    const normUrl = normalizeAcademicUrl(item.sourceUrl);
    const academicEntry = normUrl ? context.urlStatusMap.get(normUrl) : undefined;
    const academicReadStatus: AcademicUrlStatus | undefined =
      item.sourceType === 'ACADEMIC_WEB' || normUrl
        ? academicEntry?.status
        : undefined;

    const rawQuote =
      typeof item.sourceQuote === 'string' ? item.sourceQuote.trim() : '';
    let quoteStatus: QuoteVerificationStatus = 'NOT_APPLICABLE';

    if (rawQuote) {
      const segments = splitQuoteByEllipsis(rawQuote);
      if (segments.length === 0) {
        quoteStatus = 'VERIFIED';
      } else {
        const allMatched = segments.every((seg) =>
          matchesSegmentInPool(seg, fullNormalizedPool, fullLoosePool, chunks),
        );
        if (allMatched) {
          quoteStatus = 'VERIFIED';
        } else if (
          isImagePageCited(
            {
              citationId:
                'citationId' in item ? item.citationId : undefined,
              sourceReference: item.sourceReference,
            },
            imageAnchorKeys,
            imagePagesByDoc,
          )
        ) {
          quoteStatus = 'IMAGE_PAGE_SKIPPED';
        } else {
          quoteStatus = 'UNVERIFIED';
        }
      }
    }

    const flag: PlanItemGroundingFlag = {
      section,
      key: item.key,
      label: item.label,
      ...(item.valueSourceGrade
        ? { valueSourceGrade: item.valueSourceGrade }
        : {}),
      ...(academicReadStatus ? { academicReadStatus } : {}),
      quoteStatus,
    };
    itemFlags.push(flag);

    const excerptWindow = extractLocalExcerptWindow(
      {
        citationId: 'citationId' in item ? item.citationId : undefined,
        sourceReference: item.sourceReference,
        sourceUrl: item.sourceUrl,
        sourceQuote: item.sourceQuote,
      },
      chunks,
    );
    evidenceWindows.push({
      section,
      key: item.key,
      label: item.label,
      ...(item.sourceType ? { sourceType: item.sourceType } : {}),
      ...(item.valueSourceGrade
        ? { valueSourceGrade: item.valueSourceGrade }
        : {}),
      ...(academicReadStatus ? { academicReadStatus } : {}),
      quoteStatus,
      ...(item.sourceReference ? { sourceReference: item.sourceReference } : {}),
      ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      ...(excerptWindow ? { excerptWindow } : {}),
    });
  };

  for (const constraint of plan.constraints ?? []) {
    auditItem('constraint', constraint);
  }
  for (const nonNutrient of plan.nonNutrient ?? []) {
    auditItem('nonNutrient', nonNutrient);
  }

  return { itemFlags, evidenceWindows };
}

function unwrapToolResultData(toolResult: unknown): unknown {
  if (!isRecord(toolResult)) return null;
  if ('ok' in toolResult) {
    return toolResult.ok !== false ? toolResult.data : null;
  }
  return toolResult;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
