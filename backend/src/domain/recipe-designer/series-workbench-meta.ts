import { parseSeriesReleaseDraft } from './series-release-draft';

export const RECIPE_DESIGNER_SERIES_ISSUE_FILTERS = [
  'NO_COVER',
  'TEMP_NAME',
  'UNCLASSIFIED',
  'PENDING_UPDATE',
  'NEEDS_FIX',
] as const;

export type RecipeDesignerSeriesIssueFilter =
  (typeof RECIPE_DESIGNER_SERIES_ISSUE_FILTERS)[number];

export const RECIPE_DESIGNER_SERIES_SORT_OPTIONS = [
  'UPDATED_DESC',
  'STAGES_ASC',
  'STAGES_DESC',
  'CREATED_DESC',
] as const;

export type RecipeDesignerSeriesSortBy =
  (typeof RECIPE_DESIGNER_SERIES_SORT_OPTIONS)[number];

export interface SeriesWorkbenchTaxonomyTag {
  kindCode: string;
  kindName: string;
  nodeId: string;
  nodeName: string;
}

export interface SeriesWorkbenchMetaInput {
  name: string;
  businessStatus?: string | null;
  designMode?: string | null;
  coverImageUrl?: string | null;
  sellingPoint?: string | null;
  releaseDraft?: unknown;
  liveTaxonomyNodeIds: string[];
}

export interface EffectiveSeriesWorkbenchPresentation {
  effectiveName: string;
  coverImageUrl: string | null;
  sellingPoint: string | null;
  taxonomyNodeIds: string[];
  isTemporaryName: boolean;
  missingFields: string[];
}

export function isTemporarySeriesName(name?: string | null): boolean {
  const trimmed = String(name ?? '').trim();
  return !trimmed || trimmed.startsWith('未命名');
}

export function resolveEffectiveSeriesWorkbenchPresentation(
  input: SeriesWorkbenchMetaInput,
): EffectiveSeriesWorkbenchPresentation {
  const draft = input.releaseDraft
    ? parseSeriesReleaseDraft(input.releaseDraft)
    : null;
  const touched = new Set(draft?.touched ?? []);

  const effectiveName =
    draft && touched.has('name') && draft.name?.trim()
      ? draft.name.trim()
      : String(input.name ?? '').trim();

  const coverImageUrl =
    draft && touched.has('coverImageUrl')
      ? draft.coverImageUrl?.trim() || null
      : input.coverImageUrl?.trim() || null;

  const sellingPoint =
    draft && touched.has('sellingPoint')
      ? draft.sellingPoint?.trim() || null
      : input.sellingPoint?.trim() || null;

  const taxonomyNodeIds =
    draft && touched.has('taxonomy')
      ? Array.from(
          new Set(
            draft.taxonomy
              .map((link) => link.nodeId?.trim())
              .filter((id): id is string => Boolean(id)),
          ),
        )
      : Array.from(
          new Set(
            input.liveTaxonomyNodeIds
              .map((id) => id?.trim())
              .filter((id): id is string => Boolean(id)),
          ),
        );

  const tempName = isTemporarySeriesName(effectiveName);
  const missingFields: string[] = [];

  const isCatalogProduct =
    (input.designMode ?? 'CATALOG') === 'CATALOG' &&
    input.businessStatus !== 'PRIVATE_CUSTOM';

  if (isCatalogProduct) {
    if (tempName) missingFields.push('正式名称');
    if (!coverImageUrl) missingFields.push('封面图');
    if (taxonomyNodeIds.length === 0) missingFields.push('需求归类');
    if (!sellingPoint) missingFields.push('一句话卖点');
  }

  return {
    effectiveName,
    coverImageUrl,
    sellingPoint,
    taxonomyNodeIds,
    isTemporaryName: tempName,
    missingFields,
  };
}

export interface SeriesWorkbenchFilterableCard {
  id: string;
  name: string;
  businessStatus?: string | null;
  coverImageUrl?: string | null;
  taxonomyNodeIds?: string[];
  hasReleaseDraft?: boolean;
  hasPendingUpdates?: boolean;
  pendingStageCount?: number;
  missingFields?: string[];
  publishedStageCount: number;
  firstPublishedAt?: Date | string | null;
  updatedAt?: Date | string | null;
  createdAt?: Date | string | null;
}

export function matchesSeriesIssueFilter(
  card: SeriesWorkbenchFilterableCard,
  issueFilter?: RecipeDesignerSeriesIssueFilter,
): boolean {
  if (!issueFilter) return true;
  const hasCover = Boolean(card.coverImageUrl?.trim());
  const tempName = isTemporarySeriesName(card.name);
  const unclassified = (card.taxonomyNodeIds?.length ?? 0) === 0;
  const pendingUpdate =
    Boolean(card.hasReleaseDraft) ||
    Boolean(card.hasPendingUpdates) ||
    (card.pendingStageCount ?? 0) > 0;

  switch (issueFilter) {
    case 'NO_COVER':
      return !hasCover;
    case 'TEMP_NAME':
      return tempName;
    case 'UNCLASSIFIED':
      return unclassified;
    case 'PENDING_UPDATE':
      return pendingUpdate;
    case 'NEEDS_FIX':
      return !hasCover || tempName || unclassified || (card.missingFields?.length ?? 0) > 0;
    default:
      return true;
  }
}

export function matchesSeriesTaxonomyFilter(
  card: Pick<SeriesWorkbenchFilterableCard, 'taxonomyNodeIds'>,
  taxonomyNodeId?: string,
): boolean {
  const target = taxonomyNodeId?.trim();
  if (!target) return true;
  const ids = card.taxonomyNodeIds ?? [];
  if (target === 'UNCLASSIFIED') {
    return ids.length === 0;
  }
  return ids.includes(target);
}

function toTimestamp(value?: Date | string | null): number {
  if (!value) return 0;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * 系列的真实首版时间（与小程序橱窗 `buildPublicSeriesAggregateMap` 同口径）：
 * 取 `series.createdAt` 与其下历史食谱版本 `createdAt` 中最早者，
 * 让早期同一秒批量迁入系列表的老食谱仍按最初诞生时间排序，新建系列则稳居最前。
 */
export function resolveSeriesEffectiveCreatedAt(series: {
  createdAt?: Date | string | null;
  recipes?: Array<{ createdAt?: Date | string | null }> | null;
}): Date | string | null {
  const candidates: Array<{ value: Date | string; ms: number }> = [];
  const pushCandidate = (value?: Date | string | null) => {
    if (!value) return;
    const ms =
      value instanceof Date ? value.getTime() : new Date(value).getTime();
    if (Number.isFinite(ms)) {
      candidates.push({ value, ms });
    }
  };
  pushCandidate(series.createdAt);
  for (const recipe of series.recipes ?? []) {
    pushCandidate(recipe.createdAt);
  }
  if (candidates.length === 0) {
    return series.createdAt ?? null;
  }
  candidates.sort((a, b) => a.ms - b.ms);
  return candidates[0].value;
}

/**
 * 系列的「第一版发布时间」（首次正式上架销售时间）排序基准：
 * 1. 优先取 `series.firstPublishedAt`（首次正式上架销售时间，后续改版/下架再上架不覆盖）；
 * 2. 尚未回填的已上架系列（或单测 mock）优先取最早一条 PUBLIC 配方创建时间；
 * 3. 从未上架过的草稿系列，回退到系列有效首版时间 `resolveSeriesEffectiveCreatedAt`。
 */
export function resolveSeriesFirstPublishedSortTime(series: {
  firstPublishedAt?: Date | string | null;
  businessStatus?: string | null;
  createdAt?: Date | string | null;
  recipes?: Array<{
    status?: string | null;
    createdAt?: Date | string | null;
  }> | null;
}): Date | string | null {
  if (series.firstPublishedAt) {
    return series.firstPublishedAt;
  }
  if (series.businessStatus === 'PUBLIC') {
    const publicCandidates: Array<{ value: Date | string; ms: number }> = [];
    for (const recipe of series.recipes ?? []) {
      if (recipe.status !== 'PUBLIC' || !recipe.createdAt) continue;
      const ms =
        recipe.createdAt instanceof Date
          ? recipe.createdAt.getTime()
          : new Date(recipe.createdAt).getTime();
      if (Number.isFinite(ms)) {
        publicCandidates.push({ value: recipe.createdAt, ms });
      }
    }
    if (publicCandidates.length > 0) {
      publicCandidates.sort((a, b) => a.ms - b.ms);
      return publicCandidates[0].value;
    }
  }
  return resolveSeriesEffectiveCreatedAt(series);
}

export function getSeriesBusinessStatusSortRank(status?: string | null): number {
  if (status === 'PUBLIC') return 0;
  if (status === 'DRAFT') return 1;
  return 2;
}

export function compareSeriesStatusThenFirstVersionDesc(
  a: {
    id: string;
    businessStatus?: string | null;
    firstPublishedAt?: Date | string | null;
    createdAt?: Date | string | null;
    updatedAt?: Date | string | null;
  },
  b: {
    id: string;
    businessStatus?: string | null;
    firstPublishedAt?: Date | string | null;
    createdAt?: Date | string | null;
    updatedAt?: Date | string | null;
  },
): number {
  const statusDiff =
    getSeriesBusinessStatusSortRank(a.businessStatus) -
    getSeriesBusinessStatusSortRank(b.businessStatus);
  if (statusDiff !== 0) return statusDiff;
  const primaryDiff =
    toTimestamp(b.firstPublishedAt ?? b.createdAt) -
    toTimestamp(a.firstPublishedAt ?? a.createdAt);
  if (primaryDiff !== 0) return primaryDiff;
  const updatedDiff = toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt);
  if (updatedDiff !== 0) return updatedDiff;
  return b.id.localeCompare(a.id);
}

export function sortSeriesWorkbenchCards<T extends SeriesWorkbenchFilterableCard>(
  cards: T[],
  sortBy: RecipeDesignerSeriesSortBy = 'CREATED_DESC',
): T[] {
  const copy = [...cards];
  copy.sort((a, b) => {
    if (sortBy === 'STAGES_ASC') {
      const diff = a.publishedStageCount - b.publishedStageCount;
      if (diff !== 0) return diff;
    } else if (sortBy === 'STAGES_DESC') {
      const diff = b.publishedStageCount - a.publishedStageCount;
      if (diff !== 0) return diff;
    } else if (sortBy === 'CREATED_DESC') {
      return compareSeriesStatusThenFirstVersionDesc(a, b);
    }
    const updatedDiff = toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;
    return b.id.localeCompare(a.id);
  });
  return copy;
}
