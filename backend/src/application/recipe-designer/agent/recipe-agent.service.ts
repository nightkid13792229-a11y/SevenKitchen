/**
 * 新 Agent 运行时（2026-10-31 重建，替代原来的 1,135 行循环 + 适配器）。
 *
 * 与旧版的四处关键差异：
 * 1. 工具预算 200 → 60；单次运行 6 分钟不变。
 * 2. 历史只回灌「人说的话 + AI 的结论」，工具结果不回灌 ——
 *    草稿本身就是工具结果的沉淀，模型下次读草稿即可。
 * 3. 目的（会话第一条用户消息）固定放在上下文最前面，永远不会被截断丢掉。
 * 4. 不再有审批、快照、交付确认卡；三个不可逆动作由人来点。
 */
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleInit,
} from '@nestjs/common';

import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infrastructure/prisma.service';
import { KnowledgeGatewayService } from '../../knowledge-v3/knowledge-gateway.service';
import { AgentProviderConfigService } from '../../nutrition-governance/agent-provider-config.service';
import {
  recipeDesignPurposesForFlow,
  type RecipeDesignFlow,
} from '../recipe-design-agent-purpose';
import {
  callDeepSeekTools,
  type DeepSeekToolCall,
  type DeepSeekToolsMessage,
  type DeepSeekToolsResult,
} from '../deepseek-tools-chat';
import { RecipeDesignerService } from '../recipe-designer.service';
import {
  RecipeDesignRationaleService,
  countRecipeBlockers,
  shouldAutoWriteDesignRationale,
} from '../recipe-design-rationale.service';
import { RecipeProductionStepsService } from '../recipe-production-steps.service';
import {
  getRecommendedTemplateStage,
  getSeriesLifeStageLabel,
  getTemplateStagePriorityList,
  isSameLifeStageFamily,
} from '../../../domain/recipe-designer/series-stage-template';
import {
  mapScenarioToSeriesLifeStage,
} from '../../../domain/recipe/recipe-series';
import { buildSystemPrompt, flowSystemLine } from './prompt';
import {
  extractRationalePendingQuestions,
  formatAskMessage,
  hasAnsweredAskInSession,
  hasUnansweredAskAfterLastUser,
  type AgentAskPayload,
} from './ask-questions';
import { proposalReplyText } from './proposal-reply';
import { redactDrugDoses } from './dose-redaction';
import { RecipeDraftPort } from './draft-port';
import { RecipeCatalogPort } from './catalog-port';
import { executeTool } from './tools';
import {
  MAX_PLAN_MACRO_PREVIEWS,
  PHASE_TOOL_BUDGET,
  forceProposeToolFor,
  phaseSystemLine,
  shouldForceEditAfterPreview,
  shouldLimitPlanMacroPreview,
  shouldRejectEmptyDraftPreview,
  toolsForForcedCall,
  toolsForPhase,
  type AgentDesignStage,
  type AgentPhase,
} from './phase-policy';
import {
  countFindHits,
  findFoodQueryKey,
  findQueryKey,
  nextZeroHitStreak,
} from './research-guard';
import {
  buildEvidenceDigest,
  buildPlanSynthesisMessages,
} from './plan-synthesis';
import {
  buildFoodCandidateDigest,
  buildSelectionSynthesisMessages,
} from './selection-synthesis';
import {
  PROPOSE_PLAN_TOOL,
  PROPOSE_SELECTION_TOOL,
  type AgentNutritionPlan,
  type AgentPlanConstraint,
  type AgentSelection,
} from './propose-plan';
import type { CatalogStarterProposal } from './catalog-starter';
import {
  cleanPlanSnapshot,
  hasFormalPlanContent,
  resolveCatalogInitialSessionState,
  type CatalogRoutingDecision,
  type CatalogSeriesSiblingStage,
} from './catalog-routing';
import type { SeriesShelfContext } from './catalog-port';
import {
  buildInheritedPlan,
  keepInheritedMarker,
  toInheritablePlanView,
  type ConfirmedPlanSource,
  type InheritablePlanView,
} from './inherit-plan';
import type { AgentSupplementProposal } from './propose-supplement';
import { matchSelectionToLibrary } from './selection-match';
import { assessmentGapSignature } from './assessment-progress';
import {
  MAX_REPEATED_PREVIEWS,
  NoProgressGuard,
  macroPreviewFingerprint,
  previewFingerprint,
} from './no-progress-guard';
import {
  attachPendingRevisionAudit,
  auditPlanCitations,
  clearPendingRevisionAudit,
  collectAcademicUrlStatusMap,
  collectKnowledgeCitationIds,
  collectVerifiedAcademicUrls,
  promotePendingRevisionAudit,
  type CitationAudit,
} from './citation-audit';
import {
  assertNoFabricatedNutritionistDirective,
  assertNoFailedAcademicUrls,
  auditPlanGrounding,
  collectSessionKnowledgeCitationIds,
  type SessionGroundingMessage,
} from './plan-grounding-guard';
import { PlanAdvisoryReviewerService } from './plan-advisory-reviewer.service';
import { RecipeTaxonomyService } from '../../recipe-taxonomy/recipe-taxonomy.service';
import { AcademicWebSearchService } from './academic-web-search.service';
import { loadSkillsForPhase } from './skill-loader';
import {
  buildSessionStateMessages,
  orderPlanRevisionUpdate,
  pendingPlanRevisionUpdate,
  planRevisionUpdate,
  selectionSubmissionUpdate,
} from './session-state';
import { buildDogContextSnapshot } from './design-context';
import {
  AgentToolError,
  fail,
  type RecipeAgentActor,
  type ToolOutcome,
} from './agent-types';
import {
  buildKnowledgeImageMessage,
  hasImageContent,
  splitReadImages,
  stripImageContent,
  type KnowledgePageImage,
} from './knowledge-tool-bridge';
import {
  buildDesignContextImageMessage,
  splitDesignContextImages,
  type DesignContextImage,
} from './design-context-images';
import { findToolMessageOrderViolation } from './message-order';

/**
 * 一次运行最多调多少次工具。
 * 旧版 200 次；最小图书馆版收紧到 80。加入知识库检索后，完整"设计一天食谱"
 * 会超过 80（实测 80 次仍停在 find_food/edit_recipe 循环），因此支持环境变量覆盖：
 * `AGENT_MAX_TOOL_CALLS`（默认 80）、`AGENT_MAX_RUN_MS`（默认 6 分钟）。
 */
function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
const MAX_TOOL_CALLS = positiveInt(process.env.AGENT_MAX_TOOL_CALLS, 320);
const MAX_TOOL_CALLS_ORDER = positiveInt(
  process.env.AGENT_ORDER_MAX_TOOL_CALLS,
  120,
);
/** 方案/选材阶段先收口，避免在检索里把预算烧光。 */
/** 方案/选材阶段单次读页的 token 预算上限（默认 20k 太大）。 */
const EARLY_PHASE_READ_BUDGET = 12000;
/**
 * 同样的缺口连着出现几次且没有任何实质推进时停止。
 * 2026-12-09：由 6 收紧到 3，与错误文案「连续3次评估无实质进展」对齐，避免空转烧钱。
 */
const MAX_NO_PROGRESS_ASSESSMENTS = 3;
/** 单次运行最多允许从 SUPPLEMENT 退回 FOOD 阶段几次，防 Ca:P 问题反复推倒主食材空转。 */
const MAX_REOPEN_FOOD_STAGE = 2;
/** 连续改配方多少次没有评估，就强制先评估一次。 */
const MAX_EDITS_BETWEEN_ASSESS = 20;
/** 一次运行最长多久。 */
const MAX_RUN_MS = positiveInt(process.env.AGENT_MAX_RUN_MS, 30 * 60 * 1000);
const MAX_RUN_MS_ORDER = positiveInt(
  process.env.AGENT_ORDER_MAX_RUN_MS,
  20 * 60 * 1000,
);
/** 回灌给模型的历史条数（只含用户与助手）。 */
const HISTORY_MESSAGES = 200;

@Injectable()
export class RecipeAgentService implements OnModuleInit {
  /** 一个草稿同一时间只允许一次运行。 */
  private readonly active = new Set<string>();
  private readonly stopped = new Set<string>();
  /** 选材确认后当前运行还没释放 active，下一阶段延到 finally 再启动。 */
  private readonly pendingStageStart = new Map<
    string,
    { actor: RecipeAgentActor; message: string }
  >();
  private readonly logger = new Logger(RecipeAgentService.name);
  private fallbackAcademicSearch?: AcademicWebSearchService;
  private fallbackPlanAdvisoryReviewer?: PlanAdvisoryReviewerService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly providerConfig: AgentProviderConfigService,
    private readonly designer: RecipeDesignerService,
    private readonly knowledge: KnowledgeGatewayService,
    private readonly designRationale: RecipeDesignRationaleService,
    @Optional()
    private readonly productionStepsService?: RecipeProductionStepsService,
    @Optional()
    private readonly academicSearch?: AcademicWebSearchService,
    @Optional()
    private readonly taxonomyService?: RecipeTaxonomyService,
    @Optional()
    private readonly planAdvisoryReviewer?: PlanAdvisoryReviewerService,
  ) {}

  private resolveTaxonomyService(): RecipeTaxonomyService | undefined {
    if (this.taxonomyService) return this.taxonomyService;
    if (
      typeof this.prisma?.recipeTaxonomyKind?.findMany === 'function' &&
      typeof this.prisma?.recipeTaxonomyNode?.findMany === 'function'
    ) {
      return new RecipeTaxonomyService(this.prisma);
    }
    return undefined;
  }

  private resolveAcademicSearch(): AcademicWebSearchService {
    if (this.academicSearch) return this.academicSearch;
    if (!this.fallbackAcademicSearch) {
      this.fallbackAcademicSearch = new AcademicWebSearchService(
        this.providerConfig,
      );
    }
    return this.fallbackAcademicSearch;
  }

  private resolvePlanAdvisoryReviewer(): PlanAdvisoryReviewerService | null {
    if (this.planAdvisoryReviewer) return this.planAdvisoryReviewer;
    if (process.env.JEST_WORKER_ID) {
      return null;
    }
    if (!this.fallbackPlanAdvisoryReviewer) {
      this.fallbackPlanAdvisoryReviewer = new PlanAdvisoryReviewerService(
        this.providerConfig,
      );
    }
    return this.fallbackPlanAdvisoryReviewer;
  }

  private async buildPlanCitationAudit(input: {
    plan: AgentNutritionPlan;
    verifiedCitationIds: Iterable<string>;
    sessionGroundingMessages: SessionGroundingMessage[];
    previousPlan?: AgentNutritionPlan | null;
    flow: RecipeDesignFlow;
    designContext?: unknown;
    designContextJson?: string | null;
    fallbackConfig: {
      baseUrl: string;
      model: string;
      apiKey: string;
      requestTimeoutMs: number;
    };
  }): Promise<CitationAudit> {
    const baseAudit = auditPlanCitations(input.plan, input.verifiedCitationIds);
    const urlStatusMap = collectAcademicUrlStatusMap(
      input.sessionGroundingMessages,
    );
    const { itemFlags, evidenceWindows } = auditPlanGrounding(input.plan, {
      messages: input.sessionGroundingMessages,
      urlStatusMap,
      priorPlans: input.previousPlan ? [input.previousPlan] : [],
    });
    const reviewer = this.resolvePlanAdvisoryReviewer();
    const userMessages = input.sessionGroundingMessages
      .filter(
        (msg) =>
          String(msg.role ?? '').toUpperCase() === 'USER' &&
          typeof msg.content === 'string' &&
          msg.content.trim().length > 0,
      )
      .map((msg) => msg.content!.trim());

    const advisoryReview = reviewer
      ? await reviewer.review({
          plan: input.plan,
          flow: input.flow,
          designContext: input.designContext,
          designContextJson: input.designContextJson,
          userMessages,
          evidenceWindows,
          fallbackConfig: input.fallbackConfig,
        })
      : undefined;

    return {
      ...baseAudit,
      itemFlags,
      ...(advisoryReview ? { advisoryReview } : {}),
    };
  }

  /**
   * 进程启动时把上次留在 RUNNING 的会话标成 INTERRUPTED。
   *
   * 为什么必须有：部署会重启进程，正在跑的那次运行就断了，但库里还是
   * RUNNING —— 抽屉看到 RUNNING 就一直禁用输入框、只轮询不给你打字，
   * 表现就是"对话框点不了"（2026-11-01 实测）。
   */
  async onModuleInit(): Promise<void> {
    await this.prisma.recipeDesignAgentSession.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'INTERRUPTED',
        endedAt: new Date(),
        lastError: '服务重启，本次运行中断',
      },
    });
  }

  private accessFor(actor: RecipeAgentActor) {
    return {
      userId: actor.userId,
      role: actor.role ?? null,
      customerId: actor.customerId ?? null,
    } as Parameters<RecipeDesignerService['getDraft']>[1];
  }

  /** 开跑：校验访问权 → 抢草稿锁 → 复用或新建会话 → 后台跑。 */
  async start(input: {
    draftId: string;
    actor: RecipeAgentActor;
    message: string;
    /** 阶段确认后的自动续跑：内部指令，不写进用户消息。 */
    silent?: boolean;
  }): Promise<{ sessionId: string }> {
    if (this.active.has(input.draftId)) {
      throw new ConflictException('这个草稿已经有一个 AI 运行');
    }
    this.active.add(input.draftId);

    let launched = false;
    try {
      const access = this.accessFor(input.actor);
      const draft = (await this.designer.getDraft(
        input.draftId,
        access,
      )) as any;
      const flow: RecipeDesignFlow =
        draft?.series?.designMode === 'ORDER' ? 'ORDER' : 'CATALOG';

      const existing = await this.prisma.recipeDesignAgentSession.findFirst({
        where: { designRecipeId: input.draftId },
        orderBy: { startedAt: 'desc' },
      });
      const catalogContext =
        flow === 'CATALOG' &&
        (!existing ||
          existing.phase === 'PLAN' ||
          existing.phase === 'SELECT')
          ? await this.resolveCatalogContextForDraft(draft, existing ?? null)
          : null;
      const initialRouting =
        flow === 'CATALOG' ? (catalogContext?.routing ?? null) : null;
      let sessionId: string;
      let phase: AgentPhase = (existing?.phase ??
        initialRouting?.phase ??
        'PLAN') as AgentPhase;
      let designStage: AgentDesignStage = existing
        ? (((existing as any)?.designStage as AgentDesignStage | null) ?? 'FOOD')
        : (initialRouting?.designStage ?? 'FOOD');
      if (existing) {
        // 存量旧版 CATALOG SELECT 未确认选材会话在续聊时平滑引导回新流程 PLAN 阶段。
        const shouldMigrateLegacySelect =
          flow === 'CATALOG' &&
          phase === 'SELECT' &&
          !(existing as any).selectionConfirmedAt;
        if (shouldMigrateLegacySelect) {
          phase = 'PLAN';
          designStage = 'FOOD';
        }
        // 不因为库里写着 RUNNING 就拒绝：真正的并发由前面的 active 锁保证。
        // 库里残留的 RUNNING 是上次进程被重启留下的，必须能接着用。
        await this.prisma.recipeDesignAgentSession.update({
          where: { id: existing.id },
          data: {
            status: 'RUNNING',
            lastError: null,
            endedAt: null,
            ...(shouldMigrateLegacySelect
              ? {
                  phase: 'PLAN',
                  designStage: 'FOOD',
                  selection: Prisma.DbNull,
                }
              : {}),
            ...(!(existing as any)?.designStage ? { designStage: 'FOOD' } : {}),
          },
        });
        sessionId = existing.id;
      } else {
        const inherited = initialRouting?.inheritedPlan;
        const inheritedPlanPayload = inherited
          ? {
              ...inherited.plan,
              inheritedFrom: {
                draftId: inherited.sourceDraftId,
                name: `${inherited.sourceStageLabel}（同系列）`,
                confirmedAt:
                  inherited.confirmedAt ?? new Date().toISOString(),
              },
            }
          : null;
        const session = await this.prisma.recipeDesignAgentSession.create({
          data: {
            designRecipeId: input.draftId,
            status: 'RUNNING',
            phase,
            designStage,
            ...(inheritedPlanPayload && inherited
              ? {
                  plan: inheritedPlanPayload as never,
                  planConfirmedAt: new Date(),
                  planSourceDraftId: inherited.sourceDraftId,
                }
              : {}),
            skillName: 'recipe-design',
            skillVersion: 'v2',
            createdBy: input.actor.userId,
          },
        });
        sessionId = session.id;
        if (inheritedPlanPayload && inherited) {
          await this.invalidateDraftNutritionReport(input.draftId);
        }
      }

      await this.createRunSnapshot(sessionId, input.draftId, input.actor);
      if (!input.silent) {
        await this.appendMessage(sessionId, 'USER', input.message);
      }
      this.launch(
        sessionId,
        input.draftId,
        input.actor,
        input.message,
        flow,
        phase,
        designStage,
        catalogContext?.routing ?? null,
      );
      launched = true;
      return { sessionId };
    } finally {
      if (!launched) {
        this.active.delete(input.draftId);
      }
    }
  }

  /** 会话视图：会话 + 全部消息（给抽屉展示）。 */
  async getSession(draftId: string, actor: RecipeAgentActor) {
    const access = this.accessFor(actor);
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    const isOrder = draft?.series?.designMode === 'ORDER';
    let lastConfirmedOrderPlan = null;
    let inheritableSeriesPlan: {
      sourceDraftId: string;
      lifeStage: string;
      lifeStageLabel: string;
      recipeName: string;
      isRecommendedTemplate: boolean;
      confirmedAt: string;
      constraintCount: number;
      nonNutrientCount: number;
      summary: string;
      requiresReconfirmation: boolean;
    } | null = null;
    let catalogContext: {
      routing: CatalogRoutingDecision | null;
      effectiveTaxonomyLinks: SeriesShelfContext['links'];
      hasHealthNeed: boolean;
    } | null = null;
    if (isOrder) {
      try {
        const ctx = await this.designer.getAgentDesignContext(draftId, access);
        lastConfirmedOrderPlan = ctx.lastConfirmedOrderPlan ?? null;
      } catch {
        lastConfirmedOrderPlan = null;
      }
    } else if (draft?.series?.id) {
      try {
        const currentStage =
          draft.seriesLifeStage ??
          (draft.fediafDogScenario
            ? mapScenarioToSeriesLifeStage(draft.fediafDogScenario)
            : null);
        const found = await this.findInheritableSeriesStagePlan({
          seriesId: draft.series.id,
          excludeDraftId: draftId,
          currentLifeStage: currentStage,
        });
        if (found) {
          inheritableSeriesPlan = {
            sourceDraftId: found.draftId,
            lifeStage: found.lifeStage,
            lifeStageLabel: found.lifeStageLabel,
            recipeName: found.name,
            isRecommendedTemplate: found.isRecommendedTemplate,
            confirmedAt: found.confirmedAt,
            constraintCount: Array.isArray(found.plan?.constraints)
              ? found.plan.constraints.length
              : 0,
            nonNutrientCount: Array.isArray(found.plan?.nonNutrient)
              ? found.plan.nonNutrient.length
              : 0,
            summary:
              typeof found.plan?.summary === 'string' ? found.plan.summary : '',
            requiresReconfirmation: found.requiresReconfirmation,
          };
        }
      } catch {
        inheritableSeriesPlan = null;
      }
      catalogContext = await this.resolveCatalogContextForDraft(
        draft,
        session ?? null,
      );
    }
    const selectionPayload =
      (session?.selection as unknown as CatalogStarterProposal | null) ?? null;
    const resolvedCatalogMode: 'ROUTINE' | 'SPECIAL' | undefined = !isOrder
      ? session?.planConfirmedAt &&
        hasFormalPlanContent(
          session.plan as unknown as AgentNutritionPlan | null,
        )
        ? 'SPECIAL'
        : selectionPayload?.catalogMode === 'ROUTINE' ||
            selectionPayload?.catalogMode === 'SPECIAL'
          ? selectionPayload.catalogMode
          : catalogContext?.hasHealthNeed ||
              Boolean(catalogContext?.routing?.crossFamilyPlanSource)
            ? 'SPECIAL'
            : catalogContext?.routing?.catalogMode ?? 'ROUTINE'
      : undefined;
    const crossFamilySource = catalogContext?.routing?.crossFamilyPlanSource;
    const crossFamilyPlanNotice =
      !isOrder &&
      !session?.planConfirmedAt &&
      crossFamilySource
        ? {
            sourceDraftId: crossFamilySource.draftId,
            sourceStage: crossFamilySource.stage,
            sourceStageLabel: crossFamilySource.stageLabel,
            summary:
              typeof crossFamilySource.plan?.summary === 'string'
                ? crossFamilySource.plan.summary
                : '',
            constraintCount: Array.isArray(crossFamilySource.plan?.constraints)
              ? crossFamilySource.plan.constraints.length
              : 0,
            message: `同系列「${crossFamilySource.stageLabel}」存在特殊健康需求方案，跨成年犬↔幼犬/繁殖期需先核查安全界限并重新确认`,
          }
        : null;
    if (!session) {
      if (isOrder && lastConfirmedOrderPlan) {
        return {
          session: null,
          messages: [],
          runActive: false,
          canRevert: false,
          designStage: 'FOOD',
          workingTargets: [],
          lastConfirmedOrderPlan,
          inheritableSeriesPlan: null,
        };
      }
      if (!isOrder && (inheritableSeriesPlan || draft?.series?.id)) {
        return {
          session: null,
          messages: [],
          runActive: false,
          canRevert: false,
          designStage: 'FOOD',
          workingTargets: [],
          catalogMode: resolvedCatalogMode ?? 'ROUTINE',
          catalogScenario: catalogContext?.routing?.scenario ?? null,
          subScenario: catalogContext?.routing?.subScenario ?? null,
          effectiveTaxonomyLinks: catalogContext?.effectiveTaxonomyLinks ?? [],
          crossFamilyPlanNotice,
          lastConfirmedOrderPlan: null,
          inheritableSeriesPlan,
        };
      }
      return null;
    }
    const messages = await this.prisma.recipeDesignAgentMessage.findMany({
      where: { sessionId: session.id },
      orderBy: { seq: 'asc' },
    });
    const designStage: AgentDesignStage =
      ((session as any).designStage as AgentDesignStage | null) ?? 'FOOD';
    const rawPlan = session.plan as AgentNutritionPlan | null;
    const pendingPlanRevision = rawPlan?.pendingRevision ?? null;
    const hideSentinelPlan = Boolean(
      !session.planConfirmedAt &&
        pendingPlanRevision &&
        !hasFormalPlanContent(rawPlan),
    );
    const sanitizedSession = pendingPlanRevision
      ? {
          ...session,
          plan: hideSentinelPlan
            ? null
            : (() => {
                const { pendingRevision: _ignored, ...rest } = rawPlan!;
                return rest;
              })(),
        }
      : session;
    return {
      session: sanitizedSession,
      messages,
      /**
       * 这轮是否还在后台跑。
       *
       * 不能只看 status：补剂提案、人工决定等动作会把状态先写成
       * WAITING_USER，但上一轮的循环可能还没退出（2026-11-29 实测：
       * 前端因此隐藏了"停止"，用户连发 5 次都被 409 挡回）。
       */
      runActive: this.active.has(draftId),
      canRevert: await this.canRevertRun(session.id, session.status, draft.contentRevision),
      designStage,
      workingTargets: Array.isArray((session as any).workingTargets)
        ? ((session as any).workingTargets as AgentPlanConstraint[])
        : [],
      ...(!isOrder
        ? {
            catalogMode: resolvedCatalogMode ?? 'ROUTINE',
            catalogScenario: catalogContext?.routing?.scenario ?? null,
            subScenario: catalogContext?.routing?.subScenario ?? null,
            effectiveTaxonomyLinks:
              catalogContext?.effectiveTaxonomyLinks ?? [],
            crossFamilyPlanNotice,
          }
        : {}),
      lastConfirmedOrderPlan,
      inheritableSeriesPlan,
      pendingPlanRevision,
    };
  }

  /**
   * C4：每次 run 开始存一份草稿快照。
   * 快照失败不阻断设计，只记日志；回滚入口会自然不存在。
   */
  private async createRunSnapshot(
    sessionId: string,
    draftId: string,
    actor: RecipeAgentActor,
  ): Promise<void> {
    try {
      const draft = await this.designer.getDraft(
        draftId,
        this.accessFor(actor),
      );
      const snapshot = {
        version: 1,
        runStartRevision: draft.contentRevision,
        runEndRevision: null,
        draft: JSON.parse(JSON.stringify(draft)),
      };
      await this.prisma.recipeDesignAgentSnapshot.create({
        data: {
          designRecipeId: draftId,
          sessionId,
          contentRevision: draft.contentRevision,
          snapshot: snapshot as never,
        },
      });
    } catch (error) {
      this.logger.warn(
        `[agent] 草稿 ${draftId} 运行快照创建失败：${(error as Error)?.message ?? String(error)}`,
      );
    }
  }

  /** run 结束后记录“AI 改到的版本”，回滚时用它判断之后有没有人工再改。 */
  private async finalizeRunSnapshot(
    sessionId: string,
    draftId: string,
    actor: RecipeAgentActor,
  ): Promise<void> {
    try {
      const record = await this.prisma.recipeDesignAgentSnapshot.findFirst({
        where: { sessionId },
        orderBy: { createdAt: 'desc' },
      });
      if (!record) return;
      const payload =
        typeof record.snapshot === 'object' &&
        record.snapshot !== null &&
        !Array.isArray(record.snapshot)
          ? (record.snapshot as Record<string, unknown>)
          : null;
      if (!payload || payload.version !== 1 || !payload.draft) return;
      const draft = await this.designer.getDraft(
        draftId,
        this.accessFor(actor),
      );
      await this.prisma.recipeDesignAgentSnapshot.update({
        where: { id: record.id },
        data: {
          snapshot: {
            ...payload,
            runEndRevision: draft.contentRevision,
            runEndAt: new Date().toISOString(),
          } as never,
        },
      });
    } catch (error) {
      this.logger.warn(
        `[agent] 会话 ${sessionId} 运行快照收尾失败：${(error as Error)?.message ?? String(error)}`,
      );
    }
  }

  private async canRevertRun(
    sessionId: string,
    status: string,
    currentRevision: number,
  ): Promise<boolean> {
    if (status === 'RUNNING') return false;
    try {
      const record = await this.prisma.recipeDesignAgentSnapshot.findFirst({
        where: { sessionId },
        orderBy: { createdAt: 'desc' },
      });
      if (!record) return false;
      const payload =
        typeof record.snapshot === 'object' &&
        record.snapshot !== null &&
        !Array.isArray(record.snapshot)
          ? (record.snapshot as Record<string, unknown>)
          : null;
      if (!payload?.draft) return false;
      const start = Number(payload.runStartRevision);
      const hasEnd =
        payload.runEndRevision !== null &&
        payload.runEndRevision !== undefined;
      const end = hasEnd ? Number(payload.runEndRevision) : NaN;
      return Number.isInteger(end)
        ? currentRevision === end
        : currentRevision === start;
    } catch {
      return false;
    }
  }

  /**
   * C4：撤销本次 AI 运行。
   * 只允许在 AI 跑完、且草稿之后没被人工改过时回滚。
   */
  async revertRun(
    sessionId: string,
    actor: RecipeAgentActor,
  ): Promise<{ reverted: boolean; contentRevision: number }> {
    const session = await this.prisma.recipeDesignAgentSession.findUnique({
      where: { id: sessionId },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (session.status === 'RUNNING') {
      throw new BadRequestException('运行中不能撤销');
    }
    const access = this.accessFor(actor);
    const draft = await this.designer.getDraft(session.designRecipeId, access);
    const record = await this.prisma.recipeDesignAgentSnapshot.findFirst({
      where: { sessionId },
      orderBy: { createdAt: 'desc' },
    });
    const payload =
      record &&
      typeof record.snapshot === 'object' &&
      record.snapshot !== null &&
      !Array.isArray(record.snapshot)
        ? (record.snapshot as Record<string, any>)
        : null;
    if (!payload?.draft) {
      throw new BadRequestException('这次运行没有可撤销的快照');
    }
    const start = Number(payload.runStartRevision);
    const hasEnd =
      payload.runEndRevision !== null &&
      payload.runEndRevision !== undefined;
    const end = hasEnd ? Number(payload.runEndRevision) : NaN;
    const allowed = Number.isInteger(end)
      ? draft.contentRevision === end
      : draft.contentRevision === start;
    if (!allowed) {
      throw new BadRequestException(
        '草稿在 AI 运行后又被修改过，不能撤销；请手动调整',
      );
    }
    const restored = await this.designer.restoreFromAgentSnapshot(
      session.designRecipeId,
      payload.draft,
      access,
    );
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: sessionId },
      data: {
        supplementProposal: Prisma.DbNull,
        citationAudit: Prisma.DbNull,
        status: 'WAITING_USER',
        endedAt: new Date(),
      },
    });
    await this.appendMessage(
      sessionId,
      'ASSISTANT',
      '已撤销本次 AI 运行，配方恢复到运行前；请重新评估。',
    );
    return { reverted: true, contentRevision: restored.contentRevision };
  }

  /**
   * 方案/选材确认（2026-11-20）。
   *
   * 阶段推进由人点按钮触发；CONTINUE 只表示继续讨论，不推进阶段。
   */
  async confirmPlan(
    draftId: string,
    actor: RecipeAgentActor,
    decision: 'APPROVE' | 'CONTINUE',
  ): Promise<{ phase: AgentPhase }> {
    return this.confirmStage(draftId, actor, 'PLAN', decision);
  }

  async confirmSelection(
    draftId: string,
    actor: RecipeAgentActor,
    decision: 'APPROVE' | 'CONTINUE',
    itemNames?: string[],
  ): Promise<{ phase: AgentPhase }> {
    return this.confirmStage(draftId, actor, 'SELECT', decision, itemNames);
  }

  /**
   * 通用食谱起手提案一次确认（常规纯食材 / 特殊约束+食材联合提案）。
   * 确认后原子推进至 DESIGN / FOOD 并立即由 AI 写入食材配比与补剂闭环。
   */
  async confirmCatalogStarter(
    draftId: string,
    actor: RecipeAgentActor,
    decision: 'APPROVE' | 'CONTINUE',
    itemNames?: string[],
  ): Promise<{ phase: AgentPhase }> {
    const access = this.accessFor(actor);
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    if (draft?.series?.designMode === 'ORDER') {
      throw new BadRequestException('定制食谱请使用方案与选材确认入口');
    }
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) {
      throw new NotFoundException('会话不存在');
    }
    const current = session.phase as AgentPhase;
    if (decision === 'CONTINUE') {
      await this.prisma.recipeDesignAgentSession.update({
        where: { id: session.id },
        data: { status: 'WAITING_USER' },
      });
      return { phase: current };
    }
    if (this.active.has(draftId) && session.status === 'RUNNING') {
      throw new ConflictException('AI 正在运行，请等这一轮结束后再确认');
    }
    if (current === 'DESIGN' && session.selectionConfirmedAt) {
      return { phase: 'DESIGN' };
    }
    if (current !== 'SELECT') {
      throw new BadRequestException('当前不在通用食谱起手提案确认阶段');
    }
    if (this.prisma.recipeDesignAgentMessage?.findMany) {
      const recentMessages =
        await this.prisma.recipeDesignAgentMessage.findMany({
          where: {
            sessionId: session.id,
            OR: [{ role: 'USER' }, { role: 'TOOL', toolName: 'ask' }],
          },
          orderBy: { seq: 'asc' },
          select: { role: true, toolName: true },
        });
      if (hasUnansweredAskAfterLastUser(recentMessages)) {
        throw new BadRequestException(
          '还有待确认问题尚未回答，请先完成选择后再确认起手提案',
        );
      }
    }
    const stored = session.selection as unknown as CatalogStarterProposal | null;
    const storedItems = Array.isArray(stored?.items) ? stored!.items : [];
    if (!stored || storedItems.length === 0) {
      throw new BadRequestException('还没有提交通用食谱起手食材提案');
    }
    if (
      stored.catalogMode !== 'ROUTINE' &&
      stored.catalogMode !== 'SPECIAL'
    ) {
      throw new BadRequestException(
        '当前会话使用的是旧版选材卡片，请使用选材确认入口完成确认',
      );
    }

    let nextSelection: CatalogStarterProposal = stored;
    if (Array.isArray(itemNames)) {
      const wanted = new Set(
        itemNames.map((name) => String(name).trim()).filter(Boolean),
      );
      if (wanted.size === 0) {
        throw new BadRequestException('至少要保留一条起手食材');
      }
      const missing = [...wanted].filter(
        (name) => !storedItems.some((item) => item.name === name),
      );
      if (missing.length > 0) {
        throw new ConflictException('起手食材清单已更新，请刷新后重试');
      }
      const filteredItems = storedItems.filter((item) =>
        wanted.has(item.name),
      );
      nextSelection = {
        ...stored,
        items: filteredItems,
      };
    }

    const unavailable = (nextSelection.items ?? []).filter(
      (item) => item.dataStatus !== 'AVAILABLE',
    );
    if (unavailable.length > 0) {
      throw new BadRequestException(
        `起手食材还有 ${unavailable.length} 项未命中有效库内档案（${unavailable
          .map((item) => item.name)
          .join('、')}），请让 AI 替换为库内真实可用食材`,
      );
    }

    const catalogMode = stored.catalogMode;
    const storedPlan = session.plan as unknown as AgentNutritionPlan | null;
    const hasNonEmptySpecialPlan = Boolean(
      storedPlan &&
        typeof storedPlan === 'object' &&
        ((Array.isArray(storedPlan.constraints) &&
          storedPlan.constraints.length > 0) ||
          (Array.isArray(storedPlan.nonNutrient) &&
            storedPlan.nonNutrient.length > 0)),
    );
    if (catalogMode === 'SPECIAL' && !hasNonEmptySpecialPlan) {
      throw new BadRequestException(
        '特殊健康需求起手提案缺少营养约束方案，请让 AI 重新提交',
      );
    }

    const now = new Date();
    const updated = await this.prisma.recipeDesignAgentSession.updateMany({
      where: {
        id: session.id,
        updatedAt: session.updatedAt,
        phase: 'SELECT',
      },
      data: {
        ...(Array.isArray(itemNames)
          ? { selection: nextSelection as never }
          : {}),
        ...(catalogMode === 'ROUTINE'
          ? {
              plan: Prisma.DbNull,
              planConfirmedAt: null,
              planSourceDraftId: null,
              citationAudit: Prisma.DbNull,
            }
          : {
              planConfirmedAt: now,
              planSourceDraftId: null,
            }),
        selectionConfirmedAt: now,
        phase: 'DESIGN',
        designStage: 'FOOD',
        status: 'WAITING_USER',
      },
    });
    if (updated.count === 0) {
      throw new ConflictException('起手提案状态已更新，请刷新后重试');
    }

    await this.invalidateDraftNutritionReport(draftId);
    const approvedNames = nextSelection.items.map((item) => item.name).join('、');
    await this.recordUserActionMessage(
      session.id,
      catalogMode === 'SPECIAL'
        ? `已确认营养约束与首发食材（${approvedNames}），开始配比。`
        : `已确认按首发食材开配（${approvedNames}）。`,
    );
    const startMessage =
      catalogMode === 'SPECIAL'
        ? `营养师已确认特殊健康需求营养约束与这组差异化食材（${approvedNames}），已直接进入产品线配比阶段（FOOD）。请立即用 edit_recipe 写入这些已确认食材（可先用 preview_macros 估算初始克重并平衡宏量），宏量与特殊约束达标后立刻调用 finish_food_stage，同一轮内接着配齐补剂并用 assess 复核达标后 finish。`
        : `营养师已确认按这组差异化食材开配（${approvedNames}），采用 FEDIAF 通用标准（跳过营养方案），已进入产品线配比阶段（FOOD）。请立即用 edit_recipe 写入这些已确认食材并用 preview_macros 平衡宏量，宏量达标后立刻调用 finish_food_stage，同一轮内接着配齐补剂并用 assess 复核达标后 finish。`;

    await this.startOrQueue({
      draftId,
      actor,
      silent: true,
      message: startMessage,
    });
    return { phase: 'DESIGN' };
  }

  /**
   * 本单可沿用的方案（2026-11-29）。
   *
   * 一单同一只狗做多份时，两组约束是“跟狗走”的：由档案、疾病标准与忌口
   * 决定，和具体配方无关。这里只返回来源的名称与条数，具体约束等用户点
   * “沿用”时再复制，避免抽屉每次打开都拉整份方案。
   *
   * 本份自己已经加入待提交/已交付时不再给入口：那时替换方案会和已定稿的
   * 成品对不上。
   */
  async getInheritablePlan(
    draftId: string,
    actor: RecipeAgentActor,
  ): Promise<InheritablePlanView | null> {
    const scope = await this.resolveOrderScope(draftId, this.accessFor(actor));
    if (!scope || this.isLockedStatus(scope.status)) return null;
    const source = await this.findInheritableSiblingPlan({ draftId, ...scope });
    return source ? toInheritablePlanView(source) : null;
  }

  /**
   * 沿用本单已确认方案的两组约束（2026-11-29）。
   *
   * 只换数值约束与非数值约束；摘要/理由保留本份自己的，本份还没有方案时
   * 写一句“沿用自哪一份”。已确认方案或已进入配方编辑的不允许直接覆盖，
   * 避免方案与已落地的配方对不上。
   */
  async inheritPlanConstraints(
    draftId: string,
    actor: RecipeAgentActor,
  ): Promise<{ phase: AgentPhase; plan: AgentNutritionPlan; sessionId: string }> {
    if (this.active.has(draftId)) {
      throw new ConflictException('AI 正在运行，请等这一轮结束后再沿用');
    }
    const scope = await this.resolveOrderScope(draftId, this.accessFor(actor));
    if (!scope) {
      throw new BadRequestException('当前不是订单定制设计，没有可沿用的方案');
    }
    if (this.isLockedStatus(scope.status)) {
      throw new BadRequestException(
        '这份已加入待提交、已交付或已移除，不能直接替换约束；请先让 AI 修订方案',
      );
    }
    const source = await this.findInheritableSiblingPlan({ draftId, ...scope });
    if (!source) {
      throw new BadRequestException('本单还没有其它可沿用的营养方案');
    }

    let session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (session?.planConfirmedAt) {
      throw new BadRequestException(
        '本份方案已确认，不能直接替换；请让 AI 用“修订方案”调整',
      );
    }
    if (session?.phase === 'DESIGN') {
      throw new BadRequestException(
        '已经进入配方编辑，不能直接替换约束；请先让 AI 修订方案',
      );
    }
    if (!session) {
      session = await this.prisma.recipeDesignAgentSession.create({
        data: {
          designRecipeId: draftId,
          status: 'WAITING_USER',
          phase: 'PLAN',
          skillName: 'recipe-design',
          skillVersion: 'v2',
          createdBy: actor.userId,
        },
      });
    }

    const plan = buildInheritedPlan({
      source,
      existing: (session.plan ?? null) as AgentNutritionPlan | null,
    });
    // 条件更新：从读状态到写方案之间，另一个标签页可能刚点了确认。
    // 带上 planConfirmedAt/phase 条件，写不进去就说明状态变了，提示刷新，
    // 避免出现“已确认标志 + 另一份方案”这种自相矛盾的状态。
    const updated = await this.prisma.recipeDesignAgentSession.updateMany({
      where: {
        id: session.id,
        planConfirmedAt: null,
        phase: { not: 'DESIGN' },
      },
      data: {
        plan: plan as never,
        // 引用审计是按上一份方案算的；换了约束就不该再显示旧结论。
        citationAudit: Prisma.DbNull,
        // 上一份方案留下的补剂提案与报错同样不再适用。
        supplementProposal: Prisma.DbNull,
        lastError: null,
        status: 'WAITING_USER',
      },
    });
    if (updated.count === 0) {
      throw new ConflictException(
        '这份方案的状态刚刚变了（可能已被确认），请刷新后再试',
      );
    }
    const confirmHint =
      session.phase === 'SELECT'
        ? '请确认后继续核对现有选材。'
        : '请核对下方方案卡片：确认无误请点「确认方案，开始配比」，如需修改可直接回复说明。';
    await this.appendMessage(
      session.id,
      'ASSISTANT',
      `已沿用本单《${source.name}》的两组约束：数值约束 ${plan.constraints.length} 条、非数值约束 ${plan.nonNutrient.length} 条。${confirmHint}`,
    );
    return {
      phase: session.phase as AgentPhase,
      plan,
      sessionId: session.id,
    };
  }

  /**
   * 复用老客这只狗在历史已确认/已交付定制订单中的营养方案。
   * 记录 planSourceDraftId + dogContextSnapshot；confirm=true 时直接确认并进入 DESIGN/FOOD 阶段。
   */
  async inheritHistoryPlan(
    draftId: string,
    sourceDraftId: string | undefined,
    actor: RecipeAgentActor,
    confirm = true,
  ): Promise<{
    phase: AgentPhase;
    designStage: AgentDesignStage;
    plan: AgentNutritionPlan;
    sessionId: string;
    planSourceDraftId: string;
  }> {
    if (this.active.has(draftId)) {
      throw new ConflictException('AI 正在运行，请等这一轮结束后再沿用');
    }
    const access = this.accessFor(actor);
    const scope = await this.resolveOrderScope(draftId, access);
    if (!scope) {
      throw new BadRequestException('当前不是订单定制设计，无法沿用历史方案');
    }
    if (this.isLockedStatus(scope.status)) {
      throw new BadRequestException(
        '这份已加入待提交、已交付或已移除，不能直接替换方案',
      );
    }
    const designContext = await this.designer.getAgentDesignContext(
      draftId,
      access,
    );
    const hist = designContext.lastConfirmedOrderPlan;
    if (!hist) {
      throw new BadRequestException('这只狗狗暂无可沿用的历史已确认定制方案');
    }
    if (sourceDraftId && hist.sourceDraftId !== sourceDraftId) {
      throw new BadRequestException('指定的历史方案与当前最新历史记录不一致');
    }

    const currentSnapshot = buildDogContextSnapshot(designContext);
    let session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) {
      session = await this.prisma.recipeDesignAgentSession.create({
        data: {
          designRecipeId: draftId,
          status: 'WAITING_USER',
          phase: confirm ? 'DESIGN' : 'PLAN',
          designStage: 'FOOD',
          skillName: 'recipe-design',
          skillVersion: 'v2',
          createdBy: actor.userId,
        },
      });
    }

    const plan = buildInheritedPlan({
      source: {
        draftId: hist.sourceDraftId,
        name: hist.recipeName,
        confirmedAt: hist.confirmedAt,
        plan: hist.plan as AgentNutritionPlan,
      },
      existing: (session.plan ?? null) as AgentNutritionPlan | null,
      sourceScope: 'HISTORY_ORDER',
      sourceOrderNo: hist.sourceOrderNo,
    });
    const nextPhase: AgentPhase = confirm ? 'DESIGN' : 'PLAN';
    const nextDesignStage: AgentDesignStage = 'FOOD';

    await this.prisma.recipeDesignAgentSession.update({
      where: { id: session.id },
      data: {
        plan: plan as never,
        planSourceDraftId: hist.sourceDraftId,
        dogContextSnapshot: currentSnapshot as never,
        phase: nextPhase,
        designStage: nextDesignStage,
        planConfirmedAt: confirm ? new Date() : null,
        citationAudit: Prisma.DbNull,
        supplementProposal: Prisma.DbNull,
        lastError: null,
        status: 'WAITING_USER',
      },
    });
    if (confirm) {
      await this.invalidateDraftNutritionReport(draftId);
    }
    let detailLines: string;
    if (!confirm) {
      // 未确认时下方紧接着展示完整的待确认方案卡片，消息只做简短引导，避免重复罗列约束清单。
      detailLines = `已载入历史订单 ${hist.sourceOrderNo}《${hist.recipeName}》的营养方案（数值约束 ${plan.constraints.length} 条、非数值约束 ${plan.nonNutrient.length} 条），请核对下方方案卡片：确认无误请点「确认方案，开始配比」，如需修改可直接回复说明。`;
    } else {
      const numericLines = plan.constraints.map((c) => {
        const formatted = formatInheritedConstraintValue(c);
        const src = c.source ? `（${c.source}）` : '';
        return `- **${c.label}**：${formatted}${src}`;
      });
      const nonNumericLines = plan.nonNutrient.map((item) => {
        const unitText = item.unit || '';
        const noteText = item.note ? `（${item.note}）` : '';
        return `- **${item.label}**：${item.value}${unitText}${noteText}`;
      });
      detailLines = [
        `已沿用历史订单 ${hist.sourceOrderNo}《${hist.recipeName}》的营养方案（数值约束 ${plan.constraints.length} 条、非数值约束 ${plan.nonNutrient.length} 条）。`,
        ...(plan.summary?.trim() ? [`\n**方案摘要**：${plan.summary.trim()}`] : []),
        ...(numericLines.length ? ['\n**数值约束**：', ...numericLines] : []),
        ...(nonNumericLines.length ? ['\n**非数值约束**：', ...nonNumericLines] : []),
        '',
        '已确认方案并进入食材与宏量阶段（FOOD），你可以直接发消息让我开始配比。',
      ].join('\n');
    }
    await this.appendMessage(session.id, 'ASSISTANT', detailLines);
    return {
      phase: nextPhase,
      designStage: nextDesignStage,
      plan,
      sessionId: session.id,
      planSourceDraftId: hist.sourceDraftId,
    };
  }

  /**
   * 营养方案生效或修订后，把草稿已缓存的营养报告标记为过期（置空 nutritionReportRevision），
   * 确保下次点击「查看营养报告」自动按最新临床约束重新生成，而不影响 contentRevision 乐观锁。
   */
  private async invalidateDraftNutritionReport(draftId: string): Promise<void> {
    if (typeof this.prisma.designRecipe?.updateMany !== 'function') return;
    try {
      await this.prisma.designRecipe.updateMany({
        where: {
          id: draftId,
          nutritionReportRevision: { not: null },
        },
        data: {
          nutritionReportRevision: null,
        },
      });
    } catch (error) {
      this.logger.warn(
        `草稿 ${draftId} 临床方案变更后失效旧营养报告缓存失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * 复用同产品线系列其他生命阶段已确认的营养方案（优先推荐样板阶段：
   * 普通成年犬 → 低能量/老年犬；14 周以上幼犬 → 小于 14 周幼犬、繁殖期）。
   */
  async inheritSeriesPlan(
    draftId: string,
    sourceDraftId: string | undefined,
    actor: RecipeAgentActor,
    confirm = true,
  ): Promise<{
    phase: AgentPhase;
    designStage: AgentDesignStage;
    plan: AgentNutritionPlan;
    sessionId: string;
    planSourceDraftId: string;
  }> {
    if (this.active.has(draftId)) {
      throw new ConflictException('AI 正在运行，请等这一轮结束后再沿用');
    }
    const access = this.accessFor(actor);
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    if (draft?.series?.designMode === 'ORDER' || !draft?.series?.id) {
      throw new BadRequestException('当前不是产品线系列草稿，无法沿用同系列阶段方案');
    }
    const currentStage =
      draft.seriesLifeStage ??
      (draft.fediafDogScenario
        ? mapScenarioToSeriesLifeStage(draft.fediafDogScenario)
        : null);
    const source = await this.findInheritableSeriesStagePlan({
      seriesId: draft.series.id,
      excludeDraftId: draftId,
      currentLifeStage: currentStage,
      preferredSourceDraftId: sourceDraftId,
    });
    if (!source) {
      throw new BadRequestException('同系列还没有其他阶段已确认的营养方案可沿用');
    }

    let session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) {
      session = await this.prisma.recipeDesignAgentSession.create({
        data: {
          designRecipeId: draftId,
          status: 'WAITING_USER',
          phase: 'PLAN',
          designStage: 'FOOD',
          skillName: 'recipe-design',
          skillVersion: 'v2',
          createdBy: actor.userId,
        },
      });
    }

    const effectiveConfirm = source.requiresReconfirmation ? false : confirm;
    const basePlan: AgentNutritionPlan = {
      ...source.plan,
      inheritedFrom: {
        draftId: source.draftId,
        name: `${source.lifeStageLabel}（同系列）`,
        confirmedAt: source.confirmedAt,
      },
    };
    const nextPhase: AgentPhase = effectiveConfirm ? 'DESIGN' : 'PLAN';
    const nextDesignStage: AgentDesignStage = 'FOOD';

    await this.prisma.recipeDesignAgentSession.update({
      where: { id: session.id },
      data: {
        plan: basePlan as never,
        planConfirmedAt: effectiveConfirm ? new Date() : null,
        planSourceDraftId: source.draftId,
        phase: nextPhase,
        designStage: nextDesignStage,
        citationAudit: Prisma.DbNull,
        supplementProposal: Prisma.DbNull,
        lastError: null,
        status: 'WAITING_USER',
      },
    });
    await this.invalidateDraftNutritionReport(draftId);

    const hasDraftItems = Array.isArray(draft?.items) && draft.items.length > 0;
    const currentStageLabel = getSeriesLifeStageLabel(currentStage);
    await this.appendMessage(
      session.id,
      'ASSISTANT',
      effectiveConfirm
        ? `已沿用同系列「${source.lifeStageLabel}」的营养定位方案（数值约束 ${basePlan.constraints.length} 条、非数值约束 ${basePlan.nonNutrient.length} 条），已直接进入「${currentStageLabel}」食材与宏量配比阶段。`
        : source.requiresReconfirmation
          ? `同系列「${source.lifeStageLabel}」属于跨生命阶段（成年犬 ↔ 幼犬/繁殖期），禁止直接静默套用临床上限。已载入参考方案至「${currentStageLabel}」待确认区，请核对是否满足目标阶段 FEDIAF 底线后再点击「确认方案，开始配比」或让 AI 调整。`
          : `已读取同系列「${source.lifeStageLabel}」的营养定位方案，请确认无误后点击「确认方案，开始配比」。`,
    );

    if (effectiveConfirm) {
      const startMessage = hasDraftItems
        ? `已沿用同系列「${source.lifeStageLabel}」营养方案并进入食材与宏量阶段（FOOD）。当前「${currentStageLabel}」草稿已有原料，请先读 read_draft 与 read_series_stages，保持同系列主食材骨架一致、改动最少，只微调克数比例或局部替换来适配「${currentStageLabel}」的 FEDIAF 宏量要求；使用 preview_macros 和 edit_recipe，达标后调用 finish_food_stage。`
        : `已沿用同系列「${source.lifeStageLabel}」营养方案并进入食材与宏量阶段（FOOD）。当前「${currentStageLabel}」草稿为空，请先调用 read_series_stages 读取同系列「${source.lifeStageLabel}」的原料骨架，保持主蛋白与核心食材一致、改动最少地适配「${currentStageLabel}」的 FEDIAF 宏量要求，写入草稿后调用 finish_food_stage。`;
      await this.startOrQueue({
        draftId,
        actor,
        silent: true,
        message: startMessage,
      });
    }

    return {
      phase: nextPhase,
      designStage: nextDesignStage,
      plan: basePlan,
      sessionId: session.id,
      planSourceDraftId: source.draftId,
    };
  }

  /** 查找同系列其他生命阶段已确认的营养方案（按同家族优先 + 样板映射优先级排序）。 */
  private async findInheritableSeriesStagePlan(input: {
    seriesId: string;
    excludeDraftId: string;
    currentLifeStage: string | null;
    preferredSourceDraftId?: string;
  }): Promise<{
    draftId: string;
    lifeStage: string;
    lifeStageLabel: string;
    name: string;
    isRecommendedTemplate: boolean;
    confirmedAt: string;
    plan: AgentNutritionPlan;
    requiresReconfirmation: boolean;
  } | null> {
    if (
      typeof this.prisma.designRecipe?.findMany !== 'function' ||
      typeof this.prisma.recipeDesignAgentSession?.findMany !== 'function'
    ) {
      return null;
    }
    const drafts = await this.prisma.designRecipe.findMany({
      where: {
        seriesId: input.seriesId,
        id: { not: input.excludeDraftId },
        status: { not: 'ARCHIVED' },
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        seriesLifeStage: true,
        fediafDogScenario: true,
        updatedAt: true,
      },
    });
    if (drafts.length === 0) return null;

    const sessions = await this.prisma.recipeDesignAgentSession.findMany({
      where: {
        designRecipeId: { in: drafts.map((d) => d.id) },
      },
      orderBy: { startedAt: 'desc' },
      select: {
        designRecipeId: true,
        plan: true,
        planConfirmedAt: true,
      },
    });

    const latestSeenDraftIds = new Set<string>();
    const planByDraftId = new Map<
      string,
      { plan: AgentNutritionPlan; confirmedAt: Date }
    >();
    for (const s of sessions) {
      if (latestSeenDraftIds.has(s.designRecipeId)) continue;
      latestSeenDraftIds.add(s.designRecipeId);
      if (!s.planConfirmedAt) continue;
      const raw = s.plan as unknown as AgentNutritionPlan | null;
      if (!hasFormalPlanContent(raw)) continue;
      planByDraftId.set(s.designRecipeId, {
        plan: cleanPlanSnapshot(raw!),
        confirmedAt: s.planConfirmedAt,
      });
    }
    if (planByDraftId.size === 0) return null;

    const recommended = getRecommendedTemplateStage(input.currentLifeStage);
    const priorityOrder = getTemplateStagePriorityList(input.currentLifeStage);
    const stageRank = (stage: string | null): number => {
      if (!stage) return priorityOrder.length + 1;
      const idx = priorityOrder.indexOf(stage as any);
      return idx === -1 ? priorityOrder.length : idx;
    };

    const candidates = drafts
      .map((d) => {
        const entry = planByDraftId.get(d.id);
        if (!entry) return null;
        const stage =
          d.seriesLifeStage ??
          (d.fediafDogScenario
            ? mapScenarioToSeriesLifeStage(d.fediafDogScenario)
            : null) ??
          '';
        const sameFamily = isSameLifeStageFamily(
          input.currentLifeStage,
          stage,
        );
        return {
          draftId: d.id,
          lifeStage: stage,
          lifeStageLabel: getSeriesLifeStageLabel(stage),
          name: d.name || getSeriesLifeStageLabel(stage),
          isRecommendedTemplate: Boolean(recommended && stage === recommended),
          confirmedAt: entry.confirmedAt.toISOString(),
          plan: entry.plan,
          requiresReconfirmation: !sameFamily,
          sameFamily,
          rank: stageRank(stage),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    if (candidates.length === 0) return null;

    if (input.preferredSourceDraftId) {
      const explicit = candidates.find(
        (item) => item.draftId === input.preferredSourceDraftId,
      );
      if (explicit) {
        const { rank: _r, sameFamily: _sf, ...rest } = explicit;
        return rest;
      }
    }

    candidates.sort((a, b) =>
      a.sameFamily === b.sameFamily
        ? a.rank - b.rank
        : a.sameFamily
          ? -1
          : 1,
    );
    const { rank: _r, sameFamily: _sf, ...best } = candidates[0];
    return best;
  }

  /**
   * 计算通用食谱（CATALOG）的有效分类、跨阶段安全门禁与五场景初始路由判定。
   */
  private async resolveCatalogContextForDraft(
    draft: any,
    currentSession?: {
      plan?: unknown;
      planConfirmedAt?: Date | string | null;
    } | null,
  ): Promise<{
    routing: CatalogRoutingDecision | null;
    effectiveTaxonomyLinks: SeriesShelfContext['links'];
    hasHealthNeed: boolean;
  }> {
    const seriesId: string | undefined = draft?.series?.id;
    if (!seriesId || draft?.series?.designMode === 'ORDER') {
      return {
        routing: null,
        effectiveTaxonomyLinks: [],
        hasHealthNeed: false,
      };
    }

    let shelfContext: SeriesShelfContext | null = null;
    try {
      if (typeof this.prisma.recipeSeriesTaxonomy?.findMany === 'function') {
        shelfContext = await new RecipeCatalogPort(
          this.prisma,
          this.resolveTaxonomyService(),
        ).getSeriesShelfContext(seriesId, { useEffectiveTaxonomy: true });
      }
    } catch {
      shelfContext = null;
    }

    const currentStage =
      draft.seriesLifeStage ??
      (draft.fediafDogScenario
        ? mapScenarioToSeriesLifeStage(draft.fediafDogScenario)
        : null);

    let siblingStages: CatalogSeriesSiblingStage[] = [];
    if (typeof this.prisma.designRecipe?.findMany === 'function') {
      try {
        const siblingDrafts = await this.prisma.designRecipe.findMany({
          where: {
            seriesId,
            id: { not: draft.id },
            status: { not: 'ARCHIVED' },
          },
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            name: true,
            seriesLifeStage: true,
            fediafDogScenario: true,
            items: { select: { id: true } },
          },
        });
        const planByDraftId = new Map<
          string,
          { plan: AgentNutritionPlan; planConfirmedAt: Date }
        >();
        if (
          siblingDrafts.length > 0 &&
          typeof this.prisma.recipeDesignAgentSession?.findMany === 'function'
        ) {
          const siblingSessions =
            await this.prisma.recipeDesignAgentSession.findMany({
              where: {
                designRecipeId: {
                  in: siblingDrafts.map((s: any) => s.id),
                },
              },
              orderBy: { startedAt: 'desc' },
              select: {
                designRecipeId: true,
                plan: true,
                planConfirmedAt: true,
              },
            });
          const latestSeenSiblingIds = new Set<string>();
          for (const s of siblingSessions) {
            if (latestSeenSiblingIds.has(s.designRecipeId)) continue;
            latestSeenSiblingIds.add(s.designRecipeId);
            if (!s.planConfirmedAt) continue;
            const rawPlan = s.plan as unknown as AgentNutritionPlan | null;
            if (!hasFormalPlanContent(rawPlan)) continue;
            planByDraftId.set(s.designRecipeId, {
              plan: cleanPlanSnapshot(rawPlan!),
              planConfirmedAt: s.planConfirmedAt,
            });
          }
        }
        siblingStages = siblingDrafts.map((d: any) => {
          const stage =
            d.seriesLifeStage ??
            (d.fediafDogScenario
              ? mapScenarioToSeriesLifeStage(d.fediafDogScenario)
              : null);
          const count = Array.isArray(d.items)
            ? d.items.length
            : typeof d.itemsCount === 'number'
              ? d.itemsCount
              : Number(d._count?.items ?? 0);
          const confirmed = planByDraftId.get(d.id);
          return {
            draftId: d.id,
            name: d.name ?? '',
            lifeStage: stage,
            itemsCount: count,
            confirmedPlan: confirmed?.plan ?? null,
            planConfirmedAt: confirmed?.planConfirmedAt ?? null,
          };
        });
      } catch {
        siblingStages = [];
      }
    }

    const currentItemsCount = Array.isArray(draft.items)
      ? draft.items.length
      : Number(draft._count?.items ?? 0);
    const routing = resolveCatalogInitialSessionState({
      currentDraftId: draft.id,
      currentLifeStage: currentStage,
      currentDraftItemsCount: currentItemsCount,
      currentDraftConfirmedPlan:
        (currentSession?.plan as unknown as AgentNutritionPlan | null) ?? null,
      currentDraftPlanConfirmedAt: currentSession?.planConfirmedAt ?? null,
      siblingStages,
      hasHealthNeedTaxonomy: Boolean(shelfContext?.hasHealthNeed),
      hasAnyTaxonomy: Boolean((shelfContext?.links?.length ?? 0) > 0),
    });

    return {
      routing,
      effectiveTaxonomyLinks: shelfContext?.links ?? [],
      hasHealthNeed: Boolean(shelfContext?.hasHealthNeed),
    };
  }

  /**
   * 定制单（ORDER）防误覆盖安全阀：用户查看改动对比后手动确认覆盖当前已确认方案。
   */
  async confirmPlanRevision(
    draftId: string,
    actor: RecipeAgentActor,
  ): Promise<{ phase: string; updated: boolean }> {
    const access = this.accessFor(actor);
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    const isOrder = draft?.series?.designMode === 'ORDER';
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (this.active.has(draftId) && session.status === 'RUNNING') {
      throw new ConflictException('AI 正在运行，请等这一轮结束后再确认');
    }
    const storedPlan = session.plan as AgentNutritionPlan | null;
    const pending = storedPlan?.pendingRevision;
    if (!pending) {
      throw new BadRequestException('没有待确认的营养方案修订');
    }
    let dogContextSnapshot: Record<string, any> | undefined;
    if (isOrder) {
      try {
        const ctx = await this.designer.getAgentDesignContext(draftId, access);
        dogContextSnapshot = buildDogContextSnapshot(ctx);
      } catch {
        dogContextSnapshot = undefined;
      }
    }
    const promotedAudit = promotePendingRevisionAudit(
      (session as any).citationAudit as CitationAudit | null | undefined,
    );
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: session.id },
      data: {
        ...orderPlanRevisionUpdate(pending),
        planConfirmedAt: new Date(),
        ...(promotedAudit ? { citationAudit: promotedAudit as never } : {}),
        ...(dogContextSnapshot
          ? { dogContextSnapshot: dogContextSnapshot as never }
          : {}),
        status: 'WAITING_USER',
      },
    });
    await this.invalidateDraftNutritionReport(draftId);
    await this.recordUserActionMessage(session.id, '确认覆盖更新营养方案。');
    await this.appendMessage(
      session.id,
      'ASSISTANT',
      '已确认覆盖更新营养方案，评估标准已同步切换。',
    );
    if (session.phase === 'DESIGN') {
      await this.startOrQueue({
        draftId,
        actor,
        silent: true,
        message:
          '用户已确认覆盖更新营养方案。请按最新生效方案核对当前配方与评估指标，继续完成用户刚才的要求。',
      });
    }
    return { phase: session.phase, updated: true };
  }

  /**
   * 定制单（ORDER）防误覆盖安全阀：取消待确认的方案修订，完整保留原方案。
   */
  async cancelPlanRevision(
    draftId: string,
    actor: RecipeAgentActor,
  ): Promise<{ cancelled: boolean }> {
    const access = this.accessFor(actor);
    await this.designer.getDraft(draftId, access);
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (this.active.has(draftId) && session.status === 'RUNNING') {
      throw new ConflictException('AI 正在运行，请等这一轮结束后再操作');
    }
    const storedPlan = session.plan as AgentNutritionPlan | null;
    if (!storedPlan?.pendingRevision) {
      return { cancelled: false };
    }
    const baseHasContent = hasFormalPlanContent({
      summary: typeof storedPlan.summary === 'string' ? storedPlan.summary : '',
      constraints: Array.isArray(storedPlan.constraints)
        ? storedPlan.constraints
        : [],
      nonNutrient: Array.isArray(storedPlan.nonNutrient)
        ? storedPlan.nonNutrient
        : [],
    });
    const clearSentinelBase = !session.planConfirmedAt && !baseHasContent;
    const storedAudit = (session as any).citationAudit as
      | CitationAudit
      | null
      | undefined;
    const hasPendingAuditToClear = Boolean(
      storedAudit &&
        typeof storedAudit === 'object' &&
        'pendingRevisionAudit' in storedAudit &&
        storedAudit.pendingRevisionAudit !== undefined,
    );
    const restoredAudit = clearPendingRevisionAudit(storedAudit);
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: session.id },
      data: {
        ...(clearSentinelBase
          ? {
              plan: Prisma.DbNull,
              planConfirmedAt: null,
              planSourceDraftId: null,
              citationAudit: Prisma.DbNull,
            }
          : {
              ...orderPlanRevisionUpdate(storedPlan),
              ...(hasPendingAuditToClear
                ? {
                    citationAudit: restoredAudit
                      ? (restoredAudit as never)
                      : Prisma.DbNull,
                  }
                : {}),
            }),
        status: 'WAITING_USER',
      },
    });
    await this.recordUserActionMessage(
      session.id,
      '取消修订，保留原营养方案。',
    );
    await this.appendMessage(
      session.id,
      'ASSISTANT',
      '已取消本次方案修订，保留原有已确认方案。',
    );
    return { cancelled: true };
  }

  /** 当前草稿在订单里的范围：同订单、同犬只，以及这份自己的槽位状态。 */
  private async resolveOrderScope(
    draftId: string,
    access: Parameters<RecipeDesignerService['getDraft']>[1],
  ): Promise<{
    orderId: string;
    dogId: string | null;
    status: string | null;
  } | null> {
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    const slot = await this.prisma.orderRecipeDesign.findFirst({
      where: { designDraftId: draftId },
      select: { orderId: true, dogId: true, status: true },
    });
    const orderId = slot?.orderId ?? draft?.series?.orderId ?? null;
    if (!orderId) return null;
    return {
      orderId,
      dogId: slot?.dogId ?? draft?.series?.referenceDogId ?? null,
      status: slot?.status ?? null,
    };
  }

  /** 已加入待提交 / 已交付 / 已移除：这份方案不能被替换。 */
  private isLockedStatus(status: string | null): boolean {
    return (
      status === 'READY' || status === 'DELIVERED' || status === 'REMOVED'
    );
  }

  /**
   * 同订单里可以拿来沿用的那一份方案（按槽位顺序取第一份）。
   *
   * 判定“已经定下来”的两个条件满足其一即可：
   *   1. 点过「确认方案」（planConfirmedAt 有值）；
   *   2. 这份食谱已加入待提交或已交付（READY / DELIVERED）。
   *
   * 只看 1 不够：方案确认后又被修订时 planConfirmedAt 会被清空，
   * 但那时食谱往往已经定稿并加入待提交了（2026-11-29 线上实测：
   * 已就绪的上一份 planConfirmedAt 是空的，沿用入口因此不显示）。
   */
  private async findInheritableSiblingPlan(input: {
    draftId: string;
    orderId: string;
    dogId: string | null;
  }): Promise<ConfirmedPlanSource | null> {
    const slots = await this.prisma.orderRecipeDesign.findMany({
      where: {
        orderId: input.orderId,
        designDraftId: { not: input.draftId },
        // 已移除的份不能再当来源：它已经从这一单里拿掉了。
        status: { not: 'REMOVED' },
        ...(input.dogId ? { dogId: input.dogId } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
      select: {
        designDraftId: true,
        status: true,
        updatedAt: true,
        designDraft: { select: { name: true } },
      },
    });
    if (slots.length === 0) return null;

    // 每份只取“最近一次带方案的会话”：startedAt 倒序，先到先得。
    const sessions = await this.prisma.recipeDesignAgentSession.findMany({
      where: { designRecipeId: { in: slots.map((slot) => slot.designDraftId) } },
      orderBy: { startedAt: 'desc' },
      select: { designRecipeId: true, plan: true, planConfirmedAt: true },
    });
    const latestPlanByDraft = new Map<string, (typeof sessions)[number]>();
    for (const session of sessions) {
      if (latestPlanByDraft.has(session.designRecipeId)) continue;
      const plan = session.plan as unknown as AgentNutritionPlan | null;
      if (!plan || typeof plan !== 'object') continue;
      if (
        !Array.isArray(plan.constraints) ||
        !Array.isArray(plan.nonNutrient)
      ) {
        continue;
      }
      latestPlanByDraft.set(session.designRecipeId, session);
    }

    for (const slot of slots) {
      const session = latestPlanByDraft.get(slot.designDraftId);
      if (!session) continue;
      const finalized =
        slot.status === 'READY' || slot.status === 'DELIVERED';
      if (!session.planConfirmedAt && !finalized) continue;
      return {
        draftId: slot.designDraftId,
        name: slot.designDraft?.name ?? '未命名食谱',
        confirmedAt: (session.planConfirmedAt ?? slot.updatedAt).toISOString(),
        plan: session.plan as unknown as AgentNutritionPlan,
      };
    }
    return null;
  }

  /**
   * 库外食材新增后，按名称重新匹配原料库；不推进阶段、不写方案。
   * 只更新 selection 的 dataStatus / 原料 ID。
   */
  async rematchSelection(
    draftId: string,
    actor: RecipeAgentActor,
  ): Promise<AgentSelection> {
    await this.designer.getDraft(draftId, this.accessFor(actor));
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (!session.selection) {
      throw new BadRequestException('还没有提交选材候选');
    }
    const port = new RecipeDraftPort(
      this.designer,
      this.accessFor(actor),
      draftId,
    );
    const matched = await matchSelectionToLibrary(
      session.selection as unknown as AgentSelection,
      (input) => port.findFoods(input),
    );
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: session.id },
      data: { selection: matched as never },
    });
    return matched;
  }

  /**
   * 选材卡逐项勾选：只保留用户勾中的食材，不推进阶段。
   * 空清单拒绝；已确认后不能再改。
   */
  async updateSelectionItems(
    draftId: string,
    actor: RecipeAgentActor,
    itemNames: string[],
  ): Promise<AgentSelection> {
    await this.designer.getDraft(draftId, this.accessFor(actor));
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (session.phase !== 'SELECT' || session.selectionConfirmedAt) {
      throw new BadRequestException('当前不在选材确认阶段，不能修改选材清单');
    }
    if (!session.selection) {
      throw new BadRequestException('还没有提交选材候选');
    }
    const wanted = new Set(
      (Array.isArray(itemNames) ? itemNames : [])
        .map((name) => String(name).trim())
        .filter(Boolean),
    );
    if (wanted.size === 0) {
      throw new BadRequestException('至少要保留一条选材');
    }
    const selection = session.selection as unknown as AgentSelection;
    const items = (selection.items ?? []).filter((item) =>
      wanted.has(item.name),
    );
    if (items.length === 0) {
      throw new BadRequestException('选中的食材不在当前清单里');
    }
    const unavailable = items.filter(
      (item) => item.dataStatus !== 'AVAILABLE',
    );
    if (unavailable.length > 0) {
      throw new BadRequestException(
        `还有 ${unavailable.length} 项食材未匹配或营养档案不全（${unavailable
          .map((item) => item.name)
          .join('、')}），不能保存选中清单；请先让 AI 判断同物异名或补档案`,
      );
    }
    const updated: AgentSelection = {
      ...selection,
      items,
      confirmed: false,
    };
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: session.id },
      data: { selection: updated as never },
    });
    return updated;
  }

  /**
   * 补剂提案的人工决定：ACCEPT 才写入配方，DECLINE 只清掉提案。
   * 提案本身不写草稿，避免 AI 自行加补剂。
   *
   * 支持按条勾选：`itemIndexes` 不传 = 全部加入；传了只加勾中的。
   * 写入走 addItems（单事务），任何一条失败整批回滚。
   */
  async decideSupplementProposal(
    draftId: string,
    actor: RecipeAgentActor,
    decision: 'ACCEPT' | 'DECLINE',
    itemIndexes?: number[],
  ): Promise<{ accepted: number }> {
    const access = this.accessFor(actor);
    await this.designer.getDraft(draftId, access);
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) throw new NotFoundException('会话不存在');
    if (!session.supplementProposal) {
      throw new BadRequestException('没有待确认的补剂提案');
    }
    if (session.phase !== 'DESIGN') {
      throw new BadRequestException('补剂提案只能在配方编辑阶段处理');
    }
    /**
     * 用户已经替这一轮做了决定：还在跑的循环必须停。
     *
     * 2026-11-29 事故：循环还没退出时用户点了"不加"，状态被改成
     * WAITING_USER，循环却继续试算，占着草稿锁；之后所有消息 409。
     * 只在 active 里确实有这一轮时才标记 —— 否则 stop 标记会留到下一轮，
     * 让下一轮开场就退出。
     */
    if (this.active.has(draftId)) this.stopped.add(session.id);
    const proposal =
      session.supplementProposal as unknown as AgentSupplementProposal;
    if (decision === 'DECLINE') {
      await this.prisma.recipeDesignAgentSession.update({
        where: { id: session.id },
        data: {
          supplementProposal: Prisma.DbNull,
          status: 'WAITING_USER',
          endedAt: new Date(),
        },
      });
      await this.recordUserActionMessage(
        session.id,
        '暂不加入本次补剂提案。',
      );
      await this.appendMessage(session.id, 'ASSISTANT', '已忽略补剂提案。');
      return { accepted: 0 };
    }
    if (!Array.isArray(proposal.items) || proposal.items.length === 0) {
      throw new BadRequestException('补剂提案为空');
    }
    const selected = pickSupplementProposalItems(proposal.items, itemIndexes);
    const created = await this.designer.addItems(
      draftId,
      selected.map((item) => ({
        nutritionFoodId: item.nutritionFoodId,
        ...(item.ingredientId ? { ingredientId: item.ingredientId } : {}),
        weightG: item.weightG,
        supplementTargets: [
          {
            fieldPath: item.fieldPath,
            ...(item.unit ? { unit: item.unit } : {}),
          },
        ],
      })) as any,
      access,
    );
    const accepted = Array.isArray(created) ? created.length : selected.length;
    const skipped = proposal.items.length - accepted;
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: session.id },
      data: {
        supplementProposal: Prisma.DbNull,
        status: 'WAITING_USER',
        endedAt: new Date(),
      },
    });
    const selectedNames = selected.map((item) => item.name).join('、');
    await this.recordUserActionMessage(
      session.id,
      `确认加入补剂（${selectedNames}）。`,
    );
    await this.appendMessage(
      session.id,
      'ASSISTANT',
      `已按补剂提案加入 ${accepted} 项${
        skipped > 0 ? `（本次跳过 ${skipped} 项）` : ''
      }；请重新评估。`,
    );
    return { accepted };
  }

  private async confirmStage(
    draftId: string,
    actor: RecipeAgentActor,
    stage: 'PLAN' | 'SELECT',
    decision: 'APPROVE' | 'CONTINUE',
    itemNames?: string[],
  ): Promise<{ phase: AgentPhase }> {
    const access = this.accessFor(actor);
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    const flow: RecipeDesignFlow =
      draft?.series?.designMode === 'ORDER' ? 'ORDER' : 'CATALOG';
    const session = await this.prisma.recipeDesignAgentSession.findFirst({
      where: { designRecipeId: draftId },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) {
      throw new NotFoundException('会话不存在');
    }
    const current = session.phase as AgentPhase;
    if (decision === 'CONTINUE') {
      await this.prisma.recipeDesignAgentSession.update({
        where: { id: session.id },
        data: { status: 'WAITING_USER' },
      });
      return { phase: current };
    }

    // 确认动作和运行中的 Agent 串行：否则会用旧清单覆盖 AI 刚提交的新清单。
    // 只拦真正还在跑的这一轮；状态已写成等待用户、只剩 finally 释放锁时，
    // 仍交给 startOrQueue 排队，不把 409 抛给前端。
    if (this.active.has(draftId) && session.status === 'RUNNING') {
      throw new ConflictException('AI 正在运行，请等这一轮结束后再确认');
    }

    if (stage === 'PLAN') {
      if (!session.plan) {
        throw new BadRequestException('还没有提交营养方案');
      }
      const storedPlanForStage = session.plan as unknown as AgentNutritionPlan;
      if (
        !session.planConfirmedAt &&
        storedPlanForStage?.pendingRevision &&
        !hasFormalPlanContent(storedPlanForStage)
      ) {
        throw new BadRequestException(
          '当前营养方案正在修订对比确认中，请在顶部「营养方案修订待确认」卡片点击「确认覆盖更新」或「取消」',
        );
      }
      if (current !== 'PLAN' && current !== 'SELECT' && current !== 'DESIGN') {
        throw new BadRequestException('当前不在方案确认阶段');
      }
      // 已确认过就不要再起一轮，避免重复点按钮产生重复运行。
      if (session.planConfirmedAt && current !== 'PLAN') {
        return { phase: current };
      }
      // 有尚未回答的 ask 提问时，禁止跳过确认直接开始配比。
      if (this.prisma.recipeDesignAgentMessage?.findMany) {
        const recentMessages =
          await this.prisma.recipeDesignAgentMessage.findMany({
            where: {
              sessionId: session.id,
              OR: [{ role: 'USER' }, { role: 'TOOL', toolName: 'ask' }],
            },
            orderBy: { seq: 'asc' },
            select: { role: true, toolName: true },
          });
        if (hasUnansweredAskAfterLastUser(recentMessages)) {
          throw new BadRequestException(
            '还有待确认问题尚未回答，请先完成选择后再确认方案',
          );
        }
      }

      if (flow === 'ORDER') {
        let dogContextSnapshot: Record<string, any> | undefined;
        try {
          const ctx = await this.designer.getAgentDesignContext(draftId, access);
          dogContextSnapshot = buildDogContextSnapshot(ctx);
        } catch {
          dogContextSnapshot = undefined;
        }
        const nextPhase: AgentPhase = current === 'PLAN' ? 'DESIGN' : current;
        const hasDraftItems =
          Array.isArray(draft?.items) && draft.items.length > 0;
        await this.prisma.recipeDesignAgentSession.update({
          where: { id: session.id },
          data: {
            planConfirmedAt: new Date(),
            phase: nextPhase,
            ...(current === 'PLAN' ? { designStage: 'FOOD' } : {}),
            ...(dogContextSnapshot
              ? { dogContextSnapshot: dogContextSnapshot as never }
              : {}),
            status: 'WAITING_USER',
          },
        });
        await this.invalidateDraftNutritionReport(draftId);
        await this.recordUserActionMessage(
          session.id,
          current === 'PLAN'
            ? '已确认营养方案，开始配比。'
            : '已重新确认营养方案。',
        );
        const startMessage =
          current !== 'PLAN'
            ? '方案已确认。请按新方案核对当前配方与热密/宏量，必要时用 edit_recipe 调整；不要重造方案。'
            : hasDraftItems
              ? '方案已确认，直接进入食材与宏量阶段（FOOD，跳过选材）。检测到当前草稿已有配方原料，请优先检查现有配方热密与宏量构成（蛋白/脂肪/纤维/碳水），以保留、微调克数或局部替换为主；只使用 preview_macros 和 edit_recipe，达标后调用 finish_food_stage。'
              : '方案已确认，直接进入食材与宏量阶段（FOOD，跳过选材）。当前草稿为空，请先调用 read_dog_recipe_history（及同单 read_order_recipes）查看该狗狗历史食谱，严格执行「硬避最近 1 次 + 软轮换最近 3 份不同食谱 + 4 步降级兜底」原则（即使只指定沿用主蛋白，其余内脏、水产、谷物、根茎、蔬菜、菌藻、油脂仍须优先换新，严禁整套照搬上次食谱；食用盐等功能性刚需豁免），结合 11 大食材类别多样性框架选择可用食材，先用 preview_macros（最多连续 2 次）核算热量与宏量后用 edit_recipe 写入草稿，达标后调用 finish_food_stage 解锁补剂阶段。';
        await this.startOrQueue({
          draftId,
          actor,
          silent: true,
          message: startMessage,
        });
        return { phase: nextPhase };
      }

      // 产品线（CATALOG）同步升级为两段式柔性流程：确认方案后直接进入 DESIGN / FOOD 阶段（跳过硬锁选材卡）。
      const nextPhase: AgentPhase = current === 'PLAN' ? 'DESIGN' : current;
      const hasDraftItems =
        Array.isArray(draft?.items) && draft.items.length > 0;
      await this.prisma.recipeDesignAgentSession.update({
        where: { id: session.id },
        data: {
          planConfirmedAt: new Date(),
          phase: nextPhase,
          ...(current === 'PLAN' ? { designStage: 'FOOD' } : {}),
          status: 'WAITING_USER',
        },
      });
      await this.invalidateDraftNutritionReport(draftId);
      await this.recordUserActionMessage(
        session.id,
        current === 'PLAN'
          ? '已确认营养方案，开始配比。'
          : '已重新确认营养方案。',
      );
      const catalogStartMessage =
        current !== 'PLAN'
          ? '方案已确认。请按新方案核对当前配方与热密/宏量，必要时用 edit_recipe 调整；不要重造方案。'
          : hasDraftItems
            ? '方案已确认，直接进入产品线食材与宏量阶段（FOOD）。检测到当前草稿已有配方原料（如从推荐样板阶段复制而来），请先读 read_draft 与 read_series_stages，尽量保持同系列主食材骨架一致、改动最少，优先微调克数或局部替换来满足本阶段热密与宏量目标；达标后同一轮立即调用 finish_food_stage 进入 SUPPLEMENT，使用 solve_supplements 求解补剂并 assess 全项达标后 finish（结构化说明选材思路、差异化取舍与补剂评估）。'
            : '方案已确认，直接进入产品线食材与宏量阶段（FOOD）。当前草稿为空，请先调用 read_series_stages 与 read_catalog_ingredient_stats 查看同系列推荐样板阶段与全产品线 11 大类差异化候选（结合 find_food / read_nutrition_profile 核对关键食材档案），直接用 edit_recipe 写入左侧配方表并用 preview_macros 调平宏量；达标后同一轮立即调用 finish_food_stage 进入 SUPPLEMENT，优先用 solve_supplements 求解补剂并 assess 全项达标后调用 finish（在总结中结构化说明选材思路、货架差异化避坑与补剂评估结果）。';
      await this.startOrQueue({
        draftId,
        actor,
        silent: true,
        message: catalogStartMessage,
      });
      return { phase: nextPhase };
    }

    if (current === 'DESIGN' && session.selectionConfirmedAt) {
      return { phase: 'DESIGN' };
    }
    if (current !== 'SELECT') {
      throw new BadRequestException('当前不在选材确认阶段');
    }
    // 方案改过之后必须先重新确认方案，否则会出现「方案待确认、配方已开做」。
    if (!session.planConfirmedAt) {
      throw new BadRequestException('请先重新确认营养方案，再确认选材');
    }
    if (!session.selection) {
      throw new BadRequestException('还没有提交选材候选');
    }
    const stored = session.selection as unknown as AgentSelection;
    const storedItems = Array.isArray(stored.items) ? stored.items : [];
    if (storedItems.length === 0) {
      throw new BadRequestException('至少要保留一条选材');
    }
    let selection = stored;
    if (Array.isArray(itemNames)) {
      const wanted = new Set(
        itemNames.map((name) => String(name).trim()).filter(Boolean),
      );
      if (wanted.size === 0) {
        throw new BadRequestException('至少要保留一条选材');
      }
      // 提交的名字必须都还在清单里；否则可能是页面上的旧清单，拒绝而不是静默缩小。
      const missing = [...wanted].filter(
        (name) => !storedItems.some((item) => item.name === name),
      );
      if (missing.length > 0) {
        throw new ConflictException('选材清单已更新，请刷新后重试');
      }
      // 勾选结果和确认一次落库：取消勾选不可用食材后，点一次就能进入配方。
      const items = storedItems.filter((item) => wanted.has(item.name));
      selection = {
        summary: `已确认 ${items.length} 项食材`,
        items,
      };
    }
    const unavailable = (selection.items ?? []).filter(
      (item) => item.dataStatus !== 'AVAILABLE',
    );
    if (unavailable.length > 0) {
      throw new BadRequestException(
        `选材清单还有 ${unavailable.length} 项未匹配或营养档案不全（${unavailable
          .map((item) => item.name)
          .join('、')}），不能进入配方编辑；请先让 AI 判断同物异名或补档案`,
      );
    }
    const updated = await this.prisma.recipeDesignAgentSession.updateMany({
      where: {
        id: session.id,
        updatedAt: session.updatedAt,
        phase: 'SELECT',
        selectionConfirmedAt: null,
      },
      data: {
        ...(Array.isArray(itemNames) ? { selection: selection as never } : {}),
        phase: 'DESIGN',
        designStage: 'FOOD',
        selectionConfirmedAt: new Date(),
        status: 'WAITING_USER',
      },
    });
    if (updated.count === 0) {
      throw new ConflictException('选材清单已更新，请刷新后重试');
    }
    const confirmedNames = (selection.items ?? [])
      .map((item) => item.name)
      .join('、');
    await this.recordUserActionMessage(
      session.id,
      confirmedNames
        ? `已确认选材清单（${confirmedNames}），开始设计。`
        : '已确认选材清单，开始设计。',
    );
    await this.startOrQueue({
      draftId,
      actor,
      silent: true,
      message:
        '选材已确认。请进入配方编辑阶段：读取当前草稿，按已确认方案与选材编辑配方，并调用评估验证；不要改动已确认的方案约束。',
    });
    return { phase: 'DESIGN' };
  }

  /**
   * 阶段确认后的自动续跑。
   *
   * 极少数情况下草稿还有一次 run 没释放 active（状态已写成等待用户、但 finally
   * 还没执行）。这里不把 409 抛给前端，而是登记 pendingStageStart，等 active
   * 释放后由 launch.finally 起跑。
   */
  private async startOrQueue(input: {
    draftId: string;
    actor: RecipeAgentActor;
    message: string;
    silent?: boolean;
  }): Promise<void> {
    try {
      await this.start({ ...input, silent: input.silent ?? true });
    } catch (error) {
      if (error instanceof ConflictException) {
        this.pendingStageStart.set(input.draftId, {
          actor: input.actor,
          message: input.message,
        });
        return;
      }
      throw error;
    }
  }

  /** 人工停止。 */
  async stop(sessionId: string, actor: RecipeAgentActor): Promise<void> {
    const session = await this.prisma.recipeDesignAgentSession.findUnique({
      where: { id: sessionId },
    });
    if (!session) throw new NotFoundException('会话不存在');
    await this.designer.getDraft(session.designRecipeId, this.accessFor(actor));
    this.stopped.add(sessionId);
    await this.prisma.recipeDesignAgentSession.updateMany({
      where: { id: sessionId, status: { in: ['RUNNING', 'WAITING_USER'] } },
      data: { status: 'STOPPED', endedAt: new Date() },
    });
  }

  private launch(
    sessionId: string,
    draftId: string,
    actor: RecipeAgentActor,
    message: string,
    flow: RecipeDesignFlow,
    phase: AgentPhase,
    designStage: AgentDesignStage | null,
    catalogRouting: CatalogRoutingDecision | null = null,
  ): void {
    void this.run(
      sessionId,
      draftId,
      actor,
      message,
      flow,
      phase,
      designStage,
      catalogRouting,
    )
      .catch(async (error: unknown) => {
        await this.prisma.recipeDesignAgentSession
          .update({
            where: { id: sessionId },
            data: {
              status: 'FAILED',
              lastError: (error as Error)?.message?.slice(0, 500) ?? '运行失败',
              endedAt: new Date(),
            },
          })
          .catch(() => undefined);
      })
      .finally(async () => {
        await this.finalizeRunSnapshot(sessionId, draftId, actor);
        this.active.delete(draftId);
        this.stopped.delete(sessionId);
        const pending = this.pendingStageStart.get(draftId);
        if (pending) {
          this.pendingStageStart.delete(draftId);
          void this.start({
            draftId,
            actor: pending.actor,
            message: pending.message,
            silent: true,
          }).catch(async (error: unknown) => {
            await this.prisma.recipeDesignAgentSession
              .update({
                where: { id: sessionId },
                data: {
                  status: 'FAILED',
                  lastError:
                    (error as Error)?.message?.slice(0, 500) ??
                    '下一阶段启动失败',
                  endedAt: new Date(),
                },
              })
              .catch(() => undefined);
          });
        }
      });
  }

  /**
   * `finish` 之前补写设计思路（2026-11-29）。
   *
   * 只在订单绑定（ORDER）、还没有内容、且上线检查没有**配方相关**阻断时写。
   * 封面图 / 封面标题这类展示项不算阻断：Agent 传不了封面图，用整份 blockers
   * 当门槛的话正常订单流程永远写不出来（spec §7.1 / §5.3）。
   *
   * 第一次判断只是省一次 readiness 计算，真正决定写不写的是带
   * `countRecipeBlockers(...)` 的第二次判断。
   *
   * 任何失败只记日志：自动文案不能把「设计完成」弄失败，
   * 老板还能在上线检查里手写或用「重写」按钮补。
   */
  private async ensureDesignRationale(
    draftId: string,
    actor: RecipeAgentActor,
    flow: RecipeDesignFlow,
  ): Promise<void> {
    if (flow !== 'ORDER') return;
    try {
      const access = this.accessFor(actor);
      const draft = (await this.designer.getDraft(draftId, access)) as any;
      if (
        !shouldAutoWriteDesignRationale({
          designMode: draft.series?.designMode,
          existing: draft.designRationale,
          blockerCount: 0,
        })
      ) {
        return;
      }
      const readiness = await this.designer.getDraftLaunchReadiness(
        draftId,
        access,
      );
      if (
        !shouldAutoWriteDesignRationale({
          designMode: draft.series?.designMode,
          existing: draft.designRationale,
          blockerCount: countRecipeBlockers(readiness.blockers),
        })
      ) {
        return;
      }
      const result = await this.designRationale.generateForDraft(
        draftId,
        access,
      );
      /**
       * 生成要跑几秒到十几秒：这期间老板可能已经自己写好一版并保存了。
       * 写回前先重读一次，已有内容就不覆盖（与 finish 门槛的
       * 「不冲掉老板手改的版本」同一条原则）。
       */
      const latest = (await this.designer.getDraft(draftId, access)) as any;
      if (String(latest.designRationale ?? '').trim()) {
        return;
      }
      await this.designer.updateDraftPresentation(
        draftId,
        { designRationale: result.designRationale },
        access,
      );
    } catch (error) {
      this.logger.warn(
        `[agent] 设计思路自动生成失败：${(error as Error)?.message ?? String(error)}`,
      );
    }
  }

  private async run(
    sessionId: string,
    draftId: string,
    actor: RecipeAgentActor,
    message: string,
    flow: RecipeDesignFlow,
    phase: AgentPhase,
    designStage: AgentDesignStage | null = null,
    catalogRouting: CatalogRoutingDecision | null = null,
  ): Promise<void> {
    const startedAt = Date.now();
    const config = await this.resolveConfig(flow);
    const port = new RecipeDraftPort(
      this.designer!,
      this.accessFor(actor),
      draftId,
      flow,
      this.productionStepsService,
    );
    const catalog = new RecipeCatalogPort(
      this.prisma,
      this.resolveTaxonomyService(),
    );
    const draftMeta =
      flow === 'CATALOG' &&
      typeof this.prisma.designRecipe?.findUnique === 'function'
        ? await this.prisma.designRecipe.findUnique({
            where: { id: draftId },
            select: { seriesId: true },
          })
        : null;
    const seriesId = draftMeta?.seriesId ?? null;
    // 阶段白名单：ORDER 与 CATALOG 在 DESIGN 阶段统一按 designStage (FOOD / SUPPLEMENT) 动态切换工具。
    let activePhase: AgentPhase = phase;
    let activeCatalogRouting: CatalogRoutingDecision | null = catalogRouting;
    let activeDesignStage: AgentDesignStage | undefined =
      activePhase === 'DESIGN' ? (designStage ?? 'FOOD') : undefined;
    let tools = toolsForPhase(activePhase, flow, activeDesignStage, {
      catalogScenario: activeCatalogRouting?.scenario,
    });

    /**
     * 本段草稿里是否已经有食材。
     *
     * 空草稿上试算没有意义，也补不上任何缺口。2026-11-30 线上：草稿 0 项，
     * 模型照样试算了 193 次，一次都没写。
     */
    const draftBefore = await port.readDraft();
    let itemsInDraft = draftBefore.items.length;
    /** 连续试算、但一次都没落地的次数。 */
    let previewsSinceEdit = 0;
    /** 方案讨论阶段（PLAN）本轮已执行的只读宏量试算次数。 */
    let planMacroPreviews = 0;
    /** 空草稿上被拒绝的试算次数；连着来第二次就强制先写。 */
    let emptyPreviewRejections = 0;
    /** 到上限就强制先把配比写进草稿，而不是继续试算。 */
    let forceEditRecipe = false;

    let messages = await this.buildMessages(
      sessionId,
      message,
      phase,
      flow,
      activeDesignStage,
      catalogRouting,
    );
    let toolCalls = 0;
    let editsSinceAssess = 0;
    let lastGapSignature: string | null = null;
    let sameGapCount = 0;
    let lastAssessHadGaps = false;
    let reopenFoodStageCount = 0;
    let thinkingFallbackDisabled = false;
    let thinkingFallbackCount = 0;
    let selectionRepairAttempts = 0;
    /** 方案阶段如果模型仍把「待确认」写进 rationale，最多拦截纠偏一次。 */
    let planPendingQuestionRepairs = 0;
    let hasAnsweredAskInPlan = false;
    if (phase === 'PLAN' && this.prisma.recipeDesignAgentMessage?.findMany) {
      const askTimeline = await this.prisma.recipeDesignAgentMessage.findMany({
        where: {
          sessionId,
          OR: [{ role: 'USER' }, { role: 'TOOL', toolName: 'ask' }],
        },
        orderBy: { seq: 'asc' },
        select: { role: true, toolName: true },
      });
      hasAnsweredAskInPlan = hasAnsweredAskInSession(askTimeline);
    }
    /** 同一份试算反复出现就熔断（2026-11-29：试算空转 277 次）。 */
    const previewGuard = new NoProgressGuard(MAX_REPEATED_PREVIEWS);
    const verifiedCitationIds = new Set<string>();
    const verifiedAcademicUrls = new Set<string>();
    const sessionGroundingMessages: SessionGroundingMessage[] = [];
    if (this.prisma.recipeDesignAgentMessage?.findMany) {
      const priorGroundingRows =
        (await this.prisma.recipeDesignAgentMessage.findMany({
          where: {
            sessionId,
            OR: [
              { role: 'USER' },
              {
                role: 'TOOL',
                toolName: {
                  in: [
                    'ask',
                    'kb_find',
                    'kb_read',
                    'academic_web_search',
                    'academic_web_read',
                  ],
                },
              },
            ],
          },
          orderBy: { seq: 'asc' },
          select: {
            role: true,
            content: true,
            toolName: true,
            toolArgs: true,
            toolResult: true,
          },
        })) ?? [];
      for (const row of priorGroundingRows) {
        sessionGroundingMessages.push(row as SessionGroundingMessage);
      }
      for (const id of collectSessionKnowledgeCitationIds(
        sessionGroundingMessages,
      )) {
        verifiedCitationIds.add(id);
      }
      for (const row of sessionGroundingMessages) {
        const priorToolName = row.toolName;
        const rawToolResult = row.toolResult;
        const payload =
          rawToolResult &&
          typeof rawToolResult === 'object' &&
          'ok' in rawToolResult
            ? (rawToolResult as { ok?: boolean; data?: unknown }).ok
              ? (rawToolResult as { data?: unknown }).data
              : null
            : rawToolResult;
        if (typeof priorToolName === 'string' && payload) {
          for (const url of collectVerifiedAcademicUrls(
            priorToolName,
            payload,
          )) {
            verifiedAcademicUrls.add(url);
          }
        }
      }
    }
    const trimmedRunUserMessage = String(message ?? '').trim();
    if (trimmedRunUserMessage) {
      const lastUserRow = [...sessionGroundingMessages]
        .reverse()
        .find((m) => String(m.role ?? '').toUpperCase() === 'USER');
      if (lastUserRow?.content?.trim() !== trimmedRunUserMessage) {
        sessionGroundingMessages.push({
          role: 'USER',
          content: trimmedRunUserMessage,
        });
      }
    }
    /**
     * 每次运行的第一轮强制读设计上下文。
     *
     * 只靠提示词说“先读”不可靠；工具选择策略是接口能力，
     * 第一轮指定 read_design_context，之后恢复 auto。
     */
    let firstModelCall = true;
    /** 方案/选材阶段在预算快用完时，强制提交方案/选材/起手卡。 */
    let forceProposeTool:
      | 'propose_plan'
      | 'propose_selection'
      | 'propose_catalog_starter'
      | null = null;
    /** 连续 0 命中到 5 次时，强制先问用户，而不是硬交方案。 */
    let forceAsk = false;
    /** 已经 0 命中的查询 key：同一条不再执行。 */
    const zeroHitQueries = new Set<string>();
    let consecutiveZeroHits = 0;
    let zeroHitNudged = false;
    /** 同一次运行内对相同 find_food 条件的检索计数 & 连续纯检索刹车。 */
    const findFoodCounts = new Map<string, number>();
    let consecutiveReadOnlySearches = 0;
    /** 首次读到的本单档案，强制提交方案时作为干净上下文的一部分。 */
    let designContextJson: string | null = null;
    /** 首次读到的原始本单档案对象引用（不截断 JSON，供独立审稿服务精炼摘要消费）。 */
    let designContextData: unknown = null;
    const planRow = await this.prisma.recipeDesignAgentSession.findUnique({
      where: { id: sessionId },
      select: {
        plan: true,
        planConfirmedAt: true,
        workingTargets: true,
        citationAudit: true,
      },
    });
    const rawStoredPlan = planRow?.plan as AgentNutritionPlan | null;
    let currentPlan: AgentNutritionPlan | null = rawStoredPlan
      ? cleanPlanSnapshot(rawStoredPlan)
      : null;
    let currentCitationAudit: CitationAudit | null =
      ((planRow as any)?.citationAudit as CitationAudit | null) ?? null;
    let hasConfirmedPlan = Boolean(planRow?.planConfirmedAt);
    let currentWorkingTargets: AgentPlanConstraint[] = Array.isArray(
      (planRow as any)?.workingTargets,
    )
      ? ((planRow as any).workingTargets as AgentPlanConstraint[])
      : [];
    const maxRunMsForFlow = MAX_RUN_MS_ORDER;
    const maxToolCallsForFlow = MAX_TOOL_CALLS_ORDER;
    let phaseMaxToolCalls =
      activePhase === 'DESIGN' ? maxToolCallsForFlow : PHASE_TOOL_BUDGET[activePhase];
    /** 健康档案附件只在本次运行注入一次，避免模型重读时重复计费。 */
    let designContextImagesInjected = false;

    while (true) {
      if (this.stopped.has(sessionId)) return;
      if (Date.now() - startedAt > maxRunMsForFlow) {
        await this.fail(sessionId, '超过运行时长上限');
        return;
      }

      // 调模型前先检查工具消息顺序：assistant(tool_calls) 后必须紧跟全部 tool 消息。
      // 图片消息一律排在本轮所有 tool 消息之后，否则供应商会直接判 400。
      const orderViolation = findToolMessageOrderViolation(messages);
      if (orderViolation) {
        await this.fail(sessionId, `消息顺序错误：${orderViolation}`);
        return;
      }

      const isFirstModelCall = firstModelCall;
      let forcedTool = isFirstModelCall
        ? 'read_design_context'
        : forceAsk
          ? 'ask'
          : forceEditRecipe
            ? 'edit_recipe'
            : forceProposeTool;
      // 防止盲改：连续改配方 20 次还没评估，先强制跑一次（FOOD 阶段不可调用 assess）。
      if (
        !forcedTool &&
        activePhase === 'DESIGN' &&
        activeDesignStage !== 'FOOD' &&
        editsSinceAssess >= MAX_EDITS_BETWEEN_ASSESS
      ) {
        forcedTool = 'assess';
      }
      // 强制工具选择时先不开思考：首轮 read_design_context / 强制评估都是
      // 机械动作，不需要推理，也能绕开“thinking + tool_choice”不兼容的网关。
      const thinkingEnabled =
        !thinkingFallbackDisabled &&
        !forcedTool &&
        shouldEnableThinking(
          activePhase,
          toolCalls,
          lastAssessHadGaps,
          editsSinceAssess,
        );
      const callModel = (forcedTool: string | null) =>
        callDeepSeekTools({
          baseUrl: config.baseUrl,
          model: config.model,
          apiKey: config.apiKey,
          requestTimeoutMs: thinkingEnabled
            ? Math.max(config.requestTimeoutMs, 300_000)
            : config.requestTimeoutMs,
          messages,
          tools: toolsForForcedCall(tools, forcedTool),
          thinking: thinkingEnabled ? 'enabled' : 'disabled',
          toolChoice: forcedTool
            ? { type: 'function', function: { name: forcedTool } }
            : 'auto',
        });
      let response: DeepSeekToolsResult;
      try {
        response = await callModel(forcedTool);
      } catch (error) {
        if (!hasImageContent(messages)) {
          throw error;
        }
        // 不是所有模型/网关都接受 image_url content。保留页文本，
        // 去掉页图后重试一次；再失败才交给上层标记运行失败。
        this.logger.warn(
          `模型调用失败，去掉页图后重试一次：${(error as Error)?.message ?? String(error)}`,
        );
        messages = stripImageContent(messages);
        response = await callModel(forcedTool);
      }

      if (response.thinkingFallback) {
        thinkingFallbackCount += 1;
        const reason = response.thinkingFallbackReason ?? 'HTTP 400';
        const lockPermanent =
          isPermanentThinkingUnsupported(reason) || thinkingFallbackCount >= 2;
        if (lockPermanent) {
          thinkingFallbackDisabled = true;
        }
        const warnText = lockPermanent
          ? `思考模式第 ${thinkingFallbackCount} 次被供应商拒绝，已锁定关闭思考（原因：${reason}）`
          : `思考模式偶发被供应商拒绝，本轮已降级重试（第 ${thinkingFallbackCount} 次，下一轮继续尝试开启；原因：${reason}）`;
        this.logger.warn(warnText);
        await this.appendMessage(sessionId, 'TOOL', warnText, {
          toolName: 'thinking_fallback',
          toolResult: {
            ok: false,
            fallbackCount: thinkingFallbackCount,
            locked: lockPermanent,
            reason,
          },
        });
      }

      if (forcedTool) {
        const called = (response.toolCalls ?? []).some(
          (call) => call.function.name === forcedTool,
        );
        if (!called) {
          // 强制失败：再给一次机会；仍不调用就终止。
          this.logger.warn(`未调用强制工具 ${forcedTool}，重试一次`);
          response = await callModel(forcedTool);
          const retried = (response.toolCalls ?? []).some(
            (call) => call.function.name === forcedTool,
          );
          if (!retried) {
            if (forcedTool === 'propose_plan') {
              // 历史里全是 tool_calls 时，模型会无视 tool_choice 继续调 kb_find。
              // 换一份“档案 + 证据摘录”的干净上下文，再强制一次。
              const fallback = await this.callPlanSynthesis({
                sessionId,
                config,
                phase: activePhase,
                flow,
                userMessage: message,
                designContextJson,
                messages,
              });
              if (fallback) {
                response = fallback;
              } else {
                await this.appendMessage(
                  sessionId,
                  'ASSISTANT',
                  '方案还没整理好，我先停在这里。请回复“继续整理方案”，或指出要先查的点。',
                );
                await this.markWaiting(sessionId);
                return;
              }
            } else if (forcedTool === 'ask') {
              await this.appendMessage(
                sessionId,
                'ASSISTANT',
                '连续检索没有结果，我先停在这里。请换一个关键词、指定文档，或告诉我下一步。',
              );
              await this.markWaiting(sessionId);
              return;
            } else if (forcedTool === 'assess') {
              /**
               * 模型两次都没执行强制评估：不要弹一条“模型未调用 assess”的
               * 红字把用户挡在外面。服务端替它跑一次，把缺口说清楚，
               * 然后交回用户决定下一步。
               */
              let assessmentText = '';
              try {
                const summary = await port.assess();
                if (summary.isCompliant) {
                  assessmentText = '当前配方评估已达标。';
                } else {
                  const gaps = summary.gaps
                    .slice(0, 5)
                    .map((gap) => {
                      const unit = gap.unit ? ` ${gap.unit}` : '';
                      const actual =
                        gap.value == null ? '未知' : `${gap.value}${unit}`;
                      return `${gap.label} ${actual}（目标 ${gap.min ?? '?'}–${gap.max ?? '?'}${unit}）`;
                    })
                    .join('；');
                  assessmentText = `当前未达标，主要缺口：${gaps || '见评估面板'}。`;
                }
              } catch (error) {
                assessmentText = `自动评估失败：${(error as Error)?.message ?? String(error)}。请手动重跑一次评估。`;
              }
              await this.appendMessage(
                sessionId,
                'ASSISTANT',
                `连续修改 ${MAX_EDITS_BETWEEN_ASSESS} 次还没有评估，我先停在这里，并替你跑了一次评估：${assessmentText}请确认后回复“继续”，或直接告诉我下一处要改什么。`,
              );
              await this.markWaiting(sessionId);
              return;
            } else if (forcedTool === 'edit_recipe') {
              // 连续两次都没写进草稿：别再假装能自动落地，交回用户。
              await this.appendMessage(
                sessionId,
                'ASSISTANT',
                '我没能把食材写进配方，先停在这里。请直接把食材和克数发给我，或告诉我先写哪几项。',
              );
              await this.markWaiting(sessionId);
              return;
            } else if (forcedTool === 'propose_selection') {
              // 与方案阶段同理：长工具历史会让模型无视 tool_choice。
              const fallback = await this.callSelectionSynthesis({
                sessionId,
                config,
                phase: activePhase,
                userMessage: message,
                designContextJson,
                messages,
              });
              if (fallback) {
                response = fallback;
              } else {
                await this.appendMessage(
                  sessionId,
                  'ASSISTANT',
                  '选材还没整理好，我先停在这里。请回复“继续整理选材”，或指出要先确认的食材。',
                );
                await this.markWaiting(sessionId);
                return;
              }
            } else if (forcedTool === 'propose_catalog_starter') {
              await this.appendMessage(
                sessionId,
                'ASSISTANT',
                '起手差异化食材提案还没整理好，我先停在这里。请回复“继续规划起手食材”，或直接告诉我你想用的核心食材或定位。',
              );
              await this.markWaiting(sessionId);
              return;
            } else {
              throw new Error(`模型未调用 ${forcedTool}`);
            }
          }
        }
        if (isFirstModelCall) {
          firstModelCall = false;
        } else if (forcedTool === 'ask') {
          forceAsk = false;
        } else {
          forceProposeTool = null;
        }
      }

      await this.recordUsage(
        sessionId,
        response.usage?.promptTokens ?? 0,
        response.usage?.completionTokens ?? 0,
      );
      if (this.stopped.has(sessionId)) return;

      const calls = response.toolCalls ?? [];
      if (calls.length === 0) {
        if (response.content) {
          const finalContent = redactDrugDoses(response.content).text;
          await this.appendMessage(sessionId, 'ASSISTANT', finalContent);
        }
        await this.markWaiting(sessionId);
        return;
      }

      messages.push({
        role: 'assistant',
        content: response.content ?? null,
        tool_calls: calls,
        // 思考模式下每条带 tool_calls 的 assistant 都必须回传 string 类型 reasoning_content；
        // 关闭思考时由 callDeepSeekTools 在出站前剥离，避免强/弱思考轮次交替丢失字段。
        reasoning_content: response.reasoningContent ?? '',
      });
      // 方案/选材以卡片呈现；同一轮的说明文字不再写入消息，避免和卡片重复。
      const hasCardProposal = calls.some(
        (call) =>
          call.function.name === 'propose_plan' ||
          call.function.name === 'propose_selection' ||
          call.function.name === 'propose_catalog_starter',
      );
      if (response.content && !hasCardProposal) {
        await this.appendMessage(sessionId, 'ASSISTANT', response.content);
      }

      // 本轮所有调用的图片先收集，等全部 tool 消息写完后统一追加。
      // 原因：assistant(tool_calls) 之后必须紧跟**全部** tool 消息；
      // 在中间插一条 user 图片消息，下一轮请求会被供应商判 400
      //（2026-11-19 线上两次实测：kb_read 与 kb_find 并行时触发）。
      const turnImages: KnowledgePageImage[] = [];
      const turnContextImages: DesignContextImage[] = [];
      /** 零命中提示/强制提问要等本轮全部 tool 消息写完再插，避免破坏协议。 */
      let pendingZeroHitNudge: string | null = null;
      let pendingForceAsk = false;
      let pendingProposeRepair: string | null = null;
      let pendingSelectionRepair: string | null = null;
      let pendingEditNudge: string | null = null;
      let pendingStageTransitionPrompt: string | null = null;
      let pendingPlanRevisionNotice: string | null = null;

      for (const call of calls) {
        if (toolCalls >= phaseMaxToolCalls) {
          await this.fail(
            sessionId,
            `超过${activePhase === 'PLAN' ? '方案' : activePhase === 'SELECT' ? '选材' : '设计'}阶段工具调用上限（${phaseMaxToolCalls}）`,
          );
          return;
        }
        // ask 的问题先攒着，等工具结果落库后再写助手消息：
        // 顺序反了会出现"执行记录有、问题没显示"（2026-11-01 实测）。
        let pendingAsk: AgentAskPayload | null = null;
        const parsedArgs = safeParse(call.function.arguments);
        const findKey =
          call.function.name === 'kb_find' ? findQueryKey(parsedArgs) : null;
        const foodQueryKey =
          call.function.name === 'find_food'
            ? findFoodQueryKey(parsedArgs)
            : null;
        const duplicateFoodCount = foodQueryKey
          ? (findFoodCounts.get(foodQueryKey) ?? 0)
          : 0;
        // 2026-12-07：收尾项（命名 / 制作步骤 / 设计思路 / AI 封面）改为由营养师在「上线检查」手动触发，
        // 不再在 finish 时静默自动生成设计思路，避免未确认配方前先落文案。
        let outcome: ToolOutcome;
        let images: KnowledgePageImage[] = [];
        let contextImages: DesignContextImage[] = [];

        if (!tools.some((tool) => tool.function.name === call.function.name)) {
          outcome = fail(
            'TOOL_NOT_ALLOWED',
            `当前阶段或场景不允许调用工具 ${call.function.name}，请仅使用当前开放的工具继续执行。`,
          );
        } else if (
          shouldRejectEmptyDraftPreview({
            phase: activePhase,
            toolName: call.function.name,
            itemsInDraft,
          })
        ) {
          // 空草稿上试算没有意义：先把已确认清单写进配方。
          // 2026-11-30 线上：草稿 0 项，模型连试 193 次，配方一个字没写。
          outcome = fail(
            'PREVIEW_WITHOUT_ITEMS',
            '草稿里还没有食材，试算没有意义，也合不上任何缺口。请直接用 edit_recipe 把已确认的食材清单（含克数）写入配方，再评估。',
          );
          emptyPreviewRejections += 1;
          // 第一次只提醒（模型可能还要先查档案拿 id）；连着第二次才强制。
          if (emptyPreviewRejections >= 2) forceEditRecipe = true;
          pendingEditNudge =
            '草稿还是空的。请先调用 edit_recipe 把初始食材（含克数）写入配方，再用 preview_macros 检查热密与宏量。';
        } else if (
          shouldLimitPlanMacroPreview({
            phase: activePhase,
            toolName: call.function.name,
            planMacroPreviews,
          })
        ) {
          outcome = fail(
            'PLAN_PREVIEW_LIMIT',
            `方案讨论阶段本轮已完成 ${MAX_PLAN_MACRO_PREVIEWS} 次宏量试算，已足够支撑方向判断；请先直接向营养师说明当前分析与调整思路，或调用 ask / propose_plan，进入配方阶段后再细调克数。`,
          );
        } else if (findKey && zeroHitQueries.has(findKey)) {
          // 同一条查询已经 0 命中过：不再打后端，直接让模型换词。
          outcome = fail(
            'DUPLICATE_ZERO_HIT_QUERY',
            '这条查询之前 0 命中；请换更宽的词、去掉剂量/单位，或换文档，不要重复原查询。',
          );
          consecutiveZeroHits += 1;
        } else if (foodQueryKey && duplicateFoodCount >= 2) {
          // 同一轮里对相同关键词+类别查过 2 次，阻止第 3 次及之后的原地打转。
          findFoodCounts.set(foodQueryKey, duplicateFoodCount + 1);
          outcome = fail(
            'DUPLICATE_SEARCH',
            '本轮已多次查过相同原料条件，请直接复用前文查询结果，不要继续重复查库；新增/调重/删减补剂请优先调用 solve_supplements 或直接用 edit_recipe，仅结构性缺口再调用 reopen_food_stage。',
          );
        } else if (
          call.function.name === 'reopen_food_stage' &&
          reopenFoodStageCount >= MAX_REOPEN_FOOD_STAGE
        ) {
          outcome = fail(
            'REOPEN_FOOD_STAGE_LIMIT',
            `本轮已切回食材阶段 ${MAX_REOPEN_FOOD_STAGE} 次，已达到防空转上限；请留在 SUPPLEMENT 阶段调用 solve_supplements 或直接用 edit_recipe 调整补剂/盐/油脂，若确有结构性冲突无法解决请停下说明交由营养师处理。`,
          );
        } else {
          if (foodQueryKey) {
            findFoodCounts.set(foodQueryKey, duplicateFoodCount + 1);
          }
          const result = await this.runTool(
            port,
            catalog,
            this.knowledge,
            call,
            currentPlan,
            (ask) => {
              pendingAsk = ask;
            },
            activeDesignStage ?? null,
            seriesId,
            hasConfirmedPlan ||
              (activePhase === 'DESIGN' && Boolean(currentPlan)),
            currentWorkingTargets,
            verifiedAcademicUrls,
            actor.userId,
            activeCatalogRouting?.scenario ?? null,
          );
          outcome = result.outcome;
          images = result.images;
          contextImages = result.contextImages;
          // 同步收集本轮的检索/阅读/提问记录进全会话证据轨（用于硬底线核验与软核对）
          if (
            call.function.name === 'ask' ||
            call.function.name === 'kb_find' ||
            call.function.name === 'kb_read' ||
            call.function.name === 'academic_web_search' ||
            call.function.name === 'academic_web_read'
          ) {
            let parsedCallArgs: unknown = undefined;
            try {
              parsedCallArgs = call.function.arguments
                ? JSON.parse(call.function.arguments)
                : undefined;
            } catch {
              parsedCallArgs = undefined;
            }
            sessionGroundingMessages.push({
              role: 'TOOL',
              toolName: call.function.name,
              toolArgs: parsedCallArgs,
              toolResult: outcome,
            });
          }
          // 两条铁板硬底线（零误杀）：① 禁引实测读取失败（FAILED）的学术链接；② 营养师未发指令时禁编“营养师在本单对话中指定”
          if (
            outcome.ok &&
            (call.function.name === 'propose_plan' ||
              call.function.name === 'revise_plan' ||
              call.function.name === 'propose_catalog_starter')
          ) {
            const candidatePlan =
              call.function.name === 'propose_catalog_starter'
                ? ((outcome.data as { plan?: AgentNutritionPlan | null })
                    ?.plan ?? null)
                : (outcome.data as AgentNutritionPlan);
            if (candidatePlan) {
              try {
                const academicUrlStatusMap = collectAcademicUrlStatusMap(
                  sessionGroundingMessages,
                );
                assertNoFailedAcademicUrls(candidatePlan, academicUrlStatusMap);
                assertNoFabricatedNutritionistDirective(
                  candidatePlan,
                  sessionGroundingMessages,
                );
              } catch (guardError) {
                if (guardError instanceof AgentToolError) {
                  outcome = {
                    ok: false,
                    error: {
                      code: guardError.code,
                      message: guardError.message,
                    },
                  };
                } else {
                  throw guardError;
                }
              }
            }
          }
          // 方案阶段兜底：如果模型仍把未决的「待确认」问题写进方案 rationale，
          // 拦截一次让模型要么先走 ask 多步骤选择器问清，要么直接定案去掉「待确认」。
          if (
            !forcedTool &&
            outcome.ok &&
            planPendingQuestionRepairs < 1 &&
            ((activePhase === 'PLAN' && call.function.name === 'propose_plan') ||
              (activePhase === 'SELECT' &&
                call.function.name === 'propose_catalog_starter'))
          ) {
            const proposed =
              call.function.name === 'propose_catalog_starter'
                ? ((outcome.data as { plan?: AgentNutritionPlan | null })
                    ?.plan ?? null)
                : (outcome.data as AgentNutritionPlan);
            const pendingQuestions = extractRationalePendingQuestions(
              proposed?.rationale,
            );
            if (pendingQuestions.length > 0) {
              planPendingQuestionRepairs += 1;
              const preview = pendingQuestions.slice(0, 3).join('；');
              const retryTool = call.function.name;
              const guidance =
                hasAnsweredAskInPlan && call.function.name === 'propose_plan'
                  ? `你刚提交的方案理由里仍带有「待确认」问题（${preview}）。本会话方案阶段已经向用户确认过并收到回答，请不要再新增待确认问题；请结合已有信息直接定案、删掉「待确认」段落后重新调用 propose_plan。`
                  : `你刚提交的方案理由里仍带有「待确认」问题（${preview}）。请不要把未决问题塞进提案卡片：如果这些问题真的会影响营养方案方向或约束数值，请改用 ask 工具（用 questions 数组一次性给出 1–4 道带选项的选择题，前端会展示成多步骤选择器）等用户选完再提交方案；如果只是可自行决定的次要细节，请直接做出合理决定、删掉「待确认」段落后重新调用 ${retryTool}。`;
              outcome = {
                ok: false,
                error: {
                  code: 'PENDING_QUESTIONS_IN_PLAN',
                  message: guidance,
                },
              };
            }
          }
          if (
            outcome.ok &&
            (call.function.name === 'kb_find' ||
              call.function.name === 'kb_read')
          ) {
            for (const id of collectKnowledgeCitationIds(
              call.function.name,
              outcome.data,
            )) {
              verifiedCitationIds.add(id);
            }
          }
          if (
            outcome.ok &&
            (call.function.name === 'academic_web_search' ||
              call.function.name === 'academic_web_read')
          ) {
            for (const url of collectVerifiedAcademicUrls(
              call.function.name,
              outcome.data,
            )) {
              verifiedAcademicUrls.add(url);
            }
          }
          if (call.function.name === 'assess') {
            editsSinceAssess = 0;
          } else if (
            call.function.name === 'solve_supplements' &&
            outcome.ok &&
            (outcome.data as any)?.applied
          ) {
            editsSinceAssess = 0;
            itemsInDraft = (await port.readDraft()).items.length;
            if (itemsInDraft > 0) {
              previewsSinceEdit = 0;
              emptyPreviewRejections = 0;
              forceEditRecipe = false;
            }
          } else if (call.function.name === 'edit_recipe' && outcome.ok) {
            editsSinceAssess += 1;
            // 以草稿真实状态为准：可能只成功了一部分，也可能一项都没落。
            itemsInDraft = (await port.readDraft()).items.length;
            if (itemsInDraft > 0) {
              previewsSinceEdit = 0;
              emptyPreviewRejections = 0;
              forceEditRecipe = false;
            }
          }
          if (call.function.name === 'read_design_context' && outcome.ok) {
            designContextData = outcome.data;
            designContextJson = JSON.stringify(outcome.data).slice(0, 20000);
          }

          if (
            activePhase === 'PLAN' &&
            call.function.name === 'preview_macros'
          ) {
            planMacroPreviews += 1;
          }

          if (
            activePhase === 'DESIGN' &&
            (call.function.name === 'preview_assessment' ||
              call.function.name === 'preview_macros')
          ) {
            previewsSinceEdit += 1;
            if (
              shouldForceEditAfterPreview({
                phase: activePhase,
                toolName: call.function.name,
                previewsSinceEdit,
                maxPreviews: 2,
              })
            ) {
              // 扫克数不算进展：连续几次都只有试算，强制先落地。
              forceEditRecipe = true;
              pendingEditNudge = `已经试算 ${previewsSinceEdit} 次还没写进配方。现在必须先用 edit_recipe 把配比落地，再继续；不要继续扫克数。`;
            }
          }

          if (call.function.name === 'kb_find') {
            const hits = countFindHits(outcome);
            if (findKey && hits !== null) {
              consecutiveZeroHits = nextZeroHitStreak(
                consecutiveZeroHits,
                hits,
              );
              if (hits === 0) {
                zeroHitQueries.add(findKey);
              } else {
                zeroHitNudged = false;
              }
            }
          } else if (call.function.name === 'kb_read' && outcome.ok) {
            // 读到页说明有进展，连续 0 命中计数归零。
            consecutiveZeroHits = 0;
            zeroHitNudged = false;
          }
        }
        toolCalls += 1;

        if (
          call.function.name === 'find_food' ||
          call.function.name === 'read_nutrition_profile'
        ) {
          consecutiveReadOnlySearches += 1;
        } else if (
          call.function.name !== 'read_design_context' &&
          call.function.name !== 'read_draft' &&
          call.function.name !== 'read_order_recipes' &&
          call.function.name !== 'read_dog_recipe_history' &&
          call.function.name !== 'preview_macros'
        ) {
          consecutiveReadOnlySearches = 0;
        }

        if (consecutiveReadOnlySearches === 12 || consecutiveReadOnlySearches === 18) {
          pendingZeroHitNudge =
            activePhase === 'DESIGN' && activeDesignStage === 'SUPPLEMENT'
              ? '你已经连续检索超过 12 次却没有调整配方，请立刻行动：需要改蛋白/脂肪或替换主食材请马上调用 reopen_food_stage；新增或调整补剂请直接用 edit_recipe（新增须附带 supplementTargets），随后调用 assess 复核。'
              : '你已经连续检索超过 12 次却没有实质推进，请立刻基于已有信息修改配方、提交方案或向用户说明情况。';
        } else if (consecutiveReadOnlySearches >= 24) {
          pendingZeroHitNudge =
            '已连续检索 24 次仍无实质操作，请立刻停止检索，向用户汇报已查清的结果和具体卡点。';
          pendingForceAsk = true;
          consecutiveReadOnlySearches = 0;
        }

        await this.recordTool(sessionId, call, outcome);

        /**
         * 先把 tool 结果回填进本轮消息，再处理分支。
         *
         * 2026-11-24 线上事故：propose_selection 成功但清单里有 MISSING 时，
         * 下面会 `continue` 去修正清单；原先 tool 结果是在分支之后才 push，
         * 于是一条 assistant(tool_calls) 后面直接跟了 repair 的 system 提示，
         * 下一轮请求被判「仍有 1 个 tool 结果未回填」。
         *
         * 现在无论分支是继续、返回还是 continue，结果都已经回填；
         * 返回的分支不会再调模型，多一条 tool 消息没有副作用。
         */
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(outcome),
        });
        if (images.length > 0) {
          turnImages.push(...images);
        }
        if (contextImages.length > 0) {
          turnContextImages.push(...contextImages);
        }

        // 设计完成：只确认配方本身已完成，不在对话框里弹出收尾或交付引导。
        if (call.function.name === 'finish' && outcome.ok) {
          const finishData = outcome.data as {
            summary?: string;
          };
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: {
              status: 'COMPLETED',
              endedAt: new Date(),
              lastError: null,
            },
          });
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            `配方设计已完成：${finishData.summary ?? '配方与营养评估已更新'}。`,
          );
          return;
        }

        if (
          (call.function.name === 'propose_plan' ||
            call.function.name === 'revise_plan' ||
            call.function.name === 'propose_selection' ||
            call.function.name === 'propose_catalog_starter') &&
          !outcome.ok &&
          outcome.error?.code !== 'PENDING_QUESTIONS_IN_PLAN'
        ) {
          pendingProposeRepair =
            call.function.name === 'propose_catalog_starter'
              ? `${call.function.name} 校验失败（${outcome.error?.message ?? '参数不合法'}）：请只替换未命中库内有效 FOOD / 缺 VERIFIED 档案的食材或修正报错指出的约束字段与来源后重新提交；不要退回无效猜测。`
              : call.function.name === 'propose_selection'
                ? `${call.function.name} 校验失败（${outcome.error?.message ?? '参数不合法'}）：请仅修正被指出的食材条目后重新提交；不要无故重新检索。`
                : `${call.function.name} 校验失败（${outcome.error?.message ?? '参数不合法'}）：请仅针对上述报错修正对应字段、来源或设立依据，保留其余合理的临床约束与数值，不要随意删除合理约束，也不要无故重新检索。`;
        }

        // 用户明确要求重新选材：方案不变，回到选材阶段（仅 CATALOG）。
        if (
          flow === 'CATALOG' &&
          call.function.name === 'reopen_selection' &&
          outcome.ok
        ) {
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: {
              phase: 'SELECT',
              selection: Prisma.DbNull,
              selectionConfirmedAt: null,
              status: 'WAITING_USER',
              endedAt: new Date(),
            },
          });
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            '已回到选材阶段；正在重新生成食材清单，请稍候确认。',
          );
          // 当前 run 还占着 active；登记续跑，等 finally 释放后自动进入选材/起手阶段。
          this.pendingStageStart.set(draftId, {
            actor,
            message:
              '已按用户要求回到起手选材阶段。请按产品线定位与全盘频次重新提交 11 大类差异化食材，用 propose_catalog_starter 提交；不要列补剂。',
          });
          await this.markWaiting(sessionId);
          return;
        }

        // 产品线自动挂接需求分类：刷新内存子场景与模式标记
        if (call.function.name === 'set_series_taxonomy' && outcome.ok) {
          const taxData = outcome.data as {
            shelfContext?: SeriesShelfContext;
          };
          if (taxData?.shelfContext && activeCatalogRouting) {
            activeCatalogRouting = {
              ...activeCatalogRouting,
              subScenario:
                taxData.shelfContext.links.length > 0
                  ? '1B_HAS_TAXONOMY'
                  : '1A_EMPTY_TAXONOMY',
              catalogMode: taxData.shelfContext.hasHealthNeed
                ? 'SPECIAL'
                : 'ROUTINE',
            };
          }
          tools = toolsForPhase(activePhase, flow, activeDesignStage, {
            catalogScenario: activeCatalogRouting?.scenario,
          });
        }

        // 产品线常规主食确认定位：在同一次 run() 循环内无缝从 PLAN 切入 DESIGN / FOOD 一口气跑完。
        if (
          call.function.name === 'start_routine_catalog_design' &&
          outcome.ok
        ) {
          activePhase = 'DESIGN';
          activeDesignStage = 'FOOD';
          phaseMaxToolCalls = maxToolCallsForFlow;
          currentPlan = null;
          hasConfirmedPlan = false;
          if (activeCatalogRouting) {
            activeCatalogRouting = {
              ...activeCatalogRouting,
              phase: 'DESIGN',
              designStage: 'FOOD',
              catalogMode: 'ROUTINE',
            };
          }
          tools = toolsForPhase(activePhase, flow, activeDesignStage, {
            catalogScenario: activeCatalogRouting?.scenario,
          });
          previewsSinceEdit = 0;
          forceEditRecipe = false;
          forceProposeTool = null;
          findFoodCounts.clear();
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: {
              phase: 'DESIGN',
              designStage: 'FOOD',
              plan: Prisma.DbNull,
              planConfirmedAt: null,
              planSourceDraftId: null,
              citationAudit: Prisma.DbNull,
              status: 'RUNNING',
            },
          });
          await this.invalidateDraftNutritionReport(draftId);
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            '已核验无健康需求冲突，按 FEDIAF 通用标准为您直接进入配方设计并配齐补剂。',
          );
          pendingStageTransitionPrompt = [
            phaseSystemLine(activePhase, flow, activeDesignStage),
            loadSkillsForPhase(activePhase, flow, activeDesignStage),
            '现在已进入产品线配比阶段（FOOD）。请立即调用 read_catalog_ingredient_stats 查看全盘差异化候选与高频避坑榜（及同系列阶段信息），用 find_food / read_nutrition_profile 核对真实食材后直接用 edit_recipe 写入左侧配方表并调平宏量；宏量达标后同一轮立即调用 finish_food_stage 进入 SUPPLEMENT 配齐补剂、assess 全项达标后 finish（并在总结中结构化说明选材思路、货架差异化避坑与补剂评估结果）。',
          ]
            .filter(Boolean)
            .join('\n\n');
        }

        // 定制两段式：食材与宏量阶段通过 -> 切换至补剂与全项评估阶段，本轮继续执行。
        if (call.function.name === 'finish_food_stage' && outcome.ok) {
          activeDesignStage = 'SUPPLEMENT';
          tools = toolsForPhase(activePhase, flow, activeDesignStage, {
            catalogScenario: activeCatalogRouting?.scenario,
          });
          previewsSinceEdit = 0;
          forceEditRecipe = false;
          findFoodCounts.clear();
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: { designStage: 'SUPPLEMENT' },
          });
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            '食材与宏量阶段已达标，已进入补剂与完整评估阶段，正在运行全项营养评估。',
          );
          pendingStageTransitionPrompt = [
            phaseSystemLine(activePhase, flow, activeDesignStage),
            loadSkillsForPhase(activePhase, flow, activeDesignStage),
          ]
            .filter(Boolean)
            .join('\n\n');
        }

        // 定制两段式：需要调整主食材 -> 切回 FOOD 阶段，本轮继续执行。
        if (call.function.name === 'reopen_food_stage' && outcome.ok) {
          reopenFoodStageCount += 1;
          activeDesignStage = 'FOOD';
          tools = toolsForPhase(activePhase, flow, activeDesignStage, {
            catalogScenario: activeCatalogRouting?.scenario,
          });
          editsSinceAssess = 0;
          lastAssessHadGaps = false;
          findFoodCounts.clear();
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: { designStage: 'FOOD' },
          });
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            '已切回食材与宏量阶段（FOOD），继续微调主食材结构。',
          );
          pendingStageTransitionPrompt = [
            phaseSystemLine(activePhase, flow, activeDesignStage),
            loadSkillsForPhase(activePhase, flow, activeDesignStage),
          ]
            .filter(Boolean)
            .join('\n\n');
        }

        // 用户明确要求修改已确认方案：ORDER 与 CATALOG 在 DESIGN 阶段已有已确认方案时都不静默覆盖，先落 pendingRevision 供人工对比确认。
        if (call.function.name === 'revise_plan' && outcome.ok) {
          const proposedPlan = keepInheritedMarker({
            previous: currentPlan,
            next: outcome.data as AgentNutritionPlan,
          });
          const citationAudit = await this.buildPlanCitationAudit({
            plan: proposedPlan,
            verifiedCitationIds,
            sessionGroundingMessages,
            previousPlan: currentPlan,
            flow,
            designContext: designContextData,
            fallbackConfig: config,
          });
          if (
            activePhase === 'DESIGN' &&
            ((currentPlan && hasConfirmedPlan) || flow === 'CATALOG')
          ) {
            const isSentinelStart = Boolean(
              flow === 'CATALOG' &&
                (!currentPlan ||
                  (!hasConfirmedPlan && !hasFormalPlanContent(currentPlan))),
            );
            const basePlan: AgentNutritionPlan =
              currentPlan && !isSentinelStart
                ? currentPlan
                : {
                    summary: '常规通用（FEDIAF 通用标准）',
                    rationale: '当前按 FEDIAF 通用标准设计。',
                    constraints: [],
                    nonNutrient: [],
                  };
            const isolatedAudit = attachPendingRevisionAudit(
              currentCitationAudit,
              citationAudit,
            );
            await this.prisma.recipeDesignAgentSession.update({
              where: { id: sessionId },
              data: {
                ...pendingPlanRevisionUpdate(basePlan, proposedPlan),
                citationAudit: isolatedAudit as never,
              },
            });
            currentCitationAudit = isolatedAudit;
            await this.appendMessage(
              sessionId,
              'ASSISTANT',
              isSentinelStart
                ? '已生成特殊营养方案修订建议（尚未覆盖当前 FEDIAF 通用标准）。请查看上方改动对比，点击「确认覆盖更新」使其生效，或点击「取消，保留原方案」。'
                : '已生成营养方案修订建议（尚未覆盖当前已确认方案）。请查看上方改动对比，点击「确认覆盖更新」使其生效，或点击「取消，保留原方案」。',
            );
            return;
          } else if (activePhase === 'DESIGN') {
            currentPlan = proposedPlan;
            hasConfirmedPlan = true;
            currentCitationAudit = citationAudit;
            await this.prisma.recipeDesignAgentSession.update({
              where: { id: sessionId },
              data: {
                ...orderPlanRevisionUpdate(currentPlan),
                citationAudit: citationAudit as never,
              },
            });
            await this.invalidateDraftNutritionReport(draftId);
            await this.appendMessage(
              sessionId,
              'ASSISTANT',
              '方案已更新，评估标准已同步切换。',
            );
            pendingPlanRevisionNotice =
              '方案已更新，评估标准已同步切换。请基于新方案继续评估或调整当前配方。';
          } else {
            currentPlan = proposedPlan;
            currentCitationAudit = citationAudit;
            await this.prisma.recipeDesignAgentSession.update({
              where: { id: sessionId },
              data: {
                ...planRevisionUpdate(currentPlan),
                citationAudit: citationAudit as never,
              },
            });
            await this.appendMessage(
              sessionId,
              'ASSISTANT',
              '方案已按你的要求更新；请点“重新确认方案”，确认后继续核对现有配方。',
            );
            await this.markWaiting(sessionId);
            return;
          }
        }

        // 方案/选材提交：落库 + 暂停等用户确认。
        if (call.function.name === 'propose_plan' && outcome.ok) {
          const plan = keepInheritedMarker({
            previous: currentPlan,
            next: outcome.data as AgentNutritionPlan,
          });
          const citationAudit = await this.buildPlanCitationAudit({
            plan,
            verifiedCitationIds,
            sessionGroundingMessages,
            previousPlan: currentPlan,
            flow,
            designContext: designContextData,
            fallbackConfig: config,
          });
          currentCitationAudit = citationAudit;
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: {
              plan: plan as never,
              citationAudit: citationAudit as never,
              status: 'WAITING_USER',
              endedAt: new Date(),
            },
          });
          // 补一句回执：下一轮回灌历史时，模型才知道自己已经答过这一轮。
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            proposalReplyText('propose_plan', plan),
          );
          return;
        }
        if (call.function.name === 'propose_selection' && outcome.ok) {
          const selection = outcome.data as AgentSelection;
          // 阶段推进只认人工 confirmSelection；模型传的 confirmed 只作为提示，不改变阶段。
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: selectionSubmissionUpdate(selection),
          });
          const unavailable = selection.items.filter(
            (item) => item.dataStatus !== 'AVAILABLE',
          );
          if (unavailable.length > 0 && selectionRepairAttempts < 2) {
            selectionRepairAttempts += 1;
            pendingSelectionRepair =
              `选材清单里有 ${unavailable.length} 项未匹配或档案不全：` +
              `${unavailable.map((item) => `${item.name}（${item.dataStatus}）`).join('、')}。` +
              '请用 match_food_name 结合你的知识判断同物异名/标准名（例如鲭鱼/青花鱼、马铃薯/土豆），' +
              '确认后用库内标准名再次提交 propose_selection；不要用其他食材替代，也不要因为营养值改食材。' +
              '确实没有就保留 MISSING 并明确告诉用户。';
            continue;
          }
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            proposalReplyText('propose_selection', selection),
          );
          return;
        }

        if (call.function.name === 'propose_catalog_starter' && outcome.ok) {
          const data = outcome.data as {
            selection: CatalogStarterProposal;
            plan: AgentNutritionPlan | null;
          };
          const citationAudit = data.plan
            ? await this.buildPlanCitationAudit({
                plan: data.plan,
                verifiedCitationIds,
                sessionGroundingMessages,
                previousPlan: currentPlan,
                flow,
                designContext: designContextData,
                fallbackConfig: config,
              })
            : undefined;
          if (data.plan) {
            currentCitationAudit = citationAudit ?? null;
          } else if (!hasConfirmedPlan) {
            currentCitationAudit = null;
          }
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: {
              phase: 'SELECT',
              selection: data.selection as never,
              selectionConfirmedAt: null,
              ...(data.plan
                ? {
                    plan: data.plan as never,
                    planConfirmedAt: null,
                    planSourceDraftId: null,
                    citationAudit: citationAudit as never,
                  }
                : !hasConfirmedPlan
                  ? {
                      plan: Prisma.DbNull,
                      planConfirmedAt: null,
                      planSourceDraftId: null,
                      citationAudit: Prisma.DbNull,
                    }
                  : {}),
              status: 'WAITING_USER',
              endedAt: new Date(),
            },
          });
          const missingPriceNames = data.selection.items
            .filter((item) => item.missingPurchasePrice)
            .map((item) => item.name);
          const priceNote =
            missingPriceNames.length > 0
              ? ` 其中 ${missingPriceNames.join('、')} 暂缺采购价（二梯队候选，入仓前补价即可，不阻断开配）。`
              : '';
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            (data.selection.catalogMode === 'SPECIAL'
              ? `已生成「特殊营养约束 + 差异化食材」合并起手提案：${data.selection.summary}（约束 ${data.plan?.constraints.length ?? 0} 条 + 食材 ${data.selection.items.length} 项）。请查看上方提案卡片，满意后点击「确认约束并按这组开配」，如需调整直接回复即可。`
              : `已生成「差异化食材」起手提案：${data.selection.summary}（按 FEDIAF 通用标准，共 ${data.selection.items.length} 项食材）。请查看上方提案卡片，满意后点击「按这组食材开配」，如需替换直接回复即可。`) +
              priceNote,
          );
          return;
        }

        if (call.function.name === 'record_working_targets' && outcome.ok) {
          const data = outcome.data as {
            workingTargets: AgentPlanConstraint[];
          };
          currentWorkingTargets = data.workingTargets;
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: {
              workingTargets: currentWorkingTargets as never,
            },
          });
          await this.invalidateDraftNutritionReport(draftId);
        }

        if (call.function.name === 'propose_supplement' && outcome.ok) {
          await this.prisma.recipeDesignAgentSession.update({
            where: { id: sessionId },
            data: {
              supplementProposal: outcome.data as never,
              status: 'WAITING_USER',
              endedAt: new Date(),
            },
          });
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            proposalReplyText('propose_supplement', outcome.data),
          );
          return;
        }

        /**
         * 试算空转熔断：结果一模一样就说明配方没变，再算也白算。
         *
         * 2026-11-29：模型对同一份配方连续试算 277 次，每次 2.5 秒，
         * 直到上下文撑爆 HTTP 400；期间草稿锁一直被占着。
         */
        if (
          call.function.name === 'preview_assessment' ||
          call.function.name === 'preview_macros'
        ) {
          const fp =
            call.function.name === 'preview_macros'
              ? macroPreviewFingerprint(outcome)
              : previewFingerprint(outcome);
          if (previewGuard.hit(fp)) {
            const summary = outcome.ok
              ? `同一份试算我已经跑了 ${MAX_REPEATED_PREVIEWS} 次，结果完全一样：配方没变，再算也不会有新结论。`
              : `试算连续失败 ${MAX_REPEATED_PREVIEWS} 次，报错都一样，再试也是同一个结果。`;
            const nextStepHint =
              activePhase === 'PLAN'
                ? '请直接告诉我下一步讨论方向或方案约束。'
                : '请直接告诉我下一步改哪一项，或确认这版配方。';
            await this.appendMessage(
              sessionId,
              'ASSISTANT',
              `${summary}我先停在这里，避免继续空转。${nextStepHint}`,
            );
            await this.markWaiting(sessionId);
            return;
          }
        }

        // 读不到档案就不要在没有约束的情况下继续设计。
        if (call.function.name === 'read_design_context' && !outcome.ok) {
          await this.fail(
            sessionId,
            `读取本单设计上下文失败：${outcome.error?.message ?? '未知错误'}`,
          );
          return;
        }

        const progressAssessOutcome =
          call.function.name === 'assess'
            ? outcome
            : call.function.name === 'solve_supplements' &&
                outcome.ok &&
                (outcome.data as any)?.applied &&
                (outcome.data as any)?.assessment
              ? { ok: true as const, data: (outcome.data as any).assessment }
              : null;

        if (progressAssessOutcome) {
          const signature = assessmentGapSignature(progressAssessOutcome);
          lastAssessHadGaps = Boolean(
            signature && signature !== 'compliant',
          );
          if (signature === 'compliant') {
            lastGapSignature = null;
            sameGapCount = 0;
          } else if (signature) {
            if (signature === lastGapSignature) {
              sameGapCount += 1;
            } else {
              lastGapSignature = signature;
              sameGapCount = 1;
            }
            if (sameGapCount >= MAX_NO_PROGRESS_ASSESSMENTS) {
              const gaps = Array.isArray((progressAssessOutcome as any)?.data?.gaps)
                ? (progressAssessOutcome as any).data.gaps
                : [];
              const gapText = gaps
                .slice(0, 5)
                .map((gap: any) => {
                  const value =
                    gap.value === null || gap.value === undefined
                      ? '?'
                      : Number(gap.value).toFixed(2);
                  return `${gap.label ?? gap.key} ${value}${gap.unit ?? ''}（目标 ${gap.min ?? '?'}–${gap.max ?? '?'}${gap.unit ?? ''}）`;
                })
                .join('；');
              await this.appendMessage(
                sessionId,
                'ASSISTANT',
                `连续 ${MAX_NO_PROGRESS_ASSESSMENTS} 次评估没有实质进展，我先停止，避免继续空转。当前缺口：${gapText || '见评估结果'}。请把这份缺口和已经试过的调整交给营养师/用户确认，不要继续盲试。`,
              );
              await this.fail(sessionId, '连续3次评估无实质进展');
              return;
            }
          } else {
            lastGapSignature = null;
            sameGapCount = 0;
          }
        }

        if (pendingAsk) {
          await this.appendMessage(
            sessionId,
            'ASSISTANT',
            formatAskMessage(pendingAsk),
          );
          await this.markWaiting(sessionId);
          return;
        }

        if (
          call.function.name === 'kb_find' &&
          consecutiveZeroHits >= 3 &&
          !zeroHitNudged
        ) {
          pendingZeroHitNudge =
            '连续 3 次检索 0 命中：换更宽的词、去掉剂量/单位，或换文档；不要重复原查询。';
          zeroHitNudged = true;
        }
        if (
          consecutiveZeroHits >= 5 &&
          (activePhase === 'PLAN' || activePhase === 'SELECT')
        ) {
          pendingZeroHitNudge =
            '连续 5 次检索 0 命中：请把已经查到的内容和缺口告诉用户，并询问下一步；不要编造。';
          pendingForceAsk = true;
          consecutiveZeroHits = 0;
        }

        const nextForce = forceProposeToolFor(activePhase, toolCalls, flow);
        if (nextForce) {
          forceProposeTool = nextForce;
        }
      }

      // 全部 tool 消息写完后，再追加零命中提示/图片消息。
      if (pendingZeroHitNudge) {
        messages.push({ role: 'system', content: pendingZeroHitNudge });
      }
      if (pendingEditNudge) {
        messages.push({ role: 'system', content: pendingEditNudge });
      }
      if (pendingProposeRepair) {
        messages.push({ role: 'system', content: pendingProposeRepair });
      }
      if (pendingSelectionRepair) {
        messages.push({ role: 'system', content: pendingSelectionRepair });
      }
      if (pendingPlanRevisionNotice) {
        messages.push({ role: 'system', content: pendingPlanRevisionNotice });
      }
      if (pendingStageTransitionPrompt) {
        messages.push({
          role: 'system',
          content: pendingStageTransitionPrompt,
        });
      }
      if (pendingForceAsk) {
        forceAsk = true;
      }
      if (turnImages.length > 0) {
        messages.push(
          buildKnowledgeImageMessage(dedupeKnowledgeImages(turnImages)),
        );
      }
      if (turnContextImages.length > 0 && !designContextImagesInjected) {
        const uniqueContextImages = [
          ...new Map(
            turnContextImages.map((image) => [image.url, image]),
          ).values(),
        ];
        messages.push(buildDesignContextImageMessage(uniqueContextImages));
        designContextImagesInjected = true;
        this.logger.log(
          `注入本单健康档案附件 ${uniqueContextImages.length} 张`,
        );
      }
    }
  }

  /**
   * 强制提交方案失败时的兜底：用“档案 + 证据摘录 + 只给 propose_plan”的
   * 干净上下文再要一次。历史里全是 tool_calls 时，模型会无视 tool_choice。
   */
  private async callPlanSynthesis(input: {
    sessionId: string;
    config: {
      baseUrl: string;
      model: string;
      apiKey: string;
      requestTimeoutMs: number;
    };
    phase: AgentPhase;
    flow: RecipeDesignFlow;
    userMessage: string;
    designContextJson: string | null;
    messages: DeepSeekToolsMessage[];
  }): Promise<DeepSeekToolsResult | null> {
    try {
      const response = await callDeepSeekTools({
        baseUrl: input.config.baseUrl,
        model: input.config.model,
        apiKey: input.config.apiKey,
        requestTimeoutMs: input.config.requestTimeoutMs,
        messages: buildPlanSynthesisMessages({
          systemPrompt: buildSystemPrompt(),
          phaseLine: phaseSystemLine(input.phase, input.flow),
          userMessage: input.userMessage,
          designContextJson: input.designContextJson,
          evidenceDigest: buildEvidenceDigest(input.messages),
        }),
        tools: [PROPOSE_PLAN_TOOL],
        toolChoice: {
          type: 'function',
          function: { name: 'propose_plan' },
        },
        thinking: 'disabled',
        temperature: 0.2,
      });
      await this.recordUsage(
        input.sessionId,
        response.usage?.promptTokens ?? 0,
        response.usage?.completionTokens ?? 0,
      );
      const called = (response.toolCalls ?? []).some(
        (call) => call.function.name === 'propose_plan',
      );
      if (!called) {
        this.logger.warn('方案合成兜底仍未调用 propose_plan');
        return null;
      }
      return response;
    } catch (error) {
      this.logger.warn(
        `方案合成兜底失败：${(error as Error)?.message ?? String(error)}`,
      );
      return null;
    }
  }

  /**
   * 强制提交选材失败时的兜底：用“已确认方案 + 档案 + find_food 候选摘录”
   * 的干净上下文，只给 propose_selection，避免模型继续检索。
   */
  private async callSelectionSynthesis(input: {
    sessionId: string;
    config: {
      baseUrl: string;
      model: string;
      apiKey: string;
      requestTimeoutMs: number;
    };
    phase: AgentPhase;
    userMessage: string;
    designContextJson: string | null;
    messages: DeepSeekToolsMessage[];
  }): Promise<DeepSeekToolsResult | null> {
    try {
      const session = await this.prisma.recipeDesignAgentSession.findUnique({
        where: { id: input.sessionId },
        select: { plan: true },
      });
      if (!session?.plan) return null;
      const response = await callDeepSeekTools({
        baseUrl: input.config.baseUrl,
        model: input.config.model,
        apiKey: input.config.apiKey,
        requestTimeoutMs: input.config.requestTimeoutMs,
        messages: buildSelectionSynthesisMessages({
          systemPrompt: buildSystemPrompt(),
          phaseLine: phaseSystemLine(input.phase),
          userMessage: input.userMessage,
          planJson: JSON.stringify(session.plan),
          designContextJson: input.designContextJson,
          candidateDigest: buildFoodCandidateDigest(input.messages),
        }),
        tools: [PROPOSE_SELECTION_TOOL],
        toolChoice: {
          type: 'function',
          function: { name: 'propose_selection' },
        },
        thinking: 'disabled',
        temperature: 0.2,
      });
      await this.recordUsage(
        input.sessionId,
        response.usage?.promptTokens ?? 0,
        response.usage?.completionTokens ?? 0,
      );
      const called = (response.toolCalls ?? []).some(
        (call) => call.function.name === 'propose_selection',
      );
      if (!called) {
        this.logger.warn('选材合成兜底仍未调用 propose_selection');
        return null;
      }
      return response;
    } catch (error) {
      this.logger.warn(
        `选材合成兜底失败：${(error as Error)?.message ?? String(error)}`,
      );
      return null;
    }
  }

  private async runTool(
    port: RecipeDraftPort,
    catalog: RecipeCatalogPort,
    knowledge: KnowledgeGatewayService,
    call: DeepSeekToolCall,
    plan: AgentNutritionPlan | null,
    onAsk: (ask: AgentAskPayload) => void,
    designStage: AgentDesignStage | null = null,
    seriesId: string | null = null,
    hasConfirmedPlan = false,
    workingTargets: AgentPlanConstraint[] | null = null,
    verifiedAcademicUrls?: Set<string>,
    actorId?: string | null,
    catalogScenario: 1 | 2 | 3 | 4 | 5 | null = null,
  ): Promise<{
    outcome: ToolOutcome;
    images: KnowledgePageImage[];
    contextImages: DesignContextImage[];
  }> {
    let args: unknown = {};
    try {
      args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
    } catch {
      args = {};
    }
    const outcome = await executeTool(call.function.name, args, {
      port,
      catalog,
      knowledge,
      academicSearch: this.resolveAcademicSearch(),
      verifiedAcademicUrls,
      actorId: actorId ?? null,
      catalogScenario: catalogScenario ?? undefined,
      plan,
      hasConfirmedPlan,
      workingTargets,
      designStage,
      seriesId,
      flow: port.designMode,
      onAsk: (ask: AgentAskPayload) => onAsk(ask),
    });
    const readSplit = splitReadImages(call.function.name, outcome, {
      rawArgs: args,
    });
    const contextSplit = splitDesignContextImages(
      call.function.name,
      readSplit.outcome,
    );
    return {
      outcome: contextSplit.outcome,
      images: readSplit.images,
      contextImages: contextSplit.images,
    };
  }

  /**
   * 组装上下文：
   *   系统提示词（角色、边界、硬约束）
   *   最近的历史（只含用户与助手，不含工具结果）
   *   本轮用户输入
   *
   * 2026-11-19：去掉“本份食谱的目的”置顶与第三段流程说明。
   * 目的不该由第一句话钉死，改由首轮 read_design_context + 对话确认；
   * 流程规则合并进系统提示词。
   */
  private async buildMessages(
    sessionId: string,
    currentMessage: string,
    phase: AgentPhase,
    flow: RecipeDesignFlow,
    designStage?: AgentDesignStage,
    catalogRouting?: CatalogRoutingDecision | null,
  ): Promise<DeepSeekToolsMessage[]> {
    const rows = await this.prisma.recipeDesignAgentMessage.findMany({
      where: { sessionId, role: { in: ['USER', 'ASSISTANT'] } },
      orderBy: { seq: 'asc' },
    });

    // 普通输入的最后一条 USER 就是本轮输入，不重复放进历史；
    // 阶段确认后的 silent 续跑没有写 USER，历史要完整保留。
    const lastRow = rows[rows.length - 1];
    const historyRows =
      lastRow?.role === 'USER' && lastRow.content === currentMessage
        ? rows.slice(0, -1).slice(-HISTORY_MESSAGES)
        : rows.slice(-HISTORY_MESSAGES);

    const messages: DeepSeekToolsMessage[] = [
      { role: 'system', content: buildSystemPrompt() },
      {
        role: 'system',
        content: phaseSystemLine(phase, flow, designStage),
      },
    ];
    const skill = loadSkillsForPhase(phase, flow, designStage);
    if (skill) {
      messages.push({ role: 'system', content: skill });
    }
    const flowLine = flowSystemLine(flow);
    if (flowLine) {
      messages.push({ role: 'system', content: flowLine });
    }
    const sessionState = await this.prisma.recipeDesignAgentSession.findUnique({
      where: { id: sessionId },
      select: {
        plan: true,
        planConfirmedAt: true,
        selection: true,
        selectionConfirmedAt: true,
        supplementProposal: true,
        workingTargets: true,
        designStage: true,
      },
    });
    const effectiveDesignStage =
      designStage ??
      ((sessionState?.designStage as AgentDesignStage | null) ?? undefined);
    const storedSelection =
      (sessionState?.selection as unknown as CatalogStarterProposal | null) ??
      null;
    const effectiveCatalogMode: 'ROUTINE' | 'SPECIAL' | undefined =
      flow === 'CATALOG'
        ? storedSelection?.catalogMode === 'ROUTINE' ||
          storedSelection?.catalogMode === 'SPECIAL'
          ? storedSelection.catalogMode
          : catalogRouting?.catalogMode
        : undefined;
    messages.push(
      ...buildSessionStateMessages(
        {
          plan: (sessionState?.plan as unknown as AgentNutritionPlan) ?? null,
          planConfirmedAt: sessionState?.planConfirmedAt ?? null,
          selection:
            (sessionState?.selection as unknown as AgentSelection) ?? null,
          selectionConfirmedAt: sessionState?.selectionConfirmedAt ?? null,
          supplementProposal:
            (sessionState?.supplementProposal as unknown as AgentSupplementProposal) ??
            null,
          workingTargets:
            ((sessionState as any)?.workingTargets as
              | AgentPlanConstraint[]
              | null) ?? null,
          designStage: effectiveDesignStage ?? null,
        },
        {
          flow,
          phase,
          designStage: effectiveDesignStage,
          catalogMode: effectiveCatalogMode,
          subScenario: catalogRouting?.subScenario,
          crossFamilyPlanSource: catalogRouting?.crossFamilyPlanSource ?? null,
        },
      ),
    );
    if (phase === 'PLAN' && this.prisma.recipeDesignAgentMessage?.findMany) {
      const askTimeline = await this.prisma.recipeDesignAgentMessage.findMany({
        where: {
          sessionId,
          OR: [{ role: 'USER' }, { role: 'TOOL', toolName: 'ask' }],
        },
        orderBy: { seq: 'asc' },
        select: { role: true, toolName: true },
      });
      if (hasAnsweredAskInSession(askTimeline)) {
        messages.push({
          role: 'system',
          content:
            flow === 'CATALOG'
              ? catalogRouting?.scenario === 5
                ? '本会话在跨生命阶段安全门禁阶段已经通过 ask 完成了关键问题确认并收到用户回复。请严格基于当前目标生命阶段的 FEDIAF 基准调用 propose_plan 提交适配营养方案等待确认（严禁调用 set_series_taxonomy 或 start_routine_catalog_design），不要重复追问。'
                : '本会话在产品线规划阶段已经通过 ask 完成了关键方向或冲突确认并收到用户回复。请按老板确认的结果直接推进，不要重复追问：如需立项挂类或调整分类，先调用 set_series_taxonomy 同步系列分类；随后若为无健康需求冲突的常规日常主食，直接调用 start_routine_catalog_design 按 FEDIAF 通用标准一口气完成配比（不要弹 propose_plan 方案卡）；若含健康/功能需求或明确营养目标，先完成必要的知识库/学术检索核证后再调用 propose_plan 提交方案卡。'
              : '本会话在方案阶段已经通过 ask 完成了关键问题确认并收到用户回复。请直接结合用户回答调用 propose_plan 提交最终可确认的营养方案；除非用户本轮新回复引入了此前完全未出现的硬性矛盾，否则不要再次调用 ask，也不要在 rationale 末尾再写「待确认」或继续提问。',
        });
      }
    }
    for (const row of historyRows) {
      const mappedRole = row.role === 'USER' ? 'user' : 'assistant';
      const text = row.content ?? '';
      const prev = messages[messages.length - 1];
      if (prev && prev.role === mappedRole && typeof prev.content === 'string') {
        prev.content = `${prev.content}\n\n${text}`;
      } else {
        messages.push({
          role: mappedRole,
          content: text,
        });
      }
    }
    const tail = messages[messages.length - 1];
    if (tail && tail.role === 'user' && typeof tail.content === 'string') {
      tail.content = `${tail.content}\n\n${currentMessage}`;
    } else {
      messages.push({ role: 'user', content: currentMessage });
    }
    return messages;
  }

  /**
   * 记录人工确认按钮触发的用户动作气泡（对话历史完整留痕）。
   * 仅测试原型未挂载 message 表时静默跳过，避免破坏轻量单测桩。
   */
  private async recordUserActionMessage(
    sessionId: string,
    content: string,
  ): Promise<void> {
    const hasCustomMock =
      typeof this.appendMessage === 'function' &&
      this.appendMessage !== RecipeAgentService.prototype.appendMessage;
    const hasMessageStore = Boolean(
      this.prisma?.recipeDesignAgentMessage?.create,
    );
    if (!hasCustomMock && !hasMessageStore) return;
    await this.appendMessage(sessionId, 'USER', content);
  }

  private async appendMessage(
    sessionId: string,
    role: 'USER' | 'ASSISTANT' | 'TOOL',
    content: string,
    extra?: { toolName?: string; toolArgs?: unknown; toolResult?: unknown },
  ): Promise<void> {
    const count = await this.prisma.recipeDesignAgentMessage.count({
      where: { sessionId },
    });
    await this.prisma.recipeDesignAgentMessage.create({
      data: {
        sessionId,
        seq: count + 1,
        role,
        content,
        toolName: extra?.toolName ?? null,
        toolArgs: (extra?.toolArgs ?? null) as never,
        toolResult: (extra?.toolResult ?? null) as never,
      },
    });
  }

  private async recordTool(
    sessionId: string,
    call: DeepSeekToolCall,
    result: unknown,
  ): Promise<void> {
    const parsedArgs = safeParse(call.function.arguments);
    await this.appendMessage(sessionId, 'TOOL', JSON.stringify(result), {
      toolName: call.function.name,
      toolArgs: parsedArgs,
      toolResult: result,
    });
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: sessionId },
      data: { stepCount: { increment: 1 } },
    });
  }

  private async recordUsage(
    sessionId: string,
    promptTokens: number,
    completionTokens: number,
  ): Promise<void> {
    if (promptTokens === 0 && completionTokens === 0) return;
    await this.prisma.recipeDesignAgentSession.update({
      where: { id: sessionId },
      data: {
        promptTokens: { increment: promptTokens },
        completionTokens: { increment: completionTokens },
      },
    });
  }

  private async markWaiting(sessionId: string): Promise<void> {
    await this.prisma.recipeDesignAgentSession.updateMany({
      where: { id: sessionId, status: 'RUNNING' },
      data: { status: 'WAITING_USER', endedAt: new Date() },
    });
  }

  private async fail(sessionId: string, reason: string): Promise<void> {
    await this.prisma.recipeDesignAgentSession
      .update({
        where: { id: sessionId },
        data: { status: 'FAILED', lastError: reason, endedAt: new Date() },
      })
      .catch(() => undefined);
  }

  /**
   * 按流程取模型配置：先本流程（产品线 / 订单），再共享键 RECIPE_DESIGN。
   *
   * 刻意**不回退到系统默认 DEFAULT** —— 食谱设计必须有自己的一行配置，
   * 否则就是用健康识别或某个不相干的模型在设计食谱。
   */
  private async resolveConfig(flow: RecipeDesignFlow) {
    const purposes = recipeDesignPurposesForFlow(flow);
    let lastError: unknown = null;
    for (const purpose of purposes) {
      try {
        return await this.providerConfig.getEnabledDeepSeekRuntimeConfig({
          purpose,
          fallbackToDefault: false,
        });
      } catch (error) {
        lastError = error;
      }
    }
    throw new BadRequestException(
      `AI 食谱设计（${flow === 'ORDER' ? '定制订单' : '产品线'}）还没有配置模型：` +
        `请在后台「AI 配置」里配置 ${purposes[0]}。` +
        `（原始错误：${(lastError as Error)?.message ?? '未配置'}）`,
    );
  }
}

/**
 * 同一轮里可能并行读同一页两次；按锚点/页码去重，避免重复注入同一张图。
 */
/**
 * 思考模式的“阶段/决策点”开关（不是随机百分比）。
 *
 * - PLAN：一定开，方案取舍最需要推理；
 * - SELECT：关，方案已定，主要是按约束列清单；
 * - DESIGN：第一轮/刚拿到评估缺口/连续改多次时开，机械工具调用时关。
 * - RECIPE_AGENT_THINKING=off 可整体关闭。
 */
export function shouldEnableThinking(
  phase: AgentPhase,
  toolCalls: number,
  lastAssessHadGaps: boolean,
  editsSinceAssess: number,
): boolean {
  const mode = (process.env.RECIPE_AGENT_THINKING ?? 'stage')
    .trim()
    .toLowerCase();
  if (mode === 'off') return false;
  if (phase === 'PLAN') return true;
  if (phase === 'SELECT') return false;
  if (phase !== 'DESIGN') return false;
  return toolCalls <= 1 || lastAssessHadGaps || editsSinceAssess >= 8;
}

function isPermanentThinkingUnsupported(
  reason: string | null | undefined,
): boolean {
  const text = String(reason ?? '');
  if (!text) return false;
  // 不能把“missing reasoning_content”当成模型不支持思考而永久关闭
  return /thinking\s+is\s+not\s+supported|does\s+not\s+support\s+thinking|unsupported.*thinking|thinking.*unsupported|unknown.*thinking|unrecognized.*thinking|invalid.*thinking/i.test(
    text,
  );
}

function dedupeKnowledgeImages(
  images: KnowledgePageImage[],
): KnowledgePageImage[] {
  const seen = new Set<string>();
  return images.filter((image) => {
    const key = image.anchor || `p${image.pageNo}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function safeParse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 从补剂提案里挑出人工勾选的项。
 *
 * - 不传 itemIndexes：全部加入（兼容旧调用）。
 * - 传空数组：明确报错，避免“点了加入却一项没选”把提案白清掉。
 * - 越界/重复：越界说明提案已更新，重复按一次算。
 */
function pickSupplementProposalItems(
  items: AgentSupplementProposal['items'],
  itemIndexes?: number[],
): AgentSupplementProposal['items'] {
  if (itemIndexes === undefined) {
    return items;
  }
  const unique = [...new Set(itemIndexes)];
  if (unique.length === 0) {
    throw new BadRequestException('至少选择一项补剂，或点“不加”');
  }
  for (const index of unique) {
    if (!Number.isInteger(index) || index < 0 || index >= items.length) {
      throw new BadRequestException('补剂提案已更新，请刷新后重新选择');
    }
  }
  return unique
    .sort((left, right) => left - right)
    .map((index) => items[index]);
}

/**
 * 格式化沿用方案里的单条数值约束：始终带出分母口径，
 * 避免把 PERCENT_DM（如脂肪 ≤ 15% 干物质）误打印成「≤ 15 g」。
 */
function formatInheritedConstraintValue(c: {
  min: number | null;
  max: number | null;
  unit?: string | null;
  nutrientUnit?: string | null;
}): string {
  const range =
    c.min != null && c.max != null
      ? `${c.min} ~ ${c.max}`
      : c.min != null
        ? `≥ ${c.min}`
        : c.max != null
          ? `≤ ${c.max}`
          : '';
  const code = String(c.unit ?? '').trim().toUpperCase();
  const nutrient = String(c.nutrientUnit ?? '').trim();

  if (code === 'PERCENT_DM') {
    const isPercentWeight =
      !nutrient || nutrient === '%' || nutrient.toLowerCase() === 'g';
    const unitSuffix = isPercentWeight ? '% 干物质' : ` ${nutrient}/100g 干物质`;
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  if (code === 'PER_1000_KCAL' || code === 'PER_1000_KCAL_ME') {
    const unitSuffix = nutrient ? ` ${nutrient}/1000kcal` : ' /1000kcal';
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  if (code === 'PER_MJ') {
    const unitSuffix = nutrient ? ` ${nutrient}/MJ` : ' /MJ';
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  if (code === 'G_PER_DAY') {
    const unitSuffix = ` ${nutrient || 'g'}/天`;
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  const fallbackUnit =
    nutrient || (code && code !== 'OTHER' ? String(c.unit ?? '').trim() : '');
  if (!range) return fallbackUnit || '参考';
  return fallbackUnit ? `${range} ${fallbackUnit}` : range;
}
