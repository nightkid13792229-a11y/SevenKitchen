<template>
  <div ref="rootRef" class="production-steps-editor">
    <div class="steps-head">
      <div class="steps-head__left">
        <label class="steps-head__label">
          制作步骤 <span class="is-required">*</span>
        </label>
        <el-tag
          size="small"
          :type="stepCount > 0 ? 'success' : 'danger'"
          effect="plain"
        >
          {{ stepCount > 0 ? `共 ${stepCount} 条` : '待填写' }}
        </el-tag>
      </div>
    </div>

    <el-alert
      v-if="loadError"
      type="error"
      :closable="false"
      show-icon
      title="制作步骤加载失败"
    >
      <div class="alert-body">
        <span>{{ loadError }}</span>
        <el-button size="small" @click="loadSteps">重新加载</el-button>
      </div>
    </el-alert>

    <el-alert
      v-if="saveError"
      type="error"
      :closable="false"
      show-icon
      :title="`保存失败：${saveError}`"
    />

    <div v-if="!loadError" v-loading="loading">
      <el-input
        ref="textareaRef"
        v-model="stepsText"
        type="textarea"
        :autosize="{ minRows: 4 }"
        placeholder="一行代表一步，可直接编辑文字或回车增删步骤"
        @blur="flushAutoSave"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type { DesignerProductionStep } from '@/types/recipeDesigner'
import {
  PRODUCTION_STEP_LIMITS,
  normalizeProductionSteps
} from '@/utils/recipeDesigner/productionSteps'

const props = withDefaults(
  defineProps<{
    draftId: string
    legacySteps?: string | null
  }>(),
  { legacySteps: '' }
)

const emit = defineEmits<{
  (event: 'dirty-change', dirty: boolean): void
  (event: 'saving-change', saving: boolean): void
  (event: 'saved', steps: DesignerProductionStep[]): void
}>()

const stepsText = ref('')
const baselineText = ref('')
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const saveError = ref('')

const rootRef = ref<HTMLElement | null>(null)
const textareaRef = ref<{ focus?: () => void } | null>(null)

let requestSeq = 0
let hydrating = false
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null

function formatStepToLine(step: DesignerProductionStep): string {
  const base = String(step.instruction ?? '').trim()
  if (!base) return ''
  const extras: string[] = []
  if (step.durationMinutes !== null && step.durationMinutes !== undefined) {
    extras.push(`${step.durationMinutes} 分钟`)
  }
  if (step.temperatureC !== null && step.temperatureC !== undefined) {
    extras.push(`${step.temperatureC}℃`)
  }
  if (step.equipment && String(step.equipment).trim()) {
    extras.push(String(step.equipment).trim())
  }
  const firstExtra = extras[0]
  if (firstExtra && !base.includes(firstExtra)) {
    return `${base}（${extras.join(' · ')}）`
  }
  return base
}

function stepsToText(list: DesignerProductionStep[]): string {
  return normalizeProductionSteps(list)
    .map(formatStepToLine)
    .filter(Boolean)
    .join('\n')
}

function textToPayloadSteps(raw: string): Array<{
  sortOrder: number
  instruction: string
  durationMinutes: null
  temperatureC: null
  equipment: null
}> {
  const lines = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, PRODUCTION_STEP_LIMITS.maxSteps)

  return lines.map((line, index) => ({
    sortOrder: index + 1,
    instruction: line.slice(0, PRODUCTION_STEP_LIMITS.maxInstructionLength),
    durationMinutes: null,
    temperatureC: null,
    equipment: null
  }))
}

const parsedSteps = computed(() => textToPayloadSteps(stepsText.value))
const stepCount = computed(() => parsedSteps.value.length)
const dirty = computed(
  () => stepsText.value.replace(/\r\n?/g, '\n').trim() !== baselineText.value.trim()
)

function clearAutoSaveTimer() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
}

function scheduleAutoSave(delayMs = 900) {
  if (hydrating || !props.draftId || loadError.value) return
  clearAutoSaveTimer()
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    if (dirty.value && !saving.value) {
      void saveSteps(true)
    }
  }, delayMs)
}

function flushAutoSave() {
  clearAutoSaveTimer()
  if (dirty.value && !saving.value) {
    void saveSteps(true)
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

watch(stepsText, () => {
  if (hydrating) return
  if (dirty.value) {
    scheduleAutoSave(900)
  }
})

watch(
  () => props.draftId,
  () => {
    void loadSteps()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearAutoSaveTimer()
  if (dirty.value && !saving.value) {
    void saveSteps(true)
  }
  emit('dirty-change', false)
  emit('saving-change', false)
})

async function loadSteps(): Promise<void> {
  if (!props.draftId) {
    stepsText.value = ''
    baselineText.value = ''
    loadError.value = ''
    return
  }

  clearAutoSaveTimer()
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  saveError.value = ''
  hydrating = true

  try {
    const result = await recipeDesignerApi.getDraftProductionSteps(props.draftId)
    if (seq !== requestSeq) return
    const text = stepsToText(result.productionSteps ?? [])
    stepsText.value = text
    baselineText.value = text
  } catch (error: any) {
    if (seq !== requestSeq) return
    loadError.value = error?.message || '制作步骤加载失败，请重试'
  } finally {
    if (seq === requestSeq) {
      hydrating = false
      loading.value = false
    }
  }
}

let pendingSaveAfterInflight = false
let inflightSavePromise: Promise<boolean> | null = null

async function saveSteps(silent = false): Promise<boolean> {
  clearAutoSaveTimer()
  if (!props.draftId || loadError.value) return true
  if (!dirty.value) return true
  if (saving.value) {
    pendingSaveAfterInflight = true
    if (inflightSavePromise) {
      await inflightSavePromise
      if (dirty.value && !saving.value) {
        return saveSteps(silent)
      }
      return !dirty.value
    }
    return false
  }

  const runSave = async (): Promise<boolean> => {
    const payloadSteps = textToPayloadSteps(stepsText.value)
    const snapshotText = stepsText.value.replace(/\r\n?/g, '\n').trim()
    saving.value = true
    saveError.value = ''
    try {
      const res = await recipeDesignerApi.updateDraftProductionSteps(props.draftId, {
        steps: payloadSteps
      })
      baselineText.value = snapshotText
      if (!silent) {
        ElMessage.success('制作步骤已保存')
      }
      emit('saved', res.productionSteps ?? [])
      return true
    } catch (error: any) {
      saveError.value = error?.message || '制作步骤保存失败'
      return false
    } finally {
      saving.value = false
      inflightSavePromise = null
      if (pendingSaveAfterInflight) {
        pendingSaveAfterInflight = false
        if (dirty.value) {
          scheduleAutoSave(120)
        }
      }
    }
  }

  inflightSavePromise = runSave()
  return inflightSavePromise
}

function focusInput() {
  rootRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  setTimeout(() => textareaRef.value?.focus?.(), 220)
}

defineExpose({
  reload: loadSteps,
  save: () => saveSteps(true),
  isDirty: dirty,
  focusInput
})
</script>

<style scoped>
.production-steps-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.steps-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.steps-head__left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.steps-head__label {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.steps-head__label .is-required {
  color: #f56c6c;
}

.steps-head__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.alert-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
</style>
