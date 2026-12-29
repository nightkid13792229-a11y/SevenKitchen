<template>
  <el-popover
    v-model:visible="open"
    placement="bottom-end"
    :width="372"
    trigger="click"
    popper-class="editor-layout-popper"
  >
    <template #reference>
      <el-button
        size="small"
        class="layout-trigger-btn"
        :class="{ 'is-open': open, 'is-customized': config.customized }"
        data-testid="editor-layout-btn"
        :title="`当前自动适配：${tierMeta.label}（${tierMeta.rangeText}），点击自定义板块`"
      >
        <el-icon><Grid /></el-icon>
        <span>布局</span>
        <span class="layout-trigger-count">{{ visibleCount }}/5</span>
      </el-button>
    </template>

    <div class="layout-panel" data-testid="editor-layout-panel">
      <div class="layout-panel__head">
        <div class="layout-panel__title-row">
          <span class="layout-panel__title">自定义工作区布局</span>
          <el-tag size="small" type="primary" effect="light" data-testid="layout-tier-tag">
            {{ tierMeta.label }}
          </el-tag>
        </div>
        <div class="layout-panel__hint">
          当前修改仅保存在此屏幕档位（{{ tierMeta.rangeText }}），换显示器互不干扰
        </div>
      </div>

      <div class="layout-panel__section">
        <div class="layout-panel__label">一键套用预设到当前档位</div>
        <div class="layout-presets">
          <el-button
            size="small"
            data-testid="layout-preset-wide"
            @click="emit('apply-preset', 'wide')"
          >5栏全展</el-button>
          <el-button
            size="small"
            data-testid="layout-preset-laptop"
            @click="emit('apply-preset', 'laptop')"
          >4栏并排</el-button>
          <el-button
            size="small"
            data-testid="layout-preset-compact"
            @click="emit('apply-preset', 'compact')"
          >3栏+标签</el-button>
        </div>
      </div>

      <div class="layout-panel__section">
        <div class="layout-panel__label-row">
          <span class="layout-panel__label">板块显示与左右顺序（可拖动排序）</span>
          <span class="layout-panel__sub-hint">从左 → 右</span>
        </div>
        <div class="layout-pane-list">
          <div
            v-for="(paneId, index) in config.order"
            :key="paneId"
            class="layout-pane-row"
            :class="{
              'is-dragging': draggedPaneId === paneId,
              'is-drop-target': dropTargetPaneId === paneId && draggedPaneId !== paneId
            }"
            draggable="true"
            :data-testid="`layout-pane-row-${paneId}`"
            @dragstart="onDragStart(paneId)"
            @dragend="onDragEnd"
            @dragover.prevent="onDragOver(paneId)"
            @dragleave="onDragLeave(paneId)"
            @drop.prevent="onDrop(paneId)"
          >
            <div class="layout-pane-row__left">
              <span class="layout-drag-handle" title="拖动调整左右顺序">⋮⋮</span>
              <el-checkbox
                :model-value="config.visible[paneId]"
                :disabled="paneId === 'items'"
                :data-testid="`layout-toggle-${paneId}`"
                @change="(val: string | number | boolean) => emit('toggle-visible', paneId, Boolean(val))"
              >
                <span class="layout-pane-name">{{ paneLabel(paneId) }}</span>
              </el-checkbox>
              <span v-if="paneId === 'items'" class="layout-pill is-core">核心区</span>
              <span
                v-else-if="config.visible[paneId] && config.collapsed[paneId]"
                class="layout-pill is-collapsed"
              >已收起</span>
            </div>

            <div class="layout-pane-row__ops">
              <el-button
                size="small"
                text
                :disabled="index === 0"
                :data-testid="`layout-move-left-${paneId}`"
                title="向左移"
                @click="emit('move-pane', paneId, -1)"
              >←</el-button>
              <el-button
                size="small"
                text
                :disabled="index === config.order.length - 1"
                :data-testid="`layout-move-right-${paneId}`"
                title="向右移"
                @click="emit('move-pane', paneId, 1)"
              >→</el-button>
            </div>
          </div>
        </div>
      </div>

      <div class="layout-panel__box">
        <div class="layout-panel__box-title">「关键比例与宏量」内部显示项</div>
        <div class="layout-panel__checks">
          <el-checkbox
            :model-value="config.showGauge"
            data-testid="layout-toggle-gauge"
            @change="(val: string | number | boolean) => emit('toggle-sub-item', 'gauge', Boolean(val))"
          >关键比例仪表盘</el-checkbox>
          <el-checkbox
            :model-value="config.showMacro"
            data-testid="layout-toggle-macro"
            @change="(val: string | number | boolean) => emit('toggle-sub-item', 'macro', Boolean(val))"
          >宏量构成表</el-checkbox>
        </div>
      </div>

      <div class="layout-panel__box layout-panel__box--inline">
        <div class="layout-panel__box-meta">
          <div class="layout-panel__box-title">右侧辅助栏合并为标签页</div>
          <div class="layout-panel__box-desc">
            把「比例与宏量」和「{{ isOrderDesign ? '爱犬信息' : '系列与定位' }}」合为标签切换，省出一栏宽度
          </div>
        </div>
        <el-switch
          :model-value="config.dockAuxiliaryTabs"
          size="small"
          data-testid="layout-toggle-dock"
          @change="(val: string | number | boolean) => emit('toggle-dock-tabs', Boolean(val))"
        />
      </div>

      <div class="layout-panel__foot">
        <el-button
          size="small"
          link
          type="warning"
          data-testid="layout-reset-tier-btn"
          @click="emit('reset-tier')"
        >恢复当前档位默认推荐</el-button>
        <el-button size="small" type="primary" @click="open = false">完成</el-button>
      </div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Grid } from '@element-plus/icons-vue'
import {
  SCREEN_TIER_META,
  type EditorPaneId,
  type LayoutPresetKey,
  type LayoutScreenTier,
  type TierLayoutConfig
} from '@/utils/recipeDesigner/editorLayout'

const props = defineProps<{
  tier: LayoutScreenTier
  config: TierLayoutConfig
  isOrderDesign: boolean
}>()

const emit = defineEmits<{
  (e: 'toggle-visible', paneId: EditorPaneId, visible: boolean): void
  (e: 'move-pane', paneId: EditorPaneId, direction: -1 | 1): void
  (e: 'reorder-pane', draggedId: EditorPaneId, targetId: EditorPaneId): void
  (e: 'toggle-sub-item', subKey: 'gauge' | 'macro', visible: boolean): void
  (e: 'toggle-dock-tabs', enabled: boolean): void
  (e: 'apply-preset', preset: LayoutPresetKey): void
  (e: 'reset-tier'): void
}>()

const open = ref(false)
const draggedPaneId = ref<EditorPaneId | null>(null)
const dropTargetPaneId = ref<EditorPaneId | null>(null)

const tierMeta = computed(() => SCREEN_TIER_META[props.tier])

const visibleCount = computed(
  () => Object.values(props.config.visible).filter(Boolean).length
)

function paneLabel(paneId: EditorPaneId): string {
  switch (paneId) {
    case 'library':
      return '原料库'
    case 'items':
      return '配方明细'
    case 'dashboard':
      return '关键比例与宏量'
    case 'assessment':
      return '营养评估'
    case 'insight':
      return props.isOrderDesign ? '爱犬信息' : '系列与定位'
  }
}

function onDragStart(paneId: EditorPaneId) {
  draggedPaneId.value = paneId
}

function onDragOver(paneId: EditorPaneId) {
  if (draggedPaneId.value && draggedPaneId.value !== paneId) {
    dropTargetPaneId.value = paneId
  }
}

function onDragLeave(paneId: EditorPaneId) {
  if (dropTargetPaneId.value === paneId) {
    dropTargetPaneId.value = null
  }
}

function onDrop(targetId: EditorPaneId) {
  const dragged = draggedPaneId.value
  draggedPaneId.value = null
  dropTargetPaneId.value = null
  if (!dragged || dragged === targetId) return
  emit('reorder-pane', dragged, targetId)
}

function onDragEnd() {
  draggedPaneId.value = null
  dropTargetPaneId.value = null
}
</script>

<style scoped>
.layout-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-color: #d9ecff;
  background: #f5faff;
  color: #409eff;
}
.layout-trigger-btn:hover,
.layout-trigger-btn.is-open {
  border-color: #409eff;
  background: #ecf5ff;
  color: #337ecc;
}
.layout-trigger-btn.is-customized {
  border-color: #79bbff;
  font-weight: 600;
}
.layout-trigger-count {
  font-size: 11px;
  opacity: 0.85;
  margin-left: 1px;
}

.layout-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.layout-panel__head {
  padding-bottom: 10px;
  border-bottom: 1px solid #ebeef5;
}
.layout-panel__title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.layout-panel__title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}
.layout-panel__hint {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
}

.layout-panel__section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.layout-panel__label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.layout-panel__label {
  font-size: 12px;
  font-weight: 500;
  color: #606266;
}
.layout-panel__sub-hint {
  font-size: 11px;
  color: #909399;
}

.layout-presets {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.layout-presets :deep(.el-button + .el-button) {
  margin-left: 0;
}

.layout-pane-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.layout-pane-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  background: #fafafa;
  transition: border-color 0.15s, background-color 0.15s;
}
.layout-pane-row:hover {
  border-color: #c6e2ff;
  background: #f5faff;
}
.layout-pane-row.is-dragging {
  opacity: 0.45;
  border-style: dashed;
  border-color: #409eff;
}
.layout-pane-row.is-drop-target {
  border-color: #409eff;
  box-shadow: 0 0 0 2px rgba(64, 158, 255, 0.18);
}
.layout-pane-row__left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.layout-drag-handle {
  color: #c0c4cc;
  cursor: grab;
  user-select: none;
  font-size: 12px;
  line-height: 1;
}
.layout-pane-name {
  font-size: 12px;
  color: #303133;
}
.layout-pill {
  font-size: 11px;
  padding: 0 5px;
  border-radius: 4px;
  line-height: 18px;
  white-space: nowrap;
}
.layout-pill.is-core {
  background: #f0f2f5;
  color: #909399;
}
.layout-pill.is-collapsed {
  background: #fdf6ec;
  color: #e6a23c;
}
.layout-pane-row__ops {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.layout-pane-row__ops :deep(.el-button) {
  padding: 2px 5px;
  min-height: 22px;
}
.layout-pane-row__ops :deep(.el-button + .el-button) {
  margin-left: 0;
}

.layout-panel__box {
  padding: 8px 10px;
  border-radius: 6px;
  background: #f5f7fa;
  border: 1px solid #ebeef5;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.layout-panel__box--inline {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.layout-panel__box-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.layout-panel__box-title {
  font-size: 12px;
  font-weight: 500;
  color: #303133;
}
.layout-panel__box-desc {
  font-size: 11px;
  color: #909399;
  line-height: 1.4;
}
.layout-panel__checks {
  display: flex;
  align-items: center;
  gap: 16px;
}

.layout-panel__foot {
  padding-top: 8px;
  border-top: 1px solid #ebeef5;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>
