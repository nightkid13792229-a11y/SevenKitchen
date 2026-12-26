/*
 * `pdf-parse` 没有自带类型声明，我们在 `src/types/document-parsers.d.ts` 里
 * 自己声明了最小的类型（2026-10-08 加的）。
 *
 * ⚠️ 为什么这里要显式引用一下 ✗：**ts-node 默认不读 tsconfig 的 include/files**
 * （它只从入口文件顺着 import 爬 ✓）。那份 `.d.ts` 谁都没 import 过 ✗，
 * 于是 ts-node 爬不到它 ✓ → 启动自检直接抛 TS7016 ✗：
 *
 *   error TS7016: Could not find a declaration file for module 'pdf-parse'
 *
 * 后果是 `npm run start:check:miniapp` / `npm run start:dev:miniapp`
 * **一条命令都起不来** ✗，而整包 `npx tsc --noEmit` 反而没这个问题 ✓
 * （它按 tsconfig 全量加载，能看到那份声明 ✓）—— 所以这类问题很能骗人 ✗。
 *
 * 这里用引用而不是改 tsconfig ✗：tsconfig 里一加 `files`/`include`，
 * 就会**顶掉默认的"全项目收集"** ✓ → `tsc` 能看到的文件从 304 个测试文件
 * 掉到个位数 ✓、那 340 条历史类型报错也一起"消失" ✗ ——
 * 看着变绿了，其实是不再检查了 ✗（比原来的问题更坏 ✓）。
 */
/// <reference path="../../types/document-parsers.d.ts" />
/**
 * 健康报告识别（AI）
 *
 * 老板 2026-09-27 批准「先只做过敏原检测报告这一个」。
 *
 * 为什么值得做：让顾客"自由填写"过敏记录的做法实测失败 ——
 * 生产 4544 只狗里只有 24 只（0.5%）填过过敏原。而过敏是定制食谱的安全底线，
 * 也是首页推荐避雷的依据。检测报告的格式五花八门，只有 AI 能通吃；
 * 顾客上传一张照片，比让他自己回忆并手打要现实得多。
 *
 * 复用既有流水线（补剂包装识别已经在用同一套）：
 *   上传图片 → 腾讯云 OCR 读出文字 → DeepSeek 转成结构化字段 → **顾客确认后才保存**
 *
 * 三条硬约束（都是老板定过的）：
 *   1. 只做"提取"，不做"诊断"：不得推断疾病名称或严重程度
 *   2. 识别失败一律降级为手工填写，绝不卡住顾客（A2）
 *   3. 结果必须人工确认后才写入档案（不得直接落库，与决策 5/9 一致）
 */

import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { AgentProviderConfigService } from '../nutrition-governance/agent-provider-config.service';
import {
  callDeepSeekJson,
  DeepSeekChatUsage,
} from '../recipe-designer/deepseek-chat';
import {
  HealthExtractionDailyUsage,
  HealthExtractionQuotaService,
} from './health-extraction-quota.service';
import {
  StructuredLabItem,
  dedupeStructuredLabItems,
  evaluateCrossPageEntityConsistency,
  evaluateLabDoubts,
  formatStructuredLabItemsToText,
  normalizeStructuredLabItems,
} from '../../domain/health/structured-lab';
import {
  deriveMedicationNames,
  mergeStructuredMedicationItems,
  normalizeStructuredMedicationItems,
} from '../../domain/health/structured-medication';
import { renderPdfBufferToImages } from './pdf-page-renderer';

/** OCR 能力来源。绑定到与补剂包装识别同一个腾讯云实现（它就是一次通用文字识别）。 */
export const HEALTH_REPORT_OCR_PROVIDER = Symbol(
  'HEALTH_REPORT_OCR_PROVIDER',
);

export interface HealthReportOcrProvider {
  recognizeImage(input: {
    imageUrl: string;
    originalFilename?: string;
  }): Promise<{ text: string; confidence?: number }>;
}

/** 供 AI 使用的用途标识；未单独配置时回退到全局默认配置 */
/**
 * 这个模块在「AI / Agent 配置」里的用途标识（2026-10-01 补）。
 *
 * 后台那条配置就是健康模块**专属**的模型与密钥入口 ——
 * 老板可以给健康模块单独申请一把 DeepSeek 密钥填在这里，
 * 用量与账单在 DeepSeek 控制台天然与食谱设计分开。
 * 没有这一行时按老规矩回退到全局默认（fallbackToDefault）。
 */
export const HEALTH_REPORT_EXTRACTION_PURPOSE = 'HEALTH_REPORT_EXTRACTION';


/**
 * 可以拍照识别的文档类型（2026-10-01，第六期）。
 *
 * 老板第 4 条：拍照自动识别覆盖到除过敏报告以外的**体检报告和疫苗本**
 * （第 6 期又加上病历，凑齐四类）。
 * 老板第 5 条：识别之后**不需要逐条确认**，让顾客确认一次就能自动录入表单。
 */
import {
  VACCINE_PRODUCTS,
  buildProductMatchReference,
  classifyVaccineKinds,
  findProductByText,
  inferSingleAntigenComponents,
  kindsOfComponents,
  kindsOfProductName,
  normalizeProductText,
  suggestProductsForPartialName,
} from '../../domain/health/vaccine/products';
import type { VaccineKind } from '../../domain/health/vaccine/schedule-table';

/**
 * 上传上来的到底是图片还是文档（2026-10-08）。
 *
 * 老板："就诊报告、体检报告、过敏检测报告，有可能是 PDF 或者是 Word 文档，
 *        可能需要支持进入微信、选择文档上传。"
 *
 * 图片走"让模型直接看图"，文档走"先把文字抽出来、再交给模型" ——
 * 两条路的字段结构完全一样（同一份提示词），所以下游什么都不用改。
 */
export type HealthDocumentFileKind =
  | 'image'
  | 'pdf'
  | 'docx'
  | 'doc'
  | 'xlsx'
  | 'xls'
  | 'video';

export function resolveHealthDocumentFileKind(
  url: string,
  filename?: string,
): HealthDocumentFileKind {
  const cleanPart = (raw?: string) =>
    String(raw || '').split('?')[0].split('#')[0].toLowerCase();
  const text = `${cleanPart(filename)} ${cleanPart(url)}`;
  if (/\.(mp4|mov|m4v|webm)$|\.(mp4|mov|m4v|webm)[^a-z0-9]/.test(text)) return 'video';
  if (/\.pdf$|\.pdf[^a-z0-9]/.test(text)) return 'pdf';
  if (/\.docx$|\.docx[^a-z0-9]/.test(text)) return 'docx';
  if (/\.doc$|\.doc[^a-z0-9]/.test(text)) return 'doc';
  if (/\.xlsx$|\.xlsx[^a-z0-9]/.test(text)) return 'xlsx';
  if (/\.xls$|\.xls[^a-z0-9]/.test(text)) return 'xls';
  return 'image';
}

const MAX_EXCEL_SHEETS = 8;
const MAX_EXCEL_ROWS_PER_SHEET = 500;
const MAX_EXCEL_TEXT_CHARS = 25000;

/**
 * 有界解析 Excel（.xlsx / .xls）为纯文本，防止超大表或公式炸弹导致内存溢出。
 */
export function extractExcelTextFromBuffer(buffer: Buffer): string {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const XLSX = require('xlsx') as typeof import('xlsx');
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    sheetRows: MAX_EXCEL_ROWS_PER_SHEET,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    sheetStubs: false,
  });
  const sheetNames = Array.isArray(workbook.SheetNames)
    ? workbook.SheetNames.slice(0, MAX_EXCEL_SHEETS)
    : [];
  const chunks: string[] = [];
  let totalChars = 0;

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets?.[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    const lines: string[] = [];
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const cells = row
        .map((cell) =>
          String(cell ?? '')
            .replace(/\r?\n/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
        )
        .filter(Boolean);
      if (cells.length === 0) continue;
      lines.push(cells.join('\t'));
    }
    if (lines.length === 0) continue;
    const section =
      sheetNames.length > 1
        ? `[工作表: ${sheetName}]\n${lines.join('\n')}`
        : lines.join('\n');
    if (totalChars + section.length > MAX_EXCEL_TEXT_CHARS) {
      const remaining = Math.max(0, MAX_EXCEL_TEXT_CHARS - totalChars);
      if (remaining > 0) {
        chunks.push(section.slice(0, remaining));
      }
      break;
    }
    chunks.push(section);
    totalChars += section.length;
  }

  return normalizeKeyword(chunks.join('\n\n'));
}

export type HealthDocumentType =
  | 'ALLERGY_REPORT' // 过敏原检测报告（此前已开放）
  | 'CHECKUP_REPORT' // 体检报告
  | 'VACCINE_BOOK' // 疫苗本（一次可能读出多条）
  | 'MEDICAL_RECORD' // 病历
  | 'ANTIBODY_REPORT' // 犬抗体检测报告（2026-10-19 第五类，只有一条）
  | 'GENETIC_REPORT'; // 犬基因检测报告（2026-12-26 第六类：如 MDR1 / DM / vWD 等）

/**
 * 抗体检测报告里"检的是哪一项"（2026-10-19，第五类）。
 *
 * 与 `AntibodyTestRecord.targets` 的取值一致：CORE = 核心三项
 * （犬瘟 / 细小 / 腺病毒，报告上也写作"犬瘟细小腺病毒抗体"）；
 * RABIES = 狂犬抗体。
 *
 * ⚠️ 一份报告**只取一项**（见 ANTIBODY_TARGET_* 的注释）。
 */
export type AntibodyTarget = 'CORE' | 'RABIES';

/** 抗体检测的结论。**只照抄报告写的**，报告没写结论就是 UNKNOWN（见 resolveAntibodyResult）。 */
export type AntibodyResult = 'PASS' | 'FAIL' | 'UNKNOWN';

/**
 * 自动判断（2026-10-01）：「拍病历 / 拍体检报告」两个入口合并成一个「从相册选择」，
 * 由后端按提示词自己判断这是哪一类文档 —— 顾客不必先选类型。
 *
 * 注意它**只是请求侧**的取值：真正落回结果里的永远是解析出的四类之一（不是 'AUTO'），
 * 前端靠这个真实类型决定这条记录填进「病历」还是「体检」。
 */
export type HealthDocumentTypeRequest = HealthDocumentType | 'AUTO';

export const HEALTH_DOCUMENT_TYPES: readonly HealthDocumentType[] = [
  'ALLERGY_REPORT',
  'CHECKUP_REPORT',
  'VACCINE_BOOK',
  'MEDICAL_RECORD',
  // 2026-10-19：抗体检测报告（老板要"上传报告 → AI 自动填表"）。
  // 加在这里 = 白名单认得它 + AUTO 提示词里会自动带上它那一套字段结构。
  'ANTIBODY_REPORT',
  // 2026-12-26：犬基因检测报告（如 MDR1 药物敏感基因、DM 等），落为检查记录并在高危时置顶安全红线
  'GENETIC_REPORT',
];

/**
 * ⚠️ 原来这里有个 normalizeKinds()，用来把 AI 回的归类过一遍闭集。
 *
 * 2026-10-06 老板拍板：**AI 不再参与归类**，分类一律由我们的产品表判定
 * （见下面 VACCINE_BOOK 草稿映射里的注释）。没有调用方了，删掉。
 */

export function normalizeDocumentType(value: unknown): HealthDocumentTypeRequest {
  const key = String(value || '').trim().toUpperCase();
  if (key === 'AUTO') return 'AUTO';
  return (HEALTH_DOCUMENT_TYPES as readonly string[]).includes(key)
    ? (key as HealthDocumentType)
    : // 缺省沿用旧行为：此前只有过敏报告一条路
      // ⚠️ 2026-10-19 加抗体检测报告时**这条兜底一个字都没动** ——
      //    请求里传了不认识的值（或干脆不传）仍然落到 ALLERGY_REPORT，
      //    与线上跑了很久的行为完全一致。
      'ALLERGY_REPORT';
}

/**
 * 把 AI 回复里的 documentType 解析成真实类型（只在 AUTO 流程里用）。
 *
 * 模型不一定照做，也可能只回「体检报告」这种中文说法或干脆不回，
 * 所以这里做白名单校验：认不出来一律兜底 MEDICAL_RECORD（老板定的默认项）。
 */
export function resolveAutoDocumentType(
  value: unknown,
): HealthDocumentType | 'NOT_MEDICAL' | 'IMAGING' {
  const key = String(value || '').trim().toUpperCase();
  if (key === 'NOT_MEDICAL' || key === 'IMAGING') {
    return key;
  }

  return (HEALTH_DOCUMENT_TYPES as readonly string[]).includes(key)
    ? (key as HealthDocumentType)
    : 'MEDICAL_RECORD';
}

/**
 * 「这根本不是宠物的医疗资料」时给顾客的话（2026-10-02 老板提的：
 * 传了一张身份证，结果只说"未识别到内容"，太笼统）。
 *
 * 按入口分别措辞：顾客在这个板块传图，期待的是一份具体的资料。
 */
export function buildNotMedicalWarning(
  requested: HealthDocumentTypeRequest,
): string {
  if (requested === 'VACCINE_BOOK') {
    return '这张看起来不是疫苗本（比如证件、人脸或其它照片），换一张疫苗本内页的照片试试';
  }

  if (requested === 'ALLERGY_REPORT') {
    return '这张看起来不是过敏原检测报告（比如证件、人脸或其它照片），换一张报告的照片试试';
  }

  // 2026-10-19：抗体检测入口（模型在这条路上明说"这不是抗体检测报告"时用这句）
  if (requested === 'ANTIBODY_REPORT') {
    return '这张看起来不是抗体检测报告（比如证件、人脸或其它照片），换一张报告的照片试试';
  }

  return '这张看起来不是宠物的病历或检查报告（比如证件、人脸、风景照），换一张再试';
}

export interface HealthReportExtractionResult {
  /**
   * 这次识别的是哪类文档。
   * `NOT_MEDICAL` = 模型判定这根本不是宠物的医疗资料（2026-10-02 新增），
   * 这种情况下 drafts 一定是空的，warnings 里给一句准确的说明。
   */
  documentType: HealthDocumentType | 'NOT_MEDICAL' | 'IMAGING';
  /**
   * 直接可用的表单草稿（老板第 5 条：确认一次就自动录入表单）。
   *   · 疫苗本可能读出多条 → 数组里多项
   *   · 其余类型只有一条
   * 字段名与各板块的表单一致，前端拿到即可填表。
   */
  drafts: Record<string, any>[];
  /** 从报告里读出的过敏原（已去重、去空白） */
  allergies: string[];
  /**
   * 报告中提到的既往病症名称（仅照抄报告里的字面表述）。
   *
   * 刻意只做"照抄"，不做判断 —— 系统不替顾客认定疾病或严重程度（决策 5）。
   */
  medicalConditions: string[];
  /** OCR 原文，便于顾客/客服核对识别是否可靠 */
  ocrText: string;
  /** 需要顾客/客服留意的地方（例如"未能确认是否食物过敏"） */
  warnings: string[];
  /** 跨页自检或疑似错栏等结构化疑点提示 */
  doubtWarnings?: string[];
  /** 多页文档（如扫描 PDF）的页数 */
  pageCount?: number;
  /** 这本看起来是谁的（'cat' = 猫的疫苗本，空串 = 不是猫/判不出来） */
  speciesHint?: string;
  /**
   * 报告层面的信息（2026-10-04 第五期，仅过敏报告有）。
   *
   * 检测方式 / 检测日期 / 机构，全部**照抄报告上写的**。
   * 有了这些，识别结果才能落成一份 AllergyReport 而不是散装的过敏原。
   */
  reportMeta?: {
    testMethod: string;
    testDate: string;
    institution: string;
    /**
     * 这一张图上有没有「结果判定 / 结论」那一段（2026-10-05 第十一期）。
     *
     * 多页报告常常只在最后一页写判定，前面几页只有数值与颜色条，
     * 而模型照颜色条会把"弱阳性"猜成"阳性"。前端合并多页结果时
     * 要靠这个标记决定**哪一页的等级是报告写的**。
     */
    hasVerdict: boolean;
  } | null;
}

/**
 * 视觉识别（2026-10-01，模型名 2026-10-02 按官方文档订正）。
 *
 * 背景：原来这条路是「腾讯云 OCR 认字 → 文本模型整理」，OCR 服务没开通就整条废掉
 * （老板实测撞到 FailedOperation.UnOpenError）。现在改成**优先让模型直接看图**：
 * 少一个外部服务、少一处故障点，手写病历与表格的识别通常也更稳。
 *
 * ── 模型名以官方文档为准（api-docs.deepseek.com /models & pricing）──────────
 *   正式名字是 **`deepseek-flash`**（模型版本 **DeepSeek-V4.1-Flash**），
 *   **支持图像理解**；`deepseek-v4-pro` 是 DeepSeek-V4-Pro-0813，**不支持读图**。
 *   官方脚注写明：旧名 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp`
 *   仍可调用但模型已下线，请求会由 V4.1-Flash 提供服务。
 *   → 所以这里用正式名，不再用那两个已下线的旧名。
 *
 * 开关与模型名都走环境变量（与 ENERGY_ALGORITHM / HEALTH_ANALYSIS 那套一致）：
 *   · HEALTH_REPORT_VISION=off   → 回到原来的 OCR 路径
 *   · HEALTH_REPORT_VISION_MODEL → 换模型时不用改代码
 * 视觉失败时**自动回退** OCR 路径（并在日志里留痕），不让顾客卡住。
 */
export const DEFAULT_VISION_MODEL = 'deepseek-flash';

/**
 * 结构化抽取一律**关掉思考模式**（2026-10-02 实测）。
 *
 * 新模型默认开思考（effort=high），对"照着报告抄字段"这种任务只有坏处：
 *   开着：9.9s、输出 2000 tokens 全耗在思维链上、**最终 content 为空 → 识别失败**
 *   关掉：2.8s、输出 190 tokens、JSON 正常返回
 * 另外思考模式下 temperature 不生效（官方文档写明），关掉后行为更可预期。
 */
const EXTRACTION_NO_THINKING = { thinking: { type: 'disabled' } };

export function isHealthReportVisionEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return String(env.HEALTH_REPORT_VISION ?? '').trim().toLowerCase() !== 'off';
}

/**
 * 视觉模型用哪个（优先级从高到低）：
 *   1. 环境变量 HEALTH_REPORT_VISION_MODEL（临时切换/救火用）
 *   2. 后台「健康报告识别」那条配置里填的模型 —— 老板在界面上就能换
 *   3. 内置默认（已用生产密钥实测可读中文报告）
 *
 * 注意：这一项**必须**是能读图的模型；填成纯文本模型时识别会失败，
 * 然后自动回退 OCR 路径（见 extractFromReport）。
 */
export function resolveHealthReportVisionModel(
  env: NodeJS.ProcessEnv = process.env,
  configuredModel?: string | null,
): string {
  const fromEnv = String(env.HEALTH_REPORT_VISION_MODEL ?? '').trim();
  if (fromEnv) return fromEnv;

  const fromConfig = String(configuredModel ?? '').trim();
  if (fromConfig) return fromConfig;

  return DEFAULT_VISION_MODEL;
}

const MAX_KEYWORDS = 30;
const MAX_KEYWORD_LENGTH = 40;

/**
 * 过敏报告的条数上限（2026-10-05 第十二期）。
 *
 * 老代码跟普通关键词共用 MAX_KEYWORDS=30，而一份真实过敏报告
 * （食物 + 环境一起）常常 50~100 项 —— 老板实测那份两页报告就被砍掉了 20 多项，
 * 其中包括报告标了"强阳性"的花生、海带。上限按真实报告的规模给足。
 */
const MAX_ALLERGY_DRAFTS = 120;

/**
 * 截断时的排序依据：**越严重越靠前**。
 *
 * 真到了必须砍的时候（模型抽风返回几百条），先丢的应该是"没写结论"的那些，
 * 绝不能是报告明确标了阳性/强阳性的。
 */
const ALLERGY_LEVEL_SEVERITY = [
  'STRONG_POSITIVE',
  'POSITIVE',
  'WEAK_POSITIVE',
  'SUSPECTED',
  'NEGATIVE',
  'UNKNOWN',
];

function normalizeKeyword(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 归一化一个关键词列表：去空白、去重、限量 */
function normalizeKeywordList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of value) {
    const keyword = normalizeKeyword(item).slice(0, MAX_KEYWORD_LENGTH);
    if (!keyword) continue;
    // 同一过敏原可能因大小写/空白差异重复出现
    const dedupeKey = keyword.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push(keyword);
    if (result.length >= MAX_KEYWORDS) break;
  }

  return result;
}

/**
 * 所有文档类型共用的铁律。
 *
 * 这套禁令是安全底线，任何类型都不得放宽 —— 系统只做"把纸上的字搬进表单"，
 * 不做任何医学判断（老板拍板的决策 5 + 第 20 条"边界把严一点"）。
 */
const COMMON_RULES = [
  '严格规则（任何情况都不得违反）：',
  '1. 只提取文字里**明确写出**的内容，不得推断、不得补充医学常识、不得猜测。',
  '2. 不得判断疾病名称、严重程度、过敏类型或是否需要治疗 —— 这些都不属于你的任务；',
  '   但报告上**印着的**分组与结论等级属于"照抄"，不叫判断（过敏报告的 group / level 就是照抄）。',
  '3. 不得给出任何用药建议、剂量、诊断结论。',
  '4. 只输出 JSON，不要输出任何解释性文字。',
  '5. 识别文字与目标文档无关（例如只是一张普通照片）时，草稿返回空数组，',
  '   并在 warnings 里说明"未识别到相关内容"。',
  '6. 日期一律输出 YYYY-MM-DD；看不清或没有的日期留空字符串，不要编。',
  '7. warnings 只写**真正看不清、读不准**的地方，最多两条，用家长能懂的话。',
  '   ⚠️ **必须点名到具体项目/行与位置**：例如"化验表右栏第 1 行的项目名被手指挡住，未能确认"、',
  '   "日期那一行被印章压住，只认出 2026-07"。**不许写"有部分项目名称被遮挡"这种笼统说法** ——',
  '   家长拿着这句话没法去核对。**某个字段没内容不算看不清**：',
  '   字段没内容就留空字符串，不要在 warnings 里写"未显示""未读到""没写"这类话；',
  '   更**不许**在已经填好的内容上说自己没读到（例如明明抄了化验数值，',
  '   却在 warnings 里写"化验结果值未在图中显示"）。',
];
/**
 * 四种文档类型各自的提示词正文（不含共同铁律）—— **与原实现逐字一致**。
 *
 * AUTO 提示词要把四套字段结构原样告诉模型，所以把它抽成常量复用：
 * 同一份原文，自动判断出来的字段名才不可能和显式指定时走样。
 * 注意：这四段字符串本身不得改写，否则线上显式指定类型的识别行为就变了。
 */
const TYPE_PROMPT_BODIES: Record<HealthDocumentType, string> = {
  VACCINE_BOOK: [
    '本类型的额外规则：',
    '· 一本疫苗本通常有**多条**接种记录，全部读出来，按接种日期从早到晚排序。',
    '· vaccineName 照抄本子上的写法（如「犬四联」「狂犬」「卫佳伍」），不要翻译。',
    '· 只要两个信息：**疫苗名称 + 接种日期**。品牌 / 批号 / 有效期 / 下次到期日',
    '  **一律不要输出**（2026-10-15 老板定：这些字段我们不用，本子上印着也不用抄）。',
    '',
    '★★ 最容易漏的三件事（2026-10-06 老板拿真本子逐条核对出来的，务必照做）：',
    '',
    '1. **只认三种接种记录，别的一律不要输出**（2026-10-09 老板拍板）。',
    '   ① 贴了**疫苗产品标签**（贴纸）的行 ✓',
    '   ② **手写**的接种记录（手写的疫苗名 + 日期/医生签章）✓',
    '   ③ **盖章**的接种记录 ✓',
    '   ⚠️ **不要输出**下面这些 —— 它们不是接种记录 ✗：',
    '     · 本子上印刷的说明文字、注意事项、疫苗介绍',
    '     · 医生写的**建议 / 预约 / 备注**：例如「下次打乐必妥」「建议打锐必威」',
    '       「测抗体」「年度加强」「观察 30 分钟」这类',
    '   判断依据：这一行**有没有产品标签、有没有接种日期或签章**。',
    '   老板实测：14 号本子上医生写了「乐必妥」「锐必威」但没有贴那两针的标签，',
    '   那不是接种记录，被读成接种记录就是错的 ✗。',
    '',
    '2. **日期有涂改时，以改后的为准 —— 并且要主动说出来**。',
    '   手写日期写错再改很常见（例如把「8.18」划掉、在上面补写「8.20」）。',
    '   这种情况下 date **取改后的那个值**，不要把划掉的旧值报上来。',
    '   看两遍：先认被划掉的旧值、再认新写的值，最后只输出新的那个。',
    '   ⚠️ 只要发现某一行日期**有划改痕迹**，无论最后取哪个值，',
    '   都要在那一行的 notes 开头写一句「日期有涂改，请核对」——',
    '   顾客扫一眼就知道这一行需要他自己确认。看不清就不要猜。',
    '',
    '3. **注射日期只能取"本子上明确写在那一行的接种日期"**（2026-10-09 老板实测）。',
    '   ⚠️ 三个死规矩：',
    '   · **绝对不要**拿生产日期、有效期、批号旁边的日期当注射日期 ✗',
    '     （老板实测：02、04 号本子根本没填注射日期，模型却把生产日期填了进去 ✗）',
    '   · 这一行**没写注射日期**，vaccinationDate 就输出**空字符串** ✗ 不要猜、',
    '     也不要用别的行的日期顶上 ✓',
    '   · 只写到年月的（例如「2023.8」「2023 年 8 月」）：',
    '     ⚠️ date **只能写 `2023-08-01`**（day 一律 01），并在 notes 里写',
    '     「本子上只写到年月，请核对」。',
    '     ✗ **绝对不要**按"大概那天"写别的日子 —— 老板实测：本子上「2023.8」',
    '     被写成 `2023-08-09`、本子上「2019.1」被写成 `2019-01-03` ✗',
    '     编出来的日子会让接种计划的时间窗整体偏 ✗。',
    '',
    '   另外：**整行被划掉 / 涂掉的，整条不要输出** ✗',
    '   （老板实测：21 号本子最后一针狂犬被划掉了一个日期，模型多读出一条记录 ✗）',
    '   同一支苗 + 同一个日期在同一页上出现多次的，**只输出一条** ✓',
    '',
    '4. **先判断这本是不是猫的**（2026-10-09 老板实测）。',
    '   如果本子是**猫**的（出现「猫三联」「妙三多」「猫鼻气管炎」「杯状病毒」',
    '   「泛白细胞减少症」这类字），那么：',
    '   · **照抄猫苗的原名** ✓ —— 绝对不要把它换成你更熟悉的**狗用疫苗名** ✗',
    '     （老板实测：猫三联「妙三多」被换成了狗苗「卫佳伍」，甚至编出库里没有的',
    '     「卫佳玖」 ✗ —— 这是最严重的一类错）',
    '   · 在最外层 JSON 里加一个 "speciesHint": "cat" ✓',
    '   ⚠️ **卫佳系列只差一个字母，差一个就是另一支苗**：',
    '     · 「卫佳伍 Vanguard Plus 5」= 五联',
    '     · 「卫佳捌 Vanguard Plus 5/**CV-L**」= 八联（多一个 CV-L！）',
    '     · 「卫佳细 Vanguard Plus **CPV**」= 细小单苗',
    '     看到 **CV-L** 一定要读出来，漏了就会把八联当成五联 ✗',
    '     （老板实测：卫佳捌被读成卫佳伍 ✗）。',
    '',
    '   长名字（猫三联、四联这种）**逐字照抄，连顺序和株号一起**（例如',
    '   「（708株+60株+64株）」不要写成「（708株+605株+645株）」✗）。',
    '',
    '5. **产品名要逐字照抄，不要替换成相近的别的产品**。',
    '   兽药里长得很像的名字很多，而且都是真实存在的产品，特别容易串：',
    '     · 「**宠必威**」（Nobivac）本身就是**英特威 / 默沙东动保（Intervet / MSD）**的犬苗系列（不是硕腾！）',
    '     · 「**卫佳**」（卫佳伍、卫佳捌、卫佳细）与「**迪安适**」才是**硕腾（Zoetis）**的犬苗系列',
    '     · 宠必威系列内部也有四个长得很像的名字：幼犬保 / 优免康 / 乐必妥 / 锐必威',
    '       （锐必威是狂犬苗，优免康是联苗，乐必妥是钩端单苗，**完全不是一回事**）',
    '   **逐字照抄贴纸上的产品名**，不要用你更熟悉的那个名字代替。',
    '   ⚠️ 品牌名**不用单独输出**，但它是产品名的一部分，照抄不要漏、也不要改。',
    '',
    '★ 归类（kinds 字段）—— **不用你管**（2026-10-06 老板拍板）。',
    '',
    '分类由我们自己的产品表判定 —— 那是兽医审过的唯一一份定义，',
    '不由模型来判断（模型判错过：「宠必威® 幼犬保」被当成普通核心疫苗，',
    '而它是 4 周龄抢跑的早期核心疫苗，接种周期完全不同）。',
    '',
    '所以这一步你只要做一件事：**把本子上的名字照抄准确**。',
    '名字抄对了，分类自然是对的；抄错一个字才是真的麻烦。',
    '不要输出 kinds 字段。',
    '',
    '输出 JSON 结构：',
    '{',
    '  "drafts": [',
    '    { "vaccineName": "犬四联", "vaccinationDate": "2025-03-10", "notes": "" }',
    '  ],',
    '  "speciesHint": "dog 或 cat（这本是猫的就填 cat）",',
    '  "warnings": ["第三行日期被印章遮挡，未能确认"]',
    '}',
  ].join('\n'),

  CHECKUP_REPORT: [
    '本类型的额外规则（每个字段只放它自己那一类内容，**不要互相重复**）：',
    '· hospitalName 照抄报告抬头或落款上的**宠物医院/诊所全称**（例如「瑞鹏宠物医院（望京分院）」）；没写就留空。',
    '· findings 写**医生给出的整体检查结论或影像总结**（例如「血常规与生化未见明显异常」「肝脏轻度肿大」）；',
    '  ⚠️ **严禁把单项化验仪器的参考注释或免责声明抄进 findings**（例如「cCRP:无提示意义或基本正常;」「本结果仅对本次样本负责」「仅供参考」），',
    '  纯化验数值表没有医生总结段落时，findings 必须留空 ""。',
    '· labValues 写**化验数据**：逐项一行「项目 数值 单位」，**不要**把几十项用分号串成一行；',
    '  第一行先写报告名（例如"尿常规""血生化""血常规"）。一张图里有多份报告就分段写，',
    '  每段以报告名开头。这份报告没有化验数值（例如只有一段结论的超声/影像报告）就留空。',
    '· labItems 同步输出结构化化验数组：每项含 { group, name, value, unit, refRange, flag }；',
    '  项目名如带括号限定（如「总钙(Ca)」「离子钙(iCa)」「ALT(37℃)」）必须完整保留括号，不要删掉。',
    '  ⚠️ **一行里几组数值就抄几组，一个都不许落下**：形态学/分类这类报告，一行常并排三组',
    '  「个数 / 浓度 / 百分比」（例如「中性杆状核粒细胞 个数:10个/377张 浓度:0.25 x 10^9/L 百分比:2.84」），',
    '  **标签也要照抄**，让家长看得出哪个数是哪个。实测踩过：白细胞分类那页只抄了中间的「浓度」，',
    '  「个数」和「百分比」两列整列丢掉 —— 这三组数是同一行的，只抄一组等于漏了三分之二。',
    '  ⚠️ **逐行读完，不许漏行**：一张报告常见"左右两栏并列"的排版（左边一栏、右边一栏），',
    '  两栏都要按从上到下的顺序抄完；抄完自己数一遍"表里有几行、我抄了几行"。',
    '  ⚠️ **定性结果也要按行抄出来**：如「尿蛋白(PRO) 阴性」「犬胰腺炎试纸(cPL) 阳性」「潜血 +++」都算一条化验指标。',
    '  ⚠️ **看不清宁可整行不写，绝对不许猜**：化验表通常有好几栏（项目 / 单位 / **参考范围** / 检测结果），',
    '  照片糊的时候最容易把"参考范围"那一栏当成结果抄过来。分辨不出是哪一栏、或者数字看不清时，',
    '  这一行就不要输出，并在 warnings 里说清是哪一行的哪一栏看不清；',
    '  **一个"看起来合理"的编造数值比缺一行危险得多** —— 家长会当成真的拿去问医生。',
    '  **报告自己标了异常（箭头 ↑↓、H/L、HIGH/LOW、+/++/+++、"偏高/偏低/阳性"）的，就在该行末尾或 flag 照抄这个标记**，',
    '  例如「丙氨酸氨基转移酶(ALT) 144 U/L（偏高）」；**报告没标的一律不要自己判断**。',
    '· patientName 照抄报告上写的**动物名字**；没写就留空。',
    '· recommendations 写报告里医生给出的建议；没有就留空。',
    '· notes 写**补充说明**：报告上有、但上面字段装不下、**而且家长真的需要知道**的原文要点',
    '  （例如"样本存在异常：溶血+"、"严重脂血"、医生额外叮嘱的话）；',
    '  ⚠️ **一律不要抄这几类"无意义流水抬头"**（除上面明确放进 hospitalName 的医院名之外）：',
    '  标本编号 / 流水号 / 报告编号 / 检测仪器 / 检测方法 / 样本类型 / 报告时间 / 检测时间 /',
    '  医生姓名 / 主人姓名 / 物种 / 品种 / 性别 / 年龄 / 体重 / 页码 —— ',
    '  这些每张单子上都有、对家长看报告没有任何帮助，抄进来只会把真正有用的信息淹掉。',
    '  **已经填进上面字段的内容不许在这里再写一遍**；没有就留空。',
    '· followUpDate 如果体检报告里**明确写出了复查的具体日期**（例如「2026-12-20 复查」），输出 YYYY-MM-DD；只写了"半年后复查"或没写具体日期时留空字符串 ""（照抄进 recommendations）。',
    '· checkupType 从这几个里选最贴近的：ROUTINE 常规体检 / PRE_ANESTHESIA 麻醉前或术前检查 /',
    '  FOLLOW_UP 专项复查 / IMAGING 影像检查(X光/B超) / INFECTIOUS 传染病筛查 /',
    '  SENIOR_WELLNESS 老年健康检查 / PRE_PURCHASE 购前体检 / EMERGENCY 急诊检查。',
    '  判断不了就留空字符串。',
    '',
    '输出 JSON 结构：',
    '{',
    '  "drafts": [',
    '    { "checkupDate": "2026-08-30", "checkupType": "ROUTINE", "hospitalName": "瑞鹏宠物医院",',
    '      "findings": "血常规与生化未见明显异常",',
    '      "labValues": "血常规\\nWBC 10.2 x 10^9/L\\nRBC 7.99 x 10^12/L",',
    '      "labItems": [{"group": "血常规", "name": "WBC", "value": "10.2", "unit": "x 10^9/L", "refRange": "5.5-16.9", "flag": ""}],',
    '      "patientName": "面包", "recommendations": "半年后复查", "followUpDate": "", "notes": "" }',
    '  ],',
    '  "warnings": []',
    '}',
  ].join('\n'),

  MEDICAL_RECORD: [
    '本类型的额外规则（每个字段只放它自己那一类内容，**不要互相重复**）：',
    '· hospitalName 照抄病历或处方笺抬头的**宠物医院/诊所全称**；没写就留空。',
    '· chiefComplaint 写主人描述的或医生记录的症状（主诉）。',
    '· diagnosis 照抄病历上写的诊断结果（诊断栏）；没写就留空。',
    '· followUpDate 如果病历或医嘱里**明确写出了复诊的具体日期**（例如「2026-12-20 复诊」），输出 YYYY-MM-DD；只写了"3天后"或没写复诊日期时留空字符串 ""（具体天数照抄进 treatment）。',
    '· treatment 写**医嘱/回家注意**：医生交代回家要做的（饮食、护理、什么时候复查、要观察什么），照抄"医嘱/处置/回家后注意"那几段。',
    '  **不要把检查项目清单写进来**（那是 exams），也不要写"无"。',
    '· exams 写**这次做的检查项目**，从处置处方/检查单照抄，用"、"分隔，',
    '  例如"全腹部彩超、血常规、斯玛特16项生化、CRP C反应蛋白、DR×2"；没有就留空。',
    '· medications 是**用药名称数组**（例如 ["速诺", "莫沙必利"]）；',
    '· medicationItems 是**结构化用药数组**，每项 {"name": "药名", "mode": "DAILY"|"IN_CLINIC"|"LONG_TERM"|"EVERY_OTHER_DAY"|"AS_NEEDED"|null, "dose": "单次剂量"|null, "freq": 1|2|3|null, "days": 整数|null}：',
    '  其中 mode 仅在处方明确写明"皮下/静脉/肌肉注射/院内注射"时填 "IN_CLINIC"、写明"长期服用"填 "LONG_TERM"、写明"隔日/隔天一次"填 "EVERY_OTHER_DAY"、写明"按需/必要时"填 "AS_NEEDED"；dose 照抄单次剂量原文（如 "半片"、"1.25mg"）；freq（每日 1 / 2 / 3 次）和 days（服用天数）**只有原文明确写出时才照抄数字，原文没写或不是每日 1/2/3 次时必须填 null，绝不自己推算或编造**。',
    '  **只照抄处方或医嘱上写了的，不要自己推算、不要补充说明书内容**。',
    '· vitals 写**体征**：体温、体重、BCS 等（照抄检查结果栏），例如"体温 38.4℃、体重 6.70kg、BCS 3"。',
    '· labValues 写**化验数据**（这次就诊做的化验）：逐项一行「项目 数值 单位」，',
    '  **不要**把几十项用分号串成一行；第一行先写报告名（例如"血常规""生化""尿常规"）。',
    '· labItems 同步输出结构化化验数组：每项含 { group, name, value, unit, refRange, flag }，',
    '  项目名如带括号限定（如「总钙(Ca)」「离子钙(iCa)」）必须完整保留括号。',
    '  ⚠️ **一行里几组数值就抄几组，一个都不许落下**：形态学/分类报告一行常并排三组「个数 / 浓度 / 百分比」，三组全抄。',
    '  ⚠️ **逐行读完，不许漏行**（左右两栏并列的排版要把两栏都抄完）；定性结果（阳性/阴性/+++）也要逐行抄出。',
    '  ⚠️ **看不清宁可整行不写，绝对不许猜，也绝不能把参考范围当成结果抄进来**；看不清的在 warnings 点名。',
    '  **报告自己标了异常（箭头 ↑↓、H/L、HIGH/LOW、+/++/+++、"偏高/偏低/阳性"）的，就在该行末尾或 flag 照抄这个标记**；**报告没标的一律不要自己判断**。',
    '  这张图不是化验单（例如只有病历文字、处方笺、影像片）就留空；',
    '  影像片不要解读，只在 notes 里写检查部位（如"骨盆正位"）。',
    '· notes 写**补充说明**：报告上有、但上面这些字段都装不下、**而且家长真的需要知道**的原文要点',
    '  （例如"样本存在异常：溶血+"、"DR 检查 2 次"）；',
    '  ⚠️ **一律不要抄无意义流水抬头**：标本编号 / 流水号 / 报告编号 / 检测仪器 / 检测方法 / 样本类型 / 报告时间 / 检测时间 / 医生姓名 / 主人姓名 / 物种 / 品种 / 性别 / 年龄 / 体重 / 页码。',
    '  **已经填进上面字段的内容不许在这里再写一遍**；没有就留空。',
    '· patientName 照抄报告上写的**动物名字**；没写就留空。',
    '',
    '输出 JSON 结构：',
    '{',
    '  "drafts": [',
    '    { "visitDate": "2026-09-12", "hospitalName": "瑞鹏宠物医院", "chiefComplaint": "呕吐两次", "diagnosis": "急性胃炎",',
    '      "treatment": "回家后少量多餐，7 天后复查", "followUpDate": "2026-09-19", "medications": ["速诺"],',
    '      "medicationItems": [{"name": "速诺", "freq": 2, "days": 5}],',
    '      "exams": "血常规、生化、腹部彩超", "vitals": "体温 38.4℃、体重 6.70kg、BCS 3",',
    '      "labValues": "血常规\\nWBC 10.2 x 10^9/L\\nRBC 7.99 x 10^12/L",',
    '      "labItems": [{"group": "血常规", "name": "WBC", "value": "10.2", "unit": "x 10^9/L", "refRange": "5.5-16.9", "flag": ""}],',
    '      "patientName": "面包", "notes": "" }',
    '  ],',
    '  "warnings": []',
    '}',
  ].join('\n'),

  /**
   * ANTIBODY_REPORT：犬抗体检测报告（2026-10-19 加，第五类）。
   *
   * 老板要的是"上传报告 → AI 自动填表"（这个板块此前只有手填）。
   * 这张纸要抄的东西很少：**检测日期 / 检的是哪一项 / 结果 / 原始数值与单位**。
   * 三条口径都是老板定的，不得自行放宽：
   *   ① **一份报告只测一项** —— 一张纸上两项都印着时，取与狂犬无关的那一项（CORE 优先），
   *      并让家长知道另一项要单独再传一次；
   *   ② **我们不设阈值** —— 报告没写结论就填 UNKNOWN，
   *      **绝不按数值大小自己判"合格"**（判错的后果是家长以为狗有保护力、实际没有，
   *      这与"疫苗记录宁可多提醒一次"的安全方向正好相反）；
   *      ⚠️ 2026-10-19 老板拿真报告实测：一张《荧光免疫检测报告单》通篇只有数值 +
   *      一条分级条（S1~S6），模型两次都把 result 填成了 PASS ✗ ——
   *      所以提示词里把这张纸写成**明确的反例**，出口另加一道
   *      "结论必须来自报告"的兜底（见 guardAntibodyResultByReportText）；
   *   ③ 数值只做**照抄**（1:80、0.5 IU/ml 这类），系统不换算、不分档、不解读。
   */
  ANTIBODY_REPORT: [
    '本类型的额外规则：这是一张**犬抗体检测报告**（报告上常见的叫法：抗体检测 / 抗体滴度 /',
    '  免疫抗体检测 / 犬瘟细小腺病毒抗体 / 狂犬抗体滴度）。',
    '★ 只抄**四样**东西：**检测日期、检的是哪一项、结果、原始数值与单位** ——',
    '  报告上其它内容（医院名、主人名、动物名、批号、医生签字）一律不要抄。',
    '',
    '· 检的是哪一项（targets，**只能有一项**）：',
    '  报告上写「犬瘟 / 细小 / 腺病毒 / 犬瘟热 / CDV / CPV / CAV」这类 → ["CORE"]；',
    '  报告上写「狂犬 / 狂犬病 / 狂犬抗体 / rabies / RABV」 → ["RABIES"]。',
    '  ⚠️ **一份报告通常只测一项，那就只输出一项**。',
    '  如果这一张纸上**两项都有**（例如上面一栏核心三项、下面一栏狂犬）：',
    '  **取与狂犬无关的那一项**（也就是 ["CORE"]），',
    '  并在 warnings 里写一句「这张报告上核心抗体与狂犬抗体都有，先按核心那一项录入，',
    '  狂犬那一项请单独再传一次」。',
    '',
    '· result **照抄报告上写的结论**，只能从这三个里选：',
    '  PASS = 报告写"有保护力 / 合格 / 阳性 / 达到标准 / 达标"；',
    '  FAIL = 报告写"无保护力 / 不合格 / 阴性 / 未达标"；',
    '  UNKNOWN = 报告没写结论。',
    '  ⚠️ **报告只给了数值、没有写结论时，一律填 UNKNOWN** ——',
    '  **绝对不许自己按数值判"合格 / 不合格"**：我们**不设阈值**，合格与否以报告或兽医的',
    '  判定为准 ✗。例如这张纸上只有「犬瘟抗体 1:80」这一行字，就填 result: "UNKNOWN"、',
    '  value: "1:80" ✓（只给数值不给结论的报告很常见，照这个填）。',
    '',
    '  ⚠️⚠️ **有"分级条 / 参考范围"也仍然是"没写结论"**（2026-10-19 老板拿真报告实测踩到 ✗）：',
    '  那张《荧光免疫检测报告单》的原文长这样 ——',
    '    项目      全称                  检测类型  结果      单位   分级条 S1~S6',
    '    CDV-Ab   犬瘟热病毒抗体         定量     1234.47   RFU    40/65/150/560/1000',
    '    CPV-Ab   犬细小病毒抗体         定量     1936.85   RFU    25/35/70/480/4200',
    '    ICH-Ab   犬传染性肝炎病毒抗体    定量     5144.95   RFU    20/60/125/545/2180',
    '  这张纸通篇**没有"合格 / 不合格 / 阳性 / 阴性"这类结论**，只有数值 + 一条分级条',
    '  （分级条 = S1~S6 那种刻度、低/中/高、或一串参考区间数字，都算分级条）→',
    '  它必须填 result: "UNKNOWN" ✓（这一张的 testedAt: "2025-04-13"、targets: ["CORE"]、',
    '  value: "1234.47"、unit: "RFU" ✓；第一次识别把它填成 PASS 就是错的 ✗）。',
    '  **绝对不许**看数值落在分级条的哪一档、比参考区间高还是低，就推断成 PASS / FAIL ✗ ——',
    '  分级条只是**报告印的刻度**，不是报告的结论；**数值落在哪一档只有兽医能解读**，',
    '  我们不设阈值、不替兽医判读 ✗。',
    '',
    '· **同时抄全核心三项数值（如有）**：输出可选字段 antigenDetails: { cdv?: { result?: "PASS"|"FAIL"|"UNKNOWN", value?: "1234.47" }, cpv?: {...}, cav?: {...} }；',
    '  同时输出 coreOutcome：若犬瘟/细小/腺病毒三项都测了且报告明确写全部合格 → "ALL_PASS"；',
    '  若任意一项报告明确写不合格 → "ANY_FAIL"；',
    '  若只测了一两项（如只测了细小），或报告只给数值没写结论 → 填 "PARTIAL_OR_UNKNOWN"（且 result 填 "UNKNOWN"），绝不能把单项检测当成核心三项全合格。',
    '· value 照抄报告上的**原始数值**（例如 "1:80"、"0.5"、"S3"），一个字符都不要改：',
    '  **不要换算、不要四舍五入、不要按数值分档、不要加你自己的解释**；报告没写数值就留空。',
    '· unit 只放**单位本身**（例如 "滴度"、"IU/ml"）；数值里已经带着单位的',
    '  （例如 "0.5 IU/ml"）就照抄在 value 里，unit 可以留空。',
    '· testedAt 填**检测日期**（采样日期），只写 YYYY-MM-DD；看不清或没写就留**空字符串**，',
    '  **不要编、也不要拿报告上的其它日期顶上**。',
    '  ⚠️ **只许抄报告上印着的"检测时间 / 采样时间 / 检测日期"那一行**（报告抬头写着',
    '  「检测时间：2025-04-13 14:44:32」→ testedAt: "2025-04-13" ✓，只取日期那一段）。',
    '  **报告上找不到这一行就留空字符串 ""** ✓ —— **绝对不许填"今天"** ✗：',
    '  今天是**你读这张图的日期**，不是从报告上读到的，填进去就是编 ✗',
    '  （老板实测：低清图那一次 testedAt 被填成了上传当天 ✗）。宁可留空让家长自己补 ✓。',
    '· notes 只写报告上有、家长真的需要知道的补充（例如"建议 3 个月后复查"）；没有就留空。',
    '· **看不清才说**：数值或结论被手指、印章、反光挡住、真读不出来时，',
    '  在 warnings 里**点名说清是哪一项**（例如"狂犬抗体那一行的数值被印章压住"）；',
    '  ⚠️ 报告**本来就没写结论**的，留空填 UNKNOWN 就行，**不要写"未显示""未读到"**',
    '  （见上面严格规则第 7 条）。',
    '· ⚠️ 这张纸**明显不是抗体检测报告**（身份证、人脸、风景、狗粮包装、疫苗本、',
    '  别的化验单等）→ documentType 填 "NOT_MEDICAL"，drafts 留空数组，',
    '  并在 warnings 里说清这张是什么（例如"这是一张疫苗本内页，不是抗体检测报告"）。',
    '',
    '输出 JSON 结构（**只有一条**，一份报告一项）：',
    '{',
    '  "drafts": [',
    '    { "testedAt": "2026-03-12", "targets": ["CORE"], "result": "UNKNOWN",',
    '      "coreOutcome": "PARTIAL_OR_UNKNOWN",',
    '      "antigenDetails": { "cdv": { "result": "UNKNOWN", "value": "1:80" }, "cpv": { "result": "UNKNOWN", "value": "1:160" }, "cav": { "result": "UNKNOWN", "value": "1:40" } },',
    '      "value": "1:80", "unit": "滴度", "notes": "" }',
    '  ],',
    '  "warnings": []',
    '}',
  ].join('\n'),

  // ALLERGY_REPORT：沿用此前那套（线上已在跑），只把输出扩成 drafts 形状
  ALLERGY_REPORT: [
    '本类型的额外规则：',
    '· 过敏原要归一成常见食物名（例如「鸡胸肉」「鸡肉提取物」都写作「鸡肉」）；',
    '  若文字里是"对 XX 过敏/不耐受/过敏原阳性"这类表述，XX 即为过敏原。',
    '· 报告里若写明"未见异常""阴性""无过敏"，则 drafts 返回空数组，',
    '  并把这一点写进 warnings，不要编造过敏原。',
    // ── 2026-10-04 第五期新增：多读两样**报告上写着的事实** ──
    //   ① 检测方式（血清 / 皮内试验 / 排除性饮食试验 / 没写）
    //   ② 每一项的结论等级（阳性 / 弱阳性 / 疑似 / 阴性 / 没写）
    //
    // 为什么要读等级：老板第 1 条要的是"报告里**有哪些需要注意的、
    // 可疑的**过敏原食物"。只读出食物名的话，报告上写的"弱阳性"
    // 就丢了 —— 而顾客真正需要区分的就是这个。
    //
    // ⚠️ 边界不变：**只照抄报告上写的字**，不做任何医学判断。
    // COMMON_RULES 明令不得判断疾病名称、严重程度、过敏类型。
    // "阳性"不是系统算出来的结论，是报告上印着的字。
    //
    // ── 2026-10-05 第十一期：老板拿真实报告（中农董军实验室）问出来的三个问题 ──
    //   ① 报告上明明有「过敏原结果判定」那一段（逐条写着阴性/阳性/强阳性），
    //      线上却整份读成 UNKNOWN。两个原因：判定区在数值表格**之外**，要专门去找；
    //      而且判定区里写的"强阳性"不在允许的五个值里，模型不敢映射就退成 UNKNOWN。
    //      → 明确写出"先找判定区"与"强阳性算 POSITIVE"。
    //   ② 报告里的"组胺（阳性对照）"是试剂对照，不是过敏原 —— 必须丢掉，
    //      否则会被当成一条真过敏记进档案（记进去就会被严格避开）。
    //   ③ 分组列（食物组 / 环境组）要照抄：食谱只关心吃进去的东西，
    //      粉尘螨、花粉这类环境项不该混进"这单不能用的食材"里。
    '★ 第一步：**先找报告上的「结果判定 / 结论 / 判读」那一段**。',
    '  这类报告常常在数值表格之外单独有一段判定区，逐条写着"阴性 / 阳性 / 弱阳性 / 强阳性"。',
    '  **每一条的 level 以那一段为准**；表格里只有数值（如 1.2 kU/L）或颜色条、色块**不算**写了结论，',
    '  判定区没提到的项目，level 填 UNKNOWN。数值大小一律不作为判断依据。',
    '· level **照抄报告上写的结论**，只能从这六个里选：',
    '  STRONG_POSITIVE 强阳性（报告写"强阳性""+++""++++"）/ POSITIVE 阳性（写"阳性""++"）/',
    '  WEAK_POSITIVE 弱阳性（写"弱阳性""±""+-"）/ SUSPECTED 疑似或可疑 /',
    '  NEGATIVE 阴性（写"阴性""－""-"）/ UNKNOWN 报告没写或看不清。',
    '  **强阳性与阳性必须分开**（2026-10-05 老板要求）：报告把它们分成两档，',
    '  家长最需要一眼看到的就是"强阳性"那几条。',
    '· **阴性的项目不要放进 drafts** —— 它们恰恰说明不过敏，放进去只会挡住真正要注意的那几项。',
    '  （整份报告都是阴性时才按上面那条返回空数组 + warnings。）',
    '· group 照抄报告上的分组，只能从这四个里选：',
    '  FOOD 食物组（肉、谷物、蛋奶、鱼虾、果蔬等吃进去的）/',
    '  ENVIRONMENT 环境组（尘螨、花粉、霉菌、皮屑、昆虫等吸入或接触的；',
    '  有的报告写作"吸入组""接触组"）/ OTHER 报告上另有分组名 / UNKNOWN 报告没写分组。',
    '  **只许照抄**：报告上写了分组列或分组小节就照抄，没写就填 UNKNOWN，不要自己分类。',
    '· **"组胺""阳性对照""阴性对照"这类对照项不是过敏原，一律不要放进 drafts。**',
    '· hasVerdict 只答一件事：**这一张图上有没有**「结果判定 / 结论 / 判读」那一段。',
    '  有 → true；没有 → false。**没有判定区时，所有 level 一律填 UNKNOWN** ——',
    '  多页报告常常只在最后一页写判定，前面几页只有数值和颜色条；',
    '  颜色条不是报告写的结论，照它猜会把"弱阳性"当成"阳性"（2026-10-05 生产实测踩到）。',
    '· testMethod 照抄报告上写的检测方式，只能从这五个里选：',
    '  SERUM 血清或 IgE 检测 / INTRADERMAL 皮内试验 / ELIMINATION 排除性饮食试验 /',
    '  OTHER 其它 / UNKNOWN 没写或看不清。不要根据常识猜。',
    '· testDate 只填报告上写明的采样或报告日期，看不清就留空字符串。',
    '· medicalConditions 照抄报告里提到的既往病症名称，不做判断。',
    '',
    '输出 JSON 结构：',
    '{',
    '  "drafts": [',
    '    { "allergen": "鸡肉", "level": "POSITIVE", "group": "FOOD", "notes": "" },',
    '    { "allergen": "小麦", "level": "WEAK_POSITIVE", "group": "FOOD", "notes": "报告标注为弱阳性" },',
    '    { "allergen": "粉尘螨", "level": "POSITIVE", "group": "ENVIRONMENT", "notes": "" }',
    '  ],',
    '  "hasVerdict": true,',
    '  "testMethod": "SERUM",',
    '  "testDate": "2026-03-12",',
    '  "institution": "",',
    '  "medicalConditions": ["胰腺炎"],',
    '  "warnings": ["报告中未注明检测方法"]',
    '}',
  ].join('\n'),

  GENETIC_REPORT: [
    '本类型的额外规则：这是一份**犬基因检测报告 / 遗传病与药物敏感基因筛查报告**（如 MDR1 多药耐药基因、DM 退行性脊髓病、vWD 凝血因子基因、PRA 视网膜萎缩等）。',
    '· **只照抄报告明确印出的检测基因、基因型与结果结论，绝对不得自行医学诊断或补充未写的用药建议**。',
    '· checkupDate 照抄报告采样或检测日期（YYYY-MM-DD）；hospitalName 照抄检测机构或送检医院名称；patientName 照抄动物名。',
    '· findings 汇总报告写明的检测结论（如「MDR1 基因纯合突变（-/-），DM 基因正常」）；recommendations 照抄报告上的用药/饲养提示原文（没写就留空）。',
    '· geneticItems 数组逐项照抄：',
    '  - gene：基因缩写或短名（如 "MDR1"、"DM"、"vWD1"）',
    '  - label：基因中文或完整名（如 "多药耐药基因(MDR1)"）',
    '  - outcome：只能从三个里选：HIGH_RISK（报告标明纯合突变 / 患病高危 / 药物高敏阳性）/ CARRIER（报告标明杂合携带）/ CLEAR（报告标明正常 / 未携带 / 野生型 / 阴性）',
    '  - rawResult：报告原始基因型或结论字样（如 "纯合突变 (-/-)"）',
    '  - safetyAlert：仅当报告原文明确写出禁用/慎用药物或麻醉风险提示时原样照抄，没写则留空 ""',
    '',
    '输出 JSON 结构：',
    '{',
    '  "drafts": [',
    '    { "checkupDate": "2026-11-20", "hospitalName": "基因检测中心", "patientName": "面包",',
    '      "findings": "MDR1 基因纯合突变", "recommendations": "慎用伊维菌素等药物", "notes": "",',
    '      "geneticItems": [',
    '        { "gene": "MDR1", "label": "多药耐药基因(MDR1)", "outcome": "HIGH_RISK", "rawResult": "纯合突变(-/-)", "safetyAlert": "禁用或慎用伊维菌素等药物" }',
    '      ] }',
    '  ],',
    '  "warnings": []',
    '}',
  ].join('\n'),
};

/** 各类型提示词的开场白 —— 同样与原实现逐字一致 */
const TYPE_PROMPT_INTROS: Record<HealthDocumentType, string> = {
  VACCINE_BOOK:
    '你是一名宠物助理，负责把「狗狗疫苗本 / 免疫记录」的照片识别文字整理成接种记录。',
  CHECKUP_REPORT:
    '你是一名宠物助理，负责把「狗狗体检报告」的识别文字整理成一条体检记录。',
  MEDICAL_RECORD:
    '你是一名宠物助理，负责把「狗狗病历 / 就诊记录」的识别文字整理成一条就诊记录。',
  ALLERGY_REPORT:
    '你是一名宠物营养助理，负责把「狗狗过敏原检测报告」的识别文字整理成结构化信息。',
  // 2026-10-19：抗体检测报告（一份报告一项，只有一条记录）
  ANTIBODY_REPORT:
    '你是一名宠物助理，负责把「狗狗抗体检测报告 / 抗体滴度报告」的识别文字整理成一条抗体检测记录。',
  GENETIC_REPORT:
    '你是一名宠物助理，负责把「狗狗基因检测报告 / 遗传病与药物敏感基因筛查报告」的识别文字整理成一条基因检查记录。',
};

/**
 * 「让模型直接看图」版的开场白（2026-10-01）。
 *
 * 为什么需要单独一份：原开场白写的是"把**识别文字**整理成…"（先 OCR 再整理），
 * 而这条路是**把照片直接交给视觉模型**，得明确告诉它"自己看图、自己读字"。
 * 铁律（COMMON_RULES）与四类字段结构（TYPE_PROMPT_BODIES）**原样复用** ——
 * 两条路抽出来的字段名因此完全一致。
 */
const TYPE_PROMPT_IMAGE_INTROS: Record<HealthDocumentType, string> = {
  VACCINE_BOOK:
    '你是一名宠物助理。用户会给你一张「狗狗疫苗本 / 免疫记录」的照片，请自己看图读出内容，整理成接种记录。',
  CHECKUP_REPORT:
    '你是一名宠物助理。用户会给你一张「狗狗体检报告」的照片，请自己看图读出内容，整理成一条体检记录。',
  MEDICAL_RECORD:
    '你是一名宠物助理。用户会给你一张「狗狗病历 / 就诊记录」的照片，请自己看图读出内容，整理成一条就诊记录。',
  ALLERGY_REPORT:
    '你是一名宠物营养助理。用户会给你一张「狗狗过敏原检测报告」的照片，请自己看图读出内容，整理成结构化信息。',
  // 2026-10-19：抗体检测报告 —— 让模型自己看图，字段结构与文本版共用同一份常量
  ANTIBODY_REPORT:
    '你是一名宠物助理。用户会给你一张「狗狗抗体检测报告 / 抗体滴度报告」的照片，请自己看图读出内容，整理成一条抗体检测记录。',
  GENETIC_REPORT:
    '你是一名宠物助理。用户会给你一张「狗狗基因检测报告 / 遗传病与药物敏感基因筛查报告」的照片，请自己看图读出内容，整理成一条基因检查记录。',
};

/**
 * 自动判断（2026-10-01）：不预设类型，交给模型自己判断。
 *
 * 四套字段结构整段嵌进去（见 TYPE_PROMPT_BODIES），模型判断出类型后
 * 照着对应那套填，字段名与显式指定时完全一致。
 */
function buildAutoSystemPrompt(): string {
  const typeSections: string[] = [];
  for (const type of HEALTH_DOCUMENT_TYPES) {
    typeSections.push(`【${type}】`, TYPE_PROMPT_BODIES[type], '');
  }

  return [
    '你是一名宠物助理，负责识别主人拍摄的狗狗健康文档照片。',
    '',
    '第一步：自动判断这份文档属于下面几类中的哪一类，documentType 只能填下面列出的英文值之一：',
    '· MEDICAL_RECORD —— 病历 / 就诊记录 / 处方笺',
    '· CHECKUP_REPORT —— 体检报告 / 化验单',
    '· VACCINE_BOOK —— 疫苗本 / 免疫记录',
    '· ALLERGY_REPORT —— 过敏原检测报告',
    '· GENETIC_REPORT —— 犬基因检测报告 / 遗传病筛查 / 药物敏感基因（如 MDR1、DM、vWD、PRA 等基因型检测）',
    // 2026-10-19：第五类（照 VACCINE_BOOK 那条的写法加）。
    // ⚠️ 抗体报告最容易被认成疫苗本或普通化验单，所以这里点名两者的区别：
    //    疫苗本记的是"哪天打了什么苗"，抗体报告记的是"测出来有没有抗体"。
    '· ANTIBODY_REPORT —— 犬抗体检测报告 / 抗体滴度：纸上写着"抗体检测""抗体滴度"',
    '  "免疫抗体检测""犬瘟细小腺病毒抗体""狂犬抗体"这类字样。**它不是疫苗本**：',
    '  疫苗本记的是"哪天打了什么苗"（有疫苗标签/接种日期/签章），',
    '  抗体报告记的是"测出来有没有抗体"（有数值或合格/不合格的判定）；',
    '  也不是普通化验单（化验单查的是血常规、生化这些指标）。',
    '· IMAGING —— 影像资料：X 光片、B 超/超声图像、CT 等**只有图像、没有可抄文字**的检查片；',
    '  这类**属于**宠物医疗资料（不要判成 NOT_MEDICAL）：照抄片子上的检查日期，',
    '  检查部位/项目写进 notes（例如"骨盆正位""脊柱侧位"），**不要解读影像内容、不要写诊断**。',
    '· NOT_MEDICAL —— 不是宠物的医疗资料：身份证/证件、人脸或自拍、风景、人的病历或处方、',
    '  宠物用品或狗粮包装、与健康无关的照片等',
    '只有确实是狗狗医疗资料时才从那几类里挑一个。**拿不准就别硬猜**：',
    '判断不了、或者看起来不是宠物的医疗资料，一律填 NOT_MEDICAL，drafts 留空数组。',
    '',
    '第二步：按判断出的类型输出 drafts —— 字段名必须与该类型下面给出的结构完全一致。',
    '疫苗本一次读出多条接种记录就输出多条，其余类型只输出一条；',
    '抗体检测报告**永远只输出一条**（一份报告一项，两项都测时按它那一套规则取 CORE）。',
    '',
    ...COMMON_RULES,
    '',
    '各类的字段结构（先按第一步定下 documentType，再照对应那套填 drafts；',
    '判成 IMAGING 时用 CHECKUP_REPORT 那套结构，只填日期/动物名/notes）：',
    '',
    ...typeSections,
    '输出 JSON 结构（documentType 必须是你判断出的那一个，不能填 AUTO）：',
    '{',
    '  "documentType": "CHECKUP_REPORT",',
    '  "drafts": [ …按该类型的字段结构填… ],',
    '  "warnings": []',
    '}',
  ].join('\n');
}

/**
 * 拼系统提示词。
 *
 * @param source 'ocr'（默认）= 线上原行为：先 OCR 出文字，再让模型整理；
 *               'image' = 视觉模型直接看图（2026-10-01 新增）。
 *               两者只有开场白不同，铁律与字段结构共用同一份常量。
 */
export function buildSystemPrompt(
  documentType: HealthDocumentTypeRequest,
  source: 'ocr' | 'image' = 'ocr',
): string {
  if (documentType === 'AUTO') {
    return buildAutoSystemPrompt();
  }

  const intro = source === 'image'
    ? TYPE_PROMPT_IMAGE_INTROS[documentType]
    : TYPE_PROMPT_INTROS[documentType];

  return [
    intro,
    '',
    ...COMMON_RULES,
    '',
    TYPE_PROMPT_BODIES[documentType],
  ].join('\n');
}

/** 日期归一化：只认 YYYY-MM-DD，其余一律丢空（不猜、不补） */
export function normalizeDraftDate(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const matched = text.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (!matched) return '';
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  if (year < 1990 || year > 2100) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizeDraftText(value: unknown, maxLength = 500): string {
  return String(value ?? '').trim().slice(0, maxLength);
}

const CHECKUP_FINDINGS_BOILERPLATE_RE =
  /无提示意义|无明显提示意义|无临床(?:提示)?意义|仅对本次(?:检测)?样本负责|本结果仅供(?:临床)?参考|检验结果仅供参考|以下结果仅供参考|参考范围如下/;
const CHECKUP_SINGLE_MARKER_NORMAL_RE =
  /^[A-Za-z][A-Za-z0-9._/-]{0,15}\s*[:：]\s*(?:无提示意义(?:或基本正常)?|无异常|基本正常|正常|阴性|未见异常|[-—]+)[\s;；。,.，]*$/;

export function sanitizeExtractedCheckupFindings(
  value: unknown,
  maxLength = 2000,
): string {
  const raw = normalizeDraftText(value, maxLength);
  if (!raw) return '';
  const kept = raw
    .split(/[\n\r]+/)
    .flatMap((line) => line.split(/[;；]+/))
    .map((segment) => segment.trim())
    .filter((segment) => {
      if (!segment) return false;
      if (CHECKUP_FINDINGS_BOILERPLATE_RE.test(segment)) return false;
      if (CHECKUP_SINGLE_MARKER_NORMAL_RE.test(segment)) return false;
      return true;
    });
  return kept.join('；').trim().slice(0, maxLength);
}

const CHECKUP_TYPES = new Set([
  'ROUTINE',
  'PRE_PURCHASE',
  'SENIOR_WELLNESS',
  'PRE_ANESTHESIA',
  'PRE_OP',
  'EMERGENCY',
  'FOLLOW_UP',
  'IMAGING',
  'ALLERGY',
  'GENETIC',
  'INFECTIOUS',
]);

/**
 * 把 AI 输出归一成"可以直接填进表单"的草稿。
 *
 * 两张安全网：
 *   · 日期一律走 normalizeDraftDate —— 认不出来就留空，宁可让顾客自己填
 *   · 未知字段一律丢弃 —— 每种类型只保留白名单里的键
 */
/**

/**
 * 这一条要不要**待核对**（技术方案 3.3，2026-10-15 收敛成三条纯代码判据）。
 *
 * 背景：疫苗接种影响狗狗安全，两个方向的后果不对称 ——
 *   · 错算成"没打" → 多提醒一次 ✓
 *   · 错算成"打了" → **狗真的漏打** ✗✗（狂犬还是法定强制免疫）
 * 所以默认倒向安全：下面三种情况一律落 `productVerified: false`
 * （记录照旧显示在列表里，只是**不算进计划**，顾客点一下「我已对照本子核对」才算数）。
 *
 *   ① **狂犬一律要核对** —— 错认成"打过了"会让狗漏掉法定强制免疫
 *   ② **名称归类不出来** —— 界面要请顾客勾"含哪些疫苗"，勾完才算数
 *   ③ **日期可疑** —— 没读到日期、或读到的是**未来**的日期
 *
 * ⚠️ 原来的两条判据随字段一起删掉了（技术方案 3.3）：
 *    · "品牌对不上"（品牌不再抽取，`checkBrandConsistency` 已删）
 *    · "复核读到不一样的字"（整个"再看一眼图"的复核链路已删）
 */
export function resolveVaccineVerification(input: {
  vaccineName: string;
  kinds: string[];
  vaccinationDate: string;
}): { productVerified: boolean } {
  const kinds = Array.isArray(input.kinds) ? input.kinds : [];

  // ① 狂犬一律要核对
  if (kinds.includes('rabies')) {
    return { productVerified: false };
  }

  // ② 名称归类不出来 → 请顾客勾"含哪些疫苗"
  if (kinds.length === 0) {
    return { productVerified: false };
  }

  // ③ 日期可疑：没读到 / 读到了但落在未来
  const dateText = String(input.vaccinationDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
    return { productVerified: false };
  }
  const date = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return { productVerified: false };
  }
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  if (date.getTime() > endOfToday.getTime()) {
    return { productVerified: false };
  }

  return { productVerified: true };
}

/**
 * 同一页里"同一支苗 + 同一个日期"只留一条（2026-10-09 老板实测）。
 *
 * 老板："21 号图片中，最后一针狂犬被识别成了两个狂犬，我猜测其中最后一个日期
 * 是被涂抹掉的，但是也被识别出来了。但是疫苗的标签只有一张。"
 * —— 一支标签只能对应一条接种记录 ✓，重复的那条会把"打了几针"算多 ✗。
 *
 * 只在**产品名与日期都非空且完全相同**时才去重 ✓（宁可漏去重，不可误删真记录 ✗）。
 */
/**
 * 名字**读残了**的行不要输出（2026-10-09 老板实测）。
 *
 * 实测有一行只读出个「联」字 ✗ —— 这种名字既不可能入库、也会让顾客一脸问号 ✓。
 * 判据：去掉符号后短于 2 个字，或者只是"联 / 苗 / 疫苗"这类残词 ✓。
 * 丢掉的行会转成一句提示，顾客自己看得见少了哪一行 ✓（不静默丢弃 ✗）。
 */
const BROKEN_VACCINE_NAME_WORDS = new Set([
  // ⚠️ 只放"明显是半个词"的：老板实测有一行只读出个「联」字 ✗。
  // 2026-10-09 踩过的坑：一开始把「狂犬疫苗」也放进来 → 那是**正当写法** ✓
  // （18 号照片上就有一行手写「狂犬疫苗」），被误删了一整条真记录 ✗。
  '联', '苗', '疫苗', '注射', '接种',
]);

export function dropBrokenNameDrafts(
  drafts: Record<string, any>[],
  documentType?: HealthDocumentType,
): { drafts: Record<string, any>[]; removed: number } {
  // ⚠️ 只对**疫苗本**生效（2026-10-09 实测踩过：体检/过敏的草稿没有 vaccineName，
  //    一起判"名字太短"会把它们全丢掉 ✗）
  if (documentType && documentType !== 'VACCINE_BOOK') {
    return { drafts, removed: 0 };
  }
  const kept: Record<string, any>[] = [];
  let removed = 0;
  for (const draft of drafts) {
    const raw = String(draft?.vaccineName || '').trim();
    const compact = normalizeProductText(raw);
    if (compact.length < 2 || BROKEN_VACCINE_NAME_WORDS.has(raw)) {
      removed += 1;
      continue;
    }
    kept.push(draft);
  }
  return { drafts: kept, removed };
}

export function dedupeDrafts(
  drafts: Record<string, any>[],
): { drafts: Record<string, any>[]; removed: number } {
  const seen = new Set<string>();
  const kept: Record<string, any>[] = [];
  let removed = 0;
  for (const draft of drafts) {
    const name = normalizeProductText(String(draft?.vaccineName || ''));
    const date = String(draft?.vaccinationDate || '').slice(0, 10);
    if (!name || !date) {
      kept.push(draft);
      continue;
    }
    const key = `${name}|${date}`;
    if (seen.has(key)) {
      removed += 1;
      continue;
    }
    seen.add(key);
    kept.push(draft);
  }
  return { drafts: kept, removed };
}

/**
 * 抗体检测报告 · "检的是哪一项"（2026-10-19，第五类）。
 *
 * ⚠️ **单选**：一份报告只测一项（核心抗体与狂犬抗体通常是两张分开的报告／两次检测）。
 *
 * 认法分两步（与过敏等级那套同一个道理：模型不一定照我们的枚举回话）：
 *   ① 直接回 CORE / RABIES → 认；
 *   ② 回中文或缩写（"犬瘟细小腺病毒""狂犬抗体"）→ 按关键词认；
 *   ③ 都认不出来 → **空数组**（界面留空由家长自己选，不猜）。
 *
 * 一张纸上**两项都出现**时（实测会有报告把核心三项与狂犬印在同一页）：
 * **取与狂犬无关的那一项（CORE 优先）** —— 老板定的口径 ——
 * 并把 ambiguous 交给调用方补一句提示：一次只录一项，另一项请单独再传一次。
 */
const ANTIBODY_TARGET_ALIASES: Record<string, AntibodyTarget> = {
  CORE: 'CORE',
  核心: 'CORE',
  核心抗体: 'CORE',
  犬瘟: 'CORE',
  犬瘟热: 'CORE',
  细小: 'CORE',
  犬细小: 'CORE',
  腺病毒: 'CORE',
  犬瘟细小腺病毒: 'CORE',
  CDV: 'CORE',
  CPV: 'CORE',
  CAV: 'CORE',
  RABIES: 'RABIES',
  狂犬: 'RABIES',
  狂犬病: 'RABIES',
  狂犬抗体: 'RABIES',
  狂犬病毒: 'RABIES',
  RABV: 'RABIES',
  RV: 'RABIES',
};

/** 长句里认关键词（模型常把整行项目名抄进来，例如"犬瘟抗体滴度"） */
const ANTIBODY_CORE_PATTERN = /犬瘟|细小|腺病毒|核心|CDV|CPV|CAV/i;
const ANTIBODY_RABIES_PATTERN = /狂犬|RABIES|RABV/i;

export function resolveAntibodyTargets(value: unknown): {
  targets: AntibodyTarget[];
  /** 一张纸上核心与狂犬都有 → 已按 CORE 优先收敛，调用方要补一句提示 */
  ambiguous: boolean;
} {
  const items = (Array.isArray(value) ? value : [value]).filter(
    (item) => String(item ?? '').trim().length > 0,
  );

  let sawCore = false;
  let sawRabies = false;

  for (const item of items) {
    const text = String(item ?? '').trim();
    const exact = ANTIBODY_TARGET_ALIASES[text.toUpperCase()];
    if (exact === 'CORE') {
      sawCore = true;
      continue;
    }
    if (exact === 'RABIES') {
      sawRabies = true;
      continue;
    }

    // 一行里也可能同时出现两项（"犬瘟细小腺病毒 / 狂犬"）：两个标记都记下来，
    // 下面统一按"CORE 优先"收敛，并让家长知道另一项要单独再传一次。
    if (ANTIBODY_CORE_PATTERN.test(text)) sawCore = true;
    if (ANTIBODY_RABIES_PATTERN.test(text)) sawRabies = true;
  }

  // ⚠️ 这两个 return 的顺序**就是口径**：CORE 优先（"取与狂犬无关的那一项"）
  if (sawCore) return { targets: ['CORE'], ambiguous: sawRabies };
  if (sawRabies) return { targets: ['RABIES'], ambiguous: false };
  return { targets: [], ambiguous: false };
}

/**
 * 模型把"检的是哪一项"放在哪个字段名里都认（2026-10-19）。
 *
 * 提示词要求放在 `drafts[0].targets`，但这一项本来就是**单选**，
 * 模型很可能顺手写成单数 `target`；认不出字段名就整条丢数据，
 * 代价比多认几个别名大得多（与过敏那条"模型走旧形状也要接住"同一个道理）。
 */
function readAntibodyTargetsFrom(item: any): unknown {
  if (!item || typeof item !== 'object') return undefined;
  return (
    item.targets ?? item.target ?? item.testItem ?? item.testItems ?? undefined
  );
}

/**
 * 从整个模型回复里取"检的是哪一项"的原始写法（drafts[0] 优先，最外层 targets 兜底）。
 *
 * `normalizeDrafts` 与"两项都有"那句提示共用这一个入口 ——
 * 两处各判一次的话，迟早会出现"草稿取了 CORE、提示却没补"或者反过来。
 */
export function readAntibodyTargetsSource(parsed: Record<string, unknown>): unknown {
  const drafts = Array.isArray(parsed?.drafts) ? parsed.drafts : [];
  const fromDraft = readAntibodyTargetsFrom(drafts[0]);
  if (
    fromDraft !== undefined &&
    fromDraft !== null &&
    String(fromDraft).trim() !== ''
  ) {
    return fromDraft;
  }
  return readAntibodyTargetsFrom(parsed);
}

/**
 * 抗体检测报告的结论（2026-10-19，第五类）。
 *
 * ⚠️ **只认报告上写的字，绝不按数值判**（老板定的：我们不设阈值）——
 * 报告只有数值（"1:80"）时这里必须落到 UNKNOWN，合格与否交给报告或兽医。
 * 提示词要求回 PASS / FAIL / UNKNOWN，但模型常常照抄报告上的中文，所以中英文都认。
 */
const ANTIBODY_RESULT_ALIASES: Record<string, AntibodyResult> = {
  PASS: 'PASS',
  POSITIVE: 'PASS',
  阳性: 'PASS',
  合格: 'PASS',
  达标: 'PASS',
  达到标准: 'PASS',
  有保护力: 'PASS',
  有抗体: 'PASS',
  FAIL: 'FAIL',
  NEGATIVE: 'FAIL',
  阴性: 'FAIL',
  不合格: 'FAIL',
  未达标: 'FAIL',
  无保护力: 'FAIL',
  无抗体: 'FAIL',
};

export function resolveAntibodyResult(value: unknown): AntibodyResult {
  const raw = String(value ?? '').trim();
  if (!raw) return 'UNKNOWN';

  const exact = ANTIBODY_RESULT_ALIASES[raw.toUpperCase()];
  if (exact) return exact;

  // 长句（"抗体合格，有保护力"）按关键词认。
  // ⚠️ **先判不合格**："不合格"里含"合格"，顺序反了会把不合格读成合格 ——
  //    这是这个模块里最危险的一类错（家长会以为狗有保护力）。
  if (/不合格|未达标|没达标|无保护力|无抗体|阴性/.test(raw)) return 'FAIL';
  if (/合格|达标|有保护力|有抗体|阳性/.test(raw)) return 'PASS';

  return 'UNKNOWN';
}

/**
 * 「报告上真的写了结论」的字眼（2026-10-19 老板拿真报告实测之后加的**出口兜底**）。
 *
 * ⚠️ 为什么提示词写死了还要有这一道：**提示词不等于保证**。
 * 老板用一张真实的《荧光免疫检测报告单》测了两次，两次都把 result 填成 PASS ——
 * 那张纸上通篇只有数值 + 一条分级条（S1~S6），一个"合格 / 阳性"的字都没有。
 * 按我们定的硬规矩：**报告没写结论 → UNKNOWN**（我们不设阈值、不替兽医判读）。
 * 判错的代价是家长以为狗有保护力、实际没有，与"疫苗记录宁可多提醒一次"的安全方向
 * 正好相反 —— 所以出口必须再拦一道，不能只靠提示词。
 *
 * 判据只有一条：**模型回的原始草稿 + OCR 原文里，能不能找到结论字眼**。
 * 找不到就把 PASS / FAIL 降级成 UNKNOWN，并给家长一句能懂的话。
 *
 * ⚠️ 三个"不许"：
 *   · 只对**抗体检测报告**生效 —— 其余四类一个字都不动；
 *   · 不许把**数值本身**当结论（"1234.47""S3"都不算），也不认 PASS / FAIL 这两个
 *     我们自己的枚举名：它们是**模型的判断**，不是报告上的字（认了这道兜底就废了）；
 *   · **不许反过来过度**：报告真的写了"合格 / 有保护力"时，原文里必然有这些字，
 *     这时保持 PASS / FAIL 不动（别把好东西也降级）。
 *
 * 中英文都认（大小写不敏感）：模型可能照抄报告上的中文，也可能回英文原词。
 * ⚠️ "不合格 = 不 + 合格"这种**否定式放在前面**，与 resolveAntibodyResult 里
 *    那条"先判不合格"的规矩保持一致（这道兜底只判"有没有结论字眼"，
 *    方向仍然由 resolveAntibodyResult 定，但两处的词表不该长得不一样）。
 * ⚠️ 英文那边"not protected"里含 protected，所以 protected 一项就覆盖了它的否定式。
 */
const ANTIBODY_VERDICT_WORD_PATTERN =
  /不合格|合格|未达标|没达标|达标|无保护力|有保护力|阴性|阳性|protected|positive|negative/i;

/** 结论没写在报告上时给家长的话（出口兜底用，与提示词里那条口径同一句话） */
export const ANTIBODY_NO_VERDICT_WARNING =
  '报告上没有写合格与否的结论，已按"未判读"记录；是否合格请让兽医判读。';

/**
 * 拼出"能用来判断结论的原文"：
 *   ① 模型回的**原始**草稿（drafts[0] 那一份原始值，不是归一化之后的草稿）——
 *      视觉直读那条路拿不到 OCR 文本，模型回的原文就是**唯一**的证据，
 *      所以这一份必须算进去（否则报告上写了"合格"、模型照抄回来的也会被误降级 ✗）；
 *   ② OCR 原文（有就一起看；PDF / Word 那条路抽出来的文字也在里面）。
 */
export function collectAntibodyVerdictSource(
  rawDraft: unknown,
  ocrText?: unknown,
): string {
  let rawJson = '';
  if (rawDraft !== undefined && rawDraft !== null) {
    if (typeof rawDraft === 'string') {
      rawJson = rawDraft;
    } else {
      try {
        const serialized = JSON.stringify(rawDraft);
        rawJson = typeof serialized === 'string' ? serialized : '';
      } catch {
        // JSON.parse 出来的东西不会有循环引用；真出意外就退化成"没有原文"，
        // 方向仍然是保守的（降级成 UNKNOWN），不会把可疑的 PASS 放过去
        rawJson = '';
      }
    }
  }

  return `${rawJson}\n${String(ocrText ?? '')}`;
}

/**
 * 出口兜底：**结论必须来自报告**（判据见上面 ANTIBODY_VERDICT_WORD_PATTERN）。
 *
 * PASS / FAIL 却在原文里找不到任何结论字眼 → 一律降级 UNKNOWN；
 * 原文里找得到结论字眼 → **原样放行**（别把报告真写了的结论也降级）。
 */
export function guardAntibodyResultByReportText(input: {
  /** 归一化之后的结论（`drafts[0].result`；草稿还没产出时可能没有） */
  result?: unknown;
  rawDraft?: unknown;
  ocrText?: unknown;
}): { result: AntibodyResult; downgraded: boolean } {
  const result = resolveAntibodyResult(input.result);
  if (result === 'UNKNOWN') {
    // 本来就没判合格/不合格 —— 没有什么要拦的
    return { result: 'UNKNOWN', downgraded: false };
  }

  const source = collectAntibodyVerdictSource(input.rawDraft, input.ocrText);
  if (ANTIBODY_VERDICT_WORD_PATTERN.test(source)) {
    return { result, downgraded: false };
  }

  return { result: 'UNKNOWN', downgraded: true };
}

export function normalizeDrafts(
  documentType: HealthDocumentType,
  parsed: Record<string, unknown>,
): Record<string, any>[] {
  const raw = Array.isArray(parsed.drafts) ? parsed.drafts : [];

  if (documentType === 'VACCINE_BOOK') {
    return (
      raw
        .map((item: any) => {
          const vaccineName = normalizeDraftText(item?.vaccineName, 100);
          /**
           * 库里认得出的话，把**规范名**一起带上（2026-10-06）。
           *
           * 老板实测：瓶签写「卫佳® Vanguard® Plus 5/CV-L」，
           * 库里叫「卫佳捌」（别名 vanguard plus 5-cvl）。
           * 分类早就认对了（core + lepto，正是卫佳捌的成分），
           * 但界面上那一行显示的还是瓶签原文，顾客看不出系统认为这是哪一支。
           * 这里把规范名一并下发，界面就有了"命名"的依据。
           * 认不出来的给空串 —— 界面照旧显示顾客写的那串字，绝不硬塞。
           */
          const matchedProduct = findProductByText(vaccineName);
          /**
           * 归类以**成分**为唯一事实（2026-10-30 · 四块地基 #3）。
           *
           *   ① 产品库认得出 → 用它的真实成分；
           *      产品库没有、但名字是单一病种（"细小单苗"）→ 推断一个成分；
           *   ② 有成分 → kindsOfComponents（单苗 → other，绝不 core）；
           *   ③ 没成分 → 名字只保留狂犬/钩端/可选苗；联苗（六联等）不猜 core，
           *      空数组交回界面，请顾客补勾。
           *
           * AI 在这条路上只负责一件事：把本子上的名字照抄准确。
           */
          const components = matchedProduct
            ? [...matchedProduct.components]
            : inferSingleAntigenComponents(vaccineName);
          const kinds =
            components.length > 0
              ? kindsOfComponents({
                  components,
                  earlySeries: matchedProduct?.earlySeries,
                })
              : classifyVaccineKinds(vaccineName);
          return {
            vaccineName,
            productName: matchedProduct ? matchedProduct.name : '',
            kinds,
            /**
             * 名字**没读全**时的候选（2026-10-06 老板要求"认不准就诚实说"）。
             *
             * 老板："并不完全保证能识别出卫佳8，有可能它还是识别出卫佳，
             * 并没有识别出8这个字。如果不能完全有把握的识别出来，
             * 能不能诚实的告诉用户呢？"
             * 认全了就给空数组（没什么要提醒的）；只读到前半截时，
             * 把"可能是这几支"如实交给界面，由顾客对着瓶子核对。
             */
            nameSuggestions: matchedProduct
              ? []
              : suggestProductsForPartialName(vaccineName)
                  .slice(0, 4)
                  .map((product) => product.name),
            /**
             * 这支苗含哪些病种（2026-10-06）—— 界面拿它回填"病种"，
             * 顾客看到的、以后改的也都是病种。
             */
            components,
            vaccinationDate: normalizeDraftDate(item?.vaccinationDate),
            // ⚠️ `nextDueDate` 整个不用了（老板 2026-10-15 定）：不识别、不显示、
            // 不提交、不参与计划、不报冲突 —— 所以这里也不再有这个字段。
            notes: normalizeDraftText(item?.notes, 200),
            ...resolveVaccineVerification({
              vaccineName,
              kinds,
              vaccinationDate: normalizeDraftDate(item?.vaccinationDate),
            }),
          };
        })
        // 没有疫苗名的记录没有意义，丢掉
        .filter((draft) => draft.vaccineName)
        .slice(0, 20)
    );
  }

  if (documentType === 'CHECKUP_REPORT') {
    const warnings = normalizeWarnings(parsed?.warnings);
    return raw
      .map((item: any) => {
        const type = String(item?.checkupType || '').trim().toUpperCase();
        const rawLabText = normalizeDraftText(item?.labValues, 24000);
        const labItems = evaluateLabDoubts(
          dedupeStructuredLabItems(
            normalizeStructuredLabItems(item?.labItems, rawLabText),
          ),
          warnings,
        );
        const labValues =
          rawLabText || formatStructuredLabItemsToText(labItems);
        const notes = normalizeDraftText(item?.notes, 2000);
        return {
          checkupDate: normalizeDraftDate(item?.checkupDate),
          checkupType: CHECKUP_TYPES.has(type) ? type : '',
          findings: sanitizeExtractedCheckupFindings(item?.findings, 2000),
          labValues: normalizeDraftText(labValues, 24000),
          labItems,
          hospitalName: normalizeDraftText(item?.hospitalName, 120),
          patientName: normalizeDraftText(item?.patientName, 40),
          recommendations: normalizeDraftText(item?.recommendations, 2000),
          followUpDate: normalizeDraftDate(item?.followUpDate),
          notes,
          attachments: [],
        };
      })
      // 零漏页：不设日期的纯化验页 / 影像说明 / 样本异常说明均可保留（排除纯占位词）
      .filter((draft) => {
        const hasRealNote =
          Boolean(draft.notes) &&
          !/^(?:看不清|模糊|无|不详|未见)$/.test(draft.notes.trim());
        return Boolean(
          draft.checkupDate ||
            draft.findings ||
            draft.recommendations ||
            draft.followUpDate ||
            draft.labValues ||
            draft.labItems.length > 0 ||
            draft.hospitalName ||
            hasRealNote,
        );
      })
      .slice(0, 1);
  }

  if (documentType === 'MEDICAL_RECORD') {
    const warnings = normalizeWarnings(parsed?.warnings);
    return raw
      .map((item: any) => {
        const rawLabText = normalizeDraftText(item?.labValues, 24000);
        const labItems = evaluateLabDoubts(
          dedupeStructuredLabItems(
            normalizeStructuredLabItems(item?.labItems, rawLabText),
          ),
          warnings,
        );
        const labValues =
          rawLabText || formatStructuredLabItemsToText(labItems);
        const notes = normalizeDraftText(item?.notes, 2000);
        const rawStatus = String(item?.status || '').trim().toUpperCase();
        const status =
          rawStatus === 'CHRONIC' || rawStatus === 'RECOVERED'
            ? rawStatus
            : 'TREATING';
        const visitDate = normalizeDraftDate(item?.visitDate);
        const rawMedNames = Array.isArray(item?.medications)
          ? item.medications
              .map((name: unknown) => normalizeDraftText(name, 80))
              .filter(Boolean)
              .slice(0, 20)
          : [];
        const medicationItems = normalizeStructuredMedicationItems(
          item?.medicationItems,
          rawMedNames,
          visitDate || undefined,
        ).slice(0, 20);
        const medications = deriveMedicationNames(medicationItems, rawMedNames);
        return {
          visitDate,
          chiefComplaint: normalizeDraftText(item?.chiefComplaint, 1500),
          diagnosis: normalizeDraftText(item?.diagnosis, 1500),
          treatment: normalizeDraftText(item?.treatment, 2500),
          exams: normalizeDraftText(item?.exams, 2000),
          vitals: normalizeDraftText(item?.vitals, 1000),
          medications,
          medicationItems,
          labValues: normalizeDraftText(labValues, 24000),
          labItems,
          followUpDate: normalizeDraftDate(item?.followUpDate),
          hospitalName: normalizeDraftText(item?.hospitalName, 120),
          notes,
          patientName: normalizeDraftText(item?.patientName, 40),
          status,
          attachments: [],
        };
      })
      // 零漏页：纯化验单页 / 影像检查页 / 处置页均保留（仅过滤纯粹"看不清"的空壳）
      .filter((draft) => {
        const hasRealNote =
          Boolean(draft.notes) &&
          !/^(?:看不清|模糊|无|不详|未见)$/.test(draft.notes.trim());
        return Boolean(
          draft.visitDate ||
            draft.diagnosis ||
            draft.chiefComplaint ||
            draft.treatment ||
            draft.exams ||
            draft.vitals ||
            draft.medications.length > 0 ||
            draft.labValues ||
            draft.labItems.length > 0 ||
            draft.hospitalName ||
            draft.followUpDate ||
            hasRealNote,
        );
      })
      .slice(0, 1);
  }

  // ANTIBODY_REPORT（2026-10-19，第五类）：**一份报告只有一条**，字段就按抗体记录那张表。
  //
  // 出口这一层的两条硬口径：
  //   · targets **只留一项** —— 两项都有时按 CORE 优先收敛（提示由 extractFromReport 补）
  //   · result **只认报告写的结论** —— 这里唯一不看的就是 value：
  //     报告只有数值时绝不允许被"顺推"成 PASS（我们不设阈值，老板定的）
    if (documentType === 'GENETIC_REPORT') {
      return raw
        .map((item: any) => {
          const rawGenes = Array.isArray(item?.geneticItems)
            ? item.geneticItems
            : Array.isArray((item?.specialMeta as any)?.items)
              ? (item.specialMeta as any).items
              : [];
          const geneticItems = rawGenes
            .map((g: any) => {
              const gene = normalizeDraftText(g?.gene || g?.name, 40);
              const label = normalizeDraftText(g?.label || gene, 80);
              if (!gene && !label) return null;
              const rawOutcome = String(g?.outcome || '').trim().toUpperCase();
              const outcome: 'HIGH_RISK' | 'CARRIER' | 'CLEAR' =
                rawOutcome === 'HIGH_RISK' || /纯合突变|高危|患病|阳性/.test(String(g?.rawResult || ''))
                  ? 'HIGH_RISK'
                  : rawOutcome === 'CARRIER' || /携带|杂合/.test(String(g?.rawResult || ''))
                    ? 'CARRIER'
                    : 'CLEAR';
              const rawResult = normalizeDraftText(g?.rawResult, 80);
              const safetyAlert = normalizeDraftText(g?.safetyAlert, 240);
              return {
                gene: gene || label,
                label: label || gene,
                outcome,
                ...(rawResult ? { rawResult } : {}),
                ...(safetyAlert ? { safetyAlert } : {}),
              };
            })
            .filter(Boolean)
            .slice(0, 40);

          const autoFindings =
            geneticItems.length > 0
              ? geneticItems
                  .map(
                    (g: any) =>
                      `${g.label}：${
                        g.rawResult ||
                        (g.outcome === 'HIGH_RISK'
                          ? '突变高危'
                          : g.outcome === 'CARRIER'
                            ? '携带'
                            : '正常')
                      }`,
                  )
                  .join('；')
              : '';
          const findings =
            normalizeDraftText(item?.findings, 2000) || autoFindings;
          return {
            checkupDate: normalizeDraftDate(item?.checkupDate),
            checkupType: 'GENETIC',
            findings,
            labValues: '',
            labItems: [],
            hospitalName: normalizeDraftText(item?.hospitalName, 120),
            patientName: normalizeDraftText(item?.patientName, 40),
            recommendations: normalizeDraftText(item?.recommendations, 2000),
            followUpDate: normalizeDraftDate(item?.followUpDate),
            notes: normalizeDraftText(item?.notes, 2000),
            specialMeta: {
              kind: 'GENETIC',
              items: geneticItems,
            },
            attachments: [],
          };
        })
        .filter(
          (draft: any) =>
            draft.checkupDate ||
            draft.findings ||
            draft.recommendations ||
            (draft.specialMeta?.items?.length || 0) > 0,
        )
        .slice(0, 1);
    }

  if (documentType === 'ANTIBODY_REPORT') {
    return raw
      .map((item: any) => {
        const targets = resolveAntibodyTargets(readAntibodyTargetsFrom(item)).targets;
        let result = resolveAntibodyResult(item?.result);
        const rawDetails =
          item?.antigenDetails && typeof item.antigenDetails === 'object'
            ? item.antigenDetails
            : null;
        const antigenDetails: Record<string, { result?: string; value?: string }> = {};
        if (rawDetails) {
          for (const key of ['cdv', 'cpv', 'cav'] as const) {
            const entry = rawDetails[key];
            if (!entry || typeof entry !== 'object') continue;
            const val = normalizeDraftText(entry.value, 40);
            const res = entry.result ? resolveAntibodyResult(entry.result) : undefined;
            if (val || res) {
              antigenDetails[key] = {
                ...(val ? { value: val } : {}),
                ...(res ? { result: res } : {}),
              };
            }
          }
        }
        const detailKeys = Object.keys(antigenDetails);
        const isCore = targets.includes('CORE');
        let coreOutcome: 'ALL_PASS' | 'ANY_FAIL' | 'PARTIAL_OR_UNKNOWN' | null = null;
        if (isCore) {
          const explicit = String(item?.coreOutcome || '').trim().toUpperCase();
          if (
            explicit === 'ALL_PASS' ||
            explicit === 'ANY_FAIL' ||
            explicit === 'PARTIAL_OR_UNKNOWN'
          ) {
            coreOutcome = explicit;
          } else if (detailKeys.length > 0 && detailKeys.length < 3) {
            const anyFail = detailKeys.some((k) => antigenDetails[k].result === 'FAIL');
            coreOutcome = anyFail ? 'ANY_FAIL' : 'PARTIAL_OR_UNKNOWN';
          } else if (result === 'FAIL') {
            coreOutcome = 'ANY_FAIL';
          } else if (result === 'PASS' && detailKeys.length === 3) {
            const allPass = (['cdv', 'cpv', 'cav'] as const).every(
              (k) => antigenDetails[k]?.result === 'PASS',
            );
            const anyFail = (['cdv', 'cpv', 'cav'] as const).some(
              (k) => antigenDetails[k]?.result === 'FAIL',
            );
            coreOutcome = anyFail ? 'ANY_FAIL' : allPass ? 'ALL_PASS' : 'PARTIAL_OR_UNKNOWN';
          } else if (result === 'UNKNOWN') {
            coreOutcome = 'PARTIAL_OR_UNKNOWN';
          }
          const rawTargetText = String(readAntibodyTargetsFrom(item) ?? '');
          const hasCdv = /犬瘟|CDV/i.test(rawTargetText);
          const hasCpv = /细小|CPV/i.test(rawTargetText);
          const hasCav = /腺病毒|肝炎|CAV|ICH/i.test(rawTargetText);
          const namedCount = [hasCdv, hasCpv, hasCav].filter(Boolean).length;
          // 少于 3 项的检测（只测 1~2 项）绝不允许判成核心三项全合格
          if (
            coreOutcome === 'ALL_PASS' &&
            ((namedCount > 0 && namedCount < 3) || (detailKeys.length > 0 && detailKeys.length < 3))
          ) {
            const anyFail = detailKeys.some((k) => antigenDetails[k].result === 'FAIL');
            coreOutcome = anyFail ? 'ANY_FAIL' : 'PARTIAL_OR_UNKNOWN';
          }
          if (coreOutcome === 'PARTIAL_OR_UNKNOWN') result = 'UNKNOWN';
          if (coreOutcome === 'ANY_FAIL') result = 'FAIL';
        }
        return {
          testedAt: normalizeDraftDate(item?.testedAt),
          targets,
          result,
          coreOutcome,
          ...(detailKeys.length > 0 ? { antigenDetails } : {}),
          value: normalizeDraftText(item?.value, 40),
          unit: normalizeDraftText(item?.unit, 20),
          notes: normalizeDraftText(item?.notes, 200),
        };
      })
      .filter((draft) => draft.testedAt || draft.targets.length > 0 || draft.value || draft.antigenDetails)
      .slice(0, 1);
  }

  // ALLERGY_REPORT：优先用 drafts；模型若仍按旧形状只返回 allergies，
  // 这里兜底接住 —— 提示词换了不代表模型一定照算，丢数据的代价太大。
  //
  // 2026-10-04 第五期：多带一个 level（结论等级）。
  // 模型没给就填 UNKNOWN —— **不猜**。猜错的代价是
  // "把弱阳性当成确诊"（少给顾客几个食谱）或反过来（漏掉一条真过敏），
  // 两个方向都不该由系统替顾客决定。
  //
  // ── 2026-10-05 第十二期：**按严重程度排序后再截断** ────────────
  // 老板实测：一份两页的报告，食物 + 环境共 50 多项，老代码 `slice(0, 30)`
  // 从尾巴上砍掉 20 多项 —— 而模型是按表格顺序输出的，**被砍掉的正好是
  // 最后那几项，也就是报告标了「阳性 / 强阳性」的花生、海带**。
  // 一份过敏报告最不能丢的就是最严重的那几条，所以：
  //   ① 上限抬高到 MAX_ALLERGY_DRAFTS（真实报告 50~100 项都放得下）
  //   ② 真要截断时，先按严重程度排序，让"弱阳性/没写"那些先被砍
  const fromDrafts = raw
    .map((item: any) => ({
      allergen: normalizeDraftText(item?.allergen, 40),
      notes: normalizeDraftText(item?.notes, 200),
      level: normalizeAllergyLevel(item?.level),
      // 分组（2026-10-05）：照抄报告上的分组列；报告没写时按名字兜底判一下
      // —— 定制食谱只该看见吃进去的东西（见 normalizeAllergyGroup）
      group: normalizeAllergyGroup(item?.group, item?.allergen),
    }))
    // 对照项（组胺/阳性对照/阴性对照）不是过敏原：丢掉，
    // 否则它会被当成一条真过敏记进档案，从此被严格避开
    .filter((draft) => draft.allergen && !isControlAllergenName(draft.allergen))
    .sort(
      (a, b) =>
        ALLERGY_LEVEL_SEVERITY.indexOf(a.level) -
        ALLERGY_LEVEL_SEVERITY.indexOf(b.level),
    )
    .slice(0, MAX_ALLERGY_DRAFTS);

  if (fromDrafts.length > 0) {
    return fromDrafts;
  }

  return normalizeKeywordList(parsed.allergies)
    .filter((allergen) => !isControlAllergenName(allergen))
    .map((allergen) => ({
      allergen,
      notes: '',
      level: 'UNKNOWN' as const,
      group: normalizeAllergyGroup(null, allergen),
    }));
}

/**
 * 报告结论等级的中文/符号写法（2026-10-05 第十二期）。
 *
 * 提示词要求回英文枚举，但模型常常**照抄报告上的中文**（"强阳性""弱阳性"）。
 * 老代码只认英文，于是这些等级被当成"没写"（UNKNOWN），
 * 后端按 UNKNOWN 落成"可疑" —— 报告标了强阳性的那条就没被当成确诊。
 * 这里把报告上常见的写法都认下来；**认不出来仍然是 UNKNOWN，不猜**。
 */
const ALLERGY_LEVEL_ALIASES: Record<string, string> = {
  STRONG_POSITIVE: 'STRONG_POSITIVE',
  强阳性: 'STRONG_POSITIVE',
  '+++': 'STRONG_POSITIVE',
  '++++': 'STRONG_POSITIVE',
  POSITIVE: 'POSITIVE',
  阳性: 'POSITIVE',
  '++': 'POSITIVE',
  '＋＋': 'POSITIVE',
  '＋': 'POSITIVE',
  WEAK_POSITIVE: 'WEAK_POSITIVE',
  弱阳性: 'WEAK_POSITIVE',
  '±': 'WEAK_POSITIVE',
  '+-': 'WEAK_POSITIVE',
  SUSPECTED: 'SUSPECTED',
  疑似: 'SUSPECTED',
  可疑: 'SUSPECTED',
  NEGATIVE: 'NEGATIVE',
  阴性: 'NEGATIVE',
  '-': 'NEGATIVE',
  '－': 'NEGATIVE',
};

/** 报告结论等级：只认报告上写的（含强阳性与中文写法），其余一律 UNKNOWN（不猜） */
export function normalizeAllergyLevel(
  value: unknown,
): 'STRONG_POSITIVE' | 'POSITIVE' | 'WEAK_POSITIVE' | 'SUSPECTED' | 'NEGATIVE' | 'UNKNOWN' {
  const raw = String(value ?? '').trim();
  const mapped = ALLERGY_LEVEL_ALIASES[raw] ?? ALLERGY_LEVEL_ALIASES[raw.toUpperCase()];
  return (mapped ?? 'UNKNOWN') as
    | 'STRONG_POSITIVE'
    | 'POSITIVE'
    | 'WEAK_POSITIVE'
    | 'SUSPECTED'
    | 'NEGATIVE'
    | 'UNKNOWN';
}

/**
 * 报告里的分组（2026-10-05，老板第 5 条要求）。
 *
 * 为什么要有这个字段：过敏原报告一页里常常同时有"食物组"和"环境组"
 * （粉尘螨、花粉、霉菌…）。定制食谱只关心**吃进去的东西**，
 * 环境项混进"这单不能用的食材"里既没用又让家长以为漏看了什么。
 *
 * 取值优先级：
 *   ① 报告上写的分组 —— 模型照抄，认不出来就当没写（不猜）；
 *   ② 报告没写分组时，用名字兜底判一下（见 isEnvironmentAllergenName）。
 * 兜底这一层是**系统行为、不交给模型**：名字里带"螨/花粉/皮屑"的东西
 * 不可能是食材，这个判断不需要医学知识。
 */
export type AllergyGroup = 'FOOD' | 'ENVIRONMENT' | 'OTHER' | 'UNKNOWN';

/**
 * 环境类过敏原的关键词。
 *
 * 只放**不可能是食材**的词 —— 这一层宁可漏判（环境项留在列表里，家长点掉即可），
 * 也不能误判（把真食物过敏原藏起来，家长就再也看不到它了）。
 * 所以不收"松""柳""棉"这种单字：它们同样出现在食材名里。
 */
const ENVIRONMENT_ALLERGEN_KEYWORDS = [
  '螨',
  '粉尘',
  '尘土',
  '灰尘',
  '屋尘',
  '花粉',
  '艾蒿',
  '蒿草',
  '豚草',
  '蒲公英',
  '车前草',
  '藜草',
  '苋草',
  '荨麻',
  '梧桐',
  '桦木',
  '杨树',
  '柳树',
  '松树',
  '柏树',
  '桑树',
  '槐树',
  '霉菌',
  '真菌',
  '曲霉',
  '青霉',
  '链格孢',
  '念珠菌',
  '孢子',
  '皮屑',
  '上皮',
  '羽毛',
  '羊毛',
  '马毛',
  '猫毛',
  '狗毛',
  '棉絮',
  '棉花',
  '黄麻',
  '蚕丝',
  '蟑螂',
  '蚊子',
  '跳蚤',
  '蚂蚁',
  '苍蝇',
  '飞蛾',
  '蟋蟀',
  '昆虫',
  '烟草',
  '乳胶',
  '木棉',
];

/**
 * 对照项不是过敏原。
 *
 * 报告开头常有一行"组胺（阳性对照）"用来证明试剂有效 ——
 * 它的值必然是阳性，但那不是这只狗对组胺过敏。
 * 老版本会把它当成一条真过敏记进档案，从此被食谱严格避开（老板实测）。
 */
export function isControlAllergenName(name: unknown): boolean {
  const text = String(name ?? '').trim();
  if (!text) return false;
  return /对照|组胺|histamine/i.test(text);
}

/** 名字一看就不可能是食材（环境类）—— 报告没写分组时的兜底 */
export function isEnvironmentAllergenName(name: unknown): boolean {
  const text = String(name ?? '').trim();
  if (!text) return false;
  return ENVIRONMENT_ALLERGEN_KEYWORDS.some((keyword) => text.includes(keyword));
}

/** 分组：先认报告上照抄来的值，认不出来再按名字兜底 */
export function normalizeAllergyGroup(
  value: unknown,
  allergen?: unknown,
): AllergyGroup {
  const key = String(value ?? '').trim().toUpperCase();
  if (key === 'FOOD' || key === 'ENVIRONMENT' || key === 'OTHER') {
    return key;
  }
  // 没写分组（或写了个认不出来的值）：按名字兜底。
  // **不覆盖报告自己写的 FOOD** —— 宁可多留一项，也不能把真食物过敏原藏起来。
  if (isEnvironmentAllergenName(allergen)) return 'ENVIRONMENT';
  return 'UNKNOWN';
}

/** 检测方式：只认报告上写的那五种，其余一律 UNKNOWN（不猜） */
export function normalizeAllergyTestMethod(
  value: unknown,
): 'SERUM' | 'INTRADERMAL' | 'ELIMINATION' | 'OTHER' | 'UNKNOWN' {
  const key = String(value ?? '').trim().toUpperCase();
  if (
    key === 'SERUM' ||
    key === 'INTRADERMAL' ||
    key === 'ELIMINATION' ||
    key === 'OTHER'
  ) {
    return key;
  }
  return 'UNKNOWN';
}

function normalizeWarnings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => normalizeKeyword(item))
    .filter(Boolean)
    .slice(0, 5);
}

/**
 * 模型偶尔会在 warnings 里"自相矛盾"（2026-10-02 老板实测）。
 *
 * 实例：它明明把 19 项生化数值抄进了 labValues，却在 warnings 里写
 * 「化验结果值未在图中显示」「动物名字未在图中显示」—— 家长看到只会更困惑。
 * 提示词已经写死不许这么写（见 COMMON_RULES 第 7 条），但**提示词不等于保证**，
 * 所以在出口再拦一道：**凡是与已提取内容矛盾的 warning 一律丢掉**。
 *
 * 判定用关键词 + 该字段是否真的有值 —— 宁可少显示一条提示，也不给顾客添乱。
 */
const CONTRADICTION_RULES: { match: RegExp; hasValue: (draft: any) => boolean }[] = [
  {
    match: /(化验|数值|指标|结果值|检验)/,
    // `value` 是抗体检测报告的原始数值（2026-10-19）：抄到了就不该再说"数值没读到"
    hasValue: (draft) =>
      Boolean(String(draft?.labValues || '').trim()) ||
      Boolean(String(draft?.value || '').trim()),
  },
  {
    match: /(动物名|宠物名|狗名|名字|昵称)/,
    hasValue: (draft) => Boolean(String(draft?.patientName || '').trim()),
  },
  {
    match: /(日期|时间)/,
    // `testedAt` 是抗体检测报告的检测日期（2026-10-19），一并算作"日期已经抄到了"
    hasValue: (draft) =>
      Boolean(
        String(
          draft?.visitDate ||
            draft?.checkupDate ||
            draft?.vaccinationDate ||
            draft?.testedAt ||
            '',
        ).trim(),
      ),
  },
];

export function filterContradictoryWarnings(
  warnings: string[],
  draft: Record<string, any> | undefined,
): string[] {
  if (!draft) return warnings;

  return warnings.filter((warning) => {
    const isOcclusionWarning =
      /(被遮挡|挡住|印章|压住|模糊|看不清|只认出|部分|第\s*\d+\s*行)/.test(
        warning,
      );
    if (isOcclusionWarning) return true;
    return !CONTRADICTION_RULES.some(
      (rule) => rule.match.test(warning) && rule.hasValue(draft),
    );
  });
}

/**
 * 一次识别的"钱花在哪了"（2026-10-16 B5）。
 *
 * 由 `extractFromReport` 那个壳建好、一路传给内层，内层在真正调模型的地方
 * 填三个数：走到哪一步（phase）、用的哪个模型（model）、调了几次（modelCalls），
 * 再由 `onUsage` 把 token 累加进来。壳最后把整份 trace 写进那行成本日志 ✓
 */
export interface HealthExtractionTrace {
  /** document（PDF/Word 抽字）/ vision（看图）/ ocr（回退认字）/ resolve（整理结果） */
  phase: string;
  /** 这一调实际用的模型名 —— 成本按模型算，必须记准 */
  model: string;
  /** 一共尝试调了几次模型（视觉失败换模型重试会 > 1） */
  modelCalls: number;
  promptTokens: number;
  completionTokens: number;
  /**
   * 这一次占到的额度快照（limit / used / 北京时间的那一天）。
   * 上限判断在 `extractFromReportInternal` 里做（必须先过完"不花钱"的检查），
   * 结果就顺手记在这儿，外层写日志时直接取 ✓
   */
  quota?: HealthExtractionDailyUsage | null;
}

/** 累加一次模型调用的 token 用量（不改变任何识别行为） */
export function accumulateExtractionUsage(
  trace: HealthExtractionTrace,
  usage: DeepSeekChatUsage,
): void {
  trace.promptTokens += Math.max(0, Math.floor(Number(usage.promptTokens) || 0));
  trace.completionTokens += Math.max(
    0,
    Math.floor(Number(usage.completionTokens) || 0),
  );
}

@Injectable()
export class HealthReportExtractionService {
  private readonly logger = new Logger(HealthReportExtractionService.name);

  constructor(
    @Inject(HEALTH_REPORT_OCR_PROVIDER)
    private readonly ocrProvider: HealthReportOcrProvider,
    private readonly agentProviderConfigService: AgentProviderConfigService,
    /**
     * 每日上限 + 计数（2026-10-16 B5）。
     *
     * ⚠️ 它是**唯一**允许卡住识别的东西，而且必须卡在调模型之前
     * （见 extractFromReport 的注释与测试「超限后不再调模型」）。
     */
    private readonly healthExtractionQuota: HealthExtractionQuotaService,
  ) {}

  /**
   * 按名字**匹配到产品库里的哪一个产品**（2026-10-05 按老板的规格改）。
   *
   * 老板原话：
   *   "顾客手动的输入产品名称。点击确认之后，再来完成 AI 的匹配。
   *    包括产品匹配和分类匹配。如果用户手动输入的产品名称，
   *    也没有办法完成产品匹配和分类匹配，那就需要弹出分类的选择器，
   *    让顾客手动的录入。"
   *
   * 所以 AI 的任务是**认到具体产品**；分类由产品带出来，AI 不直接给分类 ——
   * 这样分类永远只有我们那张表一份。
   *
   * 认不出来返回空数组，界面会**老实承认**并让顾客手动填。
   */
  async matchVaccineProductByName(name: string): Promise<VaccineKind[]> {
    const text = String(name || '').trim();
    if (!text) {
      return [];
    }

    try {
      const config =
        await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig({
          purpose: HEALTH_REPORT_EXTRACTION_PURPOSE,
          fallbackToDefault: true,
        });

      const parsed = await callDeepSeekJson({
        baseUrl: config.baseUrl,
        model: config.model,
        extraBody: EXTRACTION_NO_THINKING,
        apiKey: config.apiKey,
        // 认苗要快 —— 顾客正等着录这一条
        requestTimeoutMs: 8000,
        temperature: 0,
        systemPrompt: [
          '你是宠物疫苗助手。用户会给你一个疫苗本上的写法（可能是商品名、联数、俗称，',
          '也可能有错别字、多余符号、或者只写了厂家），',
          '请你判断它指的是**下面产品库里的哪一个产品**。',
          '',
          '产品库（商品名 —— 它属于哪一类）：',
          buildProductMatchReference(),
          '',
          '规则：',
          '1. **只认产品库里的产品**，把匹配到的商品名原样填进 productName。',
          '2. 写法有出入很正常（「卫加伍」→ 卫佳伍、「宠必威® 幼犬保」→ 宠必威幼犬保、',
          '   「英特威四联」→ 宠必威优免康），按意思认，不要按字面。',
          '3. **认不出、或拿不准是哪一个产品，就填 null** —— 绝对不许猜。',
          '   猜错的后果是系统给这只狗排错接种周期，比认不出严重得多。',
          '   只写了厂家、或者写的是驱虫药/保健品，一律 null。',
          '4. 看完就回 JSON，不要解释。',
          '',
          '输出：{ "productName": "卫佳伍" }  或  { "productName": null }',
        ].join('\n'),
        userPayload: { vaccineName: text },
      });

      // AI 只给产品名；**分类由产品表带出来**（分类永远只有一份）
      const matchedProduct = String(
        (parsed as Record<string, unknown>)?.productName || '',
      ).trim();

      return kindsOfProductName(matchedProduct);
    } catch (error) {
      // 认不出来不影响顾客：返回空数组，界面会老实承认并让他手动填
      this.logger.warn(
        `按名字匹配疫苗产品失败（${text}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return [];
    }
  }

  /**
   * 从 PDF / Word 里把文字抽出来（2026-10-08）。
   *
   * PDF 用 pdf-parse、Word(.docx) 用 mammoth、Word(.doc) 用 word-extractor ——
   * 都是纯文本抽取，不做任何理解，
   * 理解交给模型（与"OCR 认字 → 模型整理"那条路一个道理）。
   *
   * ⚠️ 实测：真实世界的 PDF（40 页指南）能抽出 25 万字 ✓；
   *    但**某些生成器产出的 PDF 会报 "bad XRef entry"** ✗ ——
   *    这种情况返回空，由调用方给顾客一句"请改用拍照上传"。
   */
  private async extractDocumentContent(
    url: string,
    kind: 'pdf' | 'docx' | 'doc' | 'xlsx' | 'xls',
  ): Promise<{
    text: string;
    pageImages: string[];
    totalPages: number;
    readError?: boolean;
  }> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`下载失败（HTTP ${response.status}）`);
      }
      const buffer = Buffer.from(await response.arrayBuffer());

      if (kind === 'pdf') {
        let extractedText = '';
        let pdfPageCount = 1;
        try {
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          const pdfParse = require('pdf-parse') as (
            data: Buffer | Uint8Array,
          ) => Promise<{ text: string; numpages?: number }>;
          const result = await pdfParse(buffer);
          extractedText = normalizeKeyword(String(result?.text || ''));
          pdfPageCount = Math.max(1, Number(result?.numpages || 1));
        } catch (err) {
          this.logger.warn(
            `PDF 文本抽取失败，尝试转图渲染：${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }

        // 纯扫描件、极短水印页（有效字 < 15），或多页 PDF 平均每页有效字 < 60（首封文字+后续扫描页）走视觉转图
        const compactLength = extractedText.replace(/\s+/g, '').length;
        if (
          compactLength >= 15 &&
          (pdfPageCount <= 1 || compactLength / pdfPageCount >= 60)
        ) {
          return { text: extractedText, pageImages: [], totalPages: pdfPageCount };
        }

        const rendered = await renderPdfBufferToImages(buffer, { maxPages: 6 });
        return {
          text: '',
          pageImages: rendered.pages.map((p) => p.dataUrl),
          totalPages: rendered.totalPages || rendered.pages.length,
        };
      }

      if (kind === 'doc') {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const WordExtractor = require('word-extractor') as {
          new (): { extract(input: Buffer): Promise<{ getBody(): string }> };
        };
        const extractor = new WordExtractor();
        const document = await extractor.extract(buffer);
        return {
          text: normalizeKeyword(String(document?.getBody() || '')),
          pageImages: [],
          totalPages: 1,
        };
      }

      if (kind === 'xlsx' || kind === 'xls') {
        const text = extractExcelTextFromBuffer(buffer);
        return {
          text,
          pageImages: [],
          totalPages: 1,
        };
      }

      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mammoth = require('mammoth') as {
        extractRawText(input: { buffer: Buffer }): Promise<{ value: string }>;
      };
      const result = await mammoth.extractRawText({ buffer });
      return {
        text: normalizeKeyword(String(result?.value || '')),
        pageImages: [],
        totalPages: 1,
      };
    } catch (error) {
      this.logger.warn(
        `文档抽文字失败（${kind}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { text: '', pageImages: [], totalPages: 0, readError: true };
    }
  }

  /**
   * 微信医生沟通文本转结构化病历/体检草稿（不按图片计费流程，前置空内容校验不扣额度）。
   */
  async extractFromText(input: {
    text: string;
    documentType?: string;
  }): Promise<HealthReportExtractionResult> {
    const rawText = String(input?.text || '').trim();
    if (rawText.length < 2) {
      throw new BadRequestException('请先粘贴医生回复或沟通文字再识别');
    }

    const requestedDocumentType =
      input?.documentType && input.documentType !== 'AUTO'
        ? normalizeDocumentType(input.documentType)
        : 'AUTO';
    const startedAt = Date.now();
    const trace: HealthExtractionTrace = {
      phase: 'text',
      model: '',
      modelCalls: 0,
      promptTokens: 0,
      completionTokens: 0,
    };

    try {
      const config =
        await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig({
          purpose: HEALTH_REPORT_EXTRACTION_PURPOSE,
          fallbackToDefault: true,
        });

      trace.quota = await this.healthExtractionQuota.assertWithinDailyLimit();
      trace.model = config.model;
      trace.modelCalls += 1;

      const parsed = await callDeepSeekJson({
        baseUrl: config.baseUrl,
        model: config.model,
        extraBody: EXTRACTION_NO_THINKING,
        apiKey: config.apiKey,
        requestTimeoutMs: config.requestTimeoutMs,
        systemPrompt: [
          buildSystemPrompt(requestedDocumentType),
          '',
          '补充上下文：下面输入是主人从微信里复制的一段医生沟通文字、检验文字或医嘱总结（非纸质拍图），请准确提取其中涉及的症状、诊断、医院、复诊日期、药名及化验项。',
        ].join('\n'),
        userPayload: {
          task: 'extract_dog_health_wechat_text',
          documentType: requestedDocumentType,
          ocrText: rawText,
        },
        temperature: 0,
        onUsage: (usage) => accumulateExtractionUsage(trace, usage),
      });

      const result = this.finalizeParsedExtraction({
        parsed: parsed as Record<string, unknown>,
        requestedDocumentType,
        ocrText: rawText,
      });

      this.logExtractionCost({
        ok: true,
        documentType: result.documentType,
        requestedDocumentType,
        drafts: result.drafts.length,
        warnings: result.warnings,
        imageUrl: 'wechat-text',
        trace,
        durationMs: Date.now() - startedAt,
      });

      return result;
    } catch (error) {
      if (!trace.quota && (error as { quota?: HealthExtractionDailyUsage })?.quota) {
        trace.quota = (error as { quota?: HealthExtractionDailyUsage }).quota;
      }
      this.logExtractionCost({
        ok: false,
        documentType:
          requestedDocumentType === 'AUTO' ? 'AUTO' : requestedDocumentType,
        requestedDocumentType,
        drafts: 0,
        warnings: [],
        imageUrl: 'wechat-text',
        trace,
        durationMs: Date.now() - startedAt,
        reason: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }


  /**
   * 识别一份报告 —— **对外唯一入口**（2026-10-16 收口，B5）。
   *
   * 这个薄壳只做两件事，都必须在**同一个地方**做，不能散到各条识别路径上：
   *
   *   ① **每日上限**：先占一次额度，超了直接抛错（中文 429）——
   *      判断发生在调模型之前，所以"拒绝"是真的不花钱 ✓
   *   ② **一条成本日志**：哪一类文档 / 耗时多少 / 成没成功 / 用了哪个模型 /
   *      token 用量（见 `logExtractionCost`）——
   *      老板问"一次多少钱"、上线后看用量趋势，都从这一行来 ✓
   *
   * 真正的识别在 `extractFromReportInternal`（本次只改了名字，逻辑一个字没动）。
   * 这样"以后谁再加第五条识别路径，上限与成本日志都自动带上" ✓
   */
  async extractFromReport(input: {
    imageUrl: string;
    originalFilename?: string;
    /**
     * 识别哪类文档（老板第 4 条：从过敏报告扩到体检报告与疫苗本）。
     * 传 'AUTO' 表示由 AI 自己判断类型（2026-10-01 合并拍照入口）。
     */
    documentType?: string;
  }): Promise<HealthReportExtractionResult> {
    const startedAt = Date.now();
    const requestedDocumentType = normalizeDocumentType(input.documentType);
    const trace: HealthExtractionTrace = {
      phase: '',
      model: '',
      modelCalls: 0,
      promptTokens: 0,
      completionTokens: 0,
    };
    try {
      const result = await this.extractFromReportInternal(input, trace);

      this.logExtractionCost({
        ok: true,
        documentType: result.documentType,
        requestedDocumentType,
        drafts: result.drafts.length,
        warnings: result.warnings,
        imageUrl: input.imageUrl,
        trace,
        durationMs: Date.now() - startedAt,
      });

      return result;
    } catch (error) {
      /**
       * ⚠️ 失败也要记一条（2026-10-16）。
       *
       * 以前失败什么都不留：老板报"上传疫苗本识别失败"，日志里一片空白，
       * 只能靠猜 ✗。现在成功/失败都是一行，且失败一行带 reason（**只带原因，
       * 不带识别出来的内容** —— 疫苗名、日期都是用户数据 ✗）。
       *
       * 被上限拒绝（429）也走这里：那一天会看到 ok=0 reason=今天的识别次数已经用完…
       * 一眼就能分辨"是额度用完了"还是"模型/图的问题" ✓
       */
      /**
       * 被上限拒绝时，把"用满了多少"从异常上捡回来（quota service 挂在异常上）——
       * 那一行才会写着 limit=500 used=500，一眼看出"确实是用完了"而不是"算错了" ✓
       */
      if (!trace.quota && (error as { quota?: HealthExtractionDailyUsage })?.quota) {
        trace.quota = (error as { quota?: HealthExtractionDailyUsage }).quota;
      }

      this.logExtractionCost({
        ok: false,
        documentType:
          requestedDocumentType === 'AUTO' ? 'AUTO' : requestedDocumentType,
        requestedDocumentType,
        drafts: 0,
        warnings: [],
        imageUrl: input.imageUrl,
        trace,
        durationMs: Date.now() - startedAt,
        reason: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  }

  private async extractFromReportInternal(
    input: {
      imageUrl: string;
      originalFilename?: string;
      documentType?: string;
    },
    trace: HealthExtractionTrace,
  ): Promise<HealthReportExtractionResult> {
    const requestedDocumentType = normalizeDocumentType(input.documentType);
    if (!input.imageUrl) {
      throw new BadRequestException('请先上传报告图片');
    }

    const config =
      await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig({
        purpose: HEALTH_REPORT_EXTRACTION_PURPOSE,
        fallbackToDefault: true,
      });

    const fileKind = resolveHealthDocumentFileKind(
      input.imageUrl,
      input.originalFilename,
    );

    if (fileKind === 'video') {
      return {
        documentType: 'CHECKUP_REPORT',
        drafts: [
          {
            checkupDate: '',
            checkupType: 'IMAGING',
            findings: '',
            labValues: '',
            labItems: [],
            hospitalName: '',
            patientName: '',
            recommendations: '',
            notes: '症状短视频原件留档',
            attachments: [],
          },
        ],
        allergies: [],
        medicalConditions: [],
        ocrText: '',
        warnings: ['症状短视频已就绪，将作为原件随本条记录留档'],
      };
    }

    if (
      fileKind === 'pdf' ||
      fileKind === 'docx' ||
      fileKind === 'doc' ||
      fileKind === 'xlsx' ||
      fileKind === 'xls'
    ) {
      // 先在本地解析文档文本；若是纯扫描/图片 PDF，转成高清图片再识别（前置失败不扣每日额度）
      const docContent = await this.extractDocumentContent(
        input.imageUrl,
        fileKind,
      );

      if (docContent.text) {
        trace.quota = await this.healthExtractionQuota.assertWithinDailyLimit();
        trace.phase = 'document';
        trace.model = config.model;
        trace.modelCalls += 1;

        const parsed = await callDeepSeekJson({
          baseUrl: config.baseUrl,
          model: config.model,
          extraBody: EXTRACTION_NO_THINKING,
          apiKey: config.apiKey,
          requestTimeoutMs: config.requestTimeoutMs,
          systemPrompt: buildSystemPrompt(requestedDocumentType),
          userPayload: {
            task: 'extract_dog_health_document',
            documentType: requestedDocumentType,
            ocrText: docContent.text,
          },
          temperature: 0,
          onUsage: (usage) => accumulateExtractionUsage(trace, usage),
        });

        const result = this.finalizeParsedExtraction({
          parsed: parsed as Record<string, unknown>,
          requestedDocumentType,
          ocrText: docContent.text,
        });
        result.pageCount = docContent.totalPages || 1;
        return result;
      }

      if (docContent.pageImages.length === 0) {
        throw new BadRequestException(
          '这份文档里读不到文字且无法转图识别（可能是加密或损坏 PDF），请改用拍照上传',
        );
      }

      // 扫描件 PDF 成功渲染出页图：占 1 次请求额度后并发识别各页并合并结果
      trace.quota = await this.healthExtractionQuota.assertWithinDailyLimit();
      const pageResults: Array<{
        pageNumber: number;
        result: HealthReportExtractionResult;
      }> = [];
      const concurrency = 3;
      for (let i = 0; i < docContent.pageImages.length; i += concurrency) {
        const chunk = docContent.pageImages.slice(i, i + concurrency);
        const settled = await Promise.all(
          chunk.map(async (dataUrl, idx) => {
            const pageNumber = i + idx + 1;
            const single = await this.recognizeImageWithVisionOrOcr({
              imageUrl: dataUrl,
              originalFilename: `${input.originalFilename || 'scanned'}-p${pageNumber}.jpg`,
              requestedDocumentType,
              config,
              trace,
            });
            return { pageNumber, result: single };
          }),
        );
        pageResults.push(...settled);
      }

      return this.mergeMultiPageExtractionResults(
        pageResults,
        docContent.totalPages || docContent.pageImages.length,
        requestedDocumentType,
      );
    }

    // 图片路径：前置校验全部通过，紧贴调模型/OCR 之前占额度
    trace.quota = await this.healthExtractionQuota.assertWithinDailyLimit();
    return this.recognizeImageWithVisionOrOcr({
      imageUrl: input.imageUrl,
      originalFilename: input.originalFilename,
      requestedDocumentType,
      config,
      trace,
    });
  }

  private async recognizeImageWithVisionOrOcr(input: {
    imageUrl: string;
    originalFilename?: string;
    requestedDocumentType: HealthDocumentTypeRequest;
    config: {
      baseUrl: string;
      model: string;
      apiKey: string;
      requestTimeoutMs: number;
    };
    trace: HealthExtractionTrace;
  }): Promise<HealthReportExtractionResult> {
    const { config, trace, requestedDocumentType } = input;
    let parsed: Record<string, unknown> | null = null;
    let ocrText = '';

    if (isHealthReportVisionEnabled()) {
      const configuredModel =
        await this.agentProviderConfigService.getConfiguredPurposeModel(
          HEALTH_REPORT_EXTRACTION_PURPOSE,
        );
      const preferredModel = resolveHealthReportVisionModel(
        process.env,
        configuredModel,
      );
      const candidateModels =
        preferredModel === DEFAULT_VISION_MODEL
          ? [preferredModel]
          : [preferredModel, DEFAULT_VISION_MODEL];

      for (const model of candidateModels) {
        try {
          trace.phase = 'vision';
          trace.model = model;
          trace.modelCalls += 1;
          parsed = (await callDeepSeekJson({
            baseUrl: config.baseUrl,
            model,
            extraBody: EXTRACTION_NO_THINKING,
            apiKey: config.apiKey,
            requestTimeoutMs: config.requestTimeoutMs,
            systemPrompt: buildSystemPrompt(requestedDocumentType, 'image'),
            userContent: [
              {
                type: 'text',
                text: '请阅读这张图片，并按系统提示的规则与 JSON 结构输出。',
              },
              { type: 'image_url', image_url: { url: input.imageUrl } },
            ],
            temperature: 0,
            onUsage: (usage) => accumulateExtractionUsage(trace, usage),
          })) as Record<string, unknown>;
          break;
        } catch (error) {
          this.logger.warn(
            `视觉识别失败（模型 ${model}）：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          parsed = null;
        }
      }
    }

    if (!parsed) {
      trace.phase = 'ocr';
      trace.model = config.model;
      trace.modelCalls += 1;
      const ocrResult = await this.ocrProvider.recognizeImage({
        imageUrl: input.imageUrl,
        originalFilename: input.originalFilename,
      });
      ocrText = normalizeKeyword(ocrResult.text);
      if (!ocrText) {
        throw new BadRequestException('未能识别到报告文字，请换一张更清晰的图片');
      }

      parsed = (await callDeepSeekJson({
        baseUrl: config.baseUrl,
        model: config.model,
        extraBody: EXTRACTION_NO_THINKING,
        apiKey: config.apiKey,
        requestTimeoutMs: config.requestTimeoutMs,
        systemPrompt: buildSystemPrompt(requestedDocumentType),
        userPayload: {
          task: 'extract_dog_health_document',
          documentType: requestedDocumentType,
          ocrText,
        },
        temperature: 0,
        onUsage: (usage) => accumulateExtractionUsage(trace, usage),
      })) as Record<string, unknown>;
    }

    return this.finalizeParsedExtraction({
      parsed: parsed || {},
      requestedDocumentType,
      ocrText,
    });
  }

  private finalizeParsedExtraction(input: {
    parsed: Record<string, unknown>;
    requestedDocumentType: HealthDocumentTypeRequest;
    ocrText: string;
  }): HealthReportExtractionResult {
    const parsedRecord = input.parsed;
    const { requestedDocumentType, ocrText } = input;

    const modelSaysNotMedical =
      String(parsedRecord.documentType || '').trim().toUpperCase() ===
      'NOT_MEDICAL';

    const resolvedType =
      requestedDocumentType === 'AUTO'
        ? resolveAutoDocumentType(parsedRecord.documentType)
        : requestedDocumentType === 'ANTIBODY_REPORT' && modelSaysNotMedical
          ? 'NOT_MEDICAL'
          : requestedDocumentType;

    if (resolvedType === 'NOT_MEDICAL') {
      return {
        documentType: 'NOT_MEDICAL',
        drafts: [],
        allergies: [],
        medicalConditions: [],
        ocrText: '',
        warnings: [buildNotMedicalWarning(requestedDocumentType)],
      };
    }

    if (resolvedType === 'IMAGING') {
      let imageDrafts = normalizeDrafts('CHECKUP_REPORT', parsedRecord);
      // 影像片零漏页兜底：即使片子上没有打印日期和说明，也保留一条档案留档草稿
      if (imageDrafts.length === 0) {
        const rawFirst = Array.isArray(parsedRecord?.drafts)
          ? (parsedRecord.drafts[0] as Record<string, unknown> | undefined)
          : undefined;
        imageDrafts = [
          {
            checkupDate: '',
            checkupType: '',
            findings: '',
            labValues: '',
            labItems: [],
            hospitalName: normalizeDraftText(rawFirst?.hospitalName, 120),
            patientName: normalizeDraftText(rawFirst?.patientName, 40),
            recommendations: '',
            notes: normalizeDraftText(rawFirst?.notes, 2000) || '影像资料原件留档',
            attachments: [],
          },
        ];
      }

      return {
        documentType: 'IMAGING',
        drafts: imageDrafts,
        allergies: [],
        medicalConditions: [],
        ocrText: '',
        warnings: [
          '这是影像片（X 光/超声），AI 不解读片子上的内容；片子原件会一起存进档案',
          ...filterContradictoryWarnings(
            normalizeWarnings(parsedRecord.warnings),
            imageDrafts[0],
          ),
        ],
      };
    }

    const documentType = resolvedType;
    const deduped = dedupeDrafts(normalizeDrafts(documentType, parsedRecord));
    const cleaned = dropBrokenNameDrafts(deduped.drafts, documentType);
    const drafts = cleaned.drafts;
    if (deduped.removed > 0) {
      this.logger.log(
        `疫苗本去重：去掉同一页里重复的 ${deduped.removed} 条（同产品同日期）`,
      );
    }
    if (cleaned.removed > 0) {
      parsedRecord.__brokenNameRows = cleaned.removed;
      this.logger.log(`疫苗本：丢掉名字没读清的 ${cleaned.removed} 行`);
    }

    const medicalConditions =
      documentType === 'ANTIBODY_REPORT'
        ? []
        : normalizeKeywordList(parsedRecord.medicalConditions);
    const warnings = filterContradictoryWarnings(
      normalizeWarnings(parsedRecord.warnings),
      drafts[0],
    );

    const allergies =
      documentType === 'ALLERGY_REPORT'
        ? drafts.map((draft) => String(draft.allergen || '')).filter(Boolean)
        : documentType === 'ANTIBODY_REPORT'
          ? []
          : normalizeKeywordList(parsedRecord.allergies);

    if (Number(parsedRecord.__brokenNameRows || 0) > 0) {
      warnings.push('有一行的疫苗名没看清（只读出半个名字），请照本子手工补上');
    }

    if (documentType === 'ANTIBODY_REPORT') {
      const rawDraft = Array.isArray(parsedRecord.drafts)
        ? (parsedRecord.drafts as unknown[])[0]
        : undefined;
      const guarded = guardAntibodyResultByReportText({
        result: drafts[0]?.result,
        rawDraft,
        ocrText,
      });
      if (guarded.downgraded && drafts[0]) {
        this.logger.warn(
          `抗体检测报告：模型回了 ${String(drafts[0].result)}，但原始草稿与报告原文里` +
            '找不到任何结论字眼 → 已降级为 UNKNOWN（不替兽医判读）',
        );
        drafts[0].result = 'UNKNOWN';
        warnings.push(ANTIBODY_NO_VERDICT_WARNING);
      }

      const { ambiguous } = resolveAntibodyTargets(
        readAntibodyTargetsSource(parsedRecord),
      );
      const alreadySaid = warnings.some(
        (warning) =>
          warning.includes('狂犬') && /核心|两项|单独|再传|另一项/.test(warning),
      );
      if (ambiguous && !alreadySaid) {
        warnings.push(
          '这张报告上核心抗体与狂犬抗体都有，先按核心那一项录入，狂犬那一项请单独再传一次',
        );
      }
    }

    if (drafts.length === 0 && warnings.length === 0) {
      warnings.push(
        documentType === 'ALLERGY_REPORT'
          ? '未识别到过敏原或病史，请改用下面的选项手工补充'
          : '未识别到可用内容，请换一张更清晰的图片，或改用手工填写',
      );
    }

    return {
      documentType,
      drafts,
      allergies,
      medicalConditions,
      ocrText,
      warnings,
      speciesHint:
        documentType === 'VACCINE_BOOK' &&
        String(parsedRecord?.speciesHint || '').trim().toLowerCase() === 'cat'
          ? 'cat'
          : '',
      reportMeta:
        documentType === 'ALLERGY_REPORT'
          ? {
              testMethod: normalizeAllergyTestMethod(
                parsedRecord.testMethod,
              ),
              testDate: normalizeDraftDate(parsedRecord.testDate),
              institution: normalizeDraftText(parsedRecord.institution, 120),
              hasVerdict: parsedRecord.hasVerdict === true,
            }
          : null,
    };
  }

  private mergeMultiPageExtractionResults(
    pageResults: Array<{
      pageNumber: number;
      result: HealthReportExtractionResult;
    }>,
    totalPages: number,
    requestedDocumentType: HealthDocumentTypeRequest,
  ): HealthReportExtractionResult {
    const validPages = pageResults.filter(
      (p) => p.result.documentType !== 'NOT_MEDICAL' && p.result.drafts.length > 0,
    );
    if (validPages.length === 0) {
      return {
        documentType: 'NOT_MEDICAL',
        drafts: [],
        allergies: [],
        medicalConditions: [],
        ocrText: '',
        pageCount: totalPages,
        warnings: [buildNotMedicalWarning(requestedDocumentType)],
      };
    }

    // 疫苗/过敏原/抗体报告保留全部分页草稿；看病/体检/影像合并为单一就诊或体检单
    const primaryType = validPages.some(
      (p) => p.result.documentType === 'MEDICAL_RECORD',
    )
      ? 'MEDICAL_RECORD'
      : validPages[0].result.documentType;

    if (
      primaryType === 'VACCINE_BOOK' ||
      primaryType === 'ALLERGY_REPORT' ||
      primaryType === 'ANTIBODY_REPORT'
    ) {
      const mergedDrafts = dedupeDrafts(
        validPages.flatMap((p) => p.result.drafts),
      ).drafts;
      const warnings = Array.from(
        new Set(validPages.flatMap((p) => p.result.warnings)),
      );
      return {
        documentType: primaryType,
        drafts: mergedDrafts,
        allergies: Array.from(
          new Set(validPages.flatMap((p) => p.result.allergies)),
        ),
        medicalConditions: Array.from(
          new Set(validPages.flatMap((p) => p.result.medicalConditions)),
        ),
        ocrText: validPages
          .map((p) => p.result.ocrText)
          .filter(Boolean)
          .join('\n'),
        warnings,
        pageCount: totalPages,
        speciesHint:
          validPages.find((p) => p.result.speciesHint)?.result.speciesHint || '',
        reportMeta:
          validPages.find((p) => p.result.reportMeta)?.result.reportMeta || null,
      };
    }

    const joinUniqueLines = (vals: Array<string | undefined>): string => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const raw of vals) {
        const text = String(raw || '').trim();
        if (!text) continue;
        for (const line of text.split(/\r?\n/)) {
          const clean = line.trim();
          if (!clean || seen.has(clean)) continue;
          seen.add(clean);
          out.push(clean);
        }
      }
      return out.join('\n');
    };

    const pageDraftPairs = validPages.map((p) => ({
      page: p.pageNumber,
      type: p.result.documentType,
      draft: p.result.drafts[0],
      warnings: p.result.warnings,
    }));

    const allLabItems: StructuredLabItem[] = [];
    for (const entry of pageDraftPairs) {
      const items = normalizeStructuredLabItems(
        entry.draft?.labItems,
        entry.draft?.labValues,
        entry.page,
      );
      allLabItems.push(...items);
    }

    const allWarnings = Array.from(
      new Set(validPages.flatMap((p) => p.result.warnings)),
    );
    const dedupedLabItems = evaluateLabDoubts(
      dedupeStructuredLabItems(allLabItems),
      allWarnings,
    );
    const mergedLabValues =
      formatStructuredLabItemsToText(dedupedLabItems) ||
      joinUniqueLines(pageDraftPairs.map((p) => p.draft?.labValues));

    const crossPageWarnings = evaluateCrossPageEntityConsistency({
      pages: pageDraftPairs.map((p) => ({
        page: p.page,
        patientName: p.draft?.patientName,
        date: p.draft?.visitDate || p.draft?.checkupDate,
      })),
    });

    const firstDate =
      pageDraftPairs
        .map((p) => p.draft?.visitDate || p.draft?.checkupDate)
        .find((d) => Boolean(d)) || '';
    const firstHospital =
      pageDraftPairs
        .map((p) => p.draft?.hospitalName)
        .find((h) => Boolean(h)) || '';
    const firstPatient =
      pageDraftPairs
        .map((p) => p.draft?.patientName)
        .find((n) => Boolean(n)) || '';
    const notes = joinUniqueLines(pageDraftPairs.map((p) => p.draft?.notes));

    const mergedMedicationItems = pageDraftPairs.reduce(
      (acc, p) =>
        mergeStructuredMedicationItems(
          acc,
          Array.isArray(p.draft?.medicationItems) &&
            p.draft.medicationItems.length > 0
            ? p.draft.medicationItems
            : p.draft?.medications,
          firstDate || undefined,
        ),
      [] as ReturnType<typeof normalizeStructuredMedicationItems>,
    );
    const mergedMedications = deriveMedicationNames(mergedMedicationItems);

    const mergedSpecialMeta = (() => {
      const metas = pageDraftPairs
        .map((p) => p.draft?.specialMeta)
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'));
      if (metas.length === 0) return undefined;
      const firstKind = String(metas[0]?.kind || '').toUpperCase();
      if (firstKind === 'GENETIC') {
        const rank: Record<string, number> = { HIGH_RISK: 3, CARRIER: 2, CLEAR: 1 };
        const byGene = new Map<string, any>();
        for (const meta of metas) {
          const items = Array.isArray(meta.items) ? meta.items : [];
          for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            const key = String((item as any).gene || (item as any).label || '')
              .trim()
              .toUpperCase();
            if (!key) continue;
            const prev = byGene.get(key);
            const currRank = rank[String((item as any).outcome || '').toUpperCase()] ?? 0;
            const prevRank = prev
              ? (rank[String(prev.outcome || '').toUpperCase()] ?? 0)
              : -1;
            if (!prev || currRank > prevRank) {
              byGene.set(key, { ...(prev || {}), ...(item as any) });
            }
          }
        }
        return {
          ...metas[0],
          kind: 'GENETIC',
          items: Array.from(byGene.values()).slice(0, 40),
        };
      }
      if (firstKind === 'ALLERGY') {
        const byAllergen = new Map<string, any>();
        for (const meta of metas) {
          const items = Array.isArray(meta.items) ? meta.items : [];
          for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            const key = String((item as any).allergen || (item as any).name || '')
              .trim()
              .toLowerCase();
            if (!key) continue;
            if (!byAllergen.has(key)) byAllergen.set(key, item);
          }
        }
        return {
          ...metas[0],
          kind: 'ALLERGY',
          items: Array.from(byAllergen.values()),
        };
      }
      return Object.assign({}, ...metas);
    })();

    const mergedDraft =
      primaryType === 'MEDICAL_RECORD'
        ? {
            visitDate: firstDate,
            chiefComplaint: joinUniqueLines(
              pageDraftPairs.map((p) => p.draft?.chiefComplaint),
            ),
            diagnosis: joinUniqueLines(
              pageDraftPairs.map((p) => p.draft?.diagnosis || p.draft?.findings),
            ),
            treatment: joinUniqueLines(
              pageDraftPairs.map(
                (p) => p.draft?.treatment || p.draft?.recommendations,
              ),
            ),
            exams: joinUniqueLines(pageDraftPairs.map((p) => p.draft?.exams)),
            vitals: joinUniqueLines(pageDraftPairs.map((p) => p.draft?.vitals)),
            medications: mergedMedications,
            medicationItems: mergedMedicationItems,
            labValues: mergedLabValues,
            labItems: dedupedLabItems,
            followUpDate:
              pageDraftPairs
                .map((p) => p.draft?.followUpDate)
                .find((d) => Boolean(d)) || '',
            hospitalName: firstHospital,
            notes,
            patientName: firstPatient,
            status:
              pageDraftPairs.find((p) => p.draft?.status === 'CHRONIC')?.draft
                ?.status ||
              pageDraftPairs.find((p) => p.draft?.status === 'RECOVERED')?.draft
                ?.status ||
              'TREATING',
            attachments: [],
          }
        : {
            checkupDate: firstDate,
            checkupType:
              pageDraftPairs
                .map((p) => p.draft?.checkupType)
                .find((t) => Boolean(t)) || '',
            findings: sanitizeExtractedCheckupFindings(
              joinUniqueLines(
                pageDraftPairs.map((p) => p.draft?.findings || p.draft?.diagnosis),
              ),
              2000,
            ),
            labValues: mergedLabValues,
            labItems: dedupedLabItems,
            hospitalName: firstHospital,
            patientName: firstPatient,
            recommendations: joinUniqueLines(
              pageDraftPairs.map(
                (p) => p.draft?.recommendations || p.draft?.treatment,
              ),
            ),
            followUpDate:
              pageDraftPairs
                .map((p) => p.draft?.followUpDate)
                .find((d) => Boolean(d)) || '',
            notes,
            ...(mergedSpecialMeta ? { specialMeta: mergedSpecialMeta } : {}),
            attachments: [],
          };

    const doubtMessages = crossPageWarnings.map((w) => w.message);
    if (totalPages > validPages.length && totalPages > 6) {
      allWarnings.push(
        `这份 PDF 共 ${totalPages} 页，本次自动识别了前 6 页（原件已完整保留）`,
      );
    }

    return {
      documentType: primaryType,
      drafts: [mergedDraft],
      allergies: Array.from(
        new Set(validPages.flatMap((p) => p.result.allergies)),
      ),
      medicalConditions: Array.from(
        new Set(validPages.flatMap((p) => p.result.medicalConditions)),
      ),
      ocrText: validPages
        .map((p) => p.result.ocrText)
        .filter(Boolean)
        .join('\n'),
      warnings: Array.from(new Set([...allWarnings, ...doubtMessages])),
      doubtWarnings: doubtMessages,
      pageCount: totalPages,
      speciesHint: '',
      reportMeta: null,
    };
  }

  /**
   * 一次识别的**成本日志**（2026-10-16 B5）。
   *
   * 成功、失败、被上限拒绝 —— 三条路都各留一行，字段固定：
   *
   *   `[Extraction] ok=1 type=VACCINE_BOOK drafts=2 warnings=0 ms=2841
   *    calls=1 phase=vision model=deepseek-flash in=1523 out=210 limit=500 used=137 image=...`
   *
   * 累积起来就能算成本：
   *   · 次数 = 行数（`grep -c '\[Extraction\]'`）
   *   · 单次耗时 = ms（模型 + OCR + 排队都在里面）
   *   · 单次成本 = in/out 两个 token 数 × 该 model 的单价
   *   · 当天用量 = limit / used（一眼看出离上限还有多远）
   *
   * ⚠️ **只记"是什么类、多少钱、成没成功"，绝不记识别出来的内容** ——
   *    疫苗名、日期、狗狗名字都是用户数据，不进日志 ✗
   *    （image= 保留的是报告文件的 COS 地址，排查"哪张图出的问题"要用；
   *      它本来就已经在旧日志里，且是 120 字截断 ✓）
   */
  private logExtractionCost(entry: {
    ok: boolean;
    documentType: string;
    requestedDocumentType: string;
    drafts: number;
    warnings: string[];
    imageUrl: string;
    trace: HealthExtractionTrace;
    durationMs: number;
    reason?: string;
  }): void {
    const { trace } = entry;
    const quota = trace.quota ?? null;
    /**
     * ⚠️ 字段顺序是**有约束的**：`type=` 必须紧跟标记（`[Extraction]`
     * / `[Extraction][EMPTY]` / `[Extraction][FAIL]`）——
     * `backend/scripts/scan-failure-report.sh` 里那两条 sed 就是按这个位置抓的 ✗
     * 别为了"看起来顺眼"把 type 挪到后面去。
     */
    const fields = [
      `type=${entry.documentType}`,
      `drafts=${entry.drafts}`,
      `warnings=${entry.warnings.length}`,
      `ok=${entry.ok ? 1 : 0}`,
      `requested=${entry.requestedDocumentType}`,
      `ms=${entry.durationMs}`,
      `calls=${trace.modelCalls}`,
      `phase=${trace.phase || '-'}`,
      `model=${trace.model || '-'}`,
      `in=${trace.promptTokens}`,
      `out=${trace.completionTokens}`,
      `limit=${quota ? quota.limit : '-'}`,
      `used=${quota ? quota.used : '-'}`,
      `image=${String(entry.imageUrl).slice(0, 120)}`,
    ];

    if (!entry.ok) {
      // 失败要能一眼看见（`journalctl -p warning` / scan-failure-report.sh）
      fields.push(`reason=${String(entry.reason || '').slice(0, 120)}`);
      this.logger.warn(`[Extraction][FAIL] ${fields.join(' ')}`);
      return;
    }

    if (entry.warnings.length > 0) {
      fields.push(`firstWarning=${String(entry.warnings[0]).slice(0, 80)}`);
    }

    const line = fields.join(' ');
    if (entry.drafts === 0) {
      /**
       * ⚠️ `[Extraction][EMPTY]` 这个标记不能改：它 = "模型调了、一条都没读出来"，
       * `backend/scripts/scan-failure-report.sh` 按它统计失败率 ✓
       */
      this.logger.warn(`[Extraction][EMPTY] ${line}`);
    } else {
      this.logger.log(`[Extraction] ${line}`);
    }
  }
}
