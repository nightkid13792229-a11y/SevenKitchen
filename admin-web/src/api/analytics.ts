import api from './index'
import type {
  AnomalySessionListItem,
  CustomerAnalyticsOverview,
  DiagnosisReportRecord,
  DogProfileAnalyticsSummary,
  OptimizationLedgerItem,
  SessionTimelineDetail,
} from '@/types/analytics'

export const analyticsApi = {
  getDogProfileSummary: async (params: { from: string; to: string }): Promise<DogProfileAnalyticsSummary> => {
    const response = await api.get('/admin/analytics/dog-profile', { params })
    return response as unknown as DogProfileAnalyticsSummary
  },

  getCustomerOverview: async (params: {
    from: string
    to: string
    envVersion?: string
    entryChannel?: string
    userType?: 'all' | 'new' | 'returning'
  }): Promise<CustomerAnalyticsOverview> => {
    const response = await api.get('/admin/analytics/customer/overview', { params })
    return response as unknown as CustomerAnalyticsOverview
  },

  listAnomalySessions: async (params: {
    from: string
    to: string
    envVersion?: string
    filterType?: string
    funnelKey?: string
    limit?: number
  }): Promise<{ total: number; items: AnomalySessionListItem[] }> => {
    const response = await api.get('/admin/analytics/customer/sessions', { params })
    return response as unknown as { total: number; items: AnomalySessionListItem[] }
  },

  getSessionTimeline: async (sessionId: string): Promise<SessionTimelineDetail> => {
    const response = await api.get(
      `/admin/analytics/customer/sessions/${encodeURIComponent(sessionId)}/timeline`,
    )
    return response as unknown as SessionTimelineDetail
  },

  listReports: async (params?: {
    envVersion?: string
    limit?: number
  }): Promise<{ items: DiagnosisReportRecord[] }> => {
    const response = await api.get('/admin/analytics/customer/reports', { params })
    return response as unknown as { items: DiagnosisReportRecord[] }
  },

  listOptimizationItems: async (params?: {
    status?: string
    funnelKey?: string
    limit?: number
  }): Promise<{ items: OptimizationLedgerItem[] }> => {
    const response = await api.get('/admin/analytics/customer/optimization-items', { params })
    return response as unknown as { items: OptimizationLedgerItem[] }
  },

  updateOptimizationItem: async (
    id: string,
    body: {
      status?: OptimizationLedgerItem['status']
      decisionNote?: string | null
      shippedAppVersion?: string | null
    },
  ): Promise<OptimizationLedgerItem> => {
    const response = await api.patch(
      `/admin/analytics/customer/optimization-items/${encodeURIComponent(id)}`,
      body,
    )
    return response as unknown as OptimizationLedgerItem
  },
}
