<template>
  <view class="checkout-page">
    <!-- 管理员内部自用单开关（仅 ADMIN 且非试吃装现货可见，默认关闭） -->
    <view v-if="showSelfUseToggle" class="section self-use-toggle-section">
      <view class="self-use-toggle-row">
        <view class="self-use-toggle-copy">
          <view class="self-use-toggle-heading">
            <text class="self-use-pill">自用</text>
            <text class="self-use-toggle-title">内部自用单</text>
          </view>
          <text class="self-use-toggle-desc">
            0 元直达已付款、免邮寄，制作完工进入急冻后自动完成
          </text>
        </view>
        <switch
          :checked="isSelfUseOrder"
          color="#0f766e"
          @change="onSelfUseToggleChange"
        />
      </view>
    </view>

    <!-- 内部自用免邮寄提示条 -->
    <view v-if="activeSelfUse" class="section self-use-address-banner">
      <text class="self-use-pill">内部自用</text>
      <text class="self-use-address-text">内部自用免邮寄，无需填写收货地址</text>
    </view>

    <!-- 确认地址 -->
    <view v-else class="section address-section" @tap="openAddressSelector">
      <view class="section-title">
        <text class="title-text">确认地址</text>
      </view>

      <!-- 有地址 -->
      <view v-if="selectedAddress" class="address-card">
        <view class="address-info">
          <view class="address-header">
            <text class="recipient"
              >{{ selectedAddress.recipientName }}
              {{ formatPhoneDisplay(selectedAddress.phone) }}</text
            >
            <text v-if="selectedAddress.isDefault" class="default-badge"
              >默认</text
            >
          </view>
          <text class="detail"
            >{{ selectedAddress.regionText }}
            {{ selectedAddress.detailAddress }}</text
          >
        </view>
        <text class="arrow">›</text>
      </view>

      <!-- 无地址 -->
      <view v-else class="no-address-card">
        <view class="empty-content">
          <text class="empty-text">暂无收货地址</text>
          <button class="btn-add-address" @tap.stop="goToAddAddress">
            新增地址
          </button>
        </view>
      </view>

      <!-- 配送说明 -->
      <view class="shipping-note">
        <text class="note-text">默认顺丰特快，1至2日送达</text>
      </view>
    </view>

    <!-- 试吃装：不选制作日，仅展示干净的预计发货时间 -->
    <view v-if="isStockOrder" class="section production-date-section">
      <view class="section-title">
        <text class="title-text">发货时间</text>
      </view>
      <view class="date-display-button">
        <text class="date-label">预计发出</text>
        <text class="date-value">{{ stockShippingEtaText }}</text>
        <text class="auto-tag">冷链合箱</text>
      </view>
      <view class="date-tips">
        <text class="tip-text">每道食谱 100g 独立真空冷冻封装，顺丰冷链一次发出</text>
      </view>
    </view>

    <!-- 确认日期（鲜食：需要排产） -->
    <view v-else class="section production-date-section">
      <view class="section-title">
        <text class="title-text">确认日期</text>
      </view>

      <!-- 直接点日期弹出系统日历选择 -->
      <picker
        mode="date"
        :value="selectedProductionDate"
        :start="currentMinProductionDate()"
        @change="onProductionDateChange"
        @tap="syncProductionDateFloor"
      >
        <view class="date-display-button">
          <text class="date-label">制作日期：</text>
          <text class="date-value">{{
            formatDisplayDate(selectedProductionDate)
          }}</text>
          <text class="auto-tag">预约制作日期</text>
          <text class="picker-arrow">▼</text>
        </view>
      </picker>

      <!-- 提示文字 -->
      <view class="date-tips">
        <text class="tip-text">每天早上6点前下单可预约当天，6点后最早次日制作</text>
        <text v-if="activeSelfUse" class="tip-text tip-text--self-use">
          厨房制作完工并进入急冻后，订单将自动完成
        </text>
        <text v-else class="tip-text">制作完成后，需要急冻24小时后再发货</text>
      </view>

      <!-- 发货日期和收货日期并排展示（内部自用免发货） -->
      <view v-if="!activeSelfUse" class="date-info-row">
        <view class="date-info-item-left">
          <text class="date-info-label">预计发货日期</text>
          <text class="date-info-value">{{
            formatDisplayDate(calculatedShippingDate)
          }}</text>
        </view>
        <view class="date-info-item-right">
          <text class="date-info-label">预计收货日期</text>
          <text class="date-info-value">{{ estimatedDeliveryDateRange }}</text>
        </view>
      </view>
    </view>

    <!-- 订单信息 -->
    <view class="section config-info-section">
      <view class="section-title">
        <text class="title-text">订单信息</text>
      </view>

      <!-- 食谱（移到顶部，不显示标题） -->
      <view class="info-card recipe-card-top">
        <view class="recipe-content">
          <image
            v-if="orderConfig.recipeCoverImage"
            :src="orderConfig.recipeCoverImage"
            class="recipe-cover-small"
            mode="aspectFill"
          />
          <view v-else class="recipe-cover-placeholder">
            <text>{{ orderConfig.recipeName?.charAt(0) }}</text>
          </view>
          <text class="recipe-name">{{ orderConfig.recipeName }}</text>
          <text v-if="orderConfig.lifeStageLabel" class="recipe-version">{{ orderConfig.lifeStageLabel }}</text>
        </view>
      </view>

      <!-- 爱犬信息（现货不绑定狗狗，整块隐藏） -->
      <view v-if="!isStockOrder" class="info-card dog-info-card">
        <text class="info-card-title">爱犬信息</text>
        <view class="config-grid">
          <view class="config-item">
            <text class="config-label">名称</text>
            <text class="config-value">{{ orderConfig.dogName }}</text>
          </view>
          <view class="config-item">
            <text class="config-label">品种</text>
            <text class="config-value">{{ orderConfig.breedName || '-' }}</text>
          </view>
          <view class="config-item">
            <text class="config-label">体重</text>
            <text class="config-value">{{
              orderConfig.weightKg ? orderConfig.weightKg + 'kg' : '-'
            }}</text>
          </view>
          <view class="config-item">
            <text class="config-label">每日餐数</text>
            <text class="config-value">{{ orderConfig.mealsPerDay }}餐</text>
          </view>
          <view v-if="!isMultiFreshOrder" class="config-item">
            <text class="config-label">每日食量</text>
            <text class="config-value">{{ orderConfig.dailyIntakeG }}g</text>
          </view>
          <view v-else class="config-item">
            <text class="config-label">食量计算</text>
            <text class="config-value">多食谱按各菜能量密度独立计算</text>
          </view>
        </view>
      </view>

      <!-- 订购信息 -->
      <view class="info-card order-info-card">
        <text class="info-card-title">订购信息</text>
        <view class="config-grid">
          <view v-if="isStockOrder" class="config-item">
            <text class="config-label">购买数量</text>
            <text class="config-value">{{ orderConfig.sets }}套</text>
          </view>
          <view v-if="isStockOrder && orderConfig.estimatedShippingDate" class="config-item">
            <text class="config-label">发货时间</text>
            <text class="config-value">{{ stockShippingEtaText }}</text>
          </view>
          <view v-else-if="!isStockOrder" class="config-item">
            <text class="config-label">预计可喂</text>
            <text class="config-value"
              >{{ orderConfig.estimatedFeedDays }}天</text
            >
          </view>
          <view class="config-item">
            <text class="config-label">总分装数</text>
            <text class="config-value">{{ orderConfig.totalPackages }}袋</text>
          </view>
          <view class="config-item">
            <text class="config-label">总净重</text>
            <text class="config-value">{{ orderConfig.totalGrams }}g</text>
          </view>
        </view>

        <!-- 多食谱合并预定明细 -->
        <view
          v-if="isMultiFreshOrder && orderConfig.multiItems && orderConfig.multiItems.length > 0"
          class="package-plan-section"
        >
          <text class="info-card-subtitle">合并预定食谱（共 {{ orderConfig.multiItems.length }} 道）</text>
          <view
            v-for="mItem in orderConfig.multiItems"
            :key="mItem.recipeId"
            class="package-plan-row"
          >
            <text class="package-plan-row-text">
              {{ mItem.recipeName }} · {{ mItem.packageSpecG }}g × {{ mItem.packageCount }}袋（{{ mItem.quantityG }}g）{{ mItem.discountTag ? ` · ${mItem.discountTag}` : '' }}
            </text>
          </view>
        </view>

        <view
          v-if="!isMultiFreshOrder && orderConfig.packagePlan.length"
          class="package-plan-section"
        >
          <text class="info-card-subtitle">分装明细</text>
          <view
            v-for="(row, index) in orderConfig.packagePlan"
            :key="`${row.packageSpecG}-${row.packageCount}-${index}`"
            class="package-plan-row"
          >
            <text class="package-plan-row-text"
              >{{ row.packageSpecG }}g × {{ row.packageCount }}袋</text
            >
          </view>
        </view>
      </view>

      <!-- 制作说明（现货没有加工要求，整块隐藏） -->
      <view v-if="!isStockOrder" class="info-card requirement-card">
        <text class="info-card-title">制作说明</text>
        <view class="config-grid">
          <view class="config-item">
            <text class="config-label">烹饪要求</text>
            <text class="config-value">{{
              orderConfig.cookingMethod === 'RAW'
                ? '生鲜急冻发货，收货后需蒸 / 炖 / 低温慢煮熟透后食用'
                : '预加热'
            }}</text>
          </view>
          <view class="config-item">
            <text class="config-label">补剂配比</text>
            <text class="config-value">厨房已按配方配齐全部补剂，无需另购</text>
          </view>
        </view>
      </view>
    </view>

    <view class="section order-note-section">
      <view class="section-title">
        <text class="title-text">订单备注</text>
      </view>
      <textarea
        v-model="customerNote"
        class="order-note-input"
        maxlength="200"
        auto-height
        placeholder="可填写过敏提醒、分装标签、配送时间等特殊要求"
      />
      <view class="order-note-footer">
        <text class="order-note-hint"
          >备注会随订单一起提交，客服和制作同事都能看到。</text
        >
        <text class="order-note-count">{{ customerNote.length }}/200</text>
      </view>
    </view>

    <!-- 价格汇总（简化版） -->
    <view class="section price-section">
      <view class="section-title">
        <text class="title-text">订单金额</text>
      </view>

      <view class="price-card-simple">
        <view class="price-label-wrap">
          <text class="price-label">支付金额</text>
          <text v-if="activeSelfUse" class="self-use-pill">内部自用</text>
        </view>
        <view class="price-value-wrap">
          <text class="price-value-large">¥{{ displayTotalAmount.toFixed(2) }}</text>
          <text v-if="activeSelfUse && totalAmount > 0" class="price-ref-strike">
            原估算 ¥{{ totalAmount.toFixed(2) }}
          </text>
        </view>
      </view>

      <view
        v-if="!activeSelfUse && !isStockOrder && directBuyPrice.discountAmount > 0"
        class="price-discount-row"
      >
        <text class="price-discount-label">周期阶梯优惠</text>
        <text class="price-discount-value">-¥{{ directBuyPrice.discountAmount.toFixed(2) }}</text>
      </view>

      <view class="price-card-note">
        <text v-if="activeSelfUse" class="price-note-text">
          商品金额 ¥0.00 / 运费 ¥0.00（内部自用）
        </text>
        <text v-else class="price-note-text">已含顺丰冷链配送（不另收运费）</text>
      </view>

      <!-- 售后保障复述：支付前最后一次安心（与订购页同一口径） -->
      <view class="checkout-assurance">
        <text class="checkout-assurance-icon">✓</text>
        <text class="checkout-assurance-text">
          <template v-if="isStockOrder">
            收到后如有破损、变质等品质问题，可申请全额退款，或联系客服补发
          </template>
          <template v-else>
            收到后如有破损、变质等品质问题，可申请全额退款或免费重做
          </template>
        </text>
      </view>

      <!--
        取消政策：必须在支付前明确告知。
        我们按预约当天采买、当天制作，一旦进入采购就无法撤回，
        所以"开始备料后不能取消"这条规则只有提前说清楚才站得住。
      -->
      <view class="checkout-cancel-policy">
        <text class="checkout-cancel-policy-title">关于取消</text>
        <text v-if="isStockOrder" class="checkout-cancel-policy-text">
          付款后在发货准备前可自助取消并全额退款；进入备货/发货流程后如需修改或取消，请联系客服协助处理。
        </text>
        <text v-else class="checkout-cancel-policy-text">
          支付后到进入采购前，可以随时取消并全额退款。
          我们按您的预约日期当天采买、当天制作，一旦开始采购与制作，食材已单独投入，无法取消。
        </text>
      </view>
    </view>

    <!-- 底部操作栏 -->
    <view class="bottom-bar">
      <CustomerServiceInlineButton
        class="customer-service-bottom-action"
        bar-icon
        source-type="PRODUCT"
        :product-id="orderConfig.recipeId"
        :product-name="orderConfig.recipeName"
        :image-url="orderConfig.recipeCoverImage"
        :title="`【鲜食结算咨询】${orderConfig.recipeName || '鲜食'}${bottomPriceTitle ? `（${bottomPriceTitle}）` : ''}`"
        path="/pages/checkout/index"
      />
      <view class="bottom-price">
        <view class="bottom-total-row">
          <text class="bottom-total">{{ bottomPriceTitle }}</text>
          <text v-if="activeSelfUse" class="self-use-pill self-use-pill--sm">自用</text>
        </view>
        <view class="bottom-estimate">
          <text v-if="!activeSelfUse" class="bottom-price-per-package">{{ bottomPricePerPackageText }}</text>
          <text class="bottom-shipping-note">{{ activeSelfUse ? '内部自用免邮寄' : '已含顺丰冷链配送' }}</text>
        </view>
      </view>
      <button
        class="btn-submit-order"
        :disabled="submitting"
        :class="{ 'is-disabled': !canSubmitOrder || submitting }"
        @tap="submitOrder()"
      >
        {{
          submitting
            ? activeSelfUse
              ? '提交中...'
              : '提交支付中...'
            : activeSelfUse
              ? '提交内部自用单（免支付）'
              : '提交订单并支付'
        }}
      </button>
    </view>

    <!-- 地址选择器弹窗 -->
    <view
      v-if="showAddressSelector"
      class="address-selector-overlay"
      @tap="closeAddressSelector"
    >
      <view class="address-selector" @tap.stop>
        <view class="selector-header">
          <view class="selector-title-wrap">
            <text class="selector-title">选择收货地址</text>
            <text class="selector-subtitle">顺丰冷链特快配送，请核对手机号与门牌</text>
          </view>
          <text class="selector-close" @tap="closeAddressSelector">×</text>
        </view>
        <scroll-view class="address-list" scroll-y>
          <view class="address-list-inner">
            <view
              v-for="addr in addressList"
              :key="addr.id"
              class="address-list-item"
              :class="{ selected: selectedAddress?.id === addr.id }"
              @tap="selectAddress(addr)"
            >
              <view
                class="selector-radio"
                :class="{ checked: selectedAddress?.id === addr.id }"
              >
                <text v-if="selectedAddress?.id === addr.id" class="selector-radio-tick">✓</text>
              </view>
              <view class="list-address-info">
                <view class="list-address-header">
                  <text class="list-recipient">{{ addr.recipientName }}</text>
                  <text class="list-phone">{{ formatPhoneDisplay(addr.phone) }}</text>
                  <text v-if="addr.isDefault" class="default-badge">默认</text>
                </view>
                <text class="list-detail"
                  >{{ addr.regionText }} {{ addr.detailAddress }}</text
                >
              </view>
              <text
                class="list-edit-btn"
                @tap.stop="goToEditAddress(addr.id)"
              >
                编辑
              </text>
            </view>
          </view>
        </scroll-view>
        <view class="selector-footer">
          <button class="btn-manage-address" @tap="goToAddressList">
            管理地址
          </button>
          <button class="btn-add-address-sheet" @tap="goToAddAddressFromSheet">
            新增收货地址
          </button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { request } from '../../utils/api'
import { createWechatPayment } from '../../api/orders';
import { requestWechatOrderPayment } from '../../utils/wechat-payment';
import {
  quoteMultiRecipeFreshFood,
  quoteTastingPack,
  type MultiRecipeQuoteItemInput,
} from '../../api/tastingPack';
import { ensurePhoneBound } from '../../utils/account';
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue'
import { trackFunnelEvent } from '../../utils/funnel';
import {
  addDaysToDateText,
  earliestCustomerProductionDate,
} from '../../utils/date';
import {
  buildDefaultPackagePlan,
  estimateFeedDays,
  getPackagePlanTotal,
} from '../../utils/order-package-plan';
import {
  formatAddressRegionText,
  formatPhoneDisplay,
  sortAddressesDefaultFirst,
} from '../../utils/address-smart-parse';
import { getStoredUser } from '../../utils/account';

interface CartItem {
  id: string;
  dogId: string;
  dogName: string;
  dogBreedName?: string;
  dogWeightKg?: number;
  recipeId: string;
  recipeName: string;
  lifeStageLabel?: string;
  recipeCoverImage?: string;
  cycleDays: number;
  dailyIntakeG: number;
  totalGrams: number;
  packageCount: number;
  packageSpecG: number;
  unitPrice: number;
  totalPrice: number;
  cookingMethod?: string;
}

interface PackagePlanItem {
  packageSpecG: number;
  packageCount: number;
}

interface Address {
  id: string;
  recipientName: string;
  phone: string;
  regionText: string;
  detailAddress: string;
  isDefault?: boolean;
}

interface OrderConfig {
  dogId?: string;
  dogName: string;
  breedName?: string;
  weightKg?: number;
  mealsPerDay: number;
  dailyIntakeG: number;
  perMealG: number;
  totalPackages: number;
  cycleDays: number;
  totalGrams: number;
  estimatedFeedDays: string;
  packagePlan: PackagePlanItem[];
  cookingMethod: 'RAW' | 'COOKED';
  recipeId?: string;
  recipeName: string;
  recipeCoverImage?: string;
  lifeStage?: string;
  lifeStageLabel?: string;
  /** 订单种类：鲜食（默认）或试吃装现货 */
  orderKind?: 'FRESH_FOOD' | 'TASTING_PACK';
  /** 试吃装买了几个套装 */
  sets?: number;
  /** 试吃装面客编号（刷新报价要用） */
  tastingPackCode?: string;
  /** 试吃装服务端返回的预计发货日（YYYY-MM-DD） */
  estimatedShippingDate?: string;
  isShipsToday?: boolean;
  /** 是否为多食谱合并预定鲜食单（mode=multiFreshBuy） */
  isMultiFresh?: boolean;
  multiItems?: Array<{
    recipeId: string;
    recipeName: string;
    quantityG: number;
    packageCount: number;
    packageSpecG: number;
    discountTag?: string;
  }>;
  multiQuoteItems?: MultiRecipeQuoteItemInput[];
  /** 是否撤回了体重计划覆盖 */
  useBaselineEnergy?: boolean;
  /** 复购撤回上次时的原单 ID */
  repurchaseOrderId?: string;
}

const cartItems = ref<CartItem[]>([]);
const selectedAddress = ref<Address | null>(null);
const pricingSnapshotId = ref<string | null>(null);
const orderConfig = ref<OrderConfig>({
  dogId: '',
  dogName: '',
  breedName: '',
  weightKg: undefined,
  mealsPerDay: 2,
  dailyIntakeG: 0,
  perMealG: 0,
  totalPackages: 0,
  cycleDays: 0,
  totalGrams: 0,
  estimatedFeedDays: '-',
  packagePlan: [],
  cookingMethod: 'RAW',
  recipeId: '',
  recipeName: '',
  recipeCoverImage: '',
  orderKind: 'FRESH_FOOD',
  sets: 0,
  tastingPackCode: '',
});

// 立即购买模式的价格显示（从URL参数获取，仅用于显示）
const directBuyPrice = ref({
  amountProduct: 0,
  originalAmountProduct: 0,
  amountShipping: 0,
  amountTotal: 0,
  originalAmountTotal: 0,
  discountRate: 1,
  discountAmount: 0,
});

// ========== 地址选择器相关 ==========
const showAddressSelector = ref(false);
const addressList = ref<Address[]>([]);
const customerNote = ref('');
const pendingCreatedOrderId = ref('');
const pendingOrderConfirmed = ref(false);
const pendingOrderIsSelfUse = ref(false);
const isAdminUser = ref(getStoredUser()?.role === 'ADMIN');
const isSelfUseOrder = ref(false);

// ========== 制作日期相关 ==========
const submitting = ref(false);

// 顾客最早只能约到这里：
// 每天早上 6 点前下单可约当天，6 点起最早次日制作（管理员代下单不受限）。
// 必须每次现算，不能放进 computed —— computed 没有响应式依赖时会把 6 点前的
// 结果缓存一整天，页面跨过 6 点后仍会允许选“今天”。
function currentMinProductionDate(): string {
  return earliestCustomerProductionDate();
}

// 选中的制作日期
const selectedProductionDate = ref(currentMinProductionDate());

/** 页面可能跨过 6 点：把已经不合法的“今天”拉回当前最早可选日 */
function syncProductionDateFloor(): boolean {
  const min = currentMinProductionDate();
  if (!selectedProductionDate.value || selectedProductionDate.value < min) {
    selectedProductionDate.value = min;
    return true;
  }
  return false;
}

// 计算发货日期（制作日期 + 1天）
const calculatedShippingDate = computed(() =>
  selectedProductionDate.value
    ? addDaysToDateText(selectedProductionDate.value, 1)
    : '',
);

// 计算预计收货日期范围（发货日期 + 1~2天）
const estimatedDeliveryDateRange = computed(() => {
  if (!calculatedShippingDate.value) return '';
  const start = addDaysToDateText(calculatedShippingDate.value, 1);
  const end = addDaysToDateText(calculatedShippingDate.value, 2);
  return `${formatDisplayDate(start)}-${formatDisplayDate(end)}`;
});

// ========== 计算属性 ==========
const totalAmount = computed(() => {
  return directBuyPrice.value.amountTotal;
});

const isStockOrder = computed(
  () => orderConfig.value.orderKind === 'TASTING_PACK',
);

const showSelfUseToggle = computed(
  () =>
    isAdminUser.value &&
    !isStockOrder.value &&
    !pendingCreatedOrderId.value,
);

const activeSelfUse = computed(
  () => showSelfUseToggle.value && isSelfUseOrder.value,
);

const displayTotalAmount = computed(() => {
  return activeSelfUse.value ? 0 : totalAmount.value;
});

const averagePricePerPackage = computed(() => {
  if (orderConfig.value.totalPackages <= 0) return 0;
  return totalAmount.value / orderConfig.value.totalPackages;
});

const isSinglePackageSpec = computed(
  () => orderConfig.value.packagePlan.length === 1,
);

const bottomPriceTitle = computed(() => {
  return `¥${displayTotalAmount.value.toFixed(2)}`;
});

const bottomPricePerPackageText = computed(() => {
  if (isMultiFreshOrder.value && orderConfig.value.totalPackages > 0) {
    return `均价 ¥${averagePricePerPackage.value.toFixed(2)}/袋`;
  }

  if (
    orderConfig.value.totalPackages <= 0 ||
    orderConfig.value.packagePlan.length === 0
  ) {
    return '等待分装信息';
  }

  if (isSinglePackageSpec.value) {
    return `¥${averagePricePerPackage.value.toFixed(2)}/袋`;
  }

  return `均价 ¥${averagePricePerPackage.value.toFixed(2)}/袋`;
});

const isMultiFreshOrder = computed(
  () => Boolean(orderConfig.value.isMultiFresh),
);

function onSelfUseToggleChange(event: any) {
  isSelfUseOrder.value = Boolean(event?.detail?.value);
}

const stockShippingEtaText = computed(() => {
  const dateStr = orderConfig.value.estimatedShippingDate;
  if (!dateStr) return '预计尽快发货';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return `预计 ${dateStr} 发货`;
  const m = Number(match[2]);
  const d = Number(match[3]);
  return orderConfig.value.isShipsToday
    ? `预计 ${m}月${d}日（今日）发货`
    : `预计 ${m}月${d}日 发货`;
});

const canSubmitOrder = computed(() => {
  if (!pricingSnapshotId.value) return false;
  if (!activeSelfUse.value && !selectedAddress.value) return false;
  // 现货不排产，没有制作日期这一项
  if (isStockOrder.value) return true;
  return !!selectedProductionDate.value;
});

// ========== 工具函数 ==========
function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '请选择日期';

  // YYYY-MM-DD 直接按字符串取月日，避免负时区把 UTC 零点显示成前一天
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (match) {
    return `${Number(match[2])}月${Number(match[3])}日`;
  }

  const date = new Date(dateStr);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${month}月${day}日`;
}

function normalizeText(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }

  if (value === null || value === undefined) {
    return '';
  }

  return String(value).trim();
}

function decodeURLText(value: unknown): string {
  const text = normalizeText(value);
  if (!text) {
    return '';
  }

  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
}

function readTextValue(primary: unknown, fallback: unknown = ''): string {
  const primaryText = normalizeText(primary);
  if (primaryText) {
    return primaryText;
  }

  return decodeURLText(fallback);
}

function readNumberValue(primary: unknown, fallback: unknown = 0): number {
  const primaryNumber = Number(primary);
  if (Number.isFinite(primaryNumber)) {
    return primaryNumber;
  }

  const fallbackNumber = Number(fallback);
  return Number.isFinite(fallbackNumber) ? fallbackNumber : 0;
}

function readPositiveNumber(primary: unknown, fallback: unknown = 0): number {
  const primaryNumber = Number(primary);
  if (Number.isFinite(primaryNumber) && primaryNumber > 0) {
    return primaryNumber;
  }

  const fallbackNumber = Number(fallback);
  return Number.isFinite(fallbackNumber) && fallbackNumber > 0
    ? fallbackNumber
    : 0;
}

function readPositiveInteger(primary: unknown, fallback: unknown = 0): number {
  const primaryNumber = Math.floor(Number(primary));
  if (Number.isFinite(primaryNumber) && primaryNumber > 0) {
    return primaryNumber;
  }

  const fallbackNumber = Math.floor(Number(fallback));
  return Number.isFinite(fallbackNumber) && fallbackNumber > 0
    ? fallbackNumber
    : 0;
}

function normalizePackagePlanRows(rows: unknown): PackagePlanItem[] {
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows.reduce<PackagePlanItem[]>((plan, row: any) => {
    const packageSpecG = readPositiveInteger(row?.packageSpecG);
    const packageCount = readPositiveInteger(row?.packageCount);

    if (packageSpecG > 0 && packageCount > 0) {
      plan.push({ packageSpecG, packageCount });
    }

    return plan;
  }, []);
}

function resolvePackagePlan(
  storedConfig: Record<string, any>,
  options: Record<string, any>,
  dailyIntakeG: number,
  mealsPerDay: number,
  cycleDays: number,
  totalPackages: number,
  perMealG: number,
): PackagePlanItem[] {
  const storedPlan = normalizePackagePlanRows(storedConfig.packagePlan);
  if (storedPlan.length > 0) {
    return storedPlan;
  }

  const storedRowPackageSpecG = readPositiveInteger(storedConfig.packageSpecG);
  const storedRowPackageCount = readPositiveInteger(storedConfig.packageCount);
  if (storedRowPackageSpecG > 0 && storedRowPackageCount > 0) {
    return [
      {
        packageSpecG: storedRowPackageSpecG,
        packageCount: storedRowPackageCount,
      },
    ];
  }

  const optionPlan = normalizePackagePlanRows(options.packagePlan);
  if (optionPlan.length > 0) {
    return optionPlan;
  }

  const optionRowPackageSpecG = readPositiveInteger(options.packageSpecG);
  const optionRowPackageCount = readPositiveInteger(
    options.packageCount || options.totalPackages,
  );
  if (optionRowPackageSpecG > 0 && optionRowPackageCount > 0) {
    return [
      {
        packageSpecG: optionRowPackageSpecG,
        packageCount: optionRowPackageCount,
      },
    ];
  }

  if (dailyIntakeG > 0 && mealsPerDay > 0) {
    return buildDefaultPackagePlan({
      dailyIntakeG,
      mealsPerDay,
      days: cycleDays,
    });
  }

  if (perMealG > 0 && totalPackages > 0) {
    return [
      {
        packageSpecG: perMealG,
        packageCount: totalPackages,
      },
    ];
  }

  return [];
}

function buildDirectBuyPrice(
  storedConfig: Record<string, any>,
  options: Record<string, any>,
) {
  const amountProduct = Math.max(
    0,
    readNumberValue(
      storedConfig.amountProduct,
      readNumberValue(options.amountProduct, 0),
    ),
  );
  const amountShipping = Math.max(
    0,
    readNumberValue(
      storedConfig.amountShipping,
      readNumberValue(options.amountShipping, 0),
    ),
  );
  const amountTotalFallback = amountProduct + amountShipping;
  const amountTotal = Math.max(
    0,
    readNumberValue(
      storedConfig.amountTotal,
      readNumberValue(options.amountTotal, amountTotalFallback),
    ),
  );

  const originalAmountProduct = Math.max(
    amountProduct,
    readNumberValue(
      storedConfig.originalAmountProduct,
      readNumberValue(options.originalAmountProduct, amountProduct),
    ),
  );
  const originalAmountTotal = Math.max(
    amountTotal > 0 ? amountTotal : amountTotalFallback,
    readNumberValue(
      storedConfig.originalAmountTotal,
      readNumberValue(options.originalAmountTotal, amountTotal > 0 ? amountTotal : amountTotalFallback),
    ),
  );
  const discountRate = readPositiveNumber(
    storedConfig.discountRate,
    readPositiveNumber(options.discountRate, 1),
  ) || 1;
  const discountAmount = Math.max(
    0,
    readNumberValue(
      storedConfig.discountAmount,
      readNumberValue(options.discountAmount, 0),
    ),
  );

  return {
    amountProduct,
    originalAmountProduct,
    amountShipping,
    amountTotal: amountTotal > 0 ? amountTotal : amountTotalFallback,
    originalAmountTotal,
    discountRate,
    discountAmount,
  };
}

function buildDirectBuyOrderConfig(
  storedConfig: Record<string, any>,
  options: Record<string, any>,
): OrderConfig {
  // 试吃装是现货：没有狗狗、没有每日饭量、不排产，
  // 所以这批配置只用来渲染，价格与库存一律以服务端快照为准
  const orderKind =
    storedConfig.orderKind === 'TASTING_PACK' ? 'TASTING_PACK' : 'FRESH_FOOD';
  const dogId = readTextValue(storedConfig.dogId, options.dogId);
  const dogName = readTextValue(storedConfig.dogName, options.dogName);
  const breedName = readTextValue(storedConfig.breedName, options.breedName);
  const weightKg = readPositiveNumber(storedConfig.weightKg, options.weightKg);
  const mealsPerDay =
    readPositiveInteger(storedConfig.mealsPerDay, options.mealsPerDay || 2) ||
    2;
  const optionDailyIntakeG = readPositiveNumber(
    options.dailyIntakeG,
    readPositiveNumber(options.perMealG, 0) * mealsPerDay,
  );
  const dailyIntakeG = readPositiveNumber(
    storedConfig.dailyIntakeG,
    optionDailyIntakeG,
  );
  const perMealG = readPositiveNumber(
    storedConfig.perMealG,
    readPositiveNumber(
      options.perMealG,
      dailyIntakeG > 0 && mealsPerDay > 0 ? dailyIntakeG / mealsPerDay : 0,
    ),
  );
  const cycleDays = readPositiveInteger(
    storedConfig.cycleDays,
    options.cycleDays,
  );
  const packagePlan = resolvePackagePlan(
    storedConfig,
    options,
    dailyIntakeG || optionDailyIntakeG,
    mealsPerDay,
    cycleDays,
    readPositiveInteger(storedConfig.totalPackages, options.totalPackages),
    perMealG || readPositiveInteger(options.perMealG),
  );
  const packagePlanTotal = getPackagePlanTotal(packagePlan);
  const totalPackages =
    readPositiveInteger(storedConfig.totalPackages, options.totalPackages) ||
    packagePlanTotal.totalPackages;
  const totalGrams = readPositiveNumber(
    storedConfig.totalGrams,
    readPositiveNumber(options.totalGrams, packagePlanTotal.totalGrams),
  );
  const estimatedFeedDays = readTextValue(
    storedConfig.estimatedFeedDays,
    options.estimatedFeedDays ||
      estimateFeedDays(totalGrams, dailyIntakeG || optionDailyIntakeG),
  );
  const recipeId = readTextValue(storedConfig.recipeId, options.recipeId);
  const recipeName = readTextValue(storedConfig.recipeName, options.recipeName);
  const recipeCoverImage = readTextValue(
    storedConfig.recipeCoverImage,
    options.recipeCoverImage,
  );

  return {
    dogId,
    dogName,
    breedName,
    weightKg: Number.isFinite(weightKg) ? weightKg : undefined,
    mealsPerDay,
    dailyIntakeG: dailyIntakeG || optionDailyIntakeG || 0,
    perMealG,
    totalPackages,
    cycleDays,
    totalGrams,
    estimatedFeedDays:
      estimatedFeedDays ||
      estimateFeedDays(totalGrams, dailyIntakeG || optionDailyIntakeG),
    packagePlan,
    cookingMethod: (readTextValue(
      storedConfig.cookingMethod,
      options.cookingMethod,
    ) || 'RAW') as 'RAW' | 'COOKED',
    recipeId,
    recipeName,
    recipeCoverImage,
    orderKind,
    sets: readPositiveInteger(storedConfig.sets, options.sets) || 0,
    tastingPackCode: readTextValue(
      storedConfig.tastingPackCode,
      options.tastingPackCode,
    ),
    estimatedShippingDate: readTextValue(
      storedConfig.estimatedShippingDate,
      options.estimatedShippingDate,
    ),
    isShipsToday: Boolean(storedConfig.isShipsToday),
    isMultiFresh:
      Boolean(storedConfig.isMultiFresh) || options.mode === 'multiFreshBuy',
    multiItems: Array.isArray(storedConfig.multiItems)
      ? storedConfig.multiItems
      : [],
    multiQuoteItems: Array.isArray(storedConfig.multiQuoteItems)
      ? storedConfig.multiQuoteItems
      : [],
    useBaselineEnergy: Boolean(storedConfig.useBaselineEnergy),
    repurchaseOrderId: readTextValue(storedConfig.repurchaseOrderId) || undefined,
  };
}

// ========== 地址选择器相关 ==========
async function openAddressSelector() {
  if (!selectedAddress.value) {
    goToAddressList();
    return;
  }

  try {
    const res = await request({
      url: '/addresses',
      method: 'GET',
    });

    if (res.code === 0 && res.data && res.data.length > 0) {
      addressList.value = sortAddressesDefaultFirst(res.data).map((addr: any) => ({
        id: addr.id,
        recipientName: addr.recipientName,
        phone: addr.phone,
        regionText: formatRegionText(addr.region),
        detailAddress: addr.detailAddress || addr.detail || '',
        isDefault: addr.isDefault,
      }));
      showAddressSelector.value = true;
    }
  } catch (error) {
    console.error('Load address list error:', error);
  }
}

function closeAddressSelector() {
  showAddressSelector.value = false;
}

function selectAddress(addr: Address) {
  selectedAddress.value = addr;
  showAddressSelector.value = false;
  uni.showToast({
    title: '已切换地址',
    icon: 'success',
  });
}

// ========== 制作日期相关 ==========
function onProductionDateChange(e: any) {
  const picked = String(e?.detail?.value || '');
  const min = currentMinProductionDate();
  // 兜底：某些机型对 picker 的 start 限制不生效，选到更早的日期就拉回最早可选日
  selectedProductionDate.value = picked && picked >= min ? picked : min;
  console.log('[Checkout] Production date changed:', {
    productionDate: selectedProductionDate.value,
    shippingDate: calculatedShippingDate.value,
  });
}

// ========== 数据加载 ==========
let hasCheckoutInitialized = false;

onMounted(() => {
  const pages = getCurrentPages();
  const currentPage = pages[pages.length - 1] as any;
  const options = currentPage.options || {};

  console.log('[Checkout] URL options:', options);

  loadDirectBuyItem(options);
  loadDefaultAddress();
  hasCheckoutInitialized = true;
  selectedProductionDate.value = currentMinProductionDate();
});

// onShow - 每次页面显示时重新加载地址（单次请求，避免与 address-selected 重复拉取）
onShow(async () => {
  isAdminUser.value = getStoredUser()?.role === 'ADMIN';
  if (!isAdminUser.value) {
    isSelfUseOrder.value = false;
  }
  // 从后台切回来时可能已经过了早上 6 点，先按最新规则收紧日期
  syncProductionDateFloor();

  // 漏斗：进入结算页（漏斗第 7 步）
  trackFunnelEvent({
    eventName: 'checkout_view',
    step: 'checkout',
    recipeId: orderConfig.value.recipeId,
    dogId: orderConfig.value.dogId,
  });

  // 首次进入由 onMounted 拉取；后续从地址列表/编辑页返回时统一在这里刷新一次
  if (hasCheckoutInitialized) {
    loadDefaultAddress();
  }
});

let pendingSelectedAddressId = '';

// 监听地址选择事件（从地址列表或直达的新增/编辑页返回时）
onMounted(() => {
  const handleAddressSelected = (data: any) => {
    console.log('[Checkout] Address selected event:', data);
    showAddressSelector.value = false;
    const nextId = typeof data === 'string' ? data : data?.addressId;
    if (nextId) {
      pendingSelectedAddressId = String(nextId);
    }
  };

  uni.$on('address-selected', handleAddressSelected);

  // 清理事件监听器
  onUnmounted(() => {
    uni.$off('address-selected', handleAddressSelected);
  });
});

function loadDirectBuyItem(options: any) {
  const rawStoredConfig = (uni.getStorageSync('direct_buy_order_config') ||
    {}) as Record<string, any>;
  const optionSnapshotId = readTextValue(options.snapshotId);
  const storedSnapshotId = readTextValue(rawStoredConfig.snapshotId);
  const shouldUseStoredConfig = Boolean(
    storedSnapshotId &&
    (!optionSnapshotId || storedSnapshotId === optionSnapshotId),
  );
  const storedConfig = shouldUseStoredConfig ? rawStoredConfig : {};

  pricingSnapshotId.value = optionSnapshotId || storedSnapshotId || null;
  console.log('[Checkout] Pricing Snapshot ID:', pricingSnapshotId.value);

  directBuyPrice.value = buildDirectBuyPrice(storedConfig, options);
  orderConfig.value = buildDirectBuyOrderConfig(storedConfig, options);
  orderConfig.value.lifeStageLabel = readTextValue(
    storedConfig.lifeStageLabel,
    options.lifeStageLabel,
  );

  const item: CartItem = {
    id: 'direct-buy-temp',
    dogId: orderConfig.value.dogId || '',
    dogName: orderConfig.value.dogName,
    dogBreedName: orderConfig.value.breedName,
    dogWeightKg: orderConfig.value.weightKg,
    recipeId: orderConfig.value.recipeId || '',
    recipeName: orderConfig.value.recipeName,
    recipeCoverImage: orderConfig.value.recipeCoverImage,
    cycleDays: orderConfig.value.cycleDays,
    dailyIntakeG: orderConfig.value.dailyIntakeG,
    totalGrams: orderConfig.value.totalGrams,
    packageCount: orderConfig.value.totalPackages,
    packageSpecG:
      orderConfig.value.packagePlan[0]?.packageSpecG ||
      orderConfig.value.perMealG,
    unitPrice: 0,
    totalPrice: directBuyPrice.value.amountTotal,
    cookingMethod: orderConfig.value.cookingMethod,
  };

  cartItems.value = [item];
  console.log('[Checkout] Price display:', {
    amountProduct: directBuyPrice.value.amountProduct,
    amountShipping: directBuyPrice.value.amountShipping,
    amountTotal: directBuyPrice.value.amountTotal,
  });
}

async function loadDefaultAddress() {
  try {
    const res = await request({
      url: '/addresses',
      method: 'GET',
    });

    if (res.code === 0 && Array.isArray(res.data)) {
      if (res.data.length === 0) {
        selectedAddress.value = null;
        return;
      }

      // 优先保留刚刚选中/新增的地址，其次保留当前已选中的地址，避免切页/选非默认地址被覆盖
      const fromSelection = Boolean(pendingSelectedAddressId);
      const preferredId = pendingSelectedAddressId || selectedAddress.value?.id || '';
      const matchedSelected = preferredId
        ? res.data.find((addr: any) => addr.id === preferredId)
        : null;
      if (fromSelection) {
        pendingSelectedAddressId = '';
      }
      const targetAddr =
        matchedSelected ||
        res.data.find((addr: any) => addr.isDefault) ||
        res.data[0];

      if (targetAddr) {
        selectedAddress.value = {
          id: targetAddr.id,
          recipientName: targetAddr.recipientName,
          phone: targetAddr.phone,
          regionText: formatRegionText(targetAddr.region),
          detailAddress: targetAddr.detailAddress || targetAddr.detail || '',
          isDefault: targetAddr.isDefault,
        };
        if (fromSelection && matchedSelected) {
          uni.showToast({
            title: '已选择地址',
            icon: 'success',
          });
        }
      }
    }
  } catch (error) {
    console.error('Load address error:', error);
  }
}

function formatRegionText(region: any): string {
  return formatAddressRegionText(region);
}

function getPrimaryPackageSpecG(plan: PackagePlanItem[]): number {
  const primaryRow = [...plan].sort(
    (left, right) =>
      right.packageCount - left.packageCount ||
      right.packageSpecG - left.packageSpecG,
  )[0];

  return primaryRow?.packageSpecG || orderConfig.value.perMealG || 1;
}

function buildPricingPreviewItemFromOrderConfig() {
  return {
    recipeId: orderConfig.value.recipeId,
    quantityG: Math.round(orderConfig.value.totalGrams),
    packageCount: orderConfig.value.totalPackages,
    packageSpecG: getPrimaryPackageSpecG(orderConfig.value.packagePlan),
    packagePlan: orderConfig.value.packagePlan,
    cycleDays: orderConfig.value.cycleDays > 0 ? orderConfig.value.cycleDays : undefined,
    dailyIntakeG: orderConfig.value.dailyIntakeG,
    cookingMethod: orderConfig.value.cookingMethod || undefined,
    customRequirements: customerNote.value.trim() || undefined,
  };
}

function isPricingSnapshotExpiredError(error: any): boolean {
  const message = normalizeText(error?.message || error);
  return (
    message.includes('Pricing snapshot has expired') ||
    message.includes('Pricing snapshot not found or expired') ||
    message.includes('价格快照已失效')
  );
}

async function refreshDirectBuyPricingSnapshot(): Promise<{
  success: boolean;
  priceChanged: boolean;
  etaChanged?: boolean;
  nextShippingDate?: string;
}> {
  // 现货：价格只认服务端的库存批次成本报价，不套用鲜食那套按狗狗算量的预览接口。
  // 这里重新报价同时也会再校验一次可售量 —— 库存被别人买走时能及时拦住。
  if (isStockOrder.value) {
    const code = orderConfig.value.tastingPackCode;
    if (!code || orderConfig.value.sets <= 0) {
      uni.showToast({ title: '价格已过期，请返回重新下单', icon: 'none' });
      return { success: false, priceChanged: false };
    }

    const previousAmount = directBuyPrice.value.amountTotal;
    const previousShippingDate = orderConfig.value.estimatedShippingDate;
    try {
      uni.showLoading({ title: '更新价格...' });
      const res = await quoteTastingPack({
        idOrCode: code,
        sets: orderConfig.value.sets,
        addressId: selectedAddress.value?.id,
      });
      if (res.code !== 0 || !res.data?.snapshotId) {
        throw new Error(res.message || '价格刷新失败');
      }

      pricingSnapshotId.value = res.data.snapshotId;
      orderConfig.value.estimatedShippingDate = res.data.estimatedShippingDate;
      orderConfig.value.isShipsToday = res.data.isShipsToday;
      const etaChanged = Boolean(
        previousShippingDate &&
        res.data.estimatedShippingDate &&
        res.data.estimatedShippingDate !== previousShippingDate,
      );
      directBuyPrice.value = {
        amountProduct: res.data.amountProduct,
        originalAmountProduct: res.data.amountProduct,
        amountShipping: res.data.amountShipping,
        amountTotal: res.data.amountTotal,
        originalAmountTotal: res.data.amountTotal,
        discountRate: 1,
        discountAmount: 0,
      };

      const storedConfig = (uni.getStorageSync('direct_buy_order_config') ||
        {}) as Record<string, any>;
      uni.setStorageSync('direct_buy_order_config', {
        ...storedConfig,
        snapshotId: pricingSnapshotId.value,
        estimatedShippingDate: res.data.estimatedShippingDate,
        isShipsToday: res.data.isShipsToday,
        amountProduct: res.data.amountProduct,
        amountShipping: res.data.amountShipping,
        amountTotal: res.data.amountTotal,
      });

      return {
        success: true,
        priceChanged:
          Math.abs(res.data.amountTotal - previousAmount) >= 0.01,
        etaChanged,
        nextShippingDate: res.data.estimatedShippingDate,
      };
    } catch (error: any) {
      console.error('Refresh tasting pack quote error:', error);
      uni.showToast({
        title: error?.message || '价格已过期，请返回重新下单',
        icon: 'none',
      });
      return { success: false, priceChanged: false };
    } finally {
      uni.hideLoading();
    }
  }

  if (isMultiFreshOrder.value) {
    const items = orderConfig.value.multiQuoteItems || [];
    if (!orderConfig.value.dogId || items.length === 0) {
      uni.showToast({ title: '价格已过期，请返回重新下单', icon: 'none' });
      return { success: false, priceChanged: false };
    }

    const previousAmount = directBuyPrice.value.amountTotal;
    try {
      uni.showLoading({ title: '更新价格...' });
      const res = await quoteMultiRecipeFreshFood({
        dogId: orderConfig.value.dogId,
        addressId: selectedAddress.value?.id,
        items,
      });
      if (res.code !== 0 || !res.data?.snapshotId) {
        throw new Error(res.message || '价格刷新失败');
      }
      pricingSnapshotId.value = res.data.snapshotId;
      orderConfig.value.multiItems = res.data.items;
      directBuyPrice.value = {
        amountProduct: res.data.amountProduct,
        originalAmountProduct:
          res.data.amountProduct + (res.data.totalDiscountAmount || 0),
        amountShipping: res.data.amountShipping,
        amountTotal: res.data.amountTotal,
        originalAmountTotal:
          res.data.amountTotal + (res.data.totalDiscountAmount || 0),
        discountRate: 1,
        discountAmount: res.data.totalDiscountAmount || 0,
      };

      const storedConfig = (uni.getStorageSync('direct_buy_order_config') ||
        {}) as Record<string, any>;
      uni.setStorageSync('direct_buy_order_config', {
        ...storedConfig,
        snapshotId: pricingSnapshotId.value,
        multiItems: res.data.items,
        amountProduct: res.data.amountProduct,
        amountShipping: res.data.amountShipping,
        amountTotal: res.data.amountTotal,
        discountAmount: res.data.totalDiscountAmount || 0,
      });

      return {
        success: true,
        priceChanged:
          Math.abs(res.data.amountTotal - previousAmount) >= 0.01,
      };
    } catch (error: any) {
      console.error('Refresh multi fresh quote error:', error);
      uni.showToast({
        title: error?.message || '价格已过期，请返回重新下单',
        icon: 'none',
      });
      return { success: false, priceChanged: false };
    } finally {
      uni.hideLoading();
    }
  }

  if (
    !orderConfig.value.dogId ||
    !orderConfig.value.recipeId ||
    orderConfig.value.packagePlan.length === 0
  ) {
    uni.showToast({
      title: '价格已过期，请返回重新下单',
      icon: 'none',
    });
    return { success: false, priceChanged: false };
  }

  const previousAmount = directBuyPrice.value.amountTotal;

  try {
    uni.showLoading({ title: '更新价格...' });
    const res = await request({
      url: '/orders/pricing/preview',
      method: 'POST',
      suppressErrorToast: true,
      data: {
        dogId: orderConfig.value.dogId,
        type: 'FRESH_FOOD',
        addressId: selectedAddress.value?.id,
        ...(orderConfig.value.useBaselineEnergy
          ? { useBaselineEnergy: true }
          : {}),
        ...(orderConfig.value.useBaselineEnergy && orderConfig.value.repurchaseOrderId
          ? { repurchaseOrderId: orderConfig.value.repurchaseOrderId }
          : {}),
        items: [buildPricingPreviewItemFromOrderConfig()],
      },
    });

    if (res.code !== 0 || !res.data?.snapshotId) {
      throw new Error(res.message || '价格刷新失败');
    }

    const refreshedPrice = {
      amountProduct: res.data.amountProduct || 0,
      originalAmountProduct:
        res.data.originalAmountProduct ?? res.data.amountProduct ?? 0,
      amountShipping: res.data.amountShipping || 0,
      amountTotal: res.data.amountTotal || 0,
      originalAmountTotal:
        res.data.originalAmountTotal ?? res.data.amountTotal ?? 0,
      discountRate: res.data.discountRate ?? 1,
      discountAmount: res.data.discountAmount ?? 0,
    };

    pricingSnapshotId.value = res.data.snapshotId;
    directBuyPrice.value = refreshedPrice;
    const storedConfig = (uni.getStorageSync('direct_buy_order_config') ||
      {}) as Record<string, any>;
    uni.setStorageSync('direct_buy_order_config', {
      ...storedConfig,
      snapshotId: pricingSnapshotId.value,
      amountProduct: refreshedPrice.amountProduct,
      originalAmountProduct: refreshedPrice.originalAmountProduct,
      amountShipping: refreshedPrice.amountShipping,
      amountTotal: refreshedPrice.amountTotal,
      originalAmountTotal: refreshedPrice.originalAmountTotal,
      discountRate: refreshedPrice.discountRate,
      discountAmount: refreshedPrice.discountAmount,
    });

    return {
      success: true,
      priceChanged:
        Math.abs(refreshedPrice.amountTotal - previousAmount) >= 0.01,
    };
  } catch (error) {
    console.error('Refresh pricing snapshot error:', error);
    uni.showToast({
      title: '价格已过期，请返回重新下单',
      icon: 'none',
    });
    return { success: false, priceChanged: false };
  } finally {
    uni.hideLoading();
  }
}

// ========== 订单提交 ==========
async function submitOrder(hasRefreshedSnapshot = false) {
  if (submitting.value && !hasRefreshedSnapshot) return;

  if (!activeSelfUse.value && !selectedAddress.value) {
    uni.pageScrollTo({ scrollTop: 0, duration: 250 });
    uni.showModal({
      title: '请先添加收货地址',
      content: '我们需要收货地址才能安排制作与顺丰冷链配送。',
      confirmText: '去添加',
      cancelText: '稍后再说',
      success: (res) => {
        if (res.confirm) {
          goToAddAddress();
        }
      },
    });
    return;
  }

  if (!isStockOrder.value && !selectedProductionDate.value) {
    uni.showToast({
      title: '请先选择制作日期',
      icon: 'none',
    });
    return;
  }

  if (!pricingSnapshotId.value) {
    uni.showToast({
      title: '价格快照已失效',
      icon: 'none',
    });
    return;
  }

  // 页面可能从早上 6 点前一直停留到 6 点后：提交前再按最新规则收紧一次，
  // 避免把已经被规则淘汰的“今天”发到后端。
  const dateBeforeSync = selectedProductionDate.value;
  syncProductionDateFloor();
  if (!isStockOrder.value && selectedProductionDate.value !== dateBeforeSync) {
    uni.showToast({
      title: '制作日期已更新，请确认后重新提交',
      icon: 'none',
    });
    return;
  }

  // 手机号唯一的强制点：下单后需要用它做订单履约与售后联系。
  // 放在这一秒而不是页面加载时，是为了不打断顾客核对订单的过程。
  if (!(await ensurePhoneBound('checkout'))) return;

  if (!canSubmitOrder.value) return;

  submitting.value = true;
  let submittedOrderId = pendingCreatedOrderId.value;
  let confirmedOrder = pendingOrderConfirmed.value;

  try {
    uni.showLoading({ title: '提交中...' });

    if (!submittedOrderId) {
      // 1. 创建订单
      const createRes = await request({
        url: '/orders',
        method: 'POST',
        suppressErrorToast: true,
        data: {
          // 现货订单用 TASTING_PACK：服务端据此跳过排产、
          // 并把成品库存扣掉；鲜食仍走 FRESH_FOOD
          type: isStockOrder.value ? 'TASTING_PACK' : 'FRESH_FOOD',
          ...(activeSelfUse.value
            ? { isSelfUse: true }
            : { addressId: selectedAddress.value!.id }),
          snapshotId: pricingSnapshotId.value,
          // 现货不排产，不带制作日期
          ...(isStockOrder.value
            ? {}
            : { targetProductionDate: selectedProductionDate.value }),
          // 备注是结算页才填的，价格快照里没有它；
          // 必须随下单请求一起提交，客服与制作才能看到
          customerNote: customerNote.value.trim() || undefined,
        },
      });

      if (createRes.code !== 0) {
        throw new Error(createRes.message || '创建订单失败');
      }

      submittedOrderId = createRes.data.id;
      pendingCreatedOrderId.value = submittedOrderId;
      pendingOrderIsSelfUse.value =
        activeSelfUse.value || Boolean(createRes.data?.isSelfUse);
    }

    const orderId = submittedOrderId;

    // 管理员内部自用单：后端已一步生成 0 元 PAID 免发货单，跳过确认与微信支付
    if (pendingOrderIsSelfUse.value) {
      uni.hideLoading();
      uni.showToast({
        title: '内部自用单已生成，等待采购排产',
        icon: 'none',
      });
      uni.redirectTo({
        url: `/pages/order-detail/index?orderId=${orderId}`,
      });
      return;
    }

    if (!confirmedOrder) {
      // 2. 确认订单
      const confirmRes = await request({
        url: `/orders/${orderId}/confirm`,
        method: 'POST',
      });

      if (confirmRes.code !== 0) {
        throw new Error(confirmRes.message || '确认订单失败');
      }
      confirmedOrder = true;
      pendingOrderConfirmed.value = true;
    }

    // 漏斗：订单提交成功（漏斗第 8 步）
    trackFunnelEvent({
      eventName: 'order_submitted',
      step: 'order_submitted',
      recipeId: orderConfig.value.recipeId,
      dogId: orderConfig.value.dogId,
      orderId,
      properties: {
        amountTotal: totalAmount.value,
        // 支付前的最后一道：用于验证"绑手机后置到结算"是否真的没有漏人
        hadAddress: Boolean(selectedAddress.value?.id),
      },
    });

    // 3. 确认订单后直接拉起微信支付，省去跳去详情页再点一次支付
    uni.showLoading({ title: '调起支付中...' });
    const payRes = await createWechatPayment(orderId);
    if (payRes.code !== 0 || !payRes.data) {
      throw new Error(payRes.message || '发起微信支付失败');
    }

    uni.hideLoading();
    await requestWechatOrderPayment(payRes.data);

    uni.redirectTo({
      url: `/pages/order-detail/index?orderId=${orderId}&paymentSuccess=1`,
    });
  } catch (error: any) {
    console.error('Submit order error:', error);
    if (!submittedOrderId && isPricingSnapshotExpiredError(error) && !hasRefreshedSnapshot) {
      uni.hideLoading();
      const refreshed = await refreshDirectBuyPricingSnapshot();
      if (!refreshed.success) return;
      if (refreshed.priceChanged && refreshed.etaChanged) {
        uni.showToast({
          title: '价格与预计发货日已更新，请确认后重新提交',
          icon: 'none',
        });
        return;
      }
      if (refreshed.priceChanged) {
        uni.showToast({
          title: '价格已更新，请确认后重新提交',
          icon: 'none',
        });
        return;
      }
      if (refreshed.etaChanged) {
        const nextDateText = refreshed.nextShippingDate
          ? formatDisplayDate(refreshed.nextShippingDate)
          : '';
        uni.showToast({
          title: nextDateText
            ? `预计发货日已更新为${nextDateText}，请确认后重新提交`
            : '预计发货日已更新，请确认后重新提交',
          icon: 'none',
        });
        return;
      }
      submitting.value = false;
      await submitOrder(true);
      return;
    }

    if (confirmedOrder && submittedOrderId) {
      uni.hideLoading();
      const redirectToOrderDetail = () => {
        uni.redirectTo({
          url: `/pages/order-detail/index?orderId=${submittedOrderId}`,
        });
      };
      uni.showModal({
        title: '支付未完成',
        content: '未扣款，订单已为您保留在待付款',
        showCancel: false,
        confirmText: '查看订单',
        success: redirectToOrderDetail,
        fail: redirectToOrderDetail,
      });
    } else if (submittedOrderId) {
      const redirectToOrderDetail = () => {
        uni.redirectTo({
          url: `/pages/order-detail/index?orderId=${submittedOrderId}`,
        });
      };
      uni.showModal({
        title: '订单已生成',
        content: `${error.message || '订单确认未完成'}，请前往订单详情核对后继续处理。`,
        showCancel: false,
        success: redirectToOrderDetail,
        fail: redirectToOrderDetail,
      });
    } else {
      uni.showToast({
        title: error.message || '提交失败',
        icon: 'none',
      });
    }
  } finally {
    submitting.value = false;
    uni.hideLoading();
  }
}

// ========== 页面跳转 ==========
function goToAddressList() {
  showAddressSelector.value = false;
  const selectedParam = selectedAddress.value?.id
    ? `&selectedId=${encodeURIComponent(selectedAddress.value.id)}`
    : '';
  uni.navigateTo({
    url: `/pages/address-list/index?mode=select${selectedParam}`,
  });
}

function goToAddAddress() {
  uni.navigateTo({
    url: '/pages/address-edit/index?directSelect=1',
  });
}

function goToAddAddressFromSheet() {
  showAddressSelector.value = false;
  uni.navigateTo({
    url: '/pages/address-edit/index?directSelect=1',
  });
}

function goToEditAddress(addressId: string) {
  showAddressSelector.value = false;
  uni.navigateTo({
    url: `/pages/address-edit/index?id=${encodeURIComponent(addressId)}&directSelect=1`,
  });
}
</script>

<style scoped>
.checkout-page {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 20rpx 20rpx calc(210rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 26rpx 24rpx;
  margin-bottom: 20rpx;
}

.section-title {
  margin-bottom: 20rpx;
  font-size: 30rpx;
  font-weight: bold;
  color: #26261f;
}

.title-text {
  font-size: 30rpx;
  font-weight: bold;
  color: #26261f;
}

.order-note-section {
  display: flex;
  flex-direction: column;
}

.order-note-input {
  width: 100%;
  min-height: 150rpx;
  padding: 20rpx;
  box-sizing: border-box;
  border-radius: 12rpx;
  background-color: #eef2e4;
  font-size: 28rpx;
  line-height: 1.6;
  color: #26261f;
}

.order-note-footer {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20rpx;
  margin-top: 14rpx;
}

.order-note-hint {
  flex: 1;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.45;
}

.order-note-count {
  flex-shrink: 0;
  font-size: 24rpx;
  color: #6b6653;
}

/* 收货地址 */
.address-section {
  position: relative;
}

.address-card {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 22rpx 20rpx;
  background-color: #f2f4ea;
  border: 1rpx solid #e3e6d4;
  border-radius: 16rpx;
  transition: background-color 0.2s;
}

.address-card:active {
  background-color: #f0f3e9;
}

.address-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.address-header {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.recipient {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 500;
}

.default-badge {
  padding: 4rpx 12rpx;
  background-color: #b4553f;
  color: #f3eddd;
  font-size: 20rpx;
  border-radius: 4rpx;
}

.detail {
  font-size: 26rpx;
  color: #26261f;
}

.no-address-card {
  padding: 60rpx 20rpx;
  text-align: center;
}

.empty-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
}

.empty-text {
  font-size: 28rpx;
  color: #6b6653;
}

.btn-add-address {
  padding: 12rpx 32rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 24rpx;
  font-size: 26rpx;
  border: none;
}

.shipping-note {
  margin-top: 16rpx;
  padding: 12rpx 16rpx;
  background-color: #eef2e4;
  border-radius: 8rpx;
}

.note-text {
  font-size: 24rpx;
  color: #b08d4f;
}

.arrow {
  font-size: 32rpx;
  color: #6b6653;
  margin-left: 20rpx;
}

/* 地址选择器 */
.address-selector-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(0, 0, 0, 0.5);
  z-index: 1000;
  display: flex;
  align-items: flex-end;
}

.address-selector {
  width: 100%;
  max-height: 70vh;
  background-color: #fbfcf7;
  border-radius: 24rpx 24rpx 0 0;
  display: flex;
  flex-direction: column;
}

.selector-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  padding: 28rpx 32rpx 22rpx;
  border-bottom: 1rpx solid #eef1e2;
}

.selector-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.selector-title {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
}

.selector-subtitle {
  font-size: 23rpx;
  color: #6b6653;
}

.selector-close {
  font-size: 48rpx;
  color: #6b6653;
  line-height: 1;
  padding: 0 4rpx;
}

.address-list {
  flex: 1;
  max-height: 50vh;
  overflow-y: auto;
}

.address-list-inner {
  padding: 20rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.address-list-item {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 24rpx;
  border-radius: 20rpx;
  background-color: #ffffff;
  border: 2rpx solid #e5e8d4;
}

.address-list-item.selected {
  background-color: #f4f8f1;
  border-color: #1e3a2f;
}

.selector-radio {
  width: 38rpx;
  height: 38rpx;
  border-radius: 50%;
  border: 3rpx solid #c8d0b4;
  background-color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-sizing: border-box;
}

.selector-radio.checked {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.selector-radio-tick {
  font-size: 22rpx;
  color: #f3eddd;
  font-weight: 700;
  line-height: 1;
}

.list-address-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.list-address-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.list-recipient {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 700;
}

.list-phone {
  font-size: 25rpx;
  color: #6b6653;
}

.list-detail {
  font-size: 25rpx;
  color: #575343;
  line-height: 1.45;
  word-break: break-all;
}

.list-edit-btn {
  padding: 10rpx 18rpx;
  border-radius: 12rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 600;
  flex-shrink: 0;
}

.selector-footer {
  padding: 20rpx 24rpx calc(20rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #eef1e2;
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.btn-manage-address {
  height: 86rpx;
  padding: 0 34rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  background-color: #eef2e4;
  color: #1e3a2f;
  border: 1rpx solid #cfd8b9;
  border-radius: 999rpx;
  font-size: 27rpx;
  font-weight: 600;
  flex-shrink: 0;
  margin: 0;
}

.btn-manage-address::after {
  border: none;
}

.btn-add-address-sheet {
  flex: 1;
  height: 86rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
  margin: 0;
}

.btn-add-address-sheet::after {
  border: none;
}

/* 制作日期选择 */
.production-date-section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 26rpx 24rpx;
  margin-bottom: 20rpx;
}

.date-display-button {
  display: flex;
  align-items: center;
  padding: 24rpx;
  background-color: #f2f4ea;
  border-radius: 14rpx;
  border: 1rpx solid #dde3cd;
}

.date-display-button:active {
  background-color: #f0f3e9;
}

.date-label {
  font-size: 28rpx;
  color: #26261f;
}

.date-value {
  flex: 1;
  font-size: 32rpx;
  color: #26261f;
  font-weight: bold;
  margin-left: 16rpx;
}

.auto-tag {
  font-size: 24rpx;
  color: #6b6653;
  margin-left: 8rpx;
}

.picker-arrow {
  font-size: 24rpx;
  color: #6b6653;
  margin-left: 16rpx;
}

.date-picker-button {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 24rpx;
  background-color: #fbfcf7;
  border-radius: 12rpx;
  border: 2rpx solid #1e3a2f;
}

.date-tips {
  margin-top: 16rpx;
  padding: 16rpx;
  background-color: #f6efe0;
  border-radius: 8rpx;
}

.tip-text {
  font-size: 24rpx;
  color: #8a6b33;
  line-height: 1.5;
}

.date-info-row {
  margin-top: 16rpx;
  display: flex;
  justify-content: space-between;
  gap: 20rpx;
}

.date-info-item-left,
.date-info-item-right {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 16rpx;
  background-color: #eef2e4;
  border-radius: 8rpx;
}

.date-info-label {
  font-size: 24rpx;
  color: #26261f;
  margin-bottom: 8rpx;
}

.date-info-value {
  font-size: 28rpx;
  color: #1e3a2f;
  font-weight: bold;
}

/* 配置信息板块 */
.config-info-section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 26rpx 24rpx;
  margin-bottom: 20rpx;
}

.info-card {
  padding: 20rpx;
  border-radius: 12rpx;
  margin-bottom: 16rpx;
}

.info-card:last-child {
  margin-bottom: 0;
}

.dog-info-card {
  background-color: #eef2e4;
  border-left: 4rpx solid #1e3a2f;
}

.order-info-card {
  background-color: #eef2e4;
  border-left: 4rpx solid #1e3a2f;
}

.requirement-card {
  background-color: #f6efe0;
  border-left: 4rpx solid #b08d4f;
}

.recipe-card {
  background-color: #fbfcf7;
  border-left: 4rpx solid #1e3a2f;
}

.recipe-card-top {
  background-color: #f2f4ea;
  border: 1rpx solid #e3e6d4;
  border-left: 6rpx solid #1e3a2f;
  margin-bottom: 16rpx;
}

.info-card-title {
  display: block;
  font-size: 28rpx;
  font-weight: bold;
  color: #26261f;
  margin-bottom: 16rpx;
}

.config-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12rpx 24rpx;
}

.config-item {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16rpx;
  padding: 12rpx 0;
}

.config-label {
  font-size: 26rpx;
  color: #26261f;
  flex-shrink: 0;
}

.config-value {
  flex: 1;
  font-size: 28rpx;
  color: #26261f;
  font-weight: 500;
  text-align: right;
  word-break: break-word;
}

.recipe-content {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.recipe-cover-small {
  width: 128rpx;
  aspect-ratio: 16 / 9;
  border-radius: 8rpx;
  flex-shrink: 0;
}

.recipe-cover-placeholder {
  width: 128rpx;
  aspect-ratio: 16 / 9;
  border-radius: 8rpx;
  background: linear-gradient(135deg, #1e3a2f 0%, #173026 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.recipe-cover-placeholder text {
  font-size: 32rpx;
  font-weight: bold;
  color: #f3eddd;
}

.recipe-version {
  display: inline-block;
  flex-shrink: 0;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background-color: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.4);
  font-size: 21rpx;
  font-weight: 600;
  color: #8a6b33;
}

.recipe-name {
  flex: 1;
  font-size: 28rpx;
  color: #26261f;
  font-weight: 500;
}

.info-card-subtitle {
  display: block;
  margin-top: 16rpx;
  margin-bottom: 12rpx;
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
}

.package-plan-section {
  padding-top: 8rpx;
}

.package-plan-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding: 12rpx 16rpx;
  margin-top: 12rpx;
  background-color: rgba(251, 252, 247, 0.6);
  border-radius: 8rpx;
}

.package-plan-row-text {
  font-size: 26rpx;
  color: #26261f;
  word-break: break-word;
}

/* 简化价格展示 */
.price-section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 26rpx 24rpx;
  margin-bottom: 20rpx;
}

.price-card-simple {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 28rpx 24rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.35);
  border-radius: 16rpx;
}

.price-card-note {
  display: flex;
  justify-content: flex-end;
  padding: 12rpx 24rpx 0;
}

.price-note-text {
  font-size: 22rpx;
  color: #6b6653;
}

/* 售后保障复述：与订购页同一口径，支付前再讲一次 */
.checkout-cancel-policy {
  display: flex;
  flex-direction: column;
  margin-top: 16rpx;
  padding: 20rpx 22rpx;
  border-radius: 12rpx;
  background-color: #f7f8f2;
  border: 1rpx solid #e5e8d4;
}

.checkout-cancel-policy-title {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.checkout-cancel-policy-text {
  margin-top: 8rpx;
  font-size: 23rpx;
  line-height: 1.55;
  color: #6b6653;
}

.checkout-assurance {
  display: flex;
  align-items: flex-start;
  margin: 20rpx 0 0;
  padding: 18rpx 20rpx;
  background: #eef3ea;
  border: 1rpx solid #d4e0ce;
  border-radius: 14rpx;
}

.checkout-assurance-icon {
  flex: none;
  width: 32rpx;
  height: 32rpx;
  margin-right: 14rpx;
  border-radius: 50%;
  background: #1e3a2f;
  color: #f6efe0;
  font-size: 20rpx;
  font-weight: 700;
  text-align: center;
  line-height: 32rpx;
}

.checkout-assurance-text {
  flex: 1;
  font-size: 24rpx;
  line-height: 1.5;
  color: #1e3a2f;
}

.price-label {
  font-size: 28rpx;
  color: #26261f;
}

.price-value-large {
  font-size: 48rpx;
  font-weight: bold;
  color: #b4553f;
}

.price-discount-row {
  margin-top: 12rpx;
  padding: 10rpx 20rpx;
  background-color: #f6efe0;
  border-radius: 10rpx;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.price-discount-label {
  font-size: 24rpx;
  color: #8a6b33;
}

.price-discount-value {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

/* 支付方式提示 */
.payment-guide-section {
  background-color: #fbfcf7;
  padding: 24rpx;
  margin-bottom: 20rpx;
}

.payment-guide-card {
  padding: 24rpx;
  background: linear-gradient(135deg, #eef2e4 0%, #e2e8d4 100%);
  border-radius: 12rpx;
  border-left: 4rpx solid #1e3a2f;
}

.guide-header {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 20rpx;
}

.guide-icon {
  font-size: 32rpx;
}

.guide-title {
  font-size: 30rpx;
  font-weight: bold;
  color: #b08d4f;
}

.guide-steps {
  margin-bottom: 24rpx;
}

.step-item {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.step-item:last-child {
  margin-bottom: 0;
}

.step-number {
  width: 36rpx;
  height: 36rpx;
  line-height: 36rpx;
  text-align: center;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 50%;
  font-size: 22rpx;
  font-weight: bold;
  flex-shrink: 0;
}

.step-text {
  flex: 1;
  font-size: 26rpx;
  color: #26261f;
  line-height: 36rpx;
}

.wechat-contact {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx;
  background-color: #fbfcf7;
  border-radius: 8rpx;
  margin-bottom: 16rpx;
}

.contact-label {
  font-size: 26rpx;
  color: #26261f;
}

.contact-value {
  flex: 1;
  font-size: 28rpx;
  color: #b08d4f;
  font-weight: bold;
  font-family: monospace;
}

.btn-copy-wechat {
  padding: 8rpx 20rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 6rpx;
  font-size: 24rpx;
  border: none;
}

.payment-tip {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 12rpx;
  background-color: #f6efe0;
  border-radius: 8rpx;
}

.tip-icon {
  font-size: 28rpx;
}

.tip-text {
  flex: 1;
  font-size: 24rpx;
  color: #8a6b33;
  line-height: 1.5;
}

/* 底部操作栏 */
.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18rpx;
  padding: 20rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  box-shadow: 0 -8rpx 28rpx rgba(30, 46, 36, 0.08);
  z-index: 100;
}

.bottom-price {
  min-width: 0;
  max-width: calc(100% - 470rpx);
  margin-left: auto;
  margin-right: 0;
  flex: 0 1 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6rpx;
  text-align: right;
}

.bottom-total {
  max-width: 100%;
  font-size: 36rpx;
  color: #b4553f;
  font-weight: 800;
  line-height: 1.15;
  text-align: right;
}

.bottom-estimate {
  max-width: 100%;
  font-size: 23rpx;
  color: #6b6653;
  line-height: 1.3;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2rpx;
  overflow: hidden;
  text-align: right;
}

.bottom-price-per-package {
  max-width: 100%;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
}

.bottom-shipping-note {
  max-width: 100%;
  font-size: 20rpx;
  line-height: 1.3;
  color: #1e3a2f;
  white-space: nowrap;
  text-align: right;
}

.btn-submit-order {
  width: 240rpx;
  flex-shrink: 0;
  margin: 0;
  height: 80rpx;
  line-height: 1;
  padding: 0 12rpx;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 40rpx;
  font-size: 26rpx;
  font-weight: 700;
  white-space: nowrap;
  border: none;
}

.btn-submit-order[disabled],
.btn-submit-order.is-disabled {
  background-color: #eef2e4;
  color: #968f6d;
}

.customer-service-bottom-action {
  flex: 0 0 auto;
}

.btn-amount {
  font-size: 36rpx;
}

/* 模拟支付弹窗 */
.payment-modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(0, 0, 0, 0.5);
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
}

.payment-modal {
  width: 640rpx;
  background-color: #fbfcf7;
  border-radius: 24rpx;
  overflow: hidden;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 32rpx;
  border-bottom: 1rpx solid #eef1e2;
}

.modal-title {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
}

.modal-close {
  font-size: 48rpx;
  color: #6b6653;
  line-height: 1;
}

.modal-body {
  padding: 32rpx;
}

.payment-amount {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 32rpx;
  padding-bottom: 24rpx;
  border-bottom: 1rpx solid #eef1e2;
}

.amount-label {
  font-size: 28rpx;
  color: #26261f;
}

.amount-value {
  font-size: 40rpx;
  font-weight: bold;
  color: #b4553f;
}

.payment-methods {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.payment-method-item {
  display: flex;
  align-items: center;
  padding: 24rpx;
  border: 2rpx solid #e5e8d4;
  border-radius: 12rpx;
  gap: 16rpx;
}

.payment-method-item.active {
  border-color: #1e3a2f;
  background-color: #eef2e4;
}

.method-icon {
  font-size: 48rpx;
  flex-shrink: 0;
}

.method-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.method-name {
  font-size: 28rpx;
  font-weight: bold;
  color: #26261f;
}

.method-desc {
  font-size: 24rpx;
  color: #6b6653;
}

.method-radio {
  width: 40rpx;
  height: 40rpx;
  border: 2rpx solid #e5e8d4;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.method-radio.checked {
  border-color: #1e3a2f;
  background-color: #1e3a2f;
}

.radio-dot {
  font-size: 24rpx;
  color: #f3eddd;
}

.password-input {
  margin-top: 24rpx;
  padding: 24rpx;
  background-color: #fbfcf7;
  border-radius: 12rpx;
}

.password-label {
  display: block;
  font-size: 26rpx;
  color: #26261f;
  margin-bottom: 16rpx;
  text-align: center;
}

.password-dots {
  display: flex;
  justify-content: center;
  gap: 16rpx;
}

.dot {
  width: 48rpx;
  height: 48rpx;
  border: 2rpx solid #e5e8d4;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.dot.filled {
  border-color: #1e3a2f;
  background-color: #eef2e4;
}

.dot text {
  font-size: 32rpx;
  color: #b08d4f;
}

.password-input-hidden {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.modal-footer {
  padding: 24rpx 32rpx 32rpx;
}

.btn-pay-confirm {
  width: 100%;
  height: 88rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 44rpx;
  font-size: 32rpx;
  font-weight: bold;
  border: none;
  text-align: center;
}

.btn-pay-confirm[disabled] {
  background-color: #f2f4ea;
  color: #6b6653;
}

.self-use-toggle-section {
  border: 1rpx solid #b7e2df;
  background: #f0fdfa;
}

.self-use-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.self-use-toggle-copy {
  flex: 1;
  min-width: 0;
}

.self-use-toggle-heading {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.self-use-toggle-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #0f766e;
}

.self-use-toggle-desc {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  line-height: 1.45;
  color: #115e59;
}

.self-use-pill {
  display: inline-block;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #0f766e;
  background: #ccfbf1;
  border: 1rpx solid #5eead4;
}

.self-use-pill--sm {
  font-size: 18rpx;
  padding: 2rpx 10rpx;
}

.self-use-address-banner {
  display: flex;
  align-items: center;
  gap: 12rpx;
  background: #f0fdfa;
  border: 1rpx solid #b7e2df;
}

.self-use-address-text {
  font-size: 26rpx;
  color: #115e59;
  font-weight: 600;
}

.tip-text--self-use {
  color: #0f766e;
  font-weight: 600;
}

.price-label-wrap,
.bottom-total-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.price-value-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

.price-ref-strike {
  font-size: 22rpx;
  color: #9ca3af;
  text-decoration: line-through;
}
</style>
