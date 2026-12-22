import { describe, expect, it } from 'vitest'
import { buildAssessmentBar } from '@/utils/recipeDesigner/assessmentBar'
import assessmentSource from './AssessmentPanel.vue?raw'
import dialogSource from './VitaminEAntioxidantDialog.vue?raw'

describe('维生素 E 动态抗氧化提醒（轨道几何 + 界面契约）', () => {
  it('未满足抗氧化建议值时：绘制橙色建议刻度与缺口斜纹段，并在 tooltip 列出建议值', () => {
    const geom = buildAssessmentBar({
      minValue: 10.4,
      maxValue: null,
      currentValue: 15.0,
      unit: 'IU',
      expressionBasis: 'PER_1000_KCAL_ME',
      basisLabel: '1000千卡',
      advisoryMinValue: 25.4,
      showAdvisoryMarker: true
    })

    expect(geom.hasBar).toBe(true)
    expect(geom.minLinePct).toBeCloseTo(100 / 3, 2)
    expect(geom.barPos).toBeCloseTo((15 / 10.4) * (100 / 3), 2)
    expect(geom.advisoryLinePct).toBeCloseTo((25.4 / 10.4) * (100 / 3), 2)
    expect(geom.advisoryGapStartPct).toBeCloseTo(geom.barPos, 2)
    expect(geom.advisoryGapWidthPct).toBeCloseTo(
      ((25.4 - 15) / 10.4) * (100 / 3),
      2
    )
    expect(geom.advisorySaturated).toBe(false)
    expect(geom.tooltipText).toContain('抗氧化建议：≥ 25.40 IU/1000千卡')
    // 原有合规文案仍按标准下限计算
    expect(geom.deviationTone).toBe('success')
  })

  it('回归修复 3：同时低于标准下限和抗氧化建议值时，琥珀缺口从标准下限起画，不覆盖红色缺口', () => {
    const geom = buildAssessmentBar({
      minValue: 10.4,
      maxValue: null,
      currentValue: 6.0,
      unit: 'IU',
      expressionBasis: 'PER_1000_KCAL_ME',
      basisLabel: '1000千卡',
      advisoryMinValue: 25.4,
      showAdvisoryMarker: true
    })

    // 红缺口：barPos → minLinePct
    expect(geom.gapWidthPct).toBeCloseTo(geom.minLinePct! - geom.barPos, 2)
    // 琥珀缺口：从 minLinePct 起画 → advisoryLinePct（互不重叠）
    expect(geom.advisoryGapStartPct).toBeCloseTo(geom.minLinePct!, 2)
    expect(geom.advisoryGapWidthPct).toBeCloseTo(
      geom.advisoryLinePct! - geom.minLinePct!,
      2
    )
  })

  it('已满足抗氧化建议值时：保留橙色参考刻度，缺口斜纹宽度为 0', () => {
    const geom = buildAssessmentBar({
      minValue: 10.4,
      maxValue: null,
      currentValue: 27.0,
      unit: 'IU',
      expressionBasis: 'PER_1000_KCAL_ME',
      basisLabel: '1000千卡',
      advisoryMinValue: 25.4,
      showAdvisoryMarker: true
    })

    expect(geom.advisoryLinePct).toBeCloseTo((25.4 / 10.4) * (100 / 3), 2)
    expect(geom.advisoryGapWidthPct).toBe(0)
  })

  it('未开启 showAdvisoryMarker 时：不绘制建议刻度线，不污染普通项 tooltip', () => {
    const geom = buildAssessmentBar({
      minValue: 10.4,
      maxValue: null,
      currentValue: 15.0,
      unit: 'IU',
      expressionBasis: 'PER_1000_KCAL_ME',
      basisLabel: '1000千卡',
      advisoryMinValue: 10.65,
      showAdvisoryMarker: false
    })

    expect(geom.advisoryLinePct).toBeNull()
    expect(geom.advisoryGapWidthPct).toBe(0)
    expect(geom.tooltipText).not.toContain('抗氧化建议')
  })

  it('建议值超出 3×下限轨道时：位置截断在 100% 且标记 advisorySaturated', () => {
    const geom = buildAssessmentBar({
      minValue: 10.4,
      maxValue: null,
      currentValue: 15.0,
      unit: 'IU',
      expressionBasis: 'PER_1000_KCAL_ME',
      basisLabel: '1000千卡',
      advisoryMinValue: 40.0,
      showAdvisoryMarker: true
    })

    expect(geom.advisoryLinePct).toBe(100)
    expect(geom.advisorySaturated).toBe(true)
  })

  it('评估面板与计算说明弹窗接线完整', () => {
    expect(assessmentSource).toContain('VitaminEAntioxidantDialog')
    expect(assessmentSource).toContain('查看计算说明')
    expect(assessmentSource).toContain('查看公式与原理')
    expect(assessmentSource).toContain('isAntioxidantAdvisoryTarget')
    expect(assessmentSource).toContain('抗氧化建议目标')
    expect(dialogSource).toContain('维生素 E 动态抗氧化建议 · 计算说明')
    expect(dialogSource).toContain('鱼油强化线')
    expect(dialogSource).toContain('总油脂保护线')
    expect(dialogSource).toContain('NRC 2006')
    expect(dialogSource).toContain('FEDIAF 2025')
  })
})
