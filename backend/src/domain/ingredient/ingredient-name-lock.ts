import type { Prisma } from '@prisma/client';

/**
 * 原料名称归一化（NFKC + 连续空白折叠 + 去首尾空白）。
 * 手动建档（PrismaIngredientRepository.save）与直通/向导建档（IngredientCreationCommitService）
 * 共用同一份归一化与 Postgres 事务级咨询锁，避免并发同名提交绕过唯一键。
 */
export function normalizeIngredientName(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/**
 * 可选身份字段（brand / productModel）归一化：
 * 空串、全空白或 undefined 统一收敛为 null，绝不把 undefined 传进 Prisma where 条件。
 */
export function normalizeOptionalIdentityText(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Postgres 事务级同名咨询锁（事务提交或回滚后自动释放）。
 */
export async function acquireIngredientNameLock(
  tx: Prisma.TransactionClient,
  normalizedName: string,
): Promise<void> {
  if (typeof (tx as any)?.$queryRaw !== 'function') {
    return;
  }
  const lockKey = normalizedName.toLowerCase();
  await tx.$queryRaw<{ locked: boolean }[]>`
    WITH lock AS (
      SELECT pg_advisory_xact_lock(hashtext(${lockKey}))
    )
    SELECT true AS "locked" FROM lock
  `;
}
