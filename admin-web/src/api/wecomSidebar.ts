import axios from 'axios';

const baseURL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export const WECOM_SIDEBAR_TOKEN_KEY = 'wecom_sidebar_token';

const sidebarHttp = axios.create({
  baseURL,
  timeout: 20000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export function getSidebarAuthToken(): string | null {
  return (
    localStorage.getItem(WECOM_SIDEBAR_TOKEN_KEY) ||
    localStorage.getItem('admin_token') ||
    null
  );
}

export function setSidebarAuthToken(token: string) {
  localStorage.setItem(WECOM_SIDEBAR_TOKEN_KEY, token);
}

export function clearSidebarAuthToken(clearAdminFallback = false) {
  localStorage.removeItem(WECOM_SIDEBAR_TOKEN_KEY);
  if (clearAdminFallback) {
    localStorage.removeItem('admin_token');
  }
}

sidebarHttp.interceptors.request.use((config) => {
  const token = getSidebarAuthToken();
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

sidebarHttp.interceptors.response.use(
  (response) => {
    const res = response.data;
    if (res && typeof res.code === 'number') {
      if (res.code === 0) return res.data;
      const err: any = new Error(res.message || '请求失败');
      err.code = res.code;
      return Promise.reject(err);
    }
    return res;
  },
  (error) => {
    const status = error?.response?.status;
    const message =
      error?.response?.data?.message || error?.message || '网络请求失败';
    const err: any = new Error(message);
    err.status = status;
    return Promise.reject(err);
  },
);

export interface WecomSidebarBootstrap {
  corpId: string | null;
  agentId: string | null;
  ready: boolean;
  missingFields: string[];
}

export interface WecomSidebarJsSdkConfig {
  corpId: string;
  agentId: string;
  corpSignature: {
    timestamp: number;
    nonceStr: string;
    signature: string;
  };
  agentSignature: {
    timestamp: number;
    nonceStr: string;
    signature: string;
  };
}

export interface SidebarDogView {
  id: string;
  name: string;
  breedName: string;
  genderLabel: string;
  isNeutered: boolean;
  ageText: string;
  birthday: string;
  currentWeightKg: number;
  bcsScore: number;
  activityLevelLabel: string;
  mealsPerDay: number;
  cachedTargetFoodKcal: number;
  avatarUrl: string | null;
  allergyFoods: string | null;
  pickyFoods: string | null;
  preferredFoods: string | null;
  medicalHistory: string | null;
  internalDesignNote: string | null;
  allergyRecords: Array<{
    id: string;
    allergen: string;
    certainty: string;
    notes: string | null;
  }>;
  activeWeightPlan: {
    directionLabel: string;
    status: string;
    startWeightKg: number;
    targetWeightKg: number;
    currentKcal: number;
  } | null;
  recentMedicalRecords: Array<{
    id: string;
    visitDate: string;
    chiefComplaint: string;
    diagnosis: string;
    status: string;
    medications: string[];
    hospitalName: string | null;
  }>;
  recentCheckupRecords: Array<{
    id: string;
    checkupDate: string;
    checkupType: string;
    findings: string | null;
    hospitalName: string | null;
  }>;
  recentVaccines: Array<{
    id: string;
    vaccinationDate: string;
    vaccineName: string;
    reactionLevel: string;
    reactionTags: string[];
  }>;
}

export interface SidebarOrderItem {
  id: string;
  orderNo: string;
  category: 'FRESH_FOOD' | 'TASTING_PACK' | 'CUSTOM_RECIPE' | 'SUPPLEMENT';
  categoryLabel: string;
  status: string;
  statusLabel: string;
  statusTone: 'primary' | 'success' | 'warning' | 'danger' | 'info';
  amountTotal: number;
  dogName: string | null;
  summary: string;
  trackingNumber: string | null;
  carrierCode: string | null;
  scheduleDate: string | null;
  aftersaleType: string | null;
  createdAt: string;
}

export interface SidebarBrowsingEvent {
  id: string;
  source: 'FUNNEL' | 'DOG_PROFILE';
  label: string;
  detail: string | null;
  recipeId: string | null;
  recipeName: string | null;
  createdAt: string;
}

export interface SidebarKfWindowView {
  isWecomKf: boolean;
  lastInboundAt: string | null;
  expiresAt: string | null;
  remainingMinutes: number | null;
  expired: boolean;
  repliedCountSinceLastInbound: number;
  remainingReplies: number;
  inviteFriendText: string;
}

export interface AiReplyDraftOption {
  styleLabel: string;
  content: string;
  reason: string;
}

export interface GenerateReplyDraftsResponse {
  drafts: AiReplyDraftOption[];
  usedKnowledgeCount: number;
  contextHighlights: string[];
  modelUsed: string;
}

export interface SidebarCustomerProfileResponse {
  matched: boolean;
  matchedBy: 'MANUAL' | 'BOUND' | 'UNIONID' | null;
  wechatProfile: {
    externalUserId: string | null;
    nickname: string | null;
    avatar: string | null;
    unionid: string | null;
    entry: string;
  };
  kfWindow?: SidebarKfWindowView;
  customer: {
    id: string;
    nickname: string;
    phone: string | null;
    avatarUrl: string | null;
    isGuest: boolean;
    requiresSousVide: boolean;
    addressSummary: string | null;
    createdAt: string;
    lastLoginAt: string | null;
  } | null;
  stats: {
    totalOrderCount: number;
    paidOrderCount: number;
    totalSpentYuan: number;
    dogCount: number;
    recentOrderAt: string | null;
  } | null;
  dogs: SidebarDogView[];
  orders: SidebarOrderItem[];
  browsingHistory: SidebarBrowsingEvent[];
  recentMessages: Array<{
    id: string;
    direction: string;
    messageType: string | null;
    content: string | null;
    createdAt: string;
  }>;
}

export interface SidebarCustomerSearchItem {
  id: string;
  nickname: string;
  phone: string | null;
  avatarUrl: string | null;
  isGuest: boolean;
  formerNicknames?: string[];
  totalOrders: number;
  dogs: Array<{
    id: string;
    name: string;
    breedName: string | null;
  }>;
}

export const wecomSidebarApi = {
  getBootstrap: (): Promise<WecomSidebarBootstrap> =>
    sidebarHttp.get('/wecom-sidebar/bootstrap'),

  exchangeOAuthCode: (
    code: string,
  ): Promise<{ token: string; wecomUserId: string; role: string }> =>
    sidebarHttp.post('/wecom-sidebar/auth/exchange', { code }),

  getJsSdkConfig: (url: string): Promise<WecomSidebarJsSdkConfig> =>
    sidebarHttp.get('/wecom-sidebar/js-sdk-config', { params: { url } }),

  getCustomerProfile: (params: {
    externalUserId?: string;
    entry?: string;
    customerId?: string;
  }): Promise<SidebarCustomerProfileResponse> =>
    sidebarHttp.get('/wecom-sidebar/customer-profile', { params }),

  searchCustomers: (
    keyword: string,
  ): Promise<{ items: SidebarCustomerSearchItem[] }> =>
    sidebarHttp.get('/wecom-sidebar/customers/search', { params: { keyword } }),

  bindCustomer: (data: {
    externalUserId: string;
    customerId: string;
    entry?: string;
    wechatNickname?: string | null;
    wechatAvatar?: string | null;
  }): Promise<SidebarCustomerProfileResponse> =>
    sidebarHttp.post('/wecom-sidebar/bind-customer', data),

  sendRecallMessage: (data: {
    customerId: string;
    title: string;
    body: string;
    linkType?: 'ORDER' | 'DELIVERY' | 'SHIPPING' | null;
    linkId?: string | null;
  }): Promise<{ sent: boolean; sentAt: string }> =>
    sidebarHttp.post('/wecom-sidebar/recall-message', data),

  generateAiDrafts: (data: {
    externalUserId?: string;
    customerId?: string;
    entry?: string;
    staffIntent?: string;
    customerQuestion?: string;
  }): Promise<GenerateReplyDraftsResponse> =>
    sidebarHttp.post('/wecom-sidebar/ai-drafts', data, { timeout: 75000 }),
};
