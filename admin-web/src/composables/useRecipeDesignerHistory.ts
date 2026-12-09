/**
 * 食谱编辑器整表快照式撤销 / 重做（2026-12-09 重构）
 *
 * 设计要点：
 * - 以稳定 `clientKey` 作为行键，彻底解耦数据库主键变化；
 * - 每步记录整份配方明细快照（可变字段深拷贝 + 只读营养档案/原料结构共享）；
 * - 过滤无实质变更的空步骤（拖拽未换位、数值/文案未变）；
 * - 同一原料 1.5s 内连续微调克数自动合并为一步，改回原值自动消去；
 * - 任何撤销/重做或切换操作强制打破合并窗口（mergeEpoch）；
 * - 提供纯函数快捷键守卫（避开输入框、输入法合成态、子组件弹窗遮罩）。
 */
import { computed, ref } from 'vue'
import type {
  DesignerItem,
  DesignerSupplementTarget
} from '@/types/recipeDesigner'

export const HISTORY_LIMIT = 50
export const WEIGHT_MERGE_WINDOW_MS = 1500

let clientKeyCounter = 0

export function generateItemClientKey(): string {
  clientKeyCounter += 1
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `ck-${crypto.randomUUID()}`
  }
  return `ck-${Date.now()}-${clientKeyCounter}`
}

export function getItemClientKey(item: DesignerItem): string {
  return String(item.clientKey || item.id || '').trim()
}

export function attachItemClientKey(
  item: DesignerItem,
  preferredKey?: string
): DesignerItem {
  const key = String(preferredKey || item.clientKey || item.id || '').trim()
  return {
    ...item,
    includeInAssessment: item.includeInAssessment !== false,
    clientKey: key || generateItemClientKey()
  }
}

/**
 * 快照克隆（结构共享）：
 * 深拷贝可变业务字段，复用只读大对象（nutritionFood / profiles / ingredient）引用。
 */
export function cloneDesignerItemForSnapshot(item: DesignerItem): DesignerItem {
  return {
    ...item,
    clientKey: getItemClientKey(item) || generateItemClientKey(),
    includeInAssessment: item.includeInAssessment !== false,
    weightG: Number(item.weightG ?? 0),
    supplementTargets: Array.isArray(item.supplementTargets)
      ? item.supplementTargets.map((target) => ({ ...target }))
      : item.supplementTargets ?? null,
    supplementAlternatives: Array.isArray(item.supplementAlternatives)
      ? [...item.supplementAlternatives]
      : item.supplementAlternatives ?? null
  }
}

export function cloneDesignerItemsForSnapshot(
  items: DesignerItem[]
): DesignerItem[] {
  return items.map(cloneDesignerItemForSnapshot)
}

function normalizeTargetFingerprint(
  targets: DesignerSupplementTarget[] | null | undefined
) {
  if (!Array.isArray(targets) || targets.length === 0) return null
  return targets
    .map((target) => ({
      fieldPath: String(target.fieldPath ?? '').trim(),
      targetValue:
        target.targetValue === undefined || target.targetValue === null
          ? null
          : Number(target.targetValue)
    }))
    .filter((target) => target.fieldPath.length > 0)
}

function normalizeAlternativesFingerprint(
  alternatives: string[] | null | undefined
) {
  if (!Array.isArray(alternatives) || alternatives.length === 0) return null
  const normalized = Array.from(
    new Set(alternatives.map((id) => String(id ?? '').trim()).filter(Boolean))
  )
  return normalized.length > 0 ? normalized : null
}

/**
 * 规范化配方明细指纹（仅包含持久化业务字段及排列顺序，不含易变数据库 id / clientKey）。
 * 用于：空操作过滤、1.5s 连续改克数回原值消去、500ms 内改完撤回免发同步请求。
 */
export function computeItemsFingerprint(items: DesignerItem[]): string {
  const canonical = items.map((item) => ({
    ingredientId: String(item.ingredientId ?? item.ingredient?.id ?? '').trim() || null,
    nutritionFoodId: String(item.nutritionFoodId ?? '').trim(),
    weightG: Number(item.weightG ?? 0),
    includeInAssessment: item.includeInAssessment !== false,
    preparationMethod: String(item.preparationMethod ?? '').trim() || null,
    nutrientTargetKey: item.nutrientTargetKey ?? null,
    nutrientTargetValue:
      item.nutrientTargetValue === undefined || item.nutrientTargetValue === null
        ? null
        : Number(item.nutrientTargetValue),
    supplementTargets: normalizeTargetFingerprint(item.supplementTargets),
    supplementAlternatives: normalizeAlternativesFingerprint(
      item.supplementAlternatives
    )
  }))
  return JSON.stringify(canonical)
}

export interface RecipeHistoryEntry {
  items: DesignerItem[]
  fingerprint: string
  label: string
  affectedKeys: string[]
  mergeKey?: string
  mergeEpoch: number
  timestamp: number
}

export interface CommitHistoryMeta {
  label: string
  affectedKeys?: string[]
  mergeKey?: string
  mergeLabelBuilder?: (
    baseItems: DesignerItem[],
    nextItems: DesignerItem[]
  ) => string
  now?: number
}

export interface CommitHistoryResult {
  recorded: boolean
  merged: boolean
  revertedToPrev?: boolean
}

export interface HistoryTravelResult {
  items: DesignerItem[]
  label: string
  affectedKeys: string[]
}

export function useRecipeDesignerHistory(options?: {
  limit?: number
  weightMergeWindowMs?: number
}) {
  const limit = options?.limit ?? HISTORY_LIMIT
  const mergeWindowMs = options?.weightMergeWindowMs ?? WEIGHT_MERGE_WINDOW_MS

  const entries = ref<RecipeHistoryEntry[]>([])
  const cursor = ref(-1)
  let mergeEpoch = 0

  const canUndo = computed(() => cursor.value > 0)
  const canRedo = computed(
    () => cursor.value >= 0 && cursor.value < entries.value.length - 1
  )
  const undoCount = computed(() => Math.max(0, cursor.value))
  const redoCount = computed(() =>
    cursor.value >= 0 ? Math.max(0, entries.value.length - 1 - cursor.value) : 0
  )
  const undoLabel = computed(() =>
    cursor.value > 0 ? entries.value[cursor.value]?.label ?? '' : ''
  )
  const redoLabel = computed(() =>
    canRedo.value ? entries.value[cursor.value + 1]?.label ?? '' : ''
  )

  function reset(initialItems: DesignerItem[], label = '初始状态') {
    const snapshot = cloneDesignerItemsForSnapshot(initialItems)
    mergeEpoch += 1
    entries.value = [
      {
        items: snapshot,
        fingerprint: computeItemsFingerprint(snapshot),
        label,
        affectedKeys: [],
        mergeEpoch,
        timestamp: Date.now()
      }
    ]
    cursor.value = 0
  }

  function breakMergeWindow() {
    mergeEpoch += 1
  }

  function commit(
    nextItems: DesignerItem[],
    meta: CommitHistoryMeta
  ): CommitHistoryResult {
    const now = meta.now ?? Date.now()
    const snapshot = cloneDesignerItemsForSnapshot(nextItems)
    const fingerprint = computeItemsFingerprint(snapshot)

    if (entries.value.length === 0 || cursor.value < 0) {
      reset(snapshot, meta.label)
      return { recorded: true, merged: false }
    }

    const current = entries.value[cursor.value]!
    if (fingerprint === current.fingerprint) {
      return { recorded: false, merged: false }
    }

    const affectedKeys = [...(meta.affectedKeys ?? [])]

    // 同一原料短时间内连续微调克数自动合并（且当前无重做分支、未被撤销/其他操作打破窗口）
    if (
      meta.mergeKey &&
      cursor.value > 0 &&
      cursor.value === entries.value.length - 1 &&
      current.mergeKey === meta.mergeKey &&
      current.mergeEpoch === mergeEpoch &&
      now - current.timestamp <= mergeWindowMs
    ) {
      const prev = entries.value[cursor.value - 1]!
      if (fingerprint === prev.fingerprint) {
        // 1.5s 内改回原值（如 100 → 150 → 100）：自动消去当前空步骤
        entries.value = entries.value.slice(0, cursor.value)
        cursor.value -= 1
        return { recorded: true, merged: true, revertedToPrev: true }
      }
      const nextLabel = meta.mergeLabelBuilder
        ? meta.mergeLabelBuilder(prev.items, snapshot)
        : meta.label
      entries.value[cursor.value] = {
        items: snapshot,
        fingerprint,
        label: nextLabel,
        affectedKeys,
        mergeKey: meta.mergeKey,
        mergeEpoch,
        timestamp: now
      }
      return { recorded: true, merged: true, revertedToPrev: false }
    }

    // 切掉重做分支，压入新快照
    const nextEntries = entries.value.slice(0, cursor.value + 1)
    if (!meta.mergeKey) {
      mergeEpoch += 1
    }
    const baseForLabel = current.items
    const finalLabel =
      meta.mergeKey && meta.mergeLabelBuilder
        ? meta.mergeLabelBuilder(baseForLabel, snapshot)
        : meta.label

    nextEntries.push({
      items: snapshot,
      fingerprint,
      label: finalLabel,
      affectedKeys,
      mergeKey: meta.mergeKey,
      mergeEpoch,
      timestamp: now
    })

    // 最多保留 limit 步撤销（含 1 条基线快照共 limit + 1 条）
    if (nextEntries.length > limit + 1) {
      nextEntries.splice(0, nextEntries.length - (limit + 1))
    }

    entries.value = nextEntries
    cursor.value = nextEntries.length - 1
    return { recorded: true, merged: false }
  }

  function undo(): HistoryTravelResult | null {
    if (!canUndo.value) return null
    const undone = entries.value[cursor.value]!
    cursor.value -= 1
    mergeEpoch += 1
    const target = entries.value[cursor.value]!
    return {
      items: cloneDesignerItemsForSnapshot(target.items),
      label: undone.label,
      affectedKeys: [...undone.affectedKeys]
    }
  }

  function redo(): HistoryTravelResult | null {
    if (!canRedo.value) return null
    cursor.value += 1
    mergeEpoch += 1
    const target = entries.value[cursor.value]!
    return {
      items: cloneDesignerItemsForSnapshot(target.items),
      label: target.label,
      affectedKeys: [...target.affectedKeys]
    }
  }

  /**
   * 丢弃最近一步提交并回到上一步（用于新增补剂/原料被后端 400 拒绝时回滚）。
   */
  function rollbackLastCommit(): DesignerItem[] | null {
    if (cursor.value <= 0) return null
    entries.value = entries.value.slice(0, cursor.value)
    cursor.value -= 1
    mergeEpoch += 1
    return cloneDesignerItemsForSnapshot(entries.value[cursor.value]!.items)
  }

  /**
   * 服务端同步完成后，按 `idMap(clientKey -> serverId)` 静默回填所有历史快照中的服务端 id，
   * 并在不覆盖用户后续改动的前提下补齐服务端带出的元数据（profiles / nutritionFood / 自动预处理 / 补剂落库目标）。
   */
  function applyServerIdMap(
    idMap: Record<string, string>,
    enrichedById?: Map<string, DesignerItem>
  ) {
    if (!idMap || Object.keys(idMap).length === 0) return
    for (const entry of entries.value) {
      let entryContentEnriched = false
      for (let i = 0; i < entry.items.length; i += 1) {
        const item = entry.items[i]!
        const key = getItemClientKey(item)
        const mappedServerId = idMap[key]
        if (!mappedServerId) continue
        const enriched = enrichedById?.get(mappedServerId)
        if (!enriched) {
          entry.items[i] = { ...item, id: mappedServerId, clientKey: key }
          continue
        }
        const sameFood = item.nutritionFoodId === enriched.nutritionFoodId
        const shouldFillAutoPrep =
          sameFood &&
          item.preparationMethod === undefined &&
          enriched.preparationMethod != null
        const shouldFillSupplementTargets =
          sameFood &&
          Array.isArray(enriched.supplementTargets) &&
          enriched.supplementTargets.length > 0 &&
          Array.isArray(item.supplementTargets) &&
          item.supplementTargets.length === enriched.supplementTargets.length &&
          item.supplementTargets.every(
            (t, idx) =>
              t.fieldPath === enriched.supplementTargets![idx]?.fieldPath &&
              (t.targetValue === undefined || t.targetValue === null)
          )
        if (shouldFillAutoPrep || shouldFillSupplementTargets) {
          entryContentEnriched = true
        }
        entry.items[i] = {
          ...item,
          id: mappedServerId,
          clientKey: key,
          profiles: item.profiles ?? enriched.profiles,
          profileMemorySource:
            item.profileMemorySource ?? enriched.profileMemorySource,
          ingredient: item.ingredient ?? enriched.ingredient,
          nutritionFood: sameFood
            ? enriched.nutritionFood ?? item.nutritionFood
            : item.nutritionFood,
          ...(shouldFillAutoPrep
            ? {
                preparationMethod: enriched.preparationMethod,
                preparationMethodLabel:
                  enriched.preparationMethodLabel ?? enriched.preparationMethod
              }
            : {
                preparationMethodLabel:
                  item.preparationMethod === enriched.preparationMethod
                    ? enriched.preparationMethodLabel ??
                      item.preparationMethodLabel
                    : item.preparationMethodLabel
              }),
          ...(shouldFillSupplementTargets
            ? {
                nutrientTargetKey:
                  enriched.nutrientTargetKey ?? item.nutrientTargetKey,
                nutrientTargetValue:
                  enriched.nutrientTargetValue ?? item.nutrientTargetValue,
                supplementTargets: enriched.supplementTargets!.map((t) => ({
                  ...t
                }))
              }
            : {})
        }
      }
      if (entryContentEnriched) {
        entry.fingerprint = computeItemsFingerprint(entry.items)
      }
    }
  }

  return {
    entries,
    cursor,
    canUndo,
    canRedo,
    undoCount,
    redoCount,
    undoLabel,
    redoLabel,
    reset,
    commit,
    undo,
    redo,
    breakMergeWindow,
    rollbackLastCommit,
    applyServerIdMap
  }
}

export interface UndoShortcutEventLike {
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  key: string
  target?: EventTarget | null
}

export interface UndoShortcutGuardOptions {
  blocked?: boolean
  hasBlockingOverlay?: () => boolean
}

export function isEditableEventTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as {
    tagName?: unknown
    isContentEditable?: unknown
    closest?: (selector: string) => unknown
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable === true) return true
  if (typeof el.closest === 'function') {
    if (
      el.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], .el-input, .el-textarea, .el-select'
      )
    ) {
      return true
    }
  }
  return false
}

/**
 * 检测页面是否存在可见遮罩弹窗/抽屉（覆盖 Editor 与全部子组件内部弹窗；
 * 右侧停靠式 AI 对话栏无遮罩，焦点不在其输入框时仍可撤销配方）。
 */
export function hasVisibleBlockingOverlayInDom(): boolean {
  if (typeof document === 'undefined') return false
  const overlays = document.querySelectorAll<HTMLElement>(
    '.el-overlay, .el-message-box__wrapper'
  )
  for (const overlay of Array.from(overlays)) {
    const style = window.getComputedStyle(overlay)
    if (style.display === 'none' || style.visibility === 'hidden') continue
    if (Number(style.opacity || '1') === 0) continue
    return true
  }
  return false
}

/**
 * 统一判断快捷键是否应触发配方撤销/重做；返回 null 表示放行浏览器原生行为。
 */
export function shouldHandleUndoShortcut(
  event: UndoShortcutEventLike,
  options?: UndoShortcutGuardOptions
): 'undo' | 'redo' | null {
  if (options?.blocked) return null
  if (event.isComposing) return null
  if (event.altKey) return null
  if (!(event.metaKey || event.ctrlKey)) return null

  const key = String(event.key ?? '').toLowerCase()
  let action: 'undo' | 'redo' | null = null
  if (key === 'z') {
    action = event.shiftKey ? 'redo' : 'undo'
  } else if (key === 'y' && !event.shiftKey) {
    action = 'redo'
  }
  if (!action) return null

  if (isEditableEventTarget(event.target)) return null
  if (options?.hasBlockingOverlay?.()) return null

  return action
}
