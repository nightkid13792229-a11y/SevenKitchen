/**
 * 三阶段方案/选材工具（2026-11-20）。
 *
 * 阶段 1 `propose_plan`：把营养方案落成可执行的约束（能量、宏量、特定营养素、
 * 非营养约束），每条带单位与依据；提交后运行暂停，等用户确认。
 *
 * 阶段 2 `propose_selection`：把食材/补剂候选落成清单；补剂必须来自原料库，
 * 库外食材标记为 MISSING，阶段 3 之前必须补档案。
 *
 * 这里只做形状校验与归一化，不判断营养学对错。
 */
import type { DeepSeekToolDefinition } from '../deepseek-tools-chat';
import { normalizeNutrientUnit } from '../../../domain/recipe-designer/unit-conversion';
import { AgentToolError } from './agent-types';
import { stripEmptyPendingSectionFromRationale } from './ask-questions';
import { isMedicationItem } from './medication';
import type { ValueSourceGrade } from './citation-audit';

const CANONICAL_NUTRIENT_KEYS: Record<string, string> = {
  fat: 'fat',
  crudefat: 'fat',
  protein: 'protein',
  crudeprotein: 'protein',
  fiber: 'fiber',
  crudefiber: 'fiber',
  solublefiber: 'solubleFiber',
  insolublefiber: 'insolubleFiber',
  carbohydrate: 'carbohydrate',
  carbohydrates: 'carbohydrate',
  nfe: 'carbohydrate',
  calcium: 'calcium',
  phosphorus: 'phosphorus',
  sodium: 'sodium',
  potassium: 'potassium',
  magnesium: 'magnesium',
  chloride: 'chloride',
  iron: 'iron',
  copper: 'copper',
  zinc: 'zinc',
  manganese: 'manganese',
  selenium: 'selenium',
  seleniumwetdiet: 'seleniumWetDiet',
  seleniumdrydiet: 'seleniumDryDiet',
  iodine: 'iodine',
  vitamina: 'vitaminA',
  vitamind: 'vitaminD',
  vitamind3: 'vitaminD',
  vitd: 'vitaminD',
  vitd3: 'vitaminD',
  vitamine: 'vitaminE',
  vite: 'vitaminE',
  vitamink: 'vitaminK',
  vitaminc: 'vitaminC',
  vitaminb1: 'vitaminB1',
  vitaminb2: 'vitaminB2',
  vitaminb3: 'vitaminB3',
  vitaminb5: 'vitaminB5',
  vitaminb6: 'vitaminB6',
  vitaminb7: 'vitaminB7',
  vitaminb9: 'vitaminB9',
  vitaminb12: 'vitaminB12',
  choline: 'choline',
  taurine: 'taurine',
  capratio: 'caPRatio',
  calciumphosphorusratio: 'caPRatio',
  linoleicacid: 'linoleicAcid',
  alphalinolenicacid: 'alphaLinolenicAcid',
  arachidonicacid: 'arachidonicAcid',
  epadha: 'epaDha',
  omega3: 'epaDha',
  omega6omega3ratio: 'omega6Omega3Ratio',
  methioninecystine: 'methionineCystine',
  phenylalaninetyrosine: 'phenylalanineTyrosine',
};

const TRACE_OR_VITAMIN_CANONICAL_KEYS = new Set([
  'zinc',
  'copper',
  'iron',
  'manganese',
  'selenium',
  'seleniumWetDiet',
  'seleniumDryDiet',
  'iodine',
  'choline',
  'vitaminA',
  'vitaminD',
  'vitaminE',
  'vitaminK',
  'vitaminC',
  'vitaminB1',
  'vitaminB2',
  'vitaminB3',
  'vitaminB5',
  'vitaminB6',
  'vitaminB7',
  'vitaminB9',
  'vitaminB12',
]);

export function canonicalNutrientKey(key: string): string {
  const raw = String(key ?? '').trim();
  const compact = raw.toLowerCase().replace(/[\s_-]+/g, '');
  return CANONICAL_NUTRIENT_KEYS[compact] ?? (compact || raw);
}

export function assertNoMisusedPercentDm(constraint: {
  key: string;
  label: string;
  unit: string;
  nutrientUnit?: string;
}): void {
  if (String(constraint.unit ?? '').trim().toUpperCase() !== 'PERCENT_DM') {
    return;
  }
  const normNutrientUnit = normalizeNutrientUnit(constraint.nutrientUnit);
  const canon = canonicalNutrientKey(constraint.key);
  const isMicronutrientUnit =
    normNutrientUnit === 'mg' ||
    normNutrientUnit === 'ug' ||
    normNutrientUnit === 'iu';
  const isTraceOrVitamin =
    TRACE_OR_VITAMIN_CANONICAL_KEYS.has(canon) || /^vitamin/i.test(canon);
  if (isMicronutrientUnit || isTraceOrVitamin) {
    throw new AgentToolError(
      'INVALID_ARGUMENT',
      `「${constraint.label}（${constraint.key}）」属于微量矿物质/维生素或以 ${constraint.nutrientUnit || 'mg/ug/IU'} 计量，严禁使用 PERCENT_DM（% DM 会把每千克数值错放成每百克 10 倍）；请改用 PER_KG_DM（每千克干物质，如 mg/kg DM）或 PER_1000_KCAL。`,
    );
  }
}

export interface AgentPlanConstraint {
  key: string;
  label: string;
  min: number | null;
  max: number | null;
  /** PERCENT_DM / PER_KG_DM / PER_1000_KCAL / PER_MJ / G_PER_DAY / OTHER */
  unit: string;
  /**
   * 约束值的计量单位（g / mg / ug / IU）。
   * 不填时按评估目标自己的单位解释；填了且与目标单位不同，评估前换算。
   */
  nutrientUnit?: string;
  /** 人读的依据说明，如 FEDIAF 2025 Table III-3a */
  basis: string;
  /** 来源文件/机构，如 FEDIAF 2025 / SACN5 */
  source: string;
  /** 知识库引用 id（可选）；阶段 2 用它把约束落到评估目标 */
  citationId?: string;
  /** 设立依据：为什么设立该约束，明确对应狗狗档案、本单订单信息或营养师指定 */
  establishmentBasis?: string;
  /** 结论依据：结合本单情况最终如何定出该数值/做法（与文献原文分开） */
  conclusionBasis?: string;
  /** 知识库具体来源：材料名称、章节与页码/表号（如《小动物临床营养学（第5版）》（SACN5）第68章《肝胆疾病》p.16） */
  sourceReference?: string;
  /** 知识库原文摘录：直接摘自 kb_read 原文的关键句（英文文献保留英文原句） */
  sourceQuote?: string;
  /** 知识库原文的中文直译（若原文已是中文可留空） */
  sourceQuoteZh?: string;
  /** 来源类型：本地知识库 / 学术联网 / 营养师指定 */
  sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED';
  /** 学术联网来源的可点击原始链接 */
  sourceUrl?: string;
  /** 数值来源分级（结构化诚实声明，供前端展示徽章）：文献原值 / 文献换算 / 临床综合建议值 / 人工指定 */
  valueSourceGrade?: ValueSourceGrade;
  /** 下限低于 FEDIAF 常规维持基准时的临床确认提示 */
  safetyWarning?: string;
  hard: boolean;
}

export interface AgentPlanNonNutrientConstraint {
  key: string;
  label: string;
  value: string;
  unit?: string;
  note?: string;
  /** 设立依据：为什么设立该约束，明确对应狗狗档案、本单订单信息或营养师指定 */
  establishmentBasis?: string;
  /** 结论依据：结合本单情况最终如何定出该做法（与文献原文分开） */
  conclusionBasis?: string;
  /** 知识库具体来源：材料名称、章节与页码/表号 */
  sourceReference?: string;
  /** 知识库原文摘录：直接摘自 kb_read 原文的关键句（英文文献保留英文原句） */
  sourceQuote?: string;
  /** 知识库原文的中文直译（若原文已是中文可留空） */
  sourceQuoteZh?: string;
  /** 来源类型：本地知识库 / 学术联网 / 营养师指定 */
  sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED';
  /** 学术联网来源的可点击原始链接 */
  sourceUrl?: string;
  /** 来源分级（结构化诚实声明）：文献原值 / 文献换算 / 临床综合建议值 / 人工指定 */
  valueSourceGrade?: ValueSourceGrade;
  hard: boolean;
}

/** 两组约束沿用的来源：同订单里一份已确认方案（2026-11-29）。 */
export interface AgentPlanInheritedFrom {
  draftId: string;
  name: string;
  /** ISO 时间；来源方案确认或定稿的那一刻。 */
  confirmedAt: string;
  /** 沿用当时两组约束的内容指纹；来源改过后提示“同步最新”。 */
  fingerprint?: string;
}

export interface AgentNutritionPlan {
  /** 方案定位，简短；不要复述档案里的年龄/体重/品种/BCS。 */
  summary: string;
  /** 方案制定的理由与建议；纯文本。 */
  rationale?: string;
  /** 只放疾病特异性/比默认评估更严的数值约束；通用项不要放。 */
  constraints: AgentPlanConstraint[];
  /** 非数值约束，文案形式，展示在约束表格后面。 */
  nonNutrient: AgentPlanNonNutrientConstraint[];
  notes?: string;
  /** 有值时表示两组约束沿用自该方案；摘要/理由仍是本份自己的。 */
  inheritedFrom?: AgentPlanInheritedFrom;
  /**
   * 定制单（ORDER）已有已确认方案时，revise_plan 提交的待确认修订版：
   * 挂在这里不覆盖当前生效的 constraints/nonNutrient，等人工点「确认覆盖更新」后再正式生效。
   */
  pendingRevision?: Omit<AgentNutritionPlan, 'pendingRevision'>;
}

export interface AgentSelectionItem {
  /** 选材阶段只允许 FOOD；SUPPLEMENT 兼容旧数据展示。 */
  kind: 'FOOD' | 'SUPPLEMENT';
  name: string;
  /** 旧数据的 CFCT 类型；新选材不再要求填，也不展示。 */
  foodCategory?: string;
  ingredientId?: string;
  nutritionFoodId?: string;
  reason: string;
  /** AVAILABLE = 库内有可用档案；MISSING = 库内没有；NEEDS_PROFILE = 有原料但档案不全 */
  dataStatus: 'AVAILABLE' | 'MISSING' | 'NEEDS_PROFILE';
}

export interface AgentSelection {
  summary: string;
  items: AgentSelectionItem[];
  /** 用户口头确认时由模型置 true；仅作记录，阶段推进只认人工确认按钮。 */
  confirmed?: boolean;
  notes?: string;
}

const PROPOSE_PLAN_DESCRIPTION =
  '提交营养方案与约束，等用户确认。方案内容、格式与约束取舍按 recipe-plan Skill 执行；提交后本次运行暂停。';

const PROPOSE_SELECTION_DESCRIPTION =
  '提交食材候选，等用户确认。只列方案真正需要的食材，不要为凑类别或数量多列；选材规则按 recipe-selection Skill 执行；confirmed=true 只表示用户口头确认，仍需用户在界面上点“确认选材”才会进入配方编辑。';

export const PROPOSE_PLAN_TOOL: DeepSeekToolDefinition = {
  type: 'function',
  function: {
    name: 'propose_plan',
    description: PROPOSE_PLAN_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '方案摘要' },
        rationale: {
          type: 'string',
          maxLength: 2000,
          description:
            '理由与建议；只分“核心判断 / 关键取舍”两段，用空行分隔，每段最多 3 条，不超过 1200 字。不要写“待确认”段落，也不要在理由末尾向用户提问；如果仍有会影响方案走向的关键分歧，必须在提交方案前先调用 ask（questions 数组）一次性问清。',
        },
        constraints: {
          type: 'array',
          description: '数值约束',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', description: '如 fat / protein / sodium' },
              label: { type: 'string' },
              min: { type: 'number' },
              max: { type: 'number' },
              unit: {
                type: 'string',
                enum: [
                  'PERCENT_DM',
                  'PER_KG_DM',
                  'PER_1000_KCAL',
                  'PER_MJ',
                  'G_PER_DAY',
                  'OTHER',
                ],
                description:
                  'PERCENT_DM=占干物质百分比(%/100g DM，仅宏量/常量矿物质/脂肪酸)；PER_KG_DM=每千克干物质(微量元素与维生素 mg/ug/IU per kg DM 必须用此项)；PER_1000_KCAL=每1000kcal ME；PER_MJ=每MJ ME',
              },
              basis: {
                type: 'string',
                description: '如 FEDIAF 2025 Table III-3a',
              },
              nutrientUnit: {
                type: 'string',
                description:
                  '该营养素在评估标准中的计量单位，如 g / mg / ug / IU；不填按目标单位',
              },
              source: { type: 'string', description: '如 FEDIAF 2025 / SACN5' },
              sourceType: {
                type: 'string',
                enum: ['KB', 'ACADEMIC_WEB', 'USER_SPECIFIED'],
                description:
                  'KB=本地知识库；ACADEMIC_WEB=本次学术联网检索；USER_SPECIFIED=营养师/订单明确指定（不可突破欧盟法定上限）',
              },
              sourceUrl: {
                type: 'string',
                description:
                  'sourceType=ACADEMIC_WEB 时必填：必须原封不动填写本次 academic_web_search / academic_web_read 返回的可点击真实 URL，严禁凭记忆编造，且不可引用读取失败的链接',
              },
              valueSourceGrade: {
                type: 'string',
                enum: [
                  'SOURCE_EXACT',
                  'SOURCE_DERIVED',
                  'CLINICAL_JUDGMENT',
                  'USER_SPECIFIED',
                ],
                description:
                  '数值来源分级（诚实勾选，便于营养师一眼识别）：SOURCE_EXACT=文献/知识库原文直接给出的数值；SOURCE_DERIVED=基于文献数值换算口径或从文献区间选取；CLINICAL_JUDGMENT=文献仅给方向或无鲜食定量值，由AI结合高肉鲜食与爱犬体况拟定的临床建议折中值（待营养师确认）；USER_SPECIFIED=狗主人或营养师直接指定。',
              },
              citationId: {
                type: 'string',
                description:
                  '只填 kb_find/kb_read 返回过的 documentId:pageNo 或 anchor；没有就留空。短标签放 basis/source。',
              },
              establishmentBasis: {
                type: 'string',
                maxLength: 600,
                description:
                  '设立依据：说明为什么设立这条约束，必须如实区分三种主体：①狗主人档案/本单订单信息（如“本单备注：去年有过胆泥淤积”）；②营养师在本单对话中确实发过的具体指令（仅当营养师真发过要求时才可写“营养师在本单对话中明确指定……”）；③由AI结合档案与文献综合拟定待确认（如“本单备注「有胆泥淤积」且偏瘦 BCS 3/9，本方案初步拟定中度限脂方向，待营养师确认”）。沿用历史订单时写明来源单号。严禁替营养师编造对话指令，也不要带入历史草稿修订痕迹。',
              },
              conclusionBasis: {
                type: 'string',
                maxLength: 600,
                description:
                  '结论依据（本单采用说明）：说明结合本单情况最终如何定出该数值/做法，与文献原文分开写；若完全由狗主人（档案/订单）或营养师直接明确、无需知识库文献支撑，写明“由狗狗主人（档案/订单）或营养师直接明确，无需知识库来源”。',
              },
              sourceReference: {
                type: 'string',
                maxLength: 300,
                description:
                  '具体来源（来自知识库时必填）：写明引用材料的名称、具体章节与页码或表号（如“《小动物临床营养学（第5版）》（SACN5）第68章《肝胆疾病》p.16”或“FEDIAF 2025 指南 Table III-3a”）；非知识库来源时留空。',
              },
              sourceQuote: {
                type: 'string',
                maxLength: 1200,
                description:
                  '原文摘录（来自知识库时必填）：直接摘自本次 kb_read 读到的关键原句（英文文献保留英文原文），不得凭记忆编造，不得省略关键限定对象或紧邻的例外句；非知识库来源时留空。',
              },
              sourceQuoteZh: {
                type: 'string',
                maxLength: 1200,
                description:
                  '原文中文直译（英文等外文原文必填）：忠实直译 sourceQuote 的完整原意，不要混入本单决策说明；若原文已是中文或无原文摘录则留空。',
              },
              hard: { type: 'boolean' },
            },
            required: ['key', 'label', 'unit', 'source'],
            additionalProperties: false,
          },
        },
        nonNutrient: {
          type: 'array',
          description:
            '非数值约束：只列真正会限制选材或配比的硬要求（如明确过敏/忌口、临床特殊质地或来源要求）；无明确依据不要凑写餐次、常规工艺形态或与数值/过敏重复的策略，可留空数组',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string' },
              label: { type: 'string' },
              value: { type: 'string' },
              unit: { type: 'string' },
              note: { type: 'string' },
              sourceType: {
                type: 'string',
                enum: ['KB', 'ACADEMIC_WEB', 'USER_SPECIFIED'],
                description:
                  'KB=本地知识库；ACADEMIC_WEB=本次学术联网检索；USER_SPECIFIED=营养师/订单明确指定',
              },
              sourceUrl: {
                type: 'string',
                description:
                  'sourceType=ACADEMIC_WEB 时必填：必须原封不动填写本次 academic_web_search / academic_web_read 返回的可点击真实 URL，且不可引用读取失败的链接',
              },
              valueSourceGrade: {
                type: 'string',
                enum: [
                  'SOURCE_EXACT',
                  'SOURCE_DERIVED',
                  'CLINICAL_JUDGMENT',
                  'USER_SPECIFIED',
                ],
                description:
                  '来源分级（可选）：SOURCE_EXACT=文献原文直接要求；SOURCE_DERIVED=文献原则转译；CLINICAL_JUDGMENT=AI结合档案综合拟定待确认；USER_SPECIFIED=狗主人或营养师直接指定。',
              },
              establishmentBasis: {
                type: 'string',
                maxLength: 600,
                description:
                  '设立依据：说明为什么设立这条非数值约束，如实区分狗主人档案/本单订单信息、营养师对话确实指定、或由AI结合档案与文献综合拟定（待营养师确认）；严禁替营养师编造对话指令，也不要带入过时草稿修订痕迹。',
              },
              conclusionBasis: {
                type: 'string',
                maxLength: 600,
                description:
                  '结论依据（本单采用说明）：说明结合本单情况最终如何落地该要求，与文献原文分开写；若完全由狗主人（档案/订单）或营养师直接明确、无需知识库来源，写明“由狗狗主人（档案/订单）或营养师直接明确，无需知识库来源”。',
              },
              sourceReference: {
                type: 'string',
                maxLength: 300,
                description:
                  '具体来源（来自知识库时必填）：写明引用材料的名称、具体章节与页码或表号；非知识库来源时留空。',
              },
              sourceQuote: {
                type: 'string',
                maxLength: 1200,
                description:
                  '原文摘录（来自知识库时必填）：直接摘自本次 kb_read 读到的关键原句（英文文献保留英文原文），不得编造或省略关键限定/例外句；非知识库来源时留空。',
              },
              sourceQuoteZh: {
                type: 'string',
                maxLength: 1200,
                description:
                  '原文中文直译（外文原文必填）：忠实直译 sourceQuote 的完整原意，不要混入本单决策说明；若原文已是中文或无原文摘录则留空。',
              },
              hard: { type: 'boolean' },
            },
            required: ['key', 'label', 'value'],
            additionalProperties: false,
          },
        },
        notes: { type: 'string' },
      },
      required: ['summary'],
      additionalProperties: false,
    },
  },
};

export const REVISE_PLAN_TOOL: DeepSeekToolDefinition = {
  ...PROPOSE_PLAN_TOOL,
  function: {
    ...PROPOSE_PLAN_TOOL.function,
    name: 'revise_plan',
    description:
      '用户明确要求修改已确认的营养方案时使用。用户的话是最高优先级，不要以“方案已锁定”拒绝。' +
      '传入修改后的完整方案；调用后方案更新并暂停，等用户点“重新确认方案”。' +
      '原选材/配方会保留，确认后继续核对；不要自行清空或重造。' +
      '如果修改会让已选食材不再符合，先说明并建议重新选材；选材阶段不要调用 reopen_selection，设计阶段是否重开由用户决定。' +
      '如果修改涉及硬约束/医学风险，先用一句话说明风险，但仍按用户要求更新。',
  },
};

export const REOPEN_SELECTION_TOOL: DeepSeekToolDefinition = {
  type: 'function',
  function: {
    name: 'reopen_selection',
    description:
      '用户明确要求重新选材/修改已确认选材时使用。方案不变，清空当前选材并回到选材阶段；' +
      '系统会自动重新生成清单，等用户确认。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
};

export const PROPOSE_SELECTION_TOOL: DeepSeekToolDefinition = {
  type: 'function',
  function: {
    name: 'propose_selection',
    description: PROPOSE_SELECTION_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string' },
              name: { type: 'string' },
              reason: { type: 'string' },
            },
            required: ['name', 'reason'],
            additionalProperties: false,
          },
        },
        confirmed: {
          type: 'boolean',
          description:
            '用户口头确认时设为 true；仅作记录，阶段推进仍以人工点“确认选材”为准',
        },
        notes: { type: 'string' },
      },
      required: ['summary'],
      additionalProperties: false,
    },
  },
};

export function assertNoGenericNrcOverride(
  plan: Pick<AgentNutritionPlan, 'constraints'>,
): void {
  const nrcOrAafcoPattern = /\b(?:NRC|AAFCO)\b/i;
  for (const constraint of plan.constraints) {
    const sourceText = `${constraint.source ?? ''} ${constraint.basis ?? ''}`;
    if (nrcOrAafcoPattern.test(sourceText)) {
      throw new AgentToolError(
        'INVALID_ARGUMENT',
        '禁止使用 NRC / AAFCO 通用标准覆盖 FEDIAF 基准；通用营养项以系统 FEDIAF 评估为准，constraints 仅填写疾病特异性或知识库明确给出的临床加严约束。',
      );
    }
  }
}

export function normalizePlan(raw: unknown): AgentNutritionPlan {
  const input = isRecord(raw) ? raw : {};
  const summary = readText(input.summary, 'summary', 4000) || '营养管理方案';
  const rationaleRaw = readOptionalText(input.rationale, 2000);
  const rationaleCleaned = rationaleRaw
    ? stripEmptyPendingSectionFromRationale(rationaleRaw)
    : '';
  const rationale = rationaleCleaned || undefined;
  const rawConstraints = Array.isArray(input.constraints)
    ? input.constraints
    : [];
  const constraints = rawConstraints.map((entry, index) =>
    normalizeConstraint(entry, index),
  );
  const seenKeys = new Set<string>();
  for (const constraint of constraints) {
    assertNoMisusedPercentDm(constraint);
    const canon = canonicalNutrientKey(constraint.key);
    if (seenKeys.has(canon)) {
      throw new AgentToolError(
        'INVALID_ARGUMENT',
        `营养素「${constraint.label}（${constraint.key}）」在 constraints 中重复设置，请合并为一条约束`,
      );
    }
    seenKeys.add(canon);
    if (
      constraint.min !== null &&
      constraint.max !== null &&
      constraint.min > constraint.max
    ) {
      throw new AgentToolError(
        'INVALID_ARGUMENT',
        `${constraint.key} 的下限不能大于上限`,
      );
    }
  }

  const rawNonNutrient = Array.isArray(input.nonNutrient)
    ? input.nonNutrient
    : [];
  const nonNutrient = rawNonNutrient
    .map((entry, index) => normalizeNonNutrient(entry, index))
    .filter((item) => !isMedicationItem(item));

  const notes = readOptionalText(input.notes, 2000);

  return {
    summary,
    ...(rationale ? { rationale } : {}),
    constraints,
    nonNutrient,
    ...(notes ? { notes } : {}),
  };
}

export function normalizeSelection(raw: unknown): AgentSelection {
  const input = isRecord(raw) ? raw : {};
  const summary = readText(input.summary, 'summary', 4000) || '食材候选';
  const rawItems = Array.isArray(input.items) ? input.items : [];
  const items = rawItems.map((entry, index) =>
    normalizeSelectionItem(entry, index),
  );
  const notes = readOptionalText(input.notes, 2000);
  return {
    summary,
    items,
    ...(input.confirmed === true ? { confirmed: true } : {}),
    ...(notes ? { notes } : {}),
  };
}

export function summarizePlan(
  plan: AgentNutritionPlan,
  unsupported?: ReadonlyArray<{ key: string; reason: string }>,
): string {
  const lines = [`【方案待确认】${plan.summary}`];
  if (plan.rationale) {
    lines.push('理由与建议：', plan.rationale);
  }
  lines.push(
    `数值约束 ${plan.constraints.length} 条，见上方方案卡表格（仅列疾病特异性/比默认评估更严的项；通用项以营养评估为准）。`,
  );
  const warnings = plan.constraints.filter((c) => c.safetyWarning);
  if (warnings.length > 0) {
    lines.push('临床复核提示：');
    for (const item of warnings) {
      lines.push(`- ${item.label}：${item.safetyWarning}`);
    }
  }
  if (unsupported && unsupported.length > 0) {
    lines.push('评估挂接提示（非阻断，已作为人工参考保留）：');
    for (const item of unsupported) {
      lines.push(`- ${item.key}：${item.reason}`);
    }
  }
  if (plan.nonNutrient.length > 0) {
    lines.push('非数值约束：');
    for (const item of plan.nonNutrient) {
      lines.push(`- ${item.label}：${item.value}${item.unit ?? ''}`);
    }
  }
  lines.push('确认后进入选材阶段；有问题请直接回复要改的地方。');
  return lines.join('\n');
}

export function summarizeSelection(selection: AgentSelection): string {
  const lines = [
    `【选材待确认】${selection.summary}`,
    `候选 ${selection.items.length} 项：`,
    ...selection.items.map(
      (item) =>
        `- 「${item.name}」：${item.reason}（${dataStatusLabel(item.dataStatus)}）`,
    ),
    '确认后进入配方编辑阶段；库外食材需要先新增原料。补剂不在选材阶段选，等配方评估出缺口后再补。',
  ];
  return lines.join('\n');
}

function normalizeConstraint(
  entry: unknown,
  index: number,
): AgentPlanConstraint {
  const input = isRecord(entry) ? entry : {};
  const key = readText(input.key, `constraints[${index}].key`, 80);
  const label = readText(input.label, `constraints[${index}].label`, 120);
  const unit = readText(input.unit, `constraints[${index}].unit`, 40);
  const source = readText(input.source, `constraints[${index}].source`, 200);
  const basis = readOptionalText(input.basis, 200) ?? '';
  const min = readNullableNumber(input.min, `constraints[${index}].min`);
  const max = readNullableNumber(input.max, `constraints[${index}].max`);
  const sourceType = normalizeSourceType(input.sourceType);
  const sourceUrl = readOptionalUrl(input.sourceUrl);
  const valueSourceGrade = normalizeValueSourceGrade(input.valueSourceGrade);
  return {
    key,
    label,
    min,
    max,
    unit,
    ...(readOptionalText(input.nutrientUnit, 20)
      ? { nutrientUnit: readOptionalText(input.nutrientUnit, 20)! }
      : {}),
    basis,
    source,
    ...(readOptionalText(input.citationId, 200)
      ? { citationId: readOptionalText(input.citationId, 200)! }
      : {}),
    ...(readOptionalText(input.establishmentBasis, 600)
      ? {
          establishmentBasis: readOptionalText(input.establishmentBasis, 600)!,
        }
      : {}),
    ...(readOptionalText(input.conclusionBasis, 600)
      ? {
          conclusionBasis: readOptionalText(input.conclusionBasis, 600)!,
        }
      : {}),
    ...(readOptionalText(input.sourceReference, 300)
      ? { sourceReference: readOptionalText(input.sourceReference, 300)! }
      : {}),
    ...(readOptionalText(input.sourceQuote, 1200)
      ? { sourceQuote: readOptionalText(input.sourceQuote, 1200)! }
      : {}),
    ...(readOptionalText(input.sourceQuoteZh, 1200)
      ? { sourceQuoteZh: readOptionalText(input.sourceQuoteZh, 1200)! }
      : {}),
    ...(sourceType ? { sourceType } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(valueSourceGrade ? { valueSourceGrade } : {}),
    hard: input.hard !== false,
  };
}

function normalizeNonNutrient(
  entry: unknown,
  index: number,
): AgentPlanNonNutrientConstraint {
  const input = isRecord(entry) ? entry : {};
  const sourceType = normalizeSourceType(input.sourceType);
  const sourceUrl = readOptionalUrl(input.sourceUrl);
  const valueSourceGrade = normalizeValueSourceGrade(input.valueSourceGrade);
  return {
    key: readText(input.key, `nonNutrient[${index}].key`, 80),
    label: readText(input.label, `nonNutrient[${index}].label`, 120),
    value: readText(input.value, `nonNutrient[${index}].value`, 500),
    ...(readOptionalText(input.unit, 40)
      ? { unit: readOptionalText(input.unit, 40)! }
      : {}),
    ...(readOptionalText(input.note, 1000)
      ? { note: readOptionalText(input.note, 1000)! }
      : {}),
    ...(readOptionalText(input.establishmentBasis, 600)
      ? {
          establishmentBasis: readOptionalText(input.establishmentBasis, 600)!,
        }
      : {}),
    ...(readOptionalText(input.conclusionBasis, 600)
      ? {
          conclusionBasis: readOptionalText(input.conclusionBasis, 600)!,
        }
      : {}),
    ...(readOptionalText(input.sourceReference, 300)
      ? { sourceReference: readOptionalText(input.sourceReference, 300)! }
      : {}),
    ...(readOptionalText(input.sourceQuote, 1200)
      ? { sourceQuote: readOptionalText(input.sourceQuote, 1200)! }
      : {}),
    ...(readOptionalText(input.sourceQuoteZh, 1200)
      ? { sourceQuoteZh: readOptionalText(input.sourceQuoteZh, 1200)! }
      : {}),
    ...(sourceType ? { sourceType } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(valueSourceGrade ? { valueSourceGrade } : {}),
    hard: input.hard !== false,
  };
}

function normalizeSelectionItem(
  entry: unknown,
  index: number,
): AgentSelectionItem {
  const input = isRecord(entry) ? entry : {};
  const kind = input.kind === 'SUPPLEMENT' ? 'SUPPLEMENT' : 'FOOD';
  const name = readText(input.name, `items[${index}].name`, 120);
  // 只保留旧数据里的值；新选材不再要求填 CFCT 分类。
  const foodCategory = readOptionalText(input.foodCategory, 40);
  const reason =
    readText(input.reason, `items[${index}].reason`, 1000) || '食材候选';
  const ingredientId = readOptionalText(input.ingredientId, 80);
  const nutritionFoodId = readOptionalText(input.nutritionFoodId, 80);
  const dataStatus =
    input.dataStatus === 'MISSING' || input.dataStatus === 'NEEDS_PROFILE'
      ? input.dataStatus
      : ingredientId || nutritionFoodId
        ? 'AVAILABLE'
        : 'MISSING';
  return {
    kind,
    name,
    ...(foodCategory ? { foodCategory } : {}),
    reason,
    ...(ingredientId ? { ingredientId } : {}),
    ...(nutritionFoodId ? { nutritionFoodId } : {}),
    dataStatus,
  };
}

function readText(value: unknown, field: string, maxLength: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    throw new AgentToolError('INVALID_ARGUMENT', `${field} 不能为空`);
  }
  if (text.length > maxLength) {
    throw new AgentToolError(
      'INVALID_ARGUMENT',
      `${field} 不能超过 ${maxLength} 个字符`,
    );
  }
  return text;
}

function readOptionalText(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  return text.slice(0, maxLength);
}

function readNullableNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new AgentToolError('INVALID_ARGUMENT', `${field} 必须是数字或 null`);
  }
  return number;
}

function formatRange(min: number | null, max: number | null): string {
  if (min !== null && max !== null) return `${min}–${max}`;
  if (min !== null) return `≥${min}`;
  if (max !== null) return `≤${max}`;
  return '—';
}

function dataStatusLabel(status: AgentSelectionItem['dataStatus']): string {
  if (status === 'MISSING') return '原料库没有';
  if (status === 'NEEDS_PROFILE') return '营养档案不全';
  return '可用';
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeSourceType(
  value: unknown,
): 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED' | undefined {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (raw === 'KB' || raw === 'ACADEMIC_WEB' || raw === 'USER_SPECIFIED') {
    return raw;
  }
  return undefined;
}

function normalizeValueSourceGrade(
  value: unknown,
): ValueSourceGrade | undefined {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (
    raw === 'SOURCE_EXACT' ||
    raw === 'SOURCE_DERIVED' ||
    raw === 'CLINICAL_JUDGMENT' ||
    raw === 'USER_SPECIFIED'
  ) {
    return raw;
  }
  return undefined;
}

function readOptionalUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  return trimmed.slice(0, 1000);
}
