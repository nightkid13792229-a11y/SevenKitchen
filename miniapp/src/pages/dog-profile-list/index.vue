<template>
  <view class="container">
    <view class="dog-list">
      <view
        v-for="dog in dogs"
        :key="dog.id"
        class="dog-card"
        @tap="viewDog(dog.id)"
      >
        <view class="dog-card-content">
          <image
            class="dog-avatar"
            :src="resolveDogAvatarSrc(dog.avatarUrl)"
            mode="aspectFill"
          />
          <view class="dog-main-info">
            <view class="name-row">
              <text class="dog-name">{{ dog.name }}</text>
              <text class="gender-icon" :class="dog.gender === 'MALE' ? 'male' : 'female'">
                {{ dog.gender === 'MALE' ? '♂' : '♀' }}
              </text>
            </view>
            <text class="dog-breed">{{ formatDogSubtitle(dog) }}</text>
          </view>
          <view class="dog-more-btn" @tap.stop="openDogActions(dog)">
            <text class="dog-more-btn__dots">···</text>
          </view>
        </view>
        <view class="dog-card-footer" @tap.stop>
          <view class="dog-card-actions">
            <text class="quick-action-btn quick-action-btn--primary" @tap.stop="viewDog(dog.id)">
              查看档案
            </text>
            <text class="quick-action-btn quick-action-btn--health" @tap.stop="goToDogHealth(dog.id)">
              健康管理
            </text>
          </view>
          <text class="arrow" @tap.stop="viewDog(dog.id)">›</text>
        </view>
      </view>
      
      <!-- Empty State: No dogs and not loading -->
      <view v-if="dogs.length === 0 && !isLoading && !loadError" class="empty-state">
        <text class="empty-text">还没有狗狗档案</text>
        <button class="btn-empty-action" @tap="createDog">创建狗狗档案</button>
      </view>
      
      <!-- Error State: Load failed -->
      <view v-if="loadError && dogs.length === 0" class="error-state">
        <text class="error-text">加载失败，可重试</text>
        <button class="btn-retry" @tap="loadDogs">重试</button>
      </view>
    </view>
    
    <view class="bottom-bar">
      <button class="btn-add" @tap="createDog">＋ 添加狗狗</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request, waitForToken } from '../../utils/api'
import { getCachedDogs, removeDogFromCache, setCachedDogs } from '../../utils/dog-cache'
import { resolveDogProfileEntryRoute } from '../../utils/dog-profile-form'
import { navigateToDogCreate } from '../../utils/dog-profile-entry'
import { resolveDogAvatarSrc } from '../../utils/dog-avatar'
import { calculateDogAgeText, formatWeightWithJin } from '../../utils/dog-profile-overview'

interface DogProfile {
  id: string
  name: string
  avatarUrl?: string | null
  gender?: string
  breedName?: string
  customBreedName?: string | null
  birthday: string
  currentWeightKg?: number
}

const dogs = ref<DogProfile[]>([])
const isLoading = ref(false)
const loadError = ref(false)
const deletingDogId = ref('')

onMounted(() => {
  loadDogs()
})

// Reload when page is shown (e.g., navigating back from create page)
onShow(async () => {
  // Wait for token to be ready before making API requests
  // This prevents 401 errors from race conditions with auto-login
  await waitForToken()
  loadDogs()
})

function loadDogs() {
  isLoading.value = true
  loadError.value = false
  
  // Load from cache first (immediate display)
  const cachedDogs = getCachedDogs()
  if (cachedDogs.length > 0) {
    dogs.value = cachedDogs
    console.info(`[DogList] Loaded ${cachedDogs.length} dogs from cache`)
  }
  
  // Try to fetch from backend
  request({
    url: '/dogs',
    method: 'GET'
  }).then((res: any) => {
    if (res.code === 0 && res.data) {
      // Backend returned a list - update cache and display
      const backendDogs = Array.isArray(res.data) ? res.data : []
      setCachedDogs(backendDogs)
      dogs.value = backendDogs
      loadError.value = false
      console.info(`[DogList] Loaded ${backendDogs.length} dogs from backend`)
    } else {
      // Invalid response format - keep cache if available
      if (dogs.value.length === 0) {
        loadError.value = true
      }
    }
  }).catch((err: any) => {
    // Network or API error
    const errMsg = err?.message || String(err) || ''
    console.warn('[DogList] Failed to fetch from backend:', errMsg)
    
    // If no cache data, show error state
    if (dogs.value.length === 0) {
      loadError.value = true
    }
    // If cache exists, keep showing cache (silent failure)
  }).finally(() => {
    isLoading.value = false
  })
}

function viewDog(dogId: string) {
  uni.navigateTo({
    url: resolveDogProfileEntryRoute(dogId)
  })
}

function goToDogHealth(dogId: string) {
  uni.navigateTo({
    url: `/pages/dog-profile-health/index?dogId=${encodeURIComponent(dogId)}`,
  })
}

function openDogActions(dog: DogProfile) {
  if (deletingDogId.value === dog.id) {
    return
  }

  uni.showActionSheet({
    itemList: ['查看档案', '健康管理', '删除该狗狗档案'],
    success: ({ tapIndex }) => {
      if (tapIndex === 0) {
        viewDog(dog.id)
      } else if (tapIndex === 1) {
        goToDogHealth(dog.id)
      } else if (tapIndex === 2) {
        confirmDeleteDog(dog)
      }
    },
  })
}

function createDog() {
  navigateToDogCreate({ source: 'dog_list' })
}

function confirmDeleteDog(dog: DogProfile) {
  if (deletingDogId.value) {
    return
  }

  uni.showModal({
    title: '删除爱犬档案',
    // 提前说清「有订单的档案不能删」，避免用户点完删除才被后端拒绝
    content: `确定要删除“${dog.name}”的档案吗？删除后不可恢复。\n\n若这只狗狗已有订单，档案需要保留用于订单记录，将无法删除。`,
    confirmText: '删除',
    confirmColor: '#fa5151',
    success: (res) => {
      if (res.confirm) {
        void deleteDogProfile(dog)
      }
    }
  })
}

function resolveDeleteErrorMessage(err: any): string {
  const raw = typeof err?.message === 'string' ? err.message.trim() : ''
  if (!raw) {
    return '删除失败，请检查网络后重试'
  }
  if (raw === 'Authentication required') {
    return '登录状态已失效，请重新登录后再试'
  }
  return raw
}

async function deleteDogProfile(dog: DogProfile) {
  if (deletingDogId.value === dog.id) {
    return
  }

  deletingDogId.value = dog.id
  let loadingVisible = true
  const closeLoading = () => {
    if (!loadingVisible) {
      return
    }
    loadingVisible = false
    uni.hideLoading()
  }

  uni.showLoading({ title: '删除中...', mask: true })

  try {
    await request({
      url: `/dogs/${dog.id}`,
      method: 'DELETE',
      suppressErrorToast: true
    })

    dogs.value = dogs.value.filter(item => item.id !== dog.id)
    removeDogFromCache(dog.id)
    loadError.value = false

    // 微信中 showLoading 与 showToast 共用提示层，必须先关闭 loading 再弹提示
    closeLoading()
    uni.showToast({
      title: '删除成功',
      icon: 'success'
    })
  } catch (err: any) {
    console.error('[DogList] Failed to delete dog:', err)
    closeLoading()
    uni.showModal({
      title: '无法删除档案',
      content: resolveDeleteErrorMessage(err),
      showCancel: false,
      confirmText: '知道了'
    })
  } finally {
    closeLoading()
    deletingDogId.value = ''
  }
}

function formatDogSubtitle(dog: DogProfile) {
  const breedText = String(dog.customBreedName || dog.breedName || '').trim() || '未知品种'
  const weightText = formatWeightWithJin(dog.currentWeightKg)
  const ageText = calculateDogAgeText(dog.birthday)
  return [breedText, weightText, ageText].filter(Boolean).join(' · ')
}
</script>

<style scoped>
.container {
  padding: 24rpx;
  padding-bottom: 120rpx;
}

.dog-list {
  padding: 4rpx 0;
}

/* 狗狗卡片样式 */
.dog-card {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  padding: 30rpx;
  margin-bottom: 20rpx;
  border-radius: 28rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
  display: flex;
  flex-direction: column;
  transition: all 0.3s ease;
}

.dog-card:active {
  transform: scale(0.98);
  box-shadow: 0 4rpx 16rpx rgba(30, 46, 36, 0.08);
}

.dog-card-content {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 22rpx;
}

.dog-avatar {
  width: 96rpx;
  height: 96rpx;
  border-radius: 26rpx;
  flex-shrink: 0;
  background: #eef2e4;
  border: 1rpx solid rgba(176, 141, 79, 0.24);
}

.dog-main-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.dog-name {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gender-icon {
  flex-shrink: 0;
  font-size: 28rpx;
  font-weight: bold;
}

.gender-icon.male {
  color: #b08d4f;
}

.gender-icon.female {
  color: #c48f77;
}

.dog-breed {
  font-size: 26rpx;
  color: #968f6d;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dog-more-btn {
  flex-shrink: 0;
  padding: 10rpx 16rpx;
  border-radius: 16rpx;
  background: #f2f4ea;
}

.dog-more-btn__dots {
  font-size: 26rpx;
  font-weight: 700;
  color: #6b6653;
  letter-spacing: 2rpx;
}

.arrow {
  font-size: 32rpx;
  color: #b08d4f;
  font-weight: bold;
}

.dog-card-footer {
  width: 100%;
  margin-top: 22rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #eef1e2;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16rpx;
}

.dog-card-actions {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.quick-action-btn {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
}

.quick-action-btn--primary {
  color: #1e3a2f;
  background: #eef4ea;
}

.quick-action-btn--health {
  color: #0e6f78;
  background: #e4f1f2;
}

/* 空状态样式 */
.empty-state {
  text-align: center;
  padding: 100rpx 0;
  color: #968f6d;
}

.empty-text {
  display: block;
  margin-bottom: 30rpx;
  font-size: 28rpx;
}

.btn-empty-action {
  width: 200rpx;
  height: 70rpx;
  line-height: 70rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.6);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
}

/* 错误状态样式 */
.error-state {
  text-align: center;
  padding: 100rpx 0;
}

.error-text {
  display: block;
  margin-bottom: 30rpx;
  font-size: 28rpx;
  color: #b4553f;
}

.btn-retry {
  width: 200rpx;
  height: 70rpx;
  line-height: 70rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.6);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
}

/* 底部按钮栏 */
.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: #fbfcf7;
  padding: 20rpx;
  border-top: 1rpx solid #e5e8d4;
  box-shadow: 0 -4rpx 16rpx rgba(30, 46, 36, 0.06);
}

.btn-add {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.6);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 32rpx;
  font-weight: bold;
  border: none;
}

.btn-add::after {
  border: none;
}
</style>
