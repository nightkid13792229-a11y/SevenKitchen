/**
 * 财务账户与线下收退款选项（与后端 finance-accounts.ts / 小程序 finance-account.ts 一致）。
 */
export type FinanceAccountCode =
  | 'MERCHANT'
  | 'PERSONAL_WECHAT'
  | 'PERSONAL_ALIPAY'
  | 'PERSONAL_BANK'
  | 'CASH'

export interface FinanceAccountOption {
  code: FinanceAccountCode
  label: string
}

export const FINANCE_ACCOUNTS: readonly FinanceAccountOption[] = [
  { code: 'MERCHANT', label: '微信商户号' },
  { code: 'PERSONAL_WECHAT', label: '我的微信' },
  { code: 'PERSONAL_ALIPAY', label: '我的支付宝' },
  { code: 'PERSONAL_BANK', label: '我的银行卡' },
  { code: 'CASH', label: '现金' },
]

export const DEFAULT_FINANCE_ACCOUNT: FinanceAccountCode = 'PERSONAL_WECHAT'

export function financeAccountLabel(code?: string | null): string {
  const matched = FINANCE_ACCOUNTS.find((item) => item.code === code)
  return matched?.label || '未记录'
}

export const OFFLINE_PAYMENT_CHANNEL_OPTIONS = [
  { value: 'OFFLINE_WECHAT', label: '线下微信收款' },
  { value: 'OFFLINE_ALIPAY', label: '线下支付宝收款' },
  { value: 'OTHER', label: '其他线下方式收款' },
] as const

export type OfflinePaymentChannel =
  (typeof OFFLINE_PAYMENT_CHANNEL_OPTIONS)[number]['value']

export const UNIFIED_OFFLINE_REFUND_METHOD_OPTIONS = [
  { value: 'WECHAT', label: '微信转账' },
  { value: 'ALIPAY', label: '支付宝' },
  { value: 'BANK', label: '银行卡' },
  { value: 'CASH', label: '现金' },
  { value: 'OTHER', label: '其他方式' },
] as const

export type UnifiedOfflineRefundMethod =
  (typeof UNIFIED_OFFLINE_REFUND_METHOD_OPTIONS)[number]['value']

export const CANCEL_QUICK_REASONS = [
  '下错狗狗',
  '顾客改主意',
  '测试 / 自用单',
  '信息填错重下',
] as const

export function unifiedOfflineRefundMethodLabel(method?: string | null): string {
  const key = String(method || '').toUpperCase()
  const matched = UNIFIED_OFFLINE_REFUND_METHOD_OPTIONS.find((item) => item.value === key)
  if (matched) return matched.label
  if (key === 'OFFLINE_WECHAT') return '微信转账'
  if (key === 'OFFLINE_ALIPAY') return '支付宝'
  return key || '未记录'
}
