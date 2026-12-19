import { BadRequestException, Injectable } from '@nestjs/common';
import { hashDraftPayload } from '../../domain/ingredient-creation/draft-payload-hash';
import { PrismaService } from '../../infrastructure/prisma.service';
import type { CommitProcurementSkuInput } from './commit-procurement-sku';
import {
  CHECK_RULES_VERSION,
  IngredientCheckRunService,
} from './ingredient-check-run.service';
import {
  IngredientCreationCommitService,
  type CommitDirectFoodResult,
} from './ingredient-creation-commit.service';
import type {
  ExceptionRecord,
  FinalCheckResult,
  IngredientCreationDraft,
  IngredientDraft,
  ProfileDraft,
} from './ingredient-creation.types';

export interface ValidateDirectFoodInput {
  ingredient: IngredientDraft;
  profiles: ProfileDraft[];
  primaryProfileIndex: number;
  procurementSku: CommitProcurementSkuInput;
  coverageCategory?: 'MEAT_ORGAN' | 'STARCHY_VEGETABLE' | 'OTHER';
  exceptions?: Array<{
    code: string;
    reason: string;
    approvedBy?: string;
    approvedAt?: string;
  }>;
}

export interface CommitDirectFoodRequest extends ValidateDirectFoodInput {
  reportAcknowledged: boolean;
  source?: 'EXTERNAL_AGENT' | 'MANUAL_FORM';
}

export interface ValidateDirectFoodResult {
  pass: boolean;
  ingredientCheck: FinalCheckResult;
  nutritionCheck: FinalCheckResult;
  procurementSkuErrors: string[];
  sourceRecordErrors: string[];
  primaryProfileErrors: string[];
  blockingCount: number;
  uncoveredExceptionCodes: string[];
}

function normalizeExceptions(
  raw: ValidateDirectFoodInput['exceptions'],
  userId: string,
  nowIso: string,
): ExceptionRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter(
      (item) =>
        item &&
        typeof item.code === 'string' &&
        item.code.trim().length > 0 &&
        typeof item.reason === 'string' &&
        item.reason.trim().length > 0,
    )
    .map((item) => ({
      code: item.code.trim(),
      reason: item.reason.trim(),
      approvedBy: item.approvedBy?.trim() || userId,
      approvedAt: item.approvedAt?.trim() || nowIso,
    }));
}

/**
 * 食材线直通官方 API 服务（Step 2B，不依赖内部 AI 对话与预建草稿）：
 * - `validateDirectFood`：100% 复用 `IngredientCheckRunService`、采购单位字典校验、
 *   营养来源记录存在性校验与 `primaryProfileIndex` 校验，确保预检与入库口径零偏差；
 * - `commitDirectFood`：先跑同一套预检闸门，0 阻断且例外项均附理由后，在单一事务中原子落库。
 */
@Injectable()
export class FoodDirectCreationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checkRunService: IngredientCheckRunService,
    private readonly commitService: IngredientCreationCommitService,
  ) {}

  private buildSyntheticDraft(
    input: ValidateDirectFoodInput,
    exceptions: ExceptionRecord[],
    userId: string,
    now: Date,
  ): IngredientCreationDraft {
    const ingredientName = String(input.ingredient?.name ?? '').trim();
    return {
      id: 'direct-preview',
      name: ingredientName,
      type: 'FOOD',
      step: 'CHECK',
      createdBy: userId,
      payload: {
        ...(input.coverageCategory
          ? {
              intake: {
                name: ingredientName,
                nameEn: null,
                aliases: [],
                confusables: [],
                category: input.coverageCategory,
                requiredStates: [],
                suggestedStates: [],
                notes: null,
              },
            }
          : {}),
        ingredient: input.ingredient,
        profiles: Array.isArray(input.profiles) ? input.profiles : [],
        verify: { exceptions },
      },
      createdAt: now,
      updatedAt: now,
    };
  }

  async validateDirectFood(
    input: ValidateDirectFoodInput,
    userId: string = 'system',
  ): Promise<ValidateDirectFoodResult> {
    const now = new Date();
    const exceptions = normalizeExceptions(
      input.exceptions,
      userId,
      now.toISOString(),
    );
    const syntheticDraft = this.buildSyntheticDraft(
      input,
      exceptions,
      userId,
      now,
    );

    // 1. 两域核验（12 项食材卡规则 + 重名 + 营养档案完整/一致性/宏量/热量/生熟覆盖）
    const domainChecks =
      await this.checkRunService.previewDraftObject(syntheticDraft);
    const ingredientCheck = domainChecks.INGREDIENT;
    const nutritionCheck = domainChecks.NUTRITION;

    // 2. 采购商品硬门禁 + 数据库采购单位字典校验
    const procurementSkuErrors: string[] = [];
    try {
      await this.commitService.resolveValidatedProcurementSku(
        input.procurementSku,
        input.ingredient?.baseUnit,
      );
    } catch (error) {
      procurementSkuErrors.push(
        error instanceof Error ? error.message : '采购商品信息不完整或无效',
      );
    }

    // 3. 营养来源记录存在性与 ACTIVE 状态校验
    const sourceRecordErrors: string[] = [];
    const profiles = Array.isArray(input.profiles) ? input.profiles : [];
    const sourceIds = Array.from(
      new Set(
        profiles
          .map((p) => (typeof p?.sourceRecordId === 'string' ? p.sourceRecordId.trim() : ''))
          .filter(Boolean),
      ),
    );
    if (sourceIds.length > 0 && typeof this.prisma.nutritionSourceRecord?.findMany === 'function') {
      const rows = await this.prisma.nutritionSourceRecord.findMany({
        where: { id: { in: sourceIds } },
        select: { id: true, status: true },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const sid of sourceIds) {
        const rec = byId.get(sid);
        if (!rec) {
          sourceRecordErrors.push(`营养来源记录 ${sid} 不存在，不能提交`);
        } else if (rec.status !== 'ACTIVE') {
          sourceRecordErrors.push(
            `营养来源记录 ${sid} 已停用（${rec.status}），不能提交`,
          );
        }
      }
    }

    // 4. primaryProfileIndex 边界与 isPrimary 标记一致性校验
    const primaryProfileErrors: string[] = [];
    const idx = input.primaryProfileIndex;
    if (
      profiles.length > 0 &&
      (!Number.isInteger(idx) || idx < 0 || idx >= profiles.length)
    ) {
      primaryProfileErrors.push(
        `主档案下标 primaryProfileIndex（${String(idx)}）超出 profiles 长度范围（0..${profiles.length - 1}）`,
      );
    } else if (profiles.length > 0) {
      const markedPrimary = profiles
        .map((p, i) => ((p as any)?.isPrimary === true ? i : -1))
        .filter((i) => i >= 0);
      if (markedPrimary.length > 1) {
        primaryProfileErrors.push('只能指定一份主营养档案（isPrimary）');
      } else if (markedPrimary.length === 1 && markedPrimary[0] !== idx) {
        primaryProfileErrors.push(
          '档案上标记的主档案与 primaryProfileIndex 不一致',
        );
      }
    }

    // 5. 例外项覆盖校验（每个 exceptionable.code 都必须有非空 reason）
    const coveredCodes = new Set(exceptions.map((e) => e.code));
    const allExceptionable = [
      ...ingredientCheck.exceptionable,
      ...nutritionCheck.exceptionable,
    ];
    const uncoveredExceptionCodes = Array.from(
      new Set(
        allExceptionable
          .map((item) => item.code)
          .filter((code) => !coveredCodes.has(code)),
      ),
    );

    const blockingCount =
      ingredientCheck.blocking.length +
      nutritionCheck.blocking.length +
      procurementSkuErrors.length +
      sourceRecordErrors.length +
      primaryProfileErrors.length;

    const pass = blockingCount === 0 && uncoveredExceptionCodes.length === 0;

    return {
      pass,
      ingredientCheck,
      nutritionCheck,
      procurementSkuErrors,
      sourceRecordErrors,
      primaryProfileErrors,
      blockingCount,
      uncoveredExceptionCodes,
    };
  }

  async commitDirectFood(
    input: CommitDirectFoodRequest,
    userId: string,
  ): Promise<CommitDirectFoodResult & { validation: ValidateDirectFoodResult }> {
    if (input.reportAcknowledged !== true) {
      throw new BadRequestException(
        '提交建档前必须确认已核对校验结果（reportAcknowledged: true）',
      );
    }

    const validation = await this.validateDirectFood(input, userId);
    if (!validation.pass) {
      throw new BadRequestException({
        message: '食材建档预检未通过，已拦截写入',
        validation,
      });
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const exceptions = normalizeExceptions(input.exceptions, userId, nowIso);
    const payloadHash = hashDraftPayload({
      ...(input.coverageCategory
        ? { intake: { category: input.coverageCategory } }
        : {}),
      ingredient: input.ingredient,
      profiles: input.profiles,
      verify: { exceptions },
    });

    const committed = await this.commitService.commitDirect({
      userId,
      ingredient: input.ingredient,
      profiles: input.profiles,
      primaryProfileIndex: input.primaryProfileIndex,
      procurementSku: input.procurementSku,
      exceptions,
      coverageCategory: input.coverageCategory,
      source: input.source ?? 'EXTERNAL_AGENT',
      reportAcknowledgedAt: nowIso,
      authorizedAt: nowIso,
      checkRuns: [
        {
          domain: 'INGREDIENT',
          payloadHash,
          rulesVersion: CHECK_RULES_VERSION.INGREDIENT,
          blocking: validation.ingredientCheck.blocking,
          exceptionable: validation.ingredientCheck.exceptionable,
          warnings: validation.ingredientCheck.warnings,
        },
        {
          domain: 'NUTRITION',
          payloadHash,
          rulesVersion: CHECK_RULES_VERSION.NUTRITION,
          blocking: validation.nutritionCheck.blocking,
          exceptionable: validation.nutritionCheck.exceptionable,
          warnings: validation.nutritionCheck.warnings,
        },
      ],
    });

    return {
      ...committed,
      validation,
    };
  }
}
