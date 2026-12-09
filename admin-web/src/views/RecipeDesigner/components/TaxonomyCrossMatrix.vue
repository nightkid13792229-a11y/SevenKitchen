<template>
  <div v-loading="loading" class="panorama-matrix-wrap">
    <div class="matrix-controls">
      <div class="control-item">
        <span class="control-label">纵轴维度：</span>
        <el-radio-group v-model="matrixRowKind" size="small">
          <el-radio-button value="HEALTH_NEED">健康需求</el-radio-button>
          <el-radio-button value="SCENARIO">场景</el-radio-button>
          <el-radio-button value="SEASON">季节</el-radio-button>
        </el-radio-group>
      </div>

      <div v-if="matrixRowKind === 'HEALTH_NEED' && healthParentOptions.length > 0" class="control-item">
        <span class="control-label">需求大类：</span>
        <el-select
          v-model="matrixHealthParentId"
          size="small"
          clearable
          placeholder="全部健康需求"
          style="width: 160px"
        >
          <el-option
            v-for="opt in healthParentOptions"
            :key="opt.id"
            :label="opt.name"
            :value="opt.id"
          />
        </el-select>
      </div>

      <div v-if="proteinParentOptions.length > 0" class="control-item">
        <span class="control-label">横轴主蛋白：</span>
        <el-select
          v-model="matrixProteinParentId"
          size="small"
          clearable
          placeholder="全部主蛋白"
          style="width: 140px"
        >
          <el-option
            v-for="opt in proteinParentOptions"
            :key="opt.id"
            :label="opt.name"
            :value="opt.id"
          />
        </el-select>
      </div>
    </div>

    <el-empty
      v-if="!loading && (matrixData.rows.length === 0 || matrixData.columns.length === 0)"
      description="暂无足够分类维度展示交叉矩阵"
    />

    <div v-else class="matrix-scroll">
      <table class="matrix-table">
        <thead>
          <tr>
            <th class="matrix-corner">需求 / 场景 ╲ 主蛋白</th>
            <th
              v-for="col in matrixData.columns"
              :key="col.id"
              class="matrix-col-head"
              :class="{
                'is-selectable': selectableHeaders,
                'is-selected': isColSelected(col.id)
              }"
              :title="selectableHeaders ? `点击单选主蛋白「${col.name}」` : undefined"
              @click="selectableHeaders && emit('col-click', col)"
            >
              {{ col.name }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in matrixData.rows" :key="`${row.kindCode}:${row.id}`">
            <th
              class="matrix-row-head"
              :class="{
                'is-selectable': selectableHeaders,
                'is-selected': isRowSelected(row)
              }"
              :title="selectableHeaders ? `点击单选「${row.name}」` : undefined"
              @click="selectableHeaders && emit('row-click', row)"
            >
              <span>{{ row.name }}</span>
              <el-tag v-if="row.isPinnedDaily" size="small" effect="plain" type="info">置顶</el-tag>
            </th>
            <td
              v-for="col in matrixData.columns"
              :key="col.id"
              :data-matrix-cell="`${row.id}:${col.id}`"
              class="matrix-cell"
              :class="{
                'is-blank': row.cells[col.id]?.isBlank,
                'has-draft': (row.cells[col.id]?.draftCount ?? 0) > 0,
                'is-selected': isCellSelected(row, col)
              }"
              @click="emit('cell-click', row, col, row.cells[col.id])"
            >
              <template v-if="(row.cells[col.id]?.publishedCount ?? 0) > 0">
                <span class="cell-pub-num">{{ row.cells[col.id]?.publishedCount ?? 0 }}</span>
              </template>
              <template v-else>
                <span class="cell-blank-plus">＋</span>
              </template>
              <span v-if="isCellSelected(row, col)" class="cell-selected-check" aria-label="已选">✓</span>
              <span v-if="(row.cells[col.id]?.draftCount ?? 0) > 0" class="cell-draft-corner">
                草 {{ row.cells[col.id]?.draftCount ?? 0 }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  buildCrossMatrix,
  type CrossMatrixCell,
  type CrossMatrixColumn,
  type CrossMatrixRow
} from '@/utils/recipeDesigner/panoramaMatrix'
import type { CatalogTaxonomyPanoramaResult } from '@/types/recipeDesigner'

const props = withDefaults(
  defineProps<{
    panorama: CatalogTaxonomyPanoramaResult | null
    loading?: boolean
    selectedByKind?: Record<string, string>
    selectableHeaders?: boolean
    defaultRowKind?: 'HEALTH_NEED' | 'SCENARIO' | 'SEASON'
  }>(),
  {
    loading: false,
    selectableHeaders: false,
    defaultRowKind: 'HEALTH_NEED'
  }
)

const emit = defineEmits<{
  (e: 'cell-click', row: CrossMatrixRow, col: CrossMatrixColumn, cell: CrossMatrixCell | undefined): void
  (e: 'row-click', row: CrossMatrixRow): void
  (e: 'col-click', col: CrossMatrixColumn): void
  (e: 'filter-change'): void
}>()

const matrixRowKind = ref<'HEALTH_NEED' | 'SCENARIO' | 'SEASON'>(props.defaultRowKind)
const matrixHealthParentId = ref<string | undefined>(undefined)
const matrixProteinParentId = ref<string | undefined>(undefined)

watch(
  () => props.defaultRowKind,
  (next) => {
    if (next) matrixRowKind.value = next
  }
)

watch([matrixRowKind, matrixHealthParentId, matrixProteinParentId], () => {
  emit('filter-change')
})

const healthParentOptions = computed(() => {
  const kind = props.panorama?.kinds.find((k) => k.code === 'HEALTH_NEED')
  return (kind?.nodes ?? []).filter((n) => !n.isLeaf)
})

const proteinParentOptions = computed(() => {
  const kind = props.panorama?.kinds.find((k) => k.code === 'MAIN_PROTEIN')
  return (kind?.nodes ?? []).filter((n) => !n.isLeaf)
})

const matrixData = computed(() => {
  if (!props.panorama) {
    return { columns: [], rows: [] }
  }
  return buildCrossMatrix(props.panorama, {
    rowKindCode: matrixRowKind.value,
    healthParentId: matrixHealthParentId.value,
    proteinParentId: matrixProteinParentId.value,
    includeDailyRow: true
  })
})

function isColSelected(colId: string): boolean {
  return Boolean(props.selectedByKind?.MAIN_PROTEIN && props.selectedByKind.MAIN_PROTEIN === colId)
}

function isRowSelected(row: CrossMatrixRow): boolean {
  const picked = props.selectedByKind?.[row.kindCode]
  return Boolean(picked && picked === row.id)
}

function isCellSelected(row: CrossMatrixRow, col: CrossMatrixColumn): boolean {
  return isRowSelected(row) && isColSelected(col.id)
}
</script>

<style scoped>
.matrix-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  margin-bottom: 12px;
}

.control-item {
  display: flex;
  align-items: center;
  gap: 6px;
}

.control-label {
  font-size: 12px;
  color: #606266;
}

.matrix-scroll {
  overflow-x: auto;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
}

.matrix-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.matrix-table th,
.matrix-table td {
  border: 1px solid #ebeef5;
  padding: 8px 10px;
  text-align: center;
}

.matrix-corner,
.matrix-row-head {
  background: #fafafa;
  text-align: left;
  min-width: 130px;
  white-space: nowrap;
}

.matrix-col-head {
  background: #fafafa;
  min-width: 78px;
}

.matrix-col-head.is-selectable,
.matrix-row-head.is-selectable {
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.matrix-col-head.is-selectable:hover,
.matrix-row-head.is-selectable:hover {
  background: #ecf5ff;
  color: #409eff;
}

.matrix-col-head.is-selected,
.matrix-row-head.is-selected {
  background: #e6f2ff;
  color: #1d4ed8;
  font-weight: 700;
}

.matrix-cell {
  position: relative;
  cursor: pointer;
  min-width: 78px;
  height: 44px;
  background: #f0f9eb;
}

.matrix-cell.is-blank {
  background: #fffbeb;
}

.matrix-cell:hover {
  outline: 2px solid #409eff;
  outline-offset: -2px;
}

.matrix-cell.is-selected {
  outline: 2px solid #2563eb;
  outline-offset: -2px;
  background: #dbeafe;
}

.cell-pub-num {
  font-weight: 700;
  color: #16a34a;
  font-size: 14px;
}

.cell-blank-plus {
  color: #d97706;
  font-weight: 600;
}

.cell-selected-check {
  position: absolute;
  top: 2px;
  left: 4px;
  font-size: 11px;
  font-weight: 700;
  color: #1d4ed8;
}

.cell-draft-corner {
  position: absolute;
  right: 3px;
  bottom: 2px;
  font-size: 10px;
  color: #6b7280;
  background: rgba(255, 255, 255, 0.9);
  padding: 0 3px;
  border-radius: 3px;
}
</style>
