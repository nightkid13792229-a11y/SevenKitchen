<template>
  <!-- ══ 疫苗板块 · 编排（2026-12-10 疫苗专项瘦身与提醒闭环）══════════════════
       从上到下：下一针主卡（含倒计时、日历/微信提醒、合打外露）→ 近期安排（折叠远期 + 收纳已忽略）→ 接种记录（极简行 + 附件底栏）
       录入器与识别确认页均为底部专注抽屉，不挤乱主视图。 -->
  <view class="vaccine-tab">
    <view v-if="loadError" class="vk-state">
      <text class="vk-state__title">免疫计划没加载出来</text>
      <text class="vk-state__desc">{{ loadError }}</text>
      <text class="vk-state__btn" @tap="reload">重新加载</text>
    </view>

    <view v-else-if="loading && !planData" class="vk-state">
      <text class="vk-state__title">正在读取免疫计划…</text>
      <text class="vk-state__desc">马上就好。</text>
    </view>

    <template v-else>
      <view v-if="planData && !planData.birthday" class="vk-state">
        <text class="vk-state__title">档案里还缺一个生日</text>
        <text class="vk-state__desc">免疫计划是按生日算的 —— 填上生日，这里就知道该什么时候打了。</text>
        <text class="vk-state__btn" @tap="goFillBirthday">去填生日</text>
      </view>

      <NextCard
        v-if="planData?.birthday"
        :next="nextStep"
        :age-weeks="planData?.ageWeeks || 0"
        :ignored-items="ignoredItems"
        :ignored-count="ignoredCount"
        :records-count="records.length + tests.length"
        :reminder-quota="reminderQuota"
        :safety-alerts="safetyAlerts"
        :dismissed-medical-id="dismissedMedicalId"
        @record="onRecordStep"
        @record-combo="onRecordCombo"
        @antibody="onAntibody"
        @ignore="onIgnore"
        @skip-recheck="onSkipRecheck"
        @dismiss-medical="onDismissMedical"
        @go-checkup="onGoCheckup"
        @add-calendar="onAddCalendar"
        @subscribe="onSubscribeReminder"
        @backfill="onBackfillOrScan"
      />

      <!-- 唯一录入器（底部专注抽屉） -->
      <view v-if="editorVisible" id="vk-anchor-editor">
        <RecordEditor
          :visible="editorVisible"
          :heading="editorHeading"
          :mode="editorMode"
          :record="editorRecord"
          :test="editorTest"
          :products="catalogProducts"
          :component-options="componentOptions"
          :disambiguation-presets="disambiguationPresets"
          :preset-name="editorPresetName"
          :preset-components="editorPresetComponents"
          :preset-attachments="editorPresetAttachments"
          :quick-products="editorQuickProducts"
          :combo-products="editorComboProducts"
          :backfill-mode="editorBackfillMode"
          :reset-nonce="editorResetNonce"
          :saving="saving"
          :preset-date="editorDate"
          :preset="antibodyPreset"
          @save-record="onSaveRecord"
          @save-test="onSaveTest"
          @remove="onRemoveFromEditor"
          @cancel="closeEditor"
        />
      </view>

      <!-- 识别结果逐条确认（底部专注抽屉） -->
      <ScanConfirm
        v-if="scanRows.length > 0"
        id="vk-anchor-scan"
        :drafts="scanRows"
        :products="catalogProducts"
        :disambiguation-presets="disambiguationPresets"
        :scan-meta="scanMeta"
        :saving="saving"
        @save="onScanSave"
        @discard="onScanDiscard"
        @add-manual="onAddManualRecord"
        @fix-row="onScanFixRow"
        @rescan-page="onRescanPage"
      />

      <HealthDocumentScan
        ref="scanRef"
        v-if="dogId"
        :dog-id="dogId"
        :dog-name="dogName"
        document-type="AUTO"
        entry-kind="vaccine"
        upload-type="vaccine"
        hide-trigger
        defer-confirm
        @scanned="onScanned"
      />

      <PlanTimeline
        v-if="planData?.birthday"
        :plan="planSteps"
        :rhythm="rhythm"
        :next-key="nextKey"
        :ignored-items="ignoredItems"
        :ignored-count="ignoredCount"
        @record="onRecordStep"
        @antibody="onAntibody"
        @ignore="onIgnore"
        @restore="onRestore"
      />

      <RecordList
        :records="records"
        :tests="tests"
        :loading="loading"
        :pending-review-count="pendingReviewCount"
        :conflicts="planConflicts"
        @edit-record="onEditRecord"
        @edit-test="onEditTest"
        @verify-record="onVerifyRecord"
        @preview="previewAttachments"
        @remove-attachment="onRemoveAttachment"
      />
    </template>

    <IgnoreSheet
      :visible="Boolean(ignoreStep)"
      :saving="saving"
      :kind="ignoreStep?.kind || ''"
      :age-weeks="planData?.ageWeeks || 0"
      @confirm="onIgnoreConfirm"
      @cancel="ignoreStep = null"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import NextCard from './NextCard.vue'
import PlanTimeline from './PlanTimeline.vue'
import RecordList from './RecordList.vue'
import RecordEditor from './RecordEditor.vue'
import ScanConfirm from './ScanConfirm.vue'
import IgnoreSheet from './IgnoreSheet.vue'
import HealthDocumentScan from '../dog-profile/HealthDocumentScan.vue'
import { vaccineApi } from '../../api/vaccines'
import { dogApi } from '../../api/dogs'
import { extractHealthAttachmentKey } from '../../utils/health-records'
import { todayDateText } from '../../utils/date'
import {
  addVaccineToPhoneCalendar,
  requestVaccineSubscribe,
} from '../../utils/vaccine-reminder'
import {
  readCatalogProducts,
  readComponentOptions,
  readDisambiguationPresets,
  scanRowReview,
} from '../../domain/vaccine/catalog'
import type {
  AntibodyTest,
  AntibodyTestPayload,
  CoreAntibodyOutcome,
  CoreAntigenDetails,
  VaccineCatalogResponse,
  VaccinePlanResponse,
  VaccineRecord,
  VaccineRecordPayload,
  VaccineScanMeta,
  VaccineScanPageOutcome,
  VaccineScanRow,
  VaccineStep,
} from '../../domain/vaccine/types'

const props = withDefaults(defineProps<{
  dogId: string
  dogName?: string
  /** 宿主页面预取好的微信订阅模板 ID（确保在点击时同步唤起授权弹窗） */
  reminderTemplateId?: string | null
  /** 宿主页面预取好的当前狗剩余微信订阅提醒次数 */
  initialReminderQuota?: number
}>(), {
  dogName: '',
  reminderTemplateId: null,
  initialReminderQuota: 0,
})

const emit = defineEmits<{
  (event: 'records-changed'): void
  (event: 'go-checkup'): void
}>()

const loading = ref(false)
const saving = ref(false)
const loadError = ref('')

const planData = ref<VaccinePlanResponse | null>(null)
const records = ref<VaccineRecord[]>([])
const tests = ref<AntibodyTest[]>([])
const catalog = ref<VaccineCatalogResponse | null>(null)
const localTemplateId = ref<string | null>(null)
const reminderQuota = ref(0)

watch(
  () => props.initialReminderQuota,
  (val) => {
    if (typeof val === 'number') reminderQuota.value = val
  },
  { immediate: true },
)

const activeTemplateId = computed(() => props.reminderTemplateId || localTemplateId.value)

const planSteps = computed<VaccineStep[]>(() => planData.value?.plan || [])
const nextStep = computed<VaccineStep | null>(() => planData.value?.next || null)
const nextKey = computed(() => nextStep.value?.key || '')
const rhythm = computed(() => planData.value?.rhythm || '')
const ignoredItems = computed(() => planData.value?.ignored?.items || [])
const ignoredCount = computed(() => planData.value?.ignored?.count || 0)
const pendingReviewCount = computed(() => planData.value?.pendingReview || 0)
const planConflicts = computed(() => planData.value?.conflicts || [])
const safetyAlerts = computed(() => planData.value?.safetyAlerts || null)
const dismissedMedicalId = ref('')
const dismissKey = (dogId: string) => `vk_dismiss_med_${dogId}`
watch(
  () => props.dogId,
  (id) => {
    try {
      dismissedMedicalId.value = id ? String(uni.getStorageSync(dismissKey(id)) || '') : ''
    } catch {
      dismissedMedicalId.value = ''
    }
  },
  { immediate: true },
)
function onDismissMedical(recordId: string) {
  dismissedMedicalId.value = recordId
  try {
    if (props.dogId) uni.setStorageSync(dismissKey(props.dogId), recordId)
  } catch { /* ignore storage errors */ }
  uni.showToast({ title: '已标记为已康复，本次不再提醒', icon: 'none' })
}
function onGoCheckup() {
  emit('go-checkup')
}
async function onSkipRecheck(step: VaccineStep) {
  if (!props.dogId || !step?.key || saving.value) return
  const confirmed = await confirmModal({
    title: '暂不复测核心抗体？',
    content: '跳过后会直接按常规 3 年核心疫苗周期走；之后如果想恢复复测提醒，可在下方时间表的「已忽略」里一键恢复。',
    confirmText: '暂不复测',
  })
  if (!confirmed) return
  saving.value = true
  try {
    await vaccineApi.setDecision(props.dogId, step.key, { decision: 'SKIP', reason: 'STOPPED' })
    uni.showToast({ title: '已暂不复测，可在「已忽略」里恢复', icon: 'none' })
    await refreshAfterWrite()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没设成功，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}
const catalogProducts = computed(() => readCatalogProducts(catalog.value))
const componentOptions = computed(() => readComponentOptions(catalog.value))
const disambiguationPresets = computed(() => readDisambiguationPresets(catalog.value))

async function loadAll() {
  const dogId = props.dogId
  if (!dogId) return
  loading.value = true
  loadError.value = ''
  try {
    const responses = await Promise.all([
      vaccineApi.plan(dogId),
      vaccineApi.records.list(dogId),
      vaccineApi.antibodyTests.list(dogId),
      vaccineApi.catalog().catch(() => null),
      vaccineApi.reminderSummary().catch(() => null),
    ])
    const planResponse = responses[0]
    const recordList = responses[1]
    const testList = responses[2]
    const catalogResponse = responses[3]
    const reminderResponse = responses[4]

    planData.value = planResponse.data
    records.value = recordList || []
    tests.value = testList || []
    catalog.value = catalogResponse ? catalogResponse.data : null

    if (reminderResponse?.data) {
      localTemplateId.value = reminderResponse.data.templateId || null
      const dogSummary = (reminderResponse.data.dogs || []).find((d) => d.dogId === dogId)
      if (dogSummary) {
        reminderQuota.value = dogSummary.remainingQuota || 0
      }
    }
  } catch (error: any) {
    console.error('[VaccineTab] 免疫计划加载失败：', error?.message || error)
    loadError.value = '网络不太顺，点一下重新加载'
  } finally {
    loading.value = false
  }
}

function goFillBirthday() {
  uni.navigateTo({
    url: `/pages/dog-profile-overview/index?dogId=${encodeURIComponent(props.dogId)}&edit=basic&focus=birthday`,
  })
}

function reload() {
  void loadAll()
}

watch(() => props.dogId, () => {
  planData.value = null
  records.value = []
  tests.value = []
  void loadAll()
}, { immediate: true })

async function refreshAfterWrite() {
  await loadAll()
  emit('records-changed')
}

/* ══ 手机日历 & 微信订阅提醒 ═══════════════════════════════════════════════ */

function onAddCalendar(step: VaccineStep) {
  void addVaccineToPhoneCalendar({
    dogName: props.dogName || '',
    step,
  })
}

async function onSubscribeReminder() {
  const res = await requestVaccineSubscribe({
    dogId: props.dogId,
    templateId: activeTemplateId.value,
  })
  if (typeof res.remainingQuota === 'number') {
    reminderQuota.value = res.remainingQuota
  }
}

function onBackfillOrScan() {
  uni.showActionSheet({
    itemList: ['拍照识别老疫苗本（更快）', '手动补记以前打过的针'],
    success: ({ tapIndex }) => {
      if (tapIndex === 0) startScan()
      else onBackfillRecord()
    },
  })
}

/* ══ 录入器 ═══════════════════════════════════════════════════════════════ */

const editorVisible = ref(false)
const editorMode = ref<'record' | 'antibody'>('record')
const editorRecord = ref<VaccineRecord | null>(null)
const editorTest = ref<AntibodyTest | null>(null)
const editorPresetName = ref('')
const editorPresetComponents = ref<string[]>([])
const editorPresetAttachments = ref<string[]>([])
const editorQuickProducts = ref<string[]>([])
const editorComboProducts = ref<string[]>([])
const editorBackfillMode = ref(false)
const editorDate = ref('')
const editorFixKey = ref('')
const editorHeading = ref('记一条接种记录')
const editorResetNonce = ref(0)
const promptedSubscribeThisSession = ref(false)

/**
 * 老板拍板 #4 闭环：在家长刚保存完接种记录、扫完保存、或设好「这次先不打（推迟 30 天）」时，
 * 若当前已配置微信订阅模板且该狗还没有剩余提醒次数，顺势弹出一次轻确认，
 * 家长点「开启提醒」即可在微信认可的点击手势里同步拉起订阅授权弹窗。
 */
function promptSubscribeIfNeeded(sceneHint: string) {
  if (
    !props.dogId ||
    !activeTemplateId.value ||
    reminderQuota.value > 0 ||
    promptedSubscribeThisSession.value
  ) {
    return
  }
  promptedSubscribeThisSession.value = true
  uni.showModal({
    title: '顺便开启微信到期提醒？',
    content: `${sceneHint}。开启后，下一次疫苗到期前 7 天、当天和逾期时都会通过微信提醒您。`,
    confirmText: '开启提醒',
    cancelText: '暂不需要',
    success: (res) => {
      if (res.confirm) {
        void onSubscribeReminder()
      }
    },
  })
}

function addRecord() {
  editorFixKey.value = ''
  editorDate.value = ''
  editorMode.value = 'record'
  editorRecord.value = null
  editorTest.value = null
  editorPresetName.value = ''
  editorPresetComponents.value = []
  editorPresetAttachments.value = []
  editorQuickProducts.value = []
  editorComboProducts.value = []
  editorBackfillMode.value = false
  editorHeading.value = '记一条接种记录'
  editorVisible.value = true
  scrollToAnchor('vk-anchor-editor')
}

function addAntibodyTest() {
  scanRef.value?.startScan?.(['album'])
}

function startAntibodyDocumentScan() {
  scanRef.value?.startDocumentScan?.()
}

function onAntibodyScanned(payload: {
  drafts?: Record<string, unknown>[]
}) {
  const list = payload?.drafts || []
  if (list.length === 0) return
  antibodyQueue.value = list.slice(1)
  const draft = list[0]
  const targets = Array.isArray(draft.targets) ? draft.targets.map(String) : []
  onAntibodyPreset({
    pendingPages: antibodyQueue.value.length,
    testedAt: String(draft.testedAt || ''),
    target: targets[0] === 'RABIES' ? 'RABIES' : 'CORE',
    result: draft.result === 'PASS' || draft.result === 'FAIL' ? draft.result : 'UNKNOWN',
    coreOutcome: (draft.coreOutcome as CoreAntibodyOutcome) || null,
    antigenDetails: (draft.antigenDetails as CoreAntigenDetails) || null,
    value: String(draft.value || ''),
    unit: String(draft.unit || ''),
    attachments: Array.isArray(draft.attachments) ? draft.attachments.map(String) : [],
  })
  scrollToAnchor('vk-anchor-editor')
}

/**
 * 「记录这一针」（2026-12-10 老板拍板 #2）：
 * 不再自动预填第一支推荐苗（避免窗口重叠时误把八联填进去连钩端一起标完成），
 * 改为把该步骤常见产品与合打候选列成顶部快捷点选按钮，由家长 1 秒点选真实打的那支。
 */
function onRecordStep(step: VaccineStep | null) {
  editorFixKey.value = ''
  editorDate.value = ''
  editorMode.value = 'record'
  editorRecord.value = null
  editorTest.value = null
  editorPresetName.value = ''
  editorPresetComponents.value = []
  editorPresetAttachments.value = []
  editorBackfillMode.value = false
  const comboList = (step?.combo?.products || []).filter(Boolean)
  const quick = [
    ...(step?.products || []),
    ...comboList,
  ].filter(Boolean)
  editorQuickProducts.value = [...new Set(quick)]
  editorComboProducts.value = [...new Set(comboList)]
  editorHeading.value = step?.kindShort ? `记录 · ${step.kindShort}` : '记录这一针'
  editorVisible.value = true
}

function onRecordCombo(products: string[]) {
  editorFixKey.value = ''
  editorDate.value = ''
  editorMode.value = 'record'
  editorRecord.value = null
  editorTest.value = null
  editorPresetName.value = ''
  editorPresetComponents.value = []
  editorPresetAttachments.value = []
  editorBackfillMode.value = false
  const list = (products || []).filter(Boolean)
  editorQuickProducts.value = [...new Set(list)]
  editorComboProducts.value = [...new Set(list)]
  editorHeading.value = '记录一针合打'
  editorVisible.value = true
}

const antibodyQueue = ref<Record<string, unknown>[]>([])

const antibodyPreset = ref<{
  testedAt: string
  target: 'CORE' | 'RABIES'
  result: 'PASS' | 'FAIL' | 'UNKNOWN'
  coreOutcome?: CoreAntibodyOutcome | null
  antigenDetails?: CoreAntigenDetails | null
  value: string
  unit: string
  attachments: string[]
  pendingPages?: number
} | null>(null)

function openNextAntibodyInQueue() {
  const next = antibodyQueue.value[0]
  if (!next) return false
  antibodyQueue.value = antibodyQueue.value.slice(1)
  const targets = Array.isArray(next.targets) ? next.targets.map(String) : []
  onAntibodyPreset({
    pendingPages: antibodyQueue.value.length,
    testedAt: String(next.testedAt || ''),
    target: targets[0] === 'RABIES' ? 'RABIES' : 'CORE',
    result:
      next.result === 'PASS' || next.result === 'FAIL' ? next.result : 'UNKNOWN',
    value: String(next.value || ''),
    unit: String(next.unit || ''),
    attachments: Array.isArray(next.attachments) ? next.attachments.map(String) : [],
  })
  return true
}

function onAntibodyPreset(preset: {
  testedAt: string
  target: 'CORE' | 'RABIES'
  result: 'PASS' | 'FAIL' | 'UNKNOWN'
  coreOutcome?: CoreAntibodyOutcome | null
  antigenDetails?: CoreAntigenDetails | null
  value: string
  unit: string
  attachments: string[]
  pendingPages?: number
}) {
  editorMode.value = 'antibody'
  editorRecord.value = null
  editorTest.value = null
  editorFixKey.value = ''
  editorDate.value = ''
  editorQuickProducts.value = []
  editorBackfillMode.value = false
  antibodyPreset.value = preset
  editorHeading.value = ''
  editorVisible.value = true
}

function onAntibody(_step: VaccineStep | null) {
  editorFixKey.value = ''
  editorDate.value = ''
  editorMode.value = 'antibody'
  editorRecord.value = null
  editorTest.value = null
  editorPresetName.value = ''
  editorPresetComponents.value = []
  editorPresetAttachments.value = []
  editorQuickProducts.value = []
  editorBackfillMode.value = false
  antibodyPreset.value = null
  editorVisible.value = true
}

function onEditRecord(record: VaccineRecord) {
  editorMode.value = 'record'
  editorRecord.value = record
  editorTest.value = null
  editorFixKey.value = ''
  editorDate.value = ''
  editorQuickProducts.value = []
  editorBackfillMode.value = false
  editorPresetAttachments.value = []
  editorHeading.value = '修改这条记录'
  editorVisible.value = true
  scrollToAnchor('vk-anchor-editor')
}

function onEditTest(test: AntibodyTest) {
  antibodyPreset.value = null
  antibodyQueue.value = []
  editorMode.value = 'antibody'
  editorTest.value = test
  editorRecord.value = null
  editorFixKey.value = ''
  editorDate.value = ''
  editorQuickProducts.value = []
  editorBackfillMode.value = false
  editorHeading.value = '修改这次抗体检测'
  editorVisible.value = true
  scrollToAnchor('vk-anchor-editor')
}

function scrollToAnchor(id: string, attempt = 0) {
  nextTick(() => {
    const query = uni.createSelectorQuery()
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

watch(editorVisible, (open) => {
  if (open) scrollToAnchor('vk-anchor-editor')
})

watch(
  () => scanRows.value.length,
  (count) => {
    if (count > 0) scrollToAnchor('vk-anchor-scan')
  },
)

function closeEditor() {
  editorVisible.value = false
  editorRecord.value = null
  editorTest.value = null
  editorQuickProducts.value = []
  editorComboProducts.value = []
  editorBackfillMode.value = false
  editorPresetAttachments.value = []
}

async function onSaveRecord(
  payload: VaccineRecordPayload,
  recordId: string,
  options?: { keepOpen?: boolean },
) {
  if (!props.dogId || saving.value) return
  saving.value = true
  try {
    if (recordId) await vaccineApi.records.update(props.dogId, recordId, payload)
    else await vaccineApi.records.create(props.dogId, payload)

    if (editorFixKey.value) {
      scanRows.value = scanRows.value.filter((row) => row.key !== editorFixKey.value)
      editorFixKey.value = ''
    }
    if (options?.keepOpen) {
      editorResetNonce.value += 1
    } else {
      closeEditor()
    }
    uni.showToast({
      title: options?.keepOpen ? '已保存，继续补下一针' : '已保存',
      icon: options?.keepOpen ? 'none' : 'success',
    })
    await refreshAfterWrite()
    if (!options?.keepOpen) {
      const isTodayShot = !recordId && payload.vaccinationDate === todayDateText()
      if (isTodayShot) {
        const extra =
          payload.reactionLevel === 'SEVERE'
            ? '\n\n已记下过敏史，下次打针前和分享给医生时都会自动置顶提醒。'
            : ''
        uni.showModal({
          title: '打完针注意 3 件事',
          content:
            '1. 刚打完建议在医院多待 15~30 分钟再走；\n' +
            '2. 回家 1~2 天留意有没有肿脸、起包、一直吐；\n' +
            '3. 一周内先别洗澡，别剧烈疯跑。' + extra,
          showCancel: false,
          confirmText: '知道了',
          success: () => promptSubscribeIfNeeded('接种记录已记好'),
        })
      } else {
        promptSubscribeIfNeeded('接种记录已记好')
      }
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没保存成功，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}

async function onSaveTest(payload: AntibodyTestPayload, testId: string) {
  if (!props.dogId || saving.value) return
  saving.value = true
  try {
    if (testId) await vaccineApi.antibodyTests.update(props.dogId, testId, payload)
    else await vaccineApi.antibodyTests.create(props.dogId, payload)
    closeEditor()
    uni.showToast({ title: '已保存', icon: 'success' })
    await refreshAfterWrite()
    if (!testId && openNextAntibodyInQueue()) {
      uni.showToast({ title: '已保存，接着录下一页', icon: 'none' })
      return
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没保存成功，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}

async function onRemoveFromEditor(id: string) {
  if (!props.dogId || !id) return
  const isTest = Boolean(editorTest.value)
  const confirmed = await confirmModal({
    title: isTest ? '删掉这次抗体检测？' : '删掉这条接种记录？',
    content: '记录删掉后，疫苗本原件还在。',
    confirmText: '删除',
  })
  if (!confirmed) return

  saving.value = true
  try {
    if (isTest) await vaccineApi.antibodyTests.remove(props.dogId, id)
    else await vaccineApi.records.remove(props.dogId, id)
    closeEditor()
    uni.showToast({ title: '已删除', icon: 'success' })
    await refreshAfterWrite()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没删掉，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}

async function onVerifyRecord(record: VaccineRecord) {
  if (!props.dogId || !record?.id) return
  const confirmed = await confirmModal({
    title: '这条记录还没核对',
    content: '对着疫苗本看一眼名称和日期，没问题就确认一下 —— 读错了会影响后面的提醒。',
    confirmText: '核对无误',
  })
  if (!confirmed) return

  saving.value = true
  try {
    await vaccineApi.records.update(props.dogId, record.id, { productVerified: true })
    uni.showToast({ title: '已核对', icon: 'success' })
    await refreshAfterWrite()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没核对成功，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}

/* ══ 识别疫苗本 ═══════════════════════════════════════════════════════════ */

const scanRef = ref<{
  startScan?: (sourceType?: ('album' | 'camera')[]) => void
  startDocumentScan?: () => void
  rescanPage?: (pageIndex: number) => void
  dismissFailure?: () => void
  unconfirmedDraftCount?: () => number
} | null>(null)

const scanRows = ref<VaccineScanRow[]>([])
const scanMeta = ref<VaccineScanMeta | null>(null)
const lastScanAttachments = ref<string[]>([])

function startScan(sourceType?: ('album' | 'camera')[]) {
  scanRef.value?.startScan?.(sourceType)
}

function startDocumentScan() {
  scanRef.value?.startDocumentScan?.()
}

function onRescanPage(pageIndex: number) {
  scanRef.value?.rescanPage?.(pageIndex)
}

function isAntibodyDraft(draft: Record<string, any>, fallbackType?: string): boolean {
  const own = String(draft?.__documentType || fallbackType || '').toUpperCase()
  if (own === 'ANTIBODY_REPORT') return true
  if (own === 'VACCINE_BOOK') return false
  return Boolean(
    (draft?.testedAt || Array.isArray(draft?.targets)) &&
    !draft?.vaccineName &&
    !draft?.productName,
  )
}

function onScanned(payload: {
  drafts: Record<string, any>[]
  documentType?: string
  pageOutcomes?: VaccineScanPageOutcome[]
  catBookNotice?: boolean
  patientNameMismatch?: string
  warnings?: string[]
}) {
  const today = todayDateText()
  const drafts = payload?.drafts || []
  const vaccineDrafts: Record<string, any>[] = []
  const antibodyDrafts: Record<string, any>[] = []

  for (const draft of drafts) {
    if (isAntibodyDraft(draft, payload?.documentType)) {
      antibodyDrafts.push(draft)
    } else {
      vaccineDrafts.push(draft)
    }
  }

  // 全部是抗体报告：直接走抗体核对录入，无需先看疫苗本核对台
  if (vaccineDrafts.length === 0 && antibodyDrafts.length > 0) {
    onAntibodyScanned({ drafts: antibodyDrafts })
    return
  }

  // 同时混传了疫苗本与抗体报告：先核对疫苗本，存完后自动续接抗体报告
  if (antibodyDrafts.length > 0) {
    antibodyQueue.value = [...antibodyDrafts]
  }

  const collectedAttachments = new Set<string>()
  scanRows.value = vaccineDrafts.map((draft, index) => {
    const row = {
      name: String(draft?.productName || draft?.vaccineName || '').trim(),
      date: String(draft?.vaccinationDate || '').slice(0, 10),
    }
    const review = scanRowReview(row, catalogProducts.value, today)
    const attachments = Array.isArray(draft?.attachments) ? draft.attachments.map(String) : []
    attachments.forEach((url) => {
      if (url) collectedAttachments.add(url)
    })
    return {
      key: `scan-${index}-${row.name}-${row.date}`,
      name: row.name,
      date: row.date,
      needsReview: review.needsReview,
      reason: review.reason,
      verified: false,
      notes: String(draft?.notes || '').trim() || undefined,
      attachments,
    }
  })
  lastScanAttachments.value = [...collectedAttachments]
  scanMeta.value = {
    pageOutcomes: Array.isArray(payload?.pageOutcomes) ? payload.pageOutcomes : [],
    catBookNotice: Boolean(payload?.catBookNotice),
    patientNameMismatch: String(payload?.patientNameMismatch || ''),
    warnings: Array.isArray(payload?.warnings) ? payload.warnings.map(String) : [],
  }
}

async function onScanSave(rows: VaccineScanRow[], kept: VaccineScanRow[] = []) {
  if (!props.dogId || saving.value) return
  saving.value = true
  const failedRows: VaccineScanRow[] = []
  let saved = 0
  try {
    for (const row of rows) {
      const payload: VaccineRecordPayload = {
        vaccineName: row.name,
        vaccinationDate: row.date,
        productVerified: !row.needsReview || row.verified,
      }
      if (row.components && row.components.length > 0) {
        payload.components = [...row.components]
      }
      if (row.notes) payload.notes = row.notes
      if (row.attachments && row.attachments.length > 0) payload.attachments = row.attachments
      try {
        await vaccineApi.records.create(props.dogId, payload)
        saved += 1
      } catch (error: any) {
        failedRows.push({
          ...row,
          error: String(error?.message || '这一条没存上，再试一次'),
        })
      }
    }

    if (failedRows.length === 0) {
      scanRows.value = kept
      if (kept.length === 0) {
        scanMeta.value = null
        lastScanAttachments.value = []
      }
      uni.showToast({
        title: kept.length > 0
          ? `已保存 ${saved} 条，还有 ${kept.length} 条没填全`
          : `已保存 ${saved} 条`,
        icon: kept.length > 0 ? 'none' : 'success',
      })
    } else {
      scanRows.value = failedRows
      uni.showToast({
        title: saved > 0
          ? `已保存 ${saved} 条，还有 ${failedRows.length} 条要处理`
          : `有 ${failedRows.length} 条要处理`,
        icon: 'none',
      })
    }
    await refreshAfterWrite()
    if (saved > 0 && failedRows.length === 0) {
      if (kept.length === 0 && openNextAntibodyInQueue()) {
        uni.showToast({ title: '疫苗记录已保存，接着核对抗体报告', icon: 'none' })
        return
      }
      promptSubscribeIfNeeded(`已保存 ${saved} 条疫苗记录`)
    }
  } finally {
    saving.value = false
  }
}

/** 补全识别出来的某一条：带上该行照片原件，绝不丢疫苗本照片 */
function onScanFixRow(row: VaccineScanRow, _index: number) {
  editorMode.value = 'record'
  editorRecord.value = null
  editorTest.value = null
  editorPresetName.value = String(row.name || '')
  editorPresetComponents.value = row.components ? [...row.components] : []
  editorPresetAttachments.value = row.attachments ? [...row.attachments] : [...lastScanAttachments.value]
  editorQuickProducts.value = []
  editorBackfillMode.value = false
  editorDate.value = String(row.date || '')
  editorHeading.value = '补全这一条'
  editorFixKey.value = String(row.key || '')
  editorVisible.value = true
  scrollToAnchor('vk-anchor-editor')
}

/** 补一条（识别漏掉的）：自动带上本批疫苗本原件照片 */
function onAddManualRecord() {
  addRecord()
  editorPresetAttachments.value = [...lastScanAttachments.value]
  editorHeading.value = '补一条接种记录'
}

/** 补记以前打过的针：日期默认留空 + 支持连续补记下一针 */
function onBackfillRecord() {
  addRecord()
  editorBackfillMode.value = true
  editorHeading.value = '补记以前打过的针'
}

function onScanDiscard() {
  scanRows.value = []
  scanMeta.value = null
  lastScanAttachments.value = []
}

/* ══ 忽略 / 恢复 ═══════════════════════════════════════════════════════════ */

const ignoreStep = ref<VaccineStep | null>(null)

function onIgnore(step: VaccineStep) {
  ignoreStep.value = step
}

async function onIgnoreConfirm(reason: 'NOT_NOW' | 'STOPPED') {
  const step = ignoreStep.value
  if (!step || !props.dogId || saving.value) return
  saving.value = true
  try {
    await vaccineApi.setDecision(props.dogId, step.key, { decision: 'SKIP', reason })
    ignoreStep.value = null
    await refreshAfterWrite()
    if (reason === 'NOT_NOW') {
      promptSubscribeIfNeeded('已为您推迟 30 天')
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没设成功，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}

async function onRestore(key: string) {
  if (!props.dogId || !key) return
  saving.value = true
  try {
    await vaccineApi.clearDecision(props.dogId, key)
    await refreshAfterWrite()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没恢复成功，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}

/* ══ 附件删除与预览 ═════════════════════════════════════════════════════════ */

async function onRemoveAttachment(payload: {
  kind: 'record' | 'test'
  ownerIds: string[]
  url: string
}) {
  if (!props.dogId || saving.value || !payload?.url) return
  const ownerIds = (payload.ownerIds || []).filter(Boolean)
  if (ownerIds.length === 0) return
  const confirmed = await confirmModal({
    title: '删掉这张照片？',
    content: '只删照片，记录本身还在。',
    confirmText: '删除',
  })
  if (!confirmed) return

  saving.value = true
  try {
    for (const ownerId of ownerIds) {
      if (payload.kind === 'test') {
        const test = tests.value.find((item) => item.id === ownerId)
        if (!test) continue
        const rest = (test.attachments || []).filter((url) => url !== payload.url)
        await vaccineApi.antibodyTests.update(props.dogId, ownerId, { attachments: rest })
      } else {
        const record = records.value.find((item) => item.id === ownerId)
        if (!record) continue
        const rest = (record.attachments || []).filter((url) => url !== payload.url)
        await vaccineApi.records.update(props.dogId, ownerId, { attachments: rest })
      }
    }
    const ownerIdSet = new Set(ownerIds)
    const stillUsedByOtherRecord = records.value.some(
      (item) =>
        !(payload.kind === 'record' && ownerIdSet.has(item.id)) &&
        (item.attachments || []).includes(payload.url),
    )
    const stillUsedByOtherTest = tests.value.some(
      (item) =>
        !(payload.kind === 'test' && ownerIdSet.has(item.id)) &&
        (item.attachments || []).includes(payload.url),
    )
    if (!stillUsedByOtherRecord && !stillUsedByOtherTest) {
      const key = extractHealthAttachmentKey(payload.url)
      if (key) {
        void dogApi.deleteHealthAttachment('vaccine', key).catch(() => {})
      }
    }
    uni.showToast({ title: '已删掉', icon: 'success' })
    await refreshAfterWrite()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '没删掉，再试一次', icon: 'none' })
  } finally {
    saving.value = false
  }
}

function previewAttachments(urls: string[]) {
  if (!urls || urls.length === 0) return
  uni.previewImage({ urls, current: urls[0] })
}

function confirmModal(options: { title: string; content?: string; confirmText?: string }): Promise<boolean> {
  return new Promise((resolve) => {
    uni.showModal({
      title: options.title,
      content: options.content || '',
      confirmText: options.confirmText || '确定',
      cancelText: '先不',
      success: ({ confirm }: { confirm: boolean }) => resolve(Boolean(confirm)),
      fail: () => resolve(false),
    })
  })
}

defineExpose({
  startScan,
  startDocumentScan,
  reload,
  addRecord,
  addAntibodyTest,
  startAntibodyDocumentScan,
  countUnsaveableDrafts: () => (editorVisible.value ? 1 : 0) + antibodyQueue.value.length,
  unconfirmedDraftCount: () => scanRows.value.length,
  isSaving: () => saving.value,
})
</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';

.vaccine-tab {
  display: flex;
  flex-direction: column;
  gap: $vk-gap-block;
  padding-top: 18rpx;
}

.vk-state {
  background: $vk-card-bg;
  border: 1px solid $vk-card-border;
  border-radius: $vk-card-radius;
  padding: 28rpx 24rpx;
}

.vk-state__title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-state__desc {
  display: block;
  font-size: $vk-font-sub;
  color: $vk-text-muted;
  line-height: 1.55;
  margin-top: 8rpx;
}

.vk-state__btn {
  display: block;
  margin-top: 20rpx;
  text-align: center;
  line-height: 72rpx;
  height: 72rpx;
  border-radius: 20rpx;
  background: $vk-brand;
  color: $vk-white;
  font-size: 26rpx;
  font-weight: 600;
}
</style>
