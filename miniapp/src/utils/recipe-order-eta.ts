import {
  addDaysToDateText,
  earliestCustomerProductionDate,
  shanghaiTodayText,
} from './date'

export interface OrderEtaInfo {
  earliestProductionDate: string
  isTodayProduction: boolean
  leadText: string
  deliveryRangeText: string
}

function parseMonthDay(dateText: string): { month: number; day: number } | null {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(dateText)
  if (!match) return null
  return {
    month: Number(match[1]),
    day: Number(match[2]),
  }
}

/**
 * 格式化预计送达日期区间，保持与下单结算页（checkout）完全一致的口径：
 *   - 每天早上 6 点前可约当天制作，6 点起最早次日制作（按上海时区）
 *   - 制作完成需急冻 24 小时后发货（制作日 + 1 天）
 *   - 顺丰冷链 1–2 日送达（发货日 + 1 天 ～ + 2 天）
 */
export function formatDeliveryDateRangeText(
  startDateText: string,
  endDateText: string,
): string {
  const start = parseMonthDay(startDateText)
  const end = parseMonthDay(endDateText)
  if (!start || !end) return ''
  if (start.month === end.month) {
    return `${start.month}月${start.day}日–${end.day}日`
  }
  return `${start.month}月${start.day}日–${end.month}月${end.day}日`
}

export function computeOrderEtaInfo(now: Date = new Date()): OrderEtaInfo {
  const today = shanghaiTodayText(now)
  const earliest = earliestCustomerProductionDate(now)
  const isTodayProduction = earliest === today
  const shippingDate = addDaysToDateText(earliest, 1)
  const deliveryStart = addDaysToDateText(shippingDate, 1)
  const deliveryEnd = addDaysToDateText(shippingDate, 2)

  return {
    earliestProductionDate: earliest,
    isTodayProduction,
    leadText: isTodayProduction ? '最快今日现做' : '最快明日现做',
    deliveryRangeText: formatDeliveryDateRangeText(deliveryStart, deliveryEnd),
  }
}
