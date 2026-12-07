<template>
  <!--
    生命阶段版本卡 · 四页共用（2026-10-18 抽出）

    ## 为什么它值得抽出来

    这一块在**四个页面**里各写了一遍（食谱详情 / 成品订购 / DIY 配置 / DIY 制作单），
    四份实现加起来 21 个 computed + 13 个函数，长得还不完全一样 ——
    同一个 `matchType`，四个页面可能给出四种说法。

    ## 后端的 5 种 matchType，在这里合成 3 种界面状态

    | matchType | 界面状态 | 顾客看到的 |
    |---|---|---|
    | `MATCHED` | 匹配 | 「已匹配：成犬版」（中性绿） |
    | `MANUAL_MISMATCH` | 手动换过 | 「你正在看：幼犬版」（提示色，不吓人） |
    | `FALLBACK_ADULT` / `FALLBACK_FIRST` | 没有完全匹配 | 「没有完全匹配的版本」（警示红） |
    | `LEGACY` | 不分版本 | **整块不显示**（这张食谱本来就没有版本之分） |

    ## 文案优先用后端给的

    `verdict.message` 由后端算出来（它知道"为什么没匹配上"）。
    前端只在**后端没给**的时候兜底 —— 兜底文案按三种状态各一句。
  -->
  <view
    v-if="visible"
    class="life-stage-card"
    :class="[`life-stage-card--${visualState}`, { 'life-stage-card--loud': variant === 'warning' }]"
  >
    <view class="life-stage-card__main">
      <view class="life-stage-card__head">
        <text
          v-if="visualState === 'mismatch'"
          class="life-stage-card__warn"
        >!</text>
        <text class="life-stage-card__title">{{ title }}</text>
      </view>
      <text class="life-stage-card__copy">{{ copy }}</text>
    </view>
    <view class="life-stage-card__actions">
      <text
        v-if="switchLabel"
        class="life-stage-card__action"
        @tap="emit('open-selector')"
      >{{ switchLabel }}</text>
      <text
        v-else-if="hasVersions"
        class="life-stage-card__action"
        @tap="emit('open-selector')"
      >切换 ›</text>
      <text
        v-if="acknowledgeLabel"
        class="life-stage-card__action life-stage-card__action--primary"
        @tap="emit('acknowledge')"
      >{{ acknowledgeLabel }}</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { isLifeStageMismatch } from '@/utils/life-stage-match'

const props = withDefaults(
  defineProps<{
    /** 后端 `lifeStageMatch.matchType` */
    matchType?: string | null
    /** 后端 `lifeStageMatch.message`（有就优先用） */
    message?: string | null
    /** 当前展示的是哪一版（中文名，如「成犬版」）。为空时用「当前版本」 */
    selectedLabel?: string | null
    /** 可选版本数量 —— 大于 1 才显示「切换 ›」 */
    versionCount?: number
    /** 狗狗名字（兜底文案里用） */
    dogName?: string | null
    /**
     * 形态（2026-10-18）。
     *
     * 四个页面需要的样子不一样：
     *   `display` —— 详情页：只是告知"现在看的是哪一版"
     *   `warning` —— 成品订购 / DIY 配置 / DIY 制作单：要显眼，顾客得注意到
     *
     * 预览色与文案都跟着变，**但不是两个组件** ——
     * 它们的信息结构完全一样，差的是强调程度。
     */
    variant?: 'display' | 'warning'
    /** 有「切换到 X」动作时传文案；不传就不显示这个按钮 */
    switchLabel?: string | null
    /** 有「我已了解」动作时传文案；不传就不显示 */
    acknowledgeLabel?: string | null
  }>(),
  {
    matchType: null,
    message: null,
    selectedLabel: null,
    versionCount: 0,
    dogName: null,
    variant: 'display',
    switchLabel: null,
    acknowledgeLabel: null,
  },
)

const emit = defineEmits<{
  (event: 'open-selector'): void
  (event: 'acknowledge'): void
}>()

/** 3 种界面状态；LEGACY 与未知一律不显示 */
const visualState = computed<'matched' | 'manual' | 'mismatch' | 'hidden'>(() => {
  const type = props.matchType
  if (!type || type === 'LEGACY') return 'hidden'
  if (type === 'MATCHED') return 'matched'
  if (type === 'MANUAL_MISMATCH') return 'manual'
  // FALLBACK_ADULT / FALLBACK_FIRST → 同一种"没有完全匹配"
  if (isLifeStageMismatch(type)) return 'mismatch'
  return 'hidden'
})

const visible = computed(() => visualState.value !== 'hidden')

/**
 * 标题按三态给。
 *
 * 「已匹配」加前缀是有意的：顾客切到别版之后回到匹配态，
 * 这行字是他确认"现在看的是对的那一版"的唯一凭据。
 */
const title = computed(() => {
  const label = (props.selectedLabel || '').trim() || '当前版本'
  return visualState.value === 'matched' ? `已匹配：${label}` : label
})

/**
 * 正文：后端给什么用什么。
 *
 * 后端没给时按状态兜底 —— 但**兜底文案不能说"不匹配"这么绝对**，
 * 因为它可能只是这张食谱没配全版本。
 */
const copy = computed(() => {
  const fromBackend = (props.message || '').trim()
  if (fromBackend) return fromBackend

  const dog = (props.dogName || '').trim()
  const dogText = dog ? `「${dog}」` : '当前狗狗'

  switch (visualState.value) {
    case 'manual':
      return '你正在看的不是按它档案匹配的那一版。'
    case 'mismatch':
      return `${dogText}没有完全匹配的版本，已展示一份可用的替代版本。`
    case 'matched':
      return '这一版是按它的档案匹配出来的。'
    default:
      return ''
  }
})

const hasVersions = computed(() => (props.versionCount || 0) > 1)
</script>

<style scoped lang="scss">
.life-stage-card {
  display: flex;
  align-items: center;
  background: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 20rpx;
  padding: 20rpx 24rpx;
}

/* 匹配 · 品牌淡绿 */
.life-stage-card--matched {
  background: #eef3ea;
  border-color: #d4e0ce;
}

/* 手动换过 · 品牌香槟金浅底 */
.life-stage-card--manual {
  background: #fdf8ee;
  border-color: rgba(176, 141, 79, 0.45);
}

/* 没有完全匹配 · 品牌陶土红浅底 */
.life-stage-card--mismatch {
  background: #fdf3f0;
  border-color: rgba(180, 85, 63, 0.4);
}

.life-stage-card__main {
  flex: 1;
  min-width: 0;
}

.life-stage-card__head {
  display: flex;
  align-items: center;
}

.life-stage-card__warn {
  width: 26rpx;
  height: 26rpx;
  border-radius: 50%;
  background: #b4553f;
  color: #f3eddd;
  font-size: 18rpx;
  font-weight: 800;
  text-align: center;
  line-height: 26rpx;
  margin-right: 10rpx;
}

.life-stage-card__title {
  font-size: 25rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.life-stage-card--manual .life-stage-card__title {
  color: #8a6b33;
}

.life-stage-card--mismatch .life-stage-card__title {
  color: #b4553f;
}

.life-stage-card__copy {
  display: block;
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.55;
  margin-top: 6rpx;
}

.life-stage-card__action {
  font-size: 23rpx;
  font-weight: 700;
  color: #1e3a2f;
  margin-left: 16rpx;
  flex: 0 0 auto;
}

.life-stage-card--manual .life-stage-card__action {
  color: #8a6b33;
}

.life-stage-card--mismatch .life-stage-card__action {
  color: #b4553f;
}

/* ===== 双动作（2026-10-18）===== */
.life-stage-card__actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8rpx;
  margin-left: 16rpx;
  flex: 0 0 auto;
}

.life-stage-card__action--primary {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  color: #f3eddd;
  border-radius: 999rpx;
  padding: 6rpx 18rpx;
}

/* warning 形态：顾客必须注意到，所以即使"已匹配"也用告警底色 */
.life-stage-card--loud.life-stage-card--matched,
.life-stage-card--loud.life-stage-card--manual {
  background: #fdf3f0;
  border-color: rgba(180, 85, 63, 0.4);
}
</style>
