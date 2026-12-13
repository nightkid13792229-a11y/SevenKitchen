import {
  AGENT_TOOLS,
  executeTool,
  type ToolExecutionContext,
} from '../../../src/application/recipe-designer/agent/tools';
import {
  collectAcademicUrlStatusMap,
  collectVerifiedAcademicUrls,
  normalizeAcademicStatusKey,
  normalizeAcademicUrl,
  type AcademicReadStatus,
  type AcademicUrlStatus,
  type AcademicUrlStatusEntry,
} from '../../../src/application/recipe-designer/agent/citation-audit';
import { AcademicWebSearchService } from '../../../src/application/recipe-designer/agent/academic-web-search.service';

function buildMinimalContext(
  academicSearch?: AcademicWebSearchService,
): ToolExecutionContext {
  return {
    port: {} as any,
    catalog: {} as any,
    knowledge: {} as any,
    academicSearch,
    onAsk: jest.fn(),
  };
}

describe('academic_web_read tool contract & citation-audit status map', () => {
  it('exposes sectionIndex and updated maxChars bounds in AGENT_TOOLS definition', () => {
    const def = AGENT_TOOLS.find(
      (tool) => tool.function.name === 'academic_web_read',
    );
    expect(def).toBeDefined();
    const props = (def!.function.parameters as any).properties;
    expect(props.sectionIndex).toMatchObject({
      type: 'integer',
      minimum: 0,
    });
    expect(props.maxChars).toMatchObject({
      type: 'integer',
      minimum: 500,
      maximum: 12000,
    });
  });

  it('forwards sectionIndex, surfaces readStatus/sections in summary, and caps returned content at 12,000 chars', async () => {
    const readMock = jest.fn().mockResolvedValue({
      url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
      host: 'pmc.ncbi.nlm.nih.gov',
      title: 'Canine Biliary Sludge Review',
      readStatus: 'FULL_TEXT',
      sourceChannel: 'pmc_efetch',
      content: 'X'.repeat(15_000), // 故意超出 12,000 检验工具层二次兜底
      sections: [
        { index: 0, title: 'Introduction', charLength: 4000 },
        { index: 1, title: 'Dietary Management', charLength: 3200 },
        { index: 2, title: 'Conclusions', charLength: 1800 },
      ],
      truncated: false,
    });

    const outcome = await executeTool(
      'academic_web_read',
      {
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
        maxChars: 12000,
        sectionIndex: 1,
      },
      buildMinimalContext({ read: readMock } as any),
    );

    expect(readMock).toHaveBeenCalledWith({
      url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
      maxChars: 12000,
      sectionIndex: 1,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const data = outcome.data as any;
      expect(data.content.length).toBeLessThanOrEqual(12_000);
      expect(data.truncated).toBe(true);
      expect(outcome.summary).toContain('已读取完整正文');
      expect(outcome.summary).toContain('PMC 官方接口');
      expect(outcome.summary).toContain('第 1 节');
    }
  });

  it('formats ABSTRACT_ONLY summary clearly and converts FAILED readStatus into tool failure', async () => {
    const abstractOutcome = await executeTool(
      'academic_web_read',
      { url: 'https://avmajournals.avma.org/doi/10.2460/javma.24.08.0512' },
      buildMinimalContext({
        read: jest.fn().mockResolvedValue({
          url: 'https://avmajournals.avma.org/doi/10.2460/javma.24.08.0512',
          resolvedUrl: 'https://pubmed.ncbi.nlm.nih.gov/39123456/',
          host: 'avmajournals.avma.org',
          title: 'JAVMA Biliary Sludge Review',
          readStatus: 'ABSTRACT_ONLY',
          sourceChannel: 'europepmc_search',
          content: 'Abstract content...',
          truncated: false,
          note: '闭源期刊无开放全文，已返回 PubMed 正式摘要',
        }),
      } as any),
    );

    expect(abstractOutcome.ok).toBe(true);
    if (abstractOutcome.ok) {
      expect(abstractOutcome.summary).toContain('已读取正式摘要');
      expect(abstractOutcome.summary).toContain('闭源期刊无开放全文');
    }

    const failedOutcome = await executeTool(
      'academic_web_read',
      { url: 'https://avmajournals.avma.org/doi/10.2460/javma.00.00.0000' },
      buildMinimalContext({
        read: jest.fn().mockResolvedValue({
          url: 'https://avmajournals.avma.org/doi/10.2460/javma.00.00.0000',
          host: 'avmajournals.avma.org',
          title: 'Blocked Page',
          readStatus: 'FAILED',
          content: '',
          truncated: false,
          note: '目标页面触发人机验证',
        }),
      } as any),
    );
    expect(failedOutcome.ok).toBe(false);
    if (!failedOutcome.ok) {
      expect(failedOutcome.error?.code).toBe('TOOL_FAILED');
      expect(failedOutcome.error?.message).toContain('人机验证');
    }
  });

  it('tracks SEARCH_ONLY -> FAILED downgrade, recovery on later success, and bidirectional url <-> resolvedUrl binding', () => {
    const javmaUrl = 'https://avmajournals.avma.org/doi/10.2460/javma.24.08.0512';
    const pmcUrl = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/';
    const blockedUrl = 'https://www.sciencedirect.com/science/article/pii/S00000001';
    const unreadUrl = 'https://www.merckvetmanual.com/digestive-system/biliary-sludge';

    const messages = [
      // 1. 搜索返回 3 个链接 -> 均为 SEARCH_ONLY
      {
        role: 'TOOL',
        toolName: 'academic_web_search',
        toolResult: {
          ok: true,
          data: {
            results: [
              { title: 'JAVMA Review', url: javmaUrl },
              { title: 'Blocked Paper', url: blockedUrl },
              { title: 'Merck Manual', url: unreadUrl },
            ],
          },
        },
      },
      // 2. blockedUrl 读取失败 -> 从 SEARCH_ONLY 降级为 FAILED
      {
        role: 'TOOL',
        toolName: 'academic_web_read',
        toolArgs: { url: blockedUrl },
        toolResult: {
          ok: false,
          error: { code: 'TOOL_FAILED', message: '站点返回 403 且无开放副本' },
        },
      },
      // 3. javmaUrl 首次读取失败 -> 暂为 FAILED
      {
        role: 'TOOL',
        toolName: 'academic_web_read',
        toolArgs: { url: javmaUrl },
        toolResult: {
          ok: false,
          error: { code: 'TOOL_FAILED', message: '超时' },
        },
      },
      // 4. javmaUrl 重试通过开放索引命中 PMC 全文 -> 恢复为 FULL_TEXT 且双向绑定 javmaUrl <-> pmcUrl
      {
        role: 'TOOL',
        toolName: 'academic_web_read',
        toolArgs: { url: javmaUrl },
        toolResult: {
          ok: true,
          data: {
            url: javmaUrl,
            resolvedUrl: pmcUrl,
            readStatus: 'FULL_TEXT',
            sourceChannel: 'pmc_efetch',
            title: 'Canine Biliary Sludge Open Copy',
          },
        },
      },
      // 5. 后续再次搜索出现 javmaUrl，不应把已有的 FULL_TEXT 降回 SEARCH_ONLY
      {
        role: 'TOOL',
        toolName: 'academic_web_search',
        toolResult: {
          ok: true,
          data: { results: [{ title: 'JAVMA Review', url: javmaUrl }] },
        },
      },
    ];

    const statusMap = collectAcademicUrlStatusMap(messages);

    expect(statusMap.get(normalizeAcademicStatusKey(unreadUrl)!)?.status).toBe(
      'SEARCH_ONLY',
    );
    expect(statusMap.get(normalizeAcademicStatusKey(blockedUrl)!)?.status).toBe(
      'FAILED',
    );
    expect(statusMap.get(normalizeAcademicStatusKey(blockedUrl)!)?.note).toContain(
      '403',
    );

    const javmaEntry: AcademicUrlStatusEntry | undefined = statusMap.get(
      normalizeAcademicStatusKey(javmaUrl)!,
    );
    const pmcEntry = statusMap.get(normalizeAcademicUrl(pmcUrl)!);
    const pmcEntryWithoutSlash = statusMap.get(
      normalizeAcademicUrl(pmcUrl.replace(/\/+$/u, ''))!,
    );
    const expectedStatus: AcademicReadStatus = 'FULL_TEXT';
    const expectedLifecycle: AcademicUrlStatus = expectedStatus;
    expect(javmaEntry?.status).toBe(expectedLifecycle);
    expect(javmaEntry?.resolvedUrl).toBe(pmcUrl);
    expect(javmaEntry?.normalizedUrl).toBe(normalizeAcademicUrl(javmaUrl));
    // 失败后重试成功升级为 FULL_TEXT 时，必须清除旧 FAILED 的报错 note（超时）
    expect(javmaEntry?.note).toBeUndefined();
    expect(pmcEntry?.status).toBe('FULL_TEXT');
    expect(pmcEntry?.resolvedUrl).toBe(javmaUrl);
    expect(pmcEntry?.normalizedUrl).toBe(
      'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938',
    );
    expect(pmcEntry?.note).toBeUndefined();
    expect(pmcEntryWithoutSlash).toBe(pmcEntry);
  });

  it('clears stale FAILED note on upgrade while preserving fallback title, and binds distinct argsUrl/dataUrl/resolvedUrl together', () => {
    const argsUrl = 'https://doi.org/10.2460/javma.24.08.0512/';
    const dataUrl = 'https://avmajournals.avma.org/doi/10.2460/javma.24.08.0512';
    const resolvedUrl = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/';

    const messages = [
      {
        role: 'TOOL',
        toolName: 'academic_web_search',
        toolResult: {
          ok: true,
          data: {
            results: [
              {
                title: 'Original Search Title',
                url: 'https://doi.org/10.2460/javma.24.08.0512',
              },
            ],
          },
        },
      },
      {
        role: 'TOOL',
        toolName: 'academic_web_read',
        toolArgs: { url: argsUrl },
        toolResult: {
          ok: false,
          error: { code: 'TOOL_FAILED', message: '首次抓取超时' },
        },
      },
      {
        role: 'TOOL',
        toolName: 'academic_web_read',
        toolArgs: { url: argsUrl },
        toolResult: {
          ok: true,
          data: {
            url: dataUrl,
            resolvedUrl,
            readStatus: 'FULL_TEXT',
            sourceChannel: 'pmc_efetch',
            // 故意不传 title 和 note，验证保留旧 title 兜底且彻底清除旧 FAILED note
          },
        },
      },
    ];

    const statusMap = collectAcademicUrlStatusMap(messages);

    const argsEntry = statusMap.get(normalizeAcademicUrl(argsUrl)!);
    const dataEntry = statusMap.get(normalizeAcademicUrl(dataUrl)!);
    const resolvedEntry = statusMap.get(normalizeAcademicUrl(resolvedUrl)!);

    expect(argsEntry?.status).toBe('FULL_TEXT');
    expect(argsEntry?.note).toBeUndefined();
    expect(argsEntry?.title).toBe('Original Search Title');
    expect(argsEntry?.normalizedUrl).toBe(
      'https://doi.org/10.2460/javma.24.08.0512',
    );
    expect(argsEntry?.resolvedUrl).toBe(resolvedUrl);

    expect(dataEntry?.status).toBe('FULL_TEXT');
    expect(dataEntry?.note).toBeUndefined();
    expect(dataEntry?.normalizedUrl).toBe(dataUrl);
    expect(dataEntry?.resolvedUrl).toBe(resolvedUrl);

    expect(resolvedEntry?.status).toBe('FULL_TEXT');
    expect(resolvedEntry?.note).toBeUndefined();
    expect(resolvedEntry?.normalizedUrl).toBe(
      'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938',
    );
    expect(resolvedEntry?.resolvedUrl).toBe(dataUrl);
  });

  it('collectVerifiedAcademicUrls includes resolvedUrl on success and skips FAILED results', () => {
    const okUrls = collectVerifiedAcademicUrls('academic_web_read', {
      url: 'https://avmajournals.avma.org/doi/10.2460/javma.24.08.0512',
      resolvedUrl: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
      readStatus: 'FULL_TEXT',
    });
    expect(okUrls).toContain(
      'https://avmajournals.avma.org/doi/10.2460/javma.24.08.0512',
    );
    expect(okUrls).toContain(
      'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
    );

    const failedUrls = collectVerifiedAcademicUrls('academic_web_read', {
      url: 'https://www.sciencedirect.com/science/article/pii/S00000001',
      readStatus: 'FAILED',
    });
    expect(failedUrls).toEqual([]);
  });
});
