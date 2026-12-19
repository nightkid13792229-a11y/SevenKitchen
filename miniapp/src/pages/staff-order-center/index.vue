<template>
  <view class="page" :class="{ 'with-merge-bar': mergeMode }">
    <view class="head">
      <view class="head-text">
        <text class="title">订单中心</text>
        <text class="sub">鲜食 / 定制食谱 / 补剂统一查看</text>
      </view>
      <!-- 代客下单（2026-11-08，老板要求）：只给管理员。
           原本单独占一行、还带一句说明，太占地方；收成标题右侧一个小按钮。
           员工要看订单就从下面搜，不能从这里替顾客下单 —— 后端也一起收口了。 -->
      <view
        v-if="isAdmin"
        class="assist-btn"
        hover-class="assist-btn-hover"
        @tap="openAssistedOrder"
      >
        代客下单
      </view>
    </view>

    <!-- 2026-11-08：右上角的「刷新」去掉（老板要求）。进页面、从详情页返回都会自动刷新，
         换类型 / 换状态 / 搜索也会重新查，这个按钮纯属多余。 -->

    <!-- 搜索（2026-11-02）：老「后台订单」页的关键词搜索平移过来。
         订单号 / 顾客姓名 / 手机号 / 狗狗名都能搜；状态仍用下面的状态栏 -->
    <view class="search-bar">
      <view class="search-input-wrap">
        <text class="search-icon">🔍</text>
        <input
          class="search-input"
          v-model="searchKeyword"
          placeholder="订单号 / 姓名 / 手机号 / 狗狗名"
          confirm-type="search"
          @confirm="performSearch"
        />
        <text v-if="searchKeyword" class="search-clear" @tap.stop="clearSearchKeyword">×</text>
      </view>
      <text class="search-btn" @tap="performSearch">搜索</text>
    </view>

    <!-- 三类分开看：颜色跟卡片上的色条是同一套，别各写各的 -->
    <scroll-view class="type-tabs" scroll-x>
      <view
        v-for="tab in typeTabs"
        :key="tab.value || 'ALL'"
        class="type-tab"
        :class="[{ active: type === tab.value }, typeClass(tab.value)]"
        @tap="switchType(tab.value)"
      >
        {{ tab.label }}
      </view>
    </scroll-view>

    <!-- 鲜食子筛选（常规鲜食 / 试吃装）：在「全部」或「鲜食」下可见 -->
    <view v-if="type === '' || type === 'FOOD'" class="food-subtype-row">
      <view
        v-for="sub in foodSubtypeTabs"
        :key="sub.value || 'ALL'"
        class="food-subtype-chip"
        :class="{ active: foodSubtype === sub.value, 'is-tasting': sub.value === 'TASTING_PACK' }"
        @tap="switchFoodSubtype(sub.value)"
      >
        {{ sub.label }}
      </view>
    </view>

    <!-- 状态：完整一套，但只显示这个类型真实存在的状态 -->
    <scroll-view class="status-tabs" scroll-x>
      <view
        v-for="tab in visibleStatusTabs"
        :key="tab.value || 'ALL'"
        class="status-tab"
        :class="{ active: status === tab.value }"
        @tap="switchStatus(tab.value)"
      >
        {{ tab.label }}
      </view>
    </scroll-view>

    <!-- 合并发货（2026-11-10）：入口从旧「后台订单」列表搬过来。
         进选择态后才能勾单，平时点卡片照旧进详情，不打扰日常看单。 -->
    <view class="filter-row">
      <view class="filter-left">
        <text
          class="ready-today-toggle"
          :class="{ active: onlyReadyToShipToday }"
          @tap="toggleReadyToShipToday"
        >
          今日可发
        </text>
        <text class="aftersale-toggle" :class="{ active: onlyAftersale }" @tap="toggleAftersale">
          只看售后
        </text>
        <text class="merge-toggle" :class="{ active: mergeMode }" @tap="toggleMergeMode">
          {{ mergeMode ? '取消' : '合并发货' }}
        </text>
      </view>
      <text class="total">共 {{ total }} 单</text>
    </view>

    <!-- 自用单正交筛选：全部 / 仅付费单 / 仅自用单 -->
    <view class="self-use-scope-row">
      <text
        v-for="opt in SELF_USE_SCOPE_OPTIONS"
        :key="opt.value"
        class="self-use-scope-pill"
        :class="{ active: selfUseScope === opt.value }"
        @tap="switchSelfUseScope(opt.value)"
      >
        {{ opt.label }}
      </text>
    </view>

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
          <!-- 2026-11-08：显示真实阶段（已付款/采购中/生产中…），不再统一写「处理中」 -->
          <text class="status">{{ item.stageLabel || item.statusLabel }}</text>
        </view>

        <!-- 主行显示食谱名；三类卡片下面都补一行顾客/狗狗（2026-11-02 老板要求）。
             手机号仍然不显示：员工按食谱干活，电话去详情页看 -->
        <view v-if="item.recipeName" class="order-main">
          <text class="recipe-name">{{ item.recipeName }}</text>
        </view>

        <!-- 三类卡片：姓名 + 狗狗名，现场认单用；缺哪项就只显示另一项。
             2026-11-14 老板要求：不再写「顾客 / 狗狗」前缀，只显示内容；
             鲜食卡片再补一段分装规格（袋数 × 每袋克重），
             员工在列表上就能对上要装几袋、每袋多少克。 -->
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

        <view class="tags-row">
          <!-- 售后标签（2026-10-30）：进行中橙色、已结束灰色。
               已结束的也要标出来——退款成功后订单会变成「已取消」，
               不标的话员工根本看不出这单退过款。
               2026-11-08：主状态已经是「售后中」时不再重复挂同一个词；
               「退款中 / 售后待处理」这类不同的说法照常显示。 -->
          <text
            v-if="item.aftersaleLabel && item.aftersaleLabel !== item.stageLabel"
            class="mini-tag"
            :class="item.hasOpenAftersale ? 'aftersale' : 'aftersale-closed'"
          >
            {{ item.aftersaleLabel }}
          </text>
          <!-- 退款（2026-12-04）：退款不改订单状态，光看主状态看不出退过款；
               全额退完还挂着「已付款」，员工会照常做出来、发出去。
               金额只给管理员看（员工端 amountTotal 本来就是 null），员工只看结论。 -->
          <text v-if="item.refundState === 'FULL'" class="mini-tag refund">已全额退款</text>
          <text v-else-if="item.refundState === 'PARTIAL'" class="mini-tag refund">
            {{ refundTagText(item) }}
          </text>
          <text v-else-if="hasPendingRefund(item)" class="mini-tag refund-pending">退款处理中 · 到账后自动取消</text>
          <!-- 退款待审核（2026-11-10）：旧「后台订单」列表下线后把这个词补回来。
               只给管理员看 —— 退款审批在详情页，员工看到只会问「为什么我不能点」。 -->
          <text
            v-if="isAdmin && item.needsRefundReview"
            class="mini-tag refund-review"
          >退款待审核</text>
          <text v-if="item.isGift" class="mini-tag gift">赠送</text>
          <text v-if="item.isSelfUse" class="mini-tag self-use">自用</text>
          <text
            v-if="shippingBadgeFor(item)"
            class="mini-tag"
            :class="shippingBadgeFor(item)!.className"
          >
            {{ shippingBadgeFor(item)!.label }}
          </text>
          <text
            v-if="item.subtypeLabel && item.type === 'FOOD' && item.subtypeLabel !== '试吃装'"
            class="mini-tag subtype"
          >
            {{ item.subtypeLabel }}
          </text>
        </view>

        <!-- 未发货的鲜食/试吃/补剂补一行轻量预计发货日（2026-12-20） -->
        <view v-if="showExpectedShipDate(item)" class="ship-eta-line">
          <text class="ship-eta-label">预计发货</text>
          <text class="ship-eta-val">{{ String(item.expectedShippingDate).slice(5, 10) }}</text>
        </view>

        <!-- 只保留「下单时间」（老板 2026-10-30）：生产日/分装日不再放到卡片上，
             一个小标签说明这是下单时间，免得跟别的日期混淆 -->
        <view class="order-bottom">
          <text class="time-label">下单时间</text>
          <text class="meta">{{ formatTime(item.createdAt) }}</text>
          <!-- 金额（2026-12-04）：退过款的单显示实收，自用单标明内部自用 ¥0.00 -->
          <text v-if="item.isSelfUse" class="amount amount--self-use">
            内部自用 ¥0.00
          </text>
          <text v-else-if="item.amountTotal !== null" class="amount">
            ¥{{ Number(payableAmount(item) || 0).toFixed(2) }}
          </text>
        </view>
        <!-- 退款明细（2026-12-04）：整行放下方，别把右下角那点宽度挤爆 -->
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

        <!-- 入口：没东西可看就整块不出现，不置灰。
             勾选态整块收起，整张卡片都是"勾"的热区，避免误点单笔发货 -->
        <view
          v-if="!mergeMode && (canShipItem(item) || canOpenRecipe(item) || canOpenDog(item))"
          class="order-actions"
        >
          <!-- 待发货的单直接在列表上发货（老板 2026-10-30：以前列表就有这个） -->
          <text v-if="canShipItem(item)" class="entry primary" @tap.stop="openShip(item)">发货</text>
          <text v-if="canOpenRecipe(item)" class="entry" @tap.stop="openRecipe(item)">
            {{ recipeEntryLabel(item) }}
          </text>
          <text v-if="canOpenDog(item)" class="entry" @tap.stop="openDog(item)">看狗狗</text>
        </view>
      </view>

      <view v-if="items.length === 0" class="state">没有符合条件的订单</view>
      <view v-if="hasMore" class="load-more" @tap="loadMore">加载更多</view>
    </template>

    <!-- 合并发货：底部操作条（同旧后台订单页，2026-11-10 搬过来） -->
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

    <!-- 列表直接发货（2026-11-11 老板要求）：不再跳到详情页，
         发完留在这一页继续发下一单。抽屉和详情页是同一份组件。 -->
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
  /** 统一状态组的中文名（兼容旧接口；卡片优先用 stageLabel） */
  statusLabel: string
  /** 真实阶段：已付款 / 采购中 / 生产中 / 分装中 / 制作中 / 已交付（2026-11-08） */
  stageLabel?: string
  /** 统一状态组（TO_SHIP = 待发货）；列表上据此决定要不要给「发货」 */
  statusGroup: string
  /** 卡片主行显示的食谱名；空 = 这单没绑定食谱（多数补剂单） */
  recipeName: string | null
  /** 顾客主键：合并发货前用来拦「不同顾客不能同票」；接口一直有返回 */
  customerId: string
  /** 顾客昵称；三类卡片上都显示（2026-11-02） */
  customerName: string | null
  /** 狗狗名；三类卡片上都显示（2026-11-02） */
  dogName: string | null
  createdAt: string
  amountTotal: number | null
  /**
   * 退款（2026-12-04）：订单表上没有退款字段，后端读模型会把
   * 微信原路退 + 线下退款登记一起算好再给。旧接口没有这几个字段时按「没退过」处理。
   *
   * 为什么要它：全额退款不会改订单状态，卡片只读状态就永远写「已付款」，
   * 老板退完款还以为没退成功，单子照样排产发货。
   */
  refundAmount?: number
  refundPendingAmount?: number
  /** 是否正处于微信退款处理中（2026-12-15，员工端金额脱敏但仍需锁死发货） */
  isRefundProcessing?: boolean
  /** 实收 = 订单金额 − 已退；员工端不看金额，后端给 null */
  netAmount?: number | null
  refundState?: 'NONE' | 'PARTIAL' | 'FULL'
  /** 是否有未完结的售后（待受理/处理中）：决定标签是橙色还是灰色 */
  hasOpenAftersale: boolean
  /** 售后标签文案；空 = 这单从来没提过售后。已结束的也会出现（2026-10-30） */
  aftersaleLabel: string | null
  /**
   * 退款待审核（2026-11-10）：鲜食单进了售后、类型是退款，还在等管理员审批。
   * 老接口/旧缓存没有这个字段时按 false 处理，标签就不显示。
   */
  needsRefundReview?: boolean
  isGift: boolean
  isSelfUse?: boolean
  subtypeLabel: string | null
  scheduledDate: string | null
  /** 鲜食：这一单的订单项（看「下单那一版」要用它） */
  itemId: string | null
  /** 可打开的食谱；空 = 这单没有可看的食谱 */
  recipeId: string | null
  /** 可打开的狗狗档案；空 = 这单没关联狗 */
  dogId: string | null
  /**
   * 鲜食分装规格（2026-11-14）：卡片「姓名 · 狗狗」这一行后面显示的
   * `4袋×250g` 就靠这三个字段。定制 / 补剂没有分装，恒为 null。
   */
  packageCount: number | null
  packageSpecG: number | null
  /** 多组分装（优先）；空 = 老订单只存了单组规格 */
  packagePlan: Array<{ packageSpecG: number; packageCount: number }> | null
  /** 统一预计可发货日（YYYY-MM-DD，2026-12-20） */
  expectedShippingDate?: string | null
  shippingReadiness?: 'READY_TODAY' | 'BLOCKED' | 'UPCOMING' | 'NOT_APPLICABLE'
  shippingBlockReason?: string | null
  isShippingOverdue?: boolean
  shippingOverdueDays?: number
  needsPackingConfirm?: boolean
}

const TYPE_META: Record<string, { label: string; className: string }> = {
  FOOD: { label: '鲜食', className: 'is-food' },
  CUSTOM_RECIPE: { label: '定制', className: 'is-custom' },
  SUPPLEMENT: { label: '补剂', className: 'is-supp' },
}

const typeTabs = [
  { label: '全部', value: '' },
  { label: '鲜食', value: 'FOOD' },
  { label: '定制', value: 'CUSTOM_RECIPE' },
  { label: '补剂', value: 'SUPPLEMENT' },
]

/**
 * 状态筛选（2026-11-08）：按**真实阶段**筛，卡片写什么就筛什么。
 *
 * 「处理中」把已付款 / 采购中 / 生产中压成一句话，员工看不出单子停在哪一步；
 * 草稿单（原来的「待处理」）顾客还没提交支付、员工做不了任何事，入口去掉，
 * 后端也不再把它放进列表。
 */
const ALL_STATUS_TABS = [
  { label: '全部', value: '' },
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
]

/**
 * 每个类型**真实存在**的阶段。
 *
 * 定制是食谱交付，没有采购 / 发货这一段流程；
 * 补剂没有采购 / 生产：付了钱就能打标签发货，所以没有「已付款」这一档，
 * PAID 直接算「待发货」（和补剂详情页一致）。
 * 以前这三类共用一套 tab，点「已发货」时定制单会整片消失，
 * 看起来像丢数据 —— 实际是它压根没有这个状态。
 */
const TYPE_STATUS_VALUES: Record<string, string[]> = {
  '': ALL_STATUS_TABS.map((tab) => tab.value),
  FOOD: [
    '',
    'PENDING_PAYMENT',
    'PAID',
    'PURCHASING',
    'IN_PRODUCTION',
    'TO_SHIP',
    'SHIPPED',
    'COMPLETED',
    'CANCELLED',
  ],
  CUSTOM_RECIPE: [
    '',
    'PENDING_PAYMENT',
    'PAID',
    'MAKING',
    'DELIVERED',
    'COMPLETED',
    'CANCELLED',
  ],
  SUPPLEMENT: [
    '',
    'PENDING_PAYMENT',
    'PACKING',
    'TO_SHIP',
    'SHIPPED',
    'COMPLETED',
    'CANCELLED',
  ],
}

const foodSubtypeTabs: Array<{ label: string; value: '' | 'REGULAR' | 'TASTING_PACK' }> = [
  { label: '全部鲜食', value: '' },
  { label: '常规鲜食', value: 'REGULAR' },
  { label: '试吃装', value: 'TASTING_PACK' },
]

const type = ref('')
const foodSubtype = ref<'' | 'REGULAR' | 'TASTING_PACK'>('')
const status = ref('')
const onlyAftersale = ref(false)
const onlyReadyToShipToday = ref(false)
type SelfUseScope = 'ALL' | 'PAID_ONLY' | 'SELF_USE_ONLY'
const SELF_USE_SCOPE_OPTIONS: Array<{ label: string; value: SelfUseScope }> = [
  { label: '全部', value: 'ALL' },
  { label: '仅付费单', value: 'PAID_ONLY' },
  { label: '仅自用单', value: 'SELF_USE_ONLY' },
]
const selfUseScope = ref<SelfUseScope>('ALL')
/**
 * 合并发货（2026-11-10）：入口从旧「后台订单」列表搬过来。
 * 合并 / 拆包共用一个「发货单」页：勾 1 张单 + 加包裹就是拆包，
 * 勾 2~10 张同地址的待发货鲜食单就是合并。
 */
const mergeMode = ref(false)
const selectedOrderIds = ref<string[]>([])
/** 这次选择锁定的顾客：勾第二张前先比，免得白填一屏运单才被后端拒 */
const selectedCustomerId = ref<string | null>(null)
/** 正在往「发货单」页跳：既防双击 push 两个页面，也用来区分「从发货单返回」和「切微信回前台」 */
let leavingForShipment = false
/** 一票上限，跟后端 MAX_ORDERS_PER_SHIPMENT 对齐 */
const MAX_MERGE_ORDERS = 10
/** 关键词：订单号 / 顾客姓名 / 手机号 / 狗狗名（后端统一处理三类订单） */
const searchKeyword = ref('')
const items = ref<OrderCenterItem[]>([])
const loading = ref(false)
const page = ref(1)
const total = ref(0)
const pageSize = 20
const hasMore = ref(false)

const visibleStatusTabs = computed(() => {
  const allowed = TYPE_STATUS_VALUES[type.value] || TYPE_STATUS_VALUES['']
  return ALL_STATUS_TABS.filter((tab) => allowed.includes(tab.value))
})

function typeLabel(value: string) {
  return TYPE_META[value]?.label || value
}

/** 颜色类名：后端若冒出没见过的类型，这里回落成空串，不要整页崩掉 */
function typeClass(value: string) {
  return TYPE_META[value]?.className || ''
}

/**
 * 鲜食卡片上的分装规格（2026-11-14）：`4袋×250g`。
 *
 * 只有鲜食有分装这回事；定制 / 补剂直接返回空串，这一行只显示姓名和狗狗。
 * 老订单没有 packagePlan，用 packageCount / packageSpecG 兜底；
 * 两样都缺就不显示，绝不写「0袋×0g」。
 *
 * 试吃装（2026-11-15）：它的袋数是「所有菜 × 所有套」的总数，
 * 写成「共12袋×250g」，避免被读成一道菜装 12 袋。
 */
function foodSpecLabel(item: OrderCenterItem) {
  if (item.type !== 'FOOD') return ''
  return formatOrderPackageSpec(item, {
    totalPrefix: item.subtypeLabel === '试吃装',
  })
}

function formatTime(value: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** 点搜索 / 键盘回车都走这里：从第 1 页重新查，别把上一次的结果留在后面 */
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
      hasMore.value = items.value.length < total.value
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' })
    }
  } finally {
    loading.value = false
  }
}

function switchType(next: string) {
  // 换筛选就清掉勾选：否则选中的单可能已经不在当前列表里，员工看不见却还被带上
  resetMergeSelection()
  type.value = next
  if (next !== '' && next !== 'FOOD') {
    foodSubtype.value = ''
  }
  // 换类型后当前状态可能不存在了（比如「已发货」在定制里没有）
  const allowed = TYPE_STATUS_VALUES[next] || TYPE_STATUS_VALUES['']
  if (!allowed.includes(status.value)) status.value = ''
  load()
}

function switchFoodSubtype(next: '' | 'REGULAR' | 'TASTING_PACK') {
  resetMergeSelection()
  foodSubtype.value = next
  load()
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

/**
 * 已全额退款（2026-12-04）：钱都退完了，这单绝不能再发出去 —— 发一单赔一单。
 * 主状态还是「待发货」的老单（退款时没勾停单的）靠这条兜住。
 */
function isFullyRefunded(item: OrderCenterItem) {
  return item.refundState === 'FULL'
}

/**
 * 只有「待发货」才给发货按钮：鲜食是急冻完成，补剂是分装完成。
 * 定制单没有发货环节（食谱是线上交付）。
 * 已全额退款的单也不给 —— 钱退了再发货就是白送一单。
 */
function canShipItem(item: OrderCenterItem) {
  return (
    item.statusGroup === 'TO_SHIP' &&
    item.type !== 'CUSTOM_RECIPE' &&
    !isFullyRefunded(item) &&
    !hasPendingRefund(item)
  )
}

/**
 * 能不能进合并发货。
 *
 * 后端「一票发货」只认鲜食的待发货单（FREEZING）；补剂、定制单各有各的
 * 发货 / 交付流程，混进来后端也会拒。这里提前拦住，别让员工勾了半天、
 * 填完单号才报错。
 *
 * 试吃装是现货：后端订单中心把「试吃装 PAID」归进 TO_SHIP（和普通鲜食
 * 的 PAID 分开），所以这里不用再单独判类型，statusGroup 已经能区分。
 */
function canMergeItem(item: OrderCenterItem) {
  return (
    item.type === 'FOOD' &&
    item.statusGroup === 'TO_SHIP' &&
    !isFullyRefunded(item) &&
    !hasPendingRefund(item)
  )
}

/** 部分退款的标签：管理员看到退了多少钱，员工只看到「部分退款」 */
function refundTagText(item: OrderCenterItem) {
  if (item.amountTotal === null || !item.refundAmount) return '部分退款'
  return `已退 ¥${Number(item.refundAmount).toFixed(2)}`
}

/** 退款已发起、微信还没回执（还没到账，不算已退） */
function hasPendingRefund(item: OrderCenterItem) {
  return Boolean(item.isRefundProcessing) || Number(item.refundPendingAmount || 0) > 0
}

/** 卡片上该显示的钱：退过款就是实收，没退过就是原价 */
function payableAmount(item: OrderCenterItem) {
  return item.netAmount === null || item.netAmount === undefined
    ? item.amountTotal
    : item.netAmount
}

/** 退出选择态并清空勾选（换筛选、返回列表、取消时都走这里） */
function resetMergeSelection() {
  mergeMode.value = false
  selectedOrderIds.value = []
  selectedCustomerId.value = null
}

function toggleMergeMode() {
  if (mergeMode.value) {
    resetMergeSelection()
    return
  }

  /**
   * 合并不是只看状态就够：后端「只看售后」会直接覆盖状态条件
   * （foodStatusWhere 里 aftersale 优先），不关掉的话进来只剩售后单，
   * 整页点不动。所以三个筛选一起收口，别再手写漏字段。
   */
  const needReload =
    onlyAftersale.value || type.value !== 'FOOD' || status.value !== 'TO_SHIP'

  onlyAftersale.value = false
  type.value = 'FOOD'
  status.value = 'TO_SHIP'
  mergeMode.value = true
  selectedOrderIds.value = []
  selectedCustomerId.value = null
  if (needReload) {
    load()
    uni.showToast({ title: '已切到鲜食 / 待发货', icon: 'none' })
  }
}

/** 选择态点卡片 = 勾选 / 取消勾选；平时还是进详情 */
function onCardTap(item: OrderCenterItem) {
  if (!mergeMode.value) {
    openOrder(item)
    return
  }

  // 已勾上的永远能取消：勾完被别处发了，也得能点掉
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
  // 同顾客才可能同地址：先拦顾客，地址仍由后端在提交时校验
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

/**
 * 发货（2026-11-11 改）：鲜食单直接在列表里开抽屉，不再跳详情页 ——
 * 一天多单发货时，跳进详情再退回来每单都得多点两下。
 *
 * 抽屉和详情页用**同一个组件**，所以不会出现两套发货流程；
 * 收货人/电话对不上时仍然只能去详情页改地址，抽屉里留了入口。
 *
 * 补剂单还是走它自己的详情页（补剂有独立的分装/发货流程）。
 */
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
/** 正在拉这一单的详情（防连点，别开两个抽屉） */
const shipLoading = ref(false)
/** 抽屉要的是「当前地址」，列表卡片上只有一个地址摘要，所以点开时现拉一次详情 */
const shipOrderData = ref<any>(null)
const shipSourceItem = ref<OrderCenterItem | null>(null)

const shipDogSummary = computed(() => {
  const data = shipOrderData.value
  const items =
    data && Array.isArray(data.items) && data.items.length
      ? data.items
      : data?.firstItem
        ? [data.firstItem]
        : []
  return buildShipDogSummary(items) || shipSourceItem.value?.dogName || ''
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

/** 发完货：关掉抽屉、刷新列表，人还留在订单中心，方便接着发下一单 */
function onShipped() {
  shipDrawerVisible.value = false
  load()
}

/**
 * 收件人对不上：地址只能去详情页改（列表没有地址面板）。
 * 不自动打开发货弹窗 —— 先把地址改对，回来再发。
 */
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

/**
 * 三类订单的食谱入口不是同一个页面，别图省事共用一个：
 *   · 鲜食：`itemId` → 下单快照页（那一版配方只存在订单项里）
 *   · 定制：`recipeId + orderNo` → 食谱详情，按交付冻结的版本打开
 *   · 补剂：`recipeId` → 食谱详情当前版（补剂没有"交付版本"这回事）
 */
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

/**
 * 卡片点开到哪里（2026-11-08 修）。
 *
 * 定制单一度指到**顾客侧**的订单详情页，那一页只认 `orderId=<订单号>`
 * （这里传的却是主键），而且只允许下单顾客本人访问 ——
 * 员工点进去永远停在「订单加载失败」。
 *
 * 员工端能看的就是「这单交付的食谱」（食谱详情页对 STAFF/ADMIN 有放行），
 * 所以定制单的卡片和「看食谱」走同一个入口；还没交付就明说，不跳空页。
 */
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

/**
 * 每次页面显示都重新拉一次（2026-11-08 修）。
 *
 * 以前只在 onMounted 加载：从详情页返回时页面不会重建，卡片永远停在
 * 「进去之前」那一份。员工在详情页点了「无需发货」，回到订单中心
 * 仍然写着「待发货」、还挂着「发货」按钮（数据库里其实已经结案），
 * 看起来就像点了没生效。现在改成页面一显示就刷新，状态和按钮都跟着变。
 */
onShow(() => {
  /**
   * 只清「从发货单返回」这一种：小程序切到后台再回来也会触发 onShow，
   * 不能因为老板去看了一眼微信就把勾好的单全清掉（2026-11-10 评审）。
   */
  if (leavingForShipment) {
    leavingForShipment = false
    resetMergeSelection()
  }
  load()
})
</script>

<style scoped>
.page { min-height: 100vh; background: #f5f6f8; padding: 24rpx; box-sizing: border-box; }
.head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18rpx; }
/* 标题区让出右侧按钮的位置；窄屏时副标题省略，不要把按钮挤出去 */
.head-text { flex: 1; min-width: 0; }
.title { display: block; font-size: 38rpx; font-weight: 700; color: #1e3a2f; }
.sub { display: block; margin-top: 6rpx; color: #909399; font-size: 23rpx; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 代客下单：标题右侧的小胶囊，沿用搜索按钮的主色，不另起一套视觉 */
.assist-btn { flex: none; margin-left: 16rpx; padding: 0 26rpx; height: 64rpx; line-height: 64rpx; border-radius: 32rpx; background: #1e3a2f; color: #fff; font-size: 25rpx; font-weight: 600; }
.assist-btn-hover { background: #2f5a48; }

/* 搜索：跟卡片同一套白底圆角，按钮用主色，别做成另一套视觉 */
.search-bar { display: flex; align-items: center; gap: 14rpx; margin-bottom: 16rpx; }
.search-input-wrap { flex: 1; display: flex; align-items: center; min-height: 76rpx; padding: 0 22rpx; background: #fff; border-radius: 38rpx; border: 1rpx solid #e4e7ed; box-sizing: border-box; }
.search-icon { margin-right: 10rpx; color: #909399; font-size: 24rpx; }
.search-input { flex: 1; min-width: 0; height: 76rpx; font-size: 24rpx; color: #303133; }
.search-clear { padding: 0 6rpx 0 12rpx; color: #b0b4bb; font-size: 30rpx; line-height: 1; }
.search-btn { flex: none; padding: 0 28rpx; height: 76rpx; line-height: 76rpx; border-radius: 38rpx; background: #1e3a2f; color: #fff; font-size: 24rpx; font-weight: 600; }

.type-tabs { white-space: nowrap; margin-bottom: 12rpx; }
.type-tab { display: inline-block; padding: 12rpx 26rpx; margin-right: 12rpx; border-radius: 30rpx; background: #fff; color: #606266; font-size: 26rpx; }
.type-tab.is-food { border: 1rpx solid #c9dccf; }
.type-tab.is-custom { border: 1rpx solid #c6d6ea; }
.type-tab.is-supp { border: 1rpx solid #e6d2b8; }
.type-tab.active { background: #1e3a2f; color: #fff; border-color: #1e3a2f; }
.type-tab.is-custom.active { background: #2f5f9e; border-color: #2f5f9e; }
.type-tab.is-supp.active { background: #b1722c; border-color: #b1722c; }

.status-tabs { white-space: nowrap; margin-bottom: 12rpx; }
.food-subtype-row { display: flex; align-items: center; gap: 12rpx; margin-bottom: 12rpx; }
.food-subtype-chip { padding: 8rpx 20rpx; border-radius: 24rpx; background: #fff; color: #606266; font-size: 22rpx; border: 1rpx solid #e4e7ed; }
.food-subtype-chip.active { background: #eef2e4; color: #1e3a2f; border-color: #c9dccf; font-weight: 600; }
.food-subtype-chip.is-tasting.active { background: #f6efe0; color: #7a5c28; border-color: #e8d5b0; font-weight: 600; }
.tasting-inline-tag { flex: none; padding: 4rpx 12rpx; margin-right: 10rpx; border-radius: 6rpx; background: #f6efe0; color: #7a5c28; border: 1rpx solid #e8d5b0; font-size: 21rpx; font-weight: 600; }
.status-tab { display: inline-block; padding: 10rpx 18rpx; margin-right: 8rpx; border-radius: 8rpx; color: #909399; font-size: 23rpx; }
.status-tab.active { background: #e8f1ec; color: #1e3a2f; font-weight: 600; }

.filter-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16rpx; }
.filter-left { display: flex; align-items: center; gap: 12rpx; min-width: 0; }
.aftersale-toggle { padding: 14rpx 26rpx; border-radius: 26rpx; background: #fff; color: #909399; font-size: 23rpx; line-height: 1.2; border: 1rpx solid #e4e7ed; }
.aftersale-toggle.active { background: #fdf6ec; color: #b88230; border-color: #f0d9b5; font-weight: 600; }
.ready-today-toggle { padding: 14rpx 26rpx; border-radius: 26rpx; background: #fff; color: #2e7d4f; font-size: 23rpx; line-height: 1.2; border: 1rpx solid #c8e6c9; }
.ready-today-toggle.active { background: #2e7d4f; color: #fff; border-color: #2e7d4f; font-weight: 600; }
/* 合并发货开关：跟「只看售后」同尺寸，选中后变主色，跟底部操作条呼应 */
.merge-toggle { padding: 14rpx 26rpx; border-radius: 26rpx; background: #fff; color: #2b5040; font-size: 23rpx; line-height: 1.2; border: 1rpx solid #c9dccf; }
.merge-toggle.active { background: #1e3a2f; color: #fff; border-color: #1e3a2f; font-weight: 600; }
.total { flex: none; margin-left: 12rpx; color: #909399; font-size: 22rpx; }

.order-card { position: relative; background: #fff; border-radius: 16rpx; padding: 22rpx 22rpx 18rpx 30rpx; margin-bottom: 16rpx; overflow: hidden; }
/* 选择态：勾中的描边，不能合并的压暗（还能点，点了会给提示） */
.order-card.is-picked { box-shadow: 0 0 0 2rpx #1e3a2f inset; }
.order-card.is-unmergeable { opacity: 0.55; }
.pick-badge { position: absolute; top: 16rpx; right: 16rpx; width: 34rpx; height: 34rpx; border-radius: 50%; border: 2rpx solid #c9d2cc; background: #fff; box-sizing: border-box; z-index: 2; }
.pick-badge.on { border-color: #1e3a2f; background: #1e3a2f; }
.pick-badge.on::after { content: ''; position: absolute; left: 10rpx; top: 5rpx; width: 8rpx; height: 15rpx; border-right: 3rpx solid #fff; border-bottom: 3rpx solid #fff; transform: rotate(45deg); }
/* 左侧色条：三类各一个颜色，扫列表时靠它分辨 */
.type-bar { position: absolute; left: 0; top: 0; bottom: 0; width: 8rpx; background: #1e3a2f; }
.order-card.is-custom .type-bar { background: #2f5f9e; }
.order-card.is-supp .type-bar { background: #b1722c; }

.order-top { display: flex; justify-content: space-between; align-items: center; }
.order-left { display: flex; align-items: center; min-width: 0; }
.type-tag { flex: none; padding: 4rpx 12rpx; margin-right: 12rpx; border-radius: 6rpx; background: #e8f1ec; color: #1e3a2f; font-size: 21rpx; }
.order-card.is-custom .type-tag { background: #eaf1fa; color: #2f5f9e; }
.order-card.is-supp .type-tag { background: #fbf1e6; color: #b1722c; }
.order-no { font-size: 25rpx; color: #303133; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status { flex: none; margin-left: 14rpx; color: #b88230; font-size: 23rpx; }
/* 选择态右上角有勾选框，状态文字让开，别叠在一起 */
.order-top.with-pick .status { margin-right: 46rpx; }

.order-main { display: flex; align-items: baseline; margin-top: 16rpx; }
.recipe-name { font-size: 29rpx; font-weight: 600; color: #1e3a2f; }
/* 三类卡片上的姓名 / 狗狗名：小字一行，别抢食谱名的注意力；
   鲜食后面再接一段分装规格（2026-11-14） */
.order-people { display: flex; align-items: center; flex-wrap: wrap; margin-top: 8rpx; }
.person { font-size: 22rpx; color: #606266; }
/* 分装规格：比姓名稍深一点，扫单时能先看到袋数和克重 */
.person.spec { color: #2b5040; font-weight: 600; }
.person-sep { margin: 0 10rpx; color: #c0c4cc; font-size: 22rpx; }

.tags-row { display: flex; flex-wrap: wrap; margin-top: 10rpx; }
.mini-tag { margin: 0 10rpx 6rpx 0; padding: 3rpx 10rpx; border-radius: 6rpx; font-size: 20rpx; }
.mini-tag.aftersale { background: #fdf6ec; color: #b88230; }
/* 已结束的售后：灰底，跟"还在处理"一眼分开，别抢注意力 */
.mini-tag.aftersale-closed { background: #f2f3f5; color: #909399; }
/* 退款待审核（2026-11-10）：比「售后中」的橙色再急一档，管理员一眼能挑出来 */
.mini-tag.refund-review { background: #fdecea; color: #c0392b; }
/* 退款（2026-12-04）：钱的事比履约更急，用红底跟「售后中」的橙区分开 */
.mini-tag.refund { background: #fdecea; color: #c0392b; }
.mini-tag.refund-pending { background: #fdf6ec; color: #b88230; }
.mini-tag.gift { background: #eaf5ec; color: #2e7d4f; }
.mini-tag.self-use { background: #ccfbf1; color: #0f766e; border: 1rpx solid #5eead4; }
.mini-tag.ready-today { background: #eaf5ec; color: #2e7d4f; border: 1rpx solid #b7dfc0; font-weight: 600; }
.mini-tag.ship-overdue { background: #fef0f0; color: #c4362f; border: 1rpx solid #f5c6c4; font-weight: 600; }
.mini-tag.ship-wait { background: #fdf6ec; color: #b88230; border: 1rpx solid #f0d9b5; }
.ship-eta-line { display: flex; align-items: center; gap: 10rpx; margin-top: 8rpx; font-size: 22rpx; color: #4f6458; }
.ship-eta-label { padding: 2rpx 10rpx; border-radius: 6rpx; background: #f0f5f2; color: #2b5040; }
.ship-eta-val { font-weight: 500; }
.amount--self-use { color: #0f766e; font-size: 24rpx; }
.self-use-scope-row { display: flex; align-items: center; gap: 12rpx; padding: 0 24rpx 14rpx; }
.self-use-scope-pill { padding: 6rpx 18rpx; border-radius: 999rpx; font-size: 22rpx; color: #475569; background: #ffffff; border: 1rpx solid #dbe1ea; }
.self-use-scope-pill.active { color: #0f766e; background: #ccfbf1; border-color: #14b8a6; font-weight: 600; }
.mini-tag.subtype { background: #f2f3f5; color: #606266; }

.order-bottom { display: flex; align-items: center; margin-top: 10rpx; }
/* 小字说明：这是「下单时间」，不是生产日 */
.time-label { margin-right: 8rpx; padding: 2rpx 10rpx; border-radius: 6rpx; background: #f2f3f5; color: #909399; font-size: 20rpx; }
.meta { color: #909399; font-size: 22rpx; }
.amount { margin-left: auto; color: #1e3a2f; font-size: 28rpx; font-weight: 600; }
/* 退款明细（2026-12-04）：原价 + 已退，靠右小字一行 */
.refund-line { display: flex; justify-content: flex-end; margin-top: 4rpx; }
.refund-line-text { color: #909399; font-size: 20rpx; }

.order-actions { display: flex; justify-content: flex-end; margin-top: 16rpx; padding-top: 14rpx; border-top: 1rpx solid #f2f3f5; }
.entry { margin-left: 14rpx; padding: 8rpx 20rpx; border-radius: 24rpx; background: #f5f6f8; color: #2b5040; font-size: 22rpx; }
.entry.primary { background: #1e3a2f; color: #fff; font-weight: 600; }

.state { padding: 120rpx 0; text-align: center; color: #909399; font-size: 24rpx; }
/* 合并发货底部操作条：固定在最下面，给页面留出等高空白，别盖住最后一张单 */
.page.with-merge-bar { padding-bottom: calc(180rpx + env(safe-area-inset-bottom)); }
.merge-bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 20rpx; padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom)); background: #fff; border-top: 1rpx solid #eef0f2; box-shadow: 0 -4rpx 16rpx rgba(0, 0, 0, 0.04); }
.merge-bar-info { display: flex; flex-direction: column; min-width: 0; }
.merge-bar-count { font-size: 26rpx; font-weight: 700; color: #1f2d27; }
.merge-bar-hint { margin-top: 4rpx; font-size: 22rpx; color: #909399; }
.merge-bar-btn { flex: none; margin: 0; padding: 0 44rpx; height: 72rpx; line-height: 72rpx; border-radius: 36rpx; background: #1e3a2f; color: #fff; font-size: 26rpx; font-weight: 600; }
.merge-bar-btn.is-disabled { background: #c9d2cc; color: #fff; }

.load-more { padding: 20rpx; text-align: center; color: #2b5040; font-size: 24rpx; }
</style>
