import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createDecipheriv, createHash } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma.service';
import { PlatformConfigService } from '../platform-config/platform-config.service';
import {
  WecomKfClient,
  type WecomKfAuth,
  type WecomKfCustomerProfile,
  type WecomKfServicer,
  type WecomKfSyncMessageItem,
} from './wecom-kf.client';

interface CallbackQuery {
  signature?: string;
  msg_signature?: string;
  timestamp?: string;
  nonce?: string;
  echostr?: string;
}

interface ParsedCustomerServicePayload {
  eventType?: string;
  messageType?: string;
  providerMessageId?: string;
  openKfid?: string;
  externalUserId?: string;
  callbackToken?: string;
  content?: string;
  sourceType?: string;
  sourceTitle?: string;
  sourcePath?: string;
  orderId?: string;
  productId?: string;
  rawPayload: Record<string, unknown>;
}

interface RawCustomerServiceConfig {
  token: string | null;
  encodingAesKey: string | null;
  corpId: string | null;
  openKfid: string | null;
  customerServiceSecret: string | null;
  autoAssignEnabled: boolean;
  defaultServicerUserId: string | null;
  syncCursor: string | null;
}

interface CustomerServiceContextInput {
  sourceType?: string;
  sourceTitle?: string;
  sourcePath?: string;
  orderId?: string;
  productId?: string;
  metadata?: Record<string, unknown>;
}

export interface SyncWechatKfResult {
  ok: boolean;
  syncedMessages: number;
  skippedDuplicates: number;
  syncedConversations: number;
  autoAssignedCount: number;
  nextCursor: string | null;
  lastSyncedAt: string | null;
  error?: string;
}

export interface CustomerSummaryView {
  id: string;
  nickname: string | null;
  phone: string | null;
  avatarUrl: string | null;
  dogs: Array<{
    id: string;
    name: string;
    breedName: string | null;
    currentWeightKg: number | null;
  }>;
}

const PROVIDER_WECOM_KF = 'WECHAT_CUSTOMER_SERVICE';
const MAX_SYNC_PAGES_PER_RUN = 20;

@Injectable()
export class CustomerServiceService {
  private readonly logger = new Logger(CustomerServiceService.name);
  private syncQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformConfigService: PlatformConfigService,
    private readonly wecomKfClient: WecomKfClient,
  ) {}

  async verifyWechatCallback(query: CallbackQuery) {
    const config = await this.getRawConfig();
    const token = this.normalize(config.token);
    const echostr = this.normalize(query.echostr);

    if (!echostr || !token) {
      return { ok: false, echo: '' };
    }

    const signature = this.normalize(query.msg_signature || query.signature);
    const timestamp = this.normalize(query.timestamp);
    const nonce = this.normalize(query.nonce);
    const expectedSignature = this.sha1Sorted([token, timestamp, nonce, echostr]);
    const plainSignature = this.sha1Sorted([token, timestamp, nonce]);

    if (signature !== expectedSignature && signature !== plainSignature) {
      return { ok: false, echo: '' };
    }

    if (config.encodingAesKey) {
      try {
        return {
          ok: true,
          echo: this.decryptWechatCiphertext(
            echostr,
            config.encodingAesKey,
            config.corpId,
          ),
        };
      } catch (error) {
        this.logger.error(
          `Failed to decrypt callback echo: ${(error as Error)?.message || error}`,
        );
        return { ok: false, echo: '' };
      }
    }

    return {
      ok: true,
      echo: echostr,
    };
  }

  async ingestWechatCallback(
    query: CallbackQuery,
    body: unknown,
    options?: { awaitSync?: boolean },
  ) {
    const resolved = await this.resolveCallbackPayload(query, body);
    if (!resolved.ok) {
      return resolved;
    }

    const payload = this.parsePayload(resolved.payload);

    // 微信客服标准回调事件：先立即响应 200（满足企业微信 5 秒超时要求），异步串行拉取真实消息
    if (payload.eventType === 'kf_msg_or_event') {
      const syncPromise = this.syncWechatKfMessages({
        openKfid: payload.openKfid,
        token: payload.callbackToken,
      });
      if (options?.awaitSync) {
        const syncResult = await syncPromise;
        return {
          ok: true,
          eventType: 'kf_msg_or_event',
          syncResult,
        };
      }
      void syncPromise.catch((error: any) => {
        this.logger.error(
          `[CustomerService] Async callback sync failed: ${error?.message || error}`,
        );
      });
      return {
        ok: true,
        eventType: 'kf_msg_or_event',
        queued: true,
      };
    }

    // 企微系统级授权/管理事件（如 kf_account_auth_change / FromUserName=sys）不应生成顾客会话
    if (
      payload.eventType === 'kf_account_auth_change' ||
      payload.externalUserId === 'sys'
    ) {
      this.logger.log(
        `[CustomerService] Ignored system callback event: ${payload.eventType || 'sys'}`,
      );
      return {
        ok: true,
        ignored: true,
        eventType: payload.eventType || 'sys',
      };
    }

    const now = new Date();
    const externalConversationId = this.buildExternalConversationId(payload);
    const source = this.resolveSource(payload);
    const customerId = await this.resolveCustomerId(payload, source.orderId);
    const existing = await this.prisma.customerServiceConversation.findUnique({
      where: {
        provider_externalConversationId: {
          provider: PROVIDER_WECOM_KF,
          externalConversationId,
        },
      },
    });

    const existingMeta = this.asPlainObject(existing?.metadata);
    const metadata: Prisma.InputJsonObject = {
      ...existingMeta,
      callbackQuery: this.toJsonObject(query),
      rawOpenKfid: payload.openKfid || null,
      rawExternalUserId: payload.externalUserId || null,
      encrypted: resolved.encrypted,
      receiveId: resolved.receiveId || null,
    };

    const conversation = existing
      ? await this.prisma.customerServiceConversation.update({
          where: { id: existing.id },
          data: {
            openKfid: payload.openKfid || existing.openKfid,
            externalUserId: payload.externalUserId || existing.externalUserId,
            sourceType: source.sourceType || existing.sourceType,
            sourceTitle: source.sourceTitle || existing.sourceTitle,
            sourcePath: source.sourcePath || existing.sourcePath,
            orderId: source.orderId || existing.orderId,
            productId: source.productId || existing.productId,
            customerId: customerId || existing.customerId,
            lastMessageAt: now,
            metadata,
          },
        })
      : await this.prisma.customerServiceConversation.create({
          data: {
            provider: PROVIDER_WECOM_KF,
            externalConversationId,
            openKfid: payload.openKfid || null,
            externalUserId: payload.externalUserId || null,
            sourceType: source.sourceType || 'GENERAL',
            sourceTitle: source.sourceTitle || null,
            sourcePath: source.sourcePath || null,
            orderId: source.orderId || null,
            productId: source.productId || null,
            customerId: customerId || null,
            lastMessageAt: now,
            metadata,
          },
        });

    const message = await this.createMessageIdempotent({
      conversationId: conversation.id,
      provider: PROVIDER_WECOM_KF,
      providerMessageId: payload.providerMessageId || null,
      direction: 'INBOUND',
      eventType: payload.eventType || null,
      messageType: payload.messageType || null,
      content: payload.content || null,
      rawPayload: this.toJsonObject(payload.rawPayload),
      createdAt: now,
    });

    return { ok: true, conversation, message };
  }

  /**
   * 串行执行微信客服消息同步，避免并发回调争抢 syncCursor。
   */
  async syncWechatKfMessages(options?: {
    openKfid?: string | null;
    token?: string | null;
    resetCursor?: boolean;
  }): Promise<SyncWechatKfResult> {
    const task = this.syncQueue.then(() => this.runSyncWechatKfMessages(options));
    // 队列本身不能因为某次失败而永久 rejected
    this.syncQueue = task.catch(() => undefined);
    return task;
  }

  private async runSyncWechatKfMessages(options?: {
    openKfid?: string | null;
    token?: string | null;
    resetCursor?: boolean;
  }): Promise<SyncWechatKfResult> {
    const config = await this.getRawConfig();
    const corpId = this.normalize(config.corpId);
    const secret = this.normalize(config.customerServiceSecret);
    const targetOpenKfid = this.normalize(options?.openKfid || config.openKfid);

    if (!corpId || !secret) {
      const error = '请先在「客服配置」中填写企业 ID（CorpID）和客服 Secret';
      await this.recordSyncError(error);
      return {
        ok: false,
        syncedMessages: 0,
        skippedDuplicates: 0,
        syncedConversations: 0,
        autoAssignedCount: 0,
        nextCursor: null,
        lastSyncedAt: null,
        error,
      };
    }

    const auth: WecomKfAuth = { corpId, secret };
    const cursorMap = this.parseCursorMap(config.syncCursor, config.openKfid);
    const cursorKey = targetOpenKfid || '__default__';
    let cursor = options?.resetCursor ? null : (cursorMap[cursorKey] ?? null);
    let callbackToken = this.normalize(options?.token) || null;

    let syncedMessages = 0;
    let skippedDuplicates = 0;
    const touchedConversations = new Set<string>();
    const pendingAutoAssign = new Map<string, { openKfid: string; externalUserId: string; conversationId: string }>();
    const customerProfileCache = new Map<string, WecomKfCustomerProfile>();

    try {
      let page = 0;
      let hasMore = true;

      while (hasMore && page < MAX_SYNC_PAGES_PER_RUN) {
        page += 1;
        const batch = await this.wecomKfClient.syncMessages(auth, {
          cursor,
          token: page === 1 ? callbackToken : null,
          openKfid: targetOpenKfid || null,
          limit: 200,
        });

        const msgList = batch.msgList || [];
        if (msgList.length > 0) {
          const unknownExtIds = Array.from(
            new Set(
              msgList
                .map((item) => this.extractExternalUserId(item))
                .filter(
                  (id): id is string =>
                    typeof id === 'string' &&
                    id.length > 0 &&
                    !customerProfileCache.has(id),
                ),
            ),
          );
          if (unknownExtIds.length > 0) {
            const profiles = await this.wecomKfClient.batchGetCustomers(auth, unknownExtIds);
            profiles.forEach((profile, extId) => {
              customerProfileCache.set(extId, profile);
            });
          }

          for (const item of msgList) {
            const processed = await this.ingestSyncedMessage(
              item,
              targetOpenKfid,
              customerProfileCache,
            );
            if (!processed) continue;

            touchedConversations.add(processed.conversationId);
            if (processed.created) {
              syncedMessages += 1;
            } else {
              skippedDuplicates += 1;
            }

            if (processed.shouldAutoAssign && processed.openKfid && processed.externalUserId) {
              const sessionKey = `${processed.openKfid}:${processed.externalUserId}`;
              pendingAutoAssign.set(sessionKey, {
                openKfid: processed.openKfid,
                externalUserId: processed.externalUserId,
                conversationId: processed.conversationId,
              });
            }
          }
        }

        if (batch.nextCursor) {
          cursor = batch.nextCursor;
        }
        hasMore = batch.hasMore && Boolean(batch.nextCursor);
        callbackToken = null;
      }

      let autoAssignedCount = 0;
      if (config.autoAssignEnabled && pendingAutoAssign.size > 0) {
        autoAssignedCount = await this.autoAssignSessionsToHuman(
          auth,
          config.defaultServicerUserId,
          Array.from(pendingAutoAssign.values()),
        );
      }

      if (cursor) {
        cursorMap[cursorKey] = cursor;
      }
      const serializedCursor = this.serializeCursorMap(cursorMap);
      const now = new Date();
      await this.prisma.customerServiceConfig.upsert({
        where: { id: 'singleton' },
        create: {
          syncCursor: serializedCursor,
          lastSyncedAt: now,
          lastSyncError: null,
        },
        update: {
          syncCursor: serializedCursor,
          lastSyncedAt: now,
          lastSyncError: null,
        },
      });

      return {
        ok: true,
        syncedMessages,
        skippedDuplicates,
        syncedConversations: touchedConversations.size,
        autoAssignedCount,
        nextCursor: cursor,
        lastSyncedAt: now.toISOString(),
      };
    } catch (error: any) {
      const message = String(error?.message || '同步微信客服消息失败').slice(0, 500);
      this.logger.error(`[CustomerService] Sync failed: ${message}`);
      await this.recordSyncError(message);
      return {
        ok: false,
        syncedMessages,
        skippedDuplicates,
        syncedConversations: touchedConversations.size,
        autoAssignedCount: 0,
        nextCursor: cursor,
        lastSyncedAt: null,
        error: message,
      };
    }
  }

  async listWecomServicers(openKfidOverride?: string | null): Promise<WecomKfServicer[]> {
    const config = await this.getRawConfig();
    const corpId = this.normalize(config.corpId);
    const secret = this.normalize(config.customerServiceSecret);
    const openKfid = this.normalize(openKfidOverride || config.openKfid);

    if (!corpId || !secret) {
      throw new Error('请先填写企业 ID（CorpID）和客服 Secret');
    }
    if (!openKfid) {
      throw new Error('请先填写客服账号 open_kfid');
    }

    return this.wecomKfClient.listServicers({ corpId, secret }, openKfid);
  }

  async bindConversationCustomer(conversationId: string, customerId: string) {
    const normalizedCustomerId = this.normalize(customerId);
    if (!normalizedCustomerId) {
      throw new Error('请选择要关联的小程序顾客');
    }

    const [conversation, customer] = await Promise.all([
      this.prisma.customerServiceConversation.findUnique({
        where: { id: conversationId },
      }),
      this.prisma.user.findUnique({
        where: { id: normalizedCustomerId },
        select: { id: true, role: true, status: true },
      }),
    ]);

    if (!conversation) {
      throw new Error('客服会话不存在');
    }
    if (!customer || customer.role !== 'CUSTOMER' || customer.status !== 'ACTIVE') {
      throw new Error('顾客不存在或账号已停用/已合并');
    }

    await this.prisma.customerServiceConversation.update({
      where: { id: conversationId },
      data: { customerId: normalizedCustomerId },
    });

    // 同一个微信访客（externalUserId）的历史会话也一并绑定
    if (conversation.externalUserId) {
      await this.prisma.customerServiceConversation.updateMany({
        where: {
          externalUserId: conversation.externalUserId,
          customerId: null,
        },
        data: { customerId: normalizedCustomerId },
      });
    }

    return this.getConversation(conversationId);
  }

  async updateConversationStatus(id: string, status: string, staffId?: string) {
    const normalized = status?.trim().toUpperCase();
    if (!['OPEN', 'IN_PROGRESS', 'CLOSED'].includes(normalized)) {
      throw new Error('客服会话状态不正确');
    }

    const data: Prisma.CustomerServiceConversationUpdateInput = {
      status: normalized,
    };
    if (normalized === 'IN_PROGRESS' && staffId) {
      data.assignedStaffId = staffId;
    }
    if (normalized === 'OPEN') {
      data.assignedStaffId = null;
    }

    await this.prisma.customerServiceConversation.update({
      where: { id },
      data,
    });

    return this.getConversation(id);
  }

  async recordCustomerContext(input: CustomerServiceContextInput, customerId: string) {
    const now = new Date();
    const sourceType = this.normalizeSourceType(input.sourceType);
    const orderId = this.normalize(input.orderId);
    const productId = this.normalize(input.productId);
    const [orderSnapshot, productSnapshot] = await Promise.all([
      orderId ? this.buildOrderSnapshot(orderId, customerId) : Promise.resolve(null),
      productId ? this.buildProductSnapshot(productId) : Promise.resolve(null),
    ]);
    const sourceTitle =
      this.normalize(input.sourceTitle) ||
      productSnapshot?.name ||
      orderSnapshot?.title ||
      this.getDefaultSourceTitle(sourceType);
    const sourcePath =
      this.normalize(input.sourcePath) ||
      this.buildSourcePath(sourceType, orderId, productId);
    const metadata = this.toJsonObject({
      ...(input.metadata || {}),
      recordedBy: 'miniapp',
      adminPath: this.buildAdminPath(sourceType, orderId, productId),
      order: orderSnapshot,
      product: productSnapshot,
    });

    const conversation = await this.prisma.customerServiceConversation.create({
      data: {
        provider: PROVIDER_WECOM_KF,
        externalConversationId: `miniapp-context:${customerId}:${now.getTime()}`,
        customerId,
        sourceType,
        sourceTitle,
        sourcePath,
        orderId: orderId || null,
        productId: productId || null,
        status: 'OPEN',
        lastMessageAt: now,
        metadata,
      },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    await this.prisma.customerServiceMessage.create({
      data: {
        conversationId: conversation.id,
        provider: PROVIDER_WECOM_KF,
        direction: 'SYSTEM',
        eventType: 'MINIAPP_CONTEXT',
        messageType: 'CONTEXT',
        content: this.buildContextMessage(sourceType, sourceTitle),
        rawPayload: metadata,
      },
    });

    return this.getConversation(conversation.id);
  }

  async listConversations(query: {
    status?: string;
    orderId?: string;
    sourceType?: string;
    keyword?: string;
    onlyRealChat?: boolean;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, Number(query.page || 1));
    const pageSize = Math.max(1, Math.min(Number(query.pageSize || 20), 100));
    const andConditions: Prisma.CustomerServiceConversationWhereInput[] = [];

    if (query.status) andConditions.push({ status: query.status });
    if (query.orderId) {
      andConditions.push({
        orderId: { contains: query.orderId.trim(), mode: 'insensitive' },
      });
    }
    if (query.sourceType) andConditions.push({ sourceType: query.sourceType });
    if (query.onlyRealChat) {
      andConditions.push({
        NOT: {
          OR: [
            { externalConversationId: { startsWith: 'miniapp-context:' } },
            { externalConversationId: { startsWith: 'sidebar-bind:' } },
            { externalUserId: 'sys' },
          ],
        },
      });
    }

    const keyword = this.normalize(query.keyword);
    if (keyword) {
      const matchedUsers = await this.prisma.user.findMany({
        where: {
          OR: [
            { nickname: { contains: keyword, mode: 'insensitive' } },
            { phone: { contains: keyword } },
            {
              dogs: {
                some: { name: { contains: keyword, mode: 'insensitive' } },
              },
            },
          ],
        },
        select: { id: true },
        take: 100,
      });
      const matchedUserIds = matchedUsers.map((u) => u.id);

      const orConditions: Prisma.CustomerServiceConversationWhereInput[] = [
        { sourceTitle: { contains: keyword, mode: 'insensitive' } },
        { orderId: { contains: keyword, mode: 'insensitive' } },
        { externalUserId: { contains: keyword, mode: 'insensitive' } },
        {
          messages: {
            some: {
              content: { contains: keyword, mode: 'insensitive' },
            },
          },
        },
      ];
      if (matchedUserIds.length > 0) {
        orConditions.push({ customerId: { in: matchedUserIds } });
      }
      andConditions.push({ OR: orConditions });
    }

    const where: Prisma.CustomerServiceConversationWhereInput =
      andConditions.length > 0 ? { AND: andConditions } : {};

    const [items, total] = await Promise.all([
      this.prisma.customerServiceConversation.findMany({
        where,
        orderBy: [
          { lastMessageAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
          _count: {
            select: { messages: true },
          },
        },
      }),
      this.prisma.customerServiceConversation.count({ where }),
    ]);

    const enrichedItems = await this.enrichConversations(items);
    return { items: enrichedItems, total, page, pageSize };
  }

  async getConversation(id: string) {
    const conversation = await this.prisma.customerServiceConversation.findUnique({
      where: { id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
        },
        _count: {
          select: { messages: true },
        },
      },
    });
    if (!conversation) return null;

    const [enriched] = await this.enrichConversations([conversation]);
    return enriched;
  }

  async exportConversationsCsv(query: {
    conversationId?: string;
    startDate?: string;
    endDate?: string;
    onlyRealChat?: boolean;
  }): Promise<string> {
    const andConditions: Prisma.CustomerServiceConversationWhereInput[] = [];
    if (query.conversationId) {
      andConditions.push({ id: query.conversationId });
    }
    if (query.onlyRealChat !== false) {
      andConditions.push({
        NOT: {
          OR: [
            { externalConversationId: { startsWith: 'miniapp-context:' } },
            { externalConversationId: { startsWith: 'sidebar-bind:' } },
            { externalUserId: 'sys' },
          ],
        },
      });
    }
    const createdFilter: Prisma.DateTimeFilter = {};
    if (query.startDate) {
      const start = new Date(query.startDate);
      if (!Number.isNaN(start.getTime())) createdFilter.gte = start;
    }
    if (query.endDate) {
      const end = new Date(query.endDate);
      if (!Number.isNaN(end.getTime())) createdFilter.lte = end;
    }

    const conversations = await this.prisma.customerServiceConversation.findMany({
      where: andConditions.length > 0 ? { AND: andConditions } : {},
      orderBy: [
        { lastMessageAt: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
      take: 500,
      include: {
        messages: {
          where:
            Object.keys(createdFilter).length > 0
              ? { createdAt: createdFilter }
              : undefined,
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const enriched = await this.enrichConversations(conversations);
    const header = [
      '会话ID',
      '微信访客昵称',
      '外部访客ID',
      '匹配顾客',
      '手机号',
      '狗狗档案',
      '关联订单',
      '消息时间',
      '发送方',
      '消息类型',
      '消息内容',
    ];

    const rows: string[][] = [header];
    for (const conv of enriched) {
      const wechatNickname = conv.wechatProfile?.nickname || '';
      const customerName = conv.customerSummary?.nickname || '';
      const customerPhone = conv.customerSummary?.phone || '';
      const dogsText = (conv.customerSummary?.dogs || [])
        .map((dog) =>
          dog.breedName ? `${dog.name}(${dog.breedName})` : dog.name,
        )
        .join('、');

      const messages = conv.messages || [];
      for (const msg of messages) {
        rows.push([
          conv.id,
          wechatNickname,
          conv.externalUserId || '',
          customerName,
          customerPhone,
          dogsText,
          conv.orderId || '',
          this.formatIsoToCst(msg.createdAt),
          this.formatDirectionLabel(msg.direction),
          msg.messageType || msg.eventType || '',
          msg.content || '',
        ]);
      }
    }

    const csvBody = rows
      .map((row) => row.map((cell) => this.escapeCsvCell(cell)).join(','))
      .join('\r\n');
    return `\uFEFF${csvBody}`;
  }

  private async ingestSyncedMessage(
    item: WecomKfSyncMessageItem,
    fallbackOpenKfid: string,
    customerProfileCache: Map<string, WecomKfCustomerProfile>,
  ): Promise<{
    conversationId: string;
    created: boolean;
    shouldAutoAssign: boolean;
    openKfid: string | null;
    externalUserId: string | null;
  } | null> {
    const openKfid = this.normalize(
      item.open_kfid || item.event?.open_kfid || fallbackOpenKfid,
    );
    const externalUserId = this.extractExternalUserId(item);
    if (!externalUserId) {
      return null;
    }

    const externalConversationId = `${openKfid || 'unknown-kf'}:${externalUserId}`;
    const sendTime =
      typeof item.send_time === 'number' && item.send_time > 0
        ? new Date(item.send_time * 1000)
        : new Date();
    const origin = Number(item.origin ?? 0);
    const direction =
      origin === 3 ? 'INBOUND' : origin === 5 ? 'OUTBOUND' : 'SYSTEM';
    const parsedMessage = this.parseSyncedMessageContent(item);

    const profile = customerProfileCache.get(externalUserId) || null;
    const unionid = profile?.unionid || null;

    const existing = await this.prisma.customerServiceConversation.findUnique({
      where: {
        provider_externalConversationId: {
          provider: PROVIDER_WECOM_KF,
          externalConversationId,
        },
      },
    });

    const cardSource = parsedMessage.cardPath
      ? this.parseSourceFromPath(parsedMessage.cardPath)
      : {};
    const orderId = cardSource.orderId || existing?.orderId || null;
    const productId = cardSource.productId || existing?.productId || null;
    const sourceType =
      cardSource.sourceType || existing?.sourceType || 'GENERAL';
    const sourceTitle =
      parsedMessage.cardTitle || existing?.sourceTitle || null;
    const sourcePath = parsedMessage.cardPath || existing?.sourcePath || null;

    let customerId = existing?.customerId || null;
    if (!customerId) {
      customerId = await this.resolveCustomerForWecomKf({
        unionid,
        externalUserId,
        orderId,
      });
    }

    const existingMeta = this.asPlainObject(existing?.metadata);
    const mergedMeta: Prisma.InputJsonObject = {
      ...existingMeta,
      rawOpenKfid: openKfid || existing?.openKfid || null,
      rawExternalUserId: externalUserId,
      lastOrigin: origin || null,
      ...(profile
        ? {
            wechatProfile: {
              nickname: profile.nickname,
              avatar: profile.avatar,
              gender: profile.gender,
            },
          }
        : {}),
      ...(item.servicer_userid
        ? { lastServicerUserId: String(item.servicer_userid) }
        : {}),
    };

    const nextStatus = this.resolveNextConversationStatus(
      existing?.status,
      origin,
      item,
    );
    const assignedStaffId =
      item.servicer_userid ||
      item.event?.new_servicer_userid ||
      existing?.assignedStaffId ||
      null;

    const shouldUpdateLastMessageAt =
      !existing?.lastMessageAt || sendTime >= existing.lastMessageAt;

    const conversation = existing
      ? await this.prisma.customerServiceConversation.update({
          where: { id: existing.id },
          data: {
            openKfid: openKfid || existing.openKfid,
            externalUserId,
            customerUnionid: unionid || existing.customerUnionid,
            customerId: customerId || existing.customerId,
            orderId,
            productId,
            sourceType,
            sourceTitle,
            sourcePath,
            status: nextStatus,
            assignedStaffId,
            ...(shouldUpdateLastMessageAt ? { lastMessageAt: sendTime } : {}),
            metadata: mergedMeta,
          },
        })
      : await this.prisma.customerServiceConversation.create({
          data: {
            provider: PROVIDER_WECOM_KF,
            externalConversationId,
            openKfid: openKfid || null,
            externalUserId,
            customerUnionid: unionid,
            customerId,
            orderId,
            productId,
            sourceType,
            sourceTitle,
            sourcePath,
            status: nextStatus,
            assignedStaffId,
            lastMessageAt: sendTime,
            metadata: mergedMeta,
          },
        });

    const createRes = await this.createMessageIdempotent({
      conversationId: conversation.id,
      provider: PROVIDER_WECOM_KF,
      providerMessageId: item.msgid ? String(item.msgid) : null,
      direction,
      eventType: item.event?.event_type || null,
      messageType: item.msgtype || null,
      content: parsedMessage.content,
      rawPayload: this.toJsonObject(item),
      createdAt: sendTime,
    });

    const isCustomerMessage = origin === 3;

    return {
      conversationId: conversation.id,
      created: createRes.created,
      // 仅对本次新同步进来的顾客消息尝试自动转接，避免 enter_session（未发消息时状态为4）触发无意义 95013 告警
      shouldAutoAssign: createRes.created && isCustomerMessage,
      openKfid: openKfid || null,
      externalUserId,
    };
  }

  private async autoAssignSessionsToHuman(
    auth: WecomKfAuth,
    configuredDefaultServicer: string | null,
    sessions: Array<{
      openKfid: string;
      externalUserId: string;
      conversationId: string;
    }>,
  ): Promise<number> {
    let assignedCount = 0;
    const servicerCache = new Map<string, string | null>();

    const resolveServicer = async (openKfid: string): Promise<string | null> => {
      if (configuredDefaultServicer) return configuredDefaultServicer;
      if (servicerCache.has(openKfid)) {
        return servicerCache.get(openKfid) ?? null;
      }
      try {
        const list = await this.wecomKfClient.listServicers(auth, openKfid);
        const active = list.find((item) => item.status === 0) || list[0];
        const chosen = active?.userid || null;
        servicerCache.set(openKfid, chosen);
        return chosen;
      } catch (error: any) {
        this.logger.warn(
          `[CustomerService] Failed to fetch servicer list for ${openKfid}: ${
            error?.message || error
          }`,
        );
        servicerCache.set(openKfid, null);
        return null;
      }
    };

    for (const session of sessions) {
      try {
        const targetServicer = await resolveServicer(session.openKfid);
        if (!targetServicer) continue;

        const currentState = await this.wecomKfClient.getServiceState(auth, {
          openKfid: session.openKfid,
          externalUserId: session.externalUserId,
        });

        if (currentState.serviceState === 3) {
          if (currentState.servicerUserId) {
            await this.prisma.customerServiceConversation.update({
              where: { id: session.conversationId },
              data: {
                status: 'IN_PROGRESS',
                assignedStaffId: currentState.servicerUserId,
              },
            });
          }
          continue;
        }

        // 4=已结束状态无法直接转接人工，跳过避免 95013 报错
        if (currentState.serviceState === 4) {
          continue;
        }

        // 0=未处理, 1=智能助手, 2=待接入池, 4=已结束 -> 转给企微人工接待（3）
        await this.wecomKfClient.transferServiceState(auth, {
          openKfid: session.openKfid,
          externalUserId: session.externalUserId,
          serviceState: 3,
          servicerUserId: targetServicer,
        });

        await this.prisma.customerServiceConversation.update({
          where: { id: session.conversationId },
          data: {
            status: 'IN_PROGRESS',
            assignedStaffId: targetServicer,
          },
        });
        assignedCount += 1;
      } catch (error: any) {
        this.logger.warn(
          `[CustomerService] Auto-assign failed for ${session.externalUserId}: ${
            error?.message || error
          }`,
        );
      }
    }

    return assignedCount;
  }

  private async resolveCustomerForWecomKf(params: {
    unionid: string | null;
    externalUserId: string;
    orderId: string | null;
  }): Promise<string | null> {
    if (params.unionid) {
      const userByUnionid = await this.prisma.user.findFirst({
        where: { wechatUnionid: params.unionid, status: 'ACTIVE' },
        select: { id: true },
      });
      if (userByUnionid?.id) return userByUnionid.id;

      const identityByUnionid = await this.prisma.userWechatIdentity.findFirst({
        where: {
          unionid: params.unionid,
          user: { status: 'ACTIVE' },
        },
        select: { userId: true },
      });
      if (identityByUnionid?.userId) return identityByUnionid.userId;
    }

    if (params.orderId) {
      if (params.orderId.startsWith('CR')) {
        const customOrder = await this.prisma.customRecipeOrder.findUnique({
          where: { orderId: params.orderId },
          select: { customerId: true },
        });
        if (customOrder?.customerId) return customOrder.customerId;
      } else {
        const order = await this.prisma.order.findUnique({
          where: { id: params.orderId },
          select: { customerId: true },
        });
        if (order?.customerId) return order.customerId;
      }
    }

    const previousBound = await this.prisma.customerServiceConversation.findFirst({
      where: {
        externalUserId: params.externalUserId,
        customerId: { not: null },
      },
      select: { customerId: true },
    });
    if (previousBound?.customerId) return previousBound.customerId;

    return null;
  }

  private async createMessageIdempotent(data: {
    conversationId: string;
    provider: string;
    providerMessageId: string | null;
    direction: string;
    eventType: string | null;
    messageType: string | null;
    content: string | null;
    rawPayload: Prisma.InputJsonObject;
    createdAt: Date;
  }): Promise<{ created: boolean; message: any }> {
    if (data.providerMessageId) {
      const existing = await this.prisma.customerServiceMessage.findFirst({
        where: {
          provider: data.provider,
          providerMessageId: data.providerMessageId,
        },
      });
      if (existing) {
        return { created: false, message: existing };
      }
    }

    try {
      const created = await this.prisma.customerServiceMessage.create({
        data,
      });
      return { created: true, message: created };
    } catch (error: any) {
      if (error?.code === 'P2002' && data.providerMessageId) {
        const existing = await this.prisma.customerServiceMessage.findFirst({
          where: {
            provider: data.provider,
            providerMessageId: data.providerMessageId,
          },
        });
        return { created: false, message: existing };
      }
      throw error;
    }
  }

  private parseSyncedMessageContent(item: WecomKfSyncMessageItem): {
    content: string;
    cardTitle?: string;
    cardPath?: string;
  } {
    switch (item.msgtype) {
      case 'text':
        return { content: this.normalize(item.text?.content) || '[空文本]' };
      case 'image':
        return { content: '[图片消息]' };
      case 'voice':
        return { content: '[语音消息]' };
      case 'video':
        return { content: '[视频消息]' };
      case 'file':
        return { content: '[文件消息]' };
      case 'location': {
        const label = [item.location?.name, item.location?.address]
          .filter(Boolean)
          .join(' ');
        return { content: label ? `[位置] ${label}` : '[位置消息]' };
      }
      case 'link': {
        const title = this.normalize(item.link?.title);
        return { content: title ? `[链接] ${title}` : '[链接消息]' };
      }
      case 'business_card':
        return {
          content: item.business_card?.userid
            ? `[企微名片] ${item.business_card.userid}`
            : '[企微名片]',
        };
      case 'miniprogram': {
        const title = this.normalize(item.miniprogram?.title);
        const pagepath = this.normalize(item.miniprogram?.pagepath);
        return {
          content: title ? `[小程序卡片] ${title}` : '[小程序卡片]',
          cardTitle: title || undefined,
          cardPath: pagepath || undefined,
        };
      }
      case 'merged_msg': {
        const title = this.normalize(item.merged_msg?.title);
        return { content: title ? `[合并转发] ${title}` : '[合并转发聊天记录]' };
      }
      case 'channels_shop_product':
        return {
          content: item.channels_shop_product?.title
            ? `[视频号商品] ${item.channels_shop_product.title}`
            : '[视频号商品]',
        };
      case 'channels_shop_order':
        return {
          content: item.channels_shop_order?.order_id
            ? `[视频号订单] ${item.channels_shop_order.order_id}`
            : '[视频号订单]',
        };
      case 'event': {
        const eventType = item.event?.event_type || '';
        if (eventType === 'enter_session') {
          return { content: '客户进入微信客服会话' };
        }
        if (eventType === 'session_status_change') {
          const changeType = Number(item.event?.change_type ?? 0);
          if (changeType === 1) {
            return {
              content: `会话转入人工接待${
                item.event?.new_servicer_userid
                  ? `（${item.event.new_servicer_userid}）`
                  : ''
              }`,
            };
          }
          if (changeType === 2) {
            return {
              content: `接待人变更：${item.event?.old_servicer_userid || '-'} → ${
                item.event?.new_servicer_userid || '-'
              }`,
            };
          }
          if (changeType === 3) {
            return { content: '客服会话已结束' };
          }
          return { content: '会话状态已变更' };
        }
        if (eventType === 'user_recall_msg') {
          return { content: '[客户撤回了一条消息]' };
        }
        if (eventType === 'msg_send_fail') {
          return {
            content: `[消息发送失败，原因码：${item.event?.fail_type ?? '未知'}]`,
          };
        }
        return { content: `[系统事件] ${eventType || 'event'}` };
      }
      default:
        return { content: `[${item.msgtype || '消息'}]` };
    }
  }

  private resolveNextConversationStatus(
    currentStatus: string | undefined,
    origin: number,
    item: WecomKfSyncMessageItem,
  ): string {
    if (
      item.msgtype === 'event' &&
      item.event?.event_type === 'session_status_change'
    ) {
      const changeType = Number(item.event?.change_type ?? 0);
      if (changeType === 3) return 'CLOSED';
      if (changeType === 1 || changeType === 2) return 'IN_PROGRESS';
    }
    if (origin === 5) return 'IN_PROGRESS';
    if (origin === 3 && currentStatus === 'CLOSED') return 'OPEN';
    return currentStatus || 'OPEN';
  }

  private extractExternalUserId(item: WecomKfSyncMessageItem): string | null {
    const id = this.normalize(
      item.external_userid || item.event?.external_userid || '',
    );
    return id || null;
  }

  private async enrichConversations<T extends Record<string, any>>(items: T[]) {
    // 尝试用 customerUnionid 为尚未关联的会话自动回填 customerId
    const unmatchedUnionids = Array.from(
      new Set(
        items
          .filter((item) => !item.customerId && item.customerUnionid)
          .map((item) => String(item.customerUnionid)),
      ),
    );
    if (unmatchedUnionids.length > 0) {
      const [matchedUsers, matchedIdentities] = await Promise.all([
        this.prisma.user.findMany({
          where: { wechatUnionid: { in: unmatchedUnionids }, status: 'ACTIVE' },
          select: { id: true, wechatUnionid: true },
        }),
        this.prisma.userWechatIdentity.findMany({
          where: {
            unionid: { in: unmatchedUnionids },
            user: { status: 'ACTIVE' },
          },
          select: { userId: true, unionid: true },
        }),
      ]);
      const unionidToCustomer = new Map<string, string>();
      for (const ident of matchedIdentities) {
        if (ident.unionid) unionidToCustomer.set(String(ident.unionid), ident.userId);
      }
      for (const u of matchedUsers) {
        if (u.wechatUnionid) unionidToCustomer.set(String(u.wechatUnionid), u.id);
      }
      for (const item of items) {
        if (!item.customerId && item.customerUnionid) {
          const foundId = unionidToCustomer.get(String(item.customerUnionid));
          if (foundId) {
            (item as any).customerId = foundId;
            await this.prisma.customerServiceConversation.update({
              where: { id: item.id },
              data: { customerId: foundId },
            });
          }
        }
      }
    }

    const customerIds = Array.from(
      new Set(
        items
          .map((item) => item.customerId)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const customerMap = new Map<string, CustomerSummaryView>();
    if (customerIds.length > 0) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: customerIds } },
        select: {
          id: true,
          nickname: true,
          phone: true,
          avatarUrl: true,
          dogs: {
            select: {
              id: true,
              name: true,
              breedId: true,
              customBreedName: true,
              currentWeightKg: true,
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      const breedIds = Array.from(
        new Set(
          users
            .flatMap((u) => u.dogs.map((d) => d.breedId))
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const breeds = breedIds.length
        ? await this.prisma.dogBreed.findMany({
            where: { id: { in: breedIds } },
            select: { id: true, name: true },
          })
        : [];
      const breedMap = new Map(breeds.map((b) => [b.id, b.name]));

      for (const user of users) {
        customerMap.set(user.id, {
          id: user.id,
          nickname: user.nickname ?? null,
          phone: user.phone ?? null,
          avatarUrl: user.avatarUrl ?? null,
          dogs: user.dogs.map((dog) => ({
            id: dog.id,
            name: dog.name,
            breedName: dog.customBreedName || breedMap.get(dog.breedId) || null,
            currentWeightKg: dog.currentWeightKg ?? null,
          })),
        });
      }
    }

    return items.map((item) => {
      const meta = this.asPlainObject(item.metadata);
      const wechatProfileRaw = this.asPlainObject(meta.wechatProfile);
      const wechatProfile =
        wechatProfileRaw.nickname || wechatProfileRaw.avatar
          ? {
              nickname: wechatProfileRaw.nickname
                ? String(wechatProfileRaw.nickname)
                : null,
              avatar: wechatProfileRaw.avatar
                ? String(wechatProfileRaw.avatar)
                : null,
            }
          : null;
      const extConvId = String(item.externalConversationId || '');
      const isRealChat =
        !extConvId.startsWith('miniapp-context:') &&
        !extConvId.startsWith('sidebar-bind:') &&
        item.externalUserId !== 'sys';
      const messageCount =
        typeof item._count?.messages === 'number'
          ? item._count.messages
          : Array.isArray(item.messages)
            ? item.messages.length
            : 0;
      const { _count, ...rest } = item;
      return {
        ...rest,
        isRealChat,
        messageCount,
        wechatProfile,
        customerSummary: item.customerId
          ? customerMap.get(item.customerId) ?? null
          : null,
      };
    });
  }

  private async recordSyncError(errorMessage: string) {
    try {
      await this.prisma.customerServiceConfig.upsert({
        where: { id: 'singleton' },
        create: { lastSyncError: errorMessage.slice(0, 500) },
        update: { lastSyncError: errorMessage.slice(0, 500) },
      });
    } catch (error: any) {
      this.logger.warn(
        `[CustomerService] Failed to persist lastSyncError: ${
          error?.message || error
        }`,
      );
    }
  }

  private parseCursorMap(
    raw: string | null,
    defaultOpenKfid: string | null,
  ): Record<string, string> {
    const trimmed = this.normalize(raw);
    if (!trimmed) return {};
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object') {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'string' && v.trim()) {
              out[k] = v.trim();
            }
          }
          return out;
        }
      } catch {
        // ignore invalid json
      }
    }
    return { [this.normalize(defaultOpenKfid) || '__default__']: trimmed };
  }

  private serializeCursorMap(map: Record<string, string>): string | null {
    const entries = Object.entries(map).filter(([, v]) => Boolean(v && v.trim()));
    if (entries.length === 0) return null;
    if (entries.length === 1 && entries[0][0] === '__default__') {
      return entries[0][1];
    }
    return JSON.stringify(Object.fromEntries(entries));
  }

  private async getRawConfig(): Promise<RawCustomerServiceConfig> {
    const config = await this.prisma.customerServiceConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
    });
    return {
      token: config.token || null,
      encodingAesKey: config.encodingAesKey || null,
      corpId: config.corpId || null,
      openKfid: config.openKfid || null,
      customerServiceSecret: config.customerServiceSecret || null,
      autoAssignEnabled: config.autoAssignEnabled ?? true,
      defaultServicerUserId: config.defaultServicerUserId || null,
      syncCursor: config.syncCursor || null,
    };
  }

  private normalizeSourceType(sourceType?: string) {
    const normalized = this.normalize(sourceType).toUpperCase();
    if (['ORDER', 'PRODUCT', 'AFTERSALE', 'REFUND', 'GENERAL'].includes(normalized)) {
      return normalized;
    }
    return 'GENERAL';
  }

  private getDefaultSourceTitle(sourceType: string) {
    if (sourceType === 'PRODUCT') return '商品咨询';
    if (sourceType === 'ORDER') return '订单咨询';
    if (sourceType === 'AFTERSALE' || sourceType === 'REFUND') return '售后咨询';
    return '普通咨询';
  }

  private buildSourcePath(sourceType: string, orderId?: string, productId?: string) {
    if (sourceType === 'PRODUCT' && productId) {
      return `/pages/recipe-detail/index?recipeId=${productId}`;
    }
    if ((sourceType === 'ORDER' || sourceType === 'AFTERSALE' || sourceType === 'REFUND') && orderId) {
      return `/pages/order-detail/index?id=${orderId}`;
    }
    return '/pages/home/index';
  }

  private buildAdminPath(sourceType: string, orderId?: string, productId?: string) {
    if (sourceType === 'PRODUCT' && productId) return `/recipes/${productId}`;
    if ((sourceType === 'ORDER' || sourceType === 'AFTERSALE' || sourceType === 'REFUND') && orderId) {
      return `/orders/${orderId}`;
    }
    return null;
  }

  private buildContextMessage(sourceType: string, sourceTitle: string) {
    if (sourceType === 'PRODUCT') return `客户从商品页发起咨询：${sourceTitle}`;
    if (sourceType === 'ORDER') return `客户从订单页发起咨询：${sourceTitle}`;
    if (sourceType === 'AFTERSALE' || sourceType === 'REFUND') {
      return `客户从售后页发起咨询：${sourceTitle}`;
    }
    return `客户发起客服咨询：${sourceTitle}`;
  }

  private async buildProductSnapshot(productId: string) {
    const recipe = await this.prisma.recipe.findUnique({
      where: { id: productId },
      select: {
        id: true,
        recipeId: true,
        version: true,
        name: true,
        status: true,
        coverImageUrl: true,
      },
    });
    if (!recipe) return null;
    return recipe;
  }

  private async buildOrderSnapshot(orderId: string, customerId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId },
      select: {
        id: true,
        status: true,
        amountTotal: true,
        customerId: true,
        aftersaleType: true,
        aftersaleReason: true,
        items: {
          take: 1,
          select: {
            recipeSnapshot: true,
          },
        },
      },
    });
    if (!order) return null;
    const firstRecipeSnapshot = order.items?.[0]?.recipeSnapshot as
      | { name?: string }
      | null
      | undefined;
    const title = firstRecipeSnapshot?.name
      ? `订单 ${order.id.slice(0, 8)} ${firstRecipeSnapshot.name}`
      : `订单 ${order.id.slice(0, 8)}`;
    return {
      id: order.id,
      status: order.status,
      amountTotal: order.amountTotal?.toString(),
      customerId: order.customerId,
      aftersaleType: order.aftersaleType,
      aftersaleReason: order.aftersaleReason,
      title,
      firstRecipeName: firstRecipeSnapshot?.name || null,
    };
  }

  private async resolveCallbackPayload(
    query: CallbackQuery,
    body: unknown,
  ): Promise<{
    ok: boolean;
    payload: unknown;
    encrypted: boolean;
    receiveId?: string | null;
    reason?: string;
  }> {
    const config = await this.getRawConfig();
    const token = this.normalize(config.token);
    const encodingAesKey = this.normalize(config.encodingAesKey);
    const rawPayload = this.toRawPayload(body);
    const encryptedPayload = this.extractEncryptedPayload(rawPayload);

    // Fail-Closed：未配置回调安全参数时一律拒绝，防止外网任意伪造请求
    if (!token && !encodingAesKey) {
      return {
        ok: false,
        payload: rawPayload,
        encrypted: false,
        reason: 'Customer service callback security credentials are not configured',
      };
    }

    // 配置了加密密钥时，强制要求加密报文与有效 msg_signature
    if (encodingAesKey) {
      if (!token || !encryptedPayload) {
        return {
          ok: false,
          payload: rawPayload,
          encrypted: true,
          reason: 'Customer service encrypted callback payload is required',
        };
      }

      const signature = this.normalize(query.msg_signature || query.signature);
      const expectedSignature = this.sha1Sorted([
        token,
        this.normalize(query.timestamp),
        this.normalize(query.nonce),
        encryptedPayload,
      ]);
      if (!signature || signature !== expectedSignature) {
        return {
          ok: false,
          payload: rawPayload,
          encrypted: true,
          reason: 'Customer service callback signature mismatch',
        };
      }

      try {
        const decryptedText = this.decryptWechatCiphertext(
          encryptedPayload,
          encodingAesKey,
          config.corpId,
        );
        return {
          ok: true,
          payload: decryptedText,
          encrypted: true,
          receiveId: config.corpId,
        };
      } catch (error) {
        this.logger.warn(
          `[CustomerService] Failed to decrypt callback payload: ${
            (error as Error)?.message || error
          }`,
        );
        return {
          ok: false,
          payload: rawPayload,
          encrypted: true,
          reason: 'Customer service callback decryption failed',
        };
      }
    }

    // 仅配置了明文 token 时，强制要求非空有效 signature
    const signature = this.normalize(query.msg_signature || query.signature);
    const timestamp = this.normalize(query.timestamp);
    const nonce = this.normalize(query.nonce);
    const plainSignature = this.sha1Sorted([token, timestamp, nonce]);
    if (!signature || signature !== plainSignature) {
      return {
        ok: false,
        payload: rawPayload,
        encrypted: false,
        reason: 'Customer service plain callback signature mismatch',
      };
    }

    return { ok: true, payload: rawPayload, encrypted: false };
  }

  private parsePayload(body: unknown): ParsedCustomerServicePayload {
    const rawPayload = this.toRawPayload(body);
    const read = (...keys: string[]) => {
      for (const key of keys) {
        const value = rawPayload[key];
        if (value !== undefined && value !== null && String(value).trim()) {
          return String(value).trim();
        }
      }
      return undefined;
    };

    return {
      eventType: read('Event', 'event', 'event_type', 'EventType'),
      messageType: read('MsgType', 'msgtype', 'message_type', 'MessageType'),
      providerMessageId: read('MsgId', 'msgid', 'message_id', 'msg_id'),
      openKfid: read('OpenKfId', 'open_kfid', 'openKfid'),
      externalUserId: read(
        'ExternalUserId',
        'external_userid',
        'externalUserId',
        'FromUserName',
        'openid',
      ),
      callbackToken: read('Token', 'token'),
      content: read('Content', 'content', 'Text', 'text'),
      sourceType: read('sourceType', 'source_type', 'SourceType'),
      sourceTitle: read(
        'sourceTitle',
        'source_title',
        'Title',
        'SendMessageTitle',
        'send_message_title',
      ),
      sourcePath: read(
        'sourcePath',
        'source_path',
        'Path',
        'PagePath',
        'SendMessagePath',
        'send_message_path',
      ),
      orderId: read('orderId', 'order_id', 'OrderId'),
      productId: read('productId', 'product_id', 'ProductId'),
      rawPayload,
    };
  }

  private toRawPayload(body: unknown): Record<string, unknown> {
    if (!body) return {};
    if (typeof body === 'object' && !Buffer.isBuffer(body)) {
      return body as Record<string, unknown>;
    }

    const rawText = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
    const trimmed = rawText.trim();
    if (!trimmed) return {};

    if (trimmed.startsWith('{')) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return { rawText };
      }
    }

    return {
      rawText,
      ...this.parseSimpleXml(trimmed),
    };
  }

  private asPlainObject(value: unknown): Record<string, any> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, any>;
    }
    return {};
  }

  private toJsonObject(input: object): Prisma.InputJsonObject {
    return Object.fromEntries(
      Object.entries(input as Record<string, unknown>)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, this.toJsonValue(value)]),
    ) as Prisma.InputJsonObject;
  }

  private toJsonValue(value: unknown): Prisma.InputJsonValue | null {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) {
      return value.map((item) => this.toJsonValue(item)) as Prisma.InputJsonArray;
    }
    if (typeof value === 'object') {
      return this.toJsonObject(value as Record<string, unknown>);
    }
    return String(value);
  }

  private parseSimpleXml(xml: string): Record<string, string> {
    const data: Record<string, string> = {};
    const inner = xml.replace(/^\s*<xml>\s*/i, '').replace(/\s*<\/xml>\s*$/i, '');
    const pattern = /<([A-Za-z0-9_]+)>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(inner)) !== null) {
      data[match[1]] = (match[2] ?? match[3] ?? '').trim();
    }
    return data;
  }

  private extractEncryptedPayload(rawPayload: Record<string, unknown>) {
    return (
      this.normalize(rawPayload.Encrypt as string | undefined) ||
      this.normalize(rawPayload.encrypt as string | undefined)
    );
  }

  private decodeEncodingAesKey(encodingAesKey: string) {
    const normalized = this.normalize(encodingAesKey);
    if (normalized.length !== 43) {
      throw new Error('Invalid customer service EncodingAESKey length');
    }

    const aesKey = Buffer.from(`${normalized}=`, 'base64');
    if (aesKey.length !== 32) {
      throw new Error('Invalid customer service EncodingAESKey');
    }
    return aesKey;
  }

  private decryptWechatCiphertext(
    encryptedText: string,
    encodingAesKey: string,
    receiveId?: string | null,
  ) {
    const aesKey = this.decodeEncodingAesKey(encodingAesKey);
    const decipher = createDecipheriv(
      'aes-256-cbc',
      aesKey,
      aesKey.subarray(0, 16),
    );
    decipher.setAutoPadding(false);

    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedText, 'base64')),
      decipher.final(),
    ]);
    const plain = this.stripPkcs7Padding(decrypted);
    if (plain.length < 20) {
      throw new Error('Invalid customer service encrypted callback payload');
    }

    const messageLength = plain.readUInt32BE(16);
    const messageStart = 20;
    const messageEnd = messageStart + messageLength;
    if (messageEnd > plain.length) {
      throw new Error('Invalid customer service encrypted callback message length');
    }
    const message = plain.subarray(messageStart, messageEnd).toString('utf8');
    const actualReceiveId = plain.subarray(messageEnd).toString('utf8');

    if (receiveId && receiveId !== actualReceiveId) {
      throw new Error('Customer service callback receiveId mismatch');
    }

    return message;
  }

  private stripPkcs7Padding(input: Buffer) {
    if (input.length === 0) return input;
    const pad = input[input.length - 1];
    if (pad < 1 || pad > 32 || pad > input.length) {
      return input;
    }
    return input.subarray(0, input.length - pad);
  }

  private buildExternalConversationId(payload: ParsedCustomerServicePayload) {
    if (payload.openKfid || payload.externalUserId) {
      return `${payload.openKfid || 'unknown-kf'}:${payload.externalUserId || 'unknown-user'}`;
    }
    if (payload.providerMessageId) {
      return `message:${payload.providerMessageId}`;
    }
    return `callback:${createHash('sha1')
      .update(JSON.stringify(payload.rawPayload))
      .digest('hex')}`;
  }

  private resolveSource(payload: ParsedCustomerServicePayload) {
    const sourcePath = payload.sourcePath;
    const fromPath = this.parseSourceFromPath(sourcePath);
    return {
      sourceType: payload.sourceType || fromPath.sourceType || 'GENERAL',
      sourceTitle: payload.sourceTitle || null,
      sourcePath: sourcePath || null,
      orderId: payload.orderId || fromPath.orderId || null,
      productId: payload.productId || fromPath.productId || null,
    };
  }

  private async resolveCustomerId(
    payload: ParsedCustomerServicePayload,
    orderId?: string | null,
  ) {
    if (orderId) {
      if (orderId.startsWith('CR')) {
        const customOrder = await this.prisma.customRecipeOrder.findUnique({
          where: { orderId },
          select: { customerId: true },
        });
        if (customOrder?.customerId) return customOrder.customerId;
      } else {
        const order = await this.prisma.order.findUnique({
          where: { id: orderId },
          select: { customerId: true },
        });
        if (order?.customerId) return order.customerId;
      }
    }

    if (payload.externalUserId) {
      const identity = await this.prisma.userWechatIdentity.findFirst({
        where: { openid: payload.externalUserId },
        select: { userId: true },
      });
      if (identity?.userId) return identity.userId;

      const user = await this.prisma.user.findFirst({
        where: {
          OR: [
            { wechatOpenid: payload.externalUserId },
            { wechatUnionid: payload.externalUserId },
          ],
        },
        select: { id: true },
      });
      if (user?.id) return user.id;
    }

    return null;
  }

  private parseSourceFromPath(path?: string) {
    if (!path) return {};
    const cleaned = path.replace(/\.html(\?|$)/i, '$1');
    const queryIndex = cleaned.indexOf('?');
    const pathname = queryIndex >= 0 ? cleaned.slice(0, queryIndex) : cleaned;
    const search = queryIndex >= 0 ? cleaned.slice(queryIndex + 1) : '';
    const params = new URLSearchParams(search);
    const explicitType = this.normalize(params.get('type')).toUpperCase();
    const orderId = params.get('orderId') || params.get('id') || undefined;
    const productId = params.get('productId') || params.get('recipeId') || undefined;
    const sourceType = ['ORDER', 'PRODUCT', 'AFTERSALE', 'REFUND', 'GENERAL'].includes(
      explicitType,
    )
      ? explicitType
      : pathname.includes('aftersale')
        ? 'AFTERSALE'
        : pathname.includes('order-detail') || pathname.includes('custom-order')
          ? 'ORDER'
          : pathname.includes('recipe-detail') || pathname.includes('product')
            ? 'PRODUCT'
            : undefined;
    return { sourceType, orderId, productId };
  }

  private formatDirectionLabel(direction: string): string {
    if (direction === 'INBOUND') return '顾客';
    if (direction === 'OUTBOUND') return '客服';
    return '系统';
  }

  private formatIsoToCst(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      hour12: false,
    });
  }

  private escapeCsvCell(value: string): string {
    const raw = String(value ?? '');
    const safe = /^\s*[=+\-@|\t\r]/.test(raw) ? `'${raw}` : raw;
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  }

  private normalize(value?: string | null) {
    const normalized = value?.trim();
    return normalized || '';
  }

  private sha1Sorted(values: string[]) {
    return createHash('sha1')
      .update(values.filter(Boolean).sort().join(''))
      .digest('hex');
  }
}
