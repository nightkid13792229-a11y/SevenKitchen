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

      <!-- 顶部极简看病 | 检查切换（支持新建切换与已保存记录原子互转） -->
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
            <text>检查</text>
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
          <view class="hve-block">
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

          <template v-if="activeKind === 'medical'">
            <view class="hve-block">
              <text class="hve-label">狗狗怎么了（点选或写两句）</text>
              <view class="hve-chips hve-chips--symptom">
                <text
                  v-for="chip in symptomQuickChips"
                  :key="chip"
                  class="hve-chip hve-chip--symptom"
                  :class="{ 'hve-chip--symptom-on': isSymptomChipSelected(chip) }"
                  @tap="toggleSymptomChip(chip)"
                >{{ chip }}</text>
              </view>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.chiefComplaint"
                placeholder="例如：今早吐了两次黄水、精神不太好"
                placeholder-class="hve-ph"
                @input="onFieldInput('chiefComplaint', $event)"
              />
            </view>
          </template>

          <template v-else>
            <view class="hve-block">
              <text class="hve-label">检查类型</text>
              <picker
                mode="selector"
                :range="checkupScenarioLabels"
                :value="selectedCheckupScenarioIndex"
                :disabled="saving"
                @change="onCheckupScenarioPickerChange"
              >
                <view class="hve-picker">
                  <text class="hve-value">{{ selectedCheckupScenarioLabel }}</text>
                  <text class="hve-arrow">›</text>
                </view>
              </picker>
            </view>

            <view class="hve-block">
              <view class="hve-label-row">
                <text class="hve-label">检查结论（不确定可留空）</text>
              </view>
              <textarea
                class="hve-textarea"
                auto-height
                :cursor-spacing="120"
                :maxlength="-1"
                :disabled="saving"
                :value="form.findings"
                placeholder="选填，只传检查单/X光片也可以直接保存"
                placeholder-class="hve-ph"
                @input="onFieldInput('findings', $event)"
              />
            </view>
          </template>

          <!-- 原件、影像与症状短视频（后台自动归类，去掉逐张手动分类下拉） -->
          <view class="hve-block">
            <text class="hve-label">{{ attachmentsLabel }}</text>
            <text class="hve-att-hint">{{ attachmentHintText }}</text>
            <view class="hve-photos">
              <view
                v-for="(url, index) in form.attachments"
                :key="`${url}-${index}`"
                class="hve-photo-wrap"
              >
                <view class="hve-photo">
                  <image
                    v-if="isImageAttachment(url)"
                    class="hve-photo-img"
                    :src="url"
                    mode="aspectFill"
                    @tap="previewAttachment(url)"
                  />
                  <view
                    v-else-if="isVideoAttachment(url)"
                    class="hve-photo-file hve-photo-file--video"
                    @tap="previewAttachment(url)"
                  >
                    <image class="hve-photo-icon" src="/static/health-icons/video.png" mode="aspectFit" />
                    <text class="hve-photo-file-name">{{ attachmentFileName(url, index) }}</text>
                  </view>
                  <view
                    v-else
                    class="hve-photo-file"
                    @tap="previewAttachment(url)"
                  >
                    <image class="hve-photo-icon" src="/static/health-icons/doc.png" mode="aspectFit" />
                    <text class="hve-photo-file-name">{{ attachmentFileName(url, index) }}</text>
                  </view>
                  <text class="hve-photo-del" @tap.stop="removeAttachment(index)">×</text>
                </view>
              </view>

              <view
                class="hve-photo-add"
                :class="{ 'hve-photo-add--busy': uploading }"
                @tap="chooseAttachment"
              >
                <text class="hve-photo-add-plus">{{ uploading ? '…' : '＋' }}</text>
                <text class="hve-photo-add-text">{{ uploading ? '上传中' : '传图/视频' }}</text>
              </view>
            </view>
          </view>

          <!-- 两段式：去过医院再展开补充（医院 / 诊断 / 用药 / 复诊 / 医嘱） -->
          <template v-if="activeKind === 'medical'">
            <view class="hve-hospital-toggle" @tap="hospitalSectionOpen = !hospitalSectionOpen">
              <view class="hve-hospital-toggle__left">
                <text class="hve-hospital-toggle__title">去过医院？补充医院、诊断、用药与复诊</text>
                <text class="hve-hospital-toggle__sub">没去医院可直接点下方保存，以后随时补充</text>
              </view>
              <text class="hve-extras-icon">{{ hospitalSectionOpen ? '收起' : '展开' }}</text>
            </view>

            <view v-if="hospitalSectionOpen" class="hve-hospital-body">
              <view class="hve-block">
                <text class="hve-label">就诊医院</text>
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

              <view class="hve-block">
                <text class="hve-label">医生诊断（不确定可留空）</text>
                <textarea
                  class="hve-textarea"
                  auto-height
                  :cursor-spacing="120"
                  :maxlength="-1"
                  :disabled="saving"
                  :value="form.diagnosis"
                  placeholder="选填，医生还没确诊时不用填（如：急性肠胃炎）"
                  placeholder-class="hve-ph"
                  @input="onFieldInput('diagnosis', $event)"
                />
              </view>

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
                    <input
                      class="hve-med-dose"
                      type="text"
                      :cursor-spacing="120"
                      :disabled="saving"
                      :value="med.dose || ''"
                      placeholder="用量(选填)"
                      @input="onMedDoseInput(mIdx, $event)"
                    />
                    <picker
                      mode="selector"
                      :range="MED_USAGE_LABELS"
                      :value="medUsageIndex(med)"
                      :disabled="saving"
                      @change="onMedUsageChange(mIdx, $event)"
                    >
                      <view class="hve-med-pill">
                        <text class="hve-med-pill__text">{{ medUsageLabel(med) }}▾</text>
                      </view>
                    </picker>
                    <picker
                      v-if="shouldShowMedDays(med)"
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
            </view>
          </template>

          <template v-else>
            <view class="hve-hospital-toggle" @tap="hospitalSectionOpen = !hospitalSectionOpen">
              <view class="hve-hospital-toggle__left">
                <text class="hve-hospital-toggle__title">补充检查医院、医生建议与复查日</text>
                <text class="hve-hospital-toggle__sub">选填，可直接保存原件后随时补</text>
              </view>
              <text class="hve-extras-icon">{{ hospitalSectionOpen ? '收起' : '展开' }}</text>
            </view>

            <view v-if="hospitalSectionOpen" class="hve-hospital-body">
              <view class="hve-block">
                <text class="hve-label">检查医院</text>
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
            </view>
          </template>

          <!-- 化验指标：仅当已有化验数据（如 AI 识别或老记录）或用户主动点开时才显示，手动新建零打扰 -->
          <view v-if="showLabEditorSection" class="hve-block">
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
                class="hve-lab-row-wrap"
              >
                <view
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
                <text v-if="labList[itemIdx].refRange" class="hve-lab-ref">
                  参考范围：{{ labList[itemIdx].refRange }}
                </text>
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

            <view v-if="!showLabEditorSection" class="hve-block">
              <text class="hve-inline-add" @tap="openManualLabEditor">+ 手动补充化验指标</text>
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
  HEALTH_ATTACHMENT_HINT_TEXT,
  HEALTH_VISIT_DEFAULT_CHECKUP_TYPE,
  buildHealthAttachmentDisplayMeta,
  extractHealthAttachmentKey,
  formatHealthAttachmentCategoryLabel,
  formatHealthCheckupTypeLabel,
  getHealthAttachmentCategoryOptions,
  getHealthSymptomQuickChips,
  getHealthVisitCheckupScenarioOptions,
  getHealthVisitValidationError,
  getSelectableMedicalStatusOptions,
  isHealthVideoAttachment,
  normalizeHealthAttachmentList,
  normalizeStructuredAttachmentItems,
  normalizeStructuredMedicationItems,
  previewHealthAttachment,
  reattachLabRefRanges,
  readHealthAttachmentFileSize,
  resolveHealthAttachmentFileSizeError,
  resolveHealthAttachmentPreviewType,
  resolveHealthAttachmentSelectionError,
  resolveHealthAttachmentUploadErrorMessage,
  resolveHealthCheckupTypeValue,
  resolveHealthVideoDurationError,
  type HealthAttachmentCategory,
  type MedicationDailyFreq,
  type MedicationMode,
  type StructuredAttachmentItem,
  type StructuredMedicationItem,
} from '../../utils/health-records'
import {
  dedupeStructuredLabItems,
  formatStructuredLabItemsToText,
  isAbnormalLabFlag,
  normalizeStructuredLabItems,
  type StructuredLabItem,
} from '../../utils/lab-values'
import {
  SCAN_IMAGE_SIZE_TYPE,
  prepareScanImages,
} from '../../utils/scan-image'

const MAX_ATTACHMENT_PICK = 9
const MED_USAGE_OPTIONS: Array<{
  label: string
  mode?: MedicationMode
  freq?: MedicationDailyFreq | null
}> = [
  { label: '频次/用法', mode: undefined, freq: null },
  { label: '每日1次', mode: 'DAILY', freq: 1 },
  { label: '每日2次', mode: 'DAILY', freq: 2 },
  { label: '每日3次', mode: 'DAILY', freq: 3 },
  { label: '隔天1次', mode: 'EVERY_OTHER_DAY', freq: null },
  { label: '长期维持', mode: 'LONG_TERM', freq: 1 },
  { label: '按需使用', mode: 'AS_NEEDED', freq: null },
  { label: '医院已打针', mode: 'IN_CLINIC', freq: null },
]
const MED_USAGE_LABELS = MED_USAGE_OPTIONS.map((o) => o.label)
const MED_DAYS_VALUES: Array<number | null> = [null, 3, 5, 7, 10, 14, 21, 30]
const MED_DAYS_LABELS = ['天数', '3天', '5天', '7天', '10天', '14天', '21天', '30天']
const FLAG_CYCLE = ['正常', '偏高', '偏低', '阳性', '异常'] as const
const ATTACHMENT_CATEGORY_OPTIONS = getHealthAttachmentCategoryOptions()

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
const attachmentItems = ref<StructuredAttachmentItem[]>([])
const rawLabMode = ref(false)
const keyboardHeight = ref(0)
const symptomQuickChips = getHealthSymptomQuickChips()
const checkupScenarioOptions = getHealthVisitCheckupScenarioOptions()
const attachmentHintText = HEALTH_ATTACHMENT_HINT_TEXT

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
    return '编辑'
  }
  if (followUpHint.value) return '复诊'
  return '记录'
})
const hospitalSectionOpen = ref(false)
const manualLabEditorOpened = ref(false)
const showLabEditorSection = computed(() => (
  manualLabEditorOpened.value || labList.value.length > 0 || Boolean(form.labValues.trim())
))
const checkupScenarioLabels = computed(() =>
  checkupScenarioOptions.map((item) => item.label),
)
const selectedCheckupScenarioIndex = computed(() => {
  const idx = checkupScenarioOptions.findIndex((item) => item.value === form.checkupType)
  return idx >= 0 ? idx : 0
})
const selectedCheckupScenarioLabel = computed(() => {
  const matched = checkupScenarioOptions.find((item) => item.value === form.checkupType)
  if (matched) return matched.label
  return formatHealthCheckupTypeLabel(form.checkupType) || '常规体检'
})
function onCheckupScenarioPickerChange(event: any) {
  const idx = Number(event?.detail?.value)
  const picked = Number.isInteger(idx) ? checkupScenarioOptions[idx] : null
  if (picked) {
    selectCheckupScenario(picked.value)
  }
}
function openManualLabEditor() {
  manualLabEditorOpened.value = true
  if (labList.value.length === 0 && !rawLabMode.value) {
    addLabItem()
  }
}
const dateLabel = computed(() => (activeKind.value === 'checkup' ? '检查日期' : '就诊日期'))
const draftDate = computed(() => (activeKind.value === 'checkup' ? form.checkupDate : form.visitDate))
const attachmentsLabel = computed(() => (activeKind.value === 'checkup' ? '检查单、影像与视频' : '病历、检查单与症状视频'))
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
    attachmentItems: attachmentItems.value,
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
    const source = props.record || {}
    sessionUploadedUrls.value = Array.isArray((source as any).__sessionUploadedUrls)
      ? [...(source as any).__sessionUploadedUrls]
      : []
    activeKind.value = props.kind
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
    attachmentItems.value = normalizeStructuredAttachmentItems(
      source.attachmentItems,
      form.attachments,
      isMedical ? 'MEDICAL_DOC' : 'LAB_REPORT',
    )

    medList.value = normalizeStructuredMedicationItems(
      source.medicationItems,
      source.medications,
      form.visitDate || undefined,
    )

    const parsedLabs = dedupeStructuredLabItems(
      normalizeStructuredLabItems(source.labItems, form.labValues),
    )
    labList.value = parsedLabs
    labRefRangeCache.value = parsedLabs.filter((it) => Boolean(it.refRange))
    const hasComplexMultiPart = /(?:个数|浓度|百分比)\s*[:：]/.test(form.labValues)
    rawLabMode.value = hasComplexMultiPart

    const hasExtraContent = isMedical
      ? Boolean(form.exams.trim() || form.vitals.trim() || form.notes.trim())
      : Boolean(form.notes.trim())
    const hasHospitalContent = isMedical
      ? Boolean(
          form.hospitalName.trim() ||
          form.diagnosis.trim() ||
          form.treatment.trim() ||
          form.followUpDate.trim() ||
          medList.value.length > 0 ||
          followUpHint.value,
        )
      : Boolean(
          form.hospitalName.trim() ||
          form.recommendations.trim() ||
          form.followUpDate.trim(),
        )
    hospitalSectionOpen.value = hasHospitalContent
    manualLabEditorOpened.value = parsedLabs.length > 0 || Boolean(form.labValues.trim())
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
  const targetHasStage2 = next === 'medical'
    ? Boolean(
        form.hospitalName.trim() ||
        form.diagnosis.trim() ||
        form.treatment.trim() ||
        form.followUpDate.trim() ||
        medList.value.length > 0,
      )
    : Boolean(
        form.hospitalName.trim() ||
        form.recommendations.trim() ||
        form.followUpDate.trim(),
      )
  if (targetHasStage2) {
    hospitalSectionOpen.value = true
  }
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

function selectCheckupScenario(value: string) {
  if (props.saving) return
  form.checkupType = value
}

function isSymptomChipSelected(chip: string): boolean {
  return form.chiefComplaint.includes(chip)
}

function toggleSymptomChip(chip: string) {
  if (props.saving) return
  const current = form.chiefComplaint.trim()
  if (!current) {
    form.chiefComplaint = chip
    validationError.value = ''
    return
  }
  const parts = current
    .split(/[、，,；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.includes(chip)) {
    form.chiefComplaint = parts.filter((s) => s !== chip).join('、')
  } else {
    form.chiefComplaint = [...parts, chip].join('、')
  }
  validationError.value = ''
}

// ── 紧凑单行用药编辑（支持临床用法 mode + 单次用量 dose） ────────────────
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

function onMedDoseInput(index: number, event: any) {
  const cur = medList.value[index]
  if (!cur) return
  medList.value[index] = { ...cur, dose: String(event?.detail?.value ?? '') }
}

function shouldShowMedDays(med: StructuredMedicationItem): boolean {
  return med.mode !== 'IN_CLINIC' && med.mode !== 'LONG_TERM'
}

function medUsageIndex(med: StructuredMedicationItem): number {
  if (med.mode === 'IN_CLINIC') return 7
  if (med.mode === 'AS_NEEDED') return 6
  if (med.mode === 'LONG_TERM') return 5
  if (med.mode === 'EVERY_OTHER_DAY') return 4
  if (med.freq === 3) return 3
  if (med.freq === 2) return 2
  if (med.freq === 1) return 1
  return 0
}

function medUsageLabel(med: StructuredMedicationItem): string {
  return MED_USAGE_LABELS[medUsageIndex(med)] || '频次/用法'
}

function onMedUsageChange(index: number, event: any) {
  const cur = medList.value[index]
  if (!cur) return
  const picked = MED_USAGE_OPTIONS[Number(event?.detail?.value)] || MED_USAGE_OPTIONS[0]
  medList.value[index] = {
    ...cur,
    mode: picked.mode,
    freq: picked.freq ?? null,
    days:
      picked.mode === 'IN_CLINIC' || picked.mode === 'LONG_TERM'
        ? null
        : cur.days,
  }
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

const labRefRangeCache = ref<StructuredLabItem[]>([])

// ── 紧凑单行化验编辑（与原文模式无损切换，保留原始仪器 refRange） ──────
function toggleLabEditMode() {
  if (rawLabMode.value) {
    const reparsed = dedupeStructuredLabItems(normalizeStructuredLabItems(undefined, form.labValues))
    labList.value = reattachLabRefRanges(reparsed, labRefRangeCache.value)
    rawLabMode.value = false
  } else {
    const withRefs = labList.value.filter((it) => Boolean(it.refRange))
    if (withRefs.length > 0) {
      labRefRangeCache.value = [...withRefs, ...labRefRangeCache.value]
    }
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

// ── 原件、影像与 15 秒内症状短视频上传 ─────────────────────────
function isImageAttachment(url: string): boolean {
  return resolveHealthAttachmentPreviewType(url) === 'image'
}

function isVideoAttachment(url: string): boolean {
  return isHealthVideoAttachment(url)
}

function attachmentItemAt(url: string, index: number): StructuredAttachmentItem | null {
  return (
    attachmentItems.value[index] && attachmentItems.value[index].url === url
      ? attachmentItems.value[index]
      : attachmentItems.value.find((it) => it.url === url) || null
  )
}

function attachmentCategoryLabel(url: string, index: number): string {
  const item = attachmentItemAt(url, index)
  if (isVideoAttachment(url)) return '症状视频'
  return formatHealthAttachmentCategoryLabel(
    item?.category || (activeKind.value === 'checkup' ? 'LAB_REPORT' : 'MEDICAL_DOC'),
  )
}

function cycleAttachmentCategory(index: number) {
  if (props.saving || uploading.value) return
  const url = form.attachments[index]
  if (!url || isVideoAttachment(url)) return
  const aligned = normalizeStructuredAttachmentItems(
    attachmentItems.value,
    form.attachments,
    activeKind.value === 'checkup' ? 'LAB_REPORT' : 'MEDICAL_DOC',
  )
  const current = aligned[index]?.category || 'MEDICAL_DOC'
  const nonVideo = ATTACHMENT_CATEGORY_OPTIONS.filter((o) => o.value !== 'SYMPTOM_VIDEO')
  const pos = nonVideo.findIndex((o) => o.value === current)
  const nextCat = nonVideo[(pos + 1) % nonVideo.length]?.value || 'MEDICAL_DOC'
  aligned[index] = { ...aligned[index], url, category: nextCat }
  attachmentItems.value = aligned
}

function attachmentFileName(url: string, index: number): string {
  return buildHealthAttachmentDisplayMeta(url, index, attachmentItemAt(url, index)).title
}

function attachmentShortExt(url: string, index: number): string {
  return buildHealthAttachmentDisplayMeta(url, index, attachmentItemAt(url, index)).shortExt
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
  attachmentItems.value = attachmentItems.value.filter((it) => it.url !== removedUrl)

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
      itemList: [
        '拍照片 / 从相册选高清原图',
        '拍/选症状短视频（15秒内，如咳嗽/抽搐/跛行）',
        '从微信聊天选图或文档（PDF / Word / Excel）',
      ],
      success: (res: any) => resolve(res.tapIndex),
      fail: () => resolve(null),
    } as any)
  })
  if (tapIndex == null) return

  const selectedFiles =
    tapIndex === 0
      ? await chooseImageFiles()
      : tapIndex === 1
        ? await chooseVideoFiles()
        : await chooseDocumentFiles()
  if (selectedFiles.length === 0) return

  const accepted: Array<{
    path: string
    name: string
    size: number | null
    kind: 'image' | 'document' | 'video'
    durationSec?: number
  }> = []
  const rejected: string[] = []

  for (const file of selectedFiles) {
    const selectionError = resolveHealthAttachmentSelectionError(file.kind, file.name)
    const fileSizeError = resolveHealthAttachmentFileSizeError(file.size, file.kind)
    const durationError =
      file.kind === 'video' ? resolveHealthVideoDurationError(file.durationSec) : null
    if (selectionError || fileSizeError || durationError) {
      rejected.push(`${file.name}：${durationError || selectionError || fileSizeError}`)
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
          const defaultCat: HealthAttachmentCategory =
            file.kind === 'video'
              ? 'SYMPTOM_VIDEO'
              : activeKind.value === 'checkup'
                ? form.checkupType === 'IMAGING'
                  ? 'IMAGING'
                  : form.checkupType === 'ALLERGY' || form.checkupType === 'GENETIC'
                    ? 'SPECIAL_REPORT'
                    : 'LAB_REPORT'
                : 'MEDICAL_DOC'
          form.attachments = [...form.attachments, uploaded.url]
          attachmentItems.value = [
            ...attachmentItems.value,
            {
              url: uploaded.url,
              category: defaultCat,
              ...(file.durationSec ? { durationSec: file.durationSec } : {}),
            },
          ]
          sessionUploadedUrls.value = [...sessionUploadedUrls.value, uploaded.url]
          added += 1
        }
      } catch (error: any) {
        rejected.push(`${file.name}：${resolveHealthAttachmentUploadErrorMessage(error)}`)
      }
    }
    uni.hideLoading()

    if (added > 0) {
      uni.showToast({ title: added > 1 ? `已添加 ${added} 份资料` : '资料已添加', icon: 'none' })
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
  return new Promise<Array<{ path: string; name: string; size: number | null; kind: 'image' }>>((resolve) => {
    uni.chooseImage({
      count: MAX_ATTACHMENT_PICK,
      // 保留医疗高清分辨率，经 prepareScanImages 控宽 2000px，避免微信 compressed 压糊 X 光片和化验单小字
      sizeType: SCAN_IMAGE_SIZE_TYPE,
      sourceType: ['album', 'camera'],
      success: async (res: any) => {
        const rawPaths: string[] = Array.isArray(res.tempFilePaths)
          ? res.tempFilePaths.filter(Boolean)
          : []
        let finalPaths = rawPaths
        try {
          const prepared = await prepareScanImages(rawPaths)
          if (prepared.length === rawPaths.length) {
            finalPaths = prepared
          }
        } catch {
          finalPaths = rawPaths
        }
        const files = await Promise.all(
          finalPaths.map(async (filePath: string, position: number) => {
            const size = await readHealthAttachmentFileSize(filePath)
            const origName = rawPaths[position]?.split('/').pop() || `image-${position + 1}.jpg`
            const lowerOrig = origName.toLowerCase()
            return {
              path: filePath,
              name: /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/.test(lowerOrig)
                ? origName
                : `${origName}.jpg`,
              size,
              kind: 'image' as const,
            }
          }),
        )
        resolve(files)
      },
      fail: () => resolve([]),
    })
  })
}

function readLocalVideoDurationSec(filePath: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    const getInfo = (uni as any).getVideoInfo
    if (typeof getInfo !== 'function' || !filePath) {
      resolve(undefined)
      return
    }
    getInfo({
      src: filePath,
      success: (info: any) => {
        const dur = Number(info?.duration)
        resolve(Number.isFinite(dur) && dur > 0 ? Math.max(1, Math.round(dur)) : undefined)
      },
      fail: () => resolve(undefined),
    })
  })
}

function chooseVideoFiles() {
  return new Promise<
    Array<{
      path: string
      name: string
      size: number | null
      kind: 'video'
      durationSec?: number
    }>
  >((resolve) => {
    uni.chooseVideo({
      sourceType: ['album', 'camera'],
      maxDuration: 15,
      compressed: true,
      success: async (res: any) => {
        const tempPath = String(res?.tempFilePath || '')
        if (!tempPath) {
          resolve([])
          return
        }
        const reportedSize = typeof res?.size === 'number' ? res.size : null
        const size = reportedSize ?? (await readHealthAttachmentFileSize(tempPath))
        const duration =
          typeof res?.duration === 'number' && res.duration > 0
            ? Math.max(1, Math.round(res.duration))
            : undefined
        const rawName = tempPath.split('/').pop() || ['symptom_clip', 'mp4'].join('.')
        const lowerRaw = rawName.toLowerCase()
        const name = /\.(mp4|mov|m4v|webm)$/.test(lowerRaw) ? rawName : `${rawName}.mp4`
        resolve([{ path: tempPath, name, size, kind: 'video', durationSec: duration }])
      },
      fail: () => resolve([]),
    })
  })
}

function chooseDocumentFiles() {
  return new Promise<
    Array<{
      path: string
      name: string
      size: number | null
      kind: 'image' | 'document' | 'video'
      durationSec?: number
    }>
  >((resolve) => {
    uni.chooseMessageFile({
      count: MAX_ATTACHMENT_PICK,
      type: 'all',
      success: async (res: any) => {
        const list = Array.isArray(res.tempFiles) ? res.tempFiles : []
        const files = await Promise.all(
          list
            .filter((file: any) => file?.path)
            .map(async (file: any, position: number) => {
              const reportedFileSize = typeof file.size === 'number' ? file.size : null
              const size = reportedFileSize ?? await readHealthAttachmentFileSize(file.path)
              const name = String(file.name || file.path.split('/').pop() || `document-${position + 1}.pdf`)
              const lower = name.toLowerCase()
              const kind: 'image' | 'document' | 'video' = /\.(mp4|mov|m4v|webm)$/.test(lower)
                ? 'video'
                : /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/.test(lower)
                  ? 'image'
                  : 'document'
              const durationSec =
                kind === 'video' ? await readLocalVideoDurationSec(file.path) : undefined
              return {
                path: file.path,
                name,
                size,
                kind,
                durationSec,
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

  let resolvedLabItems: StructuredLabItem[] = []
  let resolvedLabValues = ''
  if (rawLabMode.value) {
    resolvedLabValues = form.labValues.trim()
    resolvedLabItems = resolvedLabValues
      ? reattachLabRefRanges(
          dedupeStructuredLabItems(normalizeStructuredLabItems(undefined, resolvedLabValues)),
          labRefRangeCache.value,
        )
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

  const prevEntrySource = props.record?.entrySource
  const resolvedEntrySource =
    prevEntrySource === 'REPORT_AI' || prevEntrySource === 'MIXED'
      ? 'MIXED'
      : 'OWNER'
  const alignedAttachmentItems = normalizeStructuredAttachmentItems(
    attachmentItems.value,
    form.attachments,
    activeKind.value === 'checkup' ? 'LAB_REPORT' : 'MEDICAL_DOC',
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
    entrySource: resolvedEntrySource,
    attachments: [...form.attachments],
    attachmentItems: alignedAttachmentItems,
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
  const originalUrls = form.id
    ? new Set(normalizeHealthAttachmentList(props.record?.attachments))
    : new Set<string>()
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

.hve-med-dose {
  width: 132rpx;
  height: 62rpx;
  padding: 0 12rpx;
  border-radius: 12rpx;
  background: #f5f7f5;
  font-size: 23rpx;
  color: #1e2620;
  box-sizing: border-box;
}

.hve-att-hint {
  display: block;
  margin-bottom: 14rpx;
  font-size: 22rpx;
  line-height: 1.45;
  color: #7c877e;
}

.hve-photo-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
}

.hve-photo-cat {
  font-size: 20rpx;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  background: #eef3ef;
  color: #2c523d;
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
  flex-wrap: wrap;
  gap: 12rpx;
}

.hve-chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #5c665f;
  background: #f2f5f2;
  border: 1rpx solid transparent;
}

.hve-chips--symptom {
  margin-bottom: 14rpx;
}

.hve-chip--symptom {
  background: #f4f7f4;
  border-color: #dce4dd;
  color: #3a4a3f;
}

.hve-chip--symptom-on {
  background: #e7f4ec;
  border-color: #0f6b43;
  color: #0f6b43;
  font-weight: 600;
}

.hve-chip--on-checkup {
  background: #e9f3fa;
  border-color: #1c6591;
  color: #1c6591;
  font-weight: 600;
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

.hve-photo-file--video {
  background: #e9f3ee;
  color: #1e3a2f;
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

.hve-lab-row-wrap {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.hve-lab-ref {
  padding-left: 12rpx;
  font-size: 20rpx;
  color: #6b7b72;
}

.hve-hospital-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 22rpx 24rpx;
  border-radius: 20rpx;
  background: #f5f8f2;
  border: 2rpx solid #e1e9dc;
}

.hve-hospital-toggle__left {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
  flex: 1;
}

.hve-hospital-toggle__title {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.hve-hospital-toggle__sub {
  font-size: 22rpx;
  color: #6b7b72;
}

.hve-hospital-body {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  padding: 22rpx 20rpx;
  border-radius: 20rpx;
  background: #fafbf8;
  border: 2rpx solid #e8efe3;
}

.hve-photo-icon {
  width: 40rpx;
  height: 40rpx;
  display: block;
}
</style>
