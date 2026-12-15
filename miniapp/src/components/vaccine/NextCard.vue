<template>
  <!-- ══ 下一针 · 降密 3 层轻盈主卡（2026-12-14 全选 A 方案）══════════════════
       1. 状态头：倒计时胶囊 + 层级标（必打/按风险选打）+ 右上角轻「设置提醒 ›」
       2. 核心主体：精简短标题 + 去重防病与窗口副行 + 最多 1 行轻提示（合打或补录）
       3. 行动底栏：左「查看说明与常见苗 ›」（+ 满20周「先测抗体 ›」），右「记录这一针」
       详情与提醒均以底部抽屉承接，主卡高度永远稳定、不再原地撑爆。 -->
  <view class="vk-next" :class="`vk-next--${tone}`">
    <view class="vk-next__head">
      <view class="vk-next__badges">
        <text class="vk-next__badge" :class="`vk-next__badge--${tone}`">{{ badgeLabel }}</text>
        <text
          v-if="next"
          class="vk-next__layer"
          :class="{ 'vk-next__layer--suggest': next.layer === 'SUGGEST' }"
        >{{ layerText }}</text>
      </view>
      <view
        v-if="next"
        class="vk-next__remind"
        :class="{ 'vk-next__remind--on': reminderQuota > 0 }"
        @tap="openRemindSheet"
      >
        <text class="vk-next__remind-text">
          {{ reminderQuota > 0 ? '🔔 提醒已开 ›' : '🔔 设置提醒 ›' }}
        </text>
      </view>
    </view>

    <template v-if="next">
      <text class="vk-next__what">{{ shortTitle }}</text>
      <text class="vk-next__when">{{ subtitleText }}</text>

      <!-- 条件轻提示：抗体不合格原因永远优先露面，不被合打提示盖掉 -->
      <view
        v-if="next.titerFail"
        class="vk-next__tip vk-next__tip--warn"
        @tap="next.combo ? onRecordCombo() : onRecord()"
      >
        <text class="vk-next__tip-text">{{ titerFailTipText }}</text>
      </view>
      <view
        v-else-if="showBackfillPrompt"
        class="vk-next__tip vk-next__tip--amber"
        @tap="onBackfill"
      >
        <text class="vk-next__tip-text">以前打过？点此拍照导入或补记老针 ›</text>
      </view>
      <view
        v-else-if="next.combo"
        class="vk-next__tip vk-next__tip--green"
        @tap="onRecordCombo"
      >
        <text class="vk-next__tip-text">
          💡 可选{{ comboShortProducts || '八联' }}，与{{ next.combo.withLabel }}一针合打省一趟 ›
        </text>
      </view>
      <text v-else-if="shortHint" class="vk-next__hint">{{ shortHint }}</text>

      <!-- 行动底栏 -->
      <view class="vk-next__foot">
        <view class="vk-next__links">
          <text class="vk-next__link" @tap="openDetailSheet">
            {{ next.titer ? '查看复查说明 ›' : '查看说明与常见苗 ›' }}
          </text>
          <text v-if="canTiter" class="vk-next__link vk-next__link--titer" @tap="openTiterGuide">
            先测抗体 ›
          </text>
          <text v-else-if="next.titer" class="vk-next__link vk-next__link--titer" @tap="onRecord">
            直接补打一针 ›
          </text>
        </view>
        <text v-if="next.titer" class="vk-next__cta" @tap="onGoAntibody">记复查报告</text>
        <text v-else class="vk-next__cta" @tap="onRecord">记录这一针</text>
      </view>
    </template>

    <template v-else>
      <text class="vk-next__what">暂无需要接种的项目</text>
      <text class="vk-next__when">{{ idleText }}</text>
    </template>

    <!-- ── 统一「疫苗提醒抽屉」（手机日历 + 微信到期提醒）────────────────── -->
    <view v-if="remindSheetOpen && next" class="vk-sheet-mask" @tap="closeRemindSheet">
      <view class="vk-sheet" @tap.stop>
        <view class="vk-sheet__head">
          <text class="vk-sheet__title">设置疫苗到期提醒</text>
          <text class="vk-sheet__close" @tap="closeRemindSheet">关闭</text>
        </view>
        <text class="vk-sheet__sub">
          为「{{ shortTitle }}」加上双重提醒，到了接种窗口不错过。
        </text>

        <view class="vk-remind-list">
          <view class="vk-remind-item" @tap="onSubscribeFromSheet">
            <view class="vk-remind-item__body">
              <view class="vk-remind-item__title-row">
                <text class="vk-remind-item__title">🔔 微信到期提醒</text>
                <text
                  v-if="reminderQuota > 0"
                  class="vk-remind-item__tag vk-remind-item__tag--on"
                >已开启</text>
              </view>
              <text class="vk-remind-item__desc">
                {{
                  reminderQuota > 0
                    ? `当前剩余 ${reminderQuota} 次提醒额度，点此可继续追加。`
                    : '到期前 7 天、当天及逾期时通过微信服务通知提醒您。'
                }}
              </text>
            </view>
            <text class="vk-remind-item__act">
              {{ reminderQuota > 0 ? '追加 ›' : '开启 ›' }}
            </text>
          </view>

          <view class="vk-remind-item" @tap="onAddCalendarFromSheet">
            <view class="vk-remind-item__body">
              <text class="vk-remind-item__title">📅 加进手机日历</text>
              <text class="vk-remind-item__desc">
                写入手机日程表，不打开微信也会准点弹闹钟提醒。
              </text>
            </view>
            <text class="vk-remind-item__act">添加 ›</text>
          </view>
        </view>
      </view>
    </view>

    <!-- ── 本针详情与安排抽屉（常见产品 / 依据 / 合打 / 忽略）──────────────── -->
    <view v-if="detailSheetOpen && next" class="vk-sheet-mask" @tap="closeDetailSheet">
      <view class="vk-sheet" @tap.stop>
        <view class="vk-sheet__head">
          <text class="vk-sheet__title">{{ fullTitle }}</text>
          <text class="vk-sheet__close" @tap="closeDetailSheet">关闭</text>
        </view>
        <scroll-view class="vk-sheet__scroll" scroll-y>
          <view class="vk-detail-meta">
            <text class="vk-next__badge" :class="`vk-next__badge--${tone}`">{{ badgeLabel }}</text>
            <text class="vk-detail-meta__when">{{ fullWhenText }}</text>
          </view>

          <view v-if="productText" class="vk-detail-block">
            <text class="vk-detail-block__label">常见产品</text>
            <text class="vk-detail-block__text">{{ productText }}</text>
          </view>

          <view v-if="basisText" class="vk-detail-block">
            <text class="vk-detail-block__label">接种依据</text>
            <text class="vk-detail-block__text">{{ basisText }}</text>
          </view>

          <view v-if="next.combo" class="vk-detail-combo">
            <text class="vk-detail-combo__title">
              省一趟医院：可和{{ next.combo.withLabel }}一针合打
            </text>
            <text v-if="next.combo.hint" class="vk-detail-combo__text">{{ next.combo.hint }}</text>
            <text v-if="comboWindowText" class="vk-detail-combo__sub">
              接种窗口 {{ comboWindowText }}
            </text>
            <text v-if="comboProductText" class="vk-detail-combo__sub">
              常见合打产品：{{ comboProductText }}
            </text>
            <text class="vk-detail-combo__btn" @tap="onRecordComboFromSheet">记一针合打</text>
          </view>
          <view v-if="next.titer" class="vk-detail-alt" @tap="onRecordFromSheet">
            <text class="vk-detail-alt__text">若这次不复查抗体，也可直接补打核心一针 ›</text>
          </view>
        </scroll-view>

        <view class="vk-sheet__acts">
          <text class="vk-sheet__btn vk-sheet__btn--ghost" @tap="onIgnoreFromSheet">
            暂不打 / 忽略
          </text>
          <text
            v-if="next.titer"
            class="vk-sheet__btn vk-sheet__btn--primary"
            @tap="onGoAntibodyFromSheet"
          >
            记复查报告
          </text>
          <text
            v-else
            class="vk-sheet__btn vk-sheet__btn--primary"
            @tap="onRecordFromSheet"
          >
            记录这一针
          </text>
        </view>
      </view>
    </view>

    <!-- ── 先测抗体 3 句大白话说明抽屉 ────────────────────────────────────── -->
    <view v-if="titerGuideOpen" class="vk-sheet-mask" @tap="closeTiterGuide">
      <view class="vk-sheet" @tap.stop>
        <view class="vk-sheet__head">
          <text class="vk-sheet__title">什么时候可以「先测抗体」？</text>
          <text class="vk-sheet__close" @tap="closeTiterGuide">关闭</text>
        </view>
        <view class="vk-titer-items">
          <view class="vk-titer-item">
            <text class="vk-titer-item__num">1</text>
            <text class="vk-titer-item__text">
              适合时机：狗狗满 20 周龄，且距离上一针核心疫苗已满 4 周，测出来的抗体才准。
            </text>
          </view>
          <view class="vk-titer-item">
            <text class="vk-titer-item__num">2</text>
            <text class="vk-titer-item__text">
              核心三项（犬瘟、细小、腺病毒）报告写合格的话，这次可以不用补打，1 年后再复查。
            </text>
          </view>
          <view class="vk-titer-item">
            <text class="vk-titer-item__num">3</text>
            <text class="vk-titer-item__text">
              狂犬疫苗不能靠测抗体替代，狂犬抗体检测只用于出行或出入境证明。
            </text>
          </view>
        </view>
        <view class="vk-sheet__acts">
          <text class="vk-sheet__btn vk-sheet__btn--ghost" @tap="closeTiterGuide">
            先了解了
          </text>
          <text class="vk-sheet__btn vk-sheet__btn--primary" @tap="onGoAntibody">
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
  stepHeroSubtitle,
  stepLayerLabel,
  stepPlanTitle,
  stepTitle,
  stepWhenText,
} from '../../domain/vaccine/status'
import { todayDateText } from '../../utils/date'

const props = withDefaults(defineProps<{
  /** 下一针；没有任何待办时是 null */
  next?: VaccineStep | null
  /** 狗狗当前周龄（≥20 周才给“测抗体”引导） */
  ageWeeks?: number
  /** 已忽略的项（仅用于空态说明） */
  ignoredItems?: VaccineIgnoredStep[]
  ignoredCount?: number
  /** 已有接种记录条数（0 记录成犬时给出温和琥珀补录态） */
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
  (event: 'record-combo', products: string[], step: VaccineStep | null): void
  (event: 'antibody', step: VaccineStep | null): void
  (event: 'ignore', step: VaccineStep): void
  (event: 'add-calendar', step: VaccineStep): void
  (event: 'subscribe'): void
  (event: 'backfill'): void
}>()

const detailSheetOpen = ref(false)
const remindSheetOpen = ref(false)
const titerGuideOpen = ref(false)

const today = computed(() => todayDateText())

/** 满 20 周龄且当前为核心可测抗体步骤（非抗体复查行本身）时显示温和引导 */
const canTiter = computed(
  () => Boolean(props.next?.titerable) && !props.next?.titer && (props.ageWeeks || 0) >= 20,
)

/** 0 记录成犬且被判逾期时，改为温和琥珀补录引导（抗体复查或抗体不合格绝不降级成待补录） */
const showBackfillPrompt = computed(
  () =>
    (props.recordsCount || 0) === 0 &&
    (props.ageWeeks || 0) >= 20 &&
    props.next?.status === 'OVERDUE' &&
    !props.next?.titer &&
    !props.next?.titerFail,
)

const titerFailTipText = computed(() => {
  const fail = props.next?.titerFail
  if (!fail) return ''
  const date = formatFullDate(fail.testedAt)
  const base = date ? `上次核心抗体检测不合格（${date}），建议补一针` : '上次核心抗体检测不合格，建议补一针'
  if (props.next?.combo) {
    return `${base} · 可与${props.next.combo.withLabel}一针合打 ›`
  }
  return base
})

const countdownPill = computed(() => stepCountdownText(props.next, today.value))

const badgeLabel = computed(() => {
  if (!props.next) return '暂无待办'
  if (showBackfillPrompt.value) return '待补录旧记录'
  return countdownPill.value || '下一针'
})

const layerText = computed(() =>
  props.next ? stepLayerLabel(props.next.layer) : '',
)

/**
 * 卡片情绪色带（全量采用白底轻描边，仅用顶部细色带与胶囊传递状态）：
 * - amber：0 记录成年犬待补录（温和暖琥珀）
 * - warn：真实已逾期（细珊瑚红边 + 红底白字紧迫胶囊）
 * - now / calm：当前可打或近期将打（品牌清翠绿边）
 * - soft：超过半年或暂无待办（柔和浅米绿安心卡）
 */
const tone = computed<'warn' | 'amber' | 'now' | 'soft'>(() => {
  const step = props.next
  if (!step) return 'soft'
  if (showBackfillPrompt.value) return 'amber'
  if (step.status === 'OVERDUE') return 'warn'
  if (step.status === 'DUE') return 'now'
  if (isStepCalmFar(step, today.value)) return 'soft'
  return 'now'
})

const shortTitle = computed(() => (props.next ? stepPlanTitle(props.next) : ''))
const fullTitle = computed(() => (props.next ? stepTitle(props.next) : ''))
const subtitleText = computed(() => stepHeroSubtitle(props.next))
const fullWhenText = computed(() => (props.next ? stepWhenText(props.next) : ''))

const shortHint = computed(() => {
  const step = props.next
  if (!step) return ''
  return String(step.hint || '').trim()
})

const idleText = computed(() => {
  const items = props.ignoredItems || []
  if (items.length > 0) {
    const names = items.map((item) => `${item.kindLabel}${item.label}`).join('、')
    return `有 ${props.ignoredCount || items.length} 项已忽略：${names}（可在下方时间表里恢复）`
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

function openRemindSheet() {
  remindSheetOpen.value = true
}

function closeRemindSheet() {
  remindSheetOpen.value = false
}

function openDetailSheet() {
  detailSheetOpen.value = true
}

function closeDetailSheet() {
  detailSheetOpen.value = false
}

function onRecord() {
  emit('record', props.next)
}

function onRecordFromSheet() {
  detailSheetOpen.value = false
  emit('record', props.next)
}

function onRecordCombo() {
  emit('record-combo', (props.next?.combo?.products || []).slice(), props.next || null)
}

function onRecordComboFromSheet() {
  detailSheetOpen.value = false
  onRecordCombo()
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

function onGoAntibodyFromSheet() {
  detailSheetOpen.value = false
  emit('antibody', props.next)
}

function onIgnoreFromSheet() {
  if (!props.next) return
  detailSheetOpen.value = false
  emit('ignore', props.next)
}

function onAddCalendarFromSheet() {
  if (!props.next) return
  remindSheetOpen.value = false
  emit('add-calendar', props.next)
}

function onSubscribeFromSheet() {
  remindSheetOpen.value = false
  emit('subscribe')
}

function onBackfill() {
  emit('backfill')
}
</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';

.vk-next {
  background: $vk-card-bg;
  border-radius: $vk-card-radius;
  border: 2rpx solid $vk-next-green-border;
  border-top: 7rpx solid $vk-next-green-strip;
  padding: 22rpx 24rpx 22rpx;
  color: $vk-text;
  box-shadow: 0 8rpx 28rpx $vk-next-green-shadow;
}

.vk-next--warn {
  border-color: $vk-next-warn-border;
  border-top-color: $vk-next-warn-strip;
  box-shadow: 0 8rpx 28rpx $vk-next-warn-shadow;
}

.vk-next--amber {
  border-color: $vk-next-amber-border;
  border-top-color: $vk-next-amber-strip;
  box-shadow: 0 8rpx 28rpx $vk-next-amber-shadow;
}

.vk-next--soft {
  background: $vk-next-soft-bg;
  border-color: $vk-next-soft-border;
  border-top-color: $vk-next-soft-strip;
  box-shadow: none;
}

.vk-next__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.vk-next__badges {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
  min-width: 0;
  flex: 1;
}

.vk-next__badge {
  display: inline-block;
  padding: 5rpx 16rpx;
  border-radius: $vk-chip-radius;
  font-size: $vk-font-badge;
  font-weight: 700;
  background: $vk-due-bg;
  color: $vk-due-fg;
}

.vk-next__badge--warn {
  background: $vk-over-solid-bg;
  color: $vk-over-solid-fg;
}

.vk-next__badge--amber {
  background: $vk-check-bg;
  color: $vk-check-fg;
}

.vk-next__badge--soft {
  background: $vk-next-soft-pill-bg;
  color: $vk-next-soft-text;
}

.vk-next__layer {
  @include vk-badge($vk-must-bg, $vk-must-fg);
  padding: 5rpx 14rpx;
}

.vk-next__layer--suggest {
  background: $vk-suggest-bg;
  color: $vk-suggest-fg;
}

.vk-next__remind {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  padding: 6rpx 16rpx;
  border-radius: $vk-chip-radius;
  background: $vk-remind-bg;
  border: 1px solid $vk-remind-border;
}

.vk-next__remind--on {
  background: $vk-remind-on-bg;
  border-color: $vk-remind-on-border;
}

.vk-next__remind-text {
  font-size: $vk-font-badge;
  font-weight: 600;
  color: $vk-remind-fg;
  white-space: nowrap;
}

.vk-next__remind--on .vk-next__remind-text {
  color: $vk-remind-on-fg;
}

.vk-next__what {
  display: block;
  font-size: $vk-font-hero;
  font-weight: 800;
  color: $vk-text;
  margin-top: 16rpx;
  line-height: 1.3;
}

.vk-next__when {
  display: block;
  font-size: $vk-font-sub;
  color: $vk-text-muted;
  margin-top: 8rpx;
  line-height: 1.45;
}

.vk-next__hint {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-faint;
  margin-top: 10rpx;
  line-height: 1.45;
}

.vk-next__tip {
  margin-top: 16rpx;
  padding: 12rpx 18rpx;
  border-radius: 16rpx;
  border: 1px solid $vk-tip-border;
  background: $vk-tip-bg;
}

.vk-next__tip--amber {
  background: $vk-amber-bg;
  border-color: $vk-amber-border;
}

.vk-next__tip--warn {
  background: $vk-over-bg;
  border-color: $vk-next-warn-border;
}

.vk-next__tip-text {
  display: block;
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-tip-fg;
  line-height: 1.4;
}

.vk-next__tip--amber .vk-next__tip-text {
  color: $vk-amber-fg;
}

.vk-next__tip--warn .vk-next__tip-text {
  color: $vk-over-fg;
}

.vk-next__foot {
  margin-top: 20rpx;
  padding-top: 18rpx;
  border-top: 1px solid $vk-line;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}

.vk-next__links {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 18rpx;
  min-width: 0;
  flex: 1;
}

.vk-next__link {
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-text-muted;
  white-space: nowrap;
}

.vk-next__link--titer {
  color: $vk-brand;
}

.vk-next__cta {
  flex-shrink: 0;
  height: 66rpx;
  line-height: 66rpx;
  padding: 0 30rpx;
  border-radius: 18rpx;
  background: $vk-brand;
  color: $vk-white;
  font-size: $vk-font-button;
  font-weight: 700;
  box-shadow: 0 6rpx 18rpx $vk-cta-shadow;
}

/* ── 底部统一抽屉（提醒 / 本针详情 / 先测抗体）──────────────────────────── */
.vk-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 950;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-sheet {
  width: 100%;
  max-height: 82vh;
  background: $vk-card-bg;
  color: $vk-text;
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}

.vk-sheet__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.vk-sheet__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
  flex: 1;
  min-width: 0;
}

.vk-sheet__close {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-sheet__sub {
  display: block;
  font-size: $vk-font-sub;
  color: $vk-text-muted;
  line-height: 1.5;
  margin-bottom: 20rpx;
}

.vk-sheet__scroll {
  max-height: 54vh;
}

.vk-remind-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.vk-remind-item {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 20rpx 22rpx;
  border-radius: 22rpx;
  background: $vk-card-footer-bg;
  border: 1px solid $vk-card-border;
}

.vk-remind-item__body {
  flex: 1;
  min-width: 0;
}

.vk-remind-item__title-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.vk-remind-item__title {
  font-size: $vk-font-title;
  font-weight: 700;
  color: $vk-text;
}

.vk-remind-item__tag {
  @include vk-badge($vk-due-bg, $vk-due-fg);
  padding: 2rpx 12rpx;
}

.vk-remind-item__desc {
  display: block;
  margin-top: 6rpx;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  line-height: 1.45;
}

.vk-remind-item__act {
  flex-shrink: 0;
  font-size: $vk-font-sub;
  font-weight: 700;
  color: $vk-brand;
}

.vk-detail-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 18rpx;
}

.vk-detail-meta__when {
  font-size: $vk-font-sub;
  color: $vk-text-muted;
}

.vk-detail-block {
  margin-bottom: 18rpx;
  padding: 16rpx 18rpx;
  border-radius: 18rpx;
  background: $vk-page-bg;
}

.vk-detail-block__label {
  display: block;
  font-size: $vk-font-badge;
  font-weight: 600;
  color: $vk-text-faint;
  margin-bottom: 6rpx;
}

.vk-detail-block__text {
  display: block;
  font-size: $vk-font-body;
  color: $vk-text-body;
  line-height: 1.55;
}

.vk-detail-combo {
  margin-bottom: 14rpx;
  padding: 18rpx 20rpx;
  border-radius: 20rpx;
  background: $vk-tip-bg;
  border: 1px solid $vk-tip-border;
}

.vk-detail-combo__title {
  display: block;
  font-size: $vk-font-title;
  font-weight: 700;
  color: $vk-tip-fg;
}

.vk-detail-combo__text {
  display: block;
  margin-top: 6rpx;
  font-size: $vk-font-sub;
  color: $vk-text-body;
  line-height: 1.5;
}

.vk-detail-combo__sub {
  display: block;
  margin-top: 6rpx;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
}

.vk-detail-combo__btn {
  display: inline-block;
  margin-top: 14rpx;
  padding: 10rpx 22rpx;
  border-radius: $vk-chip-radius;
  background: $vk-brand;
  color: $vk-white;
  font-size: $vk-font-badge;
  font-weight: 700;
}

.vk-detail-alt {
  margin-top: 6rpx;
  margin-bottom: 10rpx;
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: $vk-tip-bg;
  border: 1px solid $vk-tip-border;
}

.vk-detail-alt__text {
  font-size: $vk-font-sub;
  font-weight: 600;
  color: $vk-tip-fg;
}

.vk-titer-items {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.vk-titer-item {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
}

.vk-titer-item__num {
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

.vk-titer-item__text {
  flex: 1;
  font-size: $vk-font-body;
  line-height: 1.55;
  color: $vk-text-body;
}

.vk-sheet__acts {
  display: flex;
  gap: 16rpx;
  margin-top: 22rpx;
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
</style>
