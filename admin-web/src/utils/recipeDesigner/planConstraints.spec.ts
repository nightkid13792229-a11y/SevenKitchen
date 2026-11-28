import { describe, expect, it } from 'vitest'
import {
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
