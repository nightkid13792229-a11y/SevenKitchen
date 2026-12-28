import { describe, expect, it } from 'vitest'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import catalogPanelSource from '@/views/RecipeDesigner/components/CatalogSeriesInsightPanel.vue?raw'
import clinicalPlanDetailDialogsSource from '@/views/RecipeDesigner/components/ClinicalPlanDetailDialogs.vue?raw'
import releaseDrawerSource from '@/views/RecipeDesigner/components/SeriesReleaseDrawer.vue?raw'
import agentConfigPageSource from '@/views/AgentConfig/index.vue?raw'

describe('通用食谱（CATALOG）工作台与外部 Agent 基座回归契约', () => {
  it('Editor.vue 已移除内嵌 AI 对话栏，右侧动态挂载「爱犬信息 / 系列与定位」与就地「系列发布」抽屉', () => {
    expect(editorSource).toContain('CatalogSeriesInsightPanel')
    expect(editorSource).toContain('SeriesReleaseDrawer')
    expect(editorSource).toContain("isOrderDesign ? '爱犬信息' : '系列与定位'")
    expect(editorSource).not.toContain('RecipeAgentDrawer')
    expect(editorSource).not.toContain('pane-agent')
    expect(editorSource).toContain('openSeriesReleaseDrawerInEditor')
  })

  it('CatalogSeriesInsightPanel.vue 具备置顶营养方案依据弹窗、五阶段样板复制、货架竞品对比与可选参考爱犬', () => {
    expect(catalogPanelSource).toContain('当前营养方案')
    expect(catalogPanelSource).toContain('<ClinicalPlanDetailDialogs')
    expect(clinicalPlanDetailDialogsSource).toContain('一、设立依据')
    expect(clinicalPlanDetailDialogsSource).toContain('二、结论依据')
    expect(catalogPanelSource).toContain('推荐样板')
    expect(catalogPanelSource).toContain('copySeriesStageIngredients')
    expect(catalogPanelSource).toContain('一键复制「')
    expect(catalogPanelSource).toContain('复制原料')
    expect(catalogPanelSource).toContain('setReferenceDog')
    expect(catalogPanelSource).toContain("emit('open-series-release')")
  })

  it('SeriesReleaseDrawer.vue 仅保留纯粹人工发布与封面上传，不包含任何内嵌 AI 按钮或配置抽屉', () => {
    expect(releaseDrawerSource).toContain('handleCoverUpload')
    expect(releaseDrawerSource).toContain('saveSeriesReleaseDraft')
    expect(releaseDrawerSource).toContain('handleRelease')
    expect(releaseDrawerSource).toContain('handleUnpublish')
    expect(releaseDrawerSource).not.toContain('autofillSeriesRelease')
    expect(releaseDrawerSource).not.toContain('generateSeriesCopywriting')
    expect(releaseDrawerSource).not.toContain('generateSeriesAiCover')
    expect(releaseDrawerSource).not.toContain('WrapupAgentConfigDrawer')
    expect(releaseDrawerSource).not.toContain('RecipeCoverConfigDrawer')
  })

  it('AgentConfig/index.vue 不再包含食谱单点 AI 与封面生成配置入口', () => {
    expect(agentConfigPageSource).not.toContain('RECIPE_NAMING')
    expect(agentConfigPageSource).not.toContain('RECIPE_COPYWRITING')
    expect(agentConfigPageSource).not.toContain('RECIPE_DESIGN_RATIONALE')
    expect(agentConfigPageSource).not.toContain('RECIPE_PRODUCTION_STEPS')
    expect(agentConfigPageSource).not.toContain('RECIPE_COVER_IMAGE')
    expect(agentConfigPageSource).not.toContain('WrapupAgentConfigDrawer')
    expect(agentConfigPageSource).not.toContain('RecipeCoverConfigDrawer')
  })
})
