/**
 * AI 食谱设计 · 结构化多步骤提问与待确认检测（2026-12-09）。
 *
 * 目标：
 * 1. 让 `ask` 工具支持一次性提交 1–5 道带选项的选择题（前端渲染成多步骤选择器），
 *    同时完全兼容旧版单题 `{ question, options }` 参数。
 * 2. 识别方案 `rationale` 中残余的「待确认」段落：
 *    - 空白/占位（「待确认：无」「暂无」）自动剥离；
 *    - 实质性待确认问题在方案提交前拦截纠偏，避免把半成品方案丢给营养师点确认。
 * 3. 判断当前会话在方案阶段是否已经完成过一轮 `ask` 问答，防止回答后继续反复追问。
 */

export interface AgentAskQuestion {
  id: string;
  question: string;
  options: string[];
  allowMultiple?: boolean;
}

export interface AgentAskPayload {
  title?: string;
  questions: AgentAskQuestion[];
  /** 兼容旧前端/旧单测的顶层字段（取第 1 题）。 */
  question: string;
  options: string[];
}

const MAX_QUESTIONS = 5;
const MAX_OPTIONS_PER_QUESTION = 6;
const MAX_TITLE_LENGTH = 80;
const MAX_QUESTION_LENGTH = 300;
const MAX_OPTION_LENGTH = 120;

const OTHER_OPTION_PATTERN = /^(?:其他|其它)(?:[\s（(：:].*)?$/;

function readCleanString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizeOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const text = readCleanString(item, MAX_OPTION_LENGTH);
    if (!text) continue;
    // 前端选择器会统一自带“其他 / 补充说明”输入项，避免模型重复塞一个空泛的“其他”。
    if (OTHER_OPTION_PATTERN.test(text)) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= MAX_OPTIONS_PER_QUESTION) break;
  }
  return result;
}

/**
 * 归一化 `ask` 工具参数。
 *
 * 支持两种形态：
 * - 新版多步骤：`{ title?, questions: [{ question, options, allowMultiple? }] }`
 * - 旧版单题：`{ question, options? }`
 */
export function normalizeAskArgs(input: unknown): AgentAskPayload | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }
  const record = input as Record<string, unknown>;
  const title = readCleanString(record.title, MAX_TITLE_LENGTH) || undefined;
  const questions: AgentAskQuestion[] = [];

  if (Array.isArray(record.questions) && record.questions.length > 0) {
    for (const rawItem of record.questions) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        continue;
      }
      const item = rawItem as Record<string, unknown>;
      const question = readCleanString(item.question, MAX_QUESTION_LENGTH);
      if (!question) continue;
      const options = normalizeOptions(item.options);
      const allowMultiple = Boolean(item.allowMultiple ?? item.isMultiSelect);
      questions.push({
        id: `q${questions.length + 1}`,
        question,
        options,
        ...(allowMultiple ? { allowMultiple: true } : {}),
      });
      if (questions.length >= MAX_QUESTIONS) break;
    }
  } else {
    const question = readCleanString(record.question, MAX_QUESTION_LENGTH);
    if (question) {
      const options = normalizeOptions(record.options);
      const allowMultiple = Boolean(
        record.allowMultiple ?? record.isMultiSelect,
      );
      questions.push({
        id: 'q1',
        question,
        options,
        ...(allowMultiple ? { allowMultiple: true } : {}),
      });
    }
  }

  if (questions.length === 0) return null;

  return {
    ...(title ? { title } : {}),
    questions,
    question: questions[0].question,
    options: questions[0].options,
  };
}

/**
 * 生成写入 ASSISTANT 消息历史的纯文本问答内容，
 * 既供历史审计展示，也供下一轮对话回灌给模型。
 */
export function formatAskMessage(ask: AgentAskPayload): string {
  if (ask.questions.length <= 1) {
    const first = ask.questions[0];
    if (!first) return '';
    if (first.options.length === 0) return first.question;
    return `${first.question}\n\n${first.options
      .map((option, index) => `${index + 1}. ${option}`)
      .join('\n')}`;
  }

  const header =
    ask.title ||
    `定方案前有 ${ask.questions.length} 个关键问题需要您先确认，请在下方逐题选择：`;
  const blocks = ask.questions.map((item, index) => {
    const tag = item.allowMultiple ? '（可多选）' : '';
    const optionLines =
      item.options.length > 0
        ? `\n${item.options.map((opt) => `- ${opt}`).join('\n')}`
        : '';
    return `${index + 1}. ${item.question}${tag}${optionLines}`;
  });
  return `${header}\n\n${blocks.join('\n\n')}`;
}

/**
 * 匹配「待确认」板块标题行：
 * 支持：
 * - 待确认：... / 待确认:...
 * - 【待确认】...
 * - ### 待确认 / **待确认** / 3. 待确认：
 */
const PENDING_HEADER_RE =
  /^(?:(?:#{1,6}\s*)|(?:[-*•]\s*)|(?:\d+[.、)\s]+))?(?:【|\*\*)?\s*(?:待确认(?:事项|问题|项)?)\s*(?:】|\*\*)?\s*[：:]*\s*(.*)$/;

/** 匹配其他一级板块标题行（遇到它说明「待确认」段落结束）。 */
const OTHER_SECTION_HEADER_RE =
  /^(?:(?:#{1,6}\s*)|(?:\d+[.、)\s]+))?(?:【|\*\*)?\s*(?:核心判断|关键取舍|核心结论|补充说明|执行建议|方案说明)\s*(?:】|\*\*)?\s*[：:]?/;

/** 判断一条「待确认」内容是否只是“无 / 暂无 / 无需确认”之类的空占位。 */
const EMPTY_PENDING_VALUE_RE =
  /^(?:无|暂无|无待确认(?:事项|问题|项)?|无需(?:额外)?确认|目前无(?:待确认)?|当前无(?:待确认)?|没有(?:待确认)?(?:事项|问题)?|均已明确|已全部确认|none|n\/a)[。！!.\s]*$/i;

function splitPendingSection(rationale: string): {
  startLine: number;
  endLine: number;
  items: string[];
  lines: string[];
} | null {
  const lines = rationale.split(/\r?\n/);
  let startLine = -1;
  let inlineTail = '';

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const match = trimmed.match(PENDING_HEADER_RE);
    if (match) {
      startLine = i;
      inlineTail = (match[1] ?? '').trim();
      break;
    }
  }

  if (startLine === -1) return null;

  let endLine = lines.length;
  const rawItems: string[] = [];
  if (inlineTail) {
    rawItems.push(inlineTail);
  }

  for (let i = startLine + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (OTHER_SECTION_HEADER_RE.test(trimmed)) {
      endLine = i;
      break;
    }
    rawItems.push(trimmed);
  }

  const items = rawItems
    .map((line) =>
      line
        .replace(/^(?:[-*•]|(?:\d+[.、)])|(?:[（(]\d+[）)]))\s*/, '')
        .trim(),
    )
    .filter((line) => line.length > 0 && !EMPTY_PENDING_VALUE_RE.test(line));

  return { startLine, endLine, items, lines };
}

/**
 * 提取方案 `rationale` 里真正尚未解决的「待确认」条目。
 * 返回空数组表示没有实质待确认问题（包括没有该段落，或写了「待确认：无」）。
 */
export function extractRationalePendingQuestions(
  rationale?: string | null,
): string[] {
  const text = String(rationale ?? '').trim();
  if (!text) return [];
  const section = splitPendingSection(text);
  return section ? section.items : [];
}

/**
 * 如果 `rationale` 末尾只留了一个空的「待确认：无 / 暂无」占位段，直接剥离，
 * 避免方案卡片里出现无意义的“待确认：无”。
 */
export function stripEmptyPendingSectionFromRationale(
  rationale: string,
): string {
  const text = rationale.trim();
  if (!text) return '';
  const section = splitPendingSection(text);
  if (!section || section.items.length > 0) return text;
  const kept = [
    ...section.lines.slice(0, section.startLine),
    ...section.lines.slice(section.endLine),
  ];
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 判断会话里是否已经出现过「AI 调用 ask 提问 → 用户已回复」的完整问答轮次。
 */
export function hasAnsweredAskInSession(
  messages: ReadonlyArray<{
    role: string;
    toolName?: string | null;
  }>,
): boolean {
  let sawAsk = false;
  for (const message of messages) {
    if (message.role === 'TOOL' && message.toolName === 'ask') {
      sawAsk = true;
    } else if (sawAsk && message.role === 'USER') {
      return true;
    }
  }
  return false;
}

/**
 * 判断最后一条 USER 消息之后是否存在尚未回答的 `ask` 工具调用。
 */
export function hasUnansweredAskAfterLastUser(
  messages: ReadonlyArray<{
    role: string;
    toolName?: string | null;
  }>,
): boolean {
  let lastUserIndex = -1;
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i].role === 'USER') {
      lastUserIndex = i;
    }
  }
  for (let i = lastUserIndex + 1; i < messages.length; i += 1) {
    if (messages[i].role === 'TOOL' && messages[i].toolName === 'ask') {
      return true;
    }
  }
  return false;
}
