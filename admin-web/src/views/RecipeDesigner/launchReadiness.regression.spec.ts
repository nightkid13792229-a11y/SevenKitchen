import { describe, expect, it } from 'vitest'
import drawerSource from '@/views/RecipeDesigner/components/LaunchReadinessDrawer.vue?raw'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import apiSource from '@/api/recipeDesigner.ts?raw'
import typesSource from '@/types/recipeDesigner.ts?raw'

function clean(source: string) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

describe('收尾与交付 / 入仓检查 · API 与类型契约', () => {
  it('按草稿读取 GET launch-readiness，返回 DraftLaunchReadiness', () => {
    expect(apiSource).toContain('getDraftLaunchReadiness')
    expect(apiSource).toContain(
      'getDraftLaunchReadiness: (draftId: string): Promise<DraftLaunchReadiness>'
    )
    expect(apiSource).toContain(
      '`/recipe-designer/drafts/${draftId}/launch-readiness`'
    )
    expect(apiSource).toContain(
      'api.get(`/recipe-designer/drafts/${draftId}/launch-readiness`)'
    )
  })

  it('响应字段与后端共享门槛一致（含新门禁代码）', () => {
    for (const field of [
      'draftId: string',
      'designMode: DesignRecipeDesignMode',
      'ready: boolean',
      'blockers: LaunchReadinessBlocker[]',
      'warnings: LaunchReadinessWarning[]',
      'summary: DraftLaunchReadinessSummary'
    ]) {
      expect(typesSource).toContain(field)
    }

    expect(typesSource).toContain("'NAME_TOO_LONG'")
    expect(typesSource).toContain("'SUPPLEMENT_TARGETS_REQUIRED'")
    expect(typesSource).toContain("'PREPARATION_METHOD_REQUIRED'")
    expect(typesSource).toContain("'PRODUCTION_STEPS_REQUIRED'")
    expect(typesSource).toContain("'NUTRITION_REPORT_UNAVAILABLE'")
    expect(typesSource).toContain("'REVIEW_REQUIRED'")
    expect(typesSource).toContain("'WRAPUP_CONTENT_STALE'")
  })
})

describe('收尾与交付抽屉 · 极简结构与交互', () => {
  const drawer = clean(drawerSource)

  it('以 draftId 打开并支持手动刷新，不跳转路由', () => {
    expect(drawer).toContain('props.modelValue')
    expect(drawer).toContain('props.draftId')
    expect(drawer).toContain(
      'recipeDesignerApi.getDraftLaunchReadiness(props.draftId)'
    )
    expect(drawer).toContain('@click="loadReadiness"')
    expect(drawer).toContain("emit('update:modelValue', value)")
    expect(drawer).toContain('v-model="visible"')
    expect(drawer).not.toContain('useRouter')
    expect(drawer).not.toContain('router.push')
    expect(drawer).toContain('v-loading="loading"')
  })

  it('顶部按模式展示语义状态与业务上下文，不再堆叠六宫格配方指标条', () => {
    expect(drawer).toContain('launchReadinessModeStatusLabel')
    expect(drawer).toContain('收尾与交付')
    expect(drawer).toContain('入仓检查')
    expect(drawer).toContain('orderWorkspace?.dogName')
    expect(drawer).not.toContain('buildLaunchSummaryRows')
    expect(drawer).not.toContain('launchReadinessModeNote')
  })

  it('阻断项与提醒项前置在第一屏并支持「去处理」快捷定位，已通过项默认折叠', () => {
    expect(drawer).toContain('交付前核对')
    expect(drawer).toContain('handleBlockerJump')
    expect(drawer).toContain('buildLaunchCorePassedChecks(readiness.value)')
    expect(drawer).toContain('passedExpanded')
    expect(drawer.indexOf('lr-issue--blocker')).toBeLessThan(
      drawer.indexOf('lr-passed-box')
    )
    expect(drawer).not.toContain('{{ blocker.code }}')
    expect(drawer).not.toContain('{{ warning.code }}')
  })

  it('加载失败展示内联错误与重试按钮，并防止旧响应覆盖', () => {
    expect(drawer).toContain('核对加载失败，请稍后重试')
    expect(drawer).toContain('el-skeleton')
    expect(drawer).toContain('重试')
    expect(drawer).toContain('requestSeq')
    expect(drawer).toContain('if (seq !== requestSeq) return')
  })

  it('CATALOG 抽屉只读展示系列共用资料，并支持就地打开系列发布抽屉', () => {
    expect(drawer).toContain('seriesId?: string')
    expect(drawer).toContain('if (!props.seriesId || props.orderId)')
    expect(drawer).toContain('recipeDesignerApi.getSeriesReleaseReadiness(props.seriesId)')
    expect(drawer).toContain("emit('open-series-release')")
    expect(drawer).toContain('系列共用资料')
    expect(drawer).toContain('编辑 / 发布系列资料')
    expect(drawer).not.toContain('目标健康标签')
  })

  it('底部吸顶交付栏按单份/多份订单智能显示按钮，并支持内联人工审核备注', () => {
    expect(drawer).toContain('#footer')
    expect(drawer).toContain('确认并交付给顾客')
    expect(drawer).toContain('标记本份就绪')
    expect(drawer).toContain('本份就绪并整单交付')
    expect(drawer).toContain('重新交付并完成售后')
    expect(drawer).toContain('保存到系列仓库')
    expect(drawer).toContain('REVIEW_REQUIRED')
    expect(drawer).toContain('manualReviewNote')
    expect(drawer).toContain('footerStatusText')
  })

  it('管理员可在收尾 Agent 旁打开配置调试抽屉，支持保存并重新生成', () => {
    expect(drawer).toContain('WrapupAgentConfigDrawer')
    expect(drawer).toContain('RecipeCoverConfigDrawer')
    expect(drawer).toContain(':show-config-gear="isAdmin"')
    expect(drawer).toContain('@saved-and-regenerate=')
  })

  it('定制单 AI 收尾入口合二为一，支持一键生成空缺与按最新配方重新生成', () => {
    expect(drawer).toContain('AI 一键生成收尾内容')
    expect(drawer).toContain('按最新配方重新生成')
    expect(drawer).toContain('confirmRegenerateWrapup')
    expect(drawer).toContain('value="coverImage"')
    expect(drawer).toContain('overwrite: true')
  })
})

describe('编辑器 · 收尾与交付入口', () => {
  const editor = clean(editorSource)

  it('头部提供「收尾与交付 / 产品线发布」单入口：定制走收尾抽屉，产品线直达发布抽屉', () => {
    expect(editor).toContain(
      "import LaunchReadinessDrawer from './components/LaunchReadinessDrawer.vue'"
    )
    expect(editor).toContain('@click="openLaunchReadiness"')
    expect(editor).toContain("isOrderDesign ? '收尾与交付' : '产品线发布'")
    expect(editor).toContain(':icon="CircleCheck"')
  })

  it('打开前先刷保存队列，再打开抽屉；不跳转路由', () => {
    const fnIndex = editor.indexOf('async function openLaunchReadiness()')
    expect(fnIndex).toBeGreaterThan(-1)
    const fnEnd = editor.indexOf('\n}\n', fnIndex)
    expect(fnEnd).toBeGreaterThan(fnIndex)
    const openBlock = editor.slice(fnIndex, fnEnd)

    expect(openBlock).toContain('await flushNow()')
    expect(openBlock).toContain('waitForSaveIdle()')
    expect(openBlock).toContain('launchReadinessVisible.value = true')
    expect(openBlock.indexOf('await flushNow()')).toBeLessThan(
      openBlock.indexOf('launchReadinessVisible.value = true')
    )
    expect(openBlock).not.toContain('router.push')
    expect(editor).toContain('v-model="launchReadinessVisible"')
    expect(editor).toContain(':draft-id="currentDraftId"')
  })

  it('把系列 id 传给抽屉，并能从检查结果切到食谱列表', () => {
    const tagStart = editor.indexOf('<LaunchReadinessDrawer')
    expect(tagStart).toBeGreaterThan(-1)
    const tagEnd = editor.indexOf('/>', tagStart)
    const drawerTag = editor.slice(tagStart, tagEnd)

    expect(drawerTag).toContain(':series-id="seriesId"')
    expect(drawerTag).toContain('@go-to-series-list="goToSeriesListFromCheck"')
  })
})
