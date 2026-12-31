/**
 * 顾客全触点行为与卡点统一采集 SDK（内存攒批合并上报版）
 *
 * 设计铁律：
 *   1. 绝不抢占微信小程序 10 个并发请求上限：所有事件先进内存队列，
 *      攒满 10 条 / 空闲 6 秒 / App 切后台 onHide 时打包成 1 个请求静默发送；
 *   2. 绝不阻塞主流程：上报失败静默丢弃，不弹窗、不重试风暴；
 *   3. 自动过滤员工工作台页面（pages/staff-*）并自动标记「普通用户测试模式」；
 *   4. 隐私红线：绝不采集输入明文、手机号、详细地址、剪贴板原文；
 *   5. 严禁挂载全局 onShareAppMessage 混入，避免覆盖页面自定义分享链接或误开员工页转发菜单。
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
const SESSION_STATE_KEY = 'telemetry_session_state';
const VISITOR_ID_KEY = 'telemetry_visitor_id';
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const RAPID_BOUNCE_MAX_DWELL_MS = 4000;
const MAX_QUEUE_SIZE = 80;
const BATCH_FLUSH_THRESHOLD = 10;
const FLUSH_DEBOUNCE_MS = 6000;

let queue: QueuedTelemetryEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let pendingForceFlush = false;
let currentEntryChannel = 'direct';
let cachedEnvVersion: string | null = null;
let cachedAppVersion: string | null = null;
let hooksInstalled = false;

let currentSessionId = '';
let lastActivityAt = 0;

let activePagePath = '';
let activePageEnteredAt = 0;
let lastPagePath = '';
const tapBurstTracker = new Map<string, { count: number; firstAt: number }>();

function generateSessionId(): string {
  return `fs_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

function persistSessionState(id: string, activeAt: number): void {
  currentSessionId = id;
  lastActivityAt = activeAt;
  try {
    uni.setStorageSync(FUNNEL_SESSION_KEY, id);
    uni.setStorageSync(SESSION_STATE_KEY, { id, lastActiveAt: activeAt });
  } catch {
    /* ignore */
  }
}

export function rotateTelemetrySession(): string {
  const now = Date.now();
  const nextId = generateSessionId();
  persistSessionState(nextId, now);
  return nextId;
}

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
  const now = Date.now();
  if (currentSessionId) {
    if (lastActivityAt && now - lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
      return rotateTelemetrySession();
    }
    lastActivityAt = now;
    return currentSessionId;
  }

  try {
    const state = uni.getStorageSync(SESSION_STATE_KEY);
    if (
      state &&
      typeof state === 'object' &&
      typeof state.id === 'string' &&
      state.id
    ) {
      const storedAt = Number(state.lastActiveAt || 0);
      if (storedAt > 0 && now - storedAt <= SESSION_IDLE_TIMEOUT_MS) {
        persistSessionState(state.id, now);
        return state.id;
      }
    }
  } catch {
    /* ignore */
  }

  return rotateTelemetrySession();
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
    pagePath.startsWith('pages/account-settings') ||
    pagePath.startsWith('pages/privacy') ||
    pagePath.startsWith('pages/terms')
  ) {
    return 'auth_address';
  }
  if (
    pagePath.startsWith('pages/dog-profile-health') ||
    pagePath.startsWith('pages/dog-health/') ||
    pagePath.startsWith('pages/weight-goal-plan/') ||
    pagePath.startsWith('pages/shared-health')
  ) {
    return 'health_share';
  }
  if (
    pagePath.startsWith('pages/dog-create') ||
    pagePath.startsWith('pages/dog-profile-')
  ) {
    return 'dog_profile';
  }
  if (pagePath.startsWith('pages/tasting-pack/')) {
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
    pagePath.startsWith('pages/supplement-order-detail') ||
    pagePath.startsWith('pages/supplement-aftersale') ||
    pagePath.startsWith('pages/me/') ||
    pagePath.startsWith('pages/orders-list') ||
    pagePath.startsWith('pages/order-detail') ||
    pagePath.startsWith('pages/order-shipping-notice') ||
    pagePath.startsWith('pages/logistics-track') ||
    pagePath.startsWith('pages/aftersale-apply') ||
    pagePath.startsWith('pages/feedback-') ||
    pagePath.startsWith('pages/shared-photos') ||
    pagePath.startsWith('pages/recipe-designer/')
  ) {
    return 'me_fulfillment';
  }
  if (
    pagePath.startsWith('pages/supplement-') ||
    pagePath.startsWith('pages/diy-sheet') ||
    pagePath.startsWith('pages/recipe-diy')
  ) {
    return 'supplement_diy';
  }
  if (pagePath.startsWith('pages/customer-service-entry')) {
    return 'wecom_cs';
  }
  if (pagePath.startsWith('pages/messages/')) {
    return 'notification';
  }
  return null;
}

/** 冷启动初始化：刷新进入渠道并开启新的单次访问会话 */
export function initTelemetryLaunch(options?: any, rotateSession = true): void {
  try {
    const launch =
      options ||
      (typeof uni !== 'undefined' && (uni as any).getLaunchOptionsSync?.()) ||
      {};
    currentEntryChannel = mapWechatSceneToChannel(launch?.scene, launch?.query);
  } catch {
    currentEntryChannel = 'direct';
  }
  if (rotateSession) {
    rotateTelemetrySession();
  }
}

/** 前台恢复检查：闲置超过 30 分钟自动切换为新会话，并刷新场景渠道 */
export function touchTelemetrySession(options?: any): void {
  if (options?.scene || options?.query) {
    currentEntryChannel = mapWechatSceneToChannel(options?.scene, options?.query);
  }
  const now = Date.now();
  if (!currentSessionId || (lastActivityAt && now - lastActivityAt > SESSION_IDLE_TIMEOUT_MS)) {
    rotateTelemetrySession();
  } else {
    persistSessionState(currentSessionId, now);
  }
}

/** 退出登录或切换账号时先刷出旧会话残余事件，再立即轮换新会话号防串账号 */
export function resetTelemetrySessionOnAuthChange(): void {
  flushTelemetryQueue(true);
  rotateTelemetrySession();
}

export function trackTelemetryEvent(payload: TelemetryEventPayload): void {
  try {
    const pagePath =
      normalizeMiniappPagePath(payload.pagePath) || getCurrentPageRouteSafe();
    if (isStaffRoute(pagePath)) return;

    const { envVersion, appVersion } = resolveEnvInfo();
    const testMode = Boolean(getCustomerTestModeState()?.active);
    const sessionId = getTelemetrySessionId();
    const now = Date.now();
    persistSessionState(sessionId, now);

    const event: QueuedTelemetryEvent = {
      ...payload,
      pagePath: pagePath || null,
      prevPagePath:
        payload.prevPagePath !== undefined
          ? normalizeMiniappPagePath(payload.prevPagePath) || null
          : lastPagePath || null,
      funnelKey: payload.funnelKey || inferFunnelKeyForPage(pagePath),
      sessionId,
      visitorId: getTelemetryVisitorId(),
      entryChannel: currentEntryChannel,
      envVersion,
      appVersion,
      customerTestMode: testMode,
      clientTime: now,
    };

    if (queue.length >= MAX_QUEUE_SIZE) {
      queue.shift();
    }
    queue.push(event);

    if (queue.length >= BATCH_FLUSH_THRESHOLD) {
      void flushTelemetryQueue(false);
    } else {
      scheduleFlush();
    }
  } catch {
    // 旁路能力绝不影响业务
  }
}

/** 在页面原有 onShareAppMessage / onShareTimeline 内只读打点，绝不修改返回值 */
export function trackShareAction(
  channel: 'app_message' | 'timeline',
  pagePath?: string | null,
  extra?: Record<string, any>,
): void {
  const route = normalizeMiniappPagePath(pagePath) || getCurrentPageRouteSafe();
  if (!route || isStaffRoute(route)) return;
  trackTelemetryEvent({
    eventType: 'SHARE_ACTION',
    eventName: channel === 'timeline' ? 'share_timeline' : 'share_app_message',
    funnelKey: 'health_share',
    pagePath: route,
    properties: {
      channel,
      ...(extra || {}),
    },
  });
}

/** 长表单未提交弃填追踪器（只记录字段标识，严禁记录输入明文） */
export function createFormAbandonTracker(
  formName: string,
  funnelKey: TelemetryFunnelKey,
) {
  let lastTouchedField = '';
  let submitted = false;
  let reported = false;

  return {
    touch(fieldKey: string) {
      if (fieldKey) {
        lastTouchedField = String(fieldKey).slice(0, 48);
      }
    },
    markSubmitted() {
      submitted = true;
    },
    onLeave() {
      if (submitted || reported || !lastTouchedField) return;
      reported = true;
      trackTelemetryEvent({
        eventType: 'FRICTION',
        eventName: 'form_field_abandoned',
        funnelKey,
        properties: {
          form: formName,
          field: lastTouchedField,
        },
      });
    },
  };
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushTelemetryQueue(false);
  }, FLUSH_DEBOUNCE_MS);
}

export function flushTelemetryQueue(force = false): void {
  if (queue.length === 0) return;
  if (flushing) {
    if (force) pendingForceFlush = true;
    return;
  }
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
        const shouldForce = pendingForceFlush;
        pendingForceFlush = false;
        if (shouldForce && queue.length > 0) {
          void flushTelemetryQueue(true);
        } else if (queue.length >= BATCH_FLUSH_THRESHOLD) {
          void flushTelemetryQueue(false);
        } else if (queue.length > 0) {
          scheduleFlush();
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
  // 仅当进入 B 页停留极短（< 4 秒）后立刻折返上一页 A 时，才记为异常折返（避免正常阅读后点返回误报）
  if (
    lastPagePath &&
    lastPagePath === pagePath &&
    activePagePath &&
    activePagePath !== pagePath &&
    activePageEnteredAt > 0 &&
    now - activePageEnteredAt < RAPID_BOUNCE_MAX_DWELL_MS
  ) {
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'rapid_page_bounce',
      pagePath,
      prevPagePath: activePagePath,
      durationMs: now - activePageEnteredAt,
      properties: {
        bouncedFrom: activePagePath,
      },
    });
  }

  if (activePagePath !== pagePath) {
    lastPagePath = activePagePath;
  }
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

/** 安装全局页面生命周期 + 文件上传 + 微信订阅弹窗统一拦截（覆盖全站顾客页，不挂载分享混入） */
export function installTelemetryAppHooks(app: any): void {
  if (hooksInstalled) return;
  hooksInstalled = true;

  // 1. Global Vue mixin strictly scoped to page instances (never App.vue or child components, and NEVER onShareAppMessage)
  if (app && typeof app.mixin === 'function') {
    app.mixin({
      onShow(this: any) {
        try {
          if (this?.$mpType && this.$mpType !== 'page') return;
          const route = this?.$scope?.route;
          if (route) trackPageEnter(route);
        } catch {
          /* ignore */
        }
      },
      onHide(this: any) {
        try {
          if (this?.$mpType && this.$mpType !== 'page') return;
          const route = this?.$scope?.route;
          if (route) trackPageLeave(route);
        } catch {
          /* ignore */
        }
      },
      onUnload(this: any) {
        try {
          if (this?.$mpType && this.$mpType !== 'page') return;
          const route = this?.$scope?.route;
          if (route) trackPageLeave(route);
        } catch {
          /* ignore */
        }
      },
    });
  }

  // 2. Global uni.uploadFile interceptor: captures HTTP errors, HTTP 200 biz code !== 0, and slow uploads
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
            return;
          }

          // Also catch HTTP 200 responses with JSON business error code !== 0
          let bizCode: number | null = null;
          let bizMsg = '';
          if (res?.data) {
            try {
              const parsed =
                typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
              if (
                parsed &&
                typeof parsed === 'object' &&
                typeof parsed.code === 'number' &&
                parsed.code !== 0
              ) {
                bizCode = parsed.code;
                bizMsg = String(parsed.message || 'biz_error').slice(0, 80);
              }
            } catch {
              /* non-JSON response ignored */
            }
          }

          if (bizCode !== null) {
            trackTelemetryEvent({
              eventType: 'UPLOAD_ERROR',
              eventName: 'upload_biz_error',
              durationMs,
              properties: {
                endpoint,
                code: bizCode,
                reason: bizMsg,
              },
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

      // 3. Global uni.requestSubscribeMessage interceptor: distinguishes accept / reject / ban / main_switch_off
      uni.addInterceptor('requestSubscribeMessage', {
        success(res: any, args: any) {
          const tmplIds: string[] = Array.isArray(args?.tmplIds)
            ? args.tmplIds
            : [];
          const accepted = tmplIds.filter((id) => res?.[id] === 'accept').length;
          const banned = tmplIds.filter((id) => res?.[id] === 'ban').length;
          const rejected = tmplIds.filter((id) => res?.[id] === 'reject').length;
          const result =
            accepted > 0
              ? 'accept'
              : banned > 0
                ? 'ban'
                : rejected > 0
                  ? 'reject'
                  : 'other';
          trackTelemetryEvent({
            eventType: 'NOTIFICATION_AUTH',
            eventName: 'subscribe_auth_result',
            funnelKey: 'notification',
            properties: {
              result,
              templateCount: tmplIds.length,
              acceptedCount: accepted,
              rejectedCount: rejected,
              bannedCount: banned,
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
  pendingForceFlush = false;
  currentEntryChannel = 'direct';
  currentSessionId = '';
  lastActivityAt = 0;
  activePagePath = '';
  activePageEnteredAt = 0;
  lastPagePath = '';
  tapBurstTracker.clear();
}

export function __getTelemetryQueueLengthForTests(): number {
  return queue.length;
}
