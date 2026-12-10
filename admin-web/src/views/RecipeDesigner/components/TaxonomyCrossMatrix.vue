<template>
  <div v-loading="loading" class="panorama-matrix-wrap">
    <div class="matrix-controls">
      <div v-if="availableRowKinds.length > 0" class="control-item">
        <span class="control-label">纵轴维度：</span>
        <el-radio-group v-model="matrixRowKind" size="small" data-testid="matrix-row-kind-toggle">
          <el-radio-button v-if="availableRowKinds.length > 1" value="ALL">全部总览</el-radio-button>
          <el-radio-button
            v-for="item in availableRowKinds"
            :key="item.code"
            :value="item.code"
          >
            {{ item.label }}
          </el-radio-button>
        </el-radio-group>
      </div>

      <div
        v-if="(matrixRowKind === 'ALL' || matrixRowKind === 'HEALTH_NEED') && healthParentOptions.length > 0"
        class="control-item"
      >
        <span class="control-label">需求大类：</span>
        <el-select
          v-model="matrixHealthParentId"
          size="small"
          clearable
          placeholder="全部健康需求"
          style="width: 150px"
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
          style="width: 130px"
        >
          <el-option
            v-for="opt in proteinParentOptions"
            :key="opt.id"
            :label="opt.name"
            :value="opt.id"
          />
        </el-select>
      </div>

      <div class="matrix-legend">
        <span><b class="legend-pub">数字</b> 在架</span>
        <span><b class="legend-blank">＋</b> 空白</span>
        <span><b class="legend-draft">草N</b> 设计中</span>
        <span class="legend-tip">悬停数字可看食谱名单</span>
      </div>
    </div>

    <el-empty
      v-if="!loading && (matrixData.rows.length === 0 || matrixData.columns.length === 0)"
      description="暂无足够分类维度展示交叉矩阵"
    />

    <div
      v-else
      class="matrix-scroll"
      :style="maxHeight ? { maxHeight } : undefined"
    >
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
              :title="colHeaderTitle(col)"
              @click="selectableHeaders && emit('col-click', col)"
            >
              <div class="col-head-name">{{ col.name }}</div>
              <div
                class="col-head-total"
                :class="{ 'has-items': col.totalPublishedCount > 0 }"
                data-testid="matrix-col-total"
              >
                {{ col.totalPublishedCount }}
                <span v-if="col.totalDraftCount > 0" class="col-head-draft">
                  +草{{ col.totalDraftCount }}
                </span>
              </div>
            </th>
            <th class="matrix-total-head" title="该维度节点在全产品线的总计在架款数（含未挂主蛋白的食谱）">
              行合计
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="(row, rowIdx) in matrixData.rows" :key="`${row.kindCode}:${row.id}`">
            <tr
              v-if="matrixRowKind === 'ALL' && isFirstRowOfSection(rowIdx)"
              class="matrix-section-row"
              :data-matrix-section="row.kindCode"
            >
              <td :colspan="matrixData.columns.length + 2" class="matrix-section-cell">
                <span class="matrix-section-label">{{ row.kindName || row.kindCode }}</span>
              </td>
            </tr>
            <tr>
              <th
                class="matrix-row-head"
                :class="{
                  'is-selectable': selectableHeaders,
                  'is-selected': isRowSelected(row)
                }"
                :title="selectableHeaders ? `点击单选「${row.name}」` : row.name"
                @click="selectableHeaders && emit('row-click', row)"
              >
                <div class="row-head-inner">
                  <span class="row-head-name">{{ row.name }}</span>
                  <span v-if="row.parentName" class="row-head-parent">{{ row.parentName }}</span>
                  <el-tag v-if="row.isPinnedDaily" size="small" effect="plain" type="info">置顶</el-tag>
                </div>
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
                <el-tooltip
                  v-if="hasCellSeries(row.cells[col.id])"
                  placement="top"
                  :show-after="120"
                  effect="dark"
                >
                  <template #content>
                    <div class="cell-tooltip">
                      <div class="cell-tooltip__title">{{ row.name }} × {{ col.name }}</div>
                      <div
                        v-if="(row.cells[col.id]?.publishedSeries.length ?? 0) > 0"
                        class="cell-tooltip__group"
                      >
                        <div class="cell-tooltip__sub">
                          已上架（{{ row.cells[col.id]?.publishedSeries.length }}）
                        </div>
                        <div
                          v-for="s in row.cells[col.id]?.publishedSeries"
                          :key="`pub-${s.seriesId}`"
                          class="cell-tooltip__item"
                        >
                          · {{ s.name }}
                        </div>
                      </div>
                      <div
                        v-if="(row.cells[col.id]?.draftSeries.length ?? 0) > 0"
                        class="cell-tooltip__group"
                      >
                        <div class="cell-tooltip__sub">
                          设计中草稿（{{ row.cells[col.id]?.draftSeries.length }}）
                        </div>
                        <div
                          v-for="s in row.cells[col.id]?.draftSeries"
                          :key="`draft-${s.seriesId}`"
                          class="cell-tooltip__item"
                        >
                          · {{ s.name }}
                        </div>
                      </div>
                    </div>
                  </template>
                  <div class="matrix-cell__inner">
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
                  </div>
                </el-tooltip>

                <div v-else class="matrix-cell__inner">
                  <span class="cell-blank-plus">＋</span>
                  <span v-if="isCellSelected(row, col)" class="cell-selected-check" aria-label="已选">✓</span>
                </div>
              </td>
              <td
                class="matrix-total-cell"
                :class="{ 'has-items': row.totalPublishedCount > 0 }"
                data-testid="matrix-row-total"
                :title="`「${row.name}」共在架 ${row.totalPublishedCount} 款${row.totalDraftCount > 0 ? `，设计中 ${row.totalDraftCount} 款` : ''}`"
              >
                <span class="row-total-num">{{ row.totalPublishedCount }}</span>
                <span v-if="row.totalDraftCount > 0" class="row-total-draft">
                  草{{ row.totalDraftCount }}
                </span>
              </td>
            </tr>
          </template>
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
  type CrossMatrixRow,
  type CrossMatrixRowKindMode
} from '@/utils/recipeDesigner/panoramaMatrix'
import type { CatalogTaxonomyPanoramaResult } from '@/types/recipeDesigner'

const props = withDefaults(
  defineProps<{
    panorama: CatalogTaxonomyPanoramaResult | null
    loading?: boolean
    selectedByKind?: Record<string, string>
    selectableHeaders?: boolean
    defaultRowKind?: CrossMatrixRowKindMode
    maxHeight?: string
  }>(),
  {
    loading: false,
    selectableHeaders: false,
    defaultRowKind: 'ALL',
    maxHeight: 'calc(100vh - 280px)'
  }
)

const emit = defineEmits<{
  (e: 'cell-click', row: CrossMatrixRow, col: CrossMatrixColumn, cell: CrossMatrixCell | undefined): void
  (e: 'row-click', row: CrossMatrixRow): void
  (e: 'col-click', col: CrossMatrixColumn): void
  (e: 'filter-change'): void
}>()

const matrixRowKind = ref<CrossMatrixRowKindMode>(props.defaultRowKind)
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

const ROW_KIND_CANDIDATES: ReadonlyArray<{
  code: Exclude<CrossMatrixRowKindMode, 'ALL'>
  fallbackLabel: string
}> = [
  { code: 'HEALTH_NEED', fallbackLabel: '健康需求' },
  { code: 'SCENARIO', fallbackLabel: '场景' },
  { code: 'SEASON', fallbackLabel: '季节' }
]

const availableRowKinds = computed(() => {
  const kinds = props.panorama?.kinds ?? []
  return ROW_KIND_CANDIDATES.flatMap(({ code, fallbackLabel }) => {
    const kind = kinds.find((k) => k.code === code)
    if (!kind || !kind.nodes.some((n) => n.isLeaf)) {
      return []
    }
    return [{ code, label: kind.name || fallbackLabel }]
  })
})

const healthParentOptions = computed(() => {
  const kind = props.panorama?.kinds.find((k) => k.code === 'HEALTH_NEED')
  const nodes = kind?.nodes ?? []
  const leafParentIds = new Set(
    nodes.filter((n) => n.isLeaf && n.parentId).map((n) => n.parentId!)
  )
  return nodes.filter((n) => !n.isLeaf && leafParentIds.has(n.id))
})

const proteinParentOptions = computed(() => {
  const kind = props.panorama?.kinds.find((k) => k.code === 'MAIN_PROTEIN')
  const nodes = kind?.nodes ?? []
  const leafParentIds = new Set(
    nodes.filter((n) => n.isLeaf && n.parentId).map((n) => n.parentId!)
  )
  return nodes.filter((n) => !n.isLeaf && leafParentIds.has(n.id))
})

watch(
  availableRowKinds,
  (list) => {
    if (list.length === 0) return
    if (matrixRowKind.value === 'ALL') {
      if (list.length === 1) {
        matrixRowKind.value = list[0]!.code
      }
      return
    }
    if (!list.some((item) => item.code === matrixRowKind.value)) {
      matrixRowKind.value = list.length > 1 ? 'ALL' : list[0]!.code
    }
  },
  { immediate: true }
)

watch(healthParentOptions, (opts) => {
  if (
    matrixHealthParentId.value &&
    !opts.some((opt) => opt.id === matrixHealthParentId.value)
  ) {
    matrixHealthParentId.value = undefined
  }
})

watch(proteinParentOptions, (opts) => {
  if (
    matrixProteinParentId.value &&
    !opts.some((opt) => opt.id === matrixProteinParentId.value)
  ) {
    matrixProteinParentId.value = undefined
  }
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

function isFirstRowOfSection(rowIdx: number): boolean {
  if (rowIdx === 0) return true
  const cur = matrixData.value.rows[rowIdx]
  const prev = matrixData.value.rows[rowIdx - 1]
  return Boolean(cur && prev && cur.kindCode !== prev.kindCode)
}

function hasCellSeries(cell: CrossMatrixCell | undefined): boolean {
  if (!cell) return false
  return cell.publishedCount > 0 || cell.draftCount > 0
}

function colHeaderTitle(col: CrossMatrixColumn): string {
  const countText = `共在架 ${col.totalPublishedCount} 款${col.totalDraftCount > 0 ? `，设计中 ${col.totalDraftCount} 款` : ''}`
  return props.selectableHeaders
    ? `${col.name}（${countText}）· 点击单选主蛋白`
    : `${col.name}（${countText}）`
}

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
  gap: 12px;
  margin-bottom: 10px;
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

.matrix-legend {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 11.5px;
  color: #606266;
}

.legend-pub {
  color: #16a34a;
}

.legend-blank {
  color: #d97706;
}

.legend-draft {
  color: #6b7280;
}

.legend-tip {
  color: #909399;
}

.matrix-scroll {
  overflow: auto;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
}

.matrix-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 12px;
}

.matrix-table th,
.matrix-table td {
  border-right: 1px solid #ebeef5;
  border-bottom: 1px solid #ebeef5;
  text-align: center;
}

.matrix-table th:last-child,
.matrix-table td:last-child {
  border-right: none;
}

.matrix-table thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  background: #f5f7fa;
  border-bottom: 1px solid #dcdfe6;
}

.matrix-corner {
  position: sticky;
  left: 0;
  top: 0;
  z-index: 5 !important;
  background: #f5f7fa;
  text-align: left !important;
  padding: 6px 10px;
  min-width: 150px;
  white-space: nowrap;
  border-right: 1px solid #dcdfe6 !important;
}

.matrix-col-head {
  padding: 5px 4px;
  min-width: 56px;
  vertical-align: middle;
}

.col-head-name {
  font-weight: 600;
  color: #303133;
  line-height: 1.3;
  white-space: nowrap;
}

.col-head-total {
  margin-top: 2px;
  font-size: 10.5px;
  font-weight: 500;
  color: #a8abb2;
  white-space: nowrap;
}

.col-head-total.has-items {
  color: #15803d;
  font-weight: 600;
}

.col-head-draft {
  color: #909399;
  font-weight: 400;
  margin-left: 2px;
}

.matrix-total-head {
  position: sticky;
  right: 0;
  top: 0;
  z-index: 4 !important;
  background: #f5f7fa;
  padding: 6px 8px;
  min-width: 62px;
  white-space: nowrap;
  border-left: 1px solid #dcdfe6;
  color: #606266;
}

.matrix-section-row {
  background: #eef2f7;
}

.matrix-section-cell {
  text-align: left !important;
  padding: 5px 10px !important;
  background: #eef2f7;
}

.matrix-section-label {
  position: sticky;
  left: 10px;
  font-size: 12px;
  font-weight: 700;
  color: #374151;
}

.matrix-row-head {
  position: sticky;
  left: 0;
  z-index: 2;
  background: #fafafa;
  text-align: left !important;
  padding: 6px 10px;
  min-width: 150px;
  white-space: nowrap;
  border-right: 1px solid #dcdfe6 !important;
}

.row-head-inner {
  display: flex;
  align-items: center;
  gap: 5px;
}

.row-head-name {
  font-weight: 500;
  color: #303133;
}

.row-head-parent {
  font-size: 10.5px;
  color: #909399;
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
  min-width: 56px;
  height: 38px;
  padding: 0;
  background: #f0f9eb;
}

.matrix-cell__inner {
  position: relative;
  width: 100%;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.matrix-cell.is-blank {
  background: #fffbeb;
}

.matrix-cell:hover {
  outline: 2px solid #409eff;
  outline-offset: -2px;
  z-index: 1;
}

.matrix-cell.is-selected {
  outline: 2px solid #2563eb;
  outline-offset: -2px;
  background: #dbeafe;
  z-index: 1;
}

.cell-pub-num {
  font-weight: 700;
  color: #16a34a;
  font-size: 13.5px;
}

.cell-blank-plus {
  color: #d97706;
  font-weight: 600;
  font-size: 12px;
}

.cell-selected-check {
  position: absolute;
  top: 1px;
  left: 3px;
  font-size: 10.5px;
  font-weight: 700;
  color: #1d4ed8;
}

.cell-draft-corner {
  position: absolute;
  right: 2px;
  bottom: 1px;
  font-size: 9.5px;
  color: #6b7280;
  background: rgba(255, 255, 255, 0.9);
  padding: 0 2px;
  border-radius: 2px;
  line-height: 1.2;
}

.matrix-total-cell {
  position: sticky;
  right: 0;
  z-index: 2;
  background: #fafafa;
  border-left: 1px solid #dcdfe6;
  padding: 4px 6px;
  min-width: 62px;
  white-space: nowrap;
  color: #a8abb2;
}

.matrix-total-cell.has-items {
  background: #f4fbf0;
  color: #15803d;
  font-weight: 600;
}

.row-total-num {
  font-size: 12.5px;
}

.row-total-draft {
  display: block;
  font-size: 10px;
  color: #909399;
  font-weight: 400;
}

.cell-tooltip {
  max-width: 260px;
  line-height: 1.45;
}

.cell-tooltip__title {
  font-weight: 600;
  margin-bottom: 4px;
}

.cell-tooltip__group + .cell-tooltip__group {
  margin-top: 6px;
}

.cell-tooltip__sub {
  font-size: 11px;
  opacity: 0.8;
  margin-bottom: 2px;
}

.cell-tooltip__item {
  font-size: 12px;
}
</style>
