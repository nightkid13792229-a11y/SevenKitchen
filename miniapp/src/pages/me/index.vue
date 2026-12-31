<template>
  <view class="me-container">
    <!-- 未登录状态 -->
    <view v-if="!isLoggedIn" class="guest-page">
      <view class="guest-hero">
        <image
          class="guest-avatar"
          src="/static/user-avatar-default.png"
          mode="aspectFill"
        />
        <text class="guest-title">欢迎来到Setar赛文的食堂</text>
        <text class="guest-subtitle">
          登录后同步你家毛孩子的档案、食谱与订单进度
        </text>
        <button
          class="guest-login-btn"
          hover-class="tap-hover"
          @tap="goToLogin"
        >
          立即登录
        </button>
      </view>

      <view class="page-cards page-cards--overlap">
        <view class="card benefits-card">
          <view class="card-header">
            <view class="card-heading">
              <view class="section-accent" />
              <text class="card-title">登录后可立即使用</text>
            </view>
          </view>

          <view class="benefit-list">
            <view class="benefit-row">
              <view class="benefit-icon-shell">
                <image
                  class="benefit-icon"
                  src="/static/me-icons/paw.png"
                  mode="aspectFit"
                />
              </view>
              <view class="benefit-copy">
                <text class="benefit-name">专属狗狗档案与精准饭量</text>
                <text class="benefit-desc">
                  按体重与年龄自动算出每日食量与参考价格
                </text>
              </view>
            </view>

            <view class="benefit-row">
              <view class="benefit-icon-shell">
                <image
                  class="benefit-icon"
                  src="/static/me-icons/order-truck.png"
                  mode="aspectFit"
                />
              </view>
              <view class="benefit-copy">
                <text class="benefit-name">实时查看鲜食、补剂与定制进度</text>
                <text class="benefit-desc">
                  冷链物流与定制食谱交付节点及时提醒
                </text>
              </view>
            </view>

            <view class="benefit-row">
              <view class="benefit-icon-shell">
                <image
                  class="benefit-icon"
                  src="/static/me-icons/menu-heart.png"
                  mode="aspectFit"
                />
              </view>
              <view class="benefit-copy">
                <text class="benefit-name">收藏与复用专属食谱制作单</text>
                <text class="benefit-desc">
                  自己做或复购成品，一键调出上次配方
                </text>
              </view>
            </view>
          </view>
        </view>

        <view class="card menu-card">
          <view
            class="menu-row"
            hover-class="row-hover"
            @tap="goToFreshCart"
          >
            <view class="menu-left">
              <view class="menu-icon-shell">
                <image
                  class="menu-icon"
                  src="/static/me-icons/menu-cart.png"
                  mode="aspectFit"
                />
              </view>
              <text class="menu-label">鲜食购物车</text>
            </view>
            <view class="menu-right">
              <text class="menu-meta" :class="{ 'menu-meta--accent': freshCartCount > 0 }">
                {{ freshCartCount > 0 ? `${freshCartCount}道食谱` : '去选菜' }}
              </text>
              <text class="arrow">›</text>
            </view>
          </view>

          <view
            class="menu-row"
            hover-class="row-hover"
            @tap="handleContactService"
          >
            <view class="menu-left">
              <view class="menu-icon-shell">
                <image
                  class="menu-icon"
                  src="/static/me-icons/menu-chat.png"
                  mode="aspectFit"
                />
              </view>
              <text class="menu-label">客服</text>
            </view>
            <view class="menu-right">
              <text class="menu-meta menu-meta--accent">售前咨询</text>
              <text class="arrow">›</text>
            </view>
          </view>

          <view
            class="menu-row"
            hover-class="row-hover"
            @tap="handleOpenLegalSheet"
          >
            <view class="menu-left">
              <view class="menu-icon-shell">
                <image
                  class="menu-icon"
                  src="/static/me-icons/menu-sheet.png"
                  mode="aspectFit"
                />
              </view>
              <text class="menu-label">隐私政策与用户协议</text>
            </view>
            <view class="menu-right">
              <text class="arrow">›</text>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 已登录状态 -->
    <view v-else class="logged-in">
      <!-- 顶部深墨绿紧凑个人名片 -->
      <view class="hero-header">
        <view v-if="customerTestModeActive" class="customer-test-banner">
          <text class="customer-test-title">当前为普通用户测试模式</text>
          <text
            class="customer-test-action"
            hover-class="tap-hover"
            @tap="exitCustomerTestMode"
          >
            退出
          </text>
        </view>

        <!-- 首次加载骨架（不盖全屏黑罩） -->
        <view v-if="isInitialLoading" class="hero-skeleton">
          <view class="skel-avatar" />
          <view class="skel-lines">
            <view class="skel-line skel-line--md" />
            <view class="skel-line skel-line--sm" />
          </view>
        </view>

        <view v-else class="hero-profile-row">
          <image
            class="user-avatar"
            :src="resolveUserAvatarSrc(userInfo.avatarUrl)"
            mode="aspectFill"
            @tap="goToAccountSettings"
          />

          <view class="hero-identity">
            <view
              class="nickname-row"
              hover-class="tap-hover"
              @tap="goToAccountSettings"
            >
              <text class="user-nickname">{{ userInfo.nickname || "用户" }}</text>
              <text class="nickname-arrow">›</text>
            </view>

            <text v-if="maskedPhone" class="user-phone">{{ maskedPhone }}</text>
            <view
              v-else
              class="phone-bind-pill"
              hover-class="tap-hover"
              @tap="goToPhoneBind"
            >
              <text class="phone-bind-pill__text">
                绑定手机号，同步历史订单与物流通知 ›
              </text>
            </view>
          </view>

          <view class="hero-actions">
            <view
              class="hero-icon-btn"
              hover-class="tap-hover"
              @tap="goToMessages"
            >
              <image
                class="hero-icon"
                src="/static/me-icons/bell.png"
                mode="aspectFit"
              />
              <text v-if="unreadMessageCount > 0" class="hero-bell-badge">
                {{ unreadMessageCount > 99 ? "99+" : unreadMessageCount }}
              </text>
            </view>

            <view
              class="hero-icon-btn"
              hover-class="tap-hover"
              @tap="goToAccountSettings"
            >
              <image
                class="hero-icon"
                src="/static/me-icons/settings.png"
                mode="aspectFit"
              />
            </view>
          </view>
        </view>
      </view>

      <view class="page-cards page-cards--overlap">
        <view
          v-if="profileLoadFailed"
          class="profile-refresh-error"
          hover-class="row-hover"
          @tap="retryLoadUserInfo"
        >
          <text>资料加载失败，点击重试</text>
        </view>

        <!-- 首次加载卡片骨架 -->
        <template v-if="isInitialLoading">
          <view class="card skel-card">
            <view class="skel-bar skel-bar--title" />
            <view class="skel-bar skel-bar--tabs" />
            <view class="skel-grid">
              <view class="skel-box" />
              <view class="skel-box" />
              <view class="skel-box" />
              <view class="skel-box" />
              <view class="skel-box" />
            </view>
          </view>
          <view class="card skel-card">
            <view class="skel-bar skel-bar--title" />
            <view class="skel-dog-row">
              <view class="skel-pill" />
              <view class="skel-pill" />
            </view>
          </view>
        </template>

        <template v-else>
          <!-- 1. 我的订单（三类订单动态适配 + 活跃进度直达） -->
          <view class="card orders-card">
            <view class="card-header">
              <view class="card-heading">
                <view class="section-accent" />
                <text class="card-title">我的订单</text>
              </view>
              <view
                class="card-link"
                hover-class="tap-hover"
                @tap="goToOrders('ALL', selectedOrderType)"
              >
                <text class="card-link__text">{{ orderAllLinkText }}</text>
                <text class="arrow">›</text>
              </view>
            </view>

            <!-- 轻量品类切换（全部 / 鲜食 / 补剂 / 定制） -->
            <view class="order-type-tabs">
              <view
                v-for="tab in orderTypeTabs"
                :key="tab.value"
                class="order-type-tab"
                :class="{
                  'order-type-tab--active': selectedOrderType === tab.value,
                }"
                @tap="selectOrderType(tab.value)"
              >
                <text class="order-type-tab__label">{{ tab.label }}</text>
                <view
                  v-if="tab.value !== 'ALL' && hasActiveTypeDot(tab.value)"
                  class="order-type-tab__dot"
                />
              </view>
            </view>

            <text
              v-if="orderSummaryError"
              class="orders-summary-error"
              @tap="loadOrderSummary"
            >
              订单数量加载失败，点击重试
            </text>

            <!-- 5 个快捷状态（随品类动态换词与图示；已完成不挂红点） -->
            <view class="order-shortcuts">
              <view
                v-for="item in activeOrderShortcuts"
                :key="item.status"
                class="order-shortcut"
                hover-class="tap-hover"
                @tap="goToOrders(item.status, selectedOrderType)"
              >
                <view class="shortcut-icon-shell">
                  <image
                    class="shortcut-icon"
                    :src="item.icon"
                    mode="aspectFit"
                  />
                  <text v-if="item.showBadge" class="shortcut-badge">
                    {{ item.count > 99 ? "99+" : item.count }}
                  </text>
                </view>
                <text class="shortcut-label">{{ item.label }}</text>
              </view>
            </view>

            <!-- 活跃订单最新进度直达条（无进行中订单时自动隐藏） -->
            <view
              v-if="activeSpotlight"
              class="spotlight-bar"
              hover-class="row-hover"
              @tap="openSpotlightOrder"
            >
              <view class="spotlight-left">
                <text
                  class="spotlight-tag"
                  :class="`spotlight-tag--${activeSpotlight.orderType}`"
                >
                  {{ activeSpotlight.tag }}
                </text>
                <text class="spotlight-text">{{ activeSpotlight.text }}</text>
              </view>
              <text class="spotlight-action">
                {{ activeSpotlight.actionLabel }} ›
              </text>
            </view>
          </view>

          <!-- 2. 我的毛孩子 -->
          <view class="card dogs-card">
            <view class="card-header">
              <view class="card-heading">
                <view class="section-accent" />
                <text class="card-title">我的毛孩子</text>
                <text v-if="displayDogCount > 0" class="dogs-count">
                  {{ displayDogCount }}只
                </text>
              </view>
              <view
                class="card-link"
                hover-class="tap-hover"
                @tap="goToDogList"
              >
                <text class="card-link__text">管理档案</text>
                <text class="arrow">›</text>
              </view>
            </view>

            <scroll-view
              v-if="dogs.length > 0"
              scroll-x
              class="dog-scroll"
              :show-scrollbar="false"
            >
              <view class="dog-scroll-inner">
                <view
                  v-for="dog in dogs"
                  :key="dog.id"
                  class="dog-chip"
                  hover-class="tap-hover"
                  @tap="goToDogDetail(dog.id)"
                >
                  <image
                    class="dog-chip__avatar"
                    :src="resolveDogAvatarSrc(dog.avatarUrl)"
                    mode="aspectFill"
                  />
                  <view class="dog-chip__copy">
                    <text class="dog-chip__name">{{ dog.name }}</text>
                    <text v-if="getDogMeta(dog)" class="dog-chip__meta">
                      {{ getDogMeta(dog) }}
                    </text>
                  </view>
                </view>

                <view
                  class="dog-chip dog-chip--add"
                  hover-class="tap-hover"
                  @tap="goToDogCreate"
                >
                  <text class="dog-chip__plus">＋</text>
                  <text class="dog-chip__add-text">添加狗狗</text>
                </view>
              </view>
            </scroll-view>

            <view
              v-else-if="displayDogCount > 0"
              class="empty-dog-card"
              hover-class="row-hover"
              @tap="goToDogList"
            >
              <view class="empty-dog-left">
                <view class="empty-dog-icon-shell">
                  <image
                    class="empty-dog-icon"
                    src="/static/me-icons/paw.png"
                    mode="aspectFit"
                  />
                </view>
                <view class="empty-dog-copy">
                  <text class="empty-dog-title">
                    查看 {{ displayDogCount }} 只狗狗的档案
                  </text>
                  <text class="empty-dog-desc">点击进入爱犬信息与健康记录</text>
                </view>
              </view>
              <text class="empty-dog-btn">去查看</text>
            </view>

            <view
              v-else
              class="empty-dog-card"
              hover-class="row-hover"
              @tap="goToDogCreate"
            >
              <view class="empty-dog-left">
                <view class="empty-dog-icon-shell">
                  <image
                    class="empty-dog-icon"
                    src="/static/me-icons/paw.png"
                    mode="aspectFit"
                  />
                </view>
                <view class="empty-dog-copy">
                  <text class="empty-dog-title">还没有狗狗档案</text>
                  <text class="empty-dog-desc">
                    建档后一键算出每日饭量与专属报价
                  </text>
                </view>
              </view>
              <text class="empty-dog-btn">去建档</text>
            </view>
          </view>

          <!-- 3. 我的食谱与常用 -->
          <view class="card menu-card">
            <view class="menu-group-header">
              <view class="section-accent" />
              <text class="menu-group-title">我的食谱与常用</text>
            </view>

            <view
              class="menu-row"
              hover-class="row-hover"
              @tap="goToFreshCart"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-cart.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">鲜食购物车</text>
              </view>
              <view class="menu-right">
                <text class="menu-meta" :class="{ 'menu-meta--accent': freshCartCount > 0 }">
                  {{ freshCartCount > 0 ? `${freshCartCount}道食谱` : '去选菜' }}
                </text>
                <text class="arrow">›</text>
              </view>
            </view>

            <view
              class="menu-row"
              hover-class="row-hover"
              @tap="goToDiySheetList"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-sheet.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">我的制作单</text>
              </view>
              <view class="menu-right">
                <text class="menu-meta">{{ userInfo.diySheetCount || 0 }}张</text>
                <text class="arrow">›</text>
              </view>
            </view>

            <view
              class="menu-row"
              hover-class="row-hover"
              @tap="goToFavoriteRecipes"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-heart.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">收藏的食谱</text>
              </view>
              <view class="menu-right">
                <text class="menu-meta">
                  {{ userInfo.favoriteRecipeCount || 0 }}个
                </text>
                <text class="arrow">›</text>
              </view>
            </view>

            <view
              class="menu-row"
              hover-class="row-hover"
              @tap="goToAddressList"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-pin.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">收货地址</text>
              </view>
              <view class="menu-right">
                <text class="menu-meta">{{ userInfo.addressCount || 0 }}个</text>
                <text class="arrow">›</text>
              </view>
            </view>

            <!-- W2：只给已经用食谱设计器设计过食谱的用户看 -->
            <view
              v-if="shouldShowRecipeDesignerEntry"
              class="menu-row"
              hover-class="row-hover"
              @tap="goToRecipeDesigner"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-designer.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">食谱设计</text>
              </view>
              <view class="menu-right">
                <text class="arrow">›</text>
              </view>
            </view>
          </view>

          <!-- 4. 帮助与服务 -->
          <view class="card menu-card">
            <view class="menu-group-header">
              <view class="section-accent" />
              <text class="menu-group-title">帮助与服务</text>
            </view>

            <view
              class="menu-row"
              hover-class="row-hover"
              @tap="handleContactService"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-chat.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">客服</text>
              </view>
              <view class="menu-right">
                <text class="menu-meta menu-meta--accent">在线咨询</text>
                <text class="arrow">›</text>
              </view>
            </view>

            <view
              class="menu-row"
              hover-class="row-hover"
              @tap="goToMessages"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-msg.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">消息中心</text>
              </view>
              <view class="menu-right">
                <text v-if="unreadMessageCount > 0" class="menu-badge">
                  {{ unreadMessageCount > 99 ? "99+" : unreadMessageCount }}
                </text>
                <text v-else class="menu-meta">暂无未读</text>
                <text class="arrow">›</text>
              </view>
            </view>

            <view
              class="menu-row"
              hover-class="row-hover"
              @tap="goToFeedback"
            >
              <view class="menu-left">
                <view class="menu-icon-shell">
                  <image
                    class="menu-icon"
                    src="/static/me-icons/menu-feedback.png"
                    mode="aspectFit"
                  />
                </view>
                <text class="menu-label">建议反馈</text>
              </view>
              <view class="menu-right">
                <text class="arrow">›</text>
              </view>
            </view>
          </view>
        </template>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { onPullDownRefresh, onShow } from "@dcloudio/uni-app";
import {
  AUTH_EXPIRED_EVENT,
  clearToken,
  getToken,
  request,
} from "../../utils/api";
import { resolveUserAvatarSrc } from "../../utils/user-profile";
import { refreshCurrentTabBar } from '../../utils/tabbar';
import { getFreshCartCount } from '../../utils/fresh-cart';
import { fetchUnreadMessageCount } from "@/api/messages";
import { storeUnreadMessageCount } from "@/utils/unread-message-badge";
import { navigateToDogCreate } from "../../utils/dog-profile-entry";
import { resolveDogProfileEntryRoute } from "../../utils/dog-profile-form";
import { resolveDogAvatarSrc } from "../../utils/dog-avatar";
import { useRecipeDesignerEntry } from "../../utils/recipe-designer-entry";
import {
  clearAllCustomerSessionStorage,
  getCustomerTestModeState,
  restoreAdminSessionFromCustomerTestMode,
} from "../../utils/customer-test-mode";
import {
  defaultCustomerServiceConfig,
  getCustomerServiceConfig,
  openCustomerServiceChat,
  type CustomerServiceConfig,
} from "../../utils/customer-service";
import { trackTelemetryEvent } from "../../utils/telemetry";
import {
  ME_ORDER_TYPE_TABS,
  buildOrdersListUrl,
  createEmptyOrderSummary,
  formatDogMetaShort,
  getOrderAllLinkText,
  getOrderShortcutsForType,
  getSpotlightForType,
  hasActiveOrdersForType,
  maskPhoneNumber,
  normalizeOrderSummary,
  resolveSpotlightUrl,
  type MeOrderStatusKey,
  type MeOrderSummaryData,
  type MeOrderType,
} from "../../utils/me-orders";

interface UserInfo {
  id: string;
  phone?: string;
  nickname?: string;
  avatarUrl?: string;
  role: string;
  dogCount: number;
  orderCount: number;
  supplementOrderCount?: number;
  addressCount: number;
  diySheetCount: number;
  favoriteRecipeCount: number;
}

interface MeDogCard {
  id: string;
  name: string;
  avatarUrl?: string | null;
  currentWeightKg?: number | null;
  birthday?: string | null;
}

const isLoggedIn = ref(Boolean(getToken()));
const isInitialLoading = ref(false);
const profileLoadFailed = ref(false);
const orderSummary = ref<MeOrderSummaryData>(createEmptyOrderSummary());
const orderSummaryLoaded = ref(false);
const orderSummaryError = ref(false);
const selectedOrderType = ref<MeOrderType>("ALL");
const dogs = ref<MeDogCard[]>([]);
const unreadMessageCount = ref(0);
const customerTestModeActive = ref(false);
const exitingTestMode = ref(false);
const customerServiceConfig = ref<CustomerServiceConfig>({
  ...defaultCustomerServiceConfig,
});

let profileRequestSeq = 0;
let summaryRequestSeq = 0;
let dogsRequestSeq = 0;
let lastLoadedToken = "";

const userInfo = ref<UserInfo>({
  id: "",
  role: "CUSTOMER",
  dogCount: 0,
  orderCount: 0,
  supplementOrderCount: 0,
  addressCount: 0,
  diySheetCount: 0,
  favoriteRecipeCount: 0,
});

const orderTypeTabs = ME_ORDER_TYPE_TABS;

const maskedPhone = computed(() => maskPhoneNumber(userInfo.value.phone));

const fallbackTotalOrderCount = computed(
  () =>
    (userInfo.value.orderCount || 0) +
    (userInfo.value.supplementOrderCount || 0),
);

const orderAllLinkText = computed(() =>
  getOrderAllLinkText(
    selectedOrderType.value,
    orderSummary.value,
    fallbackTotalOrderCount.value,
    orderSummaryLoaded.value,
  ),
);

const activeOrderShortcuts = computed(() =>
  getOrderShortcutsForType(selectedOrderType.value, orderSummary.value),
);

const activeSpotlight = computed(() =>
  getSpotlightForType(selectedOrderType.value, orderSummary.value),
);

const displayDogCount = computed(() =>
  dogs.value.length > 0 ? dogs.value.length : userInfo.value.dogCount || 0,
);

function hasActiveTypeDot(orderType: MeOrderType): boolean {
  return hasActiveOrdersForType(orderType, orderSummary.value);
}

function selectOrderType(orderType: MeOrderType) {
  selectedOrderType.value = orderType;
}

function getDogMeta(dog: MeDogCard): string {
  return formatDogMetaShort(dog);
}

function refreshCustomerTestModeState() {
  customerTestModeActive.value = getCustomerTestModeState().active;
}

function isAuthError(error: unknown): boolean {
  const message = String((error as { message?: string })?.message || error || "");
  return message.includes("Authentication required") || message.includes("401");
}

async function loadUserInfo() {
  const seq = ++profileRequestSeq;
  const isInitialLoad = !userInfo.value.id;
  if (isInitialLoad) {
    isInitialLoading.value = true;
  }
  profileLoadFailed.value = false;

  try {
    const res = await request({
      url: "/users/me",
      method: "GET",
      suppressErrorToast: true,
    });

    if (seq !== profileRequestSeq) return;

    if (res.code === 0 && res.data) {
      userInfo.value = res.data;
      isLoggedIn.value = true;
      profileLoadFailed.value = false;
    } else {
      profileLoadFailed.value = true;
    }
  } catch (error) {
    if (seq !== profileRequestSeq) return;
    if (isAuthError(error)) {
      clearUserSessionState();
    } else {
      console.error("加载用户信息失败:", error);
      profileLoadFailed.value = true;
    }
  } finally {
    if (seq === profileRequestSeq && isInitialLoad) {
      isInitialLoading.value = false;
    }
  }
}

async function loadOrderSummary() {
  const seq = ++summaryRequestSeq;
  orderSummaryError.value = false;

  try {
    const res = await request({
      url: "/orders/summary",
      method: "GET",
      quiet: true,
      suppressErrorToast: true,
    } as any);

    if (seq !== summaryRequestSeq) return;
    if (res.code !== 0 || !res.data) {
      orderSummaryError.value = true;
      return;
    }

    orderSummary.value = normalizeOrderSummary(res.data);
    orderSummaryLoaded.value = true;
    orderSummaryError.value = false;
  } catch (error) {
    if (seq !== summaryRequestSeq) return;
    console.warn("[Me Page] Load order summary failed:", error);
    orderSummaryError.value = true;
  }
}

async function loadDogs() {
  const seq = ++dogsRequestSeq;
  try {
    const res = await request({
      url: "/dogs",
      method: "GET",
      quiet: true,
      suppressErrorToast: true,
    } as any);
    if (seq !== dogsRequestSeq) return;
    if (res.code === 0 && Array.isArray(res.data)) {
      dogs.value = res.data;
    }
  } catch (error) {
    if (seq !== dogsRequestSeq) return;
    if (isAuthError(error)) {
      clearUserSessionState();
    } else {
      console.warn("[Me Page] Load dogs failed:", error);
    }
  }
}

async function refreshUnreadMessages() {
  if (!getToken()) {
    unreadMessageCount.value = storeUnreadMessageCount(0);
    refreshCurrentTabBar();
    return;
  }
  unreadMessageCount.value = storeUnreadMessageCount(
    await fetchUnreadMessageCount(),
  );
  refreshCurrentTabBar();
}

function resetAccountScopedData() {
  profileRequestSeq += 1;
  summaryRequestSeq += 1;
  dogsRequestSeq += 1;

  profileLoadFailed.value = false;
  userInfo.value = {
    id: "",
    role: "CUSTOMER",
    dogCount: 0,
    orderCount: 0,
    supplementOrderCount: 0,
    addressCount: 0,
    diySheetCount: 0,
    favoriteRecipeCount: 0,
  };
  orderSummary.value = createEmptyOrderSummary();
  orderSummaryLoaded.value = false;
  orderSummaryError.value = false;
  selectedOrderType.value = "ALL";
  dogs.value = [];
}

function clearUserSessionState() {
  lastLoadedToken = "";
  resetAccountScopedData();

  isLoggedIn.value = false;
  isInitialLoading.value = false;
  unreadMessageCount.value = storeUnreadMessageCount(0);
  customerTestModeActive.value = false;
  exitingTestMode.value = false;

  resetRecipeDesignerEntry();
  refreshCurrentTabBar();
}

function retryLoadUserInfo() {
  profileLoadFailed.value = false;
  void loadUserInfo();
}

function goToLogin() {
  uni.navigateTo({
    url: "/pages/login/index?redirect=%2Fpages%2Fme%2Findex",
  });
}

function goToAccountSettings() {
  uni.navigateTo({
    url: "/pages/account-settings/index",
  });
}

function goToPhoneBind() {
  uni.navigateTo({
    url: "/pages/phone-bind/index?redirect=%2Fpages%2Fme%2Findex",
  });
}

function goToOrders(
  status: MeOrderStatusKey | "ALL" = "ALL",
  orderType: MeOrderType = selectedOrderType.value,
) {
  trackTelemetryEvent({
    eventType: "FUNNEL_STEP",
    eventName: "me_section_tap",
    funnelKey: "me_fulfillment",
    properties: { target: "orders", status, orderType },
  });
  uni.navigateTo({
    url: buildOrdersListUrl(status, orderType),
  });
}

function openSpotlightOrder() {
  if (!activeSpotlight.value) return;
  uni.navigateTo({
    url: resolveSpotlightUrl(activeSpotlight.value),
  });
}

function goToDogList() {
  uni.navigateTo({
    url: "/pages/dog-profile-list/index",
  });
}

function goToDogDetail(dogId: string) {
  uni.navigateTo({
    url: resolveDogProfileEntryRoute(dogId),
  });
}

function goToDogCreate() {
  navigateToDogCreate({ source: "my_page" });
}

function goToMessages() {
  uni.navigateTo({ url: "/pages/messages/index" });
}

function goToAddressList() {
  uni.navigateTo({
    url: "/pages/address-list/index",
  });
}

function goToDiySheetList() {
  trackTelemetryEvent({
    eventType: "FUNNEL_STEP",
    eventName: "me_section_tap",
    funnelKey: "me_fulfillment",
    properties: { target: "diy_sheets" },
  });
  uni.navigateTo({
    url: "/pages/diy-sheet-list/index",
  });
}

const freshCartCount = ref(0);

function goToFreshCart() {
  trackTelemetryEvent({
    eventType: "FUNNEL_STEP",
    eventName: "me_section_tap",
    funnelKey: "me_fulfillment",
    properties: { target: "fresh_cart" },
  });
  uni.navigateTo({
    url: '/pages/fresh-cart/index',
  });
}

function goToFavoriteRecipes() {
  trackTelemetryEvent({
    eventType: "FUNNEL_STEP",
    eventName: "me_section_tap",
    funnelKey: "me_fulfillment",
    properties: { target: "favorites" },
  });
  uni.navigateTo({
    url: "/pages/favorite-recipes/index",
  });
}

function goToRecipeDesigner() {
  uni.navigateTo({
    url: "/pages/recipe-designer/list",
  });
}

function goToFeedback() {
  trackTelemetryEvent({
    eventType: "FUNNEL_STEP",
    eventName: "me_section_tap",
    funnelKey: "me_fulfillment",
    properties: { target: "feedback" },
  });
  uni.navigateTo({
    url: "/pages/feedback-list/index",
  });
}

async function handleContactService() {
  const cfg = await getCustomerServiceConfig();
  customerServiceConfig.value = cfg;
  const nickname = String(userInfo.value?.nickname || "").trim();
  const title = isLoggedIn.value
    ? nickname
      ? `【在线咨询】顾客：${nickname}`
      : "【在线咨询】Setar赛文的食堂"
    : "【售前咨询】Setar赛文的食堂";
  openCustomerServiceChat(cfg, {
    sourceType: "GENERAL",
    title,
    path: "/pages/me/index",
    staffTarget: "pages/staff-customer-service/customers",
  });
}

function handleOpenLegalSheet() {
  uni.showActionSheet({
    itemList: ["《隐私政策》", "《用户协议》"],
    success: (res) => {
      if (res.tapIndex === 0) {
        uni.navigateTo({ url: "/pages/privacy/index" });
      } else if (res.tapIndex === 1) {
        uni.navigateTo({ url: "/pages/terms/index" });
      }
    },
  });
}

function exitCustomerTestMode() {
  if (exitingTestMode.value) return;
  exitingTestMode.value = true;
  customerTestModeActive.value = false;

  const restored = restoreAdminSessionFromCustomerTestMode();
  resetRecipeDesignerEntry();
  if (!restored) {
    clearToken();
    clearAllCustomerSessionStorage();
    clearUserSessionState();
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

const {
  shouldShowRecipeDesignerEntry,
  loadRecipeDesignerEntry,
  resetRecipeDesignerEntry,
} = useRecipeDesignerEntry();

function handleAuthExpired() {
  clearUserSessionState();
}

onMounted(() => {
  uni.$on(AUTH_EXPIRED_EVENT, handleAuthExpired);
  void getCustomerServiceConfig().then((cfg) => {
    customerServiceConfig.value = cfg;
  });
});

onUnmounted(() => {
  uni.$off(AUTH_EXPIRED_EVENT, handleAuthExpired);
});

onShow(() => {
  freshCartCount.value = getFreshCartCount();
  refreshCurrentTabBar();
  refreshCustomerTestModeState();
  void refreshUnreadMessages();

  const token = getToken();
  if (!token) {
    clearUserSessionState();
    return;
  }

  const tokenChanged = Boolean(lastLoadedToken && lastLoadedToken !== token);
  lastLoadedToken = token;
  if (tokenChanged) {
    resetAccountScopedData();
    resetRecipeDesignerEntry();
  }

  isLoggedIn.value = true;
  void loadRecipeDesignerEntry();
  void loadUserInfo();
  void loadOrderSummary();
  void loadDogs();
});

onPullDownRefresh(async () => {
  try {
    refreshCustomerTestModeState();
    const token = getToken();
    if (!token) {
      clearUserSessionState();
      return;
    }
    const tokenChanged = Boolean(lastLoadedToken && lastLoadedToken !== token);
    lastLoadedToken = token;
    if (tokenChanged) {
      resetAccountScopedData();
      resetRecipeDesignerEntry();
    }
    await Promise.all([
      loadUserInfo(),
      loadOrderSummary(),
      loadDogs(),
      refreshUnreadMessages(),
      loadRecipeDesignerEntry(true),
    ]);
  } finally {
    uni.stopPullDownRefresh();
  }
});
</script>

<style scoped>
.me-container {
  min-height: 100vh;
  background: #f0f3e9;
  padding-bottom: calc(140rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.tap-hover {
  opacity: 0.78;
}

.row-hover {
  background: #f2f5e8;
}

/* ===== 顶部深墨绿品牌区 ===== */
.hero-header,
.guest-hero {
  background: linear-gradient(160deg, #2b5040 0%, #1e3a2f 70%, #183026 100%);
  border-radius: 0 0 44rpx 44rpx;
  box-shadow: 0 14rpx 36rpx rgba(20, 41, 31, 0.2);
}

.hero-header {
  padding: 16rpx 32rpx 64rpx;
}

.guest-hero {
  padding: 32rpx 40rpx 76rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.guest-avatar {
  width: 128rpx;
  height: 128rpx;
  border-radius: 50%;
  border: 3rpx solid rgba(216, 188, 133, 0.75);
  background: #24493a;
  box-shadow: 0 10rpx 24rpx rgba(12, 26, 20, 0.28);
}

.guest-title {
  margin-top: 24rpx;
  font-size: 36rpx;
  font-weight: 700;
  color: #f3eddd;
}

.guest-subtitle {
  margin-top: 10rpx;
  font-size: 24rpx;
  color: rgba(243, 237, 221, 0.74);
  line-height: 1.5;
}

.guest-login-btn {
  margin-top: 32rpx;
  width: 460rpx;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  background: linear-gradient(90deg, #e2c894 0%, #c6a25e 100%);
  color: #1e3a2f;
  font-size: 30rpx;
  font-weight: 700;
  box-shadow: 0 10rpx 24rpx rgba(12, 26, 20, 0.24);
}

.guest-login-btn::after {
  border: none;
}

/* ===== 顶部已登录横向紧凑名片 ===== */
.customer-test-banner {
  margin-bottom: 24rpx;
  padding: 18rpx 24rpx;
  border-radius: 16rpx;
  background: rgba(248, 232, 226, 0.96);
  border: 1rpx solid rgba(180, 85, 63, 0.35);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.customer-test-title {
  color: #a04a35;
  font-size: 26rpx;
  font-weight: 700;
}

.customer-test-action {
  flex-shrink: 0;
  color: #b4553f;
  font-size: 26rpx;
  font-weight: 700;
}

.hero-profile-row {
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.user-avatar {
  width: 112rpx;
  height: 112rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: #24493a;
  border: 3rpx solid rgba(216, 188, 133, 0.85);
  box-shadow: 0 8rpx 20rpx rgba(12, 26, 20, 0.26);
}

.hero-identity {
  flex: 1;
  min-width: 0;
}

.nickname-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.user-nickname {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 34rpx;
  font-weight: 600;
  color: #f3eddd;
}

.nickname-arrow {
  font-size: 30rpx;
  color: rgba(216, 188, 133, 0.78);
  line-height: 1;
  flex-shrink: 0;
}

.user-phone {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: rgba(243, 237, 221, 0.72);
}

.phone-bind-pill {
  display: inline-flex;
  align-items: center;
  margin-top: 12rpx;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(216, 188, 133, 0.2);
  border: 1rpx solid rgba(216, 188, 133, 0.55);
  max-width: 100%;
  box-sizing: border-box;
}

.phone-bind-pill__text {
  font-size: 21rpx;
  color: #f3eddd;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hero-actions {
  display: flex;
  align-items: center;
  gap: 16rpx;
  flex-shrink: 0;
  align-self: flex-start;
  margin-top: 6rpx;
}

.hero-icon-btn {
  position: relative;
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.1);
  border: 1rpx solid rgba(216, 188, 133, 0.34);
  display: flex;
  align-items: center;
  justify-content: center;
}

.hero-icon {
  width: 38rpx;
  height: 38rpx;
  display: block;
}

.hero-bell-badge {
  position: absolute;
  top: -8rpx;
  right: -8rpx;
  min-width: 32rpx;
  height: 32rpx;
  padding: 0 8rpx;
  border-radius: 999rpx;
  background: #d93f3f;
  color: #fff;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
  border: 3rpx solid #1e3a2f;
  box-sizing: border-box;
}

/* ===== 卡片主体容器 ===== */
.page-cards {
  padding: 0 24rpx;
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.page-cards--overlap {
  margin-top: -32rpx;
}

.profile-refresh-error {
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
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 22rpx;
}

.card-heading {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.section-accent {
  width: 8rpx;
  height: 30rpx;
  border-radius: 999rpx;
  background: linear-gradient(180deg, #d8bc85 0%, #b08d4f 100%);
  flex-shrink: 0;
}

.card-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.dogs-count {
  font-size: 22rpx;
  color: #968f6d;
}

.card-link {
  display: flex;
  align-items: center;
  gap: 6rpx;
}

.card-link__text {
  font-size: 24rpx;
  color: #968f6d;
}

.arrow {
  font-size: 30rpx;
  color: #b08d4f;
  line-height: 1;
  flex-shrink: 0;
}

/* ===== 1. 我的订单卡片 ===== */
.orders-card {
  padding: 28rpx 24rpx 28rpx;
}

.order-type-tabs {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8rpx;
  padding: 6rpx;
  border-radius: 20rpx;
  background: #f0f3e7;
  border: 1rpx solid #e4e8d6;
  margin-bottom: 26rpx;
}

.order-type-tab {
  position: relative;
  height: 54rpx;
  border-radius: 14rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
}

.order-type-tab--active {
  background: #fbfcf7;
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.08);
}

.order-type-tab__label {
  font-size: 23rpx;
  color: #6b6653;
  font-weight: 500;
}

.order-type-tab--active .order-type-tab__label {
  color: #1e3a2f;
  font-weight: 700;
}

.order-type-tab__dot {
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  background: #d93f3f;
}

.orders-summary-error {
  display: block;
  margin: -10rpx 0 18rpx;
  color: #8a6b33;
  font-size: 22rpx;
  text-align: right;
}

.order-shortcuts {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 10rpx;
}

.order-shortcut {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  padding: 4rpx 0;
}

.shortcut-icon-shell {
  position: relative;
  width: 88rpx;
  height: 88rpx;
  border-radius: 26rpx;
  background: #f1f4e7;
  border: 1rpx solid #e2e7d3;
  display: flex;
  align-items: center;
  justify-content: center;
}

.shortcut-icon {
  width: 44rpx;
  height: 44rpx;
  display: block;
}

.shortcut-badge {
  position: absolute;
  top: -10rpx;
  right: -10rpx;
  min-width: 32rpx;
  height: 32rpx;
  padding: 0 8rpx;
  border-radius: 999rpx;
  background: #d93f3f;
  color: #fff;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
  box-sizing: border-box;
}

.shortcut-label {
  font-size: 23rpx;
  color: #26261f;
  font-weight: 500;
  white-space: nowrap;
}

.spotlight-bar {
  margin-top: 24rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #ecefe0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.spotlight-left {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.spotlight-tag {
  flex-shrink: 0;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  font-size: 20rpx;
  font-weight: 600;
}

.spotlight-tag--food {
  background: #e6efe7;
  color: #1e3a2f;
}

.spotlight-tag--supplement {
  background: #eef2e4;
  color: #2b5040;
}

.spotlight-tag--custom {
  background: #f6efe0;
  color: #8a6b33;
}

.spotlight-text {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #26261f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spotlight-action {
  flex-shrink: 0;
  font-size: 23rpx;
  color: #b08d4f;
  font-weight: 600;
  white-space: nowrap;
}

/* ===== 2. 我的毛孩子卡片 ===== */
.dogs-card {
  padding: 28rpx 24rpx;
}

.dog-scroll {
  width: 100%;
  white-space: nowrap;
}

.dog-scroll-inner {
  display: inline-flex;
  align-items: center;
  gap: 16rpx;
  padding-right: 12rpx;
}

.dog-chip {
  display: inline-flex;
  align-items: center;
  gap: 14rpx;
  background: #eef2e4;
  border: 1rpx solid #dbe2c6;
  border-radius: 999rpx;
  padding: 10rpx 26rpx 10rpx 10rpx;
  flex-shrink: 0;
}

.dog-chip__avatar {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  border: 2rpx solid #d8c9a8;
  background: #e6e6e6;
  flex-shrink: 0;
}

.dog-chip__copy {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.dog-chip__name {
  max-width: 220rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
  line-height: 1.2;
}

.dog-chip__meta {
  max-width: 220rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 21rpx;
  color: #6b6653;
  line-height: 1.2;
}

.dog-chip--add {
  padding: 22rpx 28rpx;
  background: #fbfcf7;
  border: 1rpx dashed #c2c9a4;
  gap: 8rpx;
}

.dog-chip__plus {
  font-size: 30rpx;
  color: #b08d4f;
  font-weight: 700;
  line-height: 1;
}

.dog-chip__add-text {
  font-size: 24rpx;
  color: #6b6653;
  font-weight: 500;
}

.empty-dog-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  padding: 22rpx 24rpx;
  border-radius: 20rpx;
  background: #f3f6ea;
  border: 1rpx solid #e2e7d3;
}

.empty-dog-left {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.empty-dog-icon-shell {
  width: 76rpx;
  height: 76rpx;
  border-radius: 50%;
  background: #f2ede0;
  border: 2rpx solid #ddcfa8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.empty-dog-icon {
  width: 40rpx;
  height: 40rpx;
}

.empty-dog-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.empty-dog-title {
  font-size: 27rpx;
  font-weight: 700;
  color: #26261f;
}

.empty-dog-desc {
  font-size: 22rpx;
  color: #6b6653;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-dog-btn {
  flex-shrink: 0;
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 24rpx;
  font-weight: 600;
}

/* ===== 3 & 4. 分组菜单卡片 ===== */
.menu-card {
  overflow: hidden;
}

.menu-group-header {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 24rpx 28rpx 10rpx;
}

.menu-group-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #6b6653;
}

.menu-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 28rpx;
  border-top: 1rpx solid #ecefe0;
}

.menu-row:first-child,
.menu-group-header + .menu-row {
  border-top: none;
}

.menu-left {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.menu-icon-shell {
  width: 56rpx;
  height: 56rpx;
  border-radius: 16rpx;
  background: #f1f4e7;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.menu-icon {
  width: 34rpx;
  height: 34rpx;
  display: block;
}

.menu-label {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 500;
}

.menu-right {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.menu-meta {
  font-size: 24rpx;
  color: #968f6d;
}

.menu-meta--accent {
  color: #b08d4f;
  font-weight: 600;
}

.menu-badge {
  min-width: 34rpx;
  height: 34rpx;
  padding: 0 10rpx;
  border-radius: 999rpx;
  background: #d93f3f;
  color: #fff;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 34rpx;
  text-align: center;
}

/* ===== 未登录利益卡片 ===== */
.benefits-card {
  padding: 30rpx 28rpx;
}

.benefit-list {
  display: flex;
  flex-direction: column;
  gap: 26rpx;
}

.benefit-row {
  display: flex;
  align-items: flex-start;
  gap: 22rpx;
}

.benefit-icon-shell {
  width: 72rpx;
  height: 72rpx;
  border-radius: 20rpx;
  background: #f1f4e7;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.benefit-icon {
  width: 40rpx;
  height: 40rpx;
}

.benefit-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.benefit-name {
  font-size: 27rpx;
  font-weight: 600;
  color: #26261f;
}

.benefit-desc {
  font-size: 23rpx;
  color: #6b6653;
  line-height: 1.45;
}

/* ===== 骨架屏 ===== */
.hero-skeleton {
  display: flex;
  align-items: center;
  gap: 24rpx;
  padding: 8rpx 0;
}

.skel-avatar {
  width: 112rpx;
  height: 112rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.16);
}

.skel-lines {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.skel-line {
  height: 28rpx;
  border-radius: 12rpx;
  background: rgba(255, 255, 255, 0.16);
}

.skel-line--md {
  width: 220rpx;
}

.skel-line--sm {
  width: 280rpx;
  height: 22rpx;
}

.skel-card {
  padding: 28rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 22rpx;
}

.skel-bar {
  border-radius: 12rpx;
  background: #e4e8d6;
}

.skel-bar--title {
  width: 180rpx;
  height: 30rpx;
}

.skel-bar--tabs {
  width: 100%;
  height: 54rpx;
}

.skel-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 14rpx;
}

.skel-box {
  height: 108rpx;
  border-radius: 20rpx;
  background: #e4e8d6;
}

.skel-dog-row {
  display: flex;
  gap: 16rpx;
}

.skel-pill {
  width: 220rpx;
  height: 88rpx;
  border-radius: 999rpx;
  background: #e4e8d6;
}
</style>
