<template>
  <view class="sl-page">
    <!-- ==================== 1. 好友狗狗成果纪念条（免登录公开脱敏，无医疗隐私） ==================== -->
    <view v-if="shareLoading" class="sl-friend-card sl-friend-card--loading">
      <text class="sl-friend-loading">正在读取好友体态纪念卡...</text>
    </view>

    <view v-else-if="shareView" class="sl-friend-card">
      <view class="sl-friend-card__left">
        <image
          v-if="friendAvatarUrl"
          class="sl-friend-avatar"
          :src="friendAvatarUrl"
          mode="aspectFill"
        />
        <view v-else class="sl-friend-avatar-mono">
          <text class="sl-friend-avatar-mono__text">{{ friendInitial }}</text>
        </view>
        <view class="sl-friend-meta">
          <text class="sl-friend-title">
            {{ shareView.snapshot.dogName }} · {{ shareView.snapshot.headlineValue }}
          </text>
          <text class="sl-friend-sub">{{ shareView.snapshot.subheadline }}</text>
        </view>
      </view>
      <view class="sl-friend-badge">
        <text class="sl-friend-badge__text">{{ shareView.snapshot.badgeLabel }}</text>
      </view>
    </view>

    <view v-else-if="shareNotice" class="sl-notice-bar">
      <text class="sl-notice-bar__text">{{ shareNotice }}，你仍可直接测算自家狗狗体态与饭量。</text>
    </view>

    <!-- ==================== 2. 30 秒免登录「测体态 · 算饭量」极简互动卡 ==================== -->
    <view class="sl-calc-card">
      <view class="sl-calc-head">
        <text class="sl-calc-title">测测我家狗狗体态与每日饭量</text>
        <text class="sl-calc-sub">无需登录 · 3 步即时算出每日狗粮、鲜食与零食克数</text>
      </view>

      <!-- 步骤 1：当前体重 + 公斤/斤切换 -->
      <view class="sl-field">
        <view class="sl-field__row">
          <text class="sl-field__label">当前体重</text>
          <view class="sl-unit-seg">
            <text
              class="sl-unit-seg__item"
              :class="{ active: weightUnit === 'KG' }"
              @tap="switchUnit('KG')"
            >公斤</text>
            <text
              class="sl-unit-seg__item"
              :class="{ active: weightUnit === 'JIN' }"
              @tap="switchUnit('JIN')"
            >斤</text>
          </view>
        </view>
        <view class="sl-weight-input-row">
          <input
            class="sl-weight-input"
            type="digit"
            :value="weightInputText"
            placeholder="请输入体重"
            @input="onWeightInput"
          />
          <text class="sl-weight-unit">{{ weightUnit === 'KG' ? 'kg' : '斤' }}</text>
          <text class="sl-weight-echo">{{ weightEchoText }}</text>
        </view>
      </view>

      <!-- 步骤 2：年龄阶段 -->
      <view class="sl-field">
        <text class="sl-field__label">年龄阶段</text>
        <view class="sl-grid-3">
          <view
            v-for="stage in STAGE_OPTIONS"
            :key="stage.key"
            class="sl-pill-opt"
            :class="{ active: lifeStage === stage.key }"
            @tap="lifeStage = stage.key"
          >
            <text class="sl-pill-opt__text">{{ stage.label }}</text>
          </view>
        </view>
      </view>

      <!-- 步骤 3：摸胸侧肋骨手感（当页折叠提示，100% 兼容朋友圈单页模式） -->
      <view class="sl-field">
        <view class="sl-field__row">
          <text class="sl-field__label">摸胸侧肋骨手感</text>
          <text class="sl-field__help" @tap="showRibTip = !showRibTip">
            {{ showRibTip ? '收起' : '怎么摸 ›' }}
          </text>
        </view>
        <view v-if="showRibTip" class="sl-rib-tip">
          <text class="sl-rib-tip__text">
            双手轻放狗狗胸侧：不用按就见肋骨偏瘦；轻抚能清晰摸到（像摸手背）最理想；需用力按才摸到（像按掌心）偏圆润。
          </text>
        </view>
        <view class="sl-grid-3">
          <view
            v-for="rib in RIB_OPTIONS"
            :key="rib.key"
            class="sl-pill-opt"
            :class="{ active: ribFeel === rib.key }"
            @tap="ribFeel = rib.key"
          >
            <text class="sl-pill-opt__text">{{ rib.label }}</text>
            <text class="sl-pill-opt__sub">{{ rib.sub }}</text>
          </view>
        </view>
      </view>

      <!-- 输入为空或超出合理范围时的温和占位态 -->
      <view v-if="weightValidationMessage" class="sl-result sl-result--empty">
        <text class="sl-result__empty-text">{{ weightValidationMessage }}</text>
      </view>

      <!-- 即时测算结果面板 -->
      <view v-else class="sl-result">
        <view class="sl-result__head">
          <text class="sl-result__tag">{{ assessment.conditionTag }}</text>
          <text class="sl-result__kcal">{{ assessment.dailyKcal }} kcal/天</text>
        </view>
        <text class="sl-result__hint">{{ assessment.conditionHint }}</text>

        <view class="sl-result__grid">
          <view class="sl-result__col">
            <text class="sl-result__col-label">若喂狗粮</text>
            <view class="sl-result__num-row">
              <text class="sl-result__num">{{ assessment.kibbleDailyG }}</text>
              <text class="sl-result__unit">g/天</text>
            </view>
          </view>
          <view class="sl-result__col">
            <text class="sl-result__col-label">若喂Setar鲜食</text>
            <view class="sl-result__num-row">
              <text class="sl-result__num">{{ assessment.freshDailyG }}</text>
              <text class="sl-result__unit">g/天</text>
            </view>
          </view>
          <view class="sl-result__col">
            <text class="sl-result__col-label">{{ assessment.treatPortion.shortName }}上限</text>
            <view class="sl-result__num-row">
              <text class="sl-result__num sl-result__num--accent">
                {{ assessment.treatPortion.gramsCap > 0 ? `≤${assessment.treatPortion.gramsCap}` : '0' }}
              </text>
              <text class="sl-result__unit">g/天</text>
            </view>
          </view>
        </view>

        <!-- 5 类常见零食快捷切换（仅非幼犬零零食态显示） -->
        <view v-if="!assessment.isPuppyZeroTreat" class="sl-treat-chips">
          <text
            v-for="cat in GUEST_TREAT_OPTIONS"
            :key="cat.key"
            class="sl-treat-chip"
            :class="{ active: treatCategory === cat.key }"
            @tap="treatCategory = cat.key"
          >{{ cat.shortName }}</text>
        </view>

        <text class="sl-result__scope">{{ assessment.portionScopeNote }}</text>
      </view>

      <!-- 转化主按钮：保存结果并一键建档开启体重追踪 -->
      <button class="sl-cta-btn" @tap="handleSaveAndTrack">
        {{ isSinglePageMode ? '前往小程序 · 保存结果并追踪体重' : '保存结果 · 开启体重追踪' }}
      </button>
    </view>

    <!-- 底部安静品牌落款 -->
    <view class="sl-foot">
      <text class="sl-foot__text">Setar赛文的食堂 · 科学鲜食与体重管理</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShareAppMessage, onShareTimeline } from '@dcloudio/uni-app'
import { trackShareAction } from '../../utils/telemetry'
import {
  fetchPublicWeightShare,
  type WeightAchievementShareView,
} from '../../api/weight-goal-plan'
import { getToken } from '../../utils/api'
import { normalizeImageUrl } from '../../utils/config'
import { buildDogCreateRoute } from '../../utils/dog-profile-entry'
import { setPendingLoginRedirect } from '../../utils/login-intent'
import {
  TREAT_PRESET_CATEGORIES,
  type TreatPresetCategory,
} from '../../utils/feeding-treat-presets'
import {
  GUEST_WEIGHT_PREFILL_STORAGE_KEY,
  calculateGuestWeightAssessment,
  type GuestLifeStage,
  type GuestRibFeel,
} from '../../utils/guest-weight-assessment'

const STAGE_OPTIONS: Array<{ key: GuestLifeStage; label: string }> = [
  { key: 'PUPPY', label: '幼犬' },
  { key: 'ADULT', label: '成犬' },
  { key: 'SENIOR', label: '老年犬' },
]

const RIB_OPTIONS: Array<{ key: GuestRibFeel; label: string; sub: string }> = [
  { key: 'visible', label: '肉眼可见', sub: '偏瘦' },
  { key: 'easy', label: '轻摸可触', sub: '理想' },
  { key: 'hard', label: '用力才摸到', sub: '偏胖' },
]

const GUEST_TREAT_OPTIONS = TREAT_PRESET_CATEGORIES.filter((c) => c.key !== 'custom')

const shareToken = ref('')
const shareLoading = ref(false)
const shareView = ref<WeightAchievementShareView | null>(null)
const shareNotice = ref('')
const isSinglePageMode = ref(false)
const showRibTip = ref(false)

const weightUnit = ref<'KG' | 'JIN'>('KG')
const weightInputText = ref('8.5')
const lifeStage = ref<GuestLifeStage>('ADULT')
const ribFeel = ref<GuestRibFeel>('easy')
const treatCategory = ref<TreatPresetCategory>('freeze_dried')

const friendAvatarUrl = computed(() => {
  const raw = shareView.value?.snapshot?.avatarUrl
  return raw ? normalizeImageUrl(raw) : ''
})

const friendInitial = computed(() => {
  const name = String(shareView.value?.snapshot?.dogName || '犬').trim()
  return name ? name.slice(0, 1) : '犬'
})

const rawParsedInput = computed(() => {
  const trimmed = weightInputText.value.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return NaN
  return weightUnit.value === 'KG' ? num : num / 2
})

const weightValidationMessage = computed(() => {
  const kg = rawParsedInput.value
  if (kg === null) return '输入狗狗当前体重后，即刻算出每日科学饭量'
  if (Number.isNaN(kg) || kg < 0.5) {
    return weightUnit.value === 'KG'
      ? '请输入有效的体重数字（至少 0.5 kg）'
      : '请输入有效的体重数字（至少 1 斤）'
  }
  if (kg > 130) {
    return weightUnit.value === 'KG'
      ? '体重超出常规上限（130 kg），请检查是否误把“斤”填成“公斤”'
      : '体重超出常规上限（260 斤），请核对输入数字'
  }
  return ''
})

const parsedWeightKg = computed(() => {
  const kg = rawParsedInput.value
  if (kg === null || Number.isNaN(kg) || kg < 0.5 || kg > 130) return 8.5
  return kg
})

const weightEchoText = computed(() => {
  if (weightValidationMessage.value) return ''
  const raw = Number(weightInputText.value)
  if (!Number.isFinite(raw) || raw <= 0) return ''
  if (weightUnit.value === 'KG') {
    return `约 ${(raw * 2).toFixed(1)} 斤`
  }
  return `约 ${(raw / 2).toFixed(1)} kg`
})

const assessment = computed(() =>
  calculateGuestWeightAssessment({
    weightKg: parsedWeightKg.value,
    lifeStage: lifeStage.value,
    ribFeel: ribFeel.value,
    treatCategory: treatCategory.value,
  }),
)

function detectWechatSinglePageMode(): boolean {
  try {
    const enterScene = (uni as any).getEnterOptionsSync?.()?.scene
    if (Number(enterScene) === 1154) return true
    const launchScene = (uni as any).getLaunchOptionsSync?.()?.scene
    if (Number(launchScene) === 1154) return true
  } catch {
    // ignore runtime detection errors
  }
  return false
}

onLoad((options: any) => {
  isSinglePageMode.value = detectWechatSinglePageMode()
  const rawToken = String(options?.token || '')
    .trim()
    .replace(/^ws_/, '')
  const rawScene = options?.scene
    ? decodeURIComponent(String(options.scene))
        .trim()
        .replace(/^ws_/, '')
    : ''
  const resolved = rawToken || rawScene
  if (resolved) {
    shareToken.value = resolved
    void loadPublicShare(resolved)
  }
})

onShareAppMessage(() => {
  trackShareAction('app_message', 'pages/weight-goal-plan/share-landing')
  const snap = shareView.value?.snapshot
  return {
    title: snap
      ? `${snap.dogName}${snap.badgeLabel}：${snap.headlineValue}，30 秒测测你家狗狗饭量`
      : '30 秒测测我家狗狗体态与每日科学饭量',
    path: shareToken.value
      ? `/pages/weight-goal-plan/share-landing?token=${encodeURIComponent(shareToken.value)}`
      : '/pages/weight-goal-plan/share-landing',
  }
})

onShareTimeline(() => {
  trackShareAction('timeline', 'pages/weight-goal-plan/share-landing')
  const snap = shareView.value?.snapshot
  return {
    title: snap
      ? `${snap.dogName}${snap.badgeLabel} · ${snap.headlineValue} | Setar赛文的食堂`
      : 'Setar赛文的食堂 · 30 秒测狗狗体态与每日饭量',
    query: shareToken.value ? `token=${encodeURIComponent(shareToken.value)}` : '',
  }
})

async function loadPublicShare(token: string) {
  shareLoading.value = true
  shareNotice.value = ''
  const res = await fetchPublicWeightShare(token)
  shareLoading.value = false
  if (res.ok && res.data) {
    shareView.value = res.data
  } else if (res.message) {
    shareNotice.value = res.message
  }
}

function switchUnit(unit: 'KG' | 'JIN') {
  if (weightUnit.value === unit) return
  const raw = Number(weightInputText.value)
  if (Number.isFinite(raw) && raw > 0) {
    weightInputText.value = unit === 'JIN' ? (raw * 2).toFixed(1) : (raw / 2).toFixed(1)
  }
  weightUnit.value = unit
}

function onWeightInput(e: any) {
  weightInputText.value = String(e?.detail?.value ?? '')
}

function showSinglePageGuideModal() {
  uni.showModal({
    title: '前往完整小程序保存',
    content: '当前处于朋友圈快捷预览模式，请点击屏幕右下角「前往小程序」，即可一键登录并自动带入刚才测好的体重与体态。',
    showCancel: false,
    confirmText: '知道了',
  })
}

function handleSaveAndTrack() {
  if (weightValidationMessage.value) {
    uni.showToast({ title: '请先输入有效的狗狗体重', icon: 'none' })
    return
  }

  const result = assessment.value
  const prefill = {
    weightKg: result.weightKg,
    bcsScore: result.bcsScore,
    lifeStage: lifeStage.value,
    savedAt: Date.now(),
  }
  try {
    uni.setStorageSync(GUEST_WEIGHT_PREFILL_STORAGE_KEY, prefill)
  } catch {
    // 朋友圈单页模式禁止写存储时静默降级
  }

  if (isSinglePageMode.value) {
    showSinglePageGuideModal()
    return
  }

  const baseRoute = buildDogCreateRoute({ source: 'weight_share' })
  const targetUrl = `${baseRoute}&prefillWeightKg=${encodeURIComponent(String(result.weightKg))}&prefillBcsScore=${encodeURIComponent(String(result.bcsScore))}`

  if (getToken()) {
    uni.navigateTo({
      url: targetUrl,
      fail: () => showSinglePageGuideModal(),
    })
    return
  }

  setPendingLoginRedirect(targetUrl)
  uni.navigateTo({
    url: `/pages/login/index?redirect=${encodeURIComponent(targetUrl)}`,
    fail: () => showSinglePageGuideModal(),
  })
}
</script>

<style scoped lang="scss">
.sl-page {
  min-height: 100vh;
  background: #f4f5f2;
  padding: 24rpx 28rpx calc(64rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.sl-friend-card {
  background: #ffffff;
  border-radius: 32rpx;
  padding: 26rpx 28rpx;
  border: 1rpx solid rgba(30, 58, 47, 0.06);
  box-shadow: 0 6rpx 20rpx rgba(20, 34, 26, 0.04);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.sl-friend-card--loading {
  justify-content: center;
  padding: 32rpx;
}

.sl-friend-loading {
  font-size: 24rpx;
  color: #8c948a;
}

.sl-friend-card__left {
  display: flex;
  align-items: center;
  gap: 18rpx;
  min-width: 0;
  flex: 1;
}

.sl-friend-avatar,
.sl-friend-avatar-mono {
  width: 72rpx;
  height: 72rpx;
  border-radius: 999rpx;
  flex-shrink: 0;
}

.sl-friend-avatar-mono {
  background: #ebf2ee;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sl-friend-avatar-mono__text {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.sl-friend-meta {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.sl-friend-title {
  font-size: 27rpx;
  font-weight: 700;
  color: #18201b;
}

.sl-friend-sub {
  font-size: 22rpx;
  color: #6e766c;
}

.sl-friend-badge {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #ebf2ee;
  flex-shrink: 0;
}

.sl-friend-badge__text {
  font-size: 21rpx;
  font-weight: 600;
  color: #1e3a2f;
  white-space: nowrap;
}

.sl-notice-bar {
  padding: 18rpx 24rpx;
  border-radius: 22rpx;
  background: #ffffff;
}

.sl-notice-bar__text {
  font-size: 23rpx;
  color: #6e766c;
}

.sl-calc-card {
  background: #ffffff;
  border-radius: 36rpx;
  padding: 36rpx 32rpx;
  border: 1rpx solid rgba(30, 58, 47, 0.06);
  box-shadow: 0 8rpx 28rpx rgba(20, 34, 26, 0.04);
  display: flex;
  flex-direction: column;
  gap: 28rpx;
}

.sl-calc-head {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.sl-calc-title {
  font-size: 34rpx;
  font-weight: 700;
  color: #18201b;
}

.sl-calc-sub {
  font-size: 23rpx;
  color: #8c948a;
}

.sl-field {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.sl-field__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sl-field__label {
  font-size: 25rpx;
  font-weight: 600;
  color: #5c645b;
}

.sl-field__help {
  font-size: 23rpx;
  color: #8c948a;
}

.sl-rib-tip {
  padding: 18rpx 22rpx;
  border-radius: 18rpx;
  background: #f7f8f6;
}

.sl-rib-tip__text {
  font-size: 22rpx;
  line-height: 1.55;
  color: #5c645b;
}

.sl-unit-seg {
  display: inline-flex;
  padding: 4rpx;
  border-radius: 16rpx;
  background: #eef0ec;
}

.sl-unit-seg__item {
  padding: 6rpx 18rpx;
  border-radius: 12rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #6e766c;
}

.sl-unit-seg__item.active {
  background: #ffffff;
  color: #18201b;
}

.sl-weight-input-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 16rpx 22rpx;
  border-radius: 22rpx;
  background: #f4f5f2;
}

.sl-weight-input {
  width: 200rpx;
  font-size: 38rpx;
  font-weight: 700;
  color: #18201b;
}

.sl-weight-unit {
  font-size: 26rpx;
  font-weight: 600;
  color: #6e766c;
}

.sl-weight-echo {
  margin-left: auto;
  font-size: 23rpx;
  color: #8c948a;
}

.sl-grid-3 {
  display: flex;
  gap: 14rpx;
}

.sl-pill-opt {
  flex: 1;
  padding: 20rpx 12rpx;
  border-radius: 22rpx;
  background: #f4f5f2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}

.sl-pill-opt.active {
  background: #1e3a2f;
}

.sl-pill-opt__text {
  font-size: 25rpx;
  font-weight: 600;
  color: #5c645b;
  white-space: nowrap;
}

.sl-pill-opt__sub {
  font-size: 20rpx;
  color: #8c948a;
}

.sl-pill-opt.active .sl-pill-opt__text,
.sl-pill-opt.active .sl-pill-opt__sub {
  color: #ffffff;
}

.sl-result {
  background: #f4f7f5;
  border-radius: 28rpx;
  padding: 28rpx 26rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.sl-result--empty {
  padding: 36rpx 26rpx;
  align-items: center;
  justify-content: center;
}

.sl-result__empty-text {
  font-size: 24rpx;
  color: #6e766c;
  text-align: center;
}

.sl-result__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.sl-result__tag {
  font-size: 27rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.sl-result__kcal {
  font-size: 23rpx;
  font-weight: 600;
  color: #5c645b;
  white-space: nowrap;
}

.sl-result__hint {
  font-size: 22rpx;
  line-height: 1.5;
  color: #6e766c;
}

.sl-result__grid {
  margin-top: 6rpx;
  display: flex;
  gap: 16rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid rgba(30, 58, 47, 0.08);
}

.sl-result__col {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.sl-result__col-label {
  font-size: 21rpx;
  color: #8c948a;
}

.sl-result__num-row {
  display: flex;
  align-items: baseline;
  gap: 4rpx;
}

.sl-result__num {
  font-size: 36rpx;
  font-weight: 700;
  color: #18201b;
}

.sl-result__num--accent {
  color: #1e3a2f;
}

.sl-result__unit {
  font-size: 20rpx;
  color: #8c948a;
}

.sl-treat-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  padding-top: 8rpx;
}

.sl-treat-chip {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #ffffff;
  font-size: 21rpx;
  font-weight: 600;
  color: #6e766c;
}

.sl-treat-chip.active {
  background: #1e3a2f;
  color: #ffffff;
}

.sl-result__scope {
  font-size: 20rpx;
  line-height: 1.45;
  color: #8c948a;
}

.sl-cta-btn {
  width: 100%;
  height: 92rpx;
  line-height: 92rpx;
  border-radius: 28rpx;
  background: #1e3a2f;
  color: #ffffff;
  font-size: 29rpx;
  font-weight: 600;
  margin: 0;
}

.sl-cta-btn::after {
  border: none;
}

.sl-foot {
  text-align: center;
  padding: 12rpx 0;
}

.sl-foot__text {
  font-size: 22rpx;
  color: #9ba298;
}
</style>
