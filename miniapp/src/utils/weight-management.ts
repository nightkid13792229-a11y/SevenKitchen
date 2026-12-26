export interface DogWithId {
  id: string
}

export interface ProfileWeightChangeOptions {
  previousWeightKg?: number | null
  nextWeightKg?: number | null
}

export interface ProfileWeightRecordPayloadOptions {
  recordDate: string
  weightKg: number
  note?: string
}

export interface WeightSyncPromptDecisionOptions {
  currentWeightKg?: number | null
  newWeightKg: number
  recordDate: string
  latestRecordDate?: string | null
}

function isValidWeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function findPreferredDogIndex(dogs: DogWithId[], preferredDogId?: string | null) {
  if (!preferredDogId) {
    return -1
  }

  return dogs.findIndex((dog) => dog.id === preferredDogId)
}

export function getWeightSyncSignalKey(dogId: string) {
  return `dog-weight-sync:${dogId}`
}

export function getWeightSyncValueKey(dogId: string) {
  return `dog-weight-sync-value:${dogId}`
}

export function buildInitialWeightRecordPayload(
  options: ProfileWeightRecordPayloadOptions,
) {
  return {
    recordDate: options.recordDate,
    weightKg: options.weightKg,
    note: options.note?.trim() || '建档初始体重',
    syncedToProfile: true,
  }
}

export function shouldPersistProfileWeightRecord(options: ProfileWeightChangeOptions) {
  const { previousWeightKg, nextWeightKg } = options

  if (!isValidWeight(nextWeightKg)) {
    return false
  }

  if (!isValidWeight(previousWeightKg)) {
    return true
  }

  return Math.abs(previousWeightKg - nextWeightKg) >= 0.001
}

export function buildProfileWeightRecordPayload(options: ProfileWeightRecordPayloadOptions) {
  return {
    recordDate: options.recordDate,
    weightKg: options.weightKg,
    note: options.note?.trim() || '档案体重更新',
    syncedToProfile: true,
  }
}

export function shouldDefaultSyncCurrentWeightRecord(
  options: WeightSyncPromptDecisionOptions,
) {
  const {
    currentWeightKg,
    newWeightKg,
    recordDate,
    latestRecordDate,
  } = options

  if (!isValidWeight(currentWeightKg) || !isValidWeight(newWeightKg)) {
    return false
  }

  if (Math.abs(currentWeightKg - newWeightKg) < 0.001) {
    return false
  }

  if (latestRecordDate && recordDate < latestRecordDate) {
    return false
  }

  return true
}

export function formatWeightRecordDateTick(recordDate: string) {
  if (!recordDate) {
    return ''
  }

  const [year, month, day] = recordDate.split('-').map((part) => parseInt(part, 10))
  if (!month || !day) {
    return recordDate
  }

  return `${month}/${day}`
}

export function formatWeightChangeText(
  currentWeightKg: number,
  previousWeightKg: number,
) {
  if (!isValidWeight(currentWeightKg) || !isValidWeight(previousWeightKg)) {
    return '→'
  }

  const diff = currentWeightKg - previousWeightKg
  if (Math.abs(diff) < 0.001) {
    return '→'
  }

  const percent = (Math.abs(diff) / previousWeightKg) * 100
  const roundedPercent = Math.round(percent * 10) / 10
  const formattedPercent = Number.isInteger(roundedPercent)
    ? String(roundedPercent)
    : roundedPercent.toFixed(1)

  return `${diff > 0 ? '↑' : '↓'}${formattedPercent}%`
}

export function getWeightChartDateTickIndexes(total: number) {
  if (total <= 0) {
    return []
  }

  if (total <= 4) {
    return Array.from({ length: total }, (_, index) => index)
  }

  return [0, Math.floor((total - 1) / 3), Math.floor(((total - 1) * 2) / 3), total - 1]
}

export type WeightDeltaTone = 'good' | 'warn' | 'alert' | 'neutral'

/**
 * 方向感知的体重变动徽标：
 * - 减重计划：下降为绿（good），上升为橙（warn）
 * - 增重计划：上升为绿（good），下降为红（alert）
 * - 无计划或持平：中性灰（neutral）
 */
export function getWeightDeltaBadge(
  currentWeightKg: number,
  previousWeightKg: number,
  direction?: 'LOSS' | 'GAIN' | null,
): { text: string; tone: WeightDeltaTone } {
  const text = formatWeightChangeText(currentWeightKg, previousWeightKg)
  if (text === '→' || !direction) {
    return { text, tone: 'neutral' }
  }
  const diff = currentWeightKg - previousWeightKg
  if (direction === 'LOSS') {
    return { text, tone: diff < 0 ? 'good' : 'warn' }
  }
  return { text, tone: diff > 0 ? 'good' : 'alert' }
}

function roundTrim(value: number, digits = 2): string {
  const factor = 10 ** digits
  const rounded = Math.round(value * factor) / factor
  return Number.isInteger(rounded) ? String(rounded) : String(rounded)
}

export function formatKgAndJinPair(weightKg: number): {
  kgText: string
  jinText: string
  pairText: string
} {
  if (!isValidWeight(weightKg)) {
    return { kgText: '-- kg', jinText: '-- 斤', pairText: '-- kg · -- 斤' }
  }
  const kgText = `${roundTrim(weightKg)} kg`
  const jinText = `${roundTrim(weightKg * 2)} 斤`
  return {
    kgText,
    jinText,
    pairText: `${kgText} · ${jinText}`,
  }
}

export function formatWeightTrendRange(weightsKg: number[]): string {
  const valid = (weightsKg || []).filter((value) => isValidWeight(value))
  if (valid.length === 0) {
    return ''
  }
  const recent = valid.slice(-10)
  const minKg = roundTrim(Math.min(...recent))
  const maxKg = roundTrim(Math.max(...recent))
  return `近 ${recent.length} 次 · ${minKg} ~ ${maxKg} kg`
}

export type WeightChartRange = '3m' | '1y' | 'all'

export interface WeightDateLike {
  recordDate: string
}

export function filterWeightRecordsByRange(
  records: any[],
  range: WeightChartRange,
  now?: Date,
): any[] {
  if (!Array.isArray(records) || records.length === 0) return []
  if (range === 'all') return records
  const refDate = now ?? new Date()
  const days = range === '3m' ? 92 : 366
  const cutoffMs = refDate.getTime() - days * 24 * 60 * 60 * 1000
  const filtered = records.filter((item) => {
    const ms = new Date(item.recordDate).getTime()
    return Number.isFinite(ms) && ms >= cutoffMs
  })
  return filtered.length > 0 ? filtered : records.slice(0, 10)
}

export interface WeightPointLike {
  recordDate: string
  weightKg: number
}

/**
 * 趋势图大跨度等距抽样：当近 1 年 / 全部记录超过 maxPoints 时，
 * 按时间顺序均匀保留首尾点、极小/极大值点与中间节点，避免截断早期历史。
 */
export function sampleWeightChartPoints(
  recordsAsc: any[],
  maxPoints = 24,
): any[] {
  if (!Array.isArray(recordsAsc) || recordsAsc.length <= maxPoints) {
    return recordsAsc || []
  }
  const n = recordsAsc.length
  const picked = new Set<number>([0, n - 1])
  let minIdx = 0
  let maxIdx = 0
  for (let i = 1; i < n; i++) {
    if (recordsAsc[i].weightKg < recordsAsc[minIdx].weightKg) minIdx = i
    if (recordsAsc[i].weightKg > recordsAsc[maxIdx].weightKg) maxIdx = i
  }
  picked.add(minIdx)
  picked.add(maxIdx)

  const step = (n - 1) / (maxPoints - 1)
  for (let slot = 1; slot < maxPoints - 1; slot++) {
    if (picked.size >= maxPoints) break
    picked.add(Math.round(slot * step))
  }
  return Array.from(picked)
    .sort((a, b) => a - b)
    .slice(0, maxPoints)
    .map((idx) => recordsAsc[idx])
}

export interface WeightTypoWarning {
  isLikelyJinAsKg: boolean
  suggestedKg: number | null
  changePercent: number
}

/**
 * 称重单位防呆（V3.0 阶段一）：
 * - 输入体重与上次有效体重相差 > 15% 时提醒确认
 * - 若当前单位是公斤且输入值恰好约等于上次体重的 2 倍（1.75x ~ 2.25x），
 *   识别为疑似把“斤”输成“公斤”，提供一键折半换算建议。
 */
export function detectWeightUnitTypo(options: {
  inputValue: number
  unit: 'KG' | 'JIN'
  previousWeightKg?: number | null
}): WeightTypoWarning | null {
  const { inputValue, unit, previousWeightKg } = options
  if (!isValidWeight(inputValue) || !isValidWeight(previousWeightKg)) {
    return null
  }
  const enteredKg = unit === 'KG' ? inputValue : inputValue / 2
  const diffRatio = Math.abs(enteredKg - previousWeightKg) / previousWeightKg
  if (diffRatio <= 0.15) {
    return null
  }
  const ratio = enteredKg / previousWeightKg
  const isLikelyJinAsKg = unit === 'KG' && ratio >= 1.75 && ratio <= 2.25
  return {
    isLikelyJinAsKg,
    suggestedKg: isLikelyJinAsKg ? Math.round((inputValue / 2) * 100) / 100 : null,
    changePercent: Math.round(diffRatio * 100),
  }
}
