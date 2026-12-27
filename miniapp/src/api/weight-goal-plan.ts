import { request } from '../utils/api'
import { getBaseUrl } from '../utils/config'

/**
 * 体重管理计划 API（阶段 B2）
 *
 * 对应后端 `/api/v1/dogs/:dogId/weight-goal-plan/*`。
 *
 * 业务规则（速率、力度校正、安全边界）全在后端，这里只做透传 ——
 * 顾客端**不重复实现任何算法**，否则迟早两边算出不一样的数字。
 */

export type WeightGoalDirection = 'LOSS' | 'GAIN'

export type WeightGoalPlanStatus =
  | 'ACTIVE'
  | 'PAUSED'
  | 'MAINTENANCE'
  | 'COMPLETED'
  | 'CANCELLED'

export type WeightGoalIntensityKey = 'STANDARD' | 'GENTLE' | 'GENTLER' | 'CUSTOM'

export type WeightGoalPlanMode = 'STANDARD' | 'PUPPY_BODY_CONDITION'

export interface WeighInFeedbackView {
  assessmentType:
    | 'first_record'
    | 'cooldown'
    | 'acute_drop_alert'
    | 'good'
    | 'loss_slow'
    | 'loss_fast'
    | 'gain_slow'
    | 'gain_fast'
    | 'limit_reached'
    | 'goal_reached'
    | 'maintenance_undershoot'
    | 'maintenance_rebound'
  tag: string
  title: string
  summary: string
  currentKcal: number
  suggestedKcal: number
  suggestedStatus: 'ACTIVE' | 'MAINTENANCE'
  reason: string | null
  ratePercentPerWeek: number | null
  requiresDecision: boolean
  onTrack: boolean
  status: 'pending' | 'resolved_info'
  weighInDate?: string
  weightKg?: number
}

export interface WeightGoalPlanView {
  id: string
  dogId: string
  direction: WeightGoalDirection
  planMode?: WeightGoalPlanMode
  status: WeightGoalPlanStatus
  isApplied: boolean
  intensityKey: WeightGoalIntensityKey
  maintenanceKcal: number
  pendingAdjustment: WeighInFeedbackView | null
  lastWeighInFeedback: WeighInFeedbackView | null
  remindEnabled: boolean
  remindHour: number
  remindWechatQuota: number
  remindTemplateId?: string | null
  weighInCycleDays: number
  daysInMaintenance?: number | null
  needsBcsRecheck?: boolean
  isSenior?: boolean

  startWeightKg: number
  startBcsScore: number
  targetWeightKg: number
  suggestedTargetWeightKg: number

  currentKcal: number
  floorKcal: number
  ceilingKcal: number
  targetRatePercentPerWeek: number

  startDate: string
  estimatedGoalDate: string | null
  nextReviewDate: string | null
  lastWeighInDate: string | null
  lastRatePercentPerWeek: number | null

  pausedReason: string | null
  maintenanceStartedAt: string | null

  currentWeightKg: number
  /** 朝目标已经走完的量（公斤，正数） */
  changedKg: number
  /** 距离目标还差多少（公斤，正数） */
  remainingKg: number
  progressPercent: number
  goalReached: boolean

  intensity: { key: string; label: string; factor: number }
  availableIntensities: Array<{
    key: string
    label: string
    kcal: number
    allowed: boolean
  }>
  notes: string[]
}

export interface WeightGoalSuggestionView {
  direction: WeightGoalDirection
  planMode?: WeightGoalPlanMode
  currentWeightKg: number
  bcsScore: number
  targetWeightKg: number
  suggestedTargetWeightKg: number
  stagedTargetWeightKg?: number | null
  recommendedIntensityKey?: WeightGoalIntensityKey
  isSenior?: boolean
  isLargeOrGiantPuppy?: boolean
  currentKcal: number
  floorKcal: number
  ceilingKcal: number
  targetRatePercentPerWeek: number
  estimatedGoalDate: string | null
  requiresScreening: boolean
  notes: string[]
}

export interface WeightGoalAdjustmentView {
  id: string
  reason: string
  energyBefore: number
  energyAfter: number
  ratePercentPerWeek: number | null
  weightKg: number | null
  note: string | null
  createdAt: string
}

export interface WeightGoalScreeningQuestion {
  key: string
  title: string
  isDangerSignal?: boolean
}

export const weightGoalPlanApi = {
  /**
   * 系统建议（不落库）＋ 增重/减重排查问题清单。
   */
  suggestion: (dogId: string, direction?: 'LOSS' | 'GAIN') =>
    request<{
      suggestion: WeightGoalSuggestionView | null
      reproductionBlocked?: boolean
      screeningQuestions: WeightGoalScreeningQuestion[]
      lossScreeningQuestions?: WeightGoalScreeningQuestion[]
    }>({
      url:
        `/dogs/${dogId}/weight-goal-plan/suggestion` +
        (direction ? `?direction=${direction}` : ''),
      method: 'GET',
    }),

  current: (dogId: string) =>
    request<WeightGoalPlanView | null>({
      url: `/dogs/${dogId}/weight-goal-plan`,
      method: 'GET',
    }),

  adjustments: (dogId: string) =>
    request<WeightGoalAdjustmentView[]>({
      url: `/dogs/${dogId}/weight-goal-plan/adjustments`,
      method: 'GET',
    }),

  create: (
    dogId: string,
    data: {
      direction?: 'LOSS' | 'GAIN'
      targetWeightKg?: number
      intensity?: WeightGoalIntensityKey
      isApplied?: boolean
      screening?: Record<string, boolean>
    },
  ) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan`,
      method: 'POST',
      data,
    }),

  setApplied: (dogId: string, applied: boolean) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/applied`,
      method: 'PUT',
      data: { applied },
    }),

  updateCustomKcal: (
    dogId: string,
    data: {
      intensity?: WeightGoalIntensityKey
      stepDeltaPct?: number
      targetKcal?: number
    },
  ) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/kcal`,
      method: 'PUT',
      data,
    }),

  resolveWeighInDecision: (
    dogId: string,
    data: {
      decision: 'ACCEPT' | 'KEEP' | 'FINETUNE'
      intensity?: WeightGoalIntensityKey
      stepDeltaPct?: number
      targetKcal?: number
    },
  ) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/weigh-in-decision`,
      method: 'POST',
      data,
    }),

  updateReminder: (
    dogId: string,
    data: { enabled: boolean; hour?: number },
  ) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/reminder`,
      method: 'PUT',
      data,
    }),

  subscribeReminder: (dogId: string, data: { accepted: boolean }) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/reminder/subscribe`,
      method: 'POST',
      data,
    }),

  updateTarget: (dogId: string, targetWeightKg: number) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/target`,
      method: 'PUT',
      data: { targetWeightKg },
    }),

  updateIntensity: (dogId: string, intensity: WeightGoalIntensityKey) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/intensity`,
      method: 'PUT',
      data: { intensity },
    }),

  pause: (dogId: string, reason?: string) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/pause`,
      method: 'PUT',
      data: reason ? { reason } : {},
    }),

  completePuppyBcsReview: (dogId: string, bcsScore: number) =>
    request<{ completed: boolean; plan: WeightGoalPlanView | null }>({
      url: `/dogs/${dogId}/weight-goal-plan/puppy-bcs-review`,
      method: 'POST',
      data: { bcsScore },
    }),

  resume: (dogId: string) =>
    request<WeightGoalPlanView>({
      url: `/dogs/${dogId}/weight-goal-plan/resume`,
      method: 'PUT',
    }),

  end: (dogId: string) =>
    request<{ ended: boolean }>({
      url: `/dogs/${dogId}/weight-goal-plan`,
      method: 'DELETE',
    }),

  cancel: (dogId: string) =>
    request<{ cancelled: boolean }>({
      url: `/dogs/${dogId}/weight-goal-plan/cancel`,
      method: 'DELETE',
    }),

  createShare: (dogId: string, momentType?: WeightShareMomentType) =>
    request<WeightAchievementShareView>({
      url: `/dogs/${dogId}/weight-goal-plan/share`,
      method: 'POST',
      data: momentType ? { momentType } : {},
    }),

  revokeShare: (dogId: string, token: string) =>
    request<{ revoked: boolean }>({
      url: `/dogs/${dogId}/weight-goal-plan/share/${encodeURIComponent(token)}`,
      method: 'DELETE',
    }),

  revokeAllShares: (dogId: string) =>
    request<{ revokedCount: number }>({
      url: `/dogs/${dogId}/weight-goal-plan/share`,
      method: 'DELETE',
    }),
}

export type WeightShareMomentType = 'DAILY_CHECKIN' | 'MILESTONE' | 'GOAL_REACHED'

export interface WeightAchievementSnapshot {
  dogName: string
  avatarUrl: string | null
  breedName: string | null
  momentType: WeightShareMomentType
  badgeLabel: string
  headlineValue: string
  subheadline: string
  currentWeightKg: number | null
  startWeightKg: number | null
  targetWeightKg: number | null
  changedKg: number | null
  progressPercent: number | null
  direction: 'LOSS' | 'GAIN' | null
  planMode: 'STANDARD' | 'PUPPY_BODY_CONDITION' | null
  daysElapsed: number | null
  curvePoints: number[]
  recordedAt: string
}

export interface WeightAchievementShareView {
  token: string
  momentType: WeightShareMomentType
  availableMoments?: WeightShareMomentType[]
  snapshot: WeightAchievementSnapshot
  qrCodeUrl: string | null
  sharePath: string
  createdAt: string
}

/**
 * 免登录公开读取体重成果快照（直连 uni.request，不走登录态拦截，兼容朋友圈单页模式）。
 */
export async function fetchPublicWeightShare(
  token: string,
): Promise<{ ok: boolean; statusCode: number; data?: WeightAchievementShareView; message?: string }> {
  const cleanToken = String(token || '').trim()
  if (!cleanToken) {
    return { ok: false, statusCode: 404, message: '分享链接无效' }
  }
  const url = `${getBaseUrl().replace(/\/+$/, '')}/shared-weight/${encodeURIComponent(cleanToken)}`
  return new Promise((resolve) => {
    uni.request({
      url,
      method: 'GET',
      header: { 'Content-Type': 'application/json' },
      timeout: 12000,
      success: (res: any) => {
        const statusCode = Number(res?.statusCode || 0)
        const body = res?.data
        if (statusCode >= 200 && statusCode < 300 && body?.code === 0 && body?.data) {
          resolve({ ok: true, statusCode, data: body.data })
          return
        }
        resolve({
          ok: false,
          statusCode,
          message:
            statusCode === 410
              ? '该分享已被主人停止'
              : String(body?.message || '分享卡片已过期或不存在'),
        })
      },
      fail: () => {
        resolve({ ok: false, statusCode: 0, message: '网络暂时不顺畅' })
      },
    })
  })
}

// ==================== 展示用文案（纯前端，不含任何算法） ====================

export function getPlanStatusLabel(status: WeightGoalPlanStatus): string {
  const map: Record<WeightGoalPlanStatus, string> = {
    ACTIVE: '进行中',
    PAUSED: '已暂停',
    MAINTENANCE: '维持期',
    COMPLETED: '已结束',
    CANCELLED: '已取消',
  }
  return map[status] || '未知'
}

export function getDirectionLabel(direction: WeightGoalDirection): string {
  return direction === 'LOSS' ? '减重' : '增重'
}

/** 速率文案：约定后端返回的是「带符号」值（掉重为负） */
export function formatRate(rate: number | null): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) {
    return '还没有足够的数据'
  }
  const abs = Math.abs(rate).toFixed(1)
  if (Math.abs(rate) < 0.05) {
    return '基本持平'
  }
  return rate < 0 ? `近期节奏 −${abs}%/周` : `近期节奏 +${abs}%/周`
}

/**
 * 速率是否在目标区间内。
 *
 * ⚠️ 阈值这里只是**为了给顾客一句「正常 / 偏慢 / 偏快」的话**，
 * 不参与任何调整决策 —— 调整由后端按 SACN5 的规则做。
 */
export function describeRate(
  rate: number | null,
  direction: WeightGoalDirection,
): { text: string; tone: 'normal' | 'slow' | 'fast' | 'unknown' } {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) {
    return { text: '还没有足够的数据', tone: 'unknown' }
  }
  // 换算成「朝目标推进」的速率
  const progress = direction === 'LOSS' ? -rate : rate
  if (progress < 0.5) {
    return { text: '比目标慢一些', tone: 'slow' }
  }
  if (progress > 2) {
    return { text: '比目标快一些', tone: 'fast' }
  }
  return { text: '正常', tone: 'normal' }
}

/** 距下次称重还有几天；负数表示已过期 */
export function daysUntil(dateStr: string | null): number | null {
  if (!dateStr) return null
  const target = new Date(dateStr).getTime()
  if (Number.isNaN(target)) return null
  return Math.ceil((target - Date.now()) / (1000 * 60 * 60 * 24))
}
