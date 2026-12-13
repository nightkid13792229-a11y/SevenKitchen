import { KnowledgeCatalogService } from '../../../src/application/knowledge-v3/knowledge-catalog.service';
import { KnowledgeFindService } from '../../../src/application/knowledge-v3/knowledge-find.service';
import { KnowledgeGatewayService } from '../../../src/application/knowledge-v3/knowledge-gateway.service';
import { KnowledgeReadService } from '../../../src/application/knowledge-v3/knowledge-read.service';
import { KnowledgeToolError } from '../../../src/application/knowledge-v3/knowledge-v3.errors';
import { PrismaService } from '../../../src/infrastructure/prisma.service';

/**
 * `kb_catalog`：找书（list）+ 单本文档目录（get）。
 *
 * Prisma 全 mock；只验证服务自己的行为：字段映射、where 透传、
 * `{ sources: [source], toc }` 形状、缺失文档的错误码、目录按 orderIndex 排序。
 */

const sourceRow = {
  id: 'doc-1',
  collection: 'SACN5',
  title: 'SACN5 2017',
  publisher: null,
  version: null,
  publishedYear: null,
  status: 'current',
  license: null,
  checksum: 'a'.repeat(64),
  archivePath: 'archive/sacn5.pdf',
  pageCount: 2,
  hasTextLayer: true,
  createdAt: new Date('2026-11-11T00:00:00Z'),
  updatedAt: new Date('2026-11-11T00:00:00Z'),
};

const summary = {
  id: 'doc-1',
  collection: 'SACN5',
  title: 'SACN5 2017',
  publisher: null,
  version: null,
  publishedYear: null,
  status: 'current',
  license: null,
  pageCount: 2,
  hasTextLayer: true,
};

const tocRows = [
  {
    id: 't2',
    sourceId: 'doc-1',
    title: 'Chapter 2',
    level: 1,
    pageFrom: 2,
    pageTo: 2,
    orderIndex: 2,
  },
  {
    id: 't1',
    sourceId: 'doc-1',
    title: '全文',
    level: 1,
    pageFrom: 1,
    pageTo: 2,
    orderIndex: 1,
  },
];

describe('knowledge v3 catalog service', () => {
  const findMany = jest.fn();
  const findUnique = jest.fn();
  const prisma = { kbSource: { findMany, findUnique } };
  let service: KnowledgeCatalogService;

  beforeEach(() => {
    jest.resetAllMocks();
    findMany.mockResolvedValue([sourceRow]);
    findUnique.mockResolvedValue({ ...sourceRow, toc: tocRows });
    service = new KnowledgeCatalogService(prisma as unknown as PrismaService);
  });

  it('lists sources as summaries', async () => {
    const result = await service.list();

    expect(result).toEqual([summary]);
  });

  it('filters the list by collection', async () => {
    await service.list('SACN5');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { collection: 'SACN5' },
        orderBy: [{ collection: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('lists everything when no collection is given', async () => {
    await service.list();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: undefined }),
    );
  });

  it('returns a single source plus its toc', async () => {
    const result = await service.get('doc-1');

    expect(result).toEqual({
      sources: [summary],
      toc: [
        { id: 't1', title: '全文', level: 1, pageFrom: 1, pageTo: 2 },
        { id: 't2', title: 'Chapter 2', level: 1, pageFrom: 2, pageTo: 2 },
      ],
    });
  });

  it('sorts toc entries by orderIndex', async () => {
    const result = await service.get('doc-1');

    expect(result.toc!.map((entry) => entry.id)).toEqual(['t1', 't2']);
    expect(result.toc!.map((entry) => entry.pageFrom)).toEqual([1, 2]);
  });

  it('throws SOURCE_NOT_FOUND for a missing document', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.get('missing')).rejects.toMatchObject({
      code: 'SOURCE_NOT_FOUND',
      message: expect.stringContaining('SOURCE_NOT_FOUND'),
    });
    await expect(service.get('missing')).rejects.toBeInstanceOf(
      KnowledgeToolError,
    );
  });

  describe('toc safety cap (>100 entries)', () => {
    it('prefers level <= 2 entries and caps at 100 with truncation metadata', async () => {
      const bloatedToc = [
        ...Array.from({ length: 70 }, (_, idx) => ({
          id: `h-${idx + 1}`,
          sourceId: 'doc-1',
          title: `Section ${idx + 1}`,
          level: idx % 2 === 0 ? 1 : 2,
          pageFrom: idx + 1,
          pageTo: idx + 1,
          orderIndex: idx * 2 + 1,
        })),
        ...Array.from({ length: 60 }, (_, idx) => ({
          id: `d-${idx + 1}`,
          sourceId: 'doc-1',
          title: `Deep item ${idx + 1}`,
          level: 3,
          pageFrom: idx + 1,
          pageTo: idx + 1,
          orderIndex: idx * 2 + 2,
        })),
      ];
      findUnique.mockResolvedValue({ ...sourceRow, toc: bloatedToc });

      const result = await service.get('doc-1');

      expect(result.toc).toHaveLength(70);
      expect(result.toc?.every((item) => item.level <= 2)).toBe(true);
      expect(result.tocTruncated).toBe(true);
      expect(result.tocTotalCount).toBe(130);
      expect(result.tocNotice).toContain('130');
    });

    it('truncates to 100 entries when level <= 2 entries alone exceed 100', async () => {
      const bloatedLevel12 = Array.from({ length: 125 }, (_, idx) => ({
        id: `s-${idx + 1}`,
        sourceId: 'doc-1',
        title: `Heading ${idx + 1}`,
        level: idx % 3 === 0 ? 1 : 2,
        pageFrom: 1,
        pageTo: 2,
        orderIndex: idx + 1,
      }));
      findUnique.mockResolvedValue({ ...sourceRow, toc: bloatedLevel12 });

      const result = await service.get('doc-1');

      expect(result.toc).toHaveLength(100);
      expect(result.toc?.[0].id).toBe('s-1');
      expect(result.toc?.[99].id).toBe('s-100');
      expect(result.tocTruncated).toBe(true);
      expect(result.tocTotalCount).toBe(125);
    });

    it('falls back to first 100 entries when all entries have level > 2', async () => {
      const allLevel3 = Array.from({ length: 110 }, (_, idx) => ({
        id: `l3-${idx + 1}`,
        sourceId: 'doc-1',
        title: `Subitem ${idx + 1}`,
        level: 3,
        pageFrom: 1,
        pageTo: 2,
        orderIndex: idx + 1,
      }));
      findUnique.mockResolvedValue({ ...sourceRow, toc: allLevel3 });

      const result = await service.get('doc-1');

      expect(result.toc).toHaveLength(100);
      expect(result.tocTruncated).toBe(true);
      expect(result.tocTotalCount).toBe(110);
    });
  });

  describe('topic-chapter-map routing & compact default kb_catalog', () => {
    function buildGateway() {
      const cat = new KnowledgeCatalogService({
        kbSource: {
          findMany: jest.fn().mockResolvedValue([
            {
              ...sourceRow,
              id: 'sacn5-32',
              collection: 'SACN5',
              title: 'SACN5 第32章 皮肤与毛发疾病',
              archivePath: 'sacn5/chapters/SACN5_32.pdf',
            },
            {
              ...sourceRow,
              id: 'sacn5-37',
              collection: 'SACN5',
              title: 'SACN5 第37章 慢性肾病',
              archivePath: 'sacn5/chapters/SACN5_37.pdf',
            },
          ]),
          findUnique: jest.fn(),
        },
      } as unknown as PrismaService);
      return new KnowledgeGatewayService(
        cat,
        { find: jest.fn() } as unknown as KnowledgeFindService,
        { read: jest.fn() } as unknown as KnowledgeReadService,
      );
    }

    it('returns topicRoutes and collection summaries without dumping all sources on bare kb_catalog({})', async () => {
      const gateway = buildGateway();
      const result = await gateway.catalog({});
      expect(result.sources).toEqual([]);
      expect(result.collections?.length).toBeGreaterThan(0);
      expect(result.topicRoutes?.length).toBeGreaterThan(0);
    });

    it('filters topicRoutes by Chinese or English topic keyword and resolves documentId', async () => {
      const gateway = buildGateway();
      const zhResult = await gateway.catalog({ topic: '皮肤' });
      expect(zhResult.sources).toEqual([]);
      expect(zhResult.topicRoutes?.some((r) => r.location.includes('第32章'))).toBe(true);
      const ch32 = zhResult.topicRoutes?.find((r) => r.location.includes('第32章'));
      expect(ch32?.documentId).toBe('sacn5-32');

      const enResult = await gateway.catalog({ topic: 'skin' });
      expect(enResult.topicRoutes?.some((r) => r.location.includes('第32章'))).toBe(true);
    });

    it('still returns full sources when collection or listAll=true is specified', async () => {
      const gateway = buildGateway();
      const allResult = await gateway.catalog({ listAll: true });
      expect(allResult.sources.length).toBe(2);

      const colResult = await gateway.catalog({ collection: 'SACN5' });
      expect(colResult.sources.length).toBe(2);
    });
  });
});
