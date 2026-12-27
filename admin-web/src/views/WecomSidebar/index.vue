<template>
  <div class="sidebar-shell">
    <!-- 顶部栏 -->
    <header class="sidebar-topbar">
      <div class="brand-row">
        <span class="brand-dot" />
        <span class="brand-title">Setar 顾客全貌</span>
        <span v-if="entryLabel" class="entry-pill">{{ entryLabel }}</span>
      </div>
      <div class="topbar-actions">
        <button
          class="icon-btn"
          type="button"
          :disabled="loading"
          @click="refreshCurrent"
        >
          {{ loading ? '刷新中' : '刷新' }}
        </button>
      </div>
    </header>

    <!-- 状态提示 -->
    <div v-if="statusBanner" :class="['status-banner', statusBanner.type]">
      <div class="status-banner-title">{{ statusBanner.title }}</div>
      <div v-if="statusBanner.desc" class="status-banner-desc">
        {{ statusBanner.desc }}
      </div>
      <button
        v-if="statusBanner.actionLabel"
        class="banner-action-btn"
        type="button"
        @click="handleBannerAction"
      >
        {{ statusBanner.actionLabel }}
      </button>
    </div>

    <!-- 骨架/加载中 -->
    <div v-if="loading && !profile" class="loading-box">
      <div class="spinner" />
      <div class="loading-text">{{ loadingText }}</div>
    </div>

    <!-- 主内容 -->
    <main v-else class="sidebar-body">
      <!-- 顾客头部名片 -->
      <section v-if="profile?.customer" class="customer-card">
        <div class="customer-head">
          <div class="avatar-wrap">
            <img
              v-if="displayAvatar"
              :src="displayAvatar"
              alt="头像"
              class="avatar-img"
            />
            <div v-else class="avatar-fallback">
              {{ (profile.customer.nickname || '顾').slice(0, 1) }}
            </div>
          </div>
          <div class="customer-meta">
            <div class="customer-name-row">
              <span class="customer-name">{{ profile.customer.nickname }}</span>
              <span v-if="profile.customer.isGuest" class="mini-tag warn">
                代客档案
              </span>
              <span v-if="profile.customer.requiresSousVide" class="mini-tag info">
                低温慢煮
              </span>
            </div>
            <div class="customer-sub">
              <span v-if="profile.customer.phone">
                {{ profile.customer.phone }}
              </span>
              <span v-else>未留手机号</span>
              <span v-if="matchBadge" class="match-tag">{{ matchBadge }}</span>
            </div>
            <div v-if="profile.wechatProfile?.nickname" class="customer-wechat">
              微信名：{{ profile.wechatProfile.nickname }}
            </div>
          </div>
          <button
            class="switch-btn"
            type="button"
            @click="activeTab = 'bind'"
          >
            {{ currentExternalUserId ? '换绑' : '切换' }}
          </button>
        </div>

        <div v-if="profile.customer.addressSummary" class="address-line">
          收货地：{{ profile.customer.addressSummary }}
        </div>

        <div v-if="profile.stats" class="stats-grid">
          <div class="stat-cell">
            <div class="stat-val">{{ profile.stats.paidOrderCount }}</div>
            <div class="stat-lbl">成交单数</div>
          </div>
          <div class="stat-cell">
            <div class="stat-val">¥{{ formatMoney(profile.stats.totalSpentYuan) }}</div>
            <div class="stat-lbl">累计消费</div>
          </div>
          <div class="stat-cell">
            <div class="stat-val">{{ profile.stats.dogCount }}</div>
            <div class="stat-lbl">建档狗狗</div>
          </div>
        </div>
      </section>

      <!-- 微信客服 48 小时窗口提示条 -->
      <section
        v-if="profile?.kfWindow?.isWecomKf && profile.kfWindow.lastInboundAt"
        :class="['kf-window-bar', kfWindowTone]"
      >
        <div class="kf-window-main">
          <div class="kf-window-title">{{ kfWindowTitle }}</div>
          <div class="kf-window-sub">{{ kfWindowSub }}</div>
        </div>
        <div class="kf-window-actions">
          <button
            v-if="!profile.kfWindow.expired"
            type="button"
            class="mini-action-btn"
            @click="sendInviteFriendText"
          >
            邀加好友
          </button>
          <button
            v-if="profile?.customer"
            type="button"
            class="mini-action-btn primary"
            @click="openRecallInAiTab"
          >
            站内信召回
          </button>
        </div>
      </section>

      <!-- 未关联顾客提示卡 -->
      <section v-if="!profile?.customer && currentExternalUserId" class="unmatched-card">
        <div class="unmatched-head">
          <img
            v-if="profile?.wechatProfile?.avatar"
            :src="profile.wechatProfile.avatar"
            alt="访客头像"
            class="avatar-img small"
          />
          <div>
            <div class="unmatched-title">
              {{ profile?.wechatProfile?.nickname || '当前微信访客' }}
            </div>
            <div class="unmatched-desc">
              暂未自动匹配到小程序顾客档案。输入手机号、微信昵称或狗狗名字手动关联一次，以后都会自动识别。
            </div>
          </div>
        </div>
      </section>

      <!-- 导航 Tab -->
      <nav class="tab-bar">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          :class="['tab-btn', { active: activeTab === tab.key }]"
          @click="activeTab = tab.key"
        >
          <span>{{ tab.label }}</span>
          <span v-if="tab.count !== null" class="tab-count">{{ tab.count }}</span>
        </button>
      </nav>

      <!-- Tab 0：AI 回复草稿 + 48 小时破冰工具 -->
      <section v-if="activeTab === 'ai'" class="tab-panel">
        <div class="card-stack">
          <div class="ai-box-card">
            <div class="ai-head">
              <div>
                <div class="ai-title">AI 回复草稿助手</div>
                <div class="ai-sub">
                  自动结合当前聊天、狗狗过敏/订单档案与您历史说话风格生成 3 条候选回复，您看一眼直接发出。
                </div>
              </div>
            </div>

            <textarea
              v-model="staffIntent"
              rows="2"
              class="intent-textarea"
              placeholder="可选：输入您想表达的要点（如“告诉她明天顺丰发”“问问便便照片”），留空则直接根据最近聊天生成"
            />

            <div class="quick-intent-row">
              <button
                v-for="preset in quickIntentPresets"
                :key="preset.label"
                type="button"
                class="intent-chip"
                :disabled="generatingDrafts"
                @click="applyQuickIntent(preset.intent)"
              >
                {{ preset.label }}
              </button>
            </div>

            <button
              type="button"
              class="generate-btn"
              :disabled="generatingDrafts"
              @click="handleGenerateDrafts"
            >
              {{ generatingDrafts ? 'AI 正在结合档案起草中...' : '生成 3 条回复草稿' }}
            </button>

            <div v-if="draftHighlights.length > 0" class="highlight-tags">
              <span
                v-for="(hl, idx) in draftHighlights"
                :key="idx"
                class="highlight-tag"
              >
                {{ hl }}
              </span>
            </div>
          </div>

          <div v-if="aiDrafts.length > 0" class="card-stack">
            <article
              v-for="(draft, idx) in aiDrafts"
              :key="idx"
              class="draft-card"
            >
              <div class="draft-head">
                <span class="draft-style-tag">{{ draft.styleLabel }}</span>
                <span v-if="draft.reason" class="draft-reason">{{ draft.reason }}</span>
              </div>
              <div class="draft-content">{{ draft.content }}</div>
              <div class="draft-actions">
                <button
                  type="button"
                  class="send-chat-btn"
                  @click="sendTextToCurrentChat(draft.content)"
                >
                  {{ canSendToChat ? '一键发到聊天' : '复制回复' }}
                </button>
                <button
                  type="button"
                  class="copy-outline-btn"
                  @click="copyText(draft.content, '回复草稿')"
                >
                  仅复制
                </button>
              </div>
            </article>
          </div>

          <!-- 48 小时破冰工具箱 -->
          <div class="toolkit-card">
            <div class="toolkit-title">48 小时防失联工具</div>

            <div class="toolkit-block">
              <div class="toolkit-label">1. 邀请加企业微信好友（告别 48 小时断联）</div>
              <div class="toolkit-preview">
                {{ inviteFriendDraft }}
              </div>
              <div class="toolkit-btn-row">
                <button
                  type="button"
                  class="copy-outline-btn"
                  @click="sendInviteFriendText"
                >
                  {{ canSendToChat ? '一键发邀请话术' : '复制邀请话术' }}
                </button>
              </div>
            </div>

            <div class="toolkit-block">
              <div class="toolkit-label">
                2. 发小程序站内信召回（超过 48 小时也能 100% 送达）
              </div>
              <div v-if="!profile?.customer" class="toolkit-muted">
                请先在「关联」页绑定小程序顾客，再发送站内信。
              </div>
              <template v-else>
                <div class="quick-intent-row">
                  <button
                    v-for="tpl in recallTemplates"
                    :key="tpl.label"
                    type="button"
                    class="intent-chip"
                    @click="applyRecallTemplate(tpl)"
                  >
                    {{ tpl.label }}
                  </button>
                </div>
                <input
                  v-model="recallTitle"
                  type="text"
                  class="recall-input"
                  placeholder="站内信标题（如：Setar 客服留言提醒）"
                />
                <textarea
                  v-model="recallBody"
                  rows="2"
                  class="intent-textarea"
                  placeholder="站内信内容（顾客打开小程序在“消息”里可直接看到）"
                />
                <button
                  type="button"
                  class="recall-send-btn"
                  :disabled="sendingRecall"
                  @click="handleSendRecall"
                >
                  {{ sendingRecall ? '发送中...' : '发送小程序站内信' }}
                </button>
              </template>
            </div>
          </div>
        </div>
      </section>

      <!-- Tab 1：狗狗档案 -->
      <section v-if="activeTab === 'dogs'" class="tab-panel">
        <div v-if="!profile?.customer" class="empty-card">
          先在「关联」页绑定或选择一位顾客，即可查看全部狗狗档案。
        </div>
        <div v-else-if="profile.dogs.length === 0" class="empty-card">
          该顾客尚未在小程序创建狗狗档案。
        </div>
        <div v-else class="card-stack">
          <article v-for="dog in profile.dogs" :key="dog.id" class="dog-card">
            <div class="dog-head">
              <div>
                <div class="dog-name-row">
                  <span class="dog-name">{{ dog.name }}</span>
                  <span class="dog-breed">{{ dog.breedName }}</span>
                </div>
                <div class="dog-facts">
                  {{ dog.genderLabel }} · {{ dog.isNeutered ? '已绝育' : '未绝育' }} ·
                  {{ dog.ageText }} · {{ dog.currentWeightKg }}kg · BCS {{ dog.bcsScore }}
                </div>
                <div class="dog-facts">
                  {{ dog.activityLevelLabel }} · 每日 {{ dog.mealsPerDay }} 餐
                  <template v-if="dog.cachedTargetFoodKcal > 0">
                    · 约 {{ dog.cachedTargetFoodKcal }} kcal/天
                  </template>
                </div>
              </div>
            </div>

            <!-- 过敏与忌口（重点高亮） -->
            <div
              v-if="hasAllergyOrPicky(dog)"
              class="alert-strip danger-strip"
            >
              <div class="strip-label">过敏 / 忌口提醒</div>
              <div class="chip-wrap">
                <span
                  v-for="rec in dog.allergyRecords"
                  :key="rec.id"
                  class="allergy-chip"
                >
                  {{ rec.allergen }}
                  <em v-if="rec.certainty === 'CONFIRMED'">(确诊)</em>
                </span>
                <span v-if="dog.allergyFoods" class="allergy-chip text-only">
                  自填过敏：{{ dog.allergyFoods }}
                </span>
                <span v-if="dog.pickyFoods" class="picky-chip">
                  挑食：{{ dog.pickyFoods }}
                </span>
              </div>
            </div>

            <!-- 体重管理计划 -->
            <div v-if="dog.activeWeightPlan" class="alert-strip plan-strip">
              <div class="strip-label">
                体重计划（{{ dog.activeWeightPlan.directionLabel }} ·
                {{ formatPlanStatus(dog.activeWeightPlan.status) }}）
              </div>
              <div class="strip-text">
                初始 {{ dog.activeWeightPlan.startWeightKg }}kg → 目标
                {{ dog.activeWeightPlan.targetWeightKg }}kg（目标热量
                {{ dog.activeWeightPlan.currentKcal }} kcal/天）
              </div>
            </div>

            <!-- 内部设计备忘 -->
            <div v-if="dog.internalDesignNote" class="alert-strip note-strip">
              <div class="strip-label">内部设计备忘（仅员工可见）</div>
              <div class="strip-text">{{ dog.internalDesignNote }}</div>
            </div>

            <!-- 病史/健康摘要 -->
            <div v-if="dog.medicalHistory" class="info-block">
              <div class="block-title">自填病史</div>
              <div class="block-text">{{ dog.medicalHistory }}</div>
            </div>

            <div v-if="dog.recentMedicalRecords.length > 0" class="info-block">
              <div class="block-title">近期看病记录</div>
              <div
                v-for="rec in dog.recentMedicalRecords"
                :key="rec.id"
                class="sub-row"
              >
                <span class="sub-date">{{ rec.visitDate }}</span>
                <span class="sub-main">
                  {{ rec.diagnosis || rec.chiefComplaint }}
                </span>
              </div>
            </div>

            <div v-if="dog.recentCheckupRecords.length > 0" class="info-block">
              <div class="block-title">近期体检记录</div>
              <div
                v-for="chk in dog.recentCheckupRecords"
                :key="chk.id"
                class="sub-row"
              >
                <span class="sub-date">{{ chk.checkupDate }}</span>
                <span class="sub-main">
                  {{ chk.checkupType }}
                  <template v-if="chk.findings">：{{ truncate(chk.findings, 48) }}</template>
                </span>
              </div>
            </div>

            <div v-if="dog.recentVaccines.length > 0" class="info-block">
              <div class="block-title">近期疫苗</div>
              <div
                v-for="vac in dog.recentVaccines"
                :key="vac.id"
                class="sub-row"
              >
                <span class="sub-date">{{ vac.vaccinationDate }}</span>
                <span class="sub-main">
                  {{ vac.vaccineName }}
                  <span
                    v-if="vac.reactionLevel && vac.reactionLevel !== 'NONE'"
                    class="mini-tag danger"
                  >
                    有不良反应
                  </span>
                </span>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- Tab 2：订单与物流 -->
      <section v-if="activeTab === 'orders'" class="tab-panel">
        <div v-if="!profile?.customer" class="empty-card">
          先在「关联」页绑定或选择一位顾客，即可查看全部订单与物流。
        </div>
        <div v-else-if="profile.orders.length === 0" class="empty-card">
          该顾客暂无历史订单。
        </div>
        <div v-else class="card-stack">
          <article
            v-for="order in profile.orders"
            :key="`${order.category}-${order.id}`"
            class="order-card"
          >
            <div class="order-top">
              <div class="order-tags">
                <span class="cat-tag">{{ order.categoryLabel }}</span>
                <span :class="['status-tag', `tone-${order.statusTone}`]">
                  {{ order.statusLabel }}
                </span>
              </div>
              <div class="order-amount">¥{{ formatMoney(order.amountTotal) }}</div>
            </div>

            <div class="order-summary">{{ order.summary }}</div>

            <div class="order-meta">
              <span>单号：{{ order.orderNo }}</span>
              <span v-if="order.dogName">狗狗：{{ order.dogName }}</span>
            </div>

            <div class="order-meta">
              <span>下单：{{ formatDateTime(order.createdAt) }}</span>
              <span v-if="order.scheduleDate">排期/发货：{{ order.scheduleDate }}</span>
            </div>

            <div v-if="order.trackingNumber" class="tracking-row">
              <span class="tracking-text">
                快递单号：{{ order.trackingNumber }}
              </span>
              <button
                class="copy-mini-btn"
                type="button"
                @click="copyText(order.trackingNumber, '快递单号')"
              >
                复制
              </button>
            </div>
          </article>
        </div>
      </section>

      <!-- Tab 3：近期浏览 -->
      <section v-if="activeTab === 'browsing'" class="tab-panel">
        <div v-if="!profile?.customer" class="empty-card">
          先在「关联」页绑定或选择一位顾客，即可查看最近小程序浏览轨迹。
        </div>
        <div v-else-if="profile.browsingHistory.length === 0" class="empty-card">
          暂无记录到该顾客的近期小程序浏览行为。
        </div>
        <div v-else class="timeline-card">
          <div
            v-for="evt in profile.browsingHistory"
            :key="evt.id"
            class="timeline-item"
          >
            <span class="timeline-dot" />
            <div class="timeline-content">
              <div class="timeline-label">{{ evt.label }}</div>
              <div class="timeline-time">
                {{ formatDateTime(evt.createdAt) }}
                <template v-if="evt.detail"> · {{ evt.detail }}</template>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Tab 4：手动关联 / 搜索切换 -->
      <section v-if="activeTab === 'bind'" class="tab-panel">
        <div class="search-card">
          <div class="search-title">
            {{ currentExternalUserId ? '关联当前微信访客到小程序顾客' : '按关键词查找顾客档案' }}
          </div>
          <div class="search-row">
            <input
              v-model="searchKeyword"
              type="text"
              class="search-input"
              placeholder="输入手机号 / 昵称 / 狗狗名字 / 订单号"
              @keyup.enter="handleSearch"
            />
            <button
              class="search-btn"
              type="button"
              :disabled="searching"
              @click="handleSearch"
            >
              {{ searching ? '查找中' : '查找' }}
            </button>
          </div>
          <div class="search-tip">
            <template v-if="currentExternalUserId">
              绑定后，以后这位顾客再次来咨询都会自动识别并展示他的全部信息。
            </template>
            <template v-else>
              当前未检测到企业微信聊天窗口，您可以直接搜任意顾客预览全貌。
            </template>
          </div>
        </div>

        <div v-if="searchResults.length > 0" class="card-stack">
          <div
            v-for="item in searchResults"
            :key="item.id"
            class="search-result-item"
          >
            <div class="sr-main">
              <div class="sr-name">
                {{ item.nickname }}
                <span v-if="item.phone" class="sr-phone">{{ item.phone }}</span>
                <span
                  v-if="item.formerNicknames && item.formerNicknames.length > 0"
                  class="mini-tag warn"
                >
                  原昵称：{{ item.formerNicknames.join(' / ') }}
                </span>
              </div>
              <div class="sr-sub">
                <span>订单 {{ item.totalOrders }} 单</span>
                <span v-if="item.dogs.length > 0">
                  · 狗狗：{{ item.dogs.map((d) => d.name).join('、') }}
                </span>
              </div>
            </div>
            <button
              class="bind-btn"
              type="button"
              :disabled="bindingCustomerId === item.id"
              @click="handleSelectCustomer(item)"
            >
              {{
                bindingCustomerId === item.id
                  ? '处理中'
                  : currentExternalUserId
                    ? '关联此顾客'
                    : '查看档案'
              }}
            </button>
          </div>
        </div>

        <div v-else-if="hasSearched && !searching" class="empty-card">
          没有找到匹配的顾客，换个手机号或狗狗名字试试。
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import * as ww from '@wecom/jssdk';
import {
  clearSidebarAuthToken,
  getSidebarAuthToken,
  setSidebarAuthToken,
  wecomSidebarApi,
  type AiReplyDraftOption,
  type SidebarCustomerProfileResponse,
  type SidebarCustomerSearchItem,
  type SidebarDogView,
  type WecomSidebarBootstrap,
  type WecomSidebarJsSdkConfig,
} from '@/api/wecomSidebar';

type TabKey = 'dogs' | 'ai' | 'orders' | 'browsing' | 'bind';

const OAUTH_ATTEMPT_KEY = 'wecom_sidebar_oauth_attempted_at';

const loading = ref(true);
const loadingText = ref('正在识别当前对话顾客...');
const activeTab = ref<TabKey>('dogs');
const profile = ref<SidebarCustomerProfileResponse | null>(null);
const currentExternalUserId = ref<string | null>(null);
const currentEntry = ref<string>('manual');
const manualCustomerId = ref<string | null>(null);
const bootstrapConfig = ref<WecomSidebarBootstrap | null>(null);

const searchKeyword = ref('');
const searching = ref(false);
const hasSearched = ref(false);
const searchResults = ref<SidebarCustomerSearchItem[]>([]);
const bindingCustomerId = ref<string | null>(null);

// Phase 3: AI 草稿助手 & 48h 站内信召回
const staffIntent = ref('');
const generatingDrafts = ref(false);
const aiDrafts = ref<AiReplyDraftOption[]>([]);
const draftHighlights = ref<string[]>([]);
const recallTitle = ref('Setar 赛文的食堂客服提醒');
const recallBody = ref(
  '您好呀～因为微信客服对话超过 48 小时暂时无法主动给您发消息，方便时可以点进小程序联系客服，我们随时跟进宝贝的饮食情况哦～',
);
const sendingRecall = ref(false);

const quickIntentPresets = [
  { label: '温柔跟进需求', intent: '温柔问候并根据顾客最近浏览或聊天确认需求' },
  { label: '提醒换粮过渡', intent: '提醒 7 天循序渐进换粮并观察便便状态' },
  { label: '说明发货进度', intent: '结合顾客最近订单状态和单号说明进度' },
  { label: '礼貌邀加好友', intent: '解答问题并温和邀请添加企业微信好友避免48小时断联' },
];

const recallTemplates = [
  {
    label: '48h 断联召回',
    title: 'Setar 客服留言提醒',
    body: '您好呀～因为微信客服对话超过 48 小时暂时无法主动联系您，方便时可以点进小程序发一句消息，我们随时跟进宝贝的喂食情况哦～',
  },
  {
    label: '食谱/订单进展',
    title: '您的订单有新进展',
    body: '您好呀～您的鲜食/食谱订单有最新进展想和您确认一下，方便时请打开小程序查看或点击客服联系我们～',
  },
  {
    label: '吃得怎么样回访',
    title: '宝贝最近吃得怎么样呀',
    body: '您好呀～想回访一下宝贝最近吃鲜食的适口性和便便情况，有任何需要微调的地方随时在小程序联系客服告诉我哦～',
  },
];

const statusBanner = ref<{
  type: 'info' | 'warning' | 'error';
  title: string;
  desc?: string;
  actionLabel?: string;
  action?: 'reauth' | 'retry';
} | null>(null);

const isWeComBrowser = /wxwork/i.test(navigator.userAgent);

const canSendToChat = computed(
  () =>
    isWeComBrowser &&
    (currentEntry.value === 'single_kf_tools' ||
      currentEntry.value === 'single_chat_tools'),
);

const inviteFriendDraft = computed(
  () =>
    profile.value?.kfWindow?.inviteFriendText ||
    '您好呀～因为微信客服对话超过 48 小时会自动关闭，为了方便以后随时跟进宝贝的喂食情况和物流进度，您可以加一下我的企业微信好友，随时都能找到我～',
);

const kfWindowTone = computed(() => {
  const w = profile.value?.kfWindow;
  if (!w) return 'ok';
  if (w.expired || w.remainingReplies <= 0) return 'danger';
  if ((w.remainingMinutes ?? 9999) < 360 || w.remainingReplies <= 1) return 'warn';
  return 'ok';
});

const kfWindowTitle = computed(() => {
  const w = profile.value?.kfWindow;
  if (!w) return '';
  if (w.expired) return '已超过微信客服 48 小时回复窗口';
  const mins = w.remainingMinutes ?? 0;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  const timeText = hrs > 0 ? `${hrs} 小时 ${remMins} 分钟` : `${remMins} 分钟`;
  return `48h 回复窗口剩余 ${timeText}`;
});

const kfWindowSub = computed(() => {
  const w = profile.value?.kfWindow;
  if (!w) return '';
  if (w.expired) {
    return '当前无法在微信客服主动发消息，可点右侧发送「小程序站内信」召回顾客。';
  }
  if (w.remainingReplies <= 0) {
    return '本轮已连发 5 条，需等顾客回复后恢复，或发小程序站内信提醒。';
  }
  return `本轮还可连续回复 ${w.remainingReplies} 条（建议趁窗口内邀请加企微好友）`;
});

const entryLabel = computed(() => {
  if (currentEntry.value === 'single_kf_tools') return '微信客服';
  if (currentEntry.value === 'single_chat_tools') return '企微好友';
  if (currentEntry.value === 'contact_profile') return '客户资料';
  return isWeComBrowser ? '企业微信' : '预览模式';
});

const displayAvatar = computed(
  () =>
    profile.value?.customer?.avatarUrl ||
    profile.value?.wechatProfile?.avatar ||
    null,
);

const matchBadge = computed(() => {
  if (!profile.value?.matched) return '';
  if (profile.value.matchedBy === 'UNIONID') return '微信自动识别';
  if (profile.value.matchedBy === 'BOUND') return '已关联顾客';
  if (profile.value.matchedBy === 'MANUAL') return '手动预览';
  return '';
});

const tabs = computed(() => [
  {
    key: 'dogs' as TabKey,
    label: '狗狗',
    count: profile.value?.dogs ? profile.value.dogs.length : null,
  },
  {
    key: 'ai' as TabKey,
    label: 'AI助手',
    count: aiDrafts.value.length > 0 ? aiDrafts.value.length : null,
  },
  {
    key: 'orders' as TabKey,
    label: '订单',
    count: profile.value?.orders ? profile.value.orders.length : null,
  },
  {
    key: 'browsing' as TabKey,
    label: '浏览',
    count: profile.value?.browsingHistory
      ? profile.value.browsingHistory.length
      : null,
  },
  {
    key: 'bind' as TabKey,
    label: currentExternalUserId.value ? '关联' : '查找',
    count: null,
  },
]);

function buildWecomOAuthUrl(corpId: string, agentId?: string | null) {
  const cleanUrl = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams({
    appid: corpId,
    redirect_uri: cleanUrl,
    response_type: 'code',
    scope: 'snsapi_base',
    state: 'wecom_sidebar',
  });
  if (agentId) {
    params.set('agentid', agentId);
  }
  return `https://open.weixin.qq.com/connect/oauth2/authorize?${params.toString()}#wechat_redirect`;
}

function redirectToWecomOAuth(force = false) {
  const corpId = bootstrapConfig.value?.corpId;
  if (!corpId) return false;
  const lastAttempt = Number(sessionStorage.getItem(OAUTH_ATTEMPT_KEY) || 0);
  if (!force && Date.now() - lastAttempt < 15000) {
    return false;
  }
  sessionStorage.setItem(OAUTH_ATTEMPT_KEY, String(Date.now()));
  window.location.replace(
    buildWecomOAuthUrl(corpId, bootstrapConfig.value?.agentId),
  );
  return true;
}

async function ensureAuth(): Promise<boolean> {
  const url = new URL(window.location.href);
  const oauthCode = url.searchParams.get('code');

  if (oauthCode) {
    loadingText.value = '正在验证企业微信员工身份...';
    // 先清掉地址栏里的 code，防止刷新时重复使用失效 code
    url.searchParams.delete('code');
    url.searchParams.delete('state');
    window.history.replaceState({}, '', url.pathname + url.search);
    try {
      const authRes = await wecomSidebarApi.exchangeOAuthCode(oauthCode);
      setSidebarAuthToken(authRes.token);
      return true;
    } catch (error: any) {
      statusBanner.value = {
        type: 'error',
        title: '企业微信身份验证失败',
        desc: error?.message || '请关闭侧边栏重新打开，或检查企微应用可信域名配置。',
        actionLabel: '重新验证',
        action: 'reauth',
      };
      return false;
    }
  }

  if (getSidebarAuthToken()) {
    return true;
  }

  if (isWeComBrowser && bootstrapConfig.value?.corpId) {
    loadingText.value = '正在进行企业微信静默免登...';
    const redirected = redirectToWecomOAuth(false);
    if (redirected) return false;
  }

  statusBanner.value = {
    type: 'warning',
    title: isWeComBrowser ? '需要先验证企业微信身份' : '当前为浏览器预览模式',
    desc: isWeComBrowser
      ? '请点击下方按钮重新授权登录侧边栏。'
      : '请先在当前浏览器登录内部后台（sevenkitchen.cloud），或在企业微信聊天侧边栏中打开此页面。',
    actionLabel: isWeComBrowser ? '企业微信免登' : undefined,
    action: isWeComBrowser ? 'reauth' : undefined,
  };
  return false;
}

async function resolveWecomExternalContact(): Promise<{
  externalUserId: string | null;
  entry: string;
}> {
  const urlParams = new URLSearchParams(window.location.search);
  const queryExtId = urlParams.get('externalUserId');
  const queryCustomerId = urlParams.get('customerId');
  if (queryCustomerId) {
    manualCustomerId.value = queryCustomerId;
  }
  if (queryExtId) {
    return { externalUserId: queryExtId, entry: urlParams.get('entry') || 'manual' };
  }

  if (!isWeComBrowser) {
    return { externalUserId: null, entry: 'manual' };
  }

  const cfg = bootstrapConfig.value;
  if (!cfg?.corpId || !cfg?.agentId) {
    statusBanner.value = {
      type: 'warning',
      title: '企微侧边栏配置未完整',
      desc: `请先在内部后台「客服配置」中补齐：${(cfg?.missingFields || []).join('、')}`,
    };
    return { externalUserId: null, entry: 'manual' };
  }

  loadingText.value = '正在读取当前聊天窗口的顾客...';

  // 同一次注册内的 corp/agent 签名复用同一请求，减少往返
  const signatureCache = new Map<string, Promise<WecomSidebarJsSdkConfig>>();
  const fetchSignature = (targetUrl: string) => {
    const cleanUrl = targetUrl.split('#')[0];
    let pending = signatureCache.get(cleanUrl);
    if (!pending) {
      pending = wecomSidebarApi.getJsSdkConfig(cleanUrl);
      signatureCache.set(cleanUrl, pending);
    }
    return pending;
  };

  try {
    ww.register({
      corpId: cfg.corpId,
      agentId: Number(cfg.agentId),
      jsApiList: ['getContext', 'getCurExternalContact', 'sendChatMessage'],
      getConfigSignature: async (targetUrl: string) => {
        const res = await fetchSignature(targetUrl);
        return res.corpSignature;
      },
      getAgentConfigSignature: async (targetUrl: string) => {
        const res = await fetchSignature(targetUrl);
        return res.agentSignature;
      },
    });

    const contextRes: any = await ww.getContext();
    const entry = contextRes?.entry || 'normal';

    if (
      entry === 'single_kf_tools' ||
      entry === 'single_chat_tools' ||
      entry === 'contact_profile'
    ) {
      const contactRes: any = await ww.getCurExternalContact();
      const userId = contactRes?.userId || null;
      return { externalUserId: userId, entry };
    }

    statusBanner.value = {
      type: 'info',
      title: '请从顾客聊天窗口的侧边栏打开',
      desc: '当前未选中具体外部顾客，您也可以直接点下方「查找」按手机号或狗名查询顾客档案。',
    };
    return { externalUserId: null, entry };
  } catch (error: any) {
    const errText = error?.errMsg || error?.message || String(error);
    if (error?.status === 401 && isWeComBrowser) {
      clearSidebarAuthToken();
      if (redirectToWecomOAuth(false)) {
        return { externalUserId: null, entry: 'manual' };
      }
    }
    statusBanner.value = {
      type: 'warning',
      title: '未能自动读取当前聊天顾客',
      desc: `原因：${errText}。请确认已完成企微可信域名校验与聊天工具栏配置；您也可以直接手动查找顾客。`,
      actionLabel: '重试识别',
      action: 'retry',
    };
    return { externalUserId: null, entry: 'manual' };
  }
}

function resetTransientComposerState() {
  aiDrafts.value = [];
  draftHighlights.value = [];
  staffIntent.value = '';
  recallTitle.value = 'Setar 赛文的食堂客服提醒';
  recallBody.value =
    '您好呀～因为微信客服对话超过 48 小时暂时无法主动给您发消息，方便时可以点进小程序联系客服，我们随时跟进宝贝的饮食情况哦～';
}

function handleAuthExpiredIfNeeded(error: any): boolean {
  if (error?.status !== 401) return false;
  clearSidebarAuthToken(true);
  if (isWeComBrowser && redirectToWecomOAuth(false)) {
    return true;
  }
  statusBanner.value = {
    type: 'warning',
    title: '登录态已过期，请重新验证身份',
    desc: isWeComBrowser
      ? '请点击下方按钮重新进行企业微信免登。'
      : '请重新登录内部后台后刷新本页。',
    actionLabel: isWeComBrowser ? '重新免登' : '重试',
    action: isWeComBrowser ? 'reauth' : 'retry',
  };
  return true;
}

async function loadProfile() {
  if (!currentExternalUserId.value && !manualCustomerId.value) {
    profile.value = null;
    resetTransientComposerState();
    activeTab.value = 'bind';
    return;
  }

  const prevCustomerId = profile.value?.customer?.id || null;
  const prevExtId = profile.value?.wechatProfile?.externalUserId || null;

  loadingText.value = '正在加载狗狗档案、订单与浏览记录...';
  try {
    const data = await wecomSidebarApi.getCustomerProfile({
      externalUserId: currentExternalUserId.value || undefined,
      entry: currentEntry.value,
      customerId: manualCustomerId.value || undefined,
    });
    const nextCustomerId = data.customer?.id || null;
    const nextExtId = data.wechatProfile?.externalUserId || null;
    if (
      (prevCustomerId && prevCustomerId !== nextCustomerId) ||
      (prevExtId && prevExtId !== nextExtId)
    ) {
      resetTransientComposerState();
    }
    profile.value = data;
    if (!data.matched) {
      activeTab.value = 'bind';
      if (data.wechatProfile?.nickname && !searchKeyword.value) {
        searchKeyword.value = data.wechatProfile.nickname;
      }
    } else if (activeTab.value === 'bind') {
      activeTab.value = 'dogs';
    }
  } catch (error: any) {
    if (handleAuthExpiredIfNeeded(error)) return;
    statusBanner.value = {
      type: 'error',
      title: '读取顾客档案失败',
      desc: error?.message || '请稍后重试',
      actionLabel: '重试',
      action: 'retry',
    };
  }
}

async function initialize() {
  loading.value = true;
  statusBanner.value = null;
  try {
    bootstrapConfig.value = await wecomSidebarApi.getBootstrap();
    const authed = await ensureAuth();
    if (!authed) return;

    const resolved = await resolveWecomExternalContact();
    currentExternalUserId.value = resolved.externalUserId;
    currentEntry.value = resolved.entry;

    await loadProfile();
  } catch (error: any) {
    statusBanner.value = {
      type: 'error',
      title: '初始化侧边栏失败',
      desc: error?.message || '请检查网络连接',
      actionLabel: '重试',
      action: 'retry',
    };
  } finally {
    loading.value = false;
  }
}

async function refreshCurrent() {
  loading.value = true;
  statusBanner.value = null;
  try {
    if (isWeComBrowser) {
      const resolved = await resolveWecomExternalContact();
      if (
        resolved.externalUserId &&
        resolved.externalUserId !== currentExternalUserId.value
      ) {
        resetTransientComposerState();
        manualCustomerId.value = null;
      }
      currentExternalUserId.value = resolved.externalUserId;
      currentEntry.value = resolved.entry;
    }
    if (currentExternalUserId.value || manualCustomerId.value) {
      await loadProfile();
    } else {
      await initialize();
    }
  } finally {
    loading.value = false;
  }
}

function handleBannerAction() {
  if (statusBanner.value?.action === 'reauth') {
    clearSidebarAuthToken(true);
    redirectToWecomOAuth(true);
    return;
  }
  initialize();
}

async function handleSearch() {
  const q = searchKeyword.value.trim();
  if (!q) {
    ElMessage.warning('请输入手机号、昵称、狗狗名字或订单号');
    return;
  }
  searching.value = true;
  hasSearched.value = true;
  try {
    const res = await wecomSidebarApi.searchCustomers(q);
    searchResults.value = res.items || [];
  } catch (error: any) {
    if (handleAuthExpiredIfNeeded(error)) return;
    ElMessage.error(error?.message || '查找顾客失败');
  } finally {
    searching.value = false;
  }
}

async function handleSelectCustomer(item: SidebarCustomerSearchItem) {
  bindingCustomerId.value = item.id;
  try {
    resetTransientComposerState();
    if (currentExternalUserId.value) {
      profile.value = await wecomSidebarApi.bindCustomer({
        externalUserId: currentExternalUserId.value,
        customerId: item.id,
        entry: currentEntry.value,
        wechatNickname: profile.value?.wechatProfile?.nickname ?? null,
        wechatAvatar: profile.value?.wechatProfile?.avatar ?? null,
      });
      ElMessage.success(`已关联顾客「${item.nickname}」`);
    } else {
      manualCustomerId.value = item.id;
      await loadProfile();
    }
    activeTab.value = 'dogs';
  } catch (error: any) {
    if (handleAuthExpiredIfNeeded(error)) return;
    ElMessage.error(error?.message || '操作失败');
  } finally {
    bindingCustomerId.value = null;
  }
}

function hasAllergyOrPicky(dog: SidebarDogView) {
  return (
    dog.allergyRecords.length > 0 ||
    Boolean(dog.allergyFoods) ||
    Boolean(dog.pickyFoods)
  );
}

function formatPlanStatus(status: string) {
  const map: Record<string, string> = {
    ACTIVE: '进行中',
    MAINTENANCE: '维持期',
    PAUSED: '已暂停',
  };
  return map[status] || status;
}

function formatMoney(val: number) {
  return Number(val || 0).toFixed(2).replace(/\.00$/, '');
}

function formatDateTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}`;
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success(`${label}已复制`);
  } catch {
    ElMessage.warning(`请长按手动复制${label}`);
  }
}

async function sendTextToCurrentChat(content: string) {
  const text = content.trim();
  if (!text) return;

  if (canSendToChat.value) {
    try {
      await ww.sendChatMessage({
        msgtype: 'text' as any,
        enterChat: true,
        text: { content: text },
      });
      ElMessage.success('已发送到当前聊天输入框');
      return;
    } catch {
      await copyText(text, '回复内容');
      return;
    }
  }
  await copyText(text, '回复内容');
}

async function sendInviteFriendText() {
  await sendTextToCurrentChat(inviteFriendDraft.value);
}

function openRecallInAiTab() {
  activeTab.value = 'ai';
}

function applyQuickIntent(intent: string) {
  staffIntent.value = intent;
  void handleGenerateDrafts();
}

function applyRecallTemplate(tpl: { title: string; body: string }) {
  recallTitle.value = tpl.title;
  recallBody.value = tpl.body;
}

async function handleGenerateDrafts() {
  generatingDrafts.value = true;
  try {
    const res = await wecomSidebarApi.generateAiDrafts({
      externalUserId: currentExternalUserId.value || undefined,
      customerId:
        profile.value?.customer?.id || manualCustomerId.value || undefined,
      entry: currentEntry.value,
      staffIntent: staffIntent.value.trim() || undefined,
    });
    aiDrafts.value = res.drafts || [];
    draftHighlights.value = res.contextHighlights || [];
    ElMessage.success(`已生成 ${aiDrafts.value.length} 条回复草稿`);
  } catch (error: any) {
    if (handleAuthExpiredIfNeeded(error)) return;
    ElMessage.error(error?.message || '生成回复草稿失败，请稍后重试');
  } finally {
    generatingDrafts.value = false;
  }
}

async function handleSendRecall() {
  const customerId = profile.value?.customer?.id;
  if (!customerId) {
    ElMessage.warning('请先关联小程序顾客');
    return;
  }
  if (!recallTitle.value.trim() || !recallBody.value.trim()) {
    ElMessage.warning('请填写站内信标题和内容');
    return;
  }
  sendingRecall.value = true;
  try {
    await wecomSidebarApi.sendRecallMessage({
      customerId,
      title: recallTitle.value.trim(),
      body: recallBody.value.trim(),
    });
    ElMessage.success('已发送小程序站内信，顾客打开小程序就能看到');
  } catch (error: any) {
    if (handleAuthExpiredIfNeeded(error)) return;
    ElMessage.error(error?.message || '发送站内信失败');
  } finally {
    sendingRecall.value = false;
  }
}

onMounted(initialize);
</script>

<style scoped>
.sidebar-shell {
  min-height: 100vh;
  background: #f5f6f8;
  color: #1f2937;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Helvetica Neue', sans-serif;
  padding-bottom: 24px;
}

.sidebar-topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
}

.brand-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.brand-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #c96a2b;
}

.brand-title {
  font-size: 14px;
  font-weight: 700;
  color: #111827;
}

.entry-pill {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
}

.icon-btn {
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #374151;
  border-radius: 6px;
  font-size: 12px;
  padding: 4px 10px;
  cursor: pointer;
}

.icon-btn:disabled {
  opacity: 0.6;
}

.status-banner {
  margin: 10px 12px 0;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.5;
}

.status-banner.info {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e40af;
}

.status-banner.warning {
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
}

.status-banner.error {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
}

.status-banner-title {
  font-weight: 600;
}

.status-banner-desc {
  margin-top: 2px;
  opacity: 0.9;
}

.banner-action-btn {
  margin-top: 8px;
  border: none;
  border-radius: 6px;
  background: #111827;
  color: #ffffff;
  padding: 5px 12px;
  font-size: 12px;
  cursor: pointer;
}

.loading-box {
  padding: 56px 16px;
  text-align: center;
  color: #6b7280;
  font-size: 13px;
}

.spinner {
  width: 24px;
  height: 24px;
  margin: 0 auto 10px;
  border: 3px solid #e5e7eb;
  border-top-color: #c96a2b;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.sidebar-body {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.customer-card,
.unmatched-card,
.dog-card,
.order-card,
.timeline-card,
.search-card,
.search-result-item,
.empty-card {
  background: #ffffff;
  border-radius: 12px;
  padding: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
}

.customer-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.avatar-img,
.avatar-fallback {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  object-fit: cover;
  flex: 0 0 auto;
}

.avatar-img.small {
  width: 36px;
  height: 36px;
}

.avatar-fallback {
  background: #fde68a;
  color: #92400e;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 16px;
}

.customer-meta {
  flex: 1;
  min-width: 0;
}

.customer-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.customer-name {
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}

.customer-sub,
.customer-wechat {
  margin-top: 2px;
  font-size: 12px;
  color: #6b7280;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.match-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #047857;
}

.mini-tag {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
}

.mini-tag.warn {
  background: #fef3c7;
  color: #92400e;
}

.mini-tag.info {
  background: #eff6ff;
  color: #1d4ed8;
}

.mini-tag.danger {
  background: #fee2e2;
  color: #b91c1c;
}

.switch-btn {
  flex: 0 0 auto;
  border: 1px solid #e5e7eb;
  background: #f9fafb;
  color: #374151;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
  cursor: pointer;
}

.address-line {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #e5e7eb;
  font-size: 12px;
  color: #4b5563;
  line-height: 1.4;
}

.stats-grid {
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  background: #f9fafb;
  border-radius: 8px;
  padding: 8px 6px;
}

.stat-cell {
  text-align: center;
}

.stat-val {
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}

.stat-lbl {
  margin-top: 2px;
  font-size: 11px;
  color: #6b7280;
}

.unmatched-head {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.unmatched-title {
  font-size: 14px;
  font-weight: 600;
}

.unmatched-desc {
  margin-top: 4px;
  font-size: 12px;
  color: #6b7280;
  line-height: 1.5;
}

.tab-bar {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 3px;
  background: #e5e7eb;
  padding: 3px;
  border-radius: 10px;
}

.tab-btn {
  border: none;
  background: transparent;
  color: #4b5563;
  border-radius: 8px;
  padding: 7px 4px;
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  cursor: pointer;
}

.tab-btn.active {
  background: #ffffff;
  color: #c96a2b;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.tab-count {
  font-size: 10px;
  background: #f3f4f6;
  color: #6b7280;
  padding: 0 5px;
  border-radius: 999px;
}

.tab-btn.active .tab-count {
  background: #fff7ed;
  color: #c96a2b;
}

.card-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.empty-card {
  text-align: center;
  color: #6b7280;
  font-size: 13px;
  padding: 24px 12px;
}

.dog-name-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.dog-name {
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}

.dog-breed {
  font-size: 12px;
  color: #6b7280;
}

.dog-facts {
  margin-top: 3px;
  font-size: 12px;
  color: #4b5563;
}

.alert-strip {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
}

.danger-strip {
  background: #fef2f2;
  border: 1px solid #fecaca;
}

.plan-strip {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
}

.note-strip {
  background: #fffbeb;
  border: 1px solid #fde68a;
}

.strip-label {
  font-weight: 600;
  margin-bottom: 4px;
  color: #111827;
}

.danger-strip .strip-label {
  color: #b91c1c;
}

.strip-text {
  color: #374151;
  line-height: 1.5;
  white-space: pre-wrap;
}

.chip-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.allergy-chip,
.picky-chip {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
}

.allergy-chip {
  background: #fee2e2;
  color: #991b1b;
}

.allergy-chip em {
  font-style: normal;
  font-size: 10px;
}

.picky-chip {
  background: #ffedd5;
  color: #9a3412;
}

.info-block {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid #f3f4f6;
}

.block-title {
  font-size: 11px;
  font-weight: 600;
  color: #6b7280;
  margin-bottom: 4px;
}

.block-text {
  font-size: 12px;
  color: #374151;
  line-height: 1.5;
}

.sub-row {
  display: flex;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
  margin-top: 2px;
}

.sub-date {
  flex: 0 0 auto;
  color: #9ca3af;
  font-variant-numeric: tabular-nums;
}

.sub-main {
  color: #374151;
}

.order-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.order-tags {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cat-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
  background: #f3f4f6;
  color: #374151;
}

.status-tag {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 600;
}

.tone-primary {
  background: #eff6ff;
  color: #1d4ed8;
}

.tone-success {
  background: #ecfdf5;
  color: #047857;
}

.tone-warning {
  background: #fffbeb;
  color: #b45309;
}

.tone-danger {
  background: #fef2f2;
  color: #b91c1c;
}

.tone-info {
  background: #f3f4f6;
  color: #6b7280;
}

.order-amount {
  font-size: 14px;
  font-weight: 700;
  color: #111827;
}

.order-summary {
  margin-top: 6px;
  font-size: 13px;
  font-weight: 500;
  color: #1f2937;
  line-height: 1.45;
}

.order-meta {
  margin-top: 4px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  color: #6b7280;
}

.tracking-row {
  margin-top: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  background: #f9fafb;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.tracking-text {
  font-size: 12px;
  color: #374151;
  word-break: break-all;
}

.copy-mini-btn {
  flex: 0 0 auto;
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #374151;
  border-radius: 5px;
  font-size: 11px;
  padding: 2px 8px;
  cursor: pointer;
}

.timeline-item {
  display: flex;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid #f3f4f6;
}

.timeline-item:last-child {
  border-bottom: none;
}

.timeline-dot {
  width: 7px;
  height: 7px;
  margin-top: 6px;
  border-radius: 50%;
  background: #c96a2b;
  flex: 0 0 auto;
}

.timeline-label {
  font-size: 13px;
  color: #1f2937;
  line-height: 1.4;
}

.timeline-time {
  margin-top: 2px;
  font-size: 11px;
  color: #9ca3af;
}

.search-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}

.search-row {
  display: flex;
  gap: 6px;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  outline: none;
}

.search-input:focus {
  border-color: #c96a2b;
}

.search-btn {
  flex: 0 0 auto;
  border: none;
  background: #c96a2b;
  color: #ffffff;
  border-radius: 8px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.search-tip {
  margin-top: 8px;
  font-size: 12px;
  color: #6b7280;
  line-height: 1.5;
}

.search-result-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.sr-main {
  min-width: 0;
  flex: 1;
}

.sr-name {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
}

.sr-phone {
  margin-left: 6px;
  font-weight: 400;
  font-size: 12px;
  color: #6b7280;
}

.sr-sub {
  margin-top: 3px;
  font-size: 11px;
  color: #6b7280;
}

.bind-btn {
  flex: 0 0 auto;
  border: none;
  background: #111827;
  color: #ffffff;
  border-radius: 7px;
  padding: 6px 10px;
  font-size: 12px;
  cursor: pointer;
}

.bind-btn:disabled {
  opacity: 0.6;
}

.kf-window-bar {
  border-radius: 10px;
  padding: 9px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.kf-window-bar.ok {
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
}

.kf-window-bar.warn {
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
}

.kf-window-bar.danger {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
}

.kf-window-main {
  min-width: 0;
  flex: 1;
}

.kf-window-title {
  font-size: 12px;
  font-weight: 700;
}

.kf-window-sub {
  margin-top: 2px;
  font-size: 11px;
  opacity: 0.9;
  line-height: 1.4;
}

.kf-window-actions {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 0 0 auto;
}

.mini-action-btn {
  border: 1px solid currentColor;
  background: rgba(255, 255, 255, 0.75);
  color: inherit;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.mini-action-btn.primary {
  border-color: #111827;
  background: #111827;
  color: #ffffff;
}

.ai-box-card,
.draft-card,
.toolkit-card {
  background: #ffffff;
  border-radius: 12px;
  padding: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
}

.ai-title,
.toolkit-title {
  font-size: 14px;
  font-weight: 700;
  color: #111827;
}

.ai-sub {
  margin-top: 3px;
  font-size: 11px;
  color: #6b7280;
  line-height: 1.45;
}

.intent-textarea,
.recall-input {
  width: 100%;
  box-sizing: border-box;
  margin-top: 8px;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12px;
  font-family: inherit;
  outline: none;
  resize: vertical;
}

.intent-textarea:focus,
.recall-input:focus {
  border-color: #c96a2b;
}

.quick-intent-row {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.intent-chip {
  border: 1px solid #e5e7eb;
  background: #f9fafb;
  color: #374151;
  border-radius: 999px;
  padding: 4px 9px;
  font-size: 11px;
  cursor: pointer;
}

.generate-btn {
  margin-top: 10px;
  width: 100%;
  border: none;
  background: linear-gradient(135deg, #c96a2b, #a85118);
  color: #ffffff;
  border-radius: 9px;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.generate-btn:disabled {
  opacity: 0.65;
}

.highlight-tags {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.highlight-tag {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 999px;
  background: #f3f4f6;
  color: #4b5563;
}

.draft-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.draft-style-tag {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: #fff7ed;
  color: #c2410c;
}

.draft-reason {
  font-size: 11px;
  color: #6b7280;
}

.draft-content {
  margin-top: 8px;
  font-size: 13px;
  color: #111827;
  line-height: 1.55;
  white-space: pre-wrap;
}

.draft-actions {
  margin-top: 10px;
  display: flex;
  gap: 8px;
}

.send-chat-btn {
  flex: 1;
  border: none;
  background: #111827;
  color: #ffffff;
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.copy-outline-btn {
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #374151;
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 12px;
  cursor: pointer;
}

.toolkit-block {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #f3f4f6;
}

.toolkit-label {
  font-size: 12px;
  font-weight: 600;
  color: #374151;
}

.toolkit-preview {
  margin-top: 6px;
  padding: 8px;
  border-radius: 8px;
  background: #f9fafb;
  font-size: 12px;
  color: #4b5563;
  line-height: 1.5;
}

.toolkit-btn-row {
  margin-top: 8px;
}

.toolkit-muted {
  margin-top: 6px;
  font-size: 12px;
  color: #9ca3af;
}

.recall-send-btn {
  margin-top: 8px;
  width: 100%;
  border: none;
  background: #1e3a2f;
  color: #ffffff;
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.recall-send-btn:disabled {
  opacity: 0.65;
}
</style>
