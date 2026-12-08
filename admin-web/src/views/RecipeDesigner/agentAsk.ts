import type { AgentMessage } from "@/api/recipeDesigner";

export interface AgentAskQuestion {
  id: string;
  question: string;
  options: string[];
  allowMultiple?: boolean;
}

export interface AgentAskState {
  messageId: string;
  title?: string;
  questions: AgentAskQuestion[];
  /** 紧跟在 ask 工具后的助手文本消息 id：交互选择器展示时隐藏重复纯文本，答完后正常留作历史记录。 */
  assistantMessageId?: string;
  /** 兼容旧调用的快捷字段（第 1 题）。 */
  question: string;
  options: string[];
}

export interface AgentAskAnswerDraft {
  selected: string[];
  useOther: boolean;
  customText: string;
}

const RECOMMENDED_PREFIX_RE = /^(?:[（(【\[]\s*推荐\s*[）)】\]])\s*/;

export function parseOptionLabel(option: string): {
  label: string;
  recommended: boolean;
} {
  const trimmed = option.trim();
  if (RECOMMENDED_PREFIX_RE.test(trimmed)) {
    return {
      label: trimmed.replace(RECOMMENDED_PREFIX_RE, "").trim() || trimmed,
      recommended: true,
    };
  }
  return { label: trimmed, recommended: false };
}

/**
 * 从会话消息中解析“尚未被用户回答”的最新 ask 提问。
 * 同时支持新版多步骤 `questions` 数组与旧版单题 `{ question, options }`。
 */
export function parsePendingAsk(
  messages: readonly AgentMessage[],
): AgentAskState | null {
  let lastUserIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "USER") lastUserIndex = index;
  });

  const after = messages.slice(lastUserIndex + 1);
  let askIndex = -1;
  for (let i = after.length - 1; i >= 0; i -= 1) {
    const msg = after[i];
    if (msg && msg.role === "TOOL" && msg.toolName === "ask") {
      askIndex = i;
      break;
    }
  }
  if (askIndex === -1) return null;

  const askMessage = after[askIndex];
  if (!askMessage) return null;
  let parsed: any;
  try {
    parsed = JSON.parse(askMessage.content);
  } catch {
    return null;
  }
  if (parsed?.ok === false) return null;
  const data = parsed?.data;
  if (!data || typeof data !== "object") return null;

  const questions: AgentAskQuestion[] = [];
  if (Array.isArray(data.questions) && data.questions.length > 0) {
    data.questions.forEach((raw: any, index: number) => {
      const question = String(raw?.question ?? "").trim();
      if (!question) return;
      const options = Array.isArray(raw?.options)
        ? raw.options.map((opt: unknown) => String(opt ?? "").trim()).filter(Boolean)
        : [];
      questions.push({
        id: String(raw?.id ?? `q${index + 1}`),
        question,
        options,
        ...(raw?.allowMultiple ? { allowMultiple: true } : {}),
      });
    });
  } else {
    const question = String(data.question ?? "").trim();
    const options = Array.isArray(data.options)
      ? data.options.map((opt: unknown) => String(opt ?? "").trim()).filter(Boolean)
      : [];
    if (question && options.length > 0) {
      questions.push({
        id: "q1",
        question,
        options,
      });
    }
  }

  const firstQuestion = questions[0];
  if (!firstQuestion) return null;

  // 找到紧跟在这条 ask 工具后面的助手文本消息，用于展示选择器时避免重复文本堆叠。
  const pairedAssistant = after
    .slice(askIndex + 1)
    .find((msg) => msg.role === "ASSISTANT");

  const title =
    typeof data.title === "string" && data.title.trim()
      ? data.title.trim()
      : undefined;

  return {
    messageId: askMessage.id,
    ...(title ? { title } : {}),
    questions,
    ...(pairedAssistant ? { assistantMessageId: pairedAssistant.id } : {}),
    question: firstQuestion.question,
    options: firstQuestion.options,
  };
}

export function createEmptyAskAnswers(
  ask: AgentAskState,
): Record<string, AgentAskAnswerDraft> {
  const result: Record<string, AgentAskAnswerDraft> = {};
  for (const item of ask.questions) {
    result[item.id] = {
      selected: [],
      useOther: item.options.length === 0,
      customText: "",
    };
  }
  return result;
}

export function isQuestionAnswered(
  question: AgentAskQuestion,
  draft?: AgentAskAnswerDraft,
): boolean {
  if (!draft) return false;
  if (question.allowMultiple) {
    return (
      draft.selected.length > 0 ||
      (draft.useOther && draft.customText.trim().length > 0)
    );
  }
  if (draft.useOther) {
    return draft.customText.trim().length > 0;
  }
  return draft.selected.length > 0;
}

export function hasRecommendedOptions(ask: AgentAskState): boolean {
  return (
    ask.questions.length > 0 &&
    ask.questions.every((q) =>
      q.options.some((opt) => parseOptionLabel(opt).recommended),
    )
  );
}

export function buildRecommendedAnswers(
  ask: AgentAskState,
): Record<string, AgentAskAnswerDraft> {
  const result = createEmptyAskAnswers(ask);
  for (const item of ask.questions) {
    const recommended =
      item.options.find((opt) => parseOptionLabel(opt).recommended) ??
      item.options[0];
    if (recommended) {
      result[item.id] = {
        selected: [recommended],
        useOther: false,
        customText: "",
      };
    }
  }
  return result;
}

function formatSingleAnswerText(draft: AgentAskAnswerDraft): string {
  const parts: string[] = [];
  if (draft.selected.length > 0) {
    const cleaned = draft.selected.map((opt) => parseOptionLabel(opt).label);
    parts.push(cleaned.join("、"));
  }
  const custom = draft.customText.trim();
  if (draft.useOther && custom) {
    parts.push(parts.length > 0 ? `补充：${custom}` : custom);
  } else if (custom) {
    parts.push(`补充：${custom}`);
  }
  return parts.join("；");
}

export function formatAskSubmission(
  ask: AgentAskState,
  answers: Record<string, AgentAskAnswerDraft>,
  isPlanPhase: boolean,
): string {
  if (ask.questions.length === 1) {
    const q = ask.questions[0];
    if (!q) return "";
    const draft = answers[q.id];
    const answerText = draft ? formatSingleAnswerText(draft) : "";
    if (!answerText) return "";
    return isPlanPhase
      ? `关于「${q.question}」：我选择「${answerText}」。请据此直接给出最终可确认的营养方案。`
      : `关于「${q.question}」：${answerText}`;
  }

  const lines = ask.questions.map((q, index) => {
    const draft = answers[q.id];
    const answerText = draft ? formatSingleAnswerText(draft) : "未选择";
    return `${index + 1}. ${q.question}：${answerText}`;
  });
  const header = isPlanPhase
    ? "以下是我对上述待确认问题的选择，请据此直接给出最终可确认的营养方案："
    : "以下是我对上述待确认问题的选择：";
  return `${header}\n${lines.join("\n")}`;
}

const PENDING_HEADER_RE =
  /^(?:(?:#{1,6}\s*)|(?:[-*•]\s*)|(?:\d+[.、)\s]+))?(?:【|\*\*)?\s*(?:待确认(?:事项|问题|项)?)\s*(?:】|\*\*)?\s*[：:]*\s*(.*)$/;

const OTHER_SECTION_HEADER_RE =
  /^(?:(?:#{1,6}\s*)|(?:\d+[.、)\s]+))?(?:【|\*\*)?\s*(?:核心判断|关键取舍|核心结论|补充说明|执行建议|方案说明)\s*(?:】|\*\*)?\s*[：:]?/;

const EMPTY_PENDING_VALUE_RE =
  /^(?:无|暂无|无待确认(?:事项|问题|项)?|无需(?:额外)?确认|目前无(?:待确认)?|当前无(?:待确认)?|没有(?:待确认)?(?:事项|问题)?|均已明确|已全部确认|none|n\/a)[。！!.\s]*$/i;

/**
 * 检测方案理由与建议（rationale）里是否还残留实质性的「待确认」问题。
 * 用于旧草稿兜底或模型偶发越界时拦住「确认方案，开始配比」按钮。
 */
export function extractPlanPendingQuestions(
  rationale?: string | null,
): string[] {
  const text = String(rationale ?? "").trim();
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  let startLine = -1;
  let inlineTail = "";

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) continue;
    const match = trimmed.match(PENDING_HEADER_RE);
    if (match) {
      startLine = i;
      inlineTail = (match[1] ?? "").trim();
      break;
    }
  }

  if (startLine === -1) return [];

  const rawItems: string[] = [];
  if (inlineTail) rawItems.push(inlineTail);

  for (let i = startLine + 1; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) continue;
    if (OTHER_SECTION_HEADER_RE.test(trimmed)) break;
    rawItems.push(trimmed);
  }

  return rawItems
    .map((line) =>
      line
        .replace(/^(?:[-*•]|(?:\d+[.、)])|(?:[（(]\d+[）)]))\s*/, "")
        .trim(),
    )
    .filter((line) => line.length > 0 && !EMPTY_PENDING_VALUE_RE.test(line));
}
