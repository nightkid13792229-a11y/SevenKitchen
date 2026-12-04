import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TimezoneUtil } from '../../utils/timezone.util';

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

export interface OrderCenterQuery {
  type?: OrderCenterType;
  status?: OrderCenterStatusFilter;
  dateFrom?: string;
  dateTo?: string;
  dateField?: 'created' | 'packing';
  keyword?: string;
  aftersale?: boolean;
  /** 只看赠送单（2026-10-30）；只对食谱定制生效 */
  gift?: boolean;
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
  /** 实收 = 订单金额 − 已退（不小于 0）；员工端不看金额，这里是 null */
  netAmount: number | null;
  /** 退款状态：NONE 没退过 / PARTIAL 部分退 / FULL 已退满 */
  refundState: 'NONE' | 'PARTIAL' | 'FULL';
  /** 赠送单（2026-10-30）：金额 0，列表上必须标出来，否则像价格出错 */
  isGift?: boolean;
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

/** 卡片标签用的售后摘要：一单取最新那条 */
interface SupplementCaseBrief {
  status: string;
  requestType: string;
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
    const fetchSize = Math.min(500, page * pageSize);

    const keywordUserIds = await this.resolveKeywordUserIds(query.keyword);
    const dateWhere = this.buildDateWhere(query);
    const want = (type: OrderCenterType) => !query.type || query.type === type;

    /**
     * 「只看赠送单」只对食谱定制有意义（2026-10-30）。
     *
     * 赠送是定制单的结算方式，鲜食/补剂没有这个概念；
     * 开关打开时列表只查定制单且只查 isGift，但顶部三个数量仍按原口径统计，
     * 否则切到这个筛选，鲜食/补剂会显示 0，像是数据丢了。
     */
    const onlyGift = query.gift === true;
    const wantRows = (type: OrderCenterType) =>
      onlyGift ? type === 'CUSTOM_RECIPE' : want(type);
    /**
     * 补剂售后收口到订单中心（2026-10-30）。
     *
     * 以前这里只取「待受理 / 处理中」的售后单，于是**已经处理完的售后**
     * 在订单中心里彻底看不见 —— 退款成功还会把订单改成「已取消」，
     * 卡片上连「这单退过款」都没有。补剂售后独立页撤掉之后，
     * 订单中心就是员工唯一能看到售后的地方，所以口径改成：
     * **这单提过售后就会出现**，再用卡片标签区分「进行中 / 已结束」。
     *
     * 一单可能有多条售后（被驳回后重新申请、退款后又补发），
     * 卡片上取最新那条；完整历史在补剂订单详情的「售后记录」里。
     */
    const supplementCaseIndex = await this.resolveSupplementCaseIndex();
    const supplementAftersaleIds = Array.from(supplementCaseIndex.keys());
    /**
     * 定制的售后走的是**自己那张表**（`custom_recipe_aftersale`：改稿/退款），
     * 不是鲜食的订单状态、也不是补剂的售后单。
     *
     * 2026-10-30 之前这里直接返回空 → 「只看售后」一开，
     * 定制的售后单会**静默消失**，员工会以为没有单子。现在补上。
     *
     * ⚠️ 无论有没有开「只看售后」都要查：卡片上的「售后处理中」标记
     * 跟筛选是两回事（和补剂的标记口径保持一致）。
     */
    const customOpenCaseMap = await this.resolveCustomOpenCaseMap();
    const customOpenIds = Array.from(customOpenCaseMap.keys());

    const [
      foodRows,
      customRows,
      supplementRows,
      foodTotal,
      customTotal,
      supplementTotal,
    ] = await Promise.all([
      wantRows('FOOD')
        ? this.prisma.order.findMany({
            where: {
              ...dateWhere,
              /**
               * 状态条件和关键词条件都放进 AND：试吃装待发货本身是 OR
               * （FREEZING 或 试吃装 PAID），再和关键词的 OR 平铺会互相覆盖。
               */
              AND: [
                this.foodStatusWhere(query),
                ...(query.keyword
                  ? [
                      {
                        OR: [
                          {
                            orderNo: {
                              contains: query.keyword,
                              mode: 'insensitive' as const,
                            },
                          },
                          {
                            id: {
                              contains: query.keyword,
                              mode: 'insensitive' as const,
                            },
                          },
                          // 老「后台订单」页的搜索支持狗狗名，平移过来不能丢
                          {
                            dog: {
                              name: {
                                contains: query.keyword,
                                mode: 'insensitive' as const,
                              },
                            },
                          },
                          ...(keywordUserIds && keywordUserIds.length > 0
                            ? [{ customerId: { in: keywordUserIds } }]
                            : []),
                        ],
                      },
                    ]
                  : []),
              ],
            },
            select: {
              id: true,
              orderNo: true,
              customerId: true,
              status: true,
              /** 「退款待审核」要判售后类型（2026-11-10） */
              aftersaleType: true,
              type: true,
              amountTotal: true,
              createdAt: true,
              paidAt: true,
              shippedAt: true,
              completedAt: true,
              targetProductionDate: true,
              shippingAddressSnapshot: true,
              dogId: true,
              /** 卡片上要显示狗狗名（2026-11-02） */
              dog: { select: { name: true } },
              /**
               * 为什么要带 items：鲜食单的「下单那一版食谱」只存在
               * `order_item.recipe_snapshot` 里，没有别的表能还原。
               * 一次下单只有一项（下单链路写死了单商品），取第一条即可。
               */
              items: {
                // dogId 也带上：订单级 dogId 理论上够用，但订单项这一份才是
                // 「这道食谱是给哪只狗的」，两边不一致时以订单项为准
                select: {
                  id: true,
                  dogId: true,
                  recipeSnapshot: true,
                  // 卡片上的分装规格（2026-11-14）：袋数 × 每袋克重
                  packageCount: true,
                  packageSpecG: true,
                  packagePlan: true,
                },
                take: 1,
              },
            },
            orderBy: { createdAt: 'desc' },
            take: fetchSize,
          })
        : Promise.resolve([]),
      wantRows('CUSTOM_RECIPE')
        ? this.prisma.customRecipeOrder.findMany({
            where: {
              ...dateWhere,
              ...(query.status
                ? {
                    status: {
                      in: this.customStatuses(query.status) as never[],
                    },
                  }
                : {}),
              ...(query.keyword
                ? {
                    OR: [
                      {
                        orderId: {
                          contains: query.keyword,
                          mode: 'insensitive',
                        },
                      },
                      { id: { contains: query.keyword, mode: 'insensitive' } },
                      // 定制单也按狗狗名搜（老搜索的同一口径）
                      {
                        dog: {
                          name: {
                            contains: query.keyword,
                            mode: 'insensitive',
                          },
                        },
                      },
                      ...(keywordUserIds && keywordUserIds.length > 0
                        ? [{ customerId: { in: keywordUserIds } }]
                        : []),
                    ],
                  }
                : {}),
              ...(query.aftersale
                ? {
                    id: {
                      in: customOpenIds.length ? customOpenIds : ['__none__'],
                    },
                  }
                : {}),
              ...(onlyGift ? { isGift: true } : {}),
            },
            select: {
              id: true,
              orderId: true,
              customerId: true,
              status: true,
              amount: true,
              /** 退款金额（2026-12-04）：审核通过时和 refundStatus=SUCCESS 一起写 */
              refundAmount: true,
              refundStatus: true,
              /** 线下退款登记（财务口径）：已登记就是实退，卡片的实收要减掉 */
              offlineRefundAmount: true,
              createdAt: true,
              paymentConfirmedAt: true,
              deliveredAt: true,
              cancelledAt: true,
              /** 赠送单标记（2026-10-30）：列表要标出来，否则 ¥0 像价格异常 */
              isGift: true,
              /** 交付后的食谱（未交付为 null）：员工端「看食谱」靠它 */
              recipeId: true,
              /**
               * 卡片上要显示的是食谱名，不是顾客名；
               * `recipeId` 一起取，是因为小程序要的是**业务编号**
               * （食谱详情页按 `recipe.recipe_id` 查，给主键会 404）。
               */
              recipe: { select: { recipeId: true, name: true } },
              dogId: true,
              /** 卡片上要显示狗狗名（2026-11-02） */
              dog: { select: { name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: fetchSize,
          })
        : Promise.resolve([]),
      wantRows('SUPPLEMENT')
        ? this.prisma.supplementOrder.findMany({
            where: {
              ...(query.dateField === 'packing' &&
              (query.dateFrom || query.dateTo)
                ? this.buildPackingDateWhere(query)
                : dateWhere),
              ...(query.status
                ? {
                    status: {
                      in: this.supplementStatuses(query.status) as never[],
                    },
                  }
                : {}),
              ...(query.keyword
                ? {
                    OR: [
                      {
                        orderNo: {
                          contains: query.keyword,
                          mode: 'insensitive',
                        },
                      },
                      { id: { contains: query.keyword, mode: 'insensitive' } },
                      // 补剂单的狗名是下单快照，直接在这张表上搜
                      {
                        dogName: {
                          contains: query.keyword,
                          mode: 'insensitive',
                        },
                      },
                      ...(keywordUserIds && keywordUserIds.length > 0
                        ? [{ userId: { in: keywordUserIds } }]
                        : []),
                    ],
                  }
                : {}),
              ...(query.aftersale
                ? {
                    id: {
                      in: supplementAftersaleIds.length
                        ? supplementAftersaleIds
                        : ['__none__'],
                    },
                  }
                : {}),
            },
            select: {
              id: true,
              orderNo: true,
              userId: true,
              status: true,
              amountTotal: true,
              /**
               * 补剂退款（2026-12-04）：`refund_amount` 在**发起时**就写，
               * 成功与否看 `refund_status`。所以两个都取，别只看金额，
               * 否则退款还在处理中就会被当成已经退到手。
               */
              refundAmount: true,
              refundStatus: true,
              createdAt: true,
              paidAt: true,
              packingDate: true,
              shippedAt: true,
              completedAt: true,
              shippingAddressSnapshot: true,
              /** 补剂单可能从食谱/制作单带过来；为空就是纯补剂单，前端不显示入口 */
              recipeId: true,
              /** 补剂单自带了食谱名快照，不用再连表 */
              recipeName: true,
              dogId: true,
              /** 补剂单的狗狗名也是下单快照 */
              dogName: true,
            },
            orderBy: { createdAt: 'desc' },
            take: fetchSize,
          })
        : Promise.resolve([]),
      want('FOOD')
        ? this.prisma.order.count({
            where: this.foodCountWhere(query, keywordUserIds),
          })
        : 0,
      want('CUSTOM_RECIPE')
        ? this.prisma.customRecipeOrder.count({
            where: this.customCountWhere(query, keywordUserIds, customOpenIds),
          })
        : 0,
      want('SUPPLEMENT')
        ? this.prisma.supplementOrder.count({
            where: this.supplementCountWhere(
              query,
              keywordUserIds,
              supplementAftersaleIds,
            ),
          })
        : 0,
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

    /**
     * 鲜食单的退款要现查（2026-12-04）：订单表上没有退款字段，
     * 微信原路退 / 线下登记分别在两张表里。定制和补剂的金额就在自己的行上，
     * 不用多查。只有本页真的查了鲜食单才去查，别让补剂/定制列表白挨两刀。
     */
    const foodRefunds = foodRows.length
      ? await this.loadFoodRefundSummaries(
          foodRows.map((row: any) => String(row.id)),
        )
      : new Map<string, OrderRefundSummary>();

    const items: OrderCenterItem[] = [
      ...foodRows.map((row) => this.mapFood(row, userMap, foodRefunds)),
      ...customRows.map((row) =>
        this.mapCustom(row, userMap, customOpenCaseMap),
      ),
      ...supplementRows.map((row) =>
        this.mapSupplement(row, userMap, supplementCaseIndex),
      ),
    ]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice((page - 1) * pageSize, page * pageSize);

    if (actor.role === 'STAFF') {
      for (const item of items) {
        item.amountTotal = null;
        // 员工不看金额（老板定的口径），退款金额也一并藏起来；
        // 但 refundState 留着 —— 这单退没退，员工得知道，否则会照常做出来发出去
        item.refundAmount = 0;
        item.refundPendingAmount = 0;
        item.netAmount = null;
      }
    }

    return {
      items,
      total: foodTotal + customTotal + supplementTotal,
      page,
      pageSize,
      counts: {
        FOOD: foodTotal,
        CUSTOM_RECIPE: customTotal,
        SUPPLEMENT: supplementTotal,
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
      select: { orderId: true, status: true, requestType: true },
    });
    const index = new Map<string, SupplementCaseBrief>();
    for (const row of rows) {
      if (!index.has(row.orderId)) {
        index.set(row.orderId, {
          status: row.status,
          requestType: row.requestType,
        });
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

  private mapFood(
    row: any,
    users: Map<string, any>,
    refunds: Map<string, OrderRefundSummary>,
  ): OrderCenterItem {
    const group = this.foodGroup(row.status, row.shippedAt, row.type);
    /** 鲜食单一项一道食谱；下单链路写死单商品，这里取第一条 */
    const firstItem = Array.isArray(row.items) ? row.items[0] : null;
    const snapshot = (firstItem?.recipeSnapshot ?? null) as any;
    return this.baseItem({
      type: 'FOOD',
      id: row.id,
      orderNo: row.orderNo || row.id,
      row,
      userId: row.customerId,
      users,
      group,
      rawStatus: row.status,
      subtypeLabel:
        row.type === 'TASTING_PACK'
          ? '试吃装'
          : row.type === 'CUSTOM_SERVICE'
            ? '定制服务'
            : null,
      scheduledDate: row.targetProductionDate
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
      /** 卡片主行显示的是食谱名（老板 2026-10-30 定的口径） */
      recipeName: snapshot?.name ?? null,
      dogId: row.dogId ?? firstItem?.dogId ?? null,
      dogName: row.dog?.name ?? null,
      /**
       * 卡片上的分装规格（2026-11-14）：一单一项，取订单项那一份。
       * `packagePlan` 可能是 Prisma Json，原样透传，前端统一做容错/格式化。
       */
      packageCount: firstItem?.packageCount ?? null,
      packageSpecG: firstItem?.packageSpecG ?? null,
      packagePlan:
        (firstItem?.packagePlan as Array<{
          packageSpecG: number;
          packageCount: number;
        }> | null) ?? null,
    });
  }

  private mapCustom(
    row: any,
    users: Map<string, any>,
    openCaseMap: Map<string, string>,
  ): OrderCenterItem {
    const group = this.customGroup(row.status);
    const openStatus = openCaseMap.get(row.id);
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
      scheduledDate: null,
      amount: Number(row.amount ?? 0),
      /**
       * 定制单的退款金额直接落在订单上（2026-12-04）：
       * `refund_amount` 只在审核通过、`refund_status = SUCCESS` 时一起写；
       * 线下退款有单独的 `offline_refund_amount`。两笔都是实退，相加。
       */
      refund: {
        settled:
          Number(row.refundAmount ?? 0) + Number(row.offlineRefundAmount ?? 0),
        pending:
          String(row.refundStatus ?? '').toUpperCase() === 'PROCESSING' &&
          Number(row.refundAmount ?? 0) > 0
            ? Number(row.refundAmount ?? 0)
            : 0,
      },
      isGift: row.isGift === true,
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
  ): OrderCenterItem {
    const group = this.supplementGroup(row.status, row.shippedAt);
    const caseInfo = caseIndex.get(row.id);
    const caseOpen =
      caseInfo?.status === 'PENDING' || caseInfo?.status === 'PROCESSING';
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
      /**
       * 补剂退款（2026-12-04）：`refund_amount` 发起时就写，
       * 所以必须配 `refund_status` 才分得清「已到账」和「还在退」。
       */
      refund: {
        settled:
          String(row.refundStatus ?? '').toUpperCase() === 'SUCCESS'
            ? Number(row.refundAmount ?? 0)
            : 0,
        pending: ['PENDING', 'PROCESSING'].includes(
          String(row.refundStatus ?? '').toUpperCase(),
        )
          ? Number(row.refundAmount ?? 0)
          : 0,
      },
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
    hasOpenAftersale: boolean;
    aftersaleLabel: string | null;
    /** 只有鲜食退款单会是 true；其它两类暂不标（口径同旧列表） */
    needsRefundReview?: boolean;
    isGift?: boolean;
    itemId: string | null;
    recipeId: string | null;
    recipeName: string | null;
    dogId: string | null;
    dogName: string | null;
    /** 只有鲜食单会传；定制 / 补剂不传，返回 null（2026-11-14） */
    packageCount?: number | null;
    packageSpecG?: number | null;
    packagePlan?: Array<{ packageSpecG: number; packageCount: number }> | null;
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
      netAmount: refund.netAmount,
      refundState: refund.refundState,
      isGift: input.isGift === true,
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
  ): UnifiedStatusGroup {
    if (status === 'INIT') return 'PENDING';
    if (status === 'PENDING_PAYMENT') return 'PENDING_PAYMENT';
    // 试吃装是现货：付款就能发，归「待发货」；普通鲜食的 PAID 才是「处理中」
    if (status === 'PAID' && type === 'TASTING_PACK') return 'TO_SHIP';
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
            { status: 'PAID', type: 'TASTING_PACK' },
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

  private foodCountWhere(query: OrderCenterQuery, userIds: string[] | null) {
    return {
      ...this.buildDateWhere(query),
      // 和列表同口径：草稿单不计入「共 X 单」
      AND: [
        this.foodStatusWhere(query),
        ...(query.keyword
          ? [
              {
                OR: [
                  {
                    orderNo: {
                      contains: query.keyword,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    id: {
                      contains: query.keyword,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    dog: {
                      name: {
                        contains: query.keyword,
                        mode: 'insensitive' as const,
                      },
                    },
                  },
                  ...(userIds && userIds.length > 0
                    ? [{ customerId: { in: userIds } }]
                    : []),
                ],
              },
            ]
          : []),
      ],
    };
  }

  private customCountWhere(
    query: OrderCenterQuery,
    userIds: string[] | null,
    openIds: string[],
  ) {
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
              {
                id: {
                  contains: query.keyword,
                  mode: 'insensitive' as const,
                },
              },
              {
                dog: {
                  name: {
                    contains: query.keyword,
                    mode: 'insensitive' as const,
                  },
                },
              },
              ...(userIds && userIds.length > 0
                ? [{ customerId: { in: userIds } }]
                : []),
            ],
          }
        : {}),
      ...(query.aftersale
        ? { id: { in: openIds.length ? openIds : ['__none__'] } }
        : {}),
      // 总数必须跟着「只看赠送单」一起收窄，否则页码会按 7 条算
      ...(query.gift ? { isGift: true } : {}),
    };
  }

  private supplementCountWhere(
    query: OrderCenterQuery,
    userIds: string[] | null,
    openIds: string[],
  ) {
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
              {
                id: {
                  contains: query.keyword,
                  mode: 'insensitive' as const,
                },
              },
              {
                dogName: {
                  contains: query.keyword,
                  mode: 'insensitive' as const,
                },
              },
              ...(userIds && userIds.length > 0
                ? [{ userId: { in: userIds } }]
                : []),
            ],
          }
        : {}),
      ...(query.aftersale
        ? { id: { in: openIds.length ? openIds : ['__none__'] } }
        : {}),
    };
  }
}
