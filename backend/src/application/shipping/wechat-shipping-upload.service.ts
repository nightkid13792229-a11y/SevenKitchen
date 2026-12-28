import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  WechatService,
  WechatShippingInfoPayload,
} from '../../infrastructure/wechat/wechat.service';
import { WechatLogisticsService } from './wechat-logistics.service';

export interface WechatShippingUploadResult {
  success: boolean;
  skipped?: boolean;
  message: string;
  response?: unknown;
}

export interface WechatSpecialShippingReportResult {
  success: boolean;
  skipped?: boolean;
  message: string;
  response?: unknown;
}

export interface WechatShippingOrderStatusResult {
  success: boolean;
  skipped?: boolean;
  message: string;
  orderState?: 1 | 2 | 3 | 4 | 5;
  orderStateLabel?: string;
  inComplaint?: boolean;
  response?: unknown;
}

export const WECHAT_ORDER_STATE_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: '待发货',
  2: '已发货',
  3: '确认收货',
  4: '交易完成',
  5: '已退款',
};

const WECHAT_ONLINE_PAYMENT_METHODS = ['WECHAT_PAY', 'WECHAT'];

function isWechatOnlinePaymentMethod(
  paymentMethod?: string | null,
): boolean {
  return WECHAT_ONLINE_PAYMENT_METHODS.includes(
    String(paymentMethod || '').trim().toUpperCase(),
  );
}

export interface WechatShippingUploadCandidate {
  orderId: string;
  status: string;
  paymentStatus: string | null;
  transactionId: string | null;
  trackingNumber: string | null;
  carrierCode: string | null;
  shippedAt: string | null;
  customerName: string | null;
  customerPhone: string | null;
  lastUploadAt: string | null;
  lastSuccess: boolean | null;
  lastSkipped: boolean | null;
  lastMessage: string | null;
  reason: 'NO_UPLOAD_RECORD' | 'UPLOAD_FAILED' | 'UPLOAD_SKIPPED';
}

export interface WechatShippingUploadPendingSummary {
  pendingCount: number;
  candidates: WechatShippingUploadCandidate[];
}

export interface WechatShippingBatchUploadResult {
  total: number;
  success: number;
  failed: number;
  skipped: number;
  results: Array<{
    orderId: string;
    success: boolean;
    skipped?: boolean;
    message: string;
  }>;
}

@Injectable()
export class WechatShippingUploadService {
  private readonly logger = new Logger(WechatShippingUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wechatService: WechatService,
    @Optional()
    private readonly wechatLogisticsService?: WechatLogisticsService,
  ) {}

  async uploadForOrder(orderId: string): Promise<WechatShippingUploadResult> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        address: true,
        items: true,
      },
    });

    if (!order) {
      // 鲜食单表里没有 → 可能是补剂单（2026-11-11）：
      // 补剂发货以前从来没有上报过微信，顾客的货款会一直压在「待发货」。
      return this.uploadForSupplementOrder(orderId);
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        success: true,
        skipped: true,
        message: '非微信支付订单，无需上传微信发货信息',
      };
    }

    if (!order.trackingNumber || !order.carrierCode) {
      return {
        success: false,
        skipped: true,
        message: '订单缺少物流单号或物流公司，无法上传微信发货信息',
      };
    }

    const paymentConfig = await this.prisma.paymentConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
      select: {
        appId: true,
        mchId: true,
      },
    });

    if (!paymentConfig.mchId) {
      return {
        success: false,
        skipped: true,
        message: '后台支付配置缺少微信支付商户号，无法上传微信发货信息',
      };
    }

    const payerOpenid = await this.resolveShippingPayerOpenid(
      order.customerId,
      paymentConfig.appId,
      order.customer.wechatOpenid,
    );
    if (!payerOpenid) {
      return {
        success: false,
        skipped: true,
        message: '订单用户缺少微信 openid，无法上传微信发货信息',
      };
    }

    // 合并 / 拆包：一张订单可能落在多个包裹里（2026-11-07）。
    // 微信按支付单上报，所以每张订单各报一次，只报**这单实际所在的包裹** ——
    // 不能把整票的单号都塞给它，否则顾客会看到没装他东西的包裹。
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

    const shippingList =
      shipmentPackages.length > 0
        ? shipmentPackages.map((pkg) => ({
            tracking_no: pkg.trackingNumber,
            express_company: this.normalizeExpressCompany(pkg.carrierCode),
            item_desc: this.buildItemDesc(order.items),
            contact: this.buildContact(order.address?.phone),
          }))
        : [
            {
              tracking_no: order.trackingNumber,
              express_company: this.normalizeExpressCompany(order.carrierCode),
              item_desc: this.buildItemDesc(order.items),
              contact: this.buildContact(order.address?.phone),
            },
          ];

    const outTradeNo = this.toOutTradeNo(order.id);
    const payload: WechatShippingInfoPayload = {
      order_key: order.transactionId
        ? {
            order_number_type: 2,
            mchid: paymentConfig.mchId,
            transaction_id: order.transactionId,
          }
        : {
            order_number_type: 1,
            mchid: paymentConfig.mchId,
            out_trade_no: outTradeNo,
          },
      logistics_type: 1,
      // 多个包裹 = 分拆发货；单个包裹仍是统一发货
      delivery_mode: shippingList.length > 1 ? 2 : 1,
      is_all_delivered: true,
      shipping_list: shippingList,
      upload_time: this.formatWechatTimestamp(new Date()),
      payer: {
        openid: payerOpenid,
      },
    };

    const response = await this.wechatService.uploadShippingInfo(
      payload,
      paymentConfig.appId || undefined,
    );

    this.logger.log(
      `Uploaded WeChat shipping info for order ${order.id}, tracking ${order.trackingNumber}`,
    );

    // 同步微信官方「物流消息」订阅（揽件/派送/签收自动推送），失败不影响发货上报结果
    await this.triggerFollowLogisticsSafely('fresh', order.id);

    return {
      success: true,
      message: '微信发货信息已上传',
      response,
    };
  }

  /**
   * 补剂订单的微信发货信息上报（2026-11-11）。
   *
   * 与鲜食同一套规则，差别只有四处：
   *   · 表是 `supplement_order`，收货信息在下单快照里（没有 address 关系）；
   *   · 商户单号是**订单号**（下单支付时用的就是 orderNo，不是 id 去横线）；
   *   · 商品名取补剂行上的 `name`；
   *   · 补剂没有合并/拆包包裹，永远按一个包裹上报。
   */
  async uploadForSupplementOrder(
    orderId: string,
  ): Promise<WechatShippingUploadResult> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { user: true, items: true },
    });

    if (!order) {
      return {
        success: false,
        skipped: true,
        message: `订单不存在：${orderId}`,
      };
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        success: true,
        skipped: true,
        message: '非微信支付订单，无需上传微信发货信息',
      };
    }

    if (order.paymentStatus && order.paymentStatus !== 'SUCCESS') {
      return {
        success: true,
        skipped: true,
        message: '订单不是支付成功状态，无需上传微信发货信息',
      };
    }

    if (!order.trackingNumber || !order.carrierCode) {
      return {
        success: false,
        skipped: true,
        message: '订单缺少物流单号或物流公司，无法上传微信发货信息',
      };
    }

    const paymentConfig = await this.prisma.paymentConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
      select: { appId: true, mchId: true },
    });

    if (!paymentConfig.mchId) {
      return {
        success: false,
        skipped: true,
        message: '后台支付配置缺少微信支付商户号，无法上传微信发货信息',
      };
    }

    const payerOpenid = await this.resolveShippingPayerOpenid(
      order.userId,
      paymentConfig.appId,
      order.user?.wechatOpenid,
    );
    if (!payerOpenid) {
      return {
        success: false,
        skipped: true,
        message: '订单用户缺少微信 openid，无法上传微信发货信息',
      };
    }

    const snapshot = (order.shippingAddressSnapshot ?? {}) as Record<
      string,
      any
    >;

    /**
     * 收件电话：快照优先，老数据没存就退回账号手机号。
     * 微信规定「顺丰」必须有联系方式，没有就直接说明原因跳过，
     * 别让一条脏数据把发货接口带崩。
     */
    const contactPhone =
      snapshot.phone || snapshot.receiverPhone || order.user?.phone || null;
    const isSfCarrier = this.normalizeExpressCompany(order.carrierCode) === 'SF';
    if (isSfCarrier && !contactPhone) {
      return {
        success: false,
        skipped: true,
        message: '顺丰单缺少收件电话，无法上传微信发货信息',
      };
    }

    const payload: WechatShippingInfoPayload = {
      order_key: order.transactionId
        ? {
            order_number_type: 2,
            mchid: paymentConfig.mchId,
            transaction_id: order.transactionId,
          }
        : {
            order_number_type: 1,
            mchid: paymentConfig.mchId,
            // 补剂下单支付用的就是订单号（wechat-payment.service: createSupplementJsapiPayment）
            out_trade_no: order.orderNo,
          },
      logistics_type: 1,
      delivery_mode: 1,
      is_all_delivered: true,
      shipping_list: [
        {
          tracking_no: order.trackingNumber,
          express_company: this.normalizeExpressCompany(order.carrierCode),
          item_desc: this.buildSupplementItemDesc(order.items),
          contact: this.buildContact(contactPhone),
        },
      ],
      upload_time: this.formatWechatTimestamp(new Date()),
      payer: { openid: payerOpenid },
    };

    const response = await this.wechatService.uploadShippingInfo(
      payload,
      paymentConfig.appId || undefined,
    );

    this.logger.log(
      `Uploaded WeChat shipping info for supplement order ${order.id}, tracking ${order.trackingNumber}`,
    );

    // 同步微信官方「物流消息」订阅（揽件/派送/签收自动推送），失败不影响发货上报结果
    await this.triggerFollowLogisticsSafely('supplement', order.id);

    return {
      success: true,
      message: '微信发货信息已上传',
      response,
    };
  }

  private async triggerFollowLogisticsSafely(
    kind: 'fresh' | 'supplement',
    orderId: string,
  ): Promise<void> {
    if (!this.wechatLogisticsService) return;
    try {
      if (kind === 'fresh') {
        await this.wechatLogisticsService.followForFreshOrder(orderId);
      } else {
        await this.wechatLogisticsService.followForSupplementOrder(orderId);
      }
    } catch (error) {
      this.logger.warn(
        `[WeChatShipping] Failed to follow WeChat logistics for ${kind} order ${orderId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 补剂单的商品描述：取补剂行的名字，微信那边只当摘要用 */
  private buildSupplementItemDesc(
    items: Array<{ name?: string | null }> | undefined,
  ) {
    const names = (items || [])
      .map((item) => (item?.name || '').trim())
      .filter(Boolean)
      .filter((name, index, all) => all.indexOf(name) === index);

    const desc =
      names.length > 0 ? `补剂 · ${names.join('、')}` : 'Setar赛文的食堂 补剂订单';
    return desc.slice(0, 120);
  }

  /**
   * 定制食谱：交付后按「虚拟商品」上报微信发货信息（2026-10-30）。
   *
   * 为什么不是快递：定制单交付的是电子食谱 / 采购清单 / 营养报告，
   * 没有物流单号；微信侧对应 `logistics_type=3`（虚拟商品）。
   * 不上报的话，微信会把货款一直冻在「待发货」。
   *
   * 幂等：成功后在订单上记 `wechatShippingUploadedAt`，重复交付不再上报
   * （微信每笔支付单只允许一次重新发货）。
   */
  async uploadVirtualForCustomRecipeOrder(
    orderId: string,
  ): Promise<WechatShippingUploadResult> {
    const order = await this.prisma.customRecipeOrder.findUnique({
      where: { id: orderId },
      include: { customer: true },
    });

    if (!order) {
      return {
        success: false,
        skipped: true,
        message: `定制订单不存在：${orderId}`,
      };
    }

    if (order.wechatShippingUploadedAt) {
      return {
        success: true,
        skipped: true,
        message: '微信虚拟发货信息已上传，无需重复',
      };
    }

    if ((order as any).isSelfUse || order.paymentChannel === 'SELF_USE') {
      return {
        success: true,
        skipped: true,
        message: '内部自用单无需上报虚拟发货',
      };
    }

    const paidOnline =
      order.paymentChannel === 'WECHAT_ONLINE' ||
      (order.paymentChannel == null && Boolean(order.paymentTransactionId));
    if (!paidOnline) {
      return {
        success: true,
        skipped: true,
        message: '非微信在线支付订单，无需上报虚拟发货',
      };
    }

    if (!order.paymentTransactionId) {
      return {
        success: false,
        skipped: true,
        message: '订单缺少微信支付交易号，无法上报虚拟发货',
      };
    }

    if (
      order.status !== 'DELIVERED' &&
      order.status !== 'COMPLETED'
    ) {
      return {
        success: false,
        skipped: true,
        message: '订单尚未交付，不能上报虚拟发货',
      };
    }

    const paymentConfig = await this.prisma.paymentConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
      select: { appId: true, mchId: true },
    });
    if (!paymentConfig.mchId) {
      return {
        success: false,
        skipped: true,
        message: '后台支付配置缺少微信支付商户号，无法上报虚拟发货',
      };
    }

    const payerOpenid = await this.resolveShippingPayerOpenid(
      order.customerId,
      paymentConfig.appId,
      order.customer.wechatOpenid,
    );
    if (!payerOpenid) {
      return {
        success: false,
        skipped: true,
        message: '订单用户缺少微信 openid，无法上报虚拟发货',
      };
    }

    const payload: WechatShippingInfoPayload = {
      order_key: {
        order_number_type: 2,
        mchid: paymentConfig.mchId,
        transaction_id: order.paymentTransactionId,
      },
      // 3 = 虚拟商品（无实体配送）
      logistics_type: 3,
      delivery_mode: 1,
      is_all_delivered: true,
      shipping_list: [
        {
          item_desc: '定制食谱',
        },
      ],
      upload_time: this.formatWechatTimestamp(new Date()),
      payer: { openid: payerOpenid },
    };

    const response = await this.wechatService.uploadShippingInfo(
      payload,
      paymentConfig.appId || undefined,
    );

    await this.prisma.customRecipeOrder.update({
      where: { id: order.id },
      data: { wechatShippingUploadedAt: new Date() },
    });

    this.logger.log(
      `Uploaded WeChat virtual shipping info for custom recipe order ${order.id}`,
    );

    return {
      success: true,
      message: '微信虚拟发货信息已上传',
      response,
    };
  }

  async queryShippingOrderStatus(
    orderId: string,
  ): Promise<WechatShippingOrderStatusResult> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        paymentMethod: true,
        paymentStatus: true,
        transactionId: true,
      },
    });

    if (!order) {
      return {
        success: false,
        skipped: true,
        message: `订单不存在：${orderId}`,
      };
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        success: true,
        skipped: true,
        message: '非微信支付订单，无需查询微信发货订单状态',
      };
    }

    if (order.paymentStatus !== 'SUCCESS') {
      return {
        success: true,
        skipped: true,
        message: '订单尚未完成微信支付，无需查询微信发货订单状态',
      };
    }

    const paymentConfig = await this.prisma.paymentConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
      select: {
        appId: true,
        mchId: true,
      },
    });

    if (!paymentConfig.mchId) {
      return {
        success: false,
        skipped: true,
        message: '后台支付配置缺少微信支付商户号，无法查询微信发货订单状态',
      };
    }

    const response = await this.wechatService.getShippingOrder(
      order.transactionId
        ? {
            transactionId: order.transactionId,
            merchantId: paymentConfig.mchId,
          }
        : {
            merchantId: paymentConfig.mchId,
            merchantTradeNo: this.toOutTradeNo(order.id),
          },
      paymentConfig.appId || undefined,
    );
    const orderState = response.order?.order_state;

    if (orderState == null) {
      return {
        success: false,
        skipped: false,
        message: '微信发货订单状态响应缺少订单状态',
        response,
      };
    }

    return {
      success: true,
      message: '微信发货订单状态已查询',
      orderState,
      orderStateLabel: orderState
        ? WECHAT_ORDER_STATE_LABELS[orderState]
        : undefined,
      inComplaint: response.order?.in_complaint,
      response,
    };
  }

  async reportSpecialOrderForOrder(
    orderId: string,
    actor: 'customer' | 'staff' | 'admin' | 'system' = 'system',
    actorId?: string | null,
  ): Promise<WechatSpecialShippingReportResult> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
      },
    });

    if (!order) {
      return {
        success: false,
        skipped: true,
        message: `订单不存在：${orderId}`,
      };
    }

    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      return {
        success: true,
        skipped: true,
        message: '非微信支付订单，无需报备微信未发货信息',
      };
    }

    if (order.paymentStatus !== 'SUCCESS' || !order.paidAt) {
      return {
        success: true,
        skipped: true,
        message: '订单尚未完成微信支付，无需报备微信未发货信息',
      };
    }

    if (['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(order.status)) {
      return {
        success: true,
        skipped: true,
        message: '订单已发货、已完成或已取消，无需报备未发货信息',
      };
    }

    const latestSuccess = await this.prisma.orderStatusHistory.findFirst({
      where: {
        orderId: order.id,
        metadata: { path: ['event'], equals: 'WECHAT_SPECIAL_SHIPPING_REPORT' },
      },
      orderBy: { timestamp: 'desc' },
      select: { metadata: true },
    });
    const latestMetadata =
      latestSuccess?.metadata && typeof latestSuccess.metadata === 'object'
        ? (latestSuccess.metadata as Record<string, unknown>)
        : null;
    if (latestMetadata?.success === true && latestMetadata?.skipped !== true) {
      return {
        success: true,
        skipped: true,
        message: '微信未发货报备已完成，无需重复报备',
      };
    }

    const paymentConfig = await this.prisma.paymentConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
      select: {
        appId: true,
      },
    });

    const delayTo = this.resolveSpecialShippingDelayTo(order.paidAt);
    const payload = {
      order_id: order.transactionId || this.toOutTradeNo(order.id),
      type: 1 as const,
      delay_to: delayTo,
    };

    const response = await this.wechatService.reportSpecialShippingOrder(
      payload,
      paymentConfig.appId || undefined,
    );

    this.logger.log(
      `Reported WeChat special shipping order ${order.id}, delayTo=${delayTo}`,
    );

    await this.appendSpecialShippingReportHistory(order.id, order.status, actor, actorId, {
      event: 'WECHAT_SPECIAL_SHIPPING_REPORT',
      success: true,
      skipped: false,
      message: '微信未发货预计发货时间已报备',
      delayTo,
      payload,
      response,
    });

    return {
      success: true,
      message: '微信未发货预计发货时间已报备',
      response,
    };
  }

  async listPendingUploads(limit = 100): Promise<WechatShippingUploadPendingSummary> {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const orders = await this.prisma.order.findMany({
      where: {
        status: 'SHIPPED',
        paymentMethod: { in: WECHAT_ONLINE_PAYMENT_METHODS },
        trackingNumber: { not: null },
        carrierCode: { not: null },
      },
      orderBy: { shippedAt: 'desc' },
      take: safeLimit,
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        transactionId: true,
        trackingNumber: true,
        carrierCode: true,
        shippedAt: true,
        customer: {
          select: {
            nickname: true,
            phone: true,
          },
        },
        statusHistory: {
          where: {
            metadata: { path: ['event'], equals: 'WECHAT_SHIPPING_UPLOAD' },
          },
          orderBy: { timestamp: 'desc' },
          take: 1,
          select: {
            timestamp: true,
            metadata: true,
          },
        },
      },
    });

    const candidates = orders
      .map((order): WechatShippingUploadCandidate | null => {
        const latest = order.statusHistory[0];
        const metadata =
          latest?.metadata && typeof latest.metadata === 'object'
            ? (latest.metadata as Record<string, unknown>)
            : null;
        const lastSuccess =
          typeof metadata?.success === 'boolean' ? metadata.success : null;
        const lastSkipped =
          typeof metadata?.skipped === 'boolean' ? metadata.skipped : null;
        const lastMessage =
          typeof metadata?.message === 'string' ? metadata.message : null;

        if (lastSuccess === true && lastSkipped !== true) {
          return null;
        }

        const reason: WechatShippingUploadCandidate['reason'] = !latest
          ? 'NO_UPLOAD_RECORD'
          : lastSkipped === true
            ? 'UPLOAD_SKIPPED'
            : 'UPLOAD_FAILED';

        return {
          orderId: order.id,
          status: order.status,
          paymentStatus: order.paymentStatus,
          transactionId: order.transactionId,
          trackingNumber: order.trackingNumber,
          carrierCode: order.carrierCode,
          shippedAt: order.shippedAt?.toISOString() ?? null,
          customerName: order.customer?.nickname ?? null,
          customerPhone: order.customer?.phone ?? null,
          lastUploadAt: latest?.timestamp.toISOString() ?? null,
          lastSuccess,
          lastSkipped,
          lastMessage,
          reason,
        };
      })
      .filter((item): item is WechatShippingUploadCandidate => Boolean(item));

    return {
      pendingCount: candidates.length,
      candidates,
    };
  }

  async uploadPending(limit = 100): Promise<WechatShippingBatchUploadResult> {
    const pending = await this.listPendingUploads(limit);
    const results: WechatShippingBatchUploadResult['results'] = [];

    for (const candidate of pending.candidates) {
      const result = await this.uploadForOrder(candidate.orderId);
      results.push({
        orderId: candidate.orderId,
        success: result.success,
        skipped: result.skipped,
        message: result.message,
      });
    }

    return {
      total: results.length,
      success: results.filter((item) => item.success && !item.skipped).length,
      failed: results.filter((item) => !item.success).length,
      skipped: results.filter((item) => item.skipped).length,
      results,
    };
  }

  async reportPendingSpecialOrders(limit = 100): Promise<WechatShippingBatchUploadResult> {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const orders = await this.prisma.order.findMany({
      where: {
        paymentMethod: { in: WECHAT_ONLINE_PAYMENT_METHODS },
        paymentStatus: 'SUCCESS',
        status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING'] as any },
      },
      orderBy: { paidAt: 'desc' },
      take: safeLimit,
      select: { id: true },
    });

    const results: WechatShippingBatchUploadResult['results'] = [];
    for (const order of orders) {
      const result = await this.reportSpecialOrderForOrder(order.id, 'admin', null);
      results.push({
        orderId: order.id,
        success: result.success,
        skipped: result.skipped,
        message: result.message,
      });
    }

    return {
      total: results.length,
      success: results.filter((item) => item.success && !item.skipped).length,
      failed: results.filter((item) => !item.success).length,
      skipped: results.filter((item) => item.skipped).length,
      results,
    };
  }

  private toOutTradeNo(orderId: string) {
    return orderId.replace(/-/g, '');
  }

  private async resolveShippingPayerOpenid(
    customerId: string,
    appId?: string | null,
    legacyOpenid?: string | null,
  ) {
    if (appId) {
      const identity = await this.prisma.userWechatIdentity.findFirst({
        where: {
          userId: customerId,
          appId,
        },
        orderBy: {
          lastLoginAt: 'desc',
        },
        select: {
          openid: true,
        },
      });

      if (identity?.openid) {
        return identity.openid;
      }
    }

    return legacyOpenid || null;
  }

  private resolveSpecialShippingDelayTo(paidAt: Date) {
    const minimumDelayMs = 15 * 24 * 60 * 60 * 1000;
    const bufferMs = 60 * 60 * 1000;
    return Math.floor((paidAt.getTime() + minimumDelayMs + bufferMs) / 1000);
  }

  private async appendSpecialShippingReportHistory(
    orderId: string,
    status: string,
    actor: 'customer' | 'staff' | 'admin' | 'system',
    actorId: string | null | undefined,
    metadata: Record<string, unknown>,
  ) {
    try {
      await this.prisma.orderStatusHistory.create({
        data: {
          orderId,
          fromStatus: status as any,
          toStatus: status as any,
          actor,
          actorId: actorId ?? null,
          metadata: metadata as any,
        },
      });
    } catch (error) {
      this.logger.warn(
        `[WeChatShipping] Failed to append special report history for order ${orderId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private buildItemDesc(items: Array<{ recipeSnapshot: unknown }>) {
    const names = items
      .map((item) => this.extractRecipeName(item.recipeSnapshot))
      .filter((name): name is string => Boolean(name));

    const desc = names.length > 0 ? names.join('、') : 'Setar赛文的食堂 鲜食订单';
    return desc.slice(0, 120);
  }

  private extractRecipeName(snapshot: unknown): string | null {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const value = snapshot as Record<string, unknown>;
    const nestedRecipe = value.recipe as Record<string, unknown> | undefined;
    const candidates = [
      value.name,
      value.title,
      value.recipeName,
      nestedRecipe?.name,
    ];
    const name = candidates.find(
      (item) => typeof item === 'string' && item.trim(),
    );
    return typeof name === 'string' ? name.trim() : null;
  }

  private normalizeExpressCompany(carrierCode: string) {
    const normalized = carrierCode.trim();
    const upper = normalized.toUpperCase();
    const map: Record<string, string> = {
      顺丰: 'SF',
      顺丰速运: 'SF',
      京东: 'JD',
      京东物流: 'JD',
      中通: 'ZTO',
      中通快递: 'ZTO',
      圆通: 'YTO',
      圆通速递: 'YTO',
      韵达: 'YD',
      韵达速递: 'YD',
      申通: 'STO',
      申通快递: 'STO',
      EMS: 'EMS',
      SF: 'SF',
      JD: 'JD',
      ZTO: 'ZTO',
      YTO: 'YTO',
      YD: 'YD',
      STO: 'STO',
    };
    return map[normalized] || map[upper] || normalized;
  }

  private buildContact(phone?: string | null) {
    const normalized = (phone || '').trim();
    if (!normalized) return undefined;
    return {
      receiver_contact: normalized,
    };
  }

  private formatWechatTimestamp(value: Date) {
    const offsetMs = 8 * 60 * 60 * 1000;
    const local = new Date(value.getTime() + offsetMs);
    const base = local.toISOString().replace('Z', '');
    return `${base}+08:00`;
  }
}
