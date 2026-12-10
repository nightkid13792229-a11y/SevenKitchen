import { seedRecipeTaxonomy } from '../../../prisma/seed-recipe-taxonomy';
import {
  TAXONOMY_KIND_CODES,
  flattenTaxonomySeed,
} from 'src/domain/recipe-taxonomy/taxonomy-seed.data';

function createInMemoryTaxonomyPrisma(initial?: {
  kinds?: Array<{ id: string; code: string; name: string; sort: number }>;
  nodes?: Array<{
    id: string;
    kindId: string;
    parentId: string | null;
    name: string;
    definition: string;
    sort: number;
  }>;
}) {
  const kinds = [...(initial?.kinds ?? [])];
  const nodes = [...(initial?.nodes ?? [])];
  let seq = 1;

  const prisma = {
    recipeTaxonomyKind: {
      count: jest.fn(async () => kinds.length),
      findUnique: jest.fn(
        async ({ where }: { where: { code: string } }) =>
          kinds.find((k) => k.code === where.code) ?? null,
      ),
      create: jest.fn(
        async ({ data }: { data: { code: string; name: string; sort: number } }) => {
          const created = { id: `k-${seq++}`, ...data };
          kinds.push(created);
          return created;
        },
      ),
    },
    recipeTaxonomyNode: {
      count: jest.fn(async () => nodes.length),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { kindId: string; parentId: string | null; name: string };
        }) =>
          nodes.find(
            (n) =>
              n.kindId === where.kindId &&
              n.parentId === where.parentId &&
              n.name === where.name,
          ) ?? null,
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            kindId: string;
            parentId: string | null;
            name: string;
            definition: string;
            sort: number;
          };
        }) => {
          const created = { id: `n-${seq++}`, ...data };
          nodes.push(created);
          return created;
        },
      ),
    },
  };

  return { prisma, kinds, nodes };
}

describe('seedRecipeTaxonomy（仅空库初始化，避免部署恢复已删节点）', () => {
  it('数据库已有分类或节点时，默认跳过灌入，不恢复运营已删除的节点（如龙利鱼、换季敏感期）', async () => {
    const { prisma, kinds, nodes } = createInMemoryTaxonomyPrisma({
      kinds: [{ id: 'k-protein', code: 'MAIN_PROTEIN', name: '主蛋白', sort: 10 }],
      nodes: [
        {
          id: 'n-fish',
          kindId: 'k-protein',
          parentId: null,
          name: '鱼类',
          definition: '来自鱼',
          sort: 30,
        },
        {
          id: 'n-cod',
          kindId: 'k-protein',
          parentId: 'n-fish',
          name: '鳕鱼',
          definition: '主蛋白是鳕鱼',
          sort: 20,
        },
      ],
    });

    const summary = await seedRecipeTaxonomy(prisma as any, { apply: true });

    expect(summary.skippedAlreadyInitialized).toBe(true);
    expect(summary.kinds.created).toBe(0);
    expect(summary.nodes.created).toBe(0);
    expect(prisma.recipeTaxonomyKind.create).not.toHaveBeenCalled();
    expect(prisma.recipeTaxonomyNode.create).not.toHaveBeenCalled();
    expect(kinds).toHaveLength(1);
    expect(nodes.map((n) => n.name)).toEqual(['鱼类', '鳕鱼']);
  });

  it('数据库完全为空时，正常灌入全部 4 个分类和 77 个初始节点', async () => {
    const { prisma, kinds, nodes } = createInMemoryTaxonomyPrisma();

    const summary = await seedRecipeTaxonomy(prisma as any, { apply: true });

    expect(summary.skippedAlreadyInitialized).toBe(false);
    expect(summary.kinds.created).toBe(TAXONOMY_KIND_CODES.length);
    expect(summary.nodes.created).toBe(flattenTaxonomySeed().length);
    expect(kinds).toHaveLength(TAXONOMY_KIND_CODES.length);
    expect(nodes).toHaveLength(flattenTaxonomySeed().length);
  });
});
