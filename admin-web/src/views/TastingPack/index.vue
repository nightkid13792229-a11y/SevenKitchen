<template>
  <div class="section-page">
    <div class="section-head">
      <p class="section-desc">{{ activeDesc }}</p>
    </div>

    <el-tabs v-model="tab" class="section-tabs">
      <el-tab-pane label="商品" name="products" lazy>
        <div class="embedded-section">
          <TastingPackList />
        </div>
      </el-tab-pane>
      <el-tab-pane label="100g试吃袋库存" name="stock" lazy>
        <div class="embedded-section">
          <TastingPackStock />
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import TastingPackList from '@/views/TastingPack/List.vue';
import TastingPackStock from '@/views/TastingPack/Stock.vue';
import { useQueryTab } from '@/composables/useQueryTab';

const tabs = ['products', 'stock'] as const;

const tab = useQueryTab('tab', tabs, 'products');

const descriptions: Record<(typeof tabs)[number], string> = {
  products:
    '全系统试吃装统一锁定每道食谱 2 袋 × 100g；售价含顺丰冷链包邮，按「定价设置 → 试吃装」目标利润率自动核算。',
  stock:
    '按单道食谱管理 100g 试吃袋库存：多款试吃装共享库存，缺货自动排产 40 袋，厨房完工自动入库并唤醒待发货订单。',
};

const activeDesc = computed(() => descriptions[tab.value]);
</script>

<style scoped>
.section-page {
  min-height: 100%;
}

.section-head {
  margin-bottom: 4px;
}

.section-desc {
  margin: 0 0 2px;
  color: #909399;
  font-size: 13px;
  line-height: 1.6;
}

.section-tabs :deep(.el-tabs__header) {
  margin-bottom: 14px;
}
</style>
