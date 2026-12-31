import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { WechatService } from '../../infrastructure/wechat/wechat.service';
import { NotificationObservabilityService } from '../analytics/notification-observability.service';

export type SupplementNoticeType =
  | 'SCHEDULED'
  | 'RESCHEDULED'
  | 'SHIPPED'
  | 'AFTERSALE'
  | 'REFUNDED'
  | 'RESHIPPED'
  | 'COMPLETED'
  | 'DELAY'
  | 'AFTERSALE_REJECTED'
  | 'AFTERSALE_RESOLVED';

/**
 * 补剂站内消息 + 订阅消息兜底。
 *
 * 站内消息一定写 CustomerMessage（分类 SHIPPING/AFTERSALE），
 * 订阅消息需要模板 ID + 用户授权；未配置/未授权只记日志，不影响主流程。
 */
const CARRIER_NAME_MAP: Record<string, string> = {
  SF: '顺丰速运',
  YTO: '圆通速递',
  ZTO: '中通快递',
  STO: '申通快递',
  YD: '韵达快递',
  JD: '京东物流',
  EMS: '中国邮政EMS',
  YZPY: '邮政快递包裹',
  JTSD: '极兔速递',
  DBKD: '德邦快递',
  DBL: '德邦快递',
  HTKY: '百世快递',
  ZJS: '宅急送',
  SHUNFENG: '顺丰速运',
};

function resolveCarrierLabel(code: string | null | undefined): string {
  const raw = String(code || '').trim();
  if (!raw) return '快递';
  return CARRIER_NAME_MAP[raw.toUpperCase()] || raw;
}

function formatAmountShort(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value)
    ? String(value)
    : String(Math.round(value * 100) / 100);
}

/** 微信订阅消息 time 字段要求北京时间 YYYY-MM-DD HH:mm:ss */
function formatShanghaiWechatTime(input: Date): string {
  const shifted = new Date(input.getTime() + 8 * 60 * 60 * 1000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const hour = String(shifted.getUTCHours()).padStart(2, '0');
  const minute = String(shifted.getUTCMinutes()).padStart(2, '0');
  const second = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
}

function formatShanghaiDateAtNine(input: Date): string {
  const datePart = input.toISOString().slice(0, 10);
  return `${datePart} 09:00:00`;
}

@Injectable()
export class SupplementNotificationService {
  private readonly logger = new Logger(SupplementNotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly wechatService?: WechatService,
    @Optional()
    private readonly notificationObserver?: NotificationObservabilityService,
  ) {}

  /** 小程序 requestSubscribeMessage 需要的模板 ID（后台配置优先，未配置的项为 null） */
  async getTemplateIds(): Promise<{
    scheduled: string | null;
    shipped: string | null;
    delay: string | null;
    aftersale: string | null;
  }> {
    const config = await this.prisma.supplementShopConfig
      .findUnique({
        where: { id: 'singleton' },
        select: {
          wechatTemplateScheduled: true,
          wechatTemplateShipped: true,
          wechatTemplateDelay: true,
          wechatTemplateAftersale: true,
        },
      })
      .catch(() => null);
    const order = (process.env.WECHAT_TEMPLATE_SUPPLEMENT_ORDER || '').trim();
    return {
      scheduled:
        (config?.wechatTemplateScheduled || '').trim() ||
        (process.env.WECHAT_TEMPLATE_SUPPLEMENT_SCHEDULED || order || '').trim() ||
        null,
      shipped:
        (config?.wechatTemplateShipped || '').trim() ||
        (process.env.WECHAT_TEMPLATE_SUPPLEMENT_SHIPPED || order || '').trim() ||
        null,
      delay:
        (config?.wechatTemplateDelay || '').trim() ||
        (process.env.WECHAT_TEMPLATE_SUPPLEMENT_DELAY || order || '').trim() ||
        null,
      aftersale:
        (config?.wechatTemplateAftersale || '').trim() ||
        (process.env.WECHAT_TEMPLATE_SUPPLEMENT_AFTERSALE || order || '').trim() ||
        null,
    };
  }

  async notify(
    orderId: string,
    type: SupplementNoticeType,
    detail?: string,
  ): Promise<void> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNo: true,
        userId: true,
        packingDate: true,
        trackingNumber: true,
        carrierCode: true,
        shippedAt: true,
        paymentMethod: true,
        adjustedAt: true,
        adjustmentNote: true,
        priceDiffRefundAmount: true,
        priceDiffSubsidyAmount: true,
        priceDiffRefundStatus: true,
        items: {
          orderBy: { createdAt: 'asc' },
          select: {
            name: true,
            brand: true,
            productModel: true,
            packedAmount: true,
            unit: true,
            originalItemSnapshot: true,
            adjustedAt: true,
          },
        },
      },
    });
    if (!order) return;

    const content = this.buildContent(type, order, detail);
    let inboxOk = false;
    try {
      await this.prisma.customerMessage.create({
        data: {
          customerId: order.userId,
          category: content.category,
          title: content.title,
          body: content.body,
          linkType: 'SUPPLEMENT_ORDER',
          linkId: order.id,
        },
      });
      inboxOk = true;
    } catch (error) {
      this.logger.warn(
        `[SupplementNotification] 站内消息写入失败 order=${orderId}: ${
          (error as Error).message
        }`,
      );
    }
    void this.notificationObserver?.recordInboxDelivery({
      customerId: order.userId,
      category: content.category,
      linkType: 'SUPPLEMENT_ORDER',
      linkId: order.id,
      success: inboxOk,
    });

    const templates = await this.getTemplateIds();
    await this.sendSubscription(order, content, templates, type);
  }

  private buildContent(
    type: SupplementNoticeType,
    order: {
      orderNo: string;
      packingDate: Date | null;
      trackingNumber: string | null;
      carrierCode: string | null;
      paymentMethod?: string | null;
      adjustedAt?: Date | null;
      adjustmentNote?: string | null;
      priceDiffRefundAmount?: unknown;
      priceDiffSubsidyAmount?: unknown;
      priceDiffRefundStatus?: string | null;
      items?: Array<{
        name: string;
        brand: string | null;
        productModel: string | null;
        packedAmount: number;
        unit: string;
        originalItemSnapshot: unknown;
        adjustedAt: Date | null;
      }>;
    },
    detail?: string,
  ): { category: string; title: string; body: string } {
    const date = order.packingDate
      ? order.packingDate.toISOString().slice(0, 10)
      : null;
    switch (type) {
      case 'SCHEDULED':
        return {
          category: 'SHIPPING',
          title: '补剂订单已排期',
          body: `订单 ${order.orderNo} 的预计发货日期为 ${date ?? '待定'}，发货后会通知你。`,
        };
      case 'RESCHEDULED':
        return {
          category: 'SHIPPING',
          title: '补剂分装日期已调整',
          body: `订单 ${order.orderNo} 的预计发货日期调整为 ${date ?? '待定'}，请留意后续发货通知。`,
        };
      case 'SHIPPED': {
        const carrierLabel = resolveCarrierLabel(order.carrierCode);
        const tracking = order.trackingNumber ?? '—';
        const changedItems = (order.items ?? []).filter(
          (item) => item.originalItemSnapshot && typeof item.originalItemSnapshot === 'object',
        );
        const hasAdjustment = Boolean(order.adjustedAt) || changedItems.length > 0;
        if (!hasAdjustment) {
          return {
            category: 'SHIPPING',
            title: '补剂订单已发货',
            body: `您的补剂订单 ${order.orderNo} 已发出（${carrierLabel}，单号 ${tracking}）。点击查看订单详情，可复制单号查询快递进度。`,
          };
        }

        const changeLines = changedItems
          .map((item) => {
            const orig = item.originalItemSnapshot as {
              name?: string;
              packedAmount?: number;
              unit?: string;
            };
            const fromText = `${orig.name || '原补剂'}（每袋${formatAmountShort(Number(orig.packedAmount ?? 0))}${orig.unit || ''}）`;
            const toText = `${item.name}（每袋${formatAmountShort(Number(item.packedAmount))}${item.unit}）`;
            return `• ${fromText} → ${toText}`;
          })
          .join('\n');

        const noteText = (order.adjustmentNote || '').trim();
        const noteLine = noteText ? `调整说明：${noteText}\n` : '';
        const refundAmt = Number(order.priceDiffRefundAmount ?? 0);
        const subsidyAmt = Number(order.priceDiffSubsidyAmount ?? 0);
        const isOnlineWechat = order.paymentMethod === 'WECHAT_PAY';
        const refundStatus = String(order.priceDiffRefundStatus || '').toUpperCase();

        if (refundAmt > 0) {
          const wechatSubmitted =
            isOnlineWechat &&
            ['SUCCESS', 'PROCESSING', 'PENDING'].includes(refundStatus);
          const refundSentence = wechatSubmitted
            ? `本次调整产生的差价 ¥${refundAmt.toFixed(2)} 已自动原路退回您的微信支付账户，请留意查收。`
            : isOnlineWechat
              ? `本次调整产生的差价 ¥${refundAmt.toFixed(2)} 将尽快原路退回您的微信支付账户，请留意查收。`
              : `本次调整产生的差价 ¥${refundAmt.toFixed(2)} 将由客服为您退还，请留意查收。`;
          return {
            category: 'SHIPPING',
            title: wechatSubmitted ? '补剂订单已发货，差价已退回' : '补剂订单已发货',
            body: `您的补剂订单 ${order.orderNo} 已发出（${carrierLabel}，单号 ${tracking}）。\n您的补剂订单经审核，做出以下调整：\n${changeLines}\n${noteLine}${refundSentence}点击查看订单与最新补剂清单。`,
          };
        }

        const noRefundSentence =
          subsidyAmt > 0
            ? '本次调整产生的差价由Setar赛文的食堂承担，您无需补款。'
            : '订单金额不变。';
        return {
          category: 'SHIPPING',
          title: '补剂订单已发货',
          body: `您的补剂订单 ${order.orderNo} 已发出（${carrierLabel}，单号 ${tracking}）。\n您的补剂订单经审核，做出以下调整：\n${changeLines}\n${noteLine}${noRefundSentence}点击查看订单与最新补剂清单。`,
        };
      }
      case 'AFTERSALE':
        return {
          category: 'AFTERSALE',
          title: '补剂售后已受理',
          body: `订单 ${order.orderNo} 的售后申请已收到，处理结果会在这里通知你。`,
        };
      case 'REFUNDED':
        return {
          category: 'AFTERSALE',
          title: '补剂退款已处理',
          body: `订单 ${order.orderNo} 的退款已完成，请留意微信到账通知。`,
        };
      case 'RESHIPPED':
        return {
          category: 'AFTERSALE',
          title: '补剂补发已安排',
          body: `订单 ${order.orderNo} 的补发已安排，发出后会通知你。`,
        };
      case 'COMPLETED':
        return {
          category: 'SHIPPING',
          title: '补剂订单已完成',
          body: `订单 ${order.orderNo} 已完成。如还有问题，可在售后窗口内申请。`,
        };
      case 'DELAY':
        return {
          category: 'SHIPPING',
          title: '补剂发货时间调整',
          body: `订单 ${order.orderNo} 的发货时间需要延后${
            detail ? `：${detail}` : ''
          }。给你带来不便，抱歉。`,
        };
      case 'AFTERSALE_REJECTED':
        return {
          category: 'AFTERSALE',
          title: '补剂售后未通过',
          body: `订单 ${order.orderNo} 的售后申请未通过${
            detail ? `：${detail}` : ''
          }。如有疑问请联系客服。`,
        };
      case 'AFTERSALE_RESOLVED':
        return {
          category: 'AFTERSALE',
          title: '补剂售后已处理',
          body: `订单 ${order.orderNo} 的售后已处理完成${
            detail ? `：${detail}` : ''
          }。`,
        };
    }
  }

  async notifyDelay(orderId: string, reason?: string): Promise<void> {
    await this.notify(orderId, 'DELAY', reason?.trim() || undefined);
  }

  private templateForNotice(
    _content: { category: string; title: string; body: string },
    templates: {
      scheduled: string | null;
      shipped: string | null;
      delay: string | null;
      aftersale: string | null;
    },
    type: SupplementNoticeType,
  ): string {
    if (type === 'DELAY') return templates.delay || '';
    // 老板 2026-12-28 拍板：补剂订单自动完成只发站内信，不再复用发货模板重复推送微信订阅消息
    if (type === 'COMPLETED') return '';
    if (type === 'SHIPPED') return templates.shipped || '';
    if (
      type === 'AFTERSALE' ||
      type === 'REFUNDED' ||
      type === 'RESHIPPED' ||
      type === 'AFTERSALE_REJECTED' ||
      type === 'AFTERSALE_RESOLVED'
    ) {
      return templates.aftersale || '';
    }
    return templates.scheduled || '';
  }

  /**
   * 按各模板在微信公众平台实际绑定的关键词拼 data（2026-12-24 对齐线上模板）：
   * - 排期提醒（养宠日历提醒）：thing1 / thing2 / time3 / thing4
   * - 发货提醒（与鲜食共用发货通知模板）：thing2(订单名称) / thing5(快递公司) / character_string1(快递单号) / time4(发货时间) / thing6(温馨提示)
   * - 延迟提醒（与定制食谱共用订单通知模板）：character_string1(订单编号) / thing1(状态) / thing2(温馨提示)
   * - 售后通知：thing1 / thing2 / thing3 / character_string4 / thing5
   */
  private buildSubscriptionData(
    order: {
      orderNo: string;
      packingDate: Date | null;
      trackingNumber: string | null;
      carrierCode: string | null;
      shippedAt?: Date | null;
    },
    content: { title: string; body: string },
    type: SupplementNoticeType,
  ): Record<string, { value: string }> {
    const packingDateText = order.packingDate
      ? formatShanghaiDateAtNine(new Date(order.packingDate))
      : formatShanghaiWechatTime(new Date());
    const shippedAtText = order.shippedAt
      ? formatShanghaiWechatTime(new Date(order.shippedAt))
      : formatShanghaiWechatTime(new Date());
    if (type === 'SCHEDULED' || type === 'RESCHEDULED') {
      return {
        thing1: { value: '补剂订单' },
        thing2: { value: type === 'SCHEDULED' ? '预计发货' : '发货调整' },
        time3: { value: packingDateText },
        thing4: { value: content.body.slice(0, 20) },
      };
    }
    if (type === 'DELAY') {
      return {
        character_string1: { value: order.orderNo.slice(0, 32) },
        thing1: { value: '发货时间调整' },
        thing2: { value: content.body.slice(0, 20) },
      };
    }
    if (type === 'SHIPPED') {
      return {
        thing2: { value: 'Setar赛文的食堂补剂单' },
        thing5: { value: resolveCarrierLabel(order.carrierCode).slice(0, 20) },
        character_string1: {
          value: (order.trackingNumber || '待更新').slice(0, 32),
        },
        time4: { value: shippedAtText },
        thing6: { value: '点击查看补剂清单与物流' },
      };
    }
    return {
      thing1: { value: '补剂订单' },
      thing2: { value: this.aftersaleTypeLabel(type) },
      thing3: { value: this.aftersaleResultLabel(type) },
      character_string4: { value: order.orderNo.slice(0, 32) },
      thing5: { value: content.body.slice(0, 20) },
    };
  }

  private aftersaleTypeLabel(type: SupplementNoticeType): string {
    if (type === 'REFUNDED') return '退款';
    if (type === 'RESHIPPED') return '补发';
    return '售后';
  }

  private aftersaleResultLabel(type: SupplementNoticeType): string {
    if (type === 'REFUNDED') return '已退款';
    if (type === 'RESHIPPED') return '已补发';
    if (type === 'AFTERSALE_REJECTED') return '已驳回';
    if (type === 'AFTERSALE_RESOLVED') return '已处理';
    return '处理中';
  }

  private async sendSubscription(
    order: {
      id: string;
      orderNo: string;
      userId: string;
      packingDate: Date | null;
      trackingNumber: string | null;
      carrierCode: string | null;
      shippedAt?: Date | null;
    },
    content: { category: string; title: string; body: string },
    templates: {
      scheduled: string | null;
      shipped: string | null;
      delay: string | null;
      aftersale: string | null;
    },
    type: SupplementNoticeType,
  ): Promise<void> {
    const templateId = this.templateForNotice(content, templates, type);
    if (!templateId || !this.wechatService) return;

    if (type === 'SHIPPED' && !(order.trackingNumber || '').trim()) {
      return;
    }

    try {
      const user = await this.prisma.user.findUnique({
        where: { id: order.userId },
        select: { wechatOpenid: true },
      });
      if (!user?.wechatOpenid) return;
      const result = await this.wechatService.sendSubscriptionMessage({
        touser: user.wechatOpenid,
        template_id: templateId,
        page: `pages/supplement-order-detail/index?orderId=${order.id}`,
        data: this.buildSubscriptionData(order, content, type),
      });
      if (result && result.success === false) {
        const err = String(result.error || '');
        if (!err.includes('43101')) {
          this.logger.warn(
            `[SupplementNotification] 订阅消息发送失败（非用户拒收）order=${order.orderNo} type=${type}: ${err}`,
          );
        }
      }
    } catch (error) {
      this.logger.log(
        `[SupplementNotification] 订阅消息未发送（未授权/模板不符）order=${order.orderNo}: ${
          (error as Error).message
        }`,
      );
    }
  }
}
