/**
 * 盘点草稿的「按项版本化」保存队列。
 *
 * 为什么不能在一次请求成功后直接 `dirty.clear()`：
 * 1. 输入数字 800ms 后自动保存会发一条 `confirmed: false` 的请求；
 * 2. 用户刚好在这次自动保存还在路上时点了「确认」（`confirmed: true`）；
 * 3. 如果自动保存一回来就把共享的 dirty / pendingConfirm 整份清空，
 *    刚刚排队的「确认」指令就会被静默吞掉，本地假装已确认、服务器却停留在「待确认」。
 *
 * 改成每项维护单调递增的版本号：请求发出去前拍快照，请求成功时只清理
 * 「版本号没再变过」的那批项；期间新来的确认或改动一律保留，并在下一轮立即补发。
 */

export interface StocktakeSaveBatch {
  portionIds: string[];
  lineIds: string[];
  portionConfirmed: Set<string>;
  lineConfirmed: Set<string>;
}

export interface StocktakeSaveQueue {
  dirtyPortions: Set<string>;
  dirtyLines: Set<string>;
  pendingConfirmPortions: Set<string>;
  pendingConfirmLines: Set<string>;
  markPortionDirty(id: string, confirm: boolean): number;
  markLineDirty(id: string, confirm: boolean): number;
  forgetPortion(id: string): void;
  forgetLine(id: string): void;
  cancelPortionConfirm(id: string, expectedVersion: number): void;
  cancelLineConfirm(id: string, expectedVersion: number): void;
  getPortionVersion(id: string): number;
  getLineVersion(id: string): number;
  hasDirty(): boolean;
  reset(): void;
  flush(send: (batch: StocktakeSaveBatch) => Promise<boolean>): Promise<boolean>;
}

export function createStocktakeSaveQueue(): StocktakeSaveQueue {
  const dirtyPortions = new Set<string>();
  const dirtyLines = new Set<string>();
  const pendingConfirmPortions = new Set<string>();
  const pendingConfirmLines = new Set<string>();
  const portionVersions = new Map<string, number>();
  const lineVersions = new Map<string, number>();

  let mutationSeq = 0;
  let inFlight: Promise<boolean> | null = null;

  const bumpPortionVersion = (id: string): number => {
    const next = (portionVersions.get(id) ?? 0) + 1;
    portionVersions.set(id, next);
    mutationSeq += 1;
    return next;
  };

  const bumpLineVersion = (id: string): number => {
    const next = (lineVersions.get(id) ?? 0) + 1;
    lineVersions.set(id, next);
    mutationSeq += 1;
    return next;
  };

  const markPortionDirty = (id: string, confirm: boolean): number => {
    const version = bumpPortionVersion(id);
    dirtyPortions.add(id);
    if (confirm) {
      pendingConfirmPortions.add(id);
    } else {
      pendingConfirmPortions.delete(id);
    }
    return version;
  };

  const markLineDirty = (id: string, confirm: boolean): number => {
    const version = bumpLineVersion(id);
    dirtyLines.add(id);
    if (confirm) {
      pendingConfirmLines.add(id);
    } else {
      pendingConfirmLines.delete(id);
    }
    return version;
  };

  const forgetPortion = (id: string) => {
    bumpPortionVersion(id);
    dirtyPortions.delete(id);
    pendingConfirmPortions.delete(id);
  };

  const forgetLine = (id: string) => {
    bumpLineVersion(id);
    dirtyLines.delete(id);
    pendingConfirmLines.delete(id);
  };

  const cancelPortionConfirm = (id: string, expectedVersion: number) => {
    if ((portionVersions.get(id) ?? 0) === expectedVersion) {
      pendingConfirmPortions.delete(id);
    }
  };

  const cancelLineConfirm = (id: string, expectedVersion: number) => {
    if ((lineVersions.get(id) ?? 0) === expectedVersion) {
      pendingConfirmLines.delete(id);
    }
  };

  const getPortionVersion = (id: string): number => portionVersions.get(id) ?? 0;
  const getLineVersion = (id: string): number => lineVersions.get(id) ?? 0;
  const hasDirty = (): boolean => dirtyPortions.size > 0 || dirtyLines.size > 0;

  const reset = () => {
    dirtyPortions.clear();
    dirtyLines.clear();
    pendingConfirmPortions.clear();
    pendingConfirmLines.clear();
    portionVersions.clear();
    lineVersions.clear();
    mutationSeq += 1;
  };

  const flush = async (
    send: (batch: StocktakeSaveBatch) => Promise<boolean>,
  ): Promise<boolean> => {
    while (true) {
      if (inFlight) {
        const seqBeforeWait = mutationSeq;
        const ok = await inFlight;
        if (!ok && mutationSeq === seqBeforeWait) {
          return false;
        }
        continue;
      }

      if (!hasDirty()) {
        return true;
      }

      const portionIds = Array.from(dirtyPortions);
      const lineIds = Array.from(dirtyLines);
      const sentPortionVersions = new Map<string, number>(
        portionIds.map((id) => [id, getPortionVersion(id)]),
      );
      const sentLineVersions = new Map<string, number>(
        lineIds.map((id) => [id, getLineVersion(id)]),
      );
      const portionConfirmed = new Set<string>(
        portionIds.filter((id) => pendingConfirmPortions.has(id)),
      );
      const lineConfirmed = new Set<string>(
        lineIds.filter((id) => pendingConfirmLines.has(id)),
      );

      const task = (async () => {
        try {
          const ok = await send({
            portionIds,
            lineIds,
            portionConfirmed,
            lineConfirmed,
          });
          if (ok) {
            for (const [id, sentVersion] of sentPortionVersions) {
              if (getPortionVersion(id) === sentVersion) {
                dirtyPortions.delete(id);
                pendingConfirmPortions.delete(id);
              }
            }
            for (const [id, sentVersion] of sentLineVersions) {
              if (getLineVersion(id) === sentVersion) {
                dirtyLines.delete(id);
                pendingConfirmLines.delete(id);
              }
            }
          }
          return ok;
        } finally {
          inFlight = null;
        }
      })();

      inFlight = task;
      const ok = await task;
      if (!ok) {
        return false;
      }
    }
  };

  return {
    dirtyPortions,
    dirtyLines,
    pendingConfirmPortions,
    pendingConfirmLines,
    markPortionDirty,
    markLineDirty,
    forgetPortion,
    forgetLine,
    cancelPortionConfirm,
    cancelLineConfirm,
    getPortionVersion,
    getLineVersion,
    hasDirty,
    reset,
    flush,
  };
}
