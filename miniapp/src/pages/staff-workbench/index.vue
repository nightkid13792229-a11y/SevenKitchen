<template>
  <view class="staff-workbench">
    <view v-if="!isStaff" class="no-permission">
      <text class="message">仅员工可访问此页面</text>
      <text class="hint">即将返回首页...</text>
    </view>

    <view v-else class="workbench-container">
      <view class="workbench-grid">
        <view
          v-for="module in workbenchModules"
          :key="module.key"
          class="workbench-tile"
          :class="{ accent: module.accent }"
          @tap="module.onTap"
        >
          <view class="module-icon-shell" :class="{ accent: module.accent }">
            <image class="module-icon" :src="module.icon" mode="aspectFit" />
          </view>
          <text class="module-title">{{ module.title }}</text>
          <text v-if="moduleBadge(module) > 0" class="module-badge">{{
            formatBadge(moduleBadge(module))
          }}</text>
        </view>
      </view>

      <!-- 今日领用记录摘要（无记录时不显示，不占首屏空间） -->
      <view v-if="todayInternalUseRecords.length > 0" class="quick-use-summary-card">
        <view class="quick-use-summary-head">
          <view class="quick-use-summary-title-wrap">
            <text class="quick-use-summary-title">今日领用</text>
            <text class="quick-use-summary-count">{{ todayInternalUseRecords.length }} 笔</text>
          </view>
          <view class="quick-use-summary-actions">
            <text class="quick-use-link" @tap="openQuickUseDrawer">+ 记一笔</text>
            <text class="quick-use-link muted" @tap="goToAdjustments">全部 ›</text>
          </view>
        </view>
        <view class="quick-use-summary-list">
          <view
            v-for="record in todayInternalUseRecords.slice(0, 5)"
            :key="record.id"
            class="quick-use-summary-row"
          >
            <view class="quick-use-summary-left">
              <view class="quick-use-summary-top">
                <text class="quick-use-summary-name">{{ record.ingredientName }}</text>
                <text class="quick-use-summary-delta">{{ formatDeltaQty(record.deltaG) }}{{ record.stockUnitLabel }}</text>
              </view>
              <view class="quick-use-summary-meta">
                <text class="quick-use-purpose-badge" :class="purposeBadgeClass(record)">
                  {{ getRecordPurposeLabel(record) }}
                </text>
                <text v-if="record.createdByName" class="quick-use-summary-op">{{ record.createdByName }}</text>
                <text class="quick-use-summary-time">· {{ formatRecordTime(record.createdAt) }}</text>
              </view>
            </view>
            <text
              v-if="canUndoRecord(record)"
              class="quick-use-undo-btn"
              :class="{ loading: undoingRecordId === record.id }"
              @tap="confirmUndoRecord(record)"
            >{{ undoingRecordId === record.id ? '撤销中...' : '撤销' }}</text>
            <text v-else class="quick-use-recorded-tag">已入账</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 领用登记：两段式半屏抽屉（第一步宽敞选料 → 第二步专注填数量与用途） -->
    <view v-if="quickUseDrawerOpen" class="quick-use-mask" @tap="closeQuickUseDrawer">
      <view class="quick-use-drawer" @tap.stop>
        <view class="drawer-grabber" />
        <view class="drawer-head">
          <view class="drawer-head-left">
            <view class="drawer-title-row">
              <text class="drawer-title">领用登记</text>
              <text v-if="quickUseSessionCount > 0" class="drawer-session-badge">
                本次已记 {{ quickUseSessionCount }} 笔
              </text>
            </view>
            <text class="drawer-sub">直接扣库存 · 免审批 · 不影响实耗率</text>
          </view>
          <text class="drawer-close" @tap="closeQuickUseDrawer">关闭</text>
        </view>

        <!-- 模式切换：今日生产余料一键报废 vs 单笔领用 -->
        <view class="drawer-mode-switch">
          <view
            class="drawer-mode-tab"
            :class="{ active: quickUseMode === 'today-waste' }"
            @tap="switchQuickUseMode('today-waste')"
          >
            <text>今日余料报废</text>
            <text v-if="todayProducedFoods.length > 0" class="drawer-mode-count">
              {{ todayProducedFoods.length }}
            </text>
          </view>
          <view
            class="drawer-mode-tab"
            :class="{ active: quickUseMode === 'single' }"
            @tap="switchQuickUseMode('single')"
          >
            <text>单笔领用</text>
          </view>
        </view>

        <!-- 模式 A：今日生产余料一键勾选报废 -->
        <template v-if="quickUseMode === 'today-waste'">
          <view v-if="todayProducedFoods.length > 0" class="drawer-search-box">
            <input
              v-model="todayWasteKeyword"
              class="drawer-search-input"
              placeholder="搜今日用到的食材（如：菠菜、花菜、蘑菇）"
              confirm-type="search"
            />
            <text
              v-if="todayWasteKeyword"
              class="drawer-search-clear"
              @tap="todayWasteKeyword = ''"
            >×</text>
          </view>

          <view class="waste-toolbar">
            <text class="waste-toolbar-tip">
              今日刚买菜的生鲜已置顶 · 请逐项勾选扔掉的菜
            </text>
            <text
              v-if="selectedTodayWasteCount > 0"
              class="waste-select-all"
              @tap="clearTodayWasteSelection"
            >
              清空已选（{{ selectedTodayWasteCount }}）
            </text>
          </view>

          <scroll-view scroll-y class="drawer-catalog-list waste-list">
            <view v-if="quickUseLoading" class="drawer-empty">正在加载今日生产食材…</view>
            <view v-else-if="todayProducedFoods.length === 0" class="drawer-empty">
              今日生产用到的食材已全部清零，或暂无待清余料
            </view>
            <view v-else-if="filteredTodayProducedFoods.length === 0" class="drawer-empty">
              没有找到匹配的今日食材
            </view>
            <view
              v-else
              v-for="item in filteredTodayProducedFoods"
              :key="'waste-' + item.ingredientId"
              class="waste-check-row"
              :class="{ checked: isTodayWasteChecked(item.ingredientId) }"
              @tap="toggleTodayWasteItem(item)"
            >
              <view
                class="waste-checkbox"
                :class="{ checked: isTodayWasteChecked(item.ingredientId) }"
              >
                <text v-if="isTodayWasteChecked(item.ingredientId)" class="waste-checkbox-mark">✓</text>
              </view>
              <view class="waste-row-info">
                <view class="waste-row-title-line">
                  <text class="waste-row-name">{{ item.name }}</text>
                  <text v-if="item.purchasedToday" class="waste-purchased-tag">今日买菜</text>
                </view>
                <text class="waste-row-meta">
                  今日用 {{ formatStockQty(item.todayUsedQuantityG) }}{{ item.stockUnitLabel }} · 当前剩 {{ formatStockQty(item.onHandQuantityG) }}{{ item.stockUnitLabel }}
                </text>
              </view>
              <view
                v-if="isTodayWasteChecked(item.ingredientId)"
                class="waste-row-qty-box"
                @tap.stop
              >
                <input
                  :value="todayWasteAmountMap[item.ingredientId] || ''"
                  class="waste-row-qty-input"
                  type="digit"
                  placeholder="数量"
                  @input="onTodayWasteAmountInput(item.ingredientId, $event)"
                />
                <text class="waste-row-qty-unit">{{ item.stockUnitLabel }}</text>
              </view>
              <text v-else class="waste-row-remain">
                剩 {{ formatStockQty(item.onHandQuantityG) }}{{ item.stockUnitLabel }}
              </text>
            </view>
          </scroll-view>

          <view v-if="todayProducedFoods.length > 0" class="waste-note-wrap">
            <input
              v-model="todayWasteNote"
              class="drawer-note-input"
              maxlength="40"
              placeholder="备注（选填），如：当天鲜菜用完丢弃"
            />
          </view>

          <view class="drawer-actions-row">
            <button
              class="drawer-submit-btn waste-submit-btn"
              :disabled="quickUseSubmitting || selectedTodayWasteCount === 0 || hasInvalidTodayWasteAmount"
              @tap="submitTodayWasteBatch"
            >
              {{
                quickUseSubmitting
                  ? '清零登记中...'
                  : hasInvalidTodayWasteAmount
                    ? '请检查已勾选食材的报废数量'
                    : selectedTodayWasteCount > 0
                      ? `按废料一键清零（已选 ${selectedTodayWasteCount} 项）`
                      : '请勾选要按废料丢弃的食材'
              }}
            </button>
          </view>
        </template>

        <!-- 模式 B：第一步选原料（打开时不默认选中，给列表最大空间） -->
        <template v-else-if="quickUseStep === 'select'">
          <view class="drawer-search-box">
            <input
              v-model="quickUseKeyword"
              class="drawer-search-input"
              placeholder="搜原料名、品牌或规格（如：鸡蛋、三文鱼）"
              confirm-type="search"
            />
            <text
              v-if="quickUseKeyword"
              class="drawer-search-clear"
              @tap="quickUseKeyword = ''"
            >×</text>
          </view>

          <view class="drawer-type-tabs">
            <view
              v-for="tab in quickUseTypeOptions"
              :key="tab.value"
              class="drawer-type-chip"
              :class="{ active: quickUseTypeFilter === tab.value }"
              @tap="quickUseTypeFilter = tab.value"
            >
              <text>{{ tab.label }}</text>
            </view>
          </view>

          <!-- 仅在近 30 天有真实领用频次数据时展示，冷启动不凑数 -->
          <view
            v-if="!quickUseKeyword.trim() && quickUseTypeFilter === 'ALL' && frequentQuickUseItems.length > 0"
            class="drawer-frequent"
          >
            <text class="drawer-section-label">高频常用（近 30 天）</text>
            <view class="drawer-frequent-tags">
              <view
                v-for="item in frequentQuickUseItems"
                :key="'freq-' + item.ingredientId"
                class="drawer-freq-chip"
                @tap="selectQuickUseItem(item)"
              >
                <text>{{ item.name }}</text>
              </view>
            </view>
          </view>

          <scroll-view scroll-y class="drawer-catalog-list">
            <view v-if="quickUseLoading" class="drawer-empty">正在加载原料目录…</view>
            <view v-else-if="filteredQuickUseItems.length === 0" class="drawer-empty">没有找到匹配的原料</view>
            <view
              v-else
              v-for="item in filteredQuickUseItems"
              :key="item.ingredientId"
              class="drawer-catalog-row"
              @tap="selectQuickUseItem(item)"
            >
              <view class="catalog-row-left">
                <view class="catalog-row-main">
                  <text class="catalog-type-tag">{{ formatQuickUseTypeLabel(item.type) }}</text>
                  <text class="catalog-name">{{ item.name }}</text>
                </view>
                <text v-if="formatItemSpec(item)" class="catalog-spec">{{ formatItemSpec(item) }}</text>
              </view>
              <view class="catalog-row-right">
                <text class="catalog-stock" :class="{ negative: Number(item.onHandQuantityG) <= 0 }">
                  余 {{ formatStockQty(item.onHandQuantityG) }}{{ item.stockUnitLabel }}
                </text>
                <text class="catalog-chevron">›</text>
              </view>
            </view>
          </scroll-view>
        </template>

        <!-- 第二步：专注填数量与用途 -->
        <template v-else-if="selectedQuickUseItem">
          <scroll-view scroll-y class="drawer-fill-body">
            <view class="drawer-selected-card">
              <view class="drawer-selected-info">
                <view class="catalog-row-main">
                  <text class="catalog-type-tag selected">{{ formatQuickUseTypeLabel(selectedQuickUseItem.type) }}</text>
                  <text class="drawer-selected-name">{{ selectedQuickUseItem.name }}</text>
                </view>
                <view class="drawer-selected-meta">
                  <text v-if="formatItemSpec(selectedQuickUseItem)" class="drawer-selected-spec">
                    {{ formatItemSpec(selectedQuickUseItem) }} ·
                  </text>
                  <text class="drawer-selected-stock">
                    当前余 {{ formatStockQty(selectedQuickUseItem.onHandQuantityG) }}{{ selectedQuickUseItem.stockUnitLabel }}
                  </text>
                </view>
              </view>
              <text class="drawer-change-btn" @tap="backToQuickUseSelect">换一个</text>
            </view>

            <view class="drawer-field-block">
              <view class="drawer-field-head">
                <text class="drawer-field-label">登记数量（基准单位：{{ selectedQuickUseItem.stockUnitLabel }}）</text>
                <text v-if="estimatedQuickUseCost !== null" class="drawer-cost-hint">
                  参考成本约 ¥{{ estimatedQuickUseCost.toFixed(2) }}
                </text>
              </view>
              <view class="drawer-qty-shell" :class="{ warn: willQuickUseGoNegative }">
                <input
                  v-model="quickUseAmount"
                  class="drawer-amount-input"
                  type="digit"
                  placeholder="请输入数量"
                />
                <text class="drawer-unit">{{ selectedQuickUseItem.stockUnitLabel }}</text>
              </view>
              <view v-if="willQuickUseGoNegative" class="drawer-neg-warn">
                <text class="drawer-neg-warn-icon">!</text>
                <text class="drawer-neg-warn-text">
                  扣完后账面将变成 {{ formatStockQty(quickUseBalanceAfter) }}{{ selectedQuickUseItem.stockUnitLabel }}（将标红待核实，仍可提交）
                </text>
              </view>

              <view class="drawer-quick-vals">
                <text class="drawer-quick-label">快填：</text>
                <view
                  v-for="val in selectedQuickFillValues"
                  :key="'qv-' + val"
                  class="drawer-quick-btn"
                  :class="{ active: isQuickFillActive(val) }"
                  @tap="setQuickUseAmount(val)"
                >
                  <text>{{ val }}{{ selectedQuickUseItem.stockUnitLabel }}</text>
                </view>
              </view>
            </view>

            <view class="drawer-field-block">
              <view class="drawer-field-head">
                <text class="drawer-field-label">领用用途</text>
                <text class="drawer-field-sub">均直接扣减，免审批</text>
              </view>
              <view class="drawer-purpose-grid">
                <view
                  v-for="purpose in USE_PURPOSES"
                  :key="purpose.key"
                  class="drawer-reason-chip"
                  :class="{ active: quickUseCategory === purpose.category }"
                  @tap="selectQuickUsePurpose(purpose)"
                >
                  <text>{{ purpose.key }}</text>
                </view>
              </view>
            </view>

            <view class="drawer-field-block">
              <view class="drawer-field-head">
                <text class="drawer-field-label">备注（选填）</text>
                <text class="drawer-field-sub">
                  {{ quickUseCategory === 'OTHER' ? '建议写明具体去向' : '有特殊说明可补一句' }}
                </text>
              </view>
              <input
                v-model="quickUseNote"
                class="drawer-note-input"
                maxlength="40"
                placeholder="例如：掉落地面报损、临期处理、研发试菜…"
              />
            </view>
          </scroll-view>

          <view class="drawer-actions-row">
            <button
              class="drawer-continue-btn"
              :disabled="quickUseSubmitting || !isQuickUseAmountValid"
              @tap="submitQuickUse(true)"
            >
              登记并继续
            </button>
            <button
              class="drawer-submit-btn"
              :disabled="quickUseSubmitting || !isQuickUseAmountValid"
              @tap="submitQuickUse(false)"
            >
              {{
                quickUseSubmitting
                  ? '登记中...'
                  : isQuickUseAmountValid
                    ? `确认登记（-${formatStockQty(Number(quickUseAmount))}${selectedQuickUseItem.stockUnitLabel}）`
                    : '确认登记'
              }}
            </button>
          </view>
        </template>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { getStoredUser } from '../../utils/account'
import { refreshCurrentTabBar } from '../../utils/tabbar'
import { setCurrentTabBarHidden } from '../../utils/tabbar'
import {
  buildTodayWasteBatchItems,
  createInternalUseBatch,
  formatLeftoverInputQty,
  formatQuickUseTypeLabel,
  formatUsePurposeLabel,
  generateInternalUseRequestId,
  getQuickFillValues,
  getQuickUseCatalog,
  matchesIngredientSearchKeyword,
  undoInventoryAdjustment,
  USE_PURPOSES,
  type InternalUseRecordItem,
  type InventoryUseCategory,
  type QuickUseCatalogItem,
  type TodayProducedFoodLeftover,
} from '../../utils/staff-internal-use'

const isStaff = ref(false)

type WorkbenchBadgeKey =
  | 'purchasing'
  | 'production'
  | 'orders'
  | 'supplementOrders'
  | 'reimbursement'
  | 'inventory'
type WorkbenchBadges = Record<WorkbenchBadgeKey, number>
type WorkbenchModule = {
  key: string
  title: string
  icon: string
  accent?: boolean
  badgeKeys?: WorkbenchBadgeKey[]
  onTap: () => void
}

interface WorkbenchSummary {
  badges?: Partial<WorkbenchBadges>
}

const todoCounts = ref<Partial<WorkbenchBadges>>({})

// 领用登记状态
const quickUseDrawerOpen = ref(false)
const quickUseMode = ref<'today-waste' | 'single'>('single')
const quickUseModeTouchedByUser = ref(false)
const quickUseStep = ref<'select' | 'fill'>('select')
const quickUseLoading = ref(false)
const quickUseSubmitting = ref(false)
const quickUseCatalog = ref<QuickUseCatalogItem[]>([])
const todayProducedFoods = ref<TodayProducedFoodLeftover[]>([])
const todayInternalUseRecords = ref<InternalUseRecordItem[]>([])
const todayWasteKeyword = ref('')
const todayWasteSelectedMap = ref<Record<string, boolean>>({})
const todayWasteAmountMap = ref<Record<string, string>>({})
const todayWasteNote = ref('')
const quickUseKeyword = ref('')
const quickUseTypeFilter = ref<'ALL' | 'FOOD' | 'SUPPLEMENT' | 'PACKAGING'>('ALL')
const selectedQuickUseId = ref('')
const quickUseAmount = ref('')
const quickUseCategory = ref<InventoryUseCategory>('INTERNAL_USE')
const quickUseReason = ref('自用')
const quickUseNote = ref('')
const quickUseRequestId = ref('')
const quickUseSessionCount = ref(0)
const undoingRecordId = ref('')

const quickUseTypeOptions: Array<{
  value: 'ALL' | 'FOOD' | 'SUPPLEMENT' | 'PACKAGING'
  label: string
}> = [
  { value: 'ALL', label: '全部' },
  { value: 'FOOD', label: '食材' },
  { value: 'SUPPLEMENT', label: '补剂' },
  { value: 'PACKAGING', label: '包材' },
]

// 只有真正产生近 30 天领用频次数据才展示高频常用，冷启动不凑数
const frequentQuickUseItems = computed(() =>
  quickUseCatalog.value
    .filter((item) => item.recentInternalUseCount > 0)
    .slice(0, 6),
)

const filteredQuickUseItems = computed(() => {
  return quickUseCatalog.value.filter((item) => {
    if (
      quickUseTypeFilter.value !== 'ALL' &&
      item.type !== quickUseTypeFilter.value
    ) {
      return false
    }
    return matchesIngredientSearchKeyword(quickUseKeyword.value, [
      item.name,
      item.brand,
      item.productModel,
    ])
  })
})

const selectedQuickUseItem = computed(() => {
  if (!selectedQuickUseId.value) return null
  return (
    quickUseCatalog.value.find(
      (item) => item.ingredientId === selectedQuickUseId.value,
    ) || null
  )
})

const selectedQuickFillValues = computed(() =>
  getQuickFillValues(
    selectedQuickUseItem.value?.stockUnitLabel,
    selectedQuickUseItem.value?.baseUnit,
  ),
)

const isQuickUseAmountValid = computed(() => {
  const num = Number(quickUseAmount.value)
  return Number.isFinite(num) && num > 0
})

const estimatedQuickUseCost = computed(() => {
  const item = selectedQuickUseItem.value
  const unitCost = Number(item?.unitCostPerBase ?? 0)
  const qty = Number(quickUseAmount.value)
  if (!item || !Number.isFinite(unitCost) || unitCost <= 0 || !Number.isFinite(qty) || qty <= 0) {
    return null
  }
  return unitCost * qty
})

const willQuickUseGoNegative = computed(() => {
  const item = selectedQuickUseItem.value
  const qty = Number(quickUseAmount.value)
  if (!item || !Number.isFinite(qty) || qty <= 0) return false
  return qty > Number(item.onHandQuantityG || 0)
})

const quickUseBalanceAfter = computed(() => {
  const item = selectedQuickUseItem.value
  if (!item) return 0
  return Number(item.onHandQuantityG || 0) - Number(quickUseAmount.value || 0)
})

const isQuickFillActive = (val: number) => {
  if (!isQuickUseAmountValid.value) return false
  return Number(quickUseAmount.value) === Number(val)
}

const formatItemSpec = (item: QuickUseCatalogItem) =>
  [item.brand, item.productModel].filter(Boolean).join(' · ')

const formatStockQty = (value: number) => {
  const num = Number(value || 0)
  return Number.isInteger(num) ? String(num) : num.toFixed(1)
}

const formatDeltaQty = (value: number) => {
  const num = Number(value || 0)
  const text = Number.isInteger(num) ? String(num) : num.toFixed(1)
  return num > 0 ? `+${text}` : text
}

const getRecordPurposeLabel = (record: InternalUseRecordItem) =>
  formatUsePurposeLabel(record.category, record.reason)

const purposeBadgeClass = (record: InternalUseRecordItem) => {
  const label = getRecordPurposeLabel(record)
  if (label === '自用') return 'self'
  if (label === '废料') return 'waste'
  if (label === '过期') return 'expired'
  return 'other'
}

const canUndoRecord = (record: InternalUseRecordItem) => {
  const currentUser = getStoredUser()
  if (!currentUser) return false
  if (currentUser.role === 'ADMIN') return true
  return !record.createdBy || record.createdBy === currentUser.id
}

const formatRecordTime = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const filteredTodayProducedFoods = computed(() =>
  todayProducedFoods.value.filter((item) =>
    matchesIngredientSearchKeyword(todayWasteKeyword.value, [
      item.name,
      item.brand,
      item.productModel,
    ]),
  ),
)

const selectedTodayWasteCount = computed(() =>
  todayProducedFoods.value.filter(
    (item) => Boolean(todayWasteSelectedMap.value[item.ingredientId]),
  ).length,
)

const todayWasteBatchPreview = computed(() =>
  buildTodayWasteBatchItems(
    todayProducedFoods.value,
    todayWasteSelectedMap.value,
    todayWasteAmountMap.value,
    todayWasteNote.value,
  ),
)

const hasInvalidTodayWasteAmount = computed(
  () => todayWasteBatchPreview.value.invalidIds.length > 0,
)

const isTodayWasteChecked = (ingredientId: string) =>
  Boolean(todayWasteSelectedMap.value[ingredientId])

const resetTodayWasteSelection = () => {
  todayWasteKeyword.value = ''
  todayWasteSelectedMap.value = {}
  todayWasteAmountMap.value = {}
  todayWasteNote.value = ''
}

const clearTodayWasteSelection = () => {
  todayWasteSelectedMap.value = {}
}

const switchQuickUseMode = (mode: 'today-waste' | 'single') => {
  quickUseModeTouchedByUser.value = true
  quickUseMode.value = mode
  if (mode === 'single') {
    quickUseStep.value = 'select'
  }
}

const toggleTodayWasteItem = (item: TodayProducedFoodLeftover) => {
  const nextChecked = !todayWasteSelectedMap.value[item.ingredientId]
  todayWasteSelectedMap.value = {
    ...todayWasteSelectedMap.value,
    [item.ingredientId]: nextChecked,
  }
  if (nextChecked && !todayWasteAmountMap.value[item.ingredientId]) {
    todayWasteAmountMap.value = {
      ...todayWasteAmountMap.value,
      [item.ingredientId]: formatLeftoverInputQty(item.onHandQuantityG),
    }
  }
}

const onTodayWasteAmountInput = (ingredientId: string, event: any) => {
  const val = String(event?.detail?.value ?? '')
  todayWasteAmountMap.value = {
    ...todayWasteAmountMap.value,
    [ingredientId]: val,
  }
}

const executeTodayWasteBatch = async (
  items: ReturnType<typeof buildTodayWasteBatchItems>['items'],
) => {
  if (!quickUseRequestId.value) {
    quickUseRequestId.value = generateInternalUseRequestId('wb-waste')
  }
  quickUseSubmitting.value = true
  try {
    await createInternalUseBatch({
      clientRequestId: quickUseRequestId.value,
      category: 'DAMAGED',
      reason: '废料',
      items,
    })
    uni.showToast({
      title: `已按废料清零 ${items.length} 项食材`,
      icon: 'success',
    })
    quickUseSessionCount.value += items.length
    quickUseRequestId.value = generateInternalUseRequestId('wb-waste')
    resetTodayWasteSelection()
    quickUseDrawerOpen.value = false
    await loadQuickUseCatalog()
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '报废登记失败，请重试',
      icon: 'none',
    })
  } finally {
    quickUseSubmitting.value = false
  }
}

const submitTodayWasteBatch = () => {
  if (quickUseSubmitting.value) return
  const { items, invalidIds } = todayWasteBatchPreview.value
  if (invalidIds.length > 0) {
    uni.showToast({ title: '请检查已勾选食材的报废数量', icon: 'none' })
    return
  }
  if (items.length === 0) {
    uni.showToast({ title: '请先勾选要报废的食材', icon: 'none' })
    return
  }
  const foodMap = new Map(
    todayProducedFoods.value.map((f) => [f.ingredientId, f]),
  )
  const summaryLines = items.slice(0, 6).map((entry) => {
    const food = foodMap.get(entry.ingredientId)
    const unit = food?.stockUnitLabel || 'g'
    return `${food?.name || '食材'} -${formatLeftoverInputQty(entry.quantity)}${unit}`
  })
  if (items.length > 6) {
    summaryLines.push(`等共 ${items.length} 项`)
  }
  uni.showModal({
    title: `确认按废料清零 ${items.length} 项食材？`,
    content: `${summaryLines.join('、')}\n\n提交后直接扣减库存（免审批），当天可在工作台「今日领用」一键撤销。`,
    confirmText: '确认清零',
    confirmColor: '#8e5a1d',
    cancelText: '再核对下',
    success: (res) => {
      if (res.confirm) {
        void executeTodayWasteBatch(items)
      }
    },
  })
}

const loadQuickUseCatalog = async () => {
  quickUseLoading.value = true
  try {
    const data = await getQuickUseCatalog()
    quickUseCatalog.value = data.items || []
    todayInternalUseRecords.value = data.todayRecords || []
    todayProducedFoods.value = data.todayProducedFoods || []
  } catch (error) {
    console.error('[StaffWorkbench] Failed to load quick use catalog:', error)
  } finally {
    quickUseLoading.value = false
  }
}

const resetQuickUseForm = () => {
  quickUseStep.value = 'select'
  quickUseKeyword.value = ''
  quickUseTypeFilter.value = 'ALL'
  selectedQuickUseId.value = ''
  quickUseAmount.value = ''
  quickUseCategory.value = 'INTERNAL_USE'
  quickUseReason.value = '自用'
  quickUseNote.value = ''
}

const openQuickUseDrawer = async () => {
  resetQuickUseForm()
  resetTodayWasteSelection()
  quickUseModeTouchedByUser.value = false
  quickUseSessionCount.value = 0
  quickUseRequestId.value = generateInternalUseRequestId('wb')
  quickUseMode.value =
    todayProducedFoods.value.length > 0 ? 'today-waste' : 'single'
  quickUseDrawerOpen.value = true
  await loadQuickUseCatalog()
  if (
    !quickUseModeTouchedByUser.value &&
    !quickUseKeyword.value.trim() &&
    quickUseStep.value === 'select'
  ) {
    quickUseMode.value =
      todayProducedFoods.value.length > 0 ? 'today-waste' : 'single'
  }
}

const closeQuickUseDrawer = () => {
  quickUseDrawerOpen.value = false
}

const selectQuickUseItem = (item: QuickUseCatalogItem) => {
  selectedQuickUseId.value = item.ingredientId
  quickUseAmount.value = ''
  quickUseNote.value = ''
  quickUseStep.value = 'fill'
}

const backToQuickUseSelect = () => {
  quickUseStep.value = 'select'
  selectedQuickUseId.value = ''
  quickUseAmount.value = ''
}

const selectQuickUsePurpose = (purpose: {
  key: '自用' | '废料' | '过期' | '其它'
  category: InventoryUseCategory
}) => {
  quickUseCategory.value = purpose.category
  quickUseReason.value = purpose.key
}

// 快填 = 设为这个数（不累加，防止连点出错）
const setQuickUseAmount = (val: number) => {
  quickUseAmount.value = String(val)
}

const submitQuickUse = async (keepOpen = false) => {
  const item = selectedQuickUseItem.value
  const qty = Number(quickUseAmount.value)
  if (!item || !Number.isFinite(qty) || qty <= 0) {
    uni.showToast({ title: '请输入有效数量', icon: 'none' })
    return
  }
  if (!quickUseRequestId.value) {
    quickUseRequestId.value = generateInternalUseRequestId('wb')
  }
  quickUseSubmitting.value = true
  try {
    await createInternalUseBatch({
      clientRequestId: quickUseRequestId.value,
      category: quickUseCategory.value,
      reason: quickUseReason.value,
      items: [
        {
          ingredientId: item.ingredientId,
          quantity: qty,
          note: quickUseNote.value.trim() || undefined,
        },
      ],
    })
    uni.showToast({
      title: `已登记（${quickUseReason.value}）：${item.name} -${formatStockQty(qty)}${item.stockUnitLabel}`,
      icon: 'success',
    })
    quickUseSessionCount.value += 1
    quickUseRequestId.value = generateInternalUseRequestId('wb')
    if (keepOpen) {
      resetQuickUseForm()
    } else {
      quickUseDrawerOpen.value = false
    }
    await loadQuickUseCatalog()
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '登记失败，请重试',
      icon: 'none',
    })
  } finally {
    quickUseSubmitting.value = false
  }
}

const confirmUndoRecord = (record: InternalUseRecordItem) => {
  if (undoingRecordId.value) return
  const purpose = getRecordPurposeLabel(record)
  const restoreQty = Math.abs(Number(record.deltaG || 0))
  uni.showModal({
    title: '撤销这笔领用登记？',
    content: `撤销「${record.ingredientName} ${formatDeltaQty(record.deltaG)}${record.stockUnitLabel}（${purpose}）」后，系统会自动把 ${formatStockQty(restoreQty)}${record.stockUnitLabel} 加回账面库存。`,
    confirmText: '确认撤销',
    confirmColor: '#a33a2a',
    cancelText: '先不撤',
    success: async (res) => {
      if (!res.confirm || undoingRecordId.value) return
      undoingRecordId.value = record.id
      try {
        await undoInventoryAdjustment(record.id)
        uni.showToast({
          title: `已撤销，库存已回补`,
          icon: 'success',
        })
        await loadQuickUseCatalog()
      } catch (error: any) {
        uni.showToast({
          title: error?.message || '撤销失败，请重试',
          icon: 'none',
        })
      } finally {
        undoingRecordId.value = ''
      }
    },
  })
}

function goToAdjustments() {
  uni.navigateTo({ url: '/pages/staff-inventory/adjustments' })
}

watch(quickUseDrawerOpen, (open) => {
  setCurrentTabBarHidden(open)
})

onMounted(() => {
  checkPermission()
})

onShow(() => {
  refreshCurrentTabBar()
  if (quickUseDrawerOpen.value) {
    setCurrentTabBarHidden(true)
  }
  checkPermission()
})

onHide(() => {
  setCurrentTabBarHidden(false)
})

onUnload(() => {
  setCurrentTabBarHidden(false)
})

const checkPermission = () => {
  let storedUser = uni.getStorageSync('user')
  if (!storedUser || storedUser === '{}' || storedUser === '') {
    storedUser = uni.getStorageSync('userInfo')
  }

  let userData = storedUser
  if (typeof storedUser === 'string') {
    try {
      userData = JSON.parse(storedUser)
    } catch (error) {
      console.error('[StaffWorkbench] Failed to parse user data:', error)
      userData = null
    }
  }

  if (
    !userData ||
    !userData.role ||
    (userData.role !== 'STAFF' && userData.role !== 'ADMIN')
  ) {
    const token = uni.getStorageSync('token')
    if (token && (!userData || !userData.role)) {
      loadUserInfoFromApi()
      return
    }

    isStaff.value = false
    uni.showToast({ title: '权限不足', icon: 'none' })
    setTimeout(() => {
      uni.switchTab({ url: '/pages/home/index' })
    }, 1500)
    return
  }

  isStaff.value = true
  loadStats()
  loadQuickUseCatalog()
}

const loadUserInfoFromApi = async () => {
  try {
    const res = await request({ url: '/users/me', method: 'GET' })
    if (res.code === 0 && res.data) {
      uni.setStorageSync('user', res.data)
      refreshCurrentTabBar()
      checkPermission()
    } else {
      throw new Error('Failed to load user info')
    }
  } catch (error) {
    console.error('[StaffWorkbench] Failed to load user info from API:', error)
    uni.showToast({ title: '加载用户信息失败', icon: 'none' })
    setTimeout(() => {
      uni.switchTab({ url: '/pages/home/index' })
    }, 1500)
  }
}

const loadStats = async () => {
  try {
    const response = await request<WorkbenchSummary>({
      url: '/staff/workbench/summary',
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
    todoCounts.value = response.data?.badges || {}
  } catch (error) {
    console.error('[StaffWorkbench] Failed to load stats:', error)
  }
}

const badgeCount = (key: WorkbenchBadgeKey) => Number(todoCounts.value[key] || 0)
// 一个格子可以挂多个待办（生产管理同时算鲜食和补剂），红点是它们相加
const moduleBadge = (module: WorkbenchModule) =>
  (module.badgeKeys || []).reduce((sum, key) => sum + badgeCount(key), 0)
const formatBadge = (count: number) => (count > 99 ? '99+' : String(count))

function goToPurchasing() {
  uni.navigateTo({ url: '/pages/staff-purchasing/index' })
}

function goToFinance() {
  uni.navigateTo({ url: '/pages/staff-finance/index' })
}

function goToProduction() {
  uni.navigateTo({ url: '/pages/staff-production/index' })
}

function goToCustomerDogs() {
  uni.navigateTo({ url: '/pages/staff-customer-service/customers' })
}

function goToInventory() {
  uni.navigateTo({ url: '/pages/staff-inventory/index' })
}

function goToStaffRecipes() {
  uni.navigateTo({ url: '/pages/staff-recipes/index' })
}

function goToReimbursement() {
  uni.navigateTo({ url: '/pages/staff-purchasing/reimbursement/list' })
}

function goToRecipeDesigner() {
  uni.navigateTo({ url: '/pages/recipe-designer/list' })
}

/**
 * 补剂订单与鲜食订单分开成两个入口。
 *
 * 两者的作业方式差别太大：鲜食是「生产 → 烹饪 → 冷链发货」，补剂是
 * 「确认收款 → 分装称重 → 贴标签 → 发货」。混在一个列表里，现场很容易看串。
 */
function goToSupplementOrders() {
  uni.navigateTo({ url: '/pages/staff-supplement-orders/index' })
}

function goToOrderCenter() {
  uni.navigateTo({ url: '/pages/staff-order-center/index' })
}

/**
 * 补剂售后不再单独占一个格子（2026-10-30）。
 *
 * 员工看售后统一走「订单中心」：那里勾「只看售后」能看到这单有没有售后、
 * 是还在处理还是已经结完；点进补剂订单详情有完整的「售后记录」
 * （诉求 / 原因 / 补发单号）。所以这个入口和那个页面一起撤掉了。
 */
const workbenchModules = computed<WorkbenchModule[]>(() => [
  // 财务只给老板（ADMIN）：员工看不到这个入口，后端接口也会 403
  ...(getStoredUser()?.role === 'ADMIN'
    ? [
        {
          key: 'finance',
          title: '财务',
          // 报销图标已被「报销管理」占用；财务用「清单」图标，和收支账本语义更近
          icon: '/static/ui-icons/orders.png',
          onTap: goToFinance,
        },
      ]
    : []),
  {
    key: 'purchasing',
    title: '采购管理',
    icon: '/static/ui-icons/purchasing.png',
    badgeKeys: ['purchasing'],
    onTap: goToPurchasing,
  },
  {
    key: 'production',
    title: '生产管理',
    icon: '/static/ui-icons/production.png',
    // 鲜食待制作 + 补剂待处理，都是「生产」这条线上的活
    badgeKeys: ['production', 'supplementOrders'],
    onTap: goToProduction,
  },
  {
    key: 'orderCenter',
    title: '订单中心',
    icon: '/static/ui-icons/orders.png',
    badgeKeys: ['orders'],
    onTap: goToOrderCenter,
  },
  {
    key: 'customers',
    title: '客户与狗狗',
    icon: '/static/ui-icons/customers.png',
    onTap: goToCustomerDogs,
  },
  {
    key: 'inventory',
    title: '库存管理',
    icon: '/static/ui-icons/inventory.png',
    badgeKeys: ['inventory'],
    onTap: goToInventory,
  },
  {
    key: 'quick-use',
    title: '领用登记',
    icon: '/static/ui-icons/use-register.png',
    accent: true,
    onTap: openQuickUseDrawer,
  },
  {
    key: 'recipes',
    title: '食谱管理',
    icon: '/static/ui-icons/recipes.png',
    onTap: goToStaffRecipes,
  },
  {
    key: 'reimbursement',
    title: '报销管理',
    icon: '/static/ui-icons/reimbursement.png',
    badgeKeys: ['reimbursement'],
    onTap: goToReimbursement,
  },
  {
    key: 'recipe-designer',
    title: '食谱设计器',
    icon: '/static/ui-icons/recipe-designer.png',
    onTap: goToRecipeDesigner,
  },
])
</script>

<style scoped lang="scss">
.staff-workbench {
  min-height: 100vh;
  padding-bottom: 120rpx;
  background: #f0f3e9;
}

.no-permission {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100vh;
  padding: 32rpx;

  .message {
    margin-bottom: 16rpx;
    font-size: 32rpx;
    color: #26261f;
  }

  .hint {
    font-size: 24rpx;
    color: #968f6d;
  }
}

.workbench-container {
  padding: 24rpx;
}

.workbench-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16rpx;
}

.workbench-tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 190rpx;
  padding: 20rpx 12rpx;
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);

  &:active {
    transform: scale(0.98);
  }

  &.accent {
    background: #fffaf0;
    border-color: #e7c98f;
  }
}

.module-icon-shell {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72rpx;
  height: 72rpx;
  margin-bottom: 14rpx;
  background: linear-gradient(160deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  border-radius: 28rpx;
  box-shadow: 0 10rpx 22rpx rgba(30, 58, 47, 0.22);

  &.accent {
    background: linear-gradient(160deg, #b87a2e 0%, #8e5a1d 100%);
  }
}

.quick-use-summary-card {
  margin-top: 20rpx;
  padding: 20rpx 22rpx;
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
}

.quick-use-summary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.quick-use-summary-title-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.quick-use-summary-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.quick-use-summary-count {
  padding: 2rpx 12rpx;
  font-size: 20rpx;
  color: #8e5a1d;
  background: #f9edd8;
  border-radius: 999rpx;
}

.quick-use-summary-actions {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.quick-use-link {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;

  &.muted {
    font-weight: 400;
    color: #7a8a80;
  }
}

.quick-use-summary-list {
  display: flex;
  flex-direction: column;
}

.quick-use-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 14rpx 0;
  border-top: 1rpx solid #eef1e6;
}

.quick-use-summary-left {
  min-width: 0;
  flex: 1;
}

.quick-use-summary-top {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.quick-use-summary-name {
  font-size: 25rpx;
  font-weight: 500;
  color: #1e3a2f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quick-use-summary-delta {
  font-size: 25rpx;
  font-weight: 600;
  color: #a33a2a;
  flex-shrink: 0;
}

.quick-use-summary-meta {
  display: flex;
  align-items: center;
  gap: 8rpx;
  margin-top: 6rpx;
}

.quick-use-purpose-badge {
  padding: 2rpx 10rpx;
  font-size: 20rpx;
  font-weight: 500;
  border-radius: 6rpx;

  &.self {
    color: #1e5c35;
    background: #e8f2ea;
  }

  &.waste {
    color: #8e5a1d;
    background: #fdf0dc;
  }

  &.expired {
    color: #a33a2a;
    background: #fbe9e6;
  }

  &.other {
    color: #4b5b51;
    background: #eef2ec;
  }
}

.quick-use-summary-op,
.quick-use-summary-time {
  font-size: 21rpx;
  color: #7a8a80;
}

.quick-use-undo-btn {
  flex-shrink: 0;
  padding: 6rpx 18rpx;
  font-size: 21rpx;
  color: #8d6b43;
  background: #faf2e3;
  border: 1rpx solid #ebd7b4;
  border-radius: 999rpx;

  &.loading {
    opacity: 0.55;
  }
}

.quick-use-recorded-tag {
  flex-shrink: 0;
  font-size: 21rpx;
  color: #9aa69e;
}

.quick-use-mask {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: rgba(18, 28, 22, 0.45);
}

.quick-use-drawer {
  display: flex;
  flex-direction: column;
  max-height: 84vh;
  padding: 16rpx 26rpx calc(32rpx + env(safe-area-inset-bottom));
  background: #fbfcf7;
  border-radius: 36rpx 36rpx 0 0;
  box-sizing: border-box;
}

.drawer-grabber {
  align-self: center;
  width: 72rpx;
  height: 8rpx;
  margin-bottom: 14rpx;
  background: #d9dfd2;
  border-radius: 999rpx;
}

.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 18rpx;
}

.drawer-head-left {
  min-width: 0;
}

.drawer-title-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.drawer-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.drawer-session-badge {
  padding: 2rpx 14rpx;
  font-size: 20rpx;
  font-weight: 500;
  color: #1f6b3a;
  background: #e4f0e6;
  border-radius: 999rpx;
}

.drawer-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #7a8a80;
}

.drawer-close {
  padding: 6rpx 12rpx;
  font-size: 24rpx;
  color: #7a8a80;
}

.drawer-mode-switch {
  display: flex;
  gap: 8rpx;
  padding: 6rpx;
  margin-bottom: 16rpx;
  background: #eef2ec;
  border-radius: 999rpx;
}

.drawer-mode-tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  height: 62rpx;
  font-size: 25rpx;
  font-weight: 500;
  color: #536358;
  border-radius: 999rpx;

  &.active {
    color: #1e3a2f;
    font-weight: 600;
    background: #fff;
    box-shadow: 0 2rpx 8rpx rgba(30, 58, 47, 0.08);
  }
}

.drawer-mode-count {
  min-width: 32rpx;
  height: 32rpx;
  padding: 0 10rpx;
  font-size: 20rpx;
  font-weight: 600;
  line-height: 32rpx;
  color: #8e5a1d;
  text-align: center;
  background: #fdf0dc;
  border-radius: 999rpx;
}

.waste-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 12rpx;
}

.waste-toolbar-tip {
  font-size: 22rpx;
  color: #6c7c71;
}

.waste-select-all {
  flex-shrink: 0;
  padding: 6rpx 18rpx;
  font-size: 22rpx;
  font-weight: 500;
  color: #1e3a2f;
  background: #eaf1e8;
  border-radius: 999rpx;
}

.waste-list {
  min-height: 320rpx;
  max-height: 44vh;
}

.waste-check-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 20rpx 4rpx;
  border-bottom: 1rpx solid #eef2ec;

  &:last-child {
    border-bottom: none;
  }

  &.checked {
    background: #fdfaf3;
  }
}

.waste-checkbox {
  width: 40rpx;
  height: 40rpx;
  border-radius: 12rpx;
  border: 2rpx solid #c4cfc6;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: #fff;

  &.checked {
    background: #8e5a1d;
    border-color: #8e5a1d;
  }
}

.waste-checkbox-mark {
  font-size: 24rpx;
  font-weight: 700;
  color: #fff;
}

.waste-row-info {
  min-width: 0;
  flex: 1;
}

.waste-row-title-line {
  display: flex;
  align-items: center;
  gap: 8rpx;
  min-width: 0;
}

.waste-purchased-tag {
  flex-shrink: 0;
  padding: 2rpx 10rpx;
  font-size: 19rpx;
  font-weight: 500;
  color: #1f6b3a;
  background: #e4f0e6;
  border-radius: 6rpx;
}

.waste-row-name {
  font-size: 28rpx;
  font-weight: 500;
  color: #1e3a2f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.waste-row-meta {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #7a8a80;
}

.waste-row-remain {
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 500;
  color: #6c7c71;
}

.waste-row-qty-box {
  display: flex;
  align-items: center;
  gap: 6rpx;
  padding: 6rpx 14rpx;
  background: #fff;
  border: 1rpx solid #d9b88c;
  border-radius: 12rpx;
  flex-shrink: 0;
}

.waste-row-qty-input {
  width: 112rpx;
  height: 44rpx;
  font-size: 26rpx;
  font-weight: 600;
  color: #8e5a1d;
  text-align: right;
}

.waste-row-qty-unit {
  font-size: 22rpx;
  color: #8e5a1d;
}

.waste-note-wrap {
  margin-top: 14rpx;
}

.waste-submit-btn {
  background: #8e5a1d;
}

.drawer-search-box {
  position: relative;
  margin-bottom: 14rpx;
}

.drawer-search-input {
  height: 70rpx;
  padding: 0 64rpx 0 24rpx;
  font-size: 26rpx;
  color: #1e3a2f;
  background: #fff;
  border: 1rpx solid #dfe5da;
  border-radius: 999rpx;
}

.drawer-search-clear {
  position: absolute;
  top: 50%;
  right: 18rpx;
  width: 38rpx;
  height: 38rpx;
  line-height: 36rpx;
  text-align: center;
  font-size: 26rpx;
  color: #5f6f64;
  background: #e5eae2;
  border-radius: 999rpx;
  transform: translateY(-50%);
}

.drawer-type-tabs {
  display: flex;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.drawer-type-chip {
  padding: 8rpx 24rpx;
  font-size: 24rpx;
  color: #4b5b51;
  background: #eef2ec;
  border-radius: 999rpx;

  &.active {
    color: #fbfcf7;
    font-weight: 500;
    background: #1e3a2f;
  }
}

.drawer-frequent {
  margin-bottom: 14rpx;
}

.drawer-section-label {
  display: block;
  margin-bottom: 8rpx;
  font-size: 22rpx;
  color: #7a8a80;
}

.drawer-frequent-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.drawer-freq-chip {
  padding: 8rpx 20rpx;
  font-size: 23rpx;
  color: #1e3a2f;
  background: #fff;
  border: 1rpx solid #d9e1d5;
  border-radius: 999rpx;
}

.drawer-catalog-list {
  flex: 1;
  min-height: 420rpx;
  max-height: 54vh;
  padding: 0 20rpx;
  background: #fff;
  border: 1rpx solid #e4e9df;
  border-radius: 24rpx;
  box-sizing: border-box;
}

.drawer-empty {
  padding: 80rpx 0;
  font-size: 24rpx;
  color: #8d9991;
  text-align: center;
}

.drawer-catalog-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding: 20rpx 4rpx;
  border-bottom: 1rpx solid #eef2ec;

  &:last-child {
    border-bottom: none;
  }
}

.catalog-row-left {
  min-width: 0;
  flex: 1;
}

.catalog-row-main {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
}

.catalog-type-tag {
  padding: 2rpx 10rpx;
  font-size: 20rpx;
  color: #4b5b51;
  background: #eef2ec;
  border-radius: 8rpx;
  flex-shrink: 0;

  &.selected {
    color: #355444;
    background: #e3ece0;
  }
}

.catalog-name {
  font-size: 27rpx;
  font-weight: 500;
  color: #1e3a2f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.catalog-spec {
  display: block;
  margin-top: 4rpx;
  font-size: 21rpx;
  color: #86948a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.catalog-row-right {
  display: flex;
  align-items: center;
  gap: 6rpx;
  flex-shrink: 0;
}

.catalog-stock {
  font-size: 23rpx;
  color: #6c7c71;

  &.negative {
    font-weight: 600;
    color: #a33a2a;
  }
}

.catalog-chevron {
  font-size: 28rpx;
  color: #b5bfb8;
}

.drawer-fill-body {
  max-height: 58vh;
}

.drawer-selected-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 22rpx;
  margin-bottom: 22rpx;
  background: #f3f7f0;
  border: 1rpx solid #dce6d8;
  border-radius: 22rpx;
}

.drawer-selected-info {
  min-width: 0;
  flex: 1;
}

.drawer-selected-name {
  font-size: 29rpx;
  font-weight: 600;
  color: #1e3a2f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drawer-selected-meta {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #64756a;
}

.drawer-selected-stock {
  font-weight: 600;
  color: #1e3a2f;
}

.drawer-change-btn {
  flex-shrink: 0;
  padding: 8rpx 22rpx;
  font-size: 22rpx;
  font-weight: 500;
  color: #1e3a2f;
  background: #fff;
  border: 1rpx solid #d6dfd2;
  border-radius: 999rpx;
}

.drawer-field-block {
  margin-bottom: 22rpx;
}

.drawer-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10rpx;
}

.drawer-field-label {
  font-size: 23rpx;
  font-weight: 500;
  color: #5f6f64;
}

.drawer-field-sub,
.drawer-cost-hint {
  font-size: 21rpx;
  color: #7a8a80;
}

.drawer-qty-shell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 88rpx;
  padding: 0 24rpx;
  background: #fff;
  border: 1rpx solid #cfd8cc;
  border-radius: 20rpx;

  &.warn {
    border: 2rpx solid #c85a4a;
  }
}

.drawer-amount-input {
  flex: 1;
  font-size: 38rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.drawer-unit {
  margin-left: 12rpx;
  font-size: 26rpx;
  font-weight: 500;
  color: #5f6f64;
}

.drawer-neg-warn {
  display: flex;
  align-items: flex-start;
  gap: 8rpx;
  margin-top: 10rpx;
  padding: 12rpx 18rpx;
  background: #fdf1ef;
  border: 1rpx solid #f2cbc4;
  border-radius: 16rpx;
}

.drawer-neg-warn-icon {
  font-size: 22rpx;
  font-weight: 700;
  color: #a33a2a;
}

.drawer-neg-warn-text {
  font-size: 22rpx;
  line-height: 1.45;
  color: #a33a2a;
}

.drawer-quick-vals {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
}

.drawer-quick-label {
  font-size: 22rpx;
  color: #7a8a80;
}

.drawer-quick-btn {
  padding: 10rpx 20rpx;
  font-size: 23rpx;
  font-weight: 500;
  color: #45564b;
  background: #eef2ec;
  border: 1rpx solid transparent;
  border-radius: 12rpx;

  &.active {
    font-weight: 600;
    color: #1e3a2f;
    background: #e6f0e8;
    border-color: #1e3a2f;
  }
}

.drawer-purpose-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12rpx;
}

.drawer-reason-chip {
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24rpx;
  color: #5f6f64;
  background: #f3f6f0;
  border: 1rpx solid #dfe5da;
  border-radius: 999rpx;

  &.active {
    font-weight: 600;
    color: #8e5a1d;
    background: #fdf1dc;
    border-color: #e4bd77;
  }
}

.drawer-note-input {
  height: 70rpx;
  padding: 0 20rpx;
  font-size: 24rpx;
  color: #1e3a2f;
  background: #fff;
  border: 1rpx solid #dfe5da;
  border-radius: 16rpx;
}

.drawer-actions-row {
  display: flex;
  gap: 16rpx;
  padding-top: 16rpx;
  padding-bottom: 6rpx;
  flex-shrink: 0;
}

.drawer-continue-btn {
  width: 38%;
  height: 84rpx;
  line-height: 82rpx;
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
  background: #fbfcf7;
  border: 2rpx solid #1e3a2f;
  border-radius: 999rpx;
  margin: 0;

  &[disabled] {
    opacity: 0.4;
  }
}

.drawer-submit-btn {
  flex: 1;
  height: 84rpx;
  line-height: 84rpx;
  font-size: 27rpx;
  font-weight: 600;
  color: #fbfcf7;
  background: #1e3a2f;
  border-radius: 999rpx;
  margin: 0;

  &[disabled] {
    opacity: 0.4;
  }
}

.module-icon {
  width: 48rpx;
  height: 48rpx;
}

.module-title {
  font-size: 26rpx;
  color: #26261f;
  text-align: center;
}

.module-badge {
  position: absolute;
  top: 12rpx;
  right: 12rpx;
  min-width: 32rpx;
  height: 32rpx;
  padding: 0 8rpx;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  color: #fff;
  text-align: center;
  background: #b4553f;
  border-radius: 999rpx;
}
</style>
