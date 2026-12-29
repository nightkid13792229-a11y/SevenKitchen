// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import EditorLayoutPopover from './components/EditorLayoutPopover.vue'
import { createDefaultTierLayout } from '@/utils/recipeDesigner/editorLayout'

describe('RecipeDesigner customizable & adaptive layout regression', () => {
  it('Editor.vue deprecates merged notebook ratio strip and restores independent 5-pane + adaptive dock layout', () => {
    expect(editorSource).not.toContain('assessment-ratio-strip')
    expect(editorSource).not.toContain('ratioSummaryExpanded')
    expect(editorSource).toContain('EditorLayoutPopover')
    expect(editorSource).toContain('data-testid="pane-dashboard"')
    expect(editorSource).toContain('data-testid="pane-assessment"')
    expect(editorSource).toContain('data-testid="pane-auxiliary-dock"')
    expect(editorSource).toContain('data-testid="collapse-insight-btn"')
    expect(editorSource).toContain('data-testid="expand-insight-btn"')
    expect(editorSource).toContain('ResizeObserver')
  })

  it('EditorLayoutPopover renders current tier controls and emits customization actions', async () => {
    const cfg = createDefaultTierLayout('wide')
    const wrapper = mount(EditorLayoutPopover, {
      props: {
        tier: 'wide',
        config: cfg,
        isOrderDesign: true
      },
      global: {
        stubs: {
          'el-popover': {
            template: '<div><slot name="reference" /><slot /></div>'
          },
          'el-button': {
            emits: ['click'],
            template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>'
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

    expect(wrapper.get('[data-testid="layout-tier-tag"]').text()).toContain('大屏 / 宽屏档')
    expect(wrapper.get('[data-testid="editor-layout-btn"]').text()).toContain('5/5')

    await wrapper.get('[data-testid="layout-move-left-assessment"]').trigger('click')
    expect(wrapper.emitted('move-pane')?.[0]).toEqual(['assessment', -1])

    await wrapper.get('[data-testid="layout-preset-laptop"]').trigger('click')
    expect(wrapper.emitted('apply-preset')?.[0]).toEqual(['laptop'])

    await wrapper.get('[data-testid="layout-reset-tier-btn"]').trigger('click')
    expect(wrapper.emitted('reset-tier')).toHaveLength(1)
  })
})
