/**
 * 标准备餐周期（15天装 / 30天装）阶梯折扣规则（领域纯函数）。
 *
 * 硬规则：
 *   - 只有标准 15 天装 / 30 天装生效，读取后台配置的折扣率（0.50–1.00；默认 0.98 / 0.95）。
 *   - 7 天装与自定义分装（多行、改袋数、改每袋克重、未满起订量）一律不打折（1.0）。
 *   - 折扣作用于包邮总价（鲜食商品原价 + 冷链运费），折后总价 = 包邮原总价 × 折扣率。
 */

export const DEFAULT_CYCLE_15_DISCOUNT_RATE = 0.98;
export const DEFAULT_CYCLE_30_DISCOUNT_RATE = 0.95;
export const MIN_CYCLE_DISCOUNT_RATE = 0.5;
export const MAX_CYCLE_DISCOUNT_RATE = 1.0;

export const STANDARD_CYCLE_DAYS = [7, 15, 30] as const;

export function normalizeCycleDiscountRate(
  value: unknown,
  fallback: number,
): number {
  const parsed = Number(value);
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_CYCLE_DISCOUNT_RATE ||
    parsed > MAX_CYCLE_DISCOUNT_RATE
  ) {
    return fallback;
  }
  return Math.round(parsed * 10000) / 10000;
}

/**
 * 把折扣系数格式化为面向顾客的轻标签，例如：
 *   0.98 -> "98折"
 *   0.95 -> "95折"
 *   0.90 -> "9折"
 *   1.00 -> ""
 */
export function formatCycleDiscountTag(discountRate: number): string {
  const rate = normalizeCycleDiscountRate(discountRate, 1.0);
  if (rate >= 1.0) {
    return '';
  }
  const percent = Math.round(rate * 1000) / 10;
  if (percent % 10 === 0) {
    return `${percent / 10}折`;
  }
  return `${percent}折`;
}

export interface CycleDiscountConfigLike {
  cycle15DiscountRate?: number | null;
  cycle30DiscountRate?: number | null;
  minOrderWeightG?: number | null;
}

export function resolveConfiguredCycleDiscountRate(
  cycleDays: number | null | undefined,
  config?: CycleDiscountConfigLike | null,
): number {
  if (cycleDays === 15) {
    return normalizeCycleDiscountRate(
      config?.cycle15DiscountRate,
      DEFAULT_CYCLE_15_DISCOUNT_RATE,
    );
  }
  if (cycleDays === 30) {
    return normalizeCycleDiscountRate(
      config?.cycle30DiscountRate,
      DEFAULT_CYCLE_30_DISCOUNT_RATE,
    );
  }
  return 1.0;
}

export interface OrderCycleDiscountCheckInput {
  cycleDays?: number | null;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }> | null;
  expectedMealsPerDay?: number | null;
  expectedDailyIntakeG?: number | null;
  minOrderWeightG?: number | null;
  globalConfig?: CycleDiscountConfigLike | null;
}

export interface OrderCycleDiscountResolution {
  discountRate: number;
  discountTag: string;
  eligible: boolean;
}

/**
 * 服务端裁决订单项是否符合 15天 / 30天标准备餐折扣条件，防止前端伪造 cycleDays 套现折扣。
 */
export function resolveOrderCycleDiscount(
  input: OrderCycleDiscountCheckInput,
): OrderCycleDiscountResolution {
  const configuredRate = resolveConfiguredCycleDiscountRate(
    input.cycleDays,
    input.globalConfig,
  );
  if (configuredRate >= 1.0) {
    return {
      discountRate: 1.0,
      discountTag: '',
      eligible: false,
    };
  }

  const cycleDays = input.cycleDays!;
  const minWeight = Number(input.minOrderWeightG ?? input.globalConfig?.minOrderWeightG ?? 1000);
  if (!Number.isFinite(input.quantityG) || input.quantityG < minWeight) {
    return { discountRate: 1.0, discountTag: '', eligible: false };
  }

  // 多规格自定义分装不可享受标准周期折扣
  if (input.packagePlan && input.packagePlan.length > 1) {
    return { discountRate: 1.0, discountTag: '', eligible: false };
  }

  if (input.quantityG !== input.packageSpecG * input.packageCount) {
    return { discountRate: 1.0, discountTag: '', eligible: false };
  }

  const mealsPerDay = Number(input.expectedMealsPerDay);
  if (Number.isFinite(mealsPerDay) && mealsPerDay > 0) {
    const normalizedMeals = Math.max(1, Math.floor(mealsPerDay));
    if (input.packageCount !== normalizedMeals * cycleDays) {
      return { discountRate: 1.0, discountTag: '', eligible: false };
    }

    const dailyIntakeG = Number(input.expectedDailyIntakeG);
    if (!Number.isFinite(dailyIntakeG) || dailyIntakeG <= 0) {
      return { discountRate: 1.0, discountTag: '', eligible: false };
    }
    const expectedSpecG = Math.max(30, Math.round(dailyIntakeG / normalizedMeals));
    // 允许至多 2g 的取整偏差（例如 perMealIntakeG 先取整再乘餐次），杜绝小克重伪造 30 天大单折扣
    if (Math.abs(input.packageSpecG - expectedSpecG) > 2) {
      return { discountRate: 1.0, discountTag: '', eligible: false };
    }
  } else {
    return { discountRate: 1.0, discountTag: '', eligible: false };
  }

  return {
    discountRate: configuredRate,
    discountTag: formatCycleDiscountTag(configuredRate),
    eligible: true,
  };
}
