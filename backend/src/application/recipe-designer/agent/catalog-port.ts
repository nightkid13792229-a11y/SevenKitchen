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
import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/prisma.service';
import type {
  CatalogTaxonomyPanoramaResult,
  RecipeTaxonomyService,
} from '../../recipe-taxonomy/recipe-taxonomy.service';
import {
  buildSeriesReleaseLiveValues,
  parseSeriesReleaseDraft,
  resolveSeriesReleaseDraftApplied,
} from '../../../domain/recipe-designer/series-release-draft';
import {
  ORDER_DIVERSITY_11_CATEGORIES,
  classifyFoodCategory,
  classifyOrderDiversityCategory,
  isEdibleSaltName,
  type OrderDiversityCategory,
} from '../../../domain/recipe-designer/food-category-map';
import { AgentToolError } from './agent-types';
import type {
  CatalogStarterProposal,
  CatalogStarterProposalItem,
} from './catalog-starter';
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
  nodes: Array<{
    id: string;
    path: string;
    definition: string;
    seriesCount: number;
  }>;
}

export interface TaxonomyMatchView {
  matches: Array<{ id: string; path: string; definition: string }>;
}

export interface PeerIngredientBrief {
  name: string;
  ratioPercent: number | null;
}

export interface PeerIngredientGroups {
  proteins: PeerIngredientBrief[];
  organsAndSeafood: PeerIngredientBrief[];
  carbs: PeerIngredientBrief[];
  vegAndOthers: PeerIngredientBrief[];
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
  ingredientGroups?: PeerIngredientGroups;
}

export interface TaxonomyNodeView {
  node: { id: string; path: string; definition: string };
  total: number;
  series: TaxonomyNodeSeriesEntry[];
}

export interface EffectiveSeriesTaxonomyLink {
  kindId: string;
  kindCode: string;
  kindName: string;
  nodeId: string;
  nodePath: string;
  definition: string;
}

export interface SeriesShelfContext {
  links: EffectiveSeriesTaxonomyLink[];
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
  ingredientGroups: PeerIngredientGroups;
};

export interface CatalogIngredientStatsResult {
  publishedSeriesCount: number;
  recentDraftSeriesCount: number;
  overusedAlerts: Array<{
    ingredientId: string;
    name: string;
    category11: OrderDiversityCategory | '其他';
    usedCount: number;
    draftUsedCount: number;
    ratioPercent: number;
  }>;
  byCategory: Array<{
    category11: OrderDiversityCategory;
    usedRanking: Array<{
      ingredientId: string;
      name: string;
      usedCount: number;
      draftUsedCount: number;
    }>;
    underusedCandidates: Array<{
      ingredientId: string;
      nutritionFoodId: string;
      name: string;
      usedCount: number;
      draftUsedCount: number;
      missingPurchasePrice: boolean;
      defaultPrepState: string | null;
    }>;
  }>;
  peerSeriesInSameNodes: SeriesShelfContext['peersByNode'];
  excludedFoundationItems?: string[];
}

const STAGE_RANK = (stage: string | null | undefined): number => {
  const idx = STAGE_SUMMARY_PRIORITY.indexOf(
    String(stage ?? '') as (typeof STAGE_SUMMARY_PRIORITY)[number],
  );
  return idx === -1 ? STAGE_SUMMARY_PRIORITY.length : idx;
};

const MUSHROOM_FALLBACK_KEYWORDS = [
  '香菇',
  '平菇',
  '金针菇',
  '杏鲍菇',
  '木耳',
  '银耳',
  '海带',
  '紫菜',
  '裙带菜',
  '猴头菇',
  '冬菇',
  '口蘑',
  '茶树菇',
  '蘑菇',
];
const NUT_SEED_FALLBACK_KEYWORDS = [
  '核桃',
  '杏仁',
  '巴旦木',
  '腰果',
  '榛子',
  '松子',
  '南瓜子',
  '南瓜籽',
  '葵花籽',
  '葵花子',
  '亚麻籽',
  '奇亚籽',
  '黑芝麻',
  '白芝麻',
  '芝麻',
  '花生',
];
const ROOT_VEG_FALLBACK_KEYWORDS = [
  '红薯',
  '紫薯',
  '土豆',
  '马铃薯',
  '山药',
  '南瓜',
  '胡萝卜',
  '萝卜',
  '甜菜',
  '莲藕',
  '芋头',
];

function readCfctClassFromProps(properties: unknown): string | null {
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
    return null;
  }
  const value = (properties as Record<string, unknown>).cfct_class;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function classifyCatalogDiversityCategory(input: {
  name: string;
  cfctClass?: string | null;
  nutritionCategory?: string | null;
}): OrderDiversityCategory | null {
  const name = String(input.name ?? '').trim();
  if (!name) return null;
  const foodCat = classifyFoodCategory({
    name,
    cfctClass: input.cfctClass ?? null,
    nutritionCategory: input.nutritionCategory ?? null,
    ingredientType: 'FOOD',
  });
  const mapped = classifyOrderDiversityCategory({ name, category: foodCat });
  if (mapped) return mapped;

  if (isEdibleSaltName(name)) return '食用盐';
  const nutCat = String(input.nutritionCategory ?? '').toUpperCase();
  switch (nutCat) {
    case 'MEAT':
      return '主蛋白';
    case 'ORGAN':
      return '内脏';
    case 'EGG':
      return '蛋类';
    case 'SEAFOOD':
      return '水产';
    case 'GRAIN':
      return '谷物';
    case 'FRUIT':
      return '抗炎抗氧化蔬果';
    case 'OIL':
      return '油脂';
  }
  if (MUSHROOM_FALLBACK_KEYWORDS.some((kw) => name.includes(kw))) return '菌藻';
  if (
    !name.endsWith('油') &&
    NUT_SEED_FALLBACK_KEYWORDS.some((kw) => name.includes(kw))
  ) {
    return '坚果种子';
  }
  if (nutCat === 'VEGETABLE') {
    return ROOT_VEG_FALLBACK_KEYWORDS.some((kw) => name.includes(kw))
      ? '根茎类蔬菜'
      : '抗炎抗氧化蔬果';
  }
  return null;
}

/**
 * 与入仓/发布成本门槛（`resolveItemCostPerBaseUnit` / `assertSeriesReleaseTargetsHaveCost`）保持完全一致：
 * 仅以原料 `currentPricePerPurchaseUnit > 0 && purchaseToBaseRatio > 0` 判为已配采购价；
 * 参考报价（referencePrice）尚未形成真实采购单价，仍算二梯队待补采购价。
 */
function hasIngredientPurchasePrice(ing: {
  currentPricePerPurchaseUnit?: unknown;
  purchaseToBaseRatio?: unknown;
}): boolean {
  const ingPrice = Number(ing.currentPricePerPurchaseUnit ?? 0);
  const ingRatio = Number(ing.purchaseToBaseRatio ?? 1);
  return (
    Number.isFinite(ingPrice) &&
    ingPrice > 0 &&
    Number.isFinite(ingRatio) &&
    ingRatio > 0
  );
}

const NODE_LIMIT = 60;
const SERIES_LIMIT = 20;

export interface CatalogTaxonomyDelegate {
  getPanorama(): Promise<CatalogTaxonomyPanoramaResult>;
  replaceSeriesLinks(
    seriesId: string,
    nodeIds: string[],
    actorId: string | null,
  ): Promise<void>;
}

export interface CatalogGapAnalysisResult {
  dimensions: Array<{
    code: string;
    name: string;
    totalLeafCount: number;
    coveredLeafCount: number;
    gapLeafCount: number;
    coveragePercent: number;
  }>;
  zeroPublishedLeaves: Array<{
    id: string;
    kindCode: string;
    kindName: string;
    path: string;
    definition: string;
    publishedCount: number;
    draftCount: number;
  }>;
  activeDraftCollisions: Array<{
    id: string;
    kindCode: string;
    path: string;
    draftCount: number;
  }>;
  emptyCrossPairs: Array<{
    mainProteinId: string;
    mainProteinName: string;
    targetKindCode: 'SCENARIO' | 'HEALTH_NEED';
    targetNodeId: string;
    targetNodePath: string;
    targetDefinition: string;
    publishedPairCount: number;
    draftPairCount: number;
  }>;
  summary: CatalogTaxonomyPanoramaResult['summary'];
}

@Injectable()
export class RecipeCatalogPort {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly taxonomyService?: CatalogTaxonomyDelegate | RecipeTaxonomyService,
  ) {}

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
        definition: true,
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
        definition: node.definition ?? '',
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
        select: { id: true, name: true, definition: true, parentId: true },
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
        definition: node.definition ?? '',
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
        definition: true,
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
        definition: node.definition ?? '',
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
          ingredientGroups: ing?.ingredientGroups,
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
    const links = await loadEffectiveSeriesTaxonomyLinks(
      this.prisma,
      sid,
      options,
    );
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
        ingredientGroups: ing?.ingredientGroups,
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
   * 统计全产品线通用食谱（按系列去重）的 11 大类食材使用频次，
   * 并按两级优先级生成低频差异化候选池（有 VERIFIED 营养档案且有采购价优先，缺价补位标提示）。
   */
  async getCatalogIngredientStats(input?: {
    seriesId?: string;
    includeDraftDays?: number;
  }): Promise<CatalogIngredientStatsResult> {
    const rawDraftDays = Number(input?.includeDraftDays);
    const includeDraftDays = Number.isFinite(rawDraftDays)
      ? Math.max(1, Math.min(90, Math.round(rawDraftDays)))
      : 30;
    const cutoff = new Date(
      Date.now() - includeDraftDays * 24 * 60 * 60 * 1000,
    );

    const seriesRows =
      typeof this.prisma.recipeSeries?.findMany === 'function'
        ? await this.prisma.recipeSeries.findMany({
            where: {
              deletedAt: null,
              customerDogId: null,
              designMode: 'CATALOG',
              status: 'ACTIVE',
              OR: [
                { businessStatus: 'PUBLIC' },
                { businessStatus: 'DRAFT', updatedAt: { gte: cutoff } },
              ],
            },
            select: {
              id: true,
              businessStatus: true,
            },
          })
        : [];

    const seriesStatusById = new Map<string, 'PUBLIC' | 'DRAFT'>();
    let publishedSeriesCount = 0;
    let recentDraftSeriesCount = 0;
    for (const row of seriesRows) {
      const status = row.businessStatus === 'PUBLIC' ? 'PUBLIC' : 'DRAFT';
      seriesStatusById.set(row.id, status);
      if (status === 'PUBLIC') publishedSeriesCount += 1;
      else recentDraftSeriesCount += 1;
    }

    const allSeriesIds = [...seriesStatusById.keys()];
    type RawRepItem = {
      ingredientId?: string | null;
      ingredient?: {
        id?: string | null;
        name?: string | null;
        type?: string | null;
        properties?: unknown;
      } | null;
      nutritionFood?: {
        name?: string | null;
        displayNameZh?: string | null;
        category?: string | null;
        mappings?: Array<{ ingredientId?: string | null }>;
      } | null;
    };
    const itemsBySeries = new Map<string, RawRepItem[]>();

    if (allSeriesIds.length > 0) {
      const recipes =
        typeof this.prisma.recipe?.findMany === 'function'
          ? await this.prisma.recipe.findMany({
              where: { seriesId: { in: allSeriesIds }, status: 'PUBLIC' },
              orderBy: { updatedAt: 'desc' },
              select: {
                seriesId: true,
                seriesLifeStage: true,
                updatedAt: true,
                items: {
                  select: {
                    ingredientId: true,
                    ingredient: {
                      select: {
                        id: true,
                        name: true,
                        type: true,
                        properties: true,
                      },
                    },
                    nutritionFood: {
                      select: {
                        name: true,
                        displayNameZh: true,
                        category: true,
                      },
                    },
                  },
                },
              },
            })
          : [];

      const recipesBySeries = new Map<string, typeof recipes>();
      for (const rec of recipes) {
        if (!rec.seriesId || !rec.items?.length) continue;
        const list = recipesBySeries.get(rec.seriesId) ?? [];
        list.push(rec);
        recipesBySeries.set(rec.seriesId, list);
      }
      for (const [sid, list] of recipesBySeries.entries()) {
        list.sort(
          (a, b) =>
            STAGE_RANK(a.seriesLifeStage) - STAGE_RANK(b.seriesLifeStage),
        );
        itemsBySeries.set(sid, list[0].items);
      }

      const missingSeriesIds = allSeriesIds.filter(
        (sid) => !itemsBySeries.has(sid),
      );
      if (
        missingSeriesIds.length > 0 &&
        typeof this.prisma.designRecipe?.findMany === 'function'
      ) {
        const drafts = await this.prisma.designRecipe.findMany({
          where: {
            seriesId: { in: missingSeriesIds },
            status: { not: 'ARCHIVED' },
          },
          orderBy: { updatedAt: 'desc' },
          select: {
            seriesId: true,
            seriesLifeStage: true,
            updatedAt: true,
            items: {
              select: {
                ingredientId: true,
                ingredient: {
                  select: {
                    id: true,
                    name: true,
                    type: true,
                    properties: true,
                  },
                },
                nutritionFood: {
                  select: {
                    name: true,
                    displayNameZh: true,
                    category: true,
                    mappings: {
                      orderBy: { isPrimary: 'desc' },
                      take: 1,
                      select: { ingredientId: true },
                    },
                  },
                },
              },
            },
          },
        });
        const draftsBySeries = new Map<string, typeof drafts>();
        for (const draft of drafts) {
          if (!draft.seriesId || !draft.items?.length) continue;
          const list = draftsBySeries.get(draft.seriesId) ?? [];
          list.push(draft);
          draftsBySeries.set(draft.seriesId, list);
        }
        for (const [sid, list] of draftsBySeries.entries()) {
          list.sort(
            (a, b) =>
              STAGE_RANK(a.seriesLifeStage) - STAGE_RANK(b.seriesLifeStage),
          );
          itemsBySeries.set(sid, list[0].items);
        }
      }
    }

    const usageMap = new Map<
      string,
      {
        ingredientId: string;
        name: string;
        category11: OrderDiversityCategory | null;
        usedCount: number;
        draftUsedCount: number;
      }
    >();

    for (const [sid, repItems] of itemsBySeries.entries()) {
      const seriesStatus = seriesStatusById.get(sid);
      if (!seriesStatus) continue;
      const seenInSeries = new Set<string>();
      for (const item of repItems) {
        const ingType = String(item.ingredient?.type ?? '').toUpperCase();
        const nfCat = String(item.nutritionFood?.category ?? '').toUpperCase();
        if (ingType === 'SUPPLEMENT' || nfCat === 'SUPPLEMENT') continue;

        const name = String(
          item.ingredient?.name ||
            item.nutritionFood?.displayNameZh ||
            item.nutritionFood?.name ||
            '',
        ).trim();
        if (!name || name === '水') continue;

        const ingredientId =
          item.ingredientId ||
          item.ingredient?.id ||
          item.nutritionFood?.mappings?.[0]?.ingredientId ||
          '';
        if (!ingredientId || seenInSeries.has(ingredientId)) continue;
        seenInSeries.add(ingredientId);

        const existing = usageMap.get(ingredientId) ?? {
          ingredientId,
          name,
          category11: classifyCatalogDiversityCategory({
            name,
            cfctClass: readCfctClassFromProps(item.ingredient?.properties),
            nutritionCategory: item.nutritionFood?.category ?? null,
          }),
          usedCount: 0,
          draftUsedCount: 0,
        };
        if (seriesStatus === 'PUBLIC') existing.usedCount += 1;
        else existing.draftUsedCount += 1;
        usageMap.set(ingredientId, existing);
      }
    }

    // 普通食材禁止按 procurementEnabled 过滤；仅要求有效 FOOD + 至少一份 VERIFIED 营养档案。
    const eligibleIngredients =
      typeof this.prisma.ingredient?.findMany === 'function'
        ? await this.prisma.ingredient.findMany({
            where: {
              type: 'FOOD',
              nutritionFoodMappings: {
                some: {
                  nutritionFood: { status: 'VERIFIED' },
                },
              },
            },
            select: {
              id: true,
              name: true,
              type: true,
              properties: true,
              currentPricePerPurchaseUnit: true,
              purchaseToBaseRatio: true,
              nutritionFoodMappings: {
                where: { nutritionFood: { status: 'VERIFIED' } },
                select: {
                  isPrimary: true,
                  nutritionFoodId: true,
                  nutritionFood: {
                    select: {
                      id: true,
                      name: true,
                      displayNameZh: true,
                      category: true,
                      preparationState: true,
                      status: true,
                    },
                  },
                },
              },
            },
          })
        : [];

    type CandidateItem = {
      ingredientId: string;
      nutritionFoodId: string;
      name: string;
      category11: OrderDiversityCategory | null;
      usedCount: number;
      draftUsedCount: number;
      missingPurchasePrice: boolean;
      defaultPrepState: string | null;
    };
    const candidatesByCategory = new Map<OrderDiversityCategory, CandidateItem[]>();
    for (const cat of ORDER_DIVERSITY_11_CATEGORIES) {
      candidatesByCategory.set(cat, []);
    }

    for (const ing of eligibleIngredients) {
      const name = String(ing.name ?? '').trim();
      if (!name || name === '水') continue;
      const verifiedMappings = (ing.nutritionFoodMappings ?? []).filter(
        (m) =>
          !m.nutritionFood?.status || m.nutritionFood.status === 'VERIFIED',
      );
      if (verifiedMappings.length === 0) continue;
      const primaryMapping =
        verifiedMappings.find((m) => m.isPrimary) ?? verifiedMappings[0];
      const nf = primaryMapping.nutritionFood;
      const nutritionFoodId = primaryMapping.nutritionFoodId || nf?.id || '';
      if (!nutritionFoodId) continue;

      const category11 = classifyCatalogDiversityCategory({
        name,
        cfctClass: readCfctClassFromProps(ing.properties),
        nutritionCategory: nf?.category ?? null,
      });
      const usage = usageMap.get(ing.id);
      if (usage && !usage.category11 && category11) {
        usage.category11 = category11;
      }
      if (!category11) continue;

      const usedCount = usage?.usedCount ?? 0;
      if (usedCount > 2) continue;

      candidatesByCategory.get(category11)?.push({
        ingredientId: ing.id,
        nutritionFoodId,
        name,
        category11,
        usedCount,
        draftUsedCount: usage?.draftUsedCount ?? 0,
        missingPurchasePrice: !hasIngredientPurchasePrice(ing),
        defaultPrepState: nf?.preparationState ?? null,
      });
    }

    const overusedAlerts = [...usageMap.values()]
      .filter((entry) => entry.usedCount > 0 && !isEdibleSaltName(entry.name))
      .sort(
        (a, b) =>
          b.usedCount - a.usedCount ||
          b.draftUsedCount - a.draftUsedCount ||
          a.name.localeCompare(b.name, 'zh-CN'),
      )
      .slice(0, 15)
      .map((entry) => ({
        ingredientId: entry.ingredientId,
        name: entry.name,
        category11: entry.category11 ?? ('其他' as const),
        usedCount: entry.usedCount,
        draftUsedCount: entry.draftUsedCount,
        ratioPercent:
          publishedSeriesCount > 0
            ? Math.round((entry.usedCount / publishedSeriesCount) * 1000) / 10
            : 0,
      }));

    const byCategory = ORDER_DIVERSITY_11_CATEGORIES.map((category11) => {
      const usedRanking = [...usageMap.values()]
        .filter(
          (entry) =>
            entry.category11 === category11 &&
            (entry.usedCount > 0 || entry.draftUsedCount > 0),
        )
        .sort(
          (a, b) =>
            b.usedCount - a.usedCount ||
            b.draftUsedCount - a.draftUsedCount ||
            a.name.localeCompare(b.name, 'zh-CN'),
        )
        .slice(0, 8)
        .map(({ ingredientId, name, usedCount, draftUsedCount }) => ({
          ingredientId,
          name,
          usedCount,
          draftUsedCount,
        }));

      const underusedCandidates = (candidatesByCategory.get(category11) ?? [])
        .sort(
          (a, b) =>
            Number(a.missingPurchasePrice) - Number(b.missingPurchasePrice) ||
            a.usedCount - b.usedCount ||
            a.draftUsedCount - b.draftUsedCount ||
            a.name.localeCompare(b.name, 'zh-CN'),
        )
        .slice(0, 12)
        .map(
          ({
            ingredientId,
            nutritionFoodId,
            name,
            usedCount,
            draftUsedCount,
            missingPurchasePrice,
            defaultPrepState,
          }) => ({
            ingredientId,
            nutritionFoodId,
            name,
            usedCount,
            draftUsedCount,
            missingPurchasePrice,
            defaultPrepState,
          }),
        );

      return {
        category11,
        usedRanking,
        underusedCandidates,
      };
    });

    const sid = String(input?.seriesId ?? '').trim();
    const peerSeriesInSameNodes = sid
      ? (await this.getSeriesShelfContext(sid, { useEffectiveTaxonomy: true }))
          .peersByNode
      : [];

    return {
      publishedSeriesCount,
      recentDraftSeriesCount,
      overusedAlerts,
      byCategory,
      peerSeriesInSameNodes,
      excludedFoundationItems: [
        '食用盐（基础钠氯来源，不作为差异化避坑项）',
      ],
    };
  }

  /**
   * 实名校验通用食谱起手提案里的每一项普通食材：
   * 必须命中原料库有效 `FOOD`（不按 `procurementEnabled` 过滤）且具备 `VERIFIED` 营养档案；
   * 缺采购价的二梯队 `VERIFIED` 食材允许通过并标记 `missingPurchasePrice: true`。
   */
  async verifyCatalogStarterProposal(
    proposal: CatalogStarterProposal,
  ): Promise<CatalogStarterProposal> {
    const foods =
      typeof this.prisma.ingredient?.findMany === 'function'
        ? await this.prisma.ingredient.findMany({
            where: {
              type: 'FOOD',
              nutritionFoodMappings: {
                some: { nutritionFood: { status: 'VERIFIED' } },
              },
            },
            select: {
              id: true,
              name: true,
              type: true,
              currentPricePerPurchaseUnit: true,
              purchaseToBaseRatio: true,
              nutritionFoodMappings: {
                where: { nutritionFood: { status: 'VERIFIED' } },
                select: {
                  isPrimary: true,
                  nutritionFoodId: true,
                  nutritionFood: {
                    select: {
                      id: true,
                      name: true,
                      displayNameZh: true,
                      preparationState: true,
                      status: true,
                    },
                  },
                },
              },
            },
          })
        : [];

    const byIngId = new Map<string, (typeof foods)[number]>();
    const byNfId = new Map<string, (typeof foods)[number]>();
    const byName = new Map<string, (typeof foods)[number]>();
    const byFoodName = new Map<string, (typeof foods)[number]>();
    for (const ing of foods) {
      const verifiedMappings = (ing.nutritionFoodMappings ?? []).filter(
        (m) =>
          !m.nutritionFood?.status || m.nutritionFood.status === 'VERIFIED',
      );
      if (verifiedMappings.length === 0) continue;
      byIngId.set(ing.id, ing);
      const normName = String(ing.name ?? '').trim().toLowerCase();
      if (normName && !byName.has(normName)) {
        byName.set(normName, ing);
      }
      for (const m of verifiedMappings) {
        const nfId = m.nutritionFoodId || m.nutritionFood?.id || '';
        if (nfId && !byNfId.has(nfId)) {
          byNfId.set(nfId, ing);
        }
        const nfZh = String(m.nutritionFood?.displayNameZh ?? '')
          .trim()
          .toLowerCase();
        if (nfZh && !byFoodName.has(nfZh)) {
          byFoodName.set(nfZh, ing);
        }
        const nfName = String(m.nutritionFood?.name ?? '')
          .trim()
          .toLowerCase();
        if (nfName && !byFoodName.has(nfName)) {
          byFoodName.set(nfName, ing);
        }
      }
    }

    const invalidItems: string[] = [];
    const seenIngIds = new Set<string>();
    const verifiedItems: CatalogStarterProposalItem[] = [];
    for (const item of proposal.items) {
      const normName = item.name.trim().toLowerCase();
      const matchedByIngId = item.ingredientId
        ? byIngId.get(item.ingredientId)
        : undefined;
      if (item.ingredientId && !matchedByIngId) {
        invalidItems.push(item.name);
        continue;
      }
      const matchedByNfId = item.nutritionFoodId
        ? byNfId.get(item.nutritionFoodId)
        : undefined;
      // 多个原料可合法共享同一份 VERIFIED 营养档案（如上海青与小白菜）：
      // 当给出 ingredientId 时以该原料自身的 nutritionFoodMappings 核验归属，不拿单值反向 Map 误判冲突。
      const matchedIng =
        matchedByIngId ??
        byName.get(normName) ??
        matchedByNfId ??
        byFoodName.get(normName);

      if (!matchedIng) {
        invalidItems.push(item.name);
        continue;
      }
      if (seenIngIds.has(matchedIng.id)) {
        continue;
      }
      seenIngIds.add(matchedIng.id);
      const verifiedMappings = (matchedIng.nutritionFoodMappings ?? []).filter(
        (m) =>
          !m.nutritionFood?.status || m.nutritionFood.status === 'VERIFIED',
      );
      if (verifiedMappings.length === 0) {
        invalidItems.push(item.name);
        continue;
      }
      const selectedMapping = item.nutritionFoodId
        ? verifiedMappings.find(
            (m) =>
              m.nutritionFoodId === item.nutritionFoodId ||
              m.nutritionFood?.id === item.nutritionFoodId,
          )
        : verifiedMappings.find((m) => m.isPrimary) ?? verifiedMappings[0];
      if (!selectedMapping) {
        invalidItems.push(
          `${item.name}（nutritionFoodId 与食材不匹配或未核验）`,
        );
        continue;
      }
      const nf = selectedMapping.nutritionFood;
      const nutritionFoodId = selectedMapping.nutritionFoodId || nf?.id || '';
      if (!nutritionFoodId) {
        invalidItems.push(item.name);
        continue;
      }

      verifiedItems.push({
        ...item,
        kind: 'FOOD',
        name: matchedIng.name,
        ingredientId: matchedIng.id,
        nutritionFoodId,
        dataStatus: 'AVAILABLE',
        missingPurchasePrice: !hasIngredientPurchasePrice(matchedIng),
        defaultPrepState: nf?.preparationState ?? null,
      });
    }

    if (invalidItems.length > 0) {
      throw new AgentToolError(
        'INVALID_CATALOG_STARTER_ITEMS',
        `以下食材未命中原料库有效 FOOD 或缺少已核验（VERIFIED）营养档案，请立即替换为库内真实可用食材：${invalidItems.join('、')}`,
      );
    }

    return {
      ...proposal,
      items: verifiedItems,
    };
  }

  /**
   * 扫描产品线 4 个启用维度的货架覆盖空白、未上架叶子节点（含业务定义）与主蛋白×需求空白交叉组合。
   */
  async readCatalogGapAnalysis(): Promise<CatalogGapAnalysisResult> {
    if (!this.taxonomyService) {
      throw new AgentToolError(
        'TOOL_UNAVAILABLE',
        '当前未注入分类全景服务，无法执行货架空白分析',
      );
    }
    const panorama = await this.taxonomyService.getPanorama();
    const ACTIVE_CODES = new Set([
      'MAIN_PROTEIN',
      'HEALTH_NEED',
      'SCENARIO',
      'SEASON',
    ]);
    const activeKinds = (panorama.kinds ?? []).filter((k) =>
      ACTIVE_CODES.has(k.code),
    );

    const dimensions = activeKinds.map((kind) => {
      const gapLeafCount = Math.max(0, kind.totalLeafCount - kind.coveredLeafCount);
      const coveragePercent =
        kind.totalLeafCount > 0
          ? Math.round((kind.coveredLeafCount / kind.totalLeafCount) * 100)
          : 0;
      return {
        code: kind.code,
        name: kind.name,
        totalLeafCount: kind.totalLeafCount,
        coveredLeafCount: kind.coveredLeafCount,
        gapLeafCount,
        coveragePercent,
      };
    });

    const nodePathMap = new Map<string, string>();
    for (const kind of activeKinds) {
      const byId = new Map(kind.nodes.map((n) => [n.id, n]));
      for (const node of kind.nodes) {
        const parent = node.parentId ? byId.get(node.parentId) : null;
        nodePathMap.set(
          node.id,
          parent ? `${parent.name} / ${node.name}` : node.name,
        );
      }
    }

    const PRIORITY_ORDER: Record<string, number> = {
      MAIN_PROTEIN: 0,
      SCENARIO: 1,
      HEALTH_NEED: 2,
      SEASON: 3,
    };

    const leafRows = activeKinds.flatMap((kind) =>
      kind.nodes
        .filter((node) => node.isLeaf)
        .map((node) => ({
          id: node.id,
          kindCode: kind.code,
          kindName: kind.name,
          name: node.name,
          path: nodePathMap.get(node.id) ?? node.name,
          definition: node.definition ?? '',
          publishedCount: node.publishedCount,
          draftCount: node.draftCount,
        })),
    );

    const zeroPublishedLeaves = leafRows
      .filter((leaf) => leaf.publishedCount === 0)
      .sort((a, b) => {
        const pDiff =
          (PRIORITY_ORDER[a.kindCode] ?? 9) - (PRIORITY_ORDER[b.kindCode] ?? 9);
        if (pDiff !== 0) return pDiff;
        return a.draftCount - b.draftCount;
      })
      .slice(0, 30)
      .map(({ name: _ignored, ...rest }) => rest);

    const activeDraftCollisions = leafRows
      .filter((leaf) => leaf.draftCount > 0)
      .sort((a, b) => b.draftCount - a.draftCount)
      .slice(0, 15)
      .map((leaf) => ({
        id: leaf.id,
        kindCode: leaf.kindCode,
        path: leaf.path,
        draftCount: leaf.draftCount,
      }));

    const proteinLeaves = leafRows
      .filter((leaf) => leaf.kindCode === 'MAIN_PROTEIN')
      .slice(0, 8);
    const targetLeaves = leafRows
      .filter(
        (leaf) =>
          leaf.kindCode === 'SCENARIO' || leaf.kindCode === 'HEALTH_NEED',
      )
      .sort((a, b) => a.publishedCount - b.publishedCount)
      .slice(0, 10);

    const emptyCrossPairs: CatalogGapAnalysisResult['emptyCrossPairs'] = [];
    for (const target of targetLeaves) {
      for (const protein of proteinLeaves) {
        let publishedPairCount = 0;
        let draftPairCount = 0;
        for (const row of panorama.series ?? []) {
          if (
            row.nodeIdsByKind?.MAIN_PROTEIN === protein.id &&
            row.nodeIdsByKind?.[target.kindCode] === target.id
          ) {
            if (row.businessStatus === 'PUBLIC') publishedPairCount += 1;
            else draftPairCount += 1;
          }
        }
        if (publishedPairCount === 0) {
          emptyCrossPairs.push({
            mainProteinId: protein.id,
            mainProteinName: protein.name,
            targetKindCode: target.kindCode as 'SCENARIO' | 'HEALTH_NEED',
            targetNodeId: target.id,
            targetNodePath: target.path,
            targetDefinition: target.definition,
            publishedPairCount,
            draftPairCount,
          });
        }
        if (emptyCrossPairs.length >= 16) break;
      }
      if (emptyCrossPairs.length >= 16) break;
    }

    return {
      dimensions,
      zeroPublishedLeaves,
      activeDraftCollisions,
      emptyCrossPairs,
      summary: panorama.summary,
    };
  }

  /**
   * 代理修改或挂接当前产品线系列的需求分类（强制复用校验并立刻返回最新生效分类与定义）。
   */
  async setSeriesTaxonomy(input: {
    seriesId: string;
    nodeIds: string[];
    reason?: string;
    actorId?: string | null;
  }): Promise<{ reason: string; shelfContext: SeriesShelfContext }> {
    if (!this.taxonomyService) {
      throw new AgentToolError(
        'TOOL_UNAVAILABLE',
        '当前未注入分类写入服务，无法修改需求分类',
      );
    }
    const seriesId = String(input.seriesId ?? '').trim();
    const nodeIds = [...new Set(input.nodeIds.map((id) => id.trim()).filter(Boolean))];
    if (!seriesId || nodeIds.length === 0) {
      throw new AgentToolError(
        'INVALID_ARGUMENT',
        'seriesId 与 nodeIds 不能为空',
      );
    }
    try {
      await this.taxonomyService.replaceSeriesLinks(
        seriesId,
        nodeIds,
        input.actorId ?? null,
      );
    } catch (error) {
      throw new AgentToolError(
        'INVALID_TAXONOMY_NODES',
        error instanceof Error ? error.message : '挂接需求分类失败',
      );
    }
    const shelfContext = await this.getSeriesShelfContext(seriesId, {
      useEffectiveTaxonomy: true,
    });
    return {
      reason: input.reason?.trim() || '按确认方向更新需求分类',
      shelfContext,
    };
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

    const SHELLFISH_KEYWORDS = ['生蚝', '牡蛎', '青口贝', '贻贝', '扇贝', '花蛤', '海虹', '蛤蜊', '蛏子'];
    const ingredientGroups: PeerIngredientGroups = {
      proteins: [],
      organsAndSeafood: [],
      carbs: [],
      vegAndOthers: [],
    };
    const seenByBucket = {
      proteins: new Set<string>(),
      organsAndSeafood: new Set<string>(),
      carbs: new Set<string>(),
      vegAndOthers: new Set<string>(),
    };
    for (const item of weighted) {
      if (isEdibleSaltName(item.name)) continue;
      const ratioPercent =
        totalWeight > 0 ? Math.round((item.weight / totalWeight) * 1000) / 10 : null;
      const cat = classifyFoodCategory({
        name: item.name,
        nutritionCategory: item.category,
        ingredientType: 'FOOD',
      });
      let bucket: keyof PeerIngredientGroups = 'vegAndOthers';
      if (cat === 'ORGAN') {
        bucket = 'organsAndSeafood';
      } else if (cat === 'AQUATIC') {
        bucket = SHELLFISH_KEYWORDS.some((kw) => item.name.includes(kw))
          ? 'organsAndSeafood'
          : 'proteins';
      } else if (cat === 'PROTEIN' || cat === 'EGG') {
        bucket = 'proteins';
      } else if (cat === 'CARB') {
        bucket = 'carbs';
      } else {
        bucket = 'vegAndOthers';
      }
      if (!seenByBucket[bucket].has(item.name)) {
        seenByBucket[bucket].add(item.name);
        ingredientGroups[bucket].push({ name: item.name, ratioPercent });
      }
    }

    return {
      mainProteins: grouped.mainProteins.slice(0, 2),
      mainCarbs: grouped.mainCarbs.slice(0, 2),
      topIngredients,
      ingredientGroups,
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

/**
 * 读取系列当前生效需求分类（含节点业务定义 definition）；
 * 若已上架系列在 releaseDraft.taxonomy 有未发布调整且 useEffectiveTaxonomy=true，优先返回草稿生效分类。
 */
export async function loadEffectiveSeriesTaxonomyLinks(
  prisma: PrismaService,
  seriesId: string,
  options?: { useEffectiveTaxonomy?: boolean },
): Promise<EffectiveSeriesTaxonomyLink[]> {
  const sid = String(seriesId ?? '').trim();
  if (!sid || typeof prisma.recipeSeriesTaxonomy?.findMany !== 'function') {
    return [];
  }

  const ownLinks = await prisma.recipeSeriesTaxonomy.findMany({
    where: { seriesId: sid },
    include: {
      node: {
        select: {
          id: true,
          name: true,
          definition: true,
          parent: { select: { name: true } },
          kind: { select: { id: true, code: true, name: true } },
        },
      },
    },
  });

  let links: EffectiveSeriesTaxonomyLink[] = ownLinks
    .filter((link) => Boolean(link.node && link.node.kind))
    .map((link) => ({
      kindId: link.node.kind.id,
      kindCode: link.node.kind.code,
      kindName: link.node.kind.name,
      nodeId: link.node.id,
      nodePath: link.node.parent
        ? `${link.node.parent.name} / ${link.node.name}`
        : link.node.name,
      definition: link.node.definition ?? '',
    }));

  if (
    options?.useEffectiveTaxonomy &&
    typeof prisma.recipeSeries?.findUnique === 'function'
  ) {
    const seriesRow = await prisma.recipeSeries.findUnique({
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
        } else if (typeof prisma.recipeTaxonomyNode?.findMany === 'function') {
          const effectiveNodes = await prisma.recipeTaxonomyNode.findMany({
            where: { id: { in: effectiveNodeIds } },
            select: {
              id: true,
              name: true,
              definition: true,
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
              definition: node.definition ?? '',
            }));
        }
      }
    }
  }

  return links;
}
