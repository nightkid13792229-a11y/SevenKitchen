/**
 * 知识库 v3 目录（`kb_toc`）原地刷新脚本（幂等、支持 `--dry-run`）。
 *
 * 设计真源：`docs/superpowers/specs/2026-12-14-kb-v3-toc-enrichment-design.md`
 *
 * 用法：
 *   # 1. 生产/本地数据库只读预演（不写库）
 *   npx ts-node --transpile-only -r tsconfig-paths/register \
 *     scripts/knowledge-v3/rebuild-kb-toc.ts --dry-run [--collection SACN5] [--only sacn5-chapters-SACN5-68] [--report <md路径>]
 *
 *   # 2. 离线 page-layer 目录预演（强制只读，不连数据库）
 *   npx ts-node --transpile-only -r tsconfig-paths/register \
 *     scripts/knowledge-v3/rebuild-kb-toc.ts --dry-run --from-dir <page-layer目录> [--report <md路径>]
 *
 *   # 3. 正式刷库（仅单文档事务替换 `kb_toc`，绝不触碰 `kb_source` / `kb_page` / `kb_block`）
 *   npx ts-node --transpile-only -r tsconfig-paths/register \
 *     scripts/knowledge-v3/rebuild-kb-toc.ts [--collection SACN5] [--only <docId>]
 */
import { PrismaClient } from '@prisma/client';
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'fs';
import * as path from 'path';
import {
  extractDocumentToc,
  maxEntriesForDocument,
  validateExtractedToc,
  type ExtractedTocEntry,
  type TocExtractorInput,
} from './toc-extractor';

const TRANSACTION_TIMEOUT_MS = 30_000;

export const DEFAULT_KEY_SAMPLE_IDS = [
  'sacn5-chapters-SACN5-68',
  'sacn5-chapters-SACN5-28',
  'sacn5-chapters-SACN5-37',
  'sacn5-chapters-SACN5-67',
  'fediaf-FEDIAF-Nutritional-Guidelines-2025-ONLINE',
  'acvim-ACVIM-2019-犬慢性肝炎诊断与治疗',
  'iris-IRIS-DOG-Treatment-Recommendations-may-2026',
  'nrc-NRC-2006-Nutrient-Requirements-Dogs-Cats',
];

interface CliOptions {
  dryRun: boolean;
  collection: string | null;
  only: string | null;
  fromDir: string | null;
  reportPath: string | null;
  sampleIds: string[];
}

interface DocumentEvalRecord {
  sourceId: string;
  collection: string;
  title: string;
  pageCount: number;
  oldToc: Array<{ title: string; level: number; pageFrom: number; pageTo: number }>;
  newToc: ExtractedTocEntry[];
  warnings: string[];
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    dryRun: false,
    collection: null,
    only: null,
    fromDir: null,
    reportPath: null,
    sampleIds: DEFAULT_KEY_SAMPLE_IDS,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--collection') {
      options.collection = requireValue(argv, i, '--collection').toUpperCase();
      i += 1;
    } else if (arg === '--only') {
      options.only = requireValue(argv, i, '--only');
      i += 1;
    } else if (arg === '--from-dir') {
      options.fromDir = path.resolve(requireValue(argv, i, '--from-dir'));
      options.dryRun = true; // 离线文件模式强制只读
      i += 1;
    } else if (arg === '--report') {
      options.reportPath = path.resolve(requireValue(argv, i, '--report'));
      i += 1;
    } else if (arg === '--sample-ids') {
      options.sampleIds = requireValue(argv, i, '--sample-ids')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      printUsage();
      process.exit(0);
    } else {
      printUsage();
      throw new Error(`未知参数：${arg}`);
    }
  }

  return options;
}

function requireValue(argv: string[], index: number, flag: string): string {
  const val = argv[index + 1];
  if (!val) throw new Error(`${flag} 缺少参数值`);
  return val;
}

function printUsage(): void {
  console.log(
    [
      '用法：rebuild-kb-toc.ts [--dry-run] [--collection <COL>] [--only <docId>] [--from-dir <dir>] [--report <path>]',
      '  --dry-run      只抽取、校验与打印对照，不写数据库',
      '  --collection   仅处理指定集合（如 SACN5 / FEDIAF / ACVIM / IRIS / NRC / WSAVA）',
      '  --only         仅处理单个文档 ID（如 sacn5-chapters-SACN5-68）',
      '  --from-dir     离线读取 page-layer JSON 目录进行预演（强制 --dry-run，不连库）',
      '  --report       输出 Markdown 预演与对照样本报告到指定路径',
      '  --sample-ids   逗号分隔的重点对照文档 ID（默认包含 8 份验收重点文档）',
    ].join('\n'),
  );
}

function loadInputsFromDir(
  dir: string,
  collectionFilter: string | null,
  onlyFilter: string | null,
): TocExtractorInput[] {
  if (!statSync(dir).isDirectory()) {
    throw new Error(`--from-dir 不是目录：${dir}`);
  }
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .sort();

  const inputs: TocExtractorInput[] = [];
  for (const name of files) {
    const raw = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
    const source = raw.source;
    if (!source?.id) continue;
    const col = String(source.collection || '').toUpperCase();
    if (collectionFilter && col !== collectionFilter) continue;
    if (onlyFilter && source.id !== onlyFilter) continue;

    inputs.push({
      sourceId: source.id,
      collection: col,
      title: String(source.title || source.id),
      pageCount: Number(source.pageCount || raw.pages?.length || 1),
      pages: (raw.pages || []).map((p: any) => ({
        pageNo: Number(p.pageNo),
        text: String(p.text || ''),
      })),
      existingToc: Array.isArray(raw.toc)
        ? raw.toc.map((t: any) => ({
            title: String(t.title || ''),
            level: Number(t.level || 1),
            pageFrom: Number(t.pageFrom || 1),
            pageTo: Number(t.pageTo || 1),
          }))
        : [],
    });
  }
  return inputs;
}

async function loadInputsFromDb(
  prisma: PrismaClient,
  collectionFilter: string | null,
  onlyFilter: string | null,
): Promise<TocExtractorInput[]> {
  const where: Record<string, unknown> = {};
  if (collectionFilter) where.collection = collectionFilter;
  if (onlyFilter) where.id = onlyFilter;

  const sources = await prisma.kbSource.findMany({
    where,
    orderBy: [{ collection: 'asc' }, { id: 'asc' }],
    include: {
      toc: { orderBy: { orderIndex: 'asc' } },
    },
  });

  const inputs: TocExtractorInput[] = [];
  for (const source of sources) {
    const pages = await prisma.kbPage.findMany({
      where: { sourceId: source.id },
      orderBy: { pageNo: 'asc' },
      select: {
        pageNo: true,
        text: true,
      },
    });

    inputs.push({
      sourceId: source.id,
      collection: source.collection.toUpperCase(),
      title: source.title,
      pageCount: source.pageCount,
      pages: pages.map((p) => ({
        pageNo: p.pageNo,
        text: p.text,
      })),
      existingToc: source.toc.map((t) => ({
        title: t.title,
        level: t.level,
        pageFrom: t.pageFrom,
        pageTo: t.pageTo,
      })),
    });
  }
  return inputs;
}

function formatTocLines(
  entries: Array<{ title: string; level: number; pageFrom: number; pageTo: number }>,
): string[] {
  return entries.map((e, idx) => {
    const indent = e.level >= 2 ? '  ' : '';
    const range = e.pageFrom === e.pageTo ? `p${e.pageFrom}` : `p${e.pageFrom}–${e.pageTo}`;
    return `${String(idx + 1).padStart(2, ' ')}. ${indent}[L${e.level}] ${e.title} (${range})`;
  });
}

function buildMarkdownReport(
  records: DocumentEvalRecord[],
  sampleIds: string[],
  modeLabel: string,
): string {
  const lines: string[] = [];
  lines.push(`# 知识库 v3 目录补齐预演对照报告`);
  lines.push('');
  lines.push(`- **模式**：${modeLabel}`);
  lines.push(`- **覆盖文档数**：${records.length}`);

  const totalOld = records.reduce((s, r) => s + r.oldToc.length, 0);
  const totalNew = records.reduce((s, r) => s + r.newToc.length, 0);
  const oldPdfCount = records.reduce(
    (s, r) => s + r.oldToc.filter((t) => /\.pdf$/i.test(t.title)).length,
    0,
  );
  const newPdfCount = records.reduce(
    (s, r) => s + r.newToc.filter((t) => /\.pdf$/i.test(t.title)).length,
    0,
  );
  const maxNewCount = Math.max(0, ...records.map((r) => r.newToc.length));
  const warningDocs = records.filter((r) => r.warnings.length > 0);

  lines.push(`- **目录总条数变化**：${totalOld} → ${totalNew}`);
  lines.push(`- **\`.pdf\` 文件名式伪目录**：${oldPdfCount} → **${newPdfCount}**`);
  lines.push(`- **单文档最大目录条数**：${maxNewCount}（全局硬上限 80）`);
  lines.push(`- **校验异常文档数**：${warningDocs.length}`);
  lines.push('');

  // 分集合汇总表
  lines.push('## 1. 分集合汇总');
  lines.push('');
  lines.push('| 集合 | 文档数 | 旧目录总条数 | 新目录总条数 | 旧伪目录(`.pdf`) | 新伪目录(`.pdf`) | 新单文档最大条数 | 新单文档中位数 |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');

  const byCol = new Map<string, DocumentEvalRecord[]>();
  for (const r of records) {
    const arr = byCol.get(r.collection) ?? [];
    arr.push(r);
    byCol.set(r.collection, arr);
  }
  for (const [col, list] of [...byCol.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const oldSum = list.reduce((s, r) => s + r.oldToc.length, 0);
    const newSum = list.reduce((s, r) => s + r.newToc.length, 0);
    const oldPdf = list.reduce(
      (s, r) => s + r.oldToc.filter((t) => /\.pdf$/i.test(t.title)).length,
      0,
    );
    const newPdf = list.reduce(
      (s, r) => s + r.newToc.filter((t) => /\.pdf$/i.test(t.title)).length,
      0,
    );
    const counts = list.map((r) => r.newToc.length).sort((a, b) => a - b);
    const maxCnt = counts[counts.length - 1] ?? 0;
    const medianCnt = counts[Math.floor(counts.length / 2)] ?? 0;
    lines.push(
      `| \`${col}\` | ${list.length} | ${oldSum} | ${newSum} | ${oldPdf} | ${newPdf} | ${maxCnt} | ${medianCnt} |`,
    );
  }
  lines.push('');

  if (warningDocs.length > 0) {
    lines.push('## 2. 校验告警明细');
    lines.push('');
    for (const r of warningDocs) {
      lines.push(`- \`${r.sourceId}\`: ${r.warnings.join('; ')}`);
    }
    lines.push('');
  }

  // 重点章节目录对照样本
  lines.push('## 重点章节与指南目录对照样本');
  lines.push('');
  const recordById = new Map(records.map((r) => [r.sourceId, r]));
  for (const id of sampleIds) {
    const rec = recordById.get(id);
    if (!rec) {
      lines.push(`### \`${id}\`（本次运行未匹配到此文档）`);
      lines.push('');
      continue;
    }
    lines.push(
      `### \`${rec.sourceId}\`（${rec.collection}，共 ${rec.pageCount} 页：旧 ${rec.oldToc.length} 条 → 新 ${rec.newToc.length} 条）`,
    );
    lines.push('');
    lines.push(`- **书名**：${rec.title}`);
    lines.push('');
    lines.push('**旧目录（前 8 条预览）**：');
    lines.push('```text');
    const oldPreview = formatTocLines(rec.oldToc.slice(0, 8));
    if (rec.oldToc.length > 8) {
      oldPreview.push(`... (共 ${rec.oldToc.length} 条)`);
    }
    lines.push(...oldPreview);
    lines.push('```');
    lines.push('');
    lines.push(`**新目录（全部 ${rec.newToc.length} 条）**：`);
    lines.push('```text');
    lines.push(...formatTocLines(rec.newToc));
    lines.push('```');
    lines.push('');
  }

  return lines.join('\n');
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const prisma = options.fromDir ? null : new PrismaClient();

  try {
    const inputs = options.fromDir
      ? loadInputsFromDir(options.fromDir, options.collection, options.only)
      : await loadInputsFromDb(prisma!, options.collection, options.only);

    const modeLabel = options.fromDir
      ? `离线预演 (--from-dir ${options.fromDir})`
      : options.dryRun
        ? '数据库只读预演 (--dry-run)'
        : '数据库正式刷库';

    console.log(`[rebuild-kb-toc] ${modeLabel}，待处理文档 ${inputs.length} 份`);

    if (inputs.length === 0) {
      const filters = [
        options.collection ? `--collection ${options.collection}` : null,
        options.only ? `--only ${options.only}` : null,
      ]
        .filter(Boolean)
        .join(' ');
      console.error(
        `[error] 未命中任何文档${filters ? `（筛选条件：${filters}）` : ''}，请核对文档 ID 或集合名称。`,
      );
      process.exitCode = 1;
      return;
    }

    const records: DocumentEvalRecord[] = [];
    let updated = 0;
    let failed = 0;

    for (const input of inputs) {
      const cap = maxEntriesForDocument(input.collection, input.pageCount);
      const newToc = extractDocumentToc(input);
      const warnings = validateExtractedToc(newToc, input.pageCount, cap);

      records.push({
        sourceId: input.sourceId,
        collection: input.collection,
        title: input.title,
        pageCount: input.pageCount,
        oldToc: input.existingToc ?? [],
        newToc,
        warnings,
      });

      const oldCount = input.existingToc?.length ?? 0;

      if (warnings.length > 0) {
        failed += 1;
        console.error(
          `[fail] [${input.collection}] ${input.sourceId} (${input.pageCount}p): ${oldCount} → ${newToc.length} 条 ⚠ ${warnings.join(' | ')}`,
        );
        continue;
      }

      if (!options.dryRun && prisma) {
        await prisma.$transaction(
          async (tx) => {
            await tx.kbToc.deleteMany({ where: { sourceId: input.sourceId } });
            await tx.kbToc.createMany({
              data: newToc.map((entry) => ({
                id: entry.id,
                sourceId: entry.sourceId,
                title: entry.title,
                level: entry.level,
                pageFrom: entry.pageFrom,
                pageTo: entry.pageTo,
                orderIndex: entry.orderIndex,
              })),
            });
          },
          { timeout: TRANSACTION_TIMEOUT_MS },
        );
        updated += 1;
        console.log(
          `[ok] [${input.collection}] ${input.sourceId} (${input.pageCount}p): ${oldCount} → ${newToc.length} 条`,
        );
      } else {
        console.log(
          `[dry-run] [${input.collection}] ${input.sourceId} (${input.pageCount}p): ${oldCount} → ${newToc.length} 条`,
        );
      }
    }

    if (options.only && records.length === 1) {
      console.log('\n--- 抽取目录明细 ---');
      for (const line of formatTocLines(records[0].newToc)) {
        console.log(line);
      }
    }

    if (options.reportPath) {
      mkdirSync(path.dirname(options.reportPath), { recursive: true });
      const md = buildMarkdownReport(records, options.sampleIds, modeLabel);
      writeFileSync(options.reportPath, md, 'utf8');
      console.log(`\n[report] 已写入对照报告：${options.reportPath}`);
    }

    const totalOld = records.reduce((s, r) => s + r.oldToc.length, 0);
    const totalNew = records.reduce((s, r) => s + r.newToc.length, 0);
    const newPdfCount = records.reduce(
      (s, r) => s + r.newToc.filter((t) => /\.pdf$/i.test(t.title)).length,
      0,
    );
    console.log(
      `\n汇总：docs=${records.length} oldToc=${totalOld} newToc=${totalNew} newPdfJunk=${newPdfCount} updated=${updated} failed=${failed}`,
    );

    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (prisma) {
      await prisma.$disconnect();
    }
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(`[fatal] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
