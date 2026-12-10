<template>
  <view class="health-section" :class="activeTypeMeta.accentClass">
    <view v-if="!embedded" class="health-section__header">
      <view>
        <text class="health-section__title">健康记录</text>
        <text class="health-section__desc">
          按类别整理每一条记录，附件可在查看或编辑时预览。
        </text>
      </view>
      <text class="health-section__count">{{ savedRecordCount }} 条</text>
    </view>

    <view v-if="!embedded" class="record-type-tabs">
      <button
        v-for="type in HEALTH_RECORD_TYPES"
        :key="type"
        class="record-type-tabs__item"
        :class="[
          getHealthRecordTypeMeta(type).accentClass,
          { 'record-type-tabs__item--active': type === currentType },
        ]"
        :disabled="loading || hasUploadingRecords || hasSavingRecord"
        @tap="requestTypeChange(type)"
      >
        {{ getHealthRecordTypeMeta(type).label }}
      </button>
    </view>

    <slot v-if="showTypeExtra" name="type-extra" />

    <!-- 扫描组件常驻挂载、用 class 控制显隐，确保第一次点击即可弹出选择器 -->
    <view
      v-if="isVisitMode && dogId"
      class="scan-entry"
      :class="{ 'scan-entry--hidden': !scanActive }"
    >
      <HealthDocumentScan
        ref="scanRef"
        hide-trigger
        :dog-id="dogId"
        :dog-name="dogName"
        document-type="AUTO"
        upload-type="medical"
        :entry-kind="props.visitKind || 'medical'"
        @scanned="onScanned"
      />
    </view>

    <!-- 就诊 / 体检统一独立录入/编辑卡（与疫苗板块同款：点编辑进表单 → 显式点保存 → 删除收在底部） -->
    <view v-if="isVisitMode && editorVisible" id="hr-anchor-editor">
      <HealthVisitEditor
        ref="editorRef"
        :visible="editorVisible"
        :kind="editorKind"
        :record="editorRecord"
        :saving="hasSavingRecord"
        :server-error="editorServerError"
        :upload-type="attachmentApiType"
        @save="onEditorSave"
        @remove="onEditorRemove"
        @cancel="closeEditor"
        @dirty-change="onEditorDirtyChange"
        @uploading-change="onEditorUploadingChange"
      />
    </view>

    <view
      v-if="visibleRecords.length === 0 && !hideEmptyState && (!isVisitMode || !editorVisible)"
      class="health-section__empty"
    >
      <text class="health-section__empty-title">
        {{ loading ? '记录加载中' : getHealthTabEmptyTitle(activeTabKind) }}
      </text>
      <text
        v-if="!loading && getHealthTabEmptyHint(activeTabKind)"
        class="health-section__empty-desc"
      >
        {{ getHealthTabEmptyHint(activeTabKind) }}
      </text>
    </view>

    <!-- 就诊 / 体检新版卡片：看/改彻底分离，列表态清爽、展开态只读、状态一键切换 -->
    <template v-if="isVisitMode">
      <view
        v-for="(record, index) in visibleRecords"
        :key="recordKey(record, index)"
        :id="recordAnchorId(record, index)"
        class="visit-card"
        :class="visitCardClasses(record)"
      >
        <view class="visit-card__head">
          <view class="visit-card__meta" @tap="toggleRecordExpanded(index)">
            <text class="visit-card__date">{{ recordDateText(record, index) }}</text>

            <text
              v-if="recordKindOf(record) === 'medical' && medicalStatusBadge(record)"
              class="visit-card__badge"
              :class="`visit-card__badge--${medicalStatusBadge(record)?.tone || 'treating'}`"
            >{{ medicalStatusBadge(record)?.label }}</text>

            <template v-else-if="recordKindOf(record) === 'checkup'">
              <text
                v-if="isImagingOnly(record)"
                class="visit-card__badge visit-card__badge--imaging"
              >影像资料留档</text>
              <text
                v-else-if="labHighlight(record).abnormalCount > 0"
                class="visit-card__badge visit-card__badge--alert"
              >{{ labHighlight(record).abnormalCount }} 项指标偏高/偏低</text>
              <text
                v-else-if="labHighlight(record).totalCount > 0 && labHighlight(record).explicitNormalCount === labHighlight(record).totalCount"
                class="visit-card__badge visit-card__badge--normal"
              >指标均在参考范围</text>
              <text
                v-else-if="labHighlight(record).totalCount > 0"
                class="visit-card__badge visit-card__badge--neutral"
              >已录 {{ labHighlight(record).totalCount }} 项化验</text>
            </template>
          </view>

          <view class="visit-card__actions">
            <text
              class="visit-card__edit"
              @tap.stop="openEditRecord(record)"
            >编辑</text>
            <text
              class="visit-card__toggle"
              @tap.stop="toggleRecordExpanded(index)"
            >{{ isRecordExpanded(record, index) ? '收起 ▴' : '查看 ›' }}</text>
          </view>
        </view>

        <!-- 收起态 -->
        <template v-if="!isRecordExpanded(record, index)">
          <!-- 纯影像留档体检记录 -->
          <view
            v-if="recordKindOf(record) === 'checkup' && isImagingOnly(record)"
            class="visit-card__imaging"
            @tap="toggleRecordExpanded(index)"
          >
            <image
              v-if="firstImageAttachment(record)"
              class="visit-card__imaging-thumb"
              :src="firstImageAttachment(record)"
              mode="aspectFill"
              @tap.stop="previewRecordAttachment(record, firstImageAttachment(record))"
            />
            <view
              v-else
              class="visit-card__imaging-tile"
              @tap.stop="previewRecordAttachment(record, attachmentList(record)[0])"
            >
              <text class="visit-card__imaging-icon">📄</text>
              <text class="visit-card__imaging-label">影像资料</text>
            </view>
            <text class="visit-card__imaging-desc">{{ imagingOnlyText(record) }}</text>
          </view>

          <!-- 常规就诊 / 体检收起态 -->
          <view v-else class="visit-card__collapsed" @tap="toggleRecordExpanded(index)">
            <text class="visit-card__title visit-card__title--clamp">
              {{ recordSummary(record, index).title }}
            </text>

            <view
              v-if="recordKindOf(record) === 'checkup' && labHighlight(record).previewText"
              class="visit-card__abnormal-bar"
            >
              <text class="visit-card__abnormal-text">{{ labHighlight(record).previewText }}</text>
            </view>

            <text
              v-else-if="collapsedDetailText(record, index)"
              class="visit-card__summary visit-card__summary--clamp"
            >{{ collapsedDetailText(record, index) }}</text>

            <view
              v-if="attachmentList(record).length > 0"
              class="visit-card__thumbs-row"
            >
              <view class="visit-card__thumbs">
                <template
                  v-for="(att, attIndex) in attachmentList(record).slice(0, 4)"
                  :key="`${recordKey(record, index)}-mini-${att}-${attIndex}`"
                >
                  <image
                    v-if="isImageAttachment(att)"
                    class="visit-card__mini-thumb"
                    :src="att"
                    mode="aspectFill"
                    @tap.stop="previewRecordAttachment(record, att)"
                  />
                  <view
                    v-else
                    class="visit-card__mini-file"
                    @tap.stop="previewRecordAttachment(record, att)"
                  >
                    <text class="visit-card__mini-file-text">📄</text>
                  </view>
                </template>
              </view>
              <text class="visit-card__thumbs-label">
                {{ attachmentStripLabel(record) }}
              </text>
            </view>
          </view>
        </template>

        <!-- 展开阅读态（只显示有内容的栏目，彻底消灭空白输入框） -->
        <view v-else class="visit-card__expanded">
          <text class="visit-card__title">
            {{ recordExpandedTitle(record, index) }}
          </text>

          <view v-if="readOnlyRows(record, index).length > 0" class="visit-card__detail-box">
            <view
              v-for="row in readOnlyRows(record, index)"
              :key="row.key"
              class="visit-card__detail-row"
              :class="{ 'visit-card__detail-row--block': row.rich === 'lab' }"
            >
              <text class="visit-card__detail-label">
                {{ row.label }}{{ row.rich === 'lab' ? '' : '：' }}
              </text>
              <LabValuesView
                v-if="row.rich === 'lab'"
                :text="row.text"
                collapsible
              />
              <text v-else class="visit-card__detail-value">{{ row.text }}</text>
            </view>
          </view>

          <view
            v-if="attachmentList(record).length > 0"
            class="visit-card__attachments"
          >
            <view class="visit-card__thumbs visit-card__thumbs--lg">
              <template
                v-for="(att, attIndex) in attachmentList(record)"
                :key="`${recordKey(record, index)}-exp-${att}-${attIndex}`"
              >
                <image
                  v-if="isImageAttachment(att)"
                  class="visit-card__thumb-lg"
                  :src="att"
                  mode="aspectFill"
                  @tap.stop="previewRecordAttachment(record, att)"
                />
                <view
                  v-else
                  class="visit-card__file-lg"
                  @tap.stop="previewRecordAttachment(record, att)"
                >
                  <text class="visit-card__file-lg-icon">📄</text>
                  <text class="visit-card__file-lg-name">{{ attachmentDisplay(att, attIndex).title }}</text>
                </view>
              </template>
            </view>
            <text class="visit-card__thumbs-hint">
              {{ attachmentList(record).length }} 份原件 · 点图可放大查看
            </text>
          </view>

          <!-- 就诊查看态底部：一键切换病情状态（点一下即更新并落库） -->
          <view
            v-if="recordKindOf(record) === 'medical' && record.id"
            class="visit-card__status-bar"
          >
            <text class="visit-card__status-label">
              {{ isEditingRecord(record) ? '当前状态（编辑中）' : '当前状态' }}
            </text>
            <view class="visit-card__status-chips">
              <text
                v-for="option in medicalStatusOptions"
                :key="option.value"
                class="visit-card__status-chip"
                :class="[
                  record.status === option.value ? `visit-card__status-chip--on-${option.tone}` : '',
                  statusUpdatingId === record.id ? 'visit-card__status-chip--busy' : '',
                  isEditingRecord(record) ? 'visit-card__status-chip--disabled' : '',
                ]"
                @tap.stop="onQuickStatusTap(record, option.value)"
              >{{ option.label }}</text>
            </view>
          </view>
        </view>
      </view>
    </template>

    <!-- 通用分支（保留过敏模板兼容） -->
    <template v-else>
      <view
        v-for="(record, index) in visibleRecords"
        :key="recordKey(record, index)"
        :id="recordAnchorId(record, index)"
        class="record-card health-card"
        :class="{ 'record-card--dirty': isRecordDirty(record, index) }"
      >
        <view class="record-card__header">
          <view class="record-card__header-main" @tap="toggleLegacyExpanded(index)">
            <view class="record-card__meta">
              <text class="record-card__date">{{ recordDateText(record, index) }}</text>
            </view>
            <view class="record-card__summary">
              <view class="record-card__summary-heading">
                <text class="record-card__summary-title">
                  {{ recordSummary(record, index).title }}
                </text>
              </view>
              <text
                v-if="recordSummary(record, index).detail"
                class="record-card__summary-detail"
              >
                {{ recordSummary(record, index).detail }}
              </text>
            </view>
          </view>
          <view class="record-card__header-actions">
            <button
              class="record-card__delete"
              :disabled="loading || hasUploadingRecords || hasSavingRecord || isRecordSaving(record, index)"
              @tap.stop="removeRecord(index)"
            >
              删除
            </button>
            <text class="record-card__toggle" @tap.stop="toggleLegacyExpanded(index)">
              {{ isRecordExpanded(record, index) ? '收起' : '展开' }}
            </text>
          </view>
        </view>

        <view v-if="isRecordExpanded(record, index)" class="record-card__body">
          <view class="field-group">
            <text class="field-label">{{ fieldConfigForRecord(record).primary.label }}</text>
            <picker
              v-if="fieldConfigForRecord(record).primary.options"
              mode="selector"
              :range="fieldOptionLabels(fieldConfigForRecord(record).primary.options)"
              :value="fieldOptionIndex(record, fieldConfigForRecord(record).primary.options, fieldConfigForRecord(record).primary.key)"
              :disabled="hasSavingRecord"
              @change="updateOptionField(index, fieldConfigForRecord(record).primary.key, fieldConfigForRecord(record).primary.options, $event.detail.value)"
            >
              <view class="field-picker">
                {{ readOptionFieldLabel(record, fieldConfigForRecord(record).primary.options, fieldConfigForRecord(record).primary.key) || `请选择${fieldConfigForRecord(record).primary.label}` }}
              </view>
            </picker>
            <input
              v-else
              class="field-input"
              type="text"
              :disabled="hasSavingRecord"
              :placeholder="`请输入${fieldConfigForRecord(record).primary.label}`"
              :value="readField(record, fieldConfigForRecord(record).primary.key)"
              @input="updateTextField(index, fieldConfigForRecord(record).primary.key, $event.detail.value)"
            />
          </view>

          <view v-if="fieldConfigForRecord(record).date" class="field-group">
            <text class="field-label">{{ dateField(record).label }}</text>
            <picker
              mode="date"
              :disabled="hasSavingRecord"
              :value="readField(record, dateField(record).key)"
              @change="updateTextField(index, dateField(record).key, $event.detail.value)"
            >
              <view class="field-picker">
                {{ readField(record, dateField(record).key) || `请选择${dateField(record).label}` }}
              </view>
            </picker>
          </view>

          <view v-if="fieldConfigForRecord(record).secondary" class="field-group">
            <text class="field-label">{{ secondaryField(record).label }}</text>
            <input
              class="field-input"
              type="text"
              :disabled="hasSavingRecord"
              :placeholder="`请输入${secondaryField(record).label}`"
              :value="readField(record, secondaryField(record).key)"
              @input="updateTextField(index, secondaryField(record).key, $event.detail.value)"
            />
          </view>

          <view v-if="fieldConfigForRecord(record).status" class="field-group">
            <text class="field-label">{{ statusField(record).label }}</text>
            <picker
              mode="selector"
              :range="fieldOptionLabels(statusField(record).options)"
              :value="fieldOptionIndex(record, statusField(record).options, statusField(record).key)"
              :disabled="hasSavingRecord"
              @change="updateOptionField(index, statusField(record).key, statusField(record).options, $event.detail.value)"
            >
              <view class="field-picker">
                {{ readOptionFieldLabel(record, statusField(record).options, statusField(record).key) || `请选择${statusField(record).label}` }}
              </view>
            </picker>
          </view>

          <view v-if="fieldConfigForRecord(record).notes" class="field-group">
            <text class="field-label">{{ notesField(record).label }}</text>
            <textarea
              class="field-textarea"
              :disabled="hasSavingRecord"
              :placeholder="`请输入${notesField(record).label}`"
              :value="readField(record, notesField(record).key)"
              @input="updateTextField(index, notesField(record).key, $event.detail.value)"
            />
          </view>

          <view class="record-card__actions">
            <button
              v-if="secondaryActionText(record, index)"
              class="record-card__action record-card__action--ghost"
              :class="{ 'record-card__action--primary-only': embedded }"
              :disabled="hasUploadingRecords || hasSavingRecord || isRecordSaving(record, index)"
              @tap="cancelRecord(index)"
            >
              {{ secondaryActionText(record, index) }}
            </button>
            <button
              v-if="!embedded"
              class="record-card__action record-card__action--primary"
              :class="{
                'record-card__action--primary-only': !secondaryActionText(record, index),
                'record-card__action--disabled': saveButtonDisabled(record, index),
              }"
              :loading="isRecordSaving(record, index)"
              :disabled="saveButtonDisabled(record, index)"
              @tap="saveRecord(index)"
            >
              {{ saveButtonText(record, index) }}
            </button>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref, watch } from 'vue'
import LabValuesView from './LabValuesView.vue'
import HealthDocumentScan from './HealthDocumentScan.vue'
import HealthVisitEditor from './HealthVisitEditor.vue'
import {
  HEALTH_RECORD_TYPES,
  HEALTH_VISIT_KIND_FIELD,
  type HealthCheckupTypeOption,
  type HealthRecordType,
  type HealthVisitKind,
  buildHealthAttachmentDisplayMeta,
  buildHealthRecordFocusIdentity,
  buildHealthRecordSummary,
  buildHealthVisitSummary,
  createHealthRecordDraft,
  findHealthRecordFocusIndex,
  formatHealthCheckupTypeLabel,
  getHealthCheckupTypeOptions,
  getHealthRecordTypeMeta,
  getHealthRecordValidationError,
  getHealthTabEmptyHint,
  getHealthTabEmptyTitle,
  getHealthVisitFieldConfig,
  getHealthVisitSectionMeta,
  getMedicalStatusBadge,
  getMedicalStatusOptions,
  getSelectableMedicalStatusOptions,
  isCheckupImagingOnly,
  normalizeHealthAttachmentList,
  normalizeHealthVisitRecord,
  previewHealthAttachment,
  resolveHealthRecordSecondaryActionText,
  resolveHealthVisitKind,
  resolveHealthAttachmentPreviewType,
  summarizeCheckupLabHighlights,
} from '../../utils/health-records'
import type { LabHighlightSummary } from '../../utils/lab-values'

type FieldConfig = {
  primary: { key: string; label: string; options?: HealthCheckupTypeOption[] }
  date: { key: string; label: string } | null
  secondary: { key: string; label: string } | null
  status?: { key: string; label: string; options: HealthCheckupTypeOption[] } | null
  notes: { key: string; label: string } | null
  veterinarian?: { key: string; label: string } | null
}

const props = withDefaults(defineProps<{
  dogId: string
  visitKind?: 'medical' | 'checkup'
  dogName?: string
  activeType?: HealthRecordType | 'visit'
  tabKind?: HealthRecordType
  records?: Record<string, any>[]
  loading?: boolean
  savingRecordKey?: string
  statusUpdatingId?: string
  lastSaveResult?: { key: string; ok: boolean; message: string; at: number } | null
  preferredExpandedRecordIdentity?: string
  preferredExpandedSeq?: number
  modelValue?: Record<string, any>[]
  recordType?: HealthRecordType
  embedded?: boolean
  showTypeExtra?: boolean
  hideEmptyState?: boolean
}>(), {
  activeType: undefined,
  tabKind: undefined,
  showTypeExtra: true,
  hideEmptyState: false,
  records: () => [],
  loading: false,
  savingRecordKey: '',
  statusUpdatingId: '',
  lastSaveResult: null,
  preferredExpandedRecordIdentity: '',
  preferredExpandedSeq: 0,
  modelValue: () => [],
  recordType: undefined,
  embedded: false,
})

const emit = defineEmits<{
  (event: 'change-type', value: HealthRecordType): void
  (event: 'save-record', value: {
    type: HealthRecordType
    record: Record<string, any>
    recordKey: string
  }): void
  (event: 'update-status', value: {
    record: Record<string, any>
    status: 'TREATING' | 'CHRONIC' | 'RECOVERED'
  }): void
  (event: 'delete-record', value: { type: HealthRecordType; record: Record<string, any> }): void
  (event: 'dirty-change', value: boolean): void
  (event: 'record-saved', identity: string): void
}>()

const componentInstance = getCurrentInstance()?.proxy
const draftRecords = ref<Record<string, any>[]>([])
const savedSnapshots = ref<Record<string, Record<string, any>>>({})
const uploadingKeys = ref<Record<string, boolean>>({})
const expandedRecordKey = ref<string | null>(null)
const lastSyncedType = ref<HealthRecordType | null>(null)
const lastConsumedFocusSeq = ref(0)

// ── 就诊 / 体检统一独立录入/编辑卡状态 ──────────────────────────────────────
const editorVisible = ref(false)
const editorRecord = ref<Record<string, any> | null>(null)
const editorKind = ref<HealthVisitKind>('medical')
const editorDirty = ref(false)
const editorUploading = ref(false)
const editorServerError = ref('')
const pendingEditorSaveKey = ref('')
const pendingDeleteId = ref('')
const scanDraftQueue = ref<Array<{ kind: HealthVisitKind; record: Record<string, any> }>>([])

const editorRef = ref<{
  clearSessionUploads?: () => void
  cleanupSessionUploads?: () => void
} | null>(null)

const scanRef = ref<{
  startScan?: () => void
  startDocumentScan?: () => void
  unconfirmedDraftCount?: () => number
  reset?: () => void
} | null>(null)
const scanActive = ref(false)

const medicalStatusOptions = getSelectableMedicalStatusOptions()

const currentType = computed<HealthRecordType | 'visit'>(
  () => props.activeType || props.recordType || 'medical',
)
const baseType = computed<HealthRecordType>(() => (
  currentType.value === 'visit' ? 'medical' : currentType.value
))
const isVisitMode = computed(() => (props.activeType as string) === 'visit')
const activeTabKind = computed<HealthRecordType>(
  () => props.tabKind || baseType.value,
)
const attachmentApiType = computed<HealthRecordType>(() => (
  currentType.value === 'visit' ? 'allergy' : currentType.value
))

function recordKindOf(record: Record<string, any>): HealthRecordType {
  return isVisitMode.value ? resolveHealthVisitKind(record) : baseType.value
}

const activeTypeMeta = computed(() => (
  isVisitMode.value
    ? getHealthVisitSectionMeta(props.visitKind || 'medical')
    : getHealthRecordTypeMeta(baseType.value)
))
const sourceRecords = computed(() => (
  props.records.length > 0 || !props.modelValue.length ? props.records : props.modelValue
))
const visibleRecords = computed(() => draftRecords.value)
const savedRecordCount = computed(() => sourceRecords.value.length)
const hasUploadingRecords = computed(() => (
  editorUploading.value || Object.values(uploadingKeys.value).some(Boolean)
))
const hasSavingRecord = computed(() => Boolean(props.savingRecordKey))

const hasDirtyRecords = computed(() => {
  if (isVisitMode.value) {
    return editorVisible.value && editorDirty.value
  }
  return draftRecords.value.some((record, index) => isRecordDirty(record, index))
})

watch(
  hasDirtyRecords,
  (nextValue) => {
    emit('dirty-change', nextValue)
  },
  { immediate: true },
)

// 切换就诊 ↔ 体检标签时关闭上一标签的编辑态、清空扫描待确认与队列
watch(
  () => [props.visitKind, activeTabKind.value] as const,
  () => {
    editorRef.value?.cleanupSessionUploads?.()
    editorVisible.value = false
    editorRecord.value = null
    editorDirty.value = false
    editorUploading.value = false
    editorServerError.value = ''
    pendingEditorSaveKey.value = ''
    pendingDeleteId.value = ''
    scanDraftQueue.value = []
    scanActive.value = false
    scanRef.value?.reset?.()
    expandedRecordKey.value = null
  },
)

watch(
  () => [currentType.value, sourceRecords.value] as const,
  () => {
    syncDraftRecords(sourceRecords.value)
    if (pendingDeleteId.value) {
      const stillExists = sourceRecords.value.some((item) => item?.id === pendingDeleteId.value)
      if (!stillExists) {
        pendingDeleteId.value = ''
        closeEditor()
      }
    }
  },
  { immediate: true, deep: true },
)

watch(
  () => props.lastSaveResult,
  (result) => {
    if (!result?.key) return
    if (pendingEditorSaveKey.value && result.key !== pendingEditorSaveKey.value) {
      return
    }
    if (!editorVisible.value) return

    if (result.ok) {
      pendingEditorSaveKey.value = ''
      editorServerError.value = ''
      editorRef.value?.clearSessionUploads?.()
      const nextQueued = scanDraftQueue.value[0]
      if (nextQueued) {
        scanDraftQueue.value = scanDraftQueue.value.slice(1)
        editorKind.value = nextQueued.kind
        editorRecord.value = nextQueued.record
        editorVisible.value = true
        scrollToAnchor('hr-anchor-editor')
        return
      }
      closeEditor()
      if (
        props.preferredExpandedRecordIdentity &&
        props.preferredExpandedSeq > lastConsumedFocusSeq.value &&
        focusRecordByIdentity(props.preferredExpandedRecordIdentity)
      ) {
        lastConsumedFocusSeq.value = props.preferredExpandedSeq
      }
      return
    }

    pendingEditorSaveKey.value = ''
    editorServerError.value = result.message || '保存失败，请再试一次'
  },
)

watch(
  () => props.preferredExpandedRecordIdentity,
  (nextIdentity) => {
    if (!nextIdentity || editorVisible.value) return
    focusRecordByIdentity(nextIdentity)
  },
)

function cloneRecord<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function stripLocalFields(record: Record<string, any>) {
  return Object.fromEntries(
    Object.entries(cloneRecord(record)).filter(([key]) => !key.startsWith('__')),
  )
}

function createLocalKey(record: Record<string, any>, index: number) {
  if (typeof record.__localId === 'string' && record.__localId) {
    return record.__localId
  }
  if (typeof record.id === 'string' && record.id) {
    return record.id
  }
  return `${baseType.value}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeDraftRecord(record: Record<string, any>, localId: string) {
  return {
    ...cloneRecord(record),
    __localId: localId,
    attachments: attachmentList(record),
  }
}

function syncDraftRecords(records: Record<string, any>[]) {
  const nextSnapshots: Record<string, Record<string, any>> = {}
  const nextDraftRecords = records.map((record, index) => {
    const localId = createLocalKey(record, index)
    const draftRecord = normalizeDraftRecord(record, localId)
    nextSnapshots[localId] = stripLocalFields(draftRecord)
    return draftRecord
  })

  draftRecords.value = nextDraftRecords
  savedSnapshots.value = nextSnapshots
  lastSyncedType.value = baseType.value

  if (
    !editorVisible.value &&
    Boolean(props.preferredExpandedRecordIdentity) &&
    props.preferredExpandedSeq > lastConsumedFocusSeq.value &&
    focusRecordByIdentity(props.preferredExpandedRecordIdentity, nextDraftRecords)
  ) {
    lastConsumedFocusSeq.value = props.preferredExpandedSeq
    return
  }

  const nextKeys = nextDraftRecords.map((record, index) => recordKey(record, index))
  expandedRecordKey.value = nextKeys.includes(expandedRecordKey.value || '')
    ? expandedRecordKey.value
    : null
}

function recordKey(record: Record<string, any>, index: number) {
  return record.__localId || record.id || `${baseType.value}-${index}`
}

function recordAnchorId(record: Record<string, any>, index: number) {
  const safeKey = String(recordKey(record, index)).replace(/[^A-Za-z0-9_-]/g, '-')
  return `health-record-${baseType.value}-${safeKey}`
}

function attachmentList(record: Record<string, any>): string[] {
  return normalizeHealthAttachmentList(record?.attachments)
}

function attachmentDisplay(url: string, index: number) {
  return buildHealthAttachmentDisplayMeta(url, index)
}

function isImageAttachment(url: string): boolean {
  return resolveHealthAttachmentPreviewType(url) === 'image'
}

function firstImageAttachment(record: Record<string, any>): string {
  return attachmentList(record).find((url) => isImageAttachment(url)) || ''
}

function previewRecordAttachment(record: Record<string, any>, url: string) {
  if (!url) return
  void previewHealthAttachment(url, attachmentList(record))
}

function isImagingOnly(record: Record<string, any>): boolean {
  return isCheckupImagingOnly(record)
}

function medicalStatusBadge(record: Record<string, any>) {
  return getMedicalStatusBadge(record?.status)
}

function labHighlight(record: Record<string, any>): LabHighlightSummary {
  return summarizeCheckupLabHighlights(record?.labValues)
}

function visitCardClasses(record: Record<string, any>): string[] {
  const kind = recordKindOf(record)
  const classes = [`visit-card--${kind}`]
  if (kind === 'medical' && record?.status === 'RECOVERED') {
    classes.push('visit-card--recovered')
  }
  if (kind === 'checkup' && isImagingOnly(record)) {
    classes.push('visit-card--imaging')
  }
  return classes
}

function imagingOnlyText(record: Record<string, any>): string {
  const count = attachmentList(record).length
  const note = String(record?.notes || '').trim()
  const prefix = note ? `${note} · ` : ''
  return `${prefix}已留档 ${count} 份影像原件，未填写文字结论。点缩略图可直接全屏给医生查看。`
}

function attachmentStripLabel(record: Record<string, any>): string {
  const list = attachmentList(record)
  const noun = recordKindOf(record) === 'checkup' ? '报告原件' : '病历原件'
  return list.length > 4 ? `共 ${list.length} 份${noun}` : `${list.length} 份${noun}`
}

function collapsedDetailText(record: Record<string, any>, index: number): string {
  const kind = recordKindOf(record)
  const title = recordSummary(record, index).title
  if (kind === 'medical') {
    const complaint = String(record?.chiefComplaint || '').trim()
    if (complaint && complaint !== title) return complaint
    const treatment = String(record?.treatment || '').trim()
    if (treatment) return treatment
    const meds = Array.isArray(record?.medications)
      ? record.medications.map((m: unknown) => String(m || '').trim()).filter(Boolean).join('、')
      : String(record?.medications || '').trim()
    if (meds) return `用药：${meds}`
    return String(record?.notes || '').trim()
  }

  const recText = String(record?.recommendations || '').trim()
  if (recText) return recText
  return String(record?.notes || '').trim()
}

function recordExpandedTitle(record: Record<string, any>, index: number): string {
  if (recordKindOf(record) === 'checkup' && isImagingOnly(record)) {
    return '影像资料留档'
  }
  return recordSummary(record, index).title
}

function readOnlyRows(
  record: Record<string, any>,
  index: number,
): Array<{ key: string; label: string; text: string; rich?: 'lab' }> {
  const kind = recordKindOf(record)
  const title = recordExpandedTitle(record, index)
  const rows: Array<{ key: string; label: string; text: string; rich?: 'lab' }> = []

  const pushIfFilled = (key: string, label: string, raw: unknown, rich?: 'lab') => {
    const text = Array.isArray(raw)
      ? raw.map((item) => String(item || '').trim()).filter(Boolean).join('、')
      : String(raw ?? '').trim()
    if (!text) return
    rows.push({ key, label, text, rich })
  }

  if (kind === 'medical') {
    const diag = String(record?.diagnosis || '').trim()
    if (diag && diag !== title) {
      pushIfFilled('diagnosis', '医生诊断', diag)
    }
    const complaint = String(record?.chiefComplaint || '').trim()
    if (complaint && complaint !== title) {
      pushIfFilled('chiefComplaint', '症状', complaint)
    }
    pushIfFilled('treatment', '医嘱', record?.treatment)
    pushIfFilled('medications', '用药', record?.medications)
    pushIfFilled('exams', '这次做的检查', record?.exams)
    pushIfFilled('vitals', '体征', record?.vitals)
    pushIfFilled('labValues', '化验数据', record?.labValues, 'lab')
    pushIfFilled('notes', '补充说明', record?.notes)
    pushIfFilled('followUpDate', '复查日期', String(record?.followUpDate || '').slice(0, 10))
    pushIfFilled('veterinarian', '兽医', record?.veterinarian)
    return rows
  }

  const checkupTypeLabel = formatHealthCheckupTypeLabel(record?.checkupType)
  if (checkupTypeLabel && checkupTypeLabel !== title && record?.checkupType !== 'ROUTINE') {
    pushIfFilled('checkupType', '体检类型', checkupTypeLabel)
  }
  const findings = String(record?.findings || '').trim()
  if (findings && findings !== title) {
    pushIfFilled('findings', '检查结论', findings)
  }
  pushIfFilled('recommendations', '医生建议', record?.recommendations)
  pushIfFilled('labValues', '化验数据', record?.labValues, 'lab')
  pushIfFilled('notes', '补充说明', record?.notes)
  pushIfFilled('veterinarian', '兽医', record?.veterinarian)
  return rows
}

function recordDateText(record: Record<string, any>, index: number): string {
  const kind = isVisitMode.value ? resolveHealthVisitKind(record) : null
  const key = kind
    ? getHealthVisitFieldConfig(kind).dateKey
    : fieldConfigForRecord(record).primary.key === 'recordDate'
      ? 'recordDate'
      : ''
  const visitDate = kind ? String(record?.[key] || '').trim() : ''
  if (visitDate) return visitDate.slice(0, 10)

  const fallback = String(record?.recordDate || record?.date || '').trim()
  if (fallback) return fallback.slice(0, 10)

  return isSavedRecord(record, index) ? '未填日期' : '新记录'
}

function recordSummary(record: Record<string, any>, index: number) {
  const summary = isVisitMode.value
    ? buildHealthVisitSummary(resolveHealthVisitKind(record), record)
    : buildHealthRecordSummary(baseType.value, record)
  if (!isSavedRecord(record, index) && summary.title.startsWith('未填写')) {
    return {
      title: '新记录',
      detail: '点击查看后补充本条记录内容',
    }
  }
  return summary
}

function isRecordExpanded(record: Record<string, any>, index: number) {
  return expandedRecordKey.value === recordKey(record, index)
}

function toggleRecordExpanded(index: number) {
  const record = visibleRecords.value[index]
  if (!record) return
  const key = recordKey(record, index)
  expandedRecordKey.value = expandedRecordKey.value === key ? null : key
}

function isEditingRecord(record: Record<string, any>): boolean {
  return Boolean(
    editorVisible.value &&
    record?.id &&
    editorRecord.value?.id &&
    String(editorRecord.value.id) === String(record.id),
  )
}

function onQuickStatusTap(record: Record<string, any>, status: 'TREATING' | 'CHRONIC' | 'RECOVERED') {
  if (!record?.id || props.statusUpdatingId === record.id) return
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (isEditingRecord(record)) {
    uni.showToast({ title: '正在编辑这条记录，请在上方录入卡里改状态', icon: 'none' })
    return
  }
  if (record.status === status) return
  emit('update-status', { record: stripLocalFields(record), status })
}

// ── 独立录入 / 编辑卡入口 ────────────────────────────────────────────────
function scrollToAnchor(id: string, attempt = 0) {
  nextTick(() => {
    const query = componentInstance
      ? uni.createSelectorQuery().in(componentInstance)
      : uni.createSelectorQuery()
    query.select(`#${id}`).boundingClientRect()
    query.selectViewport().scrollOffset()
    query.exec((res) => {
      const rect = res && res[0]
      const viewport = res && res[1]
      if (!rect || !viewport) {
        if (attempt < 6) {
          setTimeout(() => scrollToAnchor(id, attempt + 1), 60)
        }
        return
      }
      const top = Math.max(0, rect.top + viewport.scrollTop - 16)
      uni.pageScrollTo({ scrollTop: top, duration: 200 })
    })
  })
}

async function confirmDiscardCurrentEditor(): Promise<boolean> {
  if (!editorVisible.value) return true
  if (hasUploadingRecords.value) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return false
  }
  if (!editorDirty.value) return true
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '放弃未保存的内容？',
      content: '当前录入卡里有内容还没点「保存这条记录」，继续操作会丢掉这些修改。',
      confirmText: '放弃',
      cancelText: '继续编辑',
      confirmColor: '#b42318',
      success: (res: any) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (confirmed) {
    editorRef.value?.cleanupSessionUploads?.()
  }
  return confirmed
}

async function addRecord() {
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (hasUploadingRecords.value) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return
  }

  if (!isVisitMode.value) {
    const nextRecord = createHealthRecordDraft(baseType.value)
    draftRecords.value.push(nextRecord)
    expandedRecordKey.value = nextRecord.__localId || null
    return
  }

  if (!(await confirmDiscardCurrentEditor())) return

  scanDraftQueue.value = []
  pendingDeleteId.value = ''
  editorKind.value = props.visitKind || 'medical'
  editorRecord.value = null
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  editorVisible.value = true
  scrollToAnchor('hr-anchor-editor')
}

async function openEditRecord(record: Record<string, any>) {
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (props.statusUpdatingId && props.statusUpdatingId === record?.id) {
    uni.showToast({ title: '状态更新中，请稍候', icon: 'none' })
    return
  }
  if (hasUploadingRecords.value) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return
  }
  if (editorVisible.value && editorRecord.value?.id && editorRecord.value.id === record?.id) {
    scrollToAnchor('hr-anchor-editor')
    return
  }
  if (!(await confirmDiscardCurrentEditor())) return

  scanDraftQueue.value = []
  pendingDeleteId.value = ''
  editorKind.value = resolveHealthVisitKind(record)
  editorRecord.value = stripLocalFields(record)
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  editorVisible.value = true
  scrollToAnchor('hr-anchor-editor')
}

function closeEditor() {
  editorVisible.value = false
  editorRecord.value = null
  editorDirty.value = false
  editorUploading.value = false
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  pendingDeleteId.value = ''
  scanDraftQueue.value = []
}

function onEditorDirtyChange(dirty: boolean) {
  editorDirty.value = dirty
}

function onEditorUploadingChange(uploading: boolean) {
  editorUploading.value = uploading
}

function onEditorSave(payload: Record<string, any>, recordId: string) {
  const key = recordId || buildHealthRecordFocusIdentity(editorKind.value, payload) || `new-${Date.now()}`
  pendingEditorSaveKey.value = key
  editorServerError.value = ''
  emit('save-record', {
    type: editorKind.value,
    record: stripLocalFields(payload),
    recordKey: key,
  })
}

function onEditorRemove(record: Record<string, any>) {
  if (!record?.id) {
    closeEditor()
    return
  }
  pendingDeleteId.value = String(record.id)
  emit('delete-record', {
    type: editorKind.value,
    record: stripLocalFields(record),
  })
}

// ── 扫描 / 文档识别 ─────────────────────────────────────────────────────
async function startScan() {
  if (hasSavingRecord.value || hasUploadingRecords.value) {
    uni.showToast({ title: hasUploadingRecords.value ? '附件上传中，请稍候' : '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (!(await confirmDiscardCurrentEditor())) return
  if (editorVisible.value) closeEditor()
  scanActive.value = true
  if (scanRef.value) {
    scanRef.value.startScan?.()
    return
  }
  nextTick(() => scanRef.value?.startScan?.())
}

async function startDocumentScan() {
  if (hasSavingRecord.value || hasUploadingRecords.value) {
    uni.showToast({ title: hasUploadingRecords.value ? '附件上传中，请稍候' : '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (!(await confirmDiscardCurrentEditor())) return
  if (editorVisible.value) closeEditor()
  scanActive.value = true
  if (scanRef.value) {
    scanRef.value.startDocumentScan?.()
    return
  }
  nextTick(() => scanRef.value?.startDocumentScan?.())
}

function onScanned(payload: { drafts: Record<string, any>[]; documentType: string }) {
  if (payload.documentType === 'ALLERGY_REPORT') {
    scanActive.value = false
    uni.showToast({ title: '这看起来是过敏原检测报告，请在定制食谱流程中上传', icon: 'none', duration: 3000 })
    return
  }
  if (payload.documentType === 'VACCINE_BOOK') {
    scanActive.value = false
    uni.showToast({ title: '这看起来是疫苗本，请到「疫苗」板块上传', icon: 'none', duration: 3000 })
    return
  }

  scanActive.value = false
  const list = Array.isArray(payload.drafts) ? payload.drafts : []
  if (list.length === 0) return

  const normalized = list.map((draft) => {
    const draftType = String(draft?.__documentType || '').toUpperCase()
    const isCheckupSide = draftType
      ? draftType === 'CHECKUP_REPORT' || draftType === 'IMAGING'
      : payload.documentType === 'CHECKUP_REPORT'
    const kind: HealthVisitKind = isCheckupSide ? 'checkup' : 'medical'
    return {
      kind,
      record: normalizeHealthVisitRecord(kind, draft),
    }
  })

  const [first, ...rest] = normalized
  scanDraftQueue.value = rest
  editorKind.value = first.kind
  editorRecord.value = first.record
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  editorVisible.value = true
  scrollToAnchor('hr-anchor-editor')
  uni.showToast({
    title: '已填入录入卡，核对后点保存',
    icon: 'none',
  })
}

// ── 列表定位与兼容通用（过敏）分支辅助 ──────────────────────────────────
function savedSnapshot(record: Record<string, any>, index: number) {
  return savedSnapshots.value[recordKey(record, index)] || null
}

function isSavedRecord(record: Record<string, any>, index: number) {
  return Boolean(savedSnapshot(record, index))
}

function isRecordDirty(record: Record<string, any>, index: number) {
  const snapshot = savedSnapshot(record, index)
  if (!snapshot) return true
  return JSON.stringify(stripLocalFields(record)) !== JSON.stringify(snapshot)
}

function isRecordSaving(record: Record<string, any>, index: number) {
  if (!props.savingRecordKey) return false
  return [
    recordKey(record, index),
    record.id,
    buildHealthRecordFocusIdentity(recordKindOf(record), record),
  ].some((value) => value === props.savingRecordKey)
}

function scrollToRecord(index: number) {
  const record = visibleRecords.value[index]
  if (!record) return
  scrollToAnchor(recordAnchorId(record, index))
}

function focusRecordByIdentity(
  identity: string | null | undefined,
  records: Record<string, any>[] = draftRecords.value,
) {
  const index = findHealthRecordFocusIndex(
    isVisitMode.value ? (props.visitKind || 'medical') : baseType.value,
    records,
    identity,
  )
  if (index < 0) return false
  expandedRecordKey.value = recordKey(records[index], index)
  scrollToRecord(index)
  return true
}

function getFieldConfig(type: HealthRecordType): FieldConfig {
  if (type === 'medical') {
    return {
      primary: { key: 'chiefComplaint', label: '症状或疾病' },
      date: { key: 'visitDate', label: '发病日期' },
      secondary: { key: 'diagnosis', label: '诊断结果' },
      status: { key: 'status', label: '状态', options: getMedicalStatusOptions() },
      notes: { key: 'notes', label: '补充说明' },
    }
  }
  if (type === 'checkup') {
    return {
      primary: { key: 'checkupType', label: '体检类型', options: getHealthCheckupTypeOptions() },
      date: { key: 'checkupDate', label: '体检日期' },
      secondary: null,
      status: null,
      notes: { key: 'notes', label: '体检说明' },
    }
  }
  return {
    primary: { key: 'allergen', label: '过敏原' },
    date: null,
    secondary: null,
    status: null,
    notes: { key: 'notes', label: '过敏反应/说明' },
  }
}

function fieldConfigForRecord(_record: Record<string, any>): FieldConfig {
  return getFieldConfig(baseType.value)
}

const EMPTY_FIELD = { key: '', label: '' }
function dateField(record: Record<string, any>) {
  return fieldConfigForRecord(record).date ?? EMPTY_FIELD
}
function secondaryField(record: Record<string, any>) {
  return fieldConfigForRecord(record).secondary ?? EMPTY_FIELD
}
function statusField(record: Record<string, any>) {
  return fieldConfigForRecord(record).status ?? { ...EMPTY_FIELD, options: [] as HealthCheckupTypeOption[] }
}
function notesField(record: Record<string, any>) {
  return fieldConfigForRecord(record).notes ?? EMPTY_FIELD
}

function readField(record: Record<string, any>, key: string) {
  const value = key ? record?.[key] : ''
  return typeof value === 'string' ? value : (value ?? '')
}

function fieldOptionLabels(options?: HealthCheckupTypeOption[] | null) {
  return (options ?? []).map((option) => option.label)
}

function fieldOptionIndex(
  record: Record<string, any>,
  options: HealthCheckupTypeOption[] | null | undefined,
  key: string,
) {
  const currentValue = readField(record, key)
  const matchedIndex = (options ?? []).findIndex(
    (option) => option.value === currentValue || option.label === currentValue,
  )
  return matchedIndex >= 0 ? matchedIndex : 0
}

function readOptionFieldLabel(
  record: Record<string, any>,
  options: HealthCheckupTypeOption[] | null | undefined,
  key: string,
) {
  const currentValue = readField(record, key)
  const matchedOption = (options ?? []).find(
    (option) => option.value === currentValue || option.label === currentValue,
  )
  return matchedOption?.label || formatHealthCheckupTypeLabel(currentValue)
}

function updateOptionField(
  index: number,
  key: string,
  options: HealthCheckupTypeOption[] | null | undefined,
  value: string | number,
) {
  const optionIndex = Number(value)
  const option = Number.isInteger(optionIndex) ? (options ?? [])[optionIndex] : null
  if (!option) return
  updateTextField(index, key, option.value)
}

function updateTextField(index: number, key: string, value: string) {
  const record = draftRecords.value[index]
  if (!record) return
  draftRecords.value[index] = {
    ...record,
    [key]: value,
  }
}

function toggleLegacyExpanded(index: number) {
  toggleRecordExpanded(index)
}

async function requestTypeChange(type: HealthRecordType) {
  if (type === currentType.value) return
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  emit('change-type', type)
}

function saveButtonText(record: Record<string, any>, index: number) {
  return isSavedRecord(record, index) && !isRecordDirty(record, index)
    ? '已保存'
    : '保存这一条'
}

function saveButtonDisabled(record: Record<string, any>, index: number) {
  return props.loading ||
    hasSavingRecord.value ||
    hasUploadingRecords.value ||
    isRecordSaving(record, index) ||
    (isSavedRecord(record, index) && !isRecordDirty(record, index))
}

function secondaryActionText(record: Record<string, any>, index: number) {
  return resolveHealthRecordSecondaryActionText(
    isSavedRecord(record, index),
    isRecordDirty(record, index),
  )
}

function saveRecord(index: number): boolean {
  const record = draftRecords.value[index]
  if (!record) return false
  const validationError = getHealthRecordValidationError(baseType.value, record)
  if (validationError) {
    expandedRecordKey.value = recordKey(record, index)
    scrollToRecord(index)
    uni.showToast({ title: validationError, icon: 'none', duration: 2500 })
    return false
  }
  const key = recordKey(record, index)
  emit('save-record', { type: recordKindOf(record), record: stripLocalFields(record), recordKey: key })
  return true
}

function cancelRecord(index: number) {
  const record = draftRecords.value[index]
  if (!record) return
  const key = recordKey(record, index)
  const snapshot = savedSnapshot(record, index)
  if (!snapshot) {
    draftRecords.value.splice(index, 1)
    if (expandedRecordKey.value === key) expandedRecordKey.value = null
    return
  }
  draftRecords.value[index] = normalizeDraftRecord(snapshot, key)
  expandedRecordKey.value = null
}

async function removeRecord(index: number) {
  const record = draftRecords.value[index]
  if (!record) return
  const key = recordKey(record, index)
  if (!isSavedRecord(record, index)) {
    draftRecords.value.splice(index, 1)
    if (expandedRecordKey.value === key) expandedRecordKey.value = null
    return
  }
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '删除记录',
      content: '删除后将无法恢复，确认继续吗？',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (!confirmed) return
  emit('delete-record', { type: recordKindOf(record), record: stripLocalFields(record) })
}

defineExpose({
  startScan,
  startDocumentScan,
  unconfirmedDraftCount: () => scanRef.value?.unconfirmedDraftCount?.() ?? 0,
  addRecord,
  hasUnsavedEditorDraft: () => editorVisible.value && editorDirty.value,
  isUploading: () => hasUploadingRecords.value,
  resetTransientState: () => {
    editorRef.value?.cleanupSessionUploads?.()
    closeEditor()
    scanActive.value = false
    scanRef.value?.reset?.()
    expandedRecordKey.value = null
  },
})
</script>

<style scoped lang="scss">
@import '../../styles/health-section.scss';

.scan-entry--hidden {
  display: none;
}

/* ── 新版就诊 / 体检卡片 ────────────────────────────────────────────────── */
.visit-card {
  background: #ffffff;
  border: 2rpx solid #dce8e0;
  border-left: 7rpx solid #0f7b49;
  border-radius: 28rpx;
  padding: 24rpx;
  box-shadow: 0 4rpx 16rpx rgba(30, 58, 47, 0.04);
}

.visit-card--recovered {
  border-left-color: #95ab9d;
}

.visit-card--checkup {
  border-color: #d6e4f0;
  border-left-color: #216d9b;
}

.visit-card--imaging {
  border-left-color: #5c8db0;
}

.visit-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.visit-card__meta {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.visit-card__date {
  font-size: 24rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.visit-card--recovered .visit-card__date {
  color: #4a5a4a;
}

.visit-card__badge {
  display: inline-block;
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  font-size: 21rpx;
  font-weight: 700;
  white-space: nowrap;
}

.visit-card__badge--treating {
  background: #fef3c7;
  color: #b45309;
}

.visit-card__badge--chronic {
  background: #ede9fe;
  color: #6d28d9;
}

.visit-card__badge--recovered {
  background: #eef3ef;
  color: #4f6b58;
}

.visit-card__badge--alert {
  background: #fef2eb;
  color: #c1572a;
}

.visit-card__badge--normal {
  background: #e6f2ea;
  color: #0f7b49;
}

.visit-card__badge--neutral {
  background: #edf3f8;
  color: #3d5a6d;
}

.visit-card__badge--imaging {
  background: #eef5fb;
  color: #216d9b;
}

.visit-card__actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.visit-card__edit {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 700;
  color: #0f7b49;
  background: #e6f2ea;
}

.visit-card--checkup .visit-card__edit {
  color: #216d9b;
  background: #e6eff6;
}

.visit-card__toggle {
  font-size: 23rpx;
  font-weight: 600;
  color: #6b7a6b;
}

.visit-card__collapsed,
.visit-card__expanded {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.visit-card__title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  line-height: 1.45;
  color: #1e2923;
  word-break: break-word;
}

.visit-card--recovered .visit-card__title {
  color: #26261f;
}

.visit-card__title--clamp {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.visit-card__summary {
  display: block;
  font-size: 24rpx;
  line-height: 1.55;
  color: #6b6653;
}

.visit-card__summary--clamp {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.visit-card__abnormal-bar {
  padding: 12rpx 18rpx;
  border-radius: 14rpx;
  background: #fffaf6;
  border: 1rpx solid #f5decb;
}

.visit-card__abnormal-text {
  display: block;
  font-size: 23rpx;
  line-height: 1.5;
  font-weight: 600;
  color: #9c4c26;
}

.visit-card__thumbs-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding-top: 8rpx;
  border-top: 1rpx solid #f0f4ef;
}

.visit-card--checkup .visit-card__thumbs-row {
  border-top-color: #eef3f7;
}

.visit-card__thumbs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.visit-card__mini-thumb {
  width: 56rpx;
  height: 56rpx;
  border-radius: 12rpx;
  background: #eef4ef;
  border: 1rpx solid #d4e6db;
}

.visit-card--checkup .visit-card__mini-thumb {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__mini-file {
  width: 56rpx;
  height: 56rpx;
  border-radius: 12rpx;
  background: #eaf4ee;
  border: 1rpx solid #d4e6db;
  display: flex;
  align-items: center;
  justify-content: center;
}

.visit-card--checkup .visit-card__mini-file {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__mini-file-text {
  font-size: 26rpx;
  line-height: 1;
}

.visit-card__thumbs-label {
  font-size: 22rpx;
  font-weight: 600;
  color: #0f7b49;
}

.visit-card--checkup .visit-card__thumbs-label {
  color: #216d9b;
}

/* 纯影像留档收起卡 */
.visit-card__imaging {
  margin-top: 14rpx;
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.visit-card__imaging-thumb {
  flex-shrink: 0;
  width: 104rpx;
  height: 104rpx;
  border-radius: 18rpx;
  background: #1e2d38;
  border: 2rpx solid #c8dceb;
}

.visit-card__imaging-tile {
  flex-shrink: 0;
  width: 104rpx;
  height: 104rpx;
  border-radius: 18rpx;
  background: #1e2d38;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
}

.visit-card__imaging-icon {
  font-size: 32rpx;
  line-height: 1;
}

.visit-card__imaging-label {
  font-size: 20rpx;
  color: #bfe0f7;
}

.visit-card__imaging-desc {
  flex: 1;
  min-width: 0;
  font-size: 23rpx;
  line-height: 1.55;
  color: #5d6c78;
}

/* 展开阅读态 */
.visit-card__detail-box {
  padding: 20rpx;
  border-radius: 20rpx;
  background: #f7faf7;
  border: 1rpx solid #e6efe8;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.visit-card--checkup .visit-card__detail-box {
  background: #f6f9fc;
  border-color: #e3edf5;
}

.visit-card__detail-row {
  display: flex;
  align-items: flex-start;
  font-size: 24rpx;
  line-height: 1.6;
}

.visit-card__detail-row--block {
  flex-direction: column;
  gap: 8rpx;
  padding-top: 8rpx;
  border-top: 1rpx solid #e7eff5;
}

.visit-card__detail-label {
  flex-shrink: 0;
  font-weight: 600;
  color: #708074;
}

.visit-card--checkup .visit-card__detail-label {
  color: #5f7486;
}

.visit-card__detail-value {
  flex: 1;
  min-width: 0;
  color: #26261f;
  white-space: pre-wrap;
  word-break: break-word;
}

.visit-card__attachments {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  padding-top: 6rpx;
}

.visit-card__thumbs--lg {
  gap: 14rpx;
}

.visit-card__thumb-lg {
  width: 96rpx;
  height: 96rpx;
  border-radius: 16rpx;
  background: #e9f3ec;
  border: 2rpx solid #cfe2d5;
}

.visit-card--checkup .visit-card__thumb-lg {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__file-lg {
  min-width: 140rpx;
  max-width: 220rpx;
  height: 96rpx;
  padding: 0 16rpx;
  box-sizing: border-box;
  border-radius: 16rpx;
  background: #e9f3ec;
  border: 2rpx solid #cfe2d5;
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.visit-card--checkup .visit-card__file-lg {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__file-lg-icon {
  font-size: 28rpx;
  line-height: 1;
}

.visit-card__file-lg-name {
  font-size: 22rpx;
  font-weight: 600;
  color: #0f7b49;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.visit-card--checkup .visit-card__file-lg-name {
  color: #216d9b;
}

.visit-card__thumbs-hint {
  font-size: 22rpx;
  color: #6b7a6b;
}

/* 就诊一键切换状态条 */
.visit-card__status-bar {
  margin-top: 4rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #eef2ec;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.visit-card__status-label {
  flex-shrink: 0;
  font-size: 23rpx;
  color: #6b7a6b;
}

.visit-card__status-chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10rpx;
}

.visit-card__status-chip {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 500;
  color: #6b7a6b;
  background: #f2f4ef;
  border: 2rpx solid transparent;
}

.visit-card__status-chip--on-treating {
  background: #fef3c7;
  color: #b45309;
  border-color: rgba(180, 83, 9, 0.28);
  font-weight: 700;
}

.visit-card__status-chip--on-chronic {
  background: #ede9fe;
  color: #6d28d9;
  border-color: rgba(109, 40, 217, 0.28);
  font-weight: 700;
}

.visit-card__status-chip--on-recovered {
  background: #eef3ef;
  color: #4f6b58;
  border-color: rgba(79, 107, 88, 0.28);
  font-weight: 700;
}

.visit-card__status-chip--busy {
  opacity: 0.6;
}

.visit-card__status-chip--disabled {
  opacity: 0.45;
}

/* ── 通用（过敏兼容）分支样式 ────────────────────────────────────────────── */
.record-type-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12rpx;
  margin-top: 24rpx;
  padding: 8rpx;
  border-radius: 24rpx;
  background: rgba(32, 52, 63, 0.06);
}

.record-type-tabs__item {
  margin: 0;
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 18rpx;
  font-size: 24rpx;
  font-weight: 700;
  color: #526872;
  background: transparent;
}

.record-type-tabs__item::after,
.record-card__delete::after,
.record-card__action::after {
  border: none;
}

.record-type-tabs__item--active {
  color: #fff;
}

.record-type-tabs__item--active.health-records--allergy {
  background: #ad5b2a;
}

.health-records--checkup .health-section__empty {
  background: rgba(33, 109, 155, 0.06);
  border-color: rgba(33, 109, 155, 0.2);
}

.health-records--allergy .health-section__empty {
  background: rgba(173, 91, 42, 0.08);
}

.record-card {
  padding: 24rpx;
  border-radius: 24rpx;
  background: #fffaf6;
  border: 1rpx solid rgba(173, 91, 42, 0.1);
}

.record-card--dirty {
  border-color: rgba(15, 107, 67, 0.22);
}

.record-card__header,
.record-card__actions {
  display: flex;
}

.record-card__actions {
  justify-content: space-between;
  gap: 18rpx;
  margin-top: 24rpx;
}

.record-card__header {
  align-items: flex-start;
  gap: 18rpx;
}

.record-card__header-main {
  flex: 1;
  min-width: 0;
}

.record-card__header-actions,
.record-card__meta {
  display: flex;
  align-items: center;
}

.record-card__header-actions {
  flex-shrink: 0;
  gap: 12rpx;
  flex-direction: column;
  align-items: flex-end;
}

.record-card__date {
  font-size: 24rpx;
  font-weight: 600;
  color: #415a65;
}

.record-card__summary {
  margin-top: 14rpx;
}

.record-card__summary-heading {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.record-card__summary-title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #17313f;
}

.record-card__summary-detail {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #6d808a;
}

.record-card__toggle {
  flex-shrink: 0;
  padding: 8rpx 14rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #5d767f;
  background: rgba(76, 100, 109, 0.08);
}

.record-card__delete {
  padding: 0 18rpx;
  height: 60rpx;
  line-height: 60rpx;
  border-radius: 18rpx;
  font-size: 24rpx;
  color: #a63f3f;
  background: rgba(218, 82, 82, 0.08);
}

.record-card__body {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid rgba(15, 107, 67, 0.08);
}

.field-group {
  margin-top: 16rpx;
  padding: 20rpx 22rpx;
  border-radius: 18rpx;
  background: #f7f9f2;
  border: 1rpx solid rgba(30, 46, 36, 0.05);
}

.field-label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #415a65;
}

.field-input,
.field-picker,
.field-textarea {
  display: block;
  margin-top: 10rpx;
  width: 100%;
  box-sizing: border-box;
  border-radius: 20rpx;
  font-size: 26rpx;
  color: #17313f;
  background: #fff;
  border: 1rpx solid rgba(28, 48, 59, 0.08);
}

.field-input {
  height: 92rpx;
  line-height: 92rpx;
  padding: 0 24rpx;
}

.field-picker {
  min-height: 92rpx;
  display: flex;
  align-items: center;
  padding: 18rpx 24rpx;
  line-height: 1.6;
  color: #4e6771;
}

.field-textarea {
  min-height: 180rpx;
  padding: 20rpx 24rpx;
  line-height: 1.7;
}

.record-card__action {
  flex: 1;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 22rpx;
  font-size: 26rpx;
  font-weight: 700;
}

.record-card__action--ghost {
  color: #4c646d;
  background: rgba(76, 100, 109, 0.1);
}

.record-card__action--primary {
  color: #fff;
  background: linear-gradient(135deg, #c87439 0%, #ad5b2a 100%);
}

.record-card__action--primary-only {
  width: 100%;
}

.record-card__action--disabled {
  opacity: 0.6;
}
</style>
