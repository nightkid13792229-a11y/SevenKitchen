import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { CustomRecipeStatus } from '@prisma/client';

import { NUTRITION_FIELD_CATALOG } from '../../domain/ingredient/nutrition-field-catalog';
import type { DesignRecipeAssessmentResult } from '../../domain/recipe-designer/recipe-assessment';
import type {
  DogDesignInsight,
  DogHistoryRecipe,
} from '../../domain/recipe-designer/dog-design-insight';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AgentPromptConfigService } from '../nutrition-governance/agent-prompt-config.service';
import { AgentProviderConfigService } from '../nutrition-governance/agent-provider-config.service';
import {
  resolveDraftClinicalPlanState,
  type AgentNutritionPlan,
  type AgentSelection,
} from './clinical-plan/clinical-plan.types';
import { callDeepSeekJson } from './deepseek-chat';
import {
  buildDefaultDesignRationaleSystemPrompt,
  buildRuntimeDesignRationaleSystemPrompt,
  createDefaultDesignRationaleSettings,
  DEFAULT_DESIGN_RATIONALE_FORBIDDEN_CLAIMS,
  DEFAULT_DESIGN_RATIONALE_INTERNAL_TERMS,
  DESIGN_RATIONALE_MAX_LENGTH_HARD_CAP,
  MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS,
  mergeDesignRationaleForbiddenClaims,
  scanDesignRationaleClaims,
  type DesignRationaleSettings,
} from './design-rationale-config';
import {
  RecipeDesignerService,
  type RecipeDesignerAccessInput,
} from './recipe-designer.service';

/**
 * 定制食谱「设计思路」生成（2026-11-29 初版，2026-12-07 解耦升级）。
 *
 * 与 `recipe-naming.service.ts` 同构：一次性调用、不建会话、不写库。
 * 输入由「定制食谱设计思路配置」抽屉中的资料开关控制，包含爱犬档案与健康记录、
 * 本单问卷、最终配方与实际营养指标、设计过程方案与选材、同单/历史食谱与喂食参考，
 * 输出一段精炼好读、面向顾客的说明。
 *
 * 只服务订单绑定（ORDER）草稿；产品线的展示文案仍走卖点那一套。
 */

/** 后台「Agent 配置」里的用途标识：可单独给设计思路配模型。 */
export const RECIPE_DESIGN_RATIONALE_PURPOSE = 'RECIPE_DESIGN_RATIONALE';

/** 默认字数门槛（可在配置抽屉覆盖）。 */
export const DESIGN_RATIONALE_MIN_LENGTH = 180;
export const DESIGN_RATIONALE_MAX_LENGTH = DESIGN_RATIONALE_MAX_LENGTH_HARD_CAP;

/** 默认单次调用超时与安全上下限。 */
export const DESIGN_RATIONALE_REQUEST_TIMEOUT_MS = 60_000;
const DESIGN_RATIONALE_TIMEOUT_MIN_MS = 5_000;
const DESIGN_RATIONALE_TIMEOUT_MAX_MS = 180_000;

/**
 * 默认功效禁用词清单（向后兼容导出）：
 * 只拦高风险医疗功效宣称，**不拦疾病名与过敏原**（那是顾客自己提供的记录）。
 * 管理员可在后台「定制食谱设计思路配置」抽屉自由增删。
 */
export const DESIGN_RATIONALE_FORBIDDEN_CLAIMS: string[] = [
  ...DEFAULT_DESIGN_RATIONALE_FORBIDDEN_CLAIMS,
];

/**
 * 扫描设计思路里的功效宣称与高风险药物词，返回命中的词（按词表顺序）。
 */
export {
  MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS,
  scanDesignRationaleClaims,
};

/**
 * 扫描设计思路里的内部工作术语（不区分英文大小写），返回命中的词。
 */
export function scanDesignRationaleInternalTerms(
  text: string,
  wordList: readonly string[] = DEFAULT_DESIGN_RATIONALE_INTERNAL_TERMS,
): string[] {
  const source = String(text ?? '');
  const lower = source.toLowerCase();
  return wordList.filter((term) => term && lower.includes(term.toLowerCase()));
}

/**
 * 数上线检查里**配方相关**的阻断：封面图 / 封面标题这类展示项不算。
 */
export function countRecipeBlockers(
  blockers: ReadonlyArray<{ scope?: string | null }> | null | undefined,
): number {
  return (Array.isArray(blockers) ? blockers : []).filter(
    (blocker) => String(blocker?.scope ?? '').toUpperCase() !== 'PRESENTATION',
  ).length;
}

/**
 * `finish` 自动写设计思路的三个条件（保留纯函数与回归测试兼容）：
 *   · 草稿是订单绑定（ORDER）；
 *   · 还没有内容；
 *   · 上线检查里没有配方相关阻断（展示项不算）。
 */
export function shouldAutoWriteDesignRationale(input: {
  designMode?: string | null;
  existing?: string | null;
  blockerCount: number;
}): boolean {
  return (
    String(input.designMode ?? '').toUpperCase() === 'ORDER' &&
    !String(input.existing ?? '').trim() &&
    input.blockerCount === 0
  );
}

function normalizeRationaleText(parsed: Record<string, unknown>): string {
  return String(parsed?.rationale ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

const ACTIVITY_LEVEL_LABELS: Record<string, string> = {
  RESTING: '静养/极低活动量',
  LOW: '低活动量',
  NORMAL: '正常活动量',
  HIGH: '高活动量',
  WORKING: '工作犬/极高活动量',
};

const CURRENT_FOOD_MAIN_LABELS: Record<string, string> = {
  DRY: '干粮（膨化狗粮）',
  WET: '湿粮或罐头',
  HOMEMADE: '自制/商业鲜食',
  RAW: '生骨肉',
  MIXED: '混着喂',
  OTHER: '其他',
};

const STOMACH_CONDITION_LABELS: Record<string, string> = {
  NORMAL: '正常',
  SOFT: '软便',
  CONSTIPATION: '便秘',
  VOMIT: '呕吐',
  TRANSITION_DIARRHEA: '换粮拉稀',
  OTHER: '其他',
};

const CHANGE_REASON_LABELS: Record<string, string> = {
  HEALTHIER: '更健康',
  MEDICAL: '疾病调理',
  PICKY: '挑食',
  OTHER: '其他',
};

const SENSITIVE_STOMACH_CODES = new Set([
  'SOFT',
  'CONSTIPATION',
  'VOMIT',
  'TRANSITION_DIARRHEA',
]);

function mapCodeToLabel(
  value: string | null | undefined,
  labels: Record<string, string>,
): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  return labels[raw.toUpperCase()] ?? raw;
}

function mapCodeListToLabels(
  values: ReadonlyArray<string> | null | undefined,
  labels: Record<string, string>,
): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((v) => mapCodeToLabel(v, labels))
    .filter((v): v is string => Boolean(v));
}

function hasSensitiveStomach(ownerInput: OwnerInputOrder | null): boolean {
  if (!ownerInput) return false;
  if (String(ownerInput.stomachOther ?? '').trim().length > 0) return true;
  const list = Array.isArray(ownerInput.stomachConditions)
    ? ownerInput.stomachConditions
    : [];
  return list.some((item) => {
    const text = String(item ?? '').trim();
    if (!text) return false;
    const upper = text.toUpperCase();
    if (upper === 'NORMAL' || text === '正常') return false;
    return (
      SENSITIVE_STOMACH_CODES.has(upper) ||
      /软便|拉稀|腹泻|呕吐|便秘|敏感/.test(text)
    );
  });
}

function isAlreadyEatingFreshFood(ownerInput: OwnerInputOrder | null): boolean {
  const raw = String(ownerInput?.currentFoodMain ?? '').trim();
  if (!raw) return false;
  return raw.toUpperCase() === 'HOMEMADE' || /鲜食|自制/.test(raw);
}

function resolveTransitionGuidance(
  ownerInput: OwnerInputOrder | null,
): string | null {
  if (!ownerInput) return null;
  const rawMain = String(ownerInput.currentFoodMain ?? '').trim();
  if (!rawMain) return null;
  const sensitive = hasSensitiveStomach(ownerInput);
  if (isAlreadyEatingFreshFood(ownerInput)) {
    return sensitive
      ? '目前已在吃自制/商业鲜食但肠胃偏敏感，可温和提醒前几天与旧餐少量混搭过渡并观察便便状态'
      : '目前已在吃自制/商业鲜食且肠胃正常，不要套用7-10天狗粮换鲜食过渡期；提醒新配方调整了食材结构，前2-3天留意便便与食欲、按下方喂食建议温热分餐即可';
  }
  return '当前主食并非鲜食，从狗粮/现有主食过渡到鲜食时，建议明确提示采用7-10天逐步换粮过渡';
}

interface RationaleFactGuardrails {
  actualLifeStage?: string | null;
  actualLifeStageLabel?: string | null;
  isSingleRecipeOrder?: boolean;
  alreadyEatingFreshNormalStomach?: boolean;
}

function collectRationaleIssues(
  text: string,
  settings: Pick<
    DesignRationaleSettings,
    'minLength' | 'maxLength' | 'forbiddenClaims' | 'forbiddenInternalTerms'
  >,
  guardrails: RationaleFactGuardrails = {},
): string[] {
  const issues: string[] = [];
  if (text.length < settings.minLength) {
    issues.push(
      `内容太短（${text.length} 字），至少需要 ${settings.minLength} 字`,
    );
  }
  if (text.length > settings.maxLength) {
    issues.push(
      `内容太长（${text.length} 字），最多 ${settings.maxLength} 字`,
    );
  }
  const claims = scanDesignRationaleClaims(text, settings.forbiddenClaims);
  if (claims.length > 0) {
    issues.push(`出现了功效承诺禁用词：${claims.join('、')}，请改成中性客观描述`);
  }
  const internalTerms = scanDesignRationaleInternalTerms(
    text,
    settings.forbiddenInternalTerms,
  );
  if (internalTerms.length > 0) {
    issues.push(
      `出现了内部工作术语：${internalTerms.join('、')}，请改成顾客能听懂的表达`,
    );
  }
  const actualStage = String(guardrails.actualLifeStage ?? '').toUpperCase();
  if (
    (actualStage === 'ADULT' || actualStage === 'PUPPY') &&
    /老年犬|老年期|步入老年|高龄犬/.test(text)
  ) {
    const stageLabel =
      guardrails.actualLifeStageLabel ||
      (actualStage === 'PUPPY' ? '幼犬' : '成年犬');
    issues.push(
      `爱犬真实生命阶段为「${stageLabel}」，并非老年犬，请删除“老年犬/老年期”等误称，按实际年龄与活动量表述`,
    );
  }
  if (guardrails.isSingleRecipeOrder && /同单其他|本单其他/.test(text)) {
    issues.push(
      '本单为单份定制订单，没有同单其他食谱，请勿写“与同单其他食谱相比”；如需提及往期食谱，请改写为“与此前定制过的……形成轮换”',
    );
  }
  if (
    guardrails.alreadyEatingFreshNormalStomach &&
    /(?:7\s*[~～\-－至到]\s*10\s*天|换粮过渡|逐步换粮)/.test(text)
  ) {
    issues.push(
      '爱犬目前已在吃自制/商业鲜食且肠胃正常，无需套用“7-10天换粮过渡”，请改为温和提醒新配方前2-3天观察便便与食欲即可',
    );
  }
  return issues;
}

/**
 * 兼容读取老会话里的 `skippedCategories`。
 */
function readLegacySkippedCategories(
  selection: AgentSelection,
): Array<{ category: string; reason: string }> {
  const raw = (selection as unknown as { skippedCategories?: unknown })
    .skippedCategories;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const record = (entry ?? {}) as Record<string, unknown>;
      return {
        category:
          typeof record.category === 'string' ? record.category.trim() : '',
        reason: typeof record.reason === 'string' ? record.reason.trim() : '',
      };
    })
    .filter((entry) => entry.category || entry.reason);
}

/**
 * 模型输入的硬上限：截断顾客自由文本与超长列表，防止挤爆上下文或注入。
 */
const DESIGN_RATIONALE_PAYLOAD_LIMITS = {
  additionalNotes: 1000,
  allergyText: 500,
  otherText: 300,
  medicalHistory: 2000,
  medicalRecordText: 500,
  checkupFindings: 2000,
  editInstruction: 500,
  listItem: 100,
  listItems: 20,
} as const;

function truncatePayloadText(value: unknown, maxLength: number): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function truncatePayloadList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, DESIGN_RATIONALE_PAYLOAD_LIMITS.listItems)
    .map((item) => (item === null || item === undefined ? '' : String(item)))
    .map((item) =>
      item.length > DESIGN_RATIONALE_PAYLOAD_LIMITS.listItem
        ? item.slice(0, DESIGN_RATIONALE_PAYLOAD_LIMITS.listItem)
        : item,
    );
}

function roundNumber(value: number | null | undefined, decimals = 1): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function resolveNutrientMeta(key: string | null | undefined): {
  label: string | null;
  unit: string | null;
} {
  const normalized = String(key ?? '').trim();
  if (!normalized) return { label: null, unit: null };
  const found = NUTRITION_FIELD_CATALOG.find(
    (field) => field.fieldKey === normalized || field.fieldPath === normalized,
  );
  return found
    ? { label: found.label, unit: found.unit }
    : { label: null, unit: null };
}

function normalizeNameForMatch(name: string): string {
  return String(name ?? '')
    .replace(/（.*?）|\(.*?\)/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

function isSelectionItemInFinalRecipe(
  selectionName: string,
  finalFoodNames: string[],
): boolean {
  if (finalFoodNames.length === 0) return true;
  const target = normalizeNameForMatch(selectionName);
  if (!target) return false;
  return finalFoodNames.some((foodName) => {
    const normalized = normalizeNameForMatch(foodName);
    if (!normalized) return false;
    return normalized.includes(target) || target.includes(normalized);
  });
}

function summarizeHistoryRecipes(
  recipes: ReadonlyArray<DogHistoryRecipe> | null | undefined,
  maxCount: number,
): Array<{ name: string; ingredients: string[] }> {
  if (!Array.isArray(recipes)) return [];
  return recipes
    .filter((recipe) => String(recipe?.name ?? '').trim().length > 0)
    .slice(0, maxCount)
    .map((recipe) => ({
      name: String(recipe.name).trim(),
      ingredients: (Array.isArray(recipe.ingredients) ? recipe.ingredients : [])
        .map((ing: { name?: string | null }) => String(ing?.name ?? '').trim())
        .filter(Boolean)
        .slice(0, 12),
    }));
}

function buildMacroSnapshot(
  assessment: DesignRecipeAssessmentResult | null,
): Record<string, number | null> | null {
  if (!assessment?.macroMetrics) return null;
  const macros = assessment.macroMetrics;
  const caTotal = assessment.nutrients?.calcium?.total ?? null;
  const pTotal = assessment.nutrients?.phosphorus?.total ?? null;
  const caToPRatio =
    typeof caTotal === 'number' &&
    typeof pTotal === 'number' &&
    Number.isFinite(caTotal) &&
    Number.isFinite(pTotal) &&
    pTotal > 0
      ? roundNumber(caTotal / pTotal, 2)
      : null;

  const snapshot = {
    crudeProteinDmPercent: roundNumber(macros.crudeProtein?.dryMatterPercent),
    crudeFatDmPercent: roundNumber(macros.crudeFat?.dryMatterPercent),
    carbohydrateDmPercent: roundNumber(macros.carbohydrate?.dryMatterPercent),
    fiberDmPercent: roundNumber(macros.fiber?.dryMatterPercent),
    moisturePercent: roundNumber(macros.moisture?.total),
    caToPRatio,
  };

  const hasAny = Object.values(snapshot).some((v) => v !== null);
  return hasAny ? snapshot : null;
}

export interface GenerateDesignRationaleOptions {
  /** 营养师点击「AI 重写」时选填的临时修改意见 */
  instruction?: string | null;
}

interface DesignRationaleUserPayloadInput {
  draft: any;
  insight: DogDesignInsight;
  ownerInput: OwnerInputOrder | null;
  plan: AgentNutritionPlan | null;
  selection: AgentSelection | null;
  assessment: DesignRecipeAssessmentResult | null;
  settings: DesignRationaleSettings;
  editInstruction?: string | null;
}

/** 设计洞察与订单表共有的问卷字段；两处都可直接喂给 payload。 */
interface OwnerInputOrder {
  targetGoal: string;
  needsHealthManagement: boolean;
  allergies: string[];
  allergyText?: string | null;
  allergyStatus?: string | null;
  medicalConditions: string[];
  stomachConditions?: string[];
  stomachOther?: string | null;
  preferredIngredients: string[];
  dislikedIngredients: string[];
  additionalNotes?: string | null;
  currentFoodMain?: string | null;
  currentFoodOther?: string | null;
  changeReasons?: string[];
  changeReasonOther?: string | null;
  recipeQuantity?: number | null;
}

@Injectable()
export class RecipeDesignRationaleService {
  private readonly logger = new Logger(RecipeDesignRationaleService.name);
  /**
   * 正在生成的草稿。按 draftId 记账，同一草稿同时只允许一次模型调用，
   * 生成结束（含失败）即释放。
   */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly designer: RecipeDesignerService,
    private readonly providerConfig: AgentProviderConfigService,
    @Optional()
    private readonly promptConfig?: AgentPromptConfigService,
  ) {}

  async generateForDraft(
    draftId: string,
    access: RecipeDesignerAccessInput,
    options?: GenerateDesignRationaleOptions,
  ): Promise<{ designRationale: string; provider: string }> {
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    const designMode = String(draft.series?.designMode ?? '').toUpperCase();
    if (designMode !== 'ORDER') {
      throw new BadRequestException('只有订单定制的食谱才有设计思路');
    }

    const dogId = String(draft.customerDogId ?? '').trim();
    if (!dogId) {
      throw new BadRequestException('这张订单没有绑定爱犬，无法生成设计思路');
    }

    if (this.inFlight.has(draftId)) {
      throw new BadRequestException('设计思路正在生成，请稍候');
    }
    this.inFlight.add(draftId);

    try {
      const defaultPrompt = buildDesignRationaleSystemPrompt();
      const { systemPrompt: configuredPrompt, settings } =
        await this.resolvePromptAndSettings(defaultPrompt);

      const cleanInstruction = truncatePayloadText(
        String(options?.instruction ?? '').trim() || null,
        DESIGN_RATIONALE_PAYLOAD_LIMITS.editInstruction,
      );

      // 与设计器面板、Agent 看到的同一份洞察，不另写查询。
      const insight = await this.designer.getDogDesignInsight(
        dogId,
        access,
        undefined,
        draftId,
      );
      const { plan, selection } = settings.dataSources.planAndSelection
        ? await this.loadConfirmedDesign(draftId)
        : { plan: null, selection: null };
      const ownerInput = settings.dataSources.ownerQuestionnaire
        ? await this.loadOwnerInput(
            draft,
            dogId,
            insight.customRecipeOrder ?? null,
          )
        : null;
      const { assessment } =
        await this.designer.evaluateDraftLaunchReadiness(draft);
      const userPayload = this.buildUserPayload({
        draft,
        insight: insight as DogDesignInsight,
        ownerInput,
        plan,
        selection,
        assessment,
        settings,
        editInstruction: cleanInstruction,
      });

      const config = await this.providerConfig.getEnabledDeepSeekRuntimeConfig({
        purpose: RECIPE_DESIGN_RATIONALE_PURPOSE,
        fallbackToAnyPurpose: true,
      });
      const rawTimeout = Number(config.requestTimeoutMs);
      const requestTimeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0
        ? Math.min(
            Math.max(rawTimeout, DESIGN_RATIONALE_TIMEOUT_MIN_MS),
            DESIGN_RATIONALE_TIMEOUT_MAX_MS,
          )
        : DESIGN_RATIONALE_REQUEST_TIMEOUT_MS;

      const runtimeSystemPrompt = buildRuntimeDesignRationaleSystemPrompt(
        configuredPrompt,
        { hasEditInstruction: Boolean(cleanInstruction) },
      );

      const startedAt = Date.now();
      const factGuardrails = this.buildFactGuardrails({
        draft,
        insight: insight as DogDesignInsight,
        ownerInput,
        settings,
      });

      const maxAttempts = 1 + Math.max(0, settings.maxRetries);
      let issues: string[] = [];
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const parsed = await callDeepSeekJson({
          baseUrl: config.baseUrl,
          model: config.model,
          apiKey: config.apiKey,
          requestTimeoutMs,
          systemPrompt: runtimeSystemPrompt,
          temperature: settings.temperature,
          extraBody: settings.enableThinking
            ? undefined
            : { thinking: { type: 'disabled' } },
          maxTokens: settings.enableThinking ? 4096 : 1600,
          userPayload:
            attempt === 0
              ? userPayload
              : {
                  ...userPayload,
                  revision: { reasons: issues },
                },
        });

        const designRationale = normalizeRationaleText(parsed);
        issues = collectRationaleIssues(
          designRationale,
          settings,
          factGuardrails,
        );
        if (issues.length === 0) {
          this.logger.log(
            `[DesignRationale] 生成完成 draftId=${draftId} provider=${config.provider} model=${config.model} 耗时=${Date.now() - startedAt}ms 字数=${designRationale.length} 重试=${attempt}`,
          );
          return { designRationale, provider: config.provider };
        }
        this.logger.warn(
          `[DesignRationale] 第 ${attempt + 1} 次校验未通过 draftId=${draftId}：${issues.join('；')}`,
        );
      }

      throw new BadRequestException(`设计思路生成失败：${issues.join('；')}`);
    } finally {
      this.inFlight.delete(draftId);
    }
  }

  private async resolvePromptAndSettings(
    defaultPrompt: string,
  ): Promise<{ systemPrompt: string; settings: DesignRationaleSettings }> {
    const defaultSettings = createDefaultDesignRationaleSettings();
    if (!this.promptConfig) {
      return { systemPrompt: defaultPrompt, settings: defaultSettings };
    }
    if (typeof this.promptConfig.getEffectiveDesignRationaleConfig === 'function') {
      const effective =
        await this.promptConfig.getEffectiveDesignRationaleConfig(defaultPrompt);
      return {
        systemPrompt: effective.systemPrompt,
        settings: {
          ...effective.settings,
          forbiddenClaims: mergeDesignRationaleForbiddenClaims(
            effective.settings.forbiddenClaims,
          ),
        },
      };
    }
    const systemPrompt = await this.promptConfig.getEffectivePrompt(
      RECIPE_DESIGN_RATIONALE_PURPOSE,
      defaultPrompt,
    );
    return { systemPrompt, settings: defaultSettings };
  }

  /**
   * 优先读取草稿独立的 clinicalPlanJson（三态：ACTIVE 生效 / CLEARED 返回空 / UNSET 回退旧 AI 会话）；
   * 允许仅提供 plan 而无 selection（外部 Agent / 人工独立设定场景）。
   */
  private async loadConfirmedDesign(draftId: string): Promise<{
    plan: AgentNutritionPlan | null;
    selection: AgentSelection | null;
  }> {
    if (typeof this.prisma.designRecipe?.findUnique === 'function') {
      const draftRow = await this.prisma.designRecipe.findUnique({
        where: { id: draftId },
        select: {
          clinicalPlanJson: true,
          clinicalPlanClearedAt: true,
        },
      });
      if (draftRow) {
        const state = resolveDraftClinicalPlanState(draftRow);
        if (state === 'ACTIVE') {
          let latestSelection: AgentSelection | null = null;
          if (typeof this.prisma.recipeDesignAgentSession?.findMany === 'function') {
            const sessions = await this.prisma.recipeDesignAgentSession.findMany({
              where: { designRecipeId: draftId },
              orderBy: { startedAt: 'desc' },
              take: 3,
              select: { selection: true },
            });
            const hit = sessions.find((s) => s.selection !== null);
            latestSelection =
              (hit?.selection as unknown as AgentSelection | null) ?? null;
          }
          return {
            plan: draftRow.clinicalPlanJson as unknown as AgentNutritionPlan,
            selection: latestSelection,
          };
        }
        if (state === 'CLEARED') {
          return { plan: null, selection: null };
        }
      }
    }

    const sessions = await this.prisma.recipeDesignAgentSession.findMany({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
      take: 5,
      select: { plan: true, selection: true },
    });

    for (const session of sessions) {
      if (session.plan !== null && session.selection !== null) {
        return {
          plan: session.plan as unknown as AgentNutritionPlan,
          selection: session.selection as unknown as AgentSelection,
        };
      }
    }
    return { plan: null, selection: null };
  }

  /**
   * 顾客在本单填写的问卷（按内部 uuid `series.orderId` 精确定位，查不到时回退洞察）。
   */
  private async loadOwnerInput(
    draft: any,
    dogId: string,
    fallback: OwnerInputOrder | null,
  ): Promise<OwnerInputOrder | null> {
    const seriesOrderUuid = String(draft.series?.orderId ?? '').trim();
    if (!seriesOrderUuid) {
      return fallback;
    }

    const order = await this.prisma.customRecipeOrder.findFirst({
      where: {
        id: seriesOrderUuid,
        dogId,
        status: { not: CustomRecipeStatus.CANCELLED },
      },
      select: {
        orderId: true,
        status: true,
        targetGoal: true,
        needsHealthManagement: true,
        additionalNotes: true,
        allergies: true,
        allergyText: true,
        medicalConditions: true,
        preferredIngredients: true,
        dislikedIngredients: true,
        currentFoodMain: true,
        currentFoodOther: true,
        changeReasons: true,
        changeReasonOther: true,
        stomachConditions: true,
        stomachOther: true,
        allergyStatus: true,
        recipeQuantity: true,
      },
    });

    return order ?? fallback;
  }

  private resolveOrderRecipeQuantity(
    draft: any,
    insight: DogDesignInsight,
    ownerInput: OwnerInputOrder | null,
    sameOrderCount: number,
  ): number {
    const candidates = [
      ownerInput?.recipeQuantity,
      insight.customRecipeOrder?.recipeQuantity,
      draft?.series?.orderQuantity,
    ];
    for (const candidate of candidates) {
      const num = Number(candidate);
      if (Number.isFinite(num) && num >= 1) {
        return Math.round(num);
      }
    }
    return sameOrderCount + 1;
  }

  private buildFactGuardrails(input: {
    draft: any;
    insight: DogDesignInsight;
    ownerInput: OwnerInputOrder | null;
    settings: DesignRationaleSettings;
  }): RationaleFactGuardrails {
    const { draft, insight, ownerInput, settings } = input;
    const sameOrderCount = summarizeHistoryRecipes(
      insight.sameOrderRecipes,
      5,
    ).length;
    const orderRecipeQuantity = this.resolveOrderRecipeQuantity(
      draft,
      insight,
      ownerInput,
      sameOrderCount,
    );
    return {
      actualLifeStage: settings.dataSources.dogAndHealth
        ? (insight.dog.actualLifeStage ?? null)
        : null,
      actualLifeStageLabel: settings.dataSources.dogAndHealth
        ? (insight.dog.actualLifeStageLabel ?? null)
        : null,
      isSingleRecipeOrder:
        settings.dataSources.otherRecipes &&
        sameOrderCount === 0 &&
        orderRecipeQuantity <= 1,
      alreadyEatingFreshNormalStomach:
        settings.dataSources.ownerQuestionnaire &&
        isAlreadyEatingFreshFood(ownerInput) &&
        !hasSensitiveStomach(ownerInput),
    };
  }

  /**
   * 按配置抽屉中的「参考资料开关」组装结构化白名单事实：
   * 不整包透传洞察，不带任何附件签名 URL。
   */
  private buildUserPayload(
    input: DesignRationaleUserPayloadInput,
  ): Record<string, unknown> {
    const {
      draft,
      insight,
      ownerInput,
      plan,
      selection,
      assessment,
      settings,
      editInstruction,
    } = input;
    const sources = settings.dataSources;
    const dog = insight.dog;
    const items: any[] = Array.isArray(draft.items) ? draft.items : [];

    const foodItems = items
      .filter((item) => item.ingredient?.type !== 'SUPPLEMENT')
      .map((item) => ({
        name:
          item.ingredient?.name ||
          item.nutritionFood?.displayNameZh ||
          item.nutritionFood?.name ||
          null,
        category: item.ingredient?.category ?? null,
        preparationMethod: item.preparationMethod ?? null,
        ratioPercent: item.ratioPercent ?? null,
        weightG: item.weightG,
      }));
    const finalFoodNames = foodItems
      .map((item) => String(item.name ?? '').trim())
      .filter(Boolean);

    const payload: Record<string, unknown> = {
      task: 'write_design_rationale',
    };

    if (sources.dogAndHealth) {
      const actualLifeStageLabel =
        dog.actualLifeStageLabel ??
        (dog.lifeStageLabel && !dog.lifeStageLabel.includes('/')
          ? dog.lifeStageLabel
          : null);
      payload.dog = {
        name: dog.name,
        breedName: dog.breedName,
        ageMonths: dog.ageMonths,
        weightKg: dog.currentWeightKg,
        bcsScore: dog.bcsScore,
        actualLifeStage: dog.actualLifeStage ?? null,
        actualLifeStageLabel,
        nutritionStandardStageLabel: dog.lifeStageLabel,
        isNeutered: dog.isNeutered,
        activityLevel: dog.activityLevel,
        activityLevelLabel: mapCodeToLabel(
          dog.activityLevel,
          ACTIVITY_LEVEL_LABELS,
        ),
      };
      payload.health = {
        structuredAllergies: truncatePayloadList(dog.structuredAllergies),
        allergyDetail: (Array.isArray(dog.allergyDetail)
          ? dog.allergyDetail
          : []
        )
          .slice(0, DESIGN_RATIONALE_PAYLOAD_LIMITS.listItems)
          .map((detail) => ({
            allergen: truncatePayloadText(
              detail.allergen,
              DESIGN_RATIONALE_PAYLOAD_LIMITS.listItem,
            ),
            certainty: detail.certainty,
            source: detail.source,
          })),
        medicalHistory: truncatePayloadText(
          dog.medicalHistory,
          DESIGN_RATIONALE_PAYLOAD_LIMITS.medicalHistory,
        ),
        latestMedicalRecord: insight.latestMedicalRecord
          ? {
              visitDate: insight.latestMedicalRecord.visitDate,
              diagnosis: truncatePayloadText(
                insight.latestMedicalRecord.diagnosis,
                DESIGN_RATIONALE_PAYLOAD_LIMITS.medicalRecordText,
              ),
              status: insight.latestMedicalRecord.status,
              chiefComplaint: truncatePayloadText(
                insight.latestMedicalRecord.chiefComplaint,
                DESIGN_RATIONALE_PAYLOAD_LIMITS.medicalRecordText,
              ),
              ...(insight.latestMedicalRecord.abnormalLabSummary
                ? {
                    abnormalLabSummary: truncatePayloadText(
                      insight.latestMedicalRecord.abnormalLabSummary,
                      DESIGN_RATIONALE_PAYLOAD_LIMITS.medicalRecordText,
                    ),
                  }
                : {}),
              ...(insight.latestMedicalRecord.notes
                ? {
                    notes: truncatePayloadText(
                      insight.latestMedicalRecord.notes,
                      DESIGN_RATIONALE_PAYLOAD_LIMITS.medicalRecordText,
                    ),
                  }
                : {}),
            }
          : null,
        latestCheckupRecord: insight.latestCheckupRecord
          ? {
              checkupDate: insight.latestCheckupRecord.checkupDate,
              checkupType: insight.latestCheckupRecord.checkupType,
              findings: truncatePayloadText(
                insight.latestCheckupRecord.findings,
                DESIGN_RATIONALE_PAYLOAD_LIMITS.checkupFindings,
              ),
              ...(insight.latestCheckupRecord.recommendations
                ? {
                    recommendations: truncatePayloadText(
                      insight.latestCheckupRecord.recommendations,
                      DESIGN_RATIONALE_PAYLOAD_LIMITS.checkupFindings,
                    ),
                  }
                : {}),
              ...(insight.latestCheckupRecord.abnormalLabSummary
                ? {
                    abnormalLabSummary: truncatePayloadText(
                      insight.latestCheckupRecord.abnormalLabSummary,
                      DESIGN_RATIONALE_PAYLOAD_LIMITS.medicalRecordText,
                    ),
                  }
                : {}),
              ...(insight.latestCheckupRecord.notes
                ? {
                    notes: truncatePayloadText(
                      insight.latestCheckupRecord.notes,
                      DESIGN_RATIONALE_PAYLOAD_LIMITS.medicalRecordText,
                    ),
                  }
                : {}),
            }
          : null,
      };
    }

    if (sources.ownerQuestionnaire) {
      payload.ownerInput = ownerInput
        ? {
            targetGoal: ownerInput.targetGoal,
            needsHealthManagement: ownerInput.needsHealthManagement,
            allergyStatus: ownerInput.allergyStatus ?? null,
            allergies: truncatePayloadList(ownerInput.allergies),
            allergyText: truncatePayloadText(
              ownerInput.allergyText,
              DESIGN_RATIONALE_PAYLOAD_LIMITS.allergyText,
            ),
            medicalConditions: truncatePayloadList(
              ownerInput.medicalConditions,
            ),
            stomachConditions: truncatePayloadList(
              ownerInput.stomachConditions,
            ),
            stomachConditionLabels: mapCodeListToLabels(
              truncatePayloadList(ownerInput.stomachConditions),
              STOMACH_CONDITION_LABELS,
            ),
            stomachOther: truncatePayloadText(
              ownerInput.stomachOther,
              DESIGN_RATIONALE_PAYLOAD_LIMITS.otherText,
            ),
            preferredIngredients: truncatePayloadList(
              ownerInput.preferredIngredients,
            ),
            dislikedIngredients: truncatePayloadList(
              ownerInput.dislikedIngredients,
            ),
            additionalNotes: truncatePayloadText(
              ownerInput.additionalNotes,
              DESIGN_RATIONALE_PAYLOAD_LIMITS.additionalNotes,
            ),
            currentFoodMain: ownerInput.currentFoodMain ?? null,
            currentFoodMainLabel: mapCodeToLabel(
              ownerInput.currentFoodMain,
              CURRENT_FOOD_MAIN_LABELS,
            ),
            currentFoodOther: truncatePayloadText(
              ownerInput.currentFoodOther,
              DESIGN_RATIONALE_PAYLOAD_LIMITS.otherText,
            ),
            changeReasons: truncatePayloadList(ownerInput.changeReasons),
            changeReasonLabels: mapCodeListToLabels(
              truncatePayloadList(ownerInput.changeReasons),
              CHANGE_REASON_LABELS,
            ),
            changeReasonOther: truncatePayloadText(
              ownerInput.changeReasonOther,
              DESIGN_RATIONALE_PAYLOAD_LIMITS.otherText,
            ),
            transitionGuidance: resolveTransitionGuidance(ownerInput),
          }
        : null;
    }

    if (sources.planAndSelection) {
      const selectionItems =
        selection && Array.isArray(selection.items) ? selection.items : [];
      payload.plan = plan
        ? {
            summary: plan.summary,
            rationale: plan.rationale ?? null,
            constraints: (plan.constraints ?? []).map((constraint) => ({
              label: constraint.label,
              min: constraint.min,
              max: constraint.max,
              unit: constraint.unit,
              basis: constraint.basis,
              source: constraint.source,
            })),
            nonNutrient: (plan.nonNutrient ?? []).map((constraint) => ({
              label: constraint.label,
              value: constraint.value,
              unit: constraint.unit ?? null,
              note: constraint.note ?? null,
            })),
          }
        : null;
      payload.selection = selection
        ? {
            summary: selection.summary,
            // 仅保留仍在最终配方里的选材理由，防止手动删掉的旧食材串味
            items: selectionItems
              .filter((item) =>
                isSelectionItemInFinalRecipe(item.name, finalFoodNames),
              )
              .map((item) => ({
                name: item.name,
                reason: item.reason,
                foodCategory: item.foodCategory ?? null,
              })),
            skippedCategories: readLegacySkippedCategories(selection),
          }
        : null;
    }

    if (sources.recipeAndNutrition) {
      const energyDensityKcalPerKg =
        assessment?.energyDensityKcalPerKg ??
        draft.energyDensityKcalPerKg ??
        null;
      const entries = Array.isArray(assessment?.entries)
        ? assessment.entries
        : [];
      const deficientNutrients = entries
        .filter((entry) => entry.status === 'DEFICIENT')
        .map((entry) => entry.label)
        .filter(Boolean)
        .slice(0, 10);
      const excessNutrients = entries
        .filter((entry) => entry.status === 'EXCESS')
        .map((entry) => entry.label)
        .filter(Boolean)
        .slice(0, 10);

      const supplementTargets = items
        .filter(
          (item) =>
            item.nutrientTargetKey || item.ingredient?.type === 'SUPPLEMENT',
        )
        .map((item) => {
          const meta = resolveNutrientMeta(item.nutrientTargetKey);
          return {
            nutrient: item.nutrientTargetKey ?? null,
            nutrientLabel: meta.label,
            unit: meta.unit,
            value: item.nutrientTargetValue ?? null,
            ingredientName:
              item.ingredient?.name ||
              item.nutritionFood?.displayNameZh ||
              null,
          };
        });

      payload.recipe = {
        name: draft.name ?? null,
        nutritionStandard: draft.nutritionStandard ?? null,
        energyDensityKcalPerKg: roundNumber(energyDensityKcalPerKg, 0),
        macros: buildMacroSnapshot(assessment),
        foodItems,
        supplementTargets,
        assessment: assessment
          ? {
              overallStatus: assessment.overallStatus,
              deficientCount: assessment.summary.deficient,
              excessCount: assessment.summary.excess,
              missingDataCount: assessment.summary.missingData,
              deficientNutrients,
              excessNutrients,
            }
          : null,
      };
    }

    if (sources.otherRecipes) {
      const sameOrderRecipes = summarizeHistoryRecipes(
        insight.sameOrderRecipes,
        5,
      );
      const recentHistoryRecipes = summarizeHistoryRecipes(
        insight.historyRecipes,
        3,
      );
      const orderRecipeQuantity = this.resolveOrderRecipeQuantity(
        draft,
        insight,
        ownerInput,
        sameOrderRecipes.length,
      );
      payload.otherRecipes = {
        orderRecipeQuantity,
        isSingleRecipeOrder:
          sameOrderRecipes.length === 0 && orderRecipeQuantity <= 1,
        sameOrderRecipes,
        recentHistoryRecipes,
      };
    }

    if (sources.feedingReference) {
      const energyDensity =
        assessment?.energyDensityKcalPerKg ??
        draft.energyDensityKcalPerKg ??
        null;
      const targetFoodKcal = dog.targetFoodKcal ?? null;
      const mealsPerDay = dog.mealsPerDay ?? null;
      const estimatedDailyGrams =
        typeof targetFoodKcal === 'number' &&
        targetFoodKcal > 0 &&
        typeof energyDensity === 'number' &&
        energyDensity > 0
          ? Math.round((targetFoodKcal / energyDensity) * 1000)
          : null;
      const estimatedPerMealGrams =
        estimatedDailyGrams !== null &&
        typeof mealsPerDay === 'number' &&
        mealsPerDay > 0
          ? Math.round(estimatedDailyGrams / mealsPerDay)
          : null;

      payload.feedingReference = {
        mealsPerDay,
        targetFoodKcal,
        estimatedDailyGrams,
        estimatedPerMealGrams,
      };
    }

    if (editInstruction) {
      payload.editInstruction = editInstruction;
      const current = String(draft.designRationale ?? '').trim();
      if (current) {
        payload.currentRationale = truncatePayloadText(current, 2000);
      }
    }

    return payload;
  }
}

/** 返回新版「设计思路」默认写作规范提示词（不含运行时自动拼接的技术护栏）。 */
export function buildDesignRationaleSystemPrompt(): string {
  return buildDefaultDesignRationaleSystemPrompt();
}
