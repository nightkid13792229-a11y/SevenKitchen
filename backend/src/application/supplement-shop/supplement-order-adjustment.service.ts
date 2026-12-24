import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { IngredientType } from '../../domain/ingredient/enums';
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import { TimezoneUtil } from '../../utils/timezone.util';
import { normalizeFinanceAccount } from '../finance/finance-accounts';
import {
  coalesceLegacyOmega3Targets,
  SupplementDosageService,
  type SupplementTargetInput,
} from './supplement-dosage.service';
import {
  SupplementShopConfigService,
  type SupplementPriceRoundingMode,
  type SupplementShopConfigDto,
} from './supplement-shop-config.service';
import {
  resolvePackShelfLifeMonths,
  roundPrice,
  roundUpPackAmount,
} from './supplement-pricing.service';
import { isSupplementUnitOneToOne } from './supplement-unit.util';
import { computeSheetTotalWeightG } from './supplement-sheet-weight.util';
import type { IngredientPhysicalFormCode } from './supplement-catalog.service';
import {
  SupplementOrderService,
  type SupplementOrderView,
} from './supplement-order.service';
import { SupplementPackagingService } from './supplement-packaging.service';
import { SupplementInventoryService } from './supplement-inventory.service';

const DEFAULT_STORAGE_CONDITION = '避光、密封、阴凉干燥处保存';
const ADJUSTABLE_ORDER_STATUSES = ['PENDING_PAYMENT', 'PAID', 'PACKING', 'PACKED'];

function guardFloat(value: number): number {
  return Number(value.toFixed(6));
}

function roundMoney(value: number): number {
  return Math.round(guardFloat(value) * 100) / 100;
}

export interface OriginalSupplementItemSnapshot {
  ingredientId: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  unit: string;
  requestedAmount: number;
  packedAmount: number;
  price: number;
  cost: number;
}

export interface AdjustSupplementOrderItemInput {
  orderItemId: string;
  ingredientId: string;
  /** 可选：管理员手动微调/填写每袋分装量；未传或 null 时按原订单营养目标自动算量 */
  packedAmount?: number | null;
}

export interface AdjustSupplementOrderItemsDto {
  items: AdjustSupplementOrderItemInput[];
  adjustmentNote?: string | null;
}

export interface ReplacementCandidateOption {
  ingredientId: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  unit: string;
  physicalForm: string | null;
  unitCost: number;
  isOilBased: boolean;
  equivalenceGroupId: string | null;
  equivalenceGroupName: string | null;
  /** 按本单营养目标自动算出的建议每袋分装量；null 表示需管理员手填 */
  suggestedPackedAmount: number | null;
  /** 按建议分装量与本单定价规则算出的参考售价 */
  estimatedPrice: number | null;
  /** 参考差价（负数表示便宜了，正数表示贵了） */
  estimatedPriceDelta: number | null;
  /** 是否与当前行相同 */
  isCurrent: boolean;
}

export interface SupplementOrderReplacementOptionsResponse {
  orderId: string;
  orderNo: string;
  status: string;
  isPaid: boolean;
  portionMultiplier: number;
  adjustmentNote: string | null;
  items: Array<{
    orderItemId: string;
    currentIngredientId: string;
    currentName: string;
    currentBrand: string | null;
    currentProductModel: string | null;
    currentUnit: string;
    currentPackedAmount: number;
    currentPrice: number;
    bags: number;
    hasDosageTargets: boolean;
    sameGroupName: string | null;
    sameGroupOptions: ReplacementCandidateOption[];
  }>;
  catalogOptions: Array<{
    ingredientId: string;
    name: string;
    brand: string | null;
    productModel: string | null;
    unit: string;
    physicalForm: string | null;
    unitCost: number;
    isOilBased: boolean;
    equivalenceGroupId: string | null;
    equivalenceGroupName: string | null;
  }>;
}

export interface AdjustmentLinePreview {
  orderItemId: string;
  changed: boolean;
  needsManualAmount: boolean;
  manualAmountReason: string | null;
  before: {
    ingredientId: string;
    name: string;
    brand: string | null;
    productModel: string | null;
    unit: string;
    packedAmount: number;
    bags: number;
    price: number;
    cost: number;
  };
  after: {
    ingredientId: string;
    name: string;
    brand: string | null;
    productModel: string | null;
    physicalForm: IngredientPhysicalFormCode | null;
    unit: string;
    requestedAmount?: number | null;
    packedAmount: number | null;
    bags: number;
    unitCost: number;
    price: number | null;
    cost: number | null;
    shelfLifeMonths: number;
    storageCondition: string;
  };
  priceDelta: number | null;
}

export interface AdjustmentPreviewResponse {
  orderId: string;
  orderNo: string;
  status: string;
  isPaid: boolean;
  hasChanges: boolean;
  changedItemCount: number;
  originalAmountTotal: number;
  adjustedAmountTotal: number;
  /** 已付款订单：原实付 > 新总价时应退给顾客的差价（发货后自动退） */
  priceDiffRefundAmount: number;
  /** 已付款订单：新总价 > 原实付时本店承担的差价（只退不补） */
  priceDiffSubsidyAmount: number;
  newAmountSupplement: number;
  newAmountServiceFee: number;
  newAmountPackaging: number;
  newAmountShipping: number;
  newSupplementCost: number;
  items: AdjustmentLinePreview[];
}

type PricingRuleSnapshot = Pick<
  SupplementShopConfigDto,
  | 'markupMultiplier'
  | 'serviceFeeMode'
  | 'serviceFeeAmount'
  | 'freeServiceThreshold'
  | 'packagingFeePerBag'
  | 'priceRoundingMode'
  | 'roundUpUsage'
  | 'freeShippingThreshold'
  | 'powderShelfLifeMonths'
  | 'solidShelfLifeMonths'
  | 'oilShelfLifeMonths'
>;

@Injectable()
export class SupplementOrderAdjustmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dosageService: SupplementDosageService,
    private readonly configService: SupplementShopConfigService,
    private readonly supplementOrderService: SupplementOrderService,
    @Optional()
    private readonly supplementPackagingService?: SupplementPackagingService,
    @Optional()
    private readonly inventoryService?: SupplementInventoryService,
  ) {}

  /** 获取某笔补剂订单各行的可替换候选（同营养等价组优先 + 全部上架可分装补剂） */
  async getReplacementOptions(
    orderId: string,
  ): Promise<SupplementOrderReplacementOptionsResponse> {
    const order = await this.loadAdjustableOrder(orderId);
    const pricing = await this.resolvePricingRules(order.pricingSnapshot);
    const sheetTotalWeightG = await this.resolveOrderSheetWeightG(order);
    const portionMultiplier = Math.max(1, order.portionMultiplier || 1);

    const allSupplements = await this.prisma.ingredient.findMany({
      where: {
        type: IngredientType.SUPPLEMENT,
        supplementRetailEnabled: true,
        OR: [{ physicalForm: null }, { physicalForm: { not: 'LIQUID' } }],
      },
      orderBy: [
        { equivalencePriority: 'asc' },
        { name: 'asc' },
        { brand: 'asc' },
      ],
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
        storageCondition: true,
        properties: true,
        nutritionProfile: true,
        equivalenceGroupId: true,
        equivalencePriority: true,
        equivalenceGroup: {
          select: {
            id: true,
            name: true,
            status: true,
            isActive: true,
          },
        },
      },
    });

    // 补充当前订单中引用但可能已下架的原原料，用于查等价组归属
    const referencedIds = Array.from(
      new Set(
        order.items
          .flatMap((it) => [it.ingredientId, it.sourceIngredientId])
          .filter((v): v is string => Boolean(v)),
      ),
    );
    const supplementById = new Map(allSupplements.map((s) => [s.id, s]));
    const missingRefIds = referencedIds.filter((id) => !supplementById.has(id));
    if (missingRefIds.length > 0) {
      const extras = await this.prisma.ingredient.findMany({
        where: { id: { in: missingRefIds } },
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
          storageCondition: true,
          properties: true,
          nutritionProfile: true,
          equivalenceGroupId: true,
          equivalencePriority: true,
          equivalenceGroup: {
            select: {
              id: true,
              name: true,
              status: true,
              isActive: true,
            },
          },
        },
      });
      for (const extra of extras) {
        supplementById.set(extra.id, extra);
      }
    }

    // 过滤出真正可分装、有合法展示单位与单价的候选
    const validCatalog = allSupplements
      .map((ing) => this.normalizeIngredientForRepack(ing))
      .filter((v): v is NonNullable<typeof v> => Boolean(v));

    const byGroup = new Map<string, typeof validCatalog>();
    for (const entry of validCatalog) {
      if (
        entry.raw.equivalenceGroupId &&
        entry.raw.equivalenceGroup?.status === 'APPROVED' &&
        entry.raw.equivalenceGroup?.isActive !== false
      ) {
        const list = byGroup.get(entry.raw.equivalenceGroupId) ?? [];
        list.push(entry);
        byGroup.set(entry.raw.equivalenceGroupId, list);
      }
    }

    const items = order.items.map((item) => {
      const { targets, totalWeightG } = this.extractItemDosageContext(
        item.dosageSnapshot,
        sheetTotalWeightG,
      );
      const sourceRef =
        supplementById.get(item.sourceIngredientId || '') ??
        supplementById.get(item.ingredientId);
      const groupId =
        sourceRef?.equivalenceGroup?.status === 'APPROVED' &&
        sourceRef?.equivalenceGroup?.isActive !== false
          ? sourceRef.equivalenceGroupId
          : null;
      const sameGroupEntries = groupId ? (byGroup.get(groupId) ?? []) : [];
      const currentPrice = Number(item.price);

      const sameGroupOptions: ReplacementCandidateOption[] =
        sameGroupEntries.map((entry) => {
          const calc = this.computeSuggestedAmount(
            entry.raw,
            entry.displayUnit,
            targets,
            totalWeightG,
            pricing.roundUpUsage,
          );
          const estPrice =
            calc.packedAmount !== null
              ? this.calcLinePrice(
                  calc.packedAmount,
                  entry.unitCost,
                  portionMultiplier,
                  pricing,
                ).price
              : null;
          return {
            ingredientId: entry.raw.id,
            name: entry.raw.name,
            brand: entry.raw.brand ?? null,
            productModel: entry.raw.productModel ?? null,
            unit: entry.displayUnit,
            physicalForm: entry.raw.physicalForm ?? null,
            unitCost: entry.unitCost,
            isOilBased: entry.raw.isOilBased === true,
            equivalenceGroupId: entry.raw.equivalenceGroupId ?? null,
            equivalenceGroupName: entry.raw.equivalenceGroup?.name ?? null,
            suggestedPackedAmount: calc.packedAmount,
            estimatedPrice: estPrice,
            estimatedPriceDelta:
              estPrice !== null ? roundMoney(estPrice - currentPrice) : null,
            isCurrent: entry.raw.id === item.ingredientId,
          };
        });

      return {
        orderItemId: item.id,
        currentIngredientId: item.ingredientId,
        currentName: item.name,
        currentBrand: item.brand,
        currentProductModel: item.productModel,
        currentUnit: item.unit,
        currentPackedAmount: item.packedAmount,
        currentPrice,
        bags: item.bags,
        hasDosageTargets: targets.length > 0 && totalWeightG > 0,
        sameGroupName: groupId ? (sourceRef?.equivalenceGroup?.name ?? null) : null,
        sameGroupOptions,
      };
    });

    const catalogOptions = validCatalog.map((entry) => ({
      ingredientId: entry.raw.id,
      name: entry.raw.name,
      brand: entry.raw.brand ?? null,
      productModel: entry.raw.productModel ?? null,
      unit: entry.displayUnit,
      physicalForm: entry.raw.physicalForm ?? null,
      unitCost: entry.unitCost,
      isOilBased: entry.raw.isOilBased === true,
      equivalenceGroupId: entry.raw.equivalenceGroupId ?? null,
      equivalenceGroupName: entry.raw.equivalenceGroup?.name ?? null,
    }));

    return {
      orderId: order.id,
      orderNo: order.orderNo,
      status: order.status,
      isPaid: order.status !== 'PENDING_PAYMENT',
      portionMultiplier,
      adjustmentNote: order.adjustmentNote ?? null,
      items,
      catalogOptions,
    };
  }

  /** 实时预览补剂调整后的每行用量、价格与总差价（无副作用） */
  async previewAdjustment(
    orderId: string,
    dto: AdjustSupplementOrderItemsDto,
  ): Promise<AdjustmentPreviewResponse> {
    const order = await this.loadAdjustableOrder(orderId);
    const { preview } = await this.computeAdjustmentPlan(order, dto);
    return preview;
  }

  /** 保存补剂调整（只退不补；已付款单暂不退款，待发货后自动退差） */
  async applyAdjustment(
    orderId: string,
    dto: AdjustSupplementOrderItemsDto,
    adminId: string,
  ): Promise<SupplementOrderView> {
    const order = await this.loadAdjustableOrder(orderId);
    const { preview, itemPlans } = await this.computeAdjustmentPlan(order, dto);

    const missingManual = preview.items.find((it) => it.needsManualAmount);
    if (missingManual) {
      throw new BadRequestException(
        `「${missingManual.after.name}」无法自动换算用量，请手动输入每袋分装量`,
      );
    }

    const noteTrimmed =
      dto.adjustmentNote !== undefined
        ? dto.adjustmentNote?.trim() || null
        : (order.adjustmentNote ?? null);

    if (!preview.hasChanges && noteTrimmed === (order.adjustmentNote ?? null)) {
      return this.supplementOrderService.getOrderById(orderId);
    }

    const now = new Date();
    const isPaid = order.status !== 'PENDING_PAYMENT';

    await this.prisma.$transaction(async (tx) => {
      let anyItemDiffersFromOriginal = false;

      for (const plan of itemPlans) {
        const existingItem = plan.orderItem;
        const originalSnap = this.parseOriginalSnapshot(
          existingItem.originalItemSnapshot,
        );

        if (!plan.changed) {
          if (originalSnap) {
            anyItemDiffersFromOriginal = true;
          }
          continue;
        }

        // 首次被替换前冻结原始下单信息；后续再调整不覆盖原快照
        const baseOriginal: OriginalSupplementItemSnapshot = originalSnap ?? {
          ingredientId: existingItem.ingredientId,
          name: existingItem.name,
          brand: existingItem.brand,
          productModel: existingItem.productModel,
          unit: existingItem.unit,
          requestedAmount: existingItem.requestedAmount,
          packedAmount: existingItem.packedAmount,
          price: Number(existingItem.price),
          cost: Number(existingItem.cost),
        };

        const revertedToOriginal =
          baseOriginal.ingredientId === plan.after.ingredientId &&
          Math.abs(baseOriginal.packedAmount - (plan.after.packedAmount ?? 0)) <
            1e-6;

        if (!revertedToOriginal) {
          anyItemDiffersFromOriginal = true;
        }

        await tx.supplementOrderItem.update({
          where: { id: existingItem.id },
          data: {
            ingredientId: plan.after.ingredientId,
            name: plan.after.name,
            brand: plan.after.brand,
            productModel: plan.after.productModel,
            physicalForm: plan.after.physicalForm as any,
            unit: plan.after.unit,
            requestedAmount: revertedToOriginal
              ? baseOriginal.requestedAmount
              : (plan.after.requestedAmount ?? plan.after.packedAmount!),
            packedAmount: revertedToOriginal
              ? baseOriginal.packedAmount
              : plan.after.packedAmount!,
            unitCost: plan.after.unitCost,
            cost: revertedToOriginal ? baseOriginal.cost : plan.after.cost!,
            price: revertedToOriginal ? baseOriginal.price : plan.after.price!,
            shelfLifeMonths: plan.after.shelfLifeMonths,
            storageCondition: plan.after.storageCondition,
            originalItemSnapshot: revertedToOriginal
              ? Prisma.JsonNull
              : (baseOriginal as unknown as Prisma.InputJsonValue),
            adjustedAt: revertedToOriginal ? null : now,
            // 重置分装日期/效期快照，让标签页按新补剂保质期重新生成
            packedAt: null,
            packedExpiryDate: null,
          },
        });
      }

      const orderUpdateData: Prisma.SupplementOrderUpdateInput = {
        adjustmentNote: noteTrimmed,
        adjustedAt: anyItemDiffersFromOriginal ? now : null,
        adjustedById: anyItemDiffersFromOriginal ? adminId : null,
        supplementCost: preview.newSupplementCost,
      };

      if (this.supplementPackagingService) {
        try {
          const latestItems = await tx.supplementOrderItem.findMany({
            where: { orderId },
            select: {
              name: true,
              unit: true,
              physicalForm: true,
              packedAmount: true,
              bags: true,
            },
          });
          const pkgEstimate =
            await this.supplementPackagingService.estimatePackagingCost(
              {
                items: latestItems.map((item) => ({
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
              },
              tx as any,
            );
          const prevSnap =
            order.pricingSnapshot &&
            typeof order.pricingSnapshot === 'object' &&
            !Array.isArray(order.pricingSnapshot)
              ? (order.pricingSnapshot as Record<string, unknown>)
              : {};
          orderUpdateData.packagingCost = pkgEstimate.totalCost;
          orderUpdateData.pricingSnapshot = {
            ...prevSnap,
            packagingCostBreakdown: pkgEstimate,
          } as unknown as Prisma.InputJsonValue;
        } catch {
          // 调价时包材成本重算失败不阻断调价保存
        }
      }

      if (!isPaid) {
        // 未付款订单直接更新应付金额
        orderUpdateData.amountSupplement = preview.newAmountSupplement;
        orderUpdateData.amountServiceFee = preview.newAmountServiceFee;
        orderUpdateData.amountPackaging = preview.newAmountPackaging;
        orderUpdateData.amountGoods = preview.newAmountSupplement;
        orderUpdateData.amountShipping = preview.newAmountShipping;
        orderUpdateData.amountTotal = preview.adjustedAmountTotal;
        orderUpdateData.adjustedAmountTotal = anyItemDiffersFromOriginal
          ? preview.adjustedAmountTotal
          : null;
        orderUpdateData.priceDiffRefundAmount = null;
        orderUpdateData.priceDiffSubsidyAmount = null;
        orderUpdateData.priceDiffRefundStatus = null;
        orderUpdateData.priceDiffRefundError = null;
      } else {
        // 已付款订单：保留 amountTotal 为原实付金额不动（财务收入 + 微信退款基数不变）
        orderUpdateData.adjustedAmountTotal = anyItemDiffersFromOriginal
          ? preview.adjustedAmountTotal
          : null;
        orderUpdateData.priceDiffRefundAmount =
          anyItemDiffersFromOriginal && preview.priceDiffRefundAmount > 0
            ? preview.priceDiffRefundAmount
            : null;
        orderUpdateData.priceDiffSubsidyAmount =
          anyItemDiffersFromOriginal && preview.priceDiffSubsidyAmount > 0
            ? preview.priceDiffSubsidyAmount
            : null;
        orderUpdateData.priceDiffRefundStatus =
          anyItemDiffersFromOriginal && preview.priceDiffRefundAmount > 0
            ? 'PENDING_SHIP'
            : null;
        orderUpdateData.priceDiffRefundError = null;
      }

      await tx.supplementOrder.update({
        where: { id: orderId },
        data: orderUpdateData,
      });

      await this.inventoryService?.syncReservationForOrder(tx, orderId);

      await tx.supplementOrderEvent.create({
        data: {
          orderId,
          type: 'ITEMS_ADJUSTED',
          actorType: 'ADMIN',
          actorId: adminId,
          reason: noteTrimmed || '管理员调整补剂产品',
          metadata: {
            changedCount: preview.changedItemCount,
            originalAmountTotal: preview.originalAmountTotal,
            adjustedAmountTotal: preview.adjustedAmountTotal,
            priceDiffRefundAmount: preview.priceDiffRefundAmount,
            priceDiffSubsidyAmount: preview.priceDiffSubsidyAmount,
            changes: preview.items
              .filter((it) => it.changed)
              .map((it) => ({
                orderItemId: it.orderItemId,
                from: {
                  ingredientId: it.before.ingredientId,
                  name: it.before.name,
                  brand: it.before.brand,
                  productModel: it.before.productModel,
                  packedAmount: it.before.packedAmount,
                  unit: it.before.unit,
                  price: it.before.price,
                },
                to: {
                  ingredientId: it.after.ingredientId,
                  name: it.after.name,
                  brand: it.after.brand,
                  productModel: it.after.productModel,
                  packedAmount: it.after.packedAmount,
                  unit: it.after.unit,
                  price: it.after.price,
                },
              })),
          } as unknown as Prisma.InputJsonValue,
        },
      });
    });

    return this.supplementOrderService.getOrderById(orderId);
  }

  /** 管理员在详情页单独录入或修改「补剂调整说明」（未发货前可随时改） */
  async updateAdjustmentNote(
    orderId: string,
    note: string | null | undefined,
    adminId: string,
  ): Promise<SupplementOrderView> {
    const order = await this.loadAdjustableOrder(orderId);
    const cleaned = note?.trim() || null;
    if (cleaned && cleaned.length > 500) {
      throw new BadRequestException('调整说明不能超过 500 字');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.supplementOrder.update({
        where: { id: orderId },
        data: { adjustmentNote: cleaned },
      });
      await tx.supplementOrderEvent.create({
        data: {
          orderId,
          type: 'ITEMS_ADJUSTED',
          actorType: 'ADMIN',
          actorId: adminId,
          reason: cleaned || '清空补剂调整说明',
          metadata: { noteOnly: true, previousNote: order.adjustmentNote ?? null },
        },
      });
    });

    return this.supplementOrderService.getOrderById(orderId);
  }

  /** 线下收款订单发货后的调品退差登记（写入 SupplementOfflineRefund，财务自动扣减线下账户且不扣手续费） */
  async registerOfflinePriceDiffRefund(
    orderId: string,
    dto: {
      method?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER';
      payerAccount?: string;
      note?: string;
    },
    adminId: string,
  ): Promise<SupplementOrderView> {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    const diffAmount = Number(order.priceDiffRefundAmount ?? 0);
    if (!(diffAmount > 0)) {
      throw new BadRequestException('该订单没有待退的调品差价');
    }
    if (order.priceDiffRefundStatus === 'OFFLINE_DONE' || order.priceDiffRefundStatus === 'SUCCESS') {
      return this.supplementOrderService.getOrderById(orderId);
    }
    if (order.paymentMethod === 'WECHAT_PAY') {
      throw new BadRequestException('该订单为微信线上支付，请使用微信自动退差重试');
    }
    if (order.priceDiffRefundStatus !== 'OFFLINE_PENDING') {
      throw new BadRequestException('请等待订单发货后再登记线下调品退差');
    }

    const method = dto.method || 'WECHAT';
    const allowedMethods = ['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'];
    if (!allowedMethods.includes(method)) {
      throw new BadRequestException('退款方式不合法');
    }
    const defaultAccount =
      method === 'ALIPAY'
        ? 'PERSONAL_ALIPAY'
        : method === 'BANK'
          ? 'PERSONAL_BANK'
          : method === 'CASH'
            ? 'CASH'
            : 'PERSONAL_WECHAT';
    const payerAccount = dto.payerAccount?.trim()
      ? normalizeFinanceAccount(dto.payerAccount.trim())
      : defaultAccount;

    const now = new Date();
    const todayDateOnly = TimezoneUtil.toShanghaiDateOnly(now);

    await this.prisma.$transaction(async (tx) => {
      // 原子 CAS 占位：防止双击并发写入两条重复的线下退款流水
      const claimed = await tx.supplementOrder.updateMany({
        where: { id: orderId, priceDiffRefundStatus: 'OFFLINE_PENDING' },
        data: {
          priceDiffRefundStatus: 'OFFLINE_DONE',
          priceDiffRefundedAt: now,
          priceDiffRefundError: null,
        },
      });
      if (claimed.count !== 1) {
        return;
      }
      await tx.supplementOfflineRefund.create({
        data: {
          orderId,
          amount: diffAmount,
          refundedAt: todayDateOnly,
          method,
          payerAccount,
          note: dto.note?.trim() || '补剂调整退差（线下退还）',
          createdById: adminId,
        },
      });
      await tx.supplementOrderEvent.create({
        data: {
          orderId,
          type: 'REFUNDED',
          actorType: 'ADMIN',
          actorId: adminId,
          reason: `调品差价线下退还 ¥${diffAmount.toFixed(2)}`,
          metadata: {
            kind: 'PRICE_DIFF_OFFLINE',
            amount: diffAmount,
            method,
            payerAccount,
          },
        },
      });
    });

    return this.supplementOrderService.getOrderById(orderId);
  }

  // ---------------- 内部辅助方法 ----------------

  private async loadAdjustableOrder(orderId: string) {
    const order = await this.prisma.supplementOrder.findUnique({
      where: { id: orderId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order) {
      throw new NotFoundException(`补剂订单不存在: ${orderId}`);
    }
    if (!ADJUSTABLE_ORDER_STATUSES.includes(order.status)) {
      throw new BadRequestException(
        '仅未发货的补剂订单支持调整补剂产品（已发货/已完成/已取消不可修改）',
      );
    }
    if (['PENDING', 'PROCESSING'].includes(String(order.refundStatus || '').toUpperCase())) {
      throw new BadRequestException('该订单正在退款处理中，暂不可调整补剂');
    }
    const openRefundCase = await this.prisma.aftersaleCase
      .count({
        where: {
          orderType: 'SUPPLEMENT',
          orderId,
          requestType: 'REFUND',
          status: { in: ['PENDING', 'PROCESSING'] },
        },
      })
      .catch(() => 0);
    if (openRefundCase > 0) {
      throw new BadRequestException('该订单存在未完结退款售后，暂不可调整补剂');
    }
    return order;
  }

  private async resolvePricingRules(
    snapshot: unknown,
  ): Promise<PricingRuleSnapshot> {
    const fallback = await this.configService.getConfig();
    const raw =
      snapshot && typeof snapshot === 'object'
        ? (snapshot as Record<string, unknown>)
        : {};
    const readNum = (key: string, def: number) => {
      const val = Number(raw[key]);
      return Number.isFinite(val) ? val : def;
    };
    const readNullableNum = (key: string, def: number | null) => {
      if (raw[key] === null) return null;
      if (raw[key] === undefined) return def;
      const val = Number(raw[key]);
      return Number.isFinite(val) ? val : def;
    };
    return {
      markupMultiplier: readNum('markupMultiplier', fallback.markupMultiplier),
      serviceFeeMode:
        raw.serviceFeeMode === 'PER_BAG' || raw.serviceFeeMode === 'PER_ORDER'
          ? raw.serviceFeeMode
          : fallback.serviceFeeMode,
      serviceFeeAmount: readNum('serviceFeeAmount', fallback.serviceFeeAmount),
      freeServiceThreshold: readNullableNum(
        'freeServiceThreshold',
        fallback.freeServiceThreshold,
      ),
      packagingFeePerBag: readNum(
        'packagingFeePerBag',
        fallback.packagingFeePerBag,
      ),
      priceRoundingMode: (['NONE', 'CEIL_TO_0_1', 'CEIL_TO_0_5', 'CEIL_TO_1'].includes(
        String(raw.priceRoundingMode ?? ''),
      )
        ? String(raw.priceRoundingMode)
        : fallback.priceRoundingMode) as SupplementPriceRoundingMode,
      roundUpUsage:
        typeof raw.roundUpUsage === 'boolean'
          ? raw.roundUpUsage
          : fallback.roundUpUsage,
      freeShippingThreshold: readNullableNum(
        'freeShippingThreshold',
        fallback.freeShippingThreshold,
      ),
      powderShelfLifeMonths: readNum(
        'powderShelfLifeMonths',
        fallback.powderShelfLifeMonths,
      ),
      solidShelfLifeMonths: readNum(
        'solidShelfLifeMonths',
        fallback.solidShelfLifeMonths,
      ),
      oilShelfLifeMonths: readNum(
        'oilShelfLifeMonths',
        fallback.oilShelfLifeMonths,
      ),
    };
  }

  private async resolveOrderSheetWeightG(order: {
    diySheetId: string | null;
  }): Promise<number> {
    if (!order.diySheetId) return 0;
    const sheet = await this.prisma.dIYSheet.findUnique({
      where: { id: order.diySheetId },
      select: { packagePlan: true, dailyIntakeG: true, cycleDays: true },
    });
    return sheet ? computeSheetTotalWeightG(sheet) : 0;
  }

  private extractItemDosageContext(
    dosageSnapshot: unknown,
    fallbackWeightG: number,
  ): { targets: SupplementTargetInput[]; totalWeightG: number } {
    const snap =
      dosageSnapshot && typeof dosageSnapshot === 'object'
        ? (dosageSnapshot as Record<string, unknown>)
        : null;
    const snapWeight = Number(snap?.totalWeightG ?? 0);
    const totalWeightG = snapWeight > 0 ? snapWeight : fallbackWeightG;
    const lines = Array.isArray(snap?.lines) ? (snap.lines as any[]) : [];
    const rawTargets = Array.isArray(lines[0]?.targets) ? lines[0].targets : [];
    const targets = coalesceLegacyOmega3Targets(
      rawTargets
        .filter(
          (t: any) =>
            t &&
            typeof t.fieldPath === 'string' &&
            Number.isFinite(Number(t.targetValuePerKg)) &&
            Number(t.targetValuePerKg) > 0,
        )
        .map((t: any) => ({
          fieldPath: String(t.fieldPath),
          label: t.label ? String(t.label) : undefined,
          unit: String(t.unit || ''),
          targetValuePerKg: Number(t.targetValuePerKg),
        })),
    );
    return { targets, totalWeightG };
  }

  private normalizeIngredientForRepack<
    T extends {
      id: string;
      name: string;
      baseUnit: string;
      unitDisplayLabel: string | null;
      purchaseUnit: string;
      purchaseToBaseRatio: unknown;
      currentPricePerPurchaseUnit: unknown;
      physicalForm: string | null;
      properties: unknown;
    },
  >(ingredient: T) {
    if (ingredient.physicalForm === 'LIQUID') return null;
    const properties = (ingredient.properties || {}) as Record<string, unknown>;
    const displayUnit =
      (ingredient.unitDisplayLabel || '').trim() ||
      (typeof properties.display_unit === 'string'
        ? properties.display_unit.trim()
        : '') ||
      (ingredient.purchaseUnit || '').trim() ||
      ingredient.baseUnit;
    if (!displayUnit || !isSupplementUnitOneToOne(displayUnit, ingredient.baseUnit)) {
      return null;
    }
    const price = Number(ingredient.currentPricePerPurchaseUnit || 0);
    const ratio = Number(ingredient.purchaseToBaseRatio || 0);
    const unitCost = perBaseUnitCost(price, ratio);
    if (unitCost === null || !Number.isFinite(unitCost) || unitCost < 0) {
      return null;
    }
    return { raw: ingredient, displayUnit, unitCost };
  }

  private computeSuggestedAmount(
    ingredient: any,
    displayUnit: string,
    targets: SupplementTargetInput[],
    totalWeightG: number,
    roundUpUsage: boolean,
  ): {
    requestedAmount: number | null;
    packedAmount: number | null;
    reason: string | null;
  } {
    if (targets.length === 0 || !(totalWeightG > 0)) {
      return {
        requestedAmount: null,
        packedAmount: null,
        reason: '原订单缺少营养目标，请手动输入每袋用量',
      };
    }
    const dosage = this.dosageService.computeDosage({
      ingredient,
      targets,
      totalWeightG,
    });
    if (
      dosage.status !== 'OK' ||
      dosage.amount === null ||
      !Number.isFinite(dosage.amount) ||
      dosage.amount <= 0
    ) {
      const reasonMap: Record<string, string> = {
        MISSING_CONCENTRATION: '该补剂缺少对应有效成分浓度，请手动输入每袋用量',
        UNIT_MISMATCH: '有效成分单位不一致，请手动输入每袋用量',
        NO_TARGETS: '原订单缺少营养目标，请手动输入每袋用量',
      };
      return {
        requestedAmount: null,
        packedAmount: null,
        reason: reasonMap[dosage.status] || '无法自动换算，请手动输入每袋用量',
      };
    }
    const requestedAmount = guardFloat(dosage.amount);
    const packedAmount = roundUpPackAmount(
      dosage.amount,
      displayUnit,
      roundUpUsage,
    );
    return { requestedAmount, packedAmount, reason: null };
  }

  private calcLinePrice(
    packedAmount: number,
    unitCost: number,
    portionMultiplier: number,
    pricing: PricingRuleSnapshot,
  ): { cost: number; price: number } {
    const cost = guardFloat(packedAmount * unitCost * portionMultiplier);
    const price = roundPrice(
      cost * pricing.markupMultiplier,
      pricing.priceRoundingMode,
    );
    return { cost: roundMoney(cost), price: roundMoney(price) };
  }

  private parseOriginalSnapshot(
    raw: unknown,
  ): OriginalSupplementItemSnapshot | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.ingredientId !== 'string' || typeof obj.name !== 'string') {
      return null;
    }
    return {
      ingredientId: obj.ingredientId,
      name: obj.name,
      brand: typeof obj.brand === 'string' ? obj.brand : null,
      productModel:
        typeof obj.productModel === 'string' ? obj.productModel : null,
      unit: typeof obj.unit === 'string' ? obj.unit : '',
      requestedAmount: Number(obj.requestedAmount ?? 0),
      packedAmount: Number(obj.packedAmount ?? 0),
      price: Number(obj.price ?? 0),
      cost: Number(obj.cost ?? 0),
    };
  }

  private async computeAdjustmentPlan(
    order: Awaited<ReturnType<SupplementOrderAdjustmentService['loadAdjustableOrder']>>,
    dto: AdjustSupplementOrderItemsDto,
  ) {
    const pricing = await this.resolvePricingRules(order.pricingSnapshot);
    const sheetTotalWeightG = await this.resolveOrderSheetWeightG(order);
    const portionMultiplier = Math.max(1, order.portionMultiplier || 1);

    const requestByItemId = new Map<string, AdjustSupplementOrderItemInput>();
    for (const row of dto.items ?? []) {
      if (!row?.orderItemId) continue;
      requestByItemId.set(row.orderItemId, row);
    }

    const targetIngredientIds = Array.from(
      new Set(
        (dto.items ?? [])
          .map((r) => String(r.ingredientId || '').trim())
          .filter(Boolean),
      ),
    );
    const ingredients =
      targetIngredientIds.length > 0
        ? await this.prisma.ingredient.findMany({
            where: { id: { in: targetIngredientIds } },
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
              storageCondition: true,
              properties: true,
              nutritionProfile: true,
            },
          })
        : [];
    const ingredientMap = new Map(ingredients.map((i) => [i.id, i]));

    const itemPlans: Array<{
      orderItem: (typeof order.items)[number];
      changed: boolean;
      needsManualAmount: boolean;
      manualAmountReason: string | null;
      before: AdjustmentLinePreview['before'];
      after: AdjustmentLinePreview['after'] & { requestedAmount?: number | null };
      priceDelta: number | null;
    }> = [];

    for (const orderItem of order.items) {
      const before: AdjustmentLinePreview['before'] = {
        ingredientId: orderItem.ingredientId,
        name: orderItem.name,
        brand: orderItem.brand,
        productModel: orderItem.productModel,
        unit: orderItem.unit,
        packedAmount: orderItem.packedAmount,
        bags: orderItem.bags,
        price: Number(orderItem.price),
        cost: Number(orderItem.cost),
      };

      const req = requestByItemId.get(orderItem.id);
      const nextIngredientId = req?.ingredientId?.trim() || orderItem.ingredientId;
      const ingredientChanged = nextIngredientId !== orderItem.ingredientId;
      const manualProvided =
        req?.packedAmount !== undefined && req?.packedAmount !== null;
      const manualAmount = manualProvided ? Number(req!.packedAmount) : null;

      if (manualProvided && (!Number.isFinite(manualAmount) || manualAmount! <= 0)) {
        throw new BadRequestException(`「${orderItem.name}」每袋分装量必须大于 0`);
      }

      const amountChanged =
        manualProvided &&
        Math.abs(manualAmount! - orderItem.packedAmount) > 1e-6;

      if (!ingredientChanged && !amountChanged) {
        itemPlans.push({
          orderItem,
          changed: false,
          needsManualAmount: false,
          manualAmountReason: null,
          before,
          after: {
            ingredientId: orderItem.ingredientId,
            name: orderItem.name,
            brand: orderItem.brand,
            productModel: orderItem.productModel,
            physicalForm:
              (orderItem.physicalForm as IngredientPhysicalFormCode | null) ??
              null,
            unit: orderItem.unit,
            packedAmount: orderItem.packedAmount,
            bags: orderItem.bags,
            unitCost: Number(orderItem.unitCost),
            price: Number(orderItem.price),
            cost: Number(orderItem.cost),
            shelfLifeMonths: orderItem.shelfLifeMonths,
            storageCondition:
              orderItem.storageCondition || DEFAULT_STORAGE_CONDITION,
          },
          priceDelta: 0,
        });
        continue;
      }

      if (!ingredientChanged && amountChanged) {
        // 同一补剂仅微调每袋用量：沿用原单单价、形态、效期
        const unitCost = Number(orderItem.unitCost);
        const nextAmount = roundMoney(manualAmount!);
        const { cost, price } = this.calcLinePrice(
          nextAmount,
          unitCost,
          Math.max(1, orderItem.bags || portionMultiplier),
          pricing,
        );
        itemPlans.push({
          orderItem,
          changed: true,
          needsManualAmount: false,
          manualAmountReason: null,
          before,
          after: {
            ingredientId: orderItem.ingredientId,
            name: orderItem.name,
            brand: orderItem.brand,
            productModel: orderItem.productModel,
            physicalForm:
              (orderItem.physicalForm as IngredientPhysicalFormCode | null) ??
              null,
            unit: orderItem.unit,
            packedAmount: nextAmount,
            bags: orderItem.bags,
            unitCost,
            price,
            cost,
            shelfLifeMonths: orderItem.shelfLifeMonths,
            storageCondition:
              orderItem.storageCondition || DEFAULT_STORAGE_CONDITION,
          },
          priceDelta: roundMoney(price - before.price),
        });
        continue;
      }

      // 更换了不同的补剂产品
      const targetIng = ingredientMap.get(nextIngredientId);
      if (!targetIng || targetIng.type !== IngredientType.SUPPLEMENT) {
        throw new BadRequestException('目标补剂不存在或不是补剂类型');
      }
      if (targetIng.physicalForm === 'LIQUID') {
        throw new BadRequestException(`「${targetIng.name}」为液体补剂，暂不支持分装`);
      }
      const normalized = this.normalizeIngredientForRepack(targetIng);
      if (!normalized) {
        throw new BadRequestException(
          `「${targetIng.name}」缺少有效单价或展示单位不可分装`,
        );
      }

      const physicalForm = (targetIng.physicalForm ||
        'POWDER') as IngredientPhysicalFormCode;
      const shelfLifeMonths = resolvePackShelfLifeMonths(
        physicalForm,
        pricing,
        targetIng.isOilBased === true,
      );
      const storageCondition =
        targetIng.storageCondition?.trim() || DEFAULT_STORAGE_CONDITION;

      let resolvedAmount: number | null = manualProvided
        ? roundMoney(manualAmount!)
        : null;
      let resolvedRequestedAmount: number | null = resolvedAmount;
      let manualReason: string | null = null;
      const { targets, totalWeightG } = this.extractItemDosageContext(
        orderItem.dosageSnapshot,
        sheetTotalWeightG,
      );
      const calc = this.computeSuggestedAmount(
        targetIng,
        normalized.displayUnit,
        targets,
        totalWeightG,
        pricing.roundUpUsage,
      );
      if (resolvedAmount === null) {
        resolvedAmount = calc.packedAmount;
        resolvedRequestedAmount = calc.requestedAmount;
        manualReason = calc.reason;
      } else if (
        calc.packedAmount !== null &&
        calc.requestedAmount !== null &&
        Math.abs(resolvedAmount - calc.packedAmount) < 1e-6
      ) {
        // 兼容小程序或旧客户端在选中推荐候选后把建议分装量回传的场景：
        // 若提交值与系统自动换算的取整分装量一致，仍保留精确实需量，避免标签误印「整袋加入」。
        resolvedRequestedAmount = calc.requestedAmount;
      }

      if (resolvedAmount === null) {
        itemPlans.push({
          orderItem,
          changed: true,
          needsManualAmount: true,
          manualAmountReason: manualReason,
          before,
          after: {
            ingredientId: targetIng.id,
            name: targetIng.name,
            brand: targetIng.brand ?? null,
            productModel: targetIng.productModel ?? null,
            physicalForm,
            unit: normalized.displayUnit,
            packedAmount: null,
            bags: orderItem.bags,
            unitCost: normalized.unitCost,
            price: null,
            cost: null,
            shelfLifeMonths,
            storageCondition,
          },
          priceDelta: null,
        });
        continue;
      }

      const { cost, price } = this.calcLinePrice(
        resolvedAmount,
        normalized.unitCost,
        Math.max(1, orderItem.bags || portionMultiplier),
        pricing,
      );

      itemPlans.push({
        orderItem,
        changed: true,
        needsManualAmount: false,
        manualAmountReason: null,
        before,
        after: {
          ingredientId: targetIng.id,
          name: targetIng.name,
          brand: targetIng.brand ?? null,
          productModel: targetIng.productModel ?? null,
          physicalForm,
          unit: normalized.displayUnit,
          requestedAmount: resolvedRequestedAmount,
          packedAmount: resolvedAmount,
          bags: orderItem.bags,
          unitCost: normalized.unitCost,
          price,
          cost,
          shelfLifeMonths,
          storageCondition,
        },
        priceDelta: roundMoney(price - before.price),
      });
    }

    const changedItemCount = itemPlans.filter((p) => p.changed).length;
    const newAmountSupplement = roundMoney(
      itemPlans.reduce((sum, p) => sum + (p.after.price ?? p.before.price), 0),
    );
    const newSupplementCost = roundMoney(
      itemPlans.reduce((sum, p) => sum + (p.after.cost ?? p.before.cost), 0),
    );
    const bagCount = order.bagCount;
    const newAmountPackaging = Number(order.amountPackaging);

    // 服务费与运费门槛保护：只给顾客降、不倒扣顾客原本已享受的包邮/免服务费优惠
    const configuredServiceFee =
      pricing.serviceFeeMode === 'PER_ORDER'
        ? roundMoney(pricing.serviceFeeAmount)
        : roundMoney(pricing.serviceFeeAmount * bagCount);
    const serviceFeeWaived =
      pricing.freeServiceThreshold !== null &&
      pricing.freeServiceThreshold > 0 &&
      newAmountSupplement >= pricing.freeServiceThreshold;
    const recalcServiceFee = serviceFeeWaived ? 0 : configuredServiceFee;
    const newAmountServiceFee = Math.min(
      recalcServiceFee,
      Number(order.amountServiceFee),
    );

    const freeShipping =
      pricing.freeShippingThreshold !== null &&
      pricing.freeShippingThreshold > 0 &&
      newAmountSupplement >= pricing.freeShippingThreshold;
    const newAmountShipping = freeShipping ? 0 : Number(order.amountShipping);

    const adjustedAmountTotal = roundMoney(
      newAmountSupplement +
        newAmountServiceFee +
        newAmountPackaging +
        newAmountShipping,
    );
    const originalAmountTotal = Number(order.amountTotal);
    const isPaid = order.status !== 'PENDING_PAYMENT';

    const priceDiffRefundAmount =
      isPaid && adjustedAmountTotal < originalAmountTotal
        ? roundMoney(originalAmountTotal - adjustedAmountTotal)
        : 0;
    const priceDiffSubsidyAmount =
      isPaid && adjustedAmountTotal > originalAmountTotal
        ? roundMoney(adjustedAmountTotal - originalAmountTotal)
        : 0;

    const preview: AdjustmentPreviewResponse = {
      orderId: order.id,
      orderNo: order.orderNo,
      status: order.status,
      isPaid,
      hasChanges: changedItemCount > 0,
      changedItemCount,
      originalAmountTotal,
      adjustedAmountTotal,
      priceDiffRefundAmount,
      priceDiffSubsidyAmount,
      newAmountSupplement,
      newAmountServiceFee,
      newAmountPackaging,
      newAmountShipping,
      newSupplementCost,
      items: itemPlans.map(({ orderItem, ...rest }) => ({
        orderItemId: orderItem.id,
        ...rest,
      })),
    };

    return { preview, itemPlans };
  }
}
