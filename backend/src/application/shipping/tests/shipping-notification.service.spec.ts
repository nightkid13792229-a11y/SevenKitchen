import axios from 'axios';
import { WechatService } from '../../../infrastructure/wechat/wechat.service';
import { ShippingNotificationService } from '../shipping-notification.service';

jest.mock('axios');

describe('ShippingNotificationService & WechatService msgid normalization', () => {
  const mockedAxios = axios as jest.Mocked<typeof axios>;
  const origAppId = process.env.WECHAT_APP_ID;
  const origAppSecret = process.env.WECHAT_APP_SECRET;

  afterEach(() => {
    jest.resetAllMocks();
    if (origAppId === undefined) delete process.env.WECHAT_APP_ID;
    else process.env.WECHAT_APP_ID = origAppId;
    if (origAppSecret === undefined) delete process.env.WECHAT_APP_SECRET;
    else process.env.WECHAT_APP_SECRET = origAppSecret;
  });

  it('WechatService.sendSubscriptionMessage normalizes numeric msgid to string', async () => {
    process.env.WECHAT_APP_ID = 'wx_test_app_id';
    process.env.WECHAT_APP_SECRET = 'wx_test_app_secret';

    const service = new WechatService();
    jest.spyOn(service, 'getAccessToken').mockResolvedValue('mock_access_token');
    mockedAxios.post.mockResolvedValue({
      data: {
        errcode: 0,
        errmsg: 'ok',
        msgid: 4844968770005860000,
      },
    } as any);

    const res = await service.sendSubscriptionMessage({
      touser: 'openid-1',
      template_id: 'tpl-1',
      data: { thing2: { value: 'Setar赛文的食堂订单' } },
    });

    expect(res).toEqual({
      success: true,
      msgid: '4844968770005860000',
    });
    expect(typeof res.msgid).toBe('string');
  });

  it('ShippingNotificationService.sendForOrder persists numeric msgid as string', async () => {
    const updateMock = jest.fn().mockResolvedValue({});
    const prismaMock = {
      orderShippingNotification: {
        findUnique: jest.fn().mockResolvedValue({
          orderId: 'order-1',
          subscriptionStatus: 'ACCEPTED',
          sendStatus: 'NOT_SENT',
          templateId: 'tpl-ship',
        }),
        update: updateMock,
      },
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-1',
          trackingNumber: 'SF0204983476313',
          carrierCode: 'SF',
          shippedAt: new Date('2026-12-27T12:35:12.000Z'),
          customer: { id: 'cust-1', wechatOpenid: 'openid-1' },
          items: [],
        }),
      },
    } as any;

    const wechatMock = {
      sendSubscriptionMessage: jest.fn().mockResolvedValue({
        success: true,
        msgid: 4844968770324627000 as any,
      }),
    } as any;

    const service = new ShippingNotificationService(prismaMock, wechatMock, {
      templateId: 'tpl-ship',
    });

    const result = await service.sendForOrder('order-1');

    expect(result.success).toBe(true);
    expect(updateMock).toHaveBeenCalledWith({
      where: { orderId: 'order-1' },
      data: expect.objectContaining({
        sendStatus: 'SENT',
        msgid: '4844968770324627000',
        errorMessage: null,
      }),
    });
  });

  it('ShippingNotificationService.sendForOrder persists null when msgid is empty', async () => {
    const updateMock = jest.fn().mockResolvedValue({});
    const prismaMock = {
      orderShippingNotification: {
        findUnique: jest.fn().mockResolvedValue({
          orderId: 'order-2',
          subscriptionStatus: 'ACCEPTED',
          sendStatus: 'NOT_SENT',
          templateId: 'tpl-ship',
        }),
        update: updateMock,
      },
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-2',
          trackingNumber: 'SF0204983476313',
          carrierCode: 'SF',
          shippedAt: new Date('2026-12-27T12:35:12.000Z'),
          customer: { id: 'cust-1', wechatOpenid: 'openid-1' },
          items: [],
        }),
      },
    } as any;

    const wechatMock = {
      sendSubscriptionMessage: jest.fn().mockResolvedValue({
        success: true,
        msgid: undefined,
      }),
    } as any;

    const service = new ShippingNotificationService(prismaMock, wechatMock, {
      templateId: 'tpl-ship',
    });

    const result = await service.sendForOrder('order-2');

    expect(result.success).toBe(true);
    expect(updateMock).toHaveBeenCalledWith({
      where: { orderId: 'order-2' },
      data: expect.objectContaining({
        sendStatus: 'SENT',
        msgid: null,
        errorMessage: null,
      }),
    });
  });

  it('sendForOrder always writes an in-app SHIPPING message even when customer did not subscribe', async () => {
    const customerMessageMock = {
      send: jest.fn().mockResolvedValue(true),
    } as any;
    const prismaMock = {
      orderShippingNotification: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-offline-1',
          orderNo: 'SK20261226-003',
          type: 'FRESH_FOOD',
          customerId: 'cust-offline',
          trackingNumber: 'SF0201843571383',
          carrierCode: 'SF',
          shippedAt: new Date('2026-12-28T12:38:28.000Z'),
          customer: { id: 'cust-offline', wechatOpenid: null },
          items: [],
        }),
      },
    } as any;

    const wechatMock = {
      sendSubscriptionMessage: jest.fn(),
    } as any;

    const service = new ShippingNotificationService(
      prismaMock,
      wechatMock,
      { templateId: 'tpl-ship' },
      customerMessageMock,
    );

    const result = await service.sendForOrder('order-offline-1');
    expect(result.skipped).toBe(true);
    expect(wechatMock.sendSubscriptionMessage).not.toHaveBeenCalled();
    expect(customerMessageMock.send).toHaveBeenCalledTimes(1);
    expect(customerMessageMock.send).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cust-offline',
        category: 'SHIPPING',
        title: '鲜食订单已发货',
        linkType: 'SHIPPING',
        linkId: 'order-offline-1',
      }),
    );
    expect(customerMessageMock.send.mock.calls[0][0].body).toContain('SK20261226-003');
    expect(customerMessageMock.send.mock.calls[0][0].body).toContain('SF0201843571383');
  });

  it('sendForShipment sends only 1 merged in-app message and 1 merged WeChat subscribe message for merged orders', async () => {
    const updateMock = jest.fn().mockResolvedValue({});
    const customerMessageMock = {
      send: jest.fn().mockResolvedValue(true),
    } as any;
    const prismaMock = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ord-m1',
            orderNo: 'SK20261227-001',
            type: 'FRESH_FOOD',
            customerId: 'cust-m',
            trackingNumber: 'SF0204843553008',
            carrierCode: 'SF',
            shippedAt: new Date('2026-12-28T12:38:29.000Z'),
            customer: { id: 'cust-m', wechatOpenid: 'openid-m' },
            items: [],
          },
          {
            id: 'ord-m2',
            orderNo: 'SK20261227-002',
            type: 'FRESH_FOOD',
            customerId: 'cust-m',
            trackingNumber: 'SF0204843553008',
            carrierCode: 'SF',
            shippedAt: new Date('2026-12-28T12:38:29.000Z'),
            customer: { id: 'cust-m', wechatOpenid: 'openid-m' },
            items: [],
          },
        ]),
      },
      orderShippingNotification: {
        findMany: jest.fn().mockResolvedValue([
          {
            orderId: 'ord-m1',
            subscriptionStatus: 'ACCEPTED',
            sendStatus: 'NOT_SENT',
            templateId: 'tpl-ship',
          },
          {
            orderId: 'ord-m2',
            subscriptionStatus: 'ACCEPTED',
            sendStatus: 'NOT_SENT',
            templateId: 'tpl-ship',
          },
        ]),
        update: updateMock,
      },
    } as any;

    const wechatMock = {
      sendSubscriptionMessage: jest.fn().mockResolvedValue({
        success: true,
        msgid: '99887766',
      }),
    } as any;

    const service = new ShippingNotificationService(
      prismaMock,
      wechatMock,
      { templateId: 'tpl-ship' },
      customerMessageMock,
    );

    const result = await service.sendForShipment(
      ['ord-m1', 'ord-m2'],
      [{ carrierCode: 'SF', trackingNumber: 'SF0204843553008' }],
    );

    expect(result.success).toBe(true);
    expect(customerMessageMock.send).toHaveBeenCalledTimes(1);
    expect(customerMessageMock.send).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cust-m',
        category: 'SHIPPING',
        title: '2笔鲜食订单已合包发出',
        linkType: 'SHIPPING',
        linkId: 'ord-m1',
      }),
    );
    expect(customerMessageMock.send.mock.calls[0][0].body).toContain(
      'SK20261227-001、SK20261227-002',
    );

    expect(wechatMock.sendSubscriptionMessage).toHaveBeenCalledTimes(1);
    expect(wechatMock.sendSubscriptionMessage).toHaveBeenCalledWith({
      touser: 'openid-m',
      template_id: 'tpl-ship',
      page: 'pages/order-shipping-notice/index?orderId=ord-m1',
      data: {
        thing2: { value: 'Setar赛文的食堂2笔合包单' },
        thing5: { value: '顺丰速运' },
        character_string1: { value: 'SF0204843553008' },
        time4: { value: '2026-12-28 20:38:29' },
        thing6: { value: '2笔订单合包发出，点此看说明' },
      },
    });

    expect(updateMock).toHaveBeenCalledWith({
      where: { orderId: 'ord-m1' },
      data: expect.objectContaining({ sendStatus: 'SENT', msgid: '99887766' }),
    });
    expect(updateMock).toHaveBeenCalledWith({
      where: { orderId: 'ord-m2' },
      data: expect.objectContaining({
        sendStatus: 'SKIPPED',
        errorMessage: '合包发货已合并发送',
      }),
    });
  });

  it('getCustomerShippingNotice returns mergedOrderNos and split packages', async () => {
    const prismaMock = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ord-1',
          orderNo: 'SK20261227-001',
          customerId: 'cust-1',
          carrierCode: 'SF',
          trackingNumber: 'SF001',
          items: [{ packageSpecG: 80, packageCount: 14, quantityG: 1120 }],
          shipmentOrder: {
            shipment: {
              orders: [
                {
                  order: {
                    id: 'ord-1',
                    orderNo: 'SK20261227-001',
                    customerId: 'cust-1',
                    items: [{ packageSpecG: 80, packageCount: 14 }],
                  },
                },
                {
                  order: {
                    id: 'ord-2',
                    orderNo: 'SK20261227-002',
                    customerId: 'cust-1',
                    items: [{ packageSpecG: 150, packageCount: 10 }],
                  },
                },
              ],
              packages: [
                {
                  carrierCode: 'SF',
                  trackingNumber: 'SF001',
                  weightG: 1120,
                  items: [{ orderId: 'ord-1', bags: 14, weightG: 1120 }],
                },
                {
                  carrierCode: 'SF',
                  trackingNumber: 'SF002',
                  weightG: 1500,
                  items: [{ orderId: 'ord-2', bags: 10, weightG: 1500 }],
                },
              ],
            },
          },
        }),
      },
    } as any;

    const service = new ShippingNotificationService(prismaMock, {} as any);
    const notice = await service.getCustomerShippingNotice('ord-1', 'cust-1');

    expect(notice.isMergedShipment).toBe(true);
    expect(notice.mergedOrderNos).toEqual(['SK20261227-001', 'SK20261227-002']);
    expect(notice.isSplitPackage).toBe(true);
    expect(notice.packages).toHaveLength(2);
    expect(notice.packages?.map((p) => p.trackingNumber)).toEqual(['SF001', 'SF002']);
    expect(notice.cookingTips).toContain('80g/袋');
    expect(notice.cookingTips).toContain('150g/袋');
  });

  it('sendForShipment retry is idempotent: skips duplicate WeChat & in-app messages when already SENT/SKIPPED', async () => {
    const customerMessageMock = {
      send: jest.fn().mockResolvedValue(true),
    } as any;
    const wechatMock = {
      sendSubscriptionMessage: jest.fn(),
    } as any;
    const prismaMock = {
      customerMessage: {
        findFirst: jest.fn().mockResolvedValue({ id: 'existing-msg-1' }),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ord-m1',
            orderNo: 'SK20261227-001',
            type: 'FRESH_FOOD',
            customerId: 'cust-m',
            trackingNumber: 'SF0204843553008',
            carrierCode: 'SF',
            shippedAt: new Date('2026-12-28T12:38:29.000Z'),
            customer: { id: 'cust-m', wechatOpenid: 'openid-m' },
            items: [],
          },
          {
            id: 'ord-m2',
            orderNo: 'SK20261227-002',
            type: 'FRESH_FOOD',
            customerId: 'cust-m',
            trackingNumber: 'SF0204843553008',
            carrierCode: 'SF',
            shippedAt: new Date('2026-12-28T12:38:29.000Z'),
            customer: { id: 'cust-m', wechatOpenid: 'openid-m' },
            items: [],
          },
        ]),
      },
      orderShippingNotification: {
        findMany: jest.fn().mockResolvedValue([
          {
            orderId: 'ord-m1',
            subscriptionStatus: 'ACCEPTED',
            sendStatus: 'SENT',
            templateId: 'tpl-ship',
          },
          {
            orderId: 'ord-m2',
            subscriptionStatus: 'ACCEPTED',
            sendStatus: 'SKIPPED',
            templateId: 'tpl-ship',
          },
        ]),
        update: jest.fn(),
      },
    } as any;

    const service = new ShippingNotificationService(
      prismaMock,
      wechatMock,
      { templateId: 'tpl-ship' },
      customerMessageMock,
    );

    const res = await service.sendForShipment(
      ['ord-m1', 'ord-m2'],
      [{ carrierCode: 'SF', trackingNumber: 'SF0204843553008' }],
    );

    expect(res.skipped).toBe(true);
    expect(customerMessageMock.send).not.toHaveBeenCalled();
    expect(wechatMock.sendSubscriptionMessage).not.toHaveBeenCalled();
  });

  it('sendForShipment handles mixed FRESH_FOOD + TASTING_PACK and multi-carrier split packages cleanly', async () => {
    const customerMessageMock = {
      send: jest.fn().mockResolvedValue(true),
    } as any;
    const prismaMock = {
      customerMessage: { findFirst: jest.fn().mockResolvedValue(null) },
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ord-mix-1',
            orderNo: 'SK20261228-001',
            type: 'FRESH_FOOD',
            customerId: 'cust-mix',
            trackingNumber: 'SF111',
            carrierCode: 'SF',
            shippedAt: new Date('2026-12-28T12:38:29.000Z'),
            customer: { id: 'cust-mix', wechatOpenid: null },
            items: [],
          },
          {
            id: 'ord-mix-2',
            orderNo: 'SK20261228-002',
            type: 'TASTING_PACK',
            customerId: 'cust-mix',
            trackingNumber: 'JD222',
            carrierCode: 'JD',
            shippedAt: new Date('2026-12-28T12:38:29.000Z'),
            customer: { id: 'cust-mix', wechatOpenid: null },
            items: [],
          },
        ]),
      },
      orderShippingNotification: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as any;

    const service = new ShippingNotificationService(
      prismaMock,
      { sendSubscriptionMessage: jest.fn() } as any,
      { templateId: 'tpl-ship' },
      customerMessageMock,
    );

    await service.sendForShipment(
      ['ord-mix-1', 'ord-mix-2'],
      [
        { carrierCode: 'SF', trackingNumber: 'SF111' },
        { carrierCode: 'JD', trackingNumber: 'JD222' },
      ],
    );

    expect(customerMessageMock.send).toHaveBeenCalledTimes(1);
    expect(customerMessageMock.send.mock.calls[0][0].title).toBe('2笔订单已合包发出');
    expect(customerMessageMock.send.mock.calls[0][0].body).toContain('顺丰速运 SF111、京东物流 JD222');
  });

  it('getCustomerShippingNotice excludes foreign-customer packages and supports staff preview scoped to owner', async () => {
    const prismaMock = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ord-own',
          orderNo: 'SK20261228-010',
          customerId: 'cust-owner',
          carrierCode: 'SF',
          trackingNumber: 'SF-OWN',
          items: [{ packageSpecG: 100, packageCount: 10, quantityG: 1000 }],
          shipmentOrder: {
            shipment: {
              cancelledAt: null,
              orders: [
                {
                  order: {
                    id: 'ord-own',
                    orderNo: 'SK20261228-010',
                    customerId: 'cust-owner',
                    items: [{ packageSpecG: 100, packageCount: 10 }],
                  },
                },
                {
                  order: {
                    id: 'ord-other',
                    orderNo: 'SK20261228-999',
                    customerId: 'cust-foreign',
                    items: [{ packageSpecG: 200, packageCount: 5 }],
                  },
                },
              ],
              packages: [
                {
                  carrierCode: 'SF',
                  trackingNumber: 'SF-OWN',
                  weightG: 1000,
                  items: [{ orderId: 'ord-own', bags: 10, weightG: 1000 }],
                },
                {
                  carrierCode: 'SF',
                  trackingNumber: 'SF-FOREIGN',
                  weightG: 2000,
                  items: [{ orderId: 'ord-other', bags: 5, weightG: 2000 }],
                },
              ],
            },
          },
        }),
      },
    } as any;

    const service = new ShippingNotificationService(prismaMock, {} as any);
    const notice = await service.getCustomerShippingNotice(
      'ord-own',
      'staff-user-1',
      { allowAnyCustomer: true },
    );

    expect(notice.isMergedShipment).toBe(false);
    expect(notice.mergedOrderNos).toEqual([]);
    expect(notice.packages?.map((p) => p.trackingNumber)).toEqual(['SF-OWN']);
  });
});
