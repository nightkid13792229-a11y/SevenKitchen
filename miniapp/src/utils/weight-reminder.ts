import { weightGoalPlanApi } from '../api/weight-goal-plan'
import { trackTelemetryEvent } from './telemetry'

function resolveTargetTimestamp(nextReviewDate: string | null | undefined, cycleDays: number, hour: number): {
  startTime: number
  endTime: number
  dateStr: string
} {
  const now = new Date()
  const safeDays = Math.max(1, Math.round(cycleDays || 7))
  let target = nextReviewDate ? new Date(nextReviewDate) : new Date(now.getTime() + safeDays * 24 * 3600 * 1000)
  if (Number.isNaN(target.getTime()) || target.getTime() <= now.getTime()) {
    target = new Date(now.getTime() + safeDays * 24 * 3600 * 1000)
  }

  const safeHour = Math.min(23, Math.max(0, Math.round(hour)))
  // 转 UTC（北京时间 = UTC+8）
  const beijingTarget = new Date(target.getTime() + 8 * 3600 * 1000)
  let y = beijingTarget.getUTCFullYear()
  let m = beijingTarget.getUTCMonth()
  let d = beijingTarget.getUTCDate()
  let startMs = Date.UTC(y, m, d, safeHour - 8, 0, 0)
  if (startMs <= now.getTime()) {
    const bumped = new Date(target.getTime() + safeDays * 24 * 3600 * 1000 + 8 * 3600 * 1000)
    y = bumped.getUTCFullYear()
    m = bumped.getUTCMonth()
    d = bumped.getUTCDate()
    startMs = Date.UTC(y, m, d, safeHour - 8, 0, 0)
  }
  const startTime = Math.floor(startMs / 1000)
  const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return { startTime, endTime: startTime + 1800, dateStr }
}

/**
 * 把周期称重提醒写进手机系统日历：
 * - 控重期（7 天）优先写入每周循环提醒（repeatInterval: 'week'），不支持时降级单次；
 * - 维持期（15 天）改走单次 addPhoneCalendar 写入 15 天后对应整点提醒。
 */
export function addWeightCycleToPhoneCalendar(input: {
  dogName: string
  directionLabel: string
  cycleDays: number
  hour: number
  nextReviewDate?: string | null
}): Promise<boolean> {
  return new Promise((resolve) => {
    const wxApi = (globalThis as any).wx || (uni as any)
    const cycleDays = Math.max(1, Math.round(input.cycleDays || 7))
    const safeHour = Math.min(23, Math.max(0, Math.round(input.hour ?? 9)))
    const hourText = `${String(safeHour).padStart(2, '0')}:00`
    const { startTime, endTime, dateStr } = resolveTargetTimestamp(
      input.nextReviewDate,
      cycleDays,
      safeHour,
    )
    const petName = input.dogName?.trim() || '狗狗'
    const title =
      cycleDays === 7
        ? `给${petName}称重（每 7 天 · ${input.directionLabel}）`
        : cycleDays === 14
          ? `给${petName}摸肋骨复评体态（幼犬每 14 天）`
          : `给${petName}复称体重（维持期每 ${cycleDays} 天）`
    const description =
      cycleDays === 7
        ? [
            `本次提醒周期：每 ${cycleDays} 天一次（建议固定在同一时段称重）`,
            `建议下次日期：${dateStr} ${hourText}`,
            '来自Setar赛文的食堂体重管理计划',
          ].join('\n')
        : cycleDays === 14
          ? [
              '幼犬温和控体态每 14 天摸肋骨复评一次体态，及时调整或结束控体态',
              `建议复评时间：${dateStr} ${hourText}`,
              '来自Setar赛文的食堂体重管理计划',
            ].join('\n')
          : [
              `维持期每 ${cycleDays} 天复称一次（系统日历已预约下次单次复称提醒）`,
              `建议复称时间：${dateStr} ${hourText}`,
              '来自Setar赛文的食堂体重管理计划',
            ].join('\n')

    if (cycleDays === 7 && typeof wxApi?.addPhoneRepeatCalendar === 'function') {
      wxApi.addPhoneRepeatCalendar({
        title,
        startTime,
        endTime,
        description,
        alarm: true,
        alarmOffset: 0,
        repeatInterval: 'week',
        repeatEndTime: startTime + 180 * 24 * 3600,
        success: () => {
          trackTelemetryEvent({
            eventType: 'NOTIFICATION_AUTH',
            eventName: 'phone_calendar_result',
            funnelKey: 'notification',
            properties: { kind: 'weight', result: 'success' },
          })
          uni.showToast({
            title: `已加入手机日历（每周循环 · ${hourText}）`,
            icon: 'none',
          })
          resolve(true)
        },
        fail: () => {
          // 某些机型不支持循环字段时降级到单次日程
          fallbackSingleCalendar(wxApi, { title, startTime, endTime, description }, resolve)
        },
      })
      return
    }

    if (typeof wxApi?.addPhoneCalendar === 'function') {
      const singleToast =
        cycleDays === 15
          ? '已加入手机日历（15 天后单次复称提醒）'
          : '已加入手机日历，到点会提前提醒你'
      fallbackSingleCalendar(
        wxApi,
        { title, startTime, endTime, description },
        resolve,
        singleToast,
      )
      return
    }

    uni.showToast({
      title: '请在手机微信内点击添加到手机日历',
      icon: 'none',
    })
    resolve(false)
  })
}

function fallbackSingleCalendar(
  wxApi: any,
  payload: { title: string; startTime: number; endTime: number; description: string },
  resolve: (ok: boolean) => void,
  toastTitle = '已加入手机日历，到点会提前提醒你',
) {
  wxApi.addPhoneCalendar({
    ...payload,
    alarm: true,
    alarmOffset: 0,
    success: () => {
      trackTelemetryEvent({
        eventType: 'NOTIFICATION_AUTH',
        eventName: 'phone_calendar_result',
        funnelKey: 'notification',
        properties: { kind: 'weight', result: 'success' },
      })
      uni.showToast({ title: toastTitle, icon: 'none' })
      resolve(true)
    },
    fail: (err: any) => {
      const msg = String(err?.errMsg || '')
      const isCancel = msg.includes('cancel')
      trackTelemetryEvent({
        eventType: 'NOTIFICATION_AUTH',
        eventName: 'phone_calendar_result',
        funnelKey: 'notification',
        properties: { kind: 'weight', result: isCancel ? 'cancel' : 'error' },
      })
      if (isCancel) {
        resolve(false)
        return
      }
      uni.showToast({ title: '写入日历未成功，请检查日历权限', icon: 'none' })
      resolve(false)
    },
  })
}

/**
 * 发起体重称重微信订阅消息授权（必须在用户点击事件里直接同步触发，不可先 await）。
 */
export function requestWeightWechatSubscribe(input: {
  dogId: string
  templateId?: string | null
  silent?: boolean
}): Promise<{ accepted: boolean; remainingQuota?: number }> {
  return new Promise((resolve) => {
    const requestSubscribe =
      (uni as any)?.requestSubscribeMessage ||
      (globalThis as any)?.wx?.requestSubscribeMessage
    const tmplId = String(input.templateId || '').trim()
    if (!tmplId || !input.dogId || typeof requestSubscribe !== 'function') {
      if (!input.silent) {
        uni.showToast({
          title: '暂未开通微信推送，站内定期称重提醒已开启',
          icon: 'none',
        })
      }
      resolve({ accepted: false })
      return
    }

    let settled = false
    const finish = (res: { accepted: boolean; remainingQuota?: number }) => {
      if (settled) return
      settled = true
      resolve(res)
    }

    try {
      requestSubscribe({
        tmplIds: [tmplId],
        success: async (res: Record<string, string>) => {
          const accepted = res?.[tmplId] === 'accept'
          let remainingQuota: number | undefined
          try {
            const saved = await weightGoalPlanApi.subscribeReminder(input.dogId, {
              accepted,
            })
            if (typeof saved?.data?.remindWechatQuota === 'number') {
              remainingQuota = saved.data.remindWechatQuota
            }
          } catch {
            // ignore
          }
          if (!input.silent) {
            if (accepted) {
              uni.showToast({ title: '微信称重提醒授权成功', icon: 'none' })
            } else {
              uni.showToast({
                title: '未开启微信推送，站内定期称重提醒仍会按时发送',
                icon: 'none',
              })
            }
          }
          finish({ accepted, remainingQuota })
        },
        fail: () => {
          if (!input.silent) {
            uni.showToast({
              title: '未开启微信推送，站内定期称重提醒仍会按时发送',
              icon: 'none',
            })
          }
          finish({ accepted: false })
        },
        complete: () => {
          setTimeout(() => finish({ accepted: false }), 500)
        },
      })
    } catch {
      finish({ accepted: false })
    }
  })
}
