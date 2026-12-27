import api from './index'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1'

export interface CustomerServiceMessage {
  id: string
  conversationId: string
  provider: string
  providerMessageId: string | null
  direction: string
  eventType: string | null
  messageType: string | null
  content: string | null
  rawPayload: Record<string, unknown> | null
  createdAt: string
}

export interface CustomerServiceDogSummary {
  id: string
  name: string
  breedName: string | null
  currentWeightKg: number | null
}

export interface CustomerServiceCustomerSummary {
  id: string
  nickname: string | null
  phone: string | null
  avatarUrl: string | null
  dogs: CustomerServiceDogSummary[]
}

export interface CustomerServiceConversation {
  id: string
  provider: string
  externalConversationId: string | null
  openKfid: string | null
  externalUserId: string | null
  customerUnionid: string | null
  customerId: string | null
  orderId: string | null
  productId: string | null
  sourceType: string
  sourceTitle: string | null
  sourcePath: string | null
  status: string
  assignedStaffId: string | null
  lastMessageAt: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
  isRealChat?: boolean
  messageCount?: number
  wechatProfile?: {
    nickname: string | null
    avatar: string | null
  } | null
  customerSummary?: CustomerServiceCustomerSummary | null
  messages?: CustomerServiceMessage[]
}

export interface CustomerServiceConversationListResponse {
  items: CustomerServiceConversation[]
  total: number
  page: number
  pageSize: number
}

export interface CustomerServiceConversationQuery {
  status?: string
  orderId?: string
  sourceType?: string
  keyword?: string
  onlyRealChat?: boolean
  page?: number
  pageSize?: number
}

export interface CustomerServiceSyncResult {
  ok: boolean
  syncedMessages: number
  skippedDuplicates: number
  syncedConversations: number
  autoAssignedCount: number
  nextCursor: string | null
  lastSyncedAt: string | null
  error?: string
}

export interface WecomServicerItem {
  userid: string
  status: number
  departmentId?: number
}

export interface CustomerSearchOption {
  id: string
  nickname: string | null
  phone: string | null
  dogs: Array<{
    id: string
    name: string
    breedName: string | null
  }>
}

export type AiKnowledgeCategory = 'TONE_STYLE' | 'FAQ' | 'POLICY_RULE'

export interface AiKnowledgeItem {
  id: string
  category: AiKnowledgeCategory
  title: string
  content: string
  sourceType: 'AI_LEARNED' | 'MANUAL'
  sourceSummary: string | null
  hitCount: number
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface AiKnowledgeListResponse {
  items: AiKnowledgeItem[]
  summary: {
    total: number
    enabledCount: number
    byCategory: {
      TONE_STYLE: number
      FAQ: number
      POLICY_RULE: number
    }
    totalRealConversations: number
    totalRealMessages: number
  }
}

export interface AiLearnResult {
  analyzedConversations: number
  analyzedMessages: number
  createdCount: number
  updatedCount: number
  items: AiKnowledgeItem[]
  tip: string
}

export const customerServiceApi = {
  listConversations: (
    params?: CustomerServiceConversationQuery
  ): Promise<CustomerServiceConversationListResponse> =>
    api.get('/admin/customer-service/conversations', { params }),

  getConversation: (id: string): Promise<CustomerServiceConversation> =>
    api.get(`/admin/customer-service/conversations/${id}`),

  updateConversationStatus: (
    id: string,
    status: 'OPEN' | 'IN_PROGRESS' | 'CLOSED'
  ): Promise<CustomerServiceConversation> =>
    api.patch(`/admin/customer-service/conversations/${id}/status`, { status }),

  bindCustomer: (
    conversationId: string,
    customerId: string
  ): Promise<CustomerServiceConversation> =>
    api.post(`/admin/customer-service/conversations/${conversationId}/bind-customer`, {
      customerId
    }),

  syncMessages: (params?: {
    openKfid?: string
    resetCursor?: boolean
  }): Promise<CustomerServiceSyncResult> =>
    api.post('/admin/customer-service/sync', params || {}),

  listServicers: (openKfid?: string): Promise<{ items: WecomServicerItem[] }> =>
    api.get('/admin/customer-service/servicers', {
      params: openKfid ? { openKfid } : undefined
    }),

  searchCustomers: (keyword: string): Promise<CustomerSearchOption[]> =>
    api.get('/staff/customer-service/customers/search', {
      params: { keyword }
    }),

  exportCsv: async (params?: {
    conversationId?: string
    startDate?: string
    endDate?: string
    onlyRealChat?: boolean
  }): Promise<void> => {
    const query = new URLSearchParams()
    if (params?.conversationId) query.set('conversationId', params.conversationId)
    if (params?.startDate) query.set('startDate', params.startDate)
    if (params?.endDate) query.set('endDate', params.endDate)
    if (params?.onlyRealChat !== undefined) {
      query.set('onlyRealChat', String(params.onlyRealChat))
    }

    const token = localStorage.getItem('admin_token')
    const headers: Record<string, string> = {}
    if (token) {
      headers.Authorization = `Bearer ${token}`
    } else {
      headers['X-Customer-Id'] = 'admin-system'
    }

    const url = `${API_BASE_URL}/admin/customer-service/export${
      query.toString() ? `?${query.toString()}` : ''
    }`
    const response = await fetch(url, { headers })
    if (!response.ok) {
      throw new Error(`导出失败（HTTP ${response.status}）`)
    }
    const blob = await response.blob()
    const downloadUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = downloadUrl
    link.download = params?.conversationId
      ? `customer-service-${params.conversationId.slice(0, 8)}.csv`
      : `customer-service-chats-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(downloadUrl)
  },

  listAiKnowledge: (category?: string): Promise<AiKnowledgeListResponse> =>
    api.get('/admin/customer-service/ai-knowledge', {
      params: category ? { category } : undefined
    }),

  learnAiKnowledge: (params?: {
    limitConversations?: number
  }): Promise<AiLearnResult> =>
    api.post('/admin/customer-service/ai-knowledge/learn', params || {}, {
      timeout: 120000
    }),

  createAiKnowledge: (data: {
    category: AiKnowledgeCategory
    title: string
    content: string
    enabled?: boolean
  }): Promise<AiKnowledgeItem> =>
    api.post('/admin/customer-service/ai-knowledge', data),

  updateAiKnowledge: (
    id: string,
    data: {
      category?: AiKnowledgeCategory
      title?: string
      content?: string
      enabled?: boolean
    }
  ): Promise<AiKnowledgeItem> =>
    api.patch(`/admin/customer-service/ai-knowledge/${id}`, data),

  deleteAiKnowledge: (id: string): Promise<{ deleted: boolean }> =>
    api.delete(`/admin/customer-service/ai-knowledge/${id}`)
}

export default customerServiceApi
