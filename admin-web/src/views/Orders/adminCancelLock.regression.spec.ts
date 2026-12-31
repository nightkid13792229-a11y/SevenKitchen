import { describe, expect, it } from 'vitest'
import foodDetail from '@/views/Orders/Detail.vue?raw'
import cancelDialog from '@/views/Orders/components/CancelDialog.vue?raw'
import supplementPanel from '@/views/SupplementShop/components/SupplementOrdersPanel.vue?raw'
import ordersApiSource from '@/api/orders.ts?raw'
import supplementApiSource from '@/api/supplementShop.ts?raw'
import { CANCEL_QUICK_REASONS } from '@/constants/financeAccounts'

function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
}

describe('后台 · 鲜食/试吃装取消锁死与 1A 退款上限（2026-12-15）', () => {
  const cleanDetail = stripComments(foodDetail)

  it('PURCHASING / IN_PRODUCTION / FREEZING 模板块内普通鲜食锁死不可取消，仅未发货试吃装对管理员开放取消', () => {
    const purchasingIdx = cleanDetail.indexOf('order.status === OrderStatusEnum.PURCHASING')
    const freezingIdx = cleanDetail.indexOf('order.status === OrderStatusEnum.FREEZING')
    const shippedIdx = cleanDetail.indexOf('order.status === OrderStatusEnum.SHIPPED')
    expect(purchasingIdx).toBeGreaterThan(-1)
    expect(freezingIdx).toBeGreaterThan(purchasingIdx)
    expect(shippedIdx).toBeGreaterThan(freezingIdx)

    const lockedBlocks = cleanDetail.slice(purchasingIdx, shippedIdx)
    const cancelMatches = lockedBlocks.match(/v-if="isAdmin && order\.type === OrderTypeEnum\.TASTING_PACK"/g) || []
    expect(cancelMatches).toHaveLength(2)
    expect(lockedBlocks).toContain('不可直接取消')
  })

  it('锁死阶段退款输入按 1A 规则严格低于剩余可退金额', () => {
    expect(cleanDetail).toContain('isLockedOrderStage')
    expect(cleanDetail).toContain('lockedStageMaxRefundAmount')
    expect(cleanDetail).toContain('不可全额退完')
  })

  it('取消操作走统一 cancel-preview 接口并把预览数据交给 CancelDialog', () => {
    expect(cleanDetail).toContain('orderApi.getCancelPreview(')
    expect(cleanDetail).toContain(':preview="cancelPreview"')
    expect(ordersApiSource).toContain('getCancelPreview:')
    expect(ordersApiSource).toContain('/admin/orders/${id}/cancel-preview')
  })

  it('Audit #6: 鲜食详情页确认收款与取消订单按钮均按 isAdmin 控制，STAFF 不可见', () => {
    expect(cleanDetail).toContain("import { useIsAdmin } from '@/composables/useAdminRole'")
    expect(cleanDetail).toContain('const isAdmin = useIsAdmin()')
    expect(cleanDetail).toContain('v-if="isAdmin" type="success" @click="handleConfirmPayment"')
    expect(cleanDetail).toContain('v-if="isAdmin" type="danger" @click="handleCancelOrder"')
    expect(cleanDetail).toMatch(/v-if="isAdmin"[\s\S]{0,120}@click="handleCancelOrder"/)
  })
})

describe('后台 · 统一取消弹窗方案 A（CancelDialog.vue）', () => {
  const cleanDialog = stripComments(cancelDialog)

  it('包含四场景横幅、订单核对卡片、只读剩余全额线下退款表单、4 个快捷原因和勾选锁', () => {
    expect(cleanDialog).toContain('WECHAT_REFUND')
    expect(cleanDialog).toContain('OFFLINE_REFUND')
    expect(cleanDialog).toContain('ALREADY_REFUNDED')
    expect(cleanDialog).toContain('NO_REFUND')
    expect(cleanDialog).toContain('CANCEL_QUICK_REASONS')
    expect(CANCEL_QUICK_REASONS).toEqual([
      '下错狗狗',
      '顾客改主意',
      '测试 / 自用单',
      '信息填错重下',
    ])
    expect(cleanDialog).toContain('我已核对订单与狗狗信息')
    expect(cleanDialog).toContain('offlineRefundPayerAccount')
    expect(cleanDialog).toContain('offlineRefundMethod')
    expect(cleanDialog).toContain('强制退剩余全额')
  })
})

describe('后台 · 补剂确认收款渠道与已付款取消退款联动（SupplementOrdersPanel.vue）', () => {
  const cleanPanel = stripComments(supplementPanel)

  it('确认收款弹窗支持选择线下收款渠道与账户（4A）并透传 transactionId（Review #10）', () => {
    expect(cleanPanel).toContain('confirmPaymentForm.paymentMethod')
    expect(cleanPanel).toContain('confirmPaymentForm.payerAccount')
    expect(cleanPanel).toContain('transactionId: confirmPaymentForm.value.note.trim() || undefined')
    expect(cleanPanel).toContain('OFFLINE_WECHAT')
    expect(cleanPanel).toContain('OFFLINE_ALIPAY')
    expect(supplementApiSource).toContain('paymentMethod?:')
    expect(supplementApiSource).toContain('payerAccount?:')
  })

  it('取消操作调用 getCancelPreview 并复用 CancelDialog，支持 PAID 线下退款联动取消', () => {
    expect(cleanPanel).toContain('supplementOrderApi.getCancelPreview(')
    expect(cleanPanel).toContain('CancelDialog')
    expect(supplementApiSource).toContain('getCancelPreview:')
    expect(supplementApiSource).toContain('/admin/supplement-shop/orders/${id}/cancel-preview')
    expect(supplementApiSource).toContain('offlineRefundMethod?:')
    expect(supplementApiSource).toContain('offlineRefundPayerAccount?:')
  })

  it('退款处理中禁用分装与发货按钮，并识别后端派生的 order.isRefundProcessing（Review #2）', () => {
    expect(cleanPanel).toContain('isRefundProcessing(')
    expect(cleanPanel).toContain('if (order.isRefundProcessing) return true')
    expect(cleanPanel).toContain('退款处理中')
    expect(supplementApiSource).toContain('isRefundProcessing?: boolean')
  })

  it('Audit #6 & #14: 补剂确认收款与取消按钮按 isAdmin 控制，且收款备注 maxlength 为 64', () => {
    expect(cleanPanel).toContain("import { useIsAdmin } from '@/composables/useAdminRole'")
    expect(cleanPanel).toContain('const isAdmin = useIsAdmin()')
    expect(cleanPanel).toContain('v-if="isAdmin && current.status === \'PENDING_PAYMENT\'"')
    expect(cleanPanel).toContain("v-if=\"isAdmin && ['PENDING_PAYMENT', 'PAID'].includes(current.status)\"")
    expect(cleanPanel).toContain('v-if="isAdmin && row.status === \'PENDING_PAYMENT\'"')
    expect(cleanPanel).toContain("v-if=\"isAdmin && ['PENDING_PAYMENT', 'PAID'].includes(row.status)\"")
    expect(cleanPanel).toContain('maxlength="64"')
    expect(cleanPanel).not.toContain('maxlength="120"')
  })
})
