<template>
  <el-drawer
    :model-value="modelValue"
    :title="drawerTitle"
    size="620px"
    destroy-on-close
    class="dog-archive-drawer"
    @update:model-value="(value: boolean) => emit('update:modelValue', value)"
  >
    <DogArchivePanel
      embedded
      :dog-id="dogId"
      :dog-name="dogName"
      :overview="overview"
      :loading="loading"
      :load-error="loadError"
      :can-edit="canEdit"
      @reload="load"
      @allergy-saved="(val) => emit('allergy-saved', val)"
    />

    <template #footer>
      <div class="dog-archive__footer">
        <span class="dog-archive__footer-hint">
          这里只读；要改档案或看 AI 分析，请打开完整健康档案
        </span>
        <el-button
          v-if="dogId"
          type="primary"
          plain
          @click="openFullArchive"
        >
          打开完整健康档案
        </el-button>
      </div>
    </template>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { dogApi } from '@/api/dogs'
import DogArchivePanel from './DogArchivePanel.vue'

/**
 * 代客下单 · 狗狗档案抽屉（窄屏 / 独立触发兜底）。
 * 内容渲染统一委托给 DogArchivePanel.vue，避免两套模板分叉。
 */
const props = withDefaults(
  defineProps<{
    modelValue: boolean
    dogId: string
    dogName?: string
    canEdit?: boolean
  }>(),
  {
    dogName: '',
    canEdit: false,
  },
)

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void
  (event: 'allergy-saved', allergyFoods: string): void
}>()

const loading = ref(false)
const loadError = ref('')
const overview = ref<any>(null)

const drawerTitle = computed(() =>
  props.dogName ? `${props.dogName} · 档案` : '狗狗档案',
)

/** 请求序号：换狗/关掉重开时，旧响应不能覆盖新狗的档案 */
let requestSeq = 0

async function load() {
  const dogId = props.dogId
  if (!dogId) return

  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  overview.value = null

  try {
    // includeAnalysis=false：档案面板只读记录，必须秒开
    const data = await dogApi.getHealthOverview(dogId, false)
    if (seq !== requestSeq || props.dogId !== dogId) return
    overview.value = data
  } catch (error: any) {
    if (seq !== requestSeq || props.dogId !== dogId) return
    overview.value = null
    loadError.value = error?.message || '加载狗狗档案失败，请重试'
  } finally {
    if (seq === requestSeq) {
      loading.value = false
    }
  }
}

function openFullArchive() {
  if (!props.dogId) return
  window.open(
    `/dogs/${encodeURIComponent(props.dogId)}/health`,
    '_blank',
    'noopener',
  )
}

watch(
  [() => props.modelValue, () => props.dogId],
  ([visible]) => {
    if (visible && props.dogId) {
      void load()
    }
    if (!visible) {
      requestSeq += 1
    }
  },
)
</script>

<style scoped>
.dog-archive__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dog-archive__footer-hint {
  font-size: 12px;
  color: #909399;
}
</style>
