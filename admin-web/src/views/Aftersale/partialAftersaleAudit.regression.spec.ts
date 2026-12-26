import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const readAdminFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf-8')

describe('Admin Web 局部售后与多食谱详情审计修复回归', () => {
  it('I5 + I6 + M13 + M14: 订单详情兼容 pricingBreakdown 展示周期阶梯优惠、展示 1:N 关联重做单跳转、使用本地时区次日日期、展示多行自定义分装并防全菜重复重做', () => {
    const detailSource = readAdminFile('src/views/Orders/Detail.vue')

    // I5: 兼容 pricingBreakdownSnapshot 与 pricingBreakdown
    expect(detailSource).toContain('effectivePricingBreakdown')
    expect(detailSource).toContain('order.value?.pricingBreakdownSnapshot ?? order.value?.pricingBreakdown')

    // I6: 1:N 关联重做单跳转与来源原单回跳
    expect(detailSource).toContain('关联重做单')
    expect(detailSource).toContain('remakeFromOrderId')
    expect(detailSource).toContain('allItemsUnavailableForRemake')

    // M13: 不再用 UTC toISOString().slice(0, 10) 生成默认重做排产日期
    expect(detailSource).not.toContain('tomorrow.toISOString().slice(0, 10)')
    expect(detailSource).toContain('formatLocalDateKey(tomorrow)')

    // M14: 多行 packagePlan 明细展示 + 协商退款入口支持非 REFUND 售后单切换处理
    expect(detailSource).toContain('formatItemPackagePlanText')
    expect(detailSource).toContain('isItemAlreadyRefunded')
  })

  it('C2 + I8 + I9: 退款管理页在取消全选食谱时归零并拦截误退整单，支持部分退款状态展示及按失败单金额补发第二次部分退款', () => {
    const refundSource = readAdminFile('src/views/Aftersale/RefundManagement.vue')

    // I9: 多食谱取消全选时金额置 0 并阻止提交
    expect(refundSource).toContain('请至少勾选 1 道需要退款的食谱')
    expect(refundSource).toContain('reviewForm.refundAmount = 0')

    // I8 + C2: 按失败记录金额补发，而不是硬编码整单 amountTotal；支持部分退款成功状态文案
    expect(refundSource).toContain('resolveRetryRefundAmount')
    expect(refundSource).toContain('部分退款成功')
    expect(refundSource).toContain('isItemCompensated')
  })
})
