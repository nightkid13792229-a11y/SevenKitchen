import { vaccineApi } from '../api/vaccines'
import { fetchVaccineFeatureFlag } from './vaccine-feature'
import type {
  DogVaccineReminderSummary,
  VaccineReminderSummaryResponse,
  VaccineStep,
} from '../domain/vaccine/types'
import { dateParts } from '../domain/vaccine/status'

const DAY_SECONDS = 24 * 3600

/**
 * 按总开关受控拉取疫苗提醒摘要：
 * - 开关关闭时不发任何疫苗接口请求（守住紧急开关口径）；
 * - 失败时静默回 null，不影响首页/概览/健康页主流程。
 */
export async function fetchVaccineReminderSummaryIfEnabled(
  enabled: boolean,
): Promise<VaccineReminderSummaryResponse | null> {
  if (!enabled) return null
  try {
    const res = await vaccineApi.reminderSummary()
    return res?.data?.enabled ? res.data : null
  } catch {
    return null
  }
}

/**
 * 先问总开关再拉提醒摘要（供首页、爱犬概览页等自身未维护开关状态的页面调用）：
 * 紧急关闭疫苗板块时，保证首页和概览页零疫苗提醒请求。
 */
export async function fetchVaccineReminderSummaryWithFeatureCheck(): Promise<VaccineReminderSummaryResponse | null> {
  const flag = await fetchVaccineFeatureFlag()
  return fetchVaccineReminderSummaryIfEnabled(flag.enabled)
}

/** 取某只狗的提醒摘要项（不存在回 null） */
export function findDogVaccineReminder(
  summary: VaccineReminderSummaryResponse | null | undefined,
  dogId: string,
): DogVaccineReminderSummary | null {
  if (!summary?.enabled || !dogId) return null
  return (summary.dogs || []).find((item) => item.dogId === dogId) || null
}

/** 计算写入手机日历的起止时间与提前提醒秒数（已逾期/过去的日期自动顺延到明天上午9点，避免日历不响） */
export function resolvePhoneCalendarTiming(
  targetDate: string,
  nowMs: number = Date.now(),
): { startTime: number; endTime: number; alarmOffset: number; toastText: string } | null {
  const parts = dateParts(targetDate)
  if (!parts.y) return null

  const plannedStartMs = Date.UTC(
    Number(parts.y),
    Number(parts.m) - 1,
    Number(parts.d),
    1, // UTC 01:00 = 北京时间 09:00
    0,
    0,
  )

  // 若目标时间早于当前时刻（如已逾期多日/去年旧窗口），改设到明天北京时间 09:00 并提前 1 小时提醒
  if (plannedStartMs <= nowMs) {
    const bjNow = new Date(nowMs + 8 * 3600 * 1000)
    const tomorrowStartMs = Date.UTC(
      bjNow.getUTCFullYear(),
      bjNow.getUTCMonth(),
      bjNow.getUTCDate() + 1,
      1, // UTC 01:00 = 北京时间 09:00
      0,
      0,
    )
    const startTime = Math.floor(tomorrowStartMs / 1000)
    return {
      startTime,
      endTime: startTime + 3600,
      alarmOffset: 3600,
      toastText: '已加入手机日历（明天上午9点提醒）',
    }
  }

  const startTime = Math.floor(plannedStartMs / 1000)
  const secondsUntil = Math.floor((plannedStartMs - nowMs) / 1000)
  if (secondsUntil >= 3 * DAY_SECONDS) {
    return {
      startTime,
      endTime: startTime + 3600,
      alarmOffset: 3 * DAY_SECONDS,
      toastText: '已加入手机日历（提前3天提醒）',
    }
  }

  return {
    startTime,
    endTime: startTime + 3600,
    alarmOffset: Math.min(3600, Math.max(0, secondsUntil)),
    toastText: '已加入手机日历（当天上午9点提醒）',
  }
}

/**
 * 一键把下一针加进手机系统日历（微信原生 wx.addPhoneCalendar）。
 * 适合 1 年狂犬 / 3 年核心等长周期提醒，不受微信一次性订阅配额限制。
 */
export function addVaccineToPhoneCalendar(input: {
  dogName: string
  step: VaccineStep
}): Promise<boolean> {
  return new Promise((resolve) => {
    const wxApi = (globalThis as any).wx || (uni as any)
    if (typeof wxApi?.addPhoneCalendar !== 'function') {
      uni.showToast({
        title: '请在手机微信里点击添加到日历',
        icon: 'none',
      })
      resolve(false)
      return
    }

    const targetDate = input.step.titer?.nextReviewAt || input.step.windowStart
    const timing = resolvePhoneCalendarTiming(targetDate)
    if (!timing) {
      uni.showToast({ title: '暂无可添加的接种日期', icon: 'none' })
      resolve(false)
      return
    }

    const { startTime, endTime, alarmOffset, toastText } = timing

    const petName = input.dogName ? `${input.dogName}` : '狗狗'
    const kindName = input.step.kindShort || input.step.kindLabel || '疫苗'
    const title = input.step.titer
      ? `带${petName}复查${kindName}抗体`
      : `带${petName}打${kindName}`
    const dateRange =
      input.step.windowStart &&
      input.step.windowEnd &&
      input.step.windowStart !== input.step.windowEnd
        ? `${input.step.windowStart} ~ ${input.step.windowEnd}`
        : input.step.windowStart || input.step.windowEnd
    const descParts = [
      dateRange ? `建议时间：${dateRange}` : '',
      input.step.products?.length
        ? `常见参考：${input.step.products.join('、')}`
        : '',
      input.step.combo
        ? `省一趟提示：可与${input.step.combo.withLabel}一针合打`
        : '',
      '来自七号厨房健康档案',
    ].filter(Boolean)

    wxApi.addPhoneCalendar({
      title,
      startTime,
      endTime,
      description: descParts.join('\n'),
      alarm: true,
      alarmOffset,
      success: () => {
        uni.showToast({ title: toastText, icon: 'none' })
        resolve(true)
      },
      fail: (err: any) => {
        const msg = String(err?.errMsg || '')
        if (msg.includes('cancel')) {
          resolve(false)
          return
        }
        uni.showToast({ title: '未能写入手机日历，请检查日历权限', icon: 'none' })
        resolve(false)
      },
    })
  })
}

/**
 * 发起微信订阅消息授权（必须在用户点击事件内同步调用，不可先 await 再调用）。
 * 授权成功后通知后端把该狗的提醒配额 +1。
 */
export function requestVaccineSubscribe(input: {
  dogId: string
  templateId: string | null | undefined
  silent?: boolean
}): Promise<{ accepted: boolean; remainingQuota?: number }> {
  return new Promise((resolve) => {
    const templateId = String(input.templateId || '').trim()
    if (!templateId || !input.dogId) {
      if (!input.silent) {
        uni.showToast({
          title: '暂未开通微信推送，站内到期提醒默认已开启（可在消息中心查看）',
          icon: 'none',
        })
      }
      resolve({ accepted: false })
      return
    }

    const requestSubscribe = (uni as any).requestSubscribeMessage
    if (typeof requestSubscribe !== 'function') {
      if (!input.silent) {
        uni.showToast({ title: '当前环境不支持微信订阅，站内提醒默认已开启', icon: 'none' })
      }
      resolve({ accepted: false })
      return
    }

    requestSubscribe({
      tmplIds: [templateId],
      success: async (res: Record<string, string>) => {
        const accepted = res?.[templateId] === 'accept'
        try {
          const saved = await vaccineApi.subscribeReminder(input.dogId, {
            templateId,
            accepted,
          })
          if (accepted && !input.silent) {
            uni.showToast({
              title: '已开启微信提醒（到期前7天/当天/逾期提醒）',
              icon: 'none',
            })
          }
          resolve({
            accepted,
            remainingQuota: saved?.data?.remainingQuota,
          })
        } catch {
          resolve({ accepted })
        }
      },
      fail: () => {
        if (!input.silent) {
          uni.showToast({ title: '站内到期提醒仍会按时发送', icon: 'none' })
        }
        resolve({ accepted: false })
      },
    })
  })
}
