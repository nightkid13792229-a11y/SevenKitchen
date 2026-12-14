import type { DeepSeekToolDefinition } from '../deepseek-tools-chat';
import { AGENT_TOOLS, WRITE_COPY_ORDER_TOOL } from './tools';

/**
 * 三阶段的工具白名单（2026-11-20；2026-11-24 加营养档案与试算）。
 *
 * 硬闸不靠提示词：阶段不对，写工具根本不出现在模型面前。
 *   PLAN   → 只读 + 只读宏量试算（preview_macros）+ ask + propose_plan
 *   SELECT → 只读（不含 find_food）+ ask + propose_selection + 营养档案/试算
 *            选食材先按营养/忌口，库里有没有由后端提交后匹配，避免被库存牵着走；
 *            试算只用于“这套搭配够不够”，不改草稿。
 *   DESIGN → 全部
 */
export type AgentPhase = 'PLAN' | 'SELECT' | 'DESIGN';
export type AgentDesignStage = 'FOOD' | 'SUPPLEMENT';

const READ_TOOLS = new Set([
  'read_design_context',
  'read_draft',
  'read_taxonomy',
  'read_catalog_gap_analysis',
  'read_series_stages',
  'read_catalog_ingredient_stats',
  'read_nutrition_profile',
  'read_order_recipes',
  'read_dog_recipe_history',
  'ask',
  'kb_catalog',
  'kb_find',
  'kb_read',
]);

/** 按业务线硬隔离的只读工具：防止产品线触碰订单/顾客狗、定制线触碰货架目录。 */
const ORDER_ONLY_TOOLS = new Set([
  'read_order_recipes',
  'read_dog_recipe_history',
]);
const CATALOG_ONLY_TOOLS = new Set([
  'read_taxonomy',
  'read_catalog_gap_analysis',
  'set_series_taxonomy',
  'start_routine_catalog_design',
  'read_series_stages',
  'read_catalog_ingredient_stats',
  'record_working_targets',
]);

/** 场景 5（跨生命阶段家族安全门禁）下严禁暴露的自动改分类与跳方案直推工具。 */
const SCENARIO5_EXCLUDED_TOOLS = new Set([
  'set_series_taxonomy',
  'start_routine_catalog_design',
]);

/** 方案/选材阶段的工具预算；必须大于下面的强制提交阈值。 */
export const PHASE_TOOL_BUDGET = {
  PLAN: 120,
  SELECT: 120,
} as const;

const PROPOSE_TOOLS = new Set([
  'propose_plan',
  'propose_selection',
]);
// 选材专用的“名字对库”工具：DESIGN 不再需要。
const SELECT_ONLY_TOOLS = new Set(['match_food_name']);
const PLAN_TOOLS = new Set([
  ...READ_TOOLS,
  'find_food',
  'preview_macros',
  'set_series_taxonomy',
  'start_routine_catalog_design',
  'academic_web_search',
  'academic_web_read',
  'propose_plan',
]);
// 选材只需要：读档案、问用户、提交候选、用户要求改方案。不要知识库/原料库查询。
const SELECT_TOOLS = new Set([
  'read_design_context',
  'ask',
  'match_food_name',
  'read_nutrition_profile',
  'read_order_recipes',
  'read_dog_recipe_history',
  'preview_assessment',
  'propose_selection',
  'revise_plan',
]);

// 产品线历史旧会话若残留 SELECT 阶段，也仅暴露与 PLAN 一致的安全工具，不再使用起手卡。
const LEGACY_CATALOG_SELECT_TOOLS = PLAN_TOOLS;

/**
 * 强制某个工具时收窄工具表。
 *
 * 2026-11-24 线上事故：连续改 20 次后强制 assess，模型在长上下文里
 * 两次无视 tool_choice，继续调 edit_recipe 微调同一克数；系统只能报
 * “模型未调用 assess”。这里在强制评估时把写工具从工具表里拿掉，
 * 模型没有别的可调，只能评估。
 */
export function toolsForForcedCall(
  tools: DeepSeekToolDefinition[],
  forcedTool: string | null,
): DeepSeekToolDefinition[] {
  if (forcedTool === 'assess') {
    const only = tools.filter((tool) => tool.function.name === 'assess');
    return only.length > 0 ? only : tools;
  }
  if (forcedTool === 'edit_recipe') {
    // 强制落地时把试算/评估从工具表里拿掉，只留写配方和必要的只读查询。
    // 2026-11-30：用户说「写入配方」，模型仍然连试 10 次一次没写。
    const keep = new Set([
      'edit_recipe',
      'read_draft',
      'find_food',
      'read_nutrition_profile',
      'match_food_name',
    ]);
    const only = tools.filter((tool) => keep.has(tool.function.name));
    return only.length > 0 ? only : tools;
  }
  return tools;
}

// 统一两段式工具白名单（ORDER 与 CATALOG 共用食材/宏量 → 补剂/评估解耦架构；
// 按 flow 硬隔离订单/狗狗工具与货架/系列阶段工具）。
// 收尾项（命名 / 制作步骤 / 设计思路 / 文案 / 交付核对）统一收敛在「收尾与交付 / 入仓与系列发布」弹窗，不再在对话 Agent 里提供。
const DESIGN_FOOD_STAGE_TOOLS = new Set([
  'read_design_context',
  'read_draft',
  'read_taxonomy',
  'read_series_stages',
  'read_catalog_ingredient_stats',
  'find_food',
  'match_food_name',
  'read_nutrition_profile',
  'read_order_recipes',
  'read_dog_recipe_history',
  'preview_macros',
  'edit_recipe',
  'finish_food_stage',
  'record_working_targets',
  'revise_plan',
  'ask',
  'kb_catalog',
  'kb_find',
  'kb_read',
  'academic_web_search',
  'academic_web_read',
]);

const DESIGN_SUPPLEMENT_STAGE_TOOLS = new Set([
  'read_design_context',
  'read_draft',
  'read_taxonomy',
  'read_series_stages',
  'find_food',
  'read_nutrition_profile',
  'read_order_recipes',
  'read_dog_recipe_history',
  'assess',
  'solve_supplements',
  'edit_recipe',
  'reopen_food_stage',
  'revise_plan',
  'finish',
  'ask',
  'kb_catalog',
  'kb_find',
  'kb_read',
  'academic_web_search',
  'academic_web_read',
]);

// 收尾与交付工具已统一迁移到「收尾与交付 / 入仓与系列发布」弹窗，设计对话 Agent 不再调用。
const WRAPUP_ONLY_TOOLS = new Set([
  'write_production_steps',
  'update_recipe_name',
  'update_design_rationale',
  'write_copy',
  'read_launch_readiness',
]);

export function toolsForPhase(
  phase: AgentPhase,
  flow: 'ORDER' | 'CATALOG',
  designStage?: AgentDesignStage,
  options?: { catalogScenario?: 1 | 2 | 3 | 4 | 5 },
): DeepSeekToolDefinition[] {
  const effectiveStage: AgentDesignStage | undefined =
    phase === 'DESIGN' ? (designStage ?? 'FOOD') : undefined;
  const tools = AGENT_TOOLS.filter((tool) => {
    const name = tool.function.name;
    // 业务线硬隔离：定制单不看货架目录/系列阶段；产品线不看订单/顾客狗历史。
    if (flow === 'ORDER' && CATALOG_ONLY_TOOLS.has(name)) {
      return false;
    }
    if (flow === 'CATALOG' && ORDER_ONLY_TOOLS.has(name)) {
      return false;
    }
    if (WRAPUP_ONLY_TOOLS.has(name)) {
      return false;
    }
    // 场景 5（跨生命阶段安全门禁）：严禁通过改挂分类或常规直推绕过人工核查方案
    if (
      flow === 'CATALOG' &&
      options?.catalogScenario === 5 &&
      SCENARIO5_EXCLUDED_TOOLS.has(name)
    ) {
      return false;
    }
    if (phase === 'DESIGN') {
      if (effectiveStage === 'FOOD') {
        return DESIGN_FOOD_STAGE_TOOLS.has(name);
      }
      if (effectiveStage === 'SUPPLEMENT') {
        return DESIGN_SUPPLEMENT_STAGE_TOOLS.has(name);
      }
      return !PROPOSE_TOOLS.has(name) && !SELECT_ONLY_TOOLS.has(name);
    }
    if (phase === 'PLAN') return PLAN_TOOLS.has(name);
    if (flow === 'CATALOG') return LEGACY_CATALOG_SELECT_TOOLS.has(name);
    return SELECT_TOOLS.has(name);
  });
  // 订单定制不写卖点：工具参数里就不给，避免旧提示词继续让它写。
  if (flow !== 'ORDER') return tools;
  return tools.map((tool) =>
    tool.function.name === 'write_copy' ? WRITE_COPY_ORDER_TOOL : tool,
  );
}

/**
 * 配方阶段连续试算多少次还没写进草稿，就强制先写。
 *
 * 2026-11-30 线上：用户明确说「把食材写入配方」，模型仍然连试 10 次一次没写；
 * 更早一次在同一组食材上扫了 197 次。写工具没有被调用，缺口就永远合不上。
 */
export const MAX_PREVIEWS_BEFORE_EDIT = 3;

/** 方案讨论阶段（PLAN）单轮允许的只读宏量试算上限，防止在开启深度思考时无限扫克数。 */
export const MAX_PLAN_MACRO_PREVIEWS = 4;

/** 方案讨论阶段试算达到上限后拦截，引导模型直接回复讨论结论或提交方案。 */
export function shouldLimitPlanMacroPreview(input: {
  phase: AgentPhase;
  toolName: string;
  planMacroPreviews: number;
  maxPreviews?: number;
}): boolean {
  const limit = input.maxPreviews ?? MAX_PLAN_MACRO_PREVIEWS;
  return (
    input.phase === 'PLAN' &&
    input.toolName === 'preview_macros' &&
    input.planMacroPreviews >= limit
  );
}

/** 空草稿上的试算没有意义：直接拒绝，并要求先写配方。 */
export function shouldRejectEmptyDraftPreview(input: {
  phase: AgentPhase;
  toolName: string;
  itemsInDraft: number;
}): boolean {
  return (
    input.phase === 'DESIGN' &&
    (input.toolName === 'preview_assessment' ||
      input.toolName === 'preview_macros') &&
    input.itemsInDraft === 0
  );
}

/** 试算次数到上限：下一步强制先写配方，不再继续扫克数。 */
export function shouldForceEditAfterPreview(input: {
  phase: AgentPhase;
  toolName: string;
  previewsSinceEdit: number;
  maxPreviews?: number;
}): boolean {
  const limit = input.maxPreviews ?? MAX_PREVIEWS_BEFORE_EDIT;
  return (
    input.phase === 'DESIGN' &&
    (input.toolName === 'preview_assessment' ||
      input.toolName === 'preview_macros') &&
    input.previewsSinceEdit >= limit
  );
}

/** 方案/选材阶段到预算阈值后，强制提交，避免无限检索。 */
export function forceProposeToolFor(
  phase: AgentPhase,
  toolCalls: number,
  flow?: 'ORDER' | 'CATALOG',
): 'propose_plan' | 'propose_selection' | null {
  // 只在资源预算快用尽时兜底，不用来替代“证据够不够”的判断。
  if (phase === 'DESIGN') return null;
  const forceAt = PHASE_TOOL_BUDGET[phase] - 12;
  if (toolCalls < forceAt) return null;
  if (phase === 'PLAN') return 'propose_plan';
  return flow === 'CATALOG' ? null : 'propose_selection';
}

/**
 * 阶段说明只保留“当前阶段 + 加载哪个 Skill”。
 * 具体规则在 assets/skills/<name>/SKILL.md，不在这里堆。
 */
export function phaseSystemLine(
  phase: AgentPhase,
  flow?: 'ORDER' | 'CATALOG',
  designStage?: AgentDesignStage,
): string {
  if (phase === 'PLAN') {
    if (flow === 'CATALOG') {
      return '当前阶段：产品线定位规划与营养方案定型（PLAN）。按 recipe-plan 与 recipe-catalog-planning Skill 执行；空白未定分类先调 read_catalog_gap_analysis 提 2–3 个建议待确认后调 set_series_taxonomy；已带分类先做「主蛋白 × 功能定位」冲突体检；常规日常主食无冲突调 start_routine_catalog_design 直接一口气跑完配比；特殊健康/功能需求先查本地知识库（必要时调 academic_web_search/read 学术兜底）后用 propose_plan 提交方案；跨生命阶段安全门禁期严禁套用成年犬临床上限或擅自改分类。不要改配方。';
    }
    return '当前阶段：方案确认。按 recipe-plan Skill 执行；不要改配方；0 命中就换词或换文档。';
  }
  if (phase === 'SELECT') {
    if (flow === 'CATALOG') {
      return '当前阶段：产品线定位与营养方案规划（由旧版会话转入）。按 recipe-plan 与 recipe-catalog-planning Skill 执行，用 start_routine_catalog_design 或 propose_plan 推进至配比；不要改配方。';
    }
    return '当前阶段：选材。按 recipe-selection Skill 执行；不要改配方。';
  }
  const stage = designStage ?? 'FOOD';
  if (stage === 'SUPPLEMENT') {
    return '当前阶段：补剂与营养评估（SUPPLEMENT）。按 recipe-supplement-stage、recipe-assessment 和 recipe-production Skill 执行；进入后优先调用 solve_supplements 一次求解连续小数补剂组合，或用 edit_recipe 新增/替换/调重/删减已开启采购的补剂（新增须带 supplementTargets）及合规微调食用盐/功能性油脂，改完立刻 assess 复核；若仅为钙磷比异常而磷正常，禁止盲目退回 FOOD 阶段，仅在确需改动肉蛋谷蔬果主食材时调用 reopen_food_stage（本轮最多 2 次）。';
  }
  return flow === 'CATALOG'
    ? '当前阶段：食材与宏量（FOOD）。按 recipe-ingredients、recipe-food-stage 和 recipe-production Skill 执行；先读 read_draft 与 read_series_stages 判断是已有配方/样板微调还是补充调整：若用户口头给出轻量宏量目标（如降低脂肪、提高蛋白）且不要求改变产品临床定位，先用 record_working_targets 记录（不进正式方案、不走 revise_plan）再直接 edit_recipe/preview_macros；若只要求调补剂且主食材宏量已达标，直接调用 finish_food_stage 无缝切入 SUPPLEMENT；达标后调用 finish_food_stage。'
    : '当前阶段：食材与宏量（FOOD）。按 recipe-ingredients、recipe-food-stage 和 recipe-production Skill 执行；空白草稿先 read_dog_recipe_history 与 read_order_recipes 执行「硬避最近 1 次 + 软轮换最近 3 次」防重选材（禁整套照搬历史食谱），只看宏量指标，达标后调用 finish_food_stage。';
}
