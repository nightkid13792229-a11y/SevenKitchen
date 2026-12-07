export interface PackagePlanItem {
  packageSpecG: number
  packageCount: number
}

export interface BuildDefaultPackagePlanInput {
  dailyIntakeG: number | null | undefined
  mealsPerDay: number | null | undefined
  days: number | null | undefined
}

export interface PackagePlanRowInput {
  packageSpecG?: number | null | undefined
  packageCount?: number | null | undefined
}

export interface PackagePlanTotal {
  totalGrams: number
  totalPackages: number
}

export const DEFAULT_ORDER_CYCLE_DAYS = 7
export const ORDER_CYCLE_OPTIONS = [7, 15, 30] as const
export const MIN_ORDER_WEIGHT_G = 1000
export const MIN_PACKAGE_SPEC_G = 30

export function buildDefaultPackagePlan(
  input: BuildDefaultPackagePlanInput,
): PackagePlanItem[] {
  const mealsPerDay = normalizePositiveInteger(input.mealsPerDay, 1)
  const days = normalizePositiveInteger(input.days, DEFAULT_ORDER_CYCLE_DAYS)
  const dailyIntakeG = normalizePositiveNumber(input.dailyIntakeG, 0)
  const packageSpecG = Math.max(MIN_PACKAGE_SPEC_G, Math.round(dailyIntakeG / mealsPerDay))

  return [
    {
      packageSpecG,
      packageCount: mealsPerDay * days,
    },
  ]
}

export function getPackagePlanTotal(
  plan: Array<PackagePlanRowInput>,
): PackagePlanTotal {
  return plan.reduce(
    (total, row) => ({
      ...addPackageRowTotals(total, row),
    }),
    { totalGrams: 0, totalPackages: 0 },
  )
}

export function isMinimumOrderMet(totalGrams: number): boolean {
  return Number.isFinite(totalGrams) && totalGrams >= MIN_ORDER_WEIGHT_G
}

export interface MinimumCycleRecommendation {
  days: number
  autoAdjusted: boolean
  totalGrams: number
  meetsMinimum: boolean
}

/**
 * 找到满足 1000g 最小制作重量的最短周期（在 7 / 15 / 30 天内）。
 * 若 30 天仍不足 1000g（超小型犬），返回 null 交由自定义分装兜底。
 */
export function findShortestMinimumCycleDays(input: {
  dailyIntakeG: number | null | undefined
  mealsPerDay: number | null | undefined
}): number | null {
  const dailyIntakeG = normalizePositiveNumber(input.dailyIntakeG, 0)
  if (dailyIntakeG <= 0) return null

  for (const days of ORDER_CYCLE_OPTIONS) {
    const plan = buildDefaultPackagePlan({
      dailyIntakeG,
      mealsPerDay: input.mealsPerDay,
      days,
    })
    const { totalGrams } = getPackagePlanTotal(plan)
    if (isMinimumOrderMet(totalGrams)) {
      return days
    }
  }

  return null
}

/**
 * 进入订购页时自动选定满足 1000g 最小制作重量的最短天数，避免小型犬一进来就被 7 天卡死。
 */
export function pickRecommendedCycleDays(input: {
  dailyIntakeG: number | null | undefined
  mealsPerDay: number | null | undefined
  preferredDays?: number | null
}): MinimumCycleRecommendation {
  const preferredDays = normalizePositiveInteger(
    input.preferredDays,
    DEFAULT_ORDER_CYCLE_DAYS,
  )
  const preferredPlan = buildDefaultPackagePlan({
    dailyIntakeG: input.dailyIntakeG,
    mealsPerDay: input.mealsPerDay,
    days: preferredDays,
  })
  const preferredTotal = getPackagePlanTotal(preferredPlan).totalGrams

  if (isMinimumOrderMet(preferredTotal)) {
    return {
      days: preferredDays,
      autoAdjusted: false,
      totalGrams: preferredTotal,
      meetsMinimum: true,
    }
  }

  const shortestDays = findShortestMinimumCycleDays({
    dailyIntakeG: input.dailyIntakeG,
    mealsPerDay: input.mealsPerDay,
  })
  if (shortestDays !== null) {
    const shortestPlan = buildDefaultPackagePlan({
      dailyIntakeG: input.dailyIntakeG,
      mealsPerDay: input.mealsPerDay,
      days: shortestDays,
    })
    return {
      days: shortestDays,
      autoAdjusted: shortestDays !== preferredDays,
      totalGrams: getPackagePlanTotal(shortestPlan).totalGrams,
      meetsMinimum: true,
    }
  }

  const maxDays = ORDER_CYCLE_OPTIONS[ORDER_CYCLE_OPTIONS.length - 1]
  const maxPlan = buildDefaultPackagePlan({
    dailyIntakeG: input.dailyIntakeG,
    mealsPerDay: input.mealsPerDay,
    days: maxDays,
  })
  return {
    days: maxDays,
    autoAdjusted: maxDays !== preferredDays,
    totalGrams: getPackagePlanTotal(maxPlan).totalGrams,
    meetsMinimum: false,
  }
}

export function estimateFeedDays(
  totalGrams: number,
  dailyIntakeG: number,
): string {
  if (
    !Number.isFinite(totalGrams)
    || totalGrams <= 0
    || !Number.isFinite(dailyIntakeG)
    || dailyIntakeG <= 0
  ) {
    return '-'
  }

  return (totalGrams / dailyIntakeG).toFixed(1)
}

function normalizePositiveInteger(
  value: number | null | undefined,
  fallback: number,
): number {
  const normalized = Math.floor(Number(value))
  return Number.isFinite(normalized) && normalized > 0 ? normalized : fallback
}

function normalizePositiveNumber(
  value: number | null | undefined,
  fallback: number,
): number {
  const normalized = Number(value)
  return Number.isFinite(normalized) && normalized > 0 ? normalized : fallback
}

function normalizePackageRowValue(value: number | null | undefined): number {
  const normalized = Math.floor(Number(value))
  return Number.isFinite(normalized) && normalized > 0 ? normalized : 0
}

function normalizePackageSpecG(value: number | null | undefined): number {
  return normalizePackageRowValue(value)
}

function addPackageRowTotals(
  total: PackagePlanTotal,
  row: PackagePlanRowInput | null | undefined,
): PackagePlanTotal {
  const packageSpecG = normalizePackageSpecG(row?.packageSpecG)
  const packageCount = normalizePackageRowValue(row?.packageCount)

  if (!packageSpecG || !packageCount) {
    return total
  }

  return {
    totalGrams: total.totalGrams + packageSpecG * packageCount,
    totalPackages: total.totalPackages + packageCount,
  }
}
