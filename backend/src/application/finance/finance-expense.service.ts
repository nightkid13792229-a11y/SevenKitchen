import { Injectable } from '@nestjs/common';
import type {
  ExpenseBillStatus,
  Prisma,
  ReimbursementStatus,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TimezoneUtil } from '../../utils/timezone.util';
import {
  FinanceExpenseCategory,
  REIMBURSEMENT_CUSTOM_FEE_CATEGORY_NAMES,
} from './finance-categories';
import { FinanceAccount, resolveFinanceAccount } from './finance-accounts';
import {
  FinanceCategoryLookup,
  resolveLineCategory,
} from './finance-category-lookup';
import { FinanceCategoryService } from './finance-category.service';
import { FinancePeriod } from './finance-period';

/**
 * 支出汇总（元）。
 *
 * 六个来源：采购单实付、订单真实快递费、固定费用账单、报销单零星支出、
 * 支付手续费、手工支出。
 * 订单本身不产生支出——食材成本在采购那一步已经花了（设计文档 §4.4）。
 */
export type FinanceExpenseCategoryAmount = {
  /** 类别字典 id；自动来源按 code 映射到系统类别，找不到时为 null（未分类） */
  categoryId: string | null;
  /** 类别**当前名字**（老板改名后历史一起变） */
  label: string;
  amount: number;
};

export type FinanceExpense = {
  total: number;
  /**
   * 本期固定费用账单的分摊合计（当月应计）。
   * 直接从 `ExpenseBill` 的分摊行算，不按类别名字兜：老板把「房租」
   * 改名后首页仍能判断「固定费用已经生成」，不会掉进「还没生成」。
   */
  fixedCostTotal: number;
  byCategory: FinanceExpenseCategoryAmount[];
};

/** 草稿与已取消的账单不计支出（其余状态：待付/部分付/已付都算）。 */
export const NON_EXPENSE_BILL_STATUSES: ExpenseBillStatus[] = [
  'DRAFT',
  'CANCELLED',
];

/** 采购商品行类型 → 支出分类 */
export const PURCHASE_ITEM_CATEGORY: Record<string, FinanceExpenseCategory> = {
  FOOD: 'RAW_MATERIAL',
  SUPPLEMENT: 'SUPPLEMENT',
  PACKAGING: 'PACKAGING_SUPPLIES',
};

/** 采购取数的最小字段（两种采购单共用一次查询，再按 kind 分流） */
export const PURCHASE_LIST_SELECT = {
  id: true,
  kind: true,
  orderNo: true,
  orderPlacedAt: true,
  completedAt: true,
  createdAt: true,
  payerAccount: true,
  payerType: true,
  paidAmount: true,
  personalAmount: true,
  subtotalAmount: true,
  shippingFee: true,
  packagingFee: true,
  discountAmount: true,
  reimbursement: {
    select: { status: true, paidAt: true, submittedAt: true },
  },
  items: { select: { id: true, type: true, estimatedCost: true } },
  records: {
    select: { purchaseItemId: true, actualCost: true, purchasedAt: true },
  },
} satisfies Prisma.PurchaseListSelect;

export type PurchaseListRow = Prisma.PurchaseListGetPayload<{
  select: typeof PURCHASE_LIST_SELECT;
}>;

/**
 * 支出明细行：一条 = 汇总里即将累加的一笔。
 *
 * 汇总服务把同一批行按分类累加，明细服务直接把行映射成 `FinanceEntry`，
 * 两边共用 `loadXxxExpenseLines`，所以「明细相加 = 汇总」是构造上成立的，
 * 不靠两套代码各算一遍再对账。
 */
export type FinanceExpenseLine = {
  /**
   * 自动来源的系统类别 code（采购行 / 快递 / 手续费）。
   * 汇总与明细都按 code 找类别 id，系统类别改名后仍能命中。
   */
  categoryCode?: string | null;
  /** 用户录入的类别字典 id（账单 / 手工 / 报销） */
  categoryId?: string | null;
  /** 金额（整数分，带符号；账单允许负数） */
  amountCents: number;
  /** 归月日期：采购按下单/采购时间，快递按发货时间，账单按服务月，报销按提交时间，手工按发生日 */
  occurredAt: Date;
  sourceType: 'PURCHASE' | 'SHIPPING' | 'BILL' | 'REIMBURSEMENT' | 'MANUAL';
  sourceId: string;
  /** 明细行的唯一 key（一张单拆成多行且类别相同、时间相同时用；不填则退回 sourceId） */
  rowId?: string;
  sourceNo?: string;
  /** 人话标题，明细页直接显示 */
  title: string;
  /** 出账账户（五个账户 code）：采购/账单/手工按单据上登记的账户 */
  payerAccount: FinanceAccount;
};

/** 支出侧取数用到的 Prisma 委托（便于单测直接传 mock） */
type ExpensePrisma = Pick<
  PrismaService,
  | 'purchaseList'
  | 'order'
  | 'expenseBill'
  | 'reimbursement'
  | 'financeManualEntry'
> & {
  supplementOrder?: Pick<PrismaService['supplementOrder'], 'findMany'>;
};

/** 采购分摊用的明细行：商品行按类型归并，运费/包装费单独成行 */
type ExpenseLine = {
  category: FinanceExpenseCategory;
  weightCents: number;
};

/** Prisma Decimal / null 统一转成整数分，四舍五入到分 */
export function toCents(value: unknown): number {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

/** 整数分转元，保证接口只出现两位小数 */
export function centsToMoney(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

/** 上海日历月 `YYYY-MM`（账单日期是 date-only，加 8 小时后仍是同一天） */
function monthKey(input: Date): string {
  return TimezoneUtil.shanghaiDateKey(input).slice(0, 7);
}

function monthIndex(key: string): number {
  const [year, month] = key.split('-').map(Number);
  return year * 12 + (month - 1);
}

function monthKeyFromIndex(index: number): string {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** 首尾日期（含）覆盖到的所有上海日历月 */
export function monthKeysBetween(from: Date, to: Date): string[] {
  const start = monthIndex(monthKey(from));
  const end = monthIndex(monthKey(to));
  if (end < start) return [];
  return Array.from({ length: end - start + 1 }, (_, offset) =>
    monthKeyFromIndex(start + offset),
  );
}

/** 上海某月 1 日 00:00（返回 UTC 时刻） */
function startOfShanghaiMonth(key: string): Date {
  return new Date(`${key}-01T00:00:00+08:00`);
}

/** 把整数分按权重拆分，余数按小数部分从大到小补，保证各项相加等于 total */
export function allocateCents(totalCents: number, weights: number[]): number[] {
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalCents <= 0 || weightSum <= 0) return weights.map(() => 0);

  const quotas = weights.map((weight) => (totalCents * weight) / weightSum);
  const shares = quotas.map((quota) => Math.floor(quota));
  const remainder = totalCents - shares.reduce((sum, share) => sum + share, 0);

  const order = quotas
    .map((quota, index) => ({ index, fraction: quota - shares[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < remainder; i += 1) {
    shares[order[i % order.length].index] += 1;
  }
  return shares;
}

/** 汇总桶：按类别字典 id 分组，同时记住这类别的当前名字 */
type CategoryBucket = { label: string; cents: number };

function addCategoryCents(
  bucket: Map<string | null, CategoryBucket>,
  category: { categoryId: string | null; label: string },
  cents: number,
): void {
  if (cents === 0) return;
  const existing = bucket.get(category.categoryId);
  if (existing) {
    existing.cents += cents;
    return;
  }
  bucket.set(category.categoryId, {
    label: category.label,
    cents,
  });
}

/** 补货/线下采购的归月日期：下单日 → 完成日 → 创建日（与查询条件同序） */
function purchaseOccurredAt(list: PurchaseListRow): Date {
  if (list.kind === 'OFFLINE_REIMBURSEMENT') {
    return (
      list.orderPlacedAt ??
      list.reimbursement?.paidAt ??
      list.completedAt ??
      list.createdAt
    );
  }
  return list.orderPlacedAt ?? list.completedAt ?? list.createdAt;
}

function purchaseTitle(list: PurchaseListRow): string {
  const label =
    list.kind === 'ORDER_DEMAND'
      ? '日采采购'
      : list.kind === 'OFFLINE_REIMBURSEMENT'
        ? '线下现买'
        : '补货采购';
  return list.orderNo ? `${label} ${list.orderNo}` : label;
}

function purchaseLine(
  list: PurchaseListRow,
  category: FinanceExpenseCategory,
  amountCents: number,
  occurredAt: Date,
): FinanceExpenseLine {
  return {
    categoryCode: category,
    amountCents,
    occurredAt,
    sourceType: 'PURCHASE',
    sourceId: list.id,
    sourceNo: list.orderNo ?? undefined,
    title: purchaseTitle(list),
    // 新数据看 payerAccount；老数据没有账户时按旧 payerType 推导
    payerAccount: resolveFinanceAccount(
      list.payerAccount,
      list.payerType === 'COMPANY' ? 'MERCHANT' : 'PERSONAL_WECHAT',
    ),
  };
}

/** 历史日采明细没有 type，按食材处理；未知类型不硬塞进食材 */
function resolvePurchaseItemCategory(
  type: string | null | undefined,
): FinanceExpenseCategory {
  const key = (type ?? '').trim().toUpperCase();
  if (!key) return 'RAW_MATERIAL';
  return PURCHASE_ITEM_CATEGORY[key] ?? 'OTHER';
}

/**
 * 金额、采购记录都拿不到的非草稿采购单：仍出一行 0 元占位，
 * 标题写明「金额缺失」，让老板能在明细里发现并补录（设计文档 Review Focus #4）。
 * 汇总侧 `addCategoryCents` 会跳过 0 元，所以不影响支出合计。
 */
function missingAmountPurchaseLine(
  list: PurchaseListRow,
  period: FinancePeriod,
): FinanceExpenseLine {
  const category =
    list.items.length > 0
      ? resolvePurchaseItemCategory(list.items[0].type)
      : 'OTHER';

  // 归月日期优先用期间内的采购记录（日采单的单据日期可能在期间外），
  // 没有记录再用采购单自己的日期，保证占位行落在本次查询区间里。
  let latestRecordAt: Date | undefined;
  for (const record of list.records) {
    if (
      record.purchasedAt.getTime() < period.from.getTime() ||
      record.purchasedAt.getTime() > period.to.getTime()
    ) {
      continue;
    }
    if (
      !latestRecordAt ||
      record.purchasedAt.getTime() > latestRecordAt.getTime()
    ) {
      latestRecordAt = record.purchasedAt;
    }
  }
  const occurredAt = latestRecordAt ?? purchaseOccurredAt(list);

  const line = purchaseLine(list, category, 0, occurredAt);
  return { ...line, title: `${line.title}（金额缺失，请补录）` };
}

/**
 * 采购支出明细行：两种采购单按 kind 分流，同一张单只走一条路。
 *
 * - `STOCK_REPLENISHMENT`：`实付 − 个人消费` 按「商品行 + 运费 + 包装费」权重摊；
 *   实付为空时用 `小计 + 运费 + 包装费 − 优惠` 兜底；
 * - `ORDER_DEMAND`（以及拿不到单据金额的补货单）：按 `PurchaseRecord.actualCost`
 *   之和，按商品行类型归类，个人消费从合计里按权重摊减。
 *
 * 同一类别的多笔金额（例如包材商品行 + 包装费）合并成一行：
 * 明细的 id 是「单据 id + 类别」，同一来源同一类别必须只有一个行 key。
 */
export function buildPurchaseExpenseLines(
  list: PurchaseListRow,
  period: FinancePeriod,
): FinanceExpenseLine[] {
  const grossCents =
    list.paidAmount != null
      ? toCents(list.paidAmount)
      : toCents(list.subtotalAmount) +
        toCents(list.shippingFee) +
        toCents(list.packagingFee) -
        toCents(list.discountAmount);

  if (grossCents <= 0 || list.kind === 'ORDER_DEMAND') {
    const recordLines = buildPurchaseRecordLines(list, period);
    return recordLines.length > 0
      ? recordLines
      : [missingAmountPurchaseLine(list, period)];
  }

  const baseCents = grossCents - toCents(list.personalAmount);

  // 个人消费抵掉全部实付时不产生公司支出
  if (baseCents <= 0) return [];

  const occurredAt = purchaseOccurredAt(list);
  const itemWeights = new Map<FinanceExpenseCategory, number>();
  for (const item of list.items) {
    const category = resolvePurchaseItemCategory(item.type);
    itemWeights.set(
      category,
      (itemWeights.get(category) ?? 0) + toCents(item.estimatedCost),
    );
  }

  const lines: ExpenseLine[] = Array.from(itemWeights.entries())
    .filter(([, weightCents]) => weightCents > 0)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([category, weightCents]) => ({ category, weightCents }));

  const shippingCents = toCents(list.shippingFee);
  if (shippingCents > 0) {
    lines.push({
      category: 'LOGISTICS_DELIVERY',
      weightCents: shippingCents,
    });
  }
  const packagingCents = toCents(list.packagingFee);
  if (packagingCents > 0) {
    lines.push({
      category: 'PACKAGING_SUPPLIES',
      weightCents: packagingCents,
    });
  }

  // 有实付却没有任何明细行：按食材采购兜底，避免金额凭空消失
  if (lines.length === 0) {
    lines.push({ category: 'RAW_MATERIAL', weightCents: baseCents });
  }

  const shares = allocateCents(
    baseCents,
    lines.map((line) => line.weightCents),
  );

  // 包材商品行与包装费同属 PACKAGING_SUPPLIES，必须合并成一行（id 才不会重复）
  const mergedCents = new Map<FinanceExpenseCategory, number>();
  lines.forEach((line, index) => {
    mergedCents.set(
      line.category,
      (mergedCents.get(line.category) ?? 0) + shares[index],
    );
  });

  return Array.from(mergedCents.entries())
    .map(([category, cents]) => purchaseLine(list, category, cents, occurredAt))
    .filter((line) => line.amountCents !== 0);
}

/**
 * 按采购记录取数（日采单，以及缺单据实付的补货单）：
 * 金额取各条 `PurchaseRecord.actualCost` 之和，按对应商品行的 `type` 归类，
 * 记录按各自的 `purchasedAt` 归月，个人消费从商品合计里扣。
 *
 * `PurchaseRecord` 没有作废字段，作废以采购单 `voidedAt` 为准（查询已排除）。
 */
function buildPurchaseRecordLines(
  list: PurchaseListRow,
  period: FinancePeriod,
): FinanceExpenseLine[] {
  const itemTypes = new Map(
    list.items.map((item) => [item.id, item.type] as const),
  );
  const categoryCents = new Map<FinanceExpenseCategory, number>();
  const categoryLatestAt = new Map<FinanceExpenseCategory, Date>();

  for (const record of list.records) {
    // mock 不执行 where 时兜底过滤；真实查询已下推
    if (
      record.purchasedAt.getTime() < period.from.getTime() ||
      record.purchasedAt.getTime() > period.to.getTime()
    ) {
      continue;
    }
    const category = resolvePurchaseItemCategory(
      itemTypes.get(record.purchaseItemId),
    );
    categoryCents.set(
      category,
      (categoryCents.get(category) ?? 0) + toCents(record.actualCost),
    );
    const latest = categoryLatestAt.get(category);
    if (!latest || record.purchasedAt.getTime() > latest.getTime()) {
      categoryLatestAt.set(category, record.purchasedAt);
    }
  }

  const categories = Array.from(categoryCents.entries())
    .filter(([, cents]) => cents > 0)
    .sort(([left], [right]) => left.localeCompare(right));
  const totalCents = categories.reduce((sum, [, cents]) => sum + cents, 0);
  const baseCents = totalCents - toCents(list.personalAmount);

  if (totalCents <= 0 || baseCents <= 0) return [];

  const shares = allocateCents(
    baseCents,
    categories.map(([, cents]) => cents),
  );
  return categories
    .map(([category], index) =>
      purchaseLine(
        list,
        category,
        shares[index],
        categoryLatestAt.get(category) ?? purchaseOccurredAt(list),
      ),
    )
    .filter((line) => line.amountCents !== 0);
}

/** 采购支出：两种采购单用同一批排除条件取回，再按 `kind` 分流 */
export async function loadPurchaseExpenseLines(
  prisma: ExpensePrisma,
  period: FinancePeriod,
): Promise<FinanceExpenseLine[]> {
  const lists = await prisma.purchaseList.findMany({
    where: {
      isDraft: false,
      voidedAt: null,
      OR: [
        {
          kind: 'STOCK_REPLENISHMENT',
          // 钱一般在下单那天付的，没有下单时间再退回完成/创建时间
          OR: [
            { orderPlacedAt: { gte: period.from, lte: period.to } },
            {
              orderPlacedAt: null,
              completedAt: { gte: period.from, lte: period.to },
            },
            {
              orderPlacedAt: null,
              completedAt: null,
              createdAt: { gte: period.from, lte: period.to },
            },
          ],
        },
        {
          kind: 'ORDER_DEMAND',
          records: {
            some: { purchasedAt: { gte: period.from, lte: period.to } },
          },
        },
        {
          kind: 'OFFLINE_REIMBURSEMENT',
          // 线下现买报销只有审核打款后才记入真实采购支出，待审/驳回单不提前虚记
          reimbursement: { status: 'REIMBURSED' },
          OR: [
            { orderPlacedAt: { gte: period.from, lte: period.to } },
            {
              orderPlacedAt: null,
              reimbursement: { paidAt: { gte: period.from, lte: period.to } },
            },
          ],
        },
      ],
    },
    select: PURCHASE_LIST_SELECT,
  });

  return lists.flatMap((list) => buildPurchaseExpenseLines(list, period));
}

/** 订单真实快递费的取数条件（汇总与明细共用） */
export const SHIPPING_EXPENSE_WHERE = (
  period: FinancePeriod,
): Prisma.OrderWhereInput => ({
  shippedAt: { gte: period.from, lte: period.to },
  actualShippingFee: { not: null },
});

/** 快递费取数的最小字段（多取 id/单号供明细展示） */
const SHIPPING_ORDER_SELECT = {
  id: true,
  orderNo: true,
  actualShippingFee: true,
  shippedAt: true,
} satisfies Prisma.OrderSelect;

/** 补剂订单真实快递费的取数条件（与鲜食同口径：按发货时间归月，排除无需发货自用单） */
export const SUPPLEMENT_SHIPPING_EXPENSE_WHERE = (
  period: FinancePeriod,
): Prisma.SupplementOrderWhereInput => ({
  shippedAt: { gte: period.from, lte: period.to },
  actualShippingFee: { not: null },
  noShippingRequired: false,
});

/** 补剂快递费取数的最小字段 */
const SUPPLEMENT_SHIPPING_ORDER_SELECT = {
  id: true,
  orderNo: true,
  actualShippingFee: true,
  shippedAt: true,
} satisfies Prisma.SupplementOrderSelect;

/**
 * 订单真实快递费：鲜食单 + 补剂单统一按发货时间归月，取实扣本金 `actualShippingFee`。
 * 2026-12-24 老板确认：顺丰新速运通卡充值全部来自「我的微信」，因此出账账户统一归 `PERSONAL_WECHAT`。
 */
export async function loadShippingExpenseLines(
  prisma: ExpensePrisma,
  period: FinancePeriod,
): Promise<FinanceExpenseLine[]> {
  const [orders, supplementOrders] = await Promise.all([
    prisma.order.findMany({
      where: SHIPPING_EXPENSE_WHERE(period),
      select: SHIPPING_ORDER_SELECT,
    }),
    prisma.supplementOrder?.findMany
      ? prisma.supplementOrder.findMany({
          where: SUPPLEMENT_SHIPPING_EXPENSE_WHERE(period),
          select: SUPPLEMENT_SHIPPING_ORDER_SELECT,
        })
      : Promise.resolve([]),
  ]);

  const freshLines = orders.map((order): FinanceExpenseLine => {
    const orderNo = order.orderNo ?? undefined;
    return {
      categoryCode: 'LOGISTICS_DELIVERY',
      amountCents: toCents(order.actualShippingFee),
      occurredAt: order.shippedAt as Date,
      sourceType: 'SHIPPING',
      sourceId: order.id,
      sourceNo: orderNo,
      title: orderNo ? `订单快递费 ${orderNo}` : '订单快递费',
      payerAccount: 'PERSONAL_WECHAT',
    };
  });

  const supplementLines = supplementOrders.map((order): FinanceExpenseLine => {
    const orderNo = order.orderNo ?? undefined;
    return {
      categoryCode: 'LOGISTICS_DELIVERY',
      amountCents: toCents(order.actualShippingFee),
      occurredAt: order.shippedAt as Date,
      sourceType: 'SHIPPING',
      sourceId: order.id,
      rowId: `${order.id}:supplement-shipping`,
      sourceNo: orderNo,
      title: orderNo ? `补剂快递费 ${orderNo}` : '补剂快递费',
      payerAccount: 'PERSONAL_WECHAT',
    };
  });

  return [...freshLines, ...supplementLines].filter(
    (line) => line.amountCents !== 0,
  );
}

/** 固定费用账单取数的最小字段 */
const EXPENSE_BILL_SELECT = {
  id: true,
  billNumber: true,
  title: true,
  amount: true,
  categoryId: true,
  recognitionStart: true,
  recognitionEnd: true,
  payerAccount: true,
} satisfies Prisma.ExpenseBillSelect;

type ExpenseBillRow = Prisma.ExpenseBillGetPayload<{
  select: typeof EXPENSE_BILL_SELECT;
}>;

/**
 * 固定费用按服务期月数平均分摊到每个月，取与本期间重叠月份之和。
 * 例如 1200 元、12 个月的账单，任意一个月看到的就是 100 元。
 */
export function buildBillExpenseLines(
  bill: ExpenseBillRow,
  period: FinancePeriod,
): FinanceExpenseLine[] {
  const serviceMonths = monthKeysBetween(
    bill.recognitionStart,
    bill.recognitionEnd,
  );
  if (serviceMonths.length === 0) return [];

  const periodMonths = new Set(monthKeysBetween(period.from, period.to));
  const amountCents = toCents(bill.amount);
  if (amountCents === 0) return [];
  const sign = amountCents < 0 ? -1 : 1;
  const absCents = Math.abs(amountCents);
  const base = Math.floor(absCents / serviceMonths.length);
  const remainder = absCents - base * serviceMonths.length;

  return serviceMonths.flatMap((key, index) => {
    if (!periodMonths.has(key)) return [];
    const share = base + (index < remainder ? 1 : 0);
    if (share === 0) return [];
    const monthStart = startOfShanghaiMonth(key);
    return [
      {
        categoryId: bill.categoryId,
        amountCents: sign * share,
        occurredAt:
          monthStart.getTime() < period.from.getTime()
            ? period.from
            : monthStart,
        sourceType: 'BILL' as const,
        sourceId: bill.id,
        sourceNo: bill.billNumber,
        title: bill.title,
        payerAccount: resolveFinanceAccount(bill.payerAccount),
      },
    ];
  });
}

/** 固定费用支出：按 `recognitionStart/End` 与期间重叠的账单取数 */
export async function loadBillExpenseLines(
  prisma: ExpensePrisma,
  period: FinancePeriod,
): Promise<FinanceExpenseLine[]> {
  const bills = await prisma.expenseBill.findMany({
    where: {
      status: { notIn: NON_EXPENSE_BILL_STATUSES },
      recognitionStart: { lte: period.to },
      recognitionEnd: { gte: period.from },
    },
    select: EXPENSE_BILL_SELECT,
  });

  return bills.flatMap((bill) => buildBillExpenseLines(bill, period));
}

/** 手工支出取数的最小字段 */
const MANUAL_EXPENSE_SELECT = {
  id: true,
  amount: true,
  categoryId: true,
  occurredAt: true,
  title: true,
  payerAccount: true,
} satisfies Prisma.FinanceManualEntrySelect;

type ManualEntryRow = Prisma.FinanceManualEntryGetPayload<{
  select: typeof MANUAL_EXPENSE_SELECT;
}>;

/** 手工支出的取数条件（汇总与明细共用） */
export const MANUAL_EXPENSE_WHERE = (
  period: FinancePeriod,
): Prisma.FinanceManualEntryWhereInput => ({
  direction: 'EXPENSE',
  voidedAt: null,
  occurredAt: { gte: period.from, lte: period.to },
});

export function buildManualExpenseLines(
  entries: ManualEntryRow[],
): FinanceExpenseLine[] {
  return entries
    .map(
      (entry): FinanceExpenseLine => ({
        categoryId: entry.categoryId,
        amountCents: toCents(entry.amount),
        occurredAt: entry.occurredAt,
        sourceType: 'MANUAL',
        sourceId: entry.id,
        title: entry.title,
        payerAccount: resolveFinanceAccount(entry.payerAccount),
      }),
    )
    .filter((line) => line.amountCents !== 0);
}

/** 一次性手工支出：发生日落在期间、未作废，按类别归集 */
export async function loadManualExpenseLines(
  prisma: ExpensePrisma,
  period: FinancePeriod,
): Promise<FinanceExpenseLine[]> {
  const entries = await prisma.financeManualEntry.findMany({
    where: MANUAL_EXPENSE_WHERE(period),
    select: MANUAL_EXPENSE_SELECT,
  });
  return buildManualExpenseLines(entries);
}

/**
 * 计入支出的报销单状态。
 *
 * 只算「待审核 / 已报销」：待审核的已经发生（人已经垫钱），驳回、要求重提
 * 的不能计入，否则被驳回的单会一直挂在成本里。
 */
export const REIMBURSEMENT_EXPENSE_STATUSES: readonly ReimbursementStatus[] = [
  'PENDING_REVIEW',
  'REIMBURSED',
];

/**
 * 报销杂费出明细行时的类别解析：`customFees[].category` 按 `code` 映射到
 * 类别字典（工具 / 杂物 / 其它 / 房租 / 水电 / 工资）。
 *
 * 2026-11-30 起不再按「同月同类有账单」跳过报销：那样会把不同笔的钱一起吞掉
 * （年付账单能挡住整整一年），而且报表上看不出少了什么。现在照算，
 * 只在金额也对得上时加一句提醒（见 `indexBilledCategoryAmounts`）。
 */

/** 报销单取数的最小字段（含自定义杂费及日采平台包装费/运费） */
const REIMBURSEMENT_EXPENSE_SELECT = {
  id: true,
  claimNumber: true,
  status: true,
  submittedAt: true,
  customFees: true,
  platformPackagingFee: true,
  platformShippingFee: true,
  purchaseLists: {
    select: {
      kind: true,
      shippingFee: true,
      packagingFee: true,
    },
  },
} satisfies Prisma.ReimbursementSelect;

type ReimbursementRow = Prisma.ReimbursementGetPayload<{
  select: typeof REIMBURSEMENT_EXPENSE_SELECT;
}>;

/** 账单「覆盖哪几个月 + 哪个类别 + 多少钱」 */
const BILL_CATEGORY_AMOUNT_SELECT = {
  categoryId: true,
  amount: true,
  recognitionStart: true,
  recognitionEnd: true,
} satisfies Prisma.ExpenseBillSelect;

/** 「费用所属月 + 类别 id」的键 */
function billedCategoryKey(month: string, categoryId: string): string {
  return `${month}|${categoryId}`;
}

/**
 * 「（费用所属月, 类别）→ 账单涉及的金额（分）」。
 *
 * 每个键下存两类金额：账单**总额**和该月的**月摊额**。
 * 用途只有一个：给同月同类别、金额也对得上的报销加一句「疑似重复」提醒。
 * 它**不参与取舍**——报销金额一律照算，少了哪笔账在报表上就看得见。
 */
export type BilledCategoryAmounts = ReadonlyMap<string, ReadonlySet<number>>;

type BilledBillRow = {
  categoryId: string | null;
  amount: unknown;
  recognitionStart: Date;
  recognitionEnd: Date;
};

/** 把账单总额按服务月份摊开，口径与 `buildBillExpenseLines` 一致（余数给前面的月份） */
function splitBillAmountByMonth(
  amountCents: number,
  monthCount: number,
): number[] {
  const sign = amountCents < 0 ? -1 : 1;
  const absCents = Math.abs(amountCents);
  const base = Math.floor(absCents / monthCount);
  const remainder = absCents - base * monthCount;
  return Array.from({ length: monthCount }, (_, index) =>
    index < remainder ? sign * (base + 1) : sign * base,
  );
}

/**
 * 账单 → 「（月, 类别）→ {总额, 月摊额}」索引。
 *
 * 年付账单（如 450 元 / 12 个月）在每个覆盖月里都能被命中，
 * 这样「报了整年 450」和「报了当月 37.5」两种写法都能识别出来。
 */
export function indexBilledCategoryAmounts(
  bills: readonly BilledBillRow[],
): Map<string, Set<number>> {
  const index = new Map<string, Set<number>>();
  for (const bill of bills) {
    if (!bill.categoryId) continue;
    const months = monthKeysBetween(
      bill.recognitionStart,
      bill.recognitionEnd,
    );
    if (months.length === 0) continue;
    const totalCents = toCents(bill.amount);
    if (totalCents === 0) continue;
    const shares = splitBillAmountByMonth(totalCents, months.length);
    months.forEach((month, position) => {
      const key = billedCategoryKey(month, bill.categoryId as string);
      const bucket = index.get(key) ?? new Set<number>();
      bucket.add(Math.abs(totalCents));
      bucket.add(Math.abs(shares[position]));
      index.set(key, bucket);
    });
  }
  return index;
}

/** 期间内固定费用账单的「（月, 类别）→ 金额」索引 */
export async function loadBilledCategoryAmounts(
  prisma: ExpensePrisma,
  period: FinancePeriod,
): Promise<BilledCategoryAmounts> {
  const bills = await prisma.expenseBill.findMany({
    where: {
      status: { notIn: NON_EXPENSE_BILL_STATUSES },
      recognitionStart: { lte: period.to },
      recognitionEnd: { gte: period.from },
    },
    select: BILL_CATEGORY_AMOUNT_SELECT,
  });

  return indexBilledCategoryAmounts(bills);
}

/**
 * `customFees` 是 JSON 字段，历史/手工数据不保证形状；按数组 + 对象兜底，
 * 坏数据跳过而不是让整个财务报表 500。
 */
function isCustomFeeObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 报销单的零星支出与平台费用明细行：
 * - 自定义杂费：一条 `customFees` = 一行，按 `submittedAt` 归月，付款方是员工个人；
 * - 日采商超平台包装费 / 平台运费：日采单（`ORDER_DEMAND`）的采购侧只按商品实付
 *   `PurchaseRecord.actualCost` 归集，商超包装袋费与配送费记在报销单的
 *   `platformPackagingFee` / `platformShippingFee` 上，这里补进支出（分别归「包材」/「快递」）；
 *   若关联的补货单本身已在 `PurchaseList.packagingFee` / `shippingFee` 计过费，则不重复计入。
 *
 * 同月同类别已有固定费用账单时**照算不跳过**：钱确实付了，账上就不能少。
 * `billedCategoryAmounts` 只用来在金额也对得上时补一句「疑似重复」提醒。
 *
 * 状态与月份在这里再兜一次：真实查询已下推 where，mock/老数据不走查询时
 * 也不能把驳回单或期间外的金额算进来。
 */
export function buildReimbursementExpenseLines(
  reimbursement: ReimbursementRow,
  period: FinancePeriod,
  categoryLookup?: FinanceCategoryLookup,
  billedCategoryAmounts?: BilledCategoryAmounts,
): FinanceExpenseLine[] {
  if (!REIMBURSEMENT_EXPENSE_STATUSES.includes(reimbursement.status)) {
    return [];
  }
  if (
    reimbursement.submittedAt.getTime() < period.from.getTime() ||
    reimbursement.submittedAt.getTime() > period.to.getTime()
  ) {
    return [];
  }

  const customFees = Array.isArray(reimbursement.customFees)
    ? reimbursement.customFees
    : [];

  const customLines = customFees
    .map((fee, index): FinanceExpenseLine | null => {
      if (!isCustomFeeObject(fee)) return null;
      const categoryCode = String(fee.category ?? '')
        .trim()
        .toUpperCase();
      const categoryName =
        REIMBURSEMENT_CUSTOM_FEE_CATEGORY_NAMES[categoryCode];
      if (!categoryName) return null;
      const amountCents = toCents(fee.amount);
      if (amountCents <= 0) return null;

      const description =
        typeof fee.description === 'string' ? fee.description.trim() : '';
      const category = categoryLookup?.byCode.get(categoryCode);
      const title = `报销杂费 · ${description || category?.name || categoryName}`;
      const billedAmounts =
        category && billedCategoryAmounts
          ? billedCategoryAmounts.get(
              billedCategoryKey(
                monthKey(reimbursement.submittedAt),
                category.id,
              ),
            )
          : undefined;
      // 金额也对得上才提醒：不同笔的钱（27 元 vs 剪映月摊 37.5 元）不该被标成重复
      const looksDuplicated = billedAmounts?.has(amountCents) ?? false;
      return {
        // 按 code 找类别 id：报销类别被改名后仍命中同一个类别
        categoryId: category?.id ?? null,
        amountCents,
        occurredAt: reimbursement.submittedAt,
        sourceType: 'REIMBURSEMENT',
        sourceId: reimbursement.id,
        // 同一张报销单可能有多笔同类杂费，只用类别会撞 id
        rowId: `${reimbursement.id}:${categoryCode}:${index}`,
        sourceNo: reimbursement.claimNumber,
        title: looksDuplicated
          ? `${title}（疑似与固定账单重复，请核对）`
          : title,
        // 报销就是员工先垫的钱，默认从「我的微信」出
        payerAccount: 'PERSONAL_WECHAT',
      };
    })
    .filter((line): line is FinanceExpenseLine => line !== null);

  const linkedLists = Array.isArray(reimbursement.purchaseLists)
    ? reimbursement.purchaseLists
    : [];
  const isOrderDemandReimbursement = linkedLists.some(
    (list) => list.kind === 'ORDER_DEMAND',
  );
  // 补货单若在 PurchaseList 侧已按包装费/运费分摊入账，报销侧不再重复计入
  const packagingCountedInPurchase = linkedLists.some(
    (list) => list.kind !== 'ORDER_DEMAND' && toCents(list.packagingFee) > 0,
  );
  const shippingCountedInPurchase = linkedLists.some(
    (list) => list.kind !== 'ORDER_DEMAND' && toCents(list.shippingFee) > 0,
  );

  const platformLines: FinanceExpenseLine[] = [];
  const platformPackagingCents = toCents(reimbursement.platformPackagingFee);
  if (platformPackagingCents > 0 && !packagingCountedInPurchase) {
    platformLines.push({
      categoryCode: 'PACKAGING_SUPPLIES',
      amountCents: platformPackagingCents,
      occurredAt: reimbursement.submittedAt,
      sourceType: 'REIMBURSEMENT',
      sourceId: reimbursement.id,
      rowId: `${reimbursement.id}:PLATFORM_PACKAGING_FEE`,
      sourceNo: reimbursement.claimNumber,
      title: isOrderDemandReimbursement ? '日采平台包装费' : '报销平台包装费',
      payerAccount: 'PERSONAL_WECHAT',
    });
  }

  const platformShippingCents = toCents(reimbursement.platformShippingFee);
  if (platformShippingCents > 0 && !shippingCountedInPurchase) {
    platformLines.push({
      categoryCode: 'LOGISTICS_DELIVERY',
      amountCents: platformShippingCents,
      occurredAt: reimbursement.submittedAt,
      sourceType: 'REIMBURSEMENT',
      sourceId: reimbursement.id,
      rowId: `${reimbursement.id}:PLATFORM_SHIPPING_FEE`,
      sourceNo: reimbursement.claimNumber,
      title: isOrderDemandReimbursement ? '日采平台运费' : '报销平台运费',
      payerAccount: 'PERSONAL_WECHAT',
    });
  }

  return [...customLines, ...platformLines];
}

/** 报销单零星支出：按提交时间落在期间、状态待审核/已报销取数 */
export async function loadReimbursementExpenseLines(
  prisma: ExpensePrisma,
  period: FinancePeriod,
  categoryLookup?: FinanceCategoryLookup,
): Promise<FinanceExpenseLine[]> {
  // 账单金额与报销单并行取：只用来判断要不要加「疑似重复」提醒
  const [reimbursements, billedCategoryAmounts] = await Promise.all([
    prisma.reimbursement.findMany({
      where: {
        status: { in: [...REIMBURSEMENT_EXPENSE_STATUSES] },
        submittedAt: { gte: period.from, lte: period.to },
      },
      select: REIMBURSEMENT_EXPENSE_SELECT,
    }),
    loadBilledCategoryAmounts(prisma, period),
  ]);

  return reimbursements.flatMap((reimbursement) =>
    buildReimbursementExpenseLines(
      reimbursement,
      period,
      categoryLookup,
      billedCategoryAmounts,
    ),
  );
}

/** 期间内全部支出明细行（不含手续费：手续费由收入侧算好传入） */
export async function loadExpenseLines(
  prisma: ExpensePrisma,
  period: FinancePeriod,
  categoryLookup?: FinanceCategoryLookup,
): Promise<FinanceExpenseLine[]> {
  const [
    purchaseLines,
    shippingLines,
    billLines,
    reimbursementLines,
    manualLines,
  ] = await Promise.all([
    loadPurchaseExpenseLines(prisma, period),
    loadShippingExpenseLines(prisma, period),
    loadBillExpenseLines(prisma, period),
    loadReimbursementExpenseLines(prisma, period, categoryLookup),
    loadManualExpenseLines(prisma, period),
  ]);

  return [
    ...purchaseLines,
    ...shippingLines,
    ...billLines,
    ...reimbursementLines,
    ...manualLines,
  ];
}

/**
 * 支出聚合：按业务源表实时取数，按分类累加。
 *
 * 取数与分摊全部走 `loadExpenseLines`（明细服务复用同一批行），
 * 本服务只负责按分类累加与排序，所以「合计 = 各分类相加」且「明细相加 = 汇总」
 * 都是构造上成立的，不靠两套代码各算一遍。
 */
@Injectable()
export class FinanceExpenseService {
  private readonly categoryService: FinanceCategoryService;

  constructor(
    private readonly prisma: PrismaService,
    categoryService?: FinanceCategoryService,
  ) {
    this.categoryService =
      categoryService ?? new FinanceCategoryService(prisma);
  }

  async getExpense(
    period: FinancePeriod,
    fee: number,
  ): Promise<FinanceExpense> {
    // 类别字典整表读一次：自动来源按 code 找系统类别，用户录入的行按 id 分组
    const categoryLookup = await this.categoryService.loadExpenseLookup();
    const bucket = new Map<string | null, CategoryBucket>();

    const lines = await loadExpenseLines(this.prisma, period, categoryLookup);
    for (const line of lines) {
      addCategoryCents(
        bucket,
        resolveLineCategory(line, categoryLookup),
        line.amountCents,
      );
    }

    // 支付手续费由收入侧算好后传进来，可以为负（退款冲回）；归系统类别「支付手续费」
    addCategoryCents(
      bucket,
      resolveLineCategory({ categoryCode: 'PAYMENT_FEE' }, categoryLookup),
      toCents(fee),
    );

    const byCategory = Array.from(bucket.entries())
      .map(([categoryId, row]) => ({
        categoryId,
        label: row.label,
        amount: centsToMoney(row.cents),
      }))
      .filter((row) => row.amount !== 0)
      .sort(
        (a, b) =>
          b.amount - a.amount || a.label.localeCompare(b.label, 'zh-CN'),
      );

    // 固定费用合计只认账单来源的行（已按服务期分摊到本期间），
    // 与类别叫什么无关；手工/采购/报销/手续费都不计入。
    const fixedCostCents = lines
      .filter((line) => line.sourceType === 'BILL')
      .reduce((sum, line) => sum + line.amountCents, 0);

    return {
      total: centsToMoney(
        Array.from(bucket.values()).reduce((sum, row) => sum + row.cents, 0),
      ),
      fixedCostTotal: centsToMoney(fixedCostCents),
      byCategory,
    };
  }
}
