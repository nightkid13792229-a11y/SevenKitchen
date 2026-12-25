import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { findAnyNutritionField } from '../../domain/ingredient/nutrition-field-catalog';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  SupplementDosageService,
  normalizeCustomNutrientName,
  type ConcentrationMismatchReason,
} from './supplement-dosage.service';

export type EquivalenceOperator = {
  id: string;
  name?: string | null;
};

export type EquivalenceGroupStatus =
  | 'DRAFT'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'DISABLED';

export interface UpsertEquivalenceGroupInput {
  code: string;
  name: string;
  nutrientKey: string;
  nutrientLabel: string;
  nutrientUnit: string;
  formCategory?: string | null;
  description?: string | null;
  rationale?: string | null;
  evidenceSummary?: string | null;
  evidenceUrls?: string[];
  sortOrder?: number;
}

export interface EquivalenceGroupListQuery {
  status?: string;
  nutrientKey?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

const GROUP_MEMBER_SELECT = {
  id: true,
  name: true,
  brand: true,
  productModel: true,
  type: true,
  physicalForm: true,
  baseUnit: true,
  unitDisplayLabel: true,
  purchaseUnit: true,
  purchaseToBaseRatio: true,
  currentPricePerPurchaseUnit: true,
  supplementRetailEnabled: true,
  diyEnabled: true,
  procurementEnabled: true,
  properties: true,
  nutritionProfile: true,
  equivalencePriority: true,
} satisfies Prisma.IngredientSelect;

export function isCustomEquivalenceKey(nutrientKey: string): boolean {
  return String(nutrientKey ?? '').startsWith('custom:');
}

export function canTransitionEquivalenceStatus(
  from: string,
  to: string,
): boolean {
  const allowed: Record<string, string[]> = {
    DRAFT: ['PENDING_REVIEW'],
    PENDING_REVIEW: ['APPROVED', 'DRAFT'],
    APPROVED: ['DISABLED'],
    DISABLED: ['DRAFT'],
  };
  return (allowed[from] ?? []).includes(to);
}

export function buildApprovalErrors(input: {
  group: {
    nutrientKey: string;
    nutrientLabel: string;
    nutrientUnit: string;
    evidenceUrls: unknown;
  };
  members: Array<{ name: string }>;
  resolve: (member: any) =>
    | { status: 'OK' }
    | { status: 'MISSING' }
    | {
        status: 'UNIT_MISMATCH';
        actualUnit?: string;
        reason?: ConcentrationMismatchReason;
      };
}): string[] {
  const errors: string[] = [];

  if (input.members.length === 0) {
    errors.push('组内至少要有 1 个原料');
  }

  const evidence = Array.isArray(input.group.evidenceUrls)
    ? input.group.evidenceUrls.filter((item) => String(item ?? '').trim())
    : [];
  if (evidence.length === 0) {
    errors.push('请先填写至少 1 条分组依据（文献链接或条目）');
  }

  for (const member of input.members) {
    const resolved = input.resolve(member);
    if (resolved.status === 'UNIT_MISMATCH') {
      errors.push(
        describeUnitMismatch({
          memberName: member.name,
          nutrientLabel: input.group.nutrientLabel,
          groupUnit: input.group.nutrientUnit,
          actualUnit: resolved.actualUnit,
          reason: resolved.reason,
        }),
      );
    } else if (resolved.status !== 'OK') {
      errors.push(
        `${member.name} 缺少${input.group.nutrientLabel}浓度（${input.group.nutrientUnit}）`,
      );
    }
  }

  return errors;
}

/**
 * 把"单位对不上"翻成能照着动手的话（2026-11-14）。
 *
 * 只写一个括号里的单位时，人看到"单位与组不一致（g）"根本不知道是谁的 g、
 * 应该把哪边改成什么。三种原因分开说。
 */
function describeUnitMismatch(input: {
  memberName: string;
  nutrientLabel: string;
  groupUnit: string;
  actualUnit?: string;
  reason?: ConcentrationMismatchReason;
}): string {
  const actual = input.actualUnit || '未知单位';

  if (input.reason === 'MISSING_SERVING_WEIGHT') {
    return (
      `${input.memberName} 的${input.nutrientLabel}是按「每份」标注的，` +
      `但库存按克计，档案里没填每份克重，没法换算（需要补每份多少克）`
    );
  }

  if (input.reason === 'BASIS_BASE_MISMATCH') {
    return (
      `${input.memberName} 的${input.nutrientLabel}标注口径和库存计量单位对不上：` +
      `库存按「${actual}」计，营养档案不是按这个口径标的，没法换算`
    );
  }

  if (input.reason === 'UNIT_LABEL') {
    return (
      `${input.memberName} 的${input.nutrientLabel}单位与组不一致：` +
      `组里写的是 ${input.groupUnit}，档案按 ${actual} 记`
    );
  }

  // 没带原因时退回老文案，兼容旧调用方（例如单测里直接 mock 的 resolve）
  return `${input.memberName} 的${input.nutrientLabel}单位与组不一致（${actual}）`;
}

@Injectable()
export class SupplementEquivalenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dosage: SupplementDosageService,
  ) {}

  async list(query: EquivalenceGroupListQuery = {}): Promise<{
    items: any[];
    total: number;
  }> {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const where: Prisma.SupplementEquivalenceGroupWhereInput = {
      ...(query.status
        ? { status: query.status as EquivalenceGroupStatus }
        : {}),
      ...(query.nutrientKey ? { nutrientKey: query.nutrientKey } : {}),
      ...(query.keyword
        ? {
            OR: [
              { name: { contains: query.keyword, mode: 'insensitive' } },
              { code: { contains: query.keyword, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [groups, total] = await this.prisma.$transaction([
      this.prisma.supplementEquivalenceGroup.findMany({
        where,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { ingredients: true } },
          ingredients: { select: { id: true } },
        },
      }),
      this.prisma.supplementEquivalenceGroup.count({ where }),
    ]);

    const memberIds = groups.flatMap((group) =>
      group.ingredients.map((ingredient) => ingredient.id),
    );
    const referenceRows = memberIds.length
      ? await this.prisma.recipeItem.groupBy({
          by: ['ingredientId'],
          where: { ingredientId: { in: memberIds } },
          _count: { _all: true },
        })
      : [];
    const countByIngredient = new Map(
      referenceRows.map((row) => [row.ingredientId, row._count._all]),
    );

    return {
      total,
      items: groups.map((group) => ({
        id: group.id,
        code: group.code,
        name: group.name,
        nutrientKey: group.nutrientKey,
        nutrientLabel: group.nutrientLabel,
        nutrientUnit: group.nutrientUnit,
        formCategory: group.formCategory,
        status: group.status,
        isActive: group.isActive,
        memberCount: group._count.ingredients,
        usedByRecipeCount: group.ingredients.reduce(
          (sum, ingredient) =>
            sum + (countByIngredient.get(ingredient.id) ?? 0),
          0,
        ),
        updatedAt: group.updatedAt,
      })),
    };
  }

  async getById(id: string): Promise<any> {
    const group = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { id },
      include: {
        ingredients: {
          orderBy: [
            { equivalencePriority: 'asc' },
            { name: 'asc' },
          ],
          select: GROUP_MEMBER_SELECT,
        },
        auditLogs: {
          orderBy: { createdAt: 'desc' },
          take: 100,
        },
      },
    });

    if (!group) {
      throw new NotFoundException('等价组不存在');
    }

    const members = group.ingredients.map((ingredient) => {
      const resolution = this.resolveMember(ingredient, group);
      return {
        ...ingredient,
        concentration:
          resolution.status === 'OK'
            ? {
                value: resolution.value,
                unit: resolution.unit,
              }
            : null,
        concentrationStatus: resolution.status,
        actualUnit:
          resolution.status === 'UNIT_MISMATCH'
            ? resolution.actualUnit
            : null,
      };
    });

    const memberIds = members.map((member) => member.id);
    const usedByRecipeCount = memberIds.length
      ? await this.prisma.recipeItem.count({
          where: { ingredientId: { in: memberIds } },
        })
      : 0;

    const approvalErrors = buildApprovalErrors({
      group,
      members,
      resolve: (member) => this.resolveMember(member, group),
    });

    return {
      ...group,
      ingredients: members,
      members,
      memberCount: members.length,
      referenceIngredientId: members[0]?.id ?? null,
      usedByRecipeCount,
      approvalErrors,
      canApprove: approvalErrors.length === 0,
    };
  }

  async create(
    input: UpsertEquivalenceGroupInput,
    operator: EquivalenceOperator,
  ): Promise<any> {
    const data = this.normalizeInput(input);
    const existing = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { code: data.code },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(`组编码「${data.code}」已存在`);
    }

    const groupId = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supplementEquivalenceGroup.create({
        data: {
          ...data,
          status: 'DRAFT',
          evidenceUrls: data.evidenceUrls as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: created.id,
          action: 'CREATE',
          changes: { after: data } as unknown as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
      return created.id;
    });

    return this.getById(groupId);
  }

  async update(
    id: string,
    input: Partial<UpsertEquivalenceGroupInput>,
    operator: EquivalenceOperator,
  ): Promise<any> {
    const current = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { id },
    });
    if (!current) {
      throw new NotFoundException('等价组不存在');
    }

    const data: Record<string, unknown> = {};
    if (input.code !== undefined) data.code = input.code.trim().toUpperCase();
    if (input.name !== undefined) data.name = input.name.trim();
    if (
      input.nutrientKey !== undefined ||
      input.nutrientLabel !== undefined ||
      input.nutrientUnit !== undefined
    ) {
      const nextKey =
        input.nutrientKey !== undefined
          ? String(input.nutrientKey).trim()
          : String(current.nutrientKey);

      if (isCustomEquivalenceKey(nextKey)) {
        data.nutrientKey = nextKey;
        data.nutrientLabel =
          input.nutrientLabel?.trim() || String(current.nutrientLabel);
        data.nutrientUnit =
          input.nutrientUnit?.trim() || String(current.nutrientUnit);
      } else {
        // 标准营养素：名称和单位按目录落库，忽略前端传值（防止单位被带偏）。
        const field = findAnyNutritionField(nextKey);
        if (!field) {
          throw new BadRequestException(
            `营养素 ${nextKey} 不在营养字段目录中`,
          );
        }
        data.nutrientKey = nextKey;
        data.nutrientLabel = field.label;
        data.nutrientUnit = field.unit;
      }
    }
    if (input.formCategory !== undefined) {
      data.formCategory = input.formCategory?.trim() || null;
    }
    if (input.description !== undefined) {
      data.description = input.description?.trim() || null;
    }
    if (input.rationale !== undefined) {
      data.rationale = input.rationale?.trim() || null;
    }
    if (input.evidenceSummary !== undefined) {
      data.evidenceSummary = input.evidenceSummary?.trim() || null;
    }
    if (input.evidenceUrls !== undefined) {
      data.evidenceUrls = input.evidenceUrls as Prisma.InputJsonValue;
    }
    if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;

    if (current.status === 'APPROVED') {
      data.status = 'DRAFT';
      data.reviewedBy = null;
      data.reviewedAt = null;
      data.reviewNote = null;
      data.isActive = true;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.supplementEquivalenceGroup.update({
        where: { id },
        data: data as Prisma.SupplementEquivalenceGroupUpdateInput,
      });
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: id,
          action: 'UPDATE',
          changes: {
            before: this.pickAuditFields(current),
            after: data,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    });

    return this.getById(id);
  }

  /**
   * 生产门禁（2026-11-15）：同一等价组最多 2 个产品同时开生产。
   *
   * 为什么放在这里：只拦「原料编辑」那条路不够——后台可以先把产品开生产，
   * 再通过归组/批量归组挪进一个已有 2 个生产开的组，审批也不看这个口径，
   * 于是能合法造出 3 个生产开的已批准组。三个入口都过同一道检查。
   */
  private async assertProductionLimit(
    groupId: string,
    incoming: Array<{
      id: string;
      name?: string;
      procurementEnabled?: boolean | null;
    }> = [],
  ): Promise<void> {
    return this.assertProductionLimitInTransaction(
      this.prisma,
      groupId,
      incoming,
    );
  }

  /**
   * 事务版生产门禁：finalize 在自己的事务里归组时用，读到的必须是同一事务的视图，
   * 否则并发两个写入可能同时通过「最多 2 个开生产」。
   */
  private async assertProductionLimitInTransaction(
    tx: Prisma.TransactionClient,
    groupId: string,
    incoming: Array<{
      id: string;
      name?: string;
      procurementEnabled?: boolean | null;
    }> = [],
  ): Promise<void> {
    const existing = await tx.ingredient.findMany({
      where: { equivalenceGroupId: groupId, procurementEnabled: true },
      select: { id: true, name: true },
    });
    const existingIds = new Set(existing.map((member) => member.id));
    const extra = (incoming ?? []).filter(
      (member) =>
        member?.procurementEnabled === true && !existingIds.has(member.id),
    );
    const total = existing.length + extra.length;
    if (total <= 2) return;
    throw new BadRequestException(
      `同一等价组最多允许 2 个产品同时用于生产，请先关闭不用的一个：${[
        ...existing.map((member) => member.name),
        ...extra.map((member) => member.name || member.id),
      ].join('、')}`,
    );
  }

  async changeStatus(
    id: string,
    status: EquivalenceGroupStatus,
    operator: EquivalenceOperator,
    reviewNote?: string,
  ): Promise<any> {
    const group = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { id },
      include: {
        ingredients: { select: GROUP_MEMBER_SELECT },
      },
    });
    if (!group) {
      throw new NotFoundException('等价组不存在');
    }

    if (!canTransitionEquivalenceStatus(group.status, status)) {
      throw new BadRequestException(
        `不能再从「${group.status}」变更为「${status}」`,
      );
    }

    if (status === 'APPROVED') {
      await this.assertProductionLimit(id, group.ingredients as any);
      const errors = buildApprovalErrors({
        group,
        members: group.ingredients,
        resolve: (member) => this.resolveMember(member, group),
      });
      if (errors.length > 0) {
        throw new BadRequestException(errors.join('；'));
      }
    }

    const data: Prisma.SupplementEquivalenceGroupUpdateInput = {
      status,
      isActive: status !== 'DISABLED',
      ...(status === 'APPROVED'
        ? {
            reviewedBy: operator.name ?? operator.id,
            reviewedAt: new Date(),
            reviewNote: reviewNote?.trim() || null,
          }
        : status === 'DRAFT'
          ? {
              reviewedBy: null,
              reviewedAt: null,
              reviewNote: null,
            }
          : {}),
    };

    await this.prisma.$transaction(async (tx) => {
      await tx.supplementEquivalenceGroup.update({ where: { id }, data });
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: id,
          action: 'STATUS_CHANGE',
          changes: {
            from: group.status,
            to: status,
            reviewNote: reviewNote?.trim() || null,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    });

    return this.getById(id);
  }

  async addMembers(
    id: string,
    ingredientIds: string[],
    operator: EquivalenceOperator,
  ): Promise<any> {
    const group = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { id },
      include: { ingredients: { select: { id: true } } },
    });
    if (!group) {
      throw new NotFoundException('等价组不存在');
    }

    const uniqueIds = Array.from(
      new Set((ingredientIds ?? []).map((item) => String(item ?? '').trim())),
    ).filter(Boolean);
    if (uniqueIds.length === 0) {
      throw new BadRequestException('请选择要加入的原料');
    }

    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        name: true,
        type: true,
        equivalenceGroupId: true,
        procurementEnabled: true,
      },
    });
    if (ingredients.length !== uniqueIds.length) {
      throw new BadRequestException('部分原料不存在');
    }

    const nonSupplement = ingredients.filter(
      (ingredient) => ingredient.type !== 'SUPPLEMENT',
    );
    if (nonSupplement.length > 0) {
      throw new BadRequestException(
        `只有补剂原料能归组：${nonSupplement.map((item) => item.name).join('、')}`,
      );
    }

    const otherGroup = ingredients.filter(
      (ingredient) =>
        ingredient.equivalenceGroupId &&
        ingredient.equivalenceGroupId !== id,
    );
    if (otherGroup.length > 0) {
      throw new BadRequestException(
        `以下原料已在其他组，请用批量归组：${otherGroup
          .map((item) => item.name)
          .join('、')}`,
      );
    }

    const toAdd = ingredients.filter(
      (ingredient) => ingredient.equivalenceGroupId !== id,
    );

    await this.assertProductionLimit(id, toAdd as any);

    const addPriorities = await this.nextPriorities(id, toAdd.length);

    await this.prisma.$transaction(async (tx) => {
      for (const [index, ingredient] of toAdd.entries()) {
        await tx.ingredient.update({
          where: { id: ingredient.id },
          data: {
            equivalenceGroupId: id,
            equivalencePriority: addPriorities[index] ?? 0,
          },
        });
      }
      if (group.status === 'APPROVED') {
        await tx.supplementEquivalenceGroup.update({
          where: { id },
          data: {
            status: 'DRAFT',
            isActive: true,
            reviewedBy: null,
            reviewedAt: null,
            reviewNote: null,
          },
        });
      }
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: id,
          action: 'MEMBER_ADD',
          changes: {
            ingredientIds: toAdd.map((item) => item.id),
            names: toAdd.map((item) => item.name),
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    });

    return this.getById(id);
  }

  /**
   * 设置组内排序（2026-11-14 复审遗留）：0 最前，制作单默认选排序最前的可买成员。
   * 只改排序、不动成员：**不把已审核组打回草稿**（不算成员变更）。
   */

  /**
   * 新成员排到队尾：组内优先级是 0 最前，新来的不应该插队。
   * 之前所有人都默认 0，撞成一片——排序按钮"上移/下移"看起来没反应就是这个原因。
   */
  private async nextPriorities(
    groupId: string,
    count: number,
  ): Promise<number[]> {
    return this.nextPrioritiesInTransaction(this.prisma, groupId, count);
  }

  /** 事务版「排到队尾」：与 `nextPriorities` 同一口径，finalize 在事务内用。 */
  private async nextPrioritiesInTransaction(
    tx: Prisma.TransactionClient,
    groupId: string,
    count: number,
  ): Promise<number[]> {
    const existing = await tx.ingredient.findMany({
      where: { equivalenceGroupId: groupId },
      select: { equivalencePriority: true },
    });
    const max = existing.reduce(
      (acc, item) => Math.max(acc, item.equivalencePriority ?? 0),
      -1,
    );
    return Array.from({ length: count }, (_, index) => max + 1 + index);
  }

  async setMemberPriority(
    id: string,
    ingredientId: string,
    priority: number,
    operator: EquivalenceOperator,
  ): Promise<any> {
    const value = Number(priority);
    if (!Number.isInteger(value) || value < 0 || value > 999) {
      throw new BadRequestException('组内排序必须是 0~999 的整数');
    }

    const group = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!group) {
      throw new NotFoundException('等价组不存在');
    }

    const member = await this.prisma.ingredient.findFirst({
      where: { id: ingredientId, equivalenceGroupId: id },
      select: { id: true, name: true, equivalencePriority: true },
    });
    if (!member) {
      throw new NotFoundException('这条原料不在该组里');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.ingredient.update({
        where: { id: ingredientId },
        data: { equivalencePriority: value },
      });
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: id,
          action: 'MEMBER_PRIORITY',
          changes: {
            ingredientId,
            name: member.name,
            from: member.equivalencePriority,
            to: value,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    });

    return this.getById(id);
  }

  async removeMember(
    id: string,
    ingredientId: string,
    operator: EquivalenceOperator,
  ): Promise<any> {
    const group = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!group) {
      throw new NotFoundException('等价组不存在');
    }

    const ingredient = await this.prisma.ingredient.findFirst({
      where: { id: ingredientId, equivalenceGroupId: id },
      select: { id: true, name: true },
    });
    if (!ingredient) {
      throw new NotFoundException('该原料不在此组');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.ingredient.update({
        where: { id: ingredientId },
        data: { equivalenceGroupId: null, equivalencePriority: 0 },
      });
      if (group.status === 'APPROVED') {
        await tx.supplementEquivalenceGroup.update({
          where: { id },
          data: {
            status: 'DRAFT',
            isActive: true,
            reviewedBy: null,
            reviewedAt: null,
            reviewNote: null,
          },
        });
      }
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: id,
          action: 'MEMBER_REMOVE',
          changes: {
            ingredientId,
            name: ingredient.name,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    });

    return this.getById(id);
  }

  async removeGroup(id: string, _operator: EquivalenceOperator): Promise<void> {
    const group = await this.prisma.supplementEquivalenceGroup.findUnique({
      where: { id },
      include: { _count: { select: { ingredients: true } } },
    });
    if (!group) {
      throw new NotFoundException('等价组不存在');
    }
    if (group._count.ingredients > 0) {
      throw new BadRequestException('组内还有原料，只能停用，不能删除');
    }
    await this.prisma.supplementEquivalenceGroup.delete({ where: { id } });
  }

  async listUngrouped(query: { keyword?: string } = {}): Promise<any[]> {
    const keyword = String(query.keyword ?? '').trim();
    return this.prisma.ingredient.findMany({
      where: {
        type: 'SUPPLEMENT',
        equivalenceGroupId: null,
        ...(keyword
          ? {
              OR: [
                { name: { contains: keyword, mode: 'insensitive' } },
                { brand: { contains: keyword, mode: 'insensitive' } },
                { productModel: { contains: keyword, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ name: 'asc' }, { brand: 'asc' }],
      select: {
        id: true,
        name: true,
        brand: true,
        productModel: true,
        physicalForm: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseUnit: true,
        diyEnabled: true,
        supplementRetailEnabled: true,
        nutritionProfile: true,
        properties: true,
        _count: { select: { recipeItems: true } },
      },
    });
  }

  async assign(
    ingredientIds: string[],
    groupId: string,
    operator: EquivalenceOperator,
  ): Promise<{ moved: number; skipped: number }> {
    return this.prisma.$transaction((tx) =>
      this.assignInTransaction(tx, ingredientIds, groupId, operator),
    );
  }

  /**
   * 事务内的归组（补剂草稿最终写入复用）。
   *
   * `assign` 只是包一层 `$transaction` 的旧入口；finalize 必须直接调这个，
   * 否则会在自己的事务里再开一层，原料/组/草稿不在同一个原子操作里。
   *
   * `options.reapprove`：加完成员后按 `buildApprovalErrors` 复查整个组，干净就把组
   * 改回 APPROVED（写 `reviewedBy`/`reviewedAt`）并记 `STATUS_CHANGE`；不干净就抛 400，
   * 由调用方回滚整个事务（spec §8.3「本次一并审核通过」）。
   */
  async assignInTransaction(
    tx: Prisma.TransactionClient,
    ingredientIds: string[],
    groupId: string,
    operator: EquivalenceOperator,
    options: { reapprove?: boolean; priority?: number | null } = {},
  ): Promise<{ moved: number; skipped: number }> {
    const group = await tx.supplementEquivalenceGroup.findUnique({
      where: { id: groupId },
      select: { id: true, status: true },
    });
    if (!group) {
      throw new NotFoundException('等价组不存在');
    }

    const uniqueIds = Array.from(
      new Set((ingredientIds ?? []).map((item) => String(item ?? '').trim())),
    ).filter(Boolean);
    if (uniqueIds.length === 0) {
      throw new BadRequestException('请选择要归组的原料');
    }

    const ingredients = await tx.ingredient.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        name: true,
        type: true,
        equivalenceGroupId: true,
        procurementEnabled: true,
      },
    });
    if (ingredients.length !== uniqueIds.length) {
      throw new BadRequestException('部分原料不存在');
    }
    const nonSupplement = ingredients.filter(
      (ingredient) => ingredient.type !== 'SUPPLEMENT',
    );
    if (nonSupplement.length > 0) {
      throw new BadRequestException(
        `只有补剂原料能归组：${nonSupplement.map((item) => item.name).join('、')}`,
      );
    }

    const toMove = ingredients.filter(
      (ingredient) => ingredient.equivalenceGroupId !== groupId,
    );

    await this.assertProductionLimitInTransaction(tx, groupId, toMove as any);
    const skipped = ingredients.length - toMove.length;
    const oldGroupIds = Array.from(
      new Set(
        toMove
          .map((ingredient) => ingredient.equivalenceGroupId)
          .filter((value): value is string => Boolean(value)),
      ),
    );

    const explicitPriority =
      typeof options.priority === 'number' &&
      Number.isInteger(options.priority) &&
      options.priority >= 0
        ? options.priority
        : null;
    const useExplicitPriority =
      explicitPriority !== null && toMove.length === 1;
    const shiftedPriorities: Array<{
      id: string;
      from: number;
      to: number;
    }> = [];

    if (useExplicitPriority) {
      const movingIds = new Set(toMove.map((item) => item.id));
      const members = await tx.ingredient.findMany({
        where: { equivalenceGroupId: groupId },
        select: { id: true, equivalencePriority: true },
      });
      const toShift = members
        .filter(
          (member) =>
            !movingIds.has(member.id) &&
            (member.equivalencePriority ?? 0) >= explicitPriority,
        )
        .sort(
          (left, right) =>
            (right.equivalencePriority ?? 0) -
            (left.equivalencePriority ?? 0),
        );
      for (const member of toShift) {
        const from = member.equivalencePriority ?? 0;
        await tx.ingredient.update({
          where: { id: member.id },
          data: { equivalencePriority: from + 1 },
        });
        shiftedPriorities.push({ id: member.id, from, to: from + 1 });
      }
    }

    const movePriorities = useExplicitPriority
      ? [explicitPriority]
      : await this.nextPrioritiesInTransaction(
          tx,
          groupId,
          toMove.length,
        );

    for (const [index, ingredient] of toMove.entries()) {
      await tx.ingredient.update({
        where: { id: ingredient.id },
        data: {
          equivalenceGroupId: groupId,
          equivalencePriority: movePriorities[index] ?? 0,
        },
      });
    }
    const groupsToReset = new Set(oldGroupIds);
    if (group.status === 'APPROVED') {
      groupsToReset.add(groupId);
    }
    if (groupsToReset.size > 0) {
      await tx.supplementEquivalenceGroup.updateMany({
        where: {
          id: { in: Array.from(groupsToReset) },
          status: 'APPROVED',
        },
        data: {
          status: 'DRAFT',
          isActive: true,
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
        },
      });
    }
    await tx.supplementEquivalenceGroupAudit.create({
      data: {
        groupId,
        action: 'MEMBER_ADD',
        changes: {
          ingredientIds: toMove.map((item) => item.id),
          names: toMove.map((item) => item.name),
          movedFromGroupIds: oldGroupIds,
          priority: movePriorities[0] ?? null,
          shiftedPriorities,
        } as Prisma.InputJsonValue,
        operatorId: operator.id,
        operatorName: operator.name ?? operator.id,
      },
    });
    if (shiftedPriorities.length > 0) {
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId,
          action: 'MEMBER_PRIORITY',
          changes: {
            reason: 'INSERT_AT_PRIORITY',
            priority: explicitPriority,
            shiftedPriorities,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    }

    for (const oldGroupId of oldGroupIds) {
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: oldGroupId,
          action: 'MEMBER_REMOVE',
          changes: {
            ingredientIds: toMove
              .filter((item) => item.equivalenceGroupId === oldGroupId)
              .map((item) => item.id),
            movedToGroupId: groupId,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    }

    if (options.reapprove) {
      // 成员变了，原审核结论失效；一并通过要按「加完成员后的整组」重新判定。
      const groupToApprove = await tx.supplementEquivalenceGroup.findUnique({
        where: { id: groupId },
      });
      if (!groupToApprove) {
        throw new NotFoundException('等价组不存在');
      }
      const membersToApprove = await tx.ingredient.findMany({
        where: { equivalenceGroupId: groupId },
        select: GROUP_MEMBER_SELECT,
      });
      const approvalErrors = buildApprovalErrors({
        group: groupToApprove,
        members: membersToApprove,
        resolve: (member) => this.resolveMember(member, groupToApprove),
      });
      if (approvalErrors.length > 0) {
        // 不能「一并通过」就不通过：调用方（finalize）整体回滚。
        throw new BadRequestException(approvalErrors.join('；'));
      }

      await tx.supplementEquivalenceGroup.update({
        where: { id: groupId },
        data: {
          status: 'APPROVED',
          isActive: true,
          reviewedBy: operator.name ?? operator.id,
          reviewedAt: new Date(),
          reviewNote: null,
        },
      });
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId,
          action: 'STATUS_CHANGE',
          changes: {
            from: group.status === 'APPROVED' ? 'DRAFT' : group.status,
            to: 'APPROVED',
            reason: 'MEMBER_ADD_REAPPROVE',
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    }

    return { moved: toMove.length, skipped };
  }

  async summary(): Promise<{
    total: number;
    approved: number;
    pending: number;
    draft: number;
    disabled: number;
    ungrouped: number;
    singleton: number;
  }> {
    const [groups, ungrouped] = await Promise.all([
      this.prisma.supplementEquivalenceGroup.findMany({
        select: { status: true, _count: { select: { ingredients: true } } },
      }),
      this.prisma.ingredient.count({
        where: { type: 'SUPPLEMENT', equivalenceGroupId: null },
      }),
    ]);

    const countByStatus = (status: string) =>
      groups.filter((group) => group.status === status).length;

    return {
      total: groups.length,
      approved: countByStatus('APPROVED'),
      pending: countByStatus('PENDING_REVIEW'),
      draft: countByStatus('DRAFT'),
      disabled: countByStatus('DISABLED'),
      ungrouped,
      singleton: groups.filter((group) => group._count.ingredients <= 1).length,
    };
  }

  private resolveMember(member: any, group: any) {
    return this.dosage.resolveConcentration(member, {
      fieldPath: group.nutrientKey,
      label: group.nutrientLabel,
      unit: group.nutrientUnit,
      targetValuePerKg: 1,
    });
  }

  private normalizeInput(
    input: UpsertEquivalenceGroupInput,
  ): UpsertEquivalenceGroupInput {
    const code = String(input.code ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_]{2,64}$/.test(code)) {
      throw new BadRequestException(
        '组编码只能包含大写字母、数字和下划线（2–64 位）',
      );
    }

    const name = String(input.name ?? '').trim();
    if (!name) {
      throw new BadRequestException('组名称不能为空');
    }

    const nutrientKey = String(input.nutrientKey ?? '').trim();
    if (!nutrientKey) {
      throw new BadRequestException('目标营养素不能为空');
    }

    if (
      !isCustomEquivalenceKey(nutrientKey) &&
      !findAnyNutritionField(nutrientKey)
    ) {
      throw new BadRequestException(`营养素 ${nutrientKey} 不在营养字段目录中`);
    }

    if (isCustomEquivalenceKey(nutrientKey)) {
      const label = String(input.nutrientLabel ?? '').trim();
      if (!label) {
        throw new BadRequestException('自定义成分必须填写名称');
      }
      const expectedKey = `custom:${normalizeCustomNutrientName(label)}`;
      if (expectedKey !== nutrientKey.toLowerCase()) {
        throw new BadRequestException(`自定义成分的编码应为 ${expectedKey}`);
      }

      const customLabel = String(input.nutrientLabel ?? '').trim();
      const customUnit = String(input.nutrientUnit ?? '').trim();
      if (!customLabel || !customUnit) {
        throw new BadRequestException('营养素名称和单位不能为空');
      }

      return {
        code,
        name,
        nutrientKey,
        nutrientLabel: customLabel,
        nutrientUnit: customUnit,
        formCategory: input.formCategory?.trim() || null,
        description: input.description?.trim() || null,
        rationale: input.rationale?.trim() || null,
        evidenceSummary: input.evidenceSummary?.trim() || null,
        evidenceUrls: (input.evidenceUrls ?? [])
          .map((item) => String(item ?? '').trim())
          .filter(Boolean),
        sortOrder: Number(input.sortOrder) || 0,
      };
    }

    // 标准营养素：名称和单位一律取营养字段目录（单一真源），不采信前端传值。
    // 2026-11-14：牛磺酸组曾因导入时写成 mg、目录是 g，审核时才炸「单位与组不一致」；
    // 这里直接按目录落库，存进去的就不可能与系统口径分叉。
    const field = findAnyNutritionField(nutrientKey);
    const nutrientLabel = field?.label ?? '';
    const nutrientUnit = field?.unit ?? '';
    if (!nutrientLabel || !nutrientUnit) {
      throw new BadRequestException('营养素名称和单位不能为空');
    }

    return {
      code,
      name,
      nutrientKey,
      nutrientLabel,
      nutrientUnit,
      formCategory: input.formCategory?.trim() || null,
      description: input.description?.trim() || null,
      rationale: input.rationale?.trim() || null,
      evidenceSummary: input.evidenceSummary?.trim() || null,
      evidenceUrls: (input.evidenceUrls ?? [])
        .map((item) => String(item ?? '').trim())
        .filter(Boolean),
      sortOrder: Number(input.sortOrder) || 0,
    };
  }

  /**
   * 成员营养档案发生变更时，将其所在等价组（APPROVED / PENDING_REVIEW）退回 DRAFT，
   * 清空审核信息并写入审计日志（保持 isActive: true）。
   */
  async demoteForMemberNutritionChangeInTx(
    tx: Prisma.TransactionClient,
    ingredientId: string,
    operator: EquivalenceOperator,
    reason: string,
  ): Promise<{
    demoted: boolean;
    groupId?: string;
    groupName?: string;
    previousStatus?: string;
  }> {
    if (!tx?.ingredient?.findUnique || !tx?.supplementEquivalenceGroup?.update) {
      return { demoted: false };
    }

    const ingredient = await tx.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        equivalenceGroupId: true,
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

    const group = ingredient?.equivalenceGroup;
    if (!group) {
      return { demoted: false };
    }
    if (group.status !== 'APPROVED' && group.status !== 'PENDING_REVIEW') {
      return {
        demoted: false,
        groupId: group.id,
        groupName: group.name,
        previousStatus: group.status,
      };
    }

    await tx.supplementEquivalenceGroup.update({
      where: { id: group.id },
      data: {
        status: 'DRAFT',
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        isActive: true,
      },
    });

    if (typeof tx.supplementEquivalenceGroupAudit?.create === 'function') {
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: group.id,
          action: 'STATUS_CHANGE',
          changes: {
            before: { status: group.status },
            after: { status: 'DRAFT' },
            reason,
            ingredientId,
            ingredientName: ingredient.name,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    }

    return {
      demoted: true,
      groupId: group.id,
      groupName: group.name,
      previousStatus: group.status,
    };
  }

  /**
   * 成员营养变更后同事务重新审核等价组（若不满足审批条件则抛 400 回滚整个事务）。
   */
  async reapproveAfterMemberNutritionChangeInTx(
    tx: Prisma.TransactionClient,
    ingredientId: string,
    operator: EquivalenceOperator,
    reason: string,
  ): Promise<{
    action: 'NONE' | 'REAPPROVED';
    groupId?: string;
    groupName?: string;
    previousStatus?: string;
  }> {
    const ingredient = await tx.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        equivalenceGroupId: true,
      },
    });
    if (!ingredient?.equivalenceGroupId) {
      return { action: 'NONE' };
    }
    const group = await tx.supplementEquivalenceGroup.findUnique({
      where: { id: ingredient.equivalenceGroupId },
    });
    if (!group) {
      return { action: 'NONE' };
    }
    const members = await tx.ingredient.findMany({
      where: { equivalenceGroupId: group.id },
      select: GROUP_MEMBER_SELECT,
    });
    const approvalErrors = buildApprovalErrors({
      group,
      members,
      resolve: (member) => this.resolveMember(member, group),
    });
    if (approvalErrors.length > 0) {
      throw new BadRequestException(
        `等价组重新审核未通过：${approvalErrors.join('；')}`,
      );
    }

    await tx.supplementEquivalenceGroup.update({
      where: { id: group.id },
      data: {
        status: 'APPROVED',
        isActive: true,
        reviewedBy: operator.name ?? operator.id,
        reviewedAt: new Date(),
        reviewNote: null,
      },
    });
    if (typeof tx.supplementEquivalenceGroupAudit?.create === 'function') {
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: group.id,
          action: 'STATUS_CHANGE',
          changes: {
            from: group.status,
            to: 'APPROVED',
            reason,
            ingredientId,
            ingredientName: ingredient.name,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    }

    return {
      action: 'REAPPROVED',
      groupId: group.id,
      groupName: group.name,
      previousStatus: group.status,
    };
  }

  /**
   * 事务内将补剂移出等价组：
   * 若原组处于 APPROVED / PENDING_REVIEW，自动退回 DRAFT 并记录 STATUS_CHANGE + MEMBER_REMOVE 审计。
   */
  async unassignInTransaction(
    tx: Prisma.TransactionClient,
    ingredientId: string,
    operator: EquivalenceOperator,
    reason: string,
  ): Promise<{
    unassigned: boolean;
    oldGroupId?: string;
    oldGroupName?: string;
    demoted?: boolean;
  }> {
    const ingredient = await tx.ingredient.findUnique({
      where: { id: ingredientId },
      select: {
        id: true,
        name: true,
        equivalenceGroupId: true,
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
    if (!ingredient?.equivalenceGroupId) {
      return { unassigned: false };
    }

    const oldGroup = ingredient.equivalenceGroup;
    await tx.ingredient.update({
      where: { id: ingredient.id },
      data: { equivalenceGroupId: null, equivalencePriority: 0 },
    });

    let demoted = false;
    if (
      oldGroup &&
      (oldGroup.status === 'APPROVED' || oldGroup.status === 'PENDING_REVIEW')
    ) {
      await tx.supplementEquivalenceGroup.update({
        where: { id: oldGroup.id },
        data: {
          status: 'DRAFT',
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          isActive: true,
        },
      });
      demoted = true;
      if (typeof tx.supplementEquivalenceGroupAudit?.create === 'function') {
        await tx.supplementEquivalenceGroupAudit.create({
          data: {
            groupId: oldGroup.id,
            action: 'STATUS_CHANGE',
            changes: {
              before: { status: oldGroup.status },
              after: { status: 'DRAFT' },
              reason,
              ingredientId: ingredient.id,
              ingredientName: ingredient.name,
            } as Prisma.InputJsonValue,
            operatorId: operator.id,
            operatorName: operator.name ?? operator.id,
          },
        });
      }
    }

    if (typeof tx.supplementEquivalenceGroupAudit?.create === 'function') {
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId: ingredient.equivalenceGroupId,
          action: 'MEMBER_REMOVE',
          changes: {
            ingredientIds: [ingredient.id],
            names: [ingredient.name],
            reason,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    }

    return {
      unassigned: true,
      oldGroupId: ingredient.equivalenceGroupId,
      oldGroupName: oldGroup?.name,
      demoted,
    };
  }

  /**
   * 事务内调整等价组内成员优先级（冲突时将其余同组 >= priority 成员顺延 +1）。
   */
  async updateMemberPriorityInTransaction(
    tx: Prisma.TransactionClient,
    ingredientId: string,
    groupId: string,
    priority: number,
    operator: EquivalenceOperator,
  ): Promise<void> {
    if (!Number.isInteger(priority) || priority < 0) {
      throw new BadRequestException('等价组优先级必须是非负整数');
    }

    const members = await tx.ingredient.findMany({
      where: { equivalenceGroupId: groupId },
      select: { id: true, equivalencePriority: true },
    });
    const toShift = members
      .filter(
        (member) =>
          member.id !== ingredientId &&
          (member.equivalencePriority ?? 0) >= priority,
      )
      .sort(
        (left, right) =>
          (right.equivalencePriority ?? 0) - (left.equivalencePriority ?? 0),
      );
    const shiftedPriorities: Array<{ id: string; from: number; to: number }> = [];
    for (const member of toShift) {
      const from = member.equivalencePriority ?? 0;
      await tx.ingredient.update({
        where: { id: member.id },
        data: { equivalencePriority: from + 1 },
      });
      shiftedPriorities.push({ id: member.id, from, to: from + 1 });
    }

    await tx.ingredient.update({
      where: { id: ingredientId },
      data: { equivalencePriority: priority },
    });

    if (typeof tx.supplementEquivalenceGroupAudit?.create === 'function') {
      await tx.supplementEquivalenceGroupAudit.create({
        data: {
          groupId,
          action: 'MEMBER_PRIORITY',
          changes: {
            reason: 'PROPOSAL_PRIORITY_UPDATE',
            ingredientId,
            priority,
            shiftedPriorities,
          } as Prisma.InputJsonValue,
          operatorId: operator.id,
          operatorName: operator.name ?? operator.id,
        },
      });
    }
  }

  private pickAuditFields(group: any) {
    return {
      code: group.code,
      name: group.name,
      nutrientKey: group.nutrientKey,
      nutrientLabel: group.nutrientLabel,
      nutrientUnit: group.nutrientUnit,
      formCategory: group.formCategory,
      evidenceSummary: group.evidenceSummary,
      status: group.status,
    };
  }
}
