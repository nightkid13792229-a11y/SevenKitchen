<template>
  <!-- ══ 免疫计划 / 近期安排（2026-12-14 降密轻态升级）═════════════════════════
       场景 A（成年犬仅顶部 1 项近期待办）：消灭空壳白卡，压缩成 1 行「完整免疫时间表」轻入口；
       场景 B（幼犬/多针近期待办）：清爽白卡展示其余 1~3 项近期安排，点任意行弹底部详情抽屉。 -->
  <view v-if="plan.length > 0 || ignoredCount > 0" class="vk-plan">
    <!-- 场景 A 收起态：无其余近期待办 → 直接压缩为单行轻入口 -->
    <view v-if="isCompressedBar" class="vk-plan-bar" @tap="openFullTimeline">
      <view class="vk-plan-bar__left">
        <text class="vk-plan-bar__title">完整免疫时间表</text>
        <text v-if="plan.length > 0" class="vk-plan-bar__count">共 {{ plan.length }} 项</text>
      </view>
      <view class="vk-plan-bar__right">
        <text
          v-if="ignoredCount > 0"
          class="vk-plan-bar__ign"
          @tap.stop="ignoredSheetOpen = true"
        >已忽略 {{ ignoredCount }} 项</text>
        <text v-if="plan.length > 0" class="vk-plan-bar__arrow">查看 ›</text>
      </view>
    </view>

    <!-- 场景 B（有其余近期待办）或已展开完整免疫时间表 -->
    <template v-else>
      <view class="vk-plan__head">
        <text class="vk-plan__title">{{ showAll ? '完整免疫时间表' : '近期还有安排' }}</text>
        <text v-if="plan.length > 0" class="vk-plan__meta">
          {{
            showAll
              ? `共 ${plan.length} 项`
              : allOtherNearSteps.length > otherNearSteps.length
                ? `近期共 ${allOtherNearSteps.length} 项（先看 ${otherNearSteps.length} 项）`
                : `其余 ${otherNearSteps.length} 项`
          }}
        </text>
        <text
          v-if="ignoredCount > 0"
          class="vk-plan__ignored-link"
          @tap="ignoredSheetOpen = true"
        >已忽略 {{ ignoredCount }} 项 ›</text>
      </view>

      <view v-if="plan.length > 0" class="vk-plan__card">
        <view
          v-for="(step, index) in visibleSteps"
          :key="step.key"
          class="vk-plan__row"
          :class="{
            'vk-plan__row--now': step.key === nextKey,
            'vk-plan__row--far': step.status === 'UPCOMING',
            'vk-plan__row--first': index === 0,
          }"
          @tap="openStepDetail(step)"
        >
          <view class="vk-plan__when">
            <text class="vk-plan__when-main">{{ windowText(step).main }}</text>
            <text v-if="windowText(step).sub" class="vk-plan__when-sub">{{ windowText(step).sub }}</text>
          </view>

          <view class="vk-plan__body">
            <view class="vk-plan__line">
              <view class="vk-plan__dot" :class="`vk-plan__dot--${kindTone(step.kind)}`" />
              <text class="vk-plan__step">{{ planTitle(step) }}</text>
              <text
                v-if="step.status !== 'DONE'"
                class="vk-plan__layer"
                :class="{ 'vk-plan__layer--suggest': step.layer === 'SUGGEST' }"
              >{{ layerLabel(step.layer) }}</text>
              <text
                v-if="step.status !== 'DONE' && step.titer"
                class="vk-plan__record"
                @tap.stop="onAntibody(step)"
              >去记 ›</text>
              <text
                v-else-if="step.status !== 'DONE'"
                class="vk-plan__record"
                @tap.stop="onRecord(step)"
              >去记 ›</text>
              <text v-else class="vk-plan__more">详情 ›</text>
            </view>

            <text
              v-if="compactNote(step).text"
              class="vk-plan__note"
              :class="{ 'vk-plan__note--over': compactNote(step).overdue }"
            >{{ compactNote(step).text }}</text>
          </view>
        </view>

        <view
          v-if="showAll && rhythm"
          class="vk-plan__rhythm"
        >
          <text>{{ rhythm }}</text>
        </view>

        <view
          v-if="!showAll && canFold"
          class="vk-plan__expand"
          @tap="showAll = true"
        >
          <text>查看完整免疫时间表（共 {{ plan.length }} 项）›</text>
        </view>
        <view
          v-else-if="showAll"
          class="vk-plan__expand"
          @tap="showAll = false"
        >
          <text>收起完整时间表</text>
        </view>
      </view>
    </template>

    <!-- ── 单条计划详情抽屉（替代行内撑开百字说明，浏览不跳动）────────────── -->
    <view v-if="detailStep" class="vk-sheet-mask" @tap="detailStep = null">
      <view class="vk-sheet" @tap.stop>
        <view class="vk-sheet__head">
          <text class="vk-sheet__title">{{ planTitle(detailStep) }}</text>
          <text class="vk-sheet__close" @tap="detailStep = null">关闭</text>
        </view>
        <view class="vk-step-meta">
          <text
            v-if="detailStep.status !== 'DONE'"
            class="vk-plan__layer"
            :class="{ 'vk-plan__layer--suggest': detailStep.layer === 'SUGGEST' }"
          >{{ layerLabel(detailStep.layer) }}</text>
          <text class="vk-step-meta__when">{{ fullWhen(detailStep) }}</text>
        </view>

        <scroll-view class="vk-sheet__scroll" scroll-y>
          <view v-if="detailStep.products && detailStep.products.length > 0" class="vk-step-field">
            <text class="vk-step-field__label">常见产品</text>
            <text class="vk-step-field__text">{{ detailStep.products.join('、') }}</text>
          </view>
          <view v-if="detailStep.basis" class="vk-step-field">
            <text class="vk-step-field__label">接种依据</text>
            <text class="vk-step-field__text">{{ detailStep.basis }}</text>
          </view>
          <view
            v-if="detailStep.titer && detailStep.status !== 'DONE'"
            class="vk-step-alt"
            @tap="onRecordFromDetail"
          >
            <text class="vk-step-alt__text">若这次不复查抗体，也可直接补打核心一针 ›</text>
          </view>
        </scroll-view>

        <view v-if="detailStep.status !== 'DONE'" class="vk-sheet__acts">
          <text class="vk-sheet__btn vk-sheet__btn--ghost" @tap="onIgnoreFromDetail">暂不打 / 忽略</text>
          <text
            v-if="detailStep.titer"
            class="vk-sheet__btn vk-sheet__btn--primary"
            @tap="onAntibodyFromDetail"
          >去记复查报告</text>
          <text
            v-else
            class="vk-sheet__btn vk-sheet__btn--primary"
            @tap="onRecordFromDetail"
          >去记录这一针</text>
        </view>
      </view>
    </view>

    <!-- ── 已忽略项目管理抽屉 ──────────────────────────────────────────────── -->
    <view
      v-if="ignoredSheetOpen && ignoredItems.length > 0"
      class="vk-sheet-mask"
      @tap="ignoredSheetOpen = false"
    >
      <view class="vk-sheet" @tap.stop>
        <view class="vk-sheet__head">
          <text class="vk-sheet__title">已忽略的疫苗提醒（{{ ignoredCount }} 项）</text>
          <text class="vk-sheet__close" @tap="ignoredSheetOpen = false">关闭</text>
        </view>
        <view class="vk-ign-list">
          <view
            v-for="item in ignoredItems"
            :key="item.key"
            class="vk-ign-row"
          >
            <view class="vk-ign-row__body">
              <text class="vk-ign-row__name">{{ item.kindLabel }}{{ item.label }}</text>
              <text v-if="ignoredReasonText(item)" class="vk-ign-row__reason">
                {{ ignoredReasonText(item) }}
              </text>
            </view>
            <text class="vk-ign-row__restore" @tap="onRestore(item.key)">恢复提醒</text>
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
  stepWhenText,
  stepWindowText,
} from '../../domain/vaccine/status'
import { todayDateText } from '../../utils/date'

const emit = defineEmits<{
  (event: 'record', step: VaccineStep): void
  (event: 'antibody', step: VaccineStep): void
  (event: 'ignore', step: VaccineStep): void
  (event: 'restore', key: string): void
}>()

const props = withDefaults(defineProps<{
  /** 免疫计划（后端已按时间从近到远排好） */
  plan?: VaccineStep[]
  /** 底部"之后的节奏"那一句（放入完整时间表内，不再占首屏高度） */
  rhythm?: string
  /** 后端给的"下一针"的 key；没有待办时是空串 */
  nextKey?: string
  /** 已忽略的项目（收纳在管理抽屉里） */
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
const detailStep = ref<VaccineStep | null>(null)
const ignoredSheetOpen = ref(false)
const today = computed(() => todayDateText())

/**
 * 顶部「下一针」之外、未来 60 天内真正还有的全部近期安排；
 * 首屏收起态最多展示前 3 条，表头如实显示总条数避免误导。
 */
const allOtherNearSteps = computed(() => {
  const all = plan.value
  const others = props.nextKey
    ? all.filter((step) => step.key !== props.nextKey)
    : all
  return others.filter((step) => isStepNearWindow(step, today.value, 60))
})

const otherNearSteps = computed(() => allOtherNearSteps.value.slice(0, 3))

const isCompressedBar = computed(() => !showAll.value && otherNearSteps.value.length === 0)
const canFold = computed(() => plan.value.length > otherNearSteps.value.length)
const visibleSteps = computed(() => (showAll.value ? plan.value : otherNearSteps.value))

function openFullTimeline() {
  if (plan.value.length > 0) {
    showAll.value = true
  } else if (props.ignoredCount > 0) {
    ignoredSheetOpen.value = true
  }
}

function openStepDetail(step: VaccineStep) {
  detailStep.value = step
}

function onRecord(step: VaccineStep) {
  emit('record', step)
}

function onAntibody(step: VaccineStep) {
  emit('antibody', step)
}

function onRecordFromDetail() {
  if (!detailStep.value) return
  const target = detailStep.value
  detailStep.value = null
  emit('record', target)
}

function onAntibodyFromDetail() {
  if (!detailStep.value) return
  const target = detailStep.value
  detailStep.value = null
  emit('antibody', target)
}

function onIgnoreFromDetail() {
  if (!detailStep.value) return
  const target = detailStep.value
  detailStep.value = null
  emit('ignore', target)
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

function windowText(step: VaccineStep) {
  return stepWindowText(step)
}

function fullWhen(step: VaccineStep) {
  return stepWhenText(step)
}

function planTitle(step: VaccineStep) {
  return stepPlanTitle(step)
}

/**
 * 去重行内小字：抗体替代与复查逾期说明必须完整保留；
 * 普通逾期项左侧时间列已写「尽快 / 已过」，收起态不再重复写第二遍红字。
 */
function compactNote(step: VaccineStep): { text: string; overdue: boolean } {
  const raw = stepRowNote(step)
  if (step.titer || step.titerFail) return raw
  if (step.status === 'OVERDUE' && !showAll.value) {
    return { text: '', overdue: false }
  }
  return raw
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

/* ── 场景 A：单行压缩轻入口（消灭空壳白卡）──────────────────────────────── */
.vk-plan-bar {
  background: $vk-card-bg;
  border: 1px solid $vk-card-border;
  border-radius: 24rpx;
  padding: 22rpx 24rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
  box-shadow: 0 4rpx 16rpx $vk-card-shadow;
}

.vk-plan-bar__left {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  min-width: 0;
}

.vk-plan-bar__title {
  font-size: $vk-font-body;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-plan-bar__count {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-plan-bar__right {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-shrink: 0;
}

.vk-plan-bar__ign {
  padding: 4rpx 14rpx;
  border-radius: $vk-chip-radius;
  background: $vk-neutral-pill-bg;
  color: $vk-neutral-pill-fg;
  font-size: $vk-font-badge;
  font-weight: 600;
}

.vk-plan-bar__arrow {
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
}

/* ── 场景 B / 展开完整时间表 ────────────────────────────────────────────── */
.vk-plan__head {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  margin: 4rpx 4rpx 12rpx;
}

.vk-plan__title {
  font-size: $vk-font-section;
  font-weight: 800;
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
  overflow: hidden;
  box-shadow: 0 6rpx 22rpx $vk-card-shadow;
}

.vk-plan__row {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
  padding: 20rpx 24rpx;
  border-top: 1px solid $vk-line;
  position: relative;
}

.vk-plan__row--first {
  border-top: none;
}

.vk-plan__row--now::before {
  content: '';
  position: absolute;
  left: 0;
  top: 20rpx;
  bottom: 20rpx;
  width: 6rpx;
  border-radius: 0 4rpx 4rpx 0;
  background: $vk-brand;
}

.vk-plan__row--far .vk-plan__step {
  color: $vk-text-muted;
  font-weight: 600;
}

.vk-plan__row--far .vk-plan__when-main,
.vk-plan__row--far .vk-plan__when-sub {
  color: $vk-text-faint;
}

.vk-plan__when {
  flex: 0 0 156rpx;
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

.vk-plan__dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  flex-shrink: 0;
}

.vk-plan__dot--core {
  background: $vk-core;
}

.vk-plan__dot--rabies {
  background: $vk-rabies;
}

.vk-plan__dot--lepto {
  background: $vk-lepto;
}

.vk-plan__dot--plain {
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

.vk-plan__note {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  margin-top: 6rpx;
  line-height: 1.45;
}

.vk-plan__note--over {
  color: $vk-danger;
}

.vk-plan__rhythm {
  font-size: $vk-font-badge;
  color: $vk-text-faint;
  padding: 16rpx 24rpx;
  border-top: 1px solid $vk-line;
  line-height: 1.5;
  background: $vk-card-footer-bg;
}

.vk-plan__expand {
  text-align: center;
  padding: 18rpx 0;
  border-top: 1px solid $vk-line;
  background: $vk-card-footer-bg;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
}

/* ── 底部通用抽屉（单条计划详情 & 已忽略管理）──────────────────────────── */
.vk-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 940;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-sheet {
  width: 100%;
  max-height: 80vh;
  background: $vk-card-bg;
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}

.vk-sheet__head {
  display: flex;
  align-items: center;
  margin-bottom: 14rpx;
}

.vk-sheet__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-sheet__close {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-sheet__scroll {
  max-height: 52vh;
}

.vk-step-meta {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.vk-step-meta__when {
  font-size: $vk-font-sub;
  color: $vk-text-muted;
}

.vk-step-field {
  margin-bottom: 16rpx;
  padding: 16rpx 18rpx;
  border-radius: 18rpx;
  background: $vk-page-bg;
}

.vk-step-field__label {
  display: block;
  font-size: $vk-font-badge;
  font-weight: 600;
  color: $vk-text-faint;
  margin-bottom: 6rpx;
}

.vk-step-field__text {
  display: block;
  font-size: $vk-font-body;
  color: $vk-text-body;
  line-height: 1.55;
}

.vk-step-alt {
  margin-bottom: 12rpx;
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: $vk-tip-bg;
  border: 1px solid $vk-tip-border;
}

.vk-step-alt__text {
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-tip-fg;
}

.vk-sheet__acts {
  display: flex;
  gap: 16rpx;
  margin-top: 20rpx;
}

.vk-sheet__btn {
  flex: 1;
  text-align: center;
  height: 76rpx;
  line-height: 76rpx;
  border-radius: 20rpx;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-sheet__btn--ghost {
  background: $vk-ghost-bg;
  color: $vk-ghost-fg;
}

.vk-sheet__btn--primary {
  background: $vk-brand;
  color: $vk-white;
}

.vk-ign-list {
  display: flex;
  flex-direction: column;
}

.vk-ign-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 0;
  border-top: 1px solid $vk-line;
}

.vk-ign-row__body {
  flex: 1;
  min-width: 0;
}

.vk-ign-row__name {
  display: block;
  font-size: $vk-font-body;
  font-weight: 600;
  color: $vk-text;
}

.vk-ign-row__reason {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  margin-top: 4rpx;
}

.vk-ign-row__restore {
  flex-shrink: 0;
  padding: 8rpx 20rpx;
  border-radius: $vk-chip-radius;
  font-size: $vk-font-badge;
  font-weight: 600;
  background: $vk-due-bg;
  color: $vk-brand;
}
</style>
