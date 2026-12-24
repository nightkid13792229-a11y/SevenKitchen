<template>
  <!-- 忽略时问一句原因（需求 R5 / 原型 J 屏）。
       ⚠️ 2026-10-30（F5/#2）：两个选项**行为已经不同**——
          NOT_NOW 只把这一类推迟 30 天，30 天后重新提醒；
          STOPPED 才是长期停（随时可恢复）。
          文案必须把这个区别说清楚，不能再写"行为一致"。 -->
  <view v-if="visible" class="vk-ignore">
    <view class="vk-ignore__mask" @tap="onCancel" />
    <view class="vk-ignore__sheet">
      <text class="vk-ignore__title">这一类怎么安排？</text>
      <view
        v-for="option in REASON_OPTIONS"
        :key="option.value"
        class="vk-ignore__opt"
        @tap="pick(option.value)"
      >
        <view class="vk-ignore__dot" :class="{ 'vk-ignore__dot--on': reason === option.value }" />
        <text class="vk-ignore__name">{{ option.label }}</text>
        <text class="vk-ignore__hint">{{ option.hint }}</text>
      </view>
      <view v-if="stoppedRiskText" class="vk-ignore__risk" :class="`vk-ignore__risk--${stoppedRiskTone}`">
        <text class="vk-ignore__risk-text">{{ stoppedRiskText }}</text>
      </view>
      <view class="vk-ignore__acts">
        <text class="vk-ignore__btn vk-ignore__btn--ghost" @tap="onCancel">取消</text>
        <text
          class="vk-ignore__btn vk-ignore__btn--primary"
          :class="{ 'vk-ignore__btn--disabled': saving }"
          @tap="onConfirm"
        >{{ saving ? '保存中…' : '确定' }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  visible: boolean
  /** 正在保存（确定键置忙，避免连点存两次） */
  saving?: boolean
  /** 目标疫苗类别（core / rabies / lepto / ...），用于分品类温和风险确认 */
  kind?: string
  /** 狗狗当前周龄（<20 周幼犬关闭核心时不引导测抗体） */
  ageWeeks?: number
}>(), {
  saving: false,
  kind: '',
  ageWeeks: 0,
})

const stoppedRiskText = computed(() => {
  if (reason.value !== 'STOPPED') return ''
  if (props.kind === 'rabies') {
    return '小提醒：狂犬关系到养犬年审和人宠安全，除非医生明确说身体不能打，一般不建议长期停掉。'
  }
  if (props.kind === 'core') {
    if (props.ageWeeks > 0 && props.ageWeeks < 20) {
      return '小提醒：幼犬还没打满基础核心针，传染病风险较高，停打前请务必先问医生。'
    }
    return '小建议：如果是担心年纪大或身体弱不想直接打，可以先问医生测一次抗体，合格就能放心免打。'
  }
  return ''
})

const stoppedRiskTone = computed(() =>
  props.kind === 'rabies' || (props.kind === 'core' && props.ageWeeks > 0 && props.ageWeeks < 20)
    ? 'warn'
    : 'amber',
)

const emit = defineEmits<{
  (event: 'confirm', reason: 'NOT_NOW' | 'STOPPED'): void
  (event: 'cancel'): void
}>()

/**
 * 两个选项（2026-10-30 F5 更新文案）。
 *
 * `NOT_NOW` = 这一类推迟 30 天，30 天后重新提醒；
 * `STOPPED` = 这一类长期停（随时可恢复）。
 * 后端收的是同一个 `decision: 'SKIP'`，靠 `reason` 区分 30 天 / 长期。
 */
/**
 * 两个原因**强度不同**，界面上要把这个区别说出来。
 *
 * 2026-10-30（F5/#2）起：选「这次先不打」= 这一类推迟 30 天，30 天后重新提醒；
 * 选「不再接种了」= 这一类长期不再提醒（随时可以恢复）。
 * 两个选项都会让**整类**从计划里暂时/长期消失，不是只影响单个步骤。
 */
const REASON_OPTIONS: { value: 'NOT_NOW' | 'STOPPED'; label: string; hint: string }[] = [
  { value: 'NOT_NOW', label: '这次先不打', hint: '这一类推迟 30 天，30 天后重新提醒' },
  { value: 'STOPPED', label: '不再接种了', hint: '这一类都不再提醒（随时可以恢复）' },
]

const DEFAULT_REASON: 'NOT_NOW' | 'STOPPED' = 'NOT_NOW'

const reason = ref<'NOT_NOW' | 'STOPPED'>(DEFAULT_REASON)

/**
 * 每次**打开时复位**。
 *
 * ⚠️ 不复位的话：上次给狂犬选了"不再接种了"，这次给核心那一针打开弹层，
 *    选项还停在"不再接种了" —— 家长只想"这次先不打"，一按确定就记成了长期停打。
 *    默认值取"这次先不打"（影响最小、随时还会再提醒）；原型 J 画的是选中
 *    "不再接种了"，那只是**画了一个状态**，不是默认值。
 */
watch(
  () => props.visible,
  (open) => {
    if (open) reason.value = DEFAULT_REASON
  },
)

function pick(value: 'NOT_NOW' | 'STOPPED') {
  reason.value = value
}

function onCancel() {
  emit('cancel')
}

function onConfirm() {
  if (props.saving) return
  emit('confirm', reason.value)
}
</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';

.vk-ignore {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 90;
}

.vk-ignore__mask {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(30, 58, 47, 0.35);
}

.vk-ignore__sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  background: $vk-card-bg;
  border-radius: 32rpx 32rpx 0 0;
  padding: 32rpx 32rpx 40rpx;
}

.vk-ignore__title {
  display: block;
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text;
  margin-bottom: 20rpx;
}

.vk-ignore__opt {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 22rpx 0;
  border-top: 1px solid $vk-line;
}

.vk-ignore__dot {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  border: 3rpx solid $vk-radio-border;
  flex: 0 0 36rpx;
  box-sizing: border-box;
}

.vk-ignore__dot--on {
  border-color: $vk-brand;
  background: $vk-brand;
  box-shadow: inset 0 0 0 8rpx $vk-card-bg;
}

.vk-ignore__name {
  font-size: $vk-font-title;
  font-weight: 600;
  color: $vk-text;
}

.vk-ignore__hint {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-ignore__risk {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 16rpx;
  border: 2rpx solid $vk-amber-border;
  background: $vk-amber-bg;
}

.vk-ignore__risk--warn {
  border-color: $vk-next-warn-border;
  background: $vk-over-bg;
}

.vk-ignore__risk-text {
  font-size: $vk-font-badge;
  line-height: 1.5;
  color: $vk-amber-fg;
}

.vk-ignore__risk--warn .vk-ignore__risk-text {
  color: $vk-danger;
}

.vk-ignore__acts {
  display: flex;
  gap: 16rpx;
  margin-top: 28rpx;
}

.vk-ignore__btn {
  flex: 1;
  text-align: center;
  line-height: 76rpx;
  height: 76rpx;
  border-radius: 20rpx;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-ignore__btn--ghost {
  background: $vk-ghost-bg;
  color: $vk-ghost-fg;
}

.vk-ignore__btn--primary {
  background: $vk-brand;
  color: $vk-white;
}

.vk-ignore__btn--disabled {
  opacity: 0.6;
}
</style>
