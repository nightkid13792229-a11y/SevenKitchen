/**
 * DIY 制作单接口（补剂下单页的"快速改分装"与「我的制作单」页面共用）。
 *
 * 收口在这里，避免多个页面各写一份 URL 和返回类型定义。
 */
import { request } from '../utils/api'

export interface DIYSheetPackagePlanRow {
  packageSpecG: number
  packageCount: number
}

export interface DIYSheetPurchaseItem {
  name?: string
  type?: 'FOOD' | 'SUPPLEMENT' | string
  theoreticalAmount?: number
  actualAmount?: number
  netAmount?: number
  displayUnit?: string
  [key: string]: unknown
}

export interface DIYSheetSummary {
  id: string
  recipeId: string
  recipeName: string
  recipeCoverImageUrl?: string | null
  recipeUnpublished?: boolean
  dogId: string
  dogName: string
  /** @deprecated 2026-11-01 起新单为 null；只用于还原没有 packagePlan 的老单 */
  cycleDays?: number | null
  perMealG: number
  dailyIntakeG: number
  packagePlan?: DIYSheetPackagePlanRow[] | null
  purchaseList?: DIYSheetPurchaseItem[] | null
  productionSteps?: string | null
  recipeVersion?: number | null
  snapshot?: Record<string, unknown> | null
  snapshotAt?: string | null
  supplementSelections?: Array<Record<string, unknown>> | null
  planMeta?: Record<string, unknown> | null
  createdAt?: string
  updatedAt?: string
}

/** 我的全部制作单 */
export function fetchMyDiySheets() {
  return request<DIYSheetSummary[]>({
    url: '/user/diy-sheets',
    method: 'GET',
    // 错误由调用页行内展示，网络层不再弹 toast
    suppressErrorToast: true
  } as any)
}

/** 按 ID 拉取当前用户的单张制作单（用于还原已保存制作单的补剂选择） */
export function fetchDiySheetById(sheetId: string) {
  return request<DIYSheetSummary>({
    url: `/user/diy-sheets/${encodeURIComponent(sheetId)}`,
    method: 'GET',
    suppressErrorToast: true
  } as any)
}

/** 删除当前用户的一张制作单 */
export function deleteDiySheet(sheetId: string) {
  return request<void>({
    url: `/user/diy-sheets/${encodeURIComponent(sheetId)}`,
    method: 'DELETE',
    suppressErrorToast: true
  } as any)
}

/**
 * 只改分装规格。
 * 服务端按新旧总重比例缩放采购清单；已冻结（下过单）的制作单会新建一张，
 * 所以返回的 id 可能和传进去的不一样 —— 调用方必须用返回值覆盖本地 id。
 */
export function updateDiySheetPlan(
  sheetId: string,
  packagePlan: DIYSheetPackagePlanRow[]
) {
  return request<DIYSheetSummary>({
    url: `/user/diy-sheets/${sheetId}/plan`,
    method: 'PATCH',
    data: { packagePlan },
    suppressErrorToast: true
  } as any)
}
