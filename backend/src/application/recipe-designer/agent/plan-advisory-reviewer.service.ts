/**
 * 非阻断式独立营养方案审稿服务（方案 3 · 第三层，2026-12-14）。
 *
 * 定位（Advisory + Fail-Open）：
 * - 在 `propose_plan` / `revise_plan` 通过两条硬底线后、呈现给营养师前执行 1 次；
 * - 只喂 4 份精炼上下文（狗狗/订单摘要、全会话用户文本、待提交方案卡、每条约束对应的局部原文窗口与阅读深度），
 *   严禁塞入整篇 5 万字论文或完整对话历史，控制单次输入在 3,000–6,000 tokens、耗时 3–8 秒；
 * - 产出 0–3 条高价值、具体可操作的风险批注（`WARN` / `INFO`），方案稳健时返回空数组 `[]`（`PASSED`）；
 * - 不拥有打回否决权，15 秒超时或任何异常均静默降级为 `{ status: 'SKIPPED', notes: [] }`，绝不阻塞主方案提交。
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { summarizeStructuredLabItems } from '../../../domain/health/structured-lab';
import { AgentProviderConfigService } from '../../nutrition-governance/agent-provider-config.service';
import {
  callDeepSeekJson,
  type DeepSeekChatOptions,
} from '../deepseek-chat';
import {
  recipeDesignPurposesForFlow,
  type RecipeDesignFlow,
} from '../recipe-design-agent-purpose';
import type {
  PlanAdvisoryNote,
  PlanAdvisoryReview,
} from './citation-audit';
import type { LocalEvidenceWindow } from './plan-grounding-guard';
import type { AgentNutritionPlan } from './propose-plan';

export const RECIPE_PLAN_ADVISORY_REVIEW_PURPOSE =
  'RECIPE_PLAN_ADVISORY_REVIEW';

export const DEFAULT_ADVISORY_REVIEW_TIMEOUT_MS = 15_000;
const MAX_ADVISORY_NOTES = 3;
const MAX_DOG_SUMMARY_CHARS = 2_000;
const MAX_EVIDENCE_TOTAL_CHARS = 5_000;
const MAX_USER_MESSAGES = 15;
const MAX_USER_MESSAGE_CHARS = 300;

export interface AdvisoryReviewerModelConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  requestTimeoutMs?: number;
}

export type AdvisoryJsonCaller = (
  options: DeepSeekChatOptions,
) => Promise<Record<string, unknown>>;

export interface PlanAdvisoryReviewInput {
  plan: AgentNutritionPlan;
  flow: RecipeDesignFlow;
  /** 原始本单设计上下文对象引用（优先于 designContextJson，避免截断成非法 JSON） */
  designContext?: unknown;
  /** 向后兼容：JSON 字符串形式的本单设计上下文 */
  designContextJson?: string | null;
  userMessages: string[];
  evidenceWindows: LocalEvidenceWindow[];
  fallbackConfig?: AdvisoryReviewerModelConfig | null;
  timeoutMs?: number;
}

const ADVISORY_SYSTEM_PROMPT = `你是宠物临床营养方案的独立复核顾问（Advisory Reviewer）。你的输出仅作为提示卡片展示给专业宠物营养师参考，没有打回否决权。

请基于输入的四份精炼信息（档案/订单摘要、营养师对话文本、待确认营养方案、每条约束对应的局部原文窗口与阅读深度），输出 **0 到 3 条**高价值、具体、可操作的风险批注。

严格遵守以下原则：
1. **宁缺毋滥**：如果方案整体临床逻辑合理、来源诚实透明，直接返回 {"notes": []}，绝不要为了找茬硬凑条数。
2. **重点排查 5 类真风险**：
   - 对象/口径错配：如把猫的参考值套给狗、把成年犬限额直接套给幼犬/繁殖期、把膨化商业干粮维持参考值（如干粮蛋白 15–25% DM、脂肪 10–15% DM）错当成普通健康犬高肉熟自制鲜食的硬上限；
   - 鲜食可配比性张力：方案设定的矿物质或宏量硬上限（如照搬商业处方干粮极严限钠 ≤0.15% DM）低于无盐纯瘦肉与蔬菜的天然细胞内源底值，可能迫使配比阶段大幅砍肉猛塞淀粉，或一刀切禁用全部动物肝脏却遇海产禁忌导致天然维生素 A 难以补充；
   - 同族系交叉过敏与多维风险遗漏：方案文案点名推荐的食材/油脂/补剂来源与过敏报告存在生物分类同源交叉风险（如虾蟹甲壳类阳性却推荐磷虾油、贝类阳性却推荐绿唇贻贝、真菌/马拉色菌强阳却未规避营养酵母粉），或叠加易感犬种+胆泥/软便+高龄低活动等多重信号却遗漏必要的保护性上限；
   - 结论与原文矛盾或体况张力：方案方向与所引局部原文冲突，或与体况存在张力（如偏瘦犬 BCS ≤ 3/9 严苛限脂需关注能量密度）；
   - 真正缺失关键化验时的客观提醒：注意先看清就诊/体检 labSummary 中的正常面板摘要（如“另已检肝胆、血脂…均正常”或“共 N 项指标均在参考范围（含肝胆、血脂…）”代表**已经查过且结果正常**，绝不可误报“暂无血脂/肝功记录”！）；仅在确实无相关检验记录时才作客观提醒。
3. **诚实标注临床建议值属于正常专业能力**：模型标注 valueSourceGrade="CLINICAL_JUDGMENT" 并将干粮/定性文献合理转译为鲜食区间时，只要临床方向稳健且未违背上述真风险，不需要挑刺；无需操心狗主人碗外日常单喂保健品与食谱的统筹（由主人收到食谱后自行评估）。
4. **严禁提及具体药物名称、处方药或用药剂量**。
5. 每条批注简明扼要（不超过 120 字），severity 仅用 "WARN"（明显错配/交叉过敏/鲜食配比死锁/高风险张力）或 "INFO"（客观复核提醒）。

只输出合法 JSON 对象，格式如下：
{
  "notes": [
    {
      "severity": "WARN",
      "targetKey": "fat",
      "message": "具体、可操作的中文提醒"
    }
  ]
}`;

@Injectable()
export class PlanAdvisoryReviewerService {
  private readonly logger = new Logger(PlanAdvisoryReviewerService.name);

  constructor(
    @Optional()
    private readonly providerConfig?: AgentProviderConfigService,
    @Optional()
    private readonly jsonCaller?: AdvisoryJsonCaller,
  ) {}

  async review(input: PlanAdvisoryReviewInput): Promise<PlanAdvisoryReview> {
    const startedAt = Date.now();
    const reviewedAt = () => new Date().toISOString();
    const skipped = (reason: string): PlanAdvisoryReview => {
      const latencyMs = Math.max(0, Date.now() - startedAt);
      this.logger.warn(`方案独立审稿降级跳过（${latencyMs}ms）：${reason}`);
      return {
        status: 'SKIPPED',
        reviewedAt: reviewedAt(),
        latencyMs,
        notes: [],
      };
    };

    try {
      const timeoutMs = clampTimeoutMs(
        input.timeoutMs ?? DEFAULT_ADVISORY_REVIEW_TIMEOUT_MS,
      );
      const modelConfig = await this.resolveModelConfig(
        input.flow,
        input.fallbackConfig,
      );
      if (!modelConfig) {
        return skipped('未找到可用模型配置');
      }

      const payload = buildCompactReviewPayload(input);
      const caller = this.jsonCaller ?? callDeepSeekJson;

      const rawOutput = await withTimeout(
        caller({
          baseUrl: modelConfig.baseUrl,
          model: modelConfig.model,
          apiKey: modelConfig.apiKey,
          requestTimeoutMs: timeoutMs,
          systemPrompt: ADVISORY_SYSTEM_PROMPT,
          userPayload: payload,
          temperature: 0.1,
          maxTokens: 1000,
          extraBody: { thinking: { type: 'disabled' } },
        }),
        timeoutMs,
      );

      const notes = normalizeAdvisoryNotes(rawOutput);
      const latencyMs = Math.max(0, Date.now() - startedAt);
      return {
        status: notes.length > 0 ? 'HAS_NOTES' : 'PASSED',
        reviewedAt: reviewedAt(),
        latencyMs,
        notes,
      };
    } catch (error) {
      return skipped((error as Error)?.message || String(error));
    }
  }

  private async resolveModelConfig(
    flow: RecipeDesignFlow,
    fallbackConfig?: AdvisoryReviewerModelConfig | null,
  ): Promise<AdvisoryReviewerModelConfig | null> {
    // 1. 优先尝试专用审稿 purpose（未配置时静默回退，不抛错）
    if (
      this.providerConfig &&
      typeof this.providerConfig.getEnabledDeepSeekRuntimeConfig === 'function'
    ) {
      try {
        const dedicated =
          await this.providerConfig.getEnabledDeepSeekRuntimeConfig({
            purpose: RECIPE_PLAN_ADVISORY_REVIEW_PURPOSE,
            fallbackToDefault: false,
          });
        if (dedicated?.apiKey && dedicated?.model && dedicated?.baseUrl) {
          return dedicated;
        }
      } catch {
        // 专用 purpose 未配置时正常回退主设计模型
      }
    }

    // 2. 复用调用方已解析的主设计模型配置，避免重复查库
    if (
      fallbackConfig?.apiKey &&
      fallbackConfig?.model &&
      fallbackConfig?.baseUrl
    ) {
      return fallbackConfig;
    }

    // 3. 兜底按 flow 查找主设计模型配置
    if (
      this.providerConfig &&
      typeof this.providerConfig.getEnabledDeepSeekRuntimeConfig === 'function'
    ) {
      for (const purpose of recipeDesignPurposesForFlow(flow)) {
        try {
          const config =
            await this.providerConfig.getEnabledDeepSeekRuntimeConfig({
              purpose,
              fallbackToDefault: false,
            });
          if (config?.apiKey && config?.model && config?.baseUrl) {
            return config;
          }
        } catch {
          // try next
        }
      }
    }

    return null;
  }
}

export function buildCompactReviewPayload(
  input: Pick<
    PlanAdvisoryReviewInput,
    | 'plan'
    | 'flow'
    | 'designContext'
    | 'designContextJson'
    | 'userMessages'
    | 'evidenceWindows'
  >,
): Record<string, unknown> {
  const dogAndOrderSummary = summarizeDesignContextForReview(
    input.designContext ?? input.designContextJson,
    input.flow,
  );
  const userMessages = (input.userMessages ?? [])
    .map((m) => String(m ?? '').trim())
    .filter(Boolean)
    .slice(-MAX_USER_MESSAGES)
    .map((m) => m.slice(0, MAX_USER_MESSAGE_CHARS));

  const compactPlan = {
    summary: input.plan.summary,
    ...(input.plan.rationale
      ? { rationale: input.plan.rationale.slice(0, 1200) }
      : {}),
    constraints: (input.plan.constraints ?? []).map((c) => ({
      key: c.key,
      label: c.label,
      min: c.min,
      max: c.max,
      unit: c.unit,
      ...(c.nutrientUnit ? { nutrientUnit: c.nutrientUnit } : {}),
      source: c.source,
      ...(c.sourceType ? { sourceType: c.sourceType } : {}),
      ...(c.valueSourceGrade ? { valueSourceGrade: c.valueSourceGrade } : {}),
      ...(c.establishmentBasis
        ? { establishmentBasis: c.establishmentBasis.slice(0, 300) }
        : {}),
      ...(c.conclusionBasis
        ? { conclusionBasis: c.conclusionBasis.slice(0, 300) }
        : {}),
      ...(c.sourceReference
        ? { sourceReference: c.sourceReference.slice(0, 160) }
        : {}),
      ...(c.sourceQuote ? { sourceQuote: c.sourceQuote.slice(0, 400) } : {}),
      hard: c.hard,
    })),
    nonNutrient: (input.plan.nonNutrient ?? []).map((n) => ({
      key: n.key,
      label: n.label,
      value: n.value,
      ...(n.unit ? { unit: n.unit } : {}),
      ...(n.sourceType ? { sourceType: n.sourceType } : {}),
      ...(n.valueSourceGrade ? { valueSourceGrade: n.valueSourceGrade } : {}),
      ...(n.establishmentBasis
        ? { establishmentBasis: n.establishmentBasis.slice(0, 300) }
        : {}),
      ...(n.conclusionBasis
        ? { conclusionBasis: n.conclusionBasis.slice(0, 300) }
        : {}),
      ...(n.sourceQuote ? { sourceQuote: n.sourceQuote.slice(0, 400) } : {}),
      hard: n.hard,
    })),
  };

  // 控制所有局部原文窗口总长度，避免 Token 爆炸
  const compactEvidence: Array<Record<string, unknown>> = [];
  let usedChars = 0;
  for (const win of input.evidenceWindows ?? []) {
    const remaining = MAX_EVIDENCE_TOTAL_CHARS - usedChars;
    if (remaining <= 100) break;
    const excerpt = win.excerptWindow
      ? win.excerptWindow.slice(0, Math.min(700, remaining))
      : undefined;
    usedChars += (excerpt?.length ?? 0) + 120;
    compactEvidence.push({
      section: win.section,
      key: win.key,
      label: win.label,
      ...(win.sourceType ? { sourceType: win.sourceType } : {}),
      ...(win.valueSourceGrade
        ? { valueSourceGrade: win.valueSourceGrade }
        : {}),
      ...(win.academicReadStatus
        ? { academicReadStatus: win.academicReadStatus }
        : {}),
      quoteStatus: win.quoteStatus,
      ...(win.sourceReference ? { sourceReference: win.sourceReference } : {}),
      ...(win.sourceUrl ? { sourceUrl: win.sourceUrl } : {}),
      ...(excerpt ? { excerptWindow: excerpt } : {}),
    });
  }

  return {
    flow: input.flow,
    dogAndOrderSummary,
    userMessages,
    proposedPlan: compactPlan,
    evidenceWindows: compactEvidence,
  };
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickCompactText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function pickFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function pickBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function pickCompactStringList(
  value: unknown,
  maxItems: number,
  maxItemLen: number,
): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value
    .map((item) => pickCompactText(String(item ?? ''), maxItemLen))
    .filter((item): item is string => Boolean(item))
    .slice(0, maxItems);
  return list.length > 0 ? list : undefined;
}

function omitEmptyFields(
  record: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(record)) {
    if (val === undefined || val === null) continue;
    if (typeof val === 'string' && !val.trim()) continue;
    if (Array.isArray(val) && val.length === 0) continue;
    result[key] = val;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function summarizeMedicalRecordForReview(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const labSummary = summarizeStructuredLabItems(
    raw.labItems,
    typeof raw.labValues === 'string' ? raw.labValues : null,
  );
  // 严格剥离原始 medications 数组、treatment 与冗长原始 labItems/labValues，只保留日期、诊断/检查结论与核心化验摘要
  return omitEmptyFields({
    visitDate: pickCompactText(raw.visitDate, 20),
    status: pickCompactText(raw.status, 30),
    chiefComplaint: pickCompactText(raw.chiefComplaint, 80),
    diagnosis: pickCompactText(raw.diagnosis, 160),
    exams: pickCompactText(raw.exams, 120),
    labSummary: pickCompactText(labSummary.previewText, 180),
  });
}

function summarizeCheckupRecordForReview(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const labSummary = summarizeStructuredLabItems(
    raw.labItems,
    typeof raw.labValues === 'string' ? raw.labValues : null,
  );
  // 严格剥离冗长原始 labItems/labValues，只保留日期、类型、体检结论与核心化验摘要
  return omitEmptyFields({
    checkupDate: pickCompactText(raw.checkupDate, 20),
    checkupType: pickCompactText(raw.checkupType, 40),
    findings: pickCompactText(raw.findings, 160),
    labSummary: pickCompactText(labSummary.previewText, 180),
  });
}

function summarizeAllergyRecordForReview(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (!isPlainObject(raw)) return undefined;
  return omitEmptyFields({
    allergen: pickCompactText(raw.allergen, 60),
    certainty: pickCompactText(raw.certainty, 30),
    source: pickCompactText(raw.source, 30),
    notes: pickCompactText(raw.notes, 100),
    observedAt: pickCompactText(raw.observedAt, 20),
  });
}

function summarizeAllergyReportForReview(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const summary =
    pickCompactText(raw.summary, 160) ?? pickCompactText(raw.ocrText, 160);
  return omitEmptyFields({
    testDate: pickCompactText(raw.testDate, 20),
    testMethod: pickCompactText(raw.testMethod, 40),
    institution: pickCompactText(raw.institution, 60),
    summary,
  });
}

function summarizeCatalogTaxonomyForReview(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (!isPlainObject(raw)) return undefined;
  return omitEmptyFields({
    kindCode: pickCompactText(raw.kindCode, 40),
    kindName: pickCompactText(raw.kindName, 40),
    nodePath: pickCompactText(raw.nodePath, 80),
    definition: pickCompactText(raw.definition, 160),
  });
}

export function summarizeDesignContextForReview(
  designContext: unknown,
  flow: RecipeDesignFlow,
): Record<string, unknown> {
  if (designContext === null || designContext === undefined) {
    return { flow };
  }

  let parsed: unknown = designContext;
  if (typeof designContext === 'string') {
    if (!designContext.trim()) {
      return { flow };
    }
    try {
      parsed = JSON.parse(designContext);
    } catch {
      return {
        flow,
        rawExcerpt: designContext.slice(0, MAX_DOG_SUMMARY_CHARS),
      };
    }
  }

  if (!isPlainObject(parsed)) {
    const rawStr =
      typeof designContext === 'string'
        ? designContext
        : JSON.stringify(parsed) ?? '';
    return { flow, rawExcerpt: rawStr.slice(0, MAX_DOG_SUMMARY_CHARS) };
  }

  const ctx = parsed;
  const rawDog = isPlainObject(ctx.dog) ? ctx.dog : null;
  const rawOrder = isPlainObject(ctx.order)
    ? ctx.order
    : isPlainObject(ctx.customRecipeOrder)
      ? ctx.customRecipeOrder
      : null;

  const dogSummary = rawDog
    ? omitEmptyFields({
        name: pickCompactText(rawDog.name, 60),
        breedName: pickCompactText(rawDog.breedName ?? rawDog.breed, 60),
        ageMonths: pickFiniteNumber(rawDog.ageMonths),
        lifeStage: pickCompactText(
          rawDog.lifeStage ?? rawDog.actualLifeStage,
          40,
        ),
        gender: pickCompactText(rawDog.gender, 20),
        neutered: pickBoolean(rawDog.neutered ?? rawDog.isNeutered),
        currentWeightKg: pickFiniteNumber(
          rawDog.currentWeightKg ?? rawDog.weightKg,
        ),
        bcsScore: pickFiniteNumber(rawDog.bcsScore ?? rawDog.bcs),
        activityLevel: pickCompactText(rawDog.activityLevel, 40),
        medicalHistory: pickCompactText(rawDog.medicalHistory, 300),
        allergyFoods: pickCompactText(rawDog.allergyFoods, 160),
        pickyFoods: pickCompactText(rawDog.pickyFoods, 160),
        internalDesignNote: pickCompactText(rawDog.internalDesignNote, 800),
      })
    : undefined;

  const orderSummary = rawOrder
    ? omitEmptyFields({
        notes: pickCompactText(
          rawOrder.notes ?? rawOrder.remark ?? rawOrder.note,
          360,
        ),
        targetGoal: pickCompactText(rawOrder.targetGoal, 40),
        needsHealthManagement: pickBoolean(rawOrder.needsHealthManagement),
        medicalConditions: pickCompactStringList(
          rawOrder.medicalConditions ?? rawOrder.healthIssues,
          12,
          50,
        ),
        stomachConditions: pickCompactStringList(
          rawOrder.stomachConditions,
          10,
          50,
        ),
        stomachOther: pickCompactText(rawOrder.stomachOther, 160),
        allergies: pickCompactStringList(rawOrder.allergies, 15, 40),
        allergyText: pickCompactText(rawOrder.allergyText, 160),
        dislikedIngredients: pickCompactStringList(
          rawOrder.dislikedIngredients,
          15,
          40,
        ),
        preferredIngredients: pickCompactStringList(
          rawOrder.preferredIngredients,
          15,
          40,
        ),
      })
    : undefined;

  const allergyRecords = Array.isArray(ctx.allergyRecords)
    ? ctx.allergyRecords
        .slice(0, 10)
        .map(summarizeAllergyRecordForReview)
        .filter((item): item is Record<string, unknown> => Boolean(item))
    : [];

  const allergyReports = Array.isArray(ctx.allergyReports)
    ? ctx.allergyReports
        .slice(0, 3)
        .map(summarizeAllergyReportForReview)
        .filter((item): item is Record<string, unknown> => Boolean(item))
    : [];

  const catalogTaxonomy = Array.isArray(ctx.catalogTaxonomy)
    ? ctx.catalogTaxonomy
        .slice(0, 8)
        .map(summarizeCatalogTaxonomyForReview)
        .filter((item): item is Record<string, unknown> => Boolean(item))
    : [];

  const missing = pickCompactStringList(ctx.missing, 15, 60);

  const medicalRecords = Array.isArray(ctx.medicalRecords)
    ? ctx.medicalRecords
        .slice(0, 3)
        .map(summarizeMedicalRecordForReview)
        .filter((item): item is Record<string, unknown> => Boolean(item))
    : [];

  const checkupRecords = Array.isArray(ctx.checkupRecords)
    ? ctx.checkupRecords
        .slice(0, 2)
        .map(summarizeCheckupRecordForReview)
        .filter((item): item is Record<string, unknown> => Boolean(item))
    : [];

  const summary: Record<string, unknown> = {
    flow,
    ...(typeof ctx.mode === 'string' && ctx.mode.trim()
      ? { mode: ctx.mode.trim() }
      : {}),
    ...(ctx.scenario ? { scenario: ctx.scenario } : {}),
    ...(ctx.lifeStageLabel ? { lifeStageLabel: ctx.lifeStageLabel } : {}),
    ...(ctx.seriesName ? { seriesName: ctx.seriesName } : {}),
    ...(dogSummary ? { dog: dogSummary } : {}),
    ...(orderSummary ? { order: orderSummary } : {}),
    ...(allergyRecords.length > 0 ? { allergyRecords } : {}),
    ...(allergyReports.length > 0 ? { allergyReports } : {}),
    ...(catalogTaxonomy.length > 0 ? { catalogTaxonomy } : {}),
    ...(missing ? { missing } : {}),
    ...(medicalRecords.length > 0 ? { medicalRecords } : {}),
    ...(checkupRecords.length > 0 ? { checkupRecords } : {}),
  };

  // 若仍超过 2,000 字预算，优先裁剪低优先级明细，保证 dog / order.notes / allergyRecords / missing 完整保留为合法 JSON
  if (JSON.stringify(summary).length <= MAX_DOG_SUMMARY_CHARS) {
    return summary;
  }
  const trimOrder: Array<() => void> = [
    () => {
      if (Array.isArray(summary.allergyReports) && summary.allergyReports.length > 1) {
        summary.allergyReports = summary.allergyReports.slice(0, 1);
      }
    },
    () => {
      if (Array.isArray(summary.checkupRecords) && summary.checkupRecords.length > 1) {
        summary.checkupRecords = summary.checkupRecords.slice(0, 1);
      }
    },
    () => {
      if (Array.isArray(summary.medicalRecords) && summary.medicalRecords.length > 2) {
        summary.medicalRecords = summary.medicalRecords.slice(0, 2);
      }
    },
    () => {
      delete summary.allergyReports;
    },
    () => {
      if (Array.isArray(summary.medicalRecords) && summary.medicalRecords.length > 1) {
        summary.medicalRecords = summary.medicalRecords.slice(0, 1);
      }
    },
    () => {
      delete summary.checkupRecords;
    },
    () => {
      delete summary.medicalRecords;
    },
  ];
  for (const step of trimOrder) {
    step();
    if (JSON.stringify(summary).length <= MAX_DOG_SUMMARY_CHARS) {
      return summary;
    }
  }

  const serialized = JSON.stringify(summary);
  return {
    flow,
    truncatedSummary: serialized.slice(0, MAX_DOG_SUMMARY_CHARS),
  };
}

export function normalizeAdvisoryNotes(
  raw: unknown,
): PlanAdvisoryNote[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('审稿响应不是有效 JSON 对象');
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.notes)) {
    throw new Error('审稿响应缺少 notes 数组');
  }
  const notes: PlanAdvisoryNote[] = [];
  for (const item of record.notes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const message =
      typeof entry.message === 'string' ? entry.message.trim().slice(0, 240) : '';
    if (!message) continue;
    const rawSeverity =
      typeof entry.severity === 'string'
        ? entry.severity.trim().toUpperCase()
        : 'INFO';
    const severity: 'WARN' | 'INFO' =
      rawSeverity === 'WARN' || rawSeverity === 'WARNING' ? 'WARN' : 'INFO';
    const targetKey =
      typeof entry.targetKey === 'string' && entry.targetKey.trim()
        ? entry.targetKey.trim().slice(0, 80)
        : undefined;
    notes.push({
      severity,
      ...(targetKey ? { targetKey } : {}),
      message,
    });
    if (notes.length >= MAX_ADVISORY_NOTES) break;
  }
  return notes;
}

function clampTimeoutMs(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_ADVISORY_REVIEW_TIMEOUT_MS;
  }
  return Math.min(Math.max(Math.floor(raw), 100), DEFAULT_ADVISORY_REVIEW_TIMEOUT_MS);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`审稿超时（>${timeoutMs}ms）`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
