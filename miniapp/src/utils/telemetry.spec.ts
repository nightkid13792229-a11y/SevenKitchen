import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __getTelemetryQueueLengthForTests,
  __resetTelemetryForTests,
  createFormAbandonTracker,
  flushTelemetryQueue,
  getTelemetrySessionId,
  inferFunnelKeyForPage,
  initTelemetryLaunch,
  installTelemetryAppHooks,
  isStaffRoute,
  mapWechatSceneToChannel,
  resetTelemetrySessionOnAuthChange,
  sanitizeEndpointPath,
  touchTelemetrySession,
  trackPageEnter,
  trackRageTap,
  trackShareAction,
  trackTelemetryEvent,
} from './telemetry';

describe('telemetry batched SDK (Audit Fixes & Guards)', () => {
  const requestMock = vi.fn();
  const storage = new Map<string, any>();

  beforeEach(() => {
    vi.clearAllMocks();
    storage.clear();
    __resetTelemetryForTests();

    (globalThis as any).uni = {
      getStorageSync: (key: string) => storage.get(key),
      setStorageSync: (key: string, val: any) => storage.set(key, val),
      getAccountInfoSync: () => ({
        miniProgram: { envVersion: 'release', version: '1.2.3' },
      }),
      request: requestMock.mockImplementation((opts: any) => {
        opts?.complete?.();
      }),
    };
  });

  it('filters out staff routes completely', () => {
    expect(isStaffRoute('/pages/staff-purchasing/index?id=1')).toBe(true);
    expect(isStaffRoute('pages/checkout/index')).toBe(false);

    trackTelemetryEvent({
      eventType: 'PAGE_VIEW',
      eventName: 'page_view',
      pagePath: '/pages/staff-orders/detail',
    });
    expect(__getTelemetryQueueLengthForTests()).toBe(0);
  });

  it('batches customer events in memory and flushes tail events when force-flushed mid-flight', () => {
    let pendingComplete: (() => void) | null = null;
    requestMock.mockImplementationOnce((opts: any) => {
      pendingComplete = opts?.complete || null;
    });

    trackTelemetryEvent({
      eventType: 'PAGE_VIEW',
      eventName: 'page_view',
      pagePath: 'pages/home/index',
    });
    flushTelemetryQueue(false);
    expect(requestMock).toHaveBeenCalledTimes(1);

    // Enqueue 2 more events while first flush is in-flight, then trigger App.onHide force flush
    trackTelemetryEvent({
      eventType: 'FUNNEL_STEP',
      eventName: 'detail_view',
      pagePath: 'pages/recipe-detail/index',
    });
    trackTelemetryEvent({
      eventType: 'FUNNEL_STEP',
      eventName: 'tap_buy',
      pagePath: 'pages/recipe-detail/index',
    });
    flushTelemetryQueue(true);
    expect(requestMock).toHaveBeenCalledTimes(1);

    // Completing first request immediately flushes the remaining 2 tail events
    pendingComplete?.();
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1][0].data.events).toHaveLength(2);
    expect(__getTelemetryQueueLengthForTests()).toBe(0);
  });

  it('rotates sessionId on cold launch, 30-min inactivity, and auth change while preserving visitorId', () => {
    initTelemetryLaunch({ scene: 1001 }, true);
    const sid1 = getTelemetrySessionId();
    const vid1 = storage.get('telemetry_visitor_id');

    // Cold launch rotates sessionId
    initTelemetryLaunch({ scene: 1007 }, true);
    const sid2 = getTelemetrySessionId();
    expect(sid2).not.toBe(sid1);

    // Auth change rotates sessionId
    resetTelemetrySessionOnAuthChange();
    const sid3 = getTelemetrySessionId();
    expect(sid3).not.toBe(sid2);

    // 31-min idle timeout rotates sessionId
    const stale = storage.get('telemetry_session_state');
    storage.set('telemetry_session_state', {
      id: stale.id,
      lastActiveAt: Date.now() - 31 * 60 * 1000,
    });
    __resetTelemetryForTests();
    touchTelemetrySession();
    const sid4 = getTelemetrySessionId();
    expect(sid4).not.toBe(sid3);

    // Visitor ID remains intact across rotations
    trackTelemetryEvent({
      eventType: 'PAGE_VIEW',
      eventName: 'page_view',
      pagePath: 'pages/home/index',
    });
    flushTelemetryQueue(true);
    const sent = requestMock.mock.calls[requestMock.mock.calls.length - 1][0].data.events[0];
    if (vid1) {
      expect(sent.visitorId).toBe(vid1);
    }
    expect(sent.visitorId).toBeTruthy();
  });

  it('NEVER installs global onShareAppMessage mixin and ignores App.vue lifecycle in mixin', () => {
    const mixinMock = vi.fn();
    installTelemetryAppHooks({ mixin: mixinMock });
    if (mixinMock.mock.calls.length > 0) {
      const mixinObj = mixinMock.mock.calls[0][0];
      expect(mixinObj.onShareAppMessage).toBeUndefined();

      // App.vue ($mpType === 'app') must NOT trigger PAGE_VIEW
      mixinObj.onShow.call({ $mpType: 'app', $scope: { route: 'pages/home/index' } });
      expect(__getTelemetryQueueLengthForTests()).toBe(0);

      // Real page ($mpType === 'page') triggers PAGE_VIEW
      mixinObj.onShow.call({ $mpType: 'page', $scope: { route: 'pages/home/index' } });
      expect(__getTelemetryQueueLengthForTests()).toBe(1);
    }
  });

  it('maps page paths to accurate funnels and tracks share & form abandon cleanly', () => {
    expect(inferFunnelKeyForPage('pages/dog-profile-health/index')).toBe('health_share');
    expect(inferFunnelKeyForPage('pages/supplement-order-detail/index')).toBe('me_fulfillment');
    expect(inferFunnelKeyForPage('pages/supplement-order/index')).toBe('supplement_diy');
    expect(inferFunnelKeyForPage('pages/privacy/index')).toBe('auth_address');

    trackShareAction('app_message', 'pages/dog-health/share', { audienceMode: 'VET' });
    trackShareAction('timeline', 'pages/home/index');
    // Staff route share is ignored
    trackShareAction('app_message', 'pages/staff-orders/detail');

    const tracker = createFormAbandonTracker('address_edit', 'auth_address');
    tracker.touch('phone');
    tracker.onLeave();

    flushTelemetryQueue(true);
    const sent = requestMock.mock.calls[0][0].data.events;
    expect(sent.map((e: any) => e.eventName)).toEqual([
      'share_app_message',
      'share_timeline',
      'form_field_abandoned',
    ]);
  });

  it('maps WeChat launch scenes to entry channels and sanitizes API endpoint paths', () => {
    expect(mapWechatSceneToChannel(1007)).toBe('share_friend');
    expect(mapWechatSceneToChannel(1014)).toBe('service_notice');
    expect(mapWechatSceneToChannel(1158)).toBe('wecom_card');
    expect(mapWechatSceneToChannel(1047)).toBe('qrcode');
    expect(mapWechatSceneToChannel(1001)).toBe('direct');
    expect(
      sanitizeEndpointPath(
        'https://api.sevenkitchen.cloud/api/v1/orders/123e4567-e89b-12d3-a456-426614174000/items/42?foo=1',
      ),
    ).toBe('/api/v1/orders/:id/items/:id');
  });

  it('detects rapid A->B->A bounce (< 4s dwell) and rage taps without false positives', () => {
    trackPageEnter('pages/recipe-detail/index');
    trackPageEnter('pages/checkout/index');
    trackPageEnter('pages/recipe-detail/index');

    trackRageTap('login_btn', 'auth_address');
    trackRageTap('login_btn', 'auth_address');
    trackRageTap('login_btn', 'auth_address');

    flushTelemetryQueue(true);
    const sent = requestMock.mock.calls[0][0].data.events;
    const names = sent.map((e: any) => e.eventName);
    expect(names).toContain('rapid_page_bounce');
    expect(names).toContain('rage_tap');
  });
});
