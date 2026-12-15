import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  CARRIER_NAME_BY_CODE,
  toCarrierCode,
} from '../shipping/carrier-catalog';

export interface OrderBucketSummary {
  total: number;
  pendingPayment: number;
  inProgress: number;
  waitReceive: number;
  completed: number;
  aftersale: number;
}

export type OrderSpotlightType = 'food' | 'supplement' | 'custom';
export type OrderSpotlightStatusGroup =
  | 'PENDING_PAYMENT'
  | 'IN_PROGRESS'
  | 'WAIT_RECEIVE'
  | 'AFTERSALE';

export interface OrderSpotlightItem {
  orderType: OrderSpotlightType;
  /** 鲜食为 order.id；补剂为 supplementOrder.id；定制为 customRecipeOrder.orderId */
  targetId: string;
  tag: string;
  text: string;
  actionLabel: string;
  statusGroup: OrderSpotlightStatusGroup;
  updatedAt: string;
}

export interface CustomerOrderSummary extends OrderBucketSummary {
  byType: {
    food: OrderBucketSummary;
    supplement: OrderBucketSummary;
    custom: OrderBucketSummary;
  };
  spotlights: {
    all: OrderSpotlightItem | null;
    food: OrderSpotlightItem | null;
    supplement: OrderSpotlightItem | null;
    custom: OrderSpotlightItem | null;
  };
}

type StatusCount = { status: string; _count: { _all: number } };

const FOOD_IN_PROGRESS = ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING'];
const SUPPLEMENT_IN_PROGRESS = ['PAID', 'PACKING', 'PACKED'];
const CUSTOM_IN_PROGRESS = ['PAID', 'IN_PROGRESS'];
const OPEN_AFTERSALE = ['PENDING', 'ACCEPTED', 'PROCESSING'];
const OPEN_REFUND = ['PENDING', 'PROCESSING'];
const SUPPLEMENT_OPEN_AFTERSALE_CASES = ['PENDING', 'PROCESSING'];

const SPOTLIGHT_PRIORITY: Record<OrderSpotlightStatusGroup, number> = {
  WAIT_RECEIVE: 4,
  PENDING_PAYMENT: 3,
  AFTERSALE: 2,
  IN_PROGRESS: 1,
};

/**
 * 三类订单的统一计数与活跃进度摘要（2026-10-25 建，2026-12-09 扩展三类分项与进度卡）。
 *
 * 顾客「我的」页的五个快捷数字、三类切换分项与「我的订单」总数必须与三单合一的
 * 订单列表完全同口径：
 * - 定制单有未结调整单或退款申请时归入「售后中」，并从其他档位扣减；
 * - 补剂新售后只写 AftersaleCase 不改 status，同样归入「售后中」并从原档位扣减；
 * - 补剂已发货但退款成功（refundStatus='SUCCESS' 或退款类 AftersaleCase 成功）归入「已完成」，
 *   不再占「待收货」或推送物流 spotlight。
 */
@Injectable()
export class OrderSummaryService {
  constructor(private readonly prisma: PrismaService) {}

  async getCustomerSummary(customerId: string): Promise<CustomerOrderSummary> {
    const [food, supplementRows, custom, customOpen] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['status'],
        where: { customerId },
        _count: { _all: true },
      }),
      this.prisma.supplementOrder.findMany({
        where: { userId: customerId },
        select: { id: true, status: true, refundStatus: true },
      }),
      this.prisma.customRecipeOrder.groupBy({
        by: ['status'],
        where: { customerId },
        _count: { _all: true },
      }),
      this.prisma.customRecipeOrder.groupBy({
        by: ['status'],
        where: {
          customerId,
          OR: [
            { aftersales: { some: { status: { in: OPEN_AFTERSALE as any } } } },
            {
              refundRequests: {
                some: { status: { in: OPEN_REFUND as any } },
              },
            },
          ],
        },
        _count: { _all: true },
      }),
    ]);

    const foodCounts = this.toMap(food as StatusCount[]);
    const customCounts = this.toMap(custom as StatusCount[]);
    const customOpenCounts = this.toMap(customOpen as StatusCount[]);

    const foodSummary: OrderBucketSummary = {
      total: this.sum(foodCounts),
      pendingPayment: this.count(foodCounts, 'PENDING_PAYMENT'),
      inProgress: this.sumStatuses(foodCounts, FOOD_IN_PROGRESS),
      waitReceive: this.count(foodCounts, 'SHIPPED'),
      completed: this.count(foodCounts, 'COMPLETED'),
      aftersale: this.count(foodCounts, 'AFTERSALE'),
    };

    // 补剂新售后与已发货退款成功需与 orders-list 保持一致口径
    const {
      summary: supplementSummary,
      openCaseOrderIds: supplementOpenCaseIds,
      refundedShippedIds: supplementRefundedShippedIds,
    } = await this.buildSupplementSummary(supplementRows);

    const customOpenTotal = this.sum(customOpenCounts);
    const customSummary: OrderBucketSummary = {
      total: this.sum(customCounts),
      pendingPayment: Math.max(
        0,
        this.count(customCounts, 'PENDING_PAYMENT') -
          this.count(customOpenCounts, 'PENDING_PAYMENT'),
      ),
      inProgress: Math.max(
        0,
        this.sumStatuses(customCounts, CUSTOM_IN_PROGRESS) -
          this.sumStatuses(customOpenCounts, CUSTOM_IN_PROGRESS),
      ),
      waitReceive: Math.max(
        0,
        this.count(customCounts, 'DELIVERED') -
          this.count(customOpenCounts, 'DELIVERED'),
      ),
      completed: Math.max(
        0,
        this.count(customCounts, 'COMPLETED') -
          this.count(customOpenCounts, 'COMPLETED'),
      ),
      aftersale: customOpenTotal,
    };

    const foodTopGroup = this.pickTopActiveGroup(foodSummary);
    const supplementTopGroup = this.pickTopActiveGroup(supplementSummary);
    const customTopGroup = this.pickTopActiveGroup(customSummary);

    const [foodSpotlight, supplementSpotlight, customSpotlight] =
      await Promise.all([
        foodTopGroup
          ? this.findFoodSpotlight(customerId, foodTopGroup)
          : Promise.resolve(null),
        supplementTopGroup
          ? this.findSupplementSpotlight(
              customerId,
              supplementTopGroup,
              supplementOpenCaseIds,
              supplementRefundedShippedIds,
            )
          : Promise.resolve(null),
        customTopGroup
          ? this.findCustomSpotlight(customerId, customTopGroup)
          : Promise.resolve(null),
      ]);

    const allSpotlight = this.pickTopSpotlight([
      foodSpotlight,
      supplementSpotlight,
      customSpotlight,
    ]);

    return {
      total: foodSummary.total + supplementSummary.total + customSummary.total,
      pendingPayment:
        foodSummary.pendingPayment +
        supplementSummary.pendingPayment +
        customSummary.pendingPayment,
      inProgress:
        foodSummary.inProgress +
        supplementSummary.inProgress +
        customSummary.inProgress,
      waitReceive:
        foodSummary.waitReceive +
        supplementSummary.waitReceive +
        customSummary.waitReceive,
      completed:
        foodSummary.completed +
        supplementSummary.completed +
        customSummary.completed,
      aftersale:
        foodSummary.aftersale +
        supplementSummary.aftersale +
        customSummary.aftersale,
      byType: {
        food: foodSummary,
        supplement: supplementSummary,
        custom: customSummary,
      },
      spotlights: {
        all: allSpotlight,
        food: foodSpotlight,
        supplement: supplementSpotlight,
        custom: customSpotlight,
      },
    };
  }

  private async buildSupplementSummary(
    rows: Array<{ id: string; status: string; refundStatus?: string | null }>,
  ): Promise<{
    summary: OrderBucketSummary;
    openCaseOrderIds: Set<string>;
    refundedShippedIds: Set<string>;
  }> {
    const summary: OrderBucketSummary = {
      total: rows.length,
      pendingPayment: 0,
      inProgress: 0,
      waitReceive: 0,
      completed: 0,
      aftersale: 0,
    };
    const openCaseOrderIds = new Set<string>();
    const refundedCaseOrderIds = new Set<string>();
    const refundedShippedIds = new Set<string>();

    if (rows.length === 0) {
      return { summary, openCaseOrderIds, refundedShippedIds };
    }

    const ids = rows.map((row) => row.id);
    try {
      const aftersaleCaseModel = (this.prisma as any).aftersaleCase;
      if (aftersaleCaseModel?.findMany) {
        const [openCases, refundCases] = await Promise.all([
          aftersaleCaseModel.findMany({
            where: {
              orderType: 'SUPPLEMENT',
              orderId: { in: ids },
              status: { in: SUPPLEMENT_OPEN_AFTERSALE_CASES },
            },
            select: { orderId: true },
          }),
          aftersaleCaseModel.findMany({
            where: {
              orderType: 'SUPPLEMENT',
              orderId: { in: ids },
              requestType: 'REFUND',
              refundStatus: 'SUCCESS',
            },
            select: { orderId: true },
          }),
        ]);
        for (const item of openCases ?? []) {
          if (item?.orderId) openCaseOrderIds.add(String(item.orderId));
        }
        for (const item of refundCases ?? []) {
          if (item?.orderId) refundedCaseOrderIds.add(String(item.orderId));
        }
      }
    } catch {
      // 旧库/测试环境没有 aftersaleCase 表时退回仅按 status/refundStatus 计算
    }

    for (const row of rows) {
      const status = String(row.status);
      const isRefunded =
        row.refundStatus === 'SUCCESS' || refundedCaseOrderIds.has(row.id);

      if (status === 'AFTERSALE' || openCaseOrderIds.has(row.id)) {
        summary.aftersale += 1;
      } else if (status === 'COMPLETED' || (status === 'SHIPPED' && isRefunded)) {
        summary.completed += 1;
        if (status === 'SHIPPED' && isRefunded) {
          refundedShippedIds.add(row.id);
        }
      } else if (status === 'PENDING_PAYMENT') {
        summary.pendingPayment += 1;
      } else if (SUPPLEMENT_IN_PROGRESS.includes(status)) {
        summary.inProgress += 1;
      } else if (status === 'SHIPPED') {
        summary.waitReceive += 1;
      }
    }

    return { summary, openCaseOrderIds, refundedShippedIds };
  }

  private pickTopActiveGroup(
    bucket: OrderBucketSummary,
  ): OrderSpotlightStatusGroup | null {
    if (bucket.waitReceive > 0) return 'WAIT_RECEIVE';
    if (bucket.pendingPayment > 0) return 'PENDING_PAYMENT';
    if (bucket.aftersale > 0) return 'AFTERSALE';
    if (bucket.inProgress > 0) return 'IN_PROGRESS';
    return null;
  }

  private async findFoodSpotlight(
    customerId: string,
    targetGroup: OrderSpotlightStatusGroup,
  ): Promise<OrderSpotlightItem | null> {
    const statusMap: Record<OrderSpotlightStatusGroup, string[]> = {
      WAIT_RECEIVE: ['SHIPPED'],
      PENDING_PAYMENT: ['PENDING_PAYMENT'],
      AFTERSALE: ['AFTERSALE'],
      IN_PROGRESS: FOOD_IN_PROGRESS,
    };
    const row = await this.prisma.order.findFirst({
      where: {
        customerId,
        status: { in: statusMap[targetGroup] as any },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        carrierCode: true,
        createdAt: true,
        shippedAt: true,
        paidAt: true,
        aftersaleSince: true,
        items: {
          take: 1,
          select: { recipeSnapshot: true },
        },
      },
    });
    if (!row) return null;

    const snapshot = row.items?.[0]?.recipeSnapshot as
      | { name?: string; recipeName?: string }
      | null
      | undefined;
    const title =
      String(snapshot?.name || snapshot?.recipeName || '').trim() || '成品鲜食';
    const status = String(row.status);
    const updated =
      row.aftersaleSince || row.shippedAt || row.paidAt || row.createdAt;
    const updatedAt = updated.toISOString();

    if (targetGroup === 'WAIT_RECEIVE') {
      const carrierName = this.formatCarrierName(row.carrierCode);
      return {
        orderType: 'food',
        targetId: row.id,
        tag: '成品鲜食',
        text: carrierName
          ? `${title} · ${carrierName}已发出`
          : `${title} · 已发出，请注意查收`,
        actionLabel: '查单号',
        statusGroup: 'WAIT_RECEIVE',
        updatedAt,
      };
    }
    if (targetGroup === 'PENDING_PAYMENT') {
      return {
        orderType: 'food',
        targetId: row.id,
        tag: '成品鲜食',
        text: `${title} · 等待付款`,
        actionLabel: '去付款',
        statusGroup: 'PENDING_PAYMENT',
        updatedAt,
      };
    }
    if (targetGroup === 'AFTERSALE') {
      return {
        orderType: 'food',
        targetId: row.id,
        tag: '成品鲜食',
        text: `${title} · 售后处理中`,
        actionLabel: '看进度',
        statusGroup: 'AFTERSALE',
        updatedAt,
      };
    }
    const desc =
      status === 'FREEZING'
        ? '正在急冻锁鲜中'
        : status === 'IN_PRODUCTION'
          ? '正在鲜厨烹制中'
          : '已接单，安排制作中';
    return {
      orderType: 'food',
      targetId: row.id,
      tag: '成品鲜食',
      text: `${title} · ${desc}`,
      actionLabel: '看进度',
      statusGroup: 'IN_PROGRESS',
      updatedAt,
    };
  }

  private async findSupplementSpotlight(
    customerId: string,
    targetGroup: OrderSpotlightStatusGroup,
    openCaseOrderIds: Set<string>,
    refundedShippedIds: Set<string>,
  ): Promise<OrderSpotlightItem | null> {
    const openIds = Array.from(openCaseOrderIds);
    const excludeFromNonAftersale = Array.from(
      new Set([...openIds, ...Array.from(refundedShippedIds)]),
    );

    let where: Record<string, any>;
    if (targetGroup === 'AFTERSALE') {
      where = {
        userId: customerId,
        OR: [
          { status: 'AFTERSALE' },
          ...(openIds.length > 0 ? [{ id: { in: openIds } }] : []),
        ],
      };
    } else {
      const statusList =
        targetGroup === 'WAIT_RECEIVE'
          ? ['SHIPPED']
          : targetGroup === 'PENDING_PAYMENT'
            ? ['PENDING_PAYMENT']
            : SUPPLEMENT_IN_PROGRESS;
      where = {
        userId: customerId,
        status: { in: statusList },
        ...(excludeFromNonAftersale.length > 0
          ? { id: { notIn: excludeFromNonAftersale } }
          : {}),
      };
    }

    const row = await this.prisma.supplementOrder.findFirst({
      where: where as any,
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        status: true,
        carrierCode: true,
        recipeName: true,
        dogName: true,
        updatedAt: true,
      },
    });
    if (!row) return null;

    const title = row.recipeName
      ? `${row.recipeName}补剂`
      : row.dogName
        ? `${row.dogName}的预分装补剂`
        : '预分装补剂';
    const status = String(row.status);
    const updatedAt = row.updatedAt.toISOString();

    if (targetGroup === 'WAIT_RECEIVE') {
      const carrierName = this.formatCarrierName(row.carrierCode);
      return {
        orderType: 'supplement',
        targetId: row.id,
        tag: '补剂',
        text: carrierName
          ? `${title} · ${carrierName}已发出`
          : `${title} · 已发出，请注意查收`,
        actionLabel: '查单号',
        statusGroup: 'WAIT_RECEIVE',
        updatedAt,
      };
    }
    if (targetGroup === 'PENDING_PAYMENT') {
      return {
        orderType: 'supplement',
        targetId: row.id,
        tag: '补剂',
        text: `${title} · 等待付款`,
        actionLabel: '去付款',
        statusGroup: 'PENDING_PAYMENT',
        updatedAt,
      };
    }
    if (targetGroup === 'AFTERSALE') {
      return {
        orderType: 'supplement',
        targetId: row.id,
        tag: '补剂',
        text: `${title} · 售后处理中`,
        actionLabel: '看进度',
        statusGroup: 'AFTERSALE',
        updatedAt,
      };
    }
    const desc =
      status === 'PACKED' ? '已打包完成，等待发出' : '正在分装准备中';
    return {
      orderType: 'supplement',
      targetId: row.id,
      tag: '补剂',
      text: `${title} · ${desc}`,
      actionLabel: '看详情',
      statusGroup: 'IN_PROGRESS',
      updatedAt,
    };
  }

  private async findCustomSpotlight(
    customerId: string,
    targetGroup: OrderSpotlightStatusGroup,
  ): Promise<OrderSpotlightItem | null> {
    const openAftersaleOrRefund = {
      OR: [
        { aftersales: { some: { status: { in: OPEN_AFTERSALE as any } } } },
        {
          refundRequests: {
            some: { status: { in: OPEN_REFUND as any } },
          },
        },
      ],
    };

    const where =
      targetGroup === 'AFTERSALE'
        ? { customerId, ...openAftersaleOrRefund }
        : {
            customerId,
            status: {
              in: (targetGroup === 'WAIT_RECEIVE'
                ? ['DELIVERED']
                : targetGroup === 'PENDING_PAYMENT'
                  ? ['PENDING_PAYMENT']
                  : CUSTOM_IN_PROGRESS) as any,
            },
            NOT: openAftersaleOrRefund,
          };

    const row = await this.prisma.customRecipeOrder.findFirst({
      where: where as any,
      orderBy: { updatedAt: 'desc' },
      select: {
        orderId: true,
        status: true,
        updatedAt: true,
        dog: { select: { name: true } },
      },
    });
    if (!row) return null;

    const dogName = String(row.dog?.name || '').trim();
    const title = dogName ? `${dogName}的专属食谱` : '专属定制食谱';
    const updatedAt = row.updatedAt.toISOString();
    const status = String(row.status);

    if (targetGroup === 'AFTERSALE') {
      return {
        orderType: 'custom',
        targetId: row.orderId,
        tag: '定制食谱',
        text: `${title} · 调整/售后处理中`,
        actionLabel: '看进度',
        statusGroup: 'AFTERSALE',
        updatedAt,
      };
    }
    if (targetGroup === 'WAIT_RECEIVE') {
      return {
        orderType: 'custom',
        targetId: row.orderId,
        tag: '定制食谱',
        text: `${title}已交付，请验收确认`,
        actionLabel: '去确认',
        statusGroup: 'WAIT_RECEIVE',
        updatedAt,
      };
    }
    if (targetGroup === 'PENDING_PAYMENT') {
      return {
        orderType: 'custom',
        targetId: row.orderId,
        tag: '定制食谱',
        text: `${title} · 等待付款`,
        actionLabel: '去付款',
        statusGroup: 'PENDING_PAYMENT',
        updatedAt,
      };
    }
    const desc =
      status === 'IN_PROGRESS' ? '营养师正在定制中' : '已接单，安排定制中';
    return {
      orderType: 'custom',
      targetId: row.orderId,
      tag: '定制食谱',
      text: `${title} · ${desc}`,
      actionLabel: '看进度',
      statusGroup: 'IN_PROGRESS',
      updatedAt,
    };
  }

  private pickTopSpotlight(
    items: Array<OrderSpotlightItem | null | undefined>,
  ): OrderSpotlightItem | null {
    const valid = items.filter((item): item is OrderSpotlightItem =>
      Boolean(item),
    );
    if (valid.length === 0) return null;
    valid.sort((a, b) => {
      const priorityDiff =
        SPOTLIGHT_PRIORITY[b.statusGroup] - SPOTLIGHT_PRIORITY[a.statusGroup];
      if (priorityDiff !== 0) return priorityDiff;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
    return valid[0];
  }

  private formatCarrierName(carrierCode?: string | null): string {
    const raw = String(carrierCode || '').trim();
    if (!raw) return '';
    const normalized = toCarrierCode(raw);
    return normalized ? CARRIER_NAME_BY_CODE[normalized] : raw;
  }

  private toMap(rows: StatusCount[]): Record<string, number> {
    const map: Record<string, number> = {};
    for (const row of rows || []) {
      map[String(row.status)] = Number(row._count?._all || 0);
    }
    return map;
  }

  private count(map: Record<string, number>, status: string): number {
    return Number(map[status] || 0);
  }

  private sum(map: Record<string, number>): number {
    return Object.values(map).reduce((sum, count) => sum + Number(count || 0), 0);
  }

  private sumStatuses(map: Record<string, number>, statuses: string[]): number {
    return statuses.reduce((sum, status) => sum + this.count(map, status), 0);
  }
}
