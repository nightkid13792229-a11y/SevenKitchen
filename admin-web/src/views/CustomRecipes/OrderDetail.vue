<template>
  <div class="order-detail-shell" v-loading="loading">
    <!-- 1. 固定顶栏：滚动时不丢失单号、状态、狗狗、份数与交付时效 -->
    <div class="drawer-sticky-header">
      <div class="header-main">
        <div class="header-top-row">
          <span class="order-no mono">{{ order?.orderId || props.orderId }}</span>
          <el-button
            v-if="order?.orderId"
            link
            type="primary"
            size="small"
            @click="copyOrderNo"
          >
            复制
          </el-button>
          <el-tag v-if="order" :type="statusTagType" size="small">
            {{ statusText }}
          </el-tag>
          <el-tag
            v-if="order?.isSelfUse"
            size="small"
            effect="plain"
            class="self-use-tag"
          >
            自用
          </el-tag>
          <el-tag v-else-if="order?.isGift" type="success" size="small" effect="plain">
            0元赠送
          </el-tag>
          <el-tag
            v-else-if="isOfflinePaidOrder"
            type="info"
            size="small"
            effect="plain"
          >
            线下收款
          </el-tag>
          <el-tag
            v-if="isInternalCustomer && !order?.isSelfUse"
            type="danger"
            size="small"
            effect="plain"
            class="internal-customer-tag"
          >
            {{ INTERNAL_CUSTOMER_BADGE }}
          </el-tag>
          <el-tag
            v-if="openAftersales.length > 0"
            type="warning"
            size="small"
          >
            售后中
          </el-tag>
          <el-tag
            v-if="hasOfflineRefundInfo"
            type="danger"
            size="small"
            effect="plain"
          >
            线下已退 ¥{{ formatMoney(order?.offlineRefundAmount) }}
          </el-tag>
          <el-tag
            v-else-if="hasRefundInfo && refundSucceeded"
            type="danger"
            size="small"
            effect="plain"
          >
            已退款 ¥{{ formatMoney(order?.refundAmount) }}
          </el-tag>
        </div>

        <div v-if="order" class="header-summary-row">
          <span class="summary-dog">{{ order.dog?.name || '未关联狗狗' }}</span>
          <span class="summary-dot">·</span>
          <span>购买 <strong>{{ multiRecipeQuantity }} 份</strong></span>
          <span class="summary-dot">·</span>
          <span>
            预计交付 {{ deliveryInfo.dateText || '未测算' }}
            <el-tag
              v-if="deliveryInfo.overdue"
              type="danger"
              size="small"
              class="overdue-tag"
            >
              {{ deliveryInfo.text }}
            </el-tag>
            <span v-else-if="deliveryInfo.text" class="countdown-text">
              {{ deliveryInfo.text }}
            </span>
          </span>
          <span class="summary-dot">·</span>
          <span :class="['summary-amount', { 'is-gift': order.isGift }]">
            {{ headerAmountSummary }}
          </span>
        </div>
      </div>

      <div class="header-tools">
        <el-button
          size="small"
          :loading="loading"
          @click="refreshOrder"
        >
          刷新
        </el-button>
        <el-button
          size="small"
          @click="emit('close')"
        >
          关闭
        </el-button>
      </div>
    </div>

    <!-- 2. 可滚动主体区 -->
    <div v-if="order" class="drawer-scroll-body">
      <!-- 2a. 顶置风险提醒带 -->
      <div v-if="hasTopAlerts" class="risk-banners">
        <el-alert
          v-if="allergyComparison.changed || medicalComparison.changed"
          type="warning"
          :closable="false"
          show-icon
          class="profile-updated-alert"
          title="下单后档案有更新，请按最新信息设计"
        >
          <template #default>
            <div class="alert-row">
              <span>{{ profileUpdateDetail }}</span>
              <el-button
                v-if="order.dog?.id"
                link
                type="primary"
                size="small"
                @click="openDogHealthProfile"
              >
                健康档案 ↗
              </el-button>
            </div>
          </template>
        </el-alert>

        <el-alert
          v-if="openAftersales.length > 0"
          type="warning"
          :closable="false"
          show-icon
          class="aftersale-alert"
        >
          <template #title>
            <span>
              当前有 {{ openAftersales.length }} 条进行中的售后/调整单
              <template v-if="primaryOpenAftersale">
                （{{ primaryOpenAftersale.statusLabel }} · 已等待 {{ formatWaitingHours(primaryOpenAftersale.hoursWaiting) }}）
              </template>
            </span>
          </template>
          <template #default>
            <div class="alert-row">
              <div class="aftersale-alert__desc">
                <el-tag
                  v-if="primaryOpenAftersale?.source === 'STAFF'"
                  size="small"
                  type="warning"
                  effect="plain"
                  class="aftersale-source-tag"
                >
                  商家发起
                </el-tag>
                <span>{{ primaryOpenAftersale?.description || '请在售后待办中继续处理' }}</span>
              </div>
              <el-button
                size="small"
                type="warning"
                plain
                @click="goToAftersaleCenter"
              >
                去售后待办处理 →
              </el-button>
            </div>
          </template>
        </el-alert>

        <el-alert
          v-if="hasRefundInfo && !refundSucceeded"
          type="error"
          :closable="false"
          show-icon
          title="线上退款尚未确认成功"
          description="退款尚未确认成功，请到微信商户平台核实后再答复顾客。"
        />
      </div>

      <!-- 2b. 订单进度条 -->
      <div class="detail-card stage-card">
        <div class="card-header">
          <span class="card-title">订单进度</span>
          <span class="card-sub">提交于 {{ formatDateTime(order.createdAt) }}</span>
        </div>

        <div class="stage-steps" :style="{ gridTemplateColumns: `repeat(${stageSteps.length}, minmax(0, 1fr))` }">
          <div
            v-for="(step, idx) in stageSteps"
            :key="step.key"
            :class="['stage-step', `is-${step.state}`]"
          >
            <div class="stage-step__dot">
              <span v-if="step.state === 'done'">✓</span>
              <span v-else-if="step.state === 'cancelled'">✕</span>
              <span v-else>{{ idx + 1 }}</span>
            </div>
            <div class="stage-step__label">{{ step.label }}</div>
            <div class="stage-step__time">{{ step.time || '—' }}</div>
          </div>
        </div>

        <div v-if="order.cancelledAt || order.cancellationReason" class="cancel-reason-bar">
          <span class="cancel-reason-bar__label">取消说明：</span>
          <span>
            {{ order.cancellationReason || '已取消' }}
            <template v-if="order.cancelledAt">
              （{{ formatDateTime(order.cancelledAt) }}）
            </template>
          </span>
        </div>
      </div>

      <!-- 2c. 核心履约卡片（食谱设计与交付） -->
      <div class="detail-card recipe-creation-section" v-if="canDeliver">
        <div class="delivery-toolbar">
          <div class="delivery-toolbar__left">
            <span class="delivery-toolbar__label">
              {{ isDeliveredOrCompleted ? `已交付的食谱（共 ${deliveredRecipesList.length || multiRecipeQuantity} 份）` : '食谱设计与交付' }}
            </span>
            <el-tag
              v-if="isDeliveredOrCompleted"
              size="small"
              type="success"
              effect="plain"
            >
              {{ latestDeliverySummaryTag }}
            </el-tag>
            <el-tag
              v-else-if="hasOrderDesignSlots"
              size="small"
              type="primary"
              effect="plain"
            >
              {{ designProgress.text }}
            </el-tag>
            <el-tag v-else size="small" type="info" effect="plain">
              尚未开始设计
            </el-tag>
          </div>

          <div class="delivery-toolbar__actions">
            <el-button
              v-if="!isDeliveredOrCompleted && order.dog?.id"
              type="primary"
              size="small"
              :loading="openingDesigner"
              :disabled="!canStartDesign || openingDesigner"
              @click="openInDesigner"
            >
              {{ designEntryLabel }}
            </el-button>
            <el-button
              v-if="canInitiateAdjustment"
              type="warning"
              size="small"
              plain
              :loading="adjustSubmitting"
              @click="openAdjustDialog"
            >
              代客发起调整
            </el-button>
          </div>
        </div>

        <!-- 场景 A：已交付 / 已完成 → 展示本单全部已交付食谱清单 + 交付历史 -->
        <template v-if="isDeliveredOrCompleted">
          <div v-if="deliveredRecipesList.length > 0" class="delivered-recipes-list">
            <div
              v-for="(item, idx) in deliveredRecipesList"
              :key="item.deliveryItemId || item.recipeId || idx"
              class="delivered-recipe-row"
            >
              <div class="delivered-recipe-row__main">
                <div class="delivered-recipe-row__title">
                  <span class="slot-index">第 {{ idx + 1 }} 份</span>
                  <span class="delivered-recipe-row__name">{{ item.name || '已交付食谱' }}</span>
                  <el-tag v-if="item.version" size="small" type="info" effect="plain">
                    v{{ item.version }}
                  </el-tag>
                  <el-tag
                    v-if="item.deliveryItemId && openAftersaleItemIdSet.has(item.deliveryItemId)"
                    size="small"
                    type="warning"
                  >
                    售后调整中
                  </el-tag>
                </div>
                <div
                  v-if="item.nutritionStandard || item.energyDensityKcalPerKg"
                  class="delivered-recipe-row__meta"
                >
                  <span v-if="item.nutritionStandard">营养标准：{{ item.nutritionStandard }}</span>
                  <span v-if="item.energyDensityKcalPerKg">
                    能量密度：{{ item.energyDensityKcalPerKg }} kcal/kg
                  </span>
                </div>
              </div>
              <el-button
                size="small"
                type="primary"
                plain
                @click="viewRecipeById(item.recipeId)"
              >
                查看完整食谱 ↗
              </el-button>
            </div>
          </div>

          <!-- 交付历史记录（可折叠，保留全部版本/时间/交付人/通知状态） -->
          <div v-if="deliveryHistory.length" class="delivery-history-box">
            <button
              type="button"
              class="collapse-trigger"
              @click="deliveryHistoryExpanded = !deliveryHistoryExpanded"
            >
              <span>
                {{ deliveryHistoryExpanded ? '▾' : '▸' }}
                交付历史记录（共 {{ deliveryHistory.length }} 版）
              </span>
              <span class="collapse-trigger__hint">
                {{ deliveryHistoryExpanded ? '收起' : '展开查看版本与通知状态' }}
              </span>
            </button>

            <div v-if="deliveryHistoryExpanded" class="delivery-history__list">
              <div
                v-for="item in deliveryHistory"
                :key="item.id"
                class="delivery-history__row"
              >
                <span class="delivery-history__version">
                  第 {{ item.version }} 版
                  <el-tag v-if="item.isCurrent" size="small" type="success">
                    当前
                  </el-tag>
                </span>
                <span class="delivery-history__time">
                  {{ formatDateTime(item.deliveredAt) }}
                </span>
                <span class="delivery-history__by">
                  交付人 {{ item.deliveredByName || item.deliveredBy }}
                </span>
                <span class="delivery-history__notify">
                  {{ notifyStatusText(item.notifyStatus) }}
                </span>
              </div>
            </div>
          </div>

          <!-- 无槽位的老单份订单仍保留折叠式「重新交付」兜底 -->
          <div
            v-if="!hasOrderDesignSlots && !isMultiRecipeOrder"
            class="legacy-collapse-box"
          >
            <button
              type="button"
              class="collapse-trigger"
              @click="legacyCandidatesExpanded = !legacyCandidatesExpanded"
            >
              <span>
                {{ legacyCandidatesExpanded ? '▾' : '▸' }}
                特殊情况：重新交付食谱（旧候选列表，共 {{ candidates.length }} 份可选）
              </span>
              <span class="collapse-trigger__hint">
                {{ legacyCandidatesExpanded ? '收起' : '展开选择' }}
              </span>
            </button>

            <div v-if="legacyCandidatesExpanded" class="legacy-collapse-body">
              <p class="section-desc">
                重新交付会替换当前交付的食谱，并再次给顾客发送通知。为防误操作，这里默认不预选，请核对后再手动选中。
              </p>

              <div v-loading="candidatesLoading" class="candidate-list">
                <el-radio-group
                  v-if="candidates.length"
                  v-model="selectedCandidateId"
                  class="candidate-group"
                >
                  <el-radio
                    v-for="candidate in candidates"
                    :key="candidate.recipeId"
                    :value="candidate.recipeId"
                    class="candidate-item"
                  >
                    <span class="candidate-name">{{ candidate.name }}</span>
                    <span class="candidate-meta">
                      v{{ candidate.version }} · 更新于 {{ formatDateTime(candidate.updatedAt) }}
                    </span>
                    <el-tag v-if="candidate.linkedToThisOrder" type="success" size="small">
                      当前已挂
                    </el-tag>
                  </el-radio>
                </el-radio-group>
                <el-empty
                  v-if="!candidatesLoading && !candidates.length"
                  :image-size="60"
                  description="暂无可重新交付的私密定制食谱"
                />
              </div>

              <div class="delivery-actions">
                <el-button
                  v-if="isAdmin"
                  type="warning"
                  plain
                  :disabled="!selectedCandidateId"
                  :loading="delivering"
                  @click="deliverSelectedRecipe"
                >
                  {{ isRedelivery ? '重新交付' : '交付到订单' }}
                </el-button>
                <span v-else class="admin-only-tip">
                  {{ ADMIN_ONLY_TIP }}：交付食谱（含重新交付）会给顾客发通知，只有管理员能做
                </span>
              </div>
              <p class="delivery-warning">
                重新交付会替换当前交付的食谱，并再次给顾客发送通知。
              </p>
            </div>
          </div>

          <p v-if="!hasOrderDesignSlots && isMultiRecipeOrder" class="delivery-warning">
            该订单已经交付过，暂不支持批量重新交付；如需调整请走售后流程。
          </p>
        </template>

        <!-- 场景 B & C：已付款 / 制作中 -->
        <template v-else>
          <!-- 场景 B：已进入「本单设计工作台」 -->
          <template v-if="hasOrderDesignSlots">
            <div class="workspace-progress-panel">
              <div class="workspace-progress-head">
                <div>
                  <div class="workspace-progress-title">本单已进入「订单设计」流程</div>
                  <div class="workspace-progress-sub">
                    本单 {{ designWorkspace?.quantity ?? multiRecipeQuantity }} 份，已就绪
                    {{ designWorkspace?.readyCount ?? 0 }} 份；全部就绪后可进入本单工作台由管理员最终提交交付。
                  </div>
                </div>
              </div>

              <el-progress
                :percentage="designProgress.percent"
                :status="designProgress.complete ? 'success' : ''"
                :stroke-width="8"
                class="workspace-progress-bar"
              />

              <div class="slot-list">
                <div
                  v-for="(slot, idx) in designWorkspace?.slots || []"
                  :key="slot.designId"
                  class="slot-row"
                >
                  <div class="slot-row__main">
                    <div class="slot-row__title">
                      <span class="slot-index">第 {{ idx + 1 }} 份</span>
                      <span class="slot-name">{{ slot.name || '未命名食谱' }}</span>
                      <el-tag
                        size="small"
                        :type="orderDesignStatusTagType(slot.status)"
                        effect="plain"
                      >
                        {{ orderDesignStatusLabel(slot.status) }}
                      </el-tag>
                      <el-tag v-if="slot.stale" size="small" type="danger" effect="plain">
                        改稿后未重新入单
                      </el-tag>
                    </div>
                    <div class="slot-row__meta">
                      更新于 {{ formatDateTime(slot.updatedAt) }}
                    </div>
                  </div>
                  <el-button
                    v-if="slot.status !== 'DELIVERED'"
                    size="small"
                    plain
                    @click="openSlotEditor(slot)"
                  >
                    去编辑 ↗
                  </el-button>
                </div>
              </div>
            </div>
          </template>

          <!-- 场景 C：尚未建立本单设计槽位 -->
          <template v-else>
          <div class="primary-flow-banner">
            <div class="primary-flow-banner__text">
              <div class="primary-flow-banner__title">
                推荐主流程：进入「本单设计工作台」新建 {{ multiRecipeQuantity }} 份食谱
              </div>
              <div class="primary-flow-banner__desc">
                点击「{{ designEntryLabel }}」后订单自动转入制作中，可从模板新建或起草空白食谱，齐套后再统一交付给顾客。
              </div>
              <div v-if="legacyOrderWithoutDesignSlots" class="design-workspace-note">
                本单还没有本单设计记录（老订单）：进入「{{ designEntryLabel }}」可为本单新建设计；下方旧候选交付仍然可用。
              </div>
            </div>
          </div>

          <!-- 折叠收纳：从已设计好的食谱直接交付（默认收起 + 取消默认勾选） -->
          <div class="legacy-collapse-box">
            <button
              type="button"
              class="collapse-trigger"
              @click="legacyCandidatesExpanded = !legacyCandidatesExpanded"
            >
              <span>
                {{ legacyCandidatesExpanded ? '▾' : '▸' }}
                特殊情况：{{ isMultiRecipeOrder ? `从已有食谱一次性交付 ${multiRecipeQuantity} 份` : '从已设计好的食谱交付' }}
                （{{ order.dog?.name || '这只狗' }}共 {{ candidates.length }} 份可选）
              </span>
              <span class="collapse-trigger__hint">
                {{ legacyCandidatesExpanded ? '收起' : '展开选择' }}
              </span>
            </button>

            <div v-if="legacyCandidatesExpanded" class="legacy-collapse-body">
              <template v-if="isMultiRecipeOrder">
                <div class="legacy-sub-title">一次性交付 {{ multiRecipeQuantity }} 份食谱</div>
                <p class="section-desc">
                  本单购买了 {{ multiRecipeQuantity }} 份，这里列出「{{ order.dog?.name || '这只狗' }}」的全部私密定制候选。
                  为防误把旧食谱发给新订单，这里默认不勾选，请核对更新时间后勾选恰好 {{ multiRecipeQuantity }} 份再交付。
                </p>

                <div class="multi-recipe-progress">
                  <span class="multi-recipe-progress__designed">{{ multiRecipeProgressText }}</span>
                  <span class="multi-recipe-progress__selected">
                    已选 {{ selectedBatchRecipeIds.length }} / {{ multiRecipeQuantity }} 份
                  </span>
                </div>
                <p v-if="candidates.length < multiRecipeQuantity" class="delivery-warning">
                  候选食谱还差 {{ multiRecipeQuantity - candidates.length }} 份才能交齐；
                  请先点上方「{{ designEntryLabel }}」补满这 {{ multiRecipeQuantity }} 份。
                </p>
              </template>
              <template v-else>
                <div class="legacy-sub-title">
                  {{ isRedelivery ? '重新交付食谱' : '从已设计好的食谱交付' }}
                </div>
                <p class="section-desc">
                  这里只列出「{{ order.dog?.name || '这只狗' }}」的私密定制食谱（该顾客 + 该狗狗）。
                  为防误把旧食谱发给新订单，这里默认不勾选，请核对更新时间后再手动选择。
                </p>
              </template>

              <div v-loading="candidatesLoading" class="candidate-list">
                <el-checkbox-group
                  v-if="isMultiRecipeOrder && candidates.length"
                  v-model="selectedBatchRecipeIds"
                  class="candidate-group"
                >
                  <el-checkbox
                    v-for="candidate in candidates"
                    :key="candidate.recipeId"
                    :value="candidate.recipeId"
                    :disabled="!isBatchRecipeSelectable(candidate.recipeId)"
                    class="candidate-item"
                  >
                    <span class="candidate-name">{{ candidate.name }}</span>
                    <span class="candidate-meta">
                      v{{ candidate.version }} · 更新于 {{ formatDateTime(candidate.updatedAt) }}
                    </span>
                    <el-tag v-if="candidate.linkedToThisOrder" type="success" size="small">
                      当前已挂
                    </el-tag>
                  </el-checkbox>
                </el-checkbox-group>

                <el-radio-group
                  v-if="!isMultiRecipeOrder && candidates.length"
                  v-model="selectedCandidateId"
                  class="candidate-group"
                >
                  <el-radio
                    v-for="candidate in candidates"
                    :key="candidate.recipeId"
                    :value="candidate.recipeId"
                    class="candidate-item"
                  >
                    <span class="candidate-name">{{ candidate.name }}</span>
                    <span class="candidate-meta">
                      v{{ candidate.version }} · 更新于 {{ formatDateTime(candidate.updatedAt) }}
                    </span>
                    <el-tag v-if="candidate.linkedToThisOrder" type="success" size="small">
                      当前已挂
                    </el-tag>
                  </el-radio>
                </el-radio-group>

                <el-empty
                  v-if="!candidatesLoading && !candidates.length"
                  :image-size="64"
                  description="这只狗还没有已发布的定制食谱，请先点上方「开始设计」"
                />
              </div>

              <div class="delivery-actions">
                <template v-if="isMultiRecipeOrder">
                  <el-button
                    v-if="isAdmin"
                    type="primary"
                    plain
                    :disabled="!canSubmitBatchDelivery"
                    :loading="batchDelivering"
                    @click="deliverBatchRecipes"
                  >
                    一次性交付 {{ multiRecipeQuantity }} 份
                  </el-button>
                  <span v-else class="admin-only-tip">
                    {{ ADMIN_ONLY_TIP }}：一次性交付多份食谱会给顾客发通知，只有管理员能做
                  </span>
                </template>
                <template v-else>
                  <el-button
                    v-if="isAdmin"
                    type="primary"
                    plain
                    :disabled="!selectedCandidateId"
                    :loading="delivering"
                    @click="deliverSelectedRecipe"
                  >
                    {{ isRedelivery ? '重新交付' : '交付到订单' }}
                  </el-button>
                  <span v-else class="admin-only-tip">
                    {{ ADMIN_ONLY_TIP }}：交付食谱（含重新交付）会给顾客发通知，只有管理员能做
                  </span>
                </template>
              </div>

              <p v-if="batchDeliverError" class="delivery-error">
                {{ batchDeliverError }}
              </p>
            </div>
          </div>
          </template>
        </template>
      </div>

      <!-- 2d. 定制需求与备注卡片 -->
      <div class="detail-card">
        <div class="card-header">
          <span class="card-title">定制需求与备注</span>
        </div>

        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-tile__label">定制目标</div>
            <div class="metric-tile__value">{{ getGoalText(order.targetGoal) }}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile__label">购买份数</div>
            <div class="metric-tile__value">{{ multiRecipeQuantity }} 份</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile__label">预约日期</div>
            <div class="metric-tile__value">{{ formatDate(order.scheduledDate) }}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile__label">预计交付</div>
            <div class="metric-tile__value">
              <span>{{ deliveryInfo.dateText || '未测算' }}</span>
              <el-tag
                v-if="deliveryInfo.overdue"
                type="danger"
                size="small"
                class="metric-overdue-tag"
              >
                {{ deliveryInfo.text }}
              </el-tag>
            </div>
          </div>
        </div>

        <!-- 订单备注（暖色高亮，设计避坑必看） -->
        <div v-if="order.additionalNotes" class="notes-highlight">
          <div class="notes-highlight__title">订单备注</div>
          <p class="notes-highlight__body">{{ order.additionalNotes }}</p>
        </div>
        <div v-else class="empty-inline-row">
          订单备注：顾客未填写备注
        </div>

        <!-- 附件：有附件时支持图片原位预览；无附件时一行轻灰带过 -->
        <div v-if="order.attachmentsRecords && order.attachmentsRecords.length > 0" class="attachments-block">
          <div class="attachments-block__title">
            附件（{{ order.attachmentsRecords.length }}）
          </div>
          <div class="attachments-list">
            <div
              v-for="attachment in order.attachmentsRecords"
              :key="attachment.id"
              class="attachment-item"
            >
              <el-icon class="attachment-icon"><Document /></el-icon>
              <span class="file-name" :title="attachment.fileName">{{ attachment.fileName }}</span>
              <div class="attachment-actions">
                <el-button
                  v-if="isImageAttachment(attachment)"
                  link
                  type="primary"
                  size="small"
                  @click="previewAttachment(attachment)"
                >
                  预览
                </el-button>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="downloadFile(attachment)"
                >
                  下载
                </el-button>
                <el-button
                  v-if="isAdmin"
                  link
                  type="danger"
                  size="small"
                  @click="deleteAttachment(attachment.id)"
                >
                  删除
                </el-button>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty-inline-row">
          附件：无附件
        </div>
      </div>

      <!-- 2e. 客户与狗狗双列紧凑卡片 -->
      <div class="detail-card">
        <div class="card-header">
          <span class="card-title">客户与狗狗</span>
        </div>

        <div class="two-col-grid">
          <!-- 左列：客户 -->
          <div class="sub-panel">
            <div class="sub-panel__head">
              <span class="sub-panel__title">客户信息</span>
              <el-tag
                v-if="isInternalCustomer"
                size="small"
                type="danger"
                effect="plain"
              >
                {{ INTERNAL_CUSTOMER_BADGE }}
              </el-tag>
            </div>
            <div class="kv-row">
              <span class="kv-label">姓名</span>
              <span class="kv-value">{{ order.customer?.nickname || '未填写' }}</span>
            </div>
            <div class="kv-row">
              <span class="kv-label">手机</span>
              <span class="kv-value copy-value">
                <span>{{ order.customer?.phone || '未填写' }}</span>
                <el-button link type="primary" size="small" @click="copyPhone">复制</el-button>
              </span>
            </div>
            <div class="sub-panel__more">
              <button
                type="button"
                class="text-toggle"
                @click="techInfoExpanded = !techInfoExpanded"
              >
                {{ techInfoExpanded ? '▾ 收起账号编码' : '▸ 更多（微信账号编码）' }}
              </button>
              <div v-if="techInfoExpanded" class="kv-row kv-row--muted">
                <span class="kv-label">微信账号编码</span>
                <span class="kv-value mono">{{ maskOpenid(order.customer?.wechatOpenid) }}</span>
              </div>
            </div>
          </div>

          <!-- 右列：狗狗 -->
          <div class="sub-panel">
            <div class="sub-panel__head">
              <span class="sub-panel__title">狗狗信息</span>
              <el-button
                v-if="order.dog?.id"
                link
                type="primary"
                size="small"
                @click="openDogHealthProfile"
              >
                健康档案 ↗
              </el-button>
            </div>
            <div class="kv-row">
              <span class="kv-label">名字</span>
              <span class="kv-value">{{ order.dog?.name || '未填写' }}</span>
            </div>
            <div class="kv-row">
              <span class="kv-label">品种</span>
              <span class="kv-value">{{ dogBreedName || '未填写' }}</span>
            </div>
            <div class="kv-row">
              <span class="kv-label">年龄 / 体重</span>
              <span class="kv-value">
                {{ calculateAge(order.dog?.birthday) }} · {{ order.dog?.currentWeightKg ?? '—' }}kg
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- 2f. 收款、赠送与退款合一的财务卡片 -->
      <div class="detail-card">
        <div class="card-header">
          <span class="card-title">
            {{
              order.isSelfUse
                ? '收款与账目 · 内部自用（0 元）'
                : order.isGift
                  ? '收款与账目 · 赠送（0 元）'
                  : isOfflinePaidOrder
                    ? '收款与账目 · 线下收款'
                    : '收款与账目'
            }}
          </span>
        </div>

        <!-- 内部自用单 -->
        <template v-if="order.isSelfUse">
          <div class="finance-grid">
            <div class="finance-cell">
              <span class="kv-label">结算方式</span>
              <el-tag size="small" effect="plain" class="self-use-tag">内部自用（0 元）</el-tag>
            </div>
            <div class="finance-cell">
              <span class="kv-label">实收金额</span>
              <span class="finance-amount finance-amount--self-use">内部自用 ¥0.00</span>
            </div>
          </div>
          <p class="finance-note">
            这是管理员内部自用单：照常占用排期名额，交付即自动完成（内部自用），不计入商业营收，也不涉及微信或线下退款；开始制作前可直接取消并释放当天名额。
          </p>
        </template>

        <!-- 赠送单 -->
        <template v-else-if="order.isGift">
          <div class="finance-grid">
            <div class="finance-cell">
              <span class="kv-label">结算方式</span>
              <el-tag type="success" size="small" effect="plain">赠送（0 元）</el-tag>
            </div>
            <div class="finance-cell">
              <span class="kv-label">实收金额</span>
              <span class="finance-amount finance-amount--gift">¥0.00</span>
            </div>
            <div class="finance-cell">
              <span class="kv-label">赠送原因</span>
              <span class="kv-value">{{ giftReasonText }}</span>
            </div>
            <div v-if="order.giftNote" class="finance-cell">
              <span class="kv-label">补充说明</span>
              <span class="kv-value">{{ order.giftNote }}</span>
            </div>
          </div>
          <p class="finance-note">
            这是 0 元赠送单，没有实收金额，也没有款可退；取消时直接点「取消赠送订单」即可，不会调用微信退款。
          </p>
        </template>

        <!-- 线下收款单（非赠送） -->
        <template v-else-if="isOfflinePaidOrder">
          <div class="finance-grid">
            <div class="finance-cell">
              <span class="kv-label">收款方式</span>
              <span class="kv-value">{{ paymentChannelText }}</span>
            </div>
            <div class="finance-cell">
              <span class="kv-label">实收金额</span>
              <span class="finance-amount">
                ¥{{ formatMoney(order.actualPaidAmount ?? order.amount) }}
                <span
                  v-if="showQuotedDiff"
                  class="finance-quoted-strike"
                >
                  报价 ¥{{ formatMoney(order.originalAmount ?? order.amount) }}
                </span>
              </span>
            </div>
            <div v-if="order.priceOverrideReason" class="finance-cell finance-cell--full">
              <span class="kv-label">改价原因</span>
              <span class="kv-value">{{ order.priceOverrideReason }}</span>
            </div>
            <div v-if="order.externalPaymentRef" class="finance-cell finance-cell--full">
              <span class="kv-label">收款备注</span>
              <span class="kv-value">{{ order.externalPaymentRef }}</span>
            </div>
          </div>
          <p v-if="offlineRefundCap > 0 && !hasOfflineRefundInfo" class="offline-refund-tip">
            这是线下收款订单，退款不走微信原路退回。平时无需处理；如果顾客提出退款，请先在线下把款退回，再用左下角「线下退款并取消」登记。系统只登记这笔线下退款，不会自动调用微信退款。
          </p>
        </template>

        <!-- 线上支付单 -->
        <template v-else>
          <div class="finance-grid">
            <div class="finance-cell">
              <span class="kv-label">支付方式</span>
              <span class="kv-value">{{ order.paymentConfirmedAt ? '微信线上支付' : '待付款' }}</span>
            </div>
            <div class="finance-cell">
              <span class="kv-label">订单金额</span>
              <span class="finance-amount">¥{{ formatMoney(order.amount) }}</span>
            </div>
            <div v-if="order.paymentConfirmedAt" class="finance-cell">
              <span class="kv-label">付款确认</span>
              <span class="kv-value">{{ formatDateTime(order.paymentConfirmedAt) }}</span>
            </div>
            <div v-if="order.paymentTransactionId" class="finance-cell finance-cell--full">
              <span class="kv-label">支付流水号</span>
              <span class="kv-value mono">{{ order.paymentTransactionId }}</span>
            </div>
          </div>
        </template>

        <!-- 线上退款信息 -->
        <div v-if="hasRefundInfo" class="refund-sub-block">
          <div class="refund-sub-block__title">线上退款记录</div>
          <div class="finance-grid">
            <div class="finance-cell">
              <span class="kv-label">退款状态</span>
              <el-tag :type="refundSucceeded ? 'success' : 'warning'" size="small">
                {{ refundStatusText || '未发起退款' }}
              </el-tag>
            </div>
            <div
              v-if="order.refundAmount !== null && order.refundAmount !== undefined"
              class="finance-cell"
            >
              <span class="kv-label">退款金额</span>
              <span class="finance-amount finance-amount--danger">
                ¥{{ formatMoney(order.refundAmount) }}
              </span>
            </div>
            <div v-if="order.refundedAt" class="finance-cell finance-cell--full">
              <span class="kv-label">退款到账</span>
              <span class="kv-value">{{ formatDateTime(order.refundedAt) }}</span>
            </div>
          </div>
          <p v-if="!refundSucceeded" class="refund-tip">
            退款尚未确认成功，请到微信商户平台核实后再答复顾客。
          </p>
        </div>

        <!-- 线下退款登记记录 -->
        <div v-if="hasOfflineRefundInfo" class="refund-sub-block">
          <div class="refund-sub-block__title">线下退款登记</div>
          <div class="finance-grid">
            <div class="finance-cell">
              <span class="kv-label">退款方式</span>
              <span class="kv-value">{{ offlineRefundMethodText }}</span>
            </div>
            <div
              v-if="order.offlineRefundAmount !== null && order.offlineRefundAmount !== undefined"
              class="finance-cell"
            >
              <span class="kv-label">退款金额</span>
              <span class="finance-amount finance-amount--danger">
                ¥{{ formatMoney(order.offlineRefundAmount) }}
              </span>
            </div>
            <div v-if="order.offlineRefundedAt" class="finance-cell">
              <span class="kv-label">登记时间</span>
              <span class="kv-value">{{ formatDateTime(order.offlineRefundedAt) }}</span>
            </div>
            <div v-if="order.offlineRefundByStaffName || order.offlineRefundByStaffId" class="finance-cell">
              <span class="kv-label">操作人</span>
              <span class="kv-value">
                {{ order.offlineRefundByStaffName || order.offlineRefundByStaffId }}
              </span>
            </div>
            <div v-if="order.offlineRefundNote" class="finance-cell finance-cell--full">
              <span class="kv-label">备注</span>
              <span class="kv-value">{{ order.offlineRefundNote }}</span>
            </div>
          </div>
          <p class="offline-refund-tip">
            这是手工退款登记，系统没有调用微信退款；如对金额有疑问请核对线下转账记录。
          </p>
        </div>

        <!-- 2A：独立线下退款明细（仅记账 · 不改订单状态） -->
        <div
          v-if="showStandaloneOfflineRefundBlock"
          class="refund-sub-block"
        >
          <div class="refund-sub-block__header">
            <div class="refund-sub-block__title">
              线下退款明细（仅记账 · 不改订单状态）
            </div>
            <el-button
              v-if="canRegisterStandaloneOfflineRefund"
              size="small"
              type="warning"
              plain
              @click="openStandaloneRefundDialog"
            >
              登记线下退款（仅记账）
            </el-button>
          </div>
          <div v-if="standaloneOfflineRefunds" class="finance-grid">
            <div class="finance-cell">
              <span class="kv-label">累计已退</span>
              <span class="finance-amount finance-amount--danger">
                ¥{{ formatMoney(standaloneOfflineRefunds.totalRefunded) }}
              </span>
            </div>
            <div class="finance-cell">
              <span class="kv-label">剩余可退</span>
              <span class="kv-value">
                ¥{{ formatMoney(standaloneOfflineRefunds.remaining) }}
              </span>
            </div>
          </div>
          <el-table
            v-if="standaloneOfflineRefunds?.items?.length"
            :data="standaloneOfflineRefunds.items"
            border
            size="small"
            style="margin-top: 8px"
          >
            <el-table-column label="金额" width="95">
              <template #default="{ row }">¥{{ formatMoney(row.amount) }}</template>
            </el-table-column>
            <el-table-column label="方式" width="100">
              <template #default="{ row }">
                {{ unifiedOfflineRefundMethodLabel(row.method) }}
              </template>
            </el-table-column>
            <el-table-column label="出账账户" width="105">
              <template #default="{ row }">
                {{ financeAccountLabel(row.payerAccount) }}
              </template>
            </el-table-column>
            <el-table-column label="备注 / 状态" min-width="140">
              <template #default="{ row }">
                <span v-if="row.voidedAt" class="muted">
                  已作废（{{ row.voidReason || '无原因' }}）
                </span>
                <span v-else>{{ row.note || '—' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="76" align="center">
              <template #default="{ row }">
                <el-button
                  v-if="isAdmin && !row.voidedAt"
                  link
                  type="danger"
                  size="small"
                  @click="handleVoidStandaloneRefund(row)"
                >
                  作废
                </el-button>
                <span v-else>—</span>
              </template>
            </el-table-column>
          </el-table>
          <p v-else class="offline-refund-tip">
            锁死阶段不支持直接取消；若与顾客协商了线下退款，可点右上角「登记线下退款（仅记账）」记录进账本，订单状态保持不变。
          </p>
        </div>
      </div>
    </div>

    <!-- 3. 固定底栏：次要与高危操作左置，唯一主动作右置 -->
    <div v-if="order" class="drawer-sticky-footer">
      <div class="footer-left">
        <el-button
          v-if="canReorderAssisted"
          plain
          @click="openAssistedReorder"
        >
          再来一单（代客下单）
        </el-button>

        <el-button
          v-if="canOfflineRefund"
          type="danger"
          plain
          :loading="offlineRefunding"
          @click="openOfflineRefundDialog"
        >
          线下退款并取消
        </el-button>

        <el-button
          v-if="canCancelOrder"
          type="danger"
          plain
          :disabled="isRefundProcessing"
          @click="cancelOrder"
        >
          {{ cancelOrderLabel }}
        </el-button>

        <span
          v-if="isLockedForCancel"
          class="footer-closed-note"
        >
          已进入制作/交付锁死阶段，不可直接取消
        </span>

        <el-button
          v-if="canManualRefund"
          type="warning"
          plain
          :loading="manualRefunding"
          @click="manualRefund"
        >
          补退款
        </el-button>
      </div>

      <div class="footer-right">
        <el-button
          v-if="isAdmin && order.status === 'PENDING_PAYMENT'"
          type="success"
          @click="confirmPayment"
        >
          确认付款
        </el-button>

        <el-button
          v-else-if="canDeliver && !isDeliveredOrCompleted && order.dog?.id"
          type="primary"
          :loading="openingDesigner"
          :disabled="!canStartDesign || openingDesigner || isRefundProcessing"
          @click="openInDesigner"
        >
          {{ isRefundProcessing ? '退款处理中（不可开始）' : footerDesignCtaLabel }}
        </el-button>

        <template v-else-if="isDeliveredOrCompleted">
          <el-button
            v-if="openAftersales.length > 0"
            type="primary"
            @click="goToAftersaleCenter"
          >
            去售后待办处理
          </el-button>
          <el-button
            v-else-if="canInitiateAdjustment"
            type="primary"
            :loading="adjustSubmitting"
            @click="openAdjustDialog"
          >
            代客发起调整
          </el-button>
        </template>

        <span
          v-else-if="order.status === 'CANCELLED'"
          class="footer-closed-note"
        >
          订单已取消，无需履约操作
        </span>
      </div>
    </div>

    <!-- 图片附件原位大图预览 -->
    <el-image-viewer
      v-if="imagePreviewVisible"
      :url-list="imagePreviewList"
      :initial-index="imagePreviewIndex"
      @close="imagePreviewVisible = false"
    />

    <!-- 线下退款并取消弹窗（3A：剩余全额只读 + 方案 A 勾选确认） -->
    <el-dialog
      v-model="offlineRefundDialogVisible"
      title="线下退款并取消"
      width="520px"
      :close-on-click-modal="false"
    >
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="这是手工退款，不会调用微信退款"
        description="仅在顾客提出退款时使用：请先在线下（微信/支付宝/现金）把剩余全额退给顾客，再在这里登记。登记后订单会变为「已取消」并释放当天接单名额。"
      />

      <el-form label-width="90px" class="offline-refund-form">
        <el-form-item label="退款金额">
          <div class="offline-refund-amount">
            <el-input-number
              v-model="offlineRefundForm.amount"
              :min="0.01"
              :max="offlineRefundCap"
              :precision="2"
              :step="10"
              :disabled="true"
            />
            <span class="offline-refund-cap">
              取消联动强制退剩余全额 ¥{{ standaloneRefundMax.toFixed(2) }}（不可改小）
            </span>
          </div>
        </el-form-item>
        <el-form-item label="退款方式">
          <el-select v-model="offlineRefundForm.method" placeholder="请选择退款方式">
            <el-option
              v-for="item in CUSTOM_RECIPE_OFFLINE_REFUND_METHOD_OPTIONS"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="出账账户">
          <el-select v-model="offlineRefundForm.payerAccount" placeholder="请选择出账账户">
            <el-option
              v-for="acc in FINANCE_ACCOUNTS"
              :key="acc.code"
              :label="acc.label"
              :value="acc.code"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input
            v-model="offlineRefundForm.note"
            maxlength="200"
            show-word-limit
            placeholder="例如：微信转账退回，流水号 xxx（可选）"
          />
        </el-form-item>
        <el-form-item label-width="0">
          <el-checkbox v-model="offlineRefundConfirmed">
            我已核对订单与狗狗信息，确认线下已退回 ¥{{ offlineRefundForm.amount.toFixed(2) }} 并取消此单
          </el-checkbox>
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="offlineRefundDialogVisible = false">再想想</el-button>
        <el-button
          type="danger"
          :loading="offlineRefunding"
          :disabled="!offlineRefundConfirmed || offlineRefunding"
          @click="submitOfflineRefund"
        >
          确认已线下退款并取消
        </el-button>
      </template>
    </el-dialog>

    <!-- 管理员确认线下收款弹窗 -->
    <el-dialog
      v-model="confirmPaymentDialogVisible"
      title="确认收款（线下）"
      width="460px"
      :close-on-click-modal="false"
    >
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="确认后订单将转为已付款，并按所选渠道与账户记入财务账本。"
        style="margin-bottom: 14px"
      />
      <el-form label-width="90px">
        <el-form-item label="收款渠道" required>
          <el-select v-model="confirmPaymentForm.paymentChannel" style="width: 100%">
            <el-option
              v-for="opt in OFFLINE_PAYMENT_CHANNEL_OPTIONS"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="入账账户" required>
          <el-select v-model="confirmPaymentForm.payerAccount" style="width: 100%">
            <el-option
              v-for="acc in FINANCE_ACCOUNTS"
              :key="acc.code"
              :label="acc.label"
              :value="acc.code"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="confirmPaymentDialogVisible = false">取消</el-button>
        <el-button
          type="success"
          :loading="confirmingPayment"
          @click="submitConfirmPayment"
        >
          确认已收款
        </el-button>
      </template>
    </el-dialog>

    <!-- 2A：登记独立线下退款弹窗（仅记账 · 不改订单状态） -->
    <el-dialog
      v-model="standaloneRefundDialogVisible"
      title="登记线下退款（仅记账）"
      width="500px"
      :close-on-click-modal="false"
    >
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="仅记入线下退款流水，不会取消订单或改变当前进度。"
        style="margin-bottom: 14px"
      />
      <el-form label-width="90px">
        <el-form-item label="退款金额" required>
          <el-input-number
            v-model="standaloneRefundForm.amount"
            :min="0.01"
            :max="standaloneRefundMax"
            :precision="2"
            :step="10"
          />
          <span class="offline-refund-cap" style="margin-left: 8px">
            剩余可退 ¥{{ standaloneRefundMax.toFixed(2) }}
          </span>
        </el-form-item>
        <el-form-item label="退款方式" required>
          <el-select v-model="standaloneRefundForm.method" style="width: 100%">
            <el-option
              v-for="opt in UNIFIED_OFFLINE_REFUND_METHOD_OPTIONS"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="出账账户" required>
          <el-select v-model="standaloneRefundForm.payerAccount" style="width: 100%">
            <el-option
              v-for="acc in FINANCE_ACCOUNTS"
              :key="acc.code"
              :label="acc.label"
              :value="acc.code"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input
            v-model="standaloneRefundForm.note"
            maxlength="200"
            show-word-limit
            placeholder="例如：协商退差价，微信转账退回"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="standaloneRefundDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="standaloneRefunding"
          @click="submitStandaloneRefund"
        >
          确认登记
        </el-button>
      </template>
    </el-dialog>

    <!-- 统一取消弹窗（线上单 / 待付款单 / 0 元赠送单，方案 A） -->
    <CancelDialog
      v-model="cancelDialogVisible"
      :order-id="order?.orderId"
      :preview="cancelPreview"
      :order-meta="cancelOrderMeta"
      :submitting="cancelSubmitting"
      @submit="handleUnifiedCancelSubmit"
    />

    <!-- 代客发起调整弹窗 -->
    <el-dialog
      v-model="adjustDialogVisible"
      title="代客发起调整"
      width="520px"
      :close-on-click-modal="false"
    >
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="这是商家主动发起的调整"
        description="不占用顾客的免费调整次数，也不受售后受理期限制。发起后会直接打开设计器改稿；改完回「售后待办」页点「重新交付并完成」即可交回给顾客。"
      />

      <el-form label-width="90px" class="offline-refund-form">
        <el-form-item label="调整说明">
          <el-input
            v-model="adjustDescription"
            type="textarea"
            :rows="3"
            maxlength="200"
            show-word-limit
            placeholder="例如：狗狗体重下降，把兔里脊换成鸭胸，蛋白比例上调"
          />
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="adjustDialogVisible = false">再想想</el-button>
        <el-button
          type="primary"
          :loading="adjustSubmitting"
          @click="submitStaffAdjustment"
        >
          发起并去改稿
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Document } from '@element-plus/icons-vue';
import {
  customRecipeApi,
  type CustomRecipeAdminCancelPreview,
  type CustomRecipeAttachment,
  type CustomRecipeCandidate,
  type CustomRecipeDeliveredRecipeItem,
  type CustomRecipeDeliveryHistoryItem,
  type CustomRecipeOpenAftersaleSummary,
  type CustomRecipeOrderDetail,
  type CustomRecipeStandaloneOfflineRefundItem,
  type CustomRecipeStandaloneOfflineRefundList,
  type OfflineRefundMethod,
} from '@/api/customRecipe';
import type { AdminCancelRequest } from '@/api/orders';
import CancelDialog, { type CancelDialogOrderMeta } from '@/views/Orders/components/CancelDialog.vue';
import {
  DEFAULT_FINANCE_ACCOUNT,
  FINANCE_ACCOUNTS,
  OFFLINE_PAYMENT_CHANNEL_OPTIONS,
  UNIFIED_OFFLINE_REFUND_METHOD_OPTIONS,
  financeAccountLabel,
  unifiedOfflineRefundMethodLabel,
  type OfflinePaymentChannel,
  type UnifiedOfflineRefundMethod,
} from '@/constants/financeAccounts';
import { dogApi } from '@/api/dogs';
import { orderRecipeDesignApi } from '@/api/orderRecipeDesign';
import { recipeDesignerApi } from '@/api/recipeDesigner';
import type {
  OrderDesignWorkspace,
  OrderDesignWorkspaceSlot,
} from '@/types/orderRecipeDesign';
import { ADMIN_ONLY_TIP, useIsAdmin } from '@/composables/useAdminRole';
import {
  CUSTOM_RECIPE_OFFLINE_REFUND_METHOD_OPTIONS,
  buildMultiRecipeProgressText,
  canDeliverCustomRecipe,
  canManualRefundCustomRecipeOrder,
  canOfflineRefundCustomRecipeOrder,
  canSubmitBatchDelivery as isBatchDeliveryReady,
  getCustomRecipeOfflineRefundMethodText,
  getCustomRecipePaymentChannelText,
  getCustomRecipeRefundStatusText,
  isBatchRecipeSelectable as canSelectBatchRecipe,
  isCustomRecipeLockedStatus,
  isCustomRecipeRedelivery,
  isCustomRecipeRefundSucceeded,
  isMultiRecipeOrderQuantity,
  isOfflinePaidCustomRecipeOrder,
  normalizeRecipeQuantity,
  shouldUseOfflineRefundForCancel,
} from '@/constants/customRecipeOrder';
import {
  buildOrderDesignProgress,
  orderDesignStatusLabel,
  orderDesignStatusTagType,
} from '@/utils/orderRecipeDesign';
import { getGiftReasonLabel } from '@/utils/assistedOrder';
import {
  CUSTOM_RECIPE_GOAL_SET,
  CUSTOM_RECIPE_STATUS_SET,
  useOptionSet,
} from '@/composables/useOptionSet';
import {
  compareDogProfileAllergies,
  compareDogProfileMedicalConditions,
  getEstimatedDeliveryInfo,
  parseAllergyText,
} from '@/utils/customRecipe';
import {
  getApiErrorMessage,
  isUserCancel,
  toastApiError,
} from '@/utils/apiError';
import {
  INTERNAL_CUSTOMER_BADGE,
  isInternalCustomerRole,
} from '@/utils/customerRole';

const props = defineProps<{
  orderId: string;
}>();

const emit = defineEmits(['refresh', 'close']);

const router = useRouter();
const isAdmin = useIsAdmin();

// ---------- 基础与交互状态 ----------
const loading = ref(false);
const openingDesigner = ref(false);
const manualRefunding = ref(false);
const offlineRefunding = ref(false);
const offlineRefundDialogVisible = ref(false);
const offlineRefundConfirmed = ref(false);
const offlineRefundForm = ref<{
  amount: number;
  method: string;
  payerAccount: string;
  note: string;
}>({
  amount: 0,
  method: 'OFFLINE_WECHAT',
  payerAccount: DEFAULT_FINANCE_ACCOUNT,
  note: '',
});

const confirmPaymentDialogVisible = ref(false);
const confirmingPayment = ref(false);
const confirmPaymentForm = ref<{
  paymentChannel: OfflinePaymentChannel;
  payerAccount: string;
}>({
  paymentChannel: 'OFFLINE_WECHAT',
  payerAccount: DEFAULT_FINANCE_ACCOUNT,
});

const cancelDialogVisible = ref(false);
const cancelSubmitting = ref(false);
const cancelPreview = ref<CustomRecipeAdminCancelPreview | null>(null);

const standaloneOfflineRefunds = ref<CustomRecipeStandaloneOfflineRefundList | null>(null);
const standaloneRefundDialogVisible = ref(false);
const standaloneRefunding = ref(false);
const standaloneRefundForm = ref<{
  amount: number;
  method: UnifiedOfflineRefundMethod;
  payerAccount: string;
  note: string;
}>({
  amount: 0,
  method: 'WECHAT',
  payerAccount: DEFAULT_FINANCE_ACCOUNT,
  note: '',
});

const order = ref<CustomRecipeOrderDetail | null>(null);
const dogBreedName = ref('');
const deliveryHistory = ref<CustomRecipeDeliveryHistoryItem[]>([]);
const designWorkspace = ref<OrderDesignWorkspace | null>(null);
const designWorkspaceLoading = ref(false);

// 折叠控制：历史食谱默认收起、技术编码默认收起、交付历史默认收起
const legacyCandidatesExpanded = ref(false);
const techInfoExpanded = ref(false);
const deliveryHistoryExpanded = ref(false);

// 附件图片原位预览
const imagePreviewVisible = ref(false);
const imagePreviewList = ref<string[]>([]);
const imagePreviewIndex = ref(0);

// ---------- 选项字典 ----------
const {
  ensure: ensureStatusOptions,
  labelOf: statusLabel,
  toneOf: statusTone,
} = useOptionSet(CUSTOM_RECIPE_STATUS_SET);

const { ensure: ensureGoalOptions, labelOf: goalLabel } = useOptionSet(
  CUSTOM_RECIPE_GOAL_SET,
);

const statusText = computed(() => statusLabel(order.value?.status));
const statusTagType = computed(() => statusTone(order.value?.status) || undefined);

const getGoalText = (goal?: string) => {
  if (!goal) return '-';
  return goalLabel(goal) || goal;
};

// ---------- 核心派生展示 ----------
const isInternalCustomer = computed(() =>
  isInternalCustomerRole(order.value?.customer?.role),
);

const deliveryInfo = computed(() =>
  getEstimatedDeliveryInfo(order.value?.estimatedDeliveryDate, order.value?.status),
);

const isDeliveredOrCompleted = computed(() => {
  const status = String(order.value?.status || '');
  return status === 'DELIVERED' || status === 'COMPLETED';
});

const openAftersales = computed<CustomRecipeOpenAftersaleSummary[]>(
  () => order.value?.openAftersales ?? [],
);

const primaryOpenAftersale = computed<CustomRecipeOpenAftersaleSummary | null>(
  () => openAftersales.value[0] ?? null,
);

const openAftersaleItemIdSet = computed(() => {
  const set = new Set<string>();
  for (const item of openAftersales.value) {
    for (const id of item.deliveryItemIds || []) {
      set.add(id);
    }
  }
  return set;
});

/** 当前有效交付的全部食谱（优先取后端汇总数组，兼容老接口回落 order.recipe） */
const deliveredRecipesList = computed<CustomRecipeDeliveredRecipeItem[]>(() => {
  if (Array.isArray(order.value?.deliveredRecipes) && order.value!.deliveredRecipes.length > 0) {
    return order.value!.deliveredRecipes;
  }
  if (order.value?.recipe?.id || order.value?.recipeId) {
    return [
      {
        deliveryItemId: null,
        recipeId: String(order.value.recipe?.id || order.value.recipeId),
        recipeBizId: order.value.recipe?.recipeId ?? null,
        name: order.value.recipe?.name ?? '',
        version: null,
        nutritionStandard: order.value.recipe?.nutritionStandard ?? null,
        energyDensityKcalPerKg: order.value.recipe?.energyDensityKcalPerKg ?? null,
      },
    ];
  }
  return [];
});

const latestDeliverySummaryTag = computed(() => {
  const current =
    deliveryHistory.value.find((item) => item.isCurrent) ||
    deliveryHistory.value[0];
  if (!current) return '已交付';
  return `当前第 ${current.version} 版 · ${notifyStatusText(current.notifyStatus)}`;
});

const headerAmountSummary = computed(() => {
  if (!order.value) return '';
  if (order.value.isSelfUse) return '内部自用 ¥0.00';
  if (order.value.isGift) return '实收 ¥0.00（赠送）';
  if (isOfflinePaidOrder.value)
    return `实收 ¥${formatMoney(order.value.actualPaidAmount ?? order.value.amount)}`;
  return order.value.paymentConfirmedAt
    ? `实付 ¥${formatMoney(order.value.amount)}`
    : `应付 ¥${formatMoney(order.value.amount)}`;
});

const showQuotedDiff = computed(() => {
  if (!order.value || order.value.isGift) return false;
  const actual = Number(order.value.actualPaidAmount);
  const quoted = Number(order.value.originalAmount ?? order.value.amount);
  return (
    Number.isFinite(actual) &&
    Number.isFinite(quoted) &&
    Math.abs(actual - quoted) >= 0.01
  );
});

// ---------- 订单阶段进度条 ----------
interface StageStepItem {
  key: string;
  label: string;
  time: string;
  state: 'done' | 'current' | 'todo' | 'cancelled';
}

const stageSteps = computed<StageStepItem[]>(() => {
  const o = order.value;
  if (!o) return [];
  const status = String(o.status || '');

  if (status === 'CANCELLED') {
    const steps: StageStepItem[] = [
      {
        key: 'created',
        label: '提交下单',
        time: formatShortDateTime(o.createdAt),
        state: 'done',
      },
    ];
    if (o.paymentConfirmedAt) {
      steps.push({
        key: 'paid',
        label: '付款确认',
        time: formatShortDateTime(o.paymentConfirmedAt),
        state: 'done',
      });
    }
    steps.push({
      key: 'cancelled',
      label: '已取消',
      time: formatShortDateTime(o.cancelledAt),
      state: 'cancelled',
    });
    return steps;
  }

  const orderIndexMap: Record<string, number> = {
    PENDING_PAYMENT: 0,
    PAID: 1,
    IN_PROGRESS: 2,
    DELIVERED: 3,
    COMPLETED: 4,
  };
  const currentIdx = orderIndexMap[status] ?? 0;

  const defs = [
    { key: 'created', label: '提交下单', time: formatShortDateTime(o.createdAt) },
    { key: 'paid', label: '付款确认', time: formatShortDateTime(o.paymentConfirmedAt) },
    {
      key: 'progress',
      label: '制作设计',
      time:
        o.inProgressAt
          ? formatShortDateTime(o.inProgressAt)
          : status === 'IN_PROGRESS'
            ? '进行中'
            : '',
    },
    { key: 'delivered', label: '已交付', time: formatShortDateTime(o.deliveredAt) },
    { key: 'completed', label: '已完成', time: status === 'COMPLETED' ? '已完成' : '' },
  ];

  return defs.map((def, idx) => {
    let state: StageStepItem['state'] = 'todo';
    if (status === 'COMPLETED') {
      state = 'done';
    } else if (idx < currentIdx) {
      state = 'done';
    } else if (idx === currentIdx) {
      state = 'current';
    }
    return { ...def, state };
  });
});

// ---------- 档案差异提醒 ----------
const allergyComparison = computed(() =>
  compareDogProfileAllergies(order.value?.dog, [
    ...(order.value?.allergies || []),
    ...parseAllergyText(order.value?.allergyText),
  ]),
);

const medicalComparison = computed(() =>
  compareDogProfileMedicalConditions(
    order.value?.dog,
    order.value?.medicalConditions,
  ),
);

const profileUpdateDetail = computed(() => {
  const parts: string[] = [];

  const describe = (label: string, added: string[], removed: string[]) => {
    if (added.length > 0) {
      parts.push(`${label}——档案里有、下单时没写：${added.join('、')}`);
    }
    if (removed.length > 0) {
      parts.push(`${label}——下单时写了、档案里没有：${removed.join('、')}`);
    }
  };

  describe('过敏', allergyComparison.value.added, allergyComparison.value.removed);
  describe(
    '疾病史',
    medicalComparison.value.added,
    medicalComparison.value.removed,
  );

  return parts.join('；');
});

const hasTopAlerts = computed(
  () =>
    allergyComparison.value.changed ||
    medicalComparison.value.changed ||
    openAftersales.value.length > 0 ||
    (hasRefundInfo.value && !refundSucceeded.value),
);

// ---------- 退款与线下收款规则 ----------
const refundStatusText = computed(() =>
  getCustomRecipeRefundStatusText(order.value?.refundStatus),
);
const refundSucceeded = computed(() =>
  isCustomRecipeRefundSucceeded(order.value?.refundStatus),
);
const hasRefundInfo = computed(
  () =>
    Boolean(order.value?.refundStatus) ||
    (order.value?.refundAmount !== null && order.value?.refundAmount !== undefined),
);

const canManualRefund = computed(
  () =>
    isAdmin.value &&
    !order.value?.isSelfUse &&
    canManualRefundCustomRecipeOrder({
      status: order.value?.status,
      paymentConfirmedAt: order.value?.paymentConfirmedAt,
      refundStatus: order.value?.refundStatus,
      paymentChannel: order.value?.paymentChannel,
      orderSource: order.value?.orderSource,
    }),
);

const isOfflinePaidOrder = computed(() =>
  !order.value?.isSelfUse &&
  isOfflinePaidCustomRecipeOrder({
    paymentChannel: order.value?.paymentChannel,
    orderSource: order.value?.orderSource,
    paymentConfirmedAt: order.value?.paymentConfirmedAt,
  }),
);

const paymentChannelText = computed(() =>
  getCustomRecipePaymentChannelText(order.value?.paymentChannel),
);

const giftReasonText = computed(() => getGiftReasonLabel(order.value?.giftReason));

const hasOfflineRefundInfo = computed(
  () =>
    Boolean(order.value?.offlineRefundedAt) ||
    (order.value?.offlineRefundAmount !== null &&
      order.value?.offlineRefundAmount !== undefined),
);

const offlineRefundMethodText = computed(() =>
  getCustomRecipeOfflineRefundMethodText(order.value?.offlineRefundMethod),
);

const offlineRefundPaidCap = computed(() => {
  const actual = Number(order.value?.actualPaidAmount);
  if (Number.isFinite(actual) && actual > 0) return actual;
  const quoted = Number(order.value?.amount);
  return Number.isFinite(quoted) && quoted > 0 ? quoted : 0;
});

const offlineRefundCap = computed(() => {
  const remain = Number(standaloneOfflineRefunds.value?.remaining);
  if (
    standaloneOfflineRefunds.value &&
    Number.isFinite(remain) &&
    remain >= 0
  ) {
    return remain;
  }
  return offlineRefundPaidCap.value;
});

const isZeroAmountGiftOrder = computed(
  () => isOfflinePaidOrder.value && offlineRefundPaidCap.value <= 0,
);

const canOfflineRefund = computed(
  () =>
    isAdmin.value &&
    !order.value?.isSelfUse &&
    offlineRefundCap.value > 0 &&
    canOfflineRefundCustomRecipeOrder({
      status: order.value?.status,
      paymentConfirmedAt: order.value?.paymentConfirmedAt,
      paymentChannel: order.value?.paymentChannel,
      orderSource: order.value?.orderSource,
      offlineRefundedAt: order.value?.offlineRefundedAt,
      cancelledAt: order.value?.cancelledAt,
    }),
);

const isRefundProcessing = computed(() =>
  ['PENDING', 'PROCESSING'].includes(
    String(order.value?.refundStatus || '').toUpperCase(),
  ),
);

const isLockedForCancel = computed(() =>
  isCustomRecipeLockedStatus(order.value?.status),
);

const isCancellableStatus = computed(() => {
  const status = String(order.value?.status || '');
  return status === 'PENDING_PAYMENT' || status === 'PAID';
});

const cancelOrderLabel = computed(() =>
  isZeroAmountGiftOrder.value ? '取消赠送订单' : '取消订单',
);

const canCancelOrder = computed(
  () =>
    isAdmin.value &&
    isCancellableStatus.value &&
    !shouldUseOfflineRefundForCancel(
      isOfflinePaidOrder.value,
      offlineRefundCap.value,
    ),
);

const standaloneRefundMax = computed(() => {
  const remain = Number(standaloneOfflineRefunds.value?.remaining);
  if (Number.isFinite(remain) && remain >= 0) return remain;
  return offlineRefundCap.value;
});

const canRegisterStandaloneOfflineRefund = computed(
  () =>
    isAdmin.value &&
    !order.value?.isSelfUse &&
    isOfflinePaidOrder.value &&
    isLockedForCancel.value &&
    !isZeroAmountGiftOrder.value &&
    standaloneRefundMax.value > 0,
);

const showStandaloneOfflineRefundBlock = computed(
  () =>
    canRegisterStandaloneOfflineRefund.value ||
    (standaloneOfflineRefunds.value?.items?.length ?? 0) > 0,
);

const cancelOrderMeta = computed<CancelDialogOrderMeta | null>(() => {
  if (!order.value) return null;
  return {
    orderNo: order.value.orderId,
    typeLabel: '食谱定制',
    customerName:
      order.value.customer?.nickname || order.value.customer?.phone || '顾客',
    dogName: order.value.dog?.name || undefined,
    statusLabel: statusText.value || String(order.value.status || ''),
  };
});

const canReorderAssisted = computed(
  () =>
    isAdmin.value &&
    Boolean(
      (order.value?.customer?.id || order.value?.customerId) &&
        (order.value?.dog?.id || order.value?.dogId),
    ),
);

// ---------- 本单设计与交付 ----------
const canStartDesign = computed(() => {
  const status = String(order.value?.status || '');
  return Boolean(status) && !['PENDING_PAYMENT', 'CANCELLED'].includes(status);
});

const canInitiateAdjustment = computed(() => {
  if (!isAdmin.value) return false;
  const status = String(order.value?.status || '');
  return status === 'DELIVERED' || status === 'COMPLETED';
});

const hasOrderDesignSlots = computed(
  () => (designWorkspace.value?.slots.length ?? 0) > 0,
);

const designEntryLabel = computed(() =>
  hasOrderDesignSlots.value ? '继续设计' : '开始设计',
);

const designProgress = computed(() =>
  buildOrderDesignProgress(
    designWorkspace.value?.quantity ?? order.value?.recipeQuantity,
    designWorkspace.value?.slots ?? [],
  ),
);

const footerDesignCtaLabel = computed(() => {
  if (!hasOrderDesignSlots.value) return designEntryLabel.value;
  if (designProgress.value.ready >= designProgress.value.total) {
    return '去工作台提交交付';
  }
  return `继续设计（${designProgress.value.ready}/${designProgress.value.total} 就绪）`;
});

const legacyOrderWithoutDesignSlots = computed(
  () =>
    String(order.value?.status || '') === 'IN_PROGRESS' &&
    !designWorkspaceLoading.value &&
    !hasOrderDesignSlots.value,
);

const candidates = ref<CustomRecipeCandidate[]>([]);
const candidatesLoading = ref(false);
const selectedCandidateId = ref('');
const delivering = ref(false);

const canDeliver = computed(() => canDeliverCustomRecipe(order.value?.status));
const isRedelivery = computed(() => isCustomRecipeRedelivery(order.value?.status));
const selectedCandidate = computed(
  () =>
    candidates.value.find((item) => item.recipeId === selectedCandidateId.value) ||
    null,
);

const selectedBatchRecipeIds = ref<string[]>([]);
const batchDelivering = ref(false);
const batchDeliverError = ref('');

const multiRecipeQuantity = computed(() =>
  normalizeRecipeQuantity(order.value?.recipeQuantity),
);
const isMultiRecipeOrder = computed(() =>
  isMultiRecipeOrderQuantity(order.value?.recipeQuantity),
);
const multiRecipeProgressText = computed(() =>
  buildMultiRecipeProgressText(
    multiRecipeQuantity.value,
    candidates.value.length,
  ),
);
const canSubmitBatchDelivery = computed(() =>
  isBatchDeliveryReady(
    selectedBatchRecipeIds.value.length,
    multiRecipeQuantity.value,
  ),
);

const isBatchRecipeSelectable = (recipeId: string) =>
  canSelectBatchRecipe(
    recipeId,
    selectedBatchRecipeIds.value,
    multiRecipeQuantity.value,
  );

const loadRecipeCandidates = async () => {
  if (!props.orderId) return;
  candidatesLoading.value = true;
  try {
    const list = await customRecipeApi.listRecipeCandidates(props.orderId);
    candidates.value = Array.isArray(list) ? list : [];

    selectedBatchRecipeIds.value = isMultiRecipeOrder.value
      ? selectedBatchRecipeIds.value.filter((recipeId) =>
          candidates.value.some((item) => item.recipeId === recipeId),
        )
      : [];

    // 无论是首次复用还是重新交付，默认均不预选历史食谱，防止老客新单误交旧食谱
    const stillThere = candidates.value.some(
      (item) => item.recipeId === selectedCandidateId.value,
    );
    if (!stillThere) {
      selectedCandidateId.value = '';
    }
  } catch (error) {
    candidates.value = [];
    toastApiError(error, '加载可交付的食谱失败', (message) => ElMessage.error(message));
  } finally {
    candidatesLoading.value = false;
  }
};

const deliverSelectedRecipe = async () => {
  const candidate = selectedCandidate.value;
  const orderId = order.value?.orderId;
  if (!orderId) return;
  if (!candidate) {
    ElMessage.warning('请先选择要交付的食谱');
    return;
  }

  const dogName = order.value?.dog?.name || '这只狗';
  const amountText = order.value?.isGift
    ? '¥0.00（赠送）'
    : `¥${formatMoney(order.value?.actualPaidAmount ?? order.value?.amount)}`;

  try {
    if (isRedelivery.value) {
      await ElMessageBox.confirm(
        h('div', [
          h(
            'p',
            `将用所选食谱《${candidate.name}》替换订单 ${orderId} 当前交付的食谱，并再次给顾客发送通知。`,
          ),
          h('p', `狗狗：${dogName}　金额：${amountText}`),
        ]),
        '确认重新交付',
        {
          confirmButtonText: '确认重新交付',
          cancelButtonText: '再想想',
          type: 'warning',
        },
      );
    } else {
      await ElMessageBox.confirm(
        h('div', [
          h(
            'p',
            `您正在复用历史食谱《${candidate.name}》（v${candidate.version} · 更新于 ${formatDateTime(candidate.updatedAt)}），将其直接交付给「${dogName}」的新订单？`,
          ),
          h('p', `订单号：${orderId}　金额：${amountText}`),
          h('p', '交付后会立即给顾客发送通知，订单转为「已交付」。'),
        ]),
        '确认复用历史食谱交付',
        {
          confirmButtonText: '确认交付',
          cancelButtonText: '再想想',
          type: 'warning',
        },
      );
    }

    delivering.value = true;
    const result = await customRecipeApi.deliverRecipe(orderId, candidate.recipeId);

    ElMessage.success(
      result?.redelivered
        ? `已重新交付《${result.recipeName || candidate.name}》，顾客会收到新通知`
        : `已交付《${result.recipeName || candidate.name}》到订单`,
    );

    legacyCandidatesExpanded.value = false;
    selectedCandidateId.value = '';
    await loadOrderDetail();
    emit('refresh');
  } catch (error) {
    toastApiError(error, '交付失败', (message) => ElMessage.error(message));
  } finally {
    delivering.value = false;
  }
};

const deliverBatchRecipes = async () => {
  const orderId = order.value?.orderId;
  if (!orderId) return;

  const total = multiRecipeQuantity.value;
  const recipeIds = [...selectedBatchRecipeIds.value];

  if (!isBatchDeliveryReady(recipeIds.length, total)) {
    batchDeliverError.value =
      `本单需要交付 ${total} 份食谱，当前已选 ${recipeIds.length} 份；` +
      `请勾满 ${total} 份再提交`;
    ElMessage.warning(batchDeliverError.value);
    return;
  }

  const dogName = order.value?.dog?.name || '这只狗';
  const amountText = order.value?.isGift
    ? '¥0.00（赠送）'
    : `¥${formatMoney(order.value?.actualPaidAmount ?? order.value?.amount)}`;
  const selectedNames = candidates.value
    .filter((item) => recipeIds.includes(item.recipeId))
    .map((item) => `《${item.name}》`)
    .join('、');

  try {
    await ElMessageBox.confirm(
      h('div', [
        h('p', `将把以下 ${total} 份历史食谱一次性交付给「${dogName}」：`),
        h('p', selectedNames),
        h('p', `订单号：${orderId}　金额：${amountText}`),
        h('p', '交付后会给顾客发送一条通知，订单转为「已交付」。'),
      ]),
      `确认一次性交付 ${total} 份`,
      {
        confirmButtonText: `确认交付 ${total} 份`,
        cancelButtonText: '再想想',
        type: 'warning',
      },
    );

    batchDelivering.value = true;
    batchDeliverError.value = '';

    const result = await customRecipeApi.deliverBatch(orderId, recipeIds);

    ElMessage.success(
      `已一次性交付 ${result?.recipeCount ?? total} 份食谱，顾客会收到一条通知`,
    );

    selectedBatchRecipeIds.value = [];
    legacyCandidatesExpanded.value = false;
    await loadOrderDetail();
    emit('refresh');
  } catch (error) {
    if (isUserCancel(error)) return;

    batchDeliverError.value = getApiErrorMessage(
      error,
      '批量交付失败，请重试',
    );
    toastApiError(error, '批量交付失败，请重试', (message) =>
      ElMessage.error(message),
    );
  } finally {
    batchDelivering.value = false;
  }
};

watch(selectedBatchRecipeIds, () => {
  batchDeliverError.value = '';
});

// ---------- 代客发起调整 ----------
const adjustDialogVisible = ref(false);
const adjustDescription = ref('');
const adjustSubmitting = ref(false);

function openAdjustDialog() {
  adjustDescription.value = '';
  adjustDialogVisible.value = true;
}

async function submitStaffAdjustment() {
  if (!order.value || adjustSubmitting.value) return;
  const description = adjustDescription.value.trim();
  if (!description) {
    ElMessage.warning('请写一句这次要调整什么，顾客会看到这句话');
    return;
  }

  const orderId = order.value.orderId;
  const designerWindow = window.open('', '_blank');
  adjustSubmitting.value = true;
  try {
    const aftersale = await customRecipeApi.createStaffAftersale(orderId, {
      description,
    });
    const reopened = await recipeDesignerApi.reopenAftersaleDesign(aftersale.id);

    adjustDialogVisible.value = false;
    const url =
      `/recipe-designer/series/${reopened.seriesId}/drafts/${reopened.draftId}` +
      `?orderId=${encodeURIComponent(reopened.orderId)}` +
      `&designId=${encodeURIComponent(reopened.designId)}` +
      `&aftersaleId=${encodeURIComponent(aftersale.id)}`;
    if (designerWindow) {
      designerWindow.location.href = url;
    } else {
      window.open(url, '_blank');
    }
    ElMessage.success(
      aftersale.resumed
        ? '这张单已经有一条进行中的调整，正在打开设计器继续处理'
        : '已发起调整，正在打开设计器',
    );
    await loadOrderDetail(true);
    emit('refresh');
  } catch (error) {
    designerWindow?.close();
    toastApiError(error, '发起调整失败，请重试', (message) =>
      ElMessage.error(message),
    );
  } finally {
    adjustSubmitting.value = false;
  }
}

// ---------- 数据加载与跨标签页自动刷新 ----------
let lastAutoRefreshAt = 0;

const handleWindowReturn = () => {
  if (document.visibilityState && document.visibilityState !== 'visible') return;
  const now = Date.now();
  if (now - lastAutoRefreshAt < 2000 || loading.value) return;
  lastAutoRefreshAt = now;
  void loadOrderDetail(true);
};

onMounted(() => {
  ensureStatusOptions();
  ensureGoalOptions();
  void loadOrderDetail();
  window.addEventListener('focus', handleWindowReturn);
  document.addEventListener('visibilitychange', handleWindowReturn);
});

onBeforeUnmount(() => {
  window.removeEventListener('focus', handleWindowReturn);
  document.removeEventListener('visibilitychange', handleWindowReturn);
});

watch(
  () => props.orderId,
  () => {
    dogBreedName.value = '';
    legacyCandidatesExpanded.value = false;
    techInfoExpanded.value = false;
    deliveryHistoryExpanded.value = false;
    selectedCandidateId.value = '';
    selectedBatchRecipeIds.value = [];
    void loadOrderDetail();
  },
);

const loadDogBreedName = async (dogId?: string) => {
  dogBreedName.value = '';
  if (!dogId) return;
  try {
    const detail = await dogApi.getDetail(String(dogId));
    if (order.value?.dog?.id !== dogId) return;
    dogBreedName.value = String(
      detail?.profile?.customBreedName || detail?.profile?.breedName || '',
    ).trim();
  } catch {
    if (order.value?.dog?.id === dogId) dogBreedName.value = '';
  }
};

const loadDesignWorkspace = async () => {
  designWorkspace.value = null;
  if (!props.orderId) return;
  designWorkspaceLoading.value = true;
  try {
    designWorkspace.value = await orderRecipeDesignApi.getWorkspace(
      props.orderId,
    );
  } catch {
    designWorkspace.value = null;
  } finally {
    designWorkspaceLoading.value = false;
  }
};

const loadOrderDetail = async (silent = false) => {
  if (!silent) loading.value = true;
  batchDeliverError.value = '';
  try {
    order.value = await customRecipeApi.getOrderDetail(props.orderId);
    void loadDogBreedName(order.value?.dog?.id);
    try {
      const history = await customRecipeApi.getOrderDeliveries(props.orderId);
      deliveryHistory.value = history?.items ?? [];
    } catch {
      deliveryHistory.value = [];
    }
    if (canDeliverCustomRecipe(order.value?.status)) {
      await loadDesignWorkspace();
      await loadRecipeCandidates();
    } else {
      designWorkspace.value = null;
      candidates.value = [];
      selectedCandidateId.value = '';
    }
    if (isAdmin.value && order.value?.paymentConfirmedAt) {
      try {
        standaloneOfflineRefunds.value =
          await customRecipeApi.listStandaloneOfflineRefunds(props.orderId);
      } catch {
        standaloneOfflineRefunds.value = null;
      }
    } else {
      standaloneOfflineRefunds.value = null;
    }
  } catch (error) {
    if (!silent) {
      toastApiError(error, '加载订单详情失败', (message) => ElMessage.error(message));
    }
    console.error(error);
  } finally {
    if (!silent) loading.value = false;
  }
};

const refreshOrder = async () => {
  await loadOrderDetail();
  emit('refresh');
};

// ---------- 业务操作 ----------
const openAssistedReorder = () => {
  const customerId = order.value?.customer?.id || order.value?.customerId;
  const dogId = order.value?.dog?.id || order.value?.dogId;
  if (!customerId || !dogId) return;
  emit('close');
  router.push({
    path: '/custom-recipes/assisted-order',
    query: { customerId, dogId },
  });
};

const openDogHealthProfile = () => {
  const dogId = order.value?.dog?.id || order.value?.dogId;
  if (!dogId) return;
  window.open(`/dogs/${encodeURIComponent(dogId)}/health`, '_blank', 'noopener');
};

const goToAftersaleCenter = () => {
  emit('close');
  router.push({
    path: '/aftersale-center',
    query: { tab: 'tickets' },
  });
};

const confirmPayment = () => {
  if (!order.value) return;
  confirmPaymentForm.value = {
    paymentChannel: 'OFFLINE_WECHAT',
    payerAccount: order.value.payerAccount || DEFAULT_FINANCE_ACCOUNT,
  };
  confirmPaymentDialogVisible.value = true;
};

const submitConfirmPayment = async () => {
  if (!order.value || confirmingPayment.value) return;
  confirmingPayment.value = true;
  try {
    await customRecipeApi.confirmPayment(order.value.orderId, {
      paymentChannel: confirmPaymentForm.value.paymentChannel,
      payerAccount: confirmPaymentForm.value.payerAccount,
    });
    confirmPaymentDialogVisible.value = false;
    ElMessage.success('付款已确认');
    emit('refresh');
    await loadOrderDetail();
  } catch (error) {
    toastApiError(error, '确认付款失败', (message) => ElMessage.error(message));
  } finally {
    confirmingPayment.value = false;
  }
};

const openInDesigner = async () => {
  if (openingDesigner.value) return;

  const dogId = order.value?.dog?.id;
  if (!dogId) {
    ElMessage.warning('这笔订单没有关联的狗狗档案');
    return;
  }
  if (!canStartDesign.value) {
    ElMessage.warning('订单未付款，付款后才能开始设计');
    return;
  }

  const orderId = order.value!.orderId;
  const designerWindow = window.open('', '_blank');
  openingDesigner.value = true;
  try {
    if (order.value?.status === 'PAID') {
      await customRecipeApi.updateStatus(orderId, 'IN_PROGRESS');
      if (order.value?.orderId === orderId) order.value.status = 'IN_PROGRESS';
      emit('refresh');
    }

    const url = `/order-design/${encodeURIComponent(orderId)}`;
    if (designerWindow) {
      designerWindow.location.href = url;
    } else {
      window.open(url, '_blank');
    }
  } catch (error) {
    designerWindow?.close();
    toastApiError(error, '转入制作失败', (message) => ElMessage.error(message));
  } finally {
    openingDesigner.value = false;
  }
};

const openSlotEditor = (slot: OrderDesignWorkspaceSlot) => {
  const orderId = order.value?.orderId;
  if (!orderId || !slot.seriesId || !slot.draftId) {
    void openInDesigner();
    return;
  }
  const url =
    `/recipe-designer/series/${encodeURIComponent(slot.seriesId)}/drafts/${encodeURIComponent(slot.draftId)}` +
    `?orderId=${encodeURIComponent(orderId)}&designId=${encodeURIComponent(slot.designId)}`;
  window.open(url, '_blank');
};

const cancelOrder = async () => {
  if (
    shouldUseOfflineRefundForCancel(
      isOfflinePaidOrder.value,
      offlineRefundCap.value,
    )
  ) {
    ElMessage.warning(
      '线下收款订单请使用「线下退款并取消」登记，系统不会调用微信退款',
    );
    return;
  }

  if (isZeroAmountGiftOrder.value) {
    try {
      const { value } = await ElMessageBox.prompt(
        '取消这张 0 元赠送单？没有款可退，不会调用微信退款；取消后会释放当天名额。',
        '取消赠送订单',
        {
          confirmButtonText: '确认取消',
          cancelButtonText: '再想想',
          inputPlaceholder: '取消原因（会记录在订单里）',
          inputValue: '客服取消',
        },
      );
      await customRecipeApi.adminCancelOrder(order.value!.orderId, {
        reason: value || '客服取消',
      });
      ElMessage.success('订单已取消');
      emit('refresh');
      await loadOrderDetail();
    } catch (error) {
      toastApiError(error, '取消失败', (message) => ElMessage.error(message));
    }
    return;
  }

  try {
    const preview = await customRecipeApi.getCancelPreview(order.value!.orderId);
    if (!preview.cancellable) {
      ElMessage.warning(
        preview.blockReason || preview.lockReason || '当前订单状态不可取消',
      );
      return;
    }
    cancelPreview.value = preview;
    cancelDialogVisible.value = true;
  } catch (error) {
    toastApiError(error, '获取取消预检失败', (message) =>
      ElMessage.error(message),
    );
  }
};

const handleUnifiedCancelSubmit = async (payload: AdminCancelRequest) => {
  if (!order.value || cancelSubmitting.value) return;
  cancelSubmitting.value = true;
  try {
    const result = await customRecipeApi.adminCancelOrder(
      order.value.orderId,
      payload,
    );
    cancelDialogVisible.value = false;
    if (result?.outcome === 'REFUND_PROCESSING') {
      ElMessage.warning(
        result.message || '退款已发起，微信处理中；到账后订单将自动取消',
      );
    } else {
      ElMessage.success(result?.message || '订单已取消');
    }
    emit('refresh');
    await loadOrderDetail();
  } catch (error) {
    toastApiError(error, '取消失败', (message) => ElMessage.error(message));
  } finally {
    cancelSubmitting.value = false;
  }
};

const openStandaloneRefundDialog = () => {
  standaloneRefundForm.value = {
    amount: Math.min(standaloneRefundMax.value, offlineRefundCap.value),
    method: 'WECHAT',
    payerAccount: order.value?.payerAccount || DEFAULT_FINANCE_ACCOUNT,
    note: '',
  };
  standaloneRefundDialogVisible.value = true;
};

const submitStandaloneRefund = async () => {
  if (!order.value || standaloneRefunding.value) return;
  const amount = Number(standaloneRefundForm.value.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    ElMessage.warning('退款金额必须大于 0');
    return;
  }
  if (amount > standaloneRefundMax.value) {
    ElMessage.warning(
      `退款金额不能超过剩余可退金额 ¥${standaloneRefundMax.value.toFixed(2)}`,
    );
    return;
  }
  standaloneRefunding.value = true;
  try {
    await customRecipeApi.registerStandaloneOfflineRefund(order.value.orderId, {
      amount,
      method: standaloneRefundForm.value.method,
      payerAccount: standaloneRefundForm.value.payerAccount,
      note: standaloneRefundForm.value.note.trim() || undefined,
    });
    standaloneRefundDialogVisible.value = false;
    ElMessage.success(`已登记线下退款 ¥${amount.toFixed(2)}（仅记账）`);
    emit('refresh');
    await loadOrderDetail();
  } catch (error) {
    toastApiError(error, '登记线下退款失败', (message) =>
      ElMessage.error(message),
    );
  } finally {
    standaloneRefunding.value = false;
  }
};

const handleVoidStandaloneRefund = async (
  item: CustomRecipeStandaloneOfflineRefundItem,
) => {
  if (!order.value) return;
  try {
    const { value } = await ElMessageBox.prompt(
      `确认作废这笔 ¥${formatMoney(item.amount)} 的线下退款记录？`,
      '作废线下退款记录',
      {
        confirmButtonText: '确认作废',
        cancelButtonText: '取消',
        inputPlaceholder: '请填写作废原因（必填）',
      },
    );
    const reason = String(value || '').trim();
    if (!reason) {
      ElMessage.warning('请填写作废原因');
      return;
    }
    await customRecipeApi.voidStandaloneOfflineRefund(
      order.value.orderId,
      item.id,
      reason,
    );
    ElMessage.success('已作废该条线下退款记录');
    emit('refresh');
    await loadOrderDetail();
  } catch (error) {
    if (isUserCancel(error)) return;
    toastApiError(error, '作废失败', (message) => ElMessage.error(message));
  }
};

const resolveDefaultOfflineRefundMethod = (): string => {
  const channel = String(order.value?.paymentChannel || '').toUpperCase();
  if (['OFFLINE_WECHAT', 'OFFLINE_ALIPAY', 'OTHER'].includes(channel)) {
    return channel;
  }
  return 'OFFLINE_WECHAT';
};

const openOfflineRefundDialog = () => {
  offlineRefundConfirmed.value = false;
  offlineRefundForm.value = {
    amount: offlineRefundCap.value,
    method: resolveDefaultOfflineRefundMethod(),
    payerAccount: order.value?.payerAccount || DEFAULT_FINANCE_ACCOUNT,
    note: '',
  };
  offlineRefundDialogVisible.value = true;
};

const submitOfflineRefund = async () => {
  if (offlineRefunding.value) return;

  const amount = Number(offlineRefundForm.value.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    ElMessage.warning('退款金额必须大于 0');
    return;
  }
  if (offlineRefundCap.value > 0 && amount > offlineRefundCap.value) {
    ElMessage.warning(
      `退款金额不能超过实收金额 ¥${offlineRefundCap.value.toFixed(2)}`,
    );
    return;
  }
  if (!offlineRefundConfirmed.value) {
    ElMessage.warning('请先勾选确认已核对订单与狗狗信息');
    return;
  }

  try {
    offlineRefunding.value = true;
    const result = await customRecipeApi.registerOfflineRefund(
      order.value!.orderId,
      {
        amount,
        method: offlineRefundForm.value.method as OfflineRefundMethod,
        payerAccount: offlineRefundForm.value.payerAccount || undefined,
        note: offlineRefundForm.value.note.trim() || undefined,
      },
    );

    offlineRefundDialogVisible.value = false;
    ElMessage.success(
      `已登记线下退款 ¥${Number(result?.amount ?? amount).toFixed(2)}，订单已取消`,
    );
    emit('refresh');
    await loadOrderDetail();
  } catch (error) {
    toastApiError(error, '线下退款登记失败', (message) =>
      ElMessage.error(message),
    );
  } finally {
    offlineRefunding.value = false;
  }
};

const manualRefund = async () => {
  if (manualRefunding.value) return;

  const total = Number(order.value?.amount);
  const amountText = Number.isFinite(total) && total > 0 ? `¥${total}` : '订单金额';

  try {
    const { value } = await ElMessageBox.prompt(
      `该订单已取消，但退款尚未完成。确认向微信发起${amountText}的原路退款？钱会退回顾客的付款账户。`,
      '补退款',
      {
        confirmButtonText: '确认退款',
        cancelButtonText: '再想想',
        inputPlaceholder: '补退款原因（会记录在订单里）',
        inputValue: '客服补退款',
      },
    );

    manualRefunding.value = true;
    const result = await customRecipeApi.refundOrder(
      order.value!.orderId,
      value || '客服补退款',
    );

    const status = String(result?.status || '').toUpperCase();
    const text = getCustomRecipeRefundStatusText(status) || status || '已提交';

    if (result?.reused) {
      ElMessage.success(`这笔退款此前已发起，当前状态：${text}`);
    } else if (['SUCCESS', 'PROCESSING', 'PENDING'].includes(status)) {
      ElMessage.success(`补退款已发起：${text}`);
    } else {
      ElMessage.warning(`退款状态：${text}，请到微信商户平台核查后再答复顾客`);
    }

    emit('refresh');
    await loadOrderDetail();
  } catch (error) {
    toastApiError(error, '补退款失败', (message) => ElMessage.error(message));
  } finally {
    manualRefunding.value = false;
  }
};

const viewRecipeFull = () => {
  viewRecipeById(order.value?.recipeId);
};

const viewRecipeById = (recipeId?: string | null) => {
  const id = String(recipeId || order.value?.recipeId || '').trim();
  const matchedSlot = id
    ? designWorkspace.value?.slots?.find(
        (slot) => slot.recipeId === id && slot.seriesId && slot.draftId,
      )
    : undefined;
  if (matchedSlot) {
    openSlotEditor(matchedSlot);
    return;
  }
  const orderId = order.value?.orderId;
  if (orderId) {
    window.open(`/order-design/${encodeURIComponent(orderId)}`, '_blank');
    return;
  }
  window.open('/recipe-designer', '_blank');
};

// ---------- 附件预览 / 下载 / 删除 ----------
const isImageAttachment = (attachment: CustomRecipeAttachment) => {
  const mime = String(attachment.fileType || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const name = String(attachment.fileName || attachment.fileUrl || '').toLowerCase();
  return /\.(png|jpe?g|webp|gif|bmp|heic)(\?.*)?$/.test(name);
};

const previewAttachment = (attachment: CustomRecipeAttachment) => {
  const images = (order.value?.attachmentsRecords || [])
    .filter((item) => isImageAttachment(item) && item.fileUrl)
    .map((item) => item.fileUrl);
  if (!images.length) {
    downloadFile(attachment);
    return;
  }
  imagePreviewList.value = images;
  const idx = images.indexOf(attachment.fileUrl);
  imagePreviewIndex.value = idx >= 0 ? idx : 0;
  imagePreviewVisible.value = true;
};

const downloadFile = (attachment: CustomRecipeAttachment) => {
  window.open(attachment.fileUrl, '_blank');
};

const deleteAttachment = async (attachmentId: string) => {
  try {
    await ElMessageBox.confirm('确认删除该附件？', '确认删除');
    await customRecipeApi.deleteAttachment(attachmentId);
    ElMessage.success('附件已删除');
    await loadOrderDetail();
  } catch (error) {
    toastApiError(error, '删除失败', (message) => ElMessage.error(message));
  }
};

// ---------- 工具函数 ----------
function notifyStatusText(status: string | null): string {
  switch (status) {
    case 'SENT':
      return '✓ 通知已发出';
    case 'FAILED':
      return '✗ 通知发送失败';
    case 'SKIPPED':
      return '— 未申请订阅，未发通知';
    case 'PENDING':
      return '— 通知未发出';
    default:
      return '— 无通知记录';
  }
}

const formatMoney = (value?: number | null) => {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num.toFixed(2) : '0.00';
};

const formatWaitingHours = (hours: number) => {
  if (!Number.isFinite(hours) || hours < 1) return '不足 1 小时';
  if (hours < 24) return `${hours} 小时`;
  const days = Math.floor(hours / 24);
  const rem = hours % 24;
  return rem > 0 ? `${days} 天 ${rem} 小时` : `${days} 天`;
};

const formatDate = (date?: string | null) => {
  if (!date) return '-';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatDateTime = (date?: string | null) => {
  if (!date) return '-';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '-';
  return `${formatDate(date)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const formatShortDateTime = (date?: string | null) => {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const calculateAge = (birthday?: string) => {
  if (!birthday) return '-';
  const birth = new Date(birthday);
  if (Number.isNaN(birth.getTime())) return '-';

  const now = new Date();
  let months =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth());
  if (now.getDate() < birth.getDate()) months -= 1;
  if (months < 0) return '未出生';
  if (months === 0) return '未满1个月';
  if (months < 12) return `${months}个月`;

  const years = Math.floor(months / 12);
  const restMonths = months % 12;
  return restMonths > 0 ? `${years}岁${restMonths}个月` : `${years}岁`;
};

const fallbackCopyText = (text: string) => {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!copied) throw new Error('execCommand copy failed');
};

const copyToClipboard = async (value: string | null | undefined, label: string) => {
  const text = String(value || '').trim();
  if (!text) {
    ElMessage.warning(`没有可复制的${label}`);
    return;
  }

  try {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        fallbackCopyText(text);
      }
    } else {
      fallbackCopyText(text);
    }
    ElMessage.success(`${label}已复制`);
  } catch {
    ElMessage.error('复制失败，请手动选择复制');
  }
};

const copyOrderNo = () => copyToClipboard(order.value?.orderId, '订单号');
const copyPhone = () => copyToClipboard(order.value?.customer?.phone, '手机号');

const maskOpenid = (openid?: string | null) => {
  if (!openid) return '未绑定';
  const text = String(openid);
  if (text.length <= 8) return `${text.slice(0, 2)}****`;
  return `${text.slice(0, 4)}****${text.slice(-4)}`;
};

// 保留供外部或旧引用调用
void viewRecipeFull;
</script>

<style scoped>
.order-detail-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #f6f7f9;
}

/* ---------- 1. 固定顶栏 ---------- */
.drawer-sticky-header {
  flex-shrink: 0;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 14px;
  background: #fff;
  border-bottom: 1px solid #ebeef5;
}

.header-main {
  min-width: 0;
  flex: 1;
}

.header-top-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.order-no {
  font-size: 16px;
  font-weight: 700;
  color: #1f2937;
}

.header-summary-row {
  margin-top: 8px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
  color: #606266;
}

.summary-dog {
  font-weight: 600;
  color: #303133;
}

.summary-dot {
  color: #c0c4cc;
}

.summary-amount {
  font-weight: 600;
  color: #303133;
}

.summary-amount.is-gift {
  font-weight: 500;
  color: #606266;
}

.header-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* ---------- 2. 滚动主体区 ---------- */
.drawer-scroll-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.risk-banners {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.alert-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 4px;
}

.aftersale-alert__desc {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex: 1;
  min-width: 0;
}

.aftersale-source-tag {
  flex-shrink: 0;
}

.detail-card {
  background: #fff;
  border: 1px solid #ebeef5;
  border-radius: 10px;
  padding: 16px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.card-title {
  font-size: 14px;
  font-weight: 600;
  color: #1f2937;
}

.card-sub {
  font-size: 12px;
  color: #909399;
}

/* ---------- 阶段进度条 ---------- */
.stage-steps {
  display: grid;
  gap: 8px;
}

.stage-step {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.stage-step__dot {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid #dcdfe6;
  background: #fff;
  color: #909399;
  font-size: 12px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.stage-step.is-done .stage-step__dot {
  border-color: #67c23a;
  background: #67c23a;
  color: #fff;
}

.stage-step.is-current .stage-step__dot {
  border-color: #409eff;
  background: #409eff;
  color: #fff;
}

.stage-step.is-cancelled .stage-step__dot {
  border-color: #f56c6c;
  background: #f56c6c;
  color: #fff;
}

.stage-step__label {
  margin-top: 6px;
  font-size: 12px;
  color: #909399;
}

.stage-step.is-done .stage-step__label,
.stage-step.is-current .stage-step__label {
  color: #303133;
  font-weight: 600;
}

.stage-step.is-cancelled .stage-step__label {
  color: #f56c6c;
  font-weight: 600;
}

.stage-step__time {
  margin-top: 2px;
  font-size: 12px;
  color: #909399;
}

.cancel-reason-bar {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #f0f2f5;
  font-size: 13px;
  color: #606266;
}

.cancel-reason-bar__label {
  color: #909399;
}

/* ---------- 核心履约卡片 ---------- */
.delivery-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.delivery-toolbar__left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.delivery-toolbar__label {
  font-size: 14px;
  font-weight: 600;
  color: #1f2937;
}

.delivery-toolbar__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.primary-flow-banner {
  padding: 12px 14px;
  border-radius: 8px;
  background: #ecf5ff;
  border: 1px solid #c6e2ff;
  margin-bottom: 12px;
}

.primary-flow-banner__title {
  font-size: 13px;
  font-weight: 600;
  color: #1f2937;
}

.primary-flow-banner__desc {
  margin-top: 4px;
  font-size: 12px;
  color: #606266;
  line-height: 1.6;
}

.design-workspace-note {
  margin-top: 6px;
  font-size: 12px;
  color: #e6a23c;
  line-height: 1.5;
}

.workspace-progress-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.workspace-progress-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.workspace-progress-sub {
  margin-top: 2px;
  font-size: 12px;
  color: #606266;
}

.workspace-progress-bar {
  margin: 2px 0;
}

.slot-list,
.delivered-recipes-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.slot-row,
.delivered-recipe-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid #ebeef5;
  background: #fafafa;
}

.slot-row__main,
.delivered-recipe-row__main {
  min-width: 0;
  flex: 1;
}

.slot-row__title,
.delivered-recipe-row__title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
}

.slot-index {
  font-weight: 600;
  color: #909399;
}

.slot-name,
.delivered-recipe-row__name {
  font-weight: 600;
  color: #303133;
}

.slot-row__meta,
.delivered-recipe-row__meta {
  margin-top: 4px;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: #909399;
}

/* ---------- 折叠区（历史食谱交付 / 交付历史） ---------- */
.legacy-collapse-box,
.delivery-history-box {
  margin-top: 10px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  overflow: hidden;
}

.collapse-trigger {
  width: 100%;
  border: none;
  background: #fafafa;
  padding: 10px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  font-weight: 500;
  color: #303133;
  cursor: pointer;
  text-align: left;
}

.collapse-trigger:hover {
  background: #f2f4f7;
}

.collapse-trigger__hint {
  color: #909399;
  flex-shrink: 0;
}

.legacy-collapse-body {
  padding: 12px;
  border-top: 1px solid #ebeef5;
  background: #fff;
}

.legacy-sub-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 6px;
}

.section-desc {
  margin: 0 0 12px;
  font-size: 12px;
  color: #909399;
  line-height: 1.6;
}

.candidate-list {
  min-height: 48px;
  margin-bottom: 12px;
}

.candidate-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.candidate-group :deep(.el-radio),
.candidate-group :deep(.el-checkbox) {
  display: flex;
  align-items: center;
  width: 100%;
  height: auto;
  margin-right: 0;
  padding: 9px 12px;
  background: #fafafa;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}

.candidate-group :deep(.el-radio__label),
.candidate-group :deep(.el-checkbox__label) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
}

.candidate-name {
  font-weight: 500;
  color: #303133;
}

.candidate-meta {
  font-size: 12px;
  color: #909399;
}

.multi-recipe-progress {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  margin-bottom: 10px;
  font-size: 12px;
  color: #606266;
}

.multi-recipe-progress__designed {
  font-weight: 600;
  color: #303133;
}

.multi-recipe-progress__selected {
  color: #409eff;
}

.delivery-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.delivery-history__list {
  padding: 10px 12px;
  border-top: 1px solid #ebeef5;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: #fff;
}

.delivery-history__row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: #4b5563;
}

.delivery-history__version {
  min-width: 96px;
  font-weight: 600;
  color: #111827;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.delivery-history__time {
  min-width: 130px;
}

.delivery-history__notify {
  color: #6b7280;
}

/* ---------- 需求与备注卡片 ---------- */
.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.metric-tile {
  padding: 10px 12px;
  border-radius: 8px;
  background: #f8f9fb;
  border: 1px solid #ebeef5;
}

.metric-tile__label {
  font-size: 12px;
  color: #909399;
}

.metric-tile__value {
  margin-top: 4px;
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.metric-overdue-tag {
  margin-left: 0;
}

.notes-highlight {
  padding: 12px 14px;
  border-radius: 8px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  margin-bottom: 10px;
}

.notes-highlight__title {
  font-size: 12px;
  font-weight: 600;
  color: #b45309;
  margin-bottom: 4px;
}

.notes-highlight__body {
  margin: 0;
  font-size: 13px;
  color: #1f2937;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.empty-inline-row {
  font-size: 12px;
  color: #909399;
  margin-top: 6px;
}

.attachments-block {
  margin-top: 10px;
}

.attachments-block__title {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
  margin-bottom: 8px;
}

.attachments-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.attachment-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  background: #f8f9fb;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}

.attachment-icon {
  color: #909399;
  flex-shrink: 0;
}

.file-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attachment-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

/* ---------- 客户与狗狗双列卡片 ---------- */
.two-col-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.sub-panel {
  padding: 12px 14px;
  border-radius: 8px;
  background: #f8f9fb;
  border: 1px solid #ebeef5;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sub-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sub-panel__title {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
}

.kv-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}

.kv-row--muted {
  margin-top: 6px;
  font-size: 12px;
}

.kv-label {
  color: #909399;
  flex-shrink: 0;
}

.kv-value {
  color: #303133;
  text-align: right;
  word-break: break-word;
}

.sub-panel__more {
  padding-top: 6px;
  border-top: 1px solid #ebeef5;
}

.text-toggle {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12px;
  color: #909399;
  cursor: pointer;
}

.text-toggle:hover {
  color: #303133;
}

/* ---------- 收款与账目卡片 ---------- */
.finance-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.finance-cell {
  padding: 8px 10px;
  border-radius: 6px;
  background: #f8f9fb;
  border: 1px solid #ebeef5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}

.finance-cell--full {
  grid-column: 1 / -1;
}

.finance-amount {
  font-weight: 700;
  color: #1f2937;
  font-size: 14px;
}

.finance-amount--gift {
  color: #606266;
  font-weight: 600;
}

.finance-amount--danger {
  color: #f56c6c;
}

.finance-quoted-strike {
  margin-left: 6px;
  font-size: 12px;
  font-weight: 400;
  color: #909399;
  text-decoration: line-through;
}

.finance-note {
  margin: 10px 0 0;
  font-size: 12px;
  color: #909399;
  line-height: 1.6;
}

.refund-sub-block {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed #dcdfe6;
}

.refund-sub-block__title {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
  margin-bottom: 8px;
}

/* ---------- 3. 固定底栏 ---------- */
.drawer-sticky-footer {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 20px;
  background: #fff;
  border-top: 1px solid #ebeef5;
}

.footer-left,
.footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.footer-closed-note {
  font-size: 12px;
  color: #909399;
}

/* ---------- 通用辅助 ---------- */
.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  word-break: break-all;
}

.copy-value {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.overdue-tag {
  margin-left: 4px;
}

.countdown-text {
  margin-left: 4px;
  font-size: 12px;
  color: #909399;
}

.delivery-warning {
  margin: 8px 0 0;
  font-size: 12px;
  color: #e6a23c;
  line-height: 1.6;
}

.delivery-error {
  margin: 8px 0 0;
  font-size: 12px;
  color: #f56c6c;
  line-height: 1.6;
}

.admin-only-tip {
  font-size: 12px;
  color: #909399;
  line-height: 1.6;
}

.offline-refund-tip,
.refund-tip {
  margin: 8px 0 0;
  font-size: 12px;
  color: #e6a23c;
  line-height: 1.6;
}

.offline-refund-form {
  margin-top: 16px;
}

.offline-refund-amount {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.offline-refund-cap {
  font-size: 13px;
  color: #909399;
}

.self-use-tag {
  background-color: #e6f7f7;
  border-color: #87d5d5;
  color: #0f766e;
}

.finance-amount--self-use {
  color: #0f766e;
}

@media (max-width: 640px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .two-col-grid,
  .finance-grid {
    grid-template-columns: 1fr;
  }
}
</style>
