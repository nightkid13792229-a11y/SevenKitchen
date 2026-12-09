<template>
  <button
    v-if="visible"
    class="customer-service-inline-button"
    :class="{
      'customer-service-inline-button--compact': compact,
      'customer-service-inline-button--icon-only': iconOnly,
    }"
    @tap="handleCustomerServiceTap"
  >
    <image
      v-if="iconKind === 'headset'"
      class="customer-service-inline-icon"
      src="/static/ui-icons/service-headset.png"
      mode="aspectFit"
    />
    <image
      v-else
      class="customer-service-inline-icon"
      src="/static/ui-icons/service-chat.png"
      mode="aspectFit"
    />
    <text v-if="!iconOnly" class="customer-service-inline-text">{{ label }}</text>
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
    title?: string
    path?: string
    imageUrl?: string
    /** 按钮文案（2026-10-24 统一为 Seven爸爸） */
    label?: string
    /** 紧凑版：固定底栏里三颗按钮并列时用 */
    compact?: boolean
    /** 只要一个圆形图标，不显示文字（2026-10-24 制作单底栏用） */
    iconOnly?: boolean
    /** 图标样式：chat（气泡，默认）或 headset（耳机，订购页圆钮） */
    iconKind?: 'chat' | 'headset'
  }>(),
  {
    sourceType: 'GENERAL',
    orderId: '',
    orderNo: '',
    productId: '',
    productName: '',
    title: '',
    path: '',
    imageUrl: '',
    label: '找 Seven爸爸',
    compact: false,
    iconOnly: false,
    iconKind: 'chat',
  },
)

const config = ref<CustomerServiceConfig>({ ...defaultCustomerServiceConfig })
const loading = ref(true)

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
/* 客服入口：金色次级样式 —— 醒目但不与主按钮（墨绿实心「确认订单」）抢主次 */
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

/* 紧凑版：与「自己做」「订购成品」并列在固定底栏里（2026-10-24） */
.customer-service-inline-button--compact {
  height: 76rpx;
  min-width: 0;
  flex: 0 0 176rpx;
  padding: 0 12rpx;
  margin: 0;
  box-shadow: none;
}

.customer-service-inline-button--compact .customer-service-inline-icon {
  width: 28rpx;
  height: 28rpx;
  margin-right: 6rpx;
}

.customer-service-inline-button--compact .customer-service-inline-text {
  font-size: 22rpx;
  font-weight: 600;
}

/* 圆形图标版：只留头像/图标，不占文字宽度 */
.customer-service-inline-button--icon-only {
  width: 76rpx;
  height: 76rpx;
  min-width: 0;
  flex: 0 0 76rpx;
  padding: 0;
  border-radius: 50%;
  box-shadow: none;
}

.customer-service-inline-button--icon-only .customer-service-inline-icon {
  width: 38rpx;
  height: 38rpx;
  margin-right: 0;
}
</style>
