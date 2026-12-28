<template>
  <view class="track-page">
    <view v-if="loading" class="track-card">
      <text class="track-title">正在打开微信官方物流轨迹...</text>
      <text class="track-desc">请稍候片刻</text>
    </view>

    <view v-else class="track-card">
      <text class="track-title">{{ statusTitle }}</text>
      <text v-if="trackingNumber" class="track-no">运单号 {{ trackingNumber }}</text>
      <text v-if="errorText" class="track-desc">{{ errorText }}</text>
      <view class="track-actions">
        <button
          v-if="waybillToken"
          class="track-btn track-btn--primary"
          :disabled="opening"
          @tap="openOfficialTracking"
        >
          {{ opening ? '正在打开...' : '查看官方物流' }}
        </button>
        <button
          v-else-if="!unsupported"
          class="track-btn track-btn--primary"
          :disabled="loading"
          @tap="retryLoadAndOpen"
        >
          重试
        </button>
        <button
          v-if="trackingNumber"
          class="track-btn track-btn--secondary"
          @tap="copyTrackingNumber"
        >
          复制运单号
        </button>
        <button
          class="track-btn track-btn--ghost"
          @tap="goBack"
        >
          返回订单
        </button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onHide, onLoad, onShow, onUnload } from '@dcloudio/uni-app';
import { getFreshOrderWechatLogisticsToken } from '../../api/orders';
import { getSupplementOrderWechatLogisticsToken } from '../../api/supplements';

declare function requirePlugin(name: string): any;

const PLUGIN_OPEN_TIMEOUT_MS = 2500;

const kind = ref<'fresh' | 'supplement'>('fresh');
const orderId = ref('');
const trackingNumber = ref('');
const loading = ref(true);
const opening = ref(false);
const unsupported = ref(false);
const errorText = ref('');
const waybillToken = ref('');
const pendingPluginLaunch = ref(false);
const waitingReturnFromPlugin = ref(false);
let pluginLaunchTimer: ReturnType<typeof setTimeout> | null = null;

function safeDecodeParam(raw: unknown): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  try {
    return decodeURIComponent(str).trim();
  } catch {
    return str;
  }
}

function clearPluginLaunchTimer() {
  if (pluginLaunchTimer) {
    clearTimeout(pluginLaunchTimer);
    pluginLaunchTimer = null;
  }
}

const statusTitle = computed(() => {
  if (unsupported.value) return '当前订单暂不支持官方物流查询';
  if (errorText.value) return '暂时无法打开微信官方物流';
  if (waybillToken.value) return '微信官方物流查询';
  return '物流查询';
});

onLoad((options: any) => {
  kind.value = options?.kind === 'supplement' ? 'supplement' : 'fresh';
  orderId.value = safeDecodeParam(options?.orderId);
  trackingNumber.value = safeDecodeParam(options?.trackingNumber);
  void loadAndOpen(false);
});

onHide(() => {
  if (pendingPluginLaunch.value) {
    pendingPluginLaunch.value = false;
    waitingReturnFromPlugin.value = true;
    clearPluginLaunchTimer();
    opening.value = false;
    loading.value = false;
  }
});

onShow(() => {
  if (waitingReturnFromPlugin.value) {
    waitingReturnFromPlugin.value = false;
    uni.navigateBack({
      fail: () => {
        // 用户直达本页且无上一页时留在当前兜底卡，不报错
      },
    });
  }
});

onUnload(() => {
  clearPluginLaunchTimer();
  pendingPluginLaunch.value = false;
  waitingReturnFromPlugin.value = false;
});

function retryLoadAndOpen() {
  void loadAndOpen(true);
}

async function loadAndOpen(forceRefresh: boolean) {
  if (!orderId.value) {
    loading.value = false;
    unsupported.value = true;
    errorText.value = '缺少订单信息，请返回订单页重试';
    return;
  }

  loading.value = true;
  unsupported.value = false;
  errorText.value = '';
  waybillToken.value = '';

  try {
    const response =
      kind.value === 'supplement'
        ? await getSupplementOrderWechatLogisticsToken(orderId.value, {
            refresh: forceRefresh,
          })
        : await getFreshOrderWechatLogisticsToken(
            orderId.value,
            trackingNumber.value || undefined,
            { refresh: forceRefresh },
          );

    if (!response?.data) {
      errorText.value = response?.message || '暂时无法获取物流信息，请复制运单号查询';
      return;
    }

    if (response.data.trackingNumber) {
      trackingNumber.value = response.data.trackingNumber;
    }

    if (!response.data.supported || !response.data.waybillToken) {
      unsupported.value = true;
      errorText.value =
        response.data.reason || '该订单暂不支持官方物流查询，请复制运单号查询';
      return;
    }

    waybillToken.value = response.data.waybillToken;
    await openOfficialTracking();
  } catch (error: any) {
    const rawMsg = String(error?.message || '').trim();
    const statusCode = Number(error?.statusCode || error?.code || 0);
    if (
      statusCode === 401 ||
      rawMsg.toLowerCase().includes('authentication required')
    ) {
      unsupported.value = true;
      errorText.value = '请先登录下单本人微信账号后再查看官方物流';
    } else if (statusCode === 404 || rawMsg.includes('不存在') || rawMsg.includes('无权')) {
      unsupported.value = true;
      errorText.value = '未找到对应订单，仅下单本人微信号可查看官方物流';
    } else {
      errorText.value =
        rawMsg || '暂时无法打开微信官方物流，请复制运单号查询';
    }
  } finally {
    loading.value = false;
  }
}

function openOfficialTracking(): Promise<void> {
  const token = waybillToken.value.trim();
  if (!token || opening.value) {
    return Promise.resolve();
  }

  // #ifdef MP-WEIXIN
  opening.value = true;
  errorText.value = '';
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearPluginLaunchTimer();
      opening.value = false;
      resolve();
    };

    try {
      const plugin = requirePlugin('logisticsPlugin');
      if (!plugin || typeof plugin.openWaybillTracking !== 'function') {
        errorText.value = '当前微信版本暂不支持官方物流查询，请复制运单号查询';
        finish();
        return;
      }

      pendingPluginLaunch.value = true;
      pluginLaunchTimer = setTimeout(() => {
        if (pendingPluginLaunch.value) {
          pendingPluginLaunch.value = false;
          if (!waitingReturnFromPlugin.value && !errorText.value) {
            errorText.value = '如果未自动弹出官方物流页，可点击下方按钮重试或复制运单号查询';
          }
        }
        finish();
      }, PLUGIN_OPEN_TIMEOUT_MS);

      plugin.openWaybillTracking({
        waybillToken: token,
        success: () => {
          finish();
        },
        fail: (err: any) => {
          pendingPluginLaunch.value = false;
          waitingReturnFromPlugin.value = false;
          const msg = String(err?.errMsg || '').trim();
          errorText.value =
            msg && !msg.includes('openWaybillTracking:fail')
              ? msg
              : '暂时无法打开微信官方物流，请复制运单号查询';
          finish();
        },
      });
    } catch (error: any) {
      pendingPluginLaunch.value = false;
      waitingReturnFromPlugin.value = false;
      errorText.value =
        error?.message || '暂时无法打开微信官方物流，请复制运单号查询';
      finish();
    }
  });
  // #endif

  // #ifndef MP-WEIXIN
  unsupported.value = true;
  errorText.value = '请在微信小程序内查看官方物流轨迹';
  return Promise.resolve();
  // #endif
}

function copyTrackingNumber() {
  if (!trackingNumber.value) return;
  uni.setClipboardData({
    data: trackingNumber.value,
    success: () => {
      uni.showToast({ title: '运单号已复制', icon: 'success' });
    },
  });
}

function goBack() {
  uni.navigateBack({
    fail: () => {
      uni.switchTab({ url: '/pages/home/index' });
    },
  });
}
</script>

<style scoped>
.track-page {
  min-height: 100vh;
  padding: 48rpx 32rpx;
  background: #f6f7f2;
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  justify-content: center;
}

.track-card {
  width: 100%;
  margin-top: 80rpx;
  padding: 44rpx 32rpx;
  border-radius: 24rpx;
  background: #ffffff;
  box-shadow: 0 8rpx 28rpx rgba(30, 58, 47, 0.06);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 18rpx;
}

.track-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.track-no {
  font-size: 26rpx;
  color: #2f4f3d;
  font-weight: 600;
  letter-spacing: 0.5rpx;
  word-break: break-all;
}

.track-desc {
  font-size: 25rpx;
  line-height: 1.6;
  color: #6b6653;
}

.track-actions {
  width: 100%;
  margin-top: 16rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.track-btn {
  width: 100%;
  height: 82rpx;
  line-height: 82rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
  margin: 0;
}

.track-btn::after {
  border: none;
}

.track-btn--primary {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  color: #ffffff;
}

.track-btn--secondary {
  background: #f3f7f4;
  color: #1e3a2f;
  border: 1rpx solid #d4ddd7;
}

.track-btn--ghost {
  background: #ffffff;
  color: #6b6653;
  border: 1rpx solid #e4e6dc;
}
</style>
