import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function readSrc(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), 'src', relativePath), 'utf-8')
}

describe('fresh food purchase P2 visual polish and repurchase closed-loop', () => {
  it('unifies canvas background to #f0f3e9 across the purchase & service flow', () => {
    const pages = [
      'pages/recipe-detail/index.vue',
      'pages/recipe-order/index.vue',
      'pages/checkout/index.vue',
      'pages/order-detail/index.vue',
      'pages/aftersale-apply/index.vue',
      'pages/address-list/index.vue',
      'pages/address-edit/index.vue',
      'pages/favorite-recipes/index.vue',
      'pages/calculate-portion/index.vue',
    ]

    for (const page of pages) {
      expect(readSrc(page), `${page} should use brand canvas #f0f3e9`).toContain('#f0f3e9')
    }
  })

  it('removes legacy orange-brown, khaki, and off-brand switch/status colors', () => {
    const lifeStageFiles = [
      'components/recipe/LifeStageVersionBar.vue',
      'components/recipe/LifeStageVersionSheet.vue',
      'components/recipe/LifeStageVersionCard.vue',
      'pages/checkout/index.vue',
    ]
    for (const file of lifeStageFiles) {
      expect(readSrc(file), `${file} should not use #b45309`).not.toContain('#b45309')
    }

    expect(readSrc('pages/address-edit/index.vue')).not.toContain('#07c160')
    expect(readSrc('pages/order-detail/index.vue')).not.toContain('#07c160')
    expect(readSrc('pages/address-list/index.vue')).toContain('#fbfcf7')
    expect(readSrc('pages/address-edit/index.vue')).toContain('#1e3a2f')

    const statusFiles = ['pages/order-detail/index.vue', 'pages/orders-list/index.vue']
    for (const file of statusFiles) {
      const source = readSrc(file)
      expect(source, `${file} should not use #1890ff`).not.toContain('#1890ff')
      expect(source, `${file} should not use #722ed1`).not.toContain('#722ed1')
      expect(source, `${file} should not use #52c41a`).not.toContain('#52c41a')
      expect(source, `${file} should not use #ff9800`).not.toContain('#ff9800')
    }
  })

  it('removes system emojis from upgraded pages', () => {
    const templateOf = (relativePath: string) => {
      const source = readSrc(relativePath)
      const scriptIdx = source.indexOf('<script')
      return scriptIdx >= 0 ? source.slice(0, scriptIdx) : source
    }

    expect(templateOf('pages/aftersale-apply/index.vue')).not.toMatch(/[⚠️💰🔄]/)
    expect(templateOf('pages/order-detail/index.vue')).not.toContain('⚠️')
    expect(templateOf('pages/favorite-recipes/index.vue')).not.toMatch(/[⭐🍖🗑️]/)
    expect(templateOf('pages/calculate-portion/index.vue')).not.toMatch(/[📌📊💡]/)
  })

  it('hides empty customer remark card on order detail', () => {
    const source = readSrc('pages/order-detail/index.vue')
    expect(source).not.toContain("'无特殊备注'")
    expect(source).toContain('customerRequirementText')
  })

  it('reorders Me page order shortcuts chronologically to match Orders List', () => {
    const meSource = readSrc('pages/me/index.vue')
    const helperSource = readSrc('utils/me-orders.ts')
    expect(meSource).toContain('activeOrderShortcuts')
    expect(meSource).toContain('goToOrders(item.status, selectedOrderType)')

    const iPending = helperSource.indexOf("status: 'PENDING_PAYMENT'")
    const iInProgress = helperSource.indexOf("status: 'IN_PROGRESS'")
    const iWaitReceive = helperSource.indexOf("status: 'WAIT_RECEIVE'")
    const iCompleted = helperSource.indexOf("status: 'COMPLETED'")
    const iAftersale = helperSource.indexOf("status: 'AFTERSALE'")

    expect(iPending).toBeGreaterThan(-1)
    expect(iInProgress).toBeGreaterThan(iPending)
    expect(iWaitReceive).toBeGreaterThan(iInProgress)
    expect(iCompleted).toBeGreaterThan(iWaitReceive)
    expect(iAftersale).toBeGreaterThan(iCompleted)
    expect(helperSource).toContain("inProgressLabel: '制作中'")
  })

  it('preserves latest weight intake on repurchase and applies auto-config once', () => {
    const orderSource = readSrc('pages/recipe-order/index.vue')
    const detailSource = readSrc('pages/order-detail/index.vue')
    const listSource = readSrc('pages/orders-list/index.vue')

    expect(orderSource).toContain('resolveRepurchasePackagePlan')
    expect(orderSource).toContain('parsePackagePlanQuery')
    expect(orderSource).toContain('hasAppliedAutoConfig')
    expect(detailSource).toContain('buildBuyAgainQueryPairs')
    expect(listSource).toContain('buildRepurchaseQueryPairs')
  })

  it('adds pagination and per-100g reference prices to favorite recipes', () => {
    const source = readSrc('pages/favorite-recipes/index.vue')
    expect(source).toContain('onReachBottom')
    expect(source).toContain('/recipes/reference-prices')
    expect(source).toContain('/100g')
    expect(source).toContain("const HOME_RECIPE_STATS_DIRTY_KEY = 'home_recipe_stats_dirty'")
  })

  it('defaults unified feeding planner to store fresh food with one-tap ordering and gentle login', () => {
    const source = readSrc('pages/calculate-portion/index.vue')
    expect(source).toContain("feedingMode = ref<'mixed' | 'kibble' | 'fresh'>('fresh')")
    expect(source).toContain('混合喂养')
    expect(source).toContain('自有狗粮')
    expect(source).toContain('赛文鲜食')
    expect(source).toContain('/calc-for-recipe')
    expect(source).toContain('/pages/recipe-order/index?recipeId=')
    expect(source).toContain('setPendingLoginRedirect')
    expect(source).not.toContain('请先登录后使用饭量计算功能')
    expect(source).toContain('lifeStageMatched')
    expect(source).toContain('请输入每天喂食次数（至少1次）')
    expect(source).toContain('当前体重数据异常，请先完善狗狗档案')
  })
})
