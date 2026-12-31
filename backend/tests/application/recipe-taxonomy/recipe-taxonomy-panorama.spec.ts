import { BadRequestException } from '@nestjs/common';
import { RecipeTaxonomyService } from '../../../src/application/recipe-taxonomy/recipe-taxonomy.service';
import { RecipeCatalogPort } from '../../../src/application/recipe-designer/catalog-port';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

const kinds = [
  { id: 'k-protein', code: 'MAIN_PROTEIN', name: '主蛋白', sort: 10 },
  { id: 'k-health', code: 'HEALTH_NEED', name: '健康需求', sort: 20 },
  { id: 'k-scenario', code: 'SCENARIO', name: '场景', sort: 30 },
  { id: 'k-process', code: 'PROCESS', name: '工艺形态', sort: 50 },
];

const nodes = [
  {
    id: 'n-fish-parent',
    kindId: 'k-protein',
    parentId: null,
    name: '鱼类',
    definition: '海鱼淡水鱼',
    sort: 10,
    status: 'ACTIVE',
    kind: kinds[0],
    parent: null,
  },
  {
    id: 'n-cod',
    kindId: 'k-protein',
    parentId: 'n-fish-parent',
    name: '鳕鱼',
    definition: '低敏白肉鱼',
    sort: 11,
    status: 'ACTIVE',
    kind: kinds[0],
    parent: { name: '鱼类' },
  },
  {
    id: 'n-salmon',
    kindId: 'k-protein',
    parentId: 'n-fish-parent',
    name: '三文鱼',
    definition: '富含欧米伽3',
    sort: 12,
    status: 'ACTIVE',
    kind: kinds[0],
    parent: { name: '鱼类' },
  },
  {
    id: 'n-low-fat',
    kindId: 'k-health',
    parentId: null,
    name: '低脂管理',
    definition: '脂肪受限配方',
    sort: 20,
    status: 'ACTIVE',
    kind: kinds[1],
    parent: null,
  },
  {
    id: 'n-daily',
    kindId: 'k-scenario',
    parentId: null,
    name: '日常主食',
    definition: '全价日常主食',
    sort: 30,
    status: 'ACTIVE',
    kind: kinds[2],
    parent: null,
  },
  {
    id: 'n-steamed',
    kindId: 'k-process',
    parentId: null,
    name: '蒸煮鲜食',
    definition: '低温蒸煮工艺',
    sort: 50,
    status: 'ACTIVE',
    kind: kinds[3],
    parent: null,
  },
  {
    id: 'n-baked',
    kindId: 'k-process',
    parentId: null,
    name: '低温烘焙',
    definition: '低温慢烘',
    sort: 51,
    status: 'ACTIVE',
    kind: kinds[3],
    parent: null,
  },
];

describe('RecipeTaxonomy Panorama, Draft Direct-Write & Effective Shelf Context', () => {
  describe('replaceSeriesLinks draft vs public split', () => {
    function buildTaxonomyService(seriesOverride: Record<string, unknown>) {
      const prisma: any = {
        recipeTaxonomyNode: {
          findMany: jest.fn(async ({ where }: any) =>
            nodes.filter((n) => where.id.in.includes(n.id)),
          ),
          count: jest.fn().mockResolvedValue(0),
        },
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue({
            id: 's-1',
            name: '鳕鱼低敏系列',
            status: 'ACTIVE',
            deletedAt: null,
            designMode: 'CATALOG',
            businessStatus: 'DRAFT',
            coverImageUrl: null,
            coverTitle: null,
            sellingPoint: null,
            targetHealthTags: [],
            releaseDraft: null,
            releaseDraftUpdatedAt: null,
            ...seriesOverride,
          }),
          update: jest.fn(async ({ data }: any) => data),
          updateMany: jest.fn(async ({ data }: any) => ({ count: 1, data })),
        },
        recipeSeriesCoverBadge: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        recipeHealthTag: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        recipeSeriesTaxonomy: {
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          createMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
      };
      return { prisma, service: new RecipeTaxonomyService(prisma) };
    }

    it('writes directly to recipe_series_taxonomy and clears stale releaseDraft.taxonomy for DRAFT CATALOG series', async () => {
      const { prisma, service } = buildTaxonomyService({
        businessStatus: 'DRAFT',
        releaseDraft: {
          name: '鳕鱼低敏系列',
          taxonomy: [{ kindId: 'k-protein', nodeId: 'n-salmon' }],
          touched: ['taxonomy'],
        },
        releaseDraftUpdatedAt: new Date('2026-12-08T00:00:00Z'),
      });

      await service.replaceSeriesLinks('s-1', ['n-cod'], 'staff-1');

      expect(prisma.recipeSeriesTaxonomy.createMany).toHaveBeenCalledWith({
        data: [
          {
            seriesId: 's-1',
            kindId: 'k-protein',
            nodeId: 'n-cod',
            createdBy: 'staff-1',
          },
        ],
      });
      // Stale releaseDraft taxonomy should be cleared
      expect(prisma.recipeSeries.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            releaseDraftUpdatedAt: null,
          }),
        }),
      );
    });

    it('preserves other dirty releaseDraft fields while stripping taxonomy on DRAFT series, and batchClassify splits DRAFT vs PUBLIC', async () => {
      const { prisma, service } = buildTaxonomyService({
        businessStatus: 'DRAFT',
        releaseDraft: {
          name: '新改系列名',
          taxonomy: [{ kindId: 'k-protein', nodeId: 'n-salmon' }],
          touched: ['name', 'taxonomy'],
        },
        releaseDraftUpdatedAt: new Date('2026-12-08T00:00:00Z'),
      });
      prisma.recipeSeriesTaxonomy.findMany.mockResolvedValue([
        { kindId: 'k-protein', nodeId: 'n-cod' },
      ]);

      await service.replaceSeriesLinks('s-1', ['n-cod'], 'staff-1');
      const updateCall = prisma.recipeSeries.updateMany.mock.calls[0][0];
      expect(updateCall.data.releaseDraft.name).toBe('新改系列名');
      expect(updateCall.data.releaseDraft.touched).toEqual(['name']);
      expect(updateCall.data.releaseDraft.taxonomy).toEqual([
        { kindId: 'k-protein', nodeId: 'n-cod' },
      ]);

      // batchClassify mixed DRAFT + PUBLIC
      prisma.recipeSeries.findMany = jest.fn().mockResolvedValue([
        {
          id: 's-draft',
          name: '草稿系列',
          status: 'ACTIVE',
          businessStatus: 'DRAFT',
          deletedAt: null,
          designMode: 'CATALOG',
          coverImageUrl: null,
          coverTitle: null,
          sellingPoint: null,
          targetHealthTags: [],
          releaseDraft: null,
          releaseDraftUpdatedAt: null,
        },
        {
          id: 's-pub',
          name: '已上架系列',
          status: 'ACTIVE',
          businessStatus: 'PUBLIC',
          deletedAt: null,
          designMode: 'CATALOG',
          coverImageUrl: null,
          coverTitle: null,
          sellingPoint: null,
          targetHealthTags: [],
          releaseDraft: null,
          releaseDraftUpdatedAt: null,
        },
      ]);
      prisma.recipeSeriesTaxonomy.createMany.mockClear();
      prisma.recipeSeries.updateMany.mockClear();

      await service.batchClassify(['s-draft', 's-pub'], ['n-cod'], 'staff-1');

      expect(prisma.recipeSeriesTaxonomy.createMany).toHaveBeenCalledWith({
        data: [
          {
            seriesId: 's-draft',
            kindId: 'k-protein',
            nodeId: 'n-cod',
            createdBy: 'staff-1',
          },
        ],
      });
      expect(prisma.recipeSeries.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.recipeSeries.updateMany.mock.calls[0][0].where.id).toBe('s-pub');
    });

    it('keeps staging taxonomy in releaseDraft for PUBLIC CATALOG series without touching live recipe_series_taxonomy', async () => {
      const { prisma, service } = buildTaxonomyService({
        businessStatus: 'PUBLIC',
        releaseDraft: null,
        releaseDraftUpdatedAt: null,
      });

      await service.replaceSeriesLinks('s-1', ['n-cod'], 'staff-1');

      expect(prisma.recipeSeriesTaxonomy.createMany).not.toHaveBeenCalled();
      expect(prisma.recipeSeriesTaxonomy.deleteMany).not.toHaveBeenCalled();
      expect(prisma.recipeSeries.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            releaseDraft: expect.objectContaining({
              taxonomy: [{ kindId: 'k-protein', nodeId: 'n-cod' }],
            }),
          }),
        }),
      );
    });
  });

  describe('getPanorama()', () => {
    it('counts each series once, restricts coverage to PUBLIC only, tracks draftCount & hasDraftTaxonomy', async () => {
      const prisma: any = {
        recipeTaxonomyKind: {
          findMany: jest.fn().mockResolvedValue(kinds),
        },
        recipeTaxonomyNode: {
          findMany: jest.fn().mockResolvedValue(nodes),
        },
        recipeSeries: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 's-pub-1',
              name: '三文鱼日常',
              businessStatus: 'PUBLIC',
              releaseDraft: {
                taxonomy: [
                  { kindId: 'k-protein', nodeId: 'n-cod' },
                  { kindId: 'k-scenario', nodeId: 'n-daily' },
                ],
                touched: ['taxonomy'],
              },
              taxonomyLinks: [
                { kindId: 'k-protein', nodeId: 'n-salmon' },
                { kindId: 'k-scenario', nodeId: 'n-daily' },
              ],
            },
            {
              id: 's-draft-1',
              name: '鳕鱼研发中',
              businessStatus: 'DRAFT',
              releaseDraft: null,
              taxonomyLinks: [
                { kindId: 'k-protein', nodeId: 'n-cod' },
              ],
            },
            {
              id: 's-pub-unclassified',
              name: '老款未分类',
              businessStatus: 'PUBLIC',
              releaseDraft: null,
              taxonomyLinks: [],
            },
            {
              id: 's-draft-unclassified',
              name: '草稿未分类',
              businessStatus: 'DRAFT',
              releaseDraft: null,
              taxonomyLinks: [],
            },
          ]),
        },
        recipe: {
          findMany: jest.fn().mockResolvedValue([
            {
              seriesId: 's-pub-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              updatedAt: new Date(),
              items: [
                {
                  exampleWeight: 500,
                  ratioPercent: 50,
                  ingredient: { name: '三文鱼肉', type: 'FOOD' },
                  nutritionFood: { name: '三文鱼', displayNameZh: '三文鱼', category: 'FISH' },
                },
              ],
            },
            // Same series has a second life stage — must NOT double-count series
            {
              seriesId: 's-pub-1',
              seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
              updatedAt: new Date(),
              items: [
                {
                  exampleWeight: 500,
                  ratioPercent: 50,
                  ingredient: { name: '三文鱼肉', type: 'FOOD' },
                  nutritionFood: { name: '三文鱼', displayNameZh: '三文鱼', category: 'FISH' },
                },
              ],
            },
          ]),
        },
        designRecipe: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      const service = new RecipeTaxonomyService(prisma);
      const panorama = await service.getPanorama();

      expect(panorama.summary).toEqual({
        publishedSeriesTotal: 2,
        draftSeriesTotal: 2,
        unclassifiedPublishedCount: 1,
        unclassifiedDraftCount: 1,
      });

      const proteinKind = panorama.kinds.find((k: any) => k.code === 'MAIN_PROTEIN');
      expect(proteinKind).toBeDefined();
      // Leaf nodes under MAIN_PROTEIN: n-cod, n-salmon (2 leaves; n-fish-parent is parent)
      expect(proteinKind!.totalLeafCount).toBe(2);
      // Only n-salmon has a PUBLIC series; n-cod only has a DRAFT series -> coveredLeafCount = 1
      expect(proteinKind!.coveredLeafCount).toBe(1);

      const codNode = proteinKind!.nodes.find((n: any) => n.id === 'n-cod');
      expect(codNode).toMatchObject({
        isLeaf: true,
        publishedCount: 0,
        draftCount: 1,
      });
      const salmonNode = proteinKind!.nodes.find((n: any) => n.id === 'n-salmon');
      expect(salmonNode).toMatchObject({
        isLeaf: true,
        publishedCount: 1,
        draftCount: 0,
      });
      const fishParent = proteinKind!.nodes.find((n: any) => n.id === 'n-fish-parent');
      expect(fishParent).toMatchObject({
        isLeaf: false,
        publishedCount: 1,
        draftCount: 1,
      });

      const pubRow = panorama.series.find((s: any) => s.seriesId === 's-pub-1');
      expect(pubRow).toMatchObject({
        seriesId: 's-pub-1',
        businessStatus: 'PUBLIC',
        nodeIdsByKind: {
          MAIN_PROTEIN: 'n-salmon',
          SCENARIO: 'n-daily',
        },
        hasDraftTaxonomy: true,
        mainProteins: expect.arrayContaining(['三文鱼']),
      });

      const draftRow = panorama.series.find((s: any) => s.seriesId === 's-draft-1');
      expect(draftRow).toMatchObject({
        seriesId: 's-draft-1',
        businessStatus: 'DRAFT',
        nodeIdsByKind: { MAIN_PROTEIN: 'n-cod' },
        hasDraftTaxonomy: false,
      });
    });
  });

  describe('createSeries with taxonomyNodeIds', () => {
    function buildDesignerServiceForCreate(options?: { withSteamedNode?: boolean }) {
      const txMock: any = {
        recipeSeries: {
          create: jest.fn().mockResolvedValue({
            id: 'series-new',
            name: '新食谱·鳕鱼·日常',
            status: 'ACTIVE',
            businessStatus: 'DRAFT',
            designMode: 'CATALOG',
            createdAt: new Date('2026-12-09T00:00:00Z'),
            updatedAt: new Date('2026-12-09T00:00:00Z'),
            requiredLifeStages: [],
            targetHealthTags: [],
          }),
        },
        designRecipe: {
          findFirst: jest.fn().mockResolvedValue(null),
          aggregate: jest.fn().mockResolvedValue({ _max: { version: null } }),
          create: jest.fn().mockResolvedValue({
            id: 'draft-new',
            name: '新食谱·鳕鱼·日常',
            version: 1,
            status: 'DRAFT',
            fediafDogScenario: 'ADULT_MER_110',
            nutritionStandard: 'FEDIAF_2025',
            seriesId: 'series-new',
            seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
            applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
            targetHealthTags: [],
            items: [],
            updatedAt: new Date('2026-12-09T00:00:00Z'),
            createdAt: new Date('2026-12-09T00:00:00Z'),
          }),
        },
        recipeSeriesTaxonomy: {
          createMany: jest.fn().mockResolvedValue({ count: 3 }),
        },
      };

      const prisma: any = {
        user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
        dog: { findUnique: jest.fn().mockResolvedValue(null) },
        customRecipeOrder: { findFirst: jest.fn().mockResolvedValue(null) },
        recipeTaxonomyNode: {
          findMany: jest.fn(async ({ where }: any) =>
            nodes.filter((n) => where.id.in.includes(n.id)),
          ),
          findFirst: jest.fn().mockResolvedValue(
            options?.withSteamedNode === false
              ? null
              : nodes.find((n) => n.id === 'n-steamed'),
          ),
          count: jest.fn(async ({ where }: any) => {
            const ids: string[] = where?.parentId?.in ?? [];
            return ids.includes('n-fish-parent') ? 2 : 0;
          }),
        },
        recipeTaxonomyKind: {
          findUnique: jest.fn().mockResolvedValue(kinds[3]), // PROCESS
        },
        recipeDesignAgentSession: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        $transaction: jest.fn(async (cb: any) => cb(txMock)),
      };

      const service = new RecipeDesignerService(prisma, {} as any, {} as any);
      jest.spyOn(service as any, 'buildSeriesWorkbenchCard').mockReturnValue({
        id: 'series-new',
        name: '新食谱·鳕鱼·日常',
        defaultDraftId: 'draft-new',
      });
      return { prisma, txMock, service };
    }

    it('validates taxonomyNodeIds and links exact selected nodes inside transaction (no auto PROCESS node)', async () => {
      const { txMock, service } = buildDesignerServiceForCreate();

      await service.createSeries(
        {
          name: '新食谱·鳕鱼·日常',
          taxonomyNodeIds: ['n-cod', 'n-daily'],
        } as any,
        { userId: 'admin-1', role: 'ADMIN' },
      );

      const createArgs = txMock.recipeSeriesTaxonomy.createMany.mock.calls[0][0];
      expect(createArgs.data).toHaveLength(2);
      expect(createArgs.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            seriesId: 'series-new',
            kindId: 'k-protein',
            nodeId: 'n-cod',
          }),
          expect.objectContaining({
            seriesId: 'series-new',
            kindId: 'k-scenario',
            nodeId: 'n-daily',
          }),
        ]),
      );
    });

    it('rejects non-leaf parent node in taxonomyNodeIds before creating series', async () => {
      const { prisma, service } = buildDesignerServiceForCreate();

      await expect(
        service.createSeries(
          {
            name: '鱼类食谱',
            taxonomyNodeIds: ['n-fish-parent'],
          } as any,
          { userId: 'admin-1', role: 'ADMIN' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('RecipeCatalogPort.getSeriesShelfContext({ useEffectiveTaxonomy })', () => {
    it('reads releaseDraft.taxonomy for PUBLIC series when useEffectiveTaxonomy=true and reports hasHealthNeed', async () => {
      const prisma: any = {
        recipeSeriesTaxonomy: {
          findMany: jest.fn(async ({ where }: any) => {
            if (where?.seriesId === 's-pub') {
              return [
                {
                  kindId: 'k-protein',
                  nodeId: 'n-salmon',
                  node: nodes.find((n) => n.id === 'n-salmon'),
                },
              ];
            }
            return [];
          }),
        },
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue({
            id: 's-pub',
            businessStatus: 'PUBLIC',
            releaseDraft: {
              taxonomy: [
                { kindId: 'k-protein', nodeId: 'n-cod' },
                { kindId: 'k-health', nodeId: 'n-low-fat' },
              ],
              touched: ['taxonomy'],
            },
          }),
        },
        recipeTaxonomyNode: {
          findMany: jest.fn(async ({ where }: any) =>
            nodes.filter((n) => where.id.in.includes(n.id)),
          ),
        },
      };

      const port = new RecipeCatalogPort(prisma);

      // Default (live only): sees n-salmon, hasHealthNeed = false
      const liveContext = await port.getSeriesShelfContext('s-pub');
      expect(liveContext.hasHealthNeed).toBe(false);
      expect(liveContext.links.map((l) => l.nodeId)).toEqual(['n-salmon']);

      // Effective taxonomy: sees releaseDraft.taxonomy (n-cod + n-low-fat), hasHealthNeed = true
      const effectiveContext = await port.getSeriesShelfContext('s-pub', {
        useEffectiveTaxonomy: true,
      });
      expect(effectiveContext.hasHealthNeed).toBe(true);
      expect(effectiveContext.links.map((l) => l.nodeId)).toEqual([
        'n-cod',
        'n-low-fat',
      ]);

      // Effective taxonomy when releaseDraft explicitly cleared taxonomy to []
      prisma.recipeSeries.findUnique.mockResolvedValueOnce({
        id: 's-pub',
        businessStatus: 'PUBLIC',
        releaseDraft: {
          taxonomy: [],
          touched: ['taxonomy'],
        },
      });
      const clearedContext = await port.getSeriesShelfContext('s-pub', {
        useEffectiveTaxonomy: true,
      });
      expect(clearedContext.hasHealthNeed).toBe(false);
      expect(clearedContext.links).toEqual([]);
    });

    it('getPanorama hides active children whose parent node is disabled (not in ACTIVE list)', async () => {
      const prisma: any = {
        recipeTaxonomyKind: {
          findMany: jest.fn().mockResolvedValue([kinds[0]]),
        },
        recipeTaxonomyNode: {
          // 模拟父节点 n-fish-parent 被停用（未出现在 status=ACTIVE 查询结果中），但子节点仍为 ACTIVE
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'n-cod',
              kindId: 'k-protein',
              parentId: 'n-fish-parent',
              name: '鳕鱼',
              definition: '低敏白肉鱼',
              sort: 11,
            },
            {
              id: 'n-chicken',
              kindId: 'k-protein',
              parentId: null,
              name: '鸡',
              definition: '鸡肉',
              sort: 20,
            },
          ]),
        },
        recipeSeries: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      const service = new RecipeTaxonomyService(prisma);
      const panorama = await service.getPanorama();
      const proteinKind = panorama.kinds.find((k) => k.code === 'MAIN_PROTEIN')!;
      expect(proteinKind.nodes.map((n) => n.name)).toEqual(['鸡']);
      expect(proteinKind.totalLeafCount).toBe(1);
    });

    it('getPanorama sorts series with PUBLIC first, then DRAFT, each by effective first-version time descending', async () => {
      const prisma: any = {
        recipeTaxonomyKind: {
          findMany: jest.fn().mockResolvedValue([kinds[0]]),
        },
        recipeTaxonomyNode: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        recipeSeries: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'draft-new',
              name: '草稿新',
              businessStatus: 'DRAFT',
              releaseDraft: null,
              createdAt: new Date('2026-12-29T00:00:00Z'),
              updatedAt: new Date('2026-12-30T00:00:00Z'),
              recipes: [{ createdAt: new Date('2026-12-30T00:00:00Z') }],
              taxonomyLinks: [],
            },
            {
              id: 'pub-old',
              name: '上架旧',
              businessStatus: 'PUBLIC',
              releaseDraft: null,
              createdAt: new Date('2026-06-10T00:00:00Z'),
              updatedAt: new Date('2026-12-31T00:00:00Z'),
              recipes: [{ createdAt: new Date('2025-12-31T00:00:00Z') }],
              taxonomyLinks: [],
            },
            {
              id: 'draft-old',
              name: '草稿旧',
              businessStatus: 'DRAFT',
              releaseDraft: null,
              createdAt: new Date('2026-06-06T00:00:00Z'),
              updatedAt: new Date('2026-12-31T00:00:00Z'),
              recipes: [{ createdAt: new Date('2026-01-13T00:00:00Z') }],
              taxonomyLinks: [],
            },
            {
              id: 'pub-new',
              name: '上架新',
              businessStatus: 'PUBLIC',
              releaseDraft: null,
              createdAt: new Date('2026-10-14T00:00:00Z'),
              updatedAt: new Date('2026-11-08T00:00:00Z'),
              recipes: [{ createdAt: new Date('2026-10-14T01:00:00Z') }],
              taxonomyLinks: [],
            },
          ]),
        },
        designRecipe: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      const service = new RecipeTaxonomyService(prisma);
      const panorama = await service.getPanorama();
      expect(panorama.series.map((s) => s.seriesId)).toEqual([
        'pub-new',
        'pub-old',
        'draft-new',
        'draft-old',
      ]);
    });
  });
});
