<template>
  <view class="redirect-page">
    <text class="redirect-text">正在为您打开鲜食购物车…</text>
  </view>
</template>

<script setup lang="ts">
import { onLoad } from '@dcloudio/uni-app';
import { importRecipesIntoFreshCart } from '../../utils/fresh-cart';
import { parseUniqueRecipeIds } from '../../utils/multi-order-state';

/**
 * 旧版独立「多食谱合并预定页」已正式收口至统一「鲜食购物车」（方案 A）。
 * 保留本路由作为无缝兼容跳转，确保历史分享卡片或旧入口自动并入鲜食购物车并统一按单道满 1000g 起做。
 */
onLoad((options: any) => {
  const ids = parseUniqueRecipeIds(String(options?.recipeIds || ''));
  if (ids.length > 0) {
    importRecipesIntoFreshCart(
      ids.map((id) => ({
        recipeId: id,
        baseRecipeId: id,
        name: '鲜食食谱',
        mode: 'cycle',
        cycleDays: 7,
        packagePlan: [],
      })),
    );
  }
  const dogId = String(options?.dogId || '').trim();
  const repurchaseOrderId = String(options?.repurchaseOrderId || '').trim();
  const queryParts: string[] = [];
  if (dogId) queryParts.push(`dogId=${encodeURIComponent(dogId)}`);
  if (repurchaseOrderId) {
    queryParts.push(`repurchaseOrderId=${encodeURIComponent(repurchaseOrderId)}`);
  }
  const query = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
  uni.redirectTo({
    url: `/pages/fresh-cart/index${query}`,
  });
});
</script>

<style scoped>
.redirect-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f4f6f0;
}

.redirect-text {
  font-size: 26rpx;
  color: #6b7280;
}
</style>
