<template>
  <div class="catalog-panorama-view">
    <div class="panorama-top-bar">
      <el-radio-group v-model="subView" size="small">
        <el-radio-button value="BOARD">全景砖块</el-radio-button>
        <el-radio-button value="MATRIX">交叉矩阵</el-radio-button>
        <el-radio-button value="TREE">树形维护与批量归类</el-radio-button>
      </el-radio-group>

      <div v-if="panorama && subView !== 'TREE'" class="coverage-pills">
        <span
          v-for="kind in panorama.kinds"
          :key="kind.id"
          class="coverage-pill"
        >
          {{ kind.name }} {{ kind.coveredLeafCount }}/{{ kind.totalLeafCount }}
        </span>
        <span class="coverage-pill warning">
          未归类已上架 {{ panorama.summary.unclassifiedPublishedCount }}
        </span>
        <span class="coverage-pill muted">
          设计中草稿 {{ panorama.summary.draftSeriesTotal }}
        </span>
        <el-button size="small" text @click="loadPanorama">刷新全景</el-button>
      </div>
    </div>

    <div v-if="subView !== 'TREE'" class="selection-basket">
      <div class="basket-left">
        <span class="basket-label">定位组合：</span>
        <span v-if="selectedEntries.length === 0" class="basket-placeholder">
          点击下方砖块或交叉空白格勾选主蛋白、健康需求、场景或季节（同维度替换、跨维度组合）
        </span>
        <el-tag
          v-for="item in selectedEntries"
          :key="item.kindCode"
          size="small"
          closable
          @close="removeSelectionKind(item.kindCode)"
        >
          {{ item.kindName }}：{{ item.nodeName }}
        </el-tag>
        <el-tag
          v-if="hasHealthNeedSelected"
          size="small"
          type="warning"
          effect="light"
        >
          将启用特殊营养约束
        </el-tag>
      </div>
      <div class="basket-actions">
        <el-button
          v-if="selectedEntries.length > 0"
          size="small"
          text
          @click="clearSelections"
        >
          清空
        </el-button>
        <el-button
          data-testid="create-with-taxonomy-btn"
          size="small"
          type="primary"
          :loading="creating"
          @click="handleCreateWithTaxonomy()"
        >
          ✦ 按这个定位新建通用食谱
        </el-button>
      </div>
    </div>

    <div v-if="quickCreatePrompt && subView === 'MATRIX'" class="quick-create-bar">
      <span>
        已选中空白交叉定位「{{ quickCreatePrompt.rowName }} × {{ quickCreatePrompt.colName }}」
      </span>
      <div class="quick-create-actions">
        <el-button
          size="small"
          type="primary"
          :loading="creating"
          @click="handleCreateWithTaxonomy()"
        >
          立即按此组合新建
        </el-button>
        <el-button size="small" text @click="quickCreatePrompt = null">
          继续勾选其他维度
        </el-button>
      </div>
    </div>

    <!-- 视图 A：全景砖块 -->
    <div v-if="subView === 'BOARD'" v-loading="loading" class="panorama-board">
      <div class="board-toolbar">
        <el-radio-group v-model="onlyBlank" size="small">
          <el-radio-button :value="false">全部节点</el-radio-button>
          <el-radio-button :value="true">只看空白（无已上架）</el-radio-button>
        </el-radio-group>
        <el-input
          v-model="keyword"
          size="small"
          clearable
          class="board-search"
          placeholder="搜索分类节点名称或定义"
        />
      </div>

      <el-empty v-if="!loading && visibleKinds.length === 0" description="没有匹配的分类节点" />

      <div v-for="kind in visibleKinds" :key="kind.id" class="kind-block">
        <div class="kind-block-head">
          <span class="kind-title">{{ kind.name }}</span>
          <span class="kind-stat">
            已上架覆盖 {{ kind.coveredLeafCount }}/{{ kind.totalLeafCount }} 项
          </span>
        </div>

        <div v-for="group in kind.groups" :key="group.key" class="group-row">
          <div v-if="group.label" class="group-label">{{ group.label }}</div>
          <div class="tile-grid">
            <div
              v-for="tile in group.tiles"
              :key="tile.id"
              :data-node-id="tile.id"
              class="panorama-tile"
              :class="{
                'is-blank': tile.publishedCount === 0,
                'is-selected': selectedByKind[kind.code] === tile.id
              }"
              :title="tile.definition || tile.name"
              @click="onSelectTile(kind.code, tile.id)"
            >
              <div class="tile-head">
                <span class="tile-name">{{ tile.name }}</span>
                <div class="tile-badges">
                  <span
                    class="tile-count-badge"
                    :class="tile.publishedCount > 0 ? 'public' : 'blank'"
                  >
                    {{ tile.publishedCount > 0 ? `已上架 ${tile.publishedCount}` : '空白' }}
                  </span>
                  <span v-if="tile.draftCount > 0" class="tile-count-badge draft">
                    设计中 {{ tile.draftCount }}
                  </span>
                </div>
              </div>
              <div v-if="tile.definition" class="tile-def">{{ tile.definition }}</div>
              <div class="tile-actions" @click.stop>
                <el-button
                  v-if="tile.publishedCount > 0 || tile.draftCount > 0"
                  size="small"
                  text
                  type="primary"
                  @click="openNodeDrawer(kind.code, tile)"
                >
                  看食谱
                </el-button>
                <el-button
                  size="small"
                  text
                  class="tile-new-btn"
                  :disabled="creating"
                  @click="quickCreateFromTile(kind.code, tile.id)"
                >
                  ＋ 新建
                </el-button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 视图 C：二维交叉矩阵 -->
    <div v-else-if="subView === 'MATRIX'" v-loading="loading" class="panorama-matrix-wrap">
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
          <el-select v-model="matrixHealthParentId" size="small" clearable placeholder="全部健康需求" style="width: 160px">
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
          <el-select v-model="matrixProteinParentId" size="small" clearable placeholder="全部主蛋白" style="width: 140px">
            <el-option
              v-for="opt in proteinParentOptions"
              :key="opt.id"
              :label="opt.name"
              :value="opt.id"
            />
          </el-select>
        </div>
      </div>

      <el-empty v-if="!loading && (matrixData.rows.length === 0 || matrixData.columns.length === 0)" description="暂无足够分类维度展示交叉矩阵" />

      <div v-else class="matrix-scroll">
        <table class="matrix-table">
          <thead>
            <tr>
              <th class="matrix-corner">需求 / 场景 ╲ 主蛋白</th>
              <th v-for="col in matrixData.columns" :key="col.id" class="matrix-col-head">
                {{ col.name }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in matrixData.rows" :key="`${row.kindCode}:${row.id}`">
              <th class="matrix-row-head">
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
                  'has-draft': (row.cells[col.id]?.draftCount ?? 0) > 0
                }"
                @click="onMatrixCellClick(row, col, row.cells[col.id])"
              >
                <template v-if="(row.cells[col.id]?.publishedCount ?? 0) > 0">
                  <span class="cell-pub-num">{{ row.cells[col.id]?.publishedCount ?? 0 }}</span>
                </template>
                <template v-else>
                  <span class="cell-blank-plus">＋</span>
                </template>
                <span v-if="(row.cells[col.id]?.draftCount ?? 0) > 0" class="cell-draft-corner">
                  草 {{ row.cells[col.id]?.draftCount ?? 0 }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 视图 3：保留原树形维护与批量归类 -->
    <TaxonomyView v-else :design-mode="designMode" :status="status" />

    <!-- 右侧抽屉：已上架 vs 设计中草稿分栏 -->
    <el-drawer
      v-model="drawerVisible"
      :title="drawerTitle"
      size="460px"
    >
      <div class="drawer-section">
        <div class="drawer-section-title">已上架食谱（{{ drawerPublishedSeries.length }}）</div>
        <div v-if="drawerPublishedSeries.length === 0" class="drawer-empty">该定位暂未上架任何通用食谱（货架空缺）</div>
        <div v-for="item in drawerPublishedSeries" :key="item.seriesId" class="drawer-series-card" @click="openSeriesInEditor(item.seriesId)">
          <div class="drawer-series-head">
            <span class="drawer-series-name">{{ item.name }}</span>
            <el-tag v-if="item.hasDraftTaxonomy" size="small" type="warning" effect="plain">归类待发布</el-tag>
          </div>
          <div class="drawer-series-meta">
            <span v-if="item.mainProteins.length > 0">主蛋白：{{ item.mainProteins.join('、') }}</span>
            <span v-if="item.mainCarbs.length > 0">· 碳水：{{ item.mainCarbs.join('、') }}</span>
          </div>
        </div>
      </div>

      <div class="drawer-section">
        <div class="drawer-section-title">设计中草稿（{{ drawerDraftSeries.length }}）</div>
        <div v-if="drawerDraftSeries.length === 0" class="drawer-empty">暂无研发中草稿</div>
        <div v-for="item in drawerDraftSeries" :key="item.seriesId" class="drawer-series-card draft" @click="openSeriesInEditor(item.seriesId)">
          <div class="drawer-series-head">
            <span class="drawer-series-name">{{ item.name }}</span>
            <el-tag size="small" type="info" effect="plain">草稿</el-tag>
          </div>
          <div class="drawer-series-meta">
            <span v-if="item.mainProteins.length > 0">主蛋白：{{ item.mainProteins.join('、') }}</span>
            <span v-if="item.mainCarbs.length > 0">· 碳水：{{ item.mainCarbs.join('、') }}</span>
          </div>
        </div>
      </div>

      <template #footer>
        <el-button
          type="primary"
          :loading="creating"
          @click="createFromDrawer"
        >
          ✦ 在此定位下新建一款差异化食谱
        </el-button>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { recipeTaxonomyApi } from '@/api/recipeTaxonomy'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import {
  buildCrossMatrix,
  buildInitialCatalogTempName,
  toggleSelectionByKind,
  type CrossMatrixCell,
  type CrossMatrixColumn,
  type CrossMatrixRow
} from '@/utils/recipeDesigner/panoramaMatrix'
import type {
  CatalogTaxonomyPanoramaNode,
  CatalogTaxonomyPanoramaResult,
  CatalogTaxonomyPanoramaSeries,
  FediafDogScenario
} from '@/types/recipeDesigner'
import TaxonomyView from './TaxonomyView.vue'

type PanoramaSubView = 'BOARD' | 'MATRIX' | 'TREE'

defineProps<{
  designMode?: 'CATALOG' | 'ORDER'
  status?: string
}>()

const emit = defineEmits<{
  (e: 'sub-view-change', subView: PanoramaSubView): void
}>()

const router = useRouter()
const subView = ref<PanoramaSubView>('BOARD')
const loading = ref(false)
const creating = ref(false)
const openingSeries = ref(false)
const panorama = ref<CatalogTaxonomyPanoramaResult | null>(null)
const selectedByKind = ref<Record<string, string>>({})
const onlyBlank = ref(false)
const keyword = ref('')

const matrixRowKind = ref<'HEALTH_NEED' | 'SCENARIO' | 'SEASON'>('HEALTH_NEED')
const matrixHealthParentId = ref<string | undefined>(undefined)
const matrixProteinParentId = ref<string | undefined>(undefined)
const quickCreatePrompt = ref<{ rowName: string; colName: string } | null>(null)

const drawerVisible = ref(false)
const drawerTitle = ref('')
const drawerPublishedSeries = ref<CatalogTaxonomyPanoramaSeries[]>([])
const drawerDraftSeries = ref<CatalogTaxonomyPanoramaSeries[]>([])
const drawerSelection = ref<Record<string, string>>({})

watch(
  subView,
  (val, prev) => {
    emit('sub-view-change', val)
    quickCreatePrompt.value = null
    if (prev === 'TREE' && (val === 'BOARD' || val === 'MATRIX')) {
      void loadPanorama()
    }
  },
  { immediate: true }
)

watch([matrixRowKind, matrixHealthParentId, matrixProteinParentId], () => {
  quickCreatePrompt.value = null
})

function pruneStaleSelections(): void {
  const next: Record<string, string> = {}
  let changed = false
  for (const [kindCode, nodeId] of Object.entries(selectedByKind.value)) {
    if (nodeLookup.value.has(nodeId)) {
      next[kindCode] = nodeId
    } else {
      changed = true
    }
  }
  if (changed) {
    selectedByKind.value = next
    quickCreatePrompt.value = null
  }
}

async function loadPanorama(): Promise<void> {
  loading.value = true
  try {
    panorama.value = await recipeTaxonomyApi.getPanorama()
    pruneStaleSelections()
  } catch {
    panorama.value = null
  } finally {
    loading.value = false
  }
}

const nodeLookup = computed(() => {
  const map = new Map<
    string,
    { kindCode: string; kindName: string; node: CatalogTaxonomyPanoramaNode }
  >()
  for (const kind of panorama.value?.kinds ?? []) {
    for (const node of kind.nodes) {
      map.set(node.id, { kindCode: kind.code, kindName: kind.name, node })
    }
  }
  return map
})

const selectedEntries = computed(() => {
  return Object.entries(selectedByKind.value)
    .map(([kindCode, nodeId]) => {
      const hit = nodeLookup.value.get(nodeId)
      if (!hit) return null
      return {
        kindCode,
        kindName: hit.kindName,
        nodeId,
        nodeName: hit.node.name
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
})

const hasHealthNeedSelected = computed(() =>
  Boolean(selectedByKind.value.HEALTH_NEED)
)

function onSelectTile(kindCode: string, nodeId: string): void {
  quickCreatePrompt.value = null
  selectedByKind.value = toggleSelectionByKind(
    selectedByKind.value,
    kindCode,
    nodeId
  )
}

function removeSelectionKind(kindCode: string): void {
  quickCreatePrompt.value = null
  const next = { ...selectedByKind.value }
  delete next[kindCode]
  selectedByKind.value = next
}

function clearSelections(): void {
  selectedByKind.value = {}
  quickCreatePrompt.value = null
}

async function handleCreateWithTaxonomy(
  overrideSelection?: Record<string, string>
): Promise<void> {
  if (creating.value) return
  const targetSelection = overrideSelection ?? selectedByKind.value
  const nodeIds = Object.values(targetSelection).filter(
    (id) => Boolean(id) && nodeLookup.value.has(id)
  )
  const labels = nodeIds
    .map((id) => nodeLookup.value.get(id)?.node.name ?? '')
    .filter(Boolean)
  const name = buildInitialCatalogTempName(labels)

  creating.value = true
  try {
    const card = await recipeDesignerApi.createSeries({
      name,
      ...(nodeIds.length > 0 ? { taxonomyNodeIds: nodeIds } : {})
    })
    const targetDraftId =
      card?.initialDraftId || card?.stages?.find((s) => s.draftId)?.draftId
    if (targetDraftId) {
      await router.push(
        `/recipe-designer/series/${encodeURIComponent(card.id)}/drafts/${encodeURIComponent(targetDraftId)}?autoOpenAgent=1`
      )
    } else {
      ElMessage.success('食谱已创建，请在列表点开阶段进入设计')
      await loadPanorama()
    }
  } catch {
    // 拦截器提示
  } finally {
    creating.value = false
  }
}

function quickCreateFromTile(kindCode: string, nodeId: string): void {
  if (creating.value) return
  quickCreatePrompt.value = null
  const merged = { ...selectedByKind.value, [kindCode]: nodeId }
  selectedByKind.value = merged
  void handleCreateWithTaxonomy(merged)
}

const visibleKinds = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  return (panorama.value?.kinds ?? [])
    .map((kind) => {
      const parentById = new Map(
        kind.nodes.filter((n) => !n.isLeaf).map((n) => [n.id, n])
      )
      const leaves = kind.nodes.filter((n) => n.isLeaf)
      const filteredLeaves = leaves.filter((n) => {
        if (onlyBlank.value && n.publishedCount > 0) return false
        if (q) {
          const text = `${n.name} ${n.definition ?? ''}`.toLowerCase()
          if (!text.includes(q)) return false
        }
        return true
      })
      const grouped = new Map<
        string,
        { key: string; label: string; tiles: CatalogTaxonomyPanoramaNode[] }
      >()
      for (const leaf of filteredLeaves) {
        const parent = leaf.parentId ? parentById.get(leaf.parentId) : null
        const groupKey = parent ? parent.id : '__root__'
        const bucket = grouped.get(groupKey) ?? {
          key: groupKey,
          label: parent?.name ?? '',
          tiles: []
        }
        bucket.tiles.push(leaf)
        grouped.set(groupKey, bucket)
      }
      return {
        ...kind,
        groups: Array.from(grouped.values())
      }
    })
    .filter((k) => k.groups.length > 0)
})

const healthParentOptions = computed(() => {
  const kind = panorama.value?.kinds.find((k) => k.code === 'HEALTH_NEED')
  return (kind?.nodes ?? []).filter((n) => !n.isLeaf)
})

const proteinParentOptions = computed(() => {
  const kind = panorama.value?.kinds.find((k) => k.code === 'MAIN_PROTEIN')
  return (kind?.nodes ?? []).filter((n) => !n.isLeaf)
})

const matrixData = computed(() => {
  if (!panorama.value) {
    return { columns: [], rows: [] }
  }
  return buildCrossMatrix(panorama.value, {
    rowKindCode: matrixRowKind.value,
    healthParentId: matrixHealthParentId.value,
    proteinParentId: matrixProteinParentId.value,
    includeDailyRow: true
  })
})

function onMatrixCellClick(
  row: CrossMatrixRow,
  col: CrossMatrixColumn,
  cell: CrossMatrixCell | undefined
): void {
  const cellSelection: Record<string, string> = {
    MAIN_PROTEIN: col.id,
    [row.kindCode]: row.id
  }
  if (!cell || (cell.publishedCount === 0 && cell.draftCount === 0)) {
    selectedByKind.value = {
      ...selectedByKind.value,
      ...cellSelection
    }
    quickCreatePrompt.value = { rowName: row.name, colName: col.name }
    return
  }
  quickCreatePrompt.value = null
  drawerTitle.value = `${row.name} × ${col.name}`
  drawerPublishedSeries.value = cell.publishedSeries
  drawerDraftSeries.value = cell.draftSeries
  drawerSelection.value = cellSelection
  drawerVisible.value = true
}

function openNodeDrawer(kindCode: string, tile: CatalogTaxonomyPanoramaNode): void {
  const allSeries = panorama.value?.series ?? []
  const nodeSet = new Set([tile.id])
  const matched = allSeries.filter((s) => nodeSet.has(s.nodeIdsByKind?.[kindCode] ?? ''))
  drawerTitle.value = `${tile.name}`
  drawerPublishedSeries.value = matched.filter((s) => s.businessStatus === 'PUBLIC')
  drawerDraftSeries.value = matched.filter((s) => s.businessStatus === 'DRAFT')
  drawerSelection.value = { [kindCode]: tile.id }
  drawerVisible.value = true
}

async function createFromDrawer(): Promise<void> {
  if (creating.value) return
  const merged = { ...selectedByKind.value, ...drawerSelection.value }
  selectedByKind.value = merged
  drawerVisible.value = false
  await handleCreateWithTaxonomy(merged)
}

const STAGE_CODE_TO_SCENARIO: Record<string, FediafDogScenario> = {
  HIGH_ACTIVITY_ADULT: 'ADULT_MER_110',
  LOW_ACTIVITY_ADULT_OR_SENIOR: 'ADULT_MER_95',
  PUPPY_14_WEEKS_PLUS: 'LATE_GROWTH',
  PUPPY_UNDER_14_WEEKS: 'EARLY_GROWTH_REPRODUCTION',
  REPRODUCTION: 'REPRODUCTION'
}

async function openSeriesInEditor(seriesId: string): Promise<void> {
  if (openingSeries.value) return
  openingSeries.value = true
  try {
    const readiness = await recipeDesignerApi.getSeriesReleaseReadiness(seriesId)
    const stages = Array.isArray(readiness?.stages) ? readiness.stages : []
    const preferredOrder = [
      'HIGH_ACTIVITY_ADULT',
      'PUPPY_14_WEEKS_PLUS',
      'LOW_ACTIVITY_ADULT_OR_SENIOR',
      'REPRODUCTION',
      'PUPPY_UNDER_14_WEEKS'
    ]
    const stageSort = (a: { stageCode: string }, b: { stageCode: string }) =>
      (preferredOrder.indexOf(a.stageCode) === -1
        ? 99
        : preferredOrder.indexOf(a.stageCode)) -
      (preferredOrder.indexOf(b.stageCode) === -1
        ? 99
        : preferredOrder.indexOf(b.stageCode))
    const withDraft = stages
      .filter((s) => Boolean(s.designDraftId))
      .sort(stageSort)
    let draftId = withDraft[0]?.designDraftId ?? ''
    if (!draftId) {
      const nonEmptyStages = stages
        .filter((s) => s.status && s.status !== 'EMPTY')
        .sort(stageSort)
      const fallbackStageCode = nonEmptyStages[0]?.stageCode ?? 'HIGH_ACTIVITY_ADULT'
      const scenario = STAGE_CODE_TO_SCENARIO[fallbackStageCode] ?? 'ADULT_MER_110'
      const created = await recipeDesignerApi.createSeriesStageDraft(seriesId, {
        scenario
      })
      draftId = created?.id ?? ''
    }
    if (draftId) {
      drawerVisible.value = false
      await router.push(
        `/recipe-designer/series/${encodeURIComponent(seriesId)}/drafts/${encodeURIComponent(draftId)}`
      )
    } else {
      ElMessage.warning('未能定位该系列的可编辑草稿')
    }
  } catch {
    // 拦截器提示
  } finally {
    openingSeries.value = false
  }
}

onMounted(() => {
  void loadPanorama()
})
</script>

<style scoped>
.catalog-panorama-view {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.panorama-top-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.coverage-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.coverage-pill {
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 999px;
  background: #f0f9eb;
  color: #529b2e;
  border: 1px solid #d1edc4;
}

.coverage-pill.warning {
  background: #fdf6ec;
  color: #b88230;
  border-color: #f3d19e;
}

.coverage-pill.muted {
  background: #f4f4f5;
  color: #606266;
  border-color: #e4e7ed;
}

.selection-basket {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
}

.basket-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.basket-label {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.basket-placeholder {
  font-size: 12px;
  color: #909399;
}

.basket-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.quick-create-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 8px 14px;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 6px;
  font-size: 13px;
  color: #9a3412;
}

.board-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.board-search {
  width: 240px;
}

.kind-block {
  margin-bottom: 16px;
}

.kind-block-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 8px;
}

.kind-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.kind-stat {
  font-size: 12px;
  color: #909399;
}

.group-row {
  margin-bottom: 10px;
}

.group-label {
  font-size: 12px;
  color: #606266;
  margin-bottom: 6px;
}

.tile-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
  gap: 10px;
}

.panorama-tile {
  position: relative;
  border: 1px solid #dcdfe6;
  border-radius: 8px;
  padding: 10px 12px;
  background: #fff;
  cursor: pointer;
  transition: all 0.15s ease;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.panorama-tile.is-blank {
  border-style: dashed;
  border-color: #f59e0b;
  background: #fffbeb;
}

.panorama-tile.is-selected {
  border-color: #409eff;
  border-style: solid;
  box-shadow: 0 0 0 2px rgba(64, 158, 255, 0.2);
}

.tile-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 6px;
}

.tile-name {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.tile-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: flex-end;
}

.tile-count-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
}

.tile-count-badge.public {
  background: #ecf5ff;
  color: #409eff;
}

.tile-count-badge.blank {
  background: #fef3c7;
  color: #b45309;
}

.tile-count-badge.draft {
  background: #f4f4f5;
  color: #606266;
}

.tile-def {
  font-size: 11px;
  color: #909399;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.tile-actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
  margin-top: auto;
}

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

.cell-pub-num {
  font-weight: 700;
  color: #16a34a;
  font-size: 14px;
}

.cell-blank-plus {
  color: #d97706;
  font-weight: 600;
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

.drawer-section {
  margin-bottom: 18px;
}

.drawer-section-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 8px;
}

.drawer-empty {
  font-size: 12px;
  color: #909399;
  padding: 8px 0;
}

.drawer-series-card {
  border: 1px solid #dcdfe6;
  border-radius: 6px;
  padding: 8px 10px;
  margin-bottom: 8px;
  cursor: pointer;
}

.drawer-series-card:hover {
  border-color: #409eff;
}

.drawer-series-card.draft {
  background: #fafafa;
}

.drawer-series-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.drawer-series-name {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.drawer-series-meta {
  font-size: 12px;
  color: #606266;
  margin-top: 4px;
}
</style>
