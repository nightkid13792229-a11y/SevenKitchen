import { describe, expect, it } from 'vitest'
import type { DIYSheetSummary } from '../../api/diy-sheets'
import {
  buildAdjustPortionUrl,
  buildDeleteConfirmContent,
  buildDiySheetDetailUrl,
  buildDogFilterOptions,
  filterSheetsByDog,
  formatPackagePlanSummary,
  formatPurchaseSummary,
  formatSheetDateLabel,
  formatTotalWeight,
  getRecipeInitial,
  getSheetBagCount,
  getSheetTotalWeightG,
  isSheetArchived,
} from './helpers'

function makeSheet(overrides: Partial<DIYSheetSummary> = {}): DIYSheetSummary {
  return {
    id: 'sheet-1',
    recipeId: 'recipe-1',
    recipeName: '鲜鸡胸南瓜均衡餐',
    recipeCoverImageUrl: '/uploads/cover.jpg',
    dogId: 'dog-1',
    dogName: '豆豆',
    cycleDays: null,
    perMealG: 100,
    dailyIntakeG: 200,
    packagePlan: [{ packageSpecG: 100, packageCount: 14 }],
    purchaseList: [
      { name: '鸡胸肉', type: 'FOOD' },
      { name: '南瓜', type: 'FOOD' },
      { name: '钙粉', type: 'SUPPLEMENT' },
    ],
    snapshotAt: null,
    createdAt: '2026-12-08T08:00:00.000Z',
    updatedAt: '2026-12-08T08:00:00.000Z',
    ...overrides,
  }
}

describe('diy-sheet-list helpers', () => {
  it('正确计算袋数、总重并格式化克/千克', () => {
    const single = makeSheet()
    expect(getSheetBagCount(single)).toBe(14)
    expect(getSheetTotalWeightG(single)).toBe(1400)
    expect(formatTotalWeight(1400)).toBe('1.4kg')
    expect(formatTotalWeight(700)).toBe('700g')
    expect(formatTotalWeight(1000)).toBe('1kg')
    expect(formatTotalWeight(1280)).toBe('1.28kg')
    expect(formatTotalWeight(0)).toBe('—')

    const legacy = makeSheet({ packagePlan: [], cycleDays: 5, dailyIntakeG: 150 })
    expect(getSheetBagCount(legacy)).toBe(0)
    expect(getSheetTotalWeightG(legacy)).toBe(750)
  })

  it('按单规格、双规格、多规格与老单生成分装摘要', () => {
    expect(formatPackagePlanSummary(makeSheet())).toBe('100g × 14袋')
    expect(
      formatPackagePlanSummary(
        makeSheet({
          packagePlan: [
            { packageSpecG: 80, packageCount: 10 },
            { packageSpecG: 120, packageCount: 4 },
          ],
        }),
      ),
    ).toBe('80g×10袋 + 120g×4袋')
    expect(
      formatPackagePlanSummary(
        makeSheet({
          packagePlan: [
            { packageSpecG: 80, packageCount: 5 },
            { packageSpecG: 100, packageCount: 5 },
            { packageSpecG: 120, packageCount: 2 },
          ],
        }),
      ),
    ).toBe('80g×5袋 + 100g×5袋 等3种')
    expect(
      formatPackagePlanSummary(makeSheet({ packagePlan: [], cycleDays: 7 })),
    ).toBe('按原方案制作')
  })

  it('统计食材与补剂种数，并按存档态生成日期文案', () => {
    const now = new Date('2026-12-10T01:00:00.000Z')
    const active = makeSheet()
    expect(isSheetArchived(active)).toBe(false)
    expect(formatPurchaseSummary(active)).toBe('含 2 种食材 · 1 种补剂')
    expect(formatSheetDateLabel(active, now)).toBe('保存于 12-08')

    const archived = makeSheet({
      snapshotAt: '2026-11-26T08:00:00.000Z',
    })
    expect(isSheetArchived(archived)).toBe(true)
    expect(formatSheetDateLabel(archived, now)).toBe('下单于 11-26')

    const prevYear = makeSheet({ updatedAt: '2025-11-05T08:00:00.000Z' })
    expect(formatSheetDateLabel(prevYear, now)).toBe('保存于 2025-11-05')
  })

  it('仅在存在 2 只及以上狗狗时展示筛选胶囊，并支持按狗筛选', () => {
    const singleDogList = [makeSheet({ id: 's1' }), makeSheet({ id: 's2' })]
    expect(buildDogFilterOptions(singleDogList)).toEqual([])

    const multiDogList = [
      makeSheet({ id: 's1', dogId: 'd1', dogName: '豆豆' }),
      makeSheet({ id: 's2', dogId: 'd1', dogName: '豆豆' }),
      makeSheet({ id: 's3', dogId: 'd2', dogName: '团子' }),
    ]
    expect(buildDogFilterOptions(multiDogList)).toEqual([
      { key: 'all', label: '全部', count: 3 },
      { key: 'd1', label: '豆豆', count: 2 },
      { key: 'd2', label: '团子', count: 1 },
    ])
    expect(filterSheetsByDog(multiDogList, 'd2').map((s) => s.id)).toEqual(['s3'])
    expect(filterSheetsByDog(multiDogList, 'all').length).toBe(3)
  })

  it('拼接详情跳转、调整份量跳转、首字兜底及删除弹窗文案', () => {
    const sheet = makeSheet()
    const detailUrl = buildDiySheetDetailUrl(sheet)
    expect(detailUrl).toContain('/pages/diy-sheet/index?')
    expect(detailUrl).toContain('sheetId=sheet-1')
    expect(detailUrl).toContain('recipeId=recipe-1')
    expect(detailUrl).toContain('dogId=dog-1')
    expect(detailUrl).toContain(
      `packagePlan=${encodeURIComponent(JSON.stringify(sheet.packagePlan))}`,
    )
    expect(detailUrl).not.toContain('cycleDays=')

    const legacyUrl = buildDiySheetDetailUrl(
      makeSheet({ packagePlan: [], cycleDays: 7 }),
    )
    expect(legacyUrl).toContain('cycleDays=7')

    expect(buildAdjustPortionUrl(sheet)).toBe(
      '/pages/recipe-diy/index?recipeId=recipe-1&dogId=dog-1',
    )
    expect(getRecipeInitial('鲜鸡胸南瓜均衡餐')).toBe('鲜')
    expect(getRecipeInitial('')).toBe('食')

    expect(buildDeleteConfirmContent(sheet)).toContain('豆豆 · 鲜鸡胸南瓜均衡餐')
    expect(
      buildDeleteConfirmContent(
        makeSheet({ snapshotAt: '2026-11-26T08:00:00.000Z' }),
      ),
    ).toContain('不影响已提交的补剂订单')
  })
})
