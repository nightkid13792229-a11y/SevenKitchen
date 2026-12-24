/**
 * 咨询助手核心服务（2026-12-24）：
 *   1. 企业微信「Setar咨询助手」加密回调验签、5 秒内幂等落库、异步即时回执
 *   2. 企业微信文本推送（经服务器白名单出口直连）
 *   3. 本机在线心跳、15 分钟自动释放互斥锁、隔夜/过期消息自动作废提醒
 */

import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TimezoneUtil } from '../../utils/timezone.util';
import {
  decryptWecomCiphertext,
  extractXmlTag,
  verifyWecomSignature,
} from '../../utils/wecom-crypto.util';

export interface WecomInquiryEnvConfig {
  corpId: string;
  agentId: number;
  secret: string;
  token: string;
  encodingAesKey: string;
  allowedUserIds: string[];
}

export const INQUIRY_WORKER_ONLINE_WINDOW_MS = 90 * 1000;
export const INQUIRY_WORKER_LOCK_LEASE_MS = 15 * 60 * 1000;
export const INQUIRY_DEFAULT_TTL_MINUTES = 60;

@Injectable()
export class InquiryAssistantService {
  private readonly logger = new Logger(InquiryAssistantService.name);
  private cachedAccessToken: { token: string; expiresAt: number } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  readWecomConfig(): WecomInquiryEnvConfig {
    const allowedRaw = String(process.env.WECOM_INQUIRY_ALLOWED_USERIDS || '');
    return {
      corpId: String(process.env.WECOM_INQUIRY_CORPID || '').trim(),
      agentId: Number(process.env.WECOM_INQUIRY_AGENTID || 0) || 0,
      secret: String(process.env.WECOM_INQUIRY_SECRET || '').trim(),
      token: String(process.env.WECOM_INQUIRY_TOKEN || '').trim(),
      encodingAesKey: String(
        process.env.WECOM_INQUIRY_ENCODING_AES_KEY || '',
      ).trim(),
      allowedUserIds: allowedRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== '@all' && s !== '*'),
    };
  }

  // ==================== 1. 企业微信加密回调验签与 5 秒内落库 ====================

  verifyWecomCallback(query: {
    msg_signature?: string;
    timestamp?: string;
    nonce?: string;
    echostr?: string;
  }): { ok: boolean; echo: string } {
    const cfg = this.readWecomConfig();
    const signature = String(query.msg_signature || '').trim();
    const timestamp = String(query.timestamp || '').trim();
    const nonce = String(query.nonce || '').trim();
    const echostr = String(query.echostr || '').trim();
    if (!cfg.token || !cfg.encodingAesKey || !echostr) {
      return { ok: false, echo: '' };
    }
    if (!verifyWecomSignature(cfg.token, timestamp, nonce, echostr, signature)) {
      return { ok: false, echo: '' };
    }
    try {
      const echo = decryptWecomCiphertext(
        echostr,
        cfg.encodingAesKey,
        cfg.corpId || null,
      );
      return { ok: true, echo };
    } catch (error) {
      this.logger.warn(
        `[InquiryAssistant] WeCom callback verify decrypt failed: ${(error as Error).message}`,
      );
      return { ok: false, echo: '' };
    }
  }

  async handleWecomCallback(
    query: {
      msg_signature?: string;
      timestamp?: string;
      nonce?: string;
    },
    rawBody: string | Record<string, unknown>,
  ): Promise<{ ok: boolean; ignored?: boolean; duplicate?: boolean; id?: string }> {
    const cfg = this.readWecomConfig();
    const signature = String(query.msg_signature || '').trim();
    const timestamp = String(query.timestamp || '').trim();
    const nonce = String(query.nonce || '').trim();
    const bodyStr =
      typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody ?? '');
    const encrypted = extractXmlTag(bodyStr, 'Encrypt');
    if (!cfg.token || !cfg.encodingAesKey || !encrypted) {
      return { ok: false };
    }
    if (
      !verifyWecomSignature(cfg.token, timestamp, nonce, encrypted, signature)
    ) {
      this.logger.warn('[InquiryAssistant] WeCom callback signature mismatch');
      return { ok: false };
    }

    let decryptedXml = '';
    try {
      decryptedXml = decryptWecomCiphertext(
        encrypted,
        cfg.encodingAesKey,
        cfg.corpId || null,
      );
    } catch (error) {
      this.logger.warn(
        `[InquiryAssistant] WeCom callback decrypt failed: ${(error as Error).message}`,
      );
      return { ok: false };
    }

    const fromUserId = (
      extractXmlTag(decryptedXml, 'FromUserName') || ''
    ).trim();
    const msgType = (extractXmlTag(decryptedXml, 'MsgType') || 'text').trim();
    const msgId =
      (extractXmlTag(decryptedXml, 'MsgId') || '').trim() ||
      `evt:${fromUserId}:${timestamp}:${nonce}`;
    const content = (extractXmlTag(decryptedXml, 'Content') || '').trim();

    if (
      cfg.allowedUserIds.length > 0 &&
      !cfg.allowedUserIds.includes(fromUserId)
    ) {
      this.logger.warn(
        `[InquiryAssistant] Ignored message from unauthorized WeCom user: ${fromUserId}`,
      );
      return { ok: true, ignored: true };
    }

    if (msgType !== 'text' || !content) {
      return { ok: true, ignored: true };
    }

    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + INQUIRY_DEFAULT_TTL_MINUTES * 60 * 1000,
    );
    const dailyDateKey = TimezoneUtil.shanghaiDateKey(now);

    try {
      const created = await this.prisma.inquiryAssistantInboxMessage.create({
        data: {
          wecomMsgId: msgId,
          fromUserId,
          msgType,
          content,
          rawXml: decryptedXml,
          dailyDateKey,
          status: 'PENDING',
          receivedAt: now,
          expiresAt,
        },
      });
      this.logger.log(
        `[InquiryAssistant] Received WeCom message from ${fromUserId} (msgId=${msgId})`,
      );
      void this.sendImmediateReceiptSafely(fromUserId, now);
      return { ok: true, id: created.id };
    } catch (error: any) {
      if (error?.code === 'P2002') {
        return { ok: true, duplicate: true };
      }
      throw error;
    }
  }

  private async sendImmediateReceiptSafely(
    toUser: string,
    now: Date,
  ): Promise<void> {
    try {
      const hb = await this.prisma.inquiryAssistantWorkerHeartbeat.findUnique({
        where: { id: 'singleton' },
      });
      const online =
        hb?.lastSeenAt &&
        now.getTime() - new Date(hb.lastSeenAt).getTime() <=
          INQUIRY_WORKER_ONLINE_WINDOW_MS;
      const text = online
        ? '已收到您的消息，正在为您处理，请稍候。'
        : '已收到您的消息，但本机电脑当前不在线或已休眠。电脑重新上线后不会自动补跑过期指令，请上线后再确认。';
      await this.sendWecomText(text, toUser);
    } catch (error) {
      this.logger.warn(
        `[InquiryAssistant] Failed sending immediate receipt: ${(error as Error).message}`,
      );
    }
  }

  // ==================== 2. 企业微信文本推送 ====================

  async sendWecomText(content: string, touser?: string): Promise<boolean> {
    const cfg = this.readWecomConfig();
    if (!cfg.corpId || !cfg.agentId || !cfg.secret) {
      this.logger.warn(
        '[InquiryAssistant] WeCom send skipped: missing env config',
      );
      return false;
    }
    const targetUser =
      (touser || '').trim() || cfg.allowedUserIds[0] || '@all';
    const token = await this.getWecomAccessToken(cfg);
    if (!token) return false;

    const resp = await fetch(
      `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          touser: targetUser,
          msgtype: 'text',
          agentid: cfg.agentId,
          text: { content },
          safe: 0,
        }),
      },
    );
    const data = (await resp.json()) as { errcode?: number; errmsg?: string };
    if (data?.errcode === 40014 || data?.errcode === 42001) {
      this.cachedAccessToken = null;
      const refreshed = await this.getWecomAccessToken(cfg);
      if (!refreshed) return false;
      const retry = await fetch(
        `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(refreshed)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            touser: targetUser,
            msgtype: 'text',
            agentid: cfg.agentId,
            text: { content },
            safe: 0,
          }),
        },
      );
      const retryData = (await retry.json()) as {
        errcode?: number;
        errmsg?: string;
      };
      return retryData?.errcode === 0;
    }
    if (data?.errcode !== 0) {
      this.logger.warn(
        `[InquiryAssistant] WeCom send failed: errcode=${data?.errcode} errmsg=${data?.errmsg}`,
      );
      return false;
    }
    return true;
  }

  private async getWecomAccessToken(
    cfg: WecomInquiryEnvConfig,
  ): Promise<string | null> {
    const now = Date.now();
    if (this.cachedAccessToken && this.cachedAccessToken.expiresAt > now) {
      return this.cachedAccessToken.token;
    }
    const resp = await fetch(
      `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(cfg.corpId)}&corpsecret=${encodeURIComponent(cfg.secret)}`,
    );
    const data = (await resp.json()) as {
      errcode?: number;
      access_token?: string;
      expires_in?: number;
    };
    if (data?.errcode !== 0 || !data?.access_token) {
      return null;
    }
    const ttlMs = Math.max(60, Number(data.expires_in ?? 7200) - 120) * 1000;
    this.cachedAccessToken = {
      token: data.access_token,
      expiresAt: now + ttlMs,
    };
    return data.access_token;
  }

  // ==================== 3. 本机监听心跳、互斥锁与消息认领 ====================

  async workerPoll(input: {
    workerId: string;
    hostName?: string | null;
    now?: Date;
  }) {
    const workerId = String(input.workerId || '').trim();
    if (!workerId) throw new BadRequestException('workerId 不能为空');
    const now = input.now ?? new Date();
    const todayKey = TimezoneUtil.shanghaiDateKey(now);

    const expiredResult =
      await this.prisma.inquiryAssistantInboxMessage.updateMany({
        where: {
          status: 'PENDING',
          OR: [{ expiresAt: { lt: now } }, { dailyDateKey: { lt: todayKey } }],
        },
        data: { status: 'EXPIRED', handledAt: now },
      });
    if (expiredResult.count > 0) {
      void this.sendWecomText(
        `咨询助手已上线：检测到 ${expiredResult.count} 条已过期或跨天的历史消息，已自动作废，不会补跑。如需处理请重新发送。`,
      ).catch(() => undefined);
    }

    const claimResult = await this.prisma.$transaction(async (tx) => {
      const hb = await tx.inquiryAssistantWorkerHeartbeat.upsert({
        where: { id: 'singleton' },
        create: {
          id: 'singleton',
          workerId,
          hostName: input.hostName ?? null,
          lastSeenAt: now,
        },
        update: {
          workerId,
          hostName: input.hostName ?? null,
          lastSeenAt: now,
        },
      });

      const lockActive =
        hb.activeLockUntil &&
        new Date(hb.activeLockUntil).getTime() > now.getTime();
      if (
        lockActive &&
        hb.activeLockHolder &&
        hb.activeLockHolder !== workerId
      ) {
        return { locked: true, message: null };
      }

      const nextMsg = await tx.inquiryAssistantInboxMessage.findFirst({
        where: {
          status: 'PENDING',
          dailyDateKey: todayKey,
          expiresAt: { gte: now },
        },
        orderBy: { receivedAt: 'asc' },
      });
      if (!nextMsg) {
        return { locked: false, message: null };
      }

      const claimed = await tx.inquiryAssistantInboxMessage.update({
        where: { id: nextMsg.id },
        data: { status: 'PROCESSING' },
      });
      await tx.inquiryAssistantWorkerHeartbeat.update({
        where: { id: 'singleton' },
        data: {
          activeLockHolder: workerId,
          activeLockMessageId: nextMsg.id,
          activeLockUntil: new Date(
            now.getTime() + INQUIRY_WORKER_LOCK_LEASE_MS,
          ),
          activeRunReason: nextMsg.content.slice(0, 80),
        },
      });
      return { locked: false, message: claimed };
    });

    return {
      online: true,
      dateKey: todayKey,
      expiredCount: expiredResult.count,
      locked: claimResult.locked,
      message: claimResult.message,
    };
  }

  async workerCompleteMessage(
    id: string,
    input: {
      workerId?: string;
      status: 'DONE' | 'FAILED' | 'IGNORED';
      conversationId?: string | null;
      replySummary?: string | null;
      errorMessage?: string | null;
      sendWecomReply?: boolean;
    },
  ) {
    const existing = await this.prisma.inquiryAssistantInboxMessage.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('咨询助手收件箱消息不存在');

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.inquiryAssistantInboxMessage.update({
        where: { id },
        data: {
          status: input.status,
          handledAt: now,
          conversationId: input.conversationId ?? null,
          replySummary: input.replySummary ?? null,
          errorMessage: input.errorMessage ?? null,
        },
      });
      const hb = await tx.inquiryAssistantWorkerHeartbeat.findUnique({
        where: { id: 'singleton' },
      });
      if (
        hb &&
        (hb.activeLockMessageId === id ||
          (input.workerId && hb.activeLockHolder === input.workerId))
      ) {
        await tx.inquiryAssistantWorkerHeartbeat.update({
          where: { id: 'singleton' },
          data: {
            activeLockHolder: null,
            activeLockMessageId: null,
            activeLockUntil: null,
            activeRunReason: null,
          },
        });
      }
      return msg;
    });

    let wecomSent = false;
    if (input.sendWecomReply && input.replySummary) {
      wecomSent = await this.sendWecomText(
        input.replySummary,
        existing.fromUserId,
      );
    }
    return { message: updated, wecomSent };
  }
}
