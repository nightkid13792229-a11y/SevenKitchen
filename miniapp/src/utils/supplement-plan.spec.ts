import { describe, expect, it } from 'vitest'
import {
  buildSupplementPlanRows,
  buildSupplementPurchaseLines,
  formatSupplementNutrientDisplay,
  formatSupplementTargetNumber,
  formatSupplementTargetsForPrint,
  resolveSupplementUsageDisplay,
} from './supplement-plan'

function diyOption(overrides: Record<string, any> = {}) {
  return {
    ingredientId: 'kelp-powder',
    name: '海藻粉',
    brand: 'NOW FOODS',
    productModel: '450mcg碘/平勺',
    displayUnit: '平勺',
    unit: '平勺',
    amount: 1.709,
    available: true,
    unavailableReason: null,
    isDefault: true,
    purchaseLink: null,
    imageUrl: null,
    ...overrides,
  }
}

function repackOption(overrides: Record<string, any> = {}) {
  return {
    ingredientId: 'kelp-capsule',
    name: '海带粉胶囊',
    brand: 'NOW FOODS',
    productModel: '325mcg碘/粒',
    displayUnit: '粒',
    unit: '粒',
    amount: 2.366,
    available: true,
    unavailableReason: null,
    isDefault: true,
    concentrations: [],
    ...overrides,
  }
}

function item(overrides: Record<string, any> = {}) {
  return {
    recipeItemId: 'item-1',
    sourceIngredientId: 'kelp-powder',
    name: '海藻粉',
    preparationMethod: '充分搅拌',
    addTimingLabel: null,
    sortOrder: 0,
    reference: {
      ingredientId: 'kelp-powder',
      name: '海藻粉',
      brand: 'NOW FOODS',
      productModel: '450mcg碘/平勺',
      displayUnit: '平勺',
      amount: 1.709,
      unit: '平勺',
      status: 'OK',
      targets: [
        {
          fieldPath: 'minerals.iodine',
          label: '碘',
          unit: 'μg',
          targetValuePerKg: 624.13,
        },
      ],
    },
    recommendedProducts: [],
    diyPool: [diyOption()],
    repackPool: [repackOption()],
    ...overrides,
  }
}

describe('buildSupplementPlanRows · 自购口径', () => {
  it('名称列用目标营养素，不用原料名', () => {
    const rows = buildSupplementPlanRows({ items: [item()] })
    expect(rows[0].name).toBe('碘')
  })

  it('产品列与用量都跟着选中的自购款走', () => {
    const rows = buildSupplementPlanRows({
      items: [
        item({
          diyPool: [
            diyOption({ ingredientId: 'a', isDefault: true }),
            diyOption({
              ingredientId: 'b',
              name: '海带片',
              brand: 'NOW FOODS',
              productModel: '150mcg碘/片',
              displayUnit: '片',
              unit: '片',
              amount: 5.13,
              isDefault: false,
            }),
          ],
        }),
      ],
    })

    expect(rows[0].ingredientId).toBe('a')
    expect(rows[0].amount).toBe(1.709)

    const switched = buildSupplementPlanRows(
      { items: [item({ diyPool: [diyOption({ ingredientId: 'a' }), diyOption({ ingredientId: 'b', amount: 5.13 })] })] },
      { 'item-1': 'b' },
    )
    expect(switched[0].ingredientId).toBe('b')
    expect(switched[0].amount).toBe(5.13)
  })

  it('添加时机以中文标签为准，不被食谱行的历史字段抢走', () => {
    // 2026-11-28：后端 addTimingLabel 是「随餐」这类中文；
    // preparationMethod 是食谱行的历史字段，不能盖在时机列上。
    const rows = buildSupplementPlanRows({
      items: [item({ addTimingLabel: '随餐', preparationMethod: 'CHOPPED' })],
    })
    expect(rows[0].preparationMethod).toBe('随餐')

    const legacy = buildSupplementPlanRows({ items: [item()] })
    expect(legacy[0].preparationMethod).toBe('充分搅拌')
  })

  it('没链接的自购款也出现，只是 purchaseLink 为空', () => {
    const rows = buildSupplementPlanRows({
      items: [
        item({
          diyPool: [
            diyOption({ ingredientId: 'a', purchaseLink: null }),
            diyOption({ ingredientId: 'b', purchaseLink: { url: '13:/x' } }),
          ],
        }),
      ],
    })

    expect(rows[0].diyPool).toHaveLength(2)
    expect(rows[0].diyPool[0].purchaseLink).toBeNull()
  })

  it('自购池为空时回退参考产品的名称与用量', () => {
    const rows = buildSupplementPlanRows({ items: [item({ diyPool: [] })] })
    expect(rows[0].hasDiyOptions).toBe(false)
    expect(rows[0].amount).toBe(1.709)
    expect(rows[0].productText).toBe('NOW FOODS / 450mcg碘/平勺')
  })
})

describe('buildSupplementPurchaseLines · 预分装口径', () => {
  it('预分装清单取预分装池默认款，与制作单的自购选择无关', () => {
    const plan = {
      items: [
        item({
          diyPool: [
            diyOption({ ingredientId: 'self-a', name: '海藻粉', amount: 1.709 }),
          ],
          repackPool: [repackOption()],
        }),
      ],
    }
    const rows = buildSupplementPlanRows(plan, { 'item-1': 'self-a' })
    expect(rows[0].ingredientId).toBe('self-a')

    expect(buildSupplementPurchaseLines(plan)).toEqual([
      {
        recipeItemId: 'item-1',
        ingredientId: 'kelp-capsule',
        name: '碘',
        unit: '粒',
        specText: 'NOW FOODS / 325mcg碘/粒',
      },
    ])
  })

  it('没有可售款的补剂不进预分装清单', () => {
    const plan = {
      items: [item({ repackPool: [repackOption({ available: false, amount: null })] })],
    }
    expect(buildSupplementPurchaseLines(plan)).toEqual([])
  })
})

describe('复合营养补剂统一归纳与长图排版（2026-12-23）', () => {
  it('覆盖全库 6 类复合营养补剂的页面与长图显示规则', () => {
    expect(
      formatSupplementNutrientDisplay(
        [{ label: '维生素 B1' }, { label: '维生素 B2' }],
        'B族维生素',
      ),
    ).toEqual({
      main: '复合B族',
      sub: 'B1 · B2',
      printLabel: '复合B族\n(B1/B2)',
    })

    expect(
      formatSupplementNutrientDisplay(
        [
          { label: '维生素 B9' },
          { label: '维生素 B3' },
          { label: '维生素 B12' },
          { label: '维生素 B1' },
          { label: '维生素 B2' },
          { label: '维生素 B6' },
        ],
        '营养酵母粉',
      ),
    ).toEqual({
      main: '复合B族',
      sub: '含 6 项 ▾',
      printLabel: '复合B族\n(B1/B2/B3/B6/B9/B12)',
    })

    expect(
      formatSupplementNutrientDisplay([{ label: '钙' }, { label: '磷' }], '骨粉'),
    ).toEqual({ main: '钙 · 磷', sub: '', printLabel: '钙 · 磷' })
    expect(
      formatSupplementNutrientDisplay([{ label: '碘' }, { label: '钾' }], '碘化钾'),
    ).toEqual({ main: '碘 · 钾', sub: '', printLabel: '碘 · 钾' })
    expect(
      formatSupplementNutrientDisplay([{ label: '锌' }, { label: '铜' }], '蛋氨酸锌'),
    ).toEqual({ main: '锌 · 铜', sub: '', printLabel: '锌 · 铜' })

    expect(
      formatSupplementNutrientDisplay(
        [{ label: '维生素 A' }, { label: '维生素 D' }],
        '鱼肝油',
      ),
    ).toEqual({ main: '维生素 A/D', sub: '', printLabel: '维生素 A/D' })

    expect(
      formatSupplementNutrientDisplay([{ label: 'EPA + DHA' }], '鱼油'),
    ).toEqual({
      main: 'EPA+DHA',
      sub: 'Omega-3',
      printLabel: 'EPA+DHA\n(Omega-3)',
    })
  })

  it('长图目标补充量按每项独立换行，4 项及以上自动两项一行紧凑排列', () => {
    expect(
      formatSupplementTargetsForPrint([
        { label: '维生素 B1', unit: 'mg', targetValuePerKg: 18 },
        { label: '维生素 B2', unit: 'mg', targetValuePerKg: 18 },
      ]),
    ).toBe('维生素 B1：18mg\n维生素 B2：18mg')

    expect(
      formatSupplementTargetsForPrint([
        { label: '维生素 B1', unit: 'mg', targetValuePerKg: 3.04 },
        { label: '维生素 B2', unit: 'mg', targetValuePerKg: 3.04 },
        { label: '维生素 B3', unit: 'mg', targetValuePerKg: 15.18 },
        { label: '维生素 B6', unit: 'mg', targetValuePerKg: 3.04 },
        { label: '维生素 B9', unit: 'μg', targetValuePerKg: 328.87 },
        { label: '维生素 B12', unit: 'μg', targetValuePerKg: 9.11 },
      ]),
    ).toBe('B1：3mg  B2：3mg\nB3：15mg  B6：3mg\nB9：329μg  B12：9.1μg')

    // 小于 1 的微量目标（如铜 0.18mg）保留最多 2 位小数，不丢失精度
    expect(formatSupplementTargetNumber(0.18)).toBe('0.18')
    expect(formatSupplementTargetNumber(0.5)).toBe('0.5')
    expect(formatSupplementTargetNumber(3.04)).toBe('3')
    expect(formatSupplementTargetNumber(18.2)).toBe('18')
  })
})

describe('resolveSupplementUsageDisplay · 预分装实操用量去焦虑口径（2026-12-24）', () => {
  it('粉剂/液体无论 0.1g 进位差多少，一律直接整袋加入', () => {
    expect(resolveSupplementUsageDisplay(9.32, 9.4, 'g').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(4.54, 4.6, 'g').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(3.12, 3.2, 'ml').showApproxUsage).toBe(false)
  })

  it('胶囊/片剂在静默容差内（余量 ≤ 0.25 粒 且 ≤ 20%，或大份数占比 ≤ 10%）一律直接整袋加入', () => {
    expect(resolveSupplementUsageDisplay(4.98, 5, '粒').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(3.8, 4, '粒').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(2.81, 3, '粒').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(1.75, 2, '粒').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(0.85, 1, '片').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(22.7, 23, '粒').showApproxUsage).toBe(false)
    expect(resolveSupplementUsageDisplay(10.1, 11, '粒').showApproxUsage).toBe(false)
  })

  it('胶囊/片剂明显多备余量时按最多 1 位小数提示约用量', () => {
    expect(resolveSupplementUsageDisplay(1.5, 2, '粒')).toMatchObject({
      showApproxUsage: true,
      approxAmountText: '1.5',
    })
    expect(resolveSupplementUsageDisplay(0.75, 1, '片')).toMatchObject({
      showApproxUsage: true,
      approxAmountText: '0.8',
    })
    expect(resolveSupplementUsageDisplay(0.38, 1, '粒')).toMatchObject({
      showApproxUsage: true,
      approxAmountText: '0.4',
    })
    expect(resolveSupplementUsageDisplay(0.04, 1, '粒')).toMatchObject({
      showApproxUsage: true,
      approxAmountText: '0.1',
    })
  })
})
