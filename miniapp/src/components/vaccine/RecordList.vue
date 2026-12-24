<template>
  <!-- ══ 接种与检测记录（2026-12-14 全选 A 降密版）═══════════════════════════
       1. 温润纯白轻描边卡片，撤掉淡紫渐变与重复的顶部补记胶囊
       2. 标题栏右侧唯一「原件相册(N) ›」管理入口 + 每行末尾透出「📎 N张原件」标记
       3. 点任意行先弹干净的「只读详情抽屉」（诊室出示防误触、大图放大原件），右上角再点「编辑」 -->
  <view class="vk-records">
    <view class="vk-records__head">
      <text class="vk-records__title">接种与检测记录</text>
      <text v-if="entries.length > 0" class="vk-records__meta">{{ entries.length }} 条</text>
      <text
        v-if="attachmentTotal > 0"
        class="vk-records__album"
        @tap="attachDrawerOpen = true"
      >原件相册({{ attachmentTotal }}) ›</text>
    </view>

    <!-- 待核对轻提示 -->
    <view v-if="pendingReviewCount > 0" class="vk-records__notice">
      <text class="vk-records__notice-text">
        有 {{ pendingReviewCount }} 条记录待你对照疫苗本核对（点那一条即可查看并核对）
      </text>
    </view>

    <view class="vk-records__card">
      <text v-if="loading && entries.length === 0" class="vk-records__empty">正在读取…</text>
      <text v-else-if="entries.length === 0" class="vk-records__empty">
        我们还没有你的接种记录 —— 点下面「拍照 / 传图识别」一键导入，或点「记一针 / 补老针」手填。
      </text>

      <view
        v-for="(entry, index) in visibleEntries"
        :key="entry.id"
        class="vk-records__row"
        :class="{
          'vk-records__row--first': index === 0,
          'vk-records__row--warn': isPending(entry) || hasRowAlert(entry),
        }"
        @tap="openDetail(entry)"
      >
        <view class="vk-records__top">
          <view class="vk-records__left">
            <text class="vk-records__name">{{ entryTitle(entry) }}</text>
            <text
              v-if="entryBadge(entry).label"
              class="vk-records__tag"
              :class="`vk-records__tag--${entryBadge(entry).tone}`"
            >{{ entryBadge(entry).label }}</text>
            <text v-if="isPending(entry)" class="vk-records__check">待核对</text>
          </view>
          <text class="vk-records__date">{{ formatFullDate(entry.date) }} ›</text>
        </view>

        <view v-if="entrySubLine(entry) || entryAttachmentCount(entry) > 0" class="vk-records__sub">
          <text
            v-if="entrySubLine(entry)"
            class="vk-records__note"
            :class="{ 'vk-records__warn': hasRowAlert(entry) }"
          >{{ entrySubLine(entry) }}</text>
          <text v-else class="vk-records__note" />
          <text
            v-if="entryAttachmentCount(entry) > 0"
            class="vk-records__attach"
          >{{ entryAttachmentCount(entry) }}张原件</text>
        </view>
      </view>

      <view v-if="entries.length > visibleEntries.length" class="vk-records__more" @tap="toggleExpanded">
        <text>查看全部 {{ entries.length }} 条</text>
      </view>
      <view v-else-if="expanded && entries.length > RECENT_COUNT" class="vk-records__more" @tap="toggleExpanded">
        <text>收起</text>
      </view>
    </view>

    <!-- ── 只读详情抽屉（看/改分离，诊室出示防误触，右上角再进编辑）──────── -->
    <view v-if="detailEntry" class="vk-sheet-mask" @tap="closeDetail">
      <view class="vk-detail-sheet" @tap.stop>
        <view class="vk-detail-sheet__head">
          <text class="vk-detail-sheet__title">
            {{ detailEntry.type === 'test' ? '抗体检测详情' : '接种记录详情' }}
          </text>
          <view class="vk-detail-sheet__head-acts">
            <text class="vk-detail-sheet__edit" @tap="onEditFromDetail">编辑</text>
            <text class="vk-detail-sheet__close" @tap="closeDetail">关闭</text>
          </view>
        </view>

        <scroll-view class="vk-detail-sheet__scroll" scroll-y>
          <view class="vk-detail__hero">
            <text class="vk-detail__name">{{ entryTitle(detailEntry) }}</text>
            <text
              v-if="entryBadge(detailEntry).label"
              class="vk-records__tag"
              :class="`vk-records__tag--${entryBadge(detailEntry).tone}`"
            >{{ entryBadge(detailEntry).label }}</text>
            <text v-if="isPending(detailEntry)" class="vk-records__check">待核对</text>
          </view>

          <!-- 异常 / 冲突 / 部分核心 / 待核对提示 -->
          <view v-if="detailConflict" class="vk-detail__alert vk-detail__alert--danger">
            <text class="vk-detail__alert-title">{{ detailConflict.reason }}</text>
            <text v-if="detailConflict.suggestion" class="vk-detail__alert-sub">
              {{ detailConflict.suggestion }}
            </text>
          </view>
          <view v-else-if="detailPartialNote" class="vk-detail__alert vk-detail__alert--amber">
            <text class="vk-detail__alert-title">{{ detailPartialNote }}</text>
          </view>
          <view v-else-if="detailIsPending" class="vk-detail__alert vk-detail__alert--amber">
            <text class="vk-detail__alert-title">这条记录还没核对</text>
            <text class="vk-detail__alert-sub">
              对着疫苗本看一眼名称和日期，没问题就点下方「核对无误」—— 读错了会影响后面的提醒。
            </text>
          </view>

          <!-- 只读字段区 -->
          <view class="vk-detail__fields">
            <view class="vk-detail__row">
              <text class="vk-detail__label">
                {{ detailEntry.type === 'test' ? '检测日期' : '接种日期' }}
              </text>
              <text class="vk-detail__val">{{ formatFullDate(detailEntry.date) || '—' }}</text>
            </view>

            <template v-if="detailEntry.type === 'record'">
              <view v-if="detailRecordComponents" class="vk-detail__row">
                <text class="vk-detail__label">防护范围</text>
                <text class="vk-detail__val">{{ detailRecordComponents }}</text>
              </view>
              <view class="vk-detail__row">
                <text class="vk-detail__label">打完反应</text>
                <text
                  class="vk-detail__val"
                  :class="{ 'vk-detail__val--danger': detailEntry.record.reactionLevel === 'SEVERE' }"
                >{{ detailReactionText }}</text>
              </view>
              <view v-if="detailEntry.record.notes" class="vk-detail__row">
                <text class="vk-detail__label">备注</text>
                <text class="vk-detail__val">{{ detailEntry.record.notes }}</text>
              </view>
            </template>

            <template v-else>
              <view class="vk-detail__row">
                <text class="vk-detail__label">报告结论</text>
                <text class="vk-detail__val">{{ detailAntibodyResultText }}</text>
              </view>
              <view v-if="detailAntigenSummary" class="vk-detail__row">
                <text class="vk-detail__label">三项明细</text>
                <text class="vk-detail__val">{{ detailAntigenSummary }}</text>
              </view>
              <view v-if="detailAntibodyValue" class="vk-detail__row">
                <text class="vk-detail__label">报告数值</text>
                <text class="vk-detail__val">{{ detailAntibodyValue }}</text>
              </view>
              <view v-if="detailEntry.test.nextReviewAt && detailIsCoreTest" class="vk-detail__row">
                <text class="vk-detail__label">建议复查</text>
                <text class="vk-detail__val">{{ formatFullDate(detailEntry.test.nextReviewAt) }}</text>
              </view>
              <view v-else-if="!detailIsCoreTest" class="vk-detail__row">
                <text class="vk-detail__label">用途说明</text>
                <text class="vk-detail__val">仅作留档（出国/出行用，不设 1 年复查）</text>
              </view>
            </template>
          </view>

          <!-- 本条关联原件照片（点图全屏放大给医生看） -->
          <view v-if="detailAttachments.length > 0" class="vk-detail__photos">
            <text class="vk-detail__photos-label">
              关联原件（{{ detailAttachments.length }} 张 · 点图放大出示）
            </text>
            <view class="vk-detail__photo-grid">
              <image
                v-for="(url, pIdx) in detailAttachments"
                :key="`${url}-${pIdx}`"
                class="vk-detail__photo"
                :src="url"
                mode="aspectFill"
                @tap="previewDetailPhotos(pIdx)"
              />
            </view>
          </view>
        </scroll-view>

        <!-- 仅冲突或待核对时展示底部快捷决策按钮 -->
        <view v-if="detailConflict" class="vk-detail-sheet__acts">
          <text class="vk-detail-sheet__btn vk-detail-sheet__btn--ghost" @tap="closeDetail">知道了</text>
          <text class="vk-detail-sheet__btn vk-detail-sheet__btn--primary" @tap="onEditFromDetail">去修改</text>
        </view>
        <view v-else-if="detailIsPending" class="vk-detail-sheet__acts">
          <text class="vk-detail-sheet__btn vk-detail-sheet__btn--ghost" @tap="onEditFromDetail">去修改</text>
          <text class="vk-detail-sheet__btn vk-detail-sheet__btn--primary" @tap="onVerifyFromDetail">核对无误</text>
        </view>
      </view>
    </view>

    <!-- ── 原件相册管理抽屉（按来源分区 / 每张带上传时间 / 可放大预览与删除）── -->
    <view
      v-if="attachDrawerOpen && attachmentGroups.length > 0"
      class="vk-sheet-mask"
      @tap="attachDrawerOpen = false"
    >
      <view class="vk-attach-sheet" @tap.stop>
        <view class="vk-attach-sheet__head">
          <text class="vk-attach-sheet__title">疫苗本 / 抗体检测原件（{{ attachmentTotal }} 张）</text>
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
  antibodyEntryShortTitle,
  antibodyResultBadge,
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
  (event: 'edit-record', record: VaccineRecord): void
  (event: 'edit-test', test: AntibodyTest): void
  (event: 'verify-record', record: VaccineRecord): void
  (event: 'preview', urls: string[]): void
  (event: 'remove-attachment', payload: { kind: 'record' | 'test'; ownerIds: string[]; url: string }): void
}>()

const RECENT_COUNT = 3
const expanded = ref(false)
const attachDrawerOpen = ref(false)
const detailEntryId = ref('')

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

const detailEntry = computed<VaccineTimelineEntry | null>(() => {
  if (!detailEntryId.value) return null
  return entries.value.find((item) => item.id === detailEntryId.value) || null
})

const detailConflict = computed(() =>
  detailEntry.value ? conflictOf(detailEntry.value) : null,
)

const detailPartialNote = computed(() =>
  detailEntry.value ? coverageNote(detailEntry.value) : '',
)

const detailIsPending = computed(() =>
  detailEntry.value ? isPending(detailEntry.value) : false,
)

const detailRecordComponents = computed(() => {
  if (!detailEntry.value || detailEntry.value.type !== 'record') return ''
  const labels = Array.isArray(detailEntry.value.record.componentLabels)
    ? detailEntry.value.record.componentLabels.filter(Boolean)
    : []
  return labels.join('、')
})

const detailAntibodyResultText = computed(() => {
  if (!detailEntry.value || detailEntry.value.type !== 'test') return ''
  const test = detailEntry.value.test
  if (test.coreOutcome === 'ALL_PASS') return '三项都测了，全部合格'
  if (test.coreOutcome === 'ANY_FAIL') return '有任意一项不合格'
  if (test.coreOutcome === 'PARTIAL_OR_UNKNOWN') return '只测了一两项 / 没写结论（不替代核心）'
  const res = test.result
  if (res === 'PASS') return '合格（照报告记录）'
  if (res === 'FAIL') return '不合格（照报告记录）'
  return '未判读（请以兽医判读为准）'
})

const detailIsCoreTest = computed(
  () =>
    detailEntry.value?.type === 'test' &&
    Array.isArray(detailEntry.value.test.targets) &&
    detailEntry.value.test.targets.includes('CORE'),
)

const detailReactionText = computed(() => {
  if (!detailEntry.value || detailEntry.value.type !== 'record') return '没异常'
  const level = detailEntry.value.record.reactionLevel || 'NONE'
  if (level === 'SEVERE') {
    const tags = detailEntry.value.record.reactionTags || []
    return tags.length > 0 ? `过敏/严重反应（${tags.join('、')}）` : '过敏/严重反应'
  }
  if (level === 'MILD') return '有点蔫/微肿'
  return '没异常'
})

const detailAntigenSummary = computed(() => {
  if (!detailEntry.value || detailEntry.value.type !== 'test') return ''
  const d = detailEntry.value.test.antigenDetails
  if (!d || typeof d !== 'object') return ''
  const parts: string[] = []
  for (const [key, label] of [
    ['cdv', '犬瘟'],
    ['cpv', '细小'],
    ['cav', '腺病毒'],
  ] as const) {
    const item = d[key]
    if (!item || (!item.value && !item.result)) continue
    const res = item.result === 'PASS' ? '合格' : item.result === 'FAIL' ? '不合格' : ''
    parts.push(`${label}${res ? ` ${res}` : ''}${item.value ? ` ${item.value}` : ''}`)
  }
  return parts.join(' · ')
})

const detailAntibodyValue = computed(() => {
  if (!detailEntry.value || detailEntry.value.type !== 'test') return ''
  const val = String(detailEntry.value.test.value ?? '').trim()
  const unit = String(detailEntry.value.test.unit ?? '').trim()
  if (!val) return ''
  return unit ? `${val} ${unit}` : val
})

const detailAttachments = computed<string[]>(() => {
  if (!detailEntry.value) return []
  const raw =
    detailEntry.value.type === 'test'
      ? detailEntry.value.test.attachments
      : detailEntry.value.record.attachments
  return (Array.isArray(raw) ? raw : []).map(String).filter(Boolean)
})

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

function previewDetailPhotos(index: number) {
  const urls = detailAttachments.value
  if (urls.length === 0) return
  uni.previewImage({ urls, current: urls[index] || urls[0] })
}

function onRemoveAttachment(
  kind: 'record' | 'test',
  item: { url: string; ownerIds: string[] },
) {
  emit('remove-attachment', { kind, ownerIds: [...item.ownerIds], url: item.url })
}

function entryTitle(entry: VaccineTimelineEntry): string {
  if (entry.type === 'test') return antibodyEntryShortTitle(entry.test)
  return entry.record.vaccineName
}

function entryBadge(entry: VaccineTimelineEntry): { label: string; tone: string } {
  if (entry.type === 'test') {
    if (entry.test.coreOutcome === 'PARTIAL_OR_UNKNOWN') {
      return { label: '不替代核心', tone: 'amber' }
    }
    const res = antibodyResultBadge(entry.test.result)
    if (res.tone === 'pass') return { label: res.label, tone: 'green' }
    if (res.tone === 'fail') return { label: res.label, tone: 'red' }
    return { label: res.label, tone: 'amber' }
  }
  if (entry.record.reactionLevel === 'SEVERE') {
    return { label: '打完曾过敏', tone: 'red' }
  }
  const tag = recordShortTag(entry.record)
  if (!tag) return { label: '', tone: 'green' }
  if (tag === '狂犬疫苗') return { label: tag, tone: 'brown' }
  if (tag === '钩端疫苗') return { label: tag, tone: 'blue' }
  return { label: tag, tone: 'green' }
}

function entryAttachmentCount(entry: VaccineTimelineEntry): number {
  const raw = entry.type === 'test' ? entry.test.attachments : entry.record.attachments
  return Array.isArray(raw) ? raw.filter(Boolean).length : 0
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
    return nextReview ? `建议 ${formatFullDate(nextReview)} 复查` : ''
  }
  return String(entry.record.notes || '')
}

function isPending(entry: VaccineTimelineEntry): boolean {
  return entry.type === 'record' && entry.record.productVerified === false
}

function toggleExpanded() {
  expanded.value = !expanded.value
}

function openDetail(entry: VaccineTimelineEntry) {
  detailEntryId.value = entry.id
}

function closeDetail() {
  detailEntryId.value = ''
}

function onEditFromDetail() {
  const target = detailEntry.value
  if (!target) return
  detailEntryId.value = ''
  if (target.type === 'test') {
    emit('edit-test', target.test)
    return
  }
  emit('edit-record', target.record)
}

function onVerifyFromDetail() {
  const target = detailEntry.value
  if (!target || target.type !== 'record') return
  detailEntryId.value = ''
  emit('verify-record', target.record)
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
  align-items: baseline;
  gap: 12rpx;
  margin: 4rpx 4rpx 12rpx;
}

.vk-records__title {
  font-size: $vk-font-section;
  font-weight: 800;
  color: $vk-record-title;
}

.vk-records__meta {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-records__album {
  margin-left: auto;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-brand;
}

.vk-records__card {
  background: $vk-card-bg;
  border: 1px solid $vk-record-border;
  border-radius: $vk-card-radius;
  overflow: hidden;
  box-shadow: 0 6rpx 22rpx $vk-card-shadow;
}

.vk-records__empty {
  display: block;
  font-size: $vk-font-body;
  color: $vk-text-faint;
  padding: 26rpx 24rpx;
  line-height: 1.55;
}

.vk-records__row {
  padding: 20rpx 24rpx;
  border-top: 1px solid $vk-line-soft;
}

.vk-records__row--first {
  border-top: none;
}

.vk-records__row--warn {
  background: $vk-care-bg;
}

.vk-records__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.vk-records__left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
  min-width: 0;
  flex: 1;
}

.vk-records__name {
  font-size: $vk-font-body;
  font-weight: 700;
  color: $vk-text;
}

.vk-records__tag {
  @include vk-badge($vk-due-bg, $vk-due-fg);
  padding: 2rpx 12rpx;
}

.vk-records__tag--green {
  background: $vk-due-bg;
  color: $vk-due-fg;
}

.vk-records__tag--brown {
  background: $vk-rabies-bg;
  color: $vk-rabies-fg;
}

.vk-records__tag--blue {
  background: $vk-blue-bg;
  color: $vk-blue-fg;
}

.vk-records__tag--amber {
  background: $vk-check-bg;
  color: $vk-check-fg;
}

.vk-records__tag--red {
  background: $vk-over-bg;
  color: $vk-over-fg;
}

.vk-records__check {
  @include vk-badge($vk-check-bg, $vk-check-fg);
  padding: 2rpx 12rpx;
}

.vk-records__date {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
  white-space: nowrap;
}

.vk-records__sub {
  margin-top: 8rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.vk-records__note {
  flex: 1;
  min-width: 0;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  line-height: 1.45;
}

.vk-records__warn {
  color: $vk-warning;
}

.vk-records__attach {
  flex-shrink: 0;
  font-size: $vk-font-badge;
  color: $vk-attach-chip-fg;
  background: $vk-attach-chip-bg;
  padding: 3rpx 12rpx;
  border-radius: 10rpx;
  white-space: nowrap;
}

.vk-records__more {
  text-align: center;
  padding: 18rpx 0;
  border-top: 1px solid $vk-line-soft;
  background: $vk-card-footer-bg;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
}

/* ── 底部遮罩与只读详情抽屉 ──────────────────────────────────────────────── */
.vk-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 940;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-detail-sheet,
.vk-attach-sheet {
  width: 100%;
  max-height: 82vh;
  background: $vk-card-bg;
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}

.vk-detail-sheet__head,
.vk-attach-sheet__head {
  display: flex;
  align-items: center;
  margin-bottom: 18rpx;
}

.vk-detail-sheet__title,
.vk-attach-sheet__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-detail-sheet__head-acts {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.vk-detail-sheet__edit {
  font-size: $vk-font-body;
  font-weight: 700;
  color: $vk-brand;
}

.vk-detail-sheet__close,
.vk-attach-sheet__close {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-detail-sheet__head-acts .vk-detail-sheet__close {
  margin-left: 0;
}

.vk-detail-sheet__scroll,
.vk-attach-sheet__scroll {
  max-height: 60vh;
}

.vk-detail__hero {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-bottom: 18rpx;
}

.vk-detail__name {
  font-size: $vk-font-hero;
  font-weight: 800;
  color: $vk-text;
}

.vk-detail__alert {
  margin-bottom: 16rpx;
  padding: 16rpx 18rpx;
  border-radius: 18rpx;
  border: 1px solid $vk-amber-border;
  background: $vk-amber-bg;
}

.vk-detail__alert--danger {
  border-color: $vk-next-warn-border;
  background: $vk-over-bg;
}

.vk-detail__alert-title {
  display: block;
  font-size: $vk-font-sub;
  font-weight: 700;
  color: $vk-amber-fg;
  line-height: 1.45;
}

.vk-detail__alert--danger .vk-detail__alert-title {
  color: $vk-danger;
}

.vk-detail__alert-sub {
  display: block;
  margin-top: 6rpx;
  font-size: $vk-font-badge;
  color: $vk-text-body;
  line-height: 1.5;
}

.vk-detail__fields {
  border-radius: 20rpx;
  background: $vk-page-bg;
  padding: 8rpx 20rpx;
  margin-bottom: 18rpx;
}

.vk-detail__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20rpx;
  padding: 16rpx 0;
  border-top: 1px solid $vk-line;
}

.vk-detail__row:first-child {
  border-top: none;
}

.vk-detail__label {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-detail__val {
  flex: 1;
  text-align: right;
  font-size: $vk-font-body;
  color: $vk-text;
  line-height: 1.45;
}

.vk-detail__val--danger {
  color: $vk-danger;
  font-weight: 700;
}

.vk-detail__photos {
  margin-bottom: 12rpx;
}

.vk-detail__photos-label {
  display: block;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
  margin-bottom: 12rpx;
}

.vk-detail__photo-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.vk-detail__photo {
  width: 196rpx;
  height: 196rpx;
  border-radius: 18rpx;
  background: $vk-page-bg;
  border: 1px solid $vk-card-border;
}

.vk-detail-sheet__acts {
  display: flex;
  gap: 16rpx;
  margin-top: 20rpx;
}

.vk-detail-sheet__btn {
  flex: 1;
  text-align: center;
  height: 76rpx;
  line-height: 76rpx;
  border-radius: 20rpx;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-detail-sheet__btn--ghost {
  background: $vk-ghost-bg;
  color: $vk-ghost-fg;
}

.vk-detail-sheet__btn--primary {
  background: $vk-brand;
  color: $vk-white;
}

/* ── 原件相册网格 ──────────────────────────────────────────────────────── */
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
