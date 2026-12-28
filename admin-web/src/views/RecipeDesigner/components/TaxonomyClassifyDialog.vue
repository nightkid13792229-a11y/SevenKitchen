<template>
  <el-dialog
    :model-value="modelValue"
    :title="dialogTitle"
    :width="viewMode === 'MATRIX' ? '92vw' : '560px'"
    :top="viewMode === 'MATRIX' ? '4vh' : '12vh'"
    append-to-body
    class="taxonomy-classify-dialog"
    :class="{ 'taxonomy-classify-dialog--matrix': viewMode === 'MATRIX' }"
    @update:model-value="(value: boolean) => emit('update:modelValue', value)"
  >
    <div class="classify-topbar">
      <el-radio-group v-model="viewMode" size="small" data-testid="classify-view-toggle">
        <el-radio-button value="MATRIX">交叉矩阵</el-radio-button>
        <el-radio-button value="LIST">列表勾选</el-radio-button>
      </el-radio-group>
      <span class="classify-hint">
        {{
          viewMode === 'MATRIX'
            ? '点击矩阵格子可同时选定「需求/场景/季节 + 主蛋白」；点击表头可单选单一维度。'
            : '每个分类最多选一个节点，不同分类可以同时选；留空也允许。'
        }}
      </span>
    </div>

    <div class="selected-bar" data-testid="classify-selected-bar">
      <span class="selected-bar__label">当前已选：</span>
      <span v-if="selectedEntries.length === 0" class="selected-bar__empty">
        暂未勾选分类（可点下方矩阵格子或切换列表选择）
      </span>
      <el-tag
        v-for="entry in selectedEntries"
        :key="entry.kindId"
        size="small"
        closable
        @close="selectNode(entry.kindId, null)"
      >
        {{ entry.kindName }}：{{ entry.nodePath }}
      </el-tag>
      <el-tag
        v-if="hasHealthNeedSelected"
        size="small"
        type="warning"
        effect="light"
      >
        含特殊营养约束
      </el-tag>
      <el-button
        v-if="selectedEntries.length > 0"
        size="small"
        text
        class="selected-bar__clear"
        @click="clearAllSelections"
      >
        清空
      </el-button>
    </div>

    <div v-loading="saving" class="classify-body" :class="{ 'is-matrix': viewMode === 'MATRIX' }">
      <TaxonomyCrossMatrix
        v-if="viewMode === 'MATRIX'"
        :panorama="panorama"
        :loading="loadingPanorama"
        :selected-by-kind="selectedByKindCode"
        :selectable-headers="true"
        default-row-kind="ALL"
        max-height="calc(88vh - 235px)"
        @cell-click="onMatrixCellClick"
        @row-click="onMatrixRowClick"
        @col-click="onMatrixColClick"
      />

      <template v-else>
        <div v-for="kind in kinds" :key="kind.id" class="kind-block">
          <div class="kind-title">
            {{ kind.name }}
            <span class="kind-tip">
              {{ kind.code === 'MAIN_PROTEIN' ? '单选 · 只到物种' : '单选 · 可空' }}
            </span>
          </div>

          <div class="option-list">
            <label
              v-for="option in leafOptions(kind)"
              :key="option.id"
              class="option"
              :class="{ selected: selection[kind.id] === option.id }"
            >
              <el-radio
                :model-value="selection[kind.id] ?? ''"
                :value="option.id"
                @change="() => selectNode(kind.id, option.id)"
              >
                <span class="option-name">{{ option.path }}</span>
                <span class="option-definition">{{ option.definition }}</span>
              </el-radio>
            </label>
            <div v-if="leafOptions(kind).length === 0" class="option-empty">
              这个分类下还没有可用的叶子节点
            </div>
          </div>

          <el-button
            v-if="selection[kind.id]"
            class="clear-btn"
            size="small"
            text
            @click="selectNode(kind.id, null)"
          >
            清空这个分类
          </el-button>
        </div>
      </template>
    </div>

    <template #footer>
      <span class="footer-note">{{ footerNoteText }}</span>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存归类</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { recipeTaxonomyApi } from '@/api/recipeTaxonomy'
import type {
  CrossMatrixColumn,
  CrossMatrixRow
} from '@/utils/recipeDesigner/panoramaMatrix'
import type {
  CatalogTaxonomyPanoramaResult,
  TaxonomyKindView,
  TaxonomyNodeView
} from '@/types/recipeDesigner'
import TaxonomyCrossMatrix from './TaxonomyCrossMatrix.vue'

interface LeafOption {
  id: string
  path: string
  definition: string
}

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    seriesIds: string[]
    seriesName?: string
    kinds: TaxonomyKindView[]
    initialNodeIds: string[]
    footerNote?: string
    successMessage?: string
    defaultView?: 'MATRIX' | 'LIST'
  }>(),
  {
    defaultView: 'MATRIX'
  }
)

const footerNoteText = computed(
  () => props.footerNote ?? '先存发布草稿，点「发布这一版」后才影响顾客筛选'
)

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void
  (event: 'saved'): void
}>()

const saving = ref(false)
const viewMode = ref<'MATRIX' | 'LIST'>(props.defaultView)
const panorama = ref<CatalogTaxonomyPanoramaResult | null>(null)
const loadingPanorama = ref(false)
/** categoryId → nodeId（null 表示这个分类不归） */
const selection = ref<Record<string, string | null>>({})

const dialogTitle = computed(() =>
  props.seriesIds.length > 1
    ? `批量归类 · 已选 ${props.seriesIds.length} 道`
    : `归类 · ${props.seriesName ?? ''}`
)

const kindIdByCode = computed(() => {
  const map = new Map<string, string>()
  for (const kind of props.kinds) {
    map.set(kind.code, kind.id)
  }
  for (const kind of panorama.value?.kinds ?? []) {
    if (!map.has(kind.code)) {
      map.set(kind.code, kind.id)
    }
  }
  return map
})

const kindCodeById = computed(() => {
  const map = new Map<string, { code: string; name: string }>()
  for (const kind of props.kinds) {
    map.set(kind.id, { code: kind.code, name: kind.name })
  }
  for (const kind of panorama.value?.kinds ?? []) {
    if (!map.has(kind.id)) {
      map.set(kind.id, { code: kind.code, name: kind.name })
    }
  }
  return map
})

const nodePathById = computed(() => {
  const map = new Map<string, string>()
  for (const kind of props.kinds) {
    for (const opt of leafOptions(kind)) {
      map.set(opt.id, opt.path)
    }
  }
  for (const kind of panorama.value?.kinds ?? []) {
    const parentNameMap = new Map(kind.nodes.map((n) => [n.id, n.name]))
    for (const node of kind.nodes) {
      if (!map.has(node.id)) {
        const parentName = node.parentId ? parentNameMap.get(node.parentId) : null
        map.set(node.id, parentName ? `${parentName} › ${node.name}` : node.name)
      }
    }
  }
  return map
})

const selectedByKindCode = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const [kindId, nodeId] of Object.entries(selection.value)) {
    if (!nodeId) continue
    const meta = kindCodeById.value.get(kindId)
    if (meta?.code) {
      map[meta.code] = nodeId
    }
  }
  return map
})

const selectedEntries = computed(() => {
  const entries: Array<{ kindId: string; kindCode: string; kindName: string; nodeId: string; nodePath: string }> = []
  for (const [kindId, nodeId] of Object.entries(selection.value)) {
    if (!nodeId) continue
    const meta = kindCodeById.value.get(kindId)
    entries.push({
      kindId,
      kindCode: meta?.code ?? '',
      kindName: meta?.name ?? '分类',
      nodeId,
      nodePath: nodePathById.value.get(nodeId) ?? nodeId
    })
  }
  return entries
})

const hasHealthNeedSelected = computed(() =>
  Boolean(selectedByKindCode.value.HEALTH_NEED)
)

function collectLeaves(
  nodes: TaxonomyNodeView[],
  parentPath: string[] = []
): LeafOption[] {
  return nodes
    .filter((node) => node.status !== 'DISABLED')
    .flatMap((node) => {
      const path = [...parentPath, node.name]
      if (node.children.length > 0) {
        return collectLeaves(node.children, path)
      }
      return [{ id: node.id, path: path.join(' › '), definition: node.definition }]
    })
}

function leafOptions(kind: TaxonomyKindView): LeafOption[] {
  return collectLeaves(kind.nodes)
}

function resetSelection() {
  const next: Record<string, string | null> = {}
  for (const kind of props.kinds) {
    const hit = kind.nodes
      .flatMap(function flat(node): TaxonomyNodeView[] {
        return [node, ...node.children.flatMap(flat)]
      })
      .find((node) => props.initialNodeIds.includes(node.id))
    next[kind.id] = hit?.id ?? null
  }
  selection.value = next
}

async function loadPanorama() {
  if (typeof recipeTaxonomyApi.getPanorama !== 'function') {
    viewMode.value = 'LIST'
    return
  }
  loadingPanorama.value = true
  try {
    const res = await recipeTaxonomyApi.getPanorama()
    panorama.value = res
    if (!res?.kinds?.length) {
      viewMode.value = 'LIST'
    }
  } catch {
    panorama.value = null
    viewMode.value = 'LIST'
  } finally {
    loadingPanorama.value = false
  }
}

watch(
  () => [props.modelValue, props.seriesIds.join(','), props.initialNodeIds.join(',')],
  () => {
    if (props.modelValue) {
      resetSelection()
      viewMode.value = props.defaultView
      if (props.defaultView === 'MATRIX') {
        void loadPanorama()
      }
    }
  },
  { immediate: true }
)

watch(viewMode, (mode) => {
  if (mode === 'MATRIX' && props.modelValue && !panorama.value && !loadingPanorama.value) {
    void loadPanorama()
  }
})

function selectNode(kindId: string, nodeId: string | null) {
  selection.value = { ...selection.value, [kindId]: nodeId }
}

function clearAllSelections() {
  const next: Record<string, string | null> = {}
  for (const key of Object.keys(selection.value)) {
    next[key] = null
  }
  selection.value = next
}

function onMatrixCellClick(row: CrossMatrixRow, col: CrossMatrixColumn) {
  const next = { ...selection.value }
  const rowKindId = kindIdByCode.value.get(row.kindCode)
  const colKindId = kindIdByCode.value.get('MAIN_PROTEIN')
  const alreadySelected =
    Boolean(rowKindId && next[rowKindId] === row.id) &&
    Boolean(colKindId && next[colKindId] === col.id)

  if (alreadySelected) {
    if (rowKindId) next[rowKindId] = null
  } else {
    if (rowKindId) next[rowKindId] = row.id
    if (colKindId) next[colKindId] = col.id
  }
  selection.value = next
}

function onMatrixRowClick(row: CrossMatrixRow) {
  const rowKindId = kindIdByCode.value.get(row.kindCode)
  if (!rowKindId) return
  const nextVal = selection.value[rowKindId] === row.id ? null : row.id
  selectNode(rowKindId, nextVal)
}

function onMatrixColClick(col: CrossMatrixColumn) {
  const colKindId = kindIdByCode.value.get('MAIN_PROTEIN')
  if (!colKindId) return
  const nextVal = selection.value[colKindId] === col.id ? null : col.id
  selectNode(colKindId, nextVal)
}

async function save() {
  const nodeIds = Object.values(selection.value).filter(
    (value): value is string => Boolean(value)
  )

  saving.value = true
  try {
    if (props.seriesIds.length === 1) {
      await recipeTaxonomyApi.replaceLinks(props.seriesIds[0]!, nodeIds)
    } else {
      await recipeTaxonomyApi.batchLinks(props.seriesIds, nodeIds)
    }
    ElMessage.success(props.successMessage ?? '归类已存进发布草稿，发布后生效')
    emit('saved')
    emit('update:modelValue', false)
  } catch (error: any) {
    ElMessage.error(error?.message || '保存失败')
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.classify-topbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 10px;
}
.classify-hint {
  font-size: 12px;
  color: #909399;
}
.selected-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 6px;
  background: #f5f7fa;
  border: 1px solid #e4e7ed;
  margin-bottom: 12px;
  min-height: 36px;
}
.selected-bar__label {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
}
.selected-bar__empty {
  font-size: 12px;
  color: #909399;
}
.selected-bar__clear {
  margin-left: auto;
  color: #909399;
}
.classify-body {
  max-height: 460px;
  overflow-y: auto;
}
.classify-body.is-matrix {
  max-height: none;
  overflow: visible;
}
.kind-block {
  padding: 10px 0;
  border-bottom: 1px dashed #ebeef5;
}
.kind-block:last-child {
  border-bottom: none;
}
.kind-title {
  font-weight: 600;
  font-size: 13px;
  color: #303133;
  margin-bottom: 4px;
}
.kind-tip {
  font-weight: 400;
  font-size: 11px;
  color: #a8b0bb;
  margin-left: 6px;
}
.option {
  display: block;
  padding: 4px 6px;
  border-radius: 4px;
  cursor: pointer;
}
.option.selected {
  background: #f2f8ff;
}
.option :deep(.el-radio) {
  height: auto;
  align-items: flex-start;
  margin-right: 0;
}
.option :deep(.el-radio__label) {
  white-space: normal;
  line-height: 1.5;
}
.option-name {
  display: block;
  font-size: 12.5px;
  color: #303133;
}
.option-definition {
  display: block;
  font-size: 11px;
  color: #a0aab5;
}
.option-empty {
  font-size: 12px;
  color: #c0c4cc;
  padding: 4px 6px;
}
.clear-btn {
  margin-left: 6px;
  color: #909399;
}
.footer-note {
  float: left;
  font-size: 11px;
  color: #a8b0bb;
  line-height: 32px;
}
</style>

<style>
.taxonomy-classify-dialog--matrix {
  max-width: 1680px;
}
</style>
