<template>
  <view class="page" :class="{ 'with-merge-bar': mergeMode }">
    <!-- 顶部白底控制区：搜索 + 筛选抽屉入口 + 代客下单 + 两层精简筛选 -->
    <view class="control-deck">
      <!-- 顶行：一体化搜索 + 筛选抽屉按钮 + 管理员代客下单 -->
      <view class="top-bar">
        <view class="search-input-wrap">
          <view class="icon-search">
            <view class="icon-search-ring"></view>
            <view class="icon-search-handle"></view>
          </view>
          <input
            class="search-input"
            v-model="searchKeyword"
            placeholder="订单号 / 姓名 / 手机号 / 狗狗名"
            placeholder-class="search-placeholder"
            confirm-type="search"
            @confirm="performSearch"
          />
          <text v-if="searchKeyword" class="search-clear" @tap.stop="clearSearchKeyword">×</text>
          <text v-if="searchKeyword" class="search-inline-btn" @tap.stop="performSearch">搜索</text>
        </view>

        <view
          class="filter-drawer-btn"
          :class="{ active: secondaryFilterCount > 0 }"
          @tap="openFilterDrawer"
        >
          <view class="icon-funnel">
            <view class="icon-funnel-line l1"></view>
            <view class="icon-funnel-line l2"></view>
            <view class="icon-funnel-line l3"></view>
          </view>
          <text class="filter-drawer-text">筛选</text>
          <text v-if="secondaryFilterCount > 0" class="filter-drawer-badge">
            {{ secondaryFilterCount }}
          </text>
        </view>

        <!-- 代客下单（2026-11-08，老板要求）：只给管理员 -->
        <view
          v-if="isAdmin"
          class="assist-btn"
          hover-class="assist-btn-hover"
          @tap="openAssistedOrder"
        >
          代客下单
        </view>
      </view>

      <!-- 第 1 层：五项并列下划线主分类（合并原业务大类 + 鲜食子筛选，一屏排满不滚动） -->
      <view class="type-tabs">
        <view
          v-for="tab in PRIMARY_TABS"
          :key="tab.key"
          class="type-tab"
          :class="[tab.className, { active: !mergeMode && primaryTab === tab.key }]"
          @tap="switchPrimaryTab(tab.key)"
        >
          <text class="type-tab-label">{{ tab.label }}</text>
          <view v-if="!mergeMode && primaryTab === tab.key" class="type-tab-bar"></view>
        </view>
      </view>

      <!-- 第 2 层：高频快捷开关（带实时单数）+ 按实操频率排序的订单阶段 -->
      <scroll-view class="quick-strip" scroll-x :show-scrollbar="false">
        <view class="quick-strip-inner">
          <view
            v-if="type !== 'CUSTOM_RECIPE'"
            class="ready-today-toggle"
            :class="{ active: onlyReadyToShipToday }"
            @tap="toggleReadyToShipToday"
          >
            <text class="quick-label">今日可发</text>
            <text v-if="readyTodayCount > 0" class="quick-count">{{ readyTodayCount }}</text>
          </view>

          <view
            class="aftersale-toggle"
            :class="{ active: onlyAftersale }"
            @tap="toggleAftersale"
          >
            <text class="quick-label">售后</text>
            <text v-if="aftersaleCount > 0" class="quick-count">{{ aftersaleCount }}</text>
          </view>

          <view class="quick-divider"></view>

          <view
            v-for="tab in visibleStatusTabs"
            :key="tab.value || 'ALL'"
            class="status-tab"
            :class="{ active: status === tab.value }"
            @tap="switchStatus(tab.value)"
          >
            {{ tab.label }}
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- 列表轻工具条（位于浅灰画布上）：筛选与批量操作彻底分离 -->
    <view v-if="mergeMode" class="merge-banner-wrap">
      <view class="merge-banner">
        <view class="merge-banner-left">
          <view class="merge-dot"></view>
          <text class="merge-banner-text">合并模式：请点选同顾客待发货鲜食</text>
        </view>
        <text class="merge-toggle active" @tap="toggleMergeMode">取消</text>
      </view>
    </view>
    <view v-else class="utility-row">
      <view class="utility-left">
        <text class="total">共 {{ total }} 单</text>
        <view
          v-if="selfUseScope !== 'ALL'"
          class="active-scope-chip"
          :class="{ 'is-self-use': selfUseScope === 'SELF_USE_ONLY' }"
          @tap="switchSelfUseScope('ALL')"
        >
          <text>{{ selfUseScopeLabel }}</text>
          <text class="active-scope-x">×</text>
        </view>
      </view>
      <view class="merge-toggle" @tap="toggleMergeMode">
        <view class="icon-merge"></view>
        <text>合并发货</text>
      </view>
    </view>

    <!-- 订单列表 -->
    <view class="list-wrap">
      <view v-if="loading" class="state">加载中…</view>
      <template v-else>
        <view
          v-for="item in items"
          :key="`${item.type}-${item.id}`"
          class="order-card"
          :class="[
            typeClass(item.type),
            {
              'is-picked': mergeMode && selectedOrderIds.includes(item.id),
              'is-unmergeable': mergeMode && !canMergeItem(item),
            },
          ]"
          @tap="onCardTap(item)"
        >
          <view class="type-bar"></view>
          <!-- 选择态下的勾：已经选中的永远能取消，没选中的只有待发货鲜食能勾 -->
          <view
            v-if="mergeMode"
            class="pick-badge"
            :class="{ on: selectedOrderIds.includes(item.id) }"
          ></view>

          <!-- 行 1：业务标签 + 试吃标签 + 单号 | 真实阶段 -->
          <view class="order-top" :class="{ 'with-pick': mergeMode }">
            <view class="order-left">
              <text class="type-tag">{{ typeLabel(item.type) }}</text>
              <text
                v-if="item.type === 'FOOD' && item.subtypeLabel === '试吃装'"
                class="tasting-inline-tag is-tasting"
              >
                试吃装
              </text>
              <text class="order-no">{{ item.orderNo }}</text>
            </view>
            <text class="status">{{ item.stageLabel || item.statusLabel }}</text>
          </view>

          <!-- 行 2：食谱名 + 金额（金额右对齐，给底部时间行腾出整行空间） -->
          <view
            v-if="item.recipeName || item.isSelfUse || item.amountTotal !== null"
            class="order-main"
          >
            <text v-if="item.recipeName" class="recipe-name">{{ item.recipeName }}</text>
            <view v-else class="recipe-spacer"></view>
            <text v-if="item.isSelfUse" class="amount amount--self-use">
              内部自用 ¥0.00
            </text>
            <text v-else-if="item.amountTotal !== null" class="amount">
              ¥{{ Number(payableAmount(item) || 0).toFixed(2) }}
            </text>
          </view>

          <!-- 行 3：姓名 · 狗狗名 · 分装规格 -->
          <view
            v-if="item.customerName || item.dogName || foodSpecLabel(item)"
            class="order-people"
          >
            <text v-if="item.customerName" class="person">{{ item.customerName }}</text>
            <text v-if="item.customerName && item.dogName" class="person-sep">·</text>
            <text v-if="item.dogName" class="person">{{ item.dogName }}</text>
            <template v-if="foodSpecLabel(item)">
              <text v-if="item.customerName || item.dogName" class="person-sep">·</text>
              <text class="person spec">{{ foodSpecLabel(item) }}</text>
            </template>
          </view>

          <!-- 退款明细（原价 + 已退）：仅退款单出现 -->
          <view v-if="item.refundState === 'PARTIAL'" class="refund-line">
            <text class="refund-line-text">
              原价 ¥{{ Number(item.amountTotal || 0).toFixed(2) }} · 已退 ¥{{ Number(item.refundAmount || 0).toFixed(2) }}
            </text>
          </view>
          <view v-else-if="item.refundState === 'FULL'" class="refund-line">
            <text class="refund-line-text">
              原价 ¥{{ Number(item.amountTotal || 0).toFixed(2) }} · 已全额退回
            </text>
          </view>

          <!-- 特殊 / 异常标签行：仅售后、退款、赠送、自用出现；普通单直接省去这一行 -->
          <view v-if="hasAlertTags(item)" class="tags-row">
            <text
              v-if="item.aftersaleLabel && item.aftersaleLabel !== item.stageLabel"
              class="mini-tag"
              :class="item.hasOpenAftersale ? 'aftersale' : 'aftersale-closed'"
            >
              {{ item.aftersaleLabel }}
            </text>
            <text v-if="item.refundState === 'FULL'" class="mini-tag refund">已全额退款</text>
            <text v-else-if="item.refundState === 'PARTIAL'" class="mini-tag refund">
              {{ refundTagText(item) }}
            </text>
            <text v-else-if="hasPendingRefund(item)" class="mini-tag refund-pending">
              {{
                Number(item.refundAmount || 0) + Number(item.refundPendingAmount || 0) + 0.005 >=
                Number(item.amount || 0)
                  ? '退款处理中 · 到账后自动取消'
                  : '部分退款处理中'
              }}
            </text>
            <text
              v-if="isAdmin && item.needsRefundReview"
              class="mini-tag refund-review"
            >
              退款待审核
            </text>
            <text v-if="item.isGift" class="mini-tag gift">赠送</text>
            <text v-if="item.isSelfUse" class="mini-tag self-use">自用</text>
          </view>

          <!-- 统一单行时间与发货进度条：下单时间 + 预计发货 + 今日可发/逾期/等待标签 -->
          <view class="schedule-row">
            <view class="schedule-left">
              <text class="time-label">下单</text>
              <text class="schedule-time">{{ formatTimeCompact(item.createdAt) }}</text>
              <template v-if="showExpectedShipDate(item)">
                <text class="schedule-sep">|</text>
                <text class="schedule-eta">预计发 {{ String(item.expectedShippingDate).slice(5, 10) }}</text>
              </template>
            </view>
            <text
              v-if="shippingBadgeFor(item)"
              class="mini-tag ship-inline-badge"
              :class="shippingBadgeFor(item)!.className"
            >
              {{ shippingBadgeFor(item)!.label }}
            </text>
          </view>

          <!-- 入口：没东西可看就整块不出现，不置灰；合并勾选态收起 -->
          <view
            v-if="!mergeMode && (canShipItem(item) || canOpenRecipe(item) || canOpenDog(item))"
            class="order-actions"
          >
            <text v-if="canShipItem(item)" class="entry primary" @tap.stop="openShip(item)">发货</text>
            <text v-if="canOpenRecipe(item)" class="entry" @tap.stop="openRecipe(item)">
              {{ recipeEntryLabel(item) }}
            </text>
            <text v-if="canOpenDog(item)" class="entry" @tap.stop="openDog(item)">看狗狗</text>
          </view>
        </view>

        <view v-if="items.length === 0" class="state">
          <text class="state-text">没有符合条件的订单</text>
          <text
            v-if="hasAnyActiveFilter"
            class="state-reset"
            @tap="resetAllFilters"
          >
            清空筛选
          </text>
        </view>
        <view v-if="hasMore" class="load-more" @tap="loadMore">加载更多</view>
      </template>
    </view>

    <!-- 合并发货：底部操作条 -->
    <view v-if="mergeMode" class="merge-bar">
      <view class="merge-bar-info">
        <text class="merge-bar-count">已选 {{ selectedOrderIds.length }} 单</text>
        <text class="merge-bar-hint">同一顾客、同一收货地址才能合并</text>
      </view>
      <button
        class="merge-bar-btn"
        :class="{ 'is-disabled': selectedOrderIds.length === 0 }"
        :disabled="selectedOrderIds.length === 0"
        @tap="startMergeShipment"
      >
        去发货
      </button>
    </view>

    <!-- 更多筛选底部抽屉（方案一）：单据归属 + 重点关注 + 订单阶段网格 -->
    <view v-if="filterDrawerVisible" class="drawer-mask" @tap="closeFilterDrawer">
      <view class="drawer-sheet" @tap.stop>
        <view class="drawer-head">
          <text class="drawer-title">更多筛选</text>
          <text class="drawer-close" @tap="closeFilterDrawer">×</text>
        </view>

        <scroll-view class="drawer-body" scroll-y>
          <!-- 单据归属（原第 5 层）：全部 / 仅付费单 / 仅自用单 -->
          <view class="drawer-section">
            <text class="drawer-section-title">单据归属</text>
            <view class="drawer-grid-3">
              <view
                v-for="opt in SELF_USE_SCOPE_OPTIONS"
                :key="opt.value"
                class="drawer-chip"
                :class="{ active: selfUseScope === opt.value }"
                @tap="switchSelfUseScope(opt.value)"
              >
                {{ opt.label }}
              </view>
            </view>
          </view>

          <!-- 重点关注：与外部高频开关实时双向同步 -->
          <view class="drawer-section">
            <text class="drawer-section-title">重点关注</text>
            <view class="drawer-grid-2">
              <view
                v-if="type !== 'CUSTOM_RECIPE'"
                class="drawer-focus-card"
                :class="{ 'is-ready-active': onlyReadyToShipToday }"
                @tap="toggleReadyToShipToday"
              >
                <view class="drawer-focus-top">
                  <text class="drawer-focus-name">今日可发</text>
                  <text v-if="readyTodayCount > 0" class="drawer-focus-num">{{ readyTodayCount }}</text>
                </view>
                <text class="drawer-focus-desc">今日已就绪可发单</text>
              </view>

              <view
                class="drawer-focus-card"
                :class="{ 'is-aftersale-active': onlyAftersale }"
                @tap="toggleAftersale"
              >
                <view class="drawer-focus-top">
                  <text class="drawer-focus-name">只看售后</text>
                  <text v-if="aftersaleCount > 0" class="drawer-focus-num">{{ aftersaleCount }}</text>
                </view>
                <text class="drawer-focus-desc">含售后与退款审核</text>
              </view>
            </view>
          </view>

          <!-- 订单阶段网格：一眼看清无需横向滑动 -->
          <view class="drawer-section">
            <view class="drawer-section-head">
              <text class="drawer-section-title">订单阶段</text>
              <text class="drawer-section-hint">随当前业务类型自动匹配</text>
            </view>
            <view class="drawer-grid-3">
              <view
                v-for="tab in visibleStatusTabs"
                :key="tab.value || 'ALL'"
                class="drawer-chip"
                :class="{ active: status === tab.value }"
                @tap="switchStatus(tab.value)"
              >
                {{ tab.label }}
              </view>
            </view>
          </view>
        </scroll-view>

        <view class="drawer-footer">
          <view class="drawer-btn-reset" @tap="resetDrawerFilters">重置</view>
          <view class="drawer-btn-confirm" @tap="closeFilterDrawer">
            查看 {{ total }} 单
          </view>
        </view>
      </view>
    </view>

    <!-- 列表直接发货抽屉 -->
    <StaffShipDrawer
      v-if="shipDrawerVisible"
      :visible="shipDrawerVisible"
      :order-id="shipOrderData?.id || ''"
      :customer-name="shipSourceItem?.customerName || ''"
      :customer-phone="shipSourceItem?.customerPhone || ''"
      :dog-summary="shipDogSummary"
      :address="shipOrderData?.address || null"
      :initial-tracking-number="shipOrderData?.trackingNumber || ''"
      :initial-actual-shipping-fee="typeof shipOrderData?.actualShippingFee === 'number' ? shipOrderData.actualShippingFee : null"
      :initial-carrier-code="shipOrderData?.carrierCode || ''"
      :cover-image-url="shipOrderData?.firstItem?.recipeSnapshot?.coverImageUrl || ''"
      @close="shipDrawerVisible = false"
      @shipped="onShipped"
      @fix-address="onFixAddress"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { getStoredUser } from '../../utils/account'
import StaffShipDrawer from '../../components/shipping/StaffShipDrawer.vue'
import { buildShipDogSummary } from '../../utils/order-ship'
import { formatOrderPackageSpec } from '../../utils/order-package-spec'

/** 代客下单只对管理员开放（后端接口同步收口到 AdminGuard） */
const isAdmin = getStoredUser()?.role === 'ADMIN'

interface OrderCenterItem {
  id: string
  orderNo: string
  type: 'FOOD' | 'CUSTOM_RECIPE' | 'SUPPLEMENT'
  statusLabel: string
  stageLabel?: string
  statusGroup: string
  rawStatus?: string
  recipeName: string | null
  customerId: string
  customerName: string | null
  dogName: string | null
  createdAt: string
  amountTotal: number | null
  refundAmount?: number
  refundPendingAmount?: number
  isRefundProcessing?: boolean
  netAmount?: number | null
  refundState?: 'NONE' | 'PARTIAL' | 'FULL'
  hasOpenAftersale: boolean
  aftersaleLabel: string | null
  needsRefundReview?: boolean
  isGift: boolean
  isSelfUse?: boolean
  subtypeLabel: string | null
  itemId: string | null
  recipeId: string | null
  dogId: string | null
  packageCount: number | null
  packageSpecG: number | null
  packagePlan: Array<{ packageSpecG: number; packageCount: number }> | null
  expectedShippingDate?: string | null
  shippingReadiness?: 'READY_TODAY' | 'BLOCKED' | 'UPCOMING' | 'NOT_APPLICABLE'
  shippingBlockReason?: string | null
  isShippingOverdue?: boolean
  shippingOverdueDays?: number
  needsPackingConfirm?: boolean
}

interface OrderCenterTodoCounts {
  all?: { todayReadyToShip?: number; aftersale?: number }
  food?: { todayReadyToShip?: number; aftersale?: number }
  foodRegular?: { todayReadyToShip?: number; aftersale?: number }
  tasting?: { todayReadyToShip?: number; aftersale?: number }
  custom?: { aftersale?: number }
  supplement?: { todayReadyToShip?: number; aftersale?: number }
}

type PrimaryTabKey = 'ALL' | 'FOOD_REGULAR' | 'TASTING' | 'CUSTOM_RECIPE' | 'SUPPLEMENT'
type SelfUseScope = 'ALL' | 'PAID_ONLY' | 'SELF_USE_ONLY'

const TYPE_META: Record<string, { label: string; className: string }> = {
  FOOD: { label: '鲜食', className: 'is-food' },
  CUSTOM_RECIPE: { label: '定制', className: 'is-custom' },
  SUPPLEMENT: { label: '补剂', className: 'is-supp' },
}

const PRIMARY_TABS: Array<{
  key: PrimaryTabKey
  label: string
  type: '' | 'FOOD' | 'CUSTOM_RECIPE' | 'SUPPLEMENT'
  foodSubtype: '' | 'REGULAR' | 'TASTING_PACK'
  className: string
}> = [
  { key: 'ALL', label: '全部', type: '', foodSubtype: '', className: 'is-all' },
  { key: 'FOOD_REGULAR', label: '鲜食', type: 'FOOD', foodSubtype: 'REGULAR', className: 'is-food' },
  { key: 'TASTING', label: '试吃装', type: 'FOOD', foodSubtype: 'TASTING_PACK', className: 'is-tasting' },
  { key: 'CUSTOM_RECIPE', label: '定制', type: 'CUSTOM_RECIPE', foodSubtype: '', className: 'is-custom' },
  { key: 'SUPPLEMENT', label: '补剂', type: 'SUPPLEMENT', foodSubtype: '', className: 'is-supp' },
]

/**
 * 订单阶段按日常实操频率排序：把高频的「待发货 / 已付款 / 生产中」放在前面，
 * 低频的「待付款 / 已取消」放到后面；依然按真实阶段筛选，不压缩成「处理中」。
 */
const ALL_STATUS_TABS = [
  { label: '全部状态', value: '' },
  { label: '待发货', value: 'TO_SHIP' },
  { label: '已付款', value: 'PAID' },
  { label: '采购中', value: 'PURCHASING' },
  { label: '生产中', value: 'IN_PRODUCTION' },
  { label: '分装中', value: 'PACKING' },
  { label: '制作中', value: 'MAKING' },
  { label: '已发货', value: 'SHIPPED' },
  { label: '已交付', value: 'DELIVERED' },
  { label: '已完成', value: 'COMPLETED' },
  { label: '待付款', value: 'PENDING_PAYMENT' },
  { label: '已取消', value: 'CANCELLED' },
]

const TYPE_STATUS_VALUES: Record<string, string[]> = {
  '': ALL_STATUS_TABS.map((tab) => tab.value),
  FOOD: [
    '',
    'TO_SHIP',
    'PAID',
    'PURCHASING',
    'IN_PRODUCTION',
    'SHIPPED',
    'COMPLETED',
    'PENDING_PAYMENT',
    'CANCELLED',
  ],
  TASTING: [
    '',
    'TO_SHIP',
    'SHIPPED',
    'COMPLETED',
    'PENDING_PAYMENT',
    'CANCELLED',
  ],
  CUSTOM_RECIPE: [
    '',
    'PAID',
    'MAKING',
    'DELIVERED',
    'COMPLETED',
    'PENDING_PAYMENT',
    'CANCELLED',
  ],
  SUPPLEMENT: [
    '',
    'TO_SHIP',
    'PACKING',
    'SHIPPED',
    'COMPLETED',
    'PENDING_PAYMENT',
    'CANCELLED',
  ],
}

const SELF_USE_SCOPE_OPTIONS: Array<{ label: string; value: SelfUseScope }> = [
  { label: '全部单据', value: 'ALL' },
  { label: '仅付费单', value: 'PAID_ONLY' },
  { label: '仅自用单', value: 'SELF_USE_ONLY' },
]

const primaryTab = ref<PrimaryTabKey>('ALL')
const type = ref('')
const foodSubtype = ref<'' | 'REGULAR' | 'TASTING_PACK'>('')
const status = ref('')
const onlyAftersale = ref(false)
const onlyReadyToShipToday = ref(false)
const selfUseScope = ref<SelfUseScope>('ALL')
const filterDrawerVisible = ref(false)

const mergeMode = ref(false)
const selectedOrderIds = ref<string[]>([])
const selectedCustomerId = ref<string | null>(null)
let leavingForShipment = false
const MAX_MERGE_ORDERS = 10

const searchKeyword = ref('')
const items = ref<OrderCenterItem[]>([])
const todoCounts = ref<OrderCenterTodoCounts | null>(null)
const loading = ref(false)
const page = ref(1)
const total = ref(0)
const pageSize = 20
const hasMore = ref(false)

const visibleStatusTabs = computed(() => {
  const key =
    !mergeMode.value && primaryTab.value === 'TASTING'
      ? 'TASTING'
      : type.value
  const allowed = TYPE_STATUS_VALUES[key] || TYPE_STATUS_VALUES['']
  return ALL_STATUS_TABS.filter((tab) => allowed.includes(tab.value))
})

const secondaryFilterCount = computed(() => (selfUseScope.value !== 'ALL' ? 1 : 0))

const selfUseScopeLabel = computed(() => {
  if (selfUseScope.value === 'PAID_ONLY') return '仅付费单'
  if (selfUseScope.value === 'SELF_USE_ONLY') return '仅自用单'
  return '全部单据'
})

const readyTodayCount = computed(() => {
  if (selfUseScope.value === 'SELF_USE_ONLY') return 0
  const tc = todoCounts.value
  if (!tc) return 0
  if (mergeMode.value) return Number(tc.food?.todayReadyToShip || 0)
  if (primaryTab.value === 'FOOD_REGULAR') {
    return Number(tc.foodRegular?.todayReadyToShip ?? tc.food?.todayReadyToShip ?? 0)
  }
  if (primaryTab.value === 'TASTING') {
    return Number(tc.tasting?.todayReadyToShip || 0)
  }
  if (primaryTab.value === 'CUSTOM_RECIPE') return 0
  if (primaryTab.value === 'SUPPLEMENT') {
    return Number(tc.supplement?.todayReadyToShip || 0)
  }
  return Number(tc.all?.todayReadyToShip || 0)
})

const aftersaleCount = computed(() => {
  const tc = todoCounts.value
  if (!tc) return 0
  if (mergeMode.value) return Number(tc.food?.aftersale || 0)
  if (primaryTab.value === 'FOOD_REGULAR') {
    return Number(tc.foodRegular?.aftersale ?? tc.food?.aftersale ?? 0)
  }
  if (primaryTab.value === 'TASTING') {
    return Number(tc.tasting?.aftersale || 0)
  }
  if (primaryTab.value === 'CUSTOM_RECIPE') {
    return Number(tc.custom?.aftersale || 0)
  }
  if (primaryTab.value === 'SUPPLEMENT') {
    return Number(tc.supplement?.aftersale || 0)
  }
  return Number(tc.all?.aftersale || 0)
})

const hasAnyActiveFilter = computed(() =>
  Boolean(
    primaryTab.value !== 'ALL' ||
      status.value ||
      onlyReadyToShipToday.value ||
      onlyAftersale.value ||
      selfUseScope.value !== 'ALL' ||
      searchKeyword.value.trim(),
  ),
)

function typeLabel(value: string) {
  return TYPE_META[value]?.label || value
}

function typeClass(value: string) {
  return TYPE_META[value]?.className || ''
}

function foodSpecLabel(item: OrderCenterItem) {
  if (item.type !== 'FOOD') return ''
  return formatOrderPackageSpec(item, {
    totalPrefix: item.subtypeLabel === '试吃装',
  })
}

function formatTimeCompact(value: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function hasAlertTags(item: OrderCenterItem) {
  return Boolean(
    (item.aftersaleLabel && item.aftersaleLabel !== item.stageLabel) ||
      item.refundState === 'FULL' ||
      item.refundState === 'PARTIAL' ||
      hasPendingRefund(item) ||
      (isAdmin && item.needsRefundReview) ||
      item.isGift ||
      item.isSelfUse,
  )
}

function performSearch() {
  searchKeyword.value = searchKeyword.value.trim()
  resetMergeSelection()
  load()
}

function clearSearchKeyword() {
  if (!searchKeyword.value) return
  searchKeyword.value = ''
  resetMergeSelection()
  load()
}

async function load(reset = true) {
  if (reset) {
    page.value = 1
    items.value = []
  }
  loading.value = true
  try {
    const res = await request({
      url: '/admin/order-center',
      method: 'GET',
      data: {
        type: type.value || undefined,
        foodSubtype:
          (type.value === '' || type.value === 'FOOD') && foodSubtype.value
            ? foodSubtype.value
            : undefined,
        status: status.value || undefined,
        keyword: searchKeyword.value.trim() || undefined,
        aftersale: onlyAftersale.value ? true : undefined,
        readyToShipToday: onlyReadyToShipToday.value ? true : undefined,
        selfUseScope: selfUseScope.value !== 'ALL' ? selfUseScope.value : undefined,
        page: page.value,
        pageSize,
      },
    })
    if (res.code === 0) {
      const next = res.data?.items || []
      items.value = reset ? next : [...items.value, ...next]
      total.value = Number(res.data?.total || 0)
      if (res.data?.todoCounts) {
        todoCounts.value = res.data.todoCounts
      }
      hasMore.value = items.value.length < total.value
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' })
    }
  } finally {
    loading.value = false
  }
}

function switchType(next: string, nextFoodSubtype: '' | 'REGULAR' | 'TASTING_PACK' = '') {
  resetMergeSelection()
  type.value = next
  foodSubtype.value = next === '' || next === 'FOOD' ? nextFoodSubtype : ''
  if (next === 'CUSTOM_RECIPE' && onlyReadyToShipToday.value) {
    onlyReadyToShipToday.value = false
  }
  const statusKey = next === 'FOOD' && nextFoodSubtype === 'TASTING_PACK' ? 'TASTING' : next
  const allowed = TYPE_STATUS_VALUES[statusKey] || TYPE_STATUS_VALUES['']
  if (!allowed.includes(status.value)) status.value = ''
  load()
}

function switchPrimaryTab(key: PrimaryTabKey) {
  const target = PRIMARY_TABS.find((tab) => tab.key === key) || PRIMARY_TABS[0]
  primaryTab.value = target.key
  switchType(target.type, target.foodSubtype)
}

function switchStatus(next: string) {
  resetMergeSelection()
  status.value = next
  load()
}

function switchSelfUseScope(next: SelfUseScope) {
  resetMergeSelection()
  selfUseScope.value = next
  load()
}

function toggleAftersale() {
  resetMergeSelection()
  onlyAftersale.value = !onlyAftersale.value
  load()
}

function toggleReadyToShipToday() {
  resetMergeSelection()
  onlyReadyToShipToday.value = !onlyReadyToShipToday.value
  load()
}

function openFilterDrawer() {
  filterDrawerVisible.value = true
}

function closeFilterDrawer() {
  filterDrawerVisible.value = false
}

function resetDrawerFilters() {
  resetMergeSelection()
  selfUseScope.value = 'ALL'
  onlyReadyToShipToday.value = false
  onlyAftersale.value = false
  status.value = ''
  load()
}

function resetAllFilters() {
  resetMergeSelection()
  primaryTab.value = 'ALL'
  type.value = ''
  foodSubtype.value = ''
  status.value = ''
  onlyReadyToShipToday.value = false
  onlyAftersale.value = false
  selfUseScope.value = 'ALL'
  searchKeyword.value = ''
  load()
}

function showExpectedShipDate(item: OrderCenterItem) {
  if (item.type === 'CUSTOM_RECIPE') return false
  if (!item.expectedShippingDate) return false
  return !['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(
    String(item.rawStatus || '').toUpperCase(),
  )
}

function shippingBadgeFor(
  item: OrderCenterItem,
): { label: string; className: string } | null {
  if (item.type === 'CUSTOM_RECIPE') return null
  if (['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(String(item.rawStatus || '').toUpperCase())) {
    return null
  }
  if (item.isShippingOverdue) {
    const days = Number(item.shippingOverdueDays || 0)
    return {
      label: days > 0 ? `逾期${days}天` : '逾期未发',
      className: 'ship-overdue',
    }
  }
  if (item.shippingReadiness === 'READY_TODAY') {
    return item.needsPackingConfirm
      ? { label: '今日待分装', className: 'ship-wait' }
      : { label: '今日可发', className: 'ready-today' }
  }
  if (item.shippingReadiness === 'UPCOMING' && item.shippingBlockReason?.includes('6点')) {
    return {
      label: item.shippingBlockReason.includes('今早') ? '今早6点可发' : '明早6点可发',
      className: 'ship-wait',
    }
  }
  if (item.shippingReadiness === 'BLOCKED' && item.shippingBlockReason?.includes('缺口')) {
    return { label: '缺口中', className: 'ship-wait' }
  }
  return null
}

function loadMore() {
  if (loading.value || !hasMore.value) return
  page.value += 1
  load(false)
}

function isFullyRefunded(item: OrderCenterItem) {
  return item.refundState === 'FULL'
}

function canShipItem(item: OrderCenterItem) {
  return (
    item.statusGroup === 'TO_SHIP' &&
    item.type !== 'CUSTOM_RECIPE' &&
    !isFullyRefunded(item) &&
    !hasPendingRefund(item)
  )
}

function canMergeItem(item: OrderCenterItem) {
  return (
    item.type === 'FOOD' &&
    item.statusGroup === 'TO_SHIP' &&
    !isFullyRefunded(item) &&
    !hasPendingRefund(item)
  )
}

function refundTagText(item: OrderCenterItem) {
  if (item.amountTotal === null || !item.refundAmount) return '部分退款'
  return `已退 ¥${Number(item.refundAmount).toFixed(2)}`
}

function hasPendingRefund(item: OrderCenterItem) {
  return Boolean(item.isRefundProcessing) || Number(item.refundPendingAmount || 0) > 0
}

function payableAmount(item: OrderCenterItem) {
  return item.netAmount === null || item.netAmount === undefined
    ? item.amountTotal
    : item.netAmount
}

function resetMergeSelection() {
  mergeMode.value = false
  selectedOrderIds.value = []
  selectedCustomerId.value = null
}

function toggleMergeMode() {
  if (mergeMode.value) {
    resetMergeSelection()
    // 退出合并后同步恢复主分类所对应的筛选条件
    const target = PRIMARY_TABS.find((tab) => tab.key === primaryTab.value) || PRIMARY_TABS[0]
    type.value = target.type
    foodSubtype.value = target.foodSubtype
    load()
    return
  }

  const needReload =
    onlyAftersale.value ||
    type.value !== 'FOOD' ||
    foodSubtype.value !== '' ||
    status.value !== 'TO_SHIP'

  onlyAftersale.value = false
  type.value = 'FOOD'
  foodSubtype.value = ''
  status.value = 'TO_SHIP'
  mergeMode.value = true
  selectedOrderIds.value = []
  selectedCustomerId.value = null
  if (needReload) {
    load()
    uni.showToast({ title: '已切到鲜食 / 待发货', icon: 'none' })
  }
}

function onCardTap(item: OrderCenterItem) {
  if (!mergeMode.value) {
    openOrder(item)
    return
  }

  const index = selectedOrderIds.value.indexOf(item.id)
  if (index >= 0) {
    selectedOrderIds.value.splice(index, 1)
    if (selectedOrderIds.value.length === 0) selectedCustomerId.value = null
    return
  }

  if (!canMergeItem(item)) {
    uni.showToast({ title: '只有待发货的鲜食单能合并', icon: 'none' })
    return
  }
  if (selectedCustomerId.value && item.customerId !== selectedCustomerId.value) {
    uni.showToast({ title: '不是同一个顾客，不能合并', icon: 'none' })
    return
  }
  if (selectedOrderIds.value.length >= MAX_MERGE_ORDERS) {
    uni.showToast({ title: `一票最多 ${MAX_MERGE_ORDERS} 张单`, icon: 'none' })
    return
  }
  selectedOrderIds.value.push(item.id)
  selectedCustomerId.value = item.customerId
}

function startMergeShipment() {
  if (leavingForShipment) return
  if (selectedOrderIds.value.length === 0) {
    uni.showToast({ title: '先勾选订单', icon: 'none' })
    return
  }
  leavingForShipment = true
  uni.navigateTo({
    url: `/pages/staff-orders/batch-ship?orderIds=${selectedOrderIds.value.join(',')}`,
    fail: () => {
      leavingForShipment = false
      uni.showToast({ title: '打开发货单失败，再试一次', icon: 'none' })
    },
  })
}

async function openShip(item: OrderCenterItem) {
  if (item.type === 'SUPPLEMENT') {
    uni.navigateTo({
      url: `/pages/staff-supplement-orders/detail?id=${encodeURIComponent(item.id)}&action=ship`,
    })
    return
  }
  await openShipDrawer(item)
}

const shipDrawerVisible = ref(false)
const shipLoading = ref(false)
const shipOrderData = ref<any>(null)
const shipSourceItem = ref<OrderCenterItem | null>(null)

const shipDogSummary = computed(() => {
  const data = shipOrderData.value
  const orderItems =
    data && Array.isArray(data.items) && data.items.length
      ? data.items
      : data?.firstItem
        ? [data.firstItem]
        : []
  return buildShipDogSummary(orderItems) || shipSourceItem.value?.dogName || ''
})

async function openShipDrawer(item: OrderCenterItem) {
  if (shipLoading.value) return
  shipLoading.value = true
  uni.showLoading({ title: '加载中...', mask: true })
  try {
    const res = await request({
      url: `/admin/orders/${encodeURIComponent(item.id)}`,
      method: 'GET',
    })
    const data = res?.data
    if (!data) {
      uni.showToast({ title: '订单加载失败，请重试', icon: 'none' })
      return
    }
    const address = data.address
    if (!address || !(address.phone || address.recipientPhone)) {
      uni.showToast({ title: '请先补全收货地址和手机号', icon: 'none' })
      return
    }
    shipOrderData.value = data
    shipSourceItem.value = item
    shipDrawerVisible.value = true
  } catch (error: any) {
    uni.showToast({ title: error?.message || '订单加载失败，请重试', icon: 'none' })
  } finally {
    shipLoading.value = false
    uni.hideLoading()
  }
}

function onShipped() {
  shipDrawerVisible.value = false
  load()
}

function onFixAddress() {
  const id = shipOrderData.value?.id || shipSourceItem.value?.id
  shipDrawerVisible.value = false
  if (!id) return
  uni.navigateTo({
    url: `/pages/staff-orders/detail?id=${encodeURIComponent(id)}`,
  })
}

function canOpenRecipe(item: OrderCenterItem) {
  return Boolean(item.itemId || item.recipeId)
}

function canOpenDog(item: OrderCenterItem) {
  return Boolean(item.dogId)
}

function recipeEntryLabel(item: OrderCenterItem) {
  return item.itemId ? '看下单食谱' : '看食谱'
}

function openRecipe(item: OrderCenterItem) {
  if (item.itemId) {
    uni.navigateTo({
      url: `/pages/staff-recipe-snapshot/index?itemId=${encodeURIComponent(item.itemId)}`,
    })
    return
  }
  if (!item.recipeId) return
  const base = `/pages/recipe-detail/index?id=${encodeURIComponent(item.recipeId)}`
  if (item.type === 'CUSTOM_RECIPE') {
    uni.navigateTo({ url: `${base}&orderId=${encodeURIComponent(item.orderNo)}` })
    return
  }
  uni.navigateTo({ url: base })
}

function openDog(item: OrderCenterItem) {
  if (!item.dogId) return
  uni.navigateTo({
    url: `/pages/staff-dog-profile/index?dogId=${encodeURIComponent(item.dogId)}`,
  })
}

function openOrder(item: OrderCenterItem) {
  if (item.type === 'SUPPLEMENT') {
    uni.navigateTo({ url: `/pages/staff-supplement-orders/detail?id=${encodeURIComponent(item.id)}` })
    return
  }
  if (item.type === 'CUSTOM_RECIPE') {
    uni.navigateTo({
      url: `/pages/staff-custom-recipe/detail?orderId=${encodeURIComponent(item.orderNo)}`,
    })
    return
  }
  uni.navigateTo({ url: `/pages/staff-orders/detail?id=${encodeURIComponent(item.id)}` })
}

function openAssistedOrder() {
  uni.navigateTo({ url: '/pages/staff-assisted-order/index' })
}

onShow(() => {
  if (leavingForShipment) {
    leavingForShipment = false
    resetMergeSelection()
  }
  load()
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; box-sizing: border-box; padding-bottom: 32rpx; }

/* 顶部统一白底控制面板（吸顶），与下方浅灰列表画布清楚分层 */
.control-deck { position: sticky; top: 0; z-index: 15; background: #ffffff; border-bottom: 1rpx solid #eceff2; box-shadow: 0 4rpx 16rpx rgba(0, 0, 0, 0.03); }

/* 顶行：搜索框 + 筛选抽屉按钮 + 代客下单 */
.top-bar { display: flex; align-items: center; gap: 14rpx; padding: 16rpx 24rpx 12rpx; }
.search-input-wrap { flex: 1; min-width: 0; display: flex; align-items: center; height: 68rpx; padding: 0 20rpx; background: #f3f5f7; border-radius: 34rpx; box-sizing: border-box; }
.icon-search { position: relative; width: 26rpx; height: 26rpx; margin-right: 12rpx; flex: none; }
.icon-search-ring { width: 18rpx; height: 18rpx; border: 3rpx solid #8c9691; border-radius: 50%; box-sizing: border-box; }
.icon-search-handle { position: absolute; right: 2rpx; bottom: 2rpx; width: 9rpx; height: 3rpx; background: #8c9691; border-radius: 2rpx; transform: rotate(45deg); transform-origin: right center; }
.search-input { flex: 1; min-width: 0; height: 68rpx; font-size: 24rpx; color: #1f2d27; }
.search-placeholder { color: #9aa39e; font-size: 23rpx; }
.search-clear { padding: 0 8rpx; color: #9aa39e; font-size: 30rpx; line-height: 1; flex: none; }
.search-inline-btn { flex: none; margin-left: 4rpx; padding: 6rpx 14rpx; border-radius: 20rpx; background: #1e3a2f; color: #fff; font-size: 21rpx; font-weight: 600; }

.filter-drawer-btn { flex: none; display: flex; align-items: center; gap: 8rpx; height: 68rpx; padding: 0 20rpx; border-radius: 34rpx; background: #f3f5f7; color: #4a5751; font-size: 23rpx; font-weight: 500; box-sizing: border-box; border: 1rpx solid transparent; }
.filter-drawer-btn.active { background: #e8f1ec; color: #1e3a2f; border-color: #b9d4c4; font-weight: 600; }
.icon-funnel { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4rpx; width: 22rpx; height: 22rpx; }
.icon-funnel-line { height: 2.5rpx; border-radius: 2rpx; background: currentColor; }
.icon-funnel-line.l1 { width: 20rpx; }
.icon-funnel-line.l2 { width: 14rpx; }
.icon-funnel-line.l3 { width: 8rpx; }
.filter-drawer-text { line-height: 1; }
.filter-drawer-badge { min-width: 28rpx; height: 28rpx; line-height: 28rpx; padding: 0 6rpx; border-radius: 14rpx; background: #1e3a2f; color: #fff; font-size: 20rpx; font-weight: 700; text-align: center; box-sizing: border-box; }

.assist-btn { flex: none; padding: 0 22rpx; height: 68rpx; line-height: 68rpx; border-radius: 34rpx; background: #1e3a2f; color: #fff; font-size: 23rpx; font-weight: 600; }
.assist-btn-hover { background: #2f5a48; }

/* 第 1 层：五项并列下划线主 Tab */
.type-tabs { display: flex; align-items: center; padding: 0 12rpx; border-bottom: 1rpx solid #f1f3f5; }
.type-tab { position: relative; flex: 1; text-align: center; padding: 16rpx 0 18rpx; color: #68736e; font-size: 26rpx; font-weight: 500; }
.type-tab.active { font-weight: 700; color: #1e3a2f; }
.type-tab.is-tasting.active { color: #8a6523; }
.type-tab.is-custom.active { color: #2f5f9e; }
.type-tab.is-supp.active { color: #b1722c; }
.type-tab-bar { position: absolute; left: 50%; bottom: 0; transform: translateX(-50%); width: 44rpx; height: 5rpx; border-radius: 4rpx; background: #1e3a2f; }
.type-tab.is-tasting .type-tab-bar { background: #8a6523; }
.type-tab.is-custom .type-tab-bar { background: #2f5f9e; }
.type-tab.is-supp .type-tab-bar { background: #b1722c; }

/* 第 2 层：高频快捷开关 + 频率排序阶段条 */
.quick-strip { width: 100%; white-space: nowrap; }
.quick-strip-inner { display: inline-flex; align-items: center; gap: 12rpx; padding: 16rpx 24rpx; }
.ready-today-toggle { display: inline-flex; align-items: center; gap: 6rpx; height: 54rpx; padding: 0 20rpx; border-radius: 27rpx; background: #f1f8f3; color: #266942; border: 1rpx solid #cde7d4; font-size: 23rpx; font-weight: 500; box-sizing: border-box; flex: none; }
.ready-today-toggle.active { background: #2e7d4f; color: #fff; border-color: #2e7d4f; font-weight: 600; }
.aftersale-toggle { display: inline-flex; align-items: center; gap: 6rpx; height: 54rpx; padding: 0 20rpx; border-radius: 27rpx; background: #fdf7ee; color: #a36f22; border: 1rpx solid #f0dbbc; font-size: 23rpx; font-weight: 500; box-sizing: border-box; flex: none; }
.aftersale-toggle.active { background: #b88230; color: #fff; border-color: #b88230; font-weight: 600; }
.quick-label { line-height: 1; }
.quick-count { font-size: 21rpx; font-weight: 700; opacity: 0.92; line-height: 1; }
.quick-divider { width: 2rpx; height: 28rpx; background: #e4e8e6; margin: 0 4rpx; flex: none; }
.status-tab { display: inline-flex; align-items: center; height: 54rpx; padding: 0 20rpx; border-radius: 27rpx; background: #f4f6f7; color: #5e6964; font-size: 23rpx; font-weight: 500; flex: none; }
.status-tab.active { background: #1e3a2f; color: #fff; font-weight: 600; }

/* 列表轻工具条（计数 + 抽屉激活标签 | 合并发货动作） */
.utility-row { display: flex; align-items: center; justify-content: space-between; padding: 18rpx 26rpx 10rpx; gap: 16rpx; }
.utility-left { display: flex; align-items: center; flex-wrap: wrap; gap: 12rpx; min-width: 0; }
.total { color: #7b8681; font-size: 23rpx; font-weight: 500; }
.active-scope-chip { display: inline-flex; align-items: center; gap: 6rpx; padding: 4rpx 16rpx; border-radius: 999rpx; background: #eef4f1; color: #1e3a2f; border: 1rpx solid #c9dccf; font-size: 21rpx; font-weight: 600; }
.active-scope-chip.is-self-use { background: #ccfbf1; color: #0f766e; border-color: #5eead4; }
.active-scope-x { font-size: 24rpx; line-height: 1; opacity: 0.75; }

.merge-toggle { display: inline-flex; align-items: center; gap: 8rpx; padding: 6rpx 14rpx; border-radius: 12rpx; color: #1e3a2f; font-size: 23rpx; font-weight: 600; flex: none; }
.merge-toggle.active { padding: 4rpx 14rpx; color: #1e3a2f; text-decoration: underline; }
.icon-merge { width: 22rpx; height: 22rpx; border: 2.5rpx solid #1e3a2f; border-radius: 5rpx; box-sizing: border-box; position: relative; }
.icon-merge::after { content: ''; position: absolute; left: 5rpx; top: 2rpx; width: 6rpx; height: 10rpx; border-right: 2.5rpx solid #1e3a2f; border-bottom: 2.5rpx solid #1e3a2f; transform: rotate(45deg); }

.merge-banner-wrap { padding: 16rpx 24rpx 8rpx; }
.merge-banner { display: flex; align-items: center; justify-content: space-between; gap: 16rpx; padding: 14rpx 22rpx; border-radius: 16rpx; background: #e8f1ec; border: 1rpx solid #c5dccd; }
.merge-banner-left { display: flex; align-items: center; gap: 12rpx; min-width: 0; }
.merge-dot { width: 14rpx; height: 14rpx; border-radius: 50%; background: #1e3a2f; flex: none; }
.merge-banner-text { font-size: 23rpx; color: #1e3a2f; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 订单卡片列表 */
.list-wrap { padding: 10rpx 24rpx 0; }
.order-card { position: relative; background: #fff; border-radius: 20rpx; padding: 20rpx 22rpx 18rpx 30rpx; margin-bottom: 16rpx; overflow: hidden; box-shadow: 0 2rpx 10rpx rgba(0, 0, 0, 0.025); }
.order-card.is-picked { box-shadow: 0 0 0 2rpx #1e3a2f inset; }
.order-card.is-unmergeable { opacity: 0.52; }
.pick-badge { position: absolute; top: 18rpx; right: 18rpx; width: 36rpx; height: 36rpx; border-radius: 50%; border: 2rpx solid #c9d2cc; background: #fff; box-sizing: border-box; z-index: 2; }
.pick-badge.on { border-color: #1e3a2f; background: #1e3a2f; }
.pick-badge.on::after { content: ''; position: absolute; left: 11rpx; top: 5rpx; width: 8rpx; height: 16rpx; border-right: 3rpx solid #fff; border-bottom: 3rpx solid #fff; transform: rotate(45deg); }
.type-bar { position: absolute; left: 0; top: 0; bottom: 0; width: 8rpx; background: #1e3a2f; }
.order-card.is-custom .type-bar { background: #2f5f9e; }
.order-card.is-supp .type-bar { background: #b1722c; }

.order-top { display: flex; justify-content: space-between; align-items: center; }
.order-left { display: flex; align-items: center; min-width: 0; }
.type-tag { flex: none; padding: 4rpx 12rpx; margin-right: 10rpx; border-radius: 6rpx; background: #e8f1ec; color: #1e3a2f; font-size: 21rpx; font-weight: 500; }
.order-card.is-custom .type-tag { background: #eaf1fa; color: #2f5f9e; }
.order-card.is-supp .type-tag { background: #fbf1e6; color: #b1722c; }
.tasting-inline-tag { flex: none; padding: 4rpx 12rpx; margin-right: 10rpx; border-radius: 6rpx; background: #f6efe0; color: #7a5c28; border: 1rpx solid #e8d5b0; font-size: 21rpx; font-weight: 600; }
.order-no { font-size: 24rpx; color: #606266; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status { flex: none; margin-left: 14rpx; color: #b88230; font-size: 23rpx; font-weight: 600; }
.order-top.with-pick .status { margin-right: 48rpx; }

.order-main { display: flex; align-items: baseline; justify-content: space-between; gap: 16rpx; margin-top: 12rpx; }
.recipe-name { flex: 1; min-width: 0; font-size: 29rpx; font-weight: 700; color: #1e3a2f; line-height: 1.35; }
.recipe-spacer { flex: 1; }
.amount { flex: none; color: #1e3a2f; font-size: 28rpx; font-weight: 700; }
.amount--self-use { color: #0f766e; font-size: 23rpx; font-weight: 600; }

.order-people { display: flex; align-items: center; flex-wrap: wrap; margin-top: 8rpx; }
.person { font-size: 22rpx; color: #606266; }
.person.spec { color: #2b5040; font-weight: 600; }
.person-sep { margin: 0 10rpx; color: #c0c4cc; font-size: 22rpx; }

.refund-line { display: flex; justify-content: flex-end; margin-top: 4rpx; }
.refund-line-text { color: #909399; font-size: 20rpx; }

.tags-row { display: flex; flex-wrap: wrap; margin-top: 10rpx; }
.mini-tag { margin: 0 10rpx 6rpx 0; padding: 3rpx 10rpx; border-radius: 6rpx; font-size: 20rpx; }
.mini-tag.aftersale { background: #fdf6ec; color: #b88230; }
.mini-tag.aftersale-closed { background: #f2f3f5; color: #909399; }
.mini-tag.refund-review { background: #fdecea; color: #c0392b; }
.mini-tag.refund { background: #fdecea; color: #c0392b; }
.mini-tag.refund-pending { background: #fdf6ec; color: #b88230; }
.mini-tag.gift { background: #eaf5ec; color: #2e7d4f; }
.mini-tag.self-use { background: #ccfbf1; color: #0f766e; border: 1rpx solid #5eead4; }
.mini-tag.ready-today { background: #eaf5ec; color: #2e7d4f; border: 1rpx solid #b7dfc0; font-weight: 600; }
.mini-tag.ship-overdue { background: #fef0f0; color: #c4362f; border: 1rpx solid #f5c6c4; font-weight: 600; }
.mini-tag.ship-wait { background: #fdf6ec; color: #b88230; border: 1rpx solid #f0d9b5; }

/* 单行时间与发货进度条：下单 + 预计发 + 今日可发标签同行显示 */
.schedule-row { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; margin-top: 14rpx; padding: 10rpx 16rpx; border-radius: 12rpx; background: #f7f9f8; }
.schedule-left { display: flex; align-items: center; gap: 8rpx; min-width: 0; white-space: nowrap; overflow: hidden; }
.time-label { font-size: 21rpx; color: #86918c; flex: none; }
.schedule-time { font-size: 21rpx; color: #86918c; flex: none; }
.schedule-sep { font-size: 20rpx; color: #cfd6d2; margin: 0 2rpx; flex: none; }
.schedule-eta { font-size: 21rpx; color: #355245; font-weight: 600; flex: none; }
.ship-inline-badge { margin: 0; flex: none; }

.order-actions { display: flex; justify-content: flex-end; margin-top: 14rpx; padding-top: 14rpx; border-top: 1rpx solid #f2f3f5; }
.entry { margin-left: 14rpx; padding: 8rpx 20rpx; border-radius: 24rpx; background: #f5f6f8; color: #2b5040; font-size: 22rpx; }
.entry.primary { background: #1e3a2f; color: #fff; font-weight: 600; }

.state { padding: 120rpx 0; text-align: center; color: #909399; font-size: 24rpx; display: flex; flex-direction: column; align-items: center; gap: 20rpx; }
.state-text { color: #909399; font-size: 25rpx; }
.state-reset { padding: 10rpx 32rpx; border-radius: 30rpx; background: #fff; border: 1rpx solid #d6deda; color: #1e3a2f; font-size: 23rpx; font-weight: 600; }

.page.with-merge-bar { padding-bottom: calc(180rpx + env(safe-area-inset-bottom)); }
.merge-bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 20rpx; padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom)); background: #fff; border-top: 1rpx solid #eef0f2; box-shadow: 0 -4rpx 16rpx rgba(0, 0, 0, 0.04); }
.merge-bar-info { display: flex; flex-direction: column; min-width: 0; }
.merge-bar-count { font-size: 26rpx; font-weight: 700; color: #1f2d27; }
.merge-bar-hint { margin-top: 4rpx; font-size: 22rpx; color: #909399; }
.merge-bar-btn { flex: none; margin: 0; padding: 0 44rpx; height: 72rpx; line-height: 72rpx; border-radius: 36rpx; background: #1e3a2f; color: #fff; font-size: 26rpx; font-weight: 600; }
.merge-bar-btn.is-disabled { background: #c9d2cc; color: #fff; }

.load-more { padding: 24rpx; text-align: center; color: #2b5040; font-size: 24rpx; }

/* 更多筛选底部抽屉 */
.drawer-mask { position: fixed; left: 0; right: 0; top: 0; bottom: 0; z-index: 40; background: rgba(0, 0, 0, 0.42); display: flex; flex-direction: column; justify-content: flex-end; }
.drawer-sheet { background: #ffffff; border-radius: 32rpx 32rpx 0 0; max-height: 82vh; display: flex; flex-direction: column; overflow: hidden; }
.drawer-head { display: flex; align-items: center; justify-content: space-between; padding: 28rpx 32rpx 22rpx; border-bottom: 1rpx solid #f0f2f4; }
.drawer-title { font-size: 30rpx; font-weight: 700; color: #1e3a2f; }
.drawer-close { width: 52rpx; height: 52rpx; line-height: 50rpx; text-align: center; border-radius: 50%; background: #f3f5f7; color: #606266; font-size: 34rpx; }
.drawer-body { max-height: 58vh; padding: 24rpx 32rpx; box-sizing: border-box; }
.drawer-section { margin-bottom: 32rpx; }
.drawer-section:last-child { margin-bottom: 8rpx; }
.drawer-section-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16rpx; }
.drawer-section-title { display: block; font-size: 25rpx; font-weight: 700; color: #1e3a2f; margin-bottom: 16rpx; }
.drawer-section-head .drawer-section-title { margin-bottom: 0; }
.drawer-section-hint { font-size: 21rpx; color: #8c9691; }

.drawer-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16rpx; }
.drawer-grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16rpx; }
.drawer-chip { height: 68rpx; line-height: 68rpx; text-align: center; border-radius: 18rpx; background: #f6f8f7; color: #4b5752; font-size: 24rpx; border: 2rpx solid transparent; box-sizing: border-box; }
.drawer-chip.active { background: #e8f1ec; color: #1e3a2f; border-color: #1e3a2f; font-weight: 600; }

.drawer-focus-card { padding: 20rpx 22rpx; border-radius: 18rpx; background: #f6f8f7; border: 2rpx solid transparent; box-sizing: border-box; }
.drawer-focus-card.is-ready-active { background: #eaf5ec; border-color: #2e7d4f; }
.drawer-focus-card.is-aftersale-active { background: #fdf6ec; border-color: #b88230; }
.drawer-focus-top { display: flex; align-items: center; justify-content: space-between; }
.drawer-focus-name { font-size: 25rpx; font-weight: 600; color: #1f2d27; }
.drawer-focus-card.is-ready-active .drawer-focus-name { color: #2e7d4f; }
.drawer-focus-card.is-aftersale-active .drawer-focus-name { color: #b88230; }
.drawer-focus-num { padding: 2rpx 12rpx; border-radius: 999rpx; background: rgba(30, 58, 47, 0.1); color: #1e3a2f; font-size: 21rpx; font-weight: 700; }
.drawer-focus-card.is-ready-active .drawer-focus-num { background: #2e7d4f; color: #fff; }
.drawer-focus-card.is-aftersale-active .drawer-focus-num { background: #b88230; color: #fff; }
.drawer-focus-desc { display: block; margin-top: 6rpx; font-size: 21rpx; color: #7c8782; }

.drawer-footer { display: flex; align-items: center; gap: 20rpx; padding: 20rpx 32rpx calc(22rpx + env(safe-area-inset-bottom)); border-top: 1rpx solid #f0f2f4; background: #fff; }
.drawer-btn-reset { width: 34%; height: 78rpx; line-height: 78rpx; text-align: center; border-radius: 39rpx; border: 1rpx solid #d6ddd9; background: #fff; color: #4b5c54; font-size: 26rpx; font-weight: 600; box-sizing: border-box; }
.drawer-btn-confirm { flex: 1; height: 78rpx; line-height: 78rpx; text-align: center; border-radius: 39rpx; background: #1e3a2f; color: #fff; font-size: 26rpx; font-weight: 600; }
</style>
