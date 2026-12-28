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
        :disabled="readOnly"
        :autosize="{ minRows: 4 }"
        placeholder="一行代表一步（勿写具体克重/粒数、时长温度或设备清单，补剂按通用形态写处理方式）"
        @blur="flushAutoSave"
      />
      <el-alert
        v-if="stepContentWarnings.length > 0"
        class="steps-warning-alert"
        type="warning"
        :closable="false"
        show-icon
        :title="stepContentWarnings.join('；')"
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
    readOnly?: boolean
    contentRevision?: number | null
  }>(),
  { legacySteps: '', contentRevision: null }
)

const emit = defineEmits<{
  (event: 'dirty-change', dirty: boolean): void
  (event: 'saving-change', saving: boolean): void
  (
    event: 'saved',
    steps: DesignerProductionStep[],
    contentRevision?: number | null
  ): void
}>()

const stepsText = ref('')
const baselineText = ref('')
const loadedStructuredSteps = ref<DesignerProductionStep[]>([])
const localContentRevision = ref<number | null>(null)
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

const STEP_WEIGHT_PATTERN = /\d+(?:\.\d+)?\s*(?:kg|g|ml|克|千克|公斤|毫升|粒|片|滴|平勺|勺)/i
const STEP_FORBIDDEN_CLAIM_PATTERN = /(治疗|治愈|疗效|药效|处方|预防|抗炎|消炎|排毒|护肝|护肾|脱敏|激素|类固醇|抗生素)/

const stepContentWarnings = computed<string[]>(() => {
  const text = stepsText.value.trim()
  if (!text) return []
  const warnings: string[] = []
  if (STEP_WEIGHT_PATTERN.test(text)) {
    warnings.push('步骤中检测到具体克重/粒数，建议移除（克重会由顾客与生产端按份数自动展开）')
  }
  const claimMatch = text.match(STEP_FORBIDDEN_CLAIM_PATTERN)
  if (claimMatch) {
    warnings.push(`步骤含敏感医疗表述「${claimMatch[1]}」，建议改为客观制作动作`)
  }
  return warnings
})

function textToPayloadSteps(raw: string): Array<{
  sortOrder: number
  instruction: string
  durationMinutes: number | null
  temperatureC: number | null
  equipment: string | null
}> {
  const lines = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, PRODUCTION_STEP_LIMITS.maxSteps)

  // 未改动某一行文字，或行数不变仅修正该行错别字时，保留其原有结构化时长/温度/设备字段
  const originalByFormattedLine = new Map<string, DesignerProductionStep>()
  for (const step of loadedStructuredSteps.value) {
    const formatted = formatStepToLine(step)
    if (formatted && !originalByFormattedLine.has(formatted)) {
      originalByFormattedLine.set(formatted, step)
    }
  }
  const sameLineCount = lines.length === loadedStructuredSteps.value.length

  return lines.map((line, index) => {
    const matched = originalByFormattedLine.get(line)
    if (matched) {
      return {
        sortOrder: index + 1,
        instruction: String(matched.instruction ?? line)
          .trim()
          .slice(0, PRODUCTION_STEP_LIMITS.maxInstructionLength),
        durationMinutes: matched.durationMinutes ?? null,
        temperatureC: matched.temperatureC ?? null,
        equipment: matched.equipment ?? null
      }
    }
    const positional = sameLineCount ? loadedStructuredSteps.value[index] : undefined
    if (
      positional &&
      (positional.durationMinutes != null ||
        positional.temperatureC != null ||
        Boolean(positional.equipment))
    ) {
      const extras: string[] = []
      if (positional.durationMinutes != null) extras.push(`${positional.durationMinutes} 分钟`)
      if (positional.temperatureC != null) extras.push(`${positional.temperatureC}℃`)
      if (positional.equipment && String(positional.equipment).trim()) {
        extras.push(String(positional.equipment).trim())
      }
      const suffix = extras.length > 0 ? `（${extras.join(' · ')}）` : ''
      const cleanInstruction =
        suffix && line.endsWith(suffix) ? line.slice(0, -suffix.length).trim() : line
      return {
        sortOrder: index + 1,
        instruction: cleanInstruction.slice(0, PRODUCTION_STEP_LIMITS.maxInstructionLength),
        durationMinutes: positional.durationMinutes ?? null,
        temperatureC: positional.temperatureC ?? null,
        equipment: positional.equipment ?? null
      }
    }
    return {
      sortOrder: index + 1,
      instruction: line.slice(0, PRODUCTION_STEP_LIMITS.maxInstructionLength),
      durationMinutes: null,
      temperatureC: null,
      equipment: null
    }
  })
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
  if (props.readOnly || hydrating || !props.draftId || loadError.value) return
  clearAutoSaveTimer()
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    if (!props.readOnly && dirty.value && !saving.value) {
      void saveSteps(true)
    }
  }, delayMs)
}

function flushAutoSave() {
  clearAutoSaveTimer()
  if (!props.readOnly && dirty.value && !saving.value) {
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
    const normalized = normalizeProductionSteps(result.productionSteps ?? [])
    loadedStructuredSteps.value = normalized
    localContentRevision.value =
      typeof result.contentRevision === 'number' ? result.contentRevision : null
    const text = stepsToText(normalized)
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
    const expectedContentRevision =
      props.contentRevision ?? localContentRevision.value ?? undefined
    saving.value = true
    saveError.value = ''
    try {
      const res = await recipeDesignerApi.updateDraftProductionSteps(props.draftId, {
        steps: payloadSteps,
        ...(expectedContentRevision !== undefined
          ? { expectedContentRevision }
          : {})
      })
      const savedSteps = res.productionSteps ?? []
      loadedStructuredSteps.value = normalizeProductionSteps(savedSteps)
      if (typeof res.contentRevision === 'number') {
        localContentRevision.value = res.contentRevision
      }
      baselineText.value = snapshotText
      if (!silent) {
        ElMessage.success('制作步骤已保存')
      }
      emit('saved', savedSteps, res.contentRevision ?? null)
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

.steps-warning-alert {
  margin-top: 8px;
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
