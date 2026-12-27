import { describe, expect, it } from 'vitest'
import reportDrawerSource from '@/views/RecipeDesigner/components/NutritionReportDrawer.vue?raw'
import readinessDrawerSource from '@/views/RecipeDesigner/components/LaunchReadinessDrawer.vue?raw'
import helperSource from '@/utils/recipeDesigner/nutritionReport.ts?raw'
import apiSource from '@/api/recipeDesigner.ts?raw'
import typesSource from '@/types/recipeDesigner.ts?raw'

function clean(source: string) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

describe('营养报告 · 类型与 API 契约', () => {
  it('上线检查概要新增 reportGenerated / reportStale', () => {
    expect(typesSource).toContain('reportGenerated: boolean')
    expect(typesSource).toContain('reportStale: boolean')
    expect(typesSource).toContain('reportAvailable: boolean')
  })

  it('定义持久化营养报告信封与发布口径报告结构', () => {
    for (const field of [
      'export interface DraftNutritionReportEnvelope',
      'export interface DraftNutritionReport {',
      'export interface DraftNutritionReportIngredientRow',
      'export interface DraftNutritionReportMacroRow',
      'export interface DraftNutritionReportEnergyDensityRow',
      'export interface DraftNutritionReportNutrientSection',
      'draftId: string',
      'generatedAt: string | null',
      'revision: number | null',
      'stale: boolean',
      'report: DraftNutritionReport | null',
      'ingredientRows: DraftNutritionReportIngredientRow[]',
      'macroRows: DraftNutritionReportMacroRow[]',
      'energyDensityRows: DraftNutritionReportEnergyDensityRow[]',
      'nutrientSections: Record<string, DraftNutritionReportNutrientSection>'
    ]) {
      expect(typesSource).toContain(field)
    }
  })

  it('API 提供 GET / POST 两个方法，使用同一路径', () => {
    expect(apiSource).toContain('getDraftNutritionReport:')
    expect(apiSource).toContain('generateDraftNutritionReport:')
    expect(apiSource).toContain(
      'api.get(`/recipe-designer/drafts/${draftId}/nutrition-report`)'
    )
    expect(apiSource).toContain(
      'api.post(`/recipe-designer/drafts/${draftId}/nutrition-report`)'
    )
  })
})

describe('营养报告抽屉', () => {
  const drawer = clean(reportDrawerSource)

  it('展示生成时间，过期时给出明确警告', () => {
    expect(drawer).toContain('formatDateTime(props.snapshot?.generatedAt)')
    expect(drawer).toContain('v-if="showMeta"')
    expect(drawer).toContain('生成时间')
    expect(drawer).toContain('v-if="isStale"')
    expect(drawer).toContain('报告已过期')
    expect(drawer).toContain('重新生成')
  })

  it('渲染原料 / 宏量 / 能量密度 / 营养素分区四块', () => {
    expect(drawer).toContain('v-for="row in ingredientRows"')
    expect(drawer).toContain('row.ingredientName')
    expect(drawer).toContain('row.concentrationLabel ?? row.amountLabel')
    expect(drawer).toContain('row.weightPercentLabel')

    expect(drawer).toContain('v-for="row in macroRows"')
    expect(drawer).toContain('row.dryMatterLabel')
    expect(drawer).toContain('row.energyPercentLabel')

    expect(drawer).toContain('v-for="row in energyDensityRows"')
    expect(drawer).toContain(
      'orderEnergyDensityRows(report.value?.energyDensityRows ?? [])'
    )

    expect(drawer).toContain('v-for="section in nutrientSections"')
    expect(drawer).toContain('section.dryMatterHeader')
    expect(drawer).toContain('v-for="row in section.rows"')
    expect(drawer).toContain('nutrientRowStatusClass(row.status)')
  })

  it('有临床加严约束时顶部展示「本单临床加严约束」并在明细行标注「临床加严」与原标准对照', () => {
    expect(drawer).toContain('v-if="clinicalAdjustments.length > 0"')
    expect(drawer).toContain('本单临床加严约束')
    expect(drawer).toContain('row.baseRangeLabel')
    expect(drawer).toContain('row.targetRangeLabel')
    expect(drawer).toContain('row.currentWithUnitLabel')
    expect(drawer).toContain('formatClinicalAdjustmentBasis(row)')
    expect(drawer).toContain('v-if="row.overriddenByPlan"')
    expect(drawer).toContain('>临床加严</el-tag>')
    expect(drawer).toContain('hasChangedBound(row.minLabel, row.baseMinLabel)')
    expect(drawer).toContain('hasChangedBound(row.maxLabel, row.baseMaxLabel)')
  })

  it('加载 / 错误 / 空报告都有可交互状态，且不跳转路由', () => {
    expect(drawer).toContain('props.loading')
    expect(drawer).toContain('el-skeleton')
    expect(drawer).toContain('props.error')
    expect(drawer).toContain("emit('retry')")
    expect(drawer).toContain('还没有生成营养报告')

    expect(drawer).not.toContain('useRouter')
    expect(drawer).not.toContain('router.push')
    expect(drawer).toContain('v-model="visible"')
  })
})

describe('上线检查 · 营养报告动作', () => {
  const readiness = clean(readinessDrawerSource)
  const helper = clean(helperSource)

  it('顶部统一提供「查看营养报告」按钮，按状态透明拉取或实时生成最新报告', () => {
    expect(readiness).toContain('查看营养报告')
    expect(readiness).toContain('@click="openNutritionReport"')
    expect(readiness).toContain(
      'resolveNutritionReportAction(readiness.value.summary)'
    )

    expect(helper).toContain("label: '生成营养报告'")
    expect(helper).toContain("label: '查看营养报告'")
    expect(helper).toContain("label: '报告已过期，重新生成'")
  })

  it('查看走 GET、生成走 POST，生成后刷新上线检查', () => {
    const fnIndex = readiness.indexOf('async function openNutritionReport()')
    expect(fnIndex).toBeGreaterThan(-1)
    const fnEnd = readiness.indexOf('\n}\n', fnIndex)
    expect(fnEnd).toBeGreaterThan(fnIndex)
    const block = readiness.slice(fnIndex, fnEnd)

    expect(block).toContain('recipeDesignerApi.getDraftNutritionReport(props.draftId)')
    expect(block).toContain(
      'recipeDesignerApi.generateDraftNutritionReport(props.draftId)'
    )
    expect(block).toContain('reportDrawerVisible.value = true')
    expect(block).toContain('loadReadiness()')
    expect(block.indexOf('generateDraftNutritionReport')).toBeLessThan(
      block.indexOf('loadReadiness()')
    )
  })

  it('挂载营养报告抽屉并支持加载失败重试', () => {
    expect(readiness).toContain(
      "import NutritionReportDrawer from './NutritionReportDrawer.vue'"
    )
    expect(readiness).toContain('v-model="reportDrawerVisible"')
    expect(readiness).toContain(':snapshot="reportSnapshot"')
    expect(readiness).toContain(':loading="reportLoading"')
    expect(readiness).toContain(':error="reportError"')
    expect(readiness).toContain('@retry="retryNutritionReport"')
    expect(readiness).toContain('async function retryNutritionReport()')
  })

  it('阻断项前置在已通过折叠条上方，打开即见核心卡点', () => {
    const blockerIndex = readiness.indexOf('lr-issue--blocker')
    const passedIndex = readiness.indexOf('lr-passed-box')
    expect(blockerIndex).toBeGreaterThan(-1)
    expect(passedIndex).toBeGreaterThan(-1)
    expect(blockerIndex).toBeLessThan(passedIndex)
  })
})
