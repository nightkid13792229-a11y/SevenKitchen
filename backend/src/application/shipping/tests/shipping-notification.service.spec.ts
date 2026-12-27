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
});
