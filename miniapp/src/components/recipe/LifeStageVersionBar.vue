<template>
  <block v-if="variant === 'compact'">
    <view
      v-if="state !== 'legacy' && state !== 'no_dog'"
      class="life-stage-bar-compact-wrap"
    >
      <view
        v-if="state === 'matched'"
        class="life-stage-bar-compact-matched"
      >
        <view class="life-stage-bar-compact-matched__left">
          <text class="life-stage-bar-compact-matched__prefix">{{ manualSelected ? '已选版本' : '自动匹配' }}</text>
          <text class="life-stage-bar-compact-matched__stage">{{ currentLabel || copy.title }}</text>
        </view>
        <text
          v-if="busy"
          class="life-stage-bar-compact-matched__action"
        >正在切换…</text>
        <text
          v-else-if="versionCount > 1"
          class="life-stage-bar-compact-matched__action"
          @tap="onAction"
        >切换生命阶段 ›</text>
      </view>

      <view
        v-else
        class="life-stage-bar life-stage-bar--compact-alert"
        :class="[`tone-${tone}`]"
      >
        <view class="life-stage-bar-compact-alert__head">
          <text class="life-stage-bar-compact-alert__badge">!</text>
          <text class="life-stage-bar-compact-alert__title">{{ compactAlertTitle }}</text>
        </view>
        <text class="life-stage-bar-compact-alert__sub">
          {{ busy ? '正在切换…' : copy.subtitle }}
        </text>
        <view class="life-stage-bar-compact-alert__foot">
          <text class="life-stage-bar-compact-alert__meta">当前展示：{{ currentLabel || copy.title }}</text>
          <text
            v-if="compactActionLabel && !busy"
            class="life-stage-bar-compact-alert__btn"
            @tap="onAction"
          >{{ compactActionLabel }}</text>
        </view>
      </view>
    </view>
  </block>
  <view
    v-else-if="state !== 'legacy'"
    class="life-stage-bar"
    :class="[`tone-${tone}`]"
  >
    <view class="life-stage-bar__main">
      <text class="life-stage-bar__title">{{ copy.title }}</text>
      <text class="life-stage-bar__subtitle">
        {{ busy ? '正在切换…' : copy.subtitle }}
      </text>
    </view>
    <text
      v-if="copy.actionLabel && !busy"
      class="life-stage-bar__action"
      @tap="onAction"
    >{{ copy.actionLabel }}</text>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  buildLifeStageBarCopy,
  describeMatchedStage,
  type LifeStageUiState,
} from '@/utils/life-stage-ui'

const props = withDefaults(
  defineProps<{
    state: LifeStageUiState
    dogName?: string | null
    dogAgeText?: string | null
    dogStage?: string | null
    dogStageLabel?: string | null
    currentLabel?: string | null
    suggestedLabel?: string | null
    suggestedStage?: string | null
    versionCount?: number
    matchReason?: string | null
    busy?: boolean
    variant?: 'default' | 'compact'
    manualSelected?: boolean
  }>(),
  {
    dogName: null,
    dogAgeText: null,
    dogStage: null,
    dogStageLabel: null,
    currentLabel: null,
    suggestedLabel: null,
    suggestedStage: null,
    versionCount: 0,
    matchReason: null,
    busy: false,
    variant: 'default',
    manualSelected: false,
  },
)

const emit = defineEmits<{
  (event: 'open-selector'): void
  (event: 'select', lifeStage: string): void
  (event: 'see-suitable'): void
  (event: 'retry'): void
  (event: 'add-dog'): void
}>()

const copy = computed(() =>
  buildLifeStageBarCopy(props.state, {
    dogName: props.dogName,
    dogAgeText: props.dogAgeText,
    dogStage: props.dogStage,
    dogStageLabel: props.dogStageLabel,
    currentLabel: props.currentLabel,
    suggestedLabel: props.suggestedLabel,
    versionCount: props.versionCount,
    matchReason: props.matchReason || describeMatchedStage(props.dogStage),
  }),
)

const tone = computed(() => {
  switch (props.state) {
    case 'manual_high':
    case 'fallback_high':
      return 'danger'
    case 'manual_low':
    case 'fallback_low':
      return 'warn'
    case 'unknown':
    case 'no_dog':
      return 'muted'
    default:
      return 'neutral'
  }
})

const compactAlertTitle = computed(() => {
  if (props.state === 'fallback_high' || props.state === 'fallback_low') {
    return `这道菜暂无「${props.dogStageLabel || copy.value.title}」版本`
  }
  if (props.state === 'manual_high' || props.state === 'manual_low') {
    return `已选「${props.currentLabel || copy.value.title}」`
  }
  return copy.value.title
})

const compactActionLabel = computed(() => {
  const action = copy.value.action
  if (action === 'suitable') {
    if (props.dogStage === 'REPRODUCTION') return '查看繁殖期食谱 ›'
    if (
      props.dogStage === 'PUPPY_UNDER_14_WEEKS' ||
      props.dogStage === 'PUPPY_14_WEEKS_PLUS'
    ) {
      return '查看幼犬食谱 ›'
    }
    return '查看适合食谱 ›'
  }
  if (action === 'switch') {
    return '切换生命阶段 ›'
  }
  return copy.value.actionLabel
})

function onAction() {
  const action = copy.value.action
  if (action === 'switch') {
    emit('open-selector')
    return
  }
  if (action === 'restore') {
    if (props.suggestedStage) emit('select', props.suggestedStage)
    return
  }
  if (action === 'suitable') {
    emit('see-suitable')
    return
  }
  if (action === 'retry') {
    emit('retry')
    return
  }
  if (action === 'add_dog') {
    emit('add-dog')
  }
}
</script>

<style scoped lang="scss">
.life-stage-bar {
  display: flex;
  align-items: center;
  background: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 20rpx;
  padding: 20rpx 24rpx;
  margin-top: 16rpx;
}

.life-stage-bar__main {
  flex: 1;
  min-width: 0;
}

.life-stage-bar__title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.life-stage-bar__subtitle {
  display: block;
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.55;
  margin-top: 6rpx;
}

.life-stage-bar__action {
  flex: 0 0 auto;
  margin-left: 16rpx;
  font-size: 23rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.tone-warn {
  background: #fdf8ee;
  border-color: rgba(176, 141, 79, 0.45);
}

.tone-warn .life-stage-bar__title,
.tone-warn .life-stage-bar__action {
  color: #8a6b33;
}

.tone-danger {
  background: #fdf3f0;
  border-color: rgba(180, 85, 63, 0.4);
}

.tone-danger .life-stage-bar__title,
.tone-danger .life-stage-bar__action {
  color: #b4553f;
}

.tone-muted {
  background: #f4f6ec;
  border-color: #e3e6d4;
}

.tone-muted .life-stage-bar__title,
.tone-muted .life-stage-bar__action {
  color: #6b6653;
}

.life-stage-bar-compact-wrap {
  margin-top: 20rpx;
}

.life-stage-bar-compact-matched {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #eef1e2;
}

.life-stage-bar-compact-matched__left {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
  flex: 1;
}

.life-stage-bar-compact-matched__prefix {
  font-size: 22rpx;
  color: #8b8574;
  flex-shrink: 0;
}

.life-stage-bar-compact-matched__stage {
  font-size: 23rpx;
  font-weight: 700;
  color: #1e3a2f;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.life-stage-bar-compact-matched__action {
  flex-shrink: 0;
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.life-stage-bar--compact-alert {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12rpx;
  margin-top: 0;
  padding: 20rpx 22rpx;
  border-radius: 22rpx;
  background: #fbf4f1;
  border: 1rpx solid #e7cfc6;
}

.life-stage-bar-compact-alert__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.life-stage-bar-compact-alert__badge {
  width: 32rpx;
  height: 32rpx;
  border-radius: 50%;
  background: #b4553f;
  color: #fbfcf7;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
  flex-shrink: 0;
}

.life-stage-bar-compact-alert__title {
  font-size: 24rpx;
  font-weight: 700;
  color: #9c4531;
}

.life-stage-bar-compact-alert__sub {
  padding-left: 44rpx;
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.55;
}

.life-stage-bar-compact-alert__foot {
  padding-left: 44rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}

.life-stage-bar-compact-alert__meta {
  font-size: 20rpx;
  color: #8b8574;
}

.life-stage-bar-compact-alert__btn {
  flex-shrink: 0;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #d9a99a;
  color: #9c4531;
  font-size: 22rpx;
  font-weight: 600;
}
</style>
