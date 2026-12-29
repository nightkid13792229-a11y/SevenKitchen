import { describe, expect, it } from 'vitest'
import {
  buildRenderSlots,
  createDefaultTierLayout,
  DOCK_MIN_WIDTH,
  EDITOR_LAYOUT_STORAGE_KEY,
  EDITOR_PANE_LIMITS,
  estimateInitialCanvasWidth,
  isSlotExpanded,
  LEGACY_PANE_WIDTH_STORAGE_KEY,
  loadEditorLayoutState,
  MAIN_LAYOUT_CHROME_WIDTH,
  movePaneInOrder,
  reorderPaneInOrder,
  resetAdjacentSlotWidths,
  resizeAdjacentSlots,
  resolveScreenTier,
  saveSingleTierLayout
} from '../editorLayout'

describe('editorLayout adaptive tiers & customization model', () => {
  it('resolves wide / laptop / compact tiers accurately for real monitor and MacBook viewports', () => {
    // 1920px desktop -> 1656px canvas -> wide
    expect(resolveScreenTier(estimateInitialCanvasWidth(1920))).toBe('wide')
    expect(resolveScreenTier(1580)).toBe('wide')
    // 1512px MacBook Pro 14" -> 1248px canvas -> laptop
    expect(resolveScreenTier(estimateInitialCanvasWidth(1512))).toBe('laptop')
    expect(resolveScreenTier(1220)).toBe('laptop')
    // 1470px MacBook Air -> 1206px canvas -> compact (no forced horizontal overflow)
    expect(resolveScreenTier(estimateInitialCanvasWidth(1470))).toBe('compact')
    // 1440px MacBook Air -> 1176px canvas -> compact (same before & after mount, no flash)
    expect(resolveScreenTier(estimateInitialCanvasWidth(1440))).toBe('compact')
    // 1366px laptop -> 1102px canvas -> compact
    expect(resolveScreenTier(estimateInitialCanvasWidth(1366))).toBe('compact')
  })

  it('guarantees zero horizontal overflow at each tier lower bound with roomy items pane', () => {
    const splitterW = 7
    const stripW = 28

    // wide lower bound (1580px): 5 expanded panes + 4 splitters
    const wide = createDefaultTierLayout('wide')
    const wideFixed =
      wide.widths.library +
      wide.widths.dashboard +
      wide.widths.assessment +
      wide.widths.insight +
      splitterW * 4
    expect(1580 - wideFixed).toBeGreaterThanOrEqual(450)

    // laptop lower bound (1220px): collapsed library strip + 4 expanded panes + 3 splitters
    const laptop = createDefaultTierLayout('laptop')
    const laptopFixed =
      stripW +
      laptop.widths.dashboard +
      laptop.widths.assessment +
      laptop.widths.insight +
      splitterW * 3
    expect(1220 - laptopFixed).toBeGreaterThanOrEqual(370)
    // MacBook Pro 14" (1512 - 264 = 1248px) gets >= 400px for items
    expect(1512 - MAIN_LAYOUT_CHROME_WIDTH - laptopFixed).toBeGreaterThanOrEqual(400)

    // compact on 1366px laptop (1102px): collapsed library strip + items + assessment + dock + 2 splitters
    const compact = createDefaultTierLayout('compact')
    const compactFixed = stripW + compact.widths.assessment + compact.widths.dashboard + splitterW * 2
    expect(1366 - MAIN_LAYOUT_CHROME_WIDTH - compactFixed).toBeGreaterThanOrEqual(500)
  })

  it('keeps items and assessment side-by-side with auxiliary dock on the right in compact mode and when dock is toggled', () => {
    const wide = createDefaultTierLayout('wide')
    expect(buildRenderSlots(wide).map((s) => s.id)).toEqual([
      'library',
      'items',
      'dashboard',
      'assessment',
      'insight'
    ])

    // Compact default puts dock to the right of assessment
    const compact = createDefaultTierLayout('compact')
    expect(buildRenderSlots(compact).map((s) => s.id)).toEqual([
      'library',
      'items',
      'assessment',
      'dock'
    ])

    // Turning dock ON in default wide order also places dock at insight's rightmost slot
    wide.dockAuxiliaryTabs = true
    expect(buildRenderSlots(wide).map((s) => s.id)).toEqual([
      'library',
      'items',
      'assessment',
      'dock'
    ])
  })

  it('falls back to normal standalone pane when dockAuxiliaryTabs is enabled but one of dashboard/insight is hidden', () => {
    const compact = createDefaultTierLayout('compact')
    compact.visible.insight = false
    expect(buildRenderSlots(compact).map((s) => s.id)).toEqual([
      'library',
      'items',
      'assessment',
      'dashboard'
    ])
  })

  it('supports moving and dragging panes in ALL directions including adjacent downward and to last position', () => {
    const base = createDefaultTierLayout('wide').order
    // Arrow button move
    expect(movePaneInOrder(base, 'assessment', -1)).toEqual([
      'library',
      'items',
      'assessment',
      'dashboard',
      'insight'
    ])
    expect(movePaneInOrder(base, 'library', -1)).toEqual(base)

    // Drag upward (last -> index 1)
    expect(reorderPaneInOrder(base, 'insight', 'items')).toEqual([
      'library',
      'insight',
      'items',
      'dashboard',
      'assessment'
    ])

    // Drag downward by 1 slot (index 0 -> index 1): must swap past items, not no-op!
    expect(reorderPaneInOrder(base, 'library', 'items')).toEqual([
      'items',
      'library',
      'dashboard',
      'assessment',
      'insight'
    ])

    // Drag downward to last slot (index 0 -> index 4): must land at last position!
    expect(reorderPaneInOrder(base, 'library', 'insight')).toEqual([
      'items',
      'dashboard',
      'assessment',
      'insight',
      'library'
    ])

    // Drag upward to first slot (index 3 -> index 0)
    expect(reorderPaneInOrder(base, 'assessment', 'library')).toEqual([
      'assessment',
      'library',
      'items',
      'dashboard',
      'insight'
    ])
  })

  it('resizes adjacent slots smoothly for arbitrary custom ordering and enforces dock min width', () => {
    const start = createDefaultTierLayout('wide').widths

    // items | assessment
    const rightShrink = resizeAdjacentSlots('items', 'assessment', start, 40, 500)
    expect(rightShrink.assessment).toBe(start.assessment - 40)

    const rightGrowClamped = resizeAdjacentSlots('items', 'assessment', start, -500, 420)
    expect(rightGrowClamped.assessment).toBe(start.assessment + 100)

    // insight | items
    const leftGrow = resizeAdjacentSlots('insight', 'items', start, 60, 500)
    expect(leftGrow.insight).toBe(start.insight + 60)

    // dashboard | assessment (within bounds: assessment 320 -> 290, dashboard 265 -> 295)
    const swapped = resizeAdjacentSlots('dashboard', 'assessment', start, 30, 500)
    expect(swapped.dashboard).toBe(start.dashboard + 30)
    expect(swapped.assessment).toBe(start.assessment - 30)
    expect(swapped.dashboard + swapped.assessment).toBe(start.dashboard + start.assessment)

    // dashboard | assessment (clamped at assessment min 280)
    const clampedSwap = resizeAdjacentSlots('dashboard', 'assessment', start, 200, 500)
    expect(clampedSwap.assessment).toBe(EDITOR_PANE_LIMITS.assessment.min)
    expect(clampedSwap.dashboard + clampedSwap.assessment).toBe(start.dashboard + start.assessment)

    // assessment | dock: dragging right shrinks dock but clamps at DOCK_MIN_WIDTH (240px)
    const dockClamped = resizeAdjacentSlots('assessment', 'dock', start, 500, 500)
    expect(dockClamped.dashboard).toBe(DOCK_MIN_WIDTH)
    expect(dockClamped.assessment + dockClamped.dashboard).toBe(
      start.assessment + start.dashboard
    )
  })

  it('resets adjacent slot widths back to current tier defaults on double-click', () => {
    const laptopDefaults = createDefaultTierLayout('laptop').widths
    const modified = { ...laptopDefaults, dashboard: 420, assessment: 450 }
    const reset = resetAdjacentSlotWidths('dashboard', 'assessment', modified, 'laptop')
    expect(reset.dashboard).toBe(laptopDefaults.dashboard)
    expect(reset.assessment).toBe(laptopDefaults.assessment)
  })

  it('merges single-tier saves safely so concurrent tabs on wide and laptop never overwrite each other', () => {
    const map = new Map<string, string>()
    const mockStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v)
      }
    }

    // Tab A (wide) and Tab B (laptop) both boot before any edits
    const tabAState = loadEditorLayoutState(mockStorage)
    const tabBState = loadEditorLayoutState(mockStorage)

    // Tab A customizes wide tier and saves
    tabAState.wide.order = ['insight', 'library', 'items', 'assessment', 'dashboard']
    tabAState.wide.showMacro = false
    tabAState.wide.customized = true
    saveSingleTierLayout('wide', tabAState.wide, mockStorage)

    // Tab B (with stale in-memory wide state) customizes laptop tier and saves
    tabBState.laptop.widths.assessment = 340
    tabBState.laptop.customized = true
    saveSingleTierLayout('laptop', tabBState.laptop, mockStorage)

    expect(map.has(EDITOR_LAYOUT_STORAGE_KEY)).toBe(true)

    const reloaded = loadEditorLayoutState(mockStorage)
    // Both tabs' customizations survive!
    expect(reloaded.wide.order).toEqual(['insight', 'library', 'items', 'assessment', 'dashboard'])
    expect(reloaded.wide.showMacro).toBe(false)
    expect(reloaded.laptop.widths.assessment).toBe(340)
    expect(reloaded.compact.dockAuxiliaryTabs).toBe(true)
  })

  it('migrates legacy v1 pane widths into wide tier when v2 storage is absent', () => {
    const map = new Map<string, string>([
      [
        LEGACY_PANE_WIDTH_STORAGE_KEY,
        JSON.stringify({ library: 280, dashboard: 310, assessment: 360, dog: 320 })
      ]
    ])
    const loaded = loadEditorLayoutState({ getItem: (k) => map.get(k) ?? null })
    expect(loaded.wide.widths).toEqual({
      library: 280,
      dashboard: 310,
      assessment: 360,
      insight: 320
    })
  })

  it('sanitizes corrupted or out-of-range storage data safely and locks items visible', () => {
    const mockStorage = {
      getItem: () =>
        JSON.stringify({
          wide: {
            order: ['assessment', 'invalid-id', 'assessment'],
            visible: { items: false, library: false },
            widths: { dashboard: 9999, assessment: 10 },
            customized: true
          }
        })
    }

    const loaded = loadEditorLayoutState(mockStorage)
    expect(loaded.wide.visible.items).toBe(true)
    expect(loaded.wide.visible.library).toBe(false)
    expect(loaded.wide.order).toHaveLength(5)
    expect(new Set(loaded.wide.order).size).toBe(5)
    expect(loaded.wide.widths.dashboard).toBe(EDITOR_PANE_LIMITS.dashboard.max)
    expect(loaded.wide.widths.assessment).toBe(EDITOR_PANE_LIMITS.assessment.min)
  })

  it('reports expanded state accurately for panes, dockCollapsed, and ephemeral blank-draft library expand', () => {
    const laptop = createDefaultTierLayout('laptop')
    expect(isSlotExpanded({ kind: 'pane', id: 'library' }, laptop)).toBe(false)
    expect(
      isSlotExpanded({ kind: 'pane', id: 'library' }, laptop, { ephemeralLibraryExpanded: true })
    ).toBe(true)

    const compact = createDefaultTierLayout('compact')
    expect(isSlotExpanded({ kind: 'dock', id: 'dock' }, compact)).toBe(true)
    compact.dockCollapsed = true
    expect(isSlotExpanded({ kind: 'dock', id: 'dock' }, compact)).toBe(false)
  })
})
