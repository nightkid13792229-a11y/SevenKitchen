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

export type AcademicReadStatus = 'FULL_TEXT' | 'ABSTRACT_ONLY' | 'FAILED';

export interface AcademicSectionInfo {
  index: number;
  title: string;
  charLength: number;
}

export interface AcademicReadResult {
  url: string;
  /** 实际读取落点（如闭源页通过开放索引命中 PMC 免费副本时的副本 URL） */
  resolvedUrl?: string;
  host: string;
  title: string;
  /** 本次读取的实际深度状态 */
  readStatus: AcademicReadStatus;
  /** 读取通道标识，便于排障与审计，如 pmc_efetch | europepmc_xml | pubmed_efetch | open_pdf | html_article */
  sourceChannel?: string;
  /** 面向模型返回的结构化精炼正文（摘要 + 章节目录 + 核心节/表格/结论，受 maxChars 控量） */
  content: string;
  /** 当文档包含多节时返回章节目录，便于模型必要时用 sectionIndex 按需续读 */
  sections?: AcademicSectionInfo[];
  truncated: boolean;
  /** 若为 ABSTRACT_ONLY 或 FAILED，简明说明客观原因（如“闭源期刊无开放全文，已返回 PubMed 正式摘要”） */
  note?: string;
}

export type AcademicPageFetcher = (url: string) => Promise<{
  title: string;
  content: string;
  resolvedUrl?: string;
  readStatus?: AcademicReadStatus;
  sourceChannel?: string;
  sections?: AcademicSectionInfo[];
  note?: string;
}>;

interface StructuredSection {
  title: string;
  content: string;
  hasTable?: boolean;
}

interface StructuredAcademicDoc {
  title: string;
  journal?: string;
  year?: number;
  abstract?: string;
  sections: StructuredSection[];
}

interface SafeFetchResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  buffer: Buffer;
}

/**
 * 权威兽医与宠物营养学术域名白名单。
 * 只允许同行评审文献库、兽医院校与权威兽医营养机构站点，严禁消费社区与商业粮营销站。
 */
export const ACADEMIC_WEB_ALLOWED_HOSTS = [
  'pubmed.ncbi.nlm.nih.gov',
  'pmc.ncbi.nlm.nih.gov',
  'eutils.ncbi.nlm.nih.gov',
  'europepmc.org',
  'ebi.ac.uk',
  'api.openalex.org',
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
  'mdpi-res.com',
  'academic.oup.com',
  'journals.plos.org',
  'cambridge.org',
  'tandfonline.com',
  'cabidigitallibrary.org',
  'bmj.com',
  'vetrecord.bmj.com',
  'jvdi.org',
  'jstage.jst.go.jp',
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

const TEXT_TIMEOUT_MS = 15_000;
const BINARY_TIMEOUT_MS = 25_000;
const MAX_TEXT_FETCH_BYTES = 4 * 1024 * 1024; // 4 MB，足够容纳完整 PMC JATS XML
const MAX_PDF_FETCH_BYTES = 16 * 1024 * 1024; // 16 MB，覆盖含图表的开放 PDF 学术论文（原 10 MB 略低于部分 MDPI 彩图论文）
const MAX_PDF_PARSE_PAGES = 40; // 最多抽取前 40 页，防止整本教科书 PDF 长时间阻塞事件循环
const MIN_EFFECTIVE_ABSTRACT_CHARS = 40;
const MAX_REDIRECTS = 5;
const DEFAULT_MAX_CHARS = 8_000;
const MIN_MAX_CHARS = 500;
const HARD_MAX_CHARS = 12_000;

const INTERSTITIAL_PATTERNS: RegExp[] = [
  /checking your browser/iu,
  /\brecaptcha\b/iu,
  /cf-browser-verification/iu,
  /attention required!\s*\|\s*cloudflare/iu,
  /just a moment\.\.\./iu,
  /verify you are human/iu,
  /are you a robot/iu,
  /\baccess denied\b/iu,
  /enable cookies/iu,
  /enable javascript and cookies/iu,
  /purchase access/iu,
  /institutional login/iu,
  /sign in via your institution/iu,
  /buy this article/iu,
  /subscribe to read/iu,
  /full access requires a subscription/iu,
  /you do not currently have access/iu,
  /ddos protection by/iu,
];

const PAYWALL_ONLY_HINT_RE =
  /purchase access|institutional login|buy this article|subscribe to read|full access requires a subscription|you do not currently have access|get full access/iu;

const HIGH_PRIORITY_TOP_RE =
  /\b(conclusion|conclusions|summary|clinical|nutrition|nutritional|diet|dietary|fat|lipid|protein|management|recommendation|recommendations|table|tables|feeding)\b|结论|总结|临床|营养|饮食|膳食|脂肪|蛋白|管理|建议|表格/iu;

const HIGH_PRIORITY_SECONDARY_RE =
  /\b(result|results|finding|findings|discussion|treatment|therapy|prognosis|pathophysiology|case|cases)\b|结果|发现|讨论|治疗|病例/iu;

const SECURITY_ERROR_RE =
  /不允许访问|非可信学术来源|不允许重定向|已拦截访问|私有 IP/u;

function isSecurityRejectionError(error: unknown): boolean {
  return error instanceof Error && SECURITY_ERROR_RE.test(error.message);
}

function stripHostnameBrackets(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.$/, '');
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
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
    throw new Error(
      `不支持的 URL 协议（${parsed.protocol}），仅允许 http/https`,
    );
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
  if (bare === 'europepmc.org' || bare.endsWith('.ebi.ac.uk')) {
    return 'Europe PMC';
  }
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
  if (bare === 'mdpi.com' || bare.endsWith('.mdpi-res.com') || bare === 'mdpi-res.com') {
    return 'MDPI';
  }
  if (bare === 'jstage.jst.go.jp') return 'J-STAGE';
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
    .replace(/&#x([0-9a-f]+);/giu, (_, hex: string) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : '';
    })
    .replace(/&#(\d+);/gu, (_, dec: string) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : '';
    })
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&amp;/giu, '&')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&nbsp;/giu, ' ');
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/gu, '\n')
    .replace(/[ \t\f\v]+/gu, ' ')
    .replace(/ *\n */gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

function stripTagsToText(fragment: string): string {
  const withBreaks = fragment
    .replace(
      /<\/(p|div|li|h[1-6]|tr|section|article|blockquote|title|caption|list-item|label|br)>/giu,
      '\n',
    )
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ');
  return normalizeWhitespace(decodeXmlEntities(withBreaks));
}

function extractXmlTagText(xml: string, tag: string): string {
  const matches = [
    ...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'giu')),
  ];
  return matches
    .map((m) => stripTagsToText(m[1]))
    .filter(Boolean)
    .join('\n\n');
}

function hasEffectiveAbstract(abstract?: string): boolean {
  return Boolean(
    abstract &&
      abstract.replace(/\s+/gu, '').length >= MIN_EFFECTIVE_ABSTRACT_CHARS,
  );
}

/**
 * 栈式提取 XML 中所有顶层同名标签块，避免嵌套同名标签（如 `<sec>` 嵌套 `<sec>`）被非贪婪正则截断。
 * 标签名边界使用 `(?=\s|\/|>)` 而非 `\b`，防止 `<table-wrap-group>` / `<table-wrap-foot>` / `<sec-meta>` 误匹配。
 */
function extractTopLevelXmlBlocks(xml: string, tagName: string): string[] {
  const blocks: string[] = [];
  const tokenRe = new RegExp(`<(\\/?)${tagName}(?=\\s|\\/|>)([^>]*)>`, 'giu');
  let depth = 0;
  let startIndex = -1;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(xml)) !== null) {
    const isClosing = match[1] === '/';
    const attrs = match[2] ?? '';
    const isSelfClosing = !isClosing && /\/\s*$/u.test(attrs);
    if (isSelfClosing) {
      continue;
    }
    if (!isClosing) {
      if (depth === 0) {
        startIndex = match.index;
      }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && startIndex >= 0) {
        blocks.push(xml.slice(startIndex, tokenRe.lastIndex));
        startIndex = -1;
      }
    }
  }
  return blocks;
}

/**
 * 栈式剔除 XML 中所有顶层同名标签块（兼容嵌套同名标签，如 `<ReferenceList>` / `<ref-list>`）。
 */
function stripTopLevelXmlBlocks(xml: string, tagName: string): string {
  const tokenRe = new RegExp(`<(\\/?)${tagName}(?=\\s|\\/|>)([^>]*)>`, 'giu');
  let depth = 0;
  let startIndex = -1;
  let cursor = 0;
  const kept: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(xml)) !== null) {
    const isClosing = match[1] === '/';
    const attrs = match[2] ?? '';
    const isSelfClosing = !isClosing && /\/\s*$/u.test(attrs);
    if (isSelfClosing) {
      if (depth === 0) {
        kept.push(xml.slice(cursor, match.index));
        cursor = tokenRe.lastIndex;
      }
      continue;
    }
    if (!isClosing) {
      if (depth === 0) {
        startIndex = match.index;
      }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && startIndex >= 0) {
        kept.push(xml.slice(cursor, startIndex));
        cursor = tokenRe.lastIndex;
        startIndex = -1;
      }
    }
  }
  if (cursor === 0) {
    return xml;
  }
  kept.push(xml.slice(cursor));
  return kept.join('');
}

function formatJatsTableWrap(tableWrapXml: string): string {
  const label = extractXmlTagText(tableWrapXml, 'label');
  const caption = extractXmlTagText(tableWrapXml, 'caption');
  const headerLine = [label, caption].filter(Boolean).join(': ').trim();

  const rows: string[] = [];
  const trMatches = [
    ...tableWrapXml.matchAll(/<tr(?=\s|\/|>)[^>]*>([\s\S]*?)<\/tr>/giu),
  ];
  for (const tr of trMatches) {
    const cells = [
      ...tr[1].matchAll(/<t[hd](?=\s|\/|>)[^>]*>([\s\S]*?)<\/t[hd]>/giu),
    ]
      .map((cell) => stripTagsToText(cell[1]).replace(/\n+/gu, ' ').trim())
      .filter((text) => text.length > 0);
    if (cells.length > 0) {
      rows.push(`| ${cells.join(' | ')} |`);
    }
  }

  const foot = extractXmlTagText(tableWrapXml, 'table-wrap-foot');
  const parts: string[] = [];
  if (headerLine) parts.push(`[Table] ${headerLine}`);
  if (rows.length > 0) parts.push(rows.join('\n'));
  if (foot) parts.push(`Note: ${foot}`);
  return parts.join('\n').trim();
}

/**
 * 解析 PMC / Europe PMC JATS XML，剔除参考文献/致谢/作者机构噪声，提取摘要、章节与表格。
 */
export function parseJatsXml(xml: string): StructuredAcademicDoc | null {
  if (
    !xml ||
    !/<(article|pmc-articleset|abstract|body)(?=\s|\/|>)/iu.test(xml)
  ) {
    return null;
  }

  let cleaned = xml
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<\?[\s\S]*?\?>/gu, '');
  for (const noiseTag of [
    'ref-list',
    'ack',
    'fn-group',
    'contrib-group',
    'aff',
    'author-notes',
    'funding-group',
    'permissions',
    'supplementary-material',
  ]) {
    cleaned = stripTopLevelXmlBlocks(cleaned, noiseTag);
  }

  const titleGroupMatch = cleaned.match(
    /<title-group(?=\s|\/|>)[^>]*>[\s\S]*?<article-title(?=\s|\/|>)[^>]*>([\s\S]*?)<\/article-title>/iu,
  );
  const titleMatch =
    titleGroupMatch ??
    cleaned.match(
      /<article-title(?=\s|\/|>)[^>]*>([\s\S]*?)<\/article-title>/iu,
    );
  const title = titleMatch ? stripTagsToText(titleMatch[1]).replace(/\n+/gu, ' ') : '';

  const journalMatch = cleaned.match(
    /<journal-title(?=\s|\/|>)[^>]*>([\s\S]*?)<\/journal-title>/iu,
  );
  const journal = journalMatch
    ? stripTagsToText(journalMatch[1]).replace(/\n+/gu, ' ')
    : undefined;

  const yearMatch =
    cleaned.match(
      /<pub-date(?=\s|\/|>)[^>]*>[\s\S]*?<year(?=\s|\/|>)[^>]*>(\d{4})<\/year>/iu,
    ) ?? cleaned.match(/<year(?=\s|\/|>)[^>]*>(\d{4})<\/year>/iu);
  const year = yearMatch ? Number(yearMatch[1]) : undefined;

  const abstractBlocks = extractTopLevelXmlBlocks(cleaned, 'abstract');
  const abstractParts = abstractBlocks
    .map((block) => {
      const inner = block
        .replace(/^<abstract(?=\s|\/|>)[^>]*>/iu, '')
        .replace(/<\/abstract>$/iu, '');
      const subSecs = extractTopLevelXmlBlocks(inner, 'sec');
      if (subSecs.length > 0) {
        return subSecs
          .map((sec) => {
            const subTitle = sec.match(
              /<title(?=\s|\/|>)[^>]*>([\s\S]*?)<\/title>/iu,
            );
            const heading = subTitle ? stripTagsToText(subTitle[1]) : '';
            const body = stripTagsToText(
              subTitle ? sec.replace(subTitle[0], () => '') : sec,
            );
            return heading ? `${heading}: ${body}` : body;
          })
          .filter(Boolean)
          .join('\n');
      }
      return stripTagsToText(inner);
    })
    .filter(Boolean);
  const abstract = abstractParts.join('\n\n').trim() || undefined;

  const sections: StructuredSection[] = [];
  const bodyBlocks = extractTopLevelXmlBlocks(cleaned, 'body');
  const bodyXml = bodyBlocks[0] ?? '';

  if (bodyXml) {
    const bodyInner = bodyXml
      .replace(/^<body(?=\s|\/|>)[^>]*>/iu, '')
      .replace(/<\/body>$/iu, '');
    const topSecs = extractTopLevelXmlBlocks(bodyInner, 'sec');

    if (topSecs.length > 0) {
      topSecs.forEach((secXml, idx) => {
        const secInner = stripTopLevelXmlBlocks(
          secXml
            .replace(/^<sec(?=\s|\/|>)[^>]*>/iu, '')
            .replace(/<\/sec>$/iu, ''),
          'sec-meta',
        );
        const firstTitleMatch = secInner.match(
          /^\s*(?:<label(?=\s|\/|>)[^>]*>[\s\S]*?<\/label>\s*)?<title(?=\s|\/|>)[^>]*>([\s\S]*?)<\/title>/iu,
        );
        const secTitle = firstTitleMatch
          ? stripTagsToText(firstTitleMatch[1]).replace(/\n+/gu, ' ')
          : `Section ${idx + 1}`;
        let remainder = firstTitleMatch
          ? secInner.slice(firstTitleMatch[0].length)
          : secInner;

        const inlineTables = extractTopLevelXmlBlocks(remainder, 'table-wrap');
        const hasTable = inlineTables.length > 0;
        for (const tableXml of inlineTables) {
          const formatted = formatJatsTableWrap(tableXml);
          remainder = remainder.replace(tableXml, () =>
            formatted ? `\n${formatted}\n` : '',
          );
        }

        // 将嵌套子节标题转为清晰的子标题行
        remainder = remainder.replace(
          /<title(?=\s|\/|>)[^>]*>([\s\S]*?)<\/title>/giu,
          (_, innerTitle: string) =>
            `\n### ${stripTagsToText(innerTitle).replace(/\n+/gu, ' ')}\n`,
        );

        const text = stripTagsToText(remainder);
        if (text.length > 0) {
          sections.push({
            title: secTitle || `Section ${idx + 1}`,
            content: text,
            hasTable,
          });
        }
      });
    } else {
      let plainBody = bodyInner;
      const inlineTables = extractTopLevelXmlBlocks(plainBody, 'table-wrap');
      const hasTable = inlineTables.length > 0;
      for (const tableXml of inlineTables) {
        const formatted = formatJatsTableWrap(tableXml);
        plainBody = plainBody.replace(tableXml, () =>
          formatted ? `\n${formatted}\n` : '',
        );
      }
      const text = stripTagsToText(plainBody);
      if (text.length > 0) {
        sections.push({
          title: 'Main Text',
          content: text,
          hasTable,
        });
      }
    }
  }

  // 许多 PMC JATS 文档把表格统一放在文末的 <floats-group> 中，需要一并提取
  const floatsGroupBlocks = extractTopLevelXmlBlocks(cleaned, 'floats-group');
  if (floatsGroupBlocks.length > 0) {
    const floatTables = extractTopLevelXmlBlocks(
      floatsGroupBlocks.join('\n'),
      'table-wrap',
    );
    const formattedTables = floatTables
      .map((t) => formatJatsTableWrap(t))
      .filter(Boolean);
    if (formattedTables.length > 0) {
      sections.push({
        title: 'Tables & Clinical Data',
        content: formattedTables.join('\n\n'),
        hasTable: true,
      });
    }
  }

  // 受版权限制“仅标题无有效摘要且无正文”的 PMC XML 不得当作有效文档短路返回，交给上层继续回退
  if (!hasEffectiveAbstract(abstract) && sections.length === 0) {
    return null;
  }

  return {
    title: title || 'PMC Academic Article',
    ...(journal ? { journal } : {}),
    ...(year && Number.isFinite(year) ? { year } : {}),
    ...(abstract ? { abstract } : {}),
    sections,
  };
}

/**
 * 防反爬拦截 / 付费墙壳页“双条件判别”：
 * 1) 标题或清洗后正文命中典型拦截/付费壳特征；
 * 2) 且有效正文长度 < 500 字符（或有效非空段落 < 2 段）。
 * 若有效正文 >= 1500 字，绝不误杀（即便页脚存在 Sign in / Subscribe）。
 */
export function isAntiBotOrPaywallShell(input: {
  title: string;
  content: string;
}): boolean {
  const title = (input.title ?? '').trim();
  const content = (input.content ?? '').trim();
  const effectiveLength = content.length;

  // 强防误杀红线：实质学术正文 >= 1500 字绝不判为拦截壳页
  if (effectiveLength >= 1500) {
    return false;
  }

  const combined = `${title}\n${content}`;
  const matchesInterstitial = INTERSTITIAL_PATTERNS.some((re) =>
    re.test(combined),
  );
  if (!matchesInterstitial) {
    return false;
  }

  const substantiveParagraphs = content
    .split(/\n+/u)
    .map((line) => line.trim())
    .filter((line) => line.length >= 25);

  return effectiveLength < 500 || substantiveParagraphs.length < 2;
}

function htmlToStructuredDoc(html: string): {
  title: string;
  content: string;
  doc: StructuredAcademicDoc;
  metaDoi?: string;
  metaTitle?: string;
  hasPaywallHint: boolean;
} {
  const metaTitleMatch =
    html.match(
      /<meta[^>]+name=["']citation_title["'][^>]+content=["']([^"']+)["']/iu,
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']citation_title["']/iu,
    );
  const metaTitle = metaTitleMatch
    ? decodeXmlEntities(metaTitleMatch[1]).trim()
    : undefined;

  const metaDoiMatch =
    html.match(
      /<meta[^>]+name=["'](?:citation_doi|dc\.identifier|prism\.doi)["'][^>]+content=["']([^"']+)["']/iu,
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["'](?:citation_doi|dc\.identifier|prism\.doi)["']/iu,
    );
  const metaDoi = metaDoiMatch
    ? extractDoiString(decodeXmlEntities(metaDoiMatch[1])) ?? undefined
    : undefined;

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/iu);
  const htmlTitle = titleMatch
    ? decodeXmlEntities(titleMatch[1].replace(/<[^>]+>/gu, '')).trim()
    : '';
  const title = metaTitle || htmlTitle || '学术文献页面';

  // 先剥离脚本/样式与页眉页脚导航噪声；保留 <aside>/<form> 用于检测付费墙提示（出版商常将购买/机构登录框放在 aside/form 中）
  const strippedChrome = html
    .replace(/<script(?=\s|\/|>)[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style(?=\s|\/|>)[\s\S]*?<\/style>/giu, ' ')
    .replace(/<noscript(?=\s|\/|>)[\s\S]*?<\/noscript>/giu, ' ')
    .replace(/<svg(?=\s|\/|>)[\s\S]*?<\/svg>/giu, ' ')
    .replace(/<nav(?=\s|\/|>)[\s\S]*?<\/nav>/giu, ' ')
    .replace(/<header(?=\s|\/|>)[\s\S]*?<\/header>/giu, ' ')
    .replace(/<footer(?=\s|\/|>)[\s\S]*?<\/footer>/giu, ' ');

  const hasPaywallHint = PAYWALL_ONLY_HINT_RE.test(
    `${htmlTitle}\n${stripTagsToText(strippedChrome)}`,
  );

  // 正文提取阶段进一步剥离侧栏与表单，避免干扰正文质量
  const stripped = strippedChrome
    .replace(/<aside(?=\s|\/|>)[\s\S]*?<\/aside>/giu, ' ')
    .replace(/<form(?=\s|\/|>)[\s\S]*?<\/form>/giu, ' ');

  const articleMatch =
    stripped.match(/<article(?=\s|\/|>)[^>]*>([\s\S]*?)<\/article>/iu) ??
    stripped.match(/<main(?=\s|\/|>)[^>]*>([\s\S]*?)<\/main>/iu);
  const articleCandidate = articleMatch ? stripTagsToText(articleMatch[1]) : '';
  const fullStrippedText = stripTagsToText(stripped);
  const workingHtml =
    articleMatch && articleCandidate.length >= 400 ? articleMatch[1] : stripped;
  const content =
    articleMatch && articleCandidate.length >= 400
      ? articleCandidate
      : fullStrippedText;

  // 按 h2 / h3 拆分章节（若页面包含学术标题结构）
  const headingRe = /<h([23])(?=\s|\/|>)[^>]*>([\s\S]*?)<\/h\1>/giu;
  const matches = [...workingHtml.matchAll(headingRe)];
  const sections: StructuredSection[] = [];
  let abstractText: string | undefined;

  if (matches.length >= 2) {
    const preamble = stripTagsToText(
      workingHtml.slice(0, matches[0].index ?? 0),
    );
    if (preamble.length >= 120) {
      sections.push({ title: 'Overview', content: preamble });
    }
    for (let i = 0; i < matches.length; i += 1) {
      const m = matches[i];
      const headingTitle = stripTagsToText(m[2]).replace(/\n+/gu, ' ').trim();
      const start = (m.index ?? 0) + m[0].length;
      const end =
        i + 1 < matches.length
          ? (matches[i + 1].index ?? workingHtml.length)
          : workingHtml.length;
      const rawSlice = workingHtml.slice(start, end);
      const secText = stripTagsToText(rawSlice);
      if (!headingTitle || secText.length < 30) continue;
      if (
        /^(references|bibliography|acknowledg(?:e)?ments?|author contributions|funding|conflicts? of interest|institutional review board statement|data availability statement)$/iu.test(
          headingTitle,
        )
      ) {
        continue;
      }
      if (/^(abstract|summary)$/iu.test(headingTitle) && !abstractText) {
        abstractText = secText;
      } else {
        sections.push({
          title: headingTitle,
          content: secText,
          hasTable: /<table(?=\s|\/|>)/iu.test(rawSlice),
        });
      }
    }
  }

  if (sections.length === 0 && content) {
    sections.push({ title: 'Article Content', content });
  }

  return {
    title,
    content,
    doc: {
      title,
      ...(abstractText ? { abstract: abstractText } : {}),
      sections,
    },
    metaDoi,
    metaTitle,
    hasPaywallHint,
  };
}

function parsePdfTextToStructuredDoc(
  rawText: string,
  fallbackTitle: string,
  preferredTitle?: string,
): StructuredAcademicDoc {
  // 修复 PDF 断行连字符并清洗空白
  let normalized = rawText
    .replace(/\r\n/gu, '\n')
    .replace(/([A-Za-z])-\n([A-Za-z])/gu, '$1$2')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();

  // 剔除文末 References / Bibliography（仅当出现在文档后半部分时截断，避免误切目录）
  const refMatch = normalized.match(
    /\n\s*(?:\d+\.?\s+)?(REFERENCES|References|Bibliography|BIBLIOGRAPHY)\s*\n/u,
  );
  if (
    refMatch &&
    typeof refMatch.index === 'number' &&
    refMatch.index > normalized.length * 0.45
  ) {
    normalized = normalized.slice(0, refMatch.index).trim();
  }

  const lines = normalized.split('\n').map((l) => l.trim());
  const firstNonEmpty = lines.find(
    (l) =>
      l.length >= 10 &&
      l.length <= 240 &&
      !/^(academic editors?|received|revised|accepted|published|copyright|citation|licensee|open access|article|review|communication|animals\s+\d{4}|https?:\/\/)/iu.test(
        l,
      ),
  );
  const title = preferredTitle || firstNonEmpty || fallbackTitle;

  const ignoredTrailingHeadingRe =
    /^(?:\d+(?:\.\d+)?\.?\s+)?(acknowledg(?:e)?ments?|author contributions|funding|conflicts? of interest|institutional review board statement|data availability statement)(?:\s*:.*|\s*:?)?$/iu;
  const ignoredTrailingLineRe =
    /^(?:\d+(?:\.\d+)?\.?\s+)?(acknowledg(?:e)?ments?|author contributions|funding|conflicts? of interest|institutional review board statement|data availability statement)(?:\s*:.*|\s*)$/iu;

  const sectionHeadingRe =
    /^(?:\d+(?:\.\d+)?\.?\s+)?(Abstract|Simple Summary|Summary|Introduction|Background|Materials and Methods|Methods|Patients and Methods|Results|Discussion|Clinical Relevance|Clinical Summary|Dietary Management|Nutritional Management|Nutrition|Conclusions?|Acknowledg(?:e)?ments?|Author Contributions|Funding|Conflicts? of Interest|Institutional Review Board Statement|Data Availability Statement|Table\s+\d+[:.]?.*)\s*:?$/iu;

  const rawSections: Array<{ title: string; lines: string[] }> = [];
  let current: { title: string; lines: string[] } = {
    title: 'Front Matter',
    lines: [],
  };

  for (const line of lines) {
    if (
      (line.length <= 120 && sectionHeadingRe.test(line)) ||
      ignoredTrailingLineRe.test(line)
    ) {
      if (current.lines.join('\n').trim().length > 0) {
        rawSections.push(current);
      }
      current = { title: line, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.join('\n').trim().length > 0) {
    rawSections.push(current);
  }

  let abstractText: string | undefined;
  const sections: StructuredSection[] = [];
  for (const sec of rawSections) {
    const body = normalizeWhitespace(sec.lines.join('\n'));
    if (!body) continue;
    if (
      /^(?:\d+(?:\.\d+)?\.?\s+)?(abstract|simple summary)\s*:?$/iu.test(
        sec.title,
      ) &&
      !abstractText
    ) {
      abstractText = body;
      continue;
    }
    if (ignoredTrailingHeadingRe.test(sec.title)) {
      continue;
    }
    if (sec.title === 'Front Matter' && body.length < 300 && rawSections.length > 1) {
      continue;
    }
    sections.push({
      title: sec.title,
      content: body,
      hasTable: /\bTable\s+\d+/iu.test(sec.title) || /\bTable\s+\d+[:.]/iu.test(body),
    });
  }

  // 若 PDF 没有标准标题行，按约 2500 字切分为逻辑块，并标记末块包含结论以防被截丢
  if (sections.length <= 1 && normalized.length > 3500) {
    const chunkSize = 2500;
    const chunks: StructuredSection[] = [];
    for (let offset = 0; offset < normalized.length; offset += chunkSize) {
      const partIdx = chunks.length + 1;
      const isLast = offset + chunkSize >= normalized.length;
      chunks.push({
        title:
          partIdx === 1
            ? 'Opening & Abstract'
            : isLast
              ? `Part ${partIdx} (Closing / Conclusions)`
              : `Part ${partIdx}`,
        content: normalized.slice(offset, offset + chunkSize).trim(),
      });
    }
    return {
      title,
      ...(abstractText ? { abstract: abstractText } : {}),
      sections: chunks,
    };
  }

  return {
    title,
    ...(abstractText ? { abstract: abstractText } : {}),
    sections:
      sections.length > 0
        ? sections
        : [{ title: 'PDF Content', content: normalized }],
  };
}

function scoreSectionPriority(section: StructuredSection): number {
  if (section.hasTable || HIGH_PRIORITY_TOP_RE.test(section.title)) {
    return 3;
  }
  if (HIGH_PRIORITY_SECONDARY_RE.test(section.title)) {
    return 2;
  }
  return 1;
}

/**
 * 将结构化文档在 maxChars 预算内精炼拼装：
 * - 指定 sectionIndex 时聚焦返回对应章节；
 * - 默认模式必含「标题/元信息 + 完整摘要 + 章节目录」，剩余预算优先分给结论/临床/营养/表格/结果等核心节，绝不裸切前 3000 字丢结论。
 */
export function assembleStructuredDocument(
  doc: StructuredAcademicDoc,
  options: { maxChars: number; sectionIndex?: number },
): {
  title: string;
  content: string;
  sections?: AcademicSectionInfo[];
  truncated: boolean;
} {
  const maxChars = clampInt(
    options.maxChars,
    DEFAULT_MAX_CHARS,
    MIN_MAX_CHARS,
    HARD_MAX_CHARS,
  );
  const sectionInfos: AcademicSectionInfo[] = doc.sections.map((sec, index) => ({
    index,
    title: sec.title,
    charLength: sec.content.length,
  }));

  const metaLine = [
    doc.journal ? `Journal: ${doc.journal}` : '',
    doc.year ? `Year: ${doc.year}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  // 1) 指定 sectionIndex 按需续读
  if (
    typeof options.sectionIndex === 'number' &&
    Number.isFinite(options.sectionIndex) &&
    doc.sections.length > 0
  ) {
    const idx = Math.floor(options.sectionIndex);
    if (idx < 0 || idx >= doc.sections.length) {
      const tocLines = sectionInfos
        .map((s) => `[${s.index}] ${s.title} (${s.charLength} chars)`)
        .join('\n');
      const fallback = [
        `Title: ${doc.title}`,
        `请求的章节索引 sectionIndex=${idx} 超出范围（有效范围 0..${doc.sections.length - 1}）。`,
        `【章节目录】\n${tocLines}`,
      ]
        .join('\n\n')
        .slice(0, maxChars);
      return {
        title: doc.title,
        content: fallback,
        sections: sectionInfos,
        truncated: false,
      };
    }

    const target = doc.sections[idx];
    const header = [
      `Title: ${doc.title}`,
      metaLine,
      `【Section ${idx}/${doc.sections.length - 1}: ${target.title}】`,
    ]
      .filter(Boolean)
      .join('\n');
    const available = Math.max(100, maxChars - header.length - 4);
    const truncated = target.content.length > available;
    const body = truncated
      ? `${target.content.slice(0, Math.max(50, available - 30)).trim()}\n...[本节已达单次字符上限]`
      : target.content;
    return {
      title: doc.title,
      content: `${header}\n\n${body}`.slice(0, maxChars),
      sections: sectionInfos,
      truncated,
    };
  }

  // 2) 默认模式：必含头部（标题 + 摘要 + 章节目录）
  const headerParts: string[] = [`Title: ${doc.title}`];
  if (metaLine) {
    headerParts.push(metaLine);
  }
  if (doc.abstract) {
    const abstractBudget = Math.min(
      doc.abstract.length,
      Math.max(800, Math.floor(maxChars * 0.38)),
    );
    const absText =
      doc.abstract.length > abstractBudget
        ? `${doc.abstract.slice(0, abstractBudget).trim()}...`
        : doc.abstract;
    headerParts.push(`【Abstract】\n${absText}`);
  }
  if (sectionInfos.length > 1) {
    const tocLines = sectionInfos
      .slice(0, 30)
      .map((s) => `[${s.index}] ${s.title} (${s.charLength} chars)`)
      .join('\n');
    headerParts.push(`【Sections (${sectionInfos.length})】\n${tocLines}`);
  }

  const headerBlock = headerParts.join('\n\n');
  if (doc.sections.length === 0) {
    const truncated = headerBlock.length > maxChars;
    return {
      title: doc.title,
      content: truncated ? headerBlock.slice(0, maxChars) : headerBlock,
      truncated,
    };
  }

  // 预留少量字符给末尾续读提示
  const footerHint =
    sectionInfos.length > 1
      ? '\n\n[正文已按核心章节精炼输出；如需查看其他章节全文，请调用 academic_web_read 并指定 sectionIndex]'
      : '';

  const totalRawSectionsLen = doc.sections.reduce(
    (sum, s) => sum + s.title.length + s.content.length + 12,
    0,
  );
  // 若全文总长本来就在预算内，按原文顺序完整输出，无需重排或截断
  if (headerBlock.length + totalRawSectionsLen + 4 <= maxChars) {
    const allBody = doc.sections
      .map((s, idx) => `## [${idx}] ${s.title}\n${s.content}`)
      .join('\n\n');
    return {
      title: doc.title,
      content: `${headerBlock}\n\n${allBody}`.slice(0, maxChars),
      sections: sectionInfos.length > 0 ? sectionInfos : undefined,
      truncated: false,
    };
  }

  // 长文预算分配：高优先级节（结论/临床/营养/表格/管理 > 结果/讨论 > 其他）保底共享预算
  let remaining = maxChars - headerBlock.length - footerHint.length - 4;
  if (remaining < 120) {
    return {
      title: doc.title,
      content: headerBlock.slice(0, maxChars),
      sections: sectionInfos,
      truncated: true,
    };
  }

  const indexed = doc.sections.map((section, index) => ({
    index,
    section,
    priority: scoreSectionPriority(section),
  }));

  // 排序：高优先级在前；同优先级中，结论/总结/表格更靠前（确保尾部的 Conclusions 不被长篇大论挤掉），其余按原文顺序
  const ordered = [...indexed].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const aIsClosing = /conclusion|summary|table/iu.test(a.section.title) ? 1 : 0;
    const bIsClosing = /conclusion|summary|table/iu.test(b.section.title) ? 1 : 0;
    if (bIsClosing !== aIsClosing) return bIsClosing - aIsClosing;
    return a.index - b.index;
  });

  const topCount = ordered.filter((item) => item.priority >= 2).length;
  const perSectionCap =
    topCount >= 3
      ? Math.max(900, Math.floor(remaining / Math.min(topCount, 5)))
      : topCount === 2
        ? Math.max(1200, Math.floor(remaining * 0.58))
        : remaining;

  const pickedBlocks: Array<{ index: number; text: string }> = [];
  let anyOmittedOrTrimmed = false;

  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i];
    const hasMoreSections = i < ordered.length - 1;
    if (remaining < 160) {
      anyOmittedOrTrimmed = true;
      continue;
    }
    const heading = `## [${item.index}] ${item.section.title}\n`;
    const maxAllowedForItem = remaining - heading.length - 4;
    const sectionLimit = hasMoreSections
      ? item.priority >= 2
        ? perSectionCap
        : Math.floor(remaining * 0.5)
      : maxAllowedForItem;
    const budgetForThis = Math.min(maxAllowedForItem, sectionLimit);
    if (budgetForThis < 100) {
      anyOmittedOrTrimmed = true;
      continue;
    }
    let body = item.section.content;
    if (body.length > budgetForThis) {
      body = `${body.slice(0, Math.max(60, budgetForThis - 20)).trim()}...`;
      anyOmittedOrTrimmed = true;
    }
    const block = `${heading}${body}`;
    pickedBlocks.push({ index: item.index, text: block });
    remaining -= block.length + 2;
  }

  // 按原文索引顺序呈现所选章节，阅读体验更自然连贯
  pickedBlocks.sort((a, b) => a.index - b.index);
  const assembled = `${headerBlock}\n\n${pickedBlocks.map((b) => b.text).join('\n\n')}${anyOmittedOrTrimmed ? footerHint : ''}`;

  return {
    title: doc.title,
    content: assembled.slice(0, maxChars),
    sections: sectionInfos,
    truncated: anyOmittedOrTrimmed || assembled.length > maxChars,
  };
}

export function extractPmcId(url: URL): string | null {
  const host = stripHostnameBrackets(url.hostname).replace(/^www\./u, '');
  if (
    host === 'pmc.ncbi.nlm.nih.gov' ||
    host === 'ncbi.nlm.nih.gov' ||
    host === 'europepmc.org' ||
    host.endsWith('.ncbi.nlm.nih.gov')
  ) {
    const match = url.pathname.match(/\/(?:articles?\/)?(?:pmc\/)?(PMC\d+)\b/iu);
    if (match) {
      return match[1].toUpperCase();
    }
  }
  return null;
}

export function extractPubMedId(url: URL): string | null {
  const host = stripHostnameBrackets(url.hostname).replace(/^www\./u, '');
  if (host === 'pubmed.ncbi.nlm.nih.gov') {
    const m = url.pathname.match(/^\/(\d+)\/?$/u);
    return m ? m[1] : null;
  }
  if (host === 'ncbi.nlm.nih.gov') {
    const m = url.pathname.match(/^\/pubmed\/(\d+)\/?$/iu);
    return m ? m[1] : null;
  }
  if (host === 'europepmc.org') {
    const m = url.pathname.match(/^\/(?:article|abstract)\/MED\/(\d+)\/?$/iu);
    return m ? m[1] : null;
  }
  return null;
}

function extractDoiString(raw: string): string | null {
  const decoded = (() => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();
  const match = decoded.match(/\b(10\.\d{4,9}\/[^\s"'<>#?]+)/iu);
  if (!match) return null;
  return match[1]
    .replace(/\/(?:pdf|full|abstract|epdf|html)\/?$/iu, '')
    .replace(/\.pdf$/iu, '')
    .replace(/[.,;)\]]+$/u, '');
}

function isLikelyPdfUrl(url: URL): boolean {
  const path = url.pathname.toLowerCase();
  if (path.endsWith('.pdf') || path.endsWith('/pdf')) {
    return true;
  }
  const format = (url.searchParams.get('format') ?? '').toLowerCase();
  return format === 'pdf';
}

function isPdfBuffer(contentType: string, buffer: Buffer): boolean {
  if (contentType.toLowerCase().includes('application/pdf')) {
    return true;
  }
  if (buffer.length >= 5) {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header === '%PDF-') return true;
  }
  return false;
}

function reconstructOpenAlexAbstract(
  invertedIndex: unknown,
): string | undefined {
  if (!invertedIndex || typeof invertedIndex !== 'object' || Array.isArray(invertedIndex)) {
    return undefined;
  }
  const pairs: Array<{ pos: number; word: string }> = [];
  for (const [word, positions] of Object.entries(
    invertedIndex as Record<string, unknown>,
  )) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && Number.isInteger(pos) && pos >= 0) {
        pairs.push({ pos, word });
      }
    }
  }
  if (pairs.length === 0) return undefined;
  pairs.sort((a, b) => a.pos - b.pos);
  return normalizeWhitespace(pairs.map((p) => p.word).join(' '));
}

function isUsableSearchTitle(title: string | undefined): boolean {
  if (!title) return false;
  const trimmed = title.trim();
  if (trimmed.length < 15 || trimmed.length > 300) return false;
  if (INTERSTITIAL_PATTERNS.some((re) => re.test(trimmed))) return false;
  if (/^(403|404|500|error|forbidden|not found|just a moment|cloudflare|login|sign in|学术文献页面)$/iu.test(trimmed)) {
    return false;
  }
  return true;
}

async function readResponseBufferWithLimit(
  response: Response,
  maxBytes: number,
  options: { rejectOnOverflow?: boolean } = {},
): Promise<Buffer> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (
      options.rejectOnOverflow &&
      Number.isFinite(declared) &&
      declared > maxBytes
    ) {
      await response.body?.cancel?.().catch(() => undefined);
      throw new Error(
        `目标文件体积超过上限（${Math.round(declared / 1024 / 1024)}MB > ${Math.round(maxBytes / 1024 / 1024)}MB）`,
      );
    }
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    const arrayBuf = await response.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (options.rejectOnOverflow && buf.length > maxBytes) {
      throw new Error(
        `目标文件体积超过上限（>${Math.round(maxBytes / 1024 / 1024)}MB）`,
      );
    }
    return buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const chunk = Buffer.from(value);
      if (total + chunk.length > maxBytes) {
        if (options.rejectOnOverflow) {
          await reader.cancel().catch(() => undefined);
          throw new Error(
            `目标文件体积超过上限（>${Math.round(maxBytes / 1024 / 1024)}MB）`,
          );
        }
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(chunk.subarray(0, remaining));
          total += remaining;
        }
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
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
 * 面向营养方案设计阶段的权威学术联网检索与全文/摘要阅读服务。
 * 通过白名单域名过滤 + SSRF 防护 + 官方免费全文 API（PMC / Europe PMC / PubMed / OpenAlex）+ PDF 二进制抽取，
 * 实现结构化分段阅读并杜绝营销软文、反爬假成功与幻觉链接。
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
    sectionIndex?: number;
  }): Promise<AcademicReadResult> {
    const parsed = assertSafeAcademicUrl(input.url);
    parsed.hash = '';
    const cleanUrl = parsed.toString();
    const host = stripHostnameBrackets(parsed.hostname);
    const maxChars = clampInt(
      input.maxChars,
      DEFAULT_MAX_CHARS,
      MIN_MAX_CHARS,
      HARD_MAX_CHARS,
    );
    const sectionIndex =
      typeof input.sectionIndex === 'number' &&
      Number.isFinite(input.sectionIndex)
        ? Math.max(0, Math.floor(input.sectionIndex))
        : undefined;

    if (this.pageFetcher) {
      const fetched = await this.pageFetcher(cleanUrl);
      const rawContent = (fetched.content ?? '').trim();
      const truncated = rawContent.length > maxChars;
      const content = truncated ? rawContent.slice(0, maxChars) : rawContent;
      return {
        url: cleanUrl,
        ...(fetched.resolvedUrl ? { resolvedUrl: fetched.resolvedUrl } : {}),
        host,
        title: (fetched.title || host).trim(),
        readStatus: fetched.readStatus ?? 'FULL_TEXT',
        ...(fetched.sourceChannel
          ? { sourceChannel: fetched.sourceChannel }
          : {}),
        content,
        ...(fetched.sections ? { sections: fetched.sections } : {}),
        truncated,
        ...(fetched.note ? { note: fetched.note } : {}),
      };
    }

    return this.fetchLiveAcademicPage(parsed, { maxChars, sectionIndex });
  }

  private async resolveWebSearchClient(): Promise<WebSearchPort | null> {
    if (this.webSearch) {
      return this.webSearch;
    }
    try {
      const config = await this.providerConfig?.getEnabledDeepSeekRuntimeConfig(
        {
          fallbackToDefault: true,
          fallbackToAnyPurpose: true,
        },
      );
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
            (id: unknown): id is string =>
              typeof id === 'string' && /^\d+$/u.test(id),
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
        const journal = String(
          entry.fulljournalname ?? entry.source ?? '',
        ).trim();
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
    options: { maxChars: number; sectionIndex?: number },
  ): Promise<AcademicReadResult> {
    const cleanUrl = parsed.toString();
    const host = stripHostnameBrackets(parsed.hostname);

    // 通道 1：PMC / Europe PMC 标识符直通免费官方 JATS XML
    const pmcId = extractPmcId(parsed);
    if (pmcId) {
      const pmcResult = await this.fetchPmcArticle(pmcId, {
        originalUrl: cleanUrl,
        originalHost: host,
        maxChars: options.maxChars,
        sectionIndex: options.sectionIndex,
      });
      if (pmcResult) {
        return pmcResult;
      }
      throw new Error(
        `无法通过 PMC / Europe PMC 官方接口读取文献 ${pmcId}（${cleanUrl}），请稍后重试或换用其他文献链接`,
      );
    }

    // 通道 2：PubMed URL 直通 NCBI 官方摘要 + 反查关联 PMCID 自动升级全文
    const pmid = extractPubMedId(parsed);
    if (pmid) {
      const pubmedResult = await this.fetchPubMedArticle(pmid, {
        originalUrl: cleanUrl,
        originalHost: host,
        maxChars: options.maxChars,
        sectionIndex: options.sectionIndex,
      });
      if (pubmedResult) {
        return pubmedResult;
      }
      throw new Error(
        `无法通过 PubMed 官方接口读取文献 PMID:${pmid}（${cleanUrl}），请换用其他文献链接`,
      );
    }

    // 通道 3：DOI / PDF / 期刊页直读与开放索引反查降级（按实际 contentType 区分 HTML 4MB 与 PDF 16MB + 溢出拒收）
    const likelyPdf = isLikelyPdfUrl(parsed);
    const fetched = await this.fetchResourceWithSafeRedirects(parsed, {
      maxBytes: MAX_TEXT_FETCH_BYTES,
      pdfMaxBytes: MAX_PDF_FETCH_BYTES,
      timeoutMs: likelyPdf ? BINARY_TIMEOUT_MS : TEXT_TIMEOUT_MS,
      accept: likelyPdf
        ? 'application/pdf, text/html, application/xml;q=0.9, */*;q=0.8'
        : 'text/html, application/xml, application/pdf, text/plain, application/json;q=0.9, */*;q=0.8',
      rejectOnOverflow: false,
      rejectOnPdfOverflow: true,
    });

    const finalUrlObj = (() => {
      try {
        return fetched?.finalUrl ? new URL(fetched.finalUrl) : parsed;
      } catch {
        return parsed;
      }
    })();

    // 若 DOI 等重定向后落到了 PMC 或 PubMed，自动切换至官方 XML 通道
    const redirectedPmcId = extractPmcId(finalUrlObj);
    if (redirectedPmcId) {
      const pmcResult = await this.fetchPmcArticle(redirectedPmcId, {
        originalUrl: cleanUrl,
        originalHost: host,
        resolvedUrl: `https://pmc.ncbi.nlm.nih.gov/articles/${redirectedPmcId}/`,
        maxChars: options.maxChars,
        sectionIndex: options.sectionIndex,
      });
      if (pmcResult) return pmcResult;
    }
    const redirectedPmid = extractPubMedId(finalUrlObj);
    if (redirectedPmid) {
      const pubmedResult = await this.fetchPubMedArticle(redirectedPmid, {
        originalUrl: cleanUrl,
        originalHost: host,
        resolvedUrl: `https://pubmed.ncbi.nlm.nih.gov/${redirectedPmid}/`,
        maxChars: options.maxChars,
        sectionIndex: options.sectionIndex,
      });
      if (pubmedResult) return pubmedResult;
    }

    let candidateDoi =
      extractDoiString(cleanUrl) ??
      extractDoiString(finalUrlObj.toString()) ??
      undefined;
    let candidateTitle: string | undefined;

    if (fetched?.ok) {
      // 3A. 二进制 PDF 论文解析通道（上限 16MB，最多解析前 40 页）
      if (isPdfBuffer(fetched.contentType, fetched.buffer)) {
        const pdfResult = await this.parsePdfBufferToReadResult(
          fetched.buffer,
          {
            originalUrl: cleanUrl,
            originalHost: host,
            resolvedUrl:
              fetched.finalUrl && fetched.finalUrl !== cleanUrl
                ? fetched.finalUrl
                : undefined,
            maxChars: options.maxChars,
            sectionIndex: options.sectionIndex,
          },
        );
        if (pdfResult) {
          return pdfResult;
        }
      } else {
        // 3B. 普通学术 HTML 页面（先剥离噪声，再做防拦截双条件判别）
        const textSlice =
          fetched.buffer.length > MAX_TEXT_FETCH_BYTES
            ? fetched.buffer.subarray(0, MAX_TEXT_FETCH_BYTES).toString('utf8')
            : fetched.buffer.toString('utf8');

        // 少数接口直接返回 JATS XML
        if (
          fetched.contentType.includes('xml') &&
          /<article(?=\s|\/|>)/iu.test(textSlice)
        ) {
          const parsedXml = parseJatsXml(textSlice);
          if (parsedXml) {
            const xmlResult = this.buildReadResultFromStructuredDoc(parsedXml, {
              originalUrl: cleanUrl,
              originalHost: host,
              resolvedUrl:
                fetched.finalUrl && fetched.finalUrl !== cleanUrl
                  ? fetched.finalUrl
                  : undefined,
              sourceChannel: 'xml_article',
              maxChars: options.maxChars,
              sectionIndex: options.sectionIndex,
            });
            if (xmlResult) {
              return xmlResult;
            }
          }
        }

        const parsedHtml = htmlToStructuredDoc(textSlice);
        if (!candidateDoi && parsedHtml.metaDoi) {
          candidateDoi = parsedHtml.metaDoi;
        }
        if (!candidateDoi) {
          candidateDoi = extractDoiString(textSlice.slice(0, 20_000)) ?? undefined;
        }
        if (isUsableSearchTitle(parsedHtml.metaTitle)) {
          candidateTitle = parsedHtml.metaTitle;
        } else if (isUsableSearchTitle(parsedHtml.title)) {
          candidateTitle = parsedHtml.title;
        }

        const isShell = isAntiBotOrPaywallShell({
          title: parsedHtml.title,
          content: parsedHtml.content,
        });

        if (!isShell && parsedHtml.content.length >= 150) {
          const hasSubstantialFullText =
            parsedHtml.content.length >= 1200 &&
            !(parsedHtml.hasPaywallHint && parsedHtml.content.length < 1500);

          if (hasSubstantialFullText) {
            const assembled = assembleStructuredDocument(parsedHtml.doc, {
              maxChars: options.maxChars,
              sectionIndex: options.sectionIndex,
            });
            return {
              url: cleanUrl,
              ...(fetched.finalUrl && fetched.finalUrl !== cleanUrl
                ? { resolvedUrl: fetched.finalUrl }
                : {}),
              host,
              title: assembled.title || parsedHtml.title,
              readStatus: 'FULL_TEXT',
              sourceChannel: 'html_article',
              content: assembled.content,
              ...(assembled.sections && assembled.sections.length > 1
                ? { sections: assembled.sections }
                : {}),
              truncated: assembled.truncated,
            };
          }

          // 页面内容偏短且含付费墙提示时，先尝试开放索引查找免费全文副本，无副本时再降级摘要
          if (parsedHtml.hasPaywallHint || parsedHtml.content.length < 1200) {
            const openFallback = await this.resolveViaOpenAcademicIndexes({
              originalUrl: cleanUrl,
              originalHost: host,
              doi: candidateDoi,
              title: candidateTitle,
              maxChars: options.maxChars,
              sectionIndex: options.sectionIndex,
            });
            if (openFallback) {
              return openFallback;
            }
          }

          // 若无开放索引结果但页面本身确有可读学术摘要/短文，如实返回
          const assembled = assembleStructuredDocument(parsedHtml.doc, {
            maxChars: options.maxChars,
            sectionIndex: options.sectionIndex,
          });
          return {
            url: cleanUrl,
            ...(fetched.finalUrl && fetched.finalUrl !== cleanUrl
              ? { resolvedUrl: fetched.finalUrl }
              : {}),
            host,
            title: assembled.title || parsedHtml.title,
            readStatus: parsedHtml.hasPaywallHint
              ? 'ABSTRACT_ONLY'
              : 'FULL_TEXT',
            sourceChannel: 'html_article',
            content: assembled.content,
            ...(assembled.sections && assembled.sections.length > 1
              ? { sections: assembled.sections }
              : {}),
            truncated: assembled.truncated,
            ...(parsedHtml.hasPaywallHint
              ? { note: '期刊页面需订阅全文，已提取页面公开摘要内容' }
              : {}),
          };
        }
      }
    } else if (fetched && fetched.buffer.length > 0) {
      // 403/401 响应体中偶有 citation_doi / citation_title 元信息可供开放索引反查
      const errorHtml = fetched.buffer.subarray(0, 50_000).toString('utf8');
      const parsedErr = htmlToStructuredDoc(errorHtml);
      if (!candidateDoi && parsedErr.metaDoi) {
        candidateDoi = parsedErr.metaDoi;
      }
      if (isUsableSearchTitle(parsedErr.metaTitle)) {
        candidateTitle = parsedErr.metaTitle;
      }
    }

    // 3C. 直连被拒、撞反爬壳页或解析失败：查 Europe PMC / OpenAlex 免费开放副本或正式摘要
    const openFallback = await this.resolveViaOpenAcademicIndexes({
      originalUrl: cleanUrl,
      originalHost: host,
      doi: candidateDoi,
      title: candidateTitle,
      maxChars: options.maxChars,
      sectionIndex: options.sectionIndex,
    });
    if (openFallback) {
      return openFallback;
    }

    throw new Error(
      `无法读取该学术文献正文（${cleanUrl}）：目标站点触发访问/订阅限制且未在开放索引（Europe PMC / OpenAlex）找到免费全文或摘要，请换用 PubMed / PMC / 开放获取文献链接`,
    );
  }

  private async fetchPmcArticle(
    pmcId: string,
    options: {
      originalUrl: string;
      originalHost: string;
      resolvedUrl?: string;
      maxChars: number;
      sectionIndex?: number;
    },
  ): Promise<AcademicReadResult | null> {
    let abstractOnlyCandidate: AcademicReadResult | null = null;

    // 1. 优先 NCBI E-utilities 官方免费 JATS XML
    const ncbiUrl = new URL(
      'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi',
    );
    ncbiUrl.searchParams.set('db', 'pmc');
    ncbiUrl.searchParams.set('id', pmcId);
    ncbiUrl.searchParams.set('retmode', 'xml');

    const ncbiRes = await this.fetchResourceWithSafeRedirects(ncbiUrl, {
      maxBytes: MAX_TEXT_FETCH_BYTES,
      timeoutMs: TEXT_TIMEOUT_MS,
      accept: 'application/xml, text/xml;q=0.9, */*;q=0.8',
    });

    if (ncbiRes?.ok) {
      const xml = ncbiRes.buffer.toString('utf8');
      const doc = parseJatsXml(xml);
      if (doc) {
        const result = this.buildReadResultFromStructuredDoc(doc, {
          originalUrl: options.originalUrl,
          originalHost: options.originalHost,
          resolvedUrl: options.resolvedUrl,
          sourceChannel: 'pmc_efetch',
          maxChars: options.maxChars,
          sectionIndex: options.sectionIndex,
          abstractOnlyNote:
            '该 PMC 记录因出版商 XML 授权限制未包含正文主体，已返回官方完整摘要',
        });
        if (result?.readStatus === 'FULL_TEXT') {
          return result;
        }
        if (result) {
          abstractOnlyCandidate = result;
        }
      }
    }

    // 2. 回退 Europe PMC 官方免费 fullTextXML
    const epmcUrl = new URL(
      `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(pmcId)}/fullTextXML`,
    );
    const epmcRes = await this.fetchResourceWithSafeRedirects(epmcUrl, {
      maxBytes: MAX_TEXT_FETCH_BYTES,
      timeoutMs: TEXT_TIMEOUT_MS,
      accept: 'application/xml, text/xml;q=0.9, */*;q=0.8',
    });

    if (epmcRes?.ok) {
      const xml = epmcRes.buffer.toString('utf8');
      const doc = parseJatsXml(xml);
      if (doc) {
        const result = this.buildReadResultFromStructuredDoc(doc, {
          originalUrl: options.originalUrl,
          originalHost: options.originalHost,
          resolvedUrl: options.resolvedUrl,
          sourceChannel: 'europepmc_xml',
          maxChars: options.maxChars,
          sectionIndex: options.sectionIndex,
          abstractOnlyNote:
            '该 Europe PMC 记录仅开放官方摘要，未开放 XML 全文主体',
        });
        if (result?.readStatus === 'FULL_TEXT') {
          return result;
        }
        if (result) {
          abstractOnlyCandidate = abstractOnlyCandidate ?? result;
        }
      }
    }

    if (abstractOnlyCandidate) {
      return abstractOnlyCandidate;
    }

    // 3. 若两条 XML 接口均失败或仅返回无摘要受限壳页，尝试 Europe PMC Search 获取完整正式摘要/开放副本
    return this.searchEuropePmcByQuery(`EXT_ID:${pmcId} AND SRC:PMC`, {
      originalUrl: options.originalUrl,
      originalHost: options.originalHost,
      maxChars: options.maxChars,
      sectionIndex: options.sectionIndex,
      allowPmcUpgrade: false,
    });
  }

  private async fetchPubMedArticle(
    pmid: string,
    options: {
      originalUrl: string;
      originalHost: string;
      resolvedUrl?: string;
      maxChars: number;
      sectionIndex?: number;
    },
  ): Promise<AcademicReadResult | null> {
    const efetchUrl = new URL(
      'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi',
    );
    efetchUrl.searchParams.set('db', 'pubmed');
    efetchUrl.searchParams.set('id', pmid);
    efetchUrl.searchParams.set('retmode', 'xml');

    const res = await this.fetchResourceWithSafeRedirects(efetchUrl, {
      maxBytes: MAX_TEXT_FETCH_BYTES,
      timeoutMs: TEXT_TIMEOUT_MS,
      accept: 'application/xml, text/xml;q=0.9, */*;q=0.8',
    });

    if (res?.ok) {
      const xml = res.buffer.toString('utf8');
      // 先剔除 <ReferenceList>（含嵌套参考文献），严防匹配到参考文献的 PMCID 或把 <Title>References</Title> 拼入期刊名
      const articleXml = stripTopLevelXmlBlocks(xml, 'ReferenceList');

      // 仅从论文自身 <PubmedData> 下第一个 <ArticleIdList> 提取关联 PMCID，有则自动升级走通道 1 读取免费官方全文
      const pubmedDataBlock =
        extractTopLevelXmlBlocks(articleXml, 'PubmedData')[0] ?? articleXml;
      const primaryArticleIdList =
        extractTopLevelXmlBlocks(pubmedDataBlock, 'ArticleIdList')[0] ?? '';
      const pmcMatch = primaryArticleIdList.match(
        /<ArticleId(?=\s|\/|>)[^>]*\bIdType=["']pmc["'][^>]*>\s*(PMC\d+|\d+)\s*<\/ArticleId>/iu,
      );
      if (pmcMatch) {
        const rawId = pmcMatch[1].toUpperCase();
        const pmcId = rawId.startsWith('PMC') ? rawId : `PMC${rawId}`;
        const pmcUrl = `https://pmc.ncbi.nlm.nih.gov/articles/${pmcId}/`;
        const fullText = await this.fetchPmcArticle(pmcId, {
          originalUrl: options.originalUrl,
          originalHost: options.originalHost,
          resolvedUrl: pmcUrl,
          maxChars: options.maxChars,
          sectionIndex: options.sectionIndex,
        });
        if (fullText && fullText.readStatus === 'FULL_TEXT') {
          return fullText;
        }
      }

      const title =
        extractXmlTagText(articleXml, 'ArticleTitle') || `PubMed PMID:${pmid}`;
      // 期刊名仅从 <Journal>...</Journal> 内提取 <Title>
      const journalBlock =
        extractTopLevelXmlBlocks(articleXml, 'Journal')[0] ?? '';
      const journal = journalBlock
        ? extractXmlTagText(journalBlock, 'Title')
        : '';
      const yearMatch = articleXml.match(
        /<PubDate(?=\s|\/|>)[^>]*>[\s\S]*?<Year(?=\s|\/|>)[^>]*>(\d{4})<\/Year>/iu,
      );
      const year = yearMatch ? Number(yearMatch[1]) : undefined;

      // 保留 PubMed 结构化摘要的 Label（如 BACKGROUND / METHODS / RESULTS / CONCLUSIONS）
      const abstractPieces = [
        ...articleXml.matchAll(
          /<AbstractText(?=\s|\/|>)([^>]*)>([\s\S]*?)<\/AbstractText>/giu,
        ),
      ]
        .map((m) => {
          const labelMatch = m[1].match(/\bLabel=["']([^"']+)["']/iu);
          const body = stripTagsToText(m[2]);
          if (!body) return '';
          return labelMatch ? `${labelMatch[1]}: ${body}` : body;
        })
        .filter(Boolean);
      const abstractText = abstractPieces.join('\n\n');

      if (abstractText) {
        const assembled = assembleStructuredDocument(
          {
            title,
            ...(journal ? { journal } : {}),
            ...(year ? { year } : {}),
            abstract: abstractText,
            sections: [],
          },
          { maxChars: options.maxChars },
        );
        return {
          url: options.originalUrl,
          ...(options.resolvedUrl ? { resolvedUrl: options.resolvedUrl } : {}),
          host: options.originalHost,
          title: assembled.title,
          readStatus: 'ABSTRACT_ONLY',
          sourceChannel: 'pubmed_efetch',
          content: assembled.content,
          truncated: assembled.truncated,
          note: '该 PubMed 文献无关联 PMC 开放全文，已通过 NCBI 官方接口返回完整正式摘要',
        };
      }
    }

    // PubMed efetch 失败时回退 Europe PMC 按 PMID 查询
    return this.searchEuropePmcByQuery(`EXT_ID:${pmid} AND SRC:MED`, {
      originalUrl: options.originalUrl,
      originalHost: options.originalHost,
      maxChars: options.maxChars,
      sectionIndex: options.sectionIndex,
      allowPmcUpgrade: true,
    });
  }

  private async parsePdfBufferToReadResult(
    buffer: Buffer,
    options: {
      originalUrl: string;
      originalHost: string;
      resolvedUrl?: string;
      maxChars: number;
      sectionIndex?: number;
    },
  ): Promise<AcademicReadResult | null> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const pdfParse = require('pdf-parse') as (
        data: Buffer | Uint8Array,
        opts?: { max?: number },
      ) => Promise<{ text: string; numpages?: number; info?: Record<string, unknown> }>;
      const parsed = await pdfParse(buffer, { max: MAX_PDF_PARSE_PAGES });
      const rawText = String(parsed?.text ?? '').trim();
      if (rawText.replace(/\s+/gu, '').length < 200) {
        return null;
      }
      const infoTitle =
        typeof parsed?.info?.Title === 'string' &&
        parsed.info.Title.trim().length >= 12
          ? parsed.info.Title.trim()
          : undefined;
      const doc = parsePdfTextToStructuredDoc(
        rawText,
        infoTitle || options.originalHost,
        infoTitle,
      );
      const assembled = assembleStructuredDocument(doc, {
        maxChars: options.maxChars,
        sectionIndex: options.sectionIndex,
      });
      return {
        url: options.originalUrl,
        ...(options.resolvedUrl ? { resolvedUrl: options.resolvedUrl } : {}),
        host: options.originalHost,
        title: assembled.title,
        readStatus: 'FULL_TEXT',
        sourceChannel: 'open_pdf',
        content: assembled.content,
        ...(assembled.sections && assembled.sections.length > 1
          ? { sections: assembled.sections }
          : {}),
        truncated: assembled.truncated,
      };
    } catch (error) {
      this.logger.warn(
        `[academic-web-search] PDF 文本抽取失败（${options.originalUrl}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  private async resolveViaOpenAcademicIndexes(options: {
    originalUrl: string;
    originalHost: string;
    doi?: string;
    title?: string;
    maxChars: number;
    sectionIndex?: number;
  }): Promise<AcademicReadResult | null> {
    const doi = options.doi?.trim();
    const title = isUsableSearchTitle(options.title)
      ? options.title!.trim()
      : undefined;

    if (!doi && !title) {
      return null;
    }

    // 1. 先查 Europe PMC REST Search（支持直接命中 PMCID 升级全文或返回正式摘要）
    const epmcQuery = doi
      ? `DOI:"${doi}"`
      : `TITLE:"${title!.replace(/"/gu, '')}"`;
    const epmcResult = await this.searchEuropePmcByQuery(epmcQuery, {
      originalUrl: options.originalUrl,
      originalHost: options.originalHost,
      maxChars: options.maxChars,
      sectionIndex: options.sectionIndex,
      allowPmcUpgrade: true,
    });
    if (epmcResult) {
      return epmcResult;
    }

    // 2. 再查 OpenAlex 公开免费 API（无密钥）
    return this.searchOpenAlex({
      originalUrl: options.originalUrl,
      originalHost: options.originalHost,
      doi,
      title,
      maxChars: options.maxChars,
      sectionIndex: options.sectionIndex,
    });
  }

  private async searchEuropePmcByQuery(
    query: string,
    options: {
      originalUrl: string;
      originalHost: string;
      maxChars: number;
      sectionIndex?: number;
      allowPmcUpgrade: boolean;
    },
  ): Promise<AcademicReadResult | null> {
    const searchUrl = new URL(
      'https://www.ebi.ac.uk/europepmc/webservices/rest/search',
    );
    searchUrl.searchParams.set('query', query);
    searchUrl.searchParams.set('resultType', 'core');
    searchUrl.searchParams.set('format', 'json');
    searchUrl.searchParams.set('pageSize', '3');

    const json = (await this.fetchJsonWithSafeGuard(searchUrl)) as any;
    const hitList = Array.isArray(json?.resultList?.result)
      ? json.resultList.result
      : [];
    const hit = hitList[0];
    if (!hit || typeof hit !== 'object') {
      return null;
    }

    const pmcid =
      typeof hit.pmcid === 'string' && /^PMC\d+$/iu.test(hit.pmcid.trim())
        ? hit.pmcid.trim().toUpperCase()
        : null;

    if (pmcid && options.allowPmcUpgrade) {
      const resolvedPmcUrl = `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`;
      const pmcFull = await this.fetchPmcArticle(pmcid, {
        originalUrl: options.originalUrl,
        originalHost: options.originalHost,
        resolvedUrl: resolvedPmcUrl,
        maxChars: options.maxChars,
        sectionIndex: options.sectionIndex,
      });
      if (pmcFull && pmcFull.readStatus === 'FULL_TEXT') {
        return pmcFull;
      }
    }

    // 尝试合法白名单开放 PDF 链接（若有）
    const fullTextUrls = Array.isArray(hit?.fullTextUrlList?.fullTextUrl)
      ? hit.fullTextUrlList.fullTextUrl
      : [];
    for (const entry of fullTextUrls) {
      if (
        entry?.availabilityCode === 'OA' &&
        String(entry?.documentStyle ?? '').toLowerCase() === 'pdf' &&
        typeof entry?.url === 'string'
      ) {
        try {
          const oaPdfUrl = assertSafeAcademicUrl(entry.url);
          const pdfRes = await this.fetchResourceWithSafeRedirects(oaPdfUrl, {
            maxBytes: MAX_TEXT_FETCH_BYTES,
            pdfMaxBytes: MAX_PDF_FETCH_BYTES,
            timeoutMs: BINARY_TIMEOUT_MS,
            accept: 'application/pdf, */*;q=0.8',
            rejectOnOverflow: false,
            rejectOnPdfOverflow: true,
          });
          if (pdfRes?.ok && isPdfBuffer(pdfRes.contentType, pdfRes.buffer)) {
            const pdfRead = await this.parsePdfBufferToReadResult(
              pdfRes.buffer,
              {
                originalUrl: options.originalUrl,
                originalHost: options.originalHost,
                resolvedUrl: pdfRes.finalUrl || oaPdfUrl.toString(),
                maxChars: options.maxChars,
                sectionIndex: options.sectionIndex,
              },
            );
            if (pdfRead) return pdfRead;
          }
        } catch (error) {
          if (isSecurityRejectionError(error)) {
            continue;
          }
        }
      }
    }

    const rawAbstract =
      typeof hit.abstractText === 'string'
        ? stripTagsToText(hit.abstractText)
        : '';
    if (rawAbstract.length >= 60) {
      const title =
        typeof hit.title === 'string' && hit.title.trim()
          ? stripTagsToText(hit.title)
          : options.originalHost;
      const journal =
        typeof hit?.journalInfo?.journal?.title === 'string'
          ? hit.journalInfo.journal.title.trim()
          : typeof hit.journalTitle === 'string'
            ? hit.journalTitle.trim()
            : undefined;
      const year = Number(hit.pubYear) || undefined;
      const resolvedUrl =
        typeof hit.pmid === 'string' && /^\d+$/u.test(hit.pmid)
          ? `https://pubmed.ncbi.nlm.nih.gov/${hit.pmid}/`
          : typeof hit.source === 'string' && typeof hit.id === 'string'
            ? `https://europepmc.org/article/${encodeURIComponent(hit.source)}/${encodeURIComponent(hit.id)}`
            : undefined;

      const assembled = assembleStructuredDocument(
        {
          title,
          ...(journal ? { journal } : {}),
          ...(year ? { year } : {}),
          abstract: rawAbstract,
          sections: [],
        },
        { maxChars: options.maxChars },
      );

      return {
        url: options.originalUrl,
        ...(resolvedUrl && resolvedUrl !== options.originalUrl
          ? { resolvedUrl }
          : {}),
        host: options.originalHost,
        title: assembled.title,
        readStatus: 'ABSTRACT_ONLY',
        sourceChannel: 'europepmc_search',
        content: assembled.content,
        truncated: assembled.truncated,
        note: '闭源期刊无开放全文，已通过 Europe PMC 公开索引返回完整正式摘要',
      };
    }

    return null;
  }

  private async searchOpenAlex(options: {
    originalUrl: string;
    originalHost: string;
    doi?: string;
    title?: string;
    maxChars: number;
    sectionIndex?: number;
  }): Promise<AcademicReadResult | null> {
    let apiUrl: URL;
    if (options.doi) {
      apiUrl = new URL(
        `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(options.doi)}`,
      );
    } else if (options.title) {
      apiUrl = new URL('https://api.openalex.org/works');
      apiUrl.searchParams.set('search', options.title);
      apiUrl.searchParams.set('per-page', '3');
    } else {
      return null;
    }

    const json = (await this.fetchJsonWithSafeGuard(apiUrl)) as any;
    const work = options.doi
      ? json
      : Array.isArray(json?.results)
        ? json.results[0]
        : null;
    if (!work || typeof work !== 'object') {
      return null;
    }

    const rawPmcid =
      typeof work?.ids?.pmcid === 'string' ? work.ids.pmcid : '';
    const pmcMatch = rawPmcid.match(/(PMC\d+)/iu);
    if (pmcMatch) {
      const pmcId = pmcMatch[1].toUpperCase();
      const resolvedUrl = `https://pmc.ncbi.nlm.nih.gov/articles/${pmcId}/`;
      const pmcFull = await this.fetchPmcArticle(pmcId, {
        originalUrl: options.originalUrl,
        originalHost: options.originalHost,
        resolvedUrl,
        maxChars: options.maxChars,
        sectionIndex: options.sectionIndex,
      });
      if (pmcFull && pmcFull.readStatus === 'FULL_TEXT') {
        return pmcFull;
      }
    }

    const oaPdfCandidate =
      work?.best_oa_location?.pdf_url ?? work?.open_access?.oa_url;
    if (typeof oaPdfCandidate === 'string' && oaPdfCandidate.trim()) {
      try {
        const oaUrl = assertSafeAcademicUrl(oaPdfCandidate);
        const oaRes = await this.fetchResourceWithSafeRedirects(oaUrl, {
          maxBytes: MAX_TEXT_FETCH_BYTES,
          pdfMaxBytes: MAX_PDF_FETCH_BYTES,
          timeoutMs: BINARY_TIMEOUT_MS,
          accept: 'application/pdf, */*;q=0.8',
          rejectOnOverflow: false,
          rejectOnPdfOverflow: true,
        });
        if (oaRes?.ok && isPdfBuffer(oaRes.contentType, oaRes.buffer)) {
          const pdfRead = await this.parsePdfBufferToReadResult(oaRes.buffer, {
            originalUrl: options.originalUrl,
            originalHost: options.originalHost,
            resolvedUrl: oaRes.finalUrl || oaUrl.toString(),
            maxChars: options.maxChars,
            sectionIndex: options.sectionIndex,
          });
          if (pdfRead) return pdfRead;
        }
      } catch {
        // 忽略无效或不合规 OA 链接，继续尝试 OpenAlex 摘要降级
      }
    }

    const abstractText = reconstructOpenAlexAbstract(
      work.abstract_inverted_index,
    );
    if (abstractText && abstractText.length >= 60) {
      const title =
        typeof work.display_name === 'string' && work.display_name.trim()
          ? work.display_name.trim()
          : options.title || options.originalHost;
      const journal =
        typeof work?.primary_location?.source?.display_name === 'string'
          ? work.primary_location.source.display_name.trim()
          : undefined;
      const year =
        typeof work.publication_year === 'number'
          ? work.publication_year
          : undefined;
      const rawPmid =
        typeof work?.ids?.pmid === 'string' ? work.ids.pmid : undefined;
      const resolvedUrl =
        rawPmid && normalizeAcademicUrl(rawPmid)
          ? normalizeAcademicUrl(rawPmid)!
          : undefined;

      const assembled = assembleStructuredDocument(
        {
          title,
          ...(journal ? { journal } : {}),
          ...(year ? { year } : {}),
          abstract: abstractText,
          sections: [],
        },
        { maxChars: options.maxChars },
      );

      return {
        url: options.originalUrl,
        ...(resolvedUrl && resolvedUrl !== options.originalUrl
          ? { resolvedUrl }
          : {}),
        host: options.originalHost,
        title: assembled.title,
        readStatus: 'ABSTRACT_ONLY',
        sourceChannel: 'openalex_abstract',
        content: assembled.content,
        truncated: assembled.truncated,
        note: '闭源期刊无开放全文，已通过 OpenAlex 公开元数据返回完整正式摘要',
      };
    }

    return null;
  }

  private buildReadResultFromStructuredDoc(
    doc: StructuredAcademicDoc,
    options: {
      originalUrl: string;
      originalHost: string;
      resolvedUrl?: string;
      sourceChannel: string;
      maxChars: number;
      sectionIndex?: number;
      abstractOnlyNote?: string;
    },
  ): AcademicReadResult | null {
    const bodyChars = doc.sections.reduce(
      (sum, sec) => sum + sec.content.length,
      0,
    );
    const hasFullBody = doc.sections.length > 0 && bodyChars >= 150;
    // 既无实质正文又无有效摘要（如仅返回标题或版权声明短句），不得误判为 ABSTRACT_ONLY
    if (!hasFullBody && !hasEffectiveAbstract(doc.abstract)) {
      return null;
    }
    const assembled = assembleStructuredDocument(doc, {
      maxChars: options.maxChars,
      sectionIndex: options.sectionIndex,
    });

    if (hasFullBody) {
      return {
        url: options.originalUrl,
        ...(options.resolvedUrl && options.resolvedUrl !== options.originalUrl
          ? { resolvedUrl: options.resolvedUrl }
          : {}),
        host: options.originalHost,
        title: assembled.title,
        readStatus: 'FULL_TEXT',
        sourceChannel: options.sourceChannel,
        content: assembled.content,
        ...(assembled.sections && assembled.sections.length > 0
          ? { sections: assembled.sections }
          : {}),
        truncated: assembled.truncated,
      };
    }

    return {
      url: options.originalUrl,
      ...(options.resolvedUrl && options.resolvedUrl !== options.originalUrl
        ? { resolvedUrl: options.resolvedUrl }
        : {}),
      host: options.originalHost,
      title: assembled.title,
      readStatus: 'ABSTRACT_ONLY',
      sourceChannel: options.sourceChannel,
      content: assembled.content,
      truncated: assembled.truncated,
      note:
        options.abstractOnlyNote ||
        '该文献当前仅返回官方正式摘要，未包含正文全文',
    };
  }

  private async fetchJsonWithSafeGuard(url: URL): Promise<unknown> {
    const res = await this.fetchResourceWithSafeRedirects(url, {
      maxBytes: MAX_TEXT_FETCH_BYTES,
      timeoutMs: TEXT_TIMEOUT_MS,
      accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
    });
    if (!res?.ok) return null;
    try {
      return JSON.parse(res.buffer.toString('utf8'));
    } catch {
      return null;
    }
  }

  private async fetchResourceWithSafeRedirects(
    initialUrl: URL,
    options: {
      maxBytes: number;
      pdfMaxBytes?: number;
      timeoutMs: number;
      accept: string;
      rejectOnOverflow?: boolean;
      rejectOnPdfOverflow?: boolean;
    },
  ): Promise<SafeFetchResult | null> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (currentUrl.username || currentUrl.password) {
        throw new Error('不允许访问携带认证凭据的 URL');
      }
      const host = stripHostnameBrackets(currentUrl.hostname);
      if (isPrivateOrLoopbackHost(host)) {
        throw new Error(`不允许访问内网、本地回环或私有地址（${host}）`);
      }
      if (!isAllowedAcademicHost(host)) {
        throw new Error(`非可信学术来源（${host}）`);
      }
      await assertResolvedHostIsPublic(host);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
      try {
        const response = await fetch(currentUrl.toString(), {
          redirect: 'manual',
          headers: {
            Accept: options.accept,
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
          await response.body?.cancel?.().catch(() => undefined);
          currentUrl = new URL(nextLocation, currentUrl);
          if (
            currentUrl.protocol !== 'http:' &&
            currentUrl.protocol !== 'https:'
          ) {
            throw new Error('不允许重定向到非 http/https 协议');
          }
          if (currentUrl.username || currentUrl.password) {
            throw new Error('不允许重定向到携带认证凭据的 URL');
          }
          continue;
        }

        const contentType = (
          response.headers.get('content-type') ?? ''
        ).toLowerCase();
        const isPdfResponse =
          contentType.includes('application/pdf') ||
          ((!contentType || contentType.includes('octet-stream')) &&
            isLikelyPdfUrl(currentUrl));
        const effectiveMaxBytes =
          isPdfResponse && typeof options.pdfMaxBytes === 'number'
            ? options.pdfMaxBytes
            : options.maxBytes;
        const effectiveRejectOnOverflow =
          response.ok &&
          (isPdfResponse
            ? Boolean(options.rejectOnPdfOverflow ?? options.rejectOnOverflow)
            : Boolean(options.rejectOnOverflow));
        const buffer = await readResponseBufferWithLimit(
          response,
          effectiveMaxBytes,
          { rejectOnOverflow: effectiveRejectOnOverflow },
        );

        currentUrl.hash = '';
        return {
          ok: response.ok,
          status: response.status,
          finalUrl: currentUrl.toString(),
          contentType,
          buffer,
        };
      } catch (error) {
        if (isSecurityRejectionError(error)) {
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
