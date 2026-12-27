import { Injectable, Logger } from '@nestjs/common';
import {
  CustomRecipeStatus,
  OrderStatus,
  SupplementOrderStatus,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { JwtAuthService } from '../../interfaces/auth/jwt.service';
import { CustomerMessageService } from '../message/customer-message.service';
import { WecomKfClient, type WecomKfAuth } from './wecom-kf.client';

export interface WecomSidebarBootstrap {
  corpId: string | null;
  agentId: string | null;
  ready: boolean;
  missingFields: string[];
}

export interface WecomSidebarJsSdkConfig {
  corpId: string;
  agentId: string;
  corpSignature: {
    timestamp: number;
    nonceStr: string;
    signature: string;
  };
  agentSignature: {
    timestamp: number;
    nonceStr: string;
    signature: string;
  };
}

export interface SidebarOrderItemView {
  id: string;
  orderNo: string;
  category: 'FRESH_FOOD' | 'TASTING_PACK' | 'CUSTOM_RECIPE' | 'SUPPLEMENT';
  categoryLabel: string;
  status: string;
  statusLabel: string;
  statusTone: 'primary' | 'success' | 'warning' | 'danger' | 'info';
  amountTotal: number;
  dogName: string | null;
  summary: string;
  trackingNumber: string | null;
  carrierCode: string | null;
  scheduleDate: string | null;
  aftersaleType: string | null;
  createdAt: string;
}

export interface SidebarBrowsingEventView {
  id: string;
  source: 'FUNNEL' | 'DOG_PROFILE';
  label: string;
  detail: string | null;
  recipeId: string | null;
  recipeName: string | null;
  createdAt: string;
}

export interface SidebarKfWindowView {
  isWecomKf: boolean;
  lastInboundAt: string | null;
  expiresAt: string | null;
  remainingMinutes: number | null;
  expired: boolean;
  repliedCountSinceLastInbound: number;
  remainingReplies: number;
  inviteFriendText: string;
}

const DEFAULT_INVITE_FRIEND_TEXT =
  '您好呀～因为微信客服对话超过 48 小时会自动关闭，为了方便以后随时跟进宝贝的喂食情况、换粮过渡和物流进度，您可以加一下我的企业微信好友，有任何问题都能随时找到我～';

const PROVIDER_WECOM_KF = 'WECHAT_CUSTOMER_SERVICE';
const PAID_ORDER_STATUS_LIST: OrderStatus[] = [
  OrderStatus.PAID,
  OrderStatus.PURCHASING,
  OrderStatus.IN_PRODUCTION,
  OrderStatus.FREEZING,
  OrderStatus.SHIPPED,
  OrderStatus.COMPLETED,
  OrderStatus.AFTERSALE,
];
const PAID_ORDER_STATUSES = new Set<string>(PAID_ORDER_STATUS_LIST);
const PAID_CUSTOM_STATUS_LIST: CustomRecipeStatus[] = [
  CustomRecipeStatus.PAID,
  CustomRecipeStatus.IN_PROGRESS,
  CustomRecipeStatus.DELIVERED,
  CustomRecipeStatus.COMPLETED,
];
const PAID_CUSTOM_STATUSES = new Set<string>(PAID_CUSTOM_STATUS_LIST);
const PAID_SUPPLEMENT_STATUS_LIST: SupplementOrderStatus[] = [
  SupplementOrderStatus.PAID,
  SupplementOrderStatus.PACKING,
  SupplementOrderStatus.PACKED,
  SupplementOrderStatus.SHIPPED,
  SupplementOrderStatus.COMPLETED,
  SupplementOrderStatus.AFTERSALE,
];
const PAID_SUPPLEMENT_STATUSES = new Set<string>(PAID_SUPPLEMENT_STATUS_LIST);

@Injectable()
export class WecomSidebarService {
  private readonly logger = new Logger(WecomSidebarService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wecomKfClient: WecomKfClient,
    private readonly jwtAuthService: JwtAuthService,
    private readonly customerMessageService: CustomerMessageService,
  ) {}

  async getBootstrapConfig(): Promise<WecomSidebarBootstrap> {
    const config = await this.getWecomConfig();
    const missingFields: string[] = [];
    if (!config.corpId) missingFields.push('企业 ID（CorpID）');
    if (!config.agentId) missingFields.push('企微应用 AgentId');
    if (!config.secret) missingFields.push('客服 Secret');

    return {
      corpId: config.corpId,
      agentId: config.agentId,
      ready: missingFields.length === 0,
      missingFields,
    };
  }

  async exchangeOAuthCode(code: string) {
    const trimmedCode = code?.trim();
    if (!trimmedCode) {
      throw new Error('缺少企业微信授权码');
    }

    const config = await this.getWecomConfig();
    if (!config.corpId || !config.secret) {
      throw new Error('尚未配置企业微信 CorpID 或 Secret');
    }

    const auth: WecomKfAuth = { corpId: config.corpId, secret: config.secret };
    const info = await this.wecomKfClient.getOAuthUserInfo(auth, trimmedCode);

    if (!info.userId) {
      throw new Error('仅限本企业微信成员使用侧边栏工作台');
    }

    const token = this.jwtAuthService.generateScopedToken(
      `wecom:${info.userId}`,
      'WECOM_SIDEBAR',
      '12h',
    );
    return {
      token,
      wecomUserId: info.userId,
      role: 'WECOM_SIDEBAR',
    };
  }

  async getJsSdkConfig(rawUrl: string): Promise<WecomSidebarJsSdkConfig> {
    const url = rawUrl?.trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      throw new Error('缺少有效的当前页面地址');
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error('页面地址格式不正确');
    }
    const allowedHosts = new Set([
      'sevenkitchen.cloud',
      'www.sevenkitchen.cloud',
      'localhost',
      '127.0.0.1',
      ...(process.env.WECOM_TRUSTED_HOSTS || '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    ]);
    if (!allowedHosts.has(parsedUrl.hostname.toLowerCase())) {
      throw new Error('当前域名不在可信白名单内，拒绝生成企微签名');
    }

    const config = await this.getWecomConfig();
    if (!config.corpId || !config.secret || !config.agentId) {
      throw new Error('请先在后台「客服配置」中补齐企业 ID、AgentId 和应用 Secret');
    }

    const auth: WecomKfAuth = { corpId: config.corpId, secret: config.secret };
    const [corpTicket, agentTicket] = await Promise.all([
      this.wecomKfClient.getCorpJsapiTicket(auth),
      this.wecomKfClient.getAgentJsapiTicket(auth),
    ]);

    return {
      corpId: config.corpId,
      agentId: config.agentId,
      corpSignature: this.wecomKfClient.signJsapiTicket(corpTicket, url),
      agentSignature: this.wecomKfClient.signJsapiTicket(agentTicket, url),
    };
  }

  async getCustomerProfile(params: {
    externalUserId?: string;
    entry?: string;
    customerId?: string;
  }) {
    const externalUserId = this.normalize(params.externalUserId) || null;
    const entry = this.normalize(params.entry) || 'manual';
    const explicitCustomerId = this.normalize(params.customerId) || null;

    let resolvedCustomerId: string | null = explicitCustomerId;
    let matchedBy: 'MANUAL' | 'BOUND' | 'UNIONID' | null = explicitCustomerId
      ? 'MANUAL'
      : null;

    let wechatProfile: {
      externalUserId: string | null;
      nickname: string | null;
      avatar: string | null;
      unionid: string | null;
      entry: string;
    } = {
      externalUserId,
      nickname: null,
      avatar: null,
      unionid: null,
      entry,
    };

    let recentMessages: Array<{
      id: string;
      direction: string;
      messageType: string | null;
      content: string | null;
      createdAt: string;
    }> = [];
    let kfWindow: SidebarKfWindowView = {
      isWecomKf: entry === 'single_kf_tools',
      lastInboundAt: null,
      expiresAt: null,
      remainingMinutes: null,
      expired: false,
      repliedCountSinceLastInbound: 0,
      remainingReplies: 5,
      inviteFriendText: DEFAULT_INVITE_FRIEND_TEXT,
    };

    if (externalUserId) {
      const conversations = await this.prisma.customerServiceConversation.findMany({
        where: { externalUserId },
        orderBy: [
          { lastMessageAt: { sort: 'desc', nulls: 'last' } },
          { updatedAt: 'desc' },
        ],
        take: 5,
        include: {
          messages: {
            where: { direction: { in: ['INBOUND', 'OUTBOUND'] } },
            orderBy: { createdAt: 'desc' },
            take: 25,
          },
        },
      });

      const boundConv = conversations.find((c) => Boolean(c.customerId));
      const unionidConv = conversations.find((c) => Boolean(c.customerUnionid));

      for (const conv of conversations) {
        const meta = this.asPlainObject(conv.metadata);
        const wp = this.asPlainObject(meta.wechatProfile);
        if (!wechatProfile.nickname && wp.nickname) {
          wechatProfile.nickname = String(wp.nickname);
        }
        if (!wechatProfile.avatar && wp.avatar) {
          wechatProfile.avatar = String(wp.avatar);
        }
      }
      if (unionidConv?.customerUnionid) {
        wechatProfile.unionid = unionidConv.customerUnionid;
      }

      if (!resolvedCustomerId && boundConv?.customerId) {
        resolvedCustomerId = boundConv.customerId;
        matchedBy = 'BOUND';
      }

      // 合并最近真实聊天消息（用于 AI 上下文）；48h 窗口仅按最新有客户消息的会话计算，避免跨 open_kfid 串额度
      const realMessagesDesc = conversations
        .flatMap((c) => c.messages || [])
        .filter((m) => m.direction === 'INBOUND' || m.direction === 'OUTBOUND')
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      recentMessages = realMessagesDesc
        .slice(0, 12)
        .reverse()
        .map((m) => ({
          id: m.id,
          direction: m.direction,
          messageType: m.messageType ?? null,
          content: m.content ?? null,
          createdAt: m.createdAt.toISOString(),
        }));

      const latestInboundConv = conversations.find((c) =>
        (c.messages || []).some((m) => m.direction === 'INBOUND'),
      );
      kfWindow = this.computeKfWindow(
        entry,
        (latestInboundConv?.messages || realMessagesDesc).filter(
          (m) => m.direction === 'INBOUND' || m.direction === 'OUTBOUND',
        ),
      );

      // 如果还没拿到昵称/unionid 或还没匹配到顾客，向企微实时拉取访客资料
      if (!resolvedCustomerId || !wechatProfile.nickname || !wechatProfile.unionid) {
        const remote = await this.fetchRemoteWecomProfile(externalUserId, entry);
        if (remote) {
          wechatProfile.nickname = remote.nickname || wechatProfile.nickname;
          wechatProfile.avatar = remote.avatar || wechatProfile.avatar;
          wechatProfile.unionid = remote.unionid || wechatProfile.unionid;
        }
      }

      // 尝试通过 unionid 匹配小程序顾客并自动回填历史会话
      if (!resolvedCustomerId && wechatProfile.unionid) {
        const matchedUserId = await this.findCustomerIdByUnionid(
          wechatProfile.unionid,
        );
        if (matchedUserId) {
          resolvedCustomerId = matchedUserId;
          matchedBy = 'UNIONID';
          await this.prisma.customerServiceConversation.updateMany({
            where: { externalUserId, customerId: null },
            data: {
              customerId: matchedUserId,
              customerUnionid: wechatProfile.unionid,
            },
          });
        }
      }
    }

    if (!resolvedCustomerId) {
      return {
        matched: false,
        matchedBy: null,
        wechatProfile,
        kfWindow,
        customer: null,
        stats: null,
        dogs: [],
        orders: [],
        browsingHistory: [],
        recentMessages,
      };
    }

    // 若已绑定的账号后来被合并停用，自动追到合并后的现用活跃主账号并回填
    const activeCustomerId = await this.resolveActiveCustomerIdIfMerged(
      resolvedCustomerId,
    );
    if (activeCustomerId !== resolvedCustomerId) {
      if (externalUserId) {
        await this.prisma.customerServiceConversation.updateMany({
          where: { externalUserId, customerId: resolvedCustomerId },
          data: { customerId: activeCustomerId },
        });
      }
      resolvedCustomerId = activeCustomerId;
    }

    const fullProfile = await this.loadCustomerFullProfile(resolvedCustomerId);
    if (!fullProfile) {
      return {
        matched: false,
        matchedBy: null,
        wechatProfile,
        kfWindow,
        customer: null,
        stats: null,
        dogs: [],
        orders: [],
        browsingHistory: [],
        recentMessages,
      };
    }

    return {
      matched: true,
      matchedBy,
      wechatProfile,
      kfWindow,
      ...fullProfile,
      recentMessages,
    };
  }

  async sendRecallMessage(input: {
    customerId: string;
    title: string;
    body: string;
    linkType?: 'ORDER' | 'DELIVERY' | 'SHIPPING' | null;
    linkId?: string | null;
  }) {
    const customerId = this.normalize(input.customerId);
    const title = this.normalize(input.title);
    const body = this.normalize(input.body);
    if (!customerId) {
      throw new Error('请先关联小程序顾客后再发送站内信');
    }
    if (!title || !body) {
      throw new Error('请填写站内信标题和内容');
    }

    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { id: true, status: true },
    });
    if (!customer || customer.status !== 'ACTIVE') {
      throw new Error('目标顾客不存在或已停用');
    }

    const sent = await this.customerMessageService.send({
      customerId: customer.id,
      category: 'SYSTEM',
      title,
      body,
      linkType: input.linkType ?? null,
      linkId: input.linkId ?? null,
    });
    if (!sent) {
      throw new Error('发送站内信失败，请稍后重试');
    }

    return {
      sent: true,
      sentAt: new Date().toISOString(),
    };
  }

  private computeKfWindow(
    entry: string,
    realMessagesDesc: Array<{ direction: string; createdAt: Date }>,
  ): SidebarKfWindowView {
    const isWecomKf =
      entry === 'single_kf_tools' ||
      (entry !== 'single_chat_tools' && realMessagesDesc.length > 0);
    const lastInbound = realMessagesDesc.find((m) => m.direction === 'INBOUND');
    if (!lastInbound) {
      return {
        isWecomKf,
        lastInboundAt: null,
        expiresAt: null,
        remainingMinutes: null,
        expired: false,
        repliedCountSinceLastInbound: 0,
        remainingReplies: 5,
        inviteFriendText: DEFAULT_INVITE_FRIEND_TEXT,
      };
    }

    const lastInboundMs = lastInbound.createdAt.getTime();
    const expiresAtMs = lastInboundMs + 48 * 60 * 60 * 1000;
    const remainingMs = expiresAtMs - Date.now();
    const expired = remainingMs <= 0;
    const remainingMinutes = expired ? 0 : Math.ceil(remainingMs / 60000);
    const repliedCountSinceLastInbound = realMessagesDesc.filter(
      (m) => m.direction === 'OUTBOUND' && m.createdAt.getTime() >= lastInboundMs,
    ).length;

    return {
      isWecomKf,
      lastInboundAt: lastInbound.createdAt.toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      remainingMinutes,
      expired,
      repliedCountSinceLastInbound,
      remainingReplies: Math.max(0, 5 - repliedCountSinceLastInbound),
      inviteFriendText: DEFAULT_INVITE_FRIEND_TEXT,
    };
  }

  async searchCustomers(keyword: string) {
    const q = this.normalize(keyword);
    if (!q) return [];

    // 1. 支持按订单号反查顾客
    const orderCustomerIds = new Set<string>();
    if (q.length >= 4) {
      const [matchedOrders, matchedCustomOrders, matchedSupplementOrders] =
        await Promise.all([
          this.prisma.order.findMany({
            where: {
              OR: [
                { orderNo: { contains: q, mode: 'insensitive' } },
                { id: { startsWith: q } },
              ],
            },
            select: { customerId: true },
            take: 10,
          }),
          this.prisma.customRecipeOrder.findMany({
            where: { orderId: { contains: q, mode: 'insensitive' } },
            select: { customerId: true },
            take: 10,
          }),
          this.prisma.supplementOrder.findMany({
            where: { orderNo: { contains: q, mode: 'insensitive' } },
            select: { userId: true },
            take: 10,
          }),
        ]);
      matchedOrders.forEach((o) => orderCustomerIds.add(o.customerId));
      matchedCustomOrders.forEach((o) => orderCustomerIds.add(o.customerId));
      matchedSupplementOrders.forEach((o) => orderCustomerIds.add(o.userId));
    }

    // 2. 支持按已合并旧账号的曾用昵称反查合并后的现用主账号（避免搜“小豆包”只搜到 0 单旧空壳）
    const formerNicknamesByTarget = new Map<string, Set<string>>();
    const inactiveMatches = await this.prisma.user.findMany({
      where: {
        role: 'CUSTOMER',
        status: { not: 'ACTIVE' },
        OR: [
          { nickname: { contains: q, mode: 'insensitive' } },
          { guestContactName: { contains: q, mode: 'insensitive' } },
        ],
      },
      select: { id: true, nickname: true, guestContactName: true },
      take: 20,
    });

    if (inactiveMatches.length > 0) {
      const migrations = await this.prisma.accountMigration.findMany({
        where: {
          sourceUserId: { in: inactiveMatches.map((u) => u.id) },
          status: 'CONFIRMED',
          targetUserId: { not: null },
        },
        select: { sourceUserId: true, targetUserId: true },
      });

      for (const m of migrations) {
        if (!m.targetUserId) continue;
        const resolvedTargetId = await this.resolveActiveTargetUserId(
          m.targetUserId,
        );
        const src = inactiveMatches.find((u) => u.id === m.sourceUserId);
        const rawFormer = (src?.nickname || src?.guestContactName || '')
          .replace(/[（(]已合并[)）]\s*$/u, '')
          .trim();
        if (!formerNicknamesByTarget.has(resolvedTargetId)) {
          formerNicknamesByTarget.set(resolvedTargetId, new Set());
        }
        if (rawFormer) {
          formerNicknamesByTarget.get(resolvedTargetId)!.add(rawFormer);
        }
      }
    }

    const orConditions: Prisma.UserWhereInput[] = [
      { nickname: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q } },
      { guestContactName: { contains: q, mode: 'insensitive' } },
      { guestContactPhone: { contains: q } },
      {
        dogs: {
          some: { name: { contains: q, mode: 'insensitive' } },
        },
      },
    ];
    if (orderCustomerIds.size > 0) {
      orConditions.push({ id: { in: Array.from(orderCustomerIds) } });
    }
    if (formerNicknamesByTarget.size > 0) {
      orConditions.push({ id: { in: Array.from(formerNicknamesByTarget.keys()) } });
    }

    const users = await this.prisma.user.findMany({
      where: {
        role: 'CUSTOMER',
        status: 'ACTIVE',
        OR: orConditions,
      },
      orderBy: [
        { lastLoginAt: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
      take: 20,
      select: {
        id: true,
        nickname: true,
        phone: true,
        avatarUrl: true,
        isGuest: true,
        guestContactName: true,
        guestContactPhone: true,
        dogs: {
          select: {
            id: true,
            name: true,
            breedId: true,
            customBreedName: true,
          },
          orderBy: { createdAt: 'asc' },
          take: 5,
        },
        _count: {
          select: {
            orders: true,
            customRecipeOrders: true,
            supplementOrders: true,
          },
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

    return users
      .map((user) => ({
        id: user.id,
        nickname: user.nickname || user.guestContactName || '未命名顾客',
        phone: user.phone || user.guestContactPhone || null,
        avatarUrl: user.avatarUrl || null,
        isGuest: user.isGuest,
        formerNicknames: Array.from(formerNicknamesByTarget.get(user.id) || []),
        totalOrders:
          user._count.orders +
          user._count.customRecipeOrders +
          user._count.supplementOrders,
        dogs: user.dogs.map((d) => ({
          id: d.id,
          name: d.name,
          breedName: d.customBreedName || breedMap.get(d.breedId) || null,
        })),
      }))
      .sort((a, b) => {
        if (b.totalOrders !== a.totalOrders) return b.totalOrders - a.totalOrders;
        return b.dogs.length - a.dogs.length;
      });
  }

  private async resolveActiveTargetUserId(userId: string): Promise<string> {
    let currentId = userId;
    const visited = new Set<string>([currentId]);
    for (let depth = 0; depth < 3; depth += 1) {
      const next = await this.prisma.accountMigration.findFirst({
        where: {
          sourceUserId: currentId,
          status: 'CONFIRMED',
          targetUserId: { not: null },
        },
        select: { targetUserId: true },
        orderBy: { confirmedAt: 'desc' },
      });
      if (!next?.targetUserId || visited.has(next.targetUserId)) break;
      visited.add(next.targetUserId);
      currentId = next.targetUserId;
    }
    return currentId;
  }

  async bindExternalUserToCustomer(input: {
    externalUserId: string;
    customerId: string;
    entry?: string;
    wechatNickname?: string | null;
    wechatAvatar?: string | null;
  }) {
    const externalUserId = this.normalize(input.externalUserId);
    let customerId = this.normalize(input.customerId);
    if (!externalUserId) {
      throw new Error('缺少当前微信访客标识');
    }
    if (!customerId) {
      throw new Error('请选择要关联的顾客');
    }

    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { id: true, role: true, status: true },
    });
    if (!customer || customer.role !== 'CUSTOMER') {
      throw new Error('目标顾客不存在');
    }
    if (customer.status !== 'ACTIVE') {
      const migratedTargetId = await this.resolveActiveTargetUserId(customer.id);
      if (migratedTargetId === customer.id) {
        throw new Error('该顾客账号已停用且没有合并后的主账号，无法关联');
      }
      const target = await this.prisma.user.findUnique({
        where: { id: migratedTargetId },
        select: { id: true, role: true, status: true },
      });
      if (!target || target.role !== 'CUSTOMER' || target.status !== 'ACTIVE') {
        throw new Error('合并后的目标顾客账号不可用');
      }
      customerId = target.id;
    }

    const updated = await this.prisma.customerServiceConversation.updateMany({
      where: { externalUserId },
      data: { customerId },
    });

    // 若该企微外部联系人从未通过微信客服聊过（例如企微好友 1v1），创建一条映射记录持久化关联
    if (updated.count === 0) {
      const externalConversationId = `sidebar-bind:${externalUserId}`;
      const wechatProfileMeta =
        input.wechatNickname || input.wechatAvatar
          ? {
              wechatProfile: {
                nickname: input.wechatNickname || null,
                avatar: input.wechatAvatar || null,
              },
            }
          : {};
      await this.prisma.customerServiceConversation.upsert({
        where: {
          provider_externalConversationId: {
            provider: PROVIDER_WECOM_KF,
            externalConversationId,
          },
        },
        create: {
          provider: PROVIDER_WECOM_KF,
          externalConversationId,
          externalUserId,
          customerId,
          sourceType: 'GENERAL',
          sourceTitle: '企微侧边栏手动关联',
          status: 'CLOSED',
          metadata: {
            boundVia: 'WECOM_SIDEBAR',
            entry: input.entry || 'manual',
            ...wechatProfileMeta,
          },
        },
        update: {
          customerId,
          metadata: {
            boundVia: 'WECOM_SIDEBAR',
            entry: input.entry || 'manual',
            ...wechatProfileMeta,
          },
        },
      });
    }

    return this.getCustomerProfile({
      externalUserId,
      entry: input.entry || 'manual',
    });
  }

  private async loadCustomerFullProfile(customerId: string) {
    const [
      user,
      dogs,
      orders,
      customOrders,
      supplementOrders,
      funnelEvents,
      dogProfileEvents,
    ] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: customerId },
        select: {
          id: true,
          nickname: true,
          phone: true,
          avatarUrl: true,
          createdAt: true,
          lastLoginAt: true,
          isGuest: true,
          guestContactName: true,
          guestContactPhone: true,
          requiresSousVide: true,
          addresses: {
            orderBy: [{ isDefault: 'desc' }],
            take: 1,
            select: {
              recipientName: true,
              phone: true,
              region: true,
              detail: true,
            },
          },
        },
      }),
      this.prisma.dog.findMany({
        where: { ownerId: customerId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          name: true,
          breedId: true,
          customBreedName: true,
          birthday: true,
          gender: true,
          isNeutered: true,
          currentWeightKg: true,
          bcsScore: true,
          activityLevel: true,
          mealsPerDay: true,
          cachedTargetFoodKcal: true,
          avatarUrl: true,
          allergyFoods: true,
          pickyFoods: true,
          preferredFoods: true,
          medicalHistory: true,
          internalDesignNote: true,
          allergyRecords: {
            orderBy: { updatedAt: 'desc' },
            take: 15,
            select: {
              id: true,
              allergen: true,
              certainty: true,
              notes: true,
              source: true,
            },
          },
          weightGoalPlans: {
            where: { status: { in: ['ACTIVE', 'MAINTENANCE', 'PAUSED'] } },
            orderBy: { updatedAt: 'desc' },
            take: 1,
            select: {
              id: true,
              direction: true,
              status: true,
              startWeightKg: true,
              targetWeightKg: true,
              currentKcal: true,
            },
          },
          medicalRecords: {
            orderBy: { visitDate: 'desc' },
            take: 3,
            select: {
              id: true,
              visitDate: true,
              chiefComplaint: true,
              diagnosis: true,
              status: true,
              medications: true,
              hospitalName: true,
            },
          },
          checkupRecords: {
            orderBy: { checkupDate: 'desc' },
            take: 2,
            select: {
              id: true,
              checkupDate: true,
              checkupType: true,
              findings: true,
              hospitalName: true,
            },
          },
          vaccineRecords: {
            orderBy: { vaccinationDate: 'desc' },
            take: 3,
            select: {
              id: true,
              vaccinationDate: true,
              vaccineName: true,
              reactionLevel: true,
              reactionTags: true,
            },
          },
        },
      }),
      this.prisma.order.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          orderNo: true,
          status: true,
          type: true,
          amountTotal: true,
          trackingNumber: true,
          carrierCode: true,
          targetProductionDate: true,
          promisedShippingDate: true,
          aftersaleType: true,
          createdAt: true,
          dog: { select: { name: true } },
          items: {
            select: {
              recipeSnapshot: true,
              quantityG: true,
              packageCount: true,
              packageSpecG: true,
            },
          },
        },
      }),
      this.prisma.customRecipeOrder.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          orderId: true,
          targetGoal: true,
          status: true,
          subStage: true,
          amount: true,
          recipeQuantity: true,
          scheduledDate: true,
          estimatedDeliveryDate: true,
          createdAt: true,
          dog: { select: { name: true } },
        },
      }),
      this.prisma.supplementOrder.findMany({
        where: { userId: customerId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          orderNo: true,
          status: true,
          bagCount: true,
          totalDays: true,
          amountTotal: true,
          recipeName: true,
          dogName: true,
          packingDate: true,
          trackingNumber: true,
          carrierCode: true,
          createdAt: true,
        },
      }),
      this.prisma.productFunnelEvent.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          eventName: true,
          step: true,
          recipeId: true,
          dogId: true,
          orderId: true,
          entrySource: true,
          properties: true,
          createdAt: true,
        },
      }),
      this.prisma.dogProfileEvent.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          eventName: true,
          mode: true,
          stepName: true,
          moduleName: true,
          entrySource: true,
          createdAt: true,
        },
      }),
    ]);

    if (!user) return null;

    // 批量查品种名与食谱名
    const breedIds = Array.from(
      new Set(dogs.map((d) => d.breedId).filter((id): id is string => Boolean(id))),
    );
    const recipeIds = Array.from(
      new Set(
        funnelEvents
          .map((e) => e.recipeId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const [breeds, recipes] = await Promise.all([
      breedIds.length
        ? this.prisma.dogBreed.findMany({
            where: { id: { in: breedIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      recipeIds.length
        ? this.prisma.recipe.findMany({
            where: {
              OR: [{ id: { in: recipeIds } }, { recipeId: { in: recipeIds } }],
            },
            select: { id: true, recipeId: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    const breedMap = new Map(breeds.map((b) => [b.id, b.name]));
    const recipeNameMap = new Map<string, string>();
    for (const r of recipes) {
      recipeNameMap.set(r.id, r.name);
      if (r.recipeId) recipeNameMap.set(r.recipeId, r.name);
    }

    // 组装订单列表
    const unifiedOrders: SidebarOrderItemView[] = [];
    let paidOrderCount = 0;
    let totalSpentYuan = 0;

    for (const o of orders) {
      const amount = Number(o.amountTotal || 0);
      if (PAID_ORDER_STATUSES.has(o.status)) {
        paidOrderCount += 1;
        totalSpentYuan += amount;
      }
      const isTasting = o.type === 'TASTING_PACK';
      const itemNames = (o.items || [])
        .map((item) => {
          const snap = this.asPlainObject(item.recipeSnapshot);
          const name = snap.name ? String(snap.name) : '鲜食';
          return item.packageCount
            ? `${name} × ${item.packageCount}袋`
            : name;
        })
        .filter(Boolean);
      const statusMeta = this.formatFreshOrderStatus(o.status);
      unifiedOrders.push({
        id: o.id,
        orderNo: o.orderNo || o.id.slice(0, 8),
        category: isTasting ? 'TASTING_PACK' : 'FRESH_FOOD',
        categoryLabel: isTasting ? '试吃装' : '鲜食',
        status: o.status,
        statusLabel: statusMeta.label,
        statusTone: statusMeta.tone,
        amountTotal: amount,
        dogName: o.dog?.name || null,
        summary: itemNames.join('、') || (isTasting ? '鲜食试吃装' : '鲜食订单'),
        trackingNumber: o.trackingNumber || null,
        carrierCode: o.carrierCode || null,
        scheduleDate: (o.promisedShippingDate || o.targetProductionDate)
          ? (o.promisedShippingDate || o.targetProductionDate)!.toISOString().slice(0, 10)
          : null,
        aftersaleType: o.aftersaleType || null,
        createdAt: o.createdAt.toISOString(),
      });
    }

    for (const co of customOrders) {
      const amount = Number(co.amount || 0);
      if (PAID_CUSTOM_STATUSES.has(co.status)) {
        paidOrderCount += 1;
        totalSpentYuan += amount;
      }
      const statusMeta = this.formatCustomOrderStatus(co.status);
      const goalLabel = this.formatTargetGoal(co.targetGoal);
      unifiedOrders.push({
        id: co.id,
        orderNo: co.orderId,
        category: 'CUSTOM_RECIPE',
        categoryLabel: '食谱定制',
        status: co.status,
        statusLabel: statusMeta.label,
        statusTone: statusMeta.tone,
        amountTotal: amount,
        dogName: co.dog?.name || null,
        summary: `${co.recipeQuantity}份定制食谱（${goalLabel}）`,
        trackingNumber: null,
        carrierCode: null,
        scheduleDate: (co.estimatedDeliveryDate || co.scheduledDate)
          ? (co.estimatedDeliveryDate || co.scheduledDate)!.toISOString().slice(0, 10)
          : null,
        aftersaleType: null,
        createdAt: co.createdAt.toISOString(),
      });
    }

    for (const so of supplementOrders) {
      const amount = Number(so.amountTotal || 0);
      if (PAID_SUPPLEMENT_STATUSES.has(so.status)) {
        paidOrderCount += 1;
        totalSpentYuan += amount;
      }
      const statusMeta = this.formatSupplementOrderStatus(so.status);
      const parts = [
        so.recipeName ? `搭配「${so.recipeName}」` : '补剂分装',
        so.bagCount ? `${so.bagCount}袋` : null,
        so.totalDays ? `${so.totalDays}天` : null,
      ].filter(Boolean);
      unifiedOrders.push({
        id: so.id,
        orderNo: so.orderNo,
        category: 'SUPPLEMENT',
        categoryLabel: '补剂分装',
        status: so.status,
        statusLabel: statusMeta.label,
        statusTone: statusMeta.tone,
        amountTotal: amount,
        dogName: so.dogName || null,
        summary: parts.join(' · '),
        trackingNumber: so.trackingNumber || null,
        carrierCode: so.carrierCode || null,
        scheduleDate: so.packingDate
          ? so.packingDate.toISOString().slice(0, 10)
          : null,
        aftersaleType: null,
        createdAt: so.createdAt.toISOString(),
      });
    }

    unifiedOrders.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    // 精准全量统计（不受最近 20/10/10 条列表截断影响，防止老客消费被低估）
    let fullTotalOrderCount = unifiedOrders.length;
    let fullPaidOrderCount = paidOrderCount;
    let fullTotalSpentYuan = totalSpentYuan;
    if (
      typeof this.prisma.order.count === 'function' &&
      typeof this.prisma.order.aggregate === 'function'
    ) {
      const [
        freshTotal,
        freshPaid,
        customTotal,
        customPaid,
        suppTotal,
        suppPaid,
      ] = await Promise.all([
        this.prisma.order.count({ where: { customerId } }),
        this.prisma.order.aggregate({
          where: {
            customerId,
            status: { in: PAID_ORDER_STATUS_LIST },
          },
          _count: { _all: true },
          _sum: { amountTotal: true },
        }),
        this.prisma.customRecipeOrder.count({ where: { customerId } }),
        this.prisma.customRecipeOrder.aggregate({
          where: {
            customerId,
            status: { in: PAID_CUSTOM_STATUS_LIST },
          },
          _count: { _all: true },
          _sum: { amount: true },
        }),
        this.prisma.supplementOrder.count({ where: { userId: customerId } }),
        this.prisma.supplementOrder.aggregate({
          where: {
            userId: customerId,
            status: { in: PAID_SUPPLEMENT_STATUS_LIST },
          },
          _count: { _all: true },
          _sum: { amountTotal: true },
        }),
      ]);
      fullTotalOrderCount = freshTotal + customTotal + suppTotal;
      fullPaidOrderCount =
        (freshPaid._count?._all || 0) +
        (customPaid._count?._all || 0) +
        (suppPaid._count?._all || 0);
      fullTotalSpentYuan =
        Number(freshPaid._sum?.amountTotal || 0) +
        Number(customPaid._sum?.amount || 0) +
        Number(suppPaid._sum?.amountTotal || 0);
    }

    // 组装近期浏览行为时间轴
    const browsingHistory: SidebarBrowsingEventView[] = [
      ...funnelEvents.map((e) => {
        const recipeName = e.recipeId
          ? recipeNameMap.get(e.recipeId) || null
          : null;
        return {
          id: e.id,
          source: 'FUNNEL' as const,
          label: this.formatFunnelEventLabel(e.eventName, recipeName),
          detail: e.entrySource ? `来源：${e.entrySource}` : null,
          recipeId: e.recipeId || null,
          recipeName,
          createdAt: e.createdAt.toISOString(),
        };
      }),
      ...dogProfileEvents.map((e) => ({
        id: e.id,
        source: 'DOG_PROFILE' as const,
        label: this.formatDogProfileEventLabel(e.eventName, e.mode, e.stepName),
        detail: e.moduleName ? `模块：${e.moduleName}` : null,
        recipeId: null,
        recipeName: null,
        createdAt: e.createdAt.toISOString(),
      })),
    ]
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )
      .slice(0, 25);

    const defaultAddr = user.addresses?.[0] || null;
    const addressSummary = defaultAddr
      ? this.formatAddressSummary(defaultAddr)
      : null;

    return {
      customer: {
        id: user.id,
        nickname: user.nickname || user.guestContactName || '未命名顾客',
        phone: user.phone || user.guestContactPhone || null,
        avatarUrl: user.avatarUrl || null,
        isGuest: user.isGuest,
        requiresSousVide: user.requiresSousVide,
        addressSummary,
        createdAt: user.createdAt.toISOString(),
        lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      },
      stats: {
        totalOrderCount: fullTotalOrderCount,
        paidOrderCount: fullPaidOrderCount,
        totalSpentYuan: Math.round(fullTotalSpentYuan * 100) / 100,
        dogCount: dogs.length,
        recentOrderAt: unifiedOrders[0]?.createdAt || null,
      },
      dogs: dogs.map((dog) => {
        const activePlan = dog.weightGoalPlans?.[0] || null;
        return {
          id: dog.id,
          name: dog.name,
          breedName: dog.customBreedName || breedMap.get(dog.breedId) || '未知品种',
          genderLabel: dog.gender === 'MALE' ? '公' : '母',
          isNeutered: dog.isNeutered,
          ageText: this.formatAgeText(dog.birthday),
          birthday: dog.birthday.toISOString().slice(0, 10),
          currentWeightKg: dog.currentWeightKg,
          bcsScore: dog.bcsScore,
          activityLevelLabel: this.formatActivityLevel(dog.activityLevel),
          mealsPerDay: dog.mealsPerDay,
          cachedTargetFoodKcal: dog.cachedTargetFoodKcal,
          avatarUrl: dog.avatarUrl || null,
          allergyFoods: dog.allergyFoods || null,
          pickyFoods: dog.pickyFoods || null,
          preferredFoods: dog.preferredFoods || null,
          medicalHistory: dog.medicalHistory || null,
          internalDesignNote: dog.internalDesignNote || null,
          allergyRecords: dog.allergyRecords.map((a) => ({
            id: a.id,
            allergen: a.allergen,
            certainty: a.certainty,
            notes: a.notes || null,
          })),
          activeWeightPlan: activePlan
            ? {
                directionLabel: activePlan.direction === 'LOSS' ? '减重' : '增重',
                status: activePlan.status,
                startWeightKg: activePlan.startWeightKg,
                targetWeightKg: activePlan.targetWeightKg,
                currentKcal: activePlan.currentKcal,
              }
            : null,
          recentMedicalRecords: dog.medicalRecords.map((m) => ({
            id: m.id,
            visitDate: m.visitDate.toISOString().slice(0, 10),
            chiefComplaint: m.chiefComplaint,
            diagnosis: m.diagnosis,
            status: m.status,
            medications: m.medications || [],
            hospitalName: m.hospitalName || null,
          })),
          recentCheckupRecords: dog.checkupRecords.map((c) => ({
            id: c.id,
            checkupDate: c.checkupDate.toISOString().slice(0, 10),
            checkupType: c.checkupType,
            findings: c.findings || null,
            hospitalName: c.hospitalName || null,
          })),
          recentVaccines: dog.vaccineRecords.map((v) => ({
            id: v.id,
            vaccinationDate: v.vaccinationDate.toISOString().slice(0, 10),
            vaccineName: v.vaccineName,
            reactionLevel: v.reactionLevel,
            reactionTags: v.reactionTags || [],
          })),
        };
      }),
      orders: unifiedOrders.slice(0, 15),
      browsingHistory,
    };
  }

  private async fetchRemoteWecomProfile(
    externalUserId: string,
    entry: string,
  ): Promise<{
    nickname: string | null;
    avatar: string | null;
    unionid: string | null;
  } | null> {
    const config = await this.getWecomConfig();
    if (!config.corpId || !config.secret) return null;
    const auth: WecomKfAuth = { corpId: config.corpId, secret: config.secret };

    const tryKf = async () => {
      const map = await this.wecomKfClient.batchGetCustomers(auth, [externalUserId]);
      const item = map.get(externalUserId);
      if (!item) return null;
      return {
        nickname: item.nickname,
        avatar: item.avatar,
        unionid: item.unionid,
      };
    };

    const tryExternalContact = async () => {
      const contact = await this.wecomKfClient.getExternalContact(
        auth,
        externalUserId,
      );
      if (!contact) return null;
      return {
        nickname: contact.name,
        avatar: contact.avatar,
        unionid: contact.unionid,
      };
    };

    try {
      if (entry === 'single_chat_tools' || entry === 'contact_profile') {
        return (await tryExternalContact()) || (await tryKf());
      }
      return (await tryKf()) || (await tryExternalContact());
    } catch (error: any) {
      this.logger.warn(
        `[WecomSidebar] Failed to fetch remote profile for ${externalUserId}: ${
          error?.message || error
        }`,
      );
      return null;
    }
  }

  private async resolveActiveCustomerIdIfMerged(
    customerId: string,
  ): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { id: true, status: true },
    });
    if (!user || user.status === 'ACTIVE') return customerId;
    const migratedTargetId = await this.resolveActiveTargetUserId(customerId);
    if (migratedTargetId === customerId) return customerId;
    const target = await this.prisma.user.findUnique({
      where: { id: migratedTargetId },
      select: { id: true, status: true },
    });
    return target?.status === 'ACTIVE' ? target.id : customerId;
  }

  private async findCustomerIdByUnionid(unionid: string): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      where: { wechatUnionid: unionid, status: 'ACTIVE' },
      select: { id: true },
    });
    if (user?.id) return user.id;

    const identity = await this.prisma.userWechatIdentity.findFirst({
      where: {
        unionid,
        user: { status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    return identity?.userId || null;
  }

  private async getWecomConfig() {
    const config = await this.prisma.customerServiceConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
    });
    return {
      corpId: this.normalize(config.corpId) || null,
      agentId:
        this.normalize(config.wecomAgentId || process.env.WECOM_AGENT_ID) || null,
      secret: this.normalize(config.customerServiceSecret) || null,
      openKfid: this.normalize(config.openKfid) || null,
    };
  }

  private formatAgeText(birthday: Date): string {
    const now = new Date();
    const diffMonths =
      (now.getFullYear() - birthday.getFullYear()) * 12 +
      (now.getMonth() - birthday.getMonth());
    if (diffMonths < 1) return '不足 1 个月';
    if (diffMonths < 12) return `${diffMonths} 个月`;
    const years = Math.floor(diffMonths / 12);
    const months = diffMonths % 12;
    return months > 0 ? `${years} 岁 ${months} 个月` : `${years} 岁`;
  }

  private formatActivityLevel(level: string): string {
    const map: Record<string, string> = {
      LOW: '低运动量',
      MODERATE: '中等运动量',
      HIGH: '高运动量',
      VERY_HIGH: '极高运动量',
    };
    return map[level] || level;
  }

  private formatTargetGoal(goal: string): string {
    const map: Record<string, string> = {
      MAINTAIN: '维持体重',
      LOSE_WEIGHT: '减重',
      GAIN_WEIGHT: '增重',
      HEALTH_SUPPORT: '健康调理',
    };
    return map[goal] || goal;
  }

  private formatFreshOrderStatus(status: string): {
    label: string;
    tone: 'primary' | 'success' | 'warning' | 'danger' | 'info';
  } {
    const map: Record<
      string,
      { label: string; tone: 'primary' | 'success' | 'warning' | 'danger' | 'info' }
    > = {
      INIT: { label: '初始化', tone: 'info' },
      PENDING_PAYMENT: { label: '待付款', tone: 'warning' },
      PAID: { label: '已付款', tone: 'primary' },
      PURCHASING: { label: '采购中', tone: 'primary' },
      IN_PRODUCTION: { label: '制作中', tone: 'primary' },
      FREEZING: { label: '急冻中', tone: 'primary' },
      SHIPPED: { label: '已发货', tone: 'success' },
      COMPLETED: { label: '已完成', tone: 'success' },
      CANCELLED: { label: '已取消', tone: 'info' },
      AFTERSALE: { label: '售后中', tone: 'danger' },
    };
    return map[status] || { label: status, tone: 'info' };
  }

  private formatCustomOrderStatus(status: string): {
    label: string;
    tone: 'primary' | 'success' | 'warning' | 'danger' | 'info';
  } {
    const map: Record<
      string,
      { label: string; tone: 'primary' | 'success' | 'warning' | 'danger' | 'info' }
    > = {
      PENDING_PAYMENT: { label: '待付款', tone: 'warning' },
      PAID: { label: '已付款待设计', tone: 'primary' },
      IN_PROGRESS: { label: '设计进行中', tone: 'primary' },
      DELIVERED: { label: '已交付', tone: 'success' },
      COMPLETED: { label: '已完成', tone: 'success' },
      CANCELLED: { label: '已取消', tone: 'info' },
    };
    return map[status] || { label: status, tone: 'info' };
  }

  private formatSupplementOrderStatus(status: string): {
    label: string;
    tone: 'primary' | 'success' | 'warning' | 'danger' | 'info';
  } {
    const map: Record<
      string,
      { label: string; tone: 'primary' | 'success' | 'warning' | 'danger' | 'info' }
    > = {
      PENDING_PAYMENT: { label: '待付款', tone: 'warning' },
      PAID: { label: '已付款待分装', tone: 'primary' },
      PACKING: { label: '分装中', tone: 'primary' },
      PACKED: { label: '已分装待发', tone: 'primary' },
      SHIPPED: { label: '已发货', tone: 'success' },
      COMPLETED: { label: '已完成', tone: 'success' },
      CANCELLED: { label: '已取消', tone: 'info' },
      AFTERSALE: { label: '售后中', tone: 'danger' },
    };
    return map[status] || { label: status, tone: 'info' };
  }

  private formatFunnelEventLabel(
    eventName: string,
    recipeName: string | null,
  ): string {
    const suffix = recipeName ? `「${recipeName}」` : '';
    const map: Record<string, string> = {
      home_view: '浏览了小程序首页',
      detail_view: `查看了食谱详情${suffix}`,
      tap_buy: `点击了购买${suffix}`,
      tap_diy: `查看了自制配方${suffix}`,
      tap_custom_recipe: '点击了定制食谱入口',
      order_page_view: `进入鲜食订购页${suffix}`,
      price_ready: `查看了报价测算${suffix}`,
      checkout_view: '进入了订单结算页',
      order_submitted: '提交了订单',
      tap_create_dog: '点击了新建狗狗档案',
      dog_profile_started: '开始填写狗狗档案',
      dog_profile_created: '完成了狗狗建档',
      dog_profile_abandoned: '中途退出了狗狗建档',
      login_done: '登录了小程序',
      login_prompt_shown: '触发了登录弹窗',
      life_stage_bar_shown: `查看了生命阶段适配提示${suffix}`,
      life_stage_version_switched: `切换了生命阶段版本${suffix}`,
      life_stage_confirm_result: `确认了生命阶段提示${suffix}`,
    };
    return map[eventName] || `小程序操作：${eventName}${suffix}`;
  }

  private formatDogProfileEventLabel(
    eventName: string,
    mode: string,
    stepName: string | null,
  ): string {
    const modeLabel = mode === 'edit' ? '编辑档案' : '新建档案';
    const stepText = stepName ? `（${stepName}）` : '';
    const map: Record<string, string> = {
      dog_profile_create_started: '开始创建狗狗档案',
      dog_profile_basic_completed: '填完狗狗基础信息',
      dog_profile_calc_succeeded: '完成每日热量测算',
      dog_profile_submitted: `${modeLabel}并保存成功`,
      dog_profile_module_opened: `打开档案编辑模块${stepText}`,
    };
    return map[eventName] || `${modeLabel}${stepText}`;
  }

  private formatAddressSummary(addr: {
    recipientName: string;
    phone: string;
    region: unknown;
    detail: string;
  }): string {
    const region = this.asPlainObject(addr.region);
    const regionText = [region.province, region.city, region.district]
      .filter(Boolean)
      .join('');
    return [addr.recipientName, regionText, addr.detail].filter(Boolean).join(' · ');
  }

  private asPlainObject(value: unknown): Record<string, any> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, any>;
    }
    return {};
  }

  private normalize(value?: string | null): string {
    return value?.trim() || '';
  }
}
