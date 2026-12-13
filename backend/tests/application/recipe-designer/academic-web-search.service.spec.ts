jest.mock('node:dns/promises', () => ({
  lookup: jest.fn(),
}));

import * as dns from 'node:dns/promises';
import {
  AcademicWebSearchService,
  assembleStructuredDocument,
  isAllowedAcademicHost,
  isAntiBotOrPaywallShell,
  isPrivateOrLoopbackHost,
  parseJatsXml,
} from '../../../src/application/recipe-designer/agent/academic-web-search.service';

/**
 * 构造一份最小合法 PDF 1.4 二进制 Buffer，支持填充至指定最小字节数（如 >600KB），
 * 用于端到端验证 pdf-parse 解析开放学术 PDF（无需 mock pdf-parse）。
 */
function buildRealPdfBuffer(lines: string[], minBytes = 0): Buffer {
  const escapedLines = lines.map((line) =>
    line.replace(/\\/gu, '\\\\').replace(/\(/gu, '\\(').replace(/\)/gu, '\\)'),
  );
  const textCommands = [
    'BT',
    '/F1 11 Tf',
    '40 760 Td',
    '14 TL',
    ...escapedLines.map((line, i) => (i === 0 ? `(${line}) Tj` : `T* (${line}) Tj`)),
    'ET',
  ].join('\n');

  const paddingNeeded = Math.max(0, minBytes - textCommands.length - 600);
  const paddingComment =
    paddingNeeded > 0 ? `\n%${'P'.repeat(paddingNeeded)}\n` : '';
  const streamContent = `${textCommands}${paddingComment}`;

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'utf8');
}

function buildSamplePmcJatsXml(): string {
  const longIntro =
    'Canine gallbladder mucocele and biliary sludge are increasingly recognized hepatobiliary disorders in dogs. '.repeat(
      140,
    );
  const longMethods =
    'Retrospective and prospective veterinary cohorts were evaluated by abdominal ultrasonography and serum biochemistry. '.repeat(
      40,
    );
  return `<?xml version="1.0" encoding="UTF-8"?>
<pmc-articleset>
  <article>
    <front>
      <journal-meta>
        <journal-title-group>
          <journal-title>Journal of Veterinary Internal Medicine</journal-title>
        </journal-title-group>
      </journal-meta>
      <article-meta>
        <title-group>
          <article-title>Nutritional and Clinical Management of Canine Gallbladder Sludge and Mucocele</article-title>
        </title-group>
        <contrib-group>
          <contrib><name><surname>Smith</surname><given-names>Jane</given-names></name></contrib>
          <aff>Department of Small Animal Clinical Sciences, University of Veterinary Medicine</aff>
        </contrib-group>
        <pub-date pub-type="epub"><year>2025</year></pub-date>
        <abstract>
          <sec>
            <title>Background</title>
            <p>Gallbladder sludge is common in older dogs and may progress to mucocele.</p>
          </sec>
          <sec>
            <title>Conclusions</title>
            <p>Moderate fat restriction, omega-3 fatty acids, and balanced methionine support hepatobiliary health.</p>
          </sec>
        </abstract>
      </article-meta>
    </front>
    <body>
      <sec id="sec1">
        <title>Introduction</title>
        <p>${longIntro}</p>
      </sec>
      <sec id="sec2">
        <title>Materials and Methods</title>
        <p>${longMethods}</p>
        <sec id="sec2-1">
          <title>Ultrasonographic Grading</title>
          <p>Sludge volume was scored from grade 1 to grade 4 with standardized fasting intervals.</p>
        </sec>
      </sec>
      <sec id="sec3">
        <title>Dietary Management and Clinical Summary</title>
        <p>Dogs with biliary sludge without severe hyperlipidemia benefit from moderate dietary fat restriction (12&#x02013;20% DM) and EPA/DHA omega-3 supplementation.</p>
        <table-wrap id="tab1">
          <label>Table 1</label>
          <caption><p>Key Nutritional Targets for Canine Biliary Sludge</p></caption>
          <table>
            <thead><tr><th>Nutrient</th><th>Target</th></tr></thead>
            <tbody>
              <tr><td>Dietary Fat</td><td>&#x02264; 20% DM</td></tr>
              <tr><td>Methionine + Cystine</td><td>Adequate FEDIAF maintenance</td></tr>
            </tbody>
          </table>
        </table-wrap>
      </sec>
      <sec id="sec4">
        <title>Conclusions</title>
        <p>Individualized moderate fat restriction paired with soluble fiber and omega-3 fatty acids improves clinical stability in canine biliary sludge.</p>
      </sec>
    </body>
    <back>
      <ack><p>This work was funded by Example Veterinary Grant #99999 and acknowledged staff.</p></ack>
      <ref-list>
        <title>References</title>
        <ref id="r1"><mixed-citation>DO_NOT_INCLUDE_REFERENCE_TOKEN_987654</mixed-citation></ref>
      </ref-list>
    </back>
  </article>
</pmc-articleset>`;
}

describe('AcademicWebSearchService', () => {
  it('validates academic allowlist (including new official publisher/API hosts) and blocks marketing/self-media/private hosts', () => {
    expect(isAllowedAcademicHost('pubmed.ncbi.nlm.nih.gov')).toBe(true);
    expect(isAllowedAcademicHost('pmc.ncbi.nlm.nih.gov')).toBe(true);
    expect(isAllowedAcademicHost('eutils.ncbi.nlm.nih.gov')).toBe(true);
    expect(isAllowedAcademicHost('www.ebi.ac.uk')).toBe(true);
    expect(isAllowedAcademicHost('api.openalex.org')).toBe(true);
    expect(isAllowedAcademicHost('mdpi-res.com')).toBe(true);
    expect(isAllowedAcademicHost('cdn.mdpi-res.com')).toBe(true);
    expect(isAllowedAcademicHost('jstage.jst.go.jp')).toBe(true);
    expect(isAllowedAcademicHost('avmajournals.avma.org')).toBe(true);
    expect(isAllowedAcademicHost('merckvetmanual.com')).toBe(true);
    expect(isAllowedAcademicHost('www.msdvetmanual.com')).toBe(true);
    expect(isAllowedAcademicHost('vetnutrition.tufts.edu')).toBe(true);
    expect(isAllowedAcademicHost('journals.plos.org')).toBe(true);
    expect(isAllowedAcademicHost('europepmc.org')).toBe(true);
    expect(isAllowedAcademicHost('doi.org')).toBe(true);
    expect(isAllowedAcademicHost('vet.osu.edu')).toBe(true);
    expect(isAllowedAcademicHost('www.rvc.ac.uk')).toBe(true);
    expect(isAllowedAcademicHost('vet.sydney.edu.au')).toBe(true);

    expect(isAllowedAcademicHost('www.zhihu.com')).toBe(false);
    expect(isAllowedAcademicHost('www.xiaohongshu.com')).toBe(false);
    expect(isAllowedAcademicHost('mp.weixin.qq.com')).toBe(false);
    expect(isAllowedAcademicHost('www.royalcanin.com')).toBe(false);
    expect(isAllowedAcademicHost('r.jina.ai')).toBe(false);
    expect(isAllowedAcademicHost('127.0.0.1')).toBe(false);
    expect(isAllowedAcademicHost('localhost')).toBe(false);
  });

  it('keeps authoritative veterinary/academic domains and filters out marketing/self-media domains', async () => {
    const webSearch = {
      search: jest.fn().mockResolvedValue({
        query: 'canine epiphora porphyrin nutrition',
        results: [
          {
            title: 'Canine epiphora and tear staining review',
            url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
            summary: 'Peer-reviewed review on porphyrin tear staining in dogs.',
          },
          {
            title: '泪痕怎么调理？小红书攻略',
            url: 'https://www.xiaohongshu.com/explore/abc',
            summary: '种草软文',
          },
          {
            title: '狗泪痕吃什么狗粮好 - 知乎',
            url: 'https://www.zhihu.com/question/123',
            summary: '社区讨论',
          },
          {
            title: 'Epiphora - Merck Veterinary Manual',
            url: 'https://www.merckvetmanual.com/eye-diseases/epiphora',
            summary: 'Clinical veterinary manual reference.',
          },
          {
            title: 'Brand Tear Stain Guide',
            url: 'https://www.royalcanin.com/us/dogs/tear-stains',
            summary: 'Commercial pet food blog',
          },
        ],
      }),
    };

    const service = new AcademicWebSearchService(undefined, webSearch as any);
    const result = await service.search({
      query: 'canine epiphora porphyrin nutrition',
    });

    expect(result.results.map((r) => r.host)).toEqual([
      'pubmed.ncbi.nlm.nih.gov',
      'www.merckvetmanual.com',
    ]);
    expect(result.filteredOutCount).toBe(3);
  });

  it('rejects reading non-academic or private-network URLs', async () => {
    const service = new AcademicWebSearchService(undefined);
    await expect(
      service.read({ url: 'https://www.zhihu.com/question/123' }),
    ).rejects.toThrow(/非可信学术来源/);
    await expect(
      service.read({ url: 'http://127.0.0.1:3011/secret' }),
    ).rejects.toThrow(/不允许访问/);
    await expect(
      service.read({ url: 'http://192.168.1.10/admin' }),
    ).rejects.toThrow(/不允许访问/);
  });

  it('reads and truncates allowed academic URLs safely', async () => {
    const pageFetcher = jest.fn().mockResolvedValue({
      title: 'PubMed Study',
      content: 'A'.repeat(2000),
    });
    const service = new AcademicWebSearchService(
      undefined,
      undefined,
      pageFetcher,
    );
    const res = await service.read({
      url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
      maxChars: 600,
    });
    expect(res.host).toBe('pubmed.ncbi.nlm.nih.gov');
    expect(res.readStatus).toBe('FULL_TEXT');
    expect(res.content).toHaveLength(600);
    expect(res.truncated).toBe(true);
  });

  it('blocks IPv6 hex-mapped loopback, full fe80::/10 link-local, and ff00::/8 multicast addresses', () => {
    expect(isPrivateOrLoopbackHost('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrLoopbackHost('::ffff:a00:1')).toBe(true);
    expect(isPrivateOrLoopbackHost('fe90::1')).toBe(true);
    expect(isPrivateOrLoopbackHost('febf::1')).toBe(true);
    expect(isPrivateOrLoopbackHost('ff02::1')).toBe(true);
    expect(isPrivateOrLoopbackHost('2606:4700:4700::1111')).toBe(false);
  });

  it('rejects unsafe 3xx redirects (non-academic host, non-http scheme, private IP) and private DNS rebinding without falling back to r.jina.ai', async () => {
    const lookupMock = dns.lookup as unknown as jest.Mock;
    lookupMock.mockResolvedValue([{ address: '130.14.29.110', family: 4 }]);
    const originalFetch = global.fetch;

    try {
      const fetchMock = jest.fn();
      global.fetch = fetchMock as any;
      const service = new AcademicWebSearchService(undefined);

      // 1. Redirect to non-academic marketing/community host
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://www.zhihu.com/question/999' },
        }),
      );
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/非可信学术来源/);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 2. Redirect to non-http/https scheme (must NOT swallow error & retry r.jina.ai)
      fetchMock.mockClear();
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'file:///etc/passwd' },
        }),
      );
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/不允许重定向/);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 3. Redirect to private loopback IP
      fetchMock.mockClear();
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:3011/internal' },
        }),
      );
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/不允许访问/);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 4. Redirect to URL carrying username/password credentials and cancel unread redirect body
      fetchMock.mockClear();
      const cancelMock = jest.fn().mockResolvedValue(undefined);
      fetchMock.mockResolvedValueOnce({
        status: 302,
        ok: false,
        headers: new Headers({
          location: 'https://user:secret@pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
        }),
        body: { cancel: cancelMock },
      });
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/不允许重定向|认证凭据/);
      expect(cancelMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 5. DNS rebinding returning IPv6 hex-mapped loopback (::ffff:7f00:1)
      fetchMock.mockClear();
      lookupMock.mockResolvedValueOnce([{ address: '::ffff:7f00:1', family: 6 }]);
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/已拦截访问|不允许访问/);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
      lookupMock.mockReset();
    }
  });

  describe('PMC / Europe PMC official JATS XML channel & structured extraction', () => {
    const originalFetch = global.fetch;
    let lookupMock: jest.Mock;
    let fetchMock: jest.Mock;

    beforeEach(() => {
      lookupMock = dns.lookup as unknown as jest.Mock;
      lookupMock.mockResolvedValue([{ address: '130.14.29.110', family: 4 }]);
      fetchMock = jest.fn();
      global.fetch = fetchMock as any;
    });

    afterEach(() => {
      global.fetch = originalFetch;
      lookupMock.mockReset();
    });

    it('reads PMC URL via NCBI JATS XML, strips references/ack/aff, preserves Abstract + TOC + Clinical Summary/Table/Conclusions even when Introduction is huge', async () => {
      const sampleXml = buildSamplePmcJatsXml();
      fetchMock.mockResolvedValueOnce(
        new Response(sampleXml, {
          status: 200,
          headers: { 'content-type': 'application/xml; charset=utf-8' },
        }),
      );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
        maxChars: 3500,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toContain(
        'eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=PMC11768938&retmode=xml',
      );
      expect(res.readStatus).toBe('FULL_TEXT');
      expect(res.sourceChannel).toBe('pmc_efetch');
      expect(res.title).toContain('Canine Gallbladder Sludge');
      expect(res.content.length).toBeLessThanOrEqual(3500);
      expect(res.truncated).toBe(true);
      expect(res.sections?.map((s) => s.title)).toEqual([
        'Introduction',
        'Materials and Methods',
        'Dietary Management and Clinical Summary',
        'Conclusions',
      ]);

      // 核心摘要、表格（含实体解码后的 ≤ / –）、临床管理与结论必须保留
      expect(res.content).toContain('【Abstract】');
      expect(res.content).toContain('【Sections (4)】');
      expect(res.content).toContain('12–20% DM');
      expect(res.content).toContain('≤ 20% DM');
      expect(res.content).toContain('Methionine + Cystine');
      expect(res.content).toContain('improves clinical stability in canine biliary sludge');

      // 参考文献、致谢与作者机构必须剔除
      expect(res.content).not.toContain('DO_NOT_INCLUDE_REFERENCE_TOKEN_987654');
      expect(res.content).not.toContain('Example Veterinary Grant');
      expect(res.content).not.toContain('Department of Small Animal Clinical Sciences');
    });

    it('falls back to Europe PMC fullTextXML when NCBI efetch fails', async () => {
      const sampleXml = buildSamplePmcJatsXml();
      fetchMock
        .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
        .mockResolvedValueOnce(
          new Response(sampleXml, {
            status: 200,
            headers: { 'content-type': 'application/xml' },
          }),
        );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://europepmc.org/article/PMC/PMC11768938',
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1][0])).toBe(
        'https://www.ebi.ac.uk/europepmc/webservices/rest/PMC11768938/fullTextXML',
      );
      expect(res.readStatus).toBe('FULL_TEXT');
      expect(res.sourceChannel).toBe('europepmc_xml');
      expect(res.content).toContain('Key Nutritional Targets');
    });

    it('supports on-demand continuation by sectionIndex', async () => {
      const sampleXml = buildSamplePmcJatsXml();
      fetchMock
        .mockResolvedValueOnce(
          new Response(sampleXml, {
            status: 200,
            headers: { 'content-type': 'application/xml' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(sampleXml, {
            status: 200,
            headers: { 'content-type': 'application/xml' },
          }),
        );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
        sectionIndex: 1,
        maxChars: 8000,
      });

      expect(res.readStatus).toBe('FULL_TEXT');
      expect(res.truncated).toBe(false);
      expect(res.content).toContain('【Section 1/3: Materials and Methods】');
      expect(res.content).toContain('Ultrasonographic Grading');
      expect(res.content).toContain('scored from grade 1 to grade 4');

      // 单节超限时受 maxChars 控制并标记 truncated
      const capped = await service.read({
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/',
        sectionIndex: 1,
        maxChars: 1200,
      });
      expect(capped.truncated).toBe(true);
      expect(capped.content.length).toBeLessThanOrEqual(1200);
    });

    it('returns ABSTRACT_ONLY honestly when PMC JATS XML only contains abstract without body', async () => {
      const abstractOnlyXml = `
        <pmc-articleset><article><front><article-meta>
          <title-group><article-title>Copyright Restricted PMC Paper</article-title></title-group>
          <abstract><p>This article only exposes its official abstract in XML due to publisher restrictions on full-text download.</p></abstract>
        </article-meta></front></article></pmc-articleset>
      `;
      fetchMock
        .mockResolvedValueOnce(new Response(abstractOnlyXml, { status: 200 }))
        .mockResolvedValueOnce(new Response('Not Found', { status: 404 }));

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9999999/',
      });

      expect(res.readStatus).toBe('ABSTRACT_ONLY');
      expect(res.sourceChannel).toBe('pmc_efetch');
      expect(res.content).toContain('official abstract in XML');
      expect(res.note).toMatch(/摘要/);
    });

    it('extracts standalone <floats-group> tables from JATS XML', () => {
      const xmlWithFloats = `
        <article>
          <front><article-meta><title-group><article-title>Float Tables Paper</article-title></title-group></article-meta></front>
          <body><sec><title>Discussion</title><p>${'Canine nutrition findings. '.repeat(20)}</p></sec></body>
          <floats-group>
            <table-wrap id="t2">
              <label>Table 2</label>
              <caption><p>Fat Limits by Clinical Stage</p></caption>
              <table><tr><th>Stage</th><th>Fat % DM</th></tr><tr><td>Moderate</td><td>15-20%</td></tr></table>
            </table-wrap>
          </floats-group>
        </article>
      `;
      const doc = parseJatsXml(xmlWithFloats);
      expect(doc?.sections.some((s) => s.title.includes('Tables') && s.content.includes('15-20%'))).toBe(true);
    });

    it('does NOT classify copyright-restricted title-only PMC XML as ABSTRACT_ONLY and falls back to Europe PMC XML / Search', async () => {
      const titleOnlyRestrictedXml = `
        <pmc-articleset><article><front><article-meta>
          <title-group><article-title>Copyright Restricted Title-Only PMC Paper</article-title></title-group>
        </article-meta></front></article></pmc-articleset>
      `;
      const tinyAbstractRestrictedXml = `
        <pmc-articleset><article><front><article-meta>
          <title-group><article-title>Tiny Abstract Stub</article-title></title-group>
          <abstract><p>Abstract not available.</p></abstract>
        </article-meta></front></article></pmc-articleset>
      `;

      expect(parseJatsXml(titleOnlyRestrictedXml)).toBeNull();
      expect(parseJatsXml(tinyAbstractRestrictedXml)).toBeNull();

      // 场景 A：NCBI 返回仅标题受限 XML、Europe PMC XML 404 -> 回退 Europe PMC Search 拿到真实摘要
      fetchMock
        .mockResolvedValueOnce(new Response(titleOnlyRestrictedXml, { status: 200 }))
        .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              resultList: {
                result: [
                  {
                    id: 'PMC8888888',
                    source: 'PMC',
                    pmid: '38111111',
                    title: 'Copyright Restricted Title-Only PMC Paper',
                    journalTitle: 'Journal of Small Animal Practice',
                    pubYear: '2024',
                    abstractText:
                      'Dietary fat moderation and omega-3 fatty acid supplementation reduced canine gallbladder sludge progression in a prospective 24-week cohort.',
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );

      const service = new AcademicWebSearchService(undefined);
      const searchFallbackRes = await service.read({
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8888888/',
      });

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(searchFallbackRes.readStatus).toBe('ABSTRACT_ONLY');
      expect(searchFallbackRes.sourceChannel).toBe('europepmc_search');
      expect(searchFallbackRes.content).toContain('prospective 24-week cohort');

      // 场景 B：NCBI 返回仅标题受限 XML、Europe PMC fullTextXML 返回完整正文 -> 升级 FULL_TEXT
      fetchMock.mockClear();
      fetchMock
        .mockResolvedValueOnce(new Response(titleOnlyRestrictedXml, { status: 200 }))
        .mockResolvedValueOnce(new Response(buildSamplePmcJatsXml(), { status: 200 }));

      const xmlFallbackRes = await service.read({
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8888888/',
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(xmlFallbackRes.readStatus).toBe('FULL_TEXT');
      expect(xmlFallbackRes.sourceChannel).toBe('europepmc_xml');
      expect(xmlFallbackRes.content).toContain('Key Nutritional Targets');
    });

    it('handles <sec-meta>, <table-wrap-group>, <table-wrap-foot>, and preserves $& / $$ tokens in tables', () => {
      const trickyXml = `
        <article>
          <front><article-meta><title-group><article-title>Complex JATS Tag Boundaries</article-title></title-group></article-meta></front>
          <body>
            <sec id="s1">
              <sec-meta><contrib-group><contrib>Ignored Meta</contrib></contrib-group></sec-meta>
              <title>Results</title>
              <p>${'Clinical trial measurements in adult dogs. '.repeat(10)}</p>
              <table-wrap-group id="twg1">
                <table-wrap id="t1">
                  <label>Table 1</label>
                  <caption><p>Cost &amp; Dose Markers ($&amp; and $$ literal)</p></caption>
                  <table>
                    <tr><th>Metric</th><th>Value</th></tr>
                    <tr><td>Marker</td><td>$&amp; / $$ / $10</td></tr>
                  </table>
                  <table-wrap-foot><p>Footnotes preserved safely.</p></table-wrap-foot>
                </table-wrap>
              </table-wrap-group>
            </sec>
          </body>
        </article>
      `;
      const doc = parseJatsXml(trickyXml);
      expect(doc).not.toBeNull();
      expect(doc!.sections).toHaveLength(1);
      expect(doc!.sections[0].title).toBe('Results');
      expect(doc!.sections[0].hasTable).toBe(true);
      expect(doc!.sections[0].content).toContain('$& / $$ / $10');
      expect(doc!.sections[0].content).toContain('Footnotes preserved safely.');
      expect(doc!.sections[0].content).not.toContain('<table-wrap');
    });

    it('uses full remaining budget for the last or single section in assembleStructuredDocument', () => {
      const singleSectionDoc = {
        title: 'Single Long Section Study',
        sections: [
          {
            title: 'Article Content',
            content: 'Biliary sludge clinical evidence word. '.repeat(200),
          },
        ],
      };
      const assembled = assembleStructuredDocument(singleSectionDoc, {
        maxChars: 3000,
      });
      expect(assembled.truncated).toBe(true);
      expect(assembled.content.length).toBeGreaterThan(2600);
      expect(assembled.content.length).toBeLessThanOrEqual(3000);
    });
  });

  describe('PubMed channel, PDF redirect channel, anti-bot dual check, and closed-journal fallback', () => {
    const originalFetch = global.fetch;
    let lookupMock: jest.Mock;
    let fetchMock: jest.Mock;

    beforeEach(() => {
      lookupMock = dns.lookup as unknown as jest.Mock;
      lookupMock.mockResolvedValue([{ address: '130.14.29.110', family: 4 }]);
      fetchMock = jest.fn();
      global.fetch = fetchMock as any;
    });

    afterEach(() => {
      global.fetch = originalFetch;
      lookupMock.mockReset();
    });

    it('upgrades PubMed URL to PMC FULL_TEXT when linked PMCID exists and sets resolvedUrl', async () => {
      const pubmedXml = `
        <PubmedArticleSet><PubmedArticle>
          <MedlineCitation><Article>
            <ArticleTitle>Canine Biliary Sludge Study</ArticleTitle>
            <Abstract><AbstractText>Short abstract text.</AbstractText></Abstract>
          </Article></MedlineCitation>
          <PubmedData><ArticleIdList>
            <ArticleId IdType="pubmed">39999999</ArticleId>
            <ArticleId IdType="pmc">PMC11768938</ArticleId>
          </ArticleIdList></PubmedData>
        </PubmedArticle></PubmedArticleSet>
      `;
      fetchMock
        .mockResolvedValueOnce(new Response(pubmedXml, { status: 200 }))
        .mockResolvedValueOnce(new Response(buildSamplePmcJatsXml(), { status: 200 }));

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://pubmed.ncbi.nlm.nih.gov/39999999/',
      });

      expect(res.readStatus).toBe('FULL_TEXT');
      expect(res.sourceChannel).toBe('pmc_efetch');
      expect(res.url).toBe('https://pubmed.ncbi.nlm.nih.gov/39999999/');
      expect(res.resolvedUrl).toBe('https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/');
      expect(res.content).toContain('Key Nutritional Targets');
    });

    it('returns ABSTRACT_ONLY for PubMed URL without linked PMCID', async () => {
      const pubmedXml = `
        <PubmedArticleSet><PubmedArticle>
          <MedlineCitation><Article>
            <Journal><Title>JAVMA</Title></Journal>
            <ArticleTitle>Canine Gallbladder Mucocele Review</ArticleTitle>
            <Abstract>
              <AbstractText Label="OBJECTIVE">To review dietary fat management in dogs with gallbladder sludge.</AbstractText>
              <AbstractText Label="CONCLUSIONS">Moderate fat restriction is recommended alongside clinical monitoring.</AbstractText>
            </Abstract>
          </Article></MedlineCitation>
        </PubmedArticle></PubmedArticleSet>
      `;
      fetchMock.mockResolvedValueOnce(new Response(pubmedXml, { status: 200 }));

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://pubmed.ncbi.nlm.nih.gov/38888888/',
      });

      expect(res.readStatus).toBe('ABSTRACT_ONLY');
      expect(res.sourceChannel).toBe('pubmed_efetch');
      expect(res.content).toContain('OBJECTIVE: To review dietary fat management');
      expect(res.content).toContain('CONCLUSIONS: Moderate fat restriction');
    });

    it('isolates <ReferenceList> in PubMed XML so reference PMCID and <Title>References</Title> never hijack the paper', async () => {
      const pubmedXmlWithReferences = `
        <PubmedArticleSet><PubmedArticle>
          <MedlineCitation><Article>
            <Journal>
              <JournalIssue><PubDate><Year>2025</Year></PubDate></JournalIssue>
              <Title>Journal of Veterinary Internal Medicine</Title>
            </Journal>
            <ArticleTitle>Original Closed-Access Canine Biliary Sludge Paper</ArticleTitle>
            <Abstract>
              <AbstractText Label="BACKGROUND">Own abstract content evaluating moderate fat diets in dogs with biliary sludge.</AbstractText>
              <AbstractText Label="CONCLUSIONS">Own paper conclusion recommending clinical follow-up and balanced lipid intake.</AbstractText>
            </Abstract>
          </Article></MedlineCitation>
          <PubmedData>
            <ArticleIdList>
              <ArticleId IdType="pubmed">38777777</ArticleId>
              <ArticleId IdType="doi">10.1111/jvim.17999</ArticleId>
            </ArticleIdList>
            <ReferenceList>
              <Title>References</Title>
              <Reference>
                <Citation>Unrelated Cited Study 2013.</Citation>
                <ArticleIdList>
                  <ArticleId IdType="pubmed">24000001</ArticleId>
                  <ArticleId IdType="pmc">3870016</ArticleId>
                </ArticleIdList>
              </Reference>
              <ReferenceList>
                <Title>Nested References</Title>
                <Reference>
                  <ArticleIdList>
                    <ArticleId IdType="pmc">PMC9991111</ArticleId>
                  </ArticleIdList>
                </Reference>
              </ReferenceList>
            </ReferenceList>
          </PubmedData>
        </PubmedArticle></PubmedArticleSet>
      `;
      fetchMock.mockResolvedValueOnce(
        new Response(pubmedXmlWithReferences, { status: 200 }),
      );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://pubmed.ncbi.nlm.nih.gov/38777777/',
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.readStatus).toBe('ABSTRACT_ONLY');
      expect(res.sourceChannel).toBe('pubmed_efetch');
      expect(res.resolvedUrl).toBeUndefined();
      expect(res.title).toContain('Original Closed-Access Canine Biliary Sludge Paper');
      expect(res.content).toContain('Journal: Journal of Veterinary Internal Medicine');
      expect(res.content).not.toContain('References');
      expect(res.content).toContain('Own paper conclusion');
    });

    it('detects 174-char reCAPTCHA shell as anti-bot failure, while NEVER false-blocking >1500-char academic article with footer Sign in / Subscribe', async () => {
      const recaptchaShell = `
        <html><head><title>Checking your browser - reCAPTCHA</title></head>
        <body><p>Checking your browser before accessing the requested page. Please complete the reCAPTCHA verification to continue.</p></body></html>
      `;
      expect(
        isAntiBotOrPaywallShell({
          title: 'Checking your browser - reCAPTCHA',
          content:
            'Checking your browser before accessing the requested page. Please complete the reCAPTCHA verification to continue.',
        }),
      ).toBe(true);

      // 模拟直连返回 174 字 reCAPTCHA 壳页，无 DOI/标题命中开放索引 -> 必须抛出明确失败，绝不返回假成功，且不调用 r.jina.ai
      fetchMock.mockResolvedValueOnce(
        new Response(recaptchaShell, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      );
      const service = new AcademicWebSearchService(undefined);
      await expect(
        service.read({ url: 'https://www.frontiersin.org/articles/10.0000/fake-blocked' }),
      ).rejects.toThrow(/无法读取/);
      expect(
        fetchMock.mock.calls.some((call) => String(call[0]).includes('r.jina.ai')),
      ).toBe(false);

      // 正文 >1500 字实质学术文章，即使页脚含 Sign in / Subscribe / reCAPTCHA 也绝不误杀
      fetchMock.mockClear();
      const longArticleParagraph =
        'Dietary lipid modulation plays an essential role in canine hepatobiliary disease management, influencing bile acid composition and gallbladder motility. '.repeat(
          16,
        );
      const legitimateHtml = `
        <html>
          <head><title>Canine Hepatobiliary Nutrition Open Access</title></head>
          <body>
            <header><nav><a href="/login">Sign in</a> <a href="/subscribe">Subscribe</a></nav></header>
            <article>
              <h1>Canine Hepatobiliary Nutrition</h1>
              <h2>Abstract</h2>
              <p>${longArticleParagraph}</p>
              <h2>Conclusions</h2>
              <p>Balanced moderate-fat fresh diets with omega-3 fatty acids are well tolerated in adult dogs.</p>
            </article>
            <footer><p>Already a member? Sign in or Subscribe today. Protected by reCAPTCHA.</p></footer>
          </body>
        </html>
      `;
      fetchMock.mockResolvedValueOnce(
        new Response(legitimateHtml, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      );

      const okRes = await service.read({
        url: 'https://www.frontiersin.org/journals/veterinary-science/articles/open-example',
      });
      expect(okRes.readStatus).toBe('FULL_TEXT');
      expect(okRes.sourceChannel).toBe('html_article');
      expect(okRes.content).toContain('Balanced moderate-fat fresh diets');
    });

    it('follows mdpi.com -> mdpi-res.com 302 redirect and parses >500KB binary PDF without truncation or allowlist error', async () => {
      const pdfBuffer = buildRealPdfBuffer(
        [
          'Canine Gallbladder Sludge Dietary Trial in Adult Dogs',
          'Abstract',
          'This study evaluated a moderate fat fresh diet enriched with omega-3 fatty acids in dogs with biliary sludge.',
          'Introduction',
          'Gallbladder sludge is frequently observed on abdominal ultrasound in mature companion dogs.',
          'Dietary Management',
          'Dogs fed 18 percent DM dietary fat with EPA and DHA showed reduced sludge volume after 12 weeks.',
          'Conclusions',
          'Moderate fat restriction and omega-3 fatty acids represent a practical nutritional strategy for canine biliary sludge.',
          'Acknowledgments',
          'PDF_ACK_NOISE_111 We thank the clinic staff.',
          'Author Contributions',
          'PDF_CONTRIB_NOISE_222 Conceptualization and writing by J.S.',
          'Funding',
          'PDF_FUNDING_NOISE_333 Grant number 54321.',
          'Institutional Review Board Statement',
          'PDF_IRB_NOISE_444 Approved by IACUC protocol 001.',
          'Data Availability Statement',
          'PDF_DATA_NOISE_555 Data available upon request.',
          'Conflicts of Interest',
          'PDF_COI_NOISE_666 The authors declare no conflict of interest.',
          'References',
          '1. Excluded reference entry PDF_REF_MARKER_445566',
        ],
        650 * 1024, // 650 KB > 旧上限 500 KB
      );
      expect(pdfBuffer.length).toBeGreaterThan(600 * 1024);

      const cdnPdfUrl =
        'https://mdpi-res.com/d_attachment/animals/animals-16-02771/article_deploy/animals-16-02771.pdf';
      fetchMock
        .mockResolvedValueOnce(
          new Response(null, {
            status: 302,
            headers: { location: cdnPdfUrl },
          }),
        )
        .mockResolvedValueOnce(
          new Response(new Uint8Array(pdfBuffer), {
            status: 200,
            headers: { 'content-type': 'application/pdf' },
          }),
        );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://www.mdpi.com/2076-2615/16/17/2771/pdf',
      });

      expect(res.readStatus).toBe('FULL_TEXT');
      expect(res.sourceChannel).toBe('open_pdf');
      expect(res.resolvedUrl).toBe(cdnPdfUrl);
      expect(res.content).toContain('18 percent DM dietary fat');
      expect(res.content).toContain('practical nutritional strategy');
      expect(res.content).not.toContain('PDF_REF_MARKER_445566');
      expect(res.content).not.toContain('PDF_ACK_NOISE_111');
      expect(res.content).not.toContain('PDF_CONTRIB_NOISE_222');
      expect(res.content).not.toContain('PDF_FUNDING_NOISE_333');
      expect(res.content).not.toContain('PDF_IRB_NOISE_444');
      expect(res.content).not.toContain('PDF_DATA_NOISE_555');
      expect(res.content).not.toContain('PDF_COI_NOISE_666');
    });

    it('detects paywall hints inside <aside>/<form> on short HTML pages and keeps Clinical Summary as a section rather than hijacking Abstract', async () => {
      const shortPaywalledHtml = `
        <html>
          <head><title>Canine Gallbladder Study - Journal</title></head>
          <body>
            <article>
              <h2>Clinical Summary</h2>
              <p>Gallbladder sludge in mature dogs requires individualized dietary lipid control and periodic ultrasound follow-up to detect mucocele formation early.</p>
              <h2>Key Findings</h2>
              <p>Moderate fat diets paired with omega-3 fatty acids were associated with improved bile emptying across canine cohorts.</p>
            </article>
            <aside>
              <form action="/checkout">
                <p>Purchase access to read the full text of this veterinary article.</p>
              </form>
            </aside>
          </body>
        </html>
      `;
      fetchMock
        .mockResolvedValueOnce(
          new Response(shortPaywalledHtml, {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
        )
        // Europe PMC search 0 hits
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ resultList: { result: [] } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        )
        // OpenAlex search 0 hits
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ results: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({
        url: 'https://onlinelibrary.wiley.com/article/canine-sludge-short',
      });

      expect(res.readStatus).toBe('ABSTRACT_ONLY');
      expect(res.sourceChannel).toBe('html_article');
      expect(res.sections?.map((s) => s.title)).toContain('Clinical Summary');
      expect(res.content).not.toContain('Purchase access');
      expect(res.note).toContain('订阅全文');
    });

    it('rejects oversized >16MB application/pdf response based on content-type even without .pdf suffix', async () => {
      const cancelMock = jest.fn().mockResolvedValue(undefined);
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({
            'content-type': 'application/pdf',
            'content-length': String(20 * 1024 * 1024),
          }),
          body: { cancel: cancelMock },
        })
        // Europe PMC search 0 hits
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ resultList: { result: [] } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );

      const service = new AcademicWebSearchService(undefined);
      await expect(
        service.read({
          url: 'https://www.mdpi.com/2076-2615/16/17/2771/download',
        }),
      ).rejects.toThrow(/无法读取/);
      expect(cancelMock).toHaveBeenCalledTimes(1);
    });

    it('degrades closed-access JAVMA journal URL to ABSTRACT_ONLY via Europe PMC search when no open full text exists', async () => {
      const javmaUrl = 'https://avmajournals.avma.org/doi/10.2460/javma.24.08.0512';
      fetchMock
        // 1. 直连 JAVMA 被 403 拒绝
        .mockResolvedValueOnce(new Response('Access Denied', { status: 403 }))
        // 2. Europe PMC REST Search 返回正式摘要（无 pmcid）
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              resultList: {
                result: [
                  {
                    id: '39123456',
                    source: 'MED',
                    pmid: '39123456',
                    title: 'Update on canine gallbladder mucocele and biliary sludge',
                    journalTitle: 'Journal of the American Veterinary Medical Association',
                    pubYear: '2025',
                    abstractText:
                      'Gallbladder mucocele and biliary sludge are common in dogs. Nutritional management focuses on controlling hyperlipidemia and moderating dietary fat while maintaining adequate protein and essential fatty acids.',
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({ url: javmaUrl });

      expect(res.readStatus).toBe('ABSTRACT_ONLY');
      expect(res.sourceChannel).toBe('europepmc_search');
      expect(res.url).toBe(javmaUrl);
      expect(res.resolvedUrl).toBe('https://pubmed.ncbi.nlm.nih.gov/39123456/');
      expect(res.content).toContain('controlling hyperlipidemia and moderating dietary fat');
      expect(res.note).toContain('闭源期刊无开放全文');
    });

    it('falls back to OpenAlex inverted-index abstract when Europe PMC has no hit', async () => {
      const wileyUrl = 'https://onlinelibrary.wiley.com/doi/10.1111/jvim.17001';
      fetchMock
        // 1. 直连付费墙壳页
        .mockResolvedValueOnce(
          new Response(
            '<html><head><title>Purchase access - Wiley</title></head><body><p>Purchase access or Institutional Login required.</p></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          ),
        )
        // 2. Europe PMC 0 命中
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ resultList: { result: [] } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        )
        // 3. OpenAlex 返回倒排索引摘要
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              display_name: 'Dietary Fat and Canine Biliary Motility',
              publication_year: 2024,
              primary_location: {
                source: { display_name: 'Journal of Veterinary Internal Medicine' },
              },
              abstract_inverted_index: {
                Moderate: [0],
                fat: [1],
                restriction: [2],
                and: [3],
                'omega-3': [4],
                fatty: [5],
                acids: [6],
                improve: [7],
                canine: [8],
                gallbladder: [9],
                emptying: [10],
                without: [11],
                causing: [12],
                weight: [13],
                loss: [14],
                in: [15],
                lean: [16],
                'dogs.': [17],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );

      const service = new AcademicWebSearchService(undefined);
      const res = await service.read({ url: wileyUrl });

      expect(res.readStatus).toBe('ABSTRACT_ONLY');
      expect(res.sourceChannel).toBe('openalex_abstract');
      expect(res.content).toContain(
        'Moderate fat restriction and omega-3 fatty acids improve canine gallbladder emptying without causing weight loss in lean dogs.',
      );
    });
  });
});
