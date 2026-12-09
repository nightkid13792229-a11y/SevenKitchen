import { describe, expect, it } from 'vitest'
import { computeOrderEtaInfo, formatDeliveryDateRangeText } from './recipe-order-eta'

describe('recipe-order-eta · 上海时区早6点动态时效', () => {
  it('上海时间 05:59 返回最快今日现做与对应顺丰送达窗口', () => {
    const beforeSix = new Date('2026-12-10T05:59:00+08:00')
    const eta = computeOrderEtaInfo(beforeSix)
    expect(eta.isTodayProduction).toBe(true)
    expect(eta.leadText).toBe('最快今日现做')
    expect(eta.earliestProductionDate).toBe('2026-12-10')
    expect(eta.deliveryRangeText).toBe('12月12日–13日')
  })

  it('上海时间 06:00 返回最快明日现做与对应顺丰送达窗口', () => {
    const atSix = new Date('2026-12-10T06:00:00+08:00')
    const eta = computeOrderEtaInfo(atSix)
    expect(eta.isTodayProduction).toBe(false)
    expect(eta.leadText).toBe('最快明日现做')
    expect(eta.earliestProductionDate).toBe('2026-12-11')
    expect(eta.deliveryRangeText).toBe('12月13日–14日')
  })

  it('跨月送达区间同时保留起始与结束月份', () => {
    expect(formatDeliveryDateRangeText('2026-12-31', '2027-01-01')).toBe('12月31日–1月1日')
  })
})
