// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import EditorLayoutPopover from './components/EditorLayoutPopover.vue'
import { createDefaultTierLayout } from '@/utils/recipeDesigner/editorLayout'

function mountPopover(props: {
  tier: 'wide' | 'laptop' | 'compact'
  config: ReturnType<typeof createDefaultTierLayout>
  isOrderDesign: boolean
}) {
  return mount(EditorLayoutPopover, {
    props,
    global: {
      stubs: {
        'el-popover': {
          template: '<div><slot name="reference" /><slot /></div>'
        },
        'el-button': {
          emits: ['click'],
          template:
            '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>'
        },
        'el-tag': {
          template: '<span v-bind="$attrs"><slot /></span>'
        },
        'el-icon': {
          template: '<span><slot /></span>'
        },
        'el-checkbox': {
          props: ['modelValue', 'disabled'],
          emits: ['change'],
          template:
            '<label><input type="checkbox" :checked="modelValue" :disabled="disabled" @change="$emit(\'change\', $event.target.checked)" /><slot /></label>'
        },
        'el-switch': {
          props: ['modelValue', 'size'],
          emits: ['change'],
          template:
            '<input type="checkbox" :checked="modelValue" @change="$emit(\'change\', $event.target.checked)" />'
        }
      }
    }
  })
}

describe('RecipeDesigner customizable & adaptive layout regression', () => {
  it('Editor.vue keeps single-instance v-show insight/assessment panes, isolates blank draft expand, and drops dead CSS', () => {
    expect(editorSource).not.toContain('assessment-ratio-strip')
    expect(editorSource).not.toContain('ratioSummaryExpanded')
    expect(editorSource).not.toContain('.right-workspace')
    expect(editorSource).not.toContain('.pane-right-collapsed')
    expect(editorSource).not.toContain('.pane-library-collapsed')

    // Single-instance insight panels (never duplicated in dock vs standalone, never unmounted on collapse/hide)
    expect(editorSource.match(/<DogInsightPanel/g)?.length).toBe(1)
    expect(editorSource.match(/<CatalogSeriesInsightPanel/g)?.length).toBe(1)
    expect(editorSource.match(/<AssessmentPanel/g)?.length).toBe(1)

    // Key safeguards & controls
    expect(editorSource).toContain('EditorLayoutPopover')
    expect(editorSource).toContain('ephemeralLibraryExpandedForDraftId')
    expect(editorSource).toContain('saveSingleTierLayout')
    expect(editorSource).toContain("window.addEventListener('storage', handleLayoutStorageSync)")
    expect(editorSource).toContain('watch(referenceDogId, () => {')
    expect(editorSource).toContain('data-testid="pane-dashboard"')
    expect(editorSource).toContain('data-testid="pane-assessment"')
    expect(editorSource).toContain('data-testid="collapse-insight-btn"')
    expect(editorSource).toContain('data-testid="expand-insight-btn"')
    expect(editorSource).toContain('data-testid="collapse-dock-btn"')
    expect(editorSource).toContain('data-testid="expand-dock-btn"')
    expect(editorSource).toContain('ResizeObserver')
  })

  it('EditorLayoutPopover emits visibility, ordering, sub-item, dock, drag-and-drop (Firefox-safe) and reset events', async () => {
    const cfg = createDefaultTierLayout('wide')
    const wrapper = mountPopover({ tier: 'wide', config: cfg, isOrderDesign: true })

    expect(wrapper.get('[data-testid="layout-tier-tag"]').text()).toContain('大屏 / 宽屏档')
    expect(wrapper.get('[data-testid="editor-layout-btn"]').text()).toContain('5/5')

    // Arrow move
    await wrapper.get('[data-testid="layout-move-left-assessment"]').trigger('click')
    expect(wrapper.emitted('move-pane')?.[0]).toEqual(['assessment', -1])

    // Visibility toggle
    const libCheckbox = wrapper.get('[data-testid="layout-toggle-library"] input')
    await libCheckbox.setValue(false)
    expect(wrapper.emitted('toggle-visible')?.[0]).toEqual(['library', false])

    // Gauge & Macro sub-item toggles
    await wrapper.get('[data-testid="layout-toggle-gauge"] input').setValue(false)
    expect(wrapper.emitted('toggle-sub-item')?.[0]).toEqual(['gauge', false])
    await wrapper.get('[data-testid="layout-toggle-macro"] input').setValue(false)
    expect(wrapper.emitted('toggle-sub-item')?.[1]).toEqual(['macro', false])

    // Dock toggle
    await wrapper.get('[data-testid="layout-toggle-dock"]').setValue(true)
    expect(wrapper.emitted('toggle-dock-tabs')?.[0]).toEqual([true])

    // Drag-and-drop (sets dataTransfer for Firefox compatibility and emits reorder-pane on drop)
    const setData = vi.fn()
    const getData = vi.fn(() => 'library')
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData, getData }
    await wrapper.get('[data-testid="layout-pane-row-library"]').trigger('dragstart', {
      dataTransfer
    })
    expect(setData).toHaveBeenCalledWith('text/plain', 'library')
    await wrapper.get('[data-testid="layout-pane-row-insight"]').trigger('drop', {
      dataTransfer
    })
    expect(wrapper.emitted('reorder-pane')?.[0]).toEqual(['library', 'insight'])

    // Presets & Reset
    await wrapper.get('[data-testid="layout-preset-laptop"]').trigger('click')
    expect(wrapper.emitted('apply-preset')?.[0]).toEqual(['laptop'])

    await wrapper.get('[data-testid="layout-reset-tier-btn"]').trigger('click')
    expect(wrapper.emitted('reset-tier')).toHaveLength(1)
  })

  it('EditorLayoutPopover shows catalog label and accurate dock badge in compact mode', () => {
    const compact = createDefaultTierLayout('compact')
    compact.collapsed.insight = true // stale individual flag should NOT show 已收起 while dock is expanded
    const wrapper = mountPopover({ tier: 'compact', config: compact, isOrderDesign: false })

    expect(wrapper.text()).toContain('系列与定位')
    expect(wrapper.get('[data-testid="layout-pane-row-insight"]').text()).toContain('标签合并')
    expect(wrapper.get('[data-testid="layout-pane-row-insight"]').text()).not.toContain('已收起')
  })
})
