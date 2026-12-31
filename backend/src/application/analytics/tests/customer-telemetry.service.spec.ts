import { BadRequestException } from '@nestjs/common';
import {
  CUSTOMER_TEST_USER_ID,
  isStaffPagePath,
  sanitizeProperties,
  inferNotificationScene,
  parseWechatErrorCode,
} from '../telemetry-contract';
import { CustomerTelemetryService } from '../customer-telemetry.service';
import { NotificationObservabilityService } from '../notification-observability.service';
import { AnalyticsDiagnosisLedgerService } from '../analytics-diagnosis-ledger.service';
import { buildChronologicalFunnel } from '../customer-analytics-query.service';
import { WechatService } from '../../../infrastructure/wechat/wechat.service';
import { CustomerTelemetryController } from '../../../interfaces/controllers/customer-telemetry.controller';

describe('Customer Telemetry & Observability (Audit Fixes & Regression Guards)', () => {
  describe('telemetry-contract sanitization', () => {
    it('drops staff pages and normalizes leading slash & query params', () => {
      expect(isStaffPagePath('/pages/staff-purchasing/index?id=123')).toBe(true);
      expect(isStaffPagePath('pages/staff-workbench/index')).toBe(true);
      expect(isStaffPagePath('/pages/checkout/index?recipeId=abc')).toBe(false);
    });

    it('strips forbidden PII keys and masks accidental 11-digit phone numbers', () => {
      const cleaned = sanitizeProperties({
        field: 'weight',
        phone: '13800138000',
        addressDetail: '上海市浦东新区88号',
        clipboardText: '张三 13800138000',
        reason: '联系 13912345678 失败',
        statusCode: 500,
      });

      expect(cleaned).toEqual({
        field: 'weight',
        reason: '联系 1********** 失败',
        statusCode: 500,
      });
    });

    it('infers notification scenes accurately including weight tab and custom recipe delivery', () => {
      expect(inferNotificationScene('pages/custom-recipe/order-detail?id=1', null)).toBe('CUSTOM_RECIPE');
      expect(inferNotificationScene('pages/recipe-detail/index?id=r1', null)).toBe('CUSTOM_RECIPE');
      expect(inferNotificationScene('pages/order-shipping-notice/index', null)).toBe('SHIPPING');
      expect(inferNotificationScene('pages/supplement-order-detail/index', null)).toBe('SUPPLEMENT');
      expect(inferNotificationScene('pages/dog-profile-health/index?dogId=d1&tab=weight', null)).toBe('WEIGHT');
      expect(inferNotificationScene('pages/dog-profile-health/index?dogId=d1&tab=vaccine', null)).toBe('VACCINE');
      expect(inferNotificationScene('pages/dog-profile-health/index?dogId=d1&tab=medical', null)).toBe('FOLLOWUP');
      expect(parseWechatErrorCode('43101 - user refuse to accept the msg')).toBe('43101');
    });
  });

  describe('buildChronologicalFunnel (strict cohort & time-order invariants)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const t0 = Date.parse('2026-12-20T00:00:00.000Z');
    const tEnd = Date.parse('2026-12-27T00:00:00.000Z');

    it('returns 0 conversions when entryUsers is 0 even with many backend orders (never >100%)', () => {
      const funnel = buildChronologicalFunnel({
        funnelKey: 'health_share',
        label: '健康分享',
        fromMs: t0,
        toMs: tEnd,
        sessionEndMsMap: new Map(),
        stepDefs: [
          { stepKey: 'entry', label: '进入', source: 'frontend', occurrences: [] },
          {
            stepKey: 'paid',
            label: '成单',
            source: 'backend',
            occurrences: [
              { actor: 'c:u1', ts: t0 + 1000, sessionId: null },
              { actor: 'c:u2', ts: t0 + 2000, sessionId: null },
            ],
          },
        ],
      });

      expect(funnel.entryUsers).toBe(0);
      expect(funnel.convertedImmediateUsers).toBe(0);
      expect(funnel.converted7dUsers).toBe(0);
      expect(funnel.conversionRateImmediate).toBe(0);
      expect(funnel.conversionRate7d).toBe(0);
    });

    it('rejects reverse-chronological attribution (Monday order never attributed to Friday CS click)', () => {
      const mondayOrder = t0 + 1 * DAY;
      const fridayClick = t0 + 5 * DAY;
      const funnel = buildChronologicalFunnel({
        funnelKey: 'wecom_cs',
        label: '企微客服',
        fromMs: t0,
        toMs: tEnd,
        sessionEndMsMap: new Map([['s_fri', fridayClick + 60_000]]),
        stepDefs: [
          {
            stepKey: 'cs_click',
            label: '点客服',
            source: 'frontend',
            occurrences: [{ actor: 'c:u1', ts: fridayClick, sessionId: 's_fri' }],
          },
          {
            stepKey: 'paid',
            label: '成单',
            source: 'backend',
            occurrences: [{ actor: 'c:u1', ts: mondayOrder, sessionId: null }],
          },
        ],
      });

      expect(funnel.entryUsers).toBe(1);
      expect(funnel.convertedImmediateUsers).toBe(0);
      expect(funnel.converted7dUsers).toBe(0);
    });

    it('separates same-session immediate conversion from cross-session 7d attribution and enforces 7d ceiling', () => {
      const day1 = t0 + 1 * DAY;
      const day3 = t0 + 3 * DAY;
      const day10 = t0 + 10 * DAY;

      const funnel = buildChronologicalFunnel({
        funnelKey: 'fresh_food',
        label: '鲜食',
        fromMs: t0,
        toMs: tEnd,
        sessionEndMsMap: new Map([
          ['s_u1', day1 + 5 * 60_000],
          ['s_u2', day1 + 5 * 60_000],
          ['s_u3', day1 + 5 * 60_000],
        ]),
        stepDefs: [
          {
            stepKey: 'entry',
            label: '首页',
            source: 'frontend',
            occurrences: [
              { actor: 'c:u1', ts: day1, sessionId: 's_u1' },
              { actor: 'c:u2', ts: day1, sessionId: 's_u2' },
              { actor: 'c:u3', ts: day1, sessionId: 's_u3' },
            ],
          },
          {
            stepKey: 'paid',
            label: '支付',
            source: 'backend',
            occurrences: [
              // u1: same-session (3 min after entry)
              { actor: 'c:u1', ts: day1 + 3 * 60_000, sessionId: null },
              // u2: 2 days later (7d attributed, NOT immediate)
              { actor: 'c:u2', ts: day3, sessionId: null },
              // u3: 9 days later (> 7d ceiling, excluded)
              { actor: 'c:u3', ts: day10, sessionId: null },
              // u4: never entered step 0, excluded
              { actor: 'c:u4', ts: day1 + 10_000, sessionId: null },
            ],
          },
        ],
      });

      expect(funnel.entryUsers).toBe(3);
      expect(funnel.convertedImmediateUsers).toBe(1);
      expect(funnel.converted7dUsers).toBe(2);
      expect(funnel.conversionRateImmediate).toBe(33.3);
      expect(funnel.conversionRate7d).toBe(66.7);
    });

    it('keeps attributed7dUsers >= immediateUsers across multi-week windows when user re-enters and converts', () => {
      const rangeEnd = t0 + 14 * DAY;
      const day1 = t0 + 1 * DAY;
      const day12 = t0 + 12 * DAY;

      const funnel = buildChronologicalFunnel({
        funnelKey: 'fresh_food',
        label: '鲜食',
        fromMs: t0,
        toMs: rangeEnd,
        sessionEndMsMap: new Map([
          ['s_day1', day1 + 60_000],
          ['s_day12', day12 + 120_000],
        ]),
        stepDefs: [
          {
            stepKey: 'entry',
            label: '首页',
            source: 'frontend',
            occurrences: [
              { actor: 'c:u1', ts: day1, sessionId: 's_day1' },
              { actor: 'c:u1', ts: day12, sessionId: 's_day12' },
            ],
          },
          {
            stepKey: 'paid',
            label: '支付',
            source: 'backend',
            occurrences: [{ actor: 'c:u1', ts: day12 + 60_000, sessionId: null }],
          },
        ],
      });

      expect(funnel.entryUsers).toBe(1);
      expect(funnel.convertedImmediateUsers).toBe(1);
      expect(funnel.converted7dUsers).toBe(1);
    });
  });

  describe('CustomerTelemetryService & Controller anti-spoofing', () => {
    const createPrismaMock = () => ({
      customerTelemetryEvent: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ role: 'CUSTOMER' }),
      },
    });

    it('accepts valid customer events and drops staff pages & invalid event names', async () => {
      const prisma = createPrismaMock();
      const service = new CustomerTelemetryService(prisma as any);

      const res = await service.ingestBatch(
        [
          {
            sessionId: 'sess_1',
            visitorId: 'vis_1',
            eventType: 'PAGE_VIEW',
            eventName: 'page_view',
            pagePath: '/pages/home/index?from=share',
            envVersion: 'release',
          },
          {
            sessionId: 'sess_1',
            eventType: 'PAGE_VIEW',
            eventName: 'page_view',
            pagePath: '/pages/staff-orders/detail?id=1',
          },
          {
            sessionId: 'sess_1',
            eventType: 'PAGE_VIEW',
            eventName: 'invalid event name with spaces!!!',
            pagePath: '/pages/home/index',
          },
        ],
        { customerId: null, tokenRole: null, clientIp: '10.0.0.1' },
      );

      expect(res).toEqual({ accepted: 1, dropped: 2, rateLimited: false });
      expect(prisma.customerTelemetryEvent.createMany).toHaveBeenCalledTimes(1);
      const inserted = prisma.customerTelemetryEvent.createMany.mock.calls[0][0].data;
      expect(inserted).toHaveLength(1);
      expect(inserted[0].pagePath).toBe('pages/home/index');
      expect(inserted[0].isInternal).toBe(false);
    });

    it('retroactively taints both sessionId and visitorId when internal user or customerTestMode is detected', async () => {
      const prisma = createPrismaMock();
      const service = new CustomerTelemetryService(prisma as any);

      await service.ingestBatch(
        [
          {
            sessionId: 'sess_admin',
            visitorId: 'vis_admin',
            eventType: 'PAGE_VIEW',
            eventName: 'page_view',
            pagePath: 'pages/checkout/index',
          },
        ],
        {
          customerId: CUSTOMER_TEST_USER_ID,
          tokenRole: 'CUSTOMER',
          clientIp: '10.0.0.2',
        },
      );

      const inserted = prisma.customerTelemetryEvent.createMany.mock.calls[0][0].data;
      expect(inserted[0].isInternal).toBe(true);
      expect(prisma.customerTelemetryEvent.updateMany).toHaveBeenCalledWith({
        where: {
          isInternal: false,
          OR: [
            { sessionId: { in: ['sess_admin'] } },
            { visitorId: { in: ['vis_admin'] } },
          ],
        },
        data: { isInternal: true },
      });
    });

    it('prefers x-real-ip or right-most x-forwarded-for to prevent client header spoofing', async () => {
      const ingestBatch = jest
        .fn()
        .mockResolvedValue({ accepted: 0, dropped: 0, rateLimited: false });
      const controller = new CustomerTelemetryController(
        { ingestBatch } as any,
        { validateToken: jest.fn() } as any,
      );

      await controller.ingestBatch(
        { events: [] },
        {
          headers: {
            'x-forwarded-for': '1.2.3.4, 198.51.100.7',
            'x-real-ip': '203.0.113.9',
          },
        },
      );
      expect(ingestBatch).toHaveBeenLastCalledWith([], expect.objectContaining({ clientIp: '203.0.113.9' }));

      await controller.ingestBatch(
        { events: [] },
        {
          headers: {
            'x-forwarded-for': '1.2.3.4, 198.51.100.7',
          },
        },
      );
      expect(ingestBatch).toHaveBeenLastCalledWith([], expect.objectContaining({ clientIp: '198.51.100.7' }));
    });
  });

  describe('WechatService + NotificationObservabilityService wiring', () => {
    it('records custom recipe notification ONCE after fallback candidate retry with scene=CUSTOM_RECIPE', async () => {
      process.env.WECHAT_TEMPLATE_CUSTOM_RECIPE_ORDER = 'tpl_custom';
      const observer = {
        recordSubscribeDelivery: jest.fn().mockResolvedValue(undefined),
      };
      const wechat = new WechatService();
      wechat.setNotificationObserver(observer as any);

      // Simulate candidate 0 failing with 47003 and candidate 1 succeeding
      jest
        .spyOn(wechat, 'sendSubscriptionMessage')
        .mockResolvedValueOnce({ success: false, error: '47003 - argument invalid data.character_string1' })
        .mockResolvedValueOnce({ success: true, msgid: 'msg_99' });

      const result = await wechat.sendCustomRecipeOrderNotification(
        'ox_user',
        'ORD_001',
        'DELIVERED',
        'recipe_123',
      );

      expect(result.success).toBe(true);
      expect(observer.recordSubscribeDelivery).toHaveBeenCalledTimes(1);
      expect(observer.recordSubscribeDelivery).toHaveBeenCalledWith(
        expect.objectContaining({
          openid: 'ox_user',
          scene: 'CUSTOM_RECIPE',
          success: true,
          bizId: 'ORD_001',
        }),
      );
    });

    it('classifies WeChat 43101 as SKIPPED_UNSUBSCRIBED and excludes staff users', async () => {
      const prisma = {
        user: {
          findFirst: jest.fn().mockResolvedValue({ id: 'u_cust', role: 'CUSTOMER' }),
          findUnique: jest.fn(),
        },
        notificationDeliveryLog: {
          create: jest.fn().mockResolvedValue({ id: 'log_1' }),
        },
      };
      const service = new NotificationObservabilityService(prisma as any);

      await service.recordSubscribeDelivery({
        openid: 'ox_123',
        templateId: 'tpl_ship',
        targetPage: 'pages/order-shipping-notice/index?orderId=1',
        success: false,
        error: '43101 - user refuse to accept the msg',
      });

      expect(prisma.notificationDeliveryLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          customerId: 'u_cust',
          channel: 'SUBSCRIBE',
          scene: 'SHIPPING',
          status: 'SKIPPED_UNSUBSCRIBED',
          errorCode: '43101',
          isInternal: false,
        }),
      });
    });
  });

  describe('AnalyticsDiagnosisLedgerService', () => {
    it('skips DISMISSED dedupeKey and preserves original reportId when refreshing an existing OPEN item', async () => {
      const prisma = {
        analyticsOptimizationItem: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'item_old', dedupeKey: 'checkout:price_concern', status: 'DISMISSED' },
            {
              id: 'item_open',
              reportId: 'rep_prev',
              dedupeKey: 'login:agreement_blocked',
              status: 'OPEN',
              title: '旧标题',
              problemSummary: '旧摘要',
              proposedAction: '旧建议',
              evidence: { week1: 12 },
            },
          ]),
          create: jest.fn().mockResolvedValue({ id: 'item_new', status: 'OPEN' }),
          update: jest.fn().mockResolvedValue({ id: 'item_open', reportId: 'rep_prev', status: 'OPEN' }),
        },
        analyticsDiagnosisReport: {
          create: jest.fn().mockResolvedValue({ id: 'rep_2' }),
        },
      };

      const service = new AnalyticsDiagnosisLedgerService(prisma as any);
      const res = await service.createReport({
        periodStart: '2026-12-24T00:00:00.000Z',
        periodEnd: '2026-12-31T00:00:00.000Z',
        title: '周报',
        executiveSummary: '摘要',
        reportMarkdown: '# 报告',
        items: [
          {
            dedupeKey: 'checkout:price_concern',
            funnelKey: 'fresh_food',
            title: '降价建议',
            problemSummary: '略',
            proposedAction: '略',
          },
          {
            dedupeKey: 'login:agreement_blocked',
            funnelKey: 'auth_address',
            priority: 'P0',
            title: '登录未勾协议',
            problemSummary: '18人点置灰按钮',
            proposedAction: '点击按钮自动提示或高亮勾选框',
            evidence: { week2: 18 },
          },
        ],
      });

      expect(res.skippedDismissedKeys).toEqual(['checkout:price_concern']);
      expect(prisma.analyticsOptimizationItem.create).not.toHaveBeenCalled();
      expect(prisma.analyticsOptimizationItem.update).toHaveBeenCalledWith({
        where: { id: 'item_open' },
        data: expect.not.objectContaining({ reportId: 'rep_2' }),
      });
      const updateArg = prisma.analyticsOptimizationItem.update.mock.calls[0][0].data;
      expect(updateArg.evidence).toEqual({
        week1: 12,
        week2: 18,
        lastSeenReportId: 'rep_2',
      });
    });

    it('rejects invalid shippedAt date strings with BadRequestException', async () => {
      const prisma = {
        analyticsOptimizationItem: {
          findUnique: jest.fn().mockResolvedValue({ id: 'item_1', status: 'ADOPTED', shippedAt: null }),
          update: jest.fn(),
        },
      };
      const service = new AnalyticsDiagnosisLedgerService(prisma as any);
      await expect(
        service.updateOptimizationItem('item_1', { shippedAt: 'not-a-date' }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
