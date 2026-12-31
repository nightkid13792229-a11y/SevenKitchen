<template>
  <view class="page">
    <view v-if="loading" class="state">加载中…</view>

    <view v-else-if="!enabled || packs.length === 0" class="state">
      <text class="state-title">试吃装暂未开放</text>
      <text class="state-desc">我们正在准备中，稍后再来看看</text>
    </view>

    <view v-else class="list">
      <view
        v-for="pack in packs"
        :key="pack.id"
        class="card"
        @tap="goDetail(pack)"
      >
        <view v-if="pack.coverImageUrl" class="cover-wrap">
          <image
            class="cover"
            :src="pack.coverImageUrl"
            mode="aspectFill"
          />
        </view>
        <view class="body">
          <text class="name">{{ pack.name }}</text>
          <text v-if="pack.subtitle" class="subtitle">{{ pack.subtitle }}</text>

          <view class="dishes">
            <text
              v-for="dish in pack.items"
              :key="dish.id"
              class="dish"
              >{{ dish.name }}</text
            >
          </view>

          <view class="meta">
            <text class="meta-text"
              >{{ pack.items.length }} 道 · 每道 {{ pack.bagsPerRecipe || 2 }} 袋 × {{ pack.packSpecG || 100 }}g · 共 {{ pack.totalNetWeightG }}g</text
            >
            <text class="eta-text">
              {{ formatEstimatedShippingText(pack.estimatedShippingDate, pack.isShipsToday) }}
            </text>
          </view>

          <view class="price-row">
            <text class="price">¥{{ pack.unitPrice }}</text>
            <text class="price-unit">/ 套</text>
            <text class="free-ship-tag">顺丰冷链包邮</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { onLoad, onPullDownRefresh, onShareAppMessage } from '@dcloudio/uni-app';
import { ref } from 'vue';
import { trackShareAction } from '../../utils/telemetry';
import {
  fetchTastingPacks,
  formatEstimatedShippingText,
  type TastingPack,
} from '../../api/tastingPack';

const loading = ref(true);
const enabled = ref(false);
const packs = ref<TastingPack[]>([]);

async function load() {
  loading.value = true;
  try {
    const res = await fetchTastingPacks();
    if (res.code === 0 && res.data) {
      enabled.value = res.data.enabled !== false;
      packs.value = res.data.items || [];
    } else {
      enabled.value = false;
      packs.value = [];
    }
  } catch (error) {
    console.error('[TastingPackList] 加载失败:', error);
    enabled.value = false;
  } finally {
    loading.value = false;
  }
}

function goDetail(pack: TastingPack) {
  uni.navigateTo({
    url: `/pages/tasting-pack/index?packId=${encodeURIComponent(pack.code)}`,
  });
}

onLoad(load);

onPullDownRefresh(async () => {
  await load();
  uni.stopPullDownRefresh();
});

onShareAppMessage(() => {
  trackShareAction('app_message', 'pages/tasting-pack/list');
  return {
    title: '多种口味一次尝遍 · 鲜食试吃装',
    path: '/pages/tasting-pack/list',
  };
});
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f0f3e9;
  padding: 24rpx;
  box-sizing: border-box;
}

.state {
  padding: 160rpx 40rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
}

.state-title {
  font-size: 32rpx;
  color: #1e3a2f;
  font-weight: 600;
}

.state-desc {
  font-size: 26rpx;
  color: #8a8f86;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.card {
  background: #ffffff;
  border-radius: 20rpx;
  overflow: hidden;
  box-shadow: 0 4rpx 16rpx rgba(30, 58, 47, 0.06);
}

.cover-wrap {
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #e8ece2;
  overflow: hidden;
}

.cover {
  width: 100%;
  height: 100%;
  display: block;
}

.body {
  padding: 24rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.name {
  font-size: 34rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.subtitle {
  font-size: 26rpx;
  color: #6b7269;
}

.dishes {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 4rpx;
}

.dish {
  font-size: 22rpx;
  color: #1e3a2f;
  background: #eef3e8;
  border-radius: 8rpx;
  padding: 6rpx 14rpx;
}

.meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 8rpx;
  gap: 12rpx;
}

.meta-text {
  font-size: 24rpx;
  color: #8a8f86;
}

.eta-text {
  font-size: 24rpx;
  color: #1e3a2f;
  font-weight: 500;
}

.price-row {
  display: flex;
  align-items: baseline;
  gap: 6rpx;
  margin-top: 4rpx;
}

.price {
  font-size: 40rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.price-unit {
  font-size: 24rpx;
  color: #8a8f86;
}

.free-ship-tag {
  margin-left: auto;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
  font-weight: 600;
}
</style>
