<template>
  <view class="page">
    <view v-if="loading && orders.length === 0" class="loading">
      <text class="loading-text">加载中…</text>
    </view>

    <!-- 空态：补上出口，否则用户到这一页就没有下一步可点 -->
    <view v-else-if="orders.length === 0" class="empty-state">
      <text class="empty-title">还没有补剂订单</text>
      <text class="empty-desc">补剂从 DIY 制作单购买。先在「我的制作单」里打开一份，再点「购买预分装补剂」。</text>
      <button class="empty-action" @tap="goToDiySheetList">去我的制作单</button>
    </view>

    <template v-else>
      <view v-for="order in orders" :key="order.id" class="order-card">
        <view class="order-head">
          <text class="order-no">{{ order.orderNo }}</text>
          <text class="order-status" :class="statusClass(order.status)">
            {{ statusLabel(order.status) }}
          </text>
        </view>

        <view class="order-body">
          <view v-for="item in order.items" :key="item.id" class="item-row">
            <text class="item-name">{{ item.name }}</text>
            <text class="item-amount">{{ formatAmount(item.packedAmount) }}{{ item.unit }}</text>
            <text class="item-price">¥{{ item.price.toFixed(2) }}</text>
          </view>
        </view>

        <view v-if="order.trackingNumber" class="order-line">
          <text class="line-label">快递</text>
          <text class="line-value">{{ order.carrierCode || '' }} {{ order.trackingNumber }}</text>
        </view>

        <view v-if="order.aftersaleType || order.hasOpenAftersale" class="order-line">
          <text class="line-label">售后</text>
          <text class="line-value warn">
            {{ order.hasOpenAftersale ? (order.openAftersaleLabel || '售后中') : (order.aftersaleType === 'REFUND' ? '退款' : '免费补发') }}{{
              order.aftersaleReason ? ' · ' + order.aftersaleReason : ''
            }}
          </text>
        </view>

        <view class="order-foot">
          <text class="order-time">{{ formatTime(order.createdAt) }}</text>
          <text class="order-total">
            共 {{ order.bagCount }} 袋 · 实付
            <text class="order-amount">¥{{ order.amountTotal.toFixed(2) }}</text>
          </text>
        </view>

        <view class="order-actions">
          <button
            v-if="order.status === 'PENDING_PAYMENT'"
            class="pay-btn"
            :disabled="payingId === order.id"
            @tap="handlePay(order)"
          >
            <text class="pay-btn-text">{{ payingId === order.id ? '支付中…' : '去支付' }}</text>
          </button>
          <button
            v-if="['PENDING_PAYMENT', 'PAID'].includes(order.status)"
            class="secondary-btn"
            @tap="handleCancel(order)"
          >取消订单</button>
          <button
            v-if="canChangeAddress(order.status)"
            class="secondary-btn"
            @tap="handleChangeAddress(order)"
          >改地址</button>
          <button
            v-if="canApplyAftersale(order.status)"
            class="secondary-btn"
            @tap="goAftersale(order)"
          >申请售后</button>
          <button
            v-if="order.status !== 'CANCELLED'"
            class="secondary-btn"
            @tap="handleRepurchase(order)"
          >再次购买</button>
        </view>
      </view>

      <view v-if="hasMore" class="load-more" @tap="loadMore">
        <text class="load-more-text">{{ loading ? '加载中…' : '加载更多' }}</text>
      </view>
    </template>

    <!--
      客服入口：2026-09-22 补齐。
      补剂是「确认收款后分装发货」，用户等待期会想催单；而成品订单页早就有这个入口，
      补剂订单页一直没有，属于两个页面之间的不一致。
    -->
    <view class="customer-service-bottom-bar">
      <CustomerServiceInlineButton
        class="customer-service-bottom-action"
        text-link
        label="没找到对应订单？找Seven爸 ›"
        source-type="GENERAL"
        title="【补剂订单查询】我的补剂订单"
        path="/pages/supplement-orders/index"
        staff-target="pages/staff-supplement-orders/index"
      />
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import {
  onLoad,
  onPullDownRefresh,
  onReachBottom,
  onShow,
  onUnload,
} from '@dcloudio/uni-app'
import {
  cancelSupplementOrder,
  fetchSupplementOrders,
  saveSupplementPurchaseDraft,
  SUPPLEMENT_ORDER_STATUS_LABELS,
  updateSupplementAddress,
  type SupplementOrder
} from '../../api/supplements'
import { runSupplementPayment } from '../../utils/supplement-payment'
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue'

const orders = ref<SupplementOrder[]>([])
const loading = ref(false)
const page = ref(1)
const total = ref(0)
const pageSize = 10

const hasMore = ref(false)
const payingId = ref('')

function statusLabel(status: string): string {
  return SUPPLEMENT_ORDER_STATUS_LABELS[status] || status
}

function statusClass(status: string): string {
  if (status === 'SHIPPED' || status === 'COMPLETED') return 'status-done'
  if (status === 'CANCELLED' || status === 'AFTERSALE') return 'status-muted'
  if (status === 'PENDING_PAYMENT') return 'status-pending'
  return 'status-progress'
}

/** 空态出口：去「我的制作单」挑一份制作单再买补剂 */
function goToDiySheetList() {
  uni.navigateTo({ url: '/pages/diy-sheet-list/index' })
}

function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}

function formatTime(value: string): string {
  return value ? value.replace('T', ' ').slice(0, 16) : ''
}

async function loadOrders(reset = false) {
  if (loading.value) return
  loading.value = true

  try {
    const targetPage = reset ? 1 : page.value
    const res = await fetchSupplementOrders({ page: targetPage, pageSize })

    if (res.code !== 0) {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' })
      return
    }

    orders.value = reset ? res.data.items : [...orders.value, ...res.data.items]
    total.value = res.data.total
    page.value = targetPage
    hasMore.value = orders.value.length < total.value
  } catch (error) {
    console.error('[SupplementOrders] 加载失败:', error)
    uni.showToast({ title: '加载失败，请稍后重试', icon: 'none' })
  } finally {
    loading.value = false
  }
}

const pendingAddressOrderId = ref('')

function canChangeAddress(status: string) {
  return ['PENDING_PAYMENT', 'PAID', 'PACKED'].includes(status)
}

function canApplyAftersale(status: string) {
  return ['PACKED', 'SHIPPED', 'COMPLETED'].includes(status)
}

function handleCancel(order: SupplementOrder) {
  const isPaid = order.status === 'PAID'
  uni.showModal({
    title: isPaid ? '申请全额退款' : '取消订单',
    content: isPaid
      ? '订单已付款但还没分装。确认后发起全额原路退款，退款成功才会取消订单。'
      : '确认取消这笔未付款订单？',
    success: async (res) => {
      if (!res.confirm) return
      try {
        const response = await cancelSupplementOrder(order.id, '顾客取消')
        if (response.code === 0) {
          uni.showToast({
            title: isPaid ? '退款已提交' : '已取消',
            icon: 'success'
          })
          await loadOrders(true)
        } else {
          uni.showToast({ title: response.message || '取消失败', icon: 'none' })
        }
      } catch (error: any) {
        console.error('[SupplementOrders] 取消失败:', error)
        uni.showToast({ title: error?.message || '取消失败', icon: 'none' })
      }
    }
  })
}

function handleChangeAddress(order: SupplementOrder) {
  pendingAddressOrderId.value = order.id
  uni.navigateTo({ url: '/pages/address-list/index?mode=select' })
}

function handleRepurchase(order: SupplementOrder) {
  const lines = (order.items || [])
    .filter((item) => item.ingredientId && Number(item.requestedAmount) > 0)
    .map((item) => ({
      ingredientId: item.ingredientId,
      amount: Number(item.requestedAmount),
      name: item.name,
      unit: item.unit,
      specText: [item.brand, item.productModel].filter(Boolean).join(' / ')
    }))
  if (lines.length === 0) {
    uni.showToast({ title: '原订单没有可复购的补剂', icon: 'none' })
    return
  }
  saveSupplementPurchaseDraft({
    lines,
    recipeId: order.recipeId || undefined,
    recipeName: order.recipeName || undefined,
    dogId: order.dogId || undefined,
    dogName: order.dogName || undefined,
    portionMultiplier: order.portionMultiplier || 1,
    reorderFromOrderNo: order.orderNo
  })
  uni.navigateTo({ url: '/pages/supplement-order/index' })
}

function goAftersale(order: SupplementOrder) {
  uni.navigateTo({
    url: `/pages/supplement-aftersale/index?orderId=${encodeURIComponent(order.id)}`
  })
}

async function onAddressSelected(payload: { addressId?: string }) {
  const orderId = pendingAddressOrderId.value
  pendingAddressOrderId.value = ''
  if (!orderId || !payload?.addressId) return
  try {
    const res = await updateSupplementAddress(orderId, {
      addressId: payload.addressId
    })
    if (res.code !== 0) {
      uni.showToast({ title: res.message || '改地址失败', icon: 'none' })
      return
    }
    const needsReprint = Boolean(res.data?.needsReprint)
    uni.showModal({
      title: needsReprint ? '地址已更新' : '地址已更新',
      content: needsReprint
        ? '标签已打印，地址已改；请重新打印面单，避免发错。'
        : '下次发货会使用新地址。',
      showCancel: false
    })
    await loadOrders(true)
  } catch (error: any) {
    console.error('[SupplementOrders] 改地址失败:', error)
    uni.showToast({ title: error?.message || '改地址失败', icon: 'none' })
  }
}

onLoad(() => {
  uni.$on('address-selected', onAddressSelected)
})
onUnload(() => {
  uni.$off('address-selected', onAddressSelected)
})

async function handlePay(order: SupplementOrder) {
  payingId.value = order.id
  try {
    const outcome = await runSupplementPayment(order.id)

    if (outcome === 'PAID') {
      uni.showToast({ title: '支付成功', icon: 'success' })
      await loadOrders(true)
      return
    }

    if (outcome === 'CANCELLED') {
      uni.showToast({ title: '已取消支付', icon: 'none' })
      return
    }

    if (outcome === 'MANUAL') {
      uni.showModal({
        title: '暂不能在线支付',
        content: '我们会尽快与你联系确认收款，订单已为你保留。',
        showCancel: false
      })
      return
    }

    uni.showToast({ title: '支付失败，请重试', icon: 'none' })
  } finally {
    payingId.value = ''
  }
}

function loadMore() {
  if (!hasMore.value || loading.value) return
  page.value += 1
  void loadOrders(false)
}

onShow(() => {
  void loadOrders(true)
})

onPullDownRefresh(() => {
  page.value = 1
  void loadOrders(true).finally(() => uni.stopPullDownRefresh())
})

onReachBottom(() => {
  loadMore()
})
</script>

<style scoped>
.page {
  min-height: 100vh;
  background-color: #f5f6f8;
  /* 底部留出客服固定栏的高度，避免最后一张订单卡被盖住 */
  padding: 24rpx 24rpx calc(160rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.loading {
  padding: 160rpx 0;
  display: flex;
  justify-content: center;
}

.loading-text {
  font-size: 26rpx;
  color: #909399;
}

.empty-state {
  padding: 200rpx 60rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.empty-title {
  font-size: 32rpx;
  color: #303133;
  font-weight: 600;
}

.empty-desc {
  margin-top: 16rpx;
  font-size: 26rpx;
  color: #909399;
  text-align: center;
  line-height: 1.6;
}

/* 空态出口 */
.empty-action {
  margin-top: 40rpx;
  padding: 0 56rpx;
  height: 76rpx;
  line-height: 76rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
  background-color: #1e3a2f;
  border-radius: 12rpx;
}

.empty-action::after {
  border: none;
}

.order-card {
  background-color: #ffffff;
  border-radius: 16rpx;
  padding: 24rpx;
  margin-bottom: 20rpx;
}

.order-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 16rpx;
  border-bottom: 1rpx solid #f2f3f5;
}

.order-no {
  font-size: 26rpx;
  color: #303133;
  font-weight: 600;
}

.order-status {
  font-size: 24rpx;
}

.status-pending {
  color: #e6a23c;
}

.status-progress {
  color: #4a90d9;
}

.status-done {
  color: #67c23a;
}

.status-muted {
  color: #909399;
}

.order-body {
  padding: 16rpx 0;
}

.item-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8rpx 0;
}

.item-name {
  flex: 1;
  font-size: 26rpx;
  color: #303133;
}

.item-amount {
  width: 180rpx;
  font-size: 24rpx;
  color: #606266;
  text-align: right;
}

.item-price {
  width: 140rpx;
  font-size: 24rpx;
  color: #e6641e;
  text-align: right;
}

.order-line {
  display: flex;
  padding: 8rpx 0;
}

.line-label {
  width: 80rpx;
  font-size: 24rpx;
  color: #909399;
}

.line-value {
  flex: 1;
  font-size: 24rpx;
  color: #303133;
}

.line-value.warn {
  color: #e6a23c;
}

.order-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 16rpx;
  border-top: 1rpx solid #f2f3f5;
}

.order-time {
  font-size: 22rpx;
  color: #c0c4cc;
}

.order-total {
  font-size: 24rpx;
  color: #606266;
}

.order-amount {
  font-size: 30rpx;
  color: #e6641e;
  font-weight: 700;
}

.order-actions {
  display: flex;
  justify-content: flex-end;
  padding-top: 16rpx;
}

.secondary-btn {
  margin-left: 16rpx;
  padding: 0 28rpx;
  height: 64rpx;
  line-height: 64rpx;
  font-size: 26rpx;
  color: #409eff;
  background: #ecf5ff;
  border-radius: 32rpx;
}
.pay-btn {
  min-width: 180rpx;
  height: 64rpx;
  line-height: 64rpx;
  border-radius: 32rpx;
  background-color: #4a90d9;
  padding: 0 32rpx;
  margin: 0;
}

.pay-btn::after {
  border: none;
}

.pay-btn-text {
  color: #ffffff;
  font-size: 26rpx;
}

.load-more {
  padding: 24rpx 0 60rpx;
  display: flex;
  justify-content: center;
}

.load-more-text {
  font-size: 26rpx;
  color: #4a90d9;
}

/* 客服固定底栏（与成品订单页同一套做法） */
.customer-service-bottom-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  padding: 18rpx 28rpx calc(18rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  box-shadow: 0 -8rpx 28rpx rgba(30, 46, 36, 0.08);
  box-sizing: border-box;
}

.customer-service-bottom-action {
  width: 100%;
}
</style>
