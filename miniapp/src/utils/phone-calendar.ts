/**
 * 手机系统日历一键提醒工具（2026-12-11 看病/体检合并升级）。
 *
 * 复用系统日历能力，给两类低负担场景提供提醒：
 *   1. 用药：仅记药名，支持每天响铃（`wx.addPhoneRepeatCalendar`，不支持时降级单次）
 *   2. 复诊：复用 `resolvePhoneCalendarTiming` 顺延/提前逻辑写入带响铃的复诊日程
 */
import { resolvePhoneCalendarTiming } from './vaccine-reminder'

declare const wx: any

const BEIJING_OFFSET_MS = 8 * 3600 * 1000
const CANCEL_ERR_REGEX = /cancel/i

export function resolveMedicationCalendarTiming(
  startHour = 9,
  days = 7,
  nowMs: number = Date.now(),
): {
  startTime: number
  endTime: number
  repeatEndTime: number
  toastText: string
} {
  const bjNow = new Date(nowMs + BEIJING_OFFSET_MS)
  const currentHour = bjNow.getUTCHours()
  let targetUtcMs = Date.UTC(
    bjNow.getUTCFullYear(),
    bjNow.getUTCMonth(),
    bjNow.getUTCDate(),
    startHour - 8,
    0,
    0,
  )
  const dayShifted = currentHour >= startHour
  if (dayShifted) {
    targetUtcMs += 86400 * 1000
  }
  const safeDays = Math.max(1, Math.min(30, Math.round(days)))
  const startTime = Math.floor(targetUtcMs / 1000)
  return {
    startTime,
    endTime: startTime + 900,
    repeatEndTime: startTime + safeDays * 86400,
    toastText: dayShifted
      ? `已写入手机日历（明日起每天 ${String(startHour).padStart(2, '0')}:00 响铃）`
      : `已写入手机日历（今日起每天 ${String(startHour).padStart(2, '0')}:00 响铃）`,
  }
}

export async function addMedicationPhoneCalendar(options: {
  dogName?: string
  medicationName: string
  startHour?: number
  days?: number
  nowMs?: number
}): Promise<boolean> {
  const medName = String(options.medicationName || '').trim()
  if (!medName) {
    uni.showToast({ title: '请先填写药名再添加提醒', icon: 'none' })
    return false
  }

  const wxApi = typeof wx !== 'undefined' ? (wx as any) : null
  const canRepeat = typeof wxApi?.addPhoneRepeatCalendar === 'function'
  const canSingle = typeof wxApi?.addPhoneCalendar === 'function'
  if (!canRepeat && !canSingle) {
    uni.showToast({ title: '当前环境不支持写入系统日历，请在手机微信内操作', icon: 'none' })
    return false
  }

  const timing = resolveMedicationCalendarTiming(
    options.startHour ?? 9,
    options.days ?? 7,
    options.nowMs,
  )
  const dogPrefix = options.dogName ? `${options.dogName} · ` : ''
  const title = `${dogPrefix}喂药提醒：${medName}`
  const description = '七分厨健康档案提醒：请按医生嘱咐或药袋说明给狗狗喂药'

  return new Promise((resolve) => {
    if (canRepeat) {
      wxApi.addPhoneRepeatCalendar({
        title,
        startTime: timing.startTime,
        endTime: timing.endTime,
        repeatInterval: 'day',
        repeatEndTime: timing.repeatEndTime,
        alarm: true,
        alarmOffset: 0,
        description,
        success: () => {
          uni.showToast({ title: timing.toastText, icon: 'none' })
          resolve(true)
        },
        fail: (err: any) => {
          const msg = String(err?.errMsg || '')
          if (CANCEL_ERR_REGEX.test(msg)) {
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
              success: () => {
                uni.showToast({ title: '已添加首日喂药日历提醒', icon: 'none' })
                resolve(true)
              },
              fail: () => {
                uni.showToast({ title: '写入日历失败，请检查日历权限', icon: 'none' })
                resolve(false)
              },
            })
            return
          }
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
      success: () => {
        uni.showToast({ title: '已添加喂药日历提醒', icon: 'none' })
        resolve(true)
      },
      fail: (err: any) => {
        if (!CANCEL_ERR_REGEX.test(String(err?.errMsg || ''))) {
          uni.showToast({ title: '写入日历失败，请检查日历权限', icon: 'none' })
        }
        resolve(false)
      },
    })
  })
}

export async function addFollowUpPhoneCalendar(options: {
  dogName?: string
  followUpDate: string
  diagnosis?: string
  hospitalName?: string
  nowMs?: number
}): Promise<boolean> {
  const timing = resolvePhoneCalendarTiming(options.followUpDate, options.nowMs)
  if (!timing) {
    uni.showToast({ title: '复诊日期格式无效，无法加入日历', icon: 'none' })
    return false
  }

  const wxApi = typeof wx !== 'undefined' ? (wx as any) : null
  if (typeof wxApi?.addPhoneCalendar !== 'function') {
    uni.showToast({ title: '当前环境不支持写入系统日历，请在手机微信内操作', icon: 'none' })
    return false
  }

  const dogPrefix = options.dogName ? `${options.dogName} · ` : ''
  const title = `${dogPrefix}复诊提醒${options.diagnosis ? `（${options.diagnosis}）` : ''}`
  const details = [
    options.hospitalName ? `就诊医院：${options.hospitalName}` : '',
    options.diagnosis ? `上次诊断：${options.diagnosis}` : '',
    `预约复诊日期：${options.followUpDate}`,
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
        uni.showToast({ title: timing.toastText, icon: 'none' })
        resolve(true)
      },
      fail: (err: any) => {
        if (!CANCEL_ERR_REGEX.test(String(err?.errMsg || ''))) {
          uni.showToast({ title: '写入日历失败，请检查日历权限', icon: 'none' })
        }
        resolve(false)
      },
    })
  })
}
