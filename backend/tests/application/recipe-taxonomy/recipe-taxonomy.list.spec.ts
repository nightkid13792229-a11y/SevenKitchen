import { RecipeTaxonomyService } from 'src/application/recipe-taxonomy/recipe-taxonomy.service';

const kinds = [
  { id: 'k-protein', code: 'MAIN_PROTEIN', name: '主蛋白', sort: 10 },
  { id: 'k-health', code: 'HEALTH_NEED', name: '健康需求', sort: 20 },
  { id: 'k-scenario', code: 'SCENARIO', name: '场景', sort: 30 },
  { id: 'k-season', code: 'SEASON', name: '季节', sort: 40 },
  { id: 'k-process', code: 'PROCESS', name: '工艺形态', sort: 50 },
];

function seriesRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 's1',
    name: '三文鱼 · 南瓜糙米',
    businessStatus: 'PUBLIC',
    updatedAt: new Date('2026-10-20T10:00:00Z'),
    taxonomyLinks: [],
    ...overrides,
  };
}

function linkRow(
  nodeId: string,
  name: string,
  kindId: string,
  status = 'ACTIVE',
) {
  const kind = kinds.find((item) => item.id === kindId)!;
  return {
    nodeId,
    kindId,
    node: { id: nodeId, name, kindId, status, kind },
  };
}

function createService(options: {
  rows?: any[];
  childNodes?: unknown[];
}) {
  const linkNodes = (options.rows ?? []).flatMap((row) =>
    (row.taxonomyLinks ?? []).map((link: any) => link.node),
  );
  const prisma = {
    recipeTaxonomyKind: {
      findMany: jest.fn().mockResolvedValue(kinds),
    },
    recipeTaxonomyNode: {
      findMany: jest.fn(async ({ where }: any) => {
        if (where?.parentId) return options.childNodes ?? [];
        const ids: string[] = where?.id?.in ?? [];
        return linkNodes.filter((node: any) => ids.includes(node.id));
      }),
    },
    recipeSeries: {
      findMany: jest.fn().mockResolvedValue(options.rows ?? []),
      count: jest.fn().mockResolvedValue((options.rows ?? []).length),
    },
  };
  return { prisma, service: new RecipeTaxonomyService(prisma as never) };
}

describe('RecipeTaxonomyService.listSeries', () => {
  it('未归类：查询条件是「一条归属都没有」，五个分类全部出现在 missingKindCodes', async () => {
    const { prisma, service } = createService({ rows: [seriesRow()] });

    const result = await service.listSeries({ unclassified: true });

    expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          customerDogId: null,
          designMode: undefined,
          businessStatus: { not: 'PRIVATE_CUSTOM' },
          taxonomyLinks: { none: {} },
        },
      }),
    );
    expect(result.items[0].missingKindCodes).toEqual([
      'MAIN_PROTEIN',
      'HEALTH_NEED',
      'SCENARIO',
      'SEASON',
      'PROCESS',
    ]);
  });

  it('已归部分分类时，其余分类出现在 missingKindCodes，且顺序按分类排序', async () => {
    const { service } = createService({
      rows: [
        seriesRow({
          taxonomyLinks: [linkRow('n-salmon', '三文鱼', 'k-protein')],
        }),
      ],
    });

    const result = await service.listSeries({ nodeId: 'n-salmon' });

    expect(result.items[0].links).toEqual([
      {
        kindId: 'k-protein',
        kindCode: 'MAIN_PROTEIN',
        kindName: '主蛋白',
        nodeId: 'n-salmon',
        nodeName: '三文鱼',
      },
    ]);
    expect(result.items[0].missingKindCodes).toEqual([
      'HEALTH_NEED',
      'SCENARIO',
      'SEASON',
      'PROCESS',
    ]);
  });

  it('查父节点时，条件里同时包含自己和子节点', async () => {
    const { prisma, service } = createService({
      rows: [seriesRow()],
      childNodes: [{ id: 'n-salmon' }, { id: 'n-cod' }],
    });

    await service.listSeries({ nodeId: 'n-fish' });

    expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          customerDogId: null,
          designMode: undefined,
          businessStatus: { not: 'PRIVATE_CUSTOM' },
          taxonomyLinks: {
            some: { nodeId: { in: ['n-fish', 'n-salmon', 'n-cod'] } },
          },
        },
      }),
    );
  });

  it('节点停用后，归属仍然返回节点名', async () => {
    const { service } = createService({
      rows: [
        seriesRow({
          taxonomyLinks: [
            linkRow('n-cod', '鳕鱼', 'k-protein', 'DISABLED'),
          ],
        }),
      ],
    });

    const result = await service.listSeries({ nodeId: 'n-cod' });
    expect(result.items[0].links[0].nodeName).toBe('鳕鱼');
  });

  it('默认排除顾客狗绑定的系列：顾客自己设计的草稿不能被当成产品线', async () => {
    const { prisma, service } = createService({ rows: [seriesRow()] });
    await service.listSeries({});
    expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ customerDogId: null }),
      }),
    );
  });

  it('默认排除定制与订单设计：范围写进查询条件', async () => {
    const { prisma, service } = createService({ rows: [seriesRow()] });

    await service.listSeries({});

    expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          customerDogId: null,
          designMode: undefined,
          businessStatus: { not: 'PRIVATE_CUSTOM' },
        },
      }),
    );
  });

  it('显式传状态时覆盖默认范围，定制可以单独查看', async () => {
    const { prisma, service } = createService({ rows: [seriesRow()] });

    await service.listSeries({ businessStatus: 'PRIVATE_CUSTOM', designMode: 'CATALOG' });

    expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          customerDogId: null,
          designMode: 'CATALOG',
          businessStatus: 'PRIVATE_CUSTOM',
        },
      }),
    );
  });

  it('关键词走 name 模糊匹配，并按上架优先与首版时间倒序分页', async () => {
    const rows = [
      seriesRow({
        id: 'draft-new',
        name: '三文鱼草稿新',
        businessStatus: 'DRAFT',
        createdAt: new Date('2026-12-29T00:00:00Z'),
        updatedAt: new Date('2026-12-30T00:00:00Z'),
      }),
      seriesRow({
        id: 'pub-old',
        name: '三文鱼上架旧',
        businessStatus: 'PUBLIC',
        firstPublishedAt: new Date('2026-02-01T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-12-31T00:00:00Z'),
      }),
      seriesRow({
        id: 'pub-new',
        name: '三文鱼上架新',
        businessStatus: 'PUBLIC',
        firstPublishedAt: new Date('2026-11-08T00:00:00Z'),
        createdAt: new Date('2026-10-14T00:00:00Z'),
        updatedAt: new Date('2026-11-08T00:00:00Z'),
      }),
    ];
    const { prisma, service } = createService({ rows });

    const page1 = await service.listSeries({ keyword: '三文鱼', page: 1, pageSize: 2 });
    const page2 = await service.listSeries({ keyword: '三文鱼', page: 2, pageSize: 2 });

    expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          customerDogId: null,
          designMode: undefined,
          businessStatus: { not: 'PRIVATE_CUSTOM' },
          name: { contains: '三文鱼', mode: 'insensitive' },
        },
      }),
    );
    expect(page1.total).toBe(3);
    expect(page1.items.map((item) => item.id)).toEqual(['pub-new', 'pub-old']);
    expect(page2.items.map((item) => item.id)).toEqual(['draft-new']);
  });

  it('返回总数与系列基础信息', async () => {
    const { service } = createService({ rows: [seriesRow()] });
    const result = await service.listSeries({});
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({
      id: 's1',
      name: '三文鱼 · 南瓜糙米',
      businessStatus: 'PUBLIC',
      updatedAt: '2026-10-20T10:00:00.000Z',
    });
  });

  it('归类草稿优先于线上值展示，并标出待发布', async () => {
    const { prisma, service } = createService({
      rows: [
        seriesRow({
          taxonomyLinks: [linkRow('n-salmon', '三文鱼', 'k-protein')],
          releaseDraft: {
            taxonomy: [{ kindId: 'k-health', nodeId: 'n-soft' }],
            touched: ['taxonomy'],
          },
        }),
      ],
    });
    // 草稿里的节点不在 taxonomyLinks 里，需要能按 id 查回来
    prisma.recipeTaxonomyNode.findMany.mockResolvedValueOnce([
      {
        id: 'n-soft',
        name: '软便',
        kindId: 'k-health',
        kind: kinds.find((kind) => kind.id === 'k-health'),
      },
    ]);

    const result = await service.listSeries({});

    expect(result.items[0].hasDraftTaxonomy).toBe(true);
    expect(result.items[0].links.map((link) => link.nodeId)).toEqual([
      'n-soft',
    ]);
  });
});
