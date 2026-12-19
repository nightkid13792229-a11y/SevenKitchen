/**
 * 食谱设计器 API（Web 端）
 * 对应 backend /api/v1/recipe-designer/*
 */
import api from "./index";
import {
  SERIES_AI_COVER_TIMEOUT_MESSAGE,
  SERIES_AI_COVER_TIMEOUT_MS,
} from "@/utils/recipeDesigner/seriesAiCover";
import type {
  AssessmentTarget,
  AutofillSeriesReleaseResult,
  CatalogReleaseWrapupField,
  CatalogSeriesInsight,
  CreateRecipeSeriesPayload,
  CrossFamilyPlanNotice,
  DesignerItem,
  DesignRecipeDraftDetail,
  DesignRecipeProductionStepsResult,
  DogDesignInsight,
  DraftAssessmentInputs,
  DraftLaunchReadiness,
  DraftNutritionReportEnvelope,
  DraftPresentationSnapshot,
  FediafDogScenario,
  GenerateSeriesCopywritingResult,
  IngredientOptionListResponse,
  RecipeDesignerIngredientOption,
  RecipeDesignerSeriesCard,
  RecipeDesignerSeriesIssueFilter,
  RecipeDesignerSeriesListSummary,
  RecipeDesignerSeriesSortBy,
  RecipeDesignerSeriesStatusFilter,
  AiCoverCandidate,
  SeriesAiCoverResult,
  SeriesReleaseDraftField,
  SeriesReleasePresentation,
  SeriesReleaseReadiness,
  SeriesReleaseResult,
  SaveSeriesReleaseDraftPayload,
  SeriesUnpublishResult,
  SupplementLabelExtractionDraft,
  SupplementNutritionBasisType,
  SupplementUsageUnit,
  SyncDesignRecipeItemsPayload,
  SyncDesignRecipeItemsResult,
  UpdateDesignRecipeDraftPayload,
  UpdateDesignRecipeProductionStepsPayload,
  UpdateDogDesignNotesPayload,
  UpdateDraftPresentationPayload,
} from "@/types/recipeDesigner";

export interface RecipeDesignerSeriesListQuery {
  status?: RecipeDesignerSeriesStatusFilter;
  designMode?: 'CATALOG' | 'ORDER';
  search?: string;
  page?: number;
  pageSize?: number;
  /** 只看有发布草稿的系列（2026-11-08：下推到后端 where / count） */
  hasReleaseDraft?: boolean;
  /** 商城产品线视图排除历史私人定制 */
  excludePrivateCustom?: boolean;
  /** 按需求分类节点筛选，UNCLASSIFIED 表示未归类 */
  taxonomyNodeId?: string;
  /** 资料完整度 / 待更新快捷筛选 */
  issueFilter?: RecipeDesignerSeriesIssueFilter;
  /** 排序方式 */
  sortBy?: RecipeDesignerSeriesSortBy;
  /** 是否附带顶部待办汇总统计 */
  includeSummary?: boolean;
}

export interface RecipeDesignerSeriesListResult {
  items: RecipeDesignerSeriesCard[];
  page: number;
  pageSize: number;
  hasMore: boolean;
  /** 总条数（2026-10-30 分页）：旧后端可能没有，前端需要兜底 */
  total?: number;
  summary?: RecipeDesignerSeriesListSummary;
}

export interface CreateRecipeSeriesStageDraftPayload {
  scenario: FediafDogScenario;
  sourceDraftId?: string;
}

export interface CopyRecipeSeriesStageIngredientsPayload {
  sourceLifeStage: string;
}

/** 补剂目标营养素写入定义（一个目标只对应一个 fieldPath） */
export interface RecipeDesignSupplementTargetPayload {
  fieldPath: string;
  label?: string;
  unit?: string;
  /** 计算缓存；服务端始终按当前配方重新计算，不信任客户端值 */
  targetValuePerKg?: number;
}

export interface DesignRecipeItemPayload {
  ingredientId?: string;
  nutritionFoodId: string;
  weightG: number;
  preparationMethod?: string;
  nutrientTargetKey?: string;
  nutrientTargetValue?: number;
  /** 补剂目标营养素；补剂不传且档案没有默认目标时后端会 400 */
  supplementTargets?: RecipeDesignSupplementTargetPayload[];
  sortOrder?: number;
  includeInAssessment?: boolean;
}

export interface UpdateDesignRecipeItemPayload {
  nutritionFoodId?: string;
  weightG?: number;
  preparationMethod?: string | null;
  nutrientTargetKey?: string | null;
  nutrientTargetValue?: number | null;
  supplementTargets?: RecipeDesignSupplementTargetPayload[];
  sortOrder?: number;
  includeInAssessment?: boolean;
}

export interface PublishDesignRecipePayload {
  name?: string;
  reviewNote?: string;
}

export interface IngredientOptionListQuery {
  search?: string;
  category?: string;
  type?: "FOOD" | "SUPPLEMENT";
  nutrientKey?: string;
  scenario?: FediafDogScenario;
  expressionBasis?: string;
  page?: number;
  pageSize?: number;
}

export interface CreateSupplementOptionPayload {
  name: string;
  profileName?: string;
  basisType?: SupplementNutritionBasisType;
  usageUnit?: SupplementUsageUnit;
  servingWeightG?: number;
  densityGPerMl?: number;
  nutrients: Record<string, number | string | null | undefined>;
}

export const recipeDesignerApi = {
  // 系列
  listSeries: (
    query: RecipeDesignerSeriesListQuery = {},
  ): Promise<RecipeDesignerSeriesListResult> =>
    api.get("/recipe-designer/series", { params: query }),
  createSeries: (
    data: CreateRecipeSeriesPayload,
  ): Promise<RecipeDesignerSeriesCard> =>
    api.post("/recipe-designer/series", data),
  renameSeries: (
    seriesId: string,
    data: { name: string },
  ): Promise<RecipeDesignerSeriesCard> =>
    api.patch(`/recipe-designer/series/${seriesId}`, data),
  deleteSeries: (
    seriesId: string,
    data: { confirmName: string; confirmUserVisibleRemoval: boolean },
  ): Promise<void> =>
    api.post(`/recipe-designer/series/${seriesId}/delete`, data),
  discardEmptySeries: (
    seriesId: string,
    data: { expectedInitialName?: string } = {},
  ): Promise<{ discarded: boolean; reason?: string }> =>
    api.post(`/recipe-designer/series/${seriesId}/discard-empty`, data, {
      silent: true,
    }),
  discardEmptySeriesKeepalive: (
    seriesId: string,
    data: { expectedInitialName?: string } = {},
  ): void => {
    if (typeof fetch !== "function") return;
    const baseURL = import.meta.env.VITE_API_BASE_URL || "/api/v1";
    const token =
      typeof localStorage !== "undefined"
        ? localStorage.getItem("admin_token")
        : null;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    } else {
      headers["X-Customer-Id"] = "admin-system";
    }
    try {
      void fetch(
        `${baseURL}/recipe-designer/series/${encodeURIComponent(seriesId)}/discard-empty`,
        {
          method: "POST",
          headers,
          body: JSON.stringify(data),
          keepalive: true,
        },
      ).catch(() => undefined);
    } catch {
      // 页面卸载时静默忽略网络异常
    }
  },
  duplicateSeries: (seriesId: string): Promise<RecipeDesignerSeriesCard> =>
    api.post(`/recipe-designer/series/${seriesId}/duplicate`),
  duplicateSeriesStage: (
    seriesId: string,
    lifeStage: string,
  ): Promise<RecipeDesignerSeriesCard> =>
    api.post(
      `/recipe-designer/series/${seriesId}/stages/${lifeStage}/duplicate`,
    ),
  createSeriesStageDraft: (
    seriesId: string,
    data: CreateRecipeSeriesStageDraftPayload,
  ): Promise<DesignRecipeDraftDetail> =>
    api.post(`/recipe-designer/series/${seriesId}/stage-drafts`, data),
  setReferenceDog: (
    seriesId: string,
    referenceDogId: string | null,
  ): Promise<unknown> =>
    api.patch(`/recipe-designer/series/${seriesId}/reference-dog`, {
      referenceDogId,
    }),
  /**
   * 整系列发布门槛：逐阶段状态 + 阻断项 / 提醒项。
   *
   * 只对产品线（CATALOG）系列有效；订单定制系列后端返回 400。
   * 每次打开抽屉、保存设置、发布后都应重新拉取，前端不自行判定能不能发。
   */
  getSeriesReleaseReadiness: (
    seriesId: string,
  ): Promise<SeriesReleaseReadiness> =>
    api.get(`/recipe-designer/series/${seriesId}/release-readiness`),
  /**
   * 保存产品线发布草稿（2026-11-08）。
   *
   * 只写草稿，顾客端不变；patch semantics，省略 = 不动，显式 null / 空数组 = 清空。
   * 草稿最终和线上值一致时后端会直接删草稿，返回 changedFields 为空。
   */
  saveSeriesReleaseDraft: (
    seriesId: string,
    data: SaveSeriesReleaseDraftPayload,
  ): Promise<{
    changedFields: SeriesReleaseDraftField[];
    updatedAt: string | null;
    name: string | null;
    presentation: SeriesReleasePresentation;
  }> => api.patch(`/recipe-designer/series/${seriesId}/release-draft`, data),
  /**
   * 发布整条产品线（仅管理员；后端会再次校验门槛与角色）。
   *
   * 首次发布不传 `stageCodes`，由后端取当前全部 READY 阶段；
   * 更新时传本次勾选的阶段代码，省略 = 全量更新，空数组 = 400。
   */
  releaseSeries: (
    seriesId: string,
    payload: {
      /** @deprecated 2026-11-08 起整版发布，服务层忽略 */
      stageCodes?: string[];
      /** 发布前 flush 完保存队列后的草稿时间，服务端据此做 409 并发保护 */
      expectedDraftUpdatedAt?: string | null;
    } = {},
  ): Promise<SeriesReleaseResult> =>
    api.post(`/recipe-designer/series/${seriesId}/release`, payload),
  /**
   * 下架整条产品线（仅管理员）。
   *
   * 只把 PUBLIC 食谱改回 DRAFT 并把系列状态设为 DRAFT；设计稿 / 版本历史保留，
   * 之后还能重新发布。后端复用发布接口的系列校验（订单系列 400、不可见 404）。
   */
  unpublishSeries: (seriesId: string): Promise<SeriesUnpublishResult> =>
    api.post(`/recipe-designer/series/${seriesId}/unpublish`),
  /**
   * AI 生成产品线封面（2026-10-27，仅管理员）。
   *
   * `save` 由前端按「封面为空 + 系列未上线」决定；后端仍会兜底：
   * 已上线系列即使传 true 也不落库（响应 saved=false，前端转预览）。
   * 生图约 20–40 秒，超时放宽到 120 秒，避免默认 30 秒误判失败。
   */
  generateSeriesAiCover: (
    seriesId: string,
    variants = 3,
  ): Promise<SeriesAiCoverResult> =>
    api.post(
      `/admin/recipe-series/${seriesId}/ai-cover`,
      {},
      {
        params: { variants },
        timeout: SERIES_AI_COVER_TIMEOUT_MS,
        timeoutErrorMessage: SERIES_AI_COVER_TIMEOUT_MESSAGE,
      },
    ),

  generateDraftAiCover: (
    draftId: string,
    variants = 3,
  ): Promise<{
    url: string;
    provider: string;
    model: string;
    foodNames: string[];
    candidates: AiCoverCandidate[];
  }> =>
    api.post(
      `/recipe-designer/drafts/${draftId}/ai-cover`,
      {},
      {
        params: { variants },
        timeout: SERIES_AI_COVER_TIMEOUT_MS,
        timeoutErrorMessage: SERIES_AI_COVER_TIMEOUT_MESSAGE,
      },
    ),

  discardAiCoverPreview: (
    url: string,
    reason: "PREVIEW_DISCARDED" | "UPLOAD_DISCARDED" = "PREVIEW_DISCARDED",
  ): Promise<{ trashed: boolean }> =>
    api.delete("/admin/ai-covers/preview", { data: { url, reason } }),

  // 草稿
  getDraft: (draftId: string): Promise<DesignRecipeDraftDetail> =>
    api.get(`/recipe-designer/drafts/${draftId}`),
  /**
   * 更新草稿基础字段（适用生命阶段 / 目标健康标签等）。
   *
   * 适用生命阶段与目标健康标签不在产品展示 PATCH 的字段范围内，
   * 产品线分支保存展示资料时需要调用这个既有接口。
   */
  updateDraft: (
    draftId: string,
    data: UpdateDesignRecipeDraftPayload,
  ): Promise<DesignRecipeDraftDetail> =>
    api.patch(`/recipe-designer/drafts/${draftId}`, data),
  /**
   * 按 patch semantics 保存产品展示字段（封面 / 文案）。
   * 显式 null 表示清空；响应只包含展示字段与新的 contentRevision。
   */
  updateDraftPresentation: (
    draftId: string,
    data: UpdateDraftPresentationPayload,
  ): Promise<DraftPresentationSnapshot> =>
    api.patch(`/recipe-designer/drafts/${draftId}/presentation`, data),
  /**
   * 让 Agent 写一版「设计思路」（订单定制专属）。
   * 只生成、不落库：拿到文本填进输入框，老板确认后再走展示资料保存。
   *
   * 服务端一次调用最多 60 秒、失败还带纠错重试一次：前端超时要覆盖
   * 两次模型调用 + 校验，放宽到 300 秒，避免后端还在生成、按钮先报失败。
   */
  generateDesignRationale: (
    draftId: string,
    options?: { instruction?: string },
  ): Promise<{ designRationale: string; provider: string }> =>
    api.post(
      `/recipe-designer/drafts/${draftId}/design-rationale`,
      options?.instruction?.trim()
        ? { instruction: options.instruction.trim() }
        : {},
      {
        timeout: 300_000,
        timeoutErrorMessage: '设计思路生成超时，请重试',
      },
    ),
  /** 定制食谱手动收尾：支持补齐空项（含直填 1 张 AI 封面）或按最新配方勾选覆盖重生成 */
  autofillOrderWrapup: (
    draftId: string,
    options?: {
      overwrite?: boolean;
      fields?: Array<'name' | 'productionSteps' | 'designRationale' | 'coverImage'>;
    },
  ): Promise<{
    draftId: string;
    name: string;
    productionSteps: DesignerProductionStep[];
    designRationale: string | null;
    coverImageUrl: string | null;
    filledFields: Array<'name' | 'productionSteps' | 'designRationale' | 'coverImage'>;
    skippedFields: Array<'name' | 'productionSteps' | 'designRationale' | 'coverImage'>;
    errors: Array<{ field: string; message: string }>;
    contentRevision: number;
  }> =>
    api.post(
      `/recipe-designer/drafts/${draftId}/autofill-order-wrapup`,
      {
        ...(options?.overwrite ? { overwrite: true } : {}),
        ...(options?.fields ? { fields: options.fields } : {}),
      },
      {
        timeout: 300_000,
        timeoutErrorMessage: "收尾生成超时，请重试或分项填写",
      },
    ),
  /** 定制食谱入仓并在本单全部就绪时直接交付 */
  stageAndDeliverOrderDesign: (
    orderId: string,
    designId: string,
    payload: { reviewNote?: string; deliver?: boolean } = {},
  ): Promise<{
    staged: { status: string; recipeId: string; readyCount: number };
    delivered: boolean;
    readyCount?: number;
    requiredCount?: number;
    message?: string;
    delivery?: unknown;
  }> =>
    api.post(
      `/recipe-designer/orders/${encodeURIComponent(orderId)}/designs/${encodeURIComponent(designId)}/stage-and-deliver`,
      payload,
    ),
  /** 读取草稿的结构化制作步骤（Task 7：轻量刷新步骤区，不重拉整份草稿） */
  getDraftProductionSteps: (
    draftId: string,
  ): Promise<DesignRecipeProductionStepsResult> =>
    api.get(`/recipe-designer/drafts/${draftId}/production-steps`),
  /**
   * 上线检查：读取草稿的共享发布门槛（发布 / 加入待提交同一套判断）。
   * 只读预览，不改变草稿状态，也不会跳转路由。
   */
  getDraftLaunchReadiness: (draftId: string): Promise<DraftLaunchReadiness> =>
    api.get(`/recipe-designer/drafts/${draftId}/launch-readiness`),
  /**
   * 读取草稿最近一次持久化的营养报告（发布口径）。
   * 没有报告时后端返回 200 + `report: null`，不是错误。
   */
  getDraftNutritionReport: (
    draftId: string,
  ): Promise<DraftNutritionReportEnvelope> =>
    api.get(`/recipe-designer/drafts/${draftId}/nutrition-report`),
  /**
   * 生成并持久化草稿的最新营养报告；生成失败后端返回 400。
   * 成功后草稿的 contentRevision 即报告版本，之后修改草稿会让报告过期。
   */
  generateDraftNutritionReport: (
    draftId: string,
  ): Promise<DraftNutritionReportEnvelope> =>
    api.post(`/recipe-designer/drafts/${draftId}/nutrition-report`),
  /** 整组覆盖保存制作步骤；空数组表示清空 */
  updateDraftProductionSteps: (
    draftId: string,
    payload: UpdateDesignRecipeProductionStepsPayload,
  ): Promise<DesignRecipeProductionStepsResult> =>
    api.patch(`/recipe-designer/drafts/${draftId}/production-steps`, payload),
  /** AI 生成最新制作步骤并保存（支持可选修改要求） */
  generateDraftProductionSteps: (
    draftId: string,
    payload?: { editInstruction?: string },
  ): Promise<
    DesignRecipeProductionStepsResult & {
      source?: 'AI' | 'RULE' | string;
      provider?: string | null;
      fallbackReason?: string | null;
    }
  > =>
    api.post(
      `/recipe-designer/drafts/${draftId}/production-steps/generate`,
      payload ?? {},
      { timeout: 130000 },
    ),
  /** 售后改稿：重新打开已交付的一份设计 */
  reopenAftersaleDesign: (
    aftersaleId: string,
    deliveryItemId?: string,
  ): Promise<{
    orderId: string;
    orderUuid: string;
    designId: string;
    seriesId: string;
    draftId: string;
    deliveryItemId: string | null;
    recipeId: string;
  }> =>
    api.post(`/recipe-designer/aftersales/${aftersaleId}/reopen-design`, {
      deliveryItemId,
    }),

  createRevisionDraft: (draftId: string): Promise<unknown> =>
    api.post(`/recipe-designer/drafts/${draftId}/revisions`),
  revertDraftToLatestOfficial: (draftId: string): Promise<unknown> =>
    api.post(`/recipe-designer/drafts/${draftId}/revert-to-latest-official`),
  /**
   * 复制其他生命阶段的原料到目标阶段草稿（会先清空目标草稿的原料）。
   * 后端按生命阶段解析来源：优先用该阶段的设计草稿，没有草稿时用已发布正式版本。
   * 返回被更新的目标阶段草稿。
   */
  copySeriesStageIngredients: (
    seriesId: string,
    lifeStage: string,
    data: CopyRecipeSeriesStageIngredientsPayload,
  ): Promise<DesignRecipeDraftDetail> =>
    api.post(
      `/recipe-designer/series/${seriesId}/stages/${lifeStage}/copy-ingredients`,
      data,
    ),
  /**
   * 按**当前编辑内容**评估（2026-10-16 批次 5.3）。
   *
   * 与 `assessDraft(draftId)` 的区别：那个按草稿 id 从库里读，
   * 这个把**屏幕上还没保存的 items** 发过去 ——
   * 编辑器算的就是这一份，用前者会评估"上一次保存的版本"。
   *
   * 目标值（FEDIAF 标准）由后端按 scenario 取，客户端不用传。
   */
  assessItems: (payload: {
    scenario: string;
    draftId?: string;
    items: Array<{
      id: string;
      name: string;
      ingredientType?: string | null;
      weightG: number;
      nutritionProfile?: unknown;
    }>;
  }): Promise<Record<string, unknown>> =>
    api.post("/recipe-designer/assess-items", payload),

  assessContributors: (payload: {
    scenario: string;
    nutrientKey: string;
    items: Array<{
      id: string;
      name: string;
      ingredientType?: string | null;
      weightG: number;
      nutritionProfile?: unknown;
    }>;
  }): Promise<{
    nutrientKey: string;
    contributors: Array<Record<string, unknown>>;
  }> => api.post("/recipe-designer/assess-contributors", payload),

  assessDraft: (draftId: string): Promise<unknown> =>
    api.post(`/recipe-designer/drafts/${draftId}/assess`),
  publishDraft: (
    draftId: string,
    data?: PublishDesignRecipePayload,
  ): Promise<unknown> =>
    api.post(`/recipe-designer/drafts/${draftId}/publish`, data ?? {}),

  // 本地评估输入
  getAssessmentInputs: (draftId: string): Promise<DraftAssessmentInputs> =>
    api.get(`/recipe-designer/drafts/${draftId}/assessment-inputs`),

  // 明细项（整表原子同步：编辑器统一单飞写通道）
  syncDraftItems: (
    draftId: string,
    data: SyncDesignRecipeItemsPayload,
  ): Promise<SyncDesignRecipeItemsResult> =>
    api.put(`/recipe-designer/drafts/${draftId}/items/sync`, data, {
      silent: true,
    }),
  addItem: (
    draftId: string,
    data: DesignRecipeItemPayload,
  ): Promise<DesignerItem> =>
    api.post(`/recipe-designer/drafts/${draftId}/items`, data),
  updateItem: (
    itemId: string,
    data: UpdateDesignRecipeItemPayload,
  ): Promise<DesignerItem> =>
    api.patch(`/recipe-designer/items/${itemId}`, data),
  removeItem: (itemId: string): Promise<void> =>
    api.delete(`/recipe-designer/items/${itemId}`),
  batchUpdateItemOrder: (
    order: Array<{ id: string; sortOrder: number }>,
  ): Promise<{ updated: number }> =>
    api.post("/recipe-designer/items/batch-order", { order }),

  // 原料库
  listIngredientOptions: (
    query: IngredientOptionListQuery = {},
  ): Promise<IngredientOptionListResponse> =>
    api.get("/recipe-designer/ingredient-options", { params: query }),
  listSupplementOptions: (): Promise<RecipeDesignerIngredientOption[]> =>
    api
      .get("/recipe-designer/ingredient-options", {
        params: { search: "", pageSize: 200 },
      })
      .then((res: IngredientOptionListResponse) =>
        (res.supplementData ?? res.data ?? []).filter(
          (option) => String(option.type).toUpperCase() === "SUPPLEMENT",
        ),
      ),

  // 补剂库
  createSupplementOption: (
    data: CreateSupplementOptionPayload,
  ): Promise<unknown> => api.post("/recipe-designer/supplement-options", data),
  extractSupplementLabel: (
    file: File,
  ): Promise<SupplementLabelExtractionDraft> => {
    const formData = new FormData();
    formData.append("file", file);
    return api.post("/recipe-designer/supplement-label/extract", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  // 爱犬洞察 + 产品线系列洞察
  getDogDesignInsight: (
    dogId: string,
    recentDays?: number,
    draftId?: string,
  ): Promise<DogDesignInsight> =>
    api.get(`/recipe-designer/dogs/${dogId}/design-insight`, {
      params: {
        ...(recentDays ? { recentDays } : {}),
        ...(draftId ? { draftId } : {}),
      },
    }),
  getCatalogSeriesInsight: (
    seriesId: string,
    draftId?: string,
  ): Promise<CatalogSeriesInsight> =>
    api.get(`/recipe-designer/series/${seriesId}/catalog-insight`, {
      params: draftId ? { draftId } : undefined,
    }),
  generateSeriesCopywriting: (
    seriesId: string,
    payload?: { editInstruction?: string },
  ): Promise<GenerateSeriesCopywritingResult> =>
    api.post(
      `/recipe-designer/series/${seriesId}/ai-copywriting`,
      payload ?? {},
      { timeout: 120000 },
    ),
  autofillSeriesRelease: (
    seriesId: string,
    payload?: { overwrite?: boolean; fields?: CatalogReleaseWrapupField[] },
  ): Promise<AutofillSeriesReleaseResult> =>
    api.post(
      `/recipe-designer/series/${seriesId}/autofill-release`,
      payload ?? {},
      { timeout: 180000 },
    ),
  updateDogDesignNotes: (
    dogId: string,
    data: UpdateDogDesignNotesPayload,
  ): Promise<unknown> =>
    api.patch(`/recipe-designer/dogs/${dogId}/design-notes`, data),

  // AI 食谱设计对话（2026-10-31 重建：极简版）
  startAgentRun: (
    draftId: string,
    message: string,
  ): Promise<{ sessionId: string }> =>
    api.post(`/recipe-designer/drafts/${draftId}/agent/runs`, { message }),
  getAgentSession: (
    draftId: string,
  ): Promise<{
    session: AgentSession | null;
    messages: AgentMessage[];
    /** 后端运行锁：状态之外，"这轮还在跑"的权威信号。 */
    runActive?: boolean;
    canRevert?: boolean;
    designStage?: "FOOD" | "SUPPLEMENT" | null;
    workingTargets?: AgentPlanConstraint[];
    catalogMode?: "ROUTINE" | "SPECIAL";
    catalogScenario?: number | null;
    subScenario?: "1A_EMPTY_TAXONOMY" | "1B_HAS_TAXONOMY" | null;
    effectiveTaxonomyLinks?: Array<{
      kindId: string;
      kindCode: string;
      kindName: string;
      nodeId: string;
      nodePath: string;
      definition?: string;
    }>;
    crossFamilyPlanNotice?: CrossFamilyPlanNotice | null;
    lastConfirmedOrderPlan?: {
      sourceDraftId: string;
      sourceOrderId: string;
      sourceOrderNo: string;
      recipeName: string;
      confirmedAt: string;
      plan: AgentNutritionPlan;
      hasSubstantialChange: boolean;
      changes: string[];
      reviewNote?: string | null;
      semanticReviewed?: boolean;
    } | null;
    inheritableSeriesPlan?: {
      sourceDraftId: string;
      lifeStage: string;
      lifeStageLabel: string;
      recipeName: string;
      isRecommendedTemplate: boolean;
      confirmedAt: string;
      constraintCount: number;
      nonNutrientCount: number;
      summary: string;
      requiresReconfirmation?: boolean;
    } | null;
    pendingPlanRevision?: AgentNutritionPlan | null;
  } | null> =>
    api.get(`/recipe-designer/drafts/${draftId}/agent/session`),
  revertAgentRun: (
    sessionId: string,
  ): Promise<{ reverted: boolean; contentRevision: number }> =>
    api.post(`/recipe-designer/agent/runs/${sessionId}/revert`),
  stopAgentRun: (sessionId: string): Promise<void> =>
    api.post(`/recipe-designer/agent/runs/${sessionId}/stop`),
  confirmAgentPlan: (
    draftId: string,
    decision: "APPROVE" | "CONTINUE",
  ): Promise<{ phase: AgentPhase }> =>
    api.post(`/recipe-designer/drafts/${draftId}/agent/plan/decision`, {
      decision,
    }),
  confirmCatalogStarter: (
    draftId: string,
    decision: "APPROVE" | "CONTINUE",
    itemNames?: string[],
  ): Promise<{ phase: AgentPhase }> =>
    api.post(
      `/recipe-designer/drafts/${draftId}/agent/catalog-starter/decision`,
      {
        decision,
        ...(itemNames ? { itemNames } : {}),
      },
    ),
  /** 本单里可沿用的已确认方案；没有时为 null。失败不弹全局提示，入口直接不显示。 */
  getInheritablePlan: (
    draftId: string,
  ): Promise<InheritablePlanSource | null> =>
    api.get(`/recipe-designer/drafts/${draftId}/agent/inheritable-plan`, {
      silent: true,
    }),
  /** 把本单已定稿方案的两组约束搬过来（数值约束 + 非数值约束）。 */
  inheritAgentPlan: (
    draftId: string,
  ): Promise<{
    phase: AgentPhase;
    plan: AgentNutritionPlan;
    sessionId: string;
  }> => api.post(`/recipe-designer/drafts/${draftId}/agent/plan/inherit`),
  /** 老客复购：沿用该犬历史定制订单已确认方案并直接进入 FOOD 设计阶段。 */
  inheritHistoryAgentPlan: (
    draftId: string,
    payload?: { sourceDraftId?: string; confirm?: boolean },
  ): Promise<{
    phase: AgentPhase;
    designStage: "FOOD" | "SUPPLEMENT";
    plan: AgentNutritionPlan;
    sessionId: string;
    planSourceDraftId: string;
  }> =>
    api.post(
      `/recipe-designer/drafts/${draftId}/agent/plan/inherit-history`,
      payload ?? {},
    ),
  /** 产品线同系列跨阶段：沿用同系列已确认方案并直接进入 FOOD 阶段。 */
  inheritSeriesAgentPlan: (
    draftId: string,
    payload?: { sourceDraftId?: string; confirm?: boolean },
  ): Promise<{
    phase: AgentPhase;
    designStage: "FOOD" | "SUPPLEMENT";
    plan: AgentNutritionPlan;
    sessionId: string;
    planSourceDraftId: string;
  }> =>
    api.post(
      `/recipe-designer/drafts/${draftId}/agent/plan/inherit-series`,
      payload ?? {},
    ),
  /** 确认覆盖更新待确认的营养方案修订。 */
  confirmAgentPlanRevision: (
    draftId: string,
  ): Promise<{ phase: AgentPhase; updated: boolean }> =>
    api.post(`/recipe-designer/drafts/${draftId}/agent/plan/confirm-revision`),
  /** 取消待确认的营养方案修订，保留原方案。 */
  cancelAgentPlanRevision: (
    draftId: string,
  ): Promise<{ cancelled: boolean }> =>
    api.post(`/recipe-designer/drafts/${draftId}/agent/plan/cancel-revision`),
  confirmAgentSelection: (
    draftId: string,
    decision: "APPROVE" | "CONTINUE",
    itemNames?: string[],
  ): Promise<{ phase: AgentPhase }> =>
    api.post(`/recipe-designer/drafts/${draftId}/agent/selection/decision`, {
      decision,
      ...(itemNames !== undefined ? { itemNames } : {}),
    }),
  decideAgentSupplement: (
    draftId: string,
    decision: "ACCEPT" | "DECLINE",
    /** 勾选要加入的提案行（0 起）；不传 = 全部加入。 */
    itemIndexes?: number[],
  ): Promise<{ accepted: number }> =>
    api.post(`/recipe-designer/drafts/${draftId}/agent/supplement/decision`, {
      decision,
      ...(itemIndexes !== undefined ? { itemIndexes } : {}),
    }),
  /** 读取草稿独立的临床/特殊营养目标（草稿优先 → CLEARED 返回空 → UNSET 兼容旧会话）。 */
  getDraftClinicalPlan: (
    draftId: string,
  ): Promise<{
    draftId: string;
    state: "ACTIVE" | "CLEARED" | "UNSET";
    source: "DRAFT" | "LEGACY_AGENT" | "NONE";
    clinicalPlan: AgentNutritionPlan | null;
    updatedAt: string | null;
    clearedAt: string | null;
    fediafBaselineSummary: unknown;
  }> => api.get(`/recipe-designer/drafts/${draftId}/clinical-plan`),
  /** 写入/更新草稿独立的临床/特殊营养目标（含 FEDIAF 安全红线与禁药校验）。 */
  upsertDraftClinicalPlan: (
    draftId: string,
    payload: {
      summary: string;
      rationale?: string;
      notes?: string;
      constraints: Array<Partial<AgentPlanConstraint>>;
      nonNutrient: Array<Partial<AgentPlanNonNutrientConstraint>>;
      planSource?: "EXTERNAL_AGENT" | "HUMAN" | "INHERITED" | "LEGACY_AGENT";
    },
  ): Promise<{
    clinicalPlan: AgentNutritionPlan;
    warnings: Array<{ key: string; message: string }>;
    assessment: unknown;
  }> => api.put(`/recipe-designer/drafts/${draftId}/clinical-plan`, payload),
  /** 显式清空草稿的特殊营养目标，恢复标准 FEDIAF 基准。 */
  clearDraftClinicalPlan: (
    draftId: string,
  ): Promise<{
    cleared: true;
    clearedAt: string;
    assessment: unknown;
  }> => api.delete(`/recipe-designer/drafts/${draftId}/clinical-plan`),
  /** 确定性补剂配比求解（只读试算，不修改草稿）。 */
  solveDraftSupplements: (
    draftId: string,
    payload?: {
      adjustSalt?: boolean;
      candidateIngredientIds?: string[];
      planConstraints?: Array<{
        key: string;
        label: string;
        min: number | null;
        max: number | null;
        unit: string;
      }>;
    },
  ): Promise<{
    draftId: string;
    contentRevision: number;
    feasible: boolean;
    overallStatusBefore: string;
    overallStatusAfter: string;
    actions: unknown[];
    unsolvableGaps: unknown[];
    notes: string[];
  }> =>
    api.post(
      `/recipe-designer/drafts/${draftId}/solve-supplements`,
      payload ?? {},
    ),
};

/** AI 食谱设计会话（2026-10-31 极简版；2026-11-20 增加三阶段） */
export type AgentPhase = "PLAN" | "SELECT" | "DESIGN";

export interface AgentPlanConstraint {
  key: string;
  label: string;
  min: number | null;
  max: number | null;
  /** 评估口径枚举：PERCENT_DM / PER_KG_DM / PER_1000_KCAL / PER_MJ / G_PER_DAY / OTHER */
  unit: string;
  /** 该营养素的计量单位（g / mg / ug / IU）；后端可能不填 */
  nutrientUnit?: string;
  basis: string;
  source: string;
  sourceType?: "KB" | "ACADEMIC_WEB" | "USER_SPECIFIED";
  sourceUrl?: string;
  valueSourceGrade?:
    | "SOURCE_EXACT"
    | "SOURCE_DERIVED"
    | "CLINICAL_JUDGMENT"
    | "USER_SPECIFIED";
  safetyWarning?: string;
  citationId?: string;
  establishmentBasis?: string;
  conclusionBasis?: string;
  sourceReference?: string;
  sourceQuote?: string;
  sourceQuoteZh?: string;
  hard: boolean;
}

export interface AgentPlanNonNutrient {
  key: string;
  label: string;
  value: string;
  unit?: string;
  note?: string;
  sourceType?: "KB" | "ACADEMIC_WEB" | "USER_SPECIFIED";
  sourceUrl?: string;
  valueSourceGrade?:
    | "SOURCE_EXACT"
    | "SOURCE_DERIVED"
    | "CLINICAL_JUDGMENT"
    | "USER_SPECIFIED";
  establishmentBasis?: string;
  conclusionBasis?: string;
  sourceReference?: string;
  sourceQuote?: string;
  sourceQuoteZh?: string;
  hard: boolean;
}

export interface AgentPlanInheritedFrom {
  draftId: string;
  name: string;
  /** ISO 时间；来源方案确认或定稿的那一刻。 */
  confirmedAt: string;
  /** 沿用当时两组约束的内容指纹；来源改过后提示“同步最新”。 */
  fingerprint?: string;
}

/** 本单可沿用的已确认方案（只带计数，不带整份方案）。 */
export interface InheritablePlanSource {
  draftId: string;
  name: string;
  confirmedAt: string;
  constraintCount: number;
  nonNutrientCount: number;
  /** 两组约束的内容指纹：改没改过看它，不看时间。 */
  fingerprint: string;
}

export interface AgentNutritionPlan {
  summary: string;
  rationale?: string;
  constraints: AgentPlanConstraint[];
  nonNutrient: AgentPlanNonNutrient[];
  notes?: string;
  /** 有值时表示两组约束沿用自该方案；摘要/理由仍是本份自己的。 */
  inheritedFrom?: AgentPlanInheritedFrom;
}

export interface AgentSelectionItem {
  kind: "FOOD" | "SUPPLEMENT";
  name: string;
  ingredientId?: string;
  nutritionFoodId?: string;
  category11?: string;
  reason: string;
  dataStatus: "AVAILABLE" | "MISSING" | "NEEDS_PROFILE";
  usedCount?: number;
  draftUsedCount?: number;
  missingPurchasePrice?: boolean;
  defaultPrepState?: string | null;
}

export interface AgentSelection {
  catalogMode?: "ROUTINE" | "SPECIAL";
  summary: string;
  taxonomySummary?: string[];
  diversityNote?: string;
  overusedAvoided?: Array<{
    name: string;
    category: string;
    usedCount: number;
  }>;
  items: AgentSelectionItem[];
  notes?: string;
}

export interface AgentSupplementProposalItem {
  nutritionFoodId: string;
  ingredientId?: string;
  name: string;
  weightG: number;
  fieldPath: string;
  label?: string;
  unit?: string;
  reason: string;
}

export interface AgentSupplementProposal {
  summary?: string;
  items: AgentSupplementProposalItem[];
}

export interface AgentPlanCitationAuditBase {
  citedCount: number;
  verified: string[];
  unverified: string[];
  checkedAt?: string;
  itemFlags?: Array<{
    section: "constraint" | "nonNutrient";
    key: string;
    label: string;
    valueSourceGrade?:
      | "SOURCE_EXACT"
      | "SOURCE_DERIVED"
      | "CLINICAL_JUDGMENT"
      | "USER_SPECIFIED";
    academicReadStatus?:
      | "FULL_TEXT"
      | "ABSTRACT_ONLY"
      | "SEARCH_ONLY"
      | "FAILED";
    quoteStatus:
      | "VERIFIED"
      | "UNVERIFIED"
      | "IMAGE_PAGE_SKIPPED"
      | "NOT_APPLICABLE";
  }>;
  advisoryReview?: {
    status: "PASSED" | "HAS_NOTES" | "SKIPPED";
    reviewedAt: string;
    latencyMs: number;
    notes: Array<{
      severity: "WARN" | "INFO";
      targetKey?: string;
      message: string;
    }>;
  };
}

export interface AgentPlanCitationAudit extends AgentPlanCitationAuditBase {
  pendingRevisionAudit?: AgentPlanCitationAuditBase;
}

export interface AgentSession {
  id: string;
  designRecipeId: string;
  status:
    | "RUNNING"
    | "WAITING_USER"
    | "COMPLETED"
    | "STOPPED"
    | "FAILED"
    | "INTERRUPTED";
  phase: AgentPhase;
  plan?: AgentNutritionPlan | null;
  planConfirmedAt?: string | null;
  supplementProposal?: AgentSupplementProposal | null;
  citationAudit?: AgentPlanCitationAudit | null;
  selection?: AgentSelection | null;
  selectionConfirmedAt?: string | null;
  stepCount: number;
  promptTokens: number;
  completionTokens: number;
  lastError?: string | null;
  startedAt: string;
  endedAt?: string | null;
}

export interface AgentMessage {
  id: string;
  seq: number;
  role: "USER" | "ASSISTANT" | "TOOL";
  content: string;
  toolName?: string | null;
  createdAt: string;
}
