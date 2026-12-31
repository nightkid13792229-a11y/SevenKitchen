/**
 * 手机系统日历一键提醒工具（2026-12-11 看病/体检合并升级；2026-12-15 精准截止日防多喂药升级）。
 *
 * 严格遵循防多喂药底线：
 *   1. 用药重复日历严格锚定至「疗程最后一天（startDate + days - 1）的 23:59:59」自动停止，
 *      5 天药绝不会响成 6 天，中途补设也绝不会往后多顺延几天；
 *   2. 仅支持微信日历精准表达的每日 1 / 2 / 3 次（绝不提供易误响成每天的隔日重复）；
 *   3. 放开长疗程天数上限至 365 天，已结束疗程友好拦截不再写入；
 *   4. 复诊 / 复查同步复用 `resolvePhoneCalendarTiming` 写入准确提醒。
 */
import { resolvePhoneCalendarTiming } from './vaccine-reminder'
import { trackTelemetryEvent } from './telemetry'

declare const wx: any

const BEIJING_OFFSET_MS = 8 * 3600 * 1000
const CANCEL_ERR_REGEX = /cancel/i
const DATE_TEXT_RE = /^\d{4}-\d{2}-\d{2}$/

function toBeijingDateText(ms: number): string {
  const bj = new Date(ms + BEIJING_OFFSET_MS)
  const y = bj.getUTCFullYear()
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0')
  const d = String(bj.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function addDaysToDateText(dateText: string, delta: number): string {
  const [y, m, d] = dateText.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function beijingDateTimeToUnixSec(
  dateText: string,
  hour: number,
  minute = 0,
  second = 0,
): number {
  const [y, m, d] = dateText.split('-').map(Number)
  return Math.floor(Date.UTC(y, m - 1, d, hour - 8, minute, second) / 1000)
}

export function parseClockText(clockText: string): { hour: number; minute: number } {
  const match = String(clockText || '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/)
  if (!match) return { hour: 9, minute: 0 }
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

export interface MedicationCalendarTimingResult {
  startTime: number
  endTime: number
  repeatEndTime: number
  startDate: string
  endDate: string
  firstRingDate: string
  expired: boolean
  isSingleOccurrence: boolean
  toastText: string
}

/**
 * 计算用药日历的精准起止时间戳：
 *   - 兼容老签名 `resolveMedicationCalendarTiming(startHour, days, nowMs)`
 *   - 支持新选项 `{ startHour, startMinute, days, startDate, nowMs }`
 *   - 严格保证 `endDate = startDate + (days - 1)`，`repeatEndTime` 锚定到 `endDate 23:59:59`（绝不多响一天）
 */
export function resolveMedicationCalendarTiming(
  startHourOrOptions:
    | number
    | {
        startHour?: number
        startMinute?: number
        days?: number
        startDate?: string | null
        nowMs?: number
      } = 9,
  daysArg = 7,
  nowMsArg: number = Date.now(),
): MedicationCalendarTimingResult {
  const opts =
    typeof startHourOrOptions === 'object' && startHourOrOptions !== null
      ? startHourOrOptions
      : { startHour: startHourOrOptions, startMinute: 0, days: daysArg, nowMs: nowMsArg }

  const nowMs = opts.nowMs ?? Date.now()
  const nowSec = Math.floor(nowMs / 1000)
  const todayText = toBeijingDateText(nowMs)
  const startHour = Math.max(0, Math.min(23, Math.floor(opts.startHour ?? 9)))
  const startMinute = Math.max(0, Math.min(59, Math.floor(opts.startMinute ?? 0)))
  const safeDays = Math.max(1, Math.min(365, Math.round(opts.days ?? 7)))

  const explicitStart =
    opts.startDate && DATE_TEXT_RE.test(String(opts.startDate).slice(0, 10))
      ? String(opts.startDate).slice(0, 10)
      : ''

  // 无显式起始日且今日钟点已过时，从明天作为第 1 天计算，确保整段疗程天数完整且不越界
  const todayClockSec = beijingDateTimeToUnixSec(todayText, startHour, startMinute, 0)
  const todayClockPassed = nowSec >= todayClockSec
  const startDate = explicitStart || (todayClockPassed ? addDaysToDateText(todayText, 1) : todayText)
  const endDate = addDaysToDateText(startDate, safeDays - 1)
  const repeatEndTime = beijingDateTimeToUnixSec(endDate, 23, 59, 59)

  // 决定第一次响铃的日期：不早于 startDate，不早于今天；若今天钟点已过则顺延至明天
  let firstRingDate = startDate > todayText ? startDate : todayText
  if (firstRingDate === todayText && todayClockPassed) {
    firstRingDate = addDaysToDateText(todayText, 1)
  }

  const clockLabel = `${String(startHour).padStart(2, '0')}:${String(startMinute).padStart(2, '0')}`
  const endShort = endDate.slice(5)

  if (firstRingDate > endDate) {
    return {
      startTime: todayClockSec,
      endTime: todayClockSec + 900,
      repeatEndTime,
      startDate,
      endDate,
      firstRingDate,
      expired: true,
      isSingleOccurrence: false,
      toastText: `该用药疗程已于 ${endShort} 结束，无需再添加提醒`,
    }
  }

  const startTime = beijingDateTimeToUnixSec(firstRingDate, startHour, startMinute, 0)
  const isSingleOccurrence = firstRingDate === endDate
  const startPrefix =
    firstRingDate === todayText
      ? '今日起'
      : firstRingDate === addDaysToDateText(todayText, 1)
        ? '明日起'
        : `${firstRingDate.slice(5)} 起`

  return {
    startTime,
    endTime: startTime + 900,
    repeatEndTime,
    startDate,
    endDate,
    firstRingDate,
    expired: false,
    isSingleOccurrence,
    toastText: isSingleOccurrence
      ? `已写入手机日历（${firstRingDate.slice(5)} ${clockLabel} 响铃，当日疗程结束）`
      : `已写入手机日历（${startPrefix}每天 ${clockLabel}，${endShort} 停）`,
  }
}

export async function addMedicationPhoneCalendar(options: {
  dogName?: string
  medicationName: string
  startHour?: number
  startMinute?: number
  days?: number
  startDate?: string | null
  nowMs?: number
  silentSuccessToast?: boolean
}): Promise<boolean> {
  const medName = String(options.medicationName || '').trim()
  if (!medName) {
    uni.showToast({ title: '请先填写药名再添加提醒', icon: 'none' })
    return false
  }

  const timing = resolveMedicationCalendarTiming({
    startHour: options.startHour ?? 9,
    startMinute: options.startMinute ?? 0,
    days: options.days ?? 7,
    startDate: options.startDate,
    nowMs: options.nowMs,
  })
  if (timing.expired) {
    uni.showToast({ title: timing.toastText, icon: 'none', duration: 2600 })
    return false
  }

  const wxApi = typeof wx !== 'undefined' ? (wx as any) : null
  const canRepeat = typeof wxApi?.addPhoneRepeatCalendar === 'function'
  const canSingle = typeof wxApi?.addPhoneCalendar === 'function'
  if (!canRepeat && !canSingle) {
    uni.showToast({ title: '当前环境不支持写入系统日历，请在手机微信内操作', icon: 'none' })
    return false
  }

  const dogPrefix = options.dogName ? `${options.dogName} · ` : ''
  const title = `${dogPrefix}喂药提醒：${medName}`
  const description = `七分厨健康档案提醒：疗程 ${timing.startDate} 至 ${timing.endDate}（到期自动停止）`

  return new Promise((resolve) => {
    const finishSuccess = (msg: string) => {
      trackTelemetryEvent({
        eventType: 'NOTIFICATION_AUTH',
        eventName: 'phone_calendar_result',
        funnelKey: 'notification',
        properties: { kind: 'medication', result: 'success' },
      })
      if (!options.silentSuccessToast) {
        uni.showToast({ title: msg, icon: 'none', duration: 2400 })
      }
      resolve(true)
    }

    const reportMedicationFail = (isCancel: boolean) => {
      trackTelemetryEvent({
        eventType: 'NOTIFICATION_AUTH',
        eventName: 'phone_calendar_result',
        funnelKey: 'notification',
        properties: { kind: 'medication', result: isCancel ? 'cancel' : 'error' },
      })
    }

    if (canRepeat && !timing.isSingleOccurrence) {
      wxApi.addPhoneRepeatCalendar({
        title,
        startTime: timing.startTime,
        endTime: timing.endTime,
        repeatInterval: 'day',
        repeatEndTime: timing.repeatEndTime,
        alarm: true,
        alarmOffset: 0,
        description,
        success: () => finishSuccess(timing.toastText),
        fail: (err: any) => {
          const msg = String(err?.errMsg || '')
          if (CANCEL_ERR_REGEX.test(msg)) {
            reportMedicationFail(true)
            resolve(false)
            return
          }
          if (canSingle) {
            wxApi.addPhoneCalendar({
              title,
              startTime: timing.startTime,
              endTime: timing.endTime,
              alarm: true,
              alarmOffset: 0,
              description,
              success: () => finishSuccess('已添加首日喂药日历提醒'),
              fail: (singleErr: any) => {
                const isSingleCancel = CANCEL_ERR_REGEX.test(String(singleErr?.errMsg || ''))
                reportMedicationFail(isSingleCancel)
                if (!isSingleCancel) {
                  uni.showToast({ title: '写入日历失败，请检查日历权限', icon: 'none' })
                }
                resolve(false)
              },
            })
            return
          }
          reportMedicationFail(false)
          uni.showToast({ title: '写入日历失败，请检查日历权限', icon: 'none' })
          resolve(false)
        },
      })
      return
    }

    wxApi.addPhoneCalendar({
      title,
      startTime: timing.startTime,
      endTime: timing.endTime,
      alarm: true,
      alarmOffset: 0,
      description,
      success: () => finishSuccess(timing.toastText),
      fail: (err: any) => {
        const isCancel = CANCEL_ERR_REGEX.test(String(err?.errMsg || ''))
        reportMedicationFail(isCancel)
        if (!isCancel) {
          uni.showToast({ title: '写入日历失败，请检查日历权限', icon: 'none' })
        }
        resolve(false)
      },
    })
  })
}

/**
 * 按每日 1/2/3 个响铃钟点顺序写入手机日历（微信接口每次只支持写一个钟点，多钟点清晰引导）。
 */
export async function addMedicationScheduleToPhoneCalendar(options: {
  dogName?: string
  medicationName: string
  times: string[]
  days?: number
  startDate?: string | null
  nowMs?: number
}): Promise<{ addedCount: number; totalCount: number }> {
  const validTimes = (options.times || [])
    .map((t) => String(t || '').trim())
    .filter((t) => /^([01]?\d|2[0-3]):([0-5]\d)$/.test(t))
    .slice(0, 3)
  const slots = validTimes.length > 0 ? validTimes : ['09:00']
  let addedCount = 0

  for (let i = 0; i < slots.length; i += 1) {
    const { hour, minute } = parseClockText(slots[i])
    const ok = await addMedicationPhoneCalendar({
      dogName: options.dogName,
      medicationName: options.medicationName,
      startHour: hour,
      startMinute: minute,
      days: options.days,
      startDate: options.startDate,
      nowMs: options.nowMs,
      silentSuccessToast: slots.length > 1,
    })
    if (!ok) break
    addedCount += 1
    if (slots.length > 1 && i < slots.length - 1) {
      uni.showToast({
        title: `已添加第 ${i + 1}/${slots.length} 个（${slots[i]}），继续添加 ${slots[i + 1]}`,
        icon: 'none',
        duration: 1800,
      })
    }
  }

  if (slots.length > 1 && addedCount > 0) {
    const endTiming = resolveMedicationCalendarTiming({
      startHour: parseClockText(slots[0]).hour,
      startMinute: parseClockText(slots[0]).minute,
      days: options.days,
      startDate: options.startDate,
      nowMs: options.nowMs,
    })
    uni.showToast({
      title:
        addedCount === slots.length
          ? `已写入 ${addedCount} 个用药闹钟，${endTiming.endDate.slice(5)} 自动停止`
          : `已写入 ${addedCount}/${slots.length} 个用药闹钟`,
      icon: 'none',
      duration: 2400,
    })
  }

  return { addedCount, totalCount: slots.length }
}

export async function addFollowUpPhoneCalendar(options: {
  dogName?: string
  followUpDate: string
  diagnosis?: string
  hospitalName?: string
  kind?: 'medical' | 'checkup'
  nowMs?: number
}): Promise<boolean> {
  const isCheckup = options.kind === 'checkup'
  const noun = isCheckup ? '复查' : '复诊'
  const timing = resolvePhoneCalendarTiming(options.followUpDate, options.nowMs)
  if (!timing) {
    uni.showToast({ title: `${noun}日期格式无效，无法加入日历`, icon: 'none' })
    return false
  }

  const wxApi = typeof wx !== 'undefined' ? (wx as any) : null
  if (typeof wxApi?.addPhoneCalendar !== 'function') {
    uni.showToast({ title: '当前环境不支持写入系统日历，请在手机微信内操作', icon: 'none' })
    return false
  }

  const dogPrefix = options.dogName ? `${options.dogName} · ` : ''
  const title = `${dogPrefix}${noun}提醒${options.diagnosis ? `（${options.diagnosis}）` : ''}`
  const details = [
    options.hospitalName ? `医院/机构：${options.hospitalName}` : '',
    options.diagnosis ? `${isCheckup ? '检查结论' : '上次诊断'}：${options.diagnosis}` : '',
    `预约${noun}日期：${options.followUpDate}`,
  ].filter(Boolean).join('\n')

  return new Promise((resolve) => {
    wxApi.addPhoneCalendar({
      title,
      startTime: timing.startTime,
      endTime: timing.startTime + 3600,
      alarm: true,
      alarmOffset: timing.alarmOffset,
      description: details,
      success: () => {
        trackTelemetryEvent({
          eventType: 'NOTIFICATION_AUTH',
          eventName: 'phone_calendar_result',
          funnelKey: 'notification',
          properties: { kind: isCheckup ? 'checkup' : 'medical', result: 'success' },
        })
        uni.showToast({ title: timing.toastText, icon: 'none' })
        resolve(true)
      },
      fail: (err: any) => {
        const isCancel = CANCEL_ERR_REGEX.test(String(err?.errMsg || ''))
        trackTelemetryEvent({
          eventType: 'NOTIFICATION_AUTH',
          eventName: 'phone_calendar_result',
          funnelKey: 'notification',
          properties: {
            kind: isCheckup ? 'checkup' : 'medical',
            result: isCancel ? 'cancel' : 'error',
          },
        })
        if (!isCancel) {
          uni.showToast({ title: '写入日历失败，请检查日历权限', icon: 'none' })
        }
        resolve(false)
      },
    })
  })
}
