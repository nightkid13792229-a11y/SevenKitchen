<template>
  <div class="supplement-draft-page">
    <div class="supplement-draft-page__header">
      <div class="supplement-draft-page__left">
        <el-button text @click="goBack">← 返回原料管理</el-button>
        <h2 class="supplement-draft-page__title">补剂标准建档</h2>
      </div>
    </div>
    <SupplementDraftFlow />
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import SupplementDraftFlow from './ai-agent/supplement/draft/SupplementDraftFlow.vue'

const router = useRouter()

function goBack() {
  void router.push({ name: 'Ingredients' })
}
</script>

<style scoped>
.supplement-draft-page {
  padding: 16px 20px;
}
.supplement-draft-page__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.supplement-draft-page__left {
  display: flex;
  align-items: center;
  gap: 10px;
}
.supplement-draft-page__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #303133;
}
</style>
