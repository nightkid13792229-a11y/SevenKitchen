<template>
  <view v-if="visible" class="hv-editor" :class="`hv-editor--${kind}`">
    <view class="hv-editor__card">
      <view class="hv-editor__head">
        <text class="hv-editor__title">{{ editorTitle }}</text>
        <text class="hv-editor__close" @tap="onCancelTap">取消</text>
      </view>

      <!-- 核心字段：日期 + 诊断/结论 +（就诊）症状/状态/医嘱/用药 /（体检）建议 -->
      <view class="hv-editor__block">
        <view class="hv-editor__label-row">
          <text class="hv-editor__label">{{ dateLabel }}</text>
          <text class="hv-editor__req">*</text>
        </view>
        <picker mode="date" :disabled="saving" :value="draftDate" @change="onDateChange">
          <view class="hv-editor__field hv-editor__field--picker">
            <text :class="draftDate ? 'hv-editor__date' : 'hv-editor__ph'">
              {{ draftDate || '点击选择日期' }}
            </text>
            <text class="hv-editor__arrow">选择 ›</text>
          </view>
        </picker>
      </view>

      <template v-if="kind === 'medical'">
        <view class="hv-editor__block">
          <view class="hv-editor__label-row">
            <text class="hv-editor__label">医生诊断</text>
            <text class="hv-editor__req">*</text>
            <text class="hv-editor__label-tip">症状或医生诊断至少填一项（或上传原件）</text>
          </view>
          <textarea
            class="hv-editor__textarea"
            auto-height
            :maxlength="-1"
            :disabled="saving"
            :value="form.diagnosis"
            placeholder="例如：急性肠胃炎、胆汁淤积"
            placeholder-class="hv-editor__ph"
            @input="onFieldInput('diagnosis', $event)"
          />
        </view>

        <view class="hv-editor__block">
          <view class="hv-editor__label-row">
            <text class="hv-editor__label">症状</text>
          </view>
          <textarea
            class="hv-editor__textarea"
            auto-height
            :maxlength="-1"
            :disabled="saving"
            :value="form.chiefComplaint"
            placeholder="例如：呕吐、拉稀、精神差"
            placeholder-class="hv-editor__ph"
            @input="onFieldInput('chiefComplaint', $event)"
          />
        </view>

        <view class="hv-editor__block">
          <view class="hv-editor__label-row">
            <text class="hv-editor__label">当前状态（选填）</text>
          </view>
          <view class="hv-editor__chips">
            <text
              v-for="option in statusOptions"
              :key="option.value"
              class="hv-editor__chip"
              :class="[
                form.status === option.value ? `hv-editor__chip--on-${option.tone}` : '',
              ]"
              @tap="toggleStatus(option.value)"
            >{{ option.label }}</text>
          </view>
        </view>

        <view class="hv-editor__block">
          <view class="hv-editor__label-row">
            <text class="hv-editor__label">医嘱</text>
          </view>
          <textarea
            class="hv-editor__textarea"
            auto-height
            :maxlength="-1"
            :disabled="saving"
            :value="form.treatment"
            placeholder="例如：清淡饮食，按时吃药，两周后复查"
            placeholder-class="hv-editor__ph"
            @input="onFieldInput('treatment', $event)"
          />
        </view>

        <view class="hv-editor__block">
          <view class="hv-editor__label-row">
            <text class="hv-editor__label">用药</text>
          </view>
          <textarea
            class="hv-editor__textarea"
            auto-height
            :maxlength="-1"
            :disabled="saving"
            :value="form.medications"
            placeholder="多个用顿号隔开，例如：速诺 1片/次 每日2次、胃复安"
            placeholder-class="hv-editor__ph"
            @input="onFieldInput('medications', $event)"
          />
        </view>
      </template>

      <template v-else>
        <view class="hv-editor__block">
          <view class="hv-editor__label-row">
            <text class="hv-editor__label">检查结论</text>
            <text class="hv-editor__req">*</text>
            <text class="hv-editor__label-tip">检查结论或医生建议至少填一项（或留档原件）</text>
          </view>
          <textarea
            class="hv-editor__textarea"
            auto-height
            :maxlength="-1"
            :disabled="saving"
            :value="form.findings"
            placeholder="例如：血常规正常，ALT 轻度偏高"
            placeholder-class="hv-editor__ph"
            @input="onFieldInput('findings', $event)"
          />
        </view>

        <view class="hv-editor__block">
          <view class="hv-editor__label-row">
            <text class="hv-editor__label">医生建议</text>
          </view>
          <textarea
            class="hv-editor__textarea"
            auto-height
            :maxlength="-1"
            :disabled="saving"
            :value="form.recommendations"
            placeholder="例如：两周后复查，注意饮水"
            placeholder-class="hv-editor__ph"
            @input="onFieldInput('recommendations', $event)"
          />
        </view>
      </template>

      <!-- 更多选填（手动新建时折叠不吓人；编辑或 AI 识别有内容时自动展开方便核对） -->
      <view class="hv-editor__extras-toggle" @tap="extrasOpen = !extrasOpen">
        <text class="hv-editor__extras-text">{{ extrasToggleLabel }}</text>
        <text class="hv-editor__extras-icon">{{ extrasOpen ? '▴' : '▾' }}</text>
      </view>

      <view v-if="extrasOpen" class="hv-editor__extras-body">
        <template v-if="kind === 'medical'">
          <view class="hv-editor__block">
            <text class="hv-editor__label">这次做的检查</text>
            <textarea
              class="hv-editor__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.exams"
              placeholder="例如：全腹部彩超、血常规、生化、CRP"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('exams', $event)"
            />
          </view>

          <view class="hv-editor__block">
            <text class="hv-editor__label">化验数据</text>
            <textarea
              class="hv-editor__textarea hv-editor__textarea--tall"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.labValues"
              placeholder="化验单上的数值，一行一项，例如：肌酐 72.2 umol/L"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('labValues', $event)"
            />
          </view>

          <view class="hv-editor__block">
            <text class="hv-editor__label">体征</text>
            <textarea
              class="hv-editor__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.vitals"
              placeholder="例如：体温 38.4℃、体重 6.7kg、BCS 3"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('vitals', $event)"
            />
          </view>

          <view class="hv-editor__block">
            <text class="hv-editor__label">补充说明</text>
            <textarea
              class="hv-editor__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.notes"
              placeholder="报告上还有该记下来的？例如：样本存在异常：溶血+"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('notes', $event)"
            />
          </view>

          <view class="hv-editor__block">
            <view class="hv-editor__label-row">
              <text class="hv-editor__label">复查日期</text>
              <text
                v-if="form.followUpDate"
                class="hv-editor__clear"
                @tap="clearFollowUpDate"
              >清空</text>
            </view>
            <picker mode="date" :disabled="saving" :value="form.followUpDate" @change="onFollowUpDateChange">
              <view class="hv-editor__field hv-editor__field--picker">
                <text :class="form.followUpDate ? 'hv-editor__date' : 'hv-editor__ph'">
                  {{ form.followUpDate || '选填：需要复查时选择日期' }}
                </text>
                <text class="hv-editor__arrow">选择 ›</text>
              </view>
            </picker>
          </view>

          <view class="hv-editor__block">
            <text class="hv-editor__label">接诊兽医</text>
            <input
              class="hv-editor__input"
              type="text"
              :disabled="saving"
              :value="form.veterinarian"
              placeholder="选填：医生姓名"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('veterinarian', $event)"
            />
          </view>
        </template>

        <template v-else>
          <view class="hv-editor__block">
            <text class="hv-editor__label">化验数据</text>
            <textarea
              class="hv-editor__textarea hv-editor__textarea--tall"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.labValues"
              placeholder="化验单上的数值，一行一项，例如：肌酐 72.2 umol/L"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('labValues', $event)"
            />
          </view>

          <view class="hv-editor__block">
            <text class="hv-editor__label">补充说明</text>
            <textarea
              class="hv-editor__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.notes"
              placeholder="报告上还有该记下来的？例如：样本存在异常：溶血+、影像部位等"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('notes', $event)"
            />
          </view>

          <view class="hv-editor__block">
            <text class="hv-editor__label">体检类型</text>
            <picker
              mode="selector"
              :disabled="saving"
              :range="checkupTypeLabels"
              :value="checkupTypeIndex"
              @change="onCheckupTypeChange"
            >
              <view class="hv-editor__field hv-editor__field--picker">
                <text class="hv-editor__date">{{ checkupTypeDisplayLabel }}</text>
                <text class="hv-editor__arrow">选择 ›</text>
              </view>
            </picker>
          </view>

          <view class="hv-editor__block">
            <text class="hv-editor__label">接诊兽医</text>
            <input
              class="hv-editor__input"
              type="text"
              :disabled="saving"
              :value="form.veterinarian"
              placeholder="选填：医生姓名"
              placeholder-class="hv-editor__ph"
              @input="onFieldInput('veterinarian', $event)"
            />
          </view>
        </template>
      </view>

      <!-- 病历 / 体检原件上传与微缩略图管理 -->
      <view class="hv-editor__block">
        <text class="hv-editor__label">{{ attachmentsLabel }}</text>
        <view class="hv-editor__photos">
          <view
            v-for="(url, index) in form.attachments"
            :key="`${url}-${index}`"
            class="hv-editor__photo"
          >
            <image
              v-if="isImageAttachment(url)"
              class="hv-editor__photo-img"
              :src="url"
              mode="aspectFill"
              @tap="previewAttachment(url)"
            />
            <view
              v-else
              class="hv-editor__photo-file"
              @tap="previewAttachment(url)"
            >
              <text class="hv-editor__photo-file-icon">📄</text>
              <text class="hv-editor__photo-file-name">{{ attachmentFileName(url, index) }}</text>
            </view>
            <text class="hv-editor__photo-del" @tap.stop="removeAttachment(index)">×</text>
          </view>

          <view
            class="hv-editor__photo-add"
            :class="{ 'hv-editor__photo-add--busy': uploading }"
            @tap="chooseAttachment"
          >
            <text class="hv-editor__photo-add-plus">{{ uploading ? '…' : '＋' }}</text>
            <text class="hv-editor__photo-add-text">{{ uploading ? '上传中' : '添加' }}</text>
          </view>
        </view>
      </view>

      <text v-if="displayError" class="hv-editor__error">{{ displayError }}</text>

      <!-- 底部操作：显式保存 + 删除收在编辑态底部（需二次确认） -->
      <view class="hv-editor__actions">
        <view
          class="hv-editor__save"
          :class="{ 'hv-editor__save--disabled': saving || uploading }"
          @tap="onSaveTap"
        >
          <text class="hv-editor__save-text">{{ saving ? '保存中…' : '保存这条记录' }}</text>
        </view>

        <view
          v-if="isEditingSavedRecord"
          class="hv-editor__delete"
          :class="{ 'hv-editor__delete--disabled': saving || uploading }"
          @tap="onRemoveTap"
        >
          <text class="hv-editor__delete-text">删除这条记录</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { dogApi } from '../../api/dogs'
import { todayDateText } from '../../utils/date'
import {
  HEALTH_VISIT_DEFAULT_CHECKUP_TYPE,
  buildHealthAttachmentDisplayMeta,
  extractHealthAttachmentKey,
  formatHealthCheckupTypeLabel,
  getHealthCheckupTypeOptions,
  getHealthVisitValidationError,
  getSelectableMedicalStatusOptions,
  normalizeHealthAttachmentList,
  previewHealthAttachment,
  readHealthAttachmentFileSize,
  resolveHealthAttachmentFileSizeError,
  resolveHealthAttachmentPreviewType,
  resolveHealthAttachmentSelectionError,
  resolveHealthAttachmentUploadErrorMessage,
  resolveHealthCheckupTypeValue,
} from '../../utils/health-records'

const MAX_ATTACHMENT_PICK = 9
const ATTACHMENT_HINT_TEXT = '图片或 PDF，单个不超过 10MB'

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
  (event: 'save', payload: Record<string, any>, recordId: string): void
  (event: 'remove', record: Record<string, any>): void
  (event: 'cancel'): void
  (event: 'dirty-change', dirty: boolean): void
  (event: 'uploading-change', uploading: boolean): void
}>()

const extrasOpen = ref(false)
const uploading = ref(false)
const validationError = ref('')
const initialSnapshot = ref('')
const sessionUploadedUrls = ref<string[]>([])

const form = reactive({
  id: '',
  visitDate: '',
  checkupDate: '',
  checkupType: HEALTH_VISIT_DEFAULT_CHECKUP_TYPE,
  diagnosis: '',
  chiefComplaint: '',
  status: 'PENDING_CONFIRMATION',
  treatment: '',
  medications: '',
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
const checkupTypeOptions = getHealthCheckupTypeOptions()
const checkupTypeLabels = computed(() => checkupTypeOptions.map((item) => item.label))
const checkupTypeIndex = computed(() => {
  const index = checkupTypeOptions.findIndex((item) => item.value === form.checkupType)
  return index >= 0 ? index : 0
})
const checkupTypeDisplayLabel = computed(() =>
  formatHealthCheckupTypeLabel(form.checkupType) || '常规体检',
)

const isEditingSavedRecord = computed(() => Boolean(form.id))
const editorTitle = computed(() => {
  const action = isEditingSavedRecord.value ? '编辑' : '新增'
  return props.kind === 'checkup' ? `${action}体检记录` : `${action}就诊记录`
})
const dateLabel = computed(() => (props.kind === 'checkup' ? '体检日期' : '就诊日期'))
const draftDate = computed(() => (props.kind === 'checkup' ? form.checkupDate : form.visitDate))
const attachmentsLabel = computed(() =>
  props.kind === 'checkup' ? '体检报告与影像原件' : '病历与化验原件',
)
const extrasToggleLabel = computed(() => {
  const prefix = extrasOpen.value ? '收起更多选填' : '展开更多选填'
  return props.kind === 'checkup'
    ? `${prefix}（化验数据 / 补充说明 / 体检类型 / 兽医）`
    : `${prefix}（检查项目 / 化验数据 / 体征 / 补充说明）`
})
const displayError = computed(() => validationError.value || props.serverError || '')

function snapshotForm(): string {
  return JSON.stringify({
    visitDate: form.visitDate,
    checkupDate: form.checkupDate,
    checkupType: form.checkupType,
    diagnosis: form.diagnosis,
    chiefComplaint: form.chiefComplaint,
    status: form.status,
    treatment: form.treatment,
    medications: form.medications,
    exams: form.exams,
    labValues: form.labValues,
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
    form.diagnosis.trim() ||
    form.chiefComplaint.trim() ||
    form.treatment.trim() ||
    form.medications.trim() ||
    form.exams.trim() ||
    form.labValues.trim() ||
    form.vitals.trim() ||
    form.findings.trim() ||
    form.recommendations.trim() ||
    form.notes.trim() ||
    form.followUpDate.trim() ||
    form.veterinarian.trim() ||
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
    form.diagnosis = String(source.diagnosis || '')
    form.chiefComplaint = String(source.chiefComplaint || '')
    form.status = String(source.status || 'PENDING_CONFIRMATION').trim() || 'PENDING_CONFIRMATION'
    form.treatment = String(source.treatment || '')
    form.medications = Array.isArray(source.medications)
      ? source.medications.map((item: unknown) => String(item || '').trim()).filter(Boolean).join('、')
      : String(source.medications || '')
    form.exams = String(source.exams || '')
    form.labValues = String(source.labValues || '')
    form.vitals = String(source.vitals || '')
    form.findings = String(source.findings || '')
    form.recommendations = String(source.recommendations || '')
    form.notes = String(source.notes || '')
    form.followUpDate = String(source.followUpDate || '').slice(0, 10)
    form.veterinarian = String(source.veterinarian || '')
    form.attachments = normalizeHealthAttachmentList(source.attachments)

    // 有选填字段已有内容（例如编辑旧记录、或 AI 识别刚填进来的），自动展开方便核对
    const hasExtraContent = isMedical
      ? Boolean(
          form.exams.trim() ||
          form.labValues.trim() ||
          form.vitals.trim() ||
          form.notes.trim() ||
          form.followUpDate.trim() ||
          form.veterinarian.trim(),
        )
      : Boolean(
          form.labValues.trim() ||
          form.notes.trim() ||
          form.veterinarian.trim() ||
          (form.checkupType && form.checkupType !== HEALTH_VISIT_DEFAULT_CHECKUP_TYPE),
        )
    extrasOpen.value = hasExtraContent
    validationError.value = ''
    initialSnapshot.value = snapshotForm()
  },
  { immediate: true },
)

function onDateChange(event: any) {
  const value = String(event?.detail?.value || '')
  if (props.kind === 'checkup') {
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

function onCheckupTypeChange(event: any) {
  const index = Number(event?.detail?.value)
  const option = Number.isInteger(index) ? checkupTypeOptions[index] : null
  if (option) {
    form.checkupType = option.value
  }
}

type TextFieldKey =
  | 'diagnosis'
  | 'chiefComplaint'
  | 'treatment'
  | 'medications'
  | 'exams'
  | 'labValues'
  | 'vitals'
  | 'findings'
  | 'recommendations'
  | 'notes'
  | 'veterinarian'

function onFieldInput(key: TextFieldKey, event: any) {
  form[key] = String(event?.detail?.value ?? '')
  validationError.value = ''
}

function toggleStatus(value: 'TREATING' | 'CHRONIC' | 'RECOVERED') {
  if (props.saving) return
  form.status = form.status === value ? 'PENDING_CONFIRMATION' : value
}

function isImageAttachment(url: string): boolean {
  return resolveHealthAttachmentPreviewType(url) === 'image'
}

function attachmentFileName(url: string, index: number): string {
  const meta = buildHealthAttachmentDisplayMeta(url, index)
  return meta.title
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
      content: '删掉之后要从这里重新上传。原件还在你手机里，但档案里就没有了。',
      confirmText: '删除',
      cancelText: '先不删',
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
    void dogApi.deleteHealthAttachment(props.uploadType, removedKey).catch(() => {})
  }
}

async function chooseAttachment() {
  if (props.saving || uploading.value) return

  const tapIndex = await new Promise<number | null>((resolve) => {
    uni.showActionSheet({
      itemList: ['上传图片', '上传 PDF'],
      alertText: ATTACHMENT_HINT_TEXT,
      success: (res: any) => resolve(res.tapIndex),
      fail: () => resolve(null),
    } as any)
  })
  if (tapIndex == null) return

  const selectedFiles = tapIndex === 0 ? await chooseImageFiles() : await choosePdfFiles()
  if (selectedFiles.length === 0) return

  const fileKind = tapIndex === 0 ? 'image' : 'pdf'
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
    uni.showToast({ title: rejected[0] || '这些文件都传不了', icon: 'none', duration: 3000 })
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
        const uploaded = await dogApi.uploadHealthAttachment(props.uploadType, file.path)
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
        uni.showToast({ title: `有 ${rejected.length} 个没能上传：${rejected[0]}`, icon: 'none', duration: 3500 })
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

function choosePdfFiles() {
  return new Promise<{ path: string; name: string; size: number | null }[]>((resolve) => {
    uni.chooseMessageFile({
      count: MAX_ATTACHMENT_PICK,
      type: 'file',
      extension: ['pdf'],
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

function onSaveTap() {
  if (props.saving || uploading.value) {
    if (uploading.value) {
      uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    }
    return
  }

  const candidate: Record<string, any> = {
    ...(props.record || {}),
    id: form.id || undefined,
    visitDate: form.visitDate,
    checkupDate: form.checkupDate,
    checkupType: form.checkupType,
    diagnosis: form.diagnosis,
    chiefComplaint: form.chiefComplaint,
    status: form.status,
    treatment: form.treatment,
    medications: form.medications,
    exams: form.exams,
    labValues: form.labValues,
    vitals: form.vitals,
    findings: form.findings,
    recommendations: form.recommendations,
    notes: form.notes,
    followUpDate: form.followUpDate,
    veterinarian: form.veterinarian,
    attachments: [...form.attachments],
  }

  const err = getHealthVisitValidationError(props.kind, candidate)
  if (err) {
    validationError.value = err
    uni.showToast({ title: err, icon: 'none', duration: 2200 })
    return
  }

  emit('save', candidate, form.id)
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
  for (const url of leftovers) {
    const key = extractHealthAttachmentKey(url)
    if (key) {
      void dogApi.deleteHealthAttachment(props.uploadType, key).catch(() => {})
    }
  }
}

async function onCancelTap() {
  if (props.saving) return
  if (uploading.value) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return
  }
  if (isDirty.value) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '放弃未保存的内容？',
        content: '当前录入卡里有内容还没点「保存这条记录」，放弃后将不会保留。',
        confirmText: '放弃',
        cancelText: '继续编辑',
        confirmColor: '#b42318',
        success: (res: any) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      })
    })
    if (!confirmed) return
  }
  cleanupSessionUploads()
  emit('cancel')
}

defineExpose({
  clearSessionUploads,
  cleanupSessionUploads,
})
</script>

<style scoped lang="scss">
.hv-editor {
  margin-bottom: 20rpx;
}

.hv-editor__card {
  background: #ffffff;
  border: 2rpx solid #dce8e0;
  border-radius: 28rpx;
  padding: 26rpx 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 58, 47, 0.06);
}

.hv-editor--checkup .hv-editor__card {
  border-color: #d6e4f0;
}

.hv-editor__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 18rpx;
  margin-bottom: 20rpx;
  border-bottom: 1rpx solid #edf2ec;
}

.hv-editor__title {
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.hv-editor__close {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #5d6c5f;
  background: #eef2e8;
}

.hv-editor__block {
  margin-bottom: 20rpx;
}

.hv-editor__label-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8rpx;
  margin-bottom: 10rpx;
}

.hv-editor__label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #4a5a4a;
  margin-bottom: 8rpx;
}

.hv-editor__label-row .hv-editor__label {
  margin-bottom: 0;
}

.hv-editor__req {
  font-size: 24rpx;
  font-weight: 700;
  color: #b4453a;
}

.hv-editor__label-tip {
  margin-left: auto;
  font-size: 21rpx;
  color: #8a968a;
}

.hv-editor__clear {
  margin-left: auto;
  font-size: 22rpx;
  color: #6b7a6b;
  text-decoration: underline;
}

.hv-editor__field,
.hv-editor__input,
.hv-editor__textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 18rpx;
  border: 2rpx solid #dce3d8;
  background: #fbfcf9;
  font-size: 26rpx;
  color: #26261f;
}

.hv-editor--checkup .hv-editor__field,
.hv-editor--checkup .hv-editor__input,
.hv-editor--checkup .hv-editor__textarea {
  border-color: #d6e4f0;
  background: #fafcfe;
}

.hv-editor__field--picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 22rpx;
}

.hv-editor__date {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.hv-editor__arrow {
  font-size: 23rpx;
  color: #8a968a;
}

.hv-editor__input {
  height: 82rpx;
  line-height: 82rpx;
  padding: 0 22rpx;
}

.hv-editor__textarea {
  min-height: 88rpx;
  padding: 18rpx 22rpx;
  line-height: 1.65;
}

.hv-editor__textarea--tall {
  min-height: 240rpx;
}

.hv-editor__ph {
  color: #a6b0a5;
}

.hv-editor__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.hv-editor__chip {
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  border: 2rpx solid #dce3d8;
  background: #ffffff;
  font-size: 24rpx;
  font-weight: 600;
  color: #5d6c5f;
}

.hv-editor__chip--on-treating {
  background: #fef3c7;
  color: #b45309;
  border-color: rgba(245, 158, 11, 0.45);
}

.hv-editor__chip--on-chronic {
  background: #ede9fe;
  color: #6d28d9;
  border-color: rgba(109, 40, 217, 0.35);
}

.hv-editor__chip--on-recovered {
  background: #e6f2ea;
  color: #0f7b49;
  border-color: rgba(15, 123, 73, 0.35);
}

.hv-editor__extras-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 20rpx;
  padding: 18rpx 22rpx;
  border-radius: 18rpx;
  border: 2rpx dashed #cfd9c9;
  background: #f2f6ef;
}

.hv-editor--checkup .hv-editor__extras-toggle {
  border-color: #c8dceb;
  background: #eef5fb;
}

.hv-editor__extras-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #4e6b52;
}

.hv-editor--checkup .hv-editor__extras-text {
  color: #216d9b;
}

.hv-editor__extras-icon {
  font-size: 24rpx;
  color: #6b7a6b;
}

.hv-editor__extras-body {
  padding-top: 4rpx;
}

.hv-editor__photos {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 12rpx;
}

.hv-editor__photo {
  position: relative;
  width: 136rpx;
  height: 136rpx;
}

.hv-editor__photo-img {
  width: 100%;
  height: 100%;
  border-radius: 18rpx;
  background: #f0f4ef;
}

.hv-editor__photo-file {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding: 12rpx;
  border-radius: 18rpx;
  border: 2rpx solid #cfe2d5;
  background: #e9f3ec;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
}

.hv-editor--checkup .hv-editor__photo-file {
  border-color: #cfe0ee;
  background: #e8f2f9;
}

.hv-editor__photo-file-icon {
  font-size: 36rpx;
  line-height: 1;
}

.hv-editor__photo-file-name {
  width: 100%;
  font-size: 20rpx;
  color: #1e3a2f;
  text-align: center;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.hv-editor__photo-del {
  position: absolute;
  top: -12rpx;
  right: -12rpx;
  width: 52rpx;
  height: 52rpx;
  line-height: 48rpx;
  text-align: center;
  border-radius: 50%;
  background: rgba(30, 42, 36, 0.72);
  color: #ffffff;
  font-size: 30rpx;
}

.hv-editor__photo-add {
  width: 136rpx;
  height: 136rpx;
  box-sizing: border-box;
  border-radius: 18rpx;
  border: 2rpx dashed #c5d1c1;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
}

.hv-editor__photo-add--busy {
  opacity: 0.6;
}

.hv-editor__photo-add-plus {
  font-size: 36rpx;
  line-height: 1;
  color: #6b7a6b;
}

.hv-editor__photo-add-text {
  font-size: 21rpx;
  color: #6b7a6b;
}

.hv-editor__error {
  display: block;
  margin-bottom: 16rpx;
  font-size: 23rpx;
  line-height: 1.5;
  color: #b4453a;
}

.hv-editor__actions {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  margin-top: 8rpx;
}

.hv-editor__save {
  height: 84rpx;
  border-radius: 22rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #0c6a3f 0%, #128a54 100%);
}

.hv-editor--checkup .hv-editor__save {
  background: linear-gradient(135deg, #1c5f87 0%, #2a86bb 100%);
}

.hv-editor__save--disabled {
  opacity: 0.6;
}

.hv-editor__save-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}

.hv-editor__delete {
  height: 76rpx;
  border-radius: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fdf2f1;
}

.hv-editor__delete--disabled {
  opacity: 0.6;
}

.hv-editor__delete-text {
  font-size: 25rpx;
  font-weight: 600;
  color: #b4453a;
}
</style>
