export interface DogProfileAnalyticsSummary {
  createFunnel: {
    started: number
    basicCompleted: number
    recommendationSucceeded: number
    submitted: number
  }
  editFunnel: {
    moduleOpened: number
    calcSucceeded: number
    saved: number
  }
  riskSignals: {
    draftRestored: number
    calcFailed: number
    submitFailed: number
    healthSkipped: number
  }
  bcsConfirmation: {
    totalDogs: number
    confirmedDogs: number
    confirmedInRange: number
    rate: number
  }
}

export interface FunnelStepMetric {
  stepKey: string
  label: string
  source: 'frontend' | 'backend' | 'hybrid'
  immediateUsers: number
  attributed7dUsers: number
  stepRateImmediate: number | null
  overallRateImmediate: number | null
  overallRate7d: number | null
}

export interface FunnelMetricSummary {
  funnelKey: string
  label: string
  entryUsers: number
  convertedImmediateUsers: number
  converted7dUsers: number
  conversionRateImmediate: number
  conversionRate7d: number
  lowSample: boolean
  steps: FunnelStepMetric[]
}

export interface FrictionRankItem {
  key: string
  pagePath: string | null
  count: number
  uniqueUsers: number
}

export interface CustomerAnalyticsOverview {
  range: {
    from: string
    to: string
    envVersion: string
    entryChannel: string
    userType: string
  }
  kpis: {
    totalEvents: number
    activeVisitors: number
    loggedInCustomers: number
    sessions: number
    internalExcludedEvents: number
    apiErrorCount: number
    uploadErrorCount: number
    slowPageCount: number
    authExpiredCount: number
    aftersaleCount: number
    feedbackCount: number
  }
  funnels: FunnelMetricSummary[]
  frictions: {
    searchSummary?: {
      totalSearches: number
      zeroResultSearches: number
      zeroResultRate: number
    }
    topApiErrors: FrictionRankItem[]
    topUploadErrors: FrictionRankItem[]
    topSlowPages: FrictionRankItem[]
    topFrictionSignals: FrictionRankItem[]
    topZeroResultSearches: FrictionRankItem[]
    topWechatNativeFailures: FrictionRankItem[]
    topAiScanSignals: FrictionRankItem[]
    topExitPages: Array<{
      pagePath: string
      sessions: number
      uniqueUsers: number
    }>
  }
  notificationStats: {
    frontendSubscribeAuth: {
      total: number
      accept: number
      reject: number
      ban?: number
      mainSwitchOff: number
      acceptRate: number
    }
    phoneCalendarAuth: {
      total: number
      success: number
      cancel: number
      successRate: number
    }
    backendSubscribeDelivery: {
      totalAttempted: number
      sent: number
      skippedUnsubscribed: number
      failed: number
      byScene: Array<{
        scene: string
        total: number
        sent: number
        skippedUnsubscribed: number
        failed: number
        deliveryRate: number
      }>
    }
    inboxMessages: {
      totalSent: number
      readCount: number
      unreadCount: number
      readRate: number
    }
    recallVisits: {
      fromServiceNotice: number
      fromInboxClick: number
    }
  }
  wecomCsStats: {
    totalClicks: number
    guestPreSalesClicks: number
    openFailedCount: number
    returnRedirectCount: number
    conversationsCreated: number
    conversationsWithInboundMessage: number
    addWecomFriendClicks: number
    expired48hConversations: number
    topClickPages: Array<{ pagePath: string; count: number }>
    sourceBreakdown?: Array<{ sourceType: string; count: number }>
    topFaqTopics: Array<{
      title: string
      hitCount: number
      sourceSummary: string | null
    }>
  }
  entryChannelBreakdown: Array<{
    entryChannel: string
    uniqueUsers: number
  }>
}

export interface AnomalySessionListItem {
  sessionId: string
  visitorId: string | null
  customerId: string | null
  customerNickname: string | null
  dogs: Array<{ id: string; name: string }>
  orderIds: string[]
  entryChannel: string
  appVersion: string | null
  latestAt: string
  anomalyCount: number
  errorCount: number
  frictionCount: number
  csClickCount: number
  pages: string[]
  highlights: string[]
}

export interface SessionTimelineDetail {
  sessionId: string
  visitorId: string | null
  customerId: string | null
  envVersion: string
  appVersion: string | null
  entryChannel: string
  startedAt: string
  endedAt: string
  eventCount: number
  customerProfile: {
    id: string
    nickname: string | null
    dogs: Array<{ id: string; name: string; currentWeightKg: number }>
    recentOrders: Array<{
      id: string
      orderNo: string | null
      type: string
      status: string
      createdAt: string
    }>
    recentCustomOrders: Array<{
      id: string
      orderId: string
      status: string
      createdAt: string
    }>
    recentSupplementOrders?: Array<{
      id: string
      orderNo: string
      status: string
      createdAt: string
    }>
  } | null
  events: Array<{
    id: string
    time: string
    eventType: string
    eventName: string
    funnelKey: string | null
    stepKey: string | null
    pagePath: string | null
    prevPagePath: string | null
    durationMs: number | null
    recipeId: string | null
    dogId: string | null
    orderId: string | null
    properties: Record<string, any> | null
  }>
}

export interface OptimizationLedgerItem {
  id: string
  reportId: string | null
  dedupeKey: string | null
  funnelKey: string
  priority: 'P0' | 'P1' | 'P2'
  category: string
  title: string
  problemSummary: string
  evidence: Record<string, any> | null
  proposedAction: string
  status: 'OPEN' | 'ADOPTED' | 'SHIPPED' | 'DISMISSED' | 'MONITORING'
  decisionNote: string | null
  shippedAt: string | null
  shippedAppVersion: string | null
  baselineMetrics: Record<string, any> | null
  verifiedOutcome: Record<string, any> | null
  createdAt: string
  updatedAt: string
}

export interface DiagnosisReportRecord {
  id: string
  periodStart: string
  periodEnd: string
  envVersion: string
  title: string
  executiveSummary: string
  reportMarkdown: string
  previousShipReviews: Array<Record<string, any>> | null
  source: string
  createdAt: string
  items: OptimizationLedgerItem[]
}
