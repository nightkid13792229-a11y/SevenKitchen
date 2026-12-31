import {
  BadRequestException,
  Optional,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  createDecipheriv,
  createSign,
  randomBytes,
} from 'crypto';
import { PrismaService } from '../../infrastructure/prisma.service';
import { OrderService } from '../order/order.service';
import { OrderStatus } from '../../domain';
import { WechatShippingUploadService } from '../shipping/wechat-shipping-upload.service';
import { SupplementOrderService } from '../supplement-shop/supplement-order.service';
import { SupplementNotificationService } from '../supplement-shop/supplement-notification.service';
import { SupplementShopConfigService } from '../supplement-shop/supplement-shop-config.service';
import { CustomRecipeService } from '../custom-recipe/custom-recipe.service';
import { CustomRecipeConfigService } from '../custom-recipe/custom-recipe-config.service';

type RuntimePaymentConfig = {
  enabled: boolean;
  provider: string;
  mode: string;
  appId: string | null;
  mchId: string | null;
  merchantSerialNumber: string | null;
  apiV3Key: string | null;
  privateKeyPem: string | null;
  notifyUrl: string | null;
  refundNotifyUrl: string | null;
  paymentTimeoutMinutes: number;
  autoCloseUnpaid: boolean;
  allowRefund: boolean;
};

export interface WechatPayParams {
  provider: 'WECHAT_PAY';
  mode: string;
  orderId: string;
  status: string;
  amountTotal: number;
  paymentDeadline: string | null;
  paymentRemainingSeconds: number | null;
  paymentTimeoutMinutes: number;
  autoCloseUnpaid: boolean;
  payParams: {
    appId: string;
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: 'RSA';
    paySign: string;
  } | null;
  orderInfo?: WechatOrderInfo | null;
}

type WechatOrderInfo = {
  create_time: string;
  type: number;
  out_order_id: string;
  openid: string;
  path: string;
  out_user_id: string;
  order_detail: {
    product_infos: Array<{
      out_product_id: string;
      out_sku_id: string;
      product_cnt: number;
      sale_price: number;
      path: string;
      title: string;
      head_img?: string;
    }>;
    pay_info: {
      pay_method_type: number;
      prepay_id: string;
      prepay_time: string;
    };
    price_info: {
      order_price: number;
      freight: number;
    };
  };
};

@Injectable()
export class WechatPaymentService {
  private readonly logger = new Logger(WechatPaymentService.name);
  private readonly wechatPayBaseUrl = 'https://api.mch.weixin.qq.com';

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderService: OrderService,
    private readonly wechatShippingUploadService: WechatShippingUploadService,
    private readonly supplementOrderService: SupplementOrderService,
    private readonly supplementShopConfigService: SupplementShopConfigService,
    private readonly customRecipeService: CustomRecipeService,
    private readonly customRecipeConfigService: CustomRecipeConfigService,
    @Optional()
    private readonly supplementNotificationService?: SupplementNotificationService,
  ) {}

  async createJsapiPayment(
    orderId: string,
    customerId: string,
  ): Promise<WechatPayParams> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { customer: true, items: true },
    });

    if (!order || order.customerId !== customerId) {
      throw new NotFoundException('订单不存在');
    }

    const config = await this.getRuntimePaymentConfig();
    const paymentWindow = this.buildPaymentWindow(
      order.createdAt,
      config.paymentTimeoutMinutes,
      config.autoCloseUnpaid,
    );

    if (order.status === OrderStatus.PAID) {
      return {
        provider: 'WECHAT_PAY',
        mode: config.mode,
        orderId,
        status: order.status,
        amountTotal: this.toMoneyNumber(order.amountTotal),
        ...paymentWindow,
        paymentTimeoutMinutes: config.paymentTimeoutMinutes,
        autoCloseUnpaid: config.autoCloseUnpaid,
        payParams: null,
        orderInfo: null,
      };
    }

    if (order.status !== OrderStatus.PENDING_PAYMENT) {
      throw new BadRequestException('当前订单状态不允许发起支付');
    }

    if (
      config.autoCloseUnpaid &&
      paymentWindow.paymentRemainingSeconds !== null &&
      paymentWindow.paymentRemainingSeconds <= 0
    ) {
      await this.orderService.cancelOrder(
        order.id,
        '支付超时自动取消',
        'system',
        null,
      );
      throw new BadRequestException('订单已超过支付时间，已自动关闭');
    }

    this.assertConfigReady(config);

    const payerOpenid = await this.resolvePayerOpenid(
      order.customerId,
      config.appId!,
      order.customer.phone,
    );
    if (!payerOpenid) {
      throw new BadRequestException(
        '当前账号缺少当前小程序的微信身份，请先在新版小程序重新登录后再支付',
      );
    }

    const outTradeNo = this.toOutTradeNo(order.id);
    const totalFen = this.toFen(order.amountTotal);
    const description = this.buildOrderDescription(order);
    const requestBody = {
      appid: config.appId,
      mchid: config.mchId,
      description,
      out_trade_no: outTradeNo,
      notify_url: config.notifyUrl,
      amount: {
        total: totalFen,
        currency: 'CNY',
      },
      detail: {
        goods_detail: [
          {
            merchant_goods_id: outTradeNo,
            goods_name: description,
            quantity: 1,
            unit_price: totalFen,
          },
        ],
      },
      payer: {
        openid: payerOpenid,
      },
    };

    const response = await this.callWechatPay<{
      prepay_id?: string;
      message?: string;
    }>('POST', '/v3/pay/transactions/jsapi', requestBody, config);

    if (!response.prepay_id) {
      throw new BadRequestException('微信支付预下单失败：未返回 prepay_id');
    }

    const orderInfo = this.buildWechatOrderInfo(
      order,
      outTradeNo,
      totalFen,
      response.prepay_id,
      payerOpenid,
    );
    const timeStamp = Math.floor(Date.now() / 1000).toString();
    const nonceStr = this.createNonce();
    const packageValue = `prepay_id=${response.prepay_id}`;
    const paySign = this.sign(
      `${config.appId}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`,
      config.privateKeyPem!,
    );

    return {
      provider: 'WECHAT_PAY',
      mode: config.mode,
      orderId,
      status: order.status,
      amountTotal: this.toMoneyNumber(order.amountTotal),
      ...paymentWindow,
      paymentTimeoutMinutes: config.paymentTimeoutMinutes,
      autoCloseUnpaid: config.autoCloseUnpaid,
      orderInfo,
      payParams: {
        appId: config.appId!,
        timeStamp,
        nonceStr,
        package: packageValue,
        signType: 'RSA',
        paySign,
      },
    };
  }

  async handleWechatNotify(payload: any) {
    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);

    const resource = payload?.resource;
    if (
      !resource?.ciphertext ||
      !resource?.nonce ||
      !resource?.associated_data
    ) {
      throw new BadRequestException('微信支付通知参数不完整');
    }

    const decrypted = this.decryptResource(
      resource.ciphertext,
      resource.nonce,
      resource.associated_data,
      config.apiV3Key!,
    );

    const outTradeNo = String(decrypted.out_trade_no || '');

    // 补剂订单用 SP 前缀的订单号作为商户单号，与鲜食订单（32 位十六进制）不会冲突
    if (outTradeNo.startsWith('SP')) {
      return this.handleSupplementNotify(decrypted, outTradeNo);
    }

    // 定制食谱订单用 CR 前缀（CR + YYYYMMDD + 4 位随机），同样不冲突
    if (outTradeNo.startsWith('CR')) {
      return this.handleCustomRecipeNotify(decrypted, outTradeNo);
    }

    const orderId = this.fromOutTradeNo(outTradeNo);
    const tradeState = String(decrypted.trade_state || '');
    const transactionId = String(decrypted.transaction_id || '');
    const wechatOrderTotalFen = Number(decrypted.amount?.total);
    const payerTotalFen = Number(
      decrypted.amount?.payer_total ?? decrypted.amount?.total,
    );

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException('订单不存在');
    }

    const expectedFen = this.toFen(order.amountTotal);
    const verifiedTotalFen = Number.isFinite(wechatOrderTotalFen)
      ? wechatOrderTotalFen
      : payerTotalFen;
    if (verifiedTotalFen !== expectedFen) {
      this.logger.error(
        `Wechat notify amount mismatch: order=${order.id}, expected=${expectedFen}, total=${verifiedTotalFen}, payer=${payerTotalFen}`,
      );
      throw new BadRequestException('支付金额与订单金额不一致');
    }

    if (tradeState !== 'SUCCESS') {
      this.logger.warn(
        `Wechat notify ignored: order=${order.id}, tradeState=${tradeState}`,
      );
      return { handled: false, tradeState };
    }

    await this.orderService.processPayment(
      order.id,
      'WECHAT_PAY',
      'system',
      null,
      transactionId || undefined,
    );

    this.reportSpecialShippingOrderAfterPayment(order.id);

    return { handled: true, tradeState };
  }

  private reportSpecialShippingOrderAfterPayment(orderId: string) {
    this.wechatShippingUploadService
      .reportSpecialOrderForOrder(orderId, 'system', null)
      .catch((error) => {
        this.logger.error(
          `Failed to report WeChat special shipping order after payment for ${orderId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  async createRefund(input: {
    orderId: string;
    amount: number;
    reason: string;
    adminId?: string | null;
    source?:
      | 'AFTERSALE_APPROVE'
      | 'ADMIN_RETRY'
      | 'CUSTOMER_CANCEL'
      | 'ADMIN_CANCEL';
    /**
     * 全额退完后是否顺手停单（2026-12-04，2026-12-15 收口至可取消阶段）。
     */
    cancelOrder?: boolean;
    /** 局部退款关联的原单明细 ID（用于跨菜防重复赔付） */
    orderItemIds?: string[];
    /** 售后轮次幂等键（orderId:aftersaleSince），防同一轮售后连点重复退钱 */
    aftersaleCycleKey?: string;
  }) {
    const order = await this.prisma.order.findUnique({
      where: { id: input.orderId },
    });

    if (!order) {
      throw new NotFoundException('订单不存在');
    }

    const orderAmount = this.toMoneyNumber(order.amountTotal);
    const isFreshFood = !order.type || String(order.type) === 'FRESH_FOOD';
    const isLockedFreshFoodStage =
      isFreshFood &&
      ['PURCHASING', 'IN_PRODUCTION', 'FREEZING'].includes(
        String(order.status),
      );

    // 1A 锁死红线（2026-12-15）：普通鲜食进入采购/生产/急冻后，
    // 禁止通过底部退款勾选停单，且禁止累计退款达到订单全额（仅允许退差价）。
    if (isLockedFreshFoodStage && input.source !== 'AFTERSALE_APPROVE') {
      if (input.cancelOrder === true || input.source === 'ADMIN_CANCEL') {
        throw new BadRequestException(
          '进入采购后不可直接取消订单；整单全额退款停单请走售后审批',
        );
      }
    }

    // 累计已成功微信原路退款金额（2026-12-27：支持同一笔多食谱订单分次部分退款，
    // 累计退款额不可超过订单总额）
    const existingSuccess = await this.prisma.orderRefundRecord.findFirst({
      where: { orderId: order.id, success: true },
      orderBy: { createdAt: 'desc' },
    });
    let settledOnline = 0;
    if (existingSuccess) {
      const onlineAgg = await this.prisma.orderRefundRecord.aggregate?.({
        where: { orderId: order.id, success: true },
        _sum: { amount: true },
      });
      settledOnline = this.toMoneyNumber(
        onlineAgg?._sum?.amount ?? existingSuccess.amount ?? 0,
      );
      const remainingOnline = Math.max(
        0,
        Math.round((orderAmount - settledOnline) * 100) / 100,
      );

      if (remainingOnline <= 0.005) {
        /**
         * 已经全额退完：钱不动，但如果这次明确要求停单，
         * 且累计退款已经覆盖整单且订单处于可取消阶段，仍然把单停掉。
         */
        const orderStopped = input.cancelOrder
          ? await this.stopOrderAfterFullRefund(
              order.id,
              input.reason,
              input.adminId,
            )
          : false;
        return {
          ...this.mapRefundRecordResult(existingSuccess, true),
          orderStopped,
        };
      }

      if (input.source === 'CUSTOMER_CANCEL') {
        throw new BadRequestException(
          '该订单已有部分退款记录，无法自助取消，请联系客服处理',
        );
      }
    }

    const latestRecord = await this.prisma.orderRefundRecord.findFirst({
      where: { orderId: order.id },
      orderBy: { createdAt: 'desc' },
    });

    // 同一轮售后幂等防重：若传入了 aftersaleCycleKey，且本轮已成功或仍在处理中，直接复用本轮记录
    if (input.aftersaleCycleKey) {
      const matchedCycleRecord =
        (latestRecord as any)?.aftersaleCycleKey === input.aftersaleCycleKey
          ? latestRecord
          : (existingSuccess as any)?.aftersaleCycleKey === input.aftersaleCycleKey
            ? existingSuccess
            : await this.prisma.orderRefundRecord.findFirst({
                where: {
                  orderId: order.id,
                  aftersaleCycleKey: input.aftersaleCycleKey,
                } as any,
                orderBy: { createdAt: 'desc' },
              });
      if (
        matchedCycleRecord &&
        (matchedCycleRecord.success ||
          this.isRefundInFlight(matchedCycleRecord.status))
      ) {
        return this.mapRefundRecordResult(matchedCycleRecord, true);
      }
    }

    if (latestRecord && this.isRefundInFlight(latestRecord.status)) {
      if (
        input.source === 'ADMIN_CANCEL' ||
        (input.source === 'AFTERSALE_APPROVE' &&
          (Boolean(input.aftersaleCycleKey) ||
            Math.abs(
              this.toMoneyNumber(latestRecord.amount) -
                this.toMoneyNumber(input.amount),
            ) >= 0.01))
      ) {
        throw new BadRequestException(
          '该订单已有微信退款正在处理中，请等待退款结果确认后再发起下一笔退款',
        );
      }
      return this.mapRefundRecordResult(latestRecord, true);
    }

    // 仅在尚未有任何 orderRefundRecord 时检查旧版仅写 adjustment 的全额退款记录
    if (!existingSuccess) {
      const legacySuccess =
        await this.prisma.orderSettlementAdjustment.findFirst({
          where: {
            orderId: order.id,
            sourceType: 'WECHAT_REFUND',
            status: 'SETTLED',
          },
          orderBy: { createdAt: 'desc' },
        });
      if (legacySuccess) {
        const metadata =
          (legacySuccess.metadata as Record<string, any> | null) ?? {};
        const legacyAmt = Math.abs(this.toMoneyNumber(legacySuccess.amount));
        if (legacyAmt + 0.005 >= orderAmount) {
          return {
            outRefundNo: String(
              legacySuccess.sourceId || metadata.outRefundNo || '',
            ),
            refundId: metadata.refundId ?? null,
            status:
              metadata.refundStatus ??
              metadata.wechatStatus ??
              legacySuccess.status,
            adjustmentId: legacySuccess.id,
            recordId: null,
            reused: true,
          };
        }
        settledOnline = Math.max(settledOnline, legacyAmt);
      }
    }

    const isResolvedRefundOrder =
      order.status === OrderStatus.CANCELLED &&
      (order.cancellationReason || '').includes('售后退款');
    const isPaidOrder =
      order.paymentStatus === 'SUCCESS' || Boolean(order.paidAt);

    if (!isPaidOrder && !isResolvedRefundOrder) {
      throw new BadRequestException('只有已支付或售后中的订单可以发起线上退款');
    }

    if (
      input.source === 'AFTERSALE_APPROVE' &&
      order.status !== OrderStatus.AFTERSALE &&
      !isResolvedRefundOrder
    ) {
      throw new BadRequestException(
        '当前订单不在售后处理中，无法重复发起售后退款',
      );
    }

    if (order.paymentMethod !== 'WECHAT_PAY') {
      throw new BadRequestException('该订单不是微信线上支付订单，不能自动发起微信退款');
    }

    if (input.source === 'ADMIN_CANCEL') {
      const isTastingPackOrder = String(order.type || '') === 'TASTING_PACK';
      const allowedAdminCancelStatuses = isTastingPackOrder
        ? [
            OrderStatus.PAID,
            OrderStatus.PURCHASING,
            OrderStatus.IN_PRODUCTION,
            OrderStatus.FREEZING,
          ]
        : [OrderStatus.PAID];
      if (!allowedAdminCancelStatuses.includes(order.status as OrderStatus)) {
        throw new BadRequestException(
          '当前订单状态已锁死或不可通过微信退款取消',
        );
      }
      if (isFreshFood) {
        const [purchaseList, activeAllocation] = await Promise.all([
          this.prisma.purchaseList?.findFirst?.({
            where: {
              kind: 'ORDER_DEMAND',
              sourceOrderIds: { has: order.id },
            },
            select: { id: true },
          }),
          this.prisma.inventoryAllocation?.findFirst?.({
            where: {
              sourceType: 'PRODUCTION',
              status: 'ACTIVE',
              sourceOrderIds: { has: order.id },
            },
            select: { id: true },
          }),
        ]);
        if (purchaseList || activeAllocation) {
          throw new BadRequestException(
            '订单已进入采购或生产占货阶段，不可直接取消',
          );
        }
      }
    } else if (
      input.cancelOrder === true &&
      input.source !== 'CUSTOMER_CANCEL' &&
      input.source !== 'AFTERSALE_APPROVE' &&
      isFreshFood &&
      order.status === OrderStatus.PAID
    ) {
      const [purchaseList, activeAllocation] = await Promise.all([
        this.prisma.purchaseList?.findFirst?.({
          where: {
            kind: 'ORDER_DEMAND',
            sourceOrderIds: { has: order.id },
          },
          select: { id: true },
        }),
        this.prisma.inventoryAllocation?.findFirst?.({
          where: {
            sourceType: 'PRODUCTION',
            status: 'ACTIVE',
            sourceOrderIds: { has: order.id },
          },
          select: { id: true },
        }),
      ]);
      if (purchaseList || activeAllocation) {
        throw new BadRequestException(
          '订单已进入采购或生产占货阶段，不可直接取消',
        );
      }
    }

    if (input.source === 'CUSTOMER_CANCEL') {
      if (order.status !== OrderStatus.PAID) {
        throw new BadRequestException(
          '订单状态已更新，当前无法自助取消，请联系客服处理',
        );
      }

      const [purchaseList, activeAllocation, activeOfflineRefund] =
        await Promise.all([
          this.prisma.purchaseList?.findFirst?.({
            where: {
              kind: 'ORDER_DEMAND',
              sourceOrderIds: { has: order.id },
            },
            select: { id: true },
          }),
          this.prisma.inventoryAllocation?.findFirst?.({
            where: {
              sourceType: 'PRODUCTION',
              status: 'ACTIVE',
              sourceOrderIds: { has: order.id },
            },
            select: { id: true },
          }),
          this.prisma.orderOfflineRefund?.findFirst?.({
            where: { orderId: order.id, voidedAt: null },
            select: { id: true },
          }),
        ]);

      if (purchaseList || activeAllocation) {
        throw new BadRequestException(
          '订单已开始采购，无法自助取消，请联系客服',
        );
      }
      if (activeOfflineRefund) {
        throw new BadRequestException(
          '该订单已有退款记录，无法自助取消，请联系客服处理',
        );
      }
    }

    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);

    if (!config.allowRefund) {
      throw new BadRequestException('线上退款未启用，请先在后台支付配置中开启');
    }

    const refundAmount = this.toMoneyNumber(input.amount);
    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      throw new BadRequestException('退款金额必须大于 0');
    }
    if (refundAmount > orderAmount) {
      throw new BadRequestException('退款金额不能超过订单金额');
    }

    const settledOnlineCents = Math.round(settledOnline * 100);
    const refundCents = Math.round(refundAmount * 100);
    const orderCents = Math.round(orderAmount * 100);
    const remainingOnlineCents = Math.max(0, orderCents - settledOnlineCents);

    if (settledOnlineCents > 0 && refundCents > remainingOnlineCents) {
      throw new BadRequestException(
        `本次退款金额 ¥${refundAmount.toFixed(2)} 超过剩余可退金额 ¥${(remainingOnlineCents / 100).toFixed(2)}`,
      );
    }

    const offlineAgg = await this.prisma.orderOfflineRefund?.aggregate?.({
      where: { orderId: order.id, voidedAt: null },
      _sum: { amount: true },
    });
    const settledOfflineCents = Math.round(
      this.toMoneyNumber(offlineAgg?._sum?.amount ?? 0) * 100,
    );

    if (settledOnlineCents + settledOfflineCents + refundCents > orderCents) {
      const remainingTotal = Math.max(
        0,
        (orderCents - settledOnlineCents - settledOfflineCents) / 100,
      );
      throw new BadRequestException(
        `累计退款金额不能超过订单总额（剩余可退 ¥${remainingTotal.toFixed(2)}）`,
      );
    }

    if (isLockedFreshFoodStage && input.source !== 'AFTERSALE_APPROVE') {
      if (settledOnlineCents + settledOfflineCents + refundCents >= orderCents) {
        throw new BadRequestException(
          '进入采购后仅支持退差价（部分退款）；整单全额退款停单请走售后审批',
        );
      }
    }

    const operator = input.adminId
      ? await this.prisma.user.findUnique({
          where: { id: input.adminId },
          select: { nickname: true, phone: true, role: true },
        })
      : null;
    const operatorNameSnapshot =
      operator?.nickname || operator?.phone || operator?.role || null;

    const outTradeNo = this.toOutTradeNo(order.id);
    const outRefundNo = this.toOutRefundNo(order.id);
    const requestBody = {
      out_trade_no: outTradeNo,
      out_refund_no: outRefundNo,
      reason: input.reason.slice(0, 80),
      notify_url: config.refundNotifyUrl || config.notifyUrl,
      amount: {
        refund: this.toFen(refundAmount),
        total: this.toFen(order.amountTotal),
        currency: 'CNY',
      },
    };

    const record = await this.prisma.orderRefundRecord.create({
      data: {
        orderId: order.id,
        outTradeNo,
        outRefundNo,
        amount: refundAmount,
        totalAmount: orderAmount,
        reason: input.reason,
        source: input.source ?? 'ADMIN_RETRY',
        status: 'PENDING',
        statusText: this.getRefundStatusText('PENDING', false),
        operatorId: operator ? input.adminId ?? null : null,
        operatorNameSnapshot,
        requestPayload: requestBody,
        ...(Array.isArray(input.orderItemIds) && input.orderItemIds.length > 0
          ? { orderItemIds: input.orderItemIds }
          : {}),
        ...(input.aftersaleCycleKey
          ? { aftersaleCycleKey: input.aftersaleCycleKey }
          : {}),
      } as any,
    });

    try {
      const response = await this.callWechatPay<any>(
        'POST',
        '/v3/refund/domestic/refunds',
        requestBody,
        config,
      );

      const responseStatus = String(response.status || 'PROCESSING');
      const success = responseStatus === 'SUCCESS';
      const successTime = this.parseWechatTime(response.success_time);

      const adjustment = await this.prisma.orderSettlementAdjustment.upsert({
        where: {
          orderId_sourceType_sourceId: {
            orderId: order.id,
            sourceType: 'WECHAT_REFUND',
            sourceId: outRefundNo,
          },
        },
        create: {
          orderId: order.id,
          sourceType: 'WECHAT_REFUND',
          sourceId: outRefundNo,
          adjustmentType: 'REFUND',
          amount: -refundAmount,
          reason: input.reason,
          status: success ? 'SETTLED' : 'PENDING',
          requiresCustomerPayment: false,
          visibleToCustomer: true,
          createdBy: input.source === 'CUSTOMER_CANCEL' ? 'customer' : 'admin',
          createdById: input.adminId ?? null,
          metadata: {
            outRefundNo,
            refundId: response.refund_id ?? null,
            wechatStatus: responseStatus,
            refundStatus: responseStatus,
            refundRecordId: record.id,
            successTime: successTime?.toISOString() ?? null,
            // 处理中的退款回调成功后再停单（createRefund 当场停不了）
            cancelOnSuccess: input.cancelOrder === true,
          },
          settledAt: success ? successTime ?? new Date() : null,
        },
        update: {
          status: success ? 'SETTLED' : 'PENDING',
          metadata: {
            outRefundNo,
            refundId: response.refund_id ?? null,
            wechatStatus: responseStatus,
            refundStatus: responseStatus,
            refundRecordId: record.id,
            successTime: successTime?.toISOString() ?? null,
            cancelOnSuccess: input.cancelOrder === true,
          },
          settledAt: success ? successTime ?? new Date() : undefined,
        },
      });

      const updatedRecord = await this.prisma.orderRefundRecord.update({
        where: { id: record.id },
        data: {
          refundId: response.refund_id ?? null,
          status: responseStatus,
          statusText: this.getRefundStatusText(responseStatus, success),
          success,
          responsePayload: response,
          adjustmentId: adjustment.id,
          successTime: success ? successTime ?? new Date() : null,
        },
      });

      /**
       * 钱当场退满就停单；状态还是 PROCESSING 的，等退款回调成功再停
       * （adjustment.metadata.cancelOnSuccess 就是给回调用的标记）。
       */
      const orderStopped =
        input.cancelOrder === true && success
          ? await this.stopOrderAfterFullRefund(
              order.id,
              input.reason,
              input.adminId,
            )
          : false;

      return {
        ...this.mapRefundRecordResult(updatedRecord, false),
        orderStopped,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '微信退款发起失败，请稍后重试';
      await this.prisma.orderRefundRecord.update({
        where: { id: record.id },
        data: {
          status: 'FAILED',
          statusText: '退款发起失败，未确认钱款退回',
          errorMessage: message,
        },
      });
      throw error;
    }
  }

  /**
   * 全额退款后停单（2026-12-04）。
   *
   * 为什么要有这一步：退款只落 `order_refund_record`，**不改订单状态**，
   * 于是整单退完以后订单还停在「采购中 / 生产中」，当天照样排产、照样发货
   * （老板实际遇到过：¥938.59 全退，单子还在采购里等着做）。
   *
   * 只停还没发出去的单：已发货 / 已完成的钱退了货收不回来，
   * 履约状态必须保留，顾客还要看物流。
   *
   * 停单失败只记日志、不往外抛 —— 钱已经退了，不能因为停单失败把退款报成失败。
   */
  private async stopOrderAfterFullRefund(
    orderId: string,
    reason: string,
    adminId?: string | null,
  ): Promise<boolean> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, type: true, amountTotal: true },
    });
    if (!order) return false;
    // 2026-12-15 / 2027-01-01 统一状态机：
    // - 普通鲜食仅允许在 PAID（未进采购） / AFTERSALE 阶段通过全额退款自动停单；
    // - 试吃装为公共 100g 库存，未发货前全阶段（PAID / PURCHASING / IN_PRODUCTION / FREEZING / AFTERSALE）均允许全额退款自动停单。
    const isTastingPack = String(order.type || '') === 'TASTING_PACK';
    const allowStopStatuses = isTastingPack
      ? [
          OrderStatus.PAID,
          OrderStatus.PURCHASING,
          OrderStatus.IN_PRODUCTION,
          OrderStatus.FREEZING,
          OrderStatus.AFTERSALE,
        ]
      : [OrderStatus.PAID, OrderStatus.AFTERSALE];
    if (!allowStopStatuses.includes(order.status as OrderStatus)) {
      return false;
    }

    const isFreshFood = !order.type || String(order.type) === 'FRESH_FOOD';
    if (isFreshFood && order.status === OrderStatus.PAID) {
      const [purchaseList, activeAllocation] = await Promise.all([
        this.prisma.purchaseList?.findFirst?.({
          where: {
            kind: 'ORDER_DEMAND',
            sourceOrderIds: { has: orderId },
          },
          select: { id: true },
        }),
        this.prisma.inventoryAllocation?.findFirst?.({
          where: {
            sourceType: 'PRODUCTION',
            status: 'ACTIVE',
            sourceOrderIds: { has: orderId },
          },
          select: { id: true },
        }),
      ]);
      if (purchaseList || activeAllocation) {
        return false;
      }
    }

    const [online, offline] = await Promise.all([
      this.prisma.orderRefundRecord.aggregate({
        where: { orderId, success: true },
        _sum: { amount: true },
      }),
      this.prisma.orderOfflineRefund.aggregate({
        where: { orderId, voidedAt: null },
        _sum: { amount: true },
      }),
    ]);
    const refunded =
      this.toMoneyNumber(online._sum.amount ?? 0) +
      this.toMoneyNumber(offline._sum.amount ?? 0);
    if (refunded + 0.005 < this.toMoneyNumber(order.amountTotal)) {
      return false;
    }

    try {
      await this.orderService.cancelOrder(
        orderId,
        `全额退款自动停单：${reason}`.slice(0, 200),
        'admin',
        adminId ?? null,
      );
      this.logger.log(`Order ${orderId} stopped after full refund`);
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to stop order ${orderId} after full refund: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  async handleWechatRefundNotify(payload: any) {
    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);

    const resource = payload?.resource;
    if (
      !resource?.ciphertext ||
      !resource?.nonce ||
      !resource?.associated_data
    ) {
      throw new BadRequestException('微信退款通知参数不完整');
    }

    const decrypted = this.decryptResource(
      resource.ciphertext,
      resource.nonce,
      resource.associated_data,
      config.apiV3Key!,
    );

    const outTradeNo = String(decrypted.out_trade_no || '');
    const outRefundNo = String(decrypted.out_refund_no || '');

    // 补剂退款单号带 RFSP 前缀，走独立分支
    if (outRefundNo.startsWith('RFSP')) {
      return this.handleSupplementRefundNotify(decrypted, outRefundNo);
    }

    /**
     * 定制食谱退款单号带 CRR 前缀（由 createCustomRecipeRefund 生成），走独立分支。
     */
    if (outRefundNo.startsWith('CRR')) {
      return this.handleCustomRecipeRefundNotify(decrypted, outRefundNo);
    }

    return this.applyFoodRefundResult(decrypted, outRefundNo, outTradeNo);
  }

  /**
   * 鲜食/试吃装退款终态落库（微信回调与主动查单兜底共用同一幂等入口）。
   */
  private async applyFoodRefundResult(
    decrypted: Record<string, any>,
    outRefundNo: string,
    outTradeNo: string,
  ) {
    const refundStatus = String(
      decrypted.refund_status || decrypted.status || '',
    ).toUpperCase();
    const record = await this.prisma.orderRefundRecord.findUnique({
      where: { outRefundNo },
    });
    const orderId = record?.orderId || this.fromOutTradeNo(outTradeNo);

    const adjustment = await this.prisma.orderSettlementAdjustment.findFirst({
      where: {
        orderId,
        sourceType: 'WECHAT_REFUND',
        sourceId: outRefundNo,
      },
    });

    if (!adjustment && !record) {
      this.logger.warn(
        `Wechat refund notify ignored: refund record not found, outRefundNo=${outRefundNo}`,
      );
      return { handled: false, refundStatus };
    }

    const successTime = this.parseWechatTime(decrypted.success_time);

    if (refundStatus === 'SUCCESS') {
      if (adjustment) {
        await this.prisma.orderSettlementAdjustment.update({
          where: { id: adjustment.id },
          data: {
            status: 'SETTLED',
            settledAt: successTime ?? new Date(),
            metadata: {
              ...(adjustment.metadata as Record<string, unknown> | null),
              refundStatus,
              successTime: decrypted.success_time ?? null,
              refundRecordId: record?.id ?? null,
            },
          },
        });
      }
      if (record) {
        await this.prisma.orderRefundRecord.update({
          where: { id: record.id },
          data: {
            refundId: decrypted.refund_id ?? record.refundId,
            status: refundStatus,
            statusText: this.getRefundStatusText(refundStatus, true),
            success: true,
            notifyPayload: decrypted,
            notifiedAt: new Date(),
            successTime: successTime ?? new Date(),
            adjustmentId: adjustment?.id ?? record.adjustmentId,
          },
        });
      }
      /**
       * 发起时钱还没到账（PROCESSING）且管理员要求停单的，等这条成功回执再停。
       */
      if (adjustment) {
        const metadata =
          (adjustment.metadata as Record<string, any> | null) ?? {};
        if (metadata.cancelOnSuccess === true) {
          await this.stopOrderAfterFullRefund(
            orderId,
            adjustment.reason || '微信退款成功',
            record?.operatorId ?? adjustment.createdById ?? null,
          );
        }
      }
      return { handled: true, refundStatus };
    }

    if (adjustment) {
      const isTerminalFailure =
        refundStatus === 'CLOSED' || refundStatus === 'ABNORMAL';
      await this.prisma.orderSettlementAdjustment.update({
        where: { id: adjustment.id },
        data: {
          ...(isTerminalFailure ? { status: 'CANCELLED' } : {}),
          metadata: {
            ...(adjustment.metadata as Record<string, unknown> | null),
            refundStatus,
            refundRecordId: record?.id ?? null,
          },
        },
      });
    }

    if (record) {
      await this.prisma.orderRefundRecord.update({
        where: { id: record.id },
        data: {
          refundId: decrypted.refund_id ?? record.refundId,
          status: refundStatus || record.status,
          statusText: this.getRefundStatusText(
            refundStatus || record.status,
            false,
          ),
          notifyPayload: decrypted,
          notifiedAt: new Date(),
          adjustmentId: adjustment?.id ?? record.adjustmentId,
        },
      });
    }

    return { handled: false, refundStatus };
  }

  /**
   * 主动向微信支付查询单笔退款状态（GET /v3/refund/domestic/refunds/{out_refund_no}）。
   */
  async queryWechatRefundByOutRefundNo(
    outRefundNo: string,
    configOverride?: any,
  ): Promise<Record<string, any>> {
    const config = configOverride ?? (await this.getRuntimePaymentConfig());
    this.assertConfigReady(config);
    return this.callWechatPay<Record<string, any>>(
      'GET',
      `/v3/refund/domestic/refunds/${encodeURIComponent(outRefundNo)}`,
      null,
      config,
    );
  }

  /**
   * 微信退款主动查单兜底（2026-12-15）：
   * 覆盖鲜食（OrderRefundRecord）、补剂（AftersaleCase / SupplementOrder）与定制食谱（CustomRecipeOrder），
   * 防止退款回调丢失导致订单长期锁死在「退款处理中」；
   * - SUCCESS：走与回调完全相同的幂等收口逻辑（自动取消 + 释放库存/名额）；
   * - CLOSED / ABNORMAL：解除退款中锁定，绝不取消订单。
   */
  async syncPendingRefunds(): Promise<{
    checked: number;
    succeeded: number;
    failed: number;
  }> {
    let config: any;
    try {
      config = await this.getRuntimePaymentConfig();
      if (!config?.enabled) {
        return { checked: 0, succeeded: 0, failed: 0 };
      }
      this.assertConfigReady(config);
    } catch {
      return { checked: 0, succeeded: 0, failed: 0 };
    }

    const [
      foodPending,
      suppCasesPending,
      suppOrdersPending,
      suppPriceDiffPending,
      customPending,
    ] = await Promise.all([
      this.prisma.orderRefundRecord?.findMany?.({
        where: { status: { in: ['PENDING', 'PROCESSING'] } },
        select: { outRefundNo: true, outTradeNo: true },
        take: 50,
        orderBy: { createdAt: 'asc' },
      }) ?? [],
      (this.prisma as any).aftersaleCase?.findMany?.({
        where: {
          orderType: 'SUPPLEMENT',
          requestType: 'REFUND',
          refundStatus: { in: ['PENDING', 'PROCESSING'] },
          refundOutNo: { not: null },
        },
        select: { refundOutNo: true },
        take: 50,
        orderBy: { createdAt: 'asc' },
      }) ?? [],
      this.prisma.supplementOrder?.findMany?.({
        where: {
          refundStatus: { in: ['PENDING', 'PROCESSING'] },
          refundOutNo: { not: null },
        },
        select: { refundOutNo: true },
        take: 50,
        orderBy: { createdAt: 'asc' },
      }) ?? [],
      this.prisma.supplementOrder?.findMany?.({
        where: {
          priceDiffRefundStatus: { in: ['PENDING', 'PROCESSING'] },
          priceDiffRefundOutNo: { not: null },
        },
        select: { priceDiffRefundOutNo: true },
        take: 50,
        orderBy: { createdAt: 'asc' },
      }) ?? [],
      this.prisma.customRecipeOrder?.findMany?.({
        where: {
          refundStatus: { in: ['PENDING', 'PROCESSING'] },
          refundOutNo: { not: null },
        },
        select: { refundOutNo: true },
        take: 50,
        orderBy: { createdAt: 'asc' },
      }) ?? [],
    ]);

    let checked = 0;
    let succeeded = 0;
    let failed = 0;

    for (const rec of foodPending) {
      if (!rec?.outRefundNo) continue;
      checked += 1;
      try {
        const res = await this.queryWechatRefundByOutRefundNo(
          rec.outRefundNo,
          config,
        );
        const status = String(res?.status || res?.refund_status || '').toUpperCase();
        if (status === 'SUCCESS') {
          await this.applyFoodRefundResult(
            { ...res, refund_status: status },
            rec.outRefundNo,
            String(res?.out_trade_no || rec.outTradeNo || ''),
          );
          succeeded += 1;
        } else if (status === 'CLOSED' || status === 'ABNORMAL') {
          await this.applyFoodRefundResult(
            { ...res, refund_status: status },
            rec.outRefundNo,
            String(res?.out_trade_no || rec.outTradeNo || ''),
          );
          failed += 1;
        }
      } catch (error) {
        this.logger.warn(
          `[RefundSync] Food refund query failed outRefundNo=${rec.outRefundNo}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const suppOutRefundNos = Array.from(
      new Set(
        [
          ...suppCasesPending.map((row: any) => String(row?.refundOutNo || '').trim()),
          ...suppOrdersPending.map((row: any) => String(row?.refundOutNo || '').trim()),
          ...suppPriceDiffPending.map((row: any) =>
            String(row?.priceDiffRefundOutNo || '').trim(),
          ),
        ].filter(Boolean),
      ),
    );
    for (const outRefundNo of suppOutRefundNos) {
      checked += 1;
      try {
        const res = await this.queryWechatRefundByOutRefundNo(
          outRefundNo,
          config,
        );
        const status = String(res?.status || res?.refund_status || '').toUpperCase();
        if (status === 'SUCCESS') {
          await this.handleSupplementRefundNotify(
            { ...res, refund_status: status },
            outRefundNo,
          );
          succeeded += 1;
        } else if (status === 'CLOSED' || status === 'ABNORMAL') {
          await this.handleSupplementRefundNotify(
            { ...res, refund_status: status },
            outRefundNo,
          );
          failed += 1;
        }
      } catch (error) {
        this.logger.warn(
          `[RefundSync] Supplement refund query failed outRefundNo=${outRefundNo}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    for (const row of customPending) {
      const outRefundNo = String(row?.refundOutNo || '').trim();
      if (!outRefundNo) continue;
      checked += 1;
      try {
        const res = await this.queryWechatRefundByOutRefundNo(
          outRefundNo,
          config,
        );
        const status = String(res?.status || res?.refund_status || '').toUpperCase();
        if (status === 'SUCCESS') {
          await this.handleCustomRecipeRefundNotify(
            { ...res, refund_status: status },
            outRefundNo,
          );
          succeeded += 1;
        } else if (status === 'CLOSED' || status === 'ABNORMAL') {
          await this.handleCustomRecipeRefundNotify(
            { ...res, refund_status: status },
            outRefundNo,
          );
          failed += 1;
        }
      } catch (error) {
        this.logger.warn(
          `[RefundSync] Custom recipe refund query failed outRefundNo=${outRefundNo}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return { checked, succeeded, failed };
  }

  buildPaymentWindow(
    createdAt: Date,
    timeoutMinutes: number,
    autoCloseUnpaid: boolean,
  ) {
    if (!autoCloseUnpaid) {
      return {
        paymentDeadline: null,
        paymentRemainingSeconds: null,
      };
    }

    const safeTimeoutMinutes = Math.max(1, Number(timeoutMinutes || 30));
    const deadlineMs = createdAt.getTime() + safeTimeoutMinutes * 60 * 1000;
    const remainingSeconds = Math.max(
      0,
      Math.floor((deadlineMs - Date.now()) / 1000),
    );

    return {
      paymentDeadline: new Date(deadlineMs).toISOString(),
      paymentRemainingSeconds: remainingSeconds,
    };
  }

  async getPaymentWindowForOrder(createdAt: Date) {
    const config = await this.getRuntimePaymentConfig();
    return {
      ...this.buildPaymentWindow(
        createdAt,
        config.paymentTimeoutMinutes,
        config.autoCloseUnpaid,
      ),
      paymentTimeoutMinutes: config.paymentTimeoutMinutes,
      paymentAutoCloseEnabled: config.autoCloseUnpaid,
    };
  }

  // ---------------- 补剂订单 · 微信支付 ----------------

  /**
   * 补剂订单发起微信支付。
   * 复用与鲜食订单同一套商户配置与签名逻辑，只把商户单号换成 SP 前缀的补剂订单号，
   * 回调时据此分流，两边互不干扰。
   */
  async createSupplementJsapiPayment(
    orderId: string,
    customerId: string,
  ): Promise<WechatPayParams> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { user: true },
    });

    if (!order || order.userId !== customerId) {
      throw new NotFoundException('补剂订单不存在');
    }

    const config = await this.getRuntimePaymentConfig();

    /**
     * 支付超时用**补剂商城自己的配置**，不再复用鲜食那套（2026-09-24 解耦）。
     * 两种生意节奏不同，共用一个值会"调一边影响另一边"。
     * `paymentTimeoutMinutes = 0` 表示不自动关单 —— 此时不算期限、也不关单。
     */
    const shopConfig = await this.supplementShopConfigService.getConfig();
    const supplementTimeoutMinutes = shopConfig.paymentTimeoutMinutes;
    const autoCloseUnpaid = supplementTimeoutMinutes > 0;
    const paymentWindow = this.buildPaymentWindow(
      order.createdAt,
      supplementTimeoutMinutes,
      autoCloseUnpaid,
    );

    const base = {
      provider: 'WECHAT_PAY' as const,
      mode: config.mode,
      orderId,
      amountTotal: this.toMoneyNumber(order.amountTotal),
      ...paymentWindow,
      paymentTimeoutMinutes: supplementTimeoutMinutes,
      autoCloseUnpaid,
    };

    if (order.status === 'PAID') {
      return { ...base, status: order.status, payParams: null, orderInfo: null };
    }

    if (order.status !== 'PENDING_PAYMENT') {
      throw new BadRequestException('当前补剂订单状态不允许发起支付');
    }

    if (
      autoCloseUnpaid &&
      paymentWindow.paymentRemainingSeconds !== null &&
      paymentWindow.paymentRemainingSeconds <= 0
    ) {
      await this.supplementOrderService.cancelOrder(orderId, {
        reason: '支付超时自动取消',
      });
      throw new BadRequestException('补剂订单已超过支付时间，已自动关闭');
    }

    this.assertConfigReady(config);

    const payerOpenid = await this.resolvePayerOpenid(
      order.userId,
      config.appId!,
      order.user?.phone,
    );
    if (!payerOpenid) {
      throw new BadRequestException(
        '当前账号缺少当前小程序的微信身份，请先在新版小程序重新登录后再支付',
      );
    }

    const outTradeNo = order.orderNo;
    const totalFen = this.toFen(order.amountTotal);
    const description = `补剂分装小样 ${order.bagCount} 袋`;

    const response = await this.callWechatPay<{
      prepay_id?: string;
      message?: string;
    }>('POST', '/v3/pay/transactions/jsapi', {
      appid: config.appId,
      mchid: config.mchId,
      description,
      out_trade_no: outTradeNo,
      notify_url: config.notifyUrl,
      amount: { total: totalFen, currency: 'CNY' },
      detail: {
        goods_detail: [
          {
            merchant_goods_id: outTradeNo,
            goods_name: description,
            quantity: 1,
            unit_price: totalFen,
          },
        ],
      },
      payer: { openid: payerOpenid },
    }, config);

    if (!response.prepay_id) {
      throw new BadRequestException('微信支付预下单失败：未返回 prepay_id');
    }

    const timeStamp = Math.floor(Date.now() / 1000).toString();
    const nonceStr = this.createNonce();
    const packageValue = `prepay_id=${response.prepay_id}`;
    const paySign = this.sign(
      `${config.appId}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`,
      config.privateKeyPem!,
    );

    return {
      ...base,
      status: order.status,
      orderInfo: null,
      payParams: {
        appId: config.appId!,
        timeStamp,
        nonceStr,
        package: packageValue,
        signType: 'RSA',
        paySign,
      },
    };
  }

  /**
   * 主动查询补剂订单的微信支付结果。
   * 回调可能丢失或延迟，小程序在 requestPayment 成功后调用它做一次兜底同步。
   */
  async syncSupplementPayment(
    orderId: string,
    customerId: string,
  ): Promise<{ status: string; paid: boolean; tradeState: string | null }> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
    });
    if (!order || order.userId !== customerId) {
      throw new NotFoundException('补剂订单不存在');
    }

    if (order.status !== 'PENDING_PAYMENT') {
      return { status: order.status, paid: order.paymentStatus === 'SUCCESS', tradeState: null };
    }

    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);

    const data = await this.callWechatPay<{
      trade_state?: string;
      transaction_id?: string;
      success_time?: string;
      amount?: { total?: number };
    }>(
      'GET',
      `/v3/pay/transactions/out-trade-no/${order.orderNo}?mchid=${config.mchId}`,
      null,
      config,
    );

    const tradeState = String(data.trade_state || '').toUpperCase();
    if (tradeState !== 'SUCCESS') {
      return { status: order.status, paid: false, tradeState: tradeState || null };
    }

    const expectedFen = this.toFen(order.amountTotal);
    const actualFen = Number(data.amount?.total);
    if (Number.isFinite(actualFen) && actualFen !== expectedFen) {
      this.logger.error(
        `Supplement payment amount mismatch: order=${order.id}, expected=${expectedFen}, actual=${actualFen}`,
      );
      throw new BadRequestException('支付金额与订单金额不一致');
    }

    const updated = await this.supplementOrderService.confirmPaymentFromWechat(
      order.id,
      String(data.transaction_id || ''),
      this.parseWechatTime(data.success_time),
    );
    return { status: updated.status, paid: true, tradeState };
  }

  /** 微信支付回调中的补剂订单分支 */
  private async handleSupplementNotify(
    decrypted: Record<string, unknown>,
    outTradeNo: string,
  ) {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { orderNo: outTradeNo },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${outTradeNo}`);
    }

    const wechatOrderTotalFen = Number(
      (decrypted.amount as { total?: number } | undefined)?.total,
    );
    const payerTotalFen = Number(
      (decrypted.amount as { payer_total?: number } | undefined)?.payer_total ??
        wechatOrderTotalFen,
    );
    const expectedFen = this.toFen(order.amountTotal);
    const verifiedTotalFen = Number.isFinite(wechatOrderTotalFen)
      ? wechatOrderTotalFen
      : payerTotalFen;

    if (verifiedTotalFen !== expectedFen) {
      this.logger.error(
        `Wechat supplement notify amount mismatch: order=${order.id}, expected=${expectedFen}, total=${verifiedTotalFen}, payer=${payerTotalFen}`,
      );
      throw new BadRequestException('支付金额与订单金额不一致');
    }

    const tradeState = String(decrypted.trade_state || '');
    if (tradeState !== 'SUCCESS') {
      this.logger.warn(
        `Wechat supplement notify ignored: order=${order.id}, tradeState=${tradeState}`,
      );
      return { handled: false, tradeState };
    }

    await this.supplementOrderService.confirmPaymentFromWechat(
      order.id,
      String(decrypted.transaction_id || ''),
      this.parseWechatTime(decrypted.success_time),
    );

    return { handled: true, tradeState };
  }

  // ---------------- 定制食谱订单 · 微信支付 ----------------

  /**
   * 定制食谱订单发起微信支付。
   *
   * 复用与鲜食、补剂同一套商户配置与签名逻辑，只把商户单号换成定制单号
   * （`CR` 前缀），回调时据此分流，三条业务线互不干扰。
   *
   * 支付超时取「食谱定制设置」，与鲜食、补剂各自独立。
   */
  async createCustomRecipeJsapiPayment(
    orderId: string,
    customerId: string,
  ): Promise<WechatPayParams> {
    const order = await this.prisma.customRecipeOrder.findFirst({
      where: { OR: [{ orderId }, { id: orderId }] },
      include: { customer: true },
    });

    if (!order || order.customerId !== customerId) {
      throw new NotFoundException('定制订单不存在');
    }

    const config = await this.getRuntimePaymentConfig();
    const recipeConfig = await this.customRecipeConfigService.getConfig();

    const timeoutMinutes = recipeConfig.paymentTimeoutMinutes;
    const autoCloseUnpaid = timeoutMinutes > 0;
    const paymentWindow = this.buildPaymentWindow(
      order.createdAt,
      timeoutMinutes,
      autoCloseUnpaid,
    );

    const base = {
      provider: 'WECHAT_PAY' as const,
      mode: config.mode,
      orderId: order.orderId,
      amountTotal: this.toMoneyNumber(order.amount),
      ...paymentWindow,
      paymentTimeoutMinutes: timeoutMinutes,
      autoCloseUnpaid,
    };

    if (order.status === 'PAID') {
      return { ...base, status: order.status, payParams: null, orderInfo: null };
    }

    if (order.status === 'CANCELLED') {
      throw new BadRequestException('该定制订单已关闭，请重新提交');
    }

    if (order.status !== 'PENDING_PAYMENT') {
      throw new BadRequestException('当前定制订单状态不允许发起支付');
    }

    if (
      autoCloseUnpaid &&
      paymentWindow.paymentRemainingSeconds !== null &&
      paymentWindow.paymentRemainingSeconds <= 0
    ) {
      await this.customRecipeService.cancelOrder(order.orderId, {
        reason: '支付超时自动取消',
      });
      throw new BadRequestException('定制订单已超过支付时间，已自动关闭');
    }

    this.assertConfigReady(config);

    const payerOpenid = await this.resolvePayerOpenid(
      order.customerId,
      config.appId!,
      order.customer?.phone,
    );
    if (!payerOpenid) {
      throw new BadRequestException(
        '当前账号缺少当前小程序的微信身份，请先在新版小程序重新登录后再支付',
      );
    }

    const outTradeNo = order.orderId;
    const totalFen = this.toFen(order.amount);
    const description = '食谱定制服务费';

    /**
     * 金额为 0 时不要往微信发请求（2026-10-04）。
     * 微信下单接口要求金额 ≥ 1 分，发过去必然被拒，顾客只会看到一句
     * 看不懂的失败；这里提前把原因说清楚。
     * 后台已不允许把定制费保存成 0，这道是兜住历史数据/异常单。
     */
    if (!Number.isFinite(totalFen) || totalFen <= 0) {
      throw new BadRequestException(
        '该定制订单金额为 0，无法发起微信支付，请联系客服处理',
      );
    }

    const response = await this.callWechatPay<{
      prepay_id?: string;
      message?: string;
    }>(
      'POST',
      '/v3/pay/transactions/jsapi',
      {
        appid: config.appId,
        mchid: config.mchId,
        description,
        out_trade_no: outTradeNo,
        notify_url: config.notifyUrl,
        amount: { total: totalFen, currency: 'CNY' },
        detail: {
          goods_detail: [
            {
              merchant_goods_id: outTradeNo,
              goods_name: description,
              quantity: 1,
              unit_price: totalFen,
            },
          ],
        },
        payer: { openid: payerOpenid },
      },
      config,
    );

    if (!response.prepay_id) {
      throw new BadRequestException('微信支付预下单失败：未返回 prepay_id');
    }

    const timeStamp = Math.floor(Date.now() / 1000).toString();
    const nonceStr = this.createNonce();
    const packageValue = `prepay_id=${response.prepay_id}`;
    const paySign = this.sign(
      `${config.appId}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`,
      config.privateKeyPem!,
    );

    return {
      ...base,
      status: order.status,
      orderInfo: null,
      payParams: {
        appId: config.appId!,
        timeStamp,
        nonceStr,
        package: packageValue,
        signType: 'RSA',
        paySign,
      },
    };
  }

  /**
   * 主动查询定制订单的微信支付结果（顾客侧入口）。
   * 回调可能丢失或延迟，小程序在 requestPayment 成功后调用它做一次兜底同步。
   */
  async syncCustomRecipePayment(
    orderId: string,
    customerId: string,
  ): Promise<{ status: string; paid: boolean; tradeState: string | null }> {
    const order = await this.prisma.customRecipeOrder.findFirst({
      where: { OR: [{ orderId }, { id: orderId }] },
    });

    if (!order || order.customerId !== customerId) {
      throw new NotFoundException('定制订单不存在');
    }

    return this.queryWechatAndConfirmCustomRecipe(order);
  }

  /**
   * 供**定时任务**使用：按订单查一次微信支付结果（无归属校验，仅服务端内部调用）。
   *
   * 2026-10-04 新增：自动关单前必须先查这一次。
   * 顾客可能刚刚付完款、微信回调还没到达，此时直接关单就会变成
   * "钱收了、单是已取消、还不退款"。查单是权威结论 ——
   * 查到已支付就顺势确认收款，不再关单。
   */
  async syncCustomRecipePaymentForScheduler(
    orderIdOrId: string,
  ): Promise<{ status: string; paid: boolean; tradeState: string | null }> {
    const order = await this.prisma.customRecipeOrder.findFirst({
      where: { OR: [{ orderId: orderIdOrId }, { id: orderIdOrId }] },
    });

    if (!order) {
      return { status: 'UNKNOWN', paid: false, tradeState: null };
    }

    return this.queryWechatAndConfirmCustomRecipe(order);
  }

  /**
   * 查单 + 金额核对 + 确认收款的公共部分。
   * 顾客兜底同步与定时关单前核查**必须同一口径**，所以只留这一份实现。
   */
  private async queryWechatAndConfirmCustomRecipe(order: {
    orderId: string;
    status: string;
    amount: unknown;
  }): Promise<{ status: string; paid: boolean; tradeState: string | null }> {
    if (order.status !== 'PENDING_PAYMENT') {
      return { status: order.status, paid: order.status === 'PAID', tradeState: null };
    }

    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);

    const data = await this.callWechatPay<{
      trade_state?: string;
      transaction_id?: string;
      success_time?: string;
      amount?: { total?: number };
    }>(
      'GET',
      `/v3/pay/transactions/out-trade-no/${order.orderId}?mchid=${config.mchId}`,
      null,
      config,
    );

    const tradeState = String(data.trade_state || '').toUpperCase();
    if (tradeState !== 'SUCCESS') {
      return { status: order.status, paid: false, tradeState: tradeState || null };
    }

    const expectedFen = this.toFen(order.amount);
    const actualFen = Number(data.amount?.total);
    if (Number.isFinite(actualFen) && actualFen !== expectedFen) {
      this.logger.error(
        `Custom recipe payment amount mismatch: order=${order.orderId}, expected=${expectedFen}, actual=${actualFen}`,
      );
      throw new BadRequestException('支付金额与订单金额不一致');
    }

    const { order: updated } = await this.customRecipeService.confirmPaymentFromWechat(
      order.orderId,
      String(data.transaction_id || ''),
    );
    return { status: updated?.status || 'PAID', paid: true, tradeState };
  }

  /** 微信支付回调中的定制食谱订单分支 */
  private async handleCustomRecipeNotify(
    decrypted: Record<string, unknown>,
    outTradeNo: string,
  ) {
    const order = await this.prisma.customRecipeOrder.findUnique({
      where: { orderId: outTradeNo },
    });
    if (!order) {
      throw new NotFoundException(`定制订单不存在: ${outTradeNo}`);
    }

    const wechatOrderTotalFen = Number(
      (decrypted.amount as { total?: number } | undefined)?.total,
    );
    const payerTotalFen = Number(
      (decrypted.amount as { payer_total?: number } | undefined)?.payer_total ??
        wechatOrderTotalFen,
    );
    const expectedFen = this.toFen(order.amount);
    const verifiedTotalFen = Number.isFinite(wechatOrderTotalFen)
      ? wechatOrderTotalFen
      : payerTotalFen;

    if (verifiedTotalFen !== expectedFen) {
      this.logger.error(
        `Wechat custom recipe notify amount mismatch: order=${order.orderId}, expected=${expectedFen}, total=${verifiedTotalFen}, payer=${payerTotalFen}`,
      );
      throw new BadRequestException('支付金额与订单金额不一致');
    }

    const tradeState = String(decrypted.trade_state || '');
    if (tradeState !== 'SUCCESS') {
      this.logger.warn(
        `Wechat custom recipe notify ignored: order=${order.orderId}, tradeState=${tradeState}`,
      );
      return { handled: false, tradeState };
    }

    /**
     * 订单已被关闭、却收到"支付成功"（2026-10-04 补）。
     *
     * 常见来路：顾客在支付时限的最后一刻付了款，而定时关单刚好先一步执行。
     * 此前的处理是 confirmPaymentFromWechat 的条件更新失败 → 被当成
     * "回调重试/已处理过"静默丢弃，结果是**钱收了、单是已取消、也没有退款**，
     * 只能等顾客来投诉才发现。
     *
     * 现在：补记支付流水后**自动原路退回**，并把订单号打进错误日志。
     * 同时定时关单前会先查一次微信（syncCustomRecipePaymentForScheduler），
     * 正常情况下根本走不到这里 —— 这是最后一道防线。
     */
    if (order.status === 'CANCELLED') {
      return this.refundLatePaymentForCancelledCustomRecipe(
        order,
        String(decrypted.transaction_id || ''),
      );
    }

    await this.customRecipeService.confirmPaymentFromWechat(
      order.orderId,
      String(decrypted.transaction_id || ''),
    );

    return { handled: true, tradeState };
  }

  private async updateCustomRecipeOrderRefundFields(
    id: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.customRecipeOrder.update({
      where: { id },
      data: data as any,
    });
  }

  private async claimCustomRecipeRefundSlot(input: {
    orderId: string;
    outRefundNo: string;
    refundAmount: number;
    reason: string;
  }): Promise<boolean> {
    const claimed = await this.prisma.customRecipeOrder.updateMany({
      where: {
        id: input.orderId,
        OR: [
          { refundStatus: null },
          { refundStatus: { notIn: ['PENDING', 'PROCESSING', 'SUCCESS'] } },
        ],
      },
      data: {
        refundStatus: 'PENDING',
        refundAmount: input.refundAmount,
        refundOutNo: input.outRefundNo,
        refundReason: input.reason,
      },
    });
    return claimed.count === 1;
  }

  /**
   * 定制食谱退款结果回调（2026-10-04）。
   *
   * 只做一件事：把 custom_recipe_order 的退款状态从"处理中"改成微信给出的最终结果，
   * 让顾客（小程序）和员工（后台）都能看到退款到底成没成。
   */
  private async handleCustomRecipeRefundNotify(
    decrypted: Record<string, unknown>,
    outRefundNo: string,
  ) {
    const refundStatus = String(
      decrypted.refund_status || decrypted.status || '',
    ).toUpperCase();
    const successTime = this.parseWechatTime(decrypted.success_time);

    const order = await this.prisma.customRecipeOrder.findFirst({
      where: { refundOutNo: outRefundNo },
    });

    if (!order) {
      this.logger.warn(
        `Custom recipe refund notify ignored: order not found, outRefundNo=${outRefundNo}`,
      );
      return { handled: false, refundStatus };
    }

    const succeeded = refundStatus === 'SUCCESS';

    await this.updateCustomRecipeOrderRefundFields(order.id, {
      refundStatus: refundStatus || order.refundStatus,
      refundId: (decrypted.refund_id as string) ?? order.refundId,
      // 只有成功才写退款到账时间；失败/关闭时保留原值，便于人工跟进
      refundedAt: succeeded ? (successTime ?? new Date()) : order.refundedAt,
    });

    if (succeeded) {
      // 退款成功后才停单；PROCESSING 等下一次回调，避免提前取消
      try {
        await this.customRecipeService.cancelOrderAfterRefund(order.id, {
          outRefundNo,
          refundId: (decrypted.refund_id as string) ?? order.refundId,
          refundedAt: successTime ?? new Date(),
          reason: '退款申请审核通过，已全额退款，自动停单取消',
        });
      } catch (error) {
        this.logger.error(
          `Custom recipe refund succeeded but auto-cancel failed: order=${order.orderId}`,
          error as any,
        );
      }
      this.logger.log(
        `Custom recipe refund succeeded: order=${order.orderId}, outRefundNo=${outRefundNo}`,
      );
    } else {
      this.logger.error(
        `Custom recipe refund NOT successful: order=${order.orderId}, outRefundNo=${outRefundNo}, status=${refundStatus}`,
      );
    }

    const requestStatus = succeeded
      ? 'REFUNDED'
      : ['PROCESSING', 'PENDING'].includes(refundStatus)
        ? 'PROCESSING'
        : 'FAILED';
    await this.prisma.customRecipeRefundRequest.updateMany({
      where: { orderId: order.id, refundOutNo: outRefundNo },
      data: {
        status: requestStatus as any,
        refundStatus: refundStatus || order.refundStatus,
        refundId: (decrypted.refund_id as string) ?? order.refundId,
      },
    });

    return { handled: true, refundStatus };
  }

  /**
   * "订单已关闭但钱到账了"的兜底：补记流水 + 自动原路退回。
   *
   * 退款本身是幂等的（createCustomRecipeRefund 内部判断已成功/处理中直接返回），
   * 微信重复回调不会重复打款。
   */
  private async refundLatePaymentForCancelledCustomRecipe(
    order: {
      id: string;
      orderId: string;
      paymentTransactionId: string | null;
      paymentConfirmedAt: Date | null;
    },
    transactionId: string,
  ) {
    this.logger.error(
      `Custom recipe paid AFTER cancelled: order=${order.orderId}, transactionId=${transactionId}`,
    );

    try {
      /**
       * 先补记支付流水：createCustomRecipeRefund 要求
       * paymentTransactionId / paymentConfirmedAt 至少有一个，
       * 否则会以"该订单尚未支付"为由拒绝退款 —— 那就正好把这条路径堵死了。
       */
      await this.updateCustomRecipeOrderRefundFields(order.id, {
        paymentTransactionId: transactionId || order.paymentTransactionId,
        paymentConfirmedAt: order.paymentConfirmedAt ?? new Date(),
      });

      const refund = await this.createCustomRecipeRefund({
        orderId: order.orderId,
        reason: '订单已关闭但收到付款，自动原路退回',
      });

      this.logger.warn(
        `Custom recipe late payment refunded: order=${order.orderId}, refundStatus=${refund.status}`,
      );

      return { handled: true, latePayment: true, refundStatus: refund.status };
    } catch (error) {
      // 退款发起失败：钱还在我们账上，必须留下明确记录等人工处理
      this.logger.error(
        `Custom recipe late payment refund FAILED: order=${order.orderId}: ${(error as Error).message}`,
      );
      return { handled: false, latePayment: true, refundStatus: null };
    }
  }

  /**
   * 补剂订单线上退款（微信原路退回）。
   * 与鲜食订单共用商户配置；退款单号带 RFSP 前缀，回调时据此分流。
   */
  /**
   * 定制食谱订单的原路退款（2026-09-28）。
   *
   * 老板拍板的决策 12 + Q2：「只要还没开始制作，顾客可取消并**全额原路退回微信**，
   * 不需要客服先确认」。此前定制订单没有任何退款通道。
   *
   * 口径与补剂订单退款保持一致（幂等、只对微信支付、需后台开启线上退款），
   * 差别是定制单的商户单号用的是 `CustomRecipeOrder.orderId`（CR 开头），
   * 与下单支付时 `out_trade_no` 完全一致。
   */
  async createCustomRecipeRefund(input: {
    orderId: string;
    reason: string;
  }): Promise<{
    outRefundNo: string | null;
    refundId: string | null;
    status: string;
    amount: number;
    reused: boolean;
  }> {
    const order = await this.prisma.customRecipeOrder.findFirst({
      where: { OR: [{ orderId: input.orderId }, { id: input.orderId }] },
    });
    if (!order) {
      throw new NotFoundException('定制订单不存在');
    }

    const refundAmount = this.toMoneyNumber(order.amount);
    if (
      Boolean((order as any).isSelfUse) ||
      Boolean(order.isGift) ||
      order.paymentChannel === 'SELF_USE' ||
      refundAmount <= 0
    ) {
      throw new BadRequestException('0元内部自用/赠送单无需发起微信退款');
    }

    const currentStatus = String(order.refundStatus || '').toUpperCase();
    if (
      currentStatus === 'SUCCESS' ||
      this.isRefundInFlight(order.refundStatus)
    ) {
      // 幂等：已成功或处理中的退款直接返回，避免重复打款
      return {
        outRefundNo: order.refundOutNo,
        refundId: order.refundId,
        status: currentStatus,
        amount: this.toMoneyNumber(order.refundAmount),
        reused: true,
      };
    }

    if (!order.paymentTransactionId && !order.paymentConfirmedAt) {
      throw new BadRequestException('该定制订单尚未支付，无需退款');
    }

    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);
    if (!config.allowRefund) {
      throw new BadRequestException(
        '线上退款未启用，请先在后台支付配置中开启；或由客服在微信商户后台手工退款',
      );
    }

    const reason = (input.reason || '').trim() || '顾客取消定制订单';
    const outRefundNo = `CRR${Date.now()}${Math.floor(Math.random() * 1000)
      .toString()
      .padStart(3, '0')}`;

    const claimed = await this.claimCustomRecipeRefundSlot({
      orderId: order.id,
      outRefundNo,
      refundAmount,
      reason: reason.slice(0, 200),
    });
    if (!claimed) {
      const latest = await this.prisma.customRecipeOrder.findUnique({
        where: { id: order.id },
      });
      const latestStatus = String(latest?.refundStatus || '').toUpperCase();
      if (
        latest &&
        (latestStatus === 'SUCCESS' ||
          this.isRefundInFlight(latest.refundStatus))
      ) {
        return {
          outRefundNo: latest.refundOutNo,
          refundId: latest.refundId,
          status: latestStatus,
          amount: this.toMoneyNumber(latest.refundAmount),
          reused: true,
        };
      }
      throw new BadRequestException('退款正在处理中，请稍后刷新查看结果');
    }

    let response: {
      refund_id?: string;
      status?: string;
      message?: string;
    };
    try {
      response = await this.callWechatPay<{
        refund_id?: string;
        status?: string;
        message?: string;
      }>(
        'POST',
        '/v3/refund/domestic/refunds',
        {
          out_trade_no: order.orderId,
          out_refund_no: outRefundNo,
          reason: reason.slice(0, 80),
          notify_url: config.refundNotifyUrl || config.notifyUrl,
          amount: {
            refund: this.toFen(refundAmount),
            total: this.toFen(refundAmount),
            currency: 'CNY',
          },
        },
        config,
      );
    } catch (error) {
      await this.updateCustomRecipeOrderRefundFields(order.id, {
        refundStatus: 'FAILED',
      }).catch(() => undefined);
      throw error;
    }

    const status = String(response.status || 'PROCESSING').toUpperCase();

    await this.updateCustomRecipeOrderRefundFields(order.id, {
      refundStatus: status,
      refundAmount: refundAmount,
      refundOutNo: outRefundNo,
      refundId: response.refund_id ?? null,
      refundReason: reason.slice(0, 200),
      refundedAt: status === 'SUCCESS' ? new Date() : null,
    });

    return {
      outRefundNo,
      refundId: response.refund_id ?? null,
      status,
      amount: refundAmount,
      reused: false,
    };
  }

  /**
   * 按售后 case 退款（2026-10-20）
   * - 一单多次：每次 case 一个 outRefundNo，累计不超实付
   * - PACKED 只允许全额退款
   * - 幂等：同 case 成功/处理中直接复用
   */
  async createSupplementRefundForCase(input: {
    caseId: string;
    amount?: number;
    reason: string;
    adminId?: string | null;
    /** 由调用方预先占位时传入；否则从 caseNo 确定性生成 */
    outRefundNo?: string | null;
  }): Promise<{
    outRefundNo: string | null;
    refundId: string | null;
    status: string;
    amount: number;
    reused: boolean;
  }> {
    const caseRow = await this.prisma.aftersaleCase.findUnique({
      where: { id: input.caseId },
    });
    if (!caseRow || caseRow.orderType !== 'SUPPLEMENT') {
      throw new NotFoundException('售后记录不存在');
    }
    if (!['PENDING', 'PROCESSING'].includes(caseRow.status)) {
      throw new BadRequestException('该售后已处理，不能重复退款');
    }

    const currentStatus = String(caseRow.refundStatus || '').toUpperCase();
    if (
      currentStatus === 'SUCCESS' ||
      this.isRefundInFlight(caseRow.refundStatus)
    ) {
      return {
        outRefundNo: caseRow.refundOutNo,
        refundId: caseRow.refundId,
        status: currentStatus,
        amount: this.toMoneyNumber(caseRow.refundAmount),
        reused: true,
      };
    }

    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: caseRow.orderId },
    });
    if (!order) throw new NotFoundException('补剂订单不存在');
    if (order.paymentMethod !== 'WECHAT_PAY') {
      throw new BadRequestException(
        '该订单不是微信线上支付，请在微信商户后台手工退款，或改用「仅登记」',
      );
    }

    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);
    if (!config.allowRefund) {
      throw new BadRequestException('线上退款未启用，请先在后台支付配置中开启');
    }

    const paid = this.toMoneyNumber(order.amountTotal);
    if (paid <= 0) {
      throw new BadRequestException('0 元补发单不能退款');
    }
    const amount =
      input.amount === undefined
        ? this.toMoneyNumber(caseRow.refundAmount ?? paid)
        : this.toMoneyNumber(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('退款金额必须大于 0');
    }
    if (order.status === 'PACKED' && amount !== paid) {
      throw new BadRequestException('未发货订单只支持全额退款');
    }

    const otherCases = await this.prisma.aftersaleCase.findMany({
      where: {
        orderType: 'SUPPLEMENT',
        orderId: order.id,
        id: { not: caseRow.id },
        refundStatus: { in: ['SUCCESS', 'PENDING', 'PROCESSING'] },
      },
      select: { refundAmount: true },
    });
    const priceDiffUsed = ['PENDING', 'PROCESSING', 'SUCCESS', 'OFFLINE_DONE'].includes(
      String(order.priceDiffRefundStatus || '').toUpperCase(),
    )
      ? this.toMoneyNumber(order.priceDiffRefundAmount)
      : 0;
    const used =
      otherCases.reduce(
        (sum, item) => sum + this.toMoneyNumber(item.refundAmount),
        0,
      ) + priceDiffUsed;
    if (amount > paid - used) {
      throw new BadRequestException(
        `退款金额超过可退余额（已占用 ${used.toFixed(2)} / 实付 ${paid.toFixed(2)}）`,
      );
    }

    const reason = (input.reason || caseRow.requestedReason || '售后退款').trim();
    const deterministicOutRefundNo =
      input.outRefundNo ||
      caseRow.refundOutNo ||
      this.toSupplementCaseOutRefundNo(caseRow.caseNo);

    // 并发闸门：同一 case 只能有一个请求拿到退款调用权。
    // 已失败的 case 允许用同一个 outRefundNo 重试；PENDING/PROCESSING/SUCCESS 直接复用。
    let outRefundNo = deterministicOutRefundNo;
    if (!caseRow.refundOutNo) {
      const claimed = await this.prisma.aftersaleCase.updateMany({
        where: {
          id: caseRow.id,
          refundOutNo: null,
          status: { in: ['PENDING', 'PROCESSING'] },
        },
        data: {
          status: 'PROCESSING',
          resolutionType: 'REFUND',
          handlerId: input.adminId ?? caseRow.handlerId,
          refundAmount: amount,
          refundStatus: 'PENDING',
          refundOutNo: outRefundNo,
          refundRequestedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        const latest = await this.prisma.aftersaleCase.findUnique({
          where: { id: caseRow.id },
        });
        const latestStatus = String(latest?.refundStatus || '').toUpperCase();
        if (
          latest &&
          ['PENDING', 'PROCESSING', 'SUCCESS'].includes(latestStatus)
        ) {
          return {
            outRefundNo: latest.refundOutNo,
            refundId: latest.refundId,
            status: latestStatus,
            amount: this.toMoneyNumber(latest.refundAmount),
            reused: true,
          };
        }
        throw new BadRequestException('退款正在处理中，请稍后刷新');
      }
    } else if (['FAILED', 'ABNORMAL', 'CLOSED'].includes(currentStatus)) {
      const nextOutRefundNo =
        currentStatus === 'FAILED'
          ? caseRow.refundOutNo
          : `${this.toSupplementCaseOutRefundNo(caseRow.caseNo).slice(0, 48)}R${Date.now().toString(36).toUpperCase()}`.slice(
              0,
              64,
            );
      const retried = await this.prisma.aftersaleCase.updateMany({
        where: { id: caseRow.id, refundStatus: currentStatus },
        data: {
          refundStatus: 'PENDING',
          refundOutNo: nextOutRefundNo,
          refundRequestedAt: new Date(),
        },
      });
      if (retried.count !== 1) {
        throw new BadRequestException('退款正在处理中，请稍后刷新');
      }
      outRefundNo = nextOutRefundNo;
    } else {
      throw new BadRequestException('退款单已占用，不能重复发起');
    }

    let response: { refund_id?: string; status?: string; message?: string };
    try {
      response = await this.callWechatPay<{
        refund_id?: string;
        status?: string;
        message?: string;
      }>(
        'POST',
        '/v3/refund/domestic/refunds',
        {
          out_trade_no: order.orderNo,
          out_refund_no: outRefundNo,
          reason: reason.slice(0, 80),
          notify_url: config.refundNotifyUrl || config.notifyUrl,
          amount: {
            refund: this.toFen(amount),
            total: this.toFen(paid),
            currency: 'CNY',
          },
        },
        config,
      );
    } catch (error) {
      await this.prisma.aftersaleCase.update({
        where: { id: caseRow.id },
        data: {
          status: 'PROCESSING',
          refundStatus: 'FAILED',
          handlingNote: String((error as Error)?.message || '退款接口失败').slice(
            0,
            1000,
          ),
        },
      });
      throw error;
    }

    const status = String(response.status || 'PROCESSING').toUpperCase();
    await this.prisma.aftersaleCase.update({
      where: { id: caseRow.id },
      data: {
        status: 'PROCESSING',
        resolutionType: 'REFUND',
        handlerId: input.adminId ?? caseRow.handlerId,
        refundAmount: amount,
        refundStatus: status,
        refundOutNo: outRefundNo,
        refundId: response.refund_id ?? null,
        refundRequestedAt: new Date(),
      },
    });
    if (status === 'SUCCESS') {
      await this.finalizeSupplementCaseRefundSuccess(
        {
          ...caseRow,
          refundAmount: amount,
          refundOutNo: outRefundNo,
        },
        response.refund_id ?? null,
        null,
      );
    }

    try {
      await this.prisma.supplementOrderEvent.create({
        data: {
          orderId: order.id,
          type: 'REFUNDED',
          actorType: 'ADMIN',
          actorId: input.adminId ?? null,
          reason,
          metadata: { caseId: caseRow.id, outRefundNo, status },
        },
      });
    } catch {
      // 事件失败不影响退款
    }

    return {
      outRefundNo,
      refundId: response.refund_id ?? null,
      status,
      amount,
      reused: false,
    };
  }

  /** 旧接口：按订单退款。保留给旧后台过渡，新代码用 case 版。 */
  async createSupplementRefund(input: {
    orderId: string;
    amount?: number;
    reason: string;
    adminId?: string | null;
  }): Promise<{
    outRefundNo: string | null;
    refundId: string | null;
    status: string;
    amount: number;
    reused: boolean;
  }> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: input.orderId },
    });
    if (!order) {
      throw new NotFoundException('补剂订单不存在');
    }

    // 幂等：已成功或处理中的退款直接返回，避免重复打款
    const currentStatus = String(order.refundStatus || '').toUpperCase();
    if (currentStatus === 'SUCCESS' || this.isRefundInFlight(order.refundStatus)) {
      return {
        outRefundNo: order.refundOutNo,
        refundId: order.refundId,
        status: currentStatus,
        amount: this.toMoneyNumber(order.refundAmount),
        reused: true,
      };
    }

    const isPaid = order.paymentStatus === 'SUCCESS' || Boolean(order.paidAt);
    if (!isPaid) {
      throw new BadRequestException('只有已支付的补剂订单可以退款');
    }
    if (order.paymentMethod !== 'WECHAT_PAY') {
      throw new BadRequestException(
        '该订单不是微信线上支付，请在微信商户后台手工退款，或改用「仅登记售后」',
      );
    }

    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);
    if (!config.allowRefund) {
      throw new BadRequestException('线上退款未启用，请先在后台支付配置中开启');
    }

    const orderAmount = this.toMoneyNumber(order.amountTotal);
    const refundAmount =
      input.amount === undefined ? orderAmount : this.toMoneyNumber(input.amount);
    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      throw new BadRequestException('退款金额必须大于 0');
    }
    if (refundAmount > orderAmount) {
      throw new BadRequestException('退款金额不能超过订单金额');
    }

    const reason = (input.reason || '').trim() || '售后退款';
    const outRefundNo = this.toSupplementOutRefundNo(order.orderNo);

    const response = await this.callWechatPay<{
      refund_id?: string;
      status?: string;
      message?: string;
    }>(
      'POST',
      '/v3/refund/domestic/refunds',
      {
        out_trade_no: order.orderNo,
        out_refund_no: outRefundNo,
        reason: reason.slice(0, 80),
        notify_url: config.refundNotifyUrl || config.notifyUrl,
        amount: {
          refund: this.toFen(refundAmount),
          total: this.toFen(orderAmount),
          currency: 'CNY',
        },
      },
      config,
    );

    const status = String(response.status || 'PROCESSING').toUpperCase();
    await this.supplementOrderService.recordRefundRequest(order.id, {
      outRefundNo,
      amount: refundAmount,
      reason,
      status,
    });

    return {
      outRefundNo,
      refundId: response.refund_id ?? null,
      status,
      amount: refundAmount,
      reused: false,
    };
  }

  /** 退款成功统一收尾：case RESOLVED；PAID/PACKED 订单取消；已发货只记退款、不覆盖履约状态 */
  private async finalizeSupplementCaseRefundSuccess(
    caseRow: {
      id: string;
      orderId: string;
      refundId: string | null;
      refundAmount?: unknown;
      refundOutNo?: string | null;
    },
    refundId: string | null,
    successTime: Date | null,
  ): Promise<string | null> {
    const orderStatus = await this.prisma.$transaction(async (tx) => {
      await tx.aftersaleCase.update({
        where: { id: caseRow.id },
        data: {
          status: 'RESOLVED',
          refundStatus: 'SUCCESS',
          refundId: refundId ?? caseRow.refundId,
          refundedAt: successTime ?? new Date(),
          resolvedAt: successTime ?? new Date(),
        },
      });
      const order = await tx.supplementOrder.findUnique({
        where: { id: caseRow.orderId },
      });
      if (order) {
        // 订单级的退款结果也要落下来：顾客列表/详情靠它显示「已退款」。
        // 注意：已发货/已完成的单不把 status 改成 CANCELLED，
        // 履约状态保留，退款只体现在 refundStatus/refundAmount。
        const refundAmount = this.toMoneyNumber(
          caseRow.refundAmount ?? order.amountTotal,
        );
        const refundPatch = {
          refundStatus: 'SUCCESS',
          refundAmount,
          refundedAt: successTime ?? new Date(),
          ...(refundId ? { refundId } : {}),
          ...(caseRow.refundOutNo ? { refundOutNo: caseRow.refundOutNo } : {}),
        };
        if (order.status === 'PACKED') {
          await tx.supplementOrder.update({
            where: { id: order.id },
            data: {
              ...refundPatch,
              status: 'CANCELLED',
              cancelledAt: successTime ?? new Date(),
              cancellationReason: '未发货全额退款',
            },
          });
        } else {
          await tx.supplementOrder.update({
            where: { id: order.id },
            data: refundPatch,
          });
        }
      }
      await tx.supplementOrderEvent.create({
        data: {
          orderId: caseRow.orderId,
          type: 'REFUNDED',
          actorType: 'SYSTEM',
          reason: '微信退款成功',
          metadata: { caseId: caseRow.id, refundId },
        },
      });
      return order?.status ?? null;
    });

    if (orderStatus === 'PAID') {
      try {
        await this.supplementOrderService.cancelOrder(
          caseRow.orderId,
          { reason: '未分装退款取消' },
          undefined,
          { type: 'SYSTEM' },
        );
      } catch (error) {
        this.logger.warn(
          `Supplement PAID cancel after refund failed: order=${caseRow.orderId}: ${
            (error as Error).message
          }`,
        );
      }
    }
    await this.supplementNotificationService?.notify(
      caseRow.orderId,
      'REFUNDED',
    );
    return orderStatus;
  }

  /** 微信退款回调中的补剂订单分支 */
  private async handleSupplementRefundNotify(
    decrypted: Record<string, unknown>,
    outRefundNo: string,
  ) {
    const refundStatus = String(
      decrypted.refund_status || decrypted.status || '',
    ).toUpperCase();
    const successTime = this.parseWechatTime(decrypted.success_time);
    const refundId = decrypted.refund_id
      ? String(decrypted.refund_id)
      : null;

    // 新售后 case 优先；找不到再回退旧订单字段（兼容存量）
    const caseRow = await this.prisma.aftersaleCase.findFirst({
      where: { refundOutNo: outRefundNo },
    });
    if (caseRow) {
      if (refundStatus === 'SUCCESS') {
        if (
          caseRow.status === 'RESOLVED' &&
          String(caseRow.refundStatus || '').toUpperCase() === 'SUCCESS'
        ) {
          return { handled: true, refundStatus };
        }
        await this.finalizeSupplementCaseRefundSuccess(
          caseRow,
          refundId,
          successTime,
        );
      } else {
        await this.prisma.aftersaleCase.update({
          where: { id: caseRow.id },
          data: {
            status: 'PROCESSING',
            refundStatus,
            refundId: refundId ?? caseRow.refundId,
          },
        });
      }
      return { handled: true, refundStatus };
    }

    const priceDiffOrder = await this.prisma.supplementOrder.findFirst({
      where: { priceDiffRefundOutNo: outRefundNo },
    });
    if (priceDiffOrder) {
      await this.applySupplementPriceDiffRefundResult(priceDiffOrder.id, {
        status: refundStatus,
        refundId,
        successTime,
      });
      return { handled: true, refundStatus };
    }

    const order = await this.prisma.supplementOrder.findFirst({
      where: { refundOutNo: outRefundNo },
    });
    if (!order) {
      this.logger.warn(
        `Wechat supplement refund notify ignored: case/order not found, outRefundNo=${outRefundNo}`,
      );
      return { handled: false, refundStatus: '' };
    }

    await this.supplementOrderService.applyRefundResult(order.id, {
      status: refundStatus,
      refundId,
      successTime,
    });

    return { handled: true, refundStatus };
  }

  /**
   * 补剂订单发货后自动发起「调品退差」微信部分退款（幂等，可一键重试）。
   * 独立于整单取消/售后退款：成功后不改订单 status、不触碰 order.refundStatus。
   */
  async createSupplementPriceDiffRefund(input: {
    orderId: string;
    adminId?: string | null;
  }): Promise<{
    outRefundNo: string | null;
    refundId: string | null;
    status: string;
    amount: number;
    reused: boolean;
  }> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: input.orderId },
    });
    if (!order) {
      throw new NotFoundException('补剂订单不存在');
    }
    const diffAmount = this.toMoneyNumber(order.priceDiffRefundAmount);
    if (!(diffAmount > 0)) {
      throw new BadRequestException('该订单没有待退的调品差价');
    }

    const currentStatus = String(order.priceDiffRefundStatus || '').toUpperCase();
    if (
      currentStatus === 'SUCCESS' ||
      currentStatus === 'PENDING' ||
      currentStatus === 'PROCESSING'
    ) {
      return {
        outRefundNo: order.priceDiffRefundOutNo,
        refundId: order.priceDiffRefundId,
        status: currentStatus,
        amount: diffAmount,
        reused: true,
      };
    }

    if (order.paymentMethod !== 'WECHAT_PAY') {
      throw new BadRequestException('该订单不是微信线上支付，请走线下退差登记');
    }

    const paid = this.toMoneyNumber(order.amountTotal);
    if (paid <= 0) {
      throw new BadRequestException('0 元订单无法退款');
    }

    const otherCases = await this.prisma.aftersaleCase.findMany({
      where: {
        orderType: 'SUPPLEMENT',
        orderId: order.id,
        refundStatus: { in: ['SUCCESS', 'PENDING', 'PROCESSING'] },
      },
      select: { refundAmount: true },
    });
    const used = otherCases.reduce(
      (sum, item) => sum + this.toMoneyNumber(item.refundAmount),
      0,
    );
    if (diffAmount > paid - used + 0.001) {
      throw new BadRequestException(
        `调品退差金额超出可退余额（已占 ${used.toFixed(2)} / 实付 ${paid.toFixed(2)}）`,
      );
    }

    const config = await this.getRuntimePaymentConfig();
    this.assertConfigReady(config);
    if (!config.allowRefund) {
      throw new BadRequestException('线上退款未启用，请先在后台支付配置中开启');
    }

    const compactOrderNo = order.orderNo.replace(/[^0-9A-Za-z]/g, '');
    let outRefundNo =
      order.priceDiffRefundOutNo && currentStatus === 'FAILED'
        ? order.priceDiffRefundOutNo
        : `RFSPD${compactOrderNo}${Date.now().toString(36).toUpperCase()}`.slice(
            0,
            64,
          );

    const claimWhere = {
      id: order.id,
      OR: [
        { priceDiffRefundStatus: null },
        { priceDiffRefundStatus: { in: ['PENDING_SHIP', 'FAILED', 'ABNORMAL', 'CLOSED'] } },
      ],
    };
    const claimed = await this.prisma.supplementOrder.updateMany({
      where: claimWhere,
      data: {
        priceDiffRefundStatus: 'PENDING',
        priceDiffRefundOutNo: outRefundNo,
        priceDiffRefundError: null,
      },
    });
    if (claimed.count !== 1) {
      const latest = await this.prisma.supplementOrder.findUnique({
        where: { id: order.id },
      });
      return {
        outRefundNo: latest?.priceDiffRefundOutNo ?? null,
        refundId: latest?.priceDiffRefundId ?? null,
        status: String(latest?.priceDiffRefundStatus || 'PROCESSING').toUpperCase(),
        amount: diffAmount,
        reused: true,
      };
    }

    let response: { refund_id?: string; status?: string; message?: string };
    try {
      response = await this.callWechatPay<{
        refund_id?: string;
        status?: string;
        message?: string;
      }>(
        'POST',
        '/v3/refund/domestic/refunds',
        {
          out_trade_no: order.orderNo,
          out_refund_no: outRefundNo,
          reason: '补剂调整自动退差',
          notify_url: config.refundNotifyUrl || config.notifyUrl,
          amount: {
            refund: this.toFen(diffAmount),
            total: this.toFen(paid),
            currency: 'CNY',
          },
        },
        config,
      );
    } catch (error) {
      const errMsg =
        error instanceof Error ? error.message.slice(0, 480) : String(error).slice(0, 480);
      await this.prisma.supplementOrder.update({
        where: { id: order.id },
        data: {
          priceDiffRefundStatus: 'FAILED',
          priceDiffRefundError: errMsg,
        },
      });
      throw error;
    }

    const status = String(response.status || 'PROCESSING').toUpperCase();
    const refundId = response.refund_id || null;
    await this.applySupplementPriceDiffRefundResult(order.id, {
      status,
      refundId,
      successTime: status === 'SUCCESS' ? new Date() : null,
      adminId: input.adminId ?? null,
    });

    return {
      outRefundNo,
      refundId,
      status,
      amount: diffAmount,
      reused: false,
    };
  }

  /** 应用补剂调品退差的微信结果（绝不取消订单、不覆盖整单 refundStatus） */
  private async applySupplementPriceDiffRefundResult(
    orderId: string,
    input: {
      status: string;
      refundId?: string | null;
      successTime?: Date | null;
      adminId?: string | null;
    },
  ): Promise<void> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
    });
    if (!order) return;

    const status = String(input.status || '').toUpperCase();
    if (
      String(order.priceDiffRefundStatus || '').toUpperCase() === 'SUCCESS' &&
      status === 'SUCCESS'
    ) {
      return;
    }

    const now = input.successTime ?? new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.supplementOrder.update({
        where: { id: orderId },
        data: {
          priceDiffRefundStatus: status,
          ...(input.refundId ? { priceDiffRefundId: input.refundId } : {}),
          ...(status === 'SUCCESS'
            ? { priceDiffRefundedAt: now, priceDiffRefundError: null }
            : {}),
        },
      });
      if (status === 'SUCCESS') {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: 'REFUNDED',
            actorType: input.adminId ? 'ADMIN' : 'SYSTEM',
            actorId: input.adminId ?? null,
            reason: `补剂调整差价自动原路退回 ¥${this.toMoneyNumber(order.priceDiffRefundAmount).toFixed(2)}`,
            metadata: {
              kind: 'PRICE_DIFF_WECHAT',
              amount: this.toMoneyNumber(order.priceDiffRefundAmount),
              refundId: input.refundId ?? null,
              outRefundNo: order.priceDiffRefundOutNo ?? null,
            },
          },
        });
      }
    });
  }

  private toSupplementOutRefundNo(orderNo: string) {
    const suffix = new Date()
      .toISOString()
      .replace(/\D/g, '')
      .slice(0, 14);
    const random = randomBytes(2).toString('hex').toUpperCase();
    const compact = orderNo.replace(/[^0-9A-Za-z]/g, '');
    return `RFSP${compact}${suffix}${random}`;
  }

  private toSupplementCaseOutRefundNo(caseNo: string) {
    // 确定性编号：同一售后 case 无论重试多少次都是同一个 out_refund_no
    const compact = caseNo.replace(/[^0-9A-Za-z]/g, '').slice(0, 48);
    return `RFSP${compact}`;
  }

  private async getRuntimePaymentConfig(): Promise<RuntimePaymentConfig> {
    return this.prisma.paymentConfig.upsert({
      where: { id: 'singleton' },
      create: {},
      update: {},
      select: {
        enabled: true,
        provider: true,
        mode: true,
        appId: true,
        mchId: true,
        merchantSerialNumber: true,
        apiV3Key: true,
        privateKeyPem: true,
        notifyUrl: true,
        refundNotifyUrl: true,
        paymentTimeoutMinutes: true,
        autoCloseUnpaid: true,
        allowRefund: true,
      },
    });
  }

  private async resolvePayerOpenid(
    customerId: string,
    appId: string,
    phone?: string | null,
  ): Promise<string | null> {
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

    const normalizedPhone = phone?.trim();
    if (!normalizedPhone) {
      return null;
    }

    const phoneIdentity = await this.prisma.userWechatIdentity.findFirst({
      where: {
        appId,
        user: {
          phone: normalizedPhone,
        },
      },
      orderBy: {
        lastLoginAt: 'desc',
      },
      select: {
        id: true,
        openid: true,
        userId: true,
      },
    });

    if (!phoneIdentity?.openid) {
      return null;
    }

    if (phoneIdentity.userId !== customerId) {
      await this.prisma.userWechatIdentity.update({
        where: { id: phoneIdentity.id },
        data: {
          userId: customerId,
          lastLoginAt: new Date(),
        },
      });
    }

    return phoneIdentity.openid;
  }

  private assertConfigReady(config: RuntimePaymentConfig) {
    if (!config.enabled) {
      throw new BadRequestException('支付配置未启用，请先在后台支付配置中开启');
    }

    if (config.provider !== 'WECHAT_PAY') {
      throw new BadRequestException('当前支付服务商不是微信支付');
    }

    const missing: string[] = [];
    if (!config.appId) missing.push('小程序 AppID');
    if (!config.mchId) missing.push('微信支付商户号');
    if (!config.merchantSerialNumber) missing.push('商户 API 证书序列号');
    if (!config.apiV3Key) missing.push('APIv3 密钥');
    if (!config.privateKeyPem) missing.push('商户 API 私钥');
    if (!config.notifyUrl) missing.push('支付回调地址');

    if (missing.length > 0) {
      throw new BadRequestException(
        `支付配置未完成，请在后台支付配置中补充：${missing.join('、')}`,
      );
    }
  }

  private async callWechatPay<T>(
    method: 'POST' | 'GET',
    path: string,
    body: unknown,
    config: RuntimePaymentConfig,
  ): Promise<T> {
    const bodyText = body ? JSON.stringify(body) : '';
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonceStr = this.createNonce();
    const signature = this.sign(
      `${method}\n${path}\n${timestamp}\n${nonceStr}\n${bodyText}\n`,
      config.privateKeyPem!,
    );

    const authorization =
      `WECHATPAY2-SHA256-RSA2048 mchid="${config.mchId}",` +
      `nonce_str="${nonceStr}",` +
      `signature="${signature}",` +
      `timestamp="${timestamp}",` +
      `serial_no="${config.merchantSerialNumber}"`;

    const response = await fetch(`${this.wechatPayBaseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: authorization,
        'Content-Type': 'application/json',
        'User-Agent': 'SevenKitchen/1.0',
      },
      body: bodyText || undefined,
    });

    const text = await response.text();
    const data = text ? JSON.parse(text) : {};

    if (!response.ok) {
      this.logger.error(
        `Wechat Pay API error ${response.status}: ${this.maskWechatError(data)}`,
      );
      throw new BadRequestException(
        `微信支付接口失败：${data?.message || data?.code || response.status}`,
      );
    }

    return data as T;
  }

  private decryptResource(
    ciphertext: string,
    nonce: string,
    associatedData: string,
    apiV3Key: string,
  ) {
    const ciphertextBuffer = Buffer.from(ciphertext, 'base64');
    const authTag = ciphertextBuffer.subarray(ciphertextBuffer.length - 16);
    const data = ciphertextBuffer.subarray(0, ciphertextBuffer.length - 16);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(apiV3Key, 'utf8'),
      Buffer.from(nonce, 'utf8'),
    );
    decipher.setAuthTag(authTag);
    decipher.setAAD(Buffer.from(associatedData, 'utf8'));
    const decoded = Buffer.concat([decipher.update(data), decipher.final()]);
    return JSON.parse(decoded.toString('utf8'));
  }

  private sign(message: string, privateKeyPem: string): string {
    const signer = createSign('RSA-SHA256');
    signer.update(message);
    signer.end();
    return signer.sign(privateKeyPem, 'base64');
  }

  private createNonce() {
    return randomBytes(16).toString('hex');
  }

  private toOutTradeNo(orderId: string) {
    return orderId.replace(/-/g, '');
  }

  private toOutRefundNo(orderId: string) {
    const suffix = new Date()
      .toISOString()
      .replace(/\D/g, '')
      .slice(0, 14);
    const random = randomBytes(2).toString('hex').toUpperCase();
    return `RF${this.toOutTradeNo(orderId)}${suffix}${random}`;
  }

  private fromOutTradeNo(outTradeNo: string) {
    const normalized = outTradeNo.trim();
    if (/^[0-9a-f]{32}$/i.test(normalized)) {
      return normalized.replace(
        /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
        '$1-$2-$3-$4-$5',
      );
    }
    return normalized;
  }

  private buildWechatOrderInfo(
    order: {
      id: string;
      customerId: string;
      createdAt: Date;
      amountTotal: unknown;
      amountShipping?: unknown;
      customer: {
        wechatOpenid?: string | null;
      };
      items?: Array<{
        id: string;
        recipeId?: string | null;
        recipeSnapshot?: unknown;
        packageCount?: number | null;
        totalPrice?: unknown;
      }>;
    },
    outTradeNo: string,
    totalFen: number,
    prepayId: string,
    payerOpenid: string,
  ): WechatOrderInfo {
    const productInfos = (order.items || []).map((item, index) => {
      const recipeId = item.recipeId || this.extractRecipeId(item.recipeSnapshot);
      const title = this.extractRecipeName(item.recipeSnapshot) || 'Setar赛文的食堂 鲜食';
      const coverImageUrl = this.extractRecipeCoverImage(item.recipeSnapshot);
      const path = recipeId
        ? `pages/recipe-detail/index?id=${recipeId}`
        : `pages/order-detail/index?id=${outTradeNo}`;

      return {
        out_product_id: recipeId || item.id || `${outTradeNo}-${index + 1}`,
        out_sku_id: item.id || `${outTradeNo}-${index + 1}`,
        product_cnt: 1,
        sale_price: this.toFen(item.totalPrice ?? order.amountTotal),
        path,
        title: title.slice(0, 120),
        ...(coverImageUrl ? { head_img: coverImageUrl } : {}),
      };
    });

    return {
      create_time: this.formatWechatOrderTime(order.createdAt),
      type: 0,
      out_order_id: outTradeNo,
      openid: payerOpenid,
      path: `pages/order-detail/index?id=${outTradeNo}`,
      out_user_id: order.customerId,
      order_detail: {
        product_infos:
          productInfos.length > 0
            ? productInfos
            : [
                {
                  out_product_id: outTradeNo,
                  out_sku_id: outTradeNo,
                  product_cnt: 1,
                  sale_price: totalFen,
                  path: `pages/order-detail/index?id=${outTradeNo}`,
                  title: 'Setar赛文的食堂 鲜食订单',
                },
              ],
        pay_info: {
          pay_method_type: 0,
          prepay_id: prepayId,
          prepay_time: this.formatWechatOrderTime(new Date()),
        },
        price_info: {
          order_price: totalFen,
          freight: this.toFen(order.amountShipping || 0),
        },
      },
    };
  }

  private formatWechatOrderTime(value: Date) {
    const pad = (part: number) => String(part).padStart(2, '0');
    return (
      [value.getFullYear(), pad(value.getMonth() + 1), pad(value.getDate())].join('-') +
      ` ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`
    );
  }

  private shortOrderNo(orderId: string) {
    return this.toOutTradeNo(orderId).slice(-8).toUpperCase();
  }

  private buildOrderDescription(order: {
    id: string;
    items?: Array<{
      recipeSnapshot?: unknown;
      packageCount?: number | null;
      quantityG?: number | null;
    }>;
  }) {
    const items = order.items || [];
    const firstItem = items[0];
    const recipeName = this.extractRecipeName(firstItem?.recipeSnapshot);
    const itemCount = items.length || 1;
    const packageCount = items.reduce(
      (sum, item) => sum + Math.max(0, Number(item.packageCount || 0)),
      0,
    );
    const quantityKg =
      items.reduce(
        (sum, item) => sum + Math.max(0, Number(item.quantityG || 0)),
        0,
      ) / 1000;

    const parts = [
      recipeName || '宠物鲜食',
      itemCount > 1 ? `等${itemCount}件` : '',
      packageCount > 0 ? `${packageCount}袋` : '',
      quantityKg > 0 ? `${Number(quantityKg.toFixed(1))}kg` : '',
    ].filter(Boolean);

    const description = `Setar赛文的食堂 ${parts.join(' ')}`.trim();
    return description.length > 127 ? description.slice(0, 127) : description;
  }

  private extractRecipeName(snapshot: unknown): string {
    if (!snapshot || typeof snapshot !== 'object') return '';
    const value = (snapshot as { name?: unknown }).name;
    return typeof value === 'string' ? value.trim() : '';
  }

  private extractRecipeId(snapshot: unknown): string {
    if (!snapshot || typeof snapshot !== 'object') return '';
    const value = (snapshot as { id?: unknown }).id;
    return typeof value === 'string' ? value.trim() : '';
  }

  private extractRecipeCoverImage(snapshot: unknown): string {
    if (!snapshot || typeof snapshot !== 'object') return '';
    const value = (snapshot as { coverImageUrl?: unknown }).coverImageUrl;
    return typeof value === 'string' ? value.trim() : '';
  }

  private toFen(value: unknown) {
    return Math.round(this.toMoneyNumber(value) * 100);
  }

  private toMoneyNumber(value: unknown) {
    if (typeof value === 'number') return Number(value.toFixed(2));
    if (value && typeof value === 'object' && 'toNumber' in value) {
      return Number((value as { toNumber: () => number }).toNumber().toFixed(2));
    }
    return Number(Number(value || 0).toFixed(2));
  }

  private isRefundInFlight(status: string | null | undefined) {
    return ['PENDING', 'PROCESSING'].includes(String(status || '').toUpperCase());
  }

  private getRefundStatusText(status: string, success: boolean): string {
    if (success) return '退款成功，钱款已原路退回';
    const statusMap: Record<string, string> = {
      PENDING: '退款处理中，等待微信确认',
      PROCESSING: '退款处理中，等待微信确认',
      ABNORMAL: '退款异常，请管理员到微信商户平台核查',
      CLOSED: '退款已关闭，请管理员核查',
      FAILED: '退款发起失败，未确认钱款退回',
    };
    return statusMap[status] || `退款状态：${status}`;
  }

  private parseWechatTime(value: unknown): Date | null {
    if (!value || typeof value !== 'string') return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private mapRefundRecordResult(record: {
    id: string;
    outRefundNo: string;
    refundId: string | null;
    status: string;
    adjustmentId: string | null;
  }, reused: boolean) {
    return {
      outRefundNo: record.outRefundNo,
      refundId: record.refundId ?? null,
      status: record.status,
      adjustmentId: record.adjustmentId,
      recordId: record.id,
      reused,
    };
  }

  private maskWechatError(data: any) {
    if (!data || typeof data !== 'object') {
      return String(data || '');
    }
    return JSON.stringify({
      code: data.code,
      message: data.message,
      detail: data.detail,
    });
  }
}
