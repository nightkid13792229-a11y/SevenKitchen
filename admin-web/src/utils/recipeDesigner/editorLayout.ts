/**
 * 配方编辑器：独立五板块自定义 + 三档屏幕自适应布局模型（2026-12-29）。
 *
 * 彻底废弃旧版「把仪表盘与宏量硬塞进营养评估」的笔记本压缩方案，改为：
 * 1. 五个独立板块：原料库 / 配方明细 / 关键比例与宏量 / 营养评估 / 爱犬信息（或系列与定位）；
 * 2. 按画布实际可用宽度分三档自动适配：
 *    - wide（≥ 1550px）：5 栏全展开
 *    - laptop（1180–1549px）：默认收起原料库，保留 4 栏独立并排（比例与宏量 ≠ 营养评估）
 *    - compact（< 1180px）：配方明细 + 营养评估并排，右侧将比例与宏量 / 洞察合并为标签页切换
 * 3. 每个屏幕档位独立持久化自定义（板块开关、左右顺序、栏宽、子项开关、辅助标签模式），
 *    外接大屏与笔记本之间来回切换互不覆盖。
 */

export type EditorPaneId =
  | 'library'
  | 'items'
  | 'dashboard'
  | 'assessment'
  | 'insight'

export type CollapsiblePaneId = Exclude<EditorPaneId, 'items'>

export type LayoutScreenTier = 'wide' | 'laptop' | 'compact'

export type DockTabId = 'dashboard' | 'insight'

export type LayoutPresetKey = 'wide' | 'laptop' | 'compact'

export type EditorRenderSlot =
  | { kind: 'pane'; id: EditorPaneId }
  | { kind: 'dock'; id: 'dock' }

export type ResizableSlotId = EditorPaneId | 'dock'

export interface TierLayoutConfig {
  order: EditorPaneId[]
  visible: Record<EditorPaneId, boolean>
  collapsed: Record<CollapsiblePaneId, boolean>
  widths: Record<CollapsiblePaneId, number>
  showGauge: boolean
  showMacro: boolean
  dockAuxiliaryTabs: boolean
  activeDockTab: DockTabId
  customized: boolean
}

export type EditorLayoutStorageState = Record<LayoutScreenTier, TierLayoutConfig>

export const EDITOR_LAYOUT_STORAGE_KEY = 'recipe-designer:editor-layout:v2'

export const ALL_EDITOR_PANE_IDS: readonly EditorPaneId[] = [
  'library',
  'items',
  'dashboard',
  'assessment',
  'insight'
] as const

export const COLLAPSIBLE_PANE_IDS: readonly CollapsiblePaneId[] = [
  'library',
  'dashboard',
  'assessment',
  'insight'
] as const

export const SCREEN_TIER_BREAKPOINTS = {
  wideMin: 1550,
  laptopMin: 1180
} as const

export const SCREEN_TIER_META: Record<
  LayoutScreenTier,
  { label: string; rangeText: string; summary: string }
> = {
  wide: {
    label: '大屏 / 宽屏档',
    rangeText: '≥ 1550px',
    summary: '5 栏全展开，仪表盘、宏量构成与营养评估各自独立并排'
  },
  laptop: {
    label: '标准笔记本档',
    rangeText: '1180–1549px',
    summary: '默认收起原料库，保留 4 栏独立并排'
  },
  compact: {
    label: '紧凑小屏档',
    rangeText: '< 1180px',
    summary: '配方明细与营养评估并排，右侧辅助区切为标签页'
  }
}

export const EDITOR_PANE_LIMITS: Record<
  EditorPaneId,
  { min: number; max: number; defaultWidth: number }
> = {
  library: { min: 200, max: 460, defaultWidth: 240 },
  items: { min: 320, max: 1400, defaultWidth: 0 },
  dashboard: { min: 230, max: 520, defaultWidth: 280 },
  assessment: { min: 280, max: 640, defaultWidth: 330 },
  insight: { min: 240, max: 540, defaultWidth: 300 }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** 按画布实际可用宽度判定屏幕档位 */
export function resolveScreenTier(canvasWidthPx: number): LayoutScreenTier {
  if (!Number.isFinite(canvasWidthPx) || canvasWidthPx <= 0) {
    return 'wide'
  }
  if (canvasWidthPx >= SCREEN_TIER_BREAKPOINTS.wideMin) {
    return 'wide'
  }
  if (canvasWidthPx >= SCREEN_TIER_BREAKPOINTS.laptopMin) {
    return 'laptop'
  }
  return 'compact'
}

/** 生成指定预设/档位的默认布局配置 */
export function createDefaultTierLayout(preset: LayoutPresetKey): TierLayoutConfig {
  if (preset === 'wide') {
    return {
      order: ['library', 'items', 'dashboard', 'assessment', 'insight'],
      visible: {
        library: true,
        items: true,
        dashboard: true,
        assessment: true,
        insight: true
      },
      collapsed: {
        library: false,
        dashboard: false,
        assessment: false,
        insight: false
      },
      widths: {
        library: 240,
        dashboard: 280,
        assessment: 330,
        insight: 300
      },
      showGauge: true,
      showMacro: true,
      dockAuxiliaryTabs: false,
      activeDockTab: 'dashboard',
      customized: false
    }
  }

  if (preset === 'laptop') {
    return {
      order: ['library', 'items', 'dashboard', 'assessment', 'insight'],
      visible: {
        library: true,
        items: true,
        dashboard: true,
        assessment: true,
        insight: true
      },
      collapsed: {
        library: true,
        dashboard: false,
        assessment: false,
        insight: false
      },
      widths: {
        library: 230,
        dashboard: 260,
        assessment: 310,
        insight: 270
      },
      showGauge: true,
      showMacro: true,
      dockAuxiliaryTabs: false,
      activeDockTab: 'dashboard',
      customized: false
    }
  }

  return {
    order: ['library', 'items', 'dashboard', 'assessment', 'insight'],
    visible: {
      library: true,
      items: true,
      dashboard: true,
      assessment: true,
      insight: true
    },
    collapsed: {
      library: true,
      dashboard: false,
      assessment: false,
      insight: false
    },
    widths: {
      library: 220,
      dashboard: 270,
      assessment: 300,
      insight: 270
    },
    showGauge: true,
    showMacro: true,
    dockAuxiliaryTabs: true,
    activeDockTab: 'dashboard',
    customized: false
  }
}

export function createDefaultLayoutStorageState(): EditorLayoutStorageState {
  return {
    wide: createDefaultTierLayout('wide'),
    laptop: createDefaultTierLayout('laptop'),
    compact: createDefaultTierLayout('compact')
  }
}

function sanitizeOrder(raw: unknown, fallback: EditorPaneId[]): EditorPaneId[] {
  if (!Array.isArray(raw)) return [...fallback]
  const validSet = new Set<string>(ALL_EDITOR_PANE_IDS)
  const seen = new Set<EditorPaneId>()
  const next: EditorPaneId[] = []
  for (const item of raw) {
    if (typeof item === 'string' && validSet.has(item)) {
      const id = item as EditorPaneId
      if (!seen.has(id)) {
        seen.add(id)
        next.push(id)
      }
    }
  }
  for (const id of ALL_EDITOR_PANE_IDS) {
    if (!seen.has(id)) next.push(id)
  }
  return next
}

export function sanitizeTierLayoutConfig(
  raw: unknown,
  tier: LayoutScreenTier
): TierLayoutConfig {
  const base = createDefaultTierLayout(tier)
  if (!raw || typeof raw !== 'object') return base
  const obj = raw as Partial<TierLayoutConfig>

  const visible: Record<EditorPaneId, boolean> = {
    library: typeof obj.visible?.library === 'boolean' ? obj.visible.library : base.visible.library,
    items: true, // 核心区始终显示
    dashboard:
      typeof obj.visible?.dashboard === 'boolean' ? obj.visible.dashboard : base.visible.dashboard,
    assessment:
      typeof obj.visible?.assessment === 'boolean'
        ? obj.visible.assessment
        : base.visible.assessment,
    insight: typeof obj.visible?.insight === 'boolean' ? obj.visible.insight : base.visible.insight
  }

  const collapsed: Record<CollapsiblePaneId, boolean> = {
    library:
      typeof obj.collapsed?.library === 'boolean'
        ? obj.collapsed.library
        : base.collapsed.library,
    dashboard:
      typeof obj.collapsed?.dashboard === 'boolean'
        ? obj.collapsed.dashboard
        : base.collapsed.dashboard,
    assessment:
      typeof obj.collapsed?.assessment === 'boolean'
        ? obj.collapsed.assessment
        : base.collapsed.assessment,
    insight:
      typeof obj.collapsed?.insight === 'boolean'
        ? obj.collapsed.insight
        : base.collapsed.insight
  }

  const widths: Record<CollapsiblePaneId, number> = {
    library: clamp(
      Number.isFinite(Number(obj.widths?.library)) ? Number(obj.widths?.library) : base.widths.library,
      EDITOR_PANE_LIMITS.library.min,
      EDITOR_PANE_LIMITS.library.max
    ),
    dashboard: clamp(
      Number.isFinite(Number(obj.widths?.dashboard))
        ? Number(obj.widths?.dashboard)
        : base.widths.dashboard,
      EDITOR_PANE_LIMITS.dashboard.min,
      EDITOR_PANE_LIMITS.dashboard.max
    ),
    assessment: clamp(
      Number.isFinite(Number(obj.widths?.assessment))
        ? Number(obj.widths?.assessment)
        : base.widths.assessment,
      EDITOR_PANE_LIMITS.assessment.min,
      EDITOR_PANE_LIMITS.assessment.max
    ),
    insight: clamp(
      Number.isFinite(Number(obj.widths?.insight)) ? Number(obj.widths?.insight) : base.widths.insight,
      EDITOR_PANE_LIMITS.insight.min,
      EDITOR_PANE_LIMITS.insight.max
    )
  }

  const activeDockTab: DockTabId =
    obj.activeDockTab === 'insight' ? 'insight' : 'dashboard'

  return {
    order: sanitizeOrder(obj.order, base.order),
    visible,
    collapsed,
    widths,
    showGauge: typeof obj.showGauge === 'boolean' ? obj.showGauge : base.showGauge,
    showMacro: typeof obj.showMacro === 'boolean' ? obj.showMacro : base.showMacro,
    dockAuxiliaryTabs:
      typeof obj.dockAuxiliaryTabs === 'boolean'
        ? obj.dockAuxiliaryTabs
        : base.dockAuxiliaryTabs,
    activeDockTab,
    customized: Boolean(obj.customized)
  }
}

export function loadEditorLayoutState(storage?: Pick<Storage, 'getItem'> | null): EditorLayoutStorageState {
  const defaults = createDefaultLayoutStorageState()
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    const raw = store?.getItem(EDITOR_LAYOUT_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<Record<LayoutScreenTier, unknown>>
    return {
      wide: sanitizeTierLayoutConfig(parsed?.wide, 'wide'),
      laptop: sanitizeTierLayoutConfig(parsed?.laptop, 'laptop'),
      compact: sanitizeTierLayoutConfig(parsed?.compact, 'compact')
    }
  } catch {
    return defaults
  }
}

export function saveEditorLayoutState(
  state: EditorLayoutStorageState,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    store?.setItem(EDITOR_LAYOUT_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // 隐私模式或存储不可用时静默忽略
  }
}

/** 计算当前应渲染的视觉列槽位（含小屏右侧辅助标签合并） */
export function buildRenderSlots(cfg: TierLayoutConfig): EditorRenderSlot[] {
  const dockActive = cfg.dockAuxiliaryTabs && cfg.visible.dashboard && cfg.visible.insight
  const slots: EditorRenderSlot[] = []
  let dockInserted = false

  for (const paneId of cfg.order) {
    if (!cfg.visible[paneId]) continue
    if (dockActive && (paneId === 'dashboard' || paneId === 'insight')) {
      if (!dockInserted) {
        slots.push({ kind: 'dock', id: 'dock' })
        dockInserted = true
      }
      continue
    }
    slots.push({ kind: 'pane', id: paneId })
  }
  return slots
}

/** 判断一个渲染槽位当前是否处于展开态（展开的两个相邻槽位之间才显示拖拽竖线） */
export function isSlotExpanded(slot: EditorRenderSlot, cfg: TierLayoutConfig): boolean {
  if (slot.kind === 'dock') return true
  if (slot.id === 'items') return true
  return !cfg.collapsed[slot.id]
}

/** 左右按钮移动板块顺序 */
export function movePaneInOrder(
  order: readonly EditorPaneId[],
  paneId: EditorPaneId,
  direction: -1 | 1
): EditorPaneId[] {
  const idx = order.indexOf(paneId)
  if (idx < 0) return [...order]
  const targetIdx = idx + direction
  if (targetIdx < 0 || targetIdx >= order.length) return [...order]
  const next = [...order]
  const current = next[idx]
  const target = next[targetIdx]
  if (!current || !target) return next
  next[idx] = target
  next[targetIdx] = current
  return next
}

/** 拖拽重排板块顺序（将 draggedId 插入到 targetId 所在位置） */
export function reorderPaneInOrder(
  order: readonly EditorPaneId[],
  draggedId: EditorPaneId,
  targetId: EditorPaneId
): EditorPaneId[] {
  if (draggedId === targetId) return [...order]
  if (!order.includes(draggedId) || !order.includes(targetId)) return [...order]
  const without = order.filter((id) => id !== draggedId)
  const targetIdx = without.indexOf(targetId)
  without.splice(targetIdx, 0, draggedId)
  return without
}

function slotToWidthKey(slotId: ResizableSlotId): CollapsiblePaneId | null {
  if (slotId === 'items') return null
  if (slotId === 'dock') return 'dashboard'
  return slotId
}

/**
 * 通用相邻板块拖拽调宽（适配任意自定义顺序）：
 * - 若一侧是弹性列「配方明细」，则另一侧按位移伸缩，且保护配方明细不小于最小宽度；
 * - 若两侧都是固定列，则两侧等量交换宽度，总宽不变、配方明细不受影响。
 */
export function resizeAdjacentSlots(
  leftSlot: ResizableSlotId,
  rightSlot: ResizableSlotId,
  startWidths: Record<CollapsiblePaneId, number>,
  dx: number,
  itemsWidth: number
): Record<CollapsiblePaneId, number> {
  const next: Record<CollapsiblePaneId, number> = { ...startWidths }
  const leftKey = slotToWidthKey(leftSlot)
  const rightKey = slotToWidthKey(rightSlot)

  if (leftKey === null && rightKey !== null) {
    // 左边是配方明细，右边是固定栏：往右拖 = 右栏变窄、配方明细变宽
    const limits = EDITOR_PANE_LIMITS[rightKey]
    const maxByItems = startWidths[rightKey] + itemsWidth - EDITOR_PANE_LIMITS.items.min
    const max = Math.max(limits.min, Math.min(limits.max, maxByItems))
    next[rightKey] = Math.round(clamp(startWidths[rightKey] - dx, limits.min, max))
    return next
  }

  if (rightKey === null && leftKey !== null) {
    // 左边是固定栏，右边是配方明细：往右拖 = 左栏变宽、配方明细变窄
    const limits = EDITOR_PANE_LIMITS[leftKey]
    const maxByItems = startWidths[leftKey] + itemsWidth - EDITOR_PANE_LIMITS.items.min
    const max = Math.max(limits.min, Math.min(limits.max, maxByItems))
    next[leftKey] = Math.round(clamp(startWidths[leftKey] + dx, limits.min, max))
    return next
  }

  if (leftKey !== null && rightKey !== null && leftKey !== rightKey) {
    // 两侧都是固定栏：总宽守恒，一增一减
    const total = startWidths[leftKey] + startWidths[rightKey]
    const leftLimits = EDITOR_PANE_LIMITS[leftKey]
    const rightLimits = EDITOR_PANE_LIMITS[rightKey]
    const minLeft = Math.max(leftLimits.min, total - rightLimits.max)
    const maxLeft = Math.min(leftLimits.max, total - rightLimits.min)
    const lo = Math.min(minLeft, maxLeft)
    const hi = Math.max(minLeft, maxLeft)
    const nextLeft = Math.round(clamp(startWidths[leftKey] + dx, lo, hi))
    next[leftKey] = nextLeft
    next[rightKey] = total - nextLeft
  }

  return next
}

/** 双击相邻分界线：将两侧固定栏恢复为当前档位的默认宽度 */
export function resetAdjacentSlotWidths(
  leftSlot: ResizableSlotId,
  rightSlot: ResizableSlotId,
  currentWidths: Record<CollapsiblePaneId, number>,
  tier: LayoutScreenTier
): Record<CollapsiblePaneId, number> {
  const defaults = createDefaultTierLayout(tier).widths
  const next: Record<CollapsiblePaneId, number> = { ...currentWidths }
  const leftKey = slotToWidthKey(leftSlot)
  const rightKey = slotToWidthKey(rightSlot)
  if (leftKey) next[leftKey] = defaults[leftKey]
  if (rightKey) next[rightKey] = defaults[rightKey]
  return next
}
