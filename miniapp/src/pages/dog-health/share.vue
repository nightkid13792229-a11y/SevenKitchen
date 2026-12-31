<template>
  <view class="page">
    <view class="minimal-head">
      <text class="minimal-head__title">把{{ dogName || '爱犬' }}的健康资料发给谁？</text>
      <text class="minimal-head__sub">对方点开即可查看，无需注册登录</text>
    </view>

    <!-- ① 极简双视角切换（定制线性图标，零 emoji） -->
    <view class="audience-grid">
      <view
        class="audience-card"
        :class="{ 'audience-card--active': audienceMode === 'VET' }"
        @tap="selectAudienceMode('VET')"
      >
        <view class="audience-card__head">
          <image class="audience-card__icon" src="/static/health-icons/vet.png" mode="aspectFit" />
          <text class="audience-card__title">给医生看</text>
        </view>
        <text class="audience-card__desc">临床转诊单</text>
      </view>
      <view
        class="audience-card"
        :class="{ 'audience-card--active audience-card--friend': audienceMode === 'FRIEND' }"
        @tap="selectAudienceMode('FRIEND')"
      >
        <view class="audience-card__head">
          <image class="audience-card__icon" src="/static/health-icons/friend.png" mode="aspectFit" />
          <text class="audience-card__title">给朋友看</text>
        </view>
        <text class="audience-card__desc">照护交代卡</text>
      </view>
    </view>

    <!-- ② 默契整理摘要卡 + 调整内容轻入口 -->
    <view class="block health-card summary-card">
      <view class="summary-card__head">
        <text class="summary-card__title">已为你整理好</text>
        <text class="summary-card__adjust" @tap="adjustDrawerOpen = true">调整内容 ›</text>
      </view>
      <text class="summary-card__text">{{ autoShareSummaryText }}</text>
    </view>

    <!-- ③ 第一屏直接给两大发送动作：一键微信转发 + 直接递手机给对方看 -->
    <view class="action-panel">
      <button
        class="share-primary-btn"
        :class="{
          'share-primary-btn--friend': audienceMode === 'FRIEND',
          'share-primary-btn--disabled': !canShareNow,
        }"
        open-type="share"
        :disabled="!canShareNow"
        @tap="onShareButtonTap"
      >
        {{ primaryShareButtonText }}
      </button>

      <button
        class="share-preview-btn"
        :class="{ 'share-preview-btn--disabled': isPreviewing || !hasValidSelection }"
        :disabled="isPreviewing || !hasValidSelection"
        @tap="openDirectReadOnlyView"
      >
        {{
          isPreviewing
            ? '正在打开只读视图…'
            : audienceMode === 'FRIEND'
              ? '直接拿我手机给朋友看'
              : '直接拿我手机给医生看'
        }}
      </button>
    </view>

    <!-- ④ 底部轻入口：管理已发出的分享 -->
    <view v-if="visibleActiveShares.length > 0" class="manage-entry">
      <text class="manage-entry__link" @tap="manageDrawerOpen = true">
        管理已发出的分享 ({{ visibleActiveShares.length }}) ›
      </text>
    </view>

    <!-- 调整内容轻抽屉（时间范围 + 附带原件开关 + 8 项精细板块微调） -->
    <view
      v-if="adjustDrawerOpen"
      class="sh-mask"
      @tap="adjustDrawerOpen = false"
      @touchmove.stop.prevent=""
    >
      <view class="sh-sheet" @tap.stop="">
        <view class="sh-sheet__head">
          <text class="sh-sheet__title">调整分享内容</text>
          <text class="sh-sheet__done" @tap="adjustDrawerOpen = false">完成</text>
        </view>
        <scroll-view scroll-y class="sh-sheet__scroll">
          <view class="sh-group">
            <text class="sh-group__title">包含时间范围</text>
            <view class="scope-pills">
              <view
                v-for="sc in SCOPE_OPTIONS"
                :key="sc.value"
                class="scope-pill"
                :class="{ 'scope-pill--active': scopeMode === sc.value }"
                @tap="selectScopeMode(sc.value)"
              >
                <text class="scope-pill__label">{{ sc.label }}</text>
              </view>
            </view>

            <view v-if="scopeMode === 'SELECTED'" class="record-picker">
              <view v-if="selectableRecordsLoading" class="record-picker__empty">
                <text>正在读取看病与检查记录…</text>
              </view>
              <view v-else-if="selectableRecords.length === 0" class="record-picker__empty">
                <text>还没有可选的看病或检查记录</text>
              </view>
              <template v-else>
                <view
                  v-for="rec in selectableRecords"
                  :key="rec.id"
                  class="record-pick-row"
                  @tap="toggleSelectedRecord(rec.id)"
                >
                  <view class="check-box" :class="{ 'check-box--on': isRecordSelected(rec.id) }">
                    <text v-if="isRecordSelected(rec.id)" class="check-box__tick">✓</text>
                  </view>
                  <view class="record-pick-row__body">
                    <view class="record-pick-row__top">
                      <text
                        class="record-pick-row__badge"
                        :class="rec.kind === 'checkup' ? 'record-pick-row__badge--checkup' : ''"
                      >{{ rec.badge }}</text>
                      <text class="record-pick-row__date">{{ rec.date }}</text>
                      <text v-if="rec.hospitalName" class="record-pick-row__hosp">{{ rec.hospitalName }}</text>
                    </view>
                    <text class="record-pick-row__title">{{ rec.title }}</text>
                  </view>
                </view>
              </template>
            </view>
          </view>

          <view class="sh-group">
            <view class="sh-switch-row" @tap="toggleIncludeFiles">
              <view class="sh-switch-row__left">
                <text class="sh-switch-row__label">附带检查单原件与症状视频</text>
                <text class="sh-switch-row__desc">关闭后仅分享整理好的文字病程</text>
              </view>
              <view class="sh-toggle" :class="{ 'sh-toggle--on': contentMode !== 'SUMMARY' }">
                <text class="sh-toggle__text">{{ contentMode !== 'SUMMARY' ? '已开启' : '已关闭' }}</text>
              </view>
            </view>
          </view>

          <view class="sh-group">
            <view class="block__head">
              <text class="sh-group__title">包含板块</text>
              <text class="block__hint" @tap="toggleAll">
                {{ allSelected ? '全部取消' : '全选' }}
              </text>
            </view>
            <view
              v-for="section in SECTIONS"
              :key="section.key"
              class="check-row"
              @tap="toggleSection(section.key)"
            >
              <view class="check-box" :class="{ 'check-box--on': isSelected(section.key) }">
                <text v-if="isSelected(section.key)" class="check-box__tick">✓</text>
              </view>
              <view class="check-row__text">
                <view class="check-row__head">
                  <text class="check-row__label">{{ section.label }}</text>
                  <text v-if="sectionAttachmentHint(section.key)" class="check-row__att-tag">
                    {{ sectionAttachmentHint(section.key) }}
                  </text>
                </view>
                <text class="check-row__desc">{{ section.desc }}</text>
              </view>
            </view>
          </view>
        </scroll-view>
      </view>
    </view>

    <!-- 已发出的分享管理抽屉 -->
    <view
      v-if="manageDrawerOpen"
      class="sh-mask"
      @tap="manageDrawerOpen = false"
      @touchmove.stop.prevent=""
    >
      <view class="sh-sheet" @tap.stop="">
        <view class="sh-sheet__head">
          <text class="sh-sheet__title">已发出的分享 ({{ visibleActiveShares.length }})</text>
          <text class="sh-sheet__done" @tap="manageDrawerOpen = false">关闭</text>
        </view>
        <scroll-view scroll-y class="sh-sheet__scroll">
          <text class="block__note">
            每次发出的都是独立快照，后续新记的记录不会混入旧链接；点「停止分享」后立即失效。
          </text>
          <view v-for="item in visibleActiveShares" :key="item.token" class="share-row">
            <view class="share-row__text">
              <view class="share-row__title-line">
                <text
                  class="share-row__audience"
                  :class="item.audienceMode === 'FRIEND' ? 'share-row__audience--friend' : ''"
                >{{ item.audienceMode === 'FRIEND' ? '照护交代卡' : '临床转诊单' }}</text>
                <text class="share-row__label">{{ modeLabel(item.contentMode) }}</text>
              </view>
              <text class="share-row__desc">
                {{ formatTime(item.createdAt) }}<template v-if="item.attachmentCount > 0"> · 含 {{ item.attachmentCount }} 份原件/视频</template>
              </text>
            </view>
            <text class="share-row__action" @tap="stopShare(item)">停止分享</text>
          </view>
        </scroll-view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import { trackShareAction } from '../../utils/telemetry'
import { dogApi } from '../../api/dogs'
import {
  buildHealthVisitSummary,
  formatHealthCheckupTypeLabel,
  normalizeHealthRecordListResponse,
} from '../../utils/health-records'

type AudienceMode = 'VET' | 'FRIEND'
type ScopeMode = 'ALL' | 'YEAR_1' | 'SELECTED'
type ContentMode = 'BOTH' | 'SUMMARY' | 'FILES'
type SectionKey =
  | 'allergies'
  | 'ongoing'
  | 'visits'
  | 'checkups'
  | 'vaccines'
  | 'weight'
  | 'diet'
  | 'history'

interface SelectableVisitItem {
  id: string
  kind: 'medical' | 'checkup'
  date: string
  badge: string
  title: string
  hospitalName: string
}

const SCOPE_OPTIONS: Array<{ value: ScopeMode; label: string }> = [
  { value: 'ALL', label: '全部记录' },
  { value: 'YEAR_1', label: '近 1 年' },
  { value: 'SELECTED', label: '指定某几次' },
]

const CONTENT_MODES: { value: ContentMode; label: string; desc: string }[] = [
  { value: 'BOTH', label: '摘要 + 原件与视频（推荐）', desc: '整理好的病程单 + 化验单、X光片与症状短视频' },
  { value: 'SUMMARY', label: '只要文字摘要', desc: '仅展示结构化病程与注意事项，不带图片视频' },
  { value: 'FILES', label: '只要原件与视频', desc: '仅把检查单、X光片、PDF 与症状短视频打包给对方' },
]

const SECTIONS: { key: SectionKey; label: string; desc: string }[] = [
  { key: 'allergies', label: '过敏与安全禁忌', desc: '食物/药物过敏原与基因药敏提醒' },
  { key: 'ongoing', label: '近期跟进与在吃药', desc: '待复诊/复查事项与当前疗程内用药' },
  { key: 'visits', label: '看病就诊记录', desc: '历次症状、诊断、用药与医嘱' },
  { key: 'checkups', label: '各项检查记录', desc: '体检、术前、影像、过敏与基因检查结论及参考值' },
  { key: 'vaccines', label: '疫苗与抗体', desc: '接种记录、疫苗反应史与核心抗体结果' },
  { key: 'weight', label: '体重变化', desc: '当前体重与近期增减趋势' },
  { key: 'diet', label: '日常饮食偏好', desc: '平时爱吃与挑食不吃的食材' },
  { key: 'history', label: '建档基础病史备注', desc: '爱犬基础档案里的补充病史说明' },
]

const VET_DEFAULT_SECTIONS: SectionKey[] = [
  'allergies',
  'ongoing',
  'visits',
  'checkups',
  'vaccines',
  'weight',
  'history',
]
const FRIEND_DEFAULT_SECTIONS: SectionKey[] = [
  'allergies',
  'ongoing',
  'vaccines',
  'weight',
  'diet',
]

const dogId = ref('')
const dogName = ref('')
const audienceMode = ref<AudienceMode>('VET')
const scopeMode = ref<ScopeMode>('ALL')
const selectedRecordIds = ref<string[]>([])
const contentMode = ref<ContentMode>('BOTH')
const selectedSections = ref<SectionKey[]>([...VET_DEFAULT_SECTIONS])
const shares = ref<
  Array<{
    token: string
    contentMode: string
    audienceMode?: string
    scopeMode?: string
    createdAt: string
    attachmentCount: number
  }>
>([])

const selectableRecords = ref<SelectableVisitItem[]>([])
const selectableRecordsLoading = ref(false)
const isPreviewing = ref(false)
const adjustDrawerOpen = ref(false)
const manageDrawerOpen = ref(false)

const attachmentCounts = ref<{
  visits: number
  checkups: number
  vaccines: number
  allergies: number
}>({
  visits: 0,
  checkups: 0,
  vaccines: 0,
  allergies: 0,
})

const SECTION_ATTACHMENT_KEYS: Partial<
  Record<SectionKey, 'visits' | 'checkups' | 'vaccines' | 'allergies'>
> = {
  ongoing: 'visits',
  visits: 'visits',
  checkups: 'checkups',
  vaccines: 'vaccines',
  allergies: 'allergies',
}

function sectionAttachmentHint(key: SectionKey): string {
  const bucket = SECTION_ATTACHMENT_KEYS[key]
  if (!bucket) return ''
  const count = Number(attachmentCounts.value[bucket] || 0)
  return count > 0 ? `含 ${count} 份原件` : ''
}

const selectedAttachmentTotal = computed(() => {
  if (contentMode.value === 'SUMMARY') return 0
  let sum = 0
  if (isSelected('visits') || isSelected('ongoing')) sum += attachmentCounts.value.visits || 0
  if (isSelected('checkups')) sum += attachmentCounts.value.checkups || 0
  if (isSelected('vaccines')) sum += attachmentCounts.value.vaccines || 0
  if (isSelected('allergies')) sum += attachmentCounts.value.allergies || 0
  return sum
})

const allSelected = computed(() => selectedSections.value.length === SECTIONS.length)

const hasValidSelection = computed(() => {
  if (selectedSections.value.length === 0) return false
  if (scopeMode.value === 'SELECTED' && selectedRecordIds.value.length === 0) return false
  return true
})

const canShareNow = computed(() =>
  Boolean(dogId.value && hasValidSelection.value),
)

const primaryShareButtonText = computed(() => {
  if (!hasValidSelection.value) {
    return scopeMode.value === 'SELECTED' ? '请先勾选要分享的记录' : '请至少勾选一项内容'
  }
  return audienceMode.value === 'FRIEND'
    ? '发给微信好友（照护交代卡）'
    : '发给微信好友（临床转诊单）'
})

const autoShareSummaryText = computed(() => {
  const scopeLabel =
    scopeMode.value === 'ALL'
      ? '全部记录'
      : scopeMode.value === 'YEAR_1'
        ? '近 1 年记录'
        : `指定 ${selectedRecordIds.value.length} 条记录`
  const fileSuffix =
    contentMode.value === 'SUMMARY'
      ? '（仅文字，不含原件）'
      : selectedAttachmentTotal.value > 0 && scopeMode.value === 'ALL'
        ? `（含约 ${selectedAttachmentTotal.value} 份原件与视频）`
        : '（含原件与症状视频）'
  if (audienceMode.value === 'FRIEND') {
    return `饮食过敏禁忌、日常喂药安排、疫苗与常去医院${fileSuffix}`
  }
  return `${scopeLabel} · 用药与过敏警示、在吃药、完整病程与化验参考值${fileSuffix}`
})

function toggleIncludeFiles() {
  contentMode.value = contentMode.value === 'SUMMARY' ? 'BOTH' : 'SUMMARY'
}

const visibleActiveShares = computed(() => shares.value)

onLoad((options: any) => {
  const value = Array.isArray(options?.dogId) ? options.dogId[0] : options?.dogId
  const name = Array.isArray(options?.name) ? options.name[0] : options?.name
  const recId = Array.isArray(options?.recordId) ? options.recordId[0] : options?.recordId
  const aud = Array.isArray(options?.audience) ? options.audience[0] : options?.audience

  dogId.value = typeof value === 'string' ? value : ''
  dogName.value = typeof name === 'string' ? decodeURIComponent(name) : ''

  if (aud === 'FRIEND') {
    audienceMode.value = 'FRIEND'
    selectedSections.value = [...FRIEND_DEFAULT_SECTIONS]
  }

  if (typeof recId === 'string' && recId.trim()) {
    scopeMode.value = 'SELECTED'
    selectedRecordIds.value = [recId.trim()]
  }

  uni.setNavigationBarTitle({ title: '分享健康档案' })
  void loadShares()
  void loadAttachmentCounts()
  void loadSelectableRecords()
})

function buildCurrentSharePayload() {
  return {
    contentMode: contentMode.value,
    sections: [...selectedSections.value],
    audienceMode: audienceMode.value,
    scopeMode: scopeMode.value,
    ...(scopeMode.value === 'SELECTED'
      ? { selectedRecordIds: [...selectedRecordIds.value] }
      : {}),
  }
}

function onShareButtonTap() {
  if (!hasValidSelection.value) {
    uni.showToast({
      title: scopeMode.value === 'SELECTED' ? '请先勾选要分享的记录' : '至少勾选一项内容',
      icon: 'none',
    })
  }
}

async function openDirectReadOnlyView() {
  if (!dogId.value || isPreviewing.value) return
  if (!hasValidSelection.value) {
    uni.showToast({
      title: scopeMode.value === 'SELECTED' ? '请先勾选要分享的记录' : '至少勾选一项内容',
      icon: 'none',
    })
    return
  }

  isPreviewing.value = true
  try {
    const res: any = await dogApi.previewHealthShare(dogId.value, buildCurrentSharePayload())
    if (res?.code !== 0 || !res?.data) {
      throw new Error(res?.message || '生成预览失败')
    }
    uni.setStorageSync('health_share_owner_preview', {
      dogId: dogId.value,
      savedAt: Date.now(),
      snapshot: res.data,
    })
    uni.navigateTo({
      url: `/pages/shared-health/index?preview=1&dogId=${encodeURIComponent(dogId.value)}`,
    })
  } catch (error: any) {
    uni.showToast({ title: formatError(error), icon: 'none' })
  } finally {
    isPreviewing.value = false
  }
}

async function loadSelectableRecords() {
  if (!dogId.value) return
  selectableRecordsLoading.value = true
  try {
    const [medRes, chkRes]: any[] = await Promise.all([
      dogApi.healthRecords.medical.list(dogId.value),
      dogApi.healthRecords.checkup.list(dogId.value),
    ])
    const medList = normalizeHealthRecordListResponse(medRes, 'medical')
    const chkList = normalizeHealthRecordListResponse(chkRes, 'checkup')

    const items: SelectableVisitItem[] = [
      ...medList
        .filter((r) => Boolean(r?.id))
        .map((r) => ({
          id: String(r.id),
          kind: 'medical' as const,
          date: String(r.visitDate || '').slice(0, 10) || '未填日期',
          badge: '看病',
          title: buildHealthVisitSummary('medical', r).title,
          hospitalName: String(r.hospitalName || '').trim(),
        })),
      ...chkList
        .filter((r) => Boolean(r?.id))
        .map((r) => ({
          id: String(r.id),
          kind: 'checkup' as const,
          date: String(r.checkupDate || '').slice(0, 10) || '未填日期',
          badge: formatHealthCheckupTypeLabel(r.checkupType) || '检查',
          title: buildHealthVisitSummary('checkup', r).title,
          hospitalName: String(r.hospitalName || '').trim(),
        })),
    ].sort((a, b) => b.date.localeCompare(a.date))

    selectableRecords.value = items
  } catch {
    selectableRecords.value = []
  } finally {
    selectableRecordsLoading.value = false
  }
}

async function loadAttachmentCounts() {
  if (!dogId.value) return
  try {
    const res: any = await dogApi.healthShareOverview(dogId.value)
    const counts = res?.data?.attachmentCounts
    if (res?.code === 0 && counts) {
      attachmentCounts.value = {
        visits: Number(counts.visits) || 0,
        checkups: Number(counts.checkups) || 0,
        vaccines: Number(counts.vaccines) || 0,
        allergies: Number(counts.allergies) || 0,
      }
    }
  } catch {
    // 静默兜底
  }
}

function findMatchingHistoricalShareToken(): string {
  const currentSections = [...selectedSections.value].sort().join(',')
  const currentSelectedIds = [...selectedRecordIds.value].sort().join(',')
  for (const item of shares.value) {
    if (!item?.token) continue
    if ((item.audienceMode || 'VET') !== audienceMode.value) continue
    if ((item.scopeMode || 'ALL') !== scopeMode.value) continue
    if ((item.contentMode || 'BOTH') !== contentMode.value) continue
    const itemSections = Array.isArray(item.sections) ? [...item.sections].sort().join(',') : ''
    if (itemSections !== currentSections) continue
    if (scopeMode.value === 'SELECTED') {
      const itemSelected = Array.isArray((item as any).selectedRecordIds)
        ? [...(item as any).selectedRecordIds].sort().join(',')
        : ''
      if (itemSelected !== currentSelectedIds) continue
    }
    return String(item.token)
  }
  return ''
}

onShareAppMessage(() => {
  trackShareAction('app_message', 'pages/dog-health/share', {
    audienceMode: audienceMode.value,
  })
  const titlePrefix = audienceMode.value === 'FRIEND' ? '【照护交代卡】' : '【临床转诊单】'
  const titleSuffix =
    audienceMode.value === 'FRIEND' ? '的饮食禁忌与日常照顾' : '的过往病程与检查原件'
  const title = `${titlePrefix}${dogName.value || '爱犬'}${titleSuffix}`
  const matchedToken = findMatchingHistoricalShareToken()
  const fallbackPath = matchedToken
    ? `/pages/shared-health/index?token=${encodeURIComponent(matchedToken)}`
    : '/pages/shared-health/index?retry=1'

  // 仅在家长真正点击微信转发按钮时才创建快照与令牌，避免只进页面看一眼就产生幽灵分享记录
  const promise = (async () => {
    try {
      if (!dogId.value || !hasValidSelection.value) {
        return { title, path: fallbackPath }
      }
      const created: any = await dogApi.createHealthShare(
        dogId.value,
        buildCurrentSharePayload(),
      )
      if (created?.code === 0 && created?.data?.token) {
        const freshToken = String(created.data.token)
        void loadShares()
        return {
          title,
          path: `/pages/shared-health/index?token=${encodeURIComponent(freshToken)}`,
        }
      }
    } catch {
      uni.showToast({ title: '网络较慢，请稍后再试一次转发', icon: 'none' })
    }
    return { title, path: fallbackPath }
  })()

  return {
    title,
    path: fallbackPath,
    promise,
  } as any
})

function selectAudienceMode(next: AudienceMode) {
  if (audienceMode.value === next) return
  audienceMode.value = next
  selectedSections.value =
    next === 'FRIEND' ? [...FRIEND_DEFAULT_SECTIONS] : [...VET_DEFAULT_SECTIONS]
}

function selectScopeMode(next: ScopeMode) {
  if (scopeMode.value === next) return
  scopeMode.value = next
  if (
    next === 'SELECTED' &&
    selectedRecordIds.value.length === 0 &&
    selectableRecords.value.length > 0
  ) {
    selectedRecordIds.value = [selectableRecords.value[0].id]
  }
}

function isRecordSelected(id: string): boolean {
  return selectedRecordIds.value.includes(id)
}

function toggleSelectedRecord(id: string) {
  const exists = isRecordSelected(id)
  selectedRecordIds.value = exists
    ? selectedRecordIds.value.filter((item) => item !== id)
    : [...selectedRecordIds.value, id]
  if (!selectedSections.value.includes('visits')) {
    selectedSections.value = [...selectedSections.value, 'visits']
  }
  if (!selectedSections.value.includes('checkups')) {
    selectedSections.value = [...selectedSections.value, 'checkups']
  }
}

function selectContentMode(next: ContentMode) {
  if (contentMode.value === next) return
  contentMode.value = next
}

function isSelected(key: SectionKey) {
  return selectedSections.value.includes(key)
}

function toggleSection(key: SectionKey) {
  selectedSections.value = isSelected(key)
    ? selectedSections.value.filter((item) => item !== key)
    : [...selectedSections.value, key]
}

function toggleAll() {
  selectedSections.value = allSelected.value ? [] : SECTIONS.map((item) => item.key)
}

function modeLabel(mode: string) {
  return CONTENT_MODES.find((item) => item.value === mode)?.label || mode
}

function formatTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatError(error: any) {
  return error?.message || '操作失败，请稍后重试'
}

async function loadShares() {
  if (!dogId.value) {
    return
  }
  try {
    const res: any = await dogApi.listHealthShares(dogId.value)
    if (res.code !== 0) {
      throw new Error(res.message || '加载已分享列表失败')
    }
    shares.value = Array.isArray(res.data?.shares) ? res.data.shares : []
  } catch {
    shares.value = []
  }
}

async function stopShare(item: { token: string; contentMode: string }) {
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '停止分享',
      content: '停止后这个分享卡片立刻失效，对方无法再打开查看。确认继续吗？',
      confirmText: '停止分享',
      cancelText: '再想想',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })

  if (!confirmed) {
    return
  }

  try {
    const res: any = await dogApi.revokeHealthShare(dogId.value, item.token)
    if (res.code !== 0) {
      throw new Error(res.message || '停止分享失败')
    }
    await loadShares()
    uni.showToast({ title: '已停止分享', icon: 'success' })
  } catch (error: any) {
    uni.showToast({ title: formatError(error), icon: 'none' })
  }
}
</script>

<style scoped lang="scss">
@import '../../styles/health-section.scss';

.page {
  min-height: 100vh;
  padding: 24rpx 24rpx calc(56rpx + env(safe-area-inset-bottom));
  background: linear-gradient(180deg, #f0f3e9 0%, #f4f6ef 100%);
}

.hero {
  padding: 32rpx;
  border-radius: 28rpx;
  color: #f3eddd;
  background: linear-gradient(150deg, #24483a 0%, #173127 100%);
  box-shadow: 0 18rpx 36rpx rgba(23, 49, 39, 0.18);
}

.hero--friend {
  background: linear-gradient(150deg, #7c4f2b 0%, #5a371c 100%);
  box-shadow: 0 18rpx 36rpx rgba(90, 55, 28, 0.18);
}

.hero__eyebrow {
  display: block;
  font-size: 22rpx;
  letter-spacing: 0.1em;
  color: #e2c994;
}

.hero__title {
  display: block;
  margin-top: 12rpx;
  font-size: 40rpx;
  font-weight: 800;
}

.hero__subtitle {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  line-height: 1.55;
  color: rgba(243, 237, 221, 0.84);
}

.block {
  margin-top: 22rpx;
}

.block__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.block__title {
  display: block;
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.block__hint {
  font-size: 24rpx;
  color: #1e3a2f;
  font-weight: 600;
}

.block__note {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #778377;
}

.audience-grid {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  margin-top: 16rpx;
}

.audience-card {
  padding: 22rpx 24rpx;
  border-radius: 20rpx;
  background: #f7f9f2;
  border: 2rpx solid #e0e5d5;
}

.audience-card--active {
  background: #eaf3ed;
  border-color: #1b5c3f;
}

.audience-card--friend.audience-card--active {
  background: #fcf3e8;
  border-color: #8c5223;
}

.audience-card__tag {
  display: inline-block;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 600;
  background: #d8ebe0;
  color: #165338;
}

.audience-card__tag--friend {
  background: #f4dfc7;
  color: #7c4418;
}

.audience-card__title {
  display: block;
  margin-top: 10rpx;
  font-size: 29rpx;
  font-weight: 700;
  color: #1d2b22;
}

.audience-card__desc {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  line-height: 1.5;
  color: #636e64;
}

.scope-pills {
  display: flex;
  gap: 12rpx;
  margin-top: 16rpx;
}

.scope-pill {
  flex: 1;
  padding: 16rpx 0;
  border-radius: 16rpx;
  text-align: center;
  background: #f4f6ee;
  border: 2rpx solid #e1e5d6;
}

.scope-pill--active {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.scope-pill__label {
  font-size: 25rpx;
  font-weight: 600;
  color: #2f3e34;
}

.scope-pill--active .scope-pill__label {
  color: #ffffff;
}

.record-picker {
  margin-top: 16rpx;
  padding-top: 12rpx;
  border-top: 1rpx solid #ebefe4;
  max-height: 460rpx;
  overflow-y: auto;
}

.record-picker__empty {
  padding: 24rpx 0;
  font-size: 23rpx;
  color: #7d887d;
  text-align: center;
}

.record-pick-row {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid #f1f4ec;
}

.record-pick-row__body {
  flex: 1;
  min-width: 0;
}

.record-pick-row__top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.record-pick-row__badge {
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
  font-size: 20rpx;
  font-weight: 600;
  background: #e6f2eb;
  color: #165c3a;
}

.record-pick-row__badge--checkup {
  background: #e6f0f8;
  color: #1b5e8a;
}

.record-pick-row__date {
  font-size: 22rpx;
  color: #5b665c;
}

.record-pick-row__hosp {
  font-size: 21rpx;
  color: #828d82;
}

.record-pick-row__title {
  display: block;
  margin-top: 6rpx;
  font-size: 26rpx;
  font-weight: 600;
  color: #232d25;
}

.section-divider {
  margin: 26rpx 0 22rpx;
  height: 1rpx;
  background: #e8ece1;
}

.modes {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  margin-top: 16rpx;
}

.mode {
  padding: 20rpx 22rpx;
  border-radius: 18rpx;
  background: #f7f9f1;
  border: 2rpx solid #e3e6d4;
}

.mode--active {
  border-color: #1e3a2f;
  background: #edf3ea;
}

.mode__label {
  display: block;
  font-size: 27rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.mode__desc {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.check-row {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
  margin-top: 20rpx;
}

.check-box {
  flex-shrink: 0;
  width: 40rpx;
  height: 40rpx;
  border-radius: 10rpx;
  border: 2rpx solid #cdd6c7;
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
}

.check-box--on {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.check-box__tick {
  font-size: 26rpx;
  color: #ffffff;
  line-height: 1;
}

.check-row__text {
  flex: 1;
  min-width: 0;
}

.check-row__head {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.check-row__label {
  display: block;
  font-size: 27rpx;
  color: #26261f;
}

.check-row__att-tag {
  font-size: 20rpx;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  background: #e9f3ed;
  color: #1f6b43;
  font-weight: 600;
}

.check-row__desc {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #8a968a;
}

.action-panel {
  margin-top: 24rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.share-primary-btn {
  width: 100%;
  height: 92rpx;
  line-height: 92rpx;
  border-radius: 999rpx;
  background: #1b5c3f;
  color: #ffffff;
  font-size: 30rpx;
  font-weight: 700;
  text-align: center;
  border: none;
}

.share-primary-btn::after {
  border: none;
}

.share-primary-btn--friend {
  background: #8c5223;
}

.share-primary-btn--disabled {
  opacity: 0.55;
}

.share-preview-btn {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  background: #f4f7f1;
  border: 2rpx solid #2a543f;
  color: #1e3f2f;
  font-size: 27rpx;
  font-weight: 600;
  text-align: center;
}

.share-preview-btn::after {
  border: none;
}

.share-preview-btn--disabled {
  opacity: 0.5;
}

.tip {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #7d897d;
}

.share-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #eef1e8;
}

.share-row__text {
  flex: 1;
  min-width: 0;
}

.share-row__title-line {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.share-row__audience {
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
  font-size: 20rpx;
  font-weight: 700;
  background: #e5f2eb;
  color: #175739;
}

.share-row__audience--friend {
  background: #f6e7d5;
  color: #7c4418;
}

.share-row__label {
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
}

.share-row__desc {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #8a968a;
}

.share-row__action {
  flex-shrink: 0;
  font-size: 25rpx;
  color: #a5311f;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #fbe9e5;
}

.footer {
  margin-top: 28rpx;
  padding: 0 8rpx;
}

.footer__text {
  font-size: 22rpx;
  line-height: 1.6;
  color: #8a968a;
}

.bold-inline {
  font-weight: 700;
  color: #1e3a2f;
}

.minimal-head {
  padding: 12rpx 6rpx 24rpx;
}

.minimal-head__title {
  display: block;
  font-size: 38rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.minimal-head__sub {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #6b7a6b;
}

.audience-card__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.audience-card__head .audience-card__title {
  margin-top: 0;
}

.audience-card__icon {
  width: 36rpx;
  height: 36rpx;
  flex-shrink: 0;
}

.summary-card {
  margin-top: 24rpx;
  padding: 26rpx 28rpx;
}

.summary-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.summary-card__title {
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.summary-card__adjust {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e5a44;
  padding: 4rpx 0 4rpx 16rpx;
}

.summary-card__text {
  display: block;
  margin-top: 12rpx;
  font-size: 25rpx;
  line-height: 1.6;
  color: #53665a;
}

.action-panel {
  margin-top: 28rpx;
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.manage-entry {
  margin-top: 32rpx;
  text-align: center;
}

.manage-entry__link {
  font-size: 24rpx;
  color: #7c8a7e;
  padding: 10rpx 20rpx;
}

.sh-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(18, 28, 22, 0.45);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.sh-sheet {
  background: #f8faf6;
  border-radius: 28rpx 28rpx 0 0;
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: env(safe-area-inset-bottom);
}

.sh-sheet__head {
  padding: 28rpx 30rpx 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1rpx solid #e6ece2;
  background: #ffffff;
}

.sh-sheet__title {
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.sh-sheet__done {
  font-size: 27rpx;
  font-weight: 600;
  color: #1e5a44;
  padding: 6rpx 12rpx;
}

.sh-sheet__scroll {
  padding: 24rpx 28rpx 36rpx;
  box-sizing: border-box;
  max-height: 70vh;
}

.sh-group {
  background: #ffffff;
  border: 1rpx solid #e6ece2;
  border-radius: 20rpx;
  padding: 24rpx;
  margin-bottom: 20rpx;
}

.sh-group__title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
  margin-bottom: 16rpx;
}

.sh-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.sh-switch-row__left {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  flex: 1;
  min-width: 0;
}

.sh-switch-row__label {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.sh-switch-row__desc {
  font-size: 22rpx;
  color: #7c8a7e;
}

.sh-toggle {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: #ebefe7;
  flex-shrink: 0;
}

.sh-toggle--on {
  background: #1e3a2f;
}

.sh-toggle__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #5d6c5d;
}

.sh-toggle--on .sh-toggle__text {
  color: #ffffff;
}
</style>
