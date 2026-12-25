/**
 * 发货助手核心服务（2026-12-20）：
 *   1. 统一「今日待发清单」查询（readyToday / blockedToday / upcoming / mergeGroups）
 *   2. 企业微信「Setar赛文的食堂发货助手」加密回调验签、5 秒内幂等落库、异步即时回执
 *   3. 每日待批复批次快照（新批次作废旧批次、60 分钟过期）
 *   4. 本机在线心跳、15 分钟自动释放互斥锁、隔夜/过期消息批量过期合并提醒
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
import {
  evaluateFoodShippingReadiness,
  evaluateSupplementShippingReadiness,
  recommendFoamBox,
  type ShippingReadiness,
} from '../../domain/shipping/shipping-readiness';

export interface WecomShippingEnvConfig {
  corpId: string;
  agentId: number;
  secret: string;
  token: string;
  encodingAesKey: string;
  allowedUserIds: string[];
}

export interface TodayPlanItem {
  orderId: string;
  orderNo: string;
  orderType: 'FRESH_FOOD' | 'TASTING_PACK' | 'SUPPLEMENT';
  status: string;
  customerId: string;
  customerName: string | null;
  phoneLast4: string | null;
  city: string | null;
  dogName: string | null;
  itemsSummary: string;
  totalBags: number;
  netWeightG: number;
  recommendedBox: '4号箱' | '3号箱' | null;
  overweightWarning: boolean;
  expectedShippingDate: string | null;
  shippingReadiness: ShippingReadiness;
  shippingBlockReason: string | null;
  isShippingOverdue: boolean;
  shippingOverdueDays: number;
  needsPackingConfirm: boolean;
  hasPartialRefund: boolean;
  refundAmount: number;
  recentShippedWarning: boolean;
  mergeGroupKey: string | null;
  adminRemark: string | null;
}

export interface TodayPlanMergeGroup {
  mergeGroupKey: string;
  customerId: string;
  customerName: string | null;
  city: string | null;
  phoneLast4: string | null;
  orderIds: string[];
  orderNos: string[];
  totalNetWeightG: number;
  recommendedBox: '4号箱' | '3号箱';
  overweightWarning: boolean;
}

export interface TodayPlanResponse {
  dateKey: string;
  generatedAt: string;
  summary: {
    readyTodayCount: number;
    blockedTodayCount: number;
    upcomingCount: number;
    mergeGroupCount: number;
    overdueCount: number;
    partialRefundCount: number;
    needsPackingConfirmCount: number;
  };
  readyToday: TodayPlanItem[];
  blockedToday: TodayPlanItem[];
  upcoming: TodayPlanItem[];
  mergeGroups: TodayPlanMergeGroup[];
}

export const WORKER_ONLINE_WINDOW_MS = 90 * 1000;
export const WORKER_LOCK_LEASE_MS = 15 * 60 * 1000;
export const DEFAULT_TTL_MINUTES = 60;

@Injectable()
export class ShippingAssistantService {
  private readonly logger = new Logger(ShippingAssistantService.name);
  private cachedAccessToken: { token: string; expiresAt: number } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  readWecomConfig(): WecomShippingEnvConfig {
    const allowedRaw = String(process.env.WECOM_SHIPPING_ALLOWED_USERIDS || '');
    return {
      corpId: String(process.env.WECOM_SHIPPING_CORPID || '').trim(),
      agentId: Number(process.env.WECOM_SHIPPING_AGENTID || 0) || 0,
      secret: String(process.env.WECOM_SHIPPING_SECRET || '').trim(),
      token: String(process.env.WECOM_SHIPPING_TOKEN || '').trim(),
      encodingAesKey: String(
        process.env.WECOM_SHIPPING_ENCODING_AES_KEY || '',
      ).trim(),
      allowedUserIds: allowedRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== '@all' && s !== '*'),
    };
  }

  // ==================== 1. 今日待发清单（只读统一真源） ====================

  async getTodayPlan(now: Date = new Date()): Promise<TodayPlanResponse> {
    const dateKey = TimezoneUtil.shanghaiDateKey(now);
    const recentSince = new Date(now.getTime() - 36 * 60 * 60 * 1000);

    const [
      foodOrders,
      supplementOrders,
      recentShippedFood,
      recentShippedSupp,
      supplementCutoffTime,
    ] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          isSelfUse: false,
          noShippingRequired: false,
          status: {
            in: ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING', 'AFTERSALE'],
          },
        },
        select: {
          id: true,
          orderNo: true,
          customerId: true,
          status: true,
          type: true,
          aftersaleType: true,
          amountTotal: true,
          adminRemark: true,
          addressId: true,
          shippingAddressSnapshot: true,
          targetProductionDate: true,
          promisedShippingDate: true,
          freezingSince: true,
          dog: { select: { name: true } },
          customer: { select: { nickname: true, phone: true } },
          items: {
            select: {
              quantityG: true,
              packageCount: true,
              packageSpecG: true,
              packagePlan: true,
              recipeSnapshot: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: 500,
      }),
      this.prisma.supplementOrder.findMany({
        where: {
          status: { in: ['PAID', 'PACKING', 'PACKED', 'AFTERSALE'] },
        },
        select: {
          id: true,
          orderNo: true,
          userId: true,
          status: true,
          bagCount: true,
          amountTotal: true,
          refundAmount: true,
          refundStatus: true,
          remark: true,
          recipeName: true,
          dogName: true,
          paidAt: true,
          packingDate: true,
          shippingAddressSnapshot: true,
          items: { select: { name: true, bags: true, packedAt: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 500,
      }),
      this.prisma.order.findMany({
        where: {
          status: { in: ['SHIPPED', 'COMPLETED'] },
          shippedAt: { gte: recentSince },
        },
        select: { customerId: true },
        take: 500,
      }),
      this.prisma.supplementOrder.findMany({
        where: {
          status: { in: ['SHIPPED', 'COMPLETED'] },
          shippedAt: { gte: recentSince },
        },
        select: { userId: true },
        take: 500,
      }),
      this.loadSupplementCutoffTime(),
    ]);

    const recentCustomerIds = new Set<string>([
      ...recentShippedFood.map((r: any) => String(r.customerId)),
      ...recentShippedSupp.map((r: any) => String(r.userId)),
    ]);

    const foodIds = foodOrders.map((o: any) => String(o.id));
    const suppIds = supplementOrders.map((o: any) => String(o.id));
    const suppUserIds = Array.from(
      new Set(supplementOrders.map((o: any) => String(o.userId))),
    );
    const needFreezeFallbackIds = foodOrders
      .filter((o: any) => o.status === 'FREEZING' && !o.freezingSince)
      .map((o: any) => String(o.id));
    const tastingIds = foodOrders
      .filter((o: any) => o.type === 'TASTING_PACK')
      .map((o: any) => String(o.id));

    const [
      refundRecords,
      offlineRefunds,
      suppOfflineRefunds,
      suppUsers,
      suppCases,
      freezeHistoryRows,
      tastingAllocRows,
    ] = await Promise.all([
      foodIds.length
        ? this.prisma.orderRefundRecord.findMany({
            where: {
              orderId: { in: foodIds },
              OR: [
                { status: { in: ['PENDING', 'PROCESSING'] } },
                { success: true },
              ],
            },
            select: { orderId: true, status: true, success: true, amount: true },
          })
        : Promise.resolve([]),
      foodIds.length
        ? this.prisma.orderOfflineRefund.findMany({
            where: { orderId: { in: foodIds }, voidedAt: null },
            select: { orderId: true, amount: true },
          })
        : Promise.resolve([]),
      suppIds.length
        ? this.prisma.supplementOfflineRefund.findMany({
            where: { orderId: { in: suppIds }, voidedAt: null },
            select: { orderId: true, amount: true },
          })
        : Promise.resolve([]),
      suppUserIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: suppUserIds } },
            select: { id: true, nickname: true, phone: true },
          })
        : Promise.resolve([]),
      suppIds.length
        ? this.prisma.aftersaleCase.findMany({
            where: {
              orderType: 'SUPPLEMENT',
              orderId: { in: suppIds },
              status: { in: ['PENDING', 'PROCESSING'] },
            },
            select: { orderId: true, refundStatus: true, requestType: true },
          })
        : Promise.resolve([]),
      needFreezeFallbackIds.length
        ? this.prisma.orderStatusHistory.findMany({
            where: {
              orderId: { in: needFreezeFallbackIds },
              toStatus: 'FREEZING',
            },
            orderBy: { timestamp: 'asc' },
            select: { orderId: true, timestamp: true },
          })
        : Promise.resolve([]),
      tastingIds.length
        ? this.prisma.tastingOrderBagAllocation.findMany({
            where: { orderId: { in: tastingIds } },
            select: { orderId: true, pendingProductionBags: true },
          })
        : Promise.resolve([]),
    ]);

    const foodRefundSettled = new Map<string, number>();
    const foodRefundPending = new Set<string>();
    for (const r of refundRecords as any[]) {
      const oid = String(r.orderId);
      if (['PENDING', 'PROCESSING'].includes(String(r.status || '').toUpperCase())) {
        foodRefundPending.add(oid);
      }
      if (r.success === true) {
        foodRefundSettled.set(
          oid,
          (foodRefundSettled.get(oid) ?? 0) + Math.abs(Number(r.amount ?? 0)),
        );
      }
    }
    for (const r of offlineRefunds as any[]) {
      const oid = String(r.orderId);
      foodRefundSettled.set(
        oid,
        (foodRefundSettled.get(oid) ?? 0) + Math.abs(Number(r.amount ?? 0)),
      );
    }

    const suppOfflineSettled = new Map<string, number>();
    for (const r of suppOfflineRefunds as any[]) {
      const oid = String(r.orderId);
      suppOfflineSettled.set(
        oid,
        (suppOfflineSettled.get(oid) ?? 0) + Math.abs(Number(r.amount ?? 0)),
      );
    }
    const suppUserMap = new Map<string, any>(
      (suppUsers as any[]).map((u) => [String(u.id), u]),
    );
    const suppOpenCaseSet = new Set<string>();
    const suppPendingRefundSet = new Set<string>();
    for (const c of suppCases as any[]) {
      const oid = String(c.orderId);
      suppOpenCaseSet.add(oid);
      if (
        c.requestType === 'REFUND' &&
        ['PENDING', 'PROCESSING'].includes(
          String(c.refundStatus || '').toUpperCase(),
        )
      ) {
        suppPendingRefundSet.add(oid);
      }
    }

    const freezingFallbackMap = new Map<string, Date>();
    for (const h of freezeHistoryRows as any[]) {
      const oid = String(h.orderId);
      if (!freezingFallbackMap.has(oid) && h.timestamp) {
        freezingFallbackMap.set(oid, new Date(h.timestamp));
      }
    }
    const tastingPendingMap = new Map<string, number>();
    for (const a of tastingAllocRows as any[]) {
      const oid = String(a.orderId);
      tastingPendingMap.set(
        oid,
        (tastingPendingMap.get(oid) ?? 0) +
          Math.max(0, Number(a.pendingProductionBags ?? 0)),
      );
    }

    const readyToday: TodayPlanItem[] = [];
    const blockedToday: TodayPlanItem[] = [];
    const upcoming: TodayPlanItem[] = [];

    for (const order of foodOrders as any[]) {
      const oid = String(order.id);
      const totalAmt = Number(order.amountTotal ?? 0);
      const settled = roundMoney(foodRefundSettled.get(oid) ?? 0);
      const isPendingRefund = foodRefundPending.has(oid);
      const refundState: 'NONE' | 'PARTIAL' | 'FULL' =
        settled <= 0
          ? 'NONE'
          : totalAmt > 0 && settled + 0.005 >= totalAmt
            ? 'FULL'
            : 'PARTIAL';

      const readiness = evaluateFoodShippingReadiness(
        {
          type: order.type,
          status: order.status,
          isSelfUse: false,
          noShippingRequired: false,
          needsRefundReview:
            order.status === 'AFTERSALE' && order.aftersaleType === 'REFUND',
          isRefundProcessing: isPendingRefund,
          refundState,
          targetProductionDate: order.targetProductionDate ?? null,
          promisedShippingDate: order.promisedShippingDate ?? null,
          freezingSince: order.freezingSince ?? null,
          fallbackFreezingAt: freezingFallbackMap.get(oid) ?? null,
          pendingProductionBags: tastingPendingMap.get(oid) ?? 0,
        },
        now,
      );

      if (readiness.shippingReadiness === 'NOT_APPLICABLE') continue;

      const { netWeightG, totalBags, summary } = summarizeFoodItems(
        order.items ?? [],
        order.type === 'TASTING_PACK',
      );
      const box = recommendFoamBox(netWeightG);
      const addr = (order.shippingAddressSnapshot ?? {}) as Record<string, any>;
      const phone = String(addr.phone ?? order.customer?.phone ?? '');
      const addressKey = buildAddressMergeKey(order.addressId, addr);

      const item: TodayPlanItem = {
        orderId: oid,
        orderNo: order.orderNo || oid,
        orderType: order.type === 'TASTING_PACK' ? 'TASTING_PACK' : 'FRESH_FOOD',
        status: order.status,
        customerId: String(order.customerId),
        customerName: order.customer?.nickname ?? addr.recipientName ?? null,
        phoneLast4: phone ? phone.slice(-4) : null,
        city: extractCity(addr),
        dogName: order.dog?.name ?? null,
        itemsSummary: summary,
        totalBags,
        netWeightG,
        recommendedBox: box.boxName,
        overweightWarning: box.overweightWarning,
        expectedShippingDate: readiness.expectedShippingDate,
        shippingReadiness: readiness.shippingReadiness,
        shippingBlockReason: readiness.shippingBlockReason,
        isShippingOverdue: readiness.isShippingOverdue,
        shippingOverdueDays: readiness.shippingOverdueDays,
        needsPackingConfirm: readiness.needsPackingConfirm,
        hasPartialRefund: refundState === 'PARTIAL',
        refundAmount: settled,
        recentShippedWarning: recentCustomerIds.has(String(order.customerId)),
        mergeGroupKey: addressKey ? `${order.customerId}::${addressKey}` : null,
        adminRemark: order.adminRemark ?? null,
      };

      if (readiness.shippingReadiness === 'READY_TODAY') {
        readyToday.push(item);
      } else if (readiness.shippingReadiness === 'BLOCKED') {
        blockedToday.push(item);
      } else {
        upcoming.push(item);
      }
    }

    for (const order of supplementOrders as any[]) {
      const oid = String(order.id);
      const totalAmt = Number(order.amountTotal ?? 0);
      const onlineSettled =
        String(order.refundStatus ?? '').toUpperCase() === 'SUCCESS'
          ? Math.abs(Number(order.refundAmount ?? 0))
          : 0;
      const settled = roundMoney(
        onlineSettled + (suppOfflineSettled.get(oid) ?? 0),
      );
      const isPendingRefund =
        suppPendingRefundSet.has(oid) ||
        ['PENDING', 'PROCESSING'].includes(
          String(order.refundStatus ?? '').toUpperCase(),
        );
      const refundState: 'NONE' | 'PARTIAL' | 'FULL' =
        settled <= 0
          ? 'NONE'
          : totalAmt > 0 && settled + 0.005 >= totalAmt
            ? 'FULL'
            : 'PARTIAL';

      const items = Array.isArray(order.items) ? order.items : [];
      const unpacked = items.filter((it: any) => !it?.packedAt).length;

      const readiness = evaluateSupplementShippingReadiness(
        {
          status: order.status,
          hasOpenAftersale: suppOpenCaseSet.has(oid) || order.status === 'AFTERSALE',
          isRefundProcessing: isPendingRefund,
          refundState,
          packingDate: order.packingDate ?? null,
          paidAt: order.paidAt ?? null,
          cutoffTime: supplementCutoffTime,
          totalItemCount: items.length,
          unpackedItemCount: unpacked,
        },
        now,
      );

      if (readiness.shippingReadiness === 'NOT_APPLICABLE') continue;

      const addr = (order.shippingAddressSnapshot ?? {}) as Record<string, any>;
      const user = suppUserMap.get(String(order.userId));
      const phone = String(addr.phone ?? user?.phone ?? '');
      const itemsSummary = items
        .slice(0, 3)
        .map((it: any) => `${it.name || ''}${it.bags ? `×${it.bags}袋` : ''}`.trim())
        .filter(Boolean)
        .join(' + ');

      const item: TodayPlanItem = {
        orderId: oid,
        orderNo: order.orderNo,
        orderType: 'SUPPLEMENT',
        status: order.status,
        customerId: String(order.userId),
        customerName: user?.nickname ?? addr.recipientName ?? null,
        phoneLast4: phone ? phone.slice(-4) : null,
        city: extractCity(addr),
        dogName: order.dogName ?? null,
        itemsSummary:
          (itemsSummary || order.recipeName || '补剂分装') +
          (items.length > 3 ? ` 等${items.length}项` : ''),
        totalBags: Number(order.bagCount ?? 0),
        netWeightG: 0,
        recommendedBox: null,
        overweightWarning: false,
        expectedShippingDate: readiness.expectedShippingDate,
        shippingReadiness: readiness.shippingReadiness,
        shippingBlockReason: readiness.shippingBlockReason,
        isShippingOverdue: readiness.isShippingOverdue,
        shippingOverdueDays: readiness.shippingOverdueDays,
        needsPackingConfirm: readiness.needsPackingConfirm,
        hasPartialRefund: refundState === 'PARTIAL',
        refundAmount: settled,
        recentShippedWarning: recentCustomerIds.has(String(order.userId)),
        mergeGroupKey: null,
        adminRemark: order.remark ?? null,
      };

      if (readiness.shippingReadiness === 'READY_TODAY') {
        readyToday.push(item);
      } else if (readiness.shippingReadiness === 'BLOCKED') {
        blockedToday.push(item);
      } else {
        upcoming.push(item);
      }
    }

    // 建议合单分组（仅限今日可发的鲜食/试吃装，且同顾客同地址 ≥ 2 单）
    const groupMap = new Map<string, TodayPlanItem[]>();
    for (const item of readyToday) {
      if (item.orderType === 'SUPPLEMENT' || !item.mergeGroupKey) continue;
      const list = groupMap.get(item.mergeGroupKey) ?? [];
      list.push(item);
      groupMap.set(item.mergeGroupKey, list);
    }
    const mergeGroups: TodayPlanMergeGroup[] = [];
    for (const [key, list] of groupMap) {
      if (list.length < 2) continue;
      const totalNetWeightG = list.reduce((sum, x) => sum + x.netWeightG, 0);
      const box = recommendFoamBox(totalNetWeightG);
      mergeGroups.push({
        mergeGroupKey: key,
        customerId: list[0].customerId,
        customerName: list[0].customerName,
        city: list[0].city,
        phoneLast4: list[0].phoneLast4,
        orderIds: list.map((x) => x.orderId),
        orderNos: list.map((x) => x.orderNo),
        totalNetWeightG,
        recommendedBox: box.boxName,
        overweightWarning: box.overweightWarning,
      });
    }

    return {
      dateKey,
      generatedAt: now.toISOString(),
      summary: {
        readyTodayCount: readyToday.length,
        blockedTodayCount: blockedToday.length,
        upcomingCount: upcoming.length,
        mergeGroupCount: mergeGroups.length,
        overdueCount: readyToday.filter((i) => i.isShippingOverdue).length,
        partialRefundCount: readyToday.filter((i) => i.hasPartialRefund).length,
        needsPackingConfirmCount: readyToday.filter((i) => i.needsPackingConfirm)
          .length,
      },
      readyToday,
      blockedToday,
      upcoming,
      mergeGroups,
    };
  }

  // ==================== 2. 企业微信加密回调（5 秒内幂等落库） ====================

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
        `[ShippingAssistant] WeCom callback verify decrypt failed: ${(error as Error).message}`,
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
      this.logger.warn('[ShippingAssistant] WeCom callback signature mismatch');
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
        `[ShippingAssistant] WeCom callback decrypt failed: ${(error as Error).message}`,
      );
      return { ok: false };
    }

    const fromUserId = (extractXmlTag(decryptedXml, 'FromUserName') || '').trim();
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
        `[ShippingAssistant] Ignored message from unauthorized WeCom user: ${fromUserId}`,
      );
      return { ok: true, ignored: true };
    }

    if (msgType !== 'text' || !content) {
      return { ok: true, ignored: true };
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + DEFAULT_TTL_MINUTES * 60 * 1000);
    const dailyDateKey = TimezoneUtil.shanghaiDateKey(now);

    try {
      const created = await this.prisma.shippingAssistantInboxMessage.create({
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
        `[ShippingAssistant] Received WeCom message from ${fromUserId} (msgId=${msgId})`,
      );
      // 企业微信要求 5 秒内返回 success：落库后异步发即时回执，避免超时重推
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
      const hb = await this.prisma.shippingAssistantWorkerHeartbeat.findUnique({
        where: { id: 'singleton' },
      });
      const online =
        hb?.lastSeenAt &&
        now.getTime() - new Date(hb.lastSeenAt).getTime() <=
          WORKER_ONLINE_WINDOW_MS;
      const text = online
        ? '已收到你的消息，正在为你处理，请稍候。'
        : '已收到你的消息，但发货电脑当前不在线或已休眠。电脑重新上线后不会自动补跑过期指令，请上线后再确认。';
      await this.sendWecomText(text, toUser);
    } catch (error) {
      this.logger.warn(
        `[ShippingAssistant] Failed sending immediate receipt: ${(error as Error).message}`,
      );
    }
  }

  async sendWecomText(content: string, touser?: string): Promise<boolean> {
    const cfg = this.readWecomConfig();
    if (!cfg.corpId || !cfg.agentId || !cfg.secret) {
      this.logger.warn('[ShippingAssistant] WeCom send skipped: missing env config');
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
    if (data?.errcode !== 0) {
      this.logger.warn(
        `[ShippingAssistant] WeCom send failed: errcode=${data?.errcode} errmsg=${data?.errmsg}`,
      );
      return false;
    }
    return true;
  }

  private async getWecomAccessToken(
    cfg: WecomShippingEnvConfig,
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

  // ==================== 3. 每日待批复批次快照 ====================

  async createBatch(input: {
    planSnapshot: Record<string, unknown>;
    ttlMinutes?: number;
    note?: string | null;
    dateKey?: string;
  }) {
    const now = new Date();
    const dateKey = input.dateKey || TimezoneUtil.shanghaiDateKey(now);
    const ttl = Math.max(5, Math.min(240, Number(input.ttlMinutes ?? DEFAULT_TTL_MINUTES)));
    const expiresAt = new Date(now.getTime() + ttl * 60 * 1000);
    const stamp = `${now.getUTCHours()}${now.getUTCMinutes()}${now.getUTCSeconds()}-${Math.floor(Math.random() * 900 + 100)}`;
    const batchNo = `SHP-${dateKey.replace(/-/g, '')}-${stamp}`;

    return this.prisma.$transaction(async (tx) => {
      await tx.shippingAssistantBatch.updateMany({
        where: { dateKey, status: 'PENDING_CONFIRM' },
        data: { status: 'SUPERSEDED' },
      });
      return tx.shippingAssistantBatch.create({
        data: {
          batchNo,
          dateKey,
          status: 'PENDING_CONFIRM',
          planSnapshot: input.planSnapshot as any,
          excludedOrderIds: [],
          expiresAt,
          note: input.note ?? null,
        },
      });
    });
  }

  async getCurrentBatch(dateKey?: string, now: Date = new Date()) {
    const targetDate = dateKey || TimezoneUtil.shanghaiDateKey(now);
    await this.prisma.shippingAssistantBatch.updateMany({
      where: {
        dateKey: targetDate,
        status: 'PENDING_CONFIRM',
        expiresAt: { lt: now },
      },
      data: { status: 'EXPIRED' },
    });
    return this.prisma.shippingAssistantBatch.findFirst({
      where: { dateKey: targetDate, status: { not: 'SUPERSEDED' } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateBatch(
    id: string,
    input: {
      status?: string;
      excludedOrderIds?: string[];
      approvedBy?: string | null;
      inboxMessageId?: string | null;
      note?: string | null;
    },
  ) {
    const existing = await this.prisma.shippingAssistantBatch.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('发货批复批次不存在');

    const allowedStatuses = [
      'PENDING_CONFIRM',
      'APPROVED',
      'PARTIALLY_APPROVED',
      'CANCELLED',
      'EXPIRED',
      'SUPERSEDED',
      'EXECUTED',
    ];
    if (input.status && !allowedStatuses.includes(input.status)) {
      throw new BadRequestException(`不支持的批次状态: ${input.status}`);
    }
    const isApprove =
      input.status === 'APPROVED' || input.status === 'PARTIALLY_APPROVED';
    return this.prisma.shippingAssistantBatch.update({
      where: { id },
      data: {
        ...(input.status ? { status: input.status } : {}),
        ...(input.excludedOrderIds !== undefined
          ? { excludedOrderIds: input.excludedOrderIds }
          : {}),
        ...(isApprove ? { approvedAt: new Date() } : {}),
        ...(input.approvedBy !== undefined
          ? { approvedBy: input.approvedBy }
          : {}),
        ...(input.inboxMessageId !== undefined
          ? { inboxMessageId: input.inboxMessageId }
          : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
      },
    });
  }

  // ==================== 4. 本机监听心跳、互斥锁与消息认领 ====================

  async workerPoll(input: {
    workerId: string;
    hostName?: string | null;
    now?: Date;
  }) {
    const workerId = String(input.workerId || '').trim();
    if (!workerId) throw new BadRequestException('workerId 不能为空');
    const now = input.now ?? new Date();
    const todayKey = TimezoneUtil.shanghaiDateKey(now);

    // 1) 原子把过期 / 跨天的积压消息标为 EXPIRED，并合并发 1 条提醒（绝不自动补执行）
    const expiredResult =
      await this.prisma.shippingAssistantInboxMessage.updateMany({
        where: {
          status: 'PENDING',
          OR: [{ expiresAt: { lt: now } }, { dailyDateKey: { lt: todayKey } }],
        },
        data: { status: 'EXPIRED', handledAt: now },
      });
    if (expiredResult.count > 0) {
      void this.sendWecomText(
        `发货电脑已上线：检测到 ${expiredResult.count} 条已过期或跨天的历史消息，为防误下单已全部自动作废，不会自动执行。如需发货请重新发指令。`,
      ).catch(() => undefined);
    }

    // 2) 更新心跳并检查互斥锁（15 分钟租约自动释放）
    const claimResult = await this.prisma.$transaction(async (tx) => {
      const hb = await tx.shippingAssistantWorkerHeartbeat.upsert({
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
      if (lockActive && hb.activeLockHolder && hb.activeLockHolder !== workerId) {
        return { locked: true, message: null };
      }

      const nextMsg = await tx.shippingAssistantInboxMessage.findFirst({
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

      const claimed = await tx.shippingAssistantInboxMessage.update({
        where: { id: nextMsg.id },
        data: { status: 'PROCESSING' },
      });
      await tx.shippingAssistantWorkerHeartbeat.update({
        where: { id: 'singleton' },
        data: {
          activeLockHolder: workerId,
          activeLockMessageId: nextMsg.id,
          activeLockUntil: new Date(now.getTime() + WORKER_LOCK_LEASE_MS),
          activeRunReason: nextMsg.content.slice(0, 80),
        },
      });
      return { locked: false, message: claimed };
    });

    const currentBatch = await this.getCurrentBatch(todayKey, now);
    return {
      online: true,
      dateKey: todayKey,
      expiredCount: expiredResult.count,
      locked: claimResult.locked,
      message: claimResult.message,
      currentBatch,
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
    const existing = await this.prisma.shippingAssistantInboxMessage.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('收件箱消息不存在');

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.shippingAssistantInboxMessage.update({
        where: { id },
        data: {
          status: input.status,
          handledAt: now,
          conversationId: input.conversationId ?? null,
          replySummary: input.replySummary ?? null,
          errorMessage: input.errorMessage ?? null,
        },
      });
      const hb = await tx.shippingAssistantWorkerHeartbeat.findUnique({
        where: { id: 'singleton' },
      });
      if (
        hb &&
        (hb.activeLockMessageId === id ||
          (input.workerId && hb.activeLockHolder === input.workerId))
      ) {
        await tx.shippingAssistantWorkerHeartbeat.update({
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

  private async loadSupplementCutoffTime(): Promise<string> {
    const cfg = await this.prisma.supplementShopConfig.findUnique({
      where: { id: 'singleton' },
      select: { dailyCutoffTime: true },
    });
    return String(cfg?.dailyCutoffTime || '17:00').trim() || '17:00';
  }
}

// ==================== 本地纯函数 ====================

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function summarizeFoodItems(
  items: any[],
  isTasting: boolean,
): { netWeightG: number; totalBags: number; summary: string } {
  let netWeightG = 0;
  let totalBags = 0;
  const parts: string[] = [];
  for (const it of items) {
    netWeightG += Number(it?.quantityG ?? 0);
    const plan = Array.isArray(it?.packagePlan) ? it.packagePlan : [];
    if (plan.length > 0) {
      for (const p of plan) {
        totalBags += Number(p?.packageCount ?? 0);
      }
      parts.push(
        plan
          .map((p: any) => `${p.packageCount}袋×${p.packageSpecG}g`)
          .join('+'),
      );
    } else if (Number(it?.packageCount ?? 0) > 0) {
      totalBags += Number(it.packageCount);
      parts.push(`${it.packageCount}袋×${it.packageSpecG ?? 0}g`);
    }
  }
  const prefix = isTasting ? '试吃装 ' : '';
  return {
    netWeightG: Math.round(netWeightG),
    totalBags,
    summary: `${prefix}${parts.join(' / ') || `${Math.round(netWeightG)}g`}`.trim(),
  };
}

function extractCity(addr: Record<string, any>): string | null {
  const region = addr?.region;
  if (region && typeof region === 'object') {
    return (
      String(region.city || region.province || '').trim() || null
    );
  }
  return String(addr?.city || addr?.province || '').trim() || null;
}

function buildAddressMergeKey(
  addressId: string | null | undefined,
  addr: Record<string, any>,
): string | null {
  if (addressId) return `id:${addressId}`;
  const name = String(addr?.recipientName || '').trim();
  const phone = String(addr?.phone || '').trim();
  const detail = String(addr?.detail || addr?.address || '').trim();
  if (!name || !detail) return null;
  return `snap:${name}|${phone}|${detail}`;
}
