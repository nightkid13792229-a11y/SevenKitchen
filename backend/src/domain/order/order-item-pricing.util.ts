import { Order } from './order.entity';
import { OrderItem } from './order-item.entity';
import type { OrderItemPricingSnapshot } from './pricing-breakdown-snapshot';

export interface ResolvedOrderItemPricing {
  orderItemId: string;
  recipeId: string;
  itemOriginalTotal: number;
  discountRate: number;
  discountTag: string;
  discountAmount: number;
  itemDisplayTotal: number;
}

/**
 * 使用最大余数法（Hamilton 方法）将浮点金额列表按分（0.01 元）四舍五入，
 * 严格保证结果之和与 targetTotal 一分不差。
 */
export function reconcileAmountsToTarget(
  rawAmounts: number[],
  targetTotal: number,
): number[] {
  if (rawAmounts.length === 0) return [];
  const targetCents = Math.round(targetTotal * 100);
  const rawCents = rawAmounts.map((v) => Math.max(0, Number(v) || 0) * 100);
  const floored = rawCents.map((c) => Math.floor(c));
  const currentSum = floored.reduce((s, c) => s + c, 0);
  let diff = targetCents - currentSum;

  const indexed = rawCents.map((c, idx) => ({
    idx,
    frac: c - Math.floor(c),
    raw: c,
  }));

  if (diff > 0) {
    indexed.sort((a, b) => b.frac - a.frac || b.raw - a.raw || a.idx - b.idx);
    for (let i = 0; i < diff; i += 1) {
      const target = indexed[i % indexed.length]!;
      floored[target.idx]! += 1;
    }
  } else if (diff < 0) {
    indexed.sort((a, b) => a.frac - b.frac || b.raw - a.raw || a.idx - b.idx);
    let remaining = -diff;
    let cursor = 0;
    let guard = 0;
    const maxLoops = (remaining + 1) * Math.max(1, indexed.length);
    while (remaining > 0 && guard < maxLoops) {
      guard += 1;
      const hasPositive = floored.some((c) => c > 0);
      if (!hasPositive) break;
      const idx = indexed[cursor % indexed.length]!.idx;
      cursor += 1;
      if (floored[idx]! > 0) {
        floored[idx]! -= 1;
        remaining -= 1;
      }
    }
  }

  return floored.map((c) => Math.round(c) / 100);
}

function getItemRecipeId(item: OrderItem): string {
  const snap = (item.recipeSnapshot ?? {}) as Record<string, any>;
  return String(snap.recipeId || snap.id || '');
}

/**
 * 统一解析订单中每一道食谱的实际成交价（含分摊运费与周期折扣）。
 *
 * 优先级：
 * 1. 读取订单定价快照中已固化的 `itemPricingDetails`（按 orderItemId 匹配，其次按顺序/recipeId 兜底）；
 * 2. 单菜订单直接归属整单 `amountTotal`；
 * 3. 老的多菜历史订单（无 itemPricingDetails 快照）按各菜净重比例分摊 `amountTotal`，
 *    并用最大余数法兜底确保各菜之和严格等于 `order.amountTotal`。
 */
export function resolveOrderItemPricingMap(
  order: Pick<Order, 'items' | 'amountTotal' | 'pricingBreakdownSnapshot'>,
): Map<string, ResolvedOrderItemPricing> {
  const result = new Map<string, ResolvedOrderItemPricing>();
  const items = order.items ?? [];
  if (items.length === 0) return result;

  const snapshot = order.pricingBreakdownSnapshot;
  const details: OrderItemPricingSnapshot[] = Array.isArray(
    snapshot?.itemPricingDetails,
  )
    ? snapshot.itemPricingDetails
    : [];

  if (details.length > 0) {
    const byOrderItemId = new Map<string, OrderItemPricingSnapshot>();
    for (const detail of details) {
      if (detail.orderItemId) {
        byOrderItemId.set(detail.orderItemId, detail);
      }
    }

    const usedDetailIndices = new Set<number>();
    let allMatched = true;
    const matchedEntries: Array<{
      item: OrderItem;
      detail: OrderItemPricingSnapshot;
    }> = [];

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      let detail = byOrderItemId.get(item.id);
      if (!detail) {
        const recipeId = getItemRecipeId(item);
        const matchIdx = details.findIndex(
          (d, idx) =>
            !usedDetailIndices.has(idx) &&
            (d.recipeId === recipeId || idx === i),
        );
        if (matchIdx >= 0) {
          usedDetailIndices.add(matchIdx);
          detail = details[matchIdx];
        }
      }
      if (!detail) {
        allMatched = false;
        break;
      }
      matchedEntries.push({ item, detail });
    }

    if (allMatched && matchedEntries.length === items.length) {
      const orderTotal = Math.max(0, Number(order.amountTotal ?? 0));
      const snapshotSum = matchedEntries.reduce(
        (sum, e) => sum + Math.max(0, Number(e.detail.itemDisplayTotal ?? 0)),
        0,
      );
      const needsRescale = Math.abs(snapshotSum - orderTotal) >= 0.01;
      const totalWeight = matchedEntries.reduce(
        (sum, e) => sum + Math.max(0, Number(e.item.quantityG) || 0),
        0,
      );
      const rescaledTotals = needsRescale
        ? reconcileAmountsToTarget(
            snapshotSum > 0
              ? matchedEntries.map(
                  (e) =>
                    (Math.max(0, Number(e.detail.itemDisplayTotal ?? 0)) /
                      snapshotSum) *
                    orderTotal,
                )
              : matchedEntries.map((e) =>
                  totalWeight > 0
                    ? (Math.max(0, Number(e.item.quantityG) || 0) /
                        totalWeight) *
                      orderTotal
                    : orderTotal / matchedEntries.length,
                ),
            orderTotal,
          )
        : null;

      for (let idx = 0; idx < matchedEntries.length; idx += 1) {
        const { item, detail } = matchedEntries[idx]!;
        const rawOriginal = Number(
          detail.itemOriginalTotal ?? detail.itemDisplayTotal,
        );
        const itemDisplayTotal = rescaledTotals
          ? (rescaledTotals[idx] ?? 0)
          : Number(detail.itemDisplayTotal);
        const discountAmount = rescaledTotals
          ? Math.max(0, Math.round((rawOriginal - itemDisplayTotal) * 100) / 100)
          : Number(detail.discountAmount ?? 0);
        result.set(item.id, {
          orderItemId: item.id,
          recipeId: detail.recipeId || getItemRecipeId(item),
          itemOriginalTotal: rawOriginal,
          discountRate: Number(detail.discountRate ?? 1.0),
          discountTag: detail.discountTag ?? '',
          discountAmount,
          itemDisplayTotal,
        });
      }
      return result;
    }
  }

  const orderTotal = Math.max(0, Number(order.amountTotal ?? 0));
  const originalOrderTotal = Math.max(
    orderTotal,
    Number(snapshot?.originalTotalPrice ?? orderTotal),
  );
  const orderDiscountRate = Number(snapshot?.discountRate ?? 1.0);
  const orderDiscountAmount = Math.max(
    0,
    Math.round((originalOrderTotal - orderTotal) * 100) / 100,
  );
  const orderDiscountTag =
    orderDiscountRate < 1
      ? `${Math.round(orderDiscountRate * 1000) / 10 % 10 === 0 ? Math.round(orderDiscountRate * 10) : Math.round(orderDiscountRate * 1000) / 10}折`
      : '';

  if (items.length === 1) {
    const item = items[0]!;
    result.set(item.id, {
      orderItemId: item.id,
      recipeId: getItemRecipeId(item),
      itemOriginalTotal: Math.round(originalOrderTotal * 100) / 100,
      discountRate: orderDiscountRate,
      discountTag: orderDiscountTag,
      discountAmount: orderDiscountAmount,
      itemDisplayTotal: Math.round(orderTotal * 100) / 100,
    });
    return result;
  }

  // Legacy multi-recipe order fallback: allocate by quantityG with cent-exact reconciliation
  const totalWeight = items.reduce(
    (sum, it) => sum + Math.max(0, Number(it.quantityG) || 0),
    0,
  );
  const rawShares = items.map((it) =>
    totalWeight > 0
      ? (Math.max(0, Number(it.quantityG) || 0) / totalWeight) * orderTotal
      : orderTotal / items.length,
  );
  const reconciledDisplayTotals = reconcileAmountsToTarget(
    rawShares,
    orderTotal,
  );
  const rawOriginalShares = items.map((it) =>
    totalWeight > 0
      ? (Math.max(0, Number(it.quantityG) || 0) / totalWeight) *
        originalOrderTotal
      : originalOrderTotal / items.length,
  );
  const reconciledOriginalTotals = reconcileAmountsToTarget(
    rawOriginalShares,
    originalOrderTotal,
  );

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const itemDisplayTotal = reconciledDisplayTotals[i] ?? 0;
    const itemOriginalTotal = Math.max(
      itemDisplayTotal,
      reconciledOriginalTotals[i] ?? itemDisplayTotal,
    );
    const discountAmount = Math.max(
      0,
      Math.round((itemOriginalTotal - itemDisplayTotal) * 100) / 100,
    );
    result.set(item.id, {
      orderItemId: item.id,
      recipeId: getItemRecipeId(item),
      itemOriginalTotal,
      discountRate: discountAmount > 0 ? orderDiscountRate : 1.0,
      discountTag: discountAmount > 0 ? orderDiscountTag : '',
      discountAmount,
      itemDisplayTotal,
    });
  }

  return result;
}
