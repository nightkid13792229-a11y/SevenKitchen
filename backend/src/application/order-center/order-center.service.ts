import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TimezoneUtil } from '../../utils/timezone.util';
import { getCustomRecipeOfflineRefundTotal } from '../../domain/custom-recipe/custom-recipe.refund';
import {
  evaluateFoodShippingReadiness,
  evaluateSupplementShippingReadiness,
  type ShippingReadiness,
  type ShippingReadinessResult,
} from '../../domain/shipping/shipping-readiness';

export type OrderCenterType = 'FOOD' | 'CUSTOM_RECIPE' | 'SUPPLEMENT';
export type UnifiedStatusGroup =
  | 'PENDING'
  | 'PENDING_PAYMENT'
  | 'IN_PROGRESS'
  | 'TO_SHIP'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED';

/**
 * 订单中心筛选状态（2026-11-08）。
 *
 * 统一状态组（IN_PROGRESS）把「已付款 / 采购中 / 生产中」压成了一句
 * 「处理中」，员工看不出这单到底停在哪一步，所以筛选也改成按真实阶段：
 *
 *   · PAID / PURCHASING / IN_PRODUCTION：鲜食的真实阶段
 *   · PACKING：补剂分装中
 *   · MAKING：定制的「制作中」（后端原始状态就叫 IN_PROGRESS，
 *     和统一组重名，所以筛选键单独叫 MAKING）
 *   · DELIVERED：定制已交付
 *
 * 原来的统一组键继续保留：旧版小程序还在用，不能一上线就报 400。
 */
export type OrderCenterStatusFilter =
  | UnifiedStatusGroup
  | 'PAID'
  | 'PURCHASING'
  | 'IN_PRODUCTION'
  | 'PACKING'
  | 'MAKING'
  | 'DELIVERED';

export type OrderCenterSortBy = 'created_desc' | 'schedule_asc';

export type OrderCenterTodoFilter =
  | 'ALL_TODO'
  | 'ALL_URGENT'
  | 'ALL_TO_SHIP'
  | 'ALL_AFTERSALE'
  | 'FOOD_PAID'
  | 'FOOD_PRODUCING'
  | 'FOOD_TO_SHIP'
  | 'FOOD_AFTERSALE'
  | 'CUSTOM_PAID'
  | 'CUSTOM_MAKING'
  | 'CUSTOM_URGENT'
  | 'CUSTOM_AFTERSALE'
  | 'SUPPLEMENT_TO_SHIP'
  | 'SUPPLEMENT_UNPAID'
  | 'SUPPLEMENT_SHIPPED'
  | 'SUPPLEMENT_AFTERSALE';

export interface OrderCenterTodoCounts {
  all: {
    todo: number;
    foodPaid: number;
    customTodo: number;
    urgent: number;
    customUrgent: number;
    foodUrgent: number;
    supplementUrgent: number;
    toShip: number;
    foodToShip: number;
    supplementToShip: number;
    todayReadyToShip?: number;
    aftersale: number;
    needsRefundReview: number;
  };
  food: {
    paid: number;
    producing: number;
    toShip: number;
    todayReadyToShip?: number;
    aftersale: number;
    needsRefundReview: number;
  };
  foodRegular?: {
    todayReadyToShip: number;
    aftersale: number;
  };
  tasting?: {
    todayReadyToShip: number;
    aftersale: number;
  };
  custom: {
    paid: number;
    making: number;
    urgent: number;
    overdue: number;
    soon: number;
    aftersale: number;
  };
  supplement: {
    toShip: number;
    todayReadyToShip?: number;
    unpaid: number;
    shipped: number;
    aftersale: number;
  };
}

export type OrderCenterSelfUseScope = 'ALL' | 'PAID_ONLY' | 'SELF_USE_ONLY';

export interface OrderCenterSummary {
  orderCount: number;
  validOrderCount: number;
  paidOrderCount: number;
  selfUseOrderCount: number;
  cancelledCount: number;
  grossAmount: number | null;
  refundAmount: number | null;
  netAmount: number | null;
}

export interface OrderCenterQuery {
  type?: OrderCenterType;
  foodSubtype?: 'ALL' | 'REGULAR' | 'TASTING_PACK';
  status?: OrderCenterStatusFilter;
  dateFrom?: string;
  dateTo?: string;
  dateField?: 'created' | 'packing';
  keyword?: string;
  aftersale?: boolean;
  /** 只看赠送单（2026-10-30）；只对食谱定制生效 */
  gift?: boolean;
  /** 隐藏内部测试单（排除非 CUSTOMER 账号，豁免真实自用单） */
  hideInternal?: boolean;
  /** 只看今日可发（含逾期未发；不含自用/无需发货/退款中/已全额退款/售后） */
  readyToShipToday?: boolean;
  /** 自用单筛选：全部 / 仅付费单 / 仅自用单 */
  selfUseScope?: OrderCenterSelfUseScope;
  /** 排序方式：默认下单时间倒序；可选排期/交付日紧急优先 */
  sortBy?: OrderCenterSortBy;
  /** 顶部待办卡片快筛 */
  todoFilter?: OrderCenterTodoFilter;
  page?: number;
  pageSize?: number;
}

export interface OrderCenterItem {
  type: OrderCenterType;
  id: string;
  orderNo: string;
  customerId: string;
  customerName: string | null;
  customerPhone: string | null;
  /** 顾客账号角色（CUSTOMER / STAFF / ADMIN）；后台据此标「内部测试」 */
  customerRole: string | null;
  statusGroup: UnifiedStatusGroup;
  rawStatus: string;
  /**
   * 统一状态组的中文名（待付款 / 处理中 / 待发货…）。
   * 2026-11-08 起列表不再用它显示主状态，只在拿不到 stageLabel 时兜底。
   */
  statusLabel: string;
  /**
   * 真实阶段的中文名（2026-11-08）：已付款 / 采购中 / 生产中 / 分装中 /
   * 制作中 / 已交付…，员工卡片和筛选都用这一份，避免「处理中」把三个阶段
   * 压成一句话。取不到时回落到 statusLabel。
   */
  stageLabel: string;
  subtypeLabel: string | null;
  amountTotal: number | null;
  /**
   * 已退金额（2026-12-04）。
   *
   * 为什么读模型必须自己算：微信原路退只写 `order_refund_record`（外加一条
   * 结算调整），**不动订单状态、不动订单金额**；线下退款登记只写
   * `order_offline_refund`。列表原本只读订单表，于是老板把整单退干净之后，
   * 卡片仍旧写着「已付款 · ¥938.59」——他自己都以为没退成功。
   *
   * 口径：微信退款 `success = true`（已到账）+ 线下登记里没作废的。
   */
  refundAmount: number;
  /** 退款已发起、微信还没回执的金额；有值就先标「退款处理中」 */
  refundPendingAmount: number;
  /** 是否正处于微信退款处理中（员工端金额脱敏但仍需据此锁死发货/开始制作按钮） */
  isRefundProcessing: boolean;
  /** 实收 = 订单金额 − 已退（不小于 0）；员工端不看金额，这里是 null */
  netAmount: number | null;
  /** 退款状态：NONE 没退过 / PARTIAL 部分退 / FULL 已退满 */
  refundState: 'NONE' | 'PARTIAL' | 'FULL';
  /** 赠送单（2026-10-30）：金额 0，列表上必须标出来，否则像价格出错 */
  isGift?: boolean;
  /** 管理员内部自用单（2026-12-15）：0 元直达已付款、完工/交付自动完成 */
  isSelfUse?: boolean;
  /** 鲜食单是否需要低温慢煮工序（2026-12-26） */
  requiresSousVide?: boolean;
  createdAt: string;
  paidAt: string | null;
  scheduledDate: string | null;
  shippedAt: string | null;
  completedAt: string | null;
  /** 是否有**未完结**的售后（待受理 / 处理中）；有才标成橙色 */
  hasOpenAftersale: boolean;
  /**
   * 卡片上的售后文案，2026-10-30 起补剂也带「已结束」的：
   * 退款中 / 售后中（进行中）· 售后已解决 / 售后已驳回 / 售后已撤回（已结束）。
   * 为空 = 这单从来没提过售后。
   */
  aftersaleLabel: string | null;
  /**
   * 退款待审核（2026-11-10）：这单已进售后、且类型是「退款」，
   * 还在等管理员审批。管理员在列表上要能直接把这类单挑出来，
   * 否则得挨个点进详情看。口径沿用已下线的旧「后台订单」列表：
   * 只看鲜食单的 `status = AFTERSALE && aftersaleType = REFUND`。
   */
  needsRefundReview: boolean;
  /**
   * 这道订单的食谱名（2026-10-30）。
   *
   * 卡片主行仍显示食谱名（员工按"要做什么菜"干活）；
   * 2026-11-02 起鲜食卡片额外显示顾客名和狗狗名，手机号仍不显示。
   * 拿不到就返回 null（补剂单大多没有绑定食谱），前端整行不显示，不要占位。
   */
  recipeName: string | null;
  /**
   * 员工端「看食谱 / 看狗狗」的跳转依据（2026-10-30）。
   *
   * 为什么放在读模型里：员工在列表上就要能一键进详情，
   * 不能让小程序再拿订单号去换一次 id（多一次请求、还容易对不上）。
   * 三个字段都可能为空，前端只在有值时才显示入口，**不置灰**。
   */
  /** 鲜食单的订单项 id：取「下单那一版」的食谱快照要靠它 */
  itemId: string | null;
  /** 可打开的食谱 id；空 = 这单没有可看的食谱（多数补剂单） */
  recipeId: string | null;
  /** 可打开的狗狗档案 id；空 = 这单没关联狗 */
  dogId: string | null;
  /** 狗狗名（2026-11-02）：鲜食卡片上和顾客名一起显示 */
  dogName: string | null;
  /**
   * 鲜食分装规格（2026-11-14）：卡片在「顾客 · 狗狗」这一行后面补
   * 「4袋×250g」，让员工在列表上就能对上要装几袋、每袋多少克。
   *
   * 只有鲜食单有；定制 / 补剂恒为 null，前端据此不显示。
   * `packagePlan` 是多组分装（优先用它），为空时退回单组的
   * `packageCount / packageSpecG`（老订单只有这两个字段）。
   */
  packageCount: number | null;
  packageSpecG: number | null;
  packagePlan: Array<{ packageSpecG: number; packageCount: number }> | null;
  /** 食谱定制购买份数（1-5）；其余类型为 null */
  recipeQuantity?: number | null;
  /** 食谱定制订单来源（SELF / ASSISTED）；其余类型为 null */
  orderSource?: string | null;
  /** 食谱定制收款渠道（WECHAT_ONLINE / OFFLINE_WECHAT / OFFLINE_ALIPAY / OTHER） */
  paymentChannel?: string | null;
  /** 鲜食 / 补剂支付方式 */
  paymentMethod?: string | null;
  /** 食谱定制预计交付日（YYYY-MM-DD）；与 scheduledDate 一致，便于前端清晰区分口径 */
  estimatedDeliveryDate?: string | null;
  /** 补剂商品摘要（如「螯合钙粉 120g + 挪威鱼油 60粒」）；其余类型为 null */
  supplementSummary?: string | null;
  /** 补剂分装袋数；其余类型为 null */
  bagCount?: number | null;
  /** 统一预计可发货日（YYYY-MM-DD，鲜食/试吃装/补剂共用真源） */
  expectedShippingDate?: string | null;
  /** 统一发货就绪结论：READY_TODAY / BLOCKED / UPCOMING / NOT_APPLICABLE */
  shippingReadiness?: ShippingReadiness;
  /** 未就绪或拦截原因（中文短语） */
  shippingBlockReason?: string | null;
  /** 是否逾期未发 */
  isShippingOverdue?: boolean;
  /** 逾期天数 */
  shippingOverdueDays?: number;
  /** 补剂单是否仍需人工确认已分装 */
  needsPackingConfirm?: boolean;
}

const GROUP_LABELS: Record<UnifiedStatusGroup, string> = {
  PENDING: '待处理',
  PENDING_PAYMENT: '待付款',
  IN_PROGRESS: '处理中',
  TO_SHIP: '待发货',
  SHIPPED: '已发货',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
};

/**
 * 各类型订单的**真实阶段**文案（2026-11-08）。
 *
 * 为什么不复用统一组：鲜食的「已付款 / 采购中 / 生产中」在组里都叫
 * 「处理中」，员工看到这三个字不知道单子停在哪一步（老板提的）。
 * 这里按订单原始状态各给一个说法，卡片和筛选共用同一份。
 *
 * 补剂为什么没有「已付款」：补剂没有采购/生产环节，员工端 2026-11-02 起
 * 也不再录分装信息，付了钱就能直接打标签发货 —— 所以 PAID 就是「待发货」，
 * 和补剂详情页的说法一致。PACKING 只留给历史遗留的分装单。
 */
const STAGE_LABELS: Record<OrderCenterType, Record<string, string>> = {
  FOOD: {
    PENDING_PAYMENT: '待付款',
    PAID: '已付款',
    PURCHASING: '采购中',
    IN_PRODUCTION: '生产中',
    FREEZING: '待发货',
    SHIPPED: '已发货',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    AFTERSALE: '售后中',
  },
  CUSTOM_RECIPE: {
    PENDING_PAYMENT: '待付款',
    PAID: '已付款',
    IN_PROGRESS: '制作中',
    DELIVERED: '已交付',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
  },
  SUPPLEMENT: {
    PENDING_PAYMENT: '待付款',
    PAID: '待发货',
    PACKING: '分装中',
    PACKED: '待发货',
    SHIPPED: '已发货',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    AFTERSALE: '售后中',
  },
};

/** 卡片标签用的售后摘要：一单取最新那条，同时汇总处理中的补剂微信退款 */
interface SupplementCaseBrief {
  status: string;
  requestType: string;
  refundStatus: string | null;
  refundAmount: number | null;
  hasPendingRefund: boolean;
  pendingRefundAmount: number;
}

/** 一单的退款汇总（2026-12-04）：到账的 + 还在路上的 */
interface OrderRefundSummary {
  settled: number;
  pending: number;
}

const NO_REFUND: OrderRefundSummary = { settled: 0, pending: 0 };

/**
 * 已结束的售后在卡片上怎么说（2026-10-30）。
 *
 * 进行中的沿用原来的「退款中 / 售后中」，口径不动；
 * 这里只补「已经结束」的写法 —— 以前这些单根本不出现在订单中心，
 * 现在会带着灰标出现，员工一眼能分清是「还在处理」还是「早就结完了」。
 */
const CLOSED_AFTERSALE_LABELS: Record<string, string> = {
  RESOLVED: '售后已解决',
  REJECTED: '售后已驳回',
  CANCELLED: '售后已撤回',
};

/**
 * 三类订单统一读模型（2026-10-20）
 *
 * 只读；不写任何业务表；不做统一详情。
 * 第一版三表查询 + 应用层合并，不建视图/汇总表。
 * 数据量 >5 万或 P95 >800ms 时再评估视图/搜索表。
 */
@Injectable()
export class OrderCenterService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 员工端「下单那一版食谱」快照（只读，2026-10-30）。
   *
   * 为什么不复用顾客侧的 `/orders/items/:itemId/snapshot`：
   *   · 那个接口**没有鉴权**；
   *   · 它是遍历所有订单去找 item（代码里自己标了 inefficient）。
   *
   * 员工入口的输入就是 itemId，直接按主键取一条最快；
   * 顺手把订单号 / 顾客 / 狗狗 / 下单时间一起带出来，
   * 小程序只发一次请求就能把整页渲染完。
   *
   * 这里是**历史快照**：库存、价格、配方都是下单那一刻的，
   * 不代表当前最新配方 —— 页面必须把这句话写给员工看。
   */
  async getItemSnapshot(itemId: string) {
    const item = await this.prisma.orderItem.findUnique({
      where: { id: itemId },
      select: {
        id: true,
        orderId: true,
        dogId: true,
        quantityG: true,
        packageCount: true,
        packageSpecG: true,
        dailyIntakeG: true,
        recipeSnapshot: true,
        order: {
          select: {
            orderNo: true,
            createdAt: true,
            targetProductionDate: true,
            customer: { select: { nickname: true } },
          },
        },
      },
    });
    if (!item) return null;

    const dog = item.dogId
      ? await this.prisma.dog.findUnique({
          where: { id: item.dogId },
          select: { id: true, name: true },
        })
      : null;

    return {
      itemId: item.id,
      orderId: item.orderId,
      orderNo: item.order.orderNo,
      customerName: item.order.customer?.nickname ?? null,
      createdAt: item.order.createdAt.toISOString(),
      targetProductionDate: item.order.targetProductionDate
        ? TimezoneUtil.shanghaiDateKey(item.order.targetProductionDate)
        : null,
      dog: dog ? { id: dog.id, name: dog.name } : null,
      quantityG: item.quantityG,
      packageCount: item.packageCount,
      packageSpecG: item.packageSpecG,
      dailyIntakeG: item.dailyIntakeG,
      snapshot: item.recipeSnapshot,
    };
  }

  async list(query: OrderCenterQuery, actor: { role?: string } = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const sortBy: OrderCenterSortBy =
      query.sortBy === 'schedule_asc' ? 'schedule_asc' : 'created_desc';

    const [
      keywordUserIds,
      internalUserIds,
      supplementCaseIndex,
      customOpenCaseMap,
    ] = await Promise.all([
      this.resolveKeywordUserIds(query.keyword),
      query.hideInternal ? this.resolveInternalUserIds() : Promise.resolve([]),
      this.resolveSupplementCaseIndex(),
      this.resolveCustomOpenCaseMap(),
    ]);

    const supplementAftersaleIds = Array.from(supplementCaseIndex.keys());
    const supplementOpenAftersaleIds = Array.from(supplementCaseIndex.entries())
      .filter(([, brief]) =>
        ['PENDING', 'PROCESSING'].includes(brief.status),
      )
      .map(([orderId]) => orderId);
    const customOpenIds = Array.from(customOpenCaseMap.keys());

    const todayKey = TimezoneUtil.shanghaiDateKey(new Date());
    const todayStart = TimezoneUtil.parseDateOnly(todayKey);
    const tomorrowEnd = TimezoneUtil.addDays(todayStart, 2);

    const onlyGift = query.gift === true;
    const onlySelfUse = query.selfUseScope === 'SELF_USE_ONLY';
    const onlyReadyToday = query.readyToShipToday === true;
    const wantType = (type: OrderCenterType) =>
      !query.type || query.type === type;
    const wantRows = (type: OrderCenterType) => {
      if (onlyReadyToday && type === 'CUSTOM_RECIPE') return false;
      if (onlyGift && type !== 'CUSTOM_RECIPE') return false;
      if (onlySelfUse && type === 'SUPPLEMENT') return false;
      if (!wantType(type)) return false;
      return this.todoFilterMatchesType(query.todoFilter, type);
    };

    const ctx = {
      keywordUserIds,
      internalUserIds,
      customOpenIds,
      supplementAftersaleIds,
      supplementOpenAftersaleIds,
      todayStart,
      tomorrowEnd,
    };

    // 列表实际查询条件（含 type / status / todoFilter / gift 等全部条件）
    const baseFoodWhere = this.buildFoodWhere(query, ctx, true);
    const activeFoodWhere: Prisma.OrderWhereInput = onlyReadyToday
      ? {
          AND: [
            baseFoodWhere,
            { isSelfUse: false, noShippingRequired: false },
            {
              OR: [
                { status: 'FREEZING' },
                { status: 'PAID', type: 'TASTING_PACK' },
              ],
            },
          ],
        }
      : baseFoodWhere;
    const activeCustomWhere = this.buildCustomWhere(query, ctx, true);
    const baseSupplementWhere = this.buildSupplementWhere(query, ctx, true);
    const activeSupplementWhere: Prisma.SupplementOrderWhereInput =
      onlyReadyToday
        ? {
            AND: [
              baseSupplementWhere,
              { status: { in: ['PAID', 'PACKING', 'PACKED'] } },
            ],
          }
        : baseSupplementWhere;

    // 顶部分类 Tab 计数：不受当前选中类型 / 待办快筛影响，切换类型时其余分类保持真实数量不归零
    const tabQuery: OrderCenterQuery = {
      ...query,
      type: undefined,
      status: undefined,
      todoFilter: undefined,
    };
    const tabFoodWhere = this.buildFoodWhere(tabQuery, ctx, false);
    const tabCustomWhere = this.buildCustomWhere(tabQuery, ctx, false);
    const tabSupplementWhere = this.buildSupplementWhere(tabQuery, ctx, false);

    // 单类型 + 默认倒序时直接数据库分页，突破原 500 条硬上限；跨类型 / 紧急度排序 / 今日可发精筛时拉取候选集后内存过滤分页
    const isSingleTypeCreatedSort =
      Boolean(query.type) && sortBy === 'created_desc' && !onlyReadyToday;
    const singleSkip = isSingleTypeCreatedSort ? (page - 1) * pageSize : 0;
    const singleTake = isSingleTypeCreatedSort
      ? pageSize
      : Math.min(
          5000,
          sortBy === 'schedule_asc' || onlyReadyToday ? 5000 : page * pageSize,
        );

    const [
      foodRows,
      customRows,
      supplementRows,
      activeFoodTotal,
      activeCustomTotal,
      activeSupplementTotal,
      tabFoodCount,
      tabCustomCount,
      tabSupplementCount,
      todoCounts,
    ] = await Promise.all([
      wantRows('FOOD')
        ? this.prisma.order.findMany({
            where: activeFoodWhere,
            select: {
              id: true,
              orderNo: true,
              customerId: true,
              status: true,
              aftersaleType: true,
              type: true,
              paymentMethod: true,
              amountTotal: true,
              isSelfUse: true,
              requiresSousVide: true,
              createdAt: true,
              paidAt: true,
              shippedAt: true,
              completedAt: true,
              targetProductionDate: true,
              promisedShippingDate: true,
              freezingSince: true,
              noShippingRequired: true,
              remakeFromOrderId: true,
              reshipFromOrderId: true,
              shippingAddressSnapshot: true,
              dogId: true,
              dog: { select: { name: true } },
              items: {
                select: {
                  id: true,
                  dogId: true,
                  recipeSnapshot: true,
                  packageCount: true,
                  packageSpecG: true,
                  packagePlan: true,
                },
                orderBy: { id: 'asc' },
              },
            },
            orderBy: { createdAt: 'desc' },
            skip: singleSkip,
            take: singleTake,
          })
        : Promise.resolve([]),
      wantRows('CUSTOM_RECIPE')
        ? this.prisma.customRecipeOrder.findMany({
            where: activeCustomWhere,
            select: {
              id: true,
              orderId: true,
              customerId: true,
              status: true,
              amount: true,
              refundAmount: true,
              refundStatus: true,
              offlineRefundAmount: true,
              createdAt: true,
              paymentConfirmedAt: true,
              deliveredAt: true,
              cancelledAt: true,
              scheduledDate: true,
              estimatedDeliveryDate: true,
              recipeQuantity: true,
              orderSource: true,
              paymentChannel: true,
              isGift: true,
              isSelfUse: true,
              recipeId: true,
              recipe: { select: { recipeId: true, name: true } },
              dogId: true,
              dog: { select: { name: true } },
            },
            orderBy: { createdAt: 'desc' },
            skip: singleSkip,
            take: singleTake,
          })
        : Promise.resolve([]),
      wantRows('SUPPLEMENT')
        ? this.prisma.supplementOrder.findMany({
            where: activeSupplementWhere,
            select: {
              id: true,
              orderNo: true,
              userId: true,
              status: true,
              bagCount: true,
              paymentMethod: true,
              amountTotal: true,
              refundAmount: true,
              refundStatus: true,
              createdAt: true,
              paidAt: true,
              packingDate: true,
              shippedAt: true,
              completedAt: true,
              shippingAddressSnapshot: true,
              recipeId: true,
              recipeName: true,
              dogId: true,
              dogName: true,
              items: {
                select: { name: true, packedAmount: true, unit: true, packedAt: true },
                take: 20,
              },
            },
            orderBy: { createdAt: 'desc' },
            skip: singleSkip,
            take: singleTake,
          })
        : Promise.resolve([]),
      wantRows('FOOD')
        ? this.prisma.order.count({ where: activeFoodWhere })
        : 0,
      wantRows('CUSTOM_RECIPE')
        ? this.prisma.customRecipeOrder.count({ where: activeCustomWhere })
        : 0,
      wantRows('SUPPLEMENT')
        ? this.prisma.supplementOrder.count({ where: activeSupplementWhere })
        : 0,
      this.prisma.order.count({ where: tabFoodWhere }),
      this.prisma.customRecipeOrder.count({ where: tabCustomWhere }),
      this.prisma.supplementOrder.count({ where: tabSupplementWhere }),
      this.computeTodoCounts({
        ...ctx,
        wantTodayFood: wantRows('FOOD'),
        wantTodaySupp: wantRows('SUPPLEMENT'),
      }),
    ]);

    const userIds = Array.from(
      new Set(
        [...foodRows, ...customRows, ...supplementRows].map(
          (row: any) => row.customerId ?? row.userId,
        ),
      ),
    );
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, nickname: true, phone: true, role: true },
        })
      : [];
    const userMap = new Map(users.map((user) => [user.id, user]));

    const now = new Date();
    const [
      foodRefunds,
      customOfflineRefunds,
      supplementOfflineRefunds,
      shippingEnrich,
      supplementCutoffTime,
    ] = await Promise.all([
      foodRows.length
        ? this.loadFoodRefundSummaries(
            foodRows.map((row: any) => String(row.id)),
          )
        : Promise.resolve(new Map<string, OrderRefundSummary>()),
      customRows.length
        ? this.loadCustomOfflineRefundMap(
            customRows.map((row: any) => String(row.id)),
          )
        : Promise.resolve(new Map<string, Array<{ amount: unknown }>>()),
      supplementRows.length
        ? this.loadSupplementOfflineRefundMap(
            supplementRows.map((row: any) => String(row.id)),
          )
        : Promise.resolve(new Map<string, number>()),
      this.loadShippingReadinessEnrichment(foodRows, supplementRows),
      this.loadSupplementCutoffTime(),
    ]);

    const mappedRaw: OrderCenterItem[] = [
      ...foodRows.map((row) =>
        this.mapFood(row, userMap, foodRefunds, shippingEnrich, now),
      ),
      ...customRows.map((row) =>
        this.mapCustom(row, userMap, customOpenCaseMap, customOfflineRefunds),
      ),
      ...supplementRows.map((row) =>
        this.mapSupplement(
          row,
          userMap,
          supplementCaseIndex,
          supplementOfflineRefunds,
          shippingEnrich,
          supplementCutoffTime,
          now,
        ),
      ),
    ];

    const mapped = onlyReadyToday
      ? mappedRaw.filter((item) => item.shippingReadiness === 'READY_TODAY')
      : mappedRaw;

    const readyFoodIds = onlyReadyToday
      ? new Set(mapped.filter((i) => i.type === 'FOOD').map((i) => i.id))
      : null;
    const readySuppIds = onlyReadyToday
      ? new Set(mapped.filter((i) => i.type === 'SUPPLEMENT').map((i) => i.id))
      : null;

    const filteredFoodRows = readyFoodIds
      ? foodRows.filter((row: any) => readyFoodIds.has(String(row.id)))
      : foodRows;
    const filteredSuppRows = readySuppIds
      ? supplementRows.filter((row: any) => readySuppIds.has(String(row.id)))
      : supplementRows;

    const summary = await this.computeSummary(
      {
        wantFood: wantRows('FOOD'),
        wantCustom: wantRows('CUSTOM_RECIPE'),
        wantSupplement: wantRows('SUPPLEMENT'),
        foodWhere: activeFoodWhere,
        customWhere: activeCustomWhere,
        supplementWhere: activeSupplementWhere,
        foodRows: filteredFoodRows,
        customRows,
        supplementRows: filteredSuppRows,
        foodTotal: onlyReadyToday ? filteredFoodRows.length : activeFoodTotal,
        customTotal: onlyReadyToday ? 0 : activeCustomTotal,
        supplementTotal: onlyReadyToday
          ? filteredSuppRows.length
          : activeSupplementTotal,
        foodRefunds,
        customOfflineRefunds,
        supplementOfflineRefunds,
      },
      actor,
    );

    const sorted = this.sortItems(mapped, sortBy);
    const items = isSingleTypeCreatedSort
      ? sorted
      : sorted.slice((page - 1) * pageSize, page * pageSize);

    if (actor.role === 'STAFF') {
      for (const item of items) {
        item.amountTotal = null;
        item.refundAmount = 0;
        item.refundPendingAmount = 0;
        item.netAmount = null;
      }
    }

    const total = onlyReadyToday
      ? mapped.length
      : activeFoodTotal + activeCustomTotal + activeSupplementTotal;

    return {
      items,
      total,
      page,
      pageSize,
      counts: {
        FOOD: tabFoodCount,
        CUSTOM_RECIPE: tabCustomCount,
        SUPPLEMENT: tabSupplementCount,
      },
      todoCounts,
      summary: {
        ...summary,
        orderCount: total,
      },
    };
  }

  private buildDateWhere(query: OrderCenterQuery): {
    createdAt?: { gte?: Date; lt?: Date };
  } {
    if (!query.dateFrom && !query.dateTo) return {};
    const from = query.dateFrom
      ? TimezoneUtil.startOfShanghaiDay(
          TimezoneUtil.parseDateOnly(query.dateFrom),
        )
      : undefined;
    const to = query.dateTo
      ? TimezoneUtil.startOfShanghaiDay(
          TimezoneUtil.addDays(TimezoneUtil.parseDateOnly(query.dateTo), 1),
        )
      : undefined;
    return {
      createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) },
    };
  }

  private buildPackingDateWhere(query: OrderCenterQuery): {
    packingDate?: { gte?: Date; lt?: Date };
  } {
    return {
      packingDate: {
        ...(query.dateFrom
          ? { gte: TimezoneUtil.parseDateOnly(query.dateFrom) }
          : {}),
        ...(query.dateTo
          ? {
              lt: TimezoneUtil.addDays(
                TimezoneUtil.parseDateOnly(query.dateTo),
                1,
              ),
            }
          : {}),
      },
    };
  }

  private async resolveKeywordUserIds(
    keyword?: string,
  ): Promise<string[] | null> {
    if (!keyword) return null;
    const users = await this.prisma.user.findMany({
      where: {
        OR: [
          { nickname: { contains: keyword, mode: 'insensitive' } },
          { phone: { contains: keyword, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
      take: 50,
    });
    return users.map((user) => user.id);
  }

  /**
   * 补剂售后索引：orderId → 最新那条售后单（状态 + 诉求）。
   *
   * 取**全状态**，不只未完结的：补剂售后独立页撤掉后，
   * 「只看售后」是员工查历史退过款 / 补过发的唯一入口。
   * 一单可能有多条（驳回后重提），按创建时间倒序，只留最新那条做卡片标签；
   * 完整历史在补剂订单详情的「售后记录」里看。
   *
   * 代价是每次列表都扫一遍补剂售后单（按 orderType 过滤）。
   * 目前售后单是个位数量级；哪天到几千条，再改成只查当前页的订单。
   */
  private async resolveSupplementCaseIndex(): Promise<
    Map<string, SupplementCaseBrief>
  > {
    const rows = await this.prisma.aftersaleCase.findMany({
      where: { orderType: 'SUPPLEMENT' },
      orderBy: { createdAt: 'desc' },
      select: {
        orderId: true,
        status: true,
        requestType: true,
        refundStatus: true,
        refundAmount: true,
      },
    });
    const index = new Map<string, SupplementCaseBrief>();
    for (const row of rows as Array<{
      orderId: string;
      status: string;
      requestType: string;
      refundStatus?: string | null;
      refundAmount?: any;
    }>) {
      const caseIsPendingRefund =
        row.requestType === 'REFUND' &&
        (row.status === 'PENDING' || row.status === 'PROCESSING') &&
        ['PENDING', 'PROCESSING'].includes(
          String(row.refundStatus ?? '').toUpperCase(),
        );
      const pendingAmt = caseIsPendingRefund
        ? Math.abs(Number(row.refundAmount ?? 0))
        : 0;
      const existing = index.get(row.orderId);
      if (!existing) {
        index.set(row.orderId, {
          status: row.status,
          requestType: row.requestType,
          refundStatus: row.refundStatus ?? null,
          refundAmount:
            row.refundAmount === null || row.refundAmount === undefined
              ? null
              : Number(row.refundAmount),
          hasPendingRefund: caseIsPendingRefund,
          pendingRefundAmount: pendingAmt,
        });
      } else if (caseIsPendingRefund) {
        existing.hasPendingRefund = true;
        existing.pendingRefundAmount += pendingAmt;
      }
    }
    return index;
  }

  /**
   * 定制售后的未完结单：orderId → 状态。
   *
   * `custom_recipe_aftersale` 的未完结态是 PENDING / ACCEPTED / PROCESSING
   * （RESOLVED、REJECTED 已结束，不该再出现在「只看售后」里）。
   */
  private async resolveCustomOpenCaseMap(): Promise<Map<string, string>> {
    const rows = await this.prisma.customRecipeAftersale.findMany({
      where: { status: { in: ['PENDING', 'ACCEPTED', 'PROCESSING'] } },
      select: { orderId: true, status: true },
    });
    const map = new Map<string, string>();
    for (const row of rows) map.set(row.orderId, row.status);
    return map;
  }

  private async loadSupplementCutoffTime(): Promise<string> {
    const findUnique = (this.prisma as any).supplementShopConfig?.findUnique;
    if (typeof findUnique !== 'function') return '17:00';
    try {
      const cfg = await findUnique.call(
        (this.prisma as any).supplementShopConfig,
        { where: { id: 'singleton' }, select: { dailyCutoffTime: true } },
      );
      return String(cfg?.dailyCutoffTime || '17:00').trim() || '17:00';
    } catch {
      return '17:00';
    }
  }

  private async loadShippingReadinessEnrichment(
    foodRows: any[],
    supplementRows: any[],
  ): Promise<{
    freezingFallbackMap: Map<string, Date>;
    tastingPendingBagsMap: Map<string, number>;
    supplementPackMap: Map<string, { total: number; unpacked: number }>;
  }> {
    const freezingFallbackMap = new Map<string, Date>();
    const tastingPendingBagsMap = new Map<string, number>();
    const supplementPackMap = new Map<
      string,
      { total: number; unpacked: number }
    >();

    const needFreezeFallbackIds = foodRows
      .filter((r) => r.status === 'FREEZING' && !r.freezingSince)
      .map((r) => String(r.id));
    const tastingIds = foodRows
      .filter((r) => r.type === 'TASTING_PACK')
      .map((r) => String(r.id));
    const activeSuppIds = supplementRows
      .filter((r) => ['PAID', 'PACKING', 'PACKED'].includes(String(r.status)))
      .map((r) => String(r.id));

    const historyFn = (this.prisma as any).orderStatusHistory?.findMany;
    const allocFn = (this.prisma as any).tastingOrderBagAllocation?.findMany;
    const suppItemFn = (this.prisma as any).supplementOrderItem?.findMany;

    const [historyRows, allocRows, suppItemRows] = await Promise.all([
      needFreezeFallbackIds.length && typeof historyFn === 'function'
        ? historyFn.call((this.prisma as any).orderStatusHistory, {
            where: {
              orderId: { in: needFreezeFallbackIds },
              toStatus: 'FREEZING',
            },
            orderBy: { timestamp: 'asc' },
            select: { orderId: true, timestamp: true },
          })
        : Promise.resolve([]),
      tastingIds.length && typeof allocFn === 'function'
        ? allocFn.call((this.prisma as any).tastingOrderBagAllocation, {
            where: { orderId: { in: tastingIds } },
            select: { orderId: true, pendingProductionBags: true },
          })
        : Promise.resolve([]),
      activeSuppIds.length && typeof suppItemFn === 'function'
        ? suppItemFn.call((this.prisma as any).supplementOrderItem, {
            where: { orderId: { in: activeSuppIds } },
            select: { orderId: true, packedAt: true },
          })
        : Promise.resolve([]),
    ]);

    for (const h of (historyRows as any[]) || []) {
      const oid = String(h.orderId);
      if (!freezingFallbackMap.has(oid) && h.timestamp) {
        freezingFallbackMap.set(oid, new Date(h.timestamp));
      }
    }
    for (const a of (allocRows as any[]) || []) {
      const oid = String(a.orderId);
      const pending = Math.max(0, Number(a.pendingProductionBags ?? 0));
      tastingPendingBagsMap.set(
        oid,
        (tastingPendingBagsMap.get(oid) ?? 0) + pending,
      );
    }
    for (const it of (suppItemRows as any[]) || []) {
      const oid = String(it.orderId);
      const cur = supplementPackMap.get(oid) ?? { total: 0, unpacked: 0 };
      cur.total += 1;
      if (!it.packedAt) cur.unpacked += 1;
      supplementPackMap.set(oid, cur);
    }

    return { freezingFallbackMap, tastingPendingBagsMap, supplementPackMap };
  }

  private mapFood(
    row: any,
    users: Map<string, any>,
    refunds: Map<string, OrderRefundSummary>,
    shippingEnrich?: {
      freezingFallbackMap: Map<string, Date>;
      tastingPendingBagsMap: Map<string, number>;
    },
    now: Date = new Date(),
  ): OrderCenterItem {
    const pendingBags =
      shippingEnrich?.tastingPendingBagsMap.get(String(row.id)) ?? 0;
    const group = this.foodGroup(
      row.status,
      row.shippedAt,
      row.type,
      pendingBags,
    );
    const refundSummary = refunds.get(String(row.id)) ?? NO_REFUND;
    const resolvedRefund = this.resolveRefundState(
      Number(row.amountTotal ?? 0),
      refundSummary,
    );
    const needsRefundReview =
      row.status === 'AFTERSALE' && row.aftersaleType === 'REFUND';
    const shipping = evaluateFoodShippingReadiness(
      {
        type: row.type,
        status: row.status,
        isSelfUse: row.isSelfUse === true,
        noShippingRequired: row.noShippingRequired === true,
        needsRefundReview,
        isRefundProcessing: resolvedRefund.refundPendingAmount > 0,
        refundState: resolvedRefund.refundState,
        targetProductionDate: row.targetProductionDate ?? null,
        promisedShippingDate: row.promisedShippingDate ?? null,
        freezingSince: row.freezingSince ?? null,
        fallbackFreezingAt:
          shippingEnrich?.freezingFallbackMap.get(String(row.id)) ?? null,
        pendingProductionBags:
          shippingEnrich?.tastingPendingBagsMap.get(String(row.id)) ?? 0,
      },
      now,
    );
    const allItems = Array.isArray(row.items) ? row.items : [];
    const firstItem = allItems[0] ?? null;
    const snapshot = (firstItem?.recipeSnapshot ?? null) as any;
    const isMultiRecipeFood =
      row.type !== 'TASTING_PACK' && allItems.length > 1;
    const totalPackageCount = isMultiRecipeFood
      ? allItems.reduce(
          (sum: number, item: any) => sum + Number(item?.packageCount ?? 0),
          0,
        )
      : (firstItem?.packageCount ?? null);
    const displayRecipeName = isMultiRecipeFood
      ? `${snapshot?.name ?? '鲜食'} 等${allItems.length}道`
      : (snapshot?.name ?? null);
    return this.baseItem({
      type: 'FOOD',
      id: row.id,
      orderNo: row.orderNo || row.id,
      row,
      userId: row.customerId,
      users,
      group,
      rawStatus: row.status,
      subtypeLabel: row.remakeFromOrderId
        ? '售后重做'
        : row.reshipFromOrderId
          ? '免费补发'
          : row.type === 'TASTING_PACK'
            ? '试吃装'
            : row.type === 'CUSTOM_SERVICE'
              ? '定制服务'
              : null,
      scheduledDate:
        row.type === 'TASTING_PACK' && row.promisedShippingDate
          ? TimezoneUtil.shanghaiDateKey(row.promisedShippingDate)
          : row.targetProductionDate
            ? TimezoneUtil.shanghaiDateKey(row.targetProductionDate)
            : null,
      amount: Number(row.amountTotal ?? 0),
      refund: refunds.get(String(row.id)) ?? NO_REFUND,
      hasOpenAftersale: row.status === 'AFTERSALE',
      aftersaleLabel: row.status === 'AFTERSALE' ? '售后中' : null,
      // 退款单要管理员点头才算完（和旧「后台订单」列表同一口径）
      needsRefundReview:
        row.status === 'AFTERSALE' && row.aftersaleType === 'REFUND',
      itemId: firstItem?.id ?? null,
      /** 注意：鲜食要看的是 `recipeSnapshot`（下单那一版），不是这条 recipeId */
      recipeId: snapshot?.id ?? null,
      /** 卡片主行显示的是食谱名（多食谱合并预定显示「食谱A 等X道」） */
      recipeName: displayRecipeName,
      dogId: row.dogId ?? firstItem?.dogId ?? null,
      dogName: row.dog?.name ?? null,
      /**
       * 卡片上的分装规格（2026-11-14）：多食谱合单展示总袋数。
       */
      packageCount: totalPackageCount,
      packageSpecG: isMultiRecipeFood ? null : (firstItem?.packageSpecG ?? null),
      packagePlan: isMultiRecipeFood
        ? null
        : ((firstItem?.packagePlan as Array<{
            packageSpecG: number;
            packageCount: number;
          }> | null) ?? null),
      paymentMethod: row.paymentMethod ?? null,
      isSelfUse: row.isSelfUse === true,
      requiresSousVide: row.requiresSousVide === true,
      shipping,
    });
  }

  private async loadCustomOfflineRefundMap(
    orderIds: string[],
  ): Promise<Map<string, Array<{ amount: unknown }>>> {
    const map = new Map<string, Array<{ amount: unknown }>>();
    const rows =
      (await (this.prisma as any).customRecipeOfflineRefund?.findMany?.({
        where: { orderId: { in: orderIds }, voidedAt: null },
        select: { orderId: true, amount: true },
      })) ?? [];
    for (const row of rows) {
      const id = String(row.orderId);
      const list = map.get(id) ?? [];
      list.push(row);
      map.set(id, list);
    }
    return map;
  }

  private async loadSupplementOfflineRefundMap(
    orderIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    const rows =
      (await (this.prisma as any).supplementOfflineRefund?.findMany?.({
        where: { orderId: { in: orderIds }, voidedAt: null },
        select: { orderId: true, amount: true },
      })) ?? [];
    for (const row of rows) {
      const id = String(row.orderId);
      map.set(id, (map.get(id) ?? 0) + Math.abs(Number(row.amount ?? 0)));
    }
    return map;
  }

  private mapCustom(
    row: any,
    users: Map<string, any>,
    openCaseMap: Map<string, string>,
    customOfflineRefunds?: Map<string, Array<{ amount: unknown }>>,
  ): OrderCenterItem {
    const group = this.customGroup(row.status);
    const openStatus = openCaseMap.get(row.id);
    const estimatedDeliveryDate = row.estimatedDeliveryDate
      ? TimezoneUtil.shanghaiDateKey(row.estimatedDeliveryDate)
      : row.scheduledDate
        ? TimezoneUtil.shanghaiDateKey(row.scheduledDate)
        : null;
    const refundStatusUpper = String(row.refundStatus ?? '').toUpperCase();
    const onlineSettled =
      refundStatusUpper === 'SUCCESS' ? Number(row.refundAmount ?? 0) : 0;
    const onlinePending =
      ['PENDING', 'PROCESSING'].includes(refundStatusUpper) &&
      Number(row.refundAmount ?? 0) > 0
        ? Number(row.refundAmount ?? 0)
        : 0;
    const offlineSettled = getCustomRecipeOfflineRefundTotal(
      row,
      customOfflineRefunds?.get(String(row.id)) ?? [],
    );
    return this.baseItem({
      type: 'CUSTOM_RECIPE',
      id: row.id,
      orderNo: row.orderId,
      row,
      userId: row.customerId,
      users,
      group,
      rawStatus: row.status,
      subtypeLabel: '定制食谱',
      scheduledDate: estimatedDeliveryDate,
      estimatedDeliveryDate,
      recipeQuantity: Number(row.recipeQuantity ?? 1) || 1,
      orderSource: row.orderSource ?? null,
      paymentChannel: row.paymentChannel ?? null,
      amount: Number(row.amount ?? 0),
      refund: {
        settled: onlineSettled + offlineSettled,
        pending: onlinePending,
      },
      isGift: row.isGift === true,
      isSelfUse: row.isSelfUse === true,
      hasOpenAftersale: Boolean(openStatus),
      aftersaleLabel: openStatus
        ? openStatus === 'PENDING'
          ? '售后待处理'
          : '售后处理中'
        : null,
      itemId: null,
      /**
       * 定制单下单时还没有食谱（营养师下单后才设计），
       * 所以这里只可能是**交付后**的食谱；未交付为 null，前端不显示入口。
       *
       * ⚠️ 给的是 `recipe.recipeId`（业务编号），不是 `row.recipeId`（主键）。
       * 小程序拿它去开食谱详情页，那一页按业务编号查；给主键会 404 ——
       * 2026-11-08 员工端「看食谱」打不开就是这个原因。
       */
      recipeId: row.recipe?.recipeId ?? null,
      recipeName: row.recipe?.name ?? null,
      dogId: row.dogId ?? null,
      dogName: row.dog?.name ?? null,
    });
  }

  private mapSupplement(
    row: any,
    users: Map<string, any>,
    caseIndex: Map<string, SupplementCaseBrief>,
    supplementOfflineRefunds?: Map<string, number>,
    shippingEnrich?: {
      supplementPackMap: Map<string, { total: number; unpacked: number }>;
    },
    cutoffTime = '17:00',
    now: Date = new Date(),
  ): OrderCenterItem {
    const group = this.supplementGroup(row.status, row.shippedAt);
    const caseInfo = caseIndex.get(row.id);
    const caseOpen =
      caseInfo?.status === 'PENDING' || caseInfo?.status === 'PROCESSING';
    const suppItems = Array.isArray(row.items) ? row.items : [];
    const supplementSummary = suppItems.length
      ? suppItems
          .slice(0, 2)
          .map(
            (it: any) =>
              `${it.name || ''}${it.packedAmount != null ? ` ${it.packedAmount}${it.unit || ''}` : ''}`.trim(),
          )
          .filter(Boolean)
          .join(' + ') + (suppItems.length > 2 ? ` 等${suppItems.length}项` : '')
      : null;
    const onlineSettled =
      String(row.refundStatus ?? '').toUpperCase() === 'SUCCESS'
        ? Number(row.refundAmount ?? 0)
        : 0;
    const offlineSettled = supplementOfflineRefunds?.get(String(row.id)) ?? 0;
    const orderPending = ['PENDING', 'PROCESSING'].includes(
      String(row.refundStatus ?? '').toUpperCase(),
    )
      ? Math.abs(Number(row.refundAmount ?? 0))
      : 0;
    const casePending = caseInfo?.pendingRefundAmount ?? 0;
    const pendingRefund = Math.max(orderPending, casePending);
    const hasPendingRefund =
      pendingRefund > 0 ||
      Boolean(caseInfo?.hasPendingRefund) ||
      ['PENDING', 'PROCESSING'].includes(
        String(row.refundStatus ?? '').toUpperCase(),
      );
    const resolvedSuppRefund = this.resolveRefundState(
      Number(row.amountTotal ?? 0),
      {
        settled: onlineSettled + offlineSettled,
        pending: pendingRefund,
      },
    );
    const packFromMap = shippingEnrich?.supplementPackMap.get(String(row.id));
    const fallbackItemsTotal = suppItems.length;
    const fallbackItemsUnpacked = suppItems.filter((it: any) => !it?.packedAt).length;
    const shipping = evaluateSupplementShippingReadiness(
      {
        status: row.status,
        hasOpenAftersale: caseOpen || row.status === 'AFTERSALE',
        isRefundProcessing: hasPendingRefund,
        refundState: resolvedSuppRefund.refundState,
        packingDate: row.packingDate ?? null,
        paidAt: row.paidAt ?? null,
        cutoffTime,
        totalItemCount: packFromMap ? packFromMap.total : fallbackItemsTotal,
        unpackedItemCount: packFromMap
          ? packFromMap.unpacked
          : fallbackItemsUnpacked,
      },
      now,
    );
    return this.baseItem({
      type: 'SUPPLEMENT',
      id: row.id,
      orderNo: row.orderNo,
      row,
      userId: row.userId,
      users,
      group,
      rawStatus: row.status,
      subtypeLabel: '补剂',
      scheduledDate: row.packingDate
        ? TimezoneUtil.shanghaiDateKey(row.packingDate)
        : null,
      amount: Number(row.amountTotal ?? 0),
      refund: {
        settled: onlineSettled + offlineSettled,
        pending: pendingRefund,
      },
      forceRefundProcessing: hasPendingRefund,
      hasOpenAftersale: caseOpen || row.status === 'AFTERSALE',
      aftersaleLabel: caseInfo
        ? caseOpen
          ? caseInfo.requestType === 'REFUND'
            ? '退款中'
            : '售后中'
          : (CLOSED_AFTERSALE_LABELS[caseInfo.status] ?? '售后已结束')
        : row.status === 'AFTERSALE'
          ? '售后中'
          : null,
      itemId: null,
      recipeId: row.recipeId ?? null,
      /** 补剂单没有绑定食谱时这里是空，卡片上那行直接不显示 */
      recipeName: row.recipeName ?? null,
      dogId: row.dogId ?? null,
      dogName: row.dogName ?? null,
      paymentMethod: row.paymentMethod ?? null,
      supplementSummary,
      bagCount: row.bagCount ?? null,
      shipping,
    });
  }

  private baseItem(input: {
    type: OrderCenterType;
    id: string;
    orderNo: string;
    row: any;
    userId: string;
    users: Map<string, any>;
    group: UnifiedStatusGroup;
    rawStatus: string;
    subtypeLabel: string | null;
    scheduledDate: string | null;
    amount: number;
    /** 这一单退过多少钱（2026-12-04）：不传 = 没退过 */
    refund?: OrderRefundSummary;
    /** 存在处理中的退款记录（即使金额字段为空也必须置 true，供员工端锁发货） */
    forceRefundProcessing?: boolean;
    hasOpenAftersale: boolean;
    aftersaleLabel: string | null;
    /** 只有鲜食退款单会是 true；其它两类暂不标（口径同旧列表） */
    needsRefundReview?: boolean;
    isGift?: boolean;
    isSelfUse?: boolean;
    requiresSousVide?: boolean;
    itemId: string | null;
    recipeId: string | null;
    recipeName: string | null;
    dogId: string | null;
    dogName: string | null;
    /** 只有鲜食单会传；定制 / 补剂不传，返回 null（2026-11-14） */
    packageCount?: number | null;
    packageSpecG?: number | null;
    packagePlan?: Array<{ packageSpecG: number; packageCount: number }> | null;
    recipeQuantity?: number | null;
    orderSource?: string | null;
    paymentChannel?: string | null;
    paymentMethod?: string | null;
    estimatedDeliveryDate?: string | null;
    supplementSummary?: string | null;
    bagCount?: number | null;
    shipping?: ShippingReadinessResult;
  }): OrderCenterItem {
    const user = input.users.get(input.userId);
    const address = (input.row.shippingAddressSnapshot ?? {}) as Record<
      string,
      any
    >;
    const refund = this.resolveRefundState(input.amount, input.refund);
    return {
      type: input.type,
      id: input.id,
      orderNo: input.orderNo,
      customerId: input.userId,
      customerName: user?.nickname ?? address.recipientName ?? null,
      customerPhone: user?.phone ?? address.phone ?? null,
      customerRole: user?.role ?? null,
      statusGroup: input.group,
      rawStatus: input.rawStatus,
      statusLabel: GROUP_LABELS[input.group],
      stageLabel: this.stageLabelFor(input.type, input.rawStatus, input.group),
      subtypeLabel: input.subtypeLabel,
      amountTotal: input.amount,
      refundAmount: refund.refundAmount,
      refundPendingAmount: refund.refundPendingAmount,
      isRefundProcessing:
        refund.refundPendingAmount > 0 || Boolean(input.forceRefundProcessing),
      netAmount: refund.netAmount,
      refundState: refund.refundState,
      isGift: input.isGift === true,
      isSelfUse: input.isSelfUse === true,
      requiresSousVide: input.requiresSousVide === true,
      createdAt: input.row.createdAt.toISOString(),
      paidAt:
        input.row.paidAt?.toISOString?.() ??
        input.row.paymentConfirmedAt?.toISOString?.() ??
        null,
      scheduledDate: input.scheduledDate,
      shippedAt: input.row.shippedAt?.toISOString?.() ?? null,
      completedAt:
        input.row.completedAt?.toISOString?.() ??
        input.row.deliveredAt?.toISOString?.() ??
        null,
      hasOpenAftersale: input.hasOpenAftersale,
      aftersaleLabel: input.aftersaleLabel,
      needsRefundReview: input.needsRefundReview === true,
      itemId: input.itemId,
      recipeId: input.recipeId,
      recipeName: input.recipeName,
      dogId: input.dogId,
      dogName: input.dogName,
      packageCount: input.packageCount ?? null,
      packageSpecG: input.packageSpecG ?? null,
      packagePlan: input.packagePlan ?? null,
      recipeQuantity: input.recipeQuantity ?? null,
      orderSource: input.orderSource ?? null,
      paymentChannel: input.paymentChannel ?? null,
      paymentMethod: input.paymentMethod ?? null,
      estimatedDeliveryDate: input.estimatedDeliveryDate ?? null,
      supplementSummary: input.supplementSummary ?? null,
      bagCount: input.bagCount ?? null,
      expectedShippingDate: input.shipping?.expectedShippingDate ?? null,
      shippingReadiness: input.shipping?.shippingReadiness ?? 'NOT_APPLICABLE',
      shippingBlockReason: input.shipping?.shippingBlockReason ?? null,
      isShippingOverdue: input.shipping?.isShippingOverdue ?? false,
      shippingOverdueDays: input.shipping?.shippingOverdueDays ?? 0,
      needsPackingConfirm: input.shipping?.needsPackingConfirm ?? false,
    };
  }

  /**
   * 把「退了多少」换算成卡片要用的几个值（2026-12-04）。
   *
   * 金额一律按分四舍五入：微信退的是分、Prisma 回来是 Decimal，
   * 直接相减会留出 811.8099999 这种尾巴。
   */
  private resolveRefundState(amount: number, summary?: OrderRefundSummary) {
    const round = (value: number) => Math.round(value * 100) / 100;
    const refundAmount = round(summary?.settled ?? 0);
    const refundPendingAmount = round(summary?.pending ?? 0);
    const netAmount = round(Math.max(0, amount - refundAmount));
    const refundState: 'NONE' | 'PARTIAL' | 'FULL' =
      refundAmount <= 0
        ? 'NONE'
        : refundAmount + 0.005 >= amount
          ? 'FULL'
          : 'PARTIAL';
    return { refundAmount, refundPendingAmount, netAmount, refundState };
  }

  /**
   * 鲜食单的退款汇总（2026-12-04）。
   *
   * 微信原路退只落 `order_refund_record`，线下退款登记在 `order_offline_refund`，
   * 两笔都可能存在，而订单表上的金额和状态都不会变 —— 列表要显示「实收」
   * 就必须在读模型里把这两边加起来。
   *
   * 只查本页这几单，按订单回填；没有退款记录的订单不进 Map（取不到就用 NO_REFUND）。
   */
  private async loadFoodRefundSummaries(
    orderIds: string[],
  ): Promise<Map<string, OrderRefundSummary>> {
    const summary = new Map<string, OrderRefundSummary>();
    if (orderIds.length === 0) return summary;

    const bump = (
      orderId: string,
      field: keyof OrderRefundSummary,
      amount: number,
    ) => {
      const row = summary.get(orderId) ?? { settled: 0, pending: 0 };
      row[field] += amount;
      summary.set(orderId, row);
    };

    const [online, offline] = await Promise.all([
      this.prisma.orderRefundRecord.findMany({
        where: { orderId: { in: orderIds } },
        select: { orderId: true, amount: true, success: true, status: true },
      }),
      this.prisma.orderOfflineRefund.findMany({
        where: { orderId: { in: orderIds }, voidedAt: null },
        select: { orderId: true, amount: true },
      }),
    ]);

    for (const row of online) {
      const amount = Number(row.amount ?? 0);
      if (!(amount > 0)) continue;
      const status = String(row.status ?? '').toUpperCase();
      if (row.success === true || status === 'SUCCESS') {
        bump(row.orderId, 'settled', amount);
      } else if (status === 'PENDING' || status === 'PROCESSING') {
        // 钱还在路上：不能算已退，但也不能当成没退（否则卡片又写回「已付款」）
        bump(row.orderId, 'pending', amount);
      }
    }

    for (const row of offline) {
      const amount = Number(row.amount ?? 0);
      if (amount > 0) bump(row.orderId, 'settled', amount);
    }

    return summary;
  }

  private foodGroup(
    status: string,
    shippedAt: Date | null,
    type: string,
    pendingProductionBags = 0,
  ): UnifiedStatusGroup {
    if (status === 'INIT') return 'PENDING';
    if (status === 'PENDING_PAYMENT') return 'PENDING_PAYMENT';
    // 试吃装现货无缺口时付款即待发货；仍有未排产/待制作缺口的订单归「处理中」防误发货
    if (
      status === 'PAID' &&
      type === 'TASTING_PACK' &&
      pendingProductionBags <= 0
    ) {
      return 'TO_SHIP';
    }
    if (['PAID', 'PURCHASING', 'IN_PRODUCTION'].includes(status)) {
      return 'IN_PROGRESS';
    }
    if (status === 'FREEZING') return 'TO_SHIP';
    if (status === 'SHIPPED') return 'SHIPPED';
    if (status === 'COMPLETED') return 'COMPLETED';
    if (status === 'CANCELLED') return 'CANCELLED';
    if (status === 'AFTERSALE') return shippedAt ? 'SHIPPED' : 'IN_PROGRESS';
    return 'IN_PROGRESS';
  }

  /**
   * 真实阶段文案（2026-11-08）：取不到就回落到统一组，绝不漏英文状态码。
   */
  private stageLabelFor(
    type: OrderCenterType,
    rawStatus: string,
    group: UnifiedStatusGroup,
  ): string {
    const key = String(rawStatus || '').toUpperCase();
    // 试吃装付款即待发货：卡片别在「待发货」tab 里写「已付款」
    if (type === 'FOOD' && key === 'PAID' && group === 'TO_SHIP')
      return '待发货';
    return STAGE_LABELS[type]?.[key] || GROUP_LABELS[group];
  }

  private customGroup(status: string): UnifiedStatusGroup {
    if (status === 'PENDING_PAYMENT') return 'PENDING_PAYMENT';
    if (['PAID', 'IN_PROGRESS'].includes(status)) return 'IN_PROGRESS';
    if (['DELIVERED', 'COMPLETED'].includes(status)) return 'COMPLETED';
    if (status === 'CANCELLED') return 'CANCELLED';
    return 'IN_PROGRESS';
  }

  private supplementGroup(
    status: string,
    shippedAt: Date | null,
  ): UnifiedStatusGroup {
    if (status === 'PENDING_PAYMENT') return 'PENDING_PAYMENT';
    /**
     * 补剂没有采购/生产环节：钱到账就能打标签、直接发货
     * （员工端 2026-11-02 起也不再录分装信息）。
     * 所以 PAID 归到「待发货」，和补剂详情页的说法保持一致；
     * PACKING 只留给历史遗留的分装单。
     */
    if (status === 'PAID') return 'TO_SHIP';
    if (status === 'PACKING') return 'IN_PROGRESS';
    if (status === 'PACKED') return 'TO_SHIP';
    if (status === 'SHIPPED') return 'SHIPPED';
    if (status === 'COMPLETED') return 'COMPLETED';
    if (status === 'CANCELLED') return 'CANCELLED';
    if (status === 'AFTERSALE') return shippedAt ? 'SHIPPED' : 'IN_PROGRESS';
    return 'IN_PROGRESS';
  }

  /**
   * 鲜食的状态条件（2026-11-08）。
   *
   * · 草稿单（INIT）不是员工待办：默认不进列表，也不进「共 X 单」；
   * · 选了具体阶段就按阶段筛；旧版小程序还可能传统一组，继续兼容；
   * · 勾了「只看售后」仍以售后为准（和改动前一致）。
   */
  private foodStatusWhere(query: OrderCenterQuery): Prisma.OrderWhereInput {
    if (query.aftersale) return { status: 'AFTERSALE' };
    if (!query.status) return { status: { not: 'INIT' } };
    /**
     * 鲜食筛选的**唯一口径**（2026-11-10 收口）。
     *
     * 之前这里和另一个状态表各写一份，试吃装/PAID 的规则分叉后
     * 那张表成了骗人的死代码。现在只留这一个 switch：
     * · 试吃装是现货：PAID 归「待发货」，不能再算「已付款」；
     * · 普通鲜食 PAID 仍是「已付款 / 处理中」。
     */
    switch (query.status) {
      case 'PENDING':
        // 草稿单已从订单中心移除；旧版小程序点到「待处理」也不会再冒出单子
        return { status: { in: [] } };
      case 'PENDING_PAYMENT':
      case 'PURCHASING':
      case 'IN_PRODUCTION':
      case 'SHIPPED':
      case 'COMPLETED':
      case 'CANCELLED':
        return { status: query.status };
      case 'PAID':
        return { status: 'PAID', type: { not: 'TASTING_PACK' } };
      case 'IN_PROGRESS':
        return {
          status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'AFTERSALE'] },
          NOT: { status: 'PAID', type: 'TASTING_PACK' },
        };
      case 'TO_SHIP':
        return {
          OR: [
            { status: 'FREEZING' },
            {
              status: 'PAID',
              type: 'TASTING_PACK',
              NOT: {
                tastingBagAllocations: {
                  some: { pendingProductionBags: { gt: 0 } },
                },
              },
            },
          ],
        };
      default:
        // 不属于鲜食的阶段（MAKING / DELIVERED / PACKING…）查空
        return { status: { in: [] } };
    }
  }

  private customStatuses(group: OrderCenterStatusFilter): string[] {
    switch (group) {
      case 'PENDING_PAYMENT':
        return ['PENDING_PAYMENT'];
      case 'PAID':
        return ['PAID'];
      case 'MAKING':
        return ['IN_PROGRESS'];
      case 'IN_PROGRESS':
        return ['PAID', 'IN_PROGRESS'];
      case 'DELIVERED':
        return ['DELIVERED'];
      case 'COMPLETED':
        /**
         * 2026-11-08：只算真正完成的单。DELIVERED 在卡片上写「已交付」，
         * 有自己的筛选；再并进「已完成」就变成「卡片写已交付、筛已完成却筛到」，
         * 正好违反这次「卡片写什么、筛选就筛什么」的口径。
         *
         * 代价：还没更新的旧版小程序没有「已交付」tab，短期只能在「全部」里
         * 看到这类单。旧包很快会被体验版替换，接受这个过渡。
         */
        return ['COMPLETED'];
      case 'CANCELLED':
        return ['CANCELLED'];
      default:
        return [];
    }
  }

  private supplementStatuses(group: OrderCenterStatusFilter): string[] {
    switch (group) {
      case 'PENDING_PAYMENT':
        return ['PENDING_PAYMENT'];
      case 'PACKING':
        return ['PACKING'];
      case 'IN_PROGRESS':
        // 补剂的 PAID 已经归到「待发货」；这里只剩历史分装单
        return ['PACKING', 'AFTERSALE'];
      case 'TO_SHIP':
        return ['PAID', 'PACKED'];
      case 'SHIPPED':
        return ['SHIPPED'];
      case 'COMPLETED':
        return ['COMPLETED'];
      case 'CANCELLED':
        return ['CANCELLED'];
      default:
        return [];
    }
  }

  private async resolveInternalUserIds(): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: { role: { not: 'CUSTOMER' } },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  private todoFilterMatchesType(
    todoFilter: OrderCenterTodoFilter | undefined,
    type: OrderCenterType,
  ): boolean {
    if (!todoFilter) return true;
    switch (todoFilter) {
      case 'ALL_TODO':
        return type === 'FOOD' || type === 'CUSTOM_RECIPE';
      case 'ALL_URGENT':
      case 'ALL_AFTERSALE':
        return true;
      case 'ALL_TO_SHIP':
        return type === 'FOOD' || type === 'SUPPLEMENT';
      case 'FOOD_PAID':
      case 'FOOD_PRODUCING':
      case 'FOOD_TO_SHIP':
      case 'FOOD_AFTERSALE':
        return type === 'FOOD';
      case 'CUSTOM_PAID':
      case 'CUSTOM_MAKING':
      case 'CUSTOM_URGENT':
      case 'CUSTOM_AFTERSALE':
        return type === 'CUSTOM_RECIPE';
      case 'SUPPLEMENT_TO_SHIP':
      case 'SUPPLEMENT_UNPAID':
      case 'SUPPLEMENT_SHIPPED':
      case 'SUPPLEMENT_AFTERSALE':
        return type === 'SUPPLEMENT';
      default:
        return true;
    }
  }

  private buildFoodWhere(
    query: OrderCenterQuery,
    ctx: {
      keywordUserIds: string[] | null;
      internalUserIds: string[];
      tomorrowEnd: Date;
    },
    applyTodoFilter: boolean,
  ): Prisma.OrderWhereInput {
    const andClauses: Prisma.OrderWhereInput[] = [this.foodStatusWhere(query)];

    if (query.foodSubtype === 'TASTING_PACK') {
      andClauses.push({ type: 'TASTING_PACK' });
    } else if (query.foodSubtype === 'REGULAR') {
      andClauses.push({ type: { not: 'TASTING_PACK' } });
    }

    if (ctx.internalUserIds.length > 0) {
      andClauses.push({
        AND: [
          {
            OR: [
              { customerId: { notIn: ctx.internalUserIds } },
              { isSelfUse: true },
            ],
          },
        ],
      });
    }

    if (query.selfUseScope === 'SELF_USE_ONLY') {
      andClauses.push({ isSelfUse: true });
    } else if (query.selfUseScope === 'PAID_ONLY') {
      andClauses.push({ isSelfUse: false });
    }

    if (applyTodoFilter && query.todoFilter) {
      switch (query.todoFilter) {
        case 'ALL_TODO':
        case 'FOOD_PAID':
          andClauses.push({ status: 'PAID', type: { not: 'TASTING_PACK' } });
          break;
        case 'FOOD_PRODUCING':
          andClauses.push({ status: { in: ['PURCHASING', 'IN_PRODUCTION'] } });
          break;
        case 'ALL_TO_SHIP':
        case 'FOOD_TO_SHIP':
          andClauses.push({
            OR: [
              { status: 'FREEZING' },
              { status: 'PAID', type: 'TASTING_PACK' },
            ],
          });
          break;
        case 'ALL_URGENT':
          andClauses.push({
            status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION'] },
            targetProductionDate: { not: null, lt: ctx.tomorrowEnd },
          });
          break;
        case 'ALL_AFTERSALE':
        case 'FOOD_AFTERSALE':
          andClauses.push({ status: 'AFTERSALE' });
          break;
        default:
          andClauses.push({ id: { in: [] } });
          break;
      }
    }

    if (query.keyword) {
      andClauses.push({
        OR: [
          {
            orderNo: {
              contains: query.keyword,
              mode: 'insensitive' as const,
            },
          },
          { id: { contains: query.keyword, mode: 'insensitive' as const } },
          {
            dog: {
              name: {
                contains: query.keyword,
                mode: 'insensitive' as const,
              },
            },
          },
          ...(ctx.keywordUserIds && ctx.keywordUserIds.length > 0
            ? [{ customerId: { in: ctx.keywordUserIds } }]
            : []),
        ],
      });
    }

    return {
      ...this.buildDateWhere(query),
      AND: andClauses,
    };
  }

  private buildCustomWhere(
    query: OrderCenterQuery,
    ctx: {
      keywordUserIds: string[] | null;
      internalUserIds: string[];
      customOpenIds: string[];
      tomorrowEnd: Date;
    },
    applyTodoFilter: boolean,
  ): Prisma.CustomRecipeOrderWhereInput {
    const extraAnd: Prisma.CustomRecipeOrderWhereInput[] = [];

    if (ctx.internalUserIds.length > 0) {
      extraAnd.push({
        OR: [
          { customerId: { notIn: ctx.internalUserIds } },
          { isSelfUse: true },
        ],
      });
    }

    if (query.selfUseScope === 'SELF_USE_ONLY') {
      extraAnd.push({ isSelfUse: true });
    } else if (query.selfUseScope === 'PAID_ONLY') {
      extraAnd.push({ isSelfUse: false });
    }

    if (applyTodoFilter && query.todoFilter) {
      switch (query.todoFilter) {
        case 'ALL_TODO':
          extraAnd.push({ status: { in: ['PAID', 'IN_PROGRESS'] } });
          break;
        case 'CUSTOM_PAID':
          extraAnd.push({ status: 'PAID' });
          break;
        case 'CUSTOM_MAKING':
          extraAnd.push({ status: 'IN_PROGRESS' });
          break;
        case 'ALL_URGENT':
        case 'CUSTOM_URGENT':
          extraAnd.push({
            status: { in: ['PAID', 'IN_PROGRESS'] },
            estimatedDeliveryDate: { not: null, lt: ctx.tomorrowEnd },
          });
          break;
        case 'ALL_AFTERSALE':
        case 'CUSTOM_AFTERSALE':
          extraAnd.push({
            id: {
              in: ctx.customOpenIds.length ? ctx.customOpenIds : ['__none__'],
            },
          });
          break;
        default:
          extraAnd.push({ id: { in: [] } });
          break;
      }
    }

    return {
      ...this.buildDateWhere(query),
      ...(query.status
        ? { status: { in: this.customStatuses(query.status) as never[] } }
        : {}),
      ...(query.keyword
        ? {
            OR: [
              {
                orderId: {
                  contains: query.keyword,
                  mode: 'insensitive' as const,
                },
              },
              { id: { contains: query.keyword, mode: 'insensitive' as const } },
              {
                dog: {
                  name: {
                    contains: query.keyword,
                    mode: 'insensitive' as const,
                  },
                },
              },
              ...(ctx.keywordUserIds && ctx.keywordUserIds.length > 0
                ? [{ customerId: { in: ctx.keywordUserIds } }]
                : []),
            ],
          }
        : {}),
      ...(query.aftersale
        ? {
            id: {
              in: ctx.customOpenIds.length ? ctx.customOpenIds : ['__none__'],
            },
          }
        : {}),
      ...(query.gift ? { isGift: true } : {}),
      ...(extraAnd.length ? { AND: extraAnd } : {}),
    };
  }

  private buildSupplementWhere(
    query: OrderCenterQuery,
    ctx: {
      keywordUserIds: string[] | null;
      internalUserIds: string[];
      supplementAftersaleIds: string[];
      supplementOpenAftersaleIds: string[];
      tomorrowEnd: Date;
    },
    applyTodoFilter: boolean,
  ): Prisma.SupplementOrderWhereInput {
    const extraAnd: Prisma.SupplementOrderWhereInput[] = [];

    if (ctx.internalUserIds.length > 0) {
      extraAnd.push({ userId: { notIn: ctx.internalUserIds } });
    }

    if (query.selfUseScope === 'SELF_USE_ONLY') {
      extraAnd.push({ id: { in: [] } });
    }

    if (applyTodoFilter && query.todoFilter) {
      switch (query.todoFilter) {
        case 'ALL_TO_SHIP':
        case 'SUPPLEMENT_TO_SHIP':
          extraAnd.push({ status: { in: ['PAID', 'PACKED'] } });
          break;
        case 'SUPPLEMENT_UNPAID':
          extraAnd.push({ status: 'PENDING_PAYMENT' });
          break;
        case 'SUPPLEMENT_SHIPPED':
          extraAnd.push({ status: 'SHIPPED' });
          break;
        case 'ALL_URGENT':
          extraAnd.push({
            status: { in: ['PAID', 'PACKING', 'PACKED'] },
            packingDate: { not: null, lt: ctx.tomorrowEnd },
          });
          break;
        case 'ALL_AFTERSALE':
          extraAnd.push({
            OR: [
              { status: 'AFTERSALE' },
              ...(ctx.supplementOpenAftersaleIds.length
                ? [{ id: { in: ctx.supplementOpenAftersaleIds } }]
                : []),
            ],
          });
          break;
        case 'SUPPLEMENT_AFTERSALE':
          extraAnd.push({
            OR: [
              { status: 'AFTERSALE' },
              ...(ctx.supplementAftersaleIds.length
                ? [{ id: { in: ctx.supplementAftersaleIds } }]
                : []),
            ],
          });
          break;
        default:
          extraAnd.push({ id: { in: [] } });
          break;
      }
    }

    return {
      ...(query.dateField === 'packing' && (query.dateFrom || query.dateTo)
        ? this.buildPackingDateWhere(query)
        : this.buildDateWhere(query)),
      ...(query.status
        ? { status: { in: this.supplementStatuses(query.status) as never[] } }
        : {}),
      ...(query.keyword
        ? {
            OR: [
              {
                orderNo: {
                  contains: query.keyword,
                  mode: 'insensitive' as const,
                },
              },
              { id: { contains: query.keyword, mode: 'insensitive' as const } },
              {
                dogName: {
                  contains: query.keyword,
                  mode: 'insensitive' as const,
                },
              },
              ...(ctx.keywordUserIds && ctx.keywordUserIds.length > 0
                ? [{ userId: { in: ctx.keywordUserIds } }]
                : []),
            ],
          }
        : {}),
      ...(query.aftersale
        ? {
            id: {
              in: ctx.supplementAftersaleIds.length
                ? ctx.supplementAftersaleIds
                : ['__none__'],
            },
          }
        : {}),
      ...(extraAnd.length ? { AND: extraAnd } : {}),
    };
  }

  private async computeTodoCounts(ctx: {
    internalUserIds: string[];
    customOpenIds: string[];
    supplementAftersaleIds: string[];
    supplementOpenAftersaleIds: string[];
    todayStart: Date;
    tomorrowEnd: Date;
    wantTodayFood?: boolean;
    wantTodaySupp?: boolean;
  }): Promise<OrderCenterTodoCounts> {
    const foodInternal: Prisma.OrderWhereInput = ctx.internalUserIds.length
      ? {
          AND: [
            {
              OR: [
                { customerId: { notIn: ctx.internalUserIds } },
                { isSelfUse: true },
              ],
            },
          ],
        }
      : {};
    const customInternal: Prisma.CustomRecipeOrderWhereInput =
      ctx.internalUserIds.length
        ? {
            AND: [
              {
                OR: [
                  { customerId: { notIn: ctx.internalUserIds } },
                  { isSelfUse: true },
                ],
              },
            ],
          }
        : {};
    const suppInternal = ctx.internalUserIds.length
      ? { userId: { notIn: ctx.internalUserIds } }
      : {};

    const [
      foodPaid,
      foodProducing,
      foodToShip,
      foodAftersale,
      foodTastingAftersale,
      foodNeedsRefundReview,
      foodUrgent,
      customPaid,
      customMaking,
      customOverdue,
      customSoon,
      customAftersale,
      suppToShip,
      suppUnpaid,
      suppShipped,
      suppOpenAftersale,
      suppAllAftersale,
      suppUrgent,
    ] = await Promise.all([
      this.prisma.order.count({
        where: { ...foodInternal, status: 'PAID', type: { not: 'TASTING_PACK' } },
      }),
      this.prisma.order.count({
        where: {
          ...foodInternal,
          status: { in: ['PURCHASING', 'IN_PRODUCTION'] },
        },
      }),
      this.prisma.order.count({
        where: {
          ...foodInternal,
          OR: [
            { status: 'FREEZING' },
            { status: 'PAID', type: 'TASTING_PACK' },
          ],
        },
      }),
      this.prisma.order.count({
        where: { ...foodInternal, status: 'AFTERSALE' },
      }),
      this.prisma.order.count({
        where: { ...foodInternal, status: 'AFTERSALE', type: 'TASTING_PACK' },
      }),
      this.prisma.order.count({
        where: {
          ...foodInternal,
          status: 'AFTERSALE',
          aftersaleType: 'REFUND',
        },
      }),
      this.prisma.order.count({
        where: {
          ...foodInternal,
          status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION'] },
          targetProductionDate: { not: null, lt: ctx.tomorrowEnd },
        },
      }),
      this.prisma.customRecipeOrder.count({
        where: { ...customInternal, status: 'PAID' },
      }),
      this.prisma.customRecipeOrder.count({
        where: { ...customInternal, status: 'IN_PROGRESS' },
      }),
      this.prisma.customRecipeOrder.count({
        where: {
          ...customInternal,
          status: { in: ['PAID', 'IN_PROGRESS'] },
          estimatedDeliveryDate: { not: null, lt: ctx.todayStart },
        },
      }),
      this.prisma.customRecipeOrder.count({
        where: {
          ...customInternal,
          status: { in: ['PAID', 'IN_PROGRESS'] },
          estimatedDeliveryDate: {
            gte: ctx.todayStart,
            lt: ctx.tomorrowEnd,
          },
        },
      }),
      ctx.customOpenIds.length
        ? this.prisma.customRecipeOrder.count({
            where: { ...customInternal, id: { in: ctx.customOpenIds } },
          })
        : Promise.resolve(0),
      this.prisma.supplementOrder.count({
        where: { ...suppInternal, status: { in: ['PAID', 'PACKED'] } },
      }),
      this.prisma.supplementOrder.count({
        where: { ...suppInternal, status: 'PENDING_PAYMENT' },
      }),
      this.prisma.supplementOrder.count({
        where: { ...suppInternal, status: 'SHIPPED' },
      }),
      this.prisma.supplementOrder.count({
        where: {
          ...suppInternal,
          OR: [
            { status: 'AFTERSALE' },
            ...(ctx.supplementOpenAftersaleIds.length
              ? [{ id: { in: ctx.supplementOpenAftersaleIds } }]
              : []),
          ],
        },
      }),
      this.prisma.supplementOrder.count({
        where: {
          ...suppInternal,
          OR: [
            { status: 'AFTERSALE' },
            ...(ctx.supplementAftersaleIds.length
              ? [{ id: { in: ctx.supplementAftersaleIds } }]
              : []),
          ],
        },
      }),
      this.prisma.supplementOrder.count({
        where: {
          ...suppInternal,
          status: { in: ['PAID', 'PACKING', 'PACKED'] },
          packingDate: { not: null, lt: ctx.tomorrowEnd },
        },
      }),
    ]);

    const customUrgent = customOverdue + customSoon;
    const customTodo = customPaid + customMaking;
    const {
      foodTodayReady,
      foodRegularTodayReady,
      tastingTodayReady,
      suppTodayReady,
    } = await this.computeTodayReadyCounts(foodInternal, suppInternal, {
      wantFood: ctx.wantTodayFood !== false,
      wantSupp: ctx.wantTodaySupp !== false,
    });
    const foodRegularAftersale = Math.max(
      0,
      foodAftersale - foodTastingAftersale,
    );

    return {
      all: {
        todo: foodPaid + customTodo,
        foodPaid,
        customTodo,
        urgent: customUrgent + foodUrgent + suppUrgent,
        customUrgent,
        foodUrgent,
        supplementUrgent: suppUrgent,
        toShip: foodToShip + suppToShip,
        foodToShip,
        supplementToShip: suppToShip,
        todayReadyToShip: foodTodayReady + suppTodayReady,
        aftersale: foodAftersale + customAftersale + suppOpenAftersale,
        needsRefundReview: foodNeedsRefundReview,
      },
      food: {
        paid: foodPaid,
        producing: foodProducing,
        toShip: foodToShip,
        todayReadyToShip: foodTodayReady,
        aftersale: foodAftersale,
        needsRefundReview: foodNeedsRefundReview,
      },
      foodRegular: {
        todayReadyToShip: foodRegularTodayReady,
        aftersale: foodRegularAftersale,
      },
      tasting: {
        todayReadyToShip: tastingTodayReady,
        aftersale: foodTastingAftersale,
      },
      custom: {
        paid: customPaid,
        making: customMaking,
        urgent: customUrgent,
        overdue: customOverdue,
        soon: customSoon,
        aftersale: customAftersale,
      },
      supplement: {
        toShip: suppToShip,
        todayReadyToShip: suppTodayReady,
        unpaid: suppUnpaid,
        shipped: suppShipped,
        aftersale: suppAllAftersale,
      },
    };
  }

  private async computeTodayReadyCounts(
    foodInternal: Prisma.OrderWhereInput,
    suppInternal: Prisma.SupplementOrderWhereInput,
    opts: { wantFood: boolean; wantSupp: boolean } = {
      wantFood: true,
      wantSupp: true,
    },
  ): Promise<{
    foodTodayReady: number;
    foodRegularTodayReady: number;
    tastingTodayReady: number;
    suppTodayReady: number;
  }> {
    const orderFindMany = this.prisma.order?.findMany;
    const suppFindMany = this.prisma.supplementOrder?.findMany;
    if (
      (!opts.wantFood || typeof orderFindMany !== 'function') &&
      (!opts.wantSupp || typeof suppFindMany !== 'function')
    ) {
      return {
        foodTodayReady: 0,
        foodRegularTodayReady: 0,
        tastingTodayReady: 0,
        suppTodayReady: 0,
      };
    }
    const now = new Date();
    const [candFood, candSupp, cutoffTime] = await Promise.all([
      opts.wantFood && typeof orderFindMany === 'function'
        ? orderFindMany.call(this.prisma.order, {
            where: {
              ...foodInternal,
              isSelfUse: false,
              noShippingRequired: false,
              OR: [
                { status: 'FREEZING' },
                { status: 'PAID', type: 'TASTING_PACK' },
              ],
            },
            select: {
              id: true,
              type: true,
              status: true,
              amountTotal: true,
              isSelfUse: true,
              noShippingRequired: true,
              aftersaleType: true,
              targetProductionDate: true,
              promisedShippingDate: true,
              freezingSince: true,
            },
            take: 500,
          })
        : Promise.resolve([]),
      opts.wantSupp && typeof suppFindMany === 'function'
        ? suppFindMany.call(this.prisma.supplementOrder, {
            where: {
              ...suppInternal,
              status: { in: ['PAID', 'PACKING', 'PACKED'] },
            },
            select: {
              id: true,
              status: true,
              amountTotal: true,
              refundAmount: true,
              refundStatus: true,
              packingDate: true,
              paidAt: true,
            },
            take: 500,
          })
        : Promise.resolve([]),
      this.loadSupplementCutoffTime(),
    ]);

    const foodIds = (candFood as any[]).map((r) => String(r.id));
    const suppIds = (candSupp as any[]).map((r) => String(r.id));
    const [foodRefunds, suppOffline, enrich] = await Promise.all([
      foodIds.length
        ? this.loadFoodRefundSummaries(foodIds)
        : Promise.resolve(new Map<string, OrderRefundSummary>()),
      suppIds.length
        ? this.loadSupplementOfflineRefundMap(suppIds)
        : Promise.resolve(new Map<string, number>()),
      this.loadShippingReadinessEnrichment(candFood as any[], candSupp as any[]),
    ]);

    let foodTodayReady = 0;
    let foodRegularTodayReady = 0;
    let tastingTodayReady = 0;
    for (const row of candFood as any[]) {
      const ref = this.resolveRefundState(
        Number(row.amountTotal ?? 0),
        foodRefunds.get(String(row.id)) ?? NO_REFUND,
      );
      const res = evaluateFoodShippingReadiness(
        {
          type: row.type,
          status: row.status,
          isSelfUse: row.isSelfUse === true,
          noShippingRequired: row.noShippingRequired === true,
          isRefundProcessing: ref.refundPendingAmount > 0,
          refundState: ref.refundState,
          targetProductionDate: row.targetProductionDate ?? null,
          promisedShippingDate: row.promisedShippingDate ?? null,
          freezingSince: row.freezingSince ?? null,
          fallbackFreezingAt:
            enrich.freezingFallbackMap.get(String(row.id)) ?? null,
          pendingProductionBags:
            enrich.tastingPendingBagsMap.get(String(row.id)) ?? 0,
        },
        now,
      );
      if (res.shippingReadiness === 'READY_TODAY') {
        foodTodayReady += 1;
        if (row.type === 'TASTING_PACK') {
          tastingTodayReady += 1;
        } else {
          foodRegularTodayReady += 1;
        }
      }
    }

    let suppTodayReady = 0;
    for (const row of candSupp as any[]) {
      const onlineSettled =
        String(row.refundStatus ?? '').toUpperCase() === 'SUCCESS'
          ? Number(row.refundAmount ?? 0)
          : 0;
      const offlineSettled = suppOffline.get(String(row.id)) ?? 0;
      const pending = ['PENDING', 'PROCESSING'].includes(
        String(row.refundStatus ?? '').toUpperCase(),
      )
        ? Math.abs(Number(row.refundAmount ?? 0))
        : 0;
      const ref = this.resolveRefundState(Number(row.amountTotal ?? 0), {
        settled: onlineSettled + offlineSettled,
        pending,
      });
      const pack = enrich.supplementPackMap.get(String(row.id));
      const res = evaluateSupplementShippingReadiness(
        {
          status: row.status,
          isRefundProcessing: pending > 0,
          refundState: ref.refundState,
          packingDate: row.packingDate ?? null,
          paidAt: row.paidAt ?? null,
          cutoffTime,
          totalItemCount: pack?.total ?? 0,
          unpackedItemCount: pack?.unpacked ?? 0,
        },
        now,
      );
      if (res.shippingReadiness === 'READY_TODAY') suppTodayReady += 1;
    }

    return {
      foodTodayReady,
      foodRegularTodayReady,
      tastingTodayReady,
      suppTodayReady,
    };
  }

  private async computeSummary(
    input: {
      wantFood: boolean;
      wantCustom: boolean;
      wantSupplement: boolean;
      foodWhere: Prisma.OrderWhereInput;
      customWhere: Prisma.CustomRecipeOrderWhereInput;
      supplementWhere: Prisma.SupplementOrderWhereInput;
      foodRows: any[];
      customRows: any[];
      supplementRows: any[];
      foodTotal: number;
      customTotal: number;
      supplementTotal: number;
      foodRefunds: Map<string, OrderRefundSummary>;
      customOfflineRefunds?: Map<string, Array<{ amount: unknown }>>;
      supplementOfflineRefunds?: Map<string, number>;
    },
    actor: { role?: string },
  ): Promise<OrderCenterSummary> {
    // 命中整表都在本页结果里时直接复用已查到的行，避免重复扫表
    const reuseFood =
      !input.wantFood || input.foodRows.length >= input.foodTotal;
    const reuseCustom =
      !input.wantCustom || input.customRows.length >= input.customTotal;
    const reuseSupp =
      !input.wantSupplement ||
      input.supplementRows.length >= input.supplementTotal;

    const [foodMeta, customMeta, suppMeta] = await Promise.all([
      reuseFood
        ? Promise.resolve(input.wantFood ? input.foodRows : [])
        : this.prisma.order.findMany({
            where: input.foodWhere,
            select: { id: true, status: true, amountTotal: true, isSelfUse: true },
          }),
      reuseCustom
        ? Promise.resolve(input.wantCustom ? input.customRows : [])
        : this.prisma.customRecipeOrder.findMany({
            where: input.customWhere,
            select: {
              id: true,
              status: true,
              amount: true,
              refundAmount: true,
              refundStatus: true,
              offlineRefundAmount: true,
              isSelfUse: true,
            },
          }),
      reuseSupp
        ? Promise.resolve(input.wantSupplement ? input.supplementRows : [])
        : this.prisma.supplementOrder.findMany({
            where: input.supplementWhere,
            select: {
              id: true,
              status: true,
              amountTotal: true,
              refundAmount: true,
              refundStatus: true,
            },
          }),
    ]);

    let cancelledCount = 0;
    let validOrderCount = 0;
    let paidOrderCount = 0;
    let selfUseOrderCount = 0;

    for (const r of foodMeta) {
      if (r.status === 'CANCELLED') cancelledCount += 1;
      else {
        validOrderCount += 1;
        if (r.isSelfUse === true) selfUseOrderCount += 1;
        else paidOrderCount += 1;
      }
    }
    for (const r of customMeta) {
      if (r.status === 'CANCELLED') cancelledCount += 1;
      else {
        validOrderCount += 1;
        if (r.isSelfUse === true) selfUseOrderCount += 1;
        else paidOrderCount += 1;
      }
    }
    for (const r of suppMeta) {
      if (r.status === 'CANCELLED') cancelledCount += 1;
      else {
        validOrderCount += 1;
        paidOrderCount += 1;
      }
    }

    if (actor.role === 'STAFF') {
      return {
        orderCount: validOrderCount + cancelledCount,
        validOrderCount,
        paidOrderCount,
        selfUseOrderCount,
        cancelledCount,
        grossAmount: null,
        refundAmount: null,
        netAmount: null,
      };
    }

    const round = (v: number) => Math.round(v * 100) / 100;
    const validFoods = foodMeta.filter((r) => r.status !== 'CANCELLED');
    const validCustoms = customMeta.filter((r) => r.status !== 'CANCELLED');
    const validSupps = suppMeta.filter((r) => r.status !== 'CANCELLED');
    const [foodRefundMap, customOfflineMap, suppOfflineMap] = await Promise.all([
      reuseFood
        ? Promise.resolve(input.foodRefunds)
        : validFoods.length
          ? this.loadFoodRefundSummaries(validFoods.map((r) => String(r.id)))
          : Promise.resolve(new Map<string, OrderRefundSummary>()),
      reuseCustom && input.customOfflineRefunds
        ? Promise.resolve(input.customOfflineRefunds)
        : validCustoms.length
          ? this.loadCustomOfflineRefundMap(
              validCustoms.map((r) => String(r.id)),
            )
          : Promise.resolve(new Map<string, Array<{ amount: unknown }>>()),
      reuseSupp && input.supplementOfflineRefunds
        ? Promise.resolve(input.supplementOfflineRefunds)
        : validSupps.length
          ? this.loadSupplementOfflineRefundMap(
              validSupps.map((r) => String(r.id)),
            )
          : Promise.resolve(new Map<string, number>()),
    ]);

    let gross = 0;
    let refunded = 0;
    let net = 0;

    for (const r of validFoods) {
      if (r.isSelfUse === true) continue;
      const amt = Number(r.amountTotal ?? 0);
      const ref = foodRefundMap.get(String(r.id))?.settled ?? 0;
      gross += amt;
      refunded += ref;
      net += Math.max(0, amt - ref);
    }

    for (const r of validCustoms) {
      if (r.isSelfUse === true) continue;
      const amt = Number(r.amount ?? 0);
      const onlineRef =
        String(r.refundStatus ?? '').toUpperCase() === 'SUCCESS'
          ? Number(r.refundAmount ?? 0)
          : 0;
      const offlineRef = getCustomRecipeOfflineRefundTotal(
        r,
        customOfflineMap.get(String(r.id)) ?? [],
      );
      const ref = onlineRef + offlineRef;
      gross += amt;
      refunded += ref;
      net += Math.max(0, amt - ref);
    }

    for (const r of validSupps) {
      const amt = Number(r.amountTotal ?? 0);
      const onlineRef =
        String(r.refundStatus ?? '').toUpperCase() === 'SUCCESS'
          ? Number(r.refundAmount ?? 0)
          : 0;
      const offlineRef = suppOfflineMap.get(String(r.id)) ?? 0;
      const ref = onlineRef + offlineRef;
      gross += amt;
      refunded += ref;
      net += Math.max(0, amt - ref);
    }

    return {
      orderCount: validOrderCount + cancelledCount,
      validOrderCount,
      paidOrderCount,
      selfUseOrderCount,
      cancelledCount,
      grossAmount: round(gross),
      refundAmount: round(refunded),
      netAmount: round(net),
    };
  }

  private sortItems(
    items: OrderCenterItem[],
    sortBy: OrderCenterSortBy,
  ): OrderCenterItem[] {
    if (sortBy !== 'schedule_asc') {
      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const isTerminal = (item: OrderCenterItem) =>
      ['COMPLETED', 'CANCELLED', 'DELIVERED', 'SHIPPED'].includes(
        String(item.rawStatus || '').toUpperCase(),
      );
    return items.sort((a, b) => {
      const aActive = !isTerminal(a) && Boolean(a.scheduledDate);
      const bActive = !isTerminal(b) && Boolean(b.scheduledDate);
      if (aActive && !bActive) return -1;
      if (!aActive && bActive) return 1;
      if (aActive && bActive) {
        const cmp = String(a.scheduledDate).localeCompare(
          String(b.scheduledDate),
        );
        if (cmp !== 0) return cmp;
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
  }
}
