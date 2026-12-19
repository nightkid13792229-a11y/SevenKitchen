/**
 * 统一「预计可发货日」与「今日可发」纯规则引擎（2026-12-20）。
 *
 * 规则真源：后台订单中心、今日待发清单接口、Web 后台、小程序共用同一份判定。
 * 全部按上海时区（Asia/Shanghai, UTC+8）早 06:00 窗口计算：
 *   - 00:00–05:59 入急冻 → 当天 06:00 生效（冻满 1 天）
 *   - 06:00–23:59 入急冻 → 次日 06:00 生效
 *   - 已部分退款不排除，照常进入今日可发；仅拦截退款处理中 / 已全额退款 / 售后中
 */

import { TimezoneUtil } from '../../utils/timezone.util';

export type ShippingReadiness =
  | 'READY_TODAY'
  | 'BLOCKED'
  | 'UPCOMING'
  | 'NOT_APPLICABLE';

export interface ShippingReadinessResult {
  expectedShippingDate: string | null;
  shippingReadiness: ShippingReadiness;
  shippingBlockReason: string | null;
  isShippingOverdue: boolean;
  shippingOverdueDays: number;
  needsPackingConfirm: boolean;
  unlockAt: string | null;
}

export interface FoodShippingReadinessInput {
  type: string;
  status: string;
  isSelfUse?: boolean | null;
  noShippingRequired?: boolean | null;
  needsRefundReview?: boolean | null;
  isRefundProcessing?: boolean | null;
  refundState?: 'NONE' | 'PARTIAL' | 'FULL' | null;
  targetProductionDate?: Date | string | null;
  promisedShippingDate?: Date | string | null;
  freezingSince?: Date | string | null;
  fallbackFreezingAt?: Date | string | null;
  /** 试吃装：仍有待制作补齐的 100g 试吃袋总数 */
  pendingProductionBags?: number | null;
  /** 试吃装现货：当前可用库存是否仅剩未冻满的新批次 */
  hasUnfrozenSpotOnly?: boolean | null;
}

export interface SupplementShippingReadinessInput {
  status: string;
  hasOpenAftersale?: boolean | null;
  isRefundProcessing?: boolean | null;
  refundState?: 'NONE' | 'PARTIAL' | 'FULL' | null;
  packingDate?: Date | string | null;
  paidAt?: Date | string | null;
  cutoffTime?: string | null;
  totalItemCount?: number | null;
  unpackedItemCount?: number | null;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 上海某时刻的小时数（0–23） */
function getShanghaiHour(input: Date): number {
  const shanghai = new Date(input.getTime() + 8 * 60 * 60 * 1000);
  return shanghai.getUTCHours();
}

/**
 * 当前时刻所属「早 06:00 急冻窗口」起点：
 *   - 若当前上海时间 >= 06:00，返回今日 06:00（UTC+8）
 *   - 若当前上海时间 < 06:00，返回昨日 06:00（UTC+8）
 *
 * 在此窗口起点之后新入库/新入急冻的批次，均尚未跨越下一个早 06:00，视为未冻满 1 天。
 */
export function getCurrentFreezeWindowStart(now: Date = new Date()): Date {
  const todayKey = TimezoneUtil.shanghaiDateKey(now);
  const hour = getShanghaiHour(now);
  if (hour >= 6) {
    return new Date(`${todayKey}T06:00:00+08:00`);
  }
  const yesterday = TimezoneUtil.addDays(TimezoneUtil.parseDateOnly(todayKey), -1);
  return new Date(`${yesterday.toISOString().slice(0, 10)}T06:00:00+08:00`);
}

/**
 * 计算某笔订单入急冻后的「可发生效时刻」（早 06:00 口径）：
 *   - 上海 00:00–05:59 入急冻 → 当天 06:00 生效
 *   - 上海 06:00–23:59 入急冻 → 次日 06:00 生效
 */
export function resolveFreezingUnlockAt(freezingSince: Date): Date {
  const dayKey = TimezoneUtil.shanghaiDateKey(freezingSince);
  const hour = getShanghaiHour(freezingSince);
  if (hour < 6) {
    return new Date(`${dayKey}T06:00:00+08:00`);
  }
  const nextDay = TimezoneUtil.addDays(TimezoneUtil.parseDateOnly(dayKey), 1);
  return new Date(`${nextDay.toISOString().slice(0, 10)}T06:00:00+08:00`);
}

/** 两个 YYYY-MM-DD 日历日之差（later - earlier） */
export function diffCalendarDays(earlierDateKey: string, laterDateKey: string): number {
  const a = TimezoneUtil.parseDateOnly(earlierDateKey).getTime();
  const b = TimezoneUtil.parseDateOnly(laterDateKey).getTime();
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

/** 按净重推荐泡沫箱型（>5kg 标超重提醒） */
export function recommendFoamBox(netWeightG: number): {
  boxName: '4号箱' | '3号箱';
  overweightWarning: boolean;
} {
  if (netWeightG <= 2500) {
    return { boxName: '4号箱', overweightWarning: false };
  }
  return {
    boxName: '3号箱',
    overweightWarning: netWeightG > 5000,
  };
}

function notApplicable(
  expectedShippingDate: string | null = null,
  reason: string | null = null,
): ShippingReadinessResult {
  return {
    expectedShippingDate,
    shippingReadiness: 'NOT_APPLICABLE',
    shippingBlockReason: reason,
    isShippingOverdue: false,
    shippingOverdueDays: 0,
    needsPackingConfirm: false,
    unlockAt: null,
  };
}

export function evaluateFoodShippingReadiness(
  input: FoodShippingReadinessInput,
  now: Date = new Date(),
): ShippingReadinessResult {
  const status = String(input.status || '').toUpperCase();
  if (
    ['INIT', 'PENDING_PAYMENT', 'SHIPPED', 'COMPLETED', 'CANCELLED'].includes(
      status,
    )
  ) {
    return notApplicable();
  }
  if (input.isSelfUse) {
    return notApplicable(null, '自用单免发');
  }
  if (input.noShippingRequired) {
    return notApplicable(null, '无需发货');
  }

  const todayKey = TimezoneUtil.shanghaiDateKey(now);
  const targetProd = toDate(input.targetProductionDate);
  const promised = toDate(input.promisedShippingDate);
  const defaultUpcomingDate = promised
    ? TimezoneUtil.shanghaiDateKey(promised)
    : targetProd
      ? TimezoneUtil.shanghaiDateKey(
          TimezoneUtil.addDays(TimezoneUtil.toShanghaiDateOnly(targetProd), 1),
        )
      : null;

  if (status === 'AFTERSALE' || input.needsRefundReview) {
    return {
      expectedShippingDate: defaultUpcomingDate,
      shippingReadiness: 'BLOCKED',
      shippingBlockReason: '售后中 / 退款待审核',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: null,
    };
  }
  if (input.isRefundProcessing) {
    return {
      expectedShippingDate: defaultUpcomingDate,
      shippingReadiness: 'BLOCKED',
      shippingBlockReason: '退款处理中',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: null,
    };
  }
  if (input.refundState === 'FULL') {
    return {
      expectedShippingDate: defaultUpcomingDate,
      shippingReadiness: 'BLOCKED',
      shippingBlockReason: '已全额退款',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: null,
    };
  }

  // 注：refundState === 'PARTIAL' 不排除、不拦截，照常继续判定

  const isTasting = String(input.type || '').toUpperCase() === 'TASTING_PACK';

  if (isTasting) {
    const pendingBags = Number(input.pendingProductionBags ?? 0);
    if (pendingBags > 0) {
      return {
        expectedShippingDate: defaultUpcomingDate,
        shippingReadiness: 'BLOCKED',
        shippingBlockReason: '试吃袋缺口制作中',
        isShippingOverdue: false,
        shippingOverdueDays: 0,
        needsPackingConfirm: false,
        unlockAt: null,
      };
    }

    if (status === 'FREEZING') {
      const effectiveFreeze =
        toDate(input.freezingSince) ??
        toDate(input.fallbackFreezingAt) ??
        (targetProd
          ? new Date(
              `${TimezoneUtil.shanghaiDateKey(targetProd)}T18:00:00+08:00`,
            )
          : null);
      if (!effectiveFreeze) {
        return {
          expectedShippingDate: todayKey,
          shippingReadiness: 'READY_TODAY',
          shippingBlockReason: null,
          isShippingOverdue: false,
          shippingOverdueDays: 0,
          needsPackingConfirm: false,
          unlockAt: null,
        };
      }
      const unlockAt = resolveFreezingUnlockAt(effectiveFreeze);
      const unlockDateKey = TimezoneUtil.shanghaiDateKey(unlockAt);
      if (now.getTime() >= unlockAt.getTime()) {
        const overdueDays = Math.max(0, diffCalendarDays(unlockDateKey, todayKey));
        return {
          expectedShippingDate: unlockDateKey,
          shippingReadiness: 'READY_TODAY',
          shippingBlockReason: null,
          isShippingOverdue: overdueDays > 0,
          shippingOverdueDays: overdueDays,
          needsPackingConfirm: false,
          unlockAt: unlockAt.toISOString(),
        };
      }
      return {
        expectedShippingDate: unlockDateKey,
        shippingReadiness: 'UPCOMING',
        shippingBlockReason:
          unlockDateKey === todayKey
            ? '冷冻中 · 今早6点可发'
            : '冷冻中 · 明早6点可发',
        isShippingOverdue: false,
        shippingOverdueDays: 0,
        needsPackingConfirm: false,
        unlockAt: unlockAt.toISOString(),
      };
    }

    if (status === 'PAID') {
      const expectedDate = promised
        ? TimezoneUtil.shanghaiDateKey(promised)
        : todayKey;
      if (input.hasUnfrozenSpotOnly) {
        const tomorrowKey = TimezoneUtil.addDays(
          TimezoneUtil.parseDateOnly(todayKey),
          1,
        )
          .toISOString()
          .slice(0, 10);
        const nextDate = expectedDate > tomorrowKey ? expectedDate : tomorrowKey;
        return {
          expectedShippingDate: nextDate,
          shippingReadiness: 'UPCOMING',
          shippingBlockReason: '试吃袋冷冻中（未满1天）',
          isShippingOverdue: false,
          shippingOverdueDays: 0,
          needsPackingConfirm: false,
          unlockAt: `${nextDate}T06:00:00+08:00`,
        };
      }
      if (expectedDate <= todayKey) {
        const overdueDays = Math.max(0, diffCalendarDays(expectedDate, todayKey));
        return {
          expectedShippingDate: expectedDate,
          shippingReadiness: 'READY_TODAY',
          shippingBlockReason: null,
          isShippingOverdue: overdueDays > 0,
          shippingOverdueDays: overdueDays,
          needsPackingConfirm: false,
          unlockAt: null,
        };
      }
      return {
        expectedShippingDate: expectedDate,
        shippingReadiness: 'UPCOMING',
        shippingBlockReason: '预计次日发',
        isShippingOverdue: false,
        shippingOverdueDays: 0,
        needsPackingConfirm: false,
        unlockAt: null,
      };
    }

    return {
      expectedShippingDate: defaultUpcomingDate,
      shippingReadiness: 'UPCOMING',
      shippingBlockReason: defaultUpcomingDate ? '制作中，完工急冻后可发' : '待排期',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: null,
    };
  }

  // 成品鲜食（FRESH_FOOD / 常规鲜食单）
  if (status === 'FREEZING') {
    const effectiveFreeze =
      toDate(input.freezingSince) ??
      toDate(input.fallbackFreezingAt) ??
      (targetProd
        ? new Date(`${TimezoneUtil.shanghaiDateKey(targetProd)}T18:00:00+08:00`)
        : null);
    if (!effectiveFreeze) {
      return {
        expectedShippingDate: todayKey,
        shippingReadiness: 'READY_TODAY',
        shippingBlockReason: null,
        isShippingOverdue: false,
        shippingOverdueDays: 0,
        needsPackingConfirm: false,
        unlockAt: null,
      };
    }
    const unlockAt = resolveFreezingUnlockAt(effectiveFreeze);
    const unlockDateKey = TimezoneUtil.shanghaiDateKey(unlockAt);
    if (now.getTime() >= unlockAt.getTime()) {
      const overdueDays = Math.max(0, diffCalendarDays(unlockDateKey, todayKey));
      return {
        expectedShippingDate: unlockDateKey,
        shippingReadiness: 'READY_TODAY',
        shippingBlockReason: null,
        isShippingOverdue: overdueDays > 0,
        shippingOverdueDays: overdueDays,
        needsPackingConfirm: false,
        unlockAt: unlockAt.toISOString(),
      };
    }
    return {
      expectedShippingDate: unlockDateKey,
      shippingReadiness: 'UPCOMING',
      shippingBlockReason:
        unlockDateKey === todayKey
          ? '冷冻中 · 今早6点可发'
          : '冷冻中 · 明早6点可发',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: unlockAt.toISOString(),
    };
  }

  return {
    expectedShippingDate: targetProd
      ? TimezoneUtil.shanghaiDateKey(
          TimezoneUtil.addDays(TimezoneUtil.toShanghaiDateOnly(targetProd), 1),
        )
      : null,
    shippingReadiness: 'UPCOMING',
    shippingBlockReason: targetProd ? '制作中，完工急冻后可发' : '待排期',
    isShippingOverdue: false,
    shippingOverdueDays: 0,
    needsPackingConfirm: false,
    unlockAt: null,
  };
}

export function evaluateSupplementShippingReadiness(
  input: SupplementShippingReadinessInput,
  now: Date = new Date(),
): ShippingReadinessResult {
  const status = String(input.status || '').toUpperCase();
  if (['PENDING_PAYMENT', 'SHIPPED', 'COMPLETED', 'CANCELLED'].includes(status)) {
    return notApplicable();
  }

  const todayKey = TimezoneUtil.shanghaiDateKey(now);
  const packingDate = toDate(input.packingDate);
  const paidAt = toDate(input.paidAt);
  const cutoff = (input.cutoffTime || '17:00').trim() || '17:00';

  let expectedShippingDate: string | null = null;
  let isFallbackSchedule = false;
  if (packingDate) {
    expectedShippingDate = TimezoneUtil.shanghaiDateKey(packingDate);
  } else if (paidAt) {
    const paidDay = TimezoneUtil.toShanghaiDateOnly(paidAt);
    const before = TimezoneUtil.isBeforeCutoff(paidAt, cutoff);
    expectedShippingDate = TimezoneUtil.shanghaiDateKey(
      before ? paidDay : TimezoneUtil.addDays(paidDay, 1),
    );
    isFallbackSchedule = true;
  }

  if (status === 'AFTERSALE' || input.hasOpenAftersale) {
    return {
      expectedShippingDate,
      shippingReadiness: 'BLOCKED',
      shippingBlockReason: '售后中',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: null,
    };
  }
  if (input.isRefundProcessing) {
    return {
      expectedShippingDate,
      shippingReadiness: 'BLOCKED',
      shippingBlockReason: '退款处理中',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: null,
    };
  }
  if (input.refundState === 'FULL') {
    return {
      expectedShippingDate,
      shippingReadiness: 'BLOCKED',
      shippingBlockReason: '已全额退款',
      isShippingOverdue: false,
      shippingOverdueDays: 0,
      needsPackingConfirm: false,
      unlockAt: null,
    };
  }

  // 注：refundState === 'PARTIAL' 不排除、不拦截

  const totalItems = Number(input.totalItemCount ?? 0);
  const unpackedItems = Number(input.unpackedItemCount ?? 0);
  const allItemsPacked =
    status === 'PACKED' || (totalItems > 0 && unpackedItems === 0);

  if (expectedShippingDate && expectedShippingDate <= todayKey) {
    const overdueDays = Math.max(0, diffCalendarDays(expectedShippingDate, todayKey));
    return {
      expectedShippingDate,
      shippingReadiness: 'READY_TODAY',
      shippingBlockReason: !allItemsPacked
        ? '今日应发 · 待确认已分装'
        : isFallbackSchedule
          ? '待补排期'
          : null,
      isShippingOverdue: overdueDays > 0,
      shippingOverdueDays: overdueDays,
      needsPackingConfirm: !allItemsPacked,
      unlockAt: null,
    };
  }

  return {
    expectedShippingDate,
    shippingReadiness: 'UPCOMING',
    shippingBlockReason: expectedShippingDate
      ? isFallbackSchedule
        ? '待补排期'
        : null
      : '待排期',
    isShippingOverdue: false,
    shippingOverdueDays: 0,
    needsPackingConfirm: !allItemsPacked,
    unlockAt: null,
  };
}
