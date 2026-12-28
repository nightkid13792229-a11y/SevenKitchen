<template>
  <el-dialog
    :model-value="modelValue"
    title="编辑特殊营养目标"
    width="720px"
    destroy-on-close
    append-to-body
    @update:model-value="(val: boolean) => emit('update:modelValue', val)"
  >
    <el-form label-position="top" size="small">
      <el-form-item label="方案摘要（必填，如：胰腺炎恢复期中度控脂 / 慢性肾病控磷）">
        <el-input
          v-model="form.summary"
          maxlength="200"
          show-word-limit
          placeholder="简要概括特殊营养目标定位"
        />
      </el-form-item>

      <el-form-item label="临床依据与说明（可选）">
        <el-input
          v-model="form.rationale"
          type="textarea"
          :rows="2"
          maxlength="4000"
          placeholder="记录病史、检验指标或文献出处"
        />
      </el-form-item>

      <div class="section-head">
        <span>数值约束（覆盖 FEDIAF 评估上下限）</span>
        <el-button size="small" plain type="primary" @click="addConstraint">
          + 添加数值约束
        </el-button>
      </div>

      <div v-if="form.constraints.length === 0" class="empty-tip">
        暂无数值约束；可点右上角添加（例如粗脂肪 ≤ 14% DM、磷 0.25–0.5% DM）。
      </div>

      <div
        v-for="(row, idx) in form.constraints"
        :key="`c-${idx}`"
        class="constraint-card"
      >
        <div class="constraint-row">
          <el-select
            v-model="row.key"
            filterable
            allow-create
            placeholder="营养素"
            style="width: 140px"
            @change="(val: string) => syncPresetLabel(row, val)"
          >
            <el-option
              v-for="opt in nutrientSelectOptions"
              :key="opt.key"
              :label="`${opt.label} (${opt.key})`"
              :value="opt.key"
            />
          </el-select>
          <el-input
            v-model="row.label"
            placeholder="中文名称"
            style="width: 110px"
          />
          <el-input-number
            v-model="row.min"
            :controls="false"
            placeholder="下限"
            style="width: 84px"
          />
          <span class="range-sep">~</span>
          <el-input-number
            v-model="row.max"
            :controls="false"
            placeholder="上限"
            style="width: 84px"
          />
          <el-select v-model="row.unit" style="width: 132px">
            <el-option label="% DM (干物质%)" value="PERCENT_DM" />
            <el-option label="/kg DM (微量/维)" value="PER_KG_DM" />
            <el-option label="/1000 kcal" value="PER_1000_KCAL" />
            <el-option label="/MJ" value="PER_MJ" />
            <el-option label="g/天" value="G_PER_DAY" />
            <el-option label="比例/其他" value="OTHER" />
          </el-select>
          <el-button
            size="small"
            text
            type="danger"
            @click="form.constraints.splice(idx, 1)"
          >
            删
          </el-button>
        </div>
        <div class="constraint-meta">
          <el-input
            v-model="row.nutrientUnit"
            placeholder="计量单位（可选，如 g / mg / ug / IU）"
            style="width: 185px"
          />
          <el-input
            v-model="row.basis"
            placeholder="依据说明（可选，如 IRIS 2023）"
            style="flex: 1"
          />
        </div>
        <div v-if="baselineHintForKey(row.key)" class="constraint-baseline-hint">
          当前阶段 FEDIAF 基准：{{ baselineHintForKey(row.key) }}
        </div>
      </div>

      <div class="section-head" style="margin-top: 14px">
        <span>非营养约束（如忌口、喂食方式、饮水要求；禁止写开药/给药医嘱）</span>
        <el-button size="small" plain @click="addNonNutrient">
          + 添加非营养约束
        </el-button>
      </div>

      <div
        v-for="(item, idx) in form.nonNutrient"
        :key="`n-${idx}`"
        class="constraint-card"
      >
        <div class="constraint-row">
          <el-input
            v-model="item.label"
            placeholder="条目名（如：分餐要求）"
            style="width: 160px"
          />
          <el-input
            v-model="item.value"
            placeholder="具体要求（如：少量多餐，每日 3-4 顿）"
            style="flex: 1"
          />
          <el-button
            size="small"
            text
            type="danger"
            @click="form.nonNutrient.splice(idx, 1)"
          >
            删
          </el-button>
        </div>
      </div>
    </el-form>

    <template #footer>
      <div class="dialog-footer">
        <el-button
          v-if="hasExistingPlan"
          type="danger"
          plain
          :loading="clearing"
          data-testid="clear-clinical-plan-btn"
          @click="handleClear"
        >
          清空特殊目标（恢复 FEDIAF）
        </el-button>
        <div class="footer-right">
          <el-button @click="emit('update:modelValue', false)">取消</el-button>
          <el-button
            type="primary"
            :loading="saving"
            data-testid="save-clinical-plan-btn"
            @click="handleSave"
          >
            保存并重算评估
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  recipeDesignerApi,
  type AgentPlanConstraint,
  type AgentPlanNonNutrient
} from '@/api/recipeDesigner'

interface EditableConstraint {
  key: string
  label: string
  min: number | undefined
  max: number | undefined
  unit: string
  nutrientUnit: string
  basis: string
  source: string
  hard: boolean
  /** 保留外部 Agent 写入的文献溯源证据字段，人工微调保存时不抹除 */
  preservedMeta?: Partial<AgentPlanConstraint>
}

interface EditableNonNutrient {
  key: string
  label: string
  value: string
  unit: string
  note: string
  hard: boolean
  preservedMeta?: Partial<AgentPlanNonNutrient>
}

const COMMON_NUTRIENT_OPTIONS = [
  { key: 'fat', label: '粗脂肪', unit: 'PERCENT_DM', nutrientUnit: '' },
  { key: 'protein', label: '粗蛋白', unit: 'PERCENT_DM', nutrientUnit: '' },
  { key: 'carbohydrate', label: '净碳水', unit: 'PERCENT_DM', nutrientUnit: '' },
  { key: 'fiber', label: '膳食纤维', unit: 'PERCENT_DM', nutrientUnit: '' },
  { key: 'phosphorus', label: '磷', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'calcium', label: '钙', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'caPRatio', label: '钙磷比', unit: 'OTHER', nutrientUnit: '' },
  { key: 'sodium', label: '钠', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'chloride', label: '氯', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'potassium', label: '钾', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'magnesium', label: '镁', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'copper', label: '铜', unit: 'PER_KG_DM', nutrientUnit: 'mg' },
  { key: 'zinc', label: '锌', unit: 'PER_KG_DM', nutrientUnit: 'mg' },
  { key: 'iron', label: '铁', unit: 'PER_KG_DM', nutrientUnit: 'mg' },
  { key: 'manganese', label: '锰', unit: 'PER_KG_DM', nutrientUnit: 'mg' },
  { key: 'iodine', label: '碘', unit: 'PER_KG_DM', nutrientUnit: 'mg' },
  { key: 'selenium', label: '硒', unit: 'PER_KG_DM', nutrientUnit: 'ug' },
  { key: 'epaDha', label: 'EPA+DHA', unit: 'PER_1000_KCAL', nutrientUnit: 'g' },
  { key: 'linoleicAcid', label: '亚油酸 (LA)', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'vitaminA', label: '维生素 A', unit: 'PER_KG_DM', nutrientUnit: 'IU' },
  { key: 'vitaminD', label: '维生素 D', unit: 'PER_KG_DM', nutrientUnit: 'IU' },
  { key: 'vitaminE', label: '维生素 E', unit: 'PER_KG_DM', nutrientUnit: 'IU' },
  { key: 'choline', label: '胆碱', unit: 'PER_KG_DM', nutrientUnit: 'mg' },
  { key: 'taurine', label: '牛磺酸', unit: 'PER_KG_DM', nutrientUnit: 'mg' },
  { key: 'arginine', label: '精氨酸', unit: 'PERCENT_DM', nutrientUnit: 'g' },
  { key: 'lysine', label: '赖氨酸', unit: 'PERCENT_DM', nutrientUnit: 'g' }
] as const

interface NutrientSelectOption {
  key: string
  label: string
  unit: string
  nutrientUnit: string
}

const fediafBaseline = ref<{
  evaluableOptions?: NutrientSelectOption[]
  dryMatterMin?: Record<string, string>
  nutritionalMaxPerKgDm?: Record<string, string>
  legalMaxPerKgDm?: Record<string, string>
} | null>(null)
const loadedContentRevision = ref<number | undefined>(undefined)

const nutrientSelectOptions = computed<NutrientSelectOption[]>(() => {
  const merged = new Map<string, NutrientSelectOption>()
  for (const preset of COMMON_NUTRIENT_OPTIONS) {
    merged.set(preset.key, { ...preset })
  }
  for (const dyn of fediafBaseline.value?.evaluableOptions ?? []) {
    if (!dyn?.key || merged.has(dyn.key)) continue
    // 跳过已有别名映射的重复项
    if (dyn.key === 'crudeFat' || dyn.key === 'crudeProtein' || dyn.key === 'calciumPhosphorusRatio') {
      continue
    }
    merged.set(dyn.key, {
      key: dyn.key,
      label: dyn.label || dyn.key,
      unit: dyn.unit || 'PER_KG_DM',
      nutrientUnit: dyn.nutrientUnit || ''
    })
  }
  return Array.from(merged.values())
})

const BASELINE_KEY_ALIASES: Record<string, string[]> = {
  fat: ['crudeFat', 'fat'],
  protein: ['crudeProtein', 'protein'],
  caPRatio: ['calciumPhosphorusRatio', 'caPRatio'],
  selenium: ['selenium', 'seleniumWetDiet', 'seleniumDryDiet']
}

function baselineHintForKey(key: string): string {
  if (!fediafBaseline.value || !key) return ''
  const lookupKeys = BASELINE_KEY_ALIASES[key] ?? [key]
  const minMap = fediafBaseline.value.dryMatterMin ?? {}
  const nutMaxMap = fediafBaseline.value.nutritionalMaxPerKgDm ?? {}
  const legalMaxMap = fediafBaseline.value.legalMaxPerKgDm ?? {}
  const minText = lookupKeys.map((k) => minMap[k]).find(Boolean)
  const nutMaxText = lookupKeys.map((k) => nutMaxMap[k]).find(Boolean)
  const legalMaxText = lookupKeys.map((k) => legalMaxMap[k]).find(Boolean)
  const parts: string[] = []
  if (minText) parts.push(`下限 ${minText}`)
  if (nutMaxText) parts.push(`营养学上限 ${nutMaxText}`)
  if (legalMaxText) parts.push(`欧盟法定上限 ${legalMaxText}`)
  return parts.join(' · ')
}

async function loadFediafBaseline() {
  if (!props.draftId) return
  try {
    const res = await recipeDesignerApi.getDraftClinicalPlan(props.draftId)
    fediafBaseline.value = (res?.fediafBaselineSummary as any) ?? null
    loadedContentRevision.value =
      typeof res?.contentRevision === 'number' ? res.contentRevision : undefined
  } catch {
    fediafBaseline.value = null
    loadedContentRevision.value = undefined
  }
}

const props = defineProps<{
  modelValue: boolean
  draftId: string
  contentRevision?: number | null
  initialPlan?: {
    summary?: string
    rationale?: string | null
    notes?: string | null
    constraints?: AgentPlanConstraint[]
    nonNutrient?: AgentPlanNonNutrient[]
  } | null
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'updated'): void
}>()

const saving = ref(false)
const clearing = ref(false)
const hasExistingPlan = ref(false)
const preservedNotes = ref<string | undefined>(undefined)

const form = reactive<{
  summary: string
  rationale: string
  constraints: EditableConstraint[]
  nonNutrient: EditableNonNutrient[]
}>({
  summary: '',
  rationale: '',
  constraints: [],
  nonNutrient: []
})

function extractConstraintMeta(c: AgentPlanConstraint): Partial<AgentPlanConstraint> {
  const meta: Partial<AgentPlanConstraint> = {}
  if (c.sourceType) meta.sourceType = c.sourceType
  if (c.sourceUrl) meta.sourceUrl = c.sourceUrl
  if (c.valueSourceGrade) meta.valueSourceGrade = c.valueSourceGrade
  if (c.safetyWarning) meta.safetyWarning = c.safetyWarning
  if (c.citationId) meta.citationId = c.citationId
  if (c.establishmentBasis) meta.establishmentBasis = c.establishmentBasis
  if (c.conclusionBasis) meta.conclusionBasis = c.conclusionBasis
  if (c.sourceReference) meta.sourceReference = c.sourceReference
  if (c.sourceQuote) meta.sourceQuote = c.sourceQuote
  if (c.sourceQuoteZh) meta.sourceQuoteZh = c.sourceQuoteZh
  return meta
}

function extractNonNutrientMeta(n: AgentPlanNonNutrient): Partial<AgentPlanNonNutrient> {
  const meta: Partial<AgentPlanNonNutrient> = {}
  if (n.sourceType) meta.sourceType = n.sourceType
  if (n.sourceUrl) meta.sourceUrl = n.sourceUrl
  if (n.valueSourceGrade) meta.valueSourceGrade = n.valueSourceGrade
  if (n.establishmentBasis) meta.establishmentBasis = n.establishmentBasis
  if (n.conclusionBasis) meta.conclusionBasis = n.conclusionBasis
  if (n.sourceReference) meta.sourceReference = n.sourceReference
  if (n.sourceQuote) meta.sourceQuote = n.sourceQuote
  if (n.sourceQuoteZh) meta.sourceQuoteZh = n.sourceQuoteZh
  return meta
}

function hydrateFromPlan(plan: typeof props.initialPlan) {
  hasExistingPlan.value = Boolean(plan && plan.summary)
  form.summary = plan?.summary ?? ''
  form.rationale = plan?.rationale ?? ''
  preservedNotes.value = plan?.notes ? String(plan.notes) : undefined
  form.constraints = Array.isArray(plan?.constraints)
    ? plan!.constraints.map((c) => ({
        key: c.key ?? '',
        label: c.label ?? '',
        min: c.min ?? undefined,
        max: c.max ?? undefined,
        unit: c.unit || 'PERCENT_DM',
        nutrientUnit: c.nutrientUnit ?? '',
        basis: c.basis ?? '',
        source: c.source ?? '',
        hard: c.hard !== false,
        preservedMeta: extractConstraintMeta(c)
      }))
    : []
  form.nonNutrient = Array.isArray(plan?.nonNutrient)
    ? plan!.nonNutrient.map((n) => ({
        key: n.key ?? '',
        label: n.label ?? '',
        value: n.value ?? '',
        unit: n.unit ?? '',
        note: n.note ?? '',
        hard: n.hard !== false,
        preservedMeta: extractNonNutrientMeta(n)
      }))
    : []
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      hydrateFromPlan(props.initialPlan ?? null)
      void loadFediafBaseline()
    }
  }
)

function syncPresetLabel(row: EditableConstraint, key: string) {
  const preset = nutrientSelectOptions.value.find((o) => o.key === key)
  if (!preset) return
  const presetLabels = new Set(nutrientSelectOptions.value.map((o) => o.label))
  const currentLabel = row.label.trim()
  if (!currentLabel || presetLabels.has(currentLabel)) {
    row.label = preset.label
  }
  row.unit = preset.unit
  row.nutrientUnit = preset.nutrientUnit
}

function addConstraint() {
  form.constraints.push({
    key: 'fat',
    label: '粗脂肪',
    min: undefined,
    max: undefined,
    unit: 'PERCENT_DM',
    nutrientUnit: '',
    basis: '',
    source: '营养师设定',
    hard: true
  })
}

function addNonNutrient() {
  form.nonNutrient.push({
    key: `non_nutrient_${form.nonNutrient.length + 1}`,
    label: '',
    value: '',
    unit: '',
    note: '',
    hard: true
  })
}

async function handleSave() {
  if (!props.draftId || saving.value) return
  const summary = form.summary.trim()
  if (!summary) {
    ElMessage.warning('请填写方案摘要')
    return
  }
  const expectedContentRevision =
    typeof props.contentRevision === 'number'
      ? props.contentRevision
      : loadedContentRevision.value
  saving.value = true
  try {
    const res = await recipeDesignerApi.upsertDraftClinicalPlan(props.draftId, {
      summary,
      rationale: form.rationale.trim() || undefined,
      ...(preservedNotes.value ? { notes: preservedNotes.value } : {}),
      ...(expectedContentRevision !== undefined
        ? { expectedContentRevision }
        : {}),
      planSource: 'HUMAN',
      constraints: form.constraints.map((c) => ({
        ...(c.preservedMeta ?? {}),
        key: c.key.trim(),
        label: c.label.trim(),
        min: c.min === undefined || c.min === null ? null : Number(c.min),
        max: c.max === undefined || c.max === null ? null : Number(c.max),
        unit: c.unit,
        ...(c.nutrientUnit.trim() ? { nutrientUnit: c.nutrientUnit.trim() } : {}),
        ...(c.basis.trim() ? { basis: c.basis.trim() } : {}),
        ...(c.source.trim() ? { source: c.source.trim() } : {}),
        hard: c.hard
      })),
      nonNutrient: form.nonNutrient
        .filter((n) => n.label.trim() || n.value.trim())
        .map((n, idx) => ({
          ...(n.preservedMeta ?? {}),
          key: n.key.trim() || `non_nutrient_${idx + 1}`,
          label: n.label.trim(),
          value: n.value.trim(),
          ...(n.unit.trim() ? { unit: n.unit.trim() } : {}),
          ...(n.note.trim() ? { note: n.note.trim() } : {}),
          hard: n.hard
        }))
    })
    if (res.warnings?.length) {
      ElMessage.warning(
        `特殊营养目标已保存（提醒：${res.warnings.map((w) => w.message).join('；')}）`
      )
    } else {
      ElMessage.success('特殊营养目标已保存并重算评估')
    }
    emit('updated')
    emit('update:modelValue', false)
  } catch {
    // 拦截器提示具体校验错误
  } finally {
    saving.value = false
  }
}

async function handleClear() {
  if (!props.draftId || clearing.value) return
  try {
    await ElMessageBox.confirm(
      '清空后该草稿将恢复按标准 FEDIAF 基准评估，不再使用特殊营养目标。确认清空吗？',
      '清空特殊营养目标',
      {
        type: 'warning',
        confirmButtonText: '确认清空',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }
  const expectedContentRevision =
    typeof props.contentRevision === 'number'
      ? props.contentRevision
      : loadedContentRevision.value
  clearing.value = true
  try {
    await recipeDesignerApi.clearDraftClinicalPlan(
      props.draftId,
      expectedContentRevision
    )
    ElMessage.success('已清空特殊营养目标，已恢复 FEDIAF 标准评估')
    emit('updated')
    emit('update:modelValue', false)
  } catch {
    // 拦截器提示
  } finally {
    clearing.value = false
  }
}
</script>

<style scoped>
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}
.empty-tip {
  font-size: 12px;
  color: #909399;
  padding: 8px 10px;
  background: #f5f7fa;
  border-radius: 6px;
  margin-bottom: 8px;
}
.constraint-card {
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 8px;
  margin-bottom: 8px;
  background: #fafafa;
}
.constraint-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.constraint-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}
.constraint-baseline-hint {
  margin-top: 6px;
  font-size: 11px;
  color: #409eff;
}
.range-sep {
  color: #909399;
}
.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}
.footer-right {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
</style>
