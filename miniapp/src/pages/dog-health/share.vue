<template>
  <view class="page">
    <view class="hero" :class="{ 'hero--friend': audienceMode === 'FRIEND' }">
      <text class="hero__eyebrow">{{ audienceMode === 'FRIEND' ? '朋友 / 寄养照护交代' : '兽医临床转诊单' }}</text>
      <text class="hero__title">{{ dogName || '健康档案分享' }}</text>
      <text class="hero__subtitle">
        {{
          audienceMode === 'FRIEND'
            ? '把饮食过敏禁忌、喂药安排和日常注意事项清楚交代给朋友'
            : '换城市、换医院或转诊时，把过往病程、化验参考值与原件视频完整交给新医生'
        }}
      </text>
    </view>

    <!-- ① 给谁看：双视图切换 -->
    <view class="block health-card">
      <text class="block__title">给谁看</text>
      <view class="audience-grid">
        <view
          class="audience-card"
          :class="{ 'audience-card--active': audienceMode === 'VET' }"
          @tap="selectAudienceMode('VET')"
        >
          <text class="audience-card__tag">推荐转诊/换医生</text>
          <text class="audience-card__title">给兽医看 · 临床转诊单</text>
          <text class="audience-card__desc">置顶过敏与药敏红线、在吃药、完整病程、化验参考范围与分类影像视频</text>
        </view>
        <view
          class="audience-card"
          :class="{ 'audience-card--active audience-card--friend': audienceMode === 'FRIEND' }"
          @tap="selectAudienceMode('FRIEND')"
        >
          <text class="audience-card__tag audience-card__tag--friend">寄养/托付</text>
          <text class="audience-card__title">给朋友看 · 照护交代卡</text>
          <text class="audience-card__desc">大白话整理不能喂的食物、每天喂药安排、生活照看要点与疫苗状态</text>
        </view>
      </view>
    </view>

    <!-- ② 时间与记录范围 -->
    <view class="block health-card">
      <text class="block__title">包含哪个时间段</text>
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
      <text class="block__note">
        {{
          scopeMode === 'ALL'
            ? '包含全部历史看病与检查记录，医生可按时间线完整回溯。'
            : scopeMode === 'YEAR_1'
              ? '仅包含最近 1 年内的看病与检查记录（慢性病与过敏红线仍会保留提醒）。'
              : `只分享你下面勾选的 ${selectedRecordIds.length} 条看病/检查记录。`
        }}
      </text>

      <view v-if="scopeMode === 'SELECTED'" class="record-picker">
        <view v-if="selectableRecordsLoading" class="record-picker__empty">
          <text>正在读取看病与检查记录…</text>
        </view>
        <view v-else-if="selectableRecords.length === 0" class="record-picker__empty">
          <text>还没有可选的看病或检查记录，可先切回「全部记录」分享基本信息</text>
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

    <!-- ③ 附带原件方式与内容勾选 -->
    <view class="block health-card">
      <text class="block__title">原件与视频</text>
      <view class="modes">
        <view
          v-for="mode in CONTENT_MODES"
          :key="mode.value"
          class="mode"
          :class="{ 'mode--active': contentMode === mode.value }"
          @tap="selectContentMode(mode.value)"
        >
          <text class="mode__label">{{ mode.label }}</text>
          <text class="mode__desc">{{ mode.desc }}</text>
        </view>
      </view>

      <view class="section-divider" />

      <view class="block__head">
        <text class="block__title">包含板块</text>
        <text class="block__hint" @tap="toggleAll">
          {{ allSelected ? '全部取消' : '全选' }}
        </text>
      </view>
      <text class="block__note">
        不想给出去的项点一下即可取消 —— 取消的内容<text class="bold-inline">不会</text>出现在对方看到的页面里。
      </text>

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

    <!-- ④ 两种免现场手忙脚乱的交付方式：一键微信直发 + 直接递手机给医生看 -->
    <view class="action-panel health-card">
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
              ? '直接打开给朋友看（拿我手机看）'
              : '直接打开给医生看（拿我手机看）'
        }}
      </button>

      <text class="tip">
        {{
          contentMode === 'SUMMARY'
            ? '当前仅包含文字信息，不附带检查单原件与症状视频。'
            : `预计附带已勾选范围内的检查单、影像与症状短视频（共约 ${selectedAttachmentTotal} 份原件）。`
        }}对方点开无需注册登录；诊室里也可直接点第二个按钮把手机递给医生翻阅。
      </text>
    </view>

    <!-- ⑤ 已经分享出去的链接管理 -->
    <view v-if="visibleActiveShares.length > 0" class="block health-card">
      <text class="block__title">已分享出去（{{ visibleActiveShares.length }}）</text>
      <text class="block__note">
        这些分享卡片目前可正常打开。不想再让对方查看时，点「停止分享」立即失效。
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
    </view>

    <view class="footer">
      <text class="footer__text">
        每次微信转发出去的是一份<text class="bold-inline">快照</text>：后续新增的记录不会自动混入旧链接，需要时再转发一次即可。
      </text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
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
  { key: 'ongoing', label: '进行中或慢性的问题', desc: '治疗中、慢性观察的病史与当前在吃药' },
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
const selectedSections = ref<SectionKey[]>(SECTIONS.map((item) => item.key))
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
const draftToken = ref('')
const isSyncingDraft = ref(false)
const isPreviewing = ref(false)
let syncTimer: ReturnType<typeof setTimeout> | null = null
let syncSeq = 0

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
  Boolean(dogId.value && hasValidSelection.value && draftToken.value && !isSyncingDraft.value),
)

const primaryShareButtonText = computed(() => {
  if (!hasValidSelection.value) {
    return scopeMode.value === 'SELECTED' ? '请先勾选要分享的记录' : '请至少勾选一项内容'
  }
  if (isSyncingDraft.value || !draftToken.value) {
    return '正在准备分享卡片…'
  }
  return audienceMode.value === 'FRIEND'
    ? '微信直接转发给朋友 / 寄养'
    : '微信直接转发给医生'
})

const visibleActiveShares = computed(() => shares.value)

onBeforeUnmount(() => {
  if (syncTimer) {
    clearTimeout(syncTimer)
    syncTimer = null
  }
})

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
  scheduleDraftSync(0)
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

function scheduleDraftSync(delayMs = 180) {
  if (syncTimer) {
    clearTimeout(syncTimer)
    syncTimer = null
  }
  if (!dogId.value || !hasValidSelection.value) return
  syncTimer = setTimeout(() => {
    syncTimer = null
    void syncDraftShare()
  }, delayMs)
}

async function syncDraftShare() {
  if (!dogId.value || !hasValidSelection.value) return
  const currentSeq = ++syncSeq
  isSyncingDraft.value = true
  const payload = buildCurrentSharePayload()
  try {
    if (draftToken.value) {
      const updated: any = await dogApi.updateHealthShare(dogId.value, draftToken.value, payload)
      if (currentSeq !== syncSeq) return
      if (updated?.code === 0 && updated?.data?.token) {
        draftToken.value = String(updated.data.token)
        await loadShares()
        return
      }
    }
    const created: any = await dogApi.createHealthShare(dogId.value, payload)
    if (currentSeq !== syncSeq) return
    if (created?.code === 0 && created?.data?.token) {
      draftToken.value = String(created.data.token)
      await loadShares()
    }
  } catch {
    // 网络波动时保留旧令牌，点击按钮时可补同步
  } finally {
    if (currentSeq === syncSeq) {
      isSyncingDraft.value = false
    }
  }
}

function onShareButtonTap() {
  if (!hasValidSelection.value) {
    uni.showToast({
      title: scopeMode.value === 'SELECTED' ? '请先勾选要分享的记录' : '至少勾选一项内容',
      icon: 'none',
    })
    return
  }
  if (!draftToken.value && !isSyncingDraft.value) {
    void syncDraftShare()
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

onShareAppMessage(() => {
  const token = draftToken.value || shares.value[0]?.token || ''
  // 转发后下一次修改将生成新快照，避免改坏已发给上一位医生的卡片
  if (draftToken.value) {
    draftToken.value = ''
    setTimeout(() => {
      scheduleDraftSync(120)
    }, 400)
  }
  const titlePrefix = audienceMode.value === 'FRIEND' ? '【照护交代卡】' : '【临床转诊单】'
  const titleSuffix =
    audienceMode.value === 'FRIEND' ? '的饮食禁忌与日常照顾' : '的过往病程与检查原件'
  return {
    title: `${titlePrefix}${dogName.value || '爱犬'}${titleSuffix}`,
    path: token
      ? `/pages/shared-health/index?token=${encodeURIComponent(token)}`
      : '/pages/home/index',
  }
})

function selectAudienceMode(next: AudienceMode) {
  if (audienceMode.value === next) return
  audienceMode.value = next
  selectedSections.value =
    next === 'FRIEND' ? [...FRIEND_DEFAULT_SECTIONS] : [...VET_DEFAULT_SECTIONS]
  scheduleDraftSync()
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
  scheduleDraftSync()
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
  scheduleDraftSync()
}

function selectContentMode(next: ContentMode) {
  if (contentMode.value === next) return
  contentMode.value = next
  scheduleDraftSync()
}

function isSelected(key: SectionKey) {
  return selectedSections.value.includes(key)
}

function toggleSection(key: SectionKey) {
  selectedSections.value = isSelected(key)
    ? selectedSections.value.filter((item) => item !== key)
    : [...selectedSections.value, key]
  scheduleDraftSync()
}

function toggleAll() {
  selectedSections.value = allSelected.value ? [] : SECTIONS.map((item) => item.key)
  scheduleDraftSync()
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
    if (draftToken.value === item.token) {
      draftToken.value = ''
      scheduleDraftSync(80)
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
</style>
