import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('me page regressions', () => {
  it('shows the unified order entry and 3-type adaptation on the me page without duplicate order row', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/me/index.vue'),
      'utf-8',
    )
    const helperSource = readFileSync(
      resolve(process.cwd(), 'src/utils/me-orders.ts'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(templateSource).toContain('我的订单')
    expect(templateSource).toContain('orderTypeTabs')
    expect(templateSource).toContain('activeOrderShortcuts')
    expect(templateSource).toContain('orderAllLinkText')
    expect(templateSource).not.toContain('我的商城')
    expect(source).toContain('normalizeOrderSummary')
    expect(source).toContain('userInfo.value.orderCount || 0')
    expect(source).toContain('userInfo.value.supplementOrderCount || 0')
    expect(helperSource).toContain('/pages/orders-list/index')
  })

  it('keeps production customer test mode behind the account-settings admin panel without exposing account ID', () => {
    const settingsSource = readFileSync(
      resolve(process.cwd(), 'src/pages/account-settings/index.vue'),
      'utf-8',
    )
    const meSource = readFileSync(
      resolve(process.cwd(), 'src/pages/me/index.vue'),
      'utf-8',
    )
    const homeSource = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    // 账户编号不再展示给普通用户
    expect(settingsSource).not.toContain('账户ID')
    expect(settingsSource).not.toContain('账户编号')
    expect(meSource).not.toContain('账户ID')
    expect(meSource).not.toContain('账户编号')

    // 管理员测试模式在「账号与设置」页保留并由底部品牌落款 5 连击呼出
    expect(settingsSource).toContain('当前为普通用户测试模式')
    expect(settingsSource).toContain('进入普通用户测试模式')
    expect(settingsSource).toContain('退出普通用户测试模式')
    expect(settingsSource).toContain('重置测试用户数据')
    expect(settingsSource).toContain('/admin/test-identity/customer-mode')
    expect(settingsSource).toContain('/admin/test-identity/customer-mode/reset')
    expect(settingsSource).toContain('applyCustomerTestModeSession')
    expect(settingsSource).toContain('restoreAdminSessionFromCustomerTestMode')
    expect(settingsSource).toContain('handleTestIdentityHiddenTap')

    expect(homeSource).not.toContain('普通用户测试模式')
    expect(homeSource).not.toContain('/admin/test-identity/customer-mode')
  })

  it('W2：食谱设计器入口只给用过的用户看，首页不再有入口', () => {
    const meSource = readFileSync(
      resolve(process.cwd(), 'src/pages/me/index.vue'),
      'utf-8',
    )
    const homeSource = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const entrySource = readFileSync(
      resolve(process.cwd(), 'src/utils/recipe-designer-entry.ts'),
      'utf-8',
    )

    // 「我的」页面的入口必须带条件
    expect(meSource).toContain('shouldShowRecipeDesignerEntry')
    expect(meSource).toContain('useRecipeDesignerEntry')
    expect(meSource).toMatch(
      /v-if="shouldShowRecipeDesignerEntry"[\s\S]{0,160}goToRecipeDesigner/,
    )

    // 判定口径统一走 customer-access（前端与后端同一把尺）
    expect(entrySource).toContain('getCustomerDesignerAccess')
    expect(entrySource).toContain('hasDesignHistory')

    // 首页不再有食谱设计器入口，也不该留没人用的判断代码
    expect(homeSource).not.toContain('recipe-designer/list')
    expect(homeSource).not.toContain('showRecipeDesignerEntry')
    expect(homeSource).not.toContain('loadRecipeDesignerAccess')
  })

  it('provides unified customer service, dogs preview, and login return-to-me', () => {
    const meSource = readFileSync(
      resolve(process.cwd(), 'src/pages/me/index.vue'),
      'utf-8',
    )
    expect(meSource).toContain('<text class="menu-label">客服</text>')
    expect(meSource).not.toContain('Seven爸')
    expect(meSource).toContain('我的毛孩子')
    expect(meSource).toContain('/pages/login/index?redirect=%2Fpages%2Fme%2Findex')
    expect(meSource).toContain('onPullDownRefresh')
  })
})
