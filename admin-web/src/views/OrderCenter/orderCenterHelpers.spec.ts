import { describe, expect, it } from 'vitest'
import type { OrderCenterItem, OrderCenterTodoCounts } from '@/api/orderCenter'
import {
  buildDatePresetRange,
  buildKpiCards,
  buildOrderCenterCsv,
  formatOrderCenterTime,
  formatOrderContent,
  parseOrderCenterQuery,
  resolveScheduleDisplay,
  resolveSettlementBadge,
  serializeOrderCenterQuery,
} from './orderCenterHelpers'

const SAMPLE_TODO_COUNTS: OrderCenterTodoCounts = {
  all: {
    todo: 5,
    foodPaid: 2,
    customTodo: 3,
    urgent: 4,
    customUrgent: 2,
    foodUrgent: 1,
    supplementUrgent: 1,
    toShip: 3,
    foodToShip: 2,
    supplementToShip: 1,
    aftersale: 2,
    needsRefundReview: 1,
  },
  food: { paid: 2, producing: 3, toShip: 2, aftersale: 1, needsRefundReview: 1 },
  custom: { paid: 1, making: 2, urgent: 2, overdue: 1, soon: 1, aftersale: 1 },
  supplement: { toShip: 1, unpaid: 2, shipped: 4, aftersale: 3 },
}

function makeItem(partial: Partial<OrderCenterItem>): OrderCenterItem {
  return {
    type: 'FOOD',
    id: 'id-1',
    orderNo: 'FD202612090001',
    customerId: 'u-1',
    customerName: '张三',
    customerPhone: '13800001111',
    customerRole: 'CUSTOMER',
    statusGroup: 'IN_PROGRESS',
    rawStatus: 'PAID',
    statusLabel: '处理中',
    stageLabel: '已付款',
    subtypeLabel: null,
    amountTotal: 299,
    refundAmount: 0,
    refundPendingAmount: 0,
    netAmount: 299,
    refundState: 'NONE',
    isGift: false,
    createdAt: '2026-12-09T01:05:00.000Z',
    paidAt: '2026-12-09T01:06:00.000Z',
    scheduledDate: '2026-12-11',
    shippedAt: null,
    completedAt: null,
    hasOpenAftersale: false,
    aftersaleLabel: null,
    ...partial,
  }
}

describe('orderCenterHelpers', () => {
  it('按分类动态生成 4 张专属待办卡片', () => {
    expect(buildKpiCards(undefined, SAMPLE_TODO_COUNTS).map((c) => c.key)).toEqual([
      'ALL_TODO',
      'ALL_URGENT',
      'ALL_TO_SHIP',
      'ALL_AFTERSALE',
    ])
    expect(buildKpiCards('FOOD', SAMPLE_TODO_COUNTS).map((c) => c.key)).toEqual([
      'FOOD_PAID',
      'FOOD_PRODUCING',
      'FOOD_TO_SHIP',
      'FOOD_AFTERSALE',
    ])
    expect(buildKpiCards('CUSTOM_RECIPE', SAMPLE_TODO_COUNTS).map((c) => c.key)).toEqual([
      'CUSTOM_PAID',
      'CUSTOM_MAKING',
      'CUSTOM_URGENT',
      'CUSTOM_AFTERSALE',
    ])
    expect(buildKpiCards('SUPPLEMENT', SAMPLE_TODO_COUNTS).map((c) => c.key)).toEqual([
      'SUPPLEMENT_TO_SHIP',
      'SUPPLEMENT_UNPAID',
      'SUPPLEMENT_SHIPPED',
      'SUPPLEMENT_AFTERSALE',
    ])
  })

  it('格式化三类订单的内容摘要与规格', () => {
    expect(
      formatOrderContent(
        makeItem({
          type: 'FOOD',
          recipeName: '牛肉南瓜餐',
          packageCount: 10,
          packageSpecG: 200,
        }),
      ),
    ).toEqual({ title: '牛肉南瓜餐', spec: '10袋×200g' })

    expect(
      formatOrderContent(
        makeItem({
          type: 'CUSTOM_RECIPE',
          recipeName: null,
          recipeQuantity: 2,
          orderSource: 'ASSISTED',
        }),
      ),
    ).toEqual({ title: '定制食谱方案', spec: '购买 2 份 · 代客下单' })

    expect(
      formatOrderContent(
        makeItem({
          type: 'SUPPLEMENT',
          supplementSummary: '螯合钙粉 120g + 鱼油 60粒',
          bagCount: 2,
          recipeName: '成犬牛肉餐',
        }),
      ),
    ).toEqual({
      title: '螯合钙粉 120g + 鱼油 60粒',
      spec: '共 2 袋 · 关联：成犬牛肉餐',
    })
  })

  it('食谱定制排期节点正确识别逾期与已交付', () => {
    const now = new Date('2026-12-09T12:00:00+08:00')
    const overdue = resolveScheduleDisplay(
      makeItem({
        type: 'CUSTOM_RECIPE',
        rawStatus: 'IN_PROGRESS',
        estimatedDeliveryDate: '2026-12-07',
      }),
      now,
    )
    expect(overdue.urgency).toBe('overdue')
    expect(overdue.badge).toContain('超期 2 天')

    const delivered = resolveScheduleDisplay(
      makeItem({
        type: 'CUSTOM_RECIPE',
        rawStatus: 'DELIVERED',
        completedAt: '2026-12-08T10:00:00.000Z',
      }),
      now,
    )
    expect(delivered.urgency).toBe('done')
    expect(delivered.primary).toBe('12-08 已交付')
  })

  it('结算标识区分 内部自用 / 0元赠送 / 线下收款 / 微信实付', () => {
    expect(resolveSettlementBadge(makeItem({ isSelfUse: true, amountTotal: 0 }))).toEqual({
      label: '内部自用',
      kind: 'self_use',
    })
    expect(
      resolveSettlementBadge(makeItem({ type: 'FOOD', paymentMethod: 'SELF_USE', amountTotal: 0 })),
    ).toEqual({
      label: '内部自用',
      kind: 'self_use',
    })
    expect(
      resolveSettlementBadge(
        makeItem({ type: 'CUSTOM_RECIPE', paymentChannel: 'SELF_USE', amountTotal: 0 }),
      ),
    ).toEqual({
      label: '内部自用',
      kind: 'self_use',
    })
    expect(resolveSettlementBadge(makeItem({ isGift: true })).label).toBe('0元赠送')
    expect(
      resolveSettlementBadge(
        makeItem({ type: 'CUSTOM_RECIPE', paymentChannel: 'OFFLINE_WECHAT' }),
      ).label,
    ).toBe('线下收款')
    expect(
      resolveSettlementBadge(makeItem({ type: 'FOOD', paymentMethod: 'WECHAT_PAY' })).label,
    ).toBe('微信实付')
    for (const method of ['OFFLINE_WECHAT', 'OFFLINE_ALIPAY', 'OTHER', 'ADMIN']) {
      expect(
        resolveSettlementBadge(makeItem({ type: 'SUPPLEMENT', paymentMethod: method })),
      ).toEqual({ label: '线下收款', kind: 'offline' })
      expect(
        resolveSettlementBadge(makeItem({ type: 'FOOD', paymentMethod: method })),
      ).toEqual({ label: '线下收款', kind: 'offline' })
    }
  })

  it('URL 查询序列化与还原保持筛选条件不丢失（含 selfUseScope）', () => {
    const serialized = serializeOrderCenterQuery(
      {
        type: 'CUSTOM_RECIPE',
        status: 'MAKING',
        todoFilter: 'CUSTOM_URGENT',
        keyword: '泡芙',
        aftersale: true,
        hideInternal: true,
        selfUseScope: 'SELF_USE_ONLY',
        gift: true,
        sortBy: 'schedule_asc',
        page: 3,
        pageSize: 50,
      },
      ['2026-12-01', '2026-12-09'],
    )
    expect(serialized.selfUseScope).toBe('SELF_USE_ONLY')
    const parsed = parseOrderCenterQuery(serialized)
    expect(parsed.query.type).toBe('CUSTOM_RECIPE')
    expect(parsed.query.status).toBe('MAKING')
    expect(parsed.query.todoFilter).toBe('CUSTOM_URGENT')
    expect(parsed.query.keyword).toBe('泡芙')
    expect(parsed.query.hideInternal).toBe(true)
    expect(parsed.query.selfUseScope).toBe('SELF_USE_ONLY')
    expect(parsed.query.gift).toBe(true)
    expect(parsed.query.sortBy).toBe('schedule_asc')
    expect(parsed.query.page).toBe(3)
    expect(parsed.query.pageSize).toBe(50)
    expect(parsed.dateRange).toEqual(['2026-12-01', '2026-12-09'])

    const defaultSerialized = serializeOrderCenterQuery({ selfUseScope: 'ALL' }, null)
    expect(defaultSerialized.selfUseScope).toBeUndefined()
    expect(parseOrderCenterQuery({}).query.selfUseScope).toBe('ALL')
  })

  it('日期快捷项、时间格式与 CSV 导出正确', () => {
    const now = new Date('2026-12-09T10:00:00')
    expect(buildDatePresetRange('today', now)).toEqual(['2026-12-09', '2026-12-09'])
    expect(buildDatePresetRange('7d', now)).toEqual(['2026-12-03', '2026-12-09'])
    expect(buildDatePresetRange('month', now)).toEqual(['2026-12-01', '2026-12-09'])
    expect(formatOrderCenterTime('2026-12-09T00:49:44')).toBe('2026-12-09 00:49')
    const csv = buildOrderCenterCsv([makeItem({ dogName: '肉丸', recipeName: '牛肉餐' })])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('FD202612090001')
    expect(csv).toContain('肉丸')
  })

  it('统一发货就绪态展示：今日可发 / 逾期 / 冷冻中 / 今日待分装', () => {
    const ready = resolveScheduleDisplay(
      makeItem({
        type: 'FOOD',
        rawStatus: 'FREEZING',
        expectedShippingDate: '2026-12-20',
        shippingReadiness: 'READY_TODAY',
        refundState: 'PARTIAL',
      }),
    )
    expect(ready).toEqual({
      primary: '预计发货 12-20',
      badge: '今日可发',
      urgency: 'ready',
    })

    const freezing = resolveScheduleDisplay(
      makeItem({
        type: 'FOOD',
        rawStatus: 'FREEZING',
        expectedShippingDate: '2026-12-21',
        shippingReadiness: 'UPCOMING',
        shippingBlockReason: '冷冻中 · 明早6点可发',
      }),
    )
    expect(freezing).toEqual({
      primary: '预计发货 12-21',
      badge: '冷冻中 · 明早6点可发',
      urgency: 'info',
    })

    const overdueSupp = resolveScheduleDisplay(
      makeItem({
        type: 'SUPPLEMENT',
        rawStatus: 'PAID',
        expectedShippingDate: '2026-12-18',
        shippingReadiness: 'READY_TODAY',
        isShippingOverdue: true,
        shippingOverdueDays: 2,
        needsPackingConfirm: true,
      }),
    )
    expect(overdueSupp).toEqual({
      primary: '预计发货 12-18',
      badge: '逾期 2天 · 待分装',
      urgency: 'overdue',
    })
  })
})
