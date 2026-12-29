import { describe, expect, it } from 'vitest'
import {
  buildRenderSlots,
  createDefaultTierLayout,
  EDITOR_LAYOUT_STORAGE_KEY,
  EDITOR_PANE_LIMITS,
  isSlotExpanded,
  loadEditorLayoutState,
  movePaneInOrder,
  reorderPaneInOrder,
  resetAdjacentSlotWidths,
  resizeAdjacentSlots,
  resolveScreenTier,
  saveEditorLayoutState
} from '../editorLayout'

describe('editorLayout adaptive tiers & customization model', () => {
  it('resolves wide / laptop / compact tiers by actual canvas width', () => {
    expect(resolveScreenTier(1920)).toBe('wide')
    expect(resolveScreenTier(1550)).toBe('wide')
    expect(resolveScreenTier(1549)).toBe('laptop')
    expect(resolveScreenTier(1360)).toBe('laptop')
    expect(resolveScreenTier(1180)).toBe('laptop')
    expect(resolveScreenTier(1179)).toBe('compact')
    expect(resolveScreenTier(960)).toBe('compact')
  })

  it('provides distinct sensible defaults for all three tiers without stacking dashboard into assessment', () => {
    const wide = createDefaultTierLayout('wide')
    expect(wide.collapsed.library).toBe(false)
    expect(wide.dockAuxiliaryTabs).toBe(false)
    expect(buildRenderSlots(wide).map((s) => s.id)).toEqual([
      'library',
      'items',
      'dashboard',
      'assessment',
      'insight'
    ])

    const laptop = createDefaultTierLayout('laptop')
    expect(laptop.collapsed.library).toBe(true)
    expect(laptop.collapsed.dashboard).toBe(false)
    expect(laptop.collapsed.assessment).toBe(false)
    expect(laptop.dockAuxiliaryTabs).toBe(false)

    const compact = createDefaultTierLayout('compact')
    expect(compact.collapsed.library).toBe(true)
    expect(compact.dockAuxiliaryTabs).toBe(true)
    expect(buildRenderSlots(compact).map((s) => s.id)).toEqual([
      'library',
      'items',
      'dock',
      'assessment'
    ])
  })

  it('falls back to normal standalone pane when dockAuxiliaryTabs is enabled but one of dashboard/insight is hidden', () => {
    const compact = createDefaultTierLayout('compact')
    compact.visible.insight = false
    expect(buildRenderSlots(compact).map((s) => s.id)).toEqual([
      'library',
      'items',
      'dashboard',
      'assessment'
    ])
  })

  it('supports moving and dragging panes to customize left-to-right order', () => {
    const base = createDefaultTierLayout('wide').order
    const movedLeft = movePaneInOrder(base, 'assessment', -1)
    expect(movedLeft).toEqual(['library', 'items', 'assessment', 'dashboard', 'insight'])

    const movedEdge = movePaneInOrder(base, 'library', -1)
    expect(movedEdge).toEqual(base)

    const dragged = reorderPaneInOrder(base, 'insight', 'items')
    expect(dragged).toEqual(['library', 'insight', 'items', 'dashboard', 'assessment'])
  })

  it('resizes adjacent slots smoothly for arbitrary custom ordering', () => {
    const start = createDefaultTierLayout('wide').widths

    // items | assessment (when user puts assessment directly next to items)
    const rightShrink = resizeAdjacentSlots('items', 'assessment', start, 40, 500)
    expect(rightShrink.assessment).toBe(start.assessment - 40)

    const rightGrowClamped = resizeAdjacentSlots('items', 'assessment', start, -500, 420)
    // items min is 320 -> max growth is 420 - 320 = 100
    expect(rightGrowClamped.assessment).toBe(start.assessment + 100)

    // insight | items (when user moves insight to the left of items)
    const leftGrow = resizeAdjacentSlots('insight', 'items', start, 60, 500)
    expect(leftGrow.insight).toBe(start.insight + 60)

    // dashboard | assessment (two fixed panes swap width equally)
    const swapped = resizeAdjacentSlots('dashboard', 'assessment', start, 50, 500)
    expect(swapped.dashboard).toBe(start.dashboard + 50)
    expect(swapped.assessment).toBe(start.assessment - 50)
    expect(swapped.dashboard + swapped.assessment).toBe(start.dashboard + start.assessment)

    // dock | assessment (dock maps to dashboard width)
    const dockSwapped = resizeAdjacentSlots('dock', 'assessment', start, -30, 500)
    expect(dockSwapped.dashboard).toBe(start.dashboard - 30)
    expect(dockSwapped.assessment).toBe(start.assessment + 30)
  })

  it('resets adjacent slot widths back to current tier defaults on double-click', () => {
    const laptopDefaults = createDefaultTierLayout('laptop').widths
    const modified = { ...laptopDefaults, dashboard: 420, assessment: 450 }
    const reset = resetAdjacentSlotWidths('dashboard', 'assessment', modified, 'laptop')
    expect(reset.dashboard).toBe(laptopDefaults.dashboard)
    expect(reset.assessment).toBe(laptopDefaults.assessment)
  })

  it('persists and restores each screen tier independently without leaking across tiers', () => {
    const map = new Map<string, string>()
    const mockStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v)
      }
    }

    const state = loadEditorLayoutState(mockStorage)
    state.wide.order = ['insight', 'library', 'items', 'assessment', 'dashboard']
    state.wide.visible.library = false
    state.wide.showMacro = false
    state.wide.customized = true
    saveEditorLayoutState(state, mockStorage)

    expect(map.has(EDITOR_LAYOUT_STORAGE_KEY)).toBe(true)

    const reloaded = loadEditorLayoutState(mockStorage)
    expect(reloaded.wide.order).toEqual(['insight', 'library', 'items', 'assessment', 'dashboard'])
    expect(reloaded.wide.visible.library).toBe(false)
    expect(reloaded.wide.showMacro).toBe(false)
    expect(reloaded.wide.customized).toBe(true)

    // Laptop & compact remain untouched defaults
    expect(reloaded.laptop.order).toEqual(['library', 'items', 'dashboard', 'assessment', 'insight'])
    expect(reloaded.laptop.visible.library).toBe(true)
    expect(reloaded.laptop.collapsed.library).toBe(true)
    expect(reloaded.compact.dockAuxiliaryTabs).toBe(true)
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

  it('reports expanded state accurately for panes and dock', () => {
    const cfg = createDefaultTierLayout('laptop')
    expect(isSlotExpanded({ kind: 'pane', id: 'library' }, cfg)).toBe(false)
    expect(isSlotExpanded({ kind: 'pane', id: 'items' }, cfg)).toBe(true)
    expect(isSlotExpanded({ kind: 'pane', id: 'dashboard' }, cfg)).toBe(true)
    expect(isSlotExpanded({ kind: 'dock', id: 'dock' }, cfg)).toBe(true)
  })
})
