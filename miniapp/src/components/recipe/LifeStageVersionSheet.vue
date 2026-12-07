<template>
  <view v-if="visible" class="life-stage-sheet-mask" @tap="emit('close')">
    <view class="life-stage-sheet" @tap.stop>
      <view class="life-stage-sheet__head">
        <text class="life-stage-sheet__title">选择生命阶段版本</text>
        <text class="life-stage-sheet__close" @tap="emit('close')">×</text>
      </view>
      <view class="life-stage-sheet__body">
        <view
          v-for="option in versions"
          :key="option.lifeStage"
          class="life-stage-sheet__option"
          :class="{ active: option.lifeStage === selected }"
          @tap="selected = option.lifeStage"
        >
          <view class="life-stage-sheet__copy">
            <text class="life-stage-sheet__name">
              {{ option.label || buildVersionOptionLabel(option.lifeStage) }}
            </text>
            <text class="life-stage-sheet__subtitle">
              {{ buildVersionOptionSubtitle(option.lifeStage) }}
            </text>
            <text v-if="option.note" class="life-stage-sheet__note">{{ option.note }}</text>
          </view>
          <text v-if="option.lifeStage === matchedStage" class="life-stage-sheet__tag">
            按档案匹配
          </text>
          <text v-if="option.lifeStage === currentStage" class="life-stage-sheet__tag life-stage-sheet__tag--current">
            当前
          </text>
        </view>
      </view>
      <view class="life-stage-sheet__footer">
        <button
          class="life-stage-sheet__confirm button-reset"
          :class="{ 'is-disabled': !selected }"
          @tap="confirm"
        >用这个版本</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { buildVersionOptionLabel, buildVersionOptionSubtitle } from '@/utils/life-stage-ui'

const props = withDefaults(
  defineProps<{
    visible: boolean
    versions: Array<{ lifeStage: string; label?: string | null; recipeId?: string | null; note?: string | null }>
    currentStage?: string | null
    matchedStage?: string | null
  }>(),
  {
    currentStage: null,
    matchedStage: null,
  },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'select', lifeStage: string): void
}>()

const selected = ref('')

watch(
  () => props.visible,
  (visible) => {
    if (visible) selected.value = props.currentStage || ''
  },
  { immediate: true },
)

function confirm() {
  if (!selected.value) return
  emit('select', selected.value)
  emit('close')
}
</script>

<style scoped lang="scss">
.life-stage-sheet-mask {
  position: fixed;
  inset: 0;
  background: rgba(20, 41, 31, 0.48);
  z-index: 900;
  display: flex;
  align-items: flex-end;
}

.life-stage-sheet {
  width: 100%;
  background: #fbfcf7;
  border-radius: 28rpx 28rpx 0 0;
  padding: 28rpx 32rpx calc(40rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.life-stage-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.life-stage-sheet__title {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.life-stage-sheet__close {
  font-size: 40rpx;
  color: #6b6653;
  padding: 0 8rpx;
}

.life-stage-sheet__body {
  margin-top: 16rpx;
}

.life-stage-sheet__option {
  display: flex;
  align-items: center;
  padding: 22rpx 22rpx;
  border-radius: 18rpx;
  background: #ffffff;
  border: 1rpx solid #e3e6d4;
  margin-top: 14rpx;
}

.life-stage-sheet__option.active {
  border-color: #1e3a2f;
  background: #eef3ea;
}

.life-stage-sheet__copy {
  flex: 1;
  min-width: 0;
}

.life-stage-sheet__name {
  display: block;
  font-size: 27rpx;
  font-weight: 600;
  color: #26261f;
}

.life-stage-sheet__subtitle {
  display: block;
  font-size: 22rpx;
  color: #6b6653;
  margin-top: 4rpx;
}

.life-stage-sheet__note {
  display: block;
  font-size: 21rpx;
  color: #8a6b33;
  margin-top: 4rpx;
}

.life-stage-sheet__tag {
  font-size: 20rpx;
  color: #1e3a2f;
  background: #eef3ea;
  border-radius: 999rpx;
  padding: 4rpx 14rpx;
  margin-left: 12rpx;
}

.life-stage-sheet__tag--current {
  color: #8a6b33;
  background: #f6efe0;
}

.life-stage-sheet__footer {
  margin-top: 28rpx;
}

.life-stage-sheet__confirm {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
  font-size: 28rpx;
  font-weight: 600;
}

.life-stage-sheet__confirm.is-disabled {
  background: #dfe3d2;
  border-color: transparent;
  color: #968f6d;
}
</style>
