<template>
  <view class="cs-diy-page">
    <view v-if="loading" class="state-card">正在加载顾客的制作单...</view>

    <view v-else-if="errorText" class="state-card">
      <text class="state-title">无法打开制作单</text>
      <text class="state-copy">{{ errorText }}</text>
      <button v-if="!isStaff" class="primary-btn" @tap="goStaffLogin">员工登录</button>
      <button class="ghost-btn" @tap="goHome">返回首页</button>
    </view>

    <view v-else class="content">
      <view class="hero">
        <image
          v-if="recipe?.coverImageUrl"
          class="cover"
          :src="recipe.coverImageUrl"
          mode="aspectFill"
        />
        <view class="hero-info">
          <text class="eyebrow">客服查看视角 · 只读</text>
          <text class="title">{{ recipe?.name || 'DIY 制作单' }}</text>
          <text class="subtitle">
            顾客从 DIY 制作单发起咨询时带来的信息；这里不会保存或修改顾客的数据。
          </text>
          <view class="hero-tags">
            <text v-if="recipe?.status" class="tag">{{ getRecipeStatusLabel(recipe.status) }}</text>
            <text v-if="nutritionStandardLabel" class="tag tag--gold">
              符合 {{ nutritionStandardLabel }}
            </text>
          </view>
        </view>
      </view>

      <view class="section">
        <text class="section-title">顾客咨询的狗狗</text>
        <view v-if="dog" class="info-grid">
          <view class="info-item">
            <text class="label">名字</text>
            <text class="value strong">{{ dog.name || '-' }}</text>
          </view>
          <view class="info-item">
            <text class="label">品种</text>
            <text class="value">{{ dog.customBreedName || dog.breedName || '-' }}</text>
          </view>
          <view class="info-item">
            <text class="label">体重</text>
            <text class="value strong">{{ formatWeight(dog.currentWeightKg) }}</text>
          </view>
          <view class="info-item">
            <text class="label">年龄</text>
            <text class="value">{{ dogAgeText }}</text>
          </view>
          <view class="info-item">
            <text class="label">每天餐数</text>
            <text class="value">{{ dog.mealsPerDay ? `${dog.mealsPerDay} 餐` : '-' }}</text>
          </view>
        </view>
        <view v-else class="empty-box">{{ dogError || '这张卡没有带狗狗编号' }}</view>
      </view>

      <view class="section">
        <text class="section-title">这份制作单怎么分</text>
        <view class="info-grid">
          <view class="info-item">
            <text class="label">每餐重量</text>
            <text class="value strong">{{ formatGrams(perMealG) }}</text>
          </view>
          <view class="info-item">
            <text class="label">每日摄入</text>
            <text class="value strong">{{ formatGrams(dailyIntakeG) }}</text>
          </view>
          <view class="info-item">
            <text class="label">总净重</text>
            <text class="value strong">{{ totalWeightG > 0 ? formatGrams(totalWeightG) : '-' }}</text>
          </view>
        </view>
        <view class="plan-box">
          <text class="plan-label">分装方案</text>
          <text v-if="packagePlanText" class="plan-value">{{ packagePlanText }}</text>
          <text v-else class="plan-value plan-value--muted">这张卡没有带分装方案</text>
        </view>
      </view>

      <view v-if="foodItems.length" class="section">
        <view class="section-head">
          <text class="section-title section-title--flush">食谱配方</text>
          <text class="section-hint">按总净重估算</text>
        </view>
        <view class="ingredient-head">
          <text class="ingredient-name">食材</text>
          <text class="ingredient-method">预处理</text>
          <text class="ingredient-ratio">占比</text>
          <text class="ingredient-grams">约用量</text>
        </view>
        <view v-for="item in foodItems" :key="item.key" class="ingredient-row">
          <view class="ingredient-name">
            <text class="ingredient-name-text">{{ item.name }}</text>
            <text v-if="item.nutritionStateLabel" class="ingredient-state">
              {{ item.nutritionStateLabel }}
            </text>
          </view>
          <text class="ingredient-method">{{ item.preparationMethod || '-' }}</text>
          <text class="ingredient-ratio">{{ item.ratioText }}</text>
          <text class="ingredient-grams">{{ item.gramsText }}</text>
        </view>
        <text v-if="totalWeightG <= 0" class="section-footnote">
          没有总净重，先按占比看配方；具体克数让顾客在制作单里看。
        </text>
      </view>

      <view v-if="steps.length" class="section">
        <text class="section-title">制作步骤</text>
        <view v-for="step in steps" :key="step.order" class="step-row">
          <text class="step-index">{{ step.order }}</text>
          <view class="step-body">
            <text class="step-copy">{{ step.instruction }}</text>
            <text v-if="step.meta" class="step-meta">{{ step.meta }}</text>
          </view>
        </view>
      </view>

      <view class="section">
        <text class="readonly-note">
          只读页：不会保存、修改或替顾客下单。顾客的制作单以顾客手机上的为准。
        </text>
        <button class="primary-btn" @tap="openRecipeDetail">查看完整食谱</button>
        <button class="ghost-btn" @tap="goHome">返回首页</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onPullDownRefresh } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { getNutritionStandardLabel, getRecipeStatusLabel } from '../../utils/label-mapping'

const recipeId = ref('')
const dogId = ref('')
const shareToken = ref('')
const planParam = ref('')
const perMealG = ref(0)
const dailyIntakeG = ref(0)

const loading = ref(true)
const isStaff = ref(true)
const errorText = ref('')
const dogError = ref('')
const recipe = ref<any>(null)
const dog = ref<any>(null)

const planRows = computed(() => {
  return String(planParam.value || '')
    .split(',')
    .map((part) => {
      const [specText, countText] = part.split('x')
      const spec = Number(specText)
      const count = Number(countText)
      return spec > 0 && count > 0 ? { spec, count } : null
    })
    .filter((row): row is { spec: number; count: number } => Boolean(row))
})

const totalWeightG = computed(() =>
  planRows.value.reduce((sum, row) => sum + row.spec * row.count, 0),
)

const packagePlanText = computed(() =>
  planRows.value.map((row) => `每袋 ${row.spec}g × ${row.count} 袋`).join('；'),
)

const nutritionStandardLabel = computed(() =>
  getNutritionStandardLabel(String(recipe.value?.nutritionStandard || '')),
)

const foodItems = computed(() => {
  const items = Array.isArray(recipe.value?.items) ? recipe.value.items : []
  return items
    .filter(
      (item: any) =>
        item?.ingredientType === 'FOOD' || item?.ingredient?.type === 'FOOD',
    )
    .map((item: any, index: number) => {
      const ratio = Number(item?.ratioPercent ?? item?.ratio ?? 0)
      const grams =
        totalWeightG.value > 0 && ratio > 0
          ? (totalWeightG.value * ratio) / 100
          : 0
      return {
        key: String(item?.ingredientId || item?.ingredient?.id || index),
        name: item?.ingredient?.name || item?.name || '未命名食材',
        nutritionStateLabel: item?.nutritionStateLabel || '',
        preparationMethod: item?.preparationMethod || '',
        ratioText: ratio > 0 ? `${ratio.toFixed(2)}%` : '-',
        gramsText: grams > 0 ? `${Math.round(grams)}g` : '-',
      }
    })
})

const steps = computed(() => {
  const list = Array.isArray(recipe.value?.productionStepsList)
    ? recipe.value.productionStepsList
    : []
  if (list.length > 0) {
    return list
      .map((step: any, index: number) => ({
        order: Number(step?.sortOrder) || index + 1,
        instruction: String(step?.instruction || '').trim(),
        meta: [
          step?.durationMinutes ? `${step.durationMinutes} 分钟` : '',
          step?.temperatureC !== null && step?.temperatureC !== undefined
            ? `${step.temperatureC}℃`
            : '',
          step?.equipment ? String(step.equipment) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      }))
      .filter((step: any) => step.instruction)
  }

  const legacy = String(recipe.value?.productionSteps || '').trim()
  if (!legacy) return []
  return legacy
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => ({
      order: index + 1,
      instruction: line,
      meta: '',
    }))
})

const dogAgeText = computed(() => {
  const birthday = dog.value?.birthday
  if (!birthday) return '-'
  const birth = new Date(birthday)
  if (Number.isNaN(birth.getTime())) return '-'

  const now = new Date()
  let months =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth())
  if (now.getDate() < birth.getDate()) months -= 1
  months = Math.max(0, months)

  if (months < 12) return `${months} 个月`
  const years = Math.floor(months / 12)
  const remain = months % 12
  return remain > 0 ? `${years} 岁 ${remain} 个月` : `${years} 岁`
})

function formatGrams(value: number) {
  const grams = Number(value)
  return Number.isFinite(grams) && grams > 0 ? `${Math.round(grams)}g` : '-'
}

function formatWeight(value: number) {
  const weight = Number(value)
  return Number.isFinite(weight) && weight > 0 ? `${weight} kg` : '-'
}

function checkStaff() {
  try {
    const user = uni.getStorageSync('userInfo') || uni.getStorageSync('user')
    return user?.role === 'STAFF' || user?.role === 'ADMIN'
  } catch (error) {
    return false
  }
}

async function load() {
  loading.value = true
  errorText.value = ''
  dogError.value = ''

  try {
    const recipeRequest = request({
      url: `/recipes/${encodeURIComponent(recipeId.value)}`,
      method: 'GET',
      data: shareToken.value ? { shareToken: shareToken.value } : undefined,
      quiet: true,
      suppressErrorToast: true,
    } as any)

    const dogRequest = dogId.value
      ? request({
          url: `/dogs/${encodeURIComponent(dogId.value)}`,
          method: 'GET',
          quiet: true,
          suppressErrorToast: true,
        } as any).catch(() => {
          dogError.value = '狗狗档案读取失败，可能已被主人删除。'
          return null
        })
      : Promise.resolve(null)

    const [recipeRes, dogRes]: any[] = await Promise.all([
      recipeRequest,
      dogRequest,
    ])

    if (!recipeRes || recipeRes.code !== 0 || !recipeRes.data) {
      throw new Error('食谱加载失败，可能已下架或被合并。')
    }

    recipe.value = {
      ...recipeRes.data,
      id: recipeRes.data.selectedRecipeId || recipeRes.data.id,
    }

    if (dogRes?.code === 0) {
      dog.value = dogRes.data?.profile || null
      if (!dog.value) dogError.value = '没有读到狗狗档案。'
    } else if (dogId.value && !dogError.value) {
      dogError.value = '这张卡没有带狗狗编号'
    }
  } catch (error: any) {
    errorText.value =
      error?.message || error?.errMsg || '加载失败，请稍后重试。'
  } finally {
    loading.value = false
  }
}

function openRecipeDetail() {
  const id = recipe.value?.id || recipeId.value
  if (!id) {
    uni.showToast({ title: '缺少食谱编号', icon: 'none' })
    return
  }
  const query = [
    `recipeId=${encodeURIComponent(id)}`,
    shareToken.value
      ? `shareToken=${encodeURIComponent(shareToken.value)}`
      : '',
  ]
    .filter(Boolean)
    .join('&')
  uni.navigateTo({ url: `/pages/recipe-detail/index?${query}` })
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
  recipeId.value = String(options?.recipeId || '')
  dogId.value = String(options?.dogId || '')
  perMealG.value = Number(options?.perMealG) || 0
  dailyIntakeG.value = Number(options?.dailyIntakeG) || 0
  planParam.value = String(options?.plan || '')
  shareToken.value = String(options?.shareToken || '')

  isStaff.value = checkStaff()
  if (!isStaff.value) {
    errorText.value = '请先使用员工或管理员账号登录，再查看顾客的制作单。'
    loading.value = false
    return
  }

  if (!recipeId.value) {
    errorText.value =
      '这张咨询卡没有带食谱信息（可能是旧版本发的）。请让顾客从小程序制作单页面重新点一次客服。'
    loading.value = false
    return
  }

  load()
})

onPullDownRefresh(async () => {
  if (recipeId.value && isStaff.value) {
    await load()
  }
  uni.stopPullDownRefresh()
})
</script>

<style scoped>
.cs-diy-page {
  min-height: 100vh;
  padding: 24rpx;
  background: #eef2e4;
  box-sizing: border-box;
}

.content {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.hero,
.section,
.state-card {
  padding: 24rpx;
  border: 1rpx solid #e5e8d4;
  border-radius: 12rpx;
  background: #ffffff;
  box-sizing: border-box;
}

.hero {
  display: flex;
  gap: 20rpx;
}

.cover {
  display: block;
  width: 224rpx;
  height: 126rpx;
  aspect-ratio: 16 / 9;
  border-radius: 12rpx;
  background: #eef2e4;
  flex-shrink: 0;
}

.hero-info {
  min-width: 0;
  flex: 1;
}

.eyebrow {
  display: block;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 700;
}

.title {
  display: block;
  margin-top: 8rpx;
  color: #26261f;
  font-size: 34rpx;
  font-weight: 800;
  line-height: 1.25;
}

.subtitle,
.state-copy {
  display: block;
  margin-top: 10rpx;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
}

.hero-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
}

.tag {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #eef2e4;
  color: #1e3a2f;
  font-size: 22rpx;
  line-height: 1.5;
}

.tag--gold {
  background: #f6efe0;
  color: #8a6b33;
}

.section-title,
.state-title {
  display: block;
  margin-bottom: 18rpx;
  color: #26261f;
  font-size: 30rpx;
  font-weight: 800;
}

.section-title--flush {
  margin-bottom: 0;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 18rpx;
}

.section-hint {
  color: #8b856f;
  font-size: 22rpx;
}

.info-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx 20rpx;
}

.info-item {
  width: calc(50% - 10rpx);
  min-width: 0;
}

.label {
  display: block;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
}

.value {
  display: block;
  margin-top: 4rpx;
  color: #26261f;
  font-size: 27rpx;
  line-height: 1.5;
  word-break: break-all;
}

.strong {
  font-weight: 800;
}

.empty-box {
  padding: 20rpx;
  border-radius: 8rpx;
  background: #f7f8f2;
  color: #8b856f;
  font-size: 25rpx;
  line-height: 1.5;
}

.plan-box {
  display: flex;
  gap: 16rpx;
  margin-top: 18rpx;
  padding-top: 18rpx;
  border-top: 1rpx dashed #e5e8d4;
}

.plan-label {
  width: 130rpx;
  color: #6b6653;
  font-size: 25rpx;
  line-height: 1.5;
  flex-shrink: 0;
}

.plan-value {
  flex: 1;
  color: #26261f;
  font-size: 25rpx;
  line-height: 1.5;
}

.plan-value--muted {
  color: #8b856f;
}

.ingredient-head,
.ingredient-row {
  display: flex;
  gap: 12rpx;
  align-items: flex-start;
  padding: 14rpx 0;
  border-bottom: 1rpx solid #eef1e2;
}

.ingredient-head {
  padding-top: 0;
  color: #8b856f;
  font-size: 22rpx;
  border-bottom-color: #e5e8d4;
}

.ingredient-row:last-of-type {
  border-bottom: none;
}

.ingredient-name {
  flex: 1.4;
  min-width: 0;
  color: #26261f;
  font-size: 25rpx;
  line-height: 1.5;
}

.ingredient-head .ingredient-name {
  color: #8b856f;
  font-size: 22rpx;
}

.ingredient-name-text {
  display: block;
}

.ingredient-state {
  display: inline-block;
  margin-top: 4rpx;
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  background: #f6efe0;
  color: #8a6b33;
  font-size: 20rpx;
  line-height: 1.5;
}

.ingredient-method {
  flex: 1.2;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
}

.ingredient-ratio {
  width: 104rpx;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
  text-align: right;
  flex-shrink: 0;
}

.ingredient-grams {
  width: 110rpx;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 700;
  line-height: 1.5;
  text-align: right;
  flex-shrink: 0;
}

.ingredient-head .ingredient-method,
.ingredient-head .ingredient-ratio,
.ingredient-head .ingredient-grams {
  color: #8b856f;
  font-size: 22rpx;
  font-weight: 400;
}

.section-footnote {
  display: block;
  margin-top: 14rpx;
  color: #8b856f;
  font-size: 22rpx;
  line-height: 1.5;
}

.step-row {
  display: flex;
  gap: 14rpx;
  padding: 14rpx 0;
  border-bottom: 1rpx solid #eef1e2;
}

.step-row:last-child {
  border-bottom: none;
}

.step-index {
  width: 40rpx;
  height: 40rpx;
  border-radius: 20rpx;
  background: #eef2e4;
  color: #1e3a2f;
  text-align: center;
  line-height: 40rpx;
  font-size: 24rpx;
  font-weight: 800;
  flex-shrink: 0;
}

.step-body {
  flex: 1;
  min-width: 0;
}

.step-copy {
  display: block;
  color: #26261f;
  font-size: 26rpx;
  line-height: 1.6;
}

.step-meta {
  display: block;
  margin-top: 4rpx;
  color: #8b856f;
  font-size: 22rpx;
  line-height: 1.5;
}

.readonly-note {
  display: block;
  margin-bottom: 20rpx;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
}

.primary-btn,
.ghost-btn {
  width: 100%;
  min-height: 76rpx;
  margin: 0;
  border-radius: 8rpx;
  font-size: 27rpx;
  font-weight: 700;
  line-height: 76rpx;
}

.primary-btn {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  color: #ffffff;
}

.ghost-btn {
  margin-top: 14rpx;
  background: #ffffff;
  color: #b08d4f;
  border: 1rpx solid #e5e8d4;
}

button::after {
  border: none;
}
</style>
