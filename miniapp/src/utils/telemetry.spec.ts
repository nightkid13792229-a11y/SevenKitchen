import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __getTelemetryQueueLengthForTests,
  __resetTelemetryForTests,
  flushTelemetryQueue,
  isStaffRoute,
  mapWechatSceneToChannel,
  sanitizeEndpointPath,
  trackPageEnter,
  trackRageTap,
  trackTelemetryEvent,
} from './telemetry';

describe('telemetry batched SDK', () => {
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

  it('batches customer events in memory and flushes as 1 single request on threshold or manual flush', () => {
    trackTelemetryEvent({
      eventType: 'PAGE_VIEW',
      eventName: 'page_view',
      pagePath: 'pages/home/index',
    });
    trackTelemetryEvent({
      eventType: 'FUNNEL_STEP',
      eventName: 'detail_view',
      pagePath: 'pages/recipe-detail/index',
    });

    expect(__getTelemetryQueueLengthForTests()).toBe(2);
    expect(requestMock).not.toHaveBeenCalled();

    flushTelemetryQueue();
    expect(requestMock).toHaveBeenCalledTimes(1);
    const callArg = requestMock.mock.calls[0][0];
    expect(callArg.url).toContain('/analytics/telemetry/batch');
    expect(callArg.data.events).toHaveLength(2);
    expect(__getTelemetryQueueLengthForTests()).toBe(0);
  });

  it('maps WeChat launch scenes to entry channels accurately', () => {
    expect(mapWechatSceneToChannel(1007)).toBe('share_friend');
    expect(mapWechatSceneToChannel(1014)).toBe('service_notice');
    expect(mapWechatSceneToChannel(1158)).toBe('wecom_card');
    expect(mapWechatSceneToChannel(1047)).toBe('qrcode');
    expect(mapWechatSceneToChannel(1001)).toBe('direct');
  });

  it('sanitizes UUIDs and numeric IDs from API endpoint paths', () => {
    expect(
      sanitizeEndpointPath(
        'https://api.sevenkitchen.cloud/api/v1/orders/123e4567-e89b-12d3-a456-426614174000/items/42?foo=1',
      ),
    ).toBe('/api/v1/orders/:id/items/:id');
  });

  it('detects rapid A->B->A page bounce and rage taps', () => {
    trackPageEnter('pages/recipe-detail/index');
    trackPageEnter('pages/checkout/index');
    trackPageEnter('pages/recipe-detail/index');

    trackRageTap('login_btn', 'auth_address');
    trackRageTap('login_btn', 'auth_address');
    trackRageTap('login_btn', 'auth_address');

    flushTelemetryQueue();
    const sent = requestMock.mock.calls[0][0].data.events;
    const names = sent.map((e: any) => e.eventName);
    expect(names).toContain('rapid_page_bounce');
    expect(names).toContain('rage_tap');
  });
});
