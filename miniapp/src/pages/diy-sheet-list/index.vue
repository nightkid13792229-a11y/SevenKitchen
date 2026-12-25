<template>
  <view class="diy-sheet-list-page">
    <!-- 初次加载状态 -->
    <view v-if="isLoading" class="loading-state">
      <text class="loading-text">正在加载我的制作单...</text>
    </view>

    <!-- 加载失败状态（绝不误报为空列表） -->
    <view v-else-if="loadError && sheetList.length === 0" class="state-card">
      <view class="state-emblem state-emblem--warn">
        <text class="state-emblem-text">!</text>
      </view>
      <text class="state-title">加载制作单失败</text>
      <text class="state-desc">{{ loadError }}</text>
      <button class="btn-primary-pill" @tap="retryLoad">重新加载</button>
    </view>

    <!-- 空状态 -->
    <view v-else-if="sheetList.length === 0" class="state-card">
      <view class="state-emblem">
        <text class="state-emblem-text">单</text>
      </view>
      <text class="state-title">还没有保存的制作单</text>
      <text class="state-desc">
        在 DIY 制作单页面点击「保存」或「购买预分装补剂」后，制作单就会保存在这里，方便随时回来照着买菜做饭。
      </text>
      <button class="btn-primary-pill" @tap="goToRecipeList">去逛逛食谱</button>
    </view>

    <!-- 列表内容 -->
    <view v-else class="list-body">
      <!-- 顶部概览条 -->
      <view class="list-summary-bar">
        <text class="summary-count">{{ summaryCountText }}</text>
        <text class="summary-hint">下拉可刷新</text>
      </view>

      <!-- 多宠按狗狗快速筛选（仅 2 只及以上狗狗出现） -->
      <scroll-view
        v-if="dogFilterOptions.length > 0"
        class="dog-filter-scroll"
        scroll-x
        enhanced
        :show-scrollbar="false"
      >
        <view class="dog-filter-row">
          <view
            v-for="option in dogFilterOptions"
            :key="option.key"
            class="dog-filter-pill"
            :class="{ 'dog-filter-pill--active': activeDogKey === option.key }"
            @tap="selectDogFilter(option.key)"
          >
            <text class="dog-filter-text">
              {{ option.label }} ({{ option.count }})
            </text>
          </view>
        </view>
      </scroll-view>

      <!-- 制作单卡片列表 -->
      <view class="sheet-list">
        <view
          v-for="sheet in visibleSheetList"
          :key="sheet.id"
          class="sheet-card"
          hover-class="sheet-card--hover"
          @tap="viewSheet(sheet)"
        >
          <!-- 头部：16:9 封面缩略图 + 食谱名 + 狗狗标签 + 存档标 -->
          <view class="card-head">
            <view class="cover-thumb">
              <image
                v-if="resolveCoverUrl(sheet)"
                class="cover-image"
                :src="resolveCoverUrl(sheet)"
                mode="aspectFill"
                lazy-load
                @error="handleCoverError(sheet)"
              />
              <view v-else class="cover-placeholder">
                <text class="cover-initial">{{ getRecipeInitial(sheet.recipeName) }}</text>
                <text class="cover-brand">Setar</text>
              </view>
            </view>

            <view class="head-info">
              <view class="head-title-row">
                <text class="recipe-name">{{ sheet.recipeName || '未命名食谱' }}</text>
                <text class="card-arrow">›</text>
              </view>

              <view class="badge-row">
                <text class="dog-badge">给 {{ sheet.dogName || '爱犬' }}</text>
                <text v-if="isSheetArchived(sheet)" class="archive-badge">已下单存档</text>
                <text v-if="sheet.recipeUnpublished" class="unpublished-badge">食谱已下架</text>
              </view>
            </view>
          </view>

          <!-- 核心制作事实区（只留本单总重 + 分装方案，严格以袋和克为准） -->
          <view class="fact-box">
            <view class="fact-col">
              <text class="fact-label">本单总重</text>
              <view class="fact-value-row">
                <text class="fact-weight">{{ formatSheetWeight(sheet) }}</text>
                <text v-if="getSheetBagCount(sheet) > 0" class="fact-bags">
                  (共{{ getSheetBagCount(sheet) }}袋)
                </text>
              </view>
            </view>

            <view class="fact-col">
              <text class="fact-label">分装方案</text>
              <text class="fact-plan">{{ formatPackagePlanSummary(sheet) }}</text>
            </view>
          </view>

          <!-- 采购概览 + 保存/下单日期 -->
          <view class="meta-row">
            <text class="meta-ingredients">{{ formatPurchaseSummary(sheet) }}</text>
            <text v-if="formatSheetDateLabel(sheet)" class="meta-date">
              {{ formatSheetDateLabel(sheet) }}
            </text>
          </view>

          <!-- 底部操作栏：左下轻删除，右侧调整份量 + 查看制作单 -->
          <view class="card-actions">
            <view
              class="delete-link"
              :class="{ 'delete-link--disabled': isDeleting(sheet.id) }"
              @tap.stop="confirmDeleteSheet(sheet)"
            >
              <text class="delete-link-text">
                {{ isDeleting(sheet.id) ? '删除中...' : '删除' }}
              </text>
            </view>

            <view class="action-group">
              <button
                v-if="!sheet.recipeUnpublished"
                class="action-btn action-btn--secondary"
                @tap.stop="adjustPortion(sheet)"
              >
                调整份量
              </button>
              <button
                class="action-btn action-btn--primary"
                @tap.stop="viewSheet(sheet)"
              >
                查看制作单
              </button>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import {
  deleteDiySheet,
  fetchMyDiySheets,
  type DIYSheetSummary,
} from '../../api/diy-sheets'
import { getRecipeCoverImageUrl } from '../../utils/config'
import {
  buildAdjustPortionUrl,
  buildDeleteConfirmContent,
  buildDiySheetDetailUrl,
  buildDogFilterOptions,
  filterSheetsByDog,
  formatPackagePlanSummary,
  formatPurchaseSummary,
  formatSheetDateLabel,
  formatTotalWeight,
  getRecipeInitial,
  getSheetBagCount,
  getSheetTotalWeightG,
  isSheetArchived,
} from './helpers'

const sheetList = ref<DIYSheetSummary[]>([])
const isLoading = ref(true)
const loadError = ref('')
const activeDogKey = ref('all')
const deletingMap = ref<Record<string, boolean>>({})
/** 封面降级阶段：0/未记录=缩略图，1=原图兜底，2=品牌占位图 */
const coverFallbackStageMap = ref<Record<string, number>>({})

let hasInitialized = false
let requestSeq = 0
let isDeleteModalOpen = false

const dogFilterOptions = computed(() => buildDogFilterOptions(sheetList.value))

const visibleSheetList = computed(() =>
  filterSheetsByDog(sheetList.value, activeDogKey.value),
)

const summaryCountText = computed(() => {
  if (activeDogKey.value === 'all' || dogFilterOptions.value.length === 0) {
    return `共 ${sheetList.value.length} 份制作单`
  }
  const current = dogFilterOptions.value.find(
    (option) => option.key === activeDogKey.value,
  )
  if (!current) {
    return `共 ${sheetList.value.length} 份制作单`
  }
  return `${current.label} 的制作单（${visibleSheetList.value.length} 份）`
})

function syncActiveDogFilter() {
  if (activeDogKey.value === 'all') return
  const exists = dogFilterOptions.value.some(
    (option) => option.key === activeDogKey.value,
  )
  if (!exists) {
    activeDogKey.value = 'all'
  }
}

function isAuthError(error: unknown): boolean {
  const err = error as { statusCode?: number; status?: number; message?: string } | null
  if (!err) return false
  if (err.statusCode === 401 || err.status === 401) return true
  const msg = String(err.message || '')
  return msg.includes('Authentication') || msg.includes('登录') || msg.includes('Unauthorized')
}

async function loadSheetList(options: { silent?: boolean } = {}) {
  const seq = ++requestSeq

  const shouldShowInitialLoading = !options.silent && sheetList.value.length === 0
  if (shouldShowInitialLoading) {
    isLoading.value = true
    loadError.value = ''
  }

  try {
    const res: any = await fetchMyDiySheets()
    if (seq !== requestSeq) return
    if (res?.code === 0 && Array.isArray(res.data)) {
      sheetList.value = res.data
      loadError.value = ''
      coverFallbackStageMap.value = {}
      syncActiveDogFilter()
    } else {
      throw new Error(res?.message || '加载失败')
    }
  } catch (error) {
    if (seq !== requestSeq) return
    console.error('[DiySheetList] Load error:', error)
    const authFailed = isAuthError(error)
    if (sheetList.value.length === 0) {
      loadError.value = authFailed
        ? '登录状态已失效，请重新登录后查看您的制作单。'
        : '网络不太顺畅，暂时没能拿到您的制作单，请稍后重试。'
    } else if (!options.silent) {
      uni.showToast({
        title: authFailed ? '登录已失效，请重新登录' : '刷新失败，请稍后重试',
        icon: 'none',
      })
    }
  } finally {
    if (seq === requestSeq) {
      isLoading.value = false
    }
  }
}

function retryLoad() {
  void loadSheetList()
}

function selectDogFilter(dogKey: string) {
  activeDogKey.value = dogKey
}

function resolveCoverUrl(sheet: DIYSheetSummary): string {
  const stage = coverFallbackStageMap.value[sheet.id] || 0
  if (stage >= 2) return ''
  const raw = String(sheet.recipeCoverImageUrl || '').trim()
  if (!raw) return ''
  return getRecipeCoverImageUrl(raw, { skipOptimization: stage === 1 })
}

function handleCoverError(sheet: DIYSheetSummary) {
  const currentStage = coverFallbackStageMap.value[sheet.id] || 0
  const raw = String(sheet.recipeCoverImageUrl || '').trim()
  if (currentStage === 0 && raw) {
    const optimized = getRecipeCoverImageUrl(raw)
    const original = getRecipeCoverImageUrl(raw, { skipOptimization: true })
    if (original && original !== optimized) {
      coverFallbackStageMap.value = {
        ...coverFallbackStageMap.value,
        [sheet.id]: 1,
      }
      return
    }
  }
  coverFallbackStageMap.value = {
    ...coverFallbackStageMap.value,
    [sheet.id]: 2,
  }
}

function formatSheetWeight(sheet: DIYSheetSummary): string {
  return formatTotalWeight(getSheetTotalWeightG(sheet))
}

function isDeleting(sheetId: string): boolean {
  return Boolean(deletingMap.value[sheetId])
}

function setDeleting(sheetId: string, value: boolean) {
  if (value) {
    deletingMap.value = { ...deletingMap.value, [sheetId]: true }
  } else {
    const next = { ...deletingMap.value }
    delete next[sheetId]
    deletingMap.value = next
  }
}

function viewSheet(sheet: DIYSheetSummary) {
  if (!sheet?.id) {
    uni.showToast({
      title: '制作单不存在',
      icon: 'none',
    })
    return
  }

  uni.navigateTo({
    url: buildDiySheetDetailUrl(sheet),
  })
}

function adjustPortion(sheet: DIYSheetSummary) {
  if (!sheet?.recipeId) {
    uni.showToast({
      title: '该食谱信息暂不可用',
      icon: 'none',
    })
    return
  }

  uni.navigateTo({
    url: buildAdjustPortionUrl(sheet),
  })
}

function confirmDeleteSheet(sheet: DIYSheetSummary) {
  if (!sheet?.id || isDeleting(sheet.id) || isDeleteModalOpen) return

  isDeleteModalOpen = true
  uni.showModal({
    title: '确认删除制作单',
    content: buildDeleteConfirmContent(sheet),
    confirmText: '确认删除',
    cancelText: '再想想',
    confirmColor: '#b4553f',
    success: async (res) => {
      isDeleteModalOpen = false
      if (!res.confirm) return
      setDeleting(sheet.id, true)
      try {
        const deleteRes: any = await deleteDiySheet(sheet.id)
        if (deleteRes === undefined || deleteRes?.code === 0) {
          // 递增序号，丢弃删除前发出的在途列表刷新，防止已删卡片复活
          requestSeq += 1
          sheetList.value = sheetList.value.filter(
            (item) => item.id !== sheet.id,
          )
          syncActiveDogFilter()
          uni.showToast({
            title: '已删除',
            icon: 'success',
          })
        } else {
          uni.showToast({
            title: deleteRes?.message || '删除失败',
            icon: 'none',
          })
        }
      } catch (error) {
        console.error('[DiySheetList] Delete error:', error)
        uni.showToast({
          title: '删除失败，请稍后重试',
          icon: 'none',
        })
      } finally {
        setDeleting(sheet.id, false)
      }
    },
    fail: () => {
      isDeleteModalOpen = false
    },
  })
}

function goToRecipeList() {
  uni.switchTab({
    url: '/pages/home/index',
  })
}

onMounted(async () => {
  hasInitialized = true
  await loadSheetList()
})

onShow(() => {
  if (!hasInitialized) return
  void loadSheetList({ silent: true })
})

onPullDownRefresh(async () => {
  try {
    await loadSheetList()
  } finally {
    uni.stopPullDownRefresh()
  }
})
</script>

<style scoped>
.diy-sheet-list-page {
  min-height: 100vh;
  background: #f0f3e9;
  padding: 16rpx 24rpx calc(48rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

/* 初次加载态 */
.loading-state {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: 220rpx;
}

.loading-text {
  font-size: 28rpx;
  color: #6b6653;
}

/* 空状态 / 失败状态卡片 */
.state-card {
  margin-top: 112rpx;
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  padding: 72rpx 44rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.state-emblem {
  width: 112rpx;
  height: 112rpx;
  border-radius: 56rpx;
  background: #f6efe0;
  border: 1rpx solid #e2cfa6;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 28rpx;
}

.state-emblem--warn {
  background: #fdf2ef;
  border-color: #efd3cb;
}

.state-emblem-text {
  font-size: 44rpx;
  font-weight: 700;
  color: #8a6b33;
}

.state-emblem--warn .state-emblem-text {
  color: #b4553f;
}

.state-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
  margin-bottom: 14rpx;
}

.state-desc {
  font-size: 26rpx;
  color: #6b6653;
  text-align: center;
  line-height: 1.65;
  margin-bottom: 44rpx;
}

.btn-primary-pill {
  margin: 0;
  min-width: 300rpx;
  height: 80rpx;
  padding: 0 44rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  white-space: nowrap;
  box-sizing: border-box;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.55);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
}

.btn-primary-pill::after {
  border: none;
}

/* 列表主体 */
.list-body {
  display: flex;
  flex-direction: column;
}

.list-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4rpx 6rpx 18rpx;
}

.summary-count {
  font-size: 24rpx;
  font-weight: 500;
  color: #6b6653;
}

.summary-hint {
  font-size: 22rpx;
  color: #8c8670;
}

/* 多宠按狗狗筛选栏 */
.dog-filter-scroll {
  width: 100%;
  white-space: nowrap;
  margin-bottom: 20rpx;
}

.dog-filter-row {
  display: inline-flex;
  align-items: center;
  gap: 14rpx;
  padding-bottom: 4rpx;
}

.dog-filter-pill {
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #dce2cc;
  flex-shrink: 0;
}

.dog-filter-pill--active {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.dog-filter-text {
  font-size: 24rpx;
  font-weight: 500;
  color: #524e3f;
}

.dog-filter-pill--active .dog-filter-text {
  color: #f3eddd;
  font-weight: 600;
}

/* 制作单卡片 */
.sheet-list {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.sheet-card {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  padding: 28rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
  display: flex;
  flex-direction: column;
  gap: 22rpx;
}

.sheet-card--hover {
  opacity: 0.96;
}

/* 头部：16:9 固定尺寸封面 + 标题与徽章 */
.card-head {
  display: flex;
  align-items: center;
  gap: 22rpx;
}

.cover-thumb {
  width: 216rpx;
  height: 122rpx;
  aspect-ratio: 16 / 9;
  border-radius: 18rpx;
  overflow: hidden;
  flex-shrink: 0;
  border: 1rpx solid rgba(30, 58, 47, 0.1);
  background: #1e3a2f;
}

.cover-image {
  width: 100%;
  height: 100%;
  display: block;
}

.cover-placeholder {
  width: 100%;
  height: 100%;
  background: linear-gradient(145deg, #2b5040 0%, #1e3a2f 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
}

.cover-initial {
  font-size: 38rpx;
  font-weight: 700;
  color: #f3eddd;
  line-height: 1;
}

.cover-brand {
  font-size: 18rpx;
  letter-spacing: 2rpx;
  color: #d8bc85;
}

.head-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.head-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12rpx;
}

.recipe-name {
  flex: 1;
  min-width: 0;
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
  line-height: 1.38;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.card-arrow {
  font-size: 32rpx;
  color: #b9b5a4;
  line-height: 1.1;
  flex-shrink: 0;
}

.badge-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.dog-badge {
  max-width: 200rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  background: #eef3e6;
  color: #1e3a2f;
  font-size: 22rpx;
  font-weight: 500;
}

.archive-badge {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  background: #f2efe4;
  border: 1rpx solid #e3dcc7;
  color: #7b7359;
  font-size: 22rpx;
  font-weight: 500;
  flex-shrink: 0;
}

.unpublished-badge {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  background: #efefe9;
  border: 1rpx solid #dedcd2;
  color: #7c7869;
  font-size: 22rpx;
  font-weight: 500;
  flex-shrink: 0;
}

/* 核心制作事实盒（单行双列：本单总重 + 分装方案） */
.fact-box {
  background: #f4f6ec;
  border: 1rpx solid #e7ebda;
  border-radius: 20rpx;
  padding: 20rpx 22rpx;
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
}

.fact-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.fact-label {
  font-size: 22rpx;
  color: #7c7662;
}

.fact-value-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6rpx;
}

.fact-weight {
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
  line-height: 1.25;
}

.fact-bags {
  font-size: 22rpx;
  color: #6b6653;
}

.fact-plan {
  font-size: 24rpx;
  font-weight: 600;
  color: #26261f;
  line-height: 1.4;
}

/* 采购概览 + 保存/下单日期 */
.meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 0 4rpx;
}

.meta-ingredients {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #6b6653;
}

.meta-date {
  font-size: 22rpx;
  color: #8c8670;
  flex-shrink: 0;
}

/* 底部操作栏 */
.card-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 18rpx;
  border-top: 1rpx solid #eef1e2;
  gap: 16rpx;
}

.delete-link {
  padding: 10rpx 16rpx 10rpx 4rpx;
  flex-shrink: 0;
}

.delete-link--disabled {
  opacity: 0.45;
}

.delete-link-text {
  font-size: 24rpx;
  font-weight: 500;
  color: #b4553f;
}

.action-group {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-shrink: 0;
}

.action-btn {
  margin: 0;
  height: 64rpx;
  padding: 0 28rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  border-radius: 999rpx;
  font-size: 24rpx;
  box-sizing: border-box;
}

.action-btn::after {
  border: none;
}

.action-btn--secondary {
  background: #fbfcf7;
  border: 1rpx solid #cfd8c8;
  color: #1e3a2f;
  font-weight: 500;
}

.action-btn--primary {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.55);
  color: #f3eddd;
  font-weight: 600;
}
</style>
