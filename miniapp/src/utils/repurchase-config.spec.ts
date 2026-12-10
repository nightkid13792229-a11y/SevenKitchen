import { describe, expect, it } from 'vitest'
import {
  buildBuyAgainQueryPairs,
  parsePackagePlanQuery,
  resolveRecallBuyAgainState,
  resolveRepurchasePackagePlan,
  serializePackagePlanQuery,
} from './repurchase-config'

describe('repurchase-config', () => {
  it('serializes and parses multi-spec package plans cleanly', () => {
    const serialized = serializePackagePlanQuery([
      { packageSpecG: 120, packageCount: 10 },
      { packageSpecG: 180, packageCount: 6 },
    ])
    expect(serialized).toBe('120x10,180x6')
    expect(parsePackagePlanQuery(serialized)).toEqual([
      { packageSpecG: 120, packageCount: 10 },
      { packageSpecG: 180, packageCount: 6 },
    ])
  })

  it('builds complete repurchase query params without passing perMealG override', () => {
    const pairs = buildBuyAgainQueryPairs({
      recipeId: 'r-1',
      dogId: 'dog-1',
      sourceOrderId: 'ord-1',
      packageCount: 20,
      packageSpecG: 110,
      packagePlan: [{ packageSpecG: 110, packageCount: 20 }],
      dailyIntakeG: 220,
      previousLifeStage: 'HIGH_ACTIVITY_ADULT',
    })
    const query = pairs.join('&')
    expect(query).toContain('recipeId=r-1')
    expect(query).toContain('autoConfig=true')
    expect(query).toContain('dogId=dog-1')
    expect(query).toContain('sourceOrderId=ord-1')
    expect(query).toContain('packagePlan=110x20')
    expect(query).toContain('packageCount=20')
    expect(query).toContain('packageSpecG=110')
    expect(query).toContain('previousDailyIntakeG=220')
    expect(query).toContain('previousLifeStage=HIGH_ACTIVITY_ADULT')
    expect(query).not.toContain('perMealG=')
  })

  it('keeps standard 7/15/30 cycle and recalculates per-bag weight from latest dog intake', () => {
    const resolved = resolveRepurchasePackagePlan({
      latestDailyIntakeG: 360,
      mealsPerDay: 2,
      dogName: '豆豆',
      previousPackagePlan: [{ packageSpecG: 150, packageCount: 30 }],
      previousDailyIntakeG: 300,
    })
    expect(resolved).toEqual({
      mode: 'standard_cycle',
      cycleDays: 15,
      notice: '已保留上次 15 天周期，并按豆豆最新档案重算每袋 180g',
    })
  })

  it('restores custom non-standard days (e.g. 10 days = 20 bags) into custom_plan without losing rows', () => {
    const resolved = resolveRepurchasePackagePlan({
      latestDailyIntakeG: 240,
      mealsPerDay: 2,
      dogName: '奶糖',
      previousPackagePlan: [{ packageSpecG: 100, packageCount: 20 }],
      previousDailyIntakeG: 200,
    })
    expect(resolved).toEqual({
      mode: 'custom_plan',
      packagePlan: [{ packageSpecG: 100, packageCount: 20 }],
      notice: '已恢复上次自定义分装方案；上方展示按奶糖最新档案计算的建议饭量',
    })
  })

  it('restores multi-spec custom plans and custom bag weights verbatim into custom_plan', () => {
    const multiSpec = resolveRepurchasePackagePlan({
      latestDailyIntakeG: 300,
      mealsPerDay: 2,
      dogName: '七七',
      previousPackagePlan: [
        { packageSpecG: 120, packageCount: 10 },
        { packageSpecG: 180, packageCount: 6 },
      ],
      previousDailyIntakeG: 300,
    })
    expect(multiSpec.mode).toBe('custom_plan')
    if (multiSpec.mode === 'custom_plan') {
      expect(multiSpec.packagePlan).toEqual([
        { packageSpecG: 120, packageCount: 10 },
        { packageSpecG: 180, packageCount: 6 },
      ])
    }

    // 14 袋虽是 7 天，但上次手动改过每袋 200g（与当时 120g/餐差距大），仍作为自定义方案保留
    const customWeight = resolveRepurchasePackagePlan({
      latestDailyIntakeG: 260,
      mealsPerDay: 2,
      dogName: '七七',
      previousPackagePlan: [{ packageSpecG: 200, packageCount: 14 }],
      previousDailyIntakeG: 240,
    })
    expect(customWeight.mode).toBe('custom_plan')
    if (customWeight.mode === 'custom_plan') {
      expect(customWeight.packagePlan).toEqual([{ packageSpecG: 200, packageCount: 14 }])
    }
  })

  it('resolves recall state for buy-again 「撤回上次」 back to actual previous order intake and bag plan (P1-2)', () => {
    expect(
      resolveRecallBuyAgainState({
        mealsPerDay: 2,
        previousPackagePlan: [{ packageSpecG: 320, packageCount: 30 }],
        previousDailyIntakeG: 640,
      }),
    ).toEqual({
      mode: 'standard_cycle',
      cycleDays: 15,
      packagePlan: [{ packageSpecG: 320, packageCount: 30 }],
      dailyIntakeG: 640,
    })

    expect(
      resolveRecallBuyAgainState({
        mealsPerDay: 2,
        previousPackagePlan: [
          { packageSpecG: 120, packageCount: 10 },
          { packageSpecG: 180, packageCount: 6 },
        ],
        previousDailyIntakeG: 300,
      }),
    ).toEqual({
      mode: 'custom_plan',
      cycleDays: null,
      packagePlan: [
        { packageSpecG: 120, packageCount: 10 },
        { packageSpecG: 180, packageCount: 6 },
      ],
      dailyIntakeG: 300,
    })

    expect(
      resolveRecallBuyAgainState({
        mealsPerDay: 2,
        previousDailyIntakeG: 500,
      }),
    ).toEqual({
      mode: 'daily_only',
      dailyIntakeG: 500,
    })

    expect(resolveRecallBuyAgainState({ mealsPerDay: 2 })).toBeNull()
  })
})
