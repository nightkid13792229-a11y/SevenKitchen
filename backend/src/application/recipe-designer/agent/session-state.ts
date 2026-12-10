/**
 * Agent 会话状态 → 模型上下文（2026-11-21）。
 *
 * 为什么要有这一层：
 *   · 方案/选材提交后只写进 `recipe_design_agent_session`，不写 ASSISTANT 消息；
 *     下一轮如果只回灌已确认的 JSON，模型就看不到“上一次提交、但还没确认”的版本，
 *     用户说“把脂肪改成 12”时只能重造方案/清单。
 *   · 这里把所有状态（不论是否确认）都投影成 system 消息，并明确标注
 *     “待确认/已确认”，让模型在上一版基础上改，而不是从零开始。
 *
 * 只做纯函数，方便单测；不访问 Prisma。
 */
import type { DeepSeekToolsMessage } from '../deepseek-tools-chat';
import type { AgentPhase, AgentDesignStage } from './phase-policy';
import type {
  AgentNutritionPlan,
  AgentPlanConstraint,
  AgentSelection,
} from './propose-plan';
import type { AgentSupplementProposal } from './propose-supplement';

/** 方案/选材 JSON 的上下文上限，避免把整份长清单塞爆。 */
const MAX_STATE_JSON_LENGTH = 20000;

export interface AgentSessionState {
  plan: AgentNutritionPlan | null;
  planConfirmedAt: Date | string | null;
  selection: AgentSelection | null;
  selectionConfirmedAt: Date | string | null;
  supplementProposal?: AgentSupplementProposal | null;
  workingTargets?: AgentPlanConstraint[] | null;
  designStage?: AgentDesignStage | null;
}

export interface SessionStateContextOptions {
  flow?: 'ORDER' | 'CATALOG';
  phase?: AgentPhase;
  designStage?: AgentDesignStage | null;
  catalogMode?: 'ROUTINE' | 'SPECIAL';
  subScenario?: '1A_EMPTY_TAXONOMY' | '1B_HAS_TAXONOMY';
  crossFamilyPlanSource?: {
    draftId: string;
    stage: string;
    stageLabel: string;
    plan: AgentNutritionPlan;
  } | null;
}

function stringifyState(value: unknown): string {
  const text = JSON.stringify(value);
  if (text.length <= MAX_STATE_JSON_LENGTH) return text;
  return `${text.slice(0, MAX_STATE_JSON_LENGTH)}…（已截断）`;
}

/**
 * 把当前方案/选材投影成 system 消息。
 *
 * - 未确认：标注“上次提交、尚未确认”，并告诉模型在此基础上调整；
 * - 已确认：沿用原来的 `已确认…（JSON）` 文案，保持兼容。
 */
export function buildSessionStateMessages(
  state: AgentSessionState,
  options?: SessionStateContextOptions,
): DeepSeekToolsMessage[] {
  const messages: DeepSeekToolsMessage[] = [];
  const skipSelection = options?.phase === 'DESIGN';

  if (state.plan) {
    const confirmed = Boolean(state.planConfirmedAt);
    const { pendingRevision, ...activePlan } = state.plan as AgentNutritionPlan;
    const hasFormalPlan =
      (Array.isArray(activePlan.constraints) &&
        activePlan.constraints.length > 0) ||
      (Array.isArray(activePlan.nonNutrient) &&
        activePlan.nonNutrient.length > 0);
    if (!confirmed && pendingRevision && !hasFormalPlan) {
      messages.push({
        role: 'system',
        content: '当前生效基准：常规通用（FEDIAF 通用标准，尚未覆盖生效方案）。',
      });
    } else {
      messages.push({
        role: 'system',
        content: confirmed
          ? `已确认营养方案（JSON）：\n${stringifyState(activePlan)}`
          : `当前待确认营养方案（JSON，上次提交，尚未确认）：\n${stringifyState(
              activePlan,
            )}\n用户可能要求修改；请在此基础上调整，不要重造方案。`,
      });
    }
    if (pendingRevision) {
      messages.push({
        role: 'system',
        content: `当前存在一份尚未经人工确认的方案修订草案（JSON，尚未覆盖生效方案）：\n${stringifyState(pendingRevision)}`,
      });
    }
  }

  if (state.selection && !skipSelection) {
    const confirmed = Boolean(state.selectionConfirmedAt);
    messages.push({
      role: 'system',
      content: confirmed
        ? `已确认选材（JSON）：\n${stringifyState(state.selection)}`
        : `当前待确认选材（JSON，上次提交，尚未确认）：\n${stringifyState(
            state.selection,
          )}\n用户可能要求增删；请在此基础上调整，不要重造清单。`,
    });
  }

  if (
    options?.flow === 'CATALOG' &&
    options?.phase === 'SELECT' &&
    options?.catalogMode
  ) {
    messages.push({
      role: 'system',
      content:
        options.catalogMode === 'SPECIAL'
          ? '当前产品线起手定位模式：SPECIAL（已挂接健康需求分类，需结合知识库提炼比 FEDIAF 更严的特殊约束，并与 11 大类差异化食材通过 propose_catalog_starter 一次提交）。'
          : '当前产品线起手定位模式：ROUTINE（未挂接健康需求分类，采用 FEDIAF 通用标准；跳过营养方案和翻书，仅需调用 read_catalog_ingredient_stats 与 find_food 规划 11 大类差异化食材并提交 propose_catalog_starter）。',
    });
  }

  if (
    options?.flow === 'CATALOG' &&
    options?.phase === 'PLAN' &&
    !state.plan &&
    options?.crossFamilyPlanSource
  ) {
    const src = options.crossFamilyPlanSource;
    messages.push({
      role: 'system',
      content: `【跨生命阶段安全门禁提醒】检测到同系列「${src.stageLabel}」存在已确认的特殊健康需求方案（JSON：\n${stringifyState(src.plan)}）。由于当前目标草稿跨越了「成年犬 ↔ 幼犬/繁殖期」家族边界，严禁静默套用成年犬限蛋白/限磷/限脂临床上限，也禁止改挂需求分类或跳过确认直推开配；请先结合当前生命阶段 FEDIAF 下限逐条核查冲突，再用 propose_plan 提交适配当前阶段的营养方案等待人工确认。`,
    });
  } else if (
    options?.flow === 'CATALOG' &&
    options?.phase === 'PLAN' &&
    !state.plan &&
    options?.subScenario === '1A_EMPTY_TAXONOMY'
  ) {
    messages.push({
      role: 'system',
      content:
        '当前产品线处于场景 1A（全新空白系列，尚未设置任何需求分类）。请先调用 read_catalog_gap_analysis 扫描 4 个启用维度的货架空白与在研草稿防撞信息，结合避开「主蛋白 × 功能定位」冲突的原则给出 2–3 个优先立项建议并通过 ask 请老板选择确认，再调用 set_series_taxonomy 自动挂接分类（若老板首句已明确完整定位可直接确认/挂接）。',
    });
  } else if (
    options?.flow === 'CATALOG' &&
    options?.phase === 'PLAN' &&
    !state.plan &&
    options?.subScenario === '1B_HAS_TAXONOMY'
  ) {
    messages.push({
      role: 'system',
      content:
        '当前产品线处于场景 1B（全新空白系列，已带需求分类）。请先阅读本系列已生效分类（含节点业务定义 definition）并做「主蛋白 × 功能定位 × 货架现状」冲突体检：若存在冲突先用 ask 沟通并可代为调用 set_series_taxonomy 修改；无冲突且属于常规日常主食（未挂健康需求且无特殊约束）请调 start_routine_catalog_design 一口气进入配比；若有特殊健康/功能需求则先查本地知识库（必要时学术联网兜底）后调用 propose_plan 提交营养方案。',
    });
  }

  if (
    options?.phase === 'DESIGN' &&
    Array.isArray(state.workingTargets) &&
    state.workingTargets.length > 0
  ) {
    messages.push({
      role: 'system',
      content: `当前设计期内部微调目标（「本次调整目标」JSON，仅用于本次配比校验，不写入正式营养方案，也不写入 C 端报告）：\n${stringifyState(state.workingTargets)}`,
    });
  }

  if (options?.phase === 'DESIGN') {
    const stage = options.designStage ?? state.designStage ?? 'FOOD';
    const modePrefix =
      options.flow === 'CATALOG' ? '当前产品线设计子阶段' : '当前定制设计子阶段';
    messages.push({
      role: 'system',
      content:
        stage === 'SUPPLEMENT'
          ? `${modePrefix}：SUPPLEMENT（补剂与全项评估阶段；优先调用 solve_supplements 一次求解连续小数补剂配比，也可用 edit_recipe 微调补剂（新增带 supplementTargets）或食用盐/功能性油脂，改完立刻 assess 复核；钙磷比问题优先调钙补剂，不要盲目调用 reopen_food_stage）。`
          : `${modePrefix}：FOOD（食材与宏量阶段；只看宏量 preview_macros，达标后调用 finish_food_stage）。`,
    });
  }

  return messages;
}

/**
 * 定制模式方案修订的安全落库：已有已确认方案时不直接覆盖，挂在 pendingRevision 等待人工对比确认。
 */
export function pendingPlanRevisionUpdate(
  currentConfirmedPlan: AgentNutritionPlan,
  proposedRevision: AgentNutritionPlan,
) {
  const { pendingRevision: _ignoredCurrent, ...base } = currentConfirmedPlan;
  const { pendingRevision: _ignoredNext, ...next } = proposedRevision;
  return {
    plan: {
      ...base,
      pendingRevision: next,
    } as never,
    status: 'WAITING_USER' as const,
    endedAt: new Date(),
  };
}

/**
 * 定制模式方案修订的落库数据（已确认修订生效时使用）：更新方案且保持 planConfirmedAt。
 */
export function orderPlanRevisionUpdate(plan: AgentNutritionPlan) {
  const { pendingRevision: _ignored, ...clean } = plan;
  return {
    plan: clean as never,
  };
}

/**
 * 方案修订的落库数据：只更新方案本身，**不动** phase / selection。
 *
 * 旧实现会把 phase 退回 SELECT 并清空 selection，一次小改就要重选整份食材；
 * 现在改为“方案待重新确认”，由人工确认后继续核对现有选材/配方。
 */
export function planRevisionUpdate(plan: AgentNutritionPlan) {
  return {
    plan: plan as never,
    planConfirmedAt: null,
    status: 'WAITING_USER' as const,
    endedAt: new Date(),
  };
}

/**
 * 选材提交的落库数据：**永远**回到 SELECT、等待人工确认。
 *
 * 不再接受模型传的 `confirmed`：阶段推进只能由 `confirmSelection` 端点触发。
 */
export function selectionSubmissionUpdate(selection: AgentSelection) {
  const { confirmed: _confirmed, ...persisted } = selection;
  return {
    selection: persisted as never,
    phase: 'SELECT' as const,
    selectionConfirmedAt: null,
    status: 'WAITING_USER' as const,
    endedAt: new Date(),
  };
}
