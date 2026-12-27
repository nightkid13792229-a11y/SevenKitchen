import { WechatService } from 'src/infrastructure/wechat/wechat.service';
import axios from 'axios';

describe('WechatService mock login', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  it('uses configured mock identity when WeChat credentials are placeholders', async () => {
    process.env.WECHAT_APP_ID = 'wx92924e25093f8f18';
    process.env.WECHAT_APP_SECRET = 'your_wechat_app_secret';
    process.env.WECHAT_MOCK_OPENID = 'mock_openid_local_admin';
    process.env.WECHAT_MOCK_UNIONID = 'mock_unionid_local_admin';

    const service = new WechatService();

    const result = await service.code2Session(
      'runtime-code-from-devtools',
      'wx92924e25093f8f18',
    );

    expect(result).toEqual({
      openid: 'mock_openid_local_admin',
      unionid: 'mock_unionid_local_admin',
      sessionKey: 'mock_session_key',
      appId: 'wx92924e25093f8f18',
    });
  });

  it('uses configured mock identity when mock mode is explicitly forced', async () => {
    const axiosGetSpy = jest.spyOn(axios, 'get');
    process.env.WECHAT_APP_ID = 'wx92924e25093f8f18';
    process.env.WECHAT_APP_SECRET = 'real-looking-secret';
    process.env.WECHAT_FORCE_MOCK = 'true';
    process.env.WECHAT_MOCK_OPENID = 'mock_openid_local_admin';
    process.env.WECHAT_MOCK_UNIONID = 'mock_unionid_local_admin';

    const service = new WechatService();

    const result = await service.code2Session(
      'runtime-code-from-devtools',
      'wx92924e25093f8f18',
    );

    expect(result.openid).toBe('mock_openid_local_admin');
    expect(result.unionid).toBe('mock_unionid_local_admin');
    expect(axiosGetSpy).not.toHaveBeenCalled();
  });
});

describe('WechatService shipping order APIs', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      WECHAT_APP_ID: 'wx-live-appid',
      WECHAT_APP_SECRET: 'live-secret',
      WECHAT_FORCE_MOCK: '',
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  it('gets a shipping order with snake_case order query fields', async () => {
    const service = new WechatService();
    jest.spyOn(service, 'getAccessToken').mockResolvedValue('ACCESS_TOKEN');
    jest.spyOn(axios, 'post').mockResolvedValue({
      data: {
        errcode: 0,
        errmsg: 'ok',
        order: {
          transaction_id: '420000123',
          merchant_id: '1900000109',
          order_state: 3,
        },
      },
    });

    const result = await service.getShippingOrder(
      {
        transactionId: '420000123',
        merchantId: '1900000109',
      },
      'wx-live-appid',
    );

    expect(axios.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/wxa/sec/order/get_order?access_token=ACCESS_TOKEN',
      {
        transaction_id: '420000123',
        merchant_id: '1900000109',
      },
    );
    expect(result.order?.order_state).toBe(3);
  });

  it('rejects invalid shipping order queries before posting to WeChat', async () => {
    const service = new WechatService();
    jest.spyOn(service, 'getAccessToken').mockResolvedValue('ACCESS_TOKEN');
    const axiosPostSpy = jest.spyOn(axios, 'post');

    await expect(service.getShippingOrder({} as any)).rejects.toThrow(
      'WeChat shipping order query requires transactionId or merchantId with merchantTradeNo',
    );
    expect(axiosPostSpy).not.toHaveBeenCalled();
  });

  it('treats unchanged shipping upload responses as idempotent success', async () => {
    const service = new WechatService();
    jest.spyOn(service, 'getAccessToken').mockResolvedValue('ACCESS_TOKEN');
    jest.spyOn(axios, 'post').mockResolvedValue({
      data: {
        errcode: 10060023,
        errmsg: '发货信息未更新',
      },
    });

    const result = await service.uploadShippingInfo(
      {
        order_key: {
          order_number_type: 2,
          mchid: '1900000109',
          transaction_id: '420000123',
        },
        logistics_type: 1,
        delivery_mode: 1,
        is_all_delivered: true,
        shipping_list: [
          {
            tracking_no: 'SF123456789',
            express_company: 'SF',
            item_desc: '鲜食套餐',
          },
        ],
        upload_time: '2026-06-14T00:00:00.000+08:00',
        payer: {
          openid: 'payer-openid',
        },
      },
      'wx-live-appid',
    );

    expect(result).toEqual({
      errcode: 10060023,
      errmsg: '发货信息未更新',
    });
  });

  it('checks whether an app is trade managed', async () => {
    const service = new WechatService();
    jest.spyOn(service, 'getAccessToken').mockResolvedValue('ACCESS_TOKEN');
    jest.spyOn(axios, 'post').mockResolvedValue({
      data: {
        errcode: 0,
        errmsg: 'ok',
        is_trade_managed: true,
      },
    });

    const result = await service.isTradeManaged('wx-live-appid');

    expect(axios.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/wxa/sec/order/is_trade_managed?access_token=ACCESS_TOKEN',
      { appid: 'wx-live-appid' },
    );
    expect(result.is_trade_managed).toBe(true);
  });

  it('checks whether trade management confirmation is completed', async () => {
    const service = new WechatService();
    jest.spyOn(service, 'getAccessToken').mockResolvedValue('ACCESS_TOKEN');
    jest.spyOn(axios, 'post').mockResolvedValue({
      data: {
        errcode: 0,
        errmsg: 'ok',
        completed: true,
      },
    });

    const result =
      await service.isTradeManagementConfirmationCompleted('wx-live-appid');

    expect(axios.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/wxa/sec/order/is_trade_management_confirmation_completed?access_token=ACCESS_TOKEN',
      { appid: 'wx-live-appid' },
    );
    expect(result.completed).toBe(true);
  });
});

describe('WechatService content security APIs', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      WECHAT_APP_ID: 'wx-live-appid',
      WECHAT_APP_SECRET: 'live-secret',
      WECHAT_FORCE_MOCK: '',
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  it('flags review text reported as risky by WeChat', async () => {
    const service = new WechatService();
    jest.spyOn(service, 'getAccessToken').mockResolvedValue('ACCESS_TOKEN');
    jest.spyOn(axios, 'post').mockResolvedValue({
      data: { errcode: 87014, errmsg: 'risky content' },
    });

    await expect(
      service.checkTextContent('风险文本', 'openid-1'),
    ).resolves.toEqual({ safe: false });
    expect(axios.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/wxa/msg_sec_check?access_token=ACCESS_TOKEN',
      { content: '风险文本', version: 2, scene: 2, openid: 'openid-1' },
    );
  });
});

describe('WechatService stable access_token and auto-retry', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      WECHAT_APP_ID: 'wx-live-appid',
      WECHAT_APP_SECRET: 'live-secret',
      WECHAT_FORCE_MOCK: '',
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  it('uses stable_token with force_refresh=false and caches the token', async () => {
    const postSpy = jest.spyOn(axios, 'post').mockResolvedValueOnce({
      data: {
        access_token: 'stable_tok_1',
        expires_in: 7200,
      },
    } as any);

    const service = new WechatService();
    const t1 = await service.getAccessToken();
    const t2 = await service.getAccessToken();

    expect(t1).toBe('stable_tok_1');
    expect(t2).toBe('stable_tok_1');
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/cgi-bin/stable_token',
      {
        grant_type: 'client_credential',
        appid: 'wx-live-appid',
        secret: 'live-secret',
        force_refresh: false,
      },
    );
  });

  it('refreshes access_token and retries once when uploadShippingInfo hits 40001', async () => {
    const postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValueOnce({
        data: { access_token: 'stale_tok', expires_in: 7200 },
      } as any)
      .mockResolvedValueOnce({
        data: { errcode: 40001, errmsg: 'invalid credential' },
      } as any)
      .mockResolvedValueOnce({
        data: { access_token: 'fresh_tok', expires_in: 7200 },
      } as any)
      .mockResolvedValueOnce({
        data: { errcode: 0, errmsg: 'ok' },
      } as any);

    const service = new WechatService();
    const res = await service.uploadShippingInfo({
      order_key: {
        order_number_type: 2,
        mchid: '1745769455',
        transaction_id: '4500000414202612159001704672',
      },
      logistics_type: 1,
      delivery_mode: 1,
      is_all_delivered: true,
      shipping_list: [
        {
          tracking_no: 'SF0203292984892',
          express_company: 'SF',
          item_desc: '鲜食订单',
        },
      ],
      upload_time: '2026-12-28T02:00:00+08:00',
      payer: { openid: 'openid_1' },
    });

    expect(res).toEqual({ errcode: 0, errmsg: 'ok' });
    expect(postSpy).toHaveBeenCalledTimes(4);
    expect(postSpy.mock.calls[1][0]).toContain(
      'upload_shipping_info?access_token=stale_tok',
    );
    expect(postSpy.mock.calls[2][1]).toEqual(
      expect.objectContaining({ force_refresh: false }),
    );
    expect(postSpy.mock.calls[3][0]).toContain(
      'upload_shipping_info?access_token=fresh_tok',
    );
  });

  it('escalates to force_refresh=true if non-forced refresh returns the same invalid token', async () => {
    const postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValueOnce({
        data: { access_token: 'same_bad_tok', expires_in: 7200 },
      } as any)
      .mockResolvedValueOnce({
        data: { errcode: 42001, errmsg: 'access_token expired' },
      } as any)
      .mockResolvedValueOnce({
        data: { access_token: 'same_bad_tok', expires_in: 60 },
      } as any)
      .mockResolvedValueOnce({
        data: { access_token: 'forced_tok', expires_in: 7200 },
      } as any)
      .mockResolvedValueOnce({
        data: { errcode: 0, errmsg: 'ok' },
      } as any);

    const service = new WechatService();
    const res = await service.uploadShippingInfo({
      order_key: {
        order_number_type: 2,
        mchid: '1745769455',
        transaction_id: 'tx-2',
      },
      logistics_type: 1,
      delivery_mode: 1,
      is_all_delivered: true,
      shipping_list: [
        {
          tracking_no: 'SF123456',
          express_company: 'SF',
          item_desc: '鲜食订单',
        },
      ],
      upload_time: '2026-12-28T02:00:00+08:00',
      payer: { openid: 'openid_2' },
    });

    expect(res).toEqual({ errcode: 0, errmsg: 'ok' });
    expect(postSpy).toHaveBeenCalledTimes(5);
    expect(postSpy.mock.calls[3][1]).toEqual(
      expect.objectContaining({ force_refresh: true }),
    );
    expect(postSpy.mock.calls[4][0]).toContain(
      'upload_shipping_info?access_token=forced_tok',
    );
  });

  it('does not retry on non-token business errors', async () => {
    const postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValueOnce({
        data: { access_token: 'good_tok', expires_in: 7200 },
      } as any)
      .mockResolvedValueOnce({
        data: { errcode: 10060004, errmsg: 'order not found' },
      } as any);

    const service = new WechatService();
    await expect(
      service.getShippingOrder({
        transactionId: 'tx-missing',
        merchantId: '1745769455',
      }),
    ).rejects.toThrow('WeChat shipping order query failed: 10060004');
    expect(postSpy).toHaveBeenCalledTimes(2);
  });
});
