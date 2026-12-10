/**
 * 需求分类节点词典 · 灌入脚本（2026-10-26；2026-12-10 改为仅空库初始化）
 *
 * ## 干什么
 *
 * 把 `src/domain/recipe-taxonomy/taxonomy-seed.data.ts` 里的 4 个分类、77 个节点
 * 写进数据库。
 *
 * ## 为什么改为「仅空库初始化」
 *
 * 2026-12-10 线上踩坑：运营在后台主动删除了不需要的初始节点（如龙利鱼、换季敏感期等），
 * 结果下一次后端部署跑本脚本时，旧逻辑按节点逐个比对把删掉的节点全部重新建了回来。
 *
 * 现在默认只在 `recipe_taxonomy_kind` 与 `recipe_taxonomy_node` 均为空时才灌入初始词典；
 * 只要数据库里已有需求分类数据，说明环境已经初始化完成，一律尊重运营在后台的增删调整。
 *
 * 若确需人工补齐新词典条目，可显式传 `--backfill`（部署脚本绝不传该参数）。
 *
 * ## 用法
 *
 *   npm run seed:recipe-taxonomy          # 预演，只读，不写库
 *   npm run seed:recipe-taxonomy:apply    # 仅空库时真正写入
 */

import { PrismaClient } from '@prisma/client';
import {
  TAXONOMY_SEED,
  type TaxonomySeedNode,
} from '../src/domain/recipe-taxonomy/taxonomy-seed.data';

export interface SeedTaxonomyOptions {
  apply: boolean;
  backfill?: boolean;
}

export interface SeedTaxonomySummary {
  skippedAlreadyInitialized: boolean;
  existingKinds: number;
  existingNodes: number;
  kinds: { created: number; skipped: number };
  nodes: { created: number; skipped: number };
}

type TaxonomySeedPrisma = Pick<
  PrismaClient,
  'recipeTaxonomyKind' | 'recipeTaxonomyNode'
>;

async function upsertNode(
  prisma: TaxonomySeedPrisma,
  node: TaxonomySeedNode,
  kindId: string,
  parentId: string | null,
  apply: boolean,
  summary: SeedTaxonomySummary,
): Promise<void> {
  const existing = await prisma.recipeTaxonomyNode.findFirst({
    where: { kindId, parentId, name: node.name },
  });
  let nodeId = existing?.id ?? null;

  if (!existing) {
    summary.nodes.created += 1;
    if (apply) {
      const created = await prisma.recipeTaxonomyNode.create({
        data: {
          kindId,
          parentId,
          name: node.name,
          definition: node.definition,
          sort: node.sort,
        },
      });
      nodeId = created.id;
    }
  } else if (
    existing.definition !== node.definition ||
    existing.sort !== node.sort
  ) {
    summary.nodes.skipped += 1;
  }

  for (const child of node.children ?? []) {
    if (!nodeId) {
      summary.nodes.created += 1;
      continue;
    }
    await upsertNode(prisma, child, kindId, nodeId, apply, summary);
  }
}

export async function seedRecipeTaxonomy(
  prisma: TaxonomySeedPrisma,
  options: SeedTaxonomyOptions,
): Promise<SeedTaxonomySummary> {
  const [existingKinds, existingNodes] = await Promise.all([
    prisma.recipeTaxonomyKind.count(),
    prisma.recipeTaxonomyNode.count(),
  ]);

  const summary: SeedTaxonomySummary = {
    skippedAlreadyInitialized: false,
    existingKinds,
    existingNodes,
    kinds: { created: 0, skipped: 0 },
    nodes: { created: 0, skipped: 0 },
  };

  if (!options.backfill && (existingKinds > 0 || existingNodes > 0)) {
    summary.skippedAlreadyInitialized = true;
    return summary;
  }

  for (const kindSeed of TAXONOMY_SEED) {
    let kind = await prisma.recipeTaxonomyKind.findUnique({
      where: { code: kindSeed.code },
    });

    if (!kind) {
      summary.kinds.created += 1;
      if (options.apply) {
        kind = await prisma.recipeTaxonomyKind.create({
          data: {
            code: kindSeed.code,
            name: kindSeed.name,
            sort: kindSeed.sort,
          },
        });
      }
    } else if (kind.name !== kindSeed.name || kind.sort !== kindSeed.sort) {
      summary.kinds.skipped += 1;
    }

    for (const node of kindSeed.nodes) {
      if (!kind) {
        summary.nodes.created += 1 + (node.children?.length ?? 0);
        continue;
      }
      await upsertNode(prisma, node, kind.id, null, options.apply, summary);
    }
  }

  return summary;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  const apply = process.argv.includes('--apply');
  const backfill = process.argv.includes('--backfill');

  try {
    const summary = await seedRecipeTaxonomy(prisma, { apply, backfill });

    if (summary.skippedAlreadyInitialized) {
      console.log(
        `\n需求分类词典：数据库已有数据（${summary.existingKinds} 个分类、${summary.existingNodes} 个节点），跳过初始灌入，保留运营在后台的删改结果。`,
      );
      return;
    }

    const total = summary.nodes.created + summary.kinds.created;
    console.log(`\n需求分类词典: ${apply ? '已写入' : '预演（不写库）'}`);
    console.log(
      `  分类：新建 ${summary.kinds.created}，跳过 ${summary.kinds.skipped}（已存在且与词典不同）`,
    );
    console.log(
      `  节点：新建 ${summary.nodes.created}，跳过 ${summary.nodes.skipped}（已存在且与词典不同）`,
    );
    if (total === 0) {
      console.log('  Nothing changed. 数据库已与词典一致。');
    }
    if (!apply) {
      console.log(
        '\n  加 --apply 才会真正写入：npm run seed:recipe-taxonomy:apply',
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
