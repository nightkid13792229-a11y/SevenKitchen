<template>
  <div class="order-center">
    <!-- 1. 精简操作顶栏（避免与全局面包屑标题重复） -->
    <div class="top-action-bar">
      <div class="top-hint">
        三类订单统一管理，点击任意订单行即可滑出右侧详情抽屉。
      </div>
      <div class="header-actions">
        <el-button :loading="loading" @click="load">刷新</el-button>
        <el-button :disabled="exporting || items.length === 0" :loading="exporting" @click="handleExportCsv">
          导出当前列表
        </el-button>
        <el-tooltip
          v-if="isAdmin"
          content="代客下单：为已有账号顾客或无账号代客客户代下定制食谱订单（线下收款）"
          placement="bottom"
        >
          <el-button type="primary" @click="openAssistedOrder">代客下定制单</el-button>
        </el-tooltip>
        <el-tooltip v-else :content="`${ADMIN_ONLY_TIP}：代客下单（定制食谱）`" placement="bottom">
          <span><el-button type="primary" disabled>代客下定制单</el-button></span>
        </el-tooltip>
      </div>
    </div>

    <!-- 2. 按当前分类动态切换的 4 张待办快筛卡片 -->
    <div class="kpi-grid">
      <button
        v-for="card in kpiCards"
        :key="card.key"
        type="button"
        class="kpi-card"
        :class="{ 'is-active': query.todoFilter === card.key }"
        @click="toggleTodoFilter(card.key)"
      >
        <div class="kpi-card-top">
          <span class="kpi-label">{{ card.label }}</span>
          <span v-if="query.todoFilter === card.key" class="kpi-active-badge">筛选中 ✕</span>
        </div>
        <div class="kpi-card-main">
          <span class="kpi-count" :class="`tone-${card.tone}`">{{ card.count }}</span>
          <span class="kpi-sub">{{ card.sub }}</span>
        </div>
      </button>
    </div>

    <!-- 3. 分类 Tab + 即时筛选栏 + 当前视图金额汇总 -->
    <el-card shadow="never" class="filter-card">
      <div class="type-row">
        <div class="type-left">
          <el-radio-group v-model="query.type" @change="handleTypeChange">
            <el-radio-button :value="undefined">
              全部 <span class="tab-count">{{ totalAllCount }}</span>
            </el-radio-button>
            <el-radio-button value="FOOD">
              鲜食 <span class="tab-count">{{ counts.FOOD }}</span>
            </el-radio-button>
            <el-radio-button value="CUSTOM_RECIPE">
              食谱定制 <span class="tab-count">{{ counts.CUSTOM_RECIPE }}</span>
            </el-radio-button>
            <el-radio-button value="SUPPLEMENT">
              补剂 <span class="tab-count">{{ counts.SUPPLEMENT }}</span>
            </el-radio-button>
          </el-radio-group>
        </div>

        <div class="type-right">
          <span class="sort-label">排序</span>
          <el-select
            v-model="query.sortBy"
            size="small"
            style="width: 170px"
            @change="handleImmediateSearch"
          >
            <el-option label="下单时间（最新在前）" value="created_desc" />
            <el-option label="排期/交付日（最急在前）" value="schedule_asc" />
          </el-select>
          <el-button size="small" @click="handleReset">重置筛选</el-button>
        </div>
      </div>

      <div class="filter-controls">
        <div v-if="query.type === 'FOOD'" class="control-item">
          <span class="control-label">鲜食子类型</span>
          <el-radio-group
            v-model="query.foodSubtype"
            size="small"
            @change="handleImmediateSearch"
          >
            <el-radio-button value="ALL">全部鲜食</el-radio-button>
            <el-radio-button value="REGULAR">常规鲜食</el-radio-button>
            <el-radio-button value="TASTING_PACK">试吃装</el-radio-button>
          </el-radio-group>
        </div>

        <div class="control-item">
          <span class="control-label">状态</span>
          <el-select
            v-model="query.status"
            clearable
            placeholder="全部状态"
            style="width: 126px"
            @change="handleImmediateSearch"
          >
            <el-option
              v-for="item in statusOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </div>

        <div class="control-item">
          <span class="control-label">日期</span>
          <el-radio-group
            v-model="activeDatePreset"
            size="small"
            @change="handleDatePresetChange"
          >
            <el-radio-button value="all">全部</el-radio-button>
            <el-radio-button value="today">今天</el-radio-button>
            <el-radio-button value="7d">近7天</el-radio-button>
            <el-radio-button value="30d">近30天</el-radio-button>
            <el-radio-button value="month">本月</el-radio-button>
          </el-radio-group>
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            value-format="YYYY-MM-DD"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            style="width: 224px"
            @change="handleManualDateChange"
          />
        </div>

        <div v-if="query.type === 'SUPPLEMENT'" class="control-item">
          <span class="control-label">口径</span>
          <el-select
            v-model="query.dateField"
            style="width: 108px"
            @change="handleImmediateSearch"
          >
            <el-option label="下单时间" value="created" />
            <el-option label="分装日" value="packing" />
          </el-select>
        </div>

        <div class="control-item keyword-item">
          <el-input
            v-model="query.keyword"
            clearable
            placeholder="订单号 / 顾客姓名 / 手机号 / 狗狗名"
            style="width: 245px"
            @input="handleKeywordInput"
            @clear="handleImmediateSearch"
            @keyup.enter="handleImmediateSearch"
          />
        </div>

        <div class="control-item">
          <span class="control-label">自用口径</span>
          <el-radio-group
            v-model="query.selfUseScope"
            size="small"
            @change="handleImmediateSearch"
          >
            <el-radio-button value="ALL">全部</el-radio-button>
            <el-radio-button value="PAID_ONLY">仅付费单</el-radio-button>
            <el-radio-button value="SELF_USE_ONLY">仅自用单</el-radio-button>
          </el-radio-group>
        </div>

        <div class="control-checks">
          <el-checkbox v-model="query.readyToShipToday" @change="handleImmediateSearch">
            只看今日可发
          </el-checkbox>
          <el-checkbox v-model="query.aftersale" @change="handleImmediateSearch">
            只看有售后
          </el-checkbox>
          <el-checkbox v-model="query.hideInternal" @change="handleImmediateSearch">
            隐藏内部测试单
          </el-checkbox>
          <el-checkbox
            v-if="query.type === 'CUSTOM_RECIPE'"
            v-model="query.gift"
            @change="handleImmediateSearch"
          >
            只看赠送单
          </el-checkbox>
        </div>
      </div>

      <!-- 当前筛选结果汇总条 -->
      <div class="summary-strip">
        <div class="summary-metrics">
          <span>
            当前结果 <strong>{{ summary.orderCount }}</strong> 单
            <span
              v-if="Number(summary.paidOrderCount || 0) > 0 || Number(summary.selfUseOrderCount || 0) > 0"
              class="muted"
            >
              （付费 {{ summary.paidOrderCount ?? 0 }} 单 · 自用 {{ summary.selfUseOrderCount ?? 0 }} 单）
            </span>
            <span v-if="summary.cancelledCount > 0" class="muted">
              （含已取消 {{ summary.cancelledCount }} 单，金额统计已剔除）
            </span>
          </span>
          <template v-if="summary.grossAmount !== null">
            <span class="summary-sep">·</span>
            <span>订单总额 <strong>¥{{ formatMoney(summary.grossAmount) }}</strong></span>
            <template v-if="Number(summary.refundAmount || 0) > 0">
              <span class="summary-sep">·</span>
              <span class="text-danger">已退 <strong>¥{{ formatMoney(summary.refundAmount) }}</strong></span>
            </template>
            <span class="summary-sep">·</span>
            <span class="text-success">净实收 <strong>¥{{ formatMoney(summary.netAmount) }}</strong></span>
          </template>
        </div>
        <span v-if="query.todoFilter" class="active-filter-tip">
          当前待办筛选：{{ activeKpiLabel }}
          <el-button link type="primary" size="small" @click="clearTodoFilter">清除</el-button>
        </span>
      </div>
    </el-card>

    <!-- 4. 重构后的订单表格 -->
    <el-card shadow="never" class="table-card">
      <el-table
        v-loading="loading"
        :data="items"
        row-key="id"
        stripe
        row-class-name="clickable-row"
        @row-click="openOrder"
      >
        <el-table-column label="订单号 / 类型" width="205">
          <template #default="{ row }">
            <div class="order-no-line">
              <el-link type="primary" class="mono-num" @click.stop="openOrder(row)">
                {{ row.orderNo }}
              </el-link>
              <el-button
                link
                size="small"
                class="copy-btn"
                title="复制订单号"
                @click.stop="copyOrderNo(row.orderNo)"
              >
                复制
              </el-button>
            </div>
            <div v-if="!query.type || showSubtype(row)" class="type-sub-line">
              <el-tag
                v-if="!query.type"
                size="small"
                effect="plain"
                :type="typeTagType(row.type)"
              >
                {{ typeLabel(row.type) }}
              </el-tag>
              <span v-if="showSubtype(row)" class="muted">{{ row.subtypeLabel }}</span>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="狗狗与订单内容" min-width="235">
          <template #default="{ row }">
            <div class="content-main-line">
              <span v-if="row.dogName" class="dog-pill">{{ row.dogName }}</span>
              <span class="content-title" :title="formatOrderContent(row).title">
                {{ formatOrderContent(row).title }}
              </span>
            </div>
            <div v-if="formatOrderContent(row).spec" class="muted content-spec">
              {{ formatOrderContent(row).spec }}
            </div>
          </template>
        </el-table-column>

        <el-table-column label="顾客" min-width="150">
          <template #default="{ row }">
            <div class="customer-line">
              <span>{{ row.customerName || '—' }}</span>
              <el-tag
                v-if="row.isSelfUse"
                size="small"
                effect="plain"
                class="self-use-tag"
              >
                自用
              </el-tag>
              <el-tag
                v-else-if="isInternalCustomerRole(row.customerRole)"
                size="small"
                type="danger"
                effect="plain"
                class="internal-tag"
              >
                {{ INTERNAL_CUSTOMER_BADGE }}
              </el-tag>
              <el-tag
                v-if="row.requiresSousVide"
                size="small"
                type="warning"
                effect="plain"
              >
                低温慢煮
              </el-tag>
            </div>
            <div class="muted mono-num">{{ row.customerPhone || '' }}</div>
          </template>
        </el-table-column>

        <el-table-column label="状态与异常" width="142">
          <template #default="{ row }">
            <div class="status-stack">
              <el-tag :type="statusTagTypeForRow(row)" size="small">
                {{ displayStatusLabel(row) }}
              </el-tag>
              <el-tag
                v-if="row.needsRefundReview"
                type="danger"
                effect="dark"
                size="small"
              >
                退款待审核
              </el-tag>
              <el-tag
                v-else-if="row.hasOpenAftersale && (row.aftersaleLabel || '售后中') !== row.stageLabel"
                type="warning"
                size="small"
              >
                {{ row.aftersaleLabel || '售后中' }}
              </el-tag>
              <el-tag
                v-if="row.refundState === 'FULL'"
                type="danger"
                size="small"
              >
                已全额退款
              </el-tag>
              <el-tag
                v-else-if="row.refundState === 'PARTIAL'"
                type="danger"
                effect="plain"
                size="small"
              >
                {{ refundTagText(row) }}
              </el-tag>
              <el-tag
                v-else-if="row.isRefundProcessing || Number(row.refundPendingAmount || 0) > 0"
                type="warning"
                effect="plain"
                size="small"
              >
                退款处理中
              </el-tag>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="实收 / 结算" width="158" align="right">
          <template #default="{ row }">
            <span v-if="row.amountTotal === null" class="muted">—</span>
            <template v-else>
              <div class="amount-main mono-num">¥{{ formatMoney(payableAmount(row)) }}</div>
              <div class="settlement-line">
                <el-tag
                  v-if="resolveSettlementBadge(row).kind === 'self_use'"
                  size="small"
                  effect="plain"
                  class="self-use-tag"
                >
                  {{ resolveSettlementBadge(row).label }}
                </el-tag>
                <el-tag
                  v-else-if="row.isGift || resolveSettlementBadge(row).kind === 'gift'"
                  type="success"
                  size="small"
                  effect="plain"
                >
                  {{ resolveSettlementBadge(row).label }}
                </el-tag>
                <el-tag
                  v-else-if="resolveSettlementBadge(row).kind === 'offline'"
                  type="info"
                  size="small"
                  effect="plain"
                >
                  {{ resolveSettlementBadge(row).label }}
                </el-tag>
                <span v-else class="muted">{{ resolveSettlementBadge(row).label }}</span>
              </div>
              <div v-if="row.refundState === 'PARTIAL'" class="muted refund-sub mono-num">
                原价 ¥{{ formatMoney(row.amountTotal) }} · 已退 ¥{{ formatMoney(row.refundAmount) }}
              </div>
              <div v-else-if="row.refundState === 'FULL'" class="muted refund-sub mono-num">
                原价 ¥{{ formatMoney(row.amountTotal) }} · 已全额退回
              </div>
            </template>
          </template>
        </el-table-column>

        <el-table-column label="排期 / 交付节点" width="142">
          <template #default="{ row }">
            <div
              class="mono-num"
              :class="{ 'schedule-overdue': resolveScheduleDisplay(row).urgency === 'overdue' }"
            >
              {{ resolveScheduleDisplay(row).primary }}
            </div>
            <div v-if="resolveScheduleDisplay(row).badge" class="schedule-badge-line">
              <el-tag
                size="small"
                :type="
                  resolveScheduleDisplay(row).urgency === 'overdue'
                    ? 'danger'
                    : resolveScheduleDisplay(row).urgency === 'ready'
                      ? 'success'
                      : resolveScheduleDisplay(row).urgency === 'info'
                        ? 'info'
                        : 'warning'
                "
                :effect="resolveScheduleDisplay(row).urgency === 'overdue' ? 'dark' : 'light'"
              >
                {{ resolveScheduleDisplay(row).badge }}
              </el-tag>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="下单时间" width="138">
          <template #default="{ row }">
            <span class="muted mono-num">{{ formatOrderCenterTime(row.createdAt) }}</span>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="136" fixed="right" align="right">
          <template #default="{ row }">
            <div class="row-actions" @click.stop>
              <el-button
                v-if="quickActionForRow(row)"
                link
                type="primary"
                class="quick-action-btn"
                @click="handleQuickAction(row)"
              >
                {{ quickActionForRow(row)?.label }}
              </el-button>
              <el-button link type="primary" @click="openOrder(row)">查看</el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          v-model:current-page="query.page"
          v-model:page-size="query.pageSize"
          :total="total"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next"
          @current-change="handlePageChange"
          @size-change="handleImmediateSearch"
        />
      </div>
    </el-card>

    <!-- 5. 三类订单统一右侧详情抽屉 -->
    <!-- 鲜食订单抽屉（默认右侧抽屉 + 右上角支持跳完整详情页） -->
    <el-drawer
      v-model="foodDrawerVisible"
      title="鲜食订单详情"
      :with-header="false"
      size="820px"
      direction="rtl"
      class="unified-order-drawer"
      destroy-on-close
    >
      <FoodOrderDetail
        v-if="foodDrawerVisible && foodDrawerOrderId"
        :order-id="foodDrawerOrderId"
        drawer-mode
        @refresh="load"
        @close="foodDrawerVisible = false"
        @open-full="openFoodFullPage"
      />
    </el-drawer>

    <!-- 食谱定制详情抽屉 -->
    <el-drawer
      v-model="customDrawerVisible"
      title="定制订单详情"
      :with-header="false"
      size="760px"
      direction="rtl"
      class="custom-order-drawer unified-order-drawer"
      destroy-on-close
    >
      <OrderDetail
        v-if="customDrawerVisible && customDrawerOrderId"
        :order-id="customDrawerOrderId"
        @refresh="load"
        @close="customDrawerVisible = false"
      />
    </el-drawer>

    <!-- 补剂单笔详情抽屉（去掉外层列表“套娃”，操作完自动刷新订单中心） -->
    <el-drawer
      v-model="supplementDrawerVisible"
      title="补剂订单详情"
      :with-header="false"
      size="740px"
      direction="rtl"
      class="unified-order-drawer"
      destroy-on-close
    >
      <SupplementOrdersPanel
        v-if="supplementDrawerVisible && supplementDrawerOrderId"
        embedded
        :order-id="supplementDrawerOrderId"
        @refresh="load"
        @close="supplementDrawerVisible = false"
      />
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { orderCenterApi } from '@/api/orderCenter'
import type {
  OrderCenterItem,
  OrderCenterQuery,
  OrderCenterStatusFilter,
  OrderCenterSummary,
  OrderCenterTodoCounts,
  OrderCenterTodoFilter,
  OrderCenterType,
  UnifiedStatusGroup,
} from '@/api/orderCenter'
import FoodOrderDetail from '@/views/Orders/Detail.vue'
import OrderDetail from '@/views/CustomRecipes/OrderDetail.vue'
import SupplementOrdersPanel from '@/views/SupplementShop/components/SupplementOrdersPanel.vue'
import { ADMIN_ONLY_TIP, useIsAdmin } from '@/composables/useAdminRole'
import {
  INTERNAL_CUSTOMER_BADGE,
  isInternalCustomerRole,
} from '@/utils/customerRole'
import {
  buildDatePresetRange,
  buildKpiCards,
  buildOrderCenterCsv,
  formatOrderCenterTime,
  formatOrderContent,
  parseOrderCenterQuery,
  resolveScheduleDisplay,
  resolveSettlementBadge,
  serializeOrderCenterQuery,
  type DatePresetKey,
} from './orderCenterHelpers'

const route = useRoute()
const router = useRouter()
const isAdmin = useIsAdmin()

const loading = ref(false)
const exporting = ref(false)
const items = ref<OrderCenterItem[]>([])
const total = ref(0)
const counts = reactive({ FOOD: 0, CUSTOM_RECIPE: 0, SUPPLEMENT: 0 })
const todoCounts = ref<OrderCenterTodoCounts | undefined>(undefined)
const summary = reactive<OrderCenterSummary>({
  orderCount: 0,
  validOrderCount: 0,
  cancelledCount: 0,
  paidOrderCount: 0,
  selfUseOrderCount: 0,
  grossAmount: null,
  refundAmount: null,
  netAmount: null,
})

// 从 URL 恢复筛选条件与页码，确保从详情页返回时精准回到原位
const parsedInitial = parseOrderCenterQuery(route.query)
const query = reactive<OrderCenterQuery>({ ...parsedInitial.query })
const dateRange = ref<[string, string] | null>(parsedInitial.dateRange)
const activeDatePreset = ref<DatePresetKey>(dateRange.value ? 'all' : 'all')

/** 深链 /order-center?type=CUSTOM_RECIPE&orderId=CR...：列表加载完后自动开抽屉 */
const initialOrderId = String(route.query.orderId || '').trim()

/** 三类统一抽屉状态 */
const foodDrawerVisible = ref(false)
const foodDrawerOrderId = ref('')
const customDrawerVisible = ref(false)
const customDrawerOrderId = ref('')
const supplementDrawerVisible = ref(false)
const supplementDrawerOrderId = ref('')

const STATUS_OPTIONS: Record<
  'ALL' | OrderCenterType,
  Array<{ label: string; value: OrderCenterStatusFilter }>
> = {
  ALL: [
    { label: '待付款', value: 'PENDING_PAYMENT' },
    { label: '已付款', value: 'PAID' },
    { label: '采购中', value: 'PURCHASING' },
    { label: '生产中', value: 'IN_PRODUCTION' },
    { label: '分装中', value: 'PACKING' },
    { label: '制作中', value: 'MAKING' },
    { label: '待发货', value: 'TO_SHIP' },
    { label: '已发货', value: 'SHIPPED' },
    { label: '已交付', value: 'DELIVERED' },
    { label: '已完成', value: 'COMPLETED' },
    { label: '已取消', value: 'CANCELLED' },
  ],
  FOOD: [
    { label: '待付款', value: 'PENDING_PAYMENT' },
    { label: '已付款', value: 'PAID' },
    { label: '采购中', value: 'PURCHASING' },
    { label: '生产中', value: 'IN_PRODUCTION' },
    { label: '待发货', value: 'TO_SHIP' },
    { label: '已发货', value: 'SHIPPED' },
    { label: '已完成', value: 'COMPLETED' },
    { label: '已取消', value: 'CANCELLED' },
  ],
  CUSTOM_RECIPE: [
    { label: '待付款', value: 'PENDING_PAYMENT' },
    { label: '已付款', value: 'PAID' },
    { label: '制作中', value: 'MAKING' },
    { label: '已交付', value: 'DELIVERED' },
    { label: '已完成', value: 'COMPLETED' },
    { label: '已取消', value: 'CANCELLED' },
  ],
  SUPPLEMENT: [
    { label: '待付款', value: 'PENDING_PAYMENT' },
    { label: '分装中', value: 'PACKING' },
    { label: '待发货', value: 'TO_SHIP' },
    { label: '已发货', value: 'SHIPPED' },
    { label: '已完成', value: 'COMPLETED' },
    { label: '已取消', value: 'CANCELLED' },
  ],
}

const statusOptions = computed(() => STATUS_OPTIONS[query.type || 'ALL'])
const totalAllCount = computed(() => counts.FOOD + counts.CUSTOM_RECIPE + counts.SUPPLEMENT)
const kpiCards = computed(() => buildKpiCards(query.type, todoCounts.value))
const activeKpiLabel = computed(
  () => kpiCards.value.find((c) => c.key === query.todoFilter)?.label || '',
)

const CUSTOM_RAW_STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: '待付款',
  PAID: '已付款',
  IN_PROGRESS: '制作中',
  DELIVERED: '已交付',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
}

function typeLabel(type: OrderCenterType) {
  if (type === 'FOOD') return '鲜食'
  if (type === 'CUSTOM_RECIPE') return '食谱定制'
  return '补剂'
}

function typeTagType(type: OrderCenterType) {
  if (type === 'FOOD') return 'success'
  if (type === 'CUSTOM_RECIPE') return 'warning'
  return 'primary'
}

function showSubtype(row: OrderCenterItem) {
  return row.type === 'FOOD' && Boolean(row.subtypeLabel)
}

function refundTagText(row: OrderCenterItem) {
  if (!row.refundAmount) return '部分退款'
  return `已退 ¥${formatMoney(row.refundAmount)}`
}

function payableAmount(row: OrderCenterItem): number {
  if (row.netAmount === null || row.netAmount === undefined) {
    return Number(row.amountTotal ?? 0)
  }
  return Number(row.netAmount)
}

function displayStatusLabel(row: OrderCenterItem) {
  if (row.stageLabel) return row.stageLabel
  if (row.type === 'CUSTOM_RECIPE') {
    return CUSTOM_RAW_STATUS_LABELS[String(row.rawStatus || '').toUpperCase()] || row.statusLabel
  }
  return row.statusLabel
}

function statusTagType(status: UnifiedStatusGroup) {
  if (status === 'CANCELLED') return 'info'
  if (status === 'COMPLETED') return 'success'
  if (status === 'TO_SHIP' || status === 'PENDING_PAYMENT') return 'warning'
  if (status === 'IN_PROGRESS') return 'primary'
  return ''
}

/**
 * 统一三类状态色：已完成(绿) 与 已取消(灰) 明确区分，避免定制单扫屏混淆。
 */
function statusTagTypeForRow(row: OrderCenterItem) {
  if (row.type === 'CUSTOM_RECIPE') {
    switch (String(row.rawStatus || '').toUpperCase()) {
      case 'PAID':
      case 'PENDING_PAYMENT':
        return 'warning'
      case 'IN_PROGRESS':
        return 'primary'
      case 'DELIVERED':
      case 'COMPLETED':
        return 'success'
      case 'CANCELLED':
        return 'info'
      default:
        return statusTagType(row.statusGroup)
    }
  }
  return statusTagType(row.statusGroup)
}

function formatMoney(value: number | null | undefined) {
  return Number(value || 0).toFixed(2)
}

function quickActionForRow(
  row: OrderCenterItem,
): { label: string; kind: 'open' | 'designer' } | null {
  if (row.needsRefundReview) return { label: '去审退款', kind: 'open' }
  if (row.type === 'CUSTOM_RECIPE') {
    const st = String(row.rawStatus || '').toUpperCase()
    if (st === 'IN_PROGRESS' && row.dogId) {
      return { label: '去设计', kind: 'designer' }
    }
    if (st === 'PAID') return { label: '去接单', kind: 'open' }
  }
  if (row.statusGroup === 'TO_SHIP') return { label: '去发货', kind: 'open' }
  if (row.type === 'FOOD' && row.rawStatus === 'PAID') {
    return { label: '去排产', kind: 'open' }
  }
  return null
}

function handleQuickAction(row: OrderCenterItem) {
  const action = quickActionForRow(row)
  if (!action) {
    openOrder(row)
    return
  }
  if (action.kind === 'designer') {
    window.open(`/order-design/${encodeURIComponent(row.orderNo)}`, '_blank')
    return
  }
  openOrder(row)
}

function syncUrlQuery() {
  const nextQuery = serializeOrderCenterQuery(query, dateRange.value)
  router.replace({ path: route.path, query: nextQuery }).catch(() => {})
}

let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  loading.value = true
  try {
    const result = await orderCenterApi.list({
      ...query,
      dateFrom: dateRange.value?.[0],
      dateTo: dateRange.value?.[1],
      dateField: query.type === 'SUPPLEMENT' ? query.dateField : 'created',
      keyword: query.keyword?.trim() || undefined,
      gift: query.type === 'CUSTOM_RECIPE' ? query.gift || undefined : undefined,
      hideInternal: query.hideInternal || undefined,
      readyToShipToday: query.readyToShipToday || undefined,
      selfUseScope:
        query.selfUseScope && query.selfUseScope !== 'ALL' ? query.selfUseScope : undefined,
      aftersale: query.aftersale || undefined,
      todoFilter: query.todoFilter || undefined,
    })
    if (seq !== loadSeq) return
    items.value = result.items
    total.value = result.total
    counts.FOOD = result.counts.FOOD
    counts.CUSTOM_RECIPE = result.counts.CUSTOM_RECIPE
    counts.SUPPLEMENT = result.counts.SUPPLEMENT
    todoCounts.value = result.todoCounts
    if (result.summary) {
      summary.orderCount = result.summary.orderCount
      summary.validOrderCount = result.summary.validOrderCount
      summary.cancelledCount = result.summary.cancelledCount
      summary.paidOrderCount = result.summary.paidOrderCount ?? 0
      summary.selfUseOrderCount = result.summary.selfUseOrderCount ?? 0
      summary.grossAmount = result.summary.grossAmount
      summary.refundAmount = result.summary.refundAmount
      summary.netAmount = result.summary.netAmount
    } else {
      summary.orderCount = result.total
      summary.validOrderCount = result.total
      summary.cancelledCount = 0
      summary.paidOrderCount = result.total
      summary.selfUseOrderCount = 0
      summary.grossAmount = null
      summary.refundAmount = null
      summary.netAmount = null
    }
  } finally {
    if (seq === loadSeq) {
      loading.value = false
    }
  }
}

function handleImmediateSearch() {
  query.page = 1
  syncUrlQuery()
  void load()
}

function handlePageChange() {
  syncUrlQuery()
  void load()
}

let keywordTimer: ReturnType<typeof setTimeout> | null = null
function handleKeywordInput() {
  if (keywordTimer) clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => {
    handleImmediateSearch()
  }, 300)
}

function handleTypeChange() {
  query.todoFilter = undefined
  if (query.type === 'FOOD') {
    if (!query.foodSubtype) query.foodSubtype = 'ALL'
  } else {
    query.foodSubtype = undefined
  }
  if (query.type !== 'CUSTOM_RECIPE') {
    query.gift = false
  }
  if (query.type !== 'SUPPLEMENT') {
    query.dateField = 'created'
  }
  const allowed = statusOptions.value.map((item) => item.value)
  if (query.status && !allowed.includes(query.status)) {
    query.status = undefined
  }
  handleImmediateSearch()
}

function toggleTodoFilter(key: OrderCenterTodoFilter) {
  query.todoFilter = query.todoFilter === key ? undefined : key
  handleImmediateSearch()
}

function clearTodoFilter() {
  query.todoFilter = undefined
  handleImmediateSearch()
}

function handleDatePresetChange(preset: string | number | boolean | undefined) {
  const key = (preset || 'all') as DatePresetKey
  dateRange.value = buildDatePresetRange(key)
  handleImmediateSearch()
}

function handleManualDateChange() {
  activeDatePreset.value = dateRange.value ? ('custom' as DatePresetKey) : 'all'
  handleImmediateSearch()
}

function handleReset() {
  query.type = undefined
  query.foodSubtype = undefined
  query.status = undefined
  query.todoFilter = undefined
  query.dateField = 'created'
  query.keyword = ''
  query.aftersale = false
  query.hideInternal = false
  query.readyToShipToday = false
  query.selfUseScope = 'ALL'
  query.gift = false
  query.sortBy = 'created_desc'
  query.page = 1
  dateRange.value = null
  activeDatePreset.value = 'all'
  syncUrlQuery()
  void load()
}

async function copyOrderNo(orderNo: string) {
  try {
    await navigator.clipboard.writeText(orderNo)
    ElMessage.success(`已复制订单号：${orderNo}`)
  } catch {
    ElMessage.info(orderNo)
  }
}

async function handleExportCsv() {
  exporting.value = true
  try {
    const res = await orderCenterApi.list({
      ...query,
      dateFrom: dateRange.value?.[0],
      dateTo: dateRange.value?.[1],
      dateField: query.type === 'SUPPLEMENT' ? query.dateField : 'created',
      keyword: query.keyword?.trim() || undefined,
      gift: query.type === 'CUSTOM_RECIPE' ? query.gift || undefined : undefined,
      hideInternal: query.hideInternal || undefined,
      readyToShipToday: query.readyToShipToday || undefined,
      selfUseScope:
        query.selfUseScope && query.selfUseScope !== 'ALL' ? query.selfUseScope : undefined,
      aftersale: query.aftersale || undefined,
      todoFilter: query.todoFilter || undefined,
      page: 1,
      pageSize: 100,
    })
    const csv = buildOrderCenterCsv(res.items)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `订单中心_${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    ElMessage.success(`已导出 ${res.items.length} 条订单`)
  } finally {
    exporting.value = false
  }
}

function openFoodOrder(id: string) {
  const cleanId = String(id || '').trim()
  if (!cleanId) return
  foodDrawerOrderId.value = cleanId
  foodDrawerVisible.value = true
}

function openFoodFullPage(id: string) {
  foodDrawerVisible.value = false
  router.push(`/orders/${id}`)
}

function openCustomOrder(orderId: string) {
  const id = String(orderId || '').trim()
  if (!id) return
  customDrawerOrderId.value = id
  customDrawerVisible.value = true
}

function openSupplementOrder(id: string) {
  const cleanId = String(id || '').trim()
  if (!cleanId) return
  supplementDrawerOrderId.value = cleanId
  supplementDrawerVisible.value = true
}

function openOrder(row: OrderCenterItem) {
  if (row.type === 'FOOD') {
    openFoodOrder(row.id)
    return
  }
  if (row.type === 'CUSTOM_RECIPE') {
    openCustomOrder(row.orderNo)
    return
  }
  openSupplementOrder(row.id)
}

function openAssistedOrder() {
  if (!isAdmin.value) return
  router.push('/custom-recipes/assisted-order')
}

onMounted(async () => {
  try {
    await load()
  } finally {
    if (initialOrderId && (!query.type || query.type === 'CUSTOM_RECIPE')) {
      openCustomOrder(initialOrderId)
    }
  }
})

onBeforeUnmount(() => {
  if (keywordTimer) clearTimeout(keywordTimer)
})

watch(
  () => route.query.orderId,
  (value) => {
    const id = String(value || '').trim()
    if (!id) return
    if (query.type && query.type !== 'CUSTOM_RECIPE') return
    openCustomOrder(id)
  },
)
</script>

<style scoped>
.order-center {
  padding: 12px 16px 20px;
}

.top-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.top-hint {
  color: #909399;
  font-size: 13px;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* 顶部 4 张分类专属待办卡片 */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

@media (max-width: 1024px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.kpi-card {
  text-align: left;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid #e4e7ed;
  background: #fff;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s, background-color 0.15s;
}

.kpi-card:hover {
  border-color: #409eff;
}

.kpi-card.is-active {
  border-color: #409eff;
  background: #ecf5ff;
  box-shadow: 0 0 0 1px rgba(64, 158, 255, 0.2);
}

.kpi-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.kpi-label {
  font-size: 13px;
  color: #606266;
}

.kpi-active-badge {
  font-size: 12px;
  color: #409eff;
  font-weight: 500;
}

.kpi-card-main {
  margin-top: 6px;
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.kpi-count {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.kpi-count.tone-primary {
  color: #409eff;
}

.kpi-count.tone-warning {
  color: #e6a23c;
}

.kpi-count.tone-danger {
  color: #f56c6c;
}

.kpi-count.tone-info {
  color: #606266;
}

.kpi-sub {
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 筛选卡片 */
.filter-card {
  margin-bottom: 12px;
}

.filter-card :deep(.el-card__body) {
  padding: 14px 16px 0;
}

.type-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding-bottom: 12px;
  border-bottom: 1px solid #f0f2f5;
}

.type-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.tab-count {
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
  opacity: 0.82;
}

.type-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sort-label {
  font-size: 12px;
  color: #909399;
}

.filter-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 12px 0;
}

.control-item {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.control-label {
  font-size: 13px;
  color: #606266;
  white-space: nowrap;
}

.control-checks {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.summary-strip {
  margin: 0 -16px;
  padding: 9px 16px;
  border-top: 1px solid #f0f2f5;
  background: #fafafa;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 13px;
  color: #606266;
}

.summary-metrics {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.summary-sep {
  color: #dcdfe6;
}

.text-danger {
  color: #f56c6c;
}

.text-success {
  color: #67c23a;
}

.active-filter-tip {
  font-size: 12px;
  color: #409eff;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* 表格 */
.table-card :deep(.clickable-row) {
  cursor: pointer;
}

.mono-num {
  font-variant-numeric: tabular-nums;
}

.order-no-line {
  display: flex;
  align-items: center;
  gap: 4px;
}

.copy-btn {
  padding: 0 4px;
  font-size: 12px;
  color: #909399;
}

.copy-btn:hover {
  color: #409eff;
}

.type-sub-line {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.content-main-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dog-pill {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 4px;
  background: #f4f4f5;
  border: 1px solid #e9e9eb;
  color: #303133;
  font-size: 12px;
  font-weight: 500;
}

.content-title {
  color: #303133;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.content-spec {
  margin-top: 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.customer-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.self-use-tag {
  background-color: #e6f7f7;
  border-color: #87d5d5;
  color: #0f766e;
}

.status-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.amount-main {
  font-weight: 600;
  color: #303133;
}

.settlement-line {
  margin-top: 3px;
}

.refund-sub {
  margin-top: 2px;
  font-size: 12px;
}

.schedule-overdue {
  color: #f56c6c;
  font-weight: 600;
}

.schedule-badge-line {
  margin-top: 4px;
}

.row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.quick-action-btn {
  font-weight: 500;
}

.muted {
  color: #909399;
  font-size: 12px;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

:deep(.unified-order-drawer) {
  max-width: 92vw;
}

:deep(.unified-order-drawer .el-drawer__body) {
  padding: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
</style>
