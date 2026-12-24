/**
 * 补货记录服务（2026-11-10 改版）
 *
 * 与「日采清单」的区别：
 *  - 补货没有计划：下单后传截图，保存成一条记录；
 *  - 保存即完成（status = COMPLETED，供报销复用），但库存不算；
 *  - 到货是独立动作：只有确认到货才写入库存流水。
 */

import { randomUUID } from 'crypto';
import {
  checkQuantityUnitMatches,
  describeQuantityUnitMismatch,
  isSingleLayerIngredientType,
  resolveSingleLayerLineUnitAndRatio,
} from '../../domain/purchasing/purchase-unit-guard';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PurchaseListRepository } from '../../domain/purchasing/purchase-list.repository';
import type { PurchaseRecordRepository } from '../../domain/purchasing/purchase-record.repository';
import { PurchaseList } from '../../domain/purchasing/purchase-list.entity';
import { PurchaseItem } from '../../domain/purchasing/purchase-item.entity';
import { PurchaseRecord } from '../../domain/purchasing/purchase-record.entity';
import {
  PurchaseListKind,
  PurchaseListStatus,
} from '../../domain/purchasing/enums';
import { PrismaService } from '../../infrastructure/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import {
  PURCHASE_LIST_REPOSITORY,
  PURCHASE_RECORD_REPOSITORY,
} from './purchasing.service.tokens';
import { PurchaseOrderImportService } from './purchase-order-import.service';
import { weightUnitToBaseRatio } from './purchase-order-weight-units';
import { buildStaleDraftWhere } from './replenishment-draft-cleanup';
import { PURCHASE_CHANNEL_SET } from '../platform-options/option-sets.registry';
import { resolveChannelCode, toChannelOptions } from './channel-catalog';
import { IngredientCostHistoryService } from '../ingredient/ingredient-cost-history.service';
import { resolvePurchaseRecordBaseQuantity } from '../../domain/ingredient/unit-price';
import {
  DEFAULT_HARD_LIMIT_MULTIPLE,
  evaluatePriceGate,
} from '../../domain/ingredient/price-gate';

export interface ReplenishmentPriceChangeSummary {
  ingredientId: string;
  ingredientName: string;
  purchaseUnit: string | null;
  oldPrice: number;
  newPrice: number;
  changePct: number | null;
  status: 'APPLIED' | 'BLOCKED';
  reason?: string | null;
}

const REPLENISHMENT_PRICE_SYNC_NOTE_PREFIX = '补货到货入库自动按实付价同步';

function formatDisplayPrice(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const abs = Math.abs(num);
  if (abs > 0 && abs < 0.01) return Number(num.toFixed(6));
  if (abs > 0 && abs < 1) return Number(num.toFixed(4));
  return round2(num);
}

export interface SaveReplenishmentRecordDto {
  /** 订单实付；不传则用识别结果 */
  paidAmount?: number;
  shippingFee?: number;
  packagingFee?: number;
  /** 预计到货；不传则用识别结果/渠道默认（后续任务） */
  expectedDeliveryAt?: string;
}

export interface UpdateReplenishmentRecordDto {
  items?: Array<{
    itemId: string;
    quantity: number;
    unitPrice: number;
    unit?: string;
  }>;
  shippingFee?: number;
  packagingFee?: number;
  paidAmount?: number;
}

export interface QuickManualReplenishmentDto {
  ingredientId: string;
  /** 按基准单位（g / ml / 粒 / 个）录入的实买数量 */
  quantity: number;
  /** 实付金额（元） */
  actualCost: number;
  /** 购买渠道：盒马/山姆/永辉/沃尔玛/菜场 自动现买入库；淘宝/京东/iHerb 自动记快递在途 */
  channel: string;
  notes?: string;
}

export interface ListReplenishmentRecordsParams {
  arrival?: 'IN_TRANSIT' | 'ARRIVED';
  claim?: 'UNSUBMITTED' | 'SUBMITTED' | 'REIMBURSED';
  page?: number;
  pageSize?: number;
  includeVoided?: boolean;
  voidedOnly?: boolean;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

const toNumberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined) {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

@Injectable()
export class ReplenishmentService {
  private readonly logger = new Logger(ReplenishmentService.name);
  constructor(
    @Inject(PURCHASE_LIST_REPOSITORY)
    private readonly purchaseListRepository: PurchaseListRepository,
    @Inject(PURCHASE_RECORD_REPOSITORY)
    private readonly purchaseRecordRepository: PurchaseRecordRepository,
    private readonly prisma: PrismaService,
    private readonly purchaseOrderImportService: PurchaseOrderImportService,
    private readonly inventoryService: InventoryService,
    @Optional()
    private readonly costHistory?: IngredientCostHistoryService,
  ) {}

  /**
   * 开始记一笔补货：建一条无明细的草稿。
   *
   * 草稿对用户不可见（列表过滤 isDraft），识别成功后保存时转正；
   * 识别失败/放弃时可直接删除。
   */
  async createDraft(createdById: string): Promise<PurchaseList> {
    const targetDate = new Date();
    targetDate.setHours(12, 0, 0, 0);

    const draft = new PurchaseList({
      targetDate,
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 0,
      itemCount: 0,
      createdById,
      sourceOrderIds: [],
      isDraft: true,
    });

    return this.purchaseListRepository.save(draft);
  }

  /**
   * 备货提醒快捷手动录入（阶段三统一采购中心）：
   * - 现买渠道（山姆/盒马/永辉/沃尔玛/菜场/线下）：直接创建已到货补货记录并立即入库；
   * - 快递渠道（淘宝/京东/iHerb/拼多多等）：创建在途补货记录，签收后点「确认到货入库」入账。
   */
  async quickManualRecord(
    dto: QuickManualReplenishmentDto,
    userId: string,
  ): Promise<{
    id: string;
    arrived: boolean;
    channel: string;
    expectedDeliveryAt: string | null;
    inboundedCount: number;
    priceChanges: ReplenishmentPriceChangeSummary[];
  }> {
    const ingredientId = String(dto.ingredientId || '').trim();
    const quantity = Number(dto.quantity);
    const actualCost = round2(Number(dto.actualCost ?? 0));
    const rawChannel = String(dto.channel || '').trim() || '盒马';
    const channel = await this.normalizeChannelName(rawChannel);
    const notes = dto.notes ? String(dto.notes).trim() : undefined;

    if (!ingredientId) {
      throw new BadRequestException('请选择原料');
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('请填写大于 0 的实买数量');
    }
    if (!Number.isFinite(actualCost) || actualCost < 0) {
      throw new BadRequestException('实付金额不能为负数');
    }

    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
    });
    if (!ingredient) {
      throw new NotFoundException('原料不存在');
    }

    const baseUnit = String(ingredient.baseUnit || 'G').toUpperCase();
    const unitLabel =
      baseUnit === 'ML'
        ? 'ml'
        : baseUnit === 'G'
          ? 'g'
          : ingredient.unitDisplayLabel || '个';
    const isExpress = /淘宝|天猫|京东|iherb|跨境|拼多多|考拉|网易严选|快递/i.test(
      channel,
    );
    const now = new Date();
    const targetDate = new Date(now);
    targetDate.setHours(12, 0, 0, 0);
    const expectedDeliveryAt = isExpress
      ? this.defaultExpectedDeliveryAt(channel, now)
      : null;

    // 备货提醒快捷录入按基准单位直接记账（1 录入单位 = 1 基准单位），
    // 不强行绑定包/袋/盒口径的采购商品，避免事后修改数量/金额时被商品包装单位校验拦截或乘以错误倍数。
    const listId = randomUUID();
    const item = new PurchaseItem({
      purchaseListId: listId,
      ingredientId: ingredient.id,
      procurementSkuId: undefined,
      procurementSkuName: ingredient.name,
      ingredientName: ingredient.name,
      type: ingredient.type as any,
      quantityNeeded: quantity,
      quantityUnit: unitLabel,
      displayUnit: unitLabel,
      estimatedCost: actualCost,
      purchaseChannel: channel,
    });

    const list = new PurchaseList({
      id: listId,
      targetDate,
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.COMPLETED,
      totalEstimatedCost: actualCost,
      itemCount: 1,
      items: [item],
      createdById: userId,
      updatedById: userId,
      sourceOrderIds: [],
      isDraft: false,
      channel,
      orderPlacedAt: now,
      expectedDeliveryAt,
      subtotalAmount: actualCost,
      shippingFee: 0,
      packagingFee: 0,
      discountAmount: 0,
      paidAmount: actualCost,
      personalAmount: 0,
      reimbursementAmount: actualCost,
      completedAt: now,
      arrivedAt: isExpress ? null : now,
      arrivedById: isExpress ? null : userId,
    });
    const savedList = await this.purchaseListRepository.save(list);
    const savedItemId = savedList.items?.[0]?.id || item.id;

    const record = new PurchaseRecord({
      purchaseListId: savedList.id,
      purchaseItemId: savedItemId,
      ingredientId: ingredient.id,
      procurementSkuId: undefined,
      procurementSkuName: ingredient.name,
      ingredientName: ingredient.name,
      purchaseChannel: channel,
      purchaseChannelName: channel,
      actualQuantity: quantity,
      actualPackageCount: quantity,
      actualPackageSize: 1,
      actualPackageUnit: unitLabel,
      actualBaseQuantity: quantity,
      actualBaseUnit: baseUnit,
      actualCost,
      notes,
    });
    const savedRecord = await this.purchaseRecordRepository.save(record);

    let inboundedCount = 0;
    let priceChanges: ReplenishmentPriceChangeSummary[] = [];
    if (!isExpress) {
      const inbound = await this.inventoryService.inboundFromPurchaseRecords([
        savedRecord,
      ]);
      inboundedCount = inbound.createdCount;
      priceChanges = await this.syncPricesFromPurchaseRecords(
        savedList,
        [savedRecord],
        userId,
      );
    }

    return {
      id: savedList.id,
      arrived: !isExpress,
      channel,
      expectedDeliveryAt: expectedDeliveryAt
        ? expectedDeliveryAt.toISOString()
        : null,
      inboundedCount,
      priceChanges,
    };
  }

  /**
   * 把核对完的识别结果保存成一条补货记录。
   *
   * 一张草稿只允许一笔订单；保存后：
   *  - status = COMPLETED（报销资格），isDraft = false；
   *  - 明细 + 采购记录已生成；
   *  - 库存不动（到货才入库）；
   *  - 本次报销金额 = 实付 − 个人商品。
   */
  async saveRecord(
    listId: string,
    dto: SaveReplenishmentRecordDto,
    userId: string,
  ): Promise<PurchaseList> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list) {
      throw new NotFoundException('补货记录不存在');
    }
    if (list.createdById !== userId) {
      throw new ForbiddenException('只能保存自己创建的补货记录');
    }
    if (!list.isDraft) {
      throw new BadRequestException('这条补货记录已经保存过了');
    }

    const imports = await this.prisma.purchaseOrderImport.findMany({
      where: {
        purchaseListId: listId,
        status: { in: ['DRAFT', 'CONFIRMED'] },
      },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
    if (imports.length === 0) {
      throw new BadRequestException('没有待保存的识别结果');
    }
    if (imports.length > 1) {
      throw new BadRequestException('一条补货记录只能保存一笔订单');
    }
    const importRow = imports[0];

    if (importRow.lines.every((line) => line.isPersonal)) {
      throw new BadRequestException('整单都是个人商品，不需要记补货');
    }

    // 1) 先把非个人行落成采购明细；重量行不要求采购商品。
    for (const line of importRow.lines) {
      if (line.isPersonal || line.purchaseItemId) {
        continue;
      }
      const item = await this.createItemForLine(listId, line, importRow.channel);
      await this.prisma.purchaseOrderImportLine.update({
        where: { id: line.id },
        data: { purchaseItemId: item.id },
      });
    }

    // 2) 生成采购记录（复用现有 confirm；草稿不再要求 startedAt）。
    if (imports.some((row) => row.status === 'DRAFT')) {
      const draftIds = imports
        .filter((row) => row.status === 'DRAFT')
        .map((row) => row.id);
      await this.purchaseOrderImportService.confirm(draftIds, userId);
    }

    // 3) 把「订单级金额」和状态落到记录上。
    const itemRows = await this.prisma.purchaseItem.findMany({
      where: { purchaseListId: listId },
      orderBy: { createdAt: 'asc' },
    });
    list.items = itemRows.map((row) => PurchaseItem.fromPrisma(row));
    list.itemCount = list.items.length;
    if (list.itemCount === 0) {
      throw new BadRequestException('没有可保存的采购明细');
    }

    const personalAmount = round2(
      importRow.lines
        .filter((line) => line.isPersonal)
        .reduce((sum, line) => sum + (toNumberOrNull(line.lineTotal) ?? 0), 0),
    );
    const lineSubtotal = round2(
      importRow.lines.reduce(
        (sum, line) => sum + (toNumberOrNull(line.lineTotal) ?? 0),
        0,
      ),
    );
    const subtotalAmount =
      toNumberOrNull(importRow.subtotal) ?? lineSubtotal;
    const shippingFee =
      dto.shippingFee ?? toNumberOrNull(importRow.shippingFee) ?? 0;
    const packagingFee =
      dto.packagingFee ?? toNumberOrNull(importRow.packagingFee) ?? 0;
    const paidAmount = dto.paidAmount ?? toNumberOrNull(importRow.paid);

    if (paidAmount === null || paidAmount <= 0) {
      throw new BadRequestException('请填写订单实付金额');
    }
    if (shippingFee < 0 || packagingFee < 0) {
      throw new BadRequestException('运费/包装费不能为负数');
    }
    const reimbursementAmount = round2(paidAmount - personalAmount);
    if (reimbursementAmount < 0) {
      throw new BadRequestException('个人商品金额不能大于订单实付');
    }

    list.orderNo = importRow.orderNo ?? null;
    list.channel = importRow.channel ?? null;
    list.orderPlacedAt = importRow.orderTime ?? null;
    const deliveredAt = importRow.deliveredAt
      ? new Date(importRow.deliveredAt)
      : null;
    const validDeliveredAt =
      deliveredAt && !Number.isNaN(deliveredAt.getTime())
        ? deliveredAt
        : null;
    list.expectedDeliveryAt =
      this.parseOptionalDate(dto.expectedDeliveryAt) ??
      importRow.expectedDeliveryAt ??
      this.defaultExpectedDeliveryAt(list.channel, list.orderPlacedAt);
    list.subtotalAmount = round2(Number(subtotalAmount));
    list.shippingFee = round2(shippingFee);
    list.packagingFee = round2(packagingFee);
    list.paidAmount = round2(paidAmount);
    list.personalAmount = personalAmount;
    list.reimbursementAmount = reimbursementAmount;
    list.discountAmount = round2(
      Number(subtotalAmount) + shippingFee + packagingFee - paidAmount,
    );
    list.totalEstimatedCost = round2(
      list.items.reduce(
        (sum, item) => sum + Number(item.estimatedCost ?? 0),
        0,
      ),
    );
    list.status = PurchaseListStatus.COMPLETED;
    list.completedAt = new Date();
    list.isDraft = false;
    list.updatedAt = new Date();
    list.updatedById = userId;

    // 截图已经显示「已送达/已签收」：保存时直接算到货并入库，并按实付价自动同步参考价。
    let deliveredRecords: PurchaseRecord[] = [];
    if (validDeliveredAt) {
      deliveredRecords =
        await this.purchaseRecordRepository.findByPurchaseListId(listId);
      await this.inventoryService.inboundFromPurchaseRecords(deliveredRecords);
      list.arrivedAt = validDeliveredAt;
      list.arrivedById = userId;
      list.updatedById = userId;
    }

    const saved = await this.purchaseListRepository.save(list);
    if (validDeliveredAt && deliveredRecords.length > 0) {
      await this.syncPricesFromPurchaseRecords(saved, deliveredRecords, userId);
    }
    return saved;
  }

  /**
   * 确认到货：整单入库，并按最新实付价自动同步原料参考价与采购商品价（2026-12-24 老板方案 B）。
   * 幂等：已经到货的记录再次调用直接返回 0，不会重复入库或重复写改价流水。
   */
  async confirmArrival(
    listId: string,
    userId: string,
    role: string,
  ): Promise<{
    createdCount: number;
    skippedCount: number;
    priceChanges: ReplenishmentPriceChangeSummary[];
  }> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list || list.isDraft) {
      throw new NotFoundException('补货记录不存在');
    }
    if (list.voidedAt) {
      throw new BadRequestException('补货记录已作废');
    }
    this.assertCanOperate(list, userId, role);

    if (list.arrivedAt) {
      return { createdCount: 0, skippedCount: 0, priceChanges: [] };
    }

    const records =
      await this.purchaseRecordRepository.findByPurchaseListId(listId);
    const inbound =
      await this.inventoryService.inboundFromPurchaseRecords(records);

    list.arrivedAt = new Date();
    list.arrivedById = userId;
    list.updatedById = userId;
    list.updatedAt = new Date();
    await this.purchaseListRepository.save(list);

    const priceChanges = await this.syncPricesFromPurchaseRecords(
      list,
      records,
      userId,
    );

    return {
      createdCount: inbound.createdCount,
      skippedCount: inbound.skippedCount,
      priceChanges,
    };
  }

  /**
   * 补货确认到货后，按折后实付单价自动同步更新原料参考价（`currentPricePerPurchaseUnit`）
   * 与关联采购商品的当前价，并写入改价历史留痕（2026-12-24 审查加固）：
   * - 按整单实付金额（扣个人杂项、运费、包装费）把满减/优惠券比例分摊到每行；
   * - 接入 5 倍离谱防呆闸（`evaluatePriceGate`），超限拦截并标为 `BLOCKED` 返回给采购助手报警；
   * - 采购商品 SKU 按 `baseUnitCost × sku.purchaseToBaseRatio` 加权换算并同走 5 倍防呆闸；
   * - 原料更新与历史写入尽量同事务原子提交，单原料失败不回滚已完成的入库。
   */
  private async syncPricesFromPurchaseRecords(
    list: Pick<
      PurchaseList,
      'id' | 'paidAmount' | 'personalAmount' | 'shippingFee' | 'packagingFee'
    >,
    records: PurchaseRecord[],
    operatorId: string | null,
  ): Promise<ReplenishmentPriceChangeSummary[]> {
    if (!records || records.length === 0) return [];
    if (!this.prisma?.ingredient?.findMany) return [];

    const listId = list.id;
    const ingredientIds = Array.from(
      new Set(
        records
          .map((r) => r.ingredientId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (ingredientIds.length === 0) return [];

    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: { in: ingredientIds } },
      select: {
        id: true,
        name: true,
        type: true,
        purchaseUnit: true,
        purchaseToBaseRatio: true,
        currentPricePerPurchaseUnit: true,
      },
    });
    const byId = new Map(ingredients.map((item) => [item.id, item]));

    // 整单满减/优惠券按「全单商品总原价（店里原料 + 个人私买）」同比例分摊到各采购行，
    // 避免含个人商品时把整单满减全部算到店里原料头上导致参考价虚低。
    const rawRecordsSubtotal = records.reduce(
      (sum, r) => sum + Math.max(0, Number(r.actualCost ?? 0)),
      0,
    );
    const paidAmount = toNumberOrNull(list.paidAmount);
    let costFactor = 1;
    if (paidAmount !== null && paidAmount > 0 && rawRecordsSubtotal > 0) {
      const personal = Math.max(0, toNumberOrNull(list.personalAmount) ?? 0);
      const shipping = Math.max(0, toNumberOrNull(list.shippingFee) ?? 0);
      const packaging = Math.max(0, toNumberOrNull(list.packagingFee) ?? 0);
      const totalGoodsPaid = paidAmount - shipping - packaging;
      const allGoodsSubtotal = rawRecordsSubtotal + personal;
      if (
        totalGoodsPaid > 0 &&
        allGoodsSubtotal > 0 &&
        Math.abs(totalGoodsPaid - allGoodsSubtotal) >= 0.01
      ) {
        costFactor = totalGoodsPaid / allGoodsSubtotal;
      }
    }

    // 按 ingredientId 与 procurementSkuId 分别汇总实付金额与基准数量（多行同品加权平均）
    const accum = new Map<
      string,
      {
        totalCost: number;
        totalBaseQty: number;
        lastRecordId: string;
        lastSkuId: string | null;
      }
    >();
    const skuAccum = new Map<
      string,
      {
        ingredientId: string;
        totalCost: number;
        totalBaseQty: number;
        lastRecordId: string;
      }
    >();

    for (const record of records) {
      const ing = byId.get(record.ingredientId);
      if (!ing) continue;
      const rawCost = Number(record.actualCost ?? 0);
      if (!Number.isFinite(rawCost) || rawCost <= 0) continue;
      const effectiveCost = rawCost * costFactor;

      const baseQty = resolvePurchaseRecordBaseQuantity(
        {
          actualQuantity: record.actualQuantity,
          actualBaseQuantity: record.actualBaseQuantity,
        },
        {
          purchaseToBaseRatio: ing.purchaseToBaseRatio,
          type: ing.type,
        },
      );
      if (!baseQty || !Number.isFinite(baseQty) || baseQty <= 0) continue;

      const prev = accum.get(ing.id);
      if (prev) {
        prev.totalCost += effectiveCost;
        prev.totalBaseQty += baseQty;
        prev.lastRecordId = record.id;
        prev.lastSkuId = record.procurementSkuId ?? prev.lastSkuId;
      } else {
        accum.set(ing.id, {
          totalCost: effectiveCost,
          totalBaseQty: baseQty,
          lastRecordId: record.id,
          lastSkuId: record.procurementSkuId ?? null,
        });
      }

      if (record.procurementSkuId) {
        const prevSku = skuAccum.get(record.procurementSkuId);
        if (prevSku) {
          prevSku.totalCost += effectiveCost;
          prevSku.totalBaseQty += baseQty;
          prevSku.lastRecordId = record.id;
        } else {
          skuAccum.set(record.procurementSkuId, {
            ingredientId: ing.id,
            totalCost: effectiveCost,
            totalBaseQty: baseQty,
            lastRecordId: record.id,
          });
        }
      }
    }

    const changes: ReplenishmentPriceChangeSummary[] = [];

    for (const [ingredientId, data] of accum.entries()) {
      const ing = byId.get(ingredientId);
      if (!ing) continue;

      const ratio =
        Number.isFinite(Number(ing.purchaseToBaseRatio)) &&
        Number(ing.purchaseToBaseRatio) > 0
          ? Number(ing.purchaseToBaseRatio)
          : 1;
      const baseUnitCost = data.totalCost / data.totalBaseQty;
      const nextPrice = Number((baseUnitCost * ratio).toFixed(6));
      const oldPrice = Number(
        Number(ing.currentPricePerPurchaseUnit ?? 0).toFixed(6),
      );

      if (!Number.isFinite(nextPrice) || nextPrice <= 0) continue;
      if (Math.abs(nextPrice - oldPrice) < 1e-6) continue;

      const changePct =
        oldPrice > 0
          ? Number((((nextPrice - oldPrice) / oldPrice) * 100).toFixed(2))
          : null;

      // 5 倍防呆闸：防止单位/数量录错把对外售价拉爆
      const gate = evaluatePriceGate({
        proposedPrice: nextPrice,
        anchorPrice: oldPrice > 0 ? oldPrice : null,
        thresholdRate: Number.POSITIVE_INFINITY,
        hardLimitMultiple: DEFAULT_HARD_LIMIT_MULTIPLE,
      });
      if (gate.action === 'REJECT') {
        this.logger.warn(
          `[ReplenishmentService] 到货自动调价被 5 倍防呆闸拦截 ingredientId=${ingredientId} (${ing.name}): ${gate.reason}`,
        );
        changes.push({
          ingredientId,
          ingredientName: ing.name,
          purchaseUnit: ing.purchaseUnit ?? null,
          oldPrice: formatDisplayPrice(oldPrice),
          newPrice: formatDisplayPrice(nextPrice),
          changePct,
          status: 'BLOCKED',
          reason: gate.reason,
        });
        continue;
      }

      try {
        const note = `${REPLENISHMENT_PRICE_SYNC_NOTE_PREFIX}（补货单 ${listId.slice(0, 8)}）`;
        const applyWrite = async (client: any) => {
          await client.ingredient.update({
            where: { id: ingredientId },
            data: { currentPricePerPurchaseUnit: nextPrice },
          });
          if (this.costHistory) {
            await this.costHistory.record({
              ingredientId,
              oldCost: oldPrice > 0 ? oldPrice : null,
              newCost: nextPrice,
              source: 'REIMBURSEMENT',
              procurementSkuId: data.lastSkuId,
              purchaseRecordId: data.lastRecordId,
              operatorId,
              note,
              tx: client === this.prisma ? undefined : client,
            });
          } else if (client.ingredientPriceHistory?.create) {
            await client.ingredientPriceHistory.create({
              data: {
                ingredientId,
                oldCostPerBaseUnit: oldPrice > 0 ? oldPrice : null,
                newCostPerBaseUnit: nextPrice,
                source: 'REIMBURSEMENT',
                procurementSkuId: data.lastSkuId,
                purchaseRecordId: data.lastRecordId,
                operatorId,
                note,
              },
            });
          }
        };

        if (typeof (this.prisma as any).$transaction === 'function') {
          await this.prisma.$transaction(async (tx) => applyWrite(tx));
        } else {
          await applyWrite(this.prisma);
        }

        changes.push({
          ingredientId,
          ingredientName: ing.name,
          purchaseUnit: ing.purchaseUnit ?? null,
          oldPrice: formatDisplayPrice(oldPrice),
          newPrice: formatDisplayPrice(nextPrice),
          changePct,
          status: 'APPLIED',
        });
      } catch (error) {
        this.logger.warn(
          `[ReplenishmentService] 到货自动同步原料参考价失败 ingredientId=${ingredientId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    // 绑定采购商品 SKU 时，按加权基准单价 × SKU 换算比同步，并同走 5 倍防呆闸
    for (const [skuId, skuData] of skuAccum.entries()) {
      if (!this.prisma?.procurementSku?.findUnique) continue;

      try {
        const sku = await this.prisma.procurementSku.findUnique({
          where: { id: skuId },
          select: {
            id: true,
            currentPurchasePrice: true,
            purchaseToBaseRatio: true,
          },
        });
        if (!sku) continue;
        const skuRatio =
          Number.isFinite(Number(sku.purchaseToBaseRatio)) &&
          Number(sku.purchaseToBaseRatio) > 0
            ? Number(sku.purchaseToBaseRatio)
            : 1;
        const nextSkuPrice = round2(
          (skuData.totalCost / skuData.totalBaseQty) * skuRatio,
        );
        const oldSkuPrice =
          sku.currentPurchasePrice != null
            ? round2(Number(sku.currentPurchasePrice))
            : null;
        if (!Number.isFinite(nextSkuPrice) || nextSkuPrice <= 0) continue;
        if (oldSkuPrice !== null && Math.abs(nextSkuPrice - oldSkuPrice) < 0.01) {
          continue;
        }
        const skuGate = evaluatePriceGate({
          proposedPrice: nextSkuPrice,
          anchorPrice: oldSkuPrice && oldSkuPrice > 0 ? oldSkuPrice : null,
          thresholdRate: Number.POSITIVE_INFINITY,
          hardLimitMultiple: DEFAULT_HARD_LIMIT_MULTIPLE,
        });
        if (skuGate.action === 'REJECT') {
          this.logger.warn(
            `[ReplenishmentService] 到货同步采购商品价被 5 倍防呆闸拦截 skuId=${skuId}: ${skuGate.reason}`,
          );
          continue;
        }

        const skuNote = `${REPLENISHMENT_PRICE_SYNC_NOTE_PREFIX}（补货单 ${listId.slice(0, 8)}）`;
        const applySkuWrite = async (client: any) => {
          await client.procurementSku.update({
            where: { id: sku.id },
            data: { currentPurchasePrice: nextSkuPrice },
          });
          if (client.procurementSkuPriceHistory?.create) {
            await client.procurementSkuPriceHistory.create({
              data: {
                procurementSkuId: sku.id,
                ingredientId: skuData.ingredientId,
                oldPrice: oldSkuPrice,
                newPrice: nextSkuPrice,
                source: 'REIMBURSEMENT',
                purchaseRecordId: skuData.lastRecordId,
                operatorId,
                note: skuNote,
              },
            });
          }
        };
        if (typeof (this.prisma as any).$transaction === 'function') {
          await this.prisma.$transaction(async (tx) => applySkuWrite(tx));
        } else {
          await applySkuWrite(this.prisma);
        }
      } catch (error) {
        this.logger.warn(
          `[ReplenishmentService] 到货同步采购商品价失败 skuId=${skuId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return changes;
  }

  /**
   * 撤销到货时，若该补货单到货时自动同步过参考价且当前档案价尚未被后续操作覆盖，则自动回退到同步前价格。
   */
  private async rollbackPricesForRevokedArrival(
    listId: string,
    records: PurchaseRecord[],
    operatorId: string | null,
  ): Promise<void> {
    const recordIds = records.map((r) => r.id).filter(Boolean);
    if (recordIds.length === 0) return;

    try {
      if ((this.prisma as any)?.ingredientPriceHistory?.findMany) {
        const histories = await (
          this.prisma as any
        ).ingredientPriceHistory.findMany({
          where: {
            purchaseRecordId: { in: recordIds },
            note: { startsWith: REPLENISHMENT_PRICE_SYNC_NOTE_PREFIX },
          },
          orderBy: { createdAt: 'desc' },
        });
        const seenIngredients = new Set<string>();
        for (const row of histories) {
          if (seenIngredients.has(row.ingredientId)) continue;
          seenIngredients.add(row.ingredientId);
          const oldCost = Number(row.oldCostPerBaseUnit ?? 0);
          const syncedCost = Number(row.newCostPerBaseUnit ?? 0);
          if (!(oldCost > 0) || !(syncedCost > 0)) continue;

          const current = await this.prisma.ingredient.findUnique({
            where: { id: row.ingredientId },
            select: { currentPricePerPurchaseUnit: true },
          });
          const currentPrice = Number(current?.currentPricePerPurchaseUnit ?? 0);
          if (Math.abs(currentPrice - syncedCost) > 1e-6) continue;

          // 仅当本次到货同步记录仍是该原料最新一条改价历史时才自动回退，防止误撤后续其他采购单/人工改价
          if (typeof (this.prisma as any).ingredientPriceHistory?.findFirst === 'function') {
            const latest = await (this.prisma as any).ingredientPriceHistory.findFirst({
              where: { ingredientId: row.ingredientId },
              orderBy: { createdAt: 'desc' },
              select: { id: true },
            });
            if (latest && latest.id !== row.id) continue;
          }

          const rollbackNote = `补货撤销到货自动回退参考价（补货单 ${listId.slice(0, 8)}）`;
          const applyIngRollback = async (client: any) => {
            await client.ingredient.update({
              where: { id: row.ingredientId },
              data: { currentPricePerPurchaseUnit: oldCost },
            });
            if (this.costHistory) {
              await this.costHistory.record({
                ingredientId: row.ingredientId,
                oldCost: syncedCost,
                newCost: oldCost,
                source: 'MANUAL',
                procurementSkuId: row.procurementSkuId ?? null,
                purchaseRecordId: row.purchaseRecordId ?? null,
                operatorId,
                note: rollbackNote,
                tx: client === this.prisma ? undefined : client,
              });
            } else if (client.ingredientPriceHistory?.create) {
              await client.ingredientPriceHistory.create({
                data: {
                  ingredientId: row.ingredientId,
                  oldCostPerBaseUnit: syncedCost,
                  newCostPerBaseUnit: oldCost,
                  source: 'MANUAL',
                  procurementSkuId: row.procurementSkuId ?? null,
                  purchaseRecordId: row.purchaseRecordId ?? null,
                  operatorId,
                  note: rollbackNote,
                },
              });
            }
          };
          if (typeof (this.prisma as any).$transaction === 'function') {
            await this.prisma.$transaction(async (tx) => applyIngRollback(tx));
          } else {
            await applyIngRollback(this.prisma);
          }
        }
      }

      if ((this.prisma as any)?.procurementSkuPriceHistory?.findMany) {
        const skuHistories = await (
          this.prisma as any
        ).procurementSkuPriceHistory.findMany({
          where: {
            purchaseRecordId: { in: recordIds },
            note: { startsWith: REPLENISHMENT_PRICE_SYNC_NOTE_PREFIX },
          },
          orderBy: { createdAt: 'desc' },
        });
        const seenSkus = new Set<string>();
        for (const row of skuHistories) {
          if (seenSkus.has(row.procurementSkuId)) continue;
          seenSkus.add(row.procurementSkuId);
          const oldPrice = Number(row.oldPrice ?? 0);
          const syncedPrice = Number(row.newPrice ?? 0);
          if (!(oldPrice > 0) || !(syncedPrice > 0)) continue;

          const sku = await this.prisma.procurementSku.findUnique({
            where: { id: row.procurementSkuId },
            select: { currentPurchasePrice: true },
          });
          if (Math.abs(Number(sku?.currentPurchasePrice ?? 0) - syncedPrice) >= 0.005) {
            continue;
          }
          if (typeof (this.prisma as any).procurementSkuPriceHistory?.findFirst === 'function') {
            const latestSku = await (this.prisma as any).procurementSkuPriceHistory.findFirst({
              where: { procurementSkuId: row.procurementSkuId },
              orderBy: { createdAt: 'desc' },
              select: { id: true },
            });
            if (latestSku && latestSku.id !== row.id) continue;
          }

          const applySkuRollback = async (client: any) => {
            await client.procurementSku.update({
              where: { id: row.procurementSkuId },
              data: { currentPurchasePrice: oldPrice },
            });
            if (client.procurementSkuPriceHistory?.create) {
              await client.procurementSkuPriceHistory.create({
                data: {
                  procurementSkuId: row.procurementSkuId,
                  ingredientId: row.ingredientId,
                  oldPrice: syncedPrice,
                  newPrice: oldPrice,
                  source: 'ROLLBACK',
                  purchaseRecordId: row.purchaseRecordId ?? null,
                  rollbackFromHistoryId: row.id,
                  operatorId,
                  note: `补货撤销到货自动回退商品价（补货单 ${listId.slice(0, 8)}）`,
                },
              });
            }
          };
          if (typeof (this.prisma as any).$transaction === 'function') {
            await this.prisma.$transaction(async (tx) => applySkuRollback(tx));
          } else {
            await applySkuRollback(this.prisma);
          }
        }
      }
    } catch (error) {
      this.logger.warn(
        `[ReplenishmentService] 撤销到货回退参考价失败 listId=${listId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * 保存后改明细：只允许在途、未报销；改完重算订单级金额。
   * 已到货要先撤销到货；已关联报销单不能再改。
   */
  async updateRecord(
    listId: string,
    dto: UpdateReplenishmentRecordDto,
    userId: string,
    role: string,
  ): Promise<PurchaseList> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list || list.isDraft) {
      throw new NotFoundException('补货记录不存在');
    }
    if (list.voidedAt) {
      throw new BadRequestException('补货记录已作废');
    }
    this.assertCanOperate(list, userId, role);
    if (list.reimbursementId) {
      throw new BadRequestException('已关联报销单，不能修改');
    }
    if (list.arrivedAt) {
      throw new BadRequestException('已到货，请先撤销到货再修改');
    }

    const items = await this.prisma.purchaseItem.findMany({
      where: { purchaseListId: listId },
    });
    const records = await this.prisma.purchaseRecord.findMany({
      where: { purchaseListId: listId },
      orderBy: { createdAt: 'asc' },
    });

    for (const input of dto.items ?? []) {
      const item = items.find((row) => row.id === input.itemId);
      if (!item) {
        throw new BadRequestException('补货明细不存在，请刷新后重试');
      }
      const quantity = Number(input.quantity);
      const unitPrice = Number(input.unitPrice);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new BadRequestException(
          `「${item.ingredientName || item.ingredientId}」数量必须大于 0`,
        );
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new BadRequestException(
          `「${item.ingredientName || item.ingredientId}」单价不能小于 0`,
        );
      }

      const record = records.find((row) => row.purchaseItemId === item.id);
      if (!record) {
        throw new BadRequestException(
          `「${item.ingredientName || item.ingredientId}」没有采购记录，不能修改`,
        );
      }

      const unit = String(input.unit || item.quantityUnit || '').trim();

      /**
       * 换算口径（2026-11-11）：
       *
       * 单位写了「克/公斤」这类计量单位 → 数量就是按它称的重量，直接用它的换算；
       * 单位是件数（袋/盒/箱…）→ 必须用**商品自己的倍数**。
       * 以前这里用 `record.actualPackageSize` 兜底，而那个字段在识别导入的记录里
       * 存的是整条链的倍数、在手工记录里存的是单件规格 —— 两套语义混用一个字段，
       * 把单位改成「箱」时会把"每件 500 克"当成"每箱 500 克"，静默差 N 倍。
       */
      const weightRatio = weightUnitToBaseRatio(unit);
      const sku = item.procurementSkuId
        ? await this.prisma.procurementSku.findUnique({
            where: { id: item.procurementSkuId },
            select: { purchaseUnit: true, purchaseToBaseRatio: true },
          })
        : null;

      /**
       * 挂了商品的行，一律按商品单位说话（2026-11-11 终审修）。
       *
       * 以前这里对「克/公斤」直接放行：一条按"箱"买的记录被改成"1 克"，
       * 就真的按 1 克入账 —— 三条入账路径里唯一不拦、静默错的一条。
       * 散称想按斤/克记，就挂一个按斤/克卖的商品，而不是在商品行上换口径。
       */
      if (sku?.purchaseUnit) {
        const unitCheck = checkQuantityUnitMatches({
          lineUnit: unit,
          skuPurchaseUnit: sku.purchaseUnit,
        });
        if (!unitCheck.ok) {
          throw new BadRequestException(
            describeQuantityUnitMismatch({
              lineName: item.ingredientName || item.ingredientId,
              lineUnit: unit,
              skuPurchaseUnit: sku.purchaseUnit,
            }),
          );
        }
      }

      const packageSize =
        weightRatio ??
        (sku?.purchaseToBaseRatio && Number(sku.purchaseToBaseRatio) > 0
          ? Number(sku.purchaseToBaseRatio)
          : Number(record.actualPackageSize ?? 1) || 1);
      const baseQuantity = quantity * packageSize;
      const amount = round2(quantity * unitPrice);

      await this.prisma.purchaseItem.update({
        where: { id: item.id },
        data: {
          quantityNeeded: quantity,
          quantityUnit: unit,
          estimatedCost: amount,
        },
      });
      await this.prisma.purchaseRecord.update({
        where: { id: record.id },
        data: {
          actualQuantity: quantity,
          actualPackageCount: quantity,
          actualPackageSize: packageSize,
          actualPackageUnit: unit,
          actualBaseQuantity: baseQuantity,
          actualBaseUnit: record.actualBaseUnit || 'G',
          actualCost: amount,
        },
      });

      item.quantityNeeded = quantity;
      item.quantityUnit = unit;
      (item as any).estimatedCost = amount;
    }

    // repository.save 会按 list.items 重新 upsert 明细；
    // 必须用刚写进库的值刷新，否则会把旧数量/旧单价盖回去（2026-11-10 审核 C2）。
    const refreshedItems = await this.prisma.purchaseItem.findMany({
      where: { purchaseListId: listId },
      orderBy: { createdAt: 'asc' },
    });
    list.items = refreshedItems.map((row) => PurchaseItem.fromPrisma(row));
    list.itemCount = list.items.length;

    const itemTotal = round2(
      refreshedItems.reduce(
        (sum, item) => sum + Number(item.estimatedCost ?? 0),
        0,
      ),
    );
    const paidAmount = round2(
      dto.paidAmount ?? Number(list.paidAmount ?? 0),
    );
    const shippingFee = round2(
      dto.shippingFee ?? Number(list.shippingFee ?? 0),
    );
    const packagingFee = round2(
      dto.packagingFee ?? Number(list.packagingFee ?? 0),
    );
    if (paidAmount <= 0) {
      throw new BadRequestException('订单实付必须大于 0');
    }
    if (shippingFee < 0 || packagingFee < 0) {
      throw new BadRequestException('运费/包装费不能为负数');
    }
    const personalAmount = round2(Number(list.personalAmount ?? 0));
    const subtotalAmount = round2(itemTotal + personalAmount);
    const reimbursementAmount = round2(paidAmount - personalAmount);
    if (reimbursementAmount < 0) {
      throw new BadRequestException('个人商品金额不能大于订单实付');
    }

    list.subtotalAmount = subtotalAmount;
    list.shippingFee = shippingFee;
    list.packagingFee = packagingFee;
    list.paidAmount = paidAmount;
    list.discountAmount = round2(
      subtotalAmount + shippingFee + packagingFee - paidAmount,
    );
    list.reimbursementAmount = reimbursementAmount;
    list.totalEstimatedCost = itemTotal;
    list.updatedById = userId;
    list.updatedAt = new Date();

    return this.purchaseListRepository.save(list);
  }

  /**
   * 保存前查同一订单号是否已经记过（只查已保存、未作废的补货记录）。
   * 图片指纹只能拦同一张图；同一订单的两页截图指纹不同，要靠订单号提醒。
   */
  async findDuplicateOrder(params: {
    orderNo: string;
    channel?: string | null;
    excludeId?: string | null;
  }): Promise<{
    id: string;
    channel: string | null;
    orderPlacedAt: Date | null;
    paidAmount: number | null;
  } | null> {
    const orderNo = String(params.orderNo ?? '').trim();
    if (!orderNo) return null;
    const row = await this.prisma.purchaseList.findFirst({
      where: {
        kind: 'STOCK_REPLENISHMENT' as any,
        isDraft: false,
        voidedAt: null,
        orderNo,
        ...(params.channel ? { channel: params.channel } : {}),
        ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
      },
      select: {
        id: true,
        channel: true,
        orderPlacedAt: true,
        paidAmount: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return null;
    return {
      id: row.id,
      channel: row.channel ?? null,
      orderPlacedAt: row.orderPlacedAt ?? null,
      paidAmount:
        row.paidAmount === null || row.paidAmount === undefined
          ? null
          : Number(row.paidAmount),
    };
  }

  /**
   * 手填兜底：给草稿挂一条没有截图的识别记录，核对页就能手动加行。
   * AI 不可用/配额用完时走这里，不阻断记账。
   */
  async createManualImport(
    listId: string,
    userId: string,
    role: string,
  ): Promise<{ id: string }> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list || !list.isDraft) {
      throw new NotFoundException('补货草稿不存在');
    }
    this.assertCanOperate(list, userId, role);

    const existing = await this.prisma.purchaseOrderImport.count({
      where: {
        purchaseListId: listId,
        status: { not: 'DISCARDED' },
      },
    });
    if (existing > 0) {
      throw new BadRequestException('这笔草稿已经有识别记录，直接编辑即可');
    }

    const row = await this.prisma.purchaseOrderImport.create({
      data: {
        purchaseListId: listId,
        uploadedById: userId,
        channel: null,
        orderTime: new Date(),
        imageUrls: [],
        imageKeys: [],
        imageHash: `manual:${randomUUID()}`,
        status: 'DRAFT',
        pageType: 'unknown',
        rawResult: { manual: true },
        incomplete: false,
      },
    });
    return { id: row.id };
  }

  /**
   * 删掉保存后的一项（在途、未报销）。删完至少还要剩一项；
   * 整笔都不要了走作废，避免出现 0 项但仍有实付的记录。
   */
  async deleteRecordItem(
    listId: string,
    itemId: string,
    userId: string,
    role: string,
  ): Promise<PurchaseList> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list || list.isDraft) {
      throw new NotFoundException('补货记录不存在');
    }
    if (list.voidedAt) {
      throw new BadRequestException('补货记录已作废');
    }
    this.assertCanOperate(list, userId, role);
    if (list.reimbursementId) {
      throw new BadRequestException('已关联报销单，不能删除');
    }
    if (list.arrivedAt) {
      throw new BadRequestException('已到货，请先撤销到货再删除');
    }

    const items = await this.prisma.purchaseItem.findMany({
      where: { purchaseListId: listId },
      orderBy: { createdAt: 'asc' },
    });
    const target = items.find((item) => item.id === itemId);
    if (!target) {
      throw new NotFoundException('补货明细不存在');
    }
    if (items.length <= 1) {
      throw new BadRequestException(
        '只剩这一项了；整笔不要了请用作废，不要逐项删空',
      );
    }

    await this.prisma.purchaseRecord.deleteMany({
      where: { purchaseItemId: itemId },
    });
    await this.prisma.purchaseItem.delete({ where: { id: itemId } });

    const remaining = await this.prisma.purchaseItem.findMany({
      where: { purchaseListId: listId },
      orderBy: { createdAt: 'asc' },
    });
    list.items = remaining.map((row) => PurchaseItem.fromPrisma(row));
    list.itemCount = list.items.length;
    const itemTotal = round2(
      remaining.reduce(
        (sum, item) => sum + Number(item.estimatedCost ?? 0),
        0,
      ),
    );
    const personalAmount = round2(Number(list.personalAmount ?? 0));
    const shippingFee = round2(Number(list.shippingFee ?? 0));
    const packagingFee = round2(Number(list.packagingFee ?? 0));
    const paidAmount = round2(Number(list.paidAmount ?? 0));
    list.totalEstimatedCost = itemTotal;
    list.subtotalAmount = round2(itemTotal + personalAmount);
    list.reimbursementAmount = round2(paidAmount - personalAmount);
    list.discountAmount = round2(
      list.subtotalAmount + shippingFee + packagingFee - paidAmount,
    );
    list.updatedById = userId;
    list.updatedAt = new Date();
    return this.purchaseListRepository.save(list);
  }

  /**
   * 撤销到货：把已入账的补货记录退回在途。
   * 未报销、且这批货没有被下游用掉时才允许；用负数冲销流水，不删历史。
   */
  async revokeArrival(
    listId: string,
    userId: string,
    role: string,
  ): Promise<PurchaseList> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list || list.isDraft) {
      throw new NotFoundException('补货记录不存在');
    }
    if (list.voidedAt) {
      throw new BadRequestException('补货记录已作废');
    }
    this.assertCanOperate(list, userId, role);
    if (list.reimbursementId) {
      throw new BadRequestException('已关联报销单，不能撤销到货');
    }
    if (!list.arrivedAt) {
      return list;
    }

    const records =
      await this.purchaseRecordRepository.findByPurchaseListId(listId);
    const inboundByIngredient = new Map<string, number>();
    for (const record of records) {
      const quantity = Number(record.actualBaseQuantity ?? 0);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        continue;
      }
      inboundByIngredient.set(
        record.ingredientId,
        (inboundByIngredient.get(record.ingredientId) ?? 0) + quantity,
      );
    }
    for (const [ingredientId, quantity] of inboundByIngredient) {
      const balance =
        await this.inventoryService.getBalanceByIngredient(ingredientId);
      if (balance < quantity) {
        throw new BadRequestException(
          '这批货已经用掉，不能撤销到货；如有差异请走盘点调整',
        );
      }
    }

    await this.inventoryService.reversePurchaseRecordInboundsForPurchaseList(
      records,
    );
    await this.rollbackPricesForRevokedArrival(listId, records, userId);
    list.arrivedAt = null;
    list.arrivedById = null;
    list.updatedById = userId;
    list.updatedAt = new Date();
    return this.purchaseListRepository.save(list);
  }

  /**
   * 作废（下单后取消/退款）。
   * 只允许在途、未报销；已到货先撤销到货，再到货后的库存回滚交给后续能力。
   */
  async voidRecord(
    listId: string,
    userId: string,
    role: string,
  ): Promise<PurchaseList> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list || list.isDraft) {
      throw new NotFoundException('补货记录不存在');
    }
    this.assertCanOperate(list, userId, role);
    if (list.arrivedAt) {
      throw new BadRequestException('已到货，请先撤销到货再作废');
    }
    if (list.reimbursementId) {
      throw new BadRequestException('已关联报销单，不能作废');
    }
    if (list.voidedAt) {
      return list;
    }

    list.voidedAt = new Date();
    list.voidedById = userId;
    list.updatedById = userId;
    list.updatedAt = new Date();
    return this.purchaseListRepository.save(list);
  }

  /**
   * 补货记录列表（全局可读，便于所有人看到在途）。
   * 到货/报销是两个独立维度，筛选也分开。
   */
  async listRecords(
    params: ListReplenishmentRecordsParams,
    _userId: string,
    _role: string,
  ): Promise<{ list: any[]; total: number }> {
    const page = Math.max(1, Number(params.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(params.pageSize) || 20));
    const where: any = {
      kind: 'STOCK_REPLENISHMENT',
      isDraft: false,
      // 老的计划式补货单没有实付金额；新记录一定有，用它把两代数据分开。
      paidAmount: { not: null },
    };
    if (params.voidedOnly) {
      where.voidedAt = { not: null };
    } else if (!params.includeVoided) {
      where.voidedAt = null;
    }
    if (params.arrival === 'IN_TRANSIT') {
      where.arrivedAt = null;
    } else if (params.arrival === 'ARRIVED') {
      where.arrivedAt = { not: null };
    }
    if (params.claim === 'UNSUBMITTED') {
      where.reimbursementId = null;
    } else if (params.claim === 'SUBMITTED') {
      where.reimbursementId = { not: null };
    } else if (params.claim === 'REIMBURSED') {
      where.reimbursement = { is: { status: 'REIMBURSED' } };
    }

    const [rows, total] = await Promise.all([
      this.prisma.purchaseList.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          records: { select: { id: true, actualCost: true } },
          reimbursement: {
            select: { id: true, status: true, claimNumber: true },
          },
        },
      }),
      this.prisma.purchaseList.count({ where }),
    ]);

    return {
      list: rows.map((row) => ({
        id: row.id,
        createdById: row.createdById,
        channel: row.channel,
        orderNo: row.orderNo,
        orderPlacedAt: row.orderPlacedAt,
        expectedDeliveryAt: row.expectedDeliveryAt,
        arrivedAt: row.arrivedAt,
        voidedAt: row.voidedAt,
        itemCount: row.itemCount,
        recordsCount: row.records.length,
        paidAmount: toNumberOrNull(row.paidAmount),
        personalAmount: toNumberOrNull(row.personalAmount),
        reimbursementAmount: toNumberOrNull(row.reimbursementAmount),
        reimbursementId: row.reimbursementId,
        reimbursementStatus: row.reimbursement?.status ?? null,
        claimNumber: row.reimbursement?.claimNumber ?? null,
        createdAt: row.createdAt,
      })),
      total,
    };
  }

  async getRecord(listId: string): Promise<any> {
    const list = await this.purchaseListRepository.findById(listId);
    if (!list || list.isDraft) {
      throw new NotFoundException('补货记录不存在');
    }

    const [records, imports, reimbursement, createdBy] = await Promise.all([
      this.purchaseRecordRepository.findByPurchaseListId(listId),
      this.purchaseOrderImportService.listByPurchaseList(listId),
      list.reimbursementId
        ? this.prisma.reimbursement.findUnique({
            where: { id: list.reimbursementId },
            select: { id: true, claimNumber: true, status: true },
          })
        : Promise.resolve(null),
      this.prisma.user.findUnique({
        where: { id: list.createdById },
        select: { id: true, nickname: true },
      }),
    ]);

    return {
      ...list,
      records,
      imports,
      reimbursement,
      createdBy,
    };
  }

  private async normalizeChannelName(rawChannel: string): Promise<string> {
    const trimmed = String(rawChannel || '').trim();
    if (!trimmed) return '盒马鲜生';
    try {
      const optionDelegate = (this.prisma as any)?.platformOptionItem;
      if (!optionDelegate || typeof optionDelegate.findMany !== 'function') {
        return trimmed;
      }
      const items = await optionDelegate.findMany({
        where: { setId: PURCHASE_CHANNEL_SET },
        select: { code: true, label: true, enabled: true, extra: true },
      });
      if (!Array.isArray(items) || items.length === 0) {
        return trimmed;
      }
      const enabled = toChannelOptions(items.filter((item: any) => item.enabled));
      const known = new Set<string>(items.map((item: any) => String(item.code)));
      return resolveChannelCode(trimmed, enabled, known) || trimmed;
    } catch {
      return trimmed;
    }
  }

  private assertCanOperate(
    list: PurchaseList,
    userId: string,
    role: string,
  ): void {
    if (role !== 'ADMIN' && list.createdById !== userId) {
      throw new ForbiddenException('只能操作自己创建的补货记录');
    }
  }

  private defaultExpectedDeliveryAt(
    channel: string | null,
    orderPlacedAt: Date | null,
  ): Date | null {
    if (!orderPlacedAt) {
      return null;
    }
    const text = String(channel ?? '');
    const days = /盒马|沃尔玛|山姆/.test(text)
      ? 1
      : /淘宝|天猫/.test(text)
        ? 3
        : /iherb|跨境/i.test(text)
          ? 14
          : 3;
    const date = new Date(orderPlacedAt);
    date.setDate(date.getDate() + days);
    return date;
  }

  private async createItemForLine(
    listId: string,
    line: any,
    channel: string | null,
  ): Promise<{ id: string }> {
    const quantity = toNumberOrNull(line.qty);
    const amount = toNumberOrNull(line.lineTotal);
    const unit = String(line.unit ?? '').trim();
    if (quantity === null || quantity <= 0) {
      throw new BadRequestException(
        `「${line.rawName}」缺少购买数量，不能保存`,
      );
    }
    if (amount === null) {
      throw new BadRequestException(`「${line.rawName}」没有金额，不能保存`);
    }

    if (!line.procurementSkuId) {
      if (!line.ingredientId) {
        throw new BadRequestException(
          `「${line.rawName}」缺少采购商品，请先新建商品`,
        );
      }
      const ingredient = await this.prisma.ingredient.findUnique({
        where: { id: line.ingredientId },
        select: {
          id: true,
          name: true,
          type: true,
          baseUnit: true,
          purchaseUnit: true,
          purchaseToBaseRatio: true,
          unitDisplayLabel: true,
          purchaseChannel: true,
          productModel: true,
          properties: true,
        },
      });
      if (!ingredient || !isSingleLayerIngredientType(ingredient.type)) {
        throw new BadRequestException(
          `「${line.rawName}」缺少采购商品，请先新建商品`,
        );
      }

      const displayUnit =
        ingredient.unitDisplayLabel ||
        String((ingredient.properties as any)?.display_unit ?? '').trim() ||
        null;
      const resolved = resolveSingleLayerLineUnitAndRatio({
        lineName: line.rawName,
        lineUnit: unit,
        purchaseUnit: ingredient.purchaseUnit,
        purchaseToBaseRatio: toNumberOrNull(ingredient.purchaseToBaseRatio),
        baseUnit: ingredient.baseUnit,
        displayUnit,
      });
      if (!resolved.ok) {
        throw new BadRequestException(resolved.message);
      }

      return this.prisma.purchaseItem.create({
        data: {
          purchaseListId: listId,
          ingredientId: ingredient.id,
          procurementSkuId: null,
          procurementSkuName: null,
          ingredientName: ingredient.name,
          type: ingredient.type,
          quantityNeeded: quantity,
          quantityUnit: resolved.unit,
          estimatedCost: amount,
          purchaseChannel: channel ?? ingredient.purchaseChannel,
          productModel: line.spec ?? ingredient.productModel,
          displayUnit: resolved.unit,
        },
      });
    }

    const sku = await this.prisma.procurementSku.findUnique({
      where: { id: line.procurementSkuId },
      select: {
        id: true,
        name: true,
        productModel: true,
        purchaseChannel: true,
        purchaseUnit: true,
        ingredient: {
          select: {
            id: true,
            name: true,
            type: true,
            baseUnit: true,
            unitDisplayLabel: true,
            purchaseChannel: true,
          },
        },
      },
    });
    if (!sku) {
      throw new BadRequestException(
        `「${line.rawName}」的采购商品不存在，请重新选择`,
      );
    }

    /**
     * 单位门禁（2026-11-11，与生成采购记录、到货入库同一口径）。
     *
     * 散称商品可以按斤/克卖，但这行写的单位必须就是商品的单位：
     * 「3 斤」挂到「500g/袋」上，克数只能靠猜，宁可拦住让人改单位或换商品。
     */
    const unitCheck = checkQuantityUnitMatches({
      lineUnit: unit,
      skuPurchaseUnit: sku.purchaseUnit,
    });
    if (!unitCheck.ok) {
      throw new BadRequestException(
        describeQuantityUnitMismatch({
          lineName: line.rawName,
          lineUnit: unit,
          skuPurchaseUnit: String(sku.purchaseUnit),
        }),
      );
    }

    return this.prisma.purchaseItem.create({
      data: {
        purchaseListId: listId,
        ingredientId: sku.ingredient.id,
        procurementSkuId: sku.id,
        procurementSkuName: sku.name,
        ingredientName: sku.ingredient.name,
        type: sku.ingredient.type,
        quantityNeeded: quantity,
        /**
         * 数量单位（2026-11-11）：商品单位优先，**绝不退回基准单位**。
         *
         * 以前这里兜底成「克」：商品没填单位时，页面显示"回补 300 克"，
         * 而实际数量是按"件"写的 —— 员工照着克数下单，差几百倍。
         * 连「件」都比「克」安全：至少它还是个件数单位。
         */
        quantityUnit: unit || sku.purchaseUnit || '件',
        estimatedCost: amount,
        purchaseChannel:
          channel ?? sku.purchaseChannel ?? sku.ingredient.purchaseChannel,
        productModel: line.spec ?? sku.productModel,
        displayUnit:
          unit ||
          sku.purchaseUnit ||
          sku.ingredient.unitDisplayLabel ||
          '件',
      },
    });
  }

  private parseOptionalDate(value?: string): Date | null {
    if (!value) {
      return null;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('日期格式无效');
    }
    return date;
  }

  /**
   * 每小时清理废弃的补货草稿，避免草稿、识别行和截图无限堆积。
   *
   * 两档口径（见 replenishment-draft-cleanup.ts）：
   *  - 一个字都没填、也没识别出商品的行（空草稿）→ 2 小时就清；
   *  - 有内容的草稿 → 48 小时兜底。
   * 只删 isDraft 且仍 PENDING 的记录，不碰已保存的补货记录。
   *
   * 为什么从「每天 3 点」改成每小时：空草稿是点一下入口就产生的，
   * 按天清等于它们要在库里挂两天，期间会污染各种统计。
   */
  @Cron(CronExpression.EVERY_HOUR)
  async cleanupStaleDrafts(): Promise<number> {
    const drafts = await this.prisma.purchaseList.findMany({
      where: buildStaleDraftWhere(Date.now()) as any,
      select: { id: true },
    });
    let deleted = 0;
    for (const draft of drafts) {
      try {
        await this.prisma.purchaseOrderImport.deleteMany({
          where: { purchaseListId: draft.id },
        });
        await this.prisma.purchaseList.delete({
          where: { id: draft.id },
        });
        deleted += 1;
      } catch (error) {
        this.logger.warn(
          `清理补货草稿 ${draft.id} 失败：${(error as Error)?.message ?? error}`,
        );
      }
    }
    if (deleted > 0) {
      this.logger.log(`已清理 ${deleted} 个过期补货草稿`);
    }
    return deleted;
  }

}
