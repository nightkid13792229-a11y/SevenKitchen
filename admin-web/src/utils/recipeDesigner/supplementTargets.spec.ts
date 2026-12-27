import { describe, expect, it } from 'vitest'
import { createEmptyNutritionProfile } from '@/utils/recipeDesigner/nutritionProfileUtils'
import type { NutritionProfileV2 } from '@/utils/recipeDesigner/nutritionProfileTypes'
import {
  computeSupplementTargetConcentration,
  formatSupplementTargetConcentration,
  listSupplementTargetFieldCandidates,
  normalizeSupplementTargetDefinitions,
  readDefaultSupplementTargets,
  resolveSupplementTargetDefinition,
  resolveSupplementTargetFieldPath
} from '@/utils/recipeDesigner/supplementTargets'

function buildProfile(
  mutate: (profile: NutritionProfileV2) => void,
): NutritionProfileV2 {
  const profile = createEmptyNutritionProfile()
  profile.meta.rawBasisType = 'PER_100_G'
  mutate(profile)
  return profile
}

describe('补剂目标营养素 · 营养字段选择', () => {
  it('只列出非空且大于 0 的字段', () => {
    const profile = buildProfile((draft) => {
      draft.macros.fiber = 90
      draft.macros.crudeProtein = 0
      draft.minerals.calcium = 200
    })

    const candidates = listSupplementTargetFieldCandidates(profile)
    const paths = candidates.map((candidate) => candidate.fieldPath)

    expect(paths).toContain('macros.fiber')
    expect(paths).toContain('minerals.calcium')
    expect(paths).not.toContain('macros.crudeProtein')
    expect(paths).not.toContain('macros.moisture')
    expect(candidates.find((item) => item.fieldPath === 'macros.fiber')?.valueText)
      .toContain('90')
  })

  it('自定义成分也作为补剂目标候选，fieldPath 用 custom: 前缀', () => {
    const profile = buildProfile((draft) => {
      draft.customItems.push({
        name: '氨糖',
        value: 500,
        unit: 'mg',
        rawBasisType: 'PER_SERVING'
      })
    })

    const candidate = listSupplementTargetFieldCandidates(profile).find(
      (item) => item.fieldPath === 'custom:氨糖'
    )

    expect(candidate).toMatchObject({
      fieldPath: 'custom:氨糖',
      label: '氨糖',
      unit: 'mg',
      value: 500
    })
  })

  it('EPA 与 DHA 均有正值时提供 derived.epaDha（合并总量），缺一项时不提供', () => {
    const completeProfile = buildProfile((draft) => {
      draft.fattyAcids.epa = 100
      draft.fattyAcids.dha = 200
    })
    const candidates = listSupplementTargetFieldCandidates(completeProfile)

    expect(candidates.map((candidate) => candidate.fieldPath)).toEqual(
      expect.arrayContaining([
        'fattyAcids.epa',
        'fattyAcids.dha',
        'derived.epaDha',
      ])
    )
    expect(
      candidates.find((candidate) => candidate.fieldPath === 'derived.epaDha')
    ).toMatchObject({
      fieldPath: 'derived.epaDha',
      label: 'EPA + DHA',
      unit: 'mg',
      value: 300,
    })

    const epaOnlyProfile = buildProfile((draft) => {
      draft.fattyAcids.epa = 100
    })
    expect(
      listSupplementTargetFieldCandidates(epaOnlyProfile).some(
        (candidate) => candidate.fieldPath === 'derived.epaDha'
      )
    ).toBe(false)
  })

  it('历史派生目标仍可解析与计算，保证后端旧数据兼容', () => {
    const profile = buildProfile((draft) => {
      draft.fattyAcids.epa = 100
      draft.fattyAcids.dha = 200
    })

    expect(resolveSupplementTargetDefinition('derived.epaDha')).toEqual({
      fieldPath: 'derived.epaDha',
      label: 'EPA + DHA',
      unit: 'mg'
    })
    expect(
      readDefaultSupplementTargets({
        defaultSupplementTargets: [
          { fieldPath: 'derived.epaDha', label: 'EPA + DHA', unit: 'mg' }
        ]
      })
    ).toEqual([{ fieldPath: 'derived.epaDha', label: 'EPA + DHA', unit: 'mg' }])
    expect(
      computeSupplementTargetConcentration(profile, 'derived.epaDha', 10, 500)
    ).toBe(60)
  })

  it('兼容历史扁平字段表：档案里有值时仍能选出目标', () => {
    const candidates = listSupplementTargetFieldCandidates({
      fiber: { value: 90, unit: 'g' },
      calcium: 200
    })
    const paths = candidates.map((candidate) => candidate.fieldPath)

    expect(paths).toContain('macros.fiber')
    expect(paths).toContain('minerals.calcium')
  })

  it('比例类派生字段（钙磷比）不作为补剂目标', () => {
    const profile = buildProfile((draft) => {
      draft.minerals.calcium = 1000
      draft.minerals.phosphorus = 800
    })

    const paths = listSupplementTargetFieldCandidates(profile).map(
      (candidate) => candidate.fieldPath
    )
    expect(paths).not.toContain('derived.caP')
  })

  it('默认目标按字段目录归一化并去重，未知字段不展示', () => {
    const defaults = readDefaultSupplementTargets({
      defaultSupplementTargets: [
        { fieldPath: 'macros.fiber', label: '旧标签', unit: 'g' },
        { fieldPath: 'macros.fiber', label: '重复' },
        { fieldPath: 'unknown.field', label: '未知' },
        { fieldPath: 'derived.epaDha', label: 'EPA+DHA', unit: 'mg' }
      ]
    })

    expect(defaults).toEqual([
      { fieldPath: 'macros.fiber', label: '膳食纤维', unit: 'g' },
      { fieldPath: 'derived.epaDha', label: 'EPA + DHA', unit: 'mg' }
    ])
    expect(normalizeSupplementTargetDefinitions(defaults)).toHaveLength(2)
  })

  it('可以把评估指标 key 解析成 fieldPath（派生仅用于历史数据兼容）', () => {
    expect(resolveSupplementTargetFieldPath('calcium')).toBe(
      'minerals.calcium'
    )
    expect(resolveSupplementTargetFieldPath('epaDha')).toBe('derived.epaDha')
    expect(resolveSupplementTargetFieldPath('未知指标')).toBeNull()
    expect(resolveSupplementTargetDefinition('derived.epaDha')).toEqual({
      fieldPath: 'derived.epaDha',
      label: 'EPA + DHA',
      unit: 'mg'
    })
  })
})

describe('补剂添加浓度 · 每 kg 配方', () => {
  it('按 目标营养素贡献量 ÷ 配方总重量 × 1000 计算', () => {
    const profile = buildProfile((draft) => {
      draft.macros.fiber = 90
    })

    // 补剂 20g，纤维 90g/100g → 18g；配方总重 1000g → 18g/kg
    const concentration = computeSupplementTargetConcentration(
      profile,
      'macros.fiber',
      20,
      1000
    )
    expect(concentration).toBe(18)
  })

  it('派生组合字段按来源字段求和后计算浓度', () => {
    const profile = buildProfile((draft) => {
      draft.fattyAcids.epa = 100
      draft.fattyAcids.dha = 200
    })

    // 10g 补剂 → EPA 10mg + DHA 20mg = 30mg；总重 500g → 60mg/kg
    const concentration = computeSupplementTargetConcentration(
      profile,
      'derived.epaDha',
      10,
      500
    )
    expect(concentration).toBe(60)
  })

  it('总重量未知 / 字段缺失时返回 null，不按 0 处理', () => {
    const profile = buildProfile((draft) => {
      draft.macros.fiber = 90
    })

    expect(
      computeSupplementTargetConcentration(profile, 'macros.fiber', 20, null)
    ).toBeNull()
    expect(
      computeSupplementTargetConcentration(profile, 'macros.fiber', 20, 0)
    ).toBeNull()
    expect(
      computeSupplementTargetConcentration(profile, 'minerals.zinc', 20, 1000)
    ).toBeNull()
    expect(
      computeSupplementTargetConcentration(null, 'macros.fiber', 20, 1000)
    ).toBeNull()
  })

  it('浓度展示带目标标签与单位', () => {
    expect(
      formatSupplementTargetConcentration(
        { fieldPath: 'derived.epaDha', label: 'EPA + DHA', unit: 'mg' },
        60
      )
    ).toBe('EPA + DHA 60 mg/kg')
    expect(
      formatSupplementTargetConcentration(
        { fieldPath: 'macros.fiber', label: '膳食纤维', unit: 'g' },
        null
      )
    ).toBe('膳食纤维 缺数据')
  })

  it('保留并归一化 custom:... 自定义功能营养素目标并准确计算浓度', () => {
    const normalized = normalizeSupplementTargetDefinitions([
      { fieldPath: 'custom:硫酸软骨素', label: '硫酸软骨素', unit: 'mg' },
      { fieldPath: 'custom: 硫酸软骨素 ', label: '硫酸软骨素', unit: 'mg' },
    ])
    expect(normalized).toEqual([
      { fieldPath: 'custom:硫酸软骨素', label: '硫酸软骨素', unit: 'mg' },
    ])

    const profile = buildProfile((draft) => {
      draft.meta.rawBasisType = 'PER_100_G'
      ;(draft.meta as any).amountUnitLabel = 'g'
      draft.meta.servingWeightG = 4
      draft.customItems = [
        {
          name: '硫酸软骨素',
          value: 400,
          unit: 'mg',
          rawBasisType: 'PER_SERVING',
        },
      ]
    })

    // 5g 粉剂 → (400 / 4) * 5 = 500mg；配方总重 1000g → 500 mg/kg
    expect(
      computeSupplementTargetConcentration(
        profile,
        'custom:硫酸软骨素',
        5,
        1000
      )
    ).toBe(500)
  })

  it('按克计量的 PER_SERVING 粉剂即使带 servingUnitLabel=勺，标准营养素与自定义成分均按 servingWeightG 折算', () => {
    const profile = buildProfile((draft) => {
      draft.meta.rawBasisType = 'PER_SERVING'
      ;(draft.meta as any).servingUnitLabel = '勺'
      ;(draft.meta as any).amountUnitLabel = 'g'
      draft.meta.servingWeightG = 5
      draft.minerals.calcium = 1000 // 每勺 5g 含 1000mg → 200mg/g
      draft.customItems = [
        {
          name: '绿唇贻贝粉',
          value: 500, // 每勺 5g 含 500mg → 100mg/g
          unit: 'mg',
          rawBasisType: 'PER_SERVING',
        },
      ]
    })

    // 2g 粉剂 → 钙 400mg、绿唇贻贝粉 200mg（绝不可把 2g 当 2 勺放大 5 倍）
    expect(
      computeSupplementTargetConcentration(profile, 'minerals.calcium', 2, 1000)
    ).toBe(400)
    expect(
      computeSupplementTargetConcentration(
        profile,
        'custom:绿唇贻贝粉',
        2,
        1000
      )
    ).toBe(200)
  })
})
