<template>
  <div class="customer-funnel-board">
    <!-- 顶部统一筛选栏 -->
    <el-card class="filter-card" shadow="never">
      <div class="filter-bar">
        <div class="filter-left">
          <div class="board-title">顾客全触点转化与卡点看板</div>
          <div class="board-subtitle">
            默认仅统计线上正式版真实顾客（自动剔除员工、管理员、普通用户测试模式及内部自用单）
          </div>
        </div>
        <div class="filter-controls">
          <el-radio-group v-model="envVersion" size="small" @change="onEnvChange">
            <el-radio-button label="release">正式版</el-radio-button>
            <el-radio-button label="trial">体验版</el-radio-button>
          </el-radio-group>

          <el-select
            v-model="userType"
            size="small"
            style="width: 108px"
            @change="loadAll"
          >
            <el-option label="全部顾客" value="all" />
            <el-option label="区间新客" value="new" />
            <el-option label="老客回访" value="returning" />
          </el-select>

          <el-select
            v-model="entryChannel"
            size="small"
            style="width: 128px"
            @change="loadAll"
          >
            <el-option label="全部入口" value="" />
            <el-option label="直接进入" value="direct" />
            <el-option label="好友分享" value="share_friend" />
            <el-option label="朋友圈" value="share_timeline" />
            <el-option label="服务通知" value="service_notice" />
            <el-option label="企微卡片" value="wecom_card" />
            <el-option label="扫码进入" value="qrcode" />
          </el-select>

          <el-date-picker
            v-model="range"
            type="daterange"
            size="small"
            value-format="YYYY-MM-DD"
            unlink-panels
            style="width: 240px"
            @change="loadAll"
          />

          <el-button type="primary" size="small" :loading="loading" @click="loadAll">
            刷新
          </el-button>
        </div>
      </div>
    </el-card>

    <!-- 顶部核心健康指标 -->
    <el-row :gutter="14" class="kpi-grid">
      <el-col :xs="12" :sm="8" :lg="4">
        <el-card shadow="hover">
          <div class="kpi-item">
            <span class="kpi-label">活跃访客数</span>
            <span class="kpi-value">{{ overview?.kpis.activeVisitors ?? 0 }}</span>
            <span class="kpi-sub">已登录 {{ overview?.kpis.loggedInCustomers ?? 0 }} 人</span>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :lg="4">
        <el-card shadow="hover">
          <div class="kpi-item">
            <span class="kpi-label">访问会话数</span>
            <span class="kpi-value">{{ overview?.kpis.sessions ?? 0 }}</span>
            <span class="kpi-sub">原始事件 {{ overview?.kpis.totalEvents ?? 0 }} 条</span>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :lg="4">
        <el-card shadow="hover">
          <div class="kpi-item">
            <span class="kpi-label">接口 / 传图报错</span>
            <span class="kpi-value kpi-value--danger">
              {{ (overview?.kpis.apiErrorCount ?? 0) + (overview?.kpis.uploadErrorCount ?? 0) }}
            </span>
            <span class="kpi-sub">
              接口 {{ overview?.kpis.apiErrorCount ?? 0 }} · 传图 {{ overview?.kpis.uploadErrorCount ?? 0 }}
            </span>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :lg="4">
        <el-card shadow="hover">
          <div class="kpi-item">
            <span class="kpi-label">慢加载 / 登录闪断</span>
            <span class="kpi-value kpi-value--warn">
              {{ (overview?.kpis.slowPageCount ?? 0) + (overview?.kpis.authExpiredCount ?? 0) }}
            </span>
            <span class="kpi-sub">
              慢请求 {{ overview?.kpis.slowPageCount ?? 0 }} · 过期 {{ overview?.kpis.authExpiredCount ?? 0 }}
            </span>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :lg="4">
        <el-card shadow="hover">
          <div class="kpi-item">
            <span class="kpi-label">售后 / 建议反馈</span>
            <span class="kpi-value">
              {{ (overview?.kpis.aftersaleCount ?? 0) + (overview?.kpis.feedbackCount ?? 0) }}
            </span>
            <span class="kpi-sub">
              售后 {{ overview?.kpis.aftersaleCount ?? 0 }} · 反馈 {{ overview?.kpis.feedbackCount ?? 0 }}
            </span>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :lg="4">
        <el-card shadow="hover">
          <div class="kpi-item">
            <span class="kpi-label">已自动剔除内部测试</span>
            <span class="kpi-value kpi-value--muted">
              {{ overview?.kpis.internalExcludedEvents ?? 0 }}
            </span>
            <span class="kpi-sub">员工/管理员/测试模式</span>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <!-- 四块轻量视图 -->
    <el-tabs v-model="activeTab" class="board-tabs" @tab-change="onTabChange">
      <!-- 1. 十大核心漏斗 -->
      <el-tab-pane label="十大核心链路漏斗" name="funnels">
        <el-row :gutter="16">
          <el-col
            v-for="funnel in overview?.funnels || []"
            :key="funnel.funnelKey"
            :xs="24"
            :lg="12"
            class="funnel-col"
          >
            <el-card shadow="hover" class="funnel-card">
              <template #header>
                <div class="funnel-head">
                  <span class="funnel-title">{{ funnel.label }}</span>
                  <div class="funnel-badges">
                    <el-tag v-if="funnel.lowSample" size="small" type="info">
                      样本较少 · 仅观察
                    </el-tag>
                    <el-tag size="small" type="success">
                      即时 {{ funnel.conversionRateImmediate }}%
                    </el-tag>
                    <el-tag size="small" type="warning">
                      7日归因 {{ funnel.conversionRate7d }}%
                    </el-tag>
                  </div>
                </div>
              </template>

              <el-table :data="funnel.steps" size="small" stripe>
                <el-table-column prop="label" label="步骤" min-width="150" />
                <el-table-column prop="immediateUsers" label="当期人数" width="84" align="right" />
                <el-table-column prop="attributed7dUsers" label="7日归因" width="84" align="right" />
                <el-table-column label="步进转化" width="88" align="right">
                  <template #default="{ row }">
                    {{ row.stepRateImmediate ?? 0 }}%
                  </template>
                </el-table-column>
                <el-table-column label="总转化(7日)" width="96" align="right">
                  <template #default="{ row }">
                    {{ row.overallRate7d ?? 0 }}%
                  </template>
                </el-table-column>
              </el-table>
            </el-card>
          </el-col>
        </el-row>
      </el-tab-pane>

      <!-- 2. 卡点排行、客服闭环与三通道通知 -->
      <el-tab-pane label="卡点排行 · 企微客服 · 通知触达" name="frictions">
        <el-row :gutter="16">
          <el-col :xs="24" :lg="12" class="section-col">
            <el-card shadow="hover">
              <template #header>企业微信客服闭环</template>
              <div v-if="overview" class="metric-kv-grid">
                <div class="kv">
                  <span>客服点击总次数</span>
                  <strong>{{ overview.wecomCsStats.totalClicks }}</strong>
                </div>
                <div class="kv">
                  <span>未登录游客售前点击</span>
                  <strong>{{ overview.wecomCsStats.guestPreSalesClicks }}</strong>
                </div>
                <div class="kv">
                  <span>企微新建会话 / 真开口</span>
                  <strong>
                    {{ overview.wecomCsStats.conversationsCreated }} /
                    {{ overview.wecomCsStats.conversationsWithInboundMessage }}
                  </strong>
                </div>
                <div class="kv">
                  <span>点「加企业微信好友」</span>
                  <strong>{{ overview.wecomCsStats.addWecomFriendClicks }}</strong>
                </div>
                <div class="kv">
                  <span>客服回跳小程序</span>
                  <strong>{{ overview.wecomCsStats.returnRedirectCount }}</strong>
                </div>
                <div class="kv">
                  <span>超 48 小时断联风险</span>
                  <strong class="text-warn">{{ overview.wecomCsStats.expired48hConversations }}</strong>
                </div>
              </div>
              <el-divider />
              <div class="sub-heading">高频点击客服页面</div>
              <el-table :data="overview?.wecomCsStats.topClickPages || []" size="small">
                <el-table-column prop="pagePath" label="页面" />
                <el-table-column prop="count" label="点击次数" width="90" align="right" />
              </el-table>
              <div class="sub-heading" style="margin-top: 12px">客服高频提问主题（脱敏聚合）</div>
              <el-table :data="overview?.wecomCsStats.topFaqTopics || []" size="small">
                <el-table-column prop="title" label="问题主题" />
                <el-table-column prop="hitCount" label="频次" width="70" align="right" />
              </el-table>
            </el-card>
          </el-col>

          <el-col :xs="24" :lg="12" class="section-col">
            <el-card shadow="hover">
              <template #header>三通道通知触达与召回（订阅 × 站内信 × 日历）</template>
              <div v-if="overview" class="metric-kv-grid">
                <div class="kv">
                  <span>订阅弹窗允许率（永久拒收 {{ overview.notificationStats.frontendSubscribeAuth.ban ?? 0 }}）</span>
                  <strong>
                    {{ overview.notificationStats.frontendSubscribeAuth.acceptRate }}%
                    ({{ overview.notificationStats.frontendSubscribeAuth.accept }}/{{ overview.notificationStats.frontendSubscribeAuth.total }})
                  </strong>
                </div>
                <div class="kv">
                  <span>手机日历写入成功率</span>
                  <strong>
                    {{ overview.notificationStats.phoneCalendarAuth.successRate }}%
                    ({{ overview.notificationStats.phoneCalendarAuth.success }}/{{ overview.notificationStats.phoneCalendarAuth.total }})
                  </strong>
                </div>
                <div class="kv">
                  <span>订阅消息：实发 / 未订阅跳过 / 报错</span>
                  <strong>
                    {{ overview.notificationStats.backendSubscribeDelivery.sent }} /
                    <span class="text-warn">{{ overview.notificationStats.backendSubscribeDelivery.skippedUnsubscribed }}</span> /
                    <span class="text-danger">{{ overview.notificationStats.backendSubscribeDelivery.failed }}</span>
                  </strong>
                </div>
                <div class="kv">
                  <span>站内信已读率</span>
                  <strong>
                    {{ overview.notificationStats.inboxMessages.readRate }}%
                    ({{ overview.notificationStats.inboxMessages.readCount }}/{{ overview.notificationStats.inboxMessages.totalSent }})
                  </strong>
                </div>
                <div class="kv">
                  <span>服务通知冷启回流</span>
                  <strong>{{ overview.notificationStats.recallVisits.fromServiceNotice }}</strong>
                </div>
                <div class="kv">
                  <span>站内信点击回流</span>
                  <strong>{{ overview.notificationStats.recallVisits.fromInboxClick }}</strong>
                </div>
              </div>
              <el-divider />
              <div class="sub-heading">按业务场景送达明细</div>
              <el-table
                :data="overview?.notificationStats.backendSubscribeDelivery.byScene || []"
                size="small"
              >
                <el-table-column prop="scene" label="场景" />
                <el-table-column prop="total" label="应发" width="65" align="right" />
                <el-table-column prop="sent" label="实发" width="65" align="right" />
                <el-table-column prop="skippedUnsubscribed" label="未订阅跳过" width="90" align="right" />
                <el-table-column prop="deliveryRate" label="送达率%" width="80" align="right" />
              </el-table>
            </el-card>
          </el-col>
        </el-row>

        <el-row :gutter="16" style="margin-top: 16px">
          <el-col :xs="24" :lg="12" class="section-col">
            <el-card shadow="hover">
              <template #header>高频交互卡点 & 首页搜出 0 结果</template>
              <el-table :data="overview?.frictions.topFrictionSignals || []" size="small">
                <el-table-column prop="key" label="卡点信号" />
                <el-table-column prop="uniqueUsers" label="影响人数" width="85" align="right" />
                <el-table-column prop="count" label="次数" width="75" align="right" />
              </el-table>
              <div class="sub-heading" style="margin-top: 12px">
                首页搜菜无结果关键词
                <span v-if="overview?.frictions.searchSummary" class="text-muted" style="font-weight: 400; margin-left: 6px">
                  （0 结果率 {{ overview.frictions.searchSummary.zeroResultRate }}% · {{ overview.frictions.searchSummary.zeroResultSearches }}/{{ overview.frictions.searchSummary.totalSearches }}）
                </span>
              </div>
              <el-table :data="overview?.frictions.topZeroResultSearches || []" size="small">
                <el-table-column prop="key" label="搜索词 / 组合" />
                <el-table-column prop="uniqueUsers" label="人数" width="75" align="right" />
                <el-table-column prop="count" label="次数" width="75" align="right" />
              </el-table>
            </el-card>
          </el-col>

          <el-col :xs="24" :lg="12" class="section-col">
            <el-card shadow="hover">
              <template #header>高频接口/传图报错 & 高频退出终点页</template>
              <el-table :data="overview?.frictions.topApiErrors || []" size="small">
                <el-table-column prop="key" label="接口报错" />
                <el-table-column prop="uniqueUsers" label="人数" width="75" align="right" />
                <el-table-column prop="count" label="次数" width="75" align="right" />
              </el-table>
              <div class="sub-heading" style="margin-top: 12px">传图报错排行（头像 / 售后 / AI 识单）</div>
              <el-table :data="overview?.frictions.topUploadErrors || []" size="small">
                <el-table-column prop="key" label="上传接口与原因" />
                <el-table-column prop="uniqueUsers" label="人数" width="75" align="right" />
                <el-table-column prop="count" label="次数" width="75" align="right" />
              </el-table>
              <div class="sub-heading" style="margin-top: 12px">顾客最后离开前停留最多的页面</div>
              <el-table :data="overview?.frictions.topExitPages || []" size="small">
                <el-table-column prop="pagePath" label="页面" />
                <el-table-column prop="sessions" label="退出会话" width="90" align="right" />
                <el-table-column prop="uniqueUsers" label="人数" width="75" align="right" />
              </el-table>
            </el-card>
          </el-col>
        </el-row>

        <el-row :gutter="16" style="margin-top: 16px">
          <el-col :xs="24" :lg="12" class="section-col">
            <el-card shadow="hover">
              <template #header>微信原生组件失败 & 慢页面/慢接口排行</template>
              <div class="sub-heading">微信原生组件失败（支付 / 收货 / 物流 / 地址导入）</div>
              <el-table :data="overview?.frictions.topWechatNativeFailures || []" size="small">
                <el-table-column prop="key" label="组件与结果" />
                <el-table-column prop="uniqueUsers" label="人数" width="75" align="right" />
                <el-table-column prop="count" label="次数" width="75" align="right" />
              </el-table>
              <div class="sub-heading" style="margin-top: 12px">慢加载页面 / 慢接口（≥ 3 秒）</div>
              <el-table :data="overview?.frictions.topSlowPages || []" size="small">
                <el-table-column prop="key" label="页面或接口" />
                <el-table-column prop="uniqueUsers" label="人数" width="75" align="right" />
                <el-table-column prop="count" label="次数" width="75" align="right" />
              </el-table>
            </el-card>
          </el-col>

          <el-col :xs="24" :lg="12" class="section-col">
            <el-card shadow="hover">
              <template #header>AI 识单表现 & 流量入口分布</template>
              <div class="sub-heading">AI 拍照识单信号（化验单 / 疫苗本 / 过敏报告）</div>
              <el-table :data="overview?.frictions.topAiScanSignals || []" size="small">
                <el-table-column prop="key" label="识单阶段与类型" />
                <el-table-column prop="uniqueUsers" label="人数" width="75" align="right" />
                <el-table-column prop="count" label="次数" width="75" align="right" />
              </el-table>
              <div class="sub-heading" style="margin-top: 12px">进入小程序渠道分布</div>
              <el-table :data="overview?.entryChannelBreakdown || []" size="small">
                <el-table-column prop="entryChannel" label="入口渠道" />
                <el-table-column prop="uniqueUsers" label="活跃人数" width="90" align="right" />
              </el-table>
            </el-card>
          </el-col>
        </el-row>
      </el-tab-pane>

      <!-- 3. 异常访客时间线抽检 -->
      <el-tab-pane label="异常访客时间线抽检" name="sessions">
        <el-card shadow="never">
          <div class="session-toolbar">
            <el-radio-group v-model="sessionFilterType" size="small" @change="loadSessions">
              <el-radio-button label="all">全部异常</el-radio-button>
              <el-radio-button label="error">仅看报错/闪断</el-radio-button>
              <el-radio-button label="friction">仅看交互受阻</el-radio-button>
              <el-radio-button label="cs">找过客服</el-radio-button>
            </el-radio-group>
            <el-button size="small" :loading="sessionsLoading" @click="loadSessions">刷新个案</el-button>
          </div>

          <el-table :data="anomalySessions" v-loading="sessionsLoading" size="small" stripe>
            <el-table-column label="访客身份" min-width="160">
              <template #default="{ row }">
                <div v-if="row.customerId">
                  <el-link type="primary" :underline="false" @click="openCustomerList(row.customerNickname)">
                    <strong>{{ row.customerNickname || '已登录顾客' }}</strong>
                  </el-link>
                  <div v-if="row.dogs.length" class="dog-links">
                    <el-link
                      v-for="d in row.dogs"
                      :key="d.id"
                      type="primary"
                      :underline="false"
                      @click="openDog(d.id)"
                    >
                      {{ d.name }}
                    </el-link>
                  </div>
                </div>
                <span v-else class="text-muted">
                  匿名访客 {{ (row.visitorId || row.sessionId).slice(-8) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column prop="entryChannel" label="来源" width="100" />
            <el-table-column label="异常摘要" min-width="240">
              <template #default="{ row }">
                <el-tag
                  v-for="(h, idx) in row.highlights"
                  :key="idx"
                  size="small"
                  :type="row.errorCount > 0 ? 'danger' : 'warning'"
                  style="margin: 2px 4px 2px 0"
                >
                  {{ h }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="latestAt" label="最近时间" width="165">
              <template #default="{ row }">{{ formatDateTime(row.latestAt) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="110" fixed="right">
              <template #default="{ row }">
                <el-button type="primary" link size="small" @click="openTimeline(row.sessionId)">
                  查看时间线
                </el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-tab-pane>

      <!-- 4. AI 诊断周报与跨周优化复盘台账 -->
      <el-tab-pane label="AI 诊断周报与优化台账" name="ledger">
        <el-row :gutter="16">
          <el-col :xs="24" :lg="10">
            <el-card shadow="hover">
              <template #header>历次 AI 周度体检报告</template>
              <el-empty v-if="reports.length === 0" description="暂无诊断周报（每周一自动生成，或随时口头召唤 Agent 生成）" />
              <div v-else class="report-list">
                <div
                  v-for="rep in reports"
                  :key="rep.id"
                  class="report-card"
                  :class="{ 'is-active': selectedReport?.id === rep.id }"
                  @click="selectedReport = rep"
                >
                  <div class="report-card__title">{{ rep.title }}</div>
                  <div class="report-card__meta">
                    {{ formatDateTime(rep.createdAt) }} · {{ rep.items.length }} 条建议
                  </div>
                  <div class="report-card__summary">{{ rep.executiveSummary }}</div>
                </div>
              </div>
            </el-card>

            <el-card v-if="selectedReport" shadow="hover" style="margin-top: 16px">
              <template #header>{{ selectedReport.title }}</template>
              <pre class="report-markdown">{{ selectedReport.reportMarkdown }}</pre>
            </el-card>
          </el-col>

          <el-col :xs="24" :lg="14">
            <el-card shadow="hover">
              <template #header>
                <div class="funnel-head">
                  <span>跨周优化复盘台账</span>
                  <el-select
                    v-model="ledgerStatusFilter"
                    size="small"
                    style="width: 130px"
                    @change="loadLedger"
                  >
                    <el-option label="全部状态" value="" />
                    <el-option label="待拍板" value="OPEN" />
                    <el-option label="已采纳待改" value="ADOPTED" />
                    <el-option label="已改上线" value="SHIPPED" />
                    <el-option label="观察中" value="MONITORING" />
                    <el-option label="刻意不改" value="DISMISSED" />
                  </el-select>
                </div>
              </template>

              <el-table :data="optimizationItems" v-loading="ledgerLoading" size="small" stripe>
                <el-table-column prop="priority" label="级别" width="60" />
                <el-table-column label="问题与建议" min-width="240">
                  <template #default="{ row }">
                    <div><strong>{{ row.title }}</strong></div>
                    <div class="ledger-desc">{{ row.problemSummary }}</div>
                    <div class="ledger-action">建议：{{ row.proposedAction }}</div>
                    <div v-if="row.decisionNote" class="ledger-note">
                      备注：{{ row.decisionNote }}
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="状态" width="95">
                  <template #default="{ row }">
                    <el-tag :type="statusTagType(row.status)" size="small">
                      {{ statusLabel(row.status) }}
                    </el-tag>
                    <div v-if="row.shippedAppVersion" class="text-muted" style="font-size: 11px">
                      {{ row.shippedAppVersion }}
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="拍板操作" width="175" fixed="right">
                  <template #default="{ row }">
                    <el-button
                      v-if="row.status === 'OPEN'"
                      type="primary"
                      link
                      size="small"
                      @click="markLedgerStatus(row, 'ADOPTED')"
                    >
                      采纳
                    </el-button>
                    <el-button
                      v-if="row.status !== 'SHIPPED'"
                      type="success"
                      link
                      size="small"
                      @click="markShipped(row)"
                    >
                      标已上线
                    </el-button>
                    <el-button
                      v-if="row.status !== 'DISMISSED'"
                      type="info"
                      link
                      size="small"
                      @click="markDismissed(row)"
                    >
                      刻意不改
                    </el-button>
                  </template>
                </el-table-column>
              </el-table>
            </el-card>
          </el-col>
        </el-row>
      </el-tab-pane>
    </el-tabs>

    <!-- 单客异常时间线抽屉 -->
    <el-drawer
      v-model="timelineVisible"
      title="异常访客完整操作时间线"
      size="560px"
    >
      <div v-loading="timelineLoading">
        <template v-if="timelineDetail">
          <el-descriptions :column="2" size="small" border style="margin-bottom: 16px">
            <el-descriptions-item label="身份">
              <el-link
                v-if="timelineDetail.customerProfile"
                type="primary"
                :underline="false"
                @click="openCustomerList(timelineDetail.customerProfile.nickname)"
              >
                {{ timelineDetail.customerProfile.nickname || '已登录顾客' }}
              </el-link>
              <span v-else>匿名访客</span>
            </el-descriptions-item>
            <el-descriptions-item label="入口渠道">
              {{ timelineDetail.entryChannel }}
            </el-descriptions-item>
            <el-descriptions-item label="环境 / 版本">
              {{ timelineDetail.envVersion }} / {{ timelineDetail.appVersion || '-' }}
            </el-descriptions-item>
            <el-descriptions-item label="动作数">
              {{ timelineDetail.eventCount }} 条
            </el-descriptions-item>
          </el-descriptions>

          <div
            v-if="timelineDetail.customerProfile?.dogs.length"
            class="profile-links"
          >
            <span>关联狗狗：</span>
            <el-link
              v-for="d in timelineDetail.customerProfile.dogs"
              :key="d.id"
              type="primary"
              style="margin-right: 10px"
              @click="openDog(d.id)"
            >
              {{ d.name }} ({{ d.currentWeightKg }}kg)
            </el-link>
          </div>

          <div
            v-if="timelineDetail.customerProfile?.recentOrders.length"
            class="profile-links"
          >
            <span>近期鲜食/试吃单：</span>
            <el-link
              v-for="o in timelineDetail.customerProfile.recentOrders"
              :key="o.id"
              type="primary"
              style="margin-right: 10px"
              @click="openOrder(o.id)"
            >
              {{ o.orderNo || o.id.slice(0, 8) }} ({{ o.status }})
            </el-link>
          </div>

          <div
            v-if="timelineDetail.customerProfile?.recentCustomOrders?.length"
            class="profile-links"
          >
            <span>近期定制食谱单：</span>
            <el-link
              v-for="co in timelineDetail.customerProfile.recentCustomOrders"
              :key="co.id"
              type="primary"
              style="margin-right: 10px"
              @click="openCustomOrder(co.orderId)"
            >
              {{ co.orderId }} ({{ co.status }})
            </el-link>
          </div>

          <div
            v-if="timelineDetail.customerProfile?.recentSupplementOrders?.length"
            class="profile-links"
          >
            <span>近期补剂单：</span>
            <el-link
              v-for="so in timelineDetail.customerProfile.recentSupplementOrders"
              :key="so.id"
              type="primary"
              style="margin-right: 10px"
              @click="openSupplementOrders()"
            >
              {{ so.orderNo }} ({{ so.status }})
            </el-link>
          </div>

          <el-timeline style="margin-top: 16px">
            <el-timeline-item
              v-for="ev in timelineDetail.events"
              :key="ev.id"
              :timestamp="formatDateTime(ev.time)"
              :type="timelineItemType(ev.eventType)"
              placement="top"
            >
              <div class="tl-title">
                <strong>{{ ev.eventName }}</strong>
                <el-tag size="small" style="margin-left: 6px">{{ ev.eventType }}</el-tag>
                <span v-if="ev.durationMs" class="text-muted" style="margin-left: 6px">
                  {{ ev.durationMs }}ms
                </span>
              </div>
              <div v-if="ev.pagePath" class="tl-meta">页面：{{ ev.pagePath }}</div>
              <div v-if="ev.properties" class="tl-props">
                {{ JSON.stringify(ev.properties) }}
              </div>
            </el-timeline-item>
          </el-timeline>
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { analyticsApi } from '@/api/analytics'
import type {
  AnomalySessionListItem,
  CustomerAnalyticsOverview,
  DiagnosisReportRecord,
  OptimizationLedgerItem,
  SessionTimelineDetail,
} from '@/types/analytics'

const router = useRouter()

const loading = ref(false)
const activeTab = ref('funnels')
const envVersion = ref<'release' | 'trial'>('release')
const userType = ref<'all' | 'new' | 'returning'>('all')
const entryChannel = ref('')
const range = ref<[string, string] | null>(getDefaultRange())

const overview = ref<CustomerAnalyticsOverview | null>(null)
const sessionsLoading = ref(false)
const sessionFilterType = ref('all')
const anomalySessions = ref<AnomalySessionListItem[]>([])

const timelineVisible = ref(false)
const timelineLoading = ref(false)
const timelineDetail = ref<SessionTimelineDetail | null>(null)

const ledgerLoading = ref(false)
const ledgerStatusFilter = ref('')
const reports = ref<DiagnosisReportRecord[]>([])
const selectedReport = ref<DiagnosisReportRecord | null>(null)
const optimizationItems = ref<OptimizationLedgerItem[]>([])

function getDefaultRange(): [string, string] {
  const end = new Date()
  const start = new Date()
  start.setDate(end.getDate() - 6)
  return [formatDate(start), formatDate(end)]
}

function formatDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatDateTime(iso: string) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${formatDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

function getIsoRange() {
  if (!Array.isArray(range.value) || range.value.length < 2 || !range.value[0] || !range.value[1]) {
    range.value = getDefaultRange()
  }
  return {
    from: `${range.value[0]}T00:00:00+08:00`,
    to: `${range.value[1]}T23:59:59.999+08:00`,
  }
}

function onEnvChange() {
  selectedReport.value = null
  void loadAll()
}

async function loadAll() {
  loading.value = true
  try {
    const { from, to } = getIsoRange()
    overview.value = await analyticsApi.getCustomerOverview({
      from,
      to,
      envVersion: envVersion.value,
      entryChannel: entryChannel.value || undefined,
      userType: userType.value,
    })
    if (activeTab.value === 'sessions') {
      void loadSessions()
    } else if (activeTab.value === 'ledger') {
      void loadLedger()
    }
  } finally {
    loading.value = false
  }
}

async function loadSessions() {
  sessionsLoading.value = true
  try {
    const { from, to } = getIsoRange()
    const res = await analyticsApi.listAnomalySessions({
      from,
      to,
      envVersion: envVersion.value,
      filterType: sessionFilterType.value === 'all' ? undefined : sessionFilterType.value,
      limit: 40,
    })
    anomalySessions.value = res.items || []
  } finally {
    sessionsLoading.value = false
  }
}

async function openTimeline(sessionId: string) {
  timelineVisible.value = true
  timelineLoading.value = true
  timelineDetail.value = null
  try {
    timelineDetail.value = await analyticsApi.getSessionTimeline(sessionId)
  } finally {
    timelineLoading.value = false
  }
}

async function loadLedger() {
  ledgerLoading.value = true
  try {
    const [repRes, itemRes] = await Promise.all([
      analyticsApi.listReports({ envVersion: envVersion.value, limit: 20 }),
      analyticsApi.listOptimizationItems({
        status: ledgerStatusFilter.value || undefined,
        limit: 100,
      }),
    ])
    reports.value = repRes.items || []
    if (!selectedReport.value && reports.value.length > 0) {
      selectedReport.value = reports.value[0] ?? null
    }
    optimizationItems.value = itemRes.items || []
  } finally {
    ledgerLoading.value = false
  }
}

function onTabChange(tab: string | number) {
  if (tab === 'sessions') void loadSessions()
  if (tab === 'ledger') void loadLedger()
}

function openDog(dogId: string) {
  router.push(`/dogs/${dogId}`)
}

function openOrder(orderId: string) {
  router.push(`/orders/${orderId}`)
}

function openCustomerList(nickname?: string | null) {
  router.push({
    path: '/users',
    query: nickname ? { keyword: nickname } : undefined,
  })
}

function openCustomOrder(orderId: string) {
  router.push(`/order-design/${encodeURIComponent(orderId)}`)
}

function openSupplementOrders() {
  router.push('/supplement-shop/orders')
}

function statusLabel(status: string) {
  const map: Record<string, string> = {
    OPEN: '待拍板',
    ADOPTED: '已采纳',
    SHIPPED: '已改上线',
    DISMISSED: '刻意不改',
    MONITORING: '观察中',
  }
  return map[status] || status
}

function statusTagType(status: string) {
  if (status === 'SHIPPED') return 'success'
  if (status === 'ADOPTED') return 'primary'
  if (status === 'DISMISSED') return 'info'
  return 'warning'
}

function timelineItemType(eventType: string) {
  if (eventType === 'SYSTEM_ERROR' || eventType === 'UPLOAD_ERROR' || eventType === 'AUTH_EXPIRED') {
    return 'danger'
  }
  if (eventType === 'FRICTION' || eventType === 'CS_ACTION') return 'warning'
  if (eventType === 'FUNNEL_STEP') return 'success'
  return 'info'
}

async function markLedgerStatus(
  row: OptimizationLedgerItem,
  status: OptimizationLedgerItem['status'],
) {
  await analyticsApi.updateOptimizationItem(row.id, { status })
  ElMessage.success('状态已更新')
  void loadLedger()
}

async function markShipped(row: OptimizationLedgerItem) {
  try {
    const { value } = await ElMessageBox.prompt(
      '可填写本次上线的小程序版本号或备注（留空也可以，系统会自动记录上线时间供下周复盘对比）',
      '标记为「已改上线」',
      { inputPlaceholder: '例如 2027.01.05.1' },
    )
    await analyticsApi.updateOptimizationItem(row.id, {
      status: 'SHIPPED',
      shippedAppVersion: value?.trim() || undefined,
    })
    ElMessage.success('已标记上线，下周 Agent 将自动复盘改后转化变化')
    void loadLedger()
  } catch {
    /* cancelled */
  }
}

async function markDismissed(row: OptimizationLedgerItem) {
  try {
    const { value } = await ElMessageBox.prompt(
      '请简单写下不改的商业考量，后续周报将不再重复提这条建议',
      '标记为「刻意不改」',
      { inputPlaceholder: '例如：价格不降，属于品牌定位' },
    )
    await analyticsApi.updateOptimizationItem(row.id, {
      status: 'DISMISSED',
      decisionNote: value?.trim() || '业务刻意保持现状',
    })
    ElMessage.success('已记入台账，后续周报不再重复提示')
    void loadLedger()
  } catch {
    /* cancelled */
  }
}

onMounted(() => {
  void loadAll()
})
</script>

<style scoped>
.customer-funnel-board {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.board-title {
  font-size: 18px;
  font-weight: 600;
}
.board-subtitle {
  font-size: 12px;
  color: #6b7280;
  margin-top: 2px;
}
.filter-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.kpi-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.kpi-label {
  font-size: 12px;
  color: #6b7280;
}
.kpi-value {
  font-size: 24px;
  font-weight: 700;
  color: #1f2937;
}
.kpi-value--danger {
  color: #dc2626;
}
.kpi-value--warn {
  color: #d97706;
}
.kpi-value--muted {
  color: #6b7280;
}
.kpi-sub {
  font-size: 11px;
  color: #9ca3af;
}
.funnel-col,
.section-col {
  margin-bottom: 16px;
}
.funnel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.funnel-title {
  font-weight: 600;
  font-size: 14px;
}
.funnel-badges {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.metric-kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.kv {
  display: flex;
  flex-direction: column;
  padding: 8px 10px;
  background: #f9fafb;
  border-radius: 6px;
  font-size: 12px;
}
.kv strong {
  font-size: 16px;
  margin-top: 4px;
}
.sub-heading {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}
.text-warn {
  color: #d97706;
}
.text-danger {
  color: #dc2626;
}
.text-muted {
  color: #9ca3af;
}
.session-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.dog-links {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 2px;
}
.report-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.report-card {
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  cursor: pointer;
}
.report-card.is-active {
  border-color: #409eff;
  background: #f0f7ff;
}
.report-card__title {
  font-weight: 600;
  font-size: 14px;
}
.report-card__meta {
  font-size: 12px;
  color: #6b7280;
  margin: 4px 0;
}
.report-card__summary {
  font-size: 12px;
  color: #374151;
}
.report-markdown {
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  margin: 0;
}
.ledger-desc {
  font-size: 12px;
  color: #4b5563;
  margin-top: 2px;
}
.ledger-action {
  font-size: 12px;
  color: #1d4ed8;
  margin-top: 2px;
}
.ledger-note {
  font-size: 12px;
  color: #6b7280;
  margin-top: 2px;
}
.profile-links {
  margin-bottom: 8px;
  font-size: 13px;
}
.tl-title {
  font-size: 13px;
}
.tl-meta {
  font-size: 12px;
  color: #4b5563;
  margin-top: 2px;
}
.tl-props {
  font-size: 11px;
  color: #6b7280;
  margin-top: 2px;
  word-break: break-all;
}
</style>
