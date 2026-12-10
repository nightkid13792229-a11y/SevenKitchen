import { weightGoalPlanApi } from '../api/weight-goal-plan'

function resolveTargetTimestamp(nextReviewDate: string | null | undefined, cycleDays: number, hour: number): {
  startTime: number
  endTime: number
  dateStr: string
} {
  const now = new Date()
  let target = nextReviewDate ? new Date(nextReviewDate) : new Date(now.getTime() + cycleDays * 24 * 3600 * 1000)
  if (Number.isNaN(target.getTime()) || target.getTime() <= now.getTime()) {
    target = new Date(now.getTime() + cycleDays * 24 * 3600 * 1000)
  }

  const safeHour = Math.min(23, Math.max(0, Math.round(hour)))
  const y = target.getFullYear()
  const m = target.getMonth()
  const d = target.getDate()
  // 转 UTC（北京时间 = UTC+8）
  const startMs = Date.UTC(y, m, d, safeHour - 8, 0, 0)
  const startTime = Math.floor(startMs / 1000)
  const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return { startTime, endTime: startTime + 1800, dateStr }
}

/**
 * 把周期称重提醒写进手机系统日历（优先循环日历，不支持时退回单次日历提醒）。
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
    const { startTime, endTime, dateStr } = resolveTargetTimestamp(
      input.nextReviewDate,
      input.cycleDays || 7,
      input.hour ?? 9,
    )
    const petName = input.dogName?.trim() || '狗狗'
    const title = `给${petName}称重（每 ${input.cycleDays} 天 · ${input.directionLabel}）`
    const description = [
      `本次提醒周期：每 ${input.cycleDays} 天一次（建议固定在同一时段称重）`,
      `建议下次日期：${dateStr} ${String(input.hour).padStart(2, '0')}:00`,
      '来自七号厨房体重管理计划',
    ].join('\n')

    if (typeof wxApi?.addPhoneRepeatCalendar === 'function') {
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
          uni.showToast({
            title: `已加入手机日历（每周循环 · ${String(input.hour).padStart(2, '0')}:00）`,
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
      fallbackSingleCalendar(wxApi, { title, startTime, endTime, description }, resolve)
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
) {
  wxApi.addPhoneCalendar({
    ...payload,
    alarm: true,
    alarmOffset: 0,
    success: () => {
      uni.showToast({ title: '已加入手机日历，到点会提前提醒你', icon: 'none' })
      resolve(true)
    },
    fail: (err: any) => {
      const msg = String(err?.errMsg || '')
      if (msg.includes('cancel')) {
        resolve(false)
        return
      }
      uni.showToast({ title: '写入日历未成功，请检查日历权限', icon: 'none' })
      resolve(false)
    },
  })
}

/**
 * 发起体重称重微信订阅消息授权（必须在用户点击事件里直接触发）。
 */
export function requestWeightWechatSubscribe(input: {
  dogId: string
  templateId?: string | null
}): Promise<{ accepted: boolean }> {
  return new Promise((resolve) => {
    const requestSubscribe = (uni as any).requestSubscribeMessage
    const tmplId = String(input.templateId || '').trim()
    if (!tmplId || typeof requestSubscribe !== 'function') {
      uni.showToast({
        title: '站内定期称重提醒已开启',
        icon: 'none',
      })
      resolve({ accepted: false })
      return
    }

    requestSubscribe({
      tmplIds: [tmplId],
      success: async (res: Record<string, string>) => {
        const accepted = res?.[tmplId] === 'accept'
        try {
          await weightGoalPlanApi.subscribeReminder(input.dogId, { accepted })
        } catch {
          // ignore
        }
        if (accepted) {
          uni.showToast({ title: '微信称重提醒授权成功', icon: 'none' })
        }
        resolve({ accepted })
      },
      fail: () => {
        resolve({ accepted: false })
      },
    })
  })
}
