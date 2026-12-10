import { Injectable, Logger, Optional } from '@nestjs/common';
import * as dns from 'node:dns/promises';
import * as net from 'node:net';
import { AgentProviderConfigService } from '../../nutrition-governance/agent-provider-config.service';
import {
  DeepSeekWebSearchClient,
  type WebSearchPort,
} from '../../nutrition-governance/deepseek-web-search.client';

export interface AcademicSearchHit {
  title: string;
  url: string;
  host: string;
  sourceLabel: string;
  snippet: string;
  publishedYear?: number;
}

export interface AcademicSearchResult {
  query: string;
  results: AcademicSearchHit[];
  filteredOutCount: number;
}

export interface AcademicReadResult {
  url: string;
  host: string;
  title: string;
  content: string;
  truncated: boolean;
}

export type AcademicPageFetcher = (
  url: string,
) => Promise<{ title: string; content: string }>;

/**
 * 权威兽医与宠物营养学术域名白名单。
 * 只允许同行评审文献库、兽医院校与权威兽医营养机构站点，严禁消费社区与商业粮营销站。
 */
export const ACADEMIC_WEB_ALLOWED_HOSTS = [
  'pubmed.ncbi.nlm.nih.gov',
  'pmc.ncbi.nlm.nih.gov',
  'europepmc.org',
  'ncbi.nlm.nih.gov',
  'merckvetmanual.com',
  'msdvetmanual.com',
  'vetnutrition.tufts.edu',
  'cvm.ncsu.edu',
  'vet.cornell.edu',
  'vetmed.ucdavis.edu',
  'wsava.org',
  'fediaf.org',
  'europeanpetfood.org',
  'aafco.org',
  'avma.org',
  'acvim.org',
  'aaha.org',
  'onlinelibrary.wiley.com',
  'sciencedirect.com',
  'springer.com',
  'link.springer.com',
  'nature.com',
  'frontiersin.org',
  'mdpi.com',
  'academic.oup.com',
  'journals.plos.org',
  'cambridge.org',
  'tandfonline.com',
  'cabidigitallibrary.org',
  'bmj.com',
  'vetrecord.bmj.com',
  'jvdi.org',
  'semanticscholar.org',
  'doi.org',
] as const;

const BLOCKED_MARKETING_HOSTS = [
  'xiaohongshu.com',
  'zhihu.com',
  'weixin.qq.com',
  'baidu.com',
  'toutiao.com',
  'douyin.com',
  'tiktok.com',
  'bilibili.com',
  'weibo.com',
  'sohu.com',
  '163.com',
  'qq.com',
  'csdn.net',
  'royalcanin.com',
  'hills.com',
  'hillspet.com',
  'purina.com',
  'orijen.com',
  'acana.com',
  'taobao.com',
  'tmall.com',
  'jd.com',
  'amazon.com',
] as const;

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_FETCH_BYTES = 500_000;
const MAX_REDIRECTS = 3;

function stripHostnameBrackets(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.$/, '');
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpAddress(address: string): boolean {
  const clean = stripHostnameBrackets(address).split('%')[0] ?? '';
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    return isPrivateIpv4(clean);
  }
  if (ipVersion === 6) {
    if (
      clean === '::1' ||
      clean === '::' ||
      /^0*:0*:0*:0*:0*:0*:0*:[01]$/u.test(clean)
    ) {
      return true;
    }
    const mappedV4 = clean.match(
      /^(?:::ffff:|0*:0*:0*:0*:0*:ffff:)(\d+\.\d+\.\d+\.\d+)$/u,
    );
    if (mappedV4) {
      return isPrivateIpv4(mappedV4[1]);
    }
    const mappedHexV4 = clean.match(
      /^(?:::ffff:|0*:0*:0*:0*:0*:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u,
    );
    if (mappedHexV4) {
      const hi = parseInt(mappedHexV4[1], 16);
      const lo = parseInt(mappedHexV4[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateIpv4(dotted);
    }
    const firstHextetMatch = clean.match(/^([0-9a-f]{1,4}):/u);
    if (firstHextetMatch) {
      const first = parseInt(firstHextetMatch[1], 16);
      // fe80::/10 link-local, fc00::/7 ULA, ff00::/8 multicast
      if (
        (first & 0xffc0) === 0xfe80 ||
        (first & 0xfe00) === 0xfc00 ||
        (first & 0xff00) === 0xff00
      ) {
        return true;
      }
    }
  }
  return false;
}

export function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = stripHostnameBrackets(rawHost);
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost.localdomain')
  ) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return isPrivateIpAddress(host);
  }
  return false;
}

/**
 * 校验域名是否属于可信学术或权威兽医营养白名单（不含内网/营销域名）。
 */
export function isAllowedAcademicHost(rawHost: string): boolean {
  const normalized = stripHostnameBrackets(rawHost);
  if (!normalized || isPrivateOrLoopbackHost(normalized)) {
    return false;
  }
  if (net.isIP(normalized) !== 0) {
    return false;
  }
  const bare = normalized.replace(/^www\./u, '');
  if (
    BLOCKED_MARKETING_HOSTS.some(
      (blocked) => bare === blocked || bare.endsWith(`.${blocked}`),
    )
  ) {
    return false;
  }
  if (
    ACADEMIC_WEB_ALLOWED_HOSTS.some(
      (allowed) => bare === allowed || bare.endsWith(`.${allowed}`),
    )
  ) {
    return true;
  }
  // 兽医学院等高等教育学术域名后缀（已前置屏蔽私有网段与营销站点）
  return (
    bare.endsWith('.edu') ||
    bare.endsWith('.ac.uk') ||
    /\.edu\.[a-z]{2}$/u.test(bare)
  );
}

/**
 * 对 URL 执行协议、私有网络（SSRF）与权威学术白名单校验。
 */
export function assertSafeAcademicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`无效 URL（${rawUrl}）：仅支持 http/https 学术链接`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的 URL 协议（${parsed.protocol}），仅允许 http/https`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('不允许访问携带认证凭据的 URL');
  }
  const host = stripHostnameBrackets(parsed.hostname);
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error(`不允许访问内网、本地回环或私有地址（${parsed.hostname}）`);
  }
  if (!isAllowedAcademicHost(host)) {
    throw new Error(
      `非可信学术来源（${parsed.hostname}）：仅允许 VetNutrition、PubMed、Merck/MSD Vet Manual、WSAVA、FEDIAF 等权威学术站点`,
    );
  }
  return parsed;
}

export function normalizeAcademicUrl(rawUrl: string): string | null {
  try {
    const parsed = assertSafeAcademicUrl(rawUrl);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function resolveAcademicSourceLabel(host: string): string {
  const bare = stripHostnameBrackets(host).replace(/^www\./u, '');
  if (bare === 'pubmed.ncbi.nlm.nih.gov') return 'PubMed';
  if (bare === 'pmc.ncbi.nlm.nih.gov') return 'PubMed Central (PMC)';
  if (bare.endsWith('ncbi.nlm.nih.gov')) return 'NCBI';
  if (bare === 'merckvetmanual.com' || bare === 'msdvetmanual.com') {
    return 'Merck / MSD Veterinary Manual';
  }
  if (bare === 'vetnutrition.tufts.edu') return 'Tufts Clinical Nutrition';
  if (bare.endsWith('wsava.org')) return 'WSAVA';
  if (bare.endsWith('fediaf.org') || bare.endsWith('europeanpetfood.org')) {
    return 'FEDIAF';
  }
  if (bare.endsWith('aafco.org')) return 'AAFCO';
  if (bare.endsWith('avma.org')) return 'AVMA';
  if (bare === 'journals.plos.org') return 'PLOS';
  return bare;
}

function extractPublishedYear(text: string): number | undefined {
  const match = text.match(/\b(19\d{2}|20[0-3]\d)\b/u);
  if (!match) return undefined;
  const year = Number(match[1]);
  return Number.isFinite(year) ? year : undefined;
}

function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&amp;/giu, '&')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&nbsp;/giu, ' ');
}

function htmlToPlainText(html: string): { title: string; content: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/iu);
  const title = titleMatch
    ? decodeXmlEntities(titleMatch[1].replace(/<[^>]+>/gu, '')).trim()
    : '学术文献页面';
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/giu, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|br)>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ');
  const content = decodeXmlEntities(cleaned)
    .replace(/[ \t\r]+/gu, ' ')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
  return { title, content };
}

function extractXmlTagText(xml: string, tag: string): string {
  const matches = [...xml.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'giu'))];
  return matches
    .map((m) => decodeXmlEntities(m[1].replace(/<[^>]+>/gu, ' ').trim()))
    .filter(Boolean)
    .join('\n\n');
}

async function assertResolvedHostIsPublic(host: string): Promise<void> {
  const clean = stripHostnameBrackets(host);
  if (net.isIP(clean) !== 0) {
    if (isPrivateIpAddress(clean)) {
      throw new Error(`不允许访问私有 IP 地址：${host}`);
    }
    return;
  }
  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(clean, { all: true });
  } catch {
    return;
  }
  for (const record of records) {
    if (isPrivateIpAddress(record.address)) {
      throw new Error(
        `域名解析结果命中内网/保留 IP（${record.address}），已拦截访问`,
      );
    }
  }
}

/**
 * 面向营养方案设计阶段的权威学术联网检索与页面阅读服务。
 * 通过白名单域名过滤 + SSRF 防护 + 实得 URL 回源核验，杜绝营销软文与幻觉链接。
 */
@Injectable()
export class AcademicWebSearchService {
  private readonly logger = new Logger(AcademicWebSearchService.name);

  constructor(
    @Optional()
    private readonly providerConfig?: AgentProviderConfigService,
    @Optional()
    private readonly webSearch?: WebSearchPort,
    @Optional()
    private readonly pageFetcher?: AcademicPageFetcher,
  ) {}

  async search(input: {
    query: string;
    limit?: number;
  }): Promise<AcademicSearchResult> {
    const query = input.query.trim();
    if (!query) {
      throw new Error('query 不能为空');
    }
    const limit = clampInt(input.limit, 5, 1, 10);

    const searchClient = await this.resolveWebSearchClient();
    const rawItems: Array<{ title: string; url: string; summary: string }> = [];

    if (searchClient) {
      try {
        const res = await searchClient.search({
          query,
          count: Math.min(limit * 3, 15),
        });
        rawItems.push(...(res?.results ?? []));
      } catch (error) {
        this.logger.warn(
          `[academic-web-search] DeepSeek search 失败（query=${query}）：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const seenUrls = new Set<string>();
    const results: AcademicSearchHit[] = [];
    let filteredOutCount = 0;

    for (const item of rawItems) {
      let parsed: URL;
      try {
        parsed = new URL(item.url);
      } catch {
        filteredOutCount += 1;
        continue;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        filteredOutCount += 1;
        continue;
      }
      const host = stripHostnameBrackets(parsed.hostname);
      if (isPrivateOrLoopbackHost(host) || !isAllowedAcademicHost(host)) {
        filteredOutCount += 1;
        continue;
      }
      parsed.hash = '';
      const cleanUrl = parsed.toString();
      if (seenUrls.has(cleanUrl)) {
        continue;
      }
      seenUrls.add(cleanUrl);
      const snippet = (item.summary ?? '').trim().slice(0, 500);
      const year = extractPublishedYear(`${item.title ?? ''} ${snippet}`);
      results.push({
        title: (item.title || cleanUrl).trim(),
        url: cleanUrl,
        host,
        sourceLabel: resolveAcademicSourceLabel(host),
        snippet,
        ...(year ? { publishedYear: year } : {}),
      });
    }

    // 生产线上当 DeepSeek 搜索未配置或未返回可用权威链接时，补充直连 PubMed E-utilities 公开检索（无密钥、纯公开接口）
    if (results.length === 0 && !this.webSearch) {
      const pubmedHits = await this.searchPubMedFallback(query, limit);
      for (const hit of pubmedHits) {
        if (!seenUrls.has(hit.url)) {
          seenUrls.add(hit.url);
          results.push(hit);
        }
      }
    }

    return {
      query,
      results: results.slice(0, limit),
      filteredOutCount,
    };
  }

  async read(input: {
    url: string;
    maxChars?: number;
  }): Promise<AcademicReadResult> {
    const parsed = assertSafeAcademicUrl(input.url);
    parsed.hash = '';
    const cleanUrl = parsed.toString();
    const host = stripHostnameBrackets(parsed.hostname);
    const maxChars = clampInt(input.maxChars, 3000, 200, 8000);

    const fetched = this.pageFetcher
      ? await this.pageFetcher(cleanUrl)
      : await this.fetchLiveAcademicPage(parsed);

    const rawContent = (fetched.content ?? '').trim();
    const truncated = rawContent.length > maxChars;
    const content = truncated ? rawContent.slice(0, maxChars) : rawContent;

    return {
      url: cleanUrl,
      host,
      title: (fetched.title || host).trim(),
      content,
      truncated,
    };
  }

  private async resolveWebSearchClient(): Promise<WebSearchPort | null> {
    if (this.webSearch) {
      return this.webSearch;
    }
    try {
      const config = await this.providerConfig?.getEnabledDeepSeekRuntimeConfig({
        fallbackToDefault: true,
        fallbackToAnyPurpose: true,
      });
      if (!config?.baseUrl || !config?.apiKey) {
        return null;
      }
      return new DeepSeekWebSearchClient({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requestTimeoutMs: config.requestTimeoutMs,
        retryCount: config.retryCount,
      });
    } catch (error) {
      this.logger.warn(
        `[academic-web-search] 读取 DeepSeek 配置失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  private async searchPubMedFallback(
    query: string,
    limit: number,
  ): Promise<AcademicSearchHit[]> {
    try {
      const searchUrl = new URL(
        'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi',
      );
      searchUrl.searchParams.set('db', 'pubmed');
      searchUrl.searchParams.set('retmode', 'json');
      searchUrl.searchParams.set('retmax', String(limit));
      searchUrl.searchParams.set('sort', 'relevance');
      searchUrl.searchParams.set('term', query);

      const searchJson = await this.fetchJsonWithSafeGuard(searchUrl);
      const idList: string[] = Array.isArray(
        (searchJson as any)?.esearchresult?.idlist,
      )
        ? (searchJson as any).esearchresult.idlist.filter(
            (id: unknown): id is string => typeof id === 'string' && /^\d+$/u.test(id),
          )
        : [];
      if (idList.length === 0) return [];

      const summaryUrl = new URL(
        'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi',
      );
      summaryUrl.searchParams.set('db', 'pubmed');
      summaryUrl.searchParams.set('retmode', 'json');
      summaryUrl.searchParams.set('id', idList.join(','));

      const summaryJson = await this.fetchJsonWithSafeGuard(summaryUrl);
      const resultMap = (summaryJson as any)?.result;
      if (!resultMap || typeof resultMap !== 'object') return [];

      const hits: AcademicSearchHit[] = [];
      for (const pmid of idList) {
        const entry = resultMap[pmid];
        if (!entry || typeof entry !== 'object') continue;
        const title = String(entry.title ?? `PubMed ${pmid}`).trim();
        const journal = String(entry.fulljournalname ?? entry.source ?? '').trim();
        const pubDate = String(entry.pubdate ?? '').trim();
        const year = extractPublishedYear(pubDate);
        const snippet = [journal, pubDate].filter(Boolean).join(' · ');
        hits.push({
          title,
          url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
          host: 'pubmed.ncbi.nlm.nih.gov',
          sourceLabel: 'PubMed',
          snippet,
          ...(year ? { publishedYear: year } : {}),
        });
      }
      return hits;
    } catch (error) {
      this.logger.warn(
        `[academic-web-search] PubMed 兜底检索失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return [];
    }
  }

  private async fetchLiveAcademicPage(
    parsed: URL,
  ): Promise<{ title: string; content: string }> {
    const pmidMatch =
      parsed.hostname.toLowerCase() === 'pubmed.ncbi.nlm.nih.gov'
        ? parsed.pathname.match(/^\/(\d+)\/?$/u)
        : null;
    if (pmidMatch) {
      const pmid = pmidMatch[1];
      const efetchUrl = new URL(
        'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi',
      );
      efetchUrl.searchParams.set('db', 'pubmed');
      efetchUrl.searchParams.set('id', pmid);
      efetchUrl.searchParams.set('retmode', 'xml');
      const xml = await this.fetchTextWithSafeRedirects(efetchUrl, {
        allowProxyHost: false,
      });
      if (xml) {
        const title =
          extractXmlTagText(xml, 'ArticleTitle') || `PubMed PMID:${pmid}`;
        const abstractText = extractXmlTagText(xml, 'AbstractText');
        const journal = extractXmlTagText(xml, 'Title');
        const content = [journal ? `期刊：${journal}` : '', abstractText]
          .filter(Boolean)
          .join('\n\n');
        if (content) {
          return { title, content };
        }
      }
    }

    const html = await this.fetchTextWithSafeRedirects(parsed, {
      allowProxyHost: false,
    });
    if (html) {
      const parsedHtml = htmlToPlainText(html);
      if (parsedHtml.content.length >= 100) {
        return parsedHtml;
      }
    }

    // 部分学术期刊站直连返回 403/反爬空白时，回退只读代理 r.jina.ai（仅代理已核验的白名单学术 URL）
    parsed.hash = '';
    const proxyUrl = new URL(`https://r.jina.ai/${parsed.toString()}`);
    const proxyText = await this.fetchTextWithSafeRedirects(proxyUrl, {
      allowProxyHost: true,
    });
    if (proxyText) {
      const cleanProxy = proxyText.replace(/\n{3,}/gu, '\n\n').trim();
      if (cleanProxy) {
        return {
          title: parsed.hostname,
          content: cleanProxy,
        };
      }
    }

    throw new Error(`无法读取该学术页面内容（${parsed.toString()}），请换用其他文献链接`);
  }

  private async fetchJsonWithSafeGuard(url: URL): Promise<unknown> {
    const text = await this.fetchTextWithSafeRedirects(url, {
      allowProxyHost: false,
    });
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  private async fetchTextWithSafeRedirects(
    initialUrl: URL,
    options: { allowProxyHost: boolean },
  ): Promise<string | null> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const host = stripHostnameBrackets(currentUrl.hostname);
      if (isPrivateOrLoopbackHost(host)) {
        throw new Error(`不允许访问内网、本地回环或私有地址（${host}）`);
      }
      if (!options.allowProxyHost || host !== 'r.jina.ai') {
        if (!isAllowedAcademicHost(host)) {
          throw new Error(`非可信学术来源（${host}）`);
        }
      }
      await assertResolvedHostIsPublic(host);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(currentUrl.toString(), {
          redirect: 'manual',
          headers: {
            Accept:
              'text/html, application/xml, text/plain, application/json;q=0.9, */*;q=0.8',
            'User-Agent': 'SevenKitchenAcademicBot/1.0',
          },
          signal: controller.signal,
        });

        if (
          response.status >= 300 &&
          response.status < 400 &&
          response.headers.get('location')
        ) {
          const nextLocation = response.headers.get('location')!;
          currentUrl = new URL(nextLocation, currentUrl);
          if (
            currentUrl.protocol !== 'http:' &&
            currentUrl.protocol !== 'https:'
          ) {
            throw new Error('不允许重定向到非 http/https 协议');
          }
          continue;
        }

        if (!response.ok) {
          return null;
        }
        const text = await response.text();
        return text.slice(0, MAX_FETCH_BYTES);
      } catch (error) {
        if (
          error instanceof Error &&
          /不允许访问|非可信学术来源|不允许重定向/.test(error.message)
        ) {
          throw error;
        }
        return null;
      } finally {
        clearTimeout(timeout);
      }
    }
    return null;
  }
}
