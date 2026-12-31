/**
 * 试吃装前端纯函数规则真源（供顾客端详情、员工端订单详情与 Vitest 行为单测共用）。
 */

export function resolveTastingPackShippingDisplay(params: {
  sets: number;
  hasQuote: boolean;
  quoteShippingDate?: string | null;
  quoteIsShipsToday?: boolean | null;
  packShippingDate?: string | null;
  packIsShipsToday?: boolean | null;
  formatText: (dateStr: string, isShipsToday: boolean) => string;
}): string {
  if (params.hasQuote) {
    return params.formatText(
      String(params.quoteShippingDate || ''),
      Boolean(params.quoteIsShipsToday),
    );
  }
  // 切到 2/3 套但预览接口失败时，严禁静默回退到 1 套的「今日发货」承诺
  if (params.sets > 1) {
    return '以结算页确认为准';
  }
  return params.formatText(
    String(params.packShippingDate || ''),
    Boolean(params.packIsShipsToday),
  );
}

export function canShowStaffAftersaleReship(params: {
  isAdmin: boolean;
  orderType?: string | null;
  orderStatus?: string | null;
  aftersaleType?: string | null;
  shippedAt?: string | Date | null;
}): boolean {
  if (params.orderType !== 'TASTING_PACK') return false;
  if (params.orderStatus !== 'AFTERSALE') return false;
  if (!params.shippedAt) return false;
  if (params.aftersaleType === 'REFUND' && !params.isAdmin) return false;
  return true;
}

export function canStaffRefundStopOrder(params: {
  orderType?: string | null;
  orderStatus?: string | null;
  isLockedFreshFoodStage: boolean;
  cancelPreviewCancellable?: boolean | null;
  totalRefundedAmount: number;
  refundDraftAmount: number;
  orderTotal: number;
}): boolean {
  if (params.isLockedFreshFoodStage) return false;
  const status = String(params.orderStatus || '');
  const isTasting = params.orderType === 'TASTING_PACK';

  if (status === 'PAID') {
    if (params.cancelPreviewCancellable === false) return false;
  } else if (
    isTasting &&
    ['PURCHASING', 'IN_PRODUCTION', 'FREEZING'].includes(status)
  ) {
    if (params.cancelPreviewCancellable === false) return false;
  } else if (status !== 'AFTERSALE') {
    return false;
  }

  const amount = Math.round(params.refundDraftAmount * 100) / 100;
  return (
    amount > 0 &&
    params.totalRefundedAmount + amount + 0.005 >= params.orderTotal
  );
}

export function computeTastingPackMinPrice(
  items: Array<{ unitPrice?: number | string | null }>,
  fallback: number,
): number {
  const validPrices = items
    .map((item) => Number(item.unitPrice))
    .filter((p) => Number.isFinite(p) && p > 0);
  return validPrices.length > 0 ? Math.min(...validPrices) : fallback;
}
