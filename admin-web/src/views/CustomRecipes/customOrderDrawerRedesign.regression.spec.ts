import { describe, expect, it } from 'vitest'
import orderDetailSource from '@/views/CustomRecipes/OrderDetail.vue?raw'
import orderCenterSource from '@/views/OrderCenter/index.vue?raw'
import customRecipeApiSource from '@/api/customRecipe.ts?raw'

function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
}

describe('定制订单详情抽屉改版（2026-12-09 一次性落地）', () => {
  const detail = stripComments(orderDetailSource)
  const center = stripComments(orderCenterSource)

  it('三段式骨架：固定顶栏 + 滚动主体 + 固定底栏，抽屉宽度收束为 760px', () => {
    expect(center).toContain(':with-header="false"')
    expect(center).toContain('size="760px"')
    expect(detail).toContain('drawer-sticky-header')
    expect(detail).toContain('drawer-scroll-body')
    expect(detail).toContain('drawer-sticky-footer')
  })

  it('历史食谱直接交付默认折叠收起，且绝不默认预选', () => {
    expect(detail).toContain('const legacyCandidatesExpanded = ref(false);')
    expect(detail).toContain('legacyCandidatesExpanded = !legacyCandidatesExpanded')
    expect(detail).not.toContain('candidates.value[0]?.recipeId')
    expect(detail).toContain('默认不勾选')
  })

  it('已进入设计工作台时，抽屉直接展示每份食谱进度并可逐份去编辑', () => {
    expect(detail).toContain('buildOrderDesignProgress')
    expect(detail).toContain('orderDesignStatusLabel(slot.status)')
    expect(detail).toContain('openSlotEditor(slot)')
    expect(detail).toContain('去编辑 ↗')
  })

  it('已交付支持完整展示多份食谱清单，并联动展示进行中的售后单直达入口', () => {
    expect(detail).toContain('deliveredRecipesList')
    expect(detail).toContain('viewRecipeById(item.recipeId)')
    expect(detail).toContain('openAftersales')
    expect(detail).toContain('去售后待办处理')
    expect(detail).toContain("path: '/aftersale-center'")
    expect(customRecipeApiSource).toContain('deliveredRecipes?: CustomRecipeDeliveredRecipeItem[]')
    expect(customRecipeApiSource).toContain('openAftersales?: CustomRecipeOpenAftersaleSummary[]')
  })

  it('客户与狗狗双列紧凑展示，狗狗卡保留轻量健康档案新标签页入口', () => {
    expect(detail).toContain('two-col-grid')
    expect(detail).toContain('openDogHealthProfile')
    expect(detail).toContain('健康档案 ↗')
    expect(detail).toContain('/dogs/${encodeURIComponent(dogId)}/health')
    expect(detail).toContain('techInfoExpanded')
  })

  it('收款与账目合一：0 元赠送单弱化金额展示、补改价原因、退款操作人优先显示姓名', () => {
    expect(detail).toContain('finance-amount--gift')
    expect(detail).toContain('order.priceOverrideReason')
    expect(detail).toContain('order.offlineRefundByStaffName || order.offlineRefundByStaffId')
    expect(customRecipeApiSource).toContain('offlineRefundByStaffName?: string | null')
  })

  it('附件支持图片原位预览，且跨标签页返回抽屉时自动静默刷新', () => {
    expect(detail).toContain('<el-image-viewer')
    expect(detail).toContain('isImageAttachment')
    expect(detail).toContain('previewAttachment')
    expect(detail).toContain("window.addEventListener('focus', handleWindowReturn)")
    expect(detail).toContain("document.addEventListener('visibilitychange', handleWindowReturn)")
  })
})
