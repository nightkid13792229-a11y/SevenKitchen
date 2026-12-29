<template>
  <div
    class="wrapup-preview-card"
    :class="{ 'is-embedded': embedded }"
    data-testid="wrapup-preview-card"
  >
    <div class="wrapup-preview-card__head">
      <span class="wrapup-preview-card__title">收尾图文与制作步骤速览</span>
      <el-button size="small" link type="primary" @click="emit('open')">
        {{ readOnly ? '查看收尾档案 →' : (isOrderDesign ? '去收尾与交付 →' : '去完善发布资料 →') }}
      </el-button>
    </div>
    <div class="wrapup-preview-card__body">
      <div class="wrapup-preview-thumb" @click="emit('open')">
        <img v-if="coverUrl" :src="coverUrl" alt="封面预览" />
        <span v-else class="wrapup-preview-thumb__empty">未上传封面</span>
      </div>
      <div class="wrapup-preview-meta">
        <div class="wrapup-preview-row">
          <span class="wrapup-preview-label">
            {{ isOrderDesign ? '设计思路' : '一句话卖点' }}：
          </span>
          <span
            class="wrapup-preview-text"
            :class="{ 'is-empty': !summaryText, 'is-clamped': embedded }"
          >
            {{ summaryText || '暂未填写' }}
          </span>
        </div>
        <div class="wrapup-preview-row">
          <span class="wrapup-preview-label">制作步骤：</span>
          <el-tag
            size="small"
            :type="stepCount > 0 ? 'success' : 'warning'"
            effect="plain"
          >
            {{ stepCount > 0 ? `已写 ${stepCount} 步` : '待填写' }}
          </el-tag>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  isOrderDesign: boolean
  coverUrl: string
  summaryText: string
  stepCount: number
  embedded?: boolean
  readOnly?: boolean
}>()

const emit = defineEmits<{
  (e: 'open'): void
}>()
</script>

<style scoped>
.wrapup-preview-card {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fafafa;
}
.wrapup-preview-card.is-embedded {
  margin-top: 0;
  padding: 2px;
  border: none;
  border-radius: 0;
  background: transparent;
}
.wrapup-preview-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid #f0f2f5;
}
.wrapup-preview-card__title {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
}
.wrapup-preview-card__body {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.wrapup-preview-thumb {
  width: 112px;
  height: 63px;
  border-radius: 6px;
  border: 1px dashed #dcdfe6;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  cursor: pointer;
  flex-shrink: 0;
}
.wrapup-preview-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.wrapup-preview-thumb__empty {
  font-size: 11px;
  color: #909399;
}
.wrapup-preview-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wrapup-preview-row {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  font-size: 12px;
  line-height: 1.5;
}
.wrapup-preview-label {
  color: #909399;
  flex-shrink: 0;
}
.wrapup-preview-text {
  color: #303133;
  word-break: break-word;
}
.wrapup-preview-text.is-clamped {
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.wrapup-preview-text.is-empty {
  color: #c0c4cc;
}
</style>
