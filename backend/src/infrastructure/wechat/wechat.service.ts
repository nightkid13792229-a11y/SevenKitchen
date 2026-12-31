import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import axios from 'axios';
import { NotificationObservabilityService } from '../../application/analytics/notification-observability.service';

interface WechatUserInfo {
  openid: string;
  unionid?: string;
  sessionKey?: string;
  appId?: string;
}

interface WechatAccessTokenResponse {
  access_token: string;
  expires_in: number;
  errcode: number;
  errmsg: string;
}

interface WechatPhoneNumberResponse {
  errcode: number;
  errmsg: string;
  phone_info?: {
    phoneNumber?: string;
    purePhoneNumber?: string;
    countryCode?: string;
  };
}

interface WechatAppConfig {
  appId: string;
  appSecret: string;
  label: string;
}

interface SubscriptionMessageData {
  [key: string]: {
    value: string;
  };
}

interface SendSubscriptionMessageParams {
  touser: string;
  template_id: string;
  page?: string;
  data: SubscriptionMessageData;
}

export interface SubscriptionObserveMeta {
  scene?: string;
  customerId?: string;
  bizType?: string;
  bizId?: string;
  suppressObserve?: boolean;
}

interface SendSubscriptionMessageResponse {
  errcode: number;
  errmsg: string;
  msgid?: string | number;
}

export interface WechatShippingInfoPayload {
  order_key: {
    order_number_type: 1 | 2;
    mchid: string;
    out_trade_no?: string;
    transaction_id?: string;
  };
  logistics_type: 1 | 2 | 3 | 4;
  delivery_mode: 1 | 2;
  is_all_delivered: boolean;
  shipping_list: Array<{
    tracking_no?: string;
    express_company?: string;
    item_desc: string;
    contact?: {
      consignor_contact?: string;
      receiver_contact?: string;
    };
  }>;
  upload_time: string;
  payer: {
    openid: string;
  };
}

interface WechatShippingInfoResponse {
  errcode: number;
  errmsg: string;
}

export interface WechatWaybillGoodsDetail {
  goods_name: string;
  goods_img_url: string;
  goods_desc?: string;
}

export interface WechatWaybillPayload {
  openid: string;
  sender_phone?: string;
  receiver_phone: string;
  delivery_id?: string;
  waybill_id: string;
  goods_info: {
    detail_list: WechatWaybillGoodsDetail[];
  };
  trans_id: string;
  order_detail_path?: string;
}

export interface WechatWaybillResponse {
  errcode: number;
  errmsg: string;
  waybill_token?: string;
}

const WECHAT_SHIPPING_INFO_NOT_UPDATED = 10060023;
const WECHAT_INVALID_TOKEN_ERRCODES = new Set([40001, 40014, 42001]);
const WECHAT_LOGISTICS_HTTP_TIMEOUT_MS = 8000;

function maskSensitiveLogValue(raw?: string | null): string | undefined {
  const value = String(raw || '').trim();
  if (!value) return undefined;
  if (value.length <= 6) return '***';
  return `${value.slice(0, 3)}***${value.slice(-3)}`;
}

export type WechatShippingOrderQuery =
  | {
      transactionId: string;
      merchantId?: string;
      subMerchantId?: string;
      merchantTradeNo?: never;
    }
  | {
      merchantId: string;
      merchantTradeNo: string;
      subMerchantId?: string;
      transactionId?: never;
    };

export interface WechatShippingOrder {
  transaction_id?: string;
  merchant_id?: string;
  sub_merchant_id?: string;
  merchant_trade_no?: string;
  description?: string;
  paid_amount?: number;
  openid?: string;
  trade_create_time?: number;
  pay_time?: number;
  in_complaint?: boolean;
  order_state: 1 | 2 | 3 | 4 | 5;
  shipping?: unknown;
}

export interface WechatShippingOrderResponse {
  errcode: number;
  errmsg: string;
  order?: WechatShippingOrder;
}

export interface WechatTradeManagedResponse {
  errcode: number;
  errmsg: string;
  is_trade_managed?: boolean;
}

export interface WechatTradeManagementConfirmationResponse {
  errcode: number;
  errmsg: string;
  completed?: boolean;
  is_trade_management_confirmation_completed?: boolean;
}

interface WechatSpecialShippingOrderResponse {
  errcode: number;
  errmsg: string;
}

interface WechatContentSecurityResponse {
  errcode: number;
  errmsg: string;
}

@Injectable()
export class WechatService {
  private readonly logger = new Logger(WechatService.name);
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly appConfigs: WechatAppConfig[];
  private readonly accessTokenCache = new Map<
    string,
    { token: string; expiresAt: number }
  >();
  private accessToken: string | null = null;
  accessTokenExpiresAt: number | null = null;

  private notificationObserver?: NotificationObservabilityService;

  constructor(
    @Optional()
    notificationObserver?: NotificationObservabilityService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {
    this.notificationObserver = notificationObserver;
    this.appId = process.env.WECHAT_APP_ID || '';
    this.appSecret = process.env.WECHAT_APP_SECRET || '';
    this.appConfigs = this.loadAppConfigs();

    if (this.appConfigs.length === 0) {
      this.logger.warn(
        'WeChat credentials not configured - Using mock mode for development',
      );
    }
  }

  setNotificationObserver(observer: NotificationObservabilityService): void {
    this.notificationObserver = observer;
  }

  private resolveNotificationObserver():
    | NotificationObservabilityService
    | undefined {
    if (this.notificationObserver) return this.notificationObserver;
    if (!this.moduleRef) return undefined;
    try {
      const resolved = this.moduleRef.get(NotificationObservabilityService, {
        strict: false,
      });
      if (resolved) {
        this.notificationObserver = resolved;
      }
      return resolved;
    } catch {
      return undefined;
    }
  }

  getPrimaryAppId(): string {
    return this.appConfigs[0]?.appId || this.appId;
  }

  private loadAppConfigs(): WechatAppConfig[] {
    const configs: WechatAppConfig[] = [];
    const addConfig = (
      appId: string | undefined,
      appSecret: string | undefined,
      label: string,
    ) => {
      const normalizedAppId = (appId || '').trim();
      const normalizedSecret = (appSecret || '').trim();
      if (!normalizedAppId || !normalizedSecret) return;
      if (configs.some((item) => item.appId === normalizedAppId)) return;
      configs.push({
        appId: normalizedAppId,
        appSecret: normalizedSecret,
        label,
      });
    };

    addConfig(
      process.env.WECHAT_APP_ID,
      process.env.WECHAT_APP_SECRET,
      'primary',
    );
    addConfig(
      process.env.WECHAT_LEGACY_APP_ID,
      process.env.WECHAT_LEGACY_APP_SECRET,
      'legacy',
    );
    addConfig(
      process.env.WECHAT_OLD_APP_ID,
      process.env.WECHAT_OLD_APP_SECRET,
      'legacy',
    );

    return configs;
  }

  /**
   * Check if running in mock mode (no WeChat credentials)
   */
  private isMockMode(): boolean {
    const forceMock = ['1', 'true', 'yes', 'on'].includes(
      (process.env.WECHAT_FORCE_MOCK || '').trim().toLowerCase(),
    );
    // Check if credentials are missing or are placeholder values
    const isPlaceholder =
      this.appConfigs.length === 0 ||
      this.appConfigs.every(
        (config) =>
          config.appId === 'your_wechat_app_id' ||
          config.appSecret === 'your_wechat_app_secret' ||
          config.appId === 'local_wechat_app_id' ||
          config.appSecret === 'local_wechat_app_secret' ||
          config.appId === 'touristappid',
      );
    const isMissing = this.appConfigs.length === 0;
    return forceMock || isMissing || isPlaceholder;
  }

  private getAppConfig(appId?: string): WechatAppConfig {
    if (this.isMockMode()) {
      return {
        appId: appId || this.appId || 'mock_appid',
        appSecret: this.appSecret || 'mock_secret',
        label: 'mock',
      };
    }

    const config = appId
      ? this.appConfigs.find((item) => item.appId === appId)
      : this.appConfigs[0];

    if (!config) {
      throw new Error(
        appId
          ? `WeChat credentials not configured for AppID: ${appId}`
          : 'WeChat credentials not configured',
      );
    }

    return config;
  }

  /**
   * 通过微信code换取用户openid
   * @param code 微信小程序wx.login()获取的code
   */
  async code2Session(code: string, appId?: string): Promise<WechatUserInfo> {
    // Mock mode for development (when WeChat credentials are not configured)
    if (this.isMockMode()) {
      console.log('[WechatService] ===== MOCK MODE =====');
      console.log(
        '[WechatService] Using mock WeChat authentication for development',
      );
      console.log('[WechatService] appId:', appId || this.appId);
      console.log('[WechatService] appSecret configured:', !!this.appSecret);

      const mockCodePrefix = code.substring(0, 8);
      const mockOpenid =
        process.env.WECHAT_MOCK_OPENID?.trim() ||
        `mock_openid_${mockCodePrefix}`;
      const mockUnionid =
        process.env.WECHAT_MOCK_UNIONID?.trim() ||
        `mock_unionid_${mockCodePrefix}`;
      console.log('[WechatService] Generated mock openid:', mockOpenid);

      const result = {
        openid: mockOpenid,
        unionid: mockUnionid,
        sessionKey: 'mock_session_key',
        appId: appId || this.appId || 'mock_appid',
      };

      console.log('[WechatService] Returning mock result:', result);
      return result;
    }

    const configs = appId ? [this.getAppConfig(appId)] : this.appConfigs;
    let lastError: unknown = null;
    for (const config of configs) {
      try {
        return await this.code2SessionWithConfig(code, config);
      } catch (error) {
        lastError = error;
        this.logger.warn(
          `Failed to get WeChat session with ${config.label} AppID ${config.appId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    this.logger.error('Failed to get WeChat session:', lastError);
    throw new Error('Failed to authenticate with WeChat');
  }

  private async code2SessionWithConfig(
    code: string,
    config: WechatAppConfig,
  ): Promise<WechatUserInfo> {
    const url = 'https://api.weixin.qq.com/sns/jscode2session';
    const params = {
      appid: config.appId,
      secret: config.appSecret,
      js_code: code,
      grant_type: 'authorization_code',
    };

    try {
      const response = await axios.get(url, { params });
      const data = response.data;

      if (data.errcode) {
        throw new Error(`WeChat API error: ${data.errcode} - ${data.errmsg}`);
      }

      return {
        openid: data.openid,
        unionid: data.unionid,
        sessionKey: data.session_key,
        appId: config.appId,
      };
    } catch (error) {
      throw error;
    }
  }

  /**
   * 清除指定 AppID 的本地 access_token 缓存（遇到 40001/40014/42001 时触发）
   */
  invalidateAccessToken(appId?: string): void {
    const config = this.getAppConfig(appId);
    this.accessTokenCache.delete(config.appId);
    if (!appId || config.appId === this.appId) {
      this.accessToken = null;
      this.accessTokenExpiresAt = null;
    }
  }

  /**
   * 获取微信 access_token（使用微信官方稳定版接口 getStableAccessToken）。
   *
   * 相比旧版 cgi-bin/token：
   *   · 默认 force_refresh=false 不会把其他环境/进程正在使用的有效 token 顶失效；
   *   · 遇到 40001/40014/42001 时先清本地缓存再以 force_refresh=false 拉取最新 token，
   *     仅当换回的 token 与失败那次相同时才升级 force_refresh=true（避免耗尽每日 20 次强刷配额）。
   */
  async getAccessToken(
    appId?: string,
    options?: { forceRefresh?: boolean },
  ): Promise<string> {
    const config = this.getAppConfig(appId);
    const forceRefresh = Boolean(options?.forceRefresh);

    if (!forceRefresh) {
      const cached = this.accessTokenCache.get(config.appId);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.token;
      }

      // 检查缓存是否有效
      if (
        !appId &&
        this.accessToken &&
        this.accessTokenExpiresAt &&
        Date.now() < this.accessTokenExpiresAt
      ) {
        return this.accessToken;
      }
    }

    const url = 'https://api.weixin.qq.com/cgi-bin/stable_token';
    const body = {
      grant_type: 'client_credential',
      appid: config.appId,
      secret: config.appSecret,
      force_refresh: forceRefresh,
    };

    try {
      const response = await axios.post<WechatAccessTokenResponse>(url, body);
      const data = response.data;

      if (data.errcode) {
        throw new Error(
          `Failed to get access token: ${data.errcode} - ${data.errmsg}`,
        );
      }

      // 缓存 access_token（稳定版在临近过期时可能返回较小的 expires_in，做下限保护）
      const expiresIn = Number(data.expires_in || 7200);
      const ttlSeconds =
        expiresIn > 360 ? expiresIn - 300 : Math.max(expiresIn - 30, 5);
      const expiresAt = Date.now() + ttlSeconds * 1000;
      this.accessTokenCache.set(config.appId, {
        token: data.access_token,
        expiresAt,
      });
      if (!appId || config.appId === this.appId) {
        this.accessToken = data.access_token;
        this.accessTokenExpiresAt = expiresAt;
      }

      return data.access_token;
    } catch (error) {
      this.logger.error('Failed to get WeChat access token:', error);
      throw new Error('Failed to get WeChat access token');
    }
  }

  /**
   * 带 access_token 失效自动刷新重试的微信接口执行包装器。
   */
  private async executeWithAccessTokenRetry<T extends { errcode?: number }>(
    appId: string | undefined,
    actionLabel: string,
    requestFn: (accessToken: string) => Promise<T>,
  ): Promise<T> {
    const firstToken = await this.getAccessToken(appId);
    const firstResult = await requestFn(firstToken);

    if (
      firstResult?.errcode === undefined ||
      !WECHAT_INVALID_TOKEN_ERRCODES.has(firstResult.errcode)
    ) {
      return firstResult;
    }

    this.logger.warn(
      `[WechatService] ${actionLabel} hit invalid access_token (${firstResult.errcode}), refreshing token and retrying once`,
    );
    this.invalidateAccessToken(appId);

    let retryToken = await this.getAccessToken(appId, { forceRefresh: false });
    if (retryToken === firstToken) {
      retryToken = await this.getAccessToken(appId, { forceRefresh: true });
    }

    return requestFn(retryToken);
  }

  async checkTextContent(
    content: string,
    openid: string,
  ): Promise<{ safe: boolean }> {
    if (this.isMockMode()) {
      return { safe: true };
    }

    const data = await this.executeWithAccessTokenRetry(
      undefined,
      'checkTextContent',
      async (accessToken) => {
        const response = await axios.post<WechatContentSecurityResponse>(
          `https://api.weixin.qq.com/wxa/msg_sec_check?access_token=${accessToken}`,
          {
            content,
            version: 2,
            scene: 2,
            openid,
          },
        );
        return response.data;
      },
    );

    if (data.errcode === 0) {
      return { safe: true };
    }
    if (data.errcode === 87014) {
      return { safe: false };
    }

    throw new Error(
      `WeChat content security check failed: ${data.errcode} - ${data.errmsg}`,
    );
  }

  async getPhoneNumber(
    code: string,
    appId?: string,
  ): Promise<{
    phoneNumber: string;
    purePhoneNumber?: string;
    countryCode?: string;
  }> {
    if (this.isMockMode()) {
      return {
        phoneNumber: '13800000000',
        purePhoneNumber: '13800000000',
        countryCode: '86',
      };
    }

    const config = this.getAppConfig(appId);

    try {
      const data = await this.executeWithAccessTokenRetry(
        config.appId,
        'getPhoneNumber',
        async (accessToken) => {
          const url = `https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=${accessToken}`;
          const response = await axios.post<WechatPhoneNumberResponse>(url, {
            code,
          });
          return response.data;
        },
      );

      if (data.errcode !== 0) {
        throw new Error(
          `Failed to get phone number: ${data.errcode} - ${data.errmsg}`,
        );
      }

      const phoneNumber = data.phone_info?.phoneNumber;
      if (!phoneNumber) {
        throw new Error('WeChat did not return phone number');
      }

      return {
        phoneNumber,
        purePhoneNumber: data.phone_info?.purePhoneNumber,
        countryCode: data.phone_info?.countryCode,
      };
    } catch (error) {
      this.logger.error('Failed to get WeChat phone number:', error);
      throw new Error('Failed to get WeChat phone number');
    }
  }

  /**
   * 发送微信订阅消息
   * @param params 订阅消息参数
   */
  async sendSubscriptionMessage(
    params: SendSubscriptionMessageParams,
    observeMeta?: SubscriptionObserveMeta,
  ): Promise<{ success: boolean; msgid?: string; error?: string }> {
    const observer = observeMeta?.suppressObserve
      ? undefined
      : this.resolveNotificationObserver();

    // Mock mode for development
    if (this.isMockMode()) {
      this.logger.log('===== MOCK MODE - Sending Subscription Message =====');
      this.logger.log('To user:', params.touser);
      this.logger.log('Template ID:', params.template_id);
      this.logger.log('Page:', params.page || 'N/A');
      this.logger.log('Data:', JSON.stringify(params.data, null, 2));

      void observer?.recordSubscribeDelivery({
        openid: params.touser,
        templateId: params.template_id,
        targetPage: params.page || null,
        success: true,
        isMock: true,
        scene: observeMeta?.scene,
        customerId: observeMeta?.customerId,
        bizType: observeMeta?.bizType,
        bizId: observeMeta?.bizId,
      });

      return {
        success: true,
        msgid: `mock_msgid_${Date.now()}`,
      };
    }

    // Production mode with real WeChat API
    try {
      const data = await this.executeWithAccessTokenRetry(
        undefined,
        'sendSubscriptionMessage',
        async (accessToken) => {
          const url = `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${accessToken}`;
          const response = await axios.post<SendSubscriptionMessageResponse>(
            url,
            params,
          );
          return response.data;
        },
      );

      if (data.errcode === 0) {
        const normalizedMsgId =
          data.msgid !== undefined &&
          data.msgid !== null &&
          String(data.msgid).trim() !== ''
            ? String(data.msgid)
            : undefined;
        this.logger.log(
          `Subscription message sent successfully to ${params.touser}, msgid: ${normalizedMsgId ?? data.msgid}`,
        );
        void observer?.recordSubscribeDelivery({
          openid: params.touser,
          templateId: params.template_id,
          targetPage: params.page || null,
          success: true,
          scene: observeMeta?.scene,
          customerId: observeMeta?.customerId,
          bizType: observeMeta?.bizType,
          bizId: observeMeta?.bizId,
        });
        return {
          success: true,
          msgid: normalizedMsgId,
        };
      } else {
        const errorText = `${data.errcode} - ${data.errmsg}`;
        this.logger.error(
          `Failed to send subscription message: ${errorText}`,
        );
        void observer?.recordSubscribeDelivery({
          openid: params.touser,
          templateId: params.template_id,
          targetPage: params.page || null,
          success: false,
          error: errorText,
          scene: observeMeta?.scene,
          customerId: observeMeta?.customerId,
          bizType: observeMeta?.bizType,
          bizId: observeMeta?.bizId,
        });
        return {
          success: false,
          error: errorText,
        };
      }
    } catch (error) {
      this.logger.error('Failed to send subscription message:', error);
      const errorText = error instanceof Error ? error.message : 'Unknown error';
      void observer?.recordSubscribeDelivery({
        openid: params.touser,
        templateId: params.template_id,
        targetPage: params.page || null,
        success: false,
        error: errorText,
        scene: observeMeta?.scene,
        customerId: observeMeta?.customerId,
        bizType: observeMeta?.bizType,
        bizId: observeMeta?.bizId,
      });
      return {
        success: false,
        error: errorText,
      };
    }
  }

  async uploadShippingInfo(
    payload: WechatShippingInfoPayload,
    appId?: string,
  ): Promise<WechatShippingInfoResponse> {
    if (this.isMockMode()) {
      this.logger.log('===== MOCK MODE - Uploading WeChat Shipping Info =====');
      this.logger.log(JSON.stringify(payload, null, 2));
      return { errcode: 0, errmsg: 'ok' };
    }

    const data = await this.executeWithAccessTokenRetry(
      appId,
      'uploadShippingInfo',
      async (accessToken) => {
        const url = `https://api.weixin.qq.com/wxa/sec/order/upload_shipping_info?access_token=${accessToken}`;
        const response = await axios.post<WechatShippingInfoResponse>(
          url,
          payload,
          { timeout: WECHAT_LOGISTICS_HTTP_TIMEOUT_MS },
        );
        return response.data;
      },
    );

    if (
      data.errcode !== 0 &&
      data.errcode !== WECHAT_SHIPPING_INFO_NOT_UPDATED
    ) {
      throw new Error(
        `WeChat shipping upload failed: ${data.errcode} - ${data.errmsg}`,
      );
    }

    return data;
  }

  /**
   * 微信官方「物流消息」传运单接口（follow_waybill）。
   * 发货时同步一次，微信会在揽件、派送、签收等关键节点自动推送服务通知。
   */
  async followWaybill(
    payload: WechatWaybillPayload,
    appId?: string,
  ): Promise<WechatWaybillResponse> {
    if (this.isMockMode()) {
      this.logger.log('===== MOCK MODE - Following WeChat Waybill =====');
      this.logger.log(
        JSON.stringify({
          ...payload,
          openid: maskSensitiveLogValue(payload.openid),
          receiver_phone: maskSensitiveLogValue(payload.receiver_phone),
          sender_phone: maskSensitiveLogValue(payload.sender_phone),
          trans_id: maskSensitiveLogValue(payload.trans_id),
        }),
      );
      return {
        errcode: 0,
        errmsg: 'ok',
        waybill_token: `mock_follow_${payload.waybill_id}`,
      };
    }

    const data = await this.executeWithAccessTokenRetry(
      appId,
      'followWaybill',
      async (accessToken) => {
        const url = `https://api.weixin.qq.com/cgi-bin/express/delivery/open_msg/follow_waybill?access_token=${accessToken}`;
        const response = await axios.post<WechatWaybillResponse>(url, payload, {
          timeout: WECHAT_LOGISTICS_HTTP_TIMEOUT_MS,
        });
        return response.data;
      },
    );

    if (data.errcode !== 0) {
      throw new Error(
        `WeChat follow_waybill failed: ${data.errcode} - ${data.errmsg}`,
      );
    }

    return data;
  }

  /**
   * 微信官方「物流查询组件」传运单接口（trace_waybill）。
   * 返回 waybill_token，供小程序端 logisticsPlugin.openWaybillTracking 使用。
   */
  async traceWaybill(
    payload: WechatWaybillPayload,
    appId?: string,
  ): Promise<WechatWaybillResponse> {
    if (this.isMockMode()) {
      this.logger.log('===== MOCK MODE - Tracing WeChat Waybill =====');
      this.logger.log(
        JSON.stringify({
          ...payload,
          openid: maskSensitiveLogValue(payload.openid),
          receiver_phone: maskSensitiveLogValue(payload.receiver_phone),
          sender_phone: maskSensitiveLogValue(payload.sender_phone),
          trans_id: maskSensitiveLogValue(payload.trans_id),
        }),
      );
      return {
        errcode: 0,
        errmsg: 'ok',
        waybill_token: `mock_trace_${payload.waybill_id}`,
      };
    }

    const data = await this.executeWithAccessTokenRetry(
      appId,
      'traceWaybill',
      async (accessToken) => {
        const url = `https://api.weixin.qq.com/cgi-bin/express/delivery/open_msg/trace_waybill?access_token=${accessToken}`;
        const response = await axios.post<WechatWaybillResponse>(url, payload, {
          timeout: WECHAT_LOGISTICS_HTTP_TIMEOUT_MS,
        });
        return response.data;
      },
    );

    if (data.errcode !== 0) {
      throw new Error(
        `WeChat trace_waybill failed: ${data.errcode} - ${data.errmsg}`,
      );
    }

    if (!data.waybill_token) {
      throw new Error('WeChat trace_waybill did not return waybill_token');
    }

    return data;
  }

  async getShippingOrder(
    query: WechatShippingOrderQuery,
    appId?: string,
  ): Promise<WechatShippingOrderResponse> {
    const hasTransactionId = Boolean(query.transactionId);
    const hasMerchantTradeNo = Boolean(query.merchantId && query.merchantTradeNo);

    if (!hasTransactionId && !hasMerchantTradeNo) {
      throw new Error(
        'WeChat shipping order query requires transactionId or merchantId with merchantTradeNo',
      );
    }

    if (this.isMockMode()) {
      this.logger.log('===== MOCK MODE - Getting WeChat Shipping Order =====');
      this.logger.log(JSON.stringify(query, null, 2));
      return {
        errcode: 0,
        errmsg: 'ok',
        order: {
          transaction_id: query.transactionId,
          merchant_id: query.merchantId,
          sub_merchant_id: query.subMerchantId,
          merchant_trade_no: query.merchantTradeNo,
          order_state: 3,
        },
      };
    }

    const payload = {
      ...(query.transactionId ? { transaction_id: query.transactionId } : {}),
      ...(query.merchantId ? { merchant_id: query.merchantId } : {}),
      ...(query.subMerchantId
        ? { sub_merchant_id: query.subMerchantId }
        : {}),
      ...(query.merchantTradeNo
        ? { merchant_trade_no: query.merchantTradeNo }
        : {}),
    };
    const data = await this.executeWithAccessTokenRetry(
      appId,
      'getShippingOrder',
      async (accessToken) => {
        const url = `https://api.weixin.qq.com/wxa/sec/order/get_order?access_token=${accessToken}`;
        const response = await axios.post<WechatShippingOrderResponse>(
          url,
          payload,
        );
        return response.data;
      },
    );

    if (data.errcode !== 0) {
      throw new Error(
        `WeChat shipping order query failed: ${data.errcode} - ${data.errmsg}`,
      );
    }

    return data;
  }

  async isTradeManaged(
    appId?: string,
  ): Promise<WechatTradeManagedResponse> {
    if (this.isMockMode()) {
      this.logger.log('===== MOCK MODE - Checking WeChat Trade Managed =====');
      return { errcode: 0, errmsg: 'ok', is_trade_managed: true };
    }

    const config = this.getAppConfig(appId);
    const data = await this.executeWithAccessTokenRetry(
      config.appId,
      'isTradeManaged',
      async (accessToken) => {
        const url = `https://api.weixin.qq.com/wxa/sec/order/is_trade_managed?access_token=${accessToken}`;
        const response = await axios.post<WechatTradeManagedResponse>(url, {
          appid: config.appId,
        });
        return response.data;
      },
    );

    if (data.errcode !== 0) {
      throw new Error(
        `WeChat trade managed check failed: ${data.errcode} - ${data.errmsg}`,
      );
    }

    return data;
  }

  async isTradeManagementConfirmationCompleted(
    appId?: string,
  ): Promise<WechatTradeManagementConfirmationResponse> {
    if (this.isMockMode()) {
      this.logger.log(
        '===== MOCK MODE - Checking WeChat Trade Management Confirmation =====',
      );
      return { errcode: 0, errmsg: 'ok', completed: true };
    }

    const config = this.getAppConfig(appId);
    const data = await this.executeWithAccessTokenRetry(
      config.appId,
      'isTradeManagementConfirmationCompleted',
      async (accessToken) => {
        const url = `https://api.weixin.qq.com/wxa/sec/order/is_trade_management_confirmation_completed?access_token=${accessToken}`;
        const response =
          await axios.post<WechatTradeManagementConfirmationResponse>(url, {
            appid: config.appId,
          });
        return response.data;
      },
    );

    if (data.errcode !== 0) {
      throw new Error(
        `WeChat trade management confirmation check failed: ${data.errcode} - ${data.errmsg}`,
      );
    }

    return data;
  }

  async reportSpecialShippingOrder(
    payload: {
      order_id: string;
      type: 1 | 2;
      delay_to?: number;
    },
    appId?: string,
  ): Promise<WechatSpecialShippingOrderResponse> {
    if (this.isMockMode()) {
      this.logger.log('===== MOCK MODE - Reporting WeChat Special Shipping Order =====');
      this.logger.log(JSON.stringify(payload, null, 2));
      return { errcode: 0, errmsg: 'ok' };
    }

    const data = await this.executeWithAccessTokenRetry(
      appId,
      'reportSpecialShippingOrder',
      async (accessToken) => {
        const url = `https://api.weixin.qq.com/wxa/sec/order/opspecialorder?access_token=${accessToken}`;
        const response = await axios.post<WechatSpecialShippingOrderResponse>(
          url,
          payload,
        );
        return response.data;
      },
    );

    if (data.errcode !== 0) {
      throw new Error(
        `WeChat special shipping report failed: ${data.errcode} - ${data.errmsg}`,
      );
    }

    return data;
  }

  /**
   * 发送定制食谱订单状态通知
   * @param openid 用户openid
   * @param orderId 订单号
   * @param status 订单状态
   * @param recipeId 食谱ID (已交付时)
   */
  async sendCustomRecipeOrderNotification(
    openid: string,
    orderId: string,
    status: string,
    recipeId?: string,
  ): Promise<{ success: boolean; msgid?: string; error?: string }> {
    const templateId = process.env.WECHAT_TEMPLATE_CUSTOM_RECIPE_ORDER || '';

    if (!templateId) {
      this.logger.warn(
        'WeChat template ID for custom recipe order not configured',
      );
      return { success: false, error: 'Template ID not configured' };
    }

    const statusTextMap: Record<string, string> = {
      PAID: '已付款',
      IN_PROGRESS: '制作中',
      DELIVERED: '已交付',
      /**
       * 售后处理完成（2026-10-18 · 需求 2.5.8）。
       *
       * 这条要能发出去，**前提是顾客在提交售后时申请过一次订阅**
       * （微信是一次性订阅：一次授权只能下发一条）。
       * 所以小程序在"提交售后"那一刻申请，正好接住这一条。
       */
      AFTERSALE_RESOLVED: '售后已处理',
    };

    const statusText = statusTextMap[status] || status;

    // thing 类型限 20 字以内
    const note =
      status === 'DELIVERED' && recipeId
        ? '定制食谱已制作完成'
        : '我们会尽快完成';

    const normalizedOrderId = orderId.substring(0, 20);

    /**
     * 微信按**字段类型**分配 key（事物→thing1，字母数字→character_string1…），
     * 而模板是从公共模板库选来的，我们无法在代码里预知"订单编号"被归成哪一类。
     * 所以这里准备好两套候选，先试一套，被微信判为参数不合法时再换另一套。
     *
     * 当前模板（「订单完成通知」：订单编号 / 订单状态 / 温馨提示）走的是 A；
     * B 是兜底，万一以后换成三个"事物"字段的模板也照样能用。
     */
    const candidates: Array<Record<string, { value: string }>> = [
      {
        character_string1: { value: normalizedOrderId },
        thing1: { value: statusText },
        thing2: { value: note },
      },
      {
        thing1: { value: normalizedOrderId },
        thing2: { value: statusText },
        thing3: { value: note },
      },
    ];

    const page =
      status === 'DELIVERED' && recipeId
        ? `pages/recipe-detail/index?id=${recipeId}`
        : /**
           * 2026-10-24：定制专属列表页已删除，非交付状态的消息
           * 直接落到**这张订单的详情**，顾客点开就看当前进度，
           * 不再经过一个已经不存在（或将来会删）的列表页。
           */
          `pages/custom-recipe/order-detail?orderId=${encodeURIComponent(
            normalizedOrderId,
          )}`;

    let last: { success: boolean; msgid?: string; error?: string } = {
      success: false,
      error: 'no candidate payload',
    };

    const observer = this.resolveNotificationObserver();
    for (let i = 0; i < candidates.length; i += 1) {
      const result = await this.sendSubscriptionMessage(
        {
          touser: openid,
          template_id: templateId,
          page,
          data: candidates[i] as SubscriptionMessageData,
        },
        { suppressObserve: true },
      );

      if (result.success) {
        void observer?.recordSubscribeDelivery({
          openid,
          templateId,
          targetPage: page,
          success: true,
          isMock: this.isMockMode(),
          scene: 'CUSTOM_RECIPE',
          bizType: 'CUSTOM_RECIPE',
          bizId: normalizedOrderId,
        });
        return result;
      }

      last = result;
      const error = String(result.error || '');

      /**
       * 只有"字段名/参数不合法"才值得换一套再试。
       * 43101（用户未订阅）之类的错误换 key 也没用，直接返回，避免多余调用。
       */
      const looksLikeFieldError =
        error.includes('47003') ||
        error.includes('40037') ||
        error.toLowerCase().includes('data.');

      if (!looksLikeFieldError) {
        void observer?.recordSubscribeDelivery({
          openid,
          templateId,
          targetPage: page,
          success: false,
          error,
          scene: 'CUSTOM_RECIPE',
          bizType: 'CUSTOM_RECIPE',
          bizId: normalizedOrderId,
        });
        return result;
      }

      this.logger.warn(
        `定制订单通知的字段命名不匹配（第 ${i + 1} 套），换下一套重试：${error}`,
      );
    }

    void observer?.recordSubscribeDelivery({
      openid,
      templateId,
      targetPage: page,
      success: false,
      error: last.error || 'no candidate payload',
      scene: 'CUSTOM_RECIPE',
      bizType: 'CUSTOM_RECIPE',
      bizId: normalizedOrderId,
    });
    return last;
  }
}
