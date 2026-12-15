import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('Task 8: staff custom recipe detail page', () => {
  const detailPath = resolve(__dirname, 'staff-custom-recipe/detail.vue')
  const apiPath = resolve(__dirname, '../api/staff-custom-recipe.ts')
  const pagesJsonPath = resolve(__dirname, '../pages.json')

  it('registers pages/staff-custom-recipe/detail in pages.json', () => {
    const pagesConfig = JSON.parse(readFileSync(pagesJsonPath, 'utf8'))
    const found = (pagesConfig.subPackages || []).some(
      (pkg: any) =>
        pkg.root === 'pages/staff-custom-recipe' &&
        (pkg.pages || []).some((p: any) => p.path === 'detail'),
    )
    expect(found).toBe(true)
  })

  it('exposes complete staff custom recipe API wrappers matching backend Task 5 endpoints', () => {
    expect(existsSync(apiPath)).toBe(true)
    const api = readFileSync(apiPath, 'utf8')
    expect(api).toContain('/admin/custom-recipe/orders/')
    expect(api).toContain('/confirm-payment')
    expect(api).toContain('/cancel-preview')
    expect(api).toContain('/cancel')
    expect(api).toContain('/offline-refunds')
    // Review #6: imports real exported cancel types from ./orders
    expect(api).toContain('AdminCancelOrderPayload')
    expect(api).toContain('AdminOrderCancelPreview')
    // Review #7: uses openAftersales matching admin-custom-recipe.controller.ts
    expect(api).toContain('openAftersales?:')
  })

  it('enforces STAFF read-only (hides amounts & admin actions), ADMIN confirm-payment/start-making/cancel drawer, IN_PROGRESS lock & 2A standalone offline refund', () => {
    expect(existsSync(detailPath)).toBe(true)
    const page = readFileSync(detailPath, 'utf8')
    expect(page).toContain('isAdmin')
    expect(page).toContain('AdminCancelOrderDrawer')
    expect(page).toContain('AccountPicker')
    expect(page).toContain('确认收款')
    expect(page).toContain('开始制作')
    expect(page).toContain('OFFLINE_WECHAT')
    expect(page).toContain('登记线下退款')
    expect(page).toContain('退款处理中')
    // Review #7: reads openAftersales (not legacy .aftersales)
    expect(page).toContain('order.value?.openAftersales')
    expect(page).not.toContain('order.value?.aftersales')
    // Only PENDING_PAYMENT / PAID are cancellable; locked stages show notice
    expect(page).toContain('IN_PROGRESS')
    expect(page).toContain('DELIVERED')
    expect(page).toContain('COMPLETED')
    // Must not hardcode GD-02 status/goal maps
    expect(page).not.toMatch(/\b(PENDING_PAYMENT|IN_PROGRESS|DELIVERED)\s*:\s*['"`{]/)
    expect(page).not.toMatch(/\b(MAINTAIN|GAIN_WEIGHT|LOSE_WEIGHT)\s*:\s*['"`{]/)
  })

  it('Spec 2: 定制自用单展示「自用」标签与「交付即自动完成（内部自用）」并隐藏线下退款登记入口', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/staff-custom-recipe/detail.vue'),
      'utf-8',
    )
    expect(page).toContain('order.isSelfUse')
    expect(page).toContain('交付即自动完成（内部自用）')
    expect(page).toContain('order.value.isSelfUse')
    expect(page).toContain('内部自用（0 元）')
    // Keep GD-02 clean
    expect(page).not.toMatch(/\b(PENDING_PAYMENT|IN_PROGRESS|DELIVERED)\s*:\s*['"`{]/)
    expect(page).not.toMatch(/\b(MAINTAIN|GAIN_WEIGHT|LOSE_WEIGHT)\s*:\s*['"`{]/)
  })

  it('Audit #9: 修复售后描述、选项字典目标文案、renderable状态、禁用类修饰符、自用badge基础样式与多份已交付食谱兜底', () => {
    const page = readFileSync(detailPath, 'utf8')
    const api = readFileSync(apiPath, 'utf8')
    expect(page).toContain("item.description || item.reason || '售后处理中'")
    expect(api).toContain('statusLabel?: string | null')
    expect(page).toContain('useOptionSet(CUSTOM_RECIPE_GOAL_SET)')
    expect(page).toContain('order.value?.renderable?.status?.label')
    expect(page).toContain('.primary-btn--disabled')
    expect(page).not.toContain('.primary-btn[disabled]')
    expect(page).toContain('.badge {')
    expect(page).toContain('order.value?.deliveredRecipes?.[0]?.recipeBizId')
  })
})
