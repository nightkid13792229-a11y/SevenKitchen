import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { createHash, randomBytes } from 'crypto';

export interface WecomKfAuth {
  corpId: string;
  secret: string;
}

export interface WecomKfSyncMessageItem {
  msgid: string;
  open_kfid?: string;
  external_userid?: string;
  send_time?: number;
  origin?: number; // 3 = 微信客户, 4 = 系统事件, 5 = 接待人员回复
  servicer_userid?: string;
  msgtype: string;
  text?: { content?: string; menu_id?: string };
  image?: { media_id?: string };
  voice?: { media_id?: string };
  video?: { media_id?: string };
  file?: { media_id?: string };
  location?: {
    latitude?: number;
    longitude?: number;
    name?: string;
    address?: string;
  };
  link?: {
    title?: string;
    desc?: string;
    url?: string;
    pic_url?: string;
  };
  business_card?: { userid?: string };
  miniprogram?: {
    title?: string;
    appid?: string;
    pagepath?: string;
    thumb_media_id?: string;
  };
  merged_msg?: {
    title?: string;
    item?: Array<Record<string, unknown>>;
  };
  channels_shop_product?: {
    product_id?: string;
    head_image?: string;
    title?: string;
    sales_price?: string;
    shop_nickname?: string;
  };
  channels_shop_order?: {
    order_id?: string;
    product_titles?: string;
    price_wording?: string;
    state?: string;
    shop_nickname?: string;
  };
  event?: {
    event_type?: string;
    open_kfid?: string;
    external_userid?: string;
    scene?: string;
    scene_param?: string;
    welcome_code?: string;
    fail_msgid?: string;
    fail_type?: number;
    servicer_userid?: string;
    status?: number;
    change_type?: number;
    old_servicer_userid?: string;
    new_servicer_userid?: string;
    msg_code?: string;
    recall_msgid?: string;
  };
  [key: string]: unknown;
}

export interface WecomKfSyncResult {
  nextCursor: string | null;
  hasMore: boolean;
  msgList: WecomKfSyncMessageItem[];
}

export interface WecomKfCustomerProfile {
  externalUserId: string;
  nickname: string | null;
  avatar: string | null;
  gender: number | null;
  unionid: string | null;
  enterSessionContext?: Record<string, unknown> | null;
}

export interface WecomKfServicer {
  userid: string;
  status: number; // 0 = 接待中, 1 = 停止接待
  departmentId?: number;
}

export interface WecomKfServiceStateResult {
  serviceState: number; // 0 未处理, 1 智能助手, 2 待接入池, 3 人工接待, 4 已结束
  servicerUserId: string | null;
}

export interface WecomExternalContactProfile {
  externalUserId: string;
  name: string | null;
  avatar: string | null;
  gender: number | null;
  unionid: string | null;
}

export interface WecomJsapiSignature {
  timestamp: number;
  nonceStr: string;
  signature: string;
}

interface CachedAccessToken {
  token: string;
  expiresAt: number;
}

interface CachedTempMedia {
  mediaId: string;
  expiresAt: number;
}

export interface WecomKfMsgMenuPayload {
  head_content?: string;
  list: Array<
    | { type: 'click'; click: { id: string; content: string } }
    | { type: 'text'; text: { content: string; no_newline?: 0 | 1 } }
  >;
  tail_content?: string;
}

const TOKEN_EXPIRED_ERRCODES = new Set([40014, 42001, 40001]);
const TEMP_MEDIA_TTL_MS = 60 * 60 * 60 * 1000; // 60 小时（企微临时素材有效期 72 小时）

@Injectable()
export class WecomKfClient {
  private readonly logger = new Logger(WecomKfClient.name);
  private readonly tokenCache = new Map<string, CachedAccessToken>();
  private readonly corpTicketCache = new Map<string, CachedAccessToken>();
  private readonly agentTicketCache = new Map<string, CachedAccessToken>();
  private readonly tempMediaCache = new Map<string, CachedTempMedia>();

  private cacheKey(auth: WecomKfAuth): string {
    const secretHash = createHash('sha256')
      .update(auth.secret)
      .digest('hex')
      .slice(0, 16);
    return `${auth.corpId}:${secretHash}`;
  }

  async getAccessToken(auth: WecomKfAuth, forceRefresh = false): Promise<string> {
    const key = this.cacheKey(auth);
    const cached = this.tokenCache.get(key);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
      return cached.token;
    }

    const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(
      auth.corpId,
    )}&corpsecret=${encodeURIComponent(auth.secret)}`;
    const { data } = await axios.get(url, { timeout: 10000 });
    if (!data || Number(data.errcode) !== 0 || !data.access_token) {
      throw new Error(
        `获取企业微信凭证失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '请检查企业 ID 与客服 Secret 是否正确'
        }`,
      );
    }

    const expiresIn = Math.max(60, Number(data.expires_in || 7200) - 300);
    this.tokenCache.set(key, {
      token: String(data.access_token),
      expiresAt: Date.now() + expiresIn * 1000,
    });
    return String(data.access_token);
  }

  private async requestWithTokenRetry<T extends { errcode?: number; errmsg?: string }>(
    auth: WecomKfAuth,
    fn: (accessToken: string) => Promise<T>,
  ): Promise<T> {
    const token = await this.getAccessToken(auth, false);
    const first = await fn(token);
    if (first && TOKEN_EXPIRED_ERRCODES.has(Number(first.errcode))) {
      this.logger.warn(
        `[WecomKfClient] Token expired (${first.errcode}), refreshing and retrying once`,
      );
      const refreshed = await this.getAccessToken(auth, true);
      return fn(refreshed);
    }
    return first;
  }

  async syncMessages(
    auth: WecomKfAuth,
    params: {
      cursor?: string | null;
      token?: string | null;
      openKfid?: string | null;
      limit?: number;
    },
  ): Promise<WecomKfSyncResult> {
    const body: Record<string, unknown> = {
      limit: Math.min(Math.max(Number(params.limit || 200), 1), 1000),
    };
    if (params.cursor) body.cursor = params.cursor;
    if (params.token) body.token = params.token;
    if (params.openKfid) body.open_kfid = params.openKfid;

    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.post(
        `https://qyapi.weixin.qq.com/cgi-bin/kf/sync_msg?access_token=${encodeURIComponent(
          accessToken,
        )}`,
        body,
        { timeout: 15000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0) {
      throw new Error(
        `拉取微信客服消息失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    return {
      nextCursor: data.next_cursor ? String(data.next_cursor) : null,
      hasMore: Number(data.has_more) === 1,
      msgList: Array.isArray(data.msg_list) ? data.msg_list : [],
    };
  }

  async batchGetCustomers(
    auth: WecomKfAuth,
    externalUserIds: string[],
  ): Promise<Map<string, WecomKfCustomerProfile>> {
    const result = new Map<string, WecomKfCustomerProfile>();
    const uniqueIds = Array.from(
      new Set(externalUserIds.map((id) => id.trim()).filter(Boolean)),
    );
    if (uniqueIds.length === 0) return result;

    // 微信客服限制单次最多 100 个 external_userid
    for (let i = 0; i < uniqueIds.length; i += 100) {
      const chunk = uniqueIds.slice(i, i + 100);
      try {
        const data = await this.requestWithTokenRetry<any>(
          auth,
          async (accessToken) => {
            const response = await axios.post(
              `https://qyapi.weixin.qq.com/cgi-bin/kf/customer/batchget?access_token=${encodeURIComponent(
                accessToken,
              )}`,
              {
                external_userid_list: chunk,
                need_enter_session_context: 1,
              },
              { timeout: 10000 },
            );
            return response.data;
          },
        );
        if (Number(data?.errcode) !== 0) {
          this.logger.warn(
            `[WecomKfClient] customer/batchget failed (${data?.errcode}): ${data?.errmsg}`,
          );
          continue;
        }
        const list = Array.isArray(data?.customer_list) ? data.customer_list : [];
        for (const item of list) {
          if (!item?.external_userid) continue;
          const externalUserId = String(item.external_userid);
          result.set(externalUserId, {
            externalUserId,
            nickname: item.nickname ? String(item.nickname) : null,
            avatar: item.avatar ? String(item.avatar) : null,
            gender:
              typeof item.gender === 'number' ? item.gender : null,
            unionid: item.unionid ? String(item.unionid) : null,
            enterSessionContext:
              item.enter_session_context && typeof item.enter_session_context === 'object'
                ? item.enter_session_context
                : null,
          });
        }
      } catch (error: any) {
        this.logger.warn(
          `[WecomKfClient] customer/batchget exception: ${error?.message || error}`,
        );
      }
    }

    return result;
  }

  async listServicers(
    auth: WecomKfAuth,
    openKfid: string,
  ): Promise<WecomKfServicer[]> {
    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.get(
        `https://qyapi.weixin.qq.com/cgi-bin/kf/servicer/list?access_token=${encodeURIComponent(
          accessToken,
        )}&open_kfid=${encodeURIComponent(openKfid)}`,
        { timeout: 10000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0) {
      throw new Error(
        `获取企微接待人员列表失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    const rawList = Array.isArray(data.servicer_list) ? data.servicer_list : [];
    return rawList
      .filter((item: any) => Boolean(item?.userid))
      .map((item: any) => ({
        userid: String(item.userid),
        status: Number(item.status ?? 0),
        departmentId:
          item.department_id !== undefined ? Number(item.department_id) : undefined,
      }));
  }

  async getServiceState(
    auth: WecomKfAuth,
    params: { openKfid: string; externalUserId: string },
  ): Promise<WecomKfServiceStateResult> {
    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.post(
        `https://qyapi.weixin.qq.com/cgi-bin/kf/service_state/get?access_token=${encodeURIComponent(
          accessToken,
        )}`,
        {
          open_kfid: params.openKfid,
          external_userid: params.externalUserId,
        },
        { timeout: 10000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0) {
      throw new Error(
        `获取会话状态失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    return {
      serviceState: Number(data.service_state ?? 0),
      servicerUserId: data.servicer_userid ? String(data.servicer_userid) : null,
    };
  }

  async transferServiceState(
    auth: WecomKfAuth,
    params: {
      openKfid: string;
      externalUserId: string;
      serviceState: number;
      servicerUserId?: string;
    },
  ): Promise<{ msgCode: string | null }> {
    const body: Record<string, unknown> = {
      open_kfid: params.openKfid,
      external_userid: params.externalUserId,
      service_state: params.serviceState,
    };
    if (params.servicerUserId) {
      body.servicer_userid = params.servicerUserId;
    }

    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.post(
        `https://qyapi.weixin.qq.com/cgi-bin/kf/service_state/trans?access_token=${encodeURIComponent(
          accessToken,
        )}`,
        body,
        { timeout: 10000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0) {
      throw new Error(
        `转接人工接待失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    return {
      msgCode: data.msg_code ? String(data.msg_code) : null,
    };
  }

  async getCorpJsapiTicket(auth: WecomKfAuth, forceRefresh = false): Promise<string> {
    const key = this.cacheKey(auth);
    const cached = this.corpTicketCache.get(key);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
      return cached.token;
    }

    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.get(
        `https://qyapi.weixin.qq.com/cgi-bin/get_jsapi_ticket?access_token=${encodeURIComponent(
          accessToken,
        )}`,
        { timeout: 10000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0 || !data.ticket) {
      throw new Error(
        `获取企业 JS-SDK 票据失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    const expiresIn = Math.max(60, Number(data.expires_in || 7200) - 300);
    const ticket = String(data.ticket);
    this.corpTicketCache.set(key, {
      token: ticket,
      expiresAt: Date.now() + expiresIn * 1000,
    });
    return ticket;
  }

  async getAgentJsapiTicket(auth: WecomKfAuth, forceRefresh = false): Promise<string> {
    const key = this.cacheKey(auth);
    const cached = this.agentTicketCache.get(key);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
      return cached.token;
    }

    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.get(
        `https://qyapi.weixin.qq.com/cgi-bin/ticket/get?access_token=${encodeURIComponent(
          accessToken,
        )}&type=agent_config`,
        { timeout: 10000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0 || !data.ticket) {
      throw new Error(
        `获取应用 JS-SDK 票据失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    const expiresIn = Math.max(60, Number(data.expires_in || 7200) - 300);
    const ticket = String(data.ticket);
    this.agentTicketCache.set(key, {
      token: ticket,
      expiresAt: Date.now() + expiresIn * 1000,
    });
    return ticket;
  }

  signJsapiTicket(ticket: string, rawUrl: string): WecomJsapiSignature {
    const url = rawUrl.split('#')[0];
    const timestamp = Math.floor(Date.now() / 1000);
    const nonceStr = randomBytes(8).toString('hex');
    const plain = `jsapi_ticket=${ticket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${url}`;
    const signature = createHash('sha1').update(plain).digest('hex');
    return { timestamp, nonceStr, signature };
  }

  async getOAuthUserInfo(
    auth: WecomKfAuth,
    code: string,
  ): Promise<{ userId: string | null; openId: string | null }> {
    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.get(
        `https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo?access_token=${encodeURIComponent(
          accessToken,
        )}&code=${encodeURIComponent(code)}`,
        { timeout: 10000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0) {
      throw new Error(
        `企业微信身份校验失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '请重新进入页面'
        }`,
      );
    }

    const userId = data.userid || data.UserId || null;
    const openId = data.openid || data.OpenId || null;
    return {
      userId: userId ? String(userId) : null,
      openId: openId ? String(openId) : null,
    };
  }

  async getExternalContact(
    auth: WecomKfAuth,
    externalUserId: string,
  ): Promise<WecomExternalContactProfile | null> {
    const trimmed = externalUserId.trim();
    if (!trimmed) return null;

    try {
      const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
        const response = await axios.get(
          `https://qyapi.weixin.qq.com/cgi-bin/externalcontact/get?access_token=${encodeURIComponent(
            accessToken,
          )}&external_userid=${encodeURIComponent(trimmed)}`,
          { timeout: 10000 },
        );
        return response.data;
      });

      if (!data || Number(data.errcode) !== 0 || !data.external_contact) {
        this.logger.warn(
          `[WecomKfClient] externalcontact/get failed (${data?.errcode}): ${data?.errmsg}`,
        );
        return null;
      }

      const contact = data.external_contact;
      return {
        externalUserId: String(contact.external_userid || trimmed),
        name: contact.name ? String(contact.name) : null,
        avatar: contact.avatar ? String(contact.avatar) : null,
        gender: typeof contact.gender === 'number' ? contact.gender : null,
        unionid: contact.unionid ? String(contact.unionid) : null,
      };
    } catch (error: any) {
      this.logger.warn(
        `[WecomKfClient] externalcontact/get exception: ${error?.message || error}`,
      );
      return null;
    }
  }

  /**
   * 响应微信客服事件（如 enter_session 的 welcome_code，仅 20 秒内有效且只可用一次）。
   * 官方文档：支持 text 和 msgmenu。
   */
  async sendMsgOnEvent(
    auth: WecomKfAuth,
    params: {
      code: string;
      msgtype: 'text' | 'msgmenu';
      text?: { content: string };
      msgmenu?: WecomKfMsgMenuPayload;
      msgid?: string;
    },
  ): Promise<{ msgid: string | null }> {
    const body: Record<string, unknown> = {
      code: params.code,
      msgtype: params.msgtype,
    };
    if (params.msgid) body.msgid = params.msgid;
    if (params.msgtype === 'text' && params.text) body.text = params.text;
    if (params.msgtype === 'msgmenu' && params.msgmenu) body.msgmenu = params.msgmenu;

    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.post(
        `https://qyapi.weixin.qq.com/cgi-bin/kf/send_msg_on_event?access_token=${encodeURIComponent(
          accessToken,
        )}`,
        body,
        { timeout: 10000 },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0) {
      throw new Error(
        `发送微信客服事件消息失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    return {
      msgid: data.msgid ? String(data.msgid) : null,
    };
  }

  /**
   * 微信客服主动发送消息（仅在 service_state 为 0 未处理 / 1 智能助手 且 48h 内 5 条额度内允许）。
   */
  async sendKfMessage(
    auth: WecomKfAuth,
    params: {
      toUser: string;
      openKfid: string;
      msgtype: 'text' | 'image';
      text?: { content: string };
      image?: { media_id: string };
      msgid?: string;
    },
  ): Promise<{ msgid: string | null; errcode: number; errmsg: string }> {
    const body: Record<string, unknown> = {
      touser: params.toUser,
      open_kfid: params.openKfid,
      msgtype: params.msgtype,
    };
    if (params.msgid) body.msgid = params.msgid;
    if (params.msgtype === 'text' && params.text) body.text = params.text;
    if (params.msgtype === 'image' && params.image) body.image = params.image;

    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.post(
        `https://qyapi.weixin.qq.com/cgi-bin/kf/send_msg?access_token=${encodeURIComponent(
          accessToken,
        )}`,
        body,
        { timeout: 10000 },
      );
      return response.data;
    });

    const errcode = Number(data?.errcode ?? -1);
    const errmsg = String(data?.errmsg || '');
    if (errcode !== 0) {
      const err: any = new Error(
        `发送微信客服消息失败（${errcode}）：${errmsg || '未知错误'}`,
      );
      err.errcode = errcode;
      throw err;
    }

    return {
      msgid: data.msgid ? String(data.msgid) : null,
      errcode: 0,
      errmsg: errmsg || 'ok',
    };
  }

  /**
   * 上传企业微信临时图片素材（media_id 3 天有效，本机按 corpId + 内容哈希缓存 60 小时）。
   */
  async uploadTempImage(
    auth: WecomKfAuth,
    params: {
      buffer: Buffer;
      filename?: string;
      contentType?: string;
      forceRefresh?: boolean;
    },
  ): Promise<string> {
    const hash = createHash('sha256').update(params.buffer).digest('hex').slice(0, 24);
    const key = `${this.cacheKey(auth)}:img:${hash}`;
    const cached = this.tempMediaCache.get(key);
    if (!params.forceRefresh && cached && Date.now() < cached.expiresAt) {
      return cached.mediaId;
    }

    const filename = (params.filename || 'wecom-friend-qr.png').replace(/[^a-zA-Z0-9._-]/g, '_');
    const contentType = params.contentType || 'image/png';
    const boundary = `----SevenKitchenWecom${randomBytes(8).toString('hex')}`;
    const header = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="media"; filename="${filename}"; filelength=${params.buffer.length}\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`,
      'utf8',
    );
    const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const payload = Buffer.concat([header, params.buffer, footer]);

    const data = await this.requestWithTokenRetry<any>(auth, async (accessToken) => {
      const response = await axios.post(
        `https://qyapi.weixin.qq.com/cgi-bin/media/upload?access_token=${encodeURIComponent(
          accessToken,
        )}&type=image`,
        payload,
        {
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': payload.length,
          },
          timeout: 15000,
          maxBodyLength: 3 * 1024 * 1024,
        },
      );
      return response.data;
    });

    if (!data || Number(data.errcode) !== 0 || !data.media_id) {
      throw new Error(
        `上传企微临时图片失败（${data?.errcode ?? 'unknown'}）：${
          data?.errmsg || '未知错误'
        }`,
      );
    }

    const mediaId = String(data.media_id);
    this.tempMediaCache.set(key, {
      mediaId,
      expiresAt: Date.now() + TEMP_MEDIA_TTL_MS,
    });
    return mediaId;
  }
}
