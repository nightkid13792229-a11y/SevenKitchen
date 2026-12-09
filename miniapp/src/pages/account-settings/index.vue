<template>
  <view class="settings-page">
    <view v-if="customerTestModeActive" class="test-mode-banner">
      <text class="test-mode-banner__title">当前为普通用户测试模式</text>
      <text class="test-mode-banner__action" @tap="exitCustomerTestMode">
        退出
      </text>
    </view>

    <view
      v-if="loadFailed"
      class="load-error-banner"
      hover-class="row-hover"
      @tap="loadUserInfo"
    >
      <text>资料加载失败，点击重试</text>
    </view>

    <view class="settings-body">
      <!-- 个人资料 -->
      <view class="card">
        <view class="card-heading">个人资料</view>

        <view
          class="setting-row"
          hover-class="row-hover"
          @tap="goToProfileSetup"
        >
          <text class="setting-label">头像与昵称</text>
          <view class="setting-right">
            <image
              class="mini-avatar"
              :src="resolveUserAvatarSrc(userInfo.avatarUrl)"
              mode="aspectFill"
            />
            <text class="setting-value">{{ userInfo.nickname || "未设置" }}</text>
            <text class="arrow">›</text>
          </view>
        </view>

        <view
          class="setting-row"
          hover-class="row-hover"
          @tap="goToPhoneBind"
        >
          <text class="setting-label">手机号</text>
          <view class="setting-right">
            <text
              class="setting-value"
              :class="{ 'setting-value--accent': !maskedPhone }"
            >
              {{ maskedPhone || "去绑定" }}
            </text>
            <text class="arrow">›</text>
          </view>
        </view>
      </view>

      <!-- 协议与关于 -->
      <view class="card">
        <view class="card-heading">协议与关于</view>

        <view class="setting-row" hover-class="row-hover" @tap="goToPrivacy">
          <text class="setting-label">隐私政策</text>
          <view class="setting-right">
            <text class="arrow">›</text>
          </view>
        </view>

        <view class="setting-row" hover-class="row-hover" @tap="goToTerms">
          <text class="setting-label">用户协议</text>
          <view class="setting-right">
            <text class="arrow">›</text>
          </view>
        </view>
      </view>

      <!-- 管理员隐藏入口：连点底部品牌落款 5 次呼出 -->
      <view
        v-if="testIdentityPanelVisible && canUseTestIdentityPanel()"
        class="card test-identity-card"
      >
        <view class="card-heading">测试身份</view>
        <view class="test-identity-body">
          <text class="test-identity-status">
            {{
              customerTestModeActive
                ? "当前为普通用户测试模式"
                : "当前为管理员模式"
            }}
          </text>
          <button
            v-if="!customerTestModeActive"
            class="test-identity-btn"
            :disabled="submitting"
            @tap="enterCustomerTestMode"
          >
            进入普通用户测试模式
          </button>
          <button
            v-else
            class="test-identity-btn secondary"
            :disabled="submitting"
            @tap="exitCustomerTestMode"
          >
            退出普通用户测试模式
          </button>
          <button
            v-if="!customerTestModeActive"
            class="test-identity-btn danger"
            :disabled="submitting"
            @tap="resetCustomerTestModeData"
          >
            重置测试用户数据
          </button>
        </view>
      </view>

      <!-- 退出登录（弱化在二级页，避免主页误触） -->
      <view class="logout-wrap">
        <button
          class="logout-btn"
          hover-class="row-hover"
          @tap="handleLogout"
        >
          退出登录
        </button>
      </view>
    </view>

    <!-- 底部品牌落款（管理员连点 5 次可呼出测试身份面板） -->
    <view class="brand-footer" @tap="handleTestIdentityHiddenTap">
      <text class="brand-footer__text">
        Setar 赛文的食堂 · 为每一只狗狗定制新鲜健康
      </text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import {
  AUTH_EXPIRED_EVENT,
  clearToken,
  getToken,
  request,
} from "../../utils/api";
import { resolveUserAvatarSrc } from "../../utils/user-profile";
import { maskPhoneNumber } from "../../utils/me-orders";
import { storeUnreadMessageCount } from "../../utils/unread-message-badge";
import { refreshCurrentTabBar } from "../../utils/tabbar";
import { useRecipeDesignerEntry } from "../../utils/recipe-designer-entry";
import {
  applyCustomerTestModeSession,
  clearAllCustomerSessionStorage,
  getCustomerTestModeState,
  restoreAdminSessionFromCustomerTestMode,
} from "../../utils/customer-test-mode";

interface AccountUserInfo {
  id: string;
  phone?: string;
  nickname?: string;
  avatarUrl?: string;
  role: string;
}

const userInfo = ref<AccountUserInfo>({
  id: "",
  role: "CUSTOMER",
});
const loadFailed = ref(false);
const submitting = ref(false);
const exitingTestMode = ref(false);
const testIdentityPanelVisible = ref(false);
const customerTestModeActive = ref(false);
const { resetRecipeDesignerEntry } = useRecipeDesignerEntry();

let requestSeq = 0;
let testIdentityTapCount = 0;
let testIdentityTapTimer: ReturnType<typeof setTimeout> | null = null;

const maskedPhone = computed(() => maskPhoneNumber(userInfo.value.phone));

function refreshCustomerTestModeState() {
  customerTestModeActive.value = getCustomerTestModeState().active;
}

function canUseTestIdentityPanel() {
  return userInfo.value.role === "ADMIN" || customerTestModeActive.value;
}

function handleTestIdentityHiddenTap() {
  if (!canUseTestIdentityPanel()) return;

  testIdentityTapCount += 1;
  if (testIdentityTapTimer) {
    clearTimeout(testIdentityTapTimer);
  }
  testIdentityTapTimer = setTimeout(() => {
    testIdentityTapCount = 0;
    testIdentityTapTimer = null;
  }, 1500);

  if (testIdentityTapCount >= 5) {
    testIdentityPanelVisible.value = true;
    testIdentityTapCount = 0;
  }
}

function isAuthError(error: unknown): boolean {
  const message = String((error as { message?: string })?.message || error || "");
  return message.includes("Authentication required") || message.includes("401");
}

function resetLocalState() {
  requestSeq += 1;
  userInfo.value = { id: "", role: "CUSTOMER" };
  loadFailed.value = false;
  testIdentityPanelVisible.value = false;
  customerTestModeActive.value = false;
  testIdentityTapCount = 0;
}

async function loadUserInfo() {
  const token = getToken();
  if (!token) {
    resetLocalState();
    uni.switchTab({ url: "/pages/me/index" });
    return;
  }

  const seq = ++requestSeq;
  loadFailed.value = false;

  try {
    const res = await request({
      url: "/users/me",
      method: "GET",
      suppressErrorToast: true,
    });
    if (seq !== requestSeq) return;
    if (res.code === 0 && res.data) {
      userInfo.value = res.data;
      uni.setStorageSync("user", res.data);
      loadFailed.value = false;
    } else {
      loadFailed.value = true;
    }
  } catch (error) {
    if (seq !== requestSeq) return;
    if (isAuthError(error)) {
      resetLocalState();
      uni.switchTab({ url: "/pages/me/index" });
    } else {
      loadFailed.value = true;
    }
  }
}

function goToProfileSetup() {
  uni.navigateTo({
    url: "/pages/profile-setup/index?redirect=%2Fpages%2Faccount-settings%2Findex",
  });
}

function goToPhoneBind() {
  uni.navigateTo({
    url: "/pages/phone-bind/index?redirect=%2Fpages%2Faccount-settings%2Findex",
  });
}

function goToPrivacy() {
  uni.navigateTo({ url: "/pages/privacy/index" });
}

function goToTerms() {
  uni.navigateTo({ url: "/pages/terms/index" });
}

async function enterCustomerTestMode() {
  if (submitting.value) return;
  submitting.value = true;
  try {
    const res = await request({
      url: "/admin/test-identity/customer-mode",
      method: "POST",
    });
    if (res.code !== 0 || !res.data?.token || !res.data?.user) {
      throw new Error(res.message || "进入测试模式失败");
    }
    applyCustomerTestModeSession({
      token: res.data.token,
      user: res.data.user,
    });
    resetRecipeDesignerEntry();
    uni.showToast({ title: "已进入普通用户测试模式", icon: "success" });
    setTimeout(() => {
      uni.switchTab({ url: "/pages/home/index" });
    }, 500);
  } catch (error: any) {
    uni.showToast({
      title: error?.message || "进入测试模式失败",
      icon: "none",
    });
  } finally {
    submitting.value = false;
  }
}

function exitCustomerTestMode() {
  if (exitingTestMode.value || submitting.value) return;
  exitingTestMode.value = true;
  customerTestModeActive.value = false;

  const restored = restoreAdminSessionFromCustomerTestMode();
  resetRecipeDesignerEntry();
  if (!restored) {
    clearToken();
    clearAllCustomerSessionStorage();
    storeUnreadMessageCount(0);
    resetLocalState();
    refreshCurrentTabBar();
    uni.$emit(AUTH_EXPIRED_EVENT);
    uni.showToast({ title: "请重新登录管理员账号", icon: "none" });
    setTimeout(() => {
      exitingTestMode.value = false;
      uni.navigateTo({ url: "/pages/login/index" });
    }, 500);
    return;
  }
  uni.showToast({ title: "已恢复管理员身份", icon: "success" });
  setTimeout(() => {
    exitingTestMode.value = false;
    uni.switchTab({ url: "/pages/home/index" });
  }, 500);
}

async function resetCustomerTestModeData() {
  uni.showModal({
    title: "重置测试数据",
    content: "只会清理固定普通用户测试号的食谱设计数据，确定继续吗？",
    confirmText: "重置",
    confirmColor: "#d92d20",
    success: async (modalResult) => {
      if (!modalResult.confirm) return;
      submitting.value = true;
      try {
        const res = await request({
          url: "/admin/test-identity/customer-mode/reset",
          method: "POST",
        });
        if (res.code !== 0) {
          throw new Error(res.message || "重置失败");
        }
        uni.showToast({ title: "已重置测试数据", icon: "success" });
      } catch (error: any) {
        uni.showToast({
          title: error?.message || "重置失败",
          icon: "none",
        });
      } finally {
        submitting.value = false;
      }
    },
  });
}

function handleLogout() {
  uni.showModal({
    title: "提示",
    content: "确定要退出登录吗？",
    success: (res) => {
      if (!res.confirm) return;
      clearToken();
      clearAllCustomerSessionStorage();
      resetRecipeDesignerEntry();
      storeUnreadMessageCount(0);
      resetLocalState();
      refreshCurrentTabBar();
      uni.$emit(AUTH_EXPIRED_EVENT);
      uni.showToast({
        title: "已退出登录",
        icon: "success",
      });
      setTimeout(() => {
        uni.switchTab({
          url: "/pages/home/index",
        });
      }, 500);
    },
  });
}

function handleAuthExpired() {
  resetLocalState();
}

onMounted(() => {
  uni.$on(AUTH_EXPIRED_EVENT, handleAuthExpired);
});

onUnmounted(() => {
  uni.$off(AUTH_EXPIRED_EVENT, handleAuthExpired);
  if (testIdentityTapTimer) {
    clearTimeout(testIdentityTapTimer);
    testIdentityTapTimer = null;
  }
});

onShow(() => {
  refreshCustomerTestModeState();
  void loadUserInfo();
});
</script>

<style scoped>
.settings-page {
  min-height: 100vh;
  background: #f0f3e9;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 24rpx 24rpx calc(48rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.settings-body {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.test-mode-banner {
  margin-bottom: 24rpx;
  padding: 22rpx 24rpx;
  border-radius: 16rpx;
  background: #f8e8e2;
  border: 1rpx solid rgba(180, 85, 63, 0.35);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.test-mode-banner__title {
  color: #a04a35;
  font-size: 28rpx;
  font-weight: 700;
}

.test-mode-banner__action {
  flex-shrink: 0;
  color: #b4553f;
  font-size: 26rpx;
  font-weight: 700;
}

.load-error-banner {
  margin-bottom: 24rpx;
  padding: 18rpx 24rpx;
  border-radius: 16rpx;
  background: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.4);
  color: #8a6b33;
  font-size: 24rpx;
  line-height: 1.5;
}

.card {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  overflow: hidden;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.card-heading {
  padding: 26rpx 32rpx 12rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #968f6d;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 32rpx;
  border-top: 1rpx solid #ecefe0;
}

.card-heading + .setting-row {
  border-top: none;
}

.row-hover {
  background: #f2f5e8;
}

.setting-label {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 500;
  flex-shrink: 0;
}

.setting-right {
  display: flex;
  align-items: center;
  gap: 14rpx;
  max-width: 65%;
}

.mini-avatar {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #24493a;
  border: 2rpx solid #d8c9a8;
  flex-shrink: 0;
}

.setting-value {
  font-size: 26rpx;
  color: #6b6653;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.setting-value--accent {
  color: #b08d4f;
  font-weight: 600;
}

.arrow {
  font-size: 32rpx;
  color: #b08d4f;
  line-height: 1;
  flex-shrink: 0;
}

.test-identity-body {
  padding: 12rpx 32rpx 32rpx;
}

.test-identity-status {
  display: block;
  margin-bottom: 20rpx;
  color: #6b6653;
  font-size: 26rpx;
}

.test-identity-btn {
  width: 100%;
  height: 76rpx;
  line-height: 76rpx;
  margin-top: 16rpx;
  border-radius: 16rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
  font-size: 28rpx;
  font-weight: 700;
}

.test-identity-btn::after,
.logout-btn::after {
  border: none;
}

.test-identity-btn.secondary {
  background: #6b6653;
  border: 1rpx solid #dde3cd;
}

.test-identity-btn.danger {
  background: #fbfcf7;
  color: #b4553f;
  border: 1rpx solid rgba(180, 85, 63, 0.4);
}

.logout-wrap {
  padding-top: 16rpx;
}

.logout-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  background: #fbfcf7;
  color: #b4553f;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  font-size: 28rpx;
  font-weight: 500;
}

.brand-footer {
  padding: 56rpx 24rpx 16rpx;
  text-align: center;
}

.brand-footer__text {
  font-size: 22rpx;
  color: #968f6d;
  letter-spacing: 1rpx;
}
</style>
