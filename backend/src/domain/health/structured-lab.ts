/**
 * 结构化化验指标解析、格式化与准确度校验引擎（2026-12-11 看病/体检合并升级）。
 *
 * 集中承载：
 *   1. 全口径异常标记识别（H/L/HIGH/LOW/↑/↓/+/++/+++/阳性/弱阳性/强阳性/异常/*）
 *   2. 定性行（尿蛋白 阴性 / cPL 阳性 / 潜血 +++）与分组标题的准确区分
 *   3. 保留括号后缀（如 (总钙) vs (离子钙)、(37℃) vs (体温校正)）的去重与跨页冲突标黄
 *   4. 5 类自动化疑点自检（模糊空值 / 错填参考范围 / 数值与范围及标记冲突 / 缺单位或小数点存疑 / 跨页宠物名或日期不一致）
 *   5. 兼容旧版纯文本 labValues 与新版结构化 labItems 双向互转
 */

export function isCustomOrderPlaceholderMedicalRecord(record: {
  chiefComplaint?: string | null;
} | null | undefined): boolean {
  return String(record?.chiefComplaint || '').trim() === '定制食谱时提供';
}

export interface StructuredLabItem {
  group?: string | null;
  name: string;
  value: string;
  unit?: string | null;
  refRange?: string | null;
  flag?: string | null;
  abnormal?: boolean;
  page?: number | null;
  doubtReason?: string | null;
  rawLine?: string | null;
}

export interface LabSummaryResult {
  totalCount: number;
  abnormalCount: number;
  abnormalItems: StructuredLabItem[];
  doubtCount: number;
  previewText: string;
}

export interface CrossPageConsistencyInput {
  dogName?: string | null;
  pages: Array<{
    page: number;
    patientName?: string | null;
    date?: string | null;
  }>;
}

export interface CrossPageConsistencyWarning {
  kind: 'patient_name_mismatch' | 'date_mismatch';
  pages: number[];
  message: string;
}

const HIGH_FLAG_EXACT = new Set([
  '偏高',
  '高',
  'H',
  'HI',
  'HIGH',
  '↑',
  '↑↑',
  '↑H',
  '偏高↑',
]);

const LOW_FLAG_EXACT = new Set([
  '偏低',
  '低',
  'L',
  'LO',
  'LOW',
  '↓',
  '↓↓',
  '↓L',
  '偏低↓',
]);

const POSITIVE_ABNORMAL_EXACT = new Set([
  '阳性',
  '强阳性',
  '弱阳性',
  '弱阳',
  '强阳',
  '异常',
  '危急',
  'POS',
  'POSITIVE',
  'ABNORMAL',
  'CRITICAL',
  '+',
  '++',
  '+++',
  '++++',
  '*',
]);

const NORMAL_NEGATIVE_EXACT = new Set([
  '正常',
  '阴性',
  '未见异常',
  '未检出',
  'NORMAL',
  'NEG',
  'NEGATIVE',
  'N',
  '-',
]);

const QUALITATIVE_TOKEN_REGEX =
  /^(阴性|阳性|弱阳性|强阳性|弱阳|强阳|可疑|未检出|正常|微量|少量|中量|大量|[+\-±]{1,4}|NEG|NEGATIVE|POS|POSITIVE|TRACE)$/i;

const RANGE_IN_VALUE_REGEX =
  /^[<>≤≥]?\s*\d+(?:\.\d+)?\s*(?:-|~|～|—|–|至)\s*\d+(?:\.\d+)?$/;

const KNOWN_UNIT_REQUIRED_KEYWORDS = [
  'wbc',
  'rbc',
  'hgb',
  'hct',
  'plt',
  'mcv',
  'mch',
  'mchc',
  'alt',
  'ast',
  'alp',
  'alkp',
  'ggt',
  'tbil',
  'dbil',
  'tp',
  'alb',
  'glob',
  'bun',
  'crea',
  'creatinine',
  'phos',
  'ca',
  'glu',
  'chol',
  'trig',
  'amy',
  'lipa',
  'crp',
  'saa',
  '肌酐',
  '尿素',
  '丙氨酸',
  '天门冬',
  '碱性磷酸酶',
  '白细胞',
  '红细胞',
  '血红蛋白',
  '血小板',
  '白蛋白',
  '总蛋白',
  '球蛋白',
  '总胆红素',
  '血糖',
  '甘油三酯',
  '胆固醇',
  '淀粉酶',
  '脂肪酶',
];

function cleanToken(value: unknown): string {
  return String(value ?? '')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripWrappingFlagParens(raw: string): string {
  return raw
    .trim()
    .replace(/^[（(【\[]\s*/, '')
    .replace(/\s*[）)】\]]$/, '')
    .trim();
}

export function normalizeLabFlag(rawFlag: unknown): string {
  const cleaned = stripWrappingFlagParens(cleanToken(rawFlag));
  if (!cleaned) return '';
  const upper = cleaned.toUpperCase();
  if (HIGH_FLAG_EXACT.has(cleaned) || HIGH_FLAG_EXACT.has(upper)) {
    return '偏高';
  }
  if (LOW_FLAG_EXACT.has(cleaned) || LOW_FLAG_EXACT.has(upper)) {
    return '偏低';
  }
  if (cleaned === '强阳性' || cleaned === '强阳') return '强阳性';
  if (cleaned === '弱阳性' || cleaned === '弱阳') return '弱阳性';
  if (cleaned === 'POS' || cleaned === 'POSITIVE' || cleaned === '阳性') {
    return '阳性';
  }
  if (/^\+{1,4}$/.test(cleaned)) {
    return cleaned;
  }
  if (cleaned === '*' || upper === 'ABNORMAL' || upper === 'CRITICAL') {
    return '异常';
  }
  if (POSITIVE_ABNORMAL_EXACT.has(cleaned) || POSITIVE_ABNORMAL_EXACT.has(upper)) {
    return cleaned;
  }
  if (NORMAL_NEGATIVE_EXACT.has(cleaned) || NORMAL_NEGATIVE_EXACT.has(upper)) {
    return cleaned === '-' || upper === 'NEG' || upper === 'NEGATIVE'
      ? '阴性'
      : '正常';
  }
  return cleaned;
}

export function isAbnormalLabFlag(flag: unknown): boolean {
  const cleaned = stripWrappingFlagParens(cleanToken(flag));
  if (!cleaned) return false;
  const upper = cleaned.toUpperCase();
  if (NORMAL_NEGATIVE_EXACT.has(cleaned) || NORMAL_NEGATIVE_EXACT.has(upper)) {
    return false;
  }
  if (
    HIGH_FLAG_EXACT.has(cleaned) ||
    HIGH_FLAG_EXACT.has(upper) ||
    LOW_FLAG_EXACT.has(cleaned) ||
    LOW_FLAG_EXACT.has(upper) ||
    POSITIVE_ABNORMAL_EXACT.has(cleaned) ||
    POSITIVE_ABNORMAL_EXACT.has(upper)
  ) {
    return true;
  }
  return /^(偏高|偏低|高|低|阳性|强阳性|弱阳性|异常|\+{1,4}|[↑↓]+)$/.test(
    cleaned,
  );
}

/**
 * 保留括号区分（如 "(总钙)" vs "(离子钙)"、"(37℃)" vs "(体温校正)"），
 * 只去掉前缀编号与统一全半角括号和空白。
 */
export function normalizeLabItemKey(name: unknown): string {
  return cleanToken(name)
    .replace(/^[\d]+\s*[.、)\]]\s*/, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function normalizeLabValueKey(value: unknown, unit?: unknown): string {
  const v = cleanToken(value)
    .replace(/[（(](偏高|偏低|高|低|正常|阴性|阳性|强阳性|弱阳性|异常|H|L|HIGH|LOW)[）)]/gi, '')
    .replace(/\s+/g, '')
    .toLowerCase();
  const u = cleanToken(unit).replace(/\s+/g, '').toLowerCase();
  return u ? `${v}|${u}` : v;
}

/**
 * 判断一行纯文本是不是分组小标题（而不是化验行）。
 *
 * 定性结果（如「尿蛋白(PRO) 阴性」「犬胰腺炎试纸(cPL) 阳性」「隐血 +++」「酮体 未检出」）
 * 绝对不能被当成分组标题 —— 它们本身就是化验指标行。
 */
export function isLabTitleLine(line: string): boolean {
  const text = cleanToken(line);
  if (!text) return false;
  if (text.length > 32) return false;
  if (/\d/.test(text)) return false;
  if (/[：:]\s*\S/.test(text)) return false;

  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    const lastToken = stripWrappingFlagParens(tokens[tokens.length - 1]);
    if (
      QUALITATIVE_TOKEN_REGEX.test(lastToken) ||
      isAbnormalLabFlag(lastToken)
    ) {
      return false;
    }
    if (tokens.length >= 3) return false;
  }

  return !QUALITATIVE_TOKEN_REGEX.test(text);
}

function splitValueUnitAndRef(rawRest: string): {
  value: string;
  unit: string;
  refRange: string;
  flag: string;
} {
  let rest = cleanToken(rawRest);
  let flag = '';
  let refRange = '';

  // 先剥参考范围 [a-b] / （参考范围：a-b） / 参考: a-b
  const refBracketMatch = rest.match(
    /(?:[（(\[]\s*)?(?:参考(?:范围|区间|值)?[：:\s]*)([<>≤≥]?\s*\d+(?:\.\d+)?\s*(?:-|~|～|—|–|至)\s*\d+(?:\.\d+)?|[<>≤≥]\s*\d+(?:\.\d+)?)(?:\s*[）)\]])?/i,
  );
  if (refBracketMatch && refBracketMatch.index !== undefined) {
    const matched = refBracketMatch[0];
    // 只有当明确标着"参考"或括号包裹范围时才剥离，防止把数值本身当范围
    if (
      /参考/.test(matched) ||
      /^[（(\[]/.test(matched.trim())
    ) {
      refRange = cleanToken(refBracketMatch[1]);
      rest = cleanToken(
        rest.slice(0, refBracketMatch.index) +
          ' ' +
          rest.slice(refBracketMatch.index + matched.length),
      );
    }
  }

  // 识别括号包着的或末尾独立异常标记
  const parenFlagMatch = rest.match(
    /[（(]\s*(偏高|偏低|高|低|正常|阴性|阳性|强阳性|弱阳性|异常|危急|HIGH|LOW|HI|LO|POS|NEG|[HL]|[↑↓]{1,2}|[+]{1,4})\s*[）)]\s*$/i,
  );
  if (parenFlagMatch && parenFlagMatch.index !== undefined) {
    flag = normalizeLabFlag(parenFlagMatch[1]);
    rest = cleanToken(rest.slice(0, parenFlagMatch.index));
  } else {
    const tokens = rest.split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      const tail = tokens[tokens.length - 1];
      const normTail = normalizeLabFlag(tail);
      if (
        tokens.length >= 2 &&
        (isAbnormalLabFlag(tail) ||
          NORMAL_NEGATIVE_EXACT.has(stripWrappingFlagParens(tail).toUpperCase()) ||
          NORMAL_NEGATIVE_EXACT.has(stripWrappingFlagParens(tail)))
      ) {
        flag = normTail;
        rest = tokens.slice(0, -1).join(' ');
      }
    }
  }

  // 多组数值（个数: ... 浓度: ... 百分比: ...）整体保留为 value
  if (/^(?:个数|浓度|百分比)\s*[:：]/.test(rest)) {
    return { value: rest, unit: '', refRange, flag };
  }

  // 常见"数值 单位"拆分，例如 "144 U/L" 或 "10.2 x 10^9/L"（允许数值与单位紧连）
  const numUnitMatch = rest.match(
    /^([<>≤≥]?\s*[-+]?\d+(?:\.\d+)?(?:\s*:\s*\d+(?:\.\d+)?)?)\s*(.+)$/,
  );
  if (numUnitMatch) {
    const candidateValue = cleanToken(numUnitMatch[1]);
    let tail = cleanToken(numUnitMatch[2]);
    const rangeTail = tail.match(
      /^(?:[（(\[]\s*)?(?:参考(?:范围|区间|值)?[：:\s]*)?(\d+(?:\.\d+)?\s*(?:-|~|～|—|–|至)\s*\d+(?:\.\d+)?)(?:\s*[）)\]])?$/,
    );
    if (rangeTail && /参考|^[（(\[]/.test(tail)) {
      refRange = refRange || cleanToken(rangeTail[1]);
      tail = '';
    }
    // 如果 tail 开头还是异常标，优先拆出来
    const tailTokens = tail.split(/\s+/).filter(Boolean);
    if (
      tailTokens.length >= 1 &&
      !flag &&
      (isAbnormalLabFlag(tailTokens[0]) ||
        QUALITATIVE_TOKEN_REGEX.test(tailTokens[0]))
    ) {
      flag = normalizeLabFlag(tailTokens[0]);
      return {
        value: candidateValue,
        unit: tailTokens.slice(1).join(' '),
        refRange,
        flag,
      };
    }
    return {
      value: candidateValue,
      unit: tail,
      refRange,
      flag,
    };
  }

  // 定性值作为 value，同时若为阳性/阴性可反映为 flag
  if (QUALITATIVE_TOKEN_REGEX.test(rest) && !flag) {
    const norm = normalizeLabFlag(rest);
    return {
      value: rest,
      unit: '',
      refRange,
      flag: isAbnormalLabFlag(norm) ? norm : norm === '阴性' ? '正常' : '',
    };
  }

  return { value: rest, unit: '', refRange, flag };
}

/**
 * 解析兼容文本（逐项一行）为结构化化验列表。
 */
export function parseLabTextToStructuredItems(
  text: string | null | undefined,
  defaultPage?: number,
): StructuredLabItem[] {
  const rawLines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const items: StructuredLabItem[] = [];
  let currentGroup = '';

  for (const line of rawLines) {
    if (isLabTitleLine(line)) {
      currentGroup = line.replace(/[：:]\s*$/, '');
      continue;
    }

    // 尝试定位“名称”与“数值”的分界
    const colonSplit = line.match(/^([^：:]{1,40})[：:]\s*(.+)$/);
    let name = '';
    let rest = '';

    if (colonSplit && !/^(?:个数|浓度|百分比)\s*[:：]/.test(colonSplit[1])) {
      name = cleanToken(colonSplit[1]);
      rest = cleanToken(colonSplit[2]);
    } else {
      const firstNumOrMulti = line.match(
        /^(.+?)\s+((?:个数|浓度|百分比)\s*[:：].+|[<>≤≥]?\s*[-+]?\d+(?:\.\d+)?(?:\s*:\s*\d+)?(?:\s+.*)?)$/,
      );
      if (firstNumOrMulti) {
        name = cleanToken(firstNumOrMulti[1]);
        rest = cleanToken(firstNumOrMulti[2]);
      } else {
        const qualMatch = line.match(
          /^(.+?)\s+(阴性|阳性|弱阳性|强阳性|弱阳|强阳|可疑|未检出|正常|微量|[+\-±]{1,4}|NEG|NEGATIVE|POS|POSITIVE|TRACE)(.*)$/i,
        );
        if (qualMatch) {
          name = cleanToken(qualMatch[1]);
          rest = cleanToken(`${qualMatch[2]} ${qualMatch[3] || ''}`);
        } else {
          // 无法拆出两列，整行作项（保留不丢失）
          items.push({
            group: currentGroup || undefined,
            name: line,
            value: '',
            page: defaultPage ?? undefined,
            rawLine: line,
          });
          continue;
        }
      }
    }

    const parsed = splitValueUnitAndRef(rest);
    const flag = parsed.flag;
    items.push({
      group: currentGroup || undefined,
      name,
      value: parsed.value,
      unit: parsed.unit || undefined,
      refRange: parsed.refRange || undefined,
      flag: flag || undefined,
      abnormal: isAbnormalLabFlag(flag),
      page: defaultPage ?? undefined,
      rawLine: line,
    });
  }

  return items;
}

/**
 * 规范化模型或前端传入的 structured labItems，并与文本回溯合并（保证零丢失）。
 */
export function normalizeStructuredLabItems(
  rawItems: unknown,
  fallbackText?: string | null,
  defaultPage?: number,
): StructuredLabItem[] {
  const fromArray: StructuredLabItem[] = [];
  if (Array.isArray(rawItems)) {
    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Record<string, unknown>;
      const name = cleanToken(item.name || item.itemName);
      if (!name) continue;
      let value = cleanToken(item.value);
      let unit = cleanToken(item.unit);
      const refRange = cleanToken(item.refRange || item.referenceRange);
      let flag = normalizeLabFlag(item.flag);

      // 如果 value 末尾带着 H/L/↑/↓ 等标记且 flag 为空，自动拆分并识别
      if (value && !flag) {
        const inline = value.match(
          /^(.+?)\s*[（(]?\s*(偏高|偏低|HIGH|LOW|HI|LO|POS|NEG|[HL]|[↑↓]{1,2}|[+]{1,4}|阳性|弱阳性|强阳性|异常)\s*[）)]?\s*$/i,
        );
        if (inline && inline[1] && !QUALITATIVE_TOKEN_REGEX.test(value)) {
          value = cleanToken(inline[1]);
          flag = normalizeLabFlag(inline[2]);
        }
      }
      if (!flag && QUALITATIVE_TOKEN_REGEX.test(value)) {
        const normQual = normalizeLabFlag(value);
        if (isAbnormalLabFlag(normQual)) flag = normQual;
      }
      if (!unit && value) {
        const vu = splitValueUnitAndRef(value);
        if (vu.unit && vu.value) {
          value = vu.value;
          unit = vu.unit;
        }
      }

      const page =
        typeof item.page === 'number' && Number.isFinite(item.page)
          ? item.page
          : defaultPage;

      fromArray.push({
        group: cleanToken(item.group) || undefined,
        name,
        value,
        unit: unit || undefined,
        refRange: refRange || undefined,
        flag: flag || undefined,
        abnormal: Boolean(item.abnormal) || isAbnormalLabFlag(flag),
        page: page ?? undefined,
        doubtReason: cleanToken(item.doubtReason) || undefined,
        rawLine: cleanToken(item.rawLine) || undefined,
      });
    }
  }

  const fromText = parseLabTextToStructuredItems(fallbackText, defaultPage);
  if (fromArray.length === 0) return fromText;
  if (fromText.length === 0) return fromArray;

  // 若两份都有，用 text 补足 array 里可能遗漏的项目（按保留括号后的 normalized key 对齐）
  const existingKeys = new Set(
    fromArray.map((item) => normalizeLabItemKey(item.name)),
  );
  const merged = [...fromArray];
  for (const textItem of fromText) {
    const key = normalizeLabItemKey(textItem.name);
    if (!key || existingKeys.has(key)) continue;
    existingKeys.add(key);
    merged.push(textItem);
  }
  return merged;
}

/**
 * 合并/去重多页化验项：
 * - 严格保留括号（总钙 vs 离子钙 绝不合并）
 * - 同项同值去重（保留信息更全的一条）
 * - 同项跨页不同值 → 两条都保留，并标黄提醒核对
 */
export function dedupeStructuredLabItems(
  items: StructuredLabItem[],
): StructuredLabItem[] {
  const result: StructuredLabItem[] = [];
  const byName = new Map<string, StructuredLabItem[]>();

  for (const raw of items) {
    const name = cleanToken(raw.name);
    if (!name) continue;
    const item: StructuredLabItem = {
      ...raw,
      name,
      value: cleanToken(raw.value),
      unit: cleanToken(raw.unit) || undefined,
      refRange: cleanToken(raw.refRange) || undefined,
      flag: normalizeLabFlag(raw.flag) || undefined,
    };
    item.abnormal = Boolean(item.abnormal) || isAbnormalLabFlag(item.flag);

    const key = normalizeLabItemKey(name);
    const valueKey = normalizeLabValueKey(item.value, item.unit);
    const existingList = byName.get(key) ?? [];

    const exactMatch = existingList.find(
      (prev) =>
        normalizeLabValueKey(prev.value, prev.unit) === valueKey &&
        cleanToken(prev.group) === cleanToken(item.group),
    );
    if (exactMatch) {
      // 保留信息更完整的一份（例如补齐 refRange / unit / flag）
      if (!exactMatch.refRange && item.refRange) {
        exactMatch.refRange = item.refRange;
      }
      if (!exactMatch.unit && item.unit) exactMatch.unit = item.unit;
      if (!exactMatch.flag && item.flag) {
        exactMatch.flag = item.flag;
        exactMatch.abnormal = isAbnormalLabFlag(item.flag);
      }
      continue;
    }

    const crossPageConflict = existingList.find(
      (prev) =>
        prev.page &&
        item.page &&
        prev.page !== item.page &&
        normalizeLabValueKey(prev.value, prev.unit) !== valueKey,
    );
    if (crossPageConflict) {
      const conflictHint = '同一指标跨页数值不一致，请对照原图确认';
      crossPageConflict.doubtReason = crossPageConflict.doubtReason
        ? `${crossPageConflict.doubtReason}；${conflictHint}`
        : conflictHint;
      item.doubtReason = item.doubtReason
        ? `${item.doubtReason}；${conflictHint}`
        : conflictHint;
    }

    existingList.push(item);
    byName.set(key, existingList);
    result.push(item);
  }

  return result;
}

function parseNumericValue(value: string): number | null {
  const cleaned = cleanToken(value).replace(/^[<>≤≥]\s*/, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseNumericRefRange(
  refRange: string,
): { min?: number; max?: number } | null {
  const cleaned = cleanToken(refRange).replace(/\s+/g, '');
  if (!cleaned) return null;
  const between = cleaned.match(/^(-?\d+(?:\.\d+)?)[-~～—–至](-?\d+(?:\.\d+)?)$/);
  if (between) {
    const min = Number(between[1]);
    const max = Number(between[2]);
    if (Number.isFinite(min) && Number.isFinite(max) && min <= max) {
      return { min, max };
    }
  }
  const upper = cleaned.match(/^[<≤](-?\d+(?:\.\d+)?)$/);
  if (upper) {
    const max = Number(upper[1]);
    return Number.isFinite(max) ? { max } : null;
  }
  const lower = cleaned.match(/^[>≥](-?\d+(?:\.\d+)?)$/);
  if (lower) {
    const min = Number(lower[1]);
    return Number.isFinite(min) ? { min } : null;
  }
  return null;
}

function needsUnitCheck(item: StructuredLabItem): boolean {
  if (item.unit) return false;
  const num = parseNumericValue(item.value);
  if (num === null) return false;
  if (/(?:%|比值|比例|比重|sg\b|ph\b|ratio)/i.test(item.name)) return false;
  const lowerName = item.name.toLowerCase();
  return KNOWN_UNIT_REQUIRED_KEYWORDS.some((kw) => lowerName.includes(kw));
}

function hasDecimalOrderDoubt(item: StructuredLabItem): string | null {
  const num = parseNumericValue(item.value);
  if (num === null) return null;
  const lower = `${item.name} ${item.unit || ''}`.toLowerCase();

  if (num < 0 && !/(阴|anion|剩余碱|\bbe\b)/i.test(lower)) {
    return '指标数值为负，建议对照原图核对';
  }
  if (/10\^12/.test(lower) && (num > 25 || num < 0.5)) {
    return '数值量级与常见红细胞范围差异较大，建议核对小数点';
  }
  if (/(?:hct|压积)/.test(lower) && /%/.test(lower) && num > 95) {
    return '血细胞比容超过 95%，建议核对小数点';
  }
  if (/(?:alb|白蛋白)/.test(lower) && /g\/l/.test(lower) && num > 80) {
    return '白蛋白数值偏离常见 g/L 量级，建议核对小数点或单位';
  }
  if (/(?:^|\b)ph(?:\b|$)/.test(lower) && (num < 4 || num > 9.5)) {
    return '酸碱度数值罕见，建议对照原图确认';
  }

  // 有参考范围时，偏离上限 10 倍或下限 1/10 也提示小数点核对
  const range = parseNumericRefRange(item.refRange || '');
  if (range?.max && range.max > 0 && num >= range.max * 10) {
    return '数值达到参考上限 10 倍以上，请核对小数点或单位';
  }
  if (range?.min && range.min > 1 && num > 0 && num <= range.min / 10) {
    return '数值低于参考下限 1/10，请核对小数点或单位';
  }
  return null;
}

/**
 * 执行前 4 类指标级自动疑点自检（返回带 doubtReason 的新数组）。
 */
export function evaluateLabDoubts(
  items: StructuredLabItem[],
  aiWarnings: string[] = [],
): StructuredLabItem[] {
  const lowerWarnings = aiWarnings.map((w) => cleanToken(w).toLowerCase());

  return items.map((raw) => {
    const item: StructuredLabItem = { ...raw };
    const reasons: string[] = item.doubtReason ? [item.doubtReason] : [];

    // 1. AI 自报模糊 / 漏值
    if (
      !item.value ||
      /[?？]|看不清|模糊|未测|不详/.test(item.value) ||
      lowerWarnings.some((w) => {
        const shortName = normalizeLabItemKey(item.name).replace(/\([^)]*\)/g, '');
        return (
          (shortName.length >= 2 && w.includes(shortName)) ||
          w.includes(item.name.toLowerCase())
        );
      })
    ) {
      reasons.push('照片局部模糊或 AI 提示需核对该项数值');
    }

    // 2. 疑似把参考范围错填进数值列
    const valClean = cleanToken(item.value).replace(/\s+/g, '');
    const refClean = cleanToken(item.refRange).replace(/\s+/g, '');
    if (
      (refClean && valClean && valClean === refClean) ||
      RANGE_IN_VALUE_REGEX.test(cleanToken(item.value))
    ) {
      reasons.push('数值疑似误抄成了参考范围，请对照原图确认');
    }

    // 3. 数值与参考范围 / 异常标记冲突
    const num = parseNumericValue(item.value);
    const range = parseNumericRefRange(item.refRange || '');
    if (num !== null && range) {
      const above = range.max !== undefined && num > range.max;
      const below = range.min !== undefined && num < range.min;
      const inRange = !above && !below;
      const abnormal = Boolean(item.abnormal) || isAbnormalLabFlag(item.flag);
      const normFlag = normalizeLabFlag(item.flag);

      if ((above || below) && !abnormal) {
        reasons.push('数值超出参考范围但未标异常，请核对');
      } else if (
        inRange &&
        (normFlag === '偏高' || normFlag === '偏低' || item.abnormal === true)
      ) {
        reasons.push('数值在参考范围内但标了异常，请核对');
      }
    }

    // 4. 缺单位或 10 倍小数点存疑
    if (needsUnitCheck(item)) {
      reasons.push('缺少单位，建议对照原件确认');
    } else {
      const decimalDoubt = hasDecimalOrderDoubt(item);
      if (decimalDoubt) reasons.push(decimalDoubt);
    }

    const dedupedReasons = Array.from(new Set(reasons.filter(Boolean)));
    if (dedupedReasons.length > 0) {
      item.doubtReason = dedupedReasons.join('；');
    }
    return item;
  });
}

function normalizeComparablePetName(name: string | null | undefined): string {
  return cleanToken(name)
    .replace(/[（(][^)）]*[)）]/g, '')
    .replace(/[·•.\s_-]/g, '')
    .toLowerCase();
}

/**
 * 5. 跨页宠物名字或检查日期不一致自检。
 */
export function evaluateCrossPageEntityConsistency(
  input: CrossPageConsistencyInput,
): CrossPageConsistencyWarning[] {
  const warnings: CrossPageConsistencyWarning[] = [];
  const expectedDog = normalizeComparablePetName(input.dogName);
  const namedPages = input.pages
    .map((p) => ({
      page: p.page,
      raw: cleanToken(p.patientName),
      norm: normalizeComparablePetName(p.patientName),
    }))
    .filter((p) => p.norm.length > 0);

  if (expectedDog) {
    const mismatched = namedPages.filter((p) => p.norm !== expectedDog);
    if (mismatched.length > 0) {
      warnings.push({
        kind: 'patient_name_mismatch',
        pages: mismatched.map((p) => p.page),
        message: `第 ${mismatched.map((p) => p.page).join('、')} 页报告上的宠物名（${mismatched.map((p) => p.raw).join('、')}）与当前狗狗「${input.dogName}」不一致，请确认是否同一只狗`,
      });
    }
  } else if (new Set(namedPages.map((p) => p.norm)).size > 1) {
    warnings.push({
      kind: 'patient_name_mismatch',
      pages: namedPages.map((p) => p.page),
      message: `多页报告识别出的宠物名字不一致（${Array.from(new Set(namedPages.map((p) => p.raw))).join(' / ')}），请核对`,
    });
  }

  const datedPages = input.pages
    .map((p) => ({ page: p.page, date: cleanToken(p.date) }))
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date));
  const distinctDates = Array.from(new Set(datedPages.map((p) => p.date)));
  if (distinctDates.length > 1) {
    warnings.push({
      kind: 'date_mismatch',
      pages: datedPages.map((p) => p.page),
      message: `多页报告的日期不一致（${distinctDates.join('、')}），请确认是否同一次检查`,
    });
  }

  return warnings;
}

/**
 * 把结构化化验列表重新生成兼容旧端阅读的纯文本 `labValues`。
 *
 * 2026-12-15 优化：
 *   - 按首次出现的分组名归并同组指标（避免单行表格编辑或异常重排把「生化/血常规」标题打碎）；
 *   - 不把 `[参考 ...]` 拼进纯文本（参考范围保留在 `labItems` 结构化 JSON 中，避免破坏老端数值列排版）。
 */
export function formatStructuredLabItemsToText(
  items: StructuredLabItem[],
): string {
  if (!Array.isArray(items) || items.length === 0) return '';

  const groupedOrder: string[] = [];
  const groupedItems = new Map<string, StructuredLabItem[]>();

  for (const item of items) {
    const group = cleanToken(item.group);
    if (!groupedItems.has(group)) {
      groupedOrder.push(group);
      groupedItems.set(group, []);
    }
    groupedItems.get(group)!.push(item);
  }

  const lines: string[] = [];
  for (const group of groupedOrder) {
    const bucket = groupedItems.get(group) || [];
    if (bucket.length === 0) continue;
    if (group) {
      lines.push(group);
    }
    for (const item of bucket) {
      const parts = [cleanToken(item.name)];
      if (item.value) parts.push(cleanToken(item.value));
      if (item.unit) parts.push(cleanToken(item.unit));
      const flagText = normalizeLabFlag(item.flag);
      const flagSuffix =
        flagText && flagText !== '正常' && flagText !== '阴性'
          ? `（${flagText}）`
          : '';
      lines.push(`${parts.join(' ')}${flagSuffix}`.trim());
    }
  }

  return lines.join('\n');
}

const LAB_PANEL_CLASSIFIERS: ReadonlyArray<{
  label: string;
  pattern: RegExp;
}> = [
  {
    label: '肝胆',
    pattern:
      /(?:^|[^a-z])(alt|ast|alp|alkp|ggt|tbil|dbil|ibil|tba|alb|tp|glob)(?:$|[^a-z])|丙氨酸|天门冬|碱性磷酸酶|谷氨酰|胆红素|胆汁酸|白蛋白|总蛋白|球蛋白/i,
  },
  {
    label: '血脂',
    pattern: /(?:^|[^a-z])(tg|trig|tc|chol|hdl|ldl)(?:$|[^a-z])|甘油三酯|胆固醇/i,
  },
  {
    label: '肾功',
    pattern:
      /(?:^|[^a-z])(bun|urea|crea|creatinine|sdma)(?:$|[^a-z])|尿素|肌酐/i,
  },
  {
    label: '胰腺',
    pattern:
      /(?:^|[^a-z])(amy|amyl|lipa|cpl)(?:$|[^a-z])|淀粉酶|脂肪酶|胰/i,
  },
  {
    label: '电解质',
    pattern:
      /(?:^|[^a-z])(phos|ca|mg|na|k|cl)(?:\+|-|$|[^a-z])|血磷|无机磷|总钙|离子钙|血钾|血钠|血镁|血氯|^磷$|^钙$|^镁$|^钠$|^钾$|^氯$/i,
  },
  {
    label: '血糖',
    pattern: /(?:^|[^a-z])(glu|fru)(?:$|[^a-z])|血糖|果糖胺/i,
  },
  {
    label: '血常规',
    pattern:
      /(?:^|[^a-z])(wbc|rbc|hgb|hct|plt|mcv|mch|mchc|mon|neu|lym|eos|bas)(?:%|#|$|[^a-z])|白细胞|红细胞|血红蛋白|血小板|单核|中性粒|淋巴/i,
  },
  {
    label: '尿检',
    pattern: /尿|比重|(?:^|[^a-z])usg(?:$|[^a-z])/i,
  },
];

function classifyLabItemPanel(item: StructuredLabItem): string | null {
  const probe = cleanToken(item.name);
  if (!probe) return null;
  for (const entry of LAB_PANEL_CLASSIFIERS) {
    if (entry.pattern.test(probe)) return entry.label;
  }
  return null;
}

function detectBorderlineHint(item: StructuredLabItem): string | null {
  const num = parseNumericValue(item.value);
  const range = parseNumericRefRange(item.refRange || '');
  if (
    num === null ||
    !range ||
    range.min === undefined ||
    range.max === undefined ||
    range.max <= range.min
  ) {
    return null;
  }
  if (num < range.min || num > range.max) return null;
  const span = range.max - range.min;
  if ((num - range.min) / span <= 0.12) {
    return `${item.name} ${item.value}贴近下限`;
  }
  if ((range.max - num) / span <= 0.12) {
    return `${item.name} ${item.value}贴近上限`;
  }
  return null;
}

export function summarizeStructuredLabItems(
  rawItems: unknown,
  fallbackText?: string | null,
): LabSummaryResult {
  const items = normalizeStructuredLabItems(rawItems, fallbackText);
  const abnormalItems: StructuredLabItem[] = [];
  const normalPanelsSeen = new Set<string>();
  const abnormalPanelsSeen = new Set<string>();
  const borderlineHints: string[] = [];

  for (const item of items) {
    const isAbn = Boolean(item.abnormal) || isAbnormalLabFlag(item.flag);
    const panel = classifyLabItemPanel(item);
    if (isAbn) {
      abnormalItems.push(item);
      if (panel) abnormalPanelsSeen.add(panel);
    } else {
      if (panel) normalPanelsSeen.add(panel);
      const borderline = detectBorderlineHint(item);
      if (borderline && borderlineHints.length < 3) {
        borderlineHints.push(borderline);
      }
    }
  }

  const fullyNormalPanels = LAB_PANEL_CLASSIFIERS.map((c) => c.label).filter(
    (label) => normalPanelsSeen.has(label) && !abnormalPanelsSeen.has(label),
  );
  const doubtCount = items.filter((item) => Boolean(item.doubtReason)).length;

  const previewParts = abnormalItems.slice(0, 3).map((item) => {
    const flag = normalizeLabFlag(item.flag) || '异常';
    const val = item.value ? ` ${item.value}${item.unit ? item.unit : ''}` : '';
    return `${item.name}${val}（${flag}）`;
  });

  let previewText = '';
  if (abnormalItems.length > 0) {
    const base =
      previewParts.join('、') +
      (abnormalItems.length > 3 ? ` 等 ${abnormalItems.length} 项异常` : '');
    const normalPanelClause =
      fullyNormalPanels.length > 0
        ? `；另已检${fullyNormalPanels.join('、')}均正常`
        : '';
    const borderlineClause =
      borderlineHints.length > 0 ? `（临界：${borderlineHints.join('、')}）` : '';
    previewText = `${base}${normalPanelClause}${borderlineClause}`;
  } else if (items.length > 0) {
    const panelClause =
      fullyNormalPanels.length > 0 ? `（含${fullyNormalPanels.join('、')}）` : '';
    const borderlineClause =
      borderlineHints.length > 0 ? `；临界：${borderlineHints.join('、')}` : '';
    previewText = `共 ${items.length} 项指标均在参考范围${panelClause}${borderlineClause}`;
  }

  return {
    totalCount: items.length,
    abnormalCount: abnormalItems.length,
    abnormalItems,
    doubtCount,
    previewText,
  };
}
