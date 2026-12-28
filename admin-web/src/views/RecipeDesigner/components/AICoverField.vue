<template>
  <div class="ai-cover-field">
    <div class="ai-cover-field__row">
      <el-upload
        :show-file-list="false"
        :disabled="disabled"
        :before-upload="handleUpload"
        accept="image/jpeg,image/png,image/webp"
      >
        <div class="ai-cover-field__box" :class="{ 'is-empty': !modelValue }">
          <img
            v-if="modelValue"
            :src="modelValue"
            alt="封面图预览"
            @click.stop="largeVisible = true"
          />
          <div v-else class="ai-cover-field__placeholder">
            <el-icon><Plus /></el-icon>
            <span>上传封面图</span>
          </div>
          <div v-if="uploading" class="ai-cover-field__mask">上传中…</div>
        </div>
      </el-upload>

      <div class="ai-cover-field__actions">
        <div class="ai-cover-field__btn-row">
          <el-button
            v-if="modelValue && !disabled"
            link
            type="danger"
            size="small"
            @click="remove"
          >移除</el-button>
        </div>
        <div class="ai-cover-field__hint">
          建议 16:9 横图（750×422），避免 1:1 / 竖图导致小程序卡片上下裁切
        </div>
      </div>
    </div>

    <el-dialog v-model="largeVisible" title="封面预览" width="760px">
      <img v-if="modelValue" :src="modelValue" class="ai-cover-field__preview" />
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Plus } from '@element-plus/icons-vue'
import { recipeApi } from '@/api/recipes'
import { recipeDesignerApi } from '@/api/recipeDesigner'

const props = defineProps<{
  modelValue: string
  entityType: 'design' | 'series'
  entityId: string
  isAdmin?: boolean
  disabled?: boolean
  baselineValue?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()

const uploading = ref(false)
const largeVisible = ref(false)
const pendingUrl = ref('')

function remove() {
  if (props.disabled) return
  if (pendingUrl.value && props.modelValue === pendingUrl.value) {
    void recipeDesignerApi
      .discardAiCoverPreview(pendingUrl.value, 'UPLOAD_DISCARDED')
      .catch(() => undefined)
    pendingUrl.value = ''
  }
  emit('update:modelValue', '')
}

function checkNonLandscapeCoverWarning(file: File): Promise<string | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const { naturalWidth, naturalHeight } = img
      URL.revokeObjectURL(objectUrl)
      if (naturalWidth > 0 && naturalHeight > 0) {
        const ratio = naturalWidth / naturalHeight
        if (ratio < 1.4 || ratio > 2.2) {
          resolve(
            `封面图已上传，但当前尺寸为 ${naturalWidth}×${naturalHeight}，非 16:9 横图（建议 750×422），在小程序卡片展示时可能会被上下裁切`
          )
          return
        }
      }
      resolve(null)
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(null)
    }
    img.src = objectUrl
  })
}

async function handleUpload(file: File) {
  if (props.disabled) return false
  if (!file.type.startsWith('image/')) {
    ElMessage.error('只能上传 JPG / PNG / WebP 图片')
    return false
  }
  if (file.size > 5 * 1024 * 1024) {
    ElMessage.error('图片不能超过 5MB')
    return false
  }
  const aspectWarningPromise = checkNonLandscapeCoverWarning(file)
  uploading.value = true
  try {
    const [result, aspectWarning] = await Promise.all([
      recipeApi.uploadImage(file),
      aspectWarningPromise
    ])
    const previousPending = pendingUrl.value
    if (
      previousPending &&
      previousPending !== result.url &&
      previousPending !== props.baselineValue
    ) {
      void recipeDesignerApi
        .discardAiCoverPreview(previousPending, 'UPLOAD_DISCARDED')
        .catch(() => undefined)
    }
    pendingUrl.value = result.url
    emit('update:modelValue', result.url)
    if (aspectWarning) {
      ElMessage.warning(aspectWarning)
    } else {
      ElMessage.success('封面图上传成功')
    }
  } catch (error: any) {
    if (!error?.__apiErrorToasted) {
      ElMessage.error(error?.message || '封面图上传失败')
    }
  } finally {
    uploading.value = false
  }
  return false
}
</script>

<style scoped>
.ai-cover-field__btn-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ai-cover-field__row {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}
.ai-cover-field__box {
  position: relative;
  width: 240px;
  height: 135px;
  border: 1px dashed #dcdfe6;
  border-radius: 6px;
  overflow: hidden;
  cursor: pointer;
  background: #fafafa;
}
.ai-cover-field__box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ai-cover-field__placeholder {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: #909399;
  font-size: 12px;
}
.ai-cover-field__mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.75);
  color: #606266;
  font-size: 12px;
}

.ai-cover-field__actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: flex-start;
}
.ai-cover-field__hint {
  color: #909399;
  font-size: 12px;
}
.ai-cover-field__preview {
  width: 100%;
  border-radius: 6px;
}
</style>
