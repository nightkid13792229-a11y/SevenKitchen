/**
 * 追踪本次刚新建的空白产品线食谱（2026-12-10）。
 *
 * 作用：点「新建食谱」或从「分类全景」快捷新建直接进编辑页后，
 * 若用户未加任何原料、未改名、也未和 AI 助手聊过天就离开页面，
 * 退出时自动通知后端静默丢弃，避免列表里残留空白草稿；
 * 老食谱不在追踪表中，绝不会被误删。
 */

const STORAGE_KEY = 'recipe-designer:fresh-created-series:v1'
const RECORD_TTL_MS = 24 * 60 * 60 * 1000

export interface FreshCreatedSeriesRecord {
  seriesId: string
  initialName: string
  createdAt: number
}

const memoryFallback = new Map<string, FreshCreatedSeriesRecord>()

function readAll(now = Date.now()): Record<string, FreshCreatedSeriesRecord> {
  const result: Record<string, FreshCreatedSeriesRecord> = {}
  let raw: string | null = null
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      raw = window.sessionStorage.getItem(STORAGE_KEY)
    }
  } catch {
    raw = null
  }

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, FreshCreatedSeriesRecord>
      for (const [id, rec] of Object.entries(parsed ?? {})) {
        if (
          rec &&
          typeof rec.seriesId === 'string' &&
          typeof rec.initialName === 'string' &&
          typeof rec.createdAt === 'number' &&
          now - rec.createdAt <= RECORD_TTL_MS
        ) {
          result[id] = rec
        }
      }
      return result
    } catch {
      return {}
    }
  }

  for (const [id, rec] of memoryFallback.entries()) {
    if (now - rec.createdAt <= RECORD_TTL_MS) {
      result[id] = rec
    }
  }
  return result
}

function writeAll(map: Record<string, FreshCreatedSeriesRecord>): void {
  memoryFallback.clear()
  for (const [id, rec] of Object.entries(map)) {
    memoryFallback.set(id, rec)
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (Object.keys(map).length === 0) {
        window.sessionStorage.removeItem(STORAGE_KEY)
      } else {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(map))
      }
    }
  } catch {
    // 无痕模式或存储受限时降级为内存表
  }
}

export function markFreshCreatedSeries(
  seriesId: string,
  initialName: string,
  now = Date.now()
): void {
  const id = String(seriesId || '').trim()
  const name = String(initialName || '').trim()
  if (!id || !name) return
  const all = readAll(now)
  all[id] = { seriesId: id, initialName: name, createdAt: now }
  writeAll(all)
}

export function getFreshCreatedSeries(
  seriesId: string,
  now = Date.now()
): FreshCreatedSeriesRecord | null {
  const id = String(seriesId || '').trim()
  if (!id) return null
  const all = readAll(now)
  return all[id] ?? null
}

export function clearFreshCreatedSeries(seriesId: string): void {
  const id = String(seriesId || '').trim()
  if (!id) return
  const existedInMemory = memoryFallback.delete(id)
  const all = readAll()
  if (!(id in all) && !existedInMemory) return
  delete all[id]
  writeAll(all)
}

export interface ShouldAttemptDiscardInput {
  record: FreshCreatedSeriesRecord | null
  isOrderDesign: boolean
  itemCount: number
  hasPendingChanges: boolean
  currentSeriesName?: string | null
  /** 已绑定参考爱犬、修改过归类或特殊营养目标等配置时，不自动丢弃 */
  hasCustomSetup?: boolean
}

/**
 * 退出前的前端快速判定（最终是否删除仍由后端在事务里兜底核对全部阶段与 AI 会话）。
 */
export function shouldAttemptDiscardFreshSeries(
  input: ShouldAttemptDiscardInput
): boolean {
  if (!input.record) return false
  if (input.isOrderDesign) return false
  if (input.hasCustomSetup) return false
  if (input.itemCount > 0) return false
  if (input.hasPendingChanges) return false
  const currentName = String(input.currentSeriesName ?? '').trim()
  if (currentName && currentName !== input.record.initialName.trim()) {
    return false
  }
  return true
}
