<template>
  <view
    v-if="visible"
    class="hve-mask"
    @tap="onMaskTap"
    @touchmove.stop.prevent=""
  >
    <view
      class="hve-sheet"
      :class="`hve-sheet--${activeKind}`"
      @tap.stop=""
    >
      <view class="hve-head">
        <text class="hve-head__title">{{ editorTitle }}</text>
        <text class="hve-head__close" @tap="onCancelTap">取消</text>
      </view>

      <!-- 顶部极简看病 | 体检切换（支持新建切换与已保存记录原子互转） -->
      <view class="hve-seg-wrap">
        <view class="hve-seg">
          <view
            class="hve-seg__item"
            :class="{ 'hve-seg__item--on': activeKind === 'medical' }"
            @tap="switchActiveKind('medical')"
          >
            <text>看病</text>
          </view>
          <view
            class="hve-seg__item"
            :class="{ 'hve-seg__item--on hve-seg__item--checkup': activeKind === 'checkup' }"
            @tap="switchActiveKind('checkup')"
          >
            <text>体检</text>
          </view>
        </view>
      </view>

      <scroll-view
        scroll-y
        class="hve-scroll"
        :style="keyboardPaddingStyle"
      >
        <view v-if="followUpHint" class="hve-followup-banner">
          <text class="hve-followup-text">承接复诊自：{{ followUpHint }}</text>
        </view>

        <view class="hve-form">
          <view class="hve-row">
            <view class="hve-block hve-block--half">
              <view class="hve-label-row">
                <text class="hve-label">{{ dateLabel }}</text>
                <text class="hve-req">*</text>
              </view>
              <picker mode="date" :disabled="saving" :value="draftDate" @change="onDateChange">
                <view class="hve-picker">
                  <text :class="draftDate ? 'hve-value' : 'hve-ph'">{{ draftDate || '选择日期' }}</text>
                  <text class="hve-arrow">›</text>
                </view>
              </picker>
            </view>

            <view class="hve-block hve-block--half">
              <text class="hve-label">{{ activeKind === 'checkup' ? '体检医院' : '就诊医院' }}</text>
              <input
                class="hve-input"
                type="text"
                :cursor-spacing="120"
                :disabled="saving"
                :value="form.hospitalName"
                placeholder="选填"
                placeholder-class="hve-ph"
                @input="onFieldInput('hospitalName', $event)"
              />
            </view>
          </view>

          <template v-if="activeKind === 'medical'">
            <view class="hve-block">
              <view class="hve-label-row">
                <text class="hve-label">医生诊断</text>
                <text class="hve-req">*</text>
              </view>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.diagnosis"
                placeholder="例如：急性肠胃炎"
                placeholder-class="hve-ph"
                @input="onFieldInput('diagnosis', $event)"
              />
            </view>

            <view class="hve-block">
              <text class="hve-label">症状</text>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.chiefComplaint"
                placeholder="例如：呕吐、拉稀"
                placeholder-class="hve-ph"
                @input="onFieldInput('chiefComplaint', $event)"
              />
            </view>

            <view class="hve-block">
              <text class="hve-label">当前状态</text>
              <view class="hve-chips">
                <text
                  v-for="option in statusOptions"
                  :key="option.value"
                  class="hve-chip"
                  :class="form.status === option.value ? `hve-chip--on-${option.tone}` : ''"
                  @tap="toggleStatus(option.value)"
                >{{ option.label }}</text>
              </view>
            </view>

            <!-- 紧凑单行用药列表：药名 | 每日1/2/3次▾ | 天数▾ | × -->
            <view class="hve-block">
              <view class="hve-label-row">
                <text class="hve-label">用药</text>
                <text class="hve-inline-add" @tap="addMedRow">+ 加药</text>
              </view>
              <view v-if="medList.length > 0" class="hve-med-table">
                <view
                  v-for="(med, mIdx) in medList"
                  :key="`hve-med-${mIdx}`"
                  class="hve-med-row"
                >
                  <input
                    class="hve-med-name"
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
                    <view class="hve-med-pill">
                      <text class="hve-med-pill__text">{{ medFreqLabel(med.freq) }}▾</text>
                    </view>
                  </picker>
                  <picker
                    mode="selector"
                    :range="MED_DAYS_LABELS"
                    :value="medDaysIndex(med.days)"
                    :disabled="saving"
                    @change="onMedDaysChange(mIdx, $event)"
                  >
                    <view class="hve-med-pill">
                      <text class="hve-med-pill__text">{{ medDaysLabel(med.days) }}▾</text>
                    </view>
                  </picker>
                  <text class="hve-row-del" @tap="removeMedRow(mIdx)">×</text>
                </view>
              </view>
            </view>

            <view class="hve-block">
              <view class="hve-label-row">
                <text class="hve-label">复诊日期</text>
                <text v-if="form.followUpDate" class="hve-clear" @tap="clearFollowUpDate">清空</text>
              </view>
              <picker mode="date" :disabled="saving" :value="form.followUpDate" @change="onFollowUpDateChange">
                <view class="hve-picker">
                  <text :class="form.followUpDate ? 'hve-value' : 'hve-ph'">{{ form.followUpDate || '选填' }}</text>
                  <text class="hve-arrow">›</text>
                </view>
              </picker>
            </view>

            <view class="hve-block">
              <text class="hve-label">医嘱</text>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.treatment"
                placeholder="选填"
                placeholder-class="hve-ph"
                @input="onFieldInput('treatment', $event)"
              />
            </view>
          </template>

          <template v-else>
            <view class="hve-block">
              <view class="hve-label-row">
                <text class="hve-label">检查结论</text>
                <text class="hve-req">*</text>
              </view>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.findings"
                placeholder="例如：血常规正常，ALT 轻度偏高"
                placeholder-class="hve-ph"
                @input="onFieldInput('findings', $event)"
              />
            </view>

            <view class="hve-block">
              <text class="hve-label">医生建议</text>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.recommendations"
                placeholder="选填"
                placeholder-class="hve-ph"
                @input="onFieldInput('recommendations', $event)"
              />
            </view>

            <view class="hve-block">
              <view class="hve-label-row">
                <text class="hve-label">复查日期</text>
                <text v-if="form.followUpDate" class="hve-clear" @tap="clearFollowUpDate">清空</text>
              </view>
              <picker mode="date" :disabled="saving" :value="form.followUpDate" @change="onFollowUpDateChange">
                <view class="hve-picker">
                  <text :class="form.followUpDate ? 'hve-value' : 'hve-ph'">{{ form.followUpDate || '选填' }}</text>
                  <text class="hve-arrow">›</text>
                </view>
              </picker>
            </view>
          </template>

          <!-- 紧凑单行化验指标（自动拆分老数据，支持复杂多段血常规原文兜底） -->
          <view class="hve-block">
            <view class="hve-label-row">
              <text class="hve-label">化验指标{{ labList.length > 0 && !rawLabMode ? `（${labList.length} 项）` : '' }}</text>
              <view class="hve-lab-tools">
                <text
                  v-if="labList.length > 0 || form.labValues.trim()"
                  class="hve-mode-toggle"
                  @tap="toggleLabEditMode"
                >{{ rawLabMode ? '单行编辑' : '原文编辑' }}</text>
                <text v-if="!rawLabMode" class="hve-inline-add" @tap="addLabItem">+ 加一项</text>
              </view>
            </view>

            <textarea
              v-if="rawLabMode"
              class="hve-textarea hve-textarea--tall"
              auto-height
              :cursor-spacing="120"
              :maxlength="-1"
              :disabled="saving"
              :value="form.labValues"
              placeholder="一行一项，例如：ALT 144 U/L（偏高）"
              placeholder-class="hve-ph"
              @input="onRawLabInput"
            />

            <view v-else-if="labList.length > 0" class="hve-lab-table">
              <view
                v-for="itemIdx in orderedLabIndices"
                :key="`hve-lab-${itemIdx}`"
                class="hve-lab-line"
                :class="{ 'hve-lab-line--abn': isAbnormalFlag(labList[itemIdx].flag) }"
              >
                <input
                  class="hve-lab-cell hve-lab-cell--name"
                  :cursor-spacing="120"
                  :disabled="saving"
                  :value="labList[itemIdx].name"
                  placeholder="指标名"
                  @input="onLabInput(itemIdx, 'name', $event)"
                />
                <input
                  class="hve-lab-cell hve-lab-cell--val"
                  :cursor-spacing="120"
                  :disabled="saving"
                  :value="labList[itemIdx].value"
                  placeholder="数值"
                  @input="onLabInput(itemIdx, 'value', $event)"
                />
                <input
                  class="hve-lab-cell hve-lab-cell--unit"
                  :cursor-spacing="120"
                  :disabled="saving"
                  :value="labList[itemIdx].unit || ''"
                  placeholder="单位"
                  @input="onLabInput(itemIdx, 'unit', $event)"
                />
                <view class="hve-lab-flag" @tap="cycleLabFlag(itemIdx)">
                  <text :class="isAbnormalFlag(labList[itemIdx].flag) ? 'hve-lab-flag--alert' : 'hve-lab-flag--norm'">
                    {{ labList[itemIdx].flag || '正常' }}▾
                  </text>
                </view>
                <text class="hve-row-del" @tap="removeLabItem(itemIdx)">×</text>
              </view>
            </view>
          </view>

          <!-- 更多选填 -->
          <view class="hve-extras-toggle" @tap="extrasOpen = !extrasOpen">
            <text class="hve-extras-text">{{ extrasOpen ? '收起更多' : '更多选填' }}</text>
            <text class="hve-extras-icon">{{ extrasOpen ? '▴' : '▾' }}</text>
          </view>

          <view v-if="extrasOpen" class="hve-extras-body">
            <template v-if="activeKind === 'medical'">
              <view class="hve-block">
                <text class="hve-label">检查项目</text>
                <textarea
                  class="hve-textarea"
                  auto-height
                  :cursor-spacing="120"
                  :maxlength="-1"
                  :disabled="saving"
                  :value="form.exams"
                  placeholder="选填"
                  placeholder-class="hve-ph"
                  @input="onFieldInput('exams', $event)"
                />
              </view>
              <view class="hve-block">
                <text class="hve-label">体征</text>
                <textarea
                  class="hve-textarea"
                  auto-height
                  :cursor-spacing="120"
                  :maxlength="-1"
                  :disabled="saving"
                  :value="form.vitals"
                  placeholder="选填"
                  placeholder-class="hve-ph"
                  @input="onFieldInput('vitals', $event)"
                />
              </view>
            </template>

            <view class="hve-block">
              <text class="hve-label">补充说明</text>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.notes"
                placeholder="选填"
                placeholder-class="hve-ph"
                @input="onFieldInput('notes', $event)"
              />
            </view>
          </view>

          <!-- 原件上传与管理 -->
          <view class="hve-block">
            <text class="hve-label">{{ attachmentsLabel }}</text>
            <view class="hve-photos">
              <view
                v-for="(url, index) in form.attachments"
                :key="`${url}-${index}`"
                class="hve-photo"
              >
                <image
                  v-if="isImageAttachment(url)"
                  class="hve-photo-img"
                  :src="url"
                  mode="aspectFill"
                  @tap="previewAttachment(url)"
                />
                <view
                  v-else
                  class="hve-photo-file"
                  @tap="previewAttachment(url)"
                >
                  <text class="hve-photo-file-ext">{{ attachmentShortExt(url, index) }}</text>
                  <text class="hve-photo-file-name">{{ attachmentFileName(url, index) }}</text>
                </view>
                <text class="hve-photo-del" @tap.stop="removeAttachment(index)">×</text>
              </view>

              <view
                class="hve-photo-add"
                :class="{ 'hve-photo-add--busy': uploading }"
                @tap="chooseAttachment"
              >
                <text class="hve-photo-add-plus">{{ uploading ? '…' : '＋' }}</text>
                <text class="hve-photo-add-text">{{ uploading ? '上传中' : '添加' }}</text>
              </view>
            </view>
          </view>

          <text v-if="displayError" class="hve-error">{{ displayError }}</text>
        </view>
      </scroll-view>

      <!-- 底部固定操作栏 -->
      <view class="hve-footer">
        <view
          v-if="isEditingSavedRecord"
          class="hve-btn hve-btn--delete"
          :class="{ 'hve-btn--disabled': saving || uploading }"
          @tap="onRemoveTap"
        >
          <text>删除</text>
        </view>
        <view
          class="hve-btn hve-btn--save"
          :class="{ 'hve-btn--disabled': saving || uploading }"
          @tap="onSaveTap"
        >
          <text>{{ saving ? '保存中…' : '保存' }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { dogApi } from '../../api/dogs'
import { todayDateText } from '../../utils/date'
import {
  HEALTH_VISIT_DEFAULT_CHECKUP_TYPE,
  buildHealthAttachmentDisplayMeta,
  extractHealthAttachmentKey,
  getHealthVisitValidationError,
  getSelectableMedicalStatusOptions,
  normalizeHealthAttachmentList,
  normalizeStructuredMedicationItems,
  previewHealthAttachment,
  readHealthAttachmentFileSize,
  resolveHealthAttachmentFileSizeError,
  resolveHealthAttachmentPreviewType,
  resolveHealthAttachmentSelectionError,
  resolveHealthAttachmentUploadErrorMessage,
  resolveHealthCheckupTypeValue,
  type MedicationDailyFreq,
  type StructuredMedicationItem,
} from '../../utils/health-records'
import {
  dedupeStructuredLabItems,
  formatStructuredLabItemsToText,
  isAbnormalLabFlag,
  normalizeStructuredLabItems,
  type StructuredLabItem,
} from '../../utils/lab-values'

const MAX_ATTACHMENT_PICK = 9
const MED_FREQ_VALUES: Array<MedicationDailyFreq | null> = [null, 1, 2, 3]
const MED_FREQ_LABELS = ['频次', '每日1次', '每日2次', '每日3次']
const MED_DAYS_VALUES: Array<number | null> = [null, 3, 5, 7, 10, 14, 21, 30]
const MED_DAYS_LABELS = ['天数', '3天', '5天', '7天', '10天', '14天', '21天', '30天']
const FLAG_CYCLE = ['正常', '偏高', '偏低', '阳性', '异常'] as const

const props = withDefaults(defineProps<{
  visible: boolean
  kind: 'medical' | 'checkup'
  record?: Record<string, any> | null
  saving?: boolean
  serverError?: string
  uploadType?: 'medical' | 'checkup' | 'allergy'
}>(), {
  record: null,
  saving: false,
  serverError: '',
  uploadType: 'allergy',
})

const emit = defineEmits<{
  (event: 'save', payload: Record<string, any>, recordId: string, kind: 'medical' | 'checkup'): void
  (event: 'convert', payload: {
    sourceType: 'medical' | 'checkup'
    sourceId: string
    targetType: 'medical' | 'checkup'
    record: Record<string, any>
  }): void
  (event: 'remove', record: Record<string, any>): void
  (event: 'cancel'): void
  (event: 'dirty-change', dirty: boolean): void
  (event: 'uploading-change', uploading: boolean): void
}>()

const activeKind = ref<'medical' | 'checkup'>(props.kind)
const extrasOpen = ref(false)
const uploading = ref(false)
const validationError = ref('')
const initialSnapshot = ref('')
const sessionUploadedUrls = ref<string[]>([])
const labList = ref<StructuredLabItem[]>([])
const medList = ref<StructuredMedicationItem[]>([])
const rawLabMode = ref(false)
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

const form = reactive({
  id: '',
  visitDate: '',
  checkupDate: '',
  checkupType: HEALTH_VISIT_DEFAULT_CHECKUP_TYPE,
  hospitalName: '',
  diagnosis: '',
  chiefComplaint: '',
  status: 'TREATING',
  treatment: '',
  exams: '',
  labValues: '',
  vitals: '',
  findings: '',
  recommendations: '',
  notes: '',
  followUpDate: '',
  veterinarian: '',
  attachments: [] as string[],
})

const statusOptions = getSelectableMedicalStatusOptions()
const effectiveUploadType = computed<'medical' | 'checkup' | 'allergy'>(() => (
  activeKind.value === 'checkup'
    ? 'checkup'
    : (props.uploadType === 'allergy' ? 'medical' : (props.uploadType || 'medical'))
))

const isEditingSavedRecord = computed(() => Boolean(form.id))
const followUpHint = computed(() => String((props.record as any)?.__followUpFromLabel || '').trim())
const editorTitle = computed(() => {
  if (isEditingSavedRecord.value) {
    return activeKind.value === 'checkup' ? '编辑体检' : '编辑看病'
  }
  if (followUpHint.value) return '记一次复诊'
  return '手动填写'
})
const dateLabel = computed(() => (activeKind.value === 'checkup' ? '体检日期' : '就诊日期'))
const draftDate = computed(() => (activeKind.value === 'checkup' ? form.checkupDate : form.visitDate))
const attachmentsLabel = computed(() => (activeKind.value === 'checkup' ? '报告与影像原件' : '病历与报告原件'))
const displayError = computed(() => validationError.value || props.serverError || '')

// 视觉展示异常置顶，底层 labList 严格保持原分组顺序不打碎
const orderedLabIndices = computed(() => {
  const abn: number[] = []
  const norm: number[] = []
  labList.value.forEach((item, idx) => {
    if (item.abnormal || isAbnormalLabFlag(item.flag)) abn.push(idx)
    else norm.push(idx)
  })
  return [...abn, ...norm]
})

function snapshotForm(): string {
  return JSON.stringify({
    activeKind: activeKind.value,
    visitDate: form.visitDate,
    checkupDate: form.checkupDate,
    checkupType: form.checkupType,
    hospitalName: form.hospitalName,
    diagnosis: form.diagnosis,
    chiefComplaint: form.chiefComplaint,
    status: form.status,
    treatment: form.treatment,
    medList: medList.value,
    exams: form.exams,
    labValues: form.labValues,
    labList: labList.value,
    vitals: form.vitals,
    findings: form.findings,
    recommendations: form.recommendations,
    notes: form.notes,
    followUpDate: form.followUpDate,
    veterinarian: form.veterinarian,
    attachments: form.attachments,
  })
}

const hasNewRecordContent = computed(() => {
  if (form.id) return false
  return Boolean(
    form.hospitalName.trim() ||
    form.diagnosis.trim() ||
    form.chiefComplaint.trim() ||
    form.treatment.trim() ||
    medList.value.some((m) => m.name.trim()) ||
    form.exams.trim() ||
    form.labValues.trim() ||
    labList.value.some((l) => l.name.trim() || l.value.trim()) ||
    form.vitals.trim() ||
    form.findings.trim() ||
    form.recommendations.trim() ||
    form.notes.trim() ||
    form.followUpDate.trim() ||
    form.attachments.length > 0,
  )
})

const isDirty = computed(() => {
  if (!props.visible) return false
  return snapshotForm() !== initialSnapshot.value || hasNewRecordContent.value
})

watch(
  isDirty,
  (next) => {
    emit('dirty-change', next)
  },
  { immediate: true },
)

watch(
  uploading,
  (next) => {
    emit('uploading-change', next)
  },
  { immediate: true },
)

watch(
  () => [props.visible, props.kind, props.record] as const,
  () => {
    if (!props.visible) {
      validationError.value = ''
      sessionUploadedUrls.value = []
      return
    }
    sessionUploadedUrls.value = []
    activeKind.value = props.kind

    const source = props.record || {}
    const defaultDate = todayDateText()
    const isMedical = props.kind === 'medical'

    form.id = typeof source.id === 'string' ? source.id : ''
    form.visitDate = isMedical
      ? String(source.visitDate || (!source.id ? defaultDate : '')).slice(0, 10)
      : ''
    form.checkupDate = !isMedical
      ? String(source.checkupDate || (!source.id ? defaultDate : '')).slice(0, 10)
      : ''
    form.checkupType = resolveHealthCheckupTypeValue(source.checkupType) || HEALTH_VISIT_DEFAULT_CHECKUP_TYPE
    form.hospitalName = String(source.hospitalName || '')
    form.diagnosis = String(source.diagnosis || '')
    form.chiefComplaint = String(source.chiefComplaint || '')
    form.status = String(source.status || 'TREATING').trim() || 'TREATING'
    form.treatment = String(source.treatment || '')
    form.exams = String(source.exams || '')
    form.labValues = String(source.labValues || '')
    form.vitals = String(source.vitals || '')
    form.findings = String(source.findings || '')
    form.recommendations = String(source.recommendations || '')
    form.notes = String(source.notes || '')
    form.followUpDate = String(source.followUpDate || '').slice(0, 10)
    form.veterinarian = String(source.veterinarian || '')
    form.attachments = normalizeHealthAttachmentList(source.attachments)

    medList.value = normalizeStructuredMedicationItems(
      source.medicationItems,
      source.medications,
      form.visitDate || undefined,
    )

    const parsedLabs = dedupeStructuredLabItems(
      normalizeStructuredLabItems(source.labItems, form.labValues),
    )
    labList.value = parsedLabs
    const hasComplexMultiPart = /(?:个数|浓度|百分比)\s*[:：]/.test(form.labValues)
    rawLabMode.value = hasComplexMultiPart

    const hasExtraContent = isMedical
      ? Boolean(form.exams.trim() || form.vitals.trim() || form.notes.trim())
      : Boolean(form.notes.trim())
    extrasOpen.value = hasExtraContent
    validationError.value = ''
    initialSnapshot.value = snapshotForm()
  },
  { immediate: true },
)

function switchActiveKind(next: 'medical' | 'checkup') {
  if (next === activeKind.value || props.saving) return
  const sharedDate = form.visitDate || form.checkupDate || todayDateText()
  if (next === 'checkup') {
    form.checkupDate = form.checkupDate || sharedDate
    if (!form.findings.trim() && form.diagnosis.trim()) {
      form.findings = form.diagnosis
    }
    if (!form.recommendations.trim() && form.treatment.trim()) {
      form.recommendations = form.treatment
    }
  } else {
    form.visitDate = form.visitDate || sharedDate
    if (!form.diagnosis.trim() && form.findings.trim()) {
      form.diagnosis = form.findings
    }
    if (!form.treatment.trim() && form.recommendations.trim()) {
      form.treatment = form.recommendations
    }
  }
  activeKind.value = next
  validationError.value = ''
}

function onDateChange(event: any) {
  const value = String(event?.detail?.value || '')
  if (activeKind.value === 'checkup') {
    form.checkupDate = value
  } else {
    form.visitDate = value
  }
  validationError.value = ''
}

function onFollowUpDateChange(event: any) {
  form.followUpDate = String(event?.detail?.value || '')
  validationError.value = ''
}

function clearFollowUpDate() {
  form.followUpDate = ''
}

type TextFieldKey =
  | 'hospitalName'
  | 'diagnosis'
  | 'chiefComplaint'
  | 'treatment'
  | 'exams'
  | 'vitals'
  | 'findings'
  | 'recommendations'
  | 'notes'

function onFieldInput(key: TextFieldKey, event: any) {
  form[key] = String(event?.detail?.value ?? '')
  validationError.value = ''
}

function toggleStatus(value: 'TREATING' | 'CHRONIC' | 'RECOVERED') {
  if (props.saving) return
  form.status = value
}

// ── 紧凑单行用药编辑 ──────────────────────────────────────────────
function addMedRow() {
  medList.value = [...medList.value, { name: '' }]
}

function removeMedRow(index: number) {
  medList.value = medList.value.filter((_, idx) => idx !== index)
}

function onMedNameInput(index: number, event: any) {
  const cur = medList.value[index]
  if (!cur) return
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
  medList.value[index] = { ...cur, days: picked }
}

// ── 紧凑单行化验编辑（与原文模式无损切换） ──────────────────────
function toggleLabEditMode() {
  if (rawLabMode.value) {
    labList.value = dedupeStructuredLabItems(normalizeStructuredLabItems(undefined, form.labValues))
    rawLabMode.value = false
  } else {
    form.labValues = formatStructuredLabItemsToText(labList.value)
    rawLabMode.value = true
  }
}

function onRawLabInput(event: any) {
  form.labValues = String(event?.detail?.value ?? '')
}

function onLabInput(index: number, key: 'name' | 'value' | 'unit', event: any) {
  const item = labList.value[index]
  if (!item) return
  labList.value[index] = { ...item, [key]: String(event?.detail?.value ?? '') }
}

function cycleLabFlag(index: number) {
  const item = labList.value[index]
  if (!item) return
  const current = String(item.flag || '正常').trim() || '正常'
  const pos = FLAG_CYCLE.indexOf(current as any)
  const nextFlag = FLAG_CYCLE[(pos + 1) % FLAG_CYCLE.length]
  labList.value[index] = {
    ...item,
    flag: nextFlag === '正常' ? undefined : nextFlag,
    abnormal: nextFlag !== '正常',
  }
}

function addLabItem() {
  labList.value = [...labList.value, { name: '', value: '', unit: '' }]
}

function removeLabItem(index: number) {
  labList.value = labList.value.filter((_, idx) => idx !== index)
}

function isAbnormalFlag(flag?: string | null): boolean {
  return isAbnormalLabFlag(flag)
}

// ── 原件上传（图片 + PDF / Word / Excel） ─────────────────────────
function isImageAttachment(url: string): boolean {
  return resolveHealthAttachmentPreviewType(url) === 'image'
}

function attachmentFileName(url: string, index: number): string {
  return buildHealthAttachmentDisplayMeta(url, index).title
}

function attachmentShortExt(url: string, index: number): string {
  return buildHealthAttachmentDisplayMeta(url, index).shortExt
}

function previewAttachment(url: string) {
  void previewHealthAttachment(url, form.attachments)
}

async function removeAttachment(index: number) {
  if (props.saving || uploading.value) return
  const removedUrl = form.attachments[index]
  if (!removedUrl) return

  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '删除这份附件？',
      content: '删除后如需保留需重新上传。',
      confirmText: '删除',
      cancelText: '取消',
      confirmColor: '#b42318',
      success: (res: any) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (!confirmed) return

  form.attachments = form.attachments.filter((_, at) => at !== index)

  const originalUrls = new Set(normalizeHealthAttachmentList(props.record?.attachments))
  const removedKey = extractHealthAttachmentKey(removedUrl)
  if (removedKey && !originalUrls.has(removedUrl)) {
    sessionUploadedUrls.value = sessionUploadedUrls.value.filter((url) => url !== removedUrl)
    void dogApi.cleanupTempHealthAttachments([removedKey]).catch(() => {
      void dogApi.deleteHealthAttachment(effectiveUploadType.value, removedKey).catch(() => {})
    })
  }
}

async function chooseAttachment() {
  if (props.saving || uploading.value) return

  const tapIndex = await new Promise<number | null>((resolve) => {
    uni.showActionSheet({
      itemList: ['上传图片', '从微信聊天选文档（PDF / Word / Excel）'],
      success: (res: any) => resolve(res.tapIndex),
      fail: () => resolve(null),
    } as any)
  })
  if (tapIndex == null) return

  const selectedFiles = tapIndex === 0 ? await chooseImageFiles() : await chooseDocumentFiles()
  if (selectedFiles.length === 0) return

  const fileKind = tapIndex === 0 ? 'image' : 'document'
  const accepted: { path: string; name: string; size: number | null }[] = []
  const rejected: string[] = []

  for (const file of selectedFiles) {
    const selectionError = resolveHealthAttachmentSelectionError(fileKind, file.name)
    const fileSizeError = resolveHealthAttachmentFileSizeError(file.size)
    if (selectionError || fileSizeError) {
      rejected.push(`${file.name}：${selectionError || fileSizeError}`)
      continue
    }
    accepted.push(file)
  }

  if (accepted.length === 0) {
    uni.showToast({ title: rejected[0] || '不支持的文件格式', icon: 'none', duration: 2800 })
    return
  }

  uploading.value = true
  try {
    let added = 0
    for (const [position, file] of accepted.entries()) {
      uni.showLoading({
        title: accepted.length > 1 ? `上传中 ${position + 1}/${accepted.length}…` : '上传中...',
        mask: true,
      })
      try {
        const uploaded = await dogApi.uploadHealthAttachment(
          effectiveUploadType.value,
          file.path,
          file.name,
        )
        if (uploaded?.url) {
          form.attachments = [...form.attachments, uploaded.url]
          sessionUploadedUrls.value = [...sessionUploadedUrls.value, uploaded.url]
          added += 1
        }
      } catch (error: any) {
        rejected.push(`${file.name}：${resolveHealthAttachmentUploadErrorMessage(error)}`)
      }
    }
    uni.hideLoading()

    if (added > 0) {
      uni.showToast({ title: added > 1 ? `已添加 ${added} 份原件` : '原件已添加', icon: 'none' })
    }
    if (rejected.length > 0) {
      setTimeout(() => {
        uni.showToast({ title: rejected[0], icon: 'none', duration: 3000 })
      }, added > 0 ? 1200 : 0)
    }
  } finally {
    uni.hideLoading()
    uploading.value = false
  }
}

function chooseImageFiles() {
  return new Promise<{ path: string; name: string; size: number | null }[]>((resolve) => {
    uni.chooseImage({
      count: MAX_ATTACHMENT_PICK,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: async (res: any) => {
        const paths: string[] = Array.isArray(res.tempFilePaths) ? res.tempFilePaths : []
        const files = await Promise.all(
          paths.filter(Boolean).map(async (filePath: string, position: number) => {
            const reportedFileSize =
              typeof res.tempFiles?.[position]?.size === 'number'
                ? res.tempFiles[position].size
                : null
            const size = reportedFileSize ?? await readHealthAttachmentFileSize(filePath)
            return {
              path: filePath,
              name: filePath.split('/').pop() || `image-${position + 1}.jpg`,
              size,
            }
          }),
        )
        resolve(files)
      },
      fail: () => resolve([]),
    })
  })
}

function chooseDocumentFiles() {
  return new Promise<{ path: string; name: string; size: number | null }[]>((resolve) => {
    uni.chooseMessageFile({
      count: MAX_ATTACHMENT_PICK,
      type: 'file',
      extension: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'PDF', 'DOC', 'DOCX', 'XLS', 'XLSX'],
      success: async (res: any) => {
        const list = Array.isArray(res.tempFiles) ? res.tempFiles : []
        const files = await Promise.all(
          list
            .filter((file: any) => file?.path)
            .map(async (file: any, position: number) => {
              const reportedFileSize = typeof file.size === 'number' ? file.size : null
              const size = reportedFileSize ?? await readHealthAttachmentFileSize(file.path)
              return {
                path: file.path,
                name: file.name || file.path.split('/').pop() || `document-${position + 1}.pdf`,
                size,
              }
            }),
        )
        resolve(files)
      },
      fail: () => resolve([]),
    })
  })
}

async function onSaveTap() {
  if (props.saving || uploading.value) {
    if (uploading.value) {
      uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    }
    return
  }

  // 与详情页口径一致：将进行中的看病改为「已痊愈」时弹出二次确认
  const prevStatus = String(props.record?.status || 'TREATING')
  if (
    activeKind.value === 'medical' &&
    isEditingSavedRecord.value &&
    prevStatus !== 'RECOVERED' &&
    form.status === 'RECOVERED'
  ) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '标记为已痊愈？',
        content: '标记后将同步结束该病历的待复诊与用药提醒。',
        confirmText: '确认痊愈',
        cancelText: '再想想',
        success: (res: any) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      })
    })
    if (!confirmed) return
  }

  let resolvedLabItems: StructuredLabItem[] = []
  let resolvedLabValues = ''
  if (rawLabMode.value) {
    resolvedLabValues = form.labValues.trim()
    resolvedLabItems = resolvedLabValues
      ? dedupeStructuredLabItems(normalizeStructuredLabItems(undefined, resolvedLabValues))
      : []
  } else {
    resolvedLabItems = labList.value
      .map((item) => ({
        ...item,
        name: String(item.name || '').trim(),
        value: String(item.value || '').trim(),
        unit: String(item.unit || '').trim() || undefined,
      }))
      .filter((item) => item.name || item.value)
    resolvedLabValues = formatStructuredLabItemsToText(resolvedLabItems)
  }

  const cleanedMedItems = normalizeStructuredMedicationItems(
    medList.value,
    undefined,
    form.visitDate || undefined,
  )

  const candidate: Record<string, any> = {
    ...(props.record || {}),
    id: form.id || undefined,
    visitDate: form.visitDate,
    checkupDate: form.checkupDate,
    checkupType: form.checkupType,
    hospitalName: form.hospitalName,
    diagnosis: form.diagnosis,
    chiefComplaint: form.chiefComplaint,
    status: form.status || 'TREATING',
    treatment: form.treatment,
    medications: cleanedMedItems.map((m) => m.name).join('、'),
    medicationItems: cleanedMedItems,
    exams: form.exams,
    labValues: resolvedLabValues,
    labItems: resolvedLabItems,
    vitals: form.vitals,
    findings: form.findings,
    recommendations: form.recommendations,
    notes: form.notes,
    followUpDate: form.followUpDate,
    veterinarian: form.veterinarian,
    attachments: [...form.attachments],
  }

  const err = getHealthVisitValidationError(activeKind.value, candidate)
  if (err) {
    validationError.value = err
    uni.showToast({ title: err, icon: 'none', duration: 2200 })
    return
  }

  // 已保存记录切换了「看病 ⇄ 体检」→ 走单事务原子互转接口
  if (isEditingSavedRecord.value && activeKind.value !== props.kind) {
    emit('convert', {
      sourceType: props.kind,
      sourceId: form.id,
      targetType: activeKind.value,
      record: candidate,
    })
    return
  }

  emit('save', candidate, form.id, activeKind.value)
}

async function onRemoveTap() {
  if (!isEditingSavedRecord.value || props.saving || uploading.value) return
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '删除记录',
      content: '删除后将无法恢复，确认继续吗？',
      confirmText: '删除',
      confirmColor: '#b42318',
      success: (res: any) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (!confirmed) return
  emit('remove', { ...(props.record || {}), id: form.id })
}

function clearSessionUploads() {
  sessionUploadedUrls.value = []
}

function cleanupSessionUploads() {
  const originalUrls = new Set(normalizeHealthAttachmentList(props.record?.attachments))
  const leftovers = sessionUploadedUrls.value.filter((url) => !originalUrls.has(url))
  sessionUploadedUrls.value = []
  const keys = leftovers.map((url) => extractHealthAttachmentKey(url)).filter((k): k is string => Boolean(k))
  if (keys.length > 0) {
    void dogApi.cleanupTempHealthAttachments(keys).catch(() => {
      for (const key of keys) {
        void dogApi.deleteHealthAttachment(effectiveUploadType.value, key).catch(() => {})
      }
    })
  }
}

function onMaskTap() {
  // 脏态禁止静默误关闭：走与「取消」相同的确认保护
  void onCancelTap()
}

async function onCancelTap() {
  if (props.saving || uploading.value) {
    uni.showToast({ title: uploading.value ? '附件上传中，请稍候' : '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (!isDirty.value) {
    cleanupSessionUploads()
    emit('cancel')
    return
  }
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '放弃未保存的内容？',
      content: '现在关闭会丢掉刚才填写的修改。',
      confirmText: '放弃',
      cancelText: '继续填写',
      confirmColor: '#b42318',
      success: (res: any) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (confirmed) {
    cleanupSessionUploads()
    emit('cancel')
  }
}

defineExpose({
  clearSessionUploads,
  cleanupSessionUploads,
})
</script>

<style scoped lang="scss">
.hve-mask {
  position: fixed;
  inset: 0;
  z-index: 55;
  background: rgba(18, 28, 22, 0.5);
  display: flex;
  align-items: flex-end;
}

.hve-sheet {
  width: 100%;
  height: 90vh;
  background: #ffffff;
  border-radius: 30rpx 30rpx 0 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.hve-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 28rpx 16rpx;
}

.hve-head__title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1c241e;
}

.hve-head__close {
  font-size: 27rpx;
  color: #6c766e;
  padding: 6rpx 10rpx;
}

.hve-seg-wrap {
  flex: none;
  padding: 0 28rpx 16rpx;
  border-bottom: 1rpx solid #eff2ee;
}

.hve-seg {
  display: flex;
  background: #f2f4f2;
  border-radius: 16rpx;
  padding: 6rpx;
  gap: 6rpx;
}

.hve-seg__item {
  flex: 1;
  text-align: center;
  padding: 12rpx 0;
  border-radius: 12rpx;
  font-size: 25rpx;
  font-weight: 600;
  color: #6b756d;
}

.hve-seg__item--on {
  background: #ffffff;
  color: #0f6b43;
  box-shadow: 0 2rpx 8rpx rgba(18, 36, 26, 0.08);
}

.hve-seg__item--checkup {
  color: #1c6591;
}

.hve-scroll {
  flex: 1;
  min-height: 0;
  padding: 20rpx 28rpx 32rpx;
  box-sizing: border-box;
}

.hve-followup-banner {
  margin-bottom: 16rpx;
  padding: 14rpx 18rpx;
  border-radius: 14rpx;
  background: #edf6f1;
}

.hve-followup-text {
  font-size: 23rpx;
  color: #1a5c3d;
  font-weight: 600;
}

.hve-form {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.hve-row {
  display: flex;
  gap: 16rpx;
}

.hve-block {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.hve-block--half {
  flex: 1;
  min-width: 0;
}

.hve-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8rpx;
}

.hve-label {
  font-size: 23rpx;
  font-weight: 600;
  color: #5d6760;
}

.hve-req {
  color: #d94136;
  margin-left: 4rpx;
  margin-right: auto;
}

.hve-inline-add {
  font-size: 23rpx;
  font-weight: 600;
  color: #0f6b43;
  padding: 4rpx 8rpx;
}

.hve-lab-tools {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.hve-mode-toggle {
  font-size: 22rpx;
  color: #6b766e;
}

.hve-clear {
  font-size: 22rpx;
  color: #7c867e;
}

.hve-picker,
.hve-input,
.hve-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 16rpx;
  background: #f7f9f7;
  border: 1rpx solid #e6ece7;
  font-size: 26rpx;
  color: #1f2722;
}

.hve-picker {
  height: 76rpx;
  padding: 0 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.hve-input {
  height: 76rpx;
  padding: 0 20rpx;
}

.hve-textarea {
  min-height: 78rpx;
  padding: 16rpx 20rpx;
  line-height: 1.5;
}

.hve-textarea--tall {
  min-height: 160rpx;
}

.hve-value {
  color: #1f2722;
}

.hve-ph {
  color: #9ba49d;
}

.hve-arrow {
  color: #8c968e;
  font-size: 26rpx;
}

.hve-chips {
  display: flex;
  gap: 12rpx;
}

.hve-chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #5c665f;
  background: #f2f5f2;
}

.hve-chip--on-treating {
  background: #fef3c7;
  color: #b45309;
  font-weight: 700;
}

.hve-chip--on-chronic {
  background: #ede9fe;
  color: #6d28d9;
  font-weight: 700;
}

.hve-chip--on-recovered {
  background: #e6f2ea;
  color: #0f6b43;
  font-weight: 700;
}

/* 单行用药表 */
.hve-med-table {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.hve-med-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 8rpx 10rpx;
  border-radius: 14rpx;
  background: #f7f9f7;
  border: 1rpx solid #e6ece7;
}

.hve-med-name {
  flex: 1;
  min-width: 0;
  height: 58rpx;
  padding: 0 10rpx;
  font-size: 25rpx;
  color: #1f2722;
}

.hve-med-pill {
  flex: none;
  height: 54rpx;
  padding: 0 12rpx;
  border-radius: 10rpx;
  background: #ffffff;
  border: 1rpx solid #dde5df;
  display: flex;
  align-items: center;
}

.hve-med-pill__text {
  font-size: 22rpx;
  color: #344439;
  white-space: nowrap;
}

.hve-row-del {
  flex: none;
  width: 44rpx;
  height: 54rpx;
  line-height: 54rpx;
  text-align: center;
  font-size: 30rpx;
  color: #9ba39d;
}

/* 单行化验表 */
.hve-lab-table {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.hve-lab-line {
  display: flex;
  align-items: center;
  gap: 6rpx;
  padding: 6rpx 8rpx;
  border-radius: 12rpx;
  background: #f7f9f7;
  border: 1rpx solid #e6ece7;
}

.hve-lab-line--abn {
  background: #fff9f5;
  border-color: #f3d2be;
}

.hve-lab-cell {
  height: 56rpx;
  padding: 0 8rpx;
  font-size: 23rpx;
  color: #1f2722;
  background: #ffffff;
  border-radius: 8rpx;
  min-width: 0;
  box-sizing: border-box;
}

.hve-lab-cell--name {
  flex: 2.2;
}

.hve-lab-cell--val {
  flex: 1.1;
  text-align: right;
  font-weight: 600;
}

.hve-lab-cell--unit {
  flex: 0.9;
  font-size: 21rpx;
  color: #5c665f;
}

.hve-lab-flag {
  flex: none;
  padding: 0 10rpx;
  height: 54rpx;
  border-radius: 8rpx;
  background: #ffffff;
  border: 1rpx solid #e2e8e4;
  display: flex;
  align-items: center;
}

.hve-lab-flag--alert {
  font-size: 21rpx;
  font-weight: 700;
  color: #c1572a;
  white-space: nowrap;
}

.hve-lab-flag--norm {
  font-size: 21rpx;
  color: #5b665e;
  white-space: nowrap;
}

.hve-extras-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14rpx 18rpx;
  border-radius: 14rpx;
  background: #f6f8f6;
}

.hve-extras-text,
.hve-extras-icon {
  font-size: 24rpx;
  font-weight: 600;
  color: #556159;
}

.hve-extras-body {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.hve-photos {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.hve-photo {
  position: relative;
  width: 144rpx;
  height: 144rpx;
  border-radius: 16rpx;
  overflow: hidden;
  background: #f1f4f2;
}

.hve-photo-img {
  width: 100%;
  height: 100%;
}

.hve-photo-file {
  width: 100%;
  height: 100%;
  padding: 14rpx 10rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
  background: #eef4f7;
}

.hve-photo-file-ext {
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #1c5f87;
  background: #dbeaf4;
}

.hve-photo-file-name {
  font-size: 20rpx;
  color: #3a4f5e;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 120rpx;
}

.hve-photo-del {
  position: absolute;
  top: 4rpx;
  right: 4rpx;
  width: 36rpx;
  height: 36rpx;
  line-height: 34rpx;
  text-align: center;
  border-radius: 50%;
  background: rgba(20, 28, 22, 0.62);
  color: #ffffff;
  font-size: 24rpx;
}

.hve-photo-add {
  width: 144rpx;
  height: 144rpx;
  border-radius: 16rpx;
  border: 2rpx dashed #c8d3cb;
  background: #fafbfa;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
}

.hve-photo-add--busy {
  opacity: 0.6;
}

.hve-photo-add-plus {
  font-size: 38rpx;
  color: #5b6a5f;
  line-height: 1;
}

.hve-photo-add-text {
  font-size: 22rpx;
  color: #6b766e;
}

.hve-error {
  font-size: 24rpx;
  color: #c0392b;
}

.hve-footer {
  flex: none;
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #eff2ee;
  background: #ffffff;
}

.hve-btn {
  height: 84rpx;
  border-radius: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 27rpx;
  font-weight: 600;
}

.hve-btn--delete {
  padding: 0 30rpx;
  color: #b42318;
  background: #fef2f2;
}

.hve-btn--save {
  flex: 1;
  color: #ffffff;
  background: linear-gradient(135deg, #0f6b43 0%, #128a54 100%);
}

.hve-sheet--checkup .hve-btn--save {
  background: linear-gradient(135deg, #1c5f87 0%, #2a86bb 100%);
}

.hve-btn--disabled {
  opacity: 0.6;
}
</style>
