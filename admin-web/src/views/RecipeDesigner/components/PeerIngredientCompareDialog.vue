<template>
  <el-dialog
    :model-value="modelValue"
    title="同分类食谱原料对比"
    width="980px"
    append-to-body
    class="peer-compare-dialog"
    @update:model-value="(val: boolean) => emit('update:modelValue', val)"
  >
    <div class="compare-toolbar">
      <div class="compare-toolbar__filters">
        <el-radio-group v-model="selectedNodeId" size="small">
          <el-radio-button value="__ALL__">
            全部同分类（{{ allUniquePeers.length }}）
          </el-radio-button>
          <el-radio-button
            v-for="group in peerGroups"
            :key="group.nodeId"
            :value="group.nodeId"
          >
            {{ group.nodePath }}（{{ group.peers.length }}）
          </el-radio-button>
        </el-radio-group>

        <el-radio-group v-model="statusFilter" size="small">
          <el-radio-button value="ALL">全部状态</el-radio-button>
          <el-radio-button value="PUBLIC">仅看在架</el-radio-button>
          <el-radio-button value="DRAFT">仅看草稿</el-radio-button>
        </el-radio-group>
      </div>

      <div class="compare-legend">
        <span class="compare-legend__dot" />
        <span>黄色高亮 = 与当前食谱重复原料</span>
      </div>
    </div>

    <div class="compare-table-wrap">
      <table class="compare-table" data-testid="peer-compare-table">
        <thead>
          <tr>
            <th class="col-recipe">食谱名称与分类</th>
            <th class="col-group">主蛋白</th>
            <th class="col-group">内脏 / 贝类</th>
            <th class="col-group">碳水主食</th>
            <th class="col-group">蔬果 / 其他</th>
          </tr>
        </thead>
        <tbody>
          <!-- 置顶：当前正在设计的食谱 -->
          <tr class="row-current" data-testid="peer-compare-current-row">
            <td class="col-recipe">
              <div class="recipe-cell-title">
                <el-tag size="small" type="primary" effect="dark">当前设计</el-tag>
                <span class="recipe-cell-name">{{ currentSeriesName || '当前食谱' }}</span>
              </div>
              <div v-if="currentStageLabel" class="recipe-cell-sub">
                {{ currentStageLabel }}
              </div>
            </td>
            <td class="col-group">
              <div v-if="currentGroups.proteins.length" class="chip-list">
                <span
                  v-for="item in currentGroups.proteins"
                  :key="`cur-p-${item.name}`"
                  class="ing-chip ing-chip--protein"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">暂未配料</span>
            </td>
            <td class="col-group">
              <div v-if="currentGroups.organsAndSeafood.length" class="chip-list">
                <span
                  v-for="item in currentGroups.organsAndSeafood"
                  :key="`cur-o-${item.name}`"
                  class="ing-chip ing-chip--organ"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">—</span>
            </td>
            <td class="col-group">
              <div v-if="currentGroups.carbs.length" class="chip-list">
                <span
                  v-for="item in currentGroups.carbs"
                  :key="`cur-c-${item.name}`"
                  class="ing-chip ing-chip--carb"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">—</span>
            </td>
            <td class="col-group">
              <div v-if="currentGroups.vegAndOthers.length" class="chip-list">
                <span
                  v-for="item in currentGroups.vegAndOthers"
                  :key="`cur-v-${item.name}`"
                  class="ing-chip ing-chip--veg"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">—</span>
            </td>
          </tr>

          <!-- 同分类参照食谱 -->
          <tr v-if="filteredPeers.length === 0">
            <td colspan="5" class="compare-empty-row">
              当前筛选条件下暂无参照食谱
            </td>
          </tr>
          <tr
            v-for="row in filteredPeers"
            :key="row.peer.seriesId"
            class="row-peer"
            :class="{ 'is-clashed': clashedSeriesIds.has(row.peer.seriesId) }"
            data-testid="peer-compare-row"
          >
            <td class="col-recipe">
              <div class="recipe-cell-title">
                <span class="recipe-cell-name">{{ row.peer.name }}</span>
                <el-tag
                  v-if="row.peer.status === 'PUBLIC'"
                  size="small"
                  type="success"
                  effect="plain"
                >
                  在架
                </el-tag>
                <el-tag v-else size="small" type="info" effect="plain">
                  草稿
                </el-tag>
                <el-tag
                  v-if="clashedSeriesIds.has(row.peer.seriesId)"
                  size="small"
                  type="warning"
                  effect="light"
                >
                  主蛋白重复
                </el-tag>
              </div>
              <div class="recipe-cell-tags">
                <span
                  v-for="nodePath in row.nodePaths"
                  :key="nodePath"
                  class="node-pill"
                >
                  {{ nodePath }}
                </span>
              </div>
            </td>
            <td class="col-group">
              <div v-if="row.groups.proteins.length" class="chip-list">
                <span
                  v-for="item in row.groups.proteins"
                  :key="`${row.peer.seriesId}-p-${item.name}`"
                  class="ing-chip ing-chip--protein"
                  :class="{ 'is-overlap': isOverlapWithCurrent(item.name) }"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">—</span>
            </td>
            <td class="col-group">
              <div v-if="row.groups.organsAndSeafood.length" class="chip-list">
                <span
                  v-for="item in row.groups.organsAndSeafood"
                  :key="`${row.peer.seriesId}-o-${item.name}`"
                  class="ing-chip ing-chip--organ"
                  :class="{ 'is-overlap': isOverlapWithCurrent(item.name) }"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">—</span>
            </td>
            <td class="col-group">
              <div v-if="row.groups.carbs.length" class="chip-list">
                <span
                  v-for="item in row.groups.carbs"
                  :key="`${row.peer.seriesId}-c-${item.name}`"
                  class="ing-chip ing-chip--carb"
                  :class="{ 'is-overlap': isOverlapWithCurrent(item.name) }"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">—</span>
            </td>
            <td class="col-group">
              <div v-if="row.groups.vegAndOthers.length" class="chip-list">
                <span
                  v-for="item in row.groups.vegAndOthers"
                  :key="`${row.peer.seriesId}-v-${item.name}`"
                  class="ing-chip ing-chip--veg"
                  :class="{ 'is-overlap': isOverlapWithCurrent(item.name) }"
                >
                  {{ formatChip(item) }}
                </span>
              </div>
              <span v-else class="cell-empty">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  groupCurrentItemsForCompare,
  ingredientNamesOverlap
} from '@/utils/recipeDesigner/catalogSeriesDisplay'
import type {
  CatalogSeriesInsight,
  CatalogSeriesShelfPeer,
  DesignerItem,
  PeerIngredientBrief,
  PeerIngredientGroups
} from '@/types/recipeDesigner'

type PeerGroup = CatalogSeriesInsight['taxonomy']['peersByNode'][number]

const props = defineProps<{
  modelValue: boolean
  currentSeriesName?: string
  currentStageLabel?: string
  currentItems?: DesignerItem[]
  currentFallbackTopFoods?: string[]
  peerGroups: PeerGroup[]
  clashedSeriesIds: Set<string>
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()

const selectedNodeId = ref<string>('__ALL__')
const statusFilter = ref<'ALL' | 'PUBLIC' | 'DRAFT'>('ALL')

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      selectedNodeId.value = '__ALL__'
      statusFilter.value = 'ALL'
    }
  }
)

const currentGroups = computed(() =>
  groupCurrentItemsForCompare(props.currentItems, props.currentFallbackTopFoods ?? [])
)

const currentAllFoodNames = computed(() => [
  ...currentGroups.value.proteins.map((i) => i.name),
  ...currentGroups.value.organsAndSeafood.map((i) => i.name),
  ...currentGroups.value.carbs.map((i) => i.name),
  ...currentGroups.value.vegAndOthers.map((i) => i.name)
])

function resolvePeerGroups(peer: CatalogSeriesShelfPeer): PeerIngredientGroups {
  if (peer.ingredientGroups) {
    return peer.ingredientGroups
  }
  const proteins = (peer.mainProteins ?? []).map((name) => ({ name, ratioPercent: null }))
  const carbs = (peer.mainCarbs ?? []).map((name) => ({ name, ratioPercent: null }))
  const used = new Set([...peer.mainProteins, ...peer.mainCarbs])
  const vegAndOthers = (peer.topIngredients ?? [])
    .filter((name) => !used.has(name))
    .map((name) => ({ name, ratioPercent: null }))
  return {
    proteins,
    organsAndSeafood: [],
    carbs,
    vegAndOthers
  }
}

interface ComparePeerRow {
  peer: CatalogSeriesShelfPeer
  nodePaths: string[]
  nodeIds: Set<string>
  groups: PeerIngredientGroups
}

const allUniquePeers = computed<ComparePeerRow[]>(() => {
  const byId = new Map<string, ComparePeerRow>()
  for (const group of props.peerGroups) {
    for (const peer of group.peers) {
      const existing = byId.get(peer.seriesId)
      if (existing) {
        if (!existing.nodePaths.includes(group.nodePath)) {
          existing.nodePaths.push(group.nodePath)
        }
        existing.nodeIds.add(group.nodeId)
      } else {
        byId.set(peer.seriesId, {
          peer,
          nodePaths: [group.nodePath],
          nodeIds: new Set([group.nodeId]),
          groups: resolvePeerGroups(peer)
        })
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const clashA = props.clashedSeriesIds.has(a.peer.seriesId) ? 0 : 1
    const clashB = props.clashedSeriesIds.has(b.peer.seriesId) ? 0 : 1
    if (clashA !== clashB) return clashA - clashB
    const pubA = a.peer.status === 'PUBLIC' ? 0 : 1
    const pubB = b.peer.status === 'PUBLIC' ? 0 : 1
    if (pubA !== pubB) return pubA - pubB
    return a.peer.name.localeCompare(b.peer.name, 'zh-CN')
  })
})

const filteredPeers = computed(() =>
  allUniquePeers.value.filter((row) => {
    if (selectedNodeId.value !== '__ALL__' && !row.nodeIds.has(selectedNodeId.value)) {
      return false
    }
    if (statusFilter.value === 'PUBLIC' && row.peer.status !== 'PUBLIC') return false
    if (statusFilter.value === 'DRAFT' && row.peer.status === 'PUBLIC') return false
    return true
  })
)

function isOverlapWithCurrent(name: string): boolean {
  if (currentAllFoodNames.value.length === 0) return false
  return currentAllFoodNames.value.some((cur) => ingredientNamesOverlap(cur, name))
}

function formatChip(item: PeerIngredientBrief): string {
  if (typeof item.ratioPercent === 'number' && Number.isFinite(item.ratioPercent) && item.ratioPercent > 0) {
    const pct = item.ratioPercent >= 10 ? Math.round(item.ratioPercent) : item.ratioPercent
    return `${item.name} ${pct}%`
  }
  return item.name
}
</script>

<style scoped>
.compare-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.compare-toolbar__filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.compare-legend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #92400e;
}

.compare-legend__dot {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: #fde68a;
  border: 1px solid #f59e0b;
}

.compare-table-wrap {
  max-height: 520px;
  overflow: auto;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
}

.compare-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  table-layout: fixed;
}

.compare-table th,
.compare-table td {
  border-bottom: 1px solid #ebeef5;
  border-right: 1px solid #f2f4f7;
  padding: 10px;
  vertical-align: top;
  text-align: left;
}

.compare-table th:last-child,
.compare-table td:last-child {
  border-right: none;
}

.compare-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: #f5f7fa;
  font-weight: 600;
  color: #303133;
}

.col-recipe {
  width: 24%;
}

.col-group {
  width: 19%;
}

.row-current {
  background: #f0f7ff;
}

.row-peer.is-clashed {
  background: #fffdf5;
}

.recipe-cell-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.recipe-cell-name {
  font-weight: 600;
  color: #303133;
  line-height: 1.4;
}

.recipe-cell-sub {
  margin-top: 4px;
  font-size: 11px;
  color: #606266;
}

.recipe-cell-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.node-pill {
  font-size: 11px;
  color: #606266;
  background: #f4f4f5;
  padding: 1px 6px;
  border-radius: 4px;
}

.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.ing-chip {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11.5px;
  line-height: 1.35;
  background: #f4f4f5;
  color: #303133;
  border: 1px solid transparent;
}

.ing-chip--protein {
  background: #fef2f2;
  color: #b91c1c;
}

.ing-chip--organ {
  background: #f5f3ff;
  color: #6d28d9;
}

.ing-chip--carb {
  background: #fffbeb;
  color: #b45309;
}

.ing-chip--veg {
  background: #f0fdf4;
  color: #15803d;
}

.ing-chip.is-overlap {
  background: #fef3c7;
  color: #92400e;
  border-color: #f59e0b;
  font-weight: 600;
}

.cell-empty {
  color: #c0c4cc;
}

.compare-empty-row {
  text-align: center !important;
  color: #909399;
  padding: 24px !important;
}
</style>
