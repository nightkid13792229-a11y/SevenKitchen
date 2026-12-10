<template>
  <!-- ══ 免疫计划 / 近期安排（2026-12-10 老板确认：首屏瘦身折叠远期 + 恢复针次 + 收纳已忽略管理）══ -->
  <view v-if="plan.length > 0 || ignoredCount > 0" class="vk-plan">
    <view class="vk-plan__head">
      <view class="vk-plan__bar" />
      <text class="vk-plan__title">近期安排</text>
      <text v-if="plan.length > 0" class="vk-plan__meta">共 {{ plan.length }} 项</text>
      <text
        v-if="ignoredCount > 0"
        class="vk-plan__ignored-link"
        @tap="ignoredSheetOpen = true"
      >已忽略 {{ ignoredCount }} 项 ›</text>
    </view>

    <view v-if="plan.length > 0" class="vk-plan__card">
      <text v-if="visibleSteps.length === 0" class="vk-plan__only-top">
        当前待办见上方卡片，其余安排可展开查看。
      </text>
      <view
        v-for="(step, index) in visibleSteps"
        :key="step.key"
        class="vk-plan__row"
        :class="{
          'vk-plan__row--now': step.key === nextKey,
          'vk-plan__row--far': step.status === 'UPCOMING',
          'vk-plan__row--first': index === 0,
        }"
        @tap="toggleRow(step.key)"
      >
        <view class="vk-plan__when">
          <text class="vk-plan__when-main">{{ windowText(step).main }}</text>
          <text v-if="windowText(step).sub" class="vk-plan__when-sub">{{ windowText(step).sub }}</text>
        </view>

        <view class="vk-plan__body">
          <view class="vk-plan__line">
            <view class="vk-plan__kind" :class="`vk-plan__kind--${kindTone(step.kind)}`" />
            <text class="vk-plan__step">{{ planTitle(step) }}</text>
            <text
              v-if="step.status !== 'DONE'"
              class="vk-plan__layer"
              :class="{ 'vk-plan__layer--suggest': step.layer === 'SUGGEST' }"
            >{{ layerLabel(step.layer) }}</text>
            <!-- 每一条未完成计划都能直接点「去记」 -->
            <text
              v-if="step.status !== 'DONE'"
              class="vk-plan__record"
              @tap.stop="onRecord(step)"
            >去记 ›</text>
            <text v-else class="vk-plan__more">{{ isOpen(step.key) ? '收起' : '详情 ›' }}</text>
          </view>

          <text
            v-if="rowNote(step).text"
            class="vk-plan__note"
            :class="{ 'vk-plan__note--over': rowNote(step).overdue }"
          >{{ rowNote(step).text }}</text>

          <!-- 展开详情：依据 + 常见产品 -->
          <view v-if="isOpen(step.key)" class="vk-plan__detail">
            <view v-if="step.basis" class="vk-plan__field">
              <text class="vk-plan__field-label">依据</text>
              <text class="vk-plan__field-text">{{ step.basis }}</text>
            </view>
            <view v-if="step.products && step.products.length > 0" class="vk-plan__field">
              <text class="vk-plan__field-label">常见产品</text>
              <text class="vk-plan__field-text">{{ step.products.join('、') }}</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 默认折叠远期与已完成步骤，释放首屏空间 -->
      <view
        v-if="hiddenCount > 0 && !showAll"
        class="vk-plan__expand"
        @tap="showAll = true"
      >
        <text>展开完整免疫时间表（其余 {{ hiddenCount }} 项）›</text>
      </view>
      <view
        v-else-if="showAll && canFold"
        class="vk-plan__expand"
        @tap="showAll = false"
      >
        <text>收起远期时间表</text>
      </view>

      <view v-if="rhythm" class="vk-plan__rhythm">
        <text>{{ rhythm }}</text>
      </view>
    </view>

    <!-- 已忽略项目管理抽屉（从首屏主卡迁至此处，随时可一键恢复） -->
    <view
      v-if="ignoredSheetOpen && ignoredItems.length > 0"
      class="vk-ign-mask"
      @tap="ignoredSheetOpen = false"
    >
      <view class="vk-ign-sheet" @tap.stop>
        <view class="vk-ign-sheet__head">
          <text class="vk-ign-sheet__title">已忽略的疫苗提醒（{{ ignoredCount }} 项）</text>
          <text class="vk-ign-sheet__close" @tap="ignoredSheetOpen = false">关闭</text>
        </view>
        <view class="vk-ign-sheet__list">
          <view
            v-for="item in ignoredItems"
            :key="item.key"
            class="vk-ign-sheet__row"
          >
            <view class="vk-ign-sheet__body">
              <text class="vk-ign-sheet__name">{{ item.kindLabel }}{{ item.label }}</text>
              <text v-if="ignoredReasonText(item)" class="vk-ign-sheet__reason">
                {{ ignoredReasonText(item) }}
              </text>
            </view>
            <text class="vk-ign-sheet__restore" @tap="onRestore(item.key)">恢复提醒</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type {
  VaccineIgnoredStep,
  VaccineKind,
  VaccineLayer,
  VaccineStep,
} from '../../domain/vaccine/types'
import {
  formatFullDate,
  ignoreReasonLabel,
  isStepNearWindow,
  stepKindTone,
  stepLayerLabel,
  stepPlanTitle,
  stepRowNote,
  stepWindowText,
} from '../../domain/vaccine/status'
import { todayDateText } from '../../utils/date'

const emit = defineEmits<{
  (event: 'record', step: VaccineStep): void
  (event: 'restore', key: string): void
}>()

const props = withDefaults(defineProps<{
  /** 免疫计划（后端已按时间从近到远排好） */
  plan?: VaccineStep[]
  /** 底部"之后的节奏"那一句 */
  rhythm?: string
  /** 哪一行是"现在"（后端给的"下一针"的 key；没有待办时是空串） */
  nextKey?: string
  /** 已忽略的项目（收纳在板块头部管理入口里） */
  ignoredItems?: VaccineIgnoredStep[]
  ignoredCount?: number
}>(), {
  plan: () => [],
  rhythm: '',
  nextKey: '',
  ignoredItems: () => [],
  ignoredCount: 0,
})

const plan = computed(() => props.plan || [])
const showAll = ref(false)
const openKey = ref('')
const ignoredSheetOpen = ref(false)
const today = computed(() => todayDateText())

/**
 * 首屏只保留「顶部下一针之外」的 60 天内近期安排（最多 3 条），避免与顶部卡片重复展示同一针；
 * 若其余全是远期/已完成，则展示最近 2 条；点展开查看完整免疫时间表（含当前针）。
 * 保持后端原有顺序，不做任何重排。
 */
const nearSteps = computed(() => {
  const all = plan.value
  const others = props.nextKey
    ? all.filter((step) => step.key !== props.nextKey)
    : all
  const near = others.filter((step) => isStepNearWindow(step, today.value, 60))
  if (near.length > 0) return near.slice(0, 3)
  return others.slice(0, 2)
})

const canFold = computed(() => plan.value.length > nearSteps.value.length)
const hiddenCount = computed(() => Math.max(0, plan.value.length - nearSteps.value.length))
const visibleSteps = computed(() => (showAll.value ? plan.value : nearSteps.value))

function onRecord(step: VaccineStep) {
  emit('record', step)
}

function onRestore(key: string) {
  emit('restore', key)
  if ((props.ignoredItems || []).length <= 1) {
    ignoredSheetOpen.value = false
  }
}

function ignoredReasonText(item: VaccineIgnoredStep): string {
  const reason = ignoreReasonLabel(item.reason)
  if (item.reason === 'NOT_NOW' && item.snoozeUntil) {
    return `${reason} · ${formatFullDate(item.snoozeUntil)} 再提醒`
  }
  return reason
}

function isOpen(key: string): boolean {
  return openKey.value === key
}

function toggleRow(key: string) {
  openKey.value = openKey.value === key ? '' : key
}

function windowText(step: VaccineStep) {
  return stepWindowText(step)
}

function planTitle(step: VaccineStep) {
  return stepPlanTitle(step)
}

function rowNote(step: VaccineStep) {
  return stepRowNote(step)
}

function kindTone(kind: VaccineKind) {
  return stepKindTone(kind)
}

function layerLabel(layer: VaccineLayer) {
  return stepLayerLabel(layer)
}
</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';

.vk-plan__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 0 4rpx 14rpx;
}

.vk-plan__bar {
  width: 8rpx;
  height: 28rpx;
  border-radius: 4rpx;
  background: $vk-brand;
}

.vk-plan__title {
  font-size: $vk-font-section;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-plan__meta {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-plan__ignored-link {
  margin-left: auto;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
}

.vk-plan__card {
  background: $vk-card-bg;
  border: 1px solid $vk-card-border;
  border-radius: $vk-card-radius;
  padding: 4rpx 24rpx 8rpx;
}

.vk-plan__only-top {
  display: block;
  padding: 18rpx 4rpx 8rpx;
  font-size: $vk-font-sub;
  color: $vk-text-muted;
}

.vk-plan__row--far .vk-plan__step {
  color: $vk-text-muted;
  font-weight: 600;
}

.vk-plan__row--far .vk-plan__when-main,
.vk-plan__row--far .vk-plan__when-sub {
  color: $vk-text-faint;
}

.vk-plan__record {
  flex: 0 0 auto;
  margin-left: auto;
  font-size: $vk-font-sub;
  font-weight: 700;
  color: $vk-brand;
}

.vk-plan__more {
  flex-shrink: 0;
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-plan__detail {
  margin-top: 10rpx;
  padding: 14rpx 16rpx;
  background: $vk-page-bg;
  border-radius: 16rpx;
}

.vk-plan__field + .vk-plan__field {
  margin-top: 10rpx;
}

.vk-plan__field-label {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-faint;
}

.vk-plan__field-text {
  display: block;
  margin-top: 2rpx;
  font-size: $vk-font-sub;
  color: $vk-text-body;
  line-height: 1.55;
}

.vk-plan__row {
  display: flex;
  align-items: flex-start;
  gap: 18rpx;
  padding: 16rpx 0;
  border-top: 1px solid $vk-line;
  position: relative;
}

.vk-plan__row--first {
  border-top: none;
}

.vk-plan__row--now::before {
  content: '';
  position: absolute;
  left: -24rpx;
  top: 18rpx;
  bottom: 18rpx;
  width: 6rpx;
  border-radius: 4rpx;
  background: $vk-brand;
}

.vk-plan__when {
  flex: 0 0 162rpx;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-ghost-fg;
  line-height: 1.4;
  padding-top: 2rpx;
}

.vk-plan__when-main {
  display: block;
}

.vk-plan__when-sub {
  display: block;
  font-weight: 400;
  font-size: $vk-font-badge;
  color: $vk-text-faint;
}

.vk-plan__body {
  flex: 1;
  min-width: 0;
}

.vk-plan__line {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}

.vk-plan__kind {
  display: inline-block;
  width: $vk-bar-width;
  height: $vk-bar-height;
  border-radius: 4rpx;
}

.vk-plan__kind--core {
  background: $vk-core;
}

.vk-plan__kind--rabies {
  background: $vk-rabies;
}

.vk-plan__kind--lepto {
  background: $vk-lepto;
}

.vk-plan__kind--plain {
  background: $vk-plain;
}

.vk-plan__step {
  font-size: $vk-font-title;
  font-weight: 700;
  color: $vk-text;
  line-height: 1.35;
}

.vk-plan__layer {
  @include vk-badge($vk-must-bg, $vk-must-fg);
  padding: 2rpx 12rpx;
}

.vk-plan__layer--suggest {
  background: $vk-suggest-bg;
  color: $vk-suggest-fg;
}

.vk-plan__note {
  display: block;
  font-size: $vk-font-sub;
  color: $vk-text-muted;
  margin-top: 6rpx;
  line-height: 1.5;
}

.vk-plan__note--over {
  color: $vk-danger;
}

.vk-plan__expand {
  text-align: center;
  padding: 16rpx 0;
  border-top: 1px solid $vk-line;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-brand;
}

.vk-plan__rhythm {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
  padding: 14rpx 0 10rpx;
  border-top: 1px solid $vk-line;
  line-height: 1.55;
}

/* ── 已忽略管理抽屉 ─────────────────────────────────────────────────────── */
.vk-ign-mask {
  position: fixed;
  inset: 0;
  z-index: 940;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-ign-sheet {
  width: 100%;
  background: $vk-card-bg;
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
}

.vk-ign-sheet__head {
  display: flex;
  align-items: center;
  margin-bottom: 16rpx;
}

.vk-ign-sheet__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-ign-sheet__close {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-ign-sheet__list {
  display: flex;
  flex-direction: column;
}

.vk-ign-sheet__row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 0;
  border-top: 1px solid $vk-line;
}

.vk-ign-sheet__body {
  flex: 1;
  min-width: 0;
}

.vk-ign-sheet__name {
  display: block;
  font-size: $vk-font-body;
  font-weight: 600;
  color: $vk-text;
}

.vk-ign-sheet__reason {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  margin-top: 4rpx;
}

.vk-ign-sheet__restore {
  flex-shrink: 0;
  padding: 8rpx 20rpx;
  border-radius: $vk-chip-radius;
  font-size: $vk-font-badge;
  font-weight: 600;
  background: $vk-due-bg;
  color: $vk-brand;
}
</style>
