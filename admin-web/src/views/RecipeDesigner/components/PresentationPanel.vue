<template>
  <div v-loading="loading" class="presentation-panel">
    <div v-if="error && !draft" class="presentation-panel__error">
      <el-alert
        type="error"
        :closable="false"
        show-icon
        title="展示资料加载失败"
        :description="error"
      />
      <el-button type="primary" size="small" @click="loadDraft">重试</el-button>
    </div>

    <template v-else-if="draft">
      <!-- 封面图 -->
      <div ref="coverBlockRef" class="presentation-field">
        <div class="presentation-field__head">
          <label class="presentation-field__label">
            封面图 <span class="is-required">*</span>
          </label>
        </div>
        <AICoverField
          ref="coverFieldRef"
          v-model="form.coverImageUrl"
          entity-type="design"
          :entity-id="draftId"
          :is-admin="isAdmin"
          :baseline-value="baseline.coverImageUrl"
          :show-config-gear="isAdmin"
          @open-config="emit('open-cover-config')"
        />
      </div>

      <!-- 产品线：一句话卖点 -->
      <div v-if="isCatalog" class="presentation-field">
        <div class="presentation-field__head">
          <label class="presentation-field__label">
            一句话卖点 <span class="is-required">*</span>
          </label>
        </div>
        <el-input
          v-model="form.sellingPoint"
          :maxlength="RECIPE_PRESENTATION_LIMITS.sellingPoint"
          show-word-limit
          placeholder="例如：鲜肉低敏，日常维持"
          @blur="flushAutoSave"
        />
      </div>

      <!-- 订单定制：设计思路（高度自适应，自动保存） -->
      <div v-else ref="rationaleBlockRef" class="presentation-field">
        <div class="presentation-field__head">
          <label class="presentation-field__label">设计思路</label>
          <div class="presentation-field__actions">
            <el-button
              size="small"
              :loading="generating"
              :disabled="generating || saving"
              @click="generateRationale"
            >
              {{ form.designRationale.trim() ? '✦ AI 重写' : '✦ AI 撰写' }}
            </el-button>
            <el-button
              v-if="isAdmin"
              :icon="Setting"
              circle
              size="small"
              title="配置设计思路模型与提示词"
              @click="emit('open-rationale-config')"
            />
          </div>
        </div>
        <el-input
          ref="rationaleInputRef"
          v-model="form.designRationale"
          type="textarea"
          :autosize="{ minRows: 4 }"
          :maxlength="RECIPE_PRESENTATION_LIMITS.designRationale"
          show-word-limit
          :disabled="generating"
          placeholder="写给顾客看的搭配说明（未填不影响交付）"
          @blur="flushAutoSave"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Setting } from '@element-plus/icons-vue'
import AICoverField from './AICoverField.vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type {
  DesignRecipeDesignMode,
  DesignRecipeDraftDetail
} from '@/types/recipeDesigner'
import {
  RECIPE_PRESENTATION_LIMITS,
  buildPresentationForm,
  buildPresentationPatch,
  clonePresentationForm,
  emptyPresentationForm,
  hasPresentationPatch,
  isPresentationDirty,
  normalizePresentationDesignMode,
  type RecipePresentationForm
} from '@/utils/recipeDesigner/presentation'

const props = defineProps<{
  draftId: string
  designMode?: DesignRecipeDesignMode | null
  isAdmin?: boolean
}>()

const emit = defineEmits<{
  (
    e: 'saved',
    payload: { draftId: string; contentRevision: number | null }
  ): void
  (e: 'dirty-change', dirty: boolean): void
  (e: 'saving-change', saving: boolean): void
  (e: 'state-change', state: { hasCover: boolean; hasRationale: boolean }): void
  (e: 'open-cover-config'): void
  (e: 'open-rationale-config'): void
}>()

const draft = ref<DesignRecipeDraftDetail | null>(null)
const form = reactive<RecipePresentationForm>(emptyPresentationForm())
const baseline = ref<RecipePresentationForm>(emptyPresentationForm())
const loading = ref(false)
const saving = ref(false)
const generating = ref(false)
const error = ref('')

const coverFieldRef = ref<InstanceType<typeof AICoverField> | null>(null)
const coverBlockRef = ref<HTMLElement | null>(null)
const rationaleBlockRef = ref<HTMLElement | null>(null)
const rationaleInputRef = ref<{ focus?: () => void } | null>(null)

let requestSeq = 0
let hydrating = false
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null

const isCatalog = computed(
  () => normalizePresentationDesignMode(props.designMode) === 'CATALOG'
)

const dirty = computed(() =>
  isPresentationDirty(form, baseline.value, false)
)

function clearAutoSaveTimer() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
}

function scheduleAutoSave(delayMs = 800) {
  if (hydrating || !draft.value) return
  clearAutoSaveTimer()
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    if (dirty.value && !saving.value && !generating.value) {
      void savePresentation(true)
    }
  }, delayMs)
}

function flushAutoSave() {
  clearAutoSaveTimer()
  if (dirty.value && !saving.value && !generating.value) {
    void savePresentation(true)
  }
}

watch(
  dirty,
  (value) => {
    emit('dirty-change', value)
  },
  { immediate: true }
)

watch(
  saving,
  (value) => {
    emit('saving-change', value)
  },
  { immediate: true }
)

watch(
  () => [form.coverImageUrl, form.designRationale] as const,
  ([cover, rationale]) => {
    emit('state-change', {
      hasCover: Boolean(cover.trim()),
      hasRationale: Boolean(rationale.trim())
    })
  },
  { immediate: true }
)

// 封面图变动立即自动保存
watch(
  () => form.coverImageUrl,
  () => {
    if (hydrating || !draft.value) return
    if (form.coverImageUrl !== baseline.value.coverImageUrl) {
      clearAutoSaveTimer()
      void savePresentation(true)
    }
  }
)

// 设计思路 / 卖点输入防抖自动保存
watch(
  () => [form.designRationale, form.sellingPoint] as const,
  () => {
    if (hydrating || !draft.value) return
    if (dirty.value) {
      scheduleAutoSave(800)
    }
  }
)

watch(
  () => [props.draftId, props.designMode] as const,
  () => {
    void loadDraft()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearAutoSaveTimer()
  emit('dirty-change', false)
  emit('saving-change', false)
})

async function loadDraft(): Promise<void> {
  if (!props.draftId) {
    draft.value = null
    error.value = '缺少草稿 id，无法加载展示资料'
    return
  }

  clearAutoSaveTimer()
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  hydrating = true
  draft.value = null
  Object.assign(form, emptyPresentationForm())
  baseline.value = emptyPresentationForm()

  try {
    const detail = await recipeDesignerApi.getDraft(props.draftId)
    if (seq !== requestSeq) return
    draft.value = detail
    const initial = buildPresentationForm(detail)
    Object.assign(form, initial)
    baseline.value = clonePresentationForm(initial)
  } catch {
    if (seq !== requestSeq) return
    error.value = '展示资料加载失败，请稍后重试'
  } finally {
    if (seq === requestSeq) {
      hydrating = false
      loading.value = false
    }
  }
}

async function generateRationale(skipConfirm = false): Promise<void> {
  if (!props.draftId || generating.value) return
  if (!skipConfirm && form.designRationale.trim()) {
    try {
      await ElMessageBox.confirm('重写会覆盖当前设计思路，确定继续？', 'AI 重写设计思路', {
        type: 'warning',
        confirmButtonText: '重写',
        cancelButtonText: '取消'
      })
    } catch {
      return
    }
  }

  clearAutoSaveTimer()
  generating.value = true
  try {
    const result = await recipeDesignerApi.generateDesignRationale(props.draftId)
    form.designRationale = result.designRationale
    await savePresentation(true)
    ElMessage.success('设计思路已生成并自动保存')
  } catch {
    // 错误提示由拦截器统一处理
  } finally {
    generating.value = false
  }
}

async function savePresentation(silent = false): Promise<boolean> {
  clearAutoSaveTimer()
  if (!draft.value) return true
  if (saving.value) return false

  const presentationPatch = buildPresentationPatch(form, baseline.value)
  if (!hasPresentationPatch(presentationPatch)) {
    return true
  }

  const submitted = clonePresentationForm(form)
  saving.value = true
  try {
    const presentationSnapshot =
      await recipeDesignerApi.updateDraftPresentation(
        props.draftId,
        presentationPatch
      )

    baseline.value = submitted
    draft.value = {
      ...draft.value,
      coverImageUrl: submitted.coverImageUrl || null,
      description: submitted.description || null,
      sellingPoint: submitted.sellingPoint || null,
      designRationale: submitted.designRationale || null
    }

    if (!silent) {
      ElMessage.success('展示资料已保存')
    }
    emit('saved', {
      draftId: props.draftId,
      contentRevision: presentationSnapshot?.contentRevision ?? null
    })
    return true
  } catch {
    return false
  } finally {
    saving.value = false
    if (dirty.value) {
      scheduleAutoSave(800)
    }
  }
}

function focusField(target: 'cover' | 'rationale') {
  const el = target === 'cover' ? coverBlockRef.value : rationaleBlockRef.value
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  if (target === 'rationale') {
    setTimeout(() => rationaleInputRef.value?.focus?.(), 220)
  }
}

defineExpose({
  reload: loadDraft,
  save: () => savePresentation(true),
  isDirty: dirty,
  focusField,
  triggerGenerateCover: () => coverFieldRef.value?.triggerGenerate?.(),
  triggerGenerateRationale: () => generateRationale(true)
})
</script>

<style scoped>
.presentation-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 60px;
}

.presentation-panel__error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.presentation-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.presentation-field__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.presentation-field__label {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.presentation-field__label .is-required {
  color: #f56c6c;
}

.presentation-field__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>
