<template>
  <!-- ══ 接种记录 + 抗体检测（合并成一个列表，需求 R10 / 原型 C、F、K 屏）══════
       ⚠️ 两类记录在顾客眼里是同一件事："我给这只狗做过什么"。
          所以一个列表、按日期倒序；来源不同才在名字里说清（抗体检测 · …）。
       ⚠️ 疫苗本（原件照片）**整本只展示一次**（R10）：一条虚线行，点开能预览。 -->
  <view class="vk-records">
    <view class="vk-records__head">
      <view class="vk-records__bar" />
      <text class="vk-records__title">接种记录</text>
      <text v-if="entries.length > 0" class="vk-records__meta">{{ entries.length }} 条</text>
      <!-- 2026-10-30（F3/V5）：补记以前打过的针（老疫苗本） -->
      <text class="vk-records__backfill" @tap="onBackfill">补记以前打过的针</text>
      <!-- 2026-10-16 撤掉了记录区那条抗体检测的常驻入口：
           它等于每次打开都在招呼家长"要不要测一个"，与"不主动提示"冲突（需求 R9）。
           现在只从**家长主动打开的**「记一条」里进（卡里有类型切换），
           以及核心疫苗该不该打那一处（「下一针」展开里的「先做抗体检测」）。 -->
    </view>

    <!-- 待核对（需求 R7）：不催、不弹窗，只在记录区顶部一行 -->
    <view v-if="pendingReviewCount > 0" class="vk-records__notice">
      <text class="vk-records__notice-text">有 {{ pendingReviewCount }} 条记录待你对照疫苗本核对（点那一条就能核对）</text>
    </view>

    <view class="vk-records__card">
      <text v-if="loading && entries.length === 0" class="vk-records__empty">正在读取…</text>
      <!-- 空态：一句话 + 一条能走下去的路（2026-10-16 自检 V23）——
           原来只有"还没有接种记录"，读起来像给狗狗下结论（"你什么都没打"），
           而且没说下一步该干什么。 -->
      <text v-else-if="entries.length === 0" class="vk-records__empty">我们还没有你的接种记录 —— 点下面的「AI 识别疫苗本」把照片传上来，我们帮你读出来；也可以点「手动记一条」自己填。</text>

      <view
        v-for="(entry, index) in visibleEntries"
        :key="entry.id"
        class="vk-records__row"
        :class="{ 'vk-records__row--first': index === 0 }"
        @tap="onEntryTap(entry)"
      >
        <view class="vk-records__body">
          <text class="vk-records__name">{{ entryTitle(entry) }}</text>
          <text v-if="entryNote(entry)" class="vk-records__note">{{ entryNote(entry) }}</text>
          <!-- 2026-10-30（F6/#3）：只含部分核心病种 → 明说不能顶核心一针 -->
          <text v-if="coverageNote(entry)" class="vk-records__warn">{{ coverageNote(entry) }}</text>
          <!-- 这一条为什么要改（后端算好的，以前只在后端算、界面不显示） -->
          <text v-if="conflictOf(entry)" class="vk-records__warn">
            {{ conflictOf(entry)!.reason }}
          </text>
        </view>
        <text v-if="isPending(entry)" class="vk-records__check">待核对</text>
        <text class="vk-records__date">{{ formatFullDate(entry.date) }}</text>
        <!-- 点一行能改、能删 —— 得让人**看得出**这里能点（原型只画了名字+日期，
             家长不知道可以点，会以为记录只能看不能改） -->
        <text class="vk-records__edit">编辑</text>
      </view>

      <view v-if="entries.length > visibleEntries.length" class="vk-records__more" @tap="toggleExpanded">
        <text>查看全部 {{ entries.length }} 条</text>
      </view>
      <view v-else-if="expanded && entries.length > RECENT_COUNT" class="vk-records__more" @tap="toggleExpanded">
        <text>收起</text>
      </view>
    </view>

    <!-- 附件区（2026-10-16 老板：不再只叫"疫苗本" —— 这里既有疫苗本照片，
         也有抗体检测报告照片）：
           · 可展开；展开后**按来源分区**（疫苗本 / 抗体检测报告）
           · 每一张显示**上传时间**
           · 每一张都能**删除** -->
    <view v-if="attachmentGroups.length > 0" class="vk-attach">
      <view class="vk-attach__head" @tap="toggleAttachments">
        <text class="vk-attach__title">疫苗本 / 抗体检测附件</text>
        <text class="vk-attach__count">{{ attachmentTotal }} 张</text>
        <text class="vk-attach__toggle">{{ attachOpen ? '收起' : '展开 ›' }}</text>
      </view>

      <view v-if="attachOpen" class="vk-attach__body">
        <view v-for="group in attachmentGroups" :key="group.kind" class="vk-attach__group">
          <text class="vk-attach__group-title">{{ group.label }}（{{ group.items.length }} 张）</text>
          <view class="vk-attach__grid">
            <view v-for="item in group.items" :key="item.url" class="vk-attach__item">
              <image
                class="vk-attach__img"
                :src="item.url"
                mode="aspectFill"
                @tap="previewOne(item.url)"
              />
              <text class="vk-attach__time">{{ item.uploadedAt }}</text>
              <text class="vk-attach__del" @tap.stop="onRemoveAttachment(group.kind, item)">删除</text>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type {
  AntibodyTest,
  VaccineConflict,
  VaccineRecord,
  VaccineTimelineEntry,
} from '../../domain/vaccine/types'
import { formatDateTime } from '../../utils/date'
import {
  antibodyEntryTitle,
  formatFullDate,
  partialCoreNote,
} from '../../domain/vaccine/status'

const props = withDefaults(defineProps<{
  records?: VaccineRecord[]
  tests?: AntibodyTest[]
  loading?: boolean
  /** 有几条记录待核对（后端算好下发；0 = 不显示那一行） */
  pendingReviewCount?: number
  /** 后端算好的"为什么要改"（按记录 id 对号入座） */
  conflicts?: VaccineConflict[]
}>(), {
  records: () => [],
  tests: () => [],
  loading: false,
  pendingReviewCount: 0,
  conflicts: () => [],
})

const emit = defineEmits<{
  (event: 'add-record'): void
  (event: 'edit-record', record: VaccineRecord): void
  (event: 'edit-test', test: AntibodyTest): void
  (event: 'verify-record', record: VaccineRecord): void
  (event: 'preview', urls: string[]): void
  /** 删掉某一条记录 / 检测上的某一张附件 */
  (event: 'remove-attachment', payload: { kind: 'record' | 'test'; ownerIds: string[]; url: string }): void
}>()

/** 没展开时只给最近几条（原型 C 屏：两行 + 查看全部 6 条） */
const RECENT_COUNT = 2

const expanded = ref(false)

/**
 * 两类合并成一条时间线（**只是摆进同一个列表**，与免疫计划无关）。
 *
 * 排序按日期倒序 —— 同一天的，接种记录排在抗体检测前面（先打了针才去测抗体）。
 */
const entries = computed<VaccineTimelineEntry[]>(() => {
  const list: VaccineTimelineEntry[] = []
  for (const record of props.records || []) {
    if (!record?.id) continue
    list.push({
      type: 'record',
      id: `record-${record.id}`,
      date: String(record.vaccinationDate || '').slice(0, 10),
      record,
    })
  }
  for (const test of props.tests || []) {
    if (!test?.id) continue
    list.push({
      type: 'test',
      id: `test-${test.id}`,
      date: String(test.testedAt || '').slice(0, 10),
      test,
    })
  }
  return list.sort((left, right) => {
    if (left.date === right.date) return left.type === 'test' ? 1 : -1
    return left.date < right.date ? 1 : -1
  })
})

const visibleEntries = computed(() => (
  expanded.value ? entries.value : entries.value.slice(0, RECENT_COUNT)
))

/**
 * 附件区分组（2026-10-16 老板提的）：
 * 按来源分成"疫苗本"与"抗体检测报告"两区，每张带上传时间，每张可删。
 *
 * 「上传时间」用记录自己的 `createdAt` —— 那是这张照片真正被传上来的时刻；
 * 记录上的日期（接种日 / 检测日）是**报告上印的**日子，两者常常不是同一天。
 */
const attachmentGroups = computed(() => {
  const groupOf = (
    kind: 'record' | 'test',
    label: string,
    list: { id: string; attachments?: string[]; createdAt?: string }[],
  ) => {
    const items: { url: string; uploadedAt: string; ownerIds: string[] }[] = []
    /**
     * ⚠️ **同一张照片只展示一次**（2026-10-16 老板发现的 bug）。
     *
     * 一次识别读出 3 条记录时，那张疫苗本照片会挂在**这 3 条记录上**（设计如此：
     * 每条记录都带着它的来源原件）。按记录逐条列，同一张图就会显示 3 遍 ✗。
     * 家长看到的应该是"这本子有 1 页照片"，不是"3 张一模一样的照片"。
     *
     * 但**删除要连坐**：既然它挂在 3 条记录上，删的时候得从 3 条上一起删掉 ——
     * 所以这里记下所有 owner，而不是只留一个。
     */
    const seen = new Map<string, { url: string; uploadedAt: string; ownerIds: string[] }>()
    for (const owner of list || []) {
      for (const raw of owner?.attachments || []) {
        const url = String(raw || '')
        if (!url) continue
        const existing = seen.get(url)
        if (existing) {
          existing.ownerIds.push(String(owner.id))
          continue
        }
        const item = {
          url,
          uploadedAt: owner.createdAt ? formatDateTime(String(owner.createdAt)) : '',
          ownerIds: [String(owner.id)],
        }
        seen.set(url, item)
        items.push(item)
      }
    }
    return { kind, label, items }
  }
  return [
    groupOf('record', '疫苗本', props.records || []),
    groupOf('test', '抗体检测报告', props.tests || []),
  ].filter((group) => group.items.length > 0)
})

const attachmentTotal = computed(() =>
  attachmentGroups.value.reduce((sum, group) => sum + group.items.length, 0),
)

const attachOpen = ref(false)

function toggleAttachments() {
  attachOpen.value = !attachOpen.value
}

/** 点一张看大图（分区之后按张看，比"整本一起看"更清楚） */
function previewOne(url: string) {
  const urls = attachmentGroups.value.flatMap((group) => group.items.map((item) => item.url))
  uni.previewImage({ urls, current: url })
}

function onRemoveAttachment(
  kind: 'record' | 'test',
  item: { url: string; ownerIds: string[] },
) {
  // 一张图可能挂在好几条记录上 → 一起交给上层，一次全删掉（否则删完刷新它又出现）
  emit('remove-attachment', { kind, ownerIds: [...item.ownerIds], url: item.url })
}

/**
 * 这一行叫什么。
 *
 * 括号里是**这一针含哪些病种**（需求 6.1：病种是顾客看得见的东西）。
 * 不再截断加"…"—— 病种本来就只有 2~4 个，截断之后"卫佳伍（犬瘟热、犬细小病毒…）"
 * 反而看不出到底防了什么。
 */
function entryTitle(entry: VaccineTimelineEntry): string {
  if (entry.type === 'test') return antibodyEntryTitle(entry.test)
  const record = entry.record
  const labels = record.componentLabels || []
  if (labels.length === 0) return record.vaccineName
  return `${record.vaccineName}（${labels.join('、')}）`
}

/** 这一行的补充说明（备注 / 抗体检测的下次评估） */
function entryNote(entry: VaccineTimelineEntry): string {
  if (entry.type === 'test') {
    const nextReview = String(entry.test.nextReviewAt || '').slice(0, 10)
    return nextReview ? `下次评估 ${formatFullDate(nextReview)}` : ''
  }
  return String(entry.record.notes || '')
}

/** 2026-10-30（F6/#3）：单苗/二联只防一部分核心病种，提示不能顶核心一针 */
function coverageNote(entry: VaccineTimelineEntry): string {
  if (entry.type !== 'record') return ''
  return partialCoreNote(entry.record)
}

/** 2026-10-30（F3）：补记入口交给上层打开同一个录入器 */
function onBackfill() {
  emit('add-record')
}

/**
 * 这一条对应的"为什么要改"。
 *
 * 后端把冲突挂在记录的 id 上（`recordId`）；行里的 id 带了 `record-` / `test-` 前缀，
 * 所以两边都试一下。
 */
function conflictOf(entry: VaccineTimelineEntry): VaccineConflict | null {
  const list = props.conflicts || []
  if (list.length === 0) return null
  const rawId = String(entry.id).replace(/^(record|test)-/, '')
  return list.find((item) => String(item.recordId || '') === rawId) || null
}

/** 待核对（R7）：识别出来还没对照疫苗本确认的那几条 */
function isPending(entry: VaccineTimelineEntry): boolean {
  return entry.type === 'record' && entry.record.productVerified === false
}

function toggleExpanded() {
  expanded.value = !expanded.value
}

/**
 * 点一行：有冲突的**先去改**（冲突说明这条记录本身有问题，核对了也没意义），
 * 待核对且没有冲突的给核对动作，其余进编辑。
 */
async function onEntryTap(entry: VaccineTimelineEntry) {
  // 有冲突的行：先把"为什么、该怎么办"讲清楚 —— 这是他现在最需要知道的
  const conflict = conflictOf(entry)
  if (conflict) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: String(conflict.reason || '这条记录需要改一下'),
        content: String(conflict.suggestion || ''),
        confirmText: '去修改',
        cancelText: '知道了',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      })
    })
    if (!confirmed) return
    /*
     * ⚠️ 2026-10-16 自检 V5：确认键写的是「去修改」，原来这里却**继续往下走核对流程**
     *    （`isPending` 那一支），于是"既待核对、又有冲突"的那一条永远到不了编辑 ✗。
     *    现在有冲突 → 直接进编辑；核对留给"待核对、但没有冲突"的那些行。
     */
    if (entry.type === 'test') {
      emit('edit-test', entry.test)
      return
    }
    emit('edit-record', entry.record)
    return
  }

  if (isPending(entry) && entry.type === 'record') {
    emit('verify-record', entry.record)
    return
  }
  if (entry.type === 'test') {
    emit('edit-test', entry.test)
    return
  }
  emit('edit-record', entry.record)
}

</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';


.vk-records__notice {
  background: $vk-check-bg;
  border-radius: 20rpx;
  padding: 16rpx 20rpx;
  margin-bottom: 14rpx;
}

.vk-records__notice-text {
  font-size: $vk-font-sub;
  color: $vk-check-fg;
  line-height: 1.5;
}

.vk-records__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 0 4rpx 14rpx;
}

.vk-records__bar {
  width: 8rpx;
  height: 28rpx;
  border-radius: 4rpx;
  background: $vk-record-accent;
}

.vk-records__title {
  font-size: $vk-font-section;
  font-weight: 700;
  color: $vk-record-title;
}

.vk-records__backfill {
  margin-left: auto;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-brand;
}

.vk-records__meta {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-records__card {
  background: linear-gradient(180deg, $vk-record-bg-from, $vk-record-bg-to);
  border: 1px solid $vk-record-border;
  border-radius: $vk-card-radius;
  padding: 8rpx 24rpx 16rpx;
}

.vk-records__empty {
  display: block;
  font-size: $vk-font-body;
  color: $vk-text-faint;
  padding: 16rpx 4rpx 8rpx;
}

/* 第一行不画顶部横线（老板 2026-10-16） */
.vk-records__row--first {
  border-top: none;
}

.vk-records__row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 18rpx 4rpx;
  border-top: 1px solid $vk-line-soft;
}

.vk-records__body {
  flex: 1;
  min-width: 0;
}

.vk-records__name {
  font-size: $vk-font-body;
  font-weight: 600;
  color: $vk-text;
}

.vk-records__warn {
  display: block;
  margin-top: 4rpx;
  font-size: $vk-font-sub;
  color: $vk-warning;
  line-height: 1.45;
}

.vk-records__note {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-faint;
  margin-top: 4rpx;
}

.vk-records__check {
  @include vk-badge($vk-check-bg, $vk-check-fg);
}

.vk-records__edit {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  color: $vk-brand;
  padding-left: 6rpx;
}

.vk-records__date {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

/* ── 附件区（疫苗本 / 抗体检测报告）────────────────────────────────── */
.vk-attach {
  margin-top: 14rpx;
  background: $vk-card-bg;
  border: 1px solid $vk-card-border;
  border-radius: $vk-card-radius;
  padding: 0 24rpx;
}

.vk-attach__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 22rpx 0;
}

.vk-attach__title {
  font-size: $vk-font-body;
  font-weight: 600;
  color: $vk-text-strong;
}

.vk-attach__count {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-attach__toggle {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-brand;
}

.vk-attach__body {
  padding-bottom: 18rpx;
}

.vk-attach__group + .vk-attach__group {
  margin-top: 18rpx;
  padding-top: 18rpx;
  border-top: 1px solid $vk-line-soft;
}

.vk-attach__group-title {
  display: block;
  font-size: $vk-font-sub;
  color: $vk-text-muted;
  margin-bottom: 12rpx;
}

.vk-attach__grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

.vk-attach__item {
  width: 176rpx;
}

.vk-attach__img {
  width: 176rpx;
  height: 176rpx;
  border-radius: 14rpx;
  background: $vk-page-bg;
}

.vk-attach__time {
  display: block;
  margin-top: 6rpx;
  font-size: $vk-font-badge;
  color: $vk-text-faint;
}

.vk-attach__del {
  display: block;
  margin-top: 2rpx;
  font-size: $vk-font-sub;
  color: $vk-danger;
}

.vk-records__more {
  text-align: center;
  font-size: $vk-font-sub;
  color: $vk-record-accent;
  font-weight: 600;
  padding: 18rpx 0 6rpx;
}

.vk-records__add {
  margin-top: 14rpx;
  border: 1px dashed $vk-field-border;
  border-radius: 22rpx;
  padding: 20rpx 24rpx;
  background: $vk-card-bg;
}

.vk-records__add-text {
  font-size: $vk-font-body;
  font-weight: 600;
  color: $vk-text-muted;
}



</style>
