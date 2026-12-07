import { describe, expect, it } from 'vitest'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import launchReadinessSource from '@/views/RecipeDesigner/components/LaunchReadinessDrawer.vue?raw'
import productionStepsEditorSource from '@/views/RecipeDesigner/components/ProductionStepsEditor.vue?raw'
import designerApiSource from '@/api/recipeDesigner.ts?raw'
import designerTypesSource from '@/types/recipeDesigner.ts?raw'
import {
  appendProductionStep,
  buildProductionStepsPayload,
  moveProductionStep,
  normalizeProductionSteps,
  removeProductionStep,
  validateProductionStepsForSave
} from '@/utils/recipeDesigner/productionSteps'
import type { DesignerProductionStep } from '@/types/recipeDesigner'

function clean(source: string) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

describe('设计器 · 制作步骤纯文本编辑器（极简自适应版）', () => {
  const component = clean(productionStepsEditorSource)
  const editor = clean(editorSource)
  const launchDrawer = clean(launchReadinessSource)

  it('按草稿加载步骤，保存走 PATCH production-steps，支持 AI 重写与小齿轮配置', () => {
    expect(component).toContain('recipeDesignerApi.getDraftProductionSteps')
    expect(component).toContain('recipeDesignerApi.updateDraftProductionSteps')
    expect(component).toContain('recipeDesignerApi.generateDraftProductionSteps')
    expect(component).toContain('editInstruction')
    expect(component).toContain('fallbackReason')
    expect(component).toContain('showConfigGear')
    expect(component).toContain("emit('open-config')")
    expect(designerApiSource).toContain(
      '`/recipe-designer/drafts/${draftId}/production-steps`'
    )
    expect(designerApiSource).toContain(
      '`/recipe-designer/drafts/${draftId}/production-steps/generate`'
    )
  })

  it('以高度自适应纯文本区编辑并自动保存，按行自动编号兼容小程序展示', () => {
    expect(component).toContain(':autosize="{ minRows: 4 }"')
    expect(component).toContain('textToPayloadSteps')
    expect(component).toContain('stepsToText')
    expect(component).toContain('scheduleAutoSave')
    expect(component).toContain("emit('dirty-change'")
    expect(component).toContain("emit('saving-change'")
    expect(component).toContain('PRODUCTION_STEP_LIMITS.maxSteps')
  })

  it('平铺嵌在收尾与交付抽屉内，且保留编辑器原有补剂与预处理 UI', () => {
    expect(launchDrawer).toContain('ProductionStepsEditor')
    expect(launchDrawer).toContain(':draft-id="draftId"')
    expect(launchDrawer).toContain('@saved="handleStepsSaved"')
    expect(launchDrawer).toContain('@dirty-change')
    expect(launchDrawer).toContain('flushPendingWrapupEdits')
    expect(editor).not.toContain('productionStepsDrawerVisible')
    expect(editor).toContain('SupplementTargetDialog')
    expect(editor).toContain('PREPARATION_FIELD_LABEL')
  })

  it('类型与 API 载荷命名和路由契约一致', () => {
    expect(designerTypesSource).toContain('DesignerProductionStep')
    expect(designerTypesSource).toContain('DesignRecipeProductionStepsResult')
    expect(designerTypesSource).toContain('UpdateDesignRecipeProductionStepsPayload')
    expect(designerTypesSource).toContain('productionSteps: DesignerProductionStep[]')
    expect(designerApiSource).toContain('DesignRecipeProductionStepsResult')
  })
})

describe('制作步骤工具函数 · 结构化步骤校验与排序保持兼容', () => {
  it('顺序与 sortOrder 始终一致，坏步骤被丢弃，最终载荷可直接 PATCH', () => {
    let steps: DesignerProductionStep[] = normalizeProductionSteps([
      { sortOrder: 2, instruction: '混合均匀', durationMinutes: 5 },
      { sortOrder: 1, instruction: '称重', equipment: '厨房秤' },
      { sortOrder: 3, instruction: '   ' }
    ])
    expect(steps.map((step) => step.instruction)).toEqual(['称重', '混合均匀'])
    expect(steps.map((step) => step.sortOrder)).toEqual([1, 2])

    steps = appendProductionStep(steps)
    const appended = steps[steps.length - 1]
    expect(appended).toBeDefined()
    if (!appended) return
    appended.instruction = ' 分装冷冻 '
    appended.temperatureC = -18
    steps = moveProductionStep(steps, 2, 'up')
    steps = removeProductionStep(steps, 2)

    const validation = validateProductionStepsForSave(steps)
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    expect(buildProductionStepsPayload(steps)).toEqual(validation.steps)
  })

  it('缺操作说明 / 温度越界时不允许保存', () => {
    const steps = normalizeProductionSteps([
      { sortOrder: 1, instruction: '称重' },
      { sortOrder: 2, instruction: '烘烤' }
    ])
    const baked = steps[1]
    if (!baked) return
    baked.temperatureC = 600
    const validation = validateProductionStepsForSave(steps)
    expect(validation.ok).toBe(false)

    const emptyInstruction = validateProductionStepsForSave([
      { sortOrder: 1, instruction: '   ' }
    ])
    expect(emptyInstruction.ok).toBe(false)
  })
})
