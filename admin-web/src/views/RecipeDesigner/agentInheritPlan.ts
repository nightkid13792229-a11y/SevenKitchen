import type { AgentSession, InheritablePlanSource } from "@/api/recipeDesigner";

/**
 * 方案卡上方“沿用本单已确认的约束”入口的状态（2026-11-29）。
 *
 * - none：不显示（没有可沿用的、本份已确认、已进配方编辑、正在跑 AI）；
 * - inherit：还没沿用，点一下把两组约束搬过来；
 * - sync：已经沿用，但来源那份后来又改过，提示要不要再同步一次。
 *
 * 放在纯函数里，组件只负责渲染：这些条件比看起来多，单独测更稳。
 */
export type InheritPlanAction = "none" | "inherit" | "sync";

export function resolveInheritPlanAction(input: {
  source: InheritablePlanSource | null;
  session: Pick<AgentSession, "phase" | "planConfirmedAt" | "plan"> | null;
  running: boolean;
}): InheritPlanAction {
  const { source, session, running } = input;
  if (!source || running) return "none";
  if (session?.planConfirmedAt) return "none";
  if (session?.phase === "DESIGN") return "none";
  const inherited = session?.plan?.inheritedFrom;
  if (!inherited) return "inherit";
  if (inherited.draftId !== source.draftId) return "inherit";
  // 老数据没有指纹：退回比较时间，至少不会把“没改过”误判成改过。
  const unchanged = inherited.fingerprint
    ? inherited.fingerprint === source.fingerprint
    : inherited.confirmedAt === source.confirmedAt;
  return unchanged ? "none" : "sync";
}

/** 来源方案的确认时间，给按钮旁/方案卡上的一行说明用。 */
export function formatInheritedConfirmedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (input: number) => String(input).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}
