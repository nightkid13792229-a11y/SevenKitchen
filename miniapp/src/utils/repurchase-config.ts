import {
  MIN_PACKAGE_SPEC_G,
  ORDER_CYCLE_OPTIONS,
  type PackagePlanItem,
} from './order-package-plan'

export interface BuyAgainQueryInput {
  recipeId: string
  dogId?: string | null
  sourceOrderId?: string | null
  packageCount?: number | null
  packageSpecG?: number | null
  packagePlan?: Array<{ packageSpecG?: number | null; packageCount?: number | null }> | null
  dailyIntakeG?: number | null
  previousLifeStage?: string | null
}

export interface ResolveRepurchasePlanInput {
  latestDailyIntakeG: number
  mealsPerDay: number
  dogName?: string | null
  previousPackagePlan?: PackagePlanItem[] | null
  previousPackageCount?: number | null
  previousPackageSpecG?: number | null
  previousDailyIntakeG?: number | null
}

export type RepurchasePlanResolution =
  | {
      mode: 'none'
    }
  | {
      mode: 'standard_cycle'
      cycleDays: number
      notice: string
    }
  | {
      mode: 'custom_plan'
      packagePlan: PackagePlanItem[]
      notice: string
    }

const STANDARD_SPEC_TOLERANCE_G = 5

export function normalizeRepurchasePackagePlan(
  plan: Array<{ packageSpecG?: number | null; packageCount?: number | null }> | null | undefined,
): PackagePlanItem[] {
  if (!Array.isArray(plan)) return []
  return plan
    .map((row) => ({
      packageSpecG: Math.round(Number(row?.packageSpecG || 0)),
      packageCount: Math.round(Number(row?.packageCount || 0)),
    }))
    .filter((row) => row.packageSpecG > 0 && row.packageCount > 0)
}

export function serializePackagePlanQuery(
  plan: Array<{ packageSpecG?: number | null; packageCount?: number | null }> | null | undefined,
): string {
  const normalized = normalizeRepurchasePackagePlan(plan)
  if (normalized.length === 0) return ''
  return normalized.map((row) => `${row.packageSpecG}x${row.packageCount}`).join(',')
}

export function parsePackagePlanQuery(raw: string | null | undefined): PackagePlanItem[] {
  const text = String(raw || '').trim()
  if (!text) return []

  const decoded = (() => {
    try {
      return decodeURIComponent(text)
    } catch {
      return text
    }
  })()

  return decoded
    .split(',')
    .map((segment) => {
      const [specPart, countPart] = segment.trim().split('x')
      return {
        packageSpecG: Math.round(Number(specPart || 0)),
        packageCount: Math.round(Number(countPart || 0)),
      }
    })
    .filter((row) => row.packageSpecG > 0 && row.packageCount > 0)
}

export function buildBuyAgainQueryPairs(input: BuyAgainQueryInput): string[] {
  const queryPairs = [
    `recipeId=${encodeURIComponent(input.recipeId)}`,
    'autoConfig=true',
  ]

  const dogId = String(input.dogId || '').trim()
  if (dogId) {
    queryPairs.push(`dogId=${encodeURIComponent(dogId)}`)
  }

  const sourceOrderId = String(input.sourceOrderId || '').trim()
  if (sourceOrderId) {
    queryPairs.push(`sourceOrderId=${encodeURIComponent(sourceOrderId)}`)
  }

  const normalizedPlan = normalizeRepurchasePackagePlan(input.packagePlan)
  const serializedPlan = serializePackagePlanQuery(normalizedPlan)
  if (serializedPlan) {
    queryPairs.push(`packagePlan=${encodeURIComponent(serializedPlan)}`)
  }

  const totalCountFromPlan = normalizedPlan.reduce((sum, row) => sum + row.packageCount, 0)
  const packageCount =
    Number.isFinite(Number(input.packageCount)) && Number(input.packageCount) > 0
      ? Math.round(Number(input.packageCount))
      : totalCountFromPlan
  if (packageCount > 0) {
    queryPairs.push(`packageCount=${packageCount}`)
  }

  const primarySpecFromPlan = normalizedPlan[0]?.packageSpecG || 0
  const packageSpecG =
    Number.isFinite(Number(input.packageSpecG)) && Number(input.packageSpecG) > 0
      ? Math.round(Number(input.packageSpecG))
      : primarySpecFromPlan
  if (packageSpecG > 0) {
    queryPairs.push(`packageSpecG=${packageSpecG}`)
  }

  const dailyIntakeG = Number(input.dailyIntakeG)
  if (Number.isFinite(dailyIntakeG) && dailyIntakeG > 0) {
    queryPairs.push(`previousDailyIntakeG=${Math.round(dailyIntakeG)}`)
  }

  const previousLifeStage = String(input.previousLifeStage || '').trim()
  if (previousLifeStage) {
    queryPairs.push(`previousLifeStage=${encodeURIComponent(previousLifeStage)}`)
  }

  return queryPairs
}

export function resolveRepurchasePackagePlan(
  input: ResolveRepurchasePlanInput,
): RepurchasePlanResolution {
  const fromPlan = normalizeRepurchasePackagePlan(input.previousPackagePlan)
  const fallbackCount = Math.round(Number(input.previousPackageCount || 0))
  const fallbackSpec = Math.round(Number(input.previousPackageSpecG || 0))
  const rows: PackagePlanItem[] =
    fromPlan.length > 0
      ? fromPlan
      : fallbackCount > 0 && fallbackSpec > 0
        ? [{ packageSpecG: fallbackSpec, packageCount: fallbackCount }]
        : []

  if (rows.length === 0) {
    return { mode: 'none' }
  }

  const safeMealsPerDay = Math.max(1, Math.round(Number(input.mealsPerDay) || 2))
  const dogLabel = String(input.dogName || '').trim() || '狗狗'

  if (rows.length === 1) {
    const row = rows[0]
    const exactDays = row.packageCount / safeMealsPerDay
    const isStandardCycleDay =
      Number.isInteger(exactDays) &&
      (ORDER_CYCLE_OPTIONS as readonly number[]).includes(exactDays)

    const prevDaily = Number(input.previousDailyIntakeG)
    const specMatchesPrevStandard =
      Number.isFinite(prevDaily) && prevDaily > 0
        ? Math.abs(
            row.packageSpecG -
              Math.max(MIN_PACKAGE_SPEC_G, Math.round(prevDaily / safeMealsPerDay)),
          ) <= STANDARD_SPEC_TOLERANCE_G
        : true

    if (isStandardCycleDay && specMatchesPrevStandard) {
      const latestSpecG =
        input.latestDailyIntakeG > 0
          ? Math.max(
              MIN_PACKAGE_SPEC_G,
              Math.round(input.latestDailyIntakeG / safeMealsPerDay),
            )
          : row.packageSpecG
      const notice =
        Math.abs(latestSpecG - row.packageSpecG) >= STANDARD_SPEC_TOLERANCE_G
          ? `已保留上次 ${exactDays} 天周期，并按${dogLabel}最新档案重算每袋 ${latestSpecG}g`
          : ''

      return {
        mode: 'standard_cycle',
        cycleDays: exactDays,
        notice,
      }
    }
  }

  return {
    mode: 'custom_plan',
    packagePlan: rows,
    notice: `已恢复上次自定义分装方案；上方展示按${dogLabel}最新档案计算的建议饭量`,
  }
}

export type RecallBuyAgainResolution =
  | {
      mode: 'standard_cycle'
      cycleDays: number
      packagePlan: PackagePlanItem[]
      dailyIntakeG: number
    }
  | {
      mode: 'custom_plan'
      cycleDays: null
      packagePlan: PackagePlanItem[]
      dailyIntakeG: number
    }
  | {
      mode: 'daily_only'
      dailyIntakeG: number
    }

/**
 * 复购点击「撤回上次」时还原上一单的实际克重与分袋方案。
 */
export function resolveRecallBuyAgainState(input: {
  mealsPerDay?: number | null
  previousPackagePlan?: PackagePlanItem[] | null
  previousPackageCount?: number | null
  previousPackageSpecG?: number | null
  previousDailyIntakeG?: number | null
}): RecallBuyAgainResolution | null {
  const fromPlan = normalizeRepurchasePackagePlan(input.previousPackagePlan)
  const fallbackCount = Math.round(Number(input.previousPackageCount || 0))
  const fallbackSpec = Math.round(Number(input.previousPackageSpecG || 0))
  const rows: PackagePlanItem[] =
    fromPlan.length > 0
      ? fromPlan
      : fallbackCount > 0 && fallbackSpec > 0
        ? [{ packageSpecG: fallbackSpec, packageCount: fallbackCount }]
        : []

  const safeMealsPerDay = Math.max(1, Math.round(Number(input.mealsPerDay) || 2))
  const rawPrevDaily = Number(input.previousDailyIntakeG)
  const hasExplicitDaily = Number.isFinite(rawPrevDaily) && rawPrevDaily > 0
  const fallbackDaily =
    rows.length === 1 ? rows[0].packageSpecG * safeMealsPerDay : 0
  const dailyIntakeG = hasExplicitDaily ? Math.round(rawPrevDaily) : fallbackDaily

  if (rows.length === 0 && dailyIntakeG <= 0) {
    return null
  }

  if (rows.length === 0) {
    return {
      mode: 'daily_only',
      dailyIntakeG,
    }
  }

  if (rows.length === 1) {
    const row = rows[0]
    const exactDays = row.packageCount / safeMealsPerDay
    const isStandardCycleDay =
      Number.isInteger(exactDays) &&
      (ORDER_CYCLE_OPTIONS as readonly number[]).includes(exactDays)
    const specMatchesDaily =
      dailyIntakeG > 0
        ? Math.abs(
            row.packageSpecG -
              Math.max(MIN_PACKAGE_SPEC_G, Math.round(dailyIntakeG / safeMealsPerDay)),
          ) <= STANDARD_SPEC_TOLERANCE_G
        : true

    if (isStandardCycleDay && specMatchesDaily) {
      return {
        mode: 'standard_cycle',
        cycleDays: exactDays,
        packagePlan: rows,
        dailyIntakeG: dailyIntakeG || row.packageSpecG * safeMealsPerDay,
      }
    }
  }

  return {
    mode: 'custom_plan',
    cycleDays: null,
    packagePlan: rows,
    dailyIntakeG,
  }
}
