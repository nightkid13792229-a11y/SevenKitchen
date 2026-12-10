<template>
  <!-- ══ 接种记录 + 抗体检测（2026-12-10 瘦身：列表极简≤2行 + 附件并入卡片底栏抽屉）══ -->
  <view class="vk-records">
    <view class="vk-records__head">
      <view class="vk-records__bar" />
      <text class="vk-records__title">接种记录</text>
      <text v-if="entries.length > 0" class="vk-records__meta">{{ entries.length }} 条</text>
      <view class="vk-records__backfill" @tap="onBackfill">
        <text class="vk-records__backfill-text">＋ 补记以前打过的针</text>
      </view>
    </view>

    <!-- 待核对轻提示 -->
    <view v-if="pendingReviewCount > 0" class="vk-records__notice">
      <text class="vk-records__notice-text">
        有 {{ pendingReviewCount }} 条记录待你对照疫苗本核对（点那一条就能核对）
      </text>
    </view>

    <view class="vk-records__card">
      <text v-if="loading && entries.length === 0" class="vk-records__empty">正在读取…</text>
      <text v-else-if="entries.length === 0" class="vk-records__empty">
        我们还没有你的接种记录 —— 点下面「识别疫苗本 / 报告」一键导入，或点「记一针 / 补老针」手填。
      </text>

      <view
        v-for="(entry, index) in visibleEntries"
        :key="entry.id"
        class="vk-records__row"
        :class="{ 'vk-records__row--first': index === 0 }"
        @tap="onEntryTap(entry)"
      >
        <view class="vk-records__body">
          <view class="vk-records__title-line">
            <text class="vk-records__name">{{ entryTitle(entry) }}</text>
            <text v-if="entryTag(entry)" class="vk-records__tag">{{ entryTag(entry) }}</text>
          </view>
          <text v-if="entrySubLine(entry)" class="vk-records__note" :class="{ 'vk-records__warn': hasRowAlert(entry) }">
            {{ entrySubLine(entry) }}
          </text>
        </view>
        <text v-if="isPending(entry)" class="vk-records__check">待核对</text>
        <text class="vk-records__date">{{ formatFullDate(entry.date) }}</text>
        <text class="vk-records__edit">编辑</text>
      </view>

      <view v-if="entries.length > visibleEntries.length" class="vk-records__more" @tap="toggleExpanded">
        <text>查看全部 {{ entries.length }} 条</text>
      </view>
      <view v-else-if="expanded && entries.length > RECENT_COUNT" class="vk-records__more" @tap="toggleExpanded">
        <text>收起</text>
      </view>

      <!-- 附件区合并为卡片底部单行入口，点开抽屉看疫苗本/抗体报告原件 -->
      <view
        v-if="attachmentGroups.length > 0"
        class="vk-attach-bar"
        @tap="attachDrawerOpen = true"
      >
        <text class="vk-attach-bar__title">📎 疫苗本 / 抗体检测附件</text>
        <text class="vk-attach-bar__meta">已存 {{ attachmentTotal }} 张 · 查看与管理 ›</text>
      </view>
    </view>

    <!-- 附件管理底部抽屉（按来源分区 / 每张带上传时间 / 可放大预览与删除） -->
    <view
      v-if="attachDrawerOpen && attachmentGroups.length > 0"
      class="vk-attach-mask"
      @tap="attachDrawerOpen = false"
    >
      <view class="vk-attach-sheet" @tap.stop>
        <view class="vk-attach-sheet__head">
          <text class="vk-attach-sheet__title">疫苗本 / 抗体检测附件（{{ attachmentTotal }} 张）</text>
          <text class="vk-attach-sheet__close" @tap="attachDrawerOpen = false">关闭</text>
        </view>
        <scroll-view class="vk-attach-sheet__scroll" scroll-y>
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
        </scroll-view>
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
  recordShortTag,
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
  (event: 'remove-attachment', payload: { kind: 'record' | 'test'; ownerIds: string[]; url: string }): void
}>()

const RECENT_COUNT = 3
const expanded = ref(false)
const attachDrawerOpen = ref(false)

/** 两类合并成一条时间线，按日期倒序 */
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

/** 附件区分组：同一张照片只展示一次，但删除会连带从所有关联记录上摘除 */
const attachmentGroups = computed(() => {
  const groupOf = (
    kind: 'record' | 'test',
    label: string,
    list: { id: string; attachments?: string[]; createdAt?: string }[],
  ) => {
    const items: { url: string; uploadedAt: string; ownerIds: string[] }[] = []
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

function previewOne(url: string) {
  const urls = attachmentGroups.value.flatMap((group) => group.items.map((item) => item.url))
  uni.previewImage({ urls, current: url })
}

function onRemoveAttachment(
  kind: 'record' | 'test',
  item: { url: string; ownerIds: string[] },
) {
  emit('remove-attachment', { kind, ownerIds: [...item.ownerIds], url: item.url })
}

/** 列表行精简名称：不再把 6 个病种长括号堆在列表里 */
function entryTitle(entry: VaccineTimelineEntry): string {
  if (entry.type === 'test') return antibodyEntryTitle(entry.test)
  return entry.record.vaccineName
}

function entryTag(entry: VaccineTimelineEntry): string {
  if (entry.type === 'test') return ''
  return recordShortTag(entry.record)
}

function conflictOf(entry: VaccineTimelineEntry): VaccineConflict | null {
  const list = props.conflicts || []
  if (list.length === 0) return null
  const rawId = String(entry.id).replace(/^(record|test)-/, '')
  return list.find((item) => String(item.recordId || '') === rawId) || null
}

function coverageNote(entry: VaccineTimelineEntry): string {
  if (entry.type !== 'record') return ''
  return partialCoreNote(entry.record)
}

function hasRowAlert(entry: VaccineTimelineEntry): boolean {
  return Boolean(conflictOf(entry) || coverageNote(entry))
}

function entrySubLine(entry: VaccineTimelineEntry): string {
  const conflict = conflictOf(entry)
  if (conflict?.reason) return conflict.reason
  const coverage = coverageNote(entry)
  if (coverage) return coverage
  if (entry.type === 'test') {
    const nextReview = String(entry.test.nextReviewAt || '').slice(0, 10)
    return nextReview ? `下次复查 ${formatFullDate(nextReview)}` : ''
  }
  return String(entry.record.notes || '')
}

function onBackfill() {
  emit('add-record')
}

function isPending(entry: VaccineTimelineEntry): boolean {
  return entry.type === 'record' && entry.record.productVerified === false
}

function toggleExpanded() {
  expanded.value = !expanded.value
}

async function onEntryTap(entry: VaccineTimelineEntry) {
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
  padding: 14rpx 20rpx;
  margin-bottom: 12rpx;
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

.vk-records__meta {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-records__backfill {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: $vk-backfill-bg;
  border: 1px solid $vk-backfill-border;
}

.vk-records__backfill-text {
  font-size: 24rpx;
  font-weight: 600;
  color: $vk-backfill-fg;
  line-height: 1.3;
}

.vk-records__card {
  background: linear-gradient(180deg, $vk-record-bg-from, $vk-record-bg-to);
  border: 1px solid $vk-record-border;
  border-radius: $vk-card-radius;
  padding: 8rpx 24rpx 10rpx;
}

.vk-records__empty {
  display: block;
  font-size: $vk-font-body;
  color: $vk-text-faint;
  padding: 18rpx 4rpx 14rpx;
  line-height: 1.55;
}

.vk-records__row--first {
  border-top: none;
}

.vk-records__row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 18rpx 4rpx;
  border-top: 1px solid $vk-line-soft;
}

.vk-records__body {
  flex: 1;
  min-width: 0;
}

.vk-records__title-line {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}

.vk-records__name {
  font-size: $vk-font-body;
  font-weight: 600;
  color: $vk-text;
}

.vk-records__tag {
  @include vk-badge($vk-must-bg, $vk-must-fg);
  padding: 2rpx 10rpx;
}

.vk-records__note {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-faint;
  margin-top: 4rpx;
  line-height: 1.45;
}

.vk-records__warn {
  color: $vk-warning;
}

.vk-records__check {
  @include vk-badge($vk-check-bg, $vk-check-fg);
}

.vk-records__edit {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  color: $vk-brand;
  padding-left: 4rpx;
}

.vk-records__date {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-records__more {
  text-align: center;
  padding: 16rpx 0;
  border-top: 1px solid $vk-line-soft;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-brand;
}

/* ── 卡片底部单行附件入口 ──────────────────────────────────────────────── */
.vk-attach-bar {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 18rpx 4rpx 12rpx;
  border-top: 1px solid $vk-line-soft;
}

.vk-attach-bar__title {
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-body;
}

.vk-attach-bar__meta {
  margin-left: auto;
  font-size: $vk-font-badge;
  color: $vk-brand;
  font-weight: 600;
}

/* ── 附件管理抽屉 ──────────────────────────────────────────────────────── */
.vk-attach-mask {
  position: fixed;
  inset: 0;
  z-index: 940;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-attach-sheet {
  width: 100%;
  max-height: 80vh;
  background: $vk-card-bg;
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}

.vk-attach-sheet__head {
  display: flex;
  align-items: center;
  margin-bottom: 16rpx;
}

.vk-attach-sheet__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-attach-sheet__close {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-attach-sheet__scroll {
  max-height: 62vh;
}

.vk-attach__group {
  margin-bottom: 22rpx;
}

.vk-attach__group-title {
  display: block;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
  margin-bottom: 12rpx;
}

.vk-attach__grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

.vk-attach__item {
  width: 180rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.vk-attach__img {
  width: 180rpx;
  height: 180rpx;
  border-radius: 16rpx;
  background: $vk-page-bg;
}

.vk-attach__time {
  font-size: $vk-font-badge;
  color: $vk-text-faint;
}

.vk-attach__del {
  font-size: $vk-font-badge;
  color: $vk-danger;
  font-weight: 600;
}
</style>
