/**
 * 需求分类（taxonomy）只读端口。
 *
 * 为什么单独一个端口：分类是"货架怎么摆"的信息，不属于当前这一份草稿，
 * 但"完善现有产品线"必须看得见它。所以单独给一个只读入口，不进 read_draft。
 *
 * 三层取数，每层有上限 —— 不做"一次全给"：
 *   1. 不带参数：有哪些分类、各自多少节点多少道
 *   2. 给 kind：这个分类下的节点，各自挂了几道
 *   3. 给 nodeId：这个节点下的食谱，最多 20 条
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/prisma.service';
import {
  buildSeriesReleaseLiveValues,
  parseSeriesReleaseDraft,
  resolveSeriesReleaseDraftApplied,
} from '../../../domain/recipe-designer/series-release-draft';
import {
  groupOrderNamingIngredients,
  toCommonNamingFoodName,
  type RecipeNamingFoodItem,
} from '../recipe-naming.service';

export interface TaxonomyOverview {
  kinds: Array<{
    code: string;
    name: string;
    nodeCount: number;
    seriesCount: number;
  }>;
}

export interface TaxonomyKindView {
  kind: { code: string; name: string };
  total: number;
  nodes: Array<{ id: string; path: string; seriesCount: number }>;
}

export interface TaxonomyMatchView {
  matches: Array<{ id: string; path: string }>;
}

export interface TaxonomyNodeSeriesEntry {
  seriesId: string;
  name: string;
  lifeStages: string[];
  status: string;
  healthTags: string[];
  mainProteins: string[];
  mainCarbs: string[];
  topIngredients: string[];
}

export interface TaxonomyNodeView {
  node: { id: string; path: string };
  total: number;
  series: TaxonomyNodeSeriesEntry[];
}

export interface SeriesShelfContext {
  links: Array<{
    kindId: string;
    kindCode: string;
    kindName: string;
    nodeId: string;
    nodePath: string;
  }>;
  hasHealthNeed: boolean;
  peersByNode: Array<{
    nodeId: string;
    nodePath: string;
    kindCode: string;
    kindName: string;
    total: number;
    peers: TaxonomyNodeSeriesEntry[];
  }>;
}

const STAGE_SUMMARY_PRIORITY = [
  'HIGH_ACTIVITY_ADULT',
  'PUPPY_14_WEEKS_PLUS',
  'LOW_ACTIVITY_ADULT_OR_SENIOR',
  'REPRODUCTION',
  'PUPPY_UNDER_14_WEEKS',
] as const;

export type SeriesIngredientSummary = {
  mainProteins: string[];
  mainCarbs: string[];
  topIngredients: string[];
};

const NODE_LIMIT = 60;
const SERIES_LIMIT = 20;

@Injectable()
export class RecipeCatalogPort {
  constructor(private readonly prisma: PrismaService) {}

  async read(input: {
    kind?: string;
    nodeId?: string;
    node?: string;
  }): Promise<
    TaxonomyOverview | TaxonomyKindView | TaxonomyMatchView | TaxonomyNodeView
  > {
    if (input.nodeId) {
      return this.readNode(input.nodeId);
    }
    if (input.node) {
      return this.readByName(input.node, input.kind);
    }
    if (input.kind) {
      return this.readKind(input.kind);
    }
    return this.readOverview();
  }

  private async readOverview(): Promise<TaxonomyOverview> {
    const [kinds, nodes, links] = await Promise.all([
      this.prisma.recipeTaxonomyKind.findMany({
        orderBy: { sort: 'asc' },
        select: { id: true, code: true, name: true },
      }),
      this.prisma.recipeTaxonomyNode.groupBy({
        by: ['kindId'],
        _count: { _all: true },
      }),
      this.prisma.recipeSeriesTaxonomy.groupBy({
        by: ['kindId'],
        _count: { _all: true },
      }),
    ]);

    const nodeCount = new Map(
      nodes.map((row) => [row.kindId, row._count._all]),
    );
    const linkCount = new Map(
      links.map((row) => [row.kindId, row._count._all]),
    );

    return {
      kinds: kinds.map((kind) => ({
        code: kind.code,
        name: kind.name,
        nodeCount: nodeCount.get(kind.id) ?? 0,
        seriesCount: linkCount.get(kind.id) ?? 0,
      })),
    };
  }

  /**
   * 按名字找节点。模型经常把节点名（「肾脏泌尿」）当 id 传，
   * 所以这里必须能吃名字；命中多条就让它挑，别报一个看不懂的错。
   */
  private async readByName(
    name: string,
    kindCode?: string,
  ): Promise<TaxonomyMatchView | TaxonomyNodeView> {
    const keyword = name.trim();
    if (!keyword) {
      throw new Error('node 不能为空');
    }
    const kind = kindCode
      ? await this.prisma.recipeTaxonomyKind.findUnique({
          where: { code: kindCode },
          select: { id: true },
        })
      : null;

    const nodes = await this.prisma.recipeTaxonomyNode.findMany({
      where: {
        status: 'ACTIVE',
        ...(kind ? { kindId: kind.id } : {}),
        OR: [
          { name: { contains: keyword } },
          { definition: { contains: keyword } },
        ],
      },
      take: 10,
      select: {
        id: true,
        name: true,
        parent: { select: { name: true } },
      },
    });

    if (nodes.length === 0) {
      throw new Error(
        `没有找到名字含「${keyword}」的分类节点。可以先不带参数看分类，或给 kind 看该分类下的节点。`,
      );
    }
    if (nodes.length === 1) {
      return this.readNode(nodes[0].id);
    }
    return {
      matches: nodes.map((node) => ({
        id: node.id,
        path: node.parent ? `${node.parent.name} / ${node.name}` : node.name,
      })),
    };
  }

  private async readKind(code: string): Promise<TaxonomyKindView> {
    const kind = await this.prisma.recipeTaxonomyKind.findUnique({
      where: { code },
      select: { id: true, code: true, name: true },
    });
    if (!kind) {
      throw new Error(`没有这个分类：${code}`);
    }

    const [nodes, links] = await Promise.all([
      this.prisma.recipeTaxonomyNode.findMany({
        where: { kindId: kind.id, status: 'ACTIVE' },
        orderBy: [{ parentId: 'asc' }, { sort: 'asc' }],
        select: { id: true, name: true, parentId: true },
        take: NODE_LIMIT,
      }),
      this.prisma.recipeSeriesTaxonomy.groupBy({
        by: ['nodeId'],
        where: { kindId: kind.id },
        _count: { _all: true },
      }),
    ]);

    const countByNode = new Map(
      links.map((row) => [row.nodeId, row._count._all]),
    );
    const nameById = new Map(nodes.map((row) => [row.id, row.name]));
    const pathOf = (id: string, parentId: string | null): string => {
      const name = nameById.get(id) ?? '';
      if (!parentId) return name;
      const parentName = nameById.get(parentId);
      return parentName ? `${parentName} / ${name}` : name;
    };

    return {
      kind: { code: kind.code, name: kind.name },
      total: nodes.length,
      nodes: nodes.map((node) => ({
        id: node.id,
        path: pathOf(node.id, node.parentId),
        seriesCount: countByNode.get(node.id) ?? 0,
      })),
    };
  }

  private async readNode(nodeId: string): Promise<TaxonomyNodeView> {
    const node = await this.prisma.recipeTaxonomyNode.findUnique({
      where: { id: nodeId },
      select: {
        id: true,
        name: true,
        parent: { select: { name: true } },
      },
    });
    if (!node) {
      throw new Error(`没有这个分类节点：${nodeId}`);
    }

    const [total, links] = await Promise.all([
      this.prisma.recipeSeriesTaxonomy.count({ where: { nodeId } }),
      this.prisma.recipeSeriesTaxonomy.findMany({
        where: { nodeId },
        take: SERIES_LIMIT,
        include: {
          series: {
            select: {
              id: true,
              name: true,
              businessStatus: true,
              requiredLifeStages: true,
              targetHealthTags: true,
            },
          },
        },
      }),
    ]);

    const seriesIds = links
      .map((link) => link.series?.id)
      .filter((id): id is string => Boolean(id));
    const ingredientMap = await this.loadSeriesIngredientSummaries(seriesIds);

    return {
      node: {
        id: node.id,
        path: node.parent ? `${node.parent.name} / ${node.name}` : node.name,
      },
      total,
      series: links.map((link) => {
        const sid = link.series.id ?? '';
        const ing = ingredientMap.get(sid);
        return {
          seriesId: sid,
          name: link.series.name,
          lifeStages: link.series.requiredLifeStages ?? [],
          status: String(link.series.businessStatus),
          healthTags: link.series.targetHealthTags ?? [],
          mainProteins: ing?.mainProteins ?? [],
          mainCarbs: ing?.mainCarbs ?? [],
          topIngredients: ing?.topIngredients ?? [],
        };
      }),
    };
  }

  /**
   * 读当前产品线系列所挂的需求分类及同分类下的货架竞品主蛋白/主碳水对照。
   * 供编辑页右侧「系列与定位信息」面板和 AI 对话复用。
   * - `useEffectiveTaxonomy = true`：已上架系列若在 `releaseDraft.taxonomy` 有未发布改动，优先读取生效分类，让编辑页 AI 与竞品面板立即可见。
   */
  async getSeriesShelfContext(
    seriesId: string,
    options?: { useEffectiveTaxonomy?: boolean },
  ): Promise<SeriesShelfContext> {
    const sid = String(seriesId ?? '').trim();
    if (
      !sid ||
      typeof this.prisma.recipeSeriesTaxonomy?.findMany !== 'function'
    ) {
      return { links: [], peersByNode: [], hasHealthNeed: false };
    }

    const ownLinks = await this.prisma.recipeSeriesTaxonomy.findMany({
      where: { seriesId: sid },
      include: {
        node: {
          select: {
            id: true,
            name: true,
            parent: { select: { name: true } },
            kind: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });

    let links = ownLinks
      .filter((link) => Boolean(link.node && link.node.kind))
      .map((link) => ({
        kindId: link.node.kind.id,
        kindCode: link.node.kind.code,
        kindName: link.node.kind.name,
        nodeId: link.node.id,
        nodePath: link.node.parent
          ? `${link.node.parent.name} / ${link.node.name}`
          : link.node.name,
      }));

    if (
      options?.useEffectiveTaxonomy &&
      typeof this.prisma.recipeSeries?.findUnique === 'function'
    ) {
      const seriesRow = await this.prisma.recipeSeries.findUnique({
        where: { id: sid },
        select: { businessStatus: true, releaseDraft: true },
      });
      if (seriesRow?.businessStatus === 'PUBLIC' && seriesRow.releaseDraft) {
        const parsedDraft = parseSeriesReleaseDraft(seriesRow.releaseDraft);
        const liveDraftLinks = links.map((link) => ({
          kindId: link.kindId,
          nodeId: link.nodeId,
        }));
        const resolved = resolveSeriesReleaseDraftApplied(
          parsedDraft,
          buildSeriesReleaseLiveValues({ taxonomy: liveDraftLinks }),
        );
        if (resolved.fields.includes('taxonomy')) {
          const effectiveNodeIds = resolved.applied.taxonomy.map(
            (item) => item.nodeId,
          );
          if (effectiveNodeIds.length === 0) {
            links = [];
          } else if (
            typeof this.prisma.recipeTaxonomyNode?.findMany === 'function'
          ) {
            const effectiveNodes =
              await this.prisma.recipeTaxonomyNode.findMany({
                where: { id: { in: effectiveNodeIds } },
                select: {
                  id: true,
                  name: true,
                  parent: { select: { name: true } },
                  kind: { select: { id: true, code: true, name: true } },
                },
              });
            const nodeById = new Map(
              effectiveNodes.map((node) => [node.id, node]),
            );
            links = resolved.applied.taxonomy
              .map((item) => nodeById.get(item.nodeId))
              .filter((node): node is NonNullable<typeof node> =>
                Boolean(node && node.kind),
              )
              .map((node) => ({
                kindId: node.kind.id,
                kindCode: node.kind.code,
                kindName: node.kind.name,
                nodeId: node.id,
                nodePath: node.parent
                  ? `${node.parent.name} / ${node.name}`
                  : node.name,
              }));
          }
        }
      }
    }

    const hasHealthNeed = links.some((item) => item.kindCode === 'HEALTH_NEED');

    if (links.length === 0) {
      return { links: [], peersByNode: [], hasHealthNeed: false };
    }

    const nodeIds = [...new Set(links.map((item) => item.nodeId))];
    const peerLinks = await this.prisma.recipeSeriesTaxonomy.findMany({
      where: {
        nodeId: { in: nodeIds },
        seriesId: { not: sid },
        series: {
          designMode: 'CATALOG',
          status: 'ACTIVE',
          deletedAt: null,
        },
      },
      take: 60,
      include: {
        series: {
          select: {
            id: true,
            name: true,
            businessStatus: true,
            requiredLifeStages: true,
            targetHealthTags: true,
          },
        },
      },
    });

    const peerSeriesIds = [
      ...new Set(
        peerLinks
          .map((item) => item.series?.id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const ingredientMap =
      await this.loadSeriesIngredientSummaries(peerSeriesIds);

    const peersByNodeMap = new Map<string, TaxonomyNodeSeriesEntry[]>();
    for (const peerLink of peerLinks) {
      if (!peerLink.series) continue;
      const list = peersByNodeMap.get(peerLink.nodeId) ?? [];
      if (list.some((item) => item.seriesId === peerLink.series.id)) continue;
      const ing = ingredientMap.get(peerLink.series.id);
      list.push({
        seriesId: peerLink.series.id,
        name: peerLink.series.name,
        lifeStages: peerLink.series.requiredLifeStages ?? [],
        status: String(peerLink.series.businessStatus),
        healthTags: peerLink.series.targetHealthTags ?? [],
        mainProteins: ing?.mainProteins ?? [],
        mainCarbs: ing?.mainCarbs ?? [],
        topIngredients: ing?.topIngredients ?? [],
      });
      peersByNodeMap.set(peerLink.nodeId, list);
    }

    const peersByNode = links.map((link) => {
      const peers = (peersByNodeMap.get(link.nodeId) ?? [])
        .sort((a, b) => {
          const rankA = a.status === 'PUBLIC' ? 0 : 1;
          const rankB = b.status === 'PUBLIC' ? 0 : 1;
          if (rankA !== rankB) return rankA - rankB;
          return a.name.localeCompare(b.name, 'zh-CN');
        })
        .slice(0, 10);
      return {
        nodeId: link.nodeId,
        nodePath: link.nodePath,
        kindCode: link.kindCode,
        kindName: link.kindName,
        total: peersByNodeMap.get(link.nodeId)?.length ?? 0,
        peers,
      };
    });

    return { links, peersByNode, hasHealthNeed };
  }

  /**
   * 批量提取系列代表配方的核心食材（主蛋白 / 主碳水 / 前 5 种食材），
   * 优先已发布食谱，缺失时回退最新设计草稿。
   */
  private async loadSeriesIngredientSummaries(
    seriesIds: string[],
  ): Promise<Map<string, SeriesIngredientSummary>> {
    return loadSeriesIngredientSummaries(this.prisma, seriesIds);
  }
}

/**
 * 共享辅助函数：批量提取系列代表配方的核心食材（主蛋白 / 主碳水 / 前 5 种食材），
 * 优先已发布食谱，缺失时回退最新设计草稿。供 RecipeCatalogPort 与 RecipeTaxonomyService 共用。
 */
export async function loadSeriesIngredientSummaries(
  prisma: PrismaService,
  seriesIds: string[],
): Promise<Map<string, SeriesIngredientSummary>> {
  const result = new Map<string, SeriesIngredientSummary>();
  const ids = [...new Set(seriesIds.filter(Boolean))];
  if (ids.length === 0) return result;

  const stageRank = (stage: string | null | undefined): number => {
    const idx = STAGE_SUMMARY_PRIORITY.indexOf(
      String(stage ?? '') as (typeof STAGE_SUMMARY_PRIORITY)[number],
    );
    return idx === -1 ? STAGE_SUMMARY_PRIORITY.length : idx;
  };

  const summarizeItems = (
    rawItems: Array<{
      weightG?: number | null;
      exampleWeight?: number | null;
      ratioPercent?: number | null;
      ingredient?: { name?: string | null; type?: string | null } | null;
      nutritionFood?: {
        displayNameZh?: string | null;
        name?: string | null;
        category?: string | null;
      } | null;
    }>,
  ): SeriesIngredientSummary => {
    const foods = rawItems.filter((item) => {
      const type = String(item.ingredient?.type ?? '').toUpperCase();
      const cat = String(item.nutritionFood?.category ?? '').toUpperCase();
      return type !== 'SUPPLEMENT' && cat !== 'SUPPLEMENT';
    });
    const weighted = foods
      .map((item) => {
        const name = String(
          item.ingredient?.name ||
            item.nutritionFood?.displayNameZh ||
            item.nutritionFood?.name ||
            '',
        ).trim();
        const weight = Number(
          item.weightG ?? item.exampleWeight ?? item.ratioPercent ?? 0,
        );
        return {
          name,
          weight: Number.isFinite(weight) && weight > 0 ? weight : 0,
          category: item.nutritionFood?.category ?? null,
        };
      })
      .filter((item) => item.name.length > 0 && item.name !== '水')
      .sort((a, b) => b.weight - a.weight);

    const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0);
    const namingItems: RecipeNamingFoodItem[] = weighted
      .slice(0, 12)
      .map((item) => ({
        name: item.name,
        ratio: totalWeight > 0 ? item.weight / totalWeight : null,
        category: item.category,
      }));
    const grouped = groupOrderNamingIngredients(namingItems);
    const topIngredients: string[] = [];
    for (const item of weighted) {
      const clean = toCommonNamingFoodName(item.name, item.category) || item.name;
      if (clean && !topIngredients.includes(clean)) {
        topIngredients.push(clean);
      }
      if (topIngredients.length >= 5) break;
    }
    return {
      mainProteins: grouped.mainProteins.slice(0, 2),
      mainCarbs: grouped.mainCarbs.slice(0, 2),
      topIngredients,
    };
  };

  try {
    const recipes =
      typeof prisma.recipe?.findMany === 'function'
        ? await prisma.recipe.findMany({
            where: {
              seriesId: { in: ids },
              status: 'PUBLIC',
            },
            orderBy: { updatedAt: 'desc' },
            select: {
              seriesId: true,
              seriesLifeStage: true,
              updatedAt: true,
              items: {
                orderBy: { sortOrder: 'asc' },
                select: {
                  exampleWeight: true,
                  ratioPercent: true,
                  ingredient: { select: { name: true, type: true } },
                  nutritionFood: {
                    select: {
                      displayNameZh: true,
                      name: true,
                      category: true,
                    },
                  },
                },
              },
            },
          })
        : [];

    const bySeries = new Map<string, typeof recipes>();
    for (const rec of recipes) {
      if (!rec.seriesId || !rec.items?.length) continue;
      const list = bySeries.get(rec.seriesId) ?? [];
      list.push(rec);
      bySeries.set(rec.seriesId, list);
    }

    for (const [sid, list] of bySeries.entries()) {
      list.sort(
        (a, b) => stageRank(a.seriesLifeStage) - stageRank(b.seriesLifeStage),
      );
      result.set(sid, summarizeItems(list[0].items));
    }

    const missingIds = ids.filter((id) => !result.has(id));
    if (
      missingIds.length > 0 &&
      typeof prisma.designRecipe?.findMany === 'function'
    ) {
      const drafts = await prisma.designRecipe.findMany({
        where: { seriesId: { in: missingIds } },
        orderBy: { updatedAt: 'desc' },
        select: {
          seriesId: true,
          seriesLifeStage: true,
          updatedAt: true,
          items: {
            orderBy: { sortOrder: 'asc' },
            select: {
              weightG: true,
              ratioPercent: true,
              ingredient: { select: { name: true, type: true } },
              nutritionFood: {
                select: {
                  displayNameZh: true,
                  name: true,
                  category: true,
                },
              },
            },
          },
        },
      });
      const draftsBySeries = new Map<string, typeof drafts>();
      for (const d of drafts) {
        if (!d.seriesId || !d.items?.length) continue;
        const list = draftsBySeries.get(d.seriesId) ?? [];
        list.push(d);
        draftsBySeries.set(d.seriesId, list);
      }
      for (const [sid, list] of draftsBySeries.entries()) {
        list.sort(
          (a, b) =>
            stageRank(a.seriesLifeStage) - stageRank(b.seriesLifeStage),
        );
        result.set(sid, summarizeItems(list[0].items));
      }
    }
  } catch {
    // 摘要查询失败不阻断目录阅读
  }

  return result;
}
