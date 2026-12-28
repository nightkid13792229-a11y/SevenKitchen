import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { WechatService } from '../../infrastructure/wechat/wechat.service';
import { CustomerMessageService } from '../message/customer-message.service';

export const SHIPPING_NOTIFICATION_OPTIONS = 'SHIPPING_NOTIFICATION_OPTIONS';

export type ShippingNotificationChoice = 'ACCEPTED' | 'REJECTED';

export interface ShippingNotificationResult {
  success: boolean;
  skipped: boolean;
  message: string;
}

export interface ShippingNotificationPreference {
  orderId: string;
  templateId: string;
  subscriptionStatus: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  sendStatus: 'NOT_SENT' | 'SENT' | 'FAILED' | 'SKIPPED';
  canPrompt: boolean;
}

export interface CustomerShippingNoticePackage {
  carrierCode: string;
  carrierName: string;
  trackingNumber: string;
  totalBags: number;
  weightG: number;
}

export interface CustomerShippingNotice {
  orderId: string;
  orderNo?: string;
  carrierCode: string;
  carrierName: string;
  trackingNumber: string;
  packages?: CustomerShippingNoticePackage[];
  mergedOrderNos?: string[];
  isSplitPackage?: boolean;
  isMergedShipment?: boolean;
  imageUrl: string;
  cookingTips: string;
  storageTips: string;
  damageReminder: string;
}

interface ShippingNotificationOptions {
  templateId?: string;
}

@Injectable()
export class ShippingNotificationService {
  private readonly logger = new Logger(ShippingNotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wechatService: WechatService,
    @Optional()
    @Inject(SHIPPING_NOTIFICATION_OPTIONS)
    private readonly options?: ShippingNotificationOptions,
    @Optional()
    private readonly customerMessageService?: CustomerMessageService,
  ) {}

  private get templateId(): string {
    return (
      this.options?.templateId ||
      process.env.WECHAT_TEMPLATE_SHIPPING_NOTICE ||
      ''
    ).trim();
  }

  getTemplateId(): string {
    return this.templateId;
  }

  async recordCustomerChoice(
    orderId: string,
    customerId: string,
    choice: ShippingNotificationChoice,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId },
      select: { id: true, customerId: true, status: true },
    });

    if (!order) {
      throw new NotFoundException('订单不存在或无权操作');
    }

    const now = new Date();
    const data = {
      templateId: this.templateId || null,
      subscriptionStatus: choice,
      lastPromptedAt: now,
      subscribedAt: choice === 'ACCEPTED' ? now : null,
      declinedAt: choice === 'REJECTED' ? now : null,
    };

    return (this.prisma as any).orderShippingNotification.upsert({
      where: { orderId },
      create: {
        orderId,
        customerId,
        ...data,
      },
      update: data,
    });
  }

  async getCustomerPreference(
    orderId: string,
    customerId: string,
  ): Promise<ShippingNotificationPreference> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId },
      select: { id: true, customerId: true, status: true },
    });

    if (!order) {
      throw new NotFoundException('订单不存在或无权查看');
    }

    const notification = await (this.prisma as any).orderShippingNotification.findUnique({
      where: { orderId },
    });

    return {
      orderId,
      templateId: this.templateId,
      subscriptionStatus: notification?.subscriptionStatus || 'PENDING',
      sendStatus: notification?.sendStatus || 'NOT_SENT',
      canPrompt: this.canPromptForStatus(order.status) && Boolean(this.templateId),
    };
  }

  async getCustomerShippingNotice(
    orderId: string,
    customerId: string,
  ): Promise<CustomerShippingNotice> {
    const order = await (this.prisma.order as any).findFirst({
      where: { id: orderId, customerId },
      include: {
        items: true,
        shipmentOrder: {
          include: {
            shipment: {
              include: {
                packages: {
                  include: { items: true },
                  orderBy: { sortOrder: 'asc' },
                },
                orders: {
                  include: {
                    order: {
                      select: {
                        id: true,
                        orderNo: true,
                        customerId: true,
                        items: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('订单不存在或无权查看');
    }

    const shipment = order.shipmentOrder?.shipment;
    const sameCustomerShipmentOrders = Array.isArray(shipment?.orders)
      ? shipment.orders
          .map((row: any) => row?.order)
          .filter(
            (row: any) => row && row.customerId === customerId,
          )
      : [];

    const mergedOrderNos = Array.from(
      new Set(
        sameCustomerShipmentOrders
          .map((row: any) => this.formatOrderLabel(row))
          .filter(Boolean),
      ),
    ) as string[];

    const isMergedShipment = mergedOrderNos.length > 1;
    const sameCustomerOrderIds = new Set(
      sameCustomerShipmentOrders.map((row: any) => row.id),
    );
    if (sameCustomerOrderIds.size === 0) {
      sameCustomerOrderIds.add(order.id);
    }

    let packages: CustomerShippingNoticePackage[] = [];
    if (Array.isArray(shipment?.packages) && shipment.packages.length > 0) {
      packages = shipment.packages
        .map((pkg: any) => {
          const relevantItems = Array.isArray(pkg.items)
            ? pkg.items.filter((it: any) => sameCustomerOrderIds.has(it.orderId))
            : [];
          const totalBags = relevantItems.reduce(
            (sum: number, it: any) => sum + Number(it.bags || 0),
            0,
          );
          const weightG = relevantItems.reduce(
            (sum: number, it: any) => sum + Number(it.weightG || 0),
            0,
          );
          return {
            carrierCode: pkg.carrierCode || '',
            carrierName: this.getCarrierName(pkg.carrierCode || ''),
            trackingNumber: pkg.trackingNumber || '',
            totalBags,
            weightG: weightG || Number(pkg.weightG || 0),
          };
        })
        .filter((pkg: CustomerShippingNoticePackage) => Boolean(pkg.trackingNumber));
    }

    if (packages.length === 0 && order.trackingNumber) {
      packages = [
        {
          carrierCode: order.carrierCode || '',
          carrierName: this.getCarrierName(order.carrierCode || ''),
          trackingNumber: order.trackingNumber || '',
          totalBags: (order.items || []).reduce(
            (sum: number, it: any) => sum + this.countItemBags(it),
            0,
          ),
          weightG: (order.items || []).reduce(
            (sum: number, it: any) => sum + Math.round(Number(it.quantityG || 0)),
            0,
          ),
        },
      ];
    }

    const allCookingItems = isMergedShipment
      ? sameCustomerShipmentOrders.flatMap((row: any) =>
          Array.isArray(row.items) ? row.items : [],
        )
      : order.items || [];

    const primaryPkg = packages[0];
    const carrierCode = primaryPkg?.carrierCode || order.carrierCode || '';
    const trackingNumber = primaryPkg?.trackingNumber || order.trackingNumber || '';

    return {
      orderId,
      orderNo: this.formatOrderLabel(order),
      carrierCode,
      carrierName: this.getCarrierName(carrierCode),
      trackingNumber,
      packages,
      mergedOrderNos: isMergedShipment ? mergedOrderNos : [],
      isSplitPackage: packages.length > 1,
      isMergedShipment,
      imageUrl: this.getNoticeImageUrl(
        allCookingItems.length > 0 ? allCookingItems : order.items || [],
      ),
      cookingTips: this.buildCookingTips(
        allCookingItems.length > 0 ? allCookingItems : order.items || [],
      ),
      storageTips:
        '保存方式：-18℃ 冷冻保存，保质期 6 个月；-4℃ 冷藏保存，保质期 2 天。拆袋后常温保存不超过 6 小时；拆袋后冷藏保存不超过 24 小时。',
      damageReminder:
        '货损提醒：收货后如发现产品已完全解冻甚至变质，请第一时间拍照或录像留证并联系客服，可无理由退换货。',
    };
  }

  /**
   * 一票发货统一通知入口（支持单票、多单合包、一单拆多包）：
   * - 同顾客合包只发 1 条站内信（100% 必达）+ 至多 1 条微信订阅消息（不刷屏）；
   * - 其余同票已订阅记录标记为 SKIPPED，避免残留 NOT_SENT。
   */
  async sendForShipment(
    orderIds: string[],
    shipmentPackages?: Array<{ carrierCode: string; trackingNumber: string }>,
  ): Promise<ShippingNotificationResult> {
    const uniqueOrderIds = Array.from(new Set(orderIds.filter(Boolean)));
    if (uniqueOrderIds.length === 0) {
      return { success: false, skipped: true, message: '无订单可通知' };
    }

    if (uniqueOrderIds.length === 1 && (!shipmentPackages || shipmentPackages.length <= 1)) {
      return this.sendForOrder(uniqueOrderIds[0]);
    }

    const orders = await (this.prisma.order as any).findMany({
      where: { id: { in: uniqueOrderIds } },
      include: {
        customer: {
          select: { id: true, wechatOpenid: true },
        },
        items: true,
      },
      orderBy: [{ orderNo: 'asc' }, { createdAt: 'asc' }],
    });

    if (!Array.isArray(orders) || orders.length === 0) {
      return { success: false, skipped: true, message: '订单不存在' };
    }

    // 按 customerId 分组（常规合单同一顾客，按顾客分组确保不会串人）
    const groups = new Map<string, any[]>();
    for (const order of orders) {
      const cid = String(order.customerId || order.customer?.id || '');
      if (!cid) continue;
      const list = groups.get(cid) ?? [];
      list.push(order);
      groups.set(cid, list);
    }

    let lastResult: ShippingNotificationResult = {
      success: true,
      skipped: false,
      message: '发货通知处理完成',
    };

    for (const [customerId, groupOrders] of groups.entries()) {
      const primaryOrder = groupOrders[0];
      const normalizedPkgs =
        Array.isArray(shipmentPackages) && shipmentPackages.length > 0
          ? shipmentPackages.filter((p) => Boolean(p?.trackingNumber))
          : Array.from(
              new Map(
                groupOrders
                  .filter((o) => Boolean(o.trackingNumber))
                  .map((o) => [
                    o.trackingNumber,
                    {
                      carrierCode: o.carrierCode || 'SF',
                      trackingNumber: o.trackingNumber,
                    },
                  ]),
              ).values(),
            );

      const primaryPkg = normalizedPkgs[0] || {
        carrierCode: primaryOrder.carrierCode || 'SF',
        trackingNumber: primaryOrder.trackingNumber || '',
      };

      const orderLabels = groupOrders.map((o) => this.formatOrderLabel(o));
      const trackingList = normalizedPkgs
        .map((p) => p.trackingNumber)
        .filter(Boolean);

      // 1) 写 1 条站内信（无论是否订阅微信消息、无论线上还是线下收款，100% 必达）
      await this.sendInAppShippingMessage({
        customerId,
        primaryOrderId: primaryOrder.id,
        orderType: primaryOrder.type,
        orderLabels,
        carrierCode: primaryPkg.carrierCode,
        trackingNumbers:
          trackingList.length > 0
            ? trackingList
            : primaryPkg.trackingNumber
              ? [primaryPkg.trackingNumber]
              : [],
      });

      // 2) 合并发送至多 1 条微信订阅消息
      const groupOrderIds = groupOrders.map((o) => o.id);
      const notifications = await (
        this.prisma as any
      ).orderShippingNotification.findMany({
        where: { orderId: { in: groupOrderIds } },
      });

      const acceptedRows = (Array.isArray(notifications) ? notifications : []).filter(
        (row: any) =>
          row.subscriptionStatus === 'ACCEPTED' && row.sendStatus !== 'SENT',
      );

      if (acceptedRows.length === 0) {
        lastResult = {
          success: true,
          skipped: true,
          message: '站内信已发送，顾客未订阅微信发货通知',
        };
        continue;
      }

      const chosenRow = acceptedRows[0];
      const otherRows = acceptedRows.slice(1);

      const templateId = chosenRow.templateId || this.templateId;
      if (!templateId) {
        await this.markFailed(chosenRow.orderId, '发货通知模板未配置');
        lastResult = {
          success: false,
          skipped: true,
          message: '发货通知模板未配置',
        };
        continue;
      }

      if (!primaryPkg.trackingNumber || !primaryPkg.carrierCode) {
        await this.markFailed(chosenRow.orderId, '订单物流信息不完整');
        lastResult = {
          success: false,
          skipped: true,
          message: '订单物流信息不完整',
        };
        continue;
      }

      const openid = primaryOrder.customer?.wechatOpenid;
      if (!openid) {
        await this.markFailed(chosenRow.orderId, '顾客缺少微信 openid');
        lastResult = {
          success: false,
          skipped: true,
          message: '顾客缺少微信 openid',
        };
        continue;
      }

      const isMerged = groupOrders.length > 1;
      const pkgCount = Math.max(1, normalizedPkgs.length);
      const thing2Value = isMerged
        ? `Setar赛文的食堂${groupOrders.length}笔合包单`.slice(0, 20)
        : 'Setar赛文的食堂订单';
      const thing6Value = isMerged
        ? `${groupOrders.length}笔订单合包发出，点此看说明`.slice(0, 20)
        : pkgCount > 1
          ? `共${pkgCount}个包裹发出，点此看说明`.slice(0, 20)
          : '点击查看加热保存说明';

      const response = await this.wechatService.sendSubscriptionMessage({
        touser: openid,
        template_id: templateId,
        page: `pages/order-shipping-notice/index?orderId=${primaryOrder.id}`,
        data: {
          thing2: { value: thing2Value },
          thing5: {
            value: this.getCarrierName(primaryPkg.carrierCode).slice(0, 20),
          },
          character_string1: {
            value: primaryPkg.trackingNumber.slice(0, 32),
          },
          time4: {
            value: this.formatWechatTime(primaryOrder.shippedAt || new Date()),
          },
          thing6: { value: thing6Value },
        },
      });

      if (!response.success) {
        await this.markFailed(
          chosenRow.orderId,
          response.error || '微信订阅消息发送失败',
        );
        lastResult = {
          success: false,
          skipped: false,
          message: response.error || '微信订阅消息发送失败',
        };
        continue;
      }

      const normalizedMsgId =
        response.msgid !== undefined &&
        response.msgid !== null &&
        String(response.msgid).trim() !== ''
          ? String(response.msgid)
          : null;

      await (this.prisma as any).orderShippingNotification.update({
        where: { orderId: chosenRow.orderId },
        data: {
          sendStatus: 'SENT',
          sentAt: new Date(),
          msgid: normalizedMsgId,
          errorMessage: null,
        },
      });

      for (const extraRow of otherRows) {
        await (this.prisma as any).orderShippingNotification.update({
          where: { orderId: extraRow.orderId },
          data: {
            sendStatus: 'SKIPPED',
            errorMessage: '合包发货已合并发送',
          },
        });
      }

      lastResult = {
        success: true,
        skipped: false,
        message: '发货订阅通知已发送',
      };
    }

    return lastResult;
  }

  async sendForOrder(orderId: string): Promise<ShippingNotificationResult> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: {
          select: { id: true, wechatOpenid: true },
        },
        items: true,
      },
    });

    // 无论顾客是否订阅微信消息，先写 1 条站内信兜底（100% 必达）
    if (order && order.trackingNumber && order.carrierCode) {
      const customerId = order.customerId || order.customer?.id;
      if (customerId) {
        await this.sendInAppShippingMessage({
          customerId,
          primaryOrderId: order.id,
          orderType: (order as any).type,
          orderLabels: [this.formatOrderLabel(order)],
          carrierCode: order.carrierCode,
          trackingNumbers: [order.trackingNumber],
        });
      }
    }

    const notification = await (this.prisma as any).orderShippingNotification.findUnique({
      where: { orderId },
    });

    if (!notification || notification.subscriptionStatus !== 'ACCEPTED') {
      return {
        success: false,
        skipped: true,
        message: '顾客未订阅发货通知',
      };
    }

    if (notification.sendStatus === 'SENT') {
      return {
        success: true,
        skipped: true,
        message: '发货订阅通知此前已发送',
      };
    }

    const templateId = notification.templateId || this.templateId;
    if (!templateId) {
      await this.markFailed(orderId, '发货通知模板未配置');
      return {
        success: false,
        skipped: true,
        message: '发货通知模板未配置',
      };
    }

    if (!order || !order.trackingNumber || !order.carrierCode) {
      await this.markFailed(orderId, '订单物流信息不完整');
      return {
        success: false,
        skipped: true,
        message: '订单物流信息不完整',
      };
    }

    if (!order.customer?.wechatOpenid) {
      await this.markFailed(orderId, '顾客缺少微信 openid');
      return {
        success: false,
        skipped: true,
        message: '顾客缺少微信 openid',
      };
    }

    const response = await this.wechatService.sendSubscriptionMessage({
      touser: order.customer.wechatOpenid,
      template_id: templateId,
      page: `pages/order-shipping-notice/index?orderId=${order.id}`,
      data: {
        thing2: { value: 'Setar赛文的食堂订单' },
        thing5: { value: this.getCarrierName(order.carrierCode).slice(0, 20) },
        character_string1: { value: order.trackingNumber.slice(0, 32) },
        time4: { value: this.formatWechatTime(order.shippedAt || new Date()) },
        thing6: { value: '点击查看加热保存说明' },
      },
    });

    if (!response.success) {
      await this.markFailed(orderId, response.error || '微信订阅消息发送失败');
      return {
        success: false,
        skipped: false,
        message: response.error || '微信订阅消息发送失败',
      };
    }

    const normalizedMsgId =
      response.msgid !== undefined &&
      response.msgid !== null &&
      String(response.msgid).trim() !== ''
        ? String(response.msgid)
        : null;

    await (this.prisma as any).orderShippingNotification.update({
      where: { orderId },
      data: {
        sendStatus: 'SENT',
        sentAt: new Date(),
        msgid: normalizedMsgId,
        errorMessage: null,
      },
    });

    return {
      success: true,
      skipped: false,
      message: '发货订阅通知已发送',
    };
  }

  private async sendInAppShippingMessage(params: {
    customerId: string;
    primaryOrderId: string;
    orderType?: string | null;
    orderLabels: string[];
    carrierCode: string;
    trackingNumbers: string[];
  }): Promise<void> {
    if (!this.customerMessageService) return;
    const carrierName = this.getCarrierName(params.carrierCode);
    const trackingText = params.trackingNumbers.join('、') || '—';
    const orderCount = params.orderLabels.length;
    const pkgCount = params.trackingNumbers.length;
    const isTasting = params.orderType === 'TASTING_PACK';
    const orderKind = isTasting ? '试吃装订单' : '鲜食订单';

    let title: string;
    let body: string;
    if (orderCount > 1) {
      title = `${orderCount}笔${orderKind}已合包发出`;
      body =
        pkgCount > 1
          ? `您的订单 ${params.orderLabels.join('、')} 已合并分为 ${pkgCount} 个包裹发出（${carrierName}，单号 ${trackingText}）。点击查看全部运单号与加热保存说明。`
          : `您的订单 ${params.orderLabels.join('、')} 已合包发出（${carrierName}，单号 ${trackingText}）。点击查看物流单号、加热与保存说明。`;
    } else if (pkgCount > 1) {
      title = `${orderKind}已拆包发出（共${pkgCount}个包裹）`;
      body = `您的${orderKind} ${params.orderLabels[0]} 已分为 ${pkgCount} 个包裹发出（${carrierName}，单号 ${trackingText}）。点击查看全部运单号与加热保存说明。`;
    } else {
      title = `${orderKind}已发货`;
      body = `您的${orderKind} ${params.orderLabels[0]} 已发出（${carrierName}，单号 ${trackingText}）。点击查看物流单号、加热与保存说明。`;
    }

    try {
      await this.customerMessageService.send({
        customerId: params.customerId,
        category: 'SHIPPING',
        title,
        body,
        linkType: 'SHIPPING',
        linkId: params.primaryOrderId,
      });
    } catch (error) {
      this.logger.warn(
        `[ShippingNotification] 写鲜食发货站内信失败 order=${params.primaryOrderId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private formatOrderLabel(order: { id?: string; orderNo?: string | null }): string {
    const no = String(order?.orderNo || '').trim();
    if (no) return no;
    const id = String(order?.id || '').trim();
    return id ? id.slice(0, 8) : '';
  }

  private countItemBags(item: any): number {
    const plan = Array.isArray(item?.packagePlan) ? item.packagePlan : [];
    if (plan.length > 0) {
      return plan.reduce(
        (sum: number, row: any) => sum + Math.max(0, Number(row?.packageCount || 0)),
        0,
      );
    }
    return Math.max(0, Number(item?.packageCount || 0));
  }

  private async markFailed(orderId: string, errorMessage: string) {
    await (this.prisma as any).orderShippingNotification.update({
      where: { orderId },
      data: {
        sendStatus: 'FAILED',
        errorMessage,
      },
    });
  }

  private getCarrierName(carrierCode: string): string {
    const map: Record<string, string> = {
      SF: '顺丰速运',
      JD: '京东物流',
      YTO: '圆通速递',
      ZTO: '中通快递',
      YD: '韵达速递',
      EMS: 'EMS',
    };
    return map[carrierCode] || carrierCode;
  }

  /** 微信订阅消息 time 字段统一使用北京时间 YYYY-MM-DD HH:mm:ss */
  private formatWechatTime(date: Date): string {
    const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    return (
      [
        shifted.getUTCFullYear(),
        pad(shifted.getUTCMonth() + 1),
        pad(shifted.getUTCDate()),
      ].join('-') +
      ` ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(
        shifted.getUTCSeconds(),
      )}`
    );
  }

  private canPromptForStatus(status: string): boolean {
    return ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING'].includes(status);
  }

  private getNoticeImageUrl(items: any[]): string {
    for (const item of items) {
      const snapshot = item.recipeSnapshot || {};
      if (snapshot.coverImageUrl) {
        return snapshot.coverImageUrl;
      }
    }
    return '';
  }

  private buildCookingTips(items: any[]): string {
    const specs = this.collectPackageSpecs(items);
    const specLines = specs.map((weight) => this.buildCookingLine(weight));
    return [
      '建议优先采用蒸、炖或低温慢煮。不建议使用微波、炒、炸等高温烹饪方式，以免受热不均或影响口感。',
      ...specLines,
      '不同锅具和火力会有差异，请以食物中心不再出现血水作为熟透标准。',
    ].join('\n');
  }

  private collectPackageSpecs(items: any[]): number[] {
    const specs = new Set<number>();
    for (const item of items) {
      const packagePlan = Array.isArray(item.packagePlan)
        ? item.packagePlan
        : [];
      if (packagePlan.length > 0) {
        for (const row of packagePlan) {
          const weight = Number(row?.packageSpecG);
          if (Number.isFinite(weight) && weight > 0) {
            specs.add(weight);
          }
        }
      } else {
        const weight = Number(item.packageSpecG);
        if (Number.isFinite(weight) && weight > 0) {
          specs.add(weight);
        }
      }
    }
    return Array.from(specs).sort((a, b) => a - b);
  }

  private buildCookingLine(weight: number): string {
    if (weight < 100) {
      return `${weight}g/袋：水开后蒸或炖 5-10 分钟。`;
    }
    if (weight <= 200) {
      return `${weight}g/袋：水开后蒸或炖 10-15 分钟。`;
    }
    if (weight <= 400) {
      return `${weight}g/袋：水开后蒸或炖 15-20 分钟。`;
    }
    return `${weight}g/袋：单袋重量较大，请充分解冻后加热，具体时间以实际熟透为准。`;
  }
}
