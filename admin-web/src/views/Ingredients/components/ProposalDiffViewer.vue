<template>
  <div class="proposal-diff-viewer">
    <el-empty
      v-if="!diff || diff.length === 0"
      description="暂无可展示的字段变更"
      :image-size="60"
    />

    <template v-else>
      <!-- 1. 基础信息与属性变更 -->
      <div v-if="scalarAndPropertyRows.length > 0" class="diff-section">
        <div class="diff-section-header">
          <span class="diff-section-title">基础信息与说明变更</span>
          <el-tag size="small" type="info" effect="plain">
            {{ scalarAndPropertyRows.length }} 项
          </el-tag>
        </div>

        <div class="scalar-list">
          <div
            v-for="item in scalarAndPropertyRows"
            :key="item.field"
            class="scalar-row"
            :class="{ 'is-create': action === 'CREATE' }"
          >
            <div class="scalar-label">
              <span>{{ formatDiffFieldLabel(item) }}</span>
            </div>

            <template v-if="action === 'UPDATE'">
              <div class="scalar-before">
                <span class="scalar-side-tag is-before">改前</span>
                <span class="scalar-text is-before">
                  {{ formatScalarOrPropertyValue(item.field, item.before) }}
                </span>
              </div>
              <div class="scalar-arrow">→</div>
              <div class="scalar-after">
                <span class="scalar-side-tag is-after">改后</span>
                <span class="scalar-text is-after">
                  {{ formatScalarOrPropertyValue(item.field, item.after) }}
                </span>
              </div>
            </template>

            <template v-else>
              <div class="scalar-after is-single">
                <span class="scalar-text is-after">
                  {{ formatScalarOrPropertyValue(item.field, item.after) }}
                </span>
              </div>
            </template>
          </div>
        </div>
      </div>

      <!-- 2. 过敏原与原料标签变更 -->
      <div v-if="tagOpsDiffs.length > 0" class="diff-section">
        <div class="diff-section-header">
          <span class="diff-section-title">标签与过敏原变更</span>
        </div>

        <div class="tag-ops-list">
          <div v-for="entry in tagOpsDiffs" :key="entry.field" class="tag-ops-card">
            <div class="tag-ops-title">{{ entry.title }}</div>
            <div class="tag-ops-content">
              <div v-if="action === 'UPDATE'" class="tag-ops-side">
                <span class="tag-ops-side-label">改前：</span>
                <template v-if="entry.summary.beforeLabels.length > 0">
                  <el-tag
                    v-for="lbl in entry.summary.beforeLabels"
                    :key="`b-${lbl}`"
                    size="small"
                    type="info"
                    effect="plain"
                  >
                    {{ lbl }}
                  </el-tag>
                </template>
                <span v-else class="muted-empty">无</span>
              </div>

              <div class="tag-ops-side">
                <span class="tag-ops-side-label">
                  {{ action === 'UPDATE' ? '变更后：' : '拟设置：' }}
                </span>
                <template v-if="entry.summary.addedLabels.length > 0">
                  <el-tag
                    v-for="lbl in entry.summary.addedLabels"
                    :key="`add-${lbl}`"
                    size="small"
                    type="success"
                    effect="light"
                  >
                    + 新增「{{ lbl }}」
                  </el-tag>
                </template>
                <template v-if="entry.summary.removedLabels.length > 0">
                  <el-tag
                    v-for="lbl in entry.summary.removedLabels"
                    :key="`rem-${lbl}`"
                    size="small"
                    type="danger"
                    effect="light"
                    class="tag-removed"
                  >
                    - 移除「{{ lbl }}」
                  </el-tag>
                </template>
                <template
                  v-if="
                    entry.summary.addedLabels.length === 0 &&
                    entry.summary.removedLabels.length === 0 &&
                    entry.summary.finalLabels.length > 0
                  "
                >
                  <el-tag
                    v-for="lbl in entry.summary.finalLabels"
                    :key="`fin-${lbl}`"
                    size="small"
                    type="success"
                    effect="plain"
                  >
                    {{ lbl }}
                  </el-tag>
                </template>
                <span
                  v-if="
                    entry.summary.addedLabels.length === 0 &&
                    entry.summary.removedLabels.length === 0 &&
                    entry.summary.finalLabels.length === 0
                  "
                  class="muted-empty"
                >
                  无
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 3. 营养档案可视化对比 -->
      <div v-if="nutritionDiffResult" class="diff-section">
        <div class="diff-section-header">
          <div class="diff-section-title-group">
            <span class="diff-section-title">营养档案对比</span>
            <span class="muted-hint">每 100g / 每基准单位</span>
          </div>
          <div class="nutrition-controls">
            <el-radio-group v-model="nutritionViewMode" size="small">
              <el-radio-button value="changed">
                仅看有变动（{{ totalChangedNutrients }}）
              </el-radio-button>
              <el-radio-button value="all">查看全部指标</el-radio-button>
            </el-radio-group>
          </div>
        </div>

        <div
          v-for="(card, idx) in nutritionDiffResult.cards"
          :key="card.key || idx"
          class="nutrition-card"
        >
          <!-- 档案头部信息 -->
          <div class="nutrition-card-head">
            <div class="nutrition-card-title-row">
              <el-tag size="small" type="primary" effect="plain">
                {{ card.stateLabel }}
              </el-tag>
              <el-tag v-if="card.isPrimary" size="small" type="success" effect="light">
                主档案
              </el-tag>
              <el-tag v-if="card.dataSource" size="small" type="info" effect="plain">
                来源：{{ card.dataSource }}
              </el-tag>
              <span class="nutrition-name-change">
                <template v-if="card.beforeName && card.beforeName !== card.afterName">
                  <span class="name-before">{{ card.beforeName }}</span>
                  <span class="name-arrow">→</span>
                  <span class="name-after">{{ card.afterName }}</span>
                </template>
                <template v-else>
                  <span class="name-after">{{ card.afterName }}</span>
                </template>
              </span>
            </div>
            <div class="nutrition-card-stats">
              <span v-if="card.hasBefore">
                共 <strong>{{ card.changedCount }}</strong> 项指标调整
                <template v-if="card.majorChangedCount > 0">
                  （其中 <strong class="major-num">{{ card.majorChangedCount }}</strong> 项大幅变化）
                </template>
              </span>
              <span v-else>
                共录入 <strong>{{ card.populatedCount }}</strong> 项营养指标
              </span>
            </div>
          </div>

          <!-- 校准说明 -->
          <div v-if="card.calibrationNote || card.notes" class="nutrition-note-bar">
            <span class="note-badge">口径说明</span>
            <span>{{ card.calibrationNote || card.notes }}</span>
          </div>

          <!-- 核心变化速览胶囊 -->
          <div v-if="card.highlights.length > 0" class="highlights-box">
            <div class="highlights-title">
              {{ card.hasBefore ? '重点指标变化速览' : '核心营养指标速览' }}
            </div>
            <div class="highlights-grid">
              <div
                v-for="hl in card.highlights"
                :key="hl.key"
                class="highlight-pill"
                :class="{
                  'is-major': hl.isMajorChange,
                  'is-up': hl.direction === 'up' || hl.direction === 'added',
                  'is-down': hl.direction === 'down' || hl.direction === 'removed',
                }"
              >
                <div class="hl-top">
                  <span class="hl-label">{{ hl.label }}</span>
                  <span v-if="card.hasBefore && hl.deltaLabel" class="hl-badge">
                    {{ hl.deltaLabel }}
                  </span>
                </div>
                <div class="hl-values">
                  <template v-if="card.hasBefore">
                    <span class="hl-before">{{ formatNutrientNumber(hl.beforeVal) }}</span>
                    <span class="hl-arrow">→</span>
                    <span class="hl-after">{{ formatNutrientNumber(hl.afterVal) }} {{ hl.unit }}</span>
                  </template>
                  <template v-else>
                    <span class="hl-after">{{ formatNutrientNumber(hl.afterVal) }} {{ hl.unit }}</span>
                  </template>
                </div>
              </div>
            </div>
          </div>

          <!-- 分组筛选项 -->
          <div class="group-tabs">
            <button
              type="button"
              class="group-tab-btn"
              :class="{ 'is-active': getSelectedGroup(card.key) === 'ALL' }"
              @click="setSelectedGroup(card.key, 'ALL')"
            >
              全部分组
            </button>
            <button
              v-for="grp in card.groups"
              :key="grp.tabKey"
              type="button"
              class="group-tab-btn"
              :class="{ 'is-active': getSelectedGroup(card.key) === grp.tabKey }"
              @click="setSelectedGroup(card.key, grp.tabKey)"
            >
              <span>{{ grp.tabLabel }}</span>
              <span
                v-if="card.hasBefore ? grp.changedCount > 0 : grp.rows.length > 0"
                class="group-tab-count"
              >
                {{ card.hasBefore ? grp.changedCount : grp.rows.length }}
              </span>
            </button>
          </div>

          <!-- 营养明细对比表 -->
          <div class="nutrition-tables">
            <template v-for="grp in getVisibleGroups(card)" :key="grp.tabKey">
              <div class="nutrition-group-block">
                <div class="nutrition-group-label">{{ grp.tabLabel }}</div>
                <el-table
                  :data="grp.visibleRows"
                  size="small"
                  border
                  :row-class-name="getNutrientRowClass"
                  style="width: 100%"
                >
                  <el-table-column prop="label" label="营养素" width="150">
                    <template #default="{ row }">
                      <span class="nutrient-name">{{ row.label }}</span>
                    </template>
                  </el-table-column>

                  <el-table-column v-if="card.hasBefore" label="改前" width="140" align="right">
                    <template #default="{ row }">
                      <span class="num-before">
                        {{ formatNutrientWithUnit(row.beforeVal, row.unit) }}
                      </span>
                    </template>
                  </el-table-column>

                  <el-table-column
                    :label="card.hasBefore ? '改后' : '拟录入数值'"
                    width="150"
                    align="right"
                  >
                    <template #default="{ row }">
                      <span :class="row.changed ? 'num-after is-changed' : 'num-after'">
                        {{ formatNutrientWithUnit(row.afterVal, row.unit) }}
                      </span>
                    </template>
                  </el-table-column>

                  <el-table-column v-if="card.hasBefore" label="变化说明" min-width="180">
                    <template #default="{ row }">
                      <span v-if="!row.changed" class="delta-same">未变动</span>
                      <span
                        v-else
                        class="delta-chip"
                        :class="{
                          'is-major': row.isMajorChange,
                          'is-up': row.direction === 'up' || row.direction === 'added',
                          'is-down': row.direction === 'down' || row.direction === 'removed',
                        }"
                      >
                        {{ row.deltaText }}
                      </span>
                    </template>
                  </el-table-column>
                </el-table>
              </div>
            </template>

            <el-empty
              v-if="getVisibleGroups(card).length === 0"
              description="当前筛选条件下没有营养素变动"
              :image-size="48"
            />
          </div>
        </div>

        <div v-if="nutritionDiffResult.removedCount > 0" class="extra-op-tip is-danger">
          本次将移除 {{ nutritionDiffResult.removedCount }} 条原有营养档案映射。
        </div>
      </div>

      <!-- 4. 采购商品（SKU）变更 -->
      <div v-if="skuDiffCards.length > 0" class="diff-section">
        <div class="diff-section-header">
          <span class="diff-section-title">采购商品变更</span>
          <el-tag size="small" type="info" effect="plain">{{ skuDiffCards.length }} 条</el-tag>
        </div>

        <div class="entity-card-list">
          <div v-for="(sku, idx) in skuDiffCards" :key="`sku-${idx}`" class="entity-card">
            <div class="entity-card-top">
              <el-tag
                size="small"
                :type="sku.op === 'CREATE' ? 'success' : sku.op === 'DEACTIVATE' ? 'danger' : 'warning'"
                effect="light"
              >
                {{ sku.op === 'CREATE' ? '新增采购商品' : sku.op === 'DEACTIVATE' ? '停用采购商品' : '修改采购商品' }}
              </el-tag>
              <span class="entity-card-name">{{ sku.title }}</span>
              <el-tag v-if="sku.isDefault" size="small" type="primary" effect="plain">默认采购款</el-tag>
            </div>
            <div class="entity-card-meta">
              <span v-if="sku.brand">品牌：{{ sku.brand }}</span>
              <span v-if="sku.channel">渠道：{{ sku.channel }}</span>
              <span v-if="sku.spec">规格：{{ sku.spec }}</span>
              <span v-if="sku.priceText">参考单价：<strong>{{ sku.priceText }}</strong></span>
              <span v-if="sku.conversionText">换算：{{ sku.conversionText }}</span>
            </div>
            <div v-if="sku.notes" class="entity-card-note">备注：{{ sku.notes }}</div>
          </div>
        </div>
      </div>

      <!-- 5. DIY 推荐商品变更 -->
      <div v-if="recommendedDiffCards.length > 0" class="diff-section">
        <div class="diff-section-header">
          <span class="diff-section-title">家庭 DIY 推荐商品变更</span>
          <el-tag size="small" type="info" effect="plain">
            {{ recommendedDiffCards.length }} 条
          </el-tag>
        </div>

        <div class="entity-card-list">
          <div v-for="(prod, idx) in recommendedDiffCards" :key="`rec-${idx}`" class="entity-card">
            <div class="entity-card-top">
              <el-tag
                size="small"
                :type="prod.op === 'CREATE' ? 'success' : prod.op === 'DEACTIVATE' ? 'danger' : 'warning'"
                effect="light"
              >
                {{ prod.op === 'CREATE' ? '新增推荐商品' : prod.op === 'DEACTIVATE' ? '停用推荐商品' : '修改推荐商品' }}
              </el-tag>
              <span class="entity-card-name">{{ prod.title }}</span>
            </div>
            <div class="entity-card-meta">
              <span v-if="prod.brand">品牌：{{ prod.brand }}</span>
              <span v-if="prod.channel">平台：{{ prod.channel }}</span>
              <span v-if="prod.spec">规格：{{ prod.spec }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 6. 其他兜底字段（若有未知结构） -->
      <div v-if="otherDiffRows.length > 0" class="diff-section">
        <div class="diff-section-header">
          <span class="diff-section-title">其他变更</span>
        </div>
        <div class="scalar-list">
          <div v-for="item in otherDiffRows" :key="item.field" class="scalar-row">
            <div class="scalar-label">{{ formatDiffFieldLabel(item) }}</div>
            <div v-if="action === 'UPDATE'" class="scalar-before">
              <span class="scalar-text is-before">{{ formatDiffValue(item.before) }}</span>
            </div>
            <div v-if="action === 'UPDATE'" class="scalar-arrow">→</div>
            <div class="scalar-after">
              <span class="scalar-text is-after">{{ formatDiffValue(item.after) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 7. 默认折叠的技术原始数据（仅排错用） -->
      <el-collapse class="raw-json-collapse">
        <el-collapse-item title="查看原始数据明细（仅技术人员排查用，普通审核无需展开）" name="raw">
          <el-table :data="diff" border size="small" style="width: 100%">
            <el-table-column prop="label" label="原始字段" width="180" />
            <el-table-column v-if="action === 'UPDATE'" label="改前原始值" min-width="200">
              <template #default="{ row }">
                <pre class="raw-pre">{{ formatDiffValue(row.before) }}</pre>
              </template>
            </el-table-column>
            <el-table-column label="改后原始值" min-width="220">
              <template #default="{ row }">
                <pre class="raw-pre">{{ formatDiffValue(row.after) }}</pre>
              </template>
            </el-table-column>
          </el-table>
        </el-collapse-item>
      </el-collapse>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type {
  IngredientProposalAction,
  ProposalDiffItem,
} from '@/api/ingredientProposals'
import {
  buildNutritionProfileDiffResult,
  buildRecommendedProductDiffCards,
  buildSkuDiffCards,
  buildTagOpsSummary,
  formatDiffFieldLabel,
  formatDiffValue,
  formatNutrientNumber,
  formatNutrientWithUnit,
  formatScalarOrPropertyValue,
  type NutritionProfileDiffCard,
  type NutritionDiffRow,
} from './proposalDisplayHelpers'

interface Props {
  diff: ProposalDiffItem[]
  action: IngredientProposalAction
  allergenNameMap?: Record<string, string>
  baseSnapshot?: Record<string, any> | null
}

const props = withDefaults(defineProps<Props>(), {
  allergenNameMap: () => ({}),
  baseSnapshot: null,
})

const nutritionViewMode = ref<'changed' | 'all'>('changed')
const selectedGroupByCard = reactive<Record<string, string>>({})

function getSelectedGroup(cardKey: string): string {
  return selectedGroupByCard[cardKey] || 'ALL'
}

function setSelectedGroup(cardKey: string, groupKey: string) {
  selectedGroupByCard[cardKey] = groupKey
}

const HANDLED_COLLECTION_FIELDS = new Set([
  'allergenTagOps',
  'tagOps',
  'procurementSkuOps',
  'recommendedProductOps',
  'nutritionProfileOps',
])

const scalarAndPropertyRows = computed(() =>
  (props.diff || []).filter((item) => item.kind === 'SCALAR' || item.kind === 'PROPERTY'),
)

const tagOpsDiffs = computed(() =>
  (props.diff || [])
    .filter((item) => item.field === 'allergenTagOps' || item.field === 'tagOps')
    .map((item) => ({
      field: item.field,
      title: item.field === 'allergenTagOps' ? '过敏原标签' : '原料标签',
      summary: buildTagOpsSummary(
        item.before,
        item.after,
        item.field === 'allergenTagOps' ? props.allergenNameMap : {},
      ),
    })),
)

const nutritionDiffResult = computed(() => {
  const item = (props.diff || []).find((d) => d.field === 'nutritionProfileOps')
  if (!item) return null
  return buildNutritionProfileDiffResult(
    item.before,
    item.after,
    props.action,
    props.baseSnapshot,
  )
})

const totalChangedNutrients = computed(() => {
  if (!nutritionDiffResult.value) return 0
  return nutritionDiffResult.value.cards.reduce((sum, card) => sum + card.changedCount, 0)
})

const skuDiffCards = computed(() => {
  const item = (props.diff || []).find((d) => d.field === 'procurementSkuOps')
  if (!item) return []
  return buildSkuDiffCards(item.before, item.after)
})

const recommendedDiffCards = computed(() => {
  const item = (props.diff || []).find((d) => d.field === 'recommendedProductOps')
  if (!item) return []
  return buildRecommendedProductDiffCards(item.before, item.after)
})

const otherDiffRows = computed(() =>
  (props.diff || []).filter(
    (item) =>
      item.kind !== 'SCALAR' &&
      item.kind !== 'PROPERTY' &&
      !HANDLED_COLLECTION_FIELDS.has(item.field),
  ),
)

function getVisibleGroups(card: NutritionProfileDiffCard) {
  const selected = getSelectedGroup(card.key)
  const onlyChanged = card.hasBefore && nutritionViewMode.value === 'changed'

  return card.groups
    .filter((grp) => selected === 'ALL' || grp.tabKey === selected)
    .map((grp) => ({
      ...grp,
      visibleRows: onlyChanged
        ? grp.rows.filter((r) => r.changed)
        : grp.rows.filter((r) => r.beforeVal !== null || r.afterVal !== null),
    }))
    .filter((grp) => grp.visibleRows.length > 0)
}

function getNutrientRowClass({ row }: { row: NutritionDiffRow }) {
  if (row.isMajorChange) return 'nutrient-row-major'
  if (row.changed) return 'nutrient-row-changed'
  return ''
}
</script>

<style scoped>
.proposal-diff-viewer {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.diff-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.diff-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.diff-section-title-group {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.diff-section-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.muted-hint {
  font-size: 12px;
  color: #909399;
}

.muted-empty {
  font-size: 12px;
  color: #a8abb2;
}

/* 基础字段对比 */
.scalar-list {
  display: flex;
  flex-direction: column;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  overflow: hidden;
}

.scalar-row {
  display: grid;
  grid-template-columns: 148px minmax(0, 1fr) 24px minmax(0, 1fr);
  align-items: start;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid #f0f2f5;
  background: #fff;
}

.scalar-row.is-create {
  grid-template-columns: 148px minmax(0, 1fr);
}

.scalar-row:last-child {
  border-bottom: none;
}

.scalar-label {
  font-size: 13px;
  font-weight: 600;
  color: #606266;
  padding-top: 2px;
}

.scalar-before,
.scalar-after {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 13px;
  line-height: 1.55;
  word-break: break-word;
}

.scalar-before {
  background: #fef5f5;
  color: #8b4545;
}

.scalar-after {
  background: #f2f9ed;
  color: #2c662d;
  font-weight: 500;
}

.scalar-arrow {
  text-align: center;
  color: #c0c4cc;
  font-size: 14px;
  padding-top: 6px;
}

.scalar-side-tag {
  flex: none;
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 3px;
  font-weight: 600;
}

.scalar-side-tag.is-before {
  background: #fde2e2;
  color: #c45656;
}

.scalar-side-tag.is-after {
  background: #d8f1c7;
  color: #3d7a1d;
}

/* 标签与过敏原 */
.tag-ops-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tag-ops-card {
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 12px 14px;
  background: #fafbfc;
}

.tag-ops-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 8px;
}

.tag-ops-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}

.tag-ops-side {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-ops-side-label {
  font-size: 12px;
  color: #909399;
}

.tag-removed {
  text-decoration: line-through;
}

/* 营养档案对比卡片 */
.nutrition-card {
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  padding: 14px;
  background: #fff;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.nutrition-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.nutrition-card-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.nutrition-name-change {
  font-size: 14px;
  font-weight: 600;
}

.name-before {
  color: #909399;
  text-decoration: line-through;
}

.name-arrow {
  margin: 0 6px;
  color: #c0c4cc;
}

.name-after {
  color: #303133;
}

.nutrition-card-stats {
  font-size: 12px;
  color: #606266;
}

.major-num {
  color: #d97706;
}

.nutrition-note-bar {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 6px;
  background: #f4f7fb;
  color: #4b5563;
  font-size: 12.5px;
  line-height: 1.55;
}

.note-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: 4px;
  background: #dbeafe;
  color: #1d4ed8;
  font-size: 11px;
  font-weight: 600;
}

/* 重点指标速览 */
.highlights-box {
  padding: 10px 12px;
  border-radius: 8px;
  background: #fafafa;
  border: 1px solid #f0f2f5;
}

.highlights-title {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
  margin-bottom: 8px;
}

.highlights-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(185px, 1fr));
  gap: 8px;
}

.highlight-pill {
  padding: 8px 10px;
  border-radius: 6px;
  background: #fff;
  border: 1px solid #ebeef5;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.highlight-pill.is-major {
  border-color: #f5c37a;
  background: #fffaf0;
}

.hl-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}

.hl-label {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
}

.hl-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 10px;
  background: #f0f2f5;
  color: #606266;
}

.highlight-pill.is-up .hl-badge {
  background: #e8f5e9;
  color: #2e7d32;
}

.highlight-pill.is-major.is-up .hl-badge {
  background: #ffedd5;
  color: #c2410c;
}

.highlight-pill.is-down .hl-badge {
  background: #e8f4fd;
  color: #1d6fa5;
}

.hl-values {
  font-size: 13px;
  display: flex;
  align-items: baseline;
  gap: 4px;
  flex-wrap: wrap;
}

.hl-before {
  color: #909399;
  font-size: 12px;
}

.hl-arrow {
  color: #c0c4cc;
  font-size: 12px;
}

.hl-after {
  font-weight: 700;
  color: #303133;
}

/* 分组切换 */
.group-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.group-tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 12px;
  border-radius: 16px;
  border: 1px solid #dcdfe6;
  background: #fff;
  color: #606266;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}

.group-tab-btn:hover {
  border-color: #409eff;
  color: #409eff;
}

.group-tab-btn.is-active {
  background: #ecf5ff;
  border-color: #409eff;
  color: #409eff;
  font-weight: 600;
}

.group-tab-count {
  font-size: 11px;
  padding: 0 5px;
  border-radius: 8px;
  background: #f0f2f5;
  color: #606266;
}

.group-tab-btn.is-active .group-tab-count {
  background: #409eff;
  color: #fff;
}

/* 营养明细表 */
.nutrition-tables {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.nutrition-group-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nutrition-group-label {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
  padding-left: 6px;
  border-left: 3px solid #409eff;
}

.nutrient-name {
  font-weight: 500;
  color: #303133;
}

.num-before {
  color: #909399;
}

.num-after {
  color: #303133;
}

.num-after.is-changed {
  font-weight: 600;
}

.delta-same {
  color: #c0c4cc;
  font-size: 12px;
}

.delta-chip {
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  padding: 1px 8px;
  border-radius: 4px;
}

.delta-chip.is-up {
  background: #eef8ec;
  color: #2e7d32;
}

.delta-chip.is-major.is-up {
  background: #fff0db;
  color: #c2410c;
}

.delta-chip.is-down {
  background: #edf5ff;
  color: #1d6fa5;
}

.delta-chip.is-major.is-down {
  background: #fde8e8;
  color: #b91c1c;
}

:deep(.nutrient-row-major) td {
  background-color: #fffbf2 !important;
}

/* 采购商品 / 推荐商品卡片 */
.entity-card-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.entity-card {
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 10px 14px;
  background: #fafbfc;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.entity-card-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.entity-card-name {
  font-size: 13.5px;
  font-weight: 600;
  color: #303133;
}

.entity-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 12.5px;
  color: #606266;
}

.entity-card-note {
  font-size: 12px;
  color: #909399;
}

.extra-op-tip.is-danger {
  padding: 8px 12px;
  border-radius: 6px;
  background: #fef0f0;
  color: #c45656;
  font-size: 12.5px;
}

.raw-json-collapse {
  margin-top: 4px;
  border-top: 1px solid #ebeef5;
}

.raw-json-collapse :deep(.el-collapse-item__header) {
  font-size: 12px;
  color: #909399;
  height: 36px;
}

.raw-pre {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 200px;
  overflow: auto;
  color: #606266;
}
</style>
