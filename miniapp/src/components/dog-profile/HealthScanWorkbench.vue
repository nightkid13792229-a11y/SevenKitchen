<template>
  <view v-if="visible" class="workbench" :class="targetType === 'CHECKUP_REPORT' ? 'workbench--checkup' : 'workbench--medical'">
    <view class="workbench__card">
      <!-- 顶栏：标题 + 原图(N) 收起胶囊 + 放弃 -->
      <view class="workbench__head">
        <view class="workbench__title-group">
          <text class="workbench__title">核对识别结果</text>
          <text class="workbench__subtitle">{{ sourceKind === 'wechat' ? '来自微信文字提取' : 'AI 已识别整理' }}</text>
        </view>
        <view class="workbench__head-actions">
          <view
            v-if="pageOutcomes.length > 0"
            class="workbench__orig-pill"
            @tap="originalsOpen = !originalsOpen"
          >
            <text class="workbench__orig-text">原图({{ pageOutcomes.length }}) {{ originalsOpen ? '▴' : '▾' }}</text>
          </view>
          <text class="workbench__discard-link" @tap="onCancelTap">放弃</text>
        </view>
      </view>

      <!-- 默认收起的原图抽屉：不抢正文，点原图(N)或疑点跳转即展开 -->
      <view v-if="originalsOpen && pageOutcomes.length > 0" class="workbench__originals">
        <view class="workbench__orig-grid">
          <view
            v-for="page in pageOutcomes"
            :key="`orig-${page.index}`"
            class="workbench__orig-item"
            :class="`workbench__orig-item--${page.status}`"
            @tap="previewPage(page.path)"
          >
            <image v-if="page.path" class="workbench__orig-thumb" :src="page.path" mode="aspectFill" />
            <view v-else class="workbench__orig-pdf">
              <text class="workbench__orig-pdf-icon">📄</text>
              <text class="workbench__orig-pdf-name">{{ page.fileName || 'PDF' }}</text>
            </view>
            <text class="workbench__orig-idx">第{{ page.index }}份</text>
          </view>
        </view>
        <view v-if="flatPageWarnings.length > 0" class="workbench__orig-warnings">
          <text
            v-for="(w, wi) in flatPageWarnings"
            :key="`pw-${wi}`"
            class="workbench__orig-warn"
            @tap="previewPage(w.path)"
          >第 {{ w.index }} 份提示：{{ w.text }}</text>
        </view>
      </view>

      <!-- 分类提示条 + 未入库前无损切换看病 / 体检 -->
      <view class="workbench__kind-bar">
        <view class="workbench__kind-info">
          <text class="workbench__kind-badge" :class="targetType === 'CHECKUP_REPORT' ? 'workbench__kind-badge--blue' : 'workbench__kind-badge--green'">
            {{ targetType === 'CHECKUP_REPORT' ? '体检' : '看病' }}
          </text>
          <text class="workbench__kind-desc">将按「{{ targetType === 'CHECKUP_REPORT' ? '体检' : '看病' }}」记录保存</text>
        </view>
        <text class="workbench__kind-switch" @tap="toggleTargetType">
          改存为「{{ targetType === 'CHECKUP_REPORT' ? '看病' : '体检' }}」 ⇄
        </text>
      </view>

      <!-- 跨页冲突 / 宠物名不符 / 被跳过的页面提醒（点它直开原图抽屉对照） -->
      <view v-if="topWarnings.length > 0" class="workbench__alert-box" @tap="originalsOpen = true">
        <text
          v-for="(msg, idx) in topWarnings"
          :key="`tw-${idx}`"
          class="workbench__alert-text"
        >⚠️ {{ msg }}</text>
        <text v-if="pageOutcomes.length > 0 && !originalsOpen" class="workbench__alert-jump">点此展开原图对照 ›</text>
      </view>

      <!-- 核心字段轻量直改卡片 -->
      <view class="workbench__section">
        <view class="workbench__field">
          <text class="workbench__label">{{ targetType === 'CHECKUP_REPORT' ? '体检日期' : '就诊日期' }}</text>
          <picker mode="date" :disabled="saving" :value="draftDate" @change="onDateChange">
            <view class="workbench__picker">
              <text :class="draftDate ? 'workbench__value' : 'workbench__ph'">{{ draftDate || '请选择日期' }}</text>
              <text class="workbench__arrow">选择 ›</text>
            </view>
          </picker>
        </view>

        <view class="workbench__field">
          <text class="workbench__label">{{ targetType === 'CHECKUP_REPORT' ? '体检机构 / 医院' : '就诊医院' }}</text>
          <input
            class="workbench__input"
            type="text"
            :disabled="saving"
            :value="form.hospitalName"
            placeholder="选填：如 芭比堂动物医院"
            @input="onTextInput('hospitalName', $event)"
          />
        </view>

        <template v-if="targetType === 'MEDICAL_RECORD'">
          <view class="workbench__field">
            <text class="workbench__label">医生诊断</text>
            <textarea
              class="workbench__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.diagnosis"
              placeholder="例如：急性肠胃炎"
              @input="onTextInput('diagnosis', $event)"
            />
          </view>
          <view class="workbench__field">
            <text class="workbench__label">症状</text>
            <textarea
              class="workbench__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.chiefComplaint"
              placeholder="例如：呕吐、拉稀"
              @input="onTextInput('chiefComplaint', $event)"
            />
          </view>
          <view class="workbench__field">
            <text class="workbench__label">当前状态</text>
            <view class="workbench__chips">
              <text
                v-for="opt in statusOptions"
                :key="opt.value"
                class="workbench__chip"
                :class="form.status === opt.value ? `workbench__chip--on-${opt.tone}` : ''"
                @tap="setStatus(opt.value)"
              >{{ opt.label }}</text>
            </view>
          </view>
          <view class="workbench__field">
            <text class="workbench__label">用药（仅记药名，逗号或顿号隔开）</text>
            <input
              class="workbench__input"
              type="text"
              :disabled="saving"
              :value="form.medications"
              placeholder="例如：速诺、益生菌"
              @input="onTextInput('medications', $event)"
            />
          </view>
          <view class="workbench__field">
            <view class="workbench__label-row">
              <text class="workbench__label">复诊日期</text>
              <text v-if="form.followUpDate" class="workbench__clear" @tap="clearFollowUpDate">清空</text>
            </view>
            <picker mode="date" :disabled="saving" :value="form.followUpDate" @change="onFollowUpChange">
              <view class="workbench__picker">
                <text :class="form.followUpDate ? 'workbench__value' : 'workbench__ph'">{{ form.followUpDate || '选填：医生建议几号复诊' }}</text>
                <text class="workbench__arrow">选择 ›</text>
              </view>
            </picker>
          </view>
          <view class="workbench__field">
            <text class="workbench__label">医嘱</text>
            <textarea
              class="workbench__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.treatment"
              placeholder="例如：清淡饮食，按时复查"
              @input="onTextInput('treatment', $event)"
            />
          </view>
        </template>

        <template v-else>
          <view class="workbench__field">
            <text class="workbench__label">检查结论</text>
            <textarea
              class="workbench__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.findings"
              placeholder="例如：肝肾功基本正常，ALT 轻度偏高"
              @input="onTextInput('findings', $event)"
            />
          </view>
          <view class="workbench__field">
            <text class="workbench__label">医生建议</text>
            <textarea
              class="workbench__textarea"
              auto-height
              :maxlength="-1"
              :disabled="saving"
              :value="form.recommendations"
              placeholder="例如：低脂饮食调理，两周后复查"
              @input="onTextInput('recommendations', $event)"
            />
          </view>
        </template>

        <view class="workbench__field">
          <text class="workbench__label">补充说明</text>
          <textarea
            class="workbench__textarea"
            auto-height
            :maxlength="-1"
            :disabled="saving"
            :value="form.notes"
            placeholder="选填"
            @input="onTextInput('notes', $event)"
          />
        </view>
      </view>

      <!-- 化验指标轻量核对区：默认只露出异常项与疑点项，正常项一键折叠 -->
      <view v-if="labList.length > 0" class="workbench__lab-section">
        <view class="workbench__lab-head">
          <text class="workbench__lab-title">化验指标核对（共 {{ labList.length }} 项）</text>
          <text class="workbench__lab-add" @tap="addLabItem">+ 加一项</text>
        </view>
        <text v-if="attentionIndices.length === 0" class="workbench__lab-ok">
          ✓ 暂未发现异常或疑点项，可展开核对全部正常指标
        </text>

        <view
          v-for="itemIdx in attentionIndices"
          :key="`lab-att-${itemIdx}`"
          class="workbench__lab-row"
          :class="labList[itemIdx].doubtReason ? 'workbench__lab-row--doubt' : 'workbench__lab-row--abnormal'"
        >
          <view class="workbench__lab-row-top">
            <input
              class="workbench__lab-name"
              :value="labList[itemIdx].name"
              placeholder="指标名"
              @input="onLabInput(itemIdx, 'name', $event)"
            />
            <view class="workbench__lab-flag-pill" @tap="cycleLabFlag(itemIdx)">
              <text :class="isAbnormalFlag(labList[itemIdx].flag) ? 'workbench__lab-flag-alert' : 'workbench__lab-flag-norm'">
                {{ labList[itemIdx].flag || '正常' }} ▾
              </text>
            </view>
            <text class="workbench__lab-del" @tap="removeLabItem(itemIdx)">×</text>
          </view>
          <view class="workbench__lab-row-vals">
            <input
              class="workbench__lab-val"
              :value="labList[itemIdx].value"
              placeholder="数值"
              @input="onLabInput(itemIdx, 'value', $event)"
            />
            <input
              class="workbench__lab-unit"
              :value="labList[itemIdx].unit || ''"
              placeholder="单位"
              @input="onLabInput(itemIdx, 'unit', $event)"
            />
          </view>
          <text v-if="labList[itemIdx].doubtReason" class="workbench__lab-doubt">
            疑点：{{ labList[itemIdx].doubtReason }}
          </text>
        </view>

        <view
          v-if="normalIndices.length > 0"
          class="workbench__normal-toggle"
          @tap="normalExpanded = !normalExpanded"
        >
          <text class="workbench__normal-toggle-text">
            {{ normalExpanded ? '收起正常指标 ▴' : `展开其余 ${normalIndices.length} 项正常指标 ▾` }}
          </text>
        </view>

        <template v-if="normalExpanded">
          <view
            v-for="itemIdx in normalIndices"
            :key="`lab-norm-${itemIdx}`"
            class="workbench__lab-row"
          >
            <view class="workbench__lab-row-top">
              <input
                class="workbench__lab-name"
                :value="labList[itemIdx].name"
                placeholder="指标名"
                @input="onLabInput(itemIdx, 'name', $event)"
              />
              <view class="workbench__lab-flag-pill" @tap="cycleLabFlag(itemIdx)">
                <text class="workbench__lab-flag-norm">{{ labList[itemIdx].flag || '正常' }} ▾</text>
              </view>
              <text class="workbench__lab-del" @tap="removeLabItem(itemIdx)">×</text>
            </view>
            <view class="workbench__lab-row-vals">
              <input
                class="workbench__lab-val"
                :value="labList[itemIdx].value"
                placeholder="数值"
                @input="onLabInput(itemIdx, 'value', $event)"
              />
              <input
                class="workbench__lab-unit"
                :value="labList[itemIdx].unit || ''"
                placeholder="单位"
                @input="onLabInput(itemIdx, 'unit', $event)"
              />
            </view>
          </view>
        </template>
      </view>

      <text v-if="displayError" class="workbench__error">{{ displayError }}</text>

      <!-- 底部操作栏 -->
      <view class="workbench__actions">
        <view
          v-if="sourceKind === 'scan'"
          class="workbench__btn workbench__btn--ghost"
          @tap="onAppendScanTap"
        >
          <text>+ 补传图/PDF</text>
        </view>
        <view
          class="workbench__btn workbench__btn--cancel"
          @tap="onCancelTap"
        >
          <text>放弃</text>
        </view>
        <view
          class="workbench__btn workbench__btn--save"
          :class="{ 'workbench__btn--disabled': saving }"
          @tap="onSaveTap"
        >
          <text>{{ saving ? '保存中…' : '确认保存记录' }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  buildSingleScannedRecord,
  formatIgnoredScanPagesNote,
  getHealthVisitValidationError,
  getSelectableMedicalStatusOptions,
} from '../../utils/health-records'
import {
  dedupeStructuredLabItems,
  evaluateLabDoubts,
  formatStructuredLabItemsToText,
  isAbnormalLabFlag,
  normalizeStructuredLabItems,
  type StructuredLabItem,
} from '../../utils/lab-values'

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
  saving?: boolean
  serverError?: string
}>(), {
  dogName: '',
  pageOutcomes: () => [],
  patientNameMismatch: '',
  doubtWarnings: () => [],
  ignoredPagesNote: '',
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
const sessionActive = ref(false)
const dirtyFields = ref<Set<string>>(new Set())
const labDirty = ref(false)
type WorkbenchDraftSnapshot = {
  visitDate: string
  checkupDate: string
  hospitalName: string
  diagnosis: string
  chiefComplaint: string
  status: string
  treatment: string
  medications: string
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
    medications: form.medications,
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
  if (dirtyFields.value.has(field)) {
    return
  }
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
    form.medications = Array.isArray(draft.medications)
      ? draft.medications.map((m: unknown) => String(m || '').trim()).filter(Boolean).join('、')
      : String(draft.medications || '')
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
    void formatIgnoredScanPagesNote
    return
  }

  // switch（看病 <-> 体检互切）或 append（补传增补）：严守不丢已修改字段与已增删指标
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
  const medText = Array.isArray(draft.medications)
    ? draft.medications.map((m: unknown) => String(m || '').trim()).filter(Boolean).join('、')
    : String(draft.medications || '')
  assignNonDirtyOrFallback('medications', medText, cached?.medications)
  assignNonDirtyOrFallback('exams', String(draft.exams || ''), cached?.exams)
  assignNonDirtyOrFallback('vitals', String(draft.vitals || ''), cached?.vitals)
  assignNonDirtyOrFallback('findings', String(draft.findings || ''), cached?.findings)
  assignNonDirtyOrFallback('recommendations', String(draft.recommendations || ''), cached?.recommendations)
  assignNonDirtyOrFallback('veterinarian', String(draft.veterinarian || ''), cached?.veterinarian)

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

  void formatIgnoredScanPagesNote
}

watch(
  () => [props.visible, props.rawGroups, props.initialTargetType] as const,
  ([vis]) => {
    if (!vis) {
      sessionActive.value = false
      dirtyFields.value = new Set()
      labDirty.value = false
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

function toggleTargetType() {
  const prev = targetType.value
  cachedByType[prev] = snapshotCurrentDraft()
  const next = prev === 'CHECKUP_REPORT' ? 'MEDICAL_RECORD' : 'CHECKUP_REPORT'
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

function previewPage(path: string) {
  const urls = (props.pageOutcomes || []).map((p) => p.path).filter(Boolean)
  const targetUrl = path || form.attachments.find((u) => !String(u).toLowerCase().endsWith('.pdf')) || ''
  if (!targetUrl) {
    uni.showToast({ title: 'PDF 原件保存后可在详情直接打开查看', icon: 'none' })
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
  | 'medications'
  | 'findings'
  | 'recommendations'
  | 'notes'

function onTextInput(field: EditableField, event: any) {
  form[field] = String(event?.detail?.value ?? '')
  markDirty(field)
  validationError.value = ''
}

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

const FLAG_CYCLE = ['正常', '偏高', '偏低', '异常'] as const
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
    { name: '', value: '', unit: '', flag: '异常', abnormal: true, doubtReason: '新增指标，请填写内容' },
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
    itemList: ['从相册补充图片', '拍照补充', '从微信聊天补充 PDF'],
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

  const candidate: Record<string, any> = {
    visitDate: form.visitDate,
    checkupDate: form.checkupDate,
    hospitalName: form.hospitalName,
    diagnosis: form.diagnosis,
    chiefComplaint: form.chiefComplaint,
    status: form.status || 'TREATING',
    treatment: form.treatment,
    medications: form.medications,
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
.workbench {
  margin-bottom: 24rpx;
}

.workbench__card {
  background: #ffffff;
  border-radius: 28rpx;
  padding: 26rpx 24rpx;
  border: 2rpx solid #cfe4d6;
  box-shadow: 0 12rpx 32rpx rgba(25, 58, 43, 0.08);
}

.workbench--checkup .workbench__card {
  border-color: #c8dfef;
}

.workbench__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding-bottom: 16rpx;
  border-bottom: 1rpx solid #edf2ed;
}

.workbench__title-group {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}

.workbench__title {
  font-size: 31rpx;
  font-weight: 800;
  color: #1d392d;
}

.workbench__subtitle {
  font-size: 21rpx;
  color: #718176;
}

.workbench__head-actions {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.workbench__orig-pill {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #edf5ef;
  border: 1rpx solid #cde2d3;
}

.workbench__orig-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #1f6b43;
}

.workbench__discard-link {
  font-size: 24rpx;
  font-weight: 600;
  color: #7c857e;
  padding: 6rpx 10rpx;
}

.workbench__originals {
  margin-top: 16rpx;
  padding: 16rpx;
  border-radius: 18rpx;
  background: #f6f9f7;
}

.workbench__orig-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.workbench__orig-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}

.workbench__orig-thumb,
.workbench__orig-pdf {
  width: 110rpx;
  height: 110rpx;
  border-radius: 14rpx;
  background: #eaf1ec;
  border: 1rpx solid #d4e3d7;
}

.workbench__orig-pdf {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 8rpx;
  box-sizing: border-box;
}

.workbench__orig-pdf-icon {
  font-size: 32rpx;
}

.workbench__orig-pdf-name {
  font-size: 18rpx;
  color: #364d3e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 96rpx;
}

.workbench__orig-idx {
  font-size: 20rpx;
  color: #657369;
}

.workbench__orig-warnings {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.workbench__orig-warn {
  font-size: 22rpx;
  color: #b45309;
  line-height: 1.45;
}

.workbench__kind-bar {
  margin-top: 16rpx;
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: #f4f8f5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.workbench--checkup .workbench__kind-bar {
  background: #f2f8fc;
}

.workbench__kind-info {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.workbench__kind-badge {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 21rpx;
  font-weight: 700;
}

.workbench__kind-badge--green {
  background: #dff0e5;
  color: #1c6b42;
}

.workbench__kind-badge--blue {
  background: #dfeef9;
  color: #1c649c;
}

.workbench__kind-desc {
  font-size: 23rpx;
  color: #495a4f;
}

.workbench__kind-switch {
  font-size: 23rpx;
  font-weight: 700;
  color: #1c649c;
}

.workbench__alert-box {
  margin-top: 14rpx;
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: #fff8eb;
  border: 1rpx solid #f6dcab;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.workbench__alert-text {
  font-size: 23rpx;
  color: #9a510c;
  line-height: 1.5;
}

.workbench__alert-jump {
  font-size: 21rpx;
  font-weight: 700;
  color: #b45309;
}

.workbench__section {
  margin-top: 18rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.workbench__field {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.workbench__label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.workbench__label {
  font-size: 23rpx;
  font-weight: 600;
  color: #536459;
}

.workbench__clear {
  font-size: 22rpx;
  color: #c1572a;
}

.workbench__input,
.workbench__textarea,
.workbench__picker {
  width: 100%;
  box-sizing: border-box;
  background: #f7f9f7;
  border: 1rpx solid #e0e8e2;
  border-radius: 16rpx;
  padding: 14rpx 18rpx;
  font-size: 26rpx;
  color: #1d2d23;
}

.workbench__picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.workbench__ph {
  color: #9aa59d;
}

.workbench__arrow {
  font-size: 22rpx;
  color: #6b7b70;
}

.workbench__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.workbench__chip {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 23rpx;
  font-weight: 600;
  color: #59675d;
  background: #f1f4f1;
}

.workbench__chip--on-treating {
  background: #fef3c7;
  color: #b45309;
}

.workbench__chip--on-chronic {
  background: #e6eef5;
  color: #355a7a;
}

.workbench__chip--on-recovered {
  background: #e2f2e7;
  color: #1c6b42;
}

.workbench__lab-section {
  margin-top: 22rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #edf2ed;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.workbench__lab-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.workbench__lab-title {
  font-size: 25rpx;
  font-weight: 700;
  color: #213d30;
}

.workbench__lab-add {
  font-size: 23rpx;
  font-weight: 700;
  color: #1f6b43;
}

.workbench__lab-ok {
  font-size: 23rpx;
  color: #2b6f47;
  padding: 10rpx 14rpx;
  border-radius: 12rpx;
  background: #eff8f2;
}

.workbench__lab-row {
  padding: 14rpx 16rpx;
  border-radius: 16rpx;
  background: #f8faf8;
  border: 1rpx solid #e3ebe5;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.workbench__lab-row--abnormal {
  background: #fff9f5;
  border-color: #f4d7c3;
}

.workbench__lab-row--doubt {
  background: #fffcf0;
  border-color: #f3dc8a;
}

.workbench__lab-row-top {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.workbench__lab-name {
  flex: 1;
  font-size: 25rpx;
  font-weight: 600;
  color: #1f2f25;
  background: #ffffff;
  padding: 6rpx 12rpx;
  border-radius: 10rpx;
  border: 1rpx solid #e4ece6;
}

.workbench__lab-flag-pill {
  padding: 6rpx 14rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #dce4de;
  font-size: 22rpx;
  font-weight: 700;
}

.workbench__lab-flag-alert {
  color: #c1572a;
}

.workbench__lab-flag-norm {
  color: #4f6b58;
}

.workbench__lab-del {
  font-size: 32rpx;
  color: #9aa49e;
  padding: 0 8rpx;
}

.workbench__lab-row-vals {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.workbench__lab-val {
  flex: 1.2;
  font-size: 24rpx;
  background: #ffffff;
  padding: 6rpx 12rpx;
  border-radius: 10rpx;
  border: 1rpx solid #e4ece6;
}

.workbench__lab-unit {
  flex: 0.8;
  font-size: 24rpx;
  background: #ffffff;
  padding: 6rpx 12rpx;
  border-radius: 10rpx;
  border: 1rpx solid #e4ece6;
}

.workbench__lab-doubt {
  font-size: 21rpx;
  color: #9a5b13;
}

.workbench__normal-toggle {
  padding: 12rpx;
  border-radius: 14rpx;
  background: #f2f6f3;
  text-align: center;
}

.workbench__normal-toggle-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #4f6958;
}

.workbench__error {
  display: block;
  margin-top: 14rpx;
  font-size: 23rpx;
  color: #b42318;
}

.workbench__actions {
  margin-top: 22rpx;
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.workbench__btn {
  height: 80rpx;
  border-radius: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 26rpx;
  font-weight: 700;
}

.workbench__btn--ghost {
  padding: 0 18rpx;
  background: #f2f7f3;
  color: #1f6b43;
  border: 1rpx solid #cce0d2;
}

.workbench__btn--cancel {
  padding: 0 24rpx;
  background: #f5f6f5;
  color: #5b655e;
}

.workbench__btn--save {
  flex: 1;
  background: #1f6b43;
  color: #ffffff;
}

.workbench--checkup .workbench__btn--save {
  background: #1c649c;
}

.workbench__btn--disabled {
  opacity: 0.6;
}
</style>
