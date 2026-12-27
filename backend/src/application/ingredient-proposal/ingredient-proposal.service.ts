import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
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
  areNutritionProfilesSemanticallyEqual,
  denormalizeNutritionProfileForPersistence,
  normalizeNutritionProfileForWrite,
} from '../../domain/ingredient/nutrition-profile.utils';
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import {
  buildProposalDiff,
  detectTouchedFieldConflicts,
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

const VALID_ACTIONS = new Set<string>(Object.values(IngredientProposalAction));
const VALID_STATUSES = new Set<string>(Object.values(IngredientProposalStatus));
const VALID_SOURCES = new Set<string>(Object.values(IngredientProposalSource));
const VALID_TYPES = new Set<string>(Object.values(IngredientType));

function assertPlainObject(value: unknown, label: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`${label} 必须是 JSON 对象`);
  }
}

function assertMaxLength(
  value: string | null | undefined,
  max: number,
  label: string,
): void {
  if (typeof value === 'string' && value.length > max) {
    throw new BadRequestException(`${label} 长度不能超过 ${max} 个字符`);
  }
}

function validateEvidenceBounds(
  evidence: IngredientProposalEvidence | null | undefined,
): void {
  if (!evidence) return;
  assertMaxLength(evidence.productName, 200, 'evidence.productName');
  assertMaxLength(evidence.productUrl, 500, 'evidence.productUrl');
  assertMaxLength(evidence.frontImageUrl, 500, 'evidence.frontImageUrl');
  assertMaxLength(evidence.labelImageUrl, 500, 'evidence.labelImageUrl');
}

@Injectable()
export class IngredientProposalService {
  private readonly logger = new Logger(IngredientProposalService.name);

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

    if (query.status && !VALID_STATUSES.has(String(query.status))) {
      throw new BadRequestException(`无效的提案状态：${String(query.status)}`);
    }
    if (query.action && !VALID_ACTIONS.has(String(query.action))) {
      throw new BadRequestException(`无效的提案动作：${String(query.action)}`);
    }
    if (query.ingredientType && !VALID_TYPES.has(String(query.ingredientType))) {
      throw new BadRequestException(`无效的原料类型：${String(query.ingredientType)}`);
    }
    if (query.source && !VALID_SOURCES.has(String(query.source))) {
      throw new BadRequestException(`无效的提案来源：${String(query.source)}`);
    }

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
    let currentSkus: any[] | undefined;
    let currentRecommendedProducts: any[] | undefined;
    let currentNutritionMappings: any[] | undefined;

    if (proposal.action === 'UPDATE' && proposal.targetIngredientId) {
      const ing = await this.prisma.ingredient.findUnique({
        where: { id: proposal.targetIngredientId },
        include: {
          tags: { select: { tagId: true } },
          allergenTags: { select: { allergenTagId: true } },
          procurementSkus: {
            select: {
              id: true,
              name: true,
              purchaseUnit: true,
              purchaseToBaseRatio: true,
              currentPurchasePrice: true,
              isDefault: true,
              isActive: true,
            },
          },
          recommendedProducts: {
            select: {
              id: true,
              name: true,
              brand: true,
              productModel: true,
              isActive: true,
            },
          },
          nutritionFoodMappings: {
            select: {
              id: true,
              nutritionFoodId: true,
              isPrimary: true,
              yieldRate: true,
              nutritionFood: {
                select: {
                  id: true,
                  name: true,
                  displayNameZh: true,
                  dataSource: true,
                  preparationState: true,
                  status: true,
                  nutritionData: true,
                },
              },
            },
          },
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
        currentSkus = (ing.procurementSkus ?? []).map((s) => ({
          ...s,
          currentPurchasePrice: Number(s.currentPurchasePrice ?? 0),
        }));
        currentRecommendedProducts = ing.recommendedProducts ?? [];
        currentNutritionMappings = ing.nutritionFoodMappings ?? [];
      }
    }

    const diff = buildProposalDiff({
      action: proposal.action,
      payload,
      currentIngredient,
      currentTagIds,
      currentAllergenTagIds,
      currentSkus,
      currentRecommendedProducts,
      currentNutritionMappings,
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
    if (!dto?.action || !VALID_ACTIONS.has(dto.action)) {
      throw new BadRequestException('action 必须是 CREATE 或 UPDATE');
    }
    if (!dto?.ingredientType || !VALID_TYPES.has(dto.ingredientType)) {
      throw new BadRequestException(
        'ingredientType 必须是 FOOD、SUPPLEMENT 或 PACKAGING',
      );
    }
    if (dto.source !== undefined && !VALID_SOURCES.has(String(dto.source))) {
      throw new BadRequestException(`无效的提案来源：${String(dto.source)}`);
    }
    const title = String(dto.title ?? '').trim();
    if (!title) {
      throw new BadRequestException('提案标题 title 不能为空');
    }
    assertMaxLength(title, 200, 'title');
    assertMaxLength(dto.batchKey?.trim(), 100, 'batchKey');
    assertMaxLength(dto.batchTitle?.trim(), 200, 'batchTitle');
    assertPlainObject(dto.payload ?? {}, 'payload');
    validateEvidenceBounds(dto.evidence);

    let baseSnapshot: IngredientBaseSnapshot | null = null;
    let baseUpdatedAt: Date | null = null;
    if (dto.action === 'UPDATE') {
      if (!dto.targetIngredientId?.trim()) {
        throw new BadRequestException('UPDATE 提案必须指定 targetIngredientId');
      }
      baseSnapshot = await this.captureBaseSnapshot(dto.targetIngredientId);
      if (baseSnapshot.ingredient.type !== dto.ingredientType) {
        throw new BadRequestException(
          `提案原料类型（${dto.ingredientType}）与目标原料实际类型（${baseSnapshot.ingredient.type}）不一致`,
        );
      }
      baseUpdatedAt = new Date(baseSnapshot.updatedAt);
    }

    const now = new Date();
    const submitNow = dto.submitForReview === true;
    const payload = (dto.payload ?? {}) as IngredientProposalPayload;
    if (submitNow) {
      await this.assertSubmittable({
        action: dto.action,
        ingredientType: dto.ingredientType,
        targetIngredientId:
          dto.action === 'UPDATE' ? dto.targetIngredientId ?? null : null,
        payload,
        baseSnapshot,
      });
    }
    return this.prisma.ingredientProposal.create({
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
        payload: payload as Prisma.InputJsonValue,
        rationale: dto.rationale ?? null,
        evidence: (dto.evidence ?? null) as Prisma.InputJsonValue,
        baseSnapshot: (baseSnapshot ?? null) as unknown as Prisma.InputJsonValue,
        baseUpdatedAt,
        createdBy: actor.userId,
        submittedBy: submitNow ? actor.userId : null,
        submittedAt: submitNow ? now : null,
      },
    });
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

    const isAdmin = actor.role === 'ADMIN';
    const isOwner = existing.createdBy === actor.userId;
    if (!isOwner && !isAdmin) {
      throw new ForbiddenException('无权修改他人创建的提案');
    }

    const isEditableDraft =
      existing.status === IngredientProposalStatus.DRAFT ||
      existing.status === IngredientProposalStatus.REJECTED;
    const isAdminInlinePendingEdit =
      isAdmin && existing.status === IngredientProposalStatus.PENDING_REVIEW;
    if (!isEditableDraft && !isAdminInlinePendingEdit) {
      throw new ConflictException(
        `当前状态（${existing.status}）不可修改；仅草稿/已退回或管理员微调待审提案允许修改`,
      );
    }

    if (dto.expectedUpdatedAt !== undefined) {
      const expectedMs = new Date(dto.expectedUpdatedAt).getTime();
      if (!Number.isFinite(expectedMs)) {
        throw new BadRequestException('expectedUpdatedAt 不是有效的时间戳');
      }
      const actualMs = existing.updatedAt.getTime();
      if (expectedMs !== actualMs) {
        throw new ConflictException('提案已被他人修改，请刷新后重试');
      }
    }

    if (dto.title !== undefined) {
      const trimmedTitle = String(dto.title ?? '').trim();
      if (!trimmedTitle) {
        throw new BadRequestException('提案标题 title 不能为空');
      }
      assertMaxLength(trimmedTitle, 200, 'title');
    }
    if (dto.batchKey !== undefined) {
      assertMaxLength(dto.batchKey?.trim(), 100, 'batchKey');
    }
    if (dto.batchTitle !== undefined) {
      assertMaxLength(dto.batchTitle?.trim(), 200, 'batchTitle');
    }
    if (dto.payload !== undefined) {
      assertPlainObject(dto.payload, 'payload');
    }
    if (dto.evidence !== undefined) {
      validateEvidenceBounds(dto.evidence);
    }

    const submitNow = dto.submitForReview === true && isEditableDraft;
    if (submitNow) {
      const nextPayload = (
        dto.payload !== undefined ? dto.payload : existing.payload ?? {}
      ) as IngredientProposalPayload;
      await this.assertSubmittable({
        id: existing.id,
        action: existing.action,
        ingredientType: existing.ingredientType,
        targetIngredientId: existing.targetIngredientId,
        payload: nextPayload,
        baseSnapshot:
          (existing.baseSnapshot as IngredientBaseSnapshot | null) ?? null,
      });
    }
    const now = new Date();
    const updateResult = await this.prisma.ingredientProposal.updateMany({
      where: {
        id,
        status: existing.status,
        ...(dto.expectedUpdatedAt !== undefined
          ? { updatedAt: existing.updatedAt }
          : {}),
      },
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
    if (updateResult.count === 0) {
      throw new ConflictException('提案状态或版本已变更，请刷新后重试');
    }

    return this.prisma.ingredientProposal.findUnique({ where: { id } });
  }

  async submit(id: string, actor: ProposalActor) {
    const existing = await this.prisma.ingredientProposal.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`提案不存在: ${id}`);
    }
    if (existing.createdBy !== actor.userId && actor.role !== 'ADMIN') {
      throw new ForbiddenException('无权提交他人创建的提案');
    }
    if (
      existing.status !== IngredientProposalStatus.DRAFT &&
      existing.status !== IngredientProposalStatus.REJECTED
    ) {
      throw new ConflictException(
        `仅 DRAFT 或 REJECTED 提案可提交审核，当前状态为 ${existing.status}`,
      );
    }

    // 存在非确认类硬阻断时，禁止进入待审核队列（WARNING 永远不阻拦提交）
    await this.assertSubmittable({
      id: existing.id,
      action: existing.action,
      ingredientType: existing.ingredientType,
      targetIngredientId: existing.targetIngredientId,
      payload: (existing.payload ?? {}) as IngredientProposalPayload,
      baseSnapshot:
        (existing.baseSnapshot as IngredientBaseSnapshot | null) ?? null,
    });

    // 永远不因 WARNING 阻拦提交审核；使用原子状态抢占
    const updated = await this.prisma.ingredientProposal.updateMany({
      where: {
        id,
        status: {
          in: [
            IngredientProposalStatus.DRAFT,
            IngredientProposalStatus.REJECTED,
          ],
        },
      },
      data: {
        status: IngredientProposalStatus.PENDING_REVIEW,
        submittedBy: actor.userId,
        submittedAt: new Date(),
      },
    });
    if (updated.count === 0) {
      throw new ConflictException('提案状态已变更，无法提交审核');
    }
    return this.prisma.ingredientProposal.findUnique({ where: { id } });
  }

  private async assertSubmittable(input: {
    id?: string;
    action: IngredientProposalAction;
    ingredientType: IngredientType;
    targetIngredientId?: string | null;
    payload: IngredientProposalPayload;
    baseSnapshot?: IngredientBaseSnapshot | null;
  }) {
    const preview = await this.previewService.evaluate({
      ...input,
      // 审批阶段由人工勾选确认的项（confirmForce / forcePriceChange）允许提交审核；
      // 其余数据缺失或违规类硬阻断必须在草稿阶段修完，禁止直接推进待审核队列
      options: {
        confirmForce: true,
        forcePriceChange: true,
      },
    });
    const blockingItems = (preview.blockers ?? []).filter(
      (b) =>
        b.code !== 'CONFIRM_FORCE_REQUIRED' &&
        b.code !== 'PRICE_JUMP_TOO_LARGE',
    );
    if (blockingItems.length > 0) {
      throw new BadRequestException({
        code: 'PROPOSAL_SUBMIT_BLOCKED',
        message: `提案存在 ${blockingItems.length} 项硬阻断，请先修复后再提交审核：${blockingItems.map((b) => b.message).join('；')}`,
        blockers: blockingItems,
      });
    }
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

    if (options.requireSafeForBatchApprove && !preview.safeForBatchApprove) {
      const reasons: string[] = [];
      if (preview.warnings.length > 0) {
        reasons.push(`${preview.warnings.length} 项提醒`);
      }
      if (preview.impacts.length > 0) {
        reasons.push(`${preview.impacts.length} 项下游影响`);
      }
      if (preview.recipeImpactCount > 0) {
        reasons.push(`影响 ${preview.recipeImpactCount} 条食谱`);
      }
      if (preview.hasConcurrencyConflict) {
        reasons.push('存在并发冲突');
      }
      throw new ConflictException(
        `不符合安全批量通过条件：${reasons.join('、') || '状态变化'}`,
      );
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

      // 1.5 UPDATE 事务级原料锁 + 二次并发冲突检查（消除 TOCTOU）
      let existing: any = null;
      if (proposal.action === 'UPDATE' && proposal.targetIngredientId) {
        if (typeof tx.$executeRaw === 'function') {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ingredient:${proposal.targetIngredientId}`}))`;
        }
        existing = await tx.ingredient.findUnique({
          where: { id: proposal.targetIngredientId },
          include: {
            tags: { select: { tagId: true } },
            allergenTags: { select: { allergenTagId: true } },
            nutritionFoodMappings: {
              select: {
                id: true,
                nutritionFoodId: true,
                isPrimary: true,
                nutritionFood: { select: { updatedAt: true } },
              },
            },
            procurementSkus: {
              select: {
                id: true,
                updatedAt: true,
                currentPurchasePrice: true,
                isActive: true,
                isDefault: true,
              },
            },
            recommendedProducts: {
              select: { id: true, updatedAt: true, isActive: true },
            },
          },
        });
        if (!existing) {
          throw new NotFoundException(
            `目标原料不存在: ${proposal.targetIngredientId}`,
          );
        }
        if (existing.type !== proposal.ingredientType) {
          throw new BadRequestException(
            `目标原料类型（${existing.type}）与提案类型（${proposal.ingredientType}）不一致`,
          );
        }

        if (!options.overrideConflict && baseSnapshot) {
          const liveConflicts = detectTouchedFieldConflicts({
            payload,
            baseSnapshot,
            liveIngredient: {
              ...existing,
              currentPricePerPurchaseUnit: Number(
                existing.currentPricePerPurchaseUnit ?? 0,
              ),
            },
            liveTagIds: (existing.tags ?? []).map((t: any) => t.tagId),
            liveAllergenTagIds: (existing.allergenTags ?? []).map(
              (t: any) => t.allergenTagId,
            ),
            liveNutritionMappings: (existing.nutritionFoodMappings ?? []).map(
              (m: any) => ({
                id: m.id,
                nutritionFoodId: m.nutritionFoodId,
                isPrimary: Boolean(m.isPrimary),
                updatedAt: m.nutritionFood?.updatedAt?.toISOString?.() ?? '',
              }),
            ),
            liveSkus: (existing.procurementSkus ?? []).map((s: any) => ({
              id: s.id,
              updatedAt: s.updatedAt?.toISOString?.() ?? '',
              currentPurchasePrice: Number(s.currentPurchasePrice ?? 0),
              isActive: Boolean(s.isActive),
              isDefault: Boolean(s.isDefault),
            })),
            liveRecommendedProducts: (existing.recommendedProducts ?? []).map(
              (r: any) => ({
                id: r.id,
                updatedAt: r.updatedAt?.toISOString?.() ?? '',
                isActive: Boolean(r.isActive),
              }),
            ),
          });
          if (liveConflicts.length > 0) {
            throw new ConflictException({
              code: 'CONFLICT_OR_CONFIRM_REQUIRED',
              message: `事务提交前检测到并发修改冲突：${liveConflicts.join('、')}，请刷新核对`,
              conflictFields: liveConflicts,
            });
          }
        }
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
      let computedFoodInitPrice = 0;
      let initSkuRatio = 1;
      let chosenDefaultSkuIndex = -1;
      if (
        proposal.action === 'CREATE' &&
        proposal.ingredientType === 'FOOD' &&
        skuUpserts.length > 0
      ) {
        chosenDefaultSkuIndex = skuUpserts.findIndex((s) => s.isDefault);
        if (chosenDefaultSkuIndex < 0) chosenDefaultSkuIndex = 0;
        const defaultSku = skuUpserts[chosenDefaultSkuIndex];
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

      // 5. 采购 SKU 增量 Ops（严格校验归属，防止跨原料篡改；切默认自动清旧默认）
      let defaultSkuId: string | null = null;
      if (payload.procurementSkuOps) {
        const deactivateIds = payload.procurementSkuOps.deactivateIds ?? [];
        if (deactivateIds.length > 0) {
          await tx.procurementSku.updateMany({
            where: { id: { in: deactivateIds }, ingredientId: targetId },
            data: { isActive: false },
          });
        }
        const hasNewDefault = skuUpserts.some((s) => s.isDefault === true);
        if (
          hasNewDefault &&
          typeof tx.procurementSku?.updateMany === 'function'
        ) {
          await tx.procurementSku.updateMany({
            where: { ingredientId: targetId, isDefault: true },
            data: { isDefault: false },
          });
        }
        for (let i = 0; i < skuUpserts.length; i += 1) {
          const sku = skuUpserts[i];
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
                    select: {
                      id: true,
                      ingredientId: true,
                      currentPurchasePrice: true,
                    },
                  })
                : null;
            if (!existingSku || existingSku.ingredientId !== targetId) {
              throw new BadRequestException(
                `采购 SKU ${sku.id} 不存在或不属于目标原料`,
              );
            }
            await tx.procurementSku.update({
              where: { id: sku.id },
              data: skuData,
            });
            const oldSkuPrice =
              existingSku.currentPurchasePrice !== null &&
              existingSku.currentPurchasePrice !== undefined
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
            if (i === chosenDefaultSkuIndex) defaultSkuId = sku.id;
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
            if (i === chosenDefaultSkuIndex) defaultSkuId = createdSku.id;
          }
        }
      }

      if (
        proposal.action === 'CREATE' &&
        proposal.ingredientType === 'FOOD' &&
        computedFoodInitPrice > 0 &&
        defaultSkuId
      ) {
        await this.costHistory.record({
          tx,
          ingredientId: targetId,
          oldCost: null,
          newCost: computedFoodInitPrice,
          source: 'INIT_FROM_SKU',
          procurementSkuId: defaultSkuId,
          operatorId: adminActor.userId,
          note: `提案建档初始化（${proposal.id}）`,
        });
      }

      // 6. DIY 推荐商品增量 Ops（严格校验归属，防止跨原料篡改）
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
            const existingProd =
              typeof tx.recommendedProduct?.findUnique === 'function'
                ? await tx.recommendedProduct.findUnique({
                    where: { id: prod.id },
                    select: { id: true, ingredientId: true },
                  })
                : null;
            if (!existingProd || existingProd.ingredientId !== targetId) {
              throw new BadRequestException(
                `DIY 推荐商品 ${prod.id} 不存在或不属于目标原料`,
              );
            }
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
          isCreate: proposal.action === 'CREATE',
          previousIngredientProfile: existing?.nutritionProfile ?? null,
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

      // 9. 补剂等价组归组 / 移出 / 优先级调整 / 营养变动退回或重审
      if (
        proposal.ingredientType === 'SUPPLEMENT' &&
        this.supplementEquivalenceService
      ) {
        const nextGroupIdRaw = payload.equivalenceGroupId;
        if (nextGroupIdRaw === null || nextGroupIdRaw === '') {
          const unassigned =
            await this.supplementEquivalenceService.unassignInTransaction(
              tx,
              targetId,
              { id: adminActor.userId },
              `提案审核移出等价组（${proposal.id}）`,
            );
          equivalenceAction = unassigned.unassigned
            ? unassigned.demoted
              ? 'UNASSIGNED_AND_DEMOTED'
              : 'UNASSIGNED'
            : 'NONE';
        } else if (
          nextGroupIdRaw !== undefined &&
          nextGroupIdRaw !== existing?.equivalenceGroupId
        ) {
          // 事务内再校验生产池上限
          if (nextProcurementEnabled) {
            const otherCount = await tx.ingredient.count({
              where: {
                equivalenceGroupId: nextGroupIdRaw,
                procurementEnabled: true,
                id: { not: targetId },
              },
            });
            if (otherCount >= 4) {
              throw new BadRequestException(
                '同一等价组最多允许 4 个补剂同时启用生产/采购',
              );
            }
          }
          await this.supplementEquivalenceService.assignInTransaction(
            tx,
            [targetId],
            nextGroupIdRaw,
            { id: adminActor.userId },
            {
              reapprove: options.reapproveGroup === true,
              priority: payload.equivalencePriority ?? null,
            },
          );
          equivalenceAction = options.reapproveGroup
            ? 'ASSIGNED_AND_REAPPROVED'
            : 'ASSIGNED';
        } else {
          // 留在当前分组（或未传 equivalenceGroupId）
          const effectiveGroupId =
            nextGroupIdRaw ?? existing?.equivalenceGroupId ?? null;
          if (
            effectiveGroupId &&
            payload.equivalencePriority !== undefined &&
            payload.equivalencePriority !== null
          ) {
            await this.supplementEquivalenceService.updateMemberPriorityInTransaction(
              tx,
              targetId,
              effectiveGroupId,
              payload.equivalencePriority,
              { id: adminActor.userId },
            );
            equivalenceAction = 'PRIORITY_UPDATED';
          }
          if (nutritionChanged && effectiveGroupId) {
            if (options.reapproveGroup === true) {
              const reapproved =
                await this.supplementEquivalenceService.reapproveAfterMemberNutritionChangeInTx(
                  tx,
                  targetId,
                  { id: adminActor.userId },
                  `提案审核营养变更后重审（${proposal.id}）`,
                );
              if (reapproved.action === 'REAPPROVED') {
                equivalenceAction = 'REAPPROVED';
              }
            } else {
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
      const doseNum = Number(evidence?.servingUnitsPerDose);
      if (
        proposal.ingredientType === 'SUPPLEMENT' &&
        evidence &&
        Number.isFinite(doseNum) &&
        doseNum > 0 &&
        typeof tx.supplementLabelEvidence?.create === 'function'
      ) {
        let evidenceNutritionFoodId = primaryNutritionFoodId;
        if (
          !evidenceNutritionFoodId &&
          typeof tx.nutritionFoodMapping?.findFirst === 'function'
        ) {
          const primaryMap = await tx.nutritionFoodMapping.findFirst({
            where: { ingredientId: targetId, isPrimary: true },
            select: { nutritionFoodId: true },
          });
          evidenceNutritionFoodId = primaryMap?.nutritionFoodId ?? null;
        }
        await tx.supplementLabelEvidence.create({
          data: {
            ingredientId: targetId,
            nutritionFoodId: evidenceNutritionFoodId,
            productUrl: evidence.productUrl ?? null,
            productName: (evidence.productName ?? nextName).slice(0, 200),
            servingUnitsPerDose: doseNum,
            labelImageUrl: evidence.labelImageUrl ?? null,
            frontImageUrl: evidence.frontImageUrl ?? null,
            labelText: evidence.labelText ?? null,
            selectionSnapshot: (evidence.selectionSnapshot ??
              null) as Prisma.InputJsonValue,
            conversionSnapshot: {
              servingUnitsPerDose: doseNum,
              unitDisplayLabel: ingredientRecord.unitDisplayLabel ?? null,
              source: 'INGREDIENT_PROPOSAL',
              proposalId: proposal.id,
            } as Prisma.InputJsonValue,
            createdBy: adminActor.userId,
          },
        });
      }

      // 12. 事务内持久化 resultIngredientId（避免提交后更新失败产生无法回查的孤立记录）
      const savedProposal = await tx.ingredientProposal.update({
        where: { id: proposal.id },
        data: { resultIngredientId: targetId },
      });

      return { targetId, savedProposal };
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

    let updatedProposal = committed.savedProposal;
    try {
      updatedProposal = await this.prisma.ingredientProposal.update({
        where: { id: proposal.id },
        data: {
          resultSummary: resultSummary as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      this.logger.warn(
        `提案 ${proposal.id} 已落库（原料 ${committed.targetId}），但回查摘要回写失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }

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
        const res = await this.approve(
          id,
          { requireSafeForBatchApprove: true },
          adminActor,
        );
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

    const updated = await this.prisma.ingredientProposal.updateMany({
      where: { id, status: IngredientProposalStatus.PENDING_REVIEW },
      data: {
        status: IngredientProposalStatus.REJECTED,
        reviewNote: note,
        reviewedBy: adminActor.userId,
        reviewedAt: new Date(),
      },
    });
    if (updated.count === 0) {
      throw new ConflictException('提案状态已变更，无法退回');
    }
    return this.prisma.ingredientProposal.findUnique({ where: { id } });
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

    const updated = await this.prisma.ingredientProposal.updateMany({
      where: {
        id,
        status: {
          in: [
            IngredientProposalStatus.DRAFT,
            IngredientProposalStatus.PENDING_REVIEW,
            IngredientProposalStatus.REJECTED,
          ],
        },
      },
      data: {
        status: IngredientProposalStatus.DISCARDED,
        reviewedBy: actor.userId,
        reviewedAt: new Date(),
      },
    });
    if (updated.count === 0) {
      throw new ConflictException('提案状态已变更，无法作废');
    }
    return this.prisma.ingredientProposal.findUnique({ where: { id } });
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
        procurementSkus: {
          select: {
            id: true,
            updatedAt: true,
            currentPurchasePrice: true,
            isActive: true,
            isDefault: true,
          },
        },
        recommendedProducts: {
          select: { id: true, updatedAt: true, isActive: true },
        },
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
      procurementSkus: ing.procurementSkus.map((s) => ({
        id: s.id,
        updatedAt: s.updatedAt?.toISOString?.() ?? '',
        currentPurchasePrice: Number(s.currentPurchasePrice ?? 0),
        isActive: Boolean(s.isActive),
        isDefault: Boolean(s.isDefault),
      })),
      recommendedProducts: ing.recommendedProducts.map((r) => ({
        id: r.id,
        updatedAt: r.updatedAt?.toISOString?.() ?? '',
        isActive: Boolean(r.isActive),
      })),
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

  private async cowForkNutritionFoodInTx(
    tx: Prisma.TransactionClient,
    params: {
      sourceFood: any;
      mapping: any;
      ingredientId: string;
      ingredientName: string;
      persistedProfile: any;
      actorId: string;
      isPrimaryTarget: boolean;
      yieldRate?: number;
      notes?: string | null;
      preparationState?: string | null;
    },
  ): Promise<string> {
    const { sourceFood, mapping } = params;
    const forkName = (sourceFood.name || params.ingredientName)
      .trim()
      .slice(0, 200);
    const dataSource = sourceFood.dataSource || 'MANUAL';
    await acquireIngredientNameLock(tx, `nf:${forkName}:${dataSource}`);
    const maxAgg = await tx.nutritionFood.aggregate({
      where: { name: forkName, dataSource },
      _max: { version: true },
    });
    const nextVersion = (maxAgg._max?.version ?? 0) + 1;

    const forked = await tx.nutritionFood.create({
      data: {
        name: forkName,
        nameEn: sourceFood.nameEn ?? null,
        displayNameZh: sourceFood.displayNameZh ?? null,
        category: sourceFood.category,
        dataSource,
        externalId: sourceFood.externalId ?? null,
        version: nextVersion,
        status: NutritionFoodStatus.VERIFIED,
        verifiedBy: params.actorId,
        verifiedAt: new Date(),
        createdBy: params.actorId,
        preparationState:
          params.preparationState !== undefined
            ? params.preparationState
            : (sourceFood.preparationState ?? null),
        preparationStateLabel: sourceFood.preparationStateLabel ?? null,
        ediblePortionLabel: sourceFood.ediblePortionLabel ?? null,
        processingLabel: sourceFood.processingLabel ?? null,
        defaultSupplementTargets:
          sourceFood.defaultSupplementTargets == null
            ? Prisma.DbNull
            : (sourceFood.defaultSupplementTargets as Prisma.InputJsonValue),
        notes: params.notes ?? sourceFood.notes ?? null,
        nutritionData: params.persistedProfile as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    if (mapping) {
      await tx.nutritionFoodMapping.update({
        where: { id: mapping.id },
        data: { isPrimary: false },
      });
    }
    if (params.isPrimaryTarget) {
      await tx.nutritionFoodMapping.updateMany({
        where: { ingredientId: params.ingredientId, isPrimary: true },
        data: { isPrimary: false },
      });
    }
    await tx.nutritionFoodMapping.create({
      data: {
        nutritionFoodId: forked.id,
        ingredientId: params.ingredientId,
        yieldRate: params.yieldRate ?? mapping?.yieldRate ?? 1.0,
        isPrimary: params.isPrimaryTarget,
        notes: params.notes ?? mapping?.notes ?? null,
      },
    });

    if (params.isPrimaryTarget && mapping) {
      if (typeof tx.designRecipeItem?.updateMany === 'function') {
        await tx.designRecipeItem.updateMany({
          where: {
            ingredientId: params.ingredientId,
            nutritionFoodId: sourceFood.id,
            designRecipe: { status: 'DRAFT' },
          },
          data: { nutritionFoodId: forked.id },
        });
      }
      if (typeof tx.ingredientNutritionProfileHistory?.updateMany === 'function') {
        await tx.ingredientNutritionProfileHistory.updateMany({
          where: {
            ingredientId: params.ingredientId,
            nutritionFoodId: sourceFood.id,
          },
          data: { nutritionFoodId: forked.id },
        });
      }
      if (
        typeof tx.ingredientNutritionPreparationHistory?.findUnique ===
          'function' &&
        typeof tx.ingredientNutritionPreparationHistory?.update === 'function'
      ) {
        const oldPrep = await tx.ingredientNutritionPreparationHistory.findUnique({
          where: {
            ingredientId_nutritionFoodId: {
              ingredientId: params.ingredientId,
              nutritionFoodId: sourceFood.id,
            },
          },
        });
        if (oldPrep) {
          const dupPrep =
            await tx.ingredientNutritionPreparationHistory.findUnique({
              where: {
                ingredientId_nutritionFoodId: {
                  ingredientId: params.ingredientId,
                  nutritionFoodId: forked.id,
                },
              },
            });
          if (!dupPrep) {
            await tx.ingredientNutritionPreparationHistory.update({
              where: { id: oldPrep.id },
              data: { nutritionFoodId: forked.id },
            });
          } else {
            await tx.ingredientNutritionPreparationHistory.delete({
              where: { id: oldPrep.id },
            });
          }
        }
      }
    }

    return forked.id;
  }

  private async ensureMappingInTx(
    tx: Prisma.TransactionClient,
    params: {
      ingredientId: string;
      nutritionFoodId: string;
      isPrimary: boolean;
      yieldRate?: number;
      notes?: string | null;
    },
  ) {
    const existingMap = await tx.nutritionFoodMapping.findFirst({
      where: {
        ingredientId: params.ingredientId,
        nutritionFoodId: params.nutritionFoodId,
      },
    });
    if (params.isPrimary) {
      await tx.nutritionFoodMapping.updateMany({
        where: {
          ingredientId: params.ingredientId,
          isPrimary: true,
          NOT: { nutritionFoodId: params.nutritionFoodId },
        },
        data: { isPrimary: false },
      });
    }
    if (existingMap) {
      return tx.nutritionFoodMapping.update({
        where: { id: existingMap.id },
        data: {
          ...(params.isPrimary ? { isPrimary: true } : {}),
          ...(params.yieldRate !== undefined
            ? { yieldRate: params.yieldRate }
            : {}),
          ...(params.notes !== undefined ? { notes: params.notes } : {}),
        },
      });
    }
    return tx.nutritionFoodMapping.create({
      data: {
        nutritionFoodId: params.nutritionFoodId,
        ingredientId: params.ingredientId,
        yieldRate: params.yieldRate ?? 1.0,
        isPrimary: params.isPrimary,
        notes: params.notes ?? null,
      },
    });
  }

  private async applyNutritionProfileOpsInTx(params: {
    tx: Prisma.TransactionClient;
    ingredientId: string;
    ingredientName: string;
    ingredientType: string;
    isCreate: boolean;
    previousIngredientProfile: any;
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
    let latestPrimaryProfile: any = params.previousIngredientProfile;

    const currentMappings =
      typeof tx.nutritionFoodMapping?.findMany === 'function'
        ? await tx.nutritionFoodMapping.findMany({
            where: { ingredientId },
            include: { nutritionFood: true },
          })
        : [];
    const upsertItems = ops.upsert ?? [];

    for (const item of upsertItems) {
      // 1. 解析目标已有档案：nutritionFoodId → preparationState → 主档案
      let targetFood: any = null;
      let targetMapping: any = null;

      if (item.nutritionFoodId) {
        targetFood = await tx.nutritionFood.findUnique({
          where: { id: item.nutritionFoodId },
        });
        if (!targetFood) {
          throw new BadRequestException(
            `引用的营养档案不存在：${item.nutritionFoodId}`,
          );
        }
        targetMapping =
          currentMappings.find(
            (m: any) => m.nutritionFoodId === item.nutritionFoodId,
          ) ?? null;
      } else if (!params.isCreate) {
        if (item.preparationState) {
          targetMapping =
            currentMappings.find(
              (m: any) =>
                m.nutritionFood?.preparationState === item.preparationState,
            ) ?? null;
        }
        if (
          !targetMapping &&
          (item.isPrimary === true || upsertItems.length === 1)
        ) {
          targetMapping =
            currentMappings.find((m: any) => m.isPrimary) ?? null;
        }
        targetFood = targetMapping?.nutritionFood ?? null;
      }

      const wantPrimary =
        item.isPrimary === true ||
        Boolean(targetMapping?.isPrimary) ||
        (params.isCreate &&
          item.isPrimary !== false &&
          upsertItems.length === 1 &&
          !primaryNutritionFoodId);

      // 2. 仅绑定已有 NutritionFood（不改营养数据）
      if (targetFood && !item.nutritionData && !item.nutrientPatch) {
        if (item.nutritionFoodId) {
          await this.ensureMappingInTx(tx, {
            ingredientId,
            nutritionFoodId: targetFood.id,
            isPrimary: wantPrimary,
            yieldRate: item.yieldRate,
            notes: item.notes,
          });
          if (wantPrimary) {
            await tx.ingredient.update({
              where: { id: ingredientId },
              data: {
                nutritionProfile: targetFood.nutritionData as Prisma.InputJsonValue,
              },
            });
            primaryNutritionFoodId = targetFood.id;
            if (
              !areNutritionProfilesSemanticallyEqual(
                latestPrimaryProfile,
                targetFood.nutritionData,
              )
            ) {
              changed = true;
            }
            latestPrimaryProfile = targetFood.nutritionData;
          }
          action = 'LINKED';
        }
        nutritionFoodIds.push(targetFood.id);
        continue;
      }

      // 3. 计算写入营养数据：nutrientPatch 必须基于已有档案合并，禁止清空未提及营养素
      let rawProfile: Record<string, any> | null = null;
      if (item.nutritionData) {
        rawProfile = item.nutritionData;
      } else if (item.nutrientPatch) {
        if (targetFood?.nutritionData) {
          rawProfile = mergeNutritionDataPatch(
            targetFood.nutritionData as Record<string, any>,
            item.nutrientPatch,
          );
        } else if (!params.isCreate) {
          throw new BadRequestException(
            '使用 nutrientPatch 局部更新时必须匹配已有营养档案',
          );
        } else {
          rawProfile = item.nutrientPatch;
        }
      }
      if (!rawProfile) {
        continue;
      }

      const normalized = normalizeNutritionProfileForWrite(rawProfile as any);
      const persisted = denormalizeNutritionProfileForPersistence(
        normalized as any,
      );

      // 4. 已有档案 → 检查共享映射数，>1 必须 COW 拆分（无论主/副档案！）
      if (targetFood) {
        const mappingCount =
          typeof tx.nutritionFoodMapping?.count === 'function'
            ? await tx.nutritionFoodMapping.count({
                where: { nutritionFoodId: targetFood.id },
              })
            : 1;
        const dataChanged = !areNutritionProfilesSemanticallyEqual(
          targetFood.nutritionData,
          persisted,
        );

        let finalFoodId = targetFood.id;
        if (mappingCount > 1 && dataChanged) {
          finalFoodId = await this.cowForkNutritionFoodInTx(tx, {
            sourceFood: targetFood,
            mapping: targetMapping,
            ingredientId,
            ingredientName,
            persistedProfile: persisted,
            actorId,
            isPrimaryTarget: wantPrimary,
            yieldRate: item.yieldRate,
            notes: item.notes,
            preparationState: item.preparationState,
          });
          action = 'FORKED';
        } else {
          if (dataChanged) {
            await tx.nutritionFood.update({
              where: { id: targetFood.id },
              data: {
                nutritionData: persisted as unknown as Prisma.InputJsonValue,
              },
            });
          }
          await this.ensureMappingInTx(tx, {
            ingredientId,
            nutritionFoodId: targetFood.id,
            isPrimary: wantPrimary,
            yieldRate: item.yieldRate,
            notes: item.notes,
          });
          action = 'UPDATED';
        }

        nutritionFoodIds.push(finalFoodId);
        if (wantPrimary) {
          await tx.ingredient.update({
            where: { id: ingredientId },
            data: {
              nutritionProfile: persisted as unknown as Prisma.InputJsonValue,
            },
          });
          primaryNutritionFoodId = finalFoodId;
          if (
            !areNutritionProfilesSemanticallyEqual(
              latestPrimaryProfile,
              persisted,
            )
          ) {
            changed = true;
          }
          latestPrimaryProfile = persisted;
        }
        continue;
      }

      // 5. 创建全新 NutritionFood（保留全部元数据，null Json? 传 Prisma.DbNull）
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
          defaultSupplementTargets:
            item.defaultSupplementTargets == null
              ? Prisma.DbNull
              : (item.defaultSupplementTargets as Prisma.InputJsonValue),
          notes: item.notes ?? null,
          nutritionData: persisted as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      if (wantPrimary) {
        await tx.nutritionFoodMapping.updateMany({
          where: { ingredientId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      await tx.nutritionFoodMapping.create({
        data: {
          nutritionFoodId: created.id,
          ingredientId,
          yieldRate: item.yieldRate ?? 1.0,
          isPrimary: wantPrimary,
          notes: item.notes ?? null,
        },
      });
      if (wantPrimary) {
        await tx.ingredient.update({
          where: { id: ingredientId },
          data: {
            nutritionProfile: persisted as unknown as Prisma.InputJsonValue,
          },
        });
        primaryNutritionFoodId = created.id;
        if (
          !areNutritionProfilesSemanticallyEqual(
            latestPrimaryProfile,
            persisted,
          )
        ) {
          changed = true;
        }
        latestPrimaryProfile = persisted;
      }
      nutritionFoodIds.push(created.id);
      action = 'CREATED';
    }

    if (ops.setPrimaryProfileId) {
      const targetMap = await tx.nutritionFoodMapping.findFirst({
        where: {
          ingredientId,
          nutritionFoodId: ops.setPrimaryProfileId,
        },
        include: { nutritionFood: { select: { nutritionData: true } } },
      });
      if (!targetMap) {
        throw new BadRequestException(
          `营养档案 ${ops.setPrimaryProfileId} 尚未映射到当前原料，无法设为主档`,
        );
      }
      await tx.nutritionFoodMapping.updateMany({
        where: { ingredientId, isPrimary: true },
        data: { isPrimary: false },
      });
      await tx.nutritionFoodMapping.update({
        where: { id: targetMap.id },
        data: { isPrimary: true },
      });
      const nextData = targetMap.nutritionFood?.nutritionData ?? null;
      await tx.ingredient.update({
        where: { id: ingredientId },
        data: { nutritionProfile: nextData as Prisma.InputJsonValue },
      });
      primaryNutritionFoodId = ops.setPrimaryProfileId;
      if (!areNutritionProfilesSemanticallyEqual(latestPrimaryProfile, nextData as any)) {
        changed = true;
      }
      action = 'SET_PRIMARY';
    }

    if (ops.removeMappingIds && ops.removeMappingIds.length > 0) {
      for (const mappingId of ops.removeMappingIds) {
        const m = await tx.nutritionFoodMapping.findFirst({
          where: { id: mappingId, ingredientId },
          select: { id: true, isPrimary: true, nutritionFoodId: true },
        });
        if (!m) continue;
        if (m.isPrimary) {
          throw new BadRequestException(`不能直接移除主营养档案映射（${mappingId}）`);
        }
        if (typeof tx.recipeItem?.count === 'function') {
          const refCnt = await tx.recipeItem.count({
            where: { ingredientId, nutritionFoodId: m.nutritionFoodId },
          });
          if (refCnt > 0) {
            throw new BadRequestException(
              `营养档案映射（${mappingId}）已被 ${refCnt} 条正式食谱引用，禁止移除`,
            );
          }
        }
        await tx.nutritionFoodMapping.delete({ where: { id: m.id } });
      }
    }

    return { action, nutritionFoodIds, primaryNutritionFoodId, changed };
  }
}
