<template>
  <view class="ws-page">
    <!-- 顶部三时刻切换器 -->
    <view class="ws-seg-wrap">
      <view class="ws-seg">
        <text
          v-for="item in MOMENT_OPTIONS"
          :key="item.key"
          class="ws-seg__item"
          :class="{ active: activeMoment === item.key }"
          @tap="switchMoment(item.key)"
        >{{ item.label }}</text>
      </view>
    </view>

    <!-- 加载态 / 错误态 -->
    <view v-if="loading && !currentShare" class="ws-state-card">
      <text class="ws-state-card__text">正在生成体态纪念海报...</text>
    </view>

    <view v-else-if="loadError && !currentShare" class="ws-state-card">
      <text class="ws-state-card__text">{{ loadError }}</text>
      <button class="ws-retry-btn" @tap="loadShare(activeMoment)">重试</button>
    </view>

    <!-- 杂志风极简留白海报预览 -->
    <template v-else-if="currentShare">
      <view class="ws-poster">
        <view class="ws-poster__head">
          <view class="ws-poster__identity">
            <image
              v-if="avatarDisplayUrl"
              class="ws-poster__avatar"
              :src="avatarDisplayUrl"
              mode="aspectFill"
            />
            <view v-else class="ws-poster__avatar-mono">
              <text class="ws-poster__avatar-mono-text">{{ dogInitial }}</text>
            </view>
            <view class="ws-poster__identity-meta">
              <text class="ws-poster__name">{{ currentShare.snapshot.dogName }}</text>
              <text class="ws-poster__sub">Setar赛文的食堂 · 体态记录</text>
            </view>
          </view>
          <view class="ws-poster__tag">
            <text class="ws-poster__tag-text">{{ currentShare.snapshot.badgeLabel }}</text>
          </view>
        </view>

        <view class="ws-poster__hero">
          <text class="ws-poster__big">{{ currentShare.snapshot.headlineValue }}</text>
          <text class="ws-poster__desc">{{ currentShare.snapshot.subheadline }}</text>
        </view>

        <!-- 极简曲线视觉预览 -->
        <view class="ws-curve-box">
          <view class="ws-curve-track">
            <view
              v-for="(pt, idx) in previewCurveDots"
              :key="idx"
              class="ws-curve-dot"
              :class="{ 'ws-curve-dot--last': idx === previewCurveDots.length - 1 }"
              :style="{ left: `${pt.leftPct}%`, top: `${pt.topPct}%` }"
            />
          </view>
          <view v-if="curveFooterText" class="ws-curve-foot">
            <text class="ws-curve-foot__text">{{ curveFooterText }}</text>
            <text v-if="currentShare.snapshot.recordedAt" class="ws-curve-foot__date">
              {{ currentShare.snapshot.recordedAt }}
            </text>
          </view>
        </view>

        <view class="ws-poster__foot">
          <view class="ws-poster__brand">
            <text class="ws-poster__brand-title">Setar赛文的食堂</text>
            <text class="ws-poster__brand-sub">长按识别 · 30 秒测测自家狗狗体态与每日饭量</text>
          </view>
          <view class="ws-poster__qr-wrap">
            <image
              v-if="qrDisplayUrl"
              class="ws-poster__qr"
              :src="qrDisplayUrl"
              mode="aspectFit"
            />
            <view v-else class="ws-poster__qr-fallback">
              <text class="ws-poster__qr-fallback-text">Setar</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 双分享通道：转发微信好友 / 保存高清海报发朋友圈 -->
      <view class="ws-actions">
        <button class="ws-btn ws-btn--ghost" open-type="share">
          发给微信好友
        </button>
        <button
          class="ws-btn ws-btn--pine"
          :disabled="savingPoster"
          @tap="handleSavePosterToAlbum"
        >
          {{ savingPoster ? '生成海报中...' : '保存海报发朋友圈' }}
        </button>
      </view>

      <view class="ws-preview-link" @tap="openGuestLandingPreview">
        <text class="ws-preview-link__text">预览好友点开后的页面 ›</text>
      </view>
    </template>

    <!-- 隐藏的 2D 高清海报绘制画布（750×1120 px，仅在点击保存朋友圈海报时渲染） -->
    <canvas
      id="weightPosterCanvas"
      canvas-id="weightPosterCanvas"
      type="2d"
      class="ws-hidden-canvas"
      :style="{ width: '750px', height: '1120px' }"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, ref } from 'vue'
import { onLoad, onShareAppMessage, onShareTimeline } from '@dcloudio/uni-app'
import {
  weightGoalPlanApi,
  type WeightAchievementShareView,
  type WeightShareMomentType,
} from '../../api/weight-goal-plan'
import { normalizeImageUrl } from '../../utils/config'

const MOMENT_OPTIONS: Array<{ key: WeightShareMomentType; label: string }> = [
  { key: 'DAILY_CHECKIN', label: '日常打卡' },
  { key: 'MILESTONE', label: '阶段达成' },
  { key: 'GOAL_REACHED', label: '目标达成' },
]

const instance = getCurrentInstance()
const dogId = ref('')
const activeMoment = ref<WeightShareMomentType>('DAILY_CHECKIN')
const shareCache = ref<Record<string, WeightAchievementShareView>>({})
const loading = ref(false)
const loadError = ref('')
const savingPoster = ref(false)
const cachedPosterPath = ref('')

const currentShare = computed<WeightAchievementShareView | null>(
  () => shareCache.value[activeMoment.value] || null,
)

const avatarDisplayUrl = computed(() => {
  const raw = currentShare.value?.snapshot?.avatarUrl
  return raw ? normalizeImageUrl(raw) : ''
})

const qrDisplayUrl = computed(() => {
  const raw = currentShare.value?.qrCodeUrl
  return raw ? normalizeImageUrl(raw) : ''
})

const dogInitial = computed(() => {
  const name = String(currentShare.value?.snapshot?.dogName || '犬').trim()
  return name ? name.slice(0, 1) : '犬'
})

const previewCurveDots = computed(() => {
  const raw = currentShare.value?.snapshot?.curvePoints || []
  const points = raw.length >= 2 ? raw : raw.length === 1 ? [raw[0], raw[0]] : [10, 9.6, 9.2]
  const minVal = Math.min(...points)
  const maxVal = Math.max(...points)
  const span = Math.max(0.4, maxVal - minVal)
  const pad = span * 0.25
  const low = minVal - pad
  const high = maxVal + pad

  return points.map((val, idx) => {
    const leftPct = points.length === 1 ? 50 : Math.round((idx / (points.length - 1)) * 90 + 5)
    const ratio = (val - low) / (high - low)
    const topPct = Math.round((1 - ratio) * 70 + 15)
    return { leftPct, topPct }
  })
})

const curveFooterText = computed(() => {
  const snap = currentShare.value?.snapshot
  if (!snap) return ''
  if (snap.planMode === 'PUPPY_BODY_CONDITION') {
    return '幼犬温和控体态 · 零医疗隐私'
  }
  if (snap.startWeightKg && snap.currentWeightKg) {
    return `${snap.startWeightKg.toFixed(1)} kg → ${snap.currentWeightKg.toFixed(1)} kg`
  }
  return snap.breedName || '科学喂养体态记录'
})

onLoad((options: any) => {
  dogId.value = String(options?.dogId || '').trim()
  const momentParam = String(options?.moment || '').trim().toUpperCase()
  if (momentParam === 'MILESTONE' || momentParam === 'GOAL_REACHED' || momentParam === 'DAILY_CHECKIN') {
    activeMoment.value = momentParam
    void loadShare(momentParam)
  } else {
    void loadShare()
  }
})

onShareAppMessage(() => {
  const share = currentShare.value
  const snap = share?.snapshot
  const title = snap
    ? `${snap.dogName}${snap.badgeLabel}：${snap.headlineValue}，测测你家狗狗每天该喂多少克`
    : '测测你家狗狗的体态与每日科学饭量'
  return {
    title,
    path: share?.sharePath || '/pages/weight-goal-plan/share-landing',
    imageUrl: cachedPosterPath.value || undefined,
  }
})

onShareTimeline(() => {
  const share = currentShare.value
  const snap = share?.snapshot
  const title = snap
    ? `${snap.dogName}${snap.badgeLabel} · ${snap.headlineValue} | Setar赛文的食堂`
    : 'Setar赛文的食堂 · 30 秒测狗狗体态与每日饭量'
  return {
    title,
    query: share?.token ? `token=${encodeURIComponent(share.token)}` : '',
  }
})

async function loadShare(moment?: WeightShareMomentType) {
  if (!dogId.value) {
    loadError.value = '未找到狗狗档案'
    return
  }
  if (moment && shareCache.value[moment]) {
    activeMoment.value = moment
    cachedPosterPath.value = ''
    return
  }

  loading.value = true
  loadError.value = ''
  try {
    const res = await weightGoalPlanApi.createShare(dogId.value, moment)
    if (res.code === 0 && res.data) {
      const resolvedMoment = res.data.momentType
      activeMoment.value = resolvedMoment
      shareCache.value = {
        ...shareCache.value,
        [resolvedMoment]: res.data,
      }
      cachedPosterPath.value = ''
    } else {
      loadError.value = res.message || '生成分享卡片失败'
    }
  } catch (err: any) {
    loadError.value = err?.message || '生成分享卡片失败'
  } finally {
    loading.value = false
  }
}

function switchMoment(moment: WeightShareMomentType) {
  if (activeMoment.value === moment && shareCache.value[moment]) return
  activeMoment.value = moment
  void loadShare(moment)
}

function openGuestLandingPreview() {
  const share = currentShare.value
  const url = share?.sharePath || '/pages/weight-goal-plan/share-landing'
  uni.navigateTo({ url })
}

function loadCanvasImage(canvas: any, src: string): Promise<any | null> {
  if (!src) return Promise.resolve(null)
  return new Promise((resolve) => {
    uni.getImageInfo({
      src,
      success: (info) => {
        const img = canvas.createImage()
        img.onload = () => resolve(img)
        img.onerror = () => resolve(null)
        img.src = info.path || src
      },
      fail: () => resolve(null),
    })
  })
}

function drawRoundedRect(
  ctx: any,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

async function renderPosterTempFile(): Promise<string> {
  const share = currentShare.value
  if (!share) throw new Error('分享内容尚未准备好')

  const canvasNode: any = await new Promise((resolve, reject) => {
    const query = uni.createSelectorQuery().in(instance?.proxy as any)
    query
      .select('#weightPosterCanvas')
      .fields({ node: true, size: true }, () => {})
      .exec((res: any) => {
        const node = res?.[0]?.node
        if (node) resolve(node)
        else reject(new Error('画布初始化失败'))
      })
  })

  const W = 750
  const H = 1120
  canvasNode.width = W
  canvasNode.height = H
  const ctx = canvasNode.getContext('2d')

  // 1. 温润浅灰白底板
  ctx.fillStyle = '#F4F5F2'
  ctx.fillRect(0, 0, W, H)

  // 2. 杂志风主白卡
  const cardX = 48
  const cardY = 56
  const cardW = W - 96
  const cardH = H - 112
  ctx.fillStyle = '#FFFFFF'
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 44)
  ctx.fill()
  ctx.strokeStyle = 'rgba(30, 58, 47, 0.08)'
  ctx.lineWidth = 2
  ctx.stroke()

  // 3. 顶部身份区：头像 + 狗狗昵称 + 徽章胶囊
  const snap = share.snapshot
  const avatarX = cardX + 52
  const avatarY = cardY + 56
  const avatarSize = 92
  const avatarImg = await loadCanvasImage(canvasNode, avatarDisplayUrl.value)

  ctx.save()
  ctx.beginPath()
  ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  if (avatarImg) {
    ctx.drawImage(avatarImg, avatarX, avatarY, avatarSize, avatarSize)
  } else {
    ctx.fillStyle = '#EBF2EE'
    ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize)
    ctx.fillStyle = '#1E3A2F'
    ctx.font = 'bold 40px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(dogInitial.value, avatarX + avatarSize / 2, avatarY + avatarSize / 2)
  }
  ctx.restore()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#18201B'
  ctx.font = 'bold 34px sans-serif'
  ctx.fillText(snap.dogName.slice(0, 10), avatarX + avatarSize + 24, avatarY + 12)

  ctx.fillStyle = '#8C948A'
  ctx.font = '24px sans-serif'
  ctx.fillText('Setar赛文的食堂 · 体态记录', avatarX + avatarSize + 24, avatarY + 56)

  // 徽章胶囊
  ctx.font = 'bold 24px sans-serif'
  const tagText = snap.badgeLabel
  const tagW = Math.max(140, ctx.measureText(tagText).width + 44)
  const tagH = 52
  const tagX = cardX + cardW - 52 - tagW
  const tagY = avatarY + 20
  ctx.fillStyle = '#EBF2EE'
  drawRoundedRect(ctx, tagX, tagY, tagW, tagH, 26)
  ctx.fill()
  ctx.fillStyle = '#1E3A2F'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(tagText, tagX + tagW / 2, tagY + tagH / 2)

  // 4. 视觉中心大数字 + 正向副标题
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#1E3A2F'
  ctx.font = 'bold 96px sans-serif'
  ctx.fillText(snap.headlineValue, cardX + 52, cardY + 236)

  ctx.fillStyle = '#5C645B'
  ctx.font = '28px sans-serif'
  ctx.fillText(snap.subheadline.slice(0, 26), cardX + 52, cardY + 356)

  // 5. 极简留白趋势曲线
  const chartX = cardX + 52
  const chartY = cardY + 460
  const chartW = cardW - 104
  const chartH = 220

  ctx.fillStyle = '#F7F8F6'
  drawRoundedRect(ctx, chartX, chartY, chartW, chartH, 28)
  ctx.fill()

  const rawPts = snap.curvePoints.length >= 2 ? snap.curvePoints : [10, 9.8, 9.5]
  const minVal = Math.min(...rawPts)
  const maxVal = Math.max(...rawPts)
  const span = Math.max(0.4, maxVal - minVal)
  const low = minVal - span * 0.28
  const high = maxVal + span * 0.28
  const coords = rawPts.map((val, idx) => ({
    x: chartX + 44 + (idx / Math.max(1, rawPts.length - 1)) * (chartW - 88),
    y: chartY + 40 + (1 - (val - low) / (high - low)) * (chartH - 96),
  }))

  ctx.beginPath()
  ctx.strokeStyle = '#1E3A2F'
  ctx.lineWidth = 6
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  coords.forEach((pt, idx) => {
    if (idx === 0) ctx.moveTo(pt.x, pt.y)
    else ctx.lineTo(pt.x, pt.y)
  })
  ctx.stroke()

  coords.forEach((pt, idx) => {
    const isLast = idx === coords.length - 1
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, isLast ? 10 : 5, 0, Math.PI * 2)
    ctx.fillStyle = isLast ? '#2A7B53' : '#1E3A2F'
    ctx.fill()
  })

  ctx.fillStyle = '#8C948A'
  ctx.font = '22px sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'bottom'
  ctx.fillText(curveFooterText.value, chartX + 32, chartY + chartH - 22)
  if (snap.recordedAt) {
    ctx.textAlign = 'right'
    ctx.fillText(snap.recordedAt, chartX + chartW - 32, chartY + chartH - 22)
  }

  // 6. 分隔线 + 底部品牌与小程序码
  const footY = cardY + cardH - 228
  ctx.beginPath()
  ctx.strokeStyle = '#EEF0EC'
  ctx.lineWidth = 2
  ctx.moveTo(cardX + 52, footY)
  ctx.lineTo(cardX + cardW - 52, footY)
  ctx.stroke()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#18201B'
  ctx.font = 'bold 30px sans-serif'
  ctx.fillText('Setar赛文的食堂', cardX + 52, footY + 44)

  ctx.fillStyle = '#8C948A'
  ctx.font = '23px sans-serif'
  ctx.fillText('长按识别小程序码', cardX + 52, footY + 94)
  ctx.fillText('30 秒测测自家狗狗体态与每日饭量', cardX + 52, footY + 130)

  const qrSize = 148
  const qrX = cardX + cardW - 52 - qrSize
  const qrY = footY + 34
  const qrImg = await loadCanvasImage(canvasNode, qrDisplayUrl.value)
  if (qrImg) {
    ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize)
  } else {
    ctx.fillStyle = '#F4F5F2'
    drawRoundedRect(ctx, qrX, qrY, qrSize, qrSize, 20)
    ctx.fill()
    ctx.fillStyle = '#1E3A2F'
    ctx.font = 'bold 26px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('Setar', qrX + qrSize / 2, qrY + qrSize / 2)
  }

  return await new Promise<string>((resolve, reject) => {
    uni.canvasToTempFilePath({
      canvas: canvasNode,
      width: W,
      height: H,
      destWidth: W,
      destHeight: H,
      fileType: 'png',
      success: (res: any) => {
        if (res?.tempFilePath) resolve(res.tempFilePath)
        else reject(new Error('导出海报图片失败'))
      },
      fail: (err: any) => reject(new Error(err?.errMsg || '导出海报图片失败')),
    })
  })
}

async function handleSavePosterToAlbum() {
  if (savingPoster.value || !currentShare.value) return
  savingPoster.value = true
  try {
    const filePath = cachedPosterPath.value || (await renderPosterTempFile())
    cachedPosterPath.value = filePath
    await new Promise<void>((resolve, reject) => {
      uni.saveImageToPhotosAlbum({
        filePath,
        success: () => resolve(),
        fail: (err: any) => reject(err),
      })
    })
    uni.showToast({ title: '海报已保存，快去发朋友圈吧', icon: 'none' })
  } catch (err: any) {
    const msg = String(err?.errMsg || err?.message || '')
    if (msg.includes('auth') || msg.includes('deny') || msg.includes('authorize')) {
      uni.showModal({
        title: '需要相册权限',
        content: '允许保存到相册后，即可一键生成高清海报发朋友圈。',
        confirmText: '去开启',
        success: (modalRes) => {
          if (modalRes.confirm) {
            uni.openSetting({})
          }
        },
      })
    } else if (!msg.includes('cancel')) {
      uni.showToast({ title: '保存海报失败，请稍后再试', icon: 'none' })
    }
  } finally {
    savingPoster.value = false
  }
}
</script>

<style scoped lang="scss">
.ws-page {
  min-height: 100vh;
  background: #f4f5f2;
  padding: 24rpx 32rpx calc(64rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 28rpx;
}

.ws-seg-wrap {
  display: flex;
  justify-content: center;
}

.ws-seg {
  display: inline-flex;
  padding: 6rpx;
  border-radius: 22rpx;
  background: #e9ece6;
}

.ws-seg__item {
  padding: 12rpx 28rpx;
  border-radius: 18rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #6e766c;
  white-space: nowrap;
}

.ws-seg__item.active {
  background: #ffffff;
  color: #18201b;
  box-shadow: 0 2rpx 10rpx rgba(0, 0, 0, 0.06);
}

.ws-state-card {
  background: #ffffff;
  border-radius: 36rpx;
  padding: 80rpx 36rpx;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20rpx;
}

.ws-state-card__text {
  font-size: 26rpx;
  color: #6e766c;
}

.ws-retry-btn {
  padding: 0 36rpx;
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #ffffff;
  font-size: 24rpx;
}

.ws-poster {
  background: #ffffff;
  border-radius: 40rpx;
  padding: 44rpx 40rpx;
  border: 1rpx solid rgba(30, 58, 47, 0.07);
  box-shadow: 0 10rpx 36rpx rgba(20, 34, 26, 0.05);
  display: flex;
  flex-direction: column;
  gap: 36rpx;
}

.ws-poster__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.ws-poster__identity {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-width: 0;
}

.ws-poster__avatar,
.ws-poster__avatar-mono {
  width: 80rpx;
  height: 80rpx;
  border-radius: 999rpx;
  flex-shrink: 0;
}

.ws-poster__avatar-mono {
  background: #ebf2ee;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ws-poster__avatar-mono-text {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.ws-poster__identity-meta {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.ws-poster__name {
  font-size: 30rpx;
  font-weight: 700;
  color: #18201b;
}

.ws-poster__sub {
  font-size: 22rpx;
  color: #9ba298;
}

.ws-poster__tag {
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
  background: #ebf2ee;
  flex-shrink: 0;
}

.ws-poster__tag-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.ws-poster__hero {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 8rpx 0;
}

.ws-poster__big {
  font-size: 76rpx;
  font-weight: 700;
  line-height: 1.08;
  letter-spacing: -2rpx;
  color: #1e3a2f;
}

.ws-poster__desc {
  font-size: 25rpx;
  line-height: 1.5;
  color: #6e766c;
}

.ws-curve-box {
  background: #f7f8f6;
  border-radius: 26rpx;
  padding: 24rpx 28rpx 20rpx;
}

.ws-curve-track {
  position: relative;
  height: 120rpx;
  border-bottom: 1rpx dashed rgba(30, 58, 47, 0.12);
}

.ws-curve-dot {
  position: absolute;
  width: 12rpx;
  height: 12rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  transform: translate(-50%, -50%);
}

.ws-curve-dot--last {
  width: 18rpx;
  height: 18rpx;
  background: #2a7b53;
  box-shadow: 0 0 0 8rpx rgba(42, 123, 83, 0.16);
}

.ws-curve-foot {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ws-curve-foot__text,
.ws-curve-foot__date {
  font-size: 21rpx;
  color: #8c948a;
}

.ws-poster__foot {
  padding-top: 28rpx;
  border-top: 1rpx solid #f0f2ee;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.ws-poster__brand {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  flex: 1;
}

.ws-poster__brand-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #18201b;
}

.ws-poster__brand-sub {
  font-size: 21rpx;
  line-height: 1.45;
  color: #8c948a;
}

.ws-poster__qr-wrap {
  width: 112rpx;
  height: 112rpx;
  border-radius: 18rpx;
  background: #f4f5f2;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}

.ws-poster__qr {
  width: 108rpx;
  height: 108rpx;
}

.ws-poster__qr-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.ws-poster__qr-fallback-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.ws-actions {
  display: flex;
  gap: 20rpx;
}

.ws-btn {
  flex: 1;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 26rpx;
  font-size: 27rpx;
  font-weight: 600;
  margin: 0;
}

.ws-btn::after,
.ws-retry-btn::after {
  border: none;
}

.ws-btn--ghost {
  background: #ffffff;
  color: #18201b;
  border: 1rpx solid rgba(24, 32, 27, 0.1);
}

.ws-btn--pine {
  background: #1e3a2f;
  color: #ffffff;
}

.ws-preview-link {
  text-align: center;
  padding: 8rpx 0;
}

.ws-preview-link__text {
  font-size: 23rpx;
  color: #8c948a;
}

.ws-hidden-canvas {
  position: fixed;
  left: -9999px;
  top: -9999px;
  opacity: 0;
  pointer-events: none;
}
</style>
