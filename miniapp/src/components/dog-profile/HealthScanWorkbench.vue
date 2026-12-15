<template>
  <view
    v-if="visible"
    class="wb-mask"
    @tap="onCancelTap"
    @touchmove.stop.prevent=""
  >
    <view
      class="wb-sheet"
      :class="targetType === 'CHECKUP_REPORT' ? 'wb-sheet--checkup' : 'wb-sheet--medical'"
      @tap.stop=""
    >
      <!-- 顶栏：极简标题 + 原图(N) + 关闭 -->
      <view class="wb-head">
        <text class="wb-head__title">核对识别结果</text>
        <view class="wb-head__actions">
          <view
            v-if="pageOutcomes.length > 0"
            class="wb-orig-pill"
            @tap="originalsOpen = !originalsOpen"
          >
            <text class="wb-orig-pill__text">原图({{ pageOutcomes.length }}) {{ originalsOpen ? '▴' : '▾' }}</text>
          </view>
          <text class="wb-head__close" @tap="onCancelTap">×</text>
        </view>
      </view>

      <!-- 顶部极简分类切换：看病 | 体检 -->
      <view class="wb-seg-wrap">
        <view class="wb-seg">
          <view
            class="wb-seg__item"
            :class="{ 'wb-seg__item--on': targetType === 'MEDICAL_RECORD' }"
            @tap="selectTargetType('MEDICAL_RECORD')"
          >
            <text>看病</text>
          </view>
          <view
            class="wb-seg__item"
            :class="{ 'wb-seg__item--on wb-seg__item--checkup': targetType === 'CHECKUP_REPORT' }"
            @tap="selectTargetType('CHECKUP_REPORT')"
          >
            <text>体检</text>
          </view>
        </view>
      </view>

      <scroll-view
        scroll-y
        class="wb-scroll"
        :style="keyboardPaddingStyle"
      >
        <!-- 收起的原图抽屉 -->
        <view v-if="originalsOpen && pageOutcomes.length > 0" class="wb-originals">
          <view class="wb-orig-grid">
            <view
              v-for="page in pageOutcomes"
              :key="`orig-${page.index}`"
              class="wb-orig-item"
              :class="`wb-orig-item--${page.status}`"
              @tap="previewPage(page)"
            >
              <image v-if="page.path" class="wb-orig-thumb" :src="page.path" mode="aspectFill" />
              <view v-else class="wb-orig-doc">
                <text class="wb-orig-doc__name">{{ page.fileName || '文档' }}</text>
              </view>
              <text class="wb-orig-idx">第{{ page.index }}份</text>
            </view>
          </view>
          <view v-if="flatPageWarnings.length > 0" class="wb-orig-warnings">
            <text
              v-for="(w, wi) in flatPageWarnings"
              :key="`pw-${wi}`"
              class="wb-orig-warn"
              @tap="previewPageByPath(w.path)"
            >第 {{ w.index }} 份：{{ w.text }}</text>
          </view>
        </view>

        <!-- 跨页冲突 / 宠物名不符 / 补传失败提示 -->
        <view v-if="topWarnings.length > 0" class="wb-alert-box" @tap="originalsOpen = true">
          <text
            v-for="(msg, idx) in topWarnings"
            :key="`tw-${idx}`"
            class="wb-alert-text"
          >{{ msg }}</text>
        </view>

        <!-- 核心字段 -->
        <view class="wb-section">
          <view class="wb-field-row">
            <view class="wb-field wb-field--half">
              <text class="wb-label">{{ targetType === 'CHECKUP_REPORT' ? '体检日期' : '就诊日期' }}</text>
              <picker mode="date" :disabled="saving" :value="draftDate" @change="onDateChange">
                <view class="wb-picker">
                  <text :class="draftDate ? 'wb-value' : 'wb-ph'">{{ draftDate || '选择日期' }}</text>
                  <text class="wb-arrow">›</text>
                </view>
              </picker>
            </view>

            <view class="wb-field wb-field--half">
              <text class="wb-label">{{ targetType === 'CHECKUP_REPORT' ? '体检医院' : '就诊医院' }}</text>
              <input
                class="wb-input"
                type="text"
                :cursor-spacing="120"
                :disabled="saving"
                :value="form.hospitalName"
                placeholder="选填"
                @input="onTextInput('hospitalName', $event)"
              />
            </view>
          </view>

          <template v-if="targetType === 'MEDICAL_RECORD'">
            <view class="wb-field">
              <text class="wb-label">医生诊断</text>
              <textarea
                class="wb-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.diagnosis"
                placeholder="例如：急性肠胃炎"
                @input="onTextInput('diagnosis', $event)"
              />
            </view>

            <view class="wb-field">
              <text class="wb-label">症状</text>
              <textarea
                class="wb-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.chiefComplaint"
                placeholder="例如：呕吐、拉稀"
                @input="onTextInput('chiefComplaint', $event)"
              />
            </view>

            <view class="wb-field">
              <text class="wb-label">当前状态</text>
              <view class="wb-chips">
                <text
                  v-for="opt in statusOptions"
                  :key="opt.value"
                  class="wb-chip"
                  :class="form.status === opt.value ? `wb-chip--on-${opt.tone}` : ''"
                  @tap="setStatus(opt.value)"
                >{{ opt.label }}</text>
              </view>
            </view>

            <!-- 紧凑单行用药列表：药名 | 每日1/2/3次▾ | 天数▾ | × -->
            <view class="wb-field">
              <view class="wb-label-row">
                <text class="wb-label">用药</text>
                <text class="wb-inline-add" @tap="addMedRow">+ 加药</text>
              </view>
              <view v-if="medList.length > 0" class="wb-med-table">
                <view
                  v-for="(med, mIdx) in medList"
                  :key="`wb-med-${mIdx}`"
                  class="wb-med-row"
                >
                  <input
                    class="wb-med-name"
                    type="text"
                    :cursor-spacing="120"
                    :disabled="saving"
                    :value="med.name"
                    placeholder="药名"
                    @input="onMedNameInput(mIdx, $event)"
                  />
                  <picker
                    mode="selector"
                    :range="MED_FREQ_LABELS"
                    :value="medFreqIndex(med.freq)"
                    :disabled="saving"
                    @change="onMedFreqChange(mIdx, $event)"
                  >
                    <view class="wb-med-pill">
                      <text class="wb-med-pill__text">{{ medFreqLabel(med.freq) }}▾</text>
                    </view>
                  </picker>
                  <picker
                    mode="selector"
                    :range="MED_DAYS_LABELS"
                    :value="medDaysIndex(med.days)"
                    :disabled="saving"
                    @change="onMedDaysChange(mIdx, $event)"
                  >
                    <view class="wb-med-pill">
                      <text class="wb-med-pill__text">{{ medDaysLabel(med.days) }}▾</text>
                    </view>
                  </picker>
                  <text class="wb-row-del" @tap="removeMedRow(mIdx)">×</text>
                </view>
              </view>
            </view>

            <view class="wb-field">
              <view class="wb-label-row">
                <text class="wb-label">复诊日期</text>
                <text v-if="form.followUpDate" class="wb-clear" @tap="clearFollowUpDate">清空</text>
              </view>
              <picker mode="date" :disabled="saving" :value="form.followUpDate" @change="onFollowUpChange">
                <view class="wb-picker">
                  <text :class="form.followUpDate ? 'wb-value' : 'wb-ph'">{{ form.followUpDate || '选填' }}</text>
                  <text class="wb-arrow">›</text>
                </view>
              </picker>
            </view>

            <view class="wb-field">
              <text class="wb-label">医嘱</text>
              <textarea
                class="wb-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.treatment"
                placeholder="选填"
                @input="onTextInput('treatment', $event)"
              />
            </view>
          </template>

          <template v-else>
            <view class="wb-field">
              <text class="wb-label">检查结论</text>
              <textarea
                class="wb-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.findings"
                placeholder="例如：血常规正常，ALT 轻度偏高"
                @input="onTextInput('findings', $event)"
              />
            </view>

            <view class="wb-field">
              <text class="wb-label">医生建议</text>
              <textarea
                class="wb-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.recommendations"
                placeholder="选填"
                @input="onTextInput('recommendations', $event)"
              />
            </view>

            <view class="wb-field">
              <view class="wb-label-row">
                <text class="wb-label">复查日期</text>
                <text v-if="form.followUpDate" class="wb-clear" @tap="clearFollowUpDate">清空</text>
              </view>
              <picker mode="date" :disabled="saving" :value="form.followUpDate" @change="onFollowUpChange">
                <view class="wb-picker">
                  <text :class="form.followUpDate ? 'wb-value' : 'wb-ph'">{{ form.followUpDate || '选填' }}</text>
                  <text class="wb-arrow">›</text>
                </view>
              </picker>
            </view>
          </template>

          <view class="wb-field">
            <text class="wb-label">补充说明</text>
            <textarea
              class="wb-textarea"
              auto-height
              :cursor-spacing="120"
              :maxlength="-1"
              :disabled="saving"
              :value="form.notes"
              placeholder="选填"
              @input="onTextInput('notes', $event)"
            />
          </view>
        </view>

        <!-- 紧凑单行化验指标核对表：指标名 | 数值 | 单位 | 状态▾ | × -->
        <view v-if="labList.length > 0" class="wb-lab-section">
          <view class="wb-lab-head">
            <text class="wb-lab-title">化验指标（{{ labList.length }} 项）</text>
            <text class="wb-inline-add" @tap="addLabItem">+ 加一项</text>
          </view>

          <view v-if="attentionIndices.length > 0" class="wb-lab-table">
            <view
              v-for="itemIdx in attentionIndices"
              :key="`lab-att-${itemIdx}`"
              class="wb-lab-item"
              :class="labList[itemIdx].doubtReason ? 'wb-lab-item--doubt' : 'wb-lab-item--abn'"
            >
              <view class="wb-lab-line">
                <input
                  class="wb-lab-cell wb-lab-cell--name"
                  :cursor-spacing="120"
                  :value="labList[itemIdx].name"
                  placeholder="指标名"
                  @input="onLabInput(itemIdx, 'name', $event)"
                />
                <input
                  class="wb-lab-cell wb-lab-cell--val"
                  :cursor-spacing="120"
                  :value="labList[itemIdx].value"
                  placeholder="数值"
                  @input="onLabInput(itemIdx, 'value', $event)"
                />
                <input
                  class="wb-lab-cell wb-lab-cell--unit"
                  :cursor-spacing="120"
                  :value="labList[itemIdx].unit || ''"
                  placeholder="单位"
                  @input="onLabInput(itemIdx, 'unit', $event)"
                />
                <view class="wb-lab-flag" @tap="cycleLabFlag(itemIdx)">
                  <text :class="isAbnormalFlag(labList[itemIdx].flag) ? 'wb-lab-flag--alert' : 'wb-lab-flag--norm'">
                    {{ labList[itemIdx].flag || '正常' }}▾
                  </text>
                </view>
                <text class="wb-row-del" @tap="removeLabItem(itemIdx)">×</text>
              </view>
              <text v-if="labList[itemIdx].doubtReason" class="wb-lab-doubt">
                {{ labList[itemIdx].doubtReason }}
              </text>
            </view>
          </view>

          <view
            v-if="normalIndices.length > 0"
            class="wb-normal-toggle"
            @tap="normalExpanded = !normalExpanded"
          >
            <text class="wb-normal-toggle__text">
              {{ normalExpanded ? '收起正常指标 ▴' : `展开 ${normalIndices.length} 项正常指标 ▾` }}
            </text>
          </view>

          <view v-if="normalExpanded && normalIndices.length > 0" class="wb-lab-table">
            <view
              v-for="itemIdx in normalIndices"
              :key="`lab-norm-${itemIdx}`"
              class="wb-lab-item"
            >
              <view class="wb-lab-line">
                <input
                  class="wb-lab-cell wb-lab-cell--name"
                  :cursor-spacing="120"
                  :value="labList[itemIdx].name"
                  placeholder="指标名"
                  @input="onLabInput(itemIdx, 'name', $event)"
                />
                <input
                  class="wb-lab-cell wb-lab-cell--val"
                  :cursor-spacing="120"
                  :value="labList[itemIdx].value"
                  placeholder="数值"
                  @input="onLabInput(itemIdx, 'value', $event)"
                />
                <input
                  class="wb-lab-cell wb-lab-cell--unit"
                  :cursor-spacing="120"
                  :value="labList[itemIdx].unit || ''"
                  placeholder="单位"
                  @input="onLabInput(itemIdx, 'unit', $event)"
                />
                <view class="wb-lab-flag" @tap="cycleLabFlag(itemIdx)">
                  <text class="wb-lab-flag--norm">{{ labList[itemIdx].flag || '正常' }}▾</text>
                </view>
                <text class="wb-row-del" @tap="removeLabItem(itemIdx)">×</text>
              </view>
            </view>
          </view>
        </view>

        <text v-if="displayError" class="wb-error">{{ displayError }}</text>
      </scroll-view>

      <!-- 底部固定操作栏 -->
      <view class="wb-footer">
        <view
          v-if="sourceKind === 'scan'"
          class="wb-btn wb-btn--ghost"
          @tap="onAppendScanTap"
        >
          <text>+ 补传</text>
        </view>
        <view class="wb-btn wb-btn--cancel" @tap="onCancelTap">
          <text>放弃</text>
        </view>
        <view
          class="wb-btn wb-btn--save"
          :class="{ 'wb-btn--disabled': saving }"
          @tap="onSaveTap"
        >
          <text>{{ saving ? '保存中…' : '确认保存' }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  buildSingleScannedRecord,
  getHealthVisitValidationError,
  getSelectableMedicalStatusOptions,
  mergeStructuredMedicationItems,
  normalizeStructuredMedicationItems,
  previewHealthAttachment,
  resolveHealthAttachmentPreviewType,
  type MedicationDailyFreq,
  type StructuredMedicationItem,
} from '../../utils/health-records'
import {
  dedupeStructuredLabItems,
  evaluateLabDoubts,
  formatStructuredLabItemsToText,
  isAbnormalLabFlag,
  normalizeStructuredLabItems,
  type StructuredLabItem,
} from '../../utils/lab-values'

const MED_FREQ_VALUES: Array<MedicationDailyFreq | null> = [null, 1, 2, 3]
const MED_FREQ_LABELS = ['频次', '每日1次', '每日2次', '每日3次']
const MED_DAYS_VALUES: Array<number | null> = [null, 3, 5, 7, 10, 14, 21, 30]
const MED_DAYS_LABELS = ['天数', '3天', '5天', '7天', '10天', '14天', '21天', '30天']

const props = withDefaults(defineProps<{
  visible: boolean
  dogName?: string
  sourceKind: 'scan' | 'wechat'
  rawGroups: { type: string; drafts: Record<string, any>[] }[]
  initialTargetType: 'MEDICAL_RECORD' | 'CHECKUP_REPORT'
  pageOutcomes?: {
    index: number
    path: string
    fileName?: string
    status: string
    label: string
    warnings: string[]
  }[]
  patientNameMismatch?: string
  doubtWarnings?: { kind: string; pages: number[]; message: string }[]
  ignoredPagesNote?: string
  appendError?: string
  saving?: boolean
  serverError?: string
}>(), {
  dogName: '',
  pageOutcomes: () => [],
  patientNameMismatch: '',
  doubtWarnings: () => [],
  ignoredPagesNote: '',
  appendError: '',
  saving: false,
  serverError: '',
})

const emit = defineEmits<{
  (event: 'save', payload: { kind: 'medical' | 'checkup'; record: Record<string, any> }): void
  (event: 'discard'): void
  (event: 'append-scan', source: 'album' | 'camera' | 'pdf'): void
}>()

const targetType = ref<'MEDICAL_RECORD' | 'CHECKUP_REPORT'>('MEDICAL_RECORD')
const originalsOpen = ref(false)
const normalExpanded = ref(false)
const validationError = ref('')
const statusOptions = getSelectableMedicalStatusOptions()
const labList = ref<StructuredLabItem[]>([])
const medList = ref<StructuredMedicationItem[]>([])
const sessionActive = ref(false)
const dirtyFields = ref<Set<string>>(new Set())
const labDirty = ref(false)
const medDirty = ref(false)
const keyboardHeight = ref(0)

const keyboardPaddingStyle = computed(() =>
  keyboardHeight.value > 0 ? { paddingBottom: `${keyboardHeight.value + 24}px` } : {},
)

const onKeyboardHeight = (res: any) => {
  keyboardHeight.value = Number(res?.height || 0)
}

onMounted(() => {
  if (typeof (uni as any).onKeyboardHeightChange === 'function') {
    ;(uni as any).onKeyboardHeightChange(onKeyboardHeight)
  }
})

onBeforeUnmount(() => {
  if (typeof (uni as any).offKeyboardHeightChange === 'function') {
    ;(uni as any).offKeyboardHeightChange(onKeyboardHeight)
  }
})

type WorkbenchDraftSnapshot = {
  visitDate: string
  checkupDate: string
  hospitalName: string
  diagnosis: string
  chiefComplaint: string
  status: string
  treatment: string
  medications: string
  medicationItems: StructuredMedicationItem[]
  exams: string
  vitals: string
  findings: string
  recommendations: string
  notes: string
  followUpDate: string
  veterinarian: string
  attachments: string[]
}
const cachedByType = reactive<Partial<Record<'MEDICAL_RECORD' | 'CHECKUP_REPORT', WorkbenchDraftSnapshot>>>({})

const form = reactive({
  visitDate: '',
  checkupDate: '',
  hospitalName: '',
  diagnosis: '',
  chiefComplaint: '',
  status: 'TREATING',
  treatment: '',
  medications: '',
  exams: '',
  vitals: '',
  findings: '',
  recommendations: '',
  notes: '',
  followUpDate: '',
  veterinarian: '',
  attachments: [] as string[],
})

const draftDate = computed(() => (targetType.value === 'CHECKUP_REPORT' ? form.checkupDate : form.visitDate))
const displayError = computed(() => validationError.value || props.serverError || '')

const flatPageWarnings = computed(() =>
  (props.pageOutcomes || []).flatMap((page) =>
    (page.warnings || []).map((text) => ({ index: page.index, path: page.path, text })),
  ),
)

const topWarnings = computed(() => {
  const list: string[] = []
  if (props.appendError) list.push(props.appendError)
  if (props.patientNameMismatch) list.push(props.patientNameMismatch)
  for (const dw of props.doubtWarnings || []) {
    if (dw?.message) list.push(dw.message)
  }
  if (props.ignoredPagesNote) list.push(props.ignoredPagesNote)
  return list
})

const attentionIndices = computed(() => {
  const out: number[] = []
  labList.value.forEach((item, idx) => {
    if (item.abnormal || isAbnormalLabFlag(item.flag) || Boolean(item.doubtReason)) {
      out.push(idx)
    }
  })
  return out
})

const normalIndices = computed(() => {
  const out: number[] = []
  labList.value.forEach((item, idx) => {
    if (!(item.abnormal || isAbnormalLabFlag(item.flag) || Boolean(item.doubtReason))) {
      out.push(idx)
    }
  })
  return out
})

function markDirty(field: string) {
  dirtyFields.value.add(field)
}

function buildDraftPayloadForTarget(nextTarget: 'MEDICAL_RECORD' | 'CHECKUP_REPORT'): Record<string, any> {
  const result = buildSingleScannedRecord(props.rawGroups || [], nextTarget)
  return result.draft || {}
}

function snapshotCurrentDraft(): WorkbenchDraftSnapshot {
  return {
    visitDate: form.visitDate,
    checkupDate: form.checkupDate,
    hospitalName: form.hospitalName,
    diagnosis: form.diagnosis,
    chiefComplaint: form.chiefComplaint,
    status: form.status,
    treatment: form.treatment,
    medications: medList.value.map((m) => m.name).filter(Boolean).join('、'),
    medicationItems: medList.value.map((m) => ({ ...m })),
    exams: form.exams,
    vitals: form.vitals,
    findings: form.findings,
    recommendations: form.recommendations,
    notes: form.notes,
    followUpDate: form.followUpDate,
    veterinarian: form.veterinarian,
    attachments: [...form.attachments],
  }
}

function assignNonDirtyOrFallback(
  field: keyof WorkbenchDraftSnapshot,
  incoming: string,
  cachedValue?: string,
) {
  if (dirtyFields.value.has(field)) return
  const resolved = cachedValue !== undefined && cachedValue !== '' ? cachedValue : incoming
  ;(form as any)[field] = resolved
}

function loadFromRawGroups(
  nextTarget: 'MEDICAL_RECORD' | 'CHECKUP_REPORT',
  mode: 'fresh' | 'switch' | 'append' = 'fresh',
) {
  const draft = buildDraftPayloadForTarget(nextTarget)
  const cached = mode === 'switch' ? cachedByType[nextTarget] : undefined

  const prevSharedDate = form.visitDate || form.checkupDate
  const draftDateStr = String(draft.visitDate || draft.checkupDate || '').slice(0, 10)
  const resolvedDate =
    dirtyFields.value.has('date') && prevSharedDate
      ? prevSharedDate
      : (cached?.visitDate || cached?.checkupDate || draftDateStr || prevSharedDate || '')

  const prevHospital = form.hospitalName
  const prevNotes = form.notes
  const prevFollowUp = form.followUpDate
  const prevAttachments = [...form.attachments]

  form.visitDate = nextTarget === 'MEDICAL_RECORD' ? resolvedDate : ''
  form.checkupDate = nextTarget === 'CHECKUP_REPORT' ? resolvedDate : ''

  if (mode === 'fresh') {
    form.hospitalName = String(draft.hospitalName || '')
    form.diagnosis = String(draft.diagnosis || '')
    form.chiefComplaint = String(draft.chiefComplaint || '')
    form.status = String(draft.status || 'TREATING') || 'TREATING'
    form.treatment = String(draft.treatment || '')
    medList.value = normalizeStructuredMedicationItems(
      draft.medicationItems,
      draft.medications,
      resolvedDate || undefined,
    )
    form.medications = medList.value.map((m) => m.name).join('、')
    form.exams = String(draft.exams || '')
    form.vitals = String(draft.vitals || '')
    form.findings = String(draft.findings || '')
    form.recommendations = String(draft.recommendations || '')
    form.notes = String(draft.notes || '')
    form.followUpDate = String(draft.followUpDate || '').slice(0, 10)
    form.veterinarian = String(draft.veterinarian || '')
    form.attachments = Array.isArray(draft.attachments) ? [...draft.attachments] : []

    const rawItems = dedupeStructuredLabItems(
      normalizeStructuredLabItems(draft.labItems, draft.labValues),
    )
    const warnings = flatPageWarnings.value.map((w) => w.text)
    labList.value = evaluateLabDoubts(rawItems, warnings)
    return
  }

  if (!dirtyFields.value.has('hospitalName')) {
    form.hospitalName = String(prevHospital || cached?.hospitalName || draft.hospitalName || '')
  }
  if (!dirtyFields.value.has('notes')) {
    if (mode === 'switch') {
      form.notes = String(prevNotes || cached?.notes || draft.notes || '')
    } else {
      const incomingNotes = String(draft.notes || '')
      form.notes = prevNotes && incomingNotes && !prevNotes.includes(incomingNotes)
        ? `${prevNotes}\n${incomingNotes}`
        : String(prevNotes || incomingNotes || '')
    }
  }
  if (!dirtyFields.value.has('followUpDate')) {
    form.followUpDate = String(prevFollowUp || cached?.followUpDate || draft.followUpDate || '').slice(0, 10)
  }

  assignNonDirtyOrFallback('diagnosis', String(draft.diagnosis || ''), cached?.diagnosis)
  assignNonDirtyOrFallback('chiefComplaint', String(draft.chiefComplaint || ''), cached?.chiefComplaint)
  assignNonDirtyOrFallback('status', String(draft.status || 'TREATING') || 'TREATING', cached?.status)
  assignNonDirtyOrFallback('treatment', String(draft.treatment || ''), cached?.treatment)
  assignNonDirtyOrFallback('exams', String(draft.exams || ''), cached?.exams)
  assignNonDirtyOrFallback('vitals', String(draft.vitals || ''), cached?.vitals)
  assignNonDirtyOrFallback('findings', String(draft.findings || ''), cached?.findings)
  assignNonDirtyOrFallback('recommendations', String(draft.recommendations || ''), cached?.recommendations)
  assignNonDirtyOrFallback('veterinarian', String(draft.veterinarian || ''), cached?.veterinarian)

  if (!medDirty.value) {
    const incomingMeds = normalizeStructuredMedicationItems(
      draft.medicationItems,
      draft.medications,
      resolvedDate || undefined,
    )
    medList.value = cached?.medicationItems && cached.medicationItems.length > 0
      ? cached.medicationItems.map((m) => ({ ...m }))
      : mode === 'append'
        ? mergeStructuredMedicationItems(medList.value, incomingMeds, resolvedDate || undefined)
        : incomingMeds
    form.medications = medList.value.map((m) => m.name).join('、')
  }

  const incomingAtts = Array.isArray(draft.attachments) ? draft.attachments : []
  form.attachments = Array.from(new Set([...prevAttachments, ...(cached?.attachments || []), ...incomingAtts].filter(Boolean)))

  if (mode === 'append') {
    const incomingItems = dedupeStructuredLabItems(
      normalizeStructuredLabItems(draft.labItems, draft.labValues),
    )
    const warnings = flatPageWarnings.value.map((w) => w.text)
    if (!labDirty.value) {
      labList.value = evaluateLabDoubts(incomingItems, warnings)
    } else {
      const existingNames = new Set(labList.value.map((it) => String(it.name || '').trim().toLowerCase()))
      const extra = evaluateLabDoubts(
        incomingItems.filter((it) => !existingNames.has(String(it.name || '').trim().toLowerCase())),
        warnings,
      )
      if (extra.length > 0) {
        labList.value = [...labList.value, ...extra]
      }
    }
  } else if (labList.value.length === 0) {
    const rawItems = dedupeStructuredLabItems(
      normalizeStructuredLabItems(draft.labItems, draft.labValues),
    )
    const warnings = flatPageWarnings.value.map((w) => w.text)
    labList.value = evaluateLabDoubts(rawItems, warnings)
  }
}

watch(
  () => [props.visible, props.rawGroups, props.initialTargetType] as const,
  ([vis]) => {
    if (!vis) {
      sessionActive.value = false
      dirtyFields.value = new Set()
      labDirty.value = false
      medDirty.value = false
      cachedByType.MEDICAL_RECORD = undefined
      cachedByType.CHECKUP_REPORT = undefined
      originalsOpen.value = false
      normalExpanded.value = false
      validationError.value = ''
      return
    }
    if (!sessionActive.value) {
      sessionActive.value = true
      dirtyFields.value = new Set()
      labDirty.value = false
      medDirty.value = false
      cachedByType.MEDICAL_RECORD = undefined
      cachedByType.CHECKUP_REPORT = undefined
      targetType.value = props.initialTargetType
      originalsOpen.value = false
      normalExpanded.value = false
      validationError.value = ''
      loadFromRawGroups(props.initialTargetType, 'fresh')
      return
    }
    loadFromRawGroups(targetType.value, 'append')
  },
  { immediate: true, deep: true },
)

function selectTargetType(next: 'MEDICAL_RECORD' | 'CHECKUP_REPORT') {
  if (next === targetType.value) return
  const prev = targetType.value
  cachedByType[prev] = snapshotCurrentDraft()
  targetType.value = next
  loadFromRawGroups(next, 'switch')
  validationError.value = ''
}

function setStatus(status: string) {
  form.status = status
  markDirty('status')
}

function clearFollowUpDate() {
  form.followUpDate = ''
  markDirty('followUpDate')
}

function previewPage(page: { index: number; path: string; fileName?: string }) {
  if (page.path) {
    previewPageByPath(page.path)
    return
  }
  const attUrl = form.attachments[page.index - 1] || form.attachments[0] || ''
  if (attUrl) {
    void previewHealthAttachment(attUrl, form.attachments)
    return
  }
  uni.showToast({ title: '文档原件保存后可在详情打开查看', icon: 'none' })
}

function previewPageByPath(path: string) {
  const urls = (props.pageOutcomes || []).map((p) => p.path).filter(Boolean)
  const targetUrl =
    path ||
    form.attachments.find((u) => resolveHealthAttachmentPreviewType(u) === 'image') ||
    ''
  if (!targetUrl) {
    const firstDoc = form.attachments[0]
    if (firstDoc) {
      void previewHealthAttachment(firstDoc, form.attachments)
      return
    }
    uni.showToast({ title: '文档原件保存后可在详情打开查看', icon: 'none' })
    return
  }
  uni.previewImage({
    urls: urls.length > 0 ? urls : [targetUrl],
    current: targetUrl,
  })
}

function onDateChange(event: any) {
  const val = String(event?.detail?.value || '')
  if (targetType.value === 'CHECKUP_REPORT') {
    form.checkupDate = val
  } else {
    form.visitDate = val
  }
  markDirty('date')
  validationError.value = ''
}

function onFollowUpChange(event: any) {
  form.followUpDate = String(event?.detail?.value || '')
  markDirty('followUpDate')
  validationError.value = ''
}

type EditableField =
  | 'hospitalName'
  | 'diagnosis'
  | 'chiefComplaint'
  | 'treatment'
  | 'findings'
  | 'recommendations'
  | 'notes'

function onTextInput(field: EditableField, event: any) {
  form[field] = String(event?.detail?.value ?? '')
  markDirty(field)
  validationError.value = ''
}

// ── 紧凑单行用药编辑 ──────────────────────────────────────────────
function addMedRow() {
  medDirty.value = true
  medList.value = [...medList.value, { name: '' }]
}

function removeMedRow(index: number) {
  medDirty.value = true
  medList.value = medList.value.filter((_, idx) => idx !== index)
}

function onMedNameInput(index: number, event: any) {
  const cur = medList.value[index]
  if (!cur) return
  medDirty.value = true
  medList.value[index] = { ...cur, name: String(event?.detail?.value ?? '') }
}

function medFreqIndex(freq?: number | null): number {
  const idx = MED_FREQ_VALUES.indexOf((freq ?? null) as any)
  return idx >= 0 ? idx : 0
}

function medFreqLabel(freq?: number | null): string {
  return MED_FREQ_LABELS[medFreqIndex(freq)]
}

function onMedFreqChange(index: number, event: any) {
  const cur = medList.value[index]
  if (!cur) return
  const picked = MED_FREQ_VALUES[Number(event?.detail?.value)] ?? null
  medDirty.value = true
  medList.value[index] = { ...cur, freq: picked }
}

function medDaysIndex(days?: number | null): number {
  const idx = MED_DAYS_VALUES.indexOf(days ?? null)
  return idx >= 0 ? idx : 0
}

function medDaysLabel(days?: number | null): string {
  if (days && days > 0) return `${days}天`
  return '天数'
}

function onMedDaysChange(index: number, event: any) {
  const cur = medList.value[index]
  if (!cur) return
  const picked = MED_DAYS_VALUES[Number(event?.detail?.value)] ?? null
  medDirty.value = true
  medList.value[index] = { ...cur, days: picked }
}

// ── 紧凑单行化验编辑（保留原 group / refRange / page 不丢不碎） ────
function onLabInput(index: number, key: 'name' | 'value' | 'unit', event: any) {
  const item = labList.value[index]
  if (!item) return
  labDirty.value = true
  labList.value[index] = {
    ...item,
    [key]: String(event?.detail?.value ?? ''),
    doubtReason: undefined,
  }
}

const FLAG_CYCLE = ['正常', '偏高', '偏低', '阳性', '异常'] as const
function cycleLabFlag(index: number) {
  const item = labList.value[index]
  if (!item) return
  labDirty.value = true
  const current = String(item.flag || '正常').trim() || '正常'
  const pos = FLAG_CYCLE.indexOf(current as any)
  const nextFlag = FLAG_CYCLE[(pos + 1) % FLAG_CYCLE.length]
  labList.value[index] = {
    ...item,
    flag: nextFlag === '正常' ? undefined : nextFlag,
    abnormal: nextFlag !== '正常',
    doubtReason: undefined,
  }
}

function addLabItem() {
  labDirty.value = true
  labList.value = [
    ...labList.value,
    { name: '', value: '', unit: '', flag: '偏高', abnormal: true },
  ]
}

function removeLabItem(index: number) {
  labDirty.value = true
  labList.value = labList.value.filter((_, idx) => idx !== index)
}

function isAbnormalFlag(flag?: string | null): boolean {
  return isAbnormalLabFlag(flag)
}

function onAppendScanTap() {
  uni.showActionSheet({
    itemList: ['从相册补充图片', '拍照补充', '从微信聊天补充文档（PDF / Word / Excel）'],
    success: ({ tapIndex }) => {
      if (tapIndex === 0) emit('append-scan', 'album')
      else if (tapIndex === 1) emit('append-scan', 'camera')
      else if (tapIndex === 2) emit('append-scan', 'pdf')
    },
  })
}

async function onCancelTap() {
  if (props.saving) return
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '确认放弃本次识别？',
      content: '放弃后已识别的内容不会保存，上传的临时原件也会清理。',
      confirmText: '确认放弃',
      cancelText: '继续核对',
      confirmColor: '#b42318',
      success: (res: any) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (confirmed) {
    emit('discard')
  }
}

function onSaveTap() {
  if (props.saving) return
  const kind: 'medical' | 'checkup' = targetType.value === 'CHECKUP_REPORT' ? 'checkup' : 'medical'
  const cleanedLabItems = labList.value
    .map((item) => ({
      ...item,
      name: String(item.name || '').trim(),
      value: String(item.value || '').trim(),
      unit: String(item.unit || '').trim() || undefined,
      doubtReason: undefined,
    }))
    .filter((item) => item.name || item.value)
  const labValuesText = formatStructuredLabItemsToText(cleanedLabItems)

  const cleanedMedItems = normalizeStructuredMedicationItems(
    medList.value,
    undefined,
    form.visitDate || undefined,
  )
  const medicationNames = cleanedMedItems.map((m) => m.name)

  const candidate: Record<string, any> = {
    visitDate: form.visitDate,
    checkupDate: form.checkupDate,
    hospitalName: form.hospitalName,
    diagnosis: form.diagnosis,
    chiefComplaint: form.chiefComplaint,
    status: form.status || 'TREATING',
    treatment: form.treatment,
    medications: medicationNames.join('、'),
    medicationItems: cleanedMedItems,
    exams: form.exams,
    vitals: form.vitals,
    findings: form.findings,
    recommendations: form.recommendations,
    notes: form.notes,
    followUpDate: form.followUpDate,
    veterinarian: form.veterinarian,
    labItems: cleanedLabItems,
    labValues: labValuesText,
    attachments: [...form.attachments],
  }

  const err = getHealthVisitValidationError(kind, candidate)
  if (err) {
    validationError.value = err
    uni.showToast({ title: err, icon: 'none', duration: 2400 })
    return
  }

  emit('save', { kind, record: candidate })
}
</script>

<style scoped lang="scss">
.wb-mask {
  position: fixed;
  inset: 0;
  z-index: 55;
  background: rgba(18, 28, 22, 0.5);
  display: flex;
  align-items: flex-end;
}

.wb-sheet {
  width: 100%;
  height: 90vh;
  background: #ffffff;
  border-radius: 30rpx 30rpx 0 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.wb-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 28rpx 16rpx;
}

.wb-head__title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1c241e;
}

.wb-head__actions {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.wb-orig-pill {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #eef4f0;
}

.wb-orig-pill__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #1f5c3f;
}

.wb-head__close {
  font-size: 40rpx;
  line-height: 1;
  color: #7a837c;
  padding: 4rpx 10rpx;
}

.wb-seg-wrap {
  flex: none;
  padding: 0 28rpx 16rpx;
  border-bottom: 1rpx solid #eff2ee;
}

.wb-seg {
  display: flex;
  background: #f2f4f2;
  border-radius: 16rpx;
  padding: 6rpx;
  gap: 6rpx;
}

.wb-seg__item {
  flex: 1;
  text-align: center;
  padding: 12rpx 0;
  border-radius: 12rpx;
  font-size: 25rpx;
  font-weight: 600;
  color: #6b756d;
}

.wb-seg__item--on {
  background: #ffffff;
  color: #0f6b43;
  box-shadow: 0 2rpx 8rpx rgba(18, 36, 26, 0.08);
}

.wb-seg__item--checkup {
  color: #1c6591;
}

.wb-scroll {
  flex: 1;
  min-height: 0;
  padding: 20rpx 28rpx 32rpx;
  box-sizing: border-box;
}

.wb-originals {
  margin-bottom: 20rpx;
  padding: 16rpx;
  border-radius: 18rpx;
  background: #f7f9f7;
}

.wb-orig-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.wb-orig-item {
  width: 128rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6rpx;
}

.wb-orig-thumb,
.wb-orig-doc {
  width: 128rpx;
  height: 128rpx;
  border-radius: 14rpx;
  background: #eaf0ec;
}

.wb-orig-doc {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10rpx;
  box-sizing: border-box;
}

.wb-orig-doc__name {
  font-size: 20rpx;
  color: #365042;
  text-align: center;
  word-break: break-all;
}

.wb-orig-idx {
  font-size: 20rpx;
  color: #6a746c;
}

.wb-orig-warnings {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.wb-orig-warn {
  font-size: 22rpx;
  color: #b45309;
}

.wb-alert-box {
  margin-bottom: 18rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: #fff7eb;
  border: 1rpx solid #f3d7a8;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.wb-alert-text {
  font-size: 23rpx;
  line-height: 1.5;
  color: #9a4d0e;
}

.wb-section {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.wb-field-row {
  display: flex;
  gap: 16rpx;
}

.wb-field {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.wb-field--half {
  flex: 1;
  min-width: 0;
}

.wb-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wb-label {
  font-size: 23rpx;
  font-weight: 600;
  color: #5d6760;
}

.wb-inline-add {
  font-size: 23rpx;
  font-weight: 600;
  color: #0f6b43;
  padding: 4rpx 8rpx;
}

.wb-clear {
  font-size: 22rpx;
  color: #7c867e;
}

.wb-picker,
.wb-input,
.wb-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 16rpx;
  background: #f7f9f7;
  border: 1rpx solid #e6ece7;
  font-size: 26rpx;
  color: #1f2722;
}

.wb-picker {
  height: 76rpx;
  padding: 0 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wb-input {
  height: 76rpx;
  padding: 0 20rpx;
}

.wb-textarea {
  min-height: 78rpx;
  padding: 16rpx 20rpx;
  line-height: 1.5;
}

.wb-value {
  color: #1f2722;
}

.wb-ph {
  color: #9ba49d;
}

.wb-arrow {
  color: #8c968e;
  font-size: 26rpx;
}

.wb-chips {
  display: flex;
  gap: 12rpx;
}

.wb-chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #5c665f;
  background: #f2f5f2;
}

.wb-chip--on-treating {
  background: #fef3c7;
  color: #b45309;
  font-weight: 700;
}

.wb-chip--on-chronic {
  background: #ede9fe;
  color: #6d28d9;
  font-weight: 700;
}

.wb-chip--on-recovered {
  background: #e6f2ea;
  color: #0f6b43;
  font-weight: 700;
}

/* 紧凑单行用药表 */
.wb-med-table {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.wb-med-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 8rpx 10rpx;
  border-radius: 14rpx;
  background: #f7f9f7;
  border: 1rpx solid #e6ece7;
}

.wb-med-name {
  flex: 1;
  min-width: 0;
  height: 58rpx;
  padding: 0 10rpx;
  font-size: 25rpx;
  color: #1f2722;
}

.wb-med-pill {
  flex: none;
  height: 54rpx;
  padding: 0 12rpx;
  border-radius: 10rpx;
  background: #ffffff;
  border: 1rpx solid #dde5df;
  display: flex;
  align-items: center;
}

.wb-med-pill__text {
  font-size: 22rpx;
  color: #344439;
  white-space: nowrap;
}

.wb-row-del {
  flex: none;
  width: 44rpx;
  height: 54rpx;
  line-height: 54rpx;
  text-align: center;
  font-size: 30rpx;
  color: #9ba39d;
}

/* 紧凑单行化验表 */
.wb-lab-section {
  margin-top: 24rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #eff2ee;
}

.wb-lab-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.wb-lab-title {
  font-size: 25rpx;
  font-weight: 700;
  color: #1f2722;
}

.wb-lab-table {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.wb-lab-item {
  border-radius: 12rpx;
  background: #f7f9f7;
  border: 1rpx solid #e6ece7;
  padding: 6rpx 8rpx;
}

.wb-lab-item--abn {
  background: #fff9f5;
  border-color: #f3d2be;
}

.wb-lab-item--doubt {
  background: #fffbeb;
  border-color: #f4d38b;
}

.wb-lab-line {
  display: flex;
  align-items: center;
  gap: 6rpx;
}

.wb-lab-cell {
  height: 56rpx;
  padding: 0 8rpx;
  font-size: 23rpx;
  color: #1f2722;
  background: #ffffff;
  border-radius: 8rpx;
  min-width: 0;
  box-sizing: border-box;
}

.wb-lab-cell--name {
  flex: 2.2;
}

.wb-lab-cell--val {
  flex: 1.1;
  text-align: right;
  font-weight: 600;
}

.wb-lab-cell--unit {
  flex: 0.9;
  font-size: 21rpx;
  color: #5c665f;
}

.wb-lab-flag {
  flex: none;
  padding: 0 10rpx;
  height: 54rpx;
  border-radius: 8rpx;
  background: #ffffff;
  border: 1rpx solid #e2e8e4;
  display: flex;
  align-items: center;
}

.wb-lab-flag--alert {
  font-size: 21rpx;
  font-weight: 700;
  color: #c1572a;
  white-space: nowrap;
}

.wb-lab-flag--norm {
  font-size: 21rpx;
  color: #5b665e;
  white-space: nowrap;
}

.wb-lab-doubt {
  display: block;
  margin-top: 6rpx;
  padding: 0 8rpx 4rpx;
  font-size: 21rpx;
  color: #a15c07;
}

.wb-normal-toggle {
  margin: 14rpx 0 8rpx;
  padding: 14rpx;
  border-radius: 14rpx;
  background: #f4f7f5;
  text-align: center;
}

.wb-normal-toggle__text {
  font-size: 23rpx;
  font-weight: 600;
  color: #3f5748;
}

.wb-error {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: #c0392b;
}

.wb-footer {
  flex: none;
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #eff2ee;
  background: #ffffff;
}

.wb-btn {
  height: 84rpx;
  border-radius: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 27rpx;
  font-weight: 600;
}

.wb-btn--ghost {
  padding: 0 24rpx;
  color: #1f5c3f;
  background: #eef5f0;
}

.wb-btn--cancel {
  padding: 0 26rpx;
  color: #5c665f;
  background: #f2f4f2;
}

.wb-btn--save {
  flex: 1;
  color: #ffffff;
  background: linear-gradient(135deg, #0f6b43 0%, #128a54 100%);
}

.wb-sheet--checkup .wb-btn--save {
  background: linear-gradient(135deg, #1c5f87 0%, #2a86bb 100%);
}

.wb-btn--disabled {
  opacity: 0.6;
}
</style>
