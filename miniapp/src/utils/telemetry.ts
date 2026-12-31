/**
 * 顾客全触点行为与卡点统一采集 SDK（内存攒批合并上报版）
 *
 * 设计铁律：
 *   1. 绝不抢占微信小程序 10 个并发请求上限：所有事件先进内存队列，
 *      攒满 10 条 / 空闲 6 秒 / App 切后台 onHide 时打包成 1 个请求静默发送；
 *   2. 绝不阻塞主流程：上报失败静默丢弃，不弹窗、不重试风暴；
 *   3. 自动过滤员工工作台页面（pages/staff-*）并自动标记「普通用户测试模式」；
 *   4. 隐私红线：绝不采集输入明文、手机号、详细地址、剪贴板原文。
 */
import { getBaseUrl } from './config';
import { getCustomerTestModeState } from './customer-test-mode';

declare const wx: any;

export type TelemetryEventType =
  | 'PAGE_VIEW'
  | 'PAGE_LEAVE'
  | 'FUNNEL_STEP'
  | 'FRICTION'
  | 'SYSTEM_ERROR'
  | 'UPLOAD_ERROR'
  | 'AUTH_EXPIRED'
  | 'WECHAT_NATIVE'
  | 'NOTIFICATION_AUTH'
  | 'CS_ACTION'
  | 'SHARE_ACTION'
  | 'SEARCH_ACTION'
  | 'AI_SCAN';

export type TelemetryFunnelKey =
  | 'auth_address'
  | 'dog_profile'
  | 'fresh_food'
  | 'tasting_pack'
  | 'custom_recipe'
  | 'supplement_diy'
  | 'health_share'
  | 'me_fulfillment'
  | 'wecom_cs'
  | 'notification';

export interface TelemetryEventPayload {
  eventType: TelemetryEventType;
  eventName: string;
  funnelKey?: TelemetryFunnelKey | string | null;
  stepKey?: string | null;
  pagePath?: string | null;
  prevPagePath?: string | null;
  durationMs?: number | null;
  recipeId?: string | null;
  dogId?: string | null;
  orderId?: string | null;
  properties?: Record<string, any> | null;
}

interface QueuedTelemetryEvent extends TelemetryEventPayload {
  sessionId: string;
  visitorId: string;
  entryChannel: string;
  envVersion: string;
  appVersion: string;
  customerTestMode: boolean;
  clientTime: number;
}

const FUNNEL_SESSION_KEY = 'funnel_session_id';
const VISITOR_ID_KEY = 'telemetry_visitor_id';
const MAX_QUEUE_SIZE = 80;
const BATCH_FLUSH_THRESHOLD = 10;
const FLUSH_DEBOUNCE_MS = 6000;

let queue: QueuedTelemetryEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let currentEntryChannel = 'direct';
let cachedEnvVersion: string | null = null;
let cachedAppVersion: string | null = null;
let hooksInstalled = false;

let activePagePath = '';
let activePageEnteredAt = 0;
let lastPagePath = '';
let lastPageVisitedAt = 0;
let secondLastPagePath = '';
const tapBurstTracker = new Map<string, { count: number; firstAt: number }>();

export function normalizeMiniappPagePath(raw?: string | null): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  return value.split('?')[0].replace(/^\/+/, '').slice(0, 180);
}

export function isStaffRoute(pagePath?: string | null): boolean {
  const norm = normalizeMiniappPagePath(pagePath);
  return norm.startsWith('pages/staff-');
}

export function mapWechatSceneToChannel(
  scene?: number | string | null,
  query?: Record<string, any> | null,
): string {
  const fromQuery = String(query?.from || query?.entrySource || '').toLowerCase();
  if (fromQuery.includes('service_notice') || fromQuery.includes('subscribe')) {
    return 'service_notice';
  }
  if (fromQuery.includes('wecom') || fromQuery.includes('cs')) {
    return 'wecom_card';
  }
  if (fromQuery.includes('share')) {
    return 'share_friend';
  }

  const code = Number(scene || 0);
  if (code === 1007 || code === 1008) return 'share_friend';
  if (code === 1154 || code === 1155) return 'share_timeline';
  if (code === 1014 || code === 1043 || code === 1107) return 'service_notice';
  if (code === 1158 || code === 1173 || code === 1073) return 'wecom_card';
  if ([1011, 1012, 1013, 1047, 1048, 1049].includes(code)) return 'qrcode';
  if ([1005, 1006, 1042, 1053].includes(code)) return 'search';
  return 'direct';
}

export function getTelemetrySessionId(): string {
  try {
    const existing = uni.getStorageSync(FUNNEL_SESSION_KEY);
    if (existing && typeof existing === 'string') return existing;
    const generated = `fs_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 10)}`;
    uni.setStorageSync(FUNNEL_SESSION_KEY, generated);
    return generated;
  } catch {
    return `fs_${Date.now().toString(36)}`;
  }
}

export function getTelemetryVisitorId(): string {
  try {
    const existing = uni.getStorageSync(VISITOR_ID_KEY);
    if (existing && typeof existing === 'string') return existing;
    const generated = `cv_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 10)}`;
    uni.setStorageSync(VISITOR_ID_KEY, generated);
    return generated;
  } catch {
    return `cv_${Date.now().toString(36)}`;
  }
}

function resolveEnvInfo(): { envVersion: string; appVersion: string } {
  if (cachedEnvVersion && cachedAppVersion !== null) {
    return { envVersion: cachedEnvVersion, appVersion: cachedAppVersion };
  }
  try {
    const info =
      (typeof uni !== 'undefined' && (uni as any).getAccountInfoSync?.()) ||
      (typeof wx !== 'undefined' && wx.getAccountInfoSync?.());
    const env = String(info?.miniProgram?.envVersion || '').toLowerCase();
    cachedEnvVersion =
      env === 'trial' || env === 'develop' || env === 'release'
        ? env
        : 'release';
    cachedAppVersion = String(info?.miniProgram?.version || '1.1.0').slice(0, 40);
  } catch {
    cachedEnvVersion = 'release';
    cachedAppVersion = '1.1.0';
  }
  return { envVersion: cachedEnvVersion, appVersion: cachedAppVersion };
}

function getCurrentPageRouteSafe(): string {
  try {
    if (typeof getCurrentPages !== 'function') return activePagePath;
    const pages = getCurrentPages();
    const cur = pages[pages.length - 1] as any;
    return normalizeMiniappPagePath(cur?.route || activePagePath);
  } catch {
    return activePagePath;
  }
}

export function inferFunnelKeyForPage(pagePath: string): TelemetryFunnelKey | null {
  if (
    pagePath.startsWith('pages/login') ||
    pagePath.startsWith('pages/phone-bind') ||
    pagePath.startsWith('pages/address-') ||
    pagePath.startsWith('pages/profile-setup') ||
    pagePath.startsWith('pages/account-settings')
  ) {
    return 'auth_address';
  }
  if (
    pagePath.startsWith('pages/dog-create') ||
    pagePath.startsWith('pages/dog-profile-')
  ) {
    return 'dog_profile';
  }
  if (
    pagePath.startsWith('pages/tasting-pack/')
  ) {
    return 'tasting_pack';
  }
  if (
    pagePath.startsWith('pages/home') ||
    pagePath.startsWith('pages/recipe-detail') ||
    pagePath.startsWith('pages/recipe-nutrition-report') ||
    pagePath.startsWith('pages/recipe-order') ||
    pagePath.startsWith('pages/fresh-cart') ||
    pagePath.startsWith('pages/checkout') ||
    pagePath.startsWith('pages/calculate-portion') ||
    pagePath.startsWith('pages/favorite-recipes')
  ) {
    return 'fresh_food';
  }
  if (pagePath.startsWith('pages/custom-recipe/')) {
    return 'custom_recipe';
  }
  if (
    pagePath.startsWith('pages/supplement-') ||
    pagePath.startsWith('pages/diy-sheet') ||
    pagePath.startsWith('pages/recipe-diy')
  ) {
    return 'supplement_diy';
  }
  if (
    pagePath.startsWith('pages/dog-health/') ||
    pagePath.startsWith('pages/weight-goal-plan/') ||
    pagePath.startsWith('pages/shared-health')
  ) {
    return 'health_share';
  }
  if (
    pagePath.startsWith('pages/me/') ||
    pagePath.startsWith('pages/orders-list') ||
    pagePath.startsWith('pages/order-detail') ||
    pagePath.startsWith('pages/order-shipping-notice') ||
    pagePath.startsWith('pages/logistics-track') ||
    pagePath.startsWith('pages/aftersale-apply') ||
    pagePath.startsWith('pages/feedback-') ||
    pagePath.startsWith('pages/shared-photos')
  ) {
    return 'me_fulfillment';
  }
  if (pagePath.startsWith('pages/customer-service-entry')) {
    return 'wecom_cs';
  }
  if (pagePath.startsWith('pages/messages/')) {
    return 'notification';
  }
  return null;
}

export function initTelemetryLaunch(options?: any): void {
  try {
    const launch =
      options ||
      (typeof uni !== 'undefined' && (uni as any).getLaunchOptionsSync?.()) ||
      {};
    currentEntryChannel = mapWechatSceneToChannel(launch?.scene, launch?.query);
  } catch {
    currentEntryChannel = 'direct';
  }
}

export function trackTelemetryEvent(payload: TelemetryEventPayload): void {
  try {
    const pagePath =
      normalizeMiniappPagePath(payload.pagePath) || getCurrentPageRouteSafe();
    if (isStaffRoute(pagePath)) return;

    const { envVersion, appVersion } = resolveEnvInfo();
    const testMode = Boolean(getCustomerTestModeState()?.active);

    const event: QueuedTelemetryEvent = {
      ...payload,
      pagePath: pagePath || null,
      prevPagePath:
        payload.prevPagePath !== undefined
          ? normalizeMiniappPagePath(payload.prevPagePath) || null
          : lastPagePath || null,
      funnelKey: payload.funnelKey || inferFunnelKeyForPage(pagePath),
      sessionId: getTelemetrySessionId(),
      visitorId: getTelemetryVisitorId(),
      entryChannel: currentEntryChannel,
      envVersion,
      appVersion,
      customerTestMode: testMode,
      clientTime: Date.now(),
    };

    if (queue.length >= MAX_QUEUE_SIZE) {
      queue.shift();
    }
    queue.push(event);

    if (queue.length >= BATCH_FLUSH_THRESHOLD) {
      void flushTelemetryQueue();
    } else {
      scheduleFlush();
    }
  } catch {
    // 旁路能力绝不影响业务
  }
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushTelemetryQueue();
  }, FLUSH_DEBOUNCE_MS);
}

export function flushTelemetryQueue(): void {
  if (flushing || queue.length === 0) return;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }

  const batch = queue.splice(0, 40);
  flushing = true;

  try {
    const baseUrl = getBaseUrl();
    const token = uni.getStorageSync?.('token') || '';
    const header: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      header.Authorization = `Bearer ${token}`;
    }

    const reqFn =
      (typeof uni !== 'undefined' && typeof uni.request === 'function'
        ? uni.request.bind(uni)
        : null) ||
      (typeof wx !== 'undefined' && typeof wx.request === 'function'
        ? wx.request.bind(wx)
        : null);

    if (!reqFn) {
      flushing = false;
      return;
    }

    reqFn({
      url: `${baseUrl}/analytics/telemetry/batch`,
      method: 'POST',
      header,
      timeout: 6000,
      data: { events: batch },
      complete: () => {
        flushing = false;
        if (queue.length >= BATCH_FLUSH_THRESHOLD) {
          void flushTelemetryQueue();
        }
      },
    });
  } catch {
    flushing = false;
  }
}

export function trackPageEnter(route: string): void {
  const pagePath = normalizeMiniappPagePath(route);
  if (!pagePath || isStaffRoute(pagePath)) return;

  const now = Date.now();
  // Detect rapid back-and-forth bounce (A -> B -> A within 15s)
  if (
    lastPagePath &&
    lastPagePath === pagePath &&
    activePagePath &&
    activePagePath !== pagePath &&
    now - lastPageVisitedAt < 15_000
  ) {
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'rapid_page_bounce',
      pagePath,
      prevPagePath: activePagePath,
      properties: {
        bouncedFrom: activePagePath,
      },
    });
  }

  secondLastPagePath = lastPagePath;
  lastPagePath = activePagePath;
  lastPageVisitedAt = now;
  activePagePath = pagePath;
  activePageEnteredAt = now;

  trackTelemetryEvent({
    eventType: 'PAGE_VIEW',
    eventName: 'page_view',
    pagePath,
    prevPagePath: lastPagePath || null,
  });
}

export function trackPageLeave(route: string): void {
  const pagePath = normalizeMiniappPagePath(route);
  if (!pagePath || isStaffRoute(pagePath)) return;
  if (activePagePath !== pagePath || !activePageEnteredAt) return;

  const durationMs = Math.max(0, Date.now() - activePageEnteredAt);
  activePageEnteredAt = 0;

  trackTelemetryEvent({
    eventType: 'PAGE_LEAVE',
    eventName: 'page_leave',
    pagePath,
    durationMs,
  });
}

/** 连续狂点检测（同一目标 4 秒内连点 >= 3 次记一次 FRICTION） */
export function trackRageTap(
  targetKey: string,
  funnelKey?: TelemetryFunnelKey,
  extra?: Record<string, any>,
): void {
  const now = Date.now();
  const prev = tapBurstTracker.get(targetKey);
  if (!prev || now - prev.firstAt > 4000) {
    tapBurstTracker.set(targetKey, { count: 1, firstAt: now });
    return;
  }
  prev.count += 1;
  if (prev.count === 3) {
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'rage_tap',
      funnelKey,
      properties: { target: targetKey, ...(extra || {}) },
    });
  }
}

/** 安装全局页面生命周期 + 文件上传 + 微信订阅弹窗统一拦截（覆盖全站 59 页与双通道） */
export function installTelemetryAppHooks(app: any): void {
  if (hooksInstalled) return;
  hooksInstalled = true;

  // 1. Global Vue mixin for all pages: enter / leave / share
  if (app && typeof app.mixin === 'function') {
    app.mixin({
      onShow(this: any) {
        try {
          const route = this?.$scope?.route || getCurrentPageRouteSafe();
          if (route) trackPageEnter(route);
        } catch {
          /* ignore */
        }
      },
      onHide(this: any) {
        try {
          const route = this?.$scope?.route || activePagePath;
          if (route) trackPageLeave(route);
        } catch {
          /* ignore */
        }
      },
      onUnload(this: any) {
        try {
          const route = this?.$scope?.route || activePagePath;
          if (route) trackPageLeave(route);
        } catch {
          /* ignore */
        }
      },
      onShareAppMessage(this: any) {
        try {
          const route = this?.$scope?.route || getCurrentPageRouteSafe();
          if (route && !isStaffRoute(route)) {
            trackTelemetryEvent({
              eventType: 'SHARE_ACTION',
              eventName: 'share_app_message',
              funnelKey: 'health_share',
              pagePath: route,
            });
          }
        } catch {
          /* ignore */
        }
      },
    });
  }

  // 2. Global uni.uploadFile interceptor: captures all avatar / aftersale / AI OCR image upload errors & slow uploads
  try {
    if (typeof uni !== 'undefined' && typeof uni.addInterceptor === 'function') {
      uni.addInterceptor('uploadFile', {
        invoke(args: any) {
          if (args && typeof args === 'object') {
            args.__telemetryStart = Date.now();
          }
        },
        success(res: any, args: any) {
          const durationMs = args?.__telemetryStart
            ? Date.now() - args.__telemetryStart
            : undefined;
          const endpoint = sanitizeEndpointPath(args?.url);
          if (res?.statusCode && res.statusCode >= 400) {
            trackTelemetryEvent({
              eventType: 'UPLOAD_ERROR',
              eventName: 'upload_http_error',
              durationMs,
              properties: { endpoint, statusCode: res.statusCode },
            });
          } else if (durationMs && durationMs >= 8000) {
            trackTelemetryEvent({
              eventType: 'FRICTION',
              eventName: 'upload_slow',
              durationMs,
              properties: { endpoint },
            });
          }
        },
        fail(err: any, args: any) {
          const durationMs = args?.__telemetryStart
            ? Date.now() - args.__telemetryStart
            : undefined;
          const endpoint = sanitizeEndpointPath(args?.url);
          trackTelemetryEvent({
            eventType: 'UPLOAD_ERROR',
            eventName: 'upload_network_error',
            durationMs,
            properties: {
              endpoint,
              reason: String(err?.errMsg || 'upload_fail').slice(0, 80),
            },
          });
        },
      });

      // 3. Global uni.requestSubscribeMessage interceptor: captures every subscription prompt outcome
      uni.addInterceptor('requestSubscribeMessage', {
        success(res: any, args: any) {
          const tmplIds: string[] = Array.isArray(args?.tmplIds)
            ? args.tmplIds
            : [];
          const accepted = tmplIds.filter((id) => res?.[id] === 'accept').length;
          const rejected = tmplIds.filter((id) => res?.[id] === 'reject').length;
          const result =
            accepted > 0 ? 'accept' : rejected > 0 ? 'reject' : 'other';
          trackTelemetryEvent({
            eventType: 'NOTIFICATION_AUTH',
            eventName: 'subscribe_auth_result',
            funnelKey: 'notification',
            properties: {
              result,
              templateCount: tmplIds.length,
              acceptedCount: accepted,
              rejectedCount: rejected,
            },
          });
        },
        fail(err: any) {
          const errCode = Number(err?.errCode || 0);
          const result = errCode === 20004 ? 'main_switch_off' : 'error';
          trackTelemetryEvent({
            eventType: 'NOTIFICATION_AUTH',
            eventName: 'subscribe_auth_result',
            funnelKey: 'notification',
            properties: {
              result,
              errCode: errCode || undefined,
            },
          });
        },
      });
    }
  } catch {
    /* ignore */
  }
}

export function sanitizeEndpointPath(rawUrl?: string | null): string {
  const str = String(rawUrl || '').trim();
  if (!str) return 'unknown';
  const withoutOrigin = str.replace(/^https?:\/\/[^/]+/i, '');
  const withoutQuery = withoutOrigin.split('?')[0];
  // Replace UUIDs / numeric IDs with :id so aggregation groups cleanly
  return withoutQuery
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      ':id',
    )
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .slice(0, 100);
}

/** Testing helper */
export function __resetTelemetryForTests(): void {
  queue = [];
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  flushing = false;
  currentEntryChannel = 'direct';
  activePagePath = '';
  activePageEnteredAt = 0;
  lastPagePath = '';
  secondLastPagePath = '';
  tapBurstTracker.clear();
}

export function __getTelemetryQueueLengthForTests(): number {
  return queue.length;
}
