import { describe, expect, it } from 'vitest'
import { calculateGuestWeightAssessment } from './guest-weight-assessment'

describe('guest-weight-assessment（V3.0 阶段三 · 免登录 30 秒测体态算饭量）', () => {
  it('成犬理想体态按日常维持热量与平台一致的 3% 零食预留折算狗粮、鲜食与零食上限', () => {
    const res = calculateGuestWeightAssessment({
      weightKg: 10,
      lifeStage: 'ADULT',
      ribFeel: 'easy',
      treatCategory: 'freeze_dried',
    })
    expect(res.bcsScore).toBe(5)
    expect(res.conditionTag).toBe('理想匀称体态')
    expect(res.isPuppyZeroTreat).toBe(false)
    expect(res.treatKcal).toBe(Math.round(res.dailyKcal * 0.03))
    expect(res.dailyKcal).toBeGreaterThan(450)
    expect(res.kibbleDailyG).toBeGreaterThan(100)
    expect(res.freshDailyG).toBeGreaterThan(res.kibbleDailyG)
    expect(res.treatPortion.gramsCap).toBeGreaterThan(0)
  })

  it('生长期超重幼犬强制采用幼犬温和控体态：正餐足量生长、零食归零，并附月龄精度说明', () => {
    const idealPuppy = calculateGuestWeightAssessment({
      weightKg: 8,
      lifeStage: 'PUPPY',
      ribFeel: 'easy',
    })
    const chubbyPuppy = calculateGuestWeightAssessment({
      weightKg: 8,
      lifeStage: 'PUPPY',
      ribFeel: 'hard',
    })
    expect(chubbyPuppy.bcsScore).toBe(7)
    expect(chubbyPuppy.isPuppyZeroTreat).toBe(true)
    expect(chubbyPuppy.treatKcal).toBe(0)
    expect(chubbyPuppy.treatPortion.gramsCap).toBe(0)
    expect(chubbyPuppy.dailyKcal).toBe(idealPuppy.dailyKcal)
    expect(chubbyPuppy.conditionTag).toContain('停零食')
    expect(chubbyPuppy.portionScopeNote).toContain('具体月龄与品种')
  })

  it('成犬偏胖理想体重对齐后端 FEDIAF 1/1.25 标准，偏瘦温和加餐，极端输入自动夹紧安全范围', () => {
    const adultOver = calculateGuestWeightAssessment({
      weightKg: 15,
      lifeStage: 'ADULT',
      ribFeel: 'hard',
    })
    const adultIdeal = calculateGuestWeightAssessment({
      weightKg: 15,
      lifeStage: 'ADULT',
      ribFeel: 'easy',
    })
    expect(adultOver.bcsScore).toBe(7)
    expect(adultOver.idealWeightKg).toBeCloseTo(12.0, 1)
    expect(adultOver.dailyKcal).toBeLessThan(adultIdeal.dailyKcal)
    expect(adultOver.portionScopeNote).toContain('控重期参考克数')

    const adultThin = calculateGuestWeightAssessment({
      weightKg: 15,
      lifeStage: 'ADULT',
      ribFeel: 'visible',
    })
    expect(adultThin.bcsScore).toBe(3)
    expect(adultThin.dailyKcal).toBeGreaterThan(adultIdeal.dailyKcal)

    const fallback = calculateGuestWeightAssessment({
      weightKg: -5,
      lifeStage: 'SENIOR',
      ribFeel: 'easy',
    })
    expect(fallback.weightKg).toBe(8.5)
    expect(fallback.dailyKcal).toBeGreaterThan(0)
  })
})
