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

      <!-- 今日顺手领用记录摘要（有记录时展示，免打扰） -->
      <view v-if="todayInternalUseRecords.length > 0" class="quick-use-summary-card">
        <view class="quick-use-summary-head">
          <view class="quick-use-summary-title-wrap">
            <text class="quick-use-summary-title">今日顺手领用</text>
            <text class="quick-use-summary-count">{{ todayInternalUseRecords.length }} 笔</text>
          </view>
          <view class="quick-use-summary-actions">
            <text class="quick-use-link" @tap="openQuickUseDrawer">+ 记一笔</text>
            <text class="quick-use-link muted" @tap="goToAdjustments">全部</text>
          </view>
        </view>
        <view class="quick-use-summary-list">
          <view
            v-for="record in todayInternalUseRecords.slice(0, 5)"
            :key="record.id"
            class="quick-use-summary-row"
          >
            <text class="quick-use-summary-text">
              {{ record.ingredientName }} {{ record.deltaG }}{{ record.stockUnitLabel }}（{{ record.reason }}）
            </text>
            <text class="quick-use-summary-time">{{ formatRecordTime(record.createdAt) }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 顺手记一笔内部领用：半屏抽屉 -->
    <view v-if="quickUseDrawerOpen" class="quick-use-mask" @tap="closeQuickUseDrawer">
      <view class="quick-use-drawer" @tap.stop>
        <view class="drawer-head">
          <view>
            <text class="drawer-title">顺手记一笔内部领用</text>
            <text class="drawer-sub">免审批 · 不进顾客成本，常用一键点选</text>
          </view>
          <text class="drawer-close" @tap="closeQuickUseDrawer">关闭</text>
        </view>

        <view class="drawer-search-box">
          <input
            v-model="quickUseKeyword"
            class="drawer-search-input"
            placeholder="搜索全部原料（如：鸡蛋、三文鱼、大米…）"
            confirm-type="search"
          />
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

        <view
          v-if="!quickUseKeyword.trim() && quickUseTypeFilter === 'ALL' && frequentQuickUseItems.length > 0"
          class="drawer-frequent"
        >
          <text class="drawer-section-label">高频常用：</text>
          <view class="drawer-frequent-tags">
            <view
              v-for="item in frequentQuickUseItems"
              :key="'freq-' + item.ingredientId"
              class="drawer-freq-chip"
              :class="{ active: selectedQuickUseId === item.ingredientId }"
              @tap="selectQuickUseItem(item)"
            >
              <text>{{ item.name }}</text>
            </view>
          </view>
        </view>

        <scroll-view scroll-y class="drawer-catalog-list">
          <view v-if="quickUseLoading" class="drawer-empty">正在加载原料目录…</view>
          <view v-else-if="filteredQuickUseItems.length === 0" class="drawer-empty">没有匹配的原料</view>
          <view
            v-else
            v-for="item in filteredQuickUseItems"
            :key="item.ingredientId"
            class="drawer-catalog-row"
            :class="{ active: selectedQuickUseId === item.ingredientId }"
            @tap="selectQuickUseItem(item)"
          >
            <view class="catalog-row-left">
              <text class="catalog-type-tag">{{ formatQuickUseTypeLabel(item.type) }}</text>
              <text class="catalog-name">{{ item.name }}</text>
            </view>
            <text
              class="catalog-stock"
              :class="{ selected: selectedQuickUseId === item.ingredientId }"
            >
              {{
                selectedQuickUseId === item.ingredientId
                  ? '✓ 已选'
                  : `余 ${formatStockQty(item.onHandQuantityG)}${item.stockUnitLabel}`
              }}
            </text>
          </view>
        </scroll-view>

        <view v-if="selectedQuickUseItem" class="drawer-footer">
          <view class="drawer-amount-row">
            <text class="drawer-selected-name">{{ selectedQuickUseItem.name }}</text>
            <view class="drawer-amount-input-wrap">
              <input
                v-model="quickUseAmount"
                class="drawer-amount-input"
                type="digit"
                placeholder="0"
              />
              <text class="drawer-unit">{{ selectedQuickUseItem.stockUnitLabel }}</text>
            </view>
          </view>

          <view class="drawer-quick-vals">
            <text class="drawer-quick-label">快填：</text>
            <view
              v-for="val in selectedQuickFillValues"
              :key="'qv-' + val"
              class="drawer-quick-btn"
              @tap="setQuickUseAmount(val)"
            >
              <text>{{ val }}{{ selectedQuickUseItem.stockUnitLabel }}</text>
            </view>
          </view>

          <view class="drawer-reason-row">
            <text class="drawer-quick-label">用途：</text>
            <view
              v-for="reason in quickUseReasons"
              :key="reason"
              class="drawer-reason-chip"
              :class="{ active: quickUseReason === reason }"
              @tap="quickUseReason = reason"
            >
              <text>{{ reason }}</text>
            </view>
          </view>

          <button
            class="drawer-submit-btn"
            :disabled="quickUseSubmitting || !(Number(quickUseAmount) > 0)"
            @tap="submitQuickUse"
          >
            {{
              quickUseSubmitting
                ? '记账中...'
                : `确认扣减（${selectedQuickUseItem.name} -${quickUseAmount || 0}${selectedQuickUseItem.stockUnitLabel}）`
            }}
          </button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { getStoredUser } from '../../utils/account'
import { refreshCurrentTabBar } from '../../utils/tabbar'
import {
  createInternalUseBatch,
  formatQuickUseTypeLabel,
  generateInternalUseRequestId,
  getQuickFillValues,
  getQuickUseCatalog,
  type InternalUseRecordItem,
  type QuickUseCatalogItem,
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

// 顺手记领用状态
const quickUseDrawerOpen = ref(false)
const quickUseLoading = ref(false)
const quickUseSubmitting = ref(false)
const quickUseCatalog = ref<QuickUseCatalogItem[]>([])
const todayInternalUseRecords = ref<InternalUseRecordItem[]>([])
const quickUseKeyword = ref('')
const quickUseTypeFilter = ref<'ALL' | 'FOOD' | 'SUPPLEMENT' | 'PACKAGING'>('ALL')
const selectedQuickUseId = ref('')
const quickUseAmount = ref('')
const quickUseReason = ref('员工自用')
const quickUseRequestId = ref('')

const quickUseTypeOptions: Array<{
  value: 'ALL' | 'FOOD' | 'SUPPLEMENT' | 'PACKAGING'
  label: string
}> = [
  { value: 'ALL', label: '全部' },
  { value: 'FOOD', label: '食材' },
  { value: 'SUPPLEMENT', label: '补剂' },
  { value: 'PACKAGING', label: '包材' },
]

const quickUseReasons = ['员工自用', '狗狗临时加餐', '研发试菜']

const frequentQuickUseItems = computed(() => {
  const withHistory = quickUseCatalog.value.filter(
    (item) => item.recentInternalUseCount > 0,
  )
  if (withHistory.length > 0) {
    return withHistory.slice(0, 6)
  }
  return quickUseCatalog.value
    .filter((item) => item.type === 'FOOD')
    .slice(0, 6)
})

const filteredQuickUseItems = computed(() => {
  const kw = quickUseKeyword.value.trim().toLowerCase()
  return quickUseCatalog.value.filter((item) => {
    if (
      quickUseTypeFilter.value !== 'ALL' &&
      item.type !== quickUseTypeFilter.value
    ) {
      return false
    }
    if (kw) {
      const hay = `${item.name} ${item.brand || ''} ${item.productModel || ''}`.toLowerCase()
      return hay.includes(kw)
    }
    return true
  })
})

const selectedQuickUseItem = computed(() => {
  if (!selectedQuickUseId.value) return quickUseCatalog.value[0] || null
  return (
    quickUseCatalog.value.find(
      (item) => item.ingredientId === selectedQuickUseId.value,
    ) ||
    quickUseCatalog.value[0] ||
    null
  )
})

const selectedQuickFillValues = computed(() =>
  getQuickFillValues(
    selectedQuickUseItem.value?.stockUnitLabel,
    selectedQuickUseItem.value?.baseUnit,
  ),
)

const formatStockQty = (value: number) => {
  const num = Number(value || 0)
  return Number.isInteger(num) ? String(num) : num.toFixed(1)
}

const formatRecordTime = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const loadQuickUseCatalog = async () => {
  quickUseLoading.value = true
  try {
    const data = await getQuickUseCatalog()
    quickUseCatalog.value = data.items || []
    todayInternalUseRecords.value = data.todayRecords || []
    if (!selectedQuickUseId.value && quickUseCatalog.value.length > 0) {
      selectQuickUseItem(quickUseCatalog.value[0])
    }
  } catch (error) {
    console.error('[StaffWorkbench] Failed to load quick use catalog:', error)
  } finally {
    quickUseLoading.value = false
  }
}

const openQuickUseDrawer = async () => {
  quickUseDrawerOpen.value = true
  quickUseRequestId.value = generateInternalUseRequestId('wb')
  await loadQuickUseCatalog()
}

const closeQuickUseDrawer = () => {
  quickUseDrawerOpen.value = false
}

const selectQuickUseItem = (item: QuickUseCatalogItem) => {
  selectedQuickUseId.value = item.ingredientId
  const presets = getQuickFillValues(item.stockUnitLabel, item.baseUnit)
  quickUseAmount.value = String(presets[1] ?? presets[0] ?? '')
}

// 快填 = 设为这个数（不累加，防止连点出错）
const setQuickUseAmount = (val: number) => {
  quickUseAmount.value = String(val)
}

const submitQuickUse = async () => {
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
      reason: quickUseReason.value,
      items: [
        {
          ingredientId: item.ingredientId,
          quantity: qty,
        },
      ],
    })
    uni.showToast({
      title: `已记账：${item.name} -${qty}${item.stockUnitLabel}`,
      icon: 'success',
    })
    quickUseRequestId.value = generateInternalUseRequestId('wb')
    quickUseDrawerOpen.value = false
    await loadQuickUseCatalog()
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '记账失败，请重试',
      icon: 'none',
    })
  } finally {
    quickUseSubmitting.value = false
  }
}

function goToAdjustments() {
  uni.navigateTo({ url: '/pages/staff-inventory/adjustments' })
}

onMounted(() => {
  checkPermission()
})

onShow(() => {
  refreshCurrentTabBar()
  checkPermission()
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
    title: '顺手记领用',
    icon: '/static/ui-icons/inventory.png',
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
  padding: 10rpx 0;
  border-top: 1rpx solid #eef1e6;
}

.quick-use-summary-text {
  font-size: 24rpx;
  color: #2c3a32;
}

.quick-use-summary-time {
  font-size: 22rpx;
  color: #8d9991;
}

.quick-use-mask {
  position: fixed;
  inset: 0;
  z-index: 99;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: rgba(18, 28, 22, 0.45);
}

.quick-use-drawer {
  display: flex;
  flex-direction: column;
  max-height: 84vh;
  padding: 28rpx 26rpx calc(28rpx + env(safe-area-inset-bottom));
  background: #fbfcf7;
  border-radius: 32rpx 32rpx 0 0;
  box-sizing: border-box;
}

.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 18rpx;
}

.drawer-title {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.drawer-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #7a8a80;
}

.drawer-close {
  padding: 6rpx 12rpx;
  font-size: 24rpx;
  color: #7a8a80;
}

.drawer-search-box {
  margin-bottom: 14rpx;
}

.drawer-search-input {
  height: 68rpx;
  padding: 0 24rpx;
  font-size: 26rpx;
  color: #1e3a2f;
  background: #fff;
  border: 1rpx solid #dfe5da;
  border-radius: 999rpx;
}

.drawer-type-tabs {
  display: flex;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.drawer-type-chip {
  padding: 8rpx 22rpx;
  font-size: 24rpx;
  color: #4b5b51;
  background: #eef2ec;
  border-radius: 999rpx;

  &.active {
    color: #fbfcf7;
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
  padding: 8rpx 18rpx;
  font-size: 24rpx;
  color: #1e3a2f;
  background: #fff;
  border: 1rpx solid #d9e1d5;
  border-radius: 999rpx;

  &.active {
    color: #fbfcf7;
    background: #1e3a2f;
    border-color: #1e3a2f;
  }
}

.drawer-catalog-list {
  flex: 1;
  min-height: 220rpx;
  max-height: 380rpx;
  margin-bottom: 16rpx;
  padding: 0 18rpx;
  background: #fff;
  border: 1rpx solid #e4e9df;
  border-radius: 20rpx;
  box-sizing: border-box;
}

.drawer-empty {
  padding: 60rpx 0;
  font-size: 24rpx;
  color: #8d9991;
  text-align: center;
}

.drawer-catalog-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 6rpx;
  border-bottom: 1rpx solid #eef2ec;

  &:last-child {
    border-bottom: none;
  }

  &.active {
    background: #f3f7f0;
  }
}

.catalog-row-left {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.catalog-type-tag {
  padding: 2rpx 10rpx;
  font-size: 20rpx;
  color: #4b5b51;
  background: #eef2ec;
  border-radius: 8rpx;
  flex-shrink: 0;
}

.catalog-name {
  font-size: 26rpx;
  font-weight: 500;
  color: #1e3a2f;
}

.catalog-stock {
  font-size: 22rpx;
  color: #7a8a80;
  flex-shrink: 0;

  &.selected {
    font-weight: 600;
    color: #1e3a2f;
  }
}

.drawer-footer {
  padding-top: 14rpx;
  border-top: 1rpx solid #e5e8d4;
}

.drawer-amount-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.drawer-selected-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.drawer-amount-input-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.drawer-amount-input {
  width: 170rpx;
  height: 64rpx;
  padding: 0 18rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #1e3a2f;
  text-align: right;
  background: #fff;
  border: 1rpx solid #cfd8cc;
  border-radius: 14rpx;
}

.drawer-unit {
  font-size: 24rpx;
  color: #5f6f64;
}

.drawer-quick-vals,
.drawer-reason-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-bottom: 14rpx;
}

.drawer-quick-label {
  font-size: 22rpx;
  color: #7a8a80;
}

.drawer-quick-btn {
  padding: 8rpx 18rpx;
  font-size: 22rpx;
  color: #1e3a2f;
  background: #eef2ec;
  border-radius: 12rpx;
}

.drawer-reason-chip {
  padding: 8rpx 20rpx;
  font-size: 22rpx;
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

.drawer-submit-btn {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #fbfcf7;
  background: #1e3a2f;
  border-radius: 999rpx;

  &[disabled] {
    opacity: 0.45;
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
