import { describe, expect, it } from 'vitest';
import {
  getCoveredItemBadge,
  isDailyShortfallItem,
  partitionDailyPurchaseItems,
  type DailyPurchaseBucketItem,
} from './day-item-buckets';

const makeItem = (
  overrides: Partial<DailyPurchaseBucketItem & { name: string }> = {},
) => ({
  name: '测试原料',
  type: 'FOOD' as const,
  shortageBaseQty: 0,
  status: 'PENDING' as const,
  records: [] as unknown[],
  ...overrides,
});

describe('daily purchasing item bucketing', () => {
  it('excludes supplements without records from 今日生产采购净缺口 even with shortage or NO_PURCHASE status', () => {
    const items = [
      makeItem({ name: '鸡胸肉', type: 'FOOD', shortageBaseQty: 500, status: 'PENDING' }),
      makeItem({ name: '胡萝卜', type: 'FOOD', shortageBaseQty: 0, status: 'PENDING' }),
      makeItem({ name: '牛肉', type: 'FOOD', shortageBaseQty: 300, status: 'NO_PURCHASE' }),
      makeItem({ name: '鱼油（库存够，建单标了无需采购）', type: 'SUPPLEMENT', shortageBaseQty: 0, status: 'NO_PURCHASE' }),
      makeItem({ name: '海藻粉（库存不足，建单标了无需采购）', type: 'SUPPLEMENT', shortageBaseQty: 12, status: 'NO_PURCHASE' }),
      makeItem({ name: '维E（历史旧单未标无需采购）', type: 'SUPPLEMENT', shortageBaseQty: 5, status: 'PENDING' }),
      makeItem({ name: '钙粉（历史已录采购记录）', type: 'SUPPLEMENT', shortageBaseQty: 10, status: 'RECORDED', records: [{ id: 'rec-1' }] }),
    ];

    const { shortfallItems, coveredItems } = partitionDailyPurchaseItems(items);

    expect(shortfallItems.map((i) => i.name)).toEqual([
      '鸡胸肉',
      '牛肉',
      '钙粉（历史已录采购记录）',
    ]);
    expect(coveredItems.map((i) => i.name)).toEqual([
      '胡萝卜',
      '鱼油（库存够，建单标了无需采购）',
      '海藻粉（库存不足，建单标了无需采购）',
      '维E（历史旧单未标无需采购）',
    ]);
  });

  it('keeps food items with records in shortfallItems even if shortage becomes 0', () => {
    const recordedFood = makeItem({
      name: '南瓜',
      type: 'FOOD',
      shortageBaseQty: 0,
      status: 'RECORDED',
      records: [{ id: 'rec-2' }],
    });
    expect(isDailyShortfallItem(recordedFood)).toBe(true);
  });

  it('labels stock-short supplements in the collapsed detail area as 走备货提醒', () => {
    expect(getCoveredItemBadge({ type: 'SUPPLEMENT', shortageBaseQty: 8 })).toEqual({
      label: '走备货提醒',
      tone: 'muted',
    });
    expect(getCoveredItemBadge({ type: 'SUPPLEMENT', shortageBaseQty: 0 })).toEqual({
      label: '库存足够',
      tone: 'done',
    });
    expect(getCoveredItemBadge({ type: 'FOOD', shortageBaseQty: 0 })).toEqual({
      label: '库存足够',
      tone: 'done',
    });
  });
});
