<template>
  <div class="assessment-panel">
    <div v-if="!assessment" class="empty">
      <div v-loading="loadingInputs" class="empty-text">
        {{ loadingInputs ? '评估引擎准备中…' : '配方暂无评估数据' }}
      </div>
    </div>

    <template v-else>
      <div class="bar-legend">
        <span class="legend-item"><i class="legend-line legend-min"></i>标准下限</span>
        <span class="legend-item"><i class="legend-line legend-max"></i>标准上限</span>
        <span v-if="hasAnyAdvisoryMarker" class="legend-item"><i class="legend-line legend-advisory"></i>抗氧化建议</span>
        <span class="legend-item"><i class="legend-swatch legend-over"></i>超出量</span>
        <span class="legend-item"><i class="legend-swatch legend-gap"></i>缺口</span>
      </div>
      <div v-if="hasEnergyGap" class="data-gap-notice">
        <div class="data-gap-head">
          <span class="data-gap-icon">!</span>
          <span class="data-gap-title">
            {{ energyBlockingGapLines.length }} 个原料缺少能量计算必填字段
          </span>
        </div>
        <div class="data-gap-desc">
          配方能量算不出来，所以所有「每1000千卡 / 每兆焦」口径的指标都显示「缺数据」。
          补齐下面这些字段就会自动恢复：
        </div>
        <ul class="data-gap-list">
          <li v-for="line in energyBlockingGapLines" :key="line.itemName">
            <b>{{ line.itemName }}</b> 缺「{{ line.fieldsText }}」
          </li>
        </ul>
        <div class="data-gap-hint">补齐位置：原料管理 → 找到该原料 → 补营养档案数据</div>
      </div>
      <div ref="entryListRef" class="entry-list" @scroll.passive="rememberEntryListScroll">
        <div v-for="group in displayGroups" :key="group.key" class="entry-group">
          <div class="group-head" @click="toggleGroup(group.key)">
            <span class="group-title">{{ group.title }}</span>
            <span class="group-count">{{ group.statusCountText }}</span>
            <el-icon class="group-arrow" :class="{ open: expandedGroups[group.key] }"><ArrowDown /></el-icon>
          </div>
          <div v-show="expandedGroups[group.key]" class="group-body">
            <div
              v-for="row in group.rows"
              :key="row.key"
              class="entry-row"
              :class="['status-' + row.status.toLowerCase(), { 'has-advisory-warn': row.showAdvisoryStrip }]"
              @click="openDetail(row)"
            >
              <div class="entry-row-top">
                <span class="entry-label" :title="row.label">{{ row.label }}</span>
                <el-tag
                  v-if="row.overriddenByPlan && row.overrideSource === 'WORKING_TARGET'"
                  size="small"
                  type="primary"
                  effect="light"
                  class="working-target-tag"
                >调整目标</el-tag>
                <el-tag
                  v-else-if="row.overriddenByPlan"
                  size="small"
                  type="warning"
                  effect="light"
                  class="clinical-override-tag"
                >临床加严</el-tag>
                <el-tag size="small" :type="row.tagType" effect="plain">{{ row.statusText }}</el-tag>
                <span class="entry-amount">{{ row.amountText }}</span>
              </div>
              <div v-if="row.hasBaseline" class="bar-line">
                <el-tooltip placement="top" :show-after="150">
                  <template #content>
                    <div class="bar-tooltip">{{ row.tooltipText }}</div>
                  </template>
                  <div class="bar-track" :class="{ 'track-zoned': row.hasZones }">
                    <div class="bar-fill" :class="'bar-' + row.barClass" :style="{ width: row.barWidth + '%' }"></div>
                    <!-- 超上限：虚线右侧的斜纹段＝超出量 -->
                    <div
                      v-if="row.overWidthPct > 0"
                      class="bar-over"
                      :style="{ left: row.maxLinePct + '%', width: row.overWidthPct + '%' }"
                    ></div>
                    <!-- 低于下限：柱尾到实线之间的斜纹段＝还差多少 -->
                    <div
                      v-if="row.gapWidthPct > 0"
                      class="bar-gap"
                      :style="{ left: row.barWidth + '%', width: row.gapWidthPct + '%' }"
                    ></div>
                    <!-- 维生素 E 动态抗氧化建议缺口（柱尾/标准下限到建议线之间的琥珀斜纹，与红缺口衔接不重叠） -->
                    <div
                      v-if="row.advisoryGapWidthPct > 0"
                      class="bar-advisory-gap"
                      :style="{ left: row.advisoryGapStartPct + '%', width: row.advisoryGapWidthPct + '%' }"
                    ></div>
                    <div v-if="row.minLinePct != null" class="bar-min-line" :style="{ left: row.minLinePct + '%' }"></div>
                    <div v-if="row.maxLinePct != null" class="bar-max-line" :style="{ left: row.maxLinePct + '%' }"></div>
                    <div
                      v-if="row.advisoryLinePct != null"
                      class="bar-advisory-line"
                      :style="{ left: row.advisoryLinePct + '%' }"
                      :title="row.advisoryMarkerTitle"
                    >
                      <span class="bar-advisory-dot"></span>
                    </div>
                    <div v-if="row.saturated" class="bar-saturated" title="含量已超出本轨道刻度（柱长按刻度截断）">›</div>
                  </div>
                </el-tooltip>
                <span class="bar-pct" :class="'tone-' + row.deviationTone">{{ row.deviationText }}</span>
              </div>
              <div v-else class="bar-line bar-none">{{ row.noneText }}</div>
              <div
                v-if="row.showAdvisoryStrip"
                class="advisory-strip"
                @click.stop
              >
                <div class="advisory-left">
                  <span class="advisory-icon">!</span>
                  <span class="advisory-text">{{ row.advisoryStripText }}</span>
                </div>
                <button
                  type="button"
                  class="advisory-link"
                  @click.stop="openAdvisoryDialog(row.entry)"
                >查看计算说明 ›</button>
              </div>
            </div>
          </div>

        </div>
      </div>
    </template>

    <el-dialog v-model="detailVisible" :title="detailTitle" width="540px" class="contrib-dialog" append-to-body>
      <div v-if="activeEntry" v-loading="detailLoading" class="detail-summary">
        <div class="detail-row">
          <span>当前含量</span>
          <b>{{ detailCurrentText }}</b>
          <span v-if="detailTotalG != null" class="detail-sub">（全配方合计 {{ detailTotalText }}）</span>
        </div>
        <div class="detail-row">
          <span>标准范围</span>
          <b>{{ detailRangeText }}</b>
          <el-tag
            v-if="activeEntry.overriddenByPlan && activeEntry.overrideSource === 'WORKING_TARGET'"
            size="small"
            type="primary"
            effect="light"
            class="working-target-tag"
          >调整目标</el-tag>
          <el-tag
            v-else-if="activeEntry.overriddenByPlan"
            size="small"
            type="warning"
            effect="light"
            class="clinical-override-tag"
          >临床加严</el-tag>
        </div>
        <div v-if="activeEntry.overriddenByPlan" class="detail-row">
          <span>FEDIAF 原标准</span>
          <span class="detail-sub">
            {{ formatOverrideRange(activeEntry.baseMinValue, activeEntry.baseMaxValue, activeEntry.unit, basisLabel(activeEntry)) }}
            <template v-if="activeEntry.planSource || activeEntry.planBasis">
              （依据：{{ [activeEntry.planSource, activeEntry.planBasis].filter(Boolean).join(' · ') }}）
            </template>
          </span>
        </div>
        <div v-if="detailAdvisorySummary" class="detail-row detail-advisory-row">
          <span>抗氧化建议</span>
          <b :class="'detail-advisory-value tone-' + detailAdvisorySummary.tone">{{ detailAdvisorySummary.text }}</b>
          <el-button
            text
            size="small"
            type="primary"
            class="detail-advisory-btn"
            @click="openAdvisoryDialog(activeEntry)"
          >查看公式与原理 ›</el-button>
        </div>
        <div v-if="detailPctText" class="detail-row">
          <span>与标准对比</span>
          <b :class="'detail-deviation tone-' + detailPctTone">{{ detailPctText }}</b>
        </div>
        <!-- 含量刻度：三段式柱状条（实线=下限 1/3，虚线=上限 2/3） -->
        <div v-if="detailBar" class="detail-bar-block">
          <div class="detail-bar-track" :class="{ 'track-zoned': detailBar.hasZones }">
            <div class="detail-bar-fill" :class="'bar-' + detailBar.barClass" :style="{ width: detailBar.barPos + '%' }"></div>
            <div
              v-if="detailBar.overWidthPct > 0"
              class="bar-over"
              :style="{ left: detailBar.maxLinePct + '%', width: detailBar.overWidthPct + '%' }"
            ></div>
            <div
              v-if="detailBar.gapWidthPct > 0"
              class="bar-gap"
              :style="{ left: detailBar.barPos + '%', width: detailBar.gapWidthPct + '%' }"
            ></div>
            <div
              v-if="detailBar.advisoryGapWidthPct > 0"
              class="bar-advisory-gap"
              :style="{ left: detailBar.advisoryGapStartPct + '%', width: detailBar.advisoryGapWidthPct + '%' }"
            ></div>
            <div v-if="detailBar.minLinePct != null" class="bar-min-line" :style="{ left: detailBar.minLinePct + '%' }"></div>
            <div v-if="detailBar.maxLinePct != null" class="bar-max-line" :style="{ left: detailBar.maxLinePct + '%' }"></div>
            <div
              v-if="detailBar.advisoryLinePct != null"
              class="bar-advisory-line"
              :style="{ left: detailBar.advisoryLinePct + '%' }"
            >
              <span class="bar-advisory-dot"></span>
            </div>
          </div>
          <div class="detail-bar-bounds">
            <span>{{ detailMinBoundText }}</span>
            <span>{{ detailMaxBoundText }}</span>
          </div>
        </div>
      </div>
      <div v-if="detailContributors.length" class="contrib-table-wrap">
        <table class="contrib-table">
          <thead>
            <tr>
              <th>原料</th>
              <th class="th-weight">用量</th>
              <th>贡献量</th>
              <th>占比</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in detailContributors" :key="c.itemId">
              <td class="td-name">
                <div class="td-name-text">{{ c.itemName }}</div>
                <div class="mini-bar"><div class="mini-fill" :style="{ width: c.pctWidth + '%' }"></div></div>
              </td>
              <td class="td-weight-edit">
                <div class="weight-editor">
                  <el-input-number
                    :model-value="c.draftWeight ?? c.weightG ?? undefined"
                    :min="0"
                    :precision="c.ingredientType === 'SUPPLEMENT' ? 2 : 1"
                    :controls="false"
                    size="small"
                    class="weight-input"
                    @update:model-value="(value: number | undefined) => onWeightDraft(c, value)"
                  />
                  <span class="weight-unit">{{ c.amountUnit || 'g' }}</span>
                  <el-button
                    size="small"
                    text
                    type="primary"
                    :loading="c.updating"
                    :disabled="!c.dirty || c.updating"
                    @click="applyWeight(c)"
                  >应用</el-button>
                </div>
              </td>
              <td>{{ c.amountText }}</td>
              <td>{{ c.pctText }}</td>
            </tr>
            <tr class="total-row">
              <td>合计</td>
              <td>{{ detailTotalWeightText }}</td>
              <td>{{ detailTotalText ?? '—' }}</td>
              <td>100%</td>
            </tr>
          </tbody>
        </table>
      </div>
      <!--
        明细是「点开才算」的（后端要重算一遍，线上约 2 秒），这段空窗期必须说
        「正在计算」。以前这里直接落到「数据缺失」，用户第一眼就以为坏了。
      -->
      <div v-else-if="contributorFetchPending" class="detail-empty">正在计算该营养素的原料贡献…</div>
      <div v-else class="detail-empty">该营养素暂无原料贡献明细（数据缺失）。</div>
      <template #footer>
        <div class="detail-footer">
          <el-button
            v-if="detailNutrientSearchTarget"
            type="primary"
            plain
            :icon="Search"
            @click="openNutrientPicker"
          >寻找富含该营养素的原料</el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 富含该营养素的原料选择器 -->
    <el-dialog v-model="nutrientPickerVisible" :title="nutrientPickerTitle" width="440px" class="nutrient-picker-dialog" append-to-body>
      <div class="nutrient-picker">
        <el-input
          v-model="nutrientPickerKeyword"
          placeholder="搜索原料名称"
          clearable
          :prefix-icon="Search"
          @input="debouncedNutrientSearch"
        />
        <div v-loading="nutrientPickerLoading" class="nutrient-option-list">
          <el-empty
            v-if="!nutrientPickerLoading && nutrientPickerOptions.length === 0"
            description="暂无富含该营养素的可用原料"
            :image-size="60"
          />
          <div
            v-for="option in nutrientPickerOptions"
            :key="option.id"
            class="nutrient-option-item"
          >
            <div class="nutrient-option-body" @click="addNutrientOption(option)">
              <div class="nutrient-option-name">{{ option.name }}</div>
              <div v-if="pickerOptionSpec(option)" class="nutrient-option-spec">
                {{ pickerOptionSpec(option) }}
              </div>
              <div v-if="option.nutrientMatch" class="nutrient-option-match">
                {{ option.nutrientMatch.displayText }}
              </div>
            </div>
            <el-button
              v-if="smartAddInfo(option)"
              size="small"
              type="primary"
              plain
              class="smart-add-btn"
              @click.stop="handleSmartAdd(option)"
            >智能添加</el-button>
          </div>
        </div>
        <div v-if="nutrientPickerHasMore" class="load-more">
          <el-button size="small" text type="primary" :loading="nutrientPickerLoading" @click="loadMoreNutrientPicker">
            加载更多
          </el-button>
        </div>
      </div>
    </el-dialog>

    <VitaminEAntioxidantDialog
      v-model="advisoryVisible"
      :advisory="activeAdvisory"
      :basis-label="activeAdvisoryBasisLabel"
      @open-contributors="openContributorsFromAdvisory"
      @open-picker="openPickerFromAdvisory"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, Search } from '@element-plus/icons-vue'
import type { DesignRecipeAssessmentResult, GroupedAssessmentEntry } from '@/utils/recipeDesigner/assessmentTypes'
import type { AssessmentNutrientContributor } from '@/utils/recipeDesigner/assessmentTypes'
import { formatNutrientAmount } from '@/utils/nutrientAmount'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { buildAssessmentBar } from '@/utils/recipeDesigner/assessmentBar'
import { groupAssessmentEntriesForDisplay } from '@/utils/recipeDesigner/assessmentGroupOrder'
import VitaminEAntioxidantDialog from './VitaminEAntioxidantDialog.vue'
import type {
  FediafDogScenario,
  IngredientNutritionProfileOption,
  RecipeDesignerIngredientOption
} from '@/types/recipeDesigner'

const props = defineProps<{
  assessment: DesignRecipeAssessmentResult | null
  loadingInputs?: boolean
  scenario?: FediafDogScenario
  /** 弹窗内修改原料用量：由编辑器实现（本地生效 + 保存队列） */
  onUpdateItemWeight?: (itemId: string, weightG: number) => Promise<void> | void
  /** 点击营养素后才加载原料贡献明细（列表响应已不再携带） */
  loadContributors?: (
    nutrientKey: string
  ) => Promise<AssessmentNutrientContributor[]>
}>()

const emit = defineEmits<{
  (
    event: 'add-ingredient',
    option: RecipeDesignerIngredientOption,
    profile?: IngredientNutritionProfileOption,
    weightG?: number,
    /** 当前正在查看的营养素（补剂智能添加时作为预选目标） */
    nutrientKey?: string
  ): void
}>()

const expandedGroups = reactive<Record<string, boolean>>({
  MACRO: true,
  MINERAL: true,
  VITAMIN: true,
  FATTY_ACID: true,
  AMINO_ACID: true
})

/**
 * 营养评估列表的滚动位置。
 * 列表内部（.entry-list）才是真正的滚动容器：添加/删除原料后评估会重算，
 * 内容短暂重排会把滚动位置顶回顶部，而用户此刻正停在刚补齐的那一项营养素上，
 * 因此这里记录并在下一次评估刷新后恢复。
 */
const entryListRef = ref<HTMLElement | null>(null)
let entryListScrollTop = 0
let preserveScrollOnNextUpdate = false

function rememberEntryListScroll() {
  entryListScrollTop = entryListRef.value?.scrollTop ?? entryListScrollTop
}

/** 由编辑器在「添加/删除原料」前调用：下一次评估刷新后保持滚动位置 */
function preserveScrollOnNextAssessmentUpdate() {
  rememberEntryListScroll()
  preserveScrollOnNextUpdate = true
}

watch(
  () => props.assessment,
  async () => {
    if (!preserveScrollOnNextUpdate) return
    preserveScrollOnNextUpdate = false
    const target = entryListScrollTop
    await nextTick()
    const list = entryListRef.value
    if (list && target > 0 && target <= list.scrollHeight) {
      list.scrollTop = target
    }
  }
)

defineExpose({ preserveScrollOnNextAssessmentUpdate })

const BASIS_LABELS: Record<string, string> = {
  PER_1000_KCAL_ME: '1000千卡',
  PER_MJ_ME: '兆焦',
  PER_100G_DRY_MATTER: '100克干物质',
  RATIO: ''
}

/** 已由「关键比例仪表盘」单独展示，评估面板不再重复列出的比例项 */
const RATIO_KEYS_HIDDEN = ['calciumPhosphorusRatio', 'omega6Omega3Ratio']

/**
 * 把「哪个原料缺哪个必填字段」整理成人话。
 *
 * 背景：能量用犬用 Atwater 公式算，强制要求 水分/粗蛋白/粗脂肪/灰分/膳食纤维。
 * 任一食材缺任一项 → 该食材能量算不出 → 整份食谱能量为 null →
 * 所有「每1000千卡 / 每兆焦」口径的指标一起变「缺数据」。
 * 不点名的话，用户只会看到满屏「缺数据」，不知道去补哪个原料。
 */
const energyBlockingGapLines = computed(() => {
  const gaps = props.assessment?.dataGaps ?? []
  const blocking = gaps.filter((gap) => gap.blocksEnergy)
  if (blocking.length === 0) return []

  const byItem = new Map<string, { itemName: string; fields: string[] }>()
  for (const gap of blocking) {
    const entry = byItem.get(gap.itemId) ?? { itemName: gap.itemName, fields: [] }
    if (!entry.fields.includes(gap.fieldLabel)) entry.fields.push(gap.fieldLabel)
    byItem.set(gap.itemId, entry)
  }

  return [...byItem.values()].map((entry) => ({
    itemName: entry.itemName,
    fieldsText: entry.fields.join('、')
  }))
})

const hasEnergyGap = computed(() => energyBlockingGapLines.value.length > 0)

const visibleGroupedEntries = computed<GroupedAssessmentEntry[]>(() => {
  const grouped = (props.assessment?.groupedEntries ?? []) as GroupedAssessmentEntry[]
  return grouped.filter((entry) => !RATIO_KEYS_HIDDEN.includes(entry.nutrientKey))
})

interface DisplayContributor {
  itemId: string
  itemName: string
  amountText: string
  pctText: string
  pctWidth: number
}

interface DisplayRow {
  key: string
  label: string
  status: string
  statusText: string
  tagType: 'success' | 'danger' | 'warning' | 'info'
  amountText: string
  hasBaseline: boolean
  hasZones: boolean
  barClass: string
  barWidth: number
  /** 与标准线的相对差距文案（超上限 / 低于下限 / 达成） */
  deviationText: string
  deviationTone: 'success' | 'warning' | 'danger' | 'info'
  /** 超出上限的斜纹段宽度（轨道百分比） */
  overWidthPct: number
  /** 低于下限的缺口段宽度（轨道百分比） */
  gapWidthPct: number
  /** 含量超出轨道刻度（柱长被截断） */
  saturated: boolean
  minLinePct: number | null
  maxLinePct: number | null
  advisoryLinePct: number | null
  advisoryGapStartPct: number
  advisoryGapWidthPct: number
  advisoryMarkerTitle: string
  showAdvisoryStrip: boolean
  advisoryStripText: string
  tooltipText: string
  noneText: string
  overriddenByPlan: boolean
  overrideSource?: 'PLAN' | 'WORKING_TARGET'
  entry: GroupedAssessmentEntry
}

interface DisplayGroup {
  key: string
  title: string
  statusCountText: string
  rows: DisplayRow[]
}

function basisLabel(entry: GroupedAssessmentEntry): string {
  return BASIS_LABELS[entry.expressionBasis] ?? ''
}

/** 名称右侧的完整含量文本，如「91.1 克/每1000千卡」或「1.20:1」 */
function amountText(entry: GroupedAssessmentEntry): string {
  if (entry.currentValue == null) return '—'
  if (entry.expressionBasis === 'RATIO') {
    return `${Number(entry.currentValue).toFixed(2)}:1`
  }
  const unit = entry.unit || ''
  const basis = basisLabel(entry)
  /**
   * 与分项明细同一套精度：微量的营养素（镁等）按 1 位小数会显示成 0.0，
   * 这里也交给 `formatNutrientAmount`。
   */
  return `${formatNutrientAmount(entry.currentValue, unit)}${basis ? '/' + basis : ''}`
}

function rangeText(entry: GroupedAssessmentEntry): string {
  const min = entry.minValue
  const max = entry.maxValue
  if (min != null && max != null) return `${min} - ${max}`
  if (min != null) return `≥ ${min}`
  if (max != null) return `≤ ${max}`
  return '—'
}

function formatOverrideRange(
  min: number | null | undefined,
  max: number | null | undefined,
  unit?: string | null,
  basis?: string | null,
): string {
  const unitWithBasis = [unit, basis].filter(Boolean).join('/')
  const u = unitWithBasis ? ` ${unitWithBasis}` : ''
  if (min != null && max != null) return `${min}–${max}${u}`
  if (min != null) return `≥ ${min}${u}`
  if (max != null) return `≤ ${max}${u}`
  return '无限值'
}

function statusText(status: string): string {
  switch (status) {
    case 'COMPLIANT':
      return '达标'
    case 'DEFICIENT':
      return '不足'
    case 'EXCESS':
      return '超标'
    case 'MISSING_DATA':
      return '缺数据'
    case 'INFO':
      return '参考'
    default:
      return status
  }
}

function statusTagType(status: string): 'success' | 'danger' | 'warning' | 'info' {
  switch (status) {
    case 'COMPLIANT':
      return 'success'
    case 'DEFICIENT':
    case 'EXCESS':
      return 'danger'
    case 'MISSING_DATA':
      return 'warning'
    default:
      return 'info'
  }
}

function barStatusClass(status: string): string {
  return status.toLowerCase()
}

/**
 * 柱状条几何与「超上限 X% / 低于下限 X% / 达成 X%」文案统一在
 * utils/recipeDesigner/assessmentBar.ts 里实现（带单测）。
 */
function buildBar(entry: GroupedAssessmentEntry) {
  const advisory = entry.antioxidantAdvisory
  return buildAssessmentBar({
    minValue: entry.minValue,
    maxValue: entry.maxValue,
    currentValue: entry.currentValue,
    unit: entry.unit,
    expressionBasis: entry.expressionBasis,
    basisLabel: basisLabel(entry),
    overriddenByPlan: entry.overriddenByPlan === true,
    overrideSource: entry.overrideSource,
    baseMinValue: entry.baseMinValue,
    baseMaxValue: entry.baseMaxValue,
    planSource: entry.planSource,
    planBasis: entry.planBasis,
    advisoryMinValue: advisory?.advisoryMinValue ?? null,
    showAdvisoryMarker: advisory?.showMarker === true,
  })
}

function buildAdvisoryStripText(entry: GroupedAssessmentEntry): string {
  const adv = entry.antioxidantAdvisory
  if (!adv) return ''
  const reason =
    adv.dominantRule === 'FISH_OIL_LINE'
      ? `含长链 Omega-3 ${adv.longChainOmega3PerBasis.toFixed(1)}g`
      : `多不饱和脂肪酸较高（共 ${adv.effectiveTotalPufaPerBasis.toFixed(1)}g）`
  return `抗氧化建议：${reason}，建议维 E ≥ ${adv.advisoryMinValue.toFixed(1)} IU（还差 ${adv.gapPerBasis.toFixed(1)} IU）`
}

const hasAnyAdvisoryMarker = computed(() =>
  visibleGroupedEntries.value.some((entry) => entry.antioxidantAdvisory?.showMarker === true)
)



const displayGroups = computed<DisplayGroup[]>(() => {
  const assessment = props.assessment
  if (!assessment) return []
  const result: DisplayGroup[] = []
  for (const { category, entries } of groupAssessmentEntriesForDisplay(visibleGroupedEntries.value)) {
    const rows: DisplayRow[] = entries.map((entry) => {
      const status = String(entry.status || '').toUpperCase()
      const geom = buildBar(entry)
      return {
        key: entry.nutrientKey,
        label: entry.label || entry.nutrientKey,
        status,
        statusText: statusText(status),
        tagType: statusTagType(status),
        amountText: amountText(entry),
        hasBaseline: geom.hasBar,
        hasZones: entry.minValue != null && entry.maxValue != null,
        barClass: barStatusClass(status),
        barWidth: geom.barPos,
        deviationText: geom.deviationText || '—',
        deviationTone: geom.deviationTone,
        overWidthPct: geom.overWidthPct,
        gapWidthPct: geom.gapWidthPct,
        saturated: geom.saturated,
        minLinePct: geom.minLinePct,
        maxLinePct: geom.maxLinePct,
        advisoryLinePct: geom.advisoryLinePct,
        advisoryGapStartPct: geom.advisoryGapStartPct,
        advisoryGapWidthPct: geom.advisoryGapWidthPct,
        advisoryMarkerTitle: entry.antioxidantAdvisory?.showMarker
          ? `动态抗氧化建议：≥ ${entry.antioxidantAdvisory.advisoryMinValue.toFixed(1)} IU/${basisLabel(entry) || '1000千卡'}`
          : '',
        showAdvisoryStrip: entry.antioxidantAdvisory?.shouldWarn === true,
        advisoryStripText: buildAdvisoryStripText(entry),
        tooltipText: geom.tooltipText,
        noneText: geom.noneText,
        overriddenByPlan: entry.overriddenByPlan === true,
        overrideSource: entry.overrideSource,
        entry
      }
    })
    const deficient = rows.filter((row) => row.status === 'DEFICIENT').length
    const excess = rows.filter((row) => row.status === 'EXCESS').length
    const missing = rows.filter((row) => row.status === 'MISSING_DATA').length
    const issues: string[] = []
    if (deficient) issues.push(`不足 ${deficient}`)
    if (excess) issues.push(`超标 ${excess}`)
    if (missing) issues.push(`缺数据 ${missing}`)
    result.push({
      key: category,
      title: CATEGORY_TITLES[category] ?? category,
      statusCountText: issues.length ? issues.join(' · ') : `${rows.length} 项全部达标`,
      rows
    })
  }
  return result
})

const CATEGORY_TITLES: Record<string, string> = {
  MACRO: '宏量营养',
  AMINO_ACID: '氨基酸',
  FATTY_ACID: '脂肪酸',
  MINERAL: '矿物质',
  VITAMIN: '维生素'
}

function toggleGroup(key: string) {
  expandedGroups[key] = !expandedGroups[key]
}

/* ============ 点击弹窗：原料贡献明细 ============ */

const detailVisible = ref(false)
const activeEntry = ref<GroupedAssessmentEntry | null>(null)
const advisoryVisible = ref(false)
const advisoryEntry = ref<GroupedAssessmentEntry | null>(null)

const activeAdvisory = computed(() => {
  const entry = advisoryEntry.value
  if (!entry) return null
  const fresh = findEntryByKey(entry)
  return (fresh ?? entry).antioxidantAdvisory ?? null
})

const activeAdvisoryBasisLabel = computed(() => {
  const entry = advisoryEntry.value
  return entry ? basisLabel(entry) || '1000千卡' : '1000千卡'
})

function openAdvisoryDialog(entry: GroupedAssessmentEntry | null) {
  if (!entry?.antioxidantAdvisory) return
  advisoryEntry.value = entry
  advisoryVisible.value = true
}

function openContributorsFromAdvisory() {
  const entry = advisoryEntry.value
  advisoryVisible.value = false
  if (!entry) return
  const fresh = findEntryByKey(entry) ?? entry
  activeEntry.value = fresh
  clearWeightDrafts()
  detailVisible.value = true
  if (fresh.contributors?.length || !props.loadContributors) return
  void fetchContributors(fresh.nutrientKey)
}

function openPickerFromAdvisory() {
  const entry = advisoryEntry.value
  advisoryVisible.value = false
  if (!entry) return
  activeEntry.value = findEntryByKey(entry) ?? entry
  openNutrientPicker()
}

const detailAdvisorySummary = computed(() => {
  const entry = activeEntry.value
  const adv = entry?.antioxidantAdvisory
  if (!entry || !adv) return null
  const basis = basisLabel(entry) || '1000千卡'
  if (adv.shouldWarn) {
    return {
      tone: 'warning' as const,
      text: `≥ ${adv.advisoryMinValue.toFixed(1)} IU/${basis}（还差 ${adv.gapPerBasis.toFixed(1)} IU）`
    }
  }
  if (adv.coveredByEffectiveMin) {
    return {
      tone: 'info' as const,
      text: `≥ ${adv.advisoryMinValue.toFixed(1)} IU/${basis}（已被当前下限覆盖）`
    }
  }
  return {
    tone: 'success' as const,
    text: `≥ ${adv.advisoryMinValue.toFixed(1)} IU/${basis}（已满足）`
  }
})

/**
 * 贡献明细的加载态。
 *
 * ⚠️ 明细是**懒加载**的：列表响应里没有 contributors（见后端
 * `toClientAssessmentResult`），点开某个营养素才走 `assessContributors`
 * 重算一次。于是这里有两个容易踩的坑：
 *
 * 1. **空窗期不能显示「数据缺失」** —— 线上一次要算约 2 秒，用户会以为坏了；
 * 2. **重算结果不能把已加载的明细冲掉** —— 在弹窗里点「应用」改用量、或改任何
 *    原料都会让评估重算，而重算结果里没有 contributors。以前它直接把
 *    `activeEntry` 换掉，表格就永久停在「数据缺失」，只能关掉弹窗重新点。
 *
 * 所以：`initialLoadPending` 只用于摘要区的转圈（背景刷新不闪烁），
 * `contributorFetchPending` 用于判断要不要显示「正在计算」。
 */
const initialLoadPending = ref(0)
const contributorFetchPending = ref(0)
const detailLoading = computed(() => initialLoadPending.value > 0)

/** 请求序号：只认最后一次，慢响应回来晚了就丢掉，别覆盖新结果 */
let contributorRequestSeq = 0
let contributorRefreshTimer: ReturnType<typeof setTimeout> | null = null
/** 评估重算后再补拉明细的防抖窗口（连续改用量只拉一次） */
const CONTRIBUTOR_REFRESH_DELAY_MS = 200

/**
 * 取某个营养素的原料贡献明细。
 *
 * `silent` = 背景刷新：表格里留着旧数据，回来再替换，不转圈、不清空。
 */
async function fetchContributors(
  nutrientKey: string,
  options: { silent?: boolean } = {}
): Promise<void> {
  if (!props.loadContributors) return
  const seq = ++contributorRequestSeq
  contributorFetchPending.value += 1
  if (!options.silent) initialLoadPending.value += 1
  try {
    const contributors = await props.loadContributors(nutrientKey)
    if (seq !== contributorRequestSeq) return
    const entry = activeEntry.value
    if (!entry || entry.nutrientKey !== nutrientKey) return
    activeEntry.value = { ...entry, contributors }
  } catch {
    // 明细是「锦上添花」：失败时保留已经加载出来的内容，首次加载则停在空态
  } finally {
    contributorFetchPending.value = Math.max(contributorFetchPending.value - 1, 0)
    if (!options.silent) {
      initialLoadPending.value = Math.max(initialLoadPending.value - 1, 0)
    }
  }
}

/** 评估重算之后，等抖动停下来再补拉一次，让明细跟着新用量更新 */
function scheduleContributorRefresh(): void {
  if (contributorRefreshTimer) clearTimeout(contributorRefreshTimer)
  contributorRefreshTimer = setTimeout(() => {
    contributorRefreshTimer = null
    const entry = activeEntry.value
    if (!detailVisible.value || !entry) return
    void fetchContributors(entry.nutrientKey, { silent: true })
  }, CONTRIBUTOR_REFRESH_DELAY_MS)
}

onBeforeUnmount(() => {
  if (contributorRefreshTimer) clearTimeout(contributorRefreshTimer)
  contributorRefreshTimer = null
})

const detailTitle = computed(() => {
  const entry = activeEntry.value
  if (!entry) return ''
  return `${entry.label || entry.nutrientKey} · ${statusText(String(entry.status || '').toUpperCase())}`
})

const detailCurrentText = computed(() => (activeEntry.value ? amountText(activeEntry.value) : '—'))

const detailRangeText = computed(() => {
  const entry = activeEntry.value
  if (!entry) return '—'
  const range = rangeText(entry)
  if (entry.expressionBasis === 'RATIO') return `${range} :1`
  const basis = basisLabel(entry)
  return `${range} ${entry.unit || ''}${basis ? '/' + basis : ''}`
})

const detailPctTone = computed(() =>
  activeEntry.value ? buildBar(activeEntry.value).deviationTone : 'info',
)

/** 与列表保持一致：超标/不足直接写「超上限 X%」「低于下限 X%」，达标才展示达成度 */
const detailPctText = computed(() => {
  const entry = activeEntry.value
  if (!entry || entry.currentValue == null) return ''
  const geom = buildBar(entry)
  if (!geom.deviationText) return ''
  if (geom.deviationTone !== 'success') return geom.deviationText
  const baselineLabel = entry.minValue != null ? '标准下限' : '标准上限'
  return `${geom.deviationText}（100% = ${baselineLabel}）`
})

const detailTotalG = computed<number | null>(() => {
  const contributors = activeEntry.value?.contributors ?? []
  if (!contributors.length) return null
  const total = contributors.reduce((sum, c) => sum + (typeof c.amount === 'number' ? c.amount : 0), 0)
  return total
})

/** 合计文案：与分项同一套精度，避免「分项 0.065、合计 0.1」对不上 */
const detailTotalText = computed(() => {
  const entry = activeEntry.value
  if (!entry || detailTotalG.value == null) return null
  return formatNutrientAmount(detailTotalG.value, entry.unit)
})

/** 全配方原料用量合计（按克与非克单位分开汇总，避免将「克」与「粒/片/勺」直接相加） */
const detailTotalWeightText = computed<string>(() => {
  const contributors = activeEntry.value?.contributors ?? []
  if (!contributors.length) return '—'
  let gramTotal = 0
  let hasGram = false
  const nonGramByUnit = new Map<string, number>()
  for (const c of contributors) {
    const val = typeof c.weightG === 'number' && Number.isFinite(c.weightG) ? c.weightG : 0
    const unitRaw = String(c.amountUnit || 'g').trim()
    const unitLower = unitRaw.toLowerCase()
    if (!unitLower || unitLower === 'g' || unitLower === '克') {
      gramTotal += val
      hasGram = true
    } else {
      nonGramByUnit.set(unitRaw, (nonGramByUnit.get(unitRaw) ?? 0) + val)
    }
  }
  const parts: string[] = []
  if (hasGram) parts.push(`${Number(gramTotal.toFixed(1))} 克`)
  for (const [unit, total] of nonGramByUnit.entries()) {
    parts.push(`${Number(total.toFixed(2))} ${unit}`)
  }
  return parts.length > 0 ? parts.join(' + ') : '—'
})

/* ---- 弹窗内含量刻度（与行内三段式一致） ---- */

const detailBoundUnitSuffix = computed(() => {
  const entry = activeEntry.value
  if (!entry) return ''
  if (entry.expressionBasis === 'RATIO') return ':1'
  const basis = basisLabel(entry)
  return `${entry.unit || ''}${basis ? '/' + basis : ''}`
})

const detailMinBoundText = computed(() => {
  const entry = activeEntry.value
  if (!entry || entry.minValue == null) return '未设下限'
  return `下限 ${entry.minValue} ${detailBoundUnitSuffix.value}`
})

const detailMaxBoundText = computed(() => {
  const entry = activeEntry.value
  if (!entry || entry.maxValue == null) return '未设上限'
  return `上限 ${entry.maxValue} ${detailBoundUnitSuffix.value}`
})

const detailBar = computed(() => {
  const entry = activeEntry.value
  if (!entry) return null
  const geom = buildBar(entry)
  return {
    hasBar: geom.hasBar,
    barPos: geom.barPos,
    minLinePct: geom.minLinePct,
    maxLinePct: geom.maxLinePct,
    advisoryLinePct: geom.advisoryLinePct,
    advisoryGapStartPct: geom.advisoryGapStartPct,
    advisoryGapWidthPct: geom.advisoryGapWidthPct,
    overWidthPct: geom.overWidthPct,
    gapWidthPct: geom.gapWidthPct,
    hasZones: entry.minValue != null && entry.maxValue != null,
    barClass: barStatusClass(String(entry.status || '').toUpperCase())
  }
})

/* ---- 弹窗内用量修改 ---- */

const weightDrafts = reactive<Record<string, number | null>>({})
const updatingWeightItemId = ref<string | null>(null)

function onWeightDraft(c: DetailContributor, value: number | undefined) {
  weightDrafts[c.itemId] = value == null ? null : value
}

function clearWeightDrafts() {
  for (const key of Object.keys(weightDrafts)) delete weightDrafts[key]
}

async function applyWeight(c: DetailContributor) {
  const value = weightDrafts[c.itemId]
  if (value == null || !Number.isFinite(value) || value < 0) {
    ElMessage.warning('用量不能小于 0')
    return
  }
  if (value === c.weightG) {
    delete weightDrafts[c.itemId]
    return
  }
  if (!props.onUpdateItemWeight) {
    ElMessage.warning('当前页面不支持直接修改用量')
    return
  }
  updatingWeightItemId.value = c.itemId
  try {
    await props.onUpdateItemWeight(c.itemId, value)
    delete weightDrafts[c.itemId]
  } catch {
    ElMessage.error('用量更新失败')
  } finally {
    updatingWeightItemId.value = null
  }
}

interface DetailContributor {
  itemId: string
  itemName: string
  ingredientType?: string
  weightG: number | null
  amountUnit: string
  draftWeight: number | null
  dirty: boolean
  updating: boolean
  amountText: string
  pctText: string
  pctWidth: number
}

const detailContributors = computed<DetailContributor[]>(() => {
  const contributors = (activeEntry.value?.contributors ?? []) as AssessmentNutrientContributor[]
  return contributors.map((contributor) => {
    const pct = contributor.contributionPercent
    const amount = contributor.amount
    const weightG = typeof contributor.weightG === 'number' ? contributor.weightG : null
    const draftWeight = weightDrafts[contributor.itemId] ?? null
    const isSupplement = contributor.ingredientType === 'SUPPLEMENT'
    const dirtyThreshold = isSupplement ? 0.005 : 0.05
    return {
      itemId: contributor.itemId,
      itemName: contributor.itemName,
      ingredientType: contributor.ingredientType,
      weightG,
      amountUnit: contributor.amountUnit || 'g',
      draftWeight,
      dirty:
        draftWeight != null && weightG != null && Math.abs(draftWeight - weightG) >= dirtyThreshold,
      updating: updatingWeightItemId.value === contributor.itemId,
      /**
       * 用统一的营养素格式化：镁这类单份 0.005–0.03 g 的项，
       * 原来的 `toFixed(1)` 会把整列压成「0.0」。
       */
      amountText: formatNutrientAmount(amount, contributor.unit),
      pctText: pct == null ? '—' : `${Number(pct).toFixed(1)}%`,
      pctWidth: pct == null ? 0 : Math.min(Math.max(pct, 0), 100)
    }
  })
})

function findEntryByKey(entry: GroupedAssessmentEntry): GroupedAssessmentEntry | null {
  const grouped = (props.assessment?.groupedEntries ?? []) as GroupedAssessmentEntry[]
  const key = entry.nutrientKey
  const basis = entry.expressionBasis || ''
  return (
    grouped.find(
      (candidate) => candidate.nutrientKey === key && (candidate.expressionBasis || '') === basis
    ) ??
    grouped.find((candidate) => candidate.nutrientKey === key) ??
    null
  )
}

/**
 * 用量修改应用后，评估重算 → 弹窗跟随最新数据刷新。
 *
 * ⚠️ 重算结果里**没有**原料贡献明细（列表响应为了体积把它删了）。
 * 所以这里必须把已经加载出来的明细带过去，再在后台补拉一次：
 * 否则每次改用量，表格都会变成「数据缺失」且永远不回来（2026-11-23 线上）。
 */
watch(
  () => props.assessment,
  () => {
    if (!detailVisible.value || !activeEntry.value) return
    const loadedContributors = activeEntry.value.contributors ?? []
    const next = findEntryByKey(activeEntry.value)
    if (!next) return
    const keepLoaded = loadedContributors.length > 0 && !next.contributors?.length
    activeEntry.value = keepLoaded
      ? { ...next, contributors: loadedContributors }
      : next
    clearWeightDrafts()
    // 没有现成明细（含：首次请求还在路上）就补拉一次，保证拿到的是最新用量
    if (!next.contributors?.length) scheduleContributorRefresh()
  }
)

/* ---- 富含该营养素的原料选择 ---- */

const nutrientPickerVisible = ref(false)
const nutrientPickerLoading = ref(false)
const nutrientPickerKeyword = ref('')
const nutrientPickerOptions = ref<RecipeDesignerIngredientOption[]>([])
const nutrientPickerPage = ref(1)
const nutrientPickerTotal = ref(0)
let nutrientSearchTimer: ReturnType<typeof setTimeout> | null = null

const nutrientPickerHasMore = computed(
  () => nutrientPickerOptions.value.length < nutrientPickerTotal.value
)

const detailNutrientSearchTarget = computed(() => {
  const entry = activeEntry.value
  if (!entry || entry.expressionBasis === 'RATIO' || !entry.nutrientKey) return null
  return {
    nutrientKey: entry.nutrientKey,
    expressionBasis: entry.expressionBasis || '',
    label: entry.label || entry.nutrientKey
  }
})

const nutrientPickerTitle = computed(() =>
  detailNutrientSearchTarget.value
    ? `富含${detailNutrientSearchTarget.value.label}的原料`
    : '选择原料'
)

async function loadNutrientPicker(reset: boolean) {
  const target = detailNutrientSearchTarget.value
  if (!target || !props.scenario) return
  nutrientPickerLoading.value = true
  try {
    const page = reset ? 1 : nutrientPickerPage.value + 1
    const res = await recipeDesignerApi.listIngredientOptions({
      search: nutrientPickerKeyword.value.trim() || undefined,
      nutrientKey: target.nutrientKey,
      scenario: props.scenario,
      expressionBasis: target.expressionBasis,
      page,
      pageSize: 20
    })
    nutrientPickerOptions.value =
      page === 1 ? res.data : [...nutrientPickerOptions.value, ...res.data]
    nutrientPickerTotal.value = res.total ?? nutrientPickerOptions.value.length
    nutrientPickerPage.value = page
  } catch {
    nutrientPickerOptions.value = []
  } finally {
    nutrientPickerLoading.value = false
  }
}

function openNutrientPicker() {
  nutrientPickerKeyword.value = ''
  nutrientPickerOptions.value = []
  nutrientPickerPage.value = 1
  nutrientPickerTotal.value = 0
  nutrientPickerVisible.value = true
  void loadNutrientPicker(true)
}

function debouncedNutrientSearch() {
  if (nutrientSearchTimer) clearTimeout(nutrientSearchTimer)
  nutrientSearchTimer = setTimeout(() => {
    nutrientPickerOptions.value = []
    nutrientPickerPage.value = 1
    void loadNutrientPicker(true)
  }, 300)
}

function loadMoreNutrientPicker() {
  void loadNutrientPicker(false)
}

function addNutrientOption(option: RecipeDesignerIngredientOption) {
  emit(
    'add-ingredient',
    option,
    undefined,
    undefined,
    activeEntry.value?.nutrientKey
  )
  nutrientPickerVisible.value = false
}

/* ---- 智能添加：按缺口自动计算补足量 ---- */

/** 弹窗卡片规格信息：补剂显示品牌·产品规格（区分同名补剂）；食材有多个营养档案时显示主档案名 */
function pickerOptionSpec(option: RecipeDesignerIngredientOption): string {
  if (String(option.type || '').trim().toUpperCase() === 'SUPPLEMENT') {
    const parts = [option.brand, option.productModel].filter(
      (value): value is string => Boolean(value && String(value).trim())
    )
    return parts.map((value) => String(value).trim()).join(' · ')
  }
  const profiles = option.nutritionProfiles ?? []
  if (profiles.length > 1) {
    return (
      profiles.find((profile) => profile.isPrimary)?.name ??
      profiles[0]?.name ??
      ''
    )
  }
  return ''
}

interface SmartAddInfo {
  weightG: number
  unitLabel: string
  /** 弹窗确认文案中的用量描述，如「12.5 g」「2 片」 */
  amountDisplay: string
  gapDisplay: string
  /** 是否按维生素 E 动态抗氧化建议值计算缺口 */
  isAntioxidantAdvisoryTarget: boolean
}

/** 计算补足当前营养素最低需求（或维生素 E 抗氧化建议目标）所需的该原料用量；已达标或数据缺失时返回 null */
function smartAddInfo(option: RecipeDesignerIngredientOption): SmartAddInfo | null {
  const entry = activeEntry.value
  const match = option.nutrientMatch
  const assessment = props.assessment
  if (!entry || !match || !assessment) return null
  const advisory = entry.antioxidantAdvisory
  const isAntioxidantAdvisoryTarget =
    advisory?.shouldWarn === true &&
    (entry.minValue == null || advisory.advisoryMinValue > entry.minValue)
  const min = isAntioxidantAdvisoryTarget ? advisory!.advisoryMinValue : entry.minValue
  const cur = entry.currentValue
  if (min == null || cur == null || min <= cur) return null

  // 1) 把「每评估基准」的缺口换算成当前配方总量缺口
  const gapPerBasis = min - cur
  let scale: number | null = null
  switch (entry.expressionBasis) {
    case 'PER_1000_KCAL_ME': {
      const kcal = assessment.totalEnergyKcal
      if (kcal != null && kcal > 0) scale = kcal / 1000
      break
    }
    case 'PER_MJ_ME': {
      const kcal = assessment.totalEnergyKcal
      if (kcal != null && kcal > 0) scale = kcal * 0.004184
      break
    }
    case 'PER_100G_DRY_MATTER': {
      const dm = assessment.dryMatterG
      if (dm != null && dm > 0) scale = dm / 100
      break
    }
  }
  if (scale == null) return null
  const totalGap = gapPerBasis * scale

  // 2) 按原料含量换算所需用量
  const amount = match.amount
  if (amount == null || amount <= 0) return null
  let weightG: number
  let unitLabel: string
  if (match.basis === 'PER_100_G') {
    // 食材：含量按每 100g，需量（克）= 缺口 / 含量 × 100，精确到 0.01g
    weightG = Math.round((totalGap / amount) * 100 * 100) / 100
    unitLabel = 'g'
  } else {
    // 补剂：含量按每 1 份（片/粒/克/毫升…），需量（份数）= 缺口 / 含量，精确到 0.01 份
    weightG = Math.round((totalGap / amount) * 100) / 100
    unitLabel = (match.basisLabel || '').replace(/^\//, '') || '份'
  }
  if (weightG <= 0) return null
  // 与配方明细列表一致：统一保留两位小数
  const fmt = (v: number) => Number(v).toFixed(2)
  return {
    weightG,
    unitLabel,
    amountDisplay: `${fmt(weightG)} ${unitLabel}`,
    gapDisplay: `${Number(totalGap).toFixed(2)} ${match.unit}`,
    isAntioxidantAdvisoryTarget
  }
}

function primaryProfile(option: RecipeDesignerIngredientOption) {
  return (
    option.nutritionProfiles.find((profile) => profile.isPrimary) ??
    option.nutritionProfiles[0] ??
    null
  )
}

async function handleSmartAdd(option: RecipeDesignerIngredientOption) {
  const info = smartAddInfo(option)
  const entry = activeEntry.value
  if (!info || !entry) return
  try {
    const targetDesc = info.isAntioxidantAdvisoryTarget ? '抗氧化建议目标' : '最低需求'
    await ElMessageBox.confirm(
      `将添加「${option.name}」${info.amountDisplay}，用于补足${entry.label}（当前缺口 ${info.gapDisplay}）的${targetDesc}。确认添加？`,
      '智能添加',
      {
        type: 'warning',
        confirmButtonText: '确认添加',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }
  const profile = primaryProfile(option)
  if (!profile) {
    ElMessage.warning(`「${option.name}」暂无可用营养档案，无法加入配方`)
    return
  }
  emit('add-ingredient', option, profile, info.weightG, entry.nutrientKey)
  nutrientPickerVisible.value = false
}

async function openDetail(row: DisplayRow) {
  activeEntry.value = row.entry
  clearWeightDrafts()
  detailVisible.value = true
  if (row.entry.contributors?.length || !props.loadContributors) return
  await fetchContributors(row.entry.nutrientKey)
}
</script>

<style scoped>
.assessment-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 10px;
  box-sizing: border-box;
}
.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
}
.empty-text {
  color: #909399;
  font-size: 13px;
}
.entry-list {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}
.entry-group {
  border: 1px solid #ebeef5;
  border-radius: 6px;
  margin-bottom: 8px;
  overflow: hidden;
}
.group-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  cursor: pointer;
  background: #f5f7fa;
}
.group-title {
  font-weight: 600;
  font-size: 13px;
}
.group-count {
  font-size: 11px;
  color: #909399;
  flex: 1;
}
.group-arrow {
  transition: transform 0.2s;
  font-size: 12px;
}
.group-arrow.open {
  transform: rotate(180deg);
}
.group-body {
  padding: 4px 10px 8px;
}
/* 宏量构成明细表 */
.entry-row {
  padding: 6px 0;
  border-bottom: 1px dashed #f0f0f0;
  cursor: pointer;
  transition: background 0.15s;
}
.entry-row:hover {
  background: #fafafa;
}
.entry-row:last-child {
  border-bottom: none;
}
.entry-row-top {
  display: flex;
  align-items: center;
  gap: 6px;
}
.entry-label {
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 1;
  min-width: 0;
}
.clinical-override-tag,
.working-target-tag {
  flex-shrink: 0;
}
.entry-amount {
  margin-left: auto;
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  white-space: nowrap;
  flex-shrink: 0;
}
.entry-row.status-deficient .entry-amount {
  color: #f56c6c;
}
.entry-row.status-excess .entry-amount {
  color: #e6a23c;
}
.entry-row.status-missing_data .entry-amount {
  color: #909399;
}
.bar-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 5px;
}
.bar-none {
  font-size: 11px;
  color: #c0c4cc;
  padding-left: 2px;
}
.bar-track {
  position: relative;
  flex: 1;
  height: 12px;
  background: #f0f2f5;
  border-radius: 6px;
  overflow: visible;
}
/* 有上下限的营养素：三段等分底色（左=不足浅红 中=达标浅绿 右=超标浅橙） */
.bar-track.track-zoned {
  background: linear-gradient(
    to right,
    rgba(245, 108, 108, 0.12) 0%,
    rgba(245, 108, 108, 0.12) 33.333%,
    rgba(103, 194, 58, 0.12) 33.333%,
    rgba(103, 194, 58, 0.12) 66.667%,
    rgba(230, 162, 60, 0.14) 66.667%,
    rgba(230, 162, 60, 0.14) 100%
  );
}
.bar-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 6px;
  min-width: 2px;
}
.bar-compliant {
  background: #67c23a;
}
.bar-deficient {
  background: #f56c6c;
}
.bar-excess {
  background: #e6a23c;
}
.bar-missing_data {
  background: #c0c4cc;
}
.bar-info {
  background: #79bbff;
}
.bar-min-line {
  position: absolute;
  top: -2px;
  bottom: -2px;
  width: 2px;
  background: #909399;
  border-radius: 1px;
  z-index: 2;
}
.bar-max-line {
  position: absolute;
  top: -2px;
  bottom: -2px;
  border-left: 2px dashed #b1b3b8;
  z-index: 2;
}
.bar-pct {
  font-size: 11px;
  font-weight: 600;
  color: #606266;
  width: 76px;
  text-align: right;
  flex-shrink: 0;
  white-space: nowrap;
}
.bar-pct.tone-danger {
  color: #f56c6c;
}
.bar-pct.tone-warning {
  color: #e6a23c;
}
.bar-pct.tone-success {
  color: #67c23a;
}
.detail-deviation.tone-danger {
  color: #f56c6c;
}
.detail-deviation.tone-warning {
  color: #e6a23c;
}
.detail-deviation.tone-success {
  color: #529b2e;
}
/* 超出上限：虚线右侧的斜纹段，一眼看出「超了多少」 */
.bar-over {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 0 6px 6px 0;
  background-image: repeating-linear-gradient(
    45deg,
    rgba(230, 162, 60, 0.85) 0,
    rgba(230, 162, 60, 0.85) 3px,
    rgba(255, 255, 255, 0.55) 3px,
    rgba(255, 255, 255, 0.55) 6px
  );
  z-index: 1;
}
/* 低于下限：柱尾到实线之间的缺口段 */
.bar-gap {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 6px;
  background-image: repeating-linear-gradient(
    45deg,
    rgba(245, 108, 108, 0.55) 0,
    rgba(245, 108, 108, 0.55) 3px,
    rgba(255, 255, 255, 0.35) 3px,
    rgba(255, 255, 255, 0.35) 6px
  );
  border: 1px dashed rgba(245, 108, 108, 0.7);
  z-index: 0;
}
/* 含量超出轨道刻度：柱尾加一个「›」提示已被截断 */
.bar-saturated {
  position: absolute;
  right: -2px;
  top: -6px;
  font-size: 12px;
  line-height: 1;
  color: #909399;
  z-index: 3;
}
/* 图例 */
.bar-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding: 6px 10px 4px;
  font-size: 11px;
  color: #909399;
  border-bottom: 1px solid #f0f2f5;
}
/* 数据缺口提示：哪个原料缺哪个必填字段 */
.data-gap-notice {
  margin: 8px 10px 4px;
  padding: 8px 10px;
  border: 1px solid #f5c2c0;
  border-left: 3px solid #e6a23c;
  border-radius: 4px;
  background: #fdf6ec;
  font-size: 12px;
  line-height: 1.6;
  color: #7a5a1e;
}
.data-gap-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: #b88230;
}
.data-gap-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #e6a23c;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
}
.data-gap-desc {
  margin-top: 4px;
  color: #8a6d3b;
}
.data-gap-list {
  margin: 4px 0 0;
  padding-left: 18px;
}
.data-gap-list li {
  color: #7a5a1e;
}
.data-gap-hint {
  margin-top: 4px;
  color: #a08a63;
  font-size: 11px;
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.legend-line {
  display: inline-block;
  width: 2px;
  height: 10px;
}
.legend-min {
  background: #909399;
}
.legend-max {
  border-left: 2px dashed #b1b3b8;
}
.legend-advisory {
  border-left: 2px dashed #e6a23c;
}
.bar-advisory-line {
  position: absolute;
  top: -3px;
  bottom: -3px;
  border-left: 2px dashed #e6a23c;
  z-index: 3;
}
.bar-advisory-dot {
  position: absolute;
  top: -4px;
  left: -4px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #e6a23c;
}
.bar-advisory-gap {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 0 6px 6px 0;
  background-image: repeating-linear-gradient(
    45deg,
    rgba(230, 162, 60, 0.35) 0,
    rgba(230, 162, 60, 0.35) 3px,
    rgba(255, 255, 255, 0.45) 3px,
    rgba(255, 255, 255, 0.45) 6px
  );
  border: 1px dashed rgba(230, 162, 60, 0.7);
  z-index: 1;
}
.entry-row.has-advisory-warn {
  background: #fffdf9;
  padding: 6px 6px 7px;
  margin: 2px -6px;
  border: 1px solid #f5e6cc;
  border-radius: 6px;
}
.advisory-strip {
  margin-top: 7px;
  padding: 6px 8px;
  border-radius: 4px;
  background: #fdf6ec;
  border: 1px solid #f3d19e;
  border-left: 3px solid #e6a23c;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: default;
}
.advisory-left {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}
.advisory-icon {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  margin-top: 2px;
  border-radius: 50%;
  background: #e6a23c;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.advisory-text {
  font-size: 11px;
  line-height: 1.45;
  color: #8a5a10;
}
.advisory-link {
  flex: 0 0 auto;
  border: none;
  background: rgba(230, 162, 60, 0.14);
  color: #b86f00;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 7px;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
}
.advisory-link:hover {
  background: rgba(230, 162, 60, 0.28);
}
.detail-advisory-row {
  align-items: center;
}
.detail-advisory-value.tone-warning {
  color: #b86f00;
}
.detail-advisory-value.tone-success {
  color: #529b2e;
}
.detail-advisory-value.tone-info {
  color: #606266;
}
.detail-advisory-btn {
  padding: 0 4px;
  font-size: 12px;
}
.legend-swatch {
  display: inline-block;
  width: 12px;
  height: 8px;
  border-radius: 2px;
}
.legend-over {
  background-image: repeating-linear-gradient(
    45deg,
    rgba(230, 162, 60, 0.85) 0,
    rgba(230, 162, 60, 0.85) 3px,
    rgba(255, 255, 255, 0.55) 3px,
    rgba(255, 255, 255, 0.55) 6px
  );
}
.legend-gap {
  background-image: repeating-linear-gradient(
    45deg,
    rgba(245, 108, 108, 0.55) 0,
    rgba(245, 108, 108, 0.55) 3px,
    rgba(255, 255, 255, 0.35) 3px,
    rgba(255, 255, 255, 0.35) 6px
  );
}
.bar-tooltip {
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-line;
}
.entry-row.status-deficient .bar-pct {
  color: #f56c6c;
}
.entry-row.status-excess .bar-pct {
  color: #e6a23c;
}

/* 弹窗 */
.detail-summary {
  background: #f5f7fa;
  border-radius: 6px;
  padding: 10px 12px;
  margin-bottom: 10px;
  font-size: 13px;
}
.detail-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 2px 0;
}
.detail-row span:first-child {
  color: #909399;
  min-width: 64px;
}
.detail-sub {
  color: #909399;
  font-size: 12px;
}
.contrib-table-wrap {
  max-height: 46vh;
  overflow-y: auto;
}
.contrib-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.contrib-table th {
  text-align: left;
  font-weight: 600;
  color: #909399;
  font-size: 12px;
  padding: 4px 6px;
  border-bottom: 1px solid #ebeef5;
}
.contrib-table td {
  padding: 5px 6px;
  border-bottom: 1px solid #f5f7fa;
  white-space: nowrap;
}
.td-name {
  width: 30%;
  white-space: normal;
  word-break: break-word;
}
.td-name-text {
  line-height: 1.3;
}
.th-weight,
.td-weight-edit {
  width: 42%;
}
.td-name .mini-bar {
  margin-top: 4px;
  max-width: 120px;
}
.mini-bar {
  height: 8px;
  background: #f0f2f5;
  border-radius: 4px;
  overflow: hidden;
}
.mini-fill {
  height: 100%;
  background: #67c23a;
  border-radius: 4px;
}
.total-row td {
  font-weight: 600;
  border-bottom: none;
  padding-top: 8px;
}
.detail-empty {
  color: #909399;
  font-size: 13px;
  text-align: center;
  padding: 20px 0;
}
/* 弹窗内含量刻度 */
.detail-bar-block {
  margin: 10px 0 4px;
}
.detail-bar-track {
  position: relative;
  height: 14px;
  background: #f0f2f5;
  border-radius: 7px;
  overflow: visible;
}
.detail-bar-track.track-zoned {
  background: linear-gradient(
    to right,
    rgba(245, 108, 108, 0.12) 0%,
    rgba(245, 108, 108, 0.12) 33.333%,
    rgba(103, 194, 58, 0.12) 33.333%,
    rgba(103, 194, 58, 0.12) 66.667%,
    rgba(230, 162, 60, 0.14) 66.667%,
    rgba(230, 162, 60, 0.14) 100%
  );
}
.detail-bar-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 7px;
  min-width: 2px;
  transition: width 0.2s;
}
.detail-bar-bounds {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  font-size: 11px;
  color: #909399;
}
/* 弹窗内用量编辑 */
.weight-editor {
  display: flex;
  align-items: center;
  gap: 4px;
}
.weight-editor .weight-input {
  width: 76px;
}
.weight-editor :deep(.el-input-number.is-without-controls .el-input__wrapper),
.weight-editor :deep(.el-input__wrapper) {
  padding-left: 6px;
  padding-right: 6px;
}
.weight-editor :deep(.el-input__inner) {
  padding: 0;
  font-variant-numeric: tabular-nums;
}
.weight-unit {
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
}
.detail-footer {
  display: flex;
  justify-content: flex-end;
}
/* 富含营养素原料选择器 */
.nutrient-picker {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.nutrient-option-list {
  max-height: 46vh;
  overflow-y: auto;
  min-height: 120px;
}
.nutrient-option-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  margin-bottom: 6px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}
.nutrient-option-item:hover {
  border-color: #409eff;
  background: #f5f9ff;
}
.nutrient-option-body {
  min-width: 0;
}
.nutrient-option-name {
  font-size: 13px;
  font-weight: 500;
}
.nutrient-option-spec {
  margin-top: 2px;
  font-size: 11px;
  color: #909399;
}
.nutrient-option-match {
  margin-top: 2px;
  font-size: 11px;
  color: #67c23a;
}
.smart-add-btn {
  flex-shrink: 0;
  margin-left: 4px;
}
.nutrient-picker .load-more {
  text-align: center;
  padding: 4px 0;
}

</style>
