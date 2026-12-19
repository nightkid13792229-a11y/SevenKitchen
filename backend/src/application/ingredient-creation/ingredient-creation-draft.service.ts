import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  IngredientCreationDraft as PrismaIngredientCreationDraft,
  IngredientType,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import type {
  CreationStep,
  IngredientCreationDraft,
  IngredientCreationDraftPayload,
  IngredientCreationDraftSummary,
  ProposalSnapshot,
  ProposalSnapshotKind,
} from './ingredient-creation.types';

/** `$queryRaw` 返回的是数据库原始行（snake_case），需要映射回服务结构。 */
type RawDraftRow = {
  id: string;
  name: string;
  type: IngredientType;
  step: string;
  payload: IngredientCreationDraftPayload | null;
  created_by: string;
  created_at: Date;
  updated_at: Date;
};

/** 列表只取摘要列；payload 在库内用 JSON 路径取出 `intake.nameEn`。 */
type RawDraftSummaryRow = {
  id: string;
  name: string;
  step: string;
  updated_at: Date;
  intake_name_en: string | null;
};

/** 未完成草稿列表默认最多返回 20 条，避免下拉里堆一屏。 */
const DRAFT_LIST_LIMIT = 20;

/**
 * 向导草稿服务。
 *
 * 草稿只服务向导本身，**永远不进入配方链路**；提交时的正式写入由
 * `IngredientCreationCommitService` 在事务里完成。
 */
@Injectable()
export class IngredientCreationDraftService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 起手：落一条 `step = INTAKE` 的空草稿（payload 由后续站点自己补）。
   *
   * 类型由调用方给：本期只有食材线会调到这里，补剂线由起草服务的守卫先挡住。
   * 收窄成两个值而不是整个 `IngredientType`，是为了让「包装」不可能从这条入口进来。
   */
  async create(input: {
    name: string;
    type: 'FOOD' | 'SUPPLEMENT';
    createdBy: string;
  }): Promise<IngredientCreationDraft> {
    const draft = await this.prisma.ingredientCreationDraft.create({
      data: {
        name: input.name,
        type: input.type,
        step: 'INTAKE',
        payload: {},
        createdBy: input.createdBy,
      },
    });

    return this.toView(draft);
  }

  /**
   * 列出当前登录人的未完成草稿（`step != COMMIT`），按最近编辑倒序。
   *
   * 用一条 SQL 只查摘要列，并在库内取出 `payload->'intake'->>'nameEn'`：
   * 草稿 payload 可能很大（候选、缝合方案、提案历史），列表绝不能把它整份带回来。
   */
  async listUnfinished(
    createdBy: string,
    limit: number = DRAFT_LIST_LIMIT,
    options?: { scope?: 'mine' | 'all' },
  ): Promise<IngredientCreationDraftSummary[]> {
    const rows =
      options?.scope === 'all'
        ? await this.prisma.$queryRaw<RawDraftSummaryRow[]>`
            SELECT id,
                   name,
                   step,
                   updated_at,
                   payload->'intake'->>'nameEn' AS intake_name_en
            FROM "ingredient_creation_draft"
            WHERE step <> 'COMMIT'
            ORDER BY updated_at DESC
            LIMIT ${limit}
          `
        : await this.prisma.$queryRaw<RawDraftSummaryRow[]>`
            SELECT id,
                   name,
                   step,
                   updated_at,
                   payload->'intake'->>'nameEn' AS intake_name_en
            FROM "ingredient_creation_draft"
            WHERE created_by = ${createdBy}
              AND step <> 'COMMIT'
            ORDER BY updated_at DESC
            LIMIT ${limit}
          `;

    return rows.map((row) => ({
      draftId: row.id,
      name: row.name,
      step: row.step as CreationStep,
      updatedAt: row.updated_at,
      intake:
        typeof row.intake_name_en === 'string' && row.intake_name_en.length > 0
          ? { nameEn: row.intake_name_en }
          : null,
    }));
  }

  async get(id: string): Promise<IngredientCreationDraft> {
    const draft = await this.prisma.ingredientCreationDraft.findUnique({
      where: { id },
    });
    if (!draft) {
      throw new NotFoundException(`Ingredient creation draft ${id} not found`);
    }

    return this.toView(draft);
  }

  /**
   * 放弃一份未完成草稿（2026-11-21）。
   *
   * 只能删自己的、未提交的草稿；核验报告一起删，避免留下无主行。
   * 已提交草稿是正式数据的追溯依据，不允许删。
   *
   * 「是谁的 / 有没有提交」和删除写在**同一条语句**里（条件 deleteMany），
   * 不做「先查后删」：否则两边擦肩而过时，可能把刚提交的草稿删掉，
   * 审计里只剩一条指向不存在草稿的记录。
   */
  async remove(id: string, userId: string): Promise<void> {
    const removed = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.ingredientCreationDraft.deleteMany({
        where: { id, createdBy: userId, step: { not: 'COMMIT' } },
      });
      if (claimed.count === 0) {
        return false;
      }
      await tx.ingredientCheckRun.deleteMany({ where: { draftId: id } });
      return true;
    });
    if (removed) {
      return;
    }

    // 没删掉：按库里现状给出人能看懂的原因（不存在 / 不是自己的 / 已提交）。
    const draft = await this.get(id);
    if (draft.createdBy !== userId) {
      throw new ForbiddenException('只能删除自己创建的草稿');
    }
    throw new ConflictException('已提交的草稿不能删除');
  }

  /**
   * 保存某一站：推进当前站点，并把本站的 payload 片段浅合并进去。
   *
   * 合并由**一条 UPDATE** 在库内完成（`payload || $1::jsonb`），不做「先读后写」——
   * 默认隔离级别是 READ COMMITTED，读改写会让两个并发 patch 互相覆盖。
   *
   * 已提交的草稿在这里就是只读的：`AND step <> 'COMMIT'` 和写入同一条语句，
   * 提交与保存并发时只有一方能成立。已提交草稿是审计的追溯依据，提交后
   * 再改 payload（含 AI 基线）会让「当时提交的是什么」无法回答。
   */
  async patch(
    id: string,
    step: CreationStep,
    payload: Partial<IngredientCreationDraftPayload>,
  ): Promise<IngredientCreationDraft> {
    // 兜底：这些键只能由服务端自己写，绝不接受 patch 覆盖。
    // - `proposalHistory` 只能由 `appendProposal` 追加；
    // - `aiBaseline` 只能由 AI 写工具记录（审计据此区分 AI 原值与人工改动）。
    // 前端若把整份 payload 回传，HTTP DTO 会先剥一次，这里再剥一次。
    const safePayload = {
      ...payload,
    } as Partial<IngredientCreationDraftPayload>;
    const serverOwnedPayload = safePayload as Record<string, unknown>;
    delete serverOwnedPayload.proposalHistory;
    delete serverOwnedPayload.aiBaseline;

    const rows = await this.prisma.$queryRaw<RawDraftRow[]>`
      UPDATE "ingredient_creation_draft"
      SET payload = payload || ${JSON.stringify(safePayload)}::jsonb,
          step = ${step},
          updated_at = now()
      WHERE id = ${id}
        AND step <> 'COMMIT'
      RETURNING *
    `;

    const row = rows[0];
    if (!row) {
      // 没命中只有两种可能：草稿不存在，或已经提交。
      const existing = await this.prisma.ingredientCreationDraft.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!existing) {
        throw new NotFoundException(`Ingredient creation draft ${id} not found`);
      }
      throw new ConflictException('这份草稿已经提交，不能再修改');
    }

    return this.mapRawDraft(row);
  }

  /**
   * 追加快照 AI 本轮给出的提案（设计文档第六节「AI 提案快照」）。
   *
   * 只追加、不覆盖：`proposalHistory` 在库内用 `||` 拼接，读改写会丢掉并发写入的快照。
   */
  async appendProposal(
    draftId: string,
    proposal: Record<string, unknown>,
    kind: ProposalSnapshotKind,
  ): Promise<void> {
    const entry: ProposalSnapshot = {
      ...proposal,
      kind,
      createdAt: new Date().toISOString(),
    };

    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "ingredient_creation_draft"
      SET payload = jsonb_set(
            payload,
            '{proposalHistory}',
            coalesce(payload->'proposalHistory', '[]'::jsonb) || ${JSON.stringify([entry])}::jsonb
          ),
          updated_at = now()
      WHERE id = ${draftId}
      RETURNING id
    `;

    if (rows.length === 0) {
      throw new NotFoundException(
        `Ingredient creation draft ${draftId} not found`,
      );
    }
  }

  private mapRawDraft(row: RawDraftRow): IngredientCreationDraft {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      step: row.step as CreationStep,
      payload: row.payload ?? {},
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private toView(
    draft: PrismaIngredientCreationDraft,
  ): IngredientCreationDraft {
    return {
      ...draft,
      step: draft.step as CreationStep,
      payload: (draft.payload as IngredientCreationDraftPayload | null) ?? {},
    };
  }
}
