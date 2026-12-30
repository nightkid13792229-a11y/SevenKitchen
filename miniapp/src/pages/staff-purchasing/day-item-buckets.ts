export interface DailyPurchaseBucketItem {
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  shortageBaseQty: number;
  status: 'PENDING' | 'RECORDED' | 'NO_PURCHASE';
  records: ReadonlyArray<unknown>;
}

/**
 * 补剂统一由「备货提醒」长期网购管理，不进入「今日生产采购净缺口」；
 * 仅当某条补剂已有日采采购记录时保留在列表中，避免已花金额被隐藏或无法删除。
 */
export function isDailyShortfallItem(item: DailyPurchaseBucketItem): boolean {
  if (item.records.length > 0) return true;
  if (item.type === 'SUPPLEMENT') return false;
  return item.shortageBaseQty > 0.001 || item.status === 'NO_PURCHASE';
}

export function partitionDailyPurchaseItems<T extends DailyPurchaseBucketItem>(
  items: readonly T[],
): { shortfallItems: T[]; coveredItems: T[] } {
  const shortfallItems: T[] = [];
  const coveredItems: T[] = [];

  for (const item of items) {
    if (isDailyShortfallItem(item)) {
      shortfallItems.push(item);
    } else {
      coveredItems.push(item);
    }
  }

  return { shortfallItems, coveredItems };
}

export function getCoveredItemBadge(
  item: Pick<DailyPurchaseBucketItem, 'type' | 'shortageBaseQty'>,
): { label: string; tone: 'done' | 'muted' } {
  if (item.type === 'SUPPLEMENT' && item.shortageBaseQty > 0.001) {
    return { label: '走备货提醒', tone: 'muted' };
  }
  return { label: '库存足够', tone: 'done' };
}
