/**
 * Supplement Order Application Service
 *
 * 补剂订单：把「DIY 制作单上的补剂清单」变成可下单、可分装、可发货的独立订单。
 * 刻意独立于鲜食订单体系（Order/OrderItem 强依赖食谱快照，补剂塞不进去）。
 *
 * 设计文档：docs/_archive/plans/2026-09-18-supplement-shop-design.md
 */

import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TimezoneUtil } from '../../utils/timezone.util';
import { IngredientType } from '../../domain/ingredient/enums';
import {
  SupplementPricingService,
  resolveMaxPortionMultiplier,
  resolveSupplementUsageDisplay,
  roundUpPackAmount,
  type SupplementQuote,
  type SupplementQuoteLineInput,
} from './supplement-pricing.service';
import {
  SupplementShopConfigService,
  type SupplementShopConfigDto,
} from './supplement-shop-config.service';
import type { IngredientPhysicalFormCode } from './supplement-catalog.service';
import { SupplementSchedulingService } from './supplement-scheduling.service';
import { SupplementInventoryService } from './supplement-inventory.service';
import {
  SupplementPackagingService,
  type SupplementPackagingCostEstimate,
} from './supplement-packaging.service';
import { SupplementSnapshotService } from './supplement-snapshot.service';
import { SupplementNotificationService } from './supplement-notification.service';
import { SupplementPlanService } from './supplement-plan.service';
import { computeSheetTotalWeightG } from './supplement-sheet-weight.util';
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import {
  isSupplementUnitOneToOne,
  toSupplementBaseQuantity,
} from './supplement-unit.util';
import { enforceWaybillLock } from '../shipping/waybill-lock';
// ⚠️ 值导入（不是 `import type`）：@Optional 参数的类型要靠 design:paramtypes 暴露给 Nest
import { WaybillReceiptGuardService } from '../shipping/waybill-receipt-guard.service';
import {
  normalizeFinanceAccount,
  resolveFinanceAccount,
} from '../finance/finance-accounts';

/**
 * 按北京日历日（Asia/Shanghai）加月并做月末截断（2026-12-24 审查修复）：
 * 返回目标北京日历日的 UTC 零点，彻底消除 00:00~07:59 打印标签时
 * packedDate（北京时间）与 expiryDate（toISOString UTC 日期）相差 1~4 天的跨时区 bug。
 */
export function addMonths(date: Date, months: number): Date {
  const shanghaiDateOnly = TimezoneUtil.toShanghaiDateOnly(date);
  const baseYear = shanghaiDateOnly.getUTCFullYear();
  const baseMonth = shanghaiDateOnly.getUTCMonth();
  const baseDay = shanghaiDateOnly.getUTCDate();
  const firstOfTarget = new Date(Date.UTC(baseYear, baseMonth + months, 1));
  const lastDay = new Date(
    Date.UTC(
      firstOfTarget.getUTCFullYear(),
      firstOfTarget.getUTCMonth() + 1,
      0,
    ),
  ).getUTCDate();
  return new Date(
    Date.UTC(
      firstOfTarget.getUTCFullYear(),
      firstOfTarget.getUTCMonth(),
      Math.min(baseDay, lastDay),
    ),
  );
}

export function resolvePackedExpiryDate(
  packedAt: Date,
  shelfLifeMonths: number,
  sourceExpiryDate?: Date | null,
): Date {
  const byRule = addMonths(packedAt, shelfLifeMonths);
  if (!sourceExpiryDate) return byRule;
  const sourceDateOnly = TimezoneUtil.toShanghaiDateOnly(sourceExpiryDate);
  return sourceDateOnly.getTime() < byRule.getTime()
    ? sourceExpiryDate
    : byRule;
}

/** 只有仍处于未发货阶段的订单，打标签时才按当天北京日期动态起算分装日期（排除已发货/已完成/售后中/已取消） */
const UNSHIPPED_LABEL_STATUSES = ['PAID', 'PACKING', 'PACKED'];

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** 标签默认储存条件（原料档案没填时兜底） */
const DEFAULT_STORAGE_CONDITION = '避光、密封、阴凉干燥处保存';

/** 标签上的合规声明 */
const LABEL_DISCLAIMER = '分装小样，非直接食用，按标示用量添加';

/** 袋内含食品级硅胶干燥剂时的提示 */
const LABEL_DESICCANT_NOTICE = '内含干燥剂，请勿食用';

/** 数值展示：整数不带小数点，否则最多两位小数 */
function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value)
    ? String(value)
    : String(Math.round(value * 100) / 100);
}

export interface SupplementQuoteRequest {
  /**
   * 旧协议：{ ingredientId, amount }（客户端算量）；
   * 新协议：{ ingredientId, recipeItemId }（服务端算量，amount 可省略）。
   */
  lines: Array<{
    ingredientId: string;
    amount?: number;
    recipeItemId?: string;
  }>;
  /**
   * 加量份数（1 = 不加量）。每份 = 每个补剂多做一袋同样规格的小袋。
   * 服务端会按配置的份数上限与总天数上限校验，越界直接拒绝。
   */
  portionMultiplier?: number;
  /**
   * 制作单覆盖的天数。加量要靠它算总天数与"每天成本"，
   * 也是"总天数 ≤ 效期安全线"这条校验的必需输入。
   */
  cycleDays?: number;
  /** 新协议必须带：制作单 ID（算量、版本锚定、冻结快照都靠它） */
  diySheetId?: string;
}

export interface CreateSupplementOrderRequest extends SupplementQuoteRequest {
  addressId: string;
  recipeId?: string;
  recipeName?: string;
  dogId?: string;
  dogName?: string;
  reorderFromOrderNo?: string;
  remark?: string;
}

export interface SupplementQuoteResponse {
  quote: SupplementQuote;
  /** 用户提交但当前不可购买的补剂（已下架 / 非补剂 / 无价） */
  unavailable: Array<{ ingredientId: string; name: string; reason: string }>;
  enabled: boolean;
  /** 库存系统验收前的软提示；不阻止下单 */
  inventoryWarnings: string[];
}

export interface SupplementOrderItemOriginalView {
  ingredientId: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  unit: string;
  packedAmount: number;
  price?: number | null;
}

export interface SupplementOrderItemView {
  id: string;
  ingredientId: string;
  recipeItemId?: string | null;
  sourceIngredientId?: string | null;
  dosageSnapshot?: unknown | null;
  originalItem?: SupplementOrderItemOriginalView | null;
  adjustedAt?: string | null;
  name: string;
  brand: string | null;
  productModel: string | null;
  physicalForm: string | null;
  unit: string;
  requestedAmount: number;
  packedAmount: number;
  unitCost: number;
  cost: number;
  price: number;
  bags: number;
  shelfLifeMonths: number;
  storageCondition: string | null;
  batchNo: string | null;
  sourceExpiryDate: string | null;
  packedExpiryDate: string | null;
  packedAt: string | null;
}

export interface SupplementOrderView {
  id: string;
  orderNo: string;
  status: string;
  bagCount: number;
  amountSupplement: number;
  amountServiceFee: number;
  amountPackaging: number;
  amountGoods: number;
  amountShipping: number;
  amountTotal: number;
  /** 内部补剂成本（仅管理员可见，不对顾客和脱敏员工展示） */
  supplementCost?: number;
  /** 内部包材成本（按包材自动扣减新规则核算，仅管理员可见，不对顾客和脱敏员工展示） */
  packagingCost?: number;
  /** 内部包材成本明细（仅管理员可见，不对顾客和脱敏员工展示） */
  packagingCostBreakdown?: SupplementPackagingCostEstimate | null;
  /** 员工端：金额字段已被后端脱敏，前端不要展示金额区 */
  amountsRedacted?: boolean;
  /** 是否有未完结补剂售后（新 case，不依赖订单旧 aftersaleType） */
  hasOpenAftersale?: boolean;
  openAftersaleLabel?: string | null;
  /** 是否有微信退款处理中（订单级或未完结退款 case，员工端不脱敏） */
  isRefundProcessing?: boolean;
  /** 库存系统验收前的软提示：本次分装缺料，但不阻断 */
  inventoryWarnings?: string[];
  shippingDescription: string | null;
  receiverName: string;
  receiverPhone: string;
  receiverRegion: string;
  receiverDetail: string;
  recipeId: string | null;
  recipeName: string | null;
  dogId: string | null;
  dogName: string | null;
  cycleDays: number | null;
  /** 本单买了几份（1 = 未加量） */
  portionMultiplier: number;
  /** 本单覆盖的总天数（下单时快照） */
  totalDays: number | null;
  remark: string | null;
  paymentMethod: string | null;
  hasTransactionId?: boolean;
  payerAccount?: string | null;
  paymentStatus: string | null;
  paidAt: string | null;
  /** 分装日（预计发货日）；null = 待排期 */
  packingDate: string | null;
  aftersaleType: string | null;
  aftersaleReason: string | null;
  refundStatus: string | null;
  refundAmount: number | null;
  refundOutNo: string | null;
  refundId: string | null;
  refundReason: string | null;
  refundedAt: string | null;
  reshipFromOrderNo: string | null;
  trackingNumber: string | null;
  carrierCode: string | null;
  shippedAt: string | null;
  createdAt: string;
  /** 补剂人工调整说明与发货后退差（2026-12-19） */
  adjustmentNote?: string | null;
  adjustedAt?: string | null;
  adjustedAmountTotal?: number | null;
  priceDiffRefundAmount?: number | null;
  priceDiffSubsidyAmount?: number | null;
  priceDiffRefundStatus?: string | null;
  priceDiffRefundedAt?: string | null;
  priceDiffRefundError?: string | null;
  /** 打过标签后又调整了补剂时，需重新打印的新标签张数 */
  unprintedAdjustedBags?: number;
  /**
   * 这单的全部售后记录（2026-10-30，新→旧）。
   *
   * 为什么放在订单详情里：补剂售后独立页撤掉后，订单中心卡片只知道
   * 「这单有没有售后、到哪一步」，具体的诉求 / 原因 / 补发单号，
   * 以及「一单提过两条售后」这种情况，都靠这里展开。
   * 员工端脱敏：不给退款金额。
   */
  aftersaleCases?: SupplementOrderAftersaleCaseView[];
  items: SupplementOrderItemView[];
}

/** 订单详情里的一条售后记录（员工只看流程，不看钱） */
export interface SupplementOrderAftersaleCaseView {
  id: string;
  caseNo: string;
  status: string;
  requestType: string;
  requestedReason: string;
  resolutionType: string | null;
  reshipOrderNo: string | null;
  createdAt: string;
  /** 仅管理员可见；员工端为 null */
  refundAmount: number | null;
  /** 退款执行态（PENDING / PROCESSING / SUCCESS / FAILED / ABNORMAL / CLOSED），员工端不脱敏 */
  refundStatus?: string | null;
}

export type SupplementLabelType = 'ITEM' | 'SET_COVER';

export interface SupplementCoverChecklistItem {
  name: string;
  amountText: string;
}

export interface SupplementLabel {
  /** 标签唯一标识：同一个补剂有多袋时各不相同，列表 key 用它 */
  labelId: string;
  /** 内容指纹：包含补剂/每袋量/单位/效期/套号，用于替换后精准识别哪几张需重打 */
  revisionKey?: string;
  /** 标签类型：ITEM=小袋补剂标签；SET_COVER=多套外层自封袋套装封面贴 */
  labelType?: SupplementLabelType;
  /** 该补剂是否经管理员手动调整过 */
  adjusted?: boolean;
  itemId: string;
  productName: string;
  /** 补剂品牌（2026-12-26：标签重点展示名称 + 品牌 + 形态，不再印冗长规格） */
  brand?: string;
  /** 补剂形态中文标（片剂 / 粉末 / 胶囊 / 液体） */
  physicalFormLabel?: string;
  amountText: string;
  /** 这是该补剂的第几套/袋（从 1 开始） */
  bagIndex: number;
  /** 该补剂一共几套/袋。加量后 > 1，此时每套都要贴一张标签 */
  bagTotal: number;
  /** 套装序号（从 1 开始） */
  setIndex?: number;
  /** 总套数 */
  setTotal?: number;
  packedDate: string;
  expiryDate: string;
  batchNo: string | null;
  storageCondition: string;
  sourceProduct: string;
  sourceExpiryDate: string;
  /** 关联食谱名称与适配食材克重 */
  recipeSpecText?: string;
  /** 关联食谱名（供封面贴使用） */
  recipeName?: string;
  /** 单套适配食材总克重（供封面贴使用） */
  totalWeightG?: number | null;
  /** 封面贴内含补剂清单（供外袋装箱核对） */
  coverItems?: SupplementCoverChecklistItem[];
  /** 标签「用法」：精简为「整袋加入」或「使用 X」 */
  usageText: string;
  /** 热敏标签显著提示：「整袋加入」或「使用 X」 */
  actualUsageText?: string;
  /** 已精简去掉余量长句，保留可选字段兼容旧调用方 */
  actualUsageHint?: string;
  /** 仅后台数据留痕；标签纸面不再展示已换款提示 */
  isSubstituted?: boolean;
  /** 标签「分装者」：第一版用品牌名，后续可接操作人 */
  packerName: string;
  disclaimer: string;
}

export interface SupplementOrderLabels {
  orderNo: string;
  brandName: string;
  receiverName: string;
  labels: SupplementLabel[];
}

export interface ListSupplementOrdersQuery {
  status?: string;
  /** 仅后台使用：按订单号 / 收件人 / 手机号模糊搜索 */
  keyword?: string;
  page?: number;
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

@Injectable()
export class SupplementOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricingService: SupplementPricingService,
    private readonly configService: SupplementShopConfigService,
    @Optional()
    private readonly schedulingService?: SupplementSchedulingService,
    @Optional()
    private readonly inventoryService?: SupplementInventoryService,
    @Optional()
    private readonly snapshotService?: SupplementSnapshotService,
    @Optional()
    private readonly notificationService?: SupplementNotificationService,
    @Optional()
    private readonly supplementPackagingService?: SupplementPackagingService,
    /** 发货硬锁（2026-11-10）：小程序来的发货要求先验存根；缺失时 fail closed */
    @Optional()
    private readonly waybillReceiptGuard?: WaybillReceiptGuardService,
    /** 三口径拆分后的计划解析（2026-11-15）：放在最后，避免挪动既有参数位 */
    @Optional()
    private readonly supplementPlanService?: SupplementPlanService,
  ) {}

  /**
   * 报价（无副作用）。
   * 价格永远由服务端按补剂档案现算，客户端只提供 ingredientId 与用量。
   */
  async quote(
    request: SupplementQuoteRequest,
    userId?: string,
  ): Promise<SupplementQuoteResponse> {
    const { quote, unavailable, config } = await this.buildQuote(request, userId);
    return {
      quote,
      unavailable,
      enabled: config.enabled,
      inventoryWarnings: await this.buildInventoryWarnings(quote),
    };
  }

  /** 创建补剂订单（价格服务端重算，不信任客户端传来的金额） */
  async createOrder(
    userId: string,
    request: CreateSupplementOrderRequest,
  ): Promise<SupplementOrderView> {
    const { quote, unavailable, config, meta, dosage } =
      await this.buildQuote(request, userId);

    if (!config.enabled) {
      throw new BadRequestException('补剂商城暂未开放');
    }

    if (unavailable.length > 0) {
      throw new BadRequestException(
        `以下补剂当前不可购买，请先移除：${unavailable
          .map((item) => `${item.name}（${item.reason}）`)
          .join('；')}`,
      );
    }

    if (
      config.minOrderAmount > 0 &&
      quote.goodsSubtotal < config.minOrderAmount
    ) {
      throw new BadRequestException(
        `商品金额未达最低起送 ${config.minOrderAmount.toFixed(2)} 元`,
      );
    }

    if (request.reorderFromOrderNo) {
      const source = await this.prisma.supplementOrder.findUnique({
        where: { orderNo: request.reorderFromOrderNo },
        select: { id: true, userId: true },
      });
      if (!source || source.userId !== userId) {
        throw new BadRequestException('再次购买的来源订单不存在');
      }
    }

    const address = await this.prisma.address.findUnique({
      where: { id: request.addressId },
    });
    if (!address || address.userId !== userId) {
      throw new BadRequestException('收货地址不存在');
    }

    const region = (address.region || {}) as Record<string, unknown>;
    const shippingAddressSnapshot = {
      addressId: address.id,
      recipientName: address.recipientName,
      phone: address.phone,
      region: {
        province: String(region.province ?? ''),
        city: String(region.city ?? ''),
        district: region.district ? String(region.district) : undefined,
      },
      detail: address.detail,
    };

    let packagingCostEstimate: SupplementPackagingCostEstimate | null = null;
    if (this.supplementPackagingService) {
      try {
        packagingCostEstimate =
          await this.supplementPackagingService.estimatePackagingCost({
            items: quote.lines.map((line) => ({
              name: line.name,
              unit: line.unit,
              physicalForm: line.physicalForm,
              packedAmount: line.packedAmount,
              bags: line.bags,
            })),
            portionMultiplier: quote.portionMultiplier,
            bagCount: quote.bagCount,
            shippingType: 'NORMAL',
            boxCount: 1,
          });
      } catch (error) {
        console.warn(
          '[SupplementOrderService] 计算补剂内部包材成本失败（不阻断下单）:',
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    const orderId = await this.prisma.$transaction(async (tx) => {
      const orderNo = await this.generateOrderNo(tx);

      const created = await tx.supplementOrder.create({
        data: {
          orderNo,
          userId,
          status: 'PENDING_PAYMENT',
          bagCount: quote.bagCount,
          amountSupplement: quote.supplementPrice,
          amountServiceFee: quote.serviceFee,
          amountPackaging: quote.packagingFee,
          amountGoods: quote.goodsSubtotal,
          amountShipping: quote.shippingFee,
          amountTotal: quote.total,
          supplementCost: quote.supplementCost,
          packagingCost: packagingCostEstimate?.totalCost ?? 0,
          shippingDescription: quote.shippingDescription,
          pricingSnapshot: this.buildPricingSnapshot(
            config,
            packagingCostEstimate,
          ),
          shippingAddressSnapshot,
          recipeId: request.recipeId ?? null,
          recipeName: request.recipeName ?? null,
          dogId: request.dogId ?? null,
          dogName: request.dogName ?? null,
          diySheetId: request.diySheetId ?? null,
          // 2026-11-01：天数已从补剂里去掉。cycleDays 只做历史兼容（老客户端仍可能传），
          // totalDays 不再计算，落库为 null。
          cycleDays: request.cycleDays ?? null,
          reorderFromOrderNo: request.reorderFromOrderNo ?? null,
          // 加量信息：份数取报价里已校验收敛过的值
          portionMultiplier: quote.portionMultiplier,
          totalDays: quote.totalDays,
          remark: request.remark ?? null,
          items: {
            create: quote.lines.map((line) => {
              const dosageLines = (dosage?.byIngredient.get(
                line.ingredientId,
              ) ?? []) as any[];
              return {
              ingredientId: line.ingredientId,
              recipeItemId: dosageLines[0]?.recipeItemId ?? null,
              sourceIngredientId:
                dosageLines[0]?.sourceIngredientId ?? null,
              dosageSnapshot: dosageLines.length
                ? ({
                    totalWeightG: dosage?.totalWeightG ?? null,
                    weightSource: dosage?.weightSource ?? 'DIY_SHEET',
                    lines: dosageLines,
                  } as Prisma.InputJsonValue)
                : undefined,
              name: line.name,
              brand: meta.get(line.ingredientId)?.brand ?? null,
              productModel: meta.get(line.ingredientId)?.productModel ?? null,
              physicalForm:
                line.physicalForm as unknown as
                  | 'POWDER'
                  | 'TABLET'
                  | 'CAPSULE'
                  | 'LIQUID',
              unit: line.unit,
              requestedAmount: line.requestedAmount,
              packedAmount: line.packedAmount,
              unitCost: line.unitCost,
              cost: line.cost,
              price: line.price,
              bags: line.bags,
              shelfLifeMonths: line.shelfLifeMonths,
              storageCondition:
                meta.get(line.ingredientId)?.storageCondition ||
                DEFAULT_STORAGE_CONDITION,
              };
            }),
          },
        },
        select: { id: true },
      });

      if (request.diySheetId) {
        await this.snapshotService?.freezeForOrder(tx, {
          orderId: created.id,
          userId,
          diySheetId: request.diySheetId,
        });
      }

      if (request.reorderFromOrderNo && tx.supplementOrderEvent) {
        await tx.supplementOrderEvent.create({
          data: {
            orderId: created.id,
            type: 'REORDERED',
            actorType: 'CUSTOMER',
            actorId: userId,
            reason: `再次购买，来源 ${request.reorderFromOrderNo}`,
            metadata: { sourceOrderNo: request.reorderFromOrderNo },
          },
        });
      }

      return created.id;
    });

    return this.getOrder(userId, orderId);
  }

  async listOrders(
    userId: string,
    query: ListSupplementOrdersQuery = {},
  ): Promise<{ items: SupplementOrderView[]; total: number; page: number; pageSize: number }> {
    const { skip, take, page, pageSize } = this.normalizePaging(query);
    const where: Prisma.SupplementOrderWhereInput = {
      userId,
      ...(query.status ? { status: query.status as never } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.supplementOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { items: { orderBy: { createdAt: 'asc' } } },
      }),
      this.prisma.supplementOrder.count({ where }),
    ]);

    const items = await this.decorateOpenAftersale(
      rows.map((row) => this.toOrderView(row)),
    );
    return { items, total, page, pageSize };
  }

  async getOrder(userId: string, orderId: string): Promise<SupplementOrderView> {
    const order = await this.prisma.supplementOrder.findFirst({
      where: { id: orderId, userId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });

    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    const [view] = await this.decorateOpenAftersale([this.toOrderView(order)]);
    return view;
  }

  /**
   * 「售后中」的订单范围（2026-11-02）。
   *
   * 新售后流程不把订单 status 改成 AFTERSALE —— 那会把「已发货/已完成」
   * 这个履约状态覆盖掉，发货、自动完成、退款都会跟着乱。
   * 所以「售后中」是一个派生条件：有 PENDING/PROCESSING 售后记录的单，
   * 加上旧的 status=AFTERSALE 存量单。
   */
  private async buildOpenAftersaleWhere(): Promise<Prisma.SupplementOrderWhereInput> {
    let orderIds: string[] = [];
    try {
      const cases = await (this.prisma as any).aftersaleCase?.findMany?.({
        where: {
          orderType: 'SUPPLEMENT',
          status: { in: ['PENDING', 'PROCESSING'] },
        },
        select: { orderId: true },
        distinct: ['orderId'],
      });
      orderIds = (cases ?? [])
        .map((row: { orderId?: string }) => row.orderId)
        .filter((id: string | undefined): id is string => Boolean(id));
    } catch {
      // 旧库/测试环境没有 case 表时只查旧 AFTERSALE
    }
    return {
      OR: [
        { id: { in: orderIds.length > 0 ? orderIds : ['__none__'] } },
        { status: 'AFTERSALE' },
      ],
    };
  }

  /** 后台：所有补剂订单 */
  async listAllOrders(
    query: ListSupplementOrdersQuery = {},
    actor: { role?: string } = {},
  ): Promise<{ items: SupplementOrderView[]; total: number; page: number; pageSize: number }> {
    const { skip, take, page, pageSize } = this.normalizePaging(query);
    const keyword = (query.keyword || '').trim();

    const and: Prisma.SupplementOrderWhereInput[] = [];

    // 2026-11-02：分装工单取消后，PAID / PACKING / PACKED 在员工眼里
    // 都是「待发货」。列表用一个 TO_SHIP 分组去查，避免前端把同一件事
    // 拆成三个状态、漏看旧单。
    if (query.status === 'TO_SHIP') {
      and.push({ status: { in: ['PAID', 'PACKING', 'PACKED'] } });
    } else if (query.status === 'AFTERSALE') {
      // 「售后中」不再看订单 status（新售后不改订单状态），
      // 而是看有没有未完结的售后记录；旧 AFTERSALE 数据继续兼容。
      and.push(await this.buildOpenAftersaleWhere());
    } else if (query.status) {
      and.push({ status: query.status as never });
    }

    if (keyword) {
      and.push({
        OR: [
          { orderNo: { contains: keyword, mode: 'insensitive' } },
          {
            shippingAddressSnapshot: {
              path: ['recipientName'],
              string_contains: keyword,
            },
          },
          {
            shippingAddressSnapshot: {
              path: ['phone'],
              string_contains: keyword,
            },
          },
        ],
      });
    }

    const where: Prisma.SupplementOrderWhereInput =
      and.length > 0 ? { AND: and } : {};

    const [rows, total] = await Promise.all([
      this.prisma.supplementOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { items: { orderBy: { createdAt: 'asc' } } },
      }),
      this.prisma.supplementOrder.count({ where }),
    ]);

    const isStaff = actor.role === 'STAFF';
    const items = await this.decorateOpenAftersale(
      rows.map((row) => this.toOrderView(row, isStaff, !isStaff)),
    );
    return { items, total, page, pageSize };
  }

  async getOrderById(
    orderId: string,
    actor: { role?: string } = {},
  ): Promise<SupplementOrderView> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    const isStaff = actor.role === 'STAFF';
    const [view] = await this.decorateOpenAftersale([
      this.toOrderView(order, isStaff, !isStaff),
    ]);
    if (
      !isStaff &&
      !view.packagingCostBreakdown &&
      this.supplementPackagingService &&
      order.items.length > 0
    ) {
      try {
        const estimated =
          await this.supplementPackagingService.estimatePackagingCost({
            items: order.items.map((item) => ({
              name: item.name,
              unit: item.unit,
              physicalForm: item.physicalForm,
              packedAmount: Number(item.packedAmount),
              bags: item.bags,
            })),
            portionMultiplier: order.portionMultiplier ?? 1,
            bagCount: order.bagCount,
            shippingType:
              order.carrierCode === 'NONE' ? 'NOT_REQUIRED' : 'NORMAL',
            boxCount: 1,
          });
        view.packagingCost = estimated.totalCost;
        view.packagingCostBreakdown = estimated;
      } catch {
        // 历史单实时估算失败不影响订单详情打开
      }
    }
    view.aftersaleCases = await this.loadAftersaleCases(
      orderId,
      isStaff,
    );
    view.unprintedAdjustedBags = await this.countUnprintedAdjustedBags(
      orderId,
      order.items,
    );
    return view;
  }

  /**
   * 如果之前已经打过标签，之后管理员又更换了其中某些补剂，
   * 统计需要重新打印的新标签张数（仅统计 adjustedAt 晚于最近一次打印事件的行）。
   */
  private async countUnprintedAdjustedBags(
    orderId: string,
    items: Array<{ bags: number; adjustedAt?: Date | null }>,
  ): Promise<number> {
    const adjustedItems = items.filter((item) => Boolean(item.adjustedAt));
    if (adjustedItems.length === 0) return 0;
    try {
      const lastPrint = await (this.prisma as any).supplementOrderEvent?.findFirst?.({
        where: { orderId, type: 'LABEL_PRINTED' },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      if (!lastPrint?.createdAt) return 0;
      const lastPrintedAt = new Date(lastPrint.createdAt).getTime();
      return adjustedItems
        .filter((item) => item.adjustedAt!.getTime() > lastPrintedAt)
        .reduce((sum, item) => sum + Math.max(1, item.bags ?? 1), 0);
    } catch {
      return 0;
    }
  }

  /**
   * 这单的全部售后记录（2026-10-30）。
   *
   * 和 `decorateOpenAftersale` 一样用可选链兜底：旧库/测试环境没有
   * `aftersale_case` 表时，订单详情照常打开，只是没有售后区块，
   * 不能因为查售后把整页拖黑。
   * 员工端不给退款金额 —— 和售后列表的口径保持一致。
   */
  private async loadAftersaleCases(
    orderId: string,
    redact: boolean,
  ): Promise<SupplementOrderAftersaleCaseView[]> {
    try {
      const rows = await (this.prisma as any).aftersaleCase?.findMany?.({
        where: { orderType: 'SUPPLEMENT', orderId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          caseNo: true,
          status: true,
          requestType: true,
          requestedReason: true,
          resolutionType: true,
          reshipOrderNo: true,
          createdAt: true,
          refundAmount: true,
          refundStatus: true,
        },
      });
      if (!Array.isArray(rows)) return [];
      return rows.map((row: any) => ({
        id: row.id,
        caseNo: row.caseNo,
        status: row.status,
        requestType: row.requestType,
        requestedReason: row.requestedReason ?? '',
        resolutionType: row.resolutionType ?? null,
        reshipOrderNo: row.reshipOrderNo ?? null,
        createdAt:
          row.createdAt instanceof Date
            ? row.createdAt.toISOString()
            : String(row.createdAt ?? ''),
        refundAmount:
          redact || row.refundAmount === null || row.refundAmount === undefined
            ? null
            : Number(row.refundAmount),
        refundStatus: row.refundStatus ?? null,
      }));
    } catch {
      return [];
    }
  }

  // ---------------- 后台：收款 / 分装 / 发货 / 售后 ----------------

  /** 各状态的订单数，用于后台工作台角标 */
  async getStatusCounts(): Promise<Record<string, number>> {
    const rows = await this.prisma.supplementOrder.groupBy({
      by: ['status'],
      _count: { _all: true },
    });
    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.status] = row._count._all;
    }

    // 「售后中」不是订单 status，而是「有未完结售后记录」的派生数量；
    // 旧 AFTERSALE 存量单也算进去，避免后台 tab 的角标永远是 0。
    if ((this.prisma as any).aftersaleCase?.findMany) {
      try {
        const where = await this.buildOpenAftersaleWhere();
        counts.AFTERSALE = await this.prisma.supplementOrder.count({ where });
      } catch {
        // 查不到就保留 groupBy 出来的旧 AFTERSALE 数量
      }
    }

    return counts;
  }

  /**
   * 人工确认收款（2026-12-15 4A 新口径）：
   * 历史 MANUAL 旧单保持原财务归类不动；新人工确认收款统一写入明确线下渠道
   * （OFFLINE_WECHAT / OFFLINE_ALIPAY / OTHER）+ payerAccount，不扣微信手续费。
   */
  async confirmPayment(
    orderId: string,
    dto: {
      transactionId?: string;
      paymentMethod?: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER';
      payerAccount?: string;
    } = {},
  ): Promise<SupplementOrderView> {
    const order = await this.requireOrder(orderId);
    this.assertStatus(order.status, ['PENDING_PAYMENT'], '确认收款');

    const allowedMethods = ['OFFLINE_WECHAT', 'OFFLINE_ALIPAY', 'OTHER'] as const;
    const rawMethod = dto.paymentMethod ?? 'OFFLINE_WECHAT';
    if (!allowedMethods.includes(rawMethod as any)) {
      throw new BadRequestException(
        '线下收款方式必须是 OFFLINE_WECHAT / OFFLINE_ALIPAY / OTHER',
      );
    }
    const defaultAccount =
      rawMethod === 'OFFLINE_ALIPAY' ? 'PERSONAL_ALIPAY' : 'PERSONAL_WECHAT';
    const rawAccount = String(dto.payerAccount ?? '').trim();
    const payerAccount = rawAccount
      ? normalizeFinanceAccount(rawAccount)
      : defaultAccount;

    await this.prisma.supplementOrder.update({
      where: { id: orderId },
      data: {
        status: 'PAID',
        paymentMethod: rawMethod,
        payerAccount,
        paymentStatus: 'SUCCESS',
        transactionId: dto.transactionId?.trim() || null,
        paidAt: new Date(),
      },
    });

    await this.scheduleAfterPayment(orderId);
    return this.getOrderById(orderId);
  }

  /**
   * 微信支付回调确认收款（幂等）。
   * 与人工确认分开，便于区分收款渠道与对账。
   */
  async confirmPaymentFromWechat(
    orderId: string,
    transactionId: string,
    successTime?: Date | null,
  ): Promise<SupplementOrderView> {
    const order = await this.requireOrder(orderId);

    // 微信可能重复回调：已付款但仍未排期时，补一次排期；不重复写收款
    if (order.status === 'PAID') {
      await this.scheduleAfterPayment(orderId);
      return this.getOrderById(orderId);
    }

    this.assertStatus(order.status, ['PENDING_PAYMENT'], '确认收款');

    await this.prisma.supplementOrder.update({
      where: { id: orderId },
      data: {
        status: 'PAID',
        paymentMethod: 'WECHAT_PAY',
        paymentStatus: 'SUCCESS',
        transactionId: transactionId || null,
        // 用微信 success_time，而不是回调到达时间；拿不到才用当前时间
        paidAt: successTime ?? new Date(),
      },
    });

    await this.scheduleAfterPayment(orderId);
    return this.getOrderById(orderId);
  }

  /**
   * 排期是支付后的后续动作：失败不能把已确认的收款回滚。
   * 失败时排期服务会写 SCHEDULE_FAILED，定时任务会重试。
   */
  private async scheduleAfterPayment(orderId: string): Promise<void> {
    if (!this.schedulingService) return;
    try {
      await this.schedulingService.scheduleOrder(orderId, { type: 'SYSTEM' });
    } catch {
      // 排期服务已记录事件；这里只保证支付确认成功
    }
  }

  /**
   * 完成分装：为每一袋填写原瓶到期日，系统算出标签效期。
   *
   * 守卫：
   * - 必须覆盖订单里全部袋子（漏填会被拒绝，避免发出没有标签效期的货）
   * - 原瓶剩余保质期低于配置阈值时拒绝分装（这种货应该退款或换货，而不是发出去）
   * - 标签效期 = min(原瓶到期日, 分装日 + 该形态的效期系数)
   */
  async packOrder(
    orderId: string,
    dto: {
      items: Array<{
        itemId: string;
        batchNo?: string;
        sourceExpiryDate: string;
      }>;
      force?: boolean;
      forceReason?: string;
    },
    actor: { type: 'STAFF' | 'ADMIN'; id?: string | null } = { type: 'STAFF' },
  ): Promise<SupplementOrderView> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    this.assertStatus(order.status, ['PAID', 'PACKING'], '分装');

    if (await this.hasPendingSupplementRefund(orderId, order)) {
      throw new BadRequestException(
        '该订单有未完结或处理中的退款，不能分装；请先等待退款结果确认',
      );
    }

    const config = await this.configService.getConfig();
    const packedAt = new Date();
    const itemsById = new Map(order.items.map((item) => [item.id, item]));

    for (const input of dto.items) {
      if (!itemsById.has(input.itemId)) {
        throw new BadRequestException(
          `该分装行不属于这张订单: ${input.itemId}`,
        );
      }
    }

    const missing = order.items.filter(
      (item) => !dto.items.some((input) => input.itemId === item.id),
    );
    if (missing.length > 0) {
      throw new BadRequestException(
        `还有 ${missing.length} 袋没填原瓶到期日：${missing
          .map((item) => item.name)
          .join('、')}`,
      );
    }

    const planned = dto.items.map((input) => {
      const item = itemsById.get(input.itemId)!;
      const sourceExpiryDate = new Date(input.sourceExpiryDate);
      if (Number.isNaN(sourceExpiryDate.getTime())) {
        throw new BadRequestException(
          `「${item.name}」的原瓶到期日格式不正确`,
        );
      }

      const remainingDays = Math.floor(
        (sourceExpiryDate.getTime() - packedAt.getTime()) / MS_PER_DAY,
      );
      if (remainingDays < config.minRemainingShelfLifeDays) {
        throw new BadRequestException(
          `「${item.name}」原瓶只剩 ${remainingDays} 天保质期，低于 ${config.minRemainingShelfLifeDays} 天的下限，不允许分装发货。请改走退款或换货。`,
        );
      }

      return {
        itemId: item.id,
        batchNo: input.batchNo?.trim() || null,
        sourceExpiryDate,
        packedExpiryDate: resolvePackedExpiryDate(
          packedAt,
          item.shelfLifeMonths,
          sourceExpiryDate,
        ),
      };
    });

    const force = dto.force === true;
    if (force && actor.type !== 'ADMIN') {
      throw new BadRequestException('只有管理员可以强制分装');
    }
    if (force && !dto.forceReason?.trim()) {
      throw new BadRequestException('强制分装必须填写原因');
    }

    let inventoryWarnings: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      // 条件更新先抢订单：并发分装第二次会拿到 count=0
      if (typeof (tx.supplementOrder as any).updateMany === 'function') {
        const claimed = await tx.supplementOrder.updateMany({
          where: {
            id: orderId,
            status: { in: ['PAID', 'PACKING'] },
          },
          data: { status: 'PACKED' },
        });
        if (claimed.count !== 1) {
          throw new BadRequestException('订单已被其他人处理，请刷新后再试');
        }
      }

      const shortages = this.inventoryService
        ? await this.inventoryService.getShortages(tx, orderId)
        : [];
      // 库存系统尚未验收：缺料只提示，不阻断分装。
      // 管理员“强制分装”仍保留，用于语义上的显式确认/留痕。
      inventoryWarnings = shortages.map(
        (item) =>
          `${item.name}需 ${item.required}，账面 ${item.onHand}，已占用 ${item.allocated}`,
      );

      for (const row of planned) {
        await tx.supplementOrderItem.update({
          where: { id: row.itemId },
          data: {
            batchNo: row.batchNo,
            sourceExpiryDate: row.sourceExpiryDate,
            packedExpiryDate: row.packedExpiryDate,
            packedAt,
          },
        });
      }
      await this.inventoryService?.consumeForOrder(tx, orderId, {
        // 当前阶段不因库存/预占缺失阻断分装；缺料在响应和事件中提示
        allowMissing: true,
      });
      // 2026-12-21：补剂包材扣除节点统一移至「确认发货」，分装时不再扣包材
      if (typeof (tx.supplementOrder as any).updateMany !== 'function') {
        await tx.supplementOrder.update({
          where: { id: orderId },
          data: { status: 'PACKED' },
        });
      }
      if (tx.supplementOrderEvent) {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: force ? 'FORCE_PACKED' : 'PACKED',
            fromValue: order.status,
            toValue: 'PACKED',
            actorType: actor.type,
            actorId: actor.id ?? null,
            reason: force ? dto.forceReason!.trim() : null,
            metadata:
              shortages.length > 0
                ? ({
                    shortages,
                    inventoryWarnings: true,
                    forced: force,
                  } as Prisma.InputJsonValue)
                : undefined,
          },
        });
      }
    });

    const view = await this.getOrderById(orderId);
    if (inventoryWarnings.length > 0) {
      view.inventoryWarnings = inventoryWarnings;
    }
    return view;
  }

  /** 管理员手动完成：仅 SHIPPED；正常情况仍由 10 天自动完成 */
  async completeOrder(
    orderId: string,
    adminId: string | null,
  ): Promise<SupplementOrderView> {
    const order = await this.requireOrder(orderId);
    this.assertStatus(order.status, ['SHIPPED'], '完成');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.supplementOrder.update({
        where: { id: orderId },
        data: { status: 'COMPLETED', completedAt: now },
      });
      if (tx.supplementOrderEvent) {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: 'COMPLETED',
            fromValue: 'SHIPPED',
            toValue: 'COMPLETED',
            actorType: 'ADMIN',
            actorId: adminId,
            reason: '管理员手动完成',
          },
        });
      }
    });
    await this.notificationService?.notify(orderId, 'COMPLETED');
    return this.getOrderById(orderId);
  }

  /**
   * 补剂发货（2026-11-02：不再强制先走分装工单）。
   *
   *   · 已付款（PAID）就可以直接发；旧单已分装（PACKED）也照常能发。
   *   · NORMAL        —— 正常寄快递：单号必填，实际运费必填
   *   · NOT_REQUIRED  —— 无需发货（自用单）：直接结案，不产生物流信息
   *
   * 首次发货时补分装日期/标签效期，并在同一个事务里扣库存。
   * 库存扣减从「分装」挪到「发货」；旧单在分装时已经扣过的，
   * ledger 的 (sourceType, sourceId, ingredientId) 唯一约束保证不会重复。
   */
  async shipOrder(
    orderId: string,
    dto: {
      shippingType?: 'NORMAL' | 'NOT_REQUIRED';
      trackingNumber?: string;
      carrierCode?: string;
      actualShippingFee?: number | null;
      /** 补剂外箱个数（默认 1；合寄可传 0，大单可传 2；无需发货忽略） */
      shippingBoxCount?: number | null;
      /** 小程序发货要求先验存根（2026-11-10 硬锁） */
      enforceWaybillCheck?: boolean;
    },
    actor: { type: 'STAFF' | 'ADMIN' | 'SYSTEM'; id?: string | null } = {
      type: 'STAFF',
    },
    postShipHooks?: {
      triggerPriceDiffRefundFn?: (
        orderId: string,
        actorId?: string | null,
      ) => Promise<void>;
    },
  ): Promise<SupplementOrderView> {
    const order = await this.requireOrder(orderId);
    this.assertStatus(order.status, ['PAID', 'PACKED'], '发货');

    if (await this.hasPendingSupplementRefund(orderId, order)) {
      throw new BadRequestException(
        '该订单有未完结或处理中的退款，不能发货；请先等待退款结果确认或驳回',
      );
    }

    const shippingType = dto.shippingType ?? 'NORMAL';
    let trackingNumber: string | null = null;
    let carrierCode: string | null = null;
    let actualShippingFee: string | null = null;

    if (shippingType === 'NORMAL') {
      trackingNumber = (dto.trackingNumber || '').trim();
      if (!trackingNumber) {
        throw new BadRequestException('请填写快递单号');
      }
      carrierCode = dto.carrierCode?.trim() || null;
      actualShippingFee =
        typeof dto.actualShippingFee === 'number' &&
        Number.isFinite(dto.actualShippingFee)
          ? Number(dto.actualShippingFee.toFixed(2)).toFixed(2)
          : null;
    }

    // 发货硬锁：验过存根才允许发（自用单不寄快递，不校验）
    if (shippingType === 'NORMAL') {
      await enforceWaybillLock(this.waybillReceiptGuard, {
        enabled: dto.enforceWaybillCheck === true,
        orderIds: [orderId],
        trackingNumber: trackingNumber ?? '',
      });
    }

    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.supplementOrder.findUnique({
        where: { id: orderId },
        include: { items: true },
      });
      if (!fresh) {
        throw new NotFoundException(`补剂订单不存在: ${orderId}`);
      }
      this.assertStatus(fresh.status, ['PAID', 'PACKED'], '发货');

      // 不再要求员工填原瓶到期日：第一次发货时自动补分装日期/标签效期。
      await this.ensurePackingSnapshot(tx, fresh, now);

      // 库存扣减：以前在 packOrder 做，现在分装工单取消，挪到发货。
      // allowMissing=true 保持原来的「缺料只提示不阻断」口径。
      await this.inventoryService?.consumeForOrder(tx, orderId, {
        allowMissing: true,
      });

      if (shippingType === 'NOT_REQUIRED') {
        await tx.supplementOrder.update({
          where: { id: orderId },
          data: {
            status: 'COMPLETED',
            completedAt: now,
            noShippingRequired: true,
            trackingNumber: null,
            carrierCode: null,
            shippedAt: null,
            actualShippingFee: null,
          },
        });
      } else {
        await tx.supplementOrder.update({
          where: { id: orderId },
          data: {
            status: 'SHIPPED',
            trackingNumber,
            carrierCode,
            actualShippingFee,
            shippedAt: now,
          },
        });
      }

      try {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: shippingType === 'NOT_REQUIRED' ? 'COMPLETED' : 'SHIPPED',
            fromValue: fresh.status,
            toValue:
              shippingType === 'NOT_REQUIRED' ? 'COMPLETED' : 'SHIPPED',
            actorType: actor.type,
            actorId: actor.id ?? null,
            metadata: {
              shippingType,
              ...(trackingNumber ? { trackingNumber } : {}),
              ...(carrierCode ? { carrierCode } : {}),
            },
          },
        });
      } catch {
        // 审计失败不影响发货；日志/告警在后续统一接
      }
    });

    // 补剂包材扣减（统一在确认发货执行；出错不回滚发货，把告警带回响应便于立刻排查）
    let packagingWarning: string | null = null;
    if (this.supplementPackagingService) {
      try {
        await this.supplementPackagingService.consumePackagingForOrder(
          this.prisma,
          orderId,
          {
            shippingType,
            boxCount: dto.shippingBoxCount,
          },
        );
        // 同步按实际发货方式与箱数刷新内部包材成本（如自用/无需发货不计外箱，多箱按实发箱数计）
        const shippedOrder = await this.prisma.supplementOrder.findUnique({
          where: { id: orderId },
          select: {
            bagCount: true,
            portionMultiplier: true,
            pricingSnapshot: true,
            items: {
              select: {
                name: true,
                unit: true,
                physicalForm: true,
                packedAmount: true,
                bags: true,
              },
            },
          },
        });
        if (shippedOrder && shippedOrder.items.length > 0) {
          const actualEstimate =
            await this.supplementPackagingService.estimatePackagingCost({
              items: shippedOrder.items.map((item) => ({
                name: item.name,
                unit: item.unit,
                physicalForm: item.physicalForm,
                packedAmount: Number(item.packedAmount),
                bags: item.bags,
              })),
              portionMultiplier: shippedOrder.portionMultiplier ?? 1,
              bagCount: shippedOrder.bagCount,
              shippingType,
              boxCount: dto.shippingBoxCount,
            });
          const prevSnap =
            shippedOrder.pricingSnapshot &&
            typeof shippedOrder.pricingSnapshot === 'object' &&
            !Array.isArray(shippedOrder.pricingSnapshot)
              ? (shippedOrder.pricingSnapshot as Record<string, unknown>)
              : {};
          await this.prisma.supplementOrder.update({
            where: { id: orderId },
            data: {
              packagingCost: actualEstimate.totalCost,
              pricingSnapshot: {
                ...prevSnap,
                packagingCostBreakdown: actualEstimate,
              } as unknown as Prisma.InputJsonValue,
            },
          });
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error(
          `[SupplementOrderService] 补剂订单 ${orderId} 发货扣包材失败:`,
          error,
        );
        packagingWarning = `已发货，但包材自动扣减失败：${msg}`;
      }
    }

    // 发货后立刻自动退差价（2026-12-19：微信支付立刻发起原路部分退款，线下收款标记待线下退还）
    await this.triggerPriceDiffRefundAfterShip(orderId, actor.id ?? null, postShipHooks);

    if (shippingType === 'NORMAL') {
      await this.notificationService?.notify(orderId, 'SHIPPED');

      // 补发单发货后，售后 case 自动 RESOLVED
      try {
        const caseRow = await (this.prisma as any).aftersaleCase?.findFirst?.({
          where: { reshipOrderId: orderId, status: 'PROCESSING' },
        });
        if (caseRow?.id) {
          await (this.prisma as any).aftersaleCase.update({
            where: { id: caseRow.id },
            data: { status: 'RESOLVED', resolvedAt: new Date() },
          });
        }
      } catch {
        // 售后回写失败不影响发货；后台可手工处理
      }
    }

    const view = await this.getOrderById(orderId);
    if (packagingWarning) {
      (view as any).packagingWarning = packagingWarning;
    }
    return view;
  }

  /** 发货后立即自动处理调品退差：微信单自动发起原路部分退，线下单标为 OFFLINE_PENDING */
  private async triggerPriceDiffRefundAfterShip(
    orderId: string,
    actorId: string | null,
    postShipHooks?: {
      triggerPriceDiffRefundFn?: (
        orderId: string,
        actorId?: string | null,
      ) => Promise<void>;
    },
  ): Promise<void> {
    try {
      const current = await this.prisma.supplementOrder.findUnique({
        where: { id: orderId },
        select: {
          paymentMethod: true,
          priceDiffRefundAmount: true,
          priceDiffRefundStatus: true,
        },
      });
      const diff = Number(current?.priceDiffRefundAmount ?? 0);
      if (!(diff > 0) || current?.priceDiffRefundStatus !== 'PENDING_SHIP') {
        return;
      }

      if (current.paymentMethod === 'WECHAT_PAY') {
        if (postShipHooks?.triggerPriceDiffRefundFn) {
          await postShipHooks.triggerPriceDiffRefundFn(orderId, actorId);
        }
      } else {
        await this.prisma.supplementOrder.update({
          where: { id: orderId },
          data: { priceDiffRefundStatus: 'OFFLINE_PENDING' },
        });
      }
    } catch {
      // 退差触发失败不阻断已完成的发货；详情页展示失败状态并支持一键重试
    }
  }

  private async hasOpenSupplementRefund(orderId: string): Promise<boolean> {
    const delegate = (this.prisma as any).aftersaleCase;
    if (!delegate?.count) return false;
    const count = await delegate.count({
      where: {
        orderType: 'SUPPLEMENT',
        orderId,
        requestType: 'REFUND',
        status: { in: ['PENDING', 'PROCESSING'] },
        OR: [
          { refundStatus: null },
          { refundStatus: { notIn: ['FAILED', 'ABNORMAL', 'CLOSED'] } },
        ],
      },
    });
    return count > 0;
  }

  private async hasPendingSupplementRefund(
    orderId: string,
    orderRow?: { refundStatus?: string | null },
  ): Promise<boolean> {
    if (
      ['PENDING', 'PROCESSING'].includes(
        String(orderRow?.refundStatus || '').toUpperCase(),
      )
    ) {
      return true;
    }
    return this.hasOpenSupplementRefund(orderId);
  }

  /**
   * 管理员取消补剂订单预检（2026-12-15 统一订单状态机）
   */
  async getAdminCancelPreview(orderId: string): Promise<{
    cancellable: boolean;
    lockReason: string | null;
    scenario:
      | 'NO_REFUND'
      | 'WECHAT_REFUND'
      | 'ALREADY_REFUNDED'
      | 'OFFLINE_REFUND'
      | 'BLOCKED';
    paidAmount: number;
    refundedAmount: number;
    remainingRefundAmount: number;
    hasPendingRefund: boolean;
    blockReason: string | null;
    defaultRefundMethod: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER' | null;
    defaultPayerAccount: string | null;
  }> {
    const order = await this.requireOrder(orderId);
    const [hasPending, offlineRefunds, settledCases] = await Promise.all([
      this.hasPendingSupplementRefund(orderId, order),
      (this.prisma as any).supplementOfflineRefund?.findMany?.({
        where: { orderId, voidedAt: null },
        select: { amount: true },
      }) ?? [],
      (this.prisma as any).aftersaleCase?.findMany?.({
        where: {
          orderType: 'SUPPLEMENT',
          orderId,
          requestType: 'REFUND',
          refundStatus: 'SUCCESS',
        },
        select: { refundAmount: true },
      }) ?? [],
    ]);

    const isPaid = order.status !== 'PENDING_PAYMENT';
    const paidAmount = isPaid
      ? Number(Number(order.amountTotal ?? 0).toFixed(2))
      : 0;
    const onlineFromOrder =
      order.refundStatus === 'SUCCESS' ? Number(order.refundAmount ?? 0) : 0;
    const onlineFromCases = (settledCases as Array<{ refundAmount?: any }>).reduce(
      (sum, row) => sum + Math.abs(Number(row?.refundAmount ?? 0)),
      0,
    );
    const settledOnline = Math.max(onlineFromOrder, onlineFromCases);
    const settledOffline = (offlineRefunds as Array<{ amount?: any }>).reduce(
      (sum, row) => sum + Math.abs(Number(row?.amount ?? 0)),
      0,
    );
    const refundedAmount = Number((settledOnline + settledOffline).toFixed(2));
    const remainingRefundAmount = Number(
      Math.max(0, paidAmount - refundedAmount).toFixed(2),
    );

    const buildBlocked = (lockReason: string | null, blockReason: string) => ({
      cancellable: false,
      lockReason,
      scenario: 'BLOCKED' as const,
      paidAmount,
      refundedAmount,
      remainingRefundAmount,
      hasPendingRefund: hasPending,
      blockReason,
      defaultRefundMethod: null,
      defaultPayerAccount: null,
    });

    if (order.status === 'CANCELLED') {
      return buildBlocked('订单已取消', '订单已取消，无需重复操作');
    }
    if (order.status === 'PACKING' || order.status === 'PACKED') {
      const msg = '订单已进入分装或已分装待发货，不可直接取消；如需退款请走售后';
      return buildBlocked(msg, msg);
    }
    if (order.status === 'SHIPPED' || order.status === 'COMPLETED') {
      const msg = '订单已发货或已完成，不可直接取消；如需退款请走售后';
      return buildBlocked(msg, msg);
    }
    if (order.status === 'AFTERSALE') {
      const msg = '订单当前处于售后处理中，请走售后审批收口';
      return buildBlocked(msg, msg);
    }
    if (hasPending) {
      return buildBlocked(
        null,
        '该订单已有微信退款正在处理中，退款到账后系统将自动取消订单',
      );
    }

    if (
      order.status === 'PENDING_PAYMENT' ||
      order.paymentMethod === 'RESHIP' ||
      paidAmount <= 0
    ) {
      return {
        cancellable: true,
        lockReason: null,
        scenario: 'NO_REFUND',
        paidAmount,
        refundedAmount,
        remainingRefundAmount: 0,
        hasPendingRefund: false,
        blockReason: null,
        defaultRefundMethod: null,
        defaultPayerAccount: null,
      };
    }

    if (remainingRefundAmount <= 0.005) {
      return {
        cancellable: true,
        lockReason: null,
        scenario: 'ALREADY_REFUNDED',
        paidAmount,
        refundedAmount,
        remainingRefundAmount: 0,
        hasPendingRefund: false,
        blockReason: null,
        defaultRefundMethod: null,
        defaultPayerAccount: null,
      };
    }

    if (order.paymentMethod === 'WECHAT_PAY') {
      return {
        cancellable: true,
        lockReason: null,
        scenario: 'WECHAT_REFUND',
        paidAmount,
        refundedAmount,
        remainingRefundAmount,
        hasPendingRefund: false,
        blockReason: null,
        defaultRefundMethod: null,
        defaultPayerAccount: null,
      };
    }

    // 包含历史 MANUAL 及新 OFFLINE_WECHAT / OFFLINE_ALIPAY / OTHER
    const defaultRefundMethod =
      order.paymentMethod === 'OFFLINE_ALIPAY' ? 'ALIPAY' : 'WECHAT';
    return {
      cancellable: true,
      lockReason: null,
      scenario: 'OFFLINE_REFUND',
      paidAmount,
      refundedAmount,
      remainingRefundAmount,
      hasPendingRefund: false,
      blockReason: null,
      defaultRefundMethod,
      defaultPayerAccount: resolveFinanceAccount(
        (order as any).payerAccount ?? null,
      ),
    };
  }

  /**
   * 管理员统一取消补剂订单（2026-12-15）：
   * 支持 PENDING_PAYMENT、PAID 0元补发单、PAID 微信支付、PAID 线下收款（含历史 MANUAL 与新 OFFLINE_*）。
   */
  async adminCancelOrder(
    orderId: string,
    dto: {
      reason?: string;
      offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER';
      offlineRefundPayerAccount?: string;
    },
    actorId: string,
    options?: {
      cancelPaidWechatFn?: (
        orderId: string,
        reason: string,
        actorId: string,
      ) => Promise<{ refundStatus?: string | null; status?: string | null }>;
    },
  ): Promise<{
    orderId: string;
    outcome: 'CANCELLED' | 'REFUND_PROCESSING';
    status: string;
    refundedAmount: number;
    message: string;
  }> {
    const cleanReason = String(dto?.reason ?? '').trim();
    if (!cleanReason) {
      throw new BadRequestException('请填写取消原因');
    }
    if (cleanReason.length > 200) {
      throw new BadRequestException('取消原因不能超过 200 字');
    }
    const cleanActorId = String(actorId ?? '').trim();
    if (!cleanActorId) {
      throw new BadRequestException('缺少管理员操作人信息');
    }

    const preview = await this.getAdminCancelPreview(orderId);
    if (!preview.cancellable) {
      throw new BadRequestException(
        preview.blockReason || preview.lockReason || '当前补剂订单不可取消',
      );
    }

    if (
      preview.scenario === 'NO_REFUND' ||
      preview.scenario === 'ALREADY_REFUNDED'
    ) {
      await this.cancelOrder(
        orderId,
        { reason: cleanReason },
        undefined,
        {
          type: preview.scenario === 'ALREADY_REFUNDED' ? 'SYSTEM' : 'ADMIN',
          id: cleanActorId,
        },
      );
      return {
        orderId,
        outcome: 'CANCELLED',
        status: 'CANCELLED',
        refundedAmount: 0,
        message:
          preview.scenario === 'ALREADY_REFUNDED'
            ? '该单款项已全额退回，已完成订单取消'
            : '补剂订单已取消',
      };
    }

    if (preview.scenario === 'WECHAT_REFUND') {
      if (!options?.cancelPaidWechatFn) {
        throw new BadRequestException('补剂售后退款服务未启用');
      }
      const aftersaleCase = await options.cancelPaidWechatFn(
        orderId,
        cleanReason,
        cleanActorId,
      );
      const isSuccess =
        String(aftersaleCase?.refundStatus || '').toUpperCase() === 'SUCCESS' ||
        String(aftersaleCase?.status || '').toUpperCase() === 'RESOLVED';
      if (isSuccess) {
        return {
          orderId,
          outcome: 'CANCELLED',
          status: 'CANCELLED',
          refundedAmount: preview.remainingRefundAmount,
          message: '微信原路退款成功，补剂订单已取消',
        };
      }
      return {
        orderId,
        outcome: 'REFUND_PROCESSING',
        status: 'PAID',
        refundedAmount: 0,
        message: '已提交微信退款，到账后订单将自动取消',
      };
    }

    // OFFLINE_REFUND（含历史 MANUAL 与新 OFFLINE_*）：
    // 单事务写入 SupplementOfflineRefund（3A 强制退剩余全额）+ 取消订单 + 释放锁定库存，不动 SupplementOrder.refundAmount。
    const method = dto.offlineRefundMethod;
    if (
      !method ||
      !['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'].includes(method)
    ) {
      throw new BadRequestException(
        '线下收款补剂单取消必须选择退款方式（微信转账 / 支付宝 / 银行卡 / 现金 / 其他）',
      );
    }
    const rawAccount = String(dto.offlineRefundPayerAccount ?? '').trim();
    const payerAccount = rawAccount
      ? normalizeFinanceAccount(rawAccount)
      : (preview.defaultPayerAccount ?? 'PERSONAL_WECHAT');

    const refundedAt = TimezoneUtil.parseDateOnly(
      TimezoneUtil.shanghaiDateKey(new Date()),
    );

    const refundedAmount = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.supplementOrder.updateMany({
        where: { id: orderId, status: 'PAID' },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancellationReason: cleanReason,
        },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('订单状态已变更，当前不可取消');
      }

      const fresh = await tx.supplementOrder.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          status: true,
          amountTotal: true,
          paymentMethod: true,
        },
      });
      if (!fresh) {
        throw new BadRequestException('订单状态已变更，当前不可取消');
      }
      const agg = await (tx as any).supplementOfflineRefund.aggregate({
        where: { orderId, voidedAt: null },
        _sum: { amount: true },
      });
      const alreadyOffline = Math.abs(Number(agg?._sum?.amount ?? 0));
      const paid = Number(Number(fresh.amountTotal ?? 0).toFixed(2));
      const remaining = Number(Math.max(0, paid - alreadyOffline).toFixed(2));
      if (remaining <= 0.005) {
        throw new BadRequestException('该订单款项已退完，请刷新后重试');
      }

      await (tx as any).supplementOfflineRefund.create({
        data: {
          orderId,
          amount: remaining,
          refundedAt,
          method,
          payerAccount,
          note: `管理员取消订单并全额线下退款：${cleanReason}`.slice(0, 200),
          createdById: cleanActorId,
        },
      });

      await this.inventoryService?.releaseForOrder(tx, orderId);

      if (tx.supplementOrderEvent) {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: 'CANCELLED',
            fromValue: 'PAID',
            toValue: 'CANCELLED',
            actorType: 'ADMIN',
            actorId: cleanActorId,
            reason: cleanReason,
            metadata: {
              offlineRefundAmount: remaining,
              offlineRefundMethod: method,
              offlineRefundPayerAccount: payerAccount,
            },
          },
        });
      }

      return remaining;
    });

    return {
      orderId,
      outcome: 'CANCELLED',
      status: 'CANCELLED',
      refundedAmount,
      message: '已登记全额线下退款并取消订单',
    };
  }

  /** 取消订单（已发货的不能直接取消，要走售后） */
  /**
   * 找出「超过支付时限、仍是待付款」的补剂订单。
   *
   * 给定时任务自动关单用。放在 service 里而不是让定时任务直接查库：
   * 数据访问收敛在一处，超时口径（用哪个字段、算多长时间）也只有这里定义。
   */
  async findExpiredUnpaidOrders(
    timeoutMinutes: number,
    limit = 200,
  ): Promise<Array<{ id: string; orderNo: string; createdAt: Date }>> {
    if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) return [];
    return this.prisma.supplementOrder.findMany({
      where: {
        status: 'PENDING_PAYMENT',
        createdAt: { lt: new Date(Date.now() - timeoutMinutes * 60 * 1000) },
      },
      select: { id: true, orderNo: true, createdAt: true },
      take: limit,
      orderBy: { createdAt: 'asc' },
    });
  }

  async cancelOrder(
    orderId: string,
    dto: { reason?: string } = {},
    customerId?: string,
    actor: { type: 'CUSTOMER' | 'ADMIN' | 'SYSTEM'; id?: string | null } = {
      type: 'ADMIN',
    },
  ): Promise<SupplementOrderView> {
    const order = await this.requireOrder(orderId);
    if (customerId && order.userId !== customerId) {
      throw new NotFoundException('补剂订单不存在');
    }
    // PAID 必须走售后全额退款；只有退款成功后的 SYSTEM 内部收尾或 0 元单可以直接取消
    this.assertStatus(
      order.status,
      actor.type === 'SYSTEM' ||
      Number(order.amountTotal ?? 0) <= 0 ||
      (order.reshipFromOrderNo && Number(order.amountTotal) === 0)
        ? ['PENDING_PAYMENT', 'PAID']
        : ['PENDING_PAYMENT'],
      '取消',
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.supplementOrder.update({
        where: { id: orderId },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancellationReason: dto.reason?.trim() || '后台取消',
        },
      });
      await this.inventoryService?.releaseForOrder(tx, orderId);
      // 取消补发单：把售后 case 放回 PROCESSING 并解除补发单绑定，允许重新补发
      if (order.reshipFromOrderNo) {
        const original = await tx.supplementOrder.findUnique({
          where: { orderNo: order.reshipFromOrderNo },
          select: { id: true },
        });
        if (original) {
          await tx.aftersaleCase.updateMany({
            where: {
              orderType: 'SUPPLEMENT',
              orderId: original.id,
              reshipOrderId: orderId,
            },
            data: {
              status: 'PROCESSING',
              reshipOrderId: null,
              reshipOrderNo: null,
            },
          });
        }
      }
      if (tx.supplementOrderEvent) {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: 'CANCELLED',
            fromValue: order.status,
            toValue: 'CANCELLED',
            actorType: actor.type,
            actorId: actor.id ?? null,
            reason: dto.reason?.trim() || null,
          },
        });
      }
    });

    return this.getOrderById(orderId);
  }

  /** 未发货自助改地址；已打面单提示重打 */
  async updateAddress(
    userId: string,
    orderId: string,
    dto: { addressId: string; setAsDefault?: boolean },
  ): Promise<{ order: SupplementOrderView; needsReprint: boolean }> {
    const order = await this.requireOrder(orderId);
    if (order.userId !== userId) throw new NotFoundException('补剂订单不存在');
    if (!['PENDING_PAYMENT', 'PAID', 'PACKED'].includes(order.status)) {
      throw new BadRequestException('已发货订单不能修改地址，请联系客服/快递');
    }

    const address = await this.prisma.address.findUnique({
      where: { id: dto.addressId },
    });
    if (!address || address.userId !== userId) {
      throw new BadRequestException('收货地址不存在');
    }
    const region = (address.region || {}) as Record<string, unknown>;
    const snapshot = {
      addressId: address.id,
      recipientName: address.recipientName,
      phone: address.phone,
      region: {
        province: String(region.province ?? ''),
        city: String(region.city ?? ''),
        district: region.district ? String(region.district) : undefined,
      },
      detail: address.detail,
    };

    const needsReprint = order.status === 'PACKED';
    const oldAddress = order.shippingAddressSnapshot ?? null;
    await this.prisma.$transaction(async (tx) => {
      await tx.supplementOrder.update({
        where: { id: orderId },
        data: { shippingAddressSnapshot: snapshot },
      });
      if (dto.setAsDefault) {
        await tx.address.updateMany({
          where: { userId },
          data: { isDefault: false },
        });
        await tx.address.update({
          where: { id: address.id },
          data: { isDefault: true },
        });
      }
      try {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: 'ADDRESS_CHANGED',
            actorType: 'CUSTOMER',
            actorId: userId,
            metadata: {
              needsReprint,
              oldAddress,
              newAddress: snapshot,
            } as Prisma.InputJsonValue,
          },
        });
      } catch {
        // 事件失败不影响改地址
      }
    });

    return {
      order: await this.getOrderById(orderId),
      needsReprint,
    };
  }

  /** 补剂订单关联的制作单快照；旧单无快照时返回 null + 标记 */
  async getOrderSnapshot(orderId: string, userId?: string) {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      select: { id: true, orderNo: true, userId: true, diySheetId: true },
    });
    if (!order) throw new NotFoundException('补剂订单不存在');
    if (userId && order.userId !== userId) {
      throw new NotFoundException('补剂订单不存在');
    }
    if (!order.diySheetId) {
      return { orderNo: order.orderNo, snapshot: null, snapshotAt: null, legacy: true };
    }
    const sheet = await this.prisma.dIYSheet.findUnique({
      where: { id: order.diySheetId },
      select: {
        id: true,
        recipeVersion: true,
        snapshot: true,
        snapshotAt: true,
      },
    });
    if (!sheet?.snapshot) {
      return { orderNo: order.orderNo, snapshot: null, snapshotAt: null, legacy: true };
    }
    return {
      orderNo: order.orderNo,
      sheetId: sheet.id,
      recipeVersion: sheet.recipeVersion,
      snapshot: sheet.snapshot,
      snapshotAt: sheet.snapshotAt?.toISOString() ?? null,
      legacy: false,
    };
  }

  /** 管理员代改地址：保留原/新快照，写 ADMIN 审计 */
  async adminUpdateAddress(
    orderId: string,
    dto: {
      recipientName: string;
      phone: string;
      province: string;
      city: string;
      district?: string;
      detail: string;
      reason?: string;
    },
    adminId: string | null,
    /** 谁改的：后台网页是管理员，员工端打包间是员工（2026-11-10 审计口径） */
    actorType: 'ADMIN' | 'STAFF' = 'ADMIN',
  ): Promise<{ order: SupplementOrderView; needsReprint: boolean }> {
    const order = await this.requireOrder(orderId);
    if (!['PENDING_PAYMENT', 'PAID', 'PACKED'].includes(order.status)) {
      throw new BadRequestException('已发货订单不能修改地址');
    }
    const oldAddress = order.shippingAddressSnapshot ?? null;
    const snapshot = {
      addressId: null,
      recipientName: dto.recipientName.trim(),
      phone: dto.phone.trim(),
      region: {
        province: dto.province.trim(),
        city: dto.city.trim(),
        district: dto.district?.trim() || undefined,
      },
      detail: dto.detail.trim(),
    };
    if (
      !snapshot.recipientName ||
      !snapshot.phone ||
      !snapshot.region.province ||
      !snapshot.region.city ||
      !snapshot.detail
    ) {
      throw new BadRequestException('收件人、手机号、省市和详细地址不能为空');
    }
    const needsReprint = order.status === 'PACKED';
    await this.prisma.$transaction(async (tx) => {
      await tx.supplementOrder.update({
        where: { id: orderId },
        data: { shippingAddressSnapshot: snapshot },
      });
      if (tx.supplementOrderEvent) {
        await tx.supplementOrderEvent.create({
          data: {
            orderId,
            type: 'ADDRESS_CHANGED',
            actorType,
            actorId: adminId,
            reason: dto.reason?.trim() || null,
            metadata: {
              needsReprint,
              oldAddress,
              newAddress: snapshot,
            } as Prisma.InputJsonValue,
          },
        });
      }
    });
    return { order: await this.getOrderById(orderId), needsReprint };
  }

  /** 再次购买：按原单/快照清单重新报价，不直接建单 */
  async repurchase(userId: string, orderId: string) {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order || order.userId !== userId) {
      throw new NotFoundException('补剂订单不存在');
    }
    if (order.items.length === 0) {
      throw new BadRequestException('原订单没有可复购的补剂');
    }

    const lines: SupplementQuoteLineInput[] = order.items.map((item) => ({
      ingredientId: item.ingredientId,
      name: item.name,
      unit: item.unit,
      amount: item.requestedAmount,
      unitCost: Number(item.unitCost),
      physicalForm: (item.physicalForm ?? 'POWDER') as IngredientPhysicalFormCode,
    }));
    const { quote, unavailable, config } = await this.buildQuote({
      lines,
      cycleDays: order.cycleDays ?? undefined,
      portionMultiplier: order.portionMultiplier ?? 1,
    });

    return {
      quote,
      unavailable,
      enabled: config.enabled,
      sourceOrderNo: order.orderNo,
      sourceOrderId: order.id,
      remark: order.remark,
    };
  }

  /**
   * 登记售后：缺货 / 发错 / 破损 / 量不对 → 无理由退款或免费补发。
   * 退款与补发的资金/物流动作在后续版本接入（微信退款、生成补发单）。
   */
  async markAftersale(
    orderId: string,
    dto: { type: 'REFUND' | 'RESHIP'; reason: string },
  ): Promise<SupplementOrderView> {
    const order = await this.requireOrder(orderId);
    this.assertStatus(
      order.status,
      ['PAID', 'PACKING', 'PACKED', 'SHIPPED', 'COMPLETED'],
      '登记售后',
    );

    const reason = (dto.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('请填写售后原因');
    }

    await this.prisma.supplementOrder.update({
      where: { id: orderId },
      data: {
        status: 'AFTERSALE',
        aftersaleType: dto.type,
        aftersaleReason: reason,
        aftersaleAt: new Date(),
      },
    });

    return this.getOrderById(orderId);
  }

  /**
   * 分装标签数据。
   * 一个补剂一袋，一袋一张标签；效期在分装环节已算好，未分装不允许打印。
   */
  /** 标签打印/补打留痕；未发货订单同步把本次打印日期写入分装日期与效期（2026-12-24 修复） */
  async recordLabelsPrinted(
    orderId: string,
    labelIds: string[],
    actor: { type: 'STAFF' | 'ADMIN'; id?: string | null } = { type: 'STAFF' },
  ): Promise<{ printCount: number; reprint: boolean }> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('补剂订单不存在');

    const previous = (this.prisma as any).supplementOrderEvent?.count
      ? await this.prisma.supplementOrderEvent.count({
          where: { orderId, type: 'LABEL_PRINTED' },
        })
      : 0;
    const allCleanIds = Array.from(new Set(labelIds.filter(Boolean)));
    const cleanIds = allCleanIds.slice(0, 100);
    const now = new Date();

    // 未发货订单（白名单：PAID / PACKING / PACKED）打印标签时，以实际打标签日期更新分装日期与效期；
    // 单独补打外袋封面贴（cover#N）不误刷已打小袋的分装日期，且大单提取 itemId 不受 100 条截断影响。
    if (
      UNSHIPPED_LABEL_STATUSES.includes(order.status) &&
      Array.isArray(order.items) &&
      order.items.length > 0
    ) {
      const updateAll = allCleanIds.length === 0;
      const printedItemIds = new Set(
        allCleanIds
          .filter((id) => !id.startsWith('cover#'))
          .map((id) => id.split('#')[0])
          .filter(Boolean),
      );
      const targetItems = updateAll
        ? order.items
        : order.items.filter((item) => printedItemIds.has(item.id));

      for (const item of targetItems) {
        const packedExpiryDate = resolvePackedExpiryDate(
          now,
          item.shelfLifeMonths,
          item.sourceExpiryDate,
        );
        await this.prisma.supplementOrderItem.update({
          where: { id: item.id },
          data: {
            packedAt: now,
            packedExpiryDate,
          },
        });
      }
    }

    if ((this.prisma as any).supplementOrderEvent?.create) {
      await this.prisma.supplementOrderEvent.create({
        data: {
          orderId,
          type: 'LABEL_PRINTED',
          actorType: actor.type,
          actorId: actor.id ?? null,
          reason: previous > 0 ? '标签补打' : '标签打印',
          metadata: {
            labelIds: cleanIds,
            labelCount: cleanIds.length,
            printCount: previous + 1,
            reprint: previous > 0,
          },
        },
      });
    }
    return { printCount: previous + 1, reprint: previous > 0 };
  }

  /**
   * 2026-11-02：员工端取消「分装工单」——流程里不再填原瓶到期日和批号。
   *
   * 首次生成标签 / 首次发货时自动补一次分装快照：
   *   packedAt        = 现在（第一次打标签或发货的时间）
   *   packedExpiryDate = 该补剂固定保质期（旧单仍取「原瓶到期日」与规则值的较小者）
   *
   * 只在缺失时写，补打标签不会重新起算日期。库存扣减不在这里做，
   * 由发货时统一扣，避免「只打了标签、没发货」也把库存吃掉。
   */
  private async ensurePackingSnapshot(
    tx: Prisma.TransactionClient,
    order: {
      items: Array<{
        id: string;
        shelfLifeMonths: number;
        sourceExpiryDate: Date | null;
        packedAt: Date | null;
        packedExpiryDate: Date | null;
      }>;
    },
    now: Date,
  ): Promise<void> {
    for (const item of order.items) {
      if (item.packedAt && item.packedExpiryDate) continue;

      const packedAt = item.packedAt ?? now;
      const byRule = addMonths(packedAt, item.shelfLifeMonths);
      const packedExpiryDate =
        item.packedExpiryDate ??
        (item.sourceExpiryDate &&
        item.sourceExpiryDate.getTime() < byRule.getTime()
          ? item.sourceExpiryDate
          : byRule);

      await tx.supplementOrderItem.update({
        where: { id: item.id },
        data: { packedAt, packedExpiryDate },
      });
      item.packedAt = packedAt;
      item.packedExpiryDate = packedExpiryDate;
    }
  }

  async getOrderLabels(orderId: string): Promise<SupplementOrderLabels> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }

    if (order.status === 'PENDING_PAYMENT') {
      throw new BadRequestException('请先确认收款，再打印标签');
    }
    if (order.status === 'CANCELLED') {
      throw new BadRequestException('订单已取消，不能打印标签');
    }

    // 2026-12-24 老板确认：未发货订单（PAID / PACKING / PACKED）打标签时，分装日期与效期始终跟着当天打标签日期走；
    // 已发货 / 已完成 / 售后中订单展示当时冻结的历史分装日期。
    const isUnshipped = UNSHIPPED_LABEL_STATUSES.includes(order.status);
    const labelNow = new Date();
    if (
      !isUnshipped &&
      order.items.some((item) => !item.packedAt || !item.packedExpiryDate)
    ) {
      await this.prisma.$transaction(async (tx) => {
        await this.ensurePackingSnapshot(tx, order, labelNow);
      });
    }

    const config = await this.configService.getConfig();
    const recipeMeta = await this.buildLabelRecipeMeta(order);
    const receiverName = this.readReceiverName(order.shippingAddressSnapshot);

    let packerName = config.labelBrandName;
    try {
      const event = await (this.prisma as any).supplementOrderEvent?.findFirst?.({
        where: {
          orderId,
          type: { in: ['PACKED', 'FORCE_PACKED'] },
          actorId: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: { actorId: true },
      });
      if (event?.actorId) {
        const actor = await this.prisma.user.findUnique({
          where: { id: event.actorId },
          select: { nickname: true },
        });
        if (actor?.nickname) packerName = actor.nickname;
      }
    } catch {
      // 旧单/测试环境没有事件表时回退品牌名
    }

    const setTotal = order.items.reduce(
      (max, item) => Math.max(max, Math.max(1, item.bags ?? 1)),
      1,
    );

    const itemLabels: SupplementLabel[] = order.items.flatMap((item) => {
      const bagTotal = Math.max(1, item.bags ?? 1);
      const effectivePackedAt = isUnshipped
        ? labelNow
        : (item.packedAt ?? labelNow);
      const effectiveExpiry = isUnshipped
        ? resolvePackedExpiryDate(
            labelNow,
            item.shelfLifeMonths,
            item.sourceExpiryDate,
          )
        : (item.packedExpiryDate ??
          resolvePackedExpiryDate(
            effectivePackedAt,
            item.shelfLifeMonths,
            item.sourceExpiryDate,
          ));
      const expiryDate = this.toDateText(effectiveExpiry);
      const requestedNum = Number(item.requestedAmount);
      const packedNum = Number(item.packedAmount);
      const usageDisplay = resolveSupplementUsageDisplay(
        requestedNum,
        packedNum,
        item.unit,
      );
      const isSubstituted = Boolean(
        (item.sourceIngredientId &&
          item.sourceIngredientId !== item.ingredientId) ||
          (item as any).adjustedAt ||
          (item as any).originalItem,
      );
      const usageShortText =
        Number.isFinite(packedNum) && packedNum > 0
          ? usageDisplay.showApproxUsage
            ? `使用 ${usageDisplay.approxAmountText}${item.unit}`
            : '整袋加入'
          : '整袋加入';
      const recipeSpecText = this.formatLabelRecipeSpecText(
        recipeMeta,
        bagTotal > 1,
      );
      const physicalFormMap: Record<string, string> = {
        POWDER: '粉末',
        TABLET: '片剂',
        CAPSULE: '胶囊',
        LIQUID: '液体',
      };
      const normalizedForm = String((item as any).physicalForm || '')
        .trim()
        .toUpperCase();
      const physicalFormLabel =
        physicalFormMap[normalizedForm] ||
        (item.unit === '片'
          ? '片剂'
          : item.unit === '粒'
            ? '胶囊'
            : String(item.unit || '').toLowerCase() === 'ml'
              ? '液体'
              : '粉末');
      const brandText = String(item.brand || '').trim();
      const shared = {
        labelType: 'ITEM' as const,
        itemId: item.id,
        productName: item.name,
        brand: brandText || undefined,
        physicalFormLabel,
        amountText: `${formatAmount(item.packedAmount)}${item.unit}`,
        packedDate: TimezoneUtil.shanghaiDateKey(effectivePackedAt),
        expiryDate,
        batchNo: item.batchNo,
        storageCondition: item.storageCondition || DEFAULT_STORAGE_CONDITION,
        // 2026-12-26 老板确认：预分装标签重点显示原料名称、品牌和形态，规格不必要
        sourceProduct: brandText,
        sourceExpiryDate: this.toDateText(item.sourceExpiryDate),
        recipeSpecText,
        recipeName: recipeMeta.recipeName,
        totalWeightG: recipeMeta.totalWeightG,
        adjusted: Boolean((item as any).adjustedAt),
        isSubstituted,
        actualUsageText:
          Number.isFinite(packedNum) && packedNum > 0
            ? usageShortText
            : undefined,
        actualUsageHint: '',
        usageText: usageShortText,
        packerName,
        disclaimer: config.labelIncludeDesiccantNotice
          ? `${LABEL_DISCLAIMER}；${LABEL_DESICCANT_NOTICE}`
          : LABEL_DISCLAIMER,
      };

      return Array.from({ length: bagTotal }, (_, index) => ({
        ...shared,
        labelId: `${item.id}#${index + 1}`,
        // 指纹只绑定产品/用量/单位/总套数，不绑动态重算的当天效期，防止跨天继续打剩余标签时已打项被误重置
        revisionKey: `${item.id}:${item.ingredientId}:${formatAmount(item.packedAmount)}:${item.unit}:${bagTotal}#${index + 1}`,
        bagIndex: index + 1,
        bagTotal,
        setIndex: index + 1,
        setTotal: bagTotal,
      }));
    });

    // 2026-12-24 老板确认：单套与多套订单统一为每套外层自封袋生成 1 张「外袋套装封面贴」
    const coverLabels: SupplementLabel[] = [];
    if (order.items.length > 0 && setTotal >= 1) {
      const packedDate =
        itemLabels.find((l) => l.packedDate)?.packedDate ||
        TimezoneUtil.shanghaiDateKey(labelNow);
      for (let setIndex = 1; setIndex <= setTotal; setIndex += 1) {
        // 仅列出实际装入本套的补剂（兼容人工调品/局部补发导致各补剂袋数不一致的边界场景）
        const setItems = order.items.filter(
          (item) => Math.max(1, item.bags ?? 1) >= setIndex,
        );
        const coverBaseItems: SupplementCoverChecklistItem[] = setItems.map(
          (item) => ({
            name: item.name,
            amountText: `${formatAmount(item.packedAmount)}${item.unit}`,
          }),
        );
        const coverFingerprint = coverBaseItems
          .map((it) => `${it.name}:${it.amountText}`)
          .join('|');
        coverLabels.push({
          labelId: `cover#${setIndex}`,
          revisionKey: `cover:${setIndex}/${setTotal}:${recipeMeta.totalWeightG ?? ''}:${coverFingerprint}`,
          labelType: 'SET_COVER',
          adjusted: setItems.some((item) => Boolean((item as any).adjustedAt)),
          itemId: `cover-${setIndex}`,
          productName: '外袋套装封面',
          amountText: `内含 ${coverBaseItems.length} 袋`,
          bagIndex: setIndex,
          bagTotal: setTotal,
          setIndex,
          setTotal,
          packedDate,
          expiryDate: '',
          batchNo: null,
          storageCondition: '',
          sourceProduct: '',
          sourceExpiryDate: '',
          recipeSpecText: this.formatLabelRecipeSpecText(recipeMeta, setTotal > 1),
          recipeName: recipeMeta.recipeName,
          totalWeightG: recipeMeta.totalWeightG,
          coverItems: coverBaseItems,
          usageText: '每次做饭拆用本套全部小袋',
          actualUsageText: '',
          actualUsageHint: '',
          packerName,
          disclaimer: '',
        });
      }
    }

    return {
      orderNo: order.orderNo,
      brandName: config.labelBrandName,
      receiverName,
      labels: [...itemLabels, ...coverLabels],
    };
  }

  /**
   * 管理员一键拆套：把未发货的单套（1 套）补剂订单按比例拆分为 N 套独立分装（2~10 套）。
   * 顾客实付金额保持不变（不退不补款），同步更新每套用量、套数、总袋数、包材估算与标签食材重量。
   */
  async splitOrderSets(
    orderId: string,
    input: { targetSets: number; note?: string | null },
    adminId?: string | null,
  ): Promise<SupplementOrderView> {
    const targetSets = Number(input?.targetSets);
    if (!Number.isInteger(targetSets) || targetSets < 2 || targetSets > 10) {
      throw new BadRequestException('拆分套数必须是 2~10 的整数');
    }

    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    if (!['PENDING_PAYMENT', 'PAID', 'PACKING', 'PACKED'].includes(order.status)) {
      throw new BadRequestException('仅未发货订单支持拆分为多套');
    }
    if (
      ['PENDING', 'PROCESSING'].includes(
        String(order.refundStatus || '').toUpperCase(),
      )
    ) {
      throw new BadRequestException('该订单正在退款处理中，暂不可拆分为多套');
    }
    const openRefundCase =
      (await (this.prisma as any).aftersaleCase
        ?.count?.({
          where: {
            orderType: 'SUPPLEMENT',
            orderId,
            requestType: 'REFUND',
            status: { in: ['PENDING', 'PROCESSING'] },
          },
        })
        .catch(() => 0)) ?? 0;
    if (openRefundCase > 0) {
      throw new BadRequestException('该订单存在未完结退款售后，暂不可拆分为多套');
    }
    if (order.items.length === 0) {
      throw new BadRequestException('订单没有补剂明细，无法拆分');
    }
    if (
      (order.portionMultiplier ?? 1) > 1 ||
      order.items.some((item) => (item.bags ?? 1) > 1)
    ) {
      throw new BadRequestException('当前订单已经是多套分装，不能重复拆分');
    }

    const config = await this.configService.getConfig();
    const recipeMeta = await this.buildLabelRecipeMeta(order);
    const baseTotalWeightG = recipeMeta.totalWeightG;
    const perSetWeightG =
      baseTotalWeightG && baseTotalWeightG > 0
        ? Math.round(baseTotalWeightG / targetSets)
        : null;

    const updatedItemPayloads = order.items.map((item) => {
      const oldRequested = Number(item.requestedAmount);
      const newRequested = Number((oldRequested / targetSets).toFixed(6));
      const newPacked = roundUpPackAmount(
        newRequested,
        item.unit,
        config.roundUpUsage,
      );
      const newCost =
        Math.round(
          Number((newPacked * Number(item.unitCost) * targetSets).toFixed(6)) *
            100,
        ) / 100;

      const oldSnap =
        item.dosageSnapshot && typeof item.dosageSnapshot === 'object'
          ? { ...(item.dosageSnapshot as Record<string, any>) }
          : {};
      const snapOldWeight =
        Number(oldSnap.totalWeightG) > 0
          ? Number(oldSnap.totalWeightG)
          : baseTotalWeightG;
      const snapPerSetWeight =
        snapOldWeight && snapOldWeight > 0
          ? Math.round(snapOldWeight / targetSets)
          : perSetWeightG;
      const nextLines = Array.isArray(oldSnap.lines)
        ? oldSnap.lines.map((ln: any) =>
            ln && typeof ln === 'object' && Number.isFinite(Number(ln.calculatedAmount))
              ? {
                  ...ln,
                  calculatedAmount: Number(
                    (Number(ln.calculatedAmount) / targetSets).toFixed(6),
                  ),
                }
              : ln,
          )
        : oldSnap.lines;

      const nextSnapshot: Record<string, any> = {
        ...oldSnap,
        ...(snapPerSetWeight ? { totalWeightG: snapPerSetWeight } : {}),
        ...(snapOldWeight ? { originalTotalWeightG: Math.round(snapOldWeight) } : {}),
        splitFromSets: 1,
        splitToSets: targetSets,
        ...(nextLines !== undefined ? { lines: nextLines } : {}),
      };

      return {
        id: item.id,
        name: item.name,
        unit: item.unit,
        physicalForm: item.physicalForm,
        requestedAmount: newRequested,
        packedAmount: newPacked,
        bags: targetSets,
        cost: newCost,
        dosageSnapshot: nextSnapshot as Prisma.InputJsonValue,
      };
    });

    const newBagCount = updatedItemPayloads.reduce((sum, it) => sum + it.bags, 0);
    const newSupplementCost =
      Math.round(
        updatedItemPayloads.reduce((sum, it) => sum + it.cost, 0) * 100,
      ) / 100;

    let newPackagingEstimate: SupplementPackagingCostEstimate | undefined;
    if (this.supplementPackagingService) {
      try {
        newPackagingEstimate =
          await this.supplementPackagingService.estimatePackagingCost({
            items: updatedItemPayloads.map((it) => ({
              name: it.name,
              unit: it.unit,
              physicalForm: it.physicalForm,
              packedAmount: it.packedAmount,
              bags: it.bags,
            })),
            portionMultiplier: targetSets,
            bagCount: newBagCount,
            shippingType:
              order.carrierCode === 'NONE' ? 'NOT_REQUIRED' : 'NORMAL',
            boxCount: 1,
          });
      } catch {
        // 包材估算失败不阻断拆套
      }
    }

    const nextPricingSnapshot = newPackagingEstimate
      ? ({
          ...(order.pricingSnapshot &&
          typeof order.pricingSnapshot === 'object' &&
          !Array.isArray(order.pricingSnapshot)
            ? (order.pricingSnapshot as Record<string, unknown>)
            : {}),
          packagingCostBreakdown: newPackagingEstimate,
        } as unknown as Prisma.InputJsonValue)
      : undefined;

    const reasonText =
      (input.note || '').trim() ||
      `已按顾客需求由 1 套拆分为 ${targetSets} 套独立分装（不退不补款）`;

    await this.prisma.$transaction(async (tx) => {
      for (const item of updatedItemPayloads) {
        await tx.supplementOrderItem.update({
          where: { id: item.id },
          data: {
            requestedAmount: item.requestedAmount,
            packedAmount: item.packedAmount,
            bags: item.bags,
            cost: item.cost,
            dosageSnapshot: item.dosageSnapshot,
          },
        });
      }

      await tx.supplementOrder.update({
        where: { id: orderId },
        data: {
          portionMultiplier: targetSets,
          bagCount: newBagCount,
          supplementCost: newSupplementCost,
          ...(newPackagingEstimate
            ? {
                packagingCost: newPackagingEstimate.totalCost,
                pricingSnapshot: nextPricingSnapshot,
              }
            : {}),
        },
      });

      await this.inventoryService?.syncReservationForOrder(tx, orderId);

      if ((tx as any).supplementOrderEvent?.create) {
        await (tx as any).supplementOrderEvent.create({
          data: {
            orderId,
            type: 'ITEMS_ADJUSTED',
            fromValue: '1',
            toValue: String(targetSets),
            actorType: 'ADMIN',
            actorId: adminId ?? null,
            reason: reasonText,
            metadata: {
              action: 'SPLIT_SETS',
              fromSets: 1,
              toSets: targetSets,
              originalTotalWeightG: baseTotalWeightG,
              perSetWeightG,
            },
          },
        });
      }
    });

    return this.getOrderById(orderId);
  }

  /**
   * 提取标签所需的食谱名与单套适配食材总重（克）。
   * 若订单已由管理员拆分为多套，优先读取拆套后写入的每套食材重量，避免回退到未拆前的制作单总重。
   */
  private async buildLabelRecipeMeta(order: {
    recipeName: string | null;
    diySheetId: string | null;
    items: Array<{ dosageSnapshot?: unknown }>;
  }): Promise<{ recipeName: string; totalWeightG: number | null }> {
    let recipeName = (order.recipeName || '').trim();
    let totalWeightG: number | null = null;

    const firstSnap = order.items?.[0]?.dosageSnapshot as any;
    const splitWeight =
      Number(firstSnap?.splitToSets) > 1
        ? Number(firstSnap?.totalWeightG ?? 0)
        : 0;
    if (Number.isFinite(splitWeight) && splitWeight > 0) {
      totalWeightG = Math.round(splitWeight);
    }

    if (order.diySheetId) {
      try {
        const sheet = await this.prisma.dIYSheet.findUnique({
          where: { id: order.diySheetId },
          select: {
            recipeName: true,
            packagePlan: true,
            dailyIntakeG: true,
            cycleDays: true,
            snapshot: true,
          },
        });
        if (sheet) {
          if (!recipeName && sheet.recipeName) {
            recipeName = sheet.recipeName.trim();
          }
          if (!totalWeightG) {
            const snapSheet = (sheet.snapshot as any)?.sheet;
            const plan = Array.isArray(sheet.packagePlan)
              ? sheet.packagePlan
              : Array.isArray(snapSheet?.packagePlan)
                ? snapSheet.packagePlan
                : null;
            if (Array.isArray(plan) && plan.length > 0) {
              let totalG = 0;
              for (const row of plan) {
                const spec = Math.round(Number((row as any)?.packageSpecG));
                const count = Math.round(Number((row as any)?.packageCount));
                if (Number.isFinite(spec) && spec > 0 && Number.isFinite(count) && count > 0) {
                  totalG += spec * count;
                }
              }
              if (totalG > 0) totalWeightG = totalG;
            }
            if (!totalWeightG) {
              const computed = Math.round(computeSheetTotalWeightG(sheet));
              if (computed > 0) totalWeightG = computed;
            }
          }
        }
      } catch {
        // 查不到制作单时回退订单字段，不阻断标签生成
      }
    }

    if (!totalWeightG) {
      const snapTotal = Number(firstSnap?.totalWeightG ?? 0);
      if (Number.isFinite(snapTotal) && snapTotal > 0) {
        totalWeightG = Math.round(snapTotal);
      }
    }

    return { recipeName, totalWeightG };
  }

  private formatLabelRecipeSpecText(
    meta: { recipeName: string; totalWeightG: number | null },
    isMultiSet: boolean,
  ): string {
    const weightPart =
      meta.totalWeightG && meta.totalWeightG > 0
        ? `${isMultiSet ? '每套配' : '配'}${meta.totalWeightG}g食材`
        : '';
    return [meta.recipeName, weightPart].filter(Boolean).join(' · ');
  }

  private toDateText(value: Date | null): string {
    return value ? value.toISOString().slice(0, 10) : '';
  }

  private readReceiverName(snapshot: unknown): string {
    const address = (snapshot || {}) as { recipientName?: string };
    return address.recipientName || '';
  }

  // ---------------- 售后：线上退款 / 免费补发 ----------------

  /** 记录退款已发起（微信返回后落库） */
  async recordRefundRequest(
    orderId: string,
    input: {
      outRefundNo: string;
      amount: number;
      reason: string;
      status: string;
    },
  ): Promise<SupplementOrderView> {
    await this.requireOrder(orderId);

    await this.prisma.supplementOrder.update({
      where: { id: orderId },
      data: {
        status: 'AFTERSALE',
        aftersaleType: 'REFUND',
        aftersaleReason: input.reason,
        aftersaleAt: new Date(),
        refundStatus: input.status,
        refundAmount: input.amount,
        refundOutNo: input.outRefundNo,
        refundReason: input.reason,
        refundRequestedAt: new Date(),
      },
    });

    return this.getOrderById(orderId);
  }

  /** 微信退款结果回调（幂等） */
  async applyRefundResult(
    orderId: string,
    input: {
      status: string;
      refundId?: string | null;
      successTime?: Date | null;
    },
  ): Promise<SupplementOrderView> {
    const order = await this.requireOrder(orderId);
    const status = String(input.status || '').toUpperCase();

    // 已经退款成功的不再重复写
    if (order.refundStatus === 'SUCCESS' && status === 'SUCCESS') {
      return this.getOrderById(orderId);
    }

    await this.prisma.supplementOrder.update({
      where: { id: orderId },
      data: {
        refundStatus: status,
        ...(input.refundId ? { refundId: input.refundId } : {}),
        ...(status === 'SUCCESS'
          ? { refundedAt: input.successTime ?? new Date() }
          : {}),
      },
    });

    return this.getOrderById(orderId);
  }

  /**
   * 按售后 case 补发：每个 case 最多一张补发单。
   * 原订单履约状态不变；case 由 PROCESSING 等到补发单发货后 RESOLVED。
   */
  async createReshipForCase(
    caseId: string,
    adminId: string,
    reason: string,
  ): Promise<SupplementOrderView> {
    const caseRow = await this.prisma.aftersaleCase.findUnique({
      where: { id: caseId },
    });
    if (!caseRow || caseRow.orderType !== 'SUPPLEMENT') {
      throw new NotFoundException('售后记录不存在');
    }
    if (!['PENDING', 'PROCESSING'].includes(caseRow.status)) {
      throw new BadRequestException('该售后已处理，不能重复补发');
    }
    if (caseRow.reshipOrderId) {
      throw new BadRequestException(
        `该售后已经补发过（补发单 ${caseRow.reshipOrderNo ?? ''}），不能重复补发`,
      );
    }

    const original = await this.prisma.supplementOrder.findUnique({
      where: { id: caseRow.orderId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!original) throw new NotFoundException('补剂订单不存在');
    if (!['SHIPPED', 'COMPLETED'].includes(original.status)) {
      throw new BadRequestException('只有已发货/已完成的订单可以补发');
    }

    const reasonText = (reason || '').trim() || '免费补发';
    const now = new Date();

    const reshipId = await this.prisma.$transaction(async (tx) => {
      const orderNo = await this.generateOrderNo(tx);
      const created = await tx.supplementOrder.create({
        data: {
          orderNo,
          userId: original.userId,
          status: 'PAID',
          bagCount: original.bagCount,
          portionMultiplier: original.portionMultiplier,
          totalDays: original.totalDays,
          amountSupplement: 0,
          amountServiceFee: 0,
          amountPackaging: 0,
          amountGoods: 0,
          amountShipping: 0,
          amountTotal: 0,
          supplementCost: original.supplementCost,
          packagingCost: (original as any).packagingCost ?? 0,
          shippingDescription: '免费补发，不收运费',
          pricingSnapshot: (original.pricingSnapshot ??
            undefined) as Prisma.InputJsonValue | undefined,
          shippingAddressSnapshot:
            original.shippingAddressSnapshot as Prisma.InputJsonValue,
          recipeId: original.recipeId,
          recipeName: original.recipeName,
          dogId: original.dogId,
          dogName: original.dogName,
          diySheetId: original.diySheetId,
          cycleDays: original.cycleDays,
          remark: `免费补发（原单 ${original.orderNo}）：${reasonText}`,
          paymentMethod: 'RESHIP',
          paymentStatus: 'SUCCESS',
          paidAt: now,
          reshipFromOrderNo: original.orderNo,
          items: {
            create: original.items.map((item) => ({
              ingredientId: item.ingredientId,
              recipeItemId: item.recipeItemId,
              sourceIngredientId: item.sourceIngredientId,
              name: item.name,
              brand: item.brand,
              productModel: item.productModel,
              physicalForm: item.physicalForm,
              unit: item.unit,
              requestedAmount: item.requestedAmount,
              packedAmount: item.packedAmount,
              unitCost: item.unitCost,
              cost: item.cost,
              price: 0,
              bags: item.bags,
              shelfLifeMonths: item.shelfLifeMonths,
              storageCondition: item.storageCondition,
            })),
          },
        },
        select: { id: true, orderNo: true },
      });

      await tx.aftersaleCase.update({
        where: { id: caseId },
        data: {
          status: 'PROCESSING',
          resolutionType: 'RESHIP',
          handlerId: adminId,
          handlingNote: reasonText,
          acceptedAt: caseRow.acceptedAt ?? now,
          reshipOrderId: created.id,
          reshipOrderNo: created.orderNo,
        },
      });
      if (tx.supplementOrderEvent) {
        await tx.supplementOrderEvent.create({
          data: {
            orderId: original.id,
            type: 'RESHIPPED',
            actorType: 'ADMIN',
            actorId: adminId,
            reason: reasonText,
            metadata: {
              caseId,
              reshipOrderNo: created.orderNo,
            } as Prisma.InputJsonValue,
          },
        });
      }

      return created.id;
    });

    try {
      await this.schedulingService?.scheduleOrder(reshipId, { type: 'SYSTEM' });
    } catch {
      // 排期失败会写 SCHEDULE_FAILED；补发单仍在待排期，由定时任务重试
    }

    return this.getOrderById(reshipId);
  }

  /**
   * 免费补发：按原单原样生成一张 0 元补发单，直接进入待分装。
   * 原单标记为售后中，并记录了补发关系，避免重复补发。
   *
   * @deprecated 新代码用 createReshipForCase；保留此方法给旧接口过渡。
   */
  async reshipOrder(
    orderId: string,
    reason: string,
  ): Promise<{ original: SupplementOrderView; reship: SupplementOrderView }> {
    const original = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!original) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    if (original.status === 'CANCELLED') {
      throw new BadRequestException('已取消的订单不能补发');
    }

    const existing = await this.prisma.supplementOrder.findFirst({
      where: { reshipFromOrderNo: original.orderNo },
    });
    if (existing) {
      throw new BadRequestException(
        `该订单已经补发过（补发单 ${existing.orderNo}），不能重复补发`,
      );
    }

    const reasonText = (reason || '').trim() || '免费补发';
    const now = new Date();

    const reshipId = await this.prisma.$transaction(async (tx) => {
      const orderNo = await this.generateOrderNo(tx);

      const created = await tx.supplementOrder.create({
        data: {
          orderNo,
          userId: original.userId,
          // 补发不需要付款，直接进入待分装
          status: 'PAID',
          bagCount: original.bagCount,
          amountSupplement: 0,
          amountServiceFee: 0,
          amountPackaging: 0,
          amountGoods: 0,
          amountShipping: 0,
          amountTotal: 0,
          supplementCost: original.supplementCost,
          packagingCost: (original as any).packagingCost ?? 0,
          shippingDescription: '免费补发，不收运费',
          pricingSnapshot: (original.pricingSnapshot ??
            undefined) as Prisma.InputJsonValue | undefined,
          shippingAddressSnapshot:
            original.shippingAddressSnapshot as Prisma.InputJsonValue,
          recipeId: original.recipeId,
          recipeName: original.recipeName,
          dogId: original.dogId,
          dogName: original.dogName,
          cycleDays: original.cycleDays,
          remark: `免费补发（原单 ${original.orderNo}）：${reasonText}`,
          paymentMethod: 'RESHIP',
          paymentStatus: 'SUCCESS',
          paidAt: now,
          reshipFromOrderNo: original.orderNo,
          items: {
            create: original.items.map((item) => ({
              ingredientId: item.ingredientId,
              recipeItemId: item.recipeItemId,
              sourceIngredientId: item.sourceIngredientId,
              name: item.name,
              brand: item.brand,
              productModel: item.productModel,
              physicalForm: item.physicalForm,
              unit: item.unit,
              requestedAmount: item.requestedAmount,
              packedAmount: item.packedAmount,
              unitCost: item.unitCost,
              cost: item.cost,
              // 补发给用户，不再收费
              price: 0,
              bags: item.bags,
              shelfLifeMonths: item.shelfLifeMonths,
              storageCondition: item.storageCondition,
            })),
          },
        },
        select: { id: true },
      });

      await tx.supplementOrder.update({
        where: { id: original.id },
        data: {
          status: 'AFTERSALE',
          aftersaleType: 'RESHIP',
          aftersaleReason: reasonText,
          aftersaleAt: now,
        },
      });

      return created.id;
    });

    return {
      original: await this.getOrderById(original.id),
      reship: await this.getOrderById(reshipId),
    };
  }

  private async requireOrder(orderId: string) {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    return order;
  }

  private assertStatus(
    current: string,
    allowed: string[],
    action: string,
  ): void {
    if (!allowed.includes(current)) {
      throw new BadRequestException(
        `订单当前状态为 ${current}，不能${action}`,
      );
    }
  }

  // ---------------- 内部工具 ----------------

  /** 报价的公共路径：解析补剂行 → 现价计算。meta 只在下单时用得到。 */
  private async buildQuote(
    request: SupplementQuoteRequest,
    userId?: string,
  ): Promise<{
    quote: SupplementQuote;
    unavailable: Array<{ ingredientId: string; name: string; reason: string }>;
    config: SupplementShopConfigDto;
    meta: Map<
      string,
      {
        brand: string | null;
        productModel: string | null;
        storageCondition: string | null;
      }
    >;
    dosage: {
      totalWeightG: number;
      weightSource: 'DIY_SHEET';
      byIngredient: Map<string, any[]>;
    } | null;
  }> {
    const dosage = await this.resolveServerDosageLines(request, userId);
    const requested = this.normalizeRequestedLines(
      dosage ? dosage.lines : request.lines,
    );
    const { available, unavailable, meta } =
      await this.resolveAvailableLines(requested);

    if (available.length === 0) {
      throw new BadRequestException(
        unavailable.length > 0
          ? `当前没有可购买的补剂：${unavailable
              .map((item) => `${item.name}（${item.reason}）`)
              .join('；')}`
          : '补剂清单为空，无法报价',
      );
    }

    const config = await this.configService.getConfig();

    /**
     * 加量份数校验（服务端说了算，不信客户端）。
     *
     * 为什么在这里拒绝、而不是让 pricing service 静默收敛：
     * 客户端只会在响应里拿到 maxPortionMultiplier，然后据此渲染选项；
     * 如果它仍然传来一个越界值，那是 bug 或篡改 —— 静默改成 3 份会让用户
     * 看到的金额与实际下单金额不一致。直接报错最清楚。
     */
    /**
     * 2026-11-01：补剂不再有"天数"，份数上限只看配置里的 `maxPortionMultiplier`
     * （`request.cycleDays` 保留在 DTO 里只为兼容老客户端，已不参与任何计算）。
     */
    const requestedMultiplier = request.portionMultiplier;
    if (requestedMultiplier !== undefined && requestedMultiplier !== null) {
      if (
        !Number.isInteger(requestedMultiplier) ||
        requestedMultiplier < 1
      ) {
        throw new BadRequestException('加量份数必须是不小于 1 的整数');
      }
      const maxPortionMultiplier = resolveMaxPortionMultiplier(config);
      if (requestedMultiplier > maxPortionMultiplier) {
        throw new BadRequestException(
          `加量份数最多 ${maxPortionMultiplier} 份`,
        );
      }
    }

    const quote = await this.pricingService.previewQuote({
      lines: available,
      totalWeightG: this.estimateWeightG(available),
      portionMultiplier: requestedMultiplier ?? 1,
    });

    return { quote, unavailable, config, meta, dosage };
  }

  /**
   * 新协议：按制作单 + 食谱版本 + 被选原料，服务端算量。
   *
   * 旧协议（没有任何 recipeItemId）返回 null，行为完全不变。
   * 这里同时复核“被选原料是不是这一行允许的候选”，
   * 防止客户端把任意补剂塞进某一行。
   */
  private async resolveServerDosageLines(
    request: SupplementQuoteRequest,
    userId?: string,
  ): Promise<{
    lines: Array<{ ingredientId: string; amount: number }>;
    totalWeightG: number;
    weightSource: 'DIY_SHEET';
    byIngredient: Map<string, any[]>;
  } | null> {
    const rawLines = request.lines ?? [];
    const withRecipeItem = rawLines.filter((line) => line.recipeItemId);
    if (withRecipeItem.length === 0) {
      return null;
    }
    if (withRecipeItem.length !== rawLines.length) {
      throw new BadRequestException('补剂清单不能混用新旧格式');
    }
    if (!request.diySheetId) {
      throw new BadRequestException('新协议必须带制作单 ID');
    }
    if (!this.supplementPlanService) {
      throw new BadRequestException('补剂候选服务未启用');
    }

    const sheet = await this.prisma.dIYSheet.findUnique({
      where: { id: request.diySheetId },
      select: {
        id: true,
        userId: true,
        recipeId: true,
        recipeVersion: true,
        packagePlan: true,
        dailyIntakeG: true,
        cycleDays: true,
      },
    });
    if (!sheet) {
      throw new BadRequestException('制作单不存在');
    }
    if (userId && sheet.userId !== userId) {
      throw new BadRequestException('制作单不属于当前用户');
    }

    const totalWeightG = computeSheetTotalWeightG(sheet);
    if (!(totalWeightG > 0)) {
      throw new BadRequestException('制作单缺少批次总重，无法计算补剂用量');
    }

    let recipeVersion = sheet.recipeVersion ?? null;
    if (!recipeVersion) {
      const latest = await this.prisma.recipe.findFirst({
        where: { recipeId: sheet.recipeId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      if (!latest) {
        throw new BadRequestException('制作单对应的食谱不存在');
      }
      recipeVersion = latest.version;
    }

    /**
     * 带上 diySheetId（2026-11-17 审查）：补剂计划里的「已下单冻结就不许换版」
     * 只有认得出这张制作单才生效。报价 / 下单以前只传编号和版本，冻结单锚定的版本行
     * 一旦缺失，这里会静默换到最新版重算，跟制作单页面的结论正好相反。
     */
    const plan = await this.supplementPlanService.resolveForRecipeRequest({
      recipeId: sheet.recipeId,
      recipeVersion,
      totalWeightG,
      diySheetId: sheet.id,
    });
    const itemMap = new Map(
      plan.items.map((item) => [item.recipeItemId, item]),
    );
    const byIngredient = new Map<string, any[]>();
    const lines: Array<{ ingredientId: string; amount: number }> = [];

    for (const line of rawLines) {
      const item = line.recipeItemId
        ? itemMap.get(line.recipeItemId)
        : undefined;
      if (!item) {
        throw new BadRequestException('食谱已更新，请刷新制作单');
      }

      const option = this.supplementPlanService.pickRepackOption(
        item.repackPool,
        line.ingredientId,
      );
      if (!option) {
        throw new BadRequestException('补剂已下架，请刷新制作单');
      }
      if (!option.available) {
        throw new BadRequestException(
          option.unavailableReason ?? '该补剂暂不可购买，请联系客服',
        );
      }

      const amount = option.amount;
      if (amount === null || !Number.isFinite(amount) || amount <= 0) {
        throw new BadRequestException(
          `「${option.name}」用量暂不可算，请联系客服`,
        );
      }

      const selectionSource =
        option.ingredientId === item.sourceIngredientId
          ? item.reference.targets.length === 0
            ? 'RATIO'
            : 'DEFAULT'
          : 'REPACK';

      lines.push({ ingredientId: line.ingredientId, amount });

      const bucket = byIngredient.get(line.ingredientId) ?? [];
      bucket.push({
        recipeItemId: item.recipeItemId,
        sourceIngredientId: item.sourceIngredientId,
        selectionSource,
        group: null,
        targets: item.reference.targets,
        concentrations: option.concentrations,
        calculatedAmount: amount,
        submittedAmount: line.amount ?? null,
        unit: option.unit,
      });
      byIngredient.set(line.ingredientId, bucket);
    }

    return {
      lines,
      totalWeightG,
      weightSource: 'DIY_SHEET',
      byIngredient,
    };
  }

  private normalizeRequestedLines(
    lines: Array<{ ingredientId: string; amount?: number }>,
  ): Array<{ ingredientId: string; amount: number }> {
    if (!Array.isArray(lines) || lines.length === 0) {
      throw new BadRequestException('补剂清单不能为空');
    }

    const merged = new Map<string, number>();
    for (const line of lines) {
      const ingredientId = String(line?.ingredientId ?? '').trim();
      const amount = Number(line?.amount);
      if (!ingredientId) {
        throw new BadRequestException('补剂清单存在缺少 ingredientId 的行');
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new BadRequestException('补剂用量必须大于 0');
      }
      // 同一补剂多次出现时合并，避免重复分装
      merged.set(ingredientId, (merged.get(ingredientId) || 0) + amount);
    }

    return Array.from(merged.entries()).map(([ingredientId, amount]) => ({
      ingredientId,
      amount,
    }));
  }

  /**
   * 库存软提示（不阻断）：库存系统尚未验收，只在报价页告诉顾客
   * 当前账面可能不够，最终以分装时实物为准。
   */
  private async buildInventoryWarnings(
    quote: SupplementQuote,
  ): Promise<string[]> {
    if (process.env.SUPPLEMENT_INVENTORY_RESERVATION_ENABLED !== 'true') {
      return [];
    }
    const lines = quote.lines || [];
    if (lines.length === 0) return [];
    const ids = Array.from(new Set(lines.map((line) => line.ingredientId)));
    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, baseUnit: true },
    });
    const byId = new Map(ingredients.map((item) => [item.id, item]));
    const balances = await this.prisma.inventoryLedgerEntry.groupBy({
      by: ['ingredientId'],
      where: { ingredientId: { in: ids } },
      _sum: { deltaG: true },
    });
    const balanceMap = new Map(
      balances.map((row) => [
        row.ingredientId,
        Number(row._sum.deltaG ?? 0),
      ]),
    );
    const warnings: string[] = [];
    for (const line of lines) {
      const ingredient = byId.get(line.ingredientId);
      if (!ingredient) continue;
      let required: number;
      try {
        required = await toSupplementBaseQuantity(
          line.unit,
          Number(line.packedAmount) * Math.max(1, Number(line.bags) || 1),
          ingredient.baseUnit,
          ingredient.name,
        );
      } catch {
        continue;
      }
      const onHand = balanceMap.get(line.ingredientId) ?? 0;
      if (onHand < required) {
        warnings.push(
          `${line.name}账面 ${onHand}${ingredient.baseUnit}，本单约需 ${required}${ingredient.baseUnit}`,
        );
      }
    }
    return warnings;
  }

  /** 把 ingredientId 解析成可售的补剂行；不可售的单独返回原因 */
  private async resolveAvailableLines(
    requested: Array<{ ingredientId: string; amount: number }>,
  ): Promise<{
    available: SupplementQuoteLineInput[];
    unavailable: Array<{ ingredientId: string; name: string; reason: string }>;
    meta: Map<
      string,
      {
        brand: string | null;
        productModel: string | null;
        storageCondition: string | null;
      }
    >;
  }> {
    const ids = requested.map((line) => line.ingredientId);
    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        brand: true,
        productModel: true,
        type: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseUnit: true,
        purchaseToBaseRatio: true,
        currentPricePerPurchaseUnit: true,
        physicalForm: true,
        isOilBased: true,
        supplementRetailEnabled: true,
        storageCondition: true,
        properties: true,
      },
    });

    const byId = new Map(ingredients.map((item) => [item.id, item]));
    const available: SupplementQuoteLineInput[] = [];
    const unavailable: Array<{
      ingredientId: string;
      name: string;
      reason: string;
    }> = [];

    const meta = new Map<
      string,
      {
        brand: string | null;
        productModel: string | null;
        storageCondition: string | null;
      }
    >();

    for (const line of requested) {
      const ingredient = byId.get(line.ingredientId);
      if (!ingredient) {
        unavailable.push({
          ingredientId: line.ingredientId,
          name: line.ingredientId,
          reason: '补剂不存在',
        });
        continue;
      }

      const reason = this.findUnavailableReason(ingredient);
      if (reason) {
        unavailable.push({
          ingredientId: ingredient.id,
          name: ingredient.name,
          reason,
        });
        continue;
      }

      const properties = (ingredient.properties || {}) as Record<string, unknown>;
      const displayUnit =
        (ingredient.unitDisplayLabel || '').trim() ||
        (typeof properties.display_unit === 'string'
          ? properties.display_unit.trim()
          : '') ||
        (ingredient.purchaseUnit || '').trim() ||
        ingredient.baseUnit;

      if (!isSupplementUnitOneToOne(displayUnit, ingredient.baseUnit)) {
        unavailable.push({
          ingredientId: ingredient.id,
          name: ingredient.name,
          reason: `展示单位「${displayUnit}」与库存单位 ${ingredient.baseUnit} 不能 1:1 换算`,
        });
        continue;
      }

      const price = Number(ingredient.currentPricePerPurchaseUnit || 0);
      const ratio = Number(ingredient.purchaseToBaseRatio || 0);

      meta.set(ingredient.id, {
        brand: ingredient.brand,
        productModel: ingredient.productModel,
        storageCondition: ingredient.storageCondition,
      });

      available.push({
        ingredientId: ingredient.id,
        name: ingredient.name,
        unit: displayUnit,
        amount: line.amount,
        unitCost: perBaseUnitCost(price, ratio) ?? 0,
        physicalForm: ingredient.physicalForm as IngredientPhysicalFormCode,
        isOilBased: ingredient.isOilBased === true,
      });
    }

    return { available, unavailable, meta };
  }

  private findUnavailableReason(ingredient: {
    type: string;
    supplementRetailEnabled: boolean;
    currentPricePerPurchaseUnit: unknown;
    purchaseToBaseRatio: number;
    physicalForm: string | null;
  }): string | null {
    if (ingredient.type !== IngredientType.SUPPLEMENT) {
      return '不是补剂';
    }
    if (!ingredient.supplementRetailEnabled) {
      return '暂未开放购买';
    }
    if (Number(ingredient.currentPricePerPurchaseUnit || 0) <= 0) {
      return '尚未定价';
    }
    if (!Number(ingredient.purchaseToBaseRatio || 0)) {
      return '规格换算缺失';
    }
    if (!ingredient.physicalForm) {
      return '物理形态未配置';
    }
    if (ingredient.physicalForm === 'LIQUID') {
      return '液体补剂暂不支持分装';
    }
    return null;
  }

  /** 运费模板按重量计费时的粗略估算（一口价模式下不影响结果） */
  private estimateWeightG(lines: SupplementQuoteLineInput[]): number {
    const BAG_OVERHEAD_G = 100;
    const body = lines.reduce((sum, line) => {
      const unit = (line.unit || '').toLowerCase();
      if (line.physicalForm === 'POWDER' && unit.includes('g')) {
        return sum + line.amount;
      }
      if (line.physicalForm === 'POWDER') {
        // 平勺类：1 平勺 ≈ 0.1g
        return sum + line.amount * 0.1;
      }
      // 片剂/胶囊：按 1.2g/单位 估
      return sum + line.amount * 1.2;
    }, 0);
    return Math.max(Math.round(BAG_OVERHEAD_G + body), BAG_OVERHEAD_G);
  }

  private buildPricingSnapshot(
    config: SupplementShopConfigDto,
    packagingCostBreakdown?: SupplementPackagingCostEstimate | null,
  ) {
    return {
      // 2 = 商品小计只算补剂商品；服务费/包邮门槛都按商品小计
      pricingVersion: 2,
      markupMultiplier: config.markupMultiplier,
      serviceFeeMode: config.serviceFeeMode,
      serviceFeeAmount: config.serviceFeeAmount,
      freeServiceThreshold: config.freeServiceThreshold,
      packagingFeePerBag: config.packagingFeePerBag,
      priceRoundingMode: config.priceRoundingMode,
      roundUpUsage: config.roundUpUsage,
      shippingMode: config.shippingMode,
      flatShippingFee: config.flatShippingFee,
      shippingTemplateId: config.shippingTemplateId,
      freeShippingThreshold: config.freeShippingThreshold,
      powderShelfLifeMonths: config.powderShelfLifeMonths,
      solidShelfLifeMonths: config.solidShelfLifeMonths,
      oilShelfLifeMonths: config.oilShelfLifeMonths,
      dailyCutoffTime: config.dailyCutoffTime,
      dailyPackingCapacity: config.dailyPackingCapacity,
      aftersaleWindowDays: config.aftersaleWindowDays,
      autoCompleteDays: config.autoCompleteDays,
      ...(packagingCostBreakdown ? { packagingCostBreakdown } : {}),
    } as unknown as Prisma.InputJsonValue;
  }

  private async generateOrderNo(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const dateKey = TimezoneUtil.toShanghaiDateString(new Date()).replace(
      /-/g,
      '',
    );
    const seq = await tx.orderSequence.upsert({
      where: { dateKey },
      update: { lastSeq: { increment: 1 } },
      create: { dateKey, lastSeq: 1 },
    });
    // SP = Supplement，和鲜食订单共用当日序列，保证编号不冲突
    return `SP${dateKey}-${String(seq.lastSeq).padStart(3, '0')}`;
  }

  private normalizePaging(query: ListSupplementOrdersQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(query.pageSize) || DEFAULT_PAGE_SIZE),
    );
    return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
  }

  private async decorateOpenAftersale(
    views: SupplementOrderView[],
  ): Promise<SupplementOrderView[]> {
    const ids = views.map((view) => view.id);
    if (ids.length === 0) return views;
    try {
      const [cases, refundCases] = await Promise.all([
        (this.prisma as any).aftersaleCase?.findMany?.({
          where: {
            orderType: 'SUPPLEMENT',
            orderId: { in: ids },
            status: { in: ['PENDING', 'PROCESSING'] },
          },
          select: { orderId: true, requestType: true, refundStatus: true },
        }),
        // 已退款成功的售后单：订单级字段可能是旧数据（case 流程之前），
        // 这里兜底把 refundStatus/refundAmount 补给前台，避免「钱退了、状态还显示已发货」。
        (this.prisma as any).aftersaleCase?.findMany?.({
          where: {
            orderType: 'SUPPLEMENT',
            orderId: { in: ids },
            requestType: 'REFUND',
            refundStatus: 'SUCCESS',
          },
          select: { orderId: true, refundAmount: true, refundedAt: true },
        }),
      ]);

      const openByOrder = new Map<string, string>();
      const pendingRefundOrders = new Set<string>();
      for (const item of cases ?? []) {
        openByOrder.set(item.orderId, item.requestType);
        if (
          item.requestType === 'REFUND' &&
          ['PENDING', 'PROCESSING'].includes(
            String(item.refundStatus ?? '').toUpperCase(),
          )
        ) {
          pendingRefundOrders.add(item.orderId);
        }
      }
      const refundByOrder = new Map<
        string,
        { amount: number; refundedAt: string | null }
      >();
      for (const item of refundCases ?? []) {
        const current = refundByOrder.get(item.orderId) ?? {
          amount: 0,
          refundedAt: null,
        };
        current.amount += Number(item.refundAmount ?? 0);
        if (item.refundedAt) {
          current.refundedAt = new Date(item.refundedAt).toISOString();
        }
        refundByOrder.set(item.orderId, current);
      }

      for (const view of views) {
        const requestType = openByOrder.get(view.id);
        if (requestType) {
          view.hasOpenAftersale = true;
          view.openAftersaleLabel =
            requestType === 'REFUND' ? '退款中' : '售后中';
        }
        if (pendingRefundOrders.has(view.id)) {
          view.isRefundProcessing = true;
        }
        const refund = refundByOrder.get(view.id);
        if (refund) {
          view.refundStatus = view.refundStatus || 'SUCCESS';
          if (!view.amountsRedacted) {
            view.refundAmount =
              view.refundAmount ?? Number(refund.amount.toFixed(2));
            view.refundedAt = view.refundedAt ?? refund.refundedAt;
          }
        }
      }
    } catch {
      // 旧库/测试环境没有 case 表时不影响订单读取
    }
    return views;
  }

  private toOrderView(
    row: {
    id: string;
    orderNo: string;
    status: string;
    bagCount: number;
    amountSupplement: unknown;
    amountServiceFee: unknown;
    amountPackaging: unknown;
    amountGoods: unknown;
    amountShipping: unknown;
    amountTotal: unknown;
    supplementCost?: unknown;
    packagingCost?: unknown;
    pricingSnapshot?: unknown;
    shippingDescription: string | null;
    shippingAddressSnapshot: unknown;
    recipeId: string | null;
    recipeName: string | null;
    dogId: string | null;
    dogName: string | null;
    cycleDays: number | null;
    portionMultiplier: number;
    totalDays: number | null;
    remark: string | null;
    paymentMethod: string | null;
    transactionId?: string | null;
    payerAccount?: string | null;
    paymentStatus: string | null;
    paidAt: Date | null;
    packingDate: Date | null;
    aftersaleType: string | null;
    aftersaleReason: string | null;
    refundStatus: string | null;
    refundAmount: unknown;
    refundOutNo: string | null;
    refundId: string | null;
    refundReason: string | null;
    refundedAt: Date | null;
    reshipFromOrderNo: string | null;
    trackingNumber: string | null;
    carrierCode: string | null;
    shippedAt: Date | null;
    createdAt: Date;
    adjustmentNote?: string | null;
    adjustedAt?: Date | null;
    adjustedAmountTotal?: unknown;
    priceDiffRefundAmount?: unknown;
    priceDiffSubsidyAmount?: unknown;
    priceDiffRefundStatus?: string | null;
    priceDiffRefundedAt?: Date | null;
    priceDiffRefundError?: string | null;
    items: Array<{
      id: string;
      ingredientId: string;
      originalItemSnapshot?: unknown;
      adjustedAt?: Date | null;
      name: string;
      brand: string | null;
      productModel: string | null;
      physicalForm: string | null;
      unit: string;
      requestedAmount: number;
      packedAmount: number;
      unitCost: unknown;
      cost: unknown;
      price: unknown;
      bags: number;
      shelfLifeMonths: number;
      storageCondition: string | null;
      batchNo: string | null;
      sourceExpiryDate: Date | null;
      packedExpiryDate: Date | null;
      packedAt: Date | null;
    }>;
  },
  redact = false,
  includeInternalCosts = false,
  ): SupplementOrderView {
    const address = (row.shippingAddressSnapshot || {}) as {
      recipientName?: string;
      phone?: string;
      region?: { province?: string; city?: string; district?: string };
      detail?: string;
    };
    const region = address.region || {};
    const snapshotObj =
      row.pricingSnapshot &&
      typeof row.pricingSnapshot === 'object' &&
      !Array.isArray(row.pricingSnapshot)
        ? (row.pricingSnapshot as Record<string, unknown>)
        : null;
    const packagingCostBreakdown =
      includeInternalCosts && !redact && snapshotObj?.packagingCostBreakdown
        ? (snapshotObj.packagingCostBreakdown as SupplementPackagingCostEstimate)
        : null;

    return {
      id: row.id,
      orderNo: row.orderNo,
      status: row.status,
      bagCount: row.bagCount,
      amountSupplement: redact ? 0 : Number(row.amountSupplement),
      amountServiceFee: redact ? 0 : Number(row.amountServiceFee),
      amountPackaging: redact ? 0 : Number(row.amountPackaging),
      amountGoods: redact ? 0 : Number(row.amountGoods),
      amountShipping: redact ? 0 : Number(row.amountShipping),
      amountTotal: redact ? 0 : Number(row.amountTotal),
      ...(includeInternalCosts && !redact
        ? {
            supplementCost:
              row.supplementCost !== undefined && row.supplementCost !== null
                ? Number(row.supplementCost)
                : 0,
            packagingCost:
              row.packagingCost !== undefined && row.packagingCost !== null
                ? Number(row.packagingCost)
                : 0,
            packagingCostBreakdown,
          }
        : {}),
      amountsRedacted: redact || undefined,
      shippingDescription: row.shippingDescription,
      receiverName: address.recipientName ?? '',
      receiverPhone: address.phone ?? '',
      receiverRegion: [region.province, region.city, region.district]
        .filter(Boolean)
        .join(' '),
      receiverDetail: address.detail ?? '',
      recipeId: row.recipeId,
      recipeName: row.recipeName,
      dogId: row.dogId,
      dogName: row.dogName,
      cycleDays: row.cycleDays,
      portionMultiplier: row.portionMultiplier ?? 1,
      totalDays: row.totalDays ?? null,
      remark: row.remark,
      paymentMethod: row.paymentMethod,
      hasTransactionId: Boolean(String(row.transactionId || '').trim()),
      payerAccount: redact ? null : (row.payerAccount ?? null),
      paymentStatus: row.paymentStatus,
      isRefundProcessing: ['PENDING', 'PROCESSING'].includes(
        String(row.refundStatus ?? '').toUpperCase(),
      ),
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      packingDate: row.packingDate
        ? row.packingDate.toISOString().slice(0, 10)
        : null,
      aftersaleType: row.aftersaleType,
      aftersaleReason: row.aftersaleReason,
      refundStatus: redact ? null : row.refundStatus,
      refundAmount: redact
        ? null
        : row.refundAmount === null || row.refundAmount === undefined
          ? null
          : Number(row.refundAmount),
      refundOutNo: redact ? null : row.refundOutNo,
      refundId: redact ? null : row.refundId,
      refundReason: redact ? null : row.refundReason,
      refundedAt: row.refundedAt ? row.refundedAt.toISOString() : null,
      reshipFromOrderNo: row.reshipFromOrderNo,
      trackingNumber: row.trackingNumber,
      carrierCode: row.carrierCode,
      shippedAt: row.shippedAt ? row.shippedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      adjustmentNote: row.adjustmentNote ?? null,
      adjustedAt: row.adjustedAt ? row.adjustedAt.toISOString() : null,
      adjustedAmountTotal:
        redact ||
        row.adjustedAmountTotal === null ||
        row.adjustedAmountTotal === undefined
          ? null
          : Number(row.adjustedAmountTotal),
      priceDiffRefundAmount:
        redact ||
        row.priceDiffRefundAmount === null ||
        row.priceDiffRefundAmount === undefined
          ? null
          : Number(row.priceDiffRefundAmount),
      priceDiffSubsidyAmount:
        redact ||
        row.priceDiffSubsidyAmount === null ||
        row.priceDiffSubsidyAmount === undefined
          ? null
          : Number(row.priceDiffSubsidyAmount),
      priceDiffRefundStatus: redact ? null : (row.priceDiffRefundStatus ?? null),
      priceDiffRefundedAt:
        redact || !row.priceDiffRefundedAt
          ? null
          : row.priceDiffRefundedAt.toISOString(),
      priceDiffRefundError: redact ? null : (row.priceDiffRefundError ?? null),
      items: row.items.map((item) => {
        const rawOrig =
          item.originalItemSnapshot &&
          typeof item.originalItemSnapshot === 'object'
            ? (item.originalItemSnapshot as Record<string, unknown>)
            : null;
        return {
          id: item.id,
          ingredientId: item.ingredientId,
          recipeItemId: (item as any).recipeItemId ?? null,
          sourceIngredientId: (item as any).sourceIngredientId ?? null,
          dosageSnapshot: (item as any).dosageSnapshot ?? null,
          originalItem: rawOrig
            ? {
                ingredientId: String(rawOrig.ingredientId ?? ''),
                name: String(rawOrig.name ?? ''),
                brand: typeof rawOrig.brand === 'string' ? rawOrig.brand : null,
                productModel:
                  typeof rawOrig.productModel === 'string'
                    ? rawOrig.productModel
                    : null,
                unit: String(rawOrig.unit ?? ''),
                packedAmount: Number(rawOrig.packedAmount ?? 0),
                price: redact ? null : Number(rawOrig.price ?? 0),
              }
            : null,
          adjustedAt: item.adjustedAt ? item.adjustedAt.toISOString() : null,
          name: item.name,
          brand: item.brand,
          productModel: item.productModel,
          physicalForm: item.physicalForm,
          unit: item.unit,
          requestedAmount: item.requestedAmount,
          packedAmount: item.packedAmount,
          unitCost: redact ? 0 : Number(item.unitCost),
          cost: redact ? 0 : Number(item.cost),
          price: redact ? 0 : Number(item.price),
          bags: item.bags,
          shelfLifeMonths: item.shelfLifeMonths,
          storageCondition: item.storageCondition,
          batchNo: item.batchNo,
          sourceExpiryDate: item.sourceExpiryDate
            ? item.sourceExpiryDate.toISOString()
            : null,
          packedExpiryDate: item.packedExpiryDate
            ? item.packedExpiryDate.toISOString()
            : null,
          packedAt: item.packedAt ? item.packedAt.toISOString() : null,
        };
      }),
    };
  }
}

