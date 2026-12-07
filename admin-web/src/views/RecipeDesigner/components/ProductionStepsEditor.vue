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
          {{ stepCount > 0 ? `共 ${stepCount} 条` : '待生成' }}
        </el-tag>
      </div>
      <div class="steps-head__actions">
        <el-button
          size="small"
          :loading="generating"
          :disabled="loading || saving || generating"
          @click="handleGenerate"
        >
          {{ stepCount > 0 ? '✦ AI 重写步骤' : '✦ AI 生成步骤' }}
        </el-button>
        <el-button
          v-if="showConfigGear"
          :icon="Setting"
          circle
          size="small"
          title="配置制作步骤模型与提示词"
          @click="emit('open-config')"
        />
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

    <el-alert
      v-if="!loadError && fallbackNotice"
      type="warning"
      closable
      show-icon
      :title="fallbackNotice"
      @close="fallbackNotice = ''"
    />

    <div v-if="!loadError" v-loading="loading || generating">
      <el-input
        ref="textareaRef"
        v-model="stepsText"
        type="textarea"
        :autosize="{ minRows: 4 }"
        :disabled="generating"
        placeholder="一行代表一步，AI 生成后自动完整展开，可直接修改文字或回车增删步骤"
        @blur="flushAutoSave"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Setting } from '@element-plus/icons-vue'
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
    showConfigGear?: boolean
  }>(),
  { legacySteps: '', showConfigGear: false }
)

const emit = defineEmits<{
  (event: 'dirty-change', dirty: boolean): void
  (event: 'saving-change', saving: boolean): void
  (event: 'saved', steps: DesignerProductionStep[]): void
  (event: 'open-config'): void
}>()

const stepsText = ref('')
const baselineText = ref('')
const loading = ref(false)
const saving = ref(false)
const generating = ref(false)
const loadError = ref('')
const saveError = ref('')
const fallbackNotice = ref('')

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
    if (dirty.value && !saving.value && !generating.value) {
      void saveSteps(true)
    }
  }, delayMs)
}

function flushAutoSave() {
  clearAutoSaveTimer()
  if (dirty.value && !saving.value && !generating.value) {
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
  fallbackNotice.value = ''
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

async function saveSteps(silent = false): Promise<boolean> {
  clearAutoSaveTimer()
  if (!props.draftId || loadError.value) return true
  if (!dirty.value) return true
  if (saving.value) return false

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
  }
}

async function handleGenerate(skipConfirm = false): Promise<void> {
  if (!props.draftId || generating.value) return
  let editInstruction = ''
  if (!skipConfirm && stepCount.value > 0) {
    try {
      const promptRes = await ElMessageBox.prompt(
        '重新生成会覆盖当前制作步骤。可填写本次修改要求（留空则按规范重新整份生成）：',
        'AI 重写步骤',
        {
          confirmButtonText: '重写',
          cancelButtonText: '取消',
          inputPlaceholder:
            '例如：肉类切小丁不绞碎、紫薯蒸熟压泥（可选，留空直接整份重写）',
          inputValidator: (val) =>
            !val || val.trim().length <= 300 || '修改要求请控制在 300 字以内'
        }
      )
      editInstruction = String(promptRes.value ?? '').trim()
    } catch {
      return
    }
  }

  clearAutoSaveTimer()
  generating.value = true
  saveError.value = ''
  fallbackNotice.value = ''
  try {
    const res = await recipeDesignerApi.generateDraftProductionSteps(
      props.draftId,
      editInstruction ? { editInstruction } : undefined
    )
    hydrating = true
    const text = stepsToText(res.productionSteps ?? [])
    stepsText.value = text
    baselineText.value = text
    hydrating = false
    if (res.source === 'RULE') {
      const reason = res.fallbackReason ? `（${res.fallbackReason}）` : ''
      fallbackNotice.value = `本次 AI 生成未成功${reason}，已自动使用规则模板生成并保存，可检查模型配置或稍后重试。`
      ElMessage.warning('AI 生成失败，已使用规则模板兜底并保存')
    } else {
      ElMessage.success('制作步骤已由 AI 生成并自动保存')
    }
    emit('saved', res.productionSteps ?? [])
  } catch {
    // 拦截器已提示
  } finally {
    hydrating = false
    generating.value = false
  }
}

function focusInput() {
  rootRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  setTimeout(() => textareaRef.value?.focus?.(), 220)
}

defineExpose({
  reload: loadSteps,
  save: () => saveSteps(true),
  isDirty: dirty,
  focusInput,
  triggerGenerate: () => handleGenerate(true)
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
