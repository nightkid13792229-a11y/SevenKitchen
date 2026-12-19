import type { LocationQuery } from 'vue-router'
import type {
  OrderCenterItem,
  OrderCenterQuery,
  OrderCenterSelfUseScope,
  OrderCenterSortBy,
  OrderCenterStatusFilter,
  OrderCenterTodoCounts,
  OrderCenterTodoFilter,
  OrderCenterType,
} from '@/api/orderCenter'
import { getEstimatedDeliveryInfo } from '@/utils/customRecipe'

export type DatePresetKey = 'all' | 'today' | '7d' | '30d' | 'month'

export interface OrderCenterKpiCard {
  key: OrderCenterTodoFilter
  label: string
  count: number
  sub: string
  tone: 'primary' | 'warning' | 'danger' | 'info'
}

export interface SettlementBadgeInfo {
  label: string
  kind: 'self_use' | 'gift' | 'offline' | 'online' | 'none'
}

export interface ScheduleDisplayInfo {
  primary: string
  badge: string
  urgency: 'overdue' | 'soon' | 'ready' | 'info' | 'normal' | 'done'
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

export function formatLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** 列表统一时间格式：补零对齐到分钟（YYYY-MM-DD HH:mm），去掉秒数干扰 */
export function formatOrderCenterTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return `${formatLocalDateKey(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** 常用日期快捷项换算 */
export function buildDatePresetRange(
  preset: DatePresetKey,
  now: Date = new Date(),
): [string, string] | null {
  if (preset === 'all') return null
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const start = new Date(end.getTime())
  if (preset === '7d') {
    start.setDate(start.getDate() - 6)
  } else if (preset === '30d') {
    start.setDate(start.getDate() - 29)
  } else if (preset === 'month') {
    start.setDate(1)
  }
  return [formatLocalDateKey(start), formatLocalDateKey(end)]
}

/** 鲜食分装规格文案（优先多组分装 packagePlan，回落单组 packageCount × packageSpecG） */
export function formatPackageSpec(row: OrderCenterItem): string {
  if (Array.isArray(row.packagePlan) && row.packagePlan.length > 0) {
    return row.packagePlan
      .filter((g) => Number(g.packageCount) > 0 && Number(g.packageSpecG) > 0)
      .map((g) => `${g.packageCount}袋×${g.packageSpecG}g`)
      .join(' + ')
  }
  if (Number(row.packageCount) > 0 && Number(row.packageSpecG) > 0) {
    return `${row.packageCount}袋×${row.packageSpecG}g`
  }
  return ''
}

/** 列表「狗狗与订单内容」列的主副文案 */
export function formatOrderContent(row: OrderCenterItem): {
  title: string
  spec: string
} {
  if (row.type === 'FOOD') {
    const title =
      row.recipeName || (row.subtypeLabel ? `鲜食${row.subtypeLabel}` : '鲜食订单')
    const spec = formatPackageSpec(row)
    return { title, spec }
  }
  if (row.type === 'CUSTOM_RECIPE') {
    const qty = Number(row.recipeQuantity ?? 1) || 1
    const title = row.recipeName || '定制食谱方案'
    const parts: string[] = [`购买 ${qty} 份`]
    if (row.orderSource === 'ASSISTED') parts.push('代客下单')
    return { title, spec: parts.join(' · ') }
  }
  // SUPPLEMENT
  const title = row.supplementSummary || row.recipeName || '补剂分装订单'
  const parts: string[] = []
  if (Number(row.bagCount) > 0) parts.push(`共 ${row.bagCount} 袋`)
  if (row.recipeName && row.supplementSummary) parts.push(`关联：${row.recipeName}`)
  return { title, spec: parts.join(' · ') }
}

/** 结算方式标识（区分 内部自用 / 0元赠送 / 线下收款 / 微信实付） */
export function resolveSettlementBadge(row: OrderCenterItem): SettlementBadgeInfo {
  if (
    row.isSelfUse ||
    String(row.paymentMethod || '').toUpperCase() === 'SELF_USE' ||
    String(row.paymentChannel || '').toUpperCase() === 'SELF_USE'
  ) {
    return { label: '内部自用', kind: 'self_use' }
  }
  if (row.isGift) return { label: '0元赠送', kind: 'gift' }
  if (row.rawStatus === 'PENDING_PAYMENT') return { label: '待付款', kind: 'none' }
  if (row.type === 'CUSTOM_RECIPE') {
    const ch = String(row.paymentChannel || '').toUpperCase()
    if (ch && ch !== 'WECHAT_ONLINE') {
      return { label: '线下收款', kind: 'offline' }
    }
    if (row.orderSource === 'ASSISTED') {
      return { label: '线下收款', kind: 'offline' }
    }
    return { label: '微信实付', kind: 'online' }
  }
  const method = String(row.paymentMethod || '').toUpperCase()
  if (
    [
      'OFFLINE',
      'OFFLINE_WECHAT',
      'OFFLINE_ALIPAY',
      'OTHER',
      'ADMIN',
      'MANUAL',
      'CASH',
      'BANK_TRANSFER',
    ].includes(method)
  ) {
    return { label: '线下收款', kind: 'offline' }
  }
  if (method === 'RESHIP') {
    return { label: '免费补发', kind: 'gift' }
  }
  return { label: '微信实付', kind: 'online' }
}

/** 排期 / 交付节点展示（含食谱定制逾期红标与倒计时） */
export function resolveScheduleDisplay(
  row: OrderCenterItem,
  now: Date = new Date(),
): ScheduleDisplayInfo {
  const shortDate = (d: string | null | undefined) =>
    d && d.length >= 10 ? d.slice(5, 10) : d || ''

  if (row.type === 'CUSTOM_RECIPE') {
    const status = String(row.rawStatus || '').toUpperCase()
    if (status === 'CANCELLED') {
      return { primary: '—', badge: '', urgency: 'done' }
    }
    if (status === 'DELIVERED' || status === 'COMPLETED') {
      const doneDate = row.completedAt ? shortDate(row.completedAt) : ''
      return {
        primary: doneDate ? `${doneDate} 已交付` : '已交付',
        badge: '',
        urgency: 'done',
      }
    }
    const targetDate = row.estimatedDeliveryDate || row.scheduledDate
    if (!targetDate) {
      return { primary: '待排期', badge: '', urgency: 'normal' }
    }
    const info = getEstimatedDeliveryInfo(targetDate, status, now)
    if (info.overdue) {
      return {
        primary: `预计 ${shortDate(targetDate)}`,
        badge: info.text,
        urgency: 'overdue',
      }
    }
    const isSoon = info.remainingDays >= 0 && info.remainingDays <= 1 && Boolean(info.text)
    return {
      primary: `预计 ${shortDate(targetDate)}`,
      badge: info.text,
      urgency: isSoon ? 'soon' : 'normal',
    }
  }

  if (row.type === 'FOOD' || row.type === 'SUPPLEMENT') {
    const rawStatus = String(row.rawStatus || '').toUpperCase()
    const isTerminal = ['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(rawStatus)
    if (!isTerminal && (row.expectedShippingDate || row.shippingReadiness)) {
      const primary = row.expectedShippingDate
        ? `预计发货 ${shortDate(row.expectedShippingDate)}`
        : row.scheduledDate
          ? `${row.type === 'FOOD' ? '生产日' : '分装日'} ${shortDate(row.scheduledDate)}`
          : '待排期'

      if (row.isShippingOverdue) {
        const days = Number(row.shippingOverdueDays || 0)
        return {
          primary,
          badge: row.needsPackingConfirm
            ? `逾期${days > 0 ? ` ${days}天` : ''} · 待分装`
            : `逾期${days > 0 ? ` ${days}天` : ''}`,
          urgency: 'overdue',
        }
      }
      if (row.shippingReadiness === 'READY_TODAY') {
        return row.needsPackingConfirm
          ? { primary, badge: '今日待分装', urgency: 'soon' }
          : { primary, badge: '今日可发', urgency: 'ready' }
      }
      if (row.shippingReadiness === 'BLOCKED') {
        return {
          primary,
          badge: row.shippingBlockReason || '需处理',
          urgency: row.shippingBlockReason?.includes('缺口') ? 'soon' : 'overdue',
        }
      }
      if (row.shippingReadiness === 'UPCOMING') {
        return {
          primary,
          badge: row.shippingBlockReason || '',
          urgency: row.shippingBlockReason?.includes('冷冻') ? 'info' : 'normal',
        }
      }
    }
  }

  if (row.type === 'FOOD') {
    if (row.scheduledDate) {
      return {
        primary: `生产日 ${shortDate(row.scheduledDate)}`,
        badge: '',
        urgency: 'normal',
      }
    }
    if (row.subtypeLabel === '试吃装' && row.statusGroup === 'TO_SHIP') {
      return { primary: '现货直发', badge: '待发货', urgency: 'soon' }
    }
    return { primary: '—', badge: '', urgency: 'done' }
  }

  // SUPPLEMENT
  if (row.scheduledDate) {
    return {
      primary: `分装日 ${shortDate(row.scheduledDate)}`,
      badge: row.statusGroup === 'TO_SHIP' ? '待发货' : '',
      urgency: row.statusGroup === 'TO_SHIP' ? 'soon' : 'normal',
    }
  }
  return { primary: '—', badge: '', urgency: 'done' }
}

/** 按当前所选分类动态生成 4 张专属待办卡片 */
export function buildKpiCards(
  type: OrderCenterType | undefined,
  counts?: OrderCenterTodoCounts,
): OrderCenterKpiCard[] {
  const c = counts
  if (type === 'FOOD') {
    return [
      {
        key: 'FOOD_PAID',
        label: '待排产（已付款）',
        count: c?.food.paid ?? 0,
        sub: '新付款普通鲜食，待安排采购生产',
        tone: 'primary',
      },
      {
        key: 'FOOD_PRODUCING',
        label: '采购 / 生产中',
        count: c?.food.producing ?? 0,
        sub: '厨房正在备料或制作中',
        tone: 'primary',
      },
      {
        key: 'FOOD_TO_SHIP',
        label: '待发货',
        count: c?.food.toShip ?? 0,
        sub:
          c?.food.todayReadyToShip != null
            ? `其中今日可发 ${c.food.todayReadyToShip} 单（急冻 + 试吃）`
            : '急冻待发 + 试吃装现货',
        tone: 'warning',
      },
      {
        key: 'FOOD_AFTERSALE',
        label: '退款待审 / 售后中',
        count: c?.food.aftersale ?? 0,
        sub:
          (c?.food.needsRefundReview ?? 0) > 0
            ? `其中 ${c?.food.needsRefundReview} 笔退款待审批`
            : '无待审退款异常单',
        tone: 'danger',
      },
    ]
  }

  if (type === 'CUSTOM_RECIPE') {
    return [
      {
        key: 'CUSTOM_PAID',
        label: '待接单（已付款）',
        count: c?.custom.paid ?? 0,
        sub: '顾客已付款，待开始设计',
        tone: 'primary',
      },
      {
        key: 'CUSTOM_MAKING',
        label: '制作中',
        count: c?.custom.making ?? 0,
        sub: '营养师正在设计配餐方案',
        tone: 'primary',
      },
      {
        key: 'CUSTOM_URGENT',
        label: '已逾期 / 即将到期',
        count: c?.custom.urgent ?? 0,
        sub: `已逾期 ${c?.custom.overdue ?? 0} · 临期 ${c?.custom.soon ?? 0}`,
        tone: 'danger',
      },
      {
        key: 'CUSTOM_AFTERSALE',
        label: '售后待处理',
        count: c?.custom.aftersale ?? 0,
        sub: '改稿或退款申请未完结',
        tone: 'danger',
      },
    ]
  }

  if (type === 'SUPPLEMENT') {
    return [
      {
        key: 'SUPPLEMENT_TO_SHIP',
        label: '待发货',
        count: c?.supplement.toShip ?? 0,
        sub:
          c?.supplement.todayReadyToShip != null
            ? `其中今日可发 ${c.supplement.todayReadyToShip} 单`
            : '已付款可直接打标签发快递',
        tone: 'warning',
      },
      {
        key: 'SUPPLEMENT_UNPAID',
        label: '待付款 / 待确认收款',
        count: c?.supplement.unpaid ?? 0,
        sub: '未付款待跟进确认',
        tone: 'info',
      },
      {
        key: 'SUPPLEMENT_SHIPPED',
        label: '已发货在途',
        count: c?.supplement.shipped ?? 0,
        sub: '已寄出等待签收完成',
        tone: 'primary',
      },
      {
        key: 'SUPPLEMENT_AFTERSALE',
        label: '售后 / 退款单',
        count: c?.supplement.aftersale ?? 0,
        sub: '含进行中与历史售后记录',
        tone: 'danger',
      },
    ]
  }

  return [
    {
      key: 'ALL_TODO',
      label: '待接单 / 待排产',
      count: c?.all.todo ?? 0,
      sub: `鲜食待排产 ${c?.all.foodPaid ?? 0} · 定制待办 ${c?.all.customTodo ?? 0}`,
      tone: 'primary',
    },
    {
      key: 'ALL_URGENT',
      label: '即将到期 / 已逾期',
      count: c?.all.urgent ?? 0,
      sub: `定制 ${c?.all.customUrgent ?? 0} · 鲜食 ${c?.all.foodUrgent ?? 0} · 补剂 ${c?.all.supplementUrgent ?? 0}`,
      tone: 'danger',
    },
    {
      key: 'ALL_TO_SHIP',
      label: '待发货',
      count: c?.all.toShip ?? 0,
      sub:
        c?.all.todayReadyToShip != null
          ? `鲜食 ${c?.all.foodToShip ?? 0} · 补剂 ${c?.all.supplementToShip ?? 0}（今日可发 ${c.all.todayReadyToShip}）`
          : `鲜食 ${c?.all.foodToShip ?? 0} · 补剂 ${c?.all.supplementToShip ?? 0}`,
      tone: 'warning',
    },
    {
      key: 'ALL_AFTERSALE',
      label: '售后 / 待审退款',
      count: c?.all.aftersale ?? 0,
      sub:
        (c?.all.needsRefundReview ?? 0) > 0
          ? `含 ${c?.all.needsRefundReview} 笔鲜食退款待审`
          : '三类未完结售后汇总',
      tone: 'danger',
    },
  ]
}

const VALID_TYPES = new Set<string>(['FOOD', 'CUSTOM_RECIPE', 'SUPPLEMENT'])
const VALID_SORTS = new Set<string>(['created_desc', 'schedule_asc'])
const VALID_SELF_USE_SCOPES = new Set<string>(['ALL', 'PAID_ONLY', 'SELF_USE_ONLY'])

/** 从 URL query 恢复筛选状态（返回页面时自动还原位置与条件） */
export function parseOrderCenterQuery(routeQuery: LocationQuery): {
  query: OrderCenterQuery
  dateRange: [string, string] | null
} {
  const rawType = String(routeQuery.type || '')
  const type = VALID_TYPES.has(rawType) ? (rawType as OrderCenterType) : undefined
  const rawSort = String(routeQuery.sortBy || '')
  const sortBy: OrderCenterSortBy = VALID_SORTS.has(rawSort)
    ? (rawSort as OrderCenterSortBy)
    : 'created_desc'
  const rawDateField = String(routeQuery.dateField || '')
  const dateField: 'created' | 'packing' =
    type === 'SUPPLEMENT' && rawDateField === 'packing' ? 'packing' : 'created'

  const dateFrom = String(routeQuery.dateFrom || '').trim()
  const dateTo = String(routeQuery.dateTo || '').trim()
  const dateRange: [string, string] | null =
    dateFrom && dateTo ? [dateFrom, dateTo] : null

  const page = Math.max(1, Number(routeQuery.page) || 1)
  const pageSizeRaw = Number(routeQuery.pageSize) || 20
  const pageSize = [20, 50, 100].includes(pageSizeRaw) ? pageSizeRaw : 20

  const rawSelfUseScope = String(routeQuery.selfUseScope || '').toUpperCase()
  const selfUseScope: OrderCenterSelfUseScope = VALID_SELF_USE_SCOPES.has(rawSelfUseScope)
    ? (rawSelfUseScope as OrderCenterSelfUseScope)
    : 'ALL'

  return {
    query: {
      type,
      status: (String(routeQuery.status || '').trim() || undefined) as
        | OrderCenterStatusFilter
        | undefined,
      dateField,
      keyword: String(routeQuery.keyword || '').trim(),
      aftersale: String(routeQuery.aftersale || '') === '1',
      gift: type === 'CUSTOM_RECIPE' && String(routeQuery.gift || '') === '1',
      hideInternal: String(routeQuery.hideInternal || '') === '1',
      readyToShipToday: String(routeQuery.readyToShipToday || '') === '1',
      selfUseScope,
      sortBy,
      todoFilter: (String(routeQuery.todoFilter || '').trim() || undefined) as
        | OrderCenterTodoFilter
        | undefined,
      page,
      pageSize,
    },
    dateRange,
  }
}

/** 将当前筛选状态序列化回 URL query（只保留非默认值，保持地址栏干净） */
export function serializeOrderCenterQuery(
  query: OrderCenterQuery,
  dateRange: [string, string] | null,
): Record<string, string> {
  const out: Record<string, string> = {}
  if (query.type) out.type = query.type
  if (query.status) out.status = query.status
  if (query.todoFilter) out.todoFilter = query.todoFilter
  if (dateRange?.[0] && dateRange?.[1]) {
    out.dateFrom = dateRange[0]
    out.dateTo = dateRange[1]
  }
  if (query.type === 'SUPPLEMENT' && query.dateField === 'packing') {
    out.dateField = 'packing'
  }
  if (query.keyword?.trim()) out.keyword = query.keyword.trim()
  if (query.aftersale) out.aftersale = '1'
  if (query.hideInternal) out.hideInternal = '1'
  if (query.readyToShipToday) out.readyToShipToday = '1'
  if (query.selfUseScope && query.selfUseScope !== 'ALL') {
    out.selfUseScope = query.selfUseScope
  }
  if (query.type === 'CUSTOM_RECIPE' && query.gift) out.gift = '1'
  if (query.sortBy && query.sortBy !== 'created_desc') out.sortBy = query.sortBy
  if ((query.page ?? 1) > 1) out.page = String(query.page)
  if ((query.pageSize ?? 20) !== 20) out.pageSize = String(query.pageSize)
  return out
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '')
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

/** 导出当前筛选列表为带 UTF-8 BOM 的 CSV（Excel 打开不乱码） */
export function buildOrderCenterCsv(items: OrderCenterItem[]): string {
  const headers = [
    '类型',
    '订单号',
    '狗狗名',
    '订单内容',
    '规格/说明',
    '顾客姓名',
    '手机号',
    '状态',
    '售后/退款标记',
    '原价(元)',
    '已退(元)',
    '实收(元)',
    '结算方式',
    '排期/交付节点',
    '下单时间',
  ]
  const typeText = (t: OrderCenterType) =>
    t === 'FOOD' ? '鲜食' : t === 'CUSTOM_RECIPE' ? '食谱定制' : '补剂'

  const lines = [headers.map(escapeCsvCell).join(',')]
  for (const row of items) {
    const content = formatOrderContent(row)
    const settlement = resolveSettlementBadge(row)
    const schedule = resolveScheduleDisplay(row)
    const flags: string[] = []
    if (row.needsRefundReview) flags.push('退款待审核')
    if (row.hasOpenAftersale && row.aftersaleLabel) flags.push(row.aftersaleLabel)
    if (row.refundState === 'FULL') flags.push('已全额退款')
    else if (row.refundState === 'PARTIAL') flags.push('部分退款')

    lines.push(
      [
        typeText(row.type),
        row.orderNo,
        row.dogName || '',
        content.title,
        content.spec,
        row.customerName || '',
        row.customerPhone || '',
        row.stageLabel || row.statusLabel,
        flags.join(' / '),
        row.amountTotal === null ? '' : Number(row.amountTotal).toFixed(2),
        row.amountTotal === null ? '' : Number(row.refundAmount ?? 0).toFixed(2),
        row.netAmount === null || row.netAmount === undefined
          ? row.amountTotal === null
            ? ''
            : Number(row.amountTotal).toFixed(2)
          : Number(row.netAmount).toFixed(2),
        settlement.label,
        schedule.badge ? `${schedule.primary} (${schedule.badge})` : schedule.primary,
        formatOrderCenterTime(row.createdAt),
      ]
        .map(escapeCsvCell)
        .join(','),
    )
  }
  return `\uFEFF${lines.join('\r\n')}`
}
