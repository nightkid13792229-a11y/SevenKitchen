<template>
  <view class="login-container">
    <!-- Logo区域 -->
    <view class="logo-section">
      <image class="logo" :src="STATIC_LOGO_SRC" mode="aspectFit"></image>
      <text class="app-name">Setar</text>
      <text class="app-cn">赛文的食堂</text>
      <text class="app-slogan">新鲜健康，为爱定制</text>
    </view>

    <!-- 登录 -->
    <view class="login-section">
      <!-- 隐私协议勾选 -->
      <view class="agreement-section">
        <view class="checkbox-wrapper" @tap="toggleAgreement">
          <view :class="['checkbox', { checked: isAgreed }]">
            <text v-if="isAgreed" class="check-icon">✓</text>
          </view>
        </view>
        <text class="agreement-text">
          我已阅读并同意
          <text class="link" @tap.stop="navigateToPrivacy">《隐私政策》</text>
          和
          <text class="link" @tap.stop="navigateToTerms">《用户协议》</text>
        </text>
      </view>

      <view @tap="onLoginBtnAreaTap">
        <button
          class="primary-login-btn"
          :class="{ 'btn-disabled': !isAgreed }"
          @tap="handleWechatLogin"
          :disabled="loading || !isAgreed"
          @agreeprivacyauthorization="handlePrivacyAgree"
        >
          <text v-if="!loading">微信一键登录</text>
          <text v-else>登录中...</text>
        </button>
      </view>

      <!-- 游客模式入口 -->
      <view class="guest-entry" @tap="skipLogin">
        <text class="guest-text">暂不登录，先逛逛</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { onLoad } from "@dcloudio/uni-app";
import { request, setToken, markTokenReady } from "../../utils/api";
import { getCurrentMiniProgramAppId } from "../../utils/account";
import { setPendingLoginRedirect, consumePendingLoginRedirect } from "../../utils/login-intent";
import { trackFunnelEvent } from "../../utils/funnel";
import { trackRageTap, trackTelemetryEvent } from "../../utils/telemetry";

const loading = ref(false);
const isAgreed = ref(false);
const STATIC_LOGO_SRC = "/static/logo.png";
const redirectUrl = ref("");

onLoad((options: any) => {
  redirectUrl.value = options?.redirect ? decodeURIComponent(options.redirect) : "";
  // 检查是否已登录
  const token = uni.getStorageSync("token");
  if (token) {
    goToRedirect();
  }
});

function goToRedirect() {
  // 优先用显式传入的 redirect，同时消费清除本地临时回跳记录（避免短路导致 24 小时残留）
  const pendingRedirect = consumePendingLoginRedirect();
  const target = redirectUrl.value || pendingRedirect;
  if (target) {
    const normalizedTarget = target.startsWith("/") ? target : `/${target}`;
    const tabPages = [
      "/pages/home/index",
      "/pages/staff-workbench/index",
      "/pages/me/index",
    ];
    const matchedTab = tabPages.find((page) =>
      normalizedTarget.startsWith(page),
    );
    if (matchedTab) {
      uni.switchTab({ url: matchedTab });
      return;
    }
    uni.redirectTo({
      url: normalizedTarget,
      fail: () => uni.switchTab({ url: "/pages/home/index" }),
    });
  } else {
    uni.switchTab({ url: "/pages/home/index" });
  }
}

// 切换协议同意状态
const toggleAgreement = () => {
  isAgreed.value = !isAgreed.value;
};

const onLoginBtnAreaTap = () => {
  if (!isAgreed.value && !loading.value) {
    trackTelemetryEvent({
      eventType: "FRICTION",
      eventName: "login_agreement_blocked",
      funnelKey: "auth_address",
      properties: { reason: "agreement_unchecked" },
    });
    trackRageTap("login_disabled_btn", "auth_address");
  }
};

// 跳转到隐私政策页面
const navigateToPrivacy = () => {
  uni.navigateTo({ url: "/pages/privacy/index" });
};

// 跳转到用户协议页面
const navigateToTerms = () => {
  uni.navigateTo({ url: "/pages/terms/index" });
};

// 跳过登录，以游客模式进入首页
// 若本次是从「买成品 / 自己做」引导过来的，把意图记下来，下次登录自动续上
const skipLogin = () => {
  trackTelemetryEvent({
    eventType: "FRICTION",
    eventName: "login_skip_guest",
    funnelKey: "auth_address",
    properties: { hadRedirect: Boolean(redirectUrl.value) },
  });
  if (redirectUrl.value) {
    const normalized = redirectUrl.value.startsWith("/")
      ? redirectUrl.value
      : `/${redirectUrl.value}`;
    const isTabRoot =
      normalized.startsWith("/pages/home/index") ||
      normalized.startsWith("/pages/me/index") ||
      normalized.startsWith("/pages/staff-workbench/index");
    if (!isTabRoot) {
      setPendingLoginRedirect(redirectUrl.value);
    }
  }
  uni.switchTab({ url: "/pages/home/index" });
};

// 处理隐私协议同意回调（空实现，用于触发微信隐私协议弹窗）
const handlePrivacyAgree = () => {
  // 微信小程序框架会自动处理隐私协议
};

const getLoginErrorMessage = (error: any) => {
  const message = error?.message || "";

  if (message.includes("authenticate")) {
    return "登录失败，请稍后重试";
  }

  if (message.includes("request:fail") || message.includes("timeout")) {
    return "无法连接后端服务，请检查 API 地址";
  }

  return message || "登录失败，请重试";
};

// 登录
const handleWechatLogin = async () => {
  loading.value = true;

  try {
    // 1. 获取微信code（使用 Promise 包装以兼容微信小程序）
    const res = await new Promise((resolve, reject) => {
      uni.login({
        provider: "weixin",
        success: (res) => resolve(res),
        fail: (err) => reject(err),
      });
    });

    if (!res?.code) {
      console.error("uni.login 返回数据格式错误:", res);
      throw new Error("获取微信code失败");
    }

    const code = res.code;

    // 2. 调用后端登录接口（不再发送userInfo）
    const response = await request({
      url: "/auth/wechat-login",
      method: "POST",
      data: {
        code,
        appId: getCurrentMiniProgramAppId(),
        userInfo: {}, // 空对象，不再尝试获取用户信息
      },
    });

    console.log("[Login] Backend response:", response);

    if (response.code === 0) {
      const { token, user, userId, isNewUser, role } = response.data;

      console.log("[Login] Extracted data:", {
        token,
        user,
        userId,
        isNewUser,
        role,
      });

      if (!token) {
        throw new Error("后端未返回token");
      }

      // 3. 保存token和用户信息（使用统一的token管理函数）
      setToken(token);
      try {
        uni.setStorageSync("user", user);
        // 2026-10-19：本地草稿等按当前登录用户 ID 隔离；
        // 登录响应顶层有 userId，但此前只存了 user 对象，导致 userId 一直为空。
        if (userId) {
          uni.setStorageSync("userId", userId);
        }
      } catch (storageErr) {
        console.error("[Login] Failed to save user to storage:", storageErr);
        // 继续执行，不阻塞登录流程
      }
      markTokenReady(); // 标记token已就绪
      console.log(
        "[Login] Token and user saved to storage, token marked as ready",
      );

      // 3.5. 设置触发器，让TabBar的轮询监听能够检测到变化
      try {
        uni.setStorageSync("userLoginTrigger", Date.now());
        console.log("[Login] Set userLoginTrigger for TabBar polling");
      } catch (storageErr) {
        console.error("[Login] Failed to set userLoginTrigger:", storageErr);
      }

      // 3.6. 尝试直接刷新TabBar
      setTimeout(() => {
        try {
          const pages = getCurrentPages();
          const currentPage = pages[pages.length - 1];
          if (currentPage && currentPage.$scope) {
            const tabBar = currentPage.$scope.getTabBar();
            if (tabBar && typeof tabBar.refresh === "function") {
              console.log(
                "[Login] Triggering TabBar refresh immediately via scope",
              );
              tabBar.refresh();
            } else {
              console.log(
                "[Login] TabBar not found in scope, relying on polling",
              );
            }
          } else {
            console.log(
              "[Login] Current page scope not available, relying on polling",
            );
          }
        } catch (error) {
          console.log("[Login] Failed to refresh TabBar:", error.message);
        }
      }, 200);

      // 4. 登录完成后的去向
      //
      // 首单路径修剪（2026-09-18）：
      //   · 不再在登录时【强制绑定手机号】。手机号在结算页由 ensurePhoneBound() 按需强制，
      //     那时才真正需要它（订单履约 + 售后），而不是在顾客刚表达购买意愿时就拦一道。
      //   · 不再在登录时【强制完善头像昵称】。头像昵称与下单无关，
      //     改为在「我的」页可选引导，不阻断购买链路。
      const needsProfileSetup =
        !user.avatarUrl ||
        user.avatarUrl === "" ||
        !user.nickname ||
        user.nickname === "" ||
        user.nickname === "微信用户";

      console.log("[Login] Needs profile setup (non-blocking):", needsProfileSetup);

      // 漏斗：登录完成（漏斗第 4 步）
      trackFunnelEvent({
        eventName: "login_done",
        step: "login_done",
        entrySource: redirectUrl.value || "direct",
        properties: {
          isNewUser: Boolean(isNewUser),
          role: role || "CUSTOMER",
          phoneBound: Boolean(user.phone || user.phoneBound),
        },
      });

      if (isNewUser) {
        uni.showToast({
          title: "欢迎加入Setar赛文的食堂！",
          icon: "success",
          duration: 2000,
        });
      } else if (role === "STAFF" || role === "ADMIN") {
        uni.showToast({
          title: "欢迎回来，" + (role === "ADMIN" ? "管理员" : "员工"),
          icon: "success",
          duration: 2000,
        });
      }

      setTimeout(() => {
        goToRedirect();
      }, 500);
    } else {
      throw new Error(response.message || "登录失败");
    }
  } catch (error: any) {
    console.error("登录失败:", error);
    uni.showToast({
      title: getLoginErrorMessage(error),
      icon: "none",
    });
  } finally {
    loading.value = false;
  }
};
</script>

<style scoped>
.login-container {
  min-height: 100vh;
  background: linear-gradient(165deg, #24493a 0%, #1e3a2f 45%, #14291f 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0 40rpx;
}

.logo-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.logo {
  width: 160rpx;
  height: 160rpx;
  border-radius: 28rpx;
  margin-bottom: 32rpx;
  background-color: transparent;
  border: none;
  box-shadow: 0 16rpx 44rpx rgba(8, 20, 14, 0.45);
}

.app-name {
  font-size: 64rpx;
  font-weight: bold;
  color: #f3eddd;
  letter-spacing: 4rpx;
  margin-bottom: 6rpx;
}

.app-cn {
  font-size: 32rpx;
  color: rgba(243, 237, 221, 0.85);
  letter-spacing: 8rpx;
  margin-bottom: 16rpx;
}

.app-slogan {
  font-size: 28rpx;
  color: rgba(243, 237, 221, 0.65);
}

.login-section {
  width: 100%;
  margin-bottom: 80rpx;
}

.agreement-section {
  display: flex;
  align-items: flex-start;
  margin-bottom: 30rpx;
  padding: 0 20rpx;
}

.checkbox-wrapper {
  margin-right: 12rpx;
  padding-top: 4rpx;
}

.checkbox {
  width: 36rpx;
  height: 36rpx;
  border: 2rpx solid rgba(216, 188, 133, 0.7);
  border-radius: 6rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: transparent;
}

.checkbox.checked {
  background-color: #b08d4f;
  border-color: #d8bc85;
}

.check-icon {
  color: #14291f;
  font-size: 24rpx;
  font-weight: bold;
}

.agreement-text {
  flex: 1;
  font-size: 26rpx;
  color: rgba(243, 237, 221, 0.65);
  line-height: 1.5;
}

.link {
  color: #d8bc85;
  text-decoration: underline;
}

.primary-login-btn {
  width: 100%;
  height: 96rpx;
  background: linear-gradient(150deg, #d8bc85 0%, #b08d4f 100%);
  color: #1e3a2f;
  border-radius: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32rpx;
  font-weight: 600;
  border: none;
  box-shadow: 0 12rpx 32rpx rgba(8, 20, 14, 0.35);
}

.primary-login-btn:disabled {
  opacity: 0.7;
}

.btn-disabled {
  opacity: 0.5;
  background: rgba(243, 237, 221, 0.4) !important;
  color: rgba(243, 237, 221, 0.8) !important;
}

/* 游客模式入口 */
.guest-entry {
  margin-top: 32rpx;
  text-align: center;
  padding: 24rpx 0;
}

.guest-text {
  font-size: 28rpx;
  color: rgba(243, 237, 221, 0.65);
  text-decoration: underline;
}
</style>
