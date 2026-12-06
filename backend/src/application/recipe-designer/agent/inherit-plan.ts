/**
 * 同订单沿用已确认方案的两组约束（2026-11-29）。
 *
 * 一单同一只狗做多份时，数值约束与非数值约束是“跟狗走”的：由档案、
 * 疾病标准与忌口决定，和具体配方无关。第 2 份重新推导既慢，又容易和
 * 前一份对不上，所以允许把已确认方案的两组约束整组搬过来。
 *
 * 只搬约束，不搬摘要与理由：摘要/理由讲的是这一份的食材与取舍，
 * 照抄会和实际配方对不上。
 */
import { createHash } from 'node:crypto';
import type {
  AgentNutritionPlan,
  AgentPlanInheritedFrom,
} from './propose-plan';

/** 同订单里一份可沿用方案的来源（只带沿用需要的东西）。 */
export interface ConfirmedPlanSource {
  draftId: string;
  name: string;
  /**
   * ISO 时间：显式确认的时间；没点过确认但已经定稿（已就绪/已交付）的，
   * 用定稿时间。只作展示。
   */
  confirmedAt: string;
  plan: AgentNutritionPlan;
}

/** 给界面判断“要不要显示沿用入口”的轻量视图。 */
export interface InheritablePlanView {
  draftId: string;
  name: string;
  confirmedAt: string;
  constraintCount: number;
  nonNutrientCount: number;
  /** 两组约束的内容指纹：来源改过时用来提示“同步最新”。 */
  fingerprint: string;
}

/**
 * 键序无关的 JSON 序列化。
 *
 * 为什么不能用 JSON.stringify 直接比：plan 列是 JSONB，读回来是 Postgres
 * 规范化后的键序（短键在前），而 propose_plan 归一化时是新构造的对象
 * （插入序）。两边内容一样、键序不同，直接用 stringify 会判成“改过了”。
 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.keys(record)
      .sort()
      .reduce<Record<string, unknown>>((sorted, key) => {
        sorted[key] = sortKeysDeep(record[key]);
        return sorted;
      }, {});
  }
  return value;
}

/**
 * 两组约束的内容指纹。
 *
 * 为什么不用时间戳：方案确认后仍可能被修订，而“是否改过”只能看内容。
 * 指纹只取这两组，摘要/理由的改动不该触发“同步约束”。
 */
export function planConstraintsFingerprint(
  plan: Pick<AgentNutritionPlan, 'constraints' | 'nonNutrient'>,
): string {
  const text = canonicalJson({
    constraints: plan.constraints ?? [],
    nonNutrient: plan.nonNutrient ?? [],
  });
  return createHash('sha1').update(text).digest('hex').slice(0, 12);
}

/** 把来源方案投影成界面用的计数，不把整份方案发给前端。 */
export function toInheritablePlanView(
  source: ConfirmedPlanSource,
): InheritablePlanView {
  return {
    draftId: source.draftId,
    name: source.name,
    confirmedAt: source.confirmedAt,
    constraintCount: source.plan.constraints.length,
    nonNutrientCount: source.plan.nonNutrient.length,
    fingerprint: planConstraintsFingerprint(source.plan),
  };
}

/** 深拷贝：库里 JSON 取出来的是共享引用，绝不能把来源方案改坏。 */
function cloneConstraints(
  constraints: AgentNutritionPlan['constraints'],
): AgentNutritionPlan['constraints'] {
  return JSON.parse(JSON.stringify(constraints ?? []));
}

function cloneNonNutrient(
  nonNutrient: AgentNutritionPlan['nonNutrient'],
): AgentNutritionPlan['nonNutrient'] {
  return JSON.parse(JSON.stringify(nonNutrient ?? []));
}

/**
 * 用来源方案的两组约束生成本份方案。
 *
 * - 本份已有方案：保留它的摘要、理由与备注（讲的是这一份），只换两组约束；
 * - 本份还没有方案：摘要写一句“沿用自哪一份”，理由留空，等需要时再补。
 */
export function buildInheritedPlan(input: {
  source: ConfirmedPlanSource;
  existing?: AgentNutritionPlan | null;
  sourceScope?: 'SAME_ORDER' | 'HISTORY_ORDER';
  sourceOrderNo?: string;
}): AgentNutritionPlan {
  const { source, existing, sourceScope = 'SAME_ORDER', sourceOrderNo } = input;
  const summary = String(existing?.summary ?? '').trim();
  const rationale = String(existing?.rationale ?? '').trim();
  const notes = String(existing?.notes ?? '').trim();
  const inheritedFrom: AgentPlanInheritedFrom = {
    draftId: source.draftId,
    name: source.name,
    confirmedAt: source.confirmedAt,
    fingerprint: planConstraintsFingerprint(source.plan),
  };
  const fallbackSummary =
    sourceScope === 'HISTORY_ORDER'
      ? sourceOrderNo
        ? `沿用历史订单 ${sourceOrderNo}《${source.name}》营养方案的两组约束。`
        : `沿用历史订单《${source.name}》营养方案的两组约束。`
      : `沿用本单《${source.name}》营养方案的两组约束。`;

  return {
    summary: summary || fallbackSummary,
    ...(rationale ? { rationale } : {}),
    constraints: cloneConstraints(source.plan.constraints),
    nonNutrient: cloneNonNutrient(source.plan.nonNutrient),
    ...(notes ? { notes } : {}),
    inheritedFrom,
  };
}

/** 两组约束内容是否一致：键序无关，顺序有关（顺序变了就是重排，仍算改过）。 */
function sameConstraints(left: unknown[] | undefined, right: unknown[] | undefined): boolean {
  return canonicalJson(left ?? []) === canonicalJson(right ?? []);
}

/**
 * 修订方案后决定“沿用自”标记还留不留。
 *
 * 只改摘要/理由、两组约束没动 → 仍是沿用，标记保留；
 * 只要约束有一条变了 → 已经是本份自己的方案，标记去掉，不误导人。
 */
export function keepInheritedMarker(input: {
  previous: AgentNutritionPlan | null;
  next: AgentNutritionPlan;
}): AgentNutritionPlan {
  const marker = input.previous?.inheritedFrom;
  if (!marker) return input.next;
  if (
    !sameConstraints(input.previous?.constraints, input.next.constraints) ||
    !sameConstraints(input.previous?.nonNutrient, input.next.nonNutrient)
  ) {
    // 调用方可能把旧标记一起带进来（浅拷贝），这里明确去掉。
    const { inheritedFrom: _dropped, ...rest } = input.next;
    return rest;
  }
  return { ...input.next, inheritedFrom: marker };
}
