<template>
  <view class="nutrition-report-page">
    <view v-if="loading" class="state-panel">
      <text>加载营养报告中...</text>
    </view>

    <!--
      2026-11-08：加载失败与「真的没有报告」要分开。
      原来两者都显示「暂无完整营养报告」，顾客会以为这道食谱没有报告，
      实际可能只是网络/接口没通 —— 现在给一次重试机会。
    -->
    <view v-else-if="loadFailed" class="state-panel">
      <text class="state-title">营养报告加载失败</text>
      <text class="state-copy">网络不稳或这条食谱暂时打不开，可以再试一次。</text>
      <button class="state-btn" @tap="reload">重新加载</button>
    </view>

    <view v-else-if="!report" class="state-panel">
      <text class="state-title">暂无完整营养报告</text>
      <text class="state-copy">{{ emptyHint }}</text>
    </view>

    <view v-else>
      <view class="section recipe-summary-section">
        <view class="summary-title-row">
          <view class="summary-title-main">
            <image class="summary-logo" :src="STATIC_LOGO_SRC" mode="aspectFit" />
            <text class="page-title">基础信息</text>
          </view>
        </view>
        <view class="summary-row">
          <text class="summary-label">食谱名称</text>
          <text class="summary-value recipe-name-value">{{ recipe.name || '完整营养报告' }}</text>
        </view>
        <view class="summary-row">
          <text class="summary-label">遵循标准</text>
          <text class="summary-value standard-name-value">{{ standardName }}</text>
        </view>
      </view>

      <view class="report-heading">
        <text class="report-title">营养报告</text>
      </view>

      <view v-if="clinicalAdjustments.length > 0" class="section adjustment-section">
        <view class="adjustment-head">
          <text class="section-title adjustment-title">{{ adjustmentSectionTitle }}</text>
          <text class="adjustment-badge">{{ adjustmentBadgeLabel }}</text>
        </view>
        <text class="adjustment-intro">
          {{ adjustmentIntroText }}
        </text>
        <view class="adjustment-list">
          <view
            v-for="item in clinicalAdjustments"
            :key="item.key || item.name"
            class="adjustment-card"
          >
            <view class="adjustment-card-top">
              <text class="adjustment-name">{{ item.name }}</text>
              <text :class="['adjustment-pill', getAdjustmentPillClass(item.status)]">
                {{ getAdjustmentStatusText(item.status) }}
              </text>
            </view>
            <view class="adjustment-metrics">
              <view class="adjustment-metric">
                <text class="adjustment-metric-label">通用标准</text>
                <text class="adjustment-metric-value adjustment-metric-muted">
                  {{ item.baseRangeLabel || '-' }}
                </text>
              </view>
              <view class="adjustment-metric">
                <text class="adjustment-metric-label">{{ adjustmentTargetLabel }}</text>
                <text class="adjustment-metric-value adjustment-metric-target">
                  {{ item.targetRangeLabel || '-' }}
                </text>
              </view>
              <view class="adjustment-metric">
                <text class="adjustment-metric-label">本食谱含量</text>
                <text class="adjustment-metric-value adjustment-metric-current">
                  {{ item.currentWithUnitLabel || item.currentLabel || '-' }}
                </text>
              </view>
            </view>
          </view>
        </view>
      </view>

      <view v-if="ingredientRows.length > 0" class="section">
        <text class="section-title">食谱原料清单</text>
        <view class="compact-report-table-wrap">
          <view class="report-table ingredient-table compact-report-table">
            <view class="table-row table-head">
              <text class="table-cell ingredient-name-cell">原料</text>
              <text class="table-cell amount-cell">用量 / 浓度</text>
              <text class="table-cell percent-cell">重量占比</text>
            </view>
            <view v-for="row in ingredientRows" :key="row.ingredientName" class="table-row">
              <text class="table-cell ingredient-name-cell">{{ row.ingredientName }}</text>
              <!-- 2026-10-14 改版：食材只给重量占比、补剂只给浓度（每kg食材添加…），
                   不再把食材的克与补剂的粒/片混在同一列「用量」里。
                   concentrationLabel 是新字段；已发布食谱的报告是快照、仍是旧的
                   amountLabel，这里做兜底，避免历史食谱该列显示空白。 -->
              <text class="table-cell amount-cell">{{ row.concentrationLabel ?? row.amountLabel }}</text>
              <text class="table-cell percent-cell">{{ row.weightPercentLabel }}</text>
            </view>
          </view>
        </view>
      </view>

      <view v-if="macroRows.length > 0 || energyDensityRows.length > 0" class="section">
        <text class="section-title">宏量营养分析</text>
        <view v-if="macroRows.length > 0" class="compact-report-table-wrap">
          <view class="report-table macro-table compact-report-table">
            <view class="table-row table-head">
              <text class="table-cell nutrient-name-cell">项目</text>
              <text class="table-cell report-number-cell">占配方</text>
              <text class="table-cell report-number-cell">占干物质</text>
              <text class="table-cell report-number-cell">占热量</text>
            </view>
            <view v-for="row in macroRows" :key="row.key" class="table-row">
              <text class="table-cell nutrient-name-cell">{{ row.name }}</text>
              <text class="table-cell report-number-cell">{{ row.weightPercentLabel }}</text>
              <text class="table-cell report-number-cell">{{ row.dryMatterLabel }}</text>
              <text class="table-cell report-number-cell">{{ row.energyPercentLabel }}</text>
            </view>
          </view>
        </view>
        <view v-if="energyDensityRows.length > 0" class="energy-density-list">
          <view v-for="row in energyDensityRows" :key="row.label" class="energy-density-row">
            <text class="energy-density-label">{{ row.label || '能量密度' }}</text>
            <text class="energy-density-value">{{ row.value }}</text>
          </view>
        </view>
      </view>

      <view
        v-for="section in nutrientSections"
        :key="section.key || section.title"
        class="section"
      >
        <text class="section-title">{{ section.title }}</text>
        <scroll-view scroll-x class="report-table-scroll">
          <view class="report-table nutrient-table">
            <view class="table-row table-head">
              <text class="table-cell nutrient-name-cell">营养素</text>
              <text class="table-cell unit-cell">单位</text>
              <view class="table-cell report-number-cell stacked-head">
                <text>标准下限</text>
                <text>/1,000kcal</text>
              </view>
              <view class="table-cell report-number-cell stacked-head">
                <text>标准上限</text>
                <text>/1,000kcal</text>
              </view>
              <text class="table-cell report-number-cell">食谱含量</text>
              <text class="table-cell report-number-cell">{{ section.dryMatterHeader || '/100gDM' }}</text>
            </view>
            <view v-for="row in section.rows" :key="row.key || row.name" :class="['table-row', getRowStatusClass(row)]">
              <view class="table-cell nutrient-name-cell nutrient-name-stack">
                <text class="nutrient-name-text">{{ row.name }}</text>
                <text v-if="row.overriddenByPlan" class="row-adjustment-tag">{{ adjustmentRowTagLabel }}</text>
              </view>
              <text class="table-cell unit-cell">{{ row.unit || '-' }}</text>
              <view class="table-cell report-number-cell bound-stack">
                <text>{{ row.minLabel }}</text>
                <text
                  v-if="row.overriddenByPlan && hasChangedBound(row.minLabel, row.baseMinLabel)"
                  class="bound-base-text"
                >原 {{ row.baseMinLabel }}</text>
              </view>
              <view class="table-cell report-number-cell bound-stack">
                <text>{{ row.maxLabel }}</text>
                <text
                  v-if="row.overriddenByPlan && hasChangedBound(row.maxLabel, row.baseMaxLabel)"
                  class="bound-base-text"
                >原 {{ row.baseMaxLabel }}</text>
              </view>
              <text class="table-cell report-number-cell report-current-cell">{{ row.currentLabel }}</text>
              <text class="table-cell report-number-cell">{{ row.dryMatterLabel || '-' }}</text>
            </view>
          </view>
        </scroll-view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { fetchDelivery } from '../../api/custom-recipe'
import {
  selectFrozenNutritionReport,
  type CustomRecipeDeliveryResponse,
} from '../../utils/custom-recipe-delivery'
import { getNutritionStandardLabel, getScenarioLabel } from '../../utils/label-mapping'

interface NutritionReport {
  ingredientRows?: Array<Record<string, any>>
  macroRows?: Array<Record<string, any>>
  energyDensityRows?: Array<Record<string, any>>
  nutrientSections?: Record<string, NutritionSection>
  clinicalAdjustments?: Array<Record<string, any>>
  adjustmentDisplayMode?: 'CATALOG_COMPLIANT' | 'CUSTOM_ORDER' | string
}

interface NutritionSection {
  key: string
  title: string
  dryMatterHeader: string
  rows: Array<Record<string, any>>
}

const loading = ref(true)
const recipeId = ref('')
const shareToken = ref('')
/**
 * 从「我的定制食谱」点进来时会带订单号（2026-11-08）。
 *
 * 带它就是**交付页入口**：报告要读交付快照里冻结的那一份（交付版），
 * 不能按食谱编号去取活行 —— 私密定制食谱原地更新，活行可能已经被改过。
 */
const orderId = ref('')
const recipe = ref<any>({})
const report = ref<NutritionReport | null>(null)
/** 接口失败 / 网络失败（与「没有报告」分开显示，2026-11-08） */
const loadFailed = ref(false)
/** 空态说明：交付路径与食谱路径说法不同（一个"这单没报告"，一个"这食谱没报告"） */
const emptyHint = ref('该食谱还没有 Setar 生成的结构化营养报告。')
const STATIC_LOGO_SRC = '/static/logo.png'

const ingredientRows = computed(() => report.value?.ingredientRows || [])
const macroRows = computed(() => report.value?.macroRows || [])
const energyDensityRows = computed(() => report.value?.energyDensityRows || [])
const clinicalAdjustments = computed(() =>
  Array.isArray(report.value?.clinicalAdjustments)
    ? report.value!.clinicalAdjustments!
    : [],
)
/**
 * 公开通用食谱与私密定制食谱在 C 端的话术区分（2026-12-07）：
 * - 定制食谱（带 orderId 交付快照，或 PRIVATE_CUSTOM）：沿用「专属营养目标调整 / 专属调整」；
 * - 公开通用食谱（PUBLIC 非定制 / 后端标记 CATALOG_COMPLIANT）：改用符合《宠物饲料标签规定》的
 *   中性营养配比说明，仅展示客观指标对照，不暗示针对特定个体健康档案或疾病干预。
 */
const isCatalogCompliantReport = computed(() => {
  if (orderId.value) return false
  if (report.value?.adjustmentDisplayMode === 'CATALOG_COMPLIANT') return true
  const status = String(recipe.value?.status || '').toUpperCase()
  if (status === 'PRIVATE_CUSTOM' || recipe.value?.isCustomRecipe === true) return false
  return status === 'PUBLIC'
})
const adjustmentSectionTitle = computed(() =>
  isCatalogCompliantReport.value ? '配方营养特性设计' : '专属营养目标调整',
)
const adjustmentBadgeLabel = computed(() =>
  isCatalogCompliantReport.value ? '配方特性' : '专属调整',
)
const adjustmentIntroText = computed(() =>
  isCatalogCompliantReport.value
    ? '依据本款食谱的营养定位与食材结构，以下指标在通用营养基准之上进行了精细化配比设计：'
    : '结合爱犬的体质与健康档案，以下指标在通用标准基础上做了针对性调整：',
)
const adjustmentTargetLabel = computed(() =>
  isCatalogCompliantReport.value ? '本款设计目标' : '专属目标',
)
const adjustmentRowTagLabel = computed(() =>
  isCatalogCompliantReport.value ? '配方设计' : '专属调整',
)
const standardName = computed(() => {
  const standard = recipe.value?.nutritionDetailedData?.standard || recipe.value?.nutritionStandard
  const scenario = recipe.value?.nutritionDetailedData?.scenario
  return scenario
    ? `${resolveStandardLabel(standard)} · ${getScenarioLabel(scenario)}`
    : resolveStandardLabel(standard)
})
const nutrientSections = computed(() => {
  const sections = report.value?.nutrientSections || {}
  return ['minerals', 'vitamins', 'aminoAcids', 'fattyAcids']
    .map((key) => sections[key])
    .filter((section) => section && Array.isArray(section.rows) && section.rows.length > 0)
})

let initialLoadTriggered = false

function safeDecodeParam(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function initFromOptions(options?: Record<string, unknown> | null) {
  if (initialLoadTriggered) return
  initialLoadTriggered = true
  recipeId.value = safeDecodeParam(options?.recipeId)
  shareToken.value = safeDecodeParam(options?.shareToken)
  orderId.value = safeDecodeParam(options?.orderId)
  reload()
}

onLoad((options) => {
  initFromOptions(options as Record<string, unknown> | undefined)
})

onMounted(() => {
  if (initialLoadTriggered) return
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any
  initFromOptions({
    recipeId: currentPage?.options?.recipeId || '',
    shareToken: currentPage?.options?.shareToken || '',
    orderId: currentPage?.options?.orderId || '',
  })
})

/** 重试按钮与首次加载共用：带订单号走交付快照，否则走食谱活行 */
function reload() {
  if (orderId.value) {
    void loadFromDeliverySnapshot()
    return
  }
  loadNutritionReport()
}

function loadNutritionReport() {
  if (!recipeId.value) {
    // 没有编号不可能加载成功：别让页面永远停在「加载中」
    loading.value = false
    loadFailed.value = false
    report.value = null
    return
  }

  loading.value = true
  loadFailed.value = false
  emptyHint.value = '该食谱还没有 Setar 生成的结构化营养报告。'
  const data: Record<string, string> = {}
  if (shareToken.value) data.shareToken = shareToken.value

  request({
    url: `/recipes/${recipeId.value}`,
    method: 'GET',
    data,
  }).then((res: any) => {
    if (res.code === 0 && res.data) {
      recipe.value = res.data
      report.value = res.data.nutritionDetailedData?.report || null
      return
    }
    // 接口明确失败（无权限 / 不存在）：按「加载失败」处理，不谎报「没有报告」
    loadFailed.value = true
  }).catch((error: any) => {
    console.error('[RecipeNutritionReport] Failed to load report:', error)
    loadFailed.value = true
  }).finally(() => {
    loading.value = false
  })
}

/**
 * 交付页入口：从**交付快照**里取冻结的报告（2026-11-08）。
 *
 * ## 两条铁律（2026-11-08 审核修）
 *
 * ① **失败要能被看见**：`fetchDelivery` 默认把所有错误吞成 `null`，
 *    那会跟"这单没报告"混在一起；这里传 `throwOnError`，
 *    失败就进失败态（有「重新加载」），不再假装成功。
 * ② **绝不退回按食谱编号现取**：私密定制食谱是原地更新的，
 *    退回活行就会显示营养师改过之后的数字 —— 那正是这次要消灭的问题。
 *    取到了交付但没有报告，就如实说"这单没有报告"。
 */
async function loadFromDeliverySnapshot() {
  loading.value = true
  loadFailed.value = false

  try {
    const delivery = await fetchDelivery(orderId.value, undefined, recipeId.value, {
      throwOnError: true,
      // 失败态由本页展示，别再弹一个 toast
      suppressErrorToast: true,
      // 只取这一份（整批会有几十 KB 的报告）
      singleItem: true,
    })
    const frozen = selectFrozenNutritionReport(
      delivery as unknown as CustomRecipeDeliveryResponse,
      recipeId.value,
    )

    if (!frozen) {
      report.value = null
      emptyHint.value = '这份交付没有生成营养报告，想了解细节可以找 Seven爸爸。'
      loading.value = false
      return
    }

    recipe.value = {
      name: frozen.recipeName,
      nutritionStandard: frozen.standard,
      nutritionDetailedData: {
        standard: frozen.standard,
        scenario: frozen.scenario,
      },
    }
    report.value = frozen.report as unknown as NutritionReport
    loading.value = false
  } catch (error) {
    console.error('[RecipeNutritionReport] Failed to load delivery report:', error)
    loadFailed.value = true
    loading.value = false
  }
}

/**
 * 标准名统一走 label-mapping（2026-11-08 审核：页面里抄过一份同样的映射，
 * 将来新增标准只会改到一处）。空值仍显示「-」，跟原来的观感一致。
 */
function resolveStandardLabel(standard: string | null | undefined): string {
  return getNutritionStandardLabel(String(standard || '')) || '-'
}

function getRowStatusClass(row: Record<string, any>) {
  if (row.statusClass) return row.statusClass
  const map: Record<string, string> = {
    COMPLIANT: 'status-compliant',
    DEFICIENT: 'status-deficient',
    EXCESS: 'status-excess',
    MISSING_DATA: 'status-missing',
    INFO: 'status-info',
  }
  return map[String(row.status || '')] || ''
}

function getAdjustmentStatusText(status: unknown): string {
  const code = String(status ?? '').trim().toUpperCase()
  const map: Record<string, string> = {
    COMPLIANT: '已达标',
    DEFICIENT: '偏低',
    EXCESS: '偏高',
    MISSING_DATA: '待补充',
  }
  return map[code] || '已设定'
}

function getAdjustmentPillClass(status: unknown): string {
  const code = String(status ?? '').trim().toUpperCase()
  if (code === 'COMPLIANT') return 'adjustment-pill--ok'
  if (code === 'DEFICIENT' || code === 'EXCESS') return 'adjustment-pill--warn'
  return 'adjustment-pill--neutral'
}

function hasChangedBound(currentLabel: unknown, baseLabel: unknown): boolean {
  const base = String(baseLabel ?? '').trim()
  const current = String(currentLabel ?? '').trim()
  return Boolean(base) && base !== current
}
</script>

<style scoped lang="scss">
.nutrition-report-page {
  min-height: 100vh;
  padding: 24rpx 28rpx 40rpx;
  background: #f0f3e9;
  box-sizing: border-box;
}

.state-panel,
.section {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.state-panel {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  align-items: center;
  color: #6b6653;
}

.state-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #26261f;
}

.state-btn {
  margin-top: 20rpx;
  padding: 0 44rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
  background: #d8bc85;
  border-radius: 999rpx;
}

.state-btn::after {
  border: 0;
}

.state-copy {
  font-size: 24rpx;
  color: #968f6d;
}

.recipe-summary-section {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.summary-title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.summary-title-main {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.summary-logo {
  width: 46rpx;
  height: 46rpx;
  border-radius: 12rpx;
}

.page-title,
.report-title {
  color: #26261f;
  font-size: 34rpx;
  font-weight: 700;
}

.summary-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24rpx;
}

.summary-label {
  flex: 0 0 150rpx;
  color: #6b6653;
  font-size: 25rpx;
}

.summary-value {
  flex: 1;
  color: #26261f;
  font-size: 27rpx;
  font-weight: 600;
  text-align: right;
  word-break: break-all;
}

.report-heading {
  padding: 8rpx 4rpx 20rpx;
}

.section-title {
  display: block;
  margin-bottom: 20rpx;
  color: #26261f;
  font-size: 30rpx;
  font-weight: 700;
}

.report-table-scroll,
.compact-report-table-wrap {
  width: 100%;
}

.report-table {
  min-width: 920rpx;
  border: 1rpx solid #e5e8d4;
  border-bottom: 0;
  border-radius: 12rpx;
  overflow: hidden;
}

.ingredient-table {
  min-width: 760rpx;
}

.macro-table {
  min-width: 860rpx;
}

.nutrient-table {
  min-width: 1120rpx;
}

.compact-report-table {
  width: 100%;
  min-width: 0;
}

.table-row {
  display: flex;
  min-height: 76rpx;
  border-bottom: 1rpx solid #e5e8d4;
  background: #fbfcf7;
}

.table-head {
  min-height: 72rpx;
  background: #eef2e4;
}

.table-cell {
  display: flex;
  align-items: center;
  padding: 14rpx 16rpx;
  box-sizing: border-box;
  color: #26261f;
  font-size: 24rpx;
  line-height: 1.35;
  border-right: 1rpx solid #e5e8d4;
  min-width: 0;
  white-space: normal;
  word-break: break-word;
}

.table-head .table-cell {
  color: #6b6653;
  font-weight: 700;
}

.table-cell:last-child {
  border-right: 0;
}

.ingredient-name-cell {
  flex: 1 1 0;
  width: auto;
  white-space: normal;
  word-break: break-word;
}

.amount-cell {
  flex: 0 0 150rpx;
  width: auto;
  justify-content: flex-end;
  text-align: right;
  padding-left: 10rpx;
  padding-right: 10rpx;
}

.nutrient-name-cell {
  width: 220rpx;
}

.unit-cell {
  width: 140rpx;
}

.percent-cell {
  flex: 0 0 134rpx;
  width: auto;
  justify-content: flex-end;
  text-align: right;
  padding-left: 10rpx;
  padding-right: 10rpx;
}

.report-number-cell {
  width: 180rpx;
  justify-content: flex-end;
  text-align: right;
}

.macro-table .nutrient-name-cell {
  flex: 0 0 142rpx;
  width: auto;
  padding-left: 10rpx;
  padding-right: 10rpx;
}

.macro-table .report-number-cell {
  flex: 1 1 0;
  width: auto;
  padding-left: 8rpx;
  padding-right: 8rpx;
}

.stacked-head {
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 2rpx;
}

.status-deficient .nutrient-name-cell,
.status-deficient .report-current-cell,
.status-excess .nutrient-name-cell,
.status-excess .report-current-cell {
  color: #b4553f;
  font-weight: 700;
}

.energy-density-list {
  margin-top: 22rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.energy-density-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16rpx 18rpx;
  border-radius: 12rpx;
  background: #f2f4ea;
  border: 1rpx solid #eef1e2;
}

.energy-density-label {
  color: #6b6653;
  font-size: 24rpx;
}

.energy-density-value {
  color: #26261f;
  font-size: 26rpx;
  font-weight: 700;
}

.adjustment-section {
  background: #faf6ec;
  border-color: #e6d7b8;
}

.adjustment-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 10rpx;
}

.adjustment-title {
  margin-bottom: 0;
}

.adjustment-badge {
  flex-shrink: 0;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #f2e2be;
  color: #7c5616;
  font-size: 22rpx;
  font-weight: 700;
}

.adjustment-intro {
  display: block;
  margin-bottom: 20rpx;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
}

.adjustment-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.adjustment-card {
  padding: 20rpx;
  border-radius: 18rpx;
  background: #fbfcf7;
  border: 1rpx solid #e8dec8;
}

.adjustment-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.adjustment-name {
  color: #26261f;
  font-size: 28rpx;
  font-weight: 700;
}

.adjustment-pill {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
}

.adjustment-pill--ok {
  background: #e7f3eb;
  color: #266143;
}

.adjustment-pill--warn {
  background: #faeae6;
  color: #b4553f;
}

.adjustment-pill--neutral {
  background: #eff1e8;
  color: #6b6653;
}

.adjustment-metrics {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.adjustment-metric {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
}

.adjustment-metric-label {
  flex: 0 0 130rpx;
  color: #7b7562;
  font-size: 23rpx;
}

.adjustment-metric-value {
  flex: 1;
  text-align: right;
  font-size: 24rpx;
  word-break: break-word;
}

.adjustment-metric-muted {
  color: #8c8672;
}

.adjustment-metric-target {
  color: #8a5c12;
  font-weight: 700;
}

.adjustment-metric-current {
  color: #26261f;
  font-weight: 700;
}

.nutrient-name-stack {
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 6rpx;
}

.nutrient-name-text {
  color: inherit;
}

.row-adjustment-tag {
  display: inline-block;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  background: #f2e2be;
  color: #7c5616;
  font-size: 20rpx;
  font-weight: 600;
  line-height: 1.3;
}

.bound-stack {
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 2rpx;
}

.bound-base-text {
  color: #968f6d;
  font-size: 20rpx;
  font-weight: 400;
}
</style>
