import {
  collectAcademicUrlStatusMap,
  type AcademicToolMessageLike,
} from '../../../src/application/recipe-designer/agent/citation-audit';
import {
  assertNoFabricatedNutritionistDirective,
  assertNoFailedAcademicUrls,
  auditPlanGrounding,
  hasSubstantiveNutritionistInstruction,
  normalizeEvidenceText,
  type SessionGroundingMessage,
} from '../../../src/application/recipe-designer/agent/plan-grounding-guard';
import { normalizeCatalogStarterInput } from '../../../src/application/recipe-designer/agent/catalog-starter';
import {
  buildInheritedPlan,
  keepInheritedMarker,
  planConstraintsFingerprint,
} from '../../../src/application/recipe-designer/agent/inherit-plan';
import {
  normalizePlan,
  type AgentNutritionPlan,
} from '../../../src/application/recipe-designer/agent/propose-plan';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import * as deepseekToolsChat from '../../../src/application/recipe-designer/deepseek-tools-chat';
import type { PlanAdvisoryReviewerService } from '../../../src/application/recipe-designer/agent/plan-advisory-reviewer.service';

describe('方案 3：营养方案防幻觉诚实透明核验（plan-grounding-guard）', () => {
  describe('共享契约：collectAcademicUrlStatusMap', () => {
    it('按全会话轨迹追踪 SEARCH_ONLY / FULL_TEXT / ABSTRACT_ONLY / FAILED，并双向绑定 url 与 resolvedUrl', () => {
      const messages: AcademicToolMessageLike[] = [
        {
          role: 'TOOL',
          toolName: 'academic_web_search',
          toolResult: {
            ok: true,
            data: {
              results: [
                {
                  title: 'Gallbladder mucocele review',
                  url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
                },
                {
                  title: 'JAVMA review',
                  url: 'https://avmajournals.avma.org/view/journals/javma/263/1/javma.24.01.xml',
                },
                {
                  title: 'Only searched article',
                  url: 'https://pubmed.ncbi.nlm.nih.gov/33445566/',
                },
              ],
            },
          },
        },
        {
          role: 'TOOL',
          toolName: 'academic_web_read',
          toolArgs: {
            url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
          },
          toolResult: {
            ok: false,
            error: { code: 'TOOL_FAILED', message: '遇到人机验证拦截页' },
          },
        },
        {
          role: 'TOOL',
          toolName: 'academic_web_read',
          toolArgs: {
            url: 'https://avmajournals.avma.org/view/journals/javma/263/1/javma.24.01.xml',
          },
          toolResult: {
            ok: true,
            data: {
              url: 'https://avmajournals.avma.org/view/journals/javma/263/1/javma.24.01.xml',
              resolvedUrl: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC99887766/',
              readStatus: 'FULL_TEXT',
              sourceChannel: 'pmc_efetch',
              title: 'JAVMA review',
              content: 'Full text content...',
            },
          },
        },
      ];

      const map = collectAcademicUrlStatusMap(messages);

      expect(
        map.get('https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/')?.status,
      ).toBe('FAILED');
      expect(
        map.get(
          'https://avmajournals.avma.org/view/journals/javma/263/1/javma.24.01.xml',
        )?.status,
      ).toBe('FULL_TEXT');
      expect(
        map.get('https://pmc.ncbi.nlm.nih.gov/articles/PMC99887766/')?.status,
      ).toBe('FULL_TEXT');
      expect(
        map.get('https://pubmed.ncbi.nlm.nih.gov/33445566/')?.status,
      ).toBe('SEARCH_ONLY');
    });

    it('先前 FAILED 的链接若后续通过其他通道成功读出，可恢复为 FULL_TEXT / ABSTRACT_ONLY', () => {
      const messages: AcademicToolMessageLike[] = [
        {
          role: 'TOOL',
          toolName: 'academic_web_read',
          toolArgs: { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/' },
          toolResult: { ok: false, error: { message: 'timeout' } },
        },
        {
          role: 'TOOL',
          toolName: 'academic_web_read',
          toolArgs: { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/' },
          toolResult: {
            ok: true,
            data: {
              url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
              readStatus: 'ABSTRACT_ONLY',
              content: 'Abstract text...',
            },
          },
        },
      ];

      const map = collectAcademicUrlStatusMap(messages);
      expect(
        map.get('https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/')?.status,
      ).toBe('ABSTRACT_ONLY');
    });
  });

  describe('硬底线 A：禁止引用实测读取失败（FAILED）的学术链接 & catalog-starter 一致性', () => {
    it('引用 FAILED 学术链接被硬拦截，并给出清晰的换源/降级临床建议指引', () => {
      const statusMap = collectAcademicUrlStatusMap([
        {
          role: 'TOOL',
          toolName: 'academic_web_read',
          toolArgs: {
            url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
          },
          toolResult: {
            ok: true,
            data: {
              url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
              readStatus: 'FAILED',
              note: '遇到 reCAPTCHA 人机验证壳页',
              content: '',
            },
          },
        },
      ]);

      expect(() =>
        assertNoFailedAcademicUrls(
          {
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 20,
                unit: 'PERCENT_DM',
                basis: '胆泥淤积限脂',
                source: 'PMC11768938',
                sourceType: 'ACADEMIC_WEB',
                sourceUrl:
                  'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
                hard: true,
              },
            ],
            nonNutrient: [],
          },
          statusMap,
        ),
      ).toThrow(/实测读取失败|CLINICAL_JUDGMENT/);
    });

    it('FULL_TEXT / ABSTRACT_ONLY / SEARCH_ONLY 均不阻断', () => {
      const statusMap = collectAcademicUrlStatusMap([
        {
          role: 'TOOL',
          toolName: 'academic_web_search',
          toolResult: {
            ok: true,
            data: {
              results: [
                { url: 'https://pubmed.ncbi.nlm.nih.gov/11111111/' },
                { url: 'https://pubmed.ncbi.nlm.nih.gov/22222222/' },
                { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC33333333/' },
              ],
            },
          },
        },
        {
          role: 'TOOL',
          toolName: 'academic_web_read',
          toolResult: {
            ok: true,
            data: {
              url: 'https://pubmed.ncbi.nlm.nih.gov/22222222/',
              readStatus: 'ABSTRACT_ONLY',
              content: 'Official PubMed abstract.',
            },
          },
        },
        {
          role: 'TOOL',
          toolName: 'academic_web_read',
          toolResult: {
            ok: true,
            data: {
              url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC33333333/',
              readStatus: 'FULL_TEXT',
              content: 'Full text article.',
            },
          },
        },
      ]);

      expect(() =>
        assertNoFailedAcademicUrls(
          {
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 18,
                unit: 'PERCENT_DM',
                basis: '摘要参考',
                source: 'PubMed',
                sourceType: 'ACADEMIC_WEB',
                sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/22222222/',
                hard: true,
              },
              {
                key: 'copper',
                label: '铜',
                min: null,
                max: 5,
                unit: 'PER_KG_DM',
                nutrientUnit: 'mg',
                basis: '全文参考',
                source: 'PMC',
                sourceType: 'ACADEMIC_WEB',
                sourceUrl: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC33333333/',
                hard: true,
              },
            ],
            nonNutrient: [
              {
                key: 'omega3',
                label: 'Omega-3',
                value: '动物源 EPA/DHA',
                sourceType: 'ACADEMIC_WEB',
                sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/11111111/',
                hard: false,
              },
            ],
          },
          statusMap,
        ),
      ).not.toThrow();
    });

    it('修复 catalog-starter SPECIAL 模式漏走 assertVerifiedAcademicUrls 的一致性问题', () => {
      const baseInput = {
        catalogMode: 'SPECIAL',
        summary: '泪痕护理特殊配方',
        items: [
          {
            name: '鳕鱼',
            category11: '主蛋白',
            reason: '低敏白肉',
          },
        ],
        plan: {
          summary: '泪痕护理约束',
          constraints: [
            {
              key: 'zinc',
              label: '锌',
              min: 100,
              max: 180,
              unit: 'PER_KG_DM',
              nutrientUnit: 'mg',
              source: 'PubMed',
              sourceType: 'ACADEMIC_WEB',
              sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/99999999/',
              hard: true,
            },
          ],
          nonNutrient: [],
        },
      };

      expect(() => normalizeCatalogStarterInput(baseInput)).toThrow(
        /未经本次检索核验/,
      );

      expect(() =>
        normalizeCatalogStarterInput(baseInput, {
          verifiedAcademicUrls: ['https://pubmed.ncbi.nlm.nih.gov/99999999/'],
        }),
      ).not.toThrow();
    });
  });

  describe('硬底线 B：禁止凭空替营养师编造对话指令（全会话核验 + 全部合法豁免）', () => {
    const fabricatedPlan: Pick<
      AgentNutritionPlan,
      'constraints' | 'nonNutrient'
    > = {
      constraints: [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 20,
          unit: 'PERCENT_DM',
          basis: '胆泥淤积控脂',
          source: 'SACN5',
          establishmentBasis: '营养师在本单对话中确定按中度限脂设计。',
          hard: true,
        },
      ],
      nonNutrient: [],
    };

    it('全会话只有纯触发语“确定一下营养方案”却写“营养师在本单对话中确定……” → 被精准硬拦截且不诱导删除约束', () => {
      const messages: SessionGroundingMessage[] = [
        { role: 'USER', content: '确定一下营养方案' },
      ];
      expect(hasSubstantiveNutritionistInstruction(messages)).toBe(false);
      expect(() =>
        assertNoFabricatedNutritionistDirective(fabricatedPlan, messages),
      ).toThrow(/不要删除|待营养师确认/);
    });

    it('纯触发寒暄词组合（开始设计 / 继续 / 确认方案，开始配比）均视为无实质指令', () => {
      const messages: SessionGroundingMessage[] = [
        { role: 'USER', content: '开始设计' },
        { role: 'USER', content: '继续' },
        { role: 'USER', content: '确认方案，开始配比' },
      ];
      expect(hasSubstantiveNutritionistInstruction(messages)).toBe(false);
      expect(() =>
        assertNoFabricatedNutritionistDirective(fabricatedPlan, messages),
      ).toThrow(/FABRICATED_USER_DIRECTIVE|并未发送具体约束指令/);
    });

    it('豁免 1：历史沿用订单句式（含该单由营养师在对话中指定……）→ 放行', () => {
      const messages: SessionGroundingMessage[] = [
        { role: 'USER', content: '确定一下营养方案' },
      ];
      expect(() =>
        assertNoFabricatedNutritionistDirective(
          {
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 15,
                unit: 'PERCENT_DM',
                basis: '沿用历史方案',
                source: '历史订单',
                establishmentBasis:
                  '沿用历史订单 CR202611299031 方案（该单由营养师在对话中指定脂肪上限 ≤15% DM），并结合本单备注“去年有过胆泥淤积”。',
                hard: true,
              },
            ],
            nonNutrient: [],
          },
          messages,
        ),
      ).not.toThrow();
    });

    it('豁免 2：会话中完成过 ask 选择器问答 → 放行', () => {
      const messages: SessionGroundingMessage[] = [
        { role: 'USER', content: '确定一下营养方案' },
        { role: 'TOOL', toolName: 'ask', toolResult: { ok: true } },
        { role: 'USER', content: '1. 中度限脂（脂肪 ≤20% DM）' },
      ];
      expect(hasSubstantiveNutritionistInstruction(messages)).toBe(true);
      expect(() =>
        assertNoFabricatedNutritionistDirective(fabricatedPlan, messages),
      ).not.toThrow();
    });

    it('豁免 3：前序轮次营养师发过具体要求（即使本轮只发了“继续”）→ 放行', () => {
      const messages: SessionGroundingMessage[] = [
        {
          role: 'USER',
          content: '这只狗胆泥淤积但偏瘦，请先按中度限脂出方案',
        },
        { role: 'USER', content: '继续' },
      ];
      expect(hasSubstantiveNutritionistInstruction(messages)).toBe(true);
      expect(() =>
        assertNoFabricatedNutritionistDirective(fabricatedPlan, messages),
      ).not.toThrow();
    });

    it('豁免 4：使用新诚实模板“结合爱犬档案与备注综合拟定，待营养师确认”→ 放行', () => {
      const messages: SessionGroundingMessage[] = [
        { role: 'USER', content: '确定一下营养方案' },
      ];
      expect(() =>
        assertNoFabricatedNutritionistDirective(
          {
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 20,
                unit: 'PERCENT_DM',
                basis: '临床综合建议',
                source: 'SACN5',
                valueSourceGrade: 'CLINICAL_JUDGMENT',
                establishmentBasis:
                  '本单订单备注「LuLu 有胆泥淤积」且无高脂血症/肝功异常记录，结合偏瘦体况（BCS 3/9），本方案初步拟定中度限脂方向，待营养师确认。',
                hard: true,
              },
            ],
            nonNutrient: [],
          },
          messages,
        ),
      ).not.toThrow();
    });
  });

  describe('第二层软核对与松绑实证（LuLu 案回放 + PDF 断行 + 页图表格 + 多轮沿用）', () => {
    it('LuLu 案含省略号 ... 的 SACN5-68 p22 sourceQuote 与 PDF 断行连字符均判定为 VERIFIED', () => {
      const kbMessages: SessionGroundingMessage[] = [
        {
          role: 'TOOL',
          toolName: 'kb_read',
          toolResult: {
            ok: true,
            data: {
              documentId: 'SACN5-68',
              pages: [
                {
                  pageNo: 22,
                  anchor: 'SACN5-68:22',
                  imagePath: 'sacn5/ch68/p22.jpg',
                  imageMime: 'image/jpeg',
                  text:
                    'Because dogs with hepa-\ntobiliary disease often show reduced fat availabili-\nty only when severe cholestasis is present, there is no routine indication for severe dietary fat restriction in uncomplicated liver disease. Copper concentration should be restricted to <= 5 mg/kg DM in dogs with copper-associated hepatopathy.',
                },
              ],
            },
          },
        },
      ];

      expect(normalizeEvidenceText('hepa-\ntobiliary availabili-\nty')).toBe(
        'hepatobiliary availability',
      );

      const plan = normalizePlan({
        summary: 'LuLu 胆泥淤积偏瘦体况营养方案',
        constraints: [
          {
            key: 'fat',
            label: '粗脂肪',
            min: null,
            max: 20,
            unit: 'PERCENT_DM',
            basis: '临床折中中度限脂',
            source: 'SACN5-68 p22',
            sourceType: 'KB',
            citationId: 'SACN5-68:22',
            valueSourceGrade: 'CLINICAL_JUDGMENT',
            sourceQuote:
              'dogs with hepatobiliary disease often show reduced fat availability ... there is no routine indication for severe dietary fat restriction in uncomplicated liver disease.',
            establishmentBasis:
              '本单订单备注「LuLu 有胆泥淤积」且无高脂血症记录，结合偏瘦体况（BCS 3/9），初步拟定中度限脂方向，待营养师确认。',
            hard: true,
          },
          {
            key: 'copper',
            label: '铜',
            min: null,
            max: 5,
            unit: 'PER_KG_DM',
            nutrientUnit: 'mg',
            basis: '表 68-8',
            source: 'SACN5-68 p22',
            sourceType: 'KB',
            citationId: 'SACN5-68:22',
            valueSourceGrade: 'SOURCE_EXACT',
            sourceQuote:
              'Copper concentration should be restricted to ≤ 5 mg/kg DM in dogs with copper-associated hepatopathy.',
            hard: true,
          },
        ],
        nonNutrient: [],
      });

      const { itemFlags } = auditPlanGrounding(plan, {
        messages: kbMessages,
        urlStatusMap: new Map(),
      });

      expect(itemFlags).toEqual([
        expect.objectContaining({
          section: 'constraint',
          key: 'fat',
          valueSourceGrade: 'CLINICAL_JUDGMENT',
          quoteStatus: 'VERIFIED',
        }),
        expect.objectContaining({
          section: 'constraint',
          key: 'copper',
          valueSourceGrade: 'SOURCE_EXACT',
          quoteStatus: 'VERIFIED',
        }),
      ]);
      // 确保审计只读标记没有污染 plan.constraints 本体
      expect((plan.constraints[0] as any).quoteStatus).toBeUndefined();
      expect((plan.constraints[0] as any).academicReadStatus).toBeUndefined();
    });

    it('含页图表格的扫描页面（OCR 文本缺失表格内容）→ 标记 IMAGE_PAGE_SKIPPED，绝不误判为 UNVERIFIED', () => {
      const kbMessages: SessionGroundingMessage[] = [
        {
          role: 'TOOL',
          toolName: 'kb_read',
          toolResult: {
            ok: true,
            data: {
              documentId: 'SACN5-68',
              pages: [
                {
                  pageNo: 16,
                  anchor: 'SACN5-68:16',
                  imagePath: 'sacn5/ch68/p16.jpg',
                  imageMime: 'image/jpeg',
                  text: 'Table 68-8 Key Nutritional Factors (scanned image table)',
                },
              ],
            },
          },
        },
      ];

      const { itemFlags } = auditPlanGrounding(
        {
          constraints: [
            {
              key: 'zinc',
              label: '锌',
              min: 200,
              max: null,
              unit: 'PER_KG_DM',
              nutrientUnit: 'mg',
              basis: 'SACN5 Table 68-8',
              source: 'SACN5-68 p16',
              sourceType: 'KB',
              citationId: 'SACN5-68:16',
              sourceReference: 'SACN5 第68章 p.16',
              sourceQuote:
                'Zinc recommended level >200 mg/kg DM for copper hepatopathy',
              hard: true,
            },
          ],
          nonNutrient: [],
        },
        { messages: kbMessages, urlStatusMap: new Map() },
      );

      expect(itemFlags[0].quoteStatus).toBe('IMAGE_PAGE_SKIPPED');
    });

    it('多轮对话 / revise_plan 沿用历史轮次摘录与纯文本页未匹配摘录的区分（均不阻断）', () => {
      const priorPlan: AgentNutritionPlan = {
        summary: '上一轮方案',
        constraints: [
          {
            key: 'sodium',
            label: '钠',
            min: null,
            max: 0.3,
            unit: 'PERCENT_DM',
            basis: '低钠',
            source: 'SACN5-36 p10',
            sourceType: 'KB',
            sourceQuote:
              'Moderate sodium restriction to 0.08 to 0.25% DM is recommended in early cardiac disease.',
            hard: true,
          },
        ],
        nonNutrient: [],
      };

      const { itemFlags } = auditPlanGrounding(
        {
          constraints: [
            priorPlan.constraints[0],
            {
              key: 'phosphorus',
              label: '磷',
              min: null,
              max: 0.5,
              unit: 'PERCENT_DM',
              basis: '编造摘录示例',
              source: 'SACN5-37',
              sourceType: 'KB',
              sourceQuote:
                'This sentence never appeared in any read page or prior plan at all.',
              hard: true,
            },
          ],
          nonNutrient: [],
        },
        {
          messages: [
            {
              role: 'TOOL',
              toolName: 'kb_read',
              toolResult: {
                ok: true,
                data: {
                  documentId: 'SACN5-37',
                  pages: [
                    {
                      pageNo: 5,
                      anchor: 'SACN5-37:5',
                      imagePath: null,
                      imageMime: null,
                      text: 'Unrelated renal overview text without phosphorus statement.',
                    },
                  ],
                },
              },
            },
          ],
          urlStatusMap: new Map(),
          priorPlans: [priorPlan],
        },
      );

      expect(itemFlags[0].quoteStatus).toBe('VERIFIED');
      expect(itemFlags[1].quoteStatus).toBe('UNVERIFIED');
    });
  });

  describe('inherit-plan.ts 指纹保护（审计元数据不污染 plan.constraints）', () => {
    it('携带 valueSourceGrade 的约束在沿用与修订仅改摘要时，指纹保持完全一致且不剥离 inheritedFrom', () => {
      const sourcePlan = normalizePlan({
        summary: '第 1 份鸡肉低脂方案',
        constraints: [
          {
            key: 'fat',
            label: '粗脂肪',
            min: null,
            max: 20,
            unit: 'PERCENT_DM',
            basis: '胆泥淤积偏瘦折中',
            source: 'SACN5-68 p22',
            sourceType: 'KB',
            valueSourceGrade: 'CLINICAL_JUDGMENT',
            hard: true,
          },
        ],
        nonNutrient: [],
      });

      const inherited = buildInheritedPlan({
        source: {
          draftId: 'draft-1',
          name: '鸡肉低脂餐',
          confirmedAt: '2026-12-14T08:00:00.000Z',
          plan: sourcePlan,
        },
      });

      expect(inherited.inheritedFrom?.fingerprint).toBe(
        planConstraintsFingerprint(sourcePlan),
      );
      expect(inherited.constraints[0].valueSourceGrade).toBe(
        'CLINICAL_JUDGMENT',
      );

      // 跑软核对后不改变指纹，也不剥离 inheritedFrom
      auditPlanGrounding(inherited, { messages: [], urlStatusMap: new Map() });
      const afterSummaryEdit = keepInheritedMarker({
        previous: inherited,
        next: {
          ...inherited,
          summary: '第 2 份鳕鱼低脂方案',
          rationale: '核心判断：换白身鱼蛋白。',
        },
      });

      expect(afterSummaryEdit.inheritedFrom).toEqual(inherited.inheritedFrom);
      expect(planConstraintsFingerprint(afterSummaryEdit)).toBe(
        planConstraintsFingerprint(sourcePlan),
      );
    });
  });

  describe('RecipeAgentService 集成：硬底线拦截修复 + 软核对与审稿落库 citationAudit', () => {
    function buildMockAgentService(advisoryReviewer?: PlanAdvisoryReviewerService) {
      const sessionUpdates: any[] = [];
      const toolRecords: any[] = [];
      const service = new RecipeAgentService(
        {
          designRecipe: {
            findUnique: jest.fn().mockResolvedValue({ seriesId: null }),
          },
          recipeDesignAgentSession: {
            findUnique: jest.fn().mockResolvedValue({
              plan: null,
              planConfirmedAt: null,
              workingTargets: [],
              selection: null,
              selectionConfirmedAt: null,
              supplementProposal: null,
              designStage: 'FOOD',
            }),
            update: jest.fn().mockImplementation(async ({ data }) => {
              sessionUpdates.push(data);
              return data;
            }),
          },
          recipeDesignAgentMessage: {
            findMany: jest.fn().mockResolvedValue([]),
            count: jest.fn().mockResolvedValue(0),
            create: jest.fn().mockImplementation(async ({ data }) => {
              toolRecords.push(data);
              return data;
            }),
          },
        } as any,
        {
          getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
            baseUrl: 'http://fake.local',
            model: 'deepseek-test',
            apiKey: 'sk-test',
            requestTimeoutMs: 5000,
          }),
        } as any,
        {
          getDraft: jest.fn().mockResolvedValue({
            id: 'draft-1',
            name: 'LuLu 胆泥淤积鲜食',
            fediafDogScenario: 'ADULT_MER_110',
            contentRevision: 1,
            series: { id: 'series-1', designMode: 'ORDER' },
            items: [],
          }),
          getAgentDesignContext: jest.fn().mockResolvedValue({
            mode: 'ORDER',
            dog: { name: 'LuLu', bcsScore: 3 },
            customRecipeOrder: { remark: '胆泥淤积' },
            counts: {
              medicalRecords: 0,
              checkupRecords: 0,
              allergyRecords: 0,
              allergyReports: 0,
              weightRecords: 0,
              attachments: 0,
              images: 0,
            },
            attachments: [],
            missing: [],
          }),
          getAssessmentTargets: jest.fn().mockResolvedValue([]),
        } as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        advisoryReviewer,
      );
      return { service, sessionUpdates, toolRecords };
    }

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('拦截虚构营养师对话指令后，给出不删除合理约束的修正提示，并在改用诚实模板后成功落库 itemFlags 与 advisoryReview', async () => {
      const mockReviewer = {
        review: jest.fn().mockResolvedValue({
          status: 'HAS_NOTES',
          reviewedAt: '2026-12-14T10:00:00.000Z',
          latencyMs: 1200,
          notes: [
            {
              severity: 'INFO',
              targetKey: 'fat',
              message: 'LuLu 体况偏瘦（BCS 3/9），中度限脂同时请确保整体能量密度与适口性。',
            },
          ],
        }),
      } as unknown as PlanAdvisoryReviewerService;

      const { service, sessionUpdates } = buildMockAgentService(mockReviewer);
      const capturedPrompts: any[] = [];

      jest
        .spyOn(deepseekToolsChat, 'callDeepSeekTools')
        .mockImplementationOnce(async (opts) => {
          capturedPrompts.push([...opts.messages]);
          return {
            content: '',
            toolCalls: [
              {
                id: 'c1',
                type: 'function',
                function: { name: 'read_design_context', arguments: '{}' },
              },
            ],
            usage: null,
          };
        })
        .mockImplementationOnce(async (opts) => {
          capturedPrompts.push([...opts.messages]);
          // 第一次提交：凭空编造“营养师在本单对话中确定”
          return {
            content: '',
            toolCalls: [
              {
                id: 'c2',
                type: 'function',
                function: {
                  name: 'propose_plan',
                  arguments: JSON.stringify({
                    summary: 'LuLu 胆泥淤积中度限脂方案',
                    rationale:
                      '核心判断：中度限脂。\n\n关键取舍：兼顾偏瘦体况与胆泥管理。',
                    constraints: [
                      {
                        key: 'fat',
                        label: '粗脂肪',
                        min: null,
                        max: 20,
                        unit: 'PERCENT_DM',
                        source: 'SACN5',
                        basis: '中度限脂',
                        valueSourceGrade: 'CLINICAL_JUDGMENT',
                        establishmentBasis:
                          '营养师在本单对话中确定按中度限脂设计。',
                        conclusionBasis: '将粗脂肪上限设为 20% DM。',
                        hard: true,
                      },
                    ],
                    nonNutrient: [],
                  }),
                },
              },
            ],
            usage: null,
          };
        })
        .mockImplementationOnce(async (opts) => {
          capturedPrompts.push([...opts.messages]);
          // 第二次提交：改用诚实拟定模板，保留合理约束
          return {
            content: '',
            toolCalls: [
              {
                id: 'c3',
                type: 'function',
                function: {
                  name: 'propose_plan',
                  arguments: JSON.stringify({
                    summary: 'LuLu 胆泥淤积中度限脂方案',
                    rationale:
                      '核心判断：中度限脂。\n\n关键取舍：兼顾偏瘦体况与胆泥管理。',
                    constraints: [
                      {
                        key: 'fat',
                        label: '粗脂肪',
                        min: null,
                        max: 20,
                        unit: 'PERCENT_DM',
                        source: 'SACN5',
                        basis: '临床折中中度限脂',
                        valueSourceGrade: 'CLINICAL_JUDGMENT',
                        establishmentBasis:
                          '本单订单备注「LuLu 有胆泥淤积」且偏瘦（BCS 3/9），本方案初步拟定中度限脂方向，待营养师确认。',
                        conclusionBasis: '将粗脂肪上限设为 20% DM。',
                        hard: true,
                      },
                    ],
                    nonNutrient: [],
                  }),
                },
              },
            ],
            usage: null,
          };
        });

      await (service as any).run(
        'sess-lulu',
        'draft-1',
        { userId: 'u1', role: 'STAFF' },
        '确定一下营养方案',
        'ORDER',
        'PLAN',
        'FOOD',
      );

      // 验证纠偏提示不再诱导删掉合理约束
      const thirdCallMessages = capturedPrompts[2] as Array<{
        role: string;
        content?: string;
      }>;
      const repairSysMsg = thirdCallMessages.find(
        (m) =>
          m.role === 'system' &&
          typeof m.content === 'string' &&
          m.content.includes('propose_plan 校验失败'),
      );
      expect(repairSysMsg?.content).toContain('不要随意删除合理约束');
      expect(repairSysMsg?.content).not.toContain('无法确定的约束删掉');

      // 验证最终落库包含 itemFlags 和 advisoryReview
      const planSave = sessionUpdates.find((u) => u.plan && u.citationAudit);
      expect(planSave).toBeDefined();
      expect(planSave.citationAudit.itemFlags).toEqual([
        expect.objectContaining({
          section: 'constraint',
          key: 'fat',
          valueSourceGrade: 'CLINICAL_JUDGMENT',
          quoteStatus: 'NOT_APPLICABLE',
        }),
      ]);
      expect(planSave.citationAudit.advisoryReview).toMatchObject({
        status: 'HAS_NOTES',
        notes: [
          expect.objectContaining({
            severity: 'INFO',
            targetKey: 'fat',
          }),
        ],
      });
      expect((mockReviewer.review as jest.Mock).mock.calls).toHaveLength(1);
    });
  });
});
