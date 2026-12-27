import { describe, expect, it } from 'vitest'
import {
  TREAT_PRESET_CATEGORIES,
  calculateTreatPortionGrams,
} from './feeding-treat-presets'

describe('feeding-treat-presets（V3.0 阶段二 · 5 类常见零食快捷换算）', () => {
  it('提供 5 类临床常见零食预设 + 自定义包装共 6 项', () => {
    expect(TREAT_PRESET_CATEGORIES.map((item) => item.key)).toEqual([
      'freeze_dried',
      'jerky',
      'dental_chew',
      'cheese',
      'low_cal_veg',
      'custom',
    ])
  })

  it('按零食热量预算准确折算克数上限（不喂时归零）', () => {
    const zero = calculateTreatPortionGrams({
      treatKcal: 0,
      category: 'freeze_dried',
    })
    expect(zero.gramsCap).toBe(0)
    expect(zero.singlePieceAlert).toBe('')

    // 41 kcal 纯肉冻干（410 kcal/100g）= 10g
    const freeze = calculateTreatPortionGrams({
      treatKcal: 41,
      category: 'freeze_dried',
    })
    expect(freeze.gramsCap).toBe(10)
    expect(freeze.singlePieceAlert).toBe('')

    // 25 kcal 熟西蓝花/黄瓜（25 kcal/100g）= 100g（低卡大体积饱腹）
    const veg = calculateTreatPortionGrams({
      treatKcal: 25,
      category: 'low_cal_veg',
    })
    expect(veg.gramsCap).toBe(100)
  })

  it('选磨牙棒且超过单日额度时给出单行轻提示，支持自定义包装热量密度的实时换算', () => {
    const chewSmallBudget = calculateTreatPortionGrams({
      treatKcal: 28,
      category: 'dental_chew',
    })
    expect(chewSmallBudget.gramsCap).toBe(9)
    expect(chewSmallBudget.singlePieceAlert).toContain('已超今日零食额度')

    const custom = calculateTreatPortionGrams({
      treatKcal: 50,
      category: 'custom',
      customKcalPer100g: 250,
    })
    expect(custom.kcalPer100g).toBe(250)
    expect(custom.gramsCap).toBe(20)
  })

  it('边界输入防护：极小正小数、0、负数与超大自定义热量均不会产生 0 密度或 NaN', () => {
    const tiny = calculateTreatPortionGrams({
      treatKcal: 20,
      category: 'custom',
      customKcalPer100g: 0.2,
    })
    expect(tiny.kcalPer100g).toBe(1)
    expect(tiny.gramsCap).toBeGreaterThan(0)

    const zero = calculateTreatPortionGrams({
      treatKcal: 38,
      category: 'custom',
      customKcalPer100g: 0,
    })
    expect(zero.kcalPer100g).toBe(380)
    expect(zero.gramsCap).toBe(10)

    const neg = calculateTreatPortionGrams({
      treatKcal: 38,
      category: 'custom',
      customKcalPer100g: -120,
    })
    expect(neg.kcalPer100g).toBe(380)

    const huge = calculateTreatPortionGrams({
      treatKcal: 90,
      category: 'custom',
      customKcalPer100g: 3800,
    })
    expect(huge.kcalPer100g).toBe(900)
    expect(huge.gramsCap).toBe(10)
  })
})
