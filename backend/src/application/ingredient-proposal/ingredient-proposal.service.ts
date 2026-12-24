import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  IngredientProposalAction,
  IngredientProposalSource,
  IngredientProposalStatus,
  IngredientType,
  NutritionFoodCategory,
  NutritionFoodStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AllergenVocabularyService } from '../health/allergen-vocabulary.service';
import { InventoryService } from '../inventory/inventory.service';
import { NutritionFoodService } from '../nutrition-food/nutrition-food.service';
import { IngredientCostHistoryService } from '../ingredient/ingredient-cost-history.service';
import { SupplementEquivalenceService } from '../supplement-shop/supplement-equivalence.service';
import {
  acquireIngredientNameLock,
  normalizeIngredientName,
  normalizeOptionalIdentityText,
} from '../../domain/ingredient/ingredient-name-lock';
import {
  denormalizeNutritionProfileForPersistence,
  normalizeNutritionProfileForWrite,
} from '../../domain/ingredient/nutrition-profile.utils';
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import {
  buildProposalDiff,
  mergeNutritionDataPatch,
} from './ingredient-proposal-diff';
import { IngredientProposalPreviewService } from './ingredient-proposal-preview.service';
import { IngredientProposalVerificationService } from './ingredient-proposal-verification.service';
import type {
  ApproveProposalOptions,
  CreateIngredientProposalDto,
  IngredientBaseSnapshot,
  IngredientProposalEvidence,
  IngredientProposalPayload,
  ListIngredientProposalsQuery,
  UpdateIngredientProposalDto,
} from './ingredient-proposal.types';

export interface ProposalActor {
  userId: string;
  role: string;
}

@Injectable()
export class IngredientProposalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly previewService: IngredientProposalPreviewService,
    private readonly verificationService: IngredientProposalVerificationService,
    private readonly costHistory: IngredientCostHistoryService,
    @Optional()
    private readonly nutritionFoodService?: NutritionFoodService,
    @Optional()
    private readonly allergenVocabularyService?: AllergenVocabularyService,
    @Optional()
    private readonly supplementEquivalenceService?: SupplementEquivalenceService,
    @Optional()
    private readonly inventoryService?: InventoryService,
  ) {}

  async list(query: ListIngredientProposalsQuery = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 30));
    const where: Prisma.IngredientProposalWhereInput = {
      ...(query.status ? { status: query.status as IngredientProposalStatus } : {}),
      ...(query.action ? { action: query.action as IngredientProposalAction } : {}),
      ...(query.ingredientType
        ? { ingredientType: query.ingredientType as IngredientType }
        : {}),
      ...(query.source ? { source: query.source as IngredientProposalSource } : {}),
      ...(query.batchKey ? { batchKey: query.batchKey } : {}),
      ...(query.targetIngredientId
        ? { targetIngredientId: query.targetIngredientId }
        : {}),
      ...(query.keyword?.trim()
        ? {
            OR: [
              { title: { contains: query.keyword.trim(), mode: 'insensitive' } },
              {
                batchTitle: {
                  contains: query.keyword.trim(),
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    const [items, total, pendingCount] = await Promise.all([
      this.prisma.ingredientProposal.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.ingredientProposal.count({ where }),
      this.prisma.ingredientProposal.count({
        where: { status: IngredientProposalStatus.PENDING_REVIEW },
      }),
    ]);

    return { items, total, page, pageSize, pendingCount };
  }

  async getById(id: string) {
    const proposal = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!proposal) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }

    const payload = (proposal.payload ?? {}) as IngredientProposalPayload;
    const baseSnapshot =
      (proposal.baseSnapshot as IngredientBaseSnapshot | null) ?? null;

    let currentIngredient: Record<string, any> | null = null;
    let currentTagIds: string[] = [];
    let currentAllergenTagIds: string[] = [];
    if (proposal.action === 'UPDATE' && proposal.targetIngredientId) {
      const ing = await this.prisma.ingredient.findUnique({
        where: { id: proposal.targetIngredientId },
        include: {
          tags: { select: { tagId: true } },
          allergenTags: { select: { allergenTagId: true } },
        },
      });
      if (ing) {
        currentIngredient = {
          ...ing,
          currentPricePerPurchaseUnit: Number(
            ing.currentPricePerPurchaseUnit ?? 0,
          ),
        };
        currentTagIds = ing.tags.map((t) => t.tagId);
        currentAllergenTagIds = ing.allergenTags.map((t) => t.allergenTagId);
      }
    }

    const diff = buildProposalDiff({
      action: proposal.action,
      payload,
      currentIngredient,
      currentTagIds,
      currentAllergenTagIds,
    });

    const preview =
      proposal.status === 'APPROVED' || proposal.status === 'DISCARDED'
        ? null
        : await this.previewService.evaluate({
            id: proposal.id,
            action: proposal.action,
            ingredientType: proposal.ingredientType,
            targetIngredientId: proposal.targetIngredientId,
            payload,
            baseSnapshot,
          });

    return {
      ...proposal,
      diff,
      preview,
    };
  }

  async create(dto: CreateIngredientProposalDto, actor: ProposalActor) {
    if (!dto?.action || !['CREATE', 'UPDATE'].includes(dto.action)) {
      throw new BadRequestException('action 必须是 CREATE 或 UPDATE');
    }
    if (
      !dto?.ingredientType ||
      !['FOOD', 'SUPPLEMENT', 'PACKAGING'].includes(dto.ingredientType)
    ) {
      throw new BadRequestException(
        'ingredientType 必须是 FOOD、SUPPLEMENT 或 PACKAGING',
      );
    }
    const title = String(dto.title ?? '').trim();
    if (!title) {
      throw new BadRequestException('提案标题 title 不能为空');
    }

    let baseSnapshot: IngredientBaseSnapshot | null = null;
    let baseUpdatedAt: Date | null = null;
    if (dto.action === 'UPDATE') {
      if (!dto.targetIngredientId?.trim()) {
        throw new BadRequestException('UPDATE 提案必须指定 targetIngredientId');
      }
      baseSnapshot = await this.captureBaseSnapshot(dto.targetIngredientId);
      baseUpdatedAt = new Date(baseSnapshot.updatedAt);
    }

    const now = new Date();
    const submitNow = dto.submitForReview === true;
    const created = await this.prisma.ingredientProposal.create({
      data: {
        action: dto.action,
        ingredientType: dto.ingredientType,
        targetIngredientId:
          dto.action === 'UPDATE' ? dto.targetIngredientId ?? null : null,
        title,
        status: submitNow
          ? IngredientProposalStatus.PENDING_REVIEW
          : IngredientProposalStatus.DRAFT,
        source: dto.source ?? IngredientProposalSource.WEB_ADMIN,
        batchKey: dto.batchKey?.trim() || null,
        batchTitle: dto.batchTitle?.trim() || null,
        payload: (dto.payload ?? {}) as Prisma.InputJsonValue,
        rationale: dto.rationale ?? null,
        evidence: (dto.evidence ?? null) as Prisma.InputJsonValue,
        baseSnapshot: (baseSnapshot ?? null) as unknown as Prisma.InputJsonValue,
        baseUpdatedAt,
        createdBy: actor.userId,
        submittedBy: submitNow ? actor.userId : null,
        submittedAt: submitNow ? now : null,
      },
    });

    return created;
  }

  async update(
    id: string,
    dto: UpdateIngredientProposalDto,
    actor: ProposalActor,
  ) {
    const existing = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    if (
      existing.status !== IngredientProposalStatus.DRAFT &&
      existing.status !== IngredientProposalStatus.REJECTED
    ) {
      throw new ConflictException(
        `仅草稿（DRAFT）或已退回（REJECTED）提案可修改，当前状态为 ${existing.status}`,
      );
    }
    if (dto.expectedUpdatedAt) {
      const expectedMs = new Date(dto.expectedUpdatedAt).getTime();
      const actualMs = existing.updatedAt.getTime();
      if (Number.isFinite(expectedMs) && Math.abs(expectedMs - actualMs) > 1000) {
        throw new ConflictException('提案已被他人修改，请刷新后重试');
      }
    }

    const submitNow = dto.submitForReview === true;
    const now = new Date();
    return this.prisma.ingredientProposal.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title: String(dto.title).trim() }),
        ...(dto.batchKey !== undefined && { batchKey: dto.batchKey?.trim() || null }),
        ...(dto.batchTitle !== undefined && {
          batchTitle: dto.batchTitle?.trim() || null,
        }),
        ...(dto.payload !== undefined && {
          payload: dto.payload as Prisma.InputJsonValue,
        }),
        ...(dto.rationale !== undefined && { rationale: dto.rationale }),
        ...(dto.evidence !== undefined && {
          evidence: dto.evidence as Prisma.InputJsonValue,
        }),
        ...(submitNow && {
          status: IngredientProposalStatus.PENDING_REVIEW,
          submittedBy: actor.userId,
          submittedAt: now,
        }),
      },
    });
  }

  async submit(id: string, actor: ProposalActor) {
    const existing = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    if (
      existing.status !== IngredientProposalStatus.DRAFT &&
      existing.status !== IngredientProposalStatus.REJECTED
    ) {
      throw new ConflictException(
        `仅 DRAFT 或 REJECTED 提案可提交审核，当前状态为 ${existing.status}`,
      );
    }

    // 永远不因 WARNING 阻拦提交审核
    return this.prisma.ingredientProposal.update({
      where: { id },
      data: {
        status: IngredientProposalStatus.PENDING_REVIEW,
        submittedBy: actor.userId,
        submittedAt: new Date(),
      },
    });
  }

  async preview(id: string, options: ApproveProposalOptions = {}) {
    const proposal = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!proposal) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    return this.previewService.evaluate({
      id: proposal.id,
      action: proposal.action,
      ingredientType: proposal.ingredientType,
      targetIngredientId: proposal.targetIngredientId,
      payload: (proposal.payload ?? {}) as IngredientProposalPayload,
      baseSnapshot:
        (proposal.baseSnapshot as IngredientBaseSnapshot | null) ?? null,
      options,
    });
  }

  async approve(
    id: string,
    options: ApproveProposalOptions,
    adminActor: ProposalActor,
  ) {
    const proposal = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!proposal) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    if (proposal.status !== IngredientProposalStatus.PENDING_REVIEW) {
      throw new ConflictException(
        `仅 PENDING_REVIEW 提案可审核通过，当前状态为 ${proposal.status}`,
      );
    }

    const payload = (proposal.payload ?? {}) as IngredientProposalPayload;
    const evidence =
      (proposal.evidence as IngredientProposalEvidence | null) ?? null;
    const baseSnapshot =
      (proposal.baseSnapshot as IngredientBaseSnapshot | null) ?? null;

    const preview = await this.previewService.evaluate({
      id: proposal.id,
      action: proposal.action,
      ingredientType: proposal.ingredientType,
      targetIngredientId: proposal.targetIngredientId,
      payload,
      baseSnapshot,
      options,
    });

    if (preview.blockers.length > 0) {
      const hasConflict = preview.blockers.some(
        (b) =>
          b.code === 'CONCURRENCY_CONFLICT' || b.code === 'CONFIRM_FORCE_REQUIRED',
      );
      const body = {
        code: hasConflict ? 'CONFLICT_OR_CONFIRM_REQUIRED' : 'PROPOSAL_BLOCKED',
        message: `提案存在 ${preview.blockers.length} 项硬阻断：${preview.blockers.map((b) => b.message).join('；')}`,
        blockers: preview.blockers,
      };
      if (hasConflict) {
        throw new ConflictException(body);
      }
      throw new BadRequestException(body);
    }

    let allergensTouched = false;
    let nutritionAction = 'NONE';
    let equivalenceAction: string | null = null;
    let targetId = proposal.targetIngredientId ?? '';

    const committed = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // 1. 首步原子抢占状态，防双击重复落库
      const claim = await tx.ingredientProposal.updateMany({
        where: {
          id: proposal.id,
          status: IngredientProposalStatus.PENDING_REVIEW,
        },
        data: {
          status: IngredientProposalStatus.APPROVED,
          reviewedBy: adminActor.userId,
          reviewedAt: now,
          reviewNote: options.reviewNote ?? null,
        },
      });
      if (claim.count === 0) {
        throw new ConflictException('提案状态已变更，无法重复审核');
      }

      const existing =
        proposal.action === 'UPDATE' && proposal.targetIngredientId
          ? await tx.ingredient.findUnique({
              where: { id: proposal.targetIngredientId },
            })
          : null;
      if (proposal.action === 'UPDATE' && !existing) {
        throw new NotFoundException(
          `目标原料不存在: ${proposal.targetIngredientId}`,
        );
      }

      const nextName =
        payload.name !== undefined
          ? normalizeIngredientName(payload.name)
          : normalizeIngredientName(existing?.name);
      const nextBrand =
        payload.brand !== undefined
          ? normalizeOptionalIdentityText(payload.brand)
          : normalizeOptionalIdentityText(existing?.brand);
      const nextProductModel =
        payload.productModel !== undefined
          ? normalizeOptionalIdentityText(payload.productModel)
          : normalizeOptionalIdentityText(existing?.productModel);

      // 2. 全类型统一事务级重名锁
      if (nextName) {
        await acquireIngredientNameLock(tx, nextName);
        const dup = await tx.ingredient.findFirst({
          where: {
            name: nextName,
            brand: nextBrand,
            productModel: nextProductModel,
            ...(existing ? { id: { not: existing.id } } : {}),
          },
          select: { id: true },
        });
        if (dup) {
          throw new ConflictException(`已存在相同名称/品牌/规格的原料：${nextName}`);
        }
      }

      const skuUpserts = payload.procurementSkuOps?.upsert ?? [];
      let computedFoodInitPrice = Number(
        payload.currentPricePerPurchaseUnit ?? 0,
      );
      let initSkuRatio = 1;
      if (
        proposal.action === 'CREATE' &&
        proposal.ingredientType === 'FOOD' &&
        skuUpserts.length > 0
      ) {
        const defaultSku =
          skuUpserts.find((s) => s.isDefault) ?? skuUpserts[0];
        initSkuRatio =
          Number(defaultSku.purchaseToBaseRatio) > 0
            ? Number(defaultSku.purchaseToBaseRatio)
            : Number(defaultSku.packCount ?? 1) *
              Number(defaultSku.netContentPerPack ?? 1);
        computedFoodInitPrice =
          perBaseUnitCost(
            Number(defaultSku.currentPurchasePrice),
            initSkuRatio,
          ) ?? 0;
      }

      const nextProcurementEnabled =
        payload.procurementEnabled !== undefined
          ? Boolean(payload.procurementEnabled)
          : Boolean(existing?.procurementEnabled ?? false);
      const nextRetailEnabled =
        payload.supplementRetailEnabled !== undefined
          ? Boolean(payload.supplementRetailEnabled)
          : Boolean(existing?.supplementRetailEnabled ?? false);
      const nextInventoryTracked =
        payload.inventoryTracked !== undefined
          ? Boolean(payload.inventoryTracked)
          : existing?.inventoryTracked !== false;
      const nextProperties: Record<string, any> = {
        ...((existing?.properties as Record<string, any> | null) ?? {}),
        ...(payload.properties ?? {}),
        ...(proposal.action === 'CREATE'
          ? { ingredientProposalId: proposal.id }
          : {}),
      };
      const nextSafetyStock = !nextInventoryTracked
        ? null
        : payload.safetyStock !== undefined
          ? payload.safetyStock
          : existing?.safetyStock ?? null;

      let ingredientRecord: any;
      if (proposal.action === 'CREATE') {
        ingredientRecord = await tx.ingredient.create({
          data: {
            name: nextName,
            type: proposal.ingredientType,
            procurementStrategy: (payload.procurementStrategy ??
              'DAILY_PURCHASE') as any,
            diyEnabled: Boolean(payload.diyEnabled ?? false),
            procurementEnabled: nextProcurementEnabled,
            supplementRetailEnabled: nextRetailEnabled,
            inventoryTracked: nextInventoryTracked,
            brand: nextBrand,
            productModel: nextProductModel,
            purchaseChannel: payload.purchaseChannel ?? null,
            notes: payload.notes ?? null,
            baseUnit: (payload.baseUnit ?? 'G') as any,
            unitDisplayLabel: payload.unitDisplayLabel ?? null,
            purchaseUnit:
              payload.purchaseUnit?.trim() ||
              payload.unitDisplayLabel?.trim() ||
              payload.baseUnit ||
              'G',
            purchaseToBaseRatio:
              proposal.ingredientType === 'FOOD'
                ? 1
                : Number(payload.purchaseToBaseRatio ?? 1),
            currentPricePerPurchaseUnit:
              proposal.ingredientType === 'FOOD'
                ? computedFoodInitPrice
                : Number(payload.currentPricePerPurchaseUnit ?? 0),
            weightG: payload.weightG ?? null,
            maxCapacityG: payload.maxCapacityG ?? null,
            safetyStock: nextSafetyStock,
            physicalForm: (payload.physicalForm as any) ?? null,
            isOilBased: Boolean(payload.isOilBased ?? false),
            shelfLifeMonths: payload.shelfLifeMonths ?? null,
            storageCondition: payload.storageCondition ?? null,
            openedShelfLifeDays: payload.openedShelfLifeDays ?? null,
            properties: nextProperties as Prisma.InputJsonValue,
          },
        });
        targetId = ingredientRecord.id;
      } else {
        const updateData: Prisma.IngredientUpdateInput = {
          ...(payload.name !== undefined && { name: nextName }),
          ...(payload.brand !== undefined && { brand: nextBrand }),
          ...(payload.productModel !== undefined && {
            productModel: nextProductModel,
          }),
          ...(payload.purchaseChannel !== undefined && {
            purchaseChannel: payload.purchaseChannel,
          }),
          ...(payload.notes !== undefined && { notes: payload.notes }),
          ...(payload.baseUnit !== undefined && {
            baseUnit: payload.baseUnit as any,
          }),
          ...(payload.unitDisplayLabel !== undefined && {
            unitDisplayLabel: payload.unitDisplayLabel,
          }),
          ...(payload.purchaseUnit !== undefined && {
            purchaseUnit: payload.purchaseUnit ?? existing!.purchaseUnit,
          }),
          ...(payload.purchaseToBaseRatio !== undefined &&
            payload.purchaseToBaseRatio !== null && {
              purchaseToBaseRatio: Number(payload.purchaseToBaseRatio),
            }),
          ...(payload.currentPricePerPurchaseUnit !== undefined &&
            payload.currentPricePerPurchaseUnit !== null &&
            proposal.ingredientType !== 'FOOD' && {
              currentPricePerPurchaseUnit: Number(
                payload.currentPricePerPurchaseUnit,
              ),
            }),
          ...(payload.procurementStrategy !== undefined && {
            procurementStrategy: payload.procurementStrategy as any,
          }),
          ...(payload.diyEnabled !== undefined && {
            diyEnabled: payload.diyEnabled,
          }),
          ...(payload.procurementEnabled !== undefined && {
            procurementEnabled: nextProcurementEnabled,
          }),
          ...(payload.supplementRetailEnabled !== undefined && {
            supplementRetailEnabled: nextRetailEnabled,
          }),
          ...(payload.inventoryTracked !== undefined && {
            inventoryTracked: nextInventoryTracked,
          }),
          ...(payload.weightG !== undefined && { weightG: payload.weightG }),
          ...(payload.maxCapacityG !== undefined && {
            maxCapacityG: payload.maxCapacityG,
          }),
          ...(payload.safetyStock !== undefined ||
          payload.inventoryTracked === false
            ? { safetyStock: nextSafetyStock }
            : {}),
          ...(payload.physicalForm !== undefined && {
            physicalForm: payload.physicalForm as any,
          }),
          ...(payload.isOilBased !== undefined && {
            isOilBased: payload.isOilBased,
          }),
          ...(payload.shelfLifeMonths !== undefined && {
            shelfLifeMonths: payload.shelfLifeMonths,
          }),
          ...(payload.storageCondition !== undefined && {
            storageCondition: payload.storageCondition,
          }),
          ...(payload.openedShelfLifeDays !== undefined && {
            openedShelfLifeDays: payload.openedShelfLifeDays,
          }),
          ...(payload.properties !== undefined && {
            properties: nextProperties as Prisma.InputJsonValue,
          }),
        };

        ingredientRecord = await tx.ingredient.update({
          where: { id: existing!.id },
          data: updateData,
        });
        targetId = ingredientRecord.id;

        // 非食材价格/倍数变更写入折合每基准单位成本历史
        if (
          proposal.ingredientType !== 'FOOD' &&
          (payload.currentPricePerPurchaseUnit !== undefined ||
            payload.purchaseToBaseRatio !== undefined)
        ) {
          const oldUnitCost =
            perBaseUnitCost(
              Number(existing!.currentPricePerPurchaseUnit),
              existing!.purchaseToBaseRatio,
            ) ?? 0;
          const newUnitCost =
            perBaseUnitCost(
              Number(ingredientRecord.currentPricePerPurchaseUnit),
              ingredientRecord.purchaseToBaseRatio,
            ) ?? 0;
          if (Math.abs(newUnitCost - oldUnitCost) > 1e-9) {
            await this.costHistory.record({
              tx,
              ingredientId: targetId,
              oldCost: oldUnitCost,
              newCost: newUnitCost,
              source: 'MANUAL',
              operatorId: adminActor.userId,
              note: `提案审核通过（${proposal.id}）`,
            });
          }
        }
      }

      // 3. 原料标签增量 Ops
      if (payload.tagOps) {
        await this.applyTagOpsInTx(tx, targetId, payload.tagOps);
      }

      // 4. 过敏原标签增量 Ops（提交后需 invalidate 缓存）
      if (payload.allergenTagOps && this.allergenVocabularyService) {
        const nextAllergenIds = await this.computeNextIds(
          async () => {
            const rows = await tx.ingredientAllergenTag.findMany({
              where: { ingredientId: targetId },
              select: { allergenTagId: true },
            });
            return rows.map((r) => r.allergenTagId);
          },
          payload.allergenTagOps,
        );
        await this.allergenVocabularyService.setIngredientAllergenTags(
          targetId,
          nextAllergenIds,
          'MANUAL',
          tx,
        );
        allergensTouched = true;
      }

      // 5. 采购 SKU 增量 Ops
      let firstSkuId: string | null = null;
      if (payload.procurementSkuOps) {
        const deactivateIds = payload.procurementSkuOps.deactivateIds ?? [];
        if (deactivateIds.length > 0) {
          await tx.procurementSku.updateMany({
            where: { id: { in: deactivateIds }, ingredientId: targetId },
            data: { isActive: false },
          });
        }
        for (const sku of skuUpserts) {
          const ratio =
            Number(sku.purchaseToBaseRatio) > 0
              ? Number(sku.purchaseToBaseRatio)
              : Number(sku.packCount ?? 1) *
                Number(sku.netContentPerPack ?? 1);
          const skuData = {
            name: sku.name?.trim() || nextName,
            brand: sku.brand ?? null,
            productModel: sku.productModel ?? null,
            purchaseChannel: sku.purchaseChannel ?? null,
            purchaseUnit: sku.purchaseUnit,
            packaging: (sku.packaging ?? null) as Prisma.InputJsonValue,
            purchaseToBaseRatio: ratio,
            currentPurchasePrice: Number(sku.currentPurchasePrice),
            notes: sku.notes ?? null,
            isDefault: Boolean(sku.isDefault ?? false),
            isActive: sku.isActive !== false,
            sortOrder: Number(sku.sortOrder ?? 0),
            sourceScreenshotUrl: sku.sourceScreenshotUrl ?? null,
          };
          if (sku.id) {
            const existingSku =
              typeof tx.procurementSku?.findUnique === 'function'
                ? await tx.procurementSku.findUnique({
                    where: { id: sku.id },
                    select: { currentPurchasePrice: true },
                  })
                : null;
            await tx.procurementSku.update({
              where: { id: sku.id },
              data: skuData,
            });
            const oldSkuPrice =
              existingSku?.currentPurchasePrice !== null &&
              existingSku?.currentPurchasePrice !== undefined
                ? Number(existingSku.currentPurchasePrice)
                : null;
            const newSkuPrice = Number(sku.currentPurchasePrice);
            if (
              newSkuPrice > 0 &&
              (oldSkuPrice === null ||
                Math.abs(newSkuPrice - oldSkuPrice) > 1e-6) &&
              typeof tx.procurementSkuPriceHistory?.create === 'function'
            ) {
              await tx.procurementSkuPriceHistory.create({
                data: {
                  procurementSkuId: sku.id,
                  ingredientId: targetId,
                  oldPrice: oldSkuPrice,
                  newPrice: newSkuPrice,
                  source: 'MANUAL',
                  operatorId: adminActor.userId,
                  note: `提案审核通过更新采购商品价（${proposal.id}）`,
                },
              });
            }
            firstSkuId ??= sku.id;
          } else {
            const createdSku = await tx.procurementSku.create({
              data: {
                ingredientId: targetId,
                ...skuData,
                createdById: adminActor.userId,
                createdSource: 'PROPOSAL',
              },
              select: { id: true },
            });
            const initSkuPrice = Number(sku.currentPurchasePrice);
            if (
              initSkuPrice > 0 &&
              typeof tx.procurementSkuPriceHistory?.create === 'function'
            ) {
              await tx.procurementSkuPriceHistory.create({
                data: {
                  procurementSkuId: createdSku.id,
                  ingredientId: targetId,
                  oldPrice: null,
                  newPrice: initSkuPrice,
                  source: 'MANUAL',
                  operatorId: adminActor.userId,
                  note: `提案审核建档初始采购商品价（${proposal.id}）`,
                },
              });
            }
            firstSkuId ??= createdSku.id;
          }
        }
      }

      if (
        proposal.action === 'CREATE' &&
        proposal.ingredientType === 'FOOD' &&
        computedFoodInitPrice > 0
      ) {
        await this.costHistory.record({
          tx,
          ingredientId: targetId,
          oldCost: null,
          newCost: computedFoodInitPrice,
          source: 'INIT_FROM_SKU',
          procurementSkuId: firstSkuId,
          operatorId: adminActor.userId,
          note: `提案建档初始化（${proposal.id}）`,
        });
      }

      // 6. DIY 推荐商品增量 Ops
      if (payload.recommendedProductOps) {
        const deactivateIds = payload.recommendedProductOps.deactivateIds ?? [];
        if (deactivateIds.length > 0) {
          await tx.recommendedProduct.updateMany({
            where: { id: { in: deactivateIds }, ingredientId: targetId },
            data: { isActive: false },
          });
        }
        for (const prod of payload.recommendedProductOps.upsert ?? []) {
          const prodData = {
            name: prod.name,
            brand: prod.brand ?? null,
            productModel: prod.productModel ?? null,
            purchaseChannel: prod.purchaseChannel ?? null,
            purchaseLink: (prod.purchaseLink ?? null) as Prisma.InputJsonValue,
            imageUrl: prod.imageUrl ?? null,
            activeNutrients: (prod.activeNutrients ??
              null) as Prisma.InputJsonValue,
            displayUnit: prod.displayUnit ?? null,
            isActive: prod.isActive !== false,
            sortOrder: Number(prod.sortOrder ?? 0),
          };
          if (prod.id) {
            await tx.recommendedProduct.update({
              where: { id: prod.id },
              data: prodData,
            });
          } else {
            await tx.recommendedProduct.create({
              data: { ingredientId: targetId, ...prodData },
            });
          }
        }
      }

      // 7. 营养档案增量 Ops + 双向同步（PACKAGING 跳过）
      const nutritionFoodIds: string[] = [];
      let primaryNutritionFoodId: string | null = null;
      let nutritionChanged = false;
      if (
        proposal.ingredientType !== 'PACKAGING' &&
        payload.nutritionProfileOps
      ) {
        const nfResult = await this.applyNutritionProfileOpsInTx({
          tx,
          ingredientId: targetId,
          ingredientName: nextName,
          ingredientType: proposal.ingredientType,
          ops: payload.nutritionProfileOps,
          actorId: adminActor.userId,
        });
        nutritionAction = nfResult.action;
        nutritionFoodIds.push(...nfResult.nutritionFoodIds);
        primaryNutritionFoodId = nfResult.primaryNutritionFoodId;
        nutritionChanged = nfResult.changed;
      }

      // 8. inventoryTracked true → false 清残余库存
      if (
        existing &&
        existing.inventoryTracked !== false &&
        nextInventoryTracked === false &&
        this.inventoryService
      ) {
        await this.inventoryService.clearNonStockedResidualInTx(
          tx,
          targetId,
          adminActor.userId,
        );
      }

      // 9. 补剂等价组归组与营养变动退回草稿
      if (
        proposal.ingredientType === 'SUPPLEMENT' &&
        this.supplementEquivalenceService
      ) {
        if (payload.equivalenceGroupId !== undefined) {
          if (payload.equivalenceGroupId === null || payload.equivalenceGroupId === '') {
            await tx.ingredient.update({
              where: { id: targetId },
              data: { equivalenceGroupId: null },
            });
            equivalenceAction = 'UNASSIGNED';
          } else {
            await this.supplementEquivalenceService.assignInTransaction(
              tx,
              [targetId],
              payload.equivalenceGroupId,
              { id: adminActor.userId },
              {
                reapprove: options.reapproveGroup === true,
                priority: payload.equivalencePriority ?? null,
              },
            );
            equivalenceAction = options.reapproveGroup
              ? 'ASSIGNED_AND_REAPPROVED'
              : 'ASSIGNED';
          }
        } else if (nutritionChanged && !options.reapproveGroup) {
          const demoted =
            await this.supplementEquivalenceService.demoteForMemberNutritionChangeInTx(
              tx,
              targetId,
              { id: adminActor.userId },
              `提案审核营养变更（${proposal.id}）`,
            );
          if (demoted.demoted) {
            equivalenceAction = 'DEMOTED_TO_DRAFT';
          }
        }
      }

      // 10. CREATE 写入 IngredientCreationAudit（draftId NOT NULL）
      if (
        proposal.action === 'CREATE' &&
        typeof tx.ingredientCreationAudit?.create === 'function'
      ) {
        await tx.ingredientCreationAudit.create({
          data: {
            draftId: proposal.id,
            ingredientId: targetId,
            nutritionFoodIds,
            proposals: payload as unknown as Prisma.InputJsonValue,
            changes: {
              source: proposal.source,
              action: proposal.action,
              proposalId: proposal.id,
            } as Prisma.InputJsonValue,
            committedBy: adminActor.userId,
          },
        });
      }

      // 11. 补剂标签证据（servingUnitsPerDose > 0 时才写入，严格满足 NOT NULL 约束）
      if (
        proposal.ingredientType === 'SUPPLEMENT' &&
        evidence &&
        Number(evidence.servingUnitsPerDose) > 0 &&
        typeof tx.supplementLabelEvidence?.create === 'function'
      ) {
        const servingUnitsPerDose = Number(evidence.servingUnitsPerDose);
        await tx.supplementLabelEvidence.create({
          data: {
            ingredientId: targetId,
            nutritionFoodId: primaryNutritionFoodId,
            productUrl: evidence.productUrl ?? null,
            productName: evidence.productName ?? nextName,
            servingUnitsPerDose,
            labelImageUrl: evidence.labelImageUrl ?? null,
            frontImageUrl: evidence.frontImageUrl ?? null,
            labelText: evidence.labelText ?? null,
            selectionSnapshot: (evidence.selectionSnapshot ??
              null) as Prisma.InputJsonValue,
            conversionSnapshot: {
              servingUnitsPerDose,
              unitDisplayLabel: ingredientRecord.unitDisplayLabel ?? null,
              source: 'INGREDIENT_PROPOSAL',
              proposalId: proposal.id,
            } as Prisma.InputJsonValue,
            createdBy: adminActor.userId,
          },
        });
      }

      return { targetId, nutritionFoodIds, primaryNutritionFoodId };
    });

    // 事务提交后刷新过敏原内存缓存
    if (allergensTouched && this.allergenVocabularyService) {
      this.allergenVocabularyService.invalidate();
    }

    // 事务提交后跑全链路回查（永不抛错）
    const verification = await this.verificationService.verify(
      committed.targetId,
    );
    const resultSummary = {
      ingredientId: committed.targetId,
      nutritionAction,
      equivalenceAction,
      verification,
    };

    const updatedProposal = await this.prisma.ingredientProposal.update({
      where: { id: proposal.id },
      data: {
        resultIngredientId: committed.targetId,
        resultSummary: resultSummary as unknown as Prisma.InputJsonValue,
      },
    });

    return {
      proposal: updatedProposal,
      resultSummary,
    };
  }

  async batchApprove(ids: string[], adminActor: ProposalActor) {
    const uniqueIds = Array.from(
      new Set((ids ?? []).map((id) => String(id ?? '').trim()).filter(Boolean)),
    );
    const approved: Array<{ id: string; resultIngredientId: string }> = [];
    const skipped: Array<{ id: string; reason: string }> = [];

    for (const id of uniqueIds) {
      try {
        const proposal = await this.prisma.ingredientProposal.findUnique({
          where: { id },
        });
        if (!proposal) {
          skipped.push({ id, reason: '提案不存在' });
          continue;
        }
        if (proposal.status !== IngredientProposalStatus.PENDING_REVIEW) {
          skipped.push({ id, reason: `状态不是待审核（${proposal.status}）` });
          continue;
        }
        const preview = await this.previewService.evaluate({
          id: proposal.id,
          action: proposal.action,
          ingredientType: proposal.ingredientType,
          targetIngredientId: proposal.targetIngredientId,
          payload: (proposal.payload ?? {}) as IngredientProposalPayload,
          baseSnapshot:
            (proposal.baseSnapshot as IngredientBaseSnapshot | null) ?? null,
        });
        if (!preview.safeForBatchApprove) {
          const reasons: string[] = [];
          if (preview.blockers.length > 0) {
            reasons.push(`${preview.blockers.length} 项硬阻断`);
          }
          if (preview.warnings.length > 0) {
            reasons.push(`${preview.warnings.length} 项提醒`);
          }
          if (preview.recipeImpactCount > 0) {
            reasons.push(`影响 ${preview.recipeImpactCount} 条食谱`);
          }
          if (preview.hasConcurrencyConflict) {
            reasons.push('存在并发冲突');
          }
          skipped.push({ id, reason: `不符合安全批量通过条件：${reasons.join('、')}` });
          continue;
        }

        const res = await this.approve(id, {}, adminActor);
        approved.push({
          id,
          resultIngredientId: res.resultSummary.ingredientId,
        });
      } catch (error) {
        skipped.push({
          id,
          reason: error instanceof Error ? error.message : '批量审核失败',
        });
      }
    }

    return { approved, skipped };
  }

  async reject(id: string, reviewNote: string, adminActor: ProposalActor) {
    const note = String(reviewNote ?? '').trim();
    if (!note) {
      throw new BadRequestException('退回修改必须填写审核意见 reviewNote');
    }
    const existing = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    if (existing.status !== IngredientProposalStatus.PENDING_REVIEW) {
      throw new ConflictException(
        `仅 PENDING_REVIEW 提案可退回，当前状态为 ${existing.status}`,
      );
    }

    return this.prisma.ingredientProposal.update({
      where: { id },
      data: {
        status: IngredientProposalStatus.REJECTED,
        reviewNote: note,
        reviewedBy: adminActor.userId,
        reviewedAt: new Date(),
      },
    });
  }

  async discard(id: string, actor: ProposalActor) {
    const existing = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    if (
      existing.status !== IngredientProposalStatus.DRAFT &&
      existing.status !== IngredientProposalStatus.PENDING_REVIEW &&
      existing.status !== IngredientProposalStatus.REJECTED
    ) {
      throw new ConflictException(`当前状态（${existing.status}）不可作废`);
    }
    if (existing.createdBy !== actor.userId && actor.role !== 'ADMIN') {
      throw new ForbiddenException('无权作废他人创建的提案');
    }

    return this.prisma.ingredientProposal.update({
      where: { id },
      data: {
        status: IngredientProposalStatus.DISCARDED,
        reviewedBy: actor.userId,
        reviewedAt: new Date(),
      },
    });
  }

  async reverify(id: string) {
    const existing = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    if (
      existing.status !== IngredientProposalStatus.APPROVED ||
      !existing.resultIngredientId
    ) {
      throw new ConflictException('仅已落库通过（APPROVED）的提案可重新回查');
    }

    const verification = await this.verificationService.verify(
      existing.resultIngredientId,
    );
    const prevSummary = (existing.resultSummary ?? {}) as Record<string, any>;
    const nextSummary = { ...prevSummary, verification };

    return this.prisma.ingredientProposal.update({
      where: { id },
      data: {
        resultSummary: nextSummary as unknown as Prisma.InputJsonValue,
      },
    });
  }

  private async captureBaseSnapshot(
    ingredientId: string,
  ): Promise<IngredientBaseSnapshot> {
    const ing = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      include: {
        tags: { select: { tagId: true } },
        allergenTags: { select: { allergenTagId: true } },
        nutritionFoodMappings: {
          include: {
            nutritionFood: {
              select: {
                id: true,
                preparationState: true,
                updatedAt: true,
                _count: { select: { mappings: true } },
              },
            },
          },
        },
        procurementSkus: { select: { id: true } },
        recommendedProducts: { select: { id: true } },
      },
    });
    if (!ing) {
      throw new NotFoundException(`目标原料不存在: ${ingredientId}`);
    }

    return {
      ingredient: {
        ...ing,
        currentPricePerPurchaseUnit: Number(ing.currentPricePerPurchaseUnit ?? 0),
        tags: undefined,
        allergenTags: undefined,
        nutritionFoodMappings: undefined,
        procurementSkus: undefined,
        recommendedProducts: undefined,
      },
      tagIds: ing.tags.map((t) => t.tagId),
      allergenTagIds: ing.allergenTags.map((t) => t.allergenTagId),
      nutritionFoodMappings: ing.nutritionFoodMappings.map((m) => ({
        id: m.id,
        nutritionFoodId: m.nutritionFoodId,
        isPrimary: m.isPrimary,
        yieldRate: m.yieldRate,
        preparationState: m.nutritionFood?.preparationState ?? null,
        sharedMappingCount: m.nutritionFood?._count?.mappings ?? 1,
        updatedAt: m.nutritionFood?.updatedAt?.toISOString(),
      })),
      procurementSkuIds: ing.procurementSkus.map((s) => s.id),
      recommendedProductIds: ing.recommendedProducts.map((r) => r.id),
      updatedAt: ing.updatedAt.toISOString(),
    };
  }

  private async computeNextIds(
    loadCurrent: () => Promise<string[]>,
    ops: { add?: string[]; remove?: string[]; set?: string[] },
  ): Promise<string[]> {
    if (Array.isArray(ops.set)) {
      return Array.from(new Set(ops.set.filter(Boolean)));
    }
    const current = new Set(await loadCurrent());
    for (const id of ops.add ?? []) {
      if (id) current.add(id);
    }
    for (const id of ops.remove ?? []) {
      current.delete(id);
    }
    return Array.from(current);
  }

  private async applyTagOpsInTx(
    tx: Prisma.TransactionClient,
    ingredientId: string,
    ops: { add?: string[]; remove?: string[]; set?: string[] },
  ) {
    const nextIds = await this.computeNextIds(async () => {
      const rows = await tx.ingredientTagAssignment.findMany({
        where: { ingredientId },
        select: { tagId: true },
      });
      return rows.map((r) => r.tagId);
    }, ops);

    await tx.ingredientTagAssignment.deleteMany({ where: { ingredientId } });
    if (nextIds.length > 0) {
      await tx.ingredientTagAssignment.createMany({
        data: nextIds.map((tagId) => ({ ingredientId, tagId })),
      });
    }
  }

  private async applyNutritionProfileOpsInTx(params: {
    tx: Prisma.TransactionClient;
    ingredientId: string;
    ingredientName: string;
    ingredientType: string;
    ops: NonNullable<IngredientProposalPayload['nutritionProfileOps']>;
    actorId: string;
  }): Promise<{
    action: string;
    nutritionFoodIds: string[];
    primaryNutritionFoodId: string | null;
    changed: boolean;
  }> {
    const { tx, ingredientId, ingredientName, ingredientType, ops, actorId } =
      params;
    const nutritionFoodIds: string[] = [];
    let primaryNutritionFoodId: string | null = null;
    let action = 'NONE';
    let changed = false;

    for (const item of ops.upsert ?? []) {
      const isPrimary = item.isPrimary === true;
      let targetData = item.nutritionData;

      if (item.nutritionFoodId) {
        const existingFood = await tx.nutritionFood.findUnique({
          where: { id: item.nutritionFoodId },
        });
        if (existingFood && !targetData && item.nutrientPatch) {
          targetData = mergeNutritionDataPatch(
            existingFood.nutritionData as Record<string, any>,
            item.nutrientPatch,
          );
        }
        if (targetData) {
          const normalized = normalizeNutritionProfileForWrite(
            targetData as any,
          );
          const persisted = denormalizeNutritionProfileForPersistence(
            normalized as any,
          );
          if (isPrimary && this.nutritionFoodService) {
            await tx.ingredient.update({
              where: { id: ingredientId },
              data: { nutritionProfile: persisted as unknown as Prisma.InputJsonValue },
            });
            const syncRes =
              await this.nutritionFoodService.syncIngredientNutritionToPrimaryFoodInTx(
                tx,
                {
                  ingredientId,
                  ingredientName,
                  ingredientType,
                  nutritionProfile: persisted,
                  actorId,
                  preparationState: item.preparationState ?? undefined,
                },
              );
            action = syncRes.action;
            primaryNutritionFoodId =
              syncRes.nutritionFoodId ?? item.nutritionFoodId;
            if (syncRes.nutritionFoodId) {
              nutritionFoodIds.push(syncRes.nutritionFoodId);
            }
            changed = true;
          } else {
            await tx.nutritionFood.update({
              where: { id: item.nutritionFoodId },
              data: { nutritionData: persisted as unknown as Prisma.InputJsonValue },
            });
            nutritionFoodIds.push(item.nutritionFoodId);
            changed = true;
          }
        } else {
          nutritionFoodIds.push(item.nutritionFoodId);
        }
      } else if (targetData || item.nutrientPatch) {
        const raw = targetData ?? item.nutrientPatch!;
        const normalized = normalizeNutritionProfileForWrite(raw as any);
        const persisted = denormalizeNutritionProfileForPersistence(
          normalized as any,
        );
        if (this.nutritionFoodService && (isPrimary || (ops.upsert?.length ?? 0) === 1)) {
          await tx.ingredient.update({
            where: { id: ingredientId },
            data: { nutritionProfile: persisted as unknown as Prisma.InputJsonValue },
          });
          const syncRes =
            await this.nutritionFoodService.syncIngredientNutritionToPrimaryFoodInTx(
              tx,
              {
                ingredientId,
                ingredientName,
                ingredientType,
                nutritionProfile: persisted,
                actorId,
                preparationState: item.preparationState ?? null,
              },
            );
          action = syncRes.action;
          primaryNutritionFoodId = syncRes.nutritionFoodId ?? null;
          if (syncRes.nutritionFoodId) {
            nutritionFoodIds.push(syncRes.nutritionFoodId);
          }
          changed = true;
        } else {
          const baseName = (item.name || ingredientName).trim().slice(0, 200);
          const dataSource = item.dataSource || 'MANUAL';
          await acquireIngredientNameLock(tx, `nf:${baseName}:${dataSource}`);
          const maxAgg = await tx.nutritionFood.aggregate({
            where: { name: baseName, dataSource },
            _max: { version: true },
          });
          const created = await tx.nutritionFood.create({
            data: {
              name: baseName,
              nameEn: item.nameEn ?? null,
              displayNameZh: item.displayNameZh ?? null,
              category: (item.category ??
                (ingredientType === 'SUPPLEMENT'
                  ? NutritionFoodCategory.SUPPLEMENT
                  : NutritionFoodCategory.OTHER)) as NutritionFoodCategory,
              dataSource,
              externalId: item.externalId ?? null,
              version: (maxAgg._max?.version ?? 0) + 1,
              status: NutritionFoodStatus.VERIFIED,
              verifiedBy: actorId,
              verifiedAt: new Date(),
              createdBy: actorId,
              preparationState: item.preparationState ?? null,
              preparationStateLabel: item.preparationStateLabel ?? null,
              ediblePortionLabel: item.ediblePortionLabel ?? null,
              processingLabel: item.processingLabel ?? null,
              defaultSupplementTargets: (item.defaultSupplementTargets ??
                undefined) as Prisma.InputJsonValue,
              nutritionData: persisted as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });
          await tx.nutritionFoodMapping.create({
            data: {
              nutritionFoodId: created.id,
              ingredientId,
              yieldRate: item.yieldRate ?? 1.0,
              isPrimary,
              notes: item.notes ?? null,
            },
          });
          nutritionFoodIds.push(created.id);
          action = 'CREATED';
          changed = true;
        }
      }
    }

    if (ops.setPrimaryProfileId) {
      await tx.nutritionFoodMapping.updateMany({
        where: { ingredientId, isPrimary: true },
        data: { isPrimary: false },
      });
      await tx.nutritionFoodMapping.updateMany({
        where: { ingredientId, nutritionFoodId: ops.setPrimaryProfileId },
        data: { isPrimary: true },
      });
      const food = await tx.nutritionFood.findUnique({
        where: { id: ops.setPrimaryProfileId },
        select: { nutritionData: true },
      });
      if (food) {
        await tx.ingredient.update({
          where: { id: ingredientId },
          data: { nutritionProfile: food.nutritionData as Prisma.InputJsonValue },
        });
        primaryNutritionFoodId = ops.setPrimaryProfileId;
        changed = true;
      }
    }

    if (ops.removeMappingIds && ops.removeMappingIds.length > 0) {
      await tx.nutritionFoodMapping.deleteMany({
        where: { id: { in: ops.removeMappingIds }, ingredientId, isPrimary: false },
      });
    }

    return { action, nutritionFoodIds, primaryNutritionFoodId, changed };
  }
}
