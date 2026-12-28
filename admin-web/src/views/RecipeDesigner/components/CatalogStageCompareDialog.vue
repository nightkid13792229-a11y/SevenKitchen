<template>
  <el-dialog
    :model-value="modelValue"
    title="本系列 5 生命阶段横向对比"
    width="1080px"
    append-to-body
    @update:model-value="(val: boolean) => emit('update:modelValue', val)"
  >
    <div v-loading="loading" class="compare-wrap">
      <el-table :data="rows" size="small" border stripe>
        <el-table-column prop="label" label="生命阶段" width="150" fixed />
        <el-table-column label="状态" width="96" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.statusTagType" effect="plain">
              {{ row.statusText }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="foodWeightText" label="食材总重" width="90" align="right" />
        <el-table-column prop="energyDensityText" label="能量密度" width="108" align="right" />
        <el-table-column prop="proteinDmText" label="干基蛋白" width="84" align="right" />
        <el-table-column prop="fatDmText" label="干基脂肪" width="84" align="right" />
        <el-table-column prop="carbDmText" label="干基净碳水" width="90" align="right" />
        <el-table-column prop="caPRatioText" label="钙磷比" width="76" align="right" />
        <el-table-column label="核心补剂用量" min-width="210" show-overflow-tooltip>
          <template #default="{ row }">
            <span v-if="row.supplementSummaryText">{{ row.supplementSummaryText }}</span>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="评估结论" width="96" align="center">
          <template #default="{ row }">
            <el-tag
              v-if="row.assessmentStatus"
              size="small"
              :type="row.assessmentStatus === 'COMPLIANT' ? 'success' : row.assessmentStatus === 'NON_COMPLIANT' ? 'danger' : 'warning'"
              effect="light"
            >
              {{ row.assessmentLabel }}
            </el-tag>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="88" align="center" fixed="right">
          <template #default="{ row }">
            <el-button
              size="small"
              link
              type="primary"
              @click="handleSwitch(row.lifeStage)"
            >
              {{ row.isCurrent ? '当前' : row.hasDraft ? '去编辑' : '去设计' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { isSupplementDesignerItem } from '@/utils/recipeDesigner/itemIdentity'

export interface CompareStageSeed {
  lifeStage: string
  label: string
  draftId?: string | null
  statusText?: string
  isCurrent?: boolean
}

interface CompareRow {
  lifeStage: string
  label: string
  hasDraft: boolean
  isCurrent: boolean
  statusText: string
  statusTagType: 'success' | 'warning' | 'primary' | 'info'
  foodWeightText: string
  energyDensityText: string
  proteinDmText: string
  fatDmText: string
  carbDmText: string
  caPRatioText: string
  supplementCountText: string
  supplementSummaryText: string
  assessmentStatus: string
  assessmentLabel: string
}

const props = defineProps<{
  modelValue: boolean
  stages: CompareStageSeed[]
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void
  (e: 'switch-stage', lifeStage: string): void
}>()

const loading = ref(false)
const rows = ref<CompareRow[]>([])

function pct(val: unknown): string {
  const num = Number(val)
  return Number.isFinite(num) ? `${num.toFixed(1)}%` : '—'
}

function assessmentLabelOf(status: string): string {
  switch (String(status || '').toUpperCase()) {
    case 'COMPLIANT':
      return '全部达标'
    case 'NON_COMPLIANT':
      return '有超/不足'
    case 'INCOMPLETE':
      return '数据不全'
    default:
      return '—'
  }
}

async function loadComparison() {
  loading.value = true
  try {
    const results = await Promise.all(
      props.stages.map(async (stage): Promise<CompareRow> => {
        const base: CompareRow = {
          lifeStage: stage.lifeStage,
          label: stage.label,
          hasDraft: Boolean(stage.draftId),
          isCurrent: Boolean(stage.isCurrent),
          statusText: stage.statusText || (stage.draftId ? '草稿中' : '未设计'),
          statusTagType: stage.draftId ? 'primary' : 'info',
          foodWeightText: '—',
          energyDensityText: '—',
          proteinDmText: '—',
          fatDmText: '—',
          carbDmText: '—',
          caPRatioText: '—',
          supplementCountText: '—',
          supplementSummaryText: '',
          assessmentStatus: '',
          assessmentLabel: '—'
        }
        if (!stage.draftId) return base
        try {
          const draft = await recipeDesignerApi.getDraft(stage.draftId)
          const included = (draft.items ?? []).filter((i) => i.includeInAssessment !== false)
          const foodWeightG = included
            .filter((i) => !isSupplementDesignerItem(i))
            .reduce((sum, i) => sum + Number(i.weightG ?? 0), 0)
          const supplements = included.filter((i) => isSupplementDesignerItem(i))
          base.foodWeightText = foodWeightG > 0 ? `${Math.round(foodWeightG)}g` : '0g'
          base.supplementCountText = `${supplements.length} 种`
          base.supplementSummaryText = supplements.length
            ? supplements
                .map((s) => {
                  const unit =
                    s.ingredient?.unitDisplayLabel ||
                    s.ingredient?.purchaseUnit ||
                    'g'
                  const w = Number(s.weightG ?? 0)
                  const wText = Number.isFinite(w) ? Number(w.toFixed(2)) : 0
                  const name = (s.ingredient?.name || s.ingredientName || s.name || '').trim()
                  return `${name} ${wText}${unit}`
                })
                .join(' · ')
            : '无补剂'
          if (included.length === 0) return base

          const assessment: any = await recipeDesignerApi.assessItems({
            scenario: draft.fediafDogScenario,
            draftId: draft.id,
            items: included.map((i) => ({
              id: i.id,
              name: i.name || i.ingredientName || '',
              ingredientType: i.ingredientType ?? i.ingredient?.type ?? null,
              weightG: Number(i.weightG ?? 0),
              nutritionProfile: i.nutritionFood?.nutritionData ?? null
            }))
          })
          if (assessment) {
            base.energyDensityText =
              assessment.energyDensityKcalPerKg != null
                ? `${Math.round(Number(assessment.energyDensityKcalPerKg))} kcal/kg`
                : '—'
            base.proteinDmText = pct(assessment.macroMetrics?.crudeProtein?.dryMatterPercent)
            base.fatDmText = pct(assessment.macroMetrics?.crudeFat?.dryMatterPercent)
            base.carbDmText = pct(assessment.macroMetrics?.carbohydrate?.dryMatterPercent)
            const caP = (assessment.groupedEntries ?? []).find(
              (e: any) => e.nutrientKey === 'calciumPhosphorusRatio'
            )
            base.caPRatioText =
              caP?.currentValue != null ? `${Number(caP.currentValue).toFixed(2)}:1` : '—'
            base.assessmentStatus = String(assessment.overallStatus || '')
            base.assessmentLabel = assessmentLabelOf(base.assessmentStatus)
          }
        } catch {
          // 单阶段拉取失败不阻塞其他阶段
        }
        return base
      })
    )
    rows.value = results
  } finally {
    loading.value = false
  }
}

function handleSwitch(lifeStage: string) {
  emit('update:modelValue', false)
  emit('switch-stage', lifeStage)
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      void loadComparison()
    }
  }
)
</script>

<style scoped>
.compare-wrap {
  min-height: 180px;
}
.muted {
  color: #c0c4cc;
}
</style>
