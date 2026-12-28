<template>
  <el-dialog
    :model-value="modelValue"
    title="补剂配比一键试算"
    width="680px"
    append-to-body
    @update:model-value="(val: boolean) => emit('update:modelValue', val)"
  >
    <div class="solver-controls">
      <el-checkbox v-model="adjustSalt">允许自动微调食盐（补足钠 / 氯）</el-checkbox>
      <el-button
        size="small"
        type="primary"
        plain
        :loading="loading"
        @click="runSolve"
      >
        重新试算
      </el-button>
    </div>

    <div v-if="loading" v-loading="true" class="solver-loading">正在按当前阶段标准与特殊营养目标试算最优补剂配比…</div>

    <el-alert
      v-else-if="errorMsg"
      type="error"
      :closable="false"
      show-icon
      :title="errorMsg"
    />

    <div v-else-if="result" class="solver-result">
      <div class="solver-summary">
        <el-tag :type="result.feasible ? 'success' : 'warning'" effect="dark">
          {{ result.feasible ? '可全部达标' : '部分指标需先调整天然食材' }}
        </el-tag>
        <span class="solver-summary__arrow">
          评估状态：<b>{{ statusLabel(result.overallStatusBefore) }}</b> →
          <b>{{ statusLabel(result.overallStatusAfter) }}</b>
        </span>
      </div>

      <div v-if="actions.length > 0" class="solver-section">
        <div class="solver-section__title">建议补剂 / 食盐调整（共 {{ actions.length }} 项）</div>
        <el-table :data="actions" size="small" border>
          <el-table-column label="动作" width="76">
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="row.action === 'ADD' ? 'success' : row.action === 'REMOVE' ? 'danger' : 'primary'"
                effect="plain"
              >
                {{ actionLabel(row.action) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="ingredientName" label="原料 / 补剂" min-width="150" />
          <el-table-column label="目标用量" width="120" align="right">
            <template #default="{ row }">
              {{ formatAmount(row.amount ?? row.weightG, row.unit) }}
            </template>
          </el-table-column>
          <el-table-column label="补充目标 / 说明" min-width="170">
            <template #default="{ row }">
              {{ row.reason || row.targetNutrientLabel || row.targetNutrientKey || '补齐营养缺口' }}
            </template>
          </el-table-column>
        </el-table>
      </div>
      <el-empty v-else description="当前配方无需新增或调整补剂" :image-size="56" />

      <div v-if="unsolvableGaps.length > 0" class="solver-section">
        <div class="solver-section__title is-warn">仅靠补剂无法解决的缺口（建议优先调天然食材）</div>
        <ul class="solver-list">
          <li v-for="(gap, idx) in unsolvableGaps" :key="idx">
            {{ gap.label || gap.nutrientKey }}：{{ gap.reason || gap.message || '超出可求解范围' }}
          </li>
        </ul>
      </div>

      <div v-if="notes.length > 0" class="solver-section">
        <div class="solver-section__title">试算说明</div>
        <ul class="solver-list">
          <li v-for="(note, idx) in notes" :key="idx">{{ note }}</li>
        </ul>
      </div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
      <el-button
        v-if="actions.length > 0"
        type="primary"
        :disabled="loading"
        @click="handleApply"
      >
        一键应用到当前草稿（可撤销）
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { getApiErrorMessage } from '@/utils/apiError'

export interface SolverActionRow {
  action: 'ADD' | 'UPDATE' | 'REMOVE' | string
  ingredientId?: string
  nutritionFoodId?: string
  itemId?: string
  ingredientName?: string
  amount?: number
  weightG?: number
  unit?: string
  targetNutrientKey?: string
  targetNutrientLabel?: string
  targetFieldPath?: string
  reason?: string
}

const props = defineProps<{
  modelValue: boolean
  draftId: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void
  (e: 'apply', actions: SolverActionRow[]): void
}>()

const adjustSalt = ref(true)
const loading = ref(false)
const errorMsg = ref('')
const result = ref<{
  feasible: boolean
  overallStatusBefore: string
  overallStatusAfter: string
  actions: SolverActionRow[]
  unsolvableGaps: Array<{ nutrientKey?: string; label?: string; reason?: string; message?: string }>
  notes: string[]
} | null>(null)

const actions = computed(() => (Array.isArray(result.value?.actions) ? result.value!.actions : []))
const unsolvableGaps = computed(() =>
  Array.isArray(result.value?.unsolvableGaps) ? result.value!.unsolvableGaps : []
)
const notes = computed(() => (Array.isArray(result.value?.notes) ? result.value!.notes : []))

function statusLabel(status: string): string {
  switch (String(status || '').toUpperCase()) {
    case 'COMPLIANT':
      return '全部达标'
    case 'NON_COMPLIANT':
      return '存在不达标'
    case 'INCOMPLETE':
      return '数据不全'
    default:
      return status || '—'
  }
}

function actionLabel(action: string): string {
  switch (String(action || '').toUpperCase()) {
    case 'ADD':
      return '新增'
    case 'UPDATE':
      return '调整'
    case 'REMOVE':
      return '移除'
    default:
      return action || '调整'
  }
}

function formatAmount(val: unknown, unit?: string): string {
  const num = Number(val)
  if (!Number.isFinite(num)) return '—'
  return `${Number(num.toFixed(2))} ${unit || 'g'}`
}

async function runSolve() {
  if (!props.draftId) return
  loading.value = true
  errorMsg.value = ''
  try {
    const res = await recipeDesignerApi.solveDraftSupplements(props.draftId, {
      adjustSalt: adjustSalt.value
    })
    result.value = res as any
  } catch (err) {
    result.value = null
    errorMsg.value = getApiErrorMessage(err, '补剂试算失败，请先确保当前配方至少有天然食材且保存成功')
  } finally {
    loading.value = false
  }
}

function handleApply() {
  emit('apply', actions.value)
  emit('update:modelValue', false)
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      void runSolve()
    }
  }
)
</script>

<style scoped>
.solver-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  padding: 8px 12px;
  background: #f5f7fa;
  border-radius: 6px;
}
.solver-loading {
  min-height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #606266;
  font-size: 13px;
}
.solver-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
  font-size: 13px;
  color: #303133;
}
.solver-section {
  margin-top: 12px;
}
.solver-section__title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 6px;
}
.solver-section__title.is-warn {
  color: #b88230;
}
.solver-list {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  color: #606266;
  line-height: 1.6;
}
</style>
