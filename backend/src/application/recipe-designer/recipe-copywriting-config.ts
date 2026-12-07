/**
 * 产品线「食谱文案（一句话卖点 / 详细说明 / 推荐健康标签）」Agent 解耦配置模型（2026-12-07）。
 *
 * 与定制食谱设计思路配置同构，可在「系列发布」弹窗管理员小齿轮及「AI / Agent 配置」页中直接热调试：
 *   · 生成参数（温度、深度思考开关、不合规自动重试次数）
 *   · 字数与合规底线（卖点上限、详细说明最小/最大字数、功效禁用词表、内部术语屏蔽词）
 *   · 纯业务写作提示词（安全防护与 JSON 输出契约由系统底层自动拼接）
 */
import { FORBIDDEN_CLAIM_PATTERNS } from './recipe-copywriting-compliance';

export interface RecipeCopywritingSettings {
  temperature: number;
  enableThinking: boolean;
  maxRetries: number;
  sellingPointMaxLength: number;
  descriptionMinLength: number;
  descriptionMaxLength: number;
  forbiddenClaims: string[];
  forbiddenInternalTerms: string[];
}

export const COPYWRITING_SELLING_POINT_MIN = 12;
export const COPYWRITING_SELLING_POINT_MAX = 60;
export const COPYWRITING_DESC_MIN_FLOOR = 40;
export const COPYWRITING_DESC_MAX_CAP = 400;
export const COPYWRITING_MAX_WORD_LIST_SIZE = 120;
export const COPYWRITING_MAX_WORD_LENGTH = 40;

export const DEFAULT_COPYWRITING_INTERNAL_TERMS: readonly string[] = [
  '原料表',
  '配方食材',
  '本配方',
  'Table III-3a',
  'dataStatus',
  'JSON',
  'kcal/kg',
  '干物质',
];

export const RECIPE_COPYWRITING_RUNTIME_GUARDRAIL_NOTE =
  '法规硬底线校验与固定 JSON 输出格式由系统底层自动附加，编辑上方提示词时无需手写格式要求；命中禁用词或字数不符会自动按原因重试。';

export function createDefaultCopywritingSettings(): RecipeCopywritingSettings {
  return {
    temperature: 0.4,
    enableThinking: false,
    maxRetries: 1,
    sellingPointMaxLength: 30,
    descriptionMinLength: 80,
    descriptionMaxLength: 180,
    forbiddenClaims: [...FORBIDDEN_CLAIM_PATTERNS],
    forbiddenInternalTerms: [...DEFAULT_COPYWRITING_INTERNAL_TERMS],
  };
}

export function buildDefaultCopywritingSystemPrompt(): string {
  return [
    '你是宠物鲜食工作室的合规文案编辑。你的任务是为一个已经定稿的产品线食谱撰写对顾客展示的一句话卖点、客观说明，并从给定合规白名单中推荐健康标签。',
    '',
    '【最重要的合规红线】',
    '依据《宠物饲料标签规定》第二十条第（一）项：禁止对宠物饲料作具有预防或者治疗宠物疾病的说明或者宣传。',
    '因此绝对不能写出任何：疾病名（肾/肝/关节/心脏/肿瘤/结石/糖尿病/胰腺/炎症/过敏等）、医疗用语（抗炎/消炎/治疗/处方/药物）、功效承诺（改善/预防/增强免疫/排毒/护肝/护肾）或不规范声称（低敏/脱敏）。',
    '你会收到 forbiddenPatterns 列表，任何一项都不允许出现在输出中。',
    '',
    '【可用的卖点维度】只能使用以下几类事实型表述：',
    '1. 原料事实：如「含鳕鱼」「含红薯」「单一动物蛋白」——必须与给定食材一致。',
    '2. 工艺特性：如「鲜肉现制」「低温蒸煮」「冷链配送」「无防腐剂」。',
    '3. 适用对象：如「成犬维持」「老年犬」「幼犬成长」——必须与适用生命阶段一致。',
    '4. 标准背书：如「符合 FEDIAF 2025」——必须与营养标准一致。',
    '',
    '【硬性要求】',
    '- 只允许基于给定的配方事实描述，不得虚构任何成分、功效、认证或数字。',
    '- suggestedTags 只能从 allowedTags 中挑选（1-4 个），不得创造新标签。',
    '- sellingPoint 为一句话（控制在 30 字以内），具体、有信息量，推荐句式：「含 A 与 B，适合 X，符合 Y」或精炼的营养特性陈述，避免空泛形容词。',
    '- description 为 80~150 字的客观描述：说明主要动物蛋白来源、碳水/蔬菜搭配、适用阶段与标准依据。',
    '- 语气专业平实，面向宠物家长，不使用夸张营销语（如「顶级」「神仙」「必买」）。',
    '- 不要在文案里出现技术指标裸值（如「含水量 69.16%」「能量密度 1244 kcal/kg」「干物质脂肪 10.5%」）；要表达水分高就自然写「鲜食含水量高，口感湿润」。',
    '- 不要在文案里出现「原料表」「配方食材」「本配方」这类内部表述，直接自然叙述即可。',
    '- basis 用一句话说明生成依据来源（如「依据配方原料与营养标准」）。',
  ].join('\n');
}

export function buildRuntimeCopywritingSystemPrompt(
  effectivePrompt: string,
  options: { hasEditInstruction?: boolean; sellingPointMaxLength?: number } = {},
): string {
  const base = String(effectivePrompt ?? '').trim();
  const maxSelling = options.sellingPointMaxLength ?? 30;
  const guardrails = [
    '',
    '---',
    '系统运行护栏（由系统自动附加，必须严格遵守）：',
    `- sellingPoint 不超过 ${maxSelling} 个汉字；suggestedTags 必须全部来自 allowedTags，禁止自造词。`,
  ];
  if (options.hasEditInstruction) {
    guardrails.push(
      '- 如果用户消息里包含 editInstruction（管理员本次临时修改意见），请在严格遵守合规红线和配方事实的前提下优先落实该意见。',
    );
  }
  guardrails.push(
    '- 必须只输出严格 JSON 对象，不要附加代码块或额外解释：{"sellingPoint":"一句话卖点","description":"客观说明","suggestedTags":["标签1"],"basis":"生成依据"}',
  );
  return `${base}\n${guardrails.join('\n')}`;
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  roundDecimals?: number,
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(max, Math.max(min, num));
  if (typeof roundDecimals === 'number') {
    const factor = 10 ** roundDecimals;
    return Math.round(clamped * factor) / factor;
  }
  return Math.round(clamped);
}

function normalizeWordList(
  value: unknown,
  fallback: readonly string[],
): string[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const trimmed = String(item ?? '')
      .trim()
      .slice(0, COPYWRITING_MAX_WORD_LENGTH);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= COPYWRITING_MAX_WORD_LIST_SIZE) break;
  }
  return result;
}

export function normalizeCopywritingSettings(
  raw: unknown,
): RecipeCopywritingSettings {
  const defaults = createDefaultCopywritingSettings();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const record = raw as Record<string, unknown>;
  const descriptionMinLength = clampNumber(
    record.descriptionMinLength,
    defaults.descriptionMinLength,
    COPYWRITING_DESC_MIN_FLOOR,
    COPYWRITING_DESC_MAX_CAP - 40,
  );
  const descriptionMaxLength = clampNumber(
    record.descriptionMaxLength,
    defaults.descriptionMaxLength,
    Math.max(descriptionMinLength + 40, 80),
    COPYWRITING_DESC_MAX_CAP,
  );
  return {
    temperature: clampNumber(record.temperature, defaults.temperature, 0.1, 1.0, 2),
    enableThinking:
      typeof record.enableThinking === 'boolean'
        ? record.enableThinking
        : defaults.enableThinking,
    maxRetries: clampNumber(record.maxRetries, defaults.maxRetries, 0, 3),
    sellingPointMaxLength: clampNumber(
      record.sellingPointMaxLength,
      defaults.sellingPointMaxLength,
      COPYWRITING_SELLING_POINT_MIN,
      COPYWRITING_SELLING_POINT_MAX,
    ),
    descriptionMinLength,
    descriptionMaxLength,
    forbiddenClaims: normalizeWordList(
      record.forbiddenClaims,
      defaults.forbiddenClaims,
    ),
    forbiddenInternalTerms: normalizeWordList(
      record.forbiddenInternalTerms,
      defaults.forbiddenInternalTerms,
    ),
  };
}

export function areCopywritingSettingsEqual(
  a: RecipeCopywritingSettings,
  b: RecipeCopywritingSettings,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
