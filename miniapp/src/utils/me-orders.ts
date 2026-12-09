export type MeOrderType = 'ALL' | 'food' | 'supplement' | 'custom';

export type MeOrderStatusKey =
  | 'PENDING_PAYMENT'
  | 'IN_PROGRESS'
  | 'WAIT_RECEIVE'
  | 'COMPLETED'
  | 'AFTERSALE';

export interface MeOrderBucket {
  total: number;
  pendingPayment: number;
  inProgress: number;
  waitReceive: number;
  completed: number;
  aftersale: number;
}

export interface MeOrderSpotlight {
  orderType: 'food' | 'supplement' | 'custom';
  targetId: string;
  tag: string;
  text: string;
  actionLabel: string;
  statusGroup: 'PENDING_PAYMENT' | 'IN_PROGRESS' | 'WAIT_RECEIVE' | 'AFTERSALE';
  updatedAt: string;
}

export interface MeOrderSummaryData extends MeOrderBucket {
  byType: {
    food: MeOrderBucket;
    supplement: MeOrderBucket;
    custom: MeOrderBucket;
  };
  spotlights: {
    all: MeOrderSpotlight | null;
    food: MeOrderSpotlight | null;
    supplement: MeOrderSpotlight | null;
    custom: MeOrderSpotlight | null;
  };
}

export interface MeOrderShortcutItem {
  status: MeOrderStatusKey;
  label: string;
  icon: string;
  count: number;
  showBadge: boolean;
}

export const ME_ORDER_TYPE_TABS: Array<{ value: MeOrderType; label: string }> =
  [
    { value: 'ALL', label: '全部' },
    { value: 'food', label: '鲜食' },
    { value: 'supplement', label: '补剂' },
    { value: 'custom', label: '定制' },
  ];

export function createEmptyOrderBucket(): MeOrderBucket {
  return {
    total: 0,
    pendingPayment: 0,
    inProgress: 0,
    waitReceive: 0,
    completed: 0,
    aftersale: 0,
  };
}

export function createEmptyOrderSummary(): MeOrderSummaryData {
  return {
    ...createEmptyOrderBucket(),
    byType: {
      food: createEmptyOrderBucket(),
      supplement: createEmptyOrderBucket(),
      custom: createEmptyOrderBucket(),
    },
    spotlights: {
      all: null,
      food: null,
      supplement: null,
      custom: null,
    },
  };
}

function toSafeCount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function parseBucket(raw: unknown): MeOrderBucket {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    total: toSafeCount(data.total),
    pendingPayment: toSafeCount(data.pendingPayment),
    inProgress: toSafeCount(data.inProgress),
    waitReceive: toSafeCount(data.waitReceive),
    completed: toSafeCount(data.completed),
    aftersale: toSafeCount(data.aftersale),
  };
}

function parseSpotlight(raw: unknown): MeOrderSpotlight | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const orderType = item.orderType;
  const targetId = String(item.targetId || '').trim();
  const text = String(item.text || '').trim();
  if (
    (orderType !== 'food' &&
      orderType !== 'supplement' &&
      orderType !== 'custom') ||
    !targetId ||
    !text
  ) {
    return null;
  }
  const statusGroup = item.statusGroup;
  const normalizedStatusGroup =
    statusGroup === 'PENDING_PAYMENT' ||
    statusGroup === 'IN_PROGRESS' ||
    statusGroup === 'WAIT_RECEIVE' ||
    statusGroup === 'AFTERSALE'
      ? statusGroup
      : 'IN_PROGRESS';

  return {
    orderType,
    targetId,
    tag: String(item.tag || '').trim() || '订单',
    text,
    actionLabel: String(item.actionLabel || '').trim() || '去查看',
    statusGroup: normalizedStatusGroup,
    updatedAt: String(item.updatedAt || ''),
  };
}

export function normalizeOrderSummary(raw: unknown): MeOrderSummaryData {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const top = parseBucket(data);
  const byTypeRaw = (
    data.byType && typeof data.byType === 'object' ? data.byType : {}
  ) as Record<string, unknown>;
  const spotlightsRaw = (
    data.spotlights && typeof data.spotlights === 'object'
      ? data.spotlights
      : {}
  ) as Record<string, unknown>;

  return {
    ...top,
    byType: {
      food: parseBucket(byTypeRaw.food),
      supplement: parseBucket(byTypeRaw.supplement),
      custom: parseBucket(byTypeRaw.custom),
    },
    spotlights: {
      all: parseSpotlight(spotlightsRaw.all),
      food: parseSpotlight(spotlightsRaw.food),
      supplement: parseSpotlight(spotlightsRaw.supplement),
      custom: parseSpotlight(spotlightsRaw.custom),
    },
  };
}

const TYPE_META: Record<
  MeOrderType,
  {
    allLinkLabel: string;
    inProgressLabel: string;
    inProgressIcon: string;
    waitReceiveLabel: string;
    waitReceiveIcon: string;
  }
> = {
  ALL: {
    allLinkLabel: '全部订单',
    inProgressLabel: '进行中',
    inProgressIcon: '/static/me-icons/order-progress.png',
    waitReceiveLabel: '待查收',
    waitReceiveIcon: '/static/me-icons/order-inbox.png',
  },
  food: {
    allLinkLabel: '全部鲜食',
    inProgressLabel: '制作中',
    inProgressIcon: '/static/me-icons/order-cook.png',
    waitReceiveLabel: '待收货',
    waitReceiveIcon: '/static/me-icons/order-truck.png',
  },
  supplement: {
    allLinkLabel: '全部补剂',
    inProgressLabel: '待发货',
    inProgressIcon: '/static/me-icons/order-pack.png',
    waitReceiveLabel: '待收货',
    waitReceiveIcon: '/static/me-icons/order-truck.png',
  },
  custom: {
    allLinkLabel: '全部定制',
    inProgressLabel: '定制中',
    inProgressIcon: '/static/me-icons/order-design.png',
    waitReceiveLabel: '待确认',
    waitReceiveIcon: '/static/me-icons/order-confirm.png',
  },
};

export function getOrderBucketForType(
  orderType: MeOrderType,
  summary: MeOrderSummaryData,
): MeOrderBucket {
  if (orderType === 'ALL') return summary;
  return summary.byType[orderType];
}

export function getOrderAllLinkText(
  orderType: MeOrderType,
  summary: MeOrderSummaryData,
  fallbackAllTotal = 0,
  summaryLoaded = true,
): string {
  const label = TYPE_META[orderType].allLinkLabel;
  const count =
    orderType === 'ALL'
      ? summaryLoaded
        ? summary.total
        : fallbackAllTotal
      : summary.byType[orderType].total;
  return count > 0 ? `${label} (${count})` : label;
}

export function hasActiveOrdersForType(
  orderType: MeOrderType,
  summary: MeOrderSummaryData,
): boolean {
  const bucket = getOrderBucketForType(orderType, summary);
  return (
    bucket.pendingPayment > 0 ||
    bucket.inProgress > 0 ||
    bucket.waitReceive > 0 ||
    bucket.aftersale > 0
  );
}

export function getOrderShortcutsForType(
  orderType: MeOrderType,
  summary: MeOrderSummaryData,
): MeOrderShortcutItem[] {
  const meta = TYPE_META[orderType];
  const bucket = getOrderBucketForType(orderType, summary);

  return [
    {
      status: 'PENDING_PAYMENT',
      label: '待付款',
      icon: '/static/me-icons/order-pay.png',
      count: bucket.pendingPayment,
      showBadge: bucket.pendingPayment > 0,
    },
    {
      status: 'IN_PROGRESS',
      label: meta.inProgressLabel,
      icon: meta.inProgressIcon,
      count: bucket.inProgress,
      showBadge: bucket.inProgress > 0,
    },
    {
      status: 'WAIT_RECEIVE',
      label: meta.waitReceiveLabel,
      icon: meta.waitReceiveIcon,
      count: bucket.waitReceive,
      showBadge: bucket.waitReceive > 0,
    },
    {
      status: 'COMPLETED',
      label: '已完成',
      icon: '/static/me-icons/order-check.png',
      count: bucket.completed,
      // 已完成是历史累计，不挂红色角标制造焦虑
      showBadge: false,
    },
    {
      status: 'AFTERSALE',
      label: '售后中',
      icon: '/static/me-icons/order-aftersale.png',
      count: bucket.aftersale,
      showBadge: bucket.aftersale > 0,
    },
  ];
}

export function getSpotlightForType(
  orderType: MeOrderType,
  summary: MeOrderSummaryData,
): MeOrderSpotlight | null {
  if (orderType === 'ALL') return summary.spotlights.all;
  return summary.spotlights[orderType];
}

export function buildOrdersListUrl(
  status: MeOrderStatusKey | 'ALL' = 'ALL',
  orderType: MeOrderType = 'ALL',
): string {
  const params = [`status=${encodeURIComponent(status)}`];
  if (orderType !== 'ALL') {
    params.push(`type=${encodeURIComponent(orderType)}`);
  }
  return `/pages/orders-list/index?${params.join('&')}`;
}

export function resolveSpotlightUrl(spotlight: MeOrderSpotlight): string {
  if (spotlight.orderType === 'food') {
    return `/pages/order-detail/index?id=${encodeURIComponent(spotlight.targetId)}`;
  }
  if (spotlight.orderType === 'supplement') {
    return `/pages/supplement-order-detail/index?orderId=${encodeURIComponent(spotlight.targetId)}`;
  }
  return `/pages/custom-recipe/order-detail?orderId=${encodeURIComponent(spotlight.targetId)}`;
}

export function maskPhoneNumber(phone?: string | null): string {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  if (/^\d{11}$/.test(raw)) {
    return `${raw.slice(0, 3)}****${raw.slice(7)}`;
  }
  if (raw.length >= 7) {
    return `${raw.slice(0, 3)}****${raw.slice(-2)}`;
  }
  return raw;
}

export function formatDogMetaShort(dog: {
  currentWeightKg?: number | null;
  birthday?: string | null;
}): string {
  const parts: string[] = [];
  if (
    dog.currentWeightKg !== null &&
    dog.currentWeightKg !== undefined &&
    Number.isFinite(Number(dog.currentWeightKg)) &&
    Number(dog.currentWeightKg) > 0
  ) {
    parts.push(`${Number(dog.currentWeightKg)}kg`);
  }
  if (dog.birthday) {
    const birth = new Date(dog.birthday);
    if (!Number.isNaN(birth.getTime())) {
      const now = new Date();
      let months =
        (now.getFullYear() - birth.getFullYear()) * 12 +
        (now.getMonth() - birth.getMonth());
      if (now.getDate() < birth.getDate()) months -= 1;
      if (months >= 12) {
        parts.push(`${Math.floor(months / 12)}岁`);
      } else if (months >= 1) {
        parts.push(`${months}个月`);
      } else if (months >= 0) {
        parts.push('未满月');
      }
    }
  }
  return parts.join(' · ');
}
