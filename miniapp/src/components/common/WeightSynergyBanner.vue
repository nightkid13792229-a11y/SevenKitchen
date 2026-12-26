<template>
  <view
    v-if="visible"
    class="synergy-banner"
    :class="{ 'synergy-banner--recalled': recalled }"
  >
    <view class="synergy-banner__left">
      <SynergyIcon
        :name="recalled ? 'undo' : 'scale'"
        :color="recalled ? '#A88342' : '#1E3A2F'"
        :size="24"
      />
      <view class="synergy-banner__copy">
        <template v-if="mode === 'RESTORED_ALGORITHM'">
          <text v-if="!recalled" class="synergy-banner__text">
            计划已暂停/结束，已恢复日常维持热量<template v-if="planKcal">（{{ planKcal }} kcal/天）</template>：每日 {{ Math.round(appliedDailyG || 0) }}g<template v-if="baselineDailyG && Math.round(baselineDailyG) !== Math.round(appliedDailyG || 0)"> · {{ baselineCompareLabel }} {{ Math.round(baselineDailyG) }}g</template>
          </text>
          <text v-else class="synergy-banner__text">
            已暂按{{ baselineHint }}（每日 {{ Math.round(baselineDailyG || 0) }}g）计算<template v-if="showPlanOnRecalled && appliedDailyG && Math.round(appliedDailyG) !== Math.round(baselineDailyG || 0)"> · 当前日常 {{ Math.round(appliedDailyG) }}g</template>
          </text>
        </template>
        <template v-else>
          <text v-if="!recalled" class="synergy-banner__text">
            <template v-if="isPuppyMode">已按幼犬体态管理（正餐足量 · 零零食）：每日 {{ Math.round(appliedDailyG || 0) }}g</template>
            <template v-else>已按{{ dirText }}计划<template v-if="planKcal">（{{ planKcal }} kcal/天）</template>：每日 {{ Math.round(appliedDailyG || 0) }}g<template v-if="baselineDailyG && Math.round(baselineDailyG) !== Math.round(appliedDailyG || 0)"> · {{ baselineCompareLabel }} {{ Math.round(baselineDailyG) }}g</template></template>
          </text>
          <text v-else class="synergy-banner__text">
            已暂按{{ baselineHint }}（每日 {{ Math.round(baselineDailyG || 0) }}g）计算，未应用体重计划<template v-if="showPlanOnRecalled && appliedDailyG && Math.round(appliedDailyG) !== Math.round(baselineDailyG || 0)">（当前计划 {{ Math.round(appliedDailyG) }}g）</template>
          </text>
        </template>
      </view>
    </view>

    <view
      v-if="!recalled"
      class="synergy-banner__btn"
      @tap="onUndoTap"
    >
      <text class="synergy-banner__btn-text">{{ undoLabel || '撤回' }}</text>
    </view>
    <view
      v-else
      class="synergy-banner__btn synergy-banner__btn--restore"
      @tap="onRestoreTap"
    >
      <text class="synergy-banner__btn-text synergy-banner__btn-text--restore">
        {{ restoreLabel || '恢复计划' }}
      </text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SynergyIcon from './SynergyIcon.vue'

const props = withDefaults(
  defineProps<{
    visible: boolean
    recalled: boolean
    mode?: 'PLAN' | 'RESTORED_ALGORITHM'
    planMode?: string | null
    direction?: string | null
    planKcal?: number | null
    appliedDailyG?: number | null
    baselineDailyG?: number | null
    undoLabel?: string
    restoreLabel?: string
    baselineHint?: string
    baselineCompareLabel?: string
    showPlanOnRecalled?: boolean
  }>(),
  {
    mode: 'PLAN',
    undoLabel: '撤回',
    restoreLabel: '恢复计划',
    baselineHint: '原档案热量',
    baselineCompareLabel: '原参考',
    showPlanOnRecalled: false,
  },
)

const emit = defineEmits<{
  (e: 'undo'): void
  (e: 'restore'): void
}>()

function onUndoTap() {
  emit('undo')
}

function onRestoreTap() {
  emit('restore')
}

const isPuppyMode = computed(() => props.planMode === 'PUPPY_BODY_CONDITION')
const dirText = computed(() => (props.direction === 'GAIN' ? '增重' : '减重'))
</script>

<style scoped lang="scss">
.synergy-banner {
  margin: 0 24rpx 16rpx;
  padding: 14rpx 18rpx;
  border-radius: 18rpx;
  background: #eaf2ee;
  border: 1rpx solid #c8dacd;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}

.synergy-banner--recalled {
  background: #fbf5e8;
  border-color: #ead7b0;
}

.synergy-banner__left {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.synergy-banner__copy {
  flex: 1;
  min-width: 0;
}

.synergy-banner__text {
  font-size: 22rpx;
  line-height: 1.45;
  color: #1e3a2f;
}

.synergy-banner--recalled .synergy-banner__text {
  color: #6b5328;
}

.synergy-banner__btn {
  flex-shrink: 0;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #c8dacd;
}

.synergy-banner__btn--restore {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.synergy-banner__btn-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.synergy-banner__btn-text--restore {
  color: #ffffff;
}
</style>
