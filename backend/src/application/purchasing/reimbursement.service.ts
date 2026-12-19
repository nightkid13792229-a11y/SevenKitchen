/**
 * Reimbursement Service
 * 报销服务
 * Phase 1: Purchasing Management Feature
 */

import { randomUUID } from 'crypto';
import {
  Injectable,
  Inject,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  REIMBURSEMENT_REPOSITORY,
  PURCHASE_LIST_REPOSITORY,
} from './purchasing.service.tokens';
import type { ReimbursementRepository } from '../../domain/purchasing/reimbursement.repository';
import type { PurchaseListRepository } from '../../domain/purchasing/purchase-list.repository';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { IngredientPricingService } from '../ingredient/ingredient-pricing.service';
import { PurchaseOrderImportService } from './purchase-order-import.service';
import { InventoryService } from '../inventory/inventory.service';
import { PlatformOptionsService } from '../platform-options/platform-options.service';
import { PURCHASE_CHANNEL_SET } from '../platform-options/option-sets.registry';
import { canonicalChannelCode } from './channel-catalog';
import { weightUnitToBaseRatio } from './purchase-order-weight-units';
import {
  Reimbursement,
  ReimbursementStatus,
  PurchaseList,
  PurchaseListKind,
  PurchaseListStatus,
  REIMBURSEMENT_CUSTOM_FEE_CATEGORIES,
  type ReimbursementCustomFee,
} from '../../domain/purchasing';
import { isWithinRevertWindow } from '../../domain/purchasing/reimbursement-review-window';
import { resolvePurchaseRecordBaseQuantity } from '../../domain/ingredient/unit-price';
import { TimezoneUtil } from '../../utils/timezone.util';

export interface SubmitReimbursementDto {
  purchaseListIds?: string[];
  receiptUrls: string[];
  /** 私有目录里的凭证 key（订单截图），与 receiptUrls 合计 1~10 张 */
  receiptKeys?: string[];
  totalActualCost: number;
  /** 凭证金额（订单实付）；不传表示不核对差额 */
  voucherAmount?: number;
  /** 称重退差/售后退款总额（如盒马缺重退差）；差额 = 凭证金额 - 称重退差 - 报销金额 */
  weightRefundAmount?: number;
  differenceNote?: string;
  // 新增字段
  platformShippingFee?: number;
  platformPackagingFee?: number;
  customFees?: ReimbursementCustomFee[];
}

export interface ReviewReimbursementDto {
  decision: 'APPROVE' | 'REJECT' | 'REQUIRES_RESUBMIT';
  comment?: string;
  /** 线下现买报销审核通过时，管理员勾选要同步入库的 PurchaseRecord id 列表 */
  inboundRecordIds?: string[];
  /** 已明确知悉存在盘点强冲突仍要入库时传 true */
  acknowledgeConflicts?: boolean;
}

export interface OfflineReimbursementItemDto {
  ingredientId: string;
  procurementSkuId?: string | null;
  quantity: number;
  unit: string;
  actualCost: number;
  /** 临时容量按净含量（g/ml）直接录入，不绑定网购包装 SKU，防止串价 */
  directNetContent?: boolean;
}

export interface SubmitOfflineReimbursementDto {
  /** 购买渠道 code，默认 '农贸市场' */
  channel?: string;
  /** 购买日期 YYYY-MM-DD */
  purchaseDate: string;
  items: OfflineReimbursementItemDto[];
  receiptUrls: string[];
  receiptKeys?: string[];
  receiptHashes?: string[];
  notes?: string;
  clientRequestId?: string;
}

export type StocktakeConflictLevel = 'NONE' | 'SAME_DAY' | 'HARD';

export interface OfflineInboundItemView {
  recordId: string;
  purchaseItemId: string;
  ingredientId: string;
  ingredientName: string;
  procurementSkuId: string | null;
  procurementSkuName: string | null;
  productModel: string | null;
  purchaseUnit: string | null;
  quantity: number;
  baseQuantity: number;
  baseUnit: string;
  actualCost: number;
  alreadyInbounded: boolean;
  conflictLevel: StocktakeConflictLevel;
  conflictAt: string | null;
  stocktakeStatus: string | null;
  recommendedInbound: boolean;
}

export interface OfflineInboundSummary {
  isOfflineDirect: boolean;
  purchaseListId: string | null;
  purchaseDate: string | null;
  channelCode: string | null;
  channelLabel: string | null;
  hasHardConflict: boolean;
  hasSameDayNotice: boolean;
  items: OfflineInboundItemView[];
}

/** 价格对比里的一条历史采购（折算到同一个展示单位） */
export interface PriceComparisonPoint {
  recordId: string;
  purchasedAt: string;
  procurementSkuId: string | null;
  procurementSkuName: string | null;
  productModel: string | null;
  purchaseChannelName: string | null;
  priceValue: number;
  priceText: string;
  /** 当前这条采购相对这一条历史价的涨跌；0 表示持平 */
  deltaRate: number | null;
  /** 这一行是否正好等于当前单据的「上次单价」 */
  isBaseline: boolean;
}

export interface PurchaseRecordPriceComparisonView {
  current: {
    recordId: string;
    ingredientId: string;
    ingredientName: string;
    procurementSkuId: string | null;
    procurementSkuName: string | null;
    productModel: string | null;
    purchaseChannelName: string | null;
    purchasedAt: string;
    priceValue: number;
    priceText: string;
    unitLabel: string;
    previousPriceValue: number | null;
    previousPriceText: string | null;
    deltaRate: number | null;
  };
  /** 同原料、其他商品：最近 5 条采购流水 */
  sameIngredientOthers: PriceComparisonPoint[];
  /** 同商品：最近 5 条采购流水 */
  sameSkuHistory: PriceComparisonPoint[];
}

interface PreparedReimbursementSubmission {
  purchaseLists: PurchaseList[];
  purchaseListIds: string[];
  totalEstimatedCost: number;
  normalizedCustomFees: ReimbursementCustomFee[];
  purchaseListsTotal: number;
  calculatedTotal: number;
  receiptKeys: string[];
  voucherAmount: number | null;
  weightRefundAmount: number | null;
  differenceAmount: number | null;
}

@Injectable()
export class ReimbursementService {
  private readonly logger = new Logger(ReimbursementService.name);

  constructor(
    @Inject(REIMBURSEMENT_REPOSITORY)
    private readonly reimbursementRepository: ReimbursementRepository,
    @Inject(PURCHASE_LIST_REPOSITORY)
    private readonly purchaseListRepository: PurchaseListRepository,
    private readonly cosService: TencentCosService,
    private readonly ingredientPricingService: IngredientPricingService,
    private readonly purchaseOrderImportService: PurchaseOrderImportService,
    private readonly prisma: PrismaService,
    @Optional()
    private readonly inventoryService?: InventoryService,
    @Optional()
    private readonly platformOptions?: PlatformOptionsService,
  ) {}

  /**
   * 记一条审核事件（2026-11-07）
   * 只追加不改写：状态会被下一次操作覆盖，事件不会。
   */
  private async recordReviewEvent(
    db: { user: any; reimbursementReviewEvent: any },
    params: {
      reimbursementId: string;
      action:
        | 'SUBMIT'
        | 'RESUBMIT'
        | 'APPROVE'
        | 'REJECT'
        | 'REQUIRE_RESUBMIT'
        | 'REVERT';
      actorId?: string | null;
      fromStatus?: ReimbursementStatus | null;
      toStatus?: ReimbursementStatus | null;
      comment?: string | null;
    },
  ): Promise<void> {
    let actorName: string | null = null;

    if (params.actorId) {
      const actor = await db.user
        .findUnique({
          where: { id: params.actorId },
          select: { nickname: true },
        })
        .catch(() => null);
      actorName = actor?.nickname ?? null;
    }

    await db.reimbursementReviewEvent.create({
      data: {
        reimbursementId: params.reimbursementId,
        action: params.action,
        actorId: params.actorId ?? null,
        actorName,
        fromStatus: params.fromStatus ?? null,
        toStatus: params.toStatus ?? null,
        comment: params.comment ? params.comment.slice(0, 200) : null,
      },
    });
  }

  /**
   * 生成报销单号
   * 格式: BX + YYYYMMDD + 4位流水号
   * 示例: BX202601100001
   *
   * 2026-11-14 事故：原来按「当天已有几张 + 1」编号，用户删掉当天较早的一张后
   * 计数倒退，重交时又生成一个已在用的单号，撞唯一约束。
   * 现在改成「当天用过的最大流水号 + 1」；日期也统一按上海日历日，
   * 避免凌晨 0-8 点提交时单号写成前一天。
   */
  async generateClaimNumber(now: Date = new Date()): Promise<string> {
    const dateString = TimezoneUtil.shanghaiDateKey(now).replace(/-/g, '');
    const prefix = `BX${dateString}`;

    const used = await this.reimbursementRepository.findClaimNumbersByPrefix(
      prefix,
    );
    const maxSequence = used.reduce((max, claimNumber) => {
      const suffix = claimNumber.slice(prefix.length);
      if (!/^\d+$/.test(suffix)) return max;
      return Math.max(max, Number(suffix));
    }, 0);

    return `${prefix}${String(maxSequence + 1).padStart(4, '0')}`;
  }

  /**
   * 撞号时自动换号重提（两个人同时提交会算出同一个流水号）。
   * 只对 claim_number 唯一约束重试，其他错误照常抛出。
   */
  private isClaimNumberConflict(error: unknown): boolean {
    const err = error as { code?: string; meta?: { target?: unknown } };
    if (err?.code !== 'P2002') return false;

    const target = err.meta?.target;
    const fields = Array.isArray(target)
      ? target.map((field) => String(field))
      : [String(target ?? '')];

    return fields.some((field) => field.includes('claim_number'));
  }

  private async prepareReimbursementSubmission(
    dto: SubmitReimbursementDto,
    options?: { reimbursementId?: string },
  ): Promise<PreparedReimbursementSubmission> {
    const purchaseListIds = dto.purchaseListIds || [];

    if (new Set(purchaseListIds).size !== purchaseListIds.length) {
      throw new BadRequestException('同一采购清单不能重复提交');
    }

    // 验证发票照片：公开 URL + 私有 key 合计 1~10 张
    const receiptKeys = (dto.receiptKeys || []).map((key) => key.trim()).filter(Boolean);
    const receiptCount = dto.receiptUrls.length + receiptKeys.length;
    if (receiptCount === 0) {
      throw new BadRequestException('至少需要一张发票照片');
    }
    if (receiptCount > 10) {
      throw new BadRequestException('最多只能上传10张发票照片');
    }

    if (dto.totalActualCost <= 0) {
      throw new BadRequestException('实际采购总额必须大于0');
    }

    // 私有凭证必须来自这些清单下已确认的订单截图，不能拿任意 COS key。
    if (receiptKeys.length > 0) {
      const allowed =
        await this.purchaseOrderImportService.getAllowedReceiptKeys(
          purchaseListIds,
        );
      const invalid = receiptKeys.filter((key) => !allowed.has(key));
      if (invalid.length > 0) {
        throw new BadRequestException(
          '有凭证图片不属于本次采购清单的订单截图，请重新提交',
        );
      }
    }

    // 查询所有采购清单（如果有）
    const purchaseLists: PurchaseList[] = [];
    let totalEstimatedCost = 0;

    for (const listId of purchaseListIds) {
      const list = await this.purchaseListRepository.findById(listId);
      if (!list) {
        throw new BadRequestException(`未找到采购清单：${listId}`);
      }

      // 验证采购清单状态
      if (list.status !== PurchaseListStatus.COMPLETED) {
        throw new BadRequestException(
          '这张采购清单还没确认采购完成，请先回到清单点「确认采购完成」再报销',
        );
      }

      // 作废的补货记录（取消/退款）不能再报销。
      if (list.voidedAt) {
        throw new BadRequestException(
          '这张采购清单已作废（取消/退款），不能再报销',
        );
      }

      // 验证采购清单未被其他报销单关联
      const allowedReimbursementId = options?.reimbursementId;
      if (
        list.reimbursementId &&
        list.reimbursementId !== allowedReimbursementId
      ) {
        // 2026-11-14：原来只抛出清单 UUID，前端提示被截断后只剩一串编号，
        // 看不出是「已经交过了」。这里带上报销单号，告诉用户下一步去哪。
        const linked = await this.reimbursementRepository.findById(
          list.reimbursementId,
        );
        const claimNumber = linked?.claimNumber
          ? `（单号 ${linked.claimNumber}）`
          : '';
        throw new BadRequestException(
          `这张采购清单已经提交过报销${claimNumber}，不用再交一次；要改金额，请先到「我的报销」里处理那张单`,
        );
      }

      purchaseLists.push(list);
      totalEstimatedCost += list.totalEstimatedCost;
    }

    // 非日采（补货/包材）不能把运费和包装费算进这条线（2026-11-04 规则）
    const hasDailyList = purchaseLists.some(
      (list) => list.kind === PurchaseListKind.ORDER_DEMAND,
    );
    const hasNonDailyList = purchaseLists.some(
      (list) => list.kind !== PurchaseListKind.ORDER_DEMAND,
    );
    if (
      hasNonDailyList &&
      (Number(dto.platformShippingFee || 0) > 0 ||
        Number(dto.platformPackagingFee || 0) > 0)
    ) {
      if (!hasDailyList) {
        throw new BadRequestException(
          '补货/包材清单不能填运费和包装费，请只记商品金额',
        );
      }
    }

    // 计算采购清单总金额
    // 补货记录用「实付 − 个人商品」（reimbursementAmount）；历史补货单没有这个字段时退回原口径。
    const purchaseListsTotal = purchaseLists.reduce((sum, list) => {
      const amount =
        list.kind === PurchaseListKind.STOCK_REPLENISHMENT &&
        list.reimbursementAmount !== null &&
        list.reimbursementAmount !== undefined
          ? Number(list.reimbursementAmount)
          : Number(list.totalActualCost ?? list.totalEstimatedCost);
      return sum + amount;
    }, 0);

    const normalizedCustomFees =
      dto.customFees?.map((fee) => ({
        category: fee.category,
        description: fee.description?.trim() || undefined,
        amount: fee.amount || 0,
      })) || [];

    // 计算自定义费用总额
    const customFeesTotal = normalizedCustomFees.reduce(
      (sum, fee) => sum + (fee.amount || 0),
      0,
    );

    // 验证自定义费用数组中的每一项
    if (normalizedCustomFees.length > 0) {
      normalizedCustomFees.forEach((fee, index) => {
        if (
          fee.category &&
          !REIMBURSEMENT_CUSTOM_FEE_CATEGORIES.includes(fee.category)
        ) {
          throw new BadRequestException(
            `Custom fee at index ${index} has invalid category`,
          );
        }
        if (!fee.description && !fee.category) {
          throw new BadRequestException(
            `Custom fee at index ${index} must have a category or description`,
          );
        }
        if (fee.amount < 0) {
          throw new BadRequestException(
            `Custom fee at index ${index} has negative amount`,
          );
        }
      });
    }

    // 验证总金额
    const calculatedTotal =
      purchaseListsTotal +
      (dto.platformShippingFee || 0) +
      (dto.platformPackagingFee || 0) +
      customFeesTotal;

    if (Math.abs(dto.totalActualCost - calculatedTotal) > 0.01) {
      throw new BadRequestException(
        `报销总金额与费用明细不匹配。期望: ¥${calculatedTotal.toFixed(2)}, 实际: ¥${dto.totalActualCost.toFixed(2)}`,
      );
    }

    const claimedRounded = Math.round(Number(dto.totalActualCost) * 100) / 100;
    const voucherAmount =
      dto.voucherAmount === undefined || dto.voucherAmount === null
        ? null
        : Math.round(Number(dto.voucherAmount) * 100) / 100;
    const weightRefundAmount =
      dto.weightRefundAmount === undefined || dto.weightRefundAmount === null
        ? null
        : Math.round(Number(dto.weightRefundAmount) * 100) / 100;
    if (weightRefundAmount !== null) {
      if (!Number.isFinite(weightRefundAmount) || weightRefundAmount < 0) {
        throw new BadRequestException('称重退差金额无效');
      }
    }
    const effectiveRefund = weightRefundAmount ?? 0;
    if (voucherAmount !== null) {
      if (!Number.isFinite(voucherAmount) || voucherAmount < 0) {
        throw new BadRequestException('凭证金额无效');
      }
      const netVoucher =
        Math.round((voucherAmount - effectiveRefund) * 100) / 100;
      if (netVoucher < claimedRounded) {
        throw new BadRequestException(
          effectiveRefund > 0
            ? `报销金额（¥${claimedRounded.toFixed(2)}）不能超过扣除退差后的凭证净额（¥${netVoucher.toFixed(2)}）`
            : `报销金额（¥${claimedRounded.toFixed(2)}）不能超过凭证金额（¥${voucherAmount.toFixed(2)}）`,
        );
      }
    }
    const differenceAmount =
      voucherAmount === null
        ? null
        : Math.round((voucherAmount - effectiveRefund - claimedRounded) * 100) /
          100;
    if (differenceAmount !== null && differenceAmount < 0) {
      throw new BadRequestException('差额不能为负');
    }

    this.logger.log(
      `Validated reimbursement cost details: purchaseLists=¥${purchaseListsTotal}, ` +
        `shipping=¥${dto.platformShippingFee || 0}, packaging=¥${dto.platformPackagingFee || 0}, ` +
        `custom=¥${customFeesTotal}, weightRefund=¥${effectiveRefund}, total=¥${dto.totalActualCost}`,
    );

    return {
      purchaseLists,
      purchaseListIds,
      totalEstimatedCost,
      normalizedCustomFees,
      purchaseListsTotal,
      calculatedTotal,
      receiptKeys,
      voucherAmount,
      weightRefundAmount: effectiveRefund > 0 ? effectiveRefund : null,
      differenceAmount,
    };
  }

  /**
   * 提交报销申请
   */
  async submitReimbursement(
    dto: SubmitReimbursementDto,
    submittedById: string,
  ): Promise<Reimbursement> {
    const {
      purchaseLists,
      purchaseListIds,
      totalEstimatedCost,
      normalizedCustomFees,
      receiptKeys,
      voucherAmount,
      weightRefundAmount,
      differenceAmount,
    } = await this.prepareReimbursementSubmission(dto);

    this.logger.log(
      `Submitting reimbursement for ${purchaseListIds.length} purchase lists by user ${submittedById}`,
    );

    // 建单 + 生成价格变更放在同一个事务里（2026-11-14 修）：
    // 旧实现先存单、再同步价格，同步失败会留下一张「单子建了、价格没同步」的半成品，
    // 用户重试又撞「已关联到报销单」，前后都走不通。
    //
    // 单号撞车（两个人同时提交、或当天删过单）时整笔回滚换号重来，
    // 最多 3 次；其他错误直接抛给上层。
    const MAX_CLAIM_NUMBER_ATTEMPTS = 3;
    let saved: Reimbursement | null = null;
    let claimNumber = '';
    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_CLAIM_NUMBER_ATTEMPTS; attempt += 1) {
      claimNumber = await this.generateClaimNumber();

      const reimbursement = new Reimbursement({
        claimNumber,
        status: ReimbursementStatus.PENDING_REVIEW,
        totalActualCost: dto.totalActualCost,
        totalEstimatedCost,
        receiptUrls: dto.receiptUrls,
        receiptKeys,
        voucherAmount: voucherAmount ?? undefined,
        weightRefundAmount: weightRefundAmount ?? undefined,
        differenceAmount: differenceAmount ?? undefined,
        differenceNote: dto.differenceNote?.trim() || undefined,
        submittedById,
        submittedAt: new Date(),
        purchaseLists,
        // 新增字段
        platformShippingFee: dto.platformShippingFee,
        platformPackagingFee: dto.platformPackagingFee,
        customFees: normalizedCustomFees,
      });

      try {
        saved = await this.prisma.$transaction(
          async (tx) => {
            const savedReimbursement = await this.reimbursementRepository.save(
              reimbursement,
              tx,
            );
            await this.ingredientPricingService.syncPendingChangesForReimbursement(
              savedReimbursement.id,
              purchaseListIds,
              tx,
            );
            return savedReimbursement;
          },
          { timeout: 20000, maxWait: 10000 },
        );
        break;
      } catch (error) {
        lastError = error;
        if (
          !saved &&
          attempt < MAX_CLAIM_NUMBER_ATTEMPTS &&
          this.isClaimNumberConflict(error)
        ) {
          this.logger.warn(
            `Claim number ${claimNumber} already taken, retrying (attempt ${attempt}/${MAX_CLAIM_NUMBER_ATTEMPTS})`,
          );
          continue;
        }
        throw error;
      }
    }

    if (!saved) {
      throw lastError instanceof Error
        ? lastError
        : new Error('报销单创建失败，请重试');
    }

    // 自动定价只影响「够不够格自动生效」，失败时变更仍留在待审核里等人工放行，
    // 不能让它把一笔已经建好的报销单报成失败。
    try {
      await this.ingredientPricingService.autoApproveEligibleChangesForReimbursement(
        saved.id,
      );
    } catch (error) {
      this.logger.warn(
        `Auto-approve price changes failed for reimbursement ${saved.id}: ${
          (error as Error)?.message
        }`,
      );
    }

    await this.recordReviewEvent(this.prisma, {
      reimbursementId: saved.id,
      action: 'SUBMIT',
      actorId: submittedById,
      toStatus: saved.status,
    });

    this.logger.log(
      `Reimbursement ${saved.id} (${claimNumber}) submitted successfully`,
    );

    return saved;
  }

  /**
   * 规范化并校验线下现买报销的每一项商品：
   * - 按克食材且传重量单位（g/克/斤/两/kg/公斤）→ 自动匹配农贸市场 kg 散称 SKU（或校验传入 SKU）
   * - 包装商品（瓶装油/盒装蛋/补剂/包材）→ 按选定包装 SKU 的换算倍数计算
   */
  private async resolveOfflineReimbursementLines(
    items: OfflineReimbursementItemDto[],
    channelCode: string,
    purchaseDateAt: Date,
  ): Promise<{
    totalActualCost: number;
    lines: Array<{
      ingredientId: string;
      ingredientName: string;
      ingredientType: string;
      baseUnit: string;
      procurementSkuId: string | null;
      procurementSkuName: string | null;
      productModel: string | null;
      purchaseChannel: string;
      purchaseChannelName: string;
      quantityNeeded: number;
      quantityUnit: string;
      actualPackageCount: number;
      actualPackageSize: number;
      actualPackageUnit: string;
      actualBaseQuantity: number;
      actualCost: number;
      packagingTextSnapshot: string | null;
      purchasedAt: Date;
    }>;
  }> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('请至少添加一项购买的商品');
    }

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const round3 = (n: number) => Math.round(n * 1000) / 1000;

    let channelLabel = channelCode;
    if (this.platformOptions) {
      const channelItems = await this.platformOptions.listSet(PURCHASE_CHANNEL_SET);
      const matched = channelItems.find((c) => c.code === channelCode);
      if (matched?.label) channelLabel = matched.label;
    }

    const lines: Array<{
      ingredientId: string;
      ingredientName: string;
      ingredientType: string;
      baseUnit: string;
      procurementSkuId: string | null;
      procurementSkuName: string | null;
      productModel: string | null;
      purchaseChannel: string;
      purchaseChannelName: string;
      quantityNeeded: number;
      quantityUnit: string;
      actualPackageCount: number;
      actualPackageSize: number;
      actualPackageUnit: string;
      actualBaseQuantity: number;
      actualCost: number;
      packagingTextSnapshot: string | null;
      purchasedAt: Date;
    }> = [];

    let totalActualCost = 0;

    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      const quantity = Number(raw?.quantity);
      const actualCost = round2(Number(raw?.actualCost));
      const unitInput = String(raw?.unit || '').trim();

      if (!raw?.ingredientId) {
        throw new BadRequestException(`第 ${i + 1} 项未选择食材或商品`);
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new BadRequestException(`第 ${i + 1} 项数量/重量必须大于 0`);
      }
      if (!Number.isFinite(actualCost) || actualCost <= 0) {
        throw new BadRequestException(`第 ${i + 1} 项实付金额必须大于 0`);
      }

      const ingredient = await this.prisma.ingredient.findUnique({
        where: { id: raw.ingredientId },
        select: {
          id: true,
          name: true,
          type: true,
          baseUnit: true,
          purchaseUnit: true,
          purchaseToBaseRatio: true,
        },
      });
      if (!ingredient) {
        throw new BadRequestException(`第 ${i + 1} 项对应的原料不存在`);
      }

      const baseUnitUpper = String(ingredient.baseUnit || '').toUpperCase();
      const normalizedUnit = unitInput.toLowerCase();

      if (raw.directNetContent === true) {
        if (baseUnitUpper !== 'G' && baseUnitUpper !== 'ML') {
          throw new BadRequestException(
            '按个/件计量的商品不支持按克或毫升录入',
          );
        }
        const isValidDirectUnit =
          baseUnitUpper === 'G'
            ? normalizedUnit === 'g' || normalizedUnit === '克'
            : normalizedUnit === 'ml' || normalizedUnit === '毫升';
        if (!isValidDirectUnit) {
          throw new BadRequestException(
            baseUnitUpper === 'G'
              ? `「${ingredient.name}」按净含量录入时单位须为克(g)`
              : `「${ingredient.name}」按净含量录入时单位须为毫升(ml)`,
          );
        }
        const canonicalUnit = baseUnitUpper === 'ML' ? 'ml' : 'g';
        const directQty = round3(quantity);
        lines.push({
          ingredientId: ingredient.id,
          ingredientName: ingredient.name,
          ingredientType: ingredient.type,
          baseUnit: ingredient.baseUnit,
          procurementSkuId: null,
          procurementSkuName: ingredient.name,
          productModel:
            baseUnitUpper === 'ML'
              ? '临时规格'
              : ingredient.type === 'FOOD'
                ? '散称'
                : '临时规格',
          purchaseChannel: channelCode,
          purchaseChannelName: channelLabel,
          quantityNeeded: directQty,
          quantityUnit: canonicalUnit,
          actualPackageCount: directQty,
          actualPackageSize: 1,
          actualPackageUnit: canonicalUnit,
          actualBaseQuantity: directQty,
          actualCost,
          packagingTextSnapshot: '按净含量录入',
          purchasedAt: purchaseDateAt,
        });
        totalActualCost = round2(totalActualCost + actualCost);
        continue;
      }

      const weightRatio = weightUnitToBaseRatio(unitInput);
      const isWeightFood =
        ingredient.type === 'FOOD' &&
        baseUnitUpper === 'G' &&
        weightRatio !== undefined;

      let sku: any = null;
      if (raw.procurementSkuId) {
        sku = await this.prisma.procurementSku.findFirst({
          where: {
            id: raw.procurementSkuId,
            ingredientId: ingredient.id,
          },
          select: {
            id: true,
            name: true,
            productModel: true,
            purchaseChannel: true,
            purchaseUnit: true,
            purchaseToBaseRatio: true,
            packaging: true,
          },
        });
        if (!sku) {
          throw new BadRequestException(`「${ingredient.name}」所选商品无效，请重选`);
        }
      } else if (isWeightFood) {
        sku = await this.prisma.procurementSku.findFirst({
          where: {
            ingredientId: ingredient.id,
            isActive: true,
            purchaseChannel: channelCode,
            purchaseUnit: { in: ['kg', 'KG', 'Kg'] },
          },
          orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
          select: {
            id: true,
            name: true,
            productModel: true,
            purchaseChannel: true,
            purchaseUnit: true,
            purchaseToBaseRatio: true,
            packaging: true,
          },
        });
        if (!sku && channelCode !== '农贸市场') {
          sku = await this.prisma.procurementSku.findFirst({
            where: {
              ingredientId: ingredient.id,
              isActive: true,
              purchaseChannel: '农贸市场',
              purchaseUnit: { in: ['kg', 'KG', 'Kg'] },
            },
            orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
            select: {
              id: true,
              name: true,
              productModel: true,
              purchaseChannel: true,
              purchaseUnit: true,
              purchaseToBaseRatio: true,
              packaging: true,
            },
          });
        }
      } else {
        sku = await this.prisma.procurementSku.findFirst({
          where: {
            ingredientId: ingredient.id,
            isActive: true,
          },
          orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
          select: {
            id: true,
            name: true,
            productModel: true,
            purchaseChannel: true,
            purchaseUnit: true,
            purchaseToBaseRatio: true,
            packaging: true,
          },
        });
      }

      if (isWeightFood && weightRatio !== undefined) {
        const baseQuantity = round3(quantity * weightRatio);
        const qtyKg = round3(baseQuantity / 1000);
        lines.push({
          ingredientId: ingredient.id,
          ingredientName: ingredient.name,
          ingredientType: ingredient.type,
          baseUnit: ingredient.baseUnit,
          procurementSkuId: sku?.id ?? null,
          procurementSkuName: sku?.name ?? ingredient.name,
          productModel: sku?.productModel ?? '散称',
          purchaseChannel: channelCode,
          purchaseChannelName: channelLabel,
          quantityNeeded: qtyKg,
          quantityUnit: 'kg',
          actualPackageCount: qtyKg,
          actualPackageSize: 1000,
          actualPackageUnit: 'kg',
          actualBaseQuantity: baseQuantity,
          actualCost,
          packagingTextSnapshot: '散称',
          purchasedAt: purchaseDateAt,
        });
      } else {
        const ratio =
          sku?.purchaseToBaseRatio && Number(sku.purchaseToBaseRatio) > 0
            ? Number(sku.purchaseToBaseRatio)
            : Number(ingredient.purchaseToBaseRatio) > 0
              ? Number(ingredient.purchaseToBaseRatio)
              : 1;
        const unit =
          unitInput || sku?.purchaseUnit || ingredient.purchaseUnit || ingredient.baseUnit;
        const baseQuantity = round3(quantity * ratio);
        const printedText = (sku?.packaging as any)?.printedText;
        lines.push({
          ingredientId: ingredient.id,
          ingredientName: ingredient.name,
          ingredientType: ingredient.type,
          baseUnit: ingredient.baseUnit,
          procurementSkuId: sku?.id ?? null,
          procurementSkuName: sku?.name ?? ingredient.name,
          productModel: sku?.productModel ?? null,
          purchaseChannel: sku?.purchaseChannel || channelCode,
          purchaseChannelName:
            sku?.purchaseChannel === '农贸市场'
              ? channelLabel
              : sku?.purchaseChannel || channelLabel,
          quantityNeeded: round3(quantity),
          quantityUnit: unit,
          actualPackageCount: round3(quantity),
          actualPackageSize: ratio,
          actualPackageUnit: unit,
          actualBaseQuantity: baseQuantity,
          actualCost,
          packagingTextSnapshot:
            typeof printedText === 'string' && printedText.trim()
              ? printedText.trim()
              : sku?.productModel || null,
          purchasedAt: purchaseDateAt,
        });
      }

      totalActualCost = round2(totalActualCost + actualCost);
    }

    return { totalActualCost, lines };
  }

  private async normalizeOfflineChannelCode(channel?: string): Promise<string> {
    const raw = String(channel || '').trim();
    if (!raw || raw === '农贸市场 / 线下散买' || raw === '农贸市场/线下散买') {
      return '农贸市场';
    }
    if (this.platformOptions) {
      const items = await this.platformOptions.listSet(PURCHASE_CHANNEL_SET);
      const options = items.map((item) => {
        const extra = (item.extra ?? {}) as Record<string, unknown>;
        return {
          code: item.code,
          label: item.label || item.code,
          aliases: Array.isArray(extra.aliases)
            ? extra.aliases.map((a) => String(a))
            : [],
        };
      });
      return canonicalChannelCode(raw, options) || '农贸市场';
    }
    return raw;
  }

  private parseOfflinePurchaseDate(dateText: string): Date {
    const trimmed = String(dateText || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      throw new BadRequestException('请选择正确的购买日期');
    }
    const todayKey = TimezoneUtil.shanghaiDateKey(new Date());
    if (trimmed > todayKey) {
      throw new BadRequestException('购买日期不能晚于今天');
    }
    const parsed = new Date(`${trimmed}T12:00:00+08:00`);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('购买日期格式无效');
    }
    return parsed;
  }

  /**
   * 线下现买一站式报销提交（2026-12-19）：
   * - 极简总额口径：totalActualCost = SUM(items.actualCost)，无单独实付/无抹零分摊
   * - 生成独立 PurchaseList (kind = OFFLINE_REIMBURSEMENT)，不进补货列表、不计在途、审批后才计财务支出
   * - 支持 clientRequestId 防连点幂等
   */
  async submitOfflineReimbursement(
    dto: SubmitOfflineReimbursementDto,
    submittedById: string,
  ): Promise<Reimbursement> {
    const clientRequestId = dto.clientRequestId?.trim() || undefined;
    if (clientRequestId) {
      const existing = await this.prisma.reimbursement.findUnique({
        where: { clientRequestId },
        select: { id: true, submittedById: true },
      });
      if (existing && existing.submittedById === submittedById) {
        const found = await this.reimbursementRepository.findById(existing.id);
        if (found) return found;
      }
    }

    const receiptUrls = (dto.receiptUrls || []).map((u) => String(u).trim()).filter(Boolean);
    const receiptKeys = (dto.receiptKeys || []).map((k) => String(k).trim()).filter(Boolean);
    const receiptHashes = Array.from(
      new Set((dto.receiptHashes || []).map((h) => String(h).trim()).filter(Boolean)),
    );
    const receiptCount = receiptUrls.length + receiptKeys.length;
    if (receiptCount === 0) {
      throw new BadRequestException('请至少上传一张付款截图或收据');
    }
    if (receiptCount > 10) {
      throw new BadRequestException('最多只能上传 10 张付款凭证');
    }

    const channelCode = await this.normalizeOfflineChannelCode(dto.channel);
    const purchaseDateAt = this.parseOfflinePurchaseDate(dto.purchaseDate);
    const { totalActualCost, lines } = await this.resolveOfflineReimbursementLines(
      dto.items,
      channelCode,
      purchaseDateAt,
    );

    const MAX_CLAIM_NUMBER_ATTEMPTS = 5;
    let saved: Reimbursement | null = null;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= MAX_CLAIM_NUMBER_ATTEMPTS; attempt++) {
      const claimNumber = await this.generateClaimNumber();
      const reimbursementId = randomUUID();
      const purchaseListId = randomUUID();
      const now = new Date();

      try {
        saved = await this.prisma.$transaction(
          async (tx) => {
            await tx.reimbursement.create({
              data: {
                id: reimbursementId,
                claimNumber,
                status: ReimbursementStatus.PENDING_REVIEW as any,
                totalActualCost,
                totalEstimatedCost: totalActualCost,
                receiptUrls,
                receiptKeys,
                receiptHashes,
                notes: dto.notes?.trim().slice(0, 300) || null,
                clientRequestId: clientRequestId ?? null,
                submittedById,
                submittedAt: now,
                platformShippingFee: 0,
                platformPackagingFee: 0,
                customFees: [],
                paymentProofUrls: [],
                paymentProofKeys: [],
                createdAt: now,
                updatedAt: now,
              },
            });

            await tx.purchaseList.create({
              data: {
                id: purchaseListId,
                targetDate: purchaseDateAt,
                kind: PurchaseListKind.OFFLINE_REIMBURSEMENT as any,
                status: PurchaseListStatus.COMPLETED as any,
                totalEstimatedCost: totalActualCost,
                itemCount: lines.length,
                createdById: submittedById,
                sourceOrderIds: [],
                reimbursementId,
                isDraft: false,
                channel: channelCode,
                orderPlacedAt: purchaseDateAt,
                completedAt: now,
                completedById: submittedById,
                subtotalAmount: totalActualCost,
                shippingFee: 0,
                packagingFee: 0,
                discountAmount: 0,
                paidAmount: totalActualCost,
                personalAmount: 0,
                reimbursementAmount: totalActualCost,
                payerType: 'PERSONAL',
                payerUserId: submittedById,
                createdAt: now,
                updatedAt: now,
              },
            });

            for (const line of lines) {
              const itemId = randomUUID();
              await tx.purchaseItem.create({
                data: {
                  id: itemId,
                  purchaseListId,
                  ingredientId: line.ingredientId,
                  ingredientName: line.ingredientName,
                  type: line.ingredientType as any,
                  procurementSkuId: line.procurementSkuId,
                  procurementSkuName: line.procurementSkuName,
                  productModel: line.productModel,
                  purchaseChannel: line.purchaseChannel,
                  quantityNeeded: line.quantityNeeded,
                  quantityUnit: line.quantityUnit,
                  displayUnit: line.quantityUnit,
                  estimatedCost: line.actualCost,
                },
              });

              await tx.purchaseRecord.create({
                data: {
                  id: randomUUID(),
                  purchaseListId,
                  purchaseItemId: itemId,
                  ingredientId: line.ingredientId,
                  ingredientName: line.ingredientName,
                  procurementSkuId: line.procurementSkuId,
                  procurementSkuName: line.procurementSkuName,
                  productModel: line.productModel,
                  purchaseChannel: line.purchaseChannel,
                  purchaseChannelName: line.purchaseChannelName,
                  actualQuantity: line.quantityNeeded,
                  actualCost: line.actualCost,
                  actualPackageCount: line.actualPackageCount,
                  actualPackageSize: line.actualPackageSize,
                  actualPackageUnit: line.actualPackageUnit,
                  actualBaseQuantity: line.actualBaseQuantity,
                  actualBaseUnit: line.baseUnit as any,
                  packagingTextSnapshot: line.packagingTextSnapshot,
                  purchasedAt: line.purchasedAt,
                  inboundVersion: 0,
                },
              });
            }

            await this.ingredientPricingService.syncPendingChangesForReimbursement(
              reimbursementId,
              [purchaseListId],
              tx,
            );

            await this.recordReviewEvent(tx, {
              reimbursementId,
              action: 'SUBMIT',
              actorId: submittedById,
              toStatus: ReimbursementStatus.PENDING_REVIEW,
            });

            const full = await tx.reimbursement.findUnique({
              where: { id: reimbursementId },
              include: {
                purchaseLists: { include: { items: true } },
                submittedBy: { select: { id: true, nickname: true, phone: true, role: true } },
                reviewedBy: { select: { id: true, nickname: true, phone: true } },
              },
            });
            return Reimbursement.fromPrisma(full!);
          },
          { timeout: 20000, maxWait: 10000 },
        );
        break;
      } catch (error: any) {
        lastError = error;
        if (attempt < MAX_CLAIM_NUMBER_ATTEMPTS && this.isClaimNumberConflict(error)) {
          continue;
        }
        throw error;
      }
    }

    if (!saved) {
      throw lastError instanceof Error
        ? lastError
        : new Error('线下报销单创建失败，请重试');
    }

    try {
      await this.ingredientPricingService.autoApproveEligibleChangesForReimbursement(
        saved.id,
      );
    } catch (error) {
      this.logger.warn(
        `Auto-approve price changes failed for offline reimbursement ${saved.id}: ${(error as Error)?.message}`,
      );
    }

    return saved;
  }

  /**
   * 线下现买报销修改重提（2026-12-19）：
   * 支持退回后在同一张表单直接修改重量、增删食材、更换付款截图和备注。
   */
  async resubmitOfflineReimbursement(
    id: string,
    dto: SubmitOfflineReimbursementDto,
    actorUserId: string,
    isAdmin = false,
  ): Promise<Reimbursement> {
    const existing = await this.prisma.reimbursement.findUnique({
      where: { id },
      include: {
        purchaseLists: { select: { id: true, kind: true, arrivedAt: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException(`未找到报销单：${id}`);
    }
    if (
      existing.status !== ReimbursementStatus.REJECTED &&
      existing.status !== ReimbursementStatus.REQUIRES_RESUBMIT
    ) {
      throw new BadRequestException(
        `只有已驳回或需重提的报销单才能修改重提。当前状态：${existing.status}`,
      );
    }
    if (!isAdmin && existing.submittedById !== actorUserId) {
      throw new ForbiddenException('只能修改自己提交的报销单');
    }
    const offlineList = existing.purchaseLists.find(
      (list) => String(list.kind) === PurchaseListKind.OFFLINE_REIMBURSEMENT,
    );
    if (!offlineList) {
      throw new BadRequestException('这张单据不是线下现买报销，请走普通重新提交流程');
    }
    if (offlineList.arrivedAt) {
      throw new BadRequestException('该单已产生入库记录，不能直接覆盖重提');
    }

    const receiptUrls = (dto.receiptUrls || []).map((u) => String(u).trim()).filter(Boolean);
    const receiptKeys = (dto.receiptKeys || []).map((k) => String(k).trim()).filter(Boolean);
    const receiptHashes = Array.from(
      new Set((dto.receiptHashes || []).map((h) => String(h).trim()).filter(Boolean)),
    );
    if (receiptUrls.length + receiptKeys.length === 0) {
      throw new BadRequestException('请至少上传一张付款截图或收据');
    }
    if (receiptUrls.length + receiptKeys.length > 10) {
      throw new BadRequestException('最多只能上传 10 张付款凭证');
    }

    const channelCode = await this.normalizeOfflineChannelCode(dto.channel);
    const purchaseDateAt = this.parseOfflinePurchaseDate(dto.purchaseDate);
    const { totalActualCost, lines } = await this.resolveOfflineReimbursementLines(
      dto.items,
      channelCode,
      purchaseDateAt,
    );
    const now = new Date();

    const saved = await this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.reimbursement.updateMany({
          where: {
            id,
            status: {
              in: [
                ReimbursementStatus.REJECTED as any,
                ReimbursementStatus.REQUIRES_RESUBMIT as any,
              ],
            },
          },
          data: {
            status: ReimbursementStatus.PENDING_REVIEW as any,
            totalActualCost,
            totalEstimatedCost: totalActualCost,
            receiptUrls,
            receiptKeys,
            receiptHashes,
            notes: dto.notes?.trim().slice(0, 300) || null,
            reviewedById: null,
            reviewedAt: null,
            reviewComment: null,
            updatedAt: now,
          },
        });
        if (locked.count !== 1) {
          throw new ConflictException('报销单状态已变化，请刷新页面后重试');
        }

        await tx.ingredientPriceChange.deleteMany({
          where: { reimbursementId: id },
        });
        await tx.purchaseRecord.deleteMany({
          where: { purchaseListId: offlineList.id },
        });
        await tx.purchaseItem.deleteMany({
          where: { purchaseListId: offlineList.id },
        });

        await tx.purchaseList.update({
          where: { id: offlineList.id },
          data: {
            targetDate: purchaseDateAt,
            channel: channelCode,
            orderPlacedAt: purchaseDateAt,
            totalEstimatedCost: totalActualCost,
            itemCount: lines.length,
            subtotalAmount: totalActualCost,
            paidAmount: totalActualCost,
            reimbursementAmount: totalActualCost,
            reimbursementId: id,
            updatedAt: now,
          },
        });

        for (const line of lines) {
          const itemId = randomUUID();
          await tx.purchaseItem.create({
            data: {
              id: itemId,
              purchaseListId: offlineList.id,
              ingredientId: line.ingredientId,
              ingredientName: line.ingredientName,
              type: line.ingredientType as any,
              procurementSkuId: line.procurementSkuId,
              procurementSkuName: line.procurementSkuName,
              productModel: line.productModel,
              purchaseChannel: line.purchaseChannel,
              quantityNeeded: line.quantityNeeded,
              quantityUnit: line.quantityUnit,
              displayUnit: line.quantityUnit,
              estimatedCost: line.actualCost,
            },
          });

          await tx.purchaseRecord.create({
            data: {
              id: randomUUID(),
              purchaseListId: offlineList.id,
              purchaseItemId: itemId,
              ingredientId: line.ingredientId,
              ingredientName: line.ingredientName,
              procurementSkuId: line.procurementSkuId,
              procurementSkuName: line.procurementSkuName,
              productModel: line.productModel,
              purchaseChannel: line.purchaseChannel,
              purchaseChannelName: line.purchaseChannelName,
              actualQuantity: line.quantityNeeded,
              actualCost: line.actualCost,
              actualPackageCount: line.actualPackageCount,
              actualPackageSize: line.actualPackageSize,
              actualPackageUnit: line.actualPackageUnit,
              actualBaseQuantity: line.actualBaseQuantity,
              actualBaseUnit: line.baseUnit as any,
              packagingTextSnapshot: line.packagingTextSnapshot,
              purchasedAt: line.purchasedAt,
              inboundVersion: 0,
            },
          });
        }

        await this.ingredientPricingService.syncPendingChangesForReimbursement(
          id,
          [offlineList.id],
          tx,
        );

        await this.recordReviewEvent(tx, {
          reimbursementId: id,
          action: 'RESUBMIT',
          actorId: actorUserId,
          fromStatus: existing.status as any,
          toStatus: ReimbursementStatus.PENDING_REVIEW,
        });

        const full = await tx.reimbursement.findUnique({
          where: { id },
          include: {
            purchaseLists: { include: { items: true } },
            submittedBy: { select: { id: true, nickname: true, phone: true, role: true } },
            reviewedBy: { select: { id: true, nickname: true, phone: true } },
          },
        });
        return Reimbursement.fromPrisma(full!);
      },
      { timeout: 20000, maxWait: 10000 },
    );

    try {
      await this.ingredientPricingService.autoApproveEligibleChangesForReimbursement(
        saved.id,
      );
    } catch (error) {
      this.logger.warn(
        `Auto-approve price changes failed for offline resubmit ${saved.id}: ${(error as Error)?.message}`,
      );
    }

    return saved;
  }

  /**
   * 检查线下现买报销单的两级盘点防重冲突（同时扫描 APPLIED 与 SUBMITTED 容差内已入账行）：
   * - HARD（红警，默认关闭入库）：盘点日 > 购买日，或同日但提交报销后才盘点
   * - SAME_DAY（橙色提醒，默认保留勾选）：同日且提交报销前已盘点，展示精确盘点时间供老板核对付款截图
   * - NONE：无冲突
   */
  async inspectOfflineInboundConflicts(
    reimbursementId: string,
    db: any = this.prisma,
  ): Promise<OfflineInboundSummary> {
    const claim = await db.reimbursement.findUnique({
      where: { id: reimbursementId },
      select: {
        id: true,
        submittedAt: true,
        purchaseLists: {
          where: { kind: PurchaseListKind.OFFLINE_REIMBURSEMENT as any },
          include: {
            records: { orderBy: { createdAt: 'asc' } },
          },
        },
      },
    });

    if (!claim || !claim.purchaseLists || claim.purchaseLists.length === 0) {
      return {
        isOfflineDirect: false,
        purchaseListId: null,
        purchaseDate: null,
        channelCode: null,
        channelLabel: null,
        hasHardConflict: false,
        hasSameDayNotice: false,
        items: [],
      };
    }

    const offlineList = claim.purchaseLists[0];
    const records: any[] = offlineList.records || [];
    const purchaseDateKey = TimezoneUtil.shanghaiDateKey(
      offlineList.orderPlacedAt || offlineList.targetDate || claim.submittedAt,
    );

    let channelLabel: string | null = offlineList.channel || null;
    if (offlineList.channel && this.platformOptions) {
      const items = await this.platformOptions.listSet(PURCHASE_CHANNEL_SET);
      const matched = items.find((c) => c.code === offlineList.channel);
      if (matched?.label) channelLabel = matched.label;
    }

    const recordIds = records.map((r) => r.id);
    const ingredientIds = Array.from(new Set(records.map((r) => r.ingredientId)));

    // 精确判断哪些记录当前处于「已入库且未冲红」状态
    const ledgerEntries: any[] = recordIds.length
      ? await db.inventoryLedgerEntry.findMany({
          where: {
            sourceId: { in: recordIds },
            sourceType: { in: ['PURCHASE_RECORD', 'PURCHASE_RECORD_REVERSAL'] },
          },
          select: {
            sourceId: true,
            sourceType: true,
            sourceVersion: true,
            deltaG: true,
          },
        })
      : [];

    const activeInboundSet = new Set<string>();
    for (const r of records) {
      const version = Number(r.inboundVersion ?? 0);
      if (version <= 0) continue;
      const inCount = ledgerEntries.filter(
        (e) =>
          e.sourceId === r.id &&
          e.sourceType === 'PURCHASE_RECORD' &&
          Number(e.sourceVersion) === version,
      ).length;
      const revCount = ledgerEntries.filter(
        (e) =>
          e.sourceId === r.id &&
          e.sourceType === 'PURCHASE_RECORD_REVERSAL' &&
          Number(e.sourceVersion) === version,
      ).length;
      if (inCount > revCount) {
        activeInboundSet.add(r.id);
      }
    }

    // 查这些原料在 PURCHASE_DATE 当天及之后的已盘点行（含 APPLIED 与 SUBMITTED）
    const dayStartUtc = new Date(`${purchaseDateKey}T00:00:00+08:00`);
    const stocktakeLines: any[] = ingredientIds.length
      ? await db.inventoryStocktakeLine.findMany({
          where: {
            ingredientId: { in: ingredientIds },
            countedQuantityG: { not: null },
            stocktake: {
              status: { in: ['APPLIED', 'SUBMITTED'] },
            },
          },
          include: {
            stocktake: {
              select: { status: true, submittedAt: true, appliedAt: true },
            },
          },
        })
      : [];

    const latestStocktakeByIng = new Map<
      string,
      { at: Date; status: string; dateKey: string }
    >();
    for (const line of stocktakeLines) {
      const effectiveAt: Date | null =
        line.countedAt ?? line.stocktake?.submittedAt ?? line.stocktake?.appliedAt ?? null;
      if (!effectiveAt || effectiveAt.getTime() < dayStartUtc.getTime()) continue;
      const prev = latestStocktakeByIng.get(line.ingredientId);
      if (!prev || effectiveAt.getTime() > prev.at.getTime()) {
        latestStocktakeByIng.set(line.ingredientId, {
          at: effectiveAt,
          status: String(line.stocktake?.status || ''),
          dateKey: TimezoneUtil.shanghaiDateKey(effectiveAt),
        });
      }
    }

    const items: OfflineInboundItemView[] = records.map((r) => {
      const alreadyInbounded = activeInboundSet.has(r.id);
      let conflictLevel: StocktakeConflictLevel = 'NONE';
      let conflictAt: string | null = null;
      let stocktakeStatus: string | null = null;

      if (!alreadyInbounded) {
        const hit = latestStocktakeByIng.get(r.ingredientId);
        if (hit) {
          conflictAt = hit.at.toISOString();
          stocktakeStatus = hit.status;
          if (
            hit.dateKey > purchaseDateKey ||
            (hit.dateKey === purchaseDateKey &&
              claim.submittedAt.getTime() < hit.at.getTime())
          ) {
            conflictLevel = 'HARD';
          } else if (hit.dateKey === purchaseDateKey) {
            conflictLevel = 'SAME_DAY';
          }
        }
      }

      return {
        recordId: r.id,
        purchaseItemId: r.purchaseItemId,
        ingredientId: r.ingredientId,
        ingredientName: r.ingredientName,
        procurementSkuId: r.procurementSkuId ?? null,
        procurementSkuName: r.procurementSkuName ?? null,
        productModel: r.productModel ?? null,
        purchaseUnit: r.actualPackageUnit ?? null,
        quantity: Number(r.actualQuantity ?? 0),
        baseQuantity: Number(r.actualBaseQuantity ?? 0),
        baseUnit: String(r.actualBaseUnit || 'G'),
        actualCost: Number(r.actualCost ?? 0),
        alreadyInbounded,
        conflictLevel,
        conflictAt,
        stocktakeStatus,
        recommendedInbound: !alreadyInbounded && conflictLevel !== 'HARD',
      };
    });

    return {
      isOfflineDirect: true,
      purchaseListId: offlineList.id,
      purchaseDate: purchaseDateKey,
      channelCode: offlineList.channel ?? null,
      channelLabel,
      hasHardConflict: items.some((i) => i.conflictLevel === 'HARD'),
      hasSameDayNotice: items.some((i) => i.conflictLevel === 'SAME_DAY'),
      items,
    };
  }

  /**
   * 统一审核通过核心事务（小程序 + 电脑端共用 + 原子乐观锁防并发重复入库）
   */
  private async finalizeApprovalInTx(
    tx: any,
    reimbursement: Reimbursement,
    options: {
      reviewerId: string | null;
      comment: string;
      inboundRecordIds?: string[];
      acknowledgeConflicts?: boolean;
      extraUpdate?: Record<string, any>;
    },
  ): Promise<Reimbursement> {
    const now = new Date();
    const locked = await tx.reimbursement.updateMany({
      where: {
        id: reimbursement.id,
        status: ReimbursementStatus.PENDING_REVIEW as any,
      },
      data: {
        status: ReimbursementStatus.REIMBURSED as any,
        reviewedById: options.reviewerId,
        reviewedAt: now,
        paidById: options.reviewerId,
        paidAt: now,
        reviewComment: options.comment,
        updatedAt: now,
        ...(options.extraUpdate || {}),
      },
    });
    if (locked.count !== 1) {
      throw new ConflictException('报销单状态已变化，请刷新页面后重试');
    }

    // 线下现买报销：按管理员勾选的记录精准入库，且服务端二次复查盘点强冲突
    const offlineSummary = await this.inspectOfflineInboundConflicts(
      reimbursement.id,
      tx,
    );
    if (offlineSummary.isOfflineDirect) {
      const pendingItems = offlineSummary.items.filter((i) => !i.alreadyInbounded);
      const selectedIds = new Set(
        options.inboundRecordIds !== undefined
          ? options.inboundRecordIds
          : pendingItems.filter((i) => i.recommendedInbound).map((i) => i.recordId),
      );

      const newlyHardConflicted = pendingItems.filter(
        (i) => selectedIds.has(i.recordId) && i.conflictLevel === 'HARD',
      );
      if (newlyHardConflicted.length > 0 && !options.acknowledgeConflicts) {
        const names = newlyHardConflicted.map((i) => i.ingredientName).join('、');
        throw new ConflictException(
          `检测到「${names}」在采购日期后已完成盘点，请刷新核对后再确认是否入库`,
        );
      }

      if (selectedIds.size > 0) {
        if (!this.inventoryService) {
          throw new BadRequestException('库存服务未就绪，暂不能完成入库');
        }
        const selectedRecords = await tx.purchaseRecord.findMany({
          where: {
            id: { in: Array.from(selectedIds) },
            purchaseListId: offlineSummary.purchaseListId!,
          },
          select: {
            id: true,
            ingredientId: true,
            actualBaseQuantity: true,
            procurementSkuId: true,
            inboundVersion: true,
          },
        });
        if (selectedRecords.length > 0) {
          await this.inventoryService.inboundFromPurchaseRecords(
            selectedRecords,
            tx,
          );
          await tx.purchaseList.update({
            where: { id: offlineSummary.purchaseListId! },
            data: {
              arrivedAt: now,
              arrivedById: options.reviewerId,
              updatedById: options.reviewerId,
              updatedAt: now,
            },
          });
        }
      }
    }

    await this.ingredientPricingService.applyApprovedChangesForReimbursement(
      reimbursement.id,
      options.reviewerId,
      options.comment,
      tx,
    );

    await this.recordReviewEvent(tx, {
      reimbursementId: reimbursement.id,
      action: 'APPROVE',
      actorId: options.reviewerId,
      fromStatus: ReimbursementStatus.PENDING_REVIEW,
      toStatus: ReimbursementStatus.REIMBURSED,
      comment: options.comment,
    });

    const full = await tx.reimbursement.findUnique({
      where: { id: reimbursement.id },
      include: {
        purchaseLists: { include: { items: true } },
        submittedBy: { select: { id: true, nickname: true, phone: true, role: true } },
        reviewedBy: { select: { id: true, nickname: true, phone: true } },
      },
    });
    return Reimbursement.fromPrisma(full!);
  }

  /**
   * 判定本次审核是否属于“本人/管理员自审”而免传报销转账凭证：
   * 1. 提交人与审核人为同一账号；
   * 2. 提交人与审核人均为 ADMIN 角色（例如老板用电脑后台 admin 提交、在小程序微信管理员账号审核）。
   */
  private async isSelfReviewExemptFromPaymentProof(
    reimbursement: Reimbursement,
    reviewerId: string,
  ): Promise<boolean> {
    if (
      !!reimbursement.submittedById &&
      reimbursement.submittedById === reviewerId
    ) {
      return true;
    }

    let submittedByRole = reimbursement.submittedBy?.role;
    if (!submittedByRole && reimbursement.submittedById) {
      const submitter = await this.prisma.user.findUnique({
        where: { id: reimbursement.submittedById },
        select: { role: true },
      });
      submittedByRole = submitter?.role;
    }

    if (submittedByRole !== 'ADMIN') {
      return false;
    }

    const reviewer = await this.prisma.user.findUnique({
      where: { id: reviewerId },
      select: { role: true },
    });
    return reviewer?.role === 'ADMIN';
  }

  /**
   * 处理报销单（双端统一审核入口）
   */
  async reviewReimbursement(
    id: string,
    reviewerId: string,
    dto: ReviewReimbursementDto,
  ): Promise<Reimbursement> {
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException(`未找到报销单：${id}`);
    }

    if (reimbursement.status !== ReimbursementStatus.PENDING_REVIEW) {
      throw new ConflictException(
        `只有待审核状态的报销单可以处理。当前状态：${reimbursement.status}`,
      );
    }

    if (dto.decision !== 'APPROVE' && !dto.comment?.trim()) {
      throw new BadRequestException(
        '驳回或要求补充时必须写明原因，员工会看到这段说明',
      );
    }

    const isSelfReview = await this.isSelfReviewExemptFromPaymentProof(
      reimbursement,
      reviewerId,
    );
    const hasPaymentProof = (reimbursement.paymentProofUrls?.length ?? 0) > 0;

    if (dto.decision === 'APPROVE' && !isSelfReview && !hasPaymentProof) {
      throw new BadRequestException('请先上传报销转账凭证，再审核通过');
    }

    const reviewComment =
      dto.comment?.trim() ||
      (isSelfReview && !hasPaymentProof
        ? '本人审核通过（无转账凭证）'
        : '审核通过');

    this.logger.log(
      `Reviewer ${reviewerId} reviewing reimbursement ${id} with decision: ${dto.decision}`,
    );

    const fromStatus = reimbursement.status;
    reimbursement.review(reviewerId, dto.decision, reviewComment);
    const toStatus = reimbursement.status;

    const saved = await this.prisma.$transaction(
      async (tx) => {
        if (dto.decision === 'APPROVE') {
          return this.finalizeApprovalInTx(tx, reimbursement, {
            reviewerId,
            comment: reviewComment,
            inboundRecordIds: dto.inboundRecordIds,
            acknowledgeConflicts: dto.acknowledgeConflicts,
          });
        }

        const locked = await tx.reimbursement.updateMany({
          where: {
            id,
            status: ReimbursementStatus.PENDING_REVIEW as any,
          },
          data: {
            status: toStatus as any,
            reviewedById: reviewerId,
            reviewedAt: new Date(),
            reviewComment,
            updatedAt: new Date(),
          },
        });
        if (locked.count !== 1) {
          throw new ConflictException('报销单状态已变化，请刷新页面后重试');
        }

        await this.ingredientPricingService.rejectChangesForReimbursement(
          id,
          reviewerId,
          reviewComment,
          tx,
        );

        await this.recordReviewEvent(tx, {
          reimbursementId: id,
          action: dto.decision === 'REJECT' ? 'REJECT' : 'REQUIRE_RESUBMIT',
          actorId: reviewerId,
          fromStatus,
          toStatus,
          comment: reviewComment,
        });

        // 仅解绑非线下现买单；线下现买单保持绑定，便于员工直接修改重提，不流入待报池
        await tx.purchaseList.updateMany({
          where: {
            reimbursementId: id,
            kind: { not: PurchaseListKind.OFFLINE_REIMBURSEMENT as any },
          },
          data: { reimbursementId: null },
        });

        const full = await tx.reimbursement.findUnique({
          where: { id },
          include: {
            purchaseLists: { include: { items: true } },
            submittedBy: { select: { id: true, nickname: true, phone: true, role: true } },
            reviewedBy: { select: { id: true, nickname: true, phone: true } },
          },
        });
        return Reimbursement.fromPrisma(full!);
      },
      { timeout: 30000 },
    );

    this.logger.log(
      `Reimbursement ${id} reviewed successfully: ${dto.decision}`,
    );

    return saved;
  }

  /**
   * 撤销审核（2026-11-07；2026-12-19 补齐线下现买精准负库存冲红与盘点保护）
   */
  async revertReimbursement(
    id: string,
    operatorId: string,
    comment?: string,
  ): Promise<Reimbursement & { skippedStocktakeReversals?: string[] }> {
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException(`未找到报销单：${id}`);
    }

    if (reimbursement.status !== ReimbursementStatus.REIMBURSED) {
      throw new ConflictException(
        `只有已报销的报销单可以撤销审核。当前状态：${reimbursement.status}`,
      );
    }

    if (!reimbursement.reviewedAt) {
      throw new BadRequestException('这张报销单没有审核时间，无法撤销审核');
    }

    if (!isWithinRevertWindow(reimbursement.reviewedAt)) {
      throw new BadRequestException(
        '已超过 24 小时撤销窗口，如需修改请联系管理员处理',
      );
    }

    const fromStatus = reimbursement.status;
    const trimmedComment = comment?.trim();
    const revertReason = trimmedComment ? `审核已撤销：${trimmedComment}` : '审核已撤销';
    const skippedStocktakeReversals: string[] = [];

    const saved = await this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.reimbursement.updateMany({
          where: {
            id,
            status: ReimbursementStatus.REIMBURSED as any,
          },
          data: {
            status: ReimbursementStatus.PENDING_REVIEW as any,
            reviewComment: revertReason,
            updatedAt: new Date(),
          },
        });
        if (locked.count !== 1) {
          throw new ConflictException('报销单状态已变化，请刷新页面后重试');
        }

        // 线下现买报销：精准冲红本单已入库流水（允许负库存冲红；入库后已盘点则跳过并提醒）
        const offlineLists = await tx.purchaseList.findMany({
          where: {
            reimbursementId: id,
            kind: PurchaseListKind.OFFLINE_REIMBURSEMENT as any,
          },
          include: { records: true },
        });
        for (const list of offlineLists) {
          let totalActiveInbounded = 0;
          let totalReversedNow = 0;
          for (const record of list.records || []) {
            const version = Number(record.inboundVersion ?? 0);
            if (version <= 0) continue;
            const originals = await tx.inventoryLedgerEntry.findMany({
              where: {
                sourceType: 'PURCHASE_RECORD',
                sourceId: record.id,
                sourceVersion: version,
              },
            });
            if (originals.length === 0) continue;
            const alreadyReversed = await tx.inventoryLedgerEntry.count({
              where: {
                sourceType: 'PURCHASE_RECORD_REVERSAL',
                sourceId: record.id,
                sourceVersion: version,
              },
            });
            if (alreadyReversed > 0) continue;
            totalActiveInbounded += 1;

            const earliestInboundAt = originals.reduce(
              (min: Date, e: any) =>
                e.createdAt.getTime() < min.getTime() ? e.createdAt : min,
              originals[0].createdAt,
            );
            const postInboundStocktakes = await tx.inventoryStocktakeLine.findMany({
              where: {
                ingredientId: record.ingredientId,
                countedQuantityG: { not: null },
                stocktake: { status: { in: ['APPLIED', 'SUBMITTED'] } },
              },
              include: {
                stocktake: {
                  select: { submittedAt: true, appliedAt: true },
                },
              },
            });
            const hasLaterStocktake = postInboundStocktakes.some((line: any) => {
              const eff: Date | null =
                line.countedAt ??
                line.stocktake?.submittedAt ??
                line.stocktake?.appliedAt ??
                null;
              return eff && eff.getTime() > earliestInboundAt.getTime();
            });

            if (hasLaterStocktake) {
              skippedStocktakeReversals.push(record.ingredientName);
              continue;
            }

            await tx.inventoryLedgerEntry.createMany({
              data: originals.map((entry: any) => ({
                id: randomUUID(),
                ingredientId: entry.ingredientId,
                deltaG: -Math.abs(Number(entry.deltaG)),
                procurementSkuId: entry.procurementSkuId,
                sourceType: 'PURCHASE_RECORD_REVERSAL',
                sourceId: record.id,
                sourceVersion: version,
                costAmount:
                  entry.costAmount === null
                    ? null
                    : -Math.abs(Number(entry.costAmount)),
                createdAt: new Date(),
              })),
              skipDuplicates: true,
            });
            totalReversedNow += 1;
          }
          if (totalActiveInbounded > 0 && totalReversedNow === totalActiveInbounded) {
            await tx.purchaseList.update({
              where: { id: list.id },
              data: { arrivedAt: null, arrivedById: null, updatedAt: new Date() },
            });
          }
        }

        await this.ingredientPricingService.revertApprovedChangesForReimbursement(
          id,
          operatorId,
          tx,
        );

        await this.recordReviewEvent(tx, {
          reimbursementId: id,
          action: 'REVERT',
          actorId: operatorId,
          fromStatus,
          toStatus: ReimbursementStatus.PENDING_REVIEW,
          comment:
            skippedStocktakeReversals.length > 0
              ? `${trimmedComment || '审核已撤销'}（跳过已盘点冲红：${skippedStocktakeReversals.join('、')}）`
              : (trimmedComment ?? null),
        });

        const full = await tx.reimbursement.findUnique({
          where: { id },
          include: {
            purchaseLists: { include: { items: true } },
            submittedBy: { select: { id: true, nickname: true, phone: true, role: true } },
            reviewedBy: { select: { id: true, nickname: true, phone: true } },
          },
        });
        return Reimbursement.fromPrisma(full!);
      },
      { timeout: 30000 },
    );

    this.logger.log(
      `Reimbursement ${id} review reverted by ${operatorId} (skippedStocktake=${skippedStocktakeReversals.join(',')})`,
    );

    return Object.assign(saved, { skippedStocktakeReversals });
  }

  /**
   * 重新提交被驳回的报销单
   */
  async resubmitReimbursement(
    id: string,
    dto: SubmitReimbursementDto,
    actorUserId?: string,
    isAdmin = false,
  ): Promise<Reimbursement> {
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException(`未找到报销单：${id}`);
    }

    // 验证状态
    if (
      reimbursement.status !== ReimbursementStatus.REJECTED &&
      reimbursement.status !== ReimbursementStatus.REQUIRES_RESUBMIT
    ) {
      throw new BadRequestException(
        `只有被驳回或需要重新提交的报销单才能重新提交。当前状态：${reimbursement.status}`,
      );
    }

    if (!isAdmin && reimbursement.submittedById !== actorUserId) {
      throw new BadRequestException('只能重新提交本人创建的报销单');
    }

    const previousReceiptUrls = reimbursement.receiptUrls || [];

    this.logger.log(`Resubmitting reimbursement ${id}`);

    const {
      purchaseLists,
      purchaseListIds,
      totalEstimatedCost,
      normalizedCustomFees,
      receiptKeys: preparedReceiptKeys,
      voucherAmount,
      weightRefundAmount,
      differenceAmount,
    } = await this.prepareReimbursementSubmission(dto, {
      reimbursementId: id,
    });

    const updated = new Reimbursement({
      id: reimbursement.id,
      claimNumber: reimbursement.claimNumber,
      status: ReimbursementStatus.PENDING_REVIEW,
      totalActualCost: dto.totalActualCost,
      totalEstimatedCost,
      receiptUrls: dto.receiptUrls,
      // 传了就用（已做白名单校验、已 trim），没传才沿用原值。
      receiptKeys:
        dto.receiptKeys !== undefined
          ? preparedReceiptKeys
          : reimbursement.receiptKeys,
      receiptHashes: reimbursement.receiptHashes,
      notes: reimbursement.notes,
      clientRequestId: reimbursement.clientRequestId,
      voucherAmount: voucherAmount ?? undefined,
      differenceAmount: differenceAmount ?? undefined,
      differenceNote: dto.differenceNote?.trim() || undefined,
      submittedById: reimbursement.submittedById,
      submittedAt: reimbursement.submittedAt,
      createdAt: reimbursement.createdAt,
      updatedAt: new Date(),
      purchaseLists,
      platformShippingFee: dto.platformShippingFee,
      platformPackagingFee: dto.platformPackagingFee,
      customFees: normalizedCustomFees,
      paymentProofUrls: reimbursement.paymentProofUrls,
      paymentProofKeys: reimbursement.paymentProofKeys,
      submittedBy: reimbursement.submittedBy,
      reviewedBy: undefined,
    });

    // 重新提交同样把「换清单 + 同步价格」放进一个事务，理由同 submitReimbursement。
    const saved = await this.prisma.$transaction(
      async (tx) => {
        const savedReimbursement =
          await this.reimbursementRepository.saveWithPurchaseListReplacement(
            updated,
            tx,
          );
        await this.ingredientPricingService.syncPendingChangesForReimbursement(
          savedReimbursement.id,
          purchaseListIds,
          tx,
        );
        return savedReimbursement;
      },
      { timeout: 20000, maxWait: 10000 },
    );

    try {
      await this.ingredientPricingService.autoApproveEligibleChangesForReimbursement(
        saved.id,
      );
    } catch (error) {
      this.logger.warn(
        `Auto-approve price changes failed for reimbursement ${saved.id}: ${
          (error as Error)?.message
        }`,
      );
    }

    const removedUrls = previousReceiptUrls.filter(
      (url) => !dto.receiptUrls.includes(url),
    );
    for (const url of removedUrls) {
      await this.cosService.deleteImageByUrlStrict(url).catch((error: any) => {
        this.logger.warn(
          `Failed to clean up removed receipt URL on resubmit (${id}): ${error?.message}`,
        );
      });
    }

    await this.recordReviewEvent(this.prisma, {
      reimbursementId: saved.id,
      action: 'RESUBMIT',
      actorId: saved.submittedById,
      toStatus: saved.status,
    });

    this.logger.log(`Reimbursement ${id} resubmitted successfully`);

    return saved;
  }

  /**
   * 查询报销单列表（增强返回场景、摘要、入库状态与全店待审总数）
   */
  async getReimbursements(params: {
    status?: ReimbursementStatus;
    statuses?: ReimbursementStatus[];
    sceneType?: 'OFFLINE' | 'PURCHASE' | 'OPERATING';
    keyword?: string;
    submittedById?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ list: any[]; total: number; pendingCount: number }> {
    const {
      status,
      statuses,
      sceneType,
      keyword,
      submittedById,
      startDate,
      endDate,
      page = 1,
      pageSize = 20,
    } = params;

    const query: any = { page, pageSize };
    if (statuses && statuses.length > 0) {
      query.statuses = statuses;
    } else if (status) {
      query.status = status;
    }
    if (sceneType) query.sceneType = sceneType;
    if (keyword?.trim()) query.keyword = keyword.trim();
    if (submittedById) query.submittedById = submittedById;
    if (startDate) query.startDate = new Date(startDate);
    if (endDate) query.endDate = new Date(endDate);

    const [result, pendingCount] = await Promise.all([
      this.reimbursementRepository.findMany(query),
      this.prisma.reimbursement.count({
        where: { status: ReimbursementStatus.PENDING_REVIEW as any },
      }),
    ]);

    const enrichedList = result.list.map((claim) => {
      const lists = claim.purchaseLists || [];
      const isOffline = lists.some(
        (l) => String(l.kind) === PurchaseListKind.OFFLINE_REIMBURSEMENT,
      );
      const sceneType: 'OFFLINE' | 'PURCHASE' | 'OPERATING' = isOffline
        ? 'OFFLINE'
        : lists.length > 0
          ? 'PURCHASE'
          : 'OPERATING';
      let inboundStatus: 'PENDING' | 'INBOUNDED' | 'SKIPPED' | 'NONE' = 'NONE';
      if (isOffline) {
        const offlineList = lists.find(
          (l) => String(l.kind) === PurchaseListKind.OFFLINE_REIMBURSEMENT,
        );
        if (claim.status === ReimbursementStatus.REIMBURSED) {
          inboundStatus = offlineList?.arrivedAt ? 'INBOUNDED' : 'SKIPPED';
        } else {
          inboundStatus = 'PENDING';
        }
      } else if (lists.length > 0) {
        inboundStatus = lists.some((l) => l.arrivedAt) ? 'INBOUNDED' : 'NONE';
      }

      const itemNames = lists
        .flatMap((l) => (l.items || []).map((it: any) => it.ingredientName))
        .filter(Boolean);
      const itemsSummary =
        itemNames.length > 0
          ? itemNames.slice(0, 3).join('、') +
            (itemNames.length > 3 ? `等${itemNames.length}项` : '')
          : '';

      return {
        ...claim,
        sceneType,
        inboundStatus,
        itemsSummary,
        submitterName: claim.submittedBy?.nickname || '同事',
      };
    });

    return {
      list: enrichedList,
      total: result.total,
      pendingCount,
    };
  }

  /**
   * 查询报销单详情
   */
  async getReimbursementDetail(
    id: string,
    options: { requesterId?: string; isAdmin?: boolean } = {},
  ): Promise<any> {
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException(`未找到报销单：${id}`);
    }

    if (
      options.requesterId &&
      !options.isAdmin &&
      reimbursement.submittedById !== options.requesterId
    ) {
      throw new ForbiddenException('只能查看自己提交的报销单');
    }

    const [priceChanges, reviewEvents, offlineInboundSummary] = await Promise.all([
      this.ingredientPricingService.getPriceChangesForReimbursement(id),
      this.prisma.reimbursementReviewEvent.findMany({
        where: { reimbursementId: id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorName: true,
          fromStatus: true,
          toStatus: true,
          comment: true,
          createdAt: true,
        },
      }),
      this.inspectOfflineInboundConflicts(id),
    ]);

    const receiptSignedUrls = await Promise.all(
      (reimbursement.receiptKeys || []).map((key) =>
        this.cosService.getSignedUrl(key, 3600).catch(() => ''),
      ),
    );

    const view: any = {
      ...reimbursement,
      priceChanges,
      reviewEvents,
      offlineInboundSummary,
    };
    view.receiptSignedUrls = receiptSignedUrls.filter(Boolean);
    // 私有对象 key 不下发：只给签名后的可看图。
    delete view.receiptKeys;
    return view;
  }

  /**
   * 一条采购记录的价格对比（2026-11-10）。
   *
   * 口径只有一条：**当前这条采购的折算价 ÷ 每一行历史价的折算价 − 1**。
   * 卡片上的「涨跌」就是它跟「上次单价」那一行的结果，
   * 所以历史里基准价那一行会算出和卡片一模一样的百分比。
   *
   * 两段各取最近 5 条：
   * - 同原料、其他商品（回答「上次单价 3.33 是哪个商品的价格」）
   * - 同商品（回答「这个商品自己有没有涨价」）
   *
   * 驳回的单据不算历史；还没关联报销单的采购记录也不算。
   */
  async getPurchaseRecordPriceComparison(
    purchaseRecordId: string,
    options: { requesterId?: string; isAdmin?: boolean } = {},
  ): Promise<PurchaseRecordPriceComparisonView> {
    const record = (await this.prisma.purchaseRecord.findUnique({
      where: { id: purchaseRecordId },
      include: {
        purchaseList: {
          select: {
            reimbursement: {
              select: { id: true, submittedById: true, status: true },
            },
          },
        },
      },
    })) as any;

    if (!record) {
      throw new NotFoundException(`未找到采购记录：${purchaseRecordId}`);
    }

    const reimbursement = record.purchaseList?.reimbursement;
    if (!reimbursement) {
      throw new BadRequestException('这条采购记录还没有关联报销单');
    }
    if (
      options.requesterId &&
      !options.isAdmin &&
      reimbursement.submittedById !== options.requesterId
    ) {
      throw new ForbiddenException('只能查看自己提交的报销单');
    }

    const ingredient = (await this.prisma.ingredient.findUnique({
      where: { id: record.ingredientId },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        purchaseUnit: true,
        unitDisplayLabel: true,
        purchaseToBaseRatio: true,
        type: true,
      },
    })) as any;

    if (!ingredient) {
      throw new BadRequestException('采购记录关联的原料不存在');
    }

    const baseUnit = `${ingredient.baseUnit || ''}`.toUpperCase();
    const scale = baseUnit === 'G' || baseUnit === 'ML' ? 500 : 1;
    const unitLabel =
      baseUnit === 'G'
        ? '500g'
        : baseUnit === 'ML'
          ? '500ml'
          : ingredient.unitDisplayLabel || ingredient.purchaseUnit || '个';

    const priceChange = (await this.prisma.ingredientPriceChange.findUnique({
      where: { purchaseRecordId: record.id },
      select: { previousEffectivePrice: true, deltaRate: true },
    })) as any;

    const rawPreviousPrice = priceChange
      ? this.toNumber(priceChange.previousEffectivePrice)
      : null;
    const ingredientRatio =
      this.toNumber(ingredient.purchaseToBaseRatio) > 0
        ? this.toNumber(ingredient.purchaseToBaseRatio)
        : 1;
    const previousPerBase =
      rawPreviousPrice !== null &&
      Number.isFinite(rawPreviousPrice) &&
      rawPreviousPrice > 0
        ? rawPreviousPrice / ingredientRatio
        : null;
    const previousPriceValue =
      previousPerBase !== null
        ? this.roundPrice(previousPerBase * scale)
        : null;
    const storedDeltaRate =
      priceChange?.deltaRate !== null && priceChange?.deltaRate !== undefined
        ? this.toNumber(priceChange.deltaRate)
        : null;

    const currentPerBase = this.pricePerBaseUnit(record, ingredient);
    const currentBase = {
      recordId: record.id,
      ingredientId: record.ingredientId,
      ingredientName: ingredient.name,
      procurementSkuId: record.procurementSkuId ?? null,
      procurementSkuName: record.procurementSkuName ?? null,
      productModel: record.productModel ?? null,
      purchaseChannelName:
        record.purchaseChannelName || record.purchaseChannel || null,
      purchasedAt: new Date(record.purchasedAt).toISOString(),
      unitLabel,
      previousPriceValue,
      previousPriceText:
        previousPriceValue !== null
          ? `¥${previousPriceValue.toFixed(2)}/${unitLabel}`
          : null,
      deltaRate: storedDeltaRate,
    };

    // 算不出当前价（数量/金额缺失、又没有可用的兜底）时不 500：
    // 卡片上可能还有「涨跌」，弹层至少要把上次单价和「暂时算不出」说清楚。
    if (currentPerBase === null) {
      return {
        current: {
          ...currentBase,
          priceValue: 0,
          priceText: '—',
        },
        sameIngredientOthers: [],
        sameSkuHistory: [],
      };
    }

    const reimbursementFilter = {
      is: { status: { not: 'REJECTED' as const } },
    };

    // 两条查询各自 take 5：一定要在 SQL 里先按「报销单非驳回」过滤再截断，
    // 不能先取一大把再在内存里筛——高频原料的窗口会被驳回单/草稿/当前商品
    // 占满，第一段直接空掉（2026-11-10 审核）。
    const [sameSkuRows, otherRows] = await Promise.all([
      record.procurementSkuId
        ? this.findRecentPriceHistory(
            {
              ingredientId: record.ingredientId,
              procurementSkuId: record.procurementSkuId,
              id: { not: record.id },
              purchaseList: { reimbursement: reimbursementFilter },
            },
            5,
          )
        : Promise.resolve([] as any[]),
      this.findRecentPriceHistory(
        {
          ingredientId: record.ingredientId,
          id: { not: record.id },
          procurementSkuId: record.procurementSkuId
            ? { not: record.procurementSkuId }
            : { not: null },
          purchaseList: { reimbursement: reimbursementFilter },
        },
        5,
      ),
    ]);

    const toPoint = (row: any): PriceComparisonPoint | null => {
      const perBase = this.pricePerBaseUnit(row, ingredient);
      if (perBase === null) {
        return null;
      }

      const priceValue = this.roundPrice(perBase * scale);
      const isBaseline =
        previousPerBase !== null &&
        Math.abs(perBase - previousPerBase) <= 1e-6;

      return {
        recordId: row.id,
        purchasedAt: new Date(row.purchasedAt).toISOString(),
        procurementSkuId: row.procurementSkuId ?? null,
        procurementSkuName: row.procurementSkuName ?? null,
        productModel: row.productModel ?? null,
        purchaseChannelName:
          row.purchaseChannelName || row.purchaseChannel || null,
        priceValue,
        priceText: `¥${priceValue.toFixed(2)}/${unitLabel}`,
        deltaRate:
          isBaseline && storedDeltaRate !== null
            ? storedDeltaRate
            : perBase > 0
              ? this.roundDelta((currentPerBase - perBase) / perBase)
              : null,
        isBaseline,
      };
    };

    const toPoints = (rows: any[]) =>
      rows
        .map(toPoint)
        .filter((point): point is PriceComparisonPoint => point !== null)
        .slice(0, 5);

    const currentPriceValue = this.roundPrice(currentPerBase * scale);

    return {
      current: {
        ...currentBase,
        priceValue: currentPriceValue,
        priceText: `¥${currentPriceValue.toFixed(2)}/${unitLabel}`,
      },
      sameIngredientOthers: toPoints(otherRows),
      sameSkuHistory: toPoints(sameSkuRows),
    };
  }

  /**
   * 取某原料下最近几条采购流水。
   *
   * 关键：**过滤和 take 都放在 SQL 里**。先取 200 再在内存里筛，
   * 遇到高频原料（每天买、7 个月就 200 条）时窗口会被驳回单/草稿/当前商品
   * 占满，第一段会空掉，基准价行也可能被挤出 5 条。
   */
  private async findRecentPriceHistory(
    where: any,
    take: number,
  ): Promise<any[]> {
    return (await this.prisma.purchaseRecord.findMany({
      where,
      orderBy: [
        { purchasedAt: 'desc' },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
      take,
      select: {
        id: true,
        purchasedAt: true,
        procurementSkuId: true,
        procurementSkuName: true,
        productModel: true,
        purchaseChannel: true,
        purchaseChannelName: true,
        actualCost: true,
        actualBaseQuantity: true,
        actualQuantity: true,
        purchaseList: {
          select: { reimbursement: { select: { status: true } } },
        },
      },
    })) as any[];
  }

  private toNumber(value: unknown): number {
    if (
      value !== null &&
      value !== undefined &&
      typeof (value as any).toNumber === 'function'
    ) {
      return (value as any).toNumber();
    }
    return Number(value);
  }

  private pricePerBaseUnit(
    record: {
      actualCost?: unknown;
      actualQuantity?: unknown;
      actualBaseQuantity?: unknown;
    },
    ingredient: {
      purchaseToBaseRatio?: unknown;
      type?: unknown;
    },
  ): number | null {
    const cost = this.toNumber(record.actualCost);
    const quantity = resolvePurchaseRecordBaseQuantity(record, ingredient);

    if (!Number.isFinite(cost) || cost <= 0) {
      return null;
    }
    if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) {
      return null;
    }

    return this.roundPrice(cost / quantity);
  }

  private roundPrice(value: number): number {
    return Number.isFinite(value)
      ? Math.round(value * 1_000_000) / 1_000_000
      : 0;
  }

  private roundDelta(value: number): number {
    return Number.isFinite(value) ? Math.round(value * 10_000) / 10_000 : 0;
  }

  /**
   * 删除报销单
   */
  async deleteReimbursement(
    id: string,
    requesterId: string,
    isAdmin: boolean,
  ): Promise<void> {
    // 1. 查询报销单
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException('报销单不存在');
    }

    // 2. 权限验证
    if (!isAdmin && reimbursement.submittedById !== requesterId) {
      throw new ForbiddenException('您没有权限删除该报销单');
    }

    // 3. 状态验证
    try {
      reimbursement.canBeDeleted();
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }

    // 4. 删除COS中的报销凭证文件
    if (
      reimbursement.paymentProofKeys &&
      reimbursement.paymentProofKeys.length > 0
    ) {
      this.logger.log(
        `Deleting ${reimbursement.paymentProofKeys.length} payment proof files from COS`,
      );
      for (const key of reimbursement.paymentProofKeys) {
        try {
          await this.cosService.deleteImage(key);
          this.logger.log(`Deleted COS file: ${key}`);
        } catch (error) {
          this.logger.error(`Failed to delete COS file ${key}:`, error);
          // 继续删除其他文件，不中断流程
        }
      }
    }

    // 4.1 删除私有凭证；但订单截图属于识别记录，删报销单不能把它删掉
    for (const key of reimbursement.receiptKeys || []) {
      if (key.startsWith('purchase-order-screenshots/')) continue;
      await this.cosService.deleteImage(key).catch((error: any) => {
        this.logger.warn(
          `Failed to delete receipt object ${key}: ${error?.message}`,
        );
      });
    }

    // 5. 清理关联采购单：线下现买未入库单直接删掉（不留孤儿）；普通单仅解绑
    await this.prisma.$transaction(async (tx) => {
      const offlineLists = await tx.purchaseList.findMany({
        where: {
          reimbursementId: id,
          kind: PurchaseListKind.OFFLINE_REIMBURSEMENT as any,
          arrivedAt: null,
        },
        select: { id: true },
      });
      await tx.purchaseList.updateMany({
        where: {
          reimbursementId: id,
          id: { notIn: offlineLists.map((l) => l.id) },
        },
        data: { reimbursementId: null },
      });
      if (offlineLists.length > 0) {
        const offlineIds = offlineLists.map((l) => l.id);
        await tx.ingredientPriceChange.deleteMany({
          where: { reimbursementId: id },
        });
        await tx.purchaseRecord.deleteMany({
          where: { purchaseListId: { in: offlineIds } },
        });
        await tx.purchaseItem.deleteMany({
          where: { purchaseListId: { in: offlineIds } },
        });
        await tx.purchaseList.deleteMany({
          where: { id: { in: offlineIds } },
        });
      }
      await tx.reimbursement.delete({ where: { id } });
    });

    this.logger.log(`Reimbursement ${id} deleted by user ${requesterId}`);
  }

  /**
   * 上传报销凭证
   */
  async uploadPaymentProof(
    id: string,
    paymentProofUrls: string[],
    operatorId?: string | null,
  ): Promise<Reimbursement> {
    // 1. 查询报销单
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException('报销单不存在');
    }

    // 2. 状态验证
    if (reimbursement.status !== ReimbursementStatus.PENDING_REVIEW) {
      throw new BadRequestException('只有待报销状态可以上传报销凭证');
    }

    const previousStatus = reimbursement.status;

    // 3. 验证凭证数量
    if (!paymentProofUrls || paymentProofUrls.length === 0) {
      throw new BadRequestException('请至少上传一张报销凭证');
    }

    // 4. 创建新的报销单实体（因为属性是readonly的）
    const updated = new Reimbursement({
      id: reimbursement.id,
      claimNumber: reimbursement.claimNumber,
      status: ReimbursementStatus.REIMBURSED,
      totalActualCost: reimbursement.totalActualCost,
      totalEstimatedCost: reimbursement.totalEstimatedCost,
      receiptUrls: reimbursement.receiptUrls,
      receiptKeys: reimbursement.receiptKeys,
      receiptHashes: reimbursement.receiptHashes,
      notes: reimbursement.notes,
      clientRequestId: reimbursement.clientRequestId,
      voucherAmount: reimbursement.voucherAmount,
      weightRefundAmount: reimbursement.weightRefundAmount,
      differenceAmount: reimbursement.differenceAmount,
      differenceNote: reimbursement.differenceNote,

      submittedById: reimbursement.submittedById,
      submittedAt: reimbursement.submittedAt,
      reviewedById: operatorId ?? reimbursement.reviewedById,
      reviewedAt: new Date(),
      reviewComment: reimbursement.reviewComment,
      createdAt: reimbursement.createdAt,
      updatedAt: new Date(),
      purchaseLists: reimbursement.purchaseLists,
      platformShippingFee: reimbursement.platformShippingFee,
      platformPackagingFee: reimbursement.platformPackagingFee,
      customFees: reimbursement.customFees,
      paymentProofUrls: paymentProofUrls,
      submittedBy: reimbursement.submittedBy,
      reviewedBy: reimbursement.reviewedBy,
    });

    const saved = await this.completeWithProof(updated, previousStatus);

    this.logger.log(
      `Payment proof uploaded for reimbursement ${id}, status changed to REIMBURSED`,
    );

    return saved;
  }

  /**
   * 上传付款凭证（支持多文件上传到COS）
   *
   * 2026-11-07：新增 autoComplete 开关。
   * - true（默认，保持电脑端旧行为）：上传即完成报销、应用价格变更；
   * - false（手机端新流程）：只把凭证挂上去，状态仍是待审核，
   *   等审核员再点「审核通过」才真正完成。
   */
  async uploadPaymentProofFiles(
    id: string,
    files: Express.Multer.File[],
    operatorId?: string | null,
    options: { autoComplete?: boolean } = {},
  ): Promise<Reimbursement> {
    const autoComplete = options.autoComplete !== false;
    // 1. 查询报销单
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException('报销单不存在');
    }

    // 只有待报销可以上传付款凭证；避免过期页面把凭证挂到已驳回/已报销的单上
    if (reimbursement.status !== ReimbursementStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        `当前状态（${reimbursement.status}）不能上传付款凭证，请刷新后重试`,
      );
    }

    // 线下现买单若包含未入库记录，禁止走 autoComplete=true 绕过入库勾选与盘点防重
    if (autoComplete) {
      const offlineSummary = await this.inspectOfflineInboundConflicts(id);
      if (
        offlineSummary.isOfflineDirect &&
        offlineSummary.items.some((i) => !i.alreadyInbounded)
      ) {
        throw new BadRequestException(
          '线下现买报销请先核对入库选项，再通过确认审核完成报销',
        );
      }
    }

    // 2. 验证凭证数量
    if (!files || files.length === 0) {
      throw new BadRequestException('请至少上传一张报销凭证');
    }

    const previousStatus = reimbursement.status;

    if (files.length > 10) {
      throw new BadRequestException('最多只能上传10张凭证');
    }

    // 3. 上传文件到COS
    const uploadPromises = files.map((file) =>
      this.cosService.uploadImage(
        file,
        file.originalname,
        'reimbursement-payment-proofs',
      ),
    );

    this.logger.log(
      `Uploading ${files.length} payment proof files to COS for reimbursement ${id}`,
    );

    let uploadResults;
    try {
      uploadResults = await Promise.all(uploadPromises);
    } catch (error) {
      this.logger.error('Failed to upload files to COS:', error);
      throw new BadRequestException('文件上传失败');
    }

    const paymentProofUrls = uploadResults.map((r) => r.url);
    const paymentProofKeys = uploadResults.map((r) => r.key);

    this.logger.log(
      `Successfully uploaded ${uploadResults.length} files to COS`,
    );

    // 4. 如果已有凭证，合并新旧凭证
    let finalUrls = paymentProofUrls;
    let finalKeys = paymentProofKeys;

    if (
      reimbursement.paymentProofKeys &&
      reimbursement.paymentProofKeys.length > 0
    ) {
      this.logger.log(
        `Merging with existing ${reimbursement.paymentProofKeys.length} payment proof files`,
      );
      // 合并新旧凭证（避免重复）
      finalUrls = [...reimbursement.paymentProofUrls, ...paymentProofUrls];
      finalKeys = [...reimbursement.paymentProofKeys, ...paymentProofKeys];

      // 验证总数不超过10个
      if (finalUrls.length > 10) {
        throw new BadRequestException('报销凭证总数不能超过10张');
      }
    }

    // 5. 创建新的报销单实体（因为属性是readonly的）
    // autoComplete=true 时才把待审核改成已报销；false 只挂附件，状态不动
    const finalStatus = autoComplete
      ? ReimbursementStatus.REIMBURSED
      : reimbursement.status;

    const updated = new Reimbursement({
      id: reimbursement.id,
      claimNumber: reimbursement.claimNumber,
      status: finalStatus,
      totalActualCost: reimbursement.totalActualCost,
      totalEstimatedCost: reimbursement.totalEstimatedCost,
      receiptUrls: reimbursement.receiptUrls,
      receiptKeys: reimbursement.receiptKeys,
      receiptHashes: reimbursement.receiptHashes,
      notes: reimbursement.notes,
      clientRequestId: reimbursement.clientRequestId,
      voucherAmount: reimbursement.voucherAmount,
      weightRefundAmount: reimbursement.weightRefundAmount,
      differenceAmount: reimbursement.differenceAmount,
      differenceNote: reimbursement.differenceNote,

      submittedById: reimbursement.submittedById,
      submittedAt: reimbursement.submittedAt,
      reviewedById:
        finalStatus === ReimbursementStatus.REIMBURSED
          ? (operatorId ?? reimbursement.reviewedById)
          : reimbursement.reviewedById,
      reviewedAt:
        finalStatus === ReimbursementStatus.REIMBURSED
          ? new Date()
          : reimbursement.reviewedAt,
      reviewComment: reimbursement.reviewComment,
      createdAt: reimbursement.createdAt,
      updatedAt: new Date(),
      purchaseLists: reimbursement.purchaseLists,
      platformShippingFee: reimbursement.platformShippingFee,
      platformPackagingFee: reimbursement.platformPackagingFee,
      customFees: reimbursement.customFees,
      paymentProofUrls: finalUrls,
      paymentProofKeys: finalKeys,
      submittedBy: reimbursement.submittedBy,
      reviewedBy: reimbursement.reviewedBy,
    });

    const saved = await this.completeWithProof(updated, previousStatus);

    this.logger.log(
      `Payment proof files uploaded for reimbursement ${id}, status: ${finalStatus}`,
    );

    return saved;
  }

  /**
   * 清空报销凭证
   */
  async clearPaymentProof(id: string): Promise<Reimbursement> {
    // 1. 查询报销单
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException('报销单不存在');
    }

    // 2026-11-07 复审：已报销的单不能走「清空凭证」这条老路。
    // 它不受 24 小时撤销窗口限制，而且会把价格变更标成 REJECTED，
    // 之后重新通过时找不到待生效条目，价格就永远不生效。要改就先用「撤销审核」。
    if (reimbursement.status === ReimbursementStatus.REIMBURSED) {
      throw new BadRequestException(
        '已报销的报销单请先「撤销审核」再改凭证',
      );
    }

    this.logger.log(`Clearing payment proof for reimbursement ${id}`);

    // 2. 如果有COS文件，先删除
    if (
      reimbursement.paymentProofKeys &&
      reimbursement.paymentProofKeys.length > 0
    ) {
      this.logger.log(
        `Deleting ${reimbursement.paymentProofKeys.length} files from COS`,
      );
      try {
        const deletePromises = reimbursement.paymentProofKeys.map((key) =>
          this.cosService.deleteImage(key),
        );
        await Promise.all(deletePromises);
        this.logger.log(
          `Successfully deleted ${reimbursement.paymentProofKeys.length} files from COS`,
        );
      } catch (error) {
        this.logger.error('Failed to delete files from COS:', error);
        // 即使删除失败，也继续清空数据库中的记录
      }
    }

    // 3. 创建新的报销单实体（清空凭证）
    // 已报销的单在这里之前就被拦掉了（改用「撤销审核」），所以状态、审核人、备注都原样保留
    const updated = new Reimbursement({
      id: reimbursement.id,
      claimNumber: reimbursement.claimNumber,
      status: reimbursement.status,
      totalActualCost: reimbursement.totalActualCost,
      totalEstimatedCost: reimbursement.totalEstimatedCost,
      receiptUrls: reimbursement.receiptUrls,
      receiptKeys: reimbursement.receiptKeys,
      receiptHashes: reimbursement.receiptHashes,
      notes: reimbursement.notes,
      clientRequestId: reimbursement.clientRequestId,
      voucherAmount: reimbursement.voucherAmount,
      weightRefundAmount: reimbursement.weightRefundAmount,
      differenceAmount: reimbursement.differenceAmount,
      differenceNote: reimbursement.differenceNote,

      submittedById: reimbursement.submittedById,
      submittedAt: reimbursement.submittedAt,
      reviewedById: reimbursement.reviewedById,
      reviewedAt: reimbursement.reviewedAt,
      reviewComment: reimbursement.reviewComment,
      createdAt: reimbursement.createdAt,
      updatedAt: new Date(),
      purchaseLists: reimbursement.purchaseLists,
      platformShippingFee: reimbursement.platformShippingFee,
      platformPackagingFee: reimbursement.platformPackagingFee,
      customFees: reimbursement.customFees,
      paymentProofUrls: [],
      paymentProofKeys: [],
      submittedBy: reimbursement.submittedBy,
      reviewedBy: reimbursement.reviewedBy,
    });

    const saved = await this.reimbursementRepository.save(updated);

    this.logger.log(`Payment proof cleared for reimbursement ${id}`);

    return saved;
  }

  /**
   * 上传付款凭证「完成报销」这条路（电脑端主用，2026-11-07 终验 P1-1）
   *
   * 以前是「先存成已报销、再在事务外应用价格」：应用失败会留下
   * 「已报销但价格没生效」，而且不写审核事件，手机端「处理进度」看不到这次通过。
   * 现在和手机端审核走同一套：应用价格 → 写事件 → 保存，放在一个事务里。
   */
  private async completeWithProof(
    reimbursement: Reimbursement,
    previousStatus: ReimbursementStatus,
  ): Promise<Reimbursement> {
    const shouldComplete =
      previousStatus === ReimbursementStatus.PENDING_REVIEW &&
      reimbursement.status === ReimbursementStatus.REIMBURSED;

    if (!shouldComplete) {
      return this.reimbursementRepository.save(reimbursement);
    }

    const comment =
      reimbursement.reviewComment ?? '上传付款凭证后完成报销';

    return this.prisma.$transaction(
      async (tx) =>
        this.finalizeApprovalInTx(tx, reimbursement, {
          reviewerId: reimbursement.reviewedById ?? null,
          comment,
          extraUpdate: {
            paymentProofUrls: reimbursement.paymentProofUrls,
            paymentProofKeys: reimbursement.paymentProofKeys,
          },
        }),
      { timeout: 30000 },
    );
  }

  /**
   * 追加支付凭证（发票照片）
   */
  async appendReceiptUrls(
    id: string,
    files: Express.Multer.File[],
    requesterId: string,
    isAdmin: boolean,
  ): Promise<Reimbursement> {
    // 1. 查询报销单
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException('报销单不存在');
    }

    // 2. 权限验证：只有提交者或管理员可以修改
    if (!isAdmin && reimbursement.submittedById !== requesterId) {
      throw new ForbiddenException('您没有权限修改该报销单');
    }

    // 3. 状态验证：只有待报销、被驳回、需重新提交状态可以修改
    const editableStatuses = [
      ReimbursementStatus.PENDING_REVIEW,
      ReimbursementStatus.REJECTED,
      ReimbursementStatus.REQUIRES_RESUBMIT,
    ];

    if (!editableStatuses.includes(reimbursement.status)) {
      throw new BadRequestException('当前状态不允许修改支付凭证');
    }

    // 4. 验证文件数量
    if (!files || files.length === 0) {
      throw new BadRequestException('请至少上传一张图片');
    }

    const currentCount =
      (reimbursement.receiptUrls?.length || 0) +
      (reimbursement.receiptKeys?.length || 0);
    const newCount = files.length;

    if (currentCount + newCount > 10) {
      throw new BadRequestException(
        `最多只能上传10张图片，当前已有${currentCount}张`,
      );
    }

    // 5. 上传文件到COS
    const uploadPromises = files.map((file) =>
      this.cosService.uploadImage(
        file,
        file.originalname,
        'reimbursement-receipts',
      ),
    );

    this.logger.log(
      `Uploading ${files.length} receipt files to COS for reimbursement ${id}`,
    );

    let uploadResults;
    try {
      uploadResults = await Promise.all(uploadPromises);
    } catch (error) {
      this.logger.error('Failed to upload files to COS:', error);
      throw new BadRequestException('文件上传失败');
    }

    const newReceiptUrls = uploadResults.map((r) => r.url);

    // 6. 合并新旧凭证 URL。
    // 追加的公开凭证只存 URL，不再塞 key：key 只留给「订单截图」这类私有凭证，
    // 这样 receiptUrls + receiptKeys 的 10 张上限才是同一套口径。
    const updatedUrls = [
      ...(reimbursement.receiptUrls || []),
      ...newReceiptUrls,
    ];
    const updatedKeys = [...(reimbursement.receiptKeys || [])];

    this.logger.log(
      `Successfully uploaded ${uploadResults.length} files to COS`,
    );

    // 7. 创建新的报销单实体（因为属性是readonly的）
    const updated = new Reimbursement({
      id: reimbursement.id,
      claimNumber: reimbursement.claimNumber,
      status: reimbursement.status,
      totalActualCost: reimbursement.totalActualCost,
      totalEstimatedCost: reimbursement.totalEstimatedCost,
      receiptUrls: updatedUrls,
      receiptKeys: updatedKeys,
      receiptHashes: reimbursement.receiptHashes,
      notes: reimbursement.notes,
      clientRequestId: reimbursement.clientRequestId,
      voucherAmount: reimbursement.voucherAmount,
      weightRefundAmount: reimbursement.weightRefundAmount,
      differenceAmount: reimbursement.differenceAmount,
      differenceNote: reimbursement.differenceNote,
      submittedById: reimbursement.submittedById,
      submittedAt: reimbursement.submittedAt,
      reviewedById: reimbursement.reviewedById,
      reviewedAt: reimbursement.reviewedAt,
      reviewComment: reimbursement.reviewComment,
      createdAt: reimbursement.createdAt,
      updatedAt: new Date(),
      purchaseLists: reimbursement.purchaseLists,
      platformShippingFee: reimbursement.platformShippingFee,
      platformPackagingFee: reimbursement.platformPackagingFee,
      customFees: reimbursement.customFees,
      paymentProofUrls: reimbursement.paymentProofUrls,
      paymentProofKeys: reimbursement.paymentProofKeys,
      submittedBy: reimbursement.submittedBy,
      reviewedBy: reimbursement.reviewedBy,
    });

    const saved = await this.reimbursementRepository.save(updated);

    this.logger.log(`Receipt URLs appended for reimbursement ${id}`);

    return saved;
  }

  /**
   * 删除支付凭证（发票照片）
   */
  async removeReceiptUrl(
    id: string,
    urlIndex: number,
    requesterId: string,
    isAdmin: boolean,
  ): Promise<Reimbursement> {
    // 1. 查询报销单
    const reimbursement = await this.reimbursementRepository.findById(id);

    if (!reimbursement) {
      throw new BadRequestException('报销单不存在');
    }

    // 2. 权限验证：只有提交者或管理员可以修改
    if (!isAdmin && reimbursement.submittedById !== requesterId) {
      throw new ForbiddenException('您没有权限修改该报销单');
    }

    // 3. 状态验证：只有待报销、被驳回、需重新提交状态可以修改
    const editableStatuses = [
      ReimbursementStatus.PENDING_REVIEW,
      ReimbursementStatus.REJECTED,
      ReimbursementStatus.REQUIRES_RESUBMIT,
    ];

    if (!editableStatuses.includes(reimbursement.status)) {
      throw new BadRequestException('当前状态不允许修改支付凭证');
    }

    // 4. 验证索引：先按公开凭证 URL 找，超出部分按私有 key 找
    const urls = [...(reimbursement.receiptUrls || [])];
    const keys = [...(reimbursement.receiptKeys || [])];
    const total = urls.length + keys.length;

    if (total === 0) {
      throw new BadRequestException('没有可删除的支付凭证');
    }

    if (urlIndex < 0 || urlIndex >= total) {
      throw new BadRequestException('无效的图片索引');
    }

    const updatedUrls = [...urls];
    const updatedKeys = [...keys];

    if (urlIndex < urls.length) {
      const url = urls[urlIndex];
      // 历史数据里公开凭证的 URL 和 key 一一对应；但私有 key（订单截图）绝不按
      // 下标删除——只能按前缀判断，删错会把识别记录的图删掉。
      const candidateKey = keys[urlIndex];
      const legacyPublicKey =
        keys.length === urls.length &&
        candidateKey &&
        candidateKey.startsWith('reimbursement-receipts/')
          ? candidateKey
          : undefined;
      try {
        if (legacyPublicKey) {
          await this.cosService.deleteImage(legacyPublicKey);
        } else {
          await this.cosService.deleteImageByUrlStrict(url);
        }
      } catch (error: any) {
        this.logger.error(`Failed to delete receipt object: ${error?.message}`);
      }
      updatedUrls.splice(urlIndex, 1);
      if (legacyPublicKey) updatedKeys.splice(urlIndex, 1);
    } else {
      const keyIndex = urlIndex - urls.length;
      const key = keys[keyIndex];
      // 订单截图属于识别记录，不能因为删报销凭证就被删掉。
      if (!key.startsWith('purchase-order-screenshots/')) {
        await this.cosService.deleteImage(key).catch((error: any) => {
          this.logger.error(`Failed to delete receipt key: ${error?.message}`);
        });
      }
      updatedKeys.splice(keyIndex, 1);
    }

    this.logger.log(
      `Removed receipt at index ${urlIndex} from reimbursement ${id}`,
    );

    // 8. 创建新的报销单实体（因为属性是readonly的）
    const updated = new Reimbursement({
      id: reimbursement.id,
      claimNumber: reimbursement.claimNumber,
      status: reimbursement.status,
      totalActualCost: reimbursement.totalActualCost,
      totalEstimatedCost: reimbursement.totalEstimatedCost,
      receiptUrls: updatedUrls,
      receiptKeys: updatedKeys,
      receiptHashes: reimbursement.receiptHashes,
      notes: reimbursement.notes,
      clientRequestId: reimbursement.clientRequestId,
      voucherAmount: reimbursement.voucherAmount,
      weightRefundAmount: reimbursement.weightRefundAmount,
      differenceAmount: reimbursement.differenceAmount,
      differenceNote: reimbursement.differenceNote,
      submittedById: reimbursement.submittedById,
      submittedAt: reimbursement.submittedAt,
      reviewedById: reimbursement.reviewedById,
      reviewedAt: reimbursement.reviewedAt,
      reviewComment: reimbursement.reviewComment,
      createdAt: reimbursement.createdAt,
      updatedAt: new Date(),
      purchaseLists: reimbursement.purchaseLists,
      platformShippingFee: reimbursement.platformShippingFee,
      platformPackagingFee: reimbursement.platformPackagingFee,
      customFees: reimbursement.customFees,
      paymentProofUrls: reimbursement.paymentProofUrls,
      paymentProofKeys: reimbursement.paymentProofKeys,
      submittedBy: reimbursement.submittedBy,
      reviewedBy: reimbursement.reviewedBy,
    });

    const saved = await this.reimbursementRepository.save(updated);

    this.logger.log(`Receipt URL removed for reimbursement ${id}`);

    return saved;
  }
}
