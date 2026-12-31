<template>
  <view class="favorite-recipes">
    <!-- 初次加载状态 -->
    <view v-if="isLoading" class="loading-state">
      <text class="loading-text">正在加载收藏的食谱...</text>
    </view>

    <!-- 加载失败状态 -->
    <view v-else-if="loadError && favorites.length === 0" class="state-card">
      <view class="state-emblem state-emblem--warn">
        <text class="state-emblem-text">!</text>
      </view>
      <text class="title">加载收藏列表失败</text>
      <text class="desc">{{ loadError }}</text>
      <button class="btn-browse" @tap="retryLoadFavorites">重新加载</button>
    </view>

    <!-- 空状态 -->
    <view v-else-if="favorites.length === 0" class="state-card">
      <view class="state-emblem">
        <text class="state-emblem-text">藏</text>
      </view>
      <text class="title">还没有收藏的食谱</text>
      <text class="desc">看到心仪的鲜食食谱，点击收藏就能随时回来查看</text>
      <button class="btn-browse" @tap="goToRecipeList">去逛逛食谱</button>
    </view>

    <!-- 食谱列表 -->
    <view v-else class="recipe-list">
      <view class="list-header">
        <text class="list-summary">共收藏 {{ total || favorites.length }} 道食谱</text>
        <view class="header-cart-link" @tap="goToFreshCart">
          <image class="header-cart-icon" src="/static/me-icons/menu-cart.png" mode="aspectFit" />
          <text class="header-cart-text">
            鲜食购物车{{ freshCartCount > 0 ? ` (${freshCartCount})` : '' }}
          </text>
        </view>
      </view>

      <view
        v-for="item in favorites"
        :key="item.id"
        class="recipe-card"
        :class="{ 'recipe-card--unpublished': isItemUnpublished(item) }"
        @tap="handleCardTap(item)"
      >
        <image
          v-if="item.recipe?.coverImageUrl"
          class="recipe-cover"
          :src="normalizeImageUrl(item.recipe.coverImageUrl)"
          mode="aspectFill"
        />
        <view v-else class="recipe-cover-placeholder">
          <text class="placeholder-initial">{{ getRecipeInitial(item.recipe?.name) }}</text>
          <text class="placeholder-brand">Setar</text>
        </view>

        <view class="recipe-info">
          <view class="recipe-name-row">
            <text class="recipe-name">{{ item.recipe?.name || '未知食谱' }}</text>
            <text v-if="isItemUnpublished(item)" class="unpublished-pill">已下架</text>
            <text
              v-else-if="getFavoriteAllergyBadge(item)"
              class="allergy-pill"
            >含过敏食材</text>
          </view>
          <text
            v-if="!isItemUnpublished(item) && getFavoriteAllergyBadge(item)"
            class="allergy-detail-text"
          >{{ getFavoriteAllergyBadge(item) }}</text>
          <text v-if="item.recipe?.description" class="recipe-desc">
            {{ item.recipe.description }}
          </text>

          <view class="recipe-meta">
            <text
              v-if="getReferencePriceText(item.recipe?.recipeId)"
              class="recipe-price"
            >
              {{ getReferencePriceText(item.recipe?.recipeId) }}
            </text>
            <text class="meta-item">
              能量 {{ item.recipe?.energyDensityKcalPerKg || 0 }} kcal/kg
            </text>
          </view>

          <!-- 健康标签暂不展示：待标签字典合规化后仅展示合规标签 -->
        </view>

        <view class="recipe-action-row">
          <text v-if="!isItemUnpublished(item)" class="action-detail">查看详情 ›</text>
          <text v-else class="action-detail action-detail--muted">该食谱已下架</text>
          <view class="action-right-group">
            <view
              v-if="!isItemUnpublished(item)"
              class="fav-cart-icon-btn"
              :class="{ 'fav-cart-icon-btn--added': isFavoriteInCart(item) }"
              @tap.stop="handleFavoriteAddToCart(item)"
            >
              <image
                class="fav-cart-icon-img"
                :src="isFavoriteInCart(item) ? '/static/ui-icons/cart-checked.png' : '/static/ui-icons/cart-add.png'"
                mode="aspectFit"
              />
            </view>
            <view
              class="action-remove"
              @tap.stop="removeFavorite(item.recipeId, item.recipe?.name)"
            >
              <text class="action-remove-text">取消收藏</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 分页底栏 -->
      <view class="list-footer">
        <text v-if="isLoadingMore" class="footer-status">正在加载更多...</text>
        <view
          v-else-if="hasMore"
          class="footer-load-more"
          @tap="loadMoreFavorites"
        >
          <text class="footer-load-more-text">加载更多</text>
        </view>
        <text v-else class="footer-status">
          已展示全部 {{ total || favorites.length }} 道收藏食谱
        </text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import {
  onShow,
  onReachBottom,
  onShareAppMessage,
  onShareTimeline,
} from '@dcloudio/uni-app'
import { trackShareAction, trackTelemetryEvent } from '../../utils/telemetry'
import {
  getFavorites,
  removeFavorite as apiRemoveFavorite,
  request,
} from '../../utils/api'
import { normalizeImageUrl, CURRENT_SHARE_CONFIG } from '../../utils/config'
import {
  addFreshCartItem,
  getFreshCart,
  type FreshCartItem,
} from '../../utils/fresh-cart'
import { dogApi } from '../../api/dogs'
import {
  confirmAllergyModal,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
  type DogAllergenProfile,
} from '../../utils/dog-allergy-match'

interface FavoriteItem {
  id: string
  recipeId: string
  isUnpublished?: boolean
  recipe: {
    id: string
    recipeId: string
    version: number
    name: string
    coverImageUrl?: string
    description?: string
    energyDensityKcalPerKg: number
    targetHealthTags?: string[]
    ingredientNames?: string[]
    isUnpublished?: boolean
  } | null
  createdAt: string
}

const favorites = ref<FavoriteItem[]>([])
const isLoading = ref(true)
const isLoadingMore = ref(false)
const loadError = ref('')
const currentPage = ref(1)
const pageSize = 20
const total = ref(0)
const hasMore = ref(false)
const referencePriceMap = ref<Record<string, number>>({})
const freshCartItems = ref<FreshCartItem[]>([])
const freshCartCount = ref(0)
const dogAllergenProfiles = ref<Array<{ name: string; profile: DogAllergenProfile }>>([])

async function loadDogAllergenProfiles() {
  try {
    const res: any = await dogApi.list()
    const list: any[] = res?.code === 0 && Array.isArray(res?.data) ? res.data : []
    const loaded = await Promise.all(
      list.map(async (dog) => {
        try {
          const pRes: any = await dogApi.allergenProfile(dog.id)
          const normalized =
            pRes?.code === 0 ? normalizeDogAllergenProfile(pRes.data) : null
          return normalized && normalized.hasAnyAllergen
            ? { name: String(dog.name || '狗狗'), profile: normalized }
            : null
        } catch {
          return null
        }
      }),
    )
    dogAllergenProfiles.value = loaded.filter(
      (x): x is { name: string; profile: DogAllergenProfile } => Boolean(x),
    )
  } catch {
    // 过敏读取失败不阻塞收藏浏览
  }
}

function getFavoriteAllergyBadge(item: FavoriteItem): string {
  const names = item.recipe?.ingredientNames || []
  if (names.length === 0 || dogAllergenProfiles.value.length === 0) return ''
  const parts: string[] = []
  for (const dog of dogAllergenProfiles.value) {
    const match = matchRecipeAllergens(names, dog.profile)
    if (match.hasMatch) {
      parts.push(
        dogAllergenProfiles.value.length > 1
          ? `${dog.name}含${match.matchedIngredients.slice(0, 2).join('、')}`
          : `含${match.matchedIngredients.slice(0, 2).join('、')}`,
      )
    }
  }
  return parts.join('；')
}

function syncFavoriteCartState() {
  freshCartItems.value = getFreshCart()
  freshCartCount.value = freshCartItems.value.length
}

function isFavoriteInCart(item: FavoriteItem): boolean {
  const id = item.recipe?.recipeId || item.recipe?.id || item.recipeId
  const seriesId = (item.recipe as any)?.seriesId || null
  if (!id && !seriesId) return false
  return freshCartItems.value.some(
    (c) =>
      (id && (c.recipeId === id || c.baseRecipeId === id)) ||
      (Boolean(seriesId) && c.seriesId === seriesId),
  )
}

async function handleFavoriteAddToCart(item: FavoriteItem) {
  const recipe = item.recipe
  const targetId = recipe?.recipeId || recipe?.id || item.recipeId
  if (!targetId || isItemUnpublished(item)) return
  if (isFavoriteInCart(item)) {
    goToFreshCart()
    return
  }
  const badge = getFavoriteAllergyBadge(item)
  if (badge) {
    const ok = await confirmAllergyModal({
      title: '过敏原提醒',
      content: `「${recipe?.name || '该食谱'}」含有狗狗过敏的食材（${badge}）。确认还要加入购物车吗？`,
      confirmText: '确认加购',
      cancelText: '先不加',
    })
    if (!ok) return
  }
  const res = addFreshCartItem({
    recipeId: targetId,
    baseRecipeId: targetId,
    seriesId: (recipe as any)?.seriesId || null,
    name: recipe?.name || '鲜食食谱',
    coverImageUrl: recipe?.coverImageUrl || null,
    energyDensityKcalPerKg: Number(recipe?.energyDensityKcalPerKg) || 1200,
    mode: 'cycle',
    cycleDays: 7,
    packagePlan: [],
  })
  if (res.reachedLimit) {
    uni.showToast({ title: '购物车最多添加 12 道食谱', icon: 'none' })
    return
  }
  syncFavoriteCartState()
  uni.showToast({ title: '已加入鲜食购物车', icon: 'none' })
}

function goToFreshCart() {
  uni.navigateTo({ url: '/pages/fresh-cart/index' })
}

const HOME_RECIPE_STATS_DIRTY_KEY = 'home_recipe_stats_dirty'
let hasInitialized = false
let referencePriceRequestSeq = 0

function computeHasMore(
  loadedCount: number,
  totalCount: number,
  page: number,
  totalPages?: number,
): boolean {
  if (typeof totalPages === 'number' && totalPages > 0) {
    return page < totalPages && loadedCount < totalCount
  }
  return loadedCount < totalCount
}

async function loadReferencePrices(items: FavoriteItem[]): Promise<void> {
  const targetIds = Array.from(
    new Set(
      items
        .map((item) => item.recipe?.recipeId)
        .filter(
          (id): id is string =>
            Boolean(id) && referencePriceMap.value[id] === undefined,
        ),
    ),
  ).slice(0, 30)

  if (targetIds.length === 0) return

  const requestSeq = referencePriceRequestSeq

  try {
    const res: any = await request({
      url: '/recipes/reference-prices',
      method: 'GET',
      data: { ids: targetIds.join(',') },
      quiet: true,
      suppressErrorToast: true,
    })

    if (res?.code !== 0 || requestSeq !== referencePriceRequestSeq) return

    const responseItems = Array.isArray(res?.data?.items) ? res.data.items : []
    const nextMap = { ...referencePriceMap.value }

    responseItems.forEach((entry: any) => {
      const recipeId = entry?.recipeId
      const minPricePer100g = Number(entry?.minPricePer100g)
      if (!recipeId || !Number.isFinite(minPricePer100g) || !(minPricePer100g > 0)) {
        return
      }
      nextMap[recipeId] = minPricePer100g
    })

    referencePriceMap.value = nextMap
  } catch (error) {
    console.warn('[FavoriteRecipes] Load reference prices failed:', error)
  }
}

function getReferencePriceText(recipeId?: string): string {
  if (!recipeId) return ''
  const price = referencePriceMap.value[recipeId]
  if (!Number.isFinite(price) || !(price > 0)) return ''
  return `约¥${price.toFixed(2)}/100g`
}

function getRecipeInitial(name?: string): string {
  const trimmed = String(name || '').trim()
  return trimmed ? trimmed.slice(0, 1) : '食'
}

// 加载收藏列表（reset=true 重新加载第1页，reset=false 追加下一页）
async function loadFavorites(reset = true): Promise<void> {
  if (!reset && (isLoading.value || isLoadingMore.value || !hasMore.value)) {
    return
  }

  const targetPage = reset ? 1 : currentPage.value + 1
  if (reset) {
    loadError.value = ''
    if (favorites.value.length === 0) {
      isLoading.value = true
    }
  } else {
    isLoadingMore.value = true
  }

  try {
    const result = await getFavorites(targetPage, pageSize)
    const incomingList: FavoriteItem[] = Array.isArray(result?.list) ? result.list : []
    const resolvedTotal = Number(result?.total) || 0

    if (reset) {
      favorites.value = incomingList
      currentPage.value = Number(result?.page) || 1
      total.value = resolvedTotal
      hasMore.value = computeHasMore(
        favorites.value.length,
        resolvedTotal,
        currentPage.value,
        result?.totalPages,
      )
      referencePriceRequestSeq += 1
      referencePriceMap.value = {}
      void loadReferencePrices(incomingList)
      void loadDogAllergenProfiles()
    } else {
      const existingIds = new Set(favorites.value.map((item) => item.id))
      const appended = incomingList.filter((item) => !existingIds.has(item.id))
      favorites.value = [...favorites.value, ...appended]
      currentPage.value = Number(result?.page) || targetPage
      total.value = resolvedTotal || favorites.value.length
      hasMore.value =
        incomingList.length > 0 &&
        computeHasMore(
          favorites.value.length,
          total.value,
          currentPage.value,
          result?.totalPages,
        )
      void loadReferencePrices(appended)
    }
  } catch (error) {
    console.error('[FavoriteRecipes] Failed to load favorites:', error)
    if (reset && favorites.value.length === 0) {
      loadError.value = '网络不太顺畅，请稍后重试'
    }
    uni.showToast({
      title: reset ? '加载失败' : '加载更多失败',
      icon: 'none',
    })
  } finally {
    isLoading.value = false
    isLoadingMore.value = false
  }
}

function retryLoadFavorites(): void {
  void loadFavorites(true)
}

function loadMoreFavorites(): void {
  void loadFavorites(false)
}

// 取消收藏
async function removeFavorite(recipeId: string, recipeName?: string): Promise<void> {
  uni.showModal({
    title: '确认取消收藏',
    content: `确定要取消收藏“${recipeName || '该食谱'}”吗？`,
    confirmColor: '#1e3a2f',
    success: async (res) => {
      if (res.confirm) {
        try {
          await apiRemoveFavorite(recipeId)
          uni.setStorageSync(HOME_RECIPE_STATS_DIRTY_KEY, '1')
          uni.showToast({
            title: '已取消收藏',
            icon: 'success',
          })
          await loadFavorites(true)
        } catch (error) {
          console.error('[FavoriteRecipes] Failed to remove favorite:', error)
          uni.showToast({
            title: (error as Error).message || '取消收藏失败',
            icon: 'none',
          })
        }
      }
    },
  })
}

function isItemUnpublished(item: FavoriteItem): boolean {
  return Boolean(item.isUnpublished || item.recipe?.isUnpublished || !item.recipe)
}

function handleCardTap(item: FavoriteItem): void {
  if (isItemUnpublished(item)) {
    uni.showToast({
      title: '该食谱已下架，可取消收藏',
      icon: 'none',
    })
    return
  }
  goToRecipeDetail(item.recipe?.recipeId)
}

// 跳转到食谱详情
function goToRecipeDetail(recipeId?: string): void {
  if (!recipeId) {
    uni.showToast({
      title: '该食谱信息暂不可用',
      icon: 'none',
    })
    return
  }
  trackTelemetryEvent({
    eventType: 'FUNNEL_STEP',
    eventName: 'favorite_recipe_tap',
    funnelKey: 'me_fulfillment',
    recipeId,
  })
  uni.navigateTo({
    url: `/pages/recipe-detail/index?recipeId=${encodeURIComponent(recipeId)}`,
  })
}

// 跳转到食谱列表
function goToRecipeList(): void {
  uni.switchTab({
    url: '/pages/home/index',
  })
}

onMounted(async () => {
  hasInitialized = true
  syncFavoriteCartState()
  await loadFavorites(true)
})

// 页面显示时重新加载（从详情页返回时同步最新收藏状态）
onShow(() => {
  syncFavoriteCartState()
  if (!hasInitialized) return
  void loadFavorites(true)
})

// 上拉加载下一页收藏
onReachBottom(() => {
  if (hasMore.value && !isLoading.value && !isLoadingMore.value) {
    void loadFavorites(false)
  }
})

// 配置分享功能
onShareAppMessage(() => {
  trackShareAction('app_message', 'pages/favorite-recipes/index')
  return {
    title: '我收藏的狗狗食谱 - Setar赛文的食堂',
    imageUrl: CURRENT_SHARE_CONFIG.defaultImageUrl,
    path: '/pages/favorite-recipes/index',
  }
})

onShareTimeline(() => {
  trackShareAction('timeline', 'pages/favorite-recipes/index')
  return {
    title: '我收藏的狗狗食谱 - Setar赛文的食堂',
    imageUrl: CURRENT_SHARE_CONFIG.defaultImageUrl,
  }
})
</script>

<style scoped>
.favorite-recipes {
  min-height: 100vh;
  background: #f0f3e9;
  padding: 24rpx;
  padding-bottom: calc(48rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

/* 加载状态 */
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

/* 空状态 / 错误状态卡片 */
.state-card {
  margin-top: 120rpx;
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  padding: 72rpx 40rpx;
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

.title {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
  margin-bottom: 14rpx;
}

.desc {
  font-size: 26rpx;
  color: #6b6653;
  text-align: center;
  line-height: 1.6;
  margin-bottom: 44rpx;
}

.btn-browse {
  min-width: 300rpx;
  height: 80rpx;
  line-height: 80rpx;
  padding: 0 44rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.55);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
}

.btn-browse::after {
  border: none;
}

/* 食谱列表 */
.recipe-list {
  display: flex;
  flex-direction: column;
}

.list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8rpx 18rpx;
}

.list-summary {
  font-size: 24rpx;
  color: #6b6653;
}

.recipe-card {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  overflow: hidden;
  margin-bottom: 24rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.recipe-cover {
  width: 100%;
  height: 340rpx;
  background: #f2f4ea;
  display: block;
}

.recipe-cover-placeholder {
  width: 100%;
  height: 340rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
}

.placeholder-initial {
  font-size: 72rpx;
  font-weight: 700;
  color: #f3eddd;
  line-height: 1;
}

.placeholder-brand {
  font-size: 22rpx;
  letter-spacing: 4rpx;
  color: #d8bc85;
}

.recipe-info {
  padding: 24rpx 26rpx 20rpx;
}

.recipe-card--unpublished {
  opacity: 0.78;
}

.recipe-card--unpublished .recipe-cover {
  filter: grayscale(40%);
}

.recipe-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 10rpx;
}

.recipe-name {
  flex: 1;
  min-width: 0;
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
  display: block;
  line-height: 1.4;
}

.unpublished-pill {
  flex-shrink: 0;
  font-size: 22rpx;
  color: #7c7869;
  background: #efefe9;
  border: 1rpx solid #dedcd2;
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
  line-height: 1.3;
}

.recipe-desc {
  font-size: 26rpx;
  color: #6b6653;
  line-height: 1.6;
  margin-bottom: 16rpx;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.recipe-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12rpx;
}

.recipe-price {
  font-size: 30rpx;
  font-weight: 700;
  color: #b4553f;
}

.meta-item {
  font-size: 24rpx;
  color: #8c8670;
}

.recipe-action-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 26rpx;
  border-top: 1rpx solid #eef1e2;
  background: #fbfcf7;
}

.action-detail {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.action-detail--muted {
  font-weight: 400;
  color: #8c8670;
}

.action-remove {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  background: #fdf2ef;
  border: 1rpx solid #efd3cb;
}

.action-remove-text {
  font-size: 24rpx;
  font-weight: 500;
  color: #b4553f;
}

/* 分页底栏 */
.list-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16rpx 0 24rpx;
}

.footer-status {
  font-size: 24rpx;
  color: #8c8670;
}

.footer-load-more {
  padding: 14rpx 40rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #dde3cd;
}

.footer-load-more-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.header-cart-link {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #eef6f1;
  border: 2rpx solid #cde3d6;
}

.header-cart-icon {
  width: 28rpx;
  height: 28rpx;
}

.header-cart-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.action-right-group {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.fav-cart-icon-btn {
  width: 56rpx;
  height: 56rpx;
  border-radius: 50%;
  background: #eef6f1;
  border: 2rpx solid #cde3d6;
  display: flex;
  align-items: center;
  justify-content: center;
}

.fav-cart-icon-btn--added {
  background: #d8efe2;
  border-color: #2d6a4f;
}

.fav-cart-icon-img {
  width: 30rpx;
  height: 30rpx;
}
.allergy-pill {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  background: #fbeceb;
  color: #a63d33;
  border: 1rpx solid #e6b7b0;
  margin-left: 10rpx;
}

.allergy-detail-text {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #9c4531;
  line-height: 1.4;
}
</style>
