<template>
  <div class="ingredients-page">
    <el-tabs
      v-model="activeCenterTab"
      class="ingredient-center-tabs"
      @tab-change="handleCenterTabChange"
    >
      <el-tab-pane label="标准原料" name="standard">
    <!-- Header -->
    <div class="page-header">
      <h2>原料管理</h2>
      <div class="header-actions">
        <el-button @click="goToProposals">
          原料审核台
          <el-tag
            v-if="pendingProposalTotal > 0"
            type="danger"
            size="small"
            effect="dark"
            style="margin-left: 6px"
          >
            待审 {{ pendingProposalTotal }} 条
          </el-tag>
        </el-button>
        <el-button type="primary" :icon="Plus" @click="handleCreate">
          新增原料
        </el-button>
        <el-button :icon="List" @click="goToStaffCreatedSkus">
          员工新增的采购商品
        </el-button>
      </div>
    </div>

    <!-- Filters -->
    <div class="filter-bar">
      <el-select
        v-model="filterTypes"
        placeholder="筛选类型"
        clearable
        multiple
        collapse-tags
        collapse-tags-tooltip
        style="width: 200px"
        @change="handleFilter"
      >
        <el-option label="食材" :value="IngredientType.FOOD" />
        <el-option label="补剂" :value="IngredientType.SUPPLEMENT" />
        <el-option label="包材" :value="IngredientType.PACKAGING" />
      </el-select>

      <el-select
        v-model="filterStrategies"
        placeholder="筛选采购策略"
        clearable
        multiple
        collapse-tags
        collapse-tags-tooltip
        style="width: 220px"
        @change="handleFilter"
      >
        <el-option label="日采" :value="IngredientProcurementStrategy.DAILY_PURCHASE" />
        <el-option label="库存补货" :value="IngredientProcurementStrategy.STOCK_REPLENISHMENT" />
        <el-option label="混合" :value="IngredientProcurementStrategy.HYBRID" />
      </el-select>

      <el-checkbox
        v-model="filterMissingProcurementSku"
        label="只看待补采购商品"
        @change="handleFilter"
      />

      <el-checkbox
        v-model="filterMissingSafetyStock"
        label="只看待补安全库存"
        @change="handleFilter"
      />

      <el-input
        v-model="searchText"
        placeholder="搜索标准原料名称"
        clearable
        style="width: 250px"
        @input="handleSearch"
      >
        <template #prefix>
          <el-icon><Search /></el-icon>
        </template>
      </el-input>

      <el-date-picker
        v-model="dateRange"
        type="daterange"
        range-separator="至"
        start-placeholder="开始日期"
        end-placeholder="结束日期"
        clearable
        style="width: 260px"
        @change="handleFilter"
      />

      <el-button @click="resetFilters">重置</el-button>
      <el-button @click="loadData" :icon="Refresh">刷新</el-button>
      <el-tag
        v-if="filterIngredientId"
        closable
        type="primary"
        @close="clearIngredientIdFilter"
      >
        当前仅显示关联原料
      </el-tag>
    </div>

    <!-- Statistics Panel -->
    <div class="stats-panel">
      <div class="stat-item">
        <span class="stat-label">总计:</span>
        <span class="stat-value">{{ totalCount }} 条</span>
      </div>
      <el-divider direction="vertical" />
      <div class="stat-item">
        <span class="stat-label">食材:</span>
        <span class="stat-value stat-food">{{ typeStats.FOOD }} 条</span>
      </div>
      <el-divider direction="vertical" />
      <div class="stat-item">
        <span class="stat-label">补剂:</span>
        <span class="stat-value stat-supplement">{{ typeStats.SUPPLEMENT }} 条</span>
      </div>
      <el-divider direction="vertical" />
      <div class="stat-item">
        <span class="stat-label">包材:</span>
        <span class="stat-value stat-packaging">{{ typeStats.PACKAGING }} 条</span>
      </div>
      <el-divider direction="vertical" />
      <div class="stat-item">
        <span class="stat-label">缺少 DIY制作单推荐:</span>
        <span class="stat-value stat-warning">{{ missingRecommendedSkuCount }} 条</span>
      </div>
      <el-divider direction="vertical" />
      <div class="stat-item">
        <span class="stat-label">缺少生产/采购SKU:</span>
        <span class="stat-value stat-warning">{{ missingProcurementSkuCount }} 条</span>
      </div>
      <el-divider direction="vertical" v-if="hasActiveFilters" />
      <div class="stat-item" v-if="hasActiveFilters">
        <span class="stat-label">筛选结果:</span>
        <span class="stat-value stat-filtered">{{ filteredCount }} 条</span>
      </div>
    </div>

    <!-- Table -->
    <el-card v-loading="loading">
      <!-- 批量操作栏 -->
      <div v-if="selectedIngredients.length > 0" class="batch-actions">
        <span class="selected-count">已选择 {{ selectedIngredients.length }} 项</span>
        <el-button type="danger" size="small" @click="handleBatchDelete">
          批量删除
        </el-button>
        <el-button type="primary" size="small" @click="handleExport">
          导出选中
        </el-button>
        <el-button size="small" @click="clearSelection">
          取消选择
        </el-button>
      </div>

      <el-table
        ref="tableRef"
        :data="paginatedData"
        stripe
        style="width: 100%"
        @selection-change="handleSelectionChange"
      >
        <el-table-column type="selection" width="55" />
        <el-table-column prop="name" label="原料名称" min-width="200">
          <template #default="{ row }">
            <div class="ingredient-name-cell">
              <span>{{ row.name }}</span>
              <el-tag
                v-if="(row.pendingProposalCount || 0) > 0"
                type="warning"
                size="small"
                effect="plain"
                class="pending-proposal-tag"
                @click="goToIngredientProposals(row.id)"
              >
                有 {{ row.pendingProposalCount }} 条待审提案
              </el-tag>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="品牌" width="130">
          <template #default="{ row }">
            <span :class="{ 'cell-empty': !row.brand }">{{ row.brand || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column label="规格" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">
            <span :class="{ 'cell-empty': !row.productModel }">{{ row.productModel || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column prop="type" label="类型" width="100">
          <template #default="{ row }">
            <el-tag :type="getTypeTagType(row.type)">
              {{ getIngredientTypeLabel(row.type) }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column label="标签类型" width="118">
          <template #default="{ row }">
            <el-tag
              v-if="row.properties?.label_category === 'FEED_MATERIAL'"
              type="success"
            >
              饲料原料
            </el-tag>
            <el-tag
              v-else-if="row.properties?.label_category === 'FEED_ADDITIVE'"
              type="primary"
            >
              饲料添加剂
            </el-tag>
            <el-tag v-else-if="row.type === 'PACKAGING'" type="info">
              不适用
            </el-tag>
            <el-tag v-else type="danger">未设置</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="标签名称" min-width="200">
          <template #default="{ row }">
            <template v-if="row.type === 'PACKAGING'">
              <span class="text-muted">不适用</span>
            </template>
            <template
              v-else-if="
                Array.isArray(row.properties?.label_names) &&
                row.properties.label_names.length
              "
            >
              <el-tag
                v-for="nm in row.properties.label_names"
                :key="nm"
                size="small"
                style="margin-right: 4px"
              >
                {{ nm }}
              </el-tag>
            </template>
            <span v-else class="text-danger">未填写</span>
          </template>
        </el-table-column>

        <el-table-column label="采购策略" width="120">
          <template #default="{ row }">
            <el-tag :type="getProcurementStrategyTagType(row.procurementStrategy)">
              {{ getProcurementStrategyLabel(row.procurementStrategy) }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column label="SKU状态" width="160">
          <template #default="{ row }">
            <div class="sku-status-cell">
              <template v-if="row.type === IngredientType.FOOD">
                <el-tag :type="row.hasActiveRecommendedProduct ? 'success' : 'warning'" size="small">
                  DIY制作单 {{ row.hasActiveRecommendedProduct ? '已配' : '缺失' }}
                </el-tag>
                <el-tag :type="row.hasActiveProcurementSku ? 'success' : 'danger'" size="small">
                  生产/采购 {{ row.hasActiveProcurementSku ? '已配' : '缺失' }}
                </el-tag>
                <el-tag :type="row.procurementEnabled ? 'success' : 'info'" size="small">
                  用于生产 {{ row.procurementEnabled ? '启用' : '关闭' }}
                </el-tag>
              </template>
              <template v-else-if="row.type === IngredientType.SUPPLEMENT">
                <el-tag :type="row.diyEnabled ? 'success' : 'info'" size="small">
                  DIY制作单 {{ row.diyEnabled ? '启用' : '关闭' }}
                </el-tag>
                <el-tag :type="row.procurementEnabled ? 'success' : 'info'" size="small">
                  生产/采购 {{ row.procurementEnabled ? '启用' : '关闭' }}
                </el-tag>
                <el-tag
                  v-if="supplementNotLaunched.has(row.id)"
                  type="danger"
                  size="small"
                  effect="plain"
                  title="补剂上架清单里还有未补齐/未上架/等价组没生效"
                >
                  落地配置未完成
                </el-tag>
              </template>
              <template v-else>
                <el-tag :type="row.procurementEnabled ? 'success' : 'info'" size="small">
                  生产/采购 {{ row.procurementEnabled ? '启用' : '关闭' }}
                </el-tag>
              </template>
            </div>
          </template>
        </el-table-column>

        <el-table-column prop="tags" label="标签分类" width="180">
          <template #default="{ row }">
            <el-tag
              v-for="tag in (row.tags || [])"
              :key="tag.id"
              size="small"
              style="margin-right: 4px; margin-bottom: 2px;"
            >
              {{ tag.name }}
            </el-tag>
            <span v-if="!row.tags || row.tags.length === 0" style="color: #909399;">-</span>
          </template>
        </el-table-column>

        <el-table-column prop="cfct_class" label="CFCT分类" width="140">
          <template #default="{ row }">
            <span v-if="row.type === 'FOOD' && row.properties?.cfct_class">
              {{ row.properties.cfct_class }}
            </span>
            <span v-else style="color: #909399;">-</span>
          </template>
        </el-table-column>

        <el-table-column label="DIY制作单推荐" width="140" align="center">
          <template #default="{ row }">
            <template v-if="row.type === IngredientType.FOOD">
              <el-tag :type="row.hasActiveRecommendedProduct ? 'success' : 'info'" size="small">
                {{ row.activeRecommendedProductCount ?? 0 }}/{{ row.recommendedProductCount ?? 0 }}
              </el-tag>
            </template>
            <template v-else-if="row.type === IngredientType.SUPPLEMENT">
              <el-tag :type="row.diyEnabled ? 'success' : 'info'" size="small">
                {{ row.diyEnabled ? '启用' : '关闭' }}
              </el-tag>
            </template>
            <span v-else style="color: #909399;">-</span>
          </template>
        </el-table-column>

        <el-table-column label="生产/采购SKU" width="140" align="center">
          <template #default="{ row }">
            <template v-if="row.type === IngredientType.FOOD">
              <el-tag :type="row.hasActiveProcurementSku ? 'success' : 'info'" size="small">
                {{ row.activeProcurementSkuCount ?? 0 }}/{{ row.procurementSkuCount ?? 0 }}
              </el-tag>
              <el-tag
                v-if="isPendingProcurementSku(row)"
                type="warning"
                size="small"
                style="margin-left: 4px"
              >
                待补采购商品
              </el-tag>
            </template>
            <template v-else>
              <el-tag :type="row.procurementEnabled ? 'success' : 'info'" size="small">
                {{ row.procurementEnabled ? '启用' : '关闭' }}
              </el-tag>
            </template>
          </template>
        </el-table-column>


        <el-table-column label="安全库存" width="140" align="center">
          <template #default="{ row }">
            <template v-if="!isRowInventoryActive(row)">
              <span style="color: #909399;">不参与库存</span>
            </template>
            <template v-else-if="row.inventoryTracked === false">
              <el-tag type="info" size="small">无需入库</el-tag>
            </template>
            <template v-else-if="row.safetyStock !== null && row.safetyStock !== undefined">
              <span>{{ row.safetyStock }} {{ row.unitDisplayLabel || BaseUnitLabels[row.baseUnit] || row.baseUnit }}</span>
            </template>
            <template v-else>
              <el-tag type="warning" size="small">待补安全库存</el-tag>
            </template>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="380" fixed="right">
          <template #default="{ row }">
            <el-button
              type="success"
              size="small"
              link
              @click="handleDuplicate(row)"
            >
              复制新增
            </el-button>
            <el-button
              type="primary"
              size="small"
              link
              @click="handleEdit(row)"
            >
              编辑
            </el-button>
            <el-button
              v-if="canEditNutrition(row.type)"
              type="warning"
              size="small"
              link
              @click="handleEditNutrition(row)"
            >
              营养数据
            </el-button>
            <el-button
              type="info"
              size="small"
              link
              @click="handleViewUsage(row)"
            >
              使用情况
            </el-button>
            <el-button
              type="primary"
              size="small"
              link
              @click="handleOpenBatchReplace(row)"
            >
              批量替换
            </el-button>
            <el-button
              type="danger"
              size="small"
              link
              @click="handleDelete(row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <!-- Empty State -->
      <div v-if="filteredData.length === 0 && !loading" class="empty-state">
        <el-empty :description="searchText || filterTypes.length > 0 ? '未找到匹配的原料' : '暂无原料数据'" />
      </div>

      <!-- Pagination -->
      <div v-if="filteredData.length > 0" class="pagination-container">
        <el-pagination
          v-model:current-page="currentPage"
          v-model:page-size="pageSize"
          :page-sizes="pageSizes"
          :total="filteredCount"
          layout="total, sizes, prev, pager, next, jumper"
          @size-change="handleSizeChange"
          @current-change="handlePageChange"
        />
      </div>
    </el-card>
      </el-tab-pane>

      <el-tab-pane label="健康巡检" name="health-audit" lazy>
        <IngredientHealthAuditPanel
          ref="healthAuditPanelRef"
          @edit-ingredient="handleEditById"
        />
      </el-tab-pane>

      <el-tab-pane label="标签体系" name="tags" lazy>
        <IngredientTagsPanel />
      </el-tab-pane>

      <el-tab-pane label="营养源入库" name="nutrition-sources" lazy>
        <NutritionSourcesPanel />
      </el-tab-pane>
    </el-tabs>

    <!-- 弹窗放在 el-tabs 外并 append-to-body，避免从健康巡检页点「快捷编辑」时弹窗被隐藏页签吞掉 -->
    <el-dialog
      v-model="dialogVisible"
      :title="dialogTitle"
      width="800px"
      append-to-body
      :close-on-click-modal="false"
      @close="handleDialogClose"
    >
      <IngredientFormComponent
        :ingredient="currentIngredient"
        @submit="handleSubmit"
        @cancel="handleDialogClose"
      />
    </el-dialog>

    <IngredientNutritionDialog
      v-model="nutritionDialogVisible"
      :ingredient="currentIngredientForNutrition"
      @saved="handleNutritionSaved"
    />

    <!-- Usage Dialog -->
    <el-dialog
      v-model="usageDialogVisible"
      title="原料使用情况"
      width="700px"
      append-to-body
    >
      <div v-loading="loadingUsage">
        <div class="usage-header">
          <h3>{{ currentIngredientForUsage?.name }}</h3>
          <el-tag :type="getTypeTagType(currentIngredientForUsage?.type)">
            {{ getIngredientTypeLabel(currentIngredientForUsage?.type) }}
          </el-tag>
        </div>

        <el-divider />

        <!-- 配方使用情况 -->
        <div class="usage-section">
          <h4>配方使用情况</h4>
          <p v-if="usageRecipes.length === 0" class="empty-usage">
            该原料未被任何配方使用
          </p>
          <el-table v-else :data="usageRecipes" style="width: 100%">
            <el-table-column prop="recipeId" label="配方ID" width="150" />
            <el-table-column prop="recipeName" label="配方名称" width="200" />
            <el-table-column prop="ratioPercent" label="用量比例" width="120">
              <template #default="{ row }">
                {{ row.ratioPercent ? `${row.ratioPercent.toFixed(1)}%` : '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="isPrimarySource" label="是否主料" width="100">
              <template #default="{ row }">
                <el-tag v-if="row.isPrimarySource" type="success" size="small">主料</el-tag>
                <el-tag v-else type="info" size="small">辅料</el-tag>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <el-divider />

        <!-- 警告提示 -->
        <el-alert
          v-if="usageRecipes.length > 0"
          title="无法删除"
          type="warning"
          :closable="false"
          show-icon
        >
          该原料被 {{ usageRecipes.length }} 个配方使用，删除前需要先修改配方
        </el-alert>
        <el-alert
          v-else
          title="可以删除"
          type="success"
          :closable="false"
          show-icon
        >
          该原料未被任何配方使用，可以安全删除
        </el-alert>
      </div>

      <template #footer>
        <el-button @click="usageDialogVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- Batch Replace Dialog -->
    <IngredientBatchReplaceDialog
      v-model:visible="batchReplaceVisible"
      :from-ingredient="batchReplaceIngredient"
      @success="handleBatchReplaceSuccess"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { ElTable } from 'element-plus'
import { Plus, Search, Refresh, List } from '@element-plus/icons-vue'
import { ingredientApi } from '@/api/ingredients'
import { ingredientProposalApi } from '@/api/ingredientProposals'
import { supplementShopApi } from '@/api/supplementShop'
import { updateIngredientWithGuards } from '@/utils/ingredientUpdateGuard'
import { isNotLaunched } from '@/views/SupplementShop/catalog-listing'
import {
  IngredientType,
  IngredientProcurementStrategy,
  IngredientTypeLabels,
  IngredientProcurementStrategyLabels,
  BaseUnitLabels,
  type Ingredient,
  type IngredientForm
} from '@/types/ingredient'
import IngredientFormComponent from './IngredientForm.vue'
import IngredientNutritionDialog from './components/IngredientNutritionDialog.vue'
import IngredientHealthAuditPanel from './components/IngredientHealthAuditPanel.vue'
import NutritionSourcesPanel from './components/NutritionSourcesPanel.vue'
import IngredientTagsPanel from './components/IngredientTagsPanel.vue'
import IngredientBatchReplaceDialog from './components/IngredientBatchReplaceDialog.vue'
import {
  getIngredientTypeCapabilities,
  isIngredientInventoryActive,
  requiresIngredientSafetyStock
} from '@/utils/ingredientTypeCapabilities'

// Data
type IngredientCenterTab = 'standard' | 'health-audit' | 'tags' | 'nutrition-sources'

const route = useRoute()
const router = useRouter()
const goToStaffCreatedSkus = () => {
  router.push({ name: 'StaffProcurementSkus' })
}
const centerTabs: IngredientCenterTab[] = ['standard', 'health-audit', 'tags', 'nutrition-sources']
const loading = ref(false)
const ingredients = ref<Ingredient[]>([])
const pendingProposalTotal = ref(0)
const searchText = ref('')
const filterTypes = ref<string[]>([])
/**
 * 只看「待补采购商品」（2026-11-07）。
 * 这批原料还没法采购，成本是 0，进食谱会按「免费」算 —— 必须能一把筛出来。
 */
const filterMissingProcurementSku = ref(false)
const filterMissingSafetyStock = ref(false)
const filterStrategies = ref<string[]>([])
const dateRange = ref<[Date, Date] | null>(null)
const healthAuditPanelRef = ref<{ refresh: () => void } | null>(null)
const filterIngredientId = ref('')
const dialogVisible = ref(false)
const currentIngredient = ref<Ingredient | IngredientForm | undefined>(undefined)
const tableRef = ref<InstanceType<typeof ElTable>>()
const selectedIngredients = ref<Ingredient[]>([])
const usageDialogVisible = ref(false)
const loadingUsage = ref(false)
const currentIngredientForUsage = ref<Ingredient | null>(null)
const usageRecipes = ref<any[]>([])
const nutritionDialogVisible = ref(false)
const currentIngredientForNutrition = ref<Ingredient | null>(null)
const activeCenterTab = ref<IngredientCenterTab>('standard')

// Pagination
const currentPage = ref(1)
const pageSize = ref(20)
const pageSizes = [20, 50, 100]

// Computed
const dialogTitle = computed(() =>
  currentIngredient.value?.id ? '编辑标准原料' : '新增标准原料',
)

const normalizeCenterTab = (value: unknown): IngredientCenterTab => {
  if (value === 'agent' || value === 'nutrition') {
    return 'nutrition-sources'
  }

  return typeof value === 'string' && centerTabs.includes(value as IngredientCenterTab)
    ? value as IngredientCenterTab
    : 'standard'
}

watch(
  () => route.query,
  (query) => {
    if (query.ingredientId && typeof query.ingredientId === 'string') {
      filterIngredientId.value = query.ingredientId
      activeCenterTab.value = 'standard'
      currentPage.value = 1
      return
    }
    filterIngredientId.value = ''
    if (typeof query.keyword === 'string') {
      searchText.value = query.keyword
      currentPage.value = 1
    }
    activeCenterTab.value = normalizeCenterTab(query.tab)
  },
  { immediate: true }
)

const clearIngredientIdFilter = () => {
  filterIngredientId.value = ''
  if (route.query.ingredientId !== undefined) {
    const nextQuery = { ...route.query }
    delete nextQuery.ingredientId
    void router.replace({ path: '/ingredients', query: nextQuery })
  }
}

const handleCenterTabChange = async (tab: string | number) => {
  const nextTab = normalizeCenterTab(String(tab))
  if (route.query.tab === nextTab || (nextTab === 'standard' && !route.query.tab)) {
    return
  }

  await router.replace({
    path: '/ingredients',
    query: nextTab === 'standard' ? {} : { ...route.query, tab: nextTab }
  })
}

// 总数统计
const totalCount = computed(() => ingredients.value.length)

// 各类型统计
const typeStats = computed(() => ({
  FOOD: ingredients.value.filter(item => item.type === IngredientType.FOOD).length,
  SUPPLEMENT: ingredients.value.filter(item => item.type === IngredientType.SUPPLEMENT).length,
  PACKAGING: ingredients.value.filter(item => item.type === IngredientType.PACKAGING).length
}))

const isPendingProcurementSku = (item: any): boolean =>
  item?.type === IngredientType.FOOD && !item?.hasActiveProcurementSku

const isRowInventoryActive = (item: Ingredient): boolean =>
  isIngredientInventoryActive({
    type: item.type,
    procurementEnabled: item.procurementEnabled,
    supplementRetailEnabled: item.supplementRetailEnabled
  })

const isPendingSafetyStock = (item: Ingredient): boolean =>
  requiresIngredientSafetyStock({
    type: item.type,
    procurementEnabled: item.procurementEnabled,
    supplementRetailEnabled: item.supplementRetailEnabled,
    inventoryTracked: item.inventoryTracked
  }) && (item.safetyStock === null || item.safetyStock === undefined)

const missingRecommendedSkuCount = computed(() => (
  ingredients.value.filter(
    item => item.type === IngredientType.FOOD && !item.hasActiveRecommendedProduct
  ).length
))
const missingProcurementSkuCount = computed(() => (
  ingredients.value.filter(
    item => item.type === IngredientType.FOOD && !item.hasActiveProcurementSku
  ).length
))

// 筛选结果数量
const filteredCount = computed(() => filteredData.value.length)

// 是否有激活的筛选条件
const hasActiveFilters = computed(() => {
  return !!(
    filterIngredientId.value ||
    searchText.value ||
    (filterTypes.value && filterTypes.value.length > 0) ||
    (filterStrategies.value && filterStrategies.value.length > 0) ||
    filterMissingProcurementSku.value ||
    filterMissingSafetyStock.value ||
    dateRange.value
  )
})

// 分页数据
const paginatedData = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  const end = start + pageSize.value
  return filteredData.value.slice(start, end)
})

const filteredData = computed(() => {
  let result = ingredients.value

  if (filterIngredientId.value) {
    result = result.filter(item => item.id === filterIngredientId.value)
  }

  // 文本搜索（标准原料名称或编号）
  if (searchText.value) {
    const search = searchText.value.toLowerCase()
    result = result.filter(
      item =>
        item.name.toLowerCase().includes(search) ||
        item.id.toLowerCase() === search,
    )
  }

  // 类型筛选（多选）
  if (filterTypes.value && filterTypes.value.length > 0) {
    result = result.filter(item => filterTypes.value.includes(item.type))
  }

  if (filterStrategies.value && filterStrategies.value.length > 0) {
    result = result.filter(item => filterStrategies.value.includes(item.procurementStrategy))
  }

  if (filterMissingProcurementSku.value) {
    result = result.filter((item) => isPendingProcurementSku(item))
  }

  if (filterMissingSafetyStock.value) {
    result = result.filter((item) => isPendingSafetyStock(item))
  }

  // 日期范围筛选
  if (dateRange.value && dateRange.value.length === 2) {
    const [startDate, endDate] = dateRange.value
    result = result.filter(item => {
      if (!item.createdAt) return false
      const itemDate = new Date(item.createdAt)
      return itemDate >= startDate && itemDate <= endDate
    })
  }

  return result
})

// Methods

/**
 * 补剂「落地配置」是否完成（2026-11-15 遗留）。
 * 原料列表本身没有体检数据，这里一次性拉补剂上架清单，
 * 复用上架清单的同一套判定（已上架 + 无 ERROR + 等价组没问题）。
 */
const supplementNotLaunched = ref<Set<string>>(new Set())

async function loadSupplementAttention() {
  try {
    const catalog = await supplementShopApi.catalog()
    supplementNotLaunched.value = new Set(
      (catalog.items || [])
        .filter((item) => isNotLaunched(item))
        .map((item) => item.id),
    )
  } catch {
    supplementNotLaunched.value = new Set()
  }
}

async function loadPendingProposalTotal() {
  try {
    const res = await ingredientProposalApi.list(
      { status: 'PENDING_REVIEW', pageSize: 1 },
      { silent: true },
    )
    pendingProposalTotal.value = res.pendingCount ?? res.total ?? 0
  } catch {
    pendingProposalTotal.value = 0
  }
}

const loadData = async () => {
  loading.value = true
  try {
    ingredients.value = await ingredientApi.list()
    void loadSupplementAttention()
    void loadPendingProposalTotal()
  } catch (error: any) {
    ElMessage.error(error.message || '加载失败')
  } finally {
    loading.value = false
  }
}

const handleSearch = () => {
  // 重置到第一页
  currentPage.value = 1
}

const handleFilter = () => {
  // 重置到第一页
  currentPage.value = 1
}

const handlePageChange = (page: number) => {
  currentPage.value = page
  // 滚动到表格顶部
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

const handleSizeChange = (size: number) => {
  pageSize.value = size
  // 重置到第一页
  currentPage.value = 1
}

const resetFilters = () => {
  filterIngredientId.value = ''
  filterTypes.value = []
  filterStrategies.value = []
  filterMissingProcurementSku.value = false
  filterMissingSafetyStock.value = false
  searchText.value = ''
  dateRange.value = null
  currentPage.value = 1
  if (route.query.ingredientId !== undefined || route.query.keyword !== undefined) {
    const nextQuery = { ...route.query }
    delete nextQuery.ingredientId
    delete nextQuery.keyword
    void router.replace({ path: '/ingredients', query: nextQuery })
  }
}

const handleCreate = () => {
  void router.push({ name: 'IngredientProposals', query: { create: '1' } })
}

const goToProposals = () => {
  void router.push({ name: 'IngredientProposals' })
}

const goToIngredientProposals = (ingredientId: string) => {
  void router.push({
    name: 'IngredientProposals',
    query: { targetIngredientId: ingredientId, status: 'PENDING_REVIEW' },
  })
}

const handleEditById = async (ingredientId: string) => {
  try {
    loading.value = true
    const fullIngredient = await ingredientApi.getDetail(ingredientId)
    dialogVisible.value = true
    await nextTick()
    currentIngredient.value = fullIngredient
  } catch (error: any) {
    ElMessage.error(error.message || '获取原料详情失败')
  } finally {
    loading.value = false
  }
}

const handleDialogClose = () => {
  dialogVisible.value = false
  currentIngredient.value = undefined
}

const handleEdit = async (ingredient: Ingredient) => {
  await handleEditById(ingredient.id)
}

const handleEditNutrition = async (ingredient: Ingredient) => {
  try {
    loading.value = true
    const fullIngredient = await ingredientApi.getDetail(ingredient.id)
    currentIngredientForNutrition.value = fullIngredient
    nutritionDialogVisible.value = true
  } catch (error: any) {
    ElMessage.error(error.message || '获取原料详情失败')
  } finally {
    loading.value = false
  }
}

const canEditNutrition = (type: IngredientType) =>
  getIngredientTypeCapabilities(type).supportsNutritionEditing

const handleDuplicate = (ingredient: Ingredient) => {
  void router.push({
    name: 'IngredientProposals',
    query: { copyFrom: ingredient.id },
  })
}

const handleViewUsage = async (ingredient: Ingredient) => {
  currentIngredientForUsage.value = ingredient
  usageDialogVisible.value = true
  loadingUsage.value = true

  try {
    const usage = await ingredientApi.getUsage(ingredient.id)
    usageRecipes.value = usage
  } catch (error: any) {
    ElMessage.error(error.message || '获取使用情况失败')
    usageRecipes.value = []
  } finally {
    loadingUsage.value = false
  }
}

// ==================== 批量替换原料 ====================

const batchReplaceVisible = ref(false)
const batchReplaceIngredient = ref<Ingredient | null>(null)

const handleOpenBatchReplace = (ingredient: Ingredient) => {
  batchReplaceIngredient.value = ingredient
  batchReplaceVisible.value = true
}

const handleBatchReplaceSuccess = () => {
  loadData()
}

const handleDelete = async (ingredient: Ingredient) => {
  try {
    await ElMessageBox.confirm(
      `确定要删除原料"${ingredient.name}"吗？此操作不可恢复。`,
      '删除确认',
      {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        type: 'warning',
      }
    )

    loading.value = true
    await ingredientApi.delete(ingredient.id)
    ElMessage.success('删除成功')
    await loadData()
  } catch (error: any) {
    if (error !== 'cancel') {
      ElMessage.error(error.message || '删除失败')
    }
  } finally {
    loading.value = false
  }
}

const handleSelectionChange = (selection: Ingredient[]) => {
  selectedIngredients.value = selection
}

const clearSelection = () => {
  tableRef.value?.clearSelection()
}

const handleBatchDelete = async () => {
  if (selectedIngredients.value.length === 0) {
    ElMessage.warning('请先选择要删除的原料')
    return
  }

  try {
    await ElMessageBox.confirm(
      `确定要删除选中的 ${selectedIngredients.value.length} 个原料吗？此操作不可恢复。`,
      '批量删除确认',
      {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        type: 'warning',
      }
    )

    loading.value = true
    const deletePromises = selectedIngredients.value.map(ing => ingredientApi.delete(ing.id))
    await Promise.all(deletePromises)

    ElMessage.success(`成功删除 ${selectedIngredients.value.length} 个原料`)
    clearSelection()
    await loadData()
  } catch (error: any) {
    if (error !== 'cancel') {
      ElMessage.error(error.message || '批量删除失败')
    }
  } finally {
    loading.value = false
  }
}

const handleExport = () => {
  if (selectedIngredients.value.length === 0) {
    ElMessage.warning('请先选择要导出的原料')
    return
  }

  // 简单CSV导出
  const headers = ['ID', '名称', '类型', '采购策略', 'DIY制作单推荐商品', '生产/采购SKU', '标准单位', '标准单位展示名']
  const rows = selectedIngredients.value.map(ing => [
    ing.id,
    ing.name,
    IngredientTypeLabels[ing.type],
    getProcurementStrategyLabel(ing.procurementStrategy),
    String(ing.activeRecommendedProductCount || 0),
    String(ing.activeProcurementSkuCount || 0),
    BaseUnitLabels[ing.baseUnit],
    ing.baseUnitDisplayName || ''
  ])

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.join(','))
  ].join('\n')

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.setAttribute('href', url)
  link.setAttribute('download', `ingredients_${new Date().toISOString().slice(0, 10)}.csv`)
  link.style.visibility = 'hidden'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)

  ElMessage.success(`成功导出 ${selectedIngredients.value.length} 个原料`)
}

const handleSubmit = async (data: IngredientForm) => {
  if (!data.id) {
    void router.push({ name: 'IngredientProposals', query: { create: '1' } })
    return
  }
  try {
    loading.value = true
    const updated = await updateIngredientWithGuards(data.id, data)
    if (!updated) {
      return
    }
    ElMessage.success('更新成功')
    dialogVisible.value = false
    currentIngredient.value = undefined
    await loadData()
    healthAuditPanelRef.value?.refresh()
  } catch {
    // updateIngredientWithGuards 已提示具体原因
  } finally {
    loading.value = false
  }
}

const handleNutritionSaved = async () => {
  await loadData()
  if (currentIngredientForNutrition.value?.id) {
    currentIngredientForNutrition.value = await ingredientApi.getDetail(currentIngredientForNutrition.value.id)
  }
}

const getIngredientTypeLabel = (type?: string) => {
  return (type && IngredientTypeLabels[type]) || '未知类型'
}

const getProcurementStrategyLabel = (strategy?: string) => {
  return (strategy && IngredientProcurementStrategyLabels[strategy]) || '未设置'
}

const getTypeTagType = (type?: string) => {
  const typeMap: Record<string, any> = {
    [IngredientType.FOOD]: 'success',
    [IngredientType.SUPPLEMENT]: 'warning',
    [IngredientType.PACKAGING]: 'info'
  }
  return (type && typeMap[type]) || ''
}

const getProcurementStrategyTagType = (strategy?: string) => {
  const typeMap: Record<string, any> = {
    [IngredientProcurementStrategy.DAILY_PURCHASE]: 'info',
    [IngredientProcurementStrategy.STOCK_REPLENISHMENT]: 'success',
    [IngredientProcurementStrategy.HYBRID]: 'warning'
  }
  return (strategy && typeMap[strategy]) || 'info'
}

// Lifecycle
onMounted(() => {
  loadData()
})
</script>

<style scoped>
.ingredients-page {
  padding: 20px;
}

.ingredient-center-tabs {
  background: #fff;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  padding: 0 16px 16px;
}

.ingredient-center-tabs :deep(.el-tabs__header) {
  margin-bottom: 16px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.page-header h2 {
  margin: 0;
  font-size: 20px;
  color: #303133;
}

.filter-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 20px;
  flex-wrap: wrap;
}

.stats-panel {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
  margin-bottom: 20px;
  background-color: #f5f7fa;
  border-radius: 4px;
  border-left: 4px solid #409eff;
}

.stat-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.stat-label {
  font-size: 14px;
  color: #606266;
  font-weight: 500;
}

.stat-value {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
}

.stat-food {
  color: #67c23a;
}

.stat-supplement {
  color: #e6a23c;
}

.stat-packaging {
  color: #909399;
}

.stat-filtered {
  color: #409eff;
}

.sku-status-cell {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pagination-container {
  margin-top: 20px;
  display: flex;
  justify-content: flex-end;
}

.batch-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  background-color: #f5f7fa;
  border-radius: 4px;
  margin-bottom: 16px;
}

.selected-count {
  color: #606266;
  font-size: 14px;
  font-weight: 500;
}

.empty-state {
  padding: 40px 0;
  text-align: center;
}

.usage-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}

.usage-header h3 {
  margin: 0;
  font-size: 18px;
  color: #303133;
}

.usage-section {
  margin: 20px 0;
}

.usage-section h4 {
  margin: 0 0 12px 0;
  font-size: 16px;
  color: #606266;
}

.empty-usage {
  color: #909399;
  font-size: 14px;
  text-align: center;
  padding: 20px 0;
}
.cell-empty {
  color: #c0c4cc;
}

.ingredient-name-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.pending-proposal-tag {
  cursor: pointer;
}
</style>
