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
          :disabled="readOnly"
          :baseline-value="baseline.coverImageUrl"
        />
      </div>

      <!-- 产品线：一句话卖点（45-70 字精简版设计思路） -->
      <div v-if="isCatalog" class="presentation-field">
        <div class="presentation-field__head">
          <label class="presentation-field__label">
            一句话卖点 <span class="is-required">*</span>
          </label>
        </div>
        <el-input
          v-model="form.sellingPoint"
          type="textarea"
          :rows="3"
          :disabled="readOnly"
          :maxlength="RECIPE_PRESENTATION_LIMITS.sellingPoint"
          show-word-limit
          placeholder="建议 45–70 字（约两句话）：第一句讲核心食材搭配与客观营养结构，第二句讲适合的日常喂养场景"
          @blur="flushAutoSave"
        />
      </div>

      <!-- 订单定制：设计思路（高度自适应，自动保存） -->
      <div v-else ref="rationaleBlockRef" class="presentation-field">
        <div class="presentation-field__head">
          <label class="presentation-field__label">设计思路</label>
        </div>
        <el-input
          ref="rationaleInputRef"
          v-model="form.designRationale"
          type="textarea"
          :autosize="{ minRows: 4 }"
          :disabled="readOnly"
          :maxlength="RECIPE_PRESENTATION_LIMITS.designRationale"
          show-word-limit
          placeholder="写给顾客看的搭配说明（未填不影响交付）"
          @blur="flushAutoSave"
        />
        <div v-if="rationaleParagraphs.length > 0" class="rationale-preview-wrap">
          <button
            type="button"
            class="rationale-preview-toggle"
            @click="customerPreviewOpen = !customerPreviewOpen"
          >
            <span>顾客端分段预览（{{ rationaleParagraphs.length }} 段 · {{ rationaleCharCount }} 字）</span>
            <span>{{ customerPreviewOpen ? '收起 ▲' : '展开 ▼' }}</span>
          </button>
          <div v-if="customerPreviewOpen" class="rationale-preview-card">
            <p
              v-for="(para, idx) in rationaleParagraphs"
              :key="idx"
              class="rationale-preview-para"
            >{{ para }}</p>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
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
  readOnly?: boolean
  contentRevision?: number | null
}>()

const emit = defineEmits<{
  (
    e: 'saved',
    payload: {
      draftId: string
      contentRevision: number | null
      coverImageUrl: string | null
      description: string | null
      sellingPoint: string | null
      designRationale: string | null
    }
  ): void
  (e: 'dirty-change', dirty: boolean): void
  (e: 'saving-change', saving: boolean): void
  (e: 'state-change', state: { hasCover: boolean; hasRationale: boolean }): void
}>()

const draft = ref<DesignRecipeDraftDetail | null>(null)
const form = reactive<RecipePresentationForm>(emptyPresentationForm())
const baseline = ref<RecipePresentationForm>(emptyPresentationForm())
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const customerPreviewOpen = ref(false)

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

const rationaleCharCount = computed(() => form.designRationale.trim().length)

const rationaleParagraphs = computed(() => {
  const normalized = form.designRationale.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const blocks = normalized
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (blocks.length > 1) return blocks
  return normalized
    .split(/\n/)
    .map((part) => part.trim())
    .filter(Boolean)
})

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
    if (dirty.value && !saving.value) {
      void savePresentation(true)
    }
  }, delayMs)
}

function flushAutoSave() {
  clearAutoSaveTimer()
  if (dirty.value && !saving.value) {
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

async function savePresentation(silent = false): Promise<boolean> {
  clearAutoSaveTimer()
  if (props.readOnly) return true
  if (!draft.value) return true
  if (saving.value) return false

  const presentationPatch = buildPresentationPatch(form, baseline.value)
  if (!hasPresentationPatch(presentationPatch)) {
    return true
  }

  const expectedContentRevision =
    props.contentRevision ?? draft.value.contentRevision ?? undefined
  const submitted = clonePresentationForm(form)
  let saveSucceeded = false
  saving.value = true
  try {
    const presentationSnapshot =
      await recipeDesignerApi.updateDraftPresentation(props.draftId, {
        ...presentationPatch,
        ...(expectedContentRevision !== undefined
          ? { expectedContentRevision }
          : {})
      })

    baseline.value = submitted
    draft.value = {
      ...draft.value,
      contentRevision:
        presentationSnapshot?.contentRevision ?? draft.value.contentRevision,
      coverImageUrl: submitted.coverImageUrl || null,
      description: submitted.description || null,
      sellingPoint: submitted.sellingPoint || null,
      designRationale: submitted.designRationale || null
    }
    saveSucceeded = true

    if (!silent) {
      ElMessage.success('展示资料已保存')
    }
    emit('saved', {
      draftId: props.draftId,
      contentRevision: presentationSnapshot?.contentRevision ?? null,
      coverImageUrl: submitted.coverImageUrl || null,
      description: submitted.description || null,
      sellingPoint: submitted.sellingPoint || null,
      designRationale: submitted.designRationale || null
    })
    return true
  } catch {
    return false
  } finally {
    saving.value = false
    // 仅在本次保存成功且保存期间用户又输入了新改动时，继续防抖保存；
    // 409 版本冲突或 400 违禁词等保存失败绝不死循环自动重试
    if (saveSucceeded && dirty.value) {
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
  focusField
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

.rationale-preview-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rationale-preview-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 6px 10px;
  border: 1px dashed #dcdfe6;
  border-radius: 6px;
  background: #fafafa;
  color: #606266;
  font-size: 12px;
  cursor: pointer;
}

.rationale-preview-toggle:hover {
  border-color: #c6e2ff;
  color: #409eff;
}

.rationale-preview-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid #efe6d5;
  border-radius: 8px;
  background: #fdfaf3;
}

.rationale-preview-para {
  margin: 0;
  font-size: 13px;
  line-height: 1.75;
  color: #3f3222;
  white-space: pre-wrap;
}

.rewrite-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rewrite-dialog-tip {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: #606266;
}
</style>
