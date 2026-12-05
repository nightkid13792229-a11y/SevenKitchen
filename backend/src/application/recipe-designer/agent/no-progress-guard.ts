/**
 * 运行期"没有进展"的保护。
 *
 * 2026-11-29 生产事故：模型对同一份配方连续调用 preview_assessment 277 次
 * （约每 2.5 秒一次），配方一字未改、结果完全一样，一直跑到上下文撑爆
 * HTTP 400 才停；期间草稿被运行锁占着，用户发什么都 409。
 *
 * assess 早有"连续无进展"判断，试算（preview_assessment）没有。这里补上：
 * 同一份结果指纹累计出现到上限，就让运行停下来交回用户。
 */
export class NoProgressGuard {
  private readonly counts = new Map<string, number>();

  constructor(private readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`NoProgressGuard 的上限必须是正整数：${limit}`);
    }
  }

  /**
   * 记录一次结果指纹。
   *
   * 用"累计"而不是"连续"：模型在两种结果之间来回横跳同样是空转，
   * 连续计数会让 A/B 交替永远触发不了。
   *
   * @returns true 表示这次已经到上限，应当停机。
   */
  hit(fingerprint: string): boolean {
    const next = (this.counts.get(fingerprint) ?? 0) + 1;
    this.counts.set(fingerprint, next);
    return next >= this.limit;
  }
}

/** 一次工具结果的指纹：内容相同就是同一个指纹。 */
export function previewFingerprint(outcome: {
  ok: boolean;
  data?: unknown;
  error?: unknown;
}): string {
  return JSON.stringify([outcome.ok, outcome.data ?? outcome.error ?? null]);
}

/** 食材阶段宏量试算的结果指纹：只对宏量关键数值做稳定指纹。 */
export function macroPreviewFingerprint(outcome: {
  ok: boolean;
  data?: unknown;
  error?: unknown;
}): string {
  if (!outcome.ok) {
    return JSON.stringify([false, outcome.error ?? null]);
  }
  return JSON.stringify([true, outcome.data ?? null]);
}

/** 同一份试算结果最多容忍几次；超过就停机。 */
export const MAX_REPEATED_PREVIEWS = 5;
