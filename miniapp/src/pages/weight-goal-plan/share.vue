<template>
  <view class="ws-page">
    <!-- 顶部时刻切换器：仅当解锁了阶段/目标达成（或有多个可切换时刻）时展示，未解锁项温和置灰防虚假海报 -->
    <view v-if="unlockedMoments.length > 1" class="ws-seg-wrap">
      <view class="ws-seg">
        <text
          v-for="item in MOMENT_OPTIONS"
          :key="item.key"
          class="ws-seg__item"
          :class="{
            active: activeMoment === item.key,
            locked: !isMomentUnlocked(item.key),
          }"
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

        <!-- 极简曲线视觉预览（iOS 安全 SVG Data URI 平滑连线 + 圆点，所见即所得） -->
        <view class="ws-curve-box">
          <image
            class="ws-curve-svg"
            :src="previewCurveSvgDataUri"
            mode="scaleToFill"
          />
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
              <text class="ws-poster__qr-fallback-text">二维码加载中</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 双分享通道：转发微信好友 / 保存高清海报发朋友圈 -->
      <view class="ws-actions">
        <button
          class="ws-btn ws-btn--ghost"
          :class="{ 'ws-btn--disabled': loading }"
          :disabled="loading"
          open-type="share"
        >
          发给微信好友
        </button>
        <button
          class="ws-btn ws-btn--pine"
          :class="{ 'ws-btn--disabled': savingPoster || loading }"
          :disabled="savingPoster || loading"
          @tap="handleSavePosterToAlbum"
        >
          {{ savingPoster ? '生成海报中...' : '保存海报发朋友圈' }}
        </button>
      </view>

      <!-- 底部安静辅助链接：预览好友落地页 & 一键停止历史分享 -->
      <view class="ws-aux-links">
        <text class="ws-aux-link" @tap="openGuestLandingPreview">预览好友点开后的页面 ›</text>
        <text class="ws-aux-dot">·</text>
        <text class="ws-aux-link ws-aux-link--muted" @tap="handleRevokeShares">停止已发出的分享</text>
      </view>
    </template>

    <!-- 离屏 2D 画布（不混用 canvas-id，不加 opacity:0，防真机合成器跳过渲染导出白图） -->
    <canvas
      id="weightPosterCanvas"
      type="2d"
      class="ws-offscreen-canvas"
      style="width: 375px; height: 560px;"
    />
    <canvas
      id="weightShareCardCanvas"
      type="2d"
      class="ws-offscreen-canvas"
      style="width: 375px; height: 300px;"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref } from 'vue'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import { trackShareAction } from '../../utils/telemetry'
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
const unlockedMoments = ref<WeightShareMomentType[]>(['DAILY_CHECKIN'])
const shareCache = ref<Record<string, WeightAchievementShareView>>({})
const lastValidShare = ref<WeightAchievementShareView | null>(null)
const loading = ref(false)
const loadError = ref('')
const savingPoster = ref(false)
const cachedPosterPath = ref('')
const cachedFriendCardPath = ref('')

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

function isMomentUnlocked(moment: WeightShareMomentType): boolean {
  return unlockedMoments.value.includes(moment)
}

/** 真实曲线坐标归一化（仅 1 个点时绘制平稳水平基准线 + 单点，绝不伪造假下降折线） */
function buildNormalizedCurveCoords(
  rawPoints: number[],
  boxW: number,
  boxH: number,
  padX: number,
  padTop: number,
  padBottom: number,
): Array<{ x: number; y: number }> {
  const valid = rawPoints.filter((n) => Number.isFinite(n) && n > 0)
  const usableW = Math.max(10, boxW - padX * 2)
  const usableH = Math.max(10, boxH - padTop - padBottom)
  if (valid.length <= 1) {
    const midY = Math.round(padTop + usableH * 0.5)
    return [{ x: Math.round(padX + usableW * 0.5), y: midY }]
  }
  const minVal = Math.min(...valid)
  const maxVal = Math.max(...valid)
  const span = Math.max(0.3, maxVal - minVal)
  const low = minVal - span * 0.25
  const high = maxVal + span * 0.25
  return valid.map((val, idx) => ({
    x: Math.round(padX + (idx / (valid.length - 1)) * usableW),
    y: Math.round(padTop + (1 - (val - low) / (high - low)) * usableH),
  }))
}

const previewCurveSvgDataUri = computed(() => {
  const pts = currentShare.value?.snapshot?.curvePoints || []
  const W = 520
  const H = 120
  const coords = buildNormalizedCurveCoords(pts, W, H, 28, 22, 22)
  let bodySvg = `<line x1="24" y1="${H - 18}" x2="${W - 24}" y2="${H - 18}" stroke="#DCE2DA" stroke-width="1.5" stroke-dasharray="5 5" />`

  if (coords.length === 1) {
    const y = coords[0].y
    bodySvg += `<line x1="36" y1="${y}" x2="${W - 36}" y2="${y}" stroke="#C8D4CC" stroke-width="3" stroke-linecap="round" />`
    bodySvg += `<circle cx="${coords[0].x}" cy="${y}" r="8" fill="#2A7B53" />`
  } else {
    const poly = coords.map((p) => `${p.x},${p.y}`).join(' ')
    bodySvg += `<polyline fill="none" stroke="#1E3A2F" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" points="${poly}" />`
    coords.forEach((p, idx) => {
      const isLast = idx === coords.length - 1
      bodySvg += isLast
        ? `<circle cx="${p.x}" cy="${p.y}" r="7.5" fill="#2A7B53" />`
        : `<circle cx="${p.x}" cy="${p.y}" r="4" fill="#1E3A2F" />`
    })
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${bodySvg}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
})

const curveFooterText = computed(() => {
  const snap = currentShare.value?.snapshot
  if (!snap) return ''
  if (snap.planMode === 'PUPPY_BODY_CONDITION') {
    return '正餐足量生长 · 零零食温和控体态'
  }
  if (snap.startWeightKg && snap.currentWeightKg && Math.abs(snap.startWeightKg - snap.currentWeightKg) >= 0.05) {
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

// 注意：主人制卡页不注册 onShareTimeline（微信原生朋友圈只能打开当前页本身，好友无主人权限会报错）；
// 主人发朋友圈统一走「保存高清海报发朋友圈」，公开页 share-landing.vue 承载原生 onShareTimeline。
onShareAppMessage(() => {
  trackShareAction('app_message', 'pages/weight-goal-plan/share', {
    moment: activeMoment.value,
  })
  const share = currentShare.value || lastValidShare.value
  const snap = share?.snapshot
  const title = snap
    ? `${snap.dogName}${snap.badgeLabel}：${snap.headlineValue}，30 秒测测你家狗狗每天喂多少克`
    : '30 秒测测你家狗狗的体态与每日科学饭量'
  return {
    title,
    path: share?.sharePath || '/pages/weight-goal-plan/share-landing',
    imageUrl: cachedFriendCardPath.value || undefined,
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
    cachedFriendCardPath.value = ''
    void prepareFriendShareCover()
    return
  }

  loading.value = true
  loadError.value = ''
  try {
    const res = await weightGoalPlanApi.createShare(dogId.value, moment)
    if (res.code === 0 && res.data) {
      const resolvedMoment = res.data.momentType
      if (Array.isArray(res.data.availableMoments) && res.data.availableMoments.length > 0) {
        unlockedMoments.value = res.data.availableMoments
      }
      activeMoment.value = resolvedMoment
      shareCache.value = {
        ...shareCache.value,
        [resolvedMoment]: res.data,
      }
      lastValidShare.value = res.data
      cachedPosterPath.value = ''
      cachedFriendCardPath.value = ''
      void nextTick(() => {
        void prepareFriendShareCover()
      })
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
  if (!isMomentUnlocked(moment)) {
    const tip =
      moment === 'GOAL_REACHED'
        ? '达成目标体态后自动点亮这张纪念卡'
        : '控重进度满 25% 后自动点亮阶段纪念卡'
    uni.showToast({ title: tip, icon: 'none' })
    return
  }
  if (activeMoment.value === moment && shareCache.value[moment]) return
  activeMoment.value = moment
  void loadShare(moment)
}

function openGuestLandingPreview() {
  const share = currentShare.value || lastValidShare.value
  const url = share?.sharePath || '/pages/weight-goal-plan/share-landing'
  uni.navigateTo({ url })
}

function handleRevokeShares() {
  if (!dogId.value) return
  uni.showModal({
    title: '停止已发出的分享',
    content: '停止后，此前转发给好友或朋友圈的体重纪念卡链接将立即失效；你随时可以重新生成新的卡片。',
    confirmText: '确认停止',
    confirmColor: '#B94F3A',
    success: async (res) => {
      if (!res.confirm) return
      try {
        await weightGoalPlanApi.revokeAllShares(dogId.value)
        shareCache.value = {}
        lastValidShare.value = null
        cachedPosterPath.value = ''
        cachedFriendCardPath.value = ''
        uni.showToast({ title: '已停止此前发出的分享', icon: 'none' })
        void loadShare(activeMoment.value)
      } catch (err: any) {
        uni.showToast({ title: err?.message || '操作失败，请稍后重试', icon: 'none' })
      }
    },
  })
}

function queryCanvasNode(selector: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const query = uni.createSelectorQuery().in(instance?.proxy as any)
    query
      .select(selector)
      .fields({ node: true, size: true }, () => {})
      .exec((res: any) => {
        const node = res?.[0]?.node
        if (node) resolve(node)
        else reject(new Error('画布初始化失败'))
      })
  })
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

function drawRoundedRect(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function fitTextToWidth(ctx: any, text: string, maxWidth: number): string {
  const clean = String(text || '')
  if (!clean || maxWidth <= 0) return ''
  if (ctx.measureText(clean).width <= maxWidth) return clean
  let out = clean
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1)
  }
  return `${out}…`
}

function wrapCanvasText(ctx: any, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = Array.from(String(text || ''))
  const lines: string[] = []
  let current = ''
  for (let i = 0; i < chars.length; i++) {
    const next = current + chars[i]
    if (ctx.measureText(next).width > maxWidth && current.length > 0) {
      if (lines.length + 1 >= maxLines) {
        lines.push(fitTextToWidth(ctx, current + chars.slice(i).join(''), maxWidth))
        return lines
      }
      lines.push(current)
      current = chars[i]
    } else {
      current = next
    }
  }
  if (current) lines.push(current)
  return lines
}

function waitNextFrame(ms = 60): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 静默渲染 5:4 微信好友转发封面（750×600，不含顶部切换器与按钮） */
async function prepareFriendShareCover(): Promise<void> {
  const share = currentShare.value
  if (!share) return
  try {
    const canvasNode = await queryCanvasNode('#weightShareCardCanvas')
    const logicalW = 750
    const logicalH = 600
    const dpr = 2
    canvasNode.width = logicalW * dpr
    canvasNode.height = logicalH * dpr
    const ctx = canvasNode.getContext('2d')
    ctx.scale(dpr, dpr)

    ctx.fillStyle = '#F4F5F2'
    ctx.fillRect(0, 0, logicalW, logicalH)

    const cardX = 32
    const cardY = 28
    const cardW = logicalW - 64
    const cardH = logicalH - 56
    ctx.fillStyle = '#FFFFFF'
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36)
    ctx.fill()

    const snap = share.snapshot
    ctx.font = 'bold 24px sans-serif'
    const tagText = snap.badgeLabel
    const tagW = Math.min(220, Math.max(132, ctx.measureText(tagText).width + 40))
    const tagH = 48
    const tagX = cardX + cardW - 44 - tagW
    const tagY = cardY + 46
    ctx.fillStyle = '#EBF2EE'
    drawRoundedRect(ctx, tagX, tagY, tagW, tagH, 24)
    ctx.fill()
    ctx.fillStyle = '#1E3A2F'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(fitTextToWidth(ctx, tagText, tagW - 24), tagX + tagW / 2, tagY + tagH / 2)

    const textStartX = cardX + 44
    const maxHeadW = Math.max(120, tagX - textStartX - 20)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = '#18201B'
    ctx.font = 'bold 34px sans-serif'
    ctx.fillText(fitTextToWidth(ctx, snap.dogName, maxHeadW), textStartX, cardY + 48)

    ctx.fillStyle = '#1E3A2F'
    ctx.font = 'bold 92px sans-serif'
    ctx.fillText(fitTextToWidth(ctx, snap.headlineValue, cardW - 88), textStartX, cardY + 150)

    ctx.fillStyle = '#5C645B'
    ctx.font = '26px sans-serif'
    const lines = wrapCanvasText(ctx, snap.subheadline, cardW - 88, 2)
    lines.forEach((line, idx) => {
      ctx.fillText(line, textStartX, cardY + 272 + idx * 36)
    })

    // 底部行动提示条
    const stripY = cardY + cardH - 110
    ctx.fillStyle = '#F4F7F5'
    drawRoundedRect(ctx, textStartX, stripY, cardW - 88, 68, 20)
    ctx.fill()
    ctx.fillStyle = '#1E3A2F'
    ctx.font = 'bold 24px sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText('点开 30 秒测测你家狗狗体态与每日饭量 ›', textStartX + 24, stripY + 34)

    await waitNextFrame(60)
    const tempPath = await new Promise<string>((resolve, reject) => {
      uni.canvasToTempFilePath({
        canvas: canvasNode,
        width: logicalW * dpr,
        height: logicalH * dpr,
        destWidth: logicalW,
        destHeight: logicalH,
        fileType: 'png',
        success: (r: any) => (r?.tempFilePath ? resolve(r.tempFilePath) : reject(new Error('empty'))),
        fail: (e: any) => reject(e),
      })
    })
    if (currentShare.value?.token === share.token) {
      cachedFriendCardPath.value = tempPath
    }
  } catch {
    // 静默降级为微信默认截图，不阻断好友转发
  }
}

async function renderPosterTempFile(): Promise<string> {
  const share = currentShare.value
  if (!share) throw new Error('分享内容尚未准备好')

  const canvasNode = await queryCanvasNode('#weightPosterCanvas')
  const qrImg = await loadCanvasImage(canvasNode, qrDisplayUrl.value)
  if (!qrImg) {
    throw new Error('QR_CODE_UNAVAILABLE')
  }

  const W = 750
  const H = 1120
  const dpr = 2
  canvasNode.width = W * dpr
  canvasNode.height = H * dpr
  const ctx = canvasNode.getContext('2d')
  ctx.scale(dpr, dpr)

  // 1. 温润浅灰白底板
  ctx.fillStyle = '#F4F5F2'
  ctx.fillRect(0, 0, W, H)

  // 2. 杂志风主白卡
  const cardX = 48
  const cardY = 56
  const cardW = W - 96
  const cardH = H - 112
  const innerX = cardX + 52
  const innerW = cardW - 104
  ctx.fillStyle = '#FFFFFF'
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 44)
  ctx.fill()
  ctx.strokeStyle = 'rgba(30, 58, 47, 0.08)'
  ctx.lineWidth = 2
  ctx.stroke()

  // 3. 先算右侧徽章胶囊宽度，确保左侧昵称与品牌小字严格限宽、绝不撞字
  const snap = share.snapshot
  const avatarX = innerX
  const avatarY = cardY + 56
  const avatarSize = 88

  ctx.font = 'bold 23px sans-serif'
  const tagText = snap.badgeLabel
  const tagW = Math.min(216, Math.max(136, ctx.measureText(tagText).width + 40))
  const tagH = 50
  const tagX = cardX + cardW - 52 - tagW
  const tagY = avatarY + 18
  ctx.fillStyle = '#EBF2EE'
  drawRoundedRect(ctx, tagX, tagY, tagW, tagH, 25)
  ctx.fill()
  ctx.fillStyle = '#1E3A2F'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(fitTextToWidth(ctx, tagText, tagW - 24), tagX + tagW / 2, tagY + tagH / 2)

  // 头像绘制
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
    ctx.font = 'bold 38px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(dogInitial.value, avatarX + avatarSize / 2, avatarY + avatarSize / 2)
  }
  ctx.restore()

  const metaX = avatarX + avatarSize + 20
  const maxMetaW = Math.max(100, tagX - metaX - 16)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#18201B'
  ctx.font = 'bold 32px sans-serif'
  ctx.fillText(fitTextToWidth(ctx, snap.dogName, maxMetaW), metaX, avatarY + 10)

  ctx.fillStyle = '#8C948A'
  ctx.font = '22px sans-serif'
  ctx.fillText(fitTextToWidth(ctx, 'Setar赛文的食堂', maxMetaW), metaX, avatarY + 52)

  // 4. 视觉中心大数字 + 自动折行副标题（绝不溢出白卡右边界或劈出半截残句）
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#1E3A2F'
  ctx.font = 'bold 92px sans-serif'
  ctx.fillText(fitTextToWidth(ctx, snap.headlineValue, innerW), innerX, cardY + 224)

  ctx.fillStyle = '#5C645B'
  ctx.font = '27px sans-serif'
  const subLines = wrapCanvasText(ctx, snap.subheadline, innerW, 2)
  subLines.forEach((line, idx) => {
    ctx.fillText(line, innerX, cardY + 344 + idx * 38)
  })

  // 5. 极简留白真实趋势曲线（仅 1 条记录时绘水平基准线 + 单点，绝不伪造下降假数据）
  const chartX = innerX
  const chartY = cardY + 456
  const chartW = innerW
  const chartH = 220

  ctx.fillStyle = '#F7F8F6'
  drawRoundedRect(ctx, chartX, chartY, chartW, chartH, 28)
  ctx.fill()

  const coords = buildNormalizedCurveCoords(snap.curvePoints, chartW, chartH, 44, 40, 56).map(
    (pt) => ({ x: chartX + pt.x, y: chartY + pt.y }),
  )

  if (coords.length === 1) {
    ctx.beginPath()
    ctx.strokeStyle = '#C8D4CC'
    ctx.lineWidth = 4
    ctx.lineCap = 'round'
    ctx.moveTo(chartX + 44, coords[0].y)
    ctx.lineTo(chartX + chartW - 44, coords[0].y)
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(coords[0].x, coords[0].y, 10, 0, Math.PI * 2)
    ctx.fillStyle = '#2A7B53'
    ctx.fill()
  } else {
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
  }

  ctx.fillStyle = '#8C948A'
  ctx.font = '21px sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'bottom'
  ctx.fillText(fitTextToWidth(ctx, curveFooterText.value, chartW - 220), chartX + 32, chartY + chartH - 20)
  if (snap.recordedAt) {
    ctx.textAlign = 'right'
    ctx.fillText(snap.recordedAt, chartX + chartW - 32, chartY + chartH - 20)
  }

  // 6. 分隔线 + 底部品牌与真实小程序码
  const footY = cardY + cardH - 224
  ctx.beginPath()
  ctx.strokeStyle = '#EEF0EC'
  ctx.lineWidth = 2
  ctx.moveTo(innerX, footY)
  ctx.lineTo(cardX + cardW - 52, footY)
  ctx.stroke()

  const qrSize = 144
  const qrX = cardX + cardW - 52 - qrSize
  const qrY = footY + 34
  const footTextMaxW = Math.max(200, qrX - innerX - 24)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#18201B'
  ctx.font = 'bold 29px sans-serif'
  ctx.fillText('Setar赛文的食堂', innerX, footY + 42)

  ctx.fillStyle = '#8C948A'
  ctx.font = '22px sans-serif'
  ctx.fillText(fitTextToWidth(ctx, '长按识别小程序码', footTextMaxW), innerX, footY + 90)
  ctx.fillText(fitTextToWidth(ctx, '30 秒测自家狗狗体态与每日饭量', footTextMaxW), innerX, footY + 124)

  ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize)

  await waitNextFrame(60)
  return await new Promise<string>((resolve, reject) => {
    uni.canvasToTempFilePath({
      canvas: canvasNode,
      width: W * dpr,
      height: H * dpr,
      destWidth: W * dpr,
      destHeight: H * dpr,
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
    if (msg === 'QR_CODE_UNAVAILABLE') {
      uni.showToast({ title: '小程序码加载中，请检查网络后重试', icon: 'none' })
    } else if (msg.includes('auth') || msg.includes('deny') || msg.includes('authorize')) {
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

.ws-seg__item.locked {
  color: #aeb5ac;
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
  flex: 1;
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
  flex: 1;
}

.ws-poster__name {
  font-size: 30rpx;
  font-weight: 700;
  color: #18201b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ws-poster__sub {
  font-size: 22rpx;
  color: #9ba298;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  white-space: nowrap;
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
  padding: 20rpx 24rpx 18rpx;
}

.ws-curve-svg {
  width: 100%;
  height: 128rpx;
  display: block;
}

.ws-curve-foot {
  margin-top: 10rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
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
  padding: 8rpx;
  text-align: center;
}

.ws-poster__qr-fallback-text {
  font-size: 19rpx;
  color: #8c948a;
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

.ws-btn--disabled {
  opacity: 0.55;
}

.ws-aux-links {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  padding: 8rpx 0;
}

.ws-aux-link {
  font-size: 23rpx;
  color: #6e766c;
}

.ws-aux-link--muted {
  color: #9ba298;
}

.ws-aux-dot {
  font-size: 22rpx;
  color: #c5cbc2;
}

.ws-offscreen-canvas {
  position: fixed;
  left: -9999px;
  top: 0;
  pointer-events: none;
}
</style>
