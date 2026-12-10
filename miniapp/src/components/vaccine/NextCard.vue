<template>
  <!-- ══ 下一针（2026-12-10 疫苗专项瘦身与傻瓜式提醒升级）════════════════════ -->
  <view class="vk-next" :class="`vk-next--${tone}`">
    <view class="vk-next__eyebrow">
      <text class="vk-next__badge">{{ countdownPill || '下一针' }}</text>
      <text v-if="next" class="vk-next__toggle" @tap="toggleDetail">
        {{ expanded ? '收起详情' : '查看详情 ›' }}
      </text>
    </view>

    <template v-if="next">
      <text class="vk-next__what">{{ stepTitle(next) }}</text>
      <text class="vk-next__when">{{ stepWhenText(next) }}</text>
      <text v-if="hint && !expanded" class="vk-next__hint">{{ hint }}</text>

      <!-- 0 记录成犬温和补录引导（避免把没录入老本子当成一针没打） -->
      <view
        v-if="showBackfillPrompt && !expanded"
        class="vk-next__backfill"
        @tap="onBackfill"
      >
        <text class="vk-next__backfill-text">以前其实打过？拍照导入或补记老针 ›</text>
      </view>

      <!-- 两针合打直接外露在首屏卡片上，不再藏进详情 -->
      <view v-if="next.combo && !expanded" class="vk-next__combo-bar">
        <view class="vk-next__combo-bar-body">
          <text class="vk-next__combo-bar-title">
            省一趟医院：可和{{ next.combo.withLabel }}一针合打
          </text>
          <text v-if="comboShortProducts" class="vk-next__combo-bar-sub">
            常见如 {{ comboShortProducts }}
          </text>
        </view>
        <text class="vk-next__combo-bar-btn" @tap="onRecordCombo">一针合打</text>
      </view>

      <!-- 主动作区（收起态） -->
      <view v-if="!expanded" class="vk-next__acts">
        <text class="vk-next__btn vk-next__btn--solid" @tap="onRecord">记录这一针</text>
      </view>

      <!-- 傻瓜式提醒双保险：手机日历 + 微信到期提醒 -->
      <view v-if="!expanded" class="vk-next__remind-row">
        <text class="vk-next__remind-chip" @tap="onAddCalendar">📅 加进手机日历</text>
        <text class="vk-next__remind-chip" @tap="onSubscribe">
          {{ reminderQuota > 0 ? '🔔 微信提醒已开启' : '🔔 开启微信到期提醒' }}
        </text>
      </view>

      <!-- 满 20 周龄核心疫苗：温和引导链接替代并列大按钮，点开先看 3 句大白话说明 -->
      <view v-if="canTiter && !expanded" class="vk-next__titer-link" @tap="openTiterGuide">
        <text class="vk-next__titer-link-text">满 20 周龄可先测抗体，达标不用打 ›</text>
      </view>
    </template>

    <template v-else>
      <text class="vk-next__what">暂无需要接种的项目</text>
      <text class="vk-next__when">{{ idleText }}</text>
    </template>

    <!-- ── 详情（点开才出现：常见产品 / 依据 / 忽略 / 合打详情）──────── -->
    <view v-if="next && expanded" class="vk-next__detail">
      <view v-if="productText" class="vk-next__field">
        <text class="vk-next__field-label">常见产品</text>
        <text class="vk-next__field-text">{{ productText }}</text>
      </view>

      <view v-if="basisText" class="vk-next__field">
        <text class="vk-next__field-label">依据</text>
        <text class="vk-next__field-text">{{ basisText }}</text>
      </view>

      <view class="vk-next__detail-acts">
        <text class="vk-next__act vk-next__act--primary" @tap="onRecord">记录这一针</text>
        <text v-if="canTiter" class="vk-next__act vk-next__act--ghost" @tap="openTiterGuide">
          先测抗体
        </text>
      </view>
      <view class="vk-next__detail-acts">
        <text class="vk-next__act vk-next__act--ghost" @tap="onAddCalendar">加进手机日历</text>
        <text class="vk-next__act vk-next__act--ghost" @tap="onIgnore">忽略这一针</text>
      </view>

      <view v-if="next.combo" class="vk-next__combo">
        <text class="vk-next__combo-title">这一针可以和{{ next.combo.withLabel }}一起打</text>
        <text v-if="next.combo.hint" class="vk-next__combo-text">{{ next.combo.hint }}</text>
        <text class="vk-next__combo-when">接种窗口 {{ comboWindowText }}</text>
        <text v-if="comboProductText" class="vk-next__combo-label">常见产品</text>
        <text v-if="comboProductText" class="vk-next__combo-text">{{ comboProductText }}</text>
        <view class="vk-next__detail-acts">
          <text class="vk-next__act vk-next__act--primary" @tap="onRecordCombo">记一针合打</text>
        </view>
      </view>
    </view>

    <!-- ── 先测抗体 3 句大白话说明抽屉（老板 2026-12-10 决策 #5）──────── -->
    <view
      v-if="titerGuideOpen"
      class="vk-titer-mask"
      @tap="closeTiterGuide"
    >
      <view class="vk-titer-sheet" @tap.stop>
        <view class="vk-titer-sheet__head">
          <text class="vk-titer-sheet__title">什么时候可以「先测抗体」？</text>
          <text class="vk-titer-sheet__close" @tap="closeTiterGuide">关闭</text>
        </view>
        <view class="vk-titer-sheet__items">
          <view class="vk-titer-sheet__item">
            <text class="vk-titer-sheet__num">1</text>
            <text class="vk-titer-sheet__text">
              适合时机：狗狗满 20 周龄，且距离上一针核心疫苗已满 4 周，测出来的抗体才准。
            </text>
          </view>
          <view class="vk-titer-sheet__item">
            <text class="vk-titer-sheet__num">2</text>
            <text class="vk-titer-sheet__text">
              核心三项（犬瘟、细小、腺病毒）报告写合格的话，这次可以不用补打，1 年后再复查。
            </text>
          </view>
          <view class="vk-titer-sheet__item">
            <text class="vk-titer-sheet__num">3</text>
            <text class="vk-titer-sheet__text">
              狂犬疫苗不能靠测抗体替代，狂犬抗体检测只用于出行或出入境证明。
            </text>
          </view>
        </view>
        <view class="vk-titer-sheet__acts">
          <text class="vk-titer-sheet__btn vk-titer-sheet__btn--ghost" @tap="closeTiterGuide">
            先了解了
          </text>
          <text class="vk-titer-sheet__btn vk-titer-sheet__btn--primary" @tap="onGoAntibody">
            我已测完，去记报告
          </text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { VaccineIgnoredStep, VaccineStep } from '../../domain/vaccine/types'
import {
  formatFullDate,
  isStepCalmFar,
  stepCountdownText,
  stepTitle,
  stepWhenText,
} from '../../domain/vaccine/status'
import { todayDateText } from '../../utils/date'

const props = withDefaults(defineProps<{
  /** 下一针；没有任何待办时是 null */
  next?: VaccineStep | null
  /** 狗狗当前周龄（≥20 周才给“测抗体”引导） */
  ageWeeks?: number
  /** 已忽略的项（仅用于空态说明，管理入口已移到免疫计划区） */
  ignoredItems?: VaccineIgnoredStep[]
  ignoredCount?: number
  /** 已有接种记录条数（0 记录成犬时给出温和补录引导） */
  recordsCount?: number
  /** 当前微信订阅提醒剩余次数 */
  reminderQuota?: number
}>(), {
  next: null,
  ageWeeks: 0,
  ignoredItems: () => [],
  ignoredCount: 0,
  recordsCount: 0,
  reminderQuota: 0,
})

const emit = defineEmits<{
  (event: 'record', step: VaccineStep | null): void
  /** 组合那一针：带上 combo 的常见产品 */
  (event: 'record-combo', products: string[], step: VaccineStep | null): void
  (event: 'antibody', step: VaccineStep | null): void
  (event: 'ignore', step: VaccineStep): void
  (event: 'add-calendar', step: VaccineStep): void
  (event: 'subscribe'): void
  (event: 'backfill'): void
}>()

const expanded = ref(false)
const titerGuideOpen = ref(false)

const today = computed(() => todayDateText())

/** 满 20 周龄且当前为核心可测抗体步骤时显示温和引导 */
const canTiter = computed(
  () => Boolean(props.next?.titerable) && (props.ageWeeks || 0) >= 20,
)

const countdownPill = computed(() => stepCountdownText(props.next, today.value))

/** 0 记录成犬且被判逾期时，给出拍照补录入口 */
const showBackfillPrompt = computed(
  () =>
    (props.recordsCount || 0) === 0 &&
    (props.ageWeeks || 0) >= 20 &&
    props.next?.status === 'OVERDUE',
)

/**
 * 卡片情绪底色：
 * - warn：已过建议期（暖红警示）
 * - now：可打窗口内或近 6 个月内（品牌绿）
 * - soft：超过半年或暂无待办（柔和浅绿安心卡，降低视觉压力）
 */
const tone = computed(() => {
  const step = props.next
  if (!step) return 'soft'
  if (step.status === 'OVERDUE') return 'warn'
  if (step.status === 'DUE') return 'now'
  if (isStepCalmFar(step, today.value)) return 'soft'
  return 'calm'
})

const hint = computed(() => {
  const step = props.next
  if (!step) return ''
  return String(step.hint || '').trim()
})

const idleText = computed(() => {
  const items = props.ignoredItems || []
  if (items.length > 0) {
    const names = items.map((item) => `${item.kindLabel}${item.label}`).join('、')
    return `有 ${props.ignoredCount || items.length} 项已忽略：${names}（可在下方免疫计划右上角恢复）`
  }
  return '按现有记录没有要补的针，打过的都在下面的记录里。'
})

const productText = computed(() => {
  const products = props.next?.products || []
  return products.length > 0 ? `${products.join('、')} 等产品` : ''
})

const comboWindowText = computed(() => {
  const combo = props.next?.combo
  if (!combo) return ''
  const start = formatFullDate(combo.windowStart)
  const end = formatFullDate(combo.windowEnd)
  return end ? `${start} ~ ${end}` : start
})

const comboProductText = computed(() => (props.next?.combo?.products || []).join(' · '))
const comboShortProducts = computed(() => (props.next?.combo?.products || []).slice(0, 2).join('、'))

const basisText = computed(() => String(props.next?.basis || '').trim())

function onRecordCombo() {
  emit('record-combo', (props.next?.combo?.products || []).slice(), props.next || null)
}

function toggleDetail() {
  expanded.value = !expanded.value
}

function onRecord() {
  emit('record', props.next)
}

function openTiterGuide() {
  titerGuideOpen.value = true
}

function closeTiterGuide() {
  titerGuideOpen.value = false
}

function onGoAntibody() {
  titerGuideOpen.value = false
  emit('antibody', props.next)
}

function onIgnore() {
  if (!props.next) return
  emit('ignore', props.next)
}

function onAddCalendar() {
  if (!props.next) return
  emit('add-calendar', props.next)
}

function onSubscribe() {
  emit('subscribe')
}

function onBackfill() {
  emit('backfill')
}
</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';

.vk-next {
  border-radius: $vk-card-radius;
  padding: 24rpx;
  color: $vk-white;
  background: linear-gradient(135deg, $vk-next-from, $vk-next-to);
  box-shadow: 0 8rpx 28rpx rgba(15, 123, 73, 0.16);
}

.vk-next--warn {
  background: linear-gradient(135deg, $vk-next-warn-from, $vk-next-warn-to);
  box-shadow: 0 8rpx 28rpx rgba(168, 64, 47, 0.18);
}

.vk-next--calm {
  background: linear-gradient(135deg, $vk-next-calm-from, $vk-next-calm-to);
  box-shadow: none;
}

.vk-next--soft {
  background: $vk-next-soft-bg;
  border: 1px solid $vk-next-soft-border;
  color: $vk-next-soft-text;
  box-shadow: none;
}

.vk-next__eyebrow {
  display: flex;
  align-items: center;
  gap: 12rpx;
  font-size: $vk-font-sub;
}

.vk-next__badge {
  display: inline-block;
  padding: 4rpx 14rpx;
  border-radius: $vk-chip-radius;
  font-size: $vk-font-badge;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.2);
}

.vk-next--soft .vk-next__badge {
  background: $vk-next-soft-pill-bg;
  color: $vk-next-soft-text;
}

.vk-next__toggle {
  margin-left: auto;
  font-weight: 600;
  opacity: 0.9;
}

.vk-next__what {
  display: block;
  font-size: $vk-font-hero;
  font-weight: 700;
  margin: 12rpx 0 6rpx;
}

.vk-next__when {
  display: block;
  font-size: $vk-font-body;
  line-height: 1.5;
  opacity: 0.95;
}

.vk-next--soft .vk-next__when {
  color: $vk-next-soft-sub;
}

.vk-next__hint {
  display: block;
  font-size: $vk-font-sub;
  opacity: 0.88;
  margin-top: 6rpx;
  line-height: 1.5;
}

.vk-next__backfill {
  margin-top: 14rpx;
  padding: 12rpx 16rpx;
  border-radius: 16rpx;
  background: rgba(255, 255, 255, 0.16);
}

.vk-next__backfill-text {
  font-size: $vk-font-sub;
  font-weight: 600;
}

.vk-next__combo-bar {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-top: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 18rpx;
  background: rgba(255, 255, 255, 0.16);
  border: 1px solid rgba(255, 255, 255, 0.28);
}

.vk-next--soft .vk-next__combo-bar {
  background: $vk-white;
  border-color: $vk-next-soft-border;
}

.vk-next__combo-bar-body {
  flex: 1;
  min-width: 0;
}

.vk-next__combo-bar-title {
  display: block;
  font-size: $vk-font-sub;
  font-weight: 700;
}

.vk-next__combo-bar-sub {
  display: block;
  font-size: $vk-font-badge;
  opacity: 0.85;
  margin-top: 2rpx;
}

.vk-next__combo-bar-btn {
  flex-shrink: 0;
  padding: 8rpx 16rpx;
  border-radius: $vk-chip-radius;
  font-size: $vk-font-badge;
  font-weight: 700;
  background: $vk-white;
  color: $vk-brand-deep;
}

.vk-next--soft .vk-next__combo-bar-btn {
  background: $vk-brand;
  color: $vk-white;
}

.vk-next__acts {
  display: flex;
  gap: 16rpx;
  margin-top: 18rpx;
}

.vk-next__btn {
  flex: 1;
  text-align: center;
  line-height: 70rpx;
  height: 70rpx;
  border-radius: 18rpx;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-next__btn--solid {
  background: $vk-white;
  color: $vk-brand-deep;
}

.vk-next--soft .vk-next__btn--solid {
  background: $vk-brand;
  color: $vk-white;
}

.vk-next__remind-row {
  display: flex;
  gap: 12rpx;
  margin-top: 12rpx;
}

.vk-next__remind-chip {
  flex: 1;
  text-align: center;
  line-height: 58rpx;
  height: 58rpx;
  border-radius: 14rpx;
  font-size: $vk-font-badge;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.25);
}

.vk-next--soft .vk-next__remind-chip {
  background: $vk-white;
  border-color: $vk-next-soft-border;
  color: $vk-next-soft-text;
}

.vk-next__titer-link {
  margin-top: 14rpx;
  text-align: center;
}

.vk-next__titer-link-text {
  font-size: $vk-font-badge;
  opacity: 0.9;
  text-decoration: underline;
}

.vk-next__detail {
  margin-top: 20rpx;
  padding-top: 18rpx;
  border-top: 1px solid rgba(255, 255, 255, 0.28);
}

.vk-next--soft .vk-next__detail {
  border-top-color: $vk-next-soft-border;
}

.vk-next__field {
  margin-bottom: 16rpx;
}

.vk-next__field-label {
  display: block;
  font-size: $vk-font-sub;
  opacity: 0.8;
  margin-bottom: 6rpx;
}

.vk-next__field-text {
  display: block;
  font-size: $vk-font-body;
  line-height: 1.55;
}

.vk-next__detail-acts {
  display: flex;
  gap: 14rpx;
  margin-top: 12rpx;
}

.vk-next__act {
  flex: 1;
  text-align: center;
  line-height: 66rpx;
  height: 66rpx;
  border-radius: 18rpx;
  font-size: $vk-font-button;
  font-weight: 600;
  border: 1px solid rgba(255, 255, 255, 0.55);
  color: $vk-white;
}

.vk-next--soft .vk-next__act {
  border-color: $vk-next-soft-border;
  color: $vk-next-soft-text;
  background: $vk-white;
}

.vk-next__act--primary {
  background: $vk-white;
  color: $vk-brand-deep;
  border-color: $vk-white;
}

.vk-next--soft .vk-next__act--primary {
  background: $vk-brand;
  color: $vk-white;
  border-color: $vk-brand;
}

.vk-next__act--ghost {
  background: rgba(255, 255, 255, 0.12);
}

.vk-next__combo {
  margin-top: 20rpx;
  border-radius: 20rpx;
  padding: 18rpx;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.36);
}

.vk-next--soft .vk-next__combo {
  background: $vk-white;
  border-color: $vk-next-soft-border;
}

.vk-next__combo-title {
  display: block;
  font-size: $vk-font-title;
  font-weight: 700;
}

.vk-next__combo-when {
  display: block;
  font-size: $vk-font-sub;
  margin-top: 8rpx;
}

.vk-next__combo-label {
  display: block;
  font-size: $vk-font-sub;
  opacity: 0.8;
  margin-top: 12rpx;
}

.vk-next__combo-text {
  display: block;
  font-size: $vk-font-body;
  line-height: 1.55;
  margin-top: 4rpx;
}

/* ── 先测抗体大白话引导抽屉 ─────────────────────────────────────────────── */
.vk-titer-mask {
  position: fixed;
  inset: 0;
  z-index: 950;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-titer-sheet {
  width: 100%;
  background: $vk-card-bg;
  color: $vk-text;
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
}

.vk-titer-sheet__head {
  display: flex;
  align-items: center;
  margin-bottom: 18rpx;
}

.vk-titer-sheet__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-titer-sheet__close {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-titer-sheet__items {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.vk-titer-sheet__item {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
}

.vk-titer-sheet__num {
  flex-shrink: 0;
  width: 38rpx;
  height: 38rpx;
  line-height: 38rpx;
  text-align: center;
  border-radius: 50%;
  background: $vk-due-bg;
  color: $vk-brand;
  font-size: $vk-font-badge;
  font-weight: 700;
  margin-top: 2rpx;
}

.vk-titer-sheet__text {
  flex: 1;
  font-size: $vk-font-body;
  line-height: 1.55;
  color: $vk-text-body;
}

.vk-titer-sheet__acts {
  display: flex;
  gap: 16rpx;
  margin-top: 26rpx;
}

.vk-titer-sheet__btn {
  flex: 1;
  text-align: center;
  height: 76rpx;
  line-height: 76rpx;
  border-radius: 20rpx;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-titer-sheet__btn--ghost {
  background: $vk-ghost-bg;
  color: $vk-ghost-fg;
}

.vk-titer-sheet__btn--primary {
  background: $vk-brand;
  color: $vk-white;
}
</style>
