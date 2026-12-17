import { describe, expect, it } from 'vitest'

/**
 * 代客下单 · 带入上次需求 + 常驻狗狗档案（2026-11-16 · 2026-12-08 升级）
 *
 * admin-web 的 vitest 是 node 环境（没有 jsdom），页面挂不起来；
 * 所以这里用 `?raw` 读源码断言**接线**，真正的校正与合并规则在
 * `src/utils/__tests__/assistedIntakePrefill.spec.ts` 里真跑。
 *
 * ⚠️ 用 Vite 的 `?raw`，不要用 node:fs：构建的 tsconfig 里没有 node 类型。
 */
import page from './AssistedOrderCreate.vue?raw'
import drawer from './DogArchiveDrawer.vue?raw'
import panel from './DogArchivePanel.vue?raw'
import apiSource from '@/api/customRecipe.ts?raw'
import dogsApiSource from '@/api/dogs.ts?raw'
import healthPage from '@/views/Dogs/Health.vue?raw'
import apiClientSource from '@/api/index.ts?raw'
import helperSource from '@/utils/assistedOrder.ts?raw'

function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
}

const cleanPage = stripComments(page)
const cleanDrawer = stripComments(drawer)
const cleanPanel = stripComments(panel)
const cleanApi = stripComments(apiSource)
const cleanDogsApi = stripComments(dogsApiSource)
const cleanHealth = stripComments(healthPage)
const cleanApiClient = stripComments(apiClientSource)
const cleanHelper = stripComments(helperSource)

describe('带入上次定制需求与档案合并 · 接线', () => {
  it('★ 选完狗狗就并行读取上一单答案与健康档案，不做 AI 分析', () => {
    expect(cleanPage).toContain('loadDogContext(dogId)')
    expect(cleanPage).toContain('Promise.allSettled([')
    expect(cleanPage).toContain('customRecipeApi.getDogLastIntake(')
    expect(cleanPage).toContain('dogApi.getHealthOverview(dogId, false)')
    expect(cleanPage).toContain('normalizeLastIntake(')
    expect(cleanPage).toContain('applyIntakeDraft(')
    expect(cleanPage).toContain('handleDogSelected(dog.id, changed)')
  })

  it('★ 份数（recipeQuantity）默认为空，且带入上次需求时绝不自动填充份数和自选主蛋白', () => {
    expect(cleanPage).toContain('recipeQuantity: null')
    expect(cleanPage).toContain('function resetIntakeFields()')
    expect(cleanPage).toContain('form.recipeQuantity = null')
    expect(cleanPage).toContain("proteinMode.value = 'DIETITIAN'")
    expect(cleanPage).toContain('form.requestedProteinCodes = []')
    expect(cleanHelper).toContain('recipeQuantity: null')
    expect(cleanHelper).toContain('requestedProteinCodes: []')
    expect(cleanHelper).toContain("proteinMode: 'DIETITIAN'")
    // 份数为空时不发无效报价请求
    expect(cleanPage).toContain('if (rawQty === null || rawQty === undefined)')
    expect(cleanPage).toContain('if (!Number.isInteger(quantity) || quantity < 1)')
  })

  it('★ 校正时带上当前份数上限与选项字典（下线选项不能带进表单）', () => {
    expect(cleanPage).toContain('maxQuantity: maxQuantity.value')
    expect(cleanPage).toContain('allowedCurrentFoods:')
    expect(cleanPage).toContain('allowedChangeReasons:')
    expect(cleanPage).toContain('allowedStomach:')
    // 字典还没加载时不能传空数组，否则所有 code 都会被当"已下线"过滤掉
    expect(cleanPage).toContain('foodCodes.length ? foodCodes : undefined')
  })

  it('★ 读失败不能拦住下单（静默，保持空白）', () => {
    const fnStart = cleanPage.indexOf('async function loadDogContext')
    const fnEnd = cleanPage.indexOf('async function reloadCurrentArchive')
    const fnBlock = cleanPage.slice(fnStart, fnEnd)
    expect(fnBlock).toContain('Promise.allSettled([')
    expect(fnBlock).toContain("intakeRes.status === 'fulfilled' ? intakeRes.value?.intake ?? null : null")
    expect(fnBlock).toContain('intakePrefill.value = null')
    expect(fnBlock).not.toContain('ElMessage.error')
  })

  it('★ 提示条写清来源日期/单号，并明确说明份数未自动回填', () => {
    expect(cleanPage).toContain('已带入 {{ intakePrefill.dateText }} 那一单的定制答案')
    expect(cleanPage).toContain('{{ intakePrefill.orderId }}')
    expect(cleanPage).toContain('份数每次需手动选定，未自动回填')
    expect(cleanPage).toContain('请跟顾客确认一下')
  })

  it('★ 档案过敏优先级最高：并行合并档案过敏，支持医嘱提醒一键填入与档案改写同步', () => {
    expect(cleanPage).toContain('mergeAllergyPrefill(')
    expect(cleanPage).toContain('extractArchiveAllergies(archiveOverview.value)')
    expect(cleanPage).toContain('visibleMedicalAvoidHint')
    expect(cleanPage).toContain('applyMedicalAvoidHint')
    expect(cleanPage).toContain('一键填入过敏食物')
    expect(cleanPage).toContain('@allergy-saved="handleArchiveAllergySaved"')
    expect(cleanPage).toContain('syncAllergyAfterArchiveSave')
    expect(cleanPage).toContain('allergySource')
  })

  it('★ 换狗先清空上一只狗的答案，且旧请求不能覆盖新狗', () => {
    expect(cleanPage).toContain('resetIntakeState()')
    expect(cleanPage).toContain('if (seq !== intakeRequestSeq || form.dogId !== dogId) return')
    // 同一只狗再点一次不重读，避免覆盖员工刚改的内容
    expect(cleanPage).toContain('intakeLoadedForDog.value === dogId')
  })

  it('★ 没有历史时提示条不出现', () => {
    expect(cleanPage).toContain('v-if="intakePrefill"')
    expect(cleanPage).toContain('if (draft) {')
  })

  it('★ 旁路请求失败不弹全局错误（silent）', () => {
    expect(cleanApi).toContain('{ silent: true }')
    // 不静默时拦截器照旧弹提示
    expect(cleanApiClient).toContain('isSilent(response.config)')
    expect(cleanApiClient).toContain('isSilent(error.config)')
  })

  it('★ 接口地址与后端一致', () => {
    expect(cleanApi).toContain('`${BASE}/dogs/${encodeURIComponent(dogId)}/last-intake`')
    expect(cleanApi).toContain('getDogLastIntake')
  })
})

describe('狗狗常驻档案面板与抽屉 · 接线', () => {
  it('★ 桌面端常驻右栏展示 DogArchivePanel，同时保留窄屏 DogArchiveDrawer 回退', () => {
    expect(cleanPage).toContain('<DogArchivePanel')
    expect(cleanPage).toContain('<DogArchiveDrawer')
    expect(cleanPage).toContain('查看档案')
    expect(cleanPage).toContain('openDogArchive')
    expect(cleanPage).toContain('v-model="archiveVisible"')
    expect(cleanPage).toContain(':dog-id="archiveDogId"')
    expect(cleanDrawer).toContain('<DogArchivePanel')
  })

  it('★ 档案抽屉与主页面均不跑 AI 分析（要秒开）', () => {
    expect(cleanPage).toContain('dogApi.getHealthOverview(dogId, false)')
    expect(cleanDrawer).toContain('dogApi.getHealthOverview(dogId, false)')
    expect(cleanDogsApi).toContain("includeAnalysis ? undefined : { includeAnalysis: '0' }")
  })

  it('★ 档案面板展示过敏记录（区分已排除）、过敏检测报告、病史与最近就诊（含医嘱治疗方案）', () => {
    expect(cleanPanel).toContain('过敏检测报告')
    expect(cleanPanel).toContain('v-for="report in allergyReports"')
    expect(cleanPanel).toContain('props.overview?.allergyReports')
    expect(cleanPanel).toContain('report.attachments')
    expect(cleanPanel).toContain('report.summary')
    expect(cleanPanel).toContain('report.institution')
    expect(cleanPanel).toContain('ruledOutAllergies')
    expect(cleanPanel).toContain('已排除')
    expect(cleanPanel).toContain('medicalHistory')
    expect(cleanPanel).toContain('ongoingConditions')
    expect(cleanPanel).toContain('recentVisits')
    expect(cleanPanel).toContain('item.treatment')
    expect(cleanPanel).toContain('recentCheckups')
    expect(cleanPanel).toContain('v-for="(item, index) in attachments"')
    expect(cleanPanel).toContain('preview-src-list')
  })

  it('★ 过敏食物支持管理员原地轻量编辑（调用 dogApi.update 并同步父页面）', () => {
    expect(cleanPanel).toContain('props.overview?.dog?.allergyFoods')
    expect(cleanPanel).toContain('档案里记录的过敏食物')
    expect(cleanPanel).toContain('编辑过敏食物')
    expect(cleanPanel).toContain('canEdit')
    expect(cleanPanel).toContain('dogApi.update(targetDogId, {')
    expect(cleanPanel).toContain('if (props.dogId !== targetDogId) return')
    expect(cleanPanel).toContain('allergyFoods: trimmed || null')
    expect(cleanPanel).toContain("emit('allergy-saved', trimmed)")
    expect(cleanPanel).toContain("emit('reload')")
  })

  it('★ 其他健康档案字段保持只读，提供新标签打开编辑资料与完整健康档案页（不丢表单）', () => {
    expect(cleanDrawer).toContain('这里只读')
    expect(cleanDrawer).toContain('打开完整健康档案')
    expect(cleanPanel).toContain('`/dogs/${encodeURIComponent(props.dogId)}/edit`')
    expect(cleanPanel).toContain('`/dogs/${encodeURIComponent(props.dogId)}/health`')
    expect(cleanPanel).toContain("'_blank'")
    expect(cleanDrawer).toContain('`/dogs/${encodeURIComponent(props.dogId)}/health`')
    expect(cleanDrawer).toContain("'_blank'")
  })

  it('★ 抽屉开着时切换狗狗与关闭重开时，旧请求不能覆盖新狗的档案', () => {
    expect(cleanDrawer).toContain('props.dogId')
    expect(cleanDrawer).toContain('void load()')
    expect(cleanDrawer).toContain('加载狗狗档案失败')
    expect(cleanDrawer).toContain('const seq = ++requestSeq')
    expect(cleanDrawer).toContain('if (seq !== requestSeq || props.dogId !== dogId) return')
    expect(cleanDrawer).toContain('overview.value = null')
    expect(cleanDrawer).toContain('watch(')
    expect(cleanDrawer).toContain('[() => props.modelValue, () => props.dogId]')
  })

  it('★ PDF/Word 报告不能用图片预览（会显示空白）', () => {
    expect(cleanPanel).toContain('isImageAttachment(url)')
    expect(cleanPanel).toContain('class="attachment-file"')
    expect(cleanPanel).toContain('attachmentKindLabel(attachmentKind(url))')
    expect(cleanPanel).toContain('rel="noopener noreferrer"')
    // 完整档案页同样处理
    expect(cleanHealth).toContain('isImageAttachment(url)')
    expect(cleanHealth).toContain('class="attachment-file"')
  })

  it('★ 右侧档案面板展示仅内部可见的内部设计备忘，并走 recipeDesignerApi 保存', () => {
    expect(cleanPanel).toContain('内部设计备忘')
    expect(cleanPanel).toContain('仅内部可见')
    expect(cleanPanel).toContain('props.overview?.dog?.internalDesignNote')
    expect(cleanPanel).toContain('recipeDesignerApi.updateDogDesignNotes(targetDogId, {')
    expect(cleanPanel).toContain('internalDesignNote: trimmed || null')
  })
})
