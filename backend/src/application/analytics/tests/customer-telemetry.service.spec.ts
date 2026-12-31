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

describe('Customer Telemetry & Observability (Stage 1 & 3)', () => {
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

    it('infers notification scenes and parses WeChat error codes', () => {
      expect(inferNotificationScene('pages/custom-recipe/order-detail?id=1', null)).toBe('CUSTOM_RECIPE');
      expect(inferNotificationScene('pages/order-shipping-notice/index', null)).toBe('SHIPPING');
      expect(inferNotificationScene('pages/supplement-order-detail/index', null)).toBe('SUPPLEMENT');
      expect(parseWechatErrorCode('43101 - user refuse to accept the msg')).toBe('43101');
    });
  });

  describe('CustomerTelemetryService', () => {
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

    it('marks STAFF/ADMIN/customerTestMode/test-user as internal and retroactively taints session', async () => {
      const prisma = createPrismaMock();
      const service = new CustomerTelemetryService(prisma as any);

      await service.ingestBatch(
        [
          {
            sessionId: 'sess_admin',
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
        where: { sessionId: { in: ['sess_admin'] }, isInternal: false },
        data: { isInternal: true },
      });
    });

    it('retroactively taints session when customerTestMode flag is true', async () => {
      const prisma = createPrismaMock();
      const service = new CustomerTelemetryService(prisma as any);

      await service.ingestBatch(
        [
          {
            sessionId: 'sess_test_mode',
            eventType: 'FUNNEL_STEP',
            eventName: 'tap_buy',
            pagePath: 'pages/recipe-detail/index',
            customerTestMode: true,
          },
        ],
        { customerId: 'cust_regular', tokenRole: 'CUSTOMER', clientIp: '10.0.0.3' },
      );

      const inserted = prisma.customerTelemetryEvent.createMany.mock.calls[0][0].data;
      expect(inserted[0].isInternal).toBe(true);
    });
  });

  describe('NotificationObservabilityService', () => {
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
    it('skips creating items whose dedupeKey was previously DISMISSED', async () => {
      const prisma = {
        analyticsOptimizationItem: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'item_old', dedupeKey: 'checkout:price_concern', status: 'DISMISSED' },
          ]),
          create: jest.fn().mockResolvedValue({ id: 'item_new', status: 'OPEN' }),
          update: jest.fn(),
        },
        analyticsDiagnosisReport: {
          create: jest.fn().mockResolvedValue({ id: 'rep_1' }),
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
          },
        ],
      });

      expect(res.skippedDismissedKeys).toEqual(['checkout:price_concern']);
      expect(prisma.analyticsOptimizationItem.create).toHaveBeenCalledTimes(1);
    });
  });
});
