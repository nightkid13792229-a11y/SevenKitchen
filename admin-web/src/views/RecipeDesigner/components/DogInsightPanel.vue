<template>
  <div ref="dogPanelRef" class="dog-insight-panel">
    <div v-if="loading" v-loading="true" class="panel-loading" />

    <template v-else-if="insight">
      <!--
        只陈述档案 / 订单 / 健康记录里的事实。
        这里不判断过敏可信度、不提示配方里是否含某过敏原、不给替换建议。
      -->

      <!-- 顶部固定锚定区：爱犬名片 + 核心配餐指标 + 安全红线 + 下划线双页签 -->
      <div ref="stickyHeaderRef" class="dog-sticky-header">
        <div class="dog-identity-head">
          <div class="dog-identity-main">
            <div class="dog-avatar" aria-hidden="true">{{ dogAvatarChar }}</div>
            <div class="dog-identity-text">
              <div class="dog-name-row">
                <span class="dog-name" :title="insight.dog.name">{{ insight.dog.name }}</span>
                <span v-if="insight.dog.lifeStageLabel" class="dog-stage-pill">
                  {{ insight.dog.lifeStageLabel }}
                </span>
              </div>
              <div class="dog-summary">{{ profileSummary }}</div>
            </div>
          </div>

          <div class="dog-identity-right">
            <button
              v-if="lockReferenceDog && insight.customRecipeOrder"
              type="button"
              class="dog-order-lock-btn"
              :title="`本单 ${insight.customRecipeOrder.orderId} · 本单已绑定该犬，不能更换（点击复制单号）`"
              @click="copyOrderId(insight.customRecipeOrder.orderId)"
            >
              <svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <rect x="5" y="11" width="14" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
              <span class="dog-order-short">{{ shortOrderId }}</span>
            </button>
            <span
              v-else-if="lockReferenceDog"
              class="dog-lock-tip"
              title="本单已绑定该犬，不能更换"
            >
              <svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <rect x="5" y="11" width="14" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            </span>
            <el-button
              v-else
              size="small"
              text
              type="primary"
              class="dog-switch-btn"
              @click="openDogPicker"
            >
              更换参考爱犬
            </el-button>
          </div>
        </div>

        <!-- 核心配餐双列指标条：主蛋白 + 每日目标能量/饭量 -->
        <div class="dog-specs-strip">
          <div class="dog-spec-cell">
            <span class="dog-spec-label">主蛋白</span>
            <span class="dog-spec-value" :title="proteinText">{{ proteinText }}</span>
          </div>
          <div class="dog-spec-cell dog-spec-cell--divider">
            <span class="dog-spec-label">每日目标</span>
            <span class="dog-spec-value dog-spec-value--num" :title="energyFullTooltip">
              <span>{{ compactEnergyMain }}</span>
              <span v-if="compactEnergySub" class="dog-spec-sub">{{ compactEnergySub }}</span>
            </span>
          </div>
        </div>

        <!-- 一体式安全红线条（有过敏 / 肠胃健康警示 / 随单附件时展示） -->
        <div
          v-if="hasRedlineBanner"
          class="dog-redline-banner"
          :class="{ 'dog-redline-banner--caution-only': !allergyRedlineText && Boolean(cautionRedlineText) }"
        >
          <div v-if="allergyRedlineText || orderAttachments.length" class="dog-redline-row">
            <button
              v-if="allergyRedlineText"
              type="button"
              class="dog-redline-allergy"
              :title="`点击查看过敏明细：${allergyRedlineText}`"
              @click="jumpToProfileSection('allergy')"
            >
              <svg class="inline-icon inline-icon--danger" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="m4.9 4.9 14.2 14.2" />
              </svg>
              <span class="dog-redline-text">过敏：{{ allergyRedlineText }}</span>
            </button>
            <span v-else class="dog-redline-placeholder">随单附件</span>

            <button
              v-if="orderAttachments.length"
              type="button"
              class="dog-redline-attach-btn"
              title="点击预览顾客随单附件"
              @click="openAttachmentList(orderAttachments, '顾客附件', 0)"
            >
              <svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
              <span>附件 {{ orderAttachments.length }}</span>
            </button>
          </div>

          <button
            v-if="cautionRedlineText"
            type="button"
            class="dog-redline-caution"
            :title="`点击查看本单需求：${cautionRedlineText}`"
            @click="jumpToProfileSection('order')"
          >
            <span class="dog-redline-dot" aria-hidden="true" />
            <span class="dog-redline-text">{{ cautionRedlineText }}</span>
          </button>
        </div>

        <!-- 极简下划线双页签 -->
        <div class="dog-tab-bar" role="tablist" aria-label="爱犬信息视图切换">
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'plan'"
            class="dog-tab-btn"
            :class="{ 'is-active': activeTab === 'plan' }"
            data-testid="dog-insight-tab-plan"
            @click="selectTab('plan')"
          >
            <span>营养方案</span>
            <span
              v-if="activePlan"
              class="dog-tab-dot"
              :class="activePlan.confirmedAt ? 'is-confirmed' : 'is-pending'"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'profile'"
            class="dog-tab-btn"
            :class="{ 'is-active': activeTab === 'profile' }"
            data-testid="dog-insight-tab-profile"
            @click="selectTab('profile')"
          >
            <span>本单与档案</span>
            <span v-if="profileTabBadgeCount > 0" class="dog-tab-count">
              {{ profileTabBadgeCount }}
            </span>
          </button>
        </div>
      </div>

      <!-- ==================== 页签 1：营养方案 + 内部设计备忘 ==================== -->
      <div v-show="activeTab === 'plan'" class="dog-tab-pane">
        <!-- 当前营养方案 -->
        <div v-if="activePlan" class="panel-section plan-section">
          <div class="plan-header">
            <div class="plan-header-row">
              <span class="plan-title">
                <svg class="inline-icon inline-icon--primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M9 11l3 3L22 4" />
                  <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                </svg>
                <span>当前营养方案</span>
              </span>
              <span
                class="plan-status-pill"
                :class="activePlan.confirmedAt ? 'is-confirmed' : 'is-pending'"
              >
                <span class="plan-status-dot" aria-hidden="true" />
                <span>{{ activePlan.confirmedAt ? '已确认生效' : '待确认' }}</span>
              </span>
            </div>

            <div
              v-if="activePlan.rationale || activePlan.inheritedFrom || props.draftId"
              class="plan-actions-row"
            >
              <button
                v-if="activePlan.rationale || activePlan.inheritedFrom"
                type="button"
                class="plan-action-pill"
                @click="planOverviewVisible = true"
              >
                方案总览
              </button>
              <button
                v-if="props.draftId"
                type="button"
                class="plan-action-pill"
                data-testid="edit-clinical-plan-btn"
                @click="clinicalPlanDialogVisible = true"
              >
                编辑目标
              </button>
            </div>
          </div>

          <div v-if="activePlan.summary" class="plan-summary-text">
            {{ activePlan.summary }}
          </div>

          <!-- 数值约束：对齐式紧凑清单，零横向溢出 -->
          <div v-if="activePlan.constraints?.length" class="plan-numeric-block">
            <div class="plan-subhead">
              <span>核心数值目标</span>
              <span class="plan-subhead-hint">点击查依据</span>
            </div>
            <div class="plan-numeric-list">
              <button
                v-for="c in activePlan.constraints"
                :key="`${c.key}-${c.label}`"
                type="button"
                class="plan-numeric-row"
                title="点击查看设立依据与结论依据"
                @click="openNumericConstraintDetail(c)"
              >
                <span class="plan-numeric-label">{{ c.label }}</span>
                <span class="plan-numeric-badge">
                  <span>{{ formatPlanConstraintRange(c) }}</span>
                  <span class="plan-numeric-info" aria-hidden="true">ⓘ</span>
                </span>
              </button>
            </div>
          </div>

          <!-- 非数值设计规则：默认精简展示，支持一键展开全文 -->
          <div v-if="activePlan.nonNutrient?.length" class="plan-rules-block">
            <div class="plan-subhead">
              <span>设计规则（{{ activePlan.nonNutrient.length }}）</span>
              <button
                type="button"
                class="plan-rules-toggle"
                data-testid="toggle-plan-rules-btn"
                @click="rulesExpanded = !rulesExpanded"
              >
                {{ rulesExpanded ? '收起' : '展开全文' }}
              </button>
            </div>
            <div class="plan-rules-list">
              <button
                v-for="n in activePlan.nonNutrient"
                :key="`${n.key}-${n.label}`"
                type="button"
                class="plan-rule-row"
                title="点击查看设立依据与结论依据"
                @click="openNonNutrientConstraintDetail(n)"
              >
                <div class="plan-rule-content" :class="{ 'is-clamped': !rulesExpanded }">
                  <span class="plan-rule-label">{{ n.label }}</span>
                  <span class="plan-rule-sep"> · </span>
                  <span class="plan-rule-value">{{ n.value }}{{ n.unit || '' }}</span>
                  <span v-if="n.note" class="plan-rule-note">（{{ n.note }}）</span>
                </div>
                <svg class="plan-rule-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        <div
          v-else-if="props.draftId"
          class="panel-section"
        >
          <div class="clinical-plan-empty-card">
            <div class="clinical-plan-empty-text">
              <div class="clinical-plan-empty-title">当前按标准 FEDIAF 评估</div>
              <div class="clinical-plan-empty-sub">未设置特殊临床或加严约束</div>
            </div>
            <button
              type="button"
              class="clinical-plan-create-btn"
              data-testid="create-clinical-plan-btn"
              @click="clinicalPlanDialogVisible = true"
            >
              + 设置特殊营养目标
            </button>
          </div>
        </div>

        <!-- 内部设计备忘（紧跟在方案下，随时看随时记） -->
        <div v-if="insight.dog" class="panel-section internal-note-section">
          <div class="section-title internal-note-header">
            <span class="internal-note-title">
              <span>内部设计备忘</span>
              <span class="internal-only-badge">仅内部可见</span>
            </span>
            <el-button
              v-if="!editingInternalNote"
              size="small"
              text
              type="primary"
              class="internal-note-edit-btn"
              @click="startEditInternalNote"
            >
              {{ internalDesignNoteText ? '编辑' : '补充' }}
            </el-button>
          </div>

          <template v-if="!editingInternalNote">
            <div v-if="internalDesignNoteText" class="internal-note-body">
              {{ internalDesignNoteText }}
            </div>
            <div v-else class="empty-tip">暂无内部设计备忘</div>
            <div v-if="internalDesignNoteUpdatedText" class="internal-note-updated">
              最近更新：{{ internalDesignNoteUpdatedText }}
            </div>
          </template>

          <div v-else class="internal-note-editor">
            <el-input
              v-model="internalNoteInput"
              type="textarea"
              :autosize="{ minRows: 3, maxRows: 10 }"
              maxlength="5000"
              placeholder="记录跨订单喂养习惯、干湿度偏好、历史反馈等（仅内部可见）"
            />
            <div class="internal-note-actions">
              <el-button size="small" :disabled="savingInternalNote" @click="cancelEditInternalNote">
                取消
              </el-button>
              <el-button
                size="small"
                type="primary"
                :loading="savingInternalNote"
                @click="saveInternalNote"
              >
                保存
              </el-button>
            </div>
          </div>
        </div>
      </div>

      <!-- ==================== 页签 2：本单与档案 ==================== -->
      <div v-show="activeTab === 'profile'" class="dog-tab-pane">
        <!-- 本单需求 -->
        <div ref="orderReqSectionRef" class="panel-section">
          <div class="section-title-row">
            <span class="section-title-text">本单需求</span>
            <span v-if="insight.customRecipeOrder" class="section-order-no">
              本单 {{ insight.customRecipeOrder.orderId }}
            </span>
          </div>

          <template v-if="insight.customRecipeOrder">
            <div class="order-kpi-grid">
              <div class="order-kpi-card">
                <span class="fact-label">定制目标</span>
                <div class="order-kpi-value">
                  <span>{{ targetGoalText }}</span>
                  <el-tag
                    v-if="insight.customRecipeOrder.needsHealthManagement"
                    size="small"
                    type="warning"
                    effect="plain"
                    class="inline-meta-tag"
                  >健康管理</el-tag>
                </div>
              </div>
              <div
                class="order-kpi-card"
                :class="{ 'order-kpi-card--warn': stomachText !== '无' }"
              >
                <span class="fact-label">肠胃情况</span>
                <div class="order-kpi-value">{{ stomachText }}</div>
              </div>
            </div>

            <div v-if="medicalConditionsText" class="fact-row fact-row--stacked">
              <span class="fact-label">健康 / 疾病说明</span>
              <span class="fact-value">{{ medicalConditionsText }}</span>
            </div>
            <div v-if="preferenceSummaryText" class="fact-row fact-row--stacked">
              <span class="fact-label">喜好与忌口</span>
              <span class="fact-value">{{ preferenceSummaryText }}</span>
            </div>

            <div
              v-if="currentFoodText || changeReasonText || dogFoodPrefText"
              class="order-bg-grid"
            >
              <div v-if="currentFoodText" class="order-bg-item">
                <span class="fact-label">现在主要喂</span>
                <span class="order-bg-value">{{ currentFoodText }}</span>
              </div>
              <div v-if="changeReasonText" class="order-bg-item">
                <span class="fact-label">定制原因</span>
                <span class="order-bg-value">{{ changeReasonText }}</span>
              </div>
              <div v-if="dogFoodPrefText" class="order-bg-item order-bg-item--full">
                <span class="fact-label">档案偏好 / 挑食</span>
                <span class="order-bg-value">{{ dogFoodPrefText }}</span>
              </div>
            </div>
          </template>

          <template v-else>
            <div class="empty-tip">暂无本单定制需求</div>
            <div v-if="dogFoodPrefText" class="fact-row fact-row--stacked fact-row--secondary">
              <span class="fact-label">档案偏好 / 挑食</span>
              <span class="fact-value">{{ dogFoodPrefText }}</span>
            </div>
          </template>
        </div>

        <!-- 过敏信息 -->
        <div ref="allergySectionRef" class="panel-section">
          <div class="section-title">过敏信息</div>
          <div v-if="allergyDisplayItems.length" class="allergy-list">
            <el-tag
              v-for="item in allergyDisplayItems"
              :key="item.text"
              size="small"
              :type="item.certaintyTagType"
              effect="plain"
              class="allergy-chip"
            >
              {{ item.text }}
              <span v-if="item.certaintyLabel" class="allergy-chip__certainty">· {{ item.certaintyLabel }}</span>
              <span class="allergy-chip__source">{{ sourceLabel(item.sources) }}</span>
            </el-tag>
          </div>
          <div v-if="orderAllergyTextExtra" class="fact-row">
            <span class="fact-label">本单填写</span>
            <span class="fact-value fact-value--block">{{ orderAllergyTextExtra }}</span>
          </div>
          <div v-if="!allergyFacts.hasAny" class="empty-tip">无过敏记录</div>
        </div>

        <!-- 顾客额外备注 & 随单附件 -->
        <div v-if="insight.customRecipeOrder" class="panel-section">
          <div class="section-title">顾客额外备注</div>
          <div class="fact-value fact-value--block">{{ additionalNotes || '无' }}</div>
          <div v-if="orderAttachments.length" class="order-attachments">
            <span class="fact-label">顾客随单附件</span>
            <div class="attachment-links">
              <button
                v-for="(url, index) in orderAttachments"
                :key="url"
                type="button"
                class="attachment-chip"
                @click="openAttachmentList(orderAttachments, '顾客附件', index)"
              >
                <svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
                <span>附件 {{ index + 1 }}</span>
              </button>
            </div>
          </div>
        </div>

        <!-- 折叠明细区：就诊体检 / 基础档案 / 历史订单食谱 / 近期吃过的食材 -->
        <div class="panel-section panel-section--collapse">
          <el-collapse v-model="openSections">
            <el-collapse-item name="health" :title="healthSectionTitle">
              <div v-if="!healthTimeline.hasAny" class="empty-tip">暂无就诊 / 体检记录</div>
              <div v-if="healthTimeline.medicals.length" class="record-block">
                <div class="record-head">
                  <span class="record-title">就诊记录（近 {{ healthTimeline.medicals.length }} 条）</span>
                </div>
                <div
                  v-for="(rec, rIdx) in healthTimeline.medicals"
                  :key="`med-${rIdx}`"
                  class="record-timeline-card"
                >
                  <div class="record-meta-line">
                    <span class="record-date">{{ formatInsightDate(rec.visitDate) || '未知日期' }}</span>
                    <span v-if="rec.status" class="record-status">{{ rec.status }}</span>
                  </div>
                  <div class="record-line">诊断：{{ rec.diagnosis || '无明确诊断' }}</div>
                  <div v-if="rec.abnormalLabSummary" class="record-line">异常指标：{{ rec.abnormalLabSummary }}</div>
                  <div v-if="rec.treatment" class="record-line">医嘱：{{ rec.treatment }}</div>
                  <div v-if="rec.notes" class="record-line">补充/样本：{{ rec.notes }}</div>
                  <div v-if="rec.attachments?.length" class="attachment-links">
                    <button
                      v-for="(url, index) in rec.attachments"
                      :key="url"
                      type="button"
                      class="attachment-link"
                      @click="openAttachment(url, `就诊附件 ${index + 1}`)"
                    >
                      查看就诊附件 {{ index + 1 }}
                    </button>
                  </div>
                </div>
              </div>
              <div v-if="healthTimeline.checkups.length" class="record-block">
                <div class="record-head">
                  <span class="record-title">体检记录（近 {{ healthTimeline.checkups.length }} 条）</span>
                </div>
                <div
                  v-for="(rec, cIdx) in healthTimeline.checkups"
                  :key="`chk-${cIdx}`"
                  class="record-timeline-card"
                >
                  <div class="record-meta-line">
                    <span class="record-date">{{ formatInsightDate(rec.checkupDate) || '未知日期' }}</span>
                    <span v-if="rec.hospitalName" class="record-status">{{ rec.hospitalName }}</span>
                  </div>
                  <div class="record-line">结论：{{ rec.findings || '未见异常或无结论记录' }}</div>
                  <div v-if="rec.abnormalLabSummary" class="record-line">异常指标：{{ rec.abnormalLabSummary }}</div>
                  <div v-if="rec.recommendations" class="record-line">医生建议：{{ rec.recommendations }}</div>
                  <div v-if="rec.notes" class="record-line">补充/样本：{{ rec.notes }}</div>
                  <div v-if="rec.attachments?.length" class="attachment-links">
                    <button
                      v-for="(url, index) in rec.attachments"
                      :key="url"
                      type="button"
                      class="attachment-link"
                      @click="openAttachment(url, `体检附件 ${index + 1}`)"
                    >
                      查看体检附件 {{ index + 1 }}
                    </button>
                  </div>
                </div>
              </div>
            </el-collapse-item>

            <el-collapse-item name="profile" title="基础档案">
              <div class="profile-grid">
                <div class="profile-item">
                  <span class="label">绝育状态</span>
                  <span class="value">{{ neuteredText }}</span>
                </div>
                <div class="profile-item">
                  <span class="label">活动量</span>
                  <span class="value">{{ activityText }}</span>
                </div>
                <div class="profile-item">
                  <span class="label">每日餐数</span>
                  <span class="value">{{ mealsText }}</span>
                </div>
                <div class="profile-item">
                  <span class="label">零食摄入</span>
                  <span class="value">{{ treatText }}</span>
                </div>
              </div>
              <div class="energy-card">
                <span class="energy-label">每日目标能量</span>
                <span class="energy-value">{{ energyText }}</span>
                <span v-if="energyPerDayG" class="energy-detail">≈ {{ energyPerDayG }} g/天</span>
              </div>
              <div v-if="activeWeightGoalPlan" class="weight-plan-card">
                <div class="weight-plan-card__head">
                  <el-tag
                    size="small"
                    :type="activeWeightGoalPlan.planMode === 'PUPPY_BODY_CONDITION' ? 'success' : activeWeightGoalPlan.direction === 'LOSS' ? 'warning' : 'success'"
                  >
                    {{ weightGoalPlanTitle }}
                  </el-tag>
                  <el-tag size="small" type="info">{{ weightGoalPlanStatusText }}</el-tag>
                </div>
                <div class="weight-plan-card__meta">
                  <template v-if="activeWeightGoalPlan.planMode === 'PUPPY_BODY_CONDITION'">
                    正餐随生长期足量供应 · 零食清零（每 14 天肋骨复评）
                  </template>
                  <template v-else>
                    目标 {{ activeWeightGoalPlan.targetWeightKg }} kg · 计划热量 {{ activeWeightGoalPlan.currentKcal }} kcal/天
                  </template>
                </div>
                <div
                  v-if="activeWeightGoalPlan.hasPendingAdjustment"
                  class="weight-plan-card__pending"
                >
                  待顾客确认调粮：{{ activeWeightGoalPlan.pendingTag || '有新的称重调整建议' }}
                </div>
              </div>
            </el-collapse-item>

            <el-collapse-item
              name="history"
              :title="`历史订单食谱（${historyRecipes.length}）`"
            >
              <div v-if="historyRecipes.length === 0 && sameOrderRecipes.length === 0" class="empty-tip">
                暂无历史订单食谱
                <div class="empty-tip-note">
                  只有顾客确认收到（或交付满 7 天无异议自动确认）的定制食谱才算历史；
                  正在交付、调整中的不会出现在这里。
                </div>
              </div>
              <div v-else class="history-recipe-list">
                <div v-if="sameOrderRecipes.length > 0" class="history-subsection">
                  <div class="history-subsection-title">本单其他食谱</div>
                  <div
                    v-for="item in sameOrderRecipes"
                    :key="`same-order-${item.id}`"
                    class="history-recipe-row history-recipe-row--clickable"
                    @click="openHistoryRecipe(item)"
                  >
                    <div class="history-recipe-body">
                      <div class="history-recipe-name">{{ item.name }}</div>
                      <div class="history-recipe-meta">
                        <el-tag size="small" type="success" effect="plain">本单</el-tag>
                        <span>{{ historyOrderStatusLabel(item.status) }}</span>
                        <span>{{ formatInsightDate(item.date) || '日期未知' }}</span>
                      </div>
                    </div>
                    <svg class="history-recipe-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                      <path d="m9 18 6-6-6-6" />
                    </svg>
                  </div>
                </div>
                <div v-if="historyRecipes.length > 0" class="history-subsection">
                  <div v-if="sameOrderRecipes.length > 0" class="history-subsection-title">历史订单</div>
                  <div
                    v-for="item in historyRecipes"
                    :key="`${item.kind}-${item.id}`"
                    class="history-recipe-row history-recipe-row--clickable"
                    @click="openHistoryRecipe(item)"
                  >
                    <div class="history-recipe-body">
                      <div class="history-recipe-name">{{ item.name }}</div>
                      <div class="history-recipe-meta">
                        <el-tag size="small" effect="plain">{{ historyKindLabel(item.kind) }}</el-tag>
                        <span>{{ formatInsightDate(item.date) || '日期未知' }}</span>
                      </div>
                    </div>
                    <svg class="history-recipe-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                      <path d="m9 18 6-6-6-6" />
                    </svg>
                  </div>
                </div>
              </div>
            </el-collapse-item>

            <el-collapse-item
              name="recent"
              :title="`最近 ${recentDays} 天吃过的食材（${recentEaten.length} 种）`"
            >
              <div class="recent-toolbar">
                <el-tooltip
                  content="该犬名下订单已进入冷冻/发货/完成的食谱中使用的食材（按标准原料统计，不含补剂）"
                  placement="top"
                >
                  <el-icon class="ai-tip"><QuestionFilled /></el-icon>
                </el-tooltip>
                <span class="recent-toolbar-hint">暖色为高频（≥2 次）</span>
                <el-select
                  v-model="recentDays"
                  size="small"
                  class="recent-days-select"
                  @change="handleRecentDaysChange"
                >
                  <el-option v-for="d in RECENT_DAYS_OPTIONS" :key="d" :label="`${d} 天`" :value="d" />
                </el-select>
              </div>
              <div v-if="recentEaten.length === 0" class="empty-tip">
                最近 {{ recentDays }} 天暂无已下单的食谱食材
              </div>
              <div v-else class="ingredient-cloud">
                <el-tag
                  v-for="row in recentEaten"
                  :key="row.ingredientId"
                  size="small"
                  :type="row.count >= 2 ? 'warning' : 'info'"
                  :effect="row.count >= 2 ? 'light' : 'plain'"
                  class="ingredient-chip"
                  :title="`最近 ${relativeTimeText(row.lastUsedAt)} 用过 ${row.count} 次`"
                >
                  {{ row.name }}<span class="chip-count">×{{ row.count }}</span>
                  <span class="chip-time">{{ relativeTimeText(row.lastUsedAt) }}</span>
                </el-tag>
              </div>
            </el-collapse-item>
          </el-collapse>
        </div>
      </div>

      <ClinicalPlanEditorDialog
        v-if="props.draftId && !props.readOnly"
        v-model="clinicalPlanDialogVisible"
        :draft-id="props.draftId"
        :content-revision="props.contentRevision"
        :initial-plan="activePlan"
        @updated="handleClinicalPlanUpdated"
      />
    </template>

    <div v-else class="empty-tip empty-tip--center">
      <div>该系列未设置参考爱犬</div>
      <el-button size="small" type="primary" plain @click="openDogPicker">选择参考爱犬</el-button>
    </div>

    <el-dialog v-model="dogPickerVisible" title="设置参考爱犬" width="480px" append-to-body>
      <el-select
        v-model="dogPickerId"
        filterable
        remote
        clearable
        placeholder="选择一位客户的爱犬；清空并保存即解除关联"
        :remote-method="searchDogs"
        :loading="dogLoading"
        style="width: 100%"
      >
        <el-option v-for="dog in dogOptions" :key="dog.id" :label="dogLabel(dog)" :value="dog.id" />
      </el-select>
      <div class="form-tip">参考爱犬仅作为设计参考：其档案与历史食材会在本面板展示，AI 食谱设计也会结合该犬档案生成；正式食谱发布后与犬解耦，不影响其他犬使用</div>
      <template #footer>
        <el-button @click="dogPickerVisible = false">取消</el-button>
        <el-button type="primary" :loading="savingDog" @click="saveDog">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="historyDialogVisible"
      :title="historySelection?.name || '历史食谱'"
      width="720px"
      append-to-body
      destroy-on-close
    >
      <template v-if="historySelection">
        <div class="history-dialog-meta">
          <el-tag size="small" effect="plain">{{ historyKindLabel(historySelection.kind) }}</el-tag>
          <span>{{ formatInsightDate(historySelection.date) || '日期未知' }}</span>
        </div>
        <div class="history-dialog-grid">
          <div>
            <h4>原料清单</h4>
            <div v-if="historySelection.ingredients.length === 0" class="empty-tip">暂无原料明细</div>
            <ul v-else class="history-ingredient-list">
              <li v-for="item in historySelection.ingredients" :key="`${item.name}-${item.amount}`">
                <span>{{ item.name }}</span>
                <span>{{ item.amount }}</span>
              </li>
            </ul>
          </div>
          <div>
            <h4>宏量营养素</h4>
            <div v-if="historySelection.macros.length === 0" class="empty-tip">暂无宏量营养数据</div>
            <table v-else class="history-macro-table">
              <thead>
                <tr>
                  <th>项目</th>
                  <th>占干物质</th>
                  <th>占热量</th>
                  <th>占配方</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in historySelection.macros" :key="row.name">
                  <td>{{ row.name }}</td>
                  <td>{{ row.dryMatter }}</td>
                  <td>{{ row.energyPercent }}</td>
                  <td>{{ row.weightPercent }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog
      v-model="attachmentDialogVisible"
      :title="attachmentTitle"
      width="860px"
      append-to-body
      destroy-on-close
      class="attachment-preview-dialog"
    >
      <div
        v-if="attachmentGallery.length > 1"
        class="attachment-gallery-switcher"
        data-testid="attachment-gallery-switcher"
      >
        <button
          v-for="(item, idx) in attachmentGallery"
          :key="item.url"
          type="button"
          class="attachment-gallery-pill"
          :class="{ 'is-active': idx === attachmentActiveIndex }"
          @click="selectAttachmentIndex(idx)"
        >
          {{ item.title }}
        </button>
      </div>
      <div class="attachment-preview-body">
        <el-image
          v-if="attachmentKind === 'image'"
          :src="attachmentUrl"
          :preview-src-list="[attachmentUrl]"
          fit="contain"
          class="attachment-preview-image"
        />
        <iframe
          v-else-if="attachmentKind === 'pdf'"
          :src="attachmentUrl"
          class="attachment-preview-pdf"
          title="附件预览"
        />
        <div v-else class="attachment-preview-fallback">
          <p>该文件类型暂不支持内嵌预览。</p>
          <el-button type="primary" plain tag="a" :href="attachmentUrl" target="_blank" rel="noopener noreferrer">
            在新窗口打开
          </el-button>
        </div>
      </div>
    </el-dialog>

    <el-dialog
      v-model="constraintDetailVisible"
      :title="constraintDetail ? `${constraintDetail.label} · 约束依据详情` : '约束依据详情'"
      width="620px"
      append-to-body
      destroy-on-close
    >
      <div v-if="constraintDetail" class="constraint-detail-body">
        <div class="constraint-detail-head">
          <el-tag size="small" :type="constraintDetail.kind === 'NUMERIC' ? 'warning' : 'primary'" effect="light">
            {{ constraintDetail.kind === 'NUMERIC' ? '数值约束' : '非数值约束' }}
          </el-tag>
          <el-tag v-if="constraintDetail.hard !== undefined" size="small" :type="constraintDetail.hard ? 'danger' : 'info'" effect="plain">
            {{ constraintDetail.hard ? '硬约束' : '参考建议' }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.valueSourceGradeBadge"
            size="small"
            :type="constraintDetail.valueSourceGradeBadge.tagType"
            effect="light"
            data-testid="dog-insight-grounding-grade-badge"
          >
            {{ constraintDetail.valueSourceGradeBadge.label }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.academicReadStatusBadge"
            size="small"
            :type="constraintDetail.academicReadStatusBadge.tagType"
            effect="light"
            data-testid="dog-insight-grounding-academic-badge"
          >
            {{ constraintDetail.academicReadStatusBadge.label }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.quoteStatusBadge"
            size="small"
            :type="constraintDetail.quoteStatusBadge.tagType"
            effect="light"
            data-testid="dog-insight-grounding-quote-badge"
          >
            {{ constraintDetail.quoteStatusBadge.label }}
          </el-tag>
          <span class="constraint-detail-value">{{ constraintDetail.requirementText }}</span>
        </div>

        <div class="constraint-basis-card">
          <div class="constraint-basis-card__title">一、设立依据</div>
          <div class="constraint-basis-card__sub">该条约束为何设立（对应狗狗档案、本单订单信息或营养师指定）</div>
          <div class="constraint-basis-card__text">
            {{ constraintDetail.establishmentBasis }}
          </div>
        </div>

        <div class="constraint-basis-card">
          <div class="constraint-basis-card__title">二、结论依据</div>
          <div class="constraint-basis-card__sub">本单采用结论与参考材料出处（具体章节、原文与中文翻译）</div>
          <div class="constraint-basis-card__text">
            {{ constraintDetail.conclusionBasis }}
          </div>
          <div
            v-if="constraintDetail.sourceReference || constraintDetail.sourceQuote || constraintDetail.sourceQuoteZh"
            class="constraint-source-box"
          >
            <div v-if="constraintDetail.sourceReference" class="constraint-source-item">
              <div class="constraint-source-item__label">具体来源</div>
              <div class="constraint-source-item__value">{{ constraintDetail.sourceReference }}</div>
            </div>
            <div v-if="constraintDetail.sourceQuote" class="constraint-source-item">
              <div class="constraint-source-item__label">原文摘录</div>
              <div class="constraint-source-item__quote">{{ constraintDetail.sourceQuote }}</div>
            </div>
            <div v-if="constraintDetail.sourceQuoteZh" class="constraint-source-item">
              <div class="constraint-source-item__label">中文翻译</div>
              <div class="constraint-source-item__value">{{ constraintDetail.sourceQuoteZh }}</div>
            </div>
          </div>
        </div>
      </div>
    </el-dialog>

    <el-dialog
      v-model="planOverviewVisible"
      title="当前营养方案总览"
      width="600px"
      append-to-body
      destroy-on-close
    >
      <div v-if="activePlan" class="plan-overview-body">
        <div v-if="activePlan.inheritedFrom?.name" class="plan-overview-origin">
          约束沿用自《{{ activePlan.inheritedFrom.name }}》
        </div>
        <div class="plan-overview-section">
          <div class="plan-overview-section__title">方案定位</div>
          <div class="plan-overview-section__text">{{ activePlan.summary }}</div>
        </div>
        <div v-if="activePlan.rationale" class="plan-overview-section">
          <div class="plan-overview-section__title">理由与建议</div>
          <div class="plan-overview-section__text plan-overview-section__text--pre">{{ activePlan.rationale }}</div>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { QuestionFilled } from '@element-plus/icons-vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { useOptionSet } from '@/composables/useOptionSet'
import { dogApi } from '@/api/dogs'
import {
  ActivityLevelLabels,
  DogGenderLabels,
  TreatInputMode,
  TreatLevel,
  TreatLevelLabels,
  type DogProfile
} from '@/types/dog'
import type { DogDesignInsight } from '@/types/recipeDesigner'
import {
  buildAllergyFacts,
  formatAllergySources,
  formatInsightDate,
  formatRequestedProteins,
  type AllergyFactSource,
} from '@/utils/recipeDesigner/dogInsight'
import { formatPlanConstraintBadge } from '@/utils/recipeDesigner/planConstraints'
import {
  academicReadStatusBadge,
  findItemGroundingFlag,
  quoteStatusBadge,
  valueSourceGradeBadge,
  type GroundingBadgeSpec,
  type PlanCitationAudit,
} from '@/utils/recipeDesigner/planGroundingBadges'
import ClinicalPlanEditorDialog from './ClinicalPlanEditorDialog.vue'

const props = defineProps<{
  dogId?: string | null
  draftId?: string
  seriesId?: string
  contentRevision?: number | null
  readOnly?: boolean
  lockReferenceDog?: boolean
  /** 当前配方能量密度（kcal/kg），用于把每日目标能量换算成饭量克数 */
  energyDensityKcalPerKg?: number | null
}>()

const emit = defineEmits<{
  (e: 'dog-changed', dogId: string | null): void
  (e: 'clinical-plan-updated'): void
  (e: 'allergens-changed', keywords: string[]): void
}>()

const activeTab = ref<'plan' | 'profile'>('plan')
const userSelectedTab = ref(false)
const rulesExpanded = ref(false)
const dogPanelRef = ref<HTMLElement | null>(null)
const stickyHeaderRef = ref<HTMLElement | null>(null)
const orderReqSectionRef = ref<HTMLElement | null>(null)
const allergySectionRef = ref<HTMLElement | null>(null)

function getScrollContainer(): HTMLElement | null {
  return (dogPanelRef.value?.closest('.dog-pane') as HTMLElement | null) ?? null
}

function selectTab(tab: 'plan' | 'profile') {
  activeTab.value = tab
  userSelectedTab.value = true
  getScrollContainer()?.scrollTo({ top: 0 })
}

const clinicalPlanDialogVisible = ref(false)
function handleClinicalPlanUpdated() {
  void loadInsight()
  emit('clinical-plan-updated')
}

const loading = ref(false)
const insight = ref<DogDesignInsight | null>(null)
const editingInternalNote = ref(false)
const internalNoteInput = ref('')
const savingInternalNote = ref(false)

const internalDesignNoteText = computed(() =>
  String(insight.value?.dog?.internalDesignNote ?? '').trim()
)

const internalDesignNoteUpdatedText = computed(() => {
  const raw = insight.value?.dog?.internalDesignNoteUpdatedAt
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
})

function startEditInternalNote() {
  internalNoteInput.value = internalDesignNoteText.value
  editingInternalNote.value = true
}

function cancelEditInternalNote() {
  editingInternalNote.value = false
}

async function saveInternalNote() {
  const targetDogId = props.dogId
  if (!targetDogId || savingInternalNote.value) return
  const trimmed = internalNoteInput.value.trim()
  savingInternalNote.value = true
  try {
    await recipeDesignerApi.updateDogDesignNotes(targetDogId, {
      internalDesignNote: trimmed || null,
    })
    if (props.dogId !== targetDogId) return
    ElMessage.success('内部设计备忘已保存')
    editingInternalNote.value = false
    await loadInsight()
  } catch (error: any) {
    if (props.dogId !== targetDogId) return
    ElMessage.error(error?.message || '保存内部设计备忘失败，请重试')
  } finally {
    savingInternalNote.value = false
  }
}

/* ---------- 本单需求：中文只从选项字典取 ---------- */

const { ensure: ensureCurrentFoodOptions, labelOf: currentFoodLabel } =
  useOptionSet('custom_recipe_current_food')
const { ensure: ensureChangeReasonOptions, labelOf: changeReasonLabel } =
  useOptionSet('custom_recipe_change_reason')
const { ensure: ensureStomachOptions, labelOf: stomachLabel } =
  useOptionSet('custom_recipe_stomach')

const activePlan = computed(() => insight.value?.activeNutritionPlan ?? null)
const activeWeightGoalPlan = computed(() => insight.value?.activeWeightGoalPlan ?? null)
const weightGoalPlanTitle = computed(() => {
  const wp = activeWeightGoalPlan.value
  if (!wp) return ''
  if (wp.planMode === 'PUPPY_BODY_CONDITION') return '幼犬体态管理 · 零零食'
  return wp.direction === 'GAIN' ? '增重计划' : '减重计划'
})
const weightGoalPlanStatusText = computed(() => {
  const status = activeWeightGoalPlan.value?.status
  if (status === 'MAINTENANCE') return '维持期'
  if (status === 'PAUSED') return '已暂停'
  return '进行中'
})

const planOverviewVisible = ref(false)
const constraintDetailVisible = ref(false)
const constraintDetail = ref<{
  kind: 'NUMERIC' | 'NON_NUTRIENT'
  label: string
  requirementText: string
  hard?: boolean
  valueSourceGradeBadge?: GroundingBadgeSpec | null
  academicReadStatusBadge?: GroundingBadgeSpec | null
  quoteStatusBadge?: GroundingBadgeSpec | null
  establishmentBasis: string
  conclusionBasis: string
  sourceReference?: string
  sourceQuote?: string
  sourceQuoteZh?: string
} | null>(null)

function formatPlanConstraintRange(c: {
  min: number | null
  max: number | null
  nutrientUnit?: string
  unit: string
}): string {
  return formatPlanConstraintBadge(c)
}

function openNumericConstraintDetail(c: {
  key?: string
  label: string
  min: number | null
  max: number | null
  unit: string
  nutrientUnit?: string
  source?: string
  sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED'
  valueSourceGrade?:
    | 'SOURCE_EXACT'
    | 'SOURCE_DERIVED'
    | 'CLINICAL_JUDGMENT'
    | 'USER_SPECIFIED'
  basis?: string
  citationId?: string
  establishmentBasis?: string
  conclusionBasis?: string
  sourceReference?: string
  sourceQuote?: string
  sourceQuoteZh?: string
  hard?: boolean
}) {
  const legacyConclusion = [c.source, c.basis].filter(Boolean).join(' · ')
  const flag = findItemGroundingFlag(
    activePlan.value?.citationAudit as PlanCitationAudit | null | undefined,
    'constraint',
    c.key ?? '',
  )
  constraintDetail.value = {
    kind: 'NUMERIC',
    label: c.label,
    requirementText: `${c.label} ${formatPlanConstraintRange(c)}`,
    hard: c.hard,
    valueSourceGradeBadge: valueSourceGradeBadge(
      c.valueSourceGrade ?? flag?.valueSourceGrade,
    ),
    academicReadStatusBadge: academicReadStatusBadge(
      flag?.academicReadStatus,
      c.sourceType,
    ),
    quoteStatusBadge: quoteStatusBadge(flag?.quoteStatus),
    establishmentBasis:
      c.establishmentBasis?.trim() ||
      '该历史方案生成于新版双板块依据上线前，暂未单独拆分设立依据；可点击右上角「方案总览」查看整体说明。',
    conclusionBasis:
      c.conclusionBasis?.trim() ||
      legacyConclusion ||
      '由狗狗主人（档案/订单）或营养师直接明确，无需额外知识库来源。',
    sourceReference: c.sourceReference?.trim() || undefined,
    sourceQuote: c.sourceQuote?.trim() || undefined,
    sourceQuoteZh: c.sourceQuoteZh?.trim() || undefined,
  }
  constraintDetailVisible.value = true
}

function openNonNutrientConstraintDetail(n: {
  key?: string
  label: string
  value: string
  unit?: string
  note?: string
  sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED'
  valueSourceGrade?:
    | 'SOURCE_EXACT'
    | 'SOURCE_DERIVED'
    | 'CLINICAL_JUDGMENT'
    | 'USER_SPECIFIED'
  establishmentBasis?: string
  conclusionBasis?: string
  sourceReference?: string
  sourceQuote?: string
  sourceQuoteZh?: string
  hard?: boolean
}) {
  const flag = findItemGroundingFlag(
    activePlan.value?.citationAudit as PlanCitationAudit | null | undefined,
    'nonNutrient',
    n.key ?? '',
  )
  constraintDetail.value = {
    kind: 'NON_NUTRIENT',
    label: n.label,
    requirementText: `${n.value}${n.unit || ''}`,
    hard: n.hard,
    valueSourceGradeBadge: valueSourceGradeBadge(
      n.valueSourceGrade ?? flag?.valueSourceGrade,
    ),
    academicReadStatusBadge: academicReadStatusBadge(
      flag?.academicReadStatus,
      n.sourceType,
    ),
    quoteStatusBadge: quoteStatusBadge(flag?.quoteStatus),
    establishmentBasis:
      n.establishmentBasis?.trim() ||
      '该历史方案生成于新版双板块依据上线前，暂未单独拆分设立依据；可点击右上角「方案总览」查看整体说明。',
    conclusionBasis:
      n.conclusionBasis?.trim() ||
      n.note?.trim() ||
      '由狗狗主人（档案/订单）或营养师直接明确，无需额外知识库来源。',
    sourceReference: n.sourceReference?.trim() || undefined,
    sourceQuote: n.sourceQuote?.trim() || undefined,
    sourceQuoteZh: n.sourceQuoteZh?.trim() || undefined,
  }
  constraintDetailVisible.value = true
}

const TARGET_GOAL_LABELS: Record<string, string> = {
  LOSE_WEIGHT: '减重控制',
  MAINTAIN: '日常维持',
  GAIN_WEIGHT: '增重营养',
  HEALTH_SUPPORT: '健康调理',
}

const targetGoalText = computed(() => {
  const goal = insight.value?.customRecipeOrder?.targetGoal
  if (!goal) return '未指定'
  return TARGET_GOAL_LABELS[goal] ?? goal
})

const medicalConditionsText = computed(() => {
  const list = insight.value?.customRecipeOrder?.medicalConditions ?? []
  return list.length > 0 ? list.join('、') : ''
})

const preferenceSummaryText = computed(() => {
  const order = insight.value?.customRecipeOrder
  if (!order) return ''
  const parts: string[] = []
  if (order.preferredIngredients?.length) {
    parts.push(`偏好：${order.preferredIngredients.join('、')}`)
  }
  if (order.dislikedIngredients?.length) {
    parts.push(`忌口：${order.dislikedIngredients.join('、')}`)
  }
  return parts.join('；')
})

const dogFoodPrefText = computed(() => {
  const dog = insight.value?.dog
  if (!dog) return ''
  const parts: string[] = []
  if (dog.preferredFoods) parts.push(`喜吃：${dog.preferredFoods}`)
  if (dog.pickyFoods) parts.push(`挑食：${dog.pickyFoods}`)
  return parts.join('；')
})

/** 主蛋白：顾客选了就显示选的，没选就是由营养师搭配 */
const proteinText = computed(() =>
  formatRequestedProteins(insight.value?.customRecipeOrder?.requestedProteinCodes)
)

const dogAvatarChar = computed(() => {
  const name = String(insight.value?.dog?.name || '').trim()
  return name ? name.slice(0, 1) : '犬'
})

const shortOrderId = computed(() => {
  const id = String(insight.value?.customRecipeOrder?.orderId || '').trim()
  if (!id) return ''
  return id.length > 6 ? id.slice(-4) : id
})

async function copyOrderId(orderId: string) {
  const text = String(orderId || '').trim()
  if (!text) return
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      ElMessage.success(`已复制订单号 ${text}`)
      return
    }
  } catch {
    // fallback below
  }
  ElMessage.info(`本单订单号：${text}`)
}

const profileSummary = computed(() =>
  [
    insight.value?.dog.breedName || '未知品种',
    genderText.value,
    ageText.value,
    weightText.value,
    bcsText.value,
  ]
    .filter(Boolean)
    .join(' · ')
)

const orderAttachments = computed(() =>
  Array.from(
    new Set(
      (insight.value?.customRecipeOrder?.attachments || [])
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  )
)

const stomachText = computed(() => {
  const codes = insight.value?.customRecipeOrder?.stomachConditions || []
  const other = String(insight.value?.customRecipeOrder?.stomachOther || '').trim()
  if (codes.length === 0 && !other) return '无'
  return `${codes.map((code) => stomachLabel(code) || code).join('、')}${
    other ? `（${other}）` : ''
  }`
})

/** 只有订单里真的填了才显示；没有就整行不出现 */
const currentFoodText = computed(() => {
  const order = insight.value?.customRecipeOrder
  if (!order) return ''
  const code = order.currentFoodMain
  const other = String(order.currentFoodOther || '').trim()
  if (!code && !other) return ''
  const label = code ? currentFoodLabel(code) || code : ''
  if (label && other) return `${label}（${other}）`
  return label || other
})

/** 只有订单里真的填了才显示；没有就整行不出现 */
const changeReasonText = computed(() => {
  const order = insight.value?.customRecipeOrder
  if (!order) return ''
  const codes = order.changeReasons || []
  const other = String(order.changeReasonOther || '').trim()
  if (codes.length === 0 && !other) return ''
  return `${codes.map((code) => changeReasonLabel(code) || code).join('、')}${
    other ? `（${other}）` : ''
  }`
})

const additionalNotes = computed(() =>
  String(insight.value?.customRecipeOrder?.additionalNotes || '').trim()
)

/* ---------- 过敏信息：合并去重，不判断 ---------- */

const allergyFacts = computed(() =>
  buildAllergyFacts({
    allergyDetail: insight.value?.dog?.allergyDetail,
    structuredAllergies: insight.value?.dog?.structuredAllergies,
    orderAllergies: insight.value?.customRecipeOrder?.allergies,
    orderAllergyText: insight.value?.customRecipeOrder?.allergyText,
  })
)

const allergyDisplayItems = computed(() => {
  const detailMap = new Map<string, string>()
  for (const row of insight.value?.dog?.allergyDetail ?? []) {
    const key = String(row.allergen || '').trim().toLowerCase()
    if (key && row.certainty) {
      detailMap.set(key, String(row.certainty).toUpperCase())
    }
  }
  return allergyFacts.value.allergens.map((item) => {
    const c = detailMap.get(item.text.trim().toLowerCase())
    const certaintyLabel =
      c === 'CONFIRMED'
        ? '确诊'
        : c === 'SUSPECTED'
          ? '可疑'
          : c === 'RULED_OUT'
            ? '已排除'
            : ''
    const certaintyTagType: '' | 'danger' | 'warning' | 'info' =
      c === 'CONFIRMED' ? 'danger' : c === 'SUSPECTED' ? 'warning' : 'info'
    return {
      ...item,
      certaintyLabel,
      certaintyTagType,
    }
  })
})

function sourceLabel(sources: readonly AllergyFactSource[]) {
  return formatAllergySources(sources)
}

/**
 * 本单过敏原文只在“确实提供了新信息”时显示。
 * 例如档案已有鸭/猪，订单原文也是鸭、猪，就不再重复列一行。
 */
const orderAllergyTextExtra = computed(() => {
  const raw = allergyFacts.value.orderText
  if (!raw) return ''
  const covered = new Set(
    allergyFacts.value.allergens.map((item) => item.text.trim().toLowerCase())
  )
  const tokens = raw
    .split(/[、,，;；\n\r]+/)
    .map((item) => item.trim())
    .filter(Boolean)
  if (tokens.length === 0) return ''
  return tokens.some((item) => !covered.has(item.toLowerCase())) ? raw : ''
})

/* ---------- 顶部安全红线摘要（只汇总事实，不做二次判断） ---------- */

const allergyKeywords = computed<string[]>(() => {
  const result: string[] = []
  const seen = new Set<string>()
  const pushTerm = (raw: string) => {
    const clean = String(raw || '').trim()
    if (!clean) return
    const key = clean.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    result.push(clean)
  }
  for (const item of allergyDisplayItems.value) {
    if (item.certaintyLabel === '已排除') continue
    pushTerm(item.text)
  }
  if (orderAllergyTextExtra.value) {
    for (const token of orderAllergyTextExtra.value.split(/[、,，;；\n\r/]+/)) {
      pushTerm(token)
    }
  }
  return result
})

watch(
  allergyKeywords,
  (keywords) => {
    emit('allergens-changed', keywords)
  },
  { immediate: true }
)

const allergyRedlineText = computed(() => {
  const parts: string[] = allergyDisplayItems.value
    .filter((item) => item.certaintyLabel !== '已排除')
    .map((item) => item.text)
  if (orderAllergyTextExtra.value) {
    parts.push(orderAllergyTextExtra.value)
  }
  return parts.join('、')
})

const cautionRedlineText = computed(() => {
  const parts: string[] = []
  if (stomachText.value && stomachText.value !== '无') {
    parts.push(`肠胃：${stomachText.value}`)
  }
  if (insight.value?.customRecipeOrder?.needsHealthManagement) {
    parts.push('健康管理')
  }
  if (medicalConditionsText.value) {
    parts.push(medicalConditionsText.value)
  }
  return parts.join(' · ')
})

const hasRedlineBanner = computed(() =>
  Boolean(
    allergyRedlineText.value ||
      cautionRedlineText.value ||
      orderAttachments.value.length > 0
  )
)

async function jumpToProfileSection(target: 'allergy' | 'order') {
  activeTab.value = 'profile'
  userSelectedTab.value = true
  await nextTick()
  const el = target === 'allergy' ? allergySectionRef.value : orderReqSectionRef.value
  if (!el) return
  const container = getScrollContainer()
  if (container) {
    const stickyHeight = stickyHeaderRef.value?.offsetHeight ?? 0
    const containerRect = container.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const targetTop = Math.max(
      0,
      container.scrollTop + (elRect.top - containerRect.top) - stickyHeight - 6
    )
    container.scrollTo({ top: targetTop, behavior: 'smooth' })
    return
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/* ---------- 历史食谱与就诊体检 ---------- */

const historyRecipes = computed(() =>
  (insight.value?.historyRecipes || []).filter((item) => item?.name)
)

const sameOrderRecipes = computed(() =>
  (insight.value?.sameOrderRecipes || []).filter((item) => item?.name)
)

const profileTabBadgeCount = computed(
  () => historyRecipes.value.length + sameOrderRecipes.value.length
)

const historyKindLabel = (kind: string) => {
  if (kind === 'FINISHED') return '成品鲜食'
  if (kind === 'ORDER') return '本单'
  return '定制食谱'
}

const historyOrderStatusLabel = (status: string) => {
  if (status === 'READY') return '已就绪'
  if (status === 'DELIVERED') return '已交付'
  return '编辑中'
}

const historyDialogVisible = ref(false)
const historySelection = ref<DogDesignInsight['historyRecipes'][number] | null>(null)

function openHistoryRecipe(item: DogDesignInsight['historyRecipes'][number]) {
  historySelection.value = item
  historyDialogVisible.value = true
}

const healthTimeline = computed(() => {
  const medicals =
    insight.value?.medicalRecords && insight.value.medicalRecords.length > 0
      ? insight.value.medicalRecords.slice(0, 5)
      : insight.value?.latestMedicalRecord
        ? [insight.value.latestMedicalRecord]
        : []
  const checkups =
    insight.value?.checkupRecords && insight.value.checkupRecords.length > 0
      ? insight.value.checkupRecords.slice(0, 5)
      : insight.value?.latestCheckupRecord
        ? [insight.value.latestCheckupRecord]
        : []
  return {
    medicals,
    checkups,
    hasAny: medicals.length > 0 || checkups.length > 0,
  }
})

const healthSectionTitle = computed(() => {
  const total = healthTimeline.value.medicals.length + healthTimeline.value.checkups.length
  return total > 0 ? `就诊 / 体检（${total}）` : '就诊 / 体检'
})

/* ---------- 基础档案展示辅助 ---------- */

const genderText = computed(() => {
  const gender = insight.value?.dog.gender
  if (!gender) return '未填写'
  return DogGenderLabels[gender as keyof typeof DogGenderLabels] ?? gender
})

const ageText = computed(() => {
  const months = insight.value?.dog.ageMonths
  if (months == null) return '未填写'
  if (months < 12) return `${months} 个月`
  const years = Math.floor(months / 12)
  const rest = months % 12
  return rest > 0 ? `${years} 岁 ${rest} 个月` : `${years} 岁`
})

const neuteredText = computed(() => {
  const value = insight.value?.dog.isNeutered
  if (value == null) return '未填写'
  return value ? '已绝育' : '未绝育'
})

const weightText = computed(() => {
  const kg = insight.value?.dog.currentWeightKg
  if (kg == null || kg <= 0) return '未填写'
  return `${kg} kg`
})

const bcsText = computed(() => {
  const score = insight.value?.dog.bcsScore
  if (score == null || score <= 0) return '未评估'
  const category = score <= 3 ? '偏瘦' : score >= 6 ? '偏胖' : '标准'
  return `${score}/9 ${category}`
})

const activityText = computed(() => {
  const level = insight.value?.dog.activityLevel
  if (!level) return '未填写'
  return ActivityLevelLabels[level as keyof typeof ActivityLevelLabels] ?? level
})

const mealsText = computed(() => {
  const meals = insight.value?.dog.mealsPerDay
  if (meals == null || meals <= 0) return '未填写'
  return `${meals} 顿`
})

const treatText = computed(() => {
  const dog = insight.value?.dog
  if (!dog) return '未填写'
  if (dog.treatInputMode === TreatInputMode.EXACT_KCAL && dog.manualTreatKcal != null) {
    return `每日 ${Math.round(dog.manualTreatKcal)} kcal`
  }
  if (dog.treatLevel && dog.treatLevel !== TreatLevel.NONE) {
    return TreatLevelLabels[dog.treatLevel as keyof typeof TreatLevelLabels] ?? dog.treatLevel
  }
  if (dog.treatLevel === TreatLevel.NONE) return '不喂零食'
  return '未填写'
})

const energyText = computed(() => {
  const kcal = insight.value?.dog.targetFoodKcal
  if (kcal == null || kcal <= 0) return '未填写'
  return `约 ${Math.round(kcal)} kcal/天`
})

/** 每日饭量估算（按当前配方能量密度换算） */
const energyPerDayG = computed(() => {
  const kcal = insight.value?.dog.targetFoodKcal
  const density = props.energyDensityKcalPerKg
  if (kcal == null || kcal <= 0 || density == null || density <= 0) return null
  return String(Math.round((kcal / density) * 1000))
})

const compactEnergyMain = computed(() => {
  const kcal = insight.value?.dog.targetFoodKcal
  if (kcal == null || kcal <= 0) return '未填写'
  return `${Math.round(kcal)} kcal`
})

const compactEnergySub = computed(() => {
  if (energyPerDayG.value) return `≈${energyPerDayG.value}g`
  const meals = insight.value?.dog.mealsPerDay
  if (meals != null && meals > 0) return `${meals}顿`
  return ''
})

const energyFullTooltip = computed(() => {
  const parts = [energyText.value]
  if (energyPerDayG.value) parts.push(`≈ ${energyPerDayG.value} g/天`)
  if (mealsText.value !== '未填写') parts.push(`每日 ${mealsText.value}`)
  return parts.join(' · ')
})

/* ---------- 最近吃过的食材 ---------- */

/** 时间窗口可选档位（天） */
const RECENT_DAYS_OPTIONS = [30, 60, 90, 180] as const

/** 当前选中的时间窗口（天），默认 90 */
const recentDays = ref<number>(90)

/** 三个折叠区默认全部收起（基础档案 / 就诊体检 / 最近食材） */
const openSections = ref<string[]>([])
const attachmentDialogVisible = ref(false)
const attachmentUrl = ref('')
const attachmentTitle = ref('')
const attachmentKind = ref<'image' | 'pdf' | 'other'>('other')
const attachmentGallery = ref<Array<{ url: string; title: string }>>([])
const attachmentActiveIndex = ref(0)

function detectAttachmentKind(url: string): 'image' | 'pdf' | 'other' {
  const value = String(url || '').trim()
  // 媒体代理为了保护 COS key，URL 路径不含扩展名，扩展名放在 ?ext=jpg 里。
  let ext = ''
  try {
    ext = String(new URL(value).searchParams.get('ext') || '').toLowerCase()
  } catch {
    ext = ''
  }
  if (!ext) {
    const path = (value.split('?')[0] || '').toLowerCase()
    ext = (path.match(/\.([a-z0-9]+)$/)?.[1] || '').toLowerCase()
  }
  if (ext === 'pdf') return 'pdf'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'].includes(ext)) return 'image'
  return 'other'
}

function openAttachment(url: string, title: string) {
  const value = String(url || '').trim()
  if (!value) return
  attachmentGallery.value = [{ url: value, title }]
  attachmentActiveIndex.value = 0
  attachmentUrl.value = value
  attachmentTitle.value = title
  attachmentKind.value = detectAttachmentKind(value)
  attachmentDialogVisible.value = true
}

function selectAttachmentIndex(index: number) {
  const target = attachmentGallery.value[index]
  if (!target) return
  attachmentActiveIndex.value = index
  attachmentUrl.value = target.url
  attachmentTitle.value = target.title
  attachmentKind.value = detectAttachmentKind(target.url)
}

function openAttachmentList(urls: readonly string[], prefix: string, startIndex = 0) {
  const gallery = urls
    .map((raw, idx) => ({
      url: String(raw || '').trim(),
      title: `${prefix} ${idx + 1}`,
    }))
    .filter((item) => Boolean(item.url))
  if (gallery.length === 0) return
  const safeIdx = Math.min(Math.max(startIndex, 0), gallery.length - 1)
  attachmentGallery.value = gallery
  selectAttachmentIndex(safeIdx)
  attachmentDialogVisible.value = true
}

function handleRecentDaysChange() {
  void loadInsight()
}

const recentEaten = computed(
  () => insight.value?.designHistory.recentEatenIngredients ?? []
)

/** ISO 时间 → 相对时间文案（X 天前 / X 个月前） */
function relativeTimeText(iso: string | null): string {
  if (!iso) return '未知时间'
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return '未知时间'
  const days = Math.floor((Date.now() - then.getTime()) / (24 * 60 * 60 * 1000))
  if (days <= 0) return '今天'
  if (days < 30) return `${days} 天前`
  const months = Math.floor(days / 30)
  return `${months} 个月前`
}

// 参考爱犬选择器
const dogPickerVisible = ref(false)
const dogPickerId = ref<string | null>(null)
const dogOptions = ref<DogProfile[]>([])
const dogLoading = ref(false)
const savingDog = ref(false)

/** 重名狗狗的区分：姓名 + 品种 + 性别 + 体重 + 年龄 */
function dogLabel(dog: DogProfile): string {
  const parts: string[] = [dog.name || '未命名']
  const breed = dog.breedName || dog.customBreedName
  if (breed) parts.push(breed)
  if (dog.gender) parts.push(DogGenderLabels[dog.gender])
  if (dog.currentWeightKg) parts.push(`${dog.currentWeightKg}kg`)
  const ageStr = dogAgeText(dog.birthday)
  if (ageStr) parts.push(ageStr)
  const ownerText = dogOwnerLabel(dog)
  if (ownerText) parts.push(ownerText)
  return parts.filter(Boolean).join(' · ')
}

/** 归属客户展示：微信昵称优先，缺失/占位时用手机号后四位兜底，都没有则显示"客户" */
function dogOwnerLabel(dog: DogProfile): string {
  const nickname = dog.ownerNickname?.trim()
  if (nickname && nickname !== '微信用户') return nickname
  const phone = dog.ownerPhone?.trim()
  if (phone) return maskPhone(phone)
  return '客户'
}

/** 手机号后四位掩码，如 138****5678 */
function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 4) return phone
  return `${digits.slice(0, 3)}****${digits.slice(-4)}`
}

/** 从出生日期计算年龄文本（岁/月） */
function dogAgeText(birthday?: string): string {
  if (!birthday) return ''
  const birth = new Date(birthday)
  const now = new Date()
  if (Number.isNaN(birth.getTime()) || birth > now) return ''
  const months =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth())
  if (months < 0) return ''
  if (months < 12) return `${months} 个月`
  const years = Math.floor(months / 12)
  const remMonths = months % 12
  return remMonths ? `${years} 岁 ${remMonths} 个月` : `${years} 岁`
}

async function searchDogs(keyword: string) {
  dogLoading.value = true
  try {
    const res = await dogApi.list({ search: keyword, pageSize: 50 })
    dogOptions.value = ((res as unknown as { data: DogProfile[] }).data ?? res ?? []) as DogProfile[]
  } catch {
    dogOptions.value = []
  } finally {
    dogLoading.value = false
  }
}

function openDogPicker() {
  dogPickerId.value = props.dogId ?? null
  dogPickerVisible.value = true
  searchDogs('')
}

async function saveDog() {
  if (!props.seriesId) {
    ElMessage.warning('缺少系列信息，无法设置参考爱犬')
    return
  }
  savingDog.value = true
  try {
    await recipeDesignerApi.setReferenceDog(props.seriesId, dogPickerId.value ?? null)
    ElMessage.success('参考爱犬已更新')
    dogPickerVisible.value = false
    emit('dog-changed', dogPickerId.value ?? null)
  } finally {
    savingDog.value = false
  }
}

async function loadInsight() {
  if (!props.dogId) {
    insight.value = null
    return
  }
  loading.value = true
  try {
    insight.value = await recipeDesignerApi.getDogDesignInsight(
      props.dogId,
      recentDays.value,
      props.draftId
    )
    if (!userSelectedTab.value) {
      activeTab.value = insight.value?.activeNutritionPlan ? 'plan' : 'profile'
    }
  } catch {
    insight.value = null
  } finally {
    loading.value = false
  }
}

// 中文来自选项字典（不阻塞面板加载）
ensureCurrentFoodOptions()
ensureChangeReasonOptions()
ensureStomachOptions()

watch(
  () => props.dogId,
  () => {
    activeTab.value = 'plan'
    userSelectedTab.value = false
    rulesExpanded.value = false
    editingInternalNote.value = false
    internalNoteInput.value = ''
    savingInternalNote.value = false
    loadInsight()
  },
  { immediate: true }
)

defineExpose({ loadInsight, allergyKeywords })
</script>

<style scoped>
.dog-insight-panel {
  min-height: 80px;
  font-feature-settings: 'tnum' on, 'lnum' on;
}

.panel-loading {
  min-height: 120px;
}

.inline-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}

.inline-icon--primary {
  color: #409eff;
}

.inline-icon--danger {
  color: #f56c6c;
}

/* ==================== 顶部固定锚定区 ==================== */
.dog-sticky-header {
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 0 -12px;
  padding: 12px 12px 0;
  background: #ffffff;
  border-bottom: 1px solid #ebeef5;
}

.dog-identity-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.dog-identity-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.dog-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: #ecf5ff;
  color: #409eff;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.dog-identity-text {
  min-width: 0;
  flex: 1;
}

.dog-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.dog-name {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  line-height: 1.3;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dog-stage-pill {
  padding: 2px 6px;
  border-radius: 4px;
  background: #f2f3f5;
  color: #606266;
  font-size: 11px;
  line-height: 1.2;
  white-space: nowrap;
}

.dog-summary {
  margin-top: 3px;
  color: #909399;
  font-size: 12px;
  line-height: 1.4;
  word-break: break-word;
}

.dog-identity-right {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.dog-order-lock-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #909399;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.dog-order-lock-btn:hover {
  background: #f5f7fa;
  color: #303133;
}

.dog-lock-tip {
  display: inline-flex;
  align-items: center;
  color: #909399;
  padding: 3px;
}

.dog-switch-btn {
  padding: 0 2px;
  height: auto;
  font-size: 12px;
}

/* 核心配餐双列指标条 */
.dog-specs-strip {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #f5f7fa;
}

.dog-spec-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-right: 8px;
}

.dog-spec-cell--divider {
  padding-right: 0;
  padding-left: 10px;
  border-left: 1px solid #e4e7ed;
}

.dog-spec-label {
  font-size: 11px;
  color: #909399;
  line-height: 1.2;
}

.dog-spec-value {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dog-spec-value--num {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.dog-spec-sub {
  font-size: 11px;
  font-weight: 400;
  color: #909399;
}

/* 一体式安全红线条 */
.dog-redline-banner {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #fef4f4;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dog-redline-banner--caution-only {
  background: #fdf8ee;
}

.dog-redline-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.dog-redline-allergy {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex: 1;
  padding: 0;
  border: 0;
  background: transparent;
  color: #f56c6c;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}

.dog-redline-allergy:hover .dog-redline-text {
  text-decoration: underline;
}

.dog-redline-placeholder {
  font-size: 12px;
  color: #606266;
  font-weight: 500;
}

.dog-redline-attach-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border: 0;
  border-radius: 6px;
  background: #ffffff;
  color: #409eff;
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: opacity 0.15s ease;
}

.dog-redline-attach-btn:hover {
  opacity: 0.85;
}

.dog-redline-caution {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: #303133;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.dog-redline-caution:hover .dog-redline-text {
  text-decoration: underline;
}

.dog-redline-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #e6a23c;
  flex-shrink: 0;
}

.dog-redline-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 极简下划线双页签 */
.dog-tab-bar {
  display: grid;
  grid-template-columns: 1fr 1fr;
  margin: 10px -12px 0;
  border-top: 1px solid #f2f3f5;
}

.dog-tab-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 9px 6px;
  border: 0;
  background: transparent;
  color: #909399;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: color 0.15s ease;
}

.dog-tab-btn:hover {
  color: #303133;
}

.dog-tab-btn.is-active {
  color: #303133;
  font-weight: 600;
}

.dog-tab-btn.is-active::after {
  content: '';
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 0;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: #409eff;
}

.dog-tab-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dog-tab-dot.is-confirmed {
  background: #67c23a;
}

.dog-tab-dot.is-pending {
  background: #e6a23c;
}

.dog-tab-count {
  padding: 0 5px;
  min-width: 16px;
  height: 16px;
  line-height: 16px;
  border-radius: 999px;
  background: #f2f3f5;
  color: #606266;
  font-size: 11px;
  font-weight: 500;
}

/* ==================== 页签内容区 ==================== */
.dog-tab-pane {
  padding-bottom: 12px;
}

.panel-section {
  padding: 14px 0;
  border-bottom: 1px solid #f0f2f5;
}

.panel-section:last-child {
  border-bottom: none;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 10px;
  color: #303133;
}

.section-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.section-title-text {
  font-weight: 600;
  font-size: 13px;
  color: #303133;
}

.section-order-no {
  font-size: 11px;
  color: #909399;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

/* ==================== 营养方案板块 ==================== */
.plan-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.plan-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.plan-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  white-space: nowrap;
}

.plan-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.plan-status-pill.is-confirmed {
  background: #f0f9eb;
  color: #529b2e;
}

.plan-status-pill.is-pending {
  background: #fdf6ec;
  color: #b88230;
}

.plan-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.plan-actions-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.plan-action-pill {
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: #f5f7fa;
  color: #606266;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.plan-action-pill:hover {
  background: #ecf5ff;
  color: #409eff;
}

.plan-summary-text {
  margin-top: 10px;
  font-size: 12.5px;
  line-height: 1.55;
  color: #606266;
  word-break: break-word;
}

.plan-numeric-block {
  margin-top: 12px;
}

.plan-subhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 11px;
  font-weight: 500;
  color: #909399;
}

.plan-subhead-hint {
  font-weight: 400;
}

.plan-numeric-list {
  border-radius: 10px;
  background: #f5f7fa;
  overflow: hidden;
}

.plan-numeric-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 8px 10px;
  border: 0;
  border-bottom: 1px solid #ebeef5;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.plan-numeric-row:last-child {
  border-bottom: 0;
}

.plan-numeric-row:hover {
  background: #ecf5ff;
}

.plan-numeric-label {
  font-size: 12px;
  color: #303133;
  line-height: 1.4;
  min-width: 0;
  word-break: break-word;
}

.plan-numeric-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 5px;
  background: #fdf3e4;
  color: #b8771b;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
  margin-left: auto;
  max-width: 100%;
  word-break: break-word;
}

.plan-numeric-info {
  font-size: 11px;
  opacity: 0.72;
}

.plan-rules-block {
  margin-top: 12px;
}

.plan-rules-toggle {
  padding: 0;
  border: 0;
  background: transparent;
  color: #409eff;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.plan-rules-toggle:hover {
  text-decoration: underline;
}

.plan-rules-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.plan-rule-row {
  width: 100%;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  padding: 6px;
  margin: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.plan-rule-row:hover {
  background: #f5f7fa;
}

.plan-rule-content {
  min-width: 0;
  flex: 1;
  font-size: 12px;
  line-height: 1.5;
  color: #606266;
  word-break: break-word;
}

.plan-rule-content.is-clamped {
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.plan-rule-label {
  font-weight: 600;
  color: #303133;
}

.plan-rule-sep {
  color: #c0c4cc;
}

.plan-rule-note {
  color: #909399;
}

.plan-rule-chevron {
  width: 14px;
  height: 14px;
  color: #c0c4cc;
  flex-shrink: 0;
  margin-top: 2px;
}

/* 无特殊方案状态卡 */
.clinical-plan-empty-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #f5f7fa;
}

.clinical-plan-empty-text {
  min-width: 0;
}

.clinical-plan-empty-title {
  font-size: 12.5px;
  font-weight: 600;
  color: #303133;
}

.clinical-plan-empty-sub {
  margin-top: 2px;
  font-size: 11px;
  color: #909399;
}

.clinical-plan-create-btn {
  padding: 5px 9px;
  border: 0;
  border-radius: 6px;
  background: #ecf5ff;
  color: #409eff;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: opacity 0.15s ease;
}

.clinical-plan-create-btn:hover {
  opacity: 0.85;
}

/* ==================== 内部设计备忘 ==================== */
.internal-note-header {
  justify-content: space-between;
}

.internal-note-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.internal-only-badge {
  padding: 1px 6px;
  border-radius: 4px;
  background: #f2f3f5;
  color: #909399;
  font-size: 11px;
  font-weight: 400;
}

.internal-note-edit-btn {
  padding: 0 4px;
  height: auto;
  font-size: 12px;
}

.internal-note-body {
  background: #fdf9f0;
  border-left: 3px solid #e6a23c;
  border-radius: 6px;
  padding: 9px 11px;
  font-size: 12.5px;
  color: #303133;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.internal-note-updated {
  margin-top: 6px;
  font-size: 11px;
  color: #909399;
}

.internal-note-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.internal-note-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

/* ==================== 本单与档案板块 ==================== */
.order-kpi-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  margin-bottom: 8px;
}

.order-kpi-card {
  padding: 8px 10px;
  border-radius: 8px;
  background: #f5f7fa;
  min-width: 0;
}

.order-kpi-card--warn {
  background: #fdf6ec;
}

.order-kpi-card--warn .order-kpi-value {
  color: #b88230;
}

.order-kpi-value {
  margin-top: 3px;
  font-size: 12.5px;
  font-weight: 600;
  color: #303133;
  line-height: 1.45;
  word-break: break-word;
}

.order-bg-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px 10px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed #ebeef5;
}

.order-bg-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.order-bg-item--full {
  grid-column: 1 / -1;
}

.order-bg-value {
  font-size: 12px;
  color: #606266;
  line-height: 1.5;
  word-break: break-word;
}

.fact-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 8px;
}

.fact-row--stacked {
  display: block;
}

.fact-row--stacked .fact-label {
  display: block;
  margin-bottom: 3px;
}

.fact-row--stacked .fact-value {
  display: block;
  text-align: left;
  line-height: 1.55;
  word-break: break-word;
}

.fact-row--secondary .fact-label,
.fact-row--secondary .fact-value {
  color: #909399;
}

.fact-label {
  font-size: 11px;
  color: #909399;
}

.fact-value {
  font-size: 12.5px;
  color: #303133;
  word-break: break-word;
  white-space: pre-wrap;
}

.fact-value--block {
  padding: 9px 11px;
  background: #f5f7fa;
  border-radius: 8px;
  line-height: 1.6;
}

.inline-meta-tag {
  margin-left: 4px;
}

/* 过敏信息 */
.allergy-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.allergy-chip {
  max-width: 100%;
}

.allergy-chip__certainty {
  margin-left: 2px;
  font-weight: 600;
}

.allergy-chip__source {
  margin-left: 5px;
  font-size: 10px;
  opacity: 0.7;
}

/* 随单附件 */
.order-attachments {
  margin-top: 10px;
}

.attachment-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 5px;
  font-size: 12px;
}

.attachment-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border: 0;
  border-radius: 6px;
  background: #ecf5ff;
  color: #409eff;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.attachment-chip:hover {
  background: #d9ecff;
}

.attachment-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font: inherit;
  cursor: pointer;
}

.attachment-link:hover {
  text-decoration: underline;
}

/* 折叠区 */
.panel-section--collapse {
  padding-top: 2px;
}

.panel-section--collapse :deep(.el-collapse) {
  border-top: none;
  border-bottom: none;
}

.panel-section--collapse :deep(.el-collapse-item__header) {
  font-size: 12.5px;
  font-weight: 600;
  color: #303133;
  border-bottom: 1px solid #f0f2f5;
  height: 42px;
}

.panel-section--collapse :deep(.el-collapse-item__wrap) {
  border-bottom: none;
}

.panel-section--collapse :deep(.el-collapse-item__content) {
  padding-bottom: 10px;
}

/* 就诊 / 体检 */
.record-block {
  padding: 4px 0;
}

.record-block + .record-block {
  margin-top: 8px;
}

.record-head {
  margin-bottom: 6px;
}

.record-title {
  font-size: 11px;
  font-weight: 600;
  color: #909399;
}

.record-timeline-card {
  padding: 9px 10px;
  border-radius: 8px;
  background: #f5f7fa;
}

.record-timeline-card + .record-timeline-card {
  margin-top: 6px;
}

.record-meta-line {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #909399;
  margin-bottom: 3px;
}

.record-line {
  font-size: 12px;
  color: #303133;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 基础档案 */
.profile-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 12px;
}

.profile-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.profile-item .label {
  font-size: 11px;
  color: #909399;
}

.profile-item .value {
  font-size: 12.5px;
  color: #303133;
  word-break: break-word;
}

.energy-card {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 8px;
  margin-top: 10px;
  background: #ecf5ff;
  border-radius: 8px;
  padding: 8px 10px;
}

.energy-label {
  font-size: 11px;
  color: #409eff;
  flex-shrink: 0;
}

.energy-value {
  font-size: 13px;
  font-weight: 700;
  color: #303133;
}

.energy-detail {
  font-size: 12px;
  color: #606266;
}

.weight-plan-card {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #f4f7f5;
  border: 1px solid #dce6df;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.weight-plan-card__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.weight-plan-card__meta {
  font-size: 12px;
  color: #303133;
  line-height: 1.45;
}

.weight-plan-card__pending {
  font-size: 11px;
  color: #b88230;
  font-weight: 600;
}

/* 历史订单食谱 */
.history-recipe-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.history-subsection + .history-subsection {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed #ebeef5;
}

.history-subsection-title {
  margin-bottom: 6px;
  font-size: 11px;
  font-weight: 600;
  color: #909399;
}

.history-recipe-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #f5f7fa;
}

.history-recipe-row--clickable {
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.history-recipe-row--clickable:hover {
  background: #ecf5ff;
}

.history-recipe-body {
  min-width: 0;
  flex: 1;
}

.history-recipe-name {
  color: #303133;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.45;
  word-break: break-word;
}

.history-recipe-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
  color: #909399;
  font-size: 11px;
}

.history-recipe-chevron {
  width: 14px;
  height: 14px;
  color: #c0c4cc;
  flex-shrink: 0;
}

/* 近期吃过的食材 */
.ai-tip {
  color: #c0c4cc;
  cursor: help;
}

.recent-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}

.recent-toolbar-hint {
  font-size: 11px;
  color: #909399;
}

.recent-days-select {
  margin-left: auto;
  width: 82px;
  flex-shrink: 0;
}

.ingredient-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ingredient-chip .chip-count {
  opacity: 0.75;
  margin-left: 2px;
}

.ingredient-chip .chip-time {
  margin-left: 5px;
  font-size: 10px;
  opacity: 0.65;
}

/* 空状态 */
.empty-tip {
  font-size: 12px;
  color: #909399;
  padding: 6px 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.empty-tip--center {
  padding: 20px 0;
}

.empty-tip-note {
  margin-top: 4px;
  font-size: 12px;
  color: #9aa3af;
  line-height: 1.6;
}

.form-tip {
  font-size: 12px;
  color: #909399;
  margin-top: 8px;
  line-height: 1.6;
}

/* ==================== 弹窗样式 ==================== */
.constraint-detail-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.constraint-detail-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid #ebeef5;
}

.constraint-detail-value {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.constraint-basis-card {
  background: #f8fafc;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  padding: 12px 14px;
}

.constraint-basis-card__title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.constraint-basis-card__sub {
  margin-top: 2px;
  font-size: 11px;
  color: #909399;
}

.constraint-basis-card__text {
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.65;
  color: #303133;
  white-space: pre-wrap;
}

.constraint-source-box {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed #dcdfe6;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.constraint-source-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.constraint-source-item__label {
  font-size: 11px;
  font-weight: 600;
  color: #606266;
}

.constraint-source-item__value {
  font-size: 12.5px;
  line-height: 1.6;
  color: #303133;
  white-space: pre-wrap;
}

.constraint-source-item__quote {
  font-size: 12px;
  line-height: 1.6;
  color: #4b5563;
  background: #ffffff;
  border-left: 3px solid #cbd5e1;
  padding: 6px 10px;
  border-radius: 4px;
  white-space: pre-wrap;
}

.plan-overview-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.plan-overview-origin {
  font-size: 12px;
  color: #409eff;
  background: #ecf5ff;
  border-radius: 6px;
  padding: 6px 10px;
}

.plan-overview-section__title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 4px;
}

.plan-overview-section__text {
  font-size: 13px;
  line-height: 1.65;
  color: #606266;
}

.plan-overview-section__text--pre {
  white-space: pre-wrap;
}

.history-dialog-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
  color: #909399;
  font-size: 12px;
}

.history-dialog-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px;
}

.history-dialog-grid h4 {
  margin: 0 0 10px;
  color: #303133;
  font-size: 14px;
}

.history-ingredient-list {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  overflow: hidden;
}

.history-ingredient-list li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 10px;
  border-bottom: 1px solid #f2f3f5;
  color: #606266;
  font-size: 12px;
}

.history-ingredient-list li:last-child {
  border-bottom: 0;
}

.history-ingredient-list li span:last-child {
  color: #909399;
  white-space: nowrap;
}

.history-macro-table {
  width: 100%;
  border-collapse: collapse;
  border: 1px solid #ebeef5;
  font-size: 12px;
}

.history-macro-table th,
.history-macro-table td {
  padding: 7px 8px;
  border-bottom: 1px solid #f2f3f5;
  text-align: left;
}

.history-macro-table th {
  color: #909399;
  font-weight: 500;
  background: #fafafa;
}

.history-macro-table tr:last-child td {
  border-bottom: 0;
}

.attachment-gallery-switcher {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid #ebeef5;
}

.attachment-gallery-pill {
  padding: 4px 10px;
  border: 1px solid #dcdfe6;
  border-radius: 6px;
  background: #ffffff;
  color: #606266;
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
}

.attachment-gallery-pill:hover {
  border-color: #c6e2ff;
  color: #409eff;
}

.attachment-gallery-pill.is-active {
  border-color: #409eff;
  background: #ecf5ff;
  color: #409eff;
  font-weight: 600;
}

.attachment-preview-body {
  min-height: 240px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.attachment-preview-image {
  max-width: 100%;
  max-height: 68vh;
}

.attachment-preview-pdf {
  width: 100%;
  height: 68vh;
  border: 0;
}

.attachment-preview-fallback {
  text-align: center;
  color: #606266;
}
</style>
