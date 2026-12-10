import {
  assertVerifiedAcademicUrls,
  auditPlanCitations,
  collectKnowledgeCitationIds,
  collectVerifiedAcademicUrls,
} from '../../../src/application/recipe-designer/agent/citation-audit';

describe('引用审计', () => {
  it('知识库页/锚点会变成可引用 id', () => {
    const ids = collectKnowledgeCitationIds('kb_find', {
      hits: [
        {
          documentId: 'doc-1',
          pageNo: 12,
          anchor: 'page-12',
          blockId: 'block-1',
        },
      ],
    });

    expect(ids).toEqual(
      expect.arrayContaining(['doc-1:12', 'doc-1#12', 'page-12', 'block-1']),
    );
  });

  it('对不上知识库的 citationId 标未核验，但不阻断', () => {
    const audit = auditPlanCitations(
      {
        summary: '方案',
        constraints: [
          {
            key: 'zinc',
            label: '锌',
            min: 15,
            max: null,
            unit: 'PER_1000_KCAL',
            basis: 'FEDIAF',
            source: 'FEDIAF 2025',
            citationId: 'doc-1:12',
            hard: true,
          },
          {
            key: 'iron',
            label: '铁',
            min: 10,
            max: null,
            unit: 'PER_1000_KCAL',
            basis: 'FEDIAF',
            source: 'FEDIAF 2025',
            citationId: 'fake:99',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
      ['doc-1:12', 'doc-1#12'],
    );

    expect(audit.citedCount).toBe(2);
    expect(audit.verified).toEqual(['doc-1:12']);
    expect(audit.unverified).toEqual(['fake:99']);
  });

  it('collects verified academic URLs from search/read tool outputs and rejects fabricated URLs', () => {
    const collected = collectVerifiedAcademicUrls('academic_web_search', {
      results: [
        {
          title: 'Study',
          url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
          host: 'pubmed.ncbi.nlm.nih.gov',
          sourceLabel: 'PubMed',
          snippet: '...',
        },
      ],
    });
    expect(collected).toContain('https://pubmed.ncbi.nlm.nih.gov/12345678/');

    expect(() =>
      assertVerifiedAcademicUrls(
        {
          summary: '泪痕护理',
          constraints: [],
          nonNutrient: [
            {
              key: 'stain',
              label: '减少外源染色',
              value: '避开强染色香料',
              sourceType: 'ACADEMIC_WEB',
              sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/99999999/',
              hard: true,
            },
          ],
        },
        new Set(collected),
      ),
    ).toThrow(/未经本次检索核验/);

    // Non-allowlisted URL also rejected
    expect(() =>
      assertVerifiedAcademicUrls(
        {
          summary: '泪痕护理',
          constraints: [],
          nonNutrient: [
            {
              key: 'stain',
              label: '减少外源染色',
              value: '避开强染色香料',
              sourceType: 'ACADEMIC_WEB',
              sourceUrl: 'https://www.zhihu.com/question/123',
              hard: true,
            },
          ],
        },
        new Set(['https://www.zhihu.com/question/123']),
      ),
    ).toThrow(/非可信学术域名/);

    // Verified academic URL passes cleanly
    expect(() =>
      assertVerifiedAcademicUrls(
        {
          summary: '泪痕护理',
          constraints: [],
          nonNutrient: [
            {
              key: 'stain',
              label: '减少外源染色',
              value: '避开强染色香料',
              sourceType: 'ACADEMIC_WEB',
              sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
              hard: true,
            },
          ],
        },
        new Set(collected),
      ),
    ).not.toThrow();
  });
});
