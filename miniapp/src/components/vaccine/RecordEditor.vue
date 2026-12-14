<template>
  <!-- ══ 唯一录入器 · 底部专注抽屉（2026-12-10 老板拍板重构）══════════════════
       1. 底部弹层模式，打开即聚焦，不再与背景页面长列表混在一起
       2. 顶部切换「打了一针疫苗 / 做了一次抗体检测」（新建时随时可录抗体）
       3. 从计划点「记录这一针」不再默认预填八联，改为顶部高频快捷点选
       4. 遇到「四联/五联/六联/八联」先给大白话一键分流，9 个专业病种折叠收起
       5. 支持上传疫苗本/贴纸照片 + 补记老针支持「保存并继续补下一针」 -->
  <view v-if="visible" class="vk-editor-mask" @tap="onCancel">
    <view class="vk-editor-sheet" @tap.stop>
      <view class="vk-editor__head">
        <text class="vk-editor__title">{{ currentHeading }}</text>
        <text class="vk-editor__close" @tap="onCancel">关闭</text>
      </view>

      <!-- 新建态顶部切换：打疫苗 / 测抗体（编辑已有记录或补全识别行时不切换） -->
      <view v-if="canSwitchMode" class="vk-editor__tabs">
        <text
          class="vk-editor__tab"
          :class="{ 'vk-editor__tab--on': activeMode === 'record' }"
          @tap="switchMode('record')"
        >打了一针疫苗</text>
        <text
          class="vk-editor__tab"
          :class="{ 'vk-editor__tab--on': activeMode === 'antibody' }"
          @tap="switchMode('antibody')"
        >做了一次抗体检测</text>
      </view>

      <scroll-view class="vk-editor__scroll" scroll-y>
        <!-- ① 疫苗记录模式 -->
        <template v-if="isRecordMode">
          <!-- 高频快捷点选（紧凑单行胶囊；合打候选清晰标注「合打」，绝不自动代填） -->
          <view v-if="quickPickChoices.length > 0 && !record" class="vk-editor__block">
            <text class="vk-editor__label">点一下实际打的那一支</text>
            <view class="vk-editor__quick-grid">
              <view
                v-for="item in quickPickChoices"
                :key="item.name"
                class="vk-editor__quick-pill"
                :class="{
                  'vk-editor__quick-pill--on': isQuickSelected(item.name),
                  'vk-editor__quick-pill--combo': item.isCombo,
                }"
                @tap="pickProduct(item.name)"
              >
                <text class="vk-editor__quick-name">{{ item.name }}</text>
                <text v-if="item.shortTag" class="vk-editor__quick-sub">{{ item.shortTag }}</text>
              </view>
            </view>
          </view>

          <view class="vk-editor__block">
            <text class="vk-editor__label">打了什么疫苗</text>
            <view class="vk-editor__field">
              <input
                class="vk-editor__input"
                :value="name"
                placeholder="输入疫苗名（如卫佳伍、宠必威、狂犬）"
                placeholder-class="vk-editor__ph"
                @input="onNameInput"
              />
              <text class="vk-editor__pick" @tap="togglePicker">
                {{ pickerOpen ? '收起列表' : '从常见疫苗选' }}
              </text>
            </view>
            <text v-if="productHint" class="vk-editor__hint">含 {{ productHint }}</text>

            <!-- 分组常见疫苗选择器（高频进口苗置顶 + 支持俗称/别名搜索） -->
            <view v-if="pickerOpen" class="vk-editor__picker">
              <input
                class="vk-editor__search"
                :value="keyword"
                placeholder="搜商品名或俗称（如 卫佳、英特威、四联、狂犬）"
                placeholder-class="vk-editor__ph"
                @input="onKeywordInput"
              />
              <scroll-view class="vk-editor__list" scroll-y>
                <view v-for="group in groupedProducts" :key="group.key" class="vk-editor__group">
                  <text class="vk-editor__group-title">{{ group.label }}</text>
                  <view
                    v-for="product in group.items"
                    :key="product.name"
                    class="vk-editor__option"
                    @tap="pickProduct(product.name)"
                  >
                    <view class="vk-editor__option-head">
                      <text class="vk-editor__option-name">{{ product.name }}</text>
                      <text v-if="product.popular" class="vk-editor__option-hot">常见</text>
                    </view>
                    <text class="vk-editor__option-sub">
                      {{ product.displayHint || productComponentsText(product) }}
                    </text>
                  </view>
                </view>
                <text v-if="groupedProducts.length === 0" class="vk-editor__empty">
                  常见疫苗里没搜到，直接手写名字后点下面大白话分类即可
                </text>
              </scroll-view>
            </view>

            <!-- 名字认不出（如手写了「六联/犬四联/老品牌」）→ 先给大白话一键分流，不先丢 9 个病种 -->
            <view v-if="showComponents" class="vk-editor__components">
              <text class="vk-editor__label">这一针属于哪一种？（点一下即可）</text>
              <text class="vk-editor__hint">
                {{
                  isAliasInput
                    ? '不同医院的联苗包含项目略有差别，点一下最接近的说法就行：'
                    : '这个名字不在常见目录里，点一下下面最接近的说法即可：'
                }}
              </text>
              <view class="vk-editor__presets">
                <view
                  v-for="presetItem in disambiguationList"
                  :key="presetItem.id"
                  class="vk-editor__preset"
                  :class="{ 'vk-editor__preset--on': isPresetActive(presetItem.components) }"
                  @tap="applyDisambiguation(presetItem.components)"
                >
                  <text class="vk-editor__preset-title">{{ presetItem.title }}</text>
                  <text v-if="presetItem.subtitle" class="vk-editor__preset-sub">
                    {{ presetItem.subtitle }}
                  </text>
                </view>
              </view>

              <!-- 专业病种多选默认折叠，真正需要细分时再展开 -->
              <text class="vk-editor__adv-toggle" @tap="advancedComponentsOpen = !advancedComponentsOpen">
                {{ advancedComponentsOpen ? '收起详细病种勾选' : '都不像？自己按具体疫苗成分勾选 ›' }}
              </text>
              <view v-if="advancedComponentsOpen" class="vk-editor__chips">
                <text
                  v-for="option in componentChoices"
                  :key="option.value"
                  class="vk-editor__chip"
                  :class="{ 'vk-editor__chip--on': components.indexOf(option.value) >= 0 }"
                  @tap="toggleComponent(option.value)"
                >{{ option.label }}</text>
              </view>
            </view>
          </view>

          <view class="vk-editor__block">
            <text class="vk-editor__label">什么时候打的</text>
            <picker mode="date" :value="date || maxDate" :end="maxDate" @change="onDateChange">
              <view class="vk-editor__field">
                <text :class="{ 'vk-editor__date--empty': !date }">
                  {{ date || '点这里选接种日期' }}
                </text>
              </view>
            </picker>
            <view v-if="!record" class="vk-editor__date-shortcuts">
              <text class="vk-editor__date-pill" @tap="setToday">今天</text>
              <text class="vk-editor__date-pill" @tap="setYesterday">昨天</text>
            </view>
          </view>

          <!-- 疫苗本/贴纸照片（选填，让手动记一针也能留原件） -->
          <view class="vk-editor__block">
            <text class="vk-editor__label">疫苗贴纸 / 疫苗本照片（选填）</text>
            <view class="vk-editor__photos">
              <view v-for="(url, index) in recordPhotos" :key="url" class="vk-editor__photo">
                <image
                  class="vk-editor__photo-img"
                  :src="url"
                  mode="aspectFill"
                  @tap="previewPhotos(recordPhotos, index)"
                />
                <text class="vk-editor__photo-del" @tap.stop="removePhoto('record', index)">×</text>
              </view>
              <view
                v-if="recordPhotos.length < MAX_REPORT_PHOTOS"
                class="vk-editor__photo-add"
                @tap="pickPhoto('record')"
              >
                <text class="vk-editor__photo-add-text">＋</text>
              </view>
            </view>
            <text v-if="uploadingPhoto" class="vk-editor__hint">正在上传…</text>
          </view>

          <!-- 备注（选填：医院名、接种后反应等，查看/编辑已有记录也能看到） -->
          <view class="vk-editor__block">
            <text class="vk-editor__label">备注（选填）</text>
            <view class="vk-editor__field">
              <input
                class="vk-editor__input"
                :value="notes"
                placeholder="可记医院名、接种反应等（选填）"
                placeholder-class="vk-editor__ph"
                @input="onNotesInput"
              />
            </view>
          </view>
        </template>

        <!-- ② 抗体检测模式 -->
        <template v-else>
          <text v-if="result === 'UNKNOWN'" class="vk-editor__hint vk-editor__hint--block">
            报告上没有写合格与否的结论 —— 是否合格请以兽医的判读为准。
          </text>
          <text v-if="preset" class="vk-editor__hint vk-editor__hint--block">
            下面这些是照报告填好的，请核对一下；哪里不对直接改。
            <template v-if="pendingPages > 0">
              （这份报告还有 {{ pendingPages }} 页，存好这条会接着来）
            </template>
          </text>

          <view class="vk-editor__block">
            <text class="vk-editor__label">什么时候检的</text>
            <picker mode="date" :value="date || maxDate" :end="maxDate" @change="onDateChange">
              <view class="vk-editor__field">
                <text :class="{ 'vk-editor__date--empty': !date }">{{ date || '点这里选日期' }}</text>
              </view>
            </picker>
          </view>

          <view class="vk-editor__block">
            <text class="vk-editor__label">检了什么</text>
            <view class="vk-editor__chips">
              <text
                v-for="option in targetOptions"
                :key="option.value"
                class="vk-editor__chip"
                :class="{ 'vk-editor__chip--on': target === option.value }"
                @tap="pickTarget(option.value)"
              >{{ option.label }}</text>
            </view>
          </view>

          <view class="vk-editor__block">
            <text class="vk-editor__label">报告照片</text>
            <view class="vk-editor__photos">
              <view v-for="(url, index) in reportPhotos" :key="url" class="vk-editor__photo">
                <image
                  class="vk-editor__photo-img"
                  :src="url"
                  mode="aspectFill"
                  @tap="previewPhotos(reportPhotos, index)"
                />
                <text class="vk-editor__photo-del" @tap.stop="removePhoto('antibody', index)">×</text>
              </view>
              <view
                v-if="reportPhotos.length < MAX_REPORT_PHOTOS"
                class="vk-editor__photo-add"
                @tap="pickPhoto('antibody')"
              >
                <text class="vk-editor__photo-add-text">＋</text>
              </view>
            </view>
            <text v-if="uploadingPhoto" class="vk-editor__hint">正在上传…</text>
            <text v-else-if="reportPhotos.length === 0" class="vk-editor__hint">
              点上面的 ＋ 传报告照片（选填）
            </text>
          </view>

          <view class="vk-editor__block">
            <text class="vk-editor__label">报告写的是</text>
            <view class="vk-editor__options">
              <view
                v-for="option in resultOptions"
                :key="option.value"
                class="vk-editor__option-row"
                @tap="pickResult(option.value)"
              >
                <view class="vk-editor__radio" :class="{ 'vk-editor__radio--on': result === option.value }" />
                <text class="vk-editor__option-name">{{ option.label }}</text>
              </view>
            </view>
            <text v-if="antibodyHint" class="vk-editor__hint">{{ antibodyHint }}</text>
          </view>

          <!-- 报告上的滴度数值与单位（选填；识别结果自动带入，原样留档不设合格线） -->
          <view class="vk-editor__block">
            <text class="vk-editor__label">报告数值与单位（选填，照抄报告即可）</text>
            <view class="vk-editor__pair">
              <view class="vk-editor__field vk-editor__field--half">
                <input
                  class="vk-editor__input"
                  :value="antibodyValue"
                  placeholder="如 S5 / 1:128 / 2.4"
                  placeholder-class="vk-editor__ph"
                  @input="onAntibodyValueInput"
                />
              </view>
              <view class="vk-editor__field vk-editor__field--half">
                <input
                  class="vk-editor__input"
                  :value="antibodyUnit"
                  placeholder="单位（如 IU/mL）"
                  placeholder-class="vk-editor__ph"
                  @input="onAntibodyUnitInput"
                />
              </view>
            </view>
          </view>
        </template>

        <text v-if="errorText" class="vk-editor__error">{{ errorText }}</text>
      </scroll-view>

      <view class="vk-editor__acts">
        <text v-if="canRemove" class="vk-editor__btn vk-editor__btn--danger" @tap="onRemove">删除</text>
        <text
          v-else-if="isRecordMode && !record"
          class="vk-editor__btn vk-editor__btn--ghost"
          @tap="onSaveAndContinue"
        >保存并再记一针</text>
        <text v-else class="vk-editor__btn vk-editor__btn--ghost" @tap="onCancel">取消</text>
        <text
          class="vk-editor__btn vk-editor__btn--primary"
          :class="{ 'vk-editor__btn--disabled': saving }"
          @tap="onSave"
        >{{ saving ? '保存中…' : '保存' }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type {
  AntibodyResult,
  AntibodyTarget,
  AntibodyTest,
  AntibodyTestPayload,
  VaccineCatalogProduct,
  VaccineDisambiguationPreset,
  VaccineRecord,
  VaccineRecordPayload,
} from '../../domain/vaccine/types'
import {
  ANTIBODY_RESULT_OPTIONS,
  ANTIBODY_TARGET_OPTIONS,
  VACCINE_DISAMBIGUATION_FALLBACK,
  componentLabelOf,
  componentOptionsOf,
  filterCatalogProducts,
  findCatalogProduct,
  isGenericComboAlias,
  normalizeProductName,
  productComponentLabels,
  type VaccineComponentOption,
} from '../../domain/vaccine/catalog'
import { todayDateText } from '../../utils/date'
import { uploadHealthImage } from '../../utils/api'

const props = withDefaults(defineProps<{
  visible: boolean
  heading?: string
  mode?: 'record' | 'antibody'
  record?: VaccineRecord | null
  test?: AntibodyTest | null
  products?: VaccineCatalogProduct[]
  componentOptions?: VaccineComponentOption[]
  disambiguationPresets?: VaccineDisambiguationPreset[]
  presetComponents?: string[]
  presetName?: string
  presetDate?: string
  /** 保留识别出来的疫苗本照片（修复补全/手补漏条不再丢原件） */
  presetAttachments?: string[]
  /** 从「记录这一针」进来时展示的高频快捷选项（不再默认代填八联） */
  quickProducts?: string[]
  /** 可与钩端合打的产品名单（用于在紧凑胶囊上清晰区分普通苗与合打苗） */
  comboProducts?: string[]
  /** 补记老针模式：日期默认留空避免误记为今天 + 支持保存并再记一针 */
  backfillMode?: boolean
  /** 父组件在确认保存成功后递增，触发连续补记表单安全重置（保存失败时不清空） */
  resetNonce?: number
  preset?: {
    testedAt: string
    target: 'CORE' | 'RABIES'
    result: 'PASS' | 'FAIL' | 'UNKNOWN'
    value: string
    unit: string
    attachments: string[]
    pendingPages?: number
  } | null
  saving?: boolean
}>(), {
  mode: 'record',
  record: null,
  test: null,
  products: () => [],
  componentOptions: () => [],
  disambiguationPresets: () => [],
  presetComponents: () => [],
  presetName: '',
  presetDate: '',
  presetAttachments: () => [],
  quickProducts: () => [],
  comboProducts: () => [],
  backfillMode: false,
  resetNonce: 0,
  preset: null,
  saving: false,
})

const emit = defineEmits<{
  (event: 'save-record', payload: VaccineRecordPayload, recordId: string, options?: { keepOpen?: boolean }): void
  (event: 'save-test', payload: AntibodyTestPayload, testId: string): void
  (event: 'remove', id: string): void
  (event: 'cancel'): void
}>()

const activeMode = ref<'record' | 'antibody'>('record')
const name = ref('')
const date = ref('')
const components = ref<string[]>([])
const notes = ref('')
const pickerOpen = ref(false)
const keyword = ref('')
const errorText = ref('')
const advancedComponentsOpen = ref(false)
const target = ref<AntibodyTarget>('CORE')
const result = ref<AntibodyResult>('UNKNOWN')
const antibodyValue = ref('')
const antibodyUnit = ref('')
const reportPhotos = ref<string[]>([])
const recordPhotos = ref<string[]>([])
const uploadingPhoto = ref(false)

const DEFAULT_MANUAL_QUICK_PRODUCTS = [
  '卫佳伍',
  '卫佳捌',
  '宠必威优免康',
  '瑞比克',
  '宠必威锐必威',
]

const MAX_REPORT_PHOTOS = 6

const isRecordMode = computed(() => activeMode.value !== 'antibody')
const canSwitchMode = computed(() => !props.record && !props.test && !props.preset)

const currentHeading = computed(() => {
  if (!isRecordMode.value) return props.test ? '改这次抗体检测' : '记一次抗体检测'
  if (props.record) return '改一条接种记录'
  return props.heading || '记一条接种记录'
})

const maxDate = computed(() => todayDateText())
const canRemove = computed(() => Boolean(props.record?.id || props.test?.id))

const componentChoices = computed(() => componentOptionsOf(props.componentOptions))
const targetOptions = computed(() => ANTIBODY_TARGET_OPTIONS)
const resultOptions = computed(() => ANTIBODY_RESULT_OPTIONS)
const disambiguationList = computed(() =>
  props.disambiguationPresets && props.disambiguationPresets.length > 0
    ? props.disambiguationPresets
    : VACCINE_DISAMBIGUATION_FALLBACK,
)

const productHint = computed(() => {
  const labels = productComponentLabels(props.products || [], name.value, props.componentOptions)
  return labels.join('、')
})

const isAliasInput = computed(() => isGenericComboAlias(name.value))

/** 快捷点选列表：优先展示计划推荐产品；空录入/补记时展示常见高频苗，单行紧凑气泡 1 秒点选 */
const quickPickChoices = computed(() => {
  const specified = (props.quickProducts || []).filter(Boolean)
  const comboSet = new Set((props.comboProducts || []).filter(Boolean))
  const fallbackNames =
    specified.length > 0
      ? specified
      : (props.products || [])
          .filter((p) => p.popular && p.recommendable !== false)
          .map((p) => p.name)
  const names =
    fallbackNames.length > 0 ? fallbackNames : DEFAULT_MANUAL_QUICK_PRODUCTS
  const seen = new Set<string>()
  const out: { name: string; shortTag: string; isCombo: boolean }[] = []
  for (const raw of names) {
    if (seen.has(raw)) continue
    seen.add(raw)
    const isCombo = comboSet.has(raw)
    const found = findCatalogProduct(props.products || [], raw)
    const shortTag = isCombo
      ? '含钩端合打'
      : comboSet.size > 0 && found?.categoryGroup === 'combo'
        ? '仅核心'
        : ''
    out.push({
      name: raw,
      shortTag,
      isCombo,
    })
  }
  return out.slice(0, 6)
})

function isQuickSelected(productName: string): boolean {
  return normalizeProductName(name.value) === normalizeProductName(productName)
}

/** 分组产品列表：高频进口苗置顶，其后按联苗/狂犬/钩端/其他分组 */
const groupedProducts = computed(() => {
  const list = filterCatalogProducts(props.products || [], keyword.value)
  if (list.length === 0) return []
  if (keyword.value.trim()) {
    return [{ key: 'search', label: '搜索结果', items: list }]
  }
  const popular = list.filter((p) => p.popular && p.recommendable !== false)
  const popularNames = new Set(popular.map((p) => p.name))
  const rest = list.filter((p) => !popularNames.has(p.name))
  const groups: { key: string; label: string; items: VaccineCatalogProduct[] }[] = []
  if (popular.length > 0) groups.push({ key: 'popular', label: '最常见进口苗', items: popular })
  const combos = rest.filter((p) => p.categoryGroup === 'combo' && p.recommendable !== false)
  const rabies = rest.filter((p) => p.categoryGroup === 'rabies' && p.recommendable !== false)
  const lepto = rest.filter((p) => p.categoryGroup === 'lepto' && p.recommendable !== false)
  const others = rest.filter(
    (p) =>
      p.recommendable === false ||
      (p.categoryGroup !== 'combo' && p.categoryGroup !== 'rabies' && p.categoryGroup !== 'lepto'),
  )
  if (combos.length > 0) groups.push({ key: 'combo', label: '其他进口联苗', items: combos })
  if (rabies.length > 0) groups.push({ key: 'rabies', label: '狂犬疫苗', items: rabies })
  if (lepto.length > 0) groups.push({ key: 'lepto', label: '钩端疫苗', items: lepto })
  if (others.length > 0) groups.push({ key: 'other', label: '国产及其他疫苗', items: others })
  return groups.length > 0 ? groups : [{ key: 'all', label: '全部常见疫苗', items: list }]
})

const showComponents = computed(() => {
  const text = name.value.trim()
  if (!text) return false
  return !findCatalogProduct(props.products || [], text)
})

const pendingPages = computed(() => Number(props.preset?.pendingPages || 0))

const antibodyHint = computed(() => {
  if (target.value === 'CORE') {
    return '结果以兽医判读为准。20 周龄之前做的、或打完上一针不满 4 周的报告，可能用不上，问一下兽医。'
  }
  if (target.value === 'RABIES') {
    return '狂犬的抗体检测只作记录（出行 / 出入境常用），不影响免疫计划。'
  }
  return ''
})

function resetForOpen() {
  errorText.value = ''
  pickerOpen.value = false
  keyword.value = ''
  advancedComponentsOpen.value = false
  activeMode.value = props.mode === 'antibody' ? 'antibody' : 'record'

  if (activeMode.value === 'antibody') {
    const test = props.test
    const preset = props.preset
    date.value =
      String(test?.testedAt || '').slice(0, 10) ||
      String(preset?.testedAt || '').slice(0, 10) ||
      todayDateText()
    reportPhotos.value =
      test && Array.isArray(test.attachments)
        ? test.attachments.map(String)
        : (preset?.attachments || []).map(String)
    target.value =
      test && Array.isArray(test.targets) && test.targets.length > 0
        ? test.targets[0]
        : (preset?.target || 'CORE')
    result.value = test?.result || preset?.result || 'UNKNOWN'
    antibodyValue.value = String(test?.value ?? preset?.value ?? '')
    antibodyUnit.value = String(test?.unit ?? preset?.unit ?? '')
    return
  }

  const record = props.record
  name.value = String(record?.vaccineName || props.presetName || '')
  date.value =
    String(record?.vaccinationDate || '').slice(0, 10) ||
    String(props.presetDate || '').slice(0, 10) ||
    (props.backfillMode ? '' : todayDateText())
  components.value =
    record && Array.isArray(record.components)
      ? [...record.components]
      : [...(props.presetComponents || [])]
  notes.value = String(record?.notes || '')
  recordPhotos.value =
    record && Array.isArray(record.attachments)
      ? record.attachments.map(String)
      : [...(props.presetAttachments || [])]
}

watch(
  () =>
    [
      props.visible,
      props.record,
      props.test,
      props.mode,
      props.presetName,
      props.presetDate,
      props.preset,
      props.backfillMode,
    ] as const,
  () => {
    if (!props.visible) return
    resetForOpen()
  },
  { immediate: true },
)

// 连续补记只有在父组件确认保存成功后递增 resetNonce 才清空表单与照片（保存失败保留现场不丢字）
watch(
  () => props.resetNonce,
  (next, prev) => {
    if (!props.visible || !next || next === prev) return
    name.value = ''
    date.value = ''
    components.value = []
    notes.value = ''
    recordPhotos.value = []
    pickerOpen.value = false
    keyword.value = ''
    advancedComponentsOpen.value = false
    errorText.value = ''
  },
)

function switchMode(nextMode: 'record' | 'antibody') {
  if (activeMode.value === nextMode) return
  activeMode.value = nextMode
  errorText.value = ''
  if (nextMode === 'antibody' && !date.value) {
    date.value = todayDateText()
  }
}

function onNameInput(event: any) {
  name.value = String(event?.detail?.value || '')
  errorText.value = ''
}

function onNotesInput(event: any) {
  notes.value = String(event?.detail?.value || '')
}

function onAntibodyValueInput(event: any) {
  antibodyValue.value = String(event?.detail?.value || '')
}

function onAntibodyUnitInput(event: any) {
  antibodyUnit.value = String(event?.detail?.value || '')
}

function onKeywordInput(event: any) {
  keyword.value = String(event?.detail?.value || '')
}

function togglePicker() {
  pickerOpen.value = !pickerOpen.value
}

function pickProduct(productName: string) {
  name.value = productName
  pickerOpen.value = false
  keyword.value = ''
  errorText.value = ''
}

function applyDisambiguation(list: string[]) {
  components.value = [...list]
  errorText.value = ''
}

function isPresetActive(list: string[]): boolean {
  if (components.value.length !== list.length) return false
  return list.every((item) => components.value.includes(item))
}

function productComponentsText(product: VaccineCatalogProduct): string {
  const labels = (product.components || []).map((item) => componentLabelOf(props.componentOptions, item))
  return labels.length > 0 ? `含 ${labels.join('、')}` : ''
}

function toggleComponent(value: string) {
  const list = [...components.value]
  const at = list.indexOf(value)
  if (at >= 0) list.splice(at, 1)
  else list.push(value)
  components.value = list
  errorText.value = ''
}

function onDateChange(event: any) {
  date.value = String(event?.detail?.value || '')
  errorText.value = ''
}

function setToday() {
  date.value = todayDateText()
  errorText.value = ''
}

function setYesterday() {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  const pad = (n: number) => String(n).padStart(2, '0')
  date.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  errorText.value = ''
}

function pickTarget(value: AntibodyTarget) {
  target.value = value
  errorText.value = ''
}

function pickResult(value: AntibodyResult) {
  result.value = value
  errorText.value = ''
}

function previewPhotos(list: string[], index: number) {
  if (list.length === 0) return
  uni.previewImage({ urls: [...list], current: list[index] })
}

function removePhoto(kind: 'record' | 'antibody', index: number) {
  if (kind === 'record') {
    recordPhotos.value = recordPhotos.value.filter((_, at) => at !== index)
  } else {
    reportPhotos.value = reportPhotos.value.filter((_, at) => at !== index)
  }
}

async function pickPhoto(kind: 'record' | 'antibody') {
  if (uploadingPhoto.value) return
  const targetList = kind === 'record' ? recordPhotos : reportPhotos
  if (targetList.value.length >= MAX_REPORT_PHOTOS) {
    uni.showToast({ title: `最多 ${MAX_REPORT_PHOTOS} 张`, icon: 'none' })
    return
  }
  try {
    const picked = await new Promise<string[]>((resolve, reject) => {
      uni.chooseMedia({
        count: Math.max(1, MAX_REPORT_PHOTOS - targetList.value.length),
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        success: (res: any) =>
          resolve((res?.tempFiles || []).map((item: any) => String(item.tempFilePath))),
        fail: (error: any) => reject(error),
      })
    })
    if (picked.length === 0) return
    uploadingPhoto.value = true
    const urls: string[] = []
    for (const filePath of picked) {
      const uploaded = await uploadHealthImage(filePath)
      if (uploaded?.url) urls.push(uploaded.url)
    }
    targetList.value = [...targetList.value, ...urls]
  } catch (error: any) {
    if (error?.errMsg && String(error.errMsg).indexOf('cancel') >= 0) return
    uni.showToast({ title: '照片没传上，再试一次', icon: 'none' })
  } finally {
    uploadingPhoto.value = false
  }
}

function futureDate(dateText: string): boolean {
  return dateText > todayDateText()
}

function buildRecordPayload(): VaccineRecordPayload | null {
  if (!date.value) {
    errorText.value = '选一下接种日期'
    return null
  }
  if (futureDate(date.value)) {
    errorText.value = '日期不能填将来的日子'
    return null
  }
  const trimmed = name.value.trim()
  if (!trimmed) {
    errorText.value = '写一下打了什么疫苗，比如"六联"'
    return null
  }
  if (showComponents.value && components.value.length === 0) {
    errorText.value = '先在上方点选一下它属于哪一种疫苗，再保存。'
    return null
  }
  const payload: VaccineRecordPayload = {
    vaccineName: trimmed,
    vaccinationDate: date.value,
    productVerified: true,
  }
  if (components.value.length > 0) payload.components = [...components.value]
  const trimmedNotes = notes.value.trim()
  if (trimmedNotes) payload.notes = trimmedNotes
  else if (props.record?.id) payload.notes = ''
  if (recordPhotos.value.length > 0) payload.attachments = [...recordPhotos.value]
  return payload
}

function onSave() {
  if (props.saving) return
  if (uploadingPhoto.value) {
    errorText.value = '照片还在上传，请稍等一下再保存'
    return
  }
  if (!date.value) {
    errorText.value = isRecordMode.value ? '选一下接种日期' : '选一下检测日期'
    return
  }
  if (futureDate(date.value)) {
    errorText.value = '日期不能填将来的日子'
    return
  }
  if (!isRecordMode.value) {
    const trimmedVal = antibodyValue.value.trim()
    const trimmedUnit = antibodyUnit.value.trim()
    const payload: AntibodyTestPayload = {
      testedAt: date.value,
      targets: [target.value],
      result: result.value,
      ...(trimmedVal ? { value: trimmedVal } : props.test?.id ? { value: '' } : {}),
      ...(trimmedUnit ? { unit: trimmedUnit } : props.test?.id ? { unit: '' } : {}),
      ...(reportPhotos.value.length > 0 ? { attachments: [...reportPhotos.value] } : {}),
    }
    emit('save-test', payload, String(props.test?.id || ''))
    return
  }

  const payload = buildRecordPayload()
  if (!payload) return
  emit('save-record', payload, String(props.record?.id || ''), { keepOpen: false })
}

function onSaveAndContinue() {
  if (props.saving) return
  if (uploadingPhoto.value) {
    errorText.value = '照片还在上传，请稍等一下再保存'
    return
  }
  const payload = buildRecordPayload()
  if (!payload) return
  // 不提前清空：等父组件确认保存成功后通过 resetNonce 一起清空文字与照片，保存失败不丢用户输入
  emit('save-record', payload, '', { keepOpen: true })
}

function onRemove() {
  const id = String(props.record?.id || props.test?.id || '')
  if (!id) return
  emit('remove', id)
}

function onCancel() {
  emit('cancel')
}
</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';

.vk-editor-mask {
  position: fixed;
  inset: 0;
  z-index: 960;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-editor-sheet {
  width: 100%;
  max-height: 88vh;
  background: $vk-card-bg;
  border-radius: 32rpx 32rpx 0 0;
  padding: 26rpx 26rpx calc(24rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}

.vk-editor__head {
  display: flex;
  align-items: center;
  margin-bottom: 16rpx;
}

.vk-editor__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-editor__close {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-editor__tabs {
  display: flex;
  gap: 10rpx;
  padding: 6rpx;
  border-radius: 18rpx;
  background: $vk-page-bg;
  margin-bottom: 18rpx;
}

.vk-editor__tab {
  flex: 1;
  text-align: center;
  height: 60rpx;
  line-height: 60rpx;
  border-radius: 14rpx;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
}

.vk-editor__tab--on {
  background: $vk-card-bg;
  color: $vk-brand;
}

.vk-editor__scroll {
  max-height: 64vh;
}

.vk-editor__block {
  margin-bottom: 20rpx;
}

.vk-editor__pair {
  display: flex;
  gap: 12rpx;
}

.vk-editor__field--half {
  flex: 1;
  min-width: 0;
}

.vk-editor__label {
  display: block;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-strong;
  margin-bottom: 10rpx;
}

.vk-editor__quick-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.vk-editor__quick-pill {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 10rpx 20rpx;
  border-radius: $vk-chip-radius;
  background: $vk-chip-soft-bg;
  border: 1px solid $vk-chip-soft-border;
}

.vk-editor__quick-pill--combo {
  border-color: $vk-tip-border;
  background: $vk-tip-bg;
}

.vk-editor__quick-pill--on {
  background: $vk-due-bg;
  border-color: $vk-brand;
}

.vk-editor__quick-name {
  font-size: $vk-font-sub;
  font-weight: 700;
  color: $vk-text;
}

.vk-editor__quick-sub {
  font-size: $vk-font-badge;
  color: $vk-brand;
  font-weight: 600;
}

.vk-editor__field {
  display: flex;
  align-items: center;
  gap: 12rpx;
  border: 1px solid $vk-field-border;
  border-radius: 18rpx;
  padding: 16rpx 18rpx;
  background: $vk-white;
  font-size: $vk-font-body;
  color: $vk-text;
}

.vk-editor__input {
  flex: 1;
  min-width: 0;
  font-size: $vk-font-body;
  color: $vk-text;
}

.vk-editor__ph,
.vk-editor__date--empty {
  color: $vk-placeholder;
}

.vk-editor__pick {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-brand;
}

.vk-editor__hint {
  display: block;
  margin-top: 8rpx;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  line-height: 1.5;
}

.vk-editor__hint--block {
  margin: 0 0 14rpx;
  padding: 12rpx 16rpx;
  border-radius: 16rpx;
  background: $vk-amber-bg;
  border: 1px solid $vk-amber-border;
  color: $vk-amber-fg;
}

.vk-editor__picker {
  margin-top: 12rpx;
  border: 1px solid $vk-card-border;
  border-radius: 20rpx;
  padding: 14rpx;
  background: $vk-page-bg;
}

.vk-editor__search {
  background: $vk-white;
  border: 1px solid $vk-field-border;
  border-radius: 14rpx;
  padding: 12rpx 16rpx;
  font-size: $vk-font-sub;
  margin-bottom: 10rpx;
}

.vk-editor__list {
  max-height: 360rpx;
}

.vk-editor__group {
  margin-bottom: 12rpx;
}

.vk-editor__group-title {
  display: block;
  font-size: $vk-font-badge;
  font-weight: 700;
  color: $vk-text-faint;
  padding: 6rpx 4rpx;
}

.vk-editor__option {
  padding: 14rpx 14rpx;
  background: $vk-white;
  border-radius: 14rpx;
  margin-bottom: 8rpx;
}

.vk-editor__option-head {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.vk-editor__option-name {
  font-size: $vk-font-body;
  font-weight: 600;
  color: $vk-text;
}

.vk-editor__option-hot {
  @include vk-badge($vk-due-bg, $vk-due-fg);
  padding: 2rpx 10rpx;
}

.vk-editor__option-sub {
  display: block;
  margin-top: 4rpx;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
}

.vk-editor__empty {
  display: block;
  text-align: center;
  padding: 20rpx 10rpx;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-editor__components {
  margin-top: 16rpx;
  padding: 16rpx;
  border-radius: 20rpx;
  background: $vk-amber-bg;
  border: 1px solid $vk-amber-border;
}

.vk-editor__presets {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-top: 10rpx;
}

.vk-editor__preset {
  padding: 14rpx 16rpx;
  border-radius: 16rpx;
  background: $vk-white;
  border: 1px solid $vk-field-border;
}

.vk-editor__preset--on {
  border-color: $vk-brand;
  background: $vk-due-bg;
}

.vk-editor__preset-title {
  display: block;
  font-size: $vk-font-body;
  font-weight: 700;
  color: $vk-text;
}

.vk-editor__preset-sub {
  display: block;
  margin-top: 4rpx;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
}

.vk-editor__adv-toggle {
  display: block;
  margin-top: 14rpx;
  font-size: $vk-font-badge;
  font-weight: 600;
  color: $vk-brand;
}

.vk-editor__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 10rpx;
}

.vk-editor__chip {
  padding: 10rpx 20rpx;
  border-radius: $vk-chip-radius;
  border: 1px solid $vk-field-border;
  background: $vk-white;
  font-size: $vk-font-sub;
  color: $vk-text-body;
}

.vk-editor__chip--on {
  background: $vk-due-bg;
  border-color: $vk-brand;
  color: $vk-brand;
  font-weight: 600;
}

.vk-editor__date-shortcuts {
  display: flex;
  gap: 12rpx;
  margin-top: 10rpx;
}

.vk-editor__date-pill {
  padding: 6rpx 18rpx;
  border-radius: $vk-chip-radius;
  background: $vk-chip-soft-bg;
  border: 1px solid $vk-chip-soft-border;
  font-size: $vk-font-badge;
  color: $vk-text-body;
}

.vk-editor__photos {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
  margin-top: 10rpx;
}

.vk-editor__photo {
  position: relative;
  width: 132rpx;
  height: 132rpx;
}

.vk-editor__photo-img {
  width: 100%;
  height: 100%;
  border-radius: 16rpx;
  background: $vk-page-bg;
}

.vk-editor__photo-del {
  position: absolute;
  top: -10rpx;
  right: -10rpx;
  width: 38rpx;
  height: 38rpx;
  line-height: 36rpx;
  text-align: center;
  border-radius: 50%;
  background: $vk-danger;
  color: $vk-white;
  font-size: $vk-font-sub;
  font-weight: 700;
}

.vk-editor__photo-add {
  width: 132rpx;
  height: 132rpx;
  border-radius: 16rpx;
  border: 1px dashed $vk-field-border;
  background: $vk-page-bg;
  display: flex;
  align-items: center;
  justify-content: center;
}

.vk-editor__photo-add-text {
  font-size: 40rpx;
  color: $vk-text-faint;
}

.vk-editor__options {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.vk-editor__option-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 16rpx;
  border: 1px solid $vk-field-border;
  background: $vk-white;
}

.vk-editor__radio {
  width: 30rpx;
  height: 30rpx;
  border-radius: 50%;
  border: 2px solid $vk-radio-border;
}

.vk-editor__radio--on {
  border-color: $vk-brand;
  background: $vk-brand;
}

.vk-editor__error {
  display: block;
  margin: 6rpx 0 12rpx;
  font-size: $vk-font-sub;
  color: $vk-danger;
  line-height: 1.5;
}

.vk-editor__acts {
  display: flex;
  gap: 14rpx;
  margin-top: 16rpx;
  padding-top: 12rpx;
  border-top: 1px solid $vk-line;
}

.vk-editor__btn {
  flex: 1;
  text-align: center;
  height: 76rpx;
  line-height: 76rpx;
  border-radius: 20rpx;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-editor__btn--ghost {
  background: $vk-ghost-bg;
  color: $vk-ghost-fg;
}

.vk-editor__btn--primary {
  background: $vk-brand;
  color: $vk-white;
}

.vk-editor__btn--danger {
  flex: 0 0 140rpx;
  background: $vk-over-bg;
  color: $vk-danger;
}

.vk-editor__btn--disabled {
  opacity: 0.6;
}
</style>
