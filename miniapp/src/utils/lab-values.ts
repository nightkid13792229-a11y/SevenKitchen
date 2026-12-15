/**
 * 化验数值的解析（2026-10-04）。
 *
 * 老板实测提的三个排版问题：
 *   · "血细胞形态学检查这一块的排版，为什么会强行分割成两列？"
 *   · "并且将浓度一拆为二？"
 *   · "并且字体大小也有区别呢？"
 *
 * 根因不在排版，在**切分**：形态学/分类这类报告一行并排三组数
 * （个数 / 浓度 / 百分比），原来却按"第一个数字前面就是项目名"来切 ——
 * 于是切在了 `10^12/L` 前面：
 *
 *   项目名 = 正常红细胞 个数:2292个/56张 浓度:1.47 x     ← 浓度被腰斩
 *   数值   = 10^12/L 百分比:26.62
 *
 * 然后被塞进左右两栏，就成了老板截图里那个样子。
 *
 * 这里把整行的解析收成纯函数，方便单独测（组件里只留展示）。
 */

export interface LabValuePart {
  /** 这一组数的标签（个数 / 浓度 / 百分比 / 参考值…）；没有标签时为空串 */
  label: string
  /** 这一组的值（已做"数字与单位不拆行"处理） */
  text: string
}

export interface LabRow {
  name: string
  value: string
  flag: string
  /** 数值被拆成的几组「标签 + 数值」；只认出一组时为空数组 */
  parts: LabValuePart[]
}

export interface LabBlock {
  title: string
  rows: LabRow[]
  /** 这份报告一共几项 */
  total: number
}

export interface LabAbnormalItem {
  blockTitle: string
  name: string
  shortName: string
  value: string
  flag: string
}

export interface LabHighlightSummary {
  totalCount: number
  abnormalCount: number
  explicitNormalCount: number
  abnormalItems: LabAbnormalItem[]
  previewText: string
}

export interface StructuredLabItem {
  group?: string | null
  name: string
  value: string
  unit?: string | null
  refRange?: string | null
  flag?: string | null
  abnormal?: boolean
  page?: number | null
  doubtReason?: string | null
  rawLine?: string | null
}

export interface CrossPageConsistencyInput {
  dogName?: string | null
  pages: Array<{
    page: number
    patientName?: string | null
    date?: string | null
  }>
}

export interface CrossPageConsistencyWarning {
  kind: 'patient_name_mismatch' | 'date_mismatch'
  pages: number[]
  message: string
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
])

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
])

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
])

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
])

const QUALITATIVE_TOKEN_REGEX =
  /^(阴性|阳性|弱阳性|强阳性|弱阳|强阳|可疑|未检出|正常|微量|少量|中量|大量|[+\-±]{1,4}|NEG|NEGATIVE|POS|POSITIVE|TRACE)$/i

const RANGE_IN_VALUE_REGEX =
  /^[<>≤≥]?\s*\d+(?:\.\d+)?\s*(?:-|~|～|—|–|至)\s*\d+(?:\.\d+)?$/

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
]

function cleanLabToken(value: unknown): string {
  return String(value ?? '')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripWrappingFlagParens(raw: string): string {
  return raw
    .trim()
    .replace(/^[（(【\[]\s*/, '')
    .replace(/\s*[）)】\]]$/, '')
    .trim()
}

export function normalizeLabFlag(rawFlag: unknown): string {
  const cleaned = stripWrappingFlagParens(cleanLabToken(rawFlag))
  if (!cleaned) return ''
  const upper = cleaned.toUpperCase()
  if (HIGH_FLAG_EXACT.has(cleaned) || HIGH_FLAG_EXACT.has(upper)) {
    return '偏高'
  }
  if (LOW_FLAG_EXACT.has(cleaned) || LOW_FLAG_EXACT.has(upper)) {
    return '偏低'
  }
  if (cleaned === '强阳性' || cleaned === '强阳') return '强阳性'
  if (cleaned === '弱阳性' || cleaned === '弱阳') return '弱阳性'
  if (upper === 'POS' || upper === 'POSITIVE' || cleaned === '阳性') {
    return '阳性'
  }
  if (/^\+{1,4}$/.test(cleaned)) {
    return cleaned
  }
  if (cleaned === '*' || upper === 'ABNORMAL' || upper === 'CRITICAL') {
    return '异常'
  }
  if (POSITIVE_ABNORMAL_EXACT.has(cleaned) || POSITIVE_ABNORMAL_EXACT.has(upper)) {
    return cleaned
  }
  if (NORMAL_NEGATIVE_EXACT.has(cleaned) || NORMAL_NEGATIVE_EXACT.has(upper)) {
    return cleaned === '-' || upper === 'NEG' || upper === 'NEGATIVE' || cleaned === '阴性'
      ? '阴性'
      : '正常'
  }
  return cleaned
}

export function isAbnormalLabFlag(flag: string | null | undefined): boolean {
  const cleaned = stripWrappingFlagParens(cleanLabToken(flag))
  if (!cleaned) return false
  const upper = cleaned.toUpperCase()
  if (NORMAL_NEGATIVE_EXACT.has(cleaned) || NORMAL_NEGATIVE_EXACT.has(upper)) {
    return false
  }
  if (
    HIGH_FLAG_EXACT.has(cleaned) ||
    HIGH_FLAG_EXACT.has(upper) ||
    LOW_FLAG_EXACT.has(cleaned) ||
    LOW_FLAG_EXACT.has(upper) ||
    POSITIVE_ABNORMAL_EXACT.has(cleaned) ||
    POSITIVE_ABNORMAL_EXACT.has(upper)
  ) {
    return true
  }
  return /^(偏高|偏低|高|低|阳性|强阳性|弱阳性|异常|\+{1,4}|[↑↓]+)$/.test(cleaned)
}

export function shortLabItemName(name: string): string {
  const cleaned = String(name || '')
    .replace(/^[\d\-.]+\.?\s*/, '')
    .trim()
  const parenMatch = cleaned.match(/[（(]([A-Za-z][A-Za-z0-9%/-]{1,12})[）)]/)
  if (parenMatch) {
    return parenMatch[1]
  }
  return cleaned
}

export function summarizeLabHighlights(text: string | null | undefined): LabHighlightSummary {
  const blocks = parseLabBlocks(String(text || ''))
  let totalCount = 0
  let explicitNormalCount = 0
  const abnormalItems: LabAbnormalItem[] = []

  for (const block of blocks) {
    totalCount += block.total || block.rows.length
    for (const row of block.rows) {
      const normalizedFlag = normalizeLabFlag(row.flag)
      if (normalizedFlag === '正常' || normalizedFlag === '阴性') {
        explicitNormalCount += 1
        continue
      }
      if (!isAbnormalLabFlag(row.flag)) continue
      const displayValue = row.parts.length >= 2
        ? row.parts
            .map((part) => (part.label ? `${part.label}:${part.text}` : part.text))
            .join(' ')
        : row.value
      abnormalItems.push({
        blockTitle: block.title,
        name: row.name,
        shortName: shortLabItemName(row.name),
        value: displayValue,
        flag: row.flag,
      })
    }
  }

  let previewText = ''
  if (abnormalItems.length > 0) {
    const firstTwo = abnormalItems.slice(0, 2)
    const parts = firstTwo.map((item) => {
      const label = item.shortName || item.name || '指标'
      return item.value ? `${label} ${item.value}（${item.flag}）` : `${label}（${item.flag}）`
    })
    const blockTitles = new Set(firstTwo.map((item) => item.blockTitle).filter(Boolean))
    const sameBlock = blockTitles.size === 1 && firstTwo.every((item) => Boolean(item.blockTitle))
    const prefix = sameBlock ? `${firstTwo[0].blockTitle}：` : ''
    const suffix = abnormalItems.length > 2 ? ` 等 ${abnormalItems.length} 项` : ''
    previewText = `${prefix}${parts.join(' · ')}${suffix}`
  }

  return {
    totalCount,
    abnormalCount: abnormalItems.length,
    explicitNormalCount,
    abnormalItems,
    previewText,
  }
}

/**
 * 能在一行里当"数值标签"的词。
 *
 * 只认这几个，不去猜别的 —— 猜错会把一个完整的数值从中间切开，
 * 那比不拆还糟（家长看到的是被腰斩的数字）。
 */
const LAB_VALUE_LABELS = [
  '个数',
  '浓度',
  '百分比',
  '参考范围',
  '参考值',
  '检测结果',
  '结果',
  '单位',
]

/**
 * 能用来分「项目名 | 数值」的词。
 *
 * 比上面窄：`结果`/`单位` 这种太容易出现在项目名里（"…百分比(NEU%)"），
 * 拿它们切名字会把项目名切坏。
 */
const LAB_NAME_BOUNDARY_LABELS = ['个数', '浓度', '百分比', '参考范围', '参考值']

/**
 * 「1.47 x 10^12/L」中间的空格换成不换行空格。
 *
 * 老板原话"将浓度一拆为二"，就是 `1.47 x` 与 `10^12/L` 被折到了两行。
 * 数字和单位必须粘在一起才读得懂。
 */
export function glueLabUnits(text: string): string {
  return String(text || '')
    // 先收拢空白，再粘单位 —— 顺序反了的话 `\s+` 会把刚插进去的不换行空格
    // （\u00A0 也属于 \s）又换回普通空格，等于白做
    .replace(/\s+/g, ' ')
    .replace(/\s*[x×]\s*10\^/g, '\u00A0×10^')
    .trim()
}

/**
 * 「项目名」到哪结束：第一个**真的带数值**的标签出现在哪。
 *
 * 两个必要条件，缺一不可（2026-10-04 实测踩过的坑）：
 *   1. 标签前面是空白或行首 —— `中性分叶核粒细胞百分比(NEU%)` 里的"百分比"
 *      前面是"粒细胞"，那是项目名的一部分，不是数值标签；
 *   2. 标签后面（允许一个冒号/空格）**紧跟数值** —— `百分比(NEU%)` 后面是
 *      "("，那也不是数值标签。
 *
 * @returns 项目名结束的下标；找不到返回 -1
 */
export function findLabNameBoundary(text: string): number {
  const source = String(text || '')
  let boundary = -1

  for (const label of LAB_NAME_BOUNDARY_LABELS) {
    const pattern = new RegExp(`(^|\\s)${label}\\s*[:：]?\\s*(?=[<>≤≥]?[-+]?[\\d.])`, 'g')
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source)) !== null) {
      // 切在标签本身：把前面那个空白留给项目名
      const index = match.index + match[1].length
      if (boundary < 0 || index < boundary) {
        boundary = index
      }
      break
    }
  }

  return boundary
}

/**
 * 把「个数:2292个/56张 浓度:1.47 x 10^12/L 百分比:26.62」
 * 拆成 [{个数,2292个/56张},{浓度,1.47 ×10^12/L},{百分比,26.62}]。
 *
 * 只认出一组（或一组都认不出）时返回空数组 —— 那种行走普通的两栏排版。
 */
export function splitLabValueParts(value: string): LabValuePart[] {
  const text = String(value || '').trim()
  if (!text) return []

  // 标签后面可能带冒号（个数:10个/377张），也可能是空格（个数 10个/377张）
  const pattern = new RegExp(`(${LAB_VALUE_LABELS.join('|')})\\s*[:：]?\\s*`, 'g')
  const hits: { label: string; start: number; end: number }[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    hits.push({ label: match[1], start: match.index, end: match.index + match[0].length })
  }

  if (hits.length < 2) return []

  const parts: LabValuePart[] = []

  // 第一个标签之前还有内容（例如「白细胞 个数 17个/HPF」里的"白细胞"）就并进第一组
  if (hits[0].start > 0) {
    parts.push({ label: '', text: text.slice(0, hits[0].start).trim() })
  }

  for (const [index, hit] of hits.entries()) {
    const next = hits[index + 1]
    const body = text.slice(hit.end, next ? next.start : text.length).trim()
    parts.push({ label: hit.label, text: body })
  }

  return parts
    .map(part => ({ label: part.label, text: glueLabUnits(part.text) }))
    .filter(part => part.label || part.text)
}

/**
 * 报告名判定。
 *
 * 老板 2026-10-04 问："白细胞分类的统计项，为什么总数是 57 项呢？"
 *
 * 原因：原来按"整行有数字就不是报告名"来判，于是**名字里带数字的报告名**
 * （「血液形态学检测报告·九分类52项」「血常规（五分类52项）」）被判成了数值行 ——
 * 它自己变成一个"项目"，后面那份报告几十项又全并进了上一份报告里，
 * 于是「白细胞分类」这一块的项数被撑到五六十，两个报告也糊成一块。
 *
 * 正确的判据不是"有没有数字"，而是"**有没有一个独立的数值**"：
 *   · 「血液形态学检测报告·九分类52项」→ 数字长在词里面（52项），没有独立数值 → 报告名
 *   · 「1.白细胞数(WBC) 8.78 10^9/L」   → 空格后面跟着 8.78        → 数值行
 */
export function isLabTitleLine(line: string): boolean {
  const text = cleanLabToken(line)
  if (!text) return false
  if (text.length > 32) return false
  if (/[：:]\s*\S/.test(text)) return false

  // 空格后面直接跟数字（可带正负号/不等号）：这是"项目 数值"的形状
  if (/\s(?=[<>≤≥]?[-+]?[\d.])/.test(text)) return false

  // 带数值标签（个数:… / 浓度:… / 参考值 …）的也是数值行
  if (findLabNameBoundary(text) >= 0) return false

  // 定性检测结果行（如「尿蛋白(PRO) 阴性」「潜血 +」「cPL 阳性」）不能被误判为分组小标题
  const tokens = text.split(/\s+/).filter(Boolean)
  if (tokens.length >= 2) {
    const lastToken = stripWrappingFlagParens(tokens[tokens.length - 1])
    if (QUALITATIVE_TOKEN_REGEX.test(lastToken) || isAbnormalLabFlag(lastToken)) {
      return false
    }
    if (tokens.length >= 3) return false
  }

  return !QUALITATIVE_TOKEN_REGEX.test(text)
}

const TAIL_FLAG_PATTERN =
  /^(.*?)\s*[（(【\[]?\s*(偏高|偏低|高|低|正常|强阳性|弱阳性|阳性|阴性|异常|危急|HIGH|LOW|NORMAL|POSITIVE|NEGATIVE|POS|NEG|HI|LO|[HL]|\+{1,4}|[↑↓]{1,2}|\*)\s*[）)】\]]?\s*$/i

/** 把「项目 数值 单位（偏高）」或定性行拆成一段 */
export function parseLabRow(line: string): LabRow {
  const text = String(line || '').trim()
  let flag = ''
  let body = text

  // ① 括号/方括号明确包裹在行末的标记
  const bracketFlagMatch = text.match(
    /[（(【\[]\s*(偏高|偏低|高|低|正常|强阳性|弱阳性|阳性|阴性|异常|危急|HIGH|LOW|NORMAL|POSITIVE|NEGATIVE|POS|NEG|HI|LO|[HL]|\+{1,4}|[↑↓]{1,2}|\*)\s*[）)】\]]\s*$/i,
  )
  if (bracketFlagMatch && bracketFlagMatch.index !== undefined) {
    flag = normalizeLabFlag(bracketFlagMatch[1])
    body = text.slice(0, bracketFlagMatch.index).trim()
  } else {
    // ② 无括号时，要求标记前有空白（或箭头紧贴数字后面）
    const spaceFlagMatch = text.match(
      /(?:\s+|(?<=[.%\d]))(HIGH|LOW|NORMAL|POSITIVE|NEGATIVE|POS|NEG|偏高|偏低|强阳性|弱阳性|阳性|阴性|异常|危急|HI|LO|[HL]|[↑↓]{1,2})\s*$/i,
    )
    if (spaceFlagMatch && spaceFlagMatch.index !== undefined) {
      const candidateBody = text.slice(0, spaceFlagMatch.index).trim()
      // 防止把整行「项目 阳性」中的「阳性」剥成空 value；定性值保留在 value 同时带出 flag
      if (/\d/.test(candidateBody) || findLabNameBoundary(candidateBody) >= 0) {
        flag = normalizeLabFlag(spaceFlagMatch[1])
        body = candidateBody
      }
    }
  }

  // ① 先按"数值标签"找项目名到哪结束
  const boundary = findLabNameBoundary(body)
  if (boundary > 0) {
    const name = body.slice(0, boundary).trim()
    const value = body.slice(boundary).trim()
    if (name && value) {
      return { name, value: glueLabUnits(value), flag, parts: splitLabValueParts(value) }
    }
  }

  // ② 老路：项目名与数值之间用空白分隔，第一个"数字/符号开头"的片段起算数值。
  //    排除 `10^9/L` 这种"单位的后半截"被当成数值起点。
  const valueMatch = body.match(/\s(?=[<>≤≥]?[-+]?[\d.])(?!10\^)/)
  if (valueMatch && valueMatch.index !== undefined) {
    const name = body.slice(0, valueMatch.index).trim()
    const value = body.slice(valueMatch.index).trim()
    if (name) {
      return { name, value: glueLabUnits(value), flag, parts: splitLabValueParts(value) }
    }
  }

  // ③ 定性行兜底：「项目 阳性 / 阴性 / + / +++ / 未检出 / 弱阳性」
  const qualMatch = body.match(
    /^(.+?)\s+(强阳性|弱阳性|阳性|阴性|未见异常|未检出|正常|微量|少量|中量|大量|[+\-±]{1,4}|NEG|NEGATIVE|POS|POSITIVE|TRACE)(?:\s+(.*))?$/i,
  )
  if (qualMatch) {
    const name = qualMatch[1].trim()
    const rawQual = qualMatch[2].trim()
    const tail = cleanLabToken(qualMatch[3])
    const value = tail ? `${rawQual} ${tail}` : rawQual
    const resolvedFlag = flag || normalizeLabFlag(rawQual)
    return {
      name,
      value: glueLabUnits(value),
      flag: resolvedFlag,
      parts: [],
    }
  }

  void TAIL_FLAG_PATTERN
  return { name: '', value: body, flag, parts: [] }
}

/**
 * 把整段化验数据解析成分块结构（报告名 + 逐项）。
 *
 * @param text AI 抄下来的原文（逐项一行，每张单子以报告名开头）
 */
export function parseLabBlocks(text: string): LabBlock[] {
  const lines = String(text || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)

  const result: LabBlock[] = []
  let current: LabBlock = { title: '', rows: [], total: 0 }

  for (const line of lines) {
    if (isLabTitleLine(line)) {
      if (current.title || current.rows.length > 0) {
        result.push({ ...current, total: current.rows.length })
      }
      current = { title: line, rows: [], total: 0 }
      continue
    }
    current.rows.push(parseLabRow(line))
  }

  if (current.title || current.rows.length > 0) {
    result.push({ ...current, total: current.rows.length })
  }

  return result
}


export function normalizeLabItemKey(name: unknown): string {
  return cleanLabToken(name)
    .replace(/^[\d]+\s*[.、)\]]\s*/, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
    .toLowerCase()
}

function normalizeLabValueKey(value: unknown, unit?: unknown): string {
  const v = cleanLabToken(value)
    .replace(/[（(](偏高|偏低|高|低|正常|阴性|阳性|强阳性|弱阳性|异常|H|L|HIGH|LOW)[）)]/gi, '')
    .replace(/\s+/g, '')
    .toLowerCase()
  const u = cleanLabToken(unit).replace(/\s+/g, '').toLowerCase()
  return u ? `${v}|${u}` : v
}

function splitValueUnitAndRef(rawRest: string): {
  value: string
  unit: string
  refRange: string
  flag: string
} {
  let rest = cleanLabToken(rawRest)
  let flag = ''
  let refRange = ''

  const refBracketMatch = rest.match(
    /(?:[（(\[]\s*)?(?:参考(?:范围|区间|值)?[：:\s]*)([<>≤≥]?\s*\d+(?:\.\d+)?\s*(?:-|~|～|—|–|至)\s*\d+(?:\.\d+)?|[<>≤≥]\s*\d+(?:\.\d+)?)(?:\s*[）)\]])?/i,
  )
  if (refBracketMatch && refBracketMatch.index !== undefined) {
    const matched = refBracketMatch[0]
    if (/参考/.test(matched) || /^[（(\[]/.test(matched.trim())) {
      refRange = cleanLabToken(refBracketMatch[1])
      rest = cleanLabToken(
        `${rest.slice(0, refBracketMatch.index)} ${rest.slice(refBracketMatch.index + matched.length)}`,
      )
    }
  }

  const endFlagMatch = rest.match(
    /^(.*?)\s*[（(【\[]?\s*(偏高|偏低|高|低|正常|强阳性|弱阳性|阳性|阴性|异常|危急|HIGH|LOW|NORMAL|POSITIVE|NEGATIVE|POS|NEG|HI|LO|[HL]|\+{1,4}|[↑↓]{1,2}|\*)\s*[）)】\]]?\s*$/i,
  )
  if (endFlagMatch && endFlagMatch[1] && !QUALITATIVE_TOKEN_REGEX.test(rest)) {
    rest = cleanLabToken(endFlagMatch[1])
    flag = normalizeLabFlag(endFlagMatch[2])
  }

  if (/^(?:个数|浓度|百分比)\s*[:：]/.test(rest)) {
    return { value: rest, unit: '', refRange, flag }
  }

  const numUnitMatch = rest.match(/^([<>≤≥]?\s*[-+]?\d+(?:\.\d+)?(?:\s*:\s*\d+)?)\s*(.*)$/)
  if (numUnitMatch) {
    const candidateValue = cleanLabToken(numUnitMatch[1])
    let tail = cleanLabToken(numUnitMatch[2])
    const rangeTail = tail.match(
      /^(?:[（(\[]\s*)?(?:参考(?:范围|区间|值)?[：:\s]*)?(\d+(?:\.\d+)?\s*(?:-|~|～|—|–|至)\s*\d+(?:\.\d+)?)(?:\s*[）)\]])?$/,
    )
    if (rangeTail && /参考|^[（(\[]/.test(tail)) {
      refRange = refRange || cleanLabToken(rangeTail[1])
      tail = ''
    }
    const tailTokens = tail.split(/\s+/).filter(Boolean)
    if (
      !flag &&
      tailTokens.length >= 2 &&
      (isAbnormalLabFlag(tailTokens[0]) || QUALITATIVE_TOKEN_REGEX.test(tailTokens[0]))
    ) {
      flag = normalizeLabFlag(tailTokens[0])
      return {
        value: candidateValue,
        unit: tailTokens.slice(1).join(' '),
        refRange,
        flag,
      }
    }
    return {
      value: candidateValue,
      unit: tail,
      refRange,
      flag,
    }
  }

  if (QUALITATIVE_TOKEN_REGEX.test(rest) && !flag) {
    const norm = normalizeLabFlag(rest)
    return {
      value: rest,
      unit: '',
      refRange,
      flag: isAbnormalLabFlag(norm) ? norm : norm === '阴性' ? '正常' : '',
    }
  }

  return { value: rest, unit: '', refRange, flag }
}

export function parseLabTextToStructuredItems(
  text: string | null | undefined,
  defaultPage?: number,
): StructuredLabItem[] {
  const rawLines = String(text ?? '')
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)

  const items: StructuredLabItem[] = []
  let currentGroup = ''

  for (const rowText of rawLines) {
    if (isLabTitleLine(rowText)) {
      currentGroup = rowText.replace(/[：:]\s*$/, '')
      continue
    }

    const colonSplit = rowText.match(/^([^：:]{1,40})[：:]\s*(.+)$/)
    let name = ''
    let rest = ''

    if (colonSplit && !/(?:个数|浓度|百分比)\s*[:：]/.test(colonSplit[1])) {
      name = cleanLabToken(colonSplit[1])
      rest = cleanLabToken(colonSplit[2])
    } else {
      const firstNumOrMulti = rowText.match(
        /^(.+?)\s+((?:个数|浓度|百分比)\s*[:：].+|[<>≤≥]?\s*[-+]?\d+(?:\.\d+)?(?:\s*:\s*\d+)?(?:\s+.*)?)$/,
      )
      if (firstNumOrMulti) {
        name = cleanLabToken(firstNumOrMulti[1])
        rest = cleanLabToken(firstNumOrMulti[2])
      } else {
        const qualMatch = rowText.match(
          /^(.+?)\s+(阴性|阳性|弱阳性|强阳性|弱阳|强阳|可疑|未检出|正常|微量|少量|中量|大量|[+\-±]{1,4}|NEG|NEGATIVE|POS|POSITIVE|TRACE)(.*)$/i,
        )
        if (qualMatch) {
          name = cleanLabToken(qualMatch[1])
          rest = cleanLabToken(`${qualMatch[2]} ${qualMatch[3] || ''}`)
        } else {
          items.push({
            group: currentGroup || undefined,
            name: rowText,
            value: '',
            page: defaultPage ?? undefined,
            rawLine: rowText,
          })
          continue
        }
      }
    }

    const parsed = splitValueUnitAndRef(rest)
    items.push({
      group: currentGroup || undefined,
      name,
      value: parsed.value,
      unit: parsed.unit || undefined,
      refRange: parsed.refRange || undefined,
      flag: parsed.flag || undefined,
      abnormal: isAbnormalLabFlag(parsed.flag),
      page: defaultPage ?? undefined,
      rawLine: rowText,
    })
  }

  return items
}

export function normalizeStructuredLabItems(
  rawItems: unknown,
  fallbackText?: string | null,
  defaultPage?: number,
): StructuredLabItem[] {
  const fromArray: StructuredLabItem[] = []
  if (Array.isArray(rawItems)) {
    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      const name = cleanLabToken(item.name || item.itemName)
      if (!name) continue
      let value = cleanLabToken(item.value)
      let unit = cleanLabToken(item.unit)
      const refRange = cleanLabToken(item.refRange || item.referenceRange)
      let flag = normalizeLabFlag(item.flag)

      if (value && !flag) {
        const inline = value.match(
          /^(.+?)\s*[（(]?\s*(偏高|偏低|HIGH|LOW|HI|LO|POS|NEG|[HL]|[↑↓]{1,2}|[+]{1,4}|阳性|弱阳性|强阳性|异常)\s*[）)]?\s*$/i,
        )
        if (inline && inline[1] && !QUALITATIVE_TOKEN_REGEX.test(value)) {
          value = cleanLabToken(inline[1])
          flag = normalizeLabFlag(inline[2])
        }
      }
      if (!flag && QUALITATIVE_TOKEN_REGEX.test(value)) {
        const normQual = normalizeLabFlag(value)
        if (isAbnormalLabFlag(normQual)) flag = normQual
      }
      if (!unit && value) {
        const vu = splitValueUnitAndRef(value)
        if (vu.unit && vu.value) {
          value = vu.value
          unit = vu.unit
        }
      }

      const page =
        typeof item.page === 'number' && Number.isFinite(item.page)
          ? item.page
          : defaultPage

      fromArray.push({
        group: cleanLabToken(item.group) || undefined,
        name,
        value,
        unit: unit || undefined,
        refRange: refRange || undefined,
        flag: flag || undefined,
        abnormal: Boolean(item.abnormal) || isAbnormalLabFlag(flag),
        page: page ?? undefined,
        doubtReason: cleanLabToken(item.doubtReason) || undefined,
        rawLine: cleanLabToken(item.rawLine) || undefined,
      })
    }
  }

  const fromText = parseLabTextToStructuredItems(fallbackText, defaultPage)
  if (fromArray.length === 0) return fromText
  if (fromText.length === 0) return fromArray

  const existingKeys = new Set(fromArray.map((item) => normalizeLabItemKey(item.name)))
  const merged = [...fromArray]
  for (const textItem of fromText) {
    const key = normalizeLabItemKey(textItem.name)
    if (!key || existingKeys.has(key)) continue
    existingKeys.add(key)
    merged.push(textItem)
  }
  return merged
}

export function dedupeStructuredLabItems(
  items: StructuredLabItem[],
): StructuredLabItem[] {
  const result: StructuredLabItem[] = []
  const byName = new Map<string, StructuredLabItem[]>()

  for (const raw of items) {
    const name = cleanLabToken(raw.name)
    if (!name) continue
    const item: StructuredLabItem = {
      ...raw,
      name,
      value: cleanLabToken(raw.value),
      unit: cleanLabToken(raw.unit) || undefined,
      refRange: cleanLabToken(raw.refRange) || undefined,
      flag: normalizeLabFlag(raw.flag) || undefined,
    }
    item.abnormal = Boolean(item.abnormal) || isAbnormalLabFlag(item.flag)

    const key = normalizeLabItemKey(name)
    const valueKey = normalizeLabValueKey(item.value, item.unit)
    const existingList = byName.get(key) ?? []

    const exactMatch = existingList.find(
      (prev) =>
        normalizeLabValueKey(prev.value, prev.unit) === valueKey &&
        cleanLabToken(prev.group) === cleanLabToken(item.group),
    )
    if (exactMatch) {
      if (!exactMatch.refRange && item.refRange) exactMatch.refRange = item.refRange
      if (!exactMatch.unit && item.unit) exactMatch.unit = item.unit
      if (!exactMatch.flag && item.flag) {
        exactMatch.flag = item.flag
        exactMatch.abnormal = isAbnormalLabFlag(item.flag)
      }
      continue
    }

    const crossPageConflict = existingList.find(
      (prev) =>
        prev.page &&
        item.page &&
        prev.page !== item.page &&
        normalizeLabValueKey(prev.value, prev.unit) !== valueKey,
    )
    if (crossPageConflict) {
      const conflictHint = '同一指标跨页数值不一致，请对照原图确认'
      crossPageConflict.doubtReason = crossPageConflict.doubtReason
        ? `${crossPageConflict.doubtReason}；${conflictHint}`
        : conflictHint
      item.doubtReason = item.doubtReason
        ? `${item.doubtReason}；${conflictHint}`
        : conflictHint
    }

    existingList.push(item)
    byName.set(key, existingList)
    result.push(item)
  }

  return result
}

function parseNumericValue(value: string): number | null {
  const cleaned = cleanLabToken(value).replace(/^[<>≤≥]\s*/, '')
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : null
}

function parseNumericRefRange(
  refRange: string,
): { min?: number; max?: number } | null {
  const cleaned = cleanLabToken(refRange).replace(/\s+/g, '')
  if (!cleaned) return null
  const between = cleaned.match(/^(-?\d+(?:\.\d+)?)[-~～—–至](-?\d+(?:\.\d+)?)$/)
  if (between) {
    const min = Number(between[1])
    const max = Number(between[2])
    if (Number.isFinite(min) && Number.isFinite(max) && min <= max) {
      return { min, max }
    }
  }
  const upper = cleaned.match(/^[<≤](-?\d+(?:\.\d+)?)$/)
  if (upper) {
    const max = Number(upper[1])
    return Number.isFinite(max) ? { max } : null
  }
  const lower = cleaned.match(/^[>≥](-?\d+(?:\.\d+)?)$/)
  if (lower) {
    const min = Number(lower[1])
    return Number.isFinite(min) ? { min } : null
  }
  return null
}

function needsUnitCheck(item: StructuredLabItem): boolean {
  if (item.unit) return false
  const num = parseNumericValue(item.value)
  if (num === null) return false
  const unitSkipRegex = /(?:%|比值|比例|比重|sg\b|ph\b|ratio)/i
  if (unitSkipRegex.test(item.name)) return false
  const lowerName = item.name.toLowerCase()
  return KNOWN_UNIT_REQUIRED_KEYWORDS.some((kw) => lowerName.includes(kw))
}

function hasDecimalOrderDoubt(item: StructuredLabItem): string | null {
  const num = parseNumericValue(item.value)
  if (num === null) return null
  const lower = `${item.name} ${item.unit || ''}`.toLowerCase()

  const negAllowRegex = /(阴|anion|剩余碱|\bbe\b)/i
  if (num < 0 && !negAllowRegex.test(lower)) {
    return '指标数值为负，建议对照原图核对'
  }
  if (/10\^12/.test(lower) && (num > 25 || num < 0.5)) {
    return '数值量级与常见红细胞范围差异较大，建议核对小数点'
  }
  if (/(?:hct|压积)/.test(lower) && /%/.test(lower) && num > 95) {
    return '血细胞比容超过 95%，建议核对小数点'
  }
  if (/(?:alb|白蛋白)/.test(lower) && /g\/l/.test(lower) && num > 80) {
    return '白蛋白数值偏离常见 g/L 量级，建议核对小数点或单位'
  }
  if (/(?:^|\b)ph\b/.test(lower) && (num < 4 || num > 9.5)) {
    return '酸碱度数值罕见，建议对照原图确认'
  }

  const range = parseNumericRefRange(item.refRange || '')
  if (range?.max && range.max > 0 && num >= range.max * 10) {
    return '数值达到参考上限 10 倍以上，请核对小数点或单位'
  }
  if (range?.min && range.min > 1 && num > 0 && num <= range.min / 10) {
    return '数值低于参考下限 1/10，请核对小数点或单位'
  }
  return null
}

export function evaluateLabDoubts(
  items: StructuredLabItem[],
  aiWarnings: string[] = [],
): StructuredLabItem[] {
  const lowerWarnings = aiWarnings.map((w) => cleanLabToken(w).toLowerCase())

  return items.map((raw) => {
    const item: StructuredLabItem = { ...raw }
    const reasons: string[] = item.doubtReason ? [item.doubtReason] : []

    if (
      !item.value ||
      /[?？]|看不清|模糊|未测|不详/.test(item.value) ||
      lowerWarnings.some((w) => {
        const shortName = normalizeLabItemKey(item.name).replace(/\([^)]*\)/g, '')
        return (
          (shortName.length >= 2 && w.includes(shortName)) ||
          w.includes(item.name.toLowerCase())
        )
      })
    ) {
      reasons.push('照片局部模糊或 AI 提示需核对该项数值')
    }

    const valClean = cleanLabToken(item.value).replace(/\s+/g, '')
    const refClean = cleanLabToken(item.refRange).replace(/\s+/g, '')
    if (
      (refClean && valClean && valClean === refClean) ||
      RANGE_IN_VALUE_REGEX.test(cleanLabToken(item.value))
    ) {
      reasons.push('数值疑似误抄成了参考范围，请对照原图确认')
    }

    const num = parseNumericValue(item.value)
    const range = parseNumericRefRange(item.refRange || '')
    if (num !== null && range) {
      const above = range.max !== undefined && num > range.max
      const below = range.min !== undefined && num < range.min
      const inRange = !above && !below
      const abnormal = Boolean(item.abnormal) || isAbnormalLabFlag(item.flag)
      const normFlag = normalizeLabFlag(item.flag)

      if ((above || below) && !abnormal) {
        reasons.push('数值超出参考范围但未标异常，请核对')
      } else if (
        inRange &&
        (normFlag === '偏高' || normFlag === '偏低' || item.abnormal === true)
      ) {
        reasons.push('数值在参考范围内但标了异常，请核对')
      }
    }

    if (needsUnitCheck(item)) {
      reasons.push('缺少单位，建议对照原件确认')
    } else {
      const decimalDoubt = hasDecimalOrderDoubt(item)
      if (decimalDoubt) reasons.push(decimalDoubt)
    }

    const dedupedReasons = Array.from(new Set(reasons.filter(Boolean)))
    if (dedupedReasons.length > 0) {
      item.doubtReason = dedupedReasons.join('；')
    }
    return item
  })
}

function normalizeComparablePetName(name: string | null | undefined): string {
  return cleanLabToken(name)
    .replace(/[（(][^)）]*[)）]/g, '')
    .replace(/[·•.\s_-]/g, '')
    .toLowerCase()
}

export function evaluateCrossPageEntityConsistency(
  input: CrossPageConsistencyInput,
): CrossPageConsistencyWarning[] {
  const warnings: CrossPageConsistencyWarning[] = []
  const expectedDog = normalizeComparablePetName(input.dogName)
  const namedPages = input.pages
    .map((p) => ({
      page: p.page,
      raw: cleanLabToken(p.patientName),
      norm: normalizeComparablePetName(p.patientName),
    }))
    .filter((p) => p.norm.length > 0)

  if (expectedDog) {
    const mismatched = namedPages.filter((p) => p.norm !== expectedDog)
    if (mismatched.length > 0) {
      warnings.push({
        kind: 'patient_name_mismatch',
        pages: mismatched.map((p) => p.page),
        message: `第 ${mismatched.map((p) => p.page).join('、')} 页报告上的宠物名（${mismatched.map((p) => p.raw).join('、')}）与当前狗狗「${input.dogName}」不一致，请确认是否同一只狗`,
      })
    }
  } else if (new Set(namedPages.map((p) => p.norm)).size > 1) {
    warnings.push({
      kind: 'patient_name_mismatch',
      pages: namedPages.map((p) => p.page),
      message: `多页报告识别出的宠物名字不一致（${Array.from(new Set(namedPages.map((p) => p.raw))).join(' / ')}），请核对`,
    })
  }

  const datedPages = input.pages
    .map((p) => ({ page: p.page, date: cleanLabToken(p.date) }))
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date))
  const distinctDates = Array.from(new Set(datedPages.map((p) => p.date)))
  if (distinctDates.length > 1) {
    warnings.push({
      kind: 'date_mismatch',
      pages: datedPages.map((p) => p.page),
      message: `多页报告的日期不一致（${distinctDates.join('、')}），请确认是否同一次检查`,
    })
  }

  return warnings
}

export function formatStructuredLabItemsToText(
  items: StructuredLabItem[],
): string {
  if (!Array.isArray(items) || items.length === 0) return ''

  const groupedOrder: string[] = []
  const groupedItems = new Map<string, StructuredLabItem[]>()

  for (const item of items) {
    const group = cleanLabToken(item.group)
    if (!groupedItems.has(group)) {
      groupedOrder.push(group)
      groupedItems.set(group, [])
    }
    groupedItems.get(group)!.push(item)
  }

  const lines: string[] = []
  for (const group of groupedOrder) {
    const bucket = groupedItems.get(group) || []
    if (bucket.length === 0) continue
    if (group) {
      lines.push(group)
    }
    for (const item of bucket) {
      const rowParts = [cleanLabToken(item.name)]
      if (item.value) rowParts.push(cleanLabToken(item.value))
      if (item.unit) rowParts.push(cleanLabToken(item.unit))
      const flagText = normalizeLabFlag(item.flag)
      const flagSuffix = flagText && flagText !== '正常' && flagText !== '阴性'
        ? `（${flagText}）`
        : ''
      lines.push(`${rowParts.join(' ')}${flagSuffix}`.trim())
    }
  }

  return lines.join('\n')
}

export function summarizeStructuredLabItems(
  rawItems: unknown,
  fallbackText?: string | null,
): {
  totalCount: number
  abnormalCount: number
  abnormalItems: StructuredLabItem[]
  doubtCount: number
  previewText: string
} {
  const items = normalizeStructuredLabItems(rawItems, fallbackText)
  const abnormalItems = items.filter(
    (item) => Boolean(item.abnormal) || isAbnormalLabFlag(item.flag),
  )
  const doubtCount = items.filter((item) => Boolean(item.doubtReason)).length

  const previewItems = abnormalItems.slice(0, 2).map((item) => {
    const label = shortLabItemName(item.name) || item.name
    const val = [item.value, item.unit].filter(Boolean).join(' ')
    const flag = item.flag ? `（${item.flag}）` : ''
    return val ? `${label} ${val}${flag}` : `${label}${flag}`
  })
  const previewText =
    previewItems.length > 0
      ? `${previewItems.join(' · ')}${abnormalItems.length > 2 ? ` 等 ${abnormalItems.length} 项` : ''}`
      : ''

  return {
    totalCount: items.length,
    abnormalCount: abnormalItems.length,
    abnormalItems,
    doubtCount,
    previewText,
  }
}
