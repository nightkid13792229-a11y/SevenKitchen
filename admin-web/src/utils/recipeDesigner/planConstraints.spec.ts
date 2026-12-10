import { describe, expect, it } from 'vitest'
import {
  formatPlanConstraintBadge,
  formatPlanRange,
  planUnitHint,
  planUnitLabel,
} from '@/utils/recipeDesigner/planConstraints'

/**
 * 方案卡单位展示（2026-11-29）。
 *
 * 线上看到的是 `PERCENT_DM` 这种字段名，数值又不带单位；
 * 这里锁住三件事：枚举转中文、百分号补到数值上、不认识的枚举不吞掉。
 */
describe('planUnitLabel', () => {
  it('把评估引擎的单位枚举翻成中文口径', () => {
    expect(planUnitLabel('PERCENT_DM')).toBe('占干物质')
    expect(planUnitLabel('PER_KG_DM')).toBe('每千克干物质')
    expect(planUnitLabel('PER_1000_KCAL')).toBe('每 1000 千卡')
    expect(planUnitLabel('PER_MJ')).toBe('每兆焦')
    expect(planUnitLabel('G_PER_DAY')).toBe('每日')
    expect(planUnitLabel('OTHER')).toBe('其他')
  })

  it('大小写和空格不敏感', () => {
    expect(planUnitLabel(' percent_dm ')).toBe('占干物质')
  })

  it('不认识的枚举原样显示，空值显示占位符', () => {
    expect(planUnitLabel('KCAL_PER_KG')).toBe('KCAL_PER_KG')
    expect(planUnitLabel('')).toBe('—')
    expect(planUnitLabel(null)).toBe('—')
  })
})

describe('planUnitHint', () => {
  it('认识的口径有一句话解释，不认识的为空', () => {
    expect(planUnitHint('PERCENT_DM')).toContain('干物质')
    expect(planUnitHint('PER_KG_DM')).toContain('每千克干物质')
    expect(planUnitHint('PER_1000_KCAL')).toContain('每 1000 千卡')
    expect(planUnitHint('KCAL_PER_KG')).toBe('')
  })
})

describe('formatPlanRange', () => {
  it('占干物质补百分号', () => {
    expect(formatPlanRange(0.08, 0.15, 'PERCENT_DM')).toBe('0.08–0.15%')
    expect(formatPlanRange(0.4, null, 'PERCENT_DM')).toBe('≥0.4%')
    expect(formatPlanRange(null, 0.225, 'PERCENT_DM')).toBe('≤0.225%')
  })

  it('其它口径补营养素计量单位', () => {
    expect(formatPlanRange(100, 200, 'PER_KG_DM', 'mg')).toBe('100–200 mg')
    expect(formatPlanRange(0.5, 1.5, 'PER_1000_KCAL', 'mg')).toBe('0.5–1.5 mg')
    expect(formatPlanRange(5, null, 'G_PER_DAY', 'g')).toBe('≥5 g')
  })

  it('没有计量单位时只显示数值，不编单位', () => {
    expect(formatPlanRange(0.5, 1.5, 'PER_1000_KCAL')).toBe('0.5–1.5')
    expect(formatPlanRange(0.5, 1.5, 'PER_1000_KCAL', '  ')).toBe('0.5–1.5')
  })

  it('上下限都缺时显示占位符，不加单位', () => {
    expect(formatPlanRange(null, null, 'PERCENT_DM')).toBe('—')
  })
})

describe('formatPlanConstraintBadge', () => {
  it('干物质占比约束始终带分母 % 干物质，即使 nutrientUnit 为 g 也不会误显成 g', () => {
    expect(
      formatPlanConstraintBadge({ min: null, max: 15, unit: 'PERCENT_DM', nutrientUnit: 'g' }),
    ).toBe('≤ 15% 干物质')
    expect(
      formatPlanConstraintBadge({ min: null, max: 40, unit: 'PERCENT_DM', nutrientUnit: 'g' }),
    ).toBe('≤ 40% 干物质')
    expect(
      formatPlanConstraintBadge({ min: 21, max: 40, unit: 'PERCENT_DM', nutrientUnit: 'g' }),
    ).toBe('21–40% 干物质')
    expect(
      formatPlanConstraintBadge({ min: 20.8, max: null, unit: 'PERCENT_DM', nutrientUnit: 'mg' }),
    ).toBe('≥ 20.8 mg/100g 干物质')
  })

  it('每千克干物质（PER_KG_DM）显示 /kg 干物质且每 1000 千卡 / 每兆焦 / 每日口径保留完整分母', () => {
    expect(
      formatPlanConstraintBadge({ min: 100, max: 200, unit: 'PER_KG_DM', nutrientUnit: 'mg' }),
    ).toBe('100–200 mg/kg 干物质')
    expect(
      formatPlanConstraintBadge({ min: null, max: 28, unit: 'PER_KG_DM', nutrientUnit: 'mg' }),
    ).toBe('≤ 28 mg/kg 干物质')
    expect(
      formatPlanConstraintBadge({ min: null, max: 1.2, unit: 'PER_1000_KCAL', nutrientUnit: 'g' }),
    ).toBe('≤ 1.2 g/1000kcal')
    expect(
      formatPlanConstraintBadge({ min: 5, max: 10, unit: 'PER_MJ', nutrientUnit: 'mg' }),
    ).toBe('5–10 mg/MJ')
    expect(
      formatPlanConstraintBadge({ min: null, max: 2, unit: 'G_PER_DAY', nutrientUnit: 'g' }),
    ).toBe('≤ 2 g/天')
  })
})
