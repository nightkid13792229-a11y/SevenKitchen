import { existsSync, readFileSync } from 'fs';
import * as path from 'path';

export interface KnowledgeTopicMapRow {
  tag: string;
  sourceId: string;
  relativePath: string;
  location: string;
  pageCount: number | null;
  purpose: string;
  priority: string;
}

export interface KnowledgeTopicRoute {
  tag: string;
  sourceId: string;
  documentId: string | null;
  location: string;
  purpose: string;
  priority: string;
}

const BILINGUAL_TOPIC_EXPANSIONS: Array<[RegExp, string[]]> = [
  [/皮肤|被毛|美毛|毛发|泪痕|红胡子|瘙痒|皮炎|脱毛/, ['skin', 'coat', 'food-allergy', '皮肤', '被毛', '毛发']],
  [/肾|氮质|肌酐|尿毒/, ['ckd', 'renal', 'proteinuria', 'critical', '肾']],
  [/肝|胆|铜蓄积|黄疸/, ['hepatic', 'liver', 'copper-toxicosis', '肝']],
  [/胰|高脂|低脂|甘油三酯/, ['pancreatitis', 'low-fat', 'hyperlipidemia', '胰', '脂']],
  [/肠|胃|腹泻|软便|呕吐|便血|便秘/, ['gi', 'ibd', 'cie', 'acute-gastroenteritis', 'vomiting', 'diarrhea', 'constipation', 'large-bowel', 'lymphangiectasia', '肠', '胃']],
  [/尿石|泌尿|尿失禁|结石|膀胱|草酸|鸟粪|尿酸|胱氨酸/, ['urolith', 'urate', 'oxalate', 'struvite', 'cystine', 'urinary', '尿石', '尿失禁', '尿酸', '结石']],
  [/牙|口腔|口臭|牙结石/, ['dental', 'oral', 'periodontal', '牙', '口腔']],
  [/心|瓣膜|二尖瓣|mmvd|肺动脉|血压/i, ['cardio', 'mmvd', 'chf', 'cardiac', 'cardiorenal', 'hypertension', '心脏', '心血管', '心肌', '心衰', '瓣膜', '二尖瓣']],
  [/骨|关节|跛|痛/, ['ortho', 'arthritis', 'pain', '关节']],
  [/糖尿|内分泌|甲状/, ['diabetes', 'thyroid', '糖尿病', '内分泌']],
  [/肥|胖|减重|体重|体况/, ['obese', 'overweight', 'weight-loss', '肥胖', '减重', '体重']],
  [/老|认知|老年/, ['senior', 'geriatric', 'cds', '老年']],
  [/幼|生长|奶|繁|孕|哺乳/, ['puppy', 'growth', 'pregnant', 'lactating', '幼犬', '繁殖']],
  [/肿瘤|癌|贫血/, ['onco', 'tumor', 'anemia', '癌', '肿瘤']],
  [/过敏|食物不良/, ['food-allergy', 'cie', '食物不良', '排除性饮食']],
  [/中毒|禁忌|食品安全|生食/, ['food-safety', 'safe', '禁忌', '食品安全']],
  [/日常|维持|自制|常规|成年/, ['maintenance', 'homemade', 'general', 'adult', '成年', '自制']],
];

let cachedRows: KnowledgeTopicMapRow[] | null = null;

function resolveTopicMapCsvPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'docs/knowledge-base/tag-chapter-map.csv'),
    path.resolve(process.cwd(), '../docs/knowledge-base/tag-chapter-map.csv'),
    path.resolve(__dirname, '../../../..', 'docs/knowledge-base/tag-chapter-map.csv'),
    path.resolve(__dirname, '../../../../..', 'docs/knowledge-base/tag-chapter-map.csv'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function loadKnowledgeTopicMap(): KnowledgeTopicMapRow[] {
  if (cachedRows !== null) {
    return cachedRows;
  }
  const csvPath = resolveTopicMapCsvPath();
  if (!csvPath) {
    cachedRows = [];
    return cachedRows;
  }
  try {
    const content = readFileSync(csvPath, 'utf8');
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const rows: KnowledgeTopicMapRow[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cols = parseCsvLine(lines[i]);
      if (cols.length < 7) continue;
      const [tag, sourceId, relativePath, location, rawPages, purpose, priority] = cols;
      if (!tag && !location) continue;
      const pageNum = Number(rawPages);
      rows.push({
        tag,
        sourceId,
        relativePath,
        location,
        pageCount: Number.isFinite(pageNum) && pageNum > 0 ? pageNum : null,
        purpose,
        priority: priority || '中',
      });
    }
    cachedRows = rows;
  } catch {
    cachedRows = [];
  }
  return cachedRows;
}

export function resetKnowledgeTopicMapCacheForTests(): void {
  cachedRows = null;
}

function priorityScore(priority: string): number {
  if (priority === '高') return 3;
  if (priority === '中') return 2;
  return 1;
}

export function matchKnowledgeTopicRows(
  rows: readonly KnowledgeTopicMapRow[],
  topic?: string,
  limit = 40,
): KnowledgeTopicMapRow[] {
  const query = String(topic ?? '').trim();
  if (!query) {
    return [...rows]
      .sort((a, b) => priorityScore(b.priority) - priorityScore(a.priority))
      .slice(0, limit);
  }

  const rawTokens = query
    .toLowerCase()
    .split(/[\s,，、/;；]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const tokens = new Set<string>(rawTokens);
  for (const [pattern, expansions] of BILINGUAL_TOPIC_EXPANSIONS) {
    if (pattern.test(query)) {
      for (const exp of expansions) tokens.add(exp.toLowerCase());
    }
  }

  const scored: Array<{ row: KnowledgeTopicMapRow; score: number }> = [];
  for (const row of rows) {
    const haystack = [
      row.tag,
      row.sourceId,
      row.relativePath,
      row.location,
      row.purpose,
    ]
      .join(' ')
      .toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += row.tag.toLowerCase() === token ? 4 : 2;
      }
    }
    if (score > 0) {
      scored.push({
        row,
        score: score * 10 + priorityScore(row.priority),
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.row);
}

export function resolveTopicDocumentId(
  row: KnowledgeTopicMapRow,
  sources: ReadonlyArray<{
    id: string;
    collection?: string;
    title?: string;
    archivePath?: string | null;
  }>,
): string | null {
  const rel = row.relativePath.replace(/\\/g, '/').toLowerCase();
  const baseName = path.posix.basename(rel);

  for (const src of sources) {
    const arch = String(src.archivePath ?? '')
      .replace(/\\/g, '/')
      .toLowerCase();
    if (!arch) continue;
    if (arch === rel || arch.endsWith(`/${rel}`) || arch.endsWith(rel)) {
      return src.id;
    }
  }
  for (const src of sources) {
    const arch = String(src.archivePath ?? '')
      .replace(/\\/g, '/')
      .toLowerCase();
    if (arch && path.posix.basename(arch) === baseName) {
      return src.id;
    }
  }
  // Fallback: match by id or title containing chapter/file stem
  const stem = baseName.replace(/\.[^.]+$/, '');
  for (const src of sources) {
    if (
      src.id.toLowerCase() === stem ||
      String(src.title ?? '').toLowerCase().includes(row.location.toLowerCase())
    ) {
      return src.id;
    }
  }
  return null;
}
