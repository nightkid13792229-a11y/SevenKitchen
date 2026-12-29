<template>
  <view class="cs-custom-order-page">
    <view v-if="loading" class="state-card">正在加载定制订单...</view>

    <view v-else-if="errorText" class="state-card">
      <text class="state-title">无法打开定制单</text>
      <text class="state-copy">{{ errorText }}</text>
      <button v-if="!isStaff" class="primary-btn" @tap="goStaffLogin">员工登录</button>
      <button class="ghost-btn" @tap="goHome">返回首页</button>
    </view>

    <view v-else-if="order" class="content">
      <view class="top-panel">
        <view class="top-panel-main">
          <text class="eyebrow">{{ sceneLabel }}</text>
          <text class="title">{{ order.orderId }}</text>
          <text class="subtitle">员工客服只读视角，方便在企微快速核对定制单与狗狗情况。</text>
        </view>
        <text class="status-pill">{{ statusText(order.status) }}</text>
      </view>

      <!-- 订单概览 -->
      <view class="section">
        <view class="section-head">
          <text class="section-title">定制单概览</text>
          <button class="mini-btn" @tap="copyText(order.orderId, '订单号已复制')">复制单号</button>
        </view>
        <view class="info-grid">
          <view class="info-item">
            <text class="label">订单金额</text>
            <text class="value amount">
              {{ order.isGift ? '赠送单 ¥0.00' : `¥${formatMoney(order.amount)}` }}
            </text>
          </view>
          <view class="info-item">
            <text class="label">定制份数</text>
            <text class="value">{{ order.recipeQuantity || 1 }} 份</text>
          </view>
          <view class="info-item">
            <text class="label">预计交付</text>
            <text class="value">{{ formatDate(order.estimatedDeliveryDate || order.scheduledDate) }}</text>
          </view>
          <view class="info-item">
            <text class="label">下单时间</text>
            <text class="value">{{ formatDateTime(order.createdAt) }}</text>
          </view>
        </view>
      </view>

      <!-- 客户信息 -->
      <view class="section">
        <view class="section-head">
          <text class="section-title">客户信息</text>
          <button
            v-if="customer.phone"
            class="mini-btn"
            @tap="copyText(customer.phone, '手机号已复制')"
          >
            复制手机号
          </button>
        </view>
        <view class="info-grid">
          <view class="info-item">
            <text class="label">客户昵称</text>
            <text class="value">{{ customer.nickname || '未命名客户' }}</text>
          </view>
          <view class="info-item">
            <text class="label">手机号</text>
            <text class="value">{{ customer.phone || '未绑定' }}</text>
          </view>
        </view>
      </view>

      <!-- 狗狗信息 -->
      <view class="section">
        <view class="section-head">
          <text class="section-title">定制狗狗</text>
          <button v-if="dog.id" class="mini-btn" @tap="openDogProfile">查看健康档案 ›</button>
        </view>
        <view v-if="dog.id || dog.name" class="info-grid">
          <view class="info-item">
            <text class="label">名字</text>
            <text class="value strong">{{ dog.name || '-' }}</text>
          </view>
          <view class="info-item">
            <text class="label">品种</text>
            <text class="value">{{ dog.customBreedName || '-' }}</text>
          </view>
          <view class="info-item">
            <text class="label">体重</text>
            <text class="value">{{ dog.currentWeightKg != null ? `${dog.currentWeightKg}kg` : '-' }}</text>
          </view>
          <view class="info-item">
            <text class="label">BCS / 餐数</text>
            <text class="value">
              {{ dog.bcsScore != null ? `BCS ${dog.bcsScore}` : '-' }}
              {{ dog.mealsPerDay ? ` · 每日${dog.mealsPerDay}餐` : '' }}
            </text>
          </view>
        </view>
        <view v-else class="empty-copy">暂无狗狗信息</view>

        <view v-if="allergySummary" class="note-box">
          <text class="note-label">过敏说明</text>
          <text class="note-text">{{ allergySummary }}</text>
        </view>
        <view v-if="medicalSummary" class="note-box">
          <text class="note-label">病史 / 健康情况</text>
          <text class="note-text">{{ medicalSummary }}</text>
        </view>
      </view>

      <!-- 定制需求与备注 -->
      <view class="section">
        <text class="section-title">定制需求</text>
        <view class="info-grid">
          <view class="info-item">
            <text class="label">定制目标</text>
            <text class="value">{{ targetGoalText(order.targetGoal) }}</text>
          </view>
          <view class="info-item">
            <text class="label">健康管理</text>
            <text class="value">{{ order.needsHealthManagement ? '需要健康管理' : '常规饮食' }}</text>
          </view>
        </view>
        <view v-if="order.additionalNotes" class="note-box">
          <text class="note-label">顾客备注</text>
          <text class="note-text">{{ order.additionalNotes }}</text>
        </view>
      </view>

      <!-- 进行中的调整/售后 -->
      <view v-if="openAftersales.length > 0" class="section section--warn">
        <text class="section-title">进行中的食谱调整 / 售后</text>
        <view v-for="item in openAftersales" :key="item.id" class="aftersale-item">
          <view class="aftersale-top">
            <text class="aftersale-status">{{ aftersaleStatusText(item.status) }}</text>
            <text class="aftersale-time">{{ formatDateTime(item.createdAt) }}</text>
          </view>
          <text class="aftersale-desc">{{ item.description || item.reason || '顾客提交了调整申请' }}</text>
        </view>
      </view>

      <!-- 已交付食谱 -->
      <view v-if="deliveredRecipes.length > 0" class="section">
        <text class="section-title">已交付食谱（点击查看）</text>
        <view
          v-for="rec in deliveredRecipes"
          :key="rec.deliveryItemId || rec.recipeId"
          class="recipe-row"
          @tap="openDeliveredRecipe(rec)"
        >
          <view class="recipe-main">
            <text class="recipe-name">{{ rec.name || '定制食谱' }}</text>
            <text class="recipe-meta">
              {{ rec.version ? `第 ${rec.version} 版` : '已交付' }}
              {{ rec.nutritionStandard ? ` · ${rec.nutritionStandard}` : '' }}
            </text>
          </view>
          <text class="recipe-arrow">查看 ›</text>
        </view>
      </view>

      <view class="footer-actions">
        <button class="ghost-btn" @tap="openOrderCenter">打开员工订单中心</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onPullDownRefresh } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { isPlaceholderAllergen } from '../../utils/dog-allergy-match'

const orderId = ref('')
const scene = ref('ORDER')
const loading = ref(false)
const errorText = ref('')
const isStaff = ref(true)
const order = ref<any>(null)

const customer = computed(() => order.value?.customer || {})
const dog = computed(() => order.value?.dog || {})
const deliveredRecipes = computed<any[]>(() =>
  Array.isArray(order.value?.deliveredRecipes) ? order.value.deliveredRecipes : [],
)
const openAftersales = computed<any[]>(() =>
  Array.isArray(order.value?.openAftersales) ? order.value.openAftersales : [],
)

const sceneLabel = computed(() => {
  if (scene.value === 'REFUND') return '客服查看定制单 · 退款咨询'
  if (scene.value === 'AFTERSALE') return '客服查看定制单 · 食谱调整咨询'
  return '客服查看定制单 · 只读'
})

const allergySummary = computed(() => {
  const parts: string[] = []
  const isNoAllergyOrder =
    order.value?.allergyStatus === 'NO_ALLERGY' ||
    order.value?.allergyStatus === 'NONE'
  if (isNoAllergyOrder) {
    parts.push('本单顾客勾选：无过敏')
  }
  const text = String(order.value?.allergyText || '').trim()
  if (text && !isPlaceholderAllergen(text)) parts.push(text)
  if (Array.isArray(order.value?.allergies) && order.value.allergies.length > 0) {
    const cleanOrderAllergies = order.value.allergies
      .map((item: any) => String(item || '').trim())
      .filter((item: string) => Boolean(item) && !isPlaceholderAllergen(item))
    if (cleanOrderAllergies.length > 0) {
      parts.push(cleanOrderAllergies.join('、'))
    }
  }
  const dogRecords = Array.isArray(dog.value?.allergyRecords)
    ? dog.value.allergyRecords
        .filter(
          (r: any) => String(r?.certainty || '').toUpperCase() !== 'RULED_OUT',
        )
        .map((r: any) => String(r?.allergen || '').trim())
        .filter((item: string) => Boolean(item) && !isPlaceholderAllergen(item))
    : []
  if (dogRecords.length > 0) {
    parts.push(`档案记录：${dogRecords.join('、')}`)
  } else {
    const rawFoods = dog.value?.allergyFoods
    const foodItems = (Array.isArray(rawFoods)
      ? rawFoods
      : String(rawFoods || '').split(/[,，、;；\n\r]+/)
    )
      .map((item: any) => String(item || '').trim())
      .filter((item: string) => Boolean(item) && !isPlaceholderAllergen(item))
    if (foodItems.length > 0) {
      parts.push(`档案过敏：${foodItems.join('、')}`)
    }
  }
  return parts.join('；')
})

const medicalSummary = computed(() => {
  const parts: string[] = []
  if (Array.isArray(order.value?.medicalConditions) && order.value.medicalConditions.length > 0) {
    parts.push(order.value.medicalConditions.join('、'))
  }
  if (dog.value?.medicalHistory) {
    parts.push(String(dog.value.medicalHistory).trim())
  }
  return parts.filter(Boolean).join('；')
})

function ensureStaff() {
  try {
    const user = uni.getStorageSync('userInfo') || uni.getStorageSync('user')
    if (user?.role === 'STAFF' || user?.role === 'ADMIN') {
      isStaff.value = true
      return true
    }
  } catch {
    // fallback
  }
  isStaff.value = false
  errorText.value = '请先使用员工或管理员账号登录，再查看定制订单。'
  return false
}

async function loadOrder() {
  if (!orderId.value) {
    errorText.value = '缺少定制订单号，无法定位订单。'
    return
  }
  loading.value = true
  errorText.value = ''
  try {
    const res = await request<any>({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId.value)}`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
    if (res.code === 0 && res.data) {
      order.value = res.data
    } else {
      errorText.value = res.message || '定制订单加载失败'
    }
  } catch (error: any) {
    errorText.value = error?.message || '定制订单加载失败'
  } finally {
    loading.value = false
  }
}

function statusText(status?: string) {
  const map: Record<string, string> = {
    PENDING_PAYMENT: '待付款',
    PAID: '已付款 · 待排期',
    SCHEDULED: '已排期',
    IN_PROGRESS: '制作中',
    DELIVERED: '已交付',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    REFUNDED: '已退款',
  }
  return map[String(status || '')] || String(status || '-')
}

function targetGoalText(goal?: string) {
  const map: Record<string, string> = {
    WEIGHT_LOSS: '科学减重',
    WEIGHT_GAIN: '健康增重',
    MAINTENANCE: '体重维持',
    HEALTH_SUPPORT: '健康调理',
    PUPPY_GROWTH: '幼犬成长',
    SENIOR_CARE: '老年犬呵护',
  }
  return map[String(goal || '')] || String(goal || '-')
}

function aftersaleStatusText(status?: string) {
  const map: Record<string, string> = {
    PENDING: '待受理',
    PROCESSING: '处理中',
    IN_PROGRESS: '处理中',
    RESOLVED: '已完成',
    REJECTED: '已驳回',
    CANCELLED: '已撤销',
  }
  return map[String(status || '')] || String(status || '处理中')
}

function formatMoney(v: any) {
  const n = Number(v)
  return Number.isFinite(n) ? n.toFixed(2) : '0.00'
}

function formatDate(v?: string) {
  if (!v) return '-'
  return String(v).slice(0, 10)
}

function formatDateTime(v?: string) {
  if (!v) return '-'
  return String(v).replace('T', ' ').slice(0, 16)
}

function copyText(text: string, tip: string) {
  if (!text) return
  uni.setClipboardData({
    data: String(text),
    success: () => uni.showToast({ title: tip, icon: 'success' }),
  })
}

function openDogProfile() {
  if (!dog.value?.id) return
  uni.navigateTo({
    url: `/pages/staff-dog-profile/index?dogId=${encodeURIComponent(dog.value.id)}`,
  })
}

function openDeliveredRecipe(rec: any) {
  const id = rec?.recipeBizId || rec?.recipeId
  if (!id) return
  uni.navigateTo({
    url: `/pages/recipe-detail/index?id=${encodeURIComponent(id)}&orderId=${encodeURIComponent(orderId.value)}`,
  })
}

function openOrderCenter() {
  uni.navigateTo({ url: '/pages/staff-order-center/index' })
}

function goStaffLogin() {
  uni.navigateTo({ url: '/pages/login/index' })
}

function goHome() {
  uni.switchTab({
    url: '/pages/home/index',
    fail: () => uni.reLaunch({ url: '/pages/home/index' }),
  })
}

onLoad((options: any) => {
  orderId.value = String(options?.orderId || '').trim()
  scene.value = String(options?.scene || 'ORDER').toUpperCase()
  if (!ensureStaff()) return
  void loadOrder()
})

onPullDownRefresh(async () => {
  await loadOrder()
  uni.stopPullDownRefresh()
})
</script>

<style scoped>
.cs-custom-order-page {
  min-height: 100vh;
  background: #f0f3e9;
  padding: 24rpx;
  box-sizing: border-box;
}

.state-card {
  margin-top: 120rpx;
  background: #fbfcf7;
  border-radius: 20rpx;
  padding: 48rpx 32rpx;
  text-align: center;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.08);
}

.state-title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.state-copy {
  display: block;
  margin-top: 14rpx;
  font-size: 26rpx;
  color: #6b6653;
  line-height: 1.5;
}

.content {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  padding-bottom: 40rpx;
}

.top-panel {
  background: linear-gradient(145deg, #274a3b 0%, #1e3a2f 100%);
  color: #f3eddd;
  border-radius: 20rpx;
  padding: 28rpx;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16rpx;
}

.top-panel-main {
  flex: 1;
  min-width: 0;
}

.eyebrow {
  display: block;
  font-size: 22rpx;
  color: #d8bc85;
  font-weight: 600;
}

.title {
  display: block;
  margin-top: 8rpx;
  font-size: 34rpx;
  font-weight: 700;
  word-break: break-all;
}

.subtitle {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: rgba(243, 237, 221, 0.8);
  line-height: 1.5;
}

.status-pill {
  flex-shrink: 0;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(216, 188, 133, 0.22);
  color: #f3eddd;
  font-size: 22rpx;
  font-weight: 700;
}

.section {
  background: #ffffff;
  border-radius: 18rpx;
  padding: 24rpx;
  box-shadow: 0 4rpx 16rpx rgba(30, 46, 36, 0.05);
}

.section--warn {
  background: #fffaf0;
  border: 1rpx solid rgba(176, 141, 79, 0.45);
}

.section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16rpx;
}

.section-title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
  margin-bottom: 14rpx;
}

.section-head .section-title {
  margin-bottom: 0;
}

.mini-btn {
  margin: 0;
  padding: 0 20rpx;
  height: 52rpx;
  line-height: 52rpx;
  border-radius: 999rpx;
  background: #f6efe0;
  color: #8a6b33;
  font-size: 22rpx;
  font-weight: 600;
  border: 1rpx solid rgba(176, 141, 79, 0.4);
}

.mini-btn::after {
  border: none;
}

.info-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16rpx;
}

.info-item {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.label {
  font-size: 22rpx;
  color: #8a8f86;
}

.value {
  font-size: 26rpx;
  color: #26261f;
  font-weight: 500;
  word-break: break-all;
}

.value.strong {
  font-weight: 700;
  color: #1e3a2f;
}

.value.amount {
  font-weight: 700;
  color: #b4553f;
}

.empty-copy {
  font-size: 24rpx;
  color: #8a8f86;
}

.note-box {
  margin-top: 16rpx;
  padding: 16rpx 18rpx;
  border-radius: 12rpx;
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
}

.note-label {
  display: block;
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
  margin-bottom: 6rpx;
}

.note-text {
  display: block;
  font-size: 24rpx;
  color: #4f544a;
  line-height: 1.55;
}

.aftersale-item {
  padding: 14rpx 0;
  border-top: 1rpx solid rgba(176, 141, 79, 0.25);
}

.aftersale-item:first-of-type {
  border-top: none;
  padding-top: 0;
}

.aftersale-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6rpx;
}

.aftersale-status {
  font-size: 22rpx;
  font-weight: 700;
  color: #8a6b33;
}

.aftersale-time {
  font-size: 22rpx;
  color: #8a8f86;
}

.aftersale-desc {
  display: block;
  font-size: 24rpx;
  color: #26261f;
  line-height: 1.5;
}

.recipe-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 16rpx;
  border-radius: 14rpx;
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  margin-top: 12rpx;
}

.recipe-row:first-of-type {
  margin-top: 0;
}

.recipe-main {
  flex: 1;
  min-width: 0;
}

.recipe-name {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.recipe-meta {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.recipe-arrow {
  flex-shrink: 0;
  margin-left: 16rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #8a6b33;
}

.footer-actions {
  margin-top: 8rpx;
}

.primary-btn,
.ghost-btn {
  width: 100%;
  height: 82rpx;
  line-height: 82rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 700;
  margin-top: 20rpx;
}

.primary-btn {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  color: #f3eddd;
}

.ghost-btn {
  background: #ffffff;
  color: #1e3a2f;
  border: 1rpx solid #dde3cd;
}

.primary-btn::after,
.ghost-btn::after {
  border: none;
}
</style>
