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
2. **重点排查 4 类真风险**：
   - 对象/口径错配：如把猫的参考值套给狗、把成年犬限额直接套给幼犬/繁殖期、把膨化商业干粮维持参考值（如干粮蛋白 15–25% DM、脂肪 10–15% DM）错当成高肉熟自制鲜食的硬上限；
   - 结论与原文矛盾：方案设定的方向/限额与所引局部原文明确冲突；
   - 数值与爱犬体况/病史存在明显张力：例如偏瘦犬（BCS ≤ 3/9）实施限脂时需重点关注能量密度与适口性；
   - 缺关键化验时的客观风险提示：例如“本单暂无血脂/肝功化验记录，若后续复查合并高脂血症可进一步下调脂肪”——仅作客观提醒供营养师参考，绝不要责怪主设计者没有先反问营养师，也不要要求打回方案。
3. **诚实标注临床建议值属于正常专业能力**：模型标注 valueSourceGrade="CLINICAL_JUDGMENT" 并将干粮/定性文献合理转译为鲜食区间时，只要临床方向稳健且未违背上述 4 类风险，不需要挑刺。
4. **严禁提及具体药物名称、处方药或用药剂量**。
5. 每条批注简明扼要（不超过 120 字），severity 仅用 "WARN"（明显错配/矛盾/高风险张力）或 "INFO"（客观复核提醒）。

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
    'plan' | 'flow' | 'designContextJson' | 'userMessages' | 'evidenceWindows'
  >,
): Record<string, unknown> {
  const dogAndOrderSummary = summarizeDesignContextForReview(
    input.designContextJson,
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

function summarizeDesignContextForReview(
  designContextJson: string | null | undefined,
  flow: RecipeDesignFlow,
): Record<string, unknown> {
  if (!designContextJson || !designContextJson.trim()) {
    return { flow };
  }
  try {
    const parsed = JSON.parse(designContextJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { flow, rawExcerpt: designContextJson.slice(0, MAX_DOG_SUMMARY_CHARS) };
    }
    const ctx = parsed as Record<string, any>;
    const summary: Record<string, unknown> = {
      flow,
      ...(ctx.scenario ? { scenario: ctx.scenario } : {}),
      ...(ctx.lifeStageLabel ? { lifeStageLabel: ctx.lifeStageLabel } : {}),
      ...(ctx.seriesName ? { seriesName: ctx.seriesName } : {}),
      ...(ctx.dog && typeof ctx.dog === 'object'
        ? {
            dog: {
              name: ctx.dog.name,
              breedName: ctx.dog.breedName ?? ctx.dog.breed,
              ageMonths: ctx.dog.ageMonths,
              actualLifeStage: ctx.dog.actualLifeStage,
              currentWeightKg: ctx.dog.currentWeightKg ?? ctx.dog.weightKg,
              bcsScore: ctx.dog.bcsScore ?? ctx.dog.bcs,
              gender: ctx.dog.gender,
              isNeutered: ctx.dog.isNeutered,
              activityLevel: ctx.dog.activityLevel,
              allergyFoods: ctx.dog.allergyFoods,
              structuredAllergies: ctx.dog.structuredAllergies,
              allergyDetail: ctx.dog.allergyDetail,
              medicalHistory: ctx.dog.medicalHistory,
            },
          }
        : {}),
      ...(ctx.customRecipeOrder && typeof ctx.customRecipeOrder === 'object'
        ? {
            order: {
              targetGoal: ctx.customRecipeOrder.targetGoal,
              needsHealthManagement:
                ctx.customRecipeOrder.needsHealthManagement,
              healthIssues: ctx.customRecipeOrder.healthIssues,
              allergies: ctx.customRecipeOrder.allergies,
              remark: ctx.customRecipeOrder.remark ?? ctx.customRecipeOrder.note,
            },
          }
        : {}),
      ...(Array.isArray(ctx.medicalRecords) && ctx.medicalRecords.length > 0
        ? { medicalRecords: ctx.medicalRecords.slice(0, 3) }
        : {}),
      ...(Array.isArray(ctx.checkupRecords) && ctx.checkupRecords.length > 0
        ? { checkupRecords: ctx.checkupRecords.slice(0, 2) }
        : {}),
    };
    const serialized = JSON.stringify(summary);
    if (serialized.length <= MAX_DOG_SUMMARY_CHARS) {
      return summary;
    }
    return {
      flow,
      truncatedSummary: serialized.slice(0, MAX_DOG_SUMMARY_CHARS),
    };
  } catch {
    return {
      flow,
      rawExcerpt: designContextJson.slice(0, MAX_DOG_SUMMARY_CHARS),
    };
  }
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
