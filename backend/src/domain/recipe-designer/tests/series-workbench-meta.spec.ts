import {
  isTemporarySeriesName,
  matchesSeriesIssueFilter,
  matchesSeriesTaxonomyFilter,
  resolveEffectiveSeriesWorkbenchPresentation,
  resolveSeriesFirstPublishedSortTime,
  sortSeriesWorkbenchCards,
} from '../series-workbench-meta';

describe('series-workbench-meta', () => {
  it('detects temporary series names consistently', () => {
    expect(isTemporarySeriesName('未命名1209-1420')).toBe(true);
    expect(isTemporarySeriesName('   ')).toBe(true);
    expect(isTemporarySeriesName('鸭肉南瓜尊享')).toBe(false);
  });

  it('merges touched draft presentation fields over live fields', () => {
    const result = resolveEffectiveSeriesWorkbenchPresentation({
      name: '未命名1209-1000',
      businessStatus: 'DRAFT',
      designMode: 'CATALOG',
      coverImageUrl: null,
      sellingPoint: null,
      liveTaxonomyNodeIds: [],
      releaseDraft: {
        name: '鸡肉南瓜餐',
        coverImageUrl: 'https://cdn.example.com/cover.jpg',
        sellingPoint: '温和好消化',
        taxonomy: [{ kindId: 'k1', nodeId: 'n1' }],
        touched: ['name', 'coverImageUrl', 'taxonomy'],
      },
    });

    expect(result.effectiveName).toBe('鸡肉南瓜餐');
    expect(result.coverImageUrl).toBe('https://cdn.example.com/cover.jpg');
    expect(result.sellingPoint).toBeNull();
    expect(result.taxonomyNodeIds).toEqual(['n1']);
    expect(result.isTemporaryName).toBe(false);
    expect(result.missingFields).toEqual(['一句话卖点']);
  });

  it('skips missingFields warnings for PRIVATE_CUSTOM series', () => {
    const result = resolveEffectiveSeriesWorkbenchPresentation({
      name: '牛牛的定制食谱',
      businessStatus: 'PRIVATE_CUSTOM',
      designMode: 'CATALOG',
      coverImageUrl: null,
      sellingPoint: null,
      liveTaxonomyNodeIds: [],
    });

    expect(result.missingFields).toEqual([]);
  });

  it('filters cards by issueFilter and taxonomyNodeId accurately', () => {
    const card = {
      id: 's1',
      name: '未命名1209-1111',
      coverImageUrl: null,
      taxonomyNodeIds: [],
      hasReleaseDraft: false,
      hasPendingUpdates: true,
      pendingStageCount: 1,
      missingFields: ['正式名称', '封面图', '需求归类'],
      publishedStageCount: 2,
      updatedAt: '2026-12-09T10:00:00Z',
    };

    expect(matchesSeriesIssueFilter(card, 'NO_COVER')).toBe(true);
    expect(matchesSeriesIssueFilter(card, 'TEMP_NAME')).toBe(true);
    expect(matchesSeriesIssueFilter(card, 'UNCLASSIFIED')).toBe(true);
    expect(matchesSeriesIssueFilter(card, 'PENDING_UPDATE')).toBe(true);
    expect(matchesSeriesIssueFilter(card, 'NEEDS_FIX')).toBe(true);
    expect(matchesSeriesTaxonomyFilter(card, 'UNCLASSIFIED')).toBe(true);
    expect(matchesSeriesTaxonomyFilter(card, 'n1')).toBe(false);
  });

  it('sorts cards by publishedStageCount asc/desc and updatedAt fallback', () => {
    const cards = [
      { id: 'a', name: 'A', publishedStageCount: 3, updatedAt: '2026-12-01T00:00:00Z' },
      { id: 'b', name: 'B', publishedStageCount: 1, updatedAt: '2026-12-05T00:00:00Z' },
      { id: 'c', name: 'C', publishedStageCount: 5, updatedAt: '2026-12-03T00:00:00Z' },
    ];

    expect(sortSeriesWorkbenchCards(cards, 'STAGES_ASC').map((c) => c.id)).toEqual(['b', 'a', 'c']);
    expect(sortSeriesWorkbenchCards(cards, 'STAGES_DESC').map((c) => c.id)).toEqual(['c', 'a', 'b']);
    expect(sortSeriesWorkbenchCards(cards, 'UPDATED_DESC').map((c) => c.id)).toEqual(['b', 'c', 'a']);
  });

  it('sorts CREATED_DESC with PUBLIC first, then DRAFT, each by effective first-version time descending', () => {
    const cards = [
      {
        id: 'draft-new',
        name: 'Draft New',
        businessStatus: 'DRAFT',
        publishedStageCount: 0,
        createdAt: '2026-12-29T00:00:00Z',
        updatedAt: '2026-12-30T00:00:00Z',
      },
      {
        id: 'pub-old',
        name: 'Public Old',
        businessStatus: 'PUBLIC',
        publishedStageCount: 5,
        createdAt: '2026-01-10T00:00:00Z',
        updatedAt: '2026-12-28T00:00:00Z',
      },
      {
        id: 'draft-old',
        name: 'Draft Old',
        businessStatus: 'DRAFT',
        publishedStageCount: 0,
        createdAt: '2026-03-01T00:00:00Z',
        updatedAt: '2026-12-29T00:00:00Z',
      },
      {
        id: 'pub-new',
        name: 'Public New',
        businessStatus: 'PUBLIC',
        publishedStageCount: 5,
        createdAt: '2026-10-14T00:00:00Z',
        updatedAt: '2026-11-08T00:00:00Z',
      },
      {
        id: 'private-1',
        name: 'Private',
        businessStatus: 'PRIVATE_CUSTOM',
        publishedStageCount: 0,
        createdAt: '2026-12-31T00:00:00Z',
        updatedAt: '2026-12-31T00:00:00Z',
      },
    ];

    expect(sortSeriesWorkbenchCards(cards, 'CREATED_DESC').map((c) => c.id)).toEqual([
      'pub-new',
      'pub-old',
      'draft-new',
      'draft-old',
      'private-1',
    ]);
  });

  it('prefers firstPublishedAt over createdAt when sorting CREATED_DESC', () => {
    const cards = [
      {
        id: 'pub-created-jan-published-mar',
        name: 'Jan Draft Published Mar',
        businessStatus: 'PUBLIC',
        publishedStageCount: 5,
        firstPublishedAt: '2026-03-01T00:00:00Z',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-03-01T00:00:00Z',
      },
      {
        id: 'pub-created-feb-published-feb',
        name: 'Feb Created Published Feb',
        businessStatus: 'PUBLIC',
        publishedStageCount: 5,
        firstPublishedAt: '2026-02-05T00:00:00Z',
        createdAt: '2026-02-01T00:00:00Z',
        updatedAt: '2026-02-05T00:00:00Z',
      },
    ];

    expect(sortSeriesWorkbenchCards(cards, 'CREATED_DESC').map((c) => c.id)).toEqual([
      'pub-created-jan-published-mar',
      'pub-created-feb-published-feb',
    ]);

    expect(
      resolveSeriesFirstPublishedSortTime({
        businessStatus: 'PUBLIC',
        firstPublishedAt: '2026-03-01T00:00:00Z',
        createdAt: '2026-01-01T00:00:00Z',
        recipes: [{ status: 'PUBLIC', createdAt: '2026-02-15T00:00:00Z' }],
      }),
    ).toBe('2026-03-01T00:00:00Z');
  });
});
