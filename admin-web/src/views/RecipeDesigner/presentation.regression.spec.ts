import { describe, expect, it } from 'vitest'
import panelSource from '@/views/RecipeDesigner/components/PresentationPanel.vue?raw'
import fieldSource from '@/views/RecipeDesigner/components/AICoverField.vue?raw'
import drawerSource from '@/views/RecipeDesigner/components/LaunchReadinessDrawer.vue?raw'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import apiSource from '@/api/recipeDesigner.ts?raw'
import typeSource from '@/types/recipeDesigner.ts?raw'

function clean(source: string) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

describe('产品展示 · API 与类型契约', () => {
  it('展示字段走 PATCH presentation，并带 patch semantics 类型', () => {
    expect(apiSource).toContain('updateDraftPresentation')
    expect(apiSource).toContain(
      '`/recipe-designer/drafts/${draftId}/presentation`'
    )
    for (const field of [
      'coverImageUrl?: string | null',
      'coverTitle?: string | null',
      'description?: string | null',
      'sellingPoint?: string | null',
      'designRationale?: string | null',
      'detailImages?: string[] | null',
      'videoUrl?: string | null'
    ]) {
      expect(typeSource).toContain(field)
    }
  })

  it('适用生命阶段 / 健康标签走既有草稿 PATCH', () => {
    expect(apiSource).toContain('updateDraft: (')
    expect(typeSource).toContain('applicableLifeStages?: string[]')
    expect(typeSource).toContain('targetHealthTags?: string[]')
  })

  it('上线检查问题带可选 scope 与分支代码', () => {
    expect(typeSource).toContain('export type LaunchReadinessScope =')
    expect(typeSource).toContain('scope?: LaunchReadinessScope')
    for (const code of [
      'COVER_IMAGE_REQUIRED',
      'INGREDIENT_COST_MISSING',
      'SELLING_POINT_REQUIRED',
      'ORDER_ID_REQUIRED',
      'ORDER_QUANTITY_INVALID',
      'CUSTOMER_DOG_REQUIRED',
      'TARGET_HEALTH_TAGS_MISSING'
    ]) {
      expect(typeSource).toContain(`'${code}'`)
    }
  })
})

describe('产品展示 · 面板（极简自动保存版）', () => {
  const panel = clean(panelSource)

  it('使用封面上传组件，保留纯手工上传/预览/移除，不包含 AI 选图与配置小齿轮', () => {
    expect(panel).toContain("import AICoverField from './AICoverField.vue'")
    expect(panel).toContain('<AICoverField')
    expect(panel).toContain(':entity-id="draftId"')
    expect(panel).toContain(':baseline-value="baseline.coverImageUrl"')
    expect(panel).not.toContain('form.coverTitle')
    expect(panel).not.toContain('封面标题')
    const field = clean(fieldSource)
    expect(field).toContain('recipeApi.uploadImage')
    expect(field).not.toContain('AI 选图')
    expect(field).not.toContain('showConfigGear')
    expect(field).not.toContain('AI 封面候选')
    expect(field).toContain('建议 16:9 横图')
  })

  it('产品线分支只保留卖点，不再编辑目标健康标签', () => {
    expect(panel).toContain('v-if="isCatalog"')
    expect(panel).not.toContain('v-model="form.description"')
    expect(panel).not.toContain('适用生命阶段')
    expect(panel).toContain('v-model="form.sellingPoint"')
    expect(panel).not.toContain('目标健康标签')
    expect(panel).toContain('RECIPE_PRESENTATION_LIMITS.sellingPoint')
  })

  it('订单展示含高度自适应设计思路与可折叠顾客端分段预览，不再内嵌 AI 重写或配置入口', () => {
    expect(panel).toContain('设计思路')
    expect(panel).toContain('designRationale')
    expect(panel).not.toContain('generateDesignRationale')
    expect(panel).toContain(':autosize="{ minRows: 4 }"')
    expect(panel).not.toContain('open-rationale-config')
    expect(panel).not.toContain('rewriteInstruction')
    expect(panel).toContain('顾客端分段预览')
    expect(panel).not.toContain('订单信息来自本单，只读')
  })

  it('展示资料自动保存，只 PATCH 展示字段并通知抽屉刷新', () => {
    expect(panel).toContain('recipeDesignerApi.updateDraftPresentation(')
    expect(panel).not.toContain('recipeDesignerApi.updateDraft(props.draftId')
    expect(panel).toContain('buildPresentationPatch(form, baseline.value)')
    expect(panel).toContain('scheduleAutoSave')
    expect(panel).not.toContain('立即保存思路')
    expect(panel).not.toContain('保存展示资料')
    expect(panel).toContain("emit('saved'")
  })
})

describe('收尾与交付抽屉 · 产品展示集成', () => {
  const drawer = clean(drawerSource)

  it('嵌入产品展示面板，自动保存后重新拉核对结果', () => {
    expect(drawer).toContain(
      "import PresentationPanel from './PresentationPanel.vue'"
    )
    expect(drawer).toContain('<PresentationPanel')
    expect(drawer).toContain(':draft-id="draftId"')
    expect(drawer).toContain(':design-mode="readiness.designMode"')
    expect(drawer).toContain('@saved="handlePresentationSaved"')
    expect(drawer).toContain('@saving-change=')
  })

  it('订单交付动作在收尾抽屉，产品线统一引导至发布抽屉', () => {
    const editor = clean(editorSource)
    expect(editor).not.toContain('保存到系列仓库')
    expect(editor).not.toContain('发布到产品线')
    expect(drawer).toContain('open-series-release')
    expect(drawer).toContain('确认并交付给顾客')
  })
})
