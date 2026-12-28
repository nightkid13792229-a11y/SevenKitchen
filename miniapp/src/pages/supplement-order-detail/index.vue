<template>
  <view class="page">
    <view v-if="loading && !order" class="state"><text>加载中…</text></view>
    <view v-else-if="!order" class="state"><text>订单不存在</text></view>
    <template v-else>
      <view class="hero">
        <view class="hero-top">
          <text class="order-no">{{ order.orderNo }}</text>
          <view class="status-tags">
            <text class="status">{{ statusLabel(order.status) }}</text>
            <!-- 新售后不改订单状态：有未完结售后时单独挂「售后中/退款中」 -->
            <text v-if="openAftersaleLabel" class="status status--aftersale">
              {{ openAftersaleLabel }}
            </text>
          </view>
        </view>
        <text class="hero-date">{{ formatTime(order.createdAt) }}</text>
        <text v-if="isRefunded" class="hero-hint">
          退款 ¥{{ money(order.refundAmount) }} 已原路退回
        </text>
        <text v-else-if="order.status === 'PAID'" class="hero-hint">
          {{ order.packingDate ? `预计 ${order.packingDate} 发货` : '已付款，等待管理员排期' }}
        </text>
        <text v-else-if="order.packingDate" class="hero-hint">预计发货日 {{ order.packingDate }}</text>
      </view>

      <view class="card">
        <!-- 分装方案摘要卡 -->
        <view
          class="pack-plan-summary"
          :class="{ 'pack-plan-summary--multi': (order.portionMultiplier || 1) > 1 }"
        >
          <view class="pack-plan-summary-head">
            <text class="pack-plan-summary-title">
              {{ (order.portionMultiplier || 1) > 1 ? `分装方案：独立分装 ${order.portionMultiplier} 套` : '分装方案：合并装 1 套' }}
            </text>
            <text class="pack-plan-summary-count">共 {{ order.bagCount }} 袋</text>
          </view>
          <text v-if="orderPackSummarySub" class="pack-plan-summary-sub">{{ orderPackSummarySub }}</text>
        </view>

        <view class="card-title-row">
          <text class="card-title">补剂明细</text>
          <text class="card-title-tip">标有「整袋加入」直接全倒即可</text>
        </view>
        <view v-if="hasAdjustment" class="adjust-banner">
          <text class="adjust-banner-title">已为您审核并调整补剂</text>
          <text v-if="order.adjustmentNote" class="adjust-banner-note">
            调整说明：{{ order.adjustmentNote }}
          </text>
        </view>
        <view v-for="item in order.items || []" :key="item.id" class="item">
          <view class="item-main">
            <view class="item-head">
              <text class="item-name">{{ item.name }}</text>
              <text v-if="item.adjustedAt || item.originalItem" class="item-adjusted-tag">
                已调整
              </text>
              <text v-else-if="isItemSubstituted(item)" class="item-switched-tag">
                已换在售款 · 已重新换算用量
              </text>
            </view>
            <text class="item-sub">
              分装 {{ formatAmount(item.packedAmount) }}{{ item.unit }}<template v-if="item.bags > 1"> × {{ item.bags }} 套</template>
            </text>
            <text v-if="item.brand || item.productModel" class="item-source">
              {{ [item.brand, item.productModel].filter(Boolean).join(' · ') }}
            </text>
            <view
              v-if="itemActualUsageText(item)"
              class="item-usage-pill"
              :class="{ 'item-usage-pill--exact': !itemHasExtraPack(item) }"
            >
              <text class="item-usage-pill-text">{{ itemActualUsageText(item) }}</text>
            </view>
            <text v-if="item.originalItem" class="item-orig">
              原下单：{{ item.originalItem.name }}（分装 {{ formatAmount(item.originalItem.packedAmount) }}{{ item.originalItem.unit }}）
            </text>
          </view>
        </view>
        <view class="fee-line"><text>补剂商品小计</text><text>¥{{ money(order.amountSupplement) }}</text></view>
        <view class="fee-line"><text>分装服务费</text><text>¥{{ money(order.amountServiceFee) }}</text></view>
        <view v-if="order.amountPackaging > 0" class="fee-line"><text>包材费</text><text>¥{{ money(order.amountPackaging) }}</text></view>
        <view class="fee-line"><text>运费</text><text>{{ order.amountShipping > 0 ? `¥${money(order.amountShipping)}` : '包邮' }}</text></view>
        <view class="fee-line total">
          <text>{{ hasPriceDiff ? '原实付' : '合计' }}</text>
          <text>¥{{ money(order.amountTotal) }}</text>
        </view>
        <view v-if="(order.priceDiffRefundAmount || 0) > 0" class="fee-line fee-line--refund">
          <text>调品退差（{{ priceDiffHint }}）</text>
          <text>-¥{{ money(order.priceDiffRefundAmount) }}</text>
        </view>
        <view
          v-if="(order.priceDiffRefundAmount || 0) > 0 && order.adjustedAmountTotal !== null && order.adjustedAmountTotal !== undefined"
          class="fee-line fee-line--settled"
        >
          <text>实际结算</text>
          <text>¥{{ money(order.adjustedAmountTotal) }}</text>
        </view>
        <view v-else-if="(order.priceDiffSubsidyAmount || 0) > 0" class="fee-line fee-line--subsidy">
          <text>调品差价</text>
          <text>Setar赛文的食堂承担（无需补款）</text>
        </view>
      </view>

      <view class="card">
        <view class="card-title">收货信息</view>
        <view class="info"><text class="label">收件人</text><text>{{ order.receiverName }} {{ order.receiverPhone }}</text></view>
        <view class="info"><text class="label">地址</text><text class="address">{{ order.receiverRegion }} {{ order.receiverDetail }}</text></view>
        <button v-if="canChangeAddress" class="ghost-btn" @tap="changeAddress">修改收货地址</button>
        <view v-if="order.status === 'PACKED'" class="notice">已打包；改地址后需要重新打印面单。</view>
        <view v-if="order.trackingNumber" class="logistics-inline">
          <view class="logistics-head">
            <text class="logistics-title">{{
              carrierNameOf(order.carrierCode, '快递单号')
            }}</text>
            <text class="logistics-status">{{
              order.status === 'COMPLETED' ? '已完成' : order.status === 'AFTERSALE' ? '售后中' : '已发出'
            }}</text>
          </view>
          <view class="logistics-row">
            <text class="logistics-no">{{ order.trackingNumber }}</text>
            <view class="logistics-actions">
              <button
                v-if="canUseWechatLogistics"
                class="btn-track-logistics"
                @tap="openWechatLogistics"
              >
                查看物流
              </button>
              <button class="btn-copy-tracking" @tap="copyTrackingNumber">
                复制运单号
              </button>
            </view>
          </view>
          <view v-if="order.shippedAt" class="logistics-time">
            发货时间 {{ formatTime(order.shippedAt) }}
          </view>
        </view>
      </view>

      <view class="card" v-if="aftersales.length > 0">
        <view class="card-title">售后记录</view>
        <view v-for="item in aftersales" :key="item.id" class="aftersale-row">
          <view>
            <text class="aftersale-reason">{{ item.requestedReason }}</text>
            <text class="aftersale-sub">{{ item.caseNo }} · {{ aftersaleStatus(item.status) }}</text>
          </view>
          <text v-if="item.refundAmount !== null" class="aftersale-amount">¥{{ money(item.refundAmount) }}</text>
          <view v-if="item.requestedPhotos?.length" class="aftersale-photos">
            <image
              v-for="photo in item.requestedPhotos"
              :key="photo"
              :src="photo"
              mode="aspectFill"
              class="aftersale-photo"
              @tap="previewPhotos(item.requestedPhotos, photo)"
            />
          </view>
        </view>
      </view>

      <view class="actions">
        <CustomerServiceInlineButton
          class="cs-action-btn"
          label="客服"
          source-type="ORDER"
          :order-id="order.id"
          :order-no="order.orderNo"
          :title="`【补剂订单】${order.orderNo} · ${statusLabel(order.status)}`"
          :path="servicePath"
          :staff-target="serviceStaffTarget"
          image-url="/static/mall/prepack-explainer.jpg"
        />
        <button v-if="order.status === 'PENDING_PAYMENT'" class="primary-btn" :disabled="paying" @tap="pay">
          {{ paying ? '支付中…' : '去支付' }}
        </button>
        <button v-if="canCancel" class="ghost-btn" @tap="cancelOrder">取消订单</button>
        <button v-if="canApplyAftersale" class="ghost-btn" @tap="goAftersale">申请售后</button>
        <button v-if="order.status !== 'CANCELLED'" class="ghost-btn" @tap="repurchase">再次购买</button>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import {
  cancelSupplementOrder,
  fetchSupplementAftersales,
  fetchSupplementOrderDetail,
  saveSupplementPurchaseDraft,
  updateSupplementAddress,
  type SupplementAftersale,
  type SupplementOrder,
} from '../../api/supplements'
import { runSupplementPayment } from '../../utils/supplement-payment'
import { resolveSupplementUsageDisplay } from '../../utils/supplement-plan'
import {
  isWechatOnlinePaymentMethod,
  navigateToWechatLogistics,
} from '../../utils/wechat-logistics'
import { carrierNameOf } from '../../constants/carriers'
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue'

const orderId = ref('')
const order = ref<SupplementOrder | null>(null)
const aftersales = ref<SupplementAftersale[]>([])
const loading = ref(false)
const paying = ref(false)
const pendingAddress = ref(false)

const canChangeAddress = computed(() =>
  order.value ? ['PENDING_PAYMENT', 'PAID', 'PACKED'].includes(order.value.status) : false,
)
const servicePath = computed(() =>
  order.value?.id ? `/pages/supplement-order-detail/index?orderId=${encodeURIComponent(order.value.id)}` : '/pages/orders-list/index',
)
const serviceStaffTarget = computed(() =>
  order.value?.id ? `pages/staff-supplement-orders/detail?id=${encodeURIComponent(order.value.id)}` : 'pages/staff-supplement-orders/index',
)
const canCancel = computed(() =>
  order.value ? ['PENDING_PAYMENT', 'PAID'].includes(order.value.status) : false,
)
const canUseWechatLogistics = computed(() =>
  Boolean(order.value?.trackingNumber) &&
  isWechatOnlinePaymentMethod(order.value?.paymentMethod) &&
  order.value?.hasTransactionId !== false,
)
/** 钱已原路退回：订单履约状态可能仍是「已发货」，但顾客侧必须显示已退款 */
const isRefunded = computed(
  () => String(order.value?.refundStatus || '').toUpperCase() === 'SUCCESS',
)
const hasAdjustment = computed(() =>
  Boolean(
    order.value?.adjustedAt ||
      (order.value?.items || []).some((it) => Boolean(it.adjustedAt || it.originalItem)),
  ),
)
const hasPriceDiff = computed(
  () =>
    Number(order.value?.priceDiffRefundAmount || 0) > 0 ||
    Number(order.value?.priceDiffSubsidyAmount || 0) > 0,
)
const priceDiffHint = computed(() => {
  const s = String(order.value?.priceDiffRefundStatus || '').toUpperCase()
  if (s === 'SUCCESS') return '已原路退回'
  if (s === 'PENDING' || s === 'PROCESSING') return '原路退回中'
  if (s === 'OFFLINE_DONE') return '已由客服退还'
  if (s === 'OFFLINE_PENDING') return '将由客服退还'
  return '发货后自动原路退回'
})
const canApplyAftersale = computed(() =>
  order.value
    ? !isRefunded.value &&
      ['PACKED', 'SHIPPED', 'COMPLETED'].includes(order.value.status)
    : false,
)

/**
 * 售后独立于订单状态：订单还是「已发货/已完成」，但只要有未完结售后，
 * 就在状态旁边挂一个「售后中/退款中」，顾客一眼能看到。
 */
const openAftersaleLabel = computed(() => {
  const current = aftersales.value.find((item) =>
    ['PENDING', 'PROCESSING'].includes(item.status),
  )
  if (!current) return ''
  return current.requestType === 'REFUND' ? '退款中' : '售后中'
})

function money(value: number | null | undefined) {
  return Number(value || 0).toFixed(2)
}
function formatAmount(value: number) {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}
function isItemSubstituted(item: any): boolean {
  return Boolean(item?.sourceIngredientId && item.sourceIngredientId !== item.ingredientId)
}
function itemHasExtraPack(item: any): boolean {
  return resolveSupplementUsageDisplay(
    Number(item?.requestedAmount),
    Number(item?.packedAmount),
    item?.unit,
  ).showApproxUsage
}
const orderPackSummarySub = computed(() => {
  if (!order.value) return ''
  const parts: string[] = []
  if (order.value.recipeName) {
    parts.push(`适配「${order.value.recipeName}」`)
  }
  const snapWeight = Number(
    (order.value.items?.[0] as any)?.dosageSnapshot?.totalWeightG ?? 0,
  )
  if (Number.isFinite(snapWeight) && snapWeight > 0) {
    parts.push(`每套配约 ${(snapWeight / 1000).toFixed(2)} 公斤食材`)
  }
  const base = parts.join(' · ')
  if ((order.value.portionMultiplier || 1) > 1) {
    return base ? `${base}，做一次拆 1 套` : '独立分装，做一次拆 1 套'
  }
  return base
})

function itemActualUsageText(item: any): string {
  const packed = Number(item?.packedAmount)
  if (!Number.isFinite(packed) || packed <= 0) return ''
  const unit = item?.unit || ''
  const usage = resolveSupplementUsageDisplay(
    Number(item?.requestedAmount),
    packed,
    unit,
  )
  if (usage.showApproxUsage) {
    const prefix = Number(item?.bags) > 1 ? '每套使用' : '使用'
    return `${prefix}：${usage.approxAmountText}${unit}（其余为整装余量）`
  }
  const prefix = Number(item?.bags) > 1 ? '每套使用' : '单次使用'
  return `${prefix}：整袋加入`
}
function formatTime(value: string) {
  return value ? value.replace('T', ' ').slice(0, 16) : '—'
}
function statusLabel(value: string) {
  if (isRefunded.value) return '已退款'
  return (
    {
      PENDING_PAYMENT: '待付款',
      PAID: '已付款 · 待发货',
      PACKING: '待发货',
      PACKED: '待发货',
      SHIPPED: '已发货',
      COMPLETED: '已完成',
      CANCELLED: '已取消',
      AFTERSALE: '售后中',
    } as Record<string, string>
  )[value] || value
}
function aftersaleStatus(value: string) {
  return (
    {
      PENDING: '待受理',
      PROCESSING: '处理中',
      RESOLVED: '已解决',
      REJECTED: '已驳回',
      CANCELLED: '已撤回',
    } as Record<string, string>
  )[value] || value
}

function previewPhotos(photos: string[], current: string) {
  uni.previewImage({ urls: photos, current })
}

function copyTrackingNumber() {
  const tracking = String(order.value?.trackingNumber || '').trim()
  if (!tracking) return
  uni.setClipboardData({
    data: tracking,
    success: () => {
      uni.showToast({ title: '运单号已复制', icon: 'success' })
    },
  })
}

function openWechatLogistics() {
  const currentId = order.value?.id || orderId.value
  if (!currentId) return
  navigateToWechatLogistics({
    kind: 'supplement',
    orderId: currentId,
    trackingNumber: order.value?.trackingNumber || undefined,
  })
}

async function load() {
  loading.value = true
  try {
    const [detail, cases] = await Promise.all([
      fetchSupplementOrderDetail(orderId.value),
      fetchSupplementAftersales(orderId.value).catch(() => ({ code: 0, data: [] } as any)),
    ])
    if (detail.code === 0) order.value = detail.data
    else uni.showToast({ title: detail.message || '加载失败', icon: 'none' })
    if (cases.code === 0) aftersales.value = cases.data || []
  } finally {
    loading.value = false
  }
}

async function pay() {
  if (!order.value || paying.value) return
  paying.value = true
  try {
    const outcome = await runSupplementPayment(order.value.id)
    if (outcome === 'PAID') {
      uni.showToast({ title: '支付成功', icon: 'success' })
      await load()
    } else if (outcome === 'CANCELLED') {
      uni.showToast({ title: '已取消支付', icon: 'none' })
    } else if (outcome === 'MANUAL') {
      uni.showModal({ title: '暂不能在线支付', content: '我们会尽快联系你确认收款。', showCancel: false })
    } else {
      uni.showToast({ title: '支付失败，请重试', icon: 'none' })
    }
  } finally {
    paying.value = false
  }
}

function changeAddress() {
  pendingAddress.value = true
  uni.navigateTo({ url: '/pages/address-list/index?mode=select' })
}

async function onAddressSelected(payload: { addressId?: string }) {
  if (!pendingAddress.value || !payload?.addressId || !order.value) return
  pendingAddress.value = false
  const res = await updateSupplementAddress(order.value.id, { addressId: payload.addressId })
  if (res.code !== 0) {
    uni.showToast({ title: res.message || '改地址失败', icon: 'none' })
    return
  }
  uni.showModal({
    title: '地址已更新',
    content: res.data?.needsReprint ? '请重新打印面单，避免发错。' : '下次发货会使用新地址。',
    showCancel: false,
  })
  await load()
}

function cancelOrder() {
  if (!order.value) return
  const isPaid = order.value.status === 'PAID'
  uni.showModal({
    title: isPaid ? '申请全额退款' : '取消订单',
    content: isPaid ? '已付款未发货，确认后发起全额退款；退款成功才取消订单。' : '确认取消这笔未付款订单？',
    success: async (res) => {
      if (!res.confirm || !order.value) return
      const response = await cancelSupplementOrder(order.value.id, '顾客取消')
      if (response.code === 0) {
        uni.showToast({ title: isPaid ? '退款已提交' : '已取消', icon: 'success' })
        await load()
      } else {
        uni.showToast({ title: response.message || '取消失败', icon: 'none' })
      }
    },
  })
}

function goAftersale() {
  if (!order.value) return
  uni.navigateTo({ url: `/pages/supplement-aftersale/index?orderId=${encodeURIComponent(order.value.id)}` })
}

function repurchase() {
  if (!order.value) return
  const lines = (order.value.items || [])
    .filter((item) => item.ingredientId && Number(item.requestedAmount) > 0)
    .map((item) => ({
      ingredientId: item.ingredientId,
      amount: Number(item.requestedAmount),
      name: item.name,
      unit: item.unit,
      specText: [item.brand, item.productModel].filter(Boolean).join(' / '),
    }))
  if (lines.length === 0) return uni.showToast({ title: '没有可复购的补剂', icon: 'none' })
  saveSupplementPurchaseDraft({
    lines,
    recipeId: order.value.recipeId || undefined,
    recipeName: order.value.recipeName || undefined,
    dogId: order.value.dogId || undefined,
    dogName: order.value.dogName || undefined,
    portionMultiplier: order.value.portionMultiplier || 1,
    reorderFromOrderNo: order.value.orderNo,
  })
  uni.navigateTo({ url: '/pages/supplement-order/index' })
}

onLoad((options: any) => {
  orderId.value = options?.orderId || ''
  uni.$on('address-selected', onAddressSelected)
  if (orderId.value) load()
})

// 从「申请售后」页返回时重新拉一次：售后记录和「售后中/退款中」标签
// 要立刻出现，不能等用户退出重进。
let firstShow = true
onShow(() => {
  if (firstShow) {
    firstShow = false
    return
  }
  if (orderId.value) void load()
})

onUnload(() => uni.$off('address-selected', onAddressSelected))
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; padding: 16rpx 24rpx 80rpx; box-sizing: border-box; }
.state { padding-top: 200rpx; text-align: center; color: #909399; }
.hero { background: linear-gradient(140deg, #1e3a2f, #2b5040); color: #f7f3e8; border-radius: 20rpx; padding: 28rpx; margin-bottom: 20rpx; }
.hero-top { display: flex; justify-content: space-between; align-items: center; }
.order-no { font-size: 28rpx; font-weight: 600; }
.status-tags { display: flex; align-items: center; gap: 8rpx; }
.status { font-size: 24rpx; background: rgba(255,255,255,.16); padding: 6rpx 14rpx; border-radius: 20rpx; }
.status--aftersale { background: #d98d2b; color: #2b1a00; font-weight: 600; }
.hero-date, .hero-hint { display: block; margin-top: 12rpx; color: #cad6c9; font-size: 23rpx; }
.card { background: #fff; border-radius: 16rpx; padding: 24rpx; margin-bottom: 20rpx; }
.card-title-row { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 16rpx; }
.pack-plan-summary { margin-bottom: 18rpx; padding: 16rpx 18rpx; border-radius: 12rpx; background: #f5f6f8; border: 1rpx solid #e4e7ed; }
.pack-plan-summary--multi { background: #eef4ea; border-color: #cfe0c6; }
.pack-plan-summary-head { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; }
.pack-plan-summary-title { font-size: 24rpx; font-weight: 700; color: #1e3a2f; }
.pack-plan-summary-count { font-size: 22rpx; font-weight: 700; color: #1e3a2f; }
.pack-plan-summary-sub { display: block; margin-top: 6rpx; font-size: 21rpx; color: #4a554c; line-height: 1.45; }
.card-title-row .card-title { margin-bottom: 0; }
.card-title-tip { font-size: 21rpx; color: #a97c33; }
.card-title { font-size: 28rpx; font-weight: 600; margin-bottom: 16rpx; }
.item { display: flex; justify-content: space-between; padding: 14rpx 0; border-bottom: 1rpx solid #f0f2f5; }
.item-main { flex: 1; }
.adjust-banner { margin-bottom: 16rpx; padding: 16rpx 18rpx; border-radius: 12rpx; background: #f4f7f1; border: 1rpx solid #dce5d5; }
.adjust-banner-title { display: block; font-size: 25rpx; font-weight: 600; color: #1e3a2f; }
.adjust-banner-note { display: block; margin-top: 8rpx; font-size: 23rpx; line-height: 1.5; color: #4a554c; }
.item-head { display: flex; align-items: center; gap: 10rpx; flex-wrap: wrap; }
.item-adjusted-tag { padding: 2rpx 12rpx; border-radius: 999rpx; font-size: 20rpx; font-weight: 600; background: #eef3ea; color: #2b5040; }
.item-switched-tag { padding: 2rpx 12rpx; border-radius: 8rpx; font-size: 20rpx; font-weight: 600; background: #fdf3e3; color: #a97c33; }
.item-name { display: block; font-size: 27rpx; font-weight: 600; color: #26261f; }
.item-sub { display: block; color: #1e3a2f; font-size: 23rpx; font-weight: 500; margin-top: 4rpx; }
.item-source { display: block; color: #7a8078; font-size: 22rpx; margin-top: 4rpx; }
.item-usage-pill { display: inline-block; margin-top: 8rpx; padding: 6rpx 14rpx; border-radius: 8rpx; background: #f4f7ec; }
.item-usage-pill--exact { background: #f5f6f8; }
.item-usage-pill-text { font-size: 22rpx; color: #1e3a2f; font-weight: 500; }
.item-usage-pill--exact .item-usage-pill-text { color: #606266; font-weight: 400; }
.item-orig { display: block; color: #a19b82; font-size: 21rpx; margin-top: 4rpx; }
.fee-line { display: flex; justify-content: space-between; padding: 10rpx 0; font-size: 25rpx; color: #606266; }
.fee-line--refund { color: #2b5040; font-weight: 600; }
.fee-line--settled { color: #1e3a2f; font-weight: 700; font-size: 28rpx; }
.fee-line--subsidy { color: #a97c33; font-weight: 500; }
.fee-line.total { border-top: 1rpx solid #eee; margin-top: 8rpx; padding-top: 16rpx; font-size: 30rpx; font-weight: 600; color: #303133; }
.info { display: flex; gap: 16rpx; padding: 8rpx 0; font-size: 26rpx; }
.label { color: #909399; flex: 0 0 100rpx; }
.address { flex: 1; line-height: 1.5; }
.notice { margin-top: 12rpx; padding: 12rpx; background: #fdf6ec; color: #b88230; font-size: 23rpx; border-radius: 8rpx; }
.logistics-inline { margin-top: 16rpx; padding: 20rpx 22rpx; border-radius: 16rpx; background: #f7f9f1; border: 1rpx solid #e9edda; }
.logistics-head { display: flex; align-items: center; gap: 12rpx; }
.logistics-title { font-size: 24rpx; font-weight: 700; color: #2f4f3d; }
.logistics-status { font-size: 20rpx; color: #7a8a6a; }
.logistics-row { display: flex; align-items: center; justify-content: space-between; gap: 14rpx; margin-top: 10rpx; }
.logistics-no { flex: 1; min-width: 0; font-size: 24rpx; color: #26261f; letter-spacing: 0.4rpx; word-break: break-all; }
.logistics-actions { flex-shrink: 0; display: flex; align-items: center; gap: 10rpx; }
.btn-track-logistics { flex-shrink: 0; margin: 0; padding: 4rpx 16rpx; border-radius: 8rpx; border: 1rpx solid #2f4f3d; background: #2f4f3d; color: #ffffff; font-size: 20rpx; line-height: 1.5; }
.btn-track-logistics::after { border: none; }
.btn-copy-tracking { flex-shrink: 0; margin: 0; padding: 4rpx 14rpx; border-radius: 8rpx; border: 1rpx solid #dfe3d0; background: #ffffff; color: #2f4f3d; font-size: 20rpx; line-height: 1.5; }
.btn-copy-tracking::after { border: none; }
.logistics-time { margin-top: 8rpx; font-size: 20rpx; color: #9a9a86; }
.aftersale-row { display: flex; justify-content: space-between; padding: 12rpx 0; border-bottom: 1rpx solid #f2f2f2; }
.aftersale-reason { display: block; font-size: 26rpx; }
.aftersale-sub { display: block; color: #909399; font-size: 22rpx; margin-top: 4rpx; }
.aftersale-photos { display: flex; gap: 8rpx; margin-top: 8rpx; }
.aftersale-photo { width: 92rpx; height: 92rpx; border-radius: 8rpx; }
.aftersale-amount { font-size: 26rpx; color: #b88230; }
.actions { display: flex; flex-direction: column; gap: 16rpx; margin-top: 10rpx; }
.cs-action-btn { width: 100%; }
.primary-btn, .ghost-btn { width: 100%; border-radius: 44rpx; font-size: 28rpx; }
.primary-btn { background: #409eff; color: #fff; }
.ghost-btn { background: #ecf5ff; color: #409eff; }
</style>
