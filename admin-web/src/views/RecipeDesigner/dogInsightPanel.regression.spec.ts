import { describe, expect, it } from 'vitest'
// admin-web 的 vitest 是 node 环境、没有 jsdom / test-utils，
// 所以页面接线用 `?raw` 读源码来锁；算法本身由 dogInsight.spec.ts 真跑。
import panelSource from '@/views/RecipeDesigner/components/DogInsightPanel.vue?raw'
import clinicalPlanDetailDialogsSource from '@/views/RecipeDesigner/components/ClinicalPlanDetailDialogs.vue?raw'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import typeSource from '@/types/recipeDesigner.ts?raw'

/**
 * 读源码断言前必须剥注释。
 *
 * 模板注释里可能写着「以前这里显示确诊/可疑」，直接 includes 会被自己的
 * 说明文字骗到；JS 注释同理。
 */
function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

function templateOf(source: string): string {
  const start = source.indexOf('<template>')
  const end = source.lastIndexOf('</template>')
  return start >= 0 && end > start ? source.slice(start, end + '</template>'.length) : ''
}

function scriptOf(source: string): string {
  const start = source.indexOf('<script setup lang="ts">')
  const end = source.indexOf('</script>', start)
  return start >= 0 && end > start ? source.slice(start, end) : ''
}

const cleanPanel = stripComments(panelSource)
const template = stripComments(templateOf(panelSource))
const script = stripComments(scriptOf(panelSource))

describe('爱犬指导面板 · 方案 A 顶卡固定 + 双页签布局', () => {
  it('顶部固定名片/主蛋白/红线条，下方双页签按「营养方案 → 内部设计备忘」与「本单需求 → 过敏信息 → 顾客额外备注 → 折叠档案」组织', () => {
    expect(template).toContain('dog-sticky-header')
    expect(template).toContain('dog-specs-strip')
    expect(template).toContain('dog-redline-banner')
    expect(template).toContain('data-testid="dog-insight-tab-plan"')
    expect(template).toContain('data-testid="dog-insight-tab-profile"')
    expect(script).toContain("const activeTab = ref<'plan' | 'profile'>('plan')")

    const anchors = [
      '主蛋白',
      '营养方案',
      '本单与档案',
      '当前营养方案',
      '内部设计备忘',
      '本单需求',
      '过敏信息',
      '顾客额外备注',
      '就诊 / 体检',
      '基础档案',
      '历史订单食谱',
      '天吃过的食材',
    ]
    let lastIndex = -1
    for (const anchor of anchors) {
      const index = template.indexOf(anchor, lastIndex + 1)
      expect(index, `缺少区块或顺序不对：${anchor}`).toBeGreaterThan(lastIndex)
      lastIndex = index
    }
  })

  it('当前营养方案支持紧凑对齐数值清单与设计规则展开/收起切换', () => {
    expect(template).toContain('plan-numeric-list')
    expect(template).toContain('plan-rules-list')
    expect(template).toContain('data-testid="toggle-plan-rules-btn"')
    expect(script).toContain('const rulesExpanded = ref(false)')
    expect(template).toContain('jumpToProfileSection(')
  })

  it('质量审查兜底：顶部红线合并手填过敏、跳转扣固定头高度、切页签回顶、多附件弹窗可切换且无方案默认落到本单与档案', () => {
    expect(template).toContain('过敏：{{ allergyRedlineText }}')
    expect(template).not.toContain('严禁：{{ allergyRedlineText }}')
    expect(script).toContain('if (orderAllergyTextExtra.value)')
    expect(script).toContain('parts.push(orderAllergyTextExtra.value)')
    expect(script).toContain('stickyHeaderRef.value?.offsetHeight')
    expect(script).toContain("getScrollContainer()?.scrollTo({ top: 0 })")
    expect(template).toContain('data-testid="attachment-gallery-switcher"')
    expect(script).toContain('function openAttachmentList(')
    expect(script).toContain("activeTab.value = insight.value?.activeNutritionPlan ? 'plan' : 'profile'")
  })

  it('主蛋白只展示映射结果，不提供选择器', () => {
    expect(template).toContain('{{ proteinText }}')
    expect(script).toContain('formatRequestedProteins(')
    expect(template).not.toContain('requestedProteinCodes')
    expect(template).not.toContain('el-checkbox-group')
    expect(template).not.toContain('proteinMode')
  })

  it('本单需求包含定制目标、健康管理、疾病说明与喜好忌口', () => {
    expect(template).toContain('定制目标')
    expect(template).toContain('肠胃情况')
    expect(template).toContain('健康管理')
    expect(template).toContain('喜好与忌口')
    expect(template).toContain('当前营养方案')
    expect(template).toContain('<ClinicalPlanDetailDialogs')
    expect(clinicalPlanDetailDialogsSource).toContain('一、设立依据')
    expect(clinicalPlanDetailDialogsSource).toContain('二、结论依据')
    expect(clinicalPlanDetailDialogsSource).toContain('具体来源')
    expect(clinicalPlanDetailDialogsSource).toContain('文献原文')
    expect(clinicalPlanDetailDialogsSource).toContain('中文直译')
    expect(template).not.toContain('知识库定位')
    expect(script).toContain('formatPlanConstraintBadge')
    expect(script).toContain('openNumericConstraintDetail')
    expect(script).toContain('openNonNutrientConstraintDetail')
    expect(cleanPanel).toContain('targetGoal')
    expect(cleanPanel).toContain('needsHealthManagement')
    expect(cleanPanel).toContain('medicalConditions')
    expect(cleanPanel).toContain('preferredIngredients')
    expect(cleanPanel).toContain('dislikedIngredients')
    expect(cleanPanel).toContain('preferredFoods')
    expect(cleanPanel).toContain('pickyFoods')
  })

  it('过敏信息展示来源与可信度标签', () => {
    expect(template).toContain('allergyDisplayItems')
    expect(script).toContain('buildAllergyFacts(')
    expect(script).toContain('allergyDetail')
    expect(template).toContain('本单填写')
  })

  it('就诊 / 体检展示近 5 条记录时间线且不展示原始化验数值', () => {
    expect(template).toContain('就诊 / 体检')
    expect(template).toContain('healthTimeline.medicals')
    expect(template).toContain('healthTimeline.checkups')
    expect(script).toContain('medicalRecords')
    expect(script).toContain('checkupRecords')

    for (const removed of [
      'labValues',
      'lab_values',
      'vitals',
      'chiefComplaint',
      'exams',
    ]) {
      expect(cleanPanel, `不应展示：${removed}`).not.toContain(removed)
    }
  })

  it('就诊体检、基础档案、最近食材三个折叠区默认收起', () => {
    expect(template).toContain('el-collapse v-model="openSections"')
    expect(template).toContain('name="health"')
    expect(template).toContain('name="profile"')
    expect(template).toContain('name="recent"')
    expect(script).toContain('const openSections = ref<string[]>([])')
    expect(template).not.toContain('default-expanded-names')
  })

  it('基础档案摘要进入顶部，详细字段保留在折叠区', () => {
    expect(template).toContain('profileSummary')
    for (const label of [
      '绝育状态',
      '活动量',
      '每日餐数',
      '零食摄入',
      '每日目标能量',
    ]) {
      expect(template).toContain(label)
    }
  })

  it('顾客额外备注只读展示', () => {
    expect(template).toContain('顾客额外备注')
    expect(template).toContain('additionalNotes')
  })

  it('删除「编辑备注」直接编辑与保存链路', () => {
    for (const removed of [
      '编辑备注',
      'saveNotes',
      'notesForm',
      'editingNotes',
      'savingNotes',
      'UpdateDogDesignNotesPayload',
      '保存到爱犬档案',
    ]) {
      expect(cleanPanel, `不应再出现：${removed}`).not.toContain(removed)
    }
  })

  it('保留更换参考爱犬与最近天数选择', () => {
    expect(template).toContain('更换参考爱犬')
    expect(template).toContain('设置参考爱犬')
    expect(script).toContain('openDogPicker')
    expect(script).toContain('recipeDesignerApi.setReferenceDog')
    expect(template).toContain('RECENT_DAYS_OPTIONS')
    expect(template).toContain('v-model="recentDays"')
    expect(template).toContain('handleRecentDaysChange')
  })

  it('不再做「与当前配方重合」的自动提醒和红色着色', () => {
    for (const removed of [
      'collisionIds',
      'collisionCount',
      'collision-warning',
      '建议替换',
      'current-ingredient-ids',
      'current-ingredient-names',
    ]) {
      expect(cleanPanel, `不应再出现：${removed}`).not.toContain(removed)
    }
  })
})

describe('设计器 · 爱犬面板接线', () => {
  it('新接口字段都已进入前端类型', () => {
    const types = stripComments(typeSource)
    expect(types).toContain('interface DogLatestMedicalRecord')
    expect(types).toContain('interface DogLatestCheckupRecord')
    expect(types).toContain('latestMedicalRecord: DogLatestMedicalRecord | null')
    expect(types).toContain('latestCheckupRecord: DogLatestCheckupRecord | null')
    expect(types).toContain('recipeQuantity: number')
    expect(types).toContain('requestedProteinCodes: string[]')
  })

  it('不再向面板传「配方命中」所需的名字/ID', () => {
    const editor = stripComments(editorSource)
    expect(editor).not.toContain(':current-ingredient-ids')
    expect(editor).not.toContain(':current-ingredient-names')
    expect(editor).not.toContain('currentIngredientIds')
    expect(editor).not.toContain('currentIngredientNames')
  })

  it('面板仍然挂在编辑页右栏', () => {
    const editor = stripComments(editorSource)
    expect(editor).toContain('<DogInsightPanel')
    expect(editor).toContain(':dog-id="referenceDogId"')
    expect(editor).toContain('@dog-changed=')
  })
})

describe('设计器 · 爱犬面板渲染回归（2026-10-22）', () => {
  it('本单文案使用 computed 值，不能把函数源码渲染到页面', () => {
    const panel = stripComments(panelSource)
    expect(panel).toContain('const stomachText = computed(')
    expect(panel).toContain('const currentFoodText = computed(')
    expect(panel).toContain('const changeReasonText = computed(')
    expect(panel).not.toContain('function stomachText()')
    expect(panel).not.toContain('function currentFoodText()')
    expect(panel).not.toContain('function changeReasonText()')
    expect(panel).toContain('{{ stomachText }}')
    expect(panel).toContain('{{ currentFoodText }}')
    expect(panel).toContain('{{ changeReasonText }}')
  })

  it('订单过敏原文已被档案过敏原覆盖时不再重复显示', () => {
    const panel = stripComments(panelSource)
    expect(panel).toContain('orderAllergyTextExtra')
    expect(panel).toContain('allergyFacts.value.orderText')
    expect(panel).toContain('tokens.some((item) => !covered.has(item.toLowerCase()))')
    expect(panel).toContain('{{ orderAllergyTextExtra }}')
  })
})

describe('设计器 · 爱犬面板头部与附件（2026-10-22）', () => {
  const panel = stripComments(panelSource)
  const template = templateOf(panel)
  const editor = stripComments(editorSource)

  it('从订单进入时锁定参考爱犬，并展示本单号', () => {
    expect(template).toContain('lockReferenceDog')
    expect(template).toContain('本单已绑定该犬，不能更换')
    expect(template).toContain('insight.customRecipeOrder.orderId')
    const editor = stripComments(editorSource)
    expect(editor).toContain(':lock-reference-dog="Boolean(route.query.orderId)"')
  })

  it('顾客随单附件与最近就诊/体检附件都有入口', () => {
    expect(template).toContain('顾客随单附件')
    expect(template).toContain('orderAttachments')
    expect(template).toContain('查看就诊附件')
    expect(template).toContain('查看体检附件')
  })

  it('基础档案摘要进入顶部，详情折叠', () => {
    expect(template).toContain('profileSummary')
    expect(template).toContain('dog-summary')
    expect(template).toContain('name="profile"')
  })
})

describe('设计器 · 爱犬信息命名 / 附件预览 / 历史食谱（2026-10-22）', () => {
  it('面板标题在订单定制模式为「爱犬信息」，在产品线模式为「系列与定位」', () => {
    const editor = stripComments(editorSource)
    expect(editor).toContain("isOrderDesign ? '爱犬信息' : '系列与定位'")
    expect(editor).not.toContain('<div class="pane-title">爱犬指导</div>')
  })

  it('附件在当前页弹窗预览，不再新开标签页', () => {
    const panel = stripComments(panelSource)
    const template = templateOf(panel)
    expect(panel).toContain('attachment-preview-dialog')
    expect(panel).toContain('openAttachment(url')
    expect(panel).toContain('attachment-preview-pdf')
    expect(panel).toContain('attachment-preview-image')
    expect(template).not.toContain(':href="url"')
  })

  it('历史订单食谱只展示名称、类型、日期', () => {
    const panel = stripComments(panelSource)
    const template = templateOf(panel)
    expect(template).toContain('历史订单食谱')
    expect(template).toContain('historyRecipes')
    expect(template).toContain('historyKindLabel')
    expect(template).not.toContain('recipeSnapshot')
  })
})

describe('爱犬指导面板 · 本单其他食谱（2026-10-22）', () => {
  it('从编辑器带上 draftId，并在历史板块顶部单独分组', () => {
    expect(script).toContain('props.draftId')
    expect(script).toContain('sameOrderRecipes')
    expect(script).toContain('historyOrderStatusLabel')
    expect(template).toContain('sameOrderRecipes.length > 0')
    expect(template).toContain('本单其他食谱')
    expect(template).toContain('本单')
    expect(template).toContain('openHistoryRecipe(item)')
  })

  it('类型包含 ORDER 来源，且不会把本单食谱混进历史数组', () => {
    expect(typeSource).toContain("'FINISHED' | 'CUSTOM' | 'ORDER'")
    expect(typeSource).toContain('sameOrderRecipes:')
  })
})

describe('爱犬指导面板 · 内部设计备忘（仅内部可见）', () => {
  it('位于「营养方案」页签中紧接当前营养方案下方，并支持原地编辑保存', () => {
    const planIdx = template.indexOf('当前营养方案')
    const internalIdx = template.indexOf('内部设计备忘')
    const profileTabIdx = template.indexOf('v-show="activeTab === \'profile\'"')
    expect(planIdx).toBeGreaterThan(-1)
    expect(internalIdx).toBeGreaterThan(planIdx)
    expect(profileTabIdx).toBeGreaterThan(internalIdx)
    expect(template).toContain('仅内部可见')
    expect(template).toContain('internalDesignNoteText')
    expect(script).toContain('recipeDesignerApi.updateDogDesignNotes(')
    expect(script).toContain('internalDesignNote: trimmed || null')
    expect(typeSource).toContain('internalDesignNote?: string | null')
  })
})
