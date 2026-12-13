/**
 * 知识库 v3 确定性目录抽取引擎（纯函数，无 DB/FS 依赖）。
 *
 * 设计真源：`docs/superpowers/specs/2026-12-14-kb-v3-toc-enrichment-design.md`
 *
 * 唯一页码真源为 `kb_page`（`pageNo` + `text`）及 `kb_block`（`kind = 'table'`, `caption`）。
 * 绝不基于 `source-layer/*.json` 推算页码；所有产出均经过去噪黑名单、页码范围校验与硬上限控量。
 */

export interface TocExtractorBlock {
  kind: string;
  caption: string | null;
  text?: string | null;
}

export interface TocExtractorPage {
  pageNo: number;
  text: string;
  blocks?: TocExtractorBlock[];
}

export interface TocExtractorExistingEntry {
  title: string;
  level: number;
  pageFrom: number;
  pageTo: number;
}

export interface TocExtractorInput {
  sourceId: string;
  collection: string;
  title: string;
  pageCount: number;
  pages: TocExtractorPage[];
  existingToc?: TocExtractorExistingEntry[];
}

export interface ExtractedTocEntry {
  id: string;
  sourceId: string;
  title: string;
  level: number;
  pageFrom: number;
  pageTo: number;
  orderIndex: number;
}

interface RawTocItem {
  title: string;
  level: 1 | 2;
  pageFrom: number;
  pageTo?: number;
  kind: 'section' | 'callout';
  priority: number; // 数字越小优先级越高，超上限裁剪时优先保留
  calloutKey?: string;
  sortOrder?: number; // 页内原始行序（如 pageNo * 10000 + lineIdx），防止延迟追加的表排到同页后续章节之后
}

// ---------------------------------------------------------------------------
// 通用规范化与去噪黑名单（设计 §3.1.1）
// ---------------------------------------------------------------------------

const MAX_TITLE_LEN = 120;

const FILE_NAME_RE =
  /\.(pdf|xml|txt|epub|html?|docx?|qxd|indd|fm|pm\d|jpe?g|png|gif|svg|aspx)\s*$/i;
const RAW_PDF_ID_RE = /^d\d{5,}_\d+/i;
const FIGURE_TITLE_RE = /^(?:Figures?|Figs?\.?|图|圖|附图)\s*\d/i;
const URL_QUERY_OR_ASPX_RE = /(?:\.aspx(?:\?|$)|[?&][A-Za-z0-9_]+(?:=|¼))/i;
const LONG_UNDERSCORE_RE = /_{4,}/;
const CALLOUT_BOOKMARK_RE = /^(?:Table|Box|表)\s*[A-Za-z0-9-]+/i;
const REFERENCES_ONLY_RE = /^(?:references|参考文献|參考文獻)$/i;

const RUNNING_HEADER_PATTERNS: RegExp[] = [
  /^Small Animal Clinical Nutrition\b/i,
  /^\d{3,4}\s+[A-Z][a-zA-Z\s,&:'/-]{2,}$/,
  /^Chapter\s+\d+\s*$/i,
  /^FEDIAF\s+Nutritional Guidelines\b/i,
  /^\d+\s+of\s+\d+$/i,
  /^Treatment Recommendation for CKD\b/i,
  /^WSAVA\s*(全球營養準則|犬猫生殖|管理指南|2022年)/i,
  /^管理指南\s*\d+$/,
  /^Page\s*\d*$/i,
  /^E\d{1,3}$/,
  /^wsava\.org$/i,
  /^(https?:\/\/|www\.)/i,
  /^doi\s*:/i,
  /^ISSN\b|^ISBN\b/i,
  /^PMC\d+$/i,
  /^JVIM\d+$/i,
  /^CC\s+BY/i,
  /^John Wiley & Sons\b/i,
];

const BOILERPLATE_HEADING_RE =
  /^(AFFILIATIONS?|CONTRIBUTING REVIEWERS?|CONFLICT OF INTEREST\b.*|OFF-LABEL\b.*|HUMAN ETHICS\b.*|INSTITUTIONAL ANIMAL CARE\b.*|ANIMAL ETHICS\b.*|ACKNOWLEDGMENTS?|ACKNOWLEDGEMENTS?|FUNDING\b.*|DISCLAIMER\b.*|PHOTO CREDIT\b.*|CORRESPONDENCE\b.*|KEYWORDS?\b.*|ABBREVIATIONS?\b.*|ENDNOTES?|BIBLIOGRAPHY|TABLE OF CONTENTS|CONTENTS|TABLE OF FIGURES|LIST OF TABLES|LIST OF FIGURES|TABLES AND FIGURES|INDEX|COVER|FOOTNOTE|NOTE|NOTES|RATIONALE|JUSTIFICATION|RECOMMENDATION|SUPPORTING INFORMATION|SUPPLEMENTARY\b.*|目录|目\s*录|目\s*錄|封面|封底|鸣谢|致谢|免责声明|作者贡献|利益冲突)$/i;

const AUTHOR_AFFILIATION_RE =
  /\b(DVM|VMD|PhD|DACVN|DACVIM|DECVIM|DACVECC|DECVN|BVSc|MRCVS|DABVP|MBA|RVT|VTS|CVT|MS,\s*PhD|University|College of Veterinary|Department of|Veterinary Hospital|Veterinary Services|Veterinary (?:Diagnostic )?Laborator(?:y|ies)|Diagnostic Laborator(?:y|ies)|Gastrointestinal Laboratory|Laboratories|Laboraties|Featured Contributor|School of Veterinary|Medical Center|Pet Nutrition)\b/i;

const CHINESE_AFFILIATION_RE =
  /(邮编|主译|参译|审校|顾问|组译|作者群|作者：|翻译：|扫码了解更多|专业知识与市场活动)/;

const CJK_RE = /[\u4e00-\u9fff]/;

const TITLE_CASE_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'into',
  'nor',
  'of',
  'on',
  'or',
  'per',
  'the',
  'to',
  'vs',
  'vs.',
  'via',
  'with',
  'without',
]);

const SENTENCE_CONTINUATION_TAIL_RE =
  /\b(in|see|listed in|summarized in|shown in|from|of|and|or|by|to|with|for|as|on|at|the|a|an|are|is|were|was|compare|compared|using|into|than|that|which|includes?|including)\s*$/i;

export function cleanTocTitle(raw: string): string {
  let text = (raw || '')
    .replace(/\u00ad/g, '') // soft hyphen
    .replace(/[\u200b-\u200d\ufeff\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[\uf0b7\uf0a7•▪●]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // 去掉目录行末尾点线与页码（如 "1.1. Definitions..... 06"）
  text = text.replace(/[\.…·]{3,}\s*\d{1,4}\s*$/, '').trim();
  text = text.replace(/\s*[*†‡§¶]+$/, '').trim();
  text = text.replace(/[:;,\s]+$/, '').trim();

  // 冒号后缺空格修复（如 "Antioxidants:Vitamins" → "Antioxidants: Vitamins"）
  text = text.replace(/:([A-Z])/g, ': $1');

  // 修复连字符断词残留（如 "non- surgical"）
  text = text.replace(/([A-Za-z])-\s+([a-z])/g, '$1-$2');

  // 去掉末尾因上标/引用断行造成的未闭合括号片段（如 "(U·g" / "(daily food formulation" / "[data from (" / "("）
  text = text
    .replace(/\s*(?:\[[^\[\]]*)?\([^()]*$/, '')
    .replace(/\s*\[[^\[\]]*$/, '')
    .replace(/[:;,\s]+$/, '')
    .trim();

  if (text.length > MAX_TITLE_LEN) {
    const cut = text.slice(0, MAX_TITLE_LEN);
    const lastSpace = cut.lastIndexOf(' ');
    text = (lastSpace > MAX_TITLE_LEN * 0.6 ? cut.slice(0, lastSpace) : cut).trim();
    text = text
      .replace(/\s*(?:\[[^\[\]]*)?\([^()]*$/, '')
      .replace(/\s*\[[^\[\]]*$/, '')
      .replace(/[,;:\s]+$/, '')
      .trim();
  }
  return text;
}

export function cleanFallbackTitle(rawTitle: string, pageCount: number): string {
  let text = cleanTocTitle(rawTitle || '');
  // 去掉文件名后缀（如 GDC-Toothbrushing-Toolkit-1.pdf / Muscle condition score chart-01.jpg）
  if (FILE_NAME_RE.test(text)) {
    text = text
      .replace(FILE_NAME_RE, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  if (!text || FILE_NAME_RE.test(text) || RAW_PDF_ID_RE.test(text) || text.length < 2) {
    return `全文 1..${Math.max(1, pageCount)}`;
  }
  return text.slice(0, MAX_TITLE_LEN);
}

const GENERIC_FALLBACK_TITLE_RE =
  /^(?:网页正文文本版|无标题|untitled|[A-Za-z0-9]+(?:_[A-Za-z0-9]+){3,})$/i;

function resolveFallbackTitle(input: TocExtractorInput, safePageCount: number): string {
  const rawTitle = (input.title || '').trim();
  const isGenericOrCodeTitle =
    !rawTitle ||
    GENERIC_FALLBACK_TITLE_RE.test(rawTitle) ||
    RAW_PDF_ID_RE.test(rawTitle);

  if (isGenericOrCodeTitle && input.pages.length > 0) {
    const firstPageLines = splitCleanLines(input.pages[0].text);
    for (const line of firstPageLines.slice(0, 10)) {
      if (/^©|^\d+$|^(NORTH AMERICA|SOUTH AMERICA|EUROPE|ASIA|CATS|DOGS|PET FOOD)$/i.test(line)) {
        continue;
      }
      if (line.length < 4 || line.length > 110) continue;
      if (/[.;]$/.test(line)) continue;
      const cleaned = cleanTocTitle(line);
      if (cleaned && !isNoiseTitle(cleaned) && !REFERENCES_ONLY_RE.test(cleaned)) {
        return cleaned;
      }
    }
  }

  return cleanFallbackTitle(rawTitle, safePageCount);
}

function hasUnbalancedDelimiters(text: string): boolean {
  const openParens = (text.match(/[(（]/g) || []).length;
  const closeParens = (text.match(/[)）]/g) || []).length;
  if (openParens !== closeParens) return true;

  const openBrackets = (text.match(/\[/g) || []).length;
  const closeBrackets = (text.match(/\]/g) || []).length;
  if (openBrackets !== closeBrackets) return true;

  return false;
}

export function isNoiseTitle(rawTitle: string): boolean {
  const title = cleanTocTitle(rawTitle);
  if (!title) return true;

  const hasCjk = CJK_RE.test(title);
  const minLen = hasCjk ? 2 : 3;
  if (title.length < minLen || title.length > MAX_TITLE_LEN) return true;

  if (FILE_NAME_RE.test(title) || RAW_PDF_ID_RE.test(title)) return true;
  if (FIGURE_TITLE_RE.test(title)) return true;
  if (/^[*†‡§¶#]/.test(title)) return true;
  if (URL_QUERY_OR_ASPX_RE.test(title) || LONG_UNDERSCORE_RE.test(title)) return true;
  if (hasUnbalancedDelimiters(title)) return true;
  if (RUNNING_HEADER_PATTERNS.some((re) => re.test(title))) return true;
  if (BOILERPLATE_HEADING_RE.test(title)) return true;
  if (/@/.test(title)) return true;
  if (AUTHOR_AFFILIATION_RE.test(title) || CHINESE_AFFILIATION_RE.test(title)) {
    return true;
  }

  // 纯数字、纯符号、纯斜杠缩写（如 "PU/PD", "PU/PD/PP"）、表头单位行（如 "DAY (G)"）或过短全大写缩写（如 "V, ESS", "A305"）
  if (/^[\d\s.,;:()/\-+–—%<>]+$/.test(title)) return true;
  if (/^[A-Z0-9]{1,4}(\/[A-Z0-9]{1,4})+$/.test(title)) return true;
  if (/^[A-Z]{2,12}\s*\([A-Za-z/%]{1,6}\)$/.test(title)) return true;
  if (
    /^[A-Z0-9/,.\-\s]{1,6}$/.test(title) &&
    !/^(FAT|IRON|ZINC|DIET|DOGS|CATS|PAIN|AKI|CKD)$/i.test(title)
  ) {
    return true;
  }
  if (
    /^(Weight\s*\(kg\)|Body\s*Weight|Nutrient|UNIT|Item|Parameter|Hormone|Animals|Subjects|Active|Ingredient|Mineral Source|Score|Activity level|Gender - Activity)$/i.test(
      title,
    )
  ) {
    return true;
  }

  // 名言警句：以引号开头且包含破折号/作者归属
  if (
    /^[“"']/.test(title) &&
    (/[—–-]\s*[A-Z]/.test(title) || /[”"']\s*[A-Z]/.test(title))
  ) {
    return true;
  }

  // 明显像参考文献条目（如 "1. Smith J, Doe A. ..." 或 "Smith et al, 2000"）
  if (/\bet al\.?,?\s*\(?\d{4}\)?/i.test(title)) return true;
  if (/^\d+\.\s+[A-Z][a-z]+ [A-Z]{1,3}[,.]/.test(title)) return true;

  // 明显是普通句子片段（以小写字母开头）
  if (/^[a-z]/.test(title)) return true;

  return false;
}

// ---------------------------------------------------------------------------
// 文本辅助工具
// ---------------------------------------------------------------------------

function splitCleanLines(text: string): string[] {
  return (text || '')
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\u00ad/g, '')
        .replace(/[\u200b-\u200d\ufeff\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((line) => line.length > 0);
}

/**
 * 识别跨页高频重复的书眉/页眉（在 >= 3 页出现的同一行短文本）。
 * 排除已知可合法重复的分期子标题（如 IRIS 各分期的 Proteinuria / Anemia）。
 */
function detectRunningHeaders(pages: TocExtractorPage[]): Set<string> {
  const marginCounts = new Map<string, number>();
  const allCounts = new Map<string, number>();
  const afterPageNumCounts = new Map<string, number>();

  for (const page of pages) {
    const lines = splitCleanLines(page.text);
    const marginLines =
      lines.length <= 12 ? lines : [...lines.slice(0, 6), ...lines.slice(-6)];

    for (const line of new Set(marginLines.filter((l) => l.length >= 4 && l.length <= 80))) {
      marginCounts.set(line, (marginCounts.get(line) ?? 0) + 1);
    }
    for (const line of new Set(lines.filter((l) => l.length >= 4 && l.length <= 80))) {
      allCounts.set(line, (allCounts.get(line) ?? 0) + 1);
    }
    const seenAfterNum = new Set<string>();
    for (let i = 1; i < lines.length; i += 1) {
      if (/^\d{3,4}$/.test(lines[i - 1]) && lines[i].length >= 4 && lines[i].length <= 80) {
        seenAfterNum.add(lines[i]);
      }
    }
    for (const line of seenAfterNum) {
      afterPageNumCounts.set(line, (afterPageNumCounts.get(line) ?? 0) + 1);
    }
  }

  const marginThreshold = Math.max(3, Math.ceil(pages.length * 0.25));
  const allThreshold = Math.max(4, Math.ceil(pages.length * 0.35));
  const headers = new Set<string>();
  for (const [line, cnt] of marginCounts.entries()) {
    if (cnt >= marginThreshold) headers.add(line);
  }
  for (const [line, cnt] of allCounts.entries()) {
    if (cnt >= allThreshold) headers.add(line);
  }
  for (const [line, cnt] of afterPageNumCounts.entries()) {
    if (cnt >= 2) headers.add(line);
  }
  return headers;
}

function isProseLine(line: string | undefined): boolean {
  if (!line || line.length < 32) return false;
  if (!/[a-z]/.test(line)) return false;
  if (/^\(?[%mgkcaldLμ]+\)?$/i.test(line)) return false;
  if (/^(Table|TABLE|Figure|FIGURE|Box|BOX)\s+\d/.test(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 5) return false;
  const numericTokens = words.filter((w) => /^[\d.,%<>±–-]+$/.test(w)).length;
  if (numericTokens / words.length > 0.45) return false;
  return true;
}

function isCjkProseLine(line: string | undefined): boolean {
  if (!line || line.length < 18) return false;
  const cjkCount = (line.match(/[\u4e00-\u9fff]/g) || []).length;
  return cjkCount >= 10;
}

function isTitleCaseHeading(line: string): boolean {
  if (line.length < 3 || line.length > 72) return false;
  if (/[.!?,;:]$/.test(line)) return false;
  // 必须包含小写字母，拒绝把 ALL-CAPS（如 GLUTAMINE SYNTHESIS / STUDY 1）误判为 Title Case
  if (!/[a-z]/.test(line)) return false;
  if (/^(Table|TABLE|Figure|FIGURE|Box|BOX|Chapter|See|Note|Source|Adapted|Modified|Key:)\b/.test(line)) {
    return false;
  }
  if (!/^[A-Z]/.test(line)) return false;
  if (/\d{4}/.test(line)) return false;
  if (/\b(kcal|mg\/kg|g\/kg|mmol|mEq|IU\/kg)\b/i.test(line)) return false;

  const words = line.split(/\s+/);
  if (words.length > 10) return false;

  let capitalized = 0;
  let significant = 0;
  for (let i = 0; i < words.length; i += 1) {
    const raw = words[i].replace(/^[("']+|[)"',]+$/g, '');
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (i > 0 && TITLE_CASE_STOPWORDS.has(lower)) continue;
    significant += 1;
    if (/^[A-Z]/.test(raw) || /^(n-\d|pH|\d+|[αβγ]-|omega-\d)/i.test(raw)) {
      capitalized += 1;
    } else {
      return false;
    }
  }
  return significant > 0 && capitalized === significant;
}

function isAllCapsHeading(line: string, minLen = 4, maxLen = 70): boolean {
  if (line.length < minLen || line.length > maxLen) return false;
  if (/[.?!;]$/.test(line)) return false;
  if (FIGURE_TITLE_RE.test(line)) return false;
  if (!/^[A-Z][A-Z0-9 ,&/'’\-:()]+$/.test(line)) return false;
  const letters = (line.match(/[A-Z]/g) || []).length;
  if (letters < 4) return false;
  if (/\b(19|20)\d{2}\b/.test(line)) return false;
  // 过滤化学式（如 C5H4N4O2）与连词/冠词/介词开头的断行残片（如 AND POTENTIAL / FOR MORE INFORMATION）
  if (/[A-Z]\d+[A-Z]/.test(line)) return false;
  if (/^(?:AND|OR|THE|OF|FOR|IN|TO)\b/.test(line)) return false;
  return true;
}

function looksLikeEmbeddedTocPage(lines: string[]): boolean {
  const joined = lines.slice(0, 12).join(' ');
  const hasTocHeader = /(TABLE OF CONTENTS|Table of contents|目\s*录|目\s*錄|^Contents$)/i.test(
    joined,
  );
  const dotLeaderLines = lines.filter((l) => /[\.…·]{5,}/.test(l)).length;
  if (dotLeaderLines >= 4) return true;
  if (hasTocHeader) {
    const standaloneNumbers = lines.filter((l) => /^\d{1,3}$/.test(l)).length;
    if (standaloneNumbers >= 6) return true;
  }
  return false;
}

function joinCaptionLines(lines: string[], startIndex: number): string {
  let caption = lines[startIndex];
  for (let offset = 1; offset <= 2 && startIndex + offset < lines.length; offset += 1) {
    const trimmed = caption.trim();
    const next = lines[startIndex + offset];
    if (!next || next.length > MAX_TITLE_LEN) break;
    const isBareLabel = /^(Table|TABLE|Box|BOX)\s+[A-Za-z0-9-]+\.?$/i.test(trimmed);
    const endsComplete = /[.?!][*†‡]?$/.test(trimmed) && !isBareLabel;
    if (endsComplete) break;
    if (
      /^(Table|TABLE|Figure|FIGURE|Box|BOX|Nutrient|UNIT|Energy density|Parameter|Stage|Grade|AKI Grade|Day\s+\d|Score|Activity level|Vitamin|Gender|Factors$|Recommended levels|\d+\.\d+\.)\b/.test(
        next,
      ) ||
      /^(?:疾病|作者|方法|项目|指标|分类|类别|品种|清洁创|样本数量|母犬|母猫|公犬|公猫||\uf06c)/.test(next)
    ) {
      break;
    }
    if (RUNNING_HEADER_PATTERNS.some((re) => re.test(next))) break;
    if (isAllCapsHeading(next, 6, 60) && !isBareLabel) break;

    if (isBareLabel) {
      caption = `${trimmed} ${next}`;
      continue;
    }
    if (trimmed.endsWith('-')) {
      caption = `${trimmed.slice(0, -1)}${next}`;
    } else {
      caption = `${trimmed} ${next}`;
    }
    if (caption.length >= MAX_TITLE_LEN - 2) break;
  }
  return cleanTocTitle(caption);
}

function findContinuationEndPage(
  pages: TocExtractorPage[],
  startIdx: number,
  kindWord: 'Table' | 'Box',
  idToken: string,
): number {
  const escapedId = idToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const contRe = new RegExp(
    `\\b${kindWord}\\s+${escapedId}\\b[^\\n]{0,40}\\bcont(?:inued|\\.)`,
    'i',
  );
  let endPage = pages[startIdx].pageNo;
  for (let step = 1; step <= 3 && startIdx + step < pages.length; step += 1) {
    const nextPage = pages[startIdx + step];
    if (nextPage.pageNo !== endPage + 1) break;
    if (contRe.test(nextPage.text)) {
      endPage = nextPage.pageNo;
    } else {
      break;
    }
  }
  return endPage;
}

// ---------------------------------------------------------------------------
// 集合专属抽取器（设计 §3.1.2）
// ---------------------------------------------------------------------------

const SACN5_CANONICAL_L1_RE =
  /^(INTRODUCTION|CLINICAL IMPORTANCE|PATIENT ASSESSMENT(?:\/MONITORING)?|FEEDING PLAN|REASSESSMENT|REFERENCES)$/;
const SACN5_FACTORS_L1_RE = /^(Key|Other)\s+Nutritional\s+Factors$/i;
const SACN5_CASE_RE = /^CASE\s+(\d+[a-z]?-\d+)\b/;
const SACN5_CHAPTER_CALLOUT_RE = /^(Table|Box)\s+(\d+[a-z]?-\d+)\.\s*(.*)$/;
const SACN5_CORE_TABLE_RE =
  /(key nutritional factors|recommended levels?|risk factors?|causes?|staging|classification|therapeutic foods?|general therapy|copper|metabolic alterations|clinical signs|diagnostic|reassessment)/i;
const SACN5_REPEATED_SUBSECTION_RE =
  /^(?:REQUIREMENTS|ABSORPTION AND TRANSPORT|METABOLISM|FUNCTIONS|DEFICIENCY|TOXICITY|SOURCES|ASSESSMENT|RECOMMENDED ALLOWANCES)$/;

function extractSacn5Toc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seenCases = new Set<string>();
  const seenCallouts = new Set<string>();
  const seenSectionOnPage = new Set<string>();
  const seenAllCapsTitles = new Set<string>();
  const runningHeaders = detectRunningHeaders(input.pages);

  let currentZone:
    | 'intro'
    | 'assessment'
    | 'knf'
    | 'onf'
    | 'feeding'
    | 'reassessment'
    | 'references'
    | 'cases' = 'intro';
  let hasStructuredClinicalSections = false;
  let lastTopicHeading: string | null = null;

  for (const page of input.pages) {
    if (/\bKey Nutritional Factors\b/.test(page.text) || /\bPATIENT ASSESSMENT\b/.test(page.text)) {
      hasStructuredClinicalSections = true;
      break;
    }
  }

  for (let pIdx = 0; pIdx < input.pages.length; pIdx += 1) {
    const page = input.pages[pIdx];
    const lines = splitCleanLines(page.text);
    const pageHasBox = lines.some((l) => /^Box\s+\d+[a-z]?-\d+\b/.test(l));

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const prev = i > 0 ? lines[i - 1] : '';
      const next = i + 1 < lines.length ? lines[i + 1] : '';

      // 跳过跨页重复的章节书眉（如 Hepatobiliary Disease / Chronic Kidney Disease）
      if (runningHeaders.has(line) && !SACN5_CANONICAL_L1_RE.test(line)) {
        continue;
      }

      // 1) CASE XX-N（出现在 REFERENCES 之后，仍需保留）
      const caseMatch = line.match(SACN5_CASE_RE);
      if (caseMatch) {
        const caseId = `CASE ${caseMatch[1]}`;
        currentZone = 'cases';
        if (!seenCases.has(caseId)) {
          seenCases.add(caseId);
          items.push({
            title: caseId,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 30,
          });
        }
        continue;
      }

      // 2) 标准一级板块
      if (SACN5_CANONICAL_L1_RE.test(line)) {
        const key = `${page.pageNo}:${line}`;
        if (!seenSectionOnPage.has(key)) {
          seenSectionOnPage.add(key);
          items.push({
            title: line,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 10,
          });
        }
        if (line.startsWith('PATIENT ASSESSMENT')) currentZone = 'assessment';
        else if (line === 'FEEDING PLAN') currentZone = 'feeding';
        else if (line === 'REASSESSMENT') currentZone = 'reassessment';
        else if (line === 'REFERENCES') currentZone = 'references';
        continue;
      }

      // 3) Key Nutritional Factors / Other Nutritional Factors（大小写不敏感，覆盖泌尿结石等全大写章节）
      const factorsMatch = line.match(SACN5_FACTORS_L1_RE);
      if (factorsMatch) {
        const canonical =
          factorsMatch[1].toLowerCase() === 'key'
            ? 'Key Nutritional Factors'
            : 'Other Nutritional Factors';
        const key = `${page.pageNo}:${canonical}`;
        if (!seenSectionOnPage.has(key)) {
          seenSectionOnPage.add(key);
          items.push({
            title: line,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 10,
          });
        }
        currentZone = factorsMatch[1].toLowerCase() === 'key' ? 'knf' : 'onf';
        continue;
      }

      // 4) Chapter-numbered Table XX-N / Box XX-N
      if (currentZone !== 'cases') {
        const calloutMatch = line.match(SACN5_CHAPTER_CALLOUT_RE);
        if (calloutMatch) {
          const kindWord = calloutMatch[1] as 'Table' | 'Box';
          const idToken = calloutMatch[2];
          const rest = calloutMatch[3] || '';
          const calloutKey = `${kindWord} ${idToken}`;

          const prevLooksBrokenSentence =
            prev.length > 0 &&
            SENTENCE_CONTINUATION_TAIL_RE.test(prev) &&
            !/[.?!:]$/.test(prev);
          if (prevLooksBrokenSentence) continue;
          if (
            /^(lists?|summarizes?|shows?|presents?|compares?|outlines?|illustrates?|provides?|gives?|describes?|contains?)\b/i.test(
              rest,
            )
          ) {
            continue;
          }

          if (!seenCallouts.has(calloutKey)) {
            seenCallouts.add(calloutKey);
            const fullCaption = joinCaptionLines(lines, i);
            if (!isNoiseTitle(fullCaption)) {
              const endPage = findContinuationEndPage(input.pages, pIdx, kindWord, idToken);
              const isCore = kindWord === 'Table' && SACN5_CORE_TABLE_RE.test(fullCaption);
              items.push({
                title: fullCaption,
                level: 2,
                pageFrom: page.pageNo,
                pageTo: endPage,
                kind: 'callout',
                priority: isCore ? 15 : kindWord === 'Table' ? 24 : 27,
                calloutKey,
              });
            }
          }
          continue;
        }
      }

      if (currentZone === 'references' || currentZone === 'cases') continue;

      const prevIsHeadingBoundary =
        !prev ||
        /[.?!]["'’)]*$/.test(prev) ||
        SACN5_FACTORS_L1_RE.test(prev) ||
        prev === 'FEEDING PLAN' ||
        runningHeaders.has(prev) ||
        RUNNING_HEADER_PATTERNS.some((re) => re.test(prev)) ||
        /^\d{3,4}$/.test(prev) ||
        /^(?:Macrominerals|Microminerals|Fat-Soluble Vitamins|Water-Soluble Vitamins)$/.test(prev);

      // 5) Key / Other Nutritional Factors 下的营养素小节 + FEEDING PLAN 下的标准子节
      if (
        (currentZone === 'knf' || currentZone === 'onf' || currentZone === 'feeding') &&
        isTitleCaseHeading(line) &&
        !isNoiseTitle(line) &&
        isProseLine(next)
      ) {
        if (prevIsHeadingBoundary) {
          const key = `${page.pageNo}:${line}`;
          if (!seenSectionOnPage.has(key)) {
            seenSectionOnPage.add(key);
            items.push({
              title: cleanTocTitle(line),
              level: 2,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: currentZone === 'knf' ? 12 : 18,
            });
          }
        }
        continue;
      }

      // 记录非临床基础营养章的上级营养素小标题（如 SACN5-6 中的 Vitamin A / Vitamin D / Thiamin），
      // 供其下重复出现的全大写子节（如 REQUIREMENTS）拼接上下文，避免出现 10 条完全同名的裸 REQUIREMENTS
      if (
        !hasStructuredClinicalSections &&
        !pageHasBox &&
        currentZone === 'intro' &&
        isTitleCaseHeading(line) &&
        !isNoiseTitle(line) &&
        isProseLine(next) &&
        prevIsHeadingBoundary
      ) {
        lastTopicHeading = cleanTocTitle(line);
        continue;
      }

      // 6) 基础营养/非临床大纲章节（如 SACN5 第 5/6 章等）：抽取正文里的全大写主标题（避开 Box 内小标题）
      if (
        !hasStructuredClinicalSections &&
        !pageHasBox &&
        currentZone !== 'knf' &&
        currentZone !== 'onf' &&
        currentZone !== 'feeding' &&
        isAllCapsHeading(line, 4, 60) &&
        !isNoiseTitle(line) &&
        isProseLine(next)
      ) {
        const cleaned = cleanTocTitle(line);
        const isRepeatedSub =
          SACN5_REPEATED_SUBSECTION_RE.test(cleaned) || seenAllCapsTitles.has(cleaned.toLowerCase());
        let finalTitle = cleaned;
        if (isRepeatedSub) {
          if (lastTopicHeading) {
            finalTitle = cleanTocTitle(`${lastTopicHeading}: ${cleaned}`);
          } else if (seenAllCapsTitles.has(cleaned.toLowerCase())) {
            continue;
          }
        }
        const dedupKey = finalTitle.toLowerCase();
        const pageKey = `${page.pageNo}:${dedupKey}`;
        if (!seenSectionOnPage.has(pageKey) && !seenAllCapsTitles.has(dedupKey)) {
          seenSectionOnPage.add(pageKey);
          seenAllCapsTitles.add(cleaned.toLowerCase());
          seenAllCapsTitles.add(dedupKey);
          items.push({
            title: finalTitle,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 20,
          });
        }
      }
    }
  }

  return items;
}

// ---------------------------------------------------------------------------
// FEDIAF 2025 抽取器（设计 §3.1.2：章节主标题 + 所有核心营养标准表，≤ 60 条）
// ---------------------------------------------------------------------------

function extractFediafToc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seenSections = new Set<string>();
  const seenTables = new Set<string>();

  // 1) 从嵌入式目录页（p3-p4）解析主章节（1..9）与核心二级节（3.x / 6.x / 7.x）
  const tocPageMap: Array<{ title: string; level: 1 | 2; pageFrom: number }> = [];
  for (const page of input.pages.slice(0, 6)) {
    const lines = splitCleanLines(page.text);
    if (!looksLikeEmbeddedTocPage(lines)) continue;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];

      // 匹配单行一级章：如 "5. Analytical Methods ....33" 或 "9. References .... 89"
      const directL1 = line.match(/^([1-9])\.\s+([A-Za-z][^…·]+?)[\.…·]{2,}\s*(\d{1,3})\s*$/);
      if (directL1) {
        const num = directL1[1];
        const title = cleanTocTitle(`${num}. ${directL1[2]}`);
        const pno = parseInt(directL1[3], 10);
        if (pno >= 1 && pno <= input.pageCount && !isNoiseTitle(title)) {
          tocPageMap.push({ title, level: 1, pageFrom: pno });
        }
        continue;
      }

      // 独立编号行 "3." + 下一行 "Complete Pet Food"（或 "5." + "Analytical Methods ...33"）
      const soloL1 = line.match(/^([1-9])\.$/);
      if (soloL1 && i + 1 < lines.length) {
        const num = soloL1[1];
        const titleLine = lines[i + 1];
        if (/^[A-Z]/.test(titleLine) && !/^\d/.test(titleLine)) {
          let foundPage = 0;
          // 先检查 titleLine 自身是否就带点线页码（如 "Analytical Methods ....33"）
          const selfMatch = titleLine.match(/[\.…·]{2,}\s*(\d{1,3})\s*$/);
          if (selfMatch) {
            foundPage = parseInt(selfMatch[1], 10);
          } else {
            for (let k = i + 2; k < Math.min(i + 8, lines.length); k += 1) {
              const pm = lines[k].match(/[\.…·]{2,}\s*(\d{1,3})\s*$/);
              if (pm) {
                foundPage = parseInt(pm[1], 10);
                break;
              }
            }
          }
          const title = cleanTocTitle(`${num}. ${titleLine}`);
          if (foundPage >= 1 && foundPage <= input.pageCount && !isNoiseTitle(title)) {
            tocPageMap.push({ title, level: 1, pageFrom: foundPage });
          }
        }
        continue;
      }

      // 二级核心节（如 "3.2. Tables with nutrient recommendations ... 13", "7.2. Energy ... 48"）
      const l2Start = line.match(/^([1-9]\.[1-9])\.?\s+(.+)$/);
      if (l2Start) {
        const secNum = l2Start[1];
        let combined = l2Start[2];
        let pno = 0;
        const tailMatch = combined.match(/[\.…·]{2,}\s*(\d{1,3})\s*$/);
        if (tailMatch) {
          pno = parseInt(tailMatch[1], 10);
          combined = combined.replace(/[\.…·]{2,}\s*\d{1,3}\s*$/, '').trim();
        } else if (i + 1 < lines.length) {
          for (let k = i + 1; k <= Math.min(i + 3, lines.length - 1); k += 1) {
            const nxt = lines[k];
            if (/^\d+\./.test(nxt)) break;
            const m = nxt.match(/^(.*?)[\.…·]{2,}\s*(\d{1,3})\s*$/);
            if (m) {
              combined = `${combined} ${m[1]}`.trim();
              pno = parseInt(m[2], 10);
              break;
            }
            combined = `${combined} ${nxt}`.trim();
          }
        }
        if (pno >= 1 && pno <= input.pageCount) {
          const title = cleanTocTitle(`${secNum} ${combined}`);
          if (!isNoiseTitle(title)) {
            tocPageMap.push({ title, level: 2, pageFrom: pno });
          }
        }
      }
    }
  }

  for (const entry of tocPageMap) {
    const key = `${entry.level}:${entry.title.toLowerCase()}`;
    if (!seenSections.has(key)) {
      seenSections.add(key);
      items.push({
        title: entry.title,
        level: entry.level,
        pageFrom: entry.pageFrom,
        kind: 'section',
        priority: entry.level === 1 ? 8 : 16,
      });
    }
  }

  // 2) 扫描正文页提取全部核心 Table（Table III-1 .. Table VII-18c 等），精准拼接表题不吞正文
  for (let pIdx = 0; pIdx < input.pages.length; pIdx += 1) {
    const page = input.pages[pIdx];
    const lines = splitCleanLines(page.text);
    if (looksLikeEmbeddedTocPage(lines)) continue;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const m = line.match(/^(TABLE|Table)\s+([IVX]+-\d+[a-z]?)(?:\.|\b)\s*(.*)$/);
      if (!m) continue;
      const tableId = m[2];
      const rest = (m[3] || '').trim();
      if (/^(provides?|lists?|shows?|summarizes?|compares?|gives?|contains?|Footnote|and\b|,)/i.test(rest)) {
        continue;
      }
      if (/^[a-z]/.test(rest) && !/^(per|unit|based)/i.test(rest)) continue;

      const normKey = `Table ${tableId.toUpperCase()}`;
      if (seenTables.has(normKey)) continue;
      seenTables.add(normKey);

      // FEDIAF 表题精准拼接：
      // - 若当前行已有简洁标题（如 "Table III-1. Nutrients" / "Table III-2. Conversion factors"），不吞后续正文段落
      // - 若当前行是裸表号（"TABLE III-3b." / "Table VII-17a"）或仅含单位（"Unit per 100 g dry matter (DM)"），拼接副标题
      let caption = line;
      const isBare = /^(TABLE|Table)\s+[IVX]+-\d+[a-z]?\.?$/.test(line);
      const isUnitOnly = /^TABLE\s+III-[34]a\./i.test(line);

      if (isUnitOnly) {
        const speciesLabel = /III-3/i.test(tableId) ? 'Complete dog food' : 'Complete cat food';
        caption = `TABLE ${tableId}. Recommended nutrient levels for ${speciesLabel} — ${rest || (lines[i + 1] ?? '')}`;
      } else if (isBare) {
        const subParts: string[] = [];
        for (let k = i + 1; k <= Math.min(i + 2, lines.length - 1); k += 1) {
          const nxt = lines[k];
          if (!nxt || nxt.length > 90) break;
          if (/^(Nutrient|UNIT$|Score$|Activity level|Gender|Vitamin$|Table\b|TABLE\b|\d+\.\d+)/.test(nxt)) break;
          if (subParts.length === 1 && !/^(Unit per|based on|[-–—]|for |in )/i.test(nxt)) break;
          subParts.push(nxt);
        }
        caption = `${line} ${subParts.join(' ')}`.trim();
      } else {
        // 已有部分表题，仅在明显是续行副标题（"Unit per ...", "- ...", "based on ..." 或未完结句）时拼接下一行
        const nxt = lines[i + 1];
        if (
          nxt &&
          nxt.length <= 85 &&
          (/^(Unit per|based on|[-–—]\s)/i.test(nxt) ||
            (rest.length < 70 &&
              /\b(of|for|in|and|to|with|on|at|the|by)\s*$/i.test(rest) &&
              !/^(Nutrient|UNIT|Score|Activity|Vitamin|Gender|\d+\.\d+)/i.test(nxt)))
        ) {
          caption = `${line} ${nxt}`;
        }
      }

      caption = cleanTocTitle(caption);
      if (!isNoiseTitle(caption)) {
        const isNutrientStd = /^(III-[34]|VII-1[78])/i.test(tableId);
        items.push({
          title: caption,
          level: 2,
          pageFrom: page.pageNo,
          pageTo: page.pageNo,
          kind: 'callout',
          priority: isNutrientStd ? 10 : 22,
          calloutKey: normKey,
        });
      }
    }
  }

  return items;
}

// ---------------------------------------------------------------------------
// NRC 2006 抽取器（设计 §3.1.2：各章标题 + 核心总结节/汇总表，≤ 80 条）
// ---------------------------------------------------------------------------

const NRC_KEEP_SUBHEADING_RE =
  /^(ENERGY EVALUATION|ENERGY REQUIREMENTS OF DOGS|ENERGY REQUIREMENTS OF CATS|ENERGY DEFICIENCY AND EXCESS IN DOGS AND CATS|CARBOHYDRATES IN DOG AND CAT DIET FORMULATIONS|IMPORTANCE OF DIETARY FATS AND FATTY ACIDS|REQUIREMENTS, RECOMMENDATIONS, AND ALLOWANCES|BASIC CONCEPTS|AMINO ACID IMBALANCES AND ANTAGONISMS|MACROMINERALS|TRACE MINERALS|OTHER MINERALS|VITAMIN [ADEKB]|VITAMIN-LIKE SUBSTANCES|REQUIREMENTS OF DOGS|REQUIREMENTS OF CATS|RECOMMENDED ALLOWANCES)$/;

function findNrcWideTableEndPage(
  pages: TocExtractorPage[],
  startPageIdx: number,
  startLineIdx: number,
): number {
  const startPage = pages[startPageIdx];
  const startLines = splitCleanLines(startPage.text);
  // 若同页后续还有另一张 TABLE X-Y，说明本表在当页已结束，不再跨页延伸
  for (let k = startLineIdx + 1; k < startLines.length; k += 1) {
    if (/^TABLE\s+\d+-\d+[A-Z]?\b/.test(startLines[k])) {
      return startPage.pageNo;
    }
  }

  let endPage = startPage.pageNo;
  for (let step = 1; step <= 3 && startPageIdx + step < pages.length; step += 1) {
    const nextPage = pages[startPageIdx + step];
    if (nextPage.pageNo !== endPage + 1) break;
    const nextLines = splitCleanLines(nextPage.text);
    if (nextLines.length === 0) break;

    if (nextLines.some((l) => /^TABLE\s+\d+-\d+[A-Z]?\b/.test(l))) break;
    const hasNewChapter = nextLines.some(
      (l, idx) =>
        l === 'Nutrient Requirements of Dogs and Cats' &&
        idx + 1 < nextLines.length &&
        /^([1-9]|1[0-5]|Appendix\b)/.test(nextLines[idx + 1]),
    );
    if (hasNewChapter) break;

    const backMatterIdx = nextLines.findIndex(
      (l, idx) =>
        l === 'Nutrient Requirements of Dogs and Cats' &&
        idx + 1 < nextLines.length &&
        (nextLines[idx + 1] === 'Contents' || nextLines[idx + 1] === 'Index'),
    );
    if (backMatterIdx === 0) break;

    const inspectLines = backMatterIdx > 0 ? nextLines.slice(0, backMatterIdx) : nextLines;
    const numericLines = inspectLines.filter((l) => /^[\d,.\-—–]+$/.test(l)).length;
    const footnoteMarkers = inspectLines.filter((l) => /^[a-z]$/.test(l)).length;
    const joined = inspectLines.join(' ');
    const looksLikeTableContinuation =
      numericLines >= 3 ||
      footnoteMarkers >= 1 ||
      /\b(Amt\/kg DM|kcal ME|Minimal Requirement|Recommended Allowance|Insoluble|For each ingredient|vitamin K|biotin|cholecalciferol)\b/i.test(
        joined,
      );

    if (!looksLikeTableContinuation) break;
    endPage = nextPage.pageNo;
    if (backMatterIdx > 0) break;
  }

  return endPage;
}

function extractNrcToc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seenChapters = new Set<string>();
  let backMatterPage = input.pageCount + 1;

  for (const page of input.pages) {
    if (page.pageNo < 650) continue;
    const lines = splitCleanLines(page.text);
    for (let i = 0; i < lines.length - 1; i += 1) {
      if (
        lines[i] === 'Nutrient Requirements of Dogs and Cats' &&
        (lines[i + 1] === 'Contents' || lines[i + 1] === 'Index')
      ) {
        backMatterPage = Math.min(backMatterPage, page.pageNo);
        break;
      }
    }
  }

  const tableOccurrences = new Map<
    string,
    Array<{
      pageNo: number;
      pageIdx: number;
      lineIdx: number;
      title: string;
      isCh15: boolean;
      isCh13: boolean;
      hasStrictTableHeader: boolean;
    }>
  >();

  for (let pIdx = 0; pIdx < input.pages.length; pIdx += 1) {
    const page = input.pages[pIdx];
    if (page.pageNo >= backMatterPage) break;
    const lines = splitCleanLines(page.text);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const sortOrder = page.pageNo * 10000 + i;

      if (line === 'Nutrient Requirements of Dogs and Cats' && i + 1 < lines.length) {
        const next1 = lines[i + 1];
        const next2 = i + 2 < lines.length ? lines[i + 2] : '';

        if (next1 === 'Overview' && !seenChapters.has('Overview')) {
          seenChapters.add('Overview');
          items.push({
            title: 'Overview',
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 10,
            sortOrder,
          });
          continue;
        }
        if (next1 === 'Appendix B' && next2 && !seenChapters.has('Appendix B')) {
          seenChapters.add('Appendix B');
          items.push({
            title: cleanTocTitle(`Appendix B: ${next2}`),
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 25,
            sortOrder,
          });
          continue;
        }
        if (/^([1-9]|1[0-5])$/.test(next1) && next2 && /^[A-Z]/.test(next2)) {
          const chKey = `Chapter ${next1}`;
          if (!seenChapters.has(chKey)) {
            seenChapters.add(chKey);
            items.push({
              title: cleanTocTitle(`Chapter ${next1}: ${next2}`),
              level: 1,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: 5,
              sortOrder,
            });
          }
          continue;
        }
      }

      if (page.pageNo >= 50 && NRC_KEEP_SUBHEADING_RE.test(line)) {
        const title = cleanTocTitle(line);
        items.push({
          title,
          level: 2,
          pageFrom: page.pageNo,
          kind: 'section',
          priority: 18,
          sortOrder,
        });
        continue;
      }

      const tm = line.match(/^TABLE\s+((?:3|4|5|6|7|8|13|15)-\d+[A-Z]?)\s+(.+)$/);
      if (tm) {
        const tableId = tm[1];
        const title = cleanTocTitle(line);
        if (!isNoiseTitle(title)) {
          // 在 NRC EPUB 里，紧随表题之后的 1-3 行若为短表头词（如 "Nutrient", "Minimal Requirement", "Ingredient", "a", "Mineral Source"），
          // 且前一行通常是书名标记 "Nutrient Requirements of Dogs and Cats"，即为真正的数值数据表页而非章首脚注页
          const prevLine = i > 0 ? lines[i - 1] : '';
          const next1 = i + 1 < lines.length ? lines[i + 1] : '';
          const next2 = i + 2 < lines.length ? lines[i + 2] : '';
          const hasStrictTableHeader =
            prevLine === 'Nutrient Requirements of Dogs and Cats' ||
            /^(Nutrient|Minimal Requirement|Ingredient|Mineral Source|Fatty Acid|Animals|Animal Type|Hormone|Item|Active|Age)$/i.test(
              next1,
            ) ||
            /^(Minimal Requirement|Recommended Allowance)$/i.test(next2);

          const list = tableOccurrences.get(tableId) ?? [];
          list.push({
            pageNo: page.pageNo,
            pageIdx: pIdx,
            lineIdx: i,
            title,
            isCh15: tableId.startsWith('15-'),
            isCh13: tableId.startsWith('13-'),
            hasStrictTableHeader,
          });
          tableOccurrences.set(tableId, list);
        }
      }
    }
  }

  for (const [tableId, occs] of tableOccurrences.entries()) {
    // NRC EPUB 宽表独立排在各章末尾，优先取带严格表头或最末出现页（即真实数值页）
    const strict = occs.filter((o) => o.hasStrictTableHeader);
    const chosen = strict.length > 0 ? strict[strict.length - 1] : occs[occs.length - 1];
    const priority = chosen.isCh15 ? 8 : chosen.isCh13 ? 16 : 26;
    const endPage =
      (chosen.isCh15 || chosen.isCh13) && chosen.hasStrictTableHeader
        ? findNrcWideTableEndPage(input.pages, chosen.pageIdx, chosen.lineIdx)
        : chosen.pageNo;
    items.push({
      title: chosen.title,
      level: 2,
      pageFrom: chosen.pageNo,
      pageTo: endPage,
      kind: 'callout',
      priority,
      calloutKey: `TABLE ${tableId}`,
      sortOrder: chosen.pageNo * 10000 + chosen.lineIdx,
    });
  }

  return items;
}

// ---------------------------------------------------------------------------
// ACVIM 共识抽取器（25 份 XML 伪页）
// ---------------------------------------------------------------------------

function extractAcvimToc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seenSections = new Set<string>();
  const seenTables = new Set<string>();
  let inReferences = false;

  for (let pIdx = 0; pIdx < input.pages.length; pIdx += 1) {
    const page = input.pages[pIdx];
    const lines = splitCleanLines(page.text);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const prev = i > 0 ? lines[i - 1] : '';
      if (inReferences) break;
      if (FIGURE_TITLE_RE.test(line)) continue;

      // 仅把全大写 "REFERENCES"（或位于文档后半段的 "References"）视为文末参考文献起止，
      // 避免 Table 2 内部表头 "References" 提前截断全文！
      const isEndRefs =
        line === 'REFERENCES' ||
        (line === 'References' && page.pageNo >= Math.ceil(input.pageCount * 0.45));
      if (isEndRefs) {
        if (!seenSections.has('references')) {
          seenSections.add('references');
          items.push({
            title: 'REFERENCES',
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 15,
          });
        }
        inReferences = true;
        break;
      }

      // Table N 单独一行 + 下一行表题（PMC XML 常见格式）
      // 拒绝正文内括弧引用拆行（如 prev 以 "(" 结尾，或下一行以 ")." / ")" / "," / "]" / ";" 开头）
      const soloTable = line.match(/^(Table|TABLE)\s+(\d+[A-Za-z]?)$/);
      if (soloTable && i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        const looksLikeInlineRef =
          /[(\[]\s*$/.test(prev) || /^[)\],;.]/.test(nextLine);
        if (!looksLikeInlineRef && nextLine.length >= 6) {
          const tId = soloTable[2];
          const key = `Table ${tId}`;
          if (!seenTables.has(key)) {
            const caption = cleanTocTitle(`${key}. ${nextLine}`);
            if (!isNoiseTitle(caption)) {
              seenTables.add(key);
              items.push({
                title: caption,
                level: 2,
                pageFrom: page.pageNo,
                pageTo: page.pageNo,
                kind: 'callout',
                priority: 20,
                calloutKey: key,
              });
            }
          }
        }
        continue;
      }

      // Table N. Caption 同行格式
      const inlineTable = line.match(/^(Table|TABLE)\s+(\d+[A-Za-z]?)[.:]\s+(.{6,})$/);
      if (inlineTable) {
        const tId = inlineTable[2];
        const key = `Table ${tId}`;
        if (!seenTables.has(key)) {
          const caption = joinCaptionLines(lines, i);
          if (!isNoiseTitle(caption)) {
            seenTables.add(key);
            items.push({
              title: caption,
              level: 2,
              pageFrom: page.pageNo,
              pageTo: page.pageNo,
              kind: 'callout',
              priority: 20,
              calloutKey: key,
            });
          }
        }
        continue;
      }

      // 编号主标题（如 "1 | INTRODUCTION" / "1. INTRODUCTION" / "Part 1" / "Recommendation 1.1: ..."）
      const partMatch = line.match(/^Part\s+(\d+)$/i);
      if (partMatch && i + 1 < lines.length && lines[i + 1].length >= 6 && lines[i + 1].length <= 95) {
        const title = cleanTocTitle(`Part ${partMatch[1]}: ${lines[i + 1]}`);
        if (!isNoiseTitle(title) && !seenSections.has(title.toLowerCase())) {
          seenSections.add(title.toLowerCase());
          items.push({
            title,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 10,
          });
        }
        continue;
      }

      const recMatch = line.match(/^Recommendation\s+(\d+(?:\.\d+)?)\s*:\s*(.{6,100})$/i);
      if (recMatch) {
        const title = cleanTocTitle(line);
        const key = `rec-${recMatch[1]}`;
        if (!isNoiseTitle(title) && !seenSections.has(key)) {
          seenSections.add(key);
          items.push({
            title,
            level: 2,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 18,
          });
        }
        continue;
      }

      const numHeading = line.match(
        /^(\d+(?:\.\d+)?)\s*(?:\|\s*|\.\s+|\s+)([A-Z][A-Za-z0-9 ,&/'’\-:()]{3,80})$/,
      );
      if (numHeading) {
        const num = numHeading[1];
        const rest = numHeading[2];
        if (
          !/^(mg|g|kg|ml|mL|IU|kcal|mmol|mEq|dogs?|cats?|patients?|cases?|weeks?|days?|months?|years?)\b/i.test(
            rest,
          ) &&
          !/[.;]$/.test(rest)
        ) {
          const title = cleanTocTitle(`${num} ${rest}`);
          const lvl: 1 | 2 = num.includes('.') ? 2 : 1;
          const normKey = title.toLowerCase();
          if (!isNoiseTitle(title) && !seenSections.has(normKey)) {
            seenSections.add(normKey);
            items.push({
              title,
              level: lvl,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: lvl === 1 ? 10 : 18,
            });
            continue;
          }
        }
      }

      // 全大写主章节（如 DEFINITION OF CHRONIC HEPATITIS / ETIOLOGY / TREATMENT / PROGNOSIS）
      if (isAllCapsHeading(line, 5, 75) && !isNoiseTitle(line)) {
        const title = cleanTocTitle(line);
        const normKey = title.toLowerCase();
        if (!seenSections.has(normKey)) {
          seenSections.add(normKey);
          items.push({
            title,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 10,
          });
        }
      }
    }
  }

  // 若该份 ACVIM 共识不用全大写标题（如 2015 抗菌药 / 2026 慢性肠病用 Title Case 节标题），补充抽取 Title Case 主节
  const sectionCount = items.filter((it) => it.kind === 'section').length;
  if (sectionCount < 4) {
    let pastRefs = false;
    for (const page of input.pages) {
      if (page.pageNo <= 2 || pastRefs) continue;
      const lines = splitCleanLines(page.text);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const next = i + 1 < lines.length ? lines[i + 1] : '';
        if (FIGURE_TITLE_RE.test(line)) continue;
        if (line === 'REFERENCES' || (line === 'References' && page.pageNo >= Math.ceil(input.pageCount * 0.45))) {
          pastRefs = true;
          break;
        }
        if (
          (isTitleCaseHeading(line) || /^[A-Z][a-z]+(?: [a-zA-Z0-9-]+){1,7}$/.test(line)) &&
          line.length >= 8 &&
          line.length <= 72 &&
          !/[.?!,;]$/.test(line) &&
          isProseLine(next) &&
          !isNoiseTitle(line)
        ) {
          const title = cleanTocTitle(line);
          const normKey = title.toLowerCase();
          if (!seenSections.has(normKey)) {
            seenSections.add(normKey);
            items.push({
              title,
              level: 1,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: 14,
            });
          }
        }
      }
    }
  }

  return items;
}

// ---------------------------------------------------------------------------
// IRIS 指南抽取器（5 份 PDF）
// ---------------------------------------------------------------------------

const IRIS_STAGE_L1_RE =
  /^(?:Stage\s+[1-4]\s+(?:canine|feline|CKD|dogs?|cats?)\b[^.]{0,35}:?|IRIS\s+CKD\s+Stage\s+[1-4]\b[^.]{0,45}|Grade\s+(?:I{1,3}|IV|V|[1-5])(?:\s+(?:AKI|acute kidney injury))?\s*:?|Step\s+\d+:\s*[A-Z][^.]{3,55}|Appendix\s+\d+\b.*|Substaging\b[^.]{0,45}|Staging\s+CKD\b[^.]{0,45}|IRIS\s+Staging\b[^.]{0,45}|IRIS\s+Grading\b[^.]{0,45}|Introduction|Overview|Summary)$/i;

const IRIS_SUBTOPIC_L2_RE =
  /^(?:(?:\d+\.|[a-z]\))\s*)?(Hypertension|Systemic hypertension|Proteinuria|Reduction of phosphate intake|Gastrointestinal signs|Management of dehydration|Metabolic acidosis|Anemia|Anaemia|Hypokalemia|Hypokalaemia|Hyperphosphatemia|Dietary\s+[a-zA-Z ]{3,40}|Fluid therapy|Blood pressure|Monitoring|Sub-?staging by [a-zA-Z ]{3,40}|Treatment recommendations?)\s*:?$/i;

function extractIrisToc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seenPerStage = new Set<string>();
  let currentStage = 'Overview';

  for (let pIdx = 0; pIdx < input.pages.length; pIdx += 1) {
    const page = input.pages[pIdx];
    const lines = splitCleanLines(page.text);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const prev = i > 0 ? lines[i - 1] : '';
      const next = i + 1 < lines.length ? lines[i + 1] : '';

      if (/^Appendix\s+\d+$/i.test(line) && next && next.length <= 75 && /^[A-Z]/.test(next)) {
        const title = cleanTocTitle(`${line}: ${next}`);
        currentStage = title;
        if (!seenPerStage.has(title.toLowerCase()) && !isNoiseTitle(title)) {
          seenPerStage.add(title.toLowerCase());
          items.push({
            title,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 10,
          });
        }
        continue;
      }

      if (IRIS_STAGE_L1_RE.test(line) && !isNoiseTitle(line)) {
        // 排除正文中折行出来的句子片段（如 "...in\nStage 2 patients aimed at improving"）
        const prevBroken =
          prev.length > 0 &&
          SENTENCE_CONTINUATION_TAIL_RE.test(prev) &&
          !/[.?!:]$/.test(prev);
        if (!prevBroken) {
          const title = cleanTocTitle(line);
          const key = title.toLowerCase();
          if (!seenPerStage.has(key)) {
            seenPerStage.add(key);
            currentStage = title;
            items.push({
              title,
              level: 1,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: 10,
            });
          }
        }
        continue;
      }

      const tm = line.match(/^(Table|TABLE)\s+(\d+[A-Za-z]?)\b[.:]?\s*(.*)$/);
      if (tm && !/^(shows?|lists?|provides?|summarizes?)\b/i.test(tm[3] || '')) {
        const key = `Table ${tm[2]}`;
        if (!seenPerStage.has(key)) {
          const caption = joinCaptionLines(lines, i);
          if (!isNoiseTitle(caption)) {
            seenPerStage.add(key);
            items.push({
              title: caption,
              level: 2,
              pageFrom: page.pageNo,
              pageTo: page.pageNo,
              kind: 'callout',
              priority: 15,
              calloutKey: key,
            });
          }
        }
        continue;
      }

      if (IRIS_SUBTOPIC_L2_RE.test(line)) {
        const cleaned = cleanTocTitle(line.replace(/^\d+\.\s*/, ''));
        const dedupKey = `${currentStage.toLowerCase()}::${cleaned.toLowerCase()}`;
        if (!seenPerStage.has(dedupKey) && !isNoiseTitle(cleaned)) {
          seenPerStage.add(dedupKey);
          items.push({
            title: cleaned,
            level: 2,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 18,
          });
        }
        continue;
      }

      if (
        /^[A-Z][A-Za-z0-9 ,/\-()]{6,55}:$/.test(line) &&
        !/^Stage\s+[1-4]\b/i.test(line) &&
        !/^(?:Each|This|These|The following|When|If|Note)\b/i.test(line) &&
        !/\b(?:as|by|to|for|of|in|with|from|that):$/i.test(line) &&
        (isProseLine(next) || /^[1I]\.\s/.test(next)) &&
        !isNoiseTitle(line)
      ) {
        const cleaned = cleanTocTitle(line);
        const dedupKey = `${currentStage.toLowerCase()}::${cleaned.toLowerCase()}`;
        if (!seenPerStage.has(dedupKey)) {
          seenPerStage.add(dedupKey);
          items.push({
            title: cleaned,
            level: 2,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 22,
          });
        }
      }
    }
  }

  return items;
}

// ---------------------------------------------------------------------------
// AAHA / MERCK / 通用英文与中文指南抽取器
// ---------------------------------------------------------------------------

function extractAahaToc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seenSections = new Set<string>();
  const seenCallouts = new Set<string>();
  const runningHeaders = detectRunningHeaders(input.pages);
  let inReferences = false;

  for (let pIdx = 0; pIdx < input.pages.length; pIdx += 1) {
    const page = input.pages[pIdx];
    const lines = splitCleanLines(page.text);
    if (looksLikeEmbeddedTocPage(lines)) continue;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const prev = i > 0 ? lines[i - 1] : '';
      const next = i + 1 < lines.length ? lines[i + 1] : '';

      if (inReferences) break;
      if (runningHeaders.has(line)) continue;
      if (FIGURE_TITLE_RE.test(line)) continue;

      if (/^REFERENCES$/i.test(line) && page.pageNo >= Math.ceil(input.pageCount * 0.5)) {
        items.push({
          title: 'References',
          level: 1,
          pageFrom: page.pageNo,
          kind: 'section',
          priority: 20,
        });
        inReferences = true;
        break;
      }

      if (page.pageNo === 1 && line === 'ABSTRACT') {
        if (!seenSections.has('abstract')) {
          seenSections.add('abstract');
          items.push({
            title: 'Abstract',
            level: 1,
            pageFrom: 1,
            kind: 'section',
            priority: 18,
          });
        }
        continue;
      }

      const callout = line.match(/^(TABLE|Table|BOX|Box)\s+(\d+[A-Za-z]?)\b[.:]?\s*(.*)$/);
      if (callout) {
        const kindWord = callout[1].toLowerCase() === 'box' ? 'Box' : 'Table';
        const idToken = callout[2];
        const rest = callout[3] || '';
        const prevBroken =
          prev.length > 0 && SENTENCE_CONTINUATION_TAIL_RE.test(prev) && !/[.?!:]$/.test(prev);
        if (!prevBroken && !/^(lists?|shows?|provides?|summarizes?|compares?|gives?)\b/i.test(rest)) {
          const key = `${kindWord} ${idToken}`;
          if (!seenCallouts.has(key)) {
            const caption = joinCaptionLines(lines, i);
            if (!isNoiseTitle(caption)) {
              seenCallouts.add(key);
              const endPage = findContinuationEndPage(input.pages, pIdx, kindWord, idToken);
              // 核心 TABLE/BOX 优先于普通 Title Case 小标题保留（防止触达上限时把关键表格裁掉）
              items.push({
                title: caption,
                level: 2,
                pageFrom: page.pageNo,
                pageTo: endPage,
                kind: 'callout',
                priority: 10,
                calloutKey: key,
              });
            }
          }
        }
        continue;
      }

      if (page.pageNo >= 2 && isProseLine(next) && !isNoiseTitle(line)) {
        const isAllCaps = isAllCapsHeading(line, 5, 65);
        const isTitleCase = isTitleCaseHeading(line) && line.length >= 6;
        if (isAllCaps || isTitleCase) {
          const title = cleanTocTitle(line);
          const normKey = title.toLowerCase();
          if (!seenSections.has(normKey)) {
            seenSections.add(normKey);
            items.push({
              title,
              level: 1,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: isAllCaps ? 12 : 16,
            });
          }
        }
      }
    }
  }

  return items;
}

function extractMerckToc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seen = new Set<string>();

  for (const page of input.pages) {
    const lines = splitCleanLines(page.text);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const next = i + 1 < lines.length ? lines[i + 1] : '';
      if (page.pageNo === 1 && i === 0 && line.includes(' - ')) continue;

      if (isTitleCaseHeading(line) && line.length >= 6 && !isNoiseTitle(line)) {
        if (
          isProseLine(next) ||
          (i + 2 < lines.length && isTitleCaseHeading(next) && isProseLine(lines[i + 2]))
        ) {
          const title = cleanTocTitle(line);
          const key = title.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            items.push({
              title,
              level: 1,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: 12,
            });
          }
        }
      }
    }
  }

  return items;
}

// ---------------------------------------------------------------------------
// 已有书签清洗 + 中英文通用抽取（WSAVA / CN-REGULATION / ASPCA 等）
// ---------------------------------------------------------------------------

const WSAVA_BOILERPLATE_L2_RE =
  /^(References|Checklist|Background|Conclusion|Conclusions|Acknowledgments?|Acknowledgements?|Preamble|Glossary)$/i;

function cleanExistingBookmarks(
  existingToc: TocExtractorExistingEntry[],
  pageCount: number,
  maxEntries: number,
): RawTocItem[] {
  const cleaned = existingToc
    .map((entry) => ({
      title: cleanTocTitle(entry.title),
      level: Math.max(1, Math.floor(entry.level || 1)),
      pageFrom: Math.max(1, Math.min(pageCount, Math.floor(entry.pageFrom || 1))),
    }))
    .filter((entry) => !isNoiseTitle(entry.title));

  const nonFallback = cleaned.filter((e) => !/^全文\s*1\.\.\d+$/.test(e.title));
  if (nonFallback.length < 2) return [];

  const l1Count = nonFallback.filter((e) => e.level === 1).length;
  const hasL2 = nonFallback.some((e) => e.level === 2);
  let normalized: Array<{ title: string; level: number; pageFrom: number }>;
  if (l1Count === 1 && hasL2 && nonFallback.length >= 4) {
    normalized = nonFallback
      .filter((e) => e.level >= 2 && e.level <= 3)
      .map((e) => ({
        title: e.title.replace(/^(\d+(?:\.\d+)?)\s*\|\s*/, '$1 '),
        level: e.level - 1,
        pageFrom: e.pageFrom,
      }));
  } else {
    normalized = nonFallback
      .filter((e) => e.level <= 2)
      .map((e) => ({
        title: e.title.replace(/^(\d+(?:\.\d+)?)\s*\|\s*/, '$1 '),
        level: e.level,
        pageFrom: e.pageFrom,
      }));
  }

  if (normalized.length > maxEntries) {
    const withoutBoilerplate = normalized.filter(
      (e) => !(e.level === 2 && WSAVA_BOILERPLATE_L2_RE.test(e.title)),
    );
    if (withoutBoilerplate.length >= Math.min(6, normalized.length)) {
      normalized = withoutBoilerplate;
    }
  }

  const dedup = new Set<string>();
  const items: RawTocItem[] = [];
  for (const entry of normalized) {
    const key = `${entry.pageFrom}:${entry.title.toLowerCase()}`;
    if (dedup.has(key)) continue;
    dedup.add(key);
    const isCallout = CALLOUT_BOOKMARK_RE.test(entry.title);
    items.push({
      title: entry.title,
      level: entry.level <= 1 ? 1 : 2,
      pageFrom: entry.pageFrom,
      pageTo: isCallout ? entry.pageFrom : undefined,
      kind: isCallout ? 'callout' : 'section',
      priority: entry.level <= 1 ? 10 : 20,
    });
  }
  return items;
}

const GENERIC_ASCII_UNIT_RE =
  /^(?:mg|g|kg|ml|mL|IU|kcal|mmol|dogs?|cats?|patients?|years?|months?|weeks?|days?)\b/i;
const GENERIC_CJK_UNIT_RE =
  /^(?:%|岁|月|天|次|周|年|日|小时|分钟|克|千克|毫克|毫升|个|只|条|例|对|倍|头|批|名|项|种|份|组|列出了|显示|表明)/;

function extractGenericBilingualToc(input: TocExtractorInput): RawTocItem[] {
  const items: RawTocItem[] = [];
  const seen = new Set<string>();
  const seenCallouts = new Set<string>();
  const runningHeaders = detectRunningHeaders(input.pages);
  let inReferences = false;

  for (let pIdx = 0; pIdx < input.pages.length; pIdx += 1) {
    const page = input.pages[pIdx];
    const lines = splitCleanLines(page.text);
    if (looksLikeEmbeddedTocPage(lines)) continue;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const next = i + 1 < lines.length ? lines[i + 1] : '';
      if (inReferences) break;
      if (runningHeaders.has(line)) continue;
      if (FIGURE_TITLE_RE.test(line)) continue;

      if (
        /^(REFERENCES|References|参考文献|參考文獻)$/.test(line) &&
        page.pageNo >= Math.ceil(input.pageCount * 0.45)
      ) {
        if (!seen.has('references')) {
          seen.add('references');
          items.push({
            title: line,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 20,
          });
        }
        inReferences = true;
        break;
      }

      const cnChapter = line.match(
        /^(第[一二三四五六七八九十百\d]+\s*[章节節部篇][：:\s]?.*|[一二三四五六七八九十]+[、.]\s*[\u4e00-\u9fff].*)$/,
      );
      if (cnChapter && line.length <= 50 && !/[。；！？，、]$/.test(line) && !isNoiseTitle(line)) {
        const title = cleanTocTitle(line);
        if (!seen.has(title)) {
          seen.add(title);
          items.push({
            title,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 10,
          });
        }
        continue;
      }

      const numSec = line.match(/^(\d{1,2}(?:\.\d{1,2})?)\s+([^\d\s].{1,65})$/);
      if (numSec && !/[。；，、.!?,]$/.test(line)) {
        const num = numSec[1];
        const rest = numSec[2];
        const numVal = parseInt(num.split('.')[0], 10);
        const isCjkRest = CJK_RE.test(rest);
        const cjkClauseRejected =
          isCjkRest &&
          (rest.length > 24 || /[，。；！？]/.test(rest) || /\s+[\u4e00-\u9fff]{6,}/.test(rest));
        if (
          numVal >= 1 &&
          numVal <= 30 &&
          !GENERIC_ASCII_UNIT_RE.test(rest) &&
          !GENERIC_CJK_UNIT_RE.test(rest) &&
          !cjkClauseRejected &&
          (isCjkProseLine(next) || isProseLine(next) || /^\d+\.\d+/.test(next)) &&
          !isNoiseTitle(line)
        ) {
          const title = cleanTocTitle(`${num} ${rest}`);
          const lvl: 1 | 2 = num.includes('.') ? 2 : 1;
          if (!seen.has(title.toLowerCase())) {
            seen.add(title.toLowerCase());
            items.push({
              title,
              level: lvl,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: lvl === 1 ? 10 : 18,
            });
          }
          continue;
        }
      }

      const tm = line.match(/^(Table|TABLE|表)\s*([A-Za-z0-9-]+)\b[.:：]?\s*(.*)$/);
      if (
        tm &&
        !/^(?:lists?|shows?|provides?|summarizes?)\b/i.test(tm[3] || '') &&
        !/^(?:列出|显示|总结|比较|给出|说明|概述|展示|汇总)/.test(tm[3] || '')
      ) {
        const key = `${tm[1].toLowerCase() === '表' ? '表' : 'Table'} ${tm[2]}`;
        if (!seenCallouts.has(key)) {
          const caption = joinCaptionLines(lines, i);
          if (!isNoiseTitle(caption) && caption.length >= 6) {
            seenCallouts.add(key);
            items.push({
              title: caption,
              level: 2,
              pageFrom: page.pageNo,
              pageTo: page.pageNo,
              kind: 'callout',
              priority: 22,
              calloutKey: key,
            });
          }
        }
        continue;
      }

      if (isProseLine(next) && !isNoiseTitle(line)) {
        if (isAllCapsHeading(line, 5, 65)) {
          const title = cleanTocTitle(line);
          if (!seen.has(title.toLowerCase())) {
            seen.add(title.toLowerCase());
            items.push({
              title,
              level: 1,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: 12,
            });
          }
          continue;
        }
        if (isTitleCaseHeading(line) && line.length >= 6) {
          const title = cleanTocTitle(line);
          if (!seen.has(title.toLowerCase())) {
            seen.add(title.toLowerCase());
            items.push({
              title,
              level: 2,
              pageFrom: page.pageNo,
              kind: 'section',
              priority: 20,
            });
          }
          continue;
        }
      }

      const prevLine = i > 0 ? lines[i - 1] : '';
      const hasStructuredNumbered = items.some(
        (it) => it.kind === 'section' && /^(?:\d|第[一二三四五六七八九十\d])/.test(it.title),
      );
      if (
        !hasStructuredNumbered &&
        CJK_RE.test(line) &&
        line.length >= 2 &&
        line.length <= 24 &&
        !/[。，、；：！？（）().,;:!?]/.test(line) &&
        (!prevLine || /[。！？：]$/.test(prevLine)) &&
        isCjkProseLine(next) &&
        !isNoiseTitle(line)
      ) {
        const title = cleanTocTitle(line);
        if (!seen.has(title)) {
          seen.add(title);
          items.push({
            title,
            level: 1,
            pageFrom: page.pageNo,
            kind: 'section',
            priority: 24,
          });
        }
      }
    }
  }

  return items;
}

// ---------------------------------------------------------------------------
// 条数上限控量 + 精确页码范围计算 + 强校验
// ---------------------------------------------------------------------------

export function maxEntriesForDocument(collection: string, pageCount: number): number {
  const col = (collection || '').toUpperCase();
  if (col === 'SACN5') return 40;
  if (col === 'FEDIAF') return 60;
  if (col === 'NRC') return 80;
  return pageCount > 30 ? 60 : 30;
}

function pruneToCap(items: RawTocItem[], cap: number): RawTocItem[] {
  if (items.length <= cap) return items;

  const indexed = items.map((item, idx) => ({ item, idx }));
  const byPriority = [...indexed].sort(
    (a, b) => a.item.priority - b.item.priority || a.idx - b.idx,
  );
  const keptIndices = new Set(byPriority.slice(0, cap).map((entry) => entry.idx));
  return indexed.filter((entry) => keptIndices.has(entry.idx)).map((entry) => entry.item);
}

function finalizePageRanges(
  items: RawTocItem[],
  sourceId: string,
  pageCount: number,
  fallbackTitle: string,
): ExtractedTocEntry[] {
  const safePageCount = Math.max(1, pageCount);

  const ordered = items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => !isNoiseTitle(item.title))
    .sort((a, b) => {
      if (a.item.pageFrom !== b.item.pageFrom) {
        return a.item.pageFrom - b.item.pageFrom;
      }
      if (
        a.item.sortOrder !== undefined &&
        b.item.sortOrder !== undefined &&
        a.item.sortOrder !== b.item.sortOrder
      ) {
        return a.item.sortOrder - b.item.sortOrder;
      }
      return a.idx - b.idx;
    })
    .map(({ item }) => item);

  // 禁止全书仅剩一条 References 作为唯一目录（回退为完整文档标题/首页主标题）
  const onlyReferences =
    ordered.length === 1 && REFERENCES_ONLY_RE.test(cleanTocTitle(ordered[0].title));

  if (ordered.length === 0 || onlyReferences) {
    return [
      {
        id: `${sourceId}-toc-1`,
        sourceId,
        title: cleanFallbackTitle(fallbackTitle, safePageCount),
        level: 1,
        pageFrom: 1,
        pageTo: safePageCount,
        orderIndex: 1,
      },
    ];
  }

  const sectionIndices: number[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    if (ordered[i].kind === 'section') {
      sectionIndices.push(i);
    }
  }

  const results: ExtractedTocEntry[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i];
    const pageFrom = Math.max(1, Math.min(safePageCount, item.pageFrom));
    let pageTo: number;

    if (item.kind === 'callout') {
      const explicitTo = item.pageTo ?? pageFrom;
      pageTo = Math.max(pageFrom, Math.min(safePageCount, explicitTo));
    } else {
      let nextBoundaryPage: number | null = null;
      for (const secIdx of sectionIndices) {
        if (secIdx <= i) continue;
        if (ordered[secIdx].level <= item.level) {
          nextBoundaryPage = ordered[secIdx].pageFrom;
          break;
        }
      }
      if (nextBoundaryPage === null) {
        pageTo = safePageCount;
      } else if (nextBoundaryPage <= pageFrom) {
        pageTo = pageFrom;
      } else {
        pageTo = Math.max(pageFrom, Math.min(safePageCount, nextBoundaryPage - 1));
      }
    }

    const orderIndex = results.length + 1;
    results.push({
      id: `${sourceId}-toc-${orderIndex}`,
      sourceId,
      title: cleanTocTitle(item.title),
      level: item.level,
      pageFrom,
      pageTo,
      orderIndex,
    });
  }

  // 父子页码闭合：确保每个 L1 的 pageTo 覆盖其下全部 L2（section 与 callout），彻底消除父子页码倒挂
  for (let i = 0; i < results.length; i += 1) {
    if (results[i].level !== 1) continue;
    let maxChildPageTo = results[i].pageTo;
    for (let j = i + 1; j < results.length && results[j].level > 1; j += 1) {
      if (results[j].pageTo > maxChildPageTo) {
        maxChildPageTo = results[j].pageTo;
      }
    }
    results[i].pageTo = Math.min(safePageCount, Math.max(results[i].pageTo, maxChildPageTo));
  }

  return results;
}

export function validateExtractedToc(
  entries: ExtractedTocEntry[],
  pageCount: number,
  maxCap: number,
): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    errors.push(`文档页数非法: pageCount=${pageCount}`);
  }
  if (entries.length === 0) {
    errors.push('目录不能为空');
    return errors;
  }
  if (entries.length > maxCap) {
    errors.push(`目录条数 ${entries.length} 超出上限 ${maxCap}`);
  }
  if (entries.length > 80) {
    errors.push(`目录条数 ${entries.length} 超出全局硬上限 80`);
  }
  for (const entry of entries) {
    if (
      !Number.isInteger(entry.pageFrom) ||
      !Number.isInteger(entry.pageTo) ||
      !Number.isInteger(entry.level) ||
      !Number.isInteger(entry.orderIndex)
    ) {
      errors.push(
        `页码或层级必须为整数: [${entry.orderIndex}] ${entry.title} (level=${entry.level}, ${entry.pageFrom}..${entry.pageTo})`,
      );
      continue;
    }
    if (entry.level < 1 || entry.orderIndex < 1) {
      errors.push(
        `层级或序号非法: [${entry.orderIndex}] ${entry.title} (level=${entry.level})`,
      );
    }
    if (entry.pageFrom < 1 || entry.pageFrom > entry.pageTo || entry.pageTo > pageCount) {
      errors.push(
        `页码越界: [${entry.orderIndex}] ${entry.title} (${entry.pageFrom}..${entry.pageTo}, pageCount=${pageCount})`,
      );
    }
    if (entry.title.length < 2 || entry.title.length > MAX_TITLE_LEN) {
      errors.push(`标题长度非法 (${entry.title.length}): ${entry.title}`);
    }
    if (FILE_NAME_RE.test(entry.title)) {
      errors.push(`残留文件名伪目录: ${entry.title}`);
    }
    if (/^Small Animal Clinical Nutrition\b/i.test(entry.title)) {
      errors.push(`残留书眉噪声: ${entry.title}`);
    }
  }
  return errors;
}

/**
 * 唯一入口：根据集合与真实 `kb_page` 文本抽取清洗后的目录。
 */
export function extractDocumentToc(input: TocExtractorInput): ExtractedTocEntry[] {
  const collection = (input.collection || '').toUpperCase();
  const safePageCount = Math.max(1, input.pageCount);
  const cap = maxEntriesForDocument(collection, safePageCount);
  const sortedPages = [...input.pages].sort((a, b) => a.pageNo - b.pageNo);
  const normalizedInput: TocExtractorInput = { ...input, collection, pages: sortedPages };
  const fallbackTitle = resolveFallbackTitle(normalizedInput, safePageCount);

  let rawItems: RawTocItem[] = [];

  switch (collection) {
    case 'SACN5':
      rawItems = extractSacn5Toc(normalizedInput);
      break;
    case 'FEDIAF':
      rawItems = extractFediafToc(normalizedInput);
      break;
    case 'NRC':
      rawItems = extractNrcToc(normalizedInput);
      break;
    case 'ACVIM':
      rawItems = extractAcvimToc(normalizedInput);
      break;
    case 'IRIS':
      rawItems = extractIrisToc(normalizedInput);
      break;
    case 'AAHA':
      rawItems = extractAahaToc(normalizedInput);
      break;
    case 'MERCK':
      rawItems = extractMerckToc(normalizedInput);
      break;
    case 'WSAVA':
    case 'CN-REGULATION': {
      const fromBookmarks = cleanExistingBookmarks(
        input.existingToc ?? [],
        safePageCount,
        cap,
      );
      rawItems =
        fromBookmarks.length >= 2
          ? fromBookmarks
          : extractGenericBilingualToc(normalizedInput);
      break;
    }
    default: {
      const fromBookmarks = cleanExistingBookmarks(
        input.existingToc ?? [],
        safePageCount,
        cap,
      );
      rawItems =
        fromBookmarks.length >= 2
          ? fromBookmarks
          : extractGenericBilingualToc(normalizedInput);
      break;
    }
  }

  if (rawItems.length === 0 && safePageCount <= 3) {
    return finalizePageRanges([], input.sourceId, safePageCount, fallbackTitle);
  }

  const pruned = pruneToCap(rawItems, cap);
  return finalizePageRanges(pruned, input.sourceId, safePageCount, fallbackTitle);
}
