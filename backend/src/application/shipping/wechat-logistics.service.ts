import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  WechatService,
  type WechatWaybillGoodsDetail,
  type WechatWaybillPayload,
} from '../../infrastructure/wechat/wechat.service';
import { toCarrierCode } from './carrier-catalog';

const WECHAT_ONLINE_PAYMENT_METHODS = ['WECHAT_PAY', 'WECHAT'];
const DEFAULT_GOODS_IMAGE_URL =
  'https://img.sevenkitchen.cloud/share/share-default.png';
const WAYBILL_TOKEN_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_TRACE_TOKEN_CACHE_ENTRIES = 2000;
const MAX_GOODS_ITEMS = 5;

const VERIFIED_WECHAT_DELIVERY_IDS = new Set([
  'SF',
  'JD',
  'YTO',
  'ZTO',
  'STO',
  'YD',
  'EMS',
  'JTSD',
]);

export interface WechatLogisticsFollowPackageResult {
  trackingNumber: string;
  carrierCode: string;
  success: boolean;
  message: string;
}

export interface WechatLogisticsFollowResult {
  success: boolean;
  skipped?: boolean;
  message: string;
  packages: WechatLogisticsFollowPackageResult[];
}

export interface WechatLogisticsTokenResult {
  supported: boolean;
  waybillToken?: string;
  trackingNumber?: string;
  carrierCode?: string;
  reason?: string;
}

interface CachedWaybillToken {
  waybillToken: string;
  carrierCode: string;
  expiresAt: number;
}

export function isWechatOnlinePaymentMethod(
  paymentMethod?: string | null,
): boolean {
  return WECHAT_ONLINE_PAYMENT_METHODS.includes(
    String(paymentMethod || '').trim().toUpperCase(),
  );
}

function truncateCodePoints(input: string, maxLen: number): string {
  return Array.from(input).slice(0, maxLen).join('');
}

/**
 * 微信官方物流服务接入：
 *   1. 「物流消息」follow_waybill：发货时自动同步运单，微信在揽件/派送/签收节点自动推送服务通知；
 *   2. 「查询组件」trace_waybill：顾客点击「查看物流」时返回 waybill_token，拉起微信官方实时轨迹页。
 *
 * 仅对微信线上支付且具备微信支付单号（transaction_id）的订单生效；
 * 线下支付、人工代付、自用单及异常场景均安全降级，不影响主业务与发货。
 */
@Injectable()
export class WechatLogisticsService {
  private readonly logger = new Logger(WechatLogisticsService.name);
  private readonly traceTokenCache = new Map<string, CachedWaybillToken>();
  private readonly inFlightTraceRequests = new Map<
    string,
    Promise<WechatLogisticsTokenResult>
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly wechatService: WechatService,
  ) {}

  /**
   * 鲜食订单发货后同步「微信物流消息」（支持单包裹与一单拆多包）。
   */
  async followForFreshOrder(
    orderId: string,
  ): Promise<WechatLogisticsFollowResult> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        address: true,
        items: true,
      },
    });

    if (!order) {
      return {
        success: false,
        skipped: true,
        message: `订单不存在：${orderId}`,
        packages: [],
      };
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        success: true,
        skipped: true,
        message: '非微信支付订单，跳过微信物流消息同步',
        packages: [],
      };
    }

    if (order.paymentStatus && order.paymentStatus !== 'SUCCESS') {
      return {
        success: true,
        skipped: true,
        message: '订单不是支付成功状态，跳过微信物流消息同步',
        packages: [],
      };
    }

    const transId = String(order.transactionId || '').trim();
    if (!transId) {
      return {
        success: true,
        skipped: true,
        message: '订单缺少微信支付单号，跳过微信物流消息同步',
        packages: [],
      };
    }

    const packages = await this.resolveFreshOrderPackages(order);
    if (packages.length === 0) {
      return {
        success: true,
        skipped: true,
        message: '订单暂无运单号，跳过微信物流消息同步',
        packages: [],
      };
    }

    const appId = await this.resolvePaymentAppId();
    const openid = await this.resolvePayerOpenid(
      order.customerId,
      appId,
      order.customer?.wechatOpenid,
    );
    if (!openid) {
      return {
        success: true,
        skipped: true,
        message: '订单用户缺少微信 openid，跳过微信物流消息同步',
        packages: [],
      };
    }

    const receiverPhone = this.resolveFreshReceiverPhone(order);
    if (!receiverPhone) {
      return {
        success: true,
        skipped: true,
        message: '订单缺少收件人手机号，跳过微信物流消息同步',
        packages: [],
      };
    }

    const goodsList = this.buildFreshGoodsDetailList(order.items);
    const orderDetailPath = `pages/order-detail/index?id=${encodeURIComponent(order.id)}`;
    const senderPhone = this.getOptionalSenderPhone();

    const results: WechatLogisticsFollowPackageResult[] = [];
    for (const pkg of packages) {
      const payload = this.buildWaybillPayload({
        openid,
        transId,
        receiverPhone,
        senderPhone,
        trackingNumber: pkg.trackingNumber,
        carrierCode: pkg.carrierCode,
        goodsList,
        orderDetailPath,
      });

      try {
        await this.wechatService.followWaybill(payload, appId);
        this.logger.log(
          `[WechatLogistics] follow_waybill succeeded for fresh order ${order.id}, tracking ${pkg.trackingNumber}`,
        );
        results.push({
          trackingNumber: pkg.trackingNumber,
          carrierCode: pkg.carrierCode,
          success: true,
          message: '微信物流消息已同步',
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `[WechatLogistics] follow_waybill failed for fresh order ${order.id}, tracking ${pkg.trackingNumber}: ${message}`,
        );
        results.push({
          trackingNumber: pkg.trackingNumber,
          carrierCode: pkg.carrierCode,
          success: false,
          message,
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    const summary: WechatLogisticsFollowResult = {
      success: successCount === results.length,
      message:
        successCount === results.length
          ? '微信物流消息已同步'
          : `微信物流消息同步完成（成功 ${successCount}/${results.length}）`,
      packages: results,
    };

    await this.recordFreshFollowHistorySafely(order.id, order.status, summary);
    return summary;
  }

  /**
   * 补剂订单发货后同步「微信物流消息」。
   */
  async followForSupplementOrder(
    orderId: string,
  ): Promise<WechatLogisticsFollowResult> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: {
        user: true,
        items: true,
      },
    });

    if (!order) {
      return {
        success: false,
        skipped: true,
        message: `补剂订单不存在：${orderId}`,
        packages: [],
      };
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        success: true,
        skipped: true,
        message: '非微信支付订单，跳过微信物流消息同步',
        packages: [],
      };
    }

    if (order.paymentStatus && order.paymentStatus !== 'SUCCESS') {
      return {
        success: true,
        skipped: true,
        message: '订单不是支付成功状态，跳过微信物流消息同步',
        packages: [],
      };
    }

    const transId = String(order.transactionId || '').trim();
    if (!transId) {
      return {
        success: true,
        skipped: true,
        message: '补剂订单缺少微信支付单号，跳过微信物流消息同步',
        packages: [],
      };
    }

    const trackingNumber = String(order.trackingNumber || '').trim();
    if (!trackingNumber) {
      return {
        success: true,
        skipped: true,
        message: '补剂订单暂无运单号，跳过微信物流消息同步',
        packages: [],
      };
    }

    const appId = await this.resolvePaymentAppId();
    const openid = await this.resolvePayerOpenid(
      order.userId,
      appId,
      order.user?.wechatOpenid,
    );
    if (!openid) {
      return {
        success: true,
        skipped: true,
        message: '订单用户缺少微信 openid，跳过微信物流消息同步',
        packages: [],
      };
    }

    const receiverPhone = this.resolveSupplementReceiverPhone(order);
    if (!receiverPhone) {
      return {
        success: true,
        skipped: true,
        message: '补剂订单缺少收件人手机号，跳过微信物流消息同步',
        packages: [],
      };
    }

    const carrierCode = String(order.carrierCode || '').trim();
    const payload = this.buildWaybillPayload({
      openid,
      transId,
      receiverPhone,
      senderPhone: this.getOptionalSenderPhone(),
      trackingNumber,
      carrierCode,
      goodsList: this.buildSupplementGoodsDetailList(order.items),
      orderDetailPath: `pages/supplement-order-detail/index?orderId=${encodeURIComponent(order.id)}`,
    });

    try {
      await this.wechatService.followWaybill(payload, appId);
      this.logger.log(
        `[WechatLogistics] follow_waybill succeeded for supplement order ${order.id}, tracking ${trackingNumber}`,
      );
      return {
        success: true,
        message: '微信物流消息已同步',
        packages: [
          {
            trackingNumber,
            carrierCode,
            success: true,
            message: '微信物流消息已同步',
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `[WechatLogistics] follow_waybill failed for supplement order ${order.id}, tracking ${trackingNumber}: ${message}`,
      );
      return {
        success: false,
        message,
        packages: [
          {
            trackingNumber,
            carrierCode,
            success: false,
            message,
          },
        ],
      };
    }
  }

  /**
   * 顾客端获取鲜食订单「微信物流查询组件」waybill_token（支持拆包指定 trackingNumber 与强制刷新）。
   */
  async getTraceTokenForFreshOrder(
    orderId: string,
    customerId: string,
    requestedTrackingNumber?: string,
    options?: { forceRefresh?: boolean },
  ): Promise<WechatLogisticsTokenResult> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        address: true,
        items: true,
      },
    });

    if (!order || order.customerId !== customerId) {
      throw new NotFoundException('订单不存在或无权查看');
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        supported: false,
        reason: '该订单非微信线上支付，请复制运单号查询',
      };
    }

    const transId = String(order.transactionId || '').trim();
    if (!transId) {
      return {
        supported: false,
        reason: '该订单缺少微信支付单号，请复制运单号查询',
      };
    }

    const packages = await this.resolveFreshOrderPackages(order);
    const trimmedRequested = String(requestedTrackingNumber || '').trim();
    const target = trimmedRequested
      ? packages.find((pkg) => pkg.trackingNumber === trimmedRequested)
      : packages[0];

    if (!target) {
      return {
        supported: false,
        reason: trimmedRequested
          ? '未找到对应包裹运单号，请刷新后重试'
          : '该订单暂未录入运单号',
      };
    }

    const appId = await this.resolvePaymentAppId();
    const openid = await this.resolvePayerOpenid(
      order.customerId,
      appId,
      order.customer?.wechatOpenid,
    );
    if (!openid) {
      return {
        supported: false,
        trackingNumber: target.trackingNumber,
        carrierCode: target.carrierCode,
        reason: '当前账号未绑定微信，请复制运单号查询',
      };
    }

    const receiverPhone = this.resolveFreshReceiverPhone(order);
    if (!receiverPhone) {
      return {
        supported: false,
        trackingNumber: target.trackingNumber,
        carrierCode: target.carrierCode,
        reason: '订单缺少收件人手机号，请复制运单号查询',
      };
    }

    const deliveryId = this.normalizeExpressCompany(target.carrierCode) || '';
    const cacheKey = `fresh:${order.id}:${target.trackingNumber}:${deliveryId}:${receiverPhone.slice(-4)}`;
    return this.getOrFetchTraceToken(
      cacheKey,
      target.trackingNumber,
      target.carrierCode,
      Boolean(options?.forceRefresh),
      () =>
        this.wechatService.traceWaybill(
          this.buildWaybillPayload({
            openid,
            transId,
            receiverPhone,
            senderPhone: this.getOptionalSenderPhone(),
            trackingNumber: target.trackingNumber,
            carrierCode: target.carrierCode,
            goodsList: this.buildFreshGoodsDetailList(order.items),
            orderDetailPath: `pages/order-detail/index?id=${encodeURIComponent(order.id)}`,
          }),
          appId,
        ),
    );
  }

  /**
   * 顾客端获取补剂订单「微信物流查询组件」waybill_token。
   */
  async getTraceTokenForSupplementOrder(
    orderId: string,
    userId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<WechatLogisticsTokenResult> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: {
        user: true,
        items: true,
      },
    });

    if (!order || order.userId !== userId) {
      throw new NotFoundException('订单不存在或无权查看');
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        supported: false,
        reason: '该订单非微信线上支付，请复制运单号查询',
      };
    }

    const transId = String(order.transactionId || '').trim();
    if (!transId) {
      return {
        supported: false,
        reason: '该订单缺少微信支付单号，请复制运单号查询',
      };
    }

    const trackingNumber = String(order.trackingNumber || '').trim();
    if (!trackingNumber) {
      return {
        supported: false,
        reason: '该订单暂未录入运单号',
      };
    }

    const carrierCode = String(order.carrierCode || '').trim();
    const appId = await this.resolvePaymentAppId();
    const openid = await this.resolvePayerOpenid(
      order.userId,
      appId,
      order.user?.wechatOpenid,
    );
    if (!openid) {
      return {
        supported: false,
        trackingNumber,
        carrierCode,
        reason: '当前账号未绑定微信，请复制运单号查询',
      };
    }

    const receiverPhone = this.resolveSupplementReceiverPhone(order);
    if (!receiverPhone) {
      return {
        supported: false,
        trackingNumber,
        carrierCode,
        reason: '订单缺少收件人手机号，请复制运单号查询',
      };
    }

    const deliveryId = this.normalizeExpressCompany(carrierCode) || '';
    const cacheKey = `supplement:${order.id}:${trackingNumber}:${deliveryId}:${receiverPhone.slice(-4)}`;
    return this.getOrFetchTraceToken(
      cacheKey,
      trackingNumber,
      carrierCode,
      Boolean(options?.forceRefresh),
      () =>
        this.wechatService.traceWaybill(
          this.buildWaybillPayload({
            openid,
            transId,
            receiverPhone,
            senderPhone: this.getOptionalSenderPhone(),
            trackingNumber,
            carrierCode,
            goodsList: this.buildSupplementGoodsDetailList(order.items),
            orderDetailPath: `pages/supplement-order-detail/index?orderId=${encodeURIComponent(order.id)}`,
          }),
          appId,
        ),
    );
  }

  private async getOrFetchTraceToken(
    cacheKey: string,
    trackingNumber: string,
    carrierCode: string,
    forceRefresh: boolean,
    fetcher: () => Promise<{ waybill_token?: string }>,
  ): Promise<WechatLogisticsTokenResult> {
    if (forceRefresh) {
      this.traceTokenCache.delete(cacheKey);
    } else {
      const cached = this.traceTokenCache.get(cacheKey);
      if (cached) {
        if (cached.expiresAt > Date.now()) {
          return {
            supported: true,
            waybillToken: cached.waybillToken,
            trackingNumber,
            carrierCode: cached.carrierCode,
          };
        }
        this.traceTokenCache.delete(cacheKey);
      }
    }

    const inFlight = this.inFlightTraceRequests.get(cacheKey);
    if (inFlight && !forceRefresh) {
      return inFlight;
    }

    let promise!: Promise<WechatLogisticsTokenResult>;
    promise = (async (): Promise<WechatLogisticsTokenResult> => {
      try {
        const res = await fetcher();
        const waybillToken = String(res?.waybill_token || '').trim();
        if (!waybillToken) {
          throw new Error('微信未返回物流查询凭证');
        }
        this.setCachedTraceToken(cacheKey, {
          waybillToken,
          carrierCode,
          expiresAt: Date.now() + WAYBILL_TOKEN_CACHE_TTL_MS,
        });
        return {
          supported: true,
          waybillToken,
          trackingNumber,
          carrierCode,
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `[WechatLogistics] trace_waybill failed (${cacheKey}): ${message}`,
        );
        return {
          supported: false,
          trackingNumber,
          carrierCode,
          reason: '暂时无法加载微信官方物流轨迹，请复制运单号查询',
        };
      } finally {
        if (this.inFlightTraceRequests.get(cacheKey) === promise) {
          this.inFlightTraceRequests.delete(cacheKey);
        }
      }
    })();

    this.inFlightTraceRequests.set(cacheKey, promise);
    return promise;
  }

  private setCachedTraceToken(key: string, value: CachedWaybillToken): void {
    const now = Date.now();
    if (this.traceTokenCache.size >= MAX_TRACE_TOKEN_CACHE_ENTRIES) {
      for (const [entryKey, entry] of this.traceTokenCache.entries()) {
        if (entry.expiresAt <= now) {
          this.traceTokenCache.delete(entryKey);
        }
      }
      while (this.traceTokenCache.size >= MAX_TRACE_TOKEN_CACHE_ENTRIES) {
        const oldestKey = this.traceTokenCache.keys().next().value;
        if (!oldestKey) break;
        this.traceTokenCache.delete(oldestKey);
      }
    }
    this.traceTokenCache.set(key, value);
  }

  private async recordFreshFollowHistorySafely(
    orderId: string,
    status: string,
    summary: WechatLogisticsFollowResult,
  ): Promise<void> {
    try {
      await this.prisma.orderStatusHistory?.create?.({
        data: {
          id: randomUUID(),
          orderId,
          fromStatus: status as any,
          toStatus: status as any,
          actor: 'system',
          actorId: null,
          metadata: {
            event: 'WECHAT_LOGISTICS_FOLLOW',
            success: summary.success,
            skipped: Boolean(summary.skipped),
            message: summary.message,
            packages: summary.packages,
          } as any,
        },
      });
    } catch (error) {
      this.logger.warn(
        `[WechatLogistics] Failed to append follow history for order ${orderId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async resolveFreshOrderPackages(order: {
    id: string;
    trackingNumber?: string | null;
    carrierCode?: string | null;
  }): Promise<Array<{ trackingNumber: string; carrierCode: string }>> {
    const shipmentPackages = await this.prisma.orderShipmentPackage.findMany({
      where: {
        shipment: {
          cancelledAt: null,
          orders: { some: { orderId: order.id } },
        },
        items: { some: { orderId: order.id } },
      },
      orderBy: { sortOrder: 'asc' },
      select: { carrierCode: true, trackingNumber: true },
    });

    const resolved: Array<{ trackingNumber: string; carrierCode: string }> = [];
    const seen = new Set<string>();
    for (const pkg of shipmentPackages) {
      const tracking = String(pkg.trackingNumber || '').trim();
      if (!tracking || seen.has(tracking)) continue;
      seen.add(tracking);
      resolved.push({
        trackingNumber: tracking,
        carrierCode: String(pkg.carrierCode || '').trim(),
      });
    }

    if (resolved.length > 0) {
      return resolved;
    }

    const fallbackTracking = String(order.trackingNumber || '').trim();
    if (!fallbackTracking) return [];
    return [
      {
        trackingNumber: fallbackTracking,
        carrierCode: String(order.carrierCode || '').trim(),
      },
    ];
  }

  private async resolvePaymentAppId(): Promise<string | undefined> {
    const paymentConfig = await this.prisma.paymentConfig?.findUnique?.({
      where: { id: 'singleton' },
      select: { appId: true },
    });
    return paymentConfig?.appId?.trim() || undefined;
  }

  private async resolvePayerOpenid(
    userId: string,
    appId?: string,
    legacyOpenid?: string | null,
  ): Promise<string | null> {
    if (appId) {
      const identity = await this.prisma.userWechatIdentity.findFirst({
        where: { userId, appId },
        orderBy: { lastLoginAt: 'desc' },
        select: { openid: true },
      });
      if (identity?.openid) {
        return identity.openid;
      }
      if (legacyOpenid?.trim()) {
        this.logger.warn(
          `[WechatLogistics] Falling back to legacy wechatOpenid for user ${userId} (payment appId=${appId})`,
        );
      }
    }
    return legacyOpenid?.trim() || null;
  }

  private resolveFreshReceiverPhone(order: {
    address?: { phone?: string | null } | null;
    shippingAddressSnapshot?: unknown;
    customer?: { phone?: string | null } | null;
  }): string | null {
    const snapshot =
      order.shippingAddressSnapshot &&
      typeof order.shippingAddressSnapshot === 'object'
        ? (order.shippingAddressSnapshot as Record<string, unknown>)
        : {};
    const raw =
      order.address?.phone ||
      (typeof snapshot.phone === 'string' ? snapshot.phone : null) ||
      (typeof snapshot.receiverPhone === 'string'
        ? snapshot.receiverPhone
        : null) ||
      order.customer?.phone ||
      null;
    return this.normalizePhone(raw);
  }

  private resolveSupplementReceiverPhone(order: {
    shippingAddressSnapshot?: unknown;
    user?: { phone?: string | null } | null;
  }): string | null {
    const snapshot =
      order.shippingAddressSnapshot &&
      typeof order.shippingAddressSnapshot === 'object'
        ? (order.shippingAddressSnapshot as Record<string, unknown>)
        : {};
    const raw =
      (typeof snapshot.phone === 'string' ? snapshot.phone : null) ||
      (typeof snapshot.receiverPhone === 'string'
        ? snapshot.receiverPhone
        : null) ||
      order.user?.phone ||
      null;
    return this.normalizePhone(raw);
  }

  private normalizePhone(raw?: string | null): string | null {
    const cleaned = String(raw || '').replace(/[\s-]/g, '').trim();
    return cleaned || null;
  }

  private getOptionalSenderPhone(): string | undefined {
    const phone = this.normalizePhone(process.env.WECHAT_LOGISTICS_SENDER_PHONE);
    return phone || undefined;
  }

  private buildWaybillPayload(input: {
    openid: string;
    transId: string;
    receiverPhone: string;
    senderPhone?: string;
    trackingNumber: string;
    carrierCode?: string;
    goodsList: WechatWaybillGoodsDetail[];
    orderDetailPath: string;
  }): WechatWaybillPayload {
    const deliveryId = this.normalizeExpressCompany(input.carrierCode);
    return {
      openid: input.openid,
      ...(input.senderPhone ? { sender_phone: input.senderPhone } : {}),
      receiver_phone: input.receiverPhone,
      ...(deliveryId ? { delivery_id: deliveryId } : {}),
      waybill_id: input.trackingNumber,
      goods_info: {
        detail_list: input.goodsList,
      },
      trans_id: input.transId,
      order_detail_path: input.orderDetailPath,
    };
  }

  private buildFreshGoodsDetailList(
    items: Array<{ recipeSnapshot?: unknown; packageCount?: number | null }>,
  ): WechatWaybillGoodsDetail[] {
    const details: WechatWaybillGoodsDetail[] = [];

    for (const item of items.slice(0, MAX_GOODS_ITEMS)) {
      const snapshot =
        item.recipeSnapshot && typeof item.recipeSnapshot === 'object'
          ? (item.recipeSnapshot as Record<string, unknown>)
          : {};
      const nestedRecipe =
        snapshot.recipe && typeof snapshot.recipe === 'object'
          ? (snapshot.recipe as Record<string, unknown>)
          : {};
      const nameCandidate = [
        snapshot.name,
        snapshot.title,
        snapshot.recipeName,
        nestedRecipe.name,
      ].find((v) => typeof v === 'string' && v.trim());

      const coverCandidate = [
        snapshot.coverImageUrl,
        nestedRecipe.coverImageUrl,
      ].find((v) => typeof v === 'string' && v.trim());

      const goodsName = truncateCodePoints(
        String(nameCandidate || '赛文的食堂鲜食').trim(),
        40,
      );
      const count = Number(item.packageCount || 0);
      details.push({
        goods_name: goodsName,
        goods_img_url: this.normalizeGoodsImgUrl(
          typeof coverCandidate === 'string' ? coverCandidate : null,
        ),
        ...(count > 0 ? { goods_desc: `共 ${count} 袋` } : {}),
      });
    }

    if (details.length === 0) {
      details.push({
        goods_name: '赛文的食堂鲜食订单',
        goods_img_url: DEFAULT_GOODS_IMAGE_URL,
      });
    }

    return details;
  }

  private buildSupplementGoodsDetailList(
    items: Array<{ name?: string | null; bags?: number | null }>,
  ): WechatWaybillGoodsDetail[] {
    const details: WechatWaybillGoodsDetail[] = [];

    for (const item of items.slice(0, MAX_GOODS_ITEMS)) {
      const goodsName = truncateCodePoints(String(item.name || '').trim(), 40);
      if (!goodsName) continue;
      const bags = Number(item.bags || 0);
      details.push({
        goods_name: goodsName,
        goods_img_url: DEFAULT_GOODS_IMAGE_URL,
        ...(bags > 0 ? { goods_desc: `分装 ${bags} 袋` } : {}),
      });
    }

    if (details.length === 0) {
      details.push({
        goods_name: '赛文的食堂定制补剂',
        goods_img_url: DEFAULT_GOODS_IMAGE_URL,
      });
    }

    return details;
  }

  normalizeGoodsImgUrl(raw?: string | null): string {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return DEFAULT_GOODS_IMAGE_URL;

    let candidate = trimmed;
    if (candidate.startsWith('/')) {
      const publicBase = (
        process.env.API_PUBLIC_BASE_URL || 'https://api.sevenkitchen.cloud'
      ).replace(/\/+$/, '');
      candidate = `${publicBase}${candidate}`;
    } else if (candidate.startsWith('http://img.sevenkitchen.cloud/')) {
      candidate = candidate.replace('http://', 'https://');
    }

    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:') {
        return DEFAULT_GOODS_IMAGE_URL;
      }
      if (
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.port
      ) {
        return DEFAULT_GOODS_IMAGE_URL;
      }
      return parsed.toString();
    } catch {
      return DEFAULT_GOODS_IMAGE_URL;
    }
  }

  /**
   * 复用统一承运商词典转为微信官方运力 ID；
   * 未知承运商（含 POSTB/邮政包裹 等在不同微信接口中编码不一致的运力）返回 undefined，
   * 让微信根据运单号自动识别，避免传原中文名称导致接口报错。
   */
  normalizeExpressCompany(carrierCode?: string | null): string | undefined {
    const normalized = String(carrierCode || '').trim();
    if (!normalized) return undefined;

    const canonical = toCarrierCode(normalized);
    if (canonical) {
      return VERIFIED_WECHAT_DELIVERY_IDS.has(canonical)
        ? canonical
        : undefined;
    }

    const upper = normalized.replace(/\s+/g, '').toUpperCase();
    if (
      normalized.startsWith('极兔') ||
      upper === 'JT' ||
      upper === 'JTSD'
    ) {
      return 'JTSD';
    }

    return VERIFIED_WECHAT_DELIVERY_IDS.has(upper) ? upper : undefined;
  }
}
