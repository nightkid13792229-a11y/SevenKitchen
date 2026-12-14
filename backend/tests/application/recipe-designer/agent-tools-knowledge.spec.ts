import { KnowledgeGatewayService } from '../../../src/application/knowledge-v3/knowledge-gateway.service';
import {
  AGENT_TOOLS,
  executeTool,
  type ToolExecutionContext,
} from '../../../src/application/recipe-designer/agent/tools';
import type { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';
import type { RecipeCatalogPort } from '../../../src/application/recipe-designer/agent/catalog-port';

/**
 * 知识库 v3 接入 Agent 工具表：
 * - AGENT_TOOLS 从 7 个扩到 10 个，追加 kb_catalog / kb_find / kb_read；
 * - executeTool 把 3 个 kb 工具转给网关，成功映射成 ok(data, summary)，失败映射成 fail(code, message)；
 * - 工具层不二次加工页数据（页图剥离在运行时 runTool 做）。
 */

describe('agent tools: knowledge v3', () => {
  const execute = jest.fn();
  let context: ToolExecutionContext;

  beforeEach(() => {
    execute.mockReset();
    context = {
      port: {} as RecipeDraftPort,
      catalog: {} as RecipeCatalogPort,
      knowledge: { execute } as unknown as KnowledgeGatewayService,
      onAsk: jest.fn(),
    };
  });

  it('contains the recipe tools, phase tools and knowledge tools', () => {
    expect(AGENT_TOOLS).toHaveLength(38);
    expect(AGENT_TOOLS.map((tool) => tool.function.name)).toEqual([
      'read_design_context',
      'match_food_name',
      'read_draft',
      'read_taxonomy',
      'read_catalog_gap_analysis',
      'set_series_taxonomy',
      'start_routine_catalog_design',
      'read_series_stages',
      'read_catalog_ingredient_stats',
      'find_food',
      'read_nutrition_profile',
      'read_order_recipes',
      'read_dog_recipe_history',
      'preview_assessment',
      'edit_recipe',
      'write_production_steps',
      'assess',
      'read_launch_readiness',
      'finish',
      'write_copy',
      'ask',
      'preview_macros',
      'finish_food_stage',
      'reopen_food_stage',
      'solve_supplements',
      'update_recipe_name',
      'update_design_rationale',
      'propose_plan',
      'propose_selection',
      'propose_supplement',
      'record_working_targets',
      'revise_plan',
      'reopen_selection',
      'kb_catalog',
      'kb_find',
      'kb_read',
      'academic_web_search',
      'academic_web_read',
    ]);
  });

  it('executes academic_web_search/academic_web_read and enforces verified URLs in propose_plan', async () => {
    const academicSearch = {
      search: jest.fn().mockResolvedValue({
        query: 'canine epiphora porphyrin',
        results: [
          {
            title: 'Tear staining review',
            url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
            host: 'pubmed.ncbi.nlm.nih.gov',
            sourceLabel: 'PubMed',
            snippet: 'Dietary review',
          },
        ],
        filteredOutCount: 1,
      }),
      read: jest.fn().mockResolvedValue({
        url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
        host: 'pubmed.ncbi.nlm.nih.gov',
        title: 'Tear staining review',
        content: 'Clinical summary',
        truncated: false,
      }),
    };
    const verifiedAcademicUrls = new Set<string>();
    const searchOutcome = await executeTool(
      'academic_web_search',
      { query: 'canine epiphora porphyrin' },
      { ...context, academicSearch: academicSearch as any, verifiedAcademicUrls },
    );
    expect(searchOutcome.ok).toBe(true);
    expect(searchOutcome.summary).toContain('PubMed');

    const readOutcome = await executeTool(
      'academic_web_read',
      { url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' },
      { ...context, academicSearch: academicSearch as any, verifiedAcademicUrls },
    );
    expect(readOutcome.ok).toBe(true);

    const rejected = await executeTool(
      'propose_plan',
      {
        summary: '泪痕护理',
        constraints: [],
        nonNutrient: [
          {
            key: 'stain',
            label: '减少外源染色',
            value: '避免强染色香料',
            sourceType: 'ACADEMIC_WEB',
            sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/99999999/',
            hard: true,
          },
        ],
      },
      {
        ...context,
        verifiedAcademicUrls: new Set(['https://pubmed.ncbi.nlm.nih.gov/12345678/']),
      },
    );
    expect(rejected.ok).toBe(false);
    expect(rejected.error?.code).toBe('UNVERIFIED_ACADEMIC_URL');

    const accepted = await executeTool(
      'propose_plan',
      {
        summary: '泪痕护理',
        constraints: [],
        nonNutrient: [
          {
            key: 'stain',
            label: '减少外源染色',
            value: '避免强染色香料',
            sourceType: 'ACADEMIC_WEB',
            sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
            hard: true,
          },
        ],
      },
      {
        ...context,
        verifiedAcademicUrls: new Set(['https://pubmed.ncbi.nlm.nih.gov/12345678/']),
      },
    );
    expect(accepted.ok).toBe(true);
  });

  it('reads the design context through the draft port', async () => {
    const designContext = {
      mode: 'CATALOG',
      order: null,
      dog: null,
      medicalRecords: [],
      checkupRecords: [],
      allergyRecords: [],
      allergyReports: [],
      weightRecords: [],
      weightGoalPlan: null,
      dietPreferences: { liked: [], disliked: [] },
      attachments: [],
      counts: {
        medicalRecords: 0,
        checkupRecords: 0,
        allergyRecords: 0,
        allergyReports: 0,
        weightRecords: 0,
        attachments: 0,
        images: 0,
      },
      missing: [],
      unavailableReason: null,
    };
    const readDesignContext = jest.fn().mockResolvedValue(designContext);
    const port = { readDesignContext } as unknown as RecipeDraftPort;

    const result = await executeTool(
      'read_design_context',
      {},
      {
        ...context,
        port,
      },
    );

    expect(readDesignContext).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(true);
    expect(result.data).toEqual(designContext);
    expect(result.summary).toContain('产品线设计');

    // When port also provides live assessment targets, read_design_context dynamically attaches assessmentBaseline,
    // and propose_plan succeeds with a non-blocking hint when a standalone non-engine key like 'epa' is used.
    const liveTargets = [
      {
        nutrientKey: 'epaDha',
        label: 'EPA+DHA',
        category: 'FAT',
        expressionBasis: 'PER_100G_DRY_MATTER',
        unit: 'g',
        minValue: 0.05,
        maxValue: null,
        fieldPaths: [],
      },
      {
        nutrientKey: 'zinc',
        label: '锌',
        category: 'MINERAL',
        expressionBasis: 'PER_100G_DRY_MATTER',
        unit: 'mg',
        minValue: 8.34,
        maxValue: 22.7,
        maxType: 'LEGAL_MAX',
        fieldPaths: [],
      },
    ];
    const richPort = {
      readDesignContext: jest.fn().mockResolvedValue(designContext),
      getAssessmentTargets: jest.fn().mockResolvedValue(liveTargets),
      getDraftScenario: jest.fn().mockResolvedValue('ADULT_MER_95'),
    } as unknown as RecipeDraftPort;

    const richCtxRes = await executeTool(
      'read_design_context',
      {},
      { ...context, port: richPort },
    );
    expect(richCtxRes.ok).toBe(true);
    expect((richCtxRes.data as any).assessmentBaseline).toMatchObject({
      scenario: 'ADULT_MER_95',
      legalMaxPerKgDm: { zinc: '227 mg/kg DM' },
    });

    const epaPlanRes = await executeTool(
      'propose_plan',
      {
        summary: '护心与关节方案',
        constraints: [
          {
            key: 'epa',
            label: '二十碳五烯酸 (EPA)',
            min: 0.4,
            max: null,
            unit: 'PERCENT_DM',
            source: 'SACN5',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
      { ...context, port: richPort },
    );
    expect(epaPlanRes.ok).toBe(true);
    expect(epaPlanRes.summary).toContain('epaDha');
  });

  it('maps a successful kb_find to ok(data, summary)', async () => {
    const data = {
      hits: [
        {
          documentId: 'doc-1',
          pageNo: 18,
          chapter: null,
          blockId: null,
          kind: 'page',
          snippet: 'phosphorus …',
          score: 0.5,
          anchor: 'doc-1/p18',
        },
      ],
      searched: { documents: 1, pages: 21 },
    };
    execute.mockResolvedValue({ ok: true, data });

    const result = await executeTool(
      'kb_find',
      { query: 'phosphorus' },
      context,
    );

    expect(execute).toHaveBeenCalledWith('kb_find', { query: 'phosphorus' });
    expect(result).toEqual({
      ok: true,
      data,
      summary: '命中 1 页 p18',
    });
  });

  it('maps a failed kb_find to fail(code, message)', async () => {
    execute.mockResolvedValue({
      ok: false,
      error: { code: 'INVALID_ARGUMENT', message: 'query 不能为空' },
    });

    const result = await executeTool('kb_find', { query: '   ' }, context);

    expect(result).toEqual({
      ok: false,
      error: { code: 'INVALID_ARGUMENT', message: 'query 不能为空' },
    });
    expect(result).not.toHaveProperty('summary');
  });

  it('returns kb_read data unchanged at the tool layer', async () => {
    const data = {
      documentId: 'doc-1',
      pages: [
        {
          pageNo: 17,
          text: 'Phosphorus',
          blocks: [],
          imagePath: 'doc-1/p0017.jpg',
          imageMime: 'image/jpeg',
          imageBase64: '/9j/17',
          anchor: 'doc-1/p17',
        },
      ],
      nextCursor: null,
      version: 'v1',
    };
    execute.mockResolvedValue({ ok: true, data });

    const result = await executeTool(
      'kb_read',
      { documentId: 'doc-1', pageFrom: 17, pageTo: 17 },
      context,
    );

    expect(execute).toHaveBeenCalledWith('kb_read', {
      documentId: 'doc-1',
      pageFrom: 17,
      pageTo: 17,
    });
    expect(result.ok).toBe(true);
    expect(result.data).toEqual(data);
    expect(result.summary).toBe('读到 1 页 p17');
  });
});
