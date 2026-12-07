import { describe, expect, it } from 'vitest'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import catalogPanelSource from '@/views/RecipeDesigner/components/CatalogSeriesInsightPanel.vue?raw'
import agentDrawerSource from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue?raw'
import releaseDrawerSource from '@/views/RecipeDesigner/components/SeriesReleaseDrawer.vue?raw'
import wrapupConfigSource from '@/views/RecipeDesigner/components/WrapupAgentConfigDrawer.vue?raw'
import agentConfigPageSource from '@/views/AgentConfig/index.vue?raw'

describe('通用食谱（CATALOG）AI 与编辑器一体化升级回归契约', () => {
  it('Editor.vue 对定制与产品线统一使用常驻 AI 聊天栏，右侧动态挂载「系列与定位」与就地「系列发布」抽屉', () => {
    expect(editorSource).toContain('CatalogSeriesInsightPanel')
    expect(editorSource).toContain('SeriesReleaseDrawer')
    expect(editorSource).toContain("isOrderDesign ? '爱犬信息' : '系列与定位'")
    expect(editorSource).toContain('pane-agent')
    expect(editorSource).toContain(':design-mode="isOrderDesign ? \'ORDER\' : \'CATALOG\'"')
    expect(editorSource).toContain('openSeriesReleaseDrawerInEditor')
    expect(editorSource).not.toContain('v-if="!isOrderDesign"\n      v-model="agentDrawerVisible"')
  })

  it('CatalogSeriesInsightPanel.vue 具备置顶营养方案依据弹窗、五阶段样板复制、货架竞品对比与可选参考爱犬', () => {
    expect(catalogPanelSource).toContain('当前营养方案')
    expect(catalogPanelSource).toContain('一、设立依据')
    expect(catalogPanelSource).toContain('二、结论依据')
    expect(catalogPanelSource).toContain('推荐样板')
    expect(catalogPanelSource).toContain('copySeriesStageIngredients')
    expect(catalogPanelSource).toContain('一键复制「')
    expect(catalogPanelSource).toContain('复制原料')
    expect(catalogPanelSource).toContain('setReferenceDog')
    expect(catalogPanelSource).toContain("emit('open-series-release')")
  })

  it('RecipeAgentDrawer.vue 支持产品线同系列已确认方案一键沿用', () => {
    expect(agentDrawerSource).toContain('designMode?: "ORDER" | "CATALOG"')
    expect(agentDrawerSource).toContain('inheritableSeriesPlan')
    expect(agentDrawerSource).toContain('inheritSeriesAgentPlan')
    expect(agentDrawerSource).toContain('showSeriesReuseBanner')
    expect(agentDrawerSource).toContain('沿用「{{ inheritableSeriesPlan?.lifeStageLabel }}」方案')
  })

  it('SeriesReleaseDrawer.vue 提供一键 AI 补齐、单张封面重生成与三处管理员配置小齿轮', () => {
    expect(releaseDrawerSource).toContain('AI 一键补齐展示资料')
    expect(releaseDrawerSource).toContain('autofillSeriesRelease')
    expect(releaseDrawerSource).toContain('含 1 张 AI 封面')
    expect(releaseDrawerSource).toContain('按最新原料生成 1 张封面')
    expect(releaseDrawerSource).toContain('generateSeriesCopywriting')
    expect(releaseDrawerSource).toContain(':show-config-gear="isAdmin"')
    expect(releaseDrawerSource).toContain('WrapupAgentConfigDrawer')
    expect(releaseDrawerSource).toContain('RecipeCoverConfigDrawer')
    expect(releaseDrawerSource).toContain("openReleaseAgentConfig('copywriting')")
    expect(releaseDrawerSource).toContain("openReleaseAgentConfig('name')")
  })

  it('WrapupAgentConfigDrawer.vue 与 AgentConfig/index.vue 完整打通 RECIPE_COPYWRITING 与各专项提示词入口', () => {
    expect(wrapupConfigSource).toContain("promptPurpose === 'RECIPE_COPYWRITING'")
    expect(wrapupConfigSource).toContain('sellingPointMaxLength')
    expect(wrapupConfigSource).toContain('forbiddenClaims')
    expect(wrapupConfigSource).toContain('forbiddenInternalTerms')
    expect(wrapupConfigSource).toContain('showRegenerate')

    expect(agentConfigPageSource).toContain('RECIPE_NAMING_CATALOG')
    expect(agentConfigPageSource).toContain('RECIPE_NAMING_ORDER')
    expect(agentConfigPageSource).toContain('RECIPE_COPYWRITING')
    expect(agentConfigPageSource).toContain('RECIPE_DESIGN_RATIONALE')
    expect(agentConfigPageSource).toContain('RECIPE_PRODUCTION_STEPS')
    expect(agentConfigPageSource).toContain('<WrapupAgentConfigDrawer')
  })
})
