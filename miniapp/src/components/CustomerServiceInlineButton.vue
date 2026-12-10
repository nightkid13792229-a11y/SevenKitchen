<template>
  <button
    v-if="visible"
    class="customer-service-inline-button"
    :class="{
      'customer-service-inline-button--compact': compact && !isBarIcon && !textLink,
      'customer-service-inline-button--bar-icon': isBarIcon,
      'customer-service-inline-button--text-link': textLink,
    }"
    @tap="handleCustomerServiceTap"
  >
    <image
      class="customer-service-inline-icon"
      src="/static/ui-icons/service-chat.png"
      mode="aspectFit"
    />
    <text v-if="isBarIcon" class="customer-service-inline-bar-label">{{ barLabel }}</text>
    <text v-else class="customer-service-inline-text">{{ label }}</text>
  </button>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  buildCustomerServiceCard,
  defaultCustomerServiceConfig,
  getCustomerServiceConfig,
  openCustomerServiceChat,
  type CustomerServiceConfig,
  type CustomerServiceSourceType,
} from '../utils/customer-service'

const props = withDefaults(
  defineProps<{
    sourceType?: CustomerServiceSourceType
    orderId?: string
    orderNo?: string
    productId?: string
    productName?: string
    /** 员工/老板在企业微信点开卡片时的直达页面路径 */
    staffTarget?: string
    title?: string
    path?: string
    imageUrl?: string
    /** 按钮文案（2026-12-10 精简统一为 找Seven爸） */
    label?: string
    /** 底栏图标下方短字（2026-12-10 老板定：图标 + 底部「客服」两字） */
    barLabel?: string
    /** 紧凑胶囊版：与主按钮并排时使用 */
    compact?: boolean
    /** 底栏紧凑图标型：上图标 + 下「客服」两字（交易底栏统一用） */
    barIcon?: boolean
    /** 兼容旧属性：统一走底栏「上图标 + 下客服」样式 */
    iconOnly?: boolean
    /** 轻量文字行入口：用于订单列表末尾等非固定栏场景 */
    textLink?: boolean
    /** 兼容旧属性，现已全站统一为方案 3 极简微笑耳麦 */
    iconKind?: 'chat' | 'headset'
  }>(),
  {
    sourceType: 'GENERAL',
    orderId: '',
    orderNo: '',
    productId: '',
    productName: '',
    staffTarget: '',
    title: '',
    path: '',
    imageUrl: '',
    label: '找Seven爸',
    barLabel: '客服',
    compact: false,
    barIcon: false,
    iconOnly: false,
    textLink: false,
    iconKind: 'chat',
  },
)

const config = ref<CustomerServiceConfig>({ ...defaultCustomerServiceConfig })
const loading = ref(true)

const isBarIcon = computed(() => Boolean(props.barIcon || props.iconOnly))

const visible = computed(() => {
  return !loading.value && Boolean(config.value.floatingButtonEnabled)
})

const messageCard = computed(() => {
  return buildCustomerServiceCard(config.value, {
    sourceType: props.sourceType,
    orderId: props.orderId,
    orderNo: props.orderNo,
    productId: props.productId,
    productName: props.productName,
    staffTarget: props.staffTarget,
    title: props.title,
    path: props.path,
    imageUrl: props.imageUrl,
  })
})

function handleCustomerServiceTap() {
  openCustomerServiceChat(config.value, {
    sourceType: props.sourceType,
    orderId: props.orderId,
    orderNo: props.orderNo,
    productId: props.productId,
    productName: props.productName,
    staffTarget: props.staffTarget,
    title: props.title || messageCard.value.title,
    path: props.path || messageCard.value.path,
    imageUrl: props.imageUrl,
  })
}

onMounted(async () => {
  try {
    config.value = await getCustomerServiceConfig()
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
/* 档位 2：标准金色次级胶囊 —— 醒目但不与墨绿实心主按钮抢主次 */
.customer-service-inline-button {
  height: 80rpx;
  min-width: 192rpx;
  padding: 0 30rpx;
  margin: 0;
  border-radius: 40rpx;
  border: 1rpx solid rgba(176, 141, 79, 0.55);
  background: #f6efe0;
  color: #8a6b33;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  line-height: 1;
  max-width: 100%;
  overflow: hidden;
  box-shadow: 0 6rpx 16rpx rgba(176, 141, 79, 0.18);
}

.customer-service-inline-button:active {
  transform: scale(0.98);
  opacity: 0.92;
}

.customer-service-inline-button::after {
  border: none;
}

.customer-service-inline-icon {
  width: 34rpx;
  height: 34rpx;
  margin-right: 8rpx;
  flex-shrink: 0;
}

.customer-service-inline-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 26rpx;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
}

/* 紧凑胶囊版：与主按钮并排在固定底栏里 */
.customer-service-inline-button--compact {
  height: 76rpx;
  min-width: 0;
  flex: 0 0 184rpx;
  padding: 0 16rpx;
  margin: 0;
  box-shadow: none;
}

.customer-service-inline-button--compact .customer-service-inline-icon {
  width: 30rpx;
  height: 30rpx;
  margin-right: 6rpx;
}

.customer-service-inline-button--compact .customer-service-inline-text {
  font-size: 24rpx;
  font-weight: 600;
}

/* 档位 1：交易底栏图标型 —— 上图标 + 下「客服」两字，与「收藏」对称且极省空间 */
.customer-service-inline-button--bar-icon {
  width: 84rpx;
  height: 84rpx;
  min-width: 84rpx;
  flex: 0 0 84rpx;
  padding: 0;
  border-radius: 16rpx;
  border: none;
  background: transparent;
  box-shadow: none;
  flex-direction: column;
  gap: 6rpx;
}

.customer-service-inline-button--bar-icon .customer-service-inline-icon {
  width: 42rpx;
  height: 42rpx;
  margin-right: 0;
}

.customer-service-inline-bar-label {
  display: block;
  font-size: 20rpx;
  font-weight: 600;
  line-height: 1;
  color: #8a6b33;
  white-space: nowrap;
}

/* 轻量文字行入口：用于订单列表末尾 */
.customer-service-inline-button--text-link {
  height: auto;
  min-width: 0;
  padding: 16rpx 24rpx;
  border: none;
  border-radius: 999rpx;
  background: transparent;
  box-shadow: none;
  color: #8a6b33;
}

.customer-service-inline-button--text-link .customer-service-inline-icon {
  width: 30rpx;
  height: 30rpx;
  margin-right: 8rpx;
}

.customer-service-inline-button--text-link .customer-service-inline-text {
  font-size: 24rpx;
  font-weight: 600;
}
</style>
