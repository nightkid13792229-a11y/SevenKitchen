<template>
  <view class="phone-bind-page">
    <view class="panel">
      <view class="icon-shell">手机</view>
      <text class="title">{{ fromCheckout ? "绑定手机号" : "绑定手机号" }}</text>
      <text class="desc">
        {{
          fromCheckout
            ? "绑定手机号用于订单确认、制作进度与顺丰冷链物流通知。绑定完成后将自动返回当前确认订单页，已填地址、日期和备注均会保留。"
            : "手机号仅用于订单履约通知、物流配送联系及历史资料同步，绑定后可继续下单、支付与查看售后。"
        }}
      </text>

      <view v-if="pendingMerge" class="history-card">
        <text class="history-title">发现历史资料</text>
        <text class="history-line">手机号：{{ pendingMerge.phone }}</text>
        <text class="history-line">
          历史订单：{{ pendingMerge.targetUser.orderCount || 0 }} 个
        </text>
        <text class="history-line">
          宠物资料：{{ pendingMerge.targetUser.dogCount || 0 }} 只
        </text>
        <text class="history-line">
          收货地址：{{ pendingMerge.targetUser.addressCount || 0 }} 个
        </text>
        <text class="history-tip">
          确认后会把当前登录身份绑定到这份历史资料中。
        </text>
      </view>

      <button
        v-if="!pendingMerge"
        class="primary-btn"
        open-type="getPhoneNumber"
        :disabled="loading"
        @getphonenumber="handleGetPhoneNumber"
      >
        {{ loading ? "绑定中..." : "微信一键绑定手机号" }}
      </button>

      <button
        v-if="pendingMerge"
        class="primary-btn"
        :disabled="loading"
        @tap="confirmMerge"
      >
        {{ loading ? "同步中..." : "确认同步历史资料" }}
      </button>

      <button
        v-if="pendingMerge"
        class="ghost-btn"
        :disabled="loading"
        @tap="cancelMerge"
      >
        暂不同步，重新选择
      </button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { onLoad } from "@dcloudio/uni-app";
import { markTokenReady, request, setToken } from "../../utils/api";
import { getCurrentMiniProgramAppId } from "../../utils/account";

const loading = ref(false);
const redirectUrl = ref("/pages/home/index");
const fromCheckout = ref(false);
const pendingMerge = ref<any | null>(null);

onLoad((options: any) => {
  if (options?.redirect) {
    redirectUrl.value = decodeURIComponent(options.redirect);
  }
  fromCheckout.value =
    options?.source === "checkout" ||
    redirectUrl.value.includes("/pages/checkout/index");
  uni.setNavigationBarTitle({ title: "绑定手机号" });
});

function saveLoginState(data: any) {
  if (data?.token) {
    setToken(data.token);
  }
  if (data?.user) {
    uni.setStorageSync("user", data.user);
    uni.setStorageSync("userLoginTrigger", Date.now());
  }
  markTokenReady();
}

function goAfterBound() {
  const target = redirectUrl.value || "/pages/home/index";
  const normalizedTarget = target.startsWith("/") ? target : `/${target}`;
  const tabPages = [
    "/pages/home/index",
    "/pages/staff-workbench/index",
    "/pages/me/index",
  ];
  const matchedTab = tabPages.find((page) => normalizedTarget.startsWith(page));
  if (matchedTab) {
    uni.switchTab({ url: matchedTab });
    return;
  }

  const targetPath = normalizedTarget.split("?")[0];
  const pages = getCurrentPages();
  if (pages.length > 1) {
    const prevPage = pages[pages.length - 2] as any;
    const prevRoute = prevPage?.route
      ? prevPage.route.startsWith("/")
        ? prevPage.route
        : `/${prevPage.route}`
      : "";
    if (!prevRoute || prevRoute === targetPath) {
      uni.navigateBack();
      return;
    }
  }

  uni.redirectTo({
    url: normalizedTarget,
    fail: () => uni.switchTab({ url: "/pages/home/index" }),
  });
}

function getPhoneAuthFailMessage(detail: any): string {
  const errMsg = String(detail?.errMsg || "");
  if (errMsg.includes("deny") || errMsg.includes("cancel")) {
    return "你已取消手机号授权，请重新点击按钮并同意授权。";
  }
  return "请先完成绑定手机号。";
}

async function handleGetPhoneNumber(event: any) {
  const detail = event?.detail || {};
  const code = detail.code;
  if (!code) {
    uni.showToast({ title: getPhoneAuthFailMessage(detail), icon: "none" });
    return;
  }

  loading.value = true;
  try {
    const response = await request({
      url: "/auth/bind-phone",
      method: "POST",
      data: {
        code,
        appId: getCurrentMiniProgramAppId(),
      },
    });

    if (response.data?.status === "NEEDS_LEGACY_MIGRATION") {
      pendingMerge.value = null;
      if (response.data?.token) {
        saveLoginState(response.data);
        uni.showToast({ title: "绑定成功", icon: "success" });
        setTimeout(goAfterBound, 500);
      } else {
        uni.showToast({ title: "绑定失败，请重试", icon: "none" });
      }
      return;
    }

    if (response.data?.status === "NEEDS_CONFIRMATION") {
      pendingMerge.value = response.data;
      uni.showToast({ title: "发现历史资料，请确认", icon: "none" });
      return;
    }

    saveLoginState(response.data);
    uni.showToast({ title: "绑定成功", icon: "success" });
    setTimeout(goAfterBound, 500);
  } catch (error: any) {
    uni.showToast({ title: error?.message || "绑定失败", icon: "none" });
  } finally {
    loading.value = false;
  }
}

async function confirmMerge() {
  if (!pendingMerge.value?.mergeToken) return;

  loading.value = true;
  try {
    const response = await request({
      url: "/auth/confirm-phone-merge",
      method: "POST",
      data: {
        mergeToken: pendingMerge.value.mergeToken,
      },
    });

    saveLoginState(response.data);
    pendingMerge.value = null;
    uni.showToast({ title: "历史资料已同步", icon: "success" });
    setTimeout(goAfterBound, 600);
  } catch (error: any) {
    uni.showToast({ title: error?.message || "同步失败", icon: "none" });
  } finally {
    loading.value = false;
  }
}

function cancelMerge() {
  pendingMerge.value = null;
}
</script>

<style scoped>
.phone-bind-page {
  min-height: 100vh;
  padding: 48rpx 32rpx;
  background: #f0f3e9;
  box-sizing: border-box;
}

.panel {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  padding: 44rpx 36rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.icon-shell {
  width: 96rpx;
  height: 96rpx;
  border-radius: 28rpx;
  background: linear-gradient(160deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #d8bc85;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
  font-weight: 700;
  margin: 0 auto 28rpx;
  box-shadow: 0 10rpx 22rpx rgba(30, 58, 47, 0.2);
}

.title {
  display: block;
  text-align: center;
  color: #26261f;
  font-size: 40rpx;
  font-weight: 700;
  margin-bottom: 18rpx;
}

.desc {
  display: block;
  color: #6b6653;
  font-size: 28rpx;
  line-height: 1.7;
  margin-bottom: 36rpx;
}

.history-card {
  background: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.35);
  border-radius: 12rpx;
  padding: 24rpx;
  margin-bottom: 32rpx;
}

.history-title,
.history-line,
.history-tip {
  display: block;
}

.history-title {
  color: #8a6b33;
  font-weight: 700;
  font-size: 30rpx;
  margin-bottom: 12rpx;
}

.history-line {
  color: #6f5f3a;
  font-size: 26rpx;
  line-height: 1.7;
}

.history-tip {
  color: #8d7547;
  font-size: 24rpx;
  line-height: 1.6;
  margin-top: 12rpx;
}

.primary-btn,
.ghost-btn {
  width: 100%;
  height: 88rpx;
  border-radius: 44rpx;
  font-size: 30rpx;
  margin-top: 20rpx;
}

.primary-btn {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.6);
  color: #f3eddd;
  font-weight: 600;
}

.ghost-btn {
  background: #fbfcf7;
  color: #1e3a2f;
  border: 2rpx solid rgba(176, 141, 79, 0.55);
}
</style>
