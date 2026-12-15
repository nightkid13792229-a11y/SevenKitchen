/**
 * 复诊与用药提醒工具（2026-12-11 看病/体检合并升级）。
 */
import { dogApi } from '../api/dogs'

export interface FollowUpReminderItem {
  medicalRecordId: string
  recordKind?: 'MEDICAL' | 'CHECKUP'
  recordId?: string
  dogId: string
  dogName: string
  title?: string
  diagnosis: string
  followUpDate: string
  medications: string[]
  hospitalName: string
  daysUntil: number
  urgency?: 'OVERDUE' | 'TODAY' | 'TOMORROW' | 'UPCOMING'
  remainingQuota: number
}

export interface FollowUpReminderSummary {
  templateId: string | null
  items: FollowUpReminderItem[]
}

export async function fetchFollowUpReminderSummary(): Promise<FollowUpReminderSummary> {
  try {
    const res: any = await dogApi.getFollowUpReminderSummary()
    if (res?.code !== 0 || !res?.data) {
      return { templateId: null, items: [] }
    }
    return {
      templateId: typeof res.data.templateId === 'string' && res.data.templateId.trim()
        ? res.data.templateId.trim()
        : null,
      items: Array.isArray(res.data.items) ? res.data.items : [],
    }
  } catch {
    return { templateId: null, items: [] }
  }
}

export async function requestFollowUpSubscribe(options: {
  dogId: string
  templateId: string | null
}): Promise<{ accepted: boolean; remainingQuota?: number }> {
  const { dogId, templateId } = options
  if (!templateId) {
    uni.showToast({
      title: '暂未开通微信推送，建议使用下方一键写入手机日历',
      icon: 'none',
      duration: 2800,
    })
    return { accepted: false }
  }

  return new Promise((resolve) => {
    const req = (uni as any).requestSubscribeMessage
    if (typeof req !== 'function') {
      uni.showToast({ title: '当前环境不支持订阅微信消息，可使用手机日历提醒', icon: 'none' })
      resolve({ accepted: false })
      return
    }

    req({
      tmplIds: [templateId],
      success: async (res: Record<string, string>) => {
        const accepted = res?.[templateId] === 'accept'
        if (!accepted) {
          uni.showToast({ title: '你取消了微信提醒，也可以用手机日历提醒', icon: 'none' })
          resolve({ accepted: false })
          return
        }
        try {
          const syncRes: any = await dogApi.subscribeFollowUpReminder(dogId, {
            templateId,
            accepted: true,
          })
          const quota = syncRes?.data?.remainingQuota
          uni.showToast({ title: '已开启复诊前一天微信提醒', icon: 'success' })
          resolve({
            accepted: true,
            remainingQuota: typeof quota === 'number' ? quota : undefined,
          })
        } catch {
          uni.showToast({ title: '订阅同步失败，请稍后重试', icon: 'none' })
          resolve({ accepted: false })
        }
      },
      fail: () => {
        uni.showToast({ title: '暂未打开微信提醒，可使用手机日历提醒', icon: 'none' })
        resolve({ accepted: false })
      },
    })
  })
}
